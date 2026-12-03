/**
 * 第 95 回合（Round95.ts）：練習局 12/2 的內黑讀法、前後一致、殘差層照抄護欄。只有座位（0 = 10家）；牌譜是照回饋重建的匿名局面。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { earlierSameRoundTeams95, knightCopyAnyBreach95, knightExactCopyBreach95, neiHeiConsistencyTeam95, neiHeiEvents95, neiHeiInconsistent95, neiHeiResidualBreach95 } from './Round95';

// 局 B（推定）：3 梅林（真人）、0 刺客、1 莫甘娜、2 德、7 奧伯倫、5 派西，其他忠臣
const ROLES_B = '012753';
const B1 = ['145', '268', '689 3+', '145', '145', 'oox'];
const B2 = ['3680 3-', '3780 3-', '3680 3-', '3690 3-', '3680', 'ooox'];
// 局 A：4 梅林（真人）、5 德、3 刺客、6 莫甘娜、9 奧伯倫、1 派西（刺娜德奧派梅 = 365914）
const ROLES_A = '365914';
const A1 = ['178', '269', '358', '147', '458', 'oox'];
const A2 = ['2679', '2679', '1389', '2679', '2690', 'ooxx'];

const P = (s: string): string => `P${s === '0' ? 10 : s}`;
const team = (t: string): string[] => [...t].map(P);
function obsAt(roles: string, record: string[], ask: ScenarioAsk) {
  return observationOf(buildScenario({ id: 'pg1202-95', cls: 'x', title: 'x', source: 'x', roles, record, ask, expect: [] } as ScenarioFixture));
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const ALLOW = (): boolean => true;

describe('round 95 knobs', () => {
  it('defaults and parse', () => {
    for (const k of ['neiHeiRead95', 'neiHeiConsistency95'] as const) expect(DEFAULT_AGENT_TUNING[k]).toBe(0);
    // 站長 12/02 少照派（#303/#369）延伸到 AI騎士 那一層，12/03 練習房回饋：兩道照抄護欄預設開（兩個陣營）。
    for (const k of ['knightCopyAny95', 'knightExactCopy95'] as const) expect(DEFAULT_AGENT_TUNING[k]).toBe(1);
    for (const k of ['knightCopyAny95', 'knightExactCopy95'] as const) expect(LEGACY_AGENT_TUNING[k]).toBe(0);
    expect(parseTuningFlag('neiHeiRead95')).toEqual({ neiHeiRead95: 1 });
    expect(parseTuningFlag('neiHeiConsistency95=0.7')).toEqual({ neiHeiConsistency95: 0.7 });
    expect(parseTuningFlag('knightCopyAny95')).toEqual({ knightCopyAny95: 1 });
    expect(() => parseTuningFlag('knightCopyAny95=2')).toThrow();
    expect(() => parseTuningFlag('neiHeiConsistency95=1.5')).toThrow();
    expect(parseTuningFlag('neiHeiRounds95')).toEqual({ neiHeiRounds95: 3 });
    expect(() => parseTuningFlag('neiHeiRounds95=2')).toThrow();
  });
});

describe('內黑 events and consistency', () => {
  it('3 rejected 3680 while on it; 3680 again (by 8) keeps 3 with all the others → inconsistent', () => {
    const obs = obsAt(ROLES_B, [...B1, ...B2.slice(0, 2)], { kind: 'team', seat: '8' });
    const ev = neiHeiEvents95(obs);
    expect(ev.map((e) => e.voter)).toEqual(['P3', 'P3']);
    expect(neiHeiInconsistent95(obs, team('3680'))).toBe(true);
    // 8 是隊長自己：那一隊扣掉 3、8 之後是 6、0
    expect(neiHeiInconsistent95(obs, team('3689'))).toBe(false);
    expect(neiHeiInconsistent95(obs, team('1689'))).toBe(false);
  });
  it('the leader replaces an inconsistent team only when the knob is on', () => {
    const obs = { ...obsAt(ROLES_B, [...B1, ...B2.slice(0, 2)], { kind: 'team', seat: '8' }) };
    const act = { type: 'team_select' as const, teamIds: team('3680') };
    expect(neiHeiConsistencyTeam95(T({}), obs, act, ALLOW)).toBe(act);
    const on = neiHeiConsistencyTeam95(T({ neiHeiConsistency95: 0.3 }), obs, act, ALLOW);
    expect(on).not.toBe(act);
    const t = on.type === 'team_select' ? on.teamIds : [];
    expect(t).toContain('P8');
    expect(neiHeiInconsistent95(obs, t)).toBe(false);
  });
  it('the residual guard blocks an inconsistent swap only when the knob is on', () => {
    const obs = obsAt(ROLES_B, [...B1, ...B2.slice(0, 2)], { kind: 'team', seat: '8' });
    expect(neiHeiResidualBreach95(T({}), obs, team('3680'), team('1389'))).toBe(false);
    expect(neiHeiResidualBreach95(T({ neiHeiConsistency95: 0.5 }), obs, team('3680'), team('1389'))).toBe(true);
    expect(neiHeiResidualBreach95(T({ neiHeiConsistency95: 0.5 }), obs, team('3680'), team('3680'))).toBe(false);
  });
});

describe('knightCopyAny95', () => {
  it('9 (red) copying 2679 from 2-1 / 2-2 after 8 proposed 1389: blocked only with the knob', () => {
    const obs = obsAt(ROLES_A, [...A1, ...A2.slice(0, 3)], { kind: 'team', seat: '9' });
    expect(earlierSameRoundTeams95(obs)).toHaveLength(3);
    expect(knightCopyAnyBreach95(T({ knightCopyAny95: 0 }), obs, team('2679'), team('2359'))).toBe(false);
    expect(knightCopyAnyBreach95(T({}), obs, team('2679'), team('2359'))).toBe(true); // 12/03 起預設開
    expect(knightCopyAnyBreach95(T({ knightCopyAny95: 1 }), obs, team('2679'), team('2359'))).toBe(true);
    // 引擎自己就派 2679 → 不是殘差層換的，不擋
    expect(knightCopyAnyBreach95(T({ knightCopyAny95: 1 }), obs, team('2679'), team('2679'))).toBe(false);
  });
});

describe('neiHeiRead95 (belief)', () => {
  it('a loyal seat reads 3’s in-team reject more strongly: 6, 8, 0 more suspect relative to 3', () => {
    const obs = obsAt(ROLES_B, [...B1, B2[0]], { kind: 'vote', seat: '9', team: '3780' });
    const off = bayesRedShare(obs, bayesOptionsOf(T({})));
    const on = bayesRedShare(obs, bayesOptionsOf(T({ neiHeiRead95: 1 })));
    expect(on.get('P3')!).toBeLessThan(off.get('P3')!);
    const others = (m: Map<string, number>): number => ['P6', 'P8', 'P10'].reduce((a, id) => a + (m.get(id) ?? 0), 0);
    expect(others(on)).toBeGreaterThan(others(off));
    // 只讀第 3 局起：第 2 局的內黑不多讀
    const r3 = bayesRedShare(obs, bayesOptionsOf(T({ neiHeiRead95: 1, neiHeiRounds95: 3 })));
    expect(r3.get('P3')!).toBeCloseTo(off.get('P3')!, 9);
  });
});

describe('knightExactCopy95', () => {
  it('1-2 by 2: 1-1 is 178 (leader 1) → 278 is a pure copy; blocked only with the knob and only when the engine team is not one', () => {
    const obs = obsAt(ROLES_A, [A1[0]], { kind: 'team', seat: '2' });
    expect(knightExactCopyBreach95(T({ knightExactCopy95: 0 }), obs, team('278'), team('269'))).toBe(false);
    expect(knightExactCopyBreach95(T({}), obs, team('278'), team('269'))).toBe(true); // 12/03 起預設開
    expect(knightExactCopyBreach95(T({ knightExactCopy95: 1 }), obs, team('278'), team('269'))).toBe(true);
    expect(knightExactCopyBreach95(T({ knightExactCopy95: 1 }), obs, team('278'), team('278'))).toBe(false);
    expect(knightExactCopyBreach95(T({ knightExactCopy95: 1 }), obs, team('127'), team('269'))).toBe(false);
  });
});
