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
import { bayesOptionsOf, bayesTeamClean, bayesWorlds, flowReadFired, loyalFlowReweight } from './belief/BayesBelief';
import {
  EDWARD_FLOW_1210, EDWARD_FLOW_1210_LOGIC, EDWARD_MERLIN_INFO_1210, FLOW_1210, FLOW_TERMS_1210, MERLIN_INFO_1210, TAINT_PAIR_1211, flowFeatures1210, flowLogs1210, flowMarks1210,
  flowReadApplies, flowReadParts, merlinInfoApplies1210, merlinInfoBaseline1210, percivalMerlinInfo1210, type FlowTerm1210,
} from './belief/flowRead1210';
import {
  PERCIVAL_FLOW_COMMON_BAD, PERCIVAL_FLOW_COMMON_GOOD, PERCIVAL_FLOW_LAKE, PERCIVAL_FLOW_LEAN, PERCIVAL_FLOW_MERLIN_SLOT, PERCIVAL_FLOW_VOUCH, percivalFlowBetter,
  percivalFlowLeadApplies, percivalFlowLeadStats, percivalFlowLeadTeam, percivalFlowPick, percivalFlowPlain, type PercivalScored,
} from './PercivalFlowLead';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import { replayRule } from './explain';
import { buildCertainty } from './belief/Certainty';
import { publicView93 } from './Round93';
import { currentLakeHolder } from './BlueRound47';
import { LOYAL_FLOW_OPPOSE_TERMS, LOYAL_FLOW_VIEW, loyalFlowItems, percivalLeaderVision } from './belief/loyalFlowView';
import { proposalReads50 } from './Round50';
import type { PlayerObservation, VoteRecord } from './types';
import { PERCIVAL_STANCE_OFF } from './PercivalStance';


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
/**
 * 2026-12-16 第七輪起預設是 `loyalFlowView` = 51（同一個動作只算一次）、`percivalFlowLead` = 63（區間判斷法）。這個檔案記的是第六輪的機制和答案，
 * 所以固定在第六輪的設定（19／31）；第七輪的答案見 `IntervalView.test.ts`、`docs/ai/PERCIVAL_CALIBRATION.md` 第七輪。
 */
const R6: Partial<AgentTuning> = { loyalFlowView: 19, percivalFlowLead: 31, ...PERCIVAL_STANCE_OFF };
const SETTINGS: [string, Partial<AgentTuning> | undefined][] = [['default', R6], ['practice', { ...PRACTICE, ...R6 }]];
const SPOT2 = ['137', '249', '359', '479'];
const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
/**
 * 2026-12-15 Edward 收回 Spot 3 的 1235（「如果走 125 那條路，應該不太會選到 3，我上次應該說錯了」；`docs/ai/PERCIVAL_CALIBRATION.md` §Spot 3）。
 * 新的預設（`loyalFlowView` = 19：2026-12-15 的讀法；派西不讀整個忠臣視角〔位元 4 關〕，只讀拇指世界的一致性和「別人怎麼對待我」的幾項）見 `PercivalSpot3Bayes.test.ts`。下面用 Spot 3 當「極化」挑隊與說明文字的
 * 固定局面的測試，改用 2026-12-15 之前的設定（`loyalFlowView` = 3：派西不讀忠臣視角，那時 Spot 3 是 1235 極化），測的是挑隊／說明的機制，不是 Spot 3 的答案。
 */
const PRE1215: Partial<AgentTuning> = { loyalFlowView: 3, percivalFlowLead: 1, ...PERCIVAL_STANCE_OFF };
const T_PRE1215: AgentTuning = { ...DEFAULT_AGENT_TUNING, ...PRE1215 };
/**
 * 2026-12-15 第六輪（Edward「只會有兩種世界 3梅 or 6梅」）之後預設 `percivalFlowLead` = 31（先選一個世界、忠臣視角的可派性、公開資訊說得通、容錯）。
 * 這個檔案測的是 2026-12-11 兩個世界加權挑隊的機制（位元 1，選世界那幾個位元關著時照舊），所以固定在位元 1；新預設見 `PercivalSpot3Bayes.test.ts`、`PercivalWorldCommit.test.ts`。
 */
const T1: AgentTuning = { ...DEFAULT_AGENT_TUNING, loyalFlowView: 19, percivalFlowLead: 1, ...PERCIVAL_STANCE_OFF };
const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const seatsOf = (team: readonly string[]): string => `${team.map((id) => Number(id.slice(1))).sort((x, y) => x - y).map((n) => (n === 10 ? 0 : n)).join('、')}家`;

