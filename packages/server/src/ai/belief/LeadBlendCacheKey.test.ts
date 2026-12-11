import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from '../AgentTuning';
import { buildScenario, observationOf } from '../scenarios/scenarioSuite';
import type { ScenarioFixture } from '../scenarios/scenarioSuite';
import type { PlayerObservation } from '../types';
import { bayesOptionsOf, bayesWorlds, type BayesOptions } from './BayesBelief';

/**
 * 2026-12-11：`beliefLeadBlend` 的快取鍵以前是手寫的一串選項，漏了 proposalTemper、voteTemper、merlinMixture、強者表等——
 * 兩組選項在同一個觀察物件上先後算，後算的會拿到先算那組的結果。現在鍵 = blend ＋ 整組選項的簽名。
 * 局面：派西校正 Spot 3（第 1 局失敗之後的第 2 局 → 預設 `beliefRecursiveLeadScope` 2 的混合會跑），5 家忠臣挑隊。
 */
function spot3(): PlayerObservation {
  const built = buildScenario({
    id: 'x', cls: 'x', title: '', source: '', roles: '764983', record: ['126 0+', '249', '135 8+', '378 149+', 'oox'], ask: { kind: 'team', seat: '5' }, expect: [],
  } as unknown as ScenarioFixture);
  return { ...observationOf(built), seatTeam: 'good' } as PlayerObservation;
}

const base = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0 });
const variants: Array<[string, BayesOptions]> = [
  ['proposalTemper', { ...base, proposalTemper: (base.proposalTemper ?? 1) * 0.5 + 0.1 }],
  ['voteTemper', { ...base, voteTemper: (base.voteTemper ?? 1) * 0.5 + 0.1 }],
  ['merlinMixture', { ...base, merlinMixture: (base.merlinMixture ?? 0) > 0 ? 0 : 2 }],
  // 強者表：預設挑隊時已經讀強者表（leadStrongTables），所以兩個都關才會改後驗。
  ['strongTables', base.strongTables === true || base.leadStrongTables === true ? { ...base, strongTables: false, leadStrongTables: false } : { ...base, strongTables: true }],
  // 審查（Gemini round 1 Medium 8）：鍵的簽名是整組選項的 JSON（`level0Signature(opts)`），所以遞迴讀法本身的強度 leadRecursive、
  // 和遞迴讀法第 0 層的選項 recursiveLevel0（巢狀物件）也在鍵裡。
  ['leadRecursive', { ...base, leadRecursive: (base.leadRecursive ?? 1) * 2 }],
  ['recursiveLevel0', { ...base, recursiveLevel0: { ...(base.recursiveLevel0 ?? {}), voteTemper: ((base.recursiveLevel0 ?? {}).voteTemper ?? 1) * 0.3 } }],
];

describe('beliefLeadBlend 快取鍵（同一個觀察物件、不同選項）', () => {
  it('the scenario is inside the blend (lead recursive on, blend strictly between 0 and 1)', () => {
    expect(base.leadBlend).toBeGreaterThan(0);
    expect(base.leadBlend).toBeLessThan(1);
    expect(base.leadRecursive).toBeGreaterThan(0);
  });
  it.each(variants)('%s：先算預設再算這一組，和這一組單獨在新的觀察物件上算一樣', (_name, opts) => {
    const alone = bayesWorlds(spot3(), opts).wts;
    const shared = spot3();
    const first = bayesWorlds(shared, base).wts;
    const second = bayesWorlds(shared, opts).wts;
    expect(second).toEqual(alone);
    // 這一組真的會改後驗（不然這個測試抓不到互撞）。
    expect(second).not.toEqual(first);
  });
  it('反過來：先算這一組再算預設，預設不受影響', () => {
    const alone = bayesWorlds(spot3(), base).wts;
    const shared = spot3();
    for (const [, o] of variants) bayesWorlds(shared, o);
    expect(bayesWorlds(shared, base).wts).toEqual(alone);
  });
});
