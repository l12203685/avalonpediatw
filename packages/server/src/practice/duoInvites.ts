/**
 * 雙人瓦的邀請存檔（站長 2026-12-03 裁定：「邀請要存起來，伺服器重啟後還能用」，過期時間 24 小時）。
 *
 * 記憶體裡的 `DuoLobby` 照舊是正本；每次邀請有變動（開、對方加入、換騎士、開局、離開）另外存一份到私人試算表
 * （跟「我的練習局」同一份）的「雙人瓦邀請」分頁。伺服器重開後有人帶邀請碼來（連結或重新整理後自動送的 `duo:join`），
 * 記憶體裡找不到就從這裡讀回來。
 *
 * 一個邀請一列：A = 邀請碼的雜湊（HMAC）、B = 整組加密（AES-256-GCM，金鑰從 `JWT_SECRET` 導出；裡面有兩位的帳號 id、
 * 名字、騎士）、C = 到期時間（+08，給人看）、D = 到期時間（毫秒）。收掉的邀請清空那一列，之後的邀請重複用空列。
 * 公開 repo 不放任何一筆。讀寫失敗不擋遊戲：邀請照樣在記憶體裡，只是重開後就沒了（跟以前一樣）。
 */
import { createHmac, hkdfSync } from 'crypto';
import { a1Range, createSheetsClient, type CellValue } from '../bots/digest/sheets';
import { openJson, sealJson } from '../services/liveStateStore';
import { DEFAULT_PRACTICE_REPORT_SHEET_ID, formatTaipeiTime } from './PracticeReportWriter';
import type { PracticeHistorySheets } from './PracticeHistoryStore';
import { DUO_LIMITS, normalizeDuoCode, type DuoMember, type DuoSeries } from './duo';

/** 存下來的一組（不含對戰紀錄、不含 socket）。 */
export type StoredDuoInvite = Omit<DuoSeries, 'record'>;

export interface DuoInviteStore {
  /** 存（或更新）一組。 */
  save(series: DuoSeries): Promise<void>;
  /** 讀回一組；沒有、過期、讀不出來 → null。 */
  load(code: string): Promise<StoredDuoInvite | null>;
  /** 收掉。 */
  remove(code: string): Promise<void>;
}

export const DUO_INVITE_TAB = '雙人瓦邀請';
export const DUO_INVITE_HEADER = ['邀請碼（雜湊）', '內容（加密）', '到期時間(+08)', '到期(ms)'];

export function deriveDuoInviteKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.from('avalonpediatw-duo-invite'), Buffer.from('v1'), 32));
}

function cleanMember(m: DuoMember): DuoMember {
  return { uid: m.uid, name: m.name, knightId: m.knightId, claimedKnightId: m.claimedKnightId, account: m.account, socketId: null };
}

/** 要存的那一份（拿掉 socket 和對戰紀錄）。 */
export function toStoredInvite(s: DuoSeries): StoredDuoInvite {
  return {
    code: s.code,
    host: cleanMember(s.host),
    guest: s.guest ? cleanMember(s.guest) : null,
    roomId: s.roomId,
    createdAt: s.createdAt,
    lastActivityAt: s.lastActivityAt,
    startedAt: s.startedAt,
  };
}

export function inviteExpiresAt(s: Pick<DuoSeries, 'lastActivityAt'>): number {
  return s.lastActivityAt + DUO_LIMITS.idleTtlMs;
}

function isMember(x: unknown): x is DuoMember {
  if (!x || typeof x !== 'object') return false;
  const m = x as Record<string, unknown>;
  return typeof m.uid === 'string' && m.uid.length > 0 && typeof m.name === 'string' && typeof m.knightId === 'string'
    && (m.claimedKnightId === null || typeof m.claimedKnightId === 'string') && typeof m.account === 'boolean';
}

/** 讀回來的東西檢查一遍（格式不對 → null）。 */
export function parseStoredInvite(x: unknown): StoredDuoInvite | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  const code = normalizeDuoCode(r.code);
  if (!code || !isMember(r.host) || !(r.guest === null || isMember(r.guest))) return null;
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const createdAt = num(r.createdAt);
  const lastActivityAt = num(r.lastActivityAt);
  if (createdAt === null || lastActivityAt === null) return null;
  return {
    code,
    host: cleanMember(r.host),
    guest: r.guest ? cleanMember(r.guest as DuoMember) : null,
    roomId: typeof r.roomId === 'string' ? r.roomId : null,
    createdAt,
    lastActivityAt,
    startedAt: num(r.startedAt),
  };
}

/** 記憶體版（測試；沒有試算表時也用這個，等於伺服器重開就沒了）。 */
export class MemoryDuoInviteStore implements DuoInviteStore {
  readonly rows = new Map<string, StoredDuoInvite>();

  constructor(private readonly now: () => number = Date.now) {}

  async save(series: DuoSeries): Promise<void> {
    this.rows.set(series.code, toStoredInvite(series));
  }

  async load(code: string): Promise<StoredDuoInvite | null> {
    const row = this.rows.get(code);
    if (!row) return null;
    if (this.now() >= inviteExpiresAt(row)) {
      this.rows.delete(code);
      return null;
    }
    return { ...row, host: { ...row.host }, guest: row.guest ? { ...row.guest } : null };
  }

  async remove(code: string): Promise<void> {
    this.rows.delete(code);
  }
}

