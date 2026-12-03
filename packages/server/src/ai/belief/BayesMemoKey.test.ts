import { describe, expect, it, vi } from 'vitest';
import type { BayesOptions } from './BayesBelief';

/**
 * 同一個機率格子不能因為前面先用別的選項算過而變成另一個數（站長 12/03 派的「BayesBelief 結果受先前呼叫影響」）。
 * 舊的快取鍵 `m * 100 + parts`：botTables 0.13 + strongParts 2 和 strongTables（parts 15）都是 15 → 共用同一份快取。
 */
/**
 * 目前 likelihoods_bot_next.json 和 likelihoods_bot.json 一模一樣（重新擬合後沒換新候選），next／missionNext 讀哪張表都同一個數，
 * 快取互撞也看不出來。測試裡把 next 表換成數字不同的版本（計數 ×2＋7，比例會變），互撞才會現形。
 */
async function nextTableDiffers(): Promise<Record<string, unknown>> {
  const real = (await vi.importActual<{ default: Record<string, unknown> }>('./likelihoods_bot_next.json')).default;
  const bump = (v: unknown): unknown => (typeof v === 'number' ? v * 2 + 7 : Array.isArray(v) ? v.map(bump) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, bump(x)])) : v);
  return { ...real, vote: bump(real.vote), mission: bump(real.mission) };
}

async function fresh() {
  vi.resetModules();
  const next = await nextTableDiffers();
  vi.doMock('./likelihoods_bot_next.json', () => ({ default: next }));
  return import('./BayesBelief');
}

const A: BayesOptions = { strongTables: true, strongParts: 15 };
const B: BayesOptions = { botTables: 0.13, strongTables: true, strongParts: 2 };
const C: BayesOptions = { botTables: 0.3, botTablesNext: true };
const D: BayesOptions = { botTables: 0.3 };
const E: BayesOptions = { botTables: 0.3, botMissionNext: true };
const F: BayesOptions = { botTables: 0.13, strongTables: true, strongParts: 6 };
/** strong 表只管投票（parts 2 = 提議），任務格子照 bot 表混：舊的 strong 快取不看 missionNext。 */
const G: BayesOptions = { botTables: 0.3, strongTables: true, strongParts: 2 };
const H: BayesOptions = { botTables: 0.3, strongTables: true, strongParts: 2, botMissionNext: true };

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

  // 任務結果的格子（memo.mission）：舊鍵 m*100+parts 不看 next/missionNext，D（current）和 E（mission next）共用一份
  it.each([
    ['任務格子 current → mission next', D, E],
    ['任務格子 mission next → current', E, D],
    ['任務格子 strong 15 → botTables 0.13 + strongParts 2', A, B],
    ['任務格子 strong 表 current → mission next', G, H],
    ['任務格子 strong 表 mission next → current', H, G],
  ])('%s：後算的和單獨算一樣', async (_name, first, second) => {
    const cells: Array<[number, number, number]> = [];
    for (let round = 1; round <= 5; round++) for (let reds = 1; reds <= 2; reds++) for (let fails = 0; fails <= reds; fails++) cells.push([round, reds, fails]);
    const alone = await fresh();
    const want = cells.map(([r, k, f]) => alone.bayesMissionCell(second, r, k, f));
    const mod = await fresh();
    for (const [r, k, f] of cells) mod.bayesMissionCell(first, r, k, f);
    expect(cells.map(([r, k, f]) => mod.bayesMissionCell(second, r, k, f))).toEqual(want);
  });

  it('next 表真的不同：mission next 的任務格子、table next 的投票格子都和 current 不一樣（不然上面測不出互撞）', async () => {
    const mod = await fresh();
    const cells: Array<[number, number, number]> = [];
    for (let round = 1; round <= 5; round++) for (let reds = 1; reds <= 2; reds++) for (let fails = 0; fails <= reds; fails++) cells.push([round, reds, fails]);
    const d = cells.map(([r, k, f]) => mod.bayesMissionCell(D, r, k, f));
    const e = cells.map(([r, k, f]) => mod.bayesMissionCell(E, r, k, f));
    expect(d).not.toEqual(e);
    expect(mod.bayesVoteCell(C, 'good', true, true, 3)).not.toBe(mod.bayesVoteCell(D, 'good', true, true, 3));
  });
});