function scenario(roles: string, record: string[]): PlayerObservation {
  const built = buildScenario({ id: 'flow1210', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: '5' }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}

function tuningOf(ov: Partial<AgentTuning> | undefined, extra: Partial<AgentTuning> = {}): AgentTuning {
  return (new HeuristicAgent('P5', undefined, undefined, { ...PERCIVAL_STANCE_OFF, ...(ov ?? {}), ...extra }) as unknown as { tuning: AgentTuning }).tuning;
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
      const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, { ...PERCIVAL_STANCE_OFF, ...(ov ?? {}), ...extra });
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
    // 2026-12-16 第七輪：1 ＋ 先選一個世界 2 ＋ 可派性 4 ＋ 公開資訊說得通 8 ＋ 容錯 16 ＋ 區間判斷法 32；2026-12-24 ＋ 新分岔點 64。
    expect(DEFAULT_AGENT_TUNING.percivalFlowLead).toBe(255);
    expect(LEGACY_AGENT_TUNING.flowRead1210).toBe(0);
    expect(LEGACY_AGENT_TUNING.percivalMerlinInfo).toBe(0);
    expect(LEGACY_AGENT_TUNING.percivalFlowLead).toBe(0);
    expect(parseTuningFlag('flowRead1210')).toEqual({ flowRead1210: 1 });
    expect(parseTuningFlag('flowRead1210=3')).toEqual({ flowRead1210: 3 });
    expect(() => parseTuningFlag('flowRead1210=4')).toThrow();
    expect(parseTuningFlag('percivalMerlinInfo=0')).toEqual({ percivalMerlinInfo: 0 });
    expect(parseTuningFlag('percivalFlowLead')).toEqual({ percivalFlowLead: 255 });
    expect(parseTuningFlag('percivalFlowLead=1')).toEqual({ percivalFlowLead: 1 });
    expect(parseTuningFlag('percivalFlowLead=7')).toEqual({ percivalFlowLead: 7 });
    expect(parseTuningFlag('percivalFlowLead=63')).toEqual({ percivalFlowLead: 63 });
    expect(() => parseTuningFlag('percivalFlowLead=256')).toThrow();
    expect(() => parseTuningFlag('percivalFlowLead=1.5')).toThrow();
    expect(AGENT_TUNING_ENV.flowRead1210).toBe('AVALON_TUNING_FLOW_READ_1210');
    const d = describeAgentTuning(DEFAULT_AGENT_TUNING);
    for (const k of ['flowRead1210=1', 'percivalMerlinInfo=1', 'percivalFlowLead=255']) expect(d).toContain(k);
  });

  it('bayesOptionsOf: the option follows the switches; the recursive reader level 0 never reads it', () => {
    // `percivalWorldRead` 位元 1（#678，預設開）：派西挑隊時讀拇指自己的動作；開著、關著都只在挑隊讀，投票不讀（#710）。
    expect(bayesOptionsOf(DEFAULT_AGENT_TUNING).flowRead).toEqual({ termPhases: 1, merlinPhases: 1, acts: true });
    const D0 = { ...DEFAULT_AGENT_TUNING, percivalWorldRead: 0 };
    expect(bayesOptionsOf(D0).flowRead).toEqual({ termPhases: 1, merlinPhases: 1 });
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 0, percivalMerlinInfo: 0 }).flowRead).toBeUndefined();
    expect(bayesOptionsOf({ ...D0, flowRead1210: 0 }).flowRead).toEqual({ termPhases: 0, merlinPhases: 1 });
    // 審查 #1：資訊流的階段不帶著梅林資訊走（梅林資訊永遠只在挑隊）。
    expect(bayesOptionsOf({ ...D0, flowRead1210: 2 }).flowRead).toEqual({ termPhases: 2, merlinPhases: 1 });
    expect(bayesOptionsOf({ ...D0, flowRead1210: 3, percivalMerlinInfo: 0 }).flowRead).toEqual({ termPhases: 3, merlinPhases: 0 });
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
    const D0 = { ...DEFAULT_AGENT_TUNING, percivalWorldRead: 0 };
    const c2 = bayesOptionsOf({ ...D0, flowRead1210: 2 }).flowRead!;
    expect(flowReadParts(c2, o)).toEqual({ terms: false, merlinInfo: true });
    expect(flowReadParts(c2, vote)).toEqual({ terms: true, merlinInfo: false });
    const c3 = bayesOptionsOf({ ...D0, flowRead1210: 3 }).flowRead!;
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
  it('every flow strength is the data fit on top of the AI\'s own posterior (all 0; taintPair too after the same-proposal interaction re-measure, review round 2 #3), never above Edward', () => {
    for (const t of FLOW_TERMS_1210) {
      expect(FLOW_1210[t]).toBe(t === 'taintPair' ? TAINT_PAIR_1211 : 0);
      expect(FLOW_1210[t]).toBeLessThanOrEqual(EDWARD_FLOW_1210[t]);
    }
    expect(TAINT_PAIR_1211).toBe(0);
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
    // 給強度時：對數權重 = 強度 × 同一邊的對數。預設強度 0（第 2 輪審查 #3）→ 不讀、後驗不動、不算「資訊流有改到」。
    expect(flowLogs1210(o, [mask(2, 8), mask(2, 9)], bit, [], { ...FLOW_1210, taintPair: 0.2 })).toEqual([0.4, 0]);
    expect(flowLogs1210(o, [mask(2, 8), mask(2, 9)], bit, [])).toBeNull();
    expect(flowReadFired({ ...o, gamePhase: 'team_select' }, bayesOptionsOf(DEFAULT_AGENT_TUNING))).toBe(false);
    // 派西：兩根姆指都沒動作、只有 taintPair → 也不觸發派西挑隊（不會被強度 0 的項目叫起來）。
    const op = { ...o, myRole: 'percival' as const, knownWizards: ['P6', 'P7'] };
    expect(flowReadFired(op, bayesOptionsOf(DEFAULT_AGENT_TUNING))).toBe(false);
    const act = { type: 'team_select' as const, teamIds: ['P5', 'P1', 'P3'] };
    expect(percivalFlowLeadTeam(DEFAULT_AGENT_TUNING, { ...op, currentLeader: 'P5' }, act)).toBe(act);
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
  it('Percival leading, 10 players, 1-2 onward or round 2 (1-1 stays with percivalR1Seats; R3+ = percivalFlowLate)', () => {
    const t = DEFAULT_AGENT_TUNING;
    const base = obsOf([rec(1, 1, 4, [4, 7, 9])], { myRole: 'percival', knownWizards: ['P2', 'P9'] });
    expect(percivalFlowLeadApplies(t, base)).toBe(true);
    expect(percivalFlowLeadApplies(t, { ...base, voteHistory: [] })).toBe(false);
    // 第 3 局以後歸 `percivalFlowLate`（PercivalFlowLate.test.ts）；關掉時照舊只到第 2 局。
    expect(percivalFlowLeadApplies({ ...t, percivalFlowLate: 0 }, { ...base, currentRound: 3 })).toBe(false);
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

  it('constants: Merlin slot below 1, lean power at least 1, common-good below common-bad, vouch above 1, lake below 1', () => {
    expect(PERCIVAL_FLOW_MERLIN_SLOT).toBeGreaterThan(0);
    expect(PERCIVAL_FLOW_MERLIN_SLOT).toBeLessThan(1);
    expect(PERCIVAL_FLOW_LEAN).toBeGreaterThanOrEqual(1);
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

  it('score: both worlds with the lean weights (W^β normalized, β from the overlap), a thumb × θ in his own world; forced = the whole posterior\'s clean probability', () => {
    const s3 = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const p3 = withSeededRandom('pick', () => percivalFlowPick(T1, s3))!;
    const w = p3.worlds;
    const beta = 1 + (PERCIVAL_FLOW_LEAN - 1) * (1 - Math.min(1, w.commonGood.length / 3));
    const z = w.weight[0] ** beta + w.weight[1] ** beta;
    expect(w.leanWeight[0]).toBeCloseTo(w.weight[0] ** beta / z, 12);
    expect(w.leanWeight[1]).toBeCloseTo(w.weight[1] ** beta / z, 12);
    for (const k of ['smooth', 'polarA', 'polarB'] as const) {
      const c = p3.best[k]!;
      const slot: [number, number] = [k === 'polarA' ? PERCIVAL_FLOW_MERLIN_SLOT : 1, k === 'polarB' ? PERCIVAL_FLOW_MERLIN_SLOT : 1];
      const raw = w.leanWeight[0] * c.clean[0] * slot[0] + w.leanWeight[1] * c.clean[1] * slot[1];
      // 分數 ÷ raw = vouch／lake 的乘數（1.05 的整數次方 × 可能的 0.98）。
      const r = c.score / raw;
      const k105 = Math.log(r) / Math.log(PERCIVAL_FLOW_VOUCH);
      const k105l = Math.log(r / PERCIVAL_FLOW_LAKE) / Math.log(PERCIVAL_FLOW_VOUCH);
      expect(Math.min(Math.abs(k105 - Math.round(k105)), Math.abs(k105l - Math.round(k105l)))).toBeLessThan(1e-6);
    }
    // 強制局：分數 = 整個後驗的乾淨 × vouch／lake（沒有 θ、不偏信）。
    const s2 = { ...scenario('324059', SPOT2), currentLeader: 'P5' };
    const p2 = withSeededRandom('pick', () => percivalFlowPick(T1, s2))!;
    expect(p2.worlds.forced).toBe(true);
    const r2 = p2.score / bayesTeamClean(s2, p2.team, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...PERCIVAL_STANCE_OFF }))!;
    const k2 = Math.log(r2) / Math.log(PERCIVAL_FLOW_VOUCH);
    const k2l = Math.log(r2 / PERCIVAL_FLOW_LAKE) / Math.log(PERCIVAL_FLOW_VOUCH);
    expect(Math.min(Math.abs(k2 - Math.round(k2)), Math.abs(k2l - Math.round(k2l)))).toBeLessThan(1e-6);
  });

  it('review #2a (round 2): the lean is continuous — equal worlds stay equal for any β, and the lean weight moves at most β times the weight (no cliff at 50/50)', () => {
    const o = obsOf([rec(1, 1, 6, [6, 7, 8], [9]), rec(1, 2, 7, [7, 8, 9], [6])], { myRole: 'percival', currentLeader: 'P5', failCount: 2, knownWizards: ['P1', 'P2'] });
    for (const lean of [1, 2, PERCIVAL_FLOW_LEAN, 10]) {
      const p = percivalFlowPick(T1, o, { params: { lean } })!;
      expect(p.worlds.leanWeight[0]).toBeCloseTo(0.5, 12);
    }
    for (const [roles, rec0, ask] of [['764953', SPOT3, '5'], ['153064', EXAMPLE, '6']] as const) {
      const built = buildScenario({ id: 'flow1210', cls: 'x', title: '', source: '', roles, record: rec0, ask: { kind: 'team', seat: ask }, expect: [] } as never);
      const obs = { ...observationOf(built), currentLeader: `P${ask}` };
      const p = withSeededRandom('pick', () => percivalFlowPick(T1, { ...obs, seatTeam: obs.myTeam }))!;
      const w = p.worlds;
      expect(Math.abs(w.leanWeight[0] - 0.5)).toBeLessThanOrEqual(PERCIVAL_FLOW_LEAN * Math.abs(w.weight[0] - 0.5) + 1e-12);
      expect(Math.sign(w.leanWeight[0] - 0.5)).toBe(Math.sign(w.weight[0] - 0.5));
    }
  });

  it('review #2b (round 2): the intersection fills a team → the smooth team is drawn from it (both thumbs off) whatever the lean, and the explanation says so', () => {
    // 姆指 2、3；1-1 1 派 178、1-2 2 派 278（1 外白）、1-3 3 派 378、1-4 4 派 178，過、全成功 → 1、7、8 兩個世界都偏好。
    const obs = { ...scenario('634952', ['178', '278 1+', '378', '178 234569+', 'ooo']), currentLeader: 'P5' };
    for (const lean of [1, PERCIVAL_FLOW_LEAN, 10]) {
      const p = withSeededRandom('pick', () => percivalFlowPick(T1, obs, { params: { lean } }))!;
      expect(p.worlds.room).toBe(true);
      expect(p.worlds.commonGood).toEqual(expect.arrayContaining(['P1', 'P7', 'P8']));
      // 交集湊得滿一隊：偏信次方不用（β = 1），換 β 也是同一組權重。
      expect(p.worlds.leanWeight[0]).toBeCloseTo(p.worlds.weight[0], 12);
      expect(p.kind).toBe('smooth');
      expect(p.fromCommon).toBe(true);
      expect(p.team).toEqual(p.bestCommon!.team);
      expect(p.team.every((id) => id === 'P5' || p.worlds.commonGood.includes(id))).toBe(true);
      // 極化的隊（已經乘 θ）沒有贏過交集最好的隊。
      for (const k of ['polarA', 'polarB'] as const) if (p.best[k]) expect(p.best[k]!.score).toBeLessThan(p.score);
    }
    const p = withSeededRandom('pick', () => percivalFlowPick(T1, obs, { loyalView: true }))!;
    expect(percivalFlowPlain(obs, p).plain).toContain('交集夠湊滿一隊，就從交集挑、兩根拇指都不派');
  });

  it('review #1 (round 2): one thumb world left (Percival\'s own lake on a thumb) → the known world, not null; the other thumb is red', () => {
    const base = { ...scenario('634952', ['178', '278 1+', '378', '178 234569+', 'ooo']), currentLeader: 'P5' };
    const obs: PlayerObservation = { ...base, myLakeResults: [{ round: 1, targetId: 'P3', result: 'evil' }] };
    const p = withSeededRandom('pick', () => percivalFlowPick(T1, obs, { loyalView: true }))!;
    expect(p).not.toBeNull();
    expect(p.worlds.alive).toEqual([true, false]);
    expect(p.worlds.weight).toEqual([1, 0]);
    expect(p.worlds.leanWeight).toEqual([1, 0]);
    expect(p.worlds.red[1]).toEqual(p.worlds.red[0]);
    expect(p.worlds.red[0].get('P3')).toBeCloseTo(1, 12);
    expect(Number.isFinite(p.score)).toBe(true);
    expect(p.team).not.toContain('P3');
    // 3 自己湖到紅＝確定紅：不能派。派 2（梅林，只有派西自己知道）：照 θ。
    expect(p.scoreOf(['P5', 'P3', 'P7', 'P8'])).toBeNull();
    const t2 = p.scoreOf(['P5', 'P2', 'P7', 'P8'])!;
    expect(t2.clean[1]).toBe(0);
    const r = t2.score / (t2.clean[0] * PERCIVAL_FLOW_MERLIN_SLOT);
    expect(Math.abs(Math.log(r) / Math.log(PERCIVAL_FLOW_VOUCH) - Math.round(Math.log(r) / Math.log(PERCIVAL_FLOW_VOUCH)))).toBeLessThan(1e-6);
    const txt = percivalFlowPlain(obs, p).plain;
    expect(txt).toContain('2家是梅林');
    expect(txt).not.toMatch(/\d\.\d|%/);
  });

  it('review #6 (restored, round 2): the public already knows a thumb is good (every red is proven) → Merlin\'s slot is 1, he is just a clean seat', () => {
    // 刺 4 娜 3 德 6 奧 8 派 5 梅 2：1-1 346 xxx、2-1 3468 xxxx → 四個紅都公開確定；3-1 3 派 3478、3-2 4 派 4678 被否決，3-3 我。
    const obs = { ...scenario('436852', ['346 1259+', 'xxx', '3468 159+', 'xxxx', '3478', '4678']), currentLeader: 'P5' };
    const pub = buildCertainty(publicView93(obs));
    expect(pub.isCertGood('P2')).toBe(true);
    // 這一格剛好是第 3 局 0:2（紅方兩勝的關鍵局）：預設的 `percivalFlowLate` 在這裡只看開不開藍（PercivalFlowLate.test.ts）。
    // 這個測試看的是只剩一個世界、梅林公開鐵藍時 θ = 1 的兩個世界讀法，所以把延伸關掉。
    const late = withSeededRandom('pick', () => percivalFlowPick(T1, obs))!;
    expect(late.worlds.onlyWin).toBe(true);
    expect(percivalFlowPlain(obs, late).plain).toContain('這局開紅就輸');
    const p = withSeededRandom('pick', () => percivalFlowPick({ ...T1, percivalFlowLate: 0 }, obs))!;
    expect(p).not.toBeNull();
    expect(p.worlds.alive).toEqual([true, false]);
    const withMerlin = p.scoreOf(['P5', 'P2', 'P1', 'P7'])!;
    const without = p.scoreOf(['P5', 'P1', 'P7', 'P9'])!;
    expect(withMerlin.kind).toBe('polarA');
    expect(withMerlin.clean[0]).toBeCloseTo(1, 9);
    expect(without.clean[0]).toBeCloseTo(1, 9);
    expect(p.vouched.filter((id) => ['P1', 'P2', 'P7', 'P9'].includes(id))).toEqual([]);
    // θ = 1：帶梅林和不帶一樣（不是 θ × 乾淨）。
    expect(withMerlin.score).toBeCloseTo(without.score, 12);
    expect(p.team.some((id) => ['P3', 'P4', 'P6', 'P8'].includes(id))).toBe(false);
    // 說明：梅林大家都已經知道是好人 → 不說「派梅林幫刺客認人」。
    const txt = percivalFlowPlain(obs, p).plain;
    expect(txt).not.toContain('幫刺客認人');
    expect(p.kind).toBe('smooth');
    // Codex 審查 Low：不說「帶不帶一樣」（拿他換掉有風險的人可能更乾淨）；說的是實際的比較——帶他的隊沒有這隊好。
    expect(txt).not.toContain('帶不帶一樣');
    expect(txt).toContain('算一個乾淨的位置，但帶他的隊沒有這隊好');
    for (const t of [['P5', 'P2', 'P1', 'P7'], ['P5', 'P2', 'P1', 'P9'], ['P5', 'P2', 'P7', 'P9']]) expect(p.scoreOf(t)!.score).toBeLessThanOrEqual(p.score + 1e-12);
  });

  it('review round 3 #1b: one world left → no two-world intersection filter; the pick is the best-scoring legal team of that world', () => {
    const base = { ...scenario('634952', ['178', '278 1+', '378', '178 234569+', 'ooo']), currentLeader: 'P5' };
    const obs: PlayerObservation = { ...base, myLakeResults: [{ round: 1, targetId: 'P3', result: 'evil' }] };
    for (const slot of [PERCIVAL_FLOW_MERLIN_SLOT, 1, 1.5]) {
      const p = withSeededRandom('pick', () => percivalFlowPick(T1, obs, { params: { slot } }))!;
      expect(p.worlds.alive).toEqual([true, false]);
      for (const k of ['smooth', 'polarA', 'polarB'] as const) if (p.best[k]) expect(p.score).toBeGreaterThanOrEqual(p.best[k]!.score - 1e-12);
    }
  });

  it('review round 3 #1a: the intersection fills a team but a polarized team beats it → leave the intersection for the best-scoring team overall (never polarize over a better smooth team)', () => {
    const obs = { ...scenario('634952', ['178', '278 1+', '378', '178 234569+', 'ooo']), currentLeader: 'P5' };
    for (const slot of [PERCIVAL_FLOW_MERLIN_SLOT, 1, 1.5, 2]) {
      const p = withSeededRandom('pick', () => percivalFlowPick(T1, obs, { params: { slot } }))!;
      expect(p.worlds.room).toBe(true);
      const common = p.bestCommon!;
      const polarWins = (['polarA', 'polarB'] as const).some((k) => p.best[k] && p.best[k]!.score > common.score + 1e-12);
      if (polarWins) {
        // 離開交集：照分數挑最好的隊（交集外平滑隊比極化好就派平滑）。
        for (const k of ['smooth', 'polarA', 'polarB'] as const) if (p.best[k]) expect(p.score).toBeGreaterThanOrEqual(p.best[k]!.score - 1e-12);
      } else {
        expect(p.team).toEqual(common.team);
      }
      if (slot === 1.5) expect(polarWins).toBe(true);
      if (slot === PERCIVAL_FLOW_MERLIN_SLOT) expect(polarWins).toBe(false);
    }
    // 說明：離開交集後選到交集外的平滑隊時，不說「交集湊不出一隊」。
    const p = withSeededRandom('pick', () => percivalFlowPick(T1, obs))!;
    const outside = p.scoreOf(['P5', 'P1', 'P7', 'P9']) ?? p.scoreOf(['P5', 'P1', 'P7', 'P6'])!;
    const txt = percivalFlowPlain(obs, { ...p, team: outside.team, score: outside.score, kind: 'smooth', fromCommon: false }).plain;
    expect(txt).toContain('交集外兩根都不派的這隊又更好');
    expect(txt).not.toContain('湊不出一隊');
    expect(txt).not.toContain('湊不滿一隊');
  });

  it('review #5 (round 2): a thumb\'s own proposal does not vouch for its picks (its picks are already read as Merlin info in each world)', () => {
    const ex = { ...edwardExample('153064'), currentLeader: 'P6' };
    const p = withSeededRandom('pick', () => percivalFlowPick(T1, ex))!;
    // 2-1 A（4 家）派 A、2、3、4（= 4、2、7、8 家）：只有 A 派過的 8 家（Edward 的 4）不算被派過。
    expect(p.vouched).not.toContain('P8');
    for (const v of ex.voteHistory ?? []) if (v.leader === 'P4' || v.leader === 'P5') for (const id of v.team) {
      const byOther = (ex.voteHistory ?? []).some((u) => u.leader !== 'P4' && u.leader !== 'P5' && u.leader !== 'P6' && u.attempt < 5 && u.team.includes(id) && u.leader !== id);
      if (!byOther) expect(p.vouched, id).not.toContain(id);
    }
  });
});

describe('percivalFlowLead: review fixes (round 1, carried over)', () => {
  it('review #4: Percival is on every team; holding the lake himself costs nothing (someone else holding it costs ×0.98)', () => {
    // 第 1 局第 2 次提議：首湖持湖者 = 第一個隊長的上家。第一個隊長 6 → 5 家（我）持湖。
    const mine = obsOf([rec(1, 1, 6, [6, 7, 8], [2])], { myRole: 'percival', knownWizards: ['P2', 'P9'], currentLeader: 'P5', failCount: 1 });
    expect(currentLakeHolder(mine)).toBe('P5');
    const pick = withSeededRandom('pick', () => percivalFlowPick(T1, mine))!;
    expect(pick).not.toBeNull();
    for (const k of ['smooth', 'polarA', 'polarB'] as const) if (pick.best[k]) expect(pick.best[k]!.team).toContain('P5');
    expect(pick.scoreOf(['P6', 'P7', 'P8'])).toBeNull();
    const rawOf = (p: NonNullable<typeof pick>, t: string[]): number => { const s = p.scoreOf(t)!; return p.worlds.leanWeight[0] * s.clean[0] + p.worlds.leanWeight[1] * s.clean[1]; };
    const team = ['P5', 'P1', 'P3'];
    expect(team.some((id) => pick.vouched.includes(id))).toBe(false);
    expect(pick.scoreOf(team)!.score).toBeCloseTo(rawOf(pick, team), 12);
    // 對照：第一個隊長 7 → 6 家持湖；有 6 的隊 ×0.98。
    const other = obsOf([rec(1, 1, 7, [7, 8, 1], [2])], { myRole: 'percival', knownWizards: ['P2', 'P9'], currentLeader: 'P5', failCount: 1 });
    expect(currentLakeHolder(other)).toBe('P6');
    const po = withSeededRandom('pick', () => percivalFlowPick(T1, other))!;
    expect(po).not.toBeNull();
    const t6 = ['P5', 'P6', 'P3'];
    expect(t6.some((id) => po.vouched.includes(id))).toBe(false);
    expect(po.scoreOf(t6)!.score).toBeCloseTo(PERCIVAL_FLOW_LAKE * rawOf(po, t6), 12);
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
    const a = withSeededRandom('one', () => percivalFlowPick(T1, s3))!;
    const b = withSeededRandom('another', () => { for (let i = 0; i < 17; i++) Math.random(); return percivalFlowPick(T1, s3); })!;
    expect(b.team).toEqual(a.team);
    for (const k of ['smooth', 'polarA', 'polarB'] as const) expect(b.best[k]?.team).toEqual(a.best[k]?.team);
  });

  it('review #8: the explanation replay leaves the diagnostic counters alone', () => {
    const obs = scenario('324059', SPOT2);
    for (const [ov, says] of [[{}, '派西照站的那個世界派強制局'], [PERCIVAL_STANCE_OFF, '派西照兩個世界挑隊']] as const) {
      const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov);
      agent.onGameStart(obs);
      const real = withSeededRandom('ex', () => agent.act(obs));
      const before = { ...percivalFlowLeadStats };
      const r = withSeededRandom('different', () => replayRule(obs, agent, real, { forwardActive: true }))!;
      expect(r.rule).toContain(says);
      expect(r.mismatch).toBe(false);
      expect({ ...percivalFlowLeadStats }).toEqual(before);
    }
  });

  it('review #9: malformed thumbs → no pick (no throw)', () => {
    const o = obsOf([rec(1, 1, 6, [6, 7, 8])], { myRole: 'percival', currentLeader: 'P5', failCount: 1 });
    expect(percivalFlowPick(T1, { ...o, knownWizards: undefined })).toBeNull();
    expect(percivalFlowPick(T1, { ...o, knownWizards: ['P2', 'P2'] })).toBeNull();
    expect(percivalFlowPick(T1, { ...o, knownWizards: ['P2', 'P42'] })).toBeNull();
    expect(percivalFlowLeadApplies(DEFAULT_AGENT_TUNING, { ...o, knownWizards: ['P2', 'P2'] })).toBe(false);
  });

  it('re-check 2026-12-11: two equally weighted worlds → no lean (the thumb order / seat order never picks the leaned world); same team either way', () => {
    // 兩根姆指 1、2 都沒有出現在紀錄裡：兩個世界對稱。
    const o = obsOf([rec(1, 1, 6, [6, 7, 8], [9]), rec(1, 2, 7, [7, 8, 9], [6])], { myRole: 'percival', currentLeader: 'P5', failCount: 2 });
    const a = percivalFlowPick(T1, { ...o, knownWizards: ['P1', 'P2'] }, { loyalView: true })!;
    const b = percivalFlowPick(T1, { ...o, knownWizards: ['P2', 'P1'] }, { loyalView: true })!;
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
    const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, PERCIVAL_STANCE_OFF);
    agent.onGameStart(obs);
    const real = withSeededRandom('ex', () => agent.act(obs));
    const r = withSeededRandom('ex', () => replayRule(obs, agent, real, { forwardActive: true }))!;
    expect(r.rule.startsWith('派西照兩個世界挑隊')).toBe(true);
    expect(r.mismatch).toBe(false);
    expect(r.plain).toMatch(/2家是梅林，或9家是梅林/);
    // 這一題兩個世界沒有共同的人：照實說，不寫「都認為偏好的是沒有人」。
    expect(r.plain).toContain('兩個世界沒有都偏好、也沒有都偏壞的人');
    // 強制局的分數不分世界（兩根同色也算）：帶姆指 9 不說成「信 9 是梅林」（Codex 第 2 輪）。
    expect(r.plain).toMatch(/強制局只看開不開藍：這隊帶了拇指9家（強制局不分世界、不偏信）/);
    // 拇指一梅一娜是邏輯，沒有「兩根同色」的情況（#602 第 2 點）；內部標籤也不寫機率（#602 第 4 點）。
    expect(r.plain).not.toContain('兩根同色');
    expect(r.plain).not.toContain('信9家是梅林');
    expect(r.rule).toContain('強制局只看整隊乾不乾淨（不分世界、不偏信），再算進被偏藍的隊長派過的人和湖');
    expect(r.rule).not.toContain('機率');
    expect(r.rule).not.toContain('派拇指＝極化');
    expect(r.plain).not.toMatch(/\d\.\d|%|[A-Za-z]{3,}|(^|[^0-9])10家/);
  });

  it('plain text for a smooth pick (Edward\'s example) and a polarized one (Spot 3)', () => {
    const ex = { ...edwardExample('153064'), currentLeader: 'P6' };
    const pe = withSeededRandom('pick', () => percivalFlowPick(T1, ex, { loyalView: true }))!;
    const te = percivalFlowPlain(ex, pe).plain;
    expect(te).toMatch(/不把拇指的派法當梅林資訊，比較支持4家是梅林；把拇指的派法當梅林資訊算進來，合起來偏信4家是梅林的世界/);
    expect(te).not.toContain('忠臣視角比較支持');
    expect(te).toMatch(/不派4家本人（平滑/);
    // 審查 #2c（第 2 輪）：這隊不是從交集挑的（交集湊不滿），就不說「交集夠湊滿一隊」。
    expect(pe.fromCommon).toBe(false);
    expect(te).toContain('交集湊不滿一隊');
    expect(te).not.toContain('交集夠湊滿');
    const s3 = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const p3 = withSeededRandom('pick', () => percivalFlowPick(T_PRE1215, s3, { loyalView: true }))!;
    const t3 = percivalFlowPlain(s3, p3).plain;
    expect(t3).toMatch(/信3家是梅林、派他上去（極化）/);
    for (const t of [te, t3]) expect(t).not.toMatch(/\d\.\d|%|[A-Za-z]{3,}|(^|[^0-9])10家/);
  });
});

