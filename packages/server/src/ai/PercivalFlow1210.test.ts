/**
 * 資訊流反推（`flowRead1210`）、派西的梅林資訊（`percivalMerlinInfo`）、派西照資訊流挑隊（`percivalFlowLead`）——Edward 2026-12-10
 * 派西校正 Spot 2、Spot 3（`docs/ai/PERCIVAL_CALIBRATION.md`）。
 *
 * 第 2 步（2026-12-11 牌譜校正）之後：
 *   - 每一項特徵各一個單元測試（計數；用 Edward 的強度算對數權重），強度本身照牌譜（`FLOW_1210` 全 0、梅林資訊 ε 0.03／γ 0.5／κ 0.4）。
 *   - Spot 的「Edward 的邏輯」：照 Edward 的強度疊在 AI 原本的後驗上，逐條檢查 Edward 原話的排序（不是門檻）。
 *     兩條 Edward 的排序第 1 步的邏輯也做不出來，記在「recorded」測試裡（不藏）。
 *   - Spot 的「預設（校正後）」：預設與練習房設定各跑一次，隊伍一定是 579／1235；忠臣視角和 Edward 不一樣的地方記在「recorded」測試裡。
 */
import { describe, expect, it, vi } from 'vitest';
import { AGENT_TUNING_ENV, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { overridesForTable } from './humanProfile';
import { withSeededRandom } from './benchmark/agreement';
import { bayesOptionsOf, bayesTeamClean, bayesWorlds, flowReadFired } from './belief/BayesBelief';
import {
  EDWARD_FLOW_1210, EDWARD_FLOW_1210_LOGIC, EDWARD_MERLIN_INFO_1210, FLOW_1210, FLOW_TERMS_1210, MERLIN_INFO_1210, TAINT_PAIR_1211, flowFeatures1210, flowLogs1210, flowMarks1210,
  flowReadApplies, flowReadParts, merlinInfoApplies1210, merlinInfoBaseline1210, percivalMerlinInfo1210, type FlowTerm1210,
} from './belief/flowRead1210';
import {
  PERCIVAL_FLOW_COMMON_BAD, PERCIVAL_FLOW_COMMON_GOOD, PERCIVAL_FLOW_LAKE, PERCIVAL_FLOW_MERLIN_SLOT, PERCIVAL_FLOW_TOLERANCE, PERCIVAL_FLOW_VOUCH, percivalFlowLeadApplies,
  percivalFlowLeadStats, percivalFlowLeadTeam, percivalFlowPick, percivalFlowPlain,
} from './PercivalFlowLead';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import { replayRule } from './explain';
import type { PlayerObservation, VoteRecord } from './types';

vi.setConfig({ testTimeout: 240_000 });

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];
const bit = (id: string): number => 1 << (Number(id.slice(1)) - 1);
const mask = (...seats: number[]): number => seats.reduce((a, s) => a | (1 << (s - 1)), 0);
const P = (s: number): string => `P${s}`;

/** 一筆提議：隊長、隊、隊外白（其他人反對；隊上的人贊成）。 */
function rec(round: number, attempt: number, leader: number, team: number[], whites: number[] = [], approved = false): VoteRecord {
  const votes: Record<string, boolean> = {};
  for (const id of IDS) votes[id] = team.includes(Number(id.slice(1))) || whites.includes(Number(id.slice(1)));
  return { round, attempt, leader: P(leader), team: team.map(P), approved, votes };
}

function obsOf(voteHistory: VoteRecord[], partial: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P5', myRole: 'loyal', myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: 1, currentLeader: 'P5', failCount: voteHistory.length, questResults: [], gamePhase: 'team_select', voteHistory, questHistory: [],
    proposedTeam: [], lakeHistory: [], ...partial,
  } as PlayerObservation;
}

/** 單一世界（紅方集合）的某一個特徵計數。 */
function feat(obs: PlayerObservation, reds: number[], term: FlowTerm1210, thumbs: string[] = []): number {
  const F = flowFeatures1210(obs, [mask(...reds)], bit, thumbs);
  return F ? F[0][FLOW_TERMS_1210.indexOf(term)] : 0;
}
/** 單一世界照 Edward 的強度的對數權重。 */
function edwardLog(obs: PlayerObservation, reds: number[], thumbs: string[] = []): number {
  const out = flowLogs1210(obs, [mask(...reds)], bit, thumbs, EDWARD_FLOW_1210_LOGIC);
  return out ? out[0] : 0;
}

const PRACTICE = overridesForTable('avgHuman', { practice: true }) as Partial<AgentTuning>;
const SETTINGS: [string, Partial<AgentTuning> | undefined][] = [['default', undefined], ['practice', PRACTICE]];
const SPOT2 = ['137', '249', '359', '479'];
const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));

function scenario(roles: string, record: string[]): PlayerObservation {
  const built = buildScenario({ id: 'flow1210', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: '5' }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}

function tuningOf(ov: Partial<AgentTuning> | undefined, extra: Partial<AgentTuning> = {}): AgentTuning {
  return (new HeuristicAgent('P5', undefined, undefined, { ...(ov ?? {}), ...extra }) as unknown as { tuning: AgentTuning }).tuning;
}

/** 每個座位的 P(紅)：程式的後驗。 */
function pRed(obs: PlayerObservation, tuning: AgentTuning): Map<string, number> {
  const p = bayesWorlds(obs, bayesOptionsOf(tuning));
  return new Map(obs.allPlayerIds.map((id) => [id, p.worlds.reduce((a, w, i) => a + ((w & p.bitOf(id)) !== 0 ? p.wts[i] : 0), 0)]));
}

/** 照 Edward 的強度：AI 原本的後驗（三個開關關著）× exp(Edward 的資訊流)，派西再疊 Edward 的梅林資訊（ε 0.03、γ 1、κ 3）。 */
function edwardWorlds(obs: PlayerObservation, ov: Partial<AgentTuning> | undefined): { worlds: readonly number[]; wts: number[]; bitOf: (id: string) => number } {
  const base = bayesWorlds(obs, bayesOptionsOf(tuningOf(ov, { flowRead1210: 0, percivalMerlinInfo: 0, percivalFlowLead: 0 })));
  const thumbs = obs.myRole === 'percival' ? obs.knownWizards ?? [] : [];
  let w = [...base.wts];
  const lp = flowLogs1210(obs, base.worlds, base.bitOf, thumbs, EDWARD_FLOW_1210_LOGIC);
  if (lp) { w = w.map((x, i) => x * Math.exp(lp[i])); const z = w.reduce((a, b) => a + b, 0); w = w.map((x) => x / z); }
  if (obs.myRole === 'percival') {
    const mi = percivalMerlinInfo1210(obs, base.worlds, w, base.bitOf, EDWARD_MERLIN_INFO_1210);
    if (mi) { const z = mi.wts.reduce((a, b) => a + b, 0); w = mi.wts.map((x) => x / z); }
  }
  return { worlds: base.worlds, wts: w, bitOf: base.bitOf };
}
function shareOf(p: { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number }, ids: readonly string[]): Map<string, number> {
  return new Map(ids.map((id) => [id, p.worlds.reduce((a, w, i) => a + ((w & p.bitOf(id)) !== 0 ? p.wts[i] : 0), 0)]));
}
/** 每個 hi 都比每個 lo 更像紅。 */
function above(r: Map<string, number>, hi: number[], lo: number[]): void {
  for (const h of hi) for (const l of lo) expect(r.get(P(h))!, `${ch(P(h))} above ${ch(P(l))}`).toBeGreaterThan(r.get(P(l))!);
}

function teamsOf(obs: PlayerObservation, ov: Partial<AgentTuning> | undefined, seeds: number, extra: Partial<AgentTuning> = {}): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < seeds; i++) {
    const a = withSeededRandom(`flow1210-${i}`, () => {
      const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, { ...(ov ?? {}), ...extra });
      agent.onGameStart(obs);
      return agent.act(obs);
    });
    if (a.type !== 'team_select') throw new Error('expected a team');
    const t = a.teamIds.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
    out.set(t, (out.get(t) ?? 0) + 1);
  }
  return out;
}

