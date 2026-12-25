/**
 * 第 53 回合：精確挑隊（`exactPick53`；2026-12-23 起預設 3 = 只給忠臣）——含自己的隊裡 P(這隊沒有紅) 最高的一隊；派西的拇指恰好一紅一藍。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation, VoteRecord } from './types';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag } from './AgentTuning';
import { EXACT_PICK_NEAR, cleanScores53, exactPick53Applies, exactPick53Team, teamClean53 } from './Round53';
import { viewpointLog53, type ViewpointTerm53 } from './Viewpoint53';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { Q1, Q1_PICK_FIXTURE, Q2, q1Pass, q1PassR53, q1PickOk, q2Pass } from '../../scripts/acceptRound53';
import { overridesForTable } from './humanProfile';
import { HeuristicAgent } from './HeuristicAgent';
import { replayRule } from './explain';
import { answerScenario, buildScenario, observationOf } from './scenarios/scenarioSuite';
import { merlinSeatLoyalObs } from './MerlinLoyalBase';
import { withSeededRandom } from './benchmark/agreement';
import { ironGateStats } from './IronGate';
import { ownVoteRejects } from './GoodLeadConsistent';
import { loyalIntervalApplies, loyalIntervalStats, loyalIntervalTeam } from './LoyalInterval';
import { classOf, consensusTeamRB, consensusTierGuard, machineOf } from './consensus/ConsensusTeam';
import { avoids } from './consensus/SpectrumMachine';
import { setIronProviderRB } from './consensus/ironInterface';
import { round93Stats } from './Round93';
import { round98Stats } from './Round98';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
// Round 56b: the acceptance cases compare against the reading before V3P became the default (2026-11-20); `T()` is that reading
// (2026-12-11: also without `loyalFlowView`, the loyal-view layer that became the default later).
// 2026-12-23：`exactPick53` 預設 3 之後，`T()` 也照原本關著（下面 exactPick53Team 的開關測試從 0 開始）。
const T = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, viewpoint53: 0, viewpointPow53: 0, loyalFlowView: 0, exactPick53: 0, ...over });

function vote(round: number, attempt: number, leader: string, team: string[], approvers: string[], approved = false): VoteRecord {
  return { round, attempt, leader, team, approved, votes: Object.fromEntries(IDS.map((id) => [id, approvers.includes(id)])) };
}

/** 第 3 局第 1 次提議、隊長 P10。第 1 局 P1 P2 P3 一張失敗；第 2 局 P4 P5 P6 P7 成功。 */
function r3(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P10', myRole: 'loyal', myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 3, currentLeader: 'P10', gamePhase: 'team_select', failCount: 0, questResults: ['fail', 'success'],
    questHistory: [
      { round: 1, team: ['P1', 'P2', 'P3'], result: 'fail', failCount: 1 },
      { round: 2, team: ['P4', 'P5', 'P6', 'P7'], result: 'success', failCount: 0 },
    ],
    voteHistory: [
      vote(1, 1, 'P1', ['P1', 'P2', 'P3'], ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'], true),
      vote(2, 1, 'P4', ['P4', 'P5', 'P6', 'P7'], ['P4', 'P5', 'P6', 'P7', 'P8', 'P9'], true),
    ],
    lakeHistory: [], myLakeResults: [], proposedTeam: [],
    ...over,
  } as unknown as PlayerObservation;
}

