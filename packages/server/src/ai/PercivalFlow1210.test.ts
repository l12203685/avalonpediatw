/**
 * 資訊流反推（`flowRead1210`）、派西的梅林資訊（`percivalMerlinInfo`）、派西照資訊流挑隊（`percivalFlowLead`）——Edward 2026-12-10
 * 派西校正 Spot 2、Spot 3（`docs/ai/PERCIVAL_CALIBRATION.md`）。每一項各一個會因為少了那一步而失敗的單元測試，加上兩個 spot 的情境測試
 * （預設與練習房設定各跑一次）。
 */
import { describe, expect, it, vi } from 'vitest';
import { AGENT_TUNING_ENV, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { overridesForTable } from './humanProfile';
import { withSeededRandom } from './benchmark/agreement';
import { bayesOptionsOf, bayesWorlds, flowReadFired } from './belief/BayesBelief';
import {
  FLOW_1210, MERLIN_INFO_EPS_1210, flowLogs1210, flowMarks1210, flowReadApplies, merlinInfoApplies1210, percivalMerlinInfo1210,
} from './belief/flowRead1210';
import { PERCIVAL_FLOW_LAKE, PERCIVAL_FLOW_VOUCH, percivalFlowLeadApplies, percivalFlowLeadTeam, percivalFlowPick } from './PercivalFlowLead';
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

/** 單一世界（紅方集合）的對數權重。 */
function logOf(obs: PlayerObservation, reds: number[], thumbs: string[] = []): number {
  const out = flowLogs1210(obs, [mask(...reds)], bit, thumbs);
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

function pRed(obs: PlayerObservation, tuning: AgentTuning): Map<string, number> {
  const p = bayesWorlds(obs, bayesOptionsOf(tuning));
  return new Map(obs.allPlayerIds.map((id) => [id, p.worlds.reduce((a, w, i) => a + ((w & p.bitOf(id)) !== 0 ? p.wts[i] : 0), 0)]));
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
    expect(bayesOptionsOf(DEFAULT_AGENT_TUNING).flowRead).toEqual({ phases: 1, terms: true, merlinInfo: true });
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 0, percivalMerlinInfo: 0 }).flowRead).toBeUndefined();
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 0 }).flowRead).toEqual({ phases: 1, terms: false, merlinInfo: true });
    const o = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, beliefRecursive: 1 });
    expect(o.recursiveLevel0?.flowRead).toBeUndefined();
  });

  it('gate: blue loyal / Percival seats of 10-player games at the picked phases only (Merlin, reds, public views untouched)', () => {
    const cfg = { phases: 1, terms: true, merlinInfo: true };
    const o = obsOf([rec(1, 1, 1, [1, 3, 7])]);
    expect(flowReadApplies(cfg, o)).toBe(true);
    expect(flowReadApplies(cfg, { ...o, myRole: 'percival' })).toBe(true);
    expect(flowReadApplies(cfg, { ...o, myRole: 'merlin' })).toBe(false);
    expect(flowReadApplies(cfg, { ...o, myTeam: 'evil', seatTeam: 'evil', myRole: 'morgana' })).toBe(false);
    expect(flowReadApplies(cfg, { ...o, publicLoyalView: true })).toBe(false);
    expect(flowReadApplies(cfg, { ...o, redLoyalView: true })).toBe(false);
    expect(flowReadApplies(cfg, { ...o, gamePhase: 'team_vote' })).toBe(false);
    expect(flowReadApplies({ ...cfg, phases: 3 }, { ...o, gamePhase: 'team_vote' })).toBe(true);
    expect(flowReadApplies(cfg, { ...o, allPlayerIds: IDS.slice(0, 9), playerCount: 9 })).toBe(false);
    expect(flowReadApplies({ phases: 1, terms: false, merlinInfo: false }, o)).toBe(false);
  });
});

