import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHmac } from 'crypto';
import express from 'express';
import type { AddressInfo } from 'net';
import { mountJsonBodyParsers } from '../middleware/rawBody';
import { PEARL_REQUIRED_ENV, readPearlConfig, resolvePearlWebhookUrl, type PearlConfig } from '../bots/pearl/config';
import { PEARL_LOG_HEADER, PEARL_LOG_TAB, PearlSheetLog, pearlRowCells, type PearlSheets } from '../bots/pearl/sheetLog';
import { PearlSync, lineSender, splitText, verifyLineSignature } from '../bots/pearl/sync';
import {
  __resetPearlForTests,
  initializePearl,
  pearlStatus,
  registerPearlRoutes,
  syncPearlWebhook,
} from '../bots/pearl';
import {
  __resetLineWebhookStateForTests,
  ensureLineWebhookEndpoint,
  getLineWebhookState,
  reconcileLineWebhookEndpoint,
} from '../bots/line/webhookEndpoint';

const SECRET = 'pearl-test-secret';
const GROUP = 'Cgroup-pearl';
const FULL_ENV = {
  PEARL_DISCORD_CHANNEL_ID: '200000000000000001',
  PEARL_DISCORD_GUILD_ID: '200000000000000002',
  PEARL_LINE_CHANNEL_ACCESS_TOKEN: 'tok',
  PEARL_LINE_CHANNEL_SECRET: SECRET,
  PEARL_LINE_GROUP_ID: GROUP,
  PEARL_LOG_SHEET_ID: 'sheet-1',
};

function cfg(over: Partial<PearlConfig> = {}): PearlConfig {
  return { ...readPearlConfig(FULL_ENV), ...over };
}

class FakeSheets implements PearlSheets {
  tabs: string[] = [];
  appended: unknown[][][] = [];
  updated: unknown[][][] = [];
  failAppend = 0;
  async listTabs() {
    return this.tabs.map((title, i) => ({ sheetId: i + 1, title, index: i }));
  }
  async addTab(title: string) {
    this.tabs.push(title);
    return this.tabs.length;
  }
  async updateValues(_range: string, values: unknown[][]) {
    this.updated.push(values);
  }
  async appendValues(_range: string, values: unknown[][]) {
    if (this.failAppend > 0) {
      this.failAppend--;
      throw new Error('boom');
    }
    this.appended.push(values);
  }
}

/** fetch stub: LINE profile, push, content, Discord webhook. Records calls. */
function fakeFetch(opts: { profileName?: string; pictureUrl?: string; pushStatus?: number; pushStatuses?: number[] } = {}) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    let body: unknown = init?.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        /* keep */
      }
    }
    calls.push({ url, method, body });
    const json = (status: number, j: unknown) =>
      ({ ok: status < 300, status, json: async () => j, text: async () => JSON.stringify(j), arrayBuffer: async () => new ArrayBuffer(0) }) as unknown as Response;
    if (url.includes('/member/'))
      return json(200, { displayName: opts.profileName ?? '小明', ...(opts.pictureUrl ? { pictureUrl: opts.pictureUrl } : {}) });
    if (url.endsWith('/v2/bot/message/push')) return json(opts.pushStatuses?.shift() ?? opts.pushStatus ?? 200, {});
    if (url.startsWith('https://discord.test/')) return json(204, {});
    return json(404, {});
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function sign(body: string, secret = SECRET): string {
  return createHmac('sha256', secret).update(body).digest('base64');
}

function msgEvent(over: Record<string, unknown> = {}) {
  return {
    type: 'message',
    webhookEventId: `ev-${Math.random()}`,
    timestamp: Date.UTC(2026, 11, 17, 4, 0, 0),
    source: { type: 'group', groupId: GROUP, userId: 'U1' },
    message: { id: 'm1', type: 'text', text: '今天珍珠吃很多' },
    ...over,
  };
}

