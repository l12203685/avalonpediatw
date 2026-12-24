/**
 * 第 74 回合（情境題庫的派西類；`Round74.ts`）：`thumbBlend74`。
 *   - 預設關（現行預設、舊表、每一種對手類型），解析；
 *   - `blendThumbSplit74`：權重 0 = 後驗、1 = 讀法、確定的一邊照舊確定；
 *   - 後驗：只動派西兩根拇指誰是紅的比例，其他角色、開關關著時逐位相同；
 *   - 機器人：關的時候和現行預設同一個答案；開的時候「第 2 局只有一根拇指被一張失敗的任務沾到」不帶拇指。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag, resolveAgentTuning } from './AgentTuning';
import { percivalRead39, percivalThumbPlan39 } from './BlueRound39Percival';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { OPPONENT_TYPES, tuningForOpponent } from './humanProfile';
import { blendThumbSplit74 } from './Round74';
import { answerScenario, buildScenario, observationOf, type ScenarioFixture } from './scenarios/scenarioSuite';

vi.setConfig({ testTimeout: 60_000 });

const fx = (patch: Partial<ScenarioFixture>): ScenarioFixture => ({ id: 'r74', cls: 'x', title: 't', source: 's', roles: '798063', record: [], ask: { kind: 'team' }, expect: [{ teamHas: '6' }], ...patch });
/** 第 2 局第 1 次：6 家派西，拇指 3（梅林）、9（莫甘娜）；第 1 局強制局 358 一張失敗（8 家莫德雷德），只有 3 家被沾到。 */
const STAINED = fx({ record: ['124', '235', '346', '457', '358', 'oox'], ask: { kind: 'team', seat: '6' } });
/** 同一局、4 家忠臣在 1-4 派隊。 */
const LOYAL = fx({ record: ['124', '235', '346'], ask: { kind: 'team', seat: '4' } });

describe('round 74 switches', () => {
  it('are off in the baseline and the legacy table; the human tables use thumbBlend74 = 0.25 (adopted this round); flags parse', () => {
    for (const t of [DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING]) {
      expect(t.thumbBlend74).toBe(0);
    }
    for (const k of OPPONENT_TYPES) {
      expect(tuningForOpponent(k, DEFAULT_AGENT_TUNING).thumbBlend74).toBe(k === 'ai' ? 0 : 0.25);
    }
    expect(parseTuningFlag('thumbBlend74')).toEqual({ thumbBlend74: 0.5 });
    expect(parseTuningFlag('thumbBlend74=1')).toEqual({ thumbBlend74: 1 });
    expect(() => parseTuningFlag('thumbBlend74=1.5')).toThrow();
    expect(bayesOptionsOf(DEFAULT_AGENT_TUNING).thumbBlend74).toBeUndefined();
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, thumbBlend74: 0.5 }).thumbBlend74).toBe(0.5);
    // The round-40 switch already is weight 1: the two are not stacked.
    expect(bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, percivalRead39: 1, thumbBlend74: 0.5 }).thumbBlend74).toBeUndefined();
  });
});

describe('blendThumbSplit74', () => {
  it('mixes on log-odds: 0 = the posterior, 1 = the read; a certain side stays certain', () => {
    expect(blendThumbSplit74(0.7, 0.3, 0)).toBe(0.7);
    expect(blendThumbSplit74(0.7, 0.3, 1)).toBeCloseTo(0.3, 12);
    expect(blendThumbSplit74(0.7, 0.3, 0.5)).toBeCloseTo(0.5, 12);
    expect(blendThumbSplit74(0.8, 0.6, 0.5)).toBeGreaterThan(0.6);
    expect(blendThumbSplit74(0.8, 0.6, 0.5)).toBeLessThan(0.8);
    expect(blendThumbSplit74(0.7, 1, 0.25)).toBe(1);
    expect(blendThumbSplit74(0.7, 0, 0.25)).toBe(0);
    expect(blendThumbSplit74(1, 0.2, 0.9)).toBe(1);
    expect(blendThumbSplit74(0.7, 0.3, 5)).toBeCloseTo(0.3, 12);
  });
});

describe('thumbBlend74 in the posterior', () => {
  const obs = observationOf(buildScenario(STAINED));
  // 這一組量的是 thumbBlend74 的恆等式（權重 1 = 讀法）；2026-12-11 派西的梅林資訊（percivalMerlinInfo，牌譜校正後預設開）在最外層再分一次姆指，
  // 恆等式就不會成立，所以這裡關掉它（只關這一個；資訊流各項校正後強度 0，本來就不動後驗）。
  // loyalFlowView 的位元 4（派西讀忠臣視角）／16（派西讀拇指世界的一致性）會改別人的紅藍，紅的總數固定，姆指的分法也跟著動——同樣用 3（只有忠臣）。
  const share = (flags: Partial<typeof DEFAULT_AGENT_TUNING>, o = obs): Map<string, number> => bayesRedShare(o, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, percivalMerlinInfo: 0, loyalFlowView: 3, ...flags }));

  it('moves only the thumb split: weight 1 is the read, weights between lie between, the two thumbs still sum to one red', () => {
    const base = share({});
    const read = percivalRead39(obs);
    if (!read) throw new Error('no read');
    const first = read.thumbs[0];
    const pRead = 1 - read.pFirst;
    const full = share({ thumbBlend74: 1 });
    const half = share({ thumbBlend74: 0.5 });
    expect(full.get(first)).toBeCloseTo(pRead, 9);
    expect(full.get(first)).toBeCloseTo(share({ percivalRead39: 1 }).get(first) as number, 9);
    const lo = Math.min(base.get(first) as number, pRead);
    const hi = Math.max(base.get(first) as number, pRead);
    expect(half.get(first)).toBeGreaterThanOrEqual(lo - 1e-9);
    expect(half.get(first)).toBeLessThanOrEqual(hi + 1e-9);
    for (const m of [base, half, full]) expect((m.get('P3') as number) + (m.get('P9') as number)).toBeCloseTo(1, 9);
    expect([...share({ thumbBlend74: 0 })]).toEqual([...base]);
  });

  it('leaves every other role alone', () => {
    const loyal = observationOf(buildScenario(LOYAL));
    expect([...share({ thumbBlend74: 1 }, loyal)]).toEqual([...share({}, loyal)]);
    const merlin = observationOf(buildScenario(fx({ record: ['124', '235'], ask: { kind: 'team', seat: '3' } })));
    expect([...share({ thumbBlend74: 1 }, merlin)]).toEqual([...share({}, merlin)]);
  });
});

describe('the agent', () => {
  it('answers the same with the switches at their current values written out (baseline: both 0; human tables: thumbBlend74 as adopted)', () => {
    for (const type of OPPONENT_TYPES) {
      const base = tuningForOpponent(type, DEFAULT_AGENT_TUNING);
      const off = { ...base, thumbBlend74: type === 'ai' ? 0 : 0.25 };
      for (const f of [STAINED, LOYAL]) {
        const b = buildScenario(f);
        expect(answerScenario(b, off, 's1')).toEqual(answerScenario(b, base, 's1'));
      }
    }
  });

});