describe('flowRead1210: each term (me = 5; one world at a time)', () => {
  it('T1 hostile white: an outside white on a team without me, not when I am on it (information order)', () => {
    const o = obsOf([rec(1, 1, 1, [1, 2, 3], [8])]);
    expect(flowMarks1210(o).hostile.get('P8')).toBe(1);
    expect(logOf(o, [8])).toBeCloseTo(FLOW_1210.hostile, 12);
    const withMe = obsOf([rec(1, 1, 1, [1, 3, 5], [8])]);
    expect(flowMarks1210(withMe).hostile.has('P8')).toBe(false);
    expect(logOf(withMe, [8])).toBe(0);
  });

  it('T2 quick pick: the next leader takes the seat that just outside-whited', () => {
    // 1-3 3 派 135、8 隊外白；1-4 4 派 378（同 Spot 3）。8 白的隊有我 → T1 不算，只有 T2。
    const o = obsOf([rec(1, 1, 3, [1, 3, 5], [8]), rec(1, 2, 4, [3, 7, 8])]);
    expect(flowMarks1210(o).quick).toEqual(['P4']);
    expect(logOf(o, [4])).toBeCloseTo(FLOW_1210.quick, 12);
    // 不是緊接的下一筆：不算。
    const late = obsOf([rec(1, 1, 3, [1, 3, 5], [8]), rec(1, 2, 6, [6, 9, 2]), rec(1, 3, 4, [3, 7, 8])]);
    expect(flowMarks1210(late).quick).toEqual([]);
  });

  it('C leader taint: a leader per T1-marked seat on his team', () => {
    // 2 帶了 9；9 之前開白洗過我（隊上沒有我）。中間隔一筆，T2（馬上選）不算。
    const o = obsOf([rec(1, 1, 1, [1, 3, 7], [9]), rec(1, 2, 3, [3, 6, 8]), rec(1, 3, 2, [2, 4, 9])]);
    expect(flowMarks1210(o).quick).toEqual([]);
    const t1 = FLOW_1210.hostile;
    expect(logOf(o, [2]) - logOf(o, [])).toBeCloseTo(FLOW_1210.taint + /* T7: 2 反對的 137 上沒有紅 */ 0, 12);
    expect(logOf(o, [9])).toBeCloseTo(t1, 12);
  });

  it('T4 ingratitude: B sat on A\'s team, leads without A and takes a seat from a team disjoint from A\'s', () => {
    // Spot 2 前三筆：1 派 137、2 派 249、3 派 359（3 不帶 1，卻帶了 249 的 9）。
    const o = obsOf([rec(1, 1, 1, [1, 3, 7]), rec(1, 2, 2, [2, 4, 9]), rec(1, 3, 3, [3, 5, 9])]);
    expect(flowMarks1210(o).ingratitude).toEqual(['P3']);
    // 3 紅的世界：T4 + T7（3 反對 137：1、7 都不紅 → 0）。
    expect(logOf(o, [3])).toBeCloseTo(FLOW_1210.ingratitude, 12);
  });

  it('T7 opposition by a red: members of a team a red leader opposed lean good', () => {
    const o = obsOf([rec(1, 1, 1, [1, 3, 7]), rec(1, 2, 2, [2, 4, 9])]);
    // 2 紅、7 紅：2 反對 137（不重疊）→ 7 扣 O。
    expect(logOf(o, [2, 7]) - logOf(o, [2])).toBeCloseTo(-FLOW_1210.opposed, 12);
    // 2 不紅：不扣。
    expect(logOf(o, [7])).toBe(0);
  });

  it('T8 stack: a red leader takes a red seat another red leader proposed first', () => {
    const o = obsOf([rec(1, 1, 2, [2, 4, 9]), rec(1, 2, 3, [3, 6, 9])]);
    // 2、3、9 紅：3 疊 2 先派的 9 → +S；（T7：3 坐過 249？沒有；249 和 369 重疊 → 不算）
    expect(logOf(o, [2, 3, 9]) - logOf(o, [2, 9]) - logOf(o, [3])).toBeCloseTo(FLOW_1210.stack, 12);
    // 2 不紅：不算。
    expect(logOf(o, [3, 9])).toBe(0);
  });

  it('T9 pushed a failed team: every off-team approver of a team that went and failed, the leader included', () => {
    const o = obsOf([rec(1, 1, 4, [3, 7, 8], [1, 4, 9], true)], {
      questHistory: [{ round: 1, team: ['P3', 'P7', 'P8'], result: 'fail', failCount: 1 }], questResults: ['fail'], currentRound: 2,
    });
    const m = flowMarks1210(o);
    expect([...m.pushedFail.keys()].sort()).toEqual(['P1', 'P4', 'P9']);
    // 4 是隊長：T1 不算（隊長），T9 算。
    expect(logOf(o, [4])).toBeCloseTo(FLOW_1210.pushedFail, 12);
    expect(logOf(o, [1])).toBeCloseTo(FLOW_1210.hostile + FLOW_1210.pushedFail, 12);
  });

  it('T6 (Percival only): a blue leader takes this world\'s Merlin when only red leaders had proposed him', () => {
    const o = obsOf([rec(1, 1, 2, [2, 4, 9]), rec(1, 2, 3, [3, 5, 9])], { myRole: 'percival', knownWizards: ['P2', 'P9'] });
    // 9 是梅林（2 紅）的世界：3 藍 → −U；3 紅 → 不扣。
    const blue3 = logOf(o, [2], ['P2', 'P9']);
    const red3 = logOf(o, [2, 3], ['P2', 'P9']);
    const loyal = logOf(o, [2]);
    expect(blue3 - loyal).toBeCloseTo(-FLOW_1210.noGrounds, 12);
    expect(red3 - logOf(o, [2, 3])).toBe(0);
  });

  it('rounds 3+ and forced proposals are not read', () => {
    expect(flowLogs1210(obsOf([rec(3, 1, 1, [1, 2, 3, 4], [8])], { currentRound: 3 }), [mask(8)], bit, [])).toBeNull();
    expect(flowLogs1210(obsOf([rec(1, 5, 1, [1, 2, 3], [8])]), [mask(8)], bit, [])).toBeNull();
  });
});

