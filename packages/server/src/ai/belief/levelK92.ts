/**
 * 第 92 回合 `recursiveRead92`（站長 2026-12-01「遞迴優化的資訊流思考 ({1-1} => {1-2} = read({1-1}) => {1-3} = read({1-2} & {1-1}) = read(read({1-1}) & {1-1}) => ...)」）：
 * 第 1、2 局非強制提議的第 k 層讀法——公開視角、210 個紅方世界一起更新（G2 教訓：不只動某幾個世界）。
 *
 * 模型（`scripts/infoFlow92.py` 用真人局擬合；同一個檔案量了時間切分的 Brier／對數損失）：
 *   讀法 read_k(i) = 第 i 個提議之前的公開紀錄（第 1、2 局的票＝格子、第 1 局的任務牌）＋ 之前每個提議的第 k 層概似。
 *   第 k 層概似（隊長 ℓ、隊 T、世界 W）：
 *     ℓ ∈ W（紅方隊長）：exp(sr·[ℓ∈T] + a·隊上其他紅 + c·log P_乾淨(T | read_{k−1}, ℓ 藍)) / Z(W)
 *     ℓ ∉ W：5/6 × 忠臣／派西 exp(sb·[ℓ∈T] + b·log P_乾淨) / Z  ＋ 1/6 × 梅林 exp(sm·[ℓ∈T] + bm·log P_乾淨 + g·¾·隊上的紅) / Z(W)
 *   第 0 層沒有 log P_乾淨 那一項（隊長只照自己的先驗派）。
 * 給信念的是「第 d 層 − 第 0 層」的對數差（只多出遞迴讀到的部分；現行信念自己的派隊格子不變），藍方座位才用（紅方凍結）。
 * 這個檔案不 import `BayesBelief.ts`（它反過來 import 這裡），避免循環。
 */
import type { PlayerObservation } from '../types';

type LevelParams = { sb: number; b: number; sm: number; g: number; bm: number; sr: number; a: number; c: number };

/** 真人局 2,234 局全部擬合（`infoFlow92.py --part fit`）。L[0] = 第 0 層，L[1]、L[2] = 第 1、2 層。 */
export const LEVEL_K_92: {
  mis: number[][][]; // [第 1–2 局 0／第 3 局起 1][隊上紅的人數 0..5][失敗張數 0..5]
  vote: number[]; // index ((((red*2+on)*2+hasRed)*2+late)*2+approve)
  L: LevelParams[];
} = {
  mis: [
    [[0.99739, 0.00052, 0.00052, 0.00052, 0.00052, 0.00052], [0.18701, 0.81207, 0.00023, 0.00023, 0.00023, 0.00023], [0.14991, 0.55116, 0.2976, 0.00044, 0.00044, 0.00044], [0.13285, 0.54831, 0.27778, 0.03623, 0.00242, 0.00242], [0.10714, 0.10714, 0.67857, 0.03571, 0.03571, 0.03571], [0.16667, 0.16667, 0.16667, 0.16667, 0.16667, 0.16667]],
    [[0.99873, 0.00025, 0.00025, 0.00025, 0.00025, 0.00025], [0.25102, 0.74762, 0.00034, 0.00034, 0.00034, 0.00034], [0.11696, 0.34732, 0.53304, 0.00089, 0.00089, 0.00089], [0.0625, 0.16776, 0.21382, 0.54934, 0.00329, 0.00329], [0.00327, 0.02288, 0.0098, 0.04902, 0.91176, 0.00327], [0.16667, 0.16667, 0.16667, 0.16667, 0.16667, 0.16667]],
  ],
  vote: [0.94641, 0.05359, 0.66722, 0.33278, 0.96629, 0.03371, 0.89679, 0.10321, 0.02485, 0.97515, 0.14918, 0.85082, 0.03889, 0.96111, 0.29784, 0.70216, 0.96313, 0.03687, 0.73468, 0.26532, 0.9585, 0.0415, 0.80297, 0.19703, 0.5, 0.5, 0.5, 0.5, 0.01831, 0.98169, 0.14175, 0.85825],
  L: [
    { sb: 2.9525, b: 0.0, sm: 2.6344, g: -1.9588, bm: 0.0, sr: 2.9618, a: -0.1724, c: 0.0 },
    { sb: 0.1691, b: 3.1664, sm: -0.1855, g: -1.9408, bm: 3.2113, sr: 0.5569, a: 0.0356, c: 2.8043 },
    { sb: -0.3945, b: 3.8298, sm: -0.6645, g: -1.9397, bm: 3.7698, sr: 0.0701, a: 0.031, c: 3.3751 },
  ],
};

