/**
 * Unified AI Learning Corpus Service (站長指令：統一學習資源語料層).
 *
 * 將四種對局／決策來源統一轉為去個資的學習語料，供後續每週 AI 騎士擬合腳本與分析管線使用：
 *   - `self_play`      : 背景 AI 騎士自對弈
 *   - `practice_table` : 網站練習台（1 真人 + 9 騎士）
 *   - `ai_room`        : 網站一般房間含 AI 補位／AI 騎士對局
 *   - `sim_group`      : 群組模擬瓦（LINE / Discord 作答與公布）
 *
 * 儲存與保護原則（不新增任何必要環境變數）：
 *   1. Supabase 已設定 → 寫入既有 `game_events` 表（event_type = 'ai_learning_corpus'），
 *      不需新 migration 或新環境變數。
 *   2. Supabase 未設定（例如 Render GitHub-only 模式）→ 自動退回私人 `GitHubJsonFile`
 *      （沿用 `conceptStateRepoConfig()` 即 `GITHUB_ACCOUNTS_*`，路徑 `bot-state/ai-learning-corpus.json`，
 *      帶防抖、檔案大小上限與 `serializeRepoWrite` 排隊避免 409 衝突）。
 *   3. 永遠維護有上限的記憶體環形緩衝區（預設 200 筆），避免吃爆 Render 512MB RAM。
 *   4. 所有公開寫入介面皆為非阻塞且吞掉錯誤（絕不 throw、寫入失敗自動指數退避），
 *      加上每小時／每日寫入配額上限，確保不影響對局主流程與免費方案用量。
 *   5. 嚴格去個資：不存明文名字、email、原始 userId/chatId/Firebase UID；
 *      真人一律經 SHA-256 12 碼雜湊，文字理由經敏感格式清理與長度截斷。
 *      例外（站長 2026-12-10 帳號對照）：群組模擬瓦的作答者若已在私人試算表「模擬瓦帳號對照」對到玩家，
 *      記 `player:<玩家暱稱>`（暱稱是公開的、可以進語料與 repo）；對不到照舊記雜湊。原始帳號 id 永遠不進語料。
 */

import type { GameRecordV2, Role, Room } from '@avalon/shared';
import { conceptStateRepoConfig, type ConceptStateRepoConfig } from '../bots/conceptDaily/config';
import { GitHubJsonFile, hashChatId } from '../bots/conceptDaily/store';
import type { PracticeSession } from '../practice/PracticeSessions';
import type { SimGame } from '../bots/simulation/scenario';
import type { SimRequest, SimSession } from '../bots/simulation/session';
import { isSupabaseReady, saveGameEvents, type DbGameEvent } from './supabase';

// ── Unified Schema ──────────────────────────────────────────────────────────

export type LearningCorpusSource =
  | 'self_play'
  | 'practice_table'
  | 'ai_room'
  | 'sim_group'
  | 'spot_quiz';

export type LearningCorpusPhase =
  | 'team_select'
  | 'team_vote'
  | 'quest_vote'
  | 'lake_target'
  | 'lake_declare'
  | 'assassinate'
  | 'interval';

export interface LearningCorpusParticipant {
  seat: number;
  /** 去個資識別碼：真人為 `u:<12碼雜湊>`；機器人為 `knight:<id>:s<seat>` 或 `bot:s<seat>`。 */
  actorHash: string;
  isBot: boolean;
  role: Role | null;
  team: 'good' | 'evil' | null;
  knightId?: string;
  knightVersion?: string;
}

export interface LearningCorpusStateSnapshot {
  playerCount: number;
  round: number;
  attempt?: number;
  questResults?: Array<'success' | 'fail'>;
  proposedTeamSeats?: number[];
  leaderSeat?: number;
  cursor?: number;
  gameId?: string;
}

export interface LearningCorpusAction {
  teamSeats?: number[];
  vote?: boolean;
  questCard?: 'success' | 'fail';
  targetSeat?: number;
  lakeClaim?: 'good' | 'evil' | null;
  intervalGroups?: Array<{ seats: number[]; min: number; max: number }>;
}

export interface LearningCorpusDecision {
  seq: number;
  round: number;
  attempt?: number;
  phase: LearningCorpusPhase;
  actorSeat: number;
  actorHash: string;
  isBot: boolean;
  role?: Role | null;
  knightId?: string;
  stateSnapshot: LearningCorpusStateSnapshot;
  action: LearningCorpusAction;
  /** 可選理由文字（已清理敏感字樣並截斷）。 */
  reason?: string;
  /** 結構化思考標籤（例如 spot_quiz 的去個資白名單標籤）。 */
  tags?: string[];
  rule?: string;
  matchedReal?: boolean;
  matchedKnight?: boolean;
}

/**
 * 一句真人聊天裡的罵／誇（AI騎士 附加功能「發言狀態影響行為」的量測掛鉤，站長 2026-11-30）：誰說的（座位）、第幾個任務、
 * 罵還是誇、點了哪些座位（「N家」）。不存原文；之後用來量「被罵／被誇之後打法有沒有變」，擬合每位玩家的參數。
 */
export interface LearningCorpusChatSignal {
  seat: number;
  round: number;
  scold: boolean;
  praise: boolean;
  targets: number[];
}

export interface LearningCorpusRecord {
  schemaVersion: 1;
  /** 冪等唯一鍵（例如 `practice_table:PRACTICE-XXX`）。 */
  recordId: string;
  source: LearningCorpusSource;
  capturedAt: number;
  playerCount: number;
  winner: 'good' | 'evil' | null;
  endReason?: string;
  /** 來源關聯代號（去個資：AI / PRACTICE 前綴、題號或雜湊）。 */
  refId: string;
  platform?: 'web' | 'line' | 'discord' | 'self_play';
  participants: LearningCorpusParticipant[];
  decisions: LearningCorpusDecision[];
  gameSummary?: {
    questResults: Array<'success' | 'fail'>;
    rounds: number;
    ladyChainCount: number;
    assassinTargetSeat?: number;
    assassinCorrect?: boolean;
    knightLineup?: string[];
    knightVersion?: string;
  };
  simMeta?: {
    exerciseId: string;
    sourceGameId: string;
    focusSeat: number;
    focusRole: Role;
    isAssassinExercise: boolean;
    coAnswerCount: number;
    eventKind: 'answer' | 'reveal';
  };
  /** 這一局真人聊天裡的罵／誇（只有次數與座位，不存原文；沒有就沒有這個欄位）。 */
  chatSignals?: LearningCorpusChatSignal[];
}

