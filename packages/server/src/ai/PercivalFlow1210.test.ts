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
  EDWARD_FLOW_1210, EDWARD_FLOW_1210_LOGIC, EDWARD_MERLIN_INFO_1210, FLOW_1210, FLOW_TERMS_1210, MERLIN_INFO_1210, flowFeatures1210, flowLogs1210, flowMarks1210,
  flowReadApplies, flowReadParts, merlinInfoApplies1210, merlinInfoBaseline1210, percivalMerlinInfo1210, type FlowTerm1210,
} from './belief/flowRead1210';
import {
  PERCIVAL_DECIDING_LINES, PERCIVAL_FLOW_LAKE, PERCIVAL_FLOW_LIKELY_MERLIN, PERCIVAL_FLOW_THUMB_KEEP, PERCIVAL_FLOW_VOUCH, PERCIVAL_WORLDLINES, percivalFlowLeadApplies,
  percivalFlowLeadStats, percivalFlowLeadTeam, percivalFlowPick, thumbPenaltyException,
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
  // 2026-12-11：`loyalFlowView`（忠臣視角，之後才變預設）也關掉——這裡量的是 flowRead1210 的 Edward 強度疊在原本的後驗上，不疊兩層。
  const base = bayesWorlds(obs, bayesOptionsOf(tuningOf(ov, { flowRead1210: 0, percivalMerlinInfo: 0, percivalFlowLead: 0, loyalFlowView: 0 })));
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
  it('every flow strength is the data fit on top of the AI\'s own posterior: all 0 (no term adds information), never above Edward', () => {
    for (const t of FLOW_TERMS_1210) {
      expect(FLOW_1210[t]).toBe(0);
      expect(FLOW_1210[t]).toBeLessThanOrEqual(EDWARD_FLOW_1210[t]);
    }
    // 全 0：資訊流各項不改後驗（loyal 的讀法和三個開關關著一模一樣）。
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

describe('percivalFlowLead: gate and the five worldlines', () => {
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
    // 校正後資訊流全 0：沒有姆指派過自己的局面，預設也不觸發。
    expect(flowReadFired(o, bayesOptionsOf(DEFAULT_AGENT_TUNING))).toBe(false);
  });

  it('constants: thumb penalty below 1, "clearly Merlin" above one half, vouch above 1, lake holder below 1; five lines', () => {
    expect(PERCIVAL_FLOW_THUMB_KEEP).toBeLessThan(1);
    expect(PERCIVAL_FLOW_LIKELY_MERLIN).toBeGreaterThan(0.5);
    expect(PERCIVAL_FLOW_VOUCH).toBeGreaterThan(1);
    expect(PERCIVAL_FLOW_LAKE).toBeLessThan(1);
    expect(PERCIVAL_WORLDLINES).toEqual(['trustA_sendA', 'trustA_keepA', 'trustB_sendB', 'trustB_keepB', 'neither']);
  });

  it('every candidate comes from its own line: "send" lines carry that thumb only, the others carry no thumb', () => {
    const obs = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const pick = withSeededRandom('pick', () => percivalFlowPick(DEFAULT_AGENT_TUNING, obs))!;
    const [A, B] = obs.knownWizards as [string, string];
    expect(pick.candidates.map((c) => c.line)).toEqual([...PERCIVAL_WORLDLINES]);
    for (const c of pick.candidates) {
      expect(c.team.includes(A)).toBe(c.line === 'trustA_sendA');
      expect(c.team.includes(B)).toBe(c.line === 'trustB_sendB');
      expect(c.team).toContain('P5');
    }
  });

  it('thumb penalty: a team with a thumb is scored × PERCIVAL_FLOW_THUMB_KEEP unless an exception holds; forced proposals never pay it', () => {
    // Spot 3：6 還沒動作，但 3 的 P(梅林) 沒到 0.6 → 帶 3 的隊照樣扣分（仍然最好）。
    const s3 = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const p3 = withSeededRandom('pick', () => percivalFlowPick(DEFAULT_AGENT_TUNING, s3))!;
    expect(p3.pFirstMerlin).toBeLessThan(PERCIVAL_FLOW_LIKELY_MERLIN);
    const send3 = p3.candidates.find((c) => c.line === 'trustA_sendA')!;
    expect(send3.score).toBeCloseTo(send3.clean * PERCIVAL_FLOW_THUMB_KEEP, 12);
    for (const c of p3.candidates.filter((x) => !x.line.endsWith('send' + (x.line.startsWith('trustA') ? 'A' : 'B')))) expect(c.score).toBe(c.clean);
    // Spot 2：強制局 → 不扣。
    const s2 = { ...scenario('324059', SPOT2), currentLeader: 'P5' };
    const p2 = withSeededRandom('pick', () => percivalFlowPick(DEFAULT_AGENT_TUNING, s2))!;
    expect(p2.exception).toBe('forced');
    for (const c of p2.candidates) expect(c.score).toBe(c.clean);
    // 同一個局面改成不是強制局：帶 9 的隊要扣。
    const p2n = withSeededRandom('pick', () => percivalFlowPick(DEFAULT_AGENT_TUNING, { ...s2, failCount: 3 }))!;
    const send9 = p2n.candidates.find((c) => c.team.includes('P9'))!;
    expect(send9.score).toBeCloseTo(send9.clean * PERCIVAL_FLOW_THUMB_KEEP, 12);
  });

  it('exception (3): the other thumb has not acted and this one clearly reads as Merlin → no penalty', () => {
    const s3 = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    // 照 Edward 的梅林資訊強度（κ 3）3 的 P(梅林) 過 0.6：例外成立。
    const t = { ...DEFAULT_AGENT_TUNING };
    const pEd = edwardWorlds(s3, undefined);
    const r = shareOf(pEd, IDS);
    expect(r.get('P6')!).toBeGreaterThan(PERCIVAL_FLOW_LIKELY_MERLIN);
    // 預設（校正後）沒過 0.6：例外不成立（上一題）。這裡只確認「6 沒動作、3 動作過」的判定。
    const p3 = withSeededRandom('pick', () => percivalFlowPick(t, s3))!;
    expect(p3.exception).toBeNull();
    expect((s3.voteHistory ?? []).some((v) => v.leader === 'P3')).toBe(true);
    expect((s3.voteHistory ?? []).some((v) => v.leader === 'P6' || (v.votes?.P6 === true && !v.team.includes('P6')))).toBe(false);
  });
});

describe('percivalFlowLead: review fixes (round 1)', () => {
  it('review #4: Percival is on every candidate team; holding the lake himself costs nothing', () => {
    // 第 1 局第 2 次提議：首湖持湖者 = 第一個隊長的上家 = 5 家（我）。
    const o = obsOf([rec(1, 1, 6, [6, 7, 8])], { myRole: 'percival', knownWizards: ['P2', 'P9'], currentLeader: 'P5', failCount: 1 });
    const pick = withSeededRandom('pick', () => percivalFlowPick(DEFAULT_AGENT_TUNING, o))!;
    expect(pick).not.toBeNull();
    const opts = bayesOptionsOf(DEFAULT_AGENT_TUNING);
    for (const c of pick.candidates) {
      expect(c.team).toContain('P5');
      // clean ÷ 後驗的乾淨機率 = 1.05 的整數次方（只有 ×vouch，沒有 ×lake）。
      const k = Math.log(c.clean / bayesTeamClean(o, c.team, opts)!) / Math.log(PERCIVAL_FLOW_VOUCH);
      expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-6);
    }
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

  it('review #6: the public-iron exception only for the thumb the public knows is good', () => {
    const ctx = (good: string[], red: string[]) => ({ forced: false, isCertGood: (id: string) => good.includes(id), isCertRed: (id: string) => red.includes(id), silentOk: () => false });
    expect(thumbPenaltyException('P2', 'P9', ctx(['P2'], ['P9']))).toBe('publicIron');
    expect(thumbPenaltyException('P9', 'P2', ctx(['P2'], ['P9']))).toBeNull();
    expect(thumbPenaltyException('P9', 'P2', { ...ctx(['P2'], ['P9']), forced: true })).toBe('forced');
    expect(thumbPenaltyException('P9', 'P2', { ...ctx([], []), silentOk: (id) => id === 'P9' })).toBe('otherSilent');
  });

  it('review #7 / #8: ties never use Math.random (replay gives the same team); the keep-lines are reported, never decide', () => {
    const s3 = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const a = withSeededRandom('one', () => percivalFlowPick(DEFAULT_AGENT_TUNING, s3))!;
    const b = withSeededRandom('another', () => { for (let i = 0; i < 17; i++) Math.random(); return percivalFlowPick(DEFAULT_AGENT_TUNING, s3); })!;
    expect(b.team).toEqual(a.team);
    expect(b.candidates.map((c) => c.team)).toEqual(a.candidates.map((c) => c.team));
    expect(PERCIVAL_DECIDING_LINES).toEqual(['trustA_sendA', 'trustB_sendB', 'neither']);
    for (const c of a.candidates) expect(c.deciding).toBe(PERCIVAL_DECIDING_LINES.includes(c.line));
    expect(PERCIVAL_DECIDING_LINES).toContain(a.line);
    // 「信 X 不派 X」最後的分數不會超過「都不派」。
    const neither = a.candidates.find((c) => c.line === 'neither')!;
    for (const c of a.candidates.filter((x) => x.line.endsWith('keepA') || x.line.endsWith('keepB'))) expect(c.score).toBeLessThanOrEqual(neither.score + 1e-12);
  });

  it('review #8: the explanation replay leaves the diagnostic counters alone', () => {
    const obs = scenario('324059', SPOT2);
    const agent = new HeuristicAgent(obs.myPlayerId);
    agent.onGameStart(obs);
    const real = withSeededRandom('ex', () => agent.act(obs));
    const before = { ...percivalFlowLeadStats };
    const r = withSeededRandom('different', () => replayRule(obs, agent, real, { forwardActive: true }))!;
    expect(r.rule.startsWith('派西照資訊流挑隊')).toBe(true);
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
});

describe('explain: the replaced team is described, not reported as a mismatch', () => {
  it('Spot 2: the explanation names the flow pick', () => {
    const obs = scenario('324059', SPOT2);
    const agent = new HeuristicAgent(obs.myPlayerId);
    agent.onGameStart(obs);
    const real = withSeededRandom('ex', () => agent.act(obs));
    const r = withSeededRandom('ex', () => replayRule(obs, agent, real, { forwardActive: true }))!;
    expect(r.rule.startsWith('派西照資訊流挑隊')).toBe(true);
    expect(r.mismatch).toBe(false);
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

    it(`${name}, calibrated default: 2 reads as Morgana, 9 as Merlin; forced → trust 9, send 9; the team is 5、9 ＋ 7`, () => {
      const obs = scenario('324059', SPOT2);
      const t = tuningOf(ov);
      const r = pRed(obs, t);
      expect(r.get('P2')!).toBeGreaterThan(r.get('P9')!);
      expect([...teamsOf(obs, ov, 6).keys()]).toEqual(['579']);
      const pick = withSeededRandom('pick', () => percivalFlowPick(t, { ...obs, currentLeader: obs.myPlayerId }))!;
      expect(pick.line).toBe('trustB_sendB');
      expect(pick.exception).toBe('forced');
      // 「5、9 ＋ 7 ＞ 6／8 ＞ 0」：在「信 9」的世界裡比乾淨的機率（含 7 的 1 號給的好人資訊、0 持湖放最後）。
      const lineB = pick.candidates.find((c) => c.line === 'trustB_sendB')!;
      expect(lineB.team.map(ch).sort().join('')).toBe('579');
      // 沒有新的三步（關掉）不是這一隊。
      expect(teamsOf(obs, ov, 6, { flowRead1210: 0, percivalMerlinInfo: 0, percivalFlowLead: 0 }).get('579') ?? 0).toBeLessThan(6);
    });

    it(`${name}, recorded conflict: with Edward's strengths the five lines take 1 over 7 (Edward: 7 — 「137 可能代表 1 看得到 2 和 6、8」 is not modelled)`, () => {
      const r = shareOf(edwardWorlds(scenario('324059', SPOT2), ov), IDS);
      expect(r.get('P1')!).toBeLessThan(r.get('P7')!);
    });

    it(`${name}, recorded conflict: the calibrated loyal view without loyalFlowView does not read 3、4、9 as the bad ones (data: the AI's own read already has these signals; Edward's terms add nothing)`, () => {
      const r = pRed(scenario('324089', SPOT2), tuningOf(ov, { loyalFlowView: 0 }));
      expect(r.get('P9')!).toBeLessThan(r.get('P1')!);
    });
    it(`${name}, 2026-12-11 loyalFlowView (default): the loyal view reads 9 above 1 (「3 抄 2 的 9、4 疊 9」 = 連坐)`, () => {
      const r = pRed(scenario('324089', SPOT2), tuningOf(ov));
      expect(r.get('P9')!).toBeGreaterThan(r.get('P1')!);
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

    it(`${name}, calibrated default: 3 leans Merlin; the team is 2、3、5 ＋ 1 (trust 3, send 3); the 6-line team takes 7 over 8`, () => {
      const obs = scenario('764953', SPOT3);
      const t = tuningOf(ov);
      const r = pRed(obs, t);
      expect(r.get('P6')!).toBeGreaterThan(r.get('P3')!);
      expect([...teamsOf(obs, ov, 6).keys()]).toEqual(['1235']);
      const pick = withSeededRandom('pick', () => percivalFlowPick(t, { ...obs, currentLeader: obs.myPlayerId }))!;
      expect(pick.line).toBe('trustA_sendA');
      expect(pick.team.map(ch).sort().join('')).toBe('1235');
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

    it(`${name}, 2026-12-11 loyalFlowView (default): the loyal view puts 4 first (Edward「4 是其中最差」)`, () => {
      const r = pRed(scenario('764983', SPOT3), tuningOf(ov));
      const others = [...r].filter(([id]) => id !== 'P5');
      expect(others.reduce((a, b) => (a[1] > b[1] ? a : b))[0]).toBe('P4');
    });
    it(`${name}, recorded conflict: the calibrated loyal view without loyalFlowView does not put 4 first (Edward「4 是其中最差」)`, () => {
      const r = pRed(scenario('764983', SPOT3), tuningOf(ov, { loyalFlowView: 0 }));
      const others = [...r].filter(([id]) => id !== 'P5');
      expect(others.reduce((a, b) => (a[1] > b[1] ? a : b))[0]).not.toBe('P4');
    });
  }
});
