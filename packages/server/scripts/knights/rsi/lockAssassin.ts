/**
 * 讀鎖的刺客（紅方的最佳反應之一；`docs/ai/rsi/RED_BLUE.md`）：從對手（藍方現在的打法）的牌譜學
 * 「梅林做這個動作的機率 ÷ 其他候選做這個動作的機率」，刺殺時把每個候選做過的動作的對數比加起來，刺最高的。
 * 只用刺客看得到的東西（`seatEvents(g, 'red')`：公開紀錄 ＋ 刺客認得的隊友；看不到奧伯倫）。
 *
 * 因為刺殺是一局最後一個動作，換掉刺客不會改變前面任何一步，所以「讀鎖的刺客能多刺中幾次」可以直接在已經打完的局上量（成對、沒有雜訊來源）：
 * 用一半的局學、另一半的局刺（兩折交叉），比較同一批三藍局裡原本的刺客刺中幾次。
 * 純函數、不抽亂數。同分取座位小的。
 */
import type { ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';
import { assassinCandidates, reachedAssassination, seatEvents } from './lockFeatures';

export interface LockTable {
  /** 分類 → [梅林做過幾次, 其他候選做過幾次]。 */
  counts: Record<string, [number, number]>;
  /** 學了幾個梅林座位局、幾個其他候選座位局（拿來把次數換成「每局做幾次」）。 */
  merlinSeats: number;
  otherSeats: number;
}

export function fitLockTable(games: readonly ReplayGame[]): LockTable {
  const counts: Record<string, [number, number]> = {};
  let merlinSeats = 0; let otherSeats = 0;
  for (const g of games) {
    const cand = new Set(assassinCandidates(g));
    for (const s of cand) { if (g.seatRoles[s - 1] === 'merlin') merlinSeats++; else otherSeats++; }
    for (const e of seatEvents(g, 'red')) {
      if (!cand.has(e.seat)) continue;
      const c = counts[e.cls] ?? (counts[e.cls] = [0, 0]);
      if (g.seatRoles[e.seat - 1] === 'merlin') c[0]++; else c[1]++;
    }
  }
  return { counts, merlinSeats, otherSeats };
}

/**
 * 一個分類的對數比：log( (梅林次數 + α) / (梅林座位局 + 2α) ) − log( (其他次數 + α) / (其他座位局 + 2α) )，
 * 樣本太少（兩邊加起來 < minN）就不算（0）。`shrink` < 1 把每一項往 0 收（避免很多弱特徵加起來太自信）。
 */
export function logRatio(t: LockTable, cls: string, alpha = 1, minN = 20, shrink = 1): number {
  const c = t.counts[cls];
  if (!c || c[0] + c[1] < minN) return 0;
  return shrink * (Math.log((c[0] + alpha) / (t.merlinSeats + 2 * alpha)) - Math.log((c[1] + alpha) / (t.otherSeats + 2 * alpha)));
}

export function lockScores(t: LockTable, g: ReplayGame, shrink = 1): Map<number, number> {
  const cand = assassinCandidates(g);
  const score = new Map<number, number>(cand.map((s) => [s, 0]));
  for (const e of seatEvents(g, 'red')) {
    if (!score.has(e.seat)) continue;
    score.set(e.seat, score.get(e.seat)! + logRatio(t, e.cls, 1, 20, shrink));
  }
  return score;
}

/** 讀鎖的刺客要刺誰（候選裡分數最高；同分取座位小的）。 */
export function lockPick(t: LockTable, g: ReplayGame, shrink = 1): number {
  let best = -1; let bestScore = -Infinity;
  for (const [s, v] of [...lockScores(t, g, shrink)].sort((a, b) => a[0] - b[0])) if (v > bestScore) { best = s; bestScore = v; }
  return best;
}

/**
 * 讀鎖的刺客「有把握才換」：分數最高的候選的後驗（softmax）≥ τ 才刺他，否則回傳 null（照原本的刺客）。τ = 0 → 一律換（同 `lockPick`）。
 */
export function lockPickIfSure(t: LockTable, g: ReplayGame, tau: number, shrink = 1): number | null {
  if (!(tau > 0)) return lockPick(t, g, shrink);
  const sc = [...lockScores(t, g, shrink)].sort((a, b) => a[0] - b[0]);
  const mx = Math.max(...sc.map(([, v]) => v));
  const z = sc.reduce((s, [, v]) => s + Math.exp(v - mx), 0);
  const top = sc.find(([, v]) => v === mx)!;
  return 1 / z >= tau ? top[0] : null;
}

/** 梅林在候選裡的後驗（softmax 分數）——「梅林被鎖住多少」的一個數字：1/候選數 = 完全藏住，1 = 完全鎖死。 */
export function merlinPosterior(t: LockTable, g: ReplayGame, shrink = 1): number {
  const sc = lockScores(t, g, shrink);
  const m = g.seatRoles.indexOf('merlin') + 1;
  const mx = Math.max(...sc.values());
  let z = 0;
  for (const v of sc.values()) z += Math.exp(v - mx);
  return Math.exp((sc.get(m) ?? -Infinity) - mx) / z;
}

export interface AssassinEval {
  /** 走到刺殺的局數。 */
  reached: number;
  /** 原本的刺客刺中幾次。 */
  actualHits: number;
  /** 讀鎖的刺客刺中幾次。 */
  lockHits: number;
  /** 梅林後驗的平均。 */
  meanPosterior: number;
  /** 每一局（走到刺殺的）：[原本刺中 0/1, 讀鎖刺中 0/1]（成對重抽樣用）。 */
  pairs: [number, number][];
}

/** 兩折交叉：`fold(g)` = 0／1，用另一折學、這一折刺。 */
export function crossFitAssassin(games: readonly ReplayGame[], fold: (g: ReplayGame, i: number) => number, shrink = 1): AssassinEval {
  const parts: ReplayGame[][] = [[], []];
  games.forEach((g, i) => parts[fold(g, i)].push(g));
  const tables = [fitLockTable(parts[1]), fitLockTable(parts[0])];
  const res: AssassinEval = { reached: 0, actualHits: 0, lockHits: 0, meanPosterior: 0, pairs: [] };
  games.forEach((g, i) => {
    if (!reachedAssassination(g)) return;
    const t = tables[fold(g, i)];
    const m = g.seatRoles.indexOf('merlin') + 1;
    const actual = g.assassinTargetSeat === m ? 1 : 0;
    const lock = lockPick(t, g, shrink) === m ? 1 : 0;
    res.reached++; res.actualHits += actual; res.lockHits += lock;
    res.meanPosterior += merlinPosterior(t, g, shrink);
    res.pairs.push([actual, lock]);
  });
  if (res.reached) res.meanPosterior /= res.reached;
  return res;
}
