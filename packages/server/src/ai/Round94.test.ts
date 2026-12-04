/**
 * 第 94 回合（Round94.ts）：練習局 12/2 的紅方「拆」、1-2 的真人分類比例、1-2／1-3 的尊重。只有座位（0 = 10家）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { withSeededRandom } from './benchmark/agreement';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { R12_MIX_94, cleanCore94, knightRideBreach94, r12Cell94, r12Class94, r12MixTeam94, r12RespectTeam94, redBreakTeam94 } from './Round94';

// 練習局 12/2（匿名）：1 忠、2 莫德雷德、3 派西、4 忠、5 梅林、6 忠、7 刺客、8 忠、9 莫甘娜、0 奧伯倫
const ROLES = '792035';
const R1 = ['168', '279', '340', '460', '158 2346790+', 'ooo'];
const R2 = ['1568', '1578', '1568', '1589', '1580', 'ooox'];
const P = (s: string): string => `P${s === '0' ? 10 : s}`;
const team = (t: string): string[] => [...t].map(P);
const sorted = (ids: readonly string[]): string[] => [...ids].sort();

function obsAt(record: string[], ask: ScenarioAsk) {
  return observationOf(buildScenario({ id: 'pg1202', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture));
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const ALLOW = (): boolean => true;

describe('round 94 knobs', () => {
  it('defaults (站長裁定 2026-12-03 #371：knightRideGuard94、紅方 r12Mix94 開，其餘關) and parse', () => {
    for (const k of ['redBreak94', 'redBreakScope94', 'r12Respect94', 'r12RespectRoles94', 'r12RespectScope94'] as const) expect(DEFAULT_AGENT_TUNING[k]).toBe(0);
    expect([DEFAULT_AGENT_TUNING.knightRideGuard94, DEFAULT_AGENT_TUNING.r12Mix94, DEFAULT_AGENT_TUNING.r12MixSide94]).toEqual([1, 0.5, 2]);
    for (const k of ['knightRideGuard94', 'r12Mix94', 'r12MixSide94'] as const) expect(LEGACY_AGENT_TUNING[k]).toBe(0);
    expect(parseTuningFlag('redBreak94')).toEqual({ redBreak94: 0.5 });
    expect(parseTuningFlag('r12Mix94=0.7')).toEqual({ r12Mix94: 0.7 });
    expect(() => parseTuningFlag('r12MixSide94=4')).toThrow();
  });
  it('the human mix rows sum to 1', () => {
    for (const w of Object.values(R12_MIX_94)) expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
  });
});

describe('red belief infers Oberon from the lake contradiction (no switch needed)', () => {
  it('after 0→9 declared blue (9 is red), the reds put P(0 red) at ~1', () => {
    const obs = obsAt([...R1, ...R2, '0>9 o'], { kind: 'team', seat: '1' });
    for (const seat of ['P2', 'P7', 'P9']) {
      const view = { ...obs, myPlayerId: seat, myRole: seat === 'P2' ? 'mordred' : seat === 'P7' ? 'assassin' : 'morgana', myTeam: 'evil', seatTeam: 'evil', knownEvils: ['P2', 'P7', 'P9'].filter((x) => x !== seat), knownWizards: undefined, myLakeResults: [] } as typeof obs;
      const share = bayesRedShare(view, bayesOptionsOf(DEFAULT_AGENT_TUNING));
      expect(share.get('P10') ?? 0).toBeGreaterThan(0.99);
    }
  });
});

describe('redBreak94', () => {
  it('9 breaks away after teammate 7 rode 158 (1578): self + one partner, not the whole core', () => {
    const obs = obsAt([...R1, ...R2.slice(0, 3)], { kind: 'team', seat: '9' });
    expect(cleanCore94(obs)).toEqual(team('158'));
    const ride = { type: 'team_select' as const, teamIds: team('1589') };
    const off = redBreakTeam94(T({}), obs, ride);
    expect(off).toBe(ride);
    const on = withSeededRandom('t', () => redBreakTeam94(T({ redBreak94: 0.3 }), obs, ride));
    expect(on).not.toBe(ride);
    const t = on.type === 'team_select' ? on.teamIds : [];
    expect(t).toContain('P9');
    expect(t.filter((id) => ['P2', 'P7', 'P10'].includes(id))).toHaveLength(1);
    expect(team('158').every((id) => t.includes(id))).toBe(false);
  });
  it('7 (no teammate rode yet) keeps riding', () => {
    const obs = obsAt([...R1, ...R2.slice(0, 1)], { kind: 'team', seat: '7' });
    const ride = { type: 'team_select' as const, teamIds: team('1578') };
    expect(redBreakTeam94(T({ redBreak94: 0.3 }), obs, ride)).toBe(ride);
  });
});

describe('knightRideGuard94', () => {
  it('a red knight cannot swap a non-riding engine team for one riding the clean core 158', () => {
    const obs = obsAt([...R1, ...R2.slice(0, 3)], { kind: 'team', seat: '9' });
    expect(knightRideBreach94(T({ knightRideGuard94: 0 }), obs, team('1589'), team('2579'))).toBe(false);
    expect(knightRideBreach94(T({ knightRideGuard94: 1 }), obs, team('1589'), team('2579'))).toBe(true);
    expect(knightRideBreach94(T({ knightRideGuard94: 1 }), obs, team('1589'), team('1579'))).toBe(true);
    expect(knightRideBreach94(T({ knightRideGuard94: 1 }), obs, team('1589'), team('1578'))).toBe(false);
  });
});

describe('r12Class94 (owner 12/2 model)', () => {
  const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];
  const c = (t1: string, t2: string): string => r12Class94(ids, 'P1', team(t1), 'P2', team(t2));
  it('178 → blocks 34 / 50 / 69', () => {
    expect(c('178', '234')).toBe('b');
    expect(c('178', '250')).toBe('b');
    expect(c('178', '269')).toBe('b');
    expect(c('178', '275')).toBe('a2');
    expect(c('178', '213')).toBe('a1');
    expect(c('178', '278')).toBe('a+');
    expect(c('178', '245')).toBe('c');
    expect(c('178', '239')).toBe('d');
  });
  it('168 → 279 is a same-block pair (79)', () => {
    expect(c('168', '279')).toBe('b');
  });
});

describe('r12Mix94 / r12Respect94', () => {
  it('cells: Merlin counts seen reds on 1-1; Percival thumbs; reds teammates', () => {
    const obs = obsAt(R1.slice(0, 1), { kind: 'team', seat: '2' });
    expect(r12Cell94(obs, team('168'), 'P1')).toBe('redNone');
  });
  it('off: unchanged; on: always a 3-player team with the leader', () => {
    const obs = obsAt(R1.slice(0, 2), { kind: 'team', seat: '3' });
    const a = { type: 'team_select' as const, teamIds: team('340') };
    expect(r12MixTeam94(T({}), obs, a, ALLOW)).toBe(a);
    expect(r12RespectTeam94(T({}), obs, a, ALLOW)).toBe(a);
    // 1-3 third path (340 vs 168 ∪ 279) → keeps exactly one of them
    const r = r12RespectTeam94(T({ r12Respect94: 0.3, r12RespectScope94: 2 }), obs, a, ALLOW);
    const t = r.type === 'team_select' ? r.teamIds : [];
    expect(t).toContain('P3');
    expect(t.filter((id) => team('16829').includes(id) || id === 'P7')).toHaveLength(1);
    expect(sorted(t)).not.toEqual(sorted(team('340')));
  });
});
