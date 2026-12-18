import { describe, it, expect } from 'vitest';
import { createHmac } from 'crypto';
import express from 'express';
import type { AddressInfo } from 'net';
import { mountJsonBodyParsers } from '../middleware/rawBody';
import { readPearlConfig } from '../bots/pearl/config';
import { PearlSheetLog, type PearlSheets } from '../bots/pearl/sheetLog';
import { PearlSync } from '../bots/pearl/sync';
import {
  PearlVoice,
  VOICE_CONFIG_TAB,
  VOICE_LOG_HEADER,
  VOICE_LOG_TAB,
  VOICE_PENDING,
  geminiText,
  voiceStamp,
  voiceToCommand,
  type VoiceLife,
} from '../bots/pearl/voice';

const OWNER = `U${'a'.repeat(32)}`;
const OTHER = `U${'b'.repeat(32)}`;
const WEBAPP = 'https://script.google.com/macros/s/AKfy-test_1/exec';
const AT = Date.UTC(2026, 11, 18, 7, 5, 9); // 台北 15:05:09

class FakeSheets {
  tabs: string[] = [VOICE_CONFIG_TAB];
  config: unknown[][] = [
    ['owner_line_user_id', OWNER],
    ['webapp_url', WEBAPP],
  ];
  appended: Array<{ range: string; values: unknown[][] }> = [];
  updated: Array<{ range: string; values: unknown[][] }> = [];
  async listTabs() {
    return this.tabs.map((title) => ({ title }));
  }
  async addTab(title: string) {
    this.tabs.push(title);
    return this.tabs.length;
  }
  async readValues(range: string) {
    if (range.includes(VOICE_CONFIG_TAB)) return this.config;
    return [];
  }
  async updateValues(range: string, values: unknown[][]) {
    this.updated.push({ range, values });
  }
  async appendValues(range: string, values: unknown[][]) {
    this.appended.push({ range, values });
  }
}

function fakeFetch(opts: { stt?: string | null; sttStatus?: number[]; save?: unknown; contentStatus?: number } = {}) {
  const calls: Array<{ url: string; method: string; body: unknown; headers: Record<string, string> }> = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    let body: unknown = init?.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        /* keep */
      }
    }
    calls.push({ url, method: (init?.method || 'GET').toUpperCase(), body, headers: (init?.headers ?? {}) as Record<string, string> });
    const res = (status: number, j: unknown, bytes = 0) =>
      ({
        ok: status < 300,
        status,
        json: async () => j,
        arrayBuffer: async () => new Uint8Array(bytes).fill(7).buffer,
      }) as unknown as Response;
    if (url.includes('/content')) return res(opts.contentStatus ?? 200, {}, 1234);
    if (url.includes('generativelanguage.googleapis.com')) {
      const st = opts.sttStatus?.shift() ?? 200;
      if (st !== 200) return res(st, {});
      return res(200, opts.stt === null ? {} : { candidates: [{ content: { parts: [{ text: opts.stt ?? '你好' }] } }] });
    }
    if (url === WEBAPP) return res(200, opts.save ?? { ok: true, audioUrl: 'https://drive.google.com/file/d/x/view' });
    return res(404, {});
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function makeLine() {
  const replies: Array<{ token?: string; userId: string; text: string }> = [];
  return {
    replies,
    line: {
      channelAccessToken: 'tok',
      displayName: async () => 'Edward',
      replyDirect: async (token: string | undefined, userId: string, text: string) => {
        replies.push({ token, userId, text });
        return true;
      },
    },
  };
}

function makeLife() {
  const seen: string[] = [];
  const life: VoiceLife = {
    async handleMessage(m) {
      seen.push(m.text);
      return { text: `已加待辦 #3（${m.text}）` };
    },
  };
  return { life, seen };
}

