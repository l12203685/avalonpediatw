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
  formatFilter,
  geminiText,
  parseFilter,
  voiceStamp,
  voiceToCommand,
  type VoiceLife,
  DM_NOT_COMMAND,
} from '../bots/pearl/voice';
import { setFilterCategories, setPearlMembers } from '../bots/pearl/settings';
import { SAMPLE_MEMBERS } from './fixtures/pearlMembers';

setPearlMembers(SAMPLE_MEMBERS);
setFilterCategories([{ name: '工作', hint: '程式' }, { name: '貓腳印', hint: '行程' }, { name: '財務', hint: '帳' }]);


const OWNER = `U${'a'.repeat(32)}`;
const OTHER = `U${'b'.repeat(32)}`;
const OWNER_DC = '300000000000000001';
const OTHER_DC = '300000000000000002';
const PARTNER = `U${'c'.repeat(32)}`;
const PARTNER_DC = '300000000000000003';
const WEBAPP = 'https://script.google.com/macros/s/AKfy-test_1/exec';
const AT = Date.UTC(2026, 11, 18, 7, 5, 9); // 台北 15:05:09

class FakeSheets {
  tabs: string[] = [VOICE_CONFIG_TAB];
  config: unknown[][] = [
    ['owner_line_user_id', OWNER],
    ['webapp_url', WEBAPP],
    ['owner_discord_user_id', OWNER_DC],
    ['trusted_line_user_ids', `${PARTNER}, not-an-id`],
    ['trusted_discord_user_ids', PARTNER_DC],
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

const isFilterCall = (body: unknown) =>
  (body as { generationConfig?: { responseMimeType?: string } })?.generationConfig?.responseMimeType === 'application/json';

function fakeFetch(
  opts: { stt?: string | null; sttStatus?: number[]; save?: unknown; contentStatus?: number; filter?: unknown; filterStatus?: number } = {},
) {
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
    if (url.includes('generativelanguage.googleapis.com') && isFilterCall(body)) {
      if (opts.filterStatus) return res(opts.filterStatus, {});
      const f = opts.filter ?? { is_command: false, commands: [] };
      return res(200, { candidates: [{ content: { parts: [{ text: typeof f === 'string' ? f : JSON.stringify(f) }] } }] });
    }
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
      displayName: async () => '小明',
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
    expect(voiceToCommand('待辦，洗車，12月20號下午3點。')).toBe('/待辦 洗車，12月20號下午3點');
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

    const stt = calls.find((c) => c.url.includes('generativelanguage') && !isFilterCall(c.body))!;
    expect(stt.url).toContain('gemini-3.5-flash-lite:generateContent');
    expect(stt.headers['x-goog-api-key']).toBe('k');
    expect(stt.url).not.toContain('key=');

    const save = calls.find((c) => c.url === WEBAPP)!;
    const body = save.body as Record<string, unknown>;
    expect(body.nonce).toBe(row[3]);
    expect(body.stamp).toBe('20261218_150509');
    expect(body.transcript).toBe('珍珠今天很乖');
    expect(Buffer.from(String(body.audio), 'base64').length).toBe(1234);
    expect(body.kind).toBe('audio');
    expect(body.filter).toBe('非指令');

    expect(replies).toEqual([{ token: 'r', userId: OWNER, text: '已存：珍珠今天很乖\n收到，當閒聊存檔，不交辦。' }]);
    expect(v.snapshot()).toMatchObject({ received: 1, transcribed: 1, saved: 1, commands: 0, saveFailures: 0, filtered: 1, instructions: 0 });
  });

  it('runs a spoken command through the life commands and says so', async () => {
    const sheets = new FakeSheets();
    const { line, replies } = makeLine();
    const { life, seen } = makeLife();
    const v = new PearlVoice({ sheets, line, life, geminiKey: 'k', fetchImpl: fakeFetch({ stt: '待辦，繳電費。' }).impl });
    await v.handle({ userId: OWNER, messageId: 'm1', replyToken: 'r', at: AT });
    expect(seen).toEqual(['/待辦 繳電費']);
    expect(sheets.appended[0].values[0][6]).toBe('已加待辦 #3（/待辦 繳電費）');
    expect(replies[0].text).toBe('「待辦，繳電費。」\n已加待辦 #3（/待辦 繳電費）\n收到，當閒聊存檔，不交辦。');
    expect(v.snapshot().commands).toBe(1);
  });

