/**
 * 每日思考題、湖中題、作答寫為什麼（站長 2026-11-27）。題庫是編的（fixtures/simGames.ts：每局兩次湖，湖之前都是一次任務失敗）。
 */
import { describe, expect, it } from 'vitest';
import { clipWhy, parseSimCommand, SIM_WHY_MAX } from '../bots/simulation/commands';
import { currentQuizSlot, DailyQuiz, dailyQuizConfig, slotSpec, type DailyQuizConfig } from '../bots/simulation/dailyQuiz';
import { selectLake, validLakeTargets } from '../bots/simulation/lakeQuiz';
import { parseStoredSession } from '../bots/simulation/persist';
import { SimEngine, whyRowsOf, type SimRequest, type SimWhyRow } from '../bots/simulation/session';
import { whyRowCells } from '../bots/simulation/answerLog';
import { fixtureBank } from './fixtures/simGames';

const BANK = fixtureBank();
/** 台北 2026-11-30 11:30。 */
const AT_1130 = Date.parse('2026-11-30T03:30:00Z');

function engine(opts: Partial<ConstructorParameters<typeof SimEngine>[0]> = {}, now = AT_1130): SimEngine {
  return new SimEngine({ bank: async () => BANK, now: () => now, random: () => () => 0, rateLimit: { windowMs: 1, max: 1_000_000 }, ...opts });
}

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
    expect([...(clipWhy('x'.repeat(500)) ?? '')]).toHaveLength(SIM_WHY_MAX);
  });
});

describe('slots: 07/11/15/19 Taipei, even = 2-5, odd = lake with the fail count rotating', () => {
  it('picks the latest slot reached today; none before 07:00; env switch and times', () => {
    expect(currentQuizSlot(Date.parse('2026-11-29T22:59:00Z'), CFG)).toBeNull(); // 06:59
    const s = currentQuizSlot(AT_1130, CFG)!;
    expect(s.key).toBe('2026-11-30#1');
    expect('lake' in s.spec).toBe(true);
    expect(s.label).toContain('11:00');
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
    const start = (await say(e, '/模擬 湖1', owner)) ?? '';
    expect(start).toMatch(/湖中女神在你手上（前面一次任務失敗），要湖誰？/u);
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
    expect(rows[0]).toMatchObject({ answer: '3家', why: '他第一局怪', kind: '湖（前面一次任務失敗）', quiz: '' });
    expect(whyRowCells(rows[0])).toHaveLength(8);
  });

  it('a seat that held the lake before (or yourself) is refused', () => {
    expect(selectLake({ games: [] }, 0, () => 0)).toEqual({ ok: false, reason: 'no-lake', fails: 0 });
    const pick = selectLake(BANK, 1, () => 0.99);
    expect(pick.ok).toBe(true);
    if (!pick.ok) return;
    const game = BANK.games[pick.game];
    const valid = validLakeTargets(game, pick.lake!);
    expect(valid).not.toContain(pick.seat);
    expect(valid).not.toContain(10);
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
