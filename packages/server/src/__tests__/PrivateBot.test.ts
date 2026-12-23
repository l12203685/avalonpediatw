/** 站長自用 bot 的下載與載入（bots/privateBot.ts）。 */
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  evaluateBot, initializePrivateBot, privateBotStatus, registerPrivateBotRoutes, startPrivateBotAfterListen,
} from '../bots/privateBot';

const ENV = { PEARL_LINE_CHANNEL_ACCESS_TOKEN: 'a', PEARL_LINE_CHANNEL_SECRET: 'b', PEARL_LINE_GROUP_ID: 'c', PEARL_LOG_SHEET_ID: 'd', GITHUB_ACCOUNTS_TOKEN: 'tok' };
const CODE = `
const crypto = require('crypto');
let on = false, started = 0;
module.exports = { HOST_API: 1, initialize: () => { on = typeof crypto.createHash === 'function'; }, start: () => { started++; }, flush: async () => {},
  status: () => ({ enabled: true, ready: on, started }), handleWebhook: async (_q, res) => { res.status(200).json({ ok: on }); return true; } };`;
const reply = (body: string, status = 200): typeof fetch => vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;

afterEach(async () => { await initializePrivateBot({}); vi.restoreAllMocks(); });

describe('privateBot', () => {
  it('變數沒設齊：不下載、不掛路由', async () => {
    const f = reply(CODE);
    await initializePrivateBot({ GITHUB_ACCOUNTS_TOKEN: 'tok' }, { fetchImpl: f });
    expect(f).not.toHaveBeenCalled();
    expect(privateBotStatus()).toMatchObject({ enabled: false, code: { source: 'off' } });
    const app = express(); registerPrivateBotRoutes(app);
    await request(app).post('/webhook/line/pearl').expect(404);
  });

  it('下載、載入、webhook 等它載好、開埠後才開始', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const f = reply(CODE);
    const p = initializePrivateBot(ENV, { fetchImpl: f });
    const app = express(); registerPrivateBotRoutes(app);
    await request(app).post('/webhook/line/pearl').expect(200, { ok: true });
    startPrivateBotAfterListen(); await p; await Promise.resolve();
    expect(privateBotStatus()).toMatchObject({ ready: true, started: 1, code: { source: 'private', error: null } });
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0];
    expect(url).toMatch(/^https:\/\/api\.github\.com\/repos\//);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it.each([['404', reply('', 404), 'http-404'], ['壞掉的檔', reply('throw new Error("秘密")'), 'load-failed'], ['版本不合', reply('module.exports={HOST_API:2}'), 'api-mismatch']])(
    '%s：狀態只有代碼，webhook 回 503 讓 LINE 重送', async (_n, f, error) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      void initializePrivateBot(ENV, { fetchImpl: f, retryMs: [60_000] });
      await vi.waitFor(() => expect(privateBotStatus()).toMatchObject({ enabled: true, ready: false, code: { source: 'loading', version: null, error } }));
      const app = express(); registerPrivateBotRoutes(app, 10);
      await request(app).post('/webhook/line/pearl').expect(503);
    });

  it('一開始讀不到，之後讀到就開始跑', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'log').mockImplementation(() => undefined);
    let n = 0;
    const f = (async () => (n++ < 2 ? new Response('', { status: 404 }) : new Response(CODE))) as unknown as typeof fetch;
    const p = initializePrivateBot(ENV, { fetchImpl: f, retryMs: [1] });
    startPrivateBotAfterListen(); await p; await Promise.resolve();
    expect(privateBotStatus()).toMatchObject({ ready: true, started: 1, code: { source: 'private', error: null } });
  });

  it('缺函式的檔不收', () => { expect(() => evaluateBot('module.exports={HOST_API:1}')).toThrow('api-mismatch'); });
});
