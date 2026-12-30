/**
 * 真人三層腳本（`humanTiers.ts`）的亂數與重抽區間測試：
 * 確認換成 mulberry32 後不再於短期內重複、分佈均勻且獨立，並驗證 bootstrap 95% 區間可重現、寬度合理。
 */
import { describe, expect, it } from 'vitest';
import { bootstrapCells, cellStat, mulberry32, percentileCi, sumWeighted, type Acc } from './humanTiers';

const mkAcc = (partial: Partial<Acc>): Acc => ({
  n: partial.n ?? [0, 0, 0],
  y: partial.y ?? [0, 0, 0],
  n1: partial.n1 ?? 0,
  w1: partial.w1 ?? 0,
  n0: partial.n0 ?? 0,
  w0: partial.w0 ?? 0,
});

describe('mulberry32', () => {
  it('同一種子完全可重現，不同種子會分歧', () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    const c = mulberry32(12346);
    const seqA = Array.from({ length: 1000 }, () => a());
    const seqB = Array.from({ length: 1000 }, () => b());
    const seqC = Array.from({ length: 1000 }, () => c());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
  });

  it('連續 40 萬次抽樣皆落在 [0, 1)、無短期重複、分佈均勻且相鄰無明顯相關', () => {
    const N = 400_000; // 大於 humanTiers.ts 預設 300 × 1,151 = 345,300 次抽樣
    const rnd = mulberry32(12345);
    const bins = new Array<number>(10).fill(0);
    const seenPairs = new Set<bigint>();
    let prevU = 0;
    let prevX = 0;
    let sum = 0;
    let sumSq = 0;
    let sumProd = 0;
    let xAt5938 = 0;
    let xAt16404 = 0;

    let outOfRange = 0;

    for (let i = 0; i < N; i++) {
      const x = rnd();
      if (x < 0 || x >= 1 || !Number.isFinite(x)) outOfRange++;

      if (i === 5938) xAt5938 = x;
      if (i === 5938 + 10466) xAt16404 = x; // 舊 LCG 在第 5,938 次後每 10,466 次重複

      const u = Math.floor(x * 4294967296);
      if (i > 0) {
        const pair = (BigInt(prevU) << 32n) | BigInt(u);
        seenPairs.add(pair);
        sumProd += prevX * x;
      }
      prevU = u;
      prevX = x;

      bins[Math.min(9, Math.floor(x * 10))]++;
      sum += x;
      sumSq += x * x;
    }

    expect(outOfRange).toBe(0);
    expect(xAt16404).not.toBe(xAt5938);
    expect(seenPairs.size).toBe(N - 1);

    // 10 等分直方圖：期望值 40,000，允許 ±2%
    for (const count of bins) {
      expect(count).toBeGreaterThanOrEqual(39_200);
      expect(count).toBeLessThanOrEqual(40_800);
    }

    const mean = sum / N;
    const variance = sumSq / N - mean * mean;
    const cov1 = sumProd / (N - 1) - mean * mean;
    const lag1Corr = cov1 / variance;

    expect(Math.abs(mean - 0.5)).toBeLessThan(0.005);
    expect(Math.abs(variance - 1 / 12)).toBeLessThan(0.003);
    expect(Math.abs(lag1Corr)).toBeLessThan(0.01);
  });
});

describe('percentileCi', () => {
  it('空陣列與全非有限值回傳 [NaN, NaN]', () => {
    const empty = percentileCi([]);
    expect(Number.isNaN(empty[0])).toBe(true);
    expect(Number.isNaN(empty[1])).toBe(true);

    const bad = percentileCi([NaN, Infinity, -Infinity]);
    expect(Number.isNaN(bad[0])).toBe(true);
    expect(Number.isNaN(bad[1])).toBe(true);
  });

  it('先過濾非有限值且不更動輸入陣列', () => {
    const raw = [50, NaN, 10, Infinity, 90, -Infinity, 30];
    const snapshot = [...raw];
    expect(percentileCi(raw)).toEqual([10, 90]);
    expect(raw).toEqual(snapshot);
  });

  it('常數陣列收斂到同一點；0..99 亂序取出 [2, 97]', () => {
    expect(percentileCi([0.25, 0.25, 0.25, 0.25])).toEqual([0.25, 0.25]);
    const shuffled = Array.from({ length: 100 }, (_, i) => (i * 37) % 100);
    // floor(0.025 * 99) = floor(2.475) = 2；ceil(0.975 * 99) = ceil(96.525) = 97
    expect(percentileCi(shuffled)).toEqual([2, 97]);
  });
});

