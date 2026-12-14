/**
 * 每日思考題、湖中題、作答寫為什麼（站長 2026-11-27）。題庫是編的（fixtures/simGames.ts）。
 * 2026-12-01：每日題不打斷開著的題目；湖中題不出藍已經兩次成功的湖、分組看前一局幾張失敗牌。
 * 2026-12-01（站長「不可能 因為有人開題你才會出題」）：題目一公布／結束就在同一則回覆接著出每日題；沒有選項的 /模擬 開每日題。
 * 2026-12-01（站長「每次出題 除了AI騎士_百科 的決策外 也至少都要有 另外兩個不同 AI騎士_{非百科} 的決策結果」）：每一題公布都比騎士。
 * fixtureBank 裡能出的湖只有百科那局第 2 局之後那一次（1藍1紅，前一局 0 張失敗）；有 3-5 的那局兩次湖都是前一局 1 張失敗。
 */
import { describe, expect, it } from 'vitest';
import { clipWhy, parseSimCommand, SIM_WHY_MAX } from '../bots/simulation/commands';
import { currentQuizSlot, DailyQuiz, dailyQuizConfig, slotSpec, type DailyQuizConfig } from '../bots/simulation/dailyQuiz';
import { lakeSpotLabel, lakeSpots, selectLake, validLakeTargets } from '../bots/simulation/lakeQuiz';
import { parseStoredSession } from '../bots/simulation/persist';
import { chooseRevealKnights, REVEAL_KNIGHT_SCAN_MAX, SimEngine, whyRowsOf, type SimRequest, type SimWhyRow } from '../bots/simulation/session';
import type { AiPicks } from '../bots/simulation/aiRead';
import { whyRowCells } from '../bots/simulation/answerLog';
import { fixtureBank, fixtureBankWithMid, GAME_MID_TEXT, GAME_WIKI_CFG, midRow, parsedGame, shortRow, simRow, wikiRow } from './fixtures/simGames';

const BANK = fixtureBank();
/** 台北 2026-11-30 11:30。 */
const AT_1130 = Date.parse('2026-11-30T03:30:00Z');

function engine(opts: Partial<ConstructorParameters<typeof SimEngine>[0]> = {}, now = AT_1130): SimEngine {
  return new SimEngine({ bank: async () => BANK, now: () => now, random: () => () => 0, avoidRecent: false, rateLimit: { windowMs: 1, max: 1_000_000 }, ...opts });
}

/** 台北 `hh:mm`（2026-11-30）。 */
const taipei = (hhmm: string, date = '2026-11-30'): number => Date.parse(`${date}T${hhmm}:00+08:00`);

async function say(e: SimEngine, text: string, req: SimRequest): Promise<string | null> {
  const cmd = parseSimCommand(text);
  if (!cmd) return null;
  const r = await e.handle(cmd, req);
  if (!r) return null;
  r.commit();
  return r.text;
}

const CFG: DailyQuizConfig = { enabled: true, times: [420, 660, 900, 1140], discordChannelIds: new Set(['CH1']), knights: ['knight-ed-01'] };

describe('commands: /湖, a why on the same line, /模擬 湖', () => {
  it('splits the seats from the reason; chat-like lines stay chat', () => {
    expect(parseSimCommand('/派 135 因為 2家第一局')).toEqual({ kind: 'propose', team: [1, 3, 5], why: '因為 2家第一局' });
    expect(parseSimCommand('/派 1 3 5')).toEqual({ kind: 'propose', team: [1, 3, 5] });
    expect(parseSimCommand('/湖 7 他投票很怪')).toEqual({ kind: 'lake', seat: 7, why: '他投票很怪' });
    expect(parseSimCommand('/湖 0')).toEqual({ kind: 'lake', seat: 10 });
    expect(parseSimCommand('/湖 37')).toMatchObject({ kind: 'usage', command: 'lake' });
    expect(parseSimCommand('/湖中女神好難')).toBeNull();
    expect(parseSimCommand('/模擬 湖')).toEqual({ kind: 'start', lake: { fails: null } });
    expect(parseSimCommand('/模擬 湖2')).toEqual({ kind: 'start', lake: { fails: 2 } });
    expect(parseSimCommand('/模擬 湖1張失敗')).toEqual({ kind: 'start', lake: { fails: 1 } });
    expect([...(clipWhy('x'.repeat(500)) ?? '')]).toHaveLength(SIM_WHY_MAX);
  });
});