describe('switches', () => {
  it('on in the default (Edward「當然是全套用」), off in the legacy table, flags and env', () => {
    expect(DEFAULT_AGENT_TUNING.flowRead1210).toBe(1);
    expect(DEFAULT_AGENT_TUNING.percivalMerlinInfo).toBe(1);
    expect(DEFAULT_AGENT_TUNING.percivalFlowLead).toBe(1);
    expect(LEGACY_AGENT_TUNING.flowRead1210).toBe(0);
    expect(LEGACY_AGENT_TUNING.percivalMerlinInfo).toBe(0);
    expect(LEGACY_AGENT_TUNING.percivalFlowLead).toBe(0);
    expect(parseTuningFlag('flowRead1210')).toEqual({ flowRead1210: 1 });
    expect(parseTuningFlag('flowRead1210=3')).toEqual({ flowRead1210: 3 });
    expect(() => parseTuningFlag('flowRead1210=4')).toThrow();
    expect(parseTuningFlag('percivalMerlinInfo=0')).toEqual({ percivalMerlinInfo: 0 });
    expect(parseTuningFlag('percivalFlowLead')).toEqual({ percivalFlowLead: 1 });
    expect(() => parseTuningFlag('percivalFlowLead=2')).toThrow();
    expect(AGENT_TUNING_ENV.flowRead1210).toBe('AVALON_TUNING_FLOW_READ_1210');
    const d = describeAgentTuning(DEFAULT_AGENT_TUNING);
    for (const k of ['flowRead1210=1', 'percivalMerlinInfo=1', 'percivalFlowLead=1']) expect(d).toContain(k);
  });

  it('bayesOptionsOf: the option follows the switches; the recursive reader level 0 never reads it', () => {
    expect(bayesOptionsOf(DEFAULT_AGENT_TUNING).flowRead).toEqual({ termPhases: 1, merlinPhases: 1 });
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 0, percivalMerlinInfo: 0 }).flowRead).toBeUndefined();
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 0 }).flowRead).toEqual({ termPhases: 0, merlinPhases: 1 });
    // 審查 #1：資訊流的階段不帶著梅林資訊走（梅林資訊永遠只在挑隊）。
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 2 }).flowRead).toEqual({ termPhases: 2, merlinPhases: 1 });
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 3, percivalMerlinInfo: 0 }).flowRead).toEqual({ termPhases: 3, merlinPhases: 0 });
    const o = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, beliefRecursive: 1 });
    expect(o.recursiveLevel0?.flowRead).toBeUndefined();
  });

  it('gate: blue loyal / Percival seats of 10-player games at the picked phases only (Merlin, reds, public views untouched)', () => {
    const cfg = { termPhases: 1, merlinPhases: 1 };
    const o = obsOf([rec(1, 1, 1, [1, 3, 7])]);
    expect(flowReadApplies(cfg, o)).toBe(true);
    expect(flowReadApplies(cfg, { ...o, myRole: 'percival' })).toBe(true);
    expect(flowReadApplies(cfg, { ...o, myRole: 'merlin' })).toBe(false);
    expect(flowReadApplies(cfg, { ...o, myTeam: 'evil', seatTeam: 'evil', myRole: 'morgana' })).toBe(false);
    expect(flowReadApplies(cfg, { ...o, publicLoyalView: true })).toBe(false);
    expect(flowReadApplies(cfg, { ...o, redLoyalView: true })).toBe(false);
    expect(flowReadApplies(cfg, { ...o, gamePhase: 'team_vote' })).toBe(false);
    expect(flowReadApplies({ ...cfg, termPhases: 3 }, { ...o, gamePhase: 'team_vote' })).toBe(true);
    expect(flowReadApplies(cfg, { ...o, allPlayerIds: IDS.slice(0, 9), playerCount: 9 })).toBe(false);
    expect(flowReadApplies({ termPhases: 0, merlinPhases: 0 }, o)).toBe(false);
  });

  it('review #1: the flow terms and the Merlin info have separate phase gates', () => {
    const o = obsOf([rec(1, 1, 1, [1, 3, 7])], { myRole: 'percival', knownWizards: ['P2', 'P9'] });
    const vote = { ...o, gamePhase: 'team_vote' as const };
    // flowRead1210 = 2（只有投票）：梅林資訊還是在挑隊讀、投票不讀。
    const c2 = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 2 }).flowRead!;
    expect(flowReadParts(c2, o)).toEqual({ terms: false, merlinInfo: true });
    expect(flowReadParts(c2, vote)).toEqual({ terms: true, merlinInfo: false });
    const c3 = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 3 }).flowRead!;
    expect(flowReadParts(c3, vote)).toEqual({ terms: true, merlinInfo: false });
    // 資訊流強度全 0：flowRead1210 1／2／3 的後驗逐字一樣（只剩梅林資訊，而它不跟著資訊流的階段）。
    const s3 = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const at = (v: number, obs: PlayerObservation): number[] => [...bayesWorlds(obs, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: v })).wts];
    for (const obs of [s3, { ...s3, gamePhase: 'team_vote' as const, proposedTeam: ['P5', 'P1', 'P2', 'P3'] }]) {
      expect(at(2, obs)).toEqual(at(1, obs));
      expect(at(3, obs)).toEqual(at(1, obs));
    }
  });
});

describe('strengths: the real-game calibration (2026-12-11)', () => {
  it('every flow strength is the data fit on top of the AI\'s own posterior (all 0), except taintPair (2026-12-11: Edward calls it ahead-of-public info → the alone strength), never above Edward', () => {
    for (const t of FLOW_TERMS_1210) {
      expect(FLOW_1210[t]).toBe(t === 'taintPair' ? TAINT_PAIR_1211 : 0);
      expect(FLOW_1210[t]).toBeLessThanOrEqual(EDWARD_FLOW_1210[t]);
    }
    expect(TAINT_PAIR_1211).toBeGreaterThan(0);
    // 沒有人帶「之前洗過我」的人：資訊流各項不改後驗（loyal 的讀法和三個開關關著一模一樣）。
    const o = obsOf([rec(1, 1, 1, [1, 2, 3], [8])]);
    expect(flowLogs1210(o, [mask(8), mask(1)], bit, [])).toBeNull();
  });

  it('Merlin info: ε 0.03, γ 0.5, κ 0.4 — inside Edward\'s bounds (ε not below 0.03, γ and κ not above 1 and 3)', () => {
    expect(MERLIN_INFO_1210).toEqual({ eps: 0.03, kappa: 0.4, temper: 0.5 });
    expect(MERLIN_INFO_1210.eps).toBeGreaterThanOrEqual(EDWARD_MERLIN_INFO_1210.eps);
    expect(MERLIN_INFO_1210.kappa).toBeLessThanOrEqual(EDWARD_MERLIN_INFO_1210.kappa);
    expect(MERLIN_INFO_1210.temper).toBeLessThanOrEqual(EDWARD_MERLIN_INFO_1210.temper);
  });
});

