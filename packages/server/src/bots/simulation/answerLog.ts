/**
 * 出題學思考（站長 2026-11-27：「最重要是產生多個spot 讓每個人去回覆 為什麼當下會做那個決策 原因是什麼」）：
 * 模擬瓦公布時，把寫了「為什麼」的答案存進私人那份試算表（預設跟練習回報同一份，`PRACTICE_REPORT_SHEET_ID`）的分頁「模擬瓦作答理由」。
 *
 *   A 時間(+08)  B 題號  C 題型（2-5、湖（1藍1紅，前一局 1 張失敗）…）  D 每日題時段  E 座位  F 作答者（雜湊，不是名字）  G 答案  H 為什麼
 *
 * 公開 repo、log 都不放理由原文；log 只有筆數。存不進去不影響公布（只印一行錯誤代碼）。
 * 環境變數（都不用設）：SIM_WHY_SHEET_ID 要寫哪一份；預設 PRACTICE_REPORT_SHEET_ID；off＝不存。
 *
 * 每一次作答都存（站長 2026-12-09：「最近的模擬瓦，玩家選了什麼動作也要記錄下來」，讓 AI 在每個 spot 比對真人做了什麼、AI 做了什麼、不同的原因）：
 * 上面那個分頁只在公布時存、而且只存寫了理由的，沒寫理由的選擇、沒公布的題目（/結束、重啟）都會掉。所以另開分頁「模擬瓦作答紀錄」
 * （SimChoiceLog，不改舊分頁的欄位，舊列和舊程式照舊）：作答當下就排隊寫，不管有沒有寫為什麼。
 *
 *   A 時間(+08)  B 題號  C 題型  D 每日題時段  E 座位  F 作答者（雜湊，不是名字）  G 來源平台（LINE／DC）  H 答案  I 為什麼（沒寫＝空白）
 *   J 原局真人選擇（題庫裡就有）  K 與原局相同（是／否）  L 百科AI首選  M 紀錄類型（作答｜公布AI）
 *
 * 百科AI 在作答當下沒有現成答案（要重派很多次，不另外跑）：所以公布時另寫一列「公布AI」（只有題號、座位、L 欄），跟同題號的作答列對。
 * 舊列相容：新分頁的欄位只往後加，不改前面。網站上的重玩測驗（spotQuizService）是另一套，不在這裡。
 * 環境變數（都不用設）：SIM_CHOICE_SHEET_ID 要寫哪一份；沒設就跟上面一樣（SIM_WHY_SHEET_ID、PRACTICE_REPORT_SHEET_ID）；off＝不存
 * （SIM_WHY_SHEET_ID=off 而沒另外設 SIM_CHOICE_SHEET_ID 也不存）。
 */
import { a1Range, createSheetsClient, type CellValue, type SheetTab } from '../digest/sheets';
import { DEFAULT_PRACTICE_REPORT_SHEET_ID, formatTaipeiTime } from '../../practice/PracticeReportWriter';
import type { SimChoiceRow, SimWhyRow } from './session';

export const SIM_WHY_TAB = '模擬瓦作答理由';
export const SIM_WHY_HEADER = ['時間(+08)', '題號', '題型', '每日題時段', '座位', '作答者（雜湊）', '答案', '為什麼'];

export interface SimWhySheets {
  listTabs(): Promise<SheetTab[]>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number }): Promise<number>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
}

export function whyRowCells(r: SimWhyRow): CellValue[] {
  return [formatTaipeiTime(r.at), r.exerciseId, r.kind, r.quiz, r.seat === 10 ? '0家' : `${r.seat}家`, r.by, r.answer, r.why];
}

export class SimWhyLog {
  private tabReady: Promise<void> | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly sheets: SimWhySheets) {}

  private ensureTab(): Promise<void> {
    this.tabReady ??= (async (): Promise<void> => {
      const tabs = await this.sheets.listTabs();
      if (!tabs.some((t) => t.title === SIM_WHY_TAB)) {
        await this.sheets.addTab(SIM_WHY_TAB, { frozenRows: 1, columns: SIM_WHY_HEADER.length });
        await this.sheets.updateValues(a1Range(SIM_WHY_TAB, 'A1:H1'), [SIM_WHY_HEADER]);
      }
    })().catch((err: unknown) => {
      this.tabReady = null;
      throw err;
    });
    return this.tabReady;
  }

  /** 一次寫幾列（排隊寫，不等）。回傳的 promise 不會丟錯。 */
  append(rows: readonly SimWhyRow[]): Promise<void> {
    if (rows.length === 0) return this.queue;
    const run = async (): Promise<void> => {
      await this.ensureTab();
      await this.sheets.appendValues(a1Range(SIM_WHY_TAB, 'A1:H1'), rows.map(whyRowCells));
    };
    this.queue = this.queue.then(run, run).catch((err: unknown) => {
      console.error(`[sim] why log append failed (${err instanceof Error ? err.name : typeof err}; ${rows.length} rows)`);
    });
    return this.queue;
  }
}

/** 照環境變數建；沒有憑證或關掉 → null（公布照常，只是不存）。 */
export function createSimWhyLog(env: NodeJS.ProcessEnv = process.env): SimWhyLog | null {
  const own = (env.SIM_WHY_SHEET_ID ?? '').trim();
  if (own.toLowerCase() === 'off') return null;
  const practice = (env.PRACTICE_REPORT_SHEET_ID ?? '').trim();
  const sheetId = own || (practice && practice.toLowerCase() !== 'off' ? practice : DEFAULT_PRACTICE_REPORT_SHEET_ID);
  const { client } = createSheetsClient(sheetId, env.GOOGLE_SERVICE_ACCOUNT_JSON);
  return client ? new SimWhyLog(client) : null;
}