/** A tiny real Express app with the production body parsers. */
async function postWebhook(sync: PearlSync, payload: unknown, signature?: string) {
  const app = express();
  mountJsonBodyParsers(app);
  let done: Promise<void> = Promise.resolve();
  app.post('/webhook/line/pearl', (req, res) => {
    done = sync.handleWebhook(req, res);
  });
  const server = app.listen(0);
  const port = (server.address() as AddressInfo).port;
  const body = JSON.stringify(payload);
  try {
    const r = await fetch(`http://127.0.0.1:${port}/webhook/line/pearl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-line-signature': signature ?? sign(body) },
      body,
    });
    await done;
    return r.status;
  } finally {
    server.close();
  }
}

beforeEach(() => {
  __resetPearlForTests();
  __resetLineWebhookStateForTests();
});

describe('pearl config', () => {
  it('is off unless all four variables are set, and names (only) the missing ones', () => {
    expect(readPearlConfig({}).enabled).toBe(false);
    expect(readPearlConfig({}).missing).toEqual([...PEARL_REQUIRED_ENV]);
    for (const name of PEARL_REQUIRED_ENV) {
      const env: Record<string, string> = { ...FULL_ENV };
      delete env[name];
      const c = readPearlConfig(env);
      expect(c.enabled).toBe(false);
      expect(c.missing).toEqual([name]);
    }
    expect(readPearlConfig(FULL_ENV).enabled).toBe(true);
  });

  it('derives its own webhook URL, separate from Avalon’s', () => {
    expect(resolvePearlWebhookUrl({ RENDER_EXTERNAL_URL: 'https://a.onrender.com/' })).toBe(
      'https://a.onrender.com/webhook/line/pearl',
    );
    expect(resolvePearlWebhookUrl({ PEARL_LINE_WEBHOOK_URL: 'https://x.example/p/' })).toBe('https://x.example/p');
    expect(resolvePearlWebhookUrl({ PUBLIC_BASE_URL: 'http://insecure' })).toBeNull();
    expect(resolvePearlWebhookUrl({})).toBeNull();
  });

  it('reads the Discord channel from the environment (else settings.ts fills it in)', () => {
    expect(readPearlConfig(FULL_ENV).discordChannelId).toBe('200000000000000001');
  });
});

describe('pearl disabled', () => {
  it('registers no route and reports enabled=false when a variable is missing', () => {
    const env = { ...FULL_ENV, PEARL_LOG_SHEET_ID: '' };
    expect(initializePearl(env)).toBeNull();
    const routes: string[] = [];
    const app = { post: (p: string) => routes.push(p) } as unknown as express.Express;
    registerPearlRoutes(app);
    expect(routes).toEqual([]);
    const s = pearlStatus();
    expect(s.enabled).toBe(false);
    expect(s.ready).toBe(false);
    expect(s.missing).toEqual(['PEARL_LOG_SHEET_ID']);
  });

  it('does not touch LINE when disabled', async () => {
    initializePearl({});
    const { impl, calls } = fakeFetch();
    expect(await syncPearlWebhook({ fetchImpl: impl })).toBeNull();
    expect(calls).toEqual([]);
  });

  it('stays off when the service-account JSON is missing', () => {
    expect(initializePearl(FULL_ENV)).toBeNull();
    expect(pearlStatus().sheet).toBe('no-credentials');
  });
});

describe('pearl webhook', () => {
  it('verifies the LINE signature against the raw bytes', () => {
    const body = Buffer.from('{"events":[]}');
    expect(verifyLineSignature(body, sign(body.toString()), SECRET)).toBe(true);
    expect(verifyLineSignature(body, sign(body.toString(), 'other'), SECRET)).toBe(false);
    expect(verifyLineSignature(body, undefined, SECRET)).toBe(false);
  });

  it('rejects a bad signature and writes nothing', async () => {
    const sheets = new FakeSheets();
    const log = new PearlSheetLog(sheets, { flushMs: 0 });
    const sync = new PearlSync(cfg(), log, { fetchImpl: fakeFetch().impl });
    expect(await postWebhook(sync, { events: [msgEvent()] }, sign('x'))).toBe(401);
    await log.flush();
    expect(sheets.appended).toEqual([]);
    expect(sync.snapshot().badSignature).toBe(1);
  });

  it('answers LINE’s empty verify call with 200', async () => {
    const sync = new PearlSync(cfg(), new PearlSheetLog(new FakeSheets()), { fetchImpl: fakeFetch().impl });
    expect(await postWebhook(sync, { destination: 'x', events: [] })).toBe(200);
  });

  it('writes a 貓腳印 group message to the sheet with name, time and text', async () => {
    const sheets = new FakeSheets();
    const log = new PearlSheetLog(sheets, { flushMs: 0 });
    const sync = new PearlSync(cfg(), log, { fetchImpl: fakeFetch({ profileName: '小明' }).impl });
    expect(await postWebhook(sync, { events: [msgEvent()] })).toBe(200);
    await log.flush();
    expect(sheets.tabs).toEqual([PEARL_LOG_TAB]);
    expect(sheets.updated[0]).toEqual([PEARL_LOG_HEADER]);
    expect(sheets.appended.flat()).toEqual([['2026-12-17 12:00:00', 'LINE', '小明', '文字', '今天珍珠吃很多', 'U1', 'm1', 'LINE']]);
  });

  it('ignores other groups, 1:1 chats and non-message events', async () => {
    const sheets = new FakeSheets();
    const log = new PearlSheetLog(sheets, { flushMs: 0 });
    const sync = new PearlSync(cfg(), log, { fetchImpl: fakeFetch().impl });
    await postWebhook(sync, {
      events: [
        msgEvent({ source: { type: 'group', groupId: 'Cother', userId: 'U1' } }),
        msgEvent({ source: { type: 'user', userId: 'U1' } }),
        { type: 'join', source: { type: 'group', groupId: GROUP } },
      ],
    });
    await log.flush();
    expect(sheets.appended).toEqual([]);
    expect(sync.snapshot().otherSource).toBe(2);
  });

  it('does not write a redelivered event twice', async () => {
    const sheets = new FakeSheets();
    const log = new PearlSheetLog(sheets, { flushMs: 0 });
    const sync = new PearlSync(cfg(), log, { fetchImpl: fakeFetch().impl });
    const ev = msgEvent({ webhookEventId: 'same' });
    await postWebhook(sync, { events: [ev] });
    await postWebhook(sync, { events: [{ ...ev, deliveryContext: { isRedelivery: true } }] });
    await log.flush();
    expect(sheets.appended.flat()).toHaveLength(1);
    expect(sync.snapshot().duplicates).toBe(1);
  });

  it('writes placeholders for stickers and pictures', async () => {
    const sheets = new FakeSheets();
    const log = new PearlSheetLog(sheets, { flushMs: 0 });
    const sync = new PearlSync(cfg(), log, { fetchImpl: fakeFetch().impl });
    await postWebhook(sync, {
      events: [
        msgEvent({ message: { id: 'a', type: 'sticker', packageId: '1', stickerId: '2' } }),
        msgEvent({ message: { id: 'b', type: 'image' } }),
      ],
    });
    await log.flush();
    const rows = sheets.appended.flat() as string[][];
    expect(rows.map((r) => [r[3], r[4]])).toEqual([
      ['貼圖', '[貼圖]'],
      ['圖片', '[圖片]'],
    ]);
  });

  it('never prints message text or names to the console', async () => {
    const spies = [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];
    spies.forEach((s) => s.mockImplementation(() => undefined));
    try {
      const sheets = new FakeSheets();
      sheets.failAppend = 1;
      const log = new PearlSheetLog(sheets, { flushMs: 0, retryMs: [60_000] });
      const sync = new PearlSync(cfg(), log, { fetchImpl: fakeFetch({ profileName: '秘密名字' }).impl });
      await postWebhook(sync, { events: [msgEvent({ message: { id: 'z', type: 'text', text: '秘密內容' } })] });
      await log.flush();
      const printed = spies.flatMap((s) => s.mock.calls.flat().map(String)).join('\n');
      expect(printed).not.toContain('秘密內容');
      expect(printed).not.toContain('秘密名字');
      const status = JSON.stringify(sync.snapshot()) + JSON.stringify(log.snapshot());
      expect(status).not.toContain('秘密');
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });
});

describe('pearl sheet log', () => {
  it('keeps rows in order and retries after a failed write', async () => {
    const sheets = new FakeSheets();
    sheets.failAppend = 1;
    const log = new PearlSheetLog(sheets, { flushMs: 60_000, retryMs: [60_000] });
    const row = (id: string) => ({ at: 0, source: 'LINE' as const, speaker: 's', kind: '文字', text: id, userId: 'u', messageId: id });
    log.append(row('1'));
    await log.flush();
    expect(log.snapshot()).toMatchObject({ rowsWritten: 0, writeFailures: 1, pendingRows: 1 });
    log.append(row('2'));
    await log.flush();
    expect((sheets.appended.flat() as string[][]).map((r) => r[6])).toEqual(['1', '2']);
    expect(log.snapshot()).toMatchObject({ rowsWritten: 2, pendingRows: 0 });
  });

  it('writes long text truncated and formulas as plain text', () => {
    const cells = pearlRowCells({ at: 0, source: 'DC', speaker: 'a', kind: '文字', text: '=1+1', userId: '', messageId: '' });
    expect(cells[4]).toBe('=1+1');
    expect(cells[0]).toBe('1970-01-01 08:00:00');
  });
});

describe('pearl ↔ Discord (optional)', () => {
  it('forwards a LINE message to the Discord webhook under the speaker’s name, no mentions', async () => {
    const { impl, calls } = fakeFetch({ profileName: '小明' });
    const sync = new PearlSync(cfg({ discordWebhookUrl: 'https://discord.test/hook' }), new PearlSheetLog(new FakeSheets()), {
      fetchImpl: impl,
    });
    await postWebhook(sync, { events: [msgEvent()] });
    await sync.drainDiscord();
    const post = calls.find((c) => c.url === 'https://discord.test/hook');
    expect(post?.body).toEqual({ username: '小明', content: '今天珍珠吃很多', allowed_mentions: { parse: [] } });
    expect(sync.snapshot().discord.lineToDiscord).toBe(1);
  });

  it('shows the LINE speaker’s profile picture on the Discord webhook message', async () => {
    const pic = 'https://profile.line-scdn.net/abc';
    const { impl, calls } = fakeFetch({ profileName: 'Bob', pictureUrl: pic });
    const sync = new PearlSync(cfg({ discordWebhookUrl: 'https://discord.test/hook' }), new PearlSheetLog(new FakeSheets()), {
      fetchImpl: impl,
    });
    await postWebhook(sync, { events: [msgEvent()] });
    await sync.drainDiscord();
    const post = calls.find((c) => c.url === 'https://discord.test/hook');
    expect(post?.body).toEqual({ username: 'Bob', avatar_url: pic, content: '今天珍珠吃很多', allowed_mentions: { parse: [] } });
  });

  it('ignores a non-https LINE profile picture', async () => {
    const { impl, calls } = fakeFetch({ pictureUrl: 'http://x/y' });
    const sync = new PearlSync(cfg({ discordWebhookUrl: 'https://discord.test/hook' }), new PearlSheetLog(new FakeSheets()), {
      fetchImpl: impl,
    });
    await postWebhook(sync, { events: [msgEvent()] });
    await sync.drainDiscord();
    const post = calls.find((c) => c.url === 'https://discord.test/hook');
    expect(post?.body).not.toHaveProperty('avatar_url');
  });

  it('does not call Discord when no Discord variable is set', async () => {
    const { impl, calls } = fakeFetch();
    const sync = new PearlSync(cfg(), new PearlSheetLog(new FakeSheets()), { fetchImpl: impl });
    await postWebhook(sync, { events: [msgEvent()] });
    await sync.drainDiscord();
    expect(calls.some((c) => c.url.includes('discord'))).toBe(false);
  });

  it('pushes a Discord message to the 貓腳印 group and logs it; skips bots and webhooks', async () => {
    const { impl, calls } = fakeFetch();
    const sheets = new FakeSheets();
    const log = new PearlSheetLog(sheets, { flushMs: 0 });
    const sync = new PearlSync(cfg({ discordBotToken: 'x' }), log, { fetchImpl: impl });
    const base = {
      id: 'd1',
      channelId: '200000000000000001',
      guildId: '200000000000000002',
      channelName: 'chat-chat',
      isPrivate: false,
      authorId: 'A',
      authorName: 'Ed',
      isBot: false,
      isWebhook: false,
      content: 'hi',
      createdAt: 0,
      attachments: [],
    };
    await sync.handleDiscordMessage(base);
    await sync.handleDiscordMessage({ ...base, id: 'd2', isWebhook: true });
    await sync.handleDiscordMessage({ ...base, id: 'd3', isBot: true });
    await sync.handleDiscordMessage({ ...base, id: 'd4', channelId: 'other', guildId: 'another-server', channelName: 'x' });
    await sync.handleDiscordMessage({ ...base, id: 'd5', channelId: '904', channelName: '私人筆記本', isPrivate: true });
    await sync.handleDiscordMessage({ ...base, id: 'd6', channelId: '903', channelName: '照片牆', content: '看這個' });
    await log.flush();
    const pushes = calls.filter((c) => c.url.endsWith('/v2/bot/message/push'));
    expect(pushes).toHaveLength(2);
    expect(pushes[0].body).toEqual({ to: GROUP, messages: [{ type: 'text', text: 'Ed：hi' }] });
    expect(pushes[1].body).toEqual({ to: GROUP, messages: [{ type: 'text', text: '[#照片牆] Ed：看這個' }] });
    const rows = sheets.appended.flat() as string[][];
    expect(rows.map((r) => [r[1], r[7]])).toEqual([
      ['DC', 'chat-chat'],
      ['DC', '照片牆'],
    ]);
  });

  it('pushes a Discord message to LINE under the author’s name and avatar, falling back on HTTP 400', async () => {
    const avatar = 'https://cdn.discordapp.com/avatars/A/h.png?size=256';
    const base = {
      id: 'd1',
      channelId: '200000000000000001',
      guildId: '200000000000000002',
      channelName: 'chat-chat',
      isPrivate: false,
      authorId: 'A',
      authorName: 'Ed',
      authorAvatarUrl: avatar,
      isBot: false,
      isWebhook: false,
      content: 'hi',
      createdAt: 0,
      attachments: [],
    };
    const ok = fakeFetch();
    const sync = new PearlSync(cfg({ discordBotToken: 'x' }), new PearlSheetLog(new FakeSheets()), { fetchImpl: ok.impl });
    await sync.handleDiscordMessage(base);
    await sync.handleDiscordMessage({ ...base, id: 'd2', channelId: '903', channelName: '吃什麼', content: '這家' });
    const pushes = ok.calls.filter((c) => c.url.endsWith('/v2/bot/message/push'));
    const sender = { name: 'Ed', iconUrl: avatar };
    expect(pushes[0].body).toEqual({ to: GROUP, messages: [{ type: 'text', text: 'hi', sender }] });
    expect(pushes[1].body).toEqual({ to: GROUP, messages: [{ type: 'text', text: '[#吃什麼] 這家', sender }] });

    const bad = fakeFetch({ pushStatuses: [400, 200] });
    const sync2 = new PearlSync(cfg({ discordBotToken: 'x' }), new PearlSheetLog(new FakeSheets()), { fetchImpl: bad.impl });
    await sync2.handleDiscordMessage(base);
    const pushes2 = bad.calls.filter((c) => c.url.endsWith('/v2/bot/message/push'));
    expect(pushes2).toHaveLength(2);
    expect(pushes2[1].body).toEqual({ to: GROUP, messages: [{ type: 'text', text: 'Ed：hi' }] });
    expect(sync2.snapshot().discord.discordToLine).toBe(1);
  });

  it('uses the same person\'s LINE name and picture when Discord is mapped to LINE', async () => {
    const lineIcon = 'https://profile.line-scdn.net/abc';
    const base = {
      id: 'd1', channelId: '200000000000000001', guildId: '200000000000000002', channelName: 'chat-chat', isPrivate: false,
      authorId: 'A', authorName: 'Ed', authorAvatarUrl: 'https://cdn.discordapp.com/embed/avatars/0.png',
      isBot: false, isWebhook: false, content: 'hi', createdAt: 0, attachments: [],
    };
    const ok = fakeFetch({ profileName: '小明', pictureUrl: lineIcon });
    const sync = new PearlSync(cfg({ discordBotToken: 'x' }), new PearlSheetLog(new FakeSheets()), { fetchImpl: ok.impl });
    sync.setLineIdentityLookup(async (id) => (id === 'A' ? 'U' + '0'.repeat(32) : null));
    await sync.handleDiscordMessage(base);
    await sync.handleDiscordMessage({ ...base, id: 'd2', authorId: 'B', authorName: 'Bo' });
    const pushes = ok.calls.filter((c) => c.url.endsWith('/v2/bot/message/push'));
    expect(pushes[0].body).toEqual({ to: GROUP, messages: [{ type: 'text', text: 'hi', sender: { name: '小明', iconUrl: lineIcon } }] });
    // 沒有對照的人：照舊用 Discord 的名字和大頭照。
    expect(pushes[1].body).toEqual({ to: GROUP, messages: [{ type: 'text', text: 'hi', sender: { name: 'Bo', iconUrl: base.authorAvatarUrl } }] });
    expect(sync.snapshot().discord.lineAvatar).toBe(1);
  });

  it('keeps LINE sender names short and free of the word LINE', () => {
    expect(lineSender('Ed', '')).toBeNull();
    expect(lineSender('My LINE name', 'https://a/b.png')).toEqual({ name: 'My  name', iconUrl: 'https://a/b.png' });
    expect(lineSender('一二三四五六七八九十一二三四五六七八九十多', 'https://a/b.png')?.name).toHaveLength(20);
  });

  it('writes the header with the 頻道 column even when the tab already exists', async () => {
    const sheets = new FakeSheets();
    sheets.tabs.push(PEARL_LOG_TAB);
    const log = new PearlSheetLog(sheets, { flushMs: 0 });
    log.append({ at: 0, source: 'LINE', speaker: 's', kind: '文字', text: 'x', userId: 'u', messageId: '1', channel: 'LINE' });
    await log.flush();
    expect(sheets.updated[0]).toEqual([PEARL_LOG_HEADER]);
    expect(PEARL_LOG_HEADER[7]).toBe('頻道');
    expect((sheets.appended.flat() as string[][])[0][7]).toBe('LINE');
  });

  it('splits long text', () => {
    expect(splitText('a'.repeat(4500), 2000).map((p) => p.length)).toEqual([2000, 2000, 500]);
  });
});

describe('Avalon webhook state is untouched by pearl', () => {
  it('reconcileLineWebhookEndpoint does not change the module state; ensure still does', async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      const body = path.endsWith('/endpoint') ? { endpoint: 'https://a/webhook/line', active: true } : { success: true };
      return { ok: true, status: 200, text: async () => JSON.stringify(body) } as Response;
    }) as unknown as typeof fetch;
    const silent = { info: () => {}, warn: () => {}, error: () => {} };
    const before = getLineWebhookState();
    const r = await reconcileLineWebhookEndpoint({ token: 't', expected: 'https://a/webhook/line', autoset: true, fetchImpl, logger: silent });
    expect(r.action).toBe('noop');
    expect(getLineWebhookState()).toEqual(before);
    const e = await ensureLineWebhookEndpoint({ token: 't', expected: 'https://a/webhook/line', autoset: true, fetchImpl, logger: silent });
    expect(getLineWebhookState()).toEqual(e);
  });

  it('an enabled pearl reconciles its own channel without changing Avalon’s line.webhook', async () => {
    const env = {
      ...FULL_ENV,
      GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'sa@x.iam', private_key: 'k' }),
      RENDER_EXTERNAL_URL: 'https://a.onrender.com',
    };
    expect(initializePearl(env)).not.toBeNull();
    const seen: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      seen.push(`${init?.method ?? 'GET'} ${path} ${String((init?.headers as Record<string, string>)?.Authorization ?? '')}`);
      const body = path.endsWith('/endpoint') ? { endpoint: 'https://old.example/x', active: true } : { success: true };
      return { ok: true, status: 200, text: async () => JSON.stringify(body) } as Response;
    }) as unknown as typeof fetch;
    const before = getLineWebhookState();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const st = await syncPearlWebhook({ fetchImpl });
    vi.restoreAllMocks();
    expect(st?.action).toBe('updated');
    expect(st?.expected).toBe('https://a.onrender.com/webhook/line/pearl');
    expect(seen.every((c) => c.endsWith('Bearer tok'))).toBe(true);
    expect(getLineWebhookState()).toEqual(before);
    expect(pearlStatus().webhook?.action).toBe('updated');
    expect(pearlStatus().ready).toBe(true);
  });
});
