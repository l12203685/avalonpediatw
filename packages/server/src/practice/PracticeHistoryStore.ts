/**
 * 「我的練習局」（站長 2026-11-30 玩家回饋：「單機練習局的派票紀錄網站上好像沒有」「單機練習局如果當下完場沒回饋 記錄就會被洗掉」
 * 「找不到記錄 也沒有可以給網站回饋的地方」）——每一局打完的練習局都存下來，之後在網站上看得到、也還能回饋。
 *
 * 存在哪裡：正式機今天唯一有、不用新設定的地方是私人的 Google 試算表（GOOGLE_SERVICE_ACCOUNT_JSON；練習回報、伺服器暫存都寫這份）。
 * 同一份試算表多一個分頁「練習局紀錄」，一局一列：
 *
 *   A 局號  B 玩家（雜湊）  C 結束時間(+08)  D 結束(ms)  E 讀取碼（雜湊）  F 摘要（加密）  G 幾段  H… 內容（加密）
 *
 * - 玩家欄不是帳號 id，是 HMAC(金鑰, 帳號 id)；讀取碼只存雜湊（連結裡的碼本身只在玩家手上）。
 * - 摘要（列表用：結果、自己的座位角色、哪幾位 AI騎士）和內容（整局：座位與角色、每一次派隊投票、任務、湖中、機器人每一步的理由、
 *   回報過哪幾步）都先 gzip 再用 AES-256-GCM 加密（金鑰從伺服器本來就有的 JWT_SECRET 導出，跟「伺服器暫存」不同的用途字串），
 *   看得到試算表的人也看不到內容。JWT_SECRET 換了就解不開（當成沒有這局）。
 * - 保留：每位玩家最近 50 局、最多 30 天；超過的列在下一次寫入時刪掉（整列刪，不留空列）。
 * - 公開 repo 不放任何一局的內容；log 只印步驟和 HTTP 狀態。
 *
 * 環境變數（都不用設）：
 *   PRACTICE_HISTORY_SHEET_ID  要寫哪一份試算表；預設 PRACTICE_REPORT_SHEET_ID（沒設就是練習回報那份）；off＝不存
 */
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'crypto';
import type { LadyOfTheLakeRecord, QuestRecord, Role, Room, VoteRecord } from '@avalon/shared';
import { a1Range, contiguousRuns, createSheetsClient, type CellValue, type RowRun, type SheetTab } from '../bots/digest/sheets';
import { openJson, sealJson } from '../services/liveStateStore';
import { DEFAULT_PRACTICE_REPORT_SHEET_ID, formatTaipeiTime } from './PracticeReportWriter';
import type { PracticeExploitState, PracticeSession } from './PracticeSessions';
import type { PracticeSeatInfo, PracticeTraceEntry } from './types';
import type { DuoGameSummary } from './duo';

export const PRACTICE_HISTORY_TAB = '練習局紀錄';
export const PRACTICE_HISTORY_HEADER = [
  '局號', '玩家（雜湊）', '結束時間(+08)', '結束(ms)', '讀取碼（雜湊）', '摘要（加密）', '幾段', '內容（加密過，看不懂是正常的）',
];
/** 保留：每位玩家最近幾局。 */
export const PRACTICE_HISTORY_MAX_PER_PLAYER = 50;
/** 保留：最多幾天。 */
export const PRACTICE_HISTORY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const META_COLUMNS = 7;
const MAX_CHUNKS = 8;
const COLUMNS = META_COLUMNS + MAX_CHUNKS;
const CHUNK_CHARS = 45_000;

function columnLetter(n: number): string {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}
const LAST_COLUMN = columnLetter(COLUMNS);

/**
 * 沒打完的練習局為什麼結束（站長 2026-12-08 裁定：沒打完的練習局也存）：
 *   idle 閒置過期；left 玩家按了離開；replaced 玩家開了新的一局、舊的被換掉；abandoned 雙人瓦「結束這一局」；closed 其他清掉的路徑。
 */
export type PracticeUnfinishedReason = 'idle' | 'left' | 'replaced' | 'abandoned' | 'closed';

