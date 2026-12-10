/**
 * V8 heap 壓力讀數（自我對戰的記憶體保護用）。
 *
 * 為什麼不能只看 RSS：512MB 的容器裡 V8 自己的 heap 上限比 RSS 保護（預設 380MB）低，
 * heap 滿了會直接 `JavaScript heap out of memory`，那時 RSS 還沒到 380，RSS 保護不會動。
 * 所以另外看 used_heap_size 占 heap_size_limit 的比例。
 */

import { getHeapStatistics } from 'v8';

export interface HeapStats {
  usedBytes: number;
  limitBytes: number;
}

export const DEFAULT_MAX_HEAP_PCT = 70;
const MIN_HEAP_PCT = 30;
const MAX_HEAP_PCT = 95;

export function readHeapStats(): HeapStats {
  const s = getHeapStatistics();
  return { usedBytes: s.used_heap_size, limitBytes: s.heap_size_limit };
}

/** 百分比門檻（30–95 的整數；讀不懂或超出範圍就用預設 70）。 */
export function parseHeapPct(raw: string | undefined, fallback: number = DEFAULT_MAX_HEAP_PCT): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  // 範圍外（例如寫成 0.7、95.9）一律用預設：夾到 30 會讓自我對戰幾乎一直停著。先看範圍再取整數。
  return n >= MIN_HEAP_PCT && n <= MAX_HEAP_PCT ? Math.floor(n) : fallback;
}

/** 程式裡直接給的門檻（不是環境變數）：不是 0–100 之間的數字（0 以下會永遠擋、NaN 會永遠不擋）就用 fallback。 */
export function sanitizeHeapPct(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 100 ? value : fallback;
}

/** heap 用量占上限的百分比（讀不到上限 → 0，等於不擋）。 */
export function heapUsedPct(stats: HeapStats): number {
  if (!(stats.limitBytes > 0) || !(stats.usedBytes >= 0)) return 0;
  return (stats.usedBytes / stats.limitBytes) * 100;
}

/** heap 用量是否已到門檻。 */
export function isHeapOverLimit(stats: HeapStats, maxPct: number): boolean {
  return heapUsedPct(stats) >= maxPct;
}
