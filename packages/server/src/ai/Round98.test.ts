/**
 * 第 98 回合（Round98.ts）：紅方多出失敗（相認紅的座位約定、殘差層任務牌照機率抽、唯一的紅把看不到的紅算進去）與引擎照派護欄。
 * 只有座位（0 = 10家）；局面是匿名的骨架。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import {
  cardDraw98, engineCopyGuardTeam98, hiddenRedOnTeam98, loneRedCard98, overFailPairCard98, sampledQuestCard98,
} from './Round98';
import type { PlayerObservation } from './types';

const P = (s: string): string => `P${s === '0' ? 10 : s}`;
const team = (t: string): string[] => [...t].map(P);
function obsAt(roles: string, record: string[], ask: ScenarioAsk): PlayerObservation {
  return observationOf(buildScenario({ id: 'r98', cls: 'x', title: 'x', source: 'x', roles, record, ask, expect: [] } as ScenarioFixture));
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const ALLOW = (): boolean => true;
// 刺客 1、莫甘娜 2、德 3、奧伯倫 4、派西 5、梅林 6；其他忠臣
const ROLES = '123456';
const R1_CLEAN = ['789 1234560+', 'ooo'];

describe('round 98 knobs', () => {
  it('defaults (off) and parse', () => {
    for (const k of ['overFail98a', 'overFail98b', 'overFail98c', 'engineCopyGuard98', 'engineCopyKeep98'] as const) {
      expect(DEFAULT_AGENT_TUNING[k]).toBe(0);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
    }
    expect(parseTuningFlag('overFail98a')).toEqual({ overFail98a: 6 });
    expect(parseTuningFlag('overFail98a=14')).toEqual({ overFail98a: 14 });
    expect(() => parseTuningFlag('overFail98a=16')).toThrow();
    expect(parseTuningFlag('overFail98b')).toEqual({ overFail98b: 1 });
    expect(() => parseTuningFlag('overFail98b=2')).toThrow();
    expect(parseTuningFlag('overFail98c=0.5')).toEqual({ overFail98c: 0.5 });
    expect(parseTuningFlag('engineCopyGuard98')).toEqual({ engineCopyGuard98: 0.9 });
    expect(() => parseTuningFlag('engineCopyGuard98=1.2')).toThrow();
    expect(parseTuningFlag('engineCopyKeep98=0.3')).toEqual({ engineCopyKeep98: 0.3 });
  });
});

describe('overFail98a：相認紅的座位約定', () => {
  it('第 2 局 刺客 1＋莫甘娜 2 同隊：只有座位在前面的 1 出失敗', () => {
    const o1 = obsAt(ROLES, R1_CLEAN, { kind: 'card', seat: '1', team: '1270 3456+' });
    const o2 = obsAt(ROLES, R1_CLEAN, { kind: 'card', seat: '2', team: '1270 3456+' });
    expect(overFailPairCard98(T({}), o1)).toBeNull();
    expect(overFailPairCard98(T({ overFail98a: 2 }), o1)).toBe('fail');
    expect(overFailPairCard98(T({ overFail98a: 2 }), o2)).toBe('success');
    // 第 3 局的位元沒開 → 第 2 局不管
    expect(overFailPairCard98(T({ overFail98a: 4 }), o1)).toBeNull();
  });
  it('三個相認紅同隊、需要一張：只有 1 出', () => {
    const cards = ['1', '2', '3'].map((s) => overFailPairCard98(T({ overFail98a: 6 }), obsAt(ROLES, R1_CLEAN, { kind: 'card', seat: s, team: '1230 456+' })));
    expect(cards).toEqual(['fail', 'success', 'success']);
  });
  it('奧伯倫不在約定裡；隊上只有一個相認紅 → 不管', () => {
    expect(overFailPairCard98(T({ overFail98a: 6 }), obsAt(ROLES, R1_CLEAN, { kind: 'card', seat: '4', team: '1470 2356+' }))).toBeNull();
    expect(overFailPairCard98(T({ overFail98a: 6 }), obsAt(ROLES, R1_CLEAN, { kind: 'card', seat: '1', team: '1470 2356+' }))).toBeNull();
  });
  it('有人聽牌 → 不管（規則要都出）', () => {
    const rec = ['789 1234560+', 'ooo', '5789 1234+', 'oooo'];
    // 藍方兩勝，第 3 局
    expect(overFailPairCard98(T({ overFail98a: 15 }), obsAt(ROLES, rec, { kind: 'card', seat: '1', team: '1270 3456+' }))).toBeNull();
  });
});

describe('overFail98b：殘差層任務牌照機率抽', () => {
  const o = obsAt(ROLES, R1_CLEAN, { kind: 'card', seat: '4', team: '4570 1236+' });
  it('關著 → null；開著 → 固定雜湊，p = 0／1 一定照', () => {
    expect(sampledQuestCard98(T({}), o, 0.7)).toBeNull();
    expect(sampledQuestCard98(T({ overFail98b: 1 }), o, 0)).toBe('success');
    expect(sampledQuestCard98(T({ overFail98b: 1 }), o, 1)).toBe('fail');
    const a = sampledQuestCard98(T({ overFail98b: 1 }), o, 0.7);
    expect(sampledQuestCard98(T({ overFail98b: 1 }), o, 0.7)).toBe(a);
  });
  it('很多局面平均下來接近模型的機率', () => {
    let fails = 0;
    const n = 600;
    for (let i = 0; i < n; i++) if (cardDraw98({ ...o, myPlayerId: `X${i}` }, 'of98b') < 0.7) fails++;
    expect(fails / n).toBeGreaterThan(0.62);
    expect(fails / n).toBeLessThan(0.78);
  });
});

describe('overFail98c：唯一的紅把看不到的紅算進去', () => {
  it('隊上還有一個看不到的紅的機率（照人數）', () => {
    // 刺客 1 在 3 人隊、隊上沒有看得到的紅：看不到的只有奧伯倫，在 7 個不認得的座位裡，隊上另外 2 個座位 → 2/7
    expect(hiddenRedOnTeam98(obsAt(ROLES, [], { kind: 'card', seat: '1', team: '178 234560+' }))).toBeCloseTo(2 / 7, 6);
    // 奧伯倫 4：其他 3 個紅都看不到，9 個座位裡隊上另外 2 個 → 1 − C(7,3)/C(9,3)
    expect(hiddenRedOnTeam98(obsAt(ROLES, [], { kind: 'card', seat: '4', team: '478 123560+' }))).toBeCloseTo(1 - 35 / 84, 6);
    // 隊上有看得到的隊友 → 0
    expect(hiddenRedOnTeam98(obsAt(ROLES, [], { kind: 'card', seat: '1', team: '128 345670+' }))).toBe(0);
  });
  it('只把「出失敗」換成「出成功」；λ = 0 → 同一個物件', () => {
    const o = obsAt(ROLES, [], { kind: 'card', seat: '4', team: '478 123560+' });
    const fail = { type: 'quest_vote' as const, vote: 'fail' as const };
    const ok = { type: 'quest_vote' as const, vote: 'success' as const };
    expect(loneRedCard98(T({}), o, fail)).toBe(fail);
    expect(loneRedCard98(T({ overFail98c: 1 }), o, ok)).toBe(ok);
    const hide = cardDraw98(o, 'of98c') < hiddenRedOnTeam98(o);
    expect(loneRedCard98(T({ overFail98c: 1 }), o, fail).type === 'quest_vote' && (loneRedCard98(T({ overFail98c: 1 }), o, fail) as typeof ok).vote).toBe(hide ? 'success' : 'fail');
    // 有人聽牌（藍方兩勝）→ 不管
    const rec = ['789 1234560+', 'ooo', '5789 1234+', 'oooo'];
    expect(loneRedCard98(T({ overFail98c: 1 }), obsAt(ROLES, rec, { kind: 'card', seat: '4', team: '4789 1235+' }), fail)).toBe(fail);
  });
});

describe('engineCopyGuard98：藍方隊長不再派這一局前面派過的同一隊', () => {
  // 第 2 局：2家 派 2789、3家 再派 2789、4家 派 4789，輪到 5家（派西）
  const rec = ['789 1234560+', 'ooo', '2789', '2789', '4789'];
  it('關著 → 同一個物件；開著 → 換成這一局沒派過的隊', () => {
    const o = obsAt(ROLES, rec, { kind: 'team', seat: '5' });
    const act = { type: 'team_select' as const, teamIds: team('2789') };
    expect(engineCopyGuardTeam98(T({}), o, act, ALLOW)).toBe(act);
    const on = engineCopyGuardTeam98(T({ engineCopyGuard98: 0.5 }), o, act, ALLOW);
    expect(on).not.toBe(act);
    const t = on.type === 'team_select' ? [...on.teamIds].sort().join(',') : '';
    expect(t).not.toBe([...team('2789')].sort().join(','));
    expect(t).not.toBe([...team('4789')].sort().join(','));
    expect(on.type === 'team_select' && on.teamIds.length).toBe(4);
  });
  it('不是照派 → 同一個物件；保留比例 1 → 同一個物件', () => {
    const o = obsAt(ROLES, rec, { kind: 'team', seat: '5' });
    const fresh = { type: 'team_select' as const, teamIds: team('5789') };
    expect(engineCopyGuardTeam98(T({ engineCopyGuard98: 0.5 }), o, fresh, ALLOW)).toBe(fresh);
    const act = { type: 'team_select' as const, teamIds: team('2789') };
    expect(engineCopyGuardTeam98(T({ engineCopyGuard98: 0.5, engineCopyKeep98: 1 }), o, act, ALLOW)).toBe(act);
  });
  it('派西第 1 局換隊也不放拇指（INV-R1NT）', () => {
    // 刺 1、娜 2、德 4、奧 5、派西 3、梅林 6：拇指 = 2、6；第 1 局 1家、2家 都派 178，輪到 3家
    const o = obsAt('124536', ['178', '178'], { kind: 'team', seat: '3' });
    const act = { type: 'team_select' as const, teamIds: team('178') };
    for (const d of [0.01, 0.5, 0.9]) {
      const on = engineCopyGuardTeam98(T({ engineCopyGuard98: d }), o, act, ALLOW);
      const ids = on.type === 'team_select' ? on.teamIds : [];
      expect(ids).not.toContain('P2');
      expect(ids).not.toContain('P6');
    }
  });
});