describe('flowRead1210: each feature (me = 5; one world at a time; log weights with Edward\'s strengths)', () => {
  it('hostile (T1): an outside white on a team without me, not when I am on it (information order)', () => {
    const o = obsOf([rec(1, 1, 1, [1, 2, 3], [8])]);
    expect(flowMarks1210(o).hostile.get('P8')).toBe(1);
    expect(feat(o, [8], 'hostile')).toBe(1);
    expect(edwardLog(o, [8])).toBeCloseTo(EDWARD_FLOW_1210.hostile, 12);
    const withMe = obsOf([rec(1, 1, 1, [1, 3, 5], [8])]);
    expect(flowMarks1210(withMe).hostile.has('P8')).toBe(false);
    expect(feat(withMe, [8], 'hostile')).toBe(0);
  });

  it('hostileOther: 0 whited a team without me first; 8 then whites a team with me and without 0 → 8\'s white is hostile to 0 (8 red, 0 blue)', () => {
    // Spot 3 前三筆：126 0+、249、135 8+（3 派過 5）。「這時 8 的白球反而是對 0 有敵意」
    const o = obsOf([rec(1, 1, 1, [1, 2, 6], [10]), rec(1, 2, 2, [2, 4, 9]), rec(1, 3, 3, [1, 3, 5], [8])]);
    expect(flowMarks1210(o).hostileOther).toEqual([['P8', 'P10']]);
    expect(flowMarks1210(o).hostile.has('P8')).toBe(false);
    expect(feat(o, [8], 'hostileOther')).toBe(1);
    expect(feat(o, [8, 10], 'hostileOther')).toBe(0);
    expect(feat(o, [10], 'hostileOther')).toBe(0);
  });

  it('quick (T2): the next leader takes the seat that just outside-whited', () => {
    // 1-3 3 派 135、8 隊外白；1-4 4 派 378（同 Spot 3）。8 白的隊有我 → T1 不算，只有 T2。
    const o = obsOf([rec(1, 1, 3, [1, 3, 5], [8]), rec(1, 2, 4, [3, 7, 8])]);
    expect(flowMarks1210(o).quick).toEqual(['P4']);
    expect(feat(o, [4], 'quick')).toBe(1);
    // 不是緊接的下一筆：quick 不算，quickAny 算。
    const late = obsOf([rec(1, 1, 3, [1, 3, 5], [8]), rec(1, 2, 6, [6, 9, 2]), rec(1, 3, 4, [3, 7, 8])]);
    expect(flowMarks1210(late).quick).toEqual([]);
    expect(flowMarks1210(late).quickAny).toEqual(['P4']);
  });

  it('taint (C): a leader per T1-marked seat on his team', () => {
    // 2 帶了 9；9 之前開白洗過我（隊上沒有我）。中間隔一筆，T2（馬上選）不算。
    const o = obsOf([rec(1, 1, 1, [1, 3, 7], [9]), rec(1, 2, 3, [3, 6, 8]), rec(1, 3, 2, [2, 4, 9])]);
    expect(flowMarks1210(o).quick).toEqual([]);
    expect(feat(o, [2], 'taint')).toBe(1);
    expect(feat(o, [9], 'hostile')).toBe(1);
  });

  it('ingratitude (T4, corrected): B ignores A who put B on a team AND takes a seat from A\'s opponent (a disjoint team proposed after A\'s)', () => {
    // Spot 2 前三筆：1 派 137、2 接在後面派 249（反對 1）、3 派 359（3 不帶 1，卻帶了 2 的 9）。
    const o = obsOf([rec(1, 1, 1, [1, 3, 7]), rec(1, 2, 2, [2, 4, 9]), rec(1, 3, 3, [3, 5, 9])]);
    expect(flowMarks1210(o).ingratitude).toEqual(['P3']);
    expect(feat(o, [3], 'ingratitude')).toBe(1);
    // 反對的隊在 A 之前（不是「接在 A 後面反對 A」）：校正版不算，第 1 步的舊寫法算。
    const before = obsOf([rec(1, 1, 2, [2, 4, 9]), rec(1, 2, 1, [1, 3, 7]), rec(1, 3, 3, [3, 6, 9])]);
    expect(flowMarks1210(before).ingratitude).toEqual([]);
    expect(flowMarks1210(before).ingratOld).toEqual(['P3']);
    // 只帶到我（O 的隊上的我）不算「認 A 的反對者的資訊」。
    const meOnly = obsOf([rec(1, 1, 1, [1, 3, 7]), rec(1, 2, 2, [2, 4, 5]), rec(1, 3, 3, [3, 5, 8])]);
    expect(flowMarks1210(meOnly).ingratitude).toEqual([]);
    expect(flowMarks1210(meOnly).ingratExcl).toEqual(['P3']);
  });

  it('opposed (T7): members of a team a red leader opposed lean good', () => {
    const o = obsOf([rec(1, 1, 1, [1, 3, 7]), rec(1, 2, 2, [2, 4, 9])]);
    // 2 紅、7 紅：2 反對 137（不重疊）→ 7 扣。
    expect(feat(o, [2, 7], 'opposed') - feat(o, [2], 'opposed')).toBe(-1);
    expect(edwardLog(o, [2, 7]) - edwardLog(o, [2]) - edwardLog(o, [7])).toBeCloseTo(-EDWARD_FLOW_1210.opposed, 12);
    // 2 不紅：不扣。
    expect(feat(o, [7], 'opposed')).toBe(0);
  });

  it('stack (T8, corrected scope): a red leader takes a red seat another leader proposed first — the earlier leader need not be red', () => {
    const o = obsOf([rec(1, 1, 2, [2, 4, 9]), rec(1, 2, 3, [3, 6, 9])]);
    // 3、9 紅：3 疊 2 先派的 9 → 算（2 不紅也算；舊寫法 stackNarrow 要 2 也紅）。
    expect(feat(o, [3, 9], 'stack')).toBe(1);
    expect(feat(o, [3, 9], 'stackNarrow')).toBe(0);
    expect(feat(o, [2, 3, 9], 'stackNarrow')).toBe(1);
    // 9 不紅、或 3 不紅：不算。
    expect(feat(o, [3], 'stack')).toBe(0);
    expect(feat(o, [9], 'stack')).toBe(0);
  });

  it('pushedFail (T9): every off-team approver of a team that went and failed, the leader included', () => {
    const o = obsOf([rec(1, 1, 4, [3, 7, 8], [1, 4, 9], true)], {
      questHistory: [{ round: 1, team: ['P3', 'P7', 'P8'], result: 'fail', failCount: 1 }], questResults: ['fail'], currentRound: 2,
    });
    const m = flowMarks1210(o);
    expect([...m.pushedFail.keys()].sort()).toEqual(['P1', 'P4', 'P9']);
    // 4 是隊長：T1 不算（隊長），T9 算。
    expect(feat(o, [4], 'pushedFail')).toBe(1);
    expect(feat(o, [4], 'hostile')).toBe(0);
    expect(edwardLog(o, [1])).toBeCloseTo(EDWARD_FLOW_1210.hostile + EDWARD_FLOW_1210.pushedFail, 12);
  });

  it('noGrounds (T6, Percival only): a blue leader takes this world\'s Merlin when only red leaders had proposed him', () => {
    const o = obsOf([rec(1, 1, 2, [2, 4, 9]), rec(1, 2, 3, [3, 5, 9])], { myRole: 'percival', knownWizards: ['P2', 'P9'] });
    // 9 是梅林（2 紅）的世界：3 藍 → −1；3 紅 → 不算。
    expect(feat(o, [2], 'noGrounds', ['P2', 'P9'])).toBe(-1);
    expect(feat(o, [2, 3], 'noGrounds', ['P2', 'P9'])).toBe(0);
    expect(feat(o, [2], 'noGrounds')).toBe(0);
  });

  it('taintPair (2026-12-11): a leader takes a seat that washed me BEFORE his proposal → leader and seat on the same side; later whites do not count', () => {
    // 1-1 1 派 123，8 隊外白（沒有我 5 → 8 洗過我）；1-2 2 派 2、8、4 → [2, 8]。1-3 3 派 3、6、7，9 隊外白（之後才洗）；1-4 4 派 4、9、0 → [4, 9]。
    const o = obsOf([rec(1, 1, 1, [1, 2, 3], [8]), rec(1, 2, 2, [2, 8, 4]), rec(1, 3, 3, [3, 6, 7], [9]), rec(1, 4, 4, [4, 9, 10])]);
    expect(flowMarks1210(o).taintPairs).toEqual([['P2', 'P8'], ['P4', 'P9']]);
    expect(feat(o, [2, 8], 'taintPair')).toBe(2); // 2、8 同紅；4、9 同藍
    expect(feat(o, [2, 9], 'taintPair')).toBe(0);
    expect(feat(o, [2, 8, 4, 9], 'taintPair')).toBe(2);
    // 預設強度：只有 taintPair 不是 0 → 對數權重 = 0.2 × 同一邊的對數。
    expect(flowLogs1210(o, [mask(2, 8), mask(2, 9)], bit, [])).toEqual([2 * TAINT_PAIR_1211, 0]);
    // 隊上有我的隊的隊外白不算洗我。
    const o2 = obsOf([rec(1, 1, 1, [1, 5, 3], [8]), rec(1, 2, 2, [2, 8, 4])]);
    expect(flowMarks1210(o2).taintPairs).toEqual([]);
  });

  it('rounds 3+ and forced proposals are not read', () => {
    expect(flowFeatures1210(obsOf([rec(3, 1, 1, [1, 2, 3, 4], [8])], { currentRound: 3 }), [mask(8)], bit, [])).toBeNull();
    expect(flowFeatures1210(obsOf([rec(1, 5, 1, [1, 2, 3], [8])]), [mask(8)], bit, [])).toBeNull();
  });
});