/** 列表上一局的樣子（不含任何決策內容）。 */
export interface PracticeGameSummary {
  gameId: string;
  endedAt: number;
  winner: 'good' | 'evil' | null;
  endReason?: string;
  humanSeat: number;
  humanRole: Role | null;
  humanTeam: 'good' | 'evil' | null;
  /** 這局有哪幾位 AI騎士（不帶座位序號的名字）。 */
  knights: string[];
  decisionCount: number;
  flaggedCount: number;
  /** 雙人瓦的局（列表上標出來）。 */
  duo?: boolean;
  /** 沒打完的局（列表上標「未完成」）。舊紀錄沒有這欄 = 已完成。 */
  unfinished?: true;
  unfinishedReason?: PracticeUnfinishedReason;
}

/** 一個座位的 id 在紀錄裡寫成 `s1`…`s10`（不存帳號 id）。 */
export function seatKey(seat: number): string {
  return `s${seat}`;
}

/** 一整局（加密後存在「內容」欄）。 */
export interface PracticeGameRecord {
  v: 1;
  gameId: string;
  startedAt: number;
  endedAt: number;
  winner: 'good' | 'evil' | null;
  endReason?: string;
  humanSeat: number;
  /** 座位、角色、AI騎士（playerId 是 `s{座位}`；真人座位的名字不存）。 */
  seats: PracticeSeatInfo[];
  /** 派票紀錄（id 都是 `s{座位}`）。 */
  voteHistory: VoteRecord[];
  questHistory: QuestRecord[];
  ladyOfTheLakeHistory: LadyOfTheLakeRecord[];
  assassinTargetSeat?: number;
  entries: PracticeTraceEntry[];
  flaggedEntryIds: number[];
  /** 局後回饋的狀態（同 PracticeSession.exploit；`pending` 一律 null）。 */
  exploit: PracticeExploitState | null;
  decisionsWritten: boolean;
  /** 雙人瓦：這一局兩邊各自的結果（這份紀錄主人的角度；practice/duo.ts）。 */
  duo?: DuoGameSummary;
  /**
   * 沒有這欄（舊紀錄）= 已完成。`unfinished` = 房間在打完前就結束（閒置過期、離開、被換掉…），內容是到那一刻為止；
   * `endedAt` 是結束的時間、`winner` 一定是 null。未完成的局不進任何統計、訓練、評分（用 `isUnfinishedRecord` 排除）。
   */
  status?: 'finished' | 'unfinished';
  unfinishedReason?: PracticeUnfinishedReason;
}

/** 這一局沒打完嗎（舊紀錄沒有 status → 已完成）。 */
export function isUnfinishedRecord(rec: Pick<PracticeGameRecord, 'status'>): boolean {
  return rec.status === 'unfinished';
}

export function summarizeRecord(rec: PracticeGameRecord): PracticeGameSummary {
  const me = rec.seats.find((s) => s.seat === rec.humanSeat);
  const knights = [...new Set(rec.seats.filter((s) => s.isBot && s.knightName).map((s) => s.knightName as string))];
  return {
    gameId: rec.gameId,
    endedAt: rec.endedAt,
    winner: rec.winner,
    ...(rec.endReason ? { endReason: rec.endReason } : {}),
    humanSeat: rec.humanSeat,
    humanRole: me?.role ?? null,
    humanTeam: me?.team ?? null,
    knights,
    decisionCount: rec.entries.length,
    flaggedCount: rec.flaggedEntryIds.length,
    ...(rec.duo ? { duo: true } : {}),
    ...(isUnfinishedRecord(rec) ? { unfinished: true as const, ...(rec.unfinishedReason ? { unfinishedReason: rec.unfinishedReason } : {}) } : {}),
  };
}

/** 試算表裡用得到的幾個動作（GoogleSheetsClient，或測試用的假的）。 */
export interface PracticeHistorySheets {
  listTabs(): Promise<SheetTab[]>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
  deleteRows(sheetId: number, runs: RowRun[]): Promise<void>;
}