  it('moves to the next model when the account has no access to one (404)', async () => {
    const { impl, calls } = fakeFetch({ stt: '看一下待辦', sttStatus: [404, 200] });
    const v = new PearlVoice({ sheets: new FakeSheets(), line: makeLine().line, life: null, geminiKey: 'k', model: 'gemini-2.5-flash', fetchImpl: impl });
    await v.handle({ userId: OWNER, messageId: 'm1', at: AT });
    const urls = calls.filter((c) => c.url.includes('generativelanguage') && !isFilterCall(c.body)).map((c) => c.url.split('/models/')[1]);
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
      .filter((c) => c.url.includes('generativelanguage') && !isFilterCall(c.body))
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
    expect(replies[0].text).not.toContain('交辦');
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

describe('command filter helpers', () => {
  it('parses the Gemini JSON answer', () => {
    expect(parseFilter('{"is_command": true, "commands": [{"category": "工作", "text": " 把 ZERO 週報 寄給我 "}, {"category": "亂寫", "text": "訂週六晚餐"}]}')).toEqual({
      isCommand: true,
      commands: [
        { category: '工作', text: '把 ZERO 週報 寄給我' },
        { category: '其他', text: '訂週六晚餐' },
      ],
    });
    expect(parseFilter('```json\n{"is_command": false, "commands": []}\n```')).toEqual({ isCommand: false, commands: [] });
    expect(parseFilter('{"is_command": true, "commands": []}')).toEqual({ isCommand: false, commands: [] });
    expect(parseFilter('not json')).toBeNull();
    expect(parseFilter('{"commands": []}')).toBeNull();
    expect(parseFilter(null)).toBeNull();
  });

  it('formats the first line as 指令 or 非指令', () => {
    expect(formatFilter({ isCommand: false, commands: [] })).toBe('非指令');
    expect(formatFilter({ isCommand: true, commands: [{ category: '財務', text: '查這個月信用卡' }] })).toBe('指令\n- [財務] 查這個月信用卡');
    expect(formatFilter(null).split('\n')[0]).toBe('指令');
  });
});

describe('PearlVoice text messages', () => {
  it('ignores 1:1 text from anyone but the owner, without replying or calling out', async () => {
    const sheets = new FakeSheets();
    const { impl, calls } = fakeFetch();
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets, line, life: null, geminiKey: 'k', fetchImpl: impl });
    await v.handleText({ userId: OTHER, messageId: 't1', text: '幫我查帳', replyToken: 'r', at: AT });
    expect(replies).toEqual([]);
    expect(calls).toEqual([]);
    expect(sheets.appended).toEqual([]);
    expect(v.snapshot()).toMatchObject({ ignored: 1, texts: 0 });
  });

  it('filters the owner text, logs a .txt row and sends the filter to the web app without audio', async () => {
    const sheets = new FakeSheets();
    const { impl, calls } = fakeFetch({
      filter: { is_command: true, commands: [{ category: '工作', text: '把 ZERO 週報寄給我' }, { category: '貓腳印', text: '提醒我週六洗車' }] },
    });
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets, line, life: null, geminiKey: 'k', fetchImpl: impl });
    const text = '今天好累喔。把 ZERO 週報寄給我，然後提醒我週六洗車';
    await v.handleText({ userId: OWNER, messageId: 't1', text, replyToken: 'r', at: AT });

    const row = sheets.appended[0].values[0];
    expect(row[1]).toBe('20261218_150509.txt');
    expect(row[5]).toBe(text);
    expect(row[4]).toBe(VOICE_PENDING);

    const filterCall = calls.find((c) => isFilterCall(c.body))!;
    expect(filterCall.url).toContain('gemini-3.5-flash-lite:generateContent');
    expect(JSON.stringify(filterCall.body)).toContain(text);

    const save = calls.find((c) => c.url === WEBAPP)!.body as Record<string, unknown>;
    expect(save).toMatchObject({ kind: 'text', nonce: row[3], stamp: '20261218_150509', transcript: text });
    expect(save.audio).toBeUndefined();
    expect(save.filter).toBe('指令\n- [工作] 把 ZERO 週報寄給我\n- [貓腳印] 提醒我週六洗車');

    expect(replies).toEqual([{ token: 'r', userId: OWNER, text: '收到，2 件指令已交辦。' }]);
    expect(v.snapshot()).toMatchObject({ texts: 1, filtered: 1, instructions: 1, saved: 1, filterFailures: 0 });
  });

