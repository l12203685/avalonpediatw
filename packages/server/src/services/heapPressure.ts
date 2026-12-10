/**
 * V8 heap 壓力讀數（自我對戰的記憶體保護用）。
 *
 * 為什麼不能只看 RSS：512MB 的容器裡 V8 自己的 heap 上限比 RSS 保護（預設 380MB）低，
 * heap 滿了會直接 `JavaScript heap out of memory`，那時 RSS 還沒到 380，RSS 保護不會動。
 * 所以另外看 used_heap_size 占 heap_size_limit 的比例。
 *
 * used_heap_size 含還沒回收的垃圾。實測（Node 18.16、`--max-old-space-size=259`、只剩計時器在跑）：
 *   - 垃圾是剛配置完就放掉的（V8 才做過完整回收）：74% 在 9–60 秒內自己掉到 2%（9 次都是）。
 *   - 垃圾是「先活著放了 150 秒以上、之後才放掉」的：停在 74% 整整 11 分鐘沒動（7 次都是，每 0.1 秒配置一點小東西也一樣）。
 * 第二種 V8 不會自己回收，所以連續 `HEAP_GC_AFTER_CHECKS` 次都超過門檻之後，有 `global.gc`（Node 用 `--expose-gc` 開）
 * 就叫一次完整回收再量一次；沒開就什麼都不做（不靠配置垃圾去逼它回收）。
 * 超過的是 RSS 門檻也一樣叫（那些垃圾也算在 RSS 裡）：「連續幾次超過」不分是 RSS 還是 heap 超過。
 *
 * 正式機有開：`Dockerfile.server` 的 CMD 是 `node --expose-gc …`（`render.yaml` 沒有另外設啟動指令，跑的就是那一行）。
 * 有沒有生效看 `/health` 的 `selfPlay.memory.gcExposed`：true = 叫得到完整回收；false = 沒生效，heap 卡住時不會自己恢復，
 * 那時 `selfPlay.consecutiveMemoryPauses` 會一直往上加。正式機是 Node 20（alpine），部署後要看一次 `gcExposed` 才算確認。
 * 本機開發（`pnpm dev`、測試）沒開這個旗標，行為跟以前一樣：只暫停、不叫回收。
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

/** heap 用量占上限的百分比（讀不到上限、或數字不是有限的 → 0，等於不擋）。 */
export function heapUsedPct(stats: HeapStats): number {
  if (!Number.isFinite(stats.limitBytes) || !Number.isFinite(stats.usedBytes)) return 0;
  if (!(stats.limitBytes > 0) || !(stats.usedBytes >= 0)) return 0;
  return (stats.usedBytes / stats.limitBytes) * 100;
}

/** heap 用量是否已到門檻。 */
export function isHeapOverLimit(stats: HeapStats, maxPct: number): boolean {
  return heapUsedPct(stats) >= maxPct;
}

/** 連續幾次看都超過門檻之後，才試著叫完整回收（先給 V8 自己回收的時間；之後每看一次最多叫一次）。 */
export const HEAP_GC_AFTER_CHECKS = 2;

function exposedGc(): (() => void) | null {
  const gc = (globalThis as { gc?: unknown }).gc;
  return typeof gc === 'function' ? (gc as () => void) : null;
}

/** 這個 Node 有沒有開 `--expose-gc`。 */
export function isGcExposed(): boolean {
  return exposedGc() !== null;
}

/** 有 `global.gc` 就叫一次完整回收，回 true；沒有（或它丟例外）就什麼都不做，回 false。 */
export function collectGarbageIfExposed(): boolean {
  const gc = exposedGc();
  if (!gc) return false;
  try {
    gc();
    return true;
  } catch {
    return false;
  }
}
