/**
 * 出題學思考（站長 2026-11-27：「最重要是產生多個spot 讓每個人去回覆 為什麼當下會做那個決策 原因是什麼」）：
 * 模擬瓦公布時，把寫了「為什麼」的答案存進私人那份試算表（預設跟練習回報同一份，`PRACTICE_REPORT_SHEET_ID`）的分頁「模擬瓦作答理由」。
 *
 *   A 時間(+08)  B 題號  C 題型（2-5、湖（1藍1紅，前一局 1 張失敗）…）  D 每日題時段  E 座位  F 作答者（雜湊，不是名字）  G 答案  H 為什麼
 *
 * 公開 repo、log 都不放理由原文；log 只有筆數。存不進去不影響公布（只印一行錯誤代碼）。
 * 環境變數（都不用設）：SIM_WHY_SHEET_ID 要寫哪一份；預設 PRACTICE_REPORT_SHEET_ID；off＝不存。
 */
import { a1Range, createSheetsClient, type CellValue, type SheetTab } from '../digest/sheets';
import { DEFAULT_PRACTICE_REPORT_SHEET_ID, formatTaipeiTime } from '../../practice/PracticeReportWriter';
import type { SimWhyRow } from './session';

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