interface IndexRow {
  /** 1-based 試算表列號。 */
  row: number;
  gameId: string;
  ownerKey: string;
  endedAt: number;
  tokenHash: string;
  summary: PracticeGameSummary | null;
}

export interface StoredPracticeGame {
  record: PracticeGameRecord;
  ownerKey: string;
  tokenHash: string;
}

export function derivePracticeHistoryKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.from('avalonpediatw-practice-history'), Buffer.from('v1'), 32));
}

/** 給玩家的讀取碼（連結裡帶著；伺服器只存雜湊）。 */
export function newPracticeHistoryToken(): string {
  return randomBytes(18).toString('base64url');
}

export function hashPracticeHistoryToken(token: string): string {
  return createHash('sha256').update(`practice-history:${token}`, 'utf8').digest('hex').slice(0, 40);
}

function sameHash(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export interface PracticeHistoryStoreOptions {
  now?: () => number;
  tab?: string;
  maxPerPlayer?: number;
  days?: number;
  /** 最近讀寫過的幾局留在記憶體（省得每次都讀試算表）。 */
  cacheSize?: number;
}

export class PracticeHistoryStore {
  private readonly now: () => number;
  private readonly tab: string;
  private readonly maxPerPlayer: number;
  private readonly ttlMs: number;
  private readonly cacheSize: number;
  private sheetId: number | null = null;
  private tabReady: Promise<void> | null = null;
  private index: IndexRow[] | null = null;
  private readonly cache = new Map<string, StoredPracticeGame>();
  /** 一次只做一個讀寫。 */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly sheets: PracticeHistorySheets, private readonly key: Buffer, opts: PracticeHistoryStoreOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.tab = opts.tab ?? PRACTICE_HISTORY_TAB;
    this.maxPerPlayer = opts.maxPerPlayer ?? PRACTICE_HISTORY_MAX_PER_PLAYER;
    this.ttlMs = (opts.days ?? PRACTICE_HISTORY_DAYS) * DAY_MS;
    this.cacheSize = opts.cacheSize ?? 40;
  }

  /** 帳號 id → 玩家欄（HMAC；同一個 id 永遠一樣，看不出原本的 id）。 */
  ownerKeyOf(uid: string): string {
    return createHmac('sha256', this.key).update(`owner:${uid}`, 'utf8').digest('hex').slice(0, 32);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private ensureTab(): Promise<void> {
    this.tabReady ??= (async (): Promise<void> => {
      const tabs = await this.sheets.listTabs();
      const found = tabs.find((t) => t.title === this.tab);
      if (found) {
        this.sheetId = found.sheetId;
        return;
      }
      this.sheetId = await this.sheets.addTab(this.tab, { frozenRows: 1, columns: COLUMNS + 1 });
      await this.sheets.updateValues(a1Range(this.tab, `A1:${columnLetter(PRACTICE_HISTORY_HEADER.length)}1`), [PRACTICE_HISTORY_HEADER]);
    })().catch((err: unknown) => {
      this.tabReady = null;
      throw err;
    });
    return this.tabReady;
  }

  private alive(r: Pick<IndexRow, 'endedAt'>): boolean {
    return this.now() - r.endedAt <= this.ttlMs;
  }

  private async loadIndex(): Promise<IndexRow[]> {
    if (this.index) return this.index;
    await this.ensureTab();
    const values = await this.sheets.readValues(a1Range(this.tab, `A2:${columnLetter(META_COLUMNS)}`));
    const rows: IndexRow[] = [];
    values.forEach((cells, i) => {
      if (!Array.isArray(cells)) return;
      const gameId = typeof cells[0] === 'string' ? cells[0] : '';
      const ownerKey = typeof cells[1] === 'string' ? cells[1] : '';
      const endedAt = Number(cells[3]);
      const tokenHash = typeof cells[4] === 'string' ? cells[4] : '';
      if (!gameId || !ownerKey || !Number.isFinite(endedAt)) return;
      let summary: PracticeGameSummary | null = null;
      if (typeof cells[5] === 'string' && cells[5]) {
        try { summary = openJson(cells[5], this.key) as PracticeGameSummary; } catch { summary = null; }
      }
      rows.push({ row: i + 2, gameId, ownerKey, endedAt, tokenHash, summary });
    });
    this.index = rows;
    return rows;
  }

  private remember(gameId: string, stored: StoredPracticeGame): void {
    this.cache.delete(gameId);
    this.cache.set(gameId, stored);
    while (this.cache.size > this.cacheSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private rowCells(stored: StoredPracticeGame): CellValue[] | null {
    const text = sealJson(stored.record, this.key);
    const chunks: string[] = [];
    for (let i = 0; i < text.length; i += CHUNK_CHARS) chunks.push(text.slice(i, i + CHUNK_CHARS));
    if (chunks.length > MAX_CHUNKS) return null;
    const row: CellValue[] = new Array<CellValue>(COLUMNS).fill('');
    row[0] = stored.record.gameId;
    row[1] = stored.ownerKey;
    row[2] = formatTaipeiTime(stored.record.endedAt);
    row[3] = stored.record.endedAt;
    row[4] = stored.tokenHash;
    row[5] = sealJson(summarizeRecord(stored.record), this.key);
    row[6] = chunks.length;
    chunks.forEach((c, i) => { row[META_COLUMNS + i] = c; });
    return row;
  }

  /** 新增或整列換掉一局；之後刪掉超過保留的列。網路、權限 → 丟出原本的錯；太大 → false。 */
  save(stored: StoredPracticeGame): Promise<boolean> {
    return this.serial(async () => {
      const cells = this.rowCells(stored);
      if (!cells) return false;
      const index = await this.loadIndex();
      const existing = index.find((r) => r.gameId === stored.record.gameId);
      // 同一局只留一筆：已經是完成版，就不讓晚到的「未完成」蓋回去（反過來——完成蓋掉未完成——照常）。
      if (existing && isUnfinishedRecord(stored.record) && existing.summary && !existing.summary.unfinished) return true;
      if (existing) {
        await this.sheets.updateValues(a1Range(this.tab, `A${existing.row}:${LAST_COLUMN}${existing.row}`), [cells]);
        existing.ownerKey = stored.ownerKey;
        existing.endedAt = stored.record.endedAt;
        existing.tokenHash = stored.tokenHash;
        existing.summary = summarizeRecord(stored.record);
      } else {
        await this.sheets.appendValues(a1Range(this.tab, `A1:${LAST_COLUMN}1`), [cells]);
        // 新的一列接在最後面（每一列 A 欄都有字，表格是連續的）。
        const last = index.reduce((m, r) => Math.max(m, r.row), 1);
        index.push({
          row: last + 1,
          gameId: stored.record.gameId,
          ownerKey: stored.ownerKey,
          endedAt: stored.record.endedAt,
          tokenHash: stored.tokenHash,
          summary: summarizeRecord(stored.record),
        });
      }
      this.remember(stored.record.gameId, stored);
      await this.prune();
      return true;
    });
  }

  /** 刪掉超過 30 天、或同一位玩家第 51 局以後的列。 */
  private async prune(): Promise<void> {
    const index = this.index;
    if (!index || this.sheetId === null) return;
    const drop = new Set<number>();
    const byOwner = new Map<string, IndexRow[]>();
    for (const r of index) {
      if (!this.alive(r)) { drop.add(r.row); continue; }
      const list = byOwner.get(r.ownerKey) ?? [];
      list.push(r);
      byOwner.set(r.ownerKey, list);
    }
    for (const list of byOwner.values()) {
      if (list.length <= this.maxPerPlayer) continue;
      list.sort((a, b) => b.endedAt - a.endedAt);
      for (const r of list.slice(this.maxPerPlayer)) drop.add(r.row);
    }
    if (drop.size === 0) return;
    // 試算表列號（1-based）→ 0-based 的列區段。
    const runs = contiguousRuns([...drop].map((row) => row - 1));
    for (const r of index) if (drop.has(r.row)) this.cache.delete(r.gameId);
    this.index = null; // 列號變了：下次重讀
    await this.sheets.deleteRows(this.sheetId, runs);
  }

  /** 讀一局（還在保留期內）；沒有、解不開 → null。網路、權限 → 丟出原本的錯。 */
  get(gameId: string): Promise<StoredPracticeGame | null> {
    return this.serial(() => this.getUnlocked(gameId));
  }

  private async getUnlocked(gameId: string): Promise<StoredPracticeGame | null> {
    const index = await this.loadIndex();
    const meta = index.find((r) => r.gameId === gameId);
    if (!meta || !this.alive(meta)) return null;
    const cached = this.cache.get(gameId);
    if (cached) return cached;
    const values = await this.sheets.readValues(a1Range(this.tab, `A${meta.row}:${LAST_COLUMN}${meta.row}`));
    const cells = values[0];
    if (!Array.isArray(cells) || cells[0] !== gameId) {
      this.index = null; // 列被別人動過：下次重讀
      return null;
    }
    const parts = Number(cells[6]);
    if (!Number.isInteger(parts) || parts < 1 || parts > MAX_CHUNKS) return null;
    const text = cells.slice(META_COLUMNS, META_COLUMNS + parts).map((c) => (typeof c === 'string' ? c : '')).join('');
    let record: PracticeGameRecord;
    try {
      record = openJson(text, this.key) as PracticeGameRecord;
    } catch {
      return null;
    }
    if (!record || record.gameId !== gameId || !Array.isArray(record.entries)) return null;
    const stored: StoredPracticeGame = { record, ownerKey: meta.ownerKey, tokenHash: meta.tokenHash };
    this.remember(gameId, stored);
    return stored;
  }

  /** 讀一局、改、寫回（找不到 → false）。 */
  update(gameId: string, mutate: (rec: PracticeGameRecord) => void): Promise<boolean> {
    return this.serial(async () => {
      const stored = await this.getUnlocked(gameId);
      if (!stored) return false;
      mutate(stored.record);
      const cells = this.rowCells(stored);
      if (!cells) return false;
      const meta = (await this.loadIndex()).find((r) => r.gameId === gameId);
      if (!meta) return false;
      await this.sheets.updateValues(a1Range(this.tab, `A${meta.row}:${LAST_COLUMN}${meta.row}`), [cells]);
      meta.summary = summarizeRecord(stored.record);
      this.remember(gameId, stored);
      return true;
    });
  }

  /**
   * 一位玩家的練習局（新的在前）＋玩家手上有讀取碼的那幾局（訪客換了瀏覽器身分、或分享的連結）。
   * `keys`：[{ gameId, key }]；碼不對的不列。
   */
  list(ownerKey: string | null, keys: ReadonlyArray<{ gameId: string; key: string }> = []): Promise<PracticeGameSummary[]> {
    return this.serial(async () => {
      const index = await this.loadIndex();
      const wanted = new Map(keys.map((k) => [k.gameId, hashPracticeHistoryToken(k.key)]));
      return index
        .filter((r) => this.alive(r) && r.summary && ((ownerKey && r.ownerKey === ownerKey) || sameHash(wanted.get(r.gameId) ?? '', r.tokenHash)))
        .sort((a, b) => b.endedAt - a.endedAt)
        .slice(0, this.maxPerPlayer * 2)
        .map((r) => r.summary as PracticeGameSummary);
    });
  }

  /** 這個人可以看／回饋這局嗎：同一個帳號，或帶著對的讀取碼。 */
  canAccess(stored: Pick<StoredPracticeGame, 'ownerKey' | 'tokenHash'>, uid: string | null | undefined, token: unknown): boolean {
    if (uid && stored.ownerKey === this.ownerKeyOf(uid)) return true;
    return typeof token === 'string' && token.length >= 16 && token.length <= 64 && sameHash(hashPracticeHistoryToken(token), stored.tokenHash);
  }
}

export type PracticeHistoryStatus = 'ok' | 'disabled' | 'no-credentials' | 'bad-credentials' | 'no-secret';

/** 照環境變數建；不能用時 store = null，status 說為什麼。 */
export function createPracticeHistoryStore(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl?: typeof fetch,
): { store: PracticeHistoryStore | null; status: PracticeHistoryStatus } {
  const own = (env.PRACTICE_HISTORY_SHEET_ID ?? '').trim();
  if (own.toLowerCase() === 'off') return { store: null, status: 'disabled' };
  const practice = (env.PRACTICE_REPORT_SHEET_ID ?? '').trim();
  const sheetId = own || (practice && practice.toLowerCase() !== 'off' ? practice : DEFAULT_PRACTICE_REPORT_SHEET_ID);
  const secret = env.JWT_SECRET ?? '';
  if (!secret) return { store: null, status: 'no-secret' };
  const { client, reason } = createSheetsClient(sheetId, env.GOOGLE_SERVICE_ACCOUNT_JSON, fetchImpl);
  if (!client) return { store: null, status: reason === 'bad-credentials' ? 'bad-credentials' : 'no-credentials' };
  return { store: new PracticeHistoryStore(client, derivePracticeHistoryKey(secret)), status: 'ok' };
}

/** 存不了時給玩家看的一句話。 */
export function practiceHistoryUnavailableReason(status: PracticeHistoryStatus): string {
  return status === 'disabled' ? '這台伺服器沒有開「我的練習局」' : '這台伺服器目前存不了練習局紀錄';
}

/** 局結束時的房間 → 存下來的一整局（帳號 id 換成 `s{座位}`；真人座位不存名字）。 */
export function buildPracticeGameRecord(args: {
  room: Room;
  session: Pick<PracticeSession, 'roomId' | 'ownerId' | 'createdAt' | 'endedAt' | 'entries' | 'flaggedEntryIds' | 'exploit' | 'exploitDecisionsWritten'>;
  seats: readonly PracticeSeatInfo[];
  /** 房間在打完前就清掉：寫成「未完成」（結束時間 = 這一刻、沒有勝負）。 */
  unfinished?: { reason: PracticeUnfinishedReason; at?: number };
}): PracticeGameRecord {
  const { room, session } = args;
  const ids = Object.keys(room.players);
  const key = (id: string): string => {
    const i = ids.indexOf(id);
    return i >= 0 ? seatKey(i + 1) : '';
  };
  const keys = (list: readonly string[]): string[] => list.map(key).filter(Boolean);
  const votes = (v: Record<string, boolean>): Record<string, boolean> => {
    const out: Record<string, boolean> = {};
    for (const [id, yes] of Object.entries(v)) { const k = key(id); if (k) out[k] = yes; }
    return out;
  };
  const humanSeat = ids.indexOf(session.ownerId) + 1;
  const assassinTarget = room.assassinTargetId ? ids.indexOf(room.assassinTargetId) + 1 : 0;
  const exploit = session.exploit ? { ...session.exploit, flags: [...session.exploit.flags], pending: null } : null;
  const unfinished = args.unfinished;
  return {
    v: 1,
    gameId: session.roomId,
    startedAt: session.createdAt,
    endedAt: unfinished ? unfinished.at ?? Date.now() : session.endedAt ?? Date.now(),
    winner: unfinished ? null : room.evilWins === true ? 'evil' : room.evilWins === false ? 'good' : null,
    ...(!unfinished && room.endReason ? { endReason: room.endReason } : {}),
    ...(unfinished ? { status: 'unfinished' as const, unfinishedReason: unfinished.reason } : {}),
    humanSeat,
    seats: args.seats.map((s) => ({ ...s, playerId: seatKey(s.seat), name: s.isBot ? s.name : '' })),
    voteHistory: (room.voteHistory ?? []).map((v) => ({ ...v, leader: key(v.leader), team: keys(v.team), votes: votes(v.votes) })),
    questHistory: (room.questHistory ?? []).map((q) => ({ ...q, team: keys(q.team) })),
    ladyOfTheLakeHistory: (room.ladyOfTheLakeHistory ?? []).map((l) => ({ ...l, holderId: key(l.holderId), targetId: key(l.targetId) })),
    ...(assassinTarget > 0 ? { assassinTargetSeat: assassinTarget } : {}),
    entries: [...session.entries],
    flaggedEntryIds: [...session.flaggedEntryIds],
    exploit,
    decisionsWritten: session.exploitDecisionsWritten,
  };
}