describe('percivalMerlinInfo', () => {
  const thumbs = ['P2', 'P9'];
  const o = obsOf([rec(1, 1, 2, [2, 4, 9])], { myRole: 'percival', knownWizards: thumbs });
  // 世界：(a) 2 紅 9 梅林、(b) 9 紅 2 梅林，各兩個。
  const worlds = [mask(2, 1), mask(2, 3), mask(9, 1), mask(9, 3)];
  const wts = [0.25, 0.25, 0.25, 0.25];

  it('a thumb proposing the other thumb: Edward\'s strength makes him almost surely not Merlin; the calibrated one leans the same way (real games: 17% are Merlin)', () => {
    // 一致性 = ε ÷ 沒資訊的基準（3 人隊、9 個其他座位、這幾個世界 2 紅）；沒派過自己的 9 = 1（中性）。
    const b = merlinInfoBaseline1210(3, 10, 2, EDWARD_MERLIN_INFO_1210.eps);
    const ed = percivalMerlinInfo1210(o, worlds, wts, bit, EDWARD_MERLIN_INFO_1210)!;
    expect(ed.consistency[0]).toBeCloseTo(0.03 / b, 12);
    expect(ed.consistency[1]).toBe(1);
    expect(ed.pFirstBefore).toBeCloseTo(0.5, 12);
    expect(ed.pFirstAfter).toBeLessThan(0.01);
    const cal = percivalMerlinInfo1210(o, worlds, wts, bit)!;
    expect(cal.pFirstAfter).toBeCloseTo(1 / (1 + (b / MERLIN_INFO_1210.eps) ** MERLIN_INFO_1210.kappa), 6);
    expect(cal.pFirstAfter).toBeLessThan(0.5);
  });

  it('within a thumb world: Merlin\'s left-out seats lean red, his picks good (γ tempers it)', () => {
    const o3 = obsOf([rec(1, 1, 3, [1, 3, 5])], { myRole: 'percival', knownWizards: ['P3', 'P6'] });
    // 每個世界 3 紅（9 固定紅）：3 帶了 1，1 紅只能是看不到的莫德雷德（另一根姆指以外 2 個紅裡的一個）。
    const w = [mask(6, 1, 9), mask(6, 8, 9), mask(3, 1, 9), mask(3, 8, 9)];
    for (const params of [EDWARD_MERLIN_INFO_1210, MERLIN_INFO_1210]) {
      const mi = percivalMerlinInfo1210(o3, w, [0.25, 0.25, 0.25, 0.25], bit, params)!;
      expect(mi.wts[0]).toBeLessThan(mi.wts[1]);
      expect(mi.consistency[0]).toBeGreaterThan(1);
      expect(mi.pFirstAfter).toBeGreaterThan(mi.pFirstBefore);
    }
    const ed = percivalMerlinInfo1210(o3, w, [0.25, 0.25, 0.25, 0.25], bit, EDWARD_MERLIN_INFO_1210)!;
    const cal = percivalMerlinInfo1210(o3, w, [0.25, 0.25, 0.25, 0.25], bit)!;
    expect(cal.wts[1] / cal.wts[0]).toBeLessThan(ed.wts[1] / ed.wts[0]);
    // 審查 #2：莫德雷德的機率是 1 / (紅人數 − 1)＝1/2（γ 1：世界內照係數整個讀）。
    expect(ed.wts[1] / ed.wts[0]).toBeCloseTo(2, 9);
  });

  /** 10 人局、我 = 5：9 個其他座位 4 紅、兩根姆指剛好一紅的所有世界（均勻）。 */
  function uniformThumbWorlds(A: number, B: number): number[] {
    const out: number[] = [];
    for (let m = 0; m < 1 << 10; m++) {
      if ((m & bit('P5')) !== 0) continue;
      let c = 0;
      for (let x = m; x; x &= x - 1) c++;
      if (c !== 4) continue;
      if (((m & bit(P(A))) !== 0) === ((m & bit(P(B))) !== 0)) continue;
      out.push(m);
    }
    return out;
  }

  it('review #2: evidence is per proposal against a no-information baseline — leading first, leading twice or a bigger team is not punished; a silent thumb is neutral', () => {
    // 審查的例子：第 2 局，姆指 2 派自己＋3 個人（沒有 9、沒有我），9 還沒派過自己。均勻先驗下以前 c(2) ≈ 0.25 < 0.5 → 2 被推向莫甘娜。
    const w = uniformThumbWorlds(2, 9);
    const u = w.map(() => 1 / w.length);
    const one = obsOf([rec(1, 1, 1, [1, 3, 7]), rec(2, 1, 2, [2, 4, 6, 8])], { myRole: 'percival', knownWizards: ['P2', 'P9'], currentRound: 2 });
    const two = obsOf([rec(1, 1, 2, [2, 4, 6]), rec(2, 1, 2, [2, 4, 6, 8])], { myRole: 'percival', knownWizards: ['P2', 'P9'], currentRound: 2 });
    for (const obs of [one, two]) {
      const mi = percivalMerlinInfo1210(obs, w, u, bit)!;
      expect(mi.consistency[1]).toBe(1);
      expect(mi.pFirstBefore).toBeCloseTo(0.5, 12);
      // 沒有帶 9（梅林那一邊一定是紅的人）：只會稍微更像梅林，不會被推向莫甘娜。
      expect(mi.pFirstAfter).toBeGreaterThanOrEqual(mi.pFirstBefore);
      expect(mi.consistency[0]).toBeGreaterThan(1);
    }
    // 均勻先驗下，隊員亂選（把我和 9 也算進去）時一致性的期望值正好是 1：基準就是這個期望值。
    const b = merlinInfoBaseline1210(4, 10, 4, MERLIN_INFO_1210.eps);
    expect(b).toBeGreaterThan(0);
    expect(b).toBeLessThan(1);
  });

  it('review #3: numerically stable — tiny / zero masses, ε = 0, κ = 0 never give NaN or wipe a class out', () => {
    const w = [mask(2, 1), mask(2, 3), mask(9, 1), mask(9, 3)];
    // 9 是梅林的世界只有 1e-17：以前 p0 = 1、1 − q = 0 → 那一類整個變成 0。
    const tiny = [0.5, 0.5, 1e-17, 1e-17];
    const mi = percivalMerlinInfo1210(o, w, tiny, bit)!;
    expect(mi.wts.every(Number.isFinite)).toBe(true);
    expect(mi.wts[2]).toBeGreaterThan(0);
    // ε = 0：2 派了 9 → 2 是梅林的世界全部不一致（c = 0），κ = 0 與 κ > 0 都不會出現 NaN。
    for (const kappa of [0, 0.4, 3]) {
      const z = percivalMerlinInfo1210(o, w, wts, bit, { eps: 0, kappa, temper: 1 });
      expect(z).not.toBeNull();
      expect(z!.wts.every(Number.isFinite)).toBe(true);
    }
    // κ = 0：只有世界內的重分配，姆指分法不動。
    const k0 = percivalMerlinInfo1210(o, w, wts, bit, { eps: 0.03, kappa: 0, temper: 0.3 })!;
    expect(k0.pFirstAfter).toBe(k0.pFirstBefore);
    // 不正常的權重不讀。
    expect(percivalMerlinInfo1210(o, w, [NaN, 0.5, 0.5, 0.5], bit)).toBeNull();
  });

  it('review #9: duplicate or missing thumbs are not read', () => {
    const dup = { ...o, knownWizards: ['P2', 'P2'] };
    expect(percivalMerlinInfo1210(dup, worlds, wts, bit)).toBeNull();
    expect(percivalMerlinInfo1210({ ...o, knownWizards: undefined }, worlds, wts, bit)).toBeNull();
    const g = obsOf([rec(1, 1, 2, [2, 4, 9]), rec(1, 2, 3, [3, 5, 9])], { myRole: 'percival', knownWizards: ['P9', 'P9'] });
    expect(feat(g, [2], 'noGrounds', ['P9', 'P9'])).toBe(0);
  });

  it('gate: no own lake on a thumb, Percival only, nothing when neither thumb proposed himself', () => {
    expect(merlinInfoApplies1210(o)).toBe(true);
    expect(merlinInfoApplies1210({ ...o, myLakeResults: [{ round: 2, targetId: 'P9', result: 'good' }] } as PlayerObservation)).toBe(false);
    expect(merlinInfoApplies1210({ ...o, myRole: 'loyal' })).toBe(false);
    expect(percivalMerlinInfo1210(obsOf([rec(1, 1, 1, [1, 3, 7])], { myRole: 'percival', knownWizards: thumbs }), worlds, wts, bit)).toBeNull();
  });
});

