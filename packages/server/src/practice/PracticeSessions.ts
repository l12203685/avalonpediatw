/**
 * In-memory registry of practice rooms (網站「與機器人練習」).
 *
 * Holds, per practice room: the owner, the chosen seat/role, the bot
 * decision trace (server-side only until the game ends), activity
 * timestamps for cleanup, and the per-room 「這步怪怪的」 rate limit.
 * Nothing here is persisted — a restart simply forgets practice rooms (finished games are kept
 * separately in 「我的練習局」, practice/PracticeHistoryStore.ts).
 */
import type { PracticeDecisionKind, PracticeOptions, PracticeTraceEntry } from './types';
import type { PracticeExploitFlag } from './exploitFlags';
import type { PracticeExploitRow } from './PracticeExploitReport';
import type { PracticeDuoInfo } from './duo';

/**
 * 練習局「被針對」回報（2026-11-26）：局結束時記下這局的結果與自動標記，等玩家回答／略過，
 * 或房間清掉時（被標記但沒回答）寫一列。回答後有追問時先放在 `pending`，等追問答了／略過、
 * 10 分鐘到了、或房間清掉才寫（同一列）。
 */
export interface PracticeExploitPending {
  source: 'end-card' | 'whole-game';
  choices: PracticeExploitRow['choices'];
  text: string;
  followUpQuestion: string;
  /** 收到回答的時間（epoch ms）。 */
  at: number;
}

export interface PracticeExploitState {
  /** 結果、玩家座位／角色（局結束時固定）。 */
  base: Pick<PracticeExploitRow, 'traceId' | 'humanSeat' | 'humanRole' | 'humanTeam' | 'winner' | 'endReason'>;
  flags: PracticeExploitFlag[];
  /** 題目顯示過（只算一次）。 */
  shown: boolean;
  /** 局後那一題已經回答或略過。 */
  endCardDone: boolean;
  /** 已經有一列帶著自動標記寫出去（或排著要寫），清掉房間時就不用再寫「沒回答」那列。 */
  flagsRecorded: boolean;
  /** 等追問的回答。 */
  pending: PracticeExploitPending | null;
  /** 「整局回饋（不限某一步）」收了幾則。 */
  wholeGameCount: number;
}

export const PRACTICE_LIMITS = Object.freeze({
  /** Ended practice rooms stay reviewable this long, then are removed. */
  endedTtlMs: 30 * 60 * 1000,
  /**
   * In-progress practice rooms whose human player(s) are all DISCONNECTED are removed after this long
   * (counted from the moment they dropped / last acted, whichever is later).
   */
  idleTtlMs: 30 * 60 * 1000,
  /**
   * 玩家還連線著（只是想很久、沒送任何事件）的練習房不算閒置；但連線中卻超過這麼久完全沒動作，
   * 還是清掉，免得永遠不清（站長 2026-12-08：停在強制第 5 派想了 30 分鐘就被清掉的問題）。
   */
  connectedIdleMaxMs: 6 * 60 * 60 * 1000,
  /** At most this many flags per practice room. */
  maxFlagsPerRoom: 30,
  /** Minimum gap between two flags in the same room. */
  minFlagIntervalMs: 2000,
  /** Flag note length cap (characters). */
  maxNoteChars: 500,
  /** Safety cap on trace length (a 5-round game has ~150 bot decisions). */
  maxEntries: 2000,
  /** Server-wide cap on practice rooms that exist at the same time. */
  maxConcurrentRooms: 50,
  /** Server-wide cap on flags written to the report sheet per rolling hour. */
  maxFlagsPerHour: 100,
  /** Per-player cap on flags per rolling 24 hours (all their practice rooms). */
  maxFlagsPerUserPerDay: 200,
});

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface PracticeSession {
  roomId: string;
  ownerId: string;
  options: PracticeOptions;
  /**
   * Bot player ids seated at creation. Kept here (not only in the room) so
   * disposal frees their agents even when the room itself is already gone.
   */
  botIds: string[];
  createdAt: number;
  lastActivityAt: number;
  /** 清理掃描最後一次看到真人還連線的時間（真人斷線後的閒置計時從這裡或最後動作起算）。 */
  lastOnlineAt?: number;
  endedAt: number | null;
  entries: PracticeTraceEntry[];
  flaggedEntryIds: Set<number>;
  lastFlagAt: number;
  /** 局結束後才有（練習局「被針對」回報）。 */
  exploit: PracticeExploitState | null;
  /** 這局的決策已經寫進「練習決策紀錄」（一局只寫一次）。 */
  exploitDecisionsWritten: boolean;
  /**
   * 「我的練習局」的讀取碼（局結束時產生；practice/PracticeHistoryStore.ts）。只在這裡和玩家手上，試算表只存雜湊。
   * 舊的存檔（伺服器更新前）沒有。
   */
  historyToken?: string;
  /**
   * 雙人瓦（practice/duo.ts）：第二位真人、兩邊各帶哪一位騎士、對方的回報與讀取碼。一般練習房沒有。
   * 房主（ownerId）的回報照樣在 `flaggedEntryIds`；對方的在 `duo.guestFlagged`。
   */
  duo?: PracticeDuoInfo;
}