/** 第 4 局、紅藍紅（第 1、3 局失敗＝紅方兩勝）：第 2 局 P4–P7 成功、第 3 局 P8 P9 P10 P4 失敗。 */
const r4 = (): PlayerObservation => r3({ currentRound: 4, questResults: ['fail', 'success', 'fail'], questHistory: [...r3().questHistory, { round: 3, team: ['P8', 'P9', 'P10', 'P4'], result: 'fail', failCount: 1 }], voteHistory: [...r3().voteHistory, vote(3, 1, 'P8', ['P8', 'P9', 'P10', 'P4'], ['P4', 'P8', 'P9', 'P10', 'P5', 'P6'], true)] } as Partial<PlayerObservation>);
// 現行預設的讀法（不是 Q1／Q2 用的 `T()`）。
const D = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
/** 幾個合成的局面（五格的格子、換不換隊）是照 #678 第二個 PR 之前的讀法搭的：驗的是精確挑隊和格子的規則，不是現在的格子。 */
const BEFORE: Partial<AgentTuning> = { ironRuler: 0, ironReadBelief: 0 };
const seats = (ids: readonly string[]): string => ids.map((id) => (id === 'P10' ? '0' : id.slice(1))).sort().join('');
/** 12/09 回報的遊戲 A（`ReportedGames1209.test.ts` 同一份）：第 1 局 568 成功、第 2 局 5680 一張失敗，第 3 局第 3 次提議前（3 家忠臣派）。 */
const PRE_A = ['178', '269', '367', '468', '568', 'ooo', '4568', '5678', '4568', '5689', '5680', 'ooox', '0>5 o', '1458', '2569'];
/** P10 當隊長；之前每一局第 1 次提議就通過（隊長、隊、贊成的人、幾張失敗）；`rejected`＝這一局已經被否決的提議。 */
type Past = { leader: string; team: string[]; yes: string[]; fails: number };
function fx(q: ('success' | 'fail')[], past: Past[], rejected: Omit<Past, 'fails'>[] = []): PlayerObservation {
  return r3({
    currentRound: q.length + 1, questResults: q, failCount: rejected.length,
    questHistory: past.map((p, i) => ({ round: i + 1, team: p.team, result: q[i], failCount: p.fails })),
    voteHistory: [...past.map((p, i) => vote(i + 1, 1, p.leader, p.team, p.yes, true)), ...rejected.map((p, i) => vote(q.length + 1, i + 1, p.leader, p.team, p.yes))],
  } as Partial<PlayerObservation>);
}
/** 座位寫法：'0156' = P10 P1 P5 P6；一局 = [隊長, 隊, 贊成的人, 幾張失敗]。 */
const P = (s: string): string[] => [...s].map((c) => (c === '0' ? 'P10' : `P${c}`));
const rounds = (rows: [string, string, string, number][]): Past[] => rows.map(([l, t, y, fails]) => ({ leader: P(l)[0], team: P(t), yes: P(y), fails }));
/** 第 3 局 0:2：4、5、7 中立，2、8 偏紅。 */
const R3_LEAN = (): PlayerObservation => fx(['fail', 'fail'], rounds([['1', '123', '123459', 1], ['3', '1238', '123689', 1]]));
/** 第 4 局 2:1：第 3 局 5 家帶頭派的 1、5、6、9 剛成功；共識層把 5 家讀成「超前未定」，排在同一格最後面。 */
const R4_AHEAD = (): PlayerObservation => fx(['fail', 'success', 'success'], rounds([['6', '146', '124689', 1], ['7', '2479', '245789', 0], ['5', '1569', '015679', 0]]));
/** 第 4 局 2:1（好人兩勝：區間判斷法不走）：第 1 局 2、7、9 一張失敗；第 2 局 5、6、8、9 成功；第 3 局 3、4、7、8 成功。 */
const R4_21 = (): PlayerObservation => fx(['fail', 'success', 'success'], [
  { leader: 'P2', team: ['P2', 'P7', 'P9'], yes: ['P1', 'P2', 'P7', 'P8', 'P9', 'P10'], fails: 1 },
  { leader: 'P8', team: ['P8', 'P9', 'P5', 'P6'], yes: ['P1', 'P4', 'P5', 'P6', 'P8', 'P9'], fails: 0 },
  { leader: 'P3', team: ['P3', 'P4', 'P7', 'P8'], yes: ['P1', 'P3', 'P4', 'P7', 'P8', 'P9'], fails: 0 },
]);
/** 第 3 局 1:1（區間判斷法走）：第 1 局 3、7、8 一張失敗；第 2 局 1、3、4、8 成功。 */
const R3_KEPT = (): PlayerObservation => fx(['fail', 'success'], [
  { leader: 'P3', team: ['P3', 'P7', 'P8'], yes: ['P1', 'P3', 'P6', 'P7', 'P8', 'P9'], fails: 1 },
  { leader: 'P8', team: ['P8', 'P1', 'P4', 'P3'], yes: ['P1', 'P3', 'P4', 'P5', 'P8', 'P9'], fails: 0 },
]);
/** 第 3 局 1:1：第 1 局 6、7、8 一張失敗；第 2 局 1、3、7、8 成功。 */
const R3_REPLACED = (): PlayerObservation => fx(['fail', 'success'], [
  { leader: 'P8', team: ['P8', 'P6', 'P7'], yes: ['P1', 'P3', 'P5', 'P6', 'P7', 'P8'], fails: 1 },
  { leader: 'P1', team: ['P1', 'P8', 'P3', 'P7'], yes: ['P1', 'P3', 'P5', 'P6', 'P7', 'P8'], fails: 0 },
]);

describe('exactPick53 flag', () => {
  it('exists, 3 by default (loyal only), parses 0–3', () => {
    expect(LEGACY_AGENT_TUNING.exactPick53).toBe(0);
    expect(DEFAULT_AGENT_TUNING.exactPick53).toBe(3); // 2026-12-23（LOYAL_VIEW.md §17）
    expect(parseTuningFlag('exactPick53')).toEqual({ exactPick53: 1 });
    expect(parseTuningFlag('exactPick53=2')).toEqual({ exactPick53: 2 });
    expect(parseTuningFlag('exactPick53=3')).toEqual({ exactPick53: 3 });
    expect(() => parseTuningFlag('exactPick53=4')).toThrow();
  });
});

describe('cleanScores53 (uniform L1* worlds)', () => {
  it('every team of the size holds the leader; probabilities follow the mission record', () => {
    const s = cleanScores53(r3(), 4, 'uniform', T())!;
    expect(s).toHaveLength(84); // C(9, 3)
    expect(s.every((x) => x.team[0] === 'P10')).toBe(true);
    const p = (team: string[]): number => s.find((x) => x.team.join() === team.join())!.p;
    // At least one red among P1 P2 P3: a team of three from P1–P3 is never clean.
    expect(p(['P10', 'P1', 'P2', 'P3'])).toBe(0);
    // The best team leaves the failed mission out entirely.
    const best = Math.max(...s.map((x) => x.p));
    const top = s.filter((x) => x.p === best);
    expect(top.every((x) => !x.team.some((id) => ['P1', 'P2', 'P3'].includes(id)))).toBe(true);
  });
  it('Percival: two thumbs hold exactly one red — a team with both thumbs is never clean, each thumb alone is clean half the time', () => {
    const obs = r3({ myRole: 'percival', knownWizards: ['P8', 'P9'] });
    expect(teamClean53(obs, ['P10', 'P8', 'P9', 'P4'], 'uniform', T())).toBe(0);
    expect(teamClean53(r3(), ['P10', 'P8', 'P9', 'P4'], 'uniform', T())).toBeGreaterThan(0);
    expect(teamClean53(obs, ['P10', 'P8'], 'uniform', T())).toBeCloseTo(0.5, 12);
  });
});

