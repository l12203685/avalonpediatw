/**
 * SelfPlayScheduler — Continuous, low-impact background AI knight self-play pipeline.
 *
 * 設計目標（站長指令）：
 *   1. 在不影響正式機效能與免費方案用量限制的前提下，持續不中斷執行 AI 騎士自對弈。
 *   2. 每局完成後將完整對局紀錄（角色、派隊、投票、任務、湖中、刺殺、騎士 ID 與版本）
 *      寫入資料庫（Supabase `game_events` + Firestore `games_v2` 雙寫 + 統一學習語料層）。
 *
 * 效能與用量保護（Render 免費方案 512MB RAM / Supabase 免費額度）：
 *   - 真人房讓路：每批與每局開始前偵測活躍真人房／練習房／大廳真人，只要 > 0 立即暫停讓路。
 *   - Event loop 讓出：每局之間透過 `setImmediate` + 可調間距讓出事件迴圈，絕不卡住 WebSocket / HTTP。
 *   - 記憶體上限保護：每局前檢查 `process.memoryUsage().rss`，超過上限（預設 380MB）自動暫停冷卻。
 *   - V8 heap 保護：每局前另外檢查 `v8.getHeapStatistics()` 的 used_heap_size / heap_size_limit，
 *     到門檻（預設 70%）一樣暫停。512MB 容器裡 V8 的 heap 上限比 RSS 上限低，只看 RSS 擋不到 heap 爆掉。
 *   - 每日／每小時寫入配額：滾動視窗追蹤落盤局數（預設 60 局/小時、600 局/日），超額自動暫停待視窗滑動。
 *   - 配額平均分散：一批落盤 N 局後，下一批最早在「這一批開打後 N × (1 小時 / 每小時配額)」才開始，開機不會幾分鐘內跑完整小時的量。
 *     真人房讓路、寫入失敗退避照各自的重試時間，不套用。
 *   - 寫入失敗自動退避：DB 寫入失敗時指數退避，不拋未捕獲例外、不中斷後續排程。
 */

import { SelfPlayEngine, type SelfPlayRunOptions } from './SelfPlayEngine';
import { HeuristicAgent } from './HeuristicAgent';
import { RandomAgent } from './RandomAgent';
import type { AvalonAgent, SelfPlayResult } from './types';
import { isSupabaseReady } from '../services/supabase';
import { isFirebaseAdminReady } from '../services/firebase';
import { isLearningCorpusGitHubConfigured } from '../services/aiLearningCorpus';
import {
  collectGarbageIfExposed,
  getForcedGcStats,
  HEAP_GC_AFTER_CHECKS,
  heapUsedPct,
  isGcExposed,
  parseHeapPct,
  readHeapStats,
  requestForcedGc,
  sanitizeHeapPct,
  type HeapStats,
} from '../services/heapPressure';
import {
  DEFAULT_KNIGHT_ID,
  KNIGHT_MIX_ID,
  createKnightAgent,
  knightsForSeats,
  listKnights,
} from '../arena/knights';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type SelfPlayBatchMode = 'knights' | 'normal' | 'hard' | 'mixed' | 'baseline';

export interface SelfPlayBatchConfig {
  playerCount: number;
  mode: SelfPlayBatchMode;
}

export type SelfPlayPauseReason =
  | 'human_rooms_active'
  | 'memory_limit'
  | 'hourly_quota'
  | 'daily_quota'
  | 'write_backoff'
  | 'storage_unavailable'
  | null;

// Rotate through player counts and AI knight / difficulty configs for diverse training data
export const BATCH_CONFIGS: SelfPlayBatchConfig[] = [
  { playerCount: 10, mode: 'knights'  },
  { playerCount: 5,  mode: 'normal'   },
  { playerCount: 6,  mode: 'hard'     },
  { playerCount: 10, mode: 'knights'  },
  { playerCount: 7,  mode: 'mixed'    },
  { playerCount: 8,  mode: 'normal'   },
  { playerCount: 5,  mode: 'baseline' },
  { playerCount: 9,  mode: 'hard'     },
  { playerCount: 10, mode: 'mixed'    },
  { playerCount: 6,  mode: 'baseline' },
];

