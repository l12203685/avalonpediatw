/**
 * 模擬瓦在 LINE 鏡像群 ↔ Discord 同步頻道雙向（站長 2026-12-02：「還有 AI出題的時候 DC那邊看不到 應該指令要雙向觸發
 * (line/dc單邊觸發的時候 line + dc 同時回應)」）。
 *
 *   - LINE 打的模擬指令：回覆照舊回 LINE，也貼到 Discord（/公布 的牌譜圖直接附檔）；
 *   - Discord 的 slash 指令：回覆照舊在 Discord，也排進 LINE 回覆佇列（不花推播；牌譜圖走 LINE /公布 同一條圖片中繼）；
 *   - 兩邊共用一題：一邊開的題，另一邊可以作答、/區間、/公布，答案一起算；玩家照舊各平台各自算；
 *   - 不會貼兩次：Discord 的 sim 指令不再走 replyRelay；機器人自己的貼文不會被同步回去；作答（/派）不同步；
 *   - 每日思考題：一個時段一題，兩邊都看得到；
 *   - 只有那一對：其他 LINE 群、Discord 頻道照舊各自一間、什麼都不同步；
 *   - 重啟之後共用的題目還在（沿用題目存檔）。
 * 真的 ChatMirror + LineReplyQueue + LineBotClient + SimEngine；LINE SDK 與 Discord 是假的；題庫是編的。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import type { Client } from '@line/bot-sdk';
import type { Request, Response } from 'express';
import { MessageFlags } from 'discord.js';
import {
  initializeChatMirror,
  __resetChatMirrorForTests,
  MIRROR_BOT_IMAGE_LABEL,
  MIRROR_BOT_IMAGE_ON_DISCORD,
  MIRROR_BOT_NAME,
  type DiscordAdapter,
  type DiscordChannelAdapter,
  type DiscordFile,
} from '../bots/ChatMirror';
import { LineReplyQueue } from '../bots/line/replyQueue';
import { LineBotClient } from '../bots/line/client';
import { LINE_CONFIG } from '../bots/line/config';
import { RelayMediaStore } from '../bots/media/relayMedia';
import { SimBankLoader } from '../bots/simulation/bank';
import { SIM_CONFIG, simMirrorPair, simMirrorPeer, simRoomOf } from '../bots/simulation/config';
import { __setSimForTests, getDailyQuiz } from '../bots/simulation';
import { SimEngine, chatKeyFor, sessionKeyFor } from '../bots/simulation/session';
import { SimPersistence, type SimStateBackend } from '../bots/simulation/persist';
import { DailyQuiz, type DailyQuizConfig } from '../bots/simulation/dailyQuiz';
import { relaySimToPeer } from '../bots/simulation/mirrorRelay';
import { handleSimCommand, simReplyIsPublic } from '../bots/simulation/discordCommand';
import { COMMANDS, SIM_OPTIONS } from '../bots/discord/config';
import { relayInteractionReply } from '../bots/discord/replyRelay';
import { handleDiscordMirrorMessage } from '../bots/discord/mirrorInbound';
import type { LobbyChatMessage } from '../socket/LobbyChatBuffer';
import { fixtureBank } from './fixtures/simGames';

const GROUP = 'Cmirror-group';
const DC = 'D-sync';
const OTHER_GROUP = 'Cpractice-group';
const OTHER_DC = 'D-other';
const SECRET = 'test-channel-secret';
const BASE = 'https://avalon.example.test';
const BANK = fixtureBank();
const silentLogger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };

interface LineReply {
  token: string;
  messages: { type: string; text?: string; originalContentUrl?: string }[];
}

interface Harness {
  bot: LineBotClient;
  replies: LineReply[];
  pushes: unknown[];
  discordSent: string[];
  discordFiles: { content: string; files: DiscordFile[] }[];
  /** Every Discord post in order (`file:` for an upload). */
  discordAll: string[];
  lobby: LobbyChatMessage[];
  mirror: ReturnType<typeof initializeChatMirror>;
}

