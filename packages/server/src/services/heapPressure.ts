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
 * 完整回收會卡住事件迴圈，所以有兩道限制（`requestForcedGc`，背景自我對戰和「我的 AI 打 10 局」共用同一份紀錄）：
 *   - 整個程序 `FORCED_GC_COOLDOWN_MS`（5 分鐘）內最多叫一次。剛叫過還是超過 = 那些是活的東西，再叫也沒用，就只是繼續等。
 *   - 有真人在打的時候不叫（背景自我對戰本來就先讓路、走不到這裡；「我的 AI 打 10 局」看正式局＋練習局的數量）。
 * 卡多久，本機實測（Node 18.16、`--max-old-space-size=259`、heap 189MB、每種 4 次）：全部是活的 142–159 毫秒；
 * 150MB 垃圾＋40MB 活的 56–60 毫秒；全部是垃圾 34–40 毫秒。正式機只有 0.1 顆 CPU、比本機慢很多，
 * 照 CPU 配額粗估大約是 10 倍（0.3–1.6 秒），正式機上還沒量過。
 * `/health` 的 `selfPlay.memory.forcedGcRuns`（叫了幾次）、`forcedGcSkippedCooldown`（因為 5 分鐘內叫過而沒叫幾次）、
 * `forcedGcSkippedHumans`（因為有真人在打而沒叫幾次）是開機以來的累計。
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

/** 連續幾次看都超過門檻之後，才試著叫完整回收（先給 V8 自己回收的時間；之後多久能再叫一次看 `FORCED_GC_COOLDOWN_MS`）。 */
export const HEAP_GC_AFTER_CHECKS = 2;

/** 整個程序多久內最多叫一次完整回收（背景自我對戰和「我的 AI 打 10 局」共用）。 */
export const FORCED_GC_COOLDOWN_MS = 5 * 60 * 1000;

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

/** `requestForcedGc` 的結果：叫了／冷卻時間內叫過所以沒叫／有真人在打所以沒叫／叫不到（沒開 `--expose-gc`）。 */
export type ForcedGcOutcome = 'ran' | 'cooldown' | 'humans_active' | 'unavailable';

export interface ForcedGcRequest {
  /** 現在有沒有真人在打（true 就不叫）。 */
  humansActive?: boolean;
  /** 真的去叫回收的函式（有做回 true）；沒給就用 `collectGarbageIfExposed`。 */
  collect?: () => boolean;
  /** 時鐘（測試用）；沒給就用 `Date.now`。 */
  now?: () => number;
  /** 多久內最多叫一次；沒給就用 `FORCED_GC_COOLDOWN_MS`。 */
  cooldownMs?: number;
}

export interface ForcedGcStats {
  runs: number;
  skippedCooldown: number;
  skippedHumans: number;
}

// 整個程序共用一份：兩個呼叫的地方加起來，一個冷卻時間內最多叫一次。
let lastForcedGcAt: number | null = null;
const forcedGcStats: ForcedGcStats = { runs: 0, skippedCooldown: 0, skippedHumans: 0 };

/**
 * 記憶體連續超過門檻時，兩個呼叫的地方都走這裡叫完整回收。只有回 `'ran'` 才是真的叫了（呼叫的人再量一次）；
 * 其他三種都沒叫，照舊等下一次看。叫不到（`'unavailable'`）不算進冷卻時間。
 */
export function requestForcedGc(req: ForcedGcRequest = {}): ForcedGcOutcome {
  if (req.humansActive === true) {
    forcedGcStats.skippedHumans += 1;
    return 'humans_active';
  }
  const t = (req.now ?? Date.now)();
  const cooldownMs = req.cooldownMs ?? FORCED_GC_COOLDOWN_MS;
  // 時鐘往回跳（t 比上次還早）就當成冷卻過了，不然會一直卡著不叫。
  if (lastForcedGcAt !== null && t >= lastForcedGcAt && t - lastForcedGcAt < cooldownMs) {
    forcedGcStats.skippedCooldown += 1;
    return 'cooldown';
  }
  if (!(req.collect ?? collectGarbageIfExposed)()) return 'unavailable';
  lastForcedGcAt = t;
  forcedGcStats.runs += 1;
  return 'ran';
}

/** 開機以來叫了幾次完整回收、因為冷卻時間或有真人在打而沒叫幾次（給 `/health` 看）。 */
export function getForcedGcStats(): ForcedGcStats {
  return { ...forcedGcStats };
}

/** 只給測試用：把冷卻時間和次數歸零。 */
export function resetForcedGcForTests(): void {
  lastForcedGcAt = null;
  forcedGcStats.runs = 0;
  forcedGcStats.skippedCooldown = 0;
  forcedGcStats.skippedHumans = 0;
}