describe('exactPick53Team', () => {
  it('off (0) or not a good loyal / Percival team pick: unchanged', () => {
    const a = { type: 'team_select' as const, teamIds: ['P10', 'P1', 'P2', 'P3'] };
    expect(exactPick53Team(T(), r3(), a)).toBe(a);
    expect(exactPick53Applies(T({ exactPick53: 2 }), r3({ myRole: 'merlin' }), a)).toBe(false);
    expect(exactPick53Applies(T({ exactPick53: 2 }), r3({ myTeam: 'evil', myRole: 'assassin' }), a)).toBe(false);
    expect(exactPick53Applies(T({ exactPick53: 2 }), r3(), { type: 'team_vote', vote: true })).toBe(false);
  });
  it('uniform: a team with a sure red is replaced by a highest-P(clean) team; a top team is kept', () => {
    const t = T({ exactPick53: 2 });
    const a = { type: 'team_select' as const, teamIds: ['P10', 'P1', 'P2', 'P3'] };
    const b = exactPick53Team(t, r3(), a);
    expect(b.type).toBe('team_select');
    const team = b.type === 'team_select' ? b.teamIds : [];
    const best = Math.max(...cleanScores53(r3(), 4, 'uniform', t)!.map((x) => x.p));
    expect(teamClean53(r3(), team, 'uniform', t)).toBeCloseTo(best, 12);
    const keep = { type: 'team_select' as const, teamIds: team };
    expect(exactPick53Team(t, r3(), keep)).toBe(keep);
  });
  it('posterior: the replacement is a highest-posterior team', () => {
    const t = T({ exactPick53: 1 });
    const a = { type: 'team_select' as const, teamIds: ['P10', 'P1', 'P2', 'P3'] };
    const b = exactPick53Team(t, r3(), a);
    const team = b.type === 'team_select' ? b.teamIds : [];
    const best = Math.max(...cleanScores53(r3(), 4, 'posterior', t)!.map((x) => x.p));
    expect(teamClean53(r3(), team, 'posterior', t)!).toBeGreaterThanOrEqual(best - 1e-9);
  });
});