export interface LearningCorpusWriteResult {
  ok: boolean;
  backend: 'supabase' | 'github' | 'memory' | 'skipped';
  skippedReason?: 'quota_hourly' | 'quota_daily' | 'backoff' | 'invalid';
  error?: string;
}

export interface LearningCorpusStats {
  backend: 'supabase' | 'github' | 'memory';
  totalCaptured: number;
  totalDecisions: number;
  bufferedRecords: number;
  bySource: Record<LearningCorpusSource, { records: number; decisions: number }>;
  quota: {
    writesLastHour: number;
    maxWritesPerHour: number;
    writesLastDay: number;
    maxWritesPerDay: number;
    droppedByQuota: number;
  };
  health: {
    writeErrors: number;
    consecutiveErrors: number;
    backoffUntilMs: number | null;
    lastWriteAt: number | null;
    lastError: string | null;
  };
}

export interface LearningCorpusExportOptions {
  source?: LearningCorpusSource;
  limit?: number;
  sinceMs?: number;
}

// ── Sanitization & Privacy Helpers ──────────────────────────────────────────

const CORPUS_FILE_PATH = 'bot-state/ai-learning-corpus.json';
const CORPUS_FILE_VERSION = 1;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_REASON_CHARS = 240;

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL_RE = /https?:\/\/\S+/gi;
const PHONE_RE = /(?:\+?\d[\d\s-]{7,}\d)/g;

/** 清理可選理由文字：去除 email / URL / 電話並截斷，避免洩漏個資。 */
export function sanitizeCorpusText(raw: string | undefined | null, maxLen = MAX_REASON_CHARS): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw
    .replace(EMAIL_RE, '[redacted]')
    .replace(URL_RE, '[redacted]')
    .replace(PHONE_RE, '[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

/** 將玩家識別碼去個資化：真人一律雜湊，機器人用騎士 ID + 座號。 */
export function anonymizeActorId(
  rawId: string,
  opts: { isBot?: boolean; seat?: number; knightId?: string } = {},
): string {
  if (opts.isBot) {
    const k = opts.knightId ? opts.knightId.replace(/[^a-zA-Z0-9_-]/g, '') : '';
    const seatTag = typeof opts.seat === 'number' ? `:s${opts.seat}` : '';
    return k ? `knight:${k}${seatTag}` : `bot${seatTag || ':0'}`;
  }
  const salt = process.env.AI_CORPUS_ID_SALT || process.env.CONCEPT_ID_SALT || 'avalon-learning-corpus';
  return `u:${hashChatId(rawId || 'anon', salt)}`;
}

/**
 * 模擬瓦作答者對到的玩家暱稱 → `player:<暱稱>`；空的回 null（照舊用雜湊）。
 * 去掉控制字元與空白、最多 40 字；看起來像帳號 id（LINE 的 U+32 碼、Discord 的長數字）一律不收（防呆：暱稱欄填錯也不讓 id 進語料）。
 */
export function simPlayerActor(player: string | undefined | null): string | null {
  // eslint-disable-next-line no-control-regex
  const name = (player ?? '').normalize('NFKC').replace(/[\u0000-\u001f\u007f]/gu, '').replace(/\s+/gu, ' ').trim().slice(0, 40);
  if (!name) return null;
  if (/^U[0-9a-f]{32}$/iu.test(name) || /^\d{15,}$/u.test(name) || /^(line|discord):/iu.test(name)) return null;
  return `player:${name}`;
}

/** 房間 ID 去個資：AI-* / PRACTICE-* 保留前綴，一般房間雜湊避免洩漏房號。 */
function safeRoomRef(roomId: string): string {
  if (roomId.startsWith('AI-') || roomId.startsWith('PRACTICE-')) return roomId;
  return `room:${hashChatId(roomId, 'avalon-corpus-room')}`;
}

// ── GitHub Fallback Config ──────────────────────────────────────────────────

export function corpusGitHubConfig(env: NodeJS.ProcessEnv = process.env): ConceptStateRepoConfig | null {
  const base = conceptStateRepoConfig(env);
  if (!base) return null;
  const customPath = (env.AI_CORPUS_GITHUB_PATH || '').trim();
  return {
    ...base,
    path: customPath || CORPUS_FILE_PATH,
  };
}

export function isLearningCorpusGitHubConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return corpusGitHubConfig(env) !== null;
}

// ── Service Implementation ──────────────────────────────────────────────────

export interface AiLearningCorpusOptions {
  now?: () => number;
  maxMemoryRecords?: number;
  maxWritesPerHour?: number;
  maxWritesPerDay?: number;
  githubMaxBytes?: number;
  githubFlushDelayMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  supabaseReady?: () => boolean;
  supabaseWriter?: (events: DbGameEvent[]) => Promise<boolean>;
  githubFile?: Pick<GitHubJsonFile, 'read' | 'write'> | null;
}

interface GitHubCorpusFileShape {
  version: number;
  savedAt: number;
  records: LearningCorpusRecord[];
}

function parseIntEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export class AiLearningCorpusService {
  private readonly now: () => number;
  private readonly maxMemoryRecords: number;
  private readonly maxWritesPerHour: number;
  private readonly maxWritesPerDay: number;
  private readonly githubMaxBytes: number;
  private readonly githubFlushDelayMs: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly supabaseReadyFn: () => boolean;
  private readonly supabaseWriterFn: (events: DbGameEvent[]) => Promise<boolean>;
  private readonly githubFileOverride?: Pick<GitHubJsonFile, 'read' | 'write'> | null;

  private readonly buffer: LearningCorpusRecord[] = [];
  private readonly pendingGitHub: LearningCorpusRecord[] = [];
  private writeStamps: number[] = [];
  private totalCaptured = 0;
  private totalDecisions = 0;
  private droppedByQuota = 0;
  private writeErrors = 0;
  private consecutiveErrors = 0;
  private backoffUntilMs: number | null = null;
  private lastWriteAt: number | null = null;
  private lastError: string | null = null;
  private githubFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private githubFlushing: Promise<void> | null = null;
  private readonly bySource: Record<LearningCorpusSource, { records: number; decisions: number }> = {
    self_play: { records: 0, decisions: 0 },
    practice_table: { records: 0, decisions: 0 },
    ai_room: { records: 0, decisions: 0 },
    sim_group: { records: 0, decisions: 0 },
    spot_quiz: { records: 0, decisions: 0 },
  };

  constructor(opts: AiLearningCorpusOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.maxMemoryRecords = opts.maxMemoryRecords ?? parseIntEnv(process.env.AI_CORPUS_MAX_MEMORY_RECORDS, 200, 10, 2000);
    this.maxWritesPerHour = opts.maxWritesPerHour ?? parseIntEnv(process.env.AI_CORPUS_MAX_WRITES_PER_HOUR, 400, 1, 10_000);
    this.maxWritesPerDay = opts.maxWritesPerDay ?? parseIntEnv(process.env.AI_CORPUS_MAX_WRITES_PER_DAY, 4000, 1, 100_000);
    this.githubMaxBytes = opts.githubMaxBytes ?? 500_000;
    this.githubFlushDelayMs = opts.githubFlushDelayMs ?? 15_000;
    this.backoffBaseMs = opts.backoffBaseMs ?? 5_000;
    this.backoffMaxMs = opts.backoffMaxMs ?? 5 * 60 * 1000;
    this.supabaseReadyFn = opts.supabaseReady ?? isSupabaseReady;
    this.supabaseWriterFn = opts.supabaseWriter ?? saveGameEvents;
    this.githubFileOverride = opts.githubFile;
  }

  private resolveGitHubFile(): Pick<GitHubJsonFile, 'read' | 'write'> | null {
    if (this.githubFileOverride !== undefined) return this.githubFileOverride;
    const cfg = corpusGitHubConfig();
    if (!cfg) return null;
    return new GitHubJsonFile(cfg, fetch, 8_000);
  }

  public activeBackend(): 'supabase' | 'github' | 'memory' {
    if (this.supabaseReadyFn()) return 'supabase';
    if (this.resolveGitHubFile() !== null) return 'github';
    return 'memory';
  }

  private pruneStamps(t: number): void {
    this.writeStamps = this.writeStamps.filter((s) => t - s < DAY_MS);
  }

  private checkQuota(t: number): 'quota_hourly' | 'quota_daily' | null {
    this.pruneStamps(t);
    if (this.writeStamps.length >= this.maxWritesPerDay) return 'quota_daily';
    const hourCount = this.writeStamps.filter((s) => t - s < HOUR_MS).length;
    if (hourCount >= this.maxWritesPerHour) return 'quota_hourly';
    return null;
  }

  private pushToBuffer(rec: LearningCorpusRecord): void {
    const existingIdx = this.buffer.findIndex((r) => r.recordId === rec.recordId);
    if (existingIdx >= 0) {
      this.buffer[existingIdx] = rec;
    } else {
      this.buffer.push(rec);
      while (this.buffer.length > this.maxMemoryRecords) {
        this.buffer.shift();
      }
    }
  }

  private markFailure(err: unknown): string {
    const msg = err instanceof Error ? err.message : String(err);
    this.writeErrors += 1;
    this.consecutiveErrors += 1;
    this.lastError = msg.slice(0, 200);
    const delay = Math.min(this.backoffMaxMs, this.backoffBaseMs * Math.pow(2, Math.min(this.consecutiveErrors - 1, 8)));
    this.backoffUntilMs = this.now() + delay;
    return msg;
  }

  private markSuccess(t: number): void {
    this.consecutiveErrors = 0;
    this.backoffUntilMs = null;
    this.lastWriteAt = t;
    this.writeStamps.push(t);
  }

  /**
   * 寫入一筆統一學習語料。
   * 永遠安全、不丟例外：配額滿、退避中或後端寫入失敗皆會優雅降級並記統計，絕不影響呼叫端主流程。
   */
  async record(entry: LearningCorpusRecord): Promise<LearningCorpusWriteResult> {
    if (!entry || !entry.recordId || !entry.source) {
      return { ok: false, backend: 'skipped', skippedReason: 'invalid' };
    }

    const t = this.now();
    this.totalCaptured += 1;
    this.totalDecisions += entry.decisions.length;
    this.bySource[entry.source].records += 1;
    this.bySource[entry.source].decisions += entry.decisions.length;
    this.pushToBuffer(entry);

    const quotaHit = this.checkQuota(t);
    if (quotaHit) {
      this.droppedByQuota += 1;
      return { ok: false, backend: 'skipped', skippedReason: quotaHit };
    }

    if (this.backoffUntilMs !== null && t < this.backoffUntilMs) {
      return { ok: false, backend: 'skipped', skippedReason: 'backoff' };
    }

    const backend = this.activeBackend();
    if (backend === 'supabase') {
      try {
        const ev: DbGameEvent = {
          room_id: `CORPUS:${entry.recordId}`.slice(0, 120),
          seq: 0,
          event_type: 'ai_learning_corpus',
          actor_id: entry.source,
          event_data: entry as unknown as Record<string, unknown>,
        };
        const saved = await this.supabaseWriterFn([ev]);
        if (!saved) {
          const msg = this.markFailure(new Error('supabase_write_returned_false'));
          return { ok: false, backend: 'supabase', error: msg };
        }
        this.markSuccess(t);
        return { ok: true, backend: 'supabase' };
      } catch (err) {
        const msg = this.markFailure(err);
        console.warn(`[ai-corpus] supabase write failed (backoff ${this.consecutiveErrors}): ${msg}`);
        return { ok: false, backend: 'supabase', error: msg };
      }
    }

    if (backend === 'github') {
      this.pendingGitHub.push(entry);
      while (this.pendingGitHub.length > this.maxMemoryRecords) {
        this.pendingGitHub.shift();
      }
      if (this.githubFlushDelayMs <= 0) {
        return this.flushGitHubNow();
      }
      this.scheduleGitHubFlush();
      this.markSuccess(t);
      return { ok: true, backend: 'github' };
    }

    // Memory-only mode (no external DB configured)
    this.markSuccess(t);
    return { ok: true, backend: 'memory' };
  }

  private scheduleGitHubFlush(): void {
    if (this.githubFlushTimer) return;
    this.githubFlushTimer = setTimeout(() => {
      this.githubFlushTimer = null;
      void this.flushGitHubNow();
    }, this.githubFlushDelayMs);
    this.githubFlushTimer.unref?.();
  }

  private async flushGitHubNow(): Promise<LearningCorpusWriteResult> {
    const file = this.resolveGitHubFile();
    if (!file || this.pendingGitHub.length === 0) {
      return { ok: true, backend: 'github' };
    }
    const batch = this.pendingGitHub.splice(0, this.pendingGitHub.length);
    try {
      const existing = await file.read();
      const prevRecords: LearningCorpusRecord[] = Array.isArray((existing?.json as GitHubCorpusFileShape | null)?.records)
        ? ((existing!.json as GitHubCorpusFileShape).records)
        : [];
      const mergedMap = new Map<string, LearningCorpusRecord>();
      for (const r of prevRecords) {
        if (r && typeof r.recordId === 'string') mergedMap.set(r.recordId, r);
      }
      for (const r of batch) mergedMap.set(r.recordId, r);
      const merged = [...mergedMap.values()].sort((a, b) => a.capturedAt - b.capturedAt);

      // Trim oldest records until under githubMaxBytes
      let payload: GitHubCorpusFileShape = {
        version: CORPUS_FILE_VERSION,
        savedAt: this.now(),
        records: merged,
      };
      let text = `${JSON.stringify(payload)}\n`;
      while (payload.records.length > 1 && Buffer.byteLength(text, 'utf8') > this.githubMaxBytes) {
        payload = {
          ...payload,
          records: payload.records.slice(Math.max(1, Math.floor(payload.records.length * 0.2))),
        };
        text = `${JSON.stringify(payload)}\n`;
      }

      const res = await file.write(text, `corpus: append ${batch.length} learning record(s)`, existing?.sha ?? null);
      if (!res.ok) {
        // Put batch back for retry on next flush (bounded)
        this.pendingGitHub.unshift(...batch);
        while (this.pendingGitHub.length > this.maxMemoryRecords) this.pendingGitHub.shift();
        const msg = this.markFailure(new Error(res.conflict ? 'github_write_conflict' : 'github_write_failed'));
        return { ok: false, backend: 'github', error: msg };
      }
      this.markSuccess(this.now());
      return { ok: true, backend: 'github' };
    } catch (err) {
      this.pendingGitHub.unshift(...batch);
      while (this.pendingGitHub.length > this.maxMemoryRecords) this.pendingGitHub.shift();
      const msg = this.markFailure(err);
      console.warn(`[ai-corpus] github fallback write failed: ${msg}`);
      return { ok: false, backend: 'github', error: msg };
    }
  }

  /** 關機或測試時立即刷出尚未寫入 GitHub 備援的批次。 */
  async flush(): Promise<void> {
    if (this.githubFlushTimer) {
      clearTimeout(this.githubFlushTimer);
      this.githubFlushTimer = null;
    }
    if (this.githubFlushing) {
      await this.githubFlushing;
      return;
    }
    this.githubFlushing = this.flushGitHubNow().then(() => undefined).finally(() => {
      this.githubFlushing = null;
    });
    await this.githubFlushing;
  }

  /** 唯讀統計介面（供健康檢查、管理端點與每週擬合腳本查詢）。 */
  getStats(): LearningCorpusStats {
    const t = this.now();
    this.pruneStamps(t);
    const writesLastHour = this.writeStamps.filter((s) => t - s < HOUR_MS).length;
    return {
      backend: this.activeBackend(),
      totalCaptured: this.totalCaptured,
      totalDecisions: this.totalDecisions,
      bufferedRecords: this.buffer.length,
      bySource: {
        self_play: { ...this.bySource.self_play },
        practice_table: { ...this.bySource.practice_table },
        ai_room: { ...this.bySource.ai_room },
        sim_group: { ...this.bySource.sim_group },
        spot_quiz: { ...this.bySource.spot_quiz },
      },
      quota: {
        writesLastHour,
        maxWritesPerHour: this.maxWritesPerHour,
        writesLastDay: this.writeStamps.length,
        maxWritesPerDay: this.maxWritesPerDay,
        droppedByQuota: this.droppedByQuota,
      },
      health: {
        writeErrors: this.writeErrors,
        consecutiveErrors: this.consecutiveErrors,
        backoffUntilMs: this.backoffUntilMs,
        lastWriteAt: this.lastWriteAt,
        lastError: this.lastError,
      },
    };
  }

  /** 唯讀匯出目前緩衝區的學習語料（支援依來源／時間／筆數過濾）。 */
  exportSnapshot(opts: LearningCorpusExportOptions = {}): LearningCorpusRecord[] {
    let list = [...this.buffer];
    if (opts.source) list = list.filter((r) => r.source === opts.source);
    if (typeof opts.sinceMs === 'number') list = list.filter((r) => r.capturedAt >= opts.sinceMs!);
    if (typeof opts.limit === 'number' && opts.limit > 0) list = list.slice(-opts.limit);
    return list;
  }
}