export interface SelfPlayLineup {
  agents: AvalonAgent[];
  knightIds: string[];
  knightVersion: string;
}

/** 建立一桌自對弈代理與對應的騎士 ID／版本資訊。 */
export function buildLineup(playerCount: number, mode: SelfPlayBatchMode): SelfPlayLineup {
  const registeredCount = listKnights().length;
  const knightVersion = `knights-v${registeredCount}`;

  if (mode === 'knights') {
    const picked = knightsForSeats(KNIGHT_MIX_ID, playerCount);
    const agents: AvalonAgent[] = picked.map((knightId, i) =>
      createKnightAgent(`K-${knightId}-${i + 1}`, knightId, null, null),
    );
    return { agents, knightIds: picked, knightVersion };
  }

  const agents: AvalonAgent[] = Array.from({ length: playerCount }, (_, i) => {
    switch (mode) {
      case 'hard':
        return new HeuristicAgent(`H-${i + 1}`, 'hard');
      case 'mixed':
        return new HeuristicAgent(`H-${i + 1}`, i % 2 === 0 ? 'hard' : 'normal');
      case 'baseline':
        return i % 2 === 0
          ? new HeuristicAgent(`H-${i + 1}`, 'normal')
          : new RandomAgent(`R-${i + 1}`);
      default:
        return new HeuristicAgent(`H-${i + 1}`, 'normal');
    }
  });
  const knightIds = agents.map((a) => (a.agentType === 'random' ? 'random-baseline' : DEFAULT_KNIGHT_ID));
  return { agents, knightIds, knightVersion };
}

/** 向下相容既有匯出（admin API 使用）。 */
export function buildAgents(playerCount: number, mode: SelfPlayBatchMode): AvalonAgent[] {
  return buildLineup(playerCount, mode).agents;
}

export interface SelfPlaySchedulerOptions {
  /** 每小批最多跑幾局（預設 3，保持低佔用、隨時讓路）。 */
  gamesPerBatch?: number;
  /** 開機後延遲多久開始第一批（預設 45s）。 */
  startupDelayMs?: number;
  /** 每局之間讓出 event loop 的延遲 ms（預設 50ms）。 */
  interGameDelayMs?: number;
  /** 兩小批之間的冷卻時間 ms（預設 15s）。 */
  batchCooldownMs?: number;
  /** 偵測到活躍真人房時重試間隔 ms（預設 10s）。 */
  yieldRetryMs?: number;
  /** 記憶體超標時冷卻間隔 ms（預設 30s）。 */
  memoryCooldownMs?: number;
  /** 配額達上限時重試間隔 ms（預設 60s）。 */
  quotaRetryMs?: number;
  /** 寫入失敗指數退避基準 ms（預設 15s）。 */
  backoffBaseMs?: number;
  /** 寫入失敗最大退避 ms（預設 10 分鐘）。 */
  backoffMaxMs?: number;
  /** RSS 記憶體保護上限 MB（預設 380MB，低於 Render 512MB）。 */
  maxRssMb?: number;
  /** V8 heap 用量占 heap 上限的百分比門檻（預設 70）。程式裡給的：大於 0、最多 100 才收，其他當成沒給；環境變數 `SELFPLAY_MAX_HEAP_PCT` 只收 30–95。 */
  maxHeapPct?: number;
  /** 每小時最多寫入幾局（預設 60）。 */
  maxGamesPerHour?: number;
  /** 每日最多寫入幾局（預設 600）。 */
  maxGamesPerDay?: number;
  /** 注入時鐘（測試用）。 */
  now?: () => number;
  /** 注入活躍真人房偵測（回傳 > 0 表示必須讓路）。 */
  getActiveHumanRooms?: () => number;
  /** 注入 RSS 記憶體查詢（bytes）。 */
  getRssBytes?: () => number;
  /** 注入 V8 heap 用量與上限查詢（bytes）。 */
  getHeapStats?: () => HeapStats;
  /** 注入「叫一次完整回收」（有做回 true）；沒給就用 `global.gc`（Node 沒開 `--expose-gc` 就什麼都不做）。 */
  collectGarbage?: () => boolean;
  /** 注入儲存就緒檢查。 */
  isStorageReady?: () => boolean;
  /** 注入單局執行函式（測試用）。 */
  runSingleGame?: (
    lineup: SelfPlayLineup,
    config: SelfPlayBatchConfig,
    runOpts: SelfPlayRunOptions,
  ) => Promise<SelfPlayResult>;
  /** 注入 event loop 讓出函式（測試用）。 */
  yieldLoop?: (delayMs: number) => Promise<void>;
}

