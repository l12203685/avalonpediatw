/**
 * AI騎士 v3 模仿層的擬合（純函式、決定性；`scripts/knights/fidelityFit.ts` 用）。
 *
 * 目標 = −Σ log P(真人的選擇) + (λ/2)‖β − β₀‖²，β₀ = 先驗（全體模型；全體本身收縮到 0）。λ 越大越貼近全體。
 * 最佳化用 L-BFGS（只要梯度，不用 Hessian），所以全體模型可以吃下全部決策點（v2 的牛頓法要抽到 3000 點）。
 *
 *   logistic（投票、任務牌、湖中宣告）  P(y = 1) = σ(β·x)
 *   choice（湖中對象、刺殺）            P(選 j) = softmax(β·x_j)
 *   team（派隊，所有合法的隊一起排名）   分數 = Σ_隊員 β_seat·s_i ＋ β_team·e(隊)；梯度用「每個座位被選進隊的機率」算，不用把每組隊的特徵攤開。
 *
 * `active`：只讓部分欄位動（其他固定在先驗）——同一份資料重擬 v2（只用 v2 的欄）時用。
 */
import { SEAT3, TEAM_EXTRA3, prepTeam, teamScores, type TeamPrep, type TeamSpot3 } from './imitation';

export interface LRow { x: ArrayLike<number>; y: 0 | 1 }
export interface CRow { X: ReadonlyArray<ArrayLike<number>>; y: number }
export interface TRow { spot: TeamSpot3; prep: TeamPrep; y: number }

export interface FitOpts { lambda: number; prior?: ArrayLike<number>; active?: ArrayLike<boolean>; maxIter?: number; tol?: number }

type Objective = (beta: Float64Array, grad: Float64Array) => number;

function logSigmoid(z: number): number {
  return z >= 0 ? -Math.log1p(Math.exp(-z)) : z - Math.log1p(Math.exp(z));
}

/** L-BFGS（兩迴圈遞推、Armijo 回溯）。回傳最佳的 β。 */
export function lbfgs(f: Objective, x0: Float64Array, opts: { maxIter?: number; tol?: number; m?: number; active?: ArrayLike<boolean> } = {}): Float64Array {
  const d = x0.length;
  const m = opts.m ?? 10;
  const maxIter = opts.maxIter ?? 200;
  const tol = opts.tol ?? 1e-7;
  const mask = (g: Float64Array): void => { if (opts.active) for (let i = 0; i < d; i++) if (!opts.active[i]) g[i] = 0; };
  let x = Float64Array.from(x0);
  let g = new Float64Array(d);
  let fx = f(x, g);
  mask(g);
  const S: Float64Array[] = [];
  const Y: Float64Array[] = [];
  const rho: number[] = [];
  const dir = new Float64Array(d);
  const alpha = new Array<number>(m).fill(0);
  for (let it = 0; it < maxIter; it++) {
    // 方向 = −H g
    for (let i = 0; i < d; i++) dir[i] = -g[i];
    for (let k = S.length - 1; k >= 0; k--) {
      let a = 0;
      for (let i = 0; i < d; i++) a += S[k][i] * dir[i];
      a *= rho[k];
      alpha[k] = a;
      for (let i = 0; i < d; i++) dir[i] -= a * Y[k][i];
    }
    if (S.length) {
      const k = S.length - 1;
      let sy = 0; let yy = 0;
      for (let i = 0; i < d; i++) { sy += S[k][i] * Y[k][i]; yy += Y[k][i] * Y[k][i]; }
      const gamma = yy > 0 ? sy / yy : 1;
      for (let i = 0; i < d; i++) dir[i] *= gamma;
    } else {
      let gn = 0;
      for (let i = 0; i < d; i++) gn += g[i] * g[i];
      const s = 1 / Math.max(1, Math.sqrt(gn));
      for (let i = 0; i < d; i++) dir[i] *= s;
    }
    for (let k = 0; k < S.length; k++) {
      let b = 0;
      for (let i = 0; i < d; i++) b += Y[k][i] * dir[i];
      b *= rho[k];
      for (let i = 0; i < d; i++) dir[i] += S[k][i] * (alpha[k] - b);
    }
    mask(dir);
    let gd = 0;
    for (let i = 0; i < d; i++) gd += g[i] * dir[i];
    if (gd >= 0) { // 不是下降方向：重設成梯度方向
      S.length = 0; Y.length = 0; rho.length = 0;
      for (let i = 0; i < d; i++) dir[i] = -g[i];
      gd = 0;
      for (let i = 0; i < d; i++) gd += g[i] * dir[i];
      if (gd >= -1e-15) break;
    }
    let t = 1;
    const xn = new Float64Array(d);
    const gn = new Float64Array(d);
    let fn = Infinity;
    for (let ls = 0; ls < 30; ls++) {
      for (let i = 0; i < d; i++) xn[i] = x[i] + t * dir[i];
      fn = f(xn, gn);
      if (fn <= fx + 1e-4 * t * gd) break;
      t *= 0.5;
    }
    if (!(fn < fx)) break;
    mask(gn);
    const s = new Float64Array(d);
    const y = new Float64Array(d);
    let sy = 0;
    for (let i = 0; i < d; i++) { s[i] = xn[i] - x[i]; y[i] = gn[i] - g[i]; sy += s[i] * y[i]; }
    if (sy > 1e-12) {
      S.push(s); Y.push(y); rho.push(1 / sy);
      if (S.length > m) { S.shift(); Y.shift(); rho.shift(); }
    }
    const done = fx - fn < tol * Math.max(1, Math.abs(fx));
    x = xn; g = gn; fx = fn;
    if (done) break;
  }
  return x;
}

