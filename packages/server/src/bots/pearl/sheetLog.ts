/**
 * 珍珠同步 — 每則訊息即時寫進私人試算表（2026-12-17）。
 *
 * 一列一則：時間(+08)、來源(LINE/DC)、說話的人、類型、內容、使用者 id、訊息 id、頻道（DC 頻道名稱；LINE 寫 LINE）。
 * 一小段時間內的幾則一起寫；寫失敗就留著、等一下再試（不丟、不重複）。
 * 紀錄（console）只印筆數和錯誤代碼，絕不印內容或名字。
 */
import { a1Range, SheetError, type CellValue, type SheetTab } from '../digest/sheets';
import { formatTaipeiTime } from '../../practice/PracticeReportWriter';

export const PEARL_LOG_TAB = '訊息紀錄';
export const PEARL_LOG_HEADER = ['時間(+08)', '來源', '說話的人', '類型', '內容', '使用者ID', '訊息ID', '頻道'];
const LAST_COL = 'H';
/** 一則內容最多寫幾個字（試算表一格上限 50000）。 */
export const PEARL_CELL_MAX = 45_000;
/** 收到後多久寫（同一段時間的幾則一起寫）。 */
export const PEARL_FLUSH_MS = 1_000;
/** 寫失敗後幾毫秒再試（第 n 次失敗用第 n 個，之後一直用最後一個）。 */
export const PEARL_RETRY_MS = [5_000, 30_000, 120_000, 600_000];
/** 一直寫不進去時最多留幾列；再多丟最舊的（只印筆數）。 */
export const PEARL_PENDING_MAX = 5_000;

export interface PearlLogRow {
  at: number;
  source: 'LINE' | 'DC';
  speaker: string;
  kind: string;
  text: string;
  userId: string;
  messageId: string;
  /** Discord 頻道名稱；LINE 的列寫 LINE。 */
  channel?: string;
}

/** 試算表要用到的幾個呼叫（GoogleSheetsClient，或測試用的假的）。 */
export interface PearlSheets {
  listTabs(): Promise<SheetTab[]>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number; index?: number }): Promise<number>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
}

export interface PearlLogStats {
  rowsQueued: number;
  rowsWritten: number;
  writeFailures: number;
  rowsDropped: number;
  pendingRows: number;
  lastWriteAt: number | null;
  /** 最後一次失敗的步驟和 HTTP 狀態（例如 "append 403"）；沒有內容。 */
  lastError: string | null;
}

function cell(text: string): string {
  // 開頭是 = + - @ 的字也照字面存（RAW 寫入不會當公式），這裡只限長度。
  return text.length > PEARL_CELL_MAX ? `${text.slice(0, PEARL_CELL_MAX)}…` : text;
}

export function pearlRowCells(r: PearlLogRow): CellValue[] {
  return [formatTaipeiTime(r.at), r.source, r.speaker, r.kind, cell(r.text), r.userId, r.messageId, r.channel ?? ''];
}

function errorCode(err: unknown): string {
  if (err instanceof SheetError) return `${err.step} ${err.status ?? '-'}`;
  return err instanceof Error ? err.name : typeof err;
}

export class PearlSheetLog {
  private tabReady: Promise<void> | null = null;
  private pending: PearlLogRow[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> | null = null;
  private failuresInRow = 0;
  private readonly stats: Omit<PearlLogStats, 'pendingRows'> = {
    rowsQueued: 0,
    rowsWritten: 0,
    writeFailures: 0,
    rowsDropped: 0,
    lastWriteAt: null,
    lastError: null,
  };

  constructor(
    private readonly sheets: PearlSheets,
    private readonly opts: { flushMs?: number; retryMs?: number[]; pendingMax?: number; now?: () => number } = {},
  ) {}

  private ensureTab(): Promise<void> {
    this.tabReady ??= (async (): Promise<void> => {
      const tabs = await this.sheets.listTabs();
      if (!tabs.some((t) => t.title === PEARL_LOG_TAB)) {
        await this.sheets.addTab(PEARL_LOG_TAB, { frozenRows: 1, columns: PEARL_LOG_HEADER.length });
      }
      // 每次開機都寫一次標題列（舊分頁沒有「頻道」欄時補上）。
      await this.sheets.updateValues(a1Range(PEARL_LOG_TAB, `A1:${LAST_COL}1`), [PEARL_LOG_HEADER]);
    })().catch((err: unknown) => {
      this.tabReady = null;
      throw err;
    });
    return this.tabReady;
  }

  /** 排進去（不等、不丟錯），一小段時間後一起寫。 */
  append(row: PearlLogRow): void {
    this.pending.push(row);
    this.stats.rowsQueued++;
    const max = this.opts.pendingMax ?? PEARL_PENDING_MAX;
    if (this.pending.length > max) {
      const dropped = this.pending.length - max;
      this.pending.splice(0, dropped);
      this.stats.rowsDropped += dropped;
      console.error(`[pearl] sheet backlog full (dropped ${dropped} rows)`);
    }
    if (this.failuresInRow === 0) this.schedule(this.opts.flushMs ?? PEARL_FLUSH_MS);
  }

  private schedule(ms: number): void {
    if (this.timer) return;
    if (ms <= 0) {
      void this.flush();
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, ms);
    this.timer.unref?.();
  }

  /** 現在就寫（關機前、測試用）。回傳的 promise 不會丟錯；寫失敗的列留著等下次。 */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.writing) return this.writing.then(() => (this.pending.length > 0 && this.failuresInRow === 0 ? this.flush() : undefined));
    const rows = this.pending;
    if (rows.length === 0) return Promise.resolve();
    this.pending = [];
    this.writing = (async (): Promise<void> => {
      try {
        await this.ensureTab();
        await this.sheets.appendValues(a1Range(PEARL_LOG_TAB, `A1:${LAST_COL}1`), rows.map(pearlRowCells));
        this.stats.rowsWritten += rows.length;
        this.stats.lastWriteAt = (this.opts.now ?? Date.now)();
        this.failuresInRow = 0;
      } catch (err) {
        // 放回最前面，順序不變；等一下再試。
        this.pending = [...rows, ...this.pending];
        this.stats.writeFailures++;
        this.stats.lastError = errorCode(err);
        const retry = this.opts.retryMs ?? PEARL_RETRY_MS;
        const wait = retry[Math.min(this.failuresInRow, retry.length - 1)] ?? 60_000;
        this.failuresInRow++;
        console.error(`[pearl] sheet append failed (${this.stats.lastError}; ${rows.length} rows kept, retry in ${wait}ms)`);
        this.writing = null;
        this.schedule(wait);
        return;
      }
      this.writing = null;
      if (this.pending.length > 0) this.schedule(this.opts.flushMs ?? PEARL_FLUSH_MS);
    })();
    return this.writing;
  }

  snapshot(): PearlLogStats {
    return { ...this.stats, pendingRows: this.pending.length };
  }
}