function setup(opts: { images?: boolean } = {}): Harness {
  const replies: LineReply[] = [];
  const pushes: unknown[] = [];
  const discordSent: string[] = [];
  const discordFiles: Harness['discordFiles'] = [];
  const discordAll: string[] = [];
  const client = {
    replyMessage: async (token: string, messages: LineReply['messages']) => {
      replies.push({ token, messages });
      return {};
    },
    pushMessage: async (...args: unknown[]) => {
      pushes.push(args);
      throw new Error('push must never be used');
    },
    getGroupMemberProfile: async (_g: string, userId: string) => ({ displayName: `LineUser-${userId}` }),
  } as unknown as Client;
  const channel: DiscordChannelAdapter = {
    send: async (content: string) => {
      discordSent.push(content);
      discordAll.push(content);
      return {};
    },
    sendFiles: async (content: string, files: DiscordFile[]) => {
      discordFiles.push({ content, files });
      discordAll.push(`file:${files.map((f) => f.name).join(',')}`);
      return {};
    },
  };
  const discord: DiscordAdapter = { fetchChannel: async () => channel };
  const mirror = initializeChatMirror({
    lineGroupId: GROUP,
    discordChannelId: DC,
    discord,
    lineReplyQueue: new LineReplyQueue(),
    ...(opts.images === false ? {} : { lineImageRelay: { store: new RelayMediaStore(), publicBaseUrl: BASE } }),
    logger: silentLogger,
    inboundRateLimit: { windowMs: 60_000, maxRequests: 100 },
  });
  const lobby: LobbyChatMessage[] = [];
  mirror.setLobbyIngest((m) => lobby.push(m));
  const bot = new LineBotClient({ channelSecret: SECRET, channelAccessToken: 'tok', client });
  return { bot, replies, pushes, discordSent, discordFiles, discordAll, lobby, mirror };
}

function signed(events: unknown[]): { req: Request; res: Response } {
  const raw = JSON.stringify({ destination: 'U', events });
  const sig = crypto.createHmac('sha256', SECRET).update(raw).digest('base64');
  const req = { get: (h: string) => (h === 'X-Line-Signature' ? sig : undefined), body: JSON.parse(raw), rawBody: Buffer.from(raw) } as unknown as Request;
  const res = { status() { return this; }, json() { return this; } } as unknown as Response;
  return { req, res };
}

let seq = 0;
async function lineSays(h: Harness, text: string, userId = 'U1', groupId = GROUP): Promise<void> {
  seq += 1;
  const { req, res } = signed([{
    type: 'message', replyToken: `rt${seq}`, webhookEventId: `E${seq}`, source: { type: 'group', groupId, userId },
    message: { type: 'text', id: `m${seq}`, text, quoteToken: `q${seq}` },
  }]);
  await h.bot.handleWebhook(req, res);
}

/** LINE 回覆的文字（每一則回覆接起來）。 */
const lineTexts = (h: Harness): string[] => h.replies.flatMap((r) => r.messages.map((m) => m.text ?? `[image ${m.originalContentUrl}]`));
const botLines = (h: Harness): string[] => h.discordSent.filter((m) => m.includes(`[${MIRROR_BOT_NAME}]`));

function makeInteraction(commandName: string, options: Record<string, string | number> = {}, channelId = DC, userId = 'dc-1') {
  const fake = {
    commandName,
    channelId,
    guildId: 'G-1',
    user: { id: userId, username: `${userId}-name`, globalName: `Discord-${userId}` },
    member: null,
    deferred: false,
    replied: false,
    deferReply: vi.fn(async () => { fake.deferred = true; }),
    editReply: vi.fn(async (_payload: unknown) => {}),
    deleteReply: vi.fn(async () => {}),
    followUp: vi.fn(async (_payload: unknown) => {}),
    toString: () => `/${commandName}${Object.entries(options).map(([k, v]) => ` ${k}:${v}`).join('')}`,
    options: {
      getString: vi.fn((name: string) => (options[name] === undefined ? null : String(options[name]))),
      getInteger: vi.fn((name: string) => (options[name] === undefined ? null : Number(options[name]))),
      getBoolean: vi.fn(() => null),
    },
  };
  return fake;
}

