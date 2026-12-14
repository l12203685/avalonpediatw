/**
 * 模擬瓦自動公布（Edward 2026-12-10：「設定個模擬瓦公布期限好了 超過20分鐘沒人作答就自動公布」；bots/simulation/autoReveal.ts）。
 *
 * 這裡確認：
 *   - 期限從開題、或最後一次作答（/派 /刺 /湖、寫了內容的 /區間，代答也算）算；/分析、打錯的指令、不帶內容的 /區間、
 *     沒送出去的回覆都不會往後延；沒到 20 分鐘不動；
 *   - 自動公布的回覆：第一行講明是自動公布、列出大家的答案、不標代答，其他跟 /公布 一模一樣；送出去之後 commit 才結束那一題，
 *     計數只加一次；commit 兩次、中間有人動過那一題都不算；0 = 關掉；SIM_AUTO_REVEAL_MINUTES 怎麼讀；
 *   - 1 對 1、只有本人看得到回覆的 Discord 頻道不會被當成目標；Discord 要貼到哪些頻道（這次開機記得的、設定裡的、
 *     鏡像那一對算 LINE 那一間）；
 *   - 存檔：answeredAt 存下來再讀回來一樣，壞掉的 answeredAt 只丟那一欄；剛開機（還沒讀完、交接期）和 stop() 之後不動手；
 *   - Discord 的計時器（DiscordAutoReveal.tick，全部用假的）：送出去才 commit → 同步 → 每日題；送不出去不 commit、10 分鐘後再試；
 *     上一輪還沒跑完就跳過；一輪最多 5 個頻道；
 *   - 網站每日一題的截止時間（closesAt）；刺殺題、湖中題的公布寫「這題」不寫「你」；
 *   - LINE：期限過了之後群組裡下一則一般訊息的回覆帶出公布（鏡像群、SIM_LINE_GROUP_IDS 的群），指令訊息照舊回指令，
 *     重送的事件不帶，1 對 1 不帶，從不推播。
 *   - 審查修正（2026-12-10）：只有開題時在大家都看得到的聊天室的題目（SimSession.shared，存檔裡也有）會自動公布——上線前的
 *     舊題、1 對 1、只有本人看得到回覆的頻道（就算是每日題的頻道）都不會，狀態頁的 due 也不算；對不到對局的題目跳過、不擋後面的；
 *     公布一送出去就存檔、開始關機就不送、開機後回頭讀檔要真的成功過；重啟後用 Discord 用戶端的頻道 id 雜湊回去找頻道；
 *     圖附不上去只送文字；重啟後讀回來的每日題公布掉之後同一個時段不再出第二題（Discord、LINE）。
 *   - 外部審查修正（2026-12-10）：鏡像那一對，公布只到「開題那一則真的交給過」的那一邊（mirrorDiscord／mirrorLine，兩個方向）；
 *     送出途中認領那一題（begin）：這時進來的指令得到固定的一句、不改題目，題目只公布一次；別台寫的檔併不進來就不寫、不公布；
 *     /分析、打錯的指令不會讓「送失敗 5 次就放棄」重新算；算不出公布的題目不擋後面的；逾時不改送純文字（只有確定沒貼出去才改）。
 *   - log 只有固定文字和錯誤種類：沒有聊天室、使用者、題號、打的字。
 * 題庫是編的（fixtures/simGames.ts），沒有真實玩家；不連網路（假的存檔、假的 LINE SDK、假的 Discord）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import type { Client } from '@line/bot-sdk';
import type { Request, Response } from 'express';
import { initializeChatMirror, __resetChatMirrorForTests, type ChatMirror, type DiscordAdapter, type DiscordChannelAdapter } from '../bots/ChatMirror';
import { LineReplyQueue } from '../bots/line/replyQueue';
import { LineBotClient } from '../bots/line/client';
import { LINE_CONFIG } from '../bots/line/config';
import { __resetFeedbackForTests } from '../bots/feedback/service';
import { __setSimForTests, flushSimulation, simulationStatus } from '../bots/simulation';
import {
  AUTO_REVEAL_MAX_CANDIDATES,
  AUTO_REVEAL_MAX_PER_TICK,
  AUTO_REVEAL_MAX_SEND_FAILS,
  AUTO_REVEAL_RETRY_MS,
  DiscordAutoReveal,
  discordChannelCandidates,
  definitelyNotPosted,
  postWithPngFallback,
  type AutoRevealSend,
  type DiscordAutoRevealDeps,
} from '../bots/simulation/autoReveal';
import { SimBankLoader } from '../bots/simulation/bank';
import { SIM_AUTO_REVEAL_MINUTES_DEFAULT, SIM_CONFIG, simAutoRevealChatAllowed, simAutoRevealMinutes, simReplyIsPublic } from '../bots/simulation/config';
import { DailyQuiz, currentQuizSlot, type DailyQuizConfig } from '../bots/simulation/dailyQuiz';
import { __setConceptDailyForTests, type ConceptDailyService, type ConceptReply } from '../bots/conceptDaily/service';
import type { SimRelayInput } from '../bots/simulation/mirrorRelay';
import { SimPersistence, parseStoredSession, simIdHash, snapshotToFileText, type SimStateBackend } from '../bots/simulation/persist';
import { CO_ANSWER_MARK, REVEAL_IN_FLIGHT_TEXT, autoRevealHeader, formatReveal } from '../bots/simulation/replies';
import { answerSimAutoReveal, simAutoRevealDue } from '../bots/simulation/textCommands';
import { AUTO_REVEAL_CLAIM_MAX_MS, SimEngine, autoRevealAt, autoRevealShownInDiscord, autoRevealShownInLine, chatKeyFor, emptySnapshot, type SimReply, type SimRequest, type SimSession, type SimSessionStore } from '../bots/simulation/session';
import { fixtureBankWithMid } from './fixtures/simGames';

const BANK = fixtureBankWithMid();
const T0 = Date.UTC(2026, 11, 10, 4, 0); // 2026-12-10 12:00 台北
const clock = { now: T0 };
const MIN = 60_000;
const AUTO = 20 * MIN;
const HEADER = '超過 20 分鐘沒人作答，自動公布';
/** 跟 SimBank.test.ts 的 ALLOWED 同一份：回覆只能有這些字（沒有 emoji）。 */
const ALLOWED = /^[\p{Script=Han}0-9A-Za-z :\u3000\n①②③④—・｜、，。：；（）()「」【】＋＞＝→✓✗…*%/／\-+.<>=`?]+$/u;

const LINE_GROUP = 'C-auto-group';
const PRACTICE_GROUP = 'C-auto-practice';
const MIRROR_GROUP = 'C-auto-mirror';
const MIRROR_DC = '900000000000000077';
const CH = '900000000000000001';
const CH_PRIVATE = '900000000000000009';
const DM_USER = 'U-auto-dm';
/** 這些都不可以出現在 log 裡（聊天室、使用者、題號、打的字）。 */
const SECRETS = [LINE_GROUP, PRACTICE_GROUP, MIRROR_GROUP, MIRROR_DC, CH, CH_PRIVATE, DM_USER, 'U-auto-', 'u-auto-', '9100000000000000', 'W0000', '大家午安', '晚點再說'];

type EngineOpts = Partial<ConstructorParameters<typeof SimEngine>[0]>;

function engine(opts: EngineOpts = {}): SimEngine {
  return new SimEngine({
    bank: async () => BANK,
    now: () => clock.now,
    random: () => () => 0,
    avoidRecent: false,
    rateLimit: { windowMs: 1, max: 1_000_000 },
    autoRevealMs: AUTO,
    ...opts,
  });
}

const G = (userId: string, chatId = LINE_GROUP): SimRequest => ({ platform: 'line', chatId, userId: `U-auto-${userId}`, shared: true });
const D = (userId: string, chatId = CH): SimRequest => ({ platform: 'discord', chatId, userId: `u-auto-${userId}`, shared: true });
const DM: SimRequest = { platform: 'line', chatId: DM_USER, userId: DM_USER };
const D_PRIVATE: SimRequest = { platform: 'discord', chatId: CH_PRIVATE, userId: 'u-auto-private' };
const LINE_ROOM = { platform: 'line' as const, chatId: LINE_GROUP };

/**
 * 回覆送出成功 → commit；回傳文字。時鐘不會自己走（每一題自己撥）。
 * handed：這一則有沒有交給鏡像的另一邊（開題那一則交出去了，題目才記「另一邊也看過」；預設有，跟平常一樣）。
 */
async function say(e: SimEngine, text: string, req: SimRequest, handed = true): Promise<string | null> {
  const r = await e.handleText(text, req);
  if (!r) return null;
  r.commit();
  if (handed) r.mirrored?.();
  return r.text;
}

const storeOf = (e: SimEngine): SimSessionStore => (e as unknown as { store: SimSessionStore }).store;
const sessionsOf = (e: SimEngine): SimSession[] => storeOf(e).snapshot().sessions;
const at = (minutes: number, ms = 0): void => { clock.now = T0 + minutes * MIN + ms; };

let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
const logged = (): string => consoleSpies.flatMap((s) => s.mock.calls.map((c) => c.map(String).join(' '))).join('\n');
const ENV_KEYS = ['SIM_AUTO_REVEAL_MINUTES', 'LOBBY_MIRROR_LINE_GROUP_ID', 'LOBBY_MIRROR_DISCORD_CHANNEL_ID', 'MIRROR_BOT_REPLIES', 'SIM_LINE_GROUP_IDS', 'SIM_DISCORD_PUBLIC_CHANNEL_IDS', 'SIM_MIRROR_FOLLOWUPS',
  'SIM_DAILY_QUIZ_DISCORD_CHANNEL_IDS', 'SIM_DAILY_QUIZ'] as const;
const savedEnv = new Map<string, string | undefined>();

beforeEach(() => {
  clock.now = T0;
  for (const k of ENV_KEYS) savedEnv.set(k, process.env[k]);
  for (const k of ENV_KEYS) delete process.env[k];
  SIM_CONFIG.commandsEnabled = true;
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});

afterEach(() => {
  const text = logged();
  for (const s of consoleSpies) s.mockRestore();
  for (const k of ENV_KEYS) {
    const v = savedEnv.get(k);
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  SIM_CONFIG.commandsEnabled = true;
  // log 只有固定文字和錯誤種類。
  for (const secret of SECRETS) expect(text, `log contains ${secret}`).not.toContain(secret);
});

function mirrorEnv(): void {
  process.env.LOBBY_MIRROR_LINE_GROUP_ID = MIRROR_GROUP;
  process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = MIRROR_DC;
}

describe('SIM_AUTO_REVEAL_MINUTES', () => {
  it('unset or empty: 20; a plain integer 1–1440: that many minutes; anything else turns it off (never back to the default)', () => {
    expect(SIM_AUTO_REVEAL_MINUTES_DEFAULT).toBe(20);
    expect(simAutoRevealMinutes({})).toBe(20);
    expect(simAutoRevealMinutes({ SIM_AUTO_REVEAL_MINUTES: '' })).toBe(20);
    expect(simAutoRevealMinutes({ SIM_AUTO_REVEAL_MINUTES: '   ' })).toBe(20);
    expect(simAutoRevealMinutes({ SIM_AUTO_REVEAL_MINUTES: '1' })).toBe(1);
    expect(simAutoRevealMinutes({ SIM_AUTO_REVEAL_MINUTES: ' 45 ' })).toBe(45);
    expect(simAutoRevealMinutes({ SIM_AUTO_REVEAL_MINUTES: '1440' })).toBe(1440);
    // 2026-12-10 審查修正：想關掉卻打了別的字、打錯單位、超出範圍，都是關掉——不會默默退回 20 分鐘繼續公布。
    const off = [
      '0', '00', 'off', 'OFF', ' false ', 'no', 'none', 'disabled', 'disable', '0ff', '-1', '-5', '2h', '1.5', '1.5h', '0m', '20m', '20 min', '1441', '2880', '10080',
      '99999', '020', '+20', '2e1', '0x14', '１２', 'abc', 'on', 'true', 'yes', 'null', 'undefined', 'NaN', 'Infinity', '20,30', '20 30',
    ];
    for (const text of off) expect(simAutoRevealMinutes({ SIM_AUTO_REVEAL_MINUTES: text }), text).toBe(0);
  });

  it('the engine reads it when no autoRevealMs is given; the header names the minutes', () => {
    const plain = { bank: async () => BANK, now: () => clock.now };
    expect(new SimEngine(plain).autoRevealMinutes()).toBe(20);
    process.env.SIM_AUTO_REVEAL_MINUTES = '7';
    expect(new SimEngine(plain).autoRevealMinutes()).toBe(7);
    process.env.SIM_AUTO_REVEAL_MINUTES = 'off';
    expect(new SimEngine(plain).autoRevealMinutes()).toBe(0);
    process.env.SIM_AUTO_REVEAL_MINUTES = '2h';
    expect(new SimEngine(plain).autoRevealMinutes()).toBe(0);
    expect(engine({ autoRevealMs: 0 }).autoRevealMinutes()).toBe(0);
    expect(autoRevealHeader(20)).toBe(HEADER);
    expect(autoRevealHeader(7)).toBe('超過 7 分鐘沒人作答，自動公布');
    expect(ALLOWED.test(HEADER)).toBe(true);
  });
});

describe('the clock: from the start, or from the last answer', () => {
  it('autoRevealAt: start + ms with no answer, last answer + ms otherwise', () => {
    expect(autoRevealAt({ startedAt: 1000 }, 500)).toBe(1500);
    expect(autoRevealAt({ startedAt: 1000, answeredAt: 4000 }, 500)).toBe(4500);
  });

  it('nobody answered: not due one millisecond before 20 minutes after the start, due at 20 minutes', async () => {
    const e = engine();
    expect(await say(e, '/模擬 忠臣 4', G('A'))).toContain('【模擬瓦 W0000-4】');
    expect(sessionsOf(e)[0].answeredAt).toBeUndefined();
    at(19, MIN - 1);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);
    expect(e.autoRevealDueCount()).toBe(0);
    expect(await e.autoRevealFor(LINE_ROOM)).toBeNull();
    at(20);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(true);
    expect(e.autoRevealDueCount()).toBe(1);
    // 別的聊天室不算。
    expect(e.autoRevealDue({ platform: 'line', chatId: PRACTICE_GROUP })).toBe(false);
    expect(await e.autoRevealFor({ platform: 'line', chatId: PRACTICE_GROUP })).toBeNull();
    // 只看不動：題目還開著，什麼都沒計數。
    expect(e.activeSessions()).toBe(1);
    expect(e.counts).toMatchObject({ reveals: 0, autoReveals: 0, expired: 0, ended: 0 });
  });

  it('an answer (a co-answer too) restarts the 20 minutes', async () => {
    const e = engine();
    await say(e, '/模擬 忠臣 4', G('A'));
    at(10);
    expect(await say(e, '/派 469', G('B'))).toContain('收到');
    expect(sessionsOf(e)[0].answeredAt).toBe(T0 + 10 * MIN);
    at(20);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);
    at(29, MIN - 1);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);
    at(30);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(true);
    // 題主自己再答一次也往後延。
    expect(await say(e, '/派 123', G('A'))).toContain('收到');
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);
    at(50);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(true);
  });

  it('/分析, usage errors, a bare /區間 and an undelivered answer do not move the clock; /區間 with content does', async () => {
    const e = engine();
    await say(e, '/模擬 忠臣 4', G('A'));
    at(10);
    await say(e, '/派 469', G('B'));
    at(12);
    expect(await say(e, '/分析', G('A'))).toContain('不顯示分析');
    at(13);
    expect(await say(e, '/派', G('A'))).toContain('用法');
    expect(await say(e, '/派 12', G('A'))).toContain('這次要派 3 人');
    at(14);
    expect(await say(e, '/區間', G('A'))).toContain('AI騎士 怎麼讀');
    // 回覆沒送出去（沒有 commit）的 /派。
    at(15);
    expect(await e.handleText('/派 123', G('A'))).not.toBeNull();
    const s = sessionsOf(e)[0];
    expect(s.answeredAt).toBe(T0 + 10 * MIN);
    expect(s.lastActiveAt).toBe(T0 + 14 * MIN);
    at(29, MIN - 1);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);
    expect(await say(e, '/區間 789=2', G('C'))).toContain('789=2');
    expect(sessionsOf(e)[0].answeredAt).toBe(T0 + 30 * MIN - 1);
    at(49, MIN - 2);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);
    at(49, MIN - 1);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(true);
  });

  it('/刺 and /湖 count as answers', async () => {
    const kill = engine();
    expect(await say(kill, '/模擬 刺殺', G('A'))).toContain('輪到你刺');
    at(5);
    expect(await say(kill, '/刺 2', G('B'))).toContain('收到');
    expect(sessionsOf(kill)[0].answeredAt).toBe(T0 + 5 * MIN);
    at(20);
    expect(kill.autoRevealDue(LINE_ROOM)).toBe(false);
    at(25);
    expect(kill.autoRevealDue(LINE_ROOM)).toBe(true);

    at(0);
    const lake = engine();
    expect(await say(lake, '/模擬 湖', G('A'))).toContain('要湖誰');
    at(5);
    expect(await say(lake, '/湖 3', G('A'))).toContain('收到');
    expect(sessionsOf(lake)[0].answeredAt).toBe(T0 + 5 * MIN);
    at(24, MIN - 1);
    expect(lake.autoRevealDue(LINE_ROOM)).toBe(false);
    at(25);
    expect(lake.autoRevealDue(LINE_ROOM)).toBe(true);
  });
});

describe('autoRevealFor: the reveal and its commit', () => {
  it('header line, everyone\'s answers, no co-answer mark; otherwise the same text as /公布; commit closes it and counts once', async () => {
    const e = engine();
    await say(e, '/模擬 忠臣 4', G('A'));
    at(1);
    await say(e, '/派 469', G('B'));
    at(2);
    await say(e, '/派 123', G('A'));
    at(22);
    // 同一刻別人打 /公布 會看到的（沒有 commit）：第一行是代答的標記。
    const manual = await e.handleText('/公布', G('C'));
    const reply = await e.autoRevealFor(LINE_ROOM);
    expect(reply).not.toBeNull();
    if (!reply || !manual) throw new Error('no reveal');
    const lines = reply.text.split('\n');
    expect(lines[0]).toBe(HEADER);
    expect(lines[1]).toBe('【W0000-4 公布】配置: 刺娜德奧派梅 753921');
    expect(reply.text).toContain('\n作答（2 位）：\n第1位：469 2好1壞＝真人\n第2位：123 2好1壞\n');
    expect(reply.text).not.toContain(CO_ANSWER_MARK);
    expect(reply.text).not.toContain('代答');
    expect(manual.text.split('\n')[0]).toBe(CO_ANSWER_MARK);
    expect(lines.slice(1)).toEqual(manual.text.split('\n').slice(1));
    expect(ALLOWED.test(reply.text)).toBe(true);
    expect(reply.kind).toBe('reveal');
    expect(reply.sessionOpen).toBe(false);
    expect(reply.closes).toBe(sessionsOf(e)[0].key);
    expect(reply.image?.title).toBe('W0000-4');

    // 算出回覆不會動任何東西。
    expect(e.activeSessions()).toBe(1);
    expect(e.counts).toMatchObject({ reveals: 0, autoReveals: 0, coAnswers: 1 });
    reply.commit();
    expect(e.activeSessions()).toBe(0);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1, coAnswers: 1, ended: 0, expired: 0 });
    // commit 兩次、那則沒送出去的 /公布 之後才 commit：都不算。
    reply.commit();
    manual.commit();
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1, coAnswers: 1 });
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);
    expect(e.autoRevealDueCount()).toBe(0);
    expect(await e.autoRevealFor(LINE_ROOM)).toBeNull();
  });

  it('the question changed between computing and committing: nothing happens', async () => {
    const e = engine();
    await say(e, '/模擬 忠臣 4', G('A'));
    at(20);
    const stale = await e.autoRevealFor(LINE_ROOM);
    expect(stale).not.toBeNull();
    // 公布還沒送出去，有人作答了。
    expect(await say(e, '/派 469', G('B'))).toContain('收到');
    stale?.commit();
    expect(e.activeSessions()).toBe(1);
    expect(e.counts).toMatchObject({ reveals: 0, autoReveals: 0, answers: 1 });
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);

    // 公布還沒送出去，有人先打了 /公布：算他的，自動公布不計數。
    at(40);
    const late = await e.autoRevealFor(LINE_ROOM);
    expect(late?.text.split('\n')[0]).toBe(HEADER);
    expect(await say(e, '/公布', G('A'))).toContain('【W0000-4 公布】');
    late?.commit();
    expect(e.activeSessions()).toBe(0);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 0 });
  });

  it('two questions in one chat: the one due first, one per call', async () => {
    const e = engine();
    await say(e, '/模擬 忠臣 4', G('A'));
    at(5);
    expect(await say(e, '/模擬 派西 2', G('B'))).toMatch(/【模擬瓦 W\d{4}-2】/u);
    at(20);
    const first = await e.autoRevealFor(LINE_ROOM);
    expect(first?.text.split('\n')[1]).toMatch(/^【W0000-4 公布】/u);
    first?.commit();
    expect(e.activeSessions()).toBe(1);
    expect(await e.autoRevealFor(LINE_ROOM)).toBeNull();
    at(25);
    const second = await e.autoRevealFor(LINE_ROOM);
    expect(second?.text.split('\n')[0]).toBe(HEADER);
    expect(second?.text.split('\n')[1]).toMatch(/^【W\d{4}-2 公布】/u);
    second?.commit();
    expect(e.activeSessions()).toBe(0);
    expect(e.counts).toMatchObject({ reveals: 2, autoReveals: 2 });
  });

  it('0 turns it off; so does SIM_COMMANDS_ENABLED off; the bank not ready gives nothing', async () => {
    const off = engine({ autoRevealMs: 0 });
    await say(off, '/模擬 忠臣 4', G('A'));
    await say(off, '/模擬 忠臣 4', D('A'));
    at(600);
    expect(off.autoRevealMinutes()).toBe(0);
    expect(off.autoRevealDue(LINE_ROOM)).toBe(false);
    expect(off.autoRevealDueCount()).toBe(0);
    expect(await off.autoRevealFor(LINE_ROOM)).toBeNull();
    expect(off.autoRevealDiscordTargets([CH])).toEqual([]);
    expect(off.activeSessions()).toBe(2);

    at(0);
    let ready = true;
    const e = engine({ bank: async () => (ready ? BANK : null) });
    await say(e, '/模擬 忠臣 4', G('A'));
    at(30);
    SIM_CONFIG.commandsEnabled = false;
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);
    expect(await e.autoRevealFor(LINE_ROOM)).toBeNull();
    expect(e.autoRevealDiscordTargets()).toEqual([]);
    SIM_CONFIG.commandsEnabled = true;
    ready = false;
    expect(await e.autoRevealFor(LINE_ROOM)).toBeNull();
    ready = true;
    expect((await e.autoRevealFor(LINE_ROOM))?.text.split('\n')[0]).toBe(HEADER);
    expect(e.activeSessions()).toBe(1);
  });

  it('kill and lake questions say 這題, never 你', async () => {
    const e = engine();
    // 沒人刺：「這題沒有刺」（/公布 的題主看到的是「你沒有刺」）。
    await say(e, '/模擬 刺殺', G('A'));
    at(20);
    const owner = await e.handleText('/公布', G('A'));
    expect(owner?.text).toContain('\n你沒有刺\n');
    const unanswered = await e.autoRevealFor(LINE_ROOM);
    expect(unanswered?.text.split('\n')[0]).toBe(HEADER);
    expect(unanswered?.text).toContain('\n這題沒有刺\n');
    expect(unanswered?.text).not.toContain('你');
    unanswered?.commit();

    // 有人刺：列在「作答」裡。
    await say(e, '/模擬 刺殺', G('A'));
    at(21);
    await say(e, '/刺 2', G('A'));
    at(41);
    const kill = await e.autoRevealFor(LINE_ROOM);
    expect(kill?.text).toContain('\n作答（1 位）：\n第1位：刺 2家 ✗\n');
    expect(kill?.text).not.toContain('你');
    kill?.commit();

    await say(e, '/模擬 湖', G('A'));
    at(42);
    await say(e, '/湖 5', G('A'));
    at(62);
    const lake = await e.autoRevealFor(LINE_ROOM);
    expect(lake?.text.split('\n')[0]).toBe(HEADER);
    expect(lake?.text).toContain('\n作答（1 位）：\n第1位：湖 5家（紅）\n');
    expect(lake?.text).toMatch(/\n真人：0家 湖 4家，/u);
    expect(lake?.text).not.toContain('你');
    lake?.commit();
    expect(e.counts).toMatchObject({ reveals: 3, autoReveals: 3 });

    // 寫法本身（replies.ts formatReveal）：自動公布寫「這題刺」，標頭取代代答的標記。
    const game = BANK.games[BANK.byId.get('W0000') as number];
    const base = { exerciseId: 'W0000-A', game, seat: 7, answers: [], platform: 'line' as const, kill: { target: 2 } };
    expect(formatReveal(base)).toContain('\n你刺 2家：沒刺中 ✗\n');
    const auto = formatReveal({ ...base, autoMinutes: 20 });
    expect(auto.split('\n')[0]).toBe(HEADER);
    expect(auto).toContain('\n這題刺 2家：沒刺中 ✗\n');
    expect(auto).not.toContain('你');
    const both = formatReveal({ ...base, coAnswer: true, autoMinutes: 20 });
    expect(both.split('\n')[0]).toBe(HEADER);
    expect(both).not.toContain(CO_ANSWER_MARK);
    // 湖中題那一行也一樣（題主自己湖的：/公布 寫「你湖」，自動公布寫「這題湖」）。
    const lakeBase = {
      exerciseId: 'W0000-L1', game, seat: 10, answers: [], platform: 'line' as const,
      lake: { holderSeat: 10, realTarget: 4, realRed: false, claim: 'good' as const, mine: { target: 5, red: true, coAnswer: false } },
    };
    expect(formatReveal(lakeBase)).toContain('\n你湖 5家（紅）\n');
    const autoLake = formatReveal({ ...lakeBase, autoMinutes: 20 });
    expect(autoLake).toContain('\n這題湖 5家（紅）\n');
    expect(autoLake).not.toContain('你');
  });
});

describe('who is targeted', () => {
  it('a 1:1 LINE chat and a private-reply Discord channel are never Discord targets', async () => {
    const e = engine();
    await say(e, '/模擬 忠臣 4', DM);
    await say(e, '/模擬 忠臣 4', D_PRIVATE);
    at(600);
    expect(e.activeSessions()).toBe(2);
    expect(e.autoRevealDiscordTargets()).toEqual([]);
    expect(e.autoRevealDiscordTargets([CH])).toEqual([]);
    // 就算知道那個頻道的 id（設定裡有、用戶端的頻道清單裡有）也不算：題目本身沒有 shared。
    expect(e.autoRevealDiscordTargets([CH_PRIVATE, DM_USER])).toEqual([]);
    expect(e.autoRevealDueCount()).toBe(0);
    // 引擎自己擋（不靠呼叫端）：直接問也沒有。
    for (const room of [{ platform: 'line' as const, chatId: DM_USER }, { platform: 'discord' as const, chatId: CH_PRIVATE }]) {
      expect(e.autoRevealDue(room)).toBe(false);
      expect(await e.autoRevealFor(room)).toBeNull();
    }
    expect(sessionsOf(e).map((s) => s.shared)).toEqual([undefined, undefined]);
    expect(e.activeSessions()).toBe(2);
  });

  it('a public Discord channel that had a 模擬 command this boot; due first comes first; one entry per channel', async () => {
    const e = engine();
    const other = '900000000000000002';
    await say(e, '/模擬 忠臣 4', D('A', other));
    at(1);
    await say(e, '/模擬 忠臣 4', D('B'));
    at(2);
    await say(e, '/模擬 派西 2', D('C'));
    at(20);
    expect(e.autoRevealDiscordTargets()).toEqual([other]);
    at(22);
    expect(e.autoRevealDiscordTargets()).toEqual([other, CH]);
    // 先到期的那個頻道有人作答了：排到後面（還沒到期就不在裡面）。
    await say(e, '/派 469', D('A', other));
    expect(e.autoRevealDiscordTargets()).toEqual([CH]);
    // LINE 的群組不在這裡（跟著群組訊息的回覆送）。
    await say(e, '/模擬 忠臣 4', G('A'));
    at(100);
    expect(e.autoRevealDiscordTargets()).toEqual([CH, other]);
  });

  it('mirror pair: the sync channel is the LINE mirror room', async () => {
    mirrorEnv();
    const e = engine();
    expect(chatKeyFor({ platform: 'discord', chatId: MIRROR_DC })).toBe(chatKeyFor({ platform: 'line', chatId: MIRROR_GROUP }));
    // 題目是 LINE 那邊開的；Discord 那邊這次開機還沒有人打過指令。
    await say(e, '/模擬 忠臣 4', G('A', MIRROR_GROUP));
    at(20);
    expect(e.autoRevealDiscordTargets()).toEqual([]);
    expect(e.autoRevealDiscordTargets([MIRROR_DC])).toEqual([MIRROR_DC]);
    expect(e.autoRevealDue({ platform: 'line', chatId: MIRROR_GROUP })).toBe(true);
    expect(e.autoRevealDue({ platform: 'discord', chatId: MIRROR_DC })).toBe(true);
    // Discord 那邊有人打了指令（不帶內容的 /區間 不算作答）：記得這個頻道了。
    expect(await say(e, '/區間', D('B', MIRROR_DC))).toContain('AI騎士 怎麼讀');
    expect(e.autoRevealDiscordTargets()).toEqual([MIRROR_DC]);
    const reply = await e.autoRevealFor({ platform: 'discord', chatId: MIRROR_DC });
    expect(reply?.text.split('\n')[0]).toBe(HEADER);
    reply?.commit();
    expect(e.activeSessions()).toBe(0);
    expect(e.autoRevealDue({ platform: 'line', chatId: MIRROR_GROUP })).toBe(false);
  });
});

// ─── 存檔 ─────────────────────────────────────────────────────────────────

class FakeRepo implements SimStateBackend {
  readonly name = 'fake';
  text: string | null = null;
  sha = 0;
  hold: Promise<void> | null = null;
  /** 讀檔失敗（GitHub／試算表逾時）。 */
  failLoads = false;
  loads = 0;

  async load(): Promise<{ json: unknown; version: string | null } | null> {
    this.loads += 1;
    if (this.hold) await this.hold;
    if (this.failLoads) throw new Error(`timeout reading ${CH}`);
    return this.text === null ? null : { json: JSON.parse(this.text), version: String(this.sha) };
  }

  async save(text: string, version: string | null): Promise<{ ok: true; version: string | null } | { ok: false; conflict: boolean }> {
    if (this.text !== null && version !== String(this.sha)) return { ok: false, conflict: true };
    this.text = text;
    this.sha += 1;
    return { ok: true, version: String(this.sha) };
  }
}

interface Server { engine: SimEngine; persist: SimPersistence }
const servers: Server[] = [];

function boot(repo: SimStateBackend | null, opts: { handoverMs?: number; catchUpDelaysMs?: number[]; debounceMs?: number } = {}): Server {
  const persist = new SimPersistence({
    backend: repo,
    now: () => clock.now,
    loadRetryDelaysMs: [1, 1],
    catchUpDelaysMs: opts.catchUpDelaysMs ?? [],
    handoverMs: opts.handoverMs ?? 0,
    debounceMs: opts.debounceMs ?? 3_600_000,
    firstDelayMs: opts.debounceMs ?? 3_600_000,
    logger: { info: () => undefined, warn: () => undefined },
  });
  const s = { engine: engine({ persistence: persist }), persist };
  servers.push(s);
  return s;
}

function seeded(): FakeRepo {
  const repo = new FakeRepo();
  repo.text = snapshotToFileText(emptySnapshot(), T0);
  return repo;
}

describe('persistence', () => {
  afterEach(() => {
    for (const s of servers.splice(0)) s.persist.stop();
  });

  it('answeredAt survives a restart; the deadline after the restart is still from the last answer', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', G('A'));
    await a.persist.flush();
    const fresh = (JSON.parse(repo.text ?? 'null') as { sessions: Record<string, unknown>[] }).sessions[0];
    expect('answeredAt' in fresh).toBe(false); // 還沒人答過：沒有這一欄
    at(10);
    await say(a.engine, '/派 469', G('B'));
    at(11);
    await say(a.engine, '/分析', G('A'));
    await a.persist.flush();
    const stored = (JSON.parse(repo.text ?? 'null') as { sessions: Record<string, unknown>[] }).sessions[0];
    expect(stored.answeredAt).toBe(T0 + 10 * MIN);
    expect(parseStoredSession(stored)?.answeredAt).toBe(T0 + 10 * MIN);
    a.persist.stop();

    const b = boot(repo);
    await b.persist.restore();
    expect(sessionsOf(b.engine)).toHaveLength(1);
    expect(sessionsOf(b.engine)[0].answeredAt).toBe(T0 + 10 * MIN);
    at(29, MIN - 1);
    expect(b.engine.autoRevealDue(LINE_ROOM)).toBe(false);
    at(30);
    expect(b.engine.autoRevealDue(LINE_ROOM)).toBe(true);
    const reply = await b.engine.autoRevealFor(LINE_ROOM);
    expect(reply?.text.split('\n')[0]).toBe(HEADER);
    expect(reply?.text).toContain('第1位：469 2好1壞＝真人');
    reply?.commit();
    await b.persist.flush();
    expect((JSON.parse(repo.text ?? 'null') as { sessions: unknown[] }).sessions).toEqual([]);
  });

  it('a bad answeredAt is dropped, the question is kept; files from before the change have none', () => {
    const good = { key: 'line:a:b', chatKey: 'line:a', exerciseId: 'X0000-4', gameId: 'X0000', seat: 4, role: 'loyal', decision: 3, cursor: 3, answers: [], phase: 'answering', startedAt: 1, lastActiveAt: 2, version: 2 };
    const old = parseStoredSession(good);
    expect(old).not.toBeNull();
    expect(old && 'answeredAt' in old).toBe(false);
    expect(parseStoredSession({ ...good, answeredAt: 5 })?.answeredAt).toBe(5);
    expect(parseStoredSession({ ...good, answeredAt: 0 })?.answeredAt).toBe(0);
    for (const bad of ['yesterday', -1, null, Number.NaN, Number.POSITIVE_INFINITY, {}, [5], true]) {
      const parsed = parseStoredSession({ ...good, answeredAt: bad });
      expect(parsed, String(bad)).not.toBeNull();
      expect(parsed, String(bad)).toMatchObject({ exerciseId: 'X0000-4', seat: 4, startedAt: 1, lastActiveAt: 2 });
      expect(parsed && 'answeredAt' in parsed, String(bad)).toBe(false);
    }
    // 其他欄位壞掉照舊整題不要。
    expect(parseStoredSession({ ...good, answeredAt: 5, startedAt: 'yesterday' })).toBeNull();
  });

  it('autoRevealReady: false before the restore finished, during the handover and after stop()', async () => {
    const repo = seeded();
    let release: () => void = () => undefined;
    repo.hold = new Promise<void>((resolve) => { release = resolve; });
    const s = boot(repo, { handoverMs: 60_000 });
    expect(s.persist.autoRevealReady()).toBe(false);
    const restoring = s.persist.restore();
    expect(s.persist.autoRevealReady()).toBe(false);
    release();
    await restoring;
    expect(s.persist.isReady()).toBe(true);
    expect(s.persist.autoRevealReady()).toBe(false);
    clock.now += 59_999;
    expect(s.persist.autoRevealReady()).toBe(false);
    clock.now += 1;
    expect(s.persist.autoRevealReady()).toBe(true);
    s.persist.stop();
    expect(s.persist.autoRevealReady()).toBe(false);

    // 開機後第一次回頭再讀（catchUp）之後再等 1 分鐘：舊的那台關機前最後寫的那一次已經併進來。
    clock.now = T0;
    const c = boot(seeded(), { handoverMs: 0, catchUpDelaysMs: [300_000] });
    await c.persist.restore();
    clock.now += 359_999;
    expect(c.persist.autoRevealReady()).toBe(false);
    clock.now += 1;
    // 時間到了，但回頭再讀還沒成功過：還不行（這裡順便排一次讀），讀成功之後才可以。
    expect(c.persist.autoRevealReady()).toBe(false);
    await c.persist.catchUp();
    expect(c.persist.autoRevealReady()).toBe(true);

    // 沒設定存檔：一開始就可以；stop() 之後不行。
    const memory = boot(null, { handoverMs: 60_000, catchUpDelaysMs: [300_000] });
    expect(memory.persist.autoRevealReady()).toBe(true);
    memory.persist.stop();
    expect(memory.persist.autoRevealReady()).toBe(false);
  });

  it('the engine does nothing while its persistence is not ready (the status still counts what is due)', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    await a.persist.flush();
    at(30);
    expect(a.engine.autoRevealDiscordTargets()).toEqual([CH]);

    // 新的那台：交接期 1 分鐘。舊的那台還活著。
    const b = boot(repo, { handoverMs: 60_000 });
    const room = { platform: 'discord' as const, chatId: CH };
    expect(b.engine.autoRevealDue(room)).toBe(false);
    await b.persist.restore();
    expect(sessionsOf(b.engine)).toHaveLength(1);
    expect(b.engine.autoRevealDue(room)).toBe(false);
    expect(await b.engine.autoRevealFor(room)).toBeNull();
    expect(b.engine.autoRevealDiscordTargets([CH])).toEqual([]);
    expect(b.engine.autoRevealDueCount()).toBe(1);
    clock.now += 60_000;
    expect(b.engine.autoRevealDue(room)).toBe(true);
    // 重啟後不記得這個頻道（存檔裡沒有原本的 id）：要設定裡有、或有人再打指令。
    expect(b.engine.autoRevealDiscordTargets()).toEqual([]);
    expect(b.engine.autoRevealDiscordTargets([CH])).toEqual([CH]);
    expect(b.engine.autoRevealDiscordTargets(['900000000000000002'])).toEqual([]);

    // 舊的那台收到關機（stop）：不再自動公布。
    a.persist.stop();
    expect(a.engine.autoRevealDue(room)).toBe(false);
    expect(await a.engine.autoRevealFor(room)).toBeNull();
    expect(a.engine.autoRevealDiscordTargets()).toEqual([]);
    expect((await b.engine.autoRevealFor(room))?.text.split('\n')[0]).toBe(HEADER);
  });
});

// ─── Discord 的計時器 ─────────────────────────────────────────────────────

const PNG = Buffer.from('fake-png');

interface TickHarness {
  auto: DiscordAutoReveal;
  send: AutoRevealSend;
  sent: { channelId: string; text: string; png?: Buffer; openAtSend: number }[];
  relays: SimRelayInput[];
  closed: string[];
  closedQuiz: (string | undefined)[];
  order: string[];
  sendResult: { value: boolean | 'text' | Error };
}

function ticker(e: SimEngine, deps: Partial<DiscordAutoRevealDeps> = {}): TickHarness {
  const h: TickHarness = {
    sent: [], relays: [], closed: [], closedQuiz: [], order: [], sendResult: { value: true },
    send: async (channelId, text, png) => {
      h.order.push('send');
      h.sent.push({ channelId, text, ...(png ? { png } : {}), openAtSend: e.activeSessions() });
      if (h.sendResult.value instanceof Error) throw h.sendResult.value;
      return h.sendResult.value;
    },
    auto: new DiscordAutoReveal({
      engine: () => e,
      now: () => clock.now,
      channels: () => [],
      quizChannels: () => [],
      isPublic: () => true,
      render: () => PNG,
      relay: async (input) => { h.order.push('relay'); h.relays.push(input); return true; },
      afterClose: async (channelId, _post, closedQuiz) => { h.order.push('afterClose'); h.closed.push(channelId); h.closedQuiz.push(closedQuiz); return false; },
      ...deps,
    }),
  };
  return h;
}

describe('DiscordAutoReveal.tick', () => {
  it('nothing due → nothing sent; due → send, then commit, afterClose; the next tick has nothing left', async () => {
    const e = engine();
    const h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A'));
    at(1);
    await say(e, '/派 469', D('B'));
    at(20);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toEqual([]);
    at(21);
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].channelId).toBe(CH);
    expect(h.sent[0].text.split('\n')[0]).toBe(HEADER);
    expect(h.sent[0].text).toContain('【W0000-4 公布】');
    expect(h.sent[0].text).toContain('第1位：469 2好1壞＝真人');
    expect(h.sent[0].png).toBe(PNG);
    // 貼出去的那一刻題目還開著（送出去之後才 commit）。
    expect(h.sent[0].openAtSend).toBe(1);
    expect(e.activeSessions()).toBe(0);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
    // 不是鏡像那一對的頻道：沒有另一邊，不同步。
    expect(h.relays).toEqual([]);
    expect(h.closed).toEqual([CH]);
    expect(h.order).toEqual(['send', 'afterClose']);

    at(22);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toHaveLength(1);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
  });

  it('afterClose posts in the same channel (the daily quiz right after the reveal)', async () => {
    const e = engine();
    const results: boolean[] = [];
    const h = ticker(e, { afterClose: async (_id, post) => { results.push(await post('下一題')); return true; } });
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent.map((s) => [s.channelId, s.text.split('\n')[0], !!s.png])).toEqual([[CH, HEADER, true], [CH, '下一題', false]]);
    expect(results).toEqual([true]);
  });

  it('send returned false: not committed, nothing relayed, and the channel is tried again only after 10 minutes', async () => {
    const e = engine();
    const h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    h.sendResult.value = false;
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toHaveLength(1);
    expect(e.activeSessions()).toBe(1);
    expect(e.counts).toMatchObject({ reveals: 0, autoReveals: 0 });
    expect(h.relays).toEqual([]);
    expect(h.closed).toEqual([]);

    h.sendResult.value = true;
    at(21);
    expect(await h.auto.tick(h.send)).toBe(0);
    clock.now = T0 + 20 * MIN + AUTO_REVEAL_RETRY_MS - 1;
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toHaveLength(1); // 這 10 分鐘內沒有再打 Discord
    expect(e.autoRevealDueCount()).toBe(1);
    clock.now += 1;
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent).toHaveLength(2);
    expect(e.activeSessions()).toBe(0);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
    expect(AUTO_REVEAL_RETRY_MS).toBe(10 * MIN);
  });

  it('send threw / the image failed / the engine threw: never throws, logs a fixed line with the error kind only', async () => {
    const e = engine();
    const h = ticker(e, { render: () => { throw new TypeError(`canvas broke for ${CH}`); } });
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    h.sendResult.value = new RangeError(`cannot post to ${CH}`);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(e.activeSessions()).toBe(1);
    expect(e.counts.autoReveals).toBe(0);
    // 圖畫不出來：只送文字。
    expect(h.sent[0].png).toBeUndefined();
    h.sendResult.value = true;
    clock.now += AUTO_REVEAL_RETRY_MS;
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent[1].png).toBeUndefined();
    expect(h.relays).toEqual([]);

    const broken = new DiscordAutoReveal({ engine: () => { throw new SyntaxError(`no engine for ${CH}`); }, now: () => clock.now });
    expect(await broken.tick(h.send)).toBe(0);
    // logged() 照 console 的種類排，不是照時間：比對時排序。
    expect(logged().split('\n').sort()).toEqual([
      '[sim] auto reveal record image failed, sending text (TypeError)',
      '[sim] auto reveal record image failed, sending text (TypeError)',
      '[sim] auto reveal send failed (RangeError)',
      '[sim] auto reveal tick failed (SyntaxError)',
    ]);
  });

  it('a tick that is still running makes the next one a no-op', async () => {
    const e = engine();
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    let release: (ok: boolean) => void = () => undefined;
    const gate = new Promise<boolean>((resolve) => { release = resolve; });
    let calls = 0;
    const slow: AutoRevealSend = async () => { calls += 1; return gate; };
    const h = ticker(e);
    const first = h.auto.tick(slow);
    // 第一輪卡在送出。
    await vi.waitFor(() => expect(calls).toBe(1));
    expect(await h.auto.tick(slow)).toBe(0);
    expect(await h.auto.tick(slow)).toBe(0);
    expect(calls).toBe(1);
    expect(e.activeSessions()).toBe(1);
    release(true);
    expect(await first).toBe(1);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
    // 跑完之後下一輪照常（沒有東西要公布了）。
    expect(await h.auto.tick(slow)).toBe(0);
    expect(calls).toBe(1);
  });

  it('at most 5 channels per tick, the ones due first; the rest on the next tick', async () => {
    const e = engine();
    const h = ticker(e);
    const channels = Array.from({ length: 7 }, (_, i) => `9100000000000000${String(i).padStart(2, '0')}`);
    for (let i = 0; i < channels.length; i++) {
      const id = channels[i];
      clock.now = T0 + i * 1000;
      expect(await say(e, '/模擬 忠臣 4', D(`m${i}`, id))).not.toBeNull();
    }
    at(21);
    expect(AUTO_REVEAL_MAX_PER_TICK).toBe(5);
    expect(await h.auto.tick(h.send)).toBe(5);
    expect(h.sent.map((s) => s.channelId)).toEqual(channels.slice(0, 5));
    expect(e.activeSessions()).toBe(2);
    expect(await h.auto.tick(h.send)).toBe(2);
    expect(h.sent.map((s) => s.channelId)).toEqual(channels);
    expect(e.counts).toMatchObject({ reveals: 7, autoReveals: 7 });
    expect(await h.auto.tick(h.send)).toBe(0);
  });

  it('one question per channel per tick', async () => {
    const e = engine();
    const h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A'));
    await say(e, '/模擬 派西 2', D('B'));
    at(20);
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(e.activeSessions()).toBe(1);
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(e.activeSessions()).toBe(0);
    expect(h.sent.map((s) => s.text.split('\n')[1].slice(0, 8))).toEqual(['【W0000-4', '【W0000-2']);
  });

  it('never a 1:1 LINE chat, a LINE group, a private-reply Discord channel, or a channel that is no longer public', async () => {
    const e = engine();
    let isPublic = false;
    const h = ticker(e, { isPublic: () => isPublic });
    await say(e, '/模擬 忠臣 4', DM);
    await say(e, '/模擬 忠臣 4', G('A'));
    await say(e, '/模擬 忠臣 4', D_PRIVATE);
    await say(e, '/模擬 忠臣 4', D('A')); // 開題時回覆是公開的，後來設定改了
    at(600);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toEqual([]);
    expect(e.activeSessions()).toBe(4);
    isPublic = true;
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent.map((s) => s.channelId)).toEqual([CH]);
    expect(e.activeSessions()).toBe(3);
    expect(await h.auto.tick(h.send)).toBe(0);
  });

  it('configured channels are looked at even when nobody typed a command since the restart', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    await a.persist.flush();
    a.persist.stop();
    const b = boot(repo);
    await b.persist.restore();
    at(20);
    const unknown = ticker(b.engine);
    expect(await unknown.auto.tick(unknown.send)).toBe(0);
    // 設定裡列出的頻道（回覆公開的頻道、同步頻道、每日題的頻道）：重啟後不用等有人打指令。
    const configured = ticker(b.engine, { channels: () => [CH] });
    expect(await configured.auto.tick(configured.send)).toBe(1);
    expect(configured.sent[0].channelId).toBe(CH);
    expect(b.engine.activeSessions()).toBe(0);
    for (const s of servers.splice(0)) s.persist.stop();
  });

  it('mirror pair: a question opened on LINE is posted in the sync channel and relayed back', async () => {
    mirrorEnv();
    const e = engine();
    const h = ticker(e, { channels: () => [MIRROR_DC] });
    await say(e, '/模擬 忠臣 4', G('A', MIRROR_GROUP));
    at(1);
    await say(e, '/派 469', G('B', MIRROR_GROUP));
    at(21);
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent[0].channelId).toBe(MIRROR_DC);
    expect(h.sent[0].text.split('\n')[0]).toBe(HEADER);
    expect(h.relays).toEqual([{ origin: 'discord', chatId: MIRROR_DC, text: h.sent[0].text, png: PNG }]);
    expect(h.order).toEqual(['send', 'relay', 'afterClose']);
    expect(e.activeSessions()).toBe(0);
    expect(e.autoRevealDue({ platform: 'line', chatId: MIRROR_GROUP })).toBe(false);
  });
});

// ─── 狀態頁、網站每日一題 ─────────────────────────────────────────────────

describe('status page and the daily quiz deadline', () => {
  it('status: autoReveal { minutes, due, gaveUp } and counts.autoReveals, numbers only', async () => {
    const loader = new SimBankLoader(() => BANK);
    const e = engine({ bank: () => loader.get() });
    __setSimForTests({ loader, engine: e });
    try {
      await say(e, '/模擬 忠臣 4', G('A'));
      // 1 對 1、只有本人看得到回覆的頻道開的題目不會自動公布：不算在 due 裡。
      await say(e, '/模擬 忠臣 4', DM);
      await say(e, '/模擬 忠臣 4', D_PRIVATE);
      expect(simulationStatus().autoReveal).toEqual({ minutes: 20, due: 0, gaveUp: 0 });
      expect(simulationStatus().counts.autoReveals).toBe(0);
      at(20);
      expect(simulationStatus().autoReveal).toEqual({ minutes: 20, due: 1, gaveUp: 0 });
      // 看狀態頁不會公布任何一題。
      expect(e.activeSessions()).toBe(3);
      (await e.autoRevealFor(LINE_ROOM))?.commit();
      const st = simulationStatus();
      expect(st.autoReveal).toEqual({ minutes: 20, due: 0, gaveUp: 0 });
      expect(st.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
      const walk = (v: unknown, path: string): void => {
        if (v && typeof v === 'object') {
          for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
          return;
        }
        expect(['number', 'boolean'], path).toContain(typeof v);
      };
      walk(st, '');
      for (const secret of SECRETS) expect(JSON.stringify(st)).not.toContain(secret);
    } finally {
      __setSimForTests({ loader: null, engine: null });
    }
  });

  it('quizSessions closesAt: start + 20 min and it does NOT move when someone answers (public); the idle limit when that is sooner; null when both are off', async () => {
    /** 台北 2026-11-30 11:30（湖中題的時段；跟 DailyQuizOnSite.test.ts 同一個）。 */
    const AT_1130 = Date.parse('2026-11-30T03:30:00Z');
    const CFG: DailyQuizConfig = { enabled: true, times: [420, 660, 900, 1140], discordChannelIds: new Set(), knights: ['knight-ed-01'] };
    const open = async (e: SimEngine): Promise<void> => {
      const r = await openQuiz(e, 'line', LINE_GROUP, CFG);
      expect(r).not.toBeNull();
      r?.commit();
    };
    const closesAt = async (e: SimEngine): Promise<number | null | undefined> => (await e.dailyQuizBoard(CFG)).open[0]?.closesAt;

    clock.now = AT_1130;
    const e = engine();
    await open(e);
    expect(await closesAt(e)).toBe(AT_1130 + AUTO);
    clock.now = AT_1130 + 5 * MIN;
    const before = JSON.stringify((await e.dailyQuizBoard(CFG)).open);
    expect(await say(e, '/湖 3 他第一局怪怪的', G('A'))).toContain('收到');
    // 2026-12-10 審查修正：GET /api/daily-quiz 是公開的。有人作答之後真正的期限往後延了（下面），但公開的那份資料
    // 一個字都不變——截止時間跟著動就等於告訴外面「剛剛有人作答」（公布前不給任何人的作答、人數）。
    expect(await closesAt(e)).toBe(AT_1130 + AUTO);
    expect(JSON.stringify((await e.dailyQuizBoard(CFG)).open)).toBe(before);
    clock.now = AT_1130 + AUTO;
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);
    expect(await e.autoRevealFor(LINE_ROOM)).toBeNull();
    // 到期（最後一次作答 + 20 分鐘）→ 自動公布 → 從「開著的」移到「公布了的」。
    clock.now = AT_1130 + 5 * MIN + AUTO;
    (await e.autoRevealFor(LINE_ROOM))?.commit();
    const board = await e.dailyQuizBoard(CFG);
    expect(board.open).toEqual([]);
    expect(board.revealed).toHaveLength(1);

    clock.now = AT_1130;
    const idle = engine({ ttlMs: 10 * MIN });
    await open(idle);
    expect(await closesAt(idle)).toBe(AT_1130 + 10 * MIN);
    const long = engine({ ttlMs: 2 * 3_600_000 });
    await open(long);
    expect(await closesAt(long)).toBe(AT_1130 + AUTO);
    // 兩個方向都取早的：自動公布設得比閒置期限久（60 分鐘 vs 10 分鐘）→ 閒置期限。
    const slow = engine({ ttlMs: 10 * MIN, autoRevealMs: 60 * MIN });
    await open(slow);
    expect(await closesAt(slow)).toBe(AT_1130 + 10 * MIN);
    const off = engine({ autoRevealMs: 0 });
    await open(off);
    expect(await closesAt(off)).toBeNull();
  });
});

// ─── 2026-12-10 審查修正：哪些題目、對不到對局的題目、存檔、重啟後的頻道、圖附不上去、每日題不重複 ───────

/** 台北 2026-11-30 11:30（每日題湖中題的時段；跟 DailyQuizOnSite.test.ts 同一個）。 */
const QUIZ_AT = Date.parse('2026-11-30T03:30:00Z');
const QUIZ_CFG: DailyQuizConfig = { enabled: true, times: [420, 660, 900, 1140], discordChannelIds: new Set([CH]), knights: ['knight-ed-01'] };

/**
 * 每日題直接開（不經 DailyQuiz）：2026-12-14 起伺服器只在 Discord 出每日題，但之前在 LINE 開的（存檔讀回來的）照樣要能自動公布、
 * 網站照樣列，所以 LINE 的用 SimEngine.startQuiz 開。
 */
async function openQuiz(e: SimEngine, platform: 'line' | 'discord', chatId: string, cfg: DailyQuizConfig = QUIZ_CFG): Promise<SimReply | null> {
  const slot = currentQuizSlot(clock.now, cfg)!;
  return e.startQuiz({ platform, chatId }, slot.spec, { key: slot.key, label: slot.label, ...(slot.fallback ? { fallback: slot.fallback } : {}) }, cfg.idleMs);
}

/** 把一題弄成「重啟後讀回來、那一局已經不在題庫裡」（game = -1、題庫沒有的代號）。 */
function makeLost(e: SimEngine, exerciseId: string): void {
  const map = (storeOf(e) as unknown as { sessions: Map<string, SimSession> }).sessions;
  for (const s of map.values()) {
    if (s.exerciseId === exerciseId) {
      s.game = -1;
      s.gameId = 'GONE0';
    }
  }
}

const fileSessions = (repo: FakeRepo): Record<string, unknown>[] => (JSON.parse(repo.text ?? 'null') as { sessions: Record<string, unknown>[] }).sessions;

describe('only questions opened where everyone sees the replies (SimSession.shared)', () => {
  afterEach(() => {
    for (const s of servers.splice(0)) s.persist.stop();
  });

  it('the flag is set at the start in a shared chat and by the daily quiz, saved, and read back; only true counts', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', G('A'));
    await say(a.engine, '/模擬 忠臣 4', DM);
    await say(a.engine, '/模擬 忠臣 4', D_PRIVATE);
    clock.now = QUIZ_AT;
    const quiz = await new DailyQuiz(() => a.engine, () => QUIZ_CFG, () => clock.now).startFor(CH);
    quiz?.commit();
    expect(sessionsOf(a.engine).map((s) => [s.chatKey === chatKeyFor(LINE_ROOM), !!s.quiz, s.shared])).toEqual([
      [true, false, true], [false, false, undefined], [false, false, undefined], [false, true, true],
    ]);
    await a.persist.flush();
    expect(fileSessions(repo).map((s) => s.shared)).toEqual([true, undefined, undefined, true]);
    // 存檔裡只有雜湊過的聊天室，沒有原本的 id。
    for (const secret of [LINE_GROUP, CH, CH_PRIVATE, DM_USER]) expect(repo.text ?? '').not.toContain(secret);
    a.persist.stop();
    const b = boot(repo);
    await b.persist.restore();
    // 讀回來的順序 = 最久沒動的在前（每日題的時鐘比較早）。
    expect(sessionsOf(b.engine).map((s) => [!!s.quiz, s.shared])).toEqual([[true, true], [false, true], [false, undefined], [false, undefined]]);

    const good = { key: 'line:a:b', chatKey: 'line:a', exerciseId: 'X0000-4', gameId: 'X0000', seat: 4, role: 'loyal', decision: 3, cursor: 3, answers: [], phase: 'answering', startedAt: 1, lastActiveAt: 2, version: 2 };
    expect(parseStoredSession({ ...good, shared: true })?.shared).toBe(true);
    for (const bad of [false, 'true', 1, null, {}, [true]]) {
      const parsed = parseStoredSession({ ...good, shared: bad });
      expect(parsed, String(bad)).toMatchObject({ exerciseId: 'X0000-4', seat: 4 });
      expect(parsed && 'shared' in parsed, String(bad)).toBe(false);
    }
  });

  it('questions saved before this version have no flag: never due, never revealed, not counted (no burst at rollout)', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    // 上線前留下來的：兩題每日題（LINE 群組一題、Discord 每日題頻道一題）、群組裡 3 題、公開頻道 2 題
    // （全部沒有 shared、沒有 answeredAt）。每日題要先開：聊天室裡還有開著的題目時不會出每日題。
    clock.now = QUIZ_AT;
    const daily = new DailyQuiz(() => a.engine, () => QUIZ_CFG, () => clock.now);
    // 2026-12-10 審查修正：以前這裡用的群組不在每日題名單上，startFor 回 null、`?.commit()` 什麼都沒做，
    // 這個測試其實沒有舊的每日題。現在沒開成就直接失敗。
    for (const [platform, chatId] of [['line', LINE_GROUP], ['discord', CH]] as const) {
      const quiz = platform === 'line' ? await openQuiz(a.engine, 'line', LINE_GROUP) : await daily.startFor(chatId);
      expect(quiz, `daily quiz in ${platform}`).not.toBeNull();
      quiz?.commit();
    }
    expect(sessionsOf(a.engine).map((s) => [!!s.quiz, s.shared])).toEqual([[true, true], [true, true]]);
    for (const u of ['A', 'B', 'C']) expect(await say(a.engine, '/模擬 忠臣 4', G(u))).not.toBeNull();
    for (const u of ['A', 'B']) expect(await say(a.engine, '/模擬 忠臣 4', D(u))).not.toBeNull();
    expect(a.engine.activeSessions()).toBe(7);
    await a.persist.flush();
    const file = JSON.parse(repo.text ?? 'null') as { sessions: Record<string, unknown>[] };
    // 存檔裡真的有那兩題每日題和 5 題一般題，而且這個版本存的都有記號（下面拿掉，變成上線前的樣子）。
    expect(file.sessions).toHaveLength(7);
    expect(file.sessions.filter((s) => typeof s.quiz === 'string')).toHaveLength(2);
    expect(file.sessions.every((s) => s.shared === true)).toBe(true);
    for (const s of file.sessions) {
      delete s.shared;
      delete s.answeredAt;
    }
    repo.text = `${JSON.stringify(file)}\n`;
    repo.sha += 1;
    a.persist.stop();

    clock.now = QUIZ_AT + 21 * 24 * 60 * MIN; // 三個星期後才上線
    const b = boot(repo);
    await b.persist.restore();
    expect(b.engine.activeSessions()).toBe(7);
    expect(sessionsOf(b.engine).filter((s) => !!s.quiz)).toHaveLength(2);
    expect(sessionsOf(b.engine).some((s) => 'shared' in s || 'answeredAt' in s)).toBe(false);
    expect(b.persist.autoRevealReady()).toBe(true);
    expect(b.engine.autoRevealDueCount()).toBe(0);
    expect(b.engine.autoRevealDue(LINE_ROOM)).toBe(false);
    expect(await b.engine.autoRevealFor(LINE_ROOM)).toBeNull();
    expect(await b.engine.autoRevealFor(LINE_ROOM, { quizOnly: true })).toBeNull();
    expect(await b.engine.autoRevealFor({ platform: 'discord', chatId: CH })).toBeNull();
    expect(b.engine.autoRevealDiscordTargets([CH])).toEqual([]);
    // 每日題的頻道、設定裡的頻道、用戶端手上的頻道都給：舊的每日題還是不公布（有 quiz 不等於會自動公布，要有 shared）。
    const h = ticker(b.engine, { channels: () => [CH], quizChannels: () => [CH] });
    for (let i = 0; i < 3; i++) {
      clock.now += MIN;
      expect(await h.auto.tick(h.send, { candidates: () => [CH] })).toBe(0);
    }
    expect(h.sent).toEqual([]);
    expect(b.engine.activeSessions()).toBe(7);
    expect(b.engine.counts).toMatchObject({ reveals: 0, autoReveals: 0 });
    // 網站上：兩題舊的每日題都沒有自動公布的截止時間。
    expect((await b.engine.dailyQuizBoard(QUIZ_CFG)).open.map((q) => q.closesAt).filter((c) => c !== null)).toEqual([]);

    // 上線之後新開的題目照常：20 分鐘沒人答就公布，舊的還是不動。
    await say(b.engine, '/模擬 派西 2', D('N'));
    clock.now += 20 * MIN;
    expect(b.engine.autoRevealDueCount()).toBe(1);
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent[0].text.split('\n')[1]).toMatch(/^【W\d{4}-2 公布】/u);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(b.engine.activeSessions()).toBe(7);
    // 舊的每日題沒有記號：網站上也沒有自動公布的截止時間。
    clock.now = QUIZ_AT;
    const site = engine();
    (await openQuiz(site, 'line', LINE_GROUP, QUIZ_CFG))?.commit();
    expect((await site.dailyQuizBoard(QUIZ_CFG)).open.map((q) => q.closesAt)).toEqual([QUIZ_AT + AUTO]);
    for (const s of (storeOf(site) as unknown as { sessions: Map<string, SimSession> }).sessions.values()) delete s.shared;
    expect((await site.dailyQuizBoard(QUIZ_CFG)).open.map((q) => q.closesAt)).toEqual([null]);
  });

  it('a daily-quiz channel whose replies are private: a player\'s own question there is never posted; the quiz itself is', async () => {
    const PUBLIC = '900000000000000001';
    const QUIZ_ONLY = '900000000000000009';
    process.env.SIM_DISCORD_PUBLIC_CHANNEL_IDS = PUBLIC;
    process.env.SIM_DAILY_QUIZ_DISCORD_CHANNEL_IDS = QUIZ_ONLY;
    clock.now = QUIZ_AT;
    const e = engine();
    __setSimForTests({ engine: e, dailyQuiz: null });
    try {
      // 預設的 channels()／isPublic／quizChannels（讀上面的環境變數）。
      const relays: SimRelayInput[] = [];
      const sent: { channelId: string; text: string }[] = [];
      const auto = new DiscordAutoReveal({
        engine: () => e,
        now: () => clock.now,
        render: () => PNG,
        relay: async (input) => { relays.push(input); return false; },
        afterClose: async () => false,
      });
      const send: AutoRevealSend = async (channelId, text) => { sent.push({ channelId, text }); return true; };
      // 那個頻道的 /模擬 只有本人看得到（discordCommand.ts 給的 shared = false）。
      const mine: SimRequest = { platform: 'discord', chatId: QUIZ_ONLY, userId: 'u-auto-solo' };
      await say(e, '/模擬 忠臣 4', mine);
      await say(e, '/派 469', mine);
      clock.now += 21 * MIN;
      expect(await auto.tick(send, { candidates: () => [QUIZ_ONLY] })).toBe(0);
      expect(sent).toEqual([]);
      expect(e.activeSessions()).toBe(1);
      expect(e.autoRevealDueCount()).toBe(0);

      // 每日題本身是直接貼在頻道裡的：到期照樣公布；玩家自己那一題不動、他的答案不在裡面。
      // （頻道裡有開著的題目時每日題不出，所以先結束、出了每日題之後他再開一題。）
      await say(e, '/結束', mine);
      const cfg: DailyQuizConfig = { ...QUIZ_CFG, discordChannelIds: new Set([QUIZ_ONLY]) };
      (await new DailyQuiz(() => e, () => cfg, () => clock.now).startFor(QUIZ_ONLY))?.commit();
      await say(e, '/模擬 忠臣 4', mine);
      await say(e, '/派 469', mine);
      expect(e.activeSessions()).toBe(2);
      clock.now += 20 * MIN;
      expect(await auto.tick(send)).toBe(1);
      expect(sent.map((s) => [s.channelId, s.text.split('\n')[0]])).toEqual([[QUIZ_ONLY, HEADER]]);
      expect(sent[0].text).not.toContain('作答（');
      expect(sessionsOf(e).map((s) => [!!s.quiz, s.shared])).toEqual([[false, undefined]]);
      expect(await auto.tick(send)).toBe(0);

      // 回覆不公開、也不是每日題頻道的地方：就算題目有 shared（開題之後設定改了）也不貼。
      const ELSEWHERE = '900000000000000055';
      await say(e, '/模擬 忠臣 4', D('X', ELSEWHERE));
      clock.now += 20 * MIN;
      expect(e.autoRevealDueCount()).toBe(1);
      expect(await auto.tick(send, { candidates: () => [ELSEWHERE] })).toBe(0);
      // 回覆不公開的每日題頻道裡，不是每日題的題目（開題時還公開）也不貼。
      await say(e, '/模擬 忠臣 4', { ...mine, userId: 'u-auto-then', shared: true });
      clock.now += 20 * MIN;
      expect(await auto.tick(send, { candidates: () => [ELSEWHERE, QUIZ_ONLY] })).toBe(0);
      expect(sent).toHaveLength(1);
    } finally {
      __setSimForTests({ engine: null, dailyQuiz: null });
    }
  });
});

describe('a question that cannot be matched to its game does not block the others', () => {
  it('LINE: the next due question is revealed; the lost one is skipped (still open, its owner is still told)', async () => {
    const e = engine();
    await say(e, '/模擬 忠臣 4', G('A'));
    at(1);
    await say(e, '/模擬 派西 2', G('B'));
    makeLost(e, 'W0000-4');
    at(60);
    expect(e.autoRevealDueCount()).toBe(2);
    const reply = await e.autoRevealFor(LINE_ROOM);
    expect(reply?.text.split('\n')[0]).toBe(HEADER);
    expect(reply?.text.split('\n')[1]).toMatch(/^【W\d{4}-2 公布】/u);
    reply?.commit();
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
    // 對不到的那一題：不再算到期（一般訊息不用再排隊、狀態頁回到 0），但還開著。
    expect(e.activeSessions()).toBe(1);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);
    expect(e.autoRevealDueCount()).toBe(0);
    expect(await e.autoRevealFor(LINE_ROOM)).toBeNull();
    // 本人打指令：照舊講明沒能接回來。
    expect(await say(e, '/派 469', G('A'))).toContain('沒能接回來');
    expect(e.activeSessions()).toBe(0);
    // 他再開一題（同一個 key）：不算跳過，到期照樣公布。
    await say(e, '/模擬 忠臣 4', G('A'));
    at(80);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(true);
    expect((await e.autoRevealFor(LINE_ROOM))?.text.split('\n')[0]).toBe(HEADER);
  });

  it('only the lost question in the chat: nothing to send, and it stops being due after one look', async () => {
    const e = engine();
    await say(e, '/模擬 忠臣 4', G('A'));
    makeLost(e, 'W0000-4');
    at(60);
    expect(e.autoRevealDue(LINE_ROOM)).toBe(true);
    expect(await e.autoRevealFor(LINE_ROOM)).toBeNull();
    expect(e.autoRevealDue(LINE_ROOM)).toBe(false);
    expect(e.activeSessions()).toBe(1);
    // 題庫還沒好不算對不到：不會被記成跳過。
    let ready = false;
    const later = engine({ bank: async () => (ready ? BANK : null) });
    ready = true;
    await say(later, '/模擬 忠臣 4', G('A'));
    ready = false;
    at(120);
    expect(await later.autoRevealFor(LINE_ROOM)).toBeNull();
    expect(later.autoRevealDue(LINE_ROOM)).toBe(true);
  });

  it('Discord: such channels leave the target list and do not use up the 5 slots of a tick', async () => {
    const e = engine();
    const h = ticker(e);
    const stuck = Array.from({ length: 6 }, (_, i) => `9100000000000000${String(i).padStart(2, '0')}`);
    for (let i = 0; i < stuck.length; i++) {
      clock.now = T0 + i * 1000;
      await say(e, '/模擬 忠臣 4', D(`s${i}`, stuck[i]));
    }
    makeLost(e, 'W0000-4');
    at(1);
    await say(e, '/模擬 派西 2', D('ok'));
    // 第一個頻道裡還有一題對得到的（比較晚到期）。
    await say(e, '/模擬 派西 2', D('ok2', stuck[0]));
    at(30);
    expect(e.autoRevealDiscordTargets()).toEqual([...stuck, CH]);
    // 第一輪：最早的 5 個頻道（都卡著對不到的題目）——第一個頻道跳過那一題、公布後面那一題；其他 4 個沒有東西可以貼。
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent.map((s) => s.channelId)).toEqual([stuck[0]]);
    // 第二輪：那些頻道不再佔名額，後面的頻道輪得到。
    expect(e.autoRevealDiscordTargets()).toEqual([stuck[5], CH]);
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent.map((s) => s.channelId)).toEqual([stuck[0], CH]);
    expect(e.autoRevealDiscordTargets()).toEqual([]);
    expect(e.autoRevealDueCount()).toBe(0);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toHaveLength(2);
    expect(e.activeSessions()).toBe(6);
  });
});

describe('durability: saved right after the reveal, nothing sent once the server is stopping, catch-up must have succeeded', () => {
  afterEach(() => {
    for (const s of servers.splice(0)) s.persist.stop();
  });

  it('the commit is written at once (not after the usual debounce); a restart does not reveal it again', async () => {
    const repo = seeded();
    const a = boot(repo); // debounce 1 小時：平常的排程這個測試裡不會寫
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    await a.persist.flush();
    expect(fileSessions(repo)).toHaveLength(1);
    at(30);
    const h = ticker(a.engine);
    expect(await h.auto.tick(h.send)).toBe(1);
    await vi.waitFor(() => expect(fileSessions(repo)).toEqual([]));
    const b = boot(repo);
    await b.persist.restore();
    expect(b.engine.activeSessions()).toBe(0);
    const hb = ticker(b.engine, { channels: () => [CH] });
    at(40);
    expect(await hb.auto.tick(hb.send, { candidates: () => [CH] })).toBe(0);
    expect(hb.sent).toEqual([]);
  });

  it('the server starts stopping while the reveal is being computed: not sent, the question stays open for the new instance', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    at(30);
    // SIGTERM 在算回覆／畫圖的時候到（flushSimulation：stop() 然後 flush()）。
    const h = ticker(a.engine, { render: () => { a.persist.stop(); void a.persist.flush(); return PNG; } });
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toEqual([]);
    expect(a.engine.activeSessions()).toBe(1);
    expect(a.engine.counts).toMatchObject({ reveals: 0, autoReveals: 0 });
    await a.persist.flush();
    // 新的那台照常公布一次；不用等 10 分鐘（沒有送失敗）。
    const b = boot(repo);
    await b.persist.restore();
    const hb = ticker(b.engine, { channels: () => [CH] });
    expect(await hb.auto.tick(hb.send)).toBe(1);
    expect(hb.sent).toHaveLength(1);
  });

  it('the server starts stopping while the post is on its way: the commit still reaches the file; the new instance does not post again', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    at(30);
    const h = ticker(a.engine);
    const send: AutoRevealSend = async (channelId, text, png) => {
      // 送出途中收到 SIGTERM：stop()、flush()（這一份裡題目還開著）。
      a.persist.stop();
      await a.persist.flush();
      expect(fileSessions(repo)).toHaveLength(1);
      return h.send(channelId, text, png);
    };
    expect(await h.auto.tick(send)).toBe(1);
    expect(a.engine.activeSessions()).toBe(0);
    // 已經在關機：公布貼出去了，但不接著貼每日題（新開的題目來不及存檔，新的那台會再貼一次）。
    expect(h.order).toEqual(['send']);
    expect(h.closed).toEqual([]);
    await vi.waitFor(() => expect(fileSessions(repo)).toEqual([]));
    const b = boot(repo);
    await b.persist.restore();
    expect(b.engine.activeSessions()).toBe(0);
    const hb = ticker(b.engine, { channels: () => [CH] });
    at(40);
    expect(await hb.auto.tick(hb.send)).toBe(0);
    expect(h.sent.length + hb.sent.length).toBe(1);
  });

  it('SIGTERM while the post is on its way (flushSimulation): shutdown waits for the commit, so the last save has the question closed', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    at(30);
    __setSimForTests({ engine: a.engine, persistence: a.persist });
    try {
      const h = ticker(a.engine);
      let land: () => void = () => undefined;
      const landed = new Promise<void>((resolve) => { land = resolve; });
      let started: () => void = () => undefined;
      const sending = new Promise<void>((resolve) => { started = resolve; });
      const send: AutoRevealSend = async (channelId, text, png) => {
        started();
        await landed;
        return h.send(channelId, text, png);
      };
      const ticking = h.auto.tick(send);
      await sending;
      // 送出途中收到 SIGTERM：先存一次（這一份裡題目還開著），然後等這一則送完、commit。
      let exited = false;
      const shutdown = flushSimulation().then(() => { exited = true; });
      await vi.waitFor(() => expect(fileSessions(repo)).toHaveLength(1));
      await new Promise<void>((resolve) => { setTimeout(resolve, 30); });
      expect(exited).toBe(false);
      land();
      await shutdown;
      // 關機的存檔做完的時候（這之後程序就結束了），檔案裡那一題已經結束：不用再等。
      expect(fileSessions(repo)).toEqual([]);
      expect(await ticking).toBe(1);
      const b = boot(repo);
      await b.persist.restore();
      expect(b.engine.activeSessions()).toBe(0);
      const hb = ticker(b.engine, { channels: () => [CH] });
      at(40);
      expect(await hb.auto.tick(hb.send)).toBe(0);
      expect(h.sent.length + hb.sent.length).toBe(1);
    } finally {
      __setSimForTests({ engine: null, persistence: null });
    }
  });

  it('SIGTERM while a post is stuck: shutdown does not wait past its limit, and what was open is already in the file', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    at(30);
    __setSimForTests({ engine: a.engine, persistence: a.persist });
    try {
      const h = ticker(a.engine);
      let started: () => void = () => undefined;
      const sending = new Promise<void>((resolve) => { started = resolve; });
      void h.auto.tick(() => { started(); return new Promise<boolean>(() => undefined); });
      await sending;
      const began = Date.now();
      await flushSimulation(50);
      expect(Date.now() - began).toBeLessThan(2_000);
      expect(fileSessions(repo)).toHaveLength(1);
    } finally {
      __setSimForTests({ engine: null, persistence: null });
    }
  });

  it('SimEngine.idle: resolves once the chats that are busy right now are done; at once when nothing is running', async () => {
    const e = engine();
    await e.idle();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const order: string[] = [];
    const first = e.withLock(D('A'), async () => { await held; order.push('first'); });
    const second = e.withLock(D('B'), async () => { order.push('second'); });
    const other = e.withLock(G('A'), async () => { order.push('other'); throw new Error('boom'); }).catch(() => undefined);
    const idle = e.idle().then(() => { order.push('idle'); });
    await other;
    await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
    expect(order).toEqual(['other']);
    release();
    await idle;
    await Promise.all([first, second]);
    expect(order).toEqual(['other', 'first', 'second', 'idle']);
  });

  it('LINE: the same — written at once', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', G('A'));
    await a.persist.flush();
    at(30);
    (await a.engine.autoRevealFor(LINE_ROOM))?.commit();
    await vi.waitFor(() => expect(fileSessions(repo)).toEqual([]));
    // 沒有公布成（中間有人動過那一題）不多寫一次。
    await say(a.engine, '/模擬 忠臣 4', G('A'));
    await a.persist.flush();
    at(60);
    const stale = await a.engine.autoRevealFor(LINE_ROOM);
    await say(a.engine, '/派 469', G('B'));
    const writes = a.persist.status().writes;
    stale?.commit();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(a.persist.status().writes).toBe(writes);
    expect(a.persist.status().pending).toBe(true);
  });

  it('a saving error after the reveal never throws', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    at(30);
    repo.save = async (): Promise<never> => { throw new Error(`cannot write for ${CH}`); };
    const h = ticker(a.engine);
    expect(await h.auto.tick(h.send)).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(a.engine.activeSessions()).toBe(0);
    expect(a.persist.status()).toMatchObject({ pending: true, writeFailures: 1 });
  });

  it('the one save right after the reveal failed: it is tried again on the usual schedule, and the file ends up without the question', async () => {
    const repo = seeded();
    const a = boot(repo, { debounceMs: 20 });
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    await a.persist.flush();
    expect(fileSessions(repo)).toHaveLength(1);
    at(30);
    const save = repo.save.bind(repo);
    let saves = 0;
    repo.save = async (text, version) => {
      saves += 1;
      if (saves === 1) throw new Error(`timeout writing for ${CH}`);
      return save(text, version);
    };
    const h = ticker(a.engine);
    expect(await h.auto.tick(h.send)).toBe(1);
    await vi.waitFor(() => expect(a.persist.status().writeFailures).toBe(1));
    expect(fileSessions(repo)).toHaveLength(1);
    // 沒有人再打任何指令：照平常的排程自己再寫一次。
    await vi.waitFor(() => expect(fileSessions(repo)).toEqual([]), { timeout: 2_000 });
    expect(saves).toBe(2);
    expect(a.persist.status()).toMatchObject({ pending: false, writeFailures: 1 });
    // 重啟之後不會再公布一次。
    const b = boot(repo);
    await b.persist.restore();
    expect(b.engine.activeSessions()).toBe(0);
  });

  it('stopped: writeNow still tries once, and leaves no retry behind when that fails', async () => {
    const repo = seeded();
    const a = boot(repo, { debounceMs: 20 });
    await a.persist.restore();
    let saves = 0;
    repo.save = async (): Promise<never> => { saves += 1; throw new Error('timeout'); };
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    a.persist.stop();
    await a.persist.writeNow();
    expect(saves).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(saves).toBe(1);
    expect(a.persist.status()).toMatchObject({ pending: true, writeFailures: 1 });
  });

  it('autoRevealReady: the read after the handover must have succeeded; failures keep it off and it asks again at most once a minute', async () => {
    const repo = seeded();
    const s = boot(repo, { handoverMs: 180_000, catchUpDelaysMs: [300_000] });
    await s.persist.restore();
    // 交接期裡的讀（有人打指令時）不算：舊的那台可能還活著。
    clock.now += 60_000;
    await s.persist.catchUp();
    clock.now = T0 + 360_000;
    repo.failLoads = true;
    const before = repo.loads;
    expect(s.persist.autoRevealReady()).toBe(false);
    expect(s.persist.autoRevealReady()).toBe(false);
    await s.persist.catchUp();
    expect(s.persist.autoRevealReady()).toBe(false);
    // 這一分鐘只自己排了一次讀（上面那次 catchUp 是測試自己叫的）。
    expect(repo.loads - before).toBe(2);
    clock.now += 59_999;
    expect(s.persist.autoRevealReady()).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(repo.loads - before).toBe(2);
    clock.now += 1;
    repo.failLoads = false;
    expect(s.persist.autoRevealReady()).toBe(false); // 排了一次讀，還沒讀完
    await vi.waitFor(() => expect(s.persist.autoRevealReady()).toBe(true));
    expect(repo.loads - before).toBe(3);
    s.persist.stop();
    expect(s.persist.autoRevealReady()).toBe(false);
  });

  it('the old instance revealed it after the new one booted, and the catch-up read failed: the new one waits, then finds it closed', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    await a.persist.flush();
    at(19, 30_000);
    const b = boot(repo, { handoverMs: 180_000, catchUpDelaysMs: [300_000] });
    await b.persist.restore();
    expect(b.engine.activeSessions()).toBe(1);
    // 舊的那台還活著，30 秒後公布掉、存檔。
    at(20);
    const ha = ticker(a.engine);
    expect(await ha.auto.tick(ha.send)).toBe(1);
    await vi.waitFor(() => expect(fileSessions(repo)).toEqual([]));
    a.persist.stop();
    // 新的那台：交接期沒有人打指令；5 分鐘那一次回頭讀失敗了。
    repo.failLoads = true;
    clock.now = T0 + 19 * MIN + 30_000 + 360_000;
    const hb = ticker(b.engine, { channels: () => [CH] });
    expect(b.engine.activeSessions()).toBe(1);
    expect(await hb.auto.tick(hb.send)).toBe(0);
    clock.now += MIN;
    expect(await hb.auto.tick(hb.send)).toBe(0);
    expect(hb.sent).toEqual([]);
    // 讀得到了：那一題已經公布過，併進來之後不再公布。
    repo.failLoads = false;
    clock.now += MIN;
    expect(await hb.auto.tick(hb.send)).toBe(0);
    await vi.waitFor(() => expect(b.persist.autoRevealReady()).toBe(true));
    expect(b.engine.activeSessions()).toBe(0);
    clock.now += MIN;
    expect(await hb.auto.tick(hb.send)).toBe(0);
    expect(ha.sent.length + hb.sent.length).toBe(1);
  });
});

describe('after a restart: which channel a restored question belongs to', () => {
  afterEach(() => {
    for (const s of servers.splice(0)) s.persist.stop();
  });

  it('channel ids from the Discord client are hashed and matched; still only public channels; read only when something is due', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    await a.persist.flush();
    a.persist.stop();
    expect(repo.text ?? '').not.toContain(CH);
    const b = boot(repo);
    await b.persist.restore();
    let asked = 0;
    const cache = (): string[] => { asked += 1; return ['900000000000000002', CH, '900000000000000003']; };
    let isPublic = true;
    const h = ticker(b.engine, { isPublic: () => isPublic });
    at(19);
    expect(await h.auto.tick(h.send, { candidates: cache })).toBe(0);
    expect(asked).toBe(0); // 還沒有到期的題目：不去讀頻道清單
    at(20);
    expect(await h.auto.tick(h.send)).toBe(0); // 沒有頻道清單：不知道要貼到哪裡
    isPublic = false;
    expect(await h.auto.tick(h.send, { candidates: cache })).toBe(0);
    expect(h.sent).toEqual([]);
    isPublic = true;
    expect(await h.auto.tick(h.send, { candidates: cache })).toBe(1);
    expect(h.sent.map((s) => s.channelId)).toEqual([CH]);
    expect(b.engine.activeSessions()).toBe(0);
    expect(asked).toBe(2);
  });

  it('at most 2000 ids a tick; a throwing list is a fixed log line; DMs, voice-only and read-only channels are left out', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    await a.persist.flush();
    a.persist.stop();
    const b = boot(repo);
    await b.persist.restore();
    at(20);
    const h = ticker(b.engine);
    let pulled = 0;
    function* many(): Generator<string> {
      for (let i = 0; i < 5000; i++) {
        pulled += 1;
        yield i === 2100 ? CH : `8${String(i).padStart(17, '0')}`;
      }
    }
    expect(AUTO_REVEAL_MAX_CANDIDATES).toBe(2000);
    expect(await h.auto.tick(h.send, { candidates: many })).toBe(0);
    expect(pulled).toBeLessThanOrEqual(2001);
    expect(await h.auto.tick(h.send, { candidates: () => { throw new RangeError(`cache broke for ${CH}`); } })).toBe(0);
    expect(logged()).toBe('[sim] auto reveal channel list failed (RangeError)');
    expect(b.engine.activeSessions()).toBe(1);

    const ch = (id: string, dm: boolean, text: boolean, sendable: boolean): { id: string; isDMBased(): boolean; isTextBased(): boolean; isSendable(): boolean } => ({
      id, isDMBased: () => dm, isTextBased: () => text, isSendable: () => sendable,
    });
    const list = [ch('1', false, true, true), ch('2', true, true, true), ch('3', false, false, false), ch('4', false, true, false), ch('5', false, true, true),
      { id: '6', isDMBased: (): boolean => { throw new Error('partial'); }, isTextBased: () => true, isSendable: () => true }];
    expect(discordChannelCandidates(list)).toEqual(['1', '5']);
    expect(discordChannelCandidates(list, 1)).toEqual(['1']);
  });
});

describe('the record picture cannot be attached', () => {
  it('postWithPngFallback: with the picture first, then text only; reports what went out', async () => {
    const calls: boolean[] = [];
    expect(await postWithPngFallback(true, async (withPng) => { calls.push(withPng); })).toBe(true);
    expect(await postWithPngFallback(false, async (withPng) => { calls.push(withPng); })).toBe(true);
    expect(calls).toEqual([true, false]);
    calls.length = 0;
    // 確定沒貼出去（Discord 明講拒絕：4xx，像不能附檔、檔案太大）才改送只有文字的。
    const refused = Object.assign(new RangeError(`Missing Permissions in ${CH}`), { status: 403 });
    expect(await postWithPngFallback(true, async (withPng) => {
      calls.push(withPng);
      if (withPng) throw refused;
    })).toBe('text');
    expect(calls).toEqual([true, false]);
    expect(logged()).toBe('[sim] auto reveal image not sent, sending text only (RangeError)');
    // 不知道有沒有貼出去（逾時、連線斷掉、5xx、408、沒有狀態碼）：不再送一次（那一則可能已經貼出去了），丟錯。
    for (const unsure of [new RangeError('timed out'), Object.assign(new Error('aborted'), { name: 'AbortError' }), Object.assign(new Error('x'), { status: 503 }), Object.assign(new Error('x'), { status: 408 }), Object.assign(new Error('x'), { status: '403' }), 'boom', null]) {
      calls.length = 0;
      let caught: unknown = 'nothing thrown';
      try {
        await postWithPngFallback(true, async (withPng) => { calls.push(withPng); throw unsure; });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBe(unsure);
      expect(calls).toEqual([true]);
      expect(definitelyNotPosted(unsure)).toBe(false);
    }
    expect(definitelyNotPosted(refused)).toBe(true);
    expect(definitelyNotPosted(Object.assign(new Error('x'), { status: 413 }))).toBe(true);
    // 連圖被拒絕、改送的文字也送不出去：丟文字那一次的錯（呼叫端當作沒送出，10 分鐘後再試）。
    let threw = '';
    calls.length = 0;
    try {
      await postWithPngFallback(true, async (withPng) => { calls.push(withPng); if (withPng) throw refused; throw new TypeError('down'); });
    } catch (err) {
      threw = (err as Error).name;
    }
    expect(threw).toBe('TypeError');
    expect(calls).toEqual([true, false]);
    threw = '';
    try {
      await postWithPngFallback(false, async () => { throw new TypeError('down'); });
    } catch (err) {
      threw = (err as Error).name;
    }
    expect(threw).toBe('TypeError');
  });

  it('tick: text only went out → committed (not retried forever), and the LINE mirror gets no picture either', async () => {
    mirrorEnv();
    const e = engine();
    const h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A', MIRROR_DC));
    at(20);
    h.sendResult.value = 'text';
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent[0].png).toBe(PNG); // 計時器照樣把圖交出去，是送的那一邊附不上
    expect(e.activeSessions()).toBe(0);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
    expect(h.relays).toEqual([{ origin: 'discord', chatId: MIRROR_DC, text: h.sent[0].text }]);
    at(40);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toHaveLength(1);
  });
});

describe('the daily quiz is not posted twice for one slot after a restart', () => {
  const postedBy = (quiz: DailyQuiz) => async (channelId: string, post: (text: string) => Promise<boolean>, closedQuiz?: string): Promise<boolean> =>
    quiz.discordAfterClose(channelId, post, closedQuiz);

  it('Discord: the auto reveal of a restored quiz is not followed by a second quiz for the same slot; the next slot is posted', async () => {
    clock.now = QUIZ_AT;
    const e = engine();
    const before = new DailyQuiz(() => e, () => QUIZ_CFG, () => clock.now);
    (await before.startFor(CH))?.commit();
    expect(sessionsOf(e).map((s) => s.quiz)).toEqual(['2026-11-30#1']);
    // 重啟：「這個時段出過了」只在記憶體，新的 DailyQuiz 不記得。
    const quiz = new DailyQuiz(() => e, () => QUIZ_CFG, () => clock.now);
    const h = ticker(e, { afterClose: postedBy(quiz) });
    clock.now = QUIZ_AT + 20 * MIN;
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent.map((s) => s.text.split('\n')[0])).toEqual([HEADER]);
    expect(e.activeSessions()).toBe(0);
    // 每分鐘的每日題計時器也不會補一題。
    const ticked: string[] = [];
    clock.now += MIN;
    expect(await quiz.discordTick(async (_id, text) => { ticked.push(text); return true; })).toBe(0);
    expect(ticked).toEqual([]);
    expect(e.activeSessions()).toBe(0);
    // 下一個時段（15:00）照常出。
    clock.now = Date.parse('2026-11-30T07:00:00Z');
    expect(await quiz.discordTick(async (_id, text) => { ticked.push(text); return true; })).toBe(1);
    expect(sessionsOf(e).map((s) => s.quiz)).toEqual(['2026-11-30#2']);
  });

  it('Discord: an ordinary question revealed in a quiz channel is still followed by the quiz of the slot', async () => {
    clock.now = QUIZ_AT;
    const e = engine();
    const quiz = new DailyQuiz(() => e, () => QUIZ_CFG, () => clock.now);
    const h = ticker(e, { afterClose: postedBy(quiz) });
    await say(e, '/模擬 忠臣 4', D('A'));
    clock.now += 20 * MIN;
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent).toHaveLength(2);
    expect(h.sent[0].text.split('\n')[0]).toBe(HEADER);
    expect(sessionsOf(e).map((s) => s.quiz)).toEqual(['2026-11-30#1']);
  });

  it('LINE (a quiz opened there before 2026-12-14): the auto reveal closes it and nothing new opens; /公布 and /結束 give the key too', async () => {
    clock.now = QUIZ_AT;
    const e = engine();
    (await openQuiz(e, 'line', LINE_GROUP, QUIZ_CFG))?.commit();
    clock.now += 20 * MIN;
    const reply = await e.autoRevealFor(LINE_ROOM);
    expect(reply?.closesQuiz).toBe('2026-11-30#1');
    reply?.commit();
    expect(e.activeSessions()).toBe(0);

    // 人打的 /公布、/結束 關掉每日題也一樣帶著時段 key；一般題目沒有。
    for (const word of ['/公布', '/結束']) {
      clock.now = QUIZ_AT;
      const again = engine();
      (await openQuiz(again, 'line', LINE_GROUP, QUIZ_CFG))?.commit();
      const r = await again.handleText(word, G('A'));
      expect([r?.kind, r?.closesQuiz], word).toEqual([word === '/公布' ? 'reveal' : 'end', '2026-11-30#1']);
    }
    const plain = engine();
    await say(plain, '/模擬 忠臣 4', G('A'));
    expect((await plain.handleText('/公布', G('A')))?.closesQuiz).toBeUndefined();
  });
});

// ─── 2026-12-10 第二輪審查修正 ────────────────────────────────────────────

describe('second review: only where the question was shown, re-checked right before sending, bounded failures', () => {
  afterEach(() => {
    for (const s of servers.splice(0)) s.persist.stop();
  });

  it('SIM_COMMANDS_ENABLED off: the timer itself does nothing (engine not asked, channel list not read, nothing sent)', async () => {
    const e = engine();
    let asked = 0;
    let listed = 0;
    const h = ticker(e, { engine: () => { asked += 1; return e; } });
    await say(e, '/模擬 忠臣 4', D('A'));
    at(30);
    SIM_CONFIG.commandsEnabled = false;
    expect(await h.auto.tick(h.send, { candidates: () => { listed += 1; return [CH]; } })).toBe(0);
    expect([asked, listed, h.sent.length, h.relays.length, h.closed.length]).toEqual([0, 0, 0, 0, 0]);
    // 引擎這一層也一樣（不只靠計時器、用戶端）。
    expect(e.autoRevealDiscordTargets([CH])).toEqual([]);
    expect(await e.autoRevealFor({ platform: 'discord', chatId: CH })).toBeNull();
    expect(e.activeSessions()).toBe(1);
    SIM_CONFIG.commandsEnabled = true;
    expect(await h.auto.tick(h.send)).toBe(1);
  });

  it('SIM_COMMANDS_ENABLED goes off while the reveal is being computed: not sent', async () => {
    const e = engine();
    const h = ticker(e, { render: () => { SIM_CONFIG.commandsEnabled = false; return PNG; } });
    await say(e, '/模擬 忠臣 4', D('A'));
    at(30);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toEqual([]);
    expect(e.activeSessions()).toBe(1);
  });

  // ── 外部審查修正（2026-12-10）：送出途中的認領（begin）、開題那一則交出去才記另一邊、壞掉的題目不擋後面的 ──
  it('a slow send (longer than the chat-lock wait): commands that arrive meanwhile get one fixed line and change nothing; revealed once, never again', async () => {
    const e = engine({ lockWaitMs: 20 });
    const h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    let entered: () => void = () => undefined;
    const inSend = new Promise<void>((resolve) => { entered = resolve; });
    const slow: AutoRevealSend = async (channelId, text, png) => { entered(); await gate; return h.send(channelId, text, png); };
    const ticking = h.auto.tick(slow);
    await inSend;
    const version = sessionsOf(e)[0].version;
    // 玩家的 /派 排隊等超過 lockWaitMs 之後照樣跑（withLock 不會一直等）：之前會被當成作答存進去，
    // 公布跟在那個人的答案後面貼出來、題目還開著、20 分鐘後再公布一次。
    const during = await e.withLock(D('B'), async () => {
      const r = await e.handleText('/派 469', D('B'));
      r?.commit();
      return r;
    });
    expect(during?.text).toBe(REVEAL_IN_FLIGHT_TEXT);
    expect(during?.kind).toBe('revealing');
    expect(REVEAL_IN_FLIGHT_TEXT).toMatch(ALLOWED);
    for (const text of ['/公布', '/結束', '/分析', '/區間 1-3有1紅', '/刺 4']) {
      const r = await e.handleText(text, D('A'));
      r?.commit();
      expect(r?.text, text).toBe(REVEAL_IN_FLIGHT_TEXT);
    }
    expect(sessionsOf(e)[0].version).toBe(version);
    expect(sessionsOf(e)[0].answeredAt).toBeUndefined();
    expect(e.counts).toMatchObject({ reveals: 0, autoReveals: 0 });
    // 另一輪、另一條路都看不到它到期。
    expect(e.autoRevealDue({ platform: 'discord', chatId: CH })).toBe(false);
    expect(e.autoRevealDiscordTargets([CH])).toEqual([]);
    open();
    expect(await ticking).toBe(1);
    expect(e.activeSessions()).toBe(0);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
    for (let i = 1; i <= 45; i++) {
      at(20 + i);
      expect(await h.auto.tick(h.send)).toBe(0);
    }
    expect(h.sent).toHaveLength(1);
    // 公布出來之後照常開新的一題。
    expect(await say(e, '/模擬 忠臣 4', D('A'))).toContain('W0000-4');
  });

  it('begin: one path at a time; an answer computed before the claim is not applied; failed() releases; the claim does not outlive 5 minutes', async () => {
    mirrorEnv();
    const e = engine();
    const lineRoom = { platform: 'line' as const, chatId: MIRROR_GROUP };
    const syncChannel = { platform: 'discord' as const, chatId: MIRROR_DC };
    await say(e, '/模擬 忠臣 4', G('A', MIRROR_GROUP));
    at(20);
    // 作答的回覆在認領之前就算好了，送出去（commit）是在認領之後：不算進去。
    const early = await e.handleText('/派 469', G('B', MIRROR_GROUP));
    const viaDiscord = await e.autoRevealFor(syncChannel);
    const viaLine = await e.autoRevealFor(lineRoom);
    expect(viaDiscord?.begin()).toBe(true);
    expect(viaDiscord?.begin()).toBe(true);
    early?.commit();
    expect(sessionsOf(e)[0].answeredAt).toBeUndefined();
    // 另一條路（LINE 鏡像群的下一則訊息）：這一題正在送，不帶。
    expect(viaLine?.stillDue()).toBe(false);
    expect(viaLine?.begin()).toBe(false);
    expect(e.autoRevealDue(lineRoom)).toBe(false);
    expect(await e.autoRevealFor(lineRoom)).toBeNull();
    viaLine?.failed(); // 沒認領到的那一邊放不掉別人的認領
    expect(e.autoRevealDue(lineRoom)).toBe(false);
    // 沒送出去：放掉，另一條路可以接手。
    viaDiscord?.failed();
    expect(e.autoRevealDue(lineRoom)).toBe(true);
    expect(viaLine?.begin()).toBe(true);
    expect((await e.handleText('/公布', G('A', MIRROR_GROUP)))?.kind).toBe('revealing');
    // 認領最多 5 分鐘（送出那一步卡死也不會把題目永遠鎖住）。
    clock.now += AUTO_REVEAL_CLAIM_MAX_MS;
    expect((await e.handleText('/公布', G('A', MIRROR_GROUP)))?.kind).toBe('reveal');
    viaLine?.commit();
    expect(e.activeSessions()).toBe(0);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
  });

  it('the question changed under a held claim anyway (another instance merged in): the post went out, so the commit still closes it; without a claim it does not', async () => {
    const e = engine();
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    const room = { platform: 'discord' as const, chatId: CH };
    const bump = (): void => { const s = sessionsOf(e)[0]; storeOf(e).set({ ...s, version: s.version + 1, answeredAt: clock.now }); };
    const claimed = await e.autoRevealFor(room);
    expect(claimed?.begin()).toBe(true);
    bump();
    claimed?.commit();
    expect(e.activeSessions()).toBe(0);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
    // 沒認領（沒送）：照舊，動過的題目不關。
    at(0);
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    const loose = await e.autoRevealFor(room);
    bump();
    loose?.commit();
    expect(e.activeSessions()).toBe(1);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
  });

  it('tick: a send that failed releases the claim (commands work again right away)', async () => {
    const e = engine();
    const h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    h.sendResult.value = false;
    expect(await h.auto.tick(h.send)).toBe(0);
    expect((await e.handleText('/分析', D('A')))?.kind).toBe('analyze');
    h.sendResult.value = new RangeError(`cannot post to ${CH}`);
    clock.now += AUTO_REVEAL_RETRY_MS;
    expect(await h.auto.tick(h.send)).toBe(0);
    expect((await e.handleText('/分析', D('A')))?.kind).toBe('analyze');
  });

  it('mirror pair: the other side is recorded only once the question message was handed to it; a question it never got is never revealed there', async () => {
    mirrorEnv();
    const lineRoom = { platform: 'line' as const, chatId: MIRROR_GROUP };
    const syncChannel = { platform: 'discord' as const, chatId: MIRROR_DC };
    // LINE 開的題目、開題那一則沒交給同步頻道（Discord 還沒連上、被限流…）：Discord 不貼，LINE 的公布也不同步過去。
    let e = engine();
    let h = ticker(e, { channels: () => [MIRROR_DC] });
    await say(e, '/模擬 忠臣 4', G('A', MIRROR_GROUP), false);
    expect('mirrorDiscord' in sessionsOf(e)[0]).toBe(false);
    expect(sessionsOf(e)[0].mirrorLine).toMatch(/^[0-9a-f]{12}$/u);
    at(20);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(e.autoRevealDue(syncChannel)).toBe(false);
    expect(e.autoRevealDue(lineRoom)).toBe(true);
    expect((await e.autoRevealFor(lineRoom))?.relayToPeer).toBe(false);
    // 交出去了：記下來（不動版本），兩邊都公布、互相同步。
    at(0);
    e = engine();
    h = ticker(e, { channels: () => [MIRROR_DC] });
    const start = await e.handleText('/模擬 忠臣 4', G('A', MIRROR_GROUP));
    start?.commit();
    const version = sessionsOf(e)[0].version;
    start?.mirrored?.();
    start?.mirrored?.();
    expect(sessionsOf(e)[0]).toMatchObject({ version, mirrorDiscord: expect.stringMatching(/^[0-9a-f]{12}$/u) });
    at(20);
    expect((await e.autoRevealFor(lineRoom))?.relayToPeer).toBe(true);
    // 同步頻道之後換成別的頻道：LINE 的公布不同步到新的頻道（題目沒在那裡出現過）。
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = '900000000000000066';
    expect((await e.autoRevealFor(lineRoom))?.relayToPeer).toBe(false);
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = MIRROR_DC;
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.relays.map((r) => r.chatId)).toEqual([MIRROR_DC]);

    // 反過來：同步頻道開的題目、沒交給 LINE 鏡像群 → LINE 的下一則訊息不帶公布；Discord 照貼、不同步到 LINE。
    at(0);
    e = engine();
    h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A', MIRROR_DC), false);
    expect('mirrorLine' in sessionsOf(e)[0]).toBe(false);
    expect(sessionsOf(e)[0].mirrorDiscord).toMatch(/^[0-9a-f]{12}$/u);
    expect(autoRevealShownInLine(sessionsOf(e)[0], MIRROR_GROUP)).toBe(false);
    at(20);
    expect(e.autoRevealDue(lineRoom)).toBe(false);
    expect(await e.autoRevealFor(lineRoom)).toBeNull();
    expect(e.autoRevealDueCount()).toBe(1);
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent.map((x) => x.channelId)).toEqual([MIRROR_DC]);
    expect(h.relays).toEqual([]);
    // 交給 LINE 了：存檔裡記的是雜湊（不是群組代號），讀回來一樣；LINE 帶得出公布，Discord 貼的也同步過去。
    at(0);
    e = engine();
    h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A', MIRROR_DC));
    const stored = (JSON.parse(snapshotToFileText(storeOf(e).snapshot(), clock.now)) as { sessions: Record<string, unknown>[] }).sessions[0];
    expect(stored.mirrorLine).toMatch(/^[0-9a-f]{12}$/u);
    expect(JSON.stringify(stored)).not.toContain(MIRROR_GROUP);
    expect(parseStoredSession(stored)?.mirrorLine).toBe(stored.mirrorLine);
    for (const bad of [5, '', 'not a hash', null, true]) {
      const p = parseStoredSession({ ...stored, mirrorLine: bad });
      expect(p && 'mirrorLine' in p, String(bad)).toBe(false);
    }
    at(20);
    expect(e.autoRevealDue(lineRoom)).toBe(true);
    expect((await e.autoRevealFor(lineRoom))?.relayToPeer).toBe(true);
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.relays.map((r) => r.chatId)).toEqual([MIRROR_DC]);
    // 這個修正之前存的題目（沒有 mirrorLine 這一欄）：LINE 開的照舊算 LINE 看過；同步頻道開的不算。
    expect(autoRevealShownInLine({ shared: true } as SimSession, MIRROR_GROUP)).toBe(true);
    expect(autoRevealShownInLine({ shared: true, mirrorDiscord: 'aaaaaaaaaaaa' } as SimSession, MIRROR_GROUP)).toBe(false);
  });

  it('MIRROR_BOT_REPLIES=false: the two sides are separate rooms, nothing is recorded or relayed', async () => {
    mirrorEnv();
    process.env.MIRROR_BOT_REPLIES = 'false';
    const e = engine();
    const h = ticker(e);
    const start = await e.handleText('/模擬 忠臣 4', G('A', MIRROR_GROUP));
    expect(start?.mirrored).toBeUndefined();
    start?.commit();
    await say(e, '/模擬 忠臣 4', D('B', MIRROR_DC));
    const [a, b] = sessionsOf(e);
    expect(a.chatKey).not.toBe(b.chatKey);
    for (const s of [a, b]) expect('mirrorDiscord' in s || 'mirrorLine' in s).toBe(false);
    at(20);
    expect((await e.autoRevealFor({ platform: 'line', chatId: MIRROR_GROUP }))?.relayToPeer).toBe(false);
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.relays).toEqual([]);
    expect(e.activeSessions()).toBe(1);
  });

  it('the oldest due question cannot be turned into a reply (reveal throws): skipped for this boot with a fixed log line, the next one goes out', async () => {
    const e = engine();
    const h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A'));
    at(1);
    await say(e, '/模擬 派西 2', D('B'));
    at(30);
    const inner = e as unknown as { reveal: (...a: unknown[]) => Promise<unknown> };
    const real = inner.reveal.bind(e);
    let calls = 0;
    inner.reveal = async (...a: unknown[]): Promise<unknown> => {
      calls += 1;
      if ((a[1] as { session: SimSession }).session.exerciseId === 'W0000-4') throw new RangeError(`broken record in ${CH}`);
      return real(...a);
    };
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(calls).toBe(2);
    expect(sessionsOf(e).map((s) => s.exerciseId)).toEqual(['W0000-4']);
    expect(e.autoRevealGaveUpCount()).toBe(1);
    expect(logged()).toBe('[sim] auto reveal could not build one reply, skipping it (RangeError)');
    at(31);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(calls).toBe(2);
  });

  it('simReplyIsPublic: a missing channel id is never public', () => {
    expect(simReplyIsPublic('', {})).toBe(false);
    expect(simReplyIsPublic(null, {})).toBe(false);
    expect(simReplyIsPublic(undefined, {})).toBe(false);
    expect(simReplyIsPublic(CH, {})).toBe(true);
    expect(simReplyIsPublic(CH, { SIM_DISCORD_PUBLIC_CHANNEL_IDS: MIRROR_DC })).toBe(false);
  });

  it('stillDue: false once the question changed, stopped being due, lost its shared mark, or was already posted', async () => {
    const live = (e: SimEngine): SimSession => {
      const s = [...(storeOf(e) as unknown as { sessions: Map<string, SimSession> }).sessions.values()][0];
      expect(s).toBeTruthy();
      return s;
    };
    const fresh = async (): Promise<{ e: SimEngine; reply: NonNullable<Awaited<ReturnType<SimEngine['autoRevealFor']>>> }> => {
      at(0);
      const e = engine();
      await say(e, '/模擬 忠臣 4', G('A'));
      at(20);
      const reply = await e.autoRevealFor(LINE_ROOM);
      expect(reply).not.toBeNull();
      if (!reply) throw new Error('no reply');
      expect(reply.stillDue()).toBe(true);
      return { e, reply };
    };
    // 有人作答（版本變了、期限往後延）
    let x = await fresh();
    await say(x.e, '/派 469', G('B'));
    expect(x.reply.stillDue()).toBe(false);
    // /結束（題目沒了）
    x = await fresh();
    await say(x.e, '/結束', G('A'));
    expect(x.reply.stillDue()).toBe(false);
    // 同一個 key 換了一題（就算版本剛好一樣）
    x = await fresh();
    live(x.e).startedAt += 1;
    expect(x.reply.stillDue()).toBe(false);
    // 同一版，但不再到期（期限被往後延）
    x = await fresh();
    live(x.e).answeredAt = clock.now;
    expect(x.reply.stillDue()).toBe(false);
    // 同一版，但沒有 shared 記號了
    x = await fresh();
    delete live(x.e).shared;
    expect(x.reply.stillDue()).toBe(false);
    // 模擬瓦關掉了
    x = await fresh();
    SIM_CONFIG.commandsEnabled = false;
    expect(x.reply.stillDue()).toBe(false);
    SIM_CONFIG.commandsEnabled = true;
    expect(x.reply.stillDue()).toBe(true);
    // 貼出去、commit 之後
    x.reply.commit();
    expect(x.reply.stillDue()).toBe(false);
    expect(x.e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
  });

  it('tick: someone answered / ended it while the reveal was being computed → not sent; revealed once, 20 minutes after that answer', async () => {
    const e = engine();
    let meddle: (() => void) | null = null;
    const h = ticker(e, { render: () => { meddle?.(); return PNG; } });
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    // 算回覆、畫圖的時候有人作答（排隊等太久、或另一台的變動併進來）：版本變了、期限往後延。
    meddle = (): void => {
      const s = sessionsOf(e)[0];
      storeOf(e).set({ ...s, answeredAt: clock.now, lastActiveAt: clock.now, version: s.version + 1 });
    };
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toEqual([]);
    expect(h.relays).toEqual([]);
    expect(h.closed).toEqual([]);
    expect(e.activeSessions()).toBe(1);
    expect(e.counts).toMatchObject({ reveals: 0, autoReveals: 0 });
    meddle = null;
    // 不算送失敗：不用等 10 分鐘；到了新的期限就公布一次。
    at(39);
    expect(await h.auto.tick(h.send)).toBe(0);
    at(40);
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent).toHaveLength(1);
    at(41);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });

    // 算的時候有人 /結束 了：不公布。
    await say(e, '/模擬 忠臣 4', D('A'));
    at(70);
    meddle = (): void => { storeOf(e).delete(sessionsOf(e)[0].key); };
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toHaveLength(1);
    expect(e.activeSessions()).toBe(0);
    expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
  });

  it('the commit failed after the post went out: never posted again (not every minute), and the question is still closed when it can be', async () => {
    // commit 裡關題目的那一步出錯一次：公布已經貼出去了，補關一次，之後每一輪都沒有東西。
    const e = engine();
    const h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    const store = storeOf(e);
    const realDelete = store.delete.bind(store);
    let failures = 1;
    store.delete = (key: string): void => {
      if (failures > 0) { failures -= 1; throw new Error(`cannot close ${CH}`); }
      realDelete(key);
    };
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent).toHaveLength(1);
    expect(e.activeSessions()).toBe(0);
    expect(logged()).toContain('[sim] auto reveal commit failed (Error)');
    for (let i = 1; i <= 30; i++) {
      at(20 + i);
      expect(await h.auto.tick(h.send)).toBe(0);
    }
    expect(h.sent).toHaveLength(1);

    // 一直關不掉（最壞的情況）：題目還開著，但記得貼過了——不算到期，一次都不會再貼。
    at(0);
    const e2 = engine();
    const h2 = ticker(e2);
    await say(e2, '/模擬 忠臣 4', D('A'));
    at(20);
    storeOf(e2).delete = (): void => { throw new Error(`cannot close ${CH}`); };
    expect(await h2.auto.tick(h2.send)).toBe(1);
    expect(e2.activeSessions()).toBe(1);
    expect(e2.autoRevealDueCount()).toBe(0);
    expect(e2.autoRevealDiscordTargets([CH])).toEqual([]);
    for (let i = 1; i <= 30; i++) {
      at(20 + i);
      expect(await h2.auto.tick(h2.send)).toBe(0);
    }
    expect(h2.sent).toHaveLength(1);
    // LINE 那條路用同一個引擎的記號。
    at(0);
    const e3 = engine();
    await say(e3, '/模擬 忠臣 4', G('A'));
    at(20);
    storeOf(e3).delete = (): void => { throw new Error('cannot close'); };
    const r = await e3.autoRevealFor(LINE_ROOM);
    let threw = false;
    try { r?.commit(); } catch { threw = true; }
    expect(threw).toBe(true);
    expect(e3.autoRevealDue(LINE_ROOM)).toBe(false);
    expect(await e3.autoRevealFor(LINE_ROOM)).toBeNull();
  });

  it('a channel that can never be posted to: 5 tries 10 minutes apart, then that question is left alone (status gaveUp, a fixed log line) and the next one goes out', async () => {
    const loader = new SimBankLoader(() => BANK);
    const e = engine({ bank: () => loader.get() });
    __setSimForTests({ loader, engine: e });
    try {
      const h = ticker(e);
      await say(e, '/模擬 忠臣 4', D('A'));
      at(20);
      h.sendResult.value = false;
      for (let i = 0; i < AUTO_REVEAL_MAX_SEND_FAILS; i++) {
        expect(simulationStatus().autoReveal).toEqual({ minutes: 20, due: 1, gaveUp: 0 });
        clock.now = T0 + 20 * MIN + i * AUTO_REVEAL_RETRY_MS;
        expect(await h.auto.tick(h.send)).toBe(0);
        expect(h.sent).toHaveLength(i + 1);
        // 10 分鐘內不再打 Discord。
        clock.now += AUTO_REVEAL_RETRY_MS - 1;
        expect(await h.auto.tick(h.send)).toBe(0);
        expect(h.sent).toHaveLength(i + 1);
      }
      expect(simulationStatus().autoReveal).toEqual({ minutes: 20, due: 0, gaveUp: 1 });
      expect(logged()).toContain(`[sim] auto reveal gave up on one exercise after ${AUTO_REVEAL_MAX_SEND_FAILS} failed sends`);
      // 題目照舊開著（本人還是可以 /公布）；之後幾個小時都不再試。
      expect(e.activeSessions()).toBe(1);
      for (let i = 1; i <= 12; i++) {
        clock.now += AUTO_REVEAL_RETRY_MS;
        expect(await h.auto.tick(h.send)).toBe(0);
      }
      expect(h.sent).toHaveLength(AUTO_REVEAL_MAX_SEND_FAILS);
      // 不擋住同一個頻道後面的題目：頻道又能貼了，下一題照常公布。
      h.sendResult.value = true;
      await say(e, '/模擬 派西 2', D('B'));
      clock.now += 20 * MIN;
      expect(await h.auto.tick(h.send)).toBe(1);
      expect(h.sent.at(-1)?.text.split('\n')[1]).toMatch(/^【W\d{4}-2 公布】/u);
      expect(e.activeSessions()).toBe(1);
      expect(simulationStatus().autoReveal).toEqual({ minutes: 20, due: 0, gaveUp: 1 });
      // 放棄的那一題有人再作答（版本變了）→ 照新的期限重新算。
      await say(e, '/派 469', D('C'));
      clock.now += 20 * MIN;
      expect(await h.auto.tick(h.send)).toBe(1);
      expect(e.activeSessions()).toBe(0);
    } finally {
      __setSimForTests({ loader: null, engine: null });
    }
  });

  it('a send that worked in between resets the count (5 failures in a row, not 5 in total)', async () => {
    const e = engine();
    const h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    h.sendResult.value = false;
    for (let i = 0; i < AUTO_REVEAL_MAX_SEND_FAILS - 1; i++) {
      expect(await h.auto.tick(h.send)).toBe(0);
      clock.now += AUTO_REVEAL_RETRY_MS;
    }
    h.sendResult.value = true;
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(e.activeSessions()).toBe(0);
    expect(e.autoRevealGaveUpCount()).toBe(0);
  });

  it('/分析 and a mistyped command between tries do not start the failure count again (they are not answers)', async () => {
    const e = engine();
    const h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    h.sendResult.value = false;
    for (let i = 0; i < AUTO_REVEAL_MAX_SEND_FAILS - 1; i++) {
      expect(await h.auto.tick(h.send)).toBe(0);
      // 版本變了，但不是作答（期限沒有往後延）：失敗次數照舊累計（之前每一次都歸零，永遠不會放棄）。
      const version = sessionsOf(e)[0].version;
      await say(e, '/分析', D('A'));
      await say(e, '/派 9999999', D('A'));
      expect(sessionsOf(e)[0].version).toBeGreaterThan(version);
      expect(sessionsOf(e)[0].answeredAt).toBeUndefined();
      clock.now += AUTO_REVEAL_RETRY_MS;
    }
    expect(e.autoRevealGaveUpCount()).toBe(0);
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toHaveLength(AUTO_REVEAL_MAX_SEND_FAILS);
    expect(e.autoRevealGaveUpCount()).toBe(1);
    // 放棄之後再 /分析 也不會讓它重新開始試。
    await say(e, '/分析', D('A'));
    h.sendResult.value = true;
    clock.now += AUTO_REVEAL_RETRY_MS;
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toHaveLength(AUTO_REVEAL_MAX_SEND_FAILS);
    expect(e.autoRevealGaveUpCount()).toBe(1);
  });

  it('the failure count belongs to the question as of its last answer: after someone answers it starts again from zero', async () => {
    const e = engine();
    const h = ticker(e);
    await say(e, '/模擬 忠臣 4', D('A'));
    at(20);
    h.sendResult.value = false;
    for (let i = 0; i < AUTO_REVEAL_MAX_SEND_FAILS - 1; i++) {
      expect(await h.auto.tick(h.send)).toBe(0);
      clock.now += AUTO_REVEAL_RETRY_MS;
    }
    expect(h.sent).toHaveLength(AUTO_REVEAL_MAX_SEND_FAILS - 1);
    // 有人作答（期限重新算）：之前失敗的 4 次不算在這次作答之後。
    await say(e, '/派 469', D('B'));
    clock.now += 20 * MIN;
    for (let i = 0; i < AUTO_REVEAL_MAX_SEND_FAILS - 1; i++) {
      expect(await h.auto.tick(h.send)).toBe(0);
      clock.now += AUTO_REVEAL_RETRY_MS;
    }
    expect(h.sent).toHaveLength(2 * (AUTO_REVEAL_MAX_SEND_FAILS - 1));
    expect(e.autoRevealGaveUpCount()).toBe(0);
    expect(e.autoRevealDueCount()).toBe(1);
    // 這次作答之後的第 5 次才放棄。
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toHaveLength(2 * (AUTO_REVEAL_MAX_SEND_FAILS - 1) + 1);
    expect(e.autoRevealGaveUpCount()).toBe(1);
    expect(e.autoRevealDueCount()).toBe(0);
  });

  it('mirror pair: Discord gives up after 5 failed sends, the LINE mirror group still gets the reveal (the give-up counts for Discord only)', async () => {
    mirrorEnv();
    const loader = new SimBankLoader(() => BANK);
    const e = engine({ bank: () => loader.get() });
    __setSimForTests({ loader, engine: e });
    try {
      const h = ticker(e, { channels: () => [MIRROR_DC] });
      const lineRoom = { platform: 'line' as const, chatId: MIRROR_GROUP };
      const syncChannel = { platform: 'discord' as const, chatId: MIRROR_DC };
      await say(e, '/模擬 忠臣 4', G('A', MIRROR_GROUP));
      at(20);
      h.sendResult.value = false;
      for (let i = 0; i < AUTO_REVEAL_MAX_SEND_FAILS; i++) {
        clock.now = T0 + 20 * MIN + i * AUTO_REVEAL_RETRY_MS;
        expect(await h.auto.tick(h.send)).toBe(0);
      }
      expect(h.sent).toHaveLength(AUTO_REVEAL_MAX_SEND_FAILS);
      expect(h.relays).toEqual([]);
      expect(e.activeSessions()).toBe(1);
      // Discord 這邊這次開機不再試這一題（頻道又能貼了也一樣）…
      h.sendResult.value = true;
      clock.now += AUTO_REVEAL_RETRY_MS;
      expect(await h.auto.tick(h.send)).toBe(0);
      expect(h.sent).toHaveLength(AUTO_REVEAL_MAX_SEND_FAILS);
      expect(e.autoRevealDiscordTargets([MIRROR_DC])).toEqual([]);
      expect(e.autoRevealDue(syncChannel)).toBe(false);
      expect(await e.autoRevealFor(syncChannel)).toBeNull();
      // …狀態頁：gaveUp 加一；due 照算這一題——LINE 鏡像群的下一則訊息還會把它公布出來
      //（只算在 Discord 頻道那一間的題目放棄之後才不算 due，見上面「a channel that can never be posted to」）。
      expect(simulationStatus().autoReveal).toEqual({ minutes: 20, due: 1, gaveUp: 1 });
      // LINE 那條路不受影響：群組的下一則一般訊息照樣帶出公布（line/client.ts 問的就是這兩個）。
      expect(simAutoRevealDue(lineRoom)).toBe(true);
      const reply = await answerSimAutoReveal(lineRoom);
      expect(reply?.text.split('\n')[0]).toBe(HEADER);
      expect(reply?.stillDue()).toBe(true);
      reply?.commit();
      expect(e.activeSessions()).toBe(0);
      expect(e.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
      expect(simulationStatus().autoReveal).toEqual({ minutes: 20, due: 0, gaveUp: 1 });
    } finally {
      __setSimForTests({ loader: null, engine: null });
    }
  });

  it('mirror pair switched on after a LINE-only question was opened: the sync channel never saw it, so Discord never posts it; LINE still does', async () => {
    // LINE 群組已經在名單上，還沒有同步頻道（鏡像還沒開）。
    process.env.LOBBY_MIRROR_LINE_GROUP_ID = MIRROR_GROUP;
    const e = engine();
    const h = ticker(e, { channels: () => [MIRROR_DC] });
    const lineRoom = { platform: 'line' as const, chatId: MIRROR_GROUP };
    const syncChannel = { platform: 'discord' as const, chatId: MIRROR_DC };
    await say(e, '/模擬 忠臣 4', G('A', MIRROR_GROUP));
    expect(sessionsOf(e)[0].shared).toBe(true);
    expect('mirrorDiscord' in sessionsOf(e)[0]).toBe(false);
    at(20);
    // 鏡像開了：同步頻道現在對到同一間，但這一題沒有在那個頻道出現過。
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = MIRROR_DC;
    expect(chatKeyFor(syncChannel)).toBe(sessionsOf(e)[0].chatKey);
    expect(e.autoRevealDiscordTargets([MIRROR_DC])).toEqual([]);
    expect(e.autoRevealDue(syncChannel)).toBe(false);
    expect(await e.autoRevealFor(syncChannel)).toBeNull();
    expect(await h.auto.tick(h.send, { candidates: () => [MIRROR_DC] })).toBe(0);
    // 同步頻道有人打了指令（這次開機記得這個頻道了）也一樣不貼。
    expect(await say(e, '/區間', D('B', MIRROR_DC))).toContain('AI騎士 怎麼讀');
    expect(await h.auto.tick(h.send)).toBe(0);
    expect(h.sent).toEqual([]);
    // 還是算 due：LINE 群組的下一則訊息會公布。
    expect(e.autoRevealDueCount()).toBe(1);
    expect(e.autoRevealDue(lineRoom)).toBe(true);
    const viaLine = await e.autoRevealFor(lineRoom);
    expect(viaLine?.text.split('\n')[0]).toBe(HEADER);
    viaLine?.commit();
    expect(e.activeSessions()).toBe(0);

    // 鏡像開著的時候開的題目：題目上記著同步頻道（雜湊，不是原本的 id），存檔讀回來也在；Discord 的計時器貼在那個頻道。
    await say(e, '/模擬 忠臣 4', G('A', MIRROR_GROUP));
    const stored = (JSON.parse(snapshotToFileText(storeOf(e).snapshot(), clock.now)) as { sessions: Record<string, unknown>[] }).sessions[0];
    expect(stored.mirrorDiscord).toMatch(/^[0-9a-f]{12}$/u);
    expect(JSON.stringify(stored)).not.toContain(MIRROR_DC);
    const parsed = parseStoredSession(stored);
    expect(parsed?.mirrorDiscord).toBe(stored.mirrorDiscord);
    // 壞掉的值只丟那一欄（那一題變成只在 LINE 公布），不丟整題。
    for (const bad of [5, '', 'not a hash', null, true]) {
      const p = parseStoredSession({ ...stored, mirrorDiscord: bad });
      expect(p, String(bad)).not.toBeNull();
      expect(p && 'mirrorDiscord' in p, String(bad)).toBe(false);
    }
    // 同步頻道之後換成別的頻道：這一題沒有在新的頻道出現過。
    expect(parsed && autoRevealShownInDiscord(parsed, MIRROR_DC)).toBe(true);
    expect(parsed && autoRevealShownInDiscord(parsed, '900000000000000066')).toBe(false);
    clock.now += 20 * MIN;
    expect(await h.auto.tick(h.send)).toBe(1);
    expect(h.sent.map((s) => s.channelId)).toEqual([MIRROR_DC]);
    expect(h.relays).toHaveLength(1);
    expect(e.activeSessions()).toBe(0);
  });

  it('a LINE question opened before the mirror pair existed, re-posted in LINE after it was switched on: still revealed in that LINE group (and in the sync channel)', async () => {
    process.env.LOBBY_MIRROR_LINE_GROUP_ID = MIRROR_GROUP;
    const e = engine();
    const lineRoom = { platform: 'line' as const, chatId: MIRROR_GROUP };
    const syncChannel = { platform: 'discord' as const, chatId: MIRROR_DC };
    await say(e, '/模擬 忠臣 4', G('A', MIRROR_GROUP));
    const startedAt = sessionsOf(e)[0].startedAt;
    expect('mirrorLine' in sessionsOf(e)[0]).toBe(false);
    // 鏡像開了之後，在 LINE 群組再開同一題（題目還開著：只再貼一次），這一則交給了同步頻道。
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = MIRROR_DC;
    at(1);
    expect(await say(e, '/模擬 忠臣 4', G('A', MIRROR_GROUP), true)).toContain('還在進行中，題目再貼一次');
    const s = sessionsOf(e)[0];
    expect(s.startedAt).toBe(startedAt);
    // 兩邊都記：剛再貼的這一邊（LINE）和交出去的另一邊（同步頻道）。
    expect(s.mirrorLine).toBe(simIdHash(MIRROR_GROUP));
    expect(s.mirrorDiscord).toBe(simIdHash(MIRROR_DC));
    at(20);
    expect(e.autoRevealDue(lineRoom)).toBe(true);
    expect(e.autoRevealDue(syncChannel)).toBe(true);
    const viaLine = await e.autoRevealFor(lineRoom);
    expect(viaLine?.text.split('\n')[0]).toBe(HEADER);
    // LINE 帶出公布時也同步到 Discord（題目在那邊也出現過）。
    expect(viaLine?.relayToPeer).toBe(true);
    viaLine?.commit();
    expect(e.activeSessions()).toBe(0);
  });

  it('the channel a question is posted to is the one remembered from this boot; the candidate list only fills in what is unknown', async () => {
    mirrorEnv();
    const e = engine();
    // 同步頻道有人打過指令：這次開機記得「LINE 鏡像群那一間 → 這個頻道」。
    await say(e, '/模擬 忠臣 4', D('A', MIRROR_DC));
    at(20);
    expect(e.autoRevealDiscordTargets()).toEqual([MIRROR_DC]);
    // 設定被改成另一個頻道（它現在也對到同一間）：公布還是貼在題目貼過的那個頻道，不會被清單蓋掉。
    const OTHER = '900000000000000066';
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = OTHER;
    expect(e.autoRevealDiscordTargets([OTHER])).toEqual([MIRROR_DC]);
    expect(e.autoRevealDiscordTargets(() => [OTHER, MIRROR_DC])).toEqual([MIRROR_DC]);
  });

  it('where a reveal can land with the real defaults: never a channel the question was not publicly opened in', async () => {
    // SIM_DISCORD_PUBLIC_CHANNEL_IDS 沒設（到處都公開）、每日題關著：預設的 isPublic／channels／quizChannels。
    const e = engine();
    __setSimForTests({ engine: e, dailyQuiz: new DailyQuiz(() => e, () => ({ enabled: false, times: [], discordChannelIds: new Set(), knights: [] }), () => clock.now) });
    try {
      const sent: string[] = [];
      const auto = new DiscordAutoReveal({ engine: () => e, now: () => clock.now, render: () => PNG, relay: async () => false, afterClose: async () => false });
      const send: AutoRevealSend = async (channelId) => { sent.push(channelId); return true; };
      const OTHER = '900000000000000066';
      const everything = (): string[] => [CH, CH_PRIVATE, OTHER, MIRROR_DC, DM_USER, LINE_GROUP, MIRROR_GROUP];
      // 只有本人看得到回覆時開的（私訊、當時不公開的頻道）、LINE 1 對 1、LINE 群組：用戶端手上有那些頻道、現在的設定是
      // 「到處都公開」，也一題都不貼——看的是題目開的時候有沒有公開貼出來（shared），不是現在的設定。
      await say(e, '/模擬 忠臣 4', D_PRIVATE);
      await say(e, '/模擬 忠臣 4', { platform: 'discord', chatId: 'dm', userId: 'u-auto-dm' });
      await say(e, '/模擬 忠臣 4', DM);
      await say(e, '/模擬 忠臣 4', G('A'));
      await say(e, '/模擬 忠臣 4', G('M', MIRROR_GROUP));
      at(30);
      expect(e.activeSessions()).toBe(5);
      for (let i = 0; i < 3; i++) {
        expect(await auto.tick(send, { candidates: everything })).toBe(0);
        clock.now += MIN;
      }
      expect(sent).toEqual([]);
      // 鏡像沒開（或 MIRROR_BOT_REPLIES=false）：LINE 鏡像群開的題目不會貼到同步頻道。
      process.env.LOBBY_MIRROR_LINE_GROUP_ID = MIRROR_GROUP;
      process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = MIRROR_DC;
      process.env.MIRROR_BOT_REPLIES = 'false';
      expect(await auto.tick(send, { candidates: everything })).toBe(0);
      expect(sent).toEqual([]);
      // 鏡像後來才開：那一題開的時候同步頻道沒有出現過（題目上沒有記同步頻道）→ 還是不貼到同步頻道，
      // 只在 LINE 那邊等下一則訊息（2026-12-10 審查修正；之前會貼到同步頻道）。LINE 群組那一題也不貼。
      delete process.env.MIRROR_BOT_REPLIES;
      expect(await auto.tick(send, { candidates: everything })).toBe(0);
      expect(sent).toEqual([]);
      expect(e.autoRevealDue({ platform: 'line', chatId: MIRROR_GROUP })).toBe(true);
      // 鏡像開著的時候開的題目（題目當時也同步貼在同步頻道）：只貼到同步頻道，不是別的頻道。
      await say(e, '/模擬 忠臣 4', G('N', MIRROR_GROUP));
      clock.now += 20 * MIN;
      expect(await auto.tick(send, { candidates: everything })).toBe(1);
      expect(sent).toEqual([MIRROR_DC]);
      clock.now += MIN;
      expect(await auto.tick(send, { candidates: everything })).toBe(0);
      // 公開開題的頻道：只貼回那個頻道。
      await say(e, '/模擬 忠臣 4', D('A'));
      clock.now += 20 * MIN;
      expect(await auto.tick(send, { candidates: everything })).toBe(1);
      expect(sent).toEqual([MIRROR_DC, CH]);
      expect(e.activeSessions()).toBe(5);
    } finally {
      __setSimForTests({ engine: null, dailyQuiz: null });
    }
  });

  it('a daily quiz in a channel that is no longer a quiz channel and not public is not posted there', async () => {
    clock.now = QUIZ_AT;
    const e = engine();
    const quiz = await new DailyQuiz(() => e, () => QUIZ_CFG, () => clock.now).startFor(CH);
    expect(quiz).not.toBeNull();
    quiz?.commit();
    clock.now += 20 * MIN;
    const gone = ticker(e, { isPublic: () => false, quizChannels: () => [] });
    expect(await gone.auto.tick(gone.send, { candidates: () => [CH] })).toBe(0);
    expect(gone.sent).toEqual([]);
    const still = ticker(e, { isPublic: () => false, quizChannels: () => [CH] });
    expect(await still.auto.tick(still.send)).toBe(1);
    expect(still.sent.map((s) => s.channelId)).toEqual([CH]);
  });

  it('a stored answeredAt earlier than the start never makes a question due early', () => {
    expect(autoRevealAt({ startedAt: 1000, answeredAt: 0 }, AUTO)).toBe(1000 + AUTO);
    expect(autoRevealAt({ startedAt: T0, answeredAt: T0 - 5 * MIN }, AUTO)).toBe(T0 + AUTO);
  });

  it('simAutoRevealChatAllowed (the one place for a future per-group list): LINE groups on the list now; Discord left to the timer', () => {
    const env = { LOBBY_MIRROR_LINE_GROUP_ID: MIRROR_GROUP, SIM_LINE_GROUP_IDS: `${PRACTICE_GROUP}, C-auto-other` };
    expect(simAutoRevealChatAllowed({ platform: 'line', chatId: MIRROR_GROUP }, env)).toBe(true);
    expect(simAutoRevealChatAllowed({ platform: 'line', chatId: PRACTICE_GROUP }, env)).toBe(true);
    expect(simAutoRevealChatAllowed({ platform: 'line', chatId: LINE_GROUP }, env)).toBe(false);
    expect(simAutoRevealChatAllowed({ platform: 'line', chatId: DM_USER }, env)).toBe(false);
    expect(simAutoRevealChatAllowed({ platform: 'line', chatId: '' }, env)).toBe(false);
    expect(simAutoRevealChatAllowed({ platform: 'line', chatId: MIRROR_GROUP }, {})).toBe(false);
    expect(simAutoRevealChatAllowed({ platform: 'discord', chatId: CH }, {})).toBe(true);
    expect(simAutoRevealChatAllowed({ platform: 'discord', chatId: '' }, {})).toBe(false);
  });

  // ── 外部審查修正（2026-12-10）：別台寫的檔併不進來的時候，這台不可以把它蓋掉，也不自動公布 ──
  const UNREADABLE = `${JSON.stringify({ version: 999, sessions: [], note: 'other instance' })}\n`;

  it('catch-up reads a file that cannot be merged: not ready, and no later write overwrites it; once it can be merged this instance writes again', async () => {
    const repo = seeded();
    const s = boot(repo, { handoverMs: 180_000, catchUpDelaysMs: [300_000] });
    await s.persist.restore();
    clock.now = T0 + 360_000;
    await s.persist.catchUp();
    expect(s.persist.autoRevealReady()).toBe(true);
    // 另一台寫了一份這台讀不懂的檔（格式版本不同）：讀得到，但併不進來。
    const mine = repo.text;
    repo.text = UNREADABLE;
    repo.sha += 1;
    clock.now += 60_000;
    await s.persist.catchUp();
    expect(s.persist.autoRevealReady()).toBe(false);
    // 同一份再讀一次（版本沒變）也不算。
    await s.persist.catchUp();
    expect(s.persist.autoRevealReady()).toBe(false);
    // 這台有東西要存：寫之前先重讀、再併一次，併不進來就不寫——那一份原封不動（之前會被這台蓋掉）。
    await say(s.engine, '/模擬 忠臣 4', D('A'));
    for (let i = 0; i < 3; i++) {
      await s.persist.flush();
      await s.persist.writeNow();
      expect(repo.text).toBe(UNREADABLE);
      expect(s.persist.autoRevealReady()).toBe(false);
    }
    expect(s.persist.status()).toMatchObject({ writes: 0, pending: true });
    expect(s.persist.status().writeFailures).toBeGreaterThan(0);
    at(40);
    expect(await s.engine.autoRevealFor({ platform: 'discord', chatId: CH })).toBeNull();
    // 那一份換成讀得懂的（另一台改回來）：併進來了，才寫得進去、才算讀過。
    repo.text = mine;
    repo.sha += 1;
    await s.persist.flush();
    expect(fileSessions(repo)).toHaveLength(1);
    expect(s.persist.status()).toMatchObject({ writes: 1, pending: false });
    expect(s.persist.autoRevealReady()).toBe(true);
  });

  it('catch-up: the file goes back to exactly the version this instance had merged (e.g. a revert; the version is content-addressed) while unmerged → merged again, ready again', async () => {
    const repo = seeded();
    const s = boot(repo, { handoverMs: 180_000, catchUpDelaysMs: [300_000] });
    await s.persist.restore();
    clock.now = T0 + 360_000;
    await s.persist.catchUp();
    expect(s.persist.autoRevealReady()).toBe(true);
    const mine = repo.text;
    const mySha = repo.sha;
    repo.text = UNREADABLE;
    repo.sha += 1;
    clock.now += 60_000;
    await s.persist.catchUp();
    expect(s.persist.autoRevealReady()).toBe(false);
    // 改回一模一樣的內容：版本號也回到這台併過的那一版（之前直接 return，unmerged 一直不清，自動公布一直停著）。
    repo.text = mine;
    repo.sha = mySha;
    await s.persist.catchUp();
    expect(s.persist.autoRevealReady()).toBe(true);
  });

  it('a write conflict whose re-read cannot be merged: one save attempt, the other copy stays, later writes do not overwrite it (no catch-ups configured either)', async () => {
    const repo = seeded();
    const s = boot(repo, { handoverMs: 0, catchUpDelaysMs: [] });
    await s.persist.restore();
    expect(s.persist.autoRevealReady()).toBe(true);
    await say(s.engine, '/模擬 忠臣 4', D('A'));
    repo.text = UNREADABLE;
    repo.sha += 1;
    const realSave = repo.save.bind(repo);
    let saves = 0;
    repo.save = async (text, version) => { saves += 1; return realSave(text, version); };
    await s.persist.flush();
    // 存一次 → 衝突 → 重讀到的那一份併不進來 → 不再寫（之前第二次會拿著新的版本號把它蓋掉）。
    expect(saves).toBe(1);
    expect(repo.text).toBe(UNREADABLE);
    expect(s.persist.status()).toMatchObject({ conflicts: 1, writeFailures: 1, pending: true, writes: 0 });
    expect(s.persist.autoRevealReady()).toBe(false);
    // 沒有排回頭讀檔的時間：問了也不會排一次讀。
    const loads = repo.loads;
    await new Promise<void>((resolve) => { setTimeout(resolve, 10); });
    expect(repo.loads).toBe(loads);
    // 之後每一次寫都先重讀、併不進來就不存。
    await s.persist.flush();
    await s.persist.writeNow();
    expect(saves).toBe(1);
    expect(repo.text).toBe(UNREADABLE);
    expect(s.persist.autoRevealReady()).toBe(false);
    // 檔案不見了（沒有東西要併）：可以寫了。
    repo.text = null;
    await s.persist.flush();
    expect(fileSessions(repo)).toHaveLength(1);
    expect(s.persist.autoRevealReady()).toBe(true);
  });

  it('the merge itself throws: the remote version is not taken as ours, nothing is overwritten; a later good merge writes', async () => {
    const repo = seeded();
    const s = boot(repo, { handoverMs: 0, catchUpDelaysMs: [] });
    await s.persist.restore();
    await say(s.engine, '/模擬 忠臣 4', D('A'));
    const other = repo.text;
    const store = storeOf(s.engine);
    const realReplace = store.replace.bind(store);
    let broken = true;
    store.replace = ((snap: Parameters<typeof realReplace>[0]): void => {
      if (broken) throw new Error(`merge broke for ${CH}`);
      realReplace(snap);
    }) as typeof store.replace;
    // 別台寫過（版本變了）；這台讀到了，但併的時候出錯。
    repo.sha += 1;
    await s.persist.catchUp();
    expect(s.persist.autoRevealReady()).toBe(false);
    await s.persist.flush();
    expect(repo.text).toBe(other);
    expect(s.persist.status()).toMatchObject({ writes: 0, pending: true });
    broken = false;
    await s.persist.flush();
    expect(fileSessions(repo)).toHaveLength(1);
    expect(s.persist.autoRevealReady()).toBe(true);
  });

  it('the save after a reveal hit a conflict and the other copy still has the question: it is not reopened, not revealed again', async () => {
    const repo = seeded();
    const a = boot(repo);
    await a.persist.restore();
    await say(a.engine, '/模擬 忠臣 4', D('A'));
    await a.persist.flush();
    // 另一台（還沒看到公布）拿著同一題又寫了一次檔：檔案的版本變了，裡面那一題還開著。
    const other = boot(repo);
    await other.persist.restore();
    expect(other.engine.activeSessions()).toBe(1);
    at(20);
    const h = ticker(a.engine);
    await say(other.engine, '/模擬 派西 2', D('Z', '900000000000000066'));
    await other.persist.flush();
    expect(fileSessions(repo)).toHaveLength(2);
    // 這台公布、馬上存檔 → 衝突 → 重讀、合併、再寫：公布掉的那一題不會被那一份救回來。
    expect(await h.auto.tick(h.send)).toBe(1);
    await vi.waitFor(() => expect(fileSessions(repo).map((s) => s.exerciseId)).toEqual(['W0000-2']));
    expect(a.persist.status().conflicts).toBeGreaterThan(0);
    expect(sessionsOf(a.engine).map((s) => s.exerciseId)).toEqual(['W0000-2']);
    for (let i = 1; i <= 5; i++) {
      at(20 + i);
      expect(await h.auto.tick(h.send)).toBe(0);
    }
    expect(h.sent).toHaveLength(1);
    // 那一台之後回頭讀檔：它手上那一題也關掉了，不會再公布一次。
    await other.persist.catchUp();
    expect(sessionsOf(other.engine).map((s) => s.exerciseId)).toEqual(['W0000-2']);
  });
});

// ─── LINE：跟著群組裡下一則一般訊息的回覆送 ───────────────────────────────

const SECRET = 'test-channel-secret';
const QUIZ_OFF: DailyQuizConfig = { enabled: false, times: [], discordChannelIds: new Set(), knights: [] };
const silentLogger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };

interface SentMessage { type: string; text?: string; originalContentUrl?: string; quoteToken?: string }

interface LineHarness {
  mirror: ChatMirror;
  bot: LineBotClient;
  replies: { token: string; messages: SentMessage[] }[];
  pushes: unknown[][];
  discordSent: string[];
  setReplyFails: (fails: boolean) => void;
  /** 回覆卡在半路：gate 放掉之前 replyMessage 不回來；entered 在第一次卡住時叫一次。 */
  setReplyGate: (gate: Promise<void> | null, entered?: () => void) => void;
}

function lineSetup(): LineHarness {
  const replies: LineHarness['replies'] = [];
  const pushes: unknown[][] = [];
  const discordSent: string[] = [];
  let replyFails = false;
  let replyGate: Promise<void> | null = null;
  let replyEntered: (() => void) | null = null;
  const client = {
    replyMessage: async (token: string, messages: SentMessage[]) => {
      if (replyGate) {
        replyEntered?.();
        replyEntered = null;
        await replyGate;
      }
      if (replyFails) throw new Error('reply_token expired');
      replies.push({ token, messages });
      return {};
    },
    pushMessage: async (...args: unknown[]) => {
      pushes.push(args);
      throw new Error('push must never be used');
    },
    getGroupMemberProfile: async (_g: string, userId: string) => ({ displayName: `LineUser-${userId}` }),
  } as unknown as Client;
  const discord: DiscordAdapter = {
    fetchChannel: async (): Promise<DiscordChannelAdapter | null> => ({
      send: async (content: string) => {
        discordSent.push(content);
        return {};
      },
    }),
  };
  const mirror = initializeChatMirror({
    lineGroupId: MIRROR_GROUP,
    discordChannelId: MIRROR_DC,
    discord,
    lineReplyQueue: new LineReplyQueue(),
    logger: silentLogger,
    inboundRateLimit: { windowMs: 60_000, maxRequests: 100 },
  });
  mirror.setLobbyIngest(() => undefined);
  const bot = new LineBotClient({ channelSecret: SECRET, channelAccessToken: 'tok', client });
  return { mirror, bot, replies, pushes, discordSent, setReplyFails: (f) => { replyFails = f; }, setReplyGate: (g, entered) => { replyGate = g; replyEntered = entered ?? null; } };
}

function signed(events: unknown[]): { req: Request; res: Response } {
  const raw = JSON.stringify({ destination: 'U', events });
  const sig = crypto.createHmac('sha256', SECRET).update(raw).digest('base64');
  const req = { get: (h: string) => (h === 'X-Line-Signature' ? sig : undefined), body: JSON.parse(raw), rawBody: Buffer.from(raw) } as unknown as Request;
  const res = { status() { return this; }, json() { return this; } } as unknown as Response;
  return { req, res };
}

let lineSeq = 0;
/** 一則 LINE 文字訊息（每次新的事件代號；`redeliverOf` = 重送那一次的事件）。回傳事件代號。 */
async function lineSays(h: LineHarness, text: string, where: { groupId?: string; roomId?: string; userId?: string; redeliverOf?: number } = {}): Promise<number> {
  const n = where.redeliverOf ?? (lineSeq += 1);
  const userId = where.userId ?? 'U-auto-line1';
  const source = where.groupId ? { type: 'group', groupId: where.groupId, userId } : where.roomId ? { type: 'room', roomId: where.roomId, userId } : { type: 'user', userId };
  const { req, res } = signed([{
    type: 'message', replyToken: where.redeliverOf ? `rt${n}-again` : `rt${n}`, webhookEventId: `EV${n}`,
    deliveryContext: { isRedelivery: where.redeliverOf !== undefined },
    source, message: { type: 'text', id: `m${n}`, text, quoteToken: `q-m${n}` },
  }]);
  await h.bot.handleWebhook(req, res);
  return n;
}

const headers = (h: LineHarness): string[] => h.replies.map((r) => r.messages[0]?.text?.split('\n')[0] ?? '');

describe('LINE: the reveal rides on the reply to the next ordinary group message', () => {
  let lineEngine: SimEngine;
  let h: LineHarness;
  let lineConfigBefore: { statsCommandsEnabled: boolean; commandsEnabled: boolean };

  beforeEach(() => {
    __resetChatMirrorForTests();
    __resetFeedbackForTests();
    process.env.LOBBY_MIRROR_LINE_GROUP_ID = MIRROR_GROUP;
    lineConfigBefore = { statsCommandsEnabled: LINE_CONFIG.statsCommandsEnabled, commandsEnabled: LINE_CONFIG.commandsEnabled };
    LINE_CONFIG.statsCommandsEnabled = true;
    LINE_CONFIG.commandsEnabled = false;
    const loader = new SimBankLoader(() => BANK);
    lineEngine = new SimEngine({ bank: () => loader.get(), now: () => clock.now, random: () => () => 0, avoidRecent: false, autoRevealMs: AUTO });
    // 每日思考題關掉：預設的 DailyQuiz 看真的時鐘（台北 07:00 之後公布完會接著出一題，這些測試就會看跑的時間）。
    __setSimForTests({ loader, engine: lineEngine, dailyQuiz: new DailyQuiz(() => lineEngine, () => QUIZ_OFF, () => clock.now) });
    h = lineSetup();
  });

  afterEach(() => {
    // LINE 主動推播要花額度：從不推播。
    expect(h.pushes).toEqual([]);
    __setSimForTests({ loader: null, engine: null, dailyQuiz: null });
    __resetChatMirrorForTests();
    // 這個檔改過的全域設定改回去（同一個 worker 後面的測試不受影響）。
    LINE_CONFIG.statsCommandsEnabled = lineConfigBefore.statsCommandsEnabled;
    LINE_CONFIG.commandsEnabled = lineConfigBefore.commandsEnabled;
  });

  it('a 模擬 command that gets no answer (the handler threw, returned nothing, or was rate limited) never turns into the reveal', async () => {
    process.env.SIM_LINE_GROUP_IDS = PRACTICE_GROUP;
    for (const groupId of [MIRROR_GROUP, PRACTICE_GROUP]) {
      await lineSays(h, '/模擬 忠臣 4', { groupId });
    }
    expect(h.replies).toHaveLength(2);
    at(21);
    const real = lineEngine.handleText.bind(lineEngine);
    // 指令處理丟錯：照舊只記一行固定的錯誤，不回；絕不改成公布（那個人是要作答，不是要看答案）。
    lineEngine.handleText = async (): Promise<never> => { throw new Error(`boom in ${MIRROR_GROUP}`); };
    for (const groupId of [MIRROR_GROUP, PRACTICE_GROUP]) {
      for (const text of ['/派 469', '/刺 4', '/分析', '/區間', '/公布', '/結束', '/模擬', '/派西 2']) await lineSays(h, text, { groupId, userId: 'U-auto-line2' });
    }
    expect(h.replies).toHaveLength(2);
    expect(logged()).toContain('[LINE sim] building answer failed');
    // 指令處理什麼都沒回（限流、已經回過的重送…）。
    lineEngine.handleText = async (): Promise<null> => null;
    for (const groupId of [MIRROR_GROUP, PRACTICE_GROUP]) {
      for (const text of ['/派 469', '/公布', '/派西 2']) await lineSays(h, text, { groupId, userId: 'U-auto-line2' });
    }
    expect(h.replies).toHaveLength(2);
    expect(headers(h)).not.toContain(HEADER);
    expect(lineEngine.activeSessions()).toBe(2);
    expect(lineEngine.counts).toMatchObject({ reveals: 0, autoReveals: 0 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.discordSent.filter((m) => m.includes(HEADER))).toEqual([]);
    // 一般聊天才帶（指令處理壞掉也不影響自動公布：它不經過指令處理）。
    await lineSays(h, '大家午安', { groupId: MIRROR_GROUP });
    await lineSays(h, '晚點再說', { groupId: PRACTICE_GROUP });
    expect(headers(h).slice(2)).toEqual([HEADER, HEADER]);
    lineEngine.handleText = real;
    expect(lineEngine.counts).toMatchObject({ reveals: 2, autoReveals: 2 });
  });

  it('a group taken off SIM_LINE_GROUP_IDS (or an unlisted group, or a LINE room) is not auto-revealed; back on the list it is', async () => {
    // 這個測試用自己的群組代號：名單外的群組第一次出現時 LINE 用戶端會在 log 記一行設定提示（含群組代號；本來就有的
    // 行為，給站長找 LOBBY_MIRROR_LINE_GROUP_ID 用，line/client.ts noteNonMirrorGroup），不是自動公布寫的 log。
    const OFFLIST = 'C-offlist-practice';
    process.env.SIM_LINE_GROUP_IDS = OFFLIST;
    await lineSays(h, '/模擬 忠臣 4', { groupId: OFFLIST });
    expect(h.replies).toHaveLength(1);
    at(21);
    const room = { platform: 'line' as const, chatId: OFFLIST };
    expect(simAutoRevealDue(room)).toBe(true);
    // 名單拿掉這個群組（機器人還在群組裡）：之前開的題目還在（shared 也還在），但不再自動公布。
    process.env.SIM_LINE_GROUP_IDS = 'C-auto-someone-else';
    expect(lineEngine.autoRevealDue(room)).toBe(true);
    expect(simAutoRevealDue(room)).toBe(false);
    expect(await answerSimAutoReveal(room)).toBeNull();
    await lineSays(h, '大家午安', { groupId: OFFLIST });
    await lineSays(h, '晚點再說', { groupId: OFFLIST, userId: 'U-auto-line2' });
    // 沒列在名單上的群組、LINE 多人聊天室（room）：一樣沒有。
    await lineSays(h, '大家午安', { groupId: 'C-offlist-unlisted' });
    await lineSays(h, '大家午安', { roomId: 'R-auto-room' });
    await lineSays(h, '大家午安', { roomId: OFFLIST });
    expect(headers(h)).not.toContain(HEADER);
    expect(lineEngine.activeSessions()).toBe(1);
    expect(lineEngine.counts).toMatchObject({ reveals: 0, autoReveals: 0 });
    // 模擬瓦整個關掉：也沒有。
    process.env.SIM_LINE_GROUP_IDS = OFFLIST;
    SIM_CONFIG.commandsEnabled = false;
    expect(simAutoRevealDue(room)).toBe(false);
    expect(await answerSimAutoReveal(room)).toBeNull();
    await lineSays(h, '大家午安', { groupId: OFFLIST });
    expect(headers(h)).not.toContain(HEADER);
    SIM_CONFIG.commandsEnabled = true;
    // 放回名單：下一則一般訊息帶出公布。
    await lineSays(h, '大家午安', { groupId: OFFLIST });
    expect(headers(h).at(-1)).toBe(HEADER);
    expect(lineEngine.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
  });

  it('re-checked right before the reply goes out: someone answered while the rest of the reply was being put together → no reveal, nothing else sent with it', async () => {
    let meddle: (() => Promise<void>) | null = null;
    const failed: string[] = [];
    // 小觀念是在公布算好之後才算的（conceptRepliesFor）：在那裡插一腳。（2026-12-14 前這裡用每日題，LINE 現在不出每日題。）
    process.env.CONCEPT_DAILY_LINE = 'true';
    process.env.CONCEPT_DAILY_LINE_GROUP_IDS = [MIRROR_GROUP, PRACTICE_GROUP].join(',');
    __setConceptDailyForTests({
      handle: async (): Promise<ConceptReply[]> => {
        await meddle?.();
        return meddle ? [{ kind: 'daily', text: '跟著公布算的小觀念', delivered: (): void => { failed.push('delivered'); }, failed: (): void => { failed.push('failed'); } }] : [];
      },
    } as unknown as ConceptDailyService);
    try {
      for (const groupId of [MIRROR_GROUP, PRACTICE_GROUP]) {
        process.env.SIM_LINE_GROUP_IDS = PRACTICE_GROUP;
        at(0);
        await lineSays(h, '/模擬 忠臣 4', { groupId });
        const before = h.replies.length;
        at(21);
        meddle = async (): Promise<void> => {
          const r = await lineEngine.handleText('/派 469', { platform: 'line', chatId: groupId, userId: 'U-auto-late', shared: true });
          r?.commit();
        };
        await lineSays(h, '大家午安', { groupId });
        meddle = null;
        expect(h.replies.length, groupId).toBe(before);
        expect(failed).toEqual(['failed']);
        failed.length = 0;
        expect(lineEngine.counts).toMatchObject({ reveals: groupId === MIRROR_GROUP ? 0 : 1 });
        // 期限從那次作答重新算：21+19 分鐘還沒到，21+20 分鐘到了，公布一次（列出那個人的答案）。
        at(40);
        await lineSays(h, '晚點再說', { groupId });
        expect(h.replies.length, groupId).toBe(before);
        at(41);
        await lineSays(h, '晚點再說', { groupId });
        expect(h.replies.length, groupId).toBe(before + 1);
        expect(h.replies.at(-1)?.messages[0].text?.split('\n')[0]).toBe(HEADER);
        expect(h.replies.at(-1)?.messages[0].text).toContain('469');
      }
      expect(lineEngine.counts).toMatchObject({ reveals: 2, autoReveals: 2 });
      expect(lineEngine.activeSessions()).toBe(0);
    } finally {
      __setConceptDailyForTests(null);
      delete process.env.CONCEPT_DAILY_LINE;
      delete process.env.CONCEPT_DAILY_LINE_GROUP_IDS;
    }
  });

  it('mirror group: nothing before the deadline; after it the next chat message gets the reveal (not quoting it), relayed to Discord once', async () => {
    // 鏡像那一對都設了：開題那一則同步到了同步頻道，題目上才記著它（公布才同步過去）。
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = MIRROR_DC;
    await lineSays(h, '/模擬 忠臣 4', { groupId: MIRROR_GROUP });
    await vi.waitFor(() => expect(sessionsOf(lineEngine)[0].mirrorDiscord).toMatch(/^[0-9a-f]{12}$/u));
    at(1);
    await lineSays(h, '/派 469', { groupId: MIRROR_GROUP, userId: 'U-auto-line2' });
    expect(h.replies).toHaveLength(2);
    at(20, MIN - 1);
    await lineSays(h, '晚點再說', { groupId: MIRROR_GROUP });
    expect(h.replies).toHaveLength(2); // 還沒到期：一般聊天沒有回覆
    expect(lineEngine.activeSessions()).toBe(1);

    at(21);
    const n = await lineSays(h, '大家午安', { groupId: MIRROR_GROUP, userId: 'U-auto-line3' });
    expect(h.replies).toHaveLength(3);
    const reply = h.replies[2];
    expect(reply.token).toBe(`rt${n}`);
    expect(reply.messages[0].type).toBe('text');
    expect(reply.messages[0].text?.split('\n').slice(0, 2)).toEqual([HEADER, '【W0000-4 公布】配置: 刺娜德奧派梅 753921']);
    expect(reply.messages[0].text).toContain('第1位：469 2好1壞＝真人');
    expect(reply.messages[0].quoteToken).toBeUndefined(); // 不是回給打字的人
    expect(lineEngine.activeSessions()).toBe(0);
    expect(lineEngine.counts).toMatchObject({ reveals: 1, autoReveals: 1 });

    // 同步到 Discord：那則聊天一行（照常），公布一則（不附那則聊天）。
    await vi.waitFor(() => expect(h.discordSent.filter((m) => m.includes(HEADER))).toHaveLength(1));
    expect(h.discordSent.filter((m) => m.includes(HEADER))[0]).toMatch(/\[LINE\]\[百科機器人\] 超過 20 分鐘沒人作答，自動公布/u);
    expect(h.discordSent.filter((m) => m.includes('大家午安'))).toHaveLength(1);
    expect(h.discordSent.filter((m) => m.includes('大家午安'))[0]).not.toContain(HEADER);

    // 公布過了：之後的聊天沒有回覆。
    at(60);
    await lineSays(h, '晚點再說', { groupId: MIRROR_GROUP });
    expect(h.replies).toHaveLength(3);
    expect(lineEngine.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
  });

  it('mirror group: Discord gave up on the question (5 failed posts in the sync channel) → the next chat message in the LINE group still gets the reveal', async () => {
    // 鏡像那一對都設了（這個 describe 預設只設 LINE 那一邊）：題目兩邊共用。
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = MIRROR_DC;
    await lineSays(h, '/模擬 忠臣 4', { groupId: MIRROR_GROUP });
    expect(h.replies).toHaveLength(1);
    // 開題那一則交給同步頻道之後才記（不是開題的當下）。
    await vi.waitFor(() => expect(sessionsOf(lineEngine)[0].mirrorDiscord).toMatch(/^[0-9a-f]{12}$/u));
    at(20);
    // Discord 的計時器：同步頻道貼不出去（頻道沒了、機器人不能發言），5 次之後這次開機不再試。
    const t = ticker(lineEngine, { channels: () => [MIRROR_DC] });
    t.sendResult.value = false;
    for (let i = 0; i < AUTO_REVEAL_MAX_SEND_FAILS; i++) {
      clock.now = T0 + 20 * MIN + i * AUTO_REVEAL_RETRY_MS;
      expect(await t.auto.tick(t.send)).toBe(0);
    }
    expect(t.sent).toHaveLength(AUTO_REVEAL_MAX_SEND_FAILS);
    expect(lineEngine.autoRevealGaveUpCount()).toBe(1);
    expect(lineEngine.activeSessions()).toBe(1);
    expect(simulationStatus().autoReveal).toEqual({ minutes: 20, due: 1, gaveUp: 1 });
    expect(h.replies).toHaveLength(1);
    // LINE 鏡像群的下一則一般訊息：照樣帶出公布（之前 Discord 一放棄，LINE 這邊也永遠收不到）。
    const n = await lineSays(h, '大家午安', { groupId: MIRROR_GROUP, userId: 'U-auto-line3' });
    expect(h.replies).toHaveLength(2);
    expect(h.replies[1].token).toBe(`rt${n}`);
    expect(h.replies[1].messages[0].text?.split('\n').slice(0, 2)).toEqual([HEADER, '【W0000-4 公布】配置: 刺娜德奧派梅 753921']);
    expect(lineEngine.activeSessions()).toBe(0);
    expect(lineEngine.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
    expect(simulationStatus().autoReveal).toEqual({ minutes: 20, due: 0, gaveUp: 1 });
    // 公布過了：之後的聊天沒有回覆，Discord 的計時器也沒有東西要貼。
    t.sendResult.value = true;
    clock.now += AUTO_REVEAL_RETRY_MS;
    expect(await t.auto.tick(t.send)).toBe(0);
    await lineSays(h, '晚點再說', { groupId: MIRROR_GROUP });
    expect(h.replies).toHaveLength(2);
  });

  it('mirror group: a question the sync channel never got (opened before the mirror, or mirrored to another channel) is revealed on LINE only', async () => {
    // 這個 describe 預設只設 LINE 那一邊：開題的時候還沒有同步頻道。
    await lineSays(h, '/模擬 忠臣 4', { groupId: MIRROR_GROUP });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect('mirrorDiscord' in sessionsOf(lineEngine)[0]).toBe(false);
    // 鏡像後來才開：同步頻道沒看過題目，公布不同步過去（之前只看「現在是不是鏡像群」，答案會突然出現在同步頻道）。
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = MIRROR_DC;
    at(21);
    await lineSays(h, '大家午安', { groupId: MIRROR_GROUP, userId: 'U-auto-line3' });
    expect(headers(h).at(-1)).toBe(HEADER);
    expect(lineEngine.activeSessions()).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.discordSent.filter((m) => m.includes(HEADER))).toEqual([]);
    expect(h.discordSent.filter((m) => m.includes('大家午安'))).toHaveLength(1); // 那則聊天照常同步

    // 開題時同步到的是另一個頻道，之後同步頻道換了：一樣不同步到新的頻道。
    at(30);
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = '900000000000000066';
    await lineSays(h, '/模擬 忠臣 4', { groupId: MIRROR_GROUP });
    await vi.waitFor(() => expect(sessionsOf(lineEngine)[0].mirrorDiscord).toMatch(/^[0-9a-f]{12}$/u));
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = MIRROR_DC;
    at(51);
    await lineSays(h, '晚點再說', { groupId: MIRROR_GROUP, userId: 'U-auto-line3' });
    expect(headers(h).at(-1)).toBe(HEADER);
    expect(lineEngine.counts).toMatchObject({ reveals: 2, autoReveals: 2 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.discordSent.filter((m) => m.includes(HEADER))).toEqual([]);
  });

  it('mirror group: a question opened in the Discord sync channel is carried by a LINE message only if that question was handed to the LINE group', async () => {
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = MIRROR_DC;
    const start = await lineEngine.handleText('/模擬 忠臣 4', { platform: 'discord', chatId: MIRROR_DC, userId: 'u-auto-d1', shared: true });
    start?.commit();
    at(21);
    // 題目沒有交給 LINE 鏡像群（那一則沒排進回覆佇列）：群組裡的下一則訊息不帶公布——群組沒看過題目。
    await lineSays(h, '大家午安', { groupId: MIRROR_GROUP });
    expect(h.replies).toEqual([]);
    expect(lineEngine.activeSessions()).toBe(1);
    // 交出去了（SimReply.mirrored）：下一則訊息帶出公布。
    start?.mirrored?.();
    await lineSays(h, '晚點再說', { groupId: MIRROR_GROUP });
    expect(headers(h)).toEqual([HEADER]);
    expect(lineEngine.activeSessions()).toBe(0);
  });

  it('a slow LINE reply (longer than the chat-lock wait): another chat message and a /派 meanwhile do not reveal twice or change the question', async () => {
    process.env.LOBBY_MIRROR_DISCORD_CHANNEL_ID = MIRROR_DC;
    const loader = new SimBankLoader(() => BANK);
    lineEngine = new SimEngine({ bank: () => loader.get(), now: () => clock.now, random: () => () => 0, avoidRecent: false, autoRevealMs: AUTO, lockWaitMs: 20 });
    __setSimForTests({ loader, engine: lineEngine, dailyQuiz: new DailyQuiz(() => lineEngine, () => QUIZ_OFF, () => clock.now) });
    await lineSays(h, '/模擬 忠臣 4', { groupId: MIRROR_GROUP });
    await vi.waitFor(() => expect(sessionsOf(lineEngine)[0].mirrorDiscord).toMatch(/^[0-9a-f]{12}$/u));
    at(21);
    let open: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => {
      h.setReplyGate(new Promise<void>((release) => { open = release; }), resolve);
    });
    const first = lineSays(h, '大家午安', { groupId: MIRROR_GROUP, userId: 'U-auto-line3' });
    await entered;
    const second = lineSays(h, '晚點再說', { groupId: MIRROR_GROUP, userId: 'U-auto-line4' });
    const answer = lineSays(h, '/派 469', { groupId: MIRROR_GROUP, userId: 'U-auto-line2' });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(sessionsOf(lineEngine)[0].answeredAt).toBeUndefined();
    h.setReplyGate(null);
    open();
    await Promise.all([first, second, answer]);
    expect(headers(h).filter((x) => x === HEADER)).toHaveLength(1);
    // 那個 /派 得到固定的一句（沒有算進去），而且不同步到 Discord。
    expect(h.replies.filter((r) => r.messages[0].text === REVEAL_IN_FLIGHT_TEXT)).toHaveLength(1);
    expect(lineEngine.activeSessions()).toBe(0);
    expect(lineEngine.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
    await vi.waitFor(() => expect(h.discordSent.filter((m) => m.includes(HEADER))).toHaveLength(1));
    expect(h.discordSent.filter((m) => m.includes('正在自動公布'))).toEqual([]);
    for (let i = 1; i <= 25; i++) {
      at(21 + i);
      await lineSays(h, '大家午安', { groupId: MIRROR_GROUP, userId: 'U-auto-line3' });
    }
    expect(headers(h).filter((x) => x === HEADER)).toHaveLength(1);
  });

  it('a command message after the deadline gets its own answer; the reveal waits for the next chat message', async () => {
    await lineSays(h, '/模擬 忠臣 4', { groupId: MIRROR_GROUP });
    at(21);
    await lineSays(h, '/區間', { groupId: MIRROR_GROUP });
    expect(headers(h)[1]).toContain('AI騎士 怎麼讀');
    expect(headers(h)).not.toContain(HEADER);
    expect(lineEngine.activeSessions()).toBe(1);
    expect(lineEngine.counts.autoReveals).toBe(0);

    await lineSays(h, '大家午安', { groupId: MIRROR_GROUP });
    expect(headers(h).at(-1)).toBe(HEADER);
    expect(lineEngine.activeSessions()).toBe(0);
    expect(lineEngine.counts.autoReveals).toBe(1);
  });

  it('a redelivered event does not carry the reveal', async () => {
    await lineSays(h, '/模擬 忠臣 4', { groupId: MIRROR_GROUP });
    at(10);
    const chat = await lineSays(h, '晚點再說', { groupId: MIRROR_GROUP });
    expect(h.replies).toHaveLength(1);
    // 期限過了之後 LINE 重送那一則：這台已經處理過，不帶公布。
    at(21);
    await lineSays(h, '晚點再說', { groupId: MIRROR_GROUP, redeliverOf: chat });
    expect(h.replies).toHaveLength(1);
    expect(lineEngine.activeSessions()).toBe(1);
    expect(lineEngine.counts.autoReveals).toBe(0);
    // 新的一則才帶。
    await lineSays(h, '大家午安', { groupId: MIRROR_GROUP });
    expect(headers(h).at(-1)).toBe(HEADER);
    expect(lineEngine.counts.autoReveals).toBe(1);
  });

  it('the reply did not go out: the question stays open and the next message tries again', async () => {
    await lineSays(h, '/模擬 忠臣 4', { groupId: MIRROR_GROUP });
    at(21);
    h.setReplyFails(true);
    await lineSays(h, '晚點再說', { groupId: MIRROR_GROUP });
    expect(h.replies).toHaveLength(1);
    expect(lineEngine.activeSessions()).toBe(1);
    expect(lineEngine.counts).toMatchObject({ reveals: 0, autoReveals: 0 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.discordSent.filter((m) => m.includes(HEADER))).toEqual([]);

    h.setReplyFails(false);
    await lineSays(h, '大家午安', { groupId: MIRROR_GROUP });
    expect(headers(h).at(-1)).toBe(HEADER);
    expect(lineEngine.activeSessions()).toBe(0);
    expect(lineEngine.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
  });

  it('a SIM_LINE_GROUP_IDS group: same, on its own reply token; a command message does not carry it', async () => {
    process.env.SIM_LINE_GROUP_IDS = PRACTICE_GROUP;
    await lineSays(h, '/模擬 忠臣 4', { groupId: PRACTICE_GROUP });
    expect(h.replies).toHaveLength(1);
    at(19);
    await lineSays(h, '晚點再說', { groupId: PRACTICE_GROUP });
    expect(h.replies).toHaveLength(1);
    at(21);
    await lineSays(h, '/區間', { groupId: PRACTICE_GROUP });
    expect(headers(h).at(-1)).toContain('AI騎士 怎麼讀');
    expect(lineEngine.activeSessions()).toBe(1);

    const n = await lineSays(h, '大家午安', { groupId: PRACTICE_GROUP, userId: 'U-auto-line2' });
    expect(h.replies).toHaveLength(3);
    expect(h.replies[2].token).toBe(`rt${n}`);
    expect(h.replies[2].messages).toHaveLength(1); // 沒有圖片中繼：只有文字
    expect(h.replies[2].messages[0].text?.split('\n')[0]).toBe(HEADER);
    expect(h.replies[2].messages[0].quoteToken).toBeUndefined();
    expect(lineEngine.activeSessions()).toBe(0);
    expect(lineEngine.counts).toMatchObject({ reveals: 1, autoReveals: 1 });
    // 不是鏡像群：不同步到 Discord。
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.discordSent.filter((m) => m.includes(HEADER))).toEqual([]);

    // 重送不帶；公布過了也不會再帶。
    await lineSays(h, '大家午安', { groupId: PRACTICE_GROUP, redeliverOf: n });
    await lineSays(h, '晚點再說', { groupId: PRACTICE_GROUP });
    expect(h.replies).toHaveLength(3);
  });

  it('a 1:1 chat is never auto-revealed', async () => {
    await lineSays(h, '/模擬 忠臣 4');
    expect(h.replies).toHaveLength(1);
    at(600);
    await lineSays(h, '大家午安');
    await lineSays(h, '晚點再說');
    expect(headers(h)).not.toContain(HEADER);
    expect(lineEngine.activeSessions()).toBe(1);
    expect(lineEngine.counts).toMatchObject({ reveals: 0, autoReveals: 0 });
    // 本人打 /公布 照舊（沒有自動公布的那一行）。
    await lineSays(h, '/公布');
    expect(headers(h).at(-1)).toBe('【W0000-4 公布】配置: 刺娜德奧派梅 753921');
  });

  it('turned off (0): group chat after hours gets nothing', async () => {
    const loader = new SimBankLoader(() => BANK);
    lineEngine = new SimEngine({ bank: () => loader.get(), now: () => clock.now, random: () => () => 0, avoidRecent: false, autoRevealMs: 0 });
    __setSimForTests({ loader, engine: lineEngine });
    await lineSays(h, '/模擬 忠臣 4', { groupId: MIRROR_GROUP });
    at(600);
    await lineSays(h, '大家午安', { groupId: MIRROR_GROUP });
    expect(h.replies).toHaveLength(1);
    expect(lineEngine.activeSessions()).toBe(1);
  });
});