  it('marks chit-chat as 非指令 but still keeps it', async () => {
    const sheets = new FakeSheets();
    const { impl, calls } = fakeFetch();
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets, line, life: null, geminiKey: 'k', fetchImpl: impl });
    await v.handleText({ userId: OWNER, messageId: 't1', text: '哈哈珍珠又在睡', replyToken: 'r', at: AT });
    expect((calls.find((c) => c.url === WEBAPP)!.body as Record<string, unknown>).filter).toBe('非指令');
    expect(replies[0].text).toBe('收到，當閒聊存檔，不交辦。');
    expect(v.snapshot().instructions).toBe(0);
  });

  it('labels the message 指令 when the filter fails, so nothing is lost', async () => {
    for (const opts of [{ filterStatus: 429 }, { filter: 'oops' }]) {
      const { impl, calls } = fakeFetch(opts);
      const { line, replies } = makeLine();
      const v = new PearlVoice({ sheets: new FakeSheets(), line, life: null, geminiKey: 'k', fetchImpl: impl });
      await v.handleText({ userId: OWNER, messageId: 't1', text: '幫我看一下明天行程', replyToken: 'r', at: AT });
      expect(String((calls.find((c) => c.url === WEBAPP)!.body as Record<string, unknown>).filter).split('\n')[0]).toBe('指令');
      expect(replies[0].text).toBe('收到，已放進收件匣。');
      expect(v.snapshot()).toMatchObject({ filterFailures: 1, instructions: 1 });
    }
  });

  it('works without a Gemini key (no filter call, labelled 指令)', async () => {
    const { impl, calls } = fakeFetch();
    const v = new PearlVoice({ sheets: new FakeSheets(), line: makeLine().line, life: null, fetchImpl: impl });
    await v.handleText({ userId: OWNER, messageId: 't1', text: '記得繳電費', at: AT });
    expect(calls.some((c) => c.url.includes('generativelanguage'))).toBe(false);
    expect(String((calls.find((c) => c.url === WEBAPP)!.body as Record<string, unknown>).filter).startsWith('指令')).toBe(true);
  });

  it('runs typed slash commands through the life commands first', async () => {
    const { life, seen } = makeLife();
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets: new FakeSheets(), line, life, geminiKey: 'k', fetchImpl: fakeFetch().impl });
    await v.handleText({ userId: OWNER, messageId: 't1', text: '/待辦 繳電費', replyToken: 'r', at: AT });
    expect(seen).toEqual(['/待辦 繳電費']);
    expect(replies[0].text).toBe('已加待辦 #3（/待辦 繳電費）\n收到，當閒聊存檔，不交辦。');
  });

  it('says so when the inbox save fails', async () => {
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets: new FakeSheets(), line, life: null, geminiKey: 'k', fetchImpl: fakeFetch({ save: { ok: false, error: 'bad-nonce' } }).impl });
    await v.handleText({ userId: OWNER, messageId: 't1', text: '幫我訂位', replyToken: 'r', at: AT });
    expect(replies[0].text).toBe('收到，但還沒放進收件匣，先記在試算表。');
    expect(v.snapshot()).toMatchObject({ saveFailures: 1, lastError: 'save-bad-nonce' });
  });
});