describe('exactPick53 3（只給忠臣，2026-12-23）', () => {
  const a = { type: 'team_select' as const, teamIds: ['P10', 'P1', 'P2', 'P3'] };
  const t3 = T({ exactPick53: 3 });
  afterEach(() => { vi.restoreAllMocks(); });
  it('只給真的忠臣、10 人局、第 3 局起和第 2 局強制局的挑隊：派西、梅林、紅方、紅方座位、公開／紅方忠臣視角、9 人局、第 1 局、第 2 局第 1–4 次提議、投票都不走', () => {
    expect(exactPick53Applies(t3, r3(), a)).toBe(true);
    expect(exactPick53Applies(t3, r3({ myRole: 'percival', knownWizards: ['P8', 'P9'] }), a)).toBe(false);
    expect(exactPick53Applies(t3, r3({ myRole: 'merlin' }), a)).toBe(false);
    expect(exactPick53Applies(t3, r3({ myTeam: 'evil', myRole: 'assassin' }), a)).toBe(false);
    expect(exactPick53Applies(t3, r3({ seatTeam: 'evil' }), a)).toBe(false);
    expect(exactPick53Applies(t3, r3({ publicLoyalView: true }), a)).toBe(false);
    expect(exactPick53Applies(t3, r3({ redLoyalView: true }), a)).toBe(false);
    expect(exactPick53Applies(t3, r3({ playerCount: 9, allPlayerIds: IDS.filter((id) => id !== 'P9') }), a)).toBe(false);
    expect(exactPick53Applies(t3, r3({ currentRound: 1, failCount: 4 }), a)).toBe(false);
    // 第 2 局的提議挑的是資訊（`infoValue92`、`loyalFresh43`）：一定會出任務的強制局才照乾淨挑。
    for (const failCount of [0, 1, 2, 3]) expect(exactPick53Applies(t3, r3({ currentRound: 2, failCount }), a)).toBe(false);
    expect(exactPick53Applies(t3, r3({ currentRound: 2, failCount: 4 }), a)).toBe(true);
    expect(exactPick53Applies(t3, r3(), { type: 'team_vote', vote: true })).toBe(false);
  });
  it('梅林照「坐在他位置的忠臣」派的隊會走（`merlinSeatLoyalObs`），梅林自己的視角不走', () => {
    const m = r3({ myRole: 'merlin', knownEvils: ['P1', 'P8'] });
    expect(exactPick53Applies(t3, m, a)).toBe(false);
    expect(exactPick53Applies(t3, merlinSeatLoyalObs(m), a)).toBe(true);
  });
  it('換成後驗 P(沒有紅) 最高的隊，和模式 1 的分數一樣高；最高的隊照留；原本的隊沒有自己也換成含自己的隊', () => {
    const b = exactPick53Team(t3, r3(), a);
    const team = b.type === 'team_select' ? b.teamIds : [];
    expect(team).toContain('P10');
    const best = Math.max(...cleanScores53(r3(), 4, 'posterior', t3)!.map((x) => x.p));
    expect(teamClean53(r3(), team, 'posterior', t3)!).toBeGreaterThanOrEqual(best - 1e-9);
    const keep = { type: 'team_select' as const, teamIds: team };
    expect(exactPick53Team(t3, r3(), keep)).toBe(keep);
    const away = exactPick53Team(t3, r3(), { type: 'team_select', teamIds: ['P1', 'P2', 'P3', 'P4'] });
    expect(away.type === 'team_select' && away.teamIds.includes('P10')).toBe(true);
    expect(teamClean53(r3(), away.type === 'team_select' ? away.teamIds : [], 'posterior', t3)!).toBeGreaterThanOrEqual(best - 1e-9);
  });
  it('不用亂數：Math.random 沒有被叫到，怎麼抽都是同一隊', () => {
    const cases: [PlayerObservation, string[]][] = [
      [r3(), ['P10', 'P1', 'P2', 'P3']], [R4_21(), ['P10', 'P1', 'P2', 'P9', 'P6']], [R3_KEPT(), ['P10', 'P3', 'P7', 'P8']],
    ];
    for (const [o, team] of cases) {
      const pick = (): string => { const b = exactPick53Team(t3, o, { type: 'team_select', teamIds: team }); return b.type === 'team_select' ? seats(b.teamIds) : ''; };
      const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
      const lo = pick();
      expect(spy).not.toHaveBeenCalled();
      expect(lo).not.toBe(seats(team));
      spy.mockReturnValue(0.999999);
      expect(pick()).toBe(lo);
      vi.restoreAllMocks();
    }
  });
  it('明顯比較乾淨才換：原本的隊 P(沒有紅) 在最乾淨的 85% 以上就留著；換上的一定比原本的乾淨超過這個比例', () => {
    let near = 0;
    for (const [o, size] of [[r3(), 4], [R4_21(), 5]] as [PlayerObservation, number][]) {
      const scores = cleanScores53(o, size, 'posterior', D())!.sort((x, y) => y.p - x.p);
      const best = scores[0].p;
      let swapped = 0;
      // 最乾淨的 24 隊（門檻在裡面）和其他隊每 12 隊抽一隊。
      for (const { team, p } of scores.filter((_, i) => i < 24 || i % 12 === 0)) {
        const from = { type: 'team_select' as const, teamIds: team };
        const to = exactPick53Team(D(), o, from);
        if (p >= (1 - EXACT_PICK_NEAR) * best && p < best - 1e-9) near++;
        if (p >= (1 - EXACT_PICK_NEAR) * best) expect(to, seats(team)).toBe(from);
        if (to === from) continue;
        swapped++;
        expect(p, seats(team)).toBeLessThan((1 - EXACT_PICK_NEAR) * teamClean53(o, to.type === 'team_select' ? to.teamIds : [], 'posterior', D())!);
      }
      expect(swapped).toBeGreaterThan(0);
    }
    expect(near).toBeGreaterThan(0);
  }, 30000);
  it('照派上一局成功的隊（`goodReuseExact`；站長 11/03「為什麼沒有照派 2890？」）：自己不在上面也不換；那條規則關著才照乾淨換成有自己的隊', () => {
    const resend = { type: 'team_select' as const, teamIds: ['P1', 'P3', 'P4', 'P8'] };
    expect(exactPick53Team(D(), R3_KEPT(), resend)).toBe(resend);
    const off = exactPick53Team(D({ goodReuseExact: 0 }), R3_KEPT(), resend);
    expect(off.type === 'team_select' && off.teamIds.includes('P10')).toBe(true);
  });
  it('五格的組成照守（`consensusLayerRB`）：第 3 局 0:2，最乾淨的 0、2、7、8 要帶兩個偏紅的人 → 不換；五格關著才換', () => {
    const o = R3_LEAN();
    const f = { type: 'team_select' as const, teamIds: P('0457') };
    expect(exactPick53Team(D(BEFORE), o, f)).toBe(f);
    const off = D({ ...BEFORE, consensusLayerRB: 0 });
    expect(seats((exactPick53Team(off, o, f) as { teamIds: string[] }).teamIds)).toBe('0278');
    const m = machineOf(D(BEFORE), o, 'loyal');
    const bins = (t: string): string[] => P(t).filter((id) => id !== 'P10').map((id) => m.seats.get(id)!.bin).sort();
    expect(bins('0457')).toEqual(['neutral', 'neutral', 'neutral']);
    expect(bins('0278')).toEqual(['leanRed', 'leanRed', 'neutral']);
  });
  it('五格同一格裡的先後（超前未定的人排後面）只是排序：明顯比較乾淨時讓開', () => {
    const o = R4_AHEAD();
    const m = machineOf(D(BEFORE), o, 'loyal');
    expect(m.seats.get('P5')!.bin).toBe(m.seats.get('P7')!.bin);
    expect([avoids(m.seats.get('P5')), avoids(m.seats.get('P7'))]).toEqual([true, false]);
    const c = exactPick53Team(D(BEFORE), o, { type: 'team_select', teamIds: P('01679') });
    // 01569 = 剛成功的 1569 加自己：「不會兩紅同車」雖然比較低，第 4 局的保護（#656 第 1 項，`teamFloor` 位元 2）不擋照派（站長 11/03）；照派的規則關著才擋。
    expect(seats((c as { teamIds: string[] }).teamIds)).toBe('01569');
    const barred = exactPick53Team(D({ ...BEFORE, goodReuseExact: 0 }), o, { type: 'team_select', teamIds: P('01679') });
    expect(seats((barred as { teamIds: string[] }).teamIds)).toBe('01679');
  });
  it('五格的檢查（`consensusTierGuard`）：同一格裡換人可以，換成比較差的格不行；原本的隊沒有自己時和規則要的組成比；五格沒開、別的視角不管', () => {
    // 第 3 局 0:2（上面那一題：4、5、7 中立，2、8 偏紅）和第 4 局 2:1（5、7 同一格，5 超前未定）；每一次只換一個人，全部試過。
    const seen = { worse: 0, ahead: 0 };
    for (const [o, from] of [[R3_LEAN(), P('0457')], [R4_AHEAD(), P('01679')]] as const) {
      const m = machineOf(D(BEFORE), o, 'loyal');
      const cls = (id: string): number => classOf(m.seats.get(id));
      const tier = (id: string): number => Math.floor(cls(id) / 2);
      const ok = consensusTierGuard(D(BEFORE), o, from)!;
      expect(ok(from)).toBe(true);
      for (const out of from.filter((id) => id !== o.myPlayerId)) for (const inn of IDS.filter((id) => !from.includes(id))) {
        expect(ok([...from.filter((id) => id !== out), inn])).toBe(tier(inn) <= tier(out));
        if (tier(inn) > tier(out)) seen.worse++;
        if (tier(inn) === tier(out) && cls(inn) > cls(out)) seen.ahead++;
      }
      expect(consensusTierGuard(D({ ...BEFORE, consensusLayerRB: 0 }), o, from)).toBeNull();
      expect(consensusTierGuard(D(BEFORE), { ...o, publicLoyalView: true } as PlayerObservation, from)).toBeNull();
      expect(consensusTierGuard(D(BEFORE), { ...o, myRole: 'assassin', myTeam: 'evil', seatTeam: 'evil' } as PlayerObservation, from)).toBeNull();
    }
    expect(Math.min(seen.worse, seen.ahead)).toBeGreaterThan(0);
    // 別人的隊照派、自己不在上面：和規則自己會挑的組成比，兩個偏紅的隊過不了。
    expect(consensusTierGuard(D(BEFORE), R3_LEAN(), P('2358'))!(P('0278'))).toBe(false);
  });
  it('五格的檢查：一次換兩個人也不能拿「多一個偏藍」抵「多一個偏紅」——鐵藍、鐵藍＋偏藍不變少，偏紅＋鐵紅、鐵紅不變多', () => {
    setIronProviderRB(() => [{ id: 'P6', state: 'ironBlue', reason: '測試' }, { id: 'P2', state: 'leanRed', reason: '測試' }, { id: 'P8', state: 'leanRed', reason: '測試' }]);
    try {
      const o = R3_LEAN();
      const m = machineOf(D(BEFORE), o, 'loyal');
      const bin = (id: string): string => m.seats.get(id)!.bin;
      expect([bin('P6'), bin('P2'), bin('P8')]).toEqual(['ironBlue', 'leanRed', 'leanRed']);
      const count = (t: readonly string[], ...b: string[]): number => t.filter((id) => id !== o.myPlayerId && b.includes(bin(id))).length;
      const teams = cleanScores53(o, 4, 'posterior', D(BEFORE))!.map((x) => x.team);
      let traded = 0;
      for (const from of ['0457', '0467', '0245', '0268'].map(P)) {
        const ok = consensusTierGuard(D(BEFORE), o, from)!;
        for (const t of teams) {
          const blue = count(t, 'ironBlue') >= count(from, 'ironBlue') && count(t, 'ironBlue', 'leanBlue') >= count(from, 'ironBlue', 'leanBlue');
          const red = count(t, 'leanRed', 'ironRed') <= count(from, 'leanRed', 'ironRed') && count(t, 'ironRed') <= count(from, 'ironRed');
          expect(ok(t)).toBe(blue && red);
          if (count(t, 'ironBlue') > count(from, 'ironBlue') && !red) traded++;
        }
      }
      expect(traded).toBeGreaterThan(0);
      expect(consensusTierGuard(D(BEFORE), o, P('0457'))!(P('0268'))).toBe(false);
      expect(consensusTierGuard(D(BEFORE), o, P('0457'))!(P('0467'))).toBe(true);
      // 壞掉的隊（自己重複）：和規則自己會挑的組成比
      expect(consensusTierGuard(D(BEFORE), o, P('0045'))!(P('0268'))).toBe(false);
    } finally { setIronProviderRB(undefined); }
  });
  it('完全照派上一隊（`exactCopy93`，站長 #303 選 C）：最乾淨的隊剛好是照派 → 不拿來換；那條規則關著才換', () => {
    // 第 3 局 2、5、7、8 成功；第 4 局 4 家派 2、4、5、7、8 被否決，輪到 0 家：0、2、5、7、8 就是照派上一隊。
    const o = fx(['fail', 'success', 'success'], rounds([['5', '569', '012569', 1], ['4', '1347', '013478', 0], ['2', '2578', '235678', 0]]), [{ leader: 'P4', team: P('24578'), yes: P('24578') }]);
    const f = { type: 'team_select' as const, teamIds: P('02678') };
    const before = JSON.stringify([round93Stats, round98Stats]);
    expect(exactPick53Team(D(), o, f)).toBe(f);
    expect(JSON.stringify([round93Stats, round98Stats])).toBe(before); // 只是問那兩條規則，診斷計數不動
    expect(seats((exactPick53Team(D({ exactCopy93: 0 }), o, f) as { teamIds: string[] }).teamIds)).toBe('02578');
    // 整桌都偏髒、自己的票每一隊都反對時：照派的隊一樣不拿來換（不會變成「沒有別的隊可以換」）。
    const dirty = D({ goodCleanVote: 0.99 });
    expect([ownVoteRejects(dirty, o, f.teamIds), ownVoteRejects(dirty, o, P('02578'))]).toEqual([true, true]);
    expect(seats((exactPick53Team(dirty, o, f) as { teamIds: string[] }).teamIds)).not.toBe('02578');
  });
  it('練習房不再派這一局派過的隊（`engineCopyGuard98`，#406）：最乾淨的隊剛被否決過 → 不拿來換；那條規則關著才換', () => {
    const R = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }), ...over }) as AgentTuning;
    const o = fx(['success', 'fail', 'success'], rounds([['9', '349', '123459', 0], ['1', '1456', '124568', 1], ['3', '3469', '013469', 0]]), [{ leader: 'P3', team: P('03469'), yes: P('03469') }]);
    const f = { type: 'team_select' as const, teamIds: P('01349') };
    expect(R().engineCopyGuard98).toBeGreaterThan(0);
    expect(exactPick53Team(R(), o, f)).toBe(f);
    expect(seats((exactPick53Team(R({ engineCopyGuard98: 0 }), o, f) as { teamIds: string[] }).teamIds)).toBe('03469');
  });
  it('自己湖過、宣告過的人：宣藍的上（第 1 局失敗隊的 1 家）、宣紅的不上（第 2 局成功隊的 4 家）', () => {
    const blue = r3({ lakeHistory: [{ round: 2, holderId: 'P10', targetId: 'P1', declaredClaim: 'good' }], myLakeResults: [{ round: 2, targetId: 'P1', result: 'good' }] } as Partial<PlayerObservation>);
    const b = exactPick53Team(t3, blue, a);
    expect(b.type === 'team_select' && b.teamIds.includes('P1')).toBe(true);
    const red = r3({ lakeHistory: [{ round: 2, holderId: 'P10', targetId: 'P4', declaredClaim: 'evil' }], myLakeResults: [{ round: 2, targetId: 'P4', result: 'evil' }] } as Partial<PlayerObservation>);
    const keep = { type: 'team_select' as const, teamIds: ['P10', 'P4', 'P5', 'P6'] };
    const c = exactPick53Team(t3, red, keep);
    expect(c.type === 'team_select' && !c.teamIds.includes('P4')).toBe(true);
  });
  it('紅方兩勝的第 4 局（「最多一個不確定的人」`r4MatchPoint`、紅藍紅 `wcRbrR4WC`）：任一條開著這一步就不換', () => {
    const b = { type: 'team_select' as const, teamIds: ['P10', 'P2', 'P4', 'P5', 'P7'] };
    // 對照：兩條都關、自己的票的兩個門檻也關，照後驗換成 4567 加自己。
    const base = { exactPick53: 3, r4MatchPoint: 0, wcRbrR4WC: 0, goodKeyVote: 0, goodCleanVote: 0, teamFloor: 0 };
    const off = exactPick53Team(D(base), r4(), b);
    expect(off.type === 'team_select' ? seats(off.teamIds) : '').toBe('04567');
    for (const mp of [1, 3]) expect(exactPick53Team(D({ ...base, r4MatchPoint: mp }), r4(), b)).toBe(b);
    expect(exactPick53Team(D({ ...base, wcRbrR4WC: 1 }), r4(), b)).toBe(b);
    expect(exactPick53Team(D({ exactPick53: 3 }), r4(), b)).toBe(b);
  });
  it('自己的票：原本的隊自己就會反對時，換成更乾淨的隊（也會被自己反對）照換', () => {
    const t = D({ exactPick53: 3, r4MatchPoint: 0, wcRbrR4WC: 0, teamFloor: 0 });
    const b = { type: 'team_select' as const, teamIds: ['P10', 'P2', 'P4', 'P5', 'P7'] };
    expect(ownVoteRejects(t, r4(), b.teamIds)).toBe(true);
    expect(ownVoteRejects(t, r4(), ['P10', 'P4', 'P5', 'P6', 'P7'])).toBe(true);
    const c = exactPick53Team(t, r4(), b);
    expect(c.type === 'team_select' ? seats(c.teamIds) : '').toBe('04567');
  });
  it('練習房的拆車（`r1Split85`）：前面的流程已經把第 1 局的隊（5、6、8）拆開時，不把它整隊找回來；拆車關著時最乾淨的就是 3568', () => {
    const R = { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) } as AgentTuning;
    const built = buildScenario({ id: 'r53split', cls: 'x', title: '', source: '', roles: '482019', record: PRE_A, ask: { kind: 'team', seat: '3' }, expect: [] } as never);
    const o = observationOf(built);
    expect(o.myRole).toBe('loyal');
    const split = { type: 'team_select' as const, teamIds: ['P3', 'P4', 'P5', 'P8'] };
    const b = exactPick53Team(R, o, split);
    const team = b.type === 'team_select' ? b.teamIds : [];
    expect(['P5', 'P6', 'P8'].every((id) => team.includes(id))).toBe(false);
    const c = exactPick53Team({ ...R, r1Split85: 0 }, o, split);
    expect(c.type === 'team_select' ? seats(c.teamIds) : '').toBe('3568');
  });
});