describe('percivalFlowLead: gate and the two worlds (Edward 2026-12-11)', () => {
  it('Percival leading, 10 players, 1-2 onward or round 2 (1-1 stays with percivalR1Seats)', () => {
    const t = DEFAULT_AGENT_TUNING;
    const base = obsOf([rec(1, 1, 4, [4, 7, 9])], { myRole: 'percival', knownWizards: ['P2', 'P9'] });
    expect(percivalFlowLeadApplies(t, base)).toBe(true);
    expect(percivalFlowLeadApplies(t, { ...base, voteHistory: [] })).toBe(false);
    expect(percivalFlowLeadApplies(t, { ...base, currentRound: 3 })).toBe(false);
    expect(percivalFlowLeadApplies(t, { ...base, currentLeader: 'P6' })).toBe(false);
    expect(percivalFlowLeadApplies(t, { ...base, myRole: 'loyal' })).toBe(false);
    expect(percivalFlowLeadApplies({ ...t, percivalFlowLead: 0 }, base)).toBe(false);
  });

  it('nothing fired → the action comes back unchanged', () => {
    const o = obsOf([rec(1, 1, 4, [4, 6, 8])], { myRole: 'percival', knownWizards: ['P2', 'P9'] });
    const a = { type: 'team_select' as const, teamIds: ['P5', 'P6', 'P7'] };
    expect(flowReadFired(o, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 0, percivalMerlinInfo: 0 }))).toBe(false);
    expect(percivalFlowLeadTeam({ ...DEFAULT_AGENT_TUNING, flowRead1210: 0, percivalMerlinInfo: 0 }, o, a)).toBe(a);
    expect(flowReadFired(o, bayesOptionsOf(DEFAULT_AGENT_TUNING))).toBe(false);
  });

  it('constants: Merlin slot below 1, tolerance in (0, 1), common-good below common-bad, vouch above 1, lake below 1', () => {
    expect(PERCIVAL_FLOW_MERLIN_SLOT).toBeGreaterThan(0);
    expect(PERCIVAL_FLOW_MERLIN_SLOT).toBeLessThan(1);
    expect(PERCIVAL_FLOW_TOLERANCE).toBeGreaterThan(0);
    expect(PERCIVAL_FLOW_TOLERANCE).toBeLessThan(1);
    expect(PERCIVAL_FLOW_COMMON_GOOD).toBeLessThan(PERCIVAL_FLOW_COMMON_BAD);
    expect(PERCIVAL_FLOW_VOUCH).toBeGreaterThan(1);
    expect(PERCIVAL_FLOW_LAKE).toBeLessThan(1);
  });

  it('two worlds: weights from the posterior; per-world reads; common info = agreed within tolerance; a thumb is polarized (clean 0 in the other world)', () => {
    const obs = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const t = DEFAULT_AGENT_TUNING;
    const pick = withSeededRandom('pick', () => percivalFlowPick(t, obs))!;
    const [A, B] = pick.worlds.thumbs;
    expect([A, B]).toEqual(obs.knownWizards);
    expect(pick.worlds.weight[0] + pick.worlds.weight[1]).toBeCloseTo(1, 12);
    expect(pick.pFirstMerlin).toBe(pick.worlds.weight[0]);
    // 世界 A 裡 A 藍 B 紅、世界 B 反過來。
    expect(pick.worlds.red[0].get(A)).toBe(0);
    expect(pick.worlds.red[0].get(B)).toBeCloseTo(1, 12);
    expect(pick.worlds.red[1].get(B)).toBe(0);
    for (const id of pick.worlds.commonGood) for (const k of [0, 1] as const) expect(pick.worlds.red[k].get(id)!).toBeLessThanOrEqual(PERCIVAL_FLOW_COMMON_GOOD);
    for (const id of pick.worlds.commonBad) for (const k of [0, 1] as const) expect(pick.worlds.red[k].get(id)!).toBeGreaterThanOrEqual(PERCIVAL_FLOW_COMMON_BAD);
    // 每一型最好的隊：派 A 的隊只有 A、派 B 的只有 B；派 A 的隊在世界 B 一定不乾淨（極化）。
    expect(pick.best.polarA!.team).toContain(A);
    expect(pick.best.polarA!.team).not.toContain(B);
    expect(pick.best.polarA!.clean[1]).toBe(0);
    expect(pick.best.polarB!.clean[0]).toBe(0);
    expect(pick.best.smooth!.team.some((id) => id === A || id === B)).toBe(false);
    for (const k of ['smooth', 'polarA', 'polarB'] as const) expect(pick.best[k]!.team).toContain('P5');
    // 兩根同時帶不能派。
    expect(pick.scoreOf(['P5', A, B, 'P2'])).toBeNull();
  });

  it('score: the leaned world in full, the other world × τ, a thumb × θ in his own world; forced = the whole posterior\'s clean probability', () => {
    const s3 = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const p3 = withSeededRandom('pick', () => percivalFlowPick(DEFAULT_AGENT_TUNING, s3))!;
    const L = p3.worlds.lean;
    const wl = p3.worlds.weight[L];
    const wo = PERCIVAL_FLOW_TOLERANCE * p3.worlds.weight[1 - L];
    const opts = bayesOptionsOf(DEFAULT_AGENT_TUNING);
    for (const k of ['smooth', 'polarA', 'polarB'] as const) {
      const c = p3.best[k]!;
      const slot: [number, number] = [k === 'polarA' ? PERCIVAL_FLOW_MERLIN_SLOT : 1, k === 'polarB' ? PERCIVAL_FLOW_MERLIN_SLOT : 1];
      const raw = (wl * c.clean[L] * slot[L] + wo * c.clean[1 - L] * slot[1 - L]) / (wl + wo);
      // 分數 ÷ raw = vouch／lake 的乘數（1.05 的整數次方 × 可能的 0.98）。
      const r = c.score / raw;
      const k105 = Math.log(r) / Math.log(PERCIVAL_FLOW_VOUCH);
      const k105l = Math.log(r / PERCIVAL_FLOW_LAKE) / Math.log(PERCIVAL_FLOW_VOUCH);
      expect(Math.min(Math.abs(k105 - Math.round(k105)), Math.abs(k105l - Math.round(k105l)))).toBeLessThan(1e-6);
    }
    // 強制局：分數 = 整個後驗的乾淨 × vouch／lake（沒有 θ、τ）。
    const s2 = { ...scenario('324059', SPOT2), currentLeader: 'P5' };
    const p2 = withSeededRandom('pick', () => percivalFlowPick(DEFAULT_AGENT_TUNING, s2))!;
    expect(p2.worlds.forced).toBe(true);
    const r2 = p2.score / bayesTeamClean(s2, p2.team, bayesOptionsOf(DEFAULT_AGENT_TUNING))!;
    const k2 = Math.log(r2) / Math.log(PERCIVAL_FLOW_VOUCH);
    const k2l = Math.log(r2 / PERCIVAL_FLOW_LAKE) / Math.log(PERCIVAL_FLOW_VOUCH);
    expect(Math.min(Math.abs(k2 - Math.round(k2)), Math.abs(k2l - Math.round(k2l)))).toBeLessThan(1e-6);
    void opts;
  });
});