// ── Default Singleton & Convenience Exports ─────────────────────────────────

let defaultCorpus: AiLearningCorpusService | null = null;

export function getAiLearningCorpus(): AiLearningCorpusService {
  if (!defaultCorpus) {
    defaultCorpus = new AiLearningCorpusService();
  }
  return defaultCorpus;
}

/** 供測試替換或重設 singleton。 */
export function setAiLearningCorpusForTest(svc: AiLearningCorpusService | null): void {
  defaultCorpus = svc;
}

/** Fire-and-forget 安全寫入（內部捕獲所有錯誤）。 */
export function recordLearningCorpus(entry: LearningCorpusRecord): Promise<LearningCorpusWriteResult> {
  return getAiLearningCorpus().record(entry).catch((err) => ({
    ok: false,
    backend: 'skipped' as const,
    error: err instanceof Error ? err.message : String(err),
  }));
}

export function getLearningCorpusStats(): LearningCorpusStats {
  return getAiLearningCorpus().getStats();
}

export function exportLearningCorpusSnapshot(opts?: LearningCorpusExportOptions): LearningCorpusRecord[] {
  return getAiLearningCorpus().exportSnapshot(opts);
}

export function flushLearningCorpus(): Promise<void> {
  return getAiLearningCorpus().flush();
}

// ── Builders for the 4 Unified Sources ──────────────────────────────────────

function roleTeam(role: Role | null | undefined): 'good' | 'evil' | null {
  if (!role) return null;
  return role === 'merlin' || role === 'percival' || role === 'loyal' ? 'good' : 'evil';
}

