/**
 * 2-5＋湖（lakeBranches.ts，2026-12-09 站長回報：2-5＋湖中只出到 2-5 的派隊就結束）。題庫是編的（fixtures/simGames.ts）：
 *   - 百科那局（W…）：第 1 局失敗，0家（忠臣）2-5 派 1460、第 2 局 0 張失敗，0家 湖 4家 說好人；
 *   - 有 3-5 的那局（M…）：第 1 局成功，0家（忠臣）2-5 派 1450、第 2 局 1 張失敗，0家 湖 4家 說好人。
 * 紅 3 5 7 9（刺7 娜5 德3 奧9 派2 梅1）。
 */
import { describe, expect, it } from 'vitest';
import { parseBranchPicks, parseBranchWord, parseSimCommand } from '../bots/simulation/commands';
import { simCommandFromInteraction } from '../bots/simulation/discordCommand';
import { COMMANDS, SIM_OPTIONS } from '../bots/discord/config';
import { branchGame, branchKindLabel, branchOptions, branchTargets, lakeBranchApplies } from '../bots/simulation/lakeBranches';
import { firstLakeFact, lakeHumanAggFor } from '../bots/simulation/human';
import { parseStoredSession, snapshotFromFile, snapshotToFileText } from '../bots/simulation/persist';
import { SimEngine, whyRowsOf, type SimRequest, type SimSession, type SimWhyRow, type SimChoiceRow } from '../bots/simulation/session';
import { decisionObservation, type AiPickPoint, type AiPicks } from '../bots/simulation/aiRead';
import { seatId } from '../ai/benchmark/replayObservation';
import type { SimGame } from '../bots/simulation/scenario';
import { GAME_MID_TEXT, fixtureBank, fixtureBankWithMid, midRow, parsedGame, simRow } from './fixtures/simGames';

const BANK = fixtureBankWithMid();
const AT = Date.parse('2026-12-09T03:30:00Z');

/** M0000 這一局（2-5 = 第 2 局第 5 次，0家 派 1450）。 */
const MID = BANK.games[BANK.byId.get('M0000') as number];
const MID_25 = MID.proposals.find((p) => p.round === 2 && p.attempt === 5)!.globalIndex;

interface AiCall { game: SimGame; seat: number; point: AiPickPoint }

function engine(opts: Partial<ConstructorParameters<typeof SimEngine>[0]> = {}): SimEngine {
  return new SimEngine({ bank: async () => BANK, now: () => AT, random: () => () => 0, avoidRecent: false, rateLimit: { windowMs: 1, max: 1_000_000 }, ...opts });
}

async function say(e: SimEngine, text: string, req: SimRequest): Promise<string | null> {
  const cmd = parseSimCommand(text);
  if (!cmd) return null;
  const r = await e.handle(cmd, req);
  if (!r) return null;
  r.commit();
  return r.text;
}

/** 假的 AI騎士：湖中題那一刻一律湖 `seat`，記下被叫的參數。 */
function fakeAi(calls: AiCall[], seat = 4): NonNullable<ConstructorParameters<typeof SimEngine>[0]['aiPicks']> {
  return async (game, s, point): Promise<AiPicks | null> => {
    calls.push({ game, seat: s, point });
    if (point.kind === 'lake') return { kind: 'lake', picks: [{ seats: [seat], p: 1 }], others: 0, samples: 8 };
    if (point.kind === 'team_select') return { kind: 'team', picks: [{ seats: [1, 4, 5, 10], p: 1 }], others: 0, samples: 8 };
    return null;
  };
}