describe('exactPick53 3：實際路徑與網站的「為什麼」', () => {
  const run = (o: PlayerObservation, t: AgentTuning, seed: string): { real: ReturnType<HeuristicAgent['act']>; agent: HeuristicAgent } => withSeededRandom(seed, () => {
    const agent = new HeuristicAgent(o.myPlayerId, undefined, undefined, t);
    agent.onGameStart(o);
    return { real: agent.act(o), agent };
  });
  const sent = (o: PlayerObservation, t: AgentTuning): string => { const { real } = run(o, t, 'r53-resend'); return real.type === 'team_select' ? seats(real.teamIds) : ''; };
  it('照派上一局成功的隊：整條流程派出去的還是那一隊（精確挑隊開或關都一樣），坐同一個位置的梅林也派同一隊', () => {
    const at1 = (o: PlayerObservation): PlayerObservation => ({ ...o, myPlayerId: 'P1', currentLeader: 'P1' });
    const cases: [PlayerObservation, string, string[]][] = [
      [R3_KEPT(), '1348', ['P2', 'P5', 'P6']],
      // 站長 11/03：「為什麼沒有照派 2890？這不是第二局已經過的組合嗎？」
      [at1(fx(['success', 'success'], rounds([['1', '135', '123589', 0], ['8', '2890', '124890', 0]]))), '0289', P('467')],
      [at1(fx(['success', 'success'], rounds([['5', '358', '345890', 0], ['0', '3580', '134580', 0]]))), '0358', P('246')],
    ];
    for (const [o, team, reds] of cases) {
      expect(sent(o, D())).toBe(team);
      expect(sent(o, D({ exactPick53: 0 }))).toBe(team);
      expect(sent({ ...o, myRole: 'merlin', knownEvils: reds } as PlayerObservation, D())).toBe(team);
    }
  }, 60000);
  it('第 4 局 2:1、1、5、6、9 剛成功：五格把帶頭的 5 家排到後面換成 7 家，精確挑隊換回 0、1、5、6、9；坐同一個位置的梅林也派同一隊', () => {
    const o = R4_AHEAD();
    const merlin = { ...o, myRole: 'merlin', knownEvils: P('348') } as PlayerObservation;
    expect(sent(o, D({ ...BEFORE, exactPick53: 0, teamFloor: 0 }))).toBe('01679');
    expect(sent(o, D({ ...BEFORE, teamFloor: 0 }))).toBe('01569');
    // `teamFloor` 位元 8 開著：照派成功的隊加自己、每一格人數照規則，五格自己就不拆，不用靠精確挑隊換回來。
    expect(sent(o, D({ ...BEFORE, exactPick53: 0 }))).toBe('01569');
    expect(sent(o, D(BEFORE))).toBe('01569');
    expect(sent(merlin, D(BEFORE))).toBe('01569');
    // 正式預設一樣。
    expect(sent(o, D())).toBe('01569');
    expect(sent(merlin, D())).toBe('01569');
    // 梅林後面還有一次五格的檢查（公開的格子）：照派忠臣的那一隊、格子的組成對 → 留著；不說那是忠臣的隊，就照同一格裡的先後換掉。
    const loyal = { type: 'team_select' as const, teamIds: P('01569') };
    const allow = (): boolean => true;
    expect(consensusTeamRB(D(BEFORE), merlin, loyal, allow, loyal.teamIds)).toBe(loyal);
    expect(consensusTeamRB(D(BEFORE), merlin, loyal, allow)).not.toBe(loyal);
    expect(consensusTeamRB(D(BEFORE), merlin, loyal, allow, P('01269'))).not.toBe(loyal);
    // 組成不對（0、1、2、4 換掉兩個偏藍）：說是忠臣的隊也照規則換。
    const worse = { type: 'team_select' as const, teamIds: P('02347') };
    expect(consensusTeamRB(D(BEFORE), merlin, worse, allow, worse.teamIds)).not.toBe(worse);
  }, 30000);
  it('第 4 局 2:1：前向推理派 0、4、5、7、8，換成後驗最可能全好的 0、3、4、7、8（第 3 局成功的隊加自己）；「為什麼」說是這一步、對得上', () => {
    // 2026-12-24 `evidenceOnce`（#678）開著時前向推理自己就派 0、3、4、7、8，不用換；換隊這一步照原本的讀法驗，
    // `teamFloor` 也關掉（位元 8 開著時五格不拆成功的隊，一樣不用換）。
    expect(sent(R4_21(), D({ exactPick53: 0 }))).toBe('03478');
    expect(sent(R4_21(), D({ exactPick53: 0, evidenceOnce: 0 }))).toBe('03478');
    const t = D({ ...BEFORE, evidenceOnce: 0, teamFloor: 0 });
    const { real, agent } = run(R4_21(), t, 'r53-r4');
    const team = real.type === 'team_select' ? real.teamIds : [];
    const best = Math.max(...cleanScores53(R4_21(), team.length, 'posterior', t)!.map((x) => x.p));
    expect(teamClean53(R4_21(), team, 'posterior', t)!).toBeGreaterThanOrEqual(best - 1e-9);
    expect(seats(team)).toBe('03478');
    expect(seats((run(R4_21(), D({ ...BEFORE, exactPick53: 0, evidenceOnce: 0, teamFloor: 0 }), 'r53-r4').real as { teamIds: string[] }).teamIds)).toBe('04578');
    const why = replayRule(R4_21(), agent, real, { forwardActive: true });
    expect(why?.mismatch).toBe(false);
    expect(why?.rule).toContain('exactPick53');
    // 白話講任務，不是只有結論。
    expect(why?.plain).toContain('最可能全好');
    expect(why?.plain).toContain('第 1 局失敗的 2、7、9家 只帶 7家');
    expect(why?.plain).toContain('第 3 局成功的 3、4、7、8家 都在');
    expect(why?.plain).not.toMatch(/%|機率/);
  });
  it('第 3 局 1:1、照派第 2 局成功的 1、3、4、8：精確挑隊、區間判斷法都留著，「為什麼」不說是這兩步；重播不動診斷計數', () => {
    const o = R3_KEPT();
    expect(loyalIntervalApplies(D(), o)).toBe(true);
    const { real, agent } = run(o, D(), 'r53-kept');
    expect(seats((real as { teamIds: string[] }).teamIds)).toBe('1348');
    const iron = { ...ironGateStats };
    const iv = { ...loyalIntervalStats };
    const why = replayRule(o, agent, real, { forwardActive: true });
    expect(why?.mismatch).toBe(false);
    expect(why?.rule).not.toMatch(/exactPick53|loyalInterval/);
    expect(ironGateStats).toEqual(iron);
    expect(loyalIntervalStats).toEqual(iv);
  });
  it('第 3 局 1:1、區間判斷法留著精確挑隊的隊（0、3、4、9 → 第 1 局成功的 3、4、8 加自己）：「為什麼」說是精確挑隊', () => {
    const o = fx(['success', 'fail'], rounds([['3', '348', '023468', 0], ['8', '0789', '013789', 1]]));
    expect(loyalIntervalApplies(D(BEFORE), o)).toBe(true);
    const exact = exactPick53Team(D(BEFORE), o, { type: 'team_select', teamIds: P('0349') });
    expect(seats((exact as { teamIds: string[] }).teamIds)).toBe('0348');
    expect(loyalIntervalTeam(D(BEFORE), o, exact, { record: false })).toBe(exact);
    const { real, agent } = run(o, D(BEFORE), 'r53-iv');
    expect(seats((real as { teamIds: string[] }).teamIds)).toBe('0348');
    const why = replayRule(o, agent, real, { forwardActive: true });
    expect(why?.mismatch).toBe(false);
    expect(why?.rule).toContain('exactPick53');
    expect(why?.plain).toContain('第 1 局成功的 3、4、8家 都在');
  });
  it('第 3 局 1:1、區間判斷法再換（照派的 1、3、7、8 精確挑隊留著 → 區間判斷法 0、1、7、8；1 和 3 差不多乾淨，1 只換掉 6 = 鐵咬之後 1 那一隊略好）：「為什麼」說是區間判斷法', () => {
    const o = R3_REPLACED();
    // 2026-12-24 起預設（127）覺得兩隊一樣穩、不換；換隊的說明釘在位元 1、2。
    const T3 = { ...D(), loyalInterval: 3 };
    const resend = { type: 'team_select' as const, teamIds: ['P1', 'P3', 'P7', 'P8'] };
    const exact = exactPick53Team(T3, o, resend);
    expect(exact).toBe(resend);
    expect(seats((loyalIntervalTeam(D(), o, exact, { record: false }) as { teamIds: string[] }).teamIds)).toBe('1378');
    expect(seats((loyalIntervalTeam(T3, o, exact, { record: false }) as { teamIds: string[] }).teamIds)).toBe('0178');
    const { real, agent } = run(o, T3, 'r53-repl');
    expect(seats((real as { teamIds: string[] }).teamIds)).toBe('0178');
    const why = replayRule(o, agent, real, { forwardActive: true });
    expect(why?.mismatch).toBe(false);
    expect(why?.rule).toContain('loyalInterval');
  });
});