export interface SelfPlayStatus {
  enabled: boolean;
  continuous: boolean;
  batchCount: number;
  batchRunning: boolean;
  nextConfig: SelfPlayBatchConfig;
  pausedReason: SelfPlayPauseReason;
  totalGamesCompleted: number;
  totalGamesPersisted: number;
  yieldCount: number;
  memoryPauses: number;
  /** 連續幾次因為記憶體（RSS 或 V8 heap）沒開局；沒超標、或中間有一次是因為別的原因沒開局（儲存還沒好、有真人在線）就歸零。一直往上加 = 卡在門檻上。 */
  consecutiveMemoryPauses: number;
  consecutiveWriteFailures: number;
  nextRunAt: number | null;
  quota: {
    gamesLastHour: number;
    maxGamesPerHour: number;
    gamesLastDay: number;
    maxGamesPerDay: number;
  };
  memory: {
    rssMb: number;
    maxRssMb: number;
    heapUsedMb: number;
    heapLimitMb: number;
    maxHeapPct: number;
    /** 這個 Node 有沒有開 `--expose-gc`（沒開 = heap 卡在門檻上時沒辦法自己叫回收）。 */
    gcExposed: boolean;
    /** 開機以來叫了幾次完整回收（整個程序，含「我的 AI 打 10 局」叫的）。 */
    forcedGcRuns: number;
    /** 開機以來因為冷卻時間內已經叫過而沒叫的次數。 */
    forcedGcSkippedCooldown: number;
    /** 開機以來因為有真人在打而沒叫的次數（只有「我的 AI 打 10 局」會遇到）。 */
    forcedGcSkippedHumans: number;
  };
}

function parseIntEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function defaultYieldLoop(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(() => {
      if (delayMs <= 0) {
        resolve();
        return;
      }
      const t = setTimeout(resolve, delayMs);
      t.unref?.();
    });
  });
}

function defaultStorageReady(): boolean {
  return isSupabaseReady() || isFirebaseAdminReady() || isLearningCorpusGitHubConfigured();
}

export class SelfPlaySchedulerController {
  private readonly gamesPerBatch: number;
  private readonly startupDelayMs: number;
  private readonly interGameDelayMs: number;
  private readonly batchCooldownMs: number;
  private readonly yieldRetryMs: number;
  private readonly memoryCooldownMs: number;
  private readonly quotaRetryMs: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly maxRssMb: number;
  private readonly maxHeapPct: number;
  private readonly maxGamesPerHour: number;
  private readonly maxGamesPerDay: number;
  private readonly now: () => number;
  private activeHumanRoomsFn: () => number;
  private readonly getRssBytes: () => number;
  private readonly getHeapStats: () => HeapStats;
  private readonly collectGarbage: () => boolean;
  private readonly isStorageReady: () => boolean;
  private readonly runSingleGame: (
    lineup: SelfPlayLineup,
    config: SelfPlayBatchConfig,
    runOpts: SelfPlayRunOptions,
  ) => Promise<SelfPlayResult>;
  private readonly yieldLoop: (delayMs: number) => Promise<void>;

  private running = false;
  private batchRunning = false;
  private batchCount = 0;
  private totalGamesCompleted = 0;
  private totalGamesPersisted = 0;
  private yieldCount = 0;
  private memoryPauses = 0;
  private consecutiveMemoryPauses = 0;
  private consecutiveWriteFailures = 0;
  private pausedReason: SelfPlayPauseReason = null;
  private nextRunAt: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private persistedStamps: number[] = [];

