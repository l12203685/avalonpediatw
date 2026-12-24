/**
 * `respondLead` 十條規則全開（預設關三條）時不變量也要成立：自我對戰種子 7102 會走到第 4 局梅林照派成功的隊、鐵邏輯閘門換掉一個人的局面（INV-M1）。
 * 預設那一份在 `invariants.selfplay.ci.test.ts`。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from '../AgentTuning';
import { INVARIANTS } from './catalog';
import { auditSelfPlay, emptyResult } from './sources';

describe('不變量：第 1、2 局回應上家的規則全開', () => {
  it('種子 7102 的 10 局沒有違反', async () => {
    const result = emptyResult();
    await auditSelfPlay({ tuning: { ...DEFAULT_AGENT_TUNING, respondLead: 47, respondLeadOff: 0 }, seed: 7102, games: 10, playerCount: 10, observationChecks: true }, result);
    expect(result.selfplay.get('forward.fallbacks')).toBe(0);
    for (const spec of INVARIANTS) {
      if (spec.status !== 'enforced') continue;
      expect({ id: spec.id, violations: result.selfplay.tallies.get(spec.id)?.violations ?? 0 }).toEqual({ id: spec.id, violations: 0 });
    }
    expect(result.selfplay.tallies.get('INV-M1')?.opportunities ?? 0).toBeGreaterThan(0);
  }, 300_000);
});