async function dcRuns(name: string, options: Record<string, string | number> = {}, channelId = DC, userId = 'dc-1') {
  const it1 = makeInteraction(name, options, channelId, userId);
  await handleSimCommand(it1 as never);
  const payload = it1.editReply.mock.calls[0]?.[0] as { content: string; files?: unknown[] } | undefined;
  const ephemeral = (it1.deferReply.mock.calls[0] as unknown[] | undefined)?.[0] as { flags?: number } | undefined;
  return { text: payload?.content ?? '', files: payload?.files ?? [], ephemeral: ephemeral?.flags === MessageFlags.Ephemeral, it: it1 };
}

/** 讓下一則 LINE 訊息把回覆佇列送出去（拿回送出去的那幾則）。 */
async function drainLine(h: Harness): Promise<string[]> {
  const before = h.replies.length;
  await lineSays(h, '大家好', 'U9');
  return h.replies.slice(before).flatMap((r) => r.messages.map((m) => m.text ?? `[image ${m.originalContentUrl}]`));
}

let engine: SimEngine;
beforeEach(() => {
  __resetChatMirrorForTests();
  process.env.LOBBY_MIRROR_LINE_GROUP_ID = GROUP;
  process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = DC;
  process.env.SIM_LINE_GROUP_IDS = OTHER_GROUP;
  delete process.env.SIM_DISCORD_PUBLIC_CHANNEL_IDS;
  delete process.env.SIM_MIRROR_FOLLOWUPS;
  delete process.env.MIRROR_BOT_REPLIES;
  process.env.SIM_DAILY_QUIZ = 'off';
  LINE_CONFIG.statsCommandsEnabled = true;
  LINE_CONFIG.commandsEnabled = false;
  SIM_CONFIG.commandsEnabled = true;
  const loader = new SimBankLoader(() => BANK);
  engine = new SimEngine({ bank: () => loader.get(), random: () => () => 0, avoidRecent: false, rateLimit: { windowMs: 1, max: 1_000_000 } });
  __setSimForTests({ loader, engine, dailyQuiz: null });
});

afterEach(() => {
  for (const k of ['LOBBY_MIRROR_LINE_GROUP_ID', 'LOBBY_MIRROR_DISCORD_CHANNEL_ID', 'SIM_LINE_GROUP_IDS', 'SIM_DISCORD_PUBLIC_CHANNEL_IDS', 'MIRROR_BOT_REPLIES', 'SIM_DAILY_QUIZ']) delete process.env[k];
  __setSimForTests({ loader: null, engine: null, dailyQuiz: null });
  __resetChatMirrorForTests();
});

describe('the mirrored pair is one room', () => {
  it('only when both ids are set and MIRROR_BOT_REPLIES is not false; the Discord channel maps onto the LINE group', () => {
    expect(simMirrorPair()).toEqual({ lineGroupId: GROUP, discordChannelId: DC });
    expect(simRoomOf({ platform: 'discord', chatId: DC })).toEqual({ platform: 'line', chatId: GROUP });
    expect(simRoomOf({ platform: 'discord', chatId: OTHER_DC })).toEqual({ platform: 'discord', chatId: OTHER_DC });
    expect(simMirrorPeer({ platform: 'line', chatId: GROUP })).toEqual({ platform: 'discord', chatId: DC });
    expect(simMirrorPeer({ platform: 'line', chatId: OTHER_GROUP })).toBeNull();
    expect(chatKeyFor({ platform: 'discord', chatId: DC })).toBe(chatKeyFor({ platform: 'line', chatId: GROUP }));
    // Players stay per platform: the same id on the two platforms is two players.
    expect(sessionKeyFor({ platform: 'discord', chatId: DC, userId: 'X' })).not.toBe(sessionKeyFor({ platform: 'line', chatId: GROUP, userId: 'X' }));
    process.env.MIRROR_BOT_REPLIES = 'false';
    expect(simMirrorPair()).toBeNull();
    expect(chatKeyFor({ platform: 'discord', chatId: DC })).not.toBe(chatKeyFor({ platform: 'line', chatId: GROUP }));
    process.env.MIRROR_BOT_REPLIES = '';
    delete process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID;
    expect(simMirrorPair()).toBeNull();
  });

  it('the sync channel is public even when SIM_DISCORD_PUBLIC_CHANNEL_IDS lists other channels', () => {
    process.env.SIM_DISCORD_PUBLIC_CHANNEL_IDS = 'D-public';
    expect(simReplyIsPublic(DC)).toBe(true);
    expect(simReplyIsPublic(OTHER_DC)).toBe(false);
  });
});