  constructor(opts: SelfPlaySchedulerOptions = {}) {
    this.gamesPerBatch = opts.gamesPerBatch ?? parseIntEnv(process.env.SELFPLAY_GAMES_PER_BATCH, 3, 1, 20);
    this.startupDelayMs = opts.startupDelayMs ?? parseIntEnv(process.env.SELFPLAY_STARTUP_DELAY_MS, 45_000, 0, 600_000);
    this.interGameDelayMs = opts.interGameDelayMs ?? parseIntEnv(process.env.SELFPLAY_INTER_GAME_DELAY_MS, 50, 0, 10_000);
    this.batchCooldownMs = opts.batchCooldownMs ?? parseIntEnv(process.env.SELFPLAY_BATCH_COOLDOWN_MS, 15_000, 0, 3_600_000);
    this.yieldRetryMs = opts.yieldRetryMs ?? parseIntEnv(process.env.SELFPLAY_YIELD_RETRY_MS, 10_000, 100, 300_000);
    this.memoryCooldownMs = opts.memoryCooldownMs ?? parseIntEnv(process.env.SELFPLAY_MEMORY_COOLDOWN_MS, 30_000, 100, 600_000);
    this.quotaRetryMs = opts.quotaRetryMs ?? parseIntEnv(process.env.SELFPLAY_QUOTA_RETRY_MS, 60_000, 100, 600_000);
    this.backoffBaseMs = opts.backoffBaseMs ?? parseIntEnv(process.env.SELFPLAY_BACKOFF_BASE_MS, 15_000, 100, 600_000);
    this.backoffMaxMs = opts.backoffMaxMs ?? parseIntEnv(process.env.SELFPLAY_BACKOFF_MAX_MS, 10 * 60 * 1000, 1000, 3_600_000);
    this.maxRssMb = opts.maxRssMb ?? parseIntEnv(process.env.SELFPLAY_MAX_RSS_MB, 380, 128, 4096);
    this.maxHeapPct = sanitizeHeapPct(opts.maxHeapPct, parseHeapPct(process.env.SELFPLAY_MAX_HEAP_PCT));
    this.maxGamesPerHour = opts.maxGamesPerHour ?? parseIntEnv(process.env.SELFPLAY_MAX_GAMES_PER_HOUR, 60, 1, 5000);
    this.maxGamesPerDay = opts.maxGamesPerDay ?? parseIntEnv(process.env.SELFPLAY_MAX_GAMES_PER_DAY, 600, 1, 50_000);
    this.now = opts.now ?? Date.now;
    this.activeHumanRoomsFn = opts.getActiveHumanRooms ?? (() => 0);
    this.getRssBytes = opts.getRssBytes ?? (() => process.memoryUsage().rss);
    this.getHeapStats = opts.getHeapStats ?? readHeapStats;
    this.collectGarbage = opts.collectGarbage ?? collectGarbageIfExposed;
    this.isStorageReady = opts.isStorageReady ?? defaultStorageReady;
    this.yieldLoop = opts.yieldLoop ?? defaultYieldLoop;
    this.runSingleGame = opts.runSingleGame ?? (async (lineup, _config, runOpts) => {
      const engine = new SelfPlayEngine();
      return engine.runGame(lineup.agents, true, undefined, runOpts);
    });
  }

  public setActivityProbe(probe: () => number): void {
    this.activeHumanRoomsFn = probe;
  }

  private pruneStamps(t: number): void {
    this.persistedStamps = this.persistedStamps.filter((s) => t - s < DAY_MS);
  }