const SIZE_BY_ROUND = [3, 4, 4, 5, 5];

function combos(n: number, k: number): number[] {
  const out: number[] = [];
  const rec = (start: number, k2: number, mask: number): void => {
    if (k2 === 0) { out.push(mask); return; }
    for (let i = start; i <= n - k2; i++) rec(i + 1, k2 - 1, mask | (1 << i));
  };
  rec(0, k, 0);
  return out;
}

const popcount = (x: number): number => { let c = 0; while (x) { x &= x - 1; c++; } return c; };

let WORLDS: number[] | null = null;
const TEAMS = new Map<number, number[]>();
function worlds(): number[] {
  if (!WORLDS) WORLDS = combos(10, 4);
  return WORLDS;
}
function teams(n: number): number[] {
  let t = TEAMS.get(n);
  if (!t) { t = combos(10, n); TEAMS.set(n, t); }
  return t;
}

function lse(xs: Float64Array | number[]): number {
  let m = -Infinity;
  for (const x of xs) if (x > m) m = x;
  let s = 0;
  for (const x of xs) s += Math.exp(x - m);
  return m + Math.log(s);
}

/** log P_乾淨(T | 讀法 w, 隊長藍) for every team of size n（index = teams(n) 的順序）。 */
function logClean(w: Float64Array, ld: number, n: number): Float64Array {
  const W = worlds();
  const T = teams(n);
  const lb = 1 << ld;
  let tot = 0;
  for (let j = 0; j < W.length; j++) if ((W[j] & lb) === 0) tot += w[j];
  const out = new Float64Array(T.length);
  for (let i = 0; i < T.length; i++) {
    let s = 0;
    const t = T[i];
    for (let j = 0; j < W.length; j++) if ((W[j] & lb) === 0 && (W[j] & t) === 0) s += w[j];
    out[i] = Math.log(Math.max(tot > 0 ? s / tot : 1, 1e-9));
  }
  return out;
}

/** 第 k 層概似（每個世界的 log）。`read` = null 時是第 0 層。 */
function propLog(P: LevelParams, ld: number, team: number, n: number, read: Float64Array | null): Float64Array {
  const W = worlds();
  const T = teams(n);
  const ti = T.indexOf(team);
  const lb = 1 << ld;
  const lc = read ? logClean(read, ld, n) : new Float64Array(T.length);
  const selfv = T.map((t) => ((t & lb) !== 0 ? 1 : 0));
  const xb = new Float64Array(T.length);
  for (let i = 0; i < T.length; i++) xb[i] = P.sb * selfv[i] + P.b * lc[i];
  const pb = xb[ti] - lse(xb);
  const out = new Float64Array(W.length);
  const xm = new Float64Array(T.length);
  const xr = new Float64Array(T.length);
  for (let j = 0; j < W.length; j++) {
    const w = W[j];
    const red = (w & lb) !== 0;
    for (let i = 0; i < T.length; i++) {
      const kr = popcount(T[i] & w & ~lb);
      if (red) xr[i] = P.sr * selfv[i] + P.c * lc[i] + P.a * kr;
      else xm[i] = P.sm * selfv[i] + P.bm * lc[i] + P.g * 0.75 * kr;
    }
    if (red) out[j] = xr[ti] - lse(xr);
    else {
      const pm = xm[ti] - lse(xm);
      const a = Math.log(5 / 6) + pb;
      const b = Math.log(1 / 6) + pm;
      const m = Math.max(a, b);
      out[j] = m + Math.log(Math.exp(a - m) + Math.exp(b - m));
    }
  }
  return out;
}

const cache = new Map<string, Float64Array | null>();

/**
 * 「第 depth 層 − 第 0 層」對 210 個世界的對數差；世界用 `obs.allPlayerIds` 的位元（第 i 個座位 = 1 << i）。
 * 沒有第 1、2 局非強制提議、不是十人局、參數還沒載入時回傳 null。只看第 1、2 局的公開紀錄（同一局所有座位、所有決定共用快取）。
 */