describe('LINE trigger → both sides', () => {
  it('/模擬 opened on LINE: LINE gets the question, Discord gets the same question once', async () => {
    const h = setup();
    await lineSays(h, '/模擬 忠臣 4');
    expect(lineTexts(h)[0]).toMatch(/^【模擬瓦 W0000-4】你是 4家・忠臣/);
    await vi.waitFor(() => expect(botLines(h)).toHaveLength(1));
    expect(botLines(h)[0]).toMatch(/\[LINE\]\[百科機器人\] 【模擬瓦 W0000-4】你是 4家・忠臣/);
    expect(h.pushes).toEqual([]);
  });

  it('/區間 and /公布 on LINE reach Discord (with the command in front); /公布 attaches the record image on Discord', async () => {
    const h = setup();
    await lineSays(h, '/模擬 忠臣 4');
    await lineSays(h, '/區間');
    await lineSays(h, '/公布');
    await vi.waitFor(() => expect(h.discordFiles).toHaveLength(1));
    const lines = botLines(h);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/（\/區間）\n.*AI騎士 怎麼讀】/su);
    expect(lines[2]).toMatch(/（\/公布）\n.*【W0000-4 公布】/su);
    expect(h.discordFiles[0].content).toContain(MIRROR_BOT_IMAGE_LABEL);
    expect(h.discordFiles[0].files[0].name).toBe('record.png');
    expect(h.discordFiles[0].files[0].data.subarray(1, 4).toString()).toBe('PNG');
    // LINE itself shows the three lines and the image (unchanged).
    expect(lineTexts(h).some((t) => t.startsWith(`[image ${BASE}`))).toBe(true);
  });
});

describe('Discord trigger → both sides', () => {
  it('/模擬 on Discord: the Discord reply as before, and LINE gets 「名字 指令」 + the question on the reply queue (no push)', async () => {
    const h = setup();
    const r = await dcRuns(COMMANDS.SIM, { [SIM_OPTIONS.ROLE]: '忠臣', [SIM_OPTIONS.SEAT]: 4 });
    expect(r.ephemeral).toBe(false);
    expect(r.text).toMatch(/^【模擬瓦 W0000-4】你是 4家・忠臣/);
    expect(h.mirror.lineReplyQueueSize()).toBe(2);
    const sent = await drainLine(h);
    expect(sent.some((t) => /\[DC\]\[Discord-dc-1\] \/模擬/.test(t))).toBe(true);
    const question = sent.find((t) => t.includes('[百科機器人]'))!;
    expect(question).toMatch(/\[DC\]\[百科機器人\] 【模擬瓦 W0000-4】你是 4家・忠臣/);
    expect(question).not.toContain('```'); // Discord code fences are stripped for LINE
    // The opening text reads right on both sides (results come at /公布 for everyone).
    expect(question).toContain('結果 /公布 時一起看');
    expect(h.pushes).toEqual([]);
    expect(botLines(h)).toEqual([]); // nothing bounced back to Discord
  });

  it('/公布 on Discord: LINE gets the reveal text and then the record image (same relay as LINE /公布)', async () => {
    const h = setup();
    await dcRuns(COMMANDS.SIM, { [SIM_OPTIONS.ROLE]: '忠臣', [SIM_OPTIONS.SEAT]: 4 });
    await drainLine(h);
    const r = await dcRuns(COMMANDS.SIM_REVEAL);
    expect(r.text).toContain('【W0000-4 公布】');
    expect(r.files).toHaveLength(1);
    const sent = await drainLine(h);
    const at = sent.findIndex((t) => t.includes('【W0000-4 公布】'));
    expect(at).toBeGreaterThan(-1);
    expect(sent[at + 1]).toMatch(new RegExp(`^\\[image ${BASE.replace(/\./g, '\\.')}/`));
  });

  it('without a free picture path the reveal text says the picture is on Discord', async () => {
    const h = setup({ images: false });
    await dcRuns(COMMANDS.SIM, { [SIM_OPTIONS.ROLE]: '忠臣', [SIM_OPTIONS.SEAT]: 4 });
    await dcRuns(COMMANDS.SIM_REVEAL);
    const sent = await drainLine(h);
    expect(sent.find((t) => t.includes('【W0000-4 公布】'))).toContain(MIRROR_BOT_IMAGE_ON_DISCORD);
    expect(sent.some((t) => t.startsWith('[image'))).toBe(false);
  });
});