describe('PearlVoice group todos', () => {
  const todo = (platform: 'LINE' | 'DC', authorId: string, speaker: string, text = '週六洗車') => ({
    id: 7,
    text,
    date: '2026-12-26',
    time: '',
    msg: { platform, text: `/待辦 ${text}`, speaker, authorId, messageId: 'g1', at: AT },
  });

  it('labels a todo the owner added on LINE as 指令, with its category', async () => {
    const sheets = new FakeSheets();
    const { impl, calls } = fakeFetch({ filter: { is_command: true, commands: [{ category: '貓腳印', text: '週六洗車' }] } });
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets, line, life: null, geminiKey: 'k', fetchImpl: impl });
    await v.handleGroupTodo(todo('LINE', OWNER, '小明'));
    const row = sheets.appended[0].values[0];
    expect(row[1]).toBe('20261218_150509.todo');
    expect(row[5]).toBe('/待辦 週六洗車');
    expect(row[6]).toBe('已記進貓腳印待辦 #7（小明在 LINE 加的，2026-12-26）');
    const save = calls.find((c) => c.url === WEBAPP)!.body as Record<string, unknown>;
    expect(save).toMatchObject({ kind: 'todo', filter: '指令\n- [貓腳印] 週六洗車' });
    expect(replies).toEqual([]);
    expect(v.snapshot()).toMatchObject({ groupTodos: 1, ownerTodos: 1, saved: 1 });
  });

  it('labels a todo from anyone other than 小明 and 小華 as 他人待辦', async () => {
    for (const t of [todo('LINE', OTHER, '訪客'), todo('DC', OTHER_DC, 'guest'), todo('LINE', '', '訪客')]) {
      const { impl, calls } = fakeFetch();
      const v = new PearlVoice({ sheets: new FakeSheets(), line: makeLine().line, life: null, geminiKey: 'k', fetchImpl: impl });
      await v.handleGroupTodo(t);
      expect((calls.find((c) => c.url === WEBAPP)!.body as Record<string, unknown>).filter).toBe('他人待辦\n- [其他] 週六洗車');
      expect(v.snapshot()).toMatchObject({ groupTodos: 1, ownerTodos: 0 });
    }
  });

  it('recognises the owner on Discord by the configured Discord id only', async () => {
    const { impl, calls } = fakeFetch();
    const v = new PearlVoice({ sheets: new FakeSheets(), line: makeLine().line, life: null, geminiKey: 'k', fetchImpl: impl });
    await v.handleGroupTodo(todo('DC', OWNER_DC, 'Ed'));
    expect(String((calls.find((c) => c.url === WEBAPP)!.body as Record<string, unknown>).filter).split('\n')[0]).toBe('指令');

    const sheets = new FakeSheets();
    sheets.config = sheets.config.filter((r) => r[0] !== 'owner_discord_user_id');
    const f2 = fakeFetch();
    const v2 = new PearlVoice({ sheets, line: makeLine().line, life: null, geminiKey: 'k', fetchImpl: f2.impl });
    await v2.handleGroupTodo(todo('DC', OWNER_DC, 'Ed'));
    expect(String((f2.calls.find((c) => c.url === WEBAPP)!.body as Record<string, unknown>).filter).split('\n')[0]).toBe('他人待辦');
    expect(v2.snapshot()).toMatchObject({ groupTodos: 1, ownerTodos: 0 });
  });
});