describe('parsing /湖 with a result (LINE text, Discord options)', () => {
  it('reads one or more "result seat" pairs, then a why; plain /湖 is unchanged', () => {
    expect(parseSimCommand('/湖 全藍 3 他第一局怪')).toEqual({ kind: 'lake', seat: 3, branches: [{ fails: 0, seat: 3 }], why: '他第一局怪' });
    expect(parseSimCommand('/湖 1失敗 5 2失敗 7')).toEqual({ kind: 'lake', seat: 5, branches: [{ fails: 1, seat: 5 }, { fails: 2, seat: 7 }] });
    expect(parseSimCommand('/湖 兩張湖0、一張失敗:4 因為…')).toEqual({ kind: 'lake', seat: 4, branches: [{ fails: 1, seat: 4 }, { fails: 2, seat: 10 }], why: '因為...' });
    expect(parseSimCommand('／湖 0張失敗 9家')).toEqual({ kind: 'lake', seat: 9, branches: [{ fails: 0, seat: 9 }] });
    // 舊寫法照舊；`/湖 0 3` 不是分支（沒有「張／失敗」）。
    expect(parseSimCommand('/湖 7 他投票很怪')).toEqual({ kind: 'lake', seat: 7, why: '他投票很怪' });
    expect(parseSimCommand('/湖 0 3')).toMatchObject({ kind: 'usage', command: 'lake' });
    expect(parseSimCommand('/湖 全藍')).toBeNull();
    expect(parseBranchWord('1')).toBeNull();
    expect(parseBranchWord('兩張')).toBe(2);
    expect(parseBranchWord('沒失敗')).toBe(0);
    expect(parseBranchPicks('3 全藍')).toBeNull();
  });

  it('Discord: /湖 結果:… → the same branch command', () => {
    const it1 = (o: Record<string, string | number>) => simCommandFromInteraction({
      commandName: COMMANDS.SIM_LAKE,
      options: {
        getString: (name: string) => (o[name] === undefined ? null : String(o[name])),
        getInteger: (name: string) => (o[name] === undefined ? null : Number(o[name])),
      },
    } as never);
    expect(it1({ [SIM_OPTIONS.SEAT]: 3, [SIM_OPTIONS.RESULT]: '1' })).toEqual({ kind: 'lake', seat: 3, branches: [{ fails: 1, seat: 3 }] });
    expect(it1({ [SIM_OPTIONS.SEAT]: 0, [SIM_OPTIONS.RESULT]: '0', [SIM_OPTIONS.WHY]: '隊外最可疑' })).toEqual({ kind: 'lake', seat: 10, why: '隊外最可疑', branches: [{ fails: 0, seat: 10 }] });
    expect(it1({ [SIM_OPTIONS.SEAT]: 3 })).toEqual({ kind: 'lake', seat: 3 });
    expect(it1({ [SIM_OPTIONS.SEAT]: 3, [SIM_OPTIONS.RESULT]: '9' })).toEqual({ kind: 'usage', command: 'lake' });
  });
});