function buildSeatMap(room: Room): Map<string, number> {
  const m = new Map<string, number>();
  Object.keys(room.players).forEach((pid, idx) => m.set(pid, idx + 1));
  return m;
}

function buildParticipantsFromRoom(
  room: Room,
  botKnights?: ReadonlyMap<string, string>,
  knightVersion?: string,
): LearningCorpusParticipant[] {
  return Object.entries(room.players).map(([pid, p], idx) => {
    const seat = idx + 1;
    const isBot = p.isBot === true;
    const knightId = isBot ? botKnights?.get(pid) : undefined;
    return {
      seat,
      actorHash: anonymizeActorId(pid, { isBot, seat, knightId }),
      isBot,
      role: p.role ?? null,
      team: p.team === 'good' || p.team === 'evil' ? p.team : roleTeam(p.role),
      ...(knightId ? { knightId } : {}),
      ...(isBot && knightVersion ? { knightVersion } : {}),
    };
  });
}

function buildRoomDecisions(
  room: Room,
  participants: LearningCorpusParticipant[],
  seatMap: Map<string, number>,
  /** 刺殺是伺服器替真人刺客代刺的（超過 5 分鐘未選擇）：不記成那位真人的刺殺決定。 */
  autoAssassination = false,
): LearningCorpusDecision[] {
  const decisions: LearningCorpusDecision[] = [];
  const playerCount = participants.length;
  const partBySeat = new Map(participants.map((p) => [p.seat, p]));
  let seq = 0;

  const completedQuests: Array<'success' | 'fail'> = [];
  const questByRound = new Map((room.questHistory ?? []).map((q) => [q.round, q]));

  let lastRound = 0;
  for (const v of room.voteHistory ?? []) {
    if (v.round > lastRound) {
      if (lastRound > 0) {
        const prevQ = questByRound.get(lastRound);
        if (prevQ) completedQuests.push(prevQ.result);
      }
      lastRound = v.round;
    }

    const leaderSeat = seatMap.get(v.leader) ?? 0;
    const teamSeats = v.team.map((id) => seatMap.get(id) ?? 0).filter((s) => s > 0);
    const leaderPart = partBySeat.get(leaderSeat);

    // 1. Proposal decision
    if (leaderSeat > 0 && leaderPart) {
      seq += 1;
      decisions.push({
        seq,
        round: v.round,
        attempt: v.attempt,
        phase: 'team_select',
        actorSeat: leaderSeat,
        actorHash: leaderPart.actorHash,
        isBot: leaderPart.isBot,
        role: leaderPart.role,
        ...(leaderPart.knightId ? { knightId: leaderPart.knightId } : {}),
        stateSnapshot: {
          playerCount,
          round: v.round,
          attempt: v.attempt,
          questResults: [...completedQuests],
          leaderSeat,
        },
        action: { teamSeats },
      });
    }

    // 2. Team vote decisions
    for (const [pid, approved] of Object.entries(v.votes ?? {})) {
      const voterSeat = seatMap.get(pid) ?? 0;
      const voterPart = partBySeat.get(voterSeat);
      if (voterSeat <= 0 || !voterPart) continue;
      seq += 1;
      decisions.push({
        seq,
        round: v.round,
        attempt: v.attempt,
        phase: 'team_vote',
        actorSeat: voterSeat,
        actorHash: voterPart.actorHash,
        isBot: voterPart.isBot,
        role: voterPart.role,
        ...(voterPart.knightId ? { knightId: voterPart.knightId } : {}),
        stateSnapshot: {
          playerCount,
          round: v.round,
          attempt: v.attempt,
          questResults: [...completedQuests],
          proposedTeamSeats: teamSeats,
          leaderSeat,
        },
        action: { vote: approved },
      });
    }
  }

  // 3. Lake decisions
  for (const lake of room.ladyOfTheLakeHistory ?? []) {
    const holderSeat = seatMap.get(lake.holderId) ?? 0;
    const targetSeat = seatMap.get(lake.targetId) ?? 0;
    const holderPart = partBySeat.get(holderSeat);
    if (holderSeat <= 0 || !holderPart) continue;
    seq += 1;
    decisions.push({
      seq,
      round: lake.round,
      phase: 'lake_target',
      actorSeat: holderSeat,
      actorHash: holderPart.actorHash,
      isBot: holderPart.isBot,
      role: holderPart.role,
      ...(holderPart.knightId ? { knightId: holderPart.knightId } : {}),
      stateSnapshot: { playerCount, round: lake.round },
      action: {
        targetSeat,
        lakeClaim: lake.declared ? (lake.declaredClaim ?? null) : null,
      },
    });
  }

  // 4. Assassination decision（自動代刺不是刺客自己的選擇，不記）
  if (room.assassinTargetId && !autoAssassination) {
    const targetSeat = seatMap.get(room.assassinTargetId) ?? 0;
    const killerPart = participants.find((p) => p.role === 'assassin')
      ?? participants.find((p) => p.role === 'mordred')
      ?? participants.find((p) => p.role === 'morgana');
    if (targetSeat > 0 && killerPart) {
      seq += 1;
      decisions.push({
        seq,
        round: room.currentRound,
        phase: 'assassinate',
        actorSeat: killerPart.seat,
        actorHash: killerPart.actorHash,
        isBot: killerPart.isBot,
        role: killerPart.role,
        ...(killerPart.knightId ? { knightId: killerPart.knightId } : {}),
        stateSnapshot: {
          playerCount,
          round: room.currentRound,
          questResults: (room.questResults ?? []).filter((r): r is 'success' | 'fail' => r !== 'pending'),
        },
        action: { targetSeat },
      });
    }
  }

  return decisions;
}

