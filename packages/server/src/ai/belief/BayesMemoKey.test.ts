import { describe, expect, it, vi } from 'vitest';
import type { BayesOptions } from './BayesBelief';

/**
 * 同一個機率格子不能因為前面先用別的選項算過而變成另一個數（站長 12/03 派的「BayesBelief 結果受先前呼叫影響」）。
 * 舊的快取鍵 `m * 100 + parts`：botTables 0.13 + strongParts 2 和 strongTables（parts 15）都是 15 → 共用同一份快取。
 */
async function fresh() {
  vi.resetModules();
  return import('./BayesBelief');
}

const A: BayesOptions = { strongTables: true, strongParts: 15 };
const B: BayesOptions = { botTables: 0.13, strongTables: true, strongParts: 2 };
const C: BayesOptions = { botTables: 0.3, botTablesNext: true };
const D: BayesOptions = { botTables: 0.3 };
const E: BayesOptions = { botTables: 0.3, botMissionNext: true };
const F: BayesOptions = { botTables: 0.13, strongTables: true, strongParts: 6 };

describe('BayesBelief 機率快取的鍵', () => {
  it.each([
    ['strong 15 → botTables 0.13 + strongParts 2', A, B],
    ['botTables 0.13 + strongParts 2 → strong 15', B, A],
    ['bot table next → current', C, D],
    ['bot table current → next', D, C],
    ['mission next → bot table next', E, C],
    ['bot table next → mission next', C, E],
    ['current → mission next', D, E],
    ['strongParts 2 → strongParts 6', B, F],
  ])('%s：後算的和單獨算一樣', async (_name, first, second) => {
    const alone = (await fresh()).bayesVoteCell(second, 'good', true, true, 3);
    const mod = await fresh();
    mod.bayesVoteCell(first, 'good', true, true, 3);
    expect(mod.bayesVoteCell(second, 'good', true, true, 3)).toBe(alone);
  });

  it('長序列 A→B→A→C→E→F→A：每一步都和單獨算一樣', async () => {
    const seq = [A, B, A, C, E, F, A, D, B];
    const alone: number[] = [];
    for (const o of seq) alone.push((await fresh()).bayesVoteCell(o, 'evil', false, true, 1));
    const mod = await fresh();
    seq.forEach((o, i) => expect(mod.bayesVoteCell(o, 'evil', false, true, 1)).toBe(alone[i]));
  });

  it('預設選項的數字和改之前一樣（沒有快取互撞時，快取只是加速）', async () => {
    const mod = await fresh();
    const first = mod.bayesVoteCell({}, 'good', true, true, 3);
    mod.bayesVoteCell(B, 'good', true, true, 3);
    mod.bayesVoteCell(C, 'good', true, true, 3);
    expect(mod.bayesVoteCell({}, 'good', true, true, 3)).toBe(first);
    expect(mod.genericGoodVoteProb(true, true, 3, true)).toBe(first);
  });
});