  /** 檢查目前是否允許啟動新的一局；不允許則回傳暫停原因與建議下次重試延遲。 */
  public checkGuard(): { allowed: true } | { allowed: false; reason: Exclude<SelfPlayPauseReason, null>; retryMs: number } {
    // 儲存還沒好、有真人在線：這兩種沒量記憶體就停，「連續幾次因為記憶體沒開局」從頭算。
    // 不歸零的話，真人打了一小時走掉之後第一次看就會直接叫完整回收，沒給 V8 自己回收的那兩次機會。
    if (!this.isStorageReady()) {
      this.consecutiveMemoryPauses = 0;
      return { allowed: false, reason: 'storage_unavailable', retryMs: this.quotaRetryMs };
    }
    const activeHumans = this.activeHumanRoomsFn();
    if (activeHumans > 0) {
      this.yieldCount += 1;
      this.consecutiveMemoryPauses = 0;
      return { allowed: false, reason: 'human_rooms_active', retryMs: this.yieldRetryMs };
    }
    // RSS 和 V8 heap 兩個都量，任一個超過就停。heap 上限比 RSS 上限低的機器上，只有 heap 這一條擋得到 heap out of memory。
    let rssMb = this.getRssBytes() / (1024 * 1024);
    let heapPct = heapUsedPct(this.getHeapStats());
    const over = (): boolean => rssMb >= this.maxRssMb || heapPct >= this.maxHeapPct;
    // used_heap_size 含還沒回收的垃圾，V8 閒著不一定會自己回收（實測見 services/heapPressure.ts）；那些垃圾也算在 RSS 裡。
    // 已經連續停了幾次還是超過（不管是 RSS 還是 heap 超過）：叫得到完整回收就叫一次、兩個都再量一次；
    // 叫不到、或冷卻時間內（整個程序 5 分鐘一次，跟「我的 AI 打 10 局」共用）已經叫過，就照舊停著
    // （看得到 consecutiveMemoryPauses 一直加）。完整回收會卡住事件迴圈：走到這裡時上面已經確認沒有真人在線。
    if (
      over() &&
      this.consecutiveMemoryPauses >= HEAP_GC_AFTER_CHECKS &&
      requestForcedGc({ collect: this.collectGarbage, now: this.now }) === 'ran'
    ) {
      rssMb = this.getRssBytes() / (1024 * 1024);
      heapPct = heapUsedPct(this.getHeapStats());
    }
    if (over()) {
      this.memoryPauses += 1;
      this.consecutiveMemoryPauses += 1;
      return { allowed: false, reason: 'memory_limit', retryMs: this.memoryCooldownMs };
    }
    // RSS、heap 都沒超標：歸零。
    this.consecutiveMemoryPauses = 0;
    const t = this.now();
    this.pruneStamps(t);
    if (this.persistedStamps.length >= this.maxGamesPerDay) {
      return { allowed: false, reason: 'daily_quota', retryMs: this.quotaRetryMs };
    }
    const lastHour = this.persistedStamps.filter((s) => t - s < HOUR_MS).length;
    if (lastHour >= this.maxGamesPerHour) {
      return { allowed: false, reason: 'hourly_quota', retryMs: this.quotaRetryMs };
    }
    return { allowed: true };
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.nextRunAt = this.now() + delayMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.nextRunAt = null;
      void this.runCycle();
    }, delayMs);
    this.timer.unref?.();
  }

  /**
   * 執行一小批自對弈並回傳下一次排程延遲 ms。
   * 公開供測試直接驅動單輪驗證。
   */
  public async runOneBatch(): Promise<{
    gamesRun: number;
    gamesPersisted: number;
    pausedReason: SelfPlayPauseReason;
    nextDelayMs: number;
  }> {
    if (this.batchRunning) {
      return { gamesRun: 0, gamesPersisted: 0, pausedReason: this.pausedReason, nextDelayMs: this.batchCooldownMs };
    }

    const preGuard = this.checkGuard();
    if (!preGuard.allowed) {
      this.pausedReason = preGuard.reason;
      return { gamesRun: 0, gamesPersisted: 0, pausedReason: preGuard.reason, nextDelayMs: preGuard.retryMs };
    }

    this.batchRunning = true;
    this.pausedReason = null;
    const config = BATCH_CONFIGS[this.batchCount % BATCH_CONFIGS.length];
    this.batchCount += 1;

    let gamesRun = 0;
    let gamesPersisted = 0;
    let goodWins = 0;
    let evilWins = 0;
    let totalRounds = 0;
    let nextDelayMs = this.batchCooldownMs;
    const batchStartedAt = this.now();

    try {
      for (let i = 0; i < this.gamesPerBatch; i++) {
        // Re-check guard before every single game (immediate yield if a human joins!)
        if (i > 0) {
          const midGuard = this.checkGuard();
          if (!midGuard.allowed) {
            this.pausedReason = midGuard.reason;
            nextDelayMs = midGuard.retryMs;
            break;
          }
        }

        const lineup = buildLineup(config.playerCount, config.mode);
        try {
          const result = await this.runSingleGame(lineup, config, {
            mode: config.mode,
            knightIds: lineup.knightIds,
            knightVersion: lineup.knightVersion,
          });
          gamesRun += 1;
          this.totalGamesCompleted += 1;
          if (result.winner === 'good') goodWins += 1;
          else evilWins += 1;
          totalRounds += result.rounds;

          if (result.persisted !== false) {
            gamesPersisted += 1;
            this.totalGamesPersisted += 1;
            this.persistedStamps.push(this.now());
            this.consecutiveWriteFailures = 0;
          } else {
            this.consecutiveWriteFailures += 1;
            this.pausedReason = 'write_backoff';
            nextDelayMs = Math.min(
              this.backoffMaxMs,
              this.backoffBaseMs * Math.pow(2, Math.min(this.consecutiveWriteFailures - 1, 8)),
            );
            console.warn(JSON.stringify({
              event: 'selfplay_persist_unconfirmed_backoff',
              batch: this.batchCount,
              failures: this.consecutiveWriteFailures,
              backoffMs: nextDelayMs,
            }));
            break;
          }
        } catch (err) {
          this.consecutiveWriteFailures += 1;
          this.pausedReason = 'write_backoff';
          nextDelayMs = Math.min(
            this.backoffMaxMs,
            this.backoffBaseMs * Math.pow(2, Math.min(this.consecutiveWriteFailures - 1, 8)),
          );
          console.error(JSON.stringify({
            event: 'selfplay_game_error_backoff',
            batch: this.batchCount,
            failures: this.consecutiveWriteFailures,
            backoffMs: nextDelayMs,
            error: err instanceof Error ? err.message : String(err),
          }));
          break;
        }

        // Always yield the event loop between games so live WebSocket/HTTP traffic stays responsive
        await this.yieldLoop(this.interGameDelayMs);
      }

      if (gamesRun > 0) {
        const avgRounds = Math.round((totalRounds / gamesRun) * 10) / 10;
        console.log(
          `[SelfPlay] batch #${this.batchCount} — ${config.playerCount}p×${gamesRun} [${config.mode}] | ` +
          `good ${goodWins}/${gamesRun}, evil ${evilWins}/${gamesRun}, avgRounds ${avgRounds}, persisted ${gamesPersisted}/${gamesRun}`,
        );
      }
    } finally {
      this.batchRunning = false;
    }

    // 把每小時配額平均分散：這一批落盤幾局，下一批就至少等「幾局 × (1 小時 / 每小時配額)」。
    // 不這樣做的話，開機後十幾分鐘就把整小時的量跑完，一小時後視窗滑開又是一波。
    // 只當「最少要等多久」，而且從這一批開打的時間算起（打的時間不另外加上去，不然實際局數會比配額少一截）。
    // 真人房讓路、寫入失敗退避不套用：那兩種各有自己的重試時間，拉長會讓真人走了還久久不恢復，也會跟退避 log 的數字對不上。
    const endReason = this.pausedReason as SelfPlayPauseReason;
    if (gamesPersisted > 0 && endReason !== 'human_rooms_active' && endReason !== 'write_backoff') {
      const paceMs = Math.ceil((gamesPersisted * HOUR_MS) / this.maxGamesPerHour);
      const elapsedMs = Math.max(0, this.now() - batchStartedAt);
      nextDelayMs = Math.max(nextDelayMs, paceMs - elapsedMs);
    }

    return { gamesRun, gamesPersisted, pausedReason: this.pausedReason, nextDelayMs };
  }

  private async runCycle(): Promise<void> {
    if (!this.running) return;
    const outcome = await this.runOneBatch();
    if (this.running) {
      this.scheduleNext(outcome.nextDelayMs);
    }
  }

  public start(): boolean {
    if (this.running) return true;
    this.running = true;
    this.scheduleNext(this.startupDelayMs);
    return true;
  }

  public stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.nextRunAt = null;
  }

  public getStatus(): SelfPlayStatus {
    const t = this.now();
    this.pruneStamps(t);
    const gamesLastHour = this.persistedStamps.filter((s) => t - s < HOUR_MS).length;
    const rssMb = Math.round((this.getRssBytes() / (1024 * 1024)) * 10) / 10;
    const heap = this.getHeapStats();
    const forcedGc = getForcedGcStats();
    const toMb = (bytes: number): number => Math.round((bytes / (1024 * 1024)) * 10) / 10;
    return {
      enabled: this.running,
      continuous: true,
      batchCount: this.batchCount,
      batchRunning: this.batchRunning,
      nextConfig: BATCH_CONFIGS[this.batchCount % BATCH_CONFIGS.length],
      pausedReason: this.pausedReason,
      totalGamesCompleted: this.totalGamesCompleted,
      totalGamesPersisted: this.totalGamesPersisted,
      yieldCount: this.yieldCount,
      memoryPauses: this.memoryPauses,
      consecutiveMemoryPauses: this.consecutiveMemoryPauses,
      consecutiveWriteFailures: this.consecutiveWriteFailures,
      nextRunAt: this.nextRunAt,
      quota: {
        gamesLastHour,
        maxGamesPerHour: this.maxGamesPerHour,
        gamesLastDay: this.persistedStamps.length,
        maxGamesPerDay: this.maxGamesPerDay,
      },
      memory: {
        rssMb,
        maxRssMb: this.maxRssMb,
        heapUsedMb: toMb(heap.usedBytes),
        heapLimitMb: toMb(heap.limitBytes),
        maxHeapPct: this.maxHeapPct,
        gcExposed: isGcExposed(),
        forcedGcRuns: forcedGc.runs,
        forcedGcSkippedCooldown: forcedGc.skippedCooldown,
        forcedGcSkippedHumans: forcedGc.skippedHumans,
      },
    };
  }
}

