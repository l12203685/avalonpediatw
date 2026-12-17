/**
 * 珍珠同步 — Discord 頻道舊訊息一次匯入（2026-12-17）。
 *
 * 開機後（珍珠 Discord bot 有設）自動跑一次：從頻道第一則開始，每次拿 100 則，
 * 依時間先後寫進同一張試算表的「Discord歷史」分頁（欄位和「訊息紀錄」一樣）。
 * 中途重開機會從分頁最後一則的訊息 id 接著拿，不會重複；拿到現在就在「匯入狀態」
 * 分頁寫「完成」，之後開機都直接跳過。
 *
 * 舊的同步機器人轉貼過來的 LINE 訊息（bot 或 webhook 發的）也照收，類型標「轉貼」，
 * 方便之後去重。紀錄（console）只印筆數和錯誤代碼，絕不印內容或名字。
 */
import { a1Range, SheetError, type CellValue, type SheetTab } from '../digest/sheets';
import { PEARL_LOG_HEADER, pearlRowCells, type PearlLogRow } from './sheetLog';

export const PEARL_HISTORY_TAB = 'Discord歷史';
export const PEARL_HISTORY_STATUS_TAB = '匯入狀態';
export const PEARL_HISTORY_DONE = '完成';
const DISCORD_API = 'https://discord.com/api/v10';
const PAGE = 100;
const LAST_COL = 'G';
/** 每頁之間停一下（Discord 每個頻道的讀取上限遠高於此）。 */
const PAGE_GAP_MS = 300;
/** 429 以外的錯誤最多連續重試幾次。 */
const MAX_FAILURES = 5;

export interface HistorySheets {
  listTabs(): Promise<SheetTab[]>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number; index?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
}

/** Discord REST 回傳的訊息（只取用得到的欄位）。 */
export interface RawDiscordMessage {
  id: string;
  type?: number;
  content?: string;
  timestamp: string;
  webhook_id?: string;
  author: { id: string; username: string; global_name?: string | null; bot?: boolean };
  member?: { nick?: string | null };
  attachments?: { filename?: string; content_type?: string | null }[];
  sticker_items?: { name?: string }[];
}

export interface HistoryResult {
  status: 'done' | 'already-done' | 'failed';
  rowsWritten: number;
  pages: number;
  error: string | null;
}