describe('percivalFlowLead: review fixes (round 1, carried over)', () => {
  it('review #4: Percival is on every team; holding the lake himself costs nothing', () => {
    // 第 1 局第 2 次提議：首湖持湖者 = 第一個隊長的上家 = 5 家（我）。
    const o = obsOf([rec(1, 1, 6, [6, 7, 8])], { myRole: 'percival', knownWizards: ['P2', 'P9'], currentLeader: 'P5', failCount: 1 });
    const pick = withSeededRandom('pick', () => percivalFlowPick(DEFAULT_AGENT_TUNING, o));
    if (!pick) return; // 6 的隊沒有姆指自己上隊：梅林資訊兩個世界都沒有質量差時可能沒有候選；有的話一定有自己。
    for (const k of ['smooth', 'polarA', 'polarB'] as const) if (pick.best[k]) expect(pick.best[k]!.team).toContain('P5');
    expect(pick.scoreOf(['P6', 'P7', 'P8'])).toBeNull();
  });

  it('review #5: flowReadFired only when the weights really move (both thumbs put the other thumb on: the Merlin read is flat inside each class, c_A = c_B)', () => {
    const o = obsOf([rec(1, 1, 2, [2, 9, 1]), rec(1, 2, 9, [9, 2, 1])], { myRole: 'percival', knownWizards: ['P2', 'P9'], failCount: 2 });
    const t = DEFAULT_AGENT_TUNING;
    const p = bayesWorlds(o, bayesOptionsOf(t));
    const mi = percivalMerlinInfo1210(o, p.worlds, p.wts, p.bitOf)!;
    expect(mi).not.toBeNull();
    expect(mi.consistency[0]).toBeCloseTo(mi.consistency[1], 12);
    expect(flowReadFired(o, bayesOptionsOf(t))).toBe(false);
    const a = { type: 'team_select' as const, teamIds: ['P5', 'P6', 'P7'] };
    expect(percivalFlowLeadTeam(t, { ...o, currentLeader: 'P5' }, a)).toBe(a);
  });

  it('review #7: ties never use Math.random (replay gives the same team)', () => {
    const s3 = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const a = withSeededRandom('one', () => percivalFlowPick(DEFAULT_AGENT_TUNING, s3))!;
    const b = withSeededRandom('another', () => { for (let i = 0; i < 17; i++) Math.random(); return percivalFlowPick(DEFAULT_AGENT_TUNING, s3); })!;
    expect(b.team).toEqual(a.team);
    for (const k of ['smooth', 'polarA', 'polarB'] as const) expect(b.best[k]?.team).toEqual(a.best[k]?.team);
  });

  it('review #8: the explanation replay leaves the diagnostic counters alone', () => {
    const obs = scenario('324059', SPOT2);
    const agent = new HeuristicAgent(obs.myPlayerId);
    agent.onGameStart(obs);
    const real = withSeededRandom('ex', () => agent.act(obs));
    const before = { ...percivalFlowLeadStats };
    const r = withSeededRandom('different', () => replayRule(obs, agent, real, { forwardActive: true }))!;
    expect(r.rule.startsWith('派西照兩個世界挑隊')).toBe(true);
    expect(r.mismatch).toBe(false);
    expect({ ...percivalFlowLeadStats }).toEqual(before);
  });

  it('review #9: malformed thumbs → no pick (no throw)', () => {
    const o = obsOf([rec(1, 1, 6, [6, 7, 8])], { myRole: 'percival', currentLeader: 'P5', failCount: 1 });
    expect(percivalFlowPick(DEFAULT_AGENT_TUNING, { ...o, knownWizards: undefined })).toBeNull();
    expect(percivalFlowPick(DEFAULT_AGENT_TUNING, { ...o, knownWizards: ['P2', 'P2'] })).toBeNull();
    expect(percivalFlowPick(DEFAULT_AGENT_TUNING, { ...o, knownWizards: ['P2', 'P42'] })).toBeNull();
    expect(percivalFlowLeadApplies(DEFAULT_AGENT_TUNING, { ...o, knownWizards: ['P2', 'P2'] })).toBe(false);
  });

  it('re-check 2026-12-11: two equally weighted worlds → no lean (the thumb order / seat order never picks the leaned world); same team either way', () => {
    // 兩根姆指 1、2 都沒有出現在紀錄裡：兩個世界對稱。
    const o = obsOf([rec(1, 1, 6, [6, 7, 8], [9]), rec(1, 2, 7, [7, 8, 9], [6])], { myRole: 'percival', currentLeader: 'P5', failCount: 2 });
    const a = percivalFlowPick(DEFAULT_AGENT_TUNING, { ...o, knownWizards: ['P1', 'P2'] }, { loyalView: true })!;
    const b = percivalFlowPick(DEFAULT_AGENT_TUNING, { ...o, knownWizards: ['P2', 'P1'] }, { loyalView: true })!;
    expect(a.worlds.even).toBe(true);
    expect(b.worlds.even).toBe(true);
    expect([...a.team].sort()).toEqual([...b.team].sort());
    expect(a.score).toBeCloseTo(b.score, 12);
    const txt = percivalFlowPlain(o, a).plain;
    expect(txt).toContain('一樣可信');
    expect(txt).not.toMatch(/[0-9.]+%|0.[0-9]/);
  });
});

describe('explain: the two-worlds pick is described in plain logic, not reported as a mismatch', () => {
  it('Spot 2: the explanation names the two worlds, the common info and polarized vs smooth; no numbers, no English', () => {
    const obs = scenario('324059', SPOT2);
    const agent = new HeuristicAgent(obs.myPlayerId);
    agent.onGameStart(obs);
    const real = withSeededRandom('ex', () => agent.act(obs));
    const r = withSeededRandom('ex', () => replayRule(obs, agent, real, { forwardActive: true }))!;
    expect(r.rule.startsWith('派西照兩個世界挑隊')).toBe(true);
    expect(r.mismatch).toBe(false);
    expect(r.plain).toMatch(/2家是梅林，或9家是梅林/);
    expect(r.plain).toMatch(/兩個世界都認為偏好的是/);
    expect(r.plain).toMatch(/強制局只看開不開藍：信9家是梅林、派他上去（極化）/);
    expect(r.plain).not.toMatch(/\d\.\d|%|[A-Za-z]{3,}|(^|[^0-9])10家/);
  });

  it('plain text for a smooth pick (Edward\'s example) and a polarized one (Spot 3)', () => {
    const ex = { ...edwardExample('153064'), currentLeader: 'P6' };
    const pe = withSeededRandom('pick', () => percivalFlowPick(DEFAULT_AGENT_TUNING, ex, { loyalView: true }))!;
    const te = percivalFlowPlain(ex, pe).plain;
    expect(te).toMatch(/忠臣視角比較支持4家是梅林，合起來偏信4家是梅林的世界/);
    expect(te).toMatch(/不派4家本人（平滑/);
    const s3 = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const p3 = withSeededRandom('pick', () => percivalFlowPick(DEFAULT_AGENT_TUNING, s3, { loyalView: true }))!;
    const t3 = percivalFlowPlain(s3, p3).plain;
    expect(t3).toMatch(/信3家是梅林、派他上去（極化）/);
    for (const t of [te, t3]) expect(t).not.toMatch(/\d\.\d|%|[A-Za-z]{3,}|(^|[^0-9])10家/);
  });
});

