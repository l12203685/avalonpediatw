/**
 * V8 heap 壓力讀數（services/heapPressure.ts）：門檻怎麼讀、百分比怎麼算。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  collectGarbageIfExposed,
  DEFAULT_MAX_HEAP_PCT,
  FORCED_GC_COOLDOWN_MS,
  getForcedGcStats,
  HEAP_GC_AFTER_CHECKS,
  heapUsedPct,
  isGcExposed,
  isHeapOverLimit,
  parseHeapPct,
  readHeapStats,
  requestForcedGc,
  resetForcedGcForTests,
  sanitizeHeapPct,
} from '../services/heapPressure';

describe('parseHeapPct', () => {
  it('沒設、空的、讀不懂 → 預設 70', () => {
    expect(DEFAULT_MAX_HEAP_PCT).toBe(70);
    for (const raw of [undefined, '', '   ', 'abc', '70%', 'Infinity', '-Infinity', 'NaN']) {
      expect(parseHeapPct(raw)).toBe(70);
    }
  });

  it('30–95 之間照用（小數去尾）；範圍外一律預設，先看範圍再取整數', () => {
    expect(parseHeapPct('30')).toBe(30);
    expect(parseHeapPct('55')).toBe(55);
    expect(parseHeapPct(' 60 ')).toBe(60);
    expect(parseHeapPct('60.7')).toBe(60);
    expect(parseHeapPct('95')).toBe(95);
    // 範圍外
    expect(parseHeapPct('29')).toBe(70);
    expect(parseHeapPct('29.9')).toBe(70);
    expect(parseHeapPct('95.9')).toBe(70);
    expect(parseHeapPct('96')).toBe(70);
    expect(parseHeapPct('0.7')).toBe(70);
    expect(parseHeapPct('0')).toBe(70);
    expect(parseHeapPct('-50')).toBe(70);
  });

  it('可以另外給 fallback', () => {
    expect(parseHeapPct(undefined, 55)).toBe(55);
    expect(parseHeapPct('', 55)).toBe(55);
    expect(parseHeapPct('0.6', 55)).toBe(55);
    expect(parseHeapPct('95.9', 55)).toBe(55);
    expect(parseHeapPct('80', 55)).toBe(80);
  });
});

describe('sanitizeHeapPct（程式裡直接給的門檻）', () => {
  it('0–100 之間的數字照用，其他用 fallback', () => {
    expect(sanitizeHeapPct(70, 55)).toBe(70);
    expect(sanitizeHeapPct(100, 55)).toBe(100);
    expect(sanitizeHeapPct(12.5, 55)).toBe(12.5);
    for (const bad of [undefined, 0, -1, 100.1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(sanitizeHeapPct(bad, 55)).toBe(55);
    }
  });
});

describe('heapUsedPct / isHeapOverLimit', () => {
  it('用量 ÷ 上限；到門檻就算（>=）', () => {
    expect(heapUsedPct({ usedBytes: 50, limitBytes: 200 })).toBe(25);
    expect(isHeapOverLimit({ usedBytes: 70, limitBytes: 100 }, 70)).toBe(true);
    expect(isHeapOverLimit({ usedBytes: 69, limitBytes: 100 }, 70)).toBe(false);
  });

  it('讀不到上限或用量怪怪的 → 0，不擋', () => {
    for (const stats of [
      { usedBytes: 500, limitBytes: 0 },
      { usedBytes: 500, limitBytes: -1 },
      { usedBytes: 500, limitBytes: Number.NaN },
      { usedBytes: -5, limitBytes: 100 },
      { usedBytes: Number.NaN, limitBytes: 100 },
      { usedBytes: Number.POSITIVE_INFINITY, limitBytes: Number.POSITIVE_INFINITY },
      { usedBytes: Number.POSITIVE_INFINITY, limitBytes: 100 },
      { usedBytes: 50, limitBytes: Number.POSITIVE_INFINITY },
    ]) {
      expect(heapUsedPct(stats)).toBe(0);
      expect(isHeapOverLimit(stats, 70)).toBe(false);
    }
  });

  it('readHeapStats 讀得到真的數字', () => {
    const s = readHeapStats();
    expect(s.usedBytes).toBeGreaterThan(0);
    expect(s.limitBytes).toBeGreaterThan(s.usedBytes);
  });
});

describe('collectGarbageIfExposed（有 global.gc 才叫）', () => {
  const g = globalThis as { gc?: unknown };

  it('沒有 global.gc → 什麼都不做、回 false；有 → 叫一次、回 true；它丟例外 → false', () => {
    const saved = g.gc;
    try {
      expect(HEAP_GC_AFTER_CHECKS).toBeGreaterThanOrEqual(1);

      delete g.gc;
      expect(isGcExposed()).toBe(false);
      expect(collectGarbageIfExposed()).toBe(false);

      g.gc = 'not a function';
      expect(isGcExposed()).toBe(false);
      expect(collectGarbageIfExposed()).toBe(false);

      let calls = 0;
      g.gc = () => { calls += 1; };
      expect(isGcExposed()).toBe(true);
      expect(collectGarbageIfExposed()).toBe(true);
      expect(calls).toBe(1);

      g.gc = () => { throw new Error('gc'); };
      expect(collectGarbageIfExposed()).toBe(false);
    } finally {
      if (saved === undefined) delete g.gc;
      else g.gc = saved;
    }
  });
});

describe('requestForcedGc（整個程序共用的冷卻時間、有真人在打不叫）', () => {
  beforeEach(() => {
    resetForcedGcForTests();
  });

  it('冷卻時間預設 5 分鐘；叫過之後 5 分鐘內不再叫，滿 5 分鐘才再叫（兩個呼叫的地方共用）', () => {
    expect(FORCED_GC_COOLDOWN_MS).toBe(5 * 60 * 1000);
    let t = 1_000_000;
    let a = 0;
    let b = 0;
    const callerA = (): string => requestForcedGc({ collect: () => { a += 1; return true; }, now: () => t });
    const callerB = (): string => requestForcedGc({ collect: () => { b += 1; return true; }, now: () => t });

    expect(callerA()).toBe('ran');
    // 每 30 秒看一次：另一個呼叫的地方也一樣被擋
    for (let i = 1; i <= 9; i++) {
      t += 30_000;
      expect(i % 2 === 0 ? callerA() : callerB()).toBe('cooldown');
    }
    expect([a, b]).toEqual([1, 0]);
    t += 29_999;
    expect(callerB()).toBe('cooldown');
    t += 1;
    expect(callerB()).toBe('ran');
    expect([a, b]).toEqual([1, 1]);
    expect(callerA()).toBe('cooldown');
    expect(getForcedGcStats()).toEqual({ runs: 2, skippedCooldown: 11, skippedHumans: 0 });
  });

  it('有真人在打：不叫、不算進冷卻時間；真人走了才叫', () => {
    let calls = 0;
    const collect = (): boolean => { calls += 1; return true; };
    const t = 5_000;
    expect(requestForcedGc({ humansActive: true, collect, now: () => t })).toBe('humans_active');
    expect(requestForcedGc({ humansActive: true, collect, now: () => t })).toBe('humans_active');
    expect(calls).toBe(0);
    expect(requestForcedGc({ humansActive: false, collect, now: () => t })).toBe('ran');
    expect(calls).toBe(1);
    // 冷卻時間內又有真人：算在「有真人」那一邊，一樣不叫
    expect(requestForcedGc({ humansActive: true, collect, now: () => t + 1 })).toBe('humans_active');
    expect(calls).toBe(1);
    expect(getForcedGcStats()).toEqual({ runs: 1, skippedCooldown: 0, skippedHumans: 3 });
  });

  it('叫不到（沒開 --expose-gc）不算進冷卻時間；時鐘往回跳不會一直卡著；可以另外給冷卻時間', () => {
    let t = 10_000;
    expect(requestForcedGc({ collect: () => false, now: () => t })).toBe('unavailable');
    expect(requestForcedGc({ collect: () => false, now: () => t })).toBe('unavailable');
    expect(getForcedGcStats()).toEqual({ runs: 0, skippedCooldown: 0, skippedHumans: 0 });
    expect(requestForcedGc({ collect: () => true, now: () => t })).toBe('ran');
    t -= 5_000;
    expect(requestForcedGc({ collect: () => true, now: () => t })).toBe('ran');
    t += 999;
    expect(requestForcedGc({ collect: () => true, now: () => t, cooldownMs: 1000 })).toBe('cooldown');
    t += 1;
    expect(requestForcedGc({ collect: () => true, now: () => t, cooldownMs: 1000 })).toBe('ran');
    expect(getForcedGcStats().runs).toBe(3);
  });
});