describe('PearlVoice trusted group members', () => {
  const todo = (platform: 'LINE' | 'DC', authorId: string, speaker: string) => ({
    id: 8,
    text: '買貓砂',
    date: '',
    time: '',
    msg: { platform, text: '/待辦 買貓砂', speaker, authorId, messageId: 'g2', at: AT },
  });
  const gmsg = (text: string, authorId = PARTNER, platform: 'LINE' | 'DC' = 'LINE') => ({ platform, text, speaker: '小華', authorId, messageId: 'g3', at: AT });

  it('labels todos from 小華 (LINE or Discord) as 指令', async () => {
    for (const t of [todo('LINE', PARTNER, '小華'), todo('DC', PARTNER_DC, 'Bob')]) {
      const { impl, calls } = fakeFetch();
      const v = new PearlVoice({ sheets: new FakeSheets(), line: makeLine().line, life: null, geminiKey: 'k', fetchImpl: impl });
      await v.handleGroupTodo(t);
      expect(String((calls.find((c) => c.url === WEBAPP)!.body as Record<string, unknown>).filter).split('\n')[0]).toBe('指令');
    }
  });

  it('sends a planning message from 小華 to the inbox as 指令 with the group prompt', async () => {
    const sheets = new FakeSheets();
    const { impl, calls } = fakeFetch({ filter: { is_command: true, commands: [{ category: '貓腳印', text: '週六下午洗車' }] } });
    const { line, replies } = makeLine();
    const v = new PearlVoice({ sheets, line, life: null, geminiKey: 'k', fetchImpl: impl });
    await v.handleGroupMessage(gmsg('週六下午要去洗車喔'));
    const f = calls.find((c) => isFilterCall(c.body))!;
    expect(JSON.stringify(f.body)).toContain('貓腳印');
    expect(JSON.stringify(f.body)).toContain('週六下午要去洗車喔');
    const row = sheets.appended[0].values[0];
    expect(row[1]).toBe('20261218_150509.msg');
    expect(row[6]).toBe('貓腳印群組訊息（小華在 LINE 說的）');
    const save = calls.find((c) => c.url === WEBAPP)!.body as Record<string, unknown>;
    expect(save).toMatchObject({ kind: 'group', filter: '指令\n- [貓腳印] 週六下午洗車' });
    expect(replies).toEqual([]);
    expect(v.snapshot()).toMatchObject({ groupMessages: 1, groupInstructions: 1, saved: 1 });
  });

  it('writes nothing for chit-chat', async () => {
    const sheets = new FakeSheets();
    const { impl, calls } = fakeFetch();
    const v = new PearlVoice({ sheets, line: makeLine().line, life: null, geminiKey: 'k', fetchImpl: impl });
    await v.handleGroupMessage(gmsg('貓貓好想她喔', OWNER));
    expect(calls.filter((c) => isFilterCall(c.body))).toHaveLength(1);
    expect(sheets.appended).toEqual([]);
    expect(calls.some((c) => c.url === WEBAPP)).toBe(false);
    expect(v.snapshot()).toMatchObject({ groupMessages: 1, groupInstructions: 0 });
  });

  it('skips other people, short messages, bare links and a missing Gemini key without calling out', async () => {
    const { impl, calls } = fakeFetch();
    const v = new PearlVoice({ sheets: new FakeSheets(), line: makeLine().line, life: null, geminiKey: 'k', fetchImpl: impl });
    await v.handleGroupMessage(gmsg('幫我們訂週六晚餐', OTHER));
    await v.handleGroupMessage(gmsg('幫我們訂週六晚餐', OTHER_DC, 'DC'));
    await v.handleGroupMessage(gmsg('好喔'));
    await v.handleGroupMessage(gmsg('https://maps.app.goo.gl/abc'));
    await v.handleGroupMessage({ ...gmsg('幫我們訂週六晚餐'), authorId: undefined });
    const noKey = new PearlVoice({ sheets: new FakeSheets(), line: makeLine().line, life: null, fetchImpl: impl });
    await noKey.handleGroupMessage(gmsg('幫我們訂週六晚餐'));
    expect(calls).toEqual([]);
    expect(v.snapshot().groupMessages).toBe(0);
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

  it('sends 1:1 text to the text hook once, and keeps group text in the group log', async () => {
    const sheets = new LogSheets();
    const log = new PearlSheetLog(sheets, { flushMs: 0 });
    const noop = (async () => ({ ok: true, status: 200, json: async () => ({}) })) as unknown as typeof fetch;
    const sync = new PearlSync(cfg, log, { fetchImpl: noop });
    const got: unknown[] = [];
    sync.setDirectTextHook(async (e) => {
      got.push(e);
    });
    await post(sync, {
      events: [
        ev({ type: 'user', userId: OWNER }, { id: 't1', type: 'text', text: '幫我查帳' }, 'dup'),
        ev({ type: 'user', userId: OWNER }, { id: 't1', type: 'text', text: '幫我查帳' }, 'dup'),
        ev({ type: 'group', groupId: GROUP, userId: OWNER }, { id: 't2', type: 'text', text: '群組閒聊' }),
      ],
    });
    await log.flush();
    expect(got).toEqual([{ userId: OWNER, messageId: 't1', text: '幫我查帳', replyToken: 'rt', at: AT }]);
    expect(sync.snapshot()).toMatchObject({ duplicates: 1, messages: 1 });
  });
});

describe('discordLineMap', () => {
  it('parses id pairs and drops bad ones', async () => {
    const { discordLineMap } = await import('../bots/pearl/voice');
    const u = 'U' + 'a'.repeat(32);
    const m = discordLineMap(`123456789012345678=${u}, bad=U1, 12:${u}`);
    expect([...m.entries()]).toEqual([['123456789012345678', u]]);
  });
});

describe('Discord 私訊', () => {
  class LogSheets extends FakeSheets {
    async readValues(range: string) {
      if (range.includes(VOICE_CONFIG_TAB)) return this.config;
      if (range.includes(VOICE_LOG_TAB)) return this.appended.map((a) => (a.values[0] as unknown[]).slice(1, 3));
      return [];
    }
  }

  it('ignores anyone but the owner, without logging', async () => {
    const sheets = new LogSheets();
    const { impl, calls } = fakeFetch();
    const v = new PearlVoice({ sheets, line: makeLine().line, life: null, geminiKey: 'k', fetchImpl: impl });
    const out: string[] = [];
    await v.handleDiscordDm({ authorId: PARTNER_DC, messageId: 'd1', text: '幫我查帳', at: AT }, async (t) => void out.push(t));
    await v.handleDiscordDm({ authorId: OTHER_DC, messageId: 'd2', text: '嗨', at: AT }, async (t) => void out.push(t));
    expect(out).toEqual([]);
    expect(sheets.appended).toEqual([]);
    expect(calls).toEqual([]);
    expect(v.snapshot()).toMatchObject({ dms: 2, dmIgnored: 2 });
  });

  it('logs only a hash, sends the text as kind=dm, replies once and drops repeats', async () => {
    const sheets = new LogSheets();
    const { impl, calls } = fakeFetch({ filter: { is_command: true, commands: [{ category: '工作', text: '查 ZERO 週報' }] } });
    const v = new PearlVoice({ sheets, line: makeLine().line, life: null, geminiKey: 'k', fetchImpl: impl });
    const out: string[] = [];
    const text = '幫我查 ZERO 週報';
    await v.handleDiscordDm({ authorId: OWNER_DC, messageId: '1300000000000000001', text, at: AT }, async (t) => void out.push(t));
    await v.handleDiscordDm({ authorId: OWNER_DC, messageId: '1300000000000000001', text, at: AT }, async (t) => void out.push(t));
    const row = sheets.appended[0].values[0] as string[];
    expect(sheets.appended).toHaveLength(1);
    expect(row[1]).toBe('20261218_150509.dm');
    expect(row[5]).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain('ZERO');
    const save = calls.find((c) => c.url === WEBAPP)!.body as Record<string, unknown>;
    expect(save).toMatchObject({ kind: 'dm', nonce: row[3], stamp: '20261218_150509', transcript: text });
    expect(out).toEqual(['收到，1 件指令已交辦。']);
    expect(v.snapshot()).toMatchObject({ dms: 2, dmDuplicates: 1, saved: 1 });
  });

  it('says plainly when a direct message is not taken as a command', async () => {
    const sheets = new LogSheets();
    const { impl } = fakeFetch({ filter: { is_command: false, commands: [] } });
    const v = new PearlVoice({ sheets, line: makeLine().line, life: null, geminiKey: 'k', fetchImpl: impl });
    const out: string[] = [];
    await v.handleDiscordDm({ authorId: OWNER_DC, messageId: '1300000000000000002', text: '今天好累', at: AT }, async (t) => void out.push(t));
    expect(out).toEqual([DM_NOT_COMMAND]);
  });
});