// Spot 2：10 人局，派西 5 家，姆指 2、9，1-5 強制局；前面 137、249、359、479 全部否決。roles = 刺 娜 德 奧 派 梅。
describe('Spot 2（派西 5 家、姆指 2、9、1-5）', () => {
  for (const [name, ov] of SETTINGS) {
    it(`${name}, Edward's strengths: Percival「2、3、4 多壞；9 鐵好」— 2, 3, 4 above 1, 6, 7, 8, 0; 9 the lowest; 7 below 6 / 8 / 0`, () => {
      const r = shareOf(edwardWorlds(scenario('324059', SPOT2), ov), IDS);
      above(r, [2, 3, 4], [1, 6, 7, 8, 10]);
      above(r, [1, 2, 3, 4, 6, 7, 8, 10], [9]);
      above(r, [6, 8, 10], [7]);
    });

    it(`${name}, Edward's strengths, loyal view (Percival elsewhere)「3、4、9 多壞／1、7 偏好／6、8、0 可能一到二壞」`, () => {
      const r = shareOf(edwardWorlds(scenario('324089', SPOT2), ov), IDS);
      above(r, [3, 4, 9], [6, 8, 10]);
      above(r, [6, 8, 10], [1, 7]);
    });

    it(`${name}, calibrated default: 2 reads as Morgana, 9 as Merlin; forced → only opening blue counts: trust 9, send 9 (polarized); the team is 5、9 ＋ 7`, () => {
      const obs = scenario('324059', SPOT2);
      const t = tuningOf(ov);
      const r = pRed(obs, t);
      expect(r.get('P2')!).toBeGreaterThan(r.get('P9')!);
      expect([...teamsOf(obs, ov, 6).keys()]).toEqual(['579']);
      const pick = withSeededRandom('pick', () => percivalFlowPick(t, { ...obs, currentLeader: obs.myPlayerId }))!;
      // 2026-12-11：強制局不是例外，是「只看開不開藍」——分數 = 整個後驗的乾淨機率；最好的隊剛好是極化（派 9）。
      expect(pick.worlds.forced).toBe(true);
      expect(pick.kind).toBe('polarB');
      expect(pick.team.map(ch).sort().join('')).toBe('579');
      // 「5、9 ＋ 7 ＞ 6／8 ＞ 0」。
      const s7 = pick.scoreOf(['P5', 'P9', 'P7'])!.score;
      for (const x of ['P6', 'P8']) expect(s7, x).toBeGreaterThan(pick.scoreOf(['P5', 'P9', x])!.score);
      for (const x of ['P6', 'P8']) expect(pick.scoreOf(['P5', 'P9', x])!.score, x).toBeGreaterThan(pick.scoreOf(['P5', 'P9', 'P10'])!.score);
      // 平滑（兩根都不派）最好的隊比不上：2、9 以外沒有共同偏好的人。
      expect(pick.best.smooth!.score).toBeLessThan(pick.score);
      // 沒有新的三步（關掉）不是這一隊。
      expect(teamsOf(obs, ov, 6, { flowRead1210: 0, percivalMerlinInfo: 0, percivalFlowLead: 0 }).get('579') ?? 0).toBeLessThan(6);
    });

    it(`${name}, recorded conflict: with Edward's strengths the five lines take 1 over 7 (Edward: 7 — 「137 可能代表 1 看得到 2 和 6、8」 is not modelled)`, () => {
      const r = shareOf(edwardWorlds(scenario('324059', SPOT2), ov), IDS);
      expect(r.get('P1')!).toBeLessThan(r.get('P7')!);
    });

    it(`${name}, recorded conflict: the calibrated loyal view does not read 3、4、9 as the bad ones (data: the AI's own read already has these signals; Edward's terms add nothing)`, () => {
      const r = pRed(scenario('324089', SPOT2), tuningOf(ov));
      expect(r.get('P9')!).toBeLessThan(r.get('P1')!);
    });
  }
});

// Spot 3：10 人局，派西 5 家，姆指 3、6，2-1 隊長。roles = 刺 娜 德 奧 派 梅。
describe('Spot 3（派西 5 家、姆指 3、6、2-1）', () => {
  for (const [name, ov] of SETTINGS) {
    it(`${name}, Edward's strengths: Percival「選 3」; 2 the most trusted non-thumb, 4 the worst; in the 3-world 1 before 0`, () => {
      const p = edwardWorlds(scenario('764953', SPOT3), ov);
      const r = shareOf(p, IDS);
      above(r, [6], [3]);
      above(r, [1, 4, 7, 8, 9, 10], [2]);
      above(r, [4], [1, 2, 7, 8, 9, 10]);
      // 3 是梅林（6 紅）的世界：1 比 0 乾淨（「選 1 ＞ 0」）。
      const b6 = p.bitOf('P6');
      const cond = (id: string): number => { let a = 0; let t = 0; p.worlds.forEach((w, i) => { if ((w & b6) === 0) return; t += p.wts[i]; if ((w & p.bitOf(id)) !== 0) a += p.wts[i]; }); return a / t; };
      expect(cond('P1')).toBeLessThan(cond('P10'));
    });

    it(`${name}, Edward's strengths, loyal view「4 是其中最差」「特別是 1、4、9，其次是 0」「2 反而偏好，剩下 5、6 偏好」`, () => {
      const r = shareOf(edwardWorlds(scenario('764983', SPOT3), ov), IDS);
      above(r, [4], [1, 2, 3, 6, 7, 8, 9, 10]);
      above(r, [1, 9], [10]);
      above(r, [1, 3, 4, 7, 8, 9, 10], [2, 6]);
    });

    it(`${name}, recorded conflict: even with Edward's strengths 9 does not read worse than 1 (「4、9 兩壞，1、0 也偏壞」)`, () => {
      const r = shareOf(edwardWorlds(scenario('764983', SPOT3), ov), IDS);
      expect(r.get('P9')!).toBeLessThan(r.get('P1')!);
    });

    it(`${name}, calibrated default: 3 leans Merlin; the team is 2、3、5 ＋ 1 (polarized on 3: no smooth team is clean enough in 3's world); the 6-line team takes 7 over 8`, () => {
      const obs = scenario('764953', SPOT3);
      const t = tuningOf(ov);
      const r = pRed(obs, t);
      expect(r.get('P6')!).toBeGreaterThan(r.get('P3')!);
      expect([...teamsOf(obs, ov, 6).keys()]).toEqual(['1235']);
      const pick = withSeededRandom('pick', () => percivalFlowPick(t, { ...obs, currentLeader: obs.myPlayerId }))!;
      expect(pick.kind).toBe('polarA');
      expect(pick.team.map(ch).sort().join('')).toBe('1235');
      // 6 還沒動作（沒派過隊、沒投過隊外白）；偏信 3 的世界；交集湊不滿一隊。
      expect((obs.voteHistory ?? []).some((v) => v.leader === 'P6' || (v.votes?.P6 === true && !v.team.includes('P6')))).toBe(false);
      expect(pick.worlds.lean).toBe(0);
      expect(pick.worlds.room).toBe(false);
      // 極化的理由：3 的世界裡最好的平滑隊不到派 3 的隊乘 θ（「都不如直接選 3／6」）。
      const sm = pick.best.smooth!;
      expect(sm.clean[0]).toBeLessThan(PERCIVAL_FLOW_MERLIN_SLOT * pick.best.polarA!.clean[0]);
      expect(sm.score).toBeLessThan(pick.score);
      // 6 是梅林的另一條世界線：2、5、6 ＋ 7 ＞ 8。
      const p = bayesWorlds(obs, bayesOptionsOf(t));
      const b3 = p.bitOf('P3');
      const clean6 = (extra: number): number => {
        const m = [2, 5, 6, extra].reduce((a, s) => a | p.bitOf(P(s)), 0);
        let c = 0; let tot = 0;
        p.worlds.forEach((w, i) => { if ((w & b3) === 0) return; tot += p.wts[i]; if ((w & m) === 0) c += p.wts[i]; });
        return c / tot;
      };
      expect(clean6(7)).toBeGreaterThan(clean6(8));
    });

    it(`${name}, recorded conflict: the calibrated loyal view does not put 4 first (Edward「4 是其中最差」)`, () => {
      const r = pRed(scenario('764983', SPOT3), tuningOf(ov));
      const others = [...r].filter(([id]) => id !== 'P5');
      expect(others.reduce((a, b) => (a[1] > b[1] ? a : b))[0]).not.toBe('P4');
    });
  }
});