// Spot 2：10 人局，派西 5 家，姆指 2、9，1-5 強制局；前面 137、249、359、479 全部否決。roles = 刺 娜 德 奧 派 梅。
describe('Spot 2（派西 5 家、拇指 2、9、1-5）', () => {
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
describe('Spot 3（派西 5 家、拇指 3、6、2-1）', () => {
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

    it(`${name}, retracted 2026-12-15 (kept as the polarized fixture, loyalFlowView=3): 3 leans Merlin; the team was 2、3、5 ＋ 1 (polarized on 3: no smooth team is clean enough in 3's world); the 6-line team takes 7 over 8`, () => {
      const obs = scenario('764953', SPOT3);
      const t = tuningOf(ov, PRE1215);
      const r = pRed(obs, t);
      expect(r.get('P6')!).toBeGreaterThan(r.get('P3')!);
      expect([...teamsOf(obs, ov, 6, PRE1215).keys()]).toEqual(['1235']);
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
      // 2026-12-11 loyalFlowView（忠臣視角的資訊流，預設開）：四組都照 Edward（練習房的 6 對 2 也是 6 偏壞）。
      for (const hi of ['6', 'B']) for (const lo of ['2', '3']) expect(loyal.get(ED[hi])!, `${hi} above ${lo}`).toBeGreaterThan(loyal.get(ED[lo])!);
      // recorded（loyalFlowView 關掉）：練習房設定的忠臣視角比較平，6 和 2 差不多（6 不比 2 壞）。
      if (name === 'practice') {
        const off = pRed(edwardExample('153024'), tuningOf(ov, { loyalFlowView: 0 }));
        expect(Math.abs(off.get(ED['6'])! - off.get(ED['2'])!)).toBeLessThan(0.05);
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

// Codex 獨立審查（PR #539，2026-12-11）。
describe('percivalFlowLead: Codex review', () => {
  it('High (Edward 2026-12-11 ruling: the loyal view = all public info incl. how each thumb proposes): the lean comes from the Percival posterior; Spot 3 stays 1235 under the pre-2026-12-15 setting (loyalFlowView=3; 1235 retracted 2026-12-15); the old votes-only opt-in is gone', () => {
    for (const [name, ov] of SETTINGS) {
      const obs = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
      const t = tuningOf(ov, PRE1215);
      const p = withSeededRandom('pick', () => percivalFlowPick(t, obs, { loyalView: true }))!;
      // 不把姆指的派法當梅林資訊偏 6（3 坐過失敗的 378）；把 3 的派法（像梅林）算進來的忠臣視角偏 3——兩個世界不相交，照後者偏信。
      expect(p.worlds.loyalWeight![0], name).toBeLessThan(0.4);
      expect(p.worlds.weight[0], name).toBeGreaterThan(0.5);
      expect(p.worlds.commonGood, name).toEqual([]);
      expect(p.worlds.overlap, name).toBe(0);
      expect(p.worlds.lean).toBe(0);
      expect('leanFromLoyal' in p.worlds, name).toBe(false);
      const z = p.worlds.weight[0] ** PERCIVAL_FLOW_LEAN + p.worlds.weight[1] ** PERCIVAL_FLOW_LEAN;
      expect(p.worlds.leanWeight[0], name).toBeCloseTo(p.worlds.weight[0] ** PERCIVAL_FLOW_LEAN / z, 12);
      expect(p.team.map(ch).sort().join(''), name).toBe('1235');
      expect(p.kind).toBe('polarA');
      // 舊的「不把姆指的派法當梅林資訊決定偏信」開關（會改派 5678）拿掉了：傳進來也沒有作用。
      const q = withSeededRandom('pick', () => percivalFlowPick(t, obs, { params: { leanFromLoyal: true } as never }))!;
      expect(q.team.map(ch).sort().join(''), name).toBe('1235');
      expect(q.worlds.leanWeight[0]).toBeCloseTo(p.worlds.leanWeight[0], 12);
      // 說明：不把姆指派法當梅林資訊的讀法不叫「忠臣視角」，偏信寫的是合起來（＝忠臣視角）的讀法。
      const txt = percivalFlowPlain(obs, p).plain;
      expect(txt).toContain('不把拇指的派法當梅林資訊，比較支持6家是梅林；把拇指的派法當梅林資訊算進來，合起來偏信3家是梅林的世界');
      expect(txt).not.toContain('照忠臣視角');
      expect(txt).not.toContain('忠臣視角比較支持');
    }
  });

  it('High: Edward\'s example keeps 0 ＋ 2、3 ＋ 4 ＞ A ＞ 8 (the votes-only read and the full loyal view agree there)', () => {
    for (const [name, ov] of SETTINGS) {
      const obs = { ...edwardExample('153064'), currentLeader: 'P6' };
      const q = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov), obs, { loyalView: true }))!;
      expect(q.worlds.loyalWeight![0], name).toBeGreaterThan(0.5);
      expect(q.worlds.lean).toBe(0);
      expect(q.kind).toBe('smooth');
      expect([...q.team].sort()).toEqual([...edTeam('0234')].sort());
      expect(q.scoreOf(edTeam('0234'))!.score).toBeGreaterThan(q.scoreOf(edTeam('023A'))!.score);
      expect(q.scoreOf(edTeam('023A'))!.score).toBeGreaterThan(q.scoreOf(edTeam('0238'))!.score);
    }
  });

  it('Medium (forced): the score is the whole posterior\'s clean probability × vouch / lake; in Spot 2 (default) the vouch is what puts 7 over 6 / 8 / 0, and the explanation says so instead of「這隊最乾淨」', () => {
    const obs = { ...scenario('324059', SPOT2), currentLeader: 'P5' };
    const p = withSeededRandom('pick', () => percivalFlowPick(T1, obs))!;
    expect(p.worlds.forced).toBe(true);
    for (const x of ['P6', 'P7', 'P8', 'P10']) {
      const sc = p.scoreOf(['P5', 'P9', x])!;
      expect(sc.whole).toBeCloseTo(bayesTeamClean(obs, sc.team, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...PERCIVAL_STANCE_OFF }))!, 12);
    }
    const w = (x: string): number => p.scoreOf(['P5', 'P9', x])!.whole;
    // recorded：後驗裡 6、8、0 一樣（對稱），7 略低；Edward「7 ＞ 6／8 ＞ 0」靠 1 派過 137（vouch）。拿掉 vouch 就是 6／8／0 三選一，不是 579。
    expect(w('P6')).toBeCloseTo(w('P8'), 12);
    expect(w('P6')).toBeCloseTo(w('P10'), 12);
    expect(w('P7')).toBeLessThan(w('P6'));
    expect(p.vouched).toContain('P7');
    expect(p.team.map(ch).sort().join('')).toBe('579');
    expect(p.scoreOf(p.team)!.whole).toBeLessThan(p.bestWhole.whole);
    const txt = percivalFlowPlain(obs, p).plain;
    expect(txt).not.toContain('這隊最乾淨');
    expect(txt).toContain('但7家被偏藍的隊長派過');
    expect(txt).not.toMatch(/\d\.\d|%|[A-Za-z]{3,}/);
    // 練習房設定：579 本來就是後驗最乾淨的，照舊說「這隊最乾淨」。
    const pp = withSeededRandom('pick', () => percivalFlowPick(tuningOf(PRACTICE), obs))!;
    expect(pp.team.map(ch).sort().join('')).toBe('579');
    expect(pp.scoreOf(pp.team)!.whole).toBeCloseTo(pp.bestWhole.whole, 12);
    expect(percivalFlowPlain(obs, pp).plain).toContain('照讀法這隊最乾淨');
  });

  it('Medium (polar text): the reason states the real comparison — never「兩根都不派的隊在兩個世界都不夠乾淨」', () => {
    const obs = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const p = withSeededRandom('pick', () => percivalFlowPick(T_PRE1215, obs))!;
    expect(p.kind).toBe('polarA');
    const sm = p.best.smooth!;
    const txt = percivalFlowPlain(obs, p).plain;
    expect(txt).not.toContain('在兩個世界都不夠乾淨');
    // Spot 3：最好的平滑隊在 3 的世界確實沒有 1235 乾淨。
    expect(sm.clean[0]).toBeLessThan(p.scoreOf(p.team)!.clean[0]);
    expect(txt).toContain(`兩根都不派最好的隊（${[...sm.team].sort((x, y) => Number(x.slice(1)) - Number(y.slice(1))).map(ch).join('、')}家）在3家是梅林的世界沒有這隊乾淨`);
    // Codex 的例子：極化的隊在它的世界 100%、平滑隊 55%／90% → 平滑隊在 3 的世界確實比較髒，走第一句（另一個世界的容錯也寫進去）。
    const mine = p.scoreOf(p.team)!;
    const codex = { ...p, best: { ...p.best, smooth: { ...sm, clean: [0.55, 0.9] as [number, number], bonus: mine.bonus } }, scoreOf: (t: readonly string[]) => (t === p.team ? { ...mine, clean: [1, 0] as [number, number] } : p.scoreOf(t)) };
    const tc = percivalFlowPlain(obs, codex).plain;
    expect(tc).toContain('在3家是梅林的世界沒有這隊乾淨；把另一個世界的容錯算進去');
    expect(tc).not.toContain('也算進');
    // vouch／湖決定勝負（拿掉乘數後平滑隊比較好）：照實說「照讀法那隊比較好一點，但……」，不說「照偏信的比重加起來還是這隊」。
    const fake = { ...p, best: { ...p.best, smooth: { ...sm, score: mine.score * 0.99, bonus: mine.bonus * PERCIVAL_FLOW_LAKE } } };
    const t2 = percivalFlowPlain(obs, fake).plain;
    expect(t2).not.toContain('沒有這隊乾淨');
    expect(t2).not.toContain('還是這隊比較好');
    expect(t2).toContain('照讀法（兩個世界照偏信的比重、扣掉派梅林的代價）比這隊好一點，但');
    // 平滑隊帶了持湖的人、這隊沒帶：寫出來。
    const lakeId = sm.team.find((id) => id !== 'P5' && !p.team.includes(id))!;
    const t3 = percivalFlowPlain(obs, { ...fake, lakeHolder: lakeId }).plain;
    expect(t3).toContain(`但那隊帶了持湖的${ch(lakeId)}家，所以這隊比較好`);
    // 乘數只幫了一點（沒有決定勝負）：第一句後面補「也算進」，不會「也算進：算進……」。
    const helped = { ...p, lakeHolder: lakeId, best: { ...p.best, smooth: { ...sm, bonus: mine.bonus * PERCIVAL_FLOW_LAKE } } };
    const t4 = percivalFlowPlain(obs, helped).plain;
    expect(t4).toContain(`照偏信的比重加起來還是這隊比較好（也算進：那隊帶了持湖的${ch(lakeId)}家）`);
    expect(t4).not.toContain('算進：算進');
    // 這隊的乘數反而比較小（平滑隊有 vouch）：不提 vouch／湖。
    const hurt = { ...p, best: { ...p.best, smooth: { ...sm, bonus: mine.bonus * PERCIVAL_FLOW_VOUCH } } };
    expect(percivalFlowPlain(obs, hurt).plain).not.toContain('也算進');
    // 交集那一句也一樣。
    const common = { ...fake, bestCommon: fake.best.smooth };
    expect(percivalFlowPlain(obs, common).plain).toContain('從交集挑的隊照讀法也比較好一點，但');
  });

  it('Round 2 (forced text): never「這隊最乾淨」when a cleaner team exists — the Lake is named too; the forced reason does not announce a lean', () => {
    const obs = { ...scenario('324059', SPOT2), currentLeader: 'P5' };
    const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(PRACTICE), obs))!;
    expect(p.worlds.forced).toBe(true);
    const base = percivalFlowPlain(obs, p).plain;
    expect(base).toContain('強制局只看開不開藍');
    expect(base).not.toContain('合起來偏信');
    // 最乾淨的隊帶了持湖的人（這隊沒帶）、沒有額外的 vouch：說湖。
    const cleaner = { ...p.scoreOf(['P5', 'P9', 'P6'])!, whole: 0.99 };
    const lake = { ...p, vouched: [], lakeHolder: 'P6', bestWhole: cleaner };
    const t1 = percivalFlowPlain(obs, lake).plain;
    expect(t1).not.toContain('這隊最乾淨');
    expect(t1).toContain('那隊帶了持湖的6家');
    // 只差一點點（小於 1e-12）也算更乾淨：嚴格比較，不說「這隊最乾淨」（Codex 第 2 輪）。
    const mine0 = p.scoreOf(p.team)!;
    const hair = { ...p, vouched: [], lakeHolder: null, bestWhole: { ...p.scoreOf(['P5', 'P9', 'P6'])!, whole: mine0.whole + 1e-13 } };
    expect(percivalFlowPlain(obs, hair).plain).not.toContain('這隊最乾淨');
    expect(percivalFlowPlain(obs, { ...p, bestWhole: { ...mine0 } }).plain).toContain('照讀法這隊最乾淨');
    // 兩個都沒有（理論上不會）：也不說「這隊最乾淨」。
    const t2 = percivalFlowPlain(obs, { ...lake, lakeHolder: null }).plain;
    expect(t2).not.toContain('這隊最乾淨');
    expect(t2).toContain('沒有比最乾淨的隊（5、6、9家）乾淨');
  });

  it('Round 4 (two-fail quests): the forced reason says「這隊最穩」, not「全是好人」; the polar rule admits the other world can still succeed', () => {
    const obs = { ...scenario('324059', SPOT2), currentLeader: 'P5' };
    const pp = withSeededRandom('pick', () => percivalFlowPick(tuningOf(PRACTICE), obs))!;
    expect(pp.scoreOf(pp.team)!.whole).toBeCloseTo(pp.bestWhole.whole, 12);
    // 10 人局第 4 局要兩張失敗：同一個判斷，說明改成「這隊最穩」。
    const r4 = { ...obs, currentRound: 4 };
    const t4 = percivalFlowPlain(r4, pp).plain;
    expect(t4).toContain('照讀法這隊最穩');
    expect(t4).not.toContain('全是好人');
    expect(percivalFlowPlain(obs, pp).plain).toContain('照讀法這隊最乾淨');
    const s3 = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const p3 = withSeededRandom('pick', () => percivalFlowPick(T1, s3))!;
    const rule4 = percivalFlowPlain({ ...s3, currentRound: 4 }, p3).rule;
    expect(rule4).not.toContain('只在他是梅林的世界成立');
    expect(rule4).toContain('他是紅的世界只剩隊上沒有別的紅才會成功');
    expect(percivalFlowPlain(s3, p3).rule).toContain('只在他是梅林的世界成立');
  });

  it('Round 4 (exact tie): equal reads without the multipliers → the vouch / Lake decided it (smooth goes first on a tie); never「照偏信的比重加起來還是這隊比較好」', () => {
    const obs = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const p = withSeededRandom('pick', () => percivalFlowPick(T_PRE1215, obs))!;
    const sm = p.best.smooth!;
    const mine = p.scoreOf(p.team)!;
    const raw = mine.score / mine.bonus;
    const smBonus = mine.bonus * PERCIVAL_FLOW_LAKE;
    // 平滑隊照讀法比這隊少 1e-14（同一個 1e-12 的格子 = 同分），乘數比較小。
    const smRaw = raw - 1e-14;
    expect(Math.round(smRaw / 1e-12)).toBe(Math.round(raw / 1e-12));
    const lakeId = sm.team.find((id) => id !== 'P5' && !p.team.includes(id))!;
    const tie = { ...p, lakeHolder: lakeId, best: { ...p.best, smooth: { ...sm, score: smRaw * smBonus, bonus: smBonus } } };
    const t = percivalFlowPlain(obs, tie).plain;
    expect(t).toContain(`照讀法（兩個世界照偏信的比重、扣掉派梅林的代價）和這隊一樣好，但那隊帶了持湖的${ch(lakeId)}家，所以這隊比較好`);
    expect(t).not.toContain('還是這隊比較好');
    expect(t).not.toContain('比這隊好一點');
    // 交集那一句也一樣。
    const tc = percivalFlowPlain(obs, { ...tie, bestCommon: tie.best.smooth }).plain;
    expect(tc).toContain('從交集挑的隊照讀法也一樣好，但');
  });

  it('Round 6: a smooth team outside the intersection that wins only because of the vouch / Lake multiplier says so; never credits the weighted read', () => {
    // 交集湊不滿一隊（Spot 3）：派 3 的隊照讀法比這隊好一點，但那隊帶了持湖的人 → 這隊靠乘數贏。
    const obs = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const p = withSeededRandom('pick', () => percivalFlowPick(T_PRE1215, obs))!;
    expect(p.bestCommon).toBeNull();
    const sm = p.best.smooth!;
    const mine = p.scoreOf(sm.team)!;
    const polar = p.best[p.kind]!;
    expect(polar.kind).not.toBe('smooth');
    const lakeId = polar.team.find((id) => id !== 'P5' && !mine.team.includes(id))!;
    const rivalBonus = mine.bonus * PERCIVAL_FLOW_LAKE;
    const rival = { ...polar, bonus: rivalBonus, score: (mine.score / mine.bonus) * 1.01 * rivalBonus };
    expect(rival.score).toBeLessThan(mine.score);
    const asSmooth = { ...p, team: mine.team, score: mine.score, kind: 'smooth' as const, fromCommon: false, lakeHolder: lakeId };
    const won = { ...asSmooth, best: { ...p.best, smooth: mine, [p.kind]: rival }, bestRaw: { smooth: mine, [p.kind]: rival } };
    const t = percivalFlowPlain(obs, won).plain;
    const thumb = ch(p.kind === 'polarA' ? p.worlds.thumbs[0] : p.worlds.thumbs[1]);
    expect(t).toContain(`交集湊不滿一隊；派${thumb}家的隊（`);
    expect(t).toContain(`照讀法（兩個世界照偏信的比重、扣掉派梅林的代價）比這隊好一點，但那隊帶了持湖的${ch(lakeId)}家，所以選這隊、兩根拇指都不派（平滑）`);
    expect(t).not.toContain('把兩個世界照偏信的比重加起來挑最好的隊');
    // 對照：那隊照讀法沒有比較好（乘數沒有決定勝負）→ 維持照偏信的比重加起來的說法。
    const lower = { ...polar, bonus: mine.bonus, score: mine.score * 0.99 };
    const plainWin = percivalFlowPlain(obs, { ...asSmooth, best: { ...p.best, smooth: mine, [p.kind]: lower }, bestRaw: { smooth: mine, [p.kind]: lower } }).plain;
    expect(plainWin).toContain('把兩個世界照偏信的比重加起來挑最好的隊');
    expect(plainWin).not.toContain('所以選這隊');

    // 交集湊得出一隊、但選了交集外的平滑隊：交集的隊照讀法比較好、只輸在持湖的人 → 也照實說。
    const o2 = { ...scenario('634952', ['178', '278 1+', '378', '178 234569+', 'ooo']), currentLeader: 'P5' };
    const q = withSeededRandom('pick', () => percivalFlowPick(T1, o2))!;
    const common = q.bestCommon!;
    const outside = q.scoreOf(['P5', 'P1', 'P7', 'P9']) ?? q.scoreOf(['P5', 'P1', 'P7', 'P6'])!;
    expect(outside.fromCommon).toBe(false);
    const lake2 = common.team.find((id) => id !== 'P5' && !outside.team.includes(id))!;
    const cBonus = outside.bonus * PERCIVAL_FLOW_LAKE;
    const cRival = { ...common, bonus: cBonus, score: (outside.score / outside.bonus) * 1.01 * cBonus };
    const t2 = percivalFlowPlain(o2, {
      ...q, team: outside.team, score: outside.score, kind: 'smooth', fromCommon: false, lakeHolder: lake2,
      // 只留這隊和交集的隊（真的挑隊裡，照讀法比這隊好的隊一定乘數比較小；這裡只比交集那一隊）。
      bestCommon: cRival, bestCommonRaw: cRival, best: { smooth: outside }, bestRaw: {},
    }).plain;
    expect(t2).toContain(`從交集挑的隊（${seatsOf(cRival.team)}）照讀法（兩個世界照偏信的比重）比這隊好一點，但那隊帶了持湖的${ch(lake2)}家，所以選這隊、兩根拇指都不派（平滑）`);
    expect(t2).not.toContain('把兩個世界照偏信的比重加起來挑最好的隊');
    // 沒有極化的隊照讀法比交集的隊好：離開交集也是靠乘數，不說「信一根姆指去極化都比交集的隊好」。
    expect(t2).toContain('照讀法交集的隊不比極化的隊差，但算進被偏藍的隊長派過的人和湖的資訊後');
    expect(t2).not.toContain('但信一根拇指去極化都比交集的隊好');
  });

  it('Round 6b: leaving the intersection is credited to vouch / Lake when the RAW-best intersection team beats every polarized team (Codex: .50×1.05 and .53×.98 vs polarized .51×1.05)', () => {
    const o2 = { ...scenario('634952', ['178', '278 1+', '378', '178 234569+', 'ooo']), currentLeader: 'P5' };
    const q = withSeededRandom('pick', () => percivalFlowPick(T1, o2))!;
    const common = q.bestCommon!;
    const outside = q.scoreOf(['P5', 'P1', 'P7', 'P9']) ?? q.scoreOf(['P5', 'P1', 'P7', 'P6'])!;
    expect(outside.fromCommon).toBe(false);
    const polarReal = (q.best.polarA ?? q.best.polarB)!;
    expect(polarReal.kind).not.toBe('smooth');
    // 讀法的單位：這隊（交集外的平滑隊）照讀法 .60，其他隊都比它低，所以不是靠乘數贏 rival。
    const u = (outside.score / outside.bonus) / 0.6;
    const mk = (x: PercivalScored, raw: number, bonus: number): PercivalScored => ({ ...x, bonus: outside.bonus * bonus, score: raw * u * outside.bonus * bonus });
    const cAdj = mk(common, 0.5, 1.05); // 乘過乘數最好的交集隊（.525）
    const cRaw = mk({ ...common, team: [...common.team].reverse() }, 0.53, 0.98); // 照讀法最好的交集隊（.5194）
    const polar = mk(polarReal, 0.51, 1.05); // .5355：贏過 .525，所以離開交集
    expect(polar.score).toBeGreaterThan(cAdj.score);
    expect(cAdj.score).toBeGreaterThan(cRaw.score);
    const base = {
      ...q, team: outside.team, score: outside.score, kind: 'smooth' as const, fromCommon: false,
      best: { smooth: outside, [polar.kind]: polar }, bestRaw: { smooth: outside, [polar.kind]: polar },
    };
    // 極化照讀法 .51 贏 .50 那隊，但輸 .53 那隊：離開交集靠乘數。
    const t = percivalFlowPlain(o2, { ...base, bestCommon: cAdj, bestCommonRaw: cRaw }).plain;
    expect(t).toContain('照讀法交集的隊不比極化的隊差，但算進被偏藍的隊長派過的人和湖的資訊後');
    expect(t).not.toContain('但信一根拇指去極化都比交集的隊好');
    // 對照：交集只有 .50 那隊（照讀法最好的也是它）→ 極化照讀法就贏，不歸功乘數。
    const t0 = percivalFlowPlain(o2, { ...base, bestCommon: cAdj, bestCommonRaw: cAdj }).plain;
    expect(t0).toContain('但信一根拇指去極化都比交集的隊好');
    expect(t0).not.toContain('照讀法交集的隊不比極化的隊差');
  });

  it('Round 6c: a polarized winner credits vouch / Lake when the RAW-best smooth / intersection team beats it on the read (.50×b and .53×.98b/1.05 vs polarized .51×b)', () => {
    const obs = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const p = withSeededRandom('pick', () => percivalFlowPick(T_PRE1215, obs))!;
    expect(p.kind).not.toBe('smooth');
    expect(p.bestCommon).toBeNull();
    const mine = p.scoreOf(p.team)!;
    const sm = p.best.smooth!;
    const r = mine.score / mine.bonus;
    const mk = (x: PercivalScored, raw: number, bonus: number): PercivalScored => ({ ...x, bonus: mine.bonus * bonus, score: r * (raw / 0.51) * mine.bonus * bonus });
    const smAdj = mk(sm, 0.5, 1); // 乘過乘數最好的平滑隊：和這隊同乘數、照讀法較差
    const smRaw = mk({ ...sm, team: [...sm.team].reverse() }, 0.53, 0.98 / 1.05); // 照讀法最好的平滑隊
    expect(mine.score).toBeGreaterThan(smAdj.score);
    expect(smAdj.score).toBeGreaterThan(smRaw.score);
    // 交集湊不滿一隊：照讀法 .53 的平滑隊贏這隊，這隊靠乘數贏 → 照實說。
    const t = percivalFlowPlain(obs, { ...p, best: { ...p.best, smooth: smAdj }, bestRaw: { ...p.bestRaw, smooth: smRaw } }).plain;
    expect(t).toContain(`兩根都不派、照讀法最好的隊（${seatsOf(smRaw.team)}）照讀法（兩個世界照偏信的比重、扣掉派梅林的代價）比這隊好一點，但`);
    expect(t).toContain('所以這隊比較好：信');
    // 對照：照讀法最好的平滑隊就是 .50 那隊 → 不歸功乘數。
    const t0 = percivalFlowPlain(obs, { ...p, best: { ...p.best, smooth: smAdj }, bestRaw: { ...p.bestRaw, smooth: smAdj } }).plain;
    expect(t0).not.toContain('照讀法最好的隊');
    expect(t0).not.toContain('比這隊好一點');
    // 交集那一句：交集 .50（同乘數）和 .53（乘數較低），極化 .51 → 離開交集靠乘數。
    const cAdj = { ...smAdj, fromCommon: true };
    const cRaw = { ...smRaw, fromCommon: true };
    const tc = percivalFlowPlain(obs, { ...p, bestCommon: cAdj, bestCommonRaw: cRaw }).plain;
    expect(tc).toContain('交集雖然湊得滿一隊，從交集挑的隊照讀法也比較好一點，但');
    const tc0 = percivalFlowPlain(obs, { ...p, bestCommon: cAdj, bestCommonRaw: cAdj }).plain;
    expect(tc0).toContain('交集雖然湊得滿一隊，但從交集挑的隊還是不如信');
    expect(tc0).not.toContain('照讀法也');
  });

  it('Low (ties): the comparison is a total order — scores 0, 0.75e-12, 1.5e-12 give the same winner in every enumeration order', () => {
    const obs = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const better = percivalFlowBetter(obs);
    const teams = [
      { team: ['P5', 'P1', 'P2', 'P7'], kind: 'smooth' as const, score: 0.3 },
      { team: ['P5', 'P2', 'P7', 'P8'], kind: 'smooth' as const, score: 0.3 + 0.75e-12 },
      { team: ['P5', 'P1', 'P2', 'P8'], kind: 'smooth' as const, score: 0.3 + 1.5e-12 },
      { team: ['P5', 'P1', 'P2', 'P3'], kind: 'polarA' as const, score: 0.3 + 0.75e-12 },
    ];
    const perms = (xs: typeof teams): (typeof teams)[] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r])));
    const winners = new Set(perms(teams).map((order) => order.reduce((top, s) => (better(s, top) ? s : top)).team.join(',')));
    expect(winners.size).toBe(1);
    for (const a of teams) { expect(better(a, a)).toBe(false); for (const b of teams) if (a !== b) expect(better(a, b)).toBe(!better(b, a)); }
  });

  it('Low (overrides): a non-finite θ or β falls back to the constants (same team, finite score), never silently returns the upstream team', () => {
    const obs = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
    const base = withSeededRandom('pick', () => percivalFlowPick(T1, obs))!;
    for (const params of [{ lean: Number.NaN }, { slot: Number.NaN }, { lean: Number.POSITIVE_INFINITY, slot: -1 }, { lean: 0.5 }]) {
      const p = withSeededRandom('pick', () => percivalFlowPick(T1, obs, { params }))!;
      expect(p, JSON.stringify(params)).not.toBeNull();
      expect(Number.isFinite(p.score)).toBe(true);
      expect(p.team).toEqual(base.team);
      expect(p.score).toBeCloseTo(base.score, 12);
    }
  });
});