function penalize(beta: Float64Array, grad: Float64Array, prior: ArrayLike<number> | undefined, lambda: number): number {
  let s = 0;
  for (let i = 0; i < beta.length; i++) {
    const diff = beta[i] - (prior ? prior[i] : 0);
    s += diff * diff;
    grad[i] += lambda * diff;
  }
  return 0.5 * lambda * s;
}

function start(d: number, prior?: ArrayLike<number>): Float64Array {
  return prior ? Float64Array.from(prior) : new Float64Array(d);
}

export function fitLogistic3(rows: readonly LRow[], d: number, o: FitOpts): Float64Array {
  if (!rows.length) return start(d, o.prior);
  const f: Objective = (beta, grad) => {
    grad.fill(0);
    let loss = 0;
    for (const r of rows) {
      let z = 0;
      const x = r.x;
      for (let i = 0; i < d; i++) if (x[i] !== 0) z += beta[i] * x[i];
      loss -= logSigmoid(r.y === 1 ? z : -z);
      const p = z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z));
      const e = p - r.y;
      for (let i = 0; i < d; i++) if (x[i] !== 0) grad[i] += e * x[i];
    }
    return loss + penalize(beta, grad, o.prior, o.lambda);
  };
  return lbfgs(f, start(d, o.prior), { maxIter: o.maxIter, tol: o.tol, active: o.active });
}

export function fitChoice3(rows: readonly CRow[], d: number, o: FitOpts): Float64Array {
  const use = rows.filter((r) => r.y >= 0 && r.X.length > 0);
  if (!use.length) return start(d, o.prior);
  const f: Objective = (beta, grad) => {
    grad.fill(0);
    let loss = 0;
    for (const r of use) {
      const z = r.X.map((x) => { let v = 0; for (let i = 0; i < d; i++) if (x[i] !== 0) v += beta[i] * x[i]; return v; });
      let mx = -Infinity;
      for (const v of z) if (v > mx) mx = v;
      let se = 0;
      const p = z.map((v) => { const e = Math.exp(v - mx); se += e; return e; });
      loss -= z[r.y] - mx - Math.log(se);
      for (let j = 0; j < p.length; j++) {
        const pj = p[j] / se - (j === r.y ? 1 : 0);
        if (pj === 0) continue;
        const x = r.X[j];
        for (let i = 0; i < d; i++) if (x[i] !== 0) grad[i] += pj * x[i];
      }
    }
    return loss + penalize(beta, grad, o.prior, o.lambda);
  };
  return lbfgs(f, start(d, o.prior), { maxIter: o.maxIter, tol: o.tol, active: o.active });
}