/** 這間房的真人（雙人瓦兩位；一般練習房一位）。 */
export function practiceHumans(s: Pick<PracticeSession, 'ownerId' | 'duo'>): string[] {
  return s.duo ? [s.ownerId, s.duo.guestId] : [s.ownerId];
}

/** 這位是這間房的真人嗎（代打之後就不算了）。 */
export function isPracticeHuman(s: Pick<PracticeSession, 'ownerId' | 'duo'>, uid: string | undefined | null): boolean {
  if (!uid) return false;
  if (s.duo?.replaced.includes(uid)) return false;
  return practiceHumans(s).includes(uid);
}

/** 這位真人回報過哪幾步。 */
export function flaggedFor(s: Pick<PracticeSession, 'ownerId' | 'duo' | 'flaggedEntryIds'>, uid: string | undefined): number[] {
  if (s.duo && uid === s.duo.guestId) return [...s.duo.guestFlagged];
  return [...s.flaggedEntryIds];
}

export type NewTraceEntry = Omit<PracticeTraceEntry, 'id' | 'at'>;

export type FlagCheck =
  | { ok: true; entry: PracticeTraceEntry }
  | { ok: false; error: string };

interface FlagStamp {
  at: number;
  ownerId: string;
  roomId: string;
  entryId: number;
}

export class PracticeSessions {
  private readonly sessions = new Map<string, PracticeSession>();
  /** Flags written in the last 24 h, across every practice room (quota). */
  private flagStamps: FlagStamp[] = [];

  constructor(private readonly now: () => number = Date.now) {}

  create(roomId: string, ownerId: string, options: PracticeOptions, botIds: readonly string[] = []): PracticeSession {
    const t = this.now();
    const session: PracticeSession = {
      roomId,
      ownerId,
      options: { ...options },
      botIds: [...botIds],
      createdAt: t,
      lastActivityAt: t,
      endedAt: null,
      entries: [],
      flaggedEntryIds: new Set(),
      lastFlagAt: 0,
      exploit: null,
      exploitDecisionsWritten: false,
    };
    this.sessions.set(roomId, session);
    return session;
  }

  /** 伺服器更新後讀回來的一間（socket/liveSnapshot.ts）；已經有同一間 → 不動，回 false。 */
  restore(session: PracticeSession): boolean {
    if (this.sessions.has(session.roomId)) return false;
    this.sessions.set(session.roomId, {
      ...session,
      options: { ...session.options },
      botIds: [...session.botIds],
      entries: [...session.entries],
      flaggedEntryIds: new Set(session.flaggedEntryIds),
      ...(session.duo ? {
        duo: {
          ...session.duo,
          hostBots: [...session.duo.hostBots],
          guestBots: [...session.duo.guestBots],
          guestFlagged: [...session.duo.guestFlagged],
          away: [...session.duo.away],
          replaced: [...session.duo.replaced],
        },
      } : {}),
    });
    return true;
  }

