/**
 * 有代表性的權重樣本（RWS，Representative Weighted Sample；站長 2026-12-02；docs/ai/rws.md）。
 * scripts/acdRws.py 產生 scripts/arena/acd-rws.json：配置照「0家 是誰 × 1家～3家 幾個紅 × 其中幾個梅林看得到 × 梅林坐哪一區」分層，
 * 每層的權重 = 這一層在 151,200 種配置裡的比例（數出來的，精確）；每層打幾局照 Neyman（層的大小 × 層內結果的分散程度）；
 * 層內照其他角色的座位系統抽樣。估計時再用「同一個配置、同一個 seed 的 ACD 對照結果」當輔助變數（迴歸估計），
 * 變體和母體用同一批配置、同一個 seed（共同亂數）比成對差。
 *
 * 這裡只有純函式：讀檔、核對、估計（和 acdRws.py 的 `estimate` 同一套公式）。
 */
import { configAt } from './acdStats';
import type { AcdSubset, MergedLine } from './acdStats';

export const RWS_FORMAT = 'acd-rws';
const CODE: Record<string, number> = { R: 0, K: 1, B: 2 };

export interface RwsStratum { label: string; N: number; ctrl: [number, number, number] }

export interface RwsDesign {
  k: number;
  seed: string;
  population: number;
  strata: RwsStratum[];
  positions: number[];
  stratum: number[];
  /** 每個樣本配置的 ACD 對照結果（R／K／B）。 */
  control: string;
  /** 樣本權重（= 層權重 ÷ 層內局數；加起來 = 1）。 */
  weights: number[];
}

interface RawDesign { strata: RwsStratum[]; positions: number[]; configs: number[]; stratum: number[]; control: string; weights: number[] }

/** 讀 RWS 檔的第 K 組並核對：位置 → 配置、層的大小加起來 = 151,200、權重 = 層權重 ÷ 層內局數。 */
export function parseRws(raw: unknown, k: number): RwsDesign {
  const d = raw as { format?: string; seed?: string; population?: number; designs?: Record<string, RawDesign> };
  if (!d || d.format !== RWS_FORMAT || !d.designs || !d.seed || !d.population) throw new Error('看不懂的 RWS 檔');
  const s = d.designs[String(k)];
  if (!s) throw new Error(`RWS 檔沒有 K = ${k}（有 ${Object.keys(d.designs).join('、')}）`);
  const n = s.positions.length;
  if (n !== k || s.configs.length !== k || s.stratum.length !== k || s.weights.length !== k || s.control.length !== k) throw new Error(`K = ${k} 的長度不對`);
  s.positions.forEach((pos, i) => {
    if (configAt(pos) !== s.configs[i]) throw new Error(`位置 ${pos} 的配置應該是 ${configAt(pos)}，檔案寫 ${s.configs[i]}`);
  });
  if (new Set(s.positions).size !== k) throw new Error('RWS 有重複的位置');
  const pop = d.population;
  const totalN = s.strata.reduce((a, h) => a + h.N, 0);
  if (totalN !== pop) throw new Error(`層的大小加起來 ${totalN}，應該是 ${d.population}`);
  const nh = new Array(s.strata.length).fill(0);
  for (const h of s.stratum) {
    if (!(h >= 0 && h < s.strata.length)) throw new Error(`層的編號不對：${h}`);
    nh[h]++;
  }
  if (nh.some((x) => x === 0)) throw new Error('有一層沒有抽到任何配置');
  s.weights.forEach((w, i) => {
    const h = s.stratum[i];
    const want = s.strata[h].N / pop / nh[h];
    if (Math.abs(w - want) > 1e-9) throw new Error(`第 ${i} 個樣本的權重應該是 ${want}`);
  });
  if ([...s.control].some((c) => !(c in CODE))) throw new Error('對照結果只能是 R／K／B');
  return { k, seed: d.seed, population: pop, strata: s.strata, positions: [...s.positions], stratum: [...s.stratum], control: s.control, weights: [...s.weights] };
}

export function rwsAsSubset(r: RwsDesign): AcdSubset {
  return { k: r.k, positions: r.positions, weights: r.weights };
}

export interface RwsEstimate {
  /** 打到的樣本數、層權重覆蓋（1 = 全部打完）。 */
  games: number;
  coverage: number;
  /** 分層估計（三紅、三藍死、三藍活）與標準誤。 */
  strat: [number, number, number];
  stratSe: [number, number, number];
  /** 分層＋迴歸估計（輔助變數 = 同一配置的 ACD 對照結果，層內合併的 β）與標準誤。 */
  reg: [number, number, number];
  regSe: [number, number, number];
}

const onehot = (ch: string): [number, number, number] => {
  const v: [number, number, number] = [0, 0, 0];
  v[CODE[ch]] = 1;
  return v;
};

/**
 * 一組樣本的估計。ys[i] = 第 i 個打到的樣本的目標（3 維：結局的指標，或成對差「變體 − 母體」），
 * hs[i] = 層，xs[i] = 對照結果。層權重只算有打到的層（再除以覆蓋）。迴歸：y = a_h + βᵀ(x_R, x_B)，β 在層內合併估計；
 * 估計 = Σ W_h (ȳ_h − βᵀ(x̄_h − X̄_h))，X̄_h = 這一層完整 ACD 的對照比例（精確）。
 */