// ── Default Singleton & Module API ──────────────────────────────────────────

const defaultScheduler = new SelfPlaySchedulerController();

/** 註冊活躍真人房偵測器（由 index.ts 接上 GameServer.liveCounts()）。 */
export function setSelfPlayActivityProbe(probe: () => number): void {
  defaultScheduler.setActivityProbe(probe);
}

/**
 * Start the continuous background self-play scheduler.
 * Safe to call multiple times — only one scheduler runs at a time.
 */
export function startSelfPlayScheduler(): void {
  const explicitlyDisabled = process.env.SELFPLAY_ENABLED === 'false';
  const enabled = !explicitlyDisabled && (
    process.env.SELFPLAY_ENABLED === 'true' ||
    process.env.NODE_ENV === 'production'
  );

  if (!enabled || !defaultStorageReady()) {
    console.log('[SelfPlay] Scheduler disabled (set SELFPLAY_ENABLED=true or NODE_ENV=production with DB/GitHub storage)');
    return;
  }

  const already = defaultScheduler.getStatus().enabled;
  if (already) return;

  defaultScheduler.start();
  const st = defaultScheduler.getStatus();
  console.log(
    `[SelfPlay] Continuous scheduler started — quota ${st.quota.maxGamesPerHour}/hr, ${st.quota.maxGamesPerDay}/day, maxRss ${st.memory.maxRssMb}MB, ` +
    `heap ${st.memory.heapUsedMb}/${st.memory.heapLimitMb}MB, heap guard ${st.memory.maxHeapPct}%`,
  );
}

/** Stop the scheduler (for graceful shutdown / testing). */
export function stopSelfPlayScheduler(): void {
  if (defaultScheduler.getStatus().enabled) {
    defaultScheduler.stop();
    console.log('[SelfPlay] Scheduler stopped');
  }
}

/** Returns current scheduler status (for health checks & admin stats). */
export function getSelfPlayStatus(): SelfPlayStatus {
  return defaultScheduler.getStatus();
}
