/**
 * 模擬瓦沒有自動公布（站長 2026-12-14：「模擬瓦 20分鐘直接公布這個設定不好 拿掉」；2026-12-10 加的自動公布整個拿掉）。
 * 題目只在有人打 /公布（或 /結束、開新題、名額上限）時結束：
 *   - LINE 群組：開題之後過很久，群組裡的一般訊息不會帶出公布，題目照樣開著、照樣能作答，/公布 才公布；
 *   - 狀態頁沒有 autoReveal、說明裡不講自動公布；
 *   - 之前存檔裡多的欄位（shared、answeredAt、mirrorDiscord、mirrorLine）讀的時候略過，題目照常讀回來。
 * 真的 LineBotClient + ChatMirror；LINE SDK、Discord 是假的；題庫是編的。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import type { Client } from '@line/bot-sdk';
import type { Request, Response } from 'express';
import { initializeChatMirror, __resetChatMirrorForTests, type DiscordAdapter, type DiscordChannelAdapter } from '../bots/ChatMirror';
import { LineReplyQueue } from '../bots/line/replyQueue';
import { LineBotClient } from '../bots/line/client';
import { LINE_CONFIG } from '../bots/line/config';
import { SimBankLoader } from '../bots/simulation/bank';
import { SIM_CONFIG } from '../bots/simulation/config';
import { __setSimForTests, simulationStatus } from '../bots/simulation';
import { SimEngine } from '../bots/simulation/session';
import { parseStoredSession } from '../bots/simulation/persist';
import { SIM_HELP_TEXT, SIM_HELP_TEXT_DISCORD } from '../bots/simulation/replies';
import { fixtureBank } from './fixtures/simGames';

const GROUP = 'Cmirror-group-noauto';
const SECRET = 'test-channel-secret';
const MIN = 60_000;
const T0 = Date.parse('2026-12-14T03:00:00Z');
const silentLogger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };

interface SentMessage { type: string; text?: string }

let clock = T0;
let engine: SimEngine;
let replies: { token: string; messages: SentMessage[] }[] = [];
let bot: LineBotClient;

function signed(events: unknown[]): { req: Request; res: Response & { statusCode: number } } {
  const raw = JSON.stringify({ destination: 'U', events });
  const sig = crypto.createHmac('sha256', SECRET).update(raw).digest('base64');
  const req = { get: (h: string) => (h === 'X-Line-Signature' ? sig : undefined), body: JSON.parse(raw), rawBody: Buffer.from(raw) } as unknown as Request;
  const res = {
    statusCode: 0,
    status(code: number) { this.statusCode = code; return this; },
    json() { return this; },
  } as unknown as Response & { statusCode: number };
  return { req, res };
}

let seq = 0;
async function groupSays(text: string, userId = 'U1'): Promise<void> {
  seq += 1;
  const { req, res } = signed([{
    type: 'message', replyToken: `rt${seq}`, source: { type: 'group', groupId: GROUP, userId },
    message: { type: 'text', id: `m${seq}`, text, quoteToken: `q-m${seq}` },
  }]);
  await bot.handleWebhook(req, res);
  expect(res.statusCode).toBe(200);
}

beforeEach(() => {
  __resetChatMirrorForTests();
  clock = T0;
  replies = [];
  process.env.LOBBY_MIRROR_LINE_GROUP_ID = GROUP;
  delete process.env.SIM_LINE_GROUP_IDS;
  delete process.env.SIM_MIRROR_FOLLOWUPS;
  // 以前的開關：設了也不會有自動公布。
  process.env.SIM_AUTO_REVEAL_MINUTES = '20';
  LINE_CONFIG.commandsEnabled = false;
  SIM_CONFIG.commandsEnabled = true;
  const bank = fixtureBank();
  const loader = new SimBankLoader(() => bank);
  engine = new SimEngine({ bank: () => loader.get(), now: () => clock, random: () => () => 0, avoidRecent: false, rateLimit: { windowMs: 1, max: 1_000_000 } });
  __setSimForTests({ loader, engine, dailyQuiz: null });
  const client = {
    replyMessage: async (token: string, messages: SentMessage[]) => { replies.push({ token, messages }); return {}; },
    pushMessage: async () => { throw new Error('push must never be used'); },
    getGroupMemberProfile: async (_g: string, userId: string) => ({ displayName: `LineUser-${userId}` }),
  } as unknown as Client;
  const discord: DiscordAdapter = { fetchChannel: async (): Promise<DiscordChannelAdapter | null> => ({ send: async () => ({}) }) };
  initializeChatMirror({
    lineGroupId: GROUP,
    discordChannelId: 'D-noauto',
    discord,
    lineReplyQueue: new LineReplyQueue(),
    logger: silentLogger,
    inboundRateLimit: { windowMs: 60_000, maxRequests: 100 },
  });
  bot = new LineBotClient({ channelSecret: SECRET, channelAccessToken: 'tok', client });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.LOBBY_MIRROR_LINE_GROUP_ID;
  delete process.env.SIM_AUTO_REVEAL_MINUTES;
  __setSimForTests({ loader: null, engine: null, dailyQuiz: null });
  __resetChatMirrorForTests();
});

describe('no auto reveal', () => {
  it('LINE group: hours later an ordinary message carries nothing; the question stays open until someone types /公布', async () => {
    await groupSays('/模擬 忠臣 4');
    expect(replies).toHaveLength(1);
    expect(replies[0].messages[0].text).toContain('【模擬瓦 W0000-4】');
    for (const minutes of [21, 41, 180]) {
      clock = T0 + minutes * MIN;
      await groupSays('大家午安');
      expect(replies, `${minutes} min`).toHaveLength(1);
    }
    expect(engine.activeSessions()).toBe(1);
    expect(engine.counts.reveals).toBe(0);
    // 還能作答（題目沒有被收掉），/公布 才公布。
    await groupSays('/派 469', 'U2');
    expect(replies.at(-1)?.messages[0].text).toContain('收到');
    await groupSays('/公布', 'U2');
    expect(replies.at(-1)?.messages[0].text).toContain('【W0000-4 公布】');
    expect(replies.at(-1)?.messages[0].text).not.toContain('自動公布');
    expect(engine.activeSessions()).toBe(0);
  });

  it('status page and help say nothing about an auto reveal', () => {
    expect(simulationStatus()).not.toHaveProperty('autoReveal');
    expect(simulationStatus().counts).not.toHaveProperty('autoReveals');
    for (const text of [SIM_HELP_TEXT, SIM_HELP_TEXT_DISCORD]) expect(text).not.toContain('自動公布');
  });

  it('a saved question with the old auto-reveal fields still loads (the fields are dropped)', () => {
    const base = {
      key: 'line:abc:def', chatKey: 'line:abc', exerciseId: 'W0000-4', gameId: 'W0000', seat: 4, role: 'loyal',
      decision: 0, cursor: 0, answers: [], phase: 'answering', startedAt: 1, lastActiveAt: 2, version: 3,
    };
    const s = parseStoredSession({ ...base, shared: true, answeredAt: 5, mirrorDiscord: 'ab12', mirrorLine: 'cd34' });
    expect(s).not.toBeNull();
    expect(s).toMatchObject({ key: 'line:abc:def', exerciseId: 'W0000-4', startedAt: 1, version: 3 });
    for (const k of ['shared', 'answeredAt', 'mirrorDiscord', 'mirrorLine']) expect(s).not.toHaveProperty(k);
  });
});
