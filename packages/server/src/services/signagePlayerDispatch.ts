import { resolveKnightRef } from '../arena/knights';
import { REFUSAL_BLOCK_MS, fetchRefusals, roomRefusedAt } from './seatFillerRefusals';
/**
 * 補位機器人（signage-cloud seat filler, 2026-11-03）— dispatch service.
 *
 * Players ask the bot (Discord /機器人補位, LINE /補位, or the website form
 * POST /api/seat-filler — routes/seatFiller.ts, 2026-11-19) to put our signage-cloud
 * seat-filler bot into a game room for testing. The bot itself runs in a GitHub
 * Actions workflow (`.github/workflows/signage-player.yml`, workflow_dispatch
 * inputs `room` (房號或房間描述), `password`, `bots` 1–9; 局數不限、房內有人說「離開」
 * 就走 — Edward 2026-11-04); this module only validates the request, applies the
 * abuse limits and POSTs the workflow_dispatch:
 *
 *   POST https://api.github.com/repos/{repo}/actions/workflows/{file}/dispatches
 *   { ref: 'main', inputs: { room: 'Room-1460', bots: '9', password: '…' } }
 *
 * Env (read on every call, so a Render env change + restart is all it takes):
 *   GITHUB_DISPATCH_TOKEN    fine-grained PAT, this repo only, Actions: Read and write.
 *                            Unset → the commands answer "not configured yet". Never logged.
 *   SIGNAGE_PLAYER_WORKFLOW  workflow file name (default signage-player.yml)
 *   GITHUB_DISPATCH_REPO     owner/repo (default l12203685/avalonpediatw)
 *   GITHUB_API_BASE          API base (default https://api.github.com; shared with GitHubGameArchive)
 *
 * Limits (in memory, per process — Render runs one instance):
 *   - global cooldown: one dispatch per 3 minutes;
 *   - at most 10 dispatches per Taipei (+08) calendar day;
 *   - the same room again within 15 minutes is rejected;
 *   - a room where players declined AI騎士 in the last 24 hours is not dispatched again
 *     (站長 2026-12-02：「然後注意有沒有被拒絕 有的話一樣詢問場上 只要有人反應不希望AI騎士加入就退出」;
 *     the bot leaves on any objection and leaves a note in the Actions cache names — services/seatFillerRefusals.ts.
 *     The process-wide singleton looks it up with the same token; SEAT_FILLER_REFUSAL_CHECK=off skips it;
 *     no answer from GitHub = no record, dispatch as usual).
 * A slot is reserved before the request (two commands can arrive together) and
 * given back when GitHub answers with an error status, so a misconfiguration
 * never eats the day's quota. A network error / timeout keeps the slot: GitHub
 * may have accepted the dispatch, and a second bot in the same room is worse
 * than a short wait.
 *
 * Logs carry status codes and fixed words only — no user names, no message
 * text, no token (same rule as bots/feedback/service.ts describeError).
 *
 * docs/BOT_SETUP.md「補位機器人」.
 */

export const SEAT_FILLER_DEFAULTS = {
  workflow: 'signage-player.yml',
  repo: 'l12203685/avalonpediatw',
  apiBase: 'https://api.github.com',
  ref: 'main',
} as const;

export interface SeatFillerLimits {
  /** Minimum gap between two dispatches, any room (ms). */
  cooldownMs: number;
  /** Dispatches per Taipei calendar day. */
  dailyMax: number;
  /** The same room cannot be dispatched again within this window (ms). */
  sameRoomMs: number;
}

export const SEAT_FILLER_LIMITS: SeatFillerLimits = {
  cooldownMs: 3 * 60 * 1000,
  dailyMax: 10,
  sameRoomMs: 15 * 60 * 1000,
};