describe('one shared question', () => {
  it('opened on LINE, answered on both sides, /公布 on Discord counts both answers', async () => {
    const h = setup();
    await lineSays(h, '/模擬 忠臣 4', 'U1');
    // A Discord player answers the LINE question (private reply on Discord, co-answer).
    const dc = await dcRuns(COMMANDS.SIM_PROPOSE, { [SIM_OPTIONS.TEAM]: '146' }, DC, 'dc-7');
    expect(dc.ephemeral).toBe(true);
    expect(dc.text).toContain('W0000-4');
    // A second LINE player answers too.
    await lineSays(h, '/派 469', 'U2');
    expect(lineTexts(h).filter((t) => t.includes('收到（')).at(-1)).toMatch(/【W0000-4】收到（第 2 位作答）/u);
    const reveal = await dcRuns(COMMANDS.SIM_REVEAL, {}, DC, 'dc-8');
    expect(reveal.text).toContain('【W0000-4 公布】');
    expect(reveal.text).toMatch(/146/);
    expect(reveal.text).toMatch(/469/);
    // The question is closed for both sides.
    await lineSays(h, '/區間', 'U1');
    expect(engine.activeSessions()).toBe(0);
  });

  it('opened on Discord, LINE answers and reveals it', async () => {
    const h = setup();
    await dcRuns(COMMANDS.SIM, { [SIM_OPTIONS.ROLE]: '忠臣', [SIM_OPTIONS.SEAT]: 4 }, DC, 'dc-1');
    await lineSays(h, '/派 469', 'U2');
    expect(lineTexts(h).filter((t) => t.includes('收到（')).at(-1)).toMatch(/^（代答：這題是別人開的，你幫忙回答）\n【W0000-4】收到（第 1 位作答）/u);
    await lineSays(h, '/公布', 'U3');
    expect(lineTexts(h).find((t) => t.includes('【W0000-4 公布】'))).toMatch(/469/);
  });
});