describe('percivalMerlinInfo', () => {
  const thumbs = ['P2', 'P9'];
  const o = obsOf([rec(1, 1, 2, [2, 4, 9])], { myRole: 'percival', knownWizards: thumbs });
  // 世界：(a) 2 紅 9 梅林、(b) 9 紅 2 梅林，各兩個。
  const worlds = [mask(2, 1), mask(2, 3), mask(9, 1), mask(9, 3)];
  const wts = [0.25, 0.25, 0.25, 0.25];

  it('a thumb proposing the other thumb cannot be Merlin', () => {
    const mi = percivalMerlinInfo1210(o, worlds, wts, bit)!;
    expect(mi.consistency[0]).toBeCloseTo(MERLIN_INFO_EPS_1210, 12);
    expect(mi.consistency[1]).toBe(0.5);
    expect(mi.pFirstBefore).toBeCloseTo(0.5, 12);
    expect(mi.pFirstAfter).toBeLessThan(0.01);
  });

  it('within a thumb world: Merlin\'s left-out seats lean red, his picks good', () => {
    const o3 = obsOf([rec(1, 1, 3, [1, 3, 5])], { myRole: 'percival', knownWizards: ['P3', 'P6'] });
    const w = [mask(6, 1), mask(6, 8), mask(3, 1), mask(3, 8)];
    const mi = percivalMerlinInfo1210(o3, w, [0.25, 0.25, 0.25, 0.25], bit)!;
    // 3 是梅林的世界裡 1 紅（3 帶了 1，只能是看不到的莫德雷德）比 8 紅輕。
    expect(mi.wts[0]).toBeLessThan(mi.wts[1]);
    // 3 的派法乾淨的機率比沒派過自己的 6（0.5）高 → 3 是梅林的份量變大。
    expect(mi.consistency[0]).toBeGreaterThan(0.5);
    expect(mi.pFirstAfter).toBeGreaterThan(mi.pFirstBefore);
  });

  it('gate: no own lake on a thumb, Percival only, nothing when neither thumb proposed himself', () => {
    expect(merlinInfoApplies1210(o)).toBe(true);
    expect(merlinInfoApplies1210({ ...o, myLakeResults: [{ round: 2, targetId: 'P9', result: 'good' }] } as PlayerObservation)).toBe(false);
    expect(merlinInfoApplies1210({ ...o, myRole: 'loyal' })).toBe(false);
    expect(percivalMerlinInfo1210(obsOf([rec(1, 1, 1, [1, 3, 7])], { myRole: 'percival', knownWizards: thumbs }), worlds, wts, bit)).toBeNull();
  });
});