// ─── 每一次作答（不管有沒有寫理由） ───────────────────────────────────────────────

export const SIM_CHOICE_TAB = '模擬瓦作答紀錄';
export const SIM_CHOICE_HEADER = [
  '時間(+08)', '題號', '題型', '每日題時段', '座位', '作答者（雜湊）', '來源平台', '答案', '為什麼',
  '原局真人選擇', '與原局相同', '百科AI首選', '紀錄類型',
];
/** 最後一欄的 A1 欄名（13 欄 = M）。 */
const CHOICE_LAST_COL = 'M';
/** 沒寫滿就等一下一起寫（少打幾次試算表）。 */
export const SIM_CHOICE_FLUSH_MS = 2_000;
/** 來不及寫（試算表很慢或一直失敗）最多留幾列，再多丟最舊的（只印筆數）。 */
export const SIM_CHOICE_PENDING_MAX = 500;

const PLATFORM_LABEL: Record<string, string> = { line: 'LINE', discord: 'DC', web: '網站' };

export function choiceRowCells(r: SimChoiceRow): CellValue[] {
  return [
    formatTaipeiTime(r.at), r.exerciseId, r.kind, r.quiz, r.seat === 10 ? '0家' : `${r.seat}家`, r.by,
    PLATFORM_LABEL[r.platform] ?? String(r.platform), r.answer, r.why,
    r.real, r.sameAsReal === undefined ? '' : r.sameAsReal ? '是' : '否', r.aiPick, r.type,
  ];
}

export class SimChoiceLog {
  private tabReady: Promise<void> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private pending: SimChoiceRow[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly sheets: SimWhySheets,
    private readonly flushMs: number = SIM_CHOICE_FLUSH_MS,
  ) {}

  private ensureTab(): Promise<void> {
    this.tabReady ??= (async (): Promise<void> => {
      const tabs = await this.sheets.listTabs();
      if (!tabs.some((t) => t.title === SIM_CHOICE_TAB)) {
        await this.sheets.addTab(SIM_CHOICE_TAB, { frozenRows: 1, columns: SIM_CHOICE_HEADER.length });
        await this.sheets.updateValues(a1Range(SIM_CHOICE_TAB, `A1:${CHOICE_LAST_COL}1`), [SIM_CHOICE_HEADER]);
      }
    })().catch((err: unknown) => {
      this.tabReady = null;
      throw err;
    });
    return this.tabReady;
  }

  /** 排隊（不等、不丟錯）；一小段時間內的幾列一起寫。 */
  append(rows: readonly SimChoiceRow[]): void {
    if (rows.length === 0) return;
    this.pending.push(...rows);
    if (this.pending.length > SIM_CHOICE_PENDING_MAX) {
      const dropped = this.pending.length - SIM_CHOICE_PENDING_MAX;
      this.pending.splice(0, dropped);
      console.error(`[sim] choice log backlog full (dropped ${dropped} rows)`);
    }
    if (this.flushMs <= 0) { void this.flush(); return; }
    if (!this.timer) {
      this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, this.flushMs);
      this.timer.unref?.();
    }
  }

  /** 現在就把排著的寫出去（關機前、測試用）。回傳的 promise 不會丟錯。 */
  flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const rows = this.pending;
    if (rows.length === 0) return this.queue;
    this.pending = [];
    const run = async (): Promise<void> => {
      await this.ensureTab();
      await this.sheets.appendValues(a1Range(SIM_CHOICE_TAB, `A1:${CHOICE_LAST_COL}1`), rows.map(choiceRowCells));
    };
    this.queue = this.queue.then(run, run).catch((err: unknown) => {
      console.error(`[sim] choice log append failed (${err instanceof Error ? err.name : typeof err}; ${rows.length} rows)`);
    });
    return this.queue;
  }
}

/** 「模擬瓦作答紀錄」在哪一份試算表（SIM_CHOICE_SHEET_ID → SIM_WHY_SHEET_ID → PRACTICE_REPORT_SHEET_ID → 預設）；關掉 → null。 */
export function simChoiceSheetId(env: NodeJS.ProcessEnv = process.env): string | null {
  const own = (env.SIM_CHOICE_SHEET_ID ?? '').trim();
  const why = (env.SIM_WHY_SHEET_ID ?? '').trim();
  if (own.toLowerCase() === 'off' || (!own && why.toLowerCase() === 'off')) return null;
  const practice = (env.PRACTICE_REPORT_SHEET_ID ?? '').trim();
  return own || why || (practice && practice.toLowerCase() !== 'off' ? practice : DEFAULT_PRACTICE_REPORT_SHEET_ID);
}

/** 照環境變數建；沒有憑證或關掉 → null（作答、公布照常，只是不存）。 */
export function createSimChoiceLog(env: NodeJS.ProcessEnv = process.env): SimChoiceLog | null {
  const sheetId = simChoiceSheetId(env);
  if (!sheetId) return null;
  const { client } = createSheetsClient(sheetId, env.GOOGLE_SERVICE_ACCOUNT_JSON);
  return client ? new SimChoiceLog(client) : null;
}