  has(roomId: string | undefined | null): boolean {
    return typeof roomId === 'string' && this.sessions.has(roomId);
  }

  get(roomId: string): PracticeSession | undefined {
    return this.sessions.get(roomId);
  }

  /** Whether another practice room may be created (server-wide cap). */
  isFull(): boolean {
    return this.sessions.size >= PRACTICE_LIMITS.maxConcurrentRooms;
  }

  /** The ended practice room whose game finished first (evicted when full). */
  oldestEnded(): string | undefined {
    let best: PracticeSession | undefined;
    for (const s of this.sessions.values()) {
      if (s.endedAt === null) continue;
      if (!best || (best.endedAt ?? 0) > s.endedAt) best = s;
    }
    return best?.roomId;
  }

  /** Practice rooms owned by `ownerId` (normally zero or one). */
  findByOwner(ownerId: string): PracticeSession[] {
    return [...this.sessions.values()].filter((s) => s.ownerId === ownerId);
  }

  touch(roomId: string): void {
    const s = this.sessions.get(roomId);
    if (s) s.lastActivityAt = this.now();
  }

  /** Append one bot decision; returns null when the room is unknown, ended or full. */
  record(roomId: string, entry: NewTraceEntry): PracticeTraceEntry | null {
    const s = this.sessions.get(roomId);
    if (!s || s.endedAt !== null || s.entries.length >= PRACTICE_LIMITS.maxEntries) return null;
    const full: PracticeTraceEntry = { ...entry, id: s.entries.length + 1, at: this.now() };
    s.entries.push(full);
    return full;
  }

  /** Mark the game over; true only the first time (callers emit the trace once). */
  markEnded(roomId: string): boolean {
    const s = this.sessions.get(roomId);
    if (!s || s.endedAt !== null) return false;
    s.endedAt = this.now();
    s.lastActivityAt = s.endedAt;
    return true;
  }

  /** 還能回報幾步（雙人瓦：`uid` 那一位自己的）。 */
  flagsLeft(roomId: string, uid?: string): number {
    const s = this.sessions.get(roomId);
    if (!s) return 0;
    return Math.max(0, PRACTICE_LIMITS.maxFlagsPerRoom - flaggedFor(s, uid ?? s.ownerId).length);
  }

  /** Validate a 「這步怪怪的」 request without consuming the quota. */
  checkFlag(roomId: string, entryId: unknown, requesterId: string | undefined): FlagCheck {
    const s = this.sessions.get(roomId);
    if (!s) return { ok: false, error: '找不到這個練習房（可能已逾時清除）' };
    if (!requesterId || !practiceHumans(s).includes(requesterId)) return { ok: false, error: '只有練習房的玩家可以回報' };
    if (s.endedAt === null) return { ok: false, error: '對局結束後才能回報' };
    const id = typeof entryId === 'number' ? entryId : Number(entryId);
    const entry = Number.isInteger(id) ? s.entries.find((e) => e.id === id) : undefined;
    if (!entry) return { ok: false, error: '找不到這一步' };
    const mine = flaggedFor(s, requesterId);
    if (mine.includes(entry.id)) return { ok: false, error: '這一步已經回報過了' };
    if (mine.length >= PRACTICE_LIMITS.maxFlagsPerRoom) {
      return { ok: false, error: `每局最多回報 ${PRACTICE_LIMITS.maxFlagsPerRoom} 步` };
    }
    if (this.now() - s.lastFlagAt < PRACTICE_LIMITS.minFlagIntervalMs) {
      return { ok: false, error: '回報太快了，請稍等一下再送' };
    }
    const quota = this.quotaError(requesterId);
    if (quota) return { ok: false, error: quota };
    return { ok: true, entry };
  }