describe('viewpoint53 (leader-viewpoint reading)', () => {
  it('flag exists, off in the legacy table, V3P (=3, power 0.5) by default since round 56b, parses 0–15', () => {
    expect(LEGACY_AGENT_TUNING.viewpoint53).toBe(0);
    expect(DEFAULT_AGENT_TUNING.viewpoint53).toBe(3);
    expect(DEFAULT_AGENT_TUNING.viewpointPow53).toBe(0.5);
    expect(parseTuningFlag('viewpoint53')).toEqual({ viewpoint53: 1 });
    expect(parseTuningFlag('viewpoint53=3')).toEqual({ viewpoint53: 3 });
    expect(() => parseTuningFlag('viewpoint53=16')).toThrow();
  });
  it('a good leader\'s clean team raises the world; an unclean one lowers it; a red leader with no mate on the team lowers it slightly', () => {
    // leader bit 1; teams {1,2}, {1,4}; P_L flat.
    const t: ViewpointTerm53 = { lb: 1, masks: Int32Array.from([1 | 2, 1 | 4]), pl: Float64Array.from([0.5, 0.5]), actual: 1 | 2, forced: false };
    expect(viewpointLog53([t], 4, 1)).toBeGreaterThan(0); // reds {4}: the actual team is clean
    expect(viewpointLog53([t], 2, 1)).toBeLessThan(0); // reds {2}: unclean
    expect(viewpointLog53([t], 1 | 8, 1)).toBeLessThan(0); // leader red, no mate on the team
    expect(viewpointLog53([t], 4, 0)).toBe(0);
  });
  it('acceptance Q1 (round-53 criterion, q1PassR53): the default reads 1, 4, 9 as suspicious as 2, 3; viewpoint53=1 separates them', () => {
    expect(q1PassR53(bayesRedShare(Q1(), bayesOptionsOf(T())))).toBe(false);
    expect(q1PassR53(bayesRedShare(Q1(), bayesOptionsOf(T({ viewpoint53: 1 }))))).toBe(true);
  });
  it('acceptance Q1 (Edward 2026-12-11 criterion, corrected: 2,3 at least one red; 6,7,0 mostly red; 1,4,9 mostly blue; 8 tolerance; 2026-12-13: seat 3 vs seat 0 is not graded, Edward "cannot judge"): fails without loyalFlowView; passes with it (the current default) and in the practice room (docs/ai/LOYAL_VIEW.md §12)', () => {
    expect(q1Pass(bayesRedShare(Q1(), bayesOptionsOf(T())))).toBe(false);
    expect(q1Pass(bayesRedShare(Q1(), bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 })))).toBe(false);
    expect(q1Pass(bayesRedShare(Q1(), bayesOptionsOf(DEFAULT_AGENT_TUNING)))).toBe(true);
    expect(q1Pass(bayesRedShare(Q1(), bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) })))).toBe(true);
  });
  it('acceptance Q1 pick (Edward 2026-12-13: "neither is on the team I would choose"): seat 5 leading the forced 1-5 (3 players) picks none of 2, 3, 6, 7, 0 — real agent path, default and practice room', () => {
    const built = buildScenario(Q1_PICK_FIXTURE);
    const got: string[] = [];
    for (const t of [DEFAULT_AGENT_TUNING, { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) }]) {
      for (const seed of ['', 's1', 's2']) {
        const team = answerScenario(built, t, seed).team ?? [];
        got.push(team.join(''));
        // 門檻：q1PickOk（3 個不同的人，只從 1、4、5、8、9 挑）。
        expect(q1PickOk(team)).toBe(true);
      }
    }
    // 現況快照（不是門檻；docs/ai/LOYAL_VIEW.md §12 記的 145）：派隊一變就看得到。
    // 2026-12-24 機器人桌 145 → 459：加了 `leaderReads` 後兩隊差不到一個百分點（0.397 對 0.394），強制局照帶過我、沒被推翻的隊（`teamFloor` 位元 8）。
    expect(got).toEqual(['459', '459', '459', '145', '145', '145']);
    expect(q1PickOk([4, 5, 9])).toBe(true);
    expect(q1PickOk([3, 4, 5])).toBe(false);
    expect(q1PickOk([4, 5, 10])).toBe(false);
    expect(q1PickOk([5, 5, 5])).toBe(false);
    expect(q1PickOk([0, 4, 5])).toBe(false);
  });
  it('acceptance Q2 (recorded, not yet met): neither the default nor viewpoint53=1 reads thumb 1 as Merlin', () => {
    expect(q2Pass(bayesRedShare(Q2(), bayesOptionsOf(T())))).toBe(false);
    expect(q2Pass(bayesRedShare(Q2(), bayesOptionsOf(T({ viewpoint53: 1 }))))).toBe(false);
  });
});