/** 1. 網站練習台 (`practice_table`) → 統一學習語料。 */
export function buildCorpusFromPracticeGame(
  room: Room,
  session: PracticeSession,
  botKnights?: ReadonlyMap<string, string>,
): LearningCorpusRecord {
  const participants = buildParticipantsFromRoom(room, botKnights);
  const partBySeat = new Map(participants.map((p) => [p.seat, p]));
  const seatMap = buildSeatMap(room);
  const playerCount = participants.length;
  const finalQuests = (room.questResults ?? []).filter((r): r is 'success' | 'fail' => r !== 'pending');

  // 自動代刺（trace source: 'auto'）：不是真人的刺殺決定、也不是機器人的決定 → 兩邊都不記
  const autoAssassination = session.entries.some((e) => e.kind === 'assassinate' && e.source === 'auto');
  // Start with room-level human + bot public decisions, then enrich with traced bot reasons
  const baseDecisions = buildRoomDecisions(room, participants, seatMap, autoAssassination);
  const traceDecisions: LearningCorpusDecision[] = session.entries.filter((e) => e.source !== 'auto').map((e, i) => {
    const p = partBySeat.get(e.botSeat);
    const phaseMap: Record<typeof e.kind, LearningCorpusPhase> = {
      team_propose: 'team_select',
      team_vote: 'team_vote',
      quest_card: 'quest_vote',
      lake_target: 'lake_target',
      lake_declare: 'lake_declare',
      assassinate: 'assassinate',
    };
    return {
      seq: baseDecisions.length + i + 1,
      round: e.round,
      attempt: e.attempt,
      phase: phaseMap[e.kind],
      actorSeat: e.botSeat,
      actorHash: p?.actorHash ?? anonymizeActorId(`bot-${e.botSeat}`, { isBot: true, seat: e.botSeat }),
      isBot: true,
      role: e.botRole,
      ...(p?.knightId ? { knightId: p.knightId } : {}),
      stateSnapshot: {
        playerCount,
        round: e.round,
        attempt: e.attempt,
      },
      action: {
        ...(e.detail.team ? { teamSeats: [...e.detail.team] } : {}),
        ...(typeof e.detail.vote === 'boolean' ? { vote: e.detail.vote } : {}),
        ...(e.detail.card ? { questCard: e.detail.card } : {}),
        ...(typeof e.detail.target === 'number' ? { targetSeat: e.detail.target } : {}),
        ...(e.detail.claim !== undefined ? { lakeClaim: e.detail.claim } : {}),
      },
      reason: sanitizeCorpusText(e.reason),
      ...(e.rule ? { rule: e.rule } : {}),
    };
  });

  // Keep human decisions from baseDecisions + rich bot trace decisions (avoids duplicating bot entries)
  const humanDecisions = baseDecisions.filter((d) => !d.isBot);
  const combined = [...humanDecisions, ...traceDecisions].map((d, idx) => ({ ...d, seq: idx + 1 }));

  return {
    schemaVersion: 1,
    recordId: `practice_table:${room.id}`,
    source: 'practice_table',
    capturedAt: Date.now(),
    playerCount,
    winner: room.evilWins === true ? 'evil' : room.evilWins === false ? 'good' : null,
    endReason: room.endReason,
    refId: safeRoomRef(room.id),
    platform: 'web',
    participants,
    decisions: combined,
    gameSummary: {
      questResults: finalQuests,
      rounds: room.currentRound,
      ladyChainCount: (room.ladyOfTheLakeHistory ?? []).length,
      ...(room.assassinTargetId && seatMap.get(room.assassinTargetId)
        ? { assassinTargetSeat: seatMap.get(room.assassinTargetId) }
        : {}),
      knightLineup: participants.filter((p) => p.isBot && p.knightId).map((p) => p.knightId!),
    },
  };
}

/** 2. 網站一般房間含 AI 補位／AI 騎士 (`ai_room`) → 統一學習語料。 */
export function buildCorpusFromAiRoomGame(
  room: Room,
  botKnights?: ReadonlyMap<string, string>,
  opts: { autoAssassination?: boolean } = {},
): LearningCorpusRecord {
  const participants = buildParticipantsFromRoom(room, botKnights);
  const seatMap = buildSeatMap(room);
  const decisions = buildRoomDecisions(room, participants, seatMap, opts.autoAssassination === true);
  const finalQuests = (room.questResults ?? []).filter((r): r is 'success' | 'fail' => r !== 'pending');
  const refId = safeRoomRef(room.id);

  return {
    schemaVersion: 1,
    recordId: `ai_room:${refId}`,
    source: 'ai_room',
    capturedAt: Date.now(),
    playerCount: participants.length,
    winner: room.evilWins === true ? 'evil' : room.evilWins === false ? 'good' : null,
    endReason: room.endReason,
    refId,
    platform: 'web',
    participants,
    decisions,
    gameSummary: {
      questResults: finalQuests,
      rounds: room.currentRound,
      ladyChainCount: (room.ladyOfTheLakeHistory ?? []).length,
      ...(room.assassinTargetId && seatMap.get(room.assassinTargetId)
        ? { assassinTargetSeat: seatMap.get(room.assassinTargetId) }
        : {}),
      knightLineup: participants.filter((p) => p.isBot && p.knightId).map((p) => p.knightId!),
    },
  };
}