describe('percivalFlowLead: gate', () => {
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
  });

  it('constants: vouch bonus above 1, lake holder below 1', () => {
    expect(PERCIVAL_FLOW_VOUCH).toBeGreaterThan(1);
    expect(PERCIVAL_FLOW_LAKE).toBeLessThan(1);
  });
});

// Spot 2：10 人局，派西 5 家，姆指 2、9，1-5 強制局；前面 137、249、359、479 全部否決。roles = 刺 娜 德 奧 派 梅。
describe('Spot 2（派西 5 家、姆指 2、9、1-5）', () => {
  for (const [name, ov] of SETTINGS) {
    it(`${name}: 2 is Morgana, 9 Merlin; bins 2/3/4 bad, 7 and 1 lean good; the team is 5、9 ＋ 7`, () => {
      const obs = scenario('324059', SPOT2);
      const t = tuningOf(ov);
      const r = pRed(obs, t);
      expect(r.get('P2')!).toBeGreaterThan(0.99);
      expect(r.get('P9')!).toBeLessThan(0.01);
      for (const bad of ['P3', 'P4']) expect(r.get(bad)!).toBeGreaterThan(0.6);
      for (const good of ['P1', 'P7']) for (const mid of ['P6', 'P8', 'P10']) expect(r.get(good)!).toBeLessThan(r.get(mid)!);
      const teams = teamsOf(obs, ov, 6);
      expect([...teams.keys()]).toEqual(['579']);
      // 排序：579 ＞ 159 ＞ 569／589 ＞ 590（0 有湖中放最後）。
      const p = bayesWorlds(obs, bayesOptionsOf(t));
      const clean = (seats: number[]): number => { const m = seats.reduce((a, s) => a | p.bitOf(P(s)), 0); return p.worlds.reduce((a, w, i) => a + ((w & m) === 0 ? p.wts[i] : 0), 0); };
      expect(clean([5, 6, 9])).toBeGreaterThan(clean([5, 9, 10]) - 1e-9);
      expect(clean([5, 7, 9])).toBeGreaterThan(clean([5, 6, 9]));
    });

    it(`${name}: without the new steps the AI does not deduce it (each step needed)`, () => {
      const obs = scenario('324059', SPOT2);
      const off = pRed(obs, tuningOf(ov, { flowRead1210: 0, percivalMerlinInfo: 0 }));
      expect(off.get('P2')!).toBeLessThan(0.9);
      const termsOnly = pRed(obs, tuningOf(ov, { percivalMerlinInfo: 0 }));
      expect(termsOnly.get('P9')!).toBeGreaterThan(0.01);
      const infoOnly = pRed(obs, tuningOf(ov, { flowRead1210: 0 }));
      expect(infoOnly.get('P4')!).toBeLessThan(0.6);
      const noLead = teamsOf(obs, ov, 6, { percivalFlowLead: 0 });
      expect(noLead.get('579') ?? 0).toBeLessThan(6);
    });
  }

  it('loyal view (Percival elsewhere): 3 and 4 are the worst; 7 leans good', () => {
    for (const [, ov] of SETTINGS) {
      const obs = scenario('324089', SPOT2);
      const r = pRed(obs, tuningOf(ov));
      const order = [...r].filter(([id]) => id !== 'P5').sort((a, b) => b[1] - a[1]).map(([id]) => id);
      expect(order.slice(0, 2).sort()).toEqual(['P3', 'P4']);
      for (const mid of ['P6', 'P8', 'P10']) expect(r.get('P7')!).toBeLessThan(r.get(mid)!);
      expect(r.get('P9')!).toBeGreaterThanOrEqual(r.get('P1')! - 1e-9);
    }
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

// Spot 3：10 人局，派西 5 家，姆指 3、6，2-1 隊長。roles = 刺 娜 德 奧 派 梅。
describe('Spot 3（派西 5 家、姆指 3、6、2-1）', () => {
  for (const [name, ov] of SETTINGS) {
    it(`${name}: 3 reads as Merlin; 2 good, 4 the worst non-thumb; the team is 2、3、5 ＋ 1`, () => {
      const obs = scenario('764953', SPOT3);
      const t = tuningOf(ov);
      const r = pRed(obs, t);
      expect(r.get('P3')!).toBeLessThan(0.4);
      const nonThumb = ['P1', 'P2', 'P4', 'P7', 'P8', 'P9', 'P10'];
      const worst = nonThumb.reduce((a, b) => (r.get(a)! > r.get(b)! ? a : b));
      expect(worst).toBe('P4');
      const best = nonThumb.reduce((a, b) => (r.get(a)! < r.get(b)! ? a : b));
      expect(best).toBe('P2');
      for (const id of ['P9', 'P10']) expect(r.get(id)!).toBeGreaterThan(r.get('P2')! + 0.2);
      const teams = teamsOf(obs, ov, 6);
      expect([...teams.keys()]).toEqual(['1235']);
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
      for (const other of [1, 4, 9, 10]) expect(clean6(7)).toBeGreaterThan(clean6(other));
    });

    it(`${name}: each step is needed`, () => {
      const obs = scenario('764953', SPOT3);
      const off = pRed(obs, tuningOf(ov, { flowRead1210: 0, percivalMerlinInfo: 0 }));
      expect(off.get('P3')!).toBeGreaterThan(0.45);
      const infoOff = pRed(obs, tuningOf(ov, { percivalMerlinInfo: 0 }));
      expect(infoOff.get('P3')!).toBeGreaterThan(pRed(obs, tuningOf(ov)).get('P3')! + 0.05);
      const termsOff = pRed(obs, tuningOf(ov, { flowRead1210: 0 }));
      expect(termsOff.get('P4')!).toBeLessThan(0.6);
    });
  }

  it('loyal view: 4 the worst, 1 / 9 / 0 lean bad, 2 and 6 good', () => {
    for (const [, ov] of SETTINGS) {
      const obs = scenario('764983', SPOT3);
      const r = pRed(obs, tuningOf(ov));
      const others = [...r].filter(([id]) => id !== 'P5');
      expect(others.reduce((a, b) => (a[1] > b[1] ? a : b))[0]).toBe('P4');
      for (const id of ['P1', 'P9', 'P10']) expect(r.get(id)!).toBeGreaterThan(0.43);
      for (const id of ['P2', 'P6']) expect(r.get(id)!).toBeLessThan(0.3);
    }
  });

  it('percivalFlowPick reports the read (P(3 is Merlin) ≥ 0.6 → keeps 3)', () => {
    const obs = scenario('764953', SPOT3);
    const pick = withSeededRandom('pick', () => percivalFlowPick(DEFAULT_AGENT_TUNING, { ...obs, currentLeader: obs.myPlayerId }))!;
    const first = (obs.knownWizards ?? [])[0];
    const p3 = first === 'P3' ? pick.pFirstMerlin : 1 - pick.pFirstMerlin;
    expect(p3).toBeGreaterThan(0.6);
    expect(pick.team.map(ch).sort().join('')).toBe('1235');
  });
});
