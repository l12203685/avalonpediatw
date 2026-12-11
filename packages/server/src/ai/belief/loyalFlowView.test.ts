import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag } from '../AgentTuning';
import { buildScenario, observationOf } from '../scenarios/scenarioSuite';
import type { ScenarioFixture } from '../scenarios/scenarioSuite';
import type { PlayerObservation } from '../types';
import { bayesOptionsOf, bayesWorlds, ownViewMaxRound } from './BayesBelief';
import { loyalFlowItems, loyalFlowLogs, loyalFlowViewApplies, LOYAL_FLOW_LOGIC, LOYAL_FLOW_TERMS, LOYAL_FLOW_VIEW } from './loyalFlowView';

/**
 * 忠臣視角的資訊流（`loyalFlowView`，Edward 2026-12-11；`docs/ai/LOYAL_VIEW.md`）。
 * 三題 Edward 的忠臣排序（Spot 2、Spot 3、第 53 回合 Q1）用預設選項逐條檢查；每一項訊號用最小的局面檢查會不會觸發。
 */
function obsOf(roles: string, record: string[], seat = '5'): PlayerObservation {
  const built = buildScenario({ id: 'x', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat }, expect: [] } as unknown as ScenarioFixture);
  return { ...observationOf(built), seatTeam: 'good' } as PlayerObservation;
}
const S2 = (): PlayerObservation => obsOf('324089', ['137', '249', '359', '479']);
const S3 = (): PlayerObservation => obsOf('764983', ['126 0+', '249', '135 8+', '378 149+', 'oox']);
const Q1 = (): PlayerObservation => obsOf('286041', ['149', '270', '346', '459']);
const P = (c: string): string => `P${c === '0' ? 10 : Number(c)}`;

function pRed(obs: PlayerObservation, lfv: number): Map<string, number> {
  const p = bayesWorlds(obs, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: lfv }));
  const out = new Map<string, number>();
  for (const id of obs.allPlayerIds) if (id !== obs.myPlayerId) out.set(id, p.worlds.reduce((a, w, i) => a + ((w & p.bitOf(id)) !== 0 ? p.wts[i] : 0), 0));
  return out;
}
const rankOf = (m: Map<string, number>, c: string): number => [...m.values()].filter((x) => x > m.get(P(c))! + 1e-12).length + 1;
const terms = (obs: PlayerObservation): string[] => loyalFlowItems(obs, 2).map((x) => `${x.term}:${x.a}${x.b ? `/${x.b}` : ''}`);

describe('loyalFlowView：開關與範圍', () => {
  it('default on for loyal seats (3 = pick, vote; Percival bit 4 off); legacy off; parse range 0–15', () => {
    expect(DEFAULT_AGENT_TUNING.loyalFlowView).toBe(3);
    expect(LEGACY_AGENT_TUNING.loyalFlowView).toBe(0);
    expect(parseTuningFlag('loyalFlowView')).toEqual({ loyalFlowView: 7 });
    expect(parseTuningFlag('loyalFlowView=0')).toEqual({ loyalFlowView: 0 });
    expect(parseTuningFlag('loyalFlowView=15')).toEqual({ loyalFlowView: 15 });
    expect(() => parseTuningFlag('loyalFlowView=16')).toThrow();
  });
  it('off → no option, ownView keeps every round; on → ownView only round 1 unless bit 8 or ownViewRounds is set', () => {
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 }).loyalFlow).toBeUndefined();
    expect(ownViewMaxRound({ loyalFlowView: 0, ownViewRounds: 0 })).toBe(0);
    expect(ownViewMaxRound({ loyalFlowView: 7, ownViewRounds: 0 })).toBe(1);
    expect(ownViewMaxRound({ loyalFlowView: 15, ownViewRounds: 0 })).toBe(0);
    expect(ownViewMaxRound({ loyalFlowView: 7, ownViewRounds: 3 })).toBe(3);
    expect(ownViewMaxRound({ loyalFlowView: 4, ownViewRounds: 0 })).toBe(0);
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 7 }).loyalFlow).toEqual({ phases: 7, maxRound: 2 });
    // 遞迴讀法的第 0 層不讀。
    const lead = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 7 });
    expect(lead.recursiveLevel0?.loyalFlow).toBeUndefined();
  });
  it('gate: blue loyal (Percival with bit 4), 10 players, picked phases; Merlin, reds and public views untouched', () => {
    const o = S2();
    expect(loyalFlowViewApplies({ phases: 1, maxRound: 2 }, o)).toBe(true);
    expect(loyalFlowViewApplies({ phases: 2, maxRound: 2 }, o)).toBe(false);
    expect(loyalFlowViewApplies({ phases: 3, maxRound: 2 }, { ...o, myRole: 'percival' })).toBe(false);
    expect(loyalFlowViewApplies({ phases: 7, maxRound: 2 }, { ...o, myRole: 'percival' })).toBe(true);
    expect(loyalFlowViewApplies({ phases: 7, maxRound: 2 }, { ...o, myRole: 'merlin' })).toBe(false);
    expect(loyalFlowViewApplies({ phases: 7, maxRound: 2 }, { ...o, myTeam: 'evil', seatTeam: 'evil' })).toBe(false);
    expect(loyalFlowViewApplies({ phases: 7, maxRound: 2 }, { ...o, publicLoyalView: true })).toBe(false);
    expect(loyalFlowViewApplies({ phases: 7, maxRound: 2 }, { ...o, allPlayerIds: o.allPlayerIds.slice(0, 8) })).toBe(false);
  });
  it('every term has a logic strength; current strengths = Edward\'s logic values (no fitting)', () => {
    for (const t of LOYAL_FLOW_TERMS) expect(Number.isFinite(LOYAL_FLOW_LOGIC[t])).toBe(true);
    expect(LOYAL_FLOW_VIEW).toEqual(LOYAL_FLOW_LOGIC);
  });
});