/** 3. 背景 AI 騎士自對弈 (`self_play`) → 統一學習語料。 */
export function buildCorpusFromSelfPlay(input: {
  record: GameRecordV2;
  mode: string;
  knightIds: string[];
  knightVersion: string;
}): LearningCorpusRecord {
  const { record, knightIds, knightVersion } = input;
  const activeSeats = record.playerSeats.filter((s) => s.length > 0);
  const playerCount = activeSeats.length;

  const roleBySeat = new Map<number, Role>();
  const r = record.finalResult.roles;
  if (r.merlin) roleBySeat.set(r.merlin, 'merlin');
  if (r.percival) roleBySeat.set(r.percival, 'percival');
  if (r.assassin) roleBySeat.set(r.assassin, 'assassin');
  if (r.morgana) roleBySeat.set(r.morgana, 'morgana');
  if (r.mordred) roleBySeat.set(r.mordred, 'mordred');
  if (r.oberon) roleBySeat.set(r.oberon, 'oberon');

  const participants: LearningCorpusParticipant[] = activeSeats.map((_, idx) => {
    const seat = idx + 1;
    const role: Role = roleBySeat.get(seat) ?? 'loyal';
    const knightId = knightIds[idx] ?? 'baike';
    return {
      seat,
      actorHash: anonymizeActorId(`sp-${seat}`, { isBot: true, seat, knightId }),
      isBot: true,
      role,
      team: roleTeam(role),
      knightId,
      knightVersion,
    };
  });
  const partBySeat = new Map(participants.map((p) => [p.seat, p]));

  const decisions: LearningCorpusDecision[] = [];
  const completedQuests: Array<'success' | 'fail'> = [];
  let seq = 0;

  for (const m of record.missions) {
    const leaderPart = partBySeat.get(m.leaderSeat);
    if (leaderPart) {
      seq += 1;
      decisions.push({
        seq,
        round: m.round,
        attempt: m.proposalIndex,
        phase: 'team_select',
        actorSeat: m.leaderSeat,
        actorHash: leaderPart.actorHash,
        isBot: true,
        role: leaderPart.role,
        knightId: leaderPart.knightId,
        stateSnapshot: {
          playerCount,
          round: m.round,
          attempt: m.proposalIndex,
          questResults: [...completedQuests],
          leaderSeat: m.leaderSeat,
        },
        action: { teamSeats: [...m.teamSeats] },
      });
    }
    if (Array.isArray(m.votes)) {
      for (let i = 0; i < playerCount; i++) {
        const seat = i + 1;
        const p = partBySeat.get(seat);
        const voteStr = m.votes[i];
        if (!p || (voteStr !== 'approve' && voteStr !== 'reject')) continue;
        seq += 1;
        decisions.push({
          seq,
          round: m.round,
          attempt: m.proposalIndex,
          phase: 'team_vote',
          actorSeat: seat,
          actorHash: p.actorHash,
          isBot: true,
          role: p.role,
          knightId: p.knightId,
          stateSnapshot: {
            playerCount,
            round: m.round,
            attempt: m.proposalIndex,
            questResults: [...completedQuests],
            proposedTeamSeats: [...m.teamSeats],
            leaderSeat: m.leaderSeat,
          },
          action: { vote: voteStr === 'approve' },
        });
      }
    }
    if (m.questResult) {
      completedQuests.push(m.questResult.success ? 'success' : 'fail');
    }
  }

  for (const lake of record.ladyChain ?? []) {
    const holder = partBySeat.get(lake.holderSeat);
    if (!holder) continue;
    seq += 1;
    decisions.push({
      seq,
      round: lake.round,
      phase: 'lake_target',
      actorSeat: lake.holderSeat,
      actorHash: holder.actorHash,
      isBot: true,
      role: holder.role,
      knightId: holder.knightId,
      stateSnapshot: { playerCount, round: lake.round },
      action: {
        targetSeat: lake.targetSeat,
        lakeClaim: lake.declaration === 'good' || lake.declaration === 'evil' ? lake.declaration : null,
      },
    });
  }

  if (typeof record.finalResult.assassinTargetSeat === 'number') {
    const killer = participants.find((p) => p.role === 'assassin')
      ?? participants.find((p) => p.role === 'mordred')
      ?? participants.find((p) => p.role === 'morgana');
    if (killer) {
      seq += 1;
      decisions.push({
        seq,
        round: record.missions.length,
        phase: 'assassinate',
        actorSeat: killer.seat,
        actorHash: killer.actorHash,
        isBot: true,
        role: killer.role,
        knightId: killer.knightId,
        stateSnapshot: {
          playerCount,
          round: record.missions.length,
          questResults: [...completedQuests],
        },
        action: { targetSeat: record.finalResult.assassinTargetSeat },
      });
    }
  }

  return {
    schemaVersion: 1,
    recordId: `self_play:${record.gameId}`,
    source: 'self_play',
    capturedAt: Date.now(),
    playerCount,
    winner: record.finalResult.winnerCamp,
    endReason: record.finalResult.winReason,
    refId: record.gameId,
    platform: 'self_play',
    participants,
    decisions,
    gameSummary: {
      questResults: completedQuests,
      rounds: record.missions.length,
      ladyChainCount: (record.ladyChain ?? []).length,
      assassinTargetSeat: record.finalResult.assassinTargetSeat,
      assassinCorrect: record.finalResult.assassinCorrect,
      knightLineup: [...knightIds],
      knightVersion,
    },
  };
}

/** 4a. 群組模擬瓦單次作答 (`/派` 或 `/刺`) → 統一學習語料。 */
export function buildCorpusFromSimAnswer(input: {
  game: SimGame;
  session: SimSession;
  req: Pick<SimRequest, 'platform' | 'userId'>;
  kind: 'propose' | 'assassinate';
  round: number;
  teamSeats?: number[];
  targetSeat?: number;
  matchedReal?: boolean;
  /** 帳號對照查到的玩家暱稱（站長 2026-12-10）：有就記 `player:<暱稱>`，沒有照舊記雜湊。 */
  player?: string;
  now?: number;
}): LearningCorpusRecord {
  const { game, session, req, kind, round, teamSeats, targetSeat, matchedReal } = input;
  const ts = input.now ?? Date.now();
  const actorHash = simPlayerActor(input.player) ?? anonymizeActorId(req.userId ?? `${req.platform}:anon`, { isBot: false });
  const participants: LearningCorpusParticipant[] = game.seatRoles.map((role, idx) => ({
    seat: idx + 1,
    actorHash: idx + 1 === session.seat ? actorHash : `sim_seat:s${idx + 1}`,
    isBot: false,
    role,
    team: roleTeam(role),
  }));

  const decision: LearningCorpusDecision = {
    seq: 1,
    round,
    phase: kind === 'assassinate' ? 'assassinate' : 'team_select',
    actorSeat: session.seat,
    actorHash,
    isBot: false,
    role: session.role,
    stateSnapshot: {
      playerCount: game.playerCount,
      round,
      cursor: session.cursor,
      gameId: session.gameId,
    },
    action: kind === 'assassinate'
      ? { targetSeat }
      : { teamSeats: teamSeats ? [...teamSeats] : [] },
    ...(typeof matchedReal === 'boolean' ? { matchedReal } : {}),
  };

  return {
    schemaVersion: 1,
    recordId: `sim_group:ans:${session.exerciseId}:${actorHash}:${ts}`,
    source: 'sim_group',
    capturedAt: ts,
    playerCount: game.playerCount,
    winner: game.winner ?? null,
    refId: session.exerciseId,
    platform: req.platform,
    participants,
    decisions: [decision],
    simMeta: {
      exerciseId: session.exerciseId,
      sourceGameId: session.gameId,
      focusSeat: session.seat,
      focusRole: session.role,
      isAssassinExercise: session.assassin === true,
      coAnswerCount: 0,
      eventKind: 'answer',
    },
  };
}