/** 派隊（listwise）。d = TEAM3 的長度。 */
export function fitTeam3(rows: readonly TRow[], o: FitOpts): Float64Array {
  const F = SEAT3.length;
  const E3 = TEAM_EXTRA3.length;
  const d = F + E3;
  const use = rows.filter((r) => r.y >= 0);
  if (!use.length) return start(d, o.prior);
  const f: Objective = (beta, grad) => {
    grad.fill(0);
    let loss = 0;
    for (const r of use) {
      const z = teamScores(r.spot, r.prep, beta);
      let mx = -Infinity;
      for (let c = 0; c < z.length; c++) if (z[c] > mx) mx = z[c];
      let se = 0;
      for (let c = 0; c < z.length; c++) { z[c] = Math.exp(z[c] - mx); se += z[c]; }
      const yz = Math.log(z[r.y] / se);
      loss -= yz;
      const P = new Float64Array(r.spot.n);
      for (let c = 0; c < z.length; c++) {
        const p = z[c] / se;
        if (p < 1e-12) continue;
        for (const i of r.prep.combos[c]) P[i] += p;
        const off = c * E3;
        for (let e = 0; e < E3; e++) { const x = r.prep.E[off + e]; if (x !== 0) grad[F + e] += p * x; }
      }
      for (const i of r.prep.combos[r.y]) P[i] -= 1;
      const off = r.y * E3;
      for (let e = 0; e < E3; e++) grad[F + e] -= r.prep.E[off + e];
      for (let i = 0; i < r.spot.n; i++) {
        if (P[i] === 0) continue;
        const s = r.spot.S[i];
        for (let k = 0; k < F; k++) if (s[k] !== 0) grad[k] += P[i] * s[k];
      }
    }
    return loss + penalize(beta, grad, o.prior, o.lambda);
  };
  return lbfgs(f, start(d, o.prior), { maxIter: o.maxIter, tol: o.tol, active: o.active });
}

/** 一個派隊決策點的預先整理（擬合用）。 */
export function teamRow(spot: TeamSpot3, y: number): TRow {
  return { spot, prep: prepTeam(spot), y };
}

/** 平均 log-likelihood（選 λ 用）。 */
export function logLik(kind: 'logistic' | 'choice' | 'team', rows: readonly (LRow | CRow | TRow)[], beta: ArrayLike<number>): number {
  let s = 0;
  for (const row of rows) {
    if (kind === 'logistic') {
      const r = row as LRow;
      let z = 0;
      for (let i = 0; i < beta.length; i++) if (r.x[i] !== 0) z += beta[i] * r.x[i];
      s += logSigmoid(r.y === 1 ? z : -z);
    } else if (kind === 'choice') {
      const r = row as CRow;
      if (r.y < 0) continue;
      const z = r.X.map((x) => { let v = 0; for (let i = 0; i < beta.length; i++) if (x[i] !== 0) v += beta[i] * x[i]; return v; });
      const mx = Math.max(...z);
      s += z[r.y] - mx - Math.log(z.reduce((a, v) => a + Math.exp(v - mx), 0));
    } else {
      const r = row as TRow;
      if (r.y < 0) continue;
      const z = teamScores(r.spot, r.prep, beta);
      let mx = -Infinity;
      for (const v of z) if (v > mx) mx = v;
      let se = 0;
      for (const v of z) se += Math.exp(v - mx);
      s += z[r.y] - mx - Math.log(se);
    }
  }
  return s;
}