/**
 * 一次派幾個百科AI（Edward 2026-11-04「一次補滿缺位」：「補滿」= 9，坐到 10 人為止）。
 * 站長 2026-12-02「不是 補滿的功能還是要維持 我是指主動加入局內 最多自動加一隻」：玩家叫的照舊 1–9；
 * 「最多一隻」只管每晚主動加入（signage-player.yml 每晚規則，scripts/signagePlayer.ts --auto-join）。
 */
export const SEAT_FILLER_BOTS = { min: 1, max: 9, default: 1 } as const;

/** GitHub request timeout: LINE answers after this call, and its webhook must return promptly. */
export const SEAT_FILLER_DISPATCH_TIMEOUT_MS = 8000;

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Same-room key: room numbers and description pieces, case-folded. */
function roomKey(room: string): string {
  return room.normalize('NFKC').trim().toLowerCase();
}

// ─── Parsing ─────────────────────────────────────────────────────────────

export interface SeatFillerRequest {
  /** Canonical room name ("Room-1460") or a piece of the room description (房間內看不到房號). */
  room: string;
  /** `room` is a description piece, not a room number. */
  byTitle: boolean;
  /** How many 百科AI to send (1–9; 9 = fill the room to 10). */
  bots: number;
  /** Private-room password ('' = none). Sent to the workflow only; never logged or echoed. */
  password: string;
  /** Optional knight roster IDs (length <= bots; empty = default AI騎士_百科). */
  knights: string[];
}

export type SeatFillerParseError = 'usage' | 'room' | 'bots' | 'password' | 'knight';

export type SeatFillerParse =
  | { ok: true; request: SeatFillerRequest }
  | { ok: false; error: SeatFillerParseError };

/**
 * "Room-1460" / "room-1460" / "ROOM-1460" / "1460" → "Room-1460"; anything
 * else → null. Full-width characters are folded first (ＲＯＯＭ－１４６０ from a
 * phone IME). Digits are kept as typed (1–6 of them).
 */
export function normalizeRoom(raw: string | null | undefined): string | null {
  const t = (raw ?? '').normalize('NFKC').trim();
  const m = /^(?:room-)?(\d{1,6})$/i.exec(t);
  return m ? `Room-${m[1]}` : null;
}

/**
 * A room description piece: 1–40 characters after NFKC, no line breaks or shell/quote characters
 * (the workflow passes it as one argument). null when unusable.
 */