describe('voiceToCommand', () => {
  it('turns spoken command words into slash commands', () => {
    expect(voiceToCommand('待辦，帶珍珠打疫苗，12月20號下午3點。')).toBe('/待辦 帶珍珠打疫苗，12月20號下午3點');
    expect(voiceToCommand('新增待辦 繳電費')).toBe('/待辦 繳電費');
    expect(voiceToCommand('完成3號。')).toBe('/完成 3');
    expect(voiceToCommand('完成 3、5')).toBe('/完成 3 5');
    expect(voiceToCommand('待辦清單。')).toBe('待辦清單');
    expect(voiceToCommand('看一下待辦')).toBe('/待辦清單');
    expect(voiceToCommand('今天的行程')).toBe('/今天');
    expect(voiceToCommand('明天')).toBe('/明天');
    expect(voiceToCommand('吃什麼 日式')).toBe('/吃什麼 日式');
    expect(voiceToCommand('晚餐吃什麼？')).toBe('/吃什麼');
    expect(voiceToCommand('斜線說明')).toBe('/說明');
  });

  it('leaves ordinary speech alone', () => {
    expect(voiceToCommand('今天天氣很好，珍珠睡了一整天。')).toBe('今天天氣很好，珍珠睡了一整天。');
    expect(voiceToCommand('提醒我跟四季說晚安')).toBe('提醒我跟四季說晚安');
  });
});

describe('voice helpers', () => {
  it('stamps in Taipei time', () => {
    expect(voiceStamp(AT)).toBe('20261218_150509');
  });
  it('reads Gemini text', () => {
    expect(geminiText({ candidates: [{ content: { parts: [{ text: ' 你' }, { text: '好 ' }] } }] })).toBe('你好');
    expect(geminiText({})).toBeNull();
  });
});