describe('slots: 07/11/15/19 Taipei, even = 2-5, odd = lake with the fail count rotating', () => {
  it('picks the latest slot reached today; none before 07:00; env switch and times', () => {
    expect(currentQuizSlot(Date.parse('2026-11-29T22:59:00Z'), CFG)).toBeNull(); // 06:59
    const s = currentQuizSlot(AT_1130, CFG)!;
    expect(s.key).toBe('2026-11-30#1');
    expect('lake' in s.spec).toBe(true);
    expect(s.label).toBe('11:00・湖中（前一局 0 張失敗，湖誰）');
    expect(s.fallback?.label).toBe('11:00・湖中（湖誰）');
    expect(currentQuizSlot(Date.parse('2026-11-29T23:00:00Z'), CFG)?.spec).toEqual({ midRound: 2 });
    const fails = new Set([0, 1, 2].map((d) => (slotSpec(`2026-12-0${d + 1}`, 1, 4) as { lake: { fails: number } }).lake.fails));
    expect(fails.size).toBe(3);
    expect(dailyQuizConfig({ SIM_DAILY_QUIZ: 'off' }).enabled).toBe(false);
    expect(dailyQuizConfig({ SIM_DAILY_QUIZ_TIMES: '09:30, 21:00' }).times).toEqual([570, 1260]);
    // 先試設定的兩位，之後照學習樣本多到少接名冊裡其他騎士（不重複、沒有百科）。
    const order = dailyQuizConfig({ SIM_DAILY_QUIZ_KNIGHTS: 'ED,藿藿' }).knights;
    expect(order.slice(0, 2)).toEqual(['knight-ed-01', 'knight-885468a3-01']);
    expect(order.length).toBeGreaterThan(2);
    expect(new Set(order).size).toBe(order.length);
    expect(order).not.toContain('baike');
  });
});

describe('站長 2026-12-14: no fixed daily quiz by default, never in LINE (it got stuck waiting for LINE messages)', () => {
  const env = { SIM_DISCORD_PUBLIC_CHANNEL_IDS: 'CH1,CHsync', LOBBY_MIRROR_LINE_GROUP_ID: 'Cm', LOBBY_MIRROR_DISCORD_CHANNEL_ID: 'CHsync', SIM_LINE_GROUP_IDS: 'Cp' };

  it('off unless SIM_DAILY_QUIZ=on; the synced channel (same room as the LINE mirror group) is left out; no LINE targets at all', () => {
    expect(dailyQuizConfig({}).enabled).toBe(false);
    expect(dailyQuizConfig(env).enabled).toBe(false);
    const on = dailyQuizConfig({ ...env, SIM_DAILY_QUIZ: 'on' });
    expect(on.enabled).toBe(true);
    expect([...on.discordChannelIds]).toEqual(['CH1']);
    expect(Object.keys(on)).not.toContain('lineGroupIds');
    expect([...dailyQuizConfig({ ...env, SIM_DAILY_QUIZ: 'on', SIM_DAILY_QUIZ_DISCORD_CHANNEL_IDS: 'CHsync' }).discordChannelIds]).toEqual([]);
    expect(dailyQuizConfig({ ...env, SIM_DAILY_QUIZ: 'on', SIM_DAILY_QUIZ_DISCORD_CHANNEL_IDS: 'CHsync' }).enabled).toBe(false);
  });

  it('switched off: the tick posts nothing, but open daily quizzes are still found for auto reveal', async () => {
    const e = engine();
    const off = { ...CFG, enabled: false };
    const quiz = new DailyQuiz(() => e, () => off, () => AT_1130);
    expect(await quiz.discordTick(async () => true)).toBe(0);
    expect(await quiz.startFor('CH1')).toBeNull();
    expect(quiz.discordChannels()).toEqual(['CH1']);
  });
});