/** 4b. 群組模擬瓦公布 (`/公布`) 完整彙整作答與區間 → 統一學習語料。 */
export function buildCorpusFromSimReveal(input: {
  game: SimGame;
  session: SimSession;
  req: Pick<SimRequest, 'platform'>;
  /** 作答者雜湊（`平台:simIdHash`）→ 帳號對照查到的玩家暱稱（站長 2026-12-10）；查不到回空字串（照舊記雜湊）。 */
  playerOf?: (by: string) => string;
  now?: number;
}): LearningCorpusRecord {
  const { game, session, req } = input;
  const ts = input.now ?? Date.now();
  const actorOf = (by: string | undefined, fallback: string): string => {
    if (!by) return fallback;
    let player: string | undefined;
    try { player = input.playerOf?.(by); } catch { player = undefined; }
    return simPlayerActor(player) ?? `u:${by.slice(-12)}`;
  };
  const participants: LearningCorpusParticipant[] = game.seatRoles.map((role, idx) => ({
    seat: idx + 1,
    actorHash: `sim_seat:s${idx + 1}`,
    isBot: false,
    role,
    team: roleTeam(role),
  }));

  const decisions: LearningCorpusDecision[] = [];
  let seq = 0;
  let coAnswerCount = 0;

  for (const [decIdx, answerList] of session.answers.entries()) {
    const proposal = game.proposals[decIdx];
    const round = proposal?.round ?? 1;
    for (const a of answerList) {
      if (a.coAnswer) coAnswerCount += 1;
      seq += 1;
      const actorHash = actorOf(a.by, 'u:sim-anon');
      decisions.push({
        seq,
        round,
        phase: 'team_select',
        actorSeat: session.seat,
        actorHash,
        isBot: false,
        role: session.role,
        stateSnapshot: {
          playerCount: game.playerCount,
          round,
          cursor: session.cursor,
          gameId: session.gameId,
        },
        action: { teamSeats: [...a.team] },
      });
    }
  }

  for (const k of session.kills ?? []) {
    if (k.coAnswer) coAnswerCount += 1;
    seq += 1;
    const actorHash = actorOf(k.by, 'u:sim-anon');
    decisions.push({
      seq,
      round: game.quests?.length || 5,
      phase: 'assassinate',
      actorSeat: session.seat,
      actorHash,
      isBot: false,
      role: session.role,
      stateSnapshot: {
        playerCount: game.playerCount,
        round: game.quests?.length || 5,
        cursor: session.cursor,
        gameId: session.gameId,
      },
      action: { targetSeat: k.target },
    });
  }

  if (session.interval && session.interval.length > 0) {
    seq += 1;
    decisions.push({
      seq,
      round: game.proposals[session.decision]?.round ?? 1,
      phase: 'interval',
      actorSeat: session.seat,
      actorHash: actorOf(session.userKey, 'u:sim-owner'),
      isBot: false,
      role: session.role,
      stateSnapshot: {
        playerCount: game.playerCount,
        round: game.proposals[session.decision]?.round ?? 1,
        cursor: session.cursor,
        gameId: session.gameId,
      },
      action: {
        intervalGroups: session.interval.map((g) => ({
          seats: [...g.seats],
          min: g.min,
          max: g.max,
        })),
      },
    });
  }

  return {
    schemaVersion: 1,
    recordId: `sim_group:rev:${session.exerciseId}:${ts}`,
    source: 'sim_group',
    capturedAt: ts,
    playerCount: game.playerCount,
    winner: game.winner ?? null,
    refId: session.exerciseId,
    platform: req.platform,
    participants,
    decisions,
    simMeta: {
      exerciseId: session.exerciseId,
      sourceGameId: session.gameId,
      focusSeat: session.seat,
      focusRole: session.role,
      isAssassinExercise: session.assassin === true,
      coAnswerCount,
      eventKind: 'reveal',
    },
  };
}


/** 5. 出題學思考 (`spot_quiz`) → 統一學習語料（嚴格去個資：只存結構化決策與白名單標籤，絕不存入理由原文）。 */
export function buildCorpusFromSpotQuiz(input: {
  answerId: string;
  questionId: string;
  uid: string;
  knightId?: string | null;
  playerCount: number;
  round: number;
  attempt?: number;
  seat: number;
  role: Role;
  phase: LearningCorpusPhase;
  questResults?: Array<'success' | 'fail'>;
  proposedTeamSeats?: number[];
  leaderSeat?: number;
  action: LearningCorpusAction;
  tags?: readonly string[];
  matchedKnight?: boolean;
  matchedReal?: boolean;
  now?: number;
}): LearningCorpusRecord {
  const ts = input.now ?? Date.now();
  const actorHash = anonymizeActorId(input.uid, { isBot: false });
  const cleanTags = (input.tags ?? []).filter((t) => typeof t === 'string' && t.trim().length > 0);

  const participant: LearningCorpusParticipant = {
    seat: input.seat,
    actorHash,
    isBot: false,
    role: input.role,
    team: roleTeam(input.role),
    ...(input.knightId ? { knightId: input.knightId } : {}),
  };

  const decision: LearningCorpusDecision = {
    seq: 1,
    round: input.round,
    ...(typeof input.attempt === 'number' ? { attempt: input.attempt } : {}),
    phase: input.phase,
    actorSeat: input.seat,
    actorHash,
    isBot: false,
    role: input.role,
    ...(input.knightId ? { knightId: input.knightId } : {}),
    stateSnapshot: {
      playerCount: input.playerCount,
      round: input.round,
      ...(typeof input.attempt === 'number' ? { attempt: input.attempt } : {}),
      ...(input.questResults ? { questResults: [...input.questResults] } : {}),
      ...(input.proposedTeamSeats ? { proposedTeamSeats: [...input.proposedTeamSeats] } : {}),
      ...(typeof input.leaderSeat === 'number' ? { leaderSeat: input.leaderSeat } : {}),
    },
    action: input.action,
    ...(cleanTags.length > 0 ? { tags: cleanTags } : {}),
    ...(typeof input.matchedKnight === 'boolean' ? { matchedKnight: input.matchedKnight } : {}),
    ...(typeof input.matchedReal === 'boolean' ? { matchedReal: input.matchedReal } : {}),
  };

  return {
    schemaVersion: 1,
    recordId: `spot_quiz:${input.answerId}`,
    source: 'spot_quiz',
    capturedAt: ts,
    playerCount: input.playerCount,
    winner: null,
    refId: `sq:${input.questionId}`,
    platform: 'web',
    participants: [participant],
    decisions: [decision],
  };
}