describe('which exercises get the lake step, and which results can happen', () => {
  it('only the 2-5 whose leader holds the first lake (0家)', () => {
    expect(lakeBranchApplies(MID, { decision: MID_25, seat: 10 })).toBe(true);
    const r24 = MID.proposals.find((p) => p.round === 2 && p.attempt === 4)!;
    expect(lakeBranchApplies(MID, { decision: r24.globalIndex, seat: r24.leaderSeat })).toBe(false);
    expect(lakeBranchApplies(MID, { decision: MID_25, seat: 10, lake: 0 })).toBe(false);
    expect(lakeBranchApplies({ ...MID, lakes: [] }, { decision: MID_25, seat: 10 })).toBe(false);
    expect(branchTargets()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('all three for a loyal 0家; no 2 張失敗 when the team cannot hold two reds (size, or what you know)', () => {
    expect(branchOptions(MID, 10, MID_25, [1, 4, 5, 10])).toEqual([0, 1, 2]);
    // 隊伍人數不夠：0家 自己是好人，隊上只剩 1 個可能是紅的人。
    expect(branchOptions(MID, 10, MID_25, [4, 10])).toEqual([0, 1]);
    expect(branchOptions(MID, 10, MID_25, [10])).toEqual([0]);
    // 0家 是梅林（看得到 5 7 9）：派的隊上沒有看到的紅，只剩莫德雷德可能在隊上 → 不出 2 張失敗。
    const merlin0 = parsedGame(simRow('T-0100', GAME_MID_TEXT, '753920', '1', '三藍活'));
    const d = merlin0.proposals.find((p) => p.round === 2 && p.attempt === 5)!.globalIndex;
    expect(branchOptions(merlin0, 10, d, [1, 2, 4, 10])).toEqual([0, 1]);
    expect(branchOptions(merlin0, 10, d, [1, 4, 5, 10])).toEqual([0, 1, 2]);
  });

  it('the hypothetical record: your team went, with that many fail cards, 0家 holds the lake (nothing after it)', () => {
    const g = branchGame(MID, MID_25, [2, 6, 8, 10], 2);
    expect(g.id).not.toBe(MID.id);
    expect(g.proposals).toHaveLength(MID_25 + 1);
    expect(g.proposals[MID_25]).toMatchObject({ teamSeats: [2, 6, 8, 10], wentOnMission: true });
    expect(g.quests.map((q) => [q.round, q.failCount, q.failed])).toEqual([[1, 0, false], [2, 2, true]]);
    expect(g.lakes.map((l) => [l.round, l.holderSeat])).toEqual([[2, 10]]);
    const obs = decisionObservation(g, 10, { kind: 'lake', lake: 0 });
    expect(obs.questHistory.at(-1)).toMatchObject({ round: 2, failCount: 2, result: 'fail' });
    expect(obs.lakeHistory).toEqual([]);
    expect(obs.voteHistory.at(-1)?.team).toEqual([2, 6, 8, 10].map(seatId));
  });

  it('同處境真人: first lakes grouped by (0家 role, fail cards), without this game', () => {
    expect(firstLakeFact(MID)).toEqual({ key: 'loyal|1', inTeam: true, red: false });
    // 3 局 M 裡拿掉這一局 → 2；百科那局 25 份都是 0 張失敗。
    expect(lakeHumanAggFor(BANK.games, MID, 'loyal', 1).agg).toEqual({ n: 2, inTeam: 2, red: 0 });
    expect(lakeHumanAggFor(BANK.games, MID, 'loyal', 0).agg.n).toBe(25);
    expect(lakeHumanAggFor(BANK.games, MID, 'loyal', 2).agg.n).toBe(0);
  });
});

describe('end to end: 1 對 1 (LINE)', () => {
  it('after /派 asks the three results, takes each, reveals yours + AI + humans + the real game, and records every pick', async () => {
    const rows: SimWhyRow[] = [];
    const choices: SimChoiceRow[] = [];
    const calls: AiCall[] = [];
    const e = engine({ answerSink: (r) => rows.push(...r), choiceSink: (r) => choices.push(...r), aiPicks: fakeAi(calls), aiLakeReason: () => ({ good: true, redShare: 0.6 }) });
    const me: SimRequest = { platform: 'line', chatId: 'U1', userId: 'U1' };
    const start = (await say(e, '/模擬 M0000 2-5', me)) ?? '';
    expect(start).toContain('【模擬瓦 M0000-2-5】');
    expect(start).toContain('這題是 2-5＋湖');
    expect(await say(e, '/湖 全藍 3', me)).toContain('先 /派 2-5 的隊伍');
    const proposed = (await say(e, '/派 1450', me)) ?? '';
    expect(proposed).toContain('接著 2-5＋湖：你派的 1450 出任務');
    expect(proposed).toContain('全藍：/湖 全藍 座位 為什麼');
    expect(proposed).toContain('1 失敗：/湖 1失敗 座位 為什麼');
    expect(proposed).toContain('2 失敗：/湖 2失敗 座位 為什麼');
    expect(proposed).toContain('事後才知道');
    expect(await say(e, '/湖 3', me)).toContain('這題是 2-5＋湖');
    expect(await say(e, '/湖 全藍 0', me)).toContain('不能湖自己');
    const one = (await say(e, '/湖 全藍 3 隊外最可疑', me)) ?? '';
    expect(one).toContain('2-5＋湖（派 1450）：全藍湖 3家');
    expect(one).toContain('還沒答：1 失敗、2 失敗');
    const rest = (await say(e, '/湖 1失敗 4 2失敗 5', me)) ?? '';
    expect(rest).toContain('三種結果都答了');
    const reveal = (await say(e, '/公布', me)) ?? '';
    expect(reveal).toContain('【2-5＋湖：第 2 局結束後 0家 拿首湖】');
    expect(reveal).toContain('你（派 1450）：全藍 3家（紅）｜1 失敗 4家（好人）｜2 失敗 5家（紅）');
    expect(reveal).toContain('AI騎士（派 1450）會湖：全藍 4家（估紅 60%）｜1 失敗 4家（估紅 60%）｜2 失敗 4家（估紅 60%）');
    expect(reveal).toMatch(/同處境真人（0家・忠臣 的首湖[^）]*）：全藍（n=25，樣本少）湖隊內 \d+%・湖到紅 \d+%｜1 失敗（n=2，樣本少）湖隊內 100%・湖到紅 0%｜2 失敗 沒有樣本/u);
    expect(reveal).toContain('真人這一局：派 1450，第 2 局 1 張失敗；0家 湖 4家，說是好人（其實是好人）');
    // AI騎士 照每個分支的假想紀錄算（湖中題同一個解法），種子跟真的那一局分開。
    const lakeCalls = calls.filter((c) => c.point.kind === 'lake');
    expect(lakeCalls.map((c) => [c.seat, c.game.quests.at(-1)?.failCount, c.game.proposals.at(-1)?.teamSeats.join('')])).toEqual([[10, 0, '14510'], [10, 1, '14510'], [10, 2, '14510']]);
    expect(lakeCalls.every((c) => c.game.id.startsWith('M0000~'))).toBe(true);
    // 每一個選擇都記（作答紀錄 choiceSink，#504；沒寫為什麼也記），題型分得開；真人那一欄只有跟真人同一個結果（1 失敗）的那一列有。
    const branchChoices = choices.filter((r) => r.kind.startsWith('2-5＋湖'));
    expect(branchChoices.map((r) => [r.kind, r.answer, r.why, r.real, r.sameAsReal, r.type])).toEqual([
      ['2-5＋湖（全藍）', '3家（派 1450）', '隊外最可疑', '', undefined, '作答'],
      ['2-5＋湖（1 失敗）', '4家（派 1450）', '', '4家', true, '作答'],
      ['2-5＋湖（2 失敗）', '5家（派 1450）', '', '', undefined, '作答'],
    ]);
    expect(branchChoices.every((r) => r.exerciseId === 'M0000-2-5' && r.seat === 10 && r.platform === 'line')).toBe(true);
    // 「為什麼」那一份（answerSink）跟其他答案一樣只收有寫理由的。
    const branchRows = rows.filter((r) => r.kind.startsWith('2-5＋湖'));
    expect(branchRows.map((r) => [r.kind, r.answer, r.why])).toEqual([['2-5＋湖（全藍）', '3家（派 1450）', '隊外最可疑']]);
    expect(branchRows.every((r) => r.exerciseId === 'M0000-2-5' && r.seat === 10)).toBe(true);
  });

  it('a red-proof team gets no 2 張失敗 question, and answering it is refused', async () => {
    // 0家 是梅林的同一局（看得到 5 7 9）：派 1240 時隊上可能是紅的只有莫德雷德。
    const merlinBank = fixtureBank();
    const merlin0 = parsedGame(simRow('T-0100', GAME_MID_TEXT, '753920', '1', '三藍活'));
    const g = { ...merlin0, id: 'Q0000' } as SimGame;
    const bank = { ...merlinBank, games: [...merlinBank.games, g], byId: new Map([...merlinBank.byId, ['Q0000', merlinBank.games.length]]) };
    const e2 = engine({ bank: async () => bank });
    const m: SimRequest = { platform: 'line', chatId: 'U3', userId: 'U3' };
    expect(await say(e2, '/模擬 Q0000 2-5', m)).toContain('這題是 2-5＋湖');
    const p2 = (await say(e2, '/派 1240', m)) ?? '';
    expect(p2).not.toContain('2 失敗：');
    expect(p2).toContain('這一隊出不了 2 張失敗');
    expect(await say(e2, '/湖 2失敗 3', m)).toContain('出不了 2 張失敗');
    // 一行寫三組：能收的照收，出不了的那一組另外講。
    const mixed = (await say(e2, '/湖 全藍 3 1失敗 4 2失敗 5', m)) ?? '';
    expect(mixed).toContain('全藍湖 3家、1 失敗湖 4家');
    expect(mixed).toContain('（沒收：照你知道的，你派的 1240 出不了 2 張失敗');
    expect(mixed).toContain('可能的結果都答了');
  });

  it('other exercises: a lake quiz refuses a result; a non-2-5 proposal still says it is not a lake quiz', async () => {
    const e = engine();
    const me: SimRequest = { platform: 'line', chatId: 'U4', userId: 'U4' };
    await say(e, '/模擬 M0000 2-4', me);
    expect(await say(e, '/湖 全藍 3', me)).toContain('不是湖中題');
    await say(e, '/模擬 M0000 L1', me);
    expect(await say(e, '/湖 全藍 3', me)).toContain('不是 2-5＋湖');
    expect(await say(e, '/湖 3', me)).toContain('你湖 3家');
  });
});

describe('end to end: group (LINE ack only, Discord private replies)', () => {
  it('LINE group: acks without echoing, everyone listed at /公布, AI for each team', async () => {
    const calls: AiCall[] = [];
    const e = engine({ aiPicks: fakeAi(calls, 7) });
    const a: SimRequest = { platform: 'line', chatId: 'G1', userId: 'A', shared: true };
    const b: SimRequest = { ...a, userId: 'B' };
    await say(e, '/模擬 M0000 2-5', a);
    const ackA = (await say(e, '/派 1450', a)) ?? '';
    expect(ackA).toContain('收到');
    expect(ackA).toContain('接著 2-5＋湖');
    expect(ackA).not.toContain('事後才知道');
    await say(e, '/派 2680', b);
    const ack = (await say(e, '/湖 全藍 3 因為…', a)) ?? '';
    expect(ack).toContain('收到 2-5＋湖（第 1 位作答：全藍）');
    expect(ack).not.toContain('3家');
    await say(e, '/湖 1失敗 2', b);
    const reveal = (await say(e, '/公布', a)) ?? '';
    expect(reveal).toContain('第1位（派 1450）：全藍 3家（紅）');
    expect(reveal).toContain('第2位（派 2680）：1 失敗 2家（好人）');
    expect(reveal).toContain('AI騎士（派 1450）會湖：');
    expect(reveal).toContain('AI騎士（派 2680）會湖：');
  });

  it('Discord: the prompt uses the slash option names', async () => {
    const e = engine();
    const d: SimRequest = { platform: 'discord', chatId: 'CH9', userId: 'D1', shared: true, privateReply: true, explicit: true };
    await say(e, '/模擬 M0000 2-5', d);
    const proposed = (await say(e, '/派 1450', d)) ?? '';
    expect(proposed).toContain(`/${COMMANDS.SIM_LAKE} ${SIM_OPTIONS.RESULT}:全藍（0 張失敗） ${SIM_OPTIONS.SEAT}:座位`);
    const cmd = simCommandFromInteraction({
      commandName: COMMANDS.SIM_LAKE,
      options: { getString: (n: string) => (n === SIM_OPTIONS.RESULT ? '2' : null), getInteger: () => 9 },
    } as never)!;
    const r = await e.handle(cmd, d);
    r?.commit();
    expect(r?.text).toContain('2 失敗湖 9家');
  });
});

describe('saved exercises: the new field round-trips, old saves still load', () => {
  const base = {
    key: 'line:abc:def', chatKey: 'line:abc', exerciseId: 'M0000-2-5', gameId: 'M0000', seat: 10, role: 'loyal',
    decision: MID_25, cursor: 12, answers: [[MID_25, [{ team: [1, 4, 5, 10], coAnswer: false, by: 'line:u1' }]]],
    phase: 'answered', startedAt: 1, lastActiveAt: 2, version: 3,
  };

  it('reads branchLakes; a save from before this change (no field) reads the same as before', () => {
    const old = parseStoredSession(base);
    expect(old).not.toBeNull();
    expect(old?.branchLakes).toBeUndefined();
    const withBranches = parseStoredSession({ ...base, branchLakes: [{ fails: 2, target: 5, team: [1, 4, 5, 10], coAnswer: false, by: 'line:u1', why: 'x' }] });
    expect(withBranches?.branchLakes).toEqual([{ fails: 2, target: 5, team: [1, 4, 5, 10], coAnswer: false, by: 'line:u1', why: 'x' }]);
    expect(parseStoredSession({ ...base, branchLakes: [{ fails: 3, target: 5, team: [1], coAnswer: false }] })).toBeNull();
  });

  it('the whole file survives a restart with branch answers in it', () => {
    const s = parseStoredSession({ ...base, branchLakes: [{ fails: 0, target: 3, team: [1, 4, 5, 10], coAnswer: false, by: 'line:u1', why: '隊外' }] }) as SimSession;
    const text = snapshotToFileText({ sessions: [s], ended: [], closed: [], noticed: [], events: [] }, 10);
    const back = snapshotFromFile(JSON.parse(text));
    expect(back).not.toBe('version');
    if (back === 'version') return;
    expect(back.dropped).toBe(0);
    expect(back.snapshot.sessions[0].branchLakes).toEqual([{ fails: 0, target: 3, team: [1, 4, 5, 10], coAnswer: false, by: 'line:u1', why: '隊外' }]);
    expect(whyRowsOf(MID, back.snapshot.sessions[0], 5).map((r) => [r.kind, r.answer])).toEqual([[branchKindLabel(0), '3家（派 1450）']]);
  });
});

describe('the mid fixture is what the comments say', () => {
  it('2-5 by 0家, 1 張失敗, lake 0>4', () => {
    const g = parsedGame(midRow());
    const p = g.proposals[MID_25];
    expect([p.round, p.attempt, p.leaderSeat, p.teamSeats.join(',')]).toEqual([2, 5, 10, '1,4,5,10']);
    expect(g.quests.find((q) => q.round === 2)?.failCount).toBe(1);
    expect([g.lakes[0].holderSeat, g.lakes[0].targetSeat]).toEqual([10, 4]);
  });
});