describe('no double posting', () => {
  it('sim slash commands are no longer relayed by replyRelay (discordCommand does it once)', async () => {
    const calls: unknown[] = [];
    const interaction = {
      commandName: COMMANDS.SIM, channelId: DC, deferred: true, replied: false,
      fetchReply: async () => ({ content: 'x', flags: { has: () => false }, attachments: { size: 0 } }),
      toString: () => '/模擬', user: { username: 'u' }, member: null,
    } as unknown as Parameters<typeof relayInteractionReply>[0];
    expect(await relayInteractionReply(interaction, { mirror: { relayBotReply: async (p) => { calls.push(p); return true; } }, channelId: DC })).toBe(false);
    expect(calls).toEqual([]);
  });

  it('one Discord /模擬 = exactly one question on LINE; the bot post on Discord is ignored by the mirror', async () => {
    const h = setup();
    await dcRuns(COMMANDS.SIM, { [SIM_OPTIONS.ROLE]: '忠臣', [SIM_OPTIONS.SEAT]: 4 });
    const outcome = await handleDiscordMirrorMessage(
      { channelId: DC, content: '【模擬瓦 W0000-4】你是 4家・忠臣', author: { id: 'B', bot: true } } as Parameters<typeof handleDiscordMirrorMessage>[0],
      { targetChannelId: DC, mirror: h.mirror } as Parameters<typeof handleDiscordMirrorMessage>[1],
    );
    expect(outcome).toBe('ignored');
    const sent = await drainLine(h);
    expect(sent.filter((t) => t.includes('【模擬瓦 W0000-4】'))).toHaveLength(1);
  });

  it('one LINE /模擬 = exactly one question on Discord; LINE answers (/派) stay on LINE', async () => {
    const h = setup();
    await lineSays(h, '/模擬 忠臣 4');
    await lineSays(h, '/派 469', 'U2');
    await new Promise((r) => setTimeout(r, 20));
    expect(botLines(h)).toHaveLength(1);
    expect(h.discordSent.join('\n')).not.toContain('469');
    expect(h.lobby.map((m) => m.message)).toEqual(['/模擬 忠臣 4']);
  });
});

describe('daily quiz on both sides', () => {
  const at = Date.parse('2026-11-30T03:30:00Z'); // 台北 11:30
  const cfg: DailyQuizConfig = { enabled: true, times: [420, 660, 900, 1140], lineGroupIds: new Set([GROUP]), discordChannelIds: new Set(), knights: [] };

  it('the Discord timer posts the pair\'s question (LINE group listed) and LINE gets it on the reply queue; only one per slot', async () => {
    const h = setup();
    const relayed: string[] = [];
    const quiz = new DailyQuiz(() => engine, () => cfg, () => at, (origin, chatId, text) => { relayed.push(origin); void relaySimToPeer({ origin, chatId, text }); });
    const posted: string[] = [];
    expect(await quiz.discordTick(async (channelId, text) => { posted.push(`${channelId}|${text}`); return true; })).toBe(1);
    expect(posted[0]).toMatch(new RegExp(`^${DC}\\|🧠 每日思考題`));
    expect(relayed).toEqual(['discord']);
    await vi.waitFor(async () => expect(h.mirror.lineReplyQueueSize()).toBe(1));
    // LINE does not open a second one for the same slot.
    expect(await quiz.lineReplies(GROUP)).toEqual([]);
    const sent = await drainLine(h);
    expect(sent.filter((t) => t.includes('🧠 每日思考題'))).toHaveLength(1);
  });

  it('opened on LINE (with a reply): Discord gets the same question; the Discord timer does not post another', async () => {
    const h = setup();
    const quiz = new DailyQuiz(() => engine, () => cfg, () => at, (origin, chatId, text) => { void relaySimToPeer({ origin, chatId, text }); });
    __setSimForTests({ dailyQuiz: quiz });
    await lineSays(h, '大家好');
    expect(lineTexts(h).some((t) => t.startsWith('🧠 每日思考題'))).toBe(true);
    await vi.waitFor(() => expect(botLines(h).filter((t) => t.includes('🧠 每日思考題'))).toHaveLength(1));
    expect(await quiz.discordTick(async () => true)).toBe(0);
  });

  it('LINE /公布 with the daily quiz in the same reply: Discord gets the reveal, its image, then the quiz (same order as LINE)', async () => {
    const h = setup();
    const quiz = new DailyQuiz(() => engine, () => cfg, () => at, (origin, chatId, text) => { void relaySimToPeer({ origin, chatId, text }); });
    __setSimForTests({ dailyQuiz: quiz });
    await lineSays(h, '/模擬 忠臣 4');
    await lineSays(h, '/公布');
    expect(lineTexts(h).some((t) => t.startsWith('🧠 每日思考題'))).toBe(true);
    await vi.waitFor(() => expect(h.discordAll.filter((t) => t.includes('🧠 每日思考題'))).toHaveLength(1));
    const order = h.discordAll.filter((t) => t.includes('[百科機器人]') || t.startsWith('file:'));
    expect(order).toHaveLength(4);
    expect(order[0]).toContain('【模擬瓦 W0000-4】');
    expect(order[1]).toContain('【W0000-4 公布】');
    expect(order[2]).toBe('file:record.png');
    expect(order[3]).toContain('🧠 每日思考題');
  });

  it('getDailyQuiz() is wired to relay', () => {
    expect(getDailyQuiz()).toBeInstanceOf(DailyQuiz);
  });
});