// #591：派西讀忠臣視角（`loyalFlowView` 位元 4）。Edward 已經裁 Spot 2（`docs/ai/PERCIVAL_CALIBRATION.md` §Spot 2）：派法「5、9 ＋ 7 ＞ 6／8 ＞ 0」、「選 7 不選 1」。
// 以前開位元 4 會派 159：忠臣視角的「3 不認派過自己的 1」把 1 讀成被紅方反對的藍。缺的那一層是 Edward 派西視角的
// 「派 37 的 1 也可能偏差：137 可能代表 1 看得到 2 和 6、8 或 7（跳過 2、6、8，或去疊 7）」——隊長跳過誰、疊誰，是他看得到的
// （`percivalLeaderVision`）。
describe('#591 派西讀忠臣視角（位元 4）：隊長看得到的', () => {
  it('只在部分世界讀的項不改「哪根拇指是莫甘娜」的份量（審查 #603）', () => {
    // 姆指 2、9 恰好一個紅；1、3 最多一個紅。A＝1 的隊帶了 2、沒帶 9，3 整隊不認 1（snub，一紅一藍）：9 是莫甘娜的世界不讀。
    const bit: Record<string, number> = { P2: 1, P9: 2, P1: 4, P3: 8 };
    const worlds = [1, 2, 1 | 4, 1 | 8, 2 | 4, 2 | 8];
    const base = { worlds, wts: worlds.map(() => 1 / worlds.length), bitOf: (id: string) => bit[id] ?? 0 };
    const item = { term: 'snub' as const, a: 'P1', b: 'P3', mode: 'xor' as const, w: 1, why: 't', offIfRed: ['P9'] };
    const w = loyalFlowReweight(base, [item], LOYAL_FLOW_VIEW)!;
    expect(w).not.toBeNull();
    const mass = (ws: readonly number[], b: number): number => worlds.reduce((s, x, i) => s + ((x & b) !== 0 ? ws[i] : 0), 0);
    expect(mass(w, 1)).toBeCloseTo(mass(base.wts, 1), 12);
    expect(mass(w, 2)).toBeCloseTo(mass(base.wts, 2), 12);
    // 讀的那半邊（2 是莫甘娜）裡照樣讀：1、3 一紅一藍的世界份量變大。
    expect(w[2] + w[3]).toBeGreaterThan(base.wts[2] + base.wts[3]);
  });

  const LFV4 = { loyalFlowView: 7 } as Partial<AgentTuning>;
  const percivalItems = (obs: PlayerObservation) => {
    const d = proposalReads50(obs).map((r) => (r ? r.d : null));
    return percivalLeaderVision(obs, loyalFlowItems(obs, 2, d));
  };

  for (const [name, ov] of SETTINGS) {
    it(`${name}, bit 4 on: Spot 2 Percival sends 5、9 ＋ 7 (Edward: 「選 7 不選 1」), and 7 ＞ 6／8 ＞ 0 ＞ 1`, () => {
      const obs = { ...scenario('324059', SPOT2), currentLeader: 'P5' };
      expect([...teamsOf(obs, ov, 6, LFV4).keys()]).toEqual(['579']);
      const pick = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov, LFV4), obs))!;
      expect(pick.worlds.forced).toBe(true);
      expect(pick.team.map(ch).sort().join('')).toBe('579');
      const s = (x: string): number => pick.scoreOf(['P5', 'P9', x])!.score;
      for (const x of ['P6', 'P8', 'P10', 'P1']) expect(s('P7'), x).toBeGreaterThan(s(x));
      for (const x of ['P6', 'P8']) expect(s(x), x).toBeGreaterThan(s('P10'));
      // 1 不再比 7 乾淨（1 是「看得到 2 的隊長」，別人反對他的隊不能把他讀成藍）。
      const r = pRed(obs, tuningOf(ov, LFV4));
      expect(r.get('P1')!).toBeGreaterThanOrEqual(r.get('P7')!);
      // 3、4 仍然是忠臣視角讀出來的壞人（Edward：「3、4 還是至少一壞」）。
      for (const x of ['P3', 'P4']) for (const y of ['P1', 'P6', 'P7', 'P8', 'P10']) expect(r.get(x)!, `${x} > ${y}`).toBeGreaterThan(r.get(y)!);
    });

    it(`${name}, bit 4 on: Spot 2 loyal view is untouched (the layer is Percival-only) — 3、4、9 above 1 as before`, () => {
      const loyal = scenario('324089', SPOT2);
      const a = pRed(loyal, tuningOf(ov));
      const b = pRed(loyal, tuningOf(ov, LFV4));
      for (const id of IDS) expect(b.get(id)!, id).toBeCloseTo(a.get(id)!, 12);
      expect(b.get('P9')!).toBeGreaterThan(b.get('P1')!);
    });
  }

  it('the layer: an opposition read about leader A is off in the worlds where A\'s team skipped that world\'s Morgana; reads that touch a thumb stay out', () => {
    const obs = scenario('324059', SPOT2);
    const items = percivalItems(obs);
    // 1 的 137 兩根姆指（2、9）都沒帶：3 對 1 的「整隊不認」「不認派過自己的人」兩項在每一個世界都不讀。
    const victim = items.find((x) => x.term === 'recipVictim' && x.b === 'P1')!;
    expect(victim.offIfRed).toEqual(['P2', 'P9']);
    const snub = items.find((x) => x.term === 'snub' && x.a === 'P1' && x.b === 'P3')!;
    expect(snub.offIfRed).toEqual(['P2', 'P9']);
    // 3 本身「不認派過自己的人、抄對面」照讀（Edward：3、4 還是至少一壞）。
    expect(items.find((x) => x.term === 'recip' && x.a === 'P3')?.offIfRed).toBeUndefined();
    for (const x of items) {
      expect(['P2', 'P9']).not.toContain(x.a);
      if (x.b !== undefined) expect(['P2', 'P9']).not.toContain(x.b);
      if (!LOYAL_FLOW_OPPOSE_TERMS.includes(x.term)) expect(x.offIfRed, x.term).toBeUndefined();
    }
    // A 的隊帶了一根姆指：只在「另一根是莫甘娜」（A 跳過她）的世界不讀；A 帶了莫甘娜的世界照舊（B 整隊不認 = B 沒跟著帶莫甘娜）。
    const withThumb = scenario('324059', ['123', '245', '356', '467']);
    const it2 = percivalItems(withThumb).filter((x) => LOYAL_FLOW_OPPOSE_TERMS.includes(x.term) && x.opposed?.includes('P2'));
    expect(it2.length).toBeGreaterThan(0);
    for (const x of it2) expect(x.offIfRed).toEqual(['P9']);
  });

  it('recorded: Spot 3 with bit 4 alone (7) is a smooth team with 2 — the loyal view puts both 4 and 9 red, which by count clears 0 in 3\'s world; bit 4 off (3) is the retracted 1235; bits 4 ＋ 16 (23) 0157; the 2026-12-15 default (19, fifth round: R1–R4) 0157 in both settings — all under the pre-sixth-round pick (percivalFlowLead=1; the sixth round is in PercivalWorldCommit.test.ts)', () => {
    for (const [name, ov] of SETTINGS) {
      const obs = { ...scenario('764953', SPOT3), currentLeader: 'P5' };
      const p = withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov, { ...LFV4, percivalFlowLead: 1 }), obs))!;
      expect(p.team.map(ch).sort().join('')).not.toBe('1235');
      expect(p.team).toContain('P2');
      expect(p.kind).toBe('smooth');
      // 位元 4 關（2026-12-15 之前的預設）：1235（Edward 2026-12-15 收回）。
      expect(withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov, PRE1215), obs))!.team.map(ch).sort().join('')).toBe('1235');
      // 位元 4 ＋ 16：拇指世界的一致性讀法把 2 讀紅（3 梅林的世界 249 多壞、3 莫甘娜的世界 23 相認）→ 不帶 2、3。
      expect(withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov, { loyalFlowView: 23, percivalFlowLead: 1 }), obs))!.team.map(ch).sort().join('')).toBe('0157');
      // 2026-12-15 預設（位元 16，位元 4 關）＋第五輪（Edward 補充、R1–R4）：1、5、7、0（6 是梅林的世界「15 ＋ 780 選二」，平滑；PercivalSpot3Bayes.test.ts）。
      expect(withSeededRandom('pick', () => percivalFlowPick(tuningOf(ov, { percivalFlowLead: 1 }), obs))!.team.map(ch).sort().join(''), name).toBe('0157');
    }
  });
});
