/**
 * `loneRedR1Card99`（LoneRedR1Card99.ts）：第 1 局落單的紅，AI騎士 殘差層的任務牌不取最大值。
 * 只有座位（0 = 10家）；局面是匿名的骨架。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { loneRedR1Card99 } from './LoneRedR1Card99';
import { PROFILE_OVERRIDES } from './humanProfile';
import type { PlayerObservation } from './types';

function obsAt(roles: string, record: string[], ask: ScenarioAsk): PlayerObservation {
  return observationOf(buildScenario({ id: 'lr99', cls: 'x', title: 'x', source: 'x', roles, record, ask, expect: [] } as ScenarioFixture));
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
// 刺客 1、莫甘娜 2、德 3、奧伯倫 4、派西 5、梅林 6；其他忠臣
const ROLES = '123456';
const card = (record: string[], seat: string, team: string): PlayerObservation => obsAt(ROLES, record, { kind: 'card', seat, team });
const R1_SOLO = '178 2345690+'; // 第 1 局：刺客 1 ＋兩個忠臣

describe('loneRedR1Card99：開關', () => {
  it('預設關（基準線、舊表、三種真人桌都是 0）；旗標 0／1／2', () => {
    expect(DEFAULT_AGENT_TUNING.loneRedR1Card99).toBe(0);
    expect(LEGACY_AGENT_TUNING.loneRedR1Card99).toBe(0);
    for (const type of ['weakHuman', 'avgHuman', 'strongHuman'] as const) expect(PROFILE_OVERRIDES[type]).not.toHaveProperty('loneRedR1Card99');
    expect(parseTuningFlag('loneRedR1Card99')).toEqual({ loneRedR1Card99: 1 });
    expect(parseTuningFlag('loneRedR1Card99=2')).toEqual({ loneRedR1Card99: 2 });
    expect(() => parseTuningFlag('loneRedR1Card99=3')).toThrow();
    expect(describeAgentTuning(T({ loneRedR1Card99: 1 }))).toContain('loneRedR1Card99=1');
    expect(describeAgentTuning(DEFAULT_AGENT_TUNING)).not.toContain('loneRedR1Card99');
  });

  it('關著 → null（呼叫端照原本取最大值）', () => {
    expect(loneRedR1Card99(T({}), card([], '1', R1_SOLO), 0.2, 'fail')).toBeNull();
  });
});

describe('loneRedR1Card99：適用範圍', () => {
  const draw = T({ loneRedR1Card99: 1 });
  const engine = T({ loneRedR1Card99: 2 });

  it('模式 1：照 p 抽；p = 0／1 是確定的，同一個局面每次一樣', () => {
    const o = card([], '1', R1_SOLO);
    expect(loneRedR1Card99(draw, o, 0, 'fail')).toBe('success');
    expect(loneRedR1Card99(draw, o, 1, 'success')).toBe('fail');
    const a = loneRedR1Card99(draw, o, 0.7, 'fail');
    expect(loneRedR1Card99(draw, o, 0.7, 'fail')).toBe(a);
  });

  it('模式 1：每個座位自己的雜湊，不是共用的一個數（不同座位在同一個 p 下會抽到不同的牌）', () => {
    // 同一個 p：只要有一個座位抽到和別人不一樣，就證明雜湊有含自己的座位
    const cards = new Set(['1', '2', '3', '4'].map((s) => loneRedR1Card99(draw, card([], s, `${s}78 ${'1234569'.replace(s, '')}0+`), 0.5, 'fail')));
    expect(cards.size).toBe(2);
  });

  it('模式 2：照引擎那一張', () => {
    const o = card([], '1', R1_SOLO);
    expect(loneRedR1Card99(engine, o, 0.9, 'success')).toBe('success');
    expect(loneRedR1Card99(engine, o, 0.1, 'fail')).toBe('fail');
  });

  it('奧伯倫（看不到隊友）也算落單', () => {
    expect(loneRedR1Card99(engine, card([], '4', '147 235680+'), 0.9, 'success')).toBe('success');
  });

  it('不適用：隊上有自己認得的紅、第 2 局起、不在隊上、藍方', () => {
    expect(loneRedR1Card99(engine, card([], '1', '127 345680+'), 0.9, 'success')).toBeNull();
    expect(loneRedR1Card99(engine, card([R1_SOLO, 'ooo'], '1', '1789 234560+'), 0.9, 'success')).toBeNull();
    expect(loneRedR1Card99(engine, card([], '5', '578 1234690+'), 0.9, 'success')).toBeNull();
  });
});
