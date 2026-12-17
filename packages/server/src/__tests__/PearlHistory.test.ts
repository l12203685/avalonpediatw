import { describe, it, expect } from 'vitest';
import {
  PEARL_HISTORY_DONE,
  PEARL_HISTORY_NO_ACCESS,
  PEARL_HISTORY_PRIVATE,
  PEARL_HISTORY_RUNNING,
  PEARL_HISTORY_STATUS_HEADER,
  PEARL_HISTORY_STATUS_TAB,
  PEARL_HISTORY_TAB,
  historyRow,
  isPrivateGuildChannel,
  isUserMessage,
  runDiscordHistoryImport,
  snowflakeCompare,
  type HistorySheets,
  type RawDiscordChannel,
  type RawDiscordMessage,
} from '../bots/pearl/history';
import { PEARL_LOG_HEADER } from '../bots/pearl/sheetLog';
import type { CellValue, SheetTab } from '../bots/digest/sheets';

const GUILD = '900';
const MAIN = '901';

/** 記憶體裡的試算表：tab → 列。range 看 tab 名稱和起始列。 */
class FakeSheets implements HistorySheets {
  tabs = new Map<string, CellValue[][]>();
  appends = 0;
  failAppendAt: number | null = null;
  private split(range: string): { tab: string; row: number } {
    const tab = range.slice(0, range.lastIndexOf('!')).replace(/^'|'$/g, '');
    const cells = range.slice(range.lastIndexOf('!') + 1);
    return { tab, row: Number(/\d+/.exec(cells)?.[0] ?? '1') };
  }
  async listTabs(): Promise<SheetTab[]> {
    return [...this.tabs.keys()].map((title, i) => ({ title, sheetId: i }) as unknown as SheetTab);
  }
  async addTab(title: string): Promise<number> {
    this.tabs.set(title, []);
    return this.tabs.size;
  }
  async readValues(range: string): Promise<unknown[][]> {
    const { tab, row } = this.split(range);
    const rows = (this.tabs.get(tab) ?? []).slice(row - 1);
    return range.slice(range.lastIndexOf('!') + 1).startsWith('G') ? rows.map((r) => [r[6], r[7]]) : rows;
  }
  async updateValues(range: string, values: CellValue[][]): Promise<void> {
    const { tab, row } = this.split(range);
    const rows = this.tabs.get(tab) ?? [];
    values.forEach((v, i) => {
      rows[row - 1 + i] = v;
    });
    this.tabs.set(tab, rows);
  }
  async appendValues(range: string, values: CellValue[][]): Promise<void> {
    this.appends++;
    if (this.failAppendAt !== null && this.appends === this.failAppendAt) throw new Error('boom');
    this.tabs.get(this.split(range).tab)!.push(...values);
  }
  status(): CellValue[][] {
    return (this.tabs.get(PEARL_HISTORY_STATUS_TAB) ?? []).slice(1);
  }
}

function msg(id: number, extra: Partial<RawDiscordMessage> = {}): RawDiscordMessage {
  return {
    id: String(1_150_000_000_000_000_000n + BigInt(id)),
    type: 0,
    content: `m${id}`,
    timestamp: new Date(Date.UTC(2024, 0, 1) + id * 60_000).toISOString(),
    author: { id: 'u1', username: 'edward', global_name: 'Edward' },
    ...extra,
  };
}

function channel(id: string, name: string, position: number, extra: Partial<RawDiscordChannel> = {}): RawDiscordChannel {
  return { id, type: 0, name, position, ...extra };
}

const privateOverwrite = { id: GUILD, type: 0, allow: '0', deny: String(1n << 10n) };