describe('PearlVoice', () => {
  it('ignores anyone but the owner, without replying', async () => {
    const sheets = new FakeSheets();
    const { impl, calls } = fakeFetch();
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets, line, life: null, geminiKey: 'k', fetchImpl: impl });
    await v.handle({ userId: OTHER, messageId: 'm1', replyToken: 'r', at: AT });
    expect(replies).toEqual([]);
    expect(calls).toEqual([]);
    expect(v.snapshot().ignored).toBe(1);
  });

  it('ignores everyone when the owner is not configured', async () => {
    const sheets = new FakeSheets();
    sheets.config = [];
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets, line, life: null, geminiKey: 'k', fetchImpl: fakeFetch().impl });
    await v.handle({ userId: OWNER, messageId: 'm1', replyToken: 'r', at: AT });
    expect(replies).toEqual([]);
    expect(v.snapshot().ignored).toBe(1);
  });

  it('saves, transcribes and replies with the transcript when it is not a command', async () => {
    const sheets = new FakeSheets();
    const { impl, calls } = fakeFetch({ stt: '珍珠今天很乖' });
    const { line, replies } = makeLine();
    const { life, seen } = makeLife();
    const v = new PearlVoice({ sheets, line, life, geminiKey: 'k', fetchImpl: impl });
    await v.handle({ userId: OWNER, messageId: 'm1', replyToken: 'r', at: AT });

    expect(seen).toEqual([]);
    expect(sheets.tabs).toContain(VOICE_LOG_TAB);
    expect(sheets.updated[0].values).toEqual([VOICE_LOG_HEADER]);
    const row = sheets.appended[0].values[0];
    expect(row[1]).toBe('20261218_150509.m4a');
    expect(row[2]).toBe('m1');
    expect(String(row[3])).toMatch(/^[0-9a-f]{48}$/);
    expect(row[4]).toBe(VOICE_PENDING);
    expect(row[5]).toBe('珍珠今天很乖');

    const stt = calls.find((c) => c.url.includes('generativelanguage'))!;
    expect(stt.url).toContain('gemini-3.5-flash-lite:generateContent');
    expect(stt.headers['x-goog-api-key']).toBe('k');
    expect(stt.url).not.toContain('key=');

    const save = calls.find((c) => c.url === WEBAPP)!;
    const body = save.body as Record<string, unknown>;
    expect(body.nonce).toBe(row[3]);
    expect(body.stamp).toBe('20261218_150509');
    expect(body.transcript).toBe('珍珠今天很乖');
    expect(Buffer.from(String(body.audio), 'base64').length).toBe(1234);

    expect(replies).toEqual([{ token: 'r', userId: OWNER, text: '已存：珍珠今天很乖' }]);
    expect(v.snapshot()).toMatchObject({ received: 1, transcribed: 1, saved: 1, commands: 0, saveFailures: 0 });
  });

  it('runs a spoken command through the life commands and says so', async () => {
    const sheets = new FakeSheets();
    const { line, replies } = makeLine();
    const { life, seen } = makeLife();
    const v = new PearlVoice({ sheets, line, life, geminiKey: 'k', fetchImpl: fakeFetch({ stt: '待辦，繳電費。' }).impl });
    await v.handle({ userId: OWNER, messageId: 'm1', replyToken: 'r', at: AT });
    expect(seen).toEqual(['/待辦 繳電費']);
    expect(sheets.appended[0].values[0][6]).toBe('已加待辦 #3（/待辦 繳電費）');
    expect(replies[0].text).toBe('「待辦，繳電費。」\n已加待辦 #3（/待辦 繳電費）');
    expect(v.snapshot().commands).toBe(1);
  });

  it('moves to the next model when the account has no access to one (404)', async () => {
    const { impl, calls } = fakeFetch({ stt: '看一下待辦', sttStatus: [404, 200] });
    const v = new PearlVoice({ sheets: new FakeSheets(), line: makeLine().line, life: null, geminiKey: 'k', model: 'gemini-2.5-flash', fetchImpl: impl });
    await v.handle({ userId: OWNER, messageId: 'm1', at: AT });
    const urls = calls.filter((c) => c.url.includes('generativelanguage')).map((c) => c.url.split('/models/')[1]);
    expect(urls).toEqual(['gemini-2.5-flash:generateContent', 'gemini-3.5-flash-lite:generateContent']);
    expect(v.snapshot()).toMatchObject({ transcribed: 1, sttFailures: 0 });
  });

  it('reports stt-http-404 when no model is available', async () => {
    const { impl, calls } = fakeFetch({ sttStatus: [404, 404, 404] });
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets: new FakeSheets(), line, life: null, geminiKey: 'k', fetchImpl: impl });
    await v.handle({ userId: OWNER, messageId: 'm1', replyToken: 'r', at: AT });
    expect(calls.filter((c) => c.url.includes('generativelanguage'))).toHaveLength(2);
    expect(v.snapshot()).toMatchObject({ sttFailures: 1, saved: 1, lastError: 'stt-http-404' });
    expect(replies[0].text).toBe('語音轉文字失敗。\n原音已存進 Drive。');
  });

  it('retries the audio as audio/aac when Gemini rejects audio/mp4', async () => {
    const { impl, calls } = fakeFetch({ stt: '好', sttStatus: [400, 200] });
    const v = new PearlVoice({ sheets: new FakeSheets(), line: makeLine().line, life: null, geminiKey: 'k', fetchImpl: impl });
    await v.handle({ userId: OWNER, messageId: 'm1', at: AT });
    const mimes = calls
      .filter((c) => c.url.includes('generativelanguage'))
      .map((c) => ((c.body as { contents: Array<{ parts: Array<{ inline_data?: { mime_type: string } }> }> }).contents[0].parts[0].inline_data?.mime_type));
    expect(mimes).toEqual(['audio/mp4', 'audio/aac']);
    expect(v.snapshot().transcribed).toBe(1);
  });

  it('says transcription is paused when the Gemini quota is used up, and still saves the audio', async () => {
    for (const status of [402, 429]) {
      const { line, replies } = makeLine();
      const v = new PearlVoice({ sheets: new FakeSheets(), line, life: null, geminiKey: 'k', fetchImpl: fakeFetch({ sttStatus: [status] }).impl });
      await v.handle({ userId: OWNER, messageId: 'm1', replyToken: 'r', at: AT });
      expect(replies[0].text).toBe('語音轉文字暫停（Gemini 額度用完）。\n原音已存進 Drive。');
      expect(v.snapshot()).toMatchObject({ sttFailures: 1, saved: 1, lastError: `stt-http-${status}` });
    }
  });

  it('still saves the audio when no Gemini key is set', async () => {
    const sheets = new FakeSheets();
    const { impl, calls } = fakeFetch();
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets, line, life: null, fetchImpl: impl });
    await v.handle({ userId: OWNER, messageId: 'm1', replyToken: 'r', at: AT });
    expect(calls.some((c) => c.url.includes('generativelanguage'))).toBe(false);
    expect(calls.some((c) => c.url === WEBAPP)).toBe(true);
    expect(replies[0].text).toBe('語音轉文字還沒設定。\n原音已存進 Drive。');
    expect(v.snapshot()).toMatchObject({ stt: false, saved: 1 });
  });

  it('says so when Drive saving fails, but keeps the sheet row', async () => {
    const sheets = new FakeSheets();
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets, line, life: null, geminiKey: 'k', fetchImpl: fakeFetch({ stt: '嗨', save: { ok: false, error: 'bad-nonce' } }).impl });
    await v.handle({ userId: OWNER, messageId: 'm1', replyToken: 'r', at: AT });
    expect(sheets.appended).toHaveLength(1);
    expect(replies[0].text).toBe('已存：嗨\n（原音還沒存進 Drive，先記在試算表。）');
    expect(v.snapshot()).toMatchObject({ saveFailures: 1, lastError: 'save-bad-nonce' });
  });

  it('asks to resend when the audio cannot be downloaded', async () => {
    const sheets = new FakeSheets();
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets, line, life: null, geminiKey: 'k', fetchImpl: fakeFetch({ contentStatus: 404 }).impl });
    await v.handle({ userId: OWNER, messageId: 'm1', replyToken: 'r', at: AT });
    expect(sheets.appended).toEqual([]);
    expect(replies[0].text).toBe('語音沒下載到，再傳一次。');
  });
});