export function snowflakeCompare(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** 一般訊息和回覆才收（加入、釘選這類系統訊息不收）。 */
export function isUserMessage(m: RawDiscordMessage): boolean {
  return m.type === undefined || m.type === 0 || m.type === 19;
}

/** 一則 Discord 訊息 → 一列（格式和即時同步的 DC 列一樣）。 */
export function historyRow(m: RawDiscordMessage): PearlLogRow {
  const images = (m.attachments ?? []).filter((a) => /^image\//i.test(a.content_type ?? ''));
  const files = (m.attachments ?? []).filter((a) => !images.includes(a));
  const parts = [
    m.content ?? '',
    ...files.map((a) => `[檔案] ${a.filename ?? ''}`.trim()),
    ...(m.sticker_items ?? []).map((s) => `[貼圖] ${s.name ?? ''}`.trim()),
  ].filter((s) => s.trim() !== '');
  const text = parts.join('\n');
  const relayed = !!m.webhook_id || !!m.author.bot;
  let kind = images.length > 0 && !text ? '圖片' : '文字';
  if (relayed) kind = `轉貼${kind === '圖片' ? '圖片' : ''}`;
  return {
    at: Date.parse(m.timestamp),
    source: 'DC',
    speaker: m.member?.nick ?? m.author.global_name ?? m.author.username,
    kind,
    text: [text, ...images.map(() => '[圖片]')].filter(Boolean).join('\n'),
    userId: m.author.id,
    messageId: m.id,
  };
}

function errorCode(err: unknown): string {
  if (err instanceof SheetError) return `${err.step} ${err.status ?? '-'}`;
  return err instanceof Error ? err.message.slice(0, 60) : typeof err;
}

export interface HistoryOptions {
  sheets: HistorySheets;
  botToken: string;
  channelId: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

async function fetchPage(o: HistoryOptions, after: string): Promise<RawDiscordMessage[]> {
  const doFetch = o.fetchImpl ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let failures = 0;
  for (;;) {
    const r = await doFetch(`${DISCORD_API}/channels/${o.channelId}/messages?limit=${PAGE}&after=${after}`, {
      headers: { Authorization: `Bot ${o.botToken}` },
    });
    if (r.status === 429) {
      const body = (await r.json().catch(() => ({}))) as { retry_after?: number };
      await sleep(Math.ceil((body.retry_after ?? 1) * 1000) + 100);
      continue;
    }
    if (r.ok) return (await r.json()) as RawDiscordMessage[];
    failures++;
    if (r.status === 401 || r.status === 403 || r.status === 404 || failures >= MAX_FAILURES) {
      throw new Error(`discord ${r.status}`);
    }
    await sleep(2000 * failures);
  }
}

async function ensureTabs(sheets: HistorySheets): Promise<{ statusDone: boolean; lastId: string }> {
  const tabs = await sheets.listTabs();
  if (!tabs.some((t) => t.title === PEARL_HISTORY_STATUS_TAB)) {
    await sheets.addTab(PEARL_HISTORY_STATUS_TAB, { columns: 3 });
  }
  const status = await sheets.readValues(a1Range(PEARL_HISTORY_STATUS_TAB, 'A1:A1'));
  if (String(status[0]?.[0] ?? '') === PEARL_HISTORY_DONE) return { statusDone: true, lastId: '0' };
  if (!tabs.some((t) => t.title === PEARL_HISTORY_TAB)) {
    await sheets.addTab(PEARL_HISTORY_TAB, { frozenRows: 1, columns: PEARL_LOG_HEADER.length });
    await sheets.updateValues(a1Range(PEARL_HISTORY_TAB, `A1:${LAST_COL}1`), [PEARL_LOG_HEADER]);
    return { statusDone: false, lastId: '0' };
  }
  const ids = await sheets.readValues(a1Range(PEARL_HISTORY_TAB, `${LAST_COL}2:${LAST_COL}`));
  let lastId = '0';
  for (const row of ids) {
    const id = String(row[0] ?? '');
    if (/^\d+$/.test(id) && snowflakeCompare(id, lastId) > 0) lastId = id;
  }
  return { statusDone: false, lastId };
}

/** 跑一次匯入（已完成就直接回 already-done）。不丟錯。 */
export async function runDiscordHistoryImport(o: HistoryOptions): Promise<HistoryResult> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const result: HistoryResult = { status: 'failed', rowsWritten: 0, pages: 0, error: null };
  try {
    const { statusDone, lastId } = await ensureTabs(o.sheets);
    if (statusDone) {
      result.status = 'already-done';
      return result;
    }
    let after = lastId;
    for (;;) {
      const page = await fetchPage(o, after);
      result.pages++;
      const fresh = page.filter((m) => snowflakeCompare(m.id, after) > 0).sort((a, b) => snowflakeCompare(a.id, b.id));
      const rows = fresh.filter(isUserMessage);
      if (rows.length > 0) {
        await o.sheets.appendValues(
          a1Range(PEARL_HISTORY_TAB, `A1:${LAST_COL}1`),
          rows.map((m) => pearlRowCells(historyRow(m))),
        );
        result.rowsWritten += rows.length;
      }
      if (fresh.length > 0) after = fresh[fresh.length - 1].id;
      if (page.length < PAGE || fresh.length === 0) break;
      if (result.pages % 20 === 0) console.log(`[pearl history] ${result.rowsWritten} rows so far`);
      await sleep(PAGE_GAP_MS);
    }
    const now = new Date((o.now ?? Date.now)()).toISOString();
    await o.sheets.updateValues(a1Range(PEARL_HISTORY_STATUS_TAB, 'A1:C1'), [[PEARL_HISTORY_DONE, now, after]]);
    result.status = 'done';
  } catch (err) {
    result.error = errorCode(err);
    console.error(`[pearl history] stopped (${result.error}; ${result.rowsWritten} rows written, resumes next boot)`);
    return result;
  }
  console.log(`[pearl history] ${result.status} — ${result.rowsWritten} rows in ${result.pages} pages`);
  return result;
}
