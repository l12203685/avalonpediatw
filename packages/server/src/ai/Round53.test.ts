/**
 * 第 53 回合：精確挑隊（`exactPick53`；2026-12-19 起預設 3 = 只給忠臣）——含自己的隊裡 P(這隊沒有紅) 最高的一隊；派西的拇指恰好一紅一藍。
 */
import { describe, expect, it } from 'vitest';
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation, VoteRecord } from './types';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag } from './AgentTuning';
import { cleanScores53, exactPick53Applies, exactPick53Team, teamClean53 } from './Round53';
import { viewpointLog53, type ViewpointTerm53 } from './Viewpoint53';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { Q1, Q1_PICK_FIXTURE, Q2, q1Pass, q1PassR53, q1PickOk, q2Pass } from '../../scripts/acceptRound53';
import { overridesForTable } from './humanProfile';
import { HeuristicAgent } from './HeuristicAgent';
import { replayRule } from './explain';
import { answerScenario, buildScenario } from './scenarios/scenarioSuite';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
// Round 56b: the acceptance cases compare against the reading before V3P became the default (2026-11-20); `T()` is that reading
// (2026-12-11: also without `loyalFlowView`, the loyal-view layer that became the default later).
// 2026-12-19：`exactPick53` 預設 3 之後，`T()` 也照原本關著（下面 exactPick53Team 的開關測試從 0 開始）。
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

describe('exactPick53 flag', () => {
  it('exists, 3 by default (loyal only), parses 0–3', () => {
    expect(LEGACY_AGENT_TUNING.exactPick53).toBe(0);
    expect(DEFAULT_AGENT_TUNING.exactPick53).toBe(3); // 2026-12-19（LOYAL_VIEW.md §17）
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

describe('exactPick53 3（只給忠臣，2026-12-19）', () => {
  const a = { type: 'team_select' as const, teamIds: ['P10', 'P1', 'P2', 'P3'] };
  it('只給真的忠臣：派西、梅林、紅方、公開忠臣視角都不走', () => {
    for (const m of [3]) {
      expect(exactPick53Applies(T({ exactPick53: m }), r3(), a)).toBe(true);
      expect(exactPick53Applies(T({ exactPick53: m }), r3({ myRole: 'percival', knownWizards: ['P8', 'P9'] }), a)).toBe(false);
      expect(exactPick53Applies(T({ exactPick53: m }), r3({ myRole: 'merlin' }), a)).toBe(false);
      expect(exactPick53Applies(T({ exactPick53: m }), r3({ myTeam: 'evil', myRole: 'assassin' }), a)).toBe(false);
      expect(exactPick53Applies(T({ exactPick53: m }), r3({ publicLoyalView: true }), a)).toBe(false);
    }
  });
  it('3：換成後驗 P(沒有紅) 最高的隊，和模式 1 的分數一樣高；最高的隊照留', () => {
    const t = T({ exactPick53: 3 });
    const b = exactPick53Team(t, r3(), a);
    const team = b.type === 'team_select' ? b.teamIds : [];
    expect(team).toContain('P10');
    const best = Math.max(...cleanScores53(r3(), 4, 'posterior', t)!.map((x) => x.p));
    expect(teamClean53(r3(), team, 'posterior', t)!).toBeGreaterThanOrEqual(best - 1e-9);
    const keep = { type: 'team_select' as const, teamIds: team };
    expect(exactPick53Team(t, r3(), keep)).toBe(keep);
  });
});

describe('exactPick53 3：實際路徑與網站的「為什麼」', () => {
  // 第 4 局（第 1、3 局失敗＝紅方兩勝：區間判斷法不走）。第 2 局 P4–P7 成功、第 3 局 P8 P9 P10 P4 失敗：前向推理派 P2 P4 P5 P7 P10（帶第 1 局失敗隊的 P2），
  // 換成自己後驗最可能全好的 P4 P5 P6 P7 P10；「為什麼」說是這一步，而且和實際派的隊一樣。
  const r4 = (): PlayerObservation => r3({ currentRound: 4, questResults: ['fail', 'success', 'fail'], questHistory: [...r3().questHistory, { round: 3, team: ['P8', 'P9', 'P10', 'P4'], result: 'fail', failCount: 1 }], voteHistory: [...r3().voteHistory, vote(3, 1, 'P8', ['P8', 'P9', 'P10', 'P4'], ['P4', 'P8', 'P9', 'P10', 'P5', 'P6'], true)] } as Partial<PlayerObservation>);
  // 現行預設的讀法（不是上面 Q1／Q2 用的 `T()`）。
  const D = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
  it('派的隊是後驗最高的隊；replayRule 沒有對不上', () => {
    const t = D({ exactPick53: 3 });
    const agent = new HeuristicAgent('P10', undefined, undefined, t);
    agent.onGameStart(r4());
    const real = agent.act(r4());
    expect(real.type).toBe('team_select');
    const team = real.type === 'team_select' ? real.teamIds : [];
    const best = Math.max(...cleanScores53(r4(), team.length, 'posterior', t)!.map((x) => x.p));
    expect(teamClean53(r4(), team, 'posterior', t)!).toBeGreaterThanOrEqual(best - 1e-9);
    const off = new HeuristicAgent('P10', undefined, undefined, D({ exactPick53: 0 }));
    off.onGameStart(r4());
    const offTeam = off.act(r4());
    const why = replayRule(r4(), agent, real, { forwardActive: true });
    expect(why?.mismatch).toBe(false);
    expect(offTeam.type === 'team_select' ? [...offTeam.teamIds].sort() : []).toEqual(['P10', 'P2', 'P4', 'P5', 'P7']);
    expect([...team].sort()).toEqual(['P10', 'P4', 'P5', 'P6', 'P7']);
    expect(why?.rule).toContain('exactPick53');
    expect(why?.plain).toContain('最可能全好');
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
    expect(got).toEqual(['145', '145', '145', '145', '145', '145']);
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
