/**
 * 第 3 輪 PSRO（policy-space response oracles；Lanctot et al. 2017）用的小工具：受限元賽局（紅方族群 × 藍方族群的紅方勝率矩陣）的
 * 零和 Nash 混合，和把混合比例換成對打用的格子（第 g 局用第 g % L 格的打法）。純函數、不抽亂數。
 */

/**
 * 零和矩陣賽局（列 = 紅方要最大化 M、欄 = 藍方要最小化）的近似 Nash：regret matching+ 加平均，iters 次。
 * 回傳列混合 x、欄混合 y、值 v = xᵀMy。矩陣裡的 NaN（還沒量到）當成 0.5。
 */
export function solveZeroSum(M: readonly (readonly number[])[], iters = 20000): { x: number[]; y: number[]; value: number } {
  const R = M.length; const C = R ? M[0].length : 0;
  if (R === 0 || C === 0) return { x: [], y: [], value: NaN };
  const A = M.map((r) => r.map((v) => (Number.isFinite(v) ? v : 0.5)));
  const qx = new Array(R).fill(0); const qy = new Array(C).fill(0);
  const sx = new Array(R).fill(0); const sy = new Array(C).fill(0);
  const norm = (q: number[]): number[] => { const s = q.reduce((a, b) => a + b, 0); return s > 0 ? q.map((v) => v / s) : q.map(() => 1 / q.length); };
  for (let t = 1; t <= iters; t++) {
    const x = norm(qx); const y = norm(qy);
    const rowVal = A.map((r) => r.reduce((a, v, j) => a + v * y[j], 0));
    const colVal = Array.from({ length: C }, (_, j) => A.reduce((a, r, i) => a + r[j] * x[i], 0));
    const vx = rowVal.reduce((a, v, i) => a + v * x[i], 0);
    const vy = colVal.reduce((a, v, j) => a + v * y[j], 0);
    for (let i = 0; i < R; i++) qx[i] = Math.max(0, qx[i] + rowVal[i] - vx);
    for (let j = 0; j < C; j++) qy[j] = Math.max(0, qy[j] + vy - colVal[j]);
    // 線性加權平均（RM+ 的標準做法）
    for (let i = 0; i < R; i++) sx[i] += t * x[i];
    for (let j = 0; j < C; j++) sy[j] += t * y[j];
  }
  const x = norm(sx); const y = norm(sy);
  const value = A.reduce((a, r, i) => a + x[i] * r.reduce((b, v, j) => b + v * y[j], 0), 0);
  return { x, y, value };
}

/** 去掉權重 < floor 的成員再正規化（對打的雜訊會讓 Nash 帶一堆很小的權重）。 */
export function prune(w: readonly number[], floor = 0.03): number[] {
  const k = w.map((v) => (v >= floor ? v : 0));
  const s = k.reduce((a, b) => a + b, 0);
  if (s <= 0) { const i = w.indexOf(Math.max(...w)); return w.map((_, j) => (j === i ? 1 : 0)); }
  return k.map((v) => v / s);
}

/** 混合比例 → L 格（最大餘數法）：回傳每一格的成員索引。 */
export function slotsOf(w: readonly number[], L = 20): number[] {
  const raw = w.map((v) => v * L);
  const base = raw.map(Math.floor);
  let left = L - base.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) { if (left <= 0) break; base[i]++; left--; }
  // 平滑加權輪替（交錯排，讓每個成員分散在種子上）
  const cur = base.map(() => 0);
  const out: number[] = [];
  for (let k = 0; k < L; k++) {
    let best = -1;
    for (let i = 0; i < base.length; i++) { cur[i] += base[i]; if (base[i] > 0 && (best < 0 || cur[i] > cur[best])) best = i; }
    cur[best] -= L;
    out.push(best);
  }
  return out;
}
