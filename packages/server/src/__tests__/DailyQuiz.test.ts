/**
 * 每日思考題、湖中題、作答寫為什麼（站長 2026-11-27）。題庫是編的（fixtures/simGames.ts）。
 * 2026-12-01：每日題不打斷開著的題目；湖中題不出藍已經兩次成功的湖、分組看前一局幾張失敗牌。
 * fixtureBank 裡能出的湖只有百科那局第 2 局之後那一次（1藍1紅，前一局 0 張失敗）；有 3-5 的那局兩次湖都是前一局 1 張失敗。
 */
import { describe, expect, it } from 'vitest';
import { clipWhy, parseSimCommand, SIM_WHY_MAX } from '../bots/simulation/commands';
import { currentQuizSlot, DailyQuiz, dailyQuizConfig, slotSpec, type DailyQuizConfig } from '../bots/simulation/dailyQuiz';
import { lakeSpotLabel, lakeSpots, selectLake, validLakeTargets } from '../bots/simulation/lakeQuiz';
import { parseStoredSession } from '../bots/simulation/persist';
import { SimEngine, whyRowsOf, type SimRequest, type SimWhyRow } from '../bots/simulation/session';
import { whyRowCells } from '../bots/simulation/answerLog';
import { fixtureBank, fixtureBankWithMid, GAME_MID_TEXT, GAME_WIKI_CFG, midRow, parsedGame, shortRow, simRow, wikiRow } from './fixtures/simGames';

const BANK = fixtureBank();
/** 台北 2026-11-30 11:30。 */
const AT_1130 = Date.parse('2026-11-30T03:30:00Z');

function engine(opts: Partial<ConstructorParameters<typeof SimEngine>[0]> = {}, now = AT_1130): SimEngine {
  return new SimEngine({ bank: async () => BANK, now: () => now, random: () => () => 0, rateLimit: { windowMs: 1, max: 1_000_000 }, ...opts });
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

const CFG: DailyQuizConfig = { enabled: true, times: [420, 660, 900, 1140], lineGroupIds: new Set(['Cgroup']), discordChannelIds: new Set(['CH1']), knights: ['knight-ed-01'] };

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
    expect(dailyQuizConfig({ LOBBY_MIRROR_LINE_GROUP_ID: 'Cm', SIM_LINE_GROUP_IDS: 'Cp' }).lineGroupIds).toEqual(new Set(['Cp', 'Cm']));
    expect(dailyQuizConfig({ SIM_DAILY_QUIZ_KNIGHTS: 'ED,藿藿' }).knights).toEqual(['knight-ed-01', 'knight-885468a3-01']);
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
  const lineReq = (userId: string): SimRequest => ({ platform: 'line', chatId: 'Cgroup', userId, shared: true });
  const dcReq = (userId: string): SimRequest => ({ platform: 'discord', chatId: 'CH1', userId, shared: true });

  it('LINE: waits while a player question is open, and on a sim-command message; comes on the next message after /公布', async () => {
    const e = engine();
    const quiz = new DailyQuiz(() => e, () => CFG, () => AT_1130);
    expect(await say(e, '/模擬', lineReq('U1'))).toBeTruthy();
    expect(await quiz.lineReplies('Cgroup')).toEqual([]);
    expect(await quiz.lineReplies('Cgroup')).toEqual([]); // 還開著：每一則都不附
    expect(await say(e, '/公布', lineReq('U1'))).toContain('公布');
    expect(await quiz.lineReplies('Cgroup', true)).toEqual([]); // 這則本身是模擬瓦指令
    const next = await quiz.lineReplies('Cgroup');
    expect(next).toHaveLength(1);
    expect(next[0].text).toMatch(/^🧠 每日思考題（11:00・湖中（前一局 0 張失敗，湖誰））/u);
    expect(next[0].text).toContain('1藍1紅，前一局 0 張失敗');
  });

  it('Discord: an earlier daily question is not overwritten; after /公布 only the current slot comes, no backlog', async () => {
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
    const r = await quiz.lineReplies('Cgroup');
    expect(r).toHaveLength(1);
    expect(r[0].text).toMatch(/^🧠 每日思考題（19:00・湖中（湖誰））/u);
    expect(r[0].text).toContain('1藍1紅，前一局 0 張失敗');
  });

  it('SIM_DAILY_QUIZ_IDLE_HOURS: a question nobody touched for that long stops blocking (unset = always blocks)', async () => {
    expect(dailyQuizConfig({}).idleMs).toBeUndefined();
    expect(dailyQuizConfig({ SIM_DAILY_QUIZ_IDLE_HOURS: '6' }).idleMs).toBe(6 * 3_600_000);
    expect(dailyQuizConfig({ SIM_DAILY_QUIZ_IDLE_HOURS: '0' }).idleMs).toBeUndefined();
    let clock = taipei('07:30', '2026-11-29');
    const e = engine({ now: () => clock });
    await say(e, '/模擬', lineReq('U1'));
    clock = AT_1130; // 隔天 11:30，那題一天多沒人動
    expect(await new DailyQuiz(() => e, () => CFG, () => clock).lineReplies('Cgroup')).toEqual([]);
    expect(await new DailyQuiz(() => e, () => ({ ...CFG, idleMs: 6 * 3_600_000 }), () => clock).lineReplies('Cgroup')).toHaveLength(1);
  });
});

describe('DailyQuiz: one question per chat per slot; revealed with extra knights', () => {
  it('LINE: the first message after the slot gets the question; delivered once; reveal lists 2 knights', async () => {
    const e = engine({ aiPicks: async (_g, _s, point, knightId) => ({ kind: point.kind === 'lake' ? 'lake' : 'team', picks: [{ seats: [3], p: 1 }], others: 0, samples: 1, ...(knightId ? { knight: 'AI騎士_ED' } : {}) }), quizKnights: () => ['knight-ed-01'] });
    const quiz = new DailyQuiz(() => e, () => CFG, () => AT_1130);
    expect(await quiz.lineReplies('Cother')).toEqual([]);
    const first = await quiz.lineReplies('Cgroup');
    expect(first).toHaveLength(1);
    expect(first[0].text).toMatch(/^🧠 每日思考題（11:00・湖中/u);
    expect(first[0].text).toContain('為什麼');
    first[0].failed(); // 沒送出去 → 下一則訊息再試
    const again = await quiz.lineReplies('Cgroup');
    expect(again).toHaveLength(1);
    again[0].delivered();
    expect(await quiz.lineReplies('Cgroup')).toEqual([]);
    // 群組裡任何人直接作答（代答最新的一題）
    const req: SimRequest = { platform: 'line', chatId: 'Cgroup', userId: 'U5', shared: true };
    await say(e, '/湖 2 因為他一直洗', req);
    const reveal = (await say(e, '/公布', req)) ?? '';
    expect(reveal).toContain('AI騎士 會湖');
    expect(reveal).toContain('AI騎士_ED 會湖');
  });

  it('Discord: posts on the tick, once', async () => {
    const e = engine();
    const quiz = new DailyQuiz(() => e, () => CFG, () => AT_1130);
    const sent: string[] = [];
    expect(await quiz.discordTick(async (ch, text) => { sent.push(`${ch}:${text.slice(0, 8)}`); return true; })).toBe(1);
    expect(await quiz.discordTick(async () => true)).toBe(0);
    expect(sent).toHaveLength(1);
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