describe('other chats are unchanged', () => {
  it('a Discord channel outside the pair: own room, nothing reaches LINE; it cannot answer the pair\'s question', async () => {
    const h = setup();
    await lineSays(h, '/模擬 忠臣 4');
    const other = await dcRuns(COMMANDS.SIM_PROPOSE, { [SIM_OPTIONS.TEAM]: '469' }, OTHER_DC, 'dc-2');
    expect(other.text).not.toContain('W0000-4');
    await dcRuns(COMMANDS.SIM, { [SIM_OPTIONS.ROLE]: '忠臣', [SIM_OPTIONS.SEAT]: 4 }, OTHER_DC, 'dc-2');
    expect(h.mirror.lineReplyQueueSize()).toBe(0);
  });

  it('another LINE group (practice group): replies stay there, nothing reaches Discord', async () => {
    const h = setup();
    await lineSays(h, '/模擬 忠臣 4', 'U1', OTHER_GROUP);
    expect(lineTexts(h)[0]).toMatch(/^【模擬瓦 W0000-4】/);
    await new Promise((r) => setTimeout(r, 20));
    expect(h.discordSent).toEqual([]);
    // and the pair's Discord channel does not see that question
    const dc = await dcRuns(COMMANDS.SIM_REVEAL, {}, DC, 'dc-1');
    expect(dc.text).not.toContain('W0000-4 公布');
  });
});

describe('restart', () => {
  class MemoryBackend implements SimStateBackend {
    readonly name = 'memory';
    text: string | null = null;
    sha = 0;
    async load(): Promise<{ json: unknown; version: string | null } | null> {
      return this.text === null ? null : { json: JSON.parse(this.text), version: String(this.sha) };
    }
    async save(text: string): Promise<{ ok: true; version: string | null }> {
      this.text = text;
      this.sha += 1;
      return { ok: true, version: String(this.sha) };
    }
  }

  it('a question opened on LINE is still shared after a restart: Discord answers and reveals it', async () => {
    const repo = new MemoryBackend();
    const boot = (): { engine: SimEngine; persist: SimPersistence } => {
      const persist = new SimPersistence({ backend: repo, catchUpDelaysMs: [], handoverMs: 0, debounceMs: 3_600_000, firstDelayMs: 3_600_000, logger: { info: () => undefined, warn: () => undefined } });
      const loader = new SimBankLoader(() => BANK);
      const e = new SimEngine({ bank: () => loader.get(), random: () => () => 0, avoidRecent: false, persistence: persist, rateLimit: { windowMs: 1, max: 1_000_000 } });
      __setSimForTests({ loader, engine: e, persistence: persist });
      return { engine: e, persist };
    };
    const first = boot();
    await first.persist.restore();
    const h = setup();
    await lineSays(h, '/模擬 忠臣 4', 'U1');
    await first.persist.flush();
    first.persist.stop();

    const second = boot();
    await second.persist.restore();
    engine = second.engine;
    const dc = await dcRuns(COMMANDS.SIM_PROPOSE, { [SIM_OPTIONS.TEAM]: '469' }, DC, 'dc-5');
    expect(dc.text).toContain('W0000-4');
    const reveal = await dcRuns(COMMANDS.SIM_REVEAL, {}, DC, 'dc-5');
    expect(reveal.text).toContain('【W0000-4 公布】');
    second.persist.stop();
  });
});