describe('lake exercise end to end (group, with reasons)', () => {
  it('opens at the lake, takes /湖 with a reason, reveals the real choice, everyone, AI lines; reasons go to the sink only', async () => {
    const rows: SimWhyRow[] = [];
    const e = engine({ answerSink: (r) => rows.push(...r) });
    const owner: SimRequest = { platform: 'line', chatId: 'C1', userId: 'U1', shared: true };
    const start = (await say(e, '/模擬 湖0', owner)) ?? '';
    expect(start).toMatch(/湖中女神在你手上（1藍1紅，前一局 0 張失敗），要湖誰？/u);
    expect(start).toContain('/湖 座位 為什麼');
    expect(await say(e, '/派 135', owner)).toContain('是湖中題');
    const ack = (await say(e, '/湖 3 他第一局怪', owner)) ?? '';
    expect(ack).toContain('收到');
    expect(ack).not.toContain('他第一局怪');
    await say(e, '/湖 5', { ...owner, userId: 'U2' }); // 代答，沒寫為什麼
    const reveal = (await say(e, '/公布', owner)) ?? '';
    expect(reveal).toMatch(/真人：\d家 湖 \d家，說是(?:紅|好人)（其實是(?:紅|好人)）/u);
    expect(reveal).toContain('作答（2 位）');
    expect(reveal).toMatch(/第1位：湖 3家/u);
    expect(reveal).not.toContain('他第一局怪');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ answer: '3家', why: '他第一局怪', kind: '湖（1藍1紅，前一局 0 張失敗）', quiz: '' });
    expect(whyRowCells(rows[0])).toHaveLength(8);
  });

  it('a seat that held the lake before (or yourself) is refused', () => {
    expect(selectLake({ games: [] }, 0, () => 0)).toEqual({ ok: false, reason: 'no-lake', fails: 0 });
    const pick = selectLake(BANK, 0, () => 0.99);
    expect(pick.ok).toBe(true);
    if (!pick.ok) return;
    const game = BANK.games[pick.game];
    const valid = validLakeTargets(game, pick.lake!);
    expect(valid).not.toContain(pick.seat);
    expect(valid).not.toContain(10);
  });
});

describe('lake spots (站長 2026-12-01): no lake after two blue wins; buckets = fail cards of the quest just before', () => {
  /** 有 3-5 的那局，第 2 局（0家 1450 出發、1 張失敗）改成別的隊伍和牌。 */
  const midWithRound2 = (team: string, cards: string) => parsedGame(simRow('T-0009', GAME_MID_TEXT.replace('1450\nooox', `${team}\n${cards}`), GAME_WIKI_CFG, '1', '三藍死'));

  it('drops 2藍 lakes and labels the score with the card count', () => {
    // 百科那局：第 1 局失敗、第 2 局成功（湖：1藍1紅、0 張）；第 3 局之後已經 2藍1紅 → 不出。
    expect(lakeSpots(parsedGame(wikiRow())).map((x) => [x.lake, lakeSpotLabel(x)])).toEqual([[0, '1藍1紅，前一局 0 張失敗']]);
    // 第 1、2 局都成功：唯一的湖在 2藍0紅 → 不出。
    expect(lakeSpots(parsedGame(shortRow()))).toEqual([]);
    // 第 2、3 局各 1 張失敗；第 4 局之後 2藍2紅 → 不出。
    expect(lakeSpots(parsedGame(midRow())).map(lakeSpotLabel)).toEqual(['1藍1紅，前一局 1 張失敗', '1藍2紅，前一局 1 張失敗']);
  });

  it('counts fail cards, not failed quests; 3+ cards are left out', () => {
    expect(lakeSpots(midWithRound2('3570', 'ooxx')).map(lakeSpotLabel)).toEqual(['1藍1紅，前一局 2 張失敗', '1藍2紅，前一局 1 張失敗']);
    expect(lakeSpots(midWithRound2('3570', 'oxxx')).map(lakeSpotLabel)).toEqual(['1藍2紅，前一局 1 張失敗']);
  });

  it('/模擬 湖N uses the same meaning; an empty bucket says so', () => {
    const bank = fixtureBankWithMid();
    const one = selectLake(bank, 1, () => 0);
    expect(one.ok && bank.games[one.game].id).toMatch(/^M/u);
    expect(selectLake(bank, 2, () => 0)).toEqual({ ok: false, reason: 'no-lake', fails: 2 });
  });
});