describe('bootstrapCells', () => {
  it('空局數或零回合回傳空陣列', () => {
    expect(bootstrapCells([], 2, 100)).toEqual([[], []]);
    const one = [new Map<number, Acc>([[0, mkAcc({ n: [1, 1, 0], y: [1, 0, 0], n1: 1, w1: 1, n0: 1, w0: 0 })]])];
    expect(bootstrapCells(one, 1, 0)).toEqual([[]]);
  });

  it('相同資料與種子重抽結果完全一致；所有局相同時區間塌縮為點估計', () => {
    const perGame = Array.from({ length: 50 }, () => new Map<number, Acc>([
      [0, mkAcc({ n: [1, 1, 0], y: [1, 0, 0], n1: 1, w1: 1, n0: 1, w0: 0 })],
    ]));
    const first = bootstrapCells(perGame, 1, 150, 12345);
    const second = bootstrapCells(perGame, 1, 150, 12345);
    expect(first).toEqual(second);

    const point = cellStat(sumWeighted(perGame, 1, () => 1)[0]).vT;
    expect(percentileCi(first[0].map((s) => s.vT))).toEqual([point, point]);
  });

  it('明顯正向訊號：95% 區間整個在 0 以上並包住點估計', () => {
    const G = 200;
    const perGame = Array.from({ length: G }, (_, gi) => {
      const tAct = gi % 5 !== 0; // T 做這個動作的比例 80%
      const mAct = gi % 5 === 0; // M 做這個動作的比例 20%
      const tWin = tAct ? gi % 4 !== 0 : gi % 4 === 0; // 做動作勝率約 75%，不做約 25%
      const mWin = mAct ? gi % 4 !== 0 : gi % 4 === 0;
      const a = mkAcc({
        n: [1, 1, 0],
        y: [tAct ? 1 : 0, mAct ? 1 : 0, 0],
        n1: (tAct ? 1 : 0) + (mAct ? 1 : 0),
        w1: (tAct && tWin ? 1 : 0) + (mAct && mWin ? 1 : 0),
        n0: (tAct ? 0 : 1) + (mAct ? 0 : 1),
        w0: (!tAct && tWin ? 1 : 0) + (!mAct && mWin ? 1 : 0),
      });
      return new Map<number, Acc>([[0, a]]);
    });
    const base = cellStat(sumWeighted(perGame, 1, () => 1)[0]);
    const boots = bootstrapCells(perGame, 1, 300, 12345);
    const [lo, hi] = percentileCi(boots[0].map((s) => s.vT));
    expect(base.vT).toBeGreaterThan(0);
    expect(lo).toBeGreaterThan(0);
    expect(lo).toBeLessThanOrEqual(base.vT);
    expect(base.vT).toBeLessThanOrEqual(hi);
  });

  it('零訊號（正負完全抵銷）：點估計為 0 且 95% 區間跨過 0', () => {
    const G = 200;
    const perGame = Array.from({ length: G }, (_, gi) => {
      const tAct = gi % 2 === 0;
      const a = mkAcc({
        n: [1, 1, 0],
        y: [tAct ? 1 : 0, tAct ? 0 : 1, 0],
        n1: 1,
        w1: 1,
        n0: 1,
        w0: 0,
      });
      return new Map<number, Acc>([[0, a]]);
    });
    const base = cellStat(sumWeighted(perGame, 1, () => 1)[0]);
    const boots = bootstrapCells(perGame, 1, 300, 12345);
    const [lo, hi] = percentileCi(boots[0].map((s) => s.vT));
    expect(base.vT).toBe(0);
    expect(lo).toBeLessThan(0);
    expect(hi).toBeGreaterThan(0);
  });

  it('區間寬度貼近理論二項分布標準誤（不因亂數循環而過度窄化）', () => {
    // 400 局：T 在 240 局做動作（pT = 0.6）、M 都不做（pM = 0）；dW 固定為 1，故 vT = pT。
    // 理論 SE(pT) = sqrt(0.6 * 0.4 / 400) ≈ 0.024495，95% 區間寬度 ≈ 0.0960。
    const G = 400;
    const perGame = Array.from({ length: G }, (_, gi) => {
      const tAct = gi % 5 < 3;
      const a = mkAcc({
        n: [1, 1, 0],
        y: [tAct ? 1 : 0, 0, 0],
        n1: tAct ? 1 : 0,
        w1: tAct ? 1 : 0,
        n0: tAct ? 1 : 2,
        w0: 0,
      });
      return new Map<number, Acc>([[0, a]]);
    });
    const boots = bootstrapCells(perGame, 1, 600, 12345);
    const [lo, hi] = percentileCi(boots[0].map((s) => s.vT));
    expect(lo).toBeLessThan(0.6);
    expect(hi).toBeGreaterThan(0.6);
    expect(hi - lo).toBeGreaterThanOrEqual(0.075);
    expect(hi - lo).toBeLessThanOrEqual(0.12);
  });
});