// Edward 2026-12-11 的例子（docs/ai/PERCIVAL_CALIBRATION.md 文末）：「認 A 梅 好人是 234 vs 認 B 梅 好人是 678，任務 590 一張失敗，我是 0 家；
// 忠臣視角 67 偏壞 23 偏好 48 未知 → 0 ＋ 23 ＋ A/4/8 選一（4 ＞ A ＞ 8）」。
// 他的例子是抽象座位（0、2–9 加上 A、B 共 11 個，10 人桌放不下），這裡的對照（Edward 的記號 → 實際座位）：
//   我 0 → 6 家（要在第 2 局不是強制局時當隊長：1-1、1-2、1-3 之後是 2-1 A、2-2 B、2-3 我）；A → 4 家；B = Edward 的 7 → 5 家
//   （B 併進「67 偏壞」的 7：忠臣視角本來就偏壞，世界 A 裡他是莫甘娜）；2 → 2 家；3 → 7 家；4 → 8 家；5 → 9 家；6 → 1 家；8 → 0 家；9 → 3 家。
// 紀錄：1-1 6（1 家）派 6、9、5；1-2 2 派 2、3、0（A 隊外白）；1-3 9 派 9、5、0，6、B、8 隊外白，過、一張失敗（590 一張失敗）；
//       2-1 A 派 A、2、3、4（A 的梅林資訊：234 好）；2-2 B 派 B、6、8、9（B 的梅林資訊：68 好；第 4 個人放 9：B 不帶我，忠臣視角才會偏壞 B）。
// 世界 B 裡 9 也偏好（B 帶了 9）→ 「A59 兩壞」變成 A、5 兩壞；共同資訊：5 兩個世界都偏壞。
// 角色（照世界 A）：刺 1 家（6）、娜 5 家（B）、德 3 家（9，出任務的紅）、奧 0 家（8）、派 6 家（我）、梅 4 家（A）。
const EXAMPLE = ['139', '276 4+', '396 150+', 'oox', '4278', '5103'];
function edwardExample(roles: string, ask = '6'): PlayerObservation {
  const built = buildScenario({ id: 'flow1211', cls: 'x', title: '', source: '', roles, record: EXAMPLE, ask: { kind: 'team', seat: ask }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
/** Edward 的記號 → 實際座位 id。 */
const ED: Record<string, string> = { A: 'P4', B: 'P5', '0': 'P6', '2': 'P2', '3': 'P7', '4': 'P8', '5': 'P9', '6': 'P1', '8': 'P10', '9': 'P3' };
const edTeam = (s: string): string[] => [...s].map((c) => ED[c]);

describe('Edward\'s example (2026-12-11): the two worlds barely overlap, the loyal view leans A → 0 ＋ 2、3 ＋ 4 ＞ A ＞ 8', () => {
  for (const [name, ov] of SETTINGS) {
    it(`${name}: the reading — A's world: 2、3、4 good; B's world: 6、8 good; 5 bad in both; the loyal view: 6、7 above 2、3 and leans A`, () => {
      const obs = { ...edwardExample('153064'), currentLeader: 'P6' };
      const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), obs, { loyalView: true }))!;
      expect(pick.worlds.thumbs).toEqual(['P4', 'P5']);
      const [ra, rb] = pick.worlds.red;
      for (const s of ['2', '3', '4']) expect(ra.get(ED[s])!, `A world ${s}`).toBeLessThan(PERCIVAL_FLOW_COMMON_GOOD);
      for (const s of ['6', '8']) expect(rb.get(ED[s])!, `B world ${s}`).toBeLessThan(PERCIVAL_FLOW_COMMON_GOOD);
      for (const s of ['2', '3', '4']) expect(rb.get(ED[s])!, `B world ${s}`).toBeGreaterThan(ra.get(ED[s])!);
      for (const s of ['6', '8']) expect(ra.get(ED[s])!, `A world ${s}`).toBeGreaterThan(0.5);
      expect(pick.worlds.commonBad).toEqual([ED['5']]);
      expect(pick.worlds.commonGood).toEqual([]);
      expect(pick.worlds.room).toBe(false);
      // 忠臣視角（同一份紀錄，派西坐別的位置）：6、7（= B）比 2、3 偏壞；兩個世界的比例偏 A。
      const loyal = pRed(edwardExample('153024'), tuningOf(ov));
      for (const hi of ['6', 'B']) for (const lo of ['2', '3']) {
        // recorded：練習房設定的忠臣視角比較平，6 和 2 差不多（6 不比 2 壞）；其他三組照 Edward。
        if (name === 'practice' && hi === '6' && lo === '2') { expect(Math.abs(loyal.get(ED[hi])! - loyal.get(ED[lo])!)).toBeLessThan(0.05); continue; }
        expect(loyal.get(ED[hi])!, `${hi} above ${lo}`).toBeGreaterThan(loyal.get(ED[lo])!);
      }
      expect(pick.worlds.loyalWeight![0]).toBeGreaterThan(0.5);
      expect(pick.worlds.lean).toBe(0);
    });

    it(`${name}: the team is 0 ＋ 2、3 ＋ 4 (smooth: A's information without A himself), and the fourth seat ranks 4 ＞ A ＞ 8`, () => {
      const obs = edwardExample('153064');
      const want = edTeam('0234').map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
      expect([...teamsOf(obs, ov, 6).keys()]).toEqual([want]);
      const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), { ...obs, currentLeader: obs.myPlayerId }))!;
      expect(pick.kind).toBe('smooth');
      const s4 = pick.scoreOf(edTeam('0234'))!;
      const sA = pick.scoreOf(edTeam('023A'))!;
      const s8 = pick.scoreOf(edTeam('0238'))!;
      expect(s4.score).toBeGreaterThan(sA.score);
      expect(sA.score).toBeGreaterThan(s8.score);
      expect(sA.kind).toBe('polarA');
      // 023A 在 A 的世界比 0234 乾淨（A 是梅林）；選 4 是因為派 A 只在 A 的世界成立、又把一個忠臣丟在外面（θ）。
      expect(sA.clean[0]).toBeGreaterThan(s4.clean[0]);
      expect(sA.clean[1]).toBe(0);
    });
  }
});