export function normalizeRoomTitle(raw: string | null | undefined): string | null {
  const t = (raw ?? '').normalize('NFKC').trim();
  if (!t || t.length > 40 || /[\r\n"`$\\]/u.test(t)) return null;
  return t;
}

/** "補滿"／"滿"／"fill" → 9; "3"／"3人"／"3個" → 3 (1–9); empty → 1; anything else → null. */
export function parseBots(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return SEAT_FILLER_BOTS.default;
  const t = typeof raw === 'number' ? String(raw) : raw.normalize('NFKC').trim().replace(/[人個隻位]$/u, '').trim();
  if (t === '') return SEAT_FILLER_BOTS.default;
  if (/^(?:補滿|滿|fill|full)$/iu.test(t)) return SEAT_FILLER_BOTS.max;
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= SEAT_FILLER_BOTS.min && n <= SEAT_FILLER_BOTS.max ? n : null;
}

/** A private-room password: 1–32 visible characters, no spaces / quotes / shell characters; empty → ''. */
export function parsePassword(raw: string | null | undefined): string | null {
  const t = (raw ?? '').normalize('NFKC').trim();
  if (!t) return '';
  return /^[^\s"'`$\\]{1,32}$/u.test(t) ? t : null;
}

/**
 * Parse optional knight list (comma / 、 / slash separated string or string[], up to `maxCount` entries).
 * Empty -> []; any unknown ref or count > maxCount -> null.
 */
export function parseKnights(
  raw: string | readonly string[] | null | undefined,
  maxCount: number,
): string[] | null {
  if (raw === null || raw === undefined) return [];
  const tokens = (Array.isArray(raw) ? raw : String(raw).split(/[,，、/]+/u))
    .map((x) => String(x).normalize('NFKC').trim())
    .filter(Boolean);
  if (tokens.length === 0) return [];
  if (tokens.length > maxCount) return null;
  const out: string[] = [];
  for (const tok of tokens) {
    const id = resolveKnightRef(tok);
    if (!id) return null;
    out.push(id);
  }
  return out;
}

/** Validate room (number or description) + bots + password + optional knights. */
export function parseSeatFillerArgs(
  roomRaw: string | null | undefined,
  botsRaw?: string | number | null,
  passwordRaw?: string | null,
  knightsRaw?: string | readonly string[] | null,
): SeatFillerParse {
  if (!(roomRaw ?? '').trim()) return { ok: false, error: 'usage' };
  const room = normalizeRoom(roomRaw);
  const title = room ? null : normalizeRoomTitle(roomRaw);
  if (!room && !title) return { ok: false, error: 'room' };
  const bots = parseBots(botsRaw);
  if (bots === null) return { ok: false, error: 'bots' };
  const password = parsePassword(passwordRaw);
  if (password === null) return { ok: false, error: 'password' };
  const knights = parseKnights(knightsRaw, bots);
  if (knights === null) return { ok: false, error: 'knight' };
  return { ok: true, request: { room: room ?? (title as string), byTitle: !room, bots, password, knights } };
}

// ─── Dispatch ────────────────────────────────────────────────────────────

export type SeatFillerOutcome =
  | { kind: 'dispatched'; room: string; bots: number; knights?: string[] }
  | { kind: 'not_configured' }
  | { kind: 'cooldown'; retryAfterMs: number }
  | { kind: 'daily_cap'; max: number }
  | { kind: 'duplicate_room'; room: string; retryAfterMs: number }
  /** Players in this room declined AI騎士 within the last 24 hours (seatFillerRefusals.ts). */
  | { kind: 'refused_room'; room: string; retryAfterMs: number }
  /** status null = no HTTP answer (network error / timeout). */
  | { kind: 'github_error'; status: number | null };

export type SeatFillerRejection = Exclude<SeatFillerOutcome, { kind: 'dispatched' } | { kind: 'github_error' }>;

type FetchLike = (url: string, init: {
  method: string;
  headers: Record<string, string>;
  body: string;
  signal?: AbortSignal;
}) => Promise<{ status: number; ok: boolean }>;

export interface SeatFillerDispatcherOptions {
  fetch?: FetchLike;
  now?: () => number;
  /** Env source, read per call (tests pass a plain object). */
  env?: () => NodeJS.ProcessEnv;
  limits?: Partial<SeatFillerLimits>;
  timeoutMs?: number;
  /** Receives fixed words and status codes only. */
  logger?: { info: (msg: string) => void; warn: (msg: string) => void };
  /**
   * Look up the 24-hour refusal notes before dispatching (seatFillerRefusals.ts). Off by default (tests);
   * the process-wide singleton turns it on. `refusalFetch` defaults to the global fetch.
   */
  refusalCheck?: boolean;
  refusalFetch?: Parameters<typeof fetchRefusals>[0]['fetch'];
}

interface DispatchTarget {
  url: string;
  token: string;
}

/** Taipei calendar day of an epoch-ms instant, e.g. "2026-11-03". */
export function taipeiDayKey(ms: number): string {
  return new Date(ms + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);
}

export class SignagePlayerDispatcher {
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;
  private readonly env: () => NodeJS.ProcessEnv;
  private readonly limits: SeatFillerLimits;
  private readonly timeoutMs: number;
  private readonly logger: NonNullable<SeatFillerDispatcherOptions['logger']>;
  private readonly refusalCheck: boolean;
  private readonly refusalFetch: SeatFillerDispatcherOptions['refusalFetch'];

  /** Epoch ms of the latest dispatch (reserved or sent). */
  private lastAt: number | null = null;
  private day = '';
  private dayCount = 0;
  /** Room → epoch ms of its latest dispatch. */
  private readonly roomAt = new Map<string, number>();

  constructor(opts: SeatFillerDispatcherOptions = {}) {
    this.fetchFn = opts.fetch ?? ((url, init) => fetch(url, init));
    this.now = opts.now ?? Date.now;
    this.env = opts.env ?? (() => process.env);
    this.limits = { ...SEAT_FILLER_LIMITS, ...opts.limits };
    this.timeoutMs = opts.timeoutMs ?? SEAT_FILLER_DISPATCH_TIMEOUT_MS;
    this.logger = opts.logger ?? {
      info: (m): void => console.log(`[seat-filler] ${m}`),
      warn: (m): void => console.warn(`[seat-filler] ${m}`),
    };
    this.refusalCheck = opts.refusalCheck ?? false;
    this.refusalFetch = opts.refusalFetch;
  }

  /** True when a token is set (repo / workflow fall back to their defaults). */
  isConfigured(): boolean {
    return this.target() !== null;
  }

  /**
   * Why `req` would be refused right now, or null when it would be sent.
   * Order: not configured → daily cap → same room → global cooldown.
   */
  check(req: SeatFillerRequest): SeatFillerRejection | null {
    if (!this.target()) return { kind: 'not_configured' };
    const now = this.now();
    if (this.countToday(now) >= this.limits.dailyMax) return { kind: 'daily_cap', max: this.limits.dailyMax };
    const roomLast = this.roomAt.get(roomKey(req.room));
    if (roomLast !== undefined && now - roomLast < this.limits.sameRoomMs) {
      return { kind: 'duplicate_room', room: req.room, retryAfterMs: this.limits.sameRoomMs - (now - roomLast) };
    }
    if (this.lastAt !== null && now - this.lastAt < this.limits.cooldownMs) {
      return { kind: 'cooldown', retryAfterMs: this.limits.cooldownMs - (now - this.lastAt) };
    }
    return null;
  }

  /** Validate limits, reserve a slot, POST the workflow_dispatch. Never throws. */
  async dispatch(req: SeatFillerRequest): Promise<SeatFillerOutcome> {
    const rejected = this.check(req);
    if (rejected) {
      if (rejected.kind !== 'not_configured') this.logger.info(`refused (${rejected.kind})`);
      else this.logger.warn('refused (GITHUB_DISPATCH_TOKEN not set)');
      return rejected;
    }
    const declined = await this.declinedRecently(req.room);
    if (declined) return declined;
    // The lookup awaited: another command may have taken the slot meanwhile.
    const again = this.check(req);
    if (again) {
      this.logger.info(`refused (${again.kind})`);
      return again;
    }
    const target = this.target() as DispatchTarget;
    const at = this.now();
    const undo = this.reserve(roomKey(req.room), at);

    let status: number;
    let ok: boolean;
    try {
      const res = await this.fetchFn(target.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${target.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
          'User-Agent': 'avalonpediatw-seat-filler',
        },
        body: JSON.stringify({
          ref: SEAT_FILLER_DEFAULTS.ref,
          inputs: { room: req.room, bots: String(req.bots), ...(req.password ? { password: req.password } : {}), ...(req.knights?.length ? { knights: req.knights.join(',') } : {}) },
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      status = res.status;
      ok = res.ok;
    } catch (err) {
      // Name only: the error never needs more, and nothing user-typed or secret can leak.
      const name = err instanceof Error ? err.name : typeof err;
      this.logger.warn(`dispatch got no answer (${name}); slot kept`);
      return { kind: 'github_error', status: null };
    }
    if (!ok) {
      undo();
      this.logger.warn(`dispatch failed (status=${status})`);
      return { kind: 'github_error', status };
    }
    this.logger.info(`dispatched (status=${status}, bots=${req.bots}${req.password ? ', private' : ''})`);
    return { kind: 'dispatched', room: req.room, bots: req.bots, ...(req.knights?.length ? { knights: req.knights } : {}) };
  }

  /** A refusal note for this room within 24 hours → the refusal outcome; otherwise (or unreadable) null. */
  private async declinedRecently(room: string): Promise<SeatFillerOutcome | null> {
    const env = this.env();
    if (!this.refusalCheck || ['off', 'false', '0', 'no'].includes((env.SEAT_FILLER_REFUSAL_CHECK ?? '').trim().toLowerCase())) return null;
    const token = (env.GITHUB_DISPATCH_TOKEN ?? '').trim();
    const repo = (env.GITHUB_DISPATCH_REPO ?? '').trim() || SEAT_FILLER_DEFAULTS.repo;
    if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
    const r = await fetchRefusals({
      token, repo, apiBase: (env.GITHUB_API_BASE ?? '').trim() || SEAT_FILLER_DEFAULTS.apiBase, fetch: this.refusalFetch,
    });
    if (!r.ok) {
      this.logger.warn(`refusal notes unreadable (status=${r.status ?? 'none'}); dispatching anyway`);
      return null;
    }
    const now = this.now();
    const at = roomRefusedAt(r.refusals, room, now);
    if (at === null) return null;
    this.logger.info('refused (players declined AI騎士 in this room within 24h)');
    return { kind: 'refused_room', room, retryAfterMs: REFUSAL_BLOCK_MS - (now - at) };
  }

  /** Dispatches counted for the Taipei day of `now`. */
  private countToday(now: number): number {
    const key = taipeiDayKey(now);
    if (key !== this.day) {
      this.day = key;
      this.dayCount = 0;
    }
    return this.dayCount;
  }

  /** Take the slot; the returned function gives it back (only if nothing newer replaced it). */
  private reserve(room: string, at: number): () => void {
    const prev = { lastAt: this.lastAt, roomAt: this.roomAt.get(room), day: taipeiDayKey(at) };
    this.countToday(at);
    this.dayCount += 1;
    this.lastAt = at;
    this.roomAt.set(room, at);
    this.pruneRooms(at);
    return () => {
      if (this.day === prev.day && this.dayCount > 0) this.dayCount -= 1;
      if (this.lastAt === at) this.lastAt = prev.lastAt;
      if (this.roomAt.get(room) === at) {
        if (prev.roomAt === undefined) this.roomAt.delete(room);
        else this.roomAt.set(room, prev.roomAt);
      }
    };
  }

  private pruneRooms(now: number): void {
    for (const [room, t] of this.roomAt) {
      if (now - t >= this.limits.sameRoomMs) this.roomAt.delete(room);
    }
  }

  /** The dispatch URL + token, or null when the token is unset or a setting is malformed. */
  private target(): DispatchTarget | null {
    const env = this.env();
    const token = (env.GITHUB_DISPATCH_TOKEN ?? '').trim();
    if (!token) return null;
    const repo = (env.GITHUB_DISPATCH_REPO ?? '').trim() || SEAT_FILLER_DEFAULTS.repo;
    const workflow = (env.SIGNAGE_PLAYER_WORKFLOW ?? '').trim() || SEAT_FILLER_DEFAULTS.workflow;
    const apiBase = ((env.GITHUB_API_BASE ?? '').trim() || SEAT_FILLER_DEFAULTS.apiBase).replace(/\/+$/, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
    if (!/^(?:[\w.-]+\.ya?ml|\d+)$/.test(workflow)) return null;
    return {
      url: `${apiBase}/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
      token,
    };
  }
}

// ─── Singleton ───────────────────────────────────────────────────────────

let instance: SignagePlayerDispatcher | null = null;

/** Process-wide dispatcher (one set of limits shared by Discord, LINE and the website form). */
export function getSignagePlayerDispatcher(): SignagePlayerDispatcher {
  if (!instance) instance = new SignagePlayerDispatcher({ refusalCheck: true });
  return instance;
}

/** Test-only: replace (or drop, with no argument) the singleton. */
export function __setSignagePlayerDispatcherForTests(d?: SignagePlayerDispatcher): void {
  instance = d ?? null;
}