describe('loyalFlowView：每一次提議當成對前面提議的回應', () => {
  it('Spot 2：3 不認派過自己的 1、抄 2 的 9（recip、copy）；4 疊 9（stack）', () => {
    const t = terms(S2());
    expect(t).toContain('recip:P3');
    expect(t).toContain('recipVictim:P3/P1');
    expect(t).toContain('copy:P3/P9');
    expect(t).toContain('stack:P4');
    expect(t).toContain('copy:P4/P9');
    expect(t.some((x) => x.startsWith('extend'))).toBe(false);
  });
  it('Spot 3：4 外灑洗掉我、馬上選剛外白的 8；9 坐過 2 的隊卻突然外白（whiteRecip）；8 的白對 0 有敵意', () => {
    const t = terms(S3());
    expect(t).toContain('leaderOff:P4');
    expect(t).toContain('quick:P4');
    expect(t).toContain('whiteRecip:P9');
    expect(t).toContain('hostileOther:P8/P10');
    expect(t).toContain('hostile:P10');
  });
  it('Q1：2 帶 1 單獨空下的 0、和 1 完全不重疊（contra）；4 帶我、延伸 1、不信 2（extend）', () => {
    const t = terms(Q1());
    expect(t).toContain('contra:P1/P2');
    expect(t).toContain('contraPick:P2/P10');
    expect(t).toContain('extend:P1/P4');
    expect(t).toContain('extendLeader:P4');
  });
  it('my own proposals are only replied to, never read as a move; rounds 3+ are not read', () => {
    const o = S2();
    const mine = { ...o, voteHistory: o.voteHistory.map((v) => ({ ...v, leader: o.myPlayerId })) };
    expect(loyalFlowItems(mine, 2).filter((x) => x.a === o.myPlayerId)).toEqual([]);
    const late = { ...o, voteHistory: o.voteHistory.map((v) => ({ ...v, round: 3 })) };
    expect(loyalFlowItems(late, 2)).toEqual([]);
  });
  it('stack／recip reset at a mission result: picking last round\'s popular players is not a stack; one stack item per proposal, table-discounted', () => {
    // 1-1 139、1-2 239、1-3 369 過、任務 ooo；2-1 4 派 4589（9 在第 1 局被 1、2、3 選過——但中間出過任務）。
    const o = obsOf('324089', ['139', '239', '369 1247+', 'ooo', '4589']);
    const its = loyalFlowItems(o, 2);
    expect(its.filter((x) => x.term === 'stack').map((x) => `${x.a}:${x.w}`)).toEqual(['P3:0.75']);
    expect(its.filter((x) => (x.term === 'stack' || x.term === 'copy' || x.term === 'recip') && x.a === 'P4')).toEqual([]);
  });
  it('nothing fires → null (the posterior is left alone)', () => {
    expect(loyalFlowLogs([], [1, 2, 3], () => 1)).toBeNull();
  });
});

describe('loyalFlowView：Edward 的忠臣排序（預設選項）', () => {
  it('Spot 2：{3,4,9} 前三；{6,8,0} 高過 {1,7}；2 在中間（第 4–8）', () => {
    const m = pRed(S2(), 7);
    for (const c of '349') expect(rankOf(m, c)).toBeLessThanOrEqual(3);
    for (const a of '680') for (const b of '17') expect(m.get(P(a))!).toBeGreaterThan(m.get(P(b))!);
    expect(rankOf(m, '2')).toBeGreaterThanOrEqual(4);
    expect(rankOf(m, '2')).toBeLessThanOrEqual(8);
  });
  it('Spot 3：4 最壞；9 高過 1；{1,9} 高過 0；3／7／8 至少一個前 5；2、6 最後三名', () => {
    const m = pRed(S3(), 7);
    expect(rankOf(m, '4')).toBe(1);
    expect(m.get(P('9'))!).toBeGreaterThan(m.get(P('1'))!);
    expect(m.get(P('1'))!).toBeGreaterThan(m.get(P('0'))!);
    expect([...'378'].some((c) => rankOf(m, c) <= 5)).toBe(true);
    expect(rankOf(m, '2')).toBeGreaterThanOrEqual(7);
    expect(rankOf(m, '6')).toBeGreaterThanOrEqual(7);
  });
  it('第 53 回合 Q1（Edward 更正後：23 至少一壞、670 多壞、149 多好、8 容錯）', () => {
    const m = pRed(Q1(), 7);
    const p = (c: string): number => m.get(P(c))!;
    const good = Math.max(...[...'149'].map(p));
    expect(Math.min(...[...'670'].map(p))).toBeGreaterThan(good);
    expect(Math.max(p('2'), p('3'))).toBeGreaterThan(good);
    expect(p('2') + p('3')).toBeLessThanOrEqual(1.3);
    expect(Math.min(p('2'), p('3'))).toBeLessThanOrEqual(Math.max(...[...'670'].map(p)));
  });
  it('flag off: the three orderings fail (the old reading — recorded, so a change shows up here)', () => {
    const m2 = pRed(S2(), 0);
    expect(['3', '4', '9'].every((c) => rankOf(m2, c) <= 3)).toBe(false);
    const m3 = pRed(S3(), 0);
    expect(rankOf(m3, '4')).not.toBe(1);
  });
});