/** 假的 Discord：頻道清單；每個頻道 after 之後最舊的 100 則，回傳時新的在前（和 Discord 一樣）。 */
function fakeDiscord(
  channels: RawDiscordChannel[],
  messages: Record<string, RawDiscordMessage[]>,
  opts: { rateLimitOnce?: boolean; statusFor?: Record<string, number>; guildStatus?: number } = {},
) {
  let limited = false;
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    if (opts.rateLimitOnce && !limited) {
      limited = true;
      return new Response(JSON.stringify({ retry_after: 0.01 }), { status: 429 });
    }
    const u = new URL(url);
    if (u.pathname.endsWith(`/guilds/${GUILD}/channels`)) {
      if (opts.guildStatus) return new Response('{}', { status: opts.guildStatus });
      return new Response(JSON.stringify(channels), { status: 200 });
    }
    const id = /\/channels\/(\d+)\/messages/.exec(u.pathname)?.[1] ?? '';
    if (opts.statusFor?.[id]) return new Response('{}', { status: opts.statusFor[id] });
    const after = u.searchParams.get('after') ?? '0';
    const page = (messages[id] ?? [])
      .filter((m) => snowflakeCompare(m.id, after) > 0)
      .sort((a, b) => snowflakeCompare(a.id, b.id))
      .slice(0, 100)
      .reverse();
    return new Response(JSON.stringify(page), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const noSleep = async (): Promise<void> => undefined;
const base = { botToken: 't', guildId: GUILD, mainChannelId: MAIN, sleep: noSleep };

describe('pearl Discord history import', () => {
  it('imports every public text channel oldest first with its name, skips private and voice, then is done', async () => {
    const chat = Array.from({ length: 250 }, (_, i) => msg(i + 1));
    const photos = [msg(1001), msg(1002)];
    const channels = [
      channel('903', '照片牆', 3),
      channel(MAIN, 'chat-chat', 0),
      channel('904', '狒狒筆記本', 1, { permission_overwrites: [privateOverwrite] }),
      { id: '905', type: 2, name: 'General', position: 0 },
    ];
    const sheets = new FakeSheets();
    const d = fakeDiscord(channels, { [MAIN]: chat, '903': photos, '904': [msg(2001)] }, { rateLimitOnce: true });
    const r = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: d.fetchImpl });
    expect(r).toMatchObject({ status: 'done', rowsWritten: 252, channels: 2 });
    const rows = sheets.tabs.get(PEARL_HISTORY_TAB)!;
    expect(rows[0]).toEqual(PEARL_LOG_HEADER);
    expect(rows.slice(1).map((x) => x[4])).toEqual([...chat, ...photos].map((m) => m.content));
    expect(rows[1][7]).toBe('chat-chat');
    expect(rows[251][7]).toBe('照片牆');
    expect(sheets.tabs.get(PEARL_HISTORY_STATUS_TAB)![0]).toEqual(PEARL_HISTORY_STATUS_HEADER);
    expect(sheets.status().map((s) => [s[0], s[2]])).toEqual([
      [MAIN, PEARL_HISTORY_DONE],
      ['904', PEARL_HISTORY_PRIVATE],
      ['903', PEARL_HISTORY_DONE],
    ]);
    expect(d.calls.some((c) => c.includes('/channels/904/messages'))).toBe(false);
    expect(d.calls.some((c) => c.includes('/channels/905/messages'))).toBe(false);

    const again = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: d.fetchImpl });
    expect(again.status).toBe('already-done');
    expect(sheets.tabs.get(PEARL_HISTORY_TAB)!.length).toBe(253);
  });

  it('picks up a channel created later on the next run', async () => {
    const sheets = new FakeSheets();
    const first = fakeDiscord([channel(MAIN, 'chat-chat', 0)], { [MAIN]: [msg(1)] });
    await runDiscordHistoryImport({ ...base, sheets, fetchImpl: first.fetchImpl });
    const later = fakeDiscord([channel(MAIN, 'chat-chat', 0), channel('906', '想買清單', 5)], { [MAIN]: [msg(1)], '906': [msg(3001)] });
    const r = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: later.fetchImpl });
    expect(r).toMatchObject({ status: 'done', rowsWritten: 1, channels: 1 });
    expect(later.calls.some((c) => c.includes(`/channels/${MAIN}/messages`))).toBe(false);
    expect(sheets.status().map((s) => s[1])).toEqual(['chat-chat', '想買清單']);
  });

  it('resumes after a failure from the saved id without duplicates', async () => {
    const all = Array.from({ length: 230 }, (_, i) => msg(i + 1));
    const sheets = new FakeSheets();
    sheets.failAppendAt = 2;
    const d = fakeDiscord([channel(MAIN, 'chat-chat', 0)], { [MAIN]: all });
    const first = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: d.fetchImpl });
    expect(first.status).toBe('failed');
    expect(first.rowsWritten).toBe(100);
    expect(sheets.status()[0][2]).toBe(PEARL_HISTORY_RUNNING);
    expect(sheets.status()[0][3]).toBe(all[99].id);
    sheets.failAppendAt = null;
    const second = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: d.fetchImpl });
    expect(second.status).toBe('done');
    const ids = sheets.tabs.get(PEARL_HISTORY_TAB)!.slice(1).map((x) => x[6]);
    expect(ids).toEqual(all.map((m) => m.id));
  });

  it('gives up on a hung Discord call instead of waiting forever, then resumes', async () => {
    const all = Array.from({ length: 150 }, (_, i) => msg(i + 1));
    const sheets = new FakeSheets();
    const d = fakeDiscord([channel(MAIN, 'chat-chat', 0)], { [MAIN]: all });
    let calls = 0;
    const hanging = (async (url: string, init?: RequestInit) => {
      calls++;
      if (calls >= 3) return new Promise<Response>(() => undefined);
      return d.fetchImpl(url, init);
    }) as unknown as typeof fetch;
    const first = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: hanging, callTimeoutMs: 5 });
    expect(first.status).toBe('failed');
    expect(first.error).toBe('discord timeout');
    expect(sheets.status()[0][2]).toBe(PEARL_HISTORY_RUNNING);
    const second = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: d.fetchImpl });
    expect(second.status).toBe('done');
    expect(sheets.tabs.get(PEARL_HISTORY_TAB)!.slice(1).map((x) => x[6])).toEqual(all.map((m) => m.id));
  });

  it('does not duplicate a page that reached the sheet although the status write did not', async () => {
    const all = Array.from({ length: 150 }, (_, i) => msg(i + 1));
    const sheets = new FakeSheets();
    const d = fakeDiscord([channel(MAIN, 'chat-chat', 0)], { [MAIN]: all });
    const realUpdate = sheets.updateValues.bind(sheets);
    let statusWrites = 0;
    sheets.updateValues = async (range: string, values: CellValue[][]) => {
      if (range.includes(PEARL_HISTORY_STATUS_TAB) && !range.includes('A1:') && ++statusWrites <= 2) throw new Error('boom');
      return realUpdate(range, values);
    };
    const first = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: d.fetchImpl });
    expect(first.status).toBe('failed');
    expect(sheets.tabs.get(PEARL_HISTORY_TAB)!.length).toBe(101);
    const second = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: d.fetchImpl });
    expect(second.status).toBe('done');
    expect(sheets.tabs.get(PEARL_HISTORY_TAB)!.slice(1).map((x) => x[6])).toEqual(all.map((m) => m.id));
  });

  it('marks a channel the bot cannot read and carries on with the rest', async () => {
    const sheets = new FakeSheets();
    const d = fakeDiscord([channel(MAIN, 'chat-chat', 0), channel('907', '上課學習', 1)], { [MAIN]: [msg(1)], '907': [] }, { statusFor: { [MAIN]: 403 } });
    const r = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: d.fetchImpl });
    expect(r.status).toBe('done');
    expect(sheets.status().map((s) => s[2])).toEqual([PEARL_HISTORY_NO_ACCESS, PEARL_HISTORY_DONE]);
  });

  it('stops on 401 without writing any done mark', async () => {
    const sheets = new FakeSheets();
    const d = fakeDiscord([], {}, { guildStatus: 401 });
    const r = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: d.fetchImpl });
    expect(r.status).toBe('failed');
    expect(r.error).toBe('discord 401');
    expect(sheets.status()).toEqual([]);
  });

  it('formats rows like the live sync and marks relayed messages', () => {
    const img = historyRow(msg(1, { content: '', attachments: [{ filename: 'a.png', content_type: 'image/png' }] }), '照片牆');
    expect(img.kind).toBe('圖片');
    expect(img.text).toBe('[圖片]');
    expect(img.channel).toBe('照片牆');
    const file = historyRow(msg(2, { attachments: [{ filename: 'x.pdf', content_type: 'application/pdf' }], sticker_items: [{ name: 'cat' }] }));
    expect(file.text).toBe('m2\n[檔案] x.pdf\n[貼圖] cat');
    expect(file.source).toBe('DC');
    const relayed = historyRow(msg(3, { webhook_id: 'w', author: { id: 'w', username: '可可', bot: true } }));
    expect(relayed.kind).toBe('轉貼');
    expect(relayed.speaker).toBe('可可');
    const nick = historyRow(msg(4, { member: { nick: '小名' } }));
    expect(nick.speaker).toBe('小名');
    expect(isUserMessage(msg(5, { type: 7 }))).toBe(false);
    expect(isUserMessage(msg(6, { type: 19 }))).toBe(true);
    expect(isPrivateGuildChannel(channel('1', 'a', 0, { permission_overwrites: [privateOverwrite] }), GUILD)).toBe(true);
    expect(isPrivateGuildChannel(channel('1', 'a', 0, { permission_overwrites: [{ id: GUILD, deny: '2048' }] }), GUILD)).toBe(false);
  });

  it('skips system messages but keeps paging past them', async () => {
    const all = [msg(1, { type: 7 }), msg(2), msg(3, { type: 6 })];
    const sheets = new FakeSheets();
    const d = fakeDiscord([channel(MAIN, 'chat-chat', 0)], { [MAIN]: all });
    const r = await runDiscordHistoryImport({ ...base, sheets, fetchImpl: d.fetchImpl });
    expect(r.status).toBe('done');
    expect(r.rowsWritten).toBe(1);
    expect(sheets.status()[0][3]).toBe(all[2].id);
  });
});
