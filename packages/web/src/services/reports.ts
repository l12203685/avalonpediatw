/**
 * 網站「回報與修正」頁 ⇄ 伺服器（packages/server/src/routes/reports.ts）。不用登入。
 *   - fetchReports：最近的百科回報與處理狀態（沒有暱稱）
 * 送出回報用 services/api.ts 的 submitFeedback（同右下角「問題回報」）。
 */
import type { PublicReport } from '../utils/reports';
import { SERVER_URL } from './serverUrl';
import { tx } from '../i18n/tx';

export class ReportsError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ReportsError';
    this.status = status;
  }
}

/** fresh＝不用瀏覽器快取（剛送出回報後重讀）。 */
export async function fetchReports(fresh = false): Promise<{ reports: PublicReport[]; stale: boolean; fetchedAt: string | null; board: boolean }> {
  const res = await fetch(`${SERVER_URL}/api/reports`, fresh ? { cache: 'no-cache' } : undefined);
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; reports?: PublicReport[]; stale?: boolean; fetchedAt?: string; board?: boolean };
  if (!res.ok || body.ok !== true || !Array.isArray(body.reports)) throw new ReportsError(res.status, body.error ?? `HTTP ${res.status}`);
  // board＝伺服器開了留言板（MESSAGE_BOARD 預設開，off 才關）：頁面才顯示提問、分類與回覆。
  return { reports: body.reports, stale: Boolean(body.stale), fetchedAt: body.fetchedAt ?? null, board: body.board === true };
}

/**
 * 留言板：回覆某一串（POST /api/reports/:code/replies）。伺服器貼到 DC 同步閒聊＋LINE，馬上公開（不用審核）。
 * 要登入（token＝站上的 JWT；訪客不算），名字用登入的顯示名稱。
 * 失敗丟 ReportsError（401 沒登入、404 找不到或沒開、429 太頻繁、503 DC 暫時連不上）。
 */
export async function submitReply(code: string, message: string, token?: string): Promise<void> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${SERVER_URL}/api/reports/${encodeURIComponent(code)}/replies`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ message }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ReportsError(res.status, body.error ?? `HTTP ${res.status}`);
  }
}

let boardFlag: Promise<boolean> | null = null;

/**
 * 伺服器開了留言板沒（GET /api/reports/board；一次頁面載入只問一次）。留言板預設開著，伺服器明講關了才算關；
 * 問不到當成開著，下次再問 — 伺服器剛喚醒時當成關的，畫面會先說「不用登入」，填完卻送不出去。
 */
export function fetchBoardEnabled(): Promise<boolean> {
  boardFlag ??= fetch(`${SERVER_URL}/api/reports/board`)
    .then((res) => {
      if (!res.ok) throw new ReportsError(res.status, `HTTP ${res.status}`);
      return res.json();
    })
    .then((body: { board?: unknown }) => body.board !== false)
    .catch(() => { boardFlag = null; return true; });
  return boardFlag;
}

export function reportsErrorText(err: unknown): string {
  if (err instanceof ReportsError) {
    if (err.status === 429) return tx('讀太快了，請等一分鐘再試');
    if (err.status === 503) return tx('暫時讀不到回報清單（伺服器可能還在喚醒），請稍後再試');
  }
  return tx('連不到伺服器，請稍後再試');
}