export function estimateRws(design: RwsDesign, ys: readonly (readonly number[])[], hs: readonly number[], xs: readonly string[]): RwsEstimate {
  const H = design.strata.length;
  const W = design.strata.map((h) => h.N / design.population);
  const idx: number[][] = Array.from({ length: H }, () => []);
  hs.forEach((h, i) => idx[h].push(i));
  const live = idx.map((l) => l.length > 0);
  const cov = W.reduce((a, w, h) => a + (live[h] ? w : 0), 0);
  const Wn = W.map((w, h) => (live[h] && cov > 0 ? w / cov : 0));
  const X = xs.map((c) => { const v = onehot(c); return [v[0], v[2]]; });
  const mean = (l: number[], f: (i: number) => number): number => l.reduce((a, i) => a + f(i), 0) / l.length;
  // 層內平均
  const yb = idx.map((l) => (l.length ? [0, 1, 2].map((c) => mean(l, (i) => ys[i][c])) : [0, 0, 0]));
  const xb = idx.map((l) => (l.length ? [0, 1].map((c) => mean(l, (i) => X[i][c])) : [0, 0]));
  // 合併的層內 β（2×3），權重 = 層權重 ÷ 層內局數
  const Sxx = [[0, 0], [0, 0]];
  const Sxy = [[0, 0, 0], [0, 0, 0]];
  idx.forEach((l, h) => {
    if (l.length < 2) return;
    const w = Wn[h] / l.length;
    for (const i of l) {
      const dx = [X[i][0] - xb[h][0], X[i][1] - xb[h][1]];
      for (let a = 0; a < 2; a++) {
        for (let b = 0; b < 2; b++) Sxx[a][b] += w * dx[a] * dx[b];
        for (let c = 0; c < 3; c++) Sxy[a][c] += w * dx[a] * (ys[i][c] - yb[h][c]);
      }
    }
  });
  const det = Sxx[0][0] * Sxx[1][1] - Sxx[0][1] * Sxx[1][0];
  const beta = [[0, 0, 0], [0, 0, 0]];
  if (Math.abs(det) > 1e-12) {
    const inv = [[Sxx[1][1] / det, -Sxx[0][1] / det], [-Sxx[1][0] / det, Sxx[0][0] / det]];
    for (let a = 0; a < 2; a++) for (let c = 0; c < 3; c++) beta[a][c] = inv[a][0] * Sxy[0][c] + inv[a][1] * Sxy[1][c];
  }
  const Xbar = design.strata.map((h) => [h.ctrl[0], h.ctrl[2]]);
  // 層內變異：只有一個樣本的層用其他層合併的變異
  const resid = (i: number, c: number, withReg: boolean): number => ys[i][c] - (withReg ? beta[0][c] * X[i][0] + beta[1][c] * X[i][1] : 0);
  const stratVar = (withReg: boolean): number[][] => {
    const v = idx.map((l) => {
      if (l.length < 2) return null;
      return [0, 1, 2].map((c) => {
        const m = mean(l, (i) => resid(i, c, withReg));
        return l.reduce((a, i) => a + (resid(i, c, withReg) - m) ** 2, 0) / (l.length - 1);
      });
    });
    const pooled = [0, 1, 2].map((c) => {
      let num = 0; let den = 0;
      v.forEach((x, h) => { if (x) { num += x[c] * (idx[h].length - 1); den += idx[h].length - 1; } });
      return den > 0 ? num / den : 0;
    });
    return v.map((x) => x ?? pooled);
  };
  const est = (withReg: boolean): { e: [number, number, number]; se: [number, number, number] } => {
    const sv = stratVar(withReg);
    const e: [number, number, number] = [0, 0, 0];
    const se: [number, number, number] = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      let m = 0; let v = 0;
      idx.forEach((l, h) => {
        if (!l.length) return;
        const adj = withReg ? beta[0][c] * (xb[h][0] - Xbar[h][0]) + beta[1][c] * (xb[h][1] - Xbar[h][1]) : 0;
        m += Wn[h] * (yb[h][c] - adj);
        const fpc = Math.max(0, 1 - l.length / design.strata[h].N);
        v += (Wn[h] ** 2) * sv[h][c] * fpc / l.length;
      });
      e[c] = m;
      se[c] = Math.sqrt(v);
    }
    return { e, se };
  };
  const s = est(false);
  const r = est(true);
  return { games: hs.length, coverage: cov, strat: s.e, stratSe: s.se, reg: r.e, regSe: r.se };
}

/** 一條線在 RWS 上的估計（結局本身）。 */
export function rwsLine(design: RwsDesign, m: MergedLine): RwsEstimate {
  const ys: number[][] = []; const hs: number[] = []; const xs: string[] = [];
  design.positions.forEach((pos, i) => {
    const j = m.byPos.get(pos);
    if (j === undefined) return;
    ys.push(onehot(m.col.o[j])); hs.push(design.stratum[i]); xs.push(design.control[i]);
  });
  return estimateRws(design, ys, hs, xs);
}

/**
 * 成對差「變體 − 母體」：同一個配置、同一個 seed（共同亂數）。母體 = 分塊裡的 parent 線；
 * parent = null 時用 RWS 檔裡的 ACD 對照當母體（只有母體引擎和 ACD 那天相同、seed 也相同時才對）。
 */
export function rwsPaired(design: RwsDesign, m: MergedLine, parent: MergedLine | null): RwsEstimate {
  const ys: number[][] = []; const hs: number[] = []; const xs: string[] = [];
  design.positions.forEach((pos, i) => {
    const j = m.byPos.get(pos);
    if (j === undefined) return;
    let p: string;
    if (parent) {
      const q = parent.byPos.get(pos);
      if (q === undefined) return;
      p = parent.col.o[q];
    } else p = design.control[i];
    const a = onehot(m.col.o[j]); const b = onehot(p);
    ys.push([a[0] - b[0], a[1] - b[1], a[2] - b[2]]); hs.push(design.stratum[i]); xs.push(design.control[i]);
  });
  return estimateRws(design, ys, hs, xs);
}