  /**
   * 全伺服器每小時、每人每天的回報上限（「我的練習局」裡已經清掉的局也算同一套）。null = 還可以送。
   */
  quotaError(ownerId: string): string | null {
    const t = this.now();
    this.flagStamps = this.flagStamps.filter((f) => t - f.at < DAY_MS);
    if (this.flagStamps.filter((f) => t - f.at < HOUR_MS).length >= PRACTICE_LIMITS.maxFlagsPerHour) {
      return '這一小時的回報已達上限，請稍後再送';
    }
    if (this.flagStamps.filter((f) => f.ownerId === ownerId).length >= PRACTICE_LIMITS.maxFlagsPerUserPerDay) {
      return `每人每天最多回報 ${PRACTICE_LIMITS.maxFlagsPerUserPerDay} 步`;
    }
    return null;
  }

  /** 已經清掉的局（「我的練習局」）的一則回報算進上限；寫失敗用 `releaseFlag(roomId, entryId)` 還回去。 */
  stampStoredFlag(ownerId: string, roomId: string, entryId: number): void {
    this.flagStamps.push({ at: this.now(), ownerId, roomId, entryId });
  }

  /** Reserve the flag slot (call before the async write; undo with `releaseFlag`). */
  commitFlag(roomId: string, entryId: number, uid?: string): void {
    const s = this.sessions.get(roomId);
    if (!s) return;
    const who = uid ?? s.ownerId;
    if (s.duo && who === s.duo.guestId) {
      if (!s.duo.guestFlagged.includes(entryId)) s.duo.guestFlagged.push(entryId);
    } else {
      s.flaggedEntryIds.add(entryId);
    }
    s.lastFlagAt = this.now();
    s.lastActivityAt = s.lastFlagAt;
    this.flagStamps.push({ at: s.lastFlagAt, ownerId: who, roomId, entryId });
  }

  /** Give the slot back when the write failed, so the player can retry. */
  releaseFlag(roomId: string, entryId: number, uid?: string): void {
    const s = this.sessions.get(roomId);
    if (s?.duo && uid === s.duo.guestId) s.duo.guestFlagged = s.duo.guestFlagged.filter((id) => id !== entryId);
    else s?.flaggedEntryIds.delete(entryId);
    this.flagStamps = this.flagStamps.filter((f) => !(f.roomId === roomId && f.entryId === entryId && (!uid || f.ownerId === uid)));
  }

  delete(roomId: string): void {
    this.sessions.delete(roomId);
  }

  /** Room ids whose TTL has passed (ended too long ago, or idle too long). */
  expired(isHumanOnline: (session: PracticeSession) => boolean = () => false): string[] {
    const t = this.now();
    const out: string[] = [];
    for (const s of this.sessions.values()) {
      if (s.endedAt !== null) {
        if (t - s.endedAt > PRACTICE_LIMITS.endedTtlMs) out.push(s.roomId);
      } else if (isHumanOnline(s)) {
        // 真人還連線：不算閒置（想很久不會送事件）；計時從他斷線那一刻起算。只設一個很長的總上限。
        s.lastOnlineAt = t;
        if (t - s.lastActivityAt > PRACTICE_LIMITS.connectedIdleMaxMs) out.push(s.roomId);
      } else if (t - Math.max(s.lastActivityAt, s.lastOnlineAt ?? 0) > PRACTICE_LIMITS.idleTtlMs) {
        out.push(s.roomId);
      }
    }
    return out;
  }

  size(): number {
    return this.sessions.size;
  }

  /** Every practice room id (sweep checks the room still exists). */
  roomIds(): string[] {
    return [...this.sessions.keys()];
  }

  /** Count of traced decisions of one kind (tests / smoke). */
  countKind(roomId: string, kind: PracticeDecisionKind): number {
    return this.sessions.get(roomId)?.entries.filter((e) => e.kind === kind).length ?? 0;
  }
}

/** Strip control characters and cap length; never logged. */
export function sanitizeFlagNote(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  return cleaned.slice(0, PRACTICE_LIMITS.maxNoteChars);
}