describe('DailyQuiz: never interrupts an open question (站長 2026-12-01)', () => {
  const dcReq = (userId: string): SimRequest => ({ platform: 'discord', chatId: 'CH1', userId, shared: true });

  it('waits while a player question is open; comes on the next tick after /公布', async () => {
    const e = engine();
    const quiz = new DailyQuiz(() => e, () => CFG, () => AT_1130);
    const sent: string[] = [];
    const send = async (_ch: string, text: string): Promise<boolean> => { sent.push(text); return true; };
    expect(await say(e, '/模擬', dcReq('U1'))).toBeTruthy();
    expect(await quiz.discordTick(send)).toBe(0);
    expect(await quiz.discordTick(send)).toBe(0); // 還開著
    expect(await say(e, '/公布', dcReq('U1'))).toContain('公布');
    expect(await quiz.discordTick(send)).toBe(1);
    expect(sent[0]).toMatch(/^🧠 每日思考題（11:00・湖中（前一局 0 張失敗，湖誰））/u);
    expect(sent[0]).toContain('1藍1紅，前一局 0 張失敗');
  });

  it('an earlier daily question is not overwritten; after /公布 only the current slot comes, no backlog', async () => {
    let clock = taipei('11:30');
    const e = engine({ now: () => clock });
    const quiz = new DailyQuiz(() => e, () => CFG, () => clock);
    const sent: string[] = [];
    const send = async (_ch: string, text: string): Promise<boolean> => { sent.push(text); return true; };
    expect(await quiz.discordTick(send)).toBe(1);
    const firstId = /【模擬瓦 (\S+?)】/u.exec(sent[0])?.[1] ?? 'missing';
    clock = taipei('15:30'); // 15:00 的 2-5 到了，11:00 那題還沒公布
    expect(await quiz.discordTick(send)).toBe(0);
    expect(await e.startQuiz({ platform: 'discord', chatId: 'CH1' }, { midRound: 2 }, { key: 'x', label: 'x' })).toBeNull();
    clock = taipei('19:30'); // 19:00 也到了，還是沒公布
    expect(await quiz.discordTick(send)).toBe(0);
    const reveal = (await say(e, '/公布', dcReq('U9'))) ?? '';
    expect(reveal).toContain(firstId); // 公布的是原本 11:00 那一題（湖中題），不是被 15:00 的 2-5 蓋掉
    expect(reveal).toMatch(/真人：\d家 湖 \d家/u);
    clock = taipei('19:31');
    expect(await quiz.discordTick(send)).toBe(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatch(/^🧠 每日思考題（19:00・湖中/u); // 不補 15:00 那題
    expect(await quiz.discordTick(send)).toBe(0);
  });

  it('a lake slot whose card count has no spot in the bank falls back to any lake', async () => {
    const clock = taipei('19:30'); // 2026-11-30 19:00 = 前一局 1 張失敗；fixtureBank 只有 0 張的
    const quiz = new DailyQuiz(() => engine({}, clock), () => CFG, () => clock);
    expect(currentQuizSlot(clock, CFG)?.label).toBe('19:00・湖中（前一局 1 張失敗，湖誰）');
    const r = await quiz.startFor('CH1');
    expect(r?.text).toMatch(/^🧠 每日思考題（19:00・湖中（湖誰））/u);
    expect(r?.text).toContain('1藍1紅，前一局 0 張失敗');
  });

  it('SIM_DAILY_QUIZ_IDLE_HOURS: a question nobody touched for that long stops blocking (unset = always blocks)', async () => {
    expect(dailyQuizConfig({}).idleMs).toBeUndefined();
    expect(dailyQuizConfig({ SIM_DAILY_QUIZ_IDLE_HOURS: '6' }).idleMs).toBe(6 * 3_600_000);
    expect(dailyQuizConfig({ SIM_DAILY_QUIZ_IDLE_HOURS: '0' }).idleMs).toBeUndefined();
    let clock = taipei('07:30', '2026-11-29');
    const e = engine({ now: () => clock });
    await say(e, '/模擬', dcReq('U1'));
    clock = AT_1130; // 隔天 11:30，那題一天多沒人動
    expect(await new DailyQuiz(() => e, () => CFG, () => clock).startFor('CH1')).toBeNull();
    expect(await new DailyQuiz(() => e, () => ({ ...CFG, idleMs: 6 * 3_600_000 }), () => clock).startFor('CH1')).not.toBeNull();
  });
});

describe('DailyQuiz: one question per channel per slot; revealed with extra knights', () => {
  it('the tick posts once; an unsent post is retried; reveal lists the knights that differ', async () => {
    const seatOf: Record<string, number> = { 'knight-ed-01': 5, 'knight-x': 3, 'knight-y': 7 };
    const e = engine({
      aiPicks: async (_g, _s, point, knightId) => ({
        kind: point.kind === 'lake' ? 'lake' : 'team', picks: [{ seats: [knightId ? seatOf[knightId] : 3], p: 1 }], others: 0, samples: 1,
        ...(knightId ? { knight: knightId === 'knight-ed-01' ? 'AI騎士_ED' : `AI騎士_${knightId}` } : {}),
      }),
      revealKnights: () => ['knight-ed-01', 'knight-x', 'knight-y'],
    });
    const quiz = new DailyQuiz(() => e, () => CFG, () => AT_1130);
    expect(await quiz.startFor('CH-other')).toBeNull();
    const sent: string[] = [];
    expect(await quiz.discordTick(async () => false)).toBe(0); // 沒送出去 → 下一分鐘再試
    expect(await quiz.discordTick(async (_ch, text) => { sent.push(text); return true; })).toBe(1);
    expect(sent[0]).toMatch(/^🧠 每日思考題（11:00・湖中/u);
    expect(sent[0]).toContain('為什麼');
    expect(await quiz.discordTick(async () => true)).toBe(0);
    // 頻道裡任何人直接作答（代答最新的一題）
    const req: SimRequest = { platform: 'discord', chatId: 'CH1', userId: 'U5', shared: true };
    await say(e, '/湖 2 因為他一直洗', req);
    const reveal = (await say(e, '/公布', req)) ?? '';
    expect(reveal).toContain('AI騎士 會湖：3家');
    expect(reveal).toContain('AI騎士_ED 會湖：5家');
    expect(reveal).toContain('AI騎士_knight-y 會湖：7家');
    expect(reveal).not.toContain('AI騎士_knight-x'); // 跟百科一樣（3家），有兩位不一樣的就不列它
  });
});

describe('persistence keeps lake, quiz slot and reasons', () => {
  it('round-trips the new fields', () => {
    const raw = {
      key: 'line:a:*', chatKey: 'line:a', exerciseId: 'W0000-L1', gameId: 'W0000', seat: 10, role: 'loyal', decision: 3, cursor: 12, version: 2,
      startedAt: 1, lastActiveAt: 2, phase: 'answered', answers: [[3, [{ team: [1, 2, 3], coAnswer: false, why: 'x' }]]],
      kills: [{ target: 4, coAnswer: true, by: 'h', why: '理由' }], lake: 0, quiz: '2026-11-30#1',
    };
    const s = parseStoredSession(raw)!;
    expect(s).toMatchObject({ lake: 0, quiz: '2026-11-30#1', kills: [{ target: 4, why: '理由' }] });
    expect(s.answers.get(3)?.[0].why).toBe('x');
    expect(parseStoredSession({ ...raw, lake: 9 })).toBeNull();
    expect(whyRowsOf(BANK.games[0], s, 5).map((r) => r.answer)).toEqual(['4家', '123']);
  });
});

describe('DailyQuiz: comes the moment the open question ends (站長 2026-12-01「不可能 因為有人開題你才會出題」)', () => {
  const dcReq = (userId: string): SimRequest => ({ platform: 'discord', chatId: 'CH1', userId, shared: true });

  it('right after /公布 or /結束 in a daily channel the pending quiz is posted (no waiting for the tick)', async () => {
    const e = engine();
    const quiz = new DailyQuiz(() => e, () => CFG, () => AT_1130);
    await say(e, '/模擬', dcReq('U1'));
    expect(await quiz.discordTick(async () => true)).toBe(0); // 開著
    const sent: string[] = [];
    const post = async (text: string): Promise<boolean> => { sent.push(text); return true; };
    await say(e, '/結束', dcReq('U1'));
    expect(await quiz.discordAfterClose('CH1', post)).toBe(true);
    expect(sent[0]).toMatch(/^🧠 每日思考題（11:00/u);
    expect(await quiz.discordAfterClose('CH1', post)).toBe(false); // 出過了
    expect(await quiz.discordTick(async () => true)).toBe(0);
    expect(await quiz.discordAfterClose('CH-other', post)).toBe(false);
  });

  it('another question still open in the channel → nothing, even on a reveal', async () => {
    const e = engine();
    const quiz = new DailyQuiz(() => e, () => CFG, () => AT_1130);
    await say(e, '/模擬', dcReq('U1'));
    await say(e, '/模擬', dcReq('U2'));
    await say(e, '/公布', dcReq('U1'));
    expect(await quiz.discordAfterClose('CH1', async () => true)).toBe(false);
  });
});

describe('every reveal compares 百科 with two other AI騎士 (站長 2026-12-01)', () => {
  const pick = (seats: number[], knight?: string): AiPicks => ({ kind: 'team', picks: [{ seats, p: 1 }], others: 0, samples: 8, ...(knight ? { knight } : {}) });
  /** 每位騎士派什麼（沒列的 = 跟百科一樣 135）。 */
  const picker = (teams: Record<string, number[]>, calls: string[] = []) =>
    async (_g: unknown, _s: number, _p: unknown, knightId?: string): Promise<AiPicks> => {
      calls.push(knightId ?? 'baike');
      return pick(knightId ? teams[knightId] ?? [1, 3, 5] : [1, 3, 5], knightId ? `AI騎士_${knightId}` : undefined);
    };
  const ids = Array.from({ length: 10 }, (_, i) => `k${i}`);
  const knightLines = (text: string): string[] => text.split('\n').filter((l) => l.startsWith('AI騎士'));
  const req: SimRequest = { platform: 'line', chatId: 'C-k', userId: 'U-k' };

  it('chooseRevealKnights: all the same → none; one differs → it plus one more; two different → those two', () => {
    const b = pick([1, 3, 5]);
    expect(chooseRevealKnights(b, [pick([1, 3, 5], 'a'), pick([1, 3, 5], 'b')])).toEqual([]);
    expect(chooseRevealKnights(b, [pick([1, 3, 5], 'a'), pick([1, 4, 5], 'b')]).map((k) => k.knight)).toEqual(['b', 'a']);
    expect(chooseRevealKnights(b, [pick([1, 4, 5], 'a'), pick([1, 4, 5], 'b'), pick([2, 4, 5], 'c')]).map((k) => k.knight)).toEqual(['a', 'c']);
  });

  it('a player-opened question: all knights agree → only 百科; the scan stops at the cap', async () => {
    const calls: string[] = [];
    const e = engine({ aiPicks: picker({}, calls), revealKnights: () => ids });
    await say(e, '/模擬 題 W0000-4', req);
    const lines = knightLines((await say(e, '/公布', req)) ?? '');
    expect(lines).toEqual(['AI騎士 會派：135']);
    expect(calls).toEqual(['baike', ...ids.slice(0, REVEAL_KNIGHT_SCAN_MAX)]);
  });

  it('a player-opened question: disagreement → 百科 plus two knights with different decisions; stops once found', async () => {
    const calls: string[] = [];
    const e = engine({ aiPicks: picker({ k1: [1, 4, 5], k2: [1, 4, 5], k3: [2, 4, 6] }, calls), revealKnights: () => ids });
    await say(e, '/模擬 題 W0000-4', req);
    const lines = knightLines((await say(e, '/公布', req)) ?? '');
    expect(lines).toEqual(['AI騎士 會派：135', 'AI騎士_k1 會派：145', 'AI騎士_k3 會派：246']);
    expect(calls).toEqual(['baike', 'k0', 'k1', 'k2', 'k3']);
  });

  it('the daily question gets the same treatment', async () => {
    const e = engine({ aiPicks: picker({ k4: [1, 4, 5] }), revealKnights: () => ids });
    const quiz = new DailyQuiz(() => e, () => CFG, () => AT_1130);
    (await quiz.startFor('CH1'))!.commit();
    const r = (await say(e, '/公布', { platform: 'discord', chatId: 'CH1', userId: 'U1', shared: true })) ?? '';
    // 湖中題，假的騎士回的是隊伍 → 照樣比第一選擇；k4 不一樣，再補一位一樣的湊兩位。
    expect(knightLines(r)).toEqual(['AI騎士 會派：135', 'AI騎士_k4 會派：145', 'AI騎士_k0 會派：135']);
  });

  it('/公布 藿藿: the asked knight first, then 百科 and the comparison', async () => {
    const e = engine({ aiPicks: picker({ k1: [1, 4, 5], k2: [2, 4, 6] }), revealKnights: () => ids });
    await say(e, '/模擬 題 W0000-4', req);
    const lines = knightLines((await say(e, '/公布 藿藿', req)) ?? '');
    expect(lines[0]).toBe('AI騎士_knight-885468a3-01 會派：135');
    expect(lines.slice(1)).toEqual(['AI騎士 會派：135', 'AI騎士_k1 會派：145', 'AI騎士_k2 會派：246']);
  });
});