describe('PearlSync routes only 1:1 audio to the voice hook', () => {
  const SECRET = 'pearl-voice-secret';
  const GROUP = 'Cgroup-pearl';
  const cfg = readPearlConfig({
    PEARL_LINE_CHANNEL_ACCESS_TOKEN: 'tok',
    PEARL_LINE_CHANNEL_SECRET: SECRET,
    PEARL_LINE_GROUP_ID: GROUP,
    PEARL_LOG_SHEET_ID: 'sheet-1',
  });
  class LogSheets implements PearlSheets {
    appended: unknown[][][] = [];
    async listTabs() {
      return [];
    }
    async addTab() {
      return 1;
    }
    async updateValues() {}
    async appendValues(_r: string, v: unknown[][]) {
      this.appended.push(v);
    }
  }

  async function post(sync: PearlSync, payload: unknown) {
    const app = express();
    mountJsonBodyParsers(app);
    let done: Promise<void> = Promise.resolve();
    app.post('/w', (req, res) => {
      done = sync.handleWebhook(req, res);
    });
    const server = app.listen(0);
    const body = JSON.stringify(payload);
    try {
      await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/w`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-line-signature': createHmac('sha256', SECRET).update(body).digest('base64') },
        body,
      });
      await done;
    } finally {
      server.close();
    }
  }

  const ev = (source: Record<string, unknown>, message: Record<string, unknown>, id = `e-${Math.random()}`) => ({
    type: 'message',
    webhookEventId: id,
    replyToken: 'rt',
    timestamp: AT,
    source,
    message,
  });

  it('sends 1:1 audio to the hook, keeps group audio as a log row, ignores 1:1 text', async () => {
    const sheets = new LogSheets();
    const log = new PearlSheetLog(sheets, { flushMs: 0 });
    const noop = (async () => ({ ok: true, status: 200, json: async () => ({}) })) as unknown as typeof fetch;
    const sync = new PearlSync(cfg, log, { fetchImpl: noop });
    const got: unknown[] = [];
    sync.setDirectAudioHook(async (e) => {
      got.push(e);
    });
    await post(sync, {
      events: [
        ev({ type: 'user', userId: OWNER }, { id: 'a1', type: 'audio' }, 'same'),
        ev({ type: 'user', userId: OWNER }, { id: 'a1', type: 'audio' }, 'same'),
        ev({ type: 'user', userId: OWNER }, { id: 't1', type: 'text', text: 'hi' }),
        ev({ type: 'group', groupId: GROUP, userId: OWNER }, { id: 'a2', type: 'audio' }),
      ],
    });
    await log.flush();
    expect(got).toEqual([{ userId: OWNER, messageId: 'a1', replyToken: 'rt', at: AT }]);
    expect(sync.snapshot()).toMatchObject({ duplicates: 1, otherSource: 1, messages: 1 });
    expect(sheets.appended.flat().map((r) => r[3])).toEqual(['語音']);
  });
});