export function levelKDelta92(obs: PlayerObservation, depth: number): Float64Array | null {
  const ids = obs.allPlayerIds;
  if (ids.length !== 10 || !(depth >= 1) || LEVEL_K_92.L.length <= depth) return null;
  const idx = new Map(ids.map((id, i) => [id, i] as const));
  const maskOf = (xs: readonly string[]): number => xs.reduce((m, id) => m | (1 << (idx.get(id) ?? 0)), 0);
  const recs = obs.voteHistory.filter((v) => v.round <= 2);
  const q1 = obs.questHistory.find((q) => q.round === 1);
  if (!recs.some((v) => v.attempt < 5 && v.team.length > 0)) return null;
  const key = `${depth}|${ids.join(',')}|${recs.map((v) => `${v.round}.${v.attempt}.${v.leader}.${[...v.team].sort().join('+')}.${ids.map((id) => (v.votes[id] === true ? 1 : v.votes[id] === false ? 0 : '-')).join('')}`).join('/')}|${q1 ? `${[...q1.team].sort().join('+')}:${q1.failCount}` : ''}`;
  if (cache.has(key)) return cache.get(key)!;
  const W = worlds();
  const NW = W.length;
  // 共用的部分：票（格子）與第 1 局的任務，照時間順序；base[i] = 第 i 個紀錄之前的總和。
  const base: Float64Array[] = [];
  let acc = new Float64Array(NW);
  let questAdded = false;
  const addQuest = (): void => {
    if (!q1 || questAdded) return;
    questAdded = true;
    const tm = maskOf(q1.team);
    const f = Math.min(q1.failCount ?? 0, 5);
    const next = new Float64Array(NW);
    for (let j = 0; j < NW; j++) next[j] = acc[j] + Math.log(Math.max(LEVEL_K_92.mis[0][popcount(W[j] & tm)][f], 1e-4));
    acc = next;
  };
  recs.forEach((v) => {
    if (v.round === 2) addQuest();
    base.push(acc);
    if (v.attempt >= 5) return;
    const tm = maskOf(v.team);
    const next = new Float64Array(NW);
    for (let j = 0; j < NW; j++) {
      const w = W[j];
      const hr = (w & tm) !== 0 ? 1 : 0;
      let s = acc[j];
      for (const id of ids) {
        const vote = v.votes[id];
        if (vote === undefined) continue;
        const b = 1 << (idx.get(id) ?? 0);
        const red = (w & b) !== 0 ? 1 : 0;
        const on = (tm & b) !== 0 ? 1 : 0;
        s += Math.log(Math.max(LEVEL_K_92.vote[(((red * 2 + on) * 2 + hr) * 2 + 0) * 2 + (vote ? 1 : 0)], 1e-4));
      }
      next[j] = s;
    }
    acc = next;
  });
  // 提議：第 0 層，再一層一層往上。
  const props = recs.map((v, i) => ({ v, i })).filter(({ v }) => v.attempt < 5 && v.team.length > 0);
  const norm = (lw: Float64Array): Float64Array => {
    let m = -Infinity;
    for (const x of lw) if (x > m) m = x;
    const out = new Float64Array(lw.length);
    let s = 0;
    for (let j = 0; j < lw.length; j++) { out[j] = Math.exp(lw[j] - m); s += out[j]; }
    for (let j = 0; j < lw.length; j++) out[j] /= s;
    return out;
  };
  const terms = (P: LevelParams, prev: Float64Array[] | null): Float64Array[] => {
    const out: Float64Array[] = [];
    props.forEach(({ v }, pi) => {
      let read: Float64Array | null = null;
      if (prev) {
        const lw = Float64Array.from(base[props[pi].i]);
        for (let q = 0; q < pi; q++) for (let j = 0; j < NW; j++) lw[j] += prev[q][j];
        read = norm(lw);
      }
      const n = v.team.length;
      if (n !== SIZE_BY_ROUND[v.round - 1]) { out.push(new Float64Array(NW)); return; }
      out.push(propLog(P, idx.get(v.leader) ?? 0, maskOf(v.team), n, read));
    });
    return out;
  };
  const t0 = terms(LEVEL_K_92.L[0], null);
  let t = t0;
  for (let k = 1; k <= depth; k++) t = terms(LEVEL_K_92.L[k], t);
  const delta = new Float64Array(NW);
  for (let q = 0; q < props.length; q++) for (let j = 0; j < NW; j++) delta[j] += t[q][j] - t0[q][j];
  if (cache.size > 4000) cache.clear();
  cache.set(key, delta);
  return delta;
}

/** 世界的位元（`obs.allPlayerIds` 的順序）→ `levelKDelta92` 的索引。 */
export function levelKWorldIndex92(): Map<number, number> {
  return new Map(worlds().map((w, j) => [w, j] as const));
}