/** 私人試算表版。 */
export class SheetsDuoInviteStore implements DuoInviteStore {
  /** 邀請碼雜湊 → 列號；null = 還沒讀過。 */
  private index: Map<string, number> | null = null;
  /** 空出來可以重複用的列。 */
  private free: number[] = [];
  private lastRow = 1;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly sheets: Pick<PracticeHistorySheets, 'listTabs' | 'addTab' | 'readValues' | 'updateValues' | 'appendValues'>,
    private readonly key: Buffer,
    private readonly now: () => number = Date.now,
  ) {}

  codeKey(code: string): string {
    return createHmac('sha256', this.key).update(`duo-invite:${code}`, 'utf8').digest('hex').slice(0, 24);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** 讀整個分頁的 A、D 欄（第一次用時；順便把過期的列清掉）。 */
  private async loadIndex(): Promise<Map<string, number>> {
    if (this.index) return this.index;
    const tabs = await this.sheets.listTabs();
    if (!tabs.some((t) => t.title === DUO_INVITE_TAB)) {
      await this.sheets.addTab(DUO_INVITE_TAB, { frozenRows: 1, columns: DUO_INVITE_HEADER.length + 1 });
      await this.sheets.updateValues(a1Range(DUO_INVITE_TAB, 'A1:D1'), [DUO_INVITE_HEADER]);
    }
    const values = await this.sheets.readValues(a1Range(DUO_INVITE_TAB, 'A2:D'));
    const index = new Map<string, number>();
    const free: number[] = [];
    const stale: number[] = [];
    const t = this.now();
    values.forEach((cells, i) => {
      const row = i + 2;
      const k = Array.isArray(cells) && typeof cells[0] === 'string' ? cells[0] : '';
      const exp = Array.isArray(cells) ? Number(cells[3]) : NaN;
      if (!k) { free.push(row); return; }
      if (!Number.isFinite(exp) || exp <= t) { stale.push(row); free.push(row); return; }
      index.set(k, row);
    });
    this.lastRow = values.length + 1;
    for (const row of stale) await this.clearRow(row);
    this.index = index;
    this.free = free;
    return index;
  }

  private async clearRow(row: number): Promise<void> {
    await this.sheets.updateValues(a1Range(DUO_INVITE_TAB, `A${row}:D${row}`), [['', '', '', '']]);
  }

  save(series: DuoSeries): Promise<void> {
    return this.serial(async () => {
      try {
        const index = await this.loadIndex();
        const k = this.codeKey(series.code);
        const exp = inviteExpiresAt(series);
        const cells: CellValue[] = [k, sealJson(toStoredInvite(series), this.key), formatTaipeiTime(exp), exp];
        const existing = index.get(k);
        if (existing) {
          await this.sheets.updateValues(a1Range(DUO_INVITE_TAB, `A${existing}:D${existing}`), [cells]);
          return;
        }
        const reuse = this.free.shift();
        if (reuse) {
          await this.sheets.updateValues(a1Range(DUO_INVITE_TAB, `A${reuse}:D${reuse}`), [cells]);
          index.set(k, reuse);
          return;
        }
        await this.sheets.appendValues(a1Range(DUO_INVITE_TAB, 'A1:D1'), [cells]);
        this.lastRow += 1;
        index.set(k, this.lastRow);
      } catch (err) {
        this.index = null; // 下次重讀
        console.warn(`[duo] invite not saved: ${err instanceof Error ? err.name : 'unknown'}`);
      }
    });
  }

  load(code: string): Promise<StoredDuoInvite | null> {
    return this.serial(async () => {
      try {
        const k = this.codeKey(code);
        // 別台（或重開前）寫的列：每次都重讀索引，找不到才是真的沒有。
        this.index = null;
        const row = (await this.loadIndex()).get(k);
        if (!row) return null;
        const cells = (await this.sheets.readValues(a1Range(DUO_INVITE_TAB, `A${row}:D${row}`)))[0] ?? [];
        if (cells[0] !== k || typeof cells[1] !== 'string') return null;
        const stored = parseStoredInvite(openJson(cells[1], this.key));
        if (!stored || stored.code !== code || this.now() >= inviteExpiresAt(stored)) return null;
        return stored;
      } catch (err) {
        console.warn(`[duo] invite not read: ${err instanceof Error ? err.name : 'unknown'}`);
        return null;
      }
    });
  }

  remove(code: string): Promise<void> {
    return this.serial(async () => {
      try {
        const index = await this.loadIndex();
        const k = this.codeKey(code);
        const row = index.get(k);
        if (!row) return;
        await this.clearRow(row);
        index.delete(k);
        this.free.push(row);
      } catch (err) {
        this.index = null;
        console.warn(`[duo] invite not removed: ${err instanceof Error ? err.name : 'unknown'}`);
      }
    });
  }
}

/** 照環境變數建（同 createDuoRecordStore：有試算表就寫試算表，不然放記憶體）。 */
export function createDuoInviteStore(env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): DuoInviteStore {
  const secret = env.JWT_SECRET ?? '';
  const own = (env.PRACTICE_HISTORY_SHEET_ID ?? '').trim();
  const practice = (env.PRACTICE_REPORT_SHEET_ID ?? '').trim();
  if (!secret || own.toLowerCase() === 'off') return new MemoryDuoInviteStore();
  const sheetId = own || (practice && practice.toLowerCase() !== 'off' ? practice : DEFAULT_PRACTICE_REPORT_SHEET_ID);
  const { client } = createSheetsClient(sheetId, env.GOOGLE_SERVICE_ACCOUNT_JSON, fetchImpl);
  if (!client) return new MemoryDuoInviteStore();
  return new SheetsDuoInviteStore(client, deriveDuoInviteKey(secret));
}
