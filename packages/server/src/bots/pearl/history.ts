/**
 * 珍珠同步 — Discord 舊訊息一次匯入（2026-12-17）。
 *
 * 開機後（珍珠 Discord bot 有設）自動跑：貓腳印伺服器每個公開文字頻道，從第一則開始，
 * 每次拿 100 則，依時間先後寫進同一張試算表的「Discord歷史」分頁（欄位和「訊息紀錄」一樣，
 * 最後一欄是頻道名稱）。「匯入狀態」分頁一個頻道一列：每拿完一頁就記下最後一則的 id，
 * 中途重開機從那裡接著拿；拿到現在就寫「完成」，之後開機跳過。之後新開的頻道下次開機自動補。
 * 上鎖的私人頻道不匯入（記「私人略過」）；bot 讀不到的頻道記「無權限」，下次開機再試。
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
const LAST_COL = 'H';
export const PEARL_HISTORY_STATUS_HEADER = ['頻道ID', '頻道', '狀態', '最後訊息ID', '更新時間'];
export const PEARL_HISTORY_PRIVATE = '私人略過';
export const PEARL_HISTORY_NO_ACCESS = '無權限';
export const PEARL_HISTORY_RUNNING = '進行中';
/** 文字頻道、公告頻道。 */
const TEXT_CHANNEL_TYPES = new Set([0, 5]);
const VIEW_CHANNEL = 1n << 10n;
/** 每頁之間停一下（Discord 每個頻道的讀取上限遠高於此）。 */
const PAGE_GAP_MS = 300;
/** 一次 Discord 或試算表呼叫最多等多久（連線卡住時不會永遠停在那裡）。 */
export const PEARL_HISTORY_CALL_TIMEOUT_MS = 60_000;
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
  /** 這次跑完的頻道數。 */
  channels: number;
  error: string | null;
}

/** Discord REST 回傳的頻道（只取用得到的欄位）。 */
export interface RawDiscordChannel {
  id: string;
  type: number;
  name?: string;
  position?: number;
  permission_overwrites?: { id: string; type?: number; allow?: string; deny?: string }[];
}

/** @everyone（id 和伺服器 id 一樣）被拒絕「檢視頻道」= 上鎖的私人頻道。 */
export function isPrivateGuildChannel(ch: RawDiscordChannel, guildId: string): boolean {
  const everyone = (ch.permission_overwrites ?? []).find((o) => o.id === guildId);
  if (!everyone?.deny) return false;
  try {
    return (BigInt(everyone.deny) & VIEW_CHANNEL) !== 0n;
  } catch {
    return true;
  }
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
export function historyRow(m: RawDiscordMessage, channel = ''): PearlLogRow {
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
    channel,
  };
}

function errorCode(err: unknown): string {
  if (err instanceof SheetError) return `${err.step} ${err.status ?? '-'}`;
  return err instanceof Error ? err.message.slice(0, 60) : typeof err;
}

export interface HistoryOptions {
  sheets: HistorySheets;
  botToken: string;
  /** 貓腳印伺服器。 */
  guildId: string;
  /** LINE 進來的主頻道（伺服器清單裡沒有也一定匯入）。 */
  mainChannelId: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** 測試用：單次呼叫的逾時。 */
  callTimeoutMs?: number;
}

/** 超過時間就丟錯（原本的呼叫若之後才完成，結果不用）。 */
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timeout`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

class DiscordStatusError extends Error {
  constructor(readonly status: number) {
    super(`discord ${status}`);
  }
}

async function discordGet<T>(o: HistoryOptions, path: string): Promise<T> {
  const doFetch = o.fetchImpl ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let failures = 0;
  for (;;) {
    const ms = o.callTimeoutMs ?? PEARL_HISTORY_CALL_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    let r: globalThis.Response;
    try {
      r = await withTimeout(
        doFetch(`${DISCORD_API}${path}`, { headers: { Authorization: `Bot ${o.botToken}` }, signal: controller.signal }),
        ms,
        'discord',
      );
    } catch {
      clearTimeout(timer);
      failures++;
      if (failures >= MAX_FAILURES) throw new Error('discord timeout');
      await sleep(2000 * failures);
      continue;
    } finally {
      clearTimeout(timer);
    }
    if (r.status === 429) {
      const body = (await r.json().catch(() => ({}))) as { retry_after?: number };
      await sleep(Math.ceil((body.retry_after ?? 1) * 1000) + 100);
      continue;
    }
    if (r.ok) return (await r.json()) as T;
    failures++;
    if (r.status === 401 || r.status === 403 || r.status === 404 || failures >= MAX_FAILURES) {
      throw new DiscordStatusError(r.status);
    }
    await sleep(2000 * failures);
  }
}

interface ChannelInfo {
  id: string;
  name: string;
  private: boolean;
}

/** 伺服器的文字頻道，照側欄順序；主頻道一定在。 */
async function listChannels(o: HistoryOptions): Promise<ChannelInfo[]> {
  const raw = await discordGet<RawDiscordChannel[]>(o, `/guilds/${o.guildId}/channels`);
  const text = raw
    .filter((c) => TEXT_CHANNEL_TYPES.has(c.type))
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((c) => ({ id: c.id, name: c.name ?? '', private: isPrivateGuildChannel(c, o.guildId) }));
  if (!text.some((c) => c.id === o.mainChannelId)) text.unshift({ id: o.mainChannelId, name: 'chat-chat', private: false });
  return text;
}

interface StatusRow {
  row: number;
  state: string;
  lastId: string;
}

async function ensureTabs(sheets: HistorySheets): Promise<{ status: Map<string, StatusRow>; written: Map<string, string> }> {
  const tabs = await sheets.listTabs();
  if (!tabs.some((t) => t.title === PEARL_HISTORY_STATUS_TAB)) {
    await sheets.addTab(PEARL_HISTORY_STATUS_TAB, { frozenRows: 1, columns: PEARL_HISTORY_STATUS_HEADER.length });
  }
  await sheets.updateValues(a1Range(PEARL_HISTORY_STATUS_TAB, 'A1:E1'), [PEARL_HISTORY_STATUS_HEADER]);
  if (!tabs.some((t) => t.title === PEARL_HISTORY_TAB)) {
    await sheets.addTab(PEARL_HISTORY_TAB, { frozenRows: 1, columns: PEARL_LOG_HEADER.length });
  }
  await sheets.updateValues(a1Range(PEARL_HISTORY_TAB, `A1:${LAST_COL}1`), [PEARL_LOG_HEADER]);
  const rows = await sheets.readValues(a1Range(PEARL_HISTORY_STATUS_TAB, 'A2:E'));
  const map = new Map<string, StatusRow>();
  rows.forEach((r, i) => {
    const id = String(r[0] ?? '');
    if (/^\d+$/.test(id)) {
      const lastId = String(r[3] ?? '');
      map.set(id, { row: i + 2, state: String(r[2] ?? ''), lastId: /^\d+$/.test(lastId) ? lastId : '0' });
    }
  });
  // 已經寫進分頁的最後一則（依頻道名稱）：寫入逾時但其實寫進去了，續跑時不重複。
  const written = new Map<string, string>();
  const hist = await sheets.readValues(a1Range(PEARL_HISTORY_TAB, `G2:${LAST_COL}`));
  for (const r of hist) {
    const id = String(r[0] ?? '');
    const name = String(r[1] ?? '');
    if (!/^\d+$/.test(id)) continue;
    const cur = written.get(name);
    if (!cur || snowflakeCompare(id, cur) > 0) written.set(name, id);
  }
  return { status: map, written };
}

/** 跑一次匯入（每個頻道都完成了就回 already-done）。不丟錯。 */
export async function runDiscordHistoryImport(o: HistoryOptions): Promise<HistoryResult> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const stamp = (): string => new Date((o.now ?? Date.now)()).toISOString();
  const result: HistoryResult = { status: 'failed', rowsWritten: 0, pages: 0, channels: 0, error: null };
  try {
    const { status, written } = await ensureTabs(o.sheets);
    const channels = await listChannels(o);
    let nextRow = 2 + status.size;
    for (const r of status.values()) nextRow = Math.max(nextRow, r.row + 1);
    let worked = false;
    for (const ch of channels) {
      const prev = status.get(ch.id);
      if (prev && (prev.state === PEARL_HISTORY_DONE || prev.state === PEARL_HISTORY_PRIVATE)) continue;
      const row = prev?.row ?? nextRow++;
      const writeStatus = (state: string, lastId: string): Promise<void> =>
        withTimeout(
          o.sheets.updateValues(a1Range(PEARL_HISTORY_STATUS_TAB, `A${row}:E${row}`), [[ch.id, ch.name, state, lastId, stamp()]]),
          o.callTimeoutMs ?? PEARL_HISTORY_CALL_TIMEOUT_MS,
          'sheet status',
        );
      if (ch.private) {
        await writeStatus(PEARL_HISTORY_PRIVATE, '');
        continue;
      }
      worked = true;
      let after = prev?.lastId ?? '0';
      const already = written.get(ch.name);
      if (already && snowflakeCompare(already, after) > 0) after = already;
      const startAfter = after;
      try {
        for (;;) {
          const page = await discordGet<RawDiscordMessage[]>(o, `/channels/${ch.id}/messages?limit=${PAGE}&after=${after}`);
          result.pages++;
          const fresh = page.filter((m) => snowflakeCompare(m.id, after) > 0).sort((a, b) => snowflakeCompare(a.id, b.id));
          const rows = fresh.filter(isUserMessage);
          if (rows.length > 0) {
            await withTimeout(
              o.sheets.appendValues(
                a1Range(PEARL_HISTORY_TAB, `A1:${LAST_COL}1`),
                rows.map((m) => pearlRowCells(historyRow(m, ch.name))),
              ),
              o.callTimeoutMs ?? PEARL_HISTORY_CALL_TIMEOUT_MS,
              'sheet append',
            );
            result.rowsWritten += rows.length;
          }
          if (fresh.length > 0) after = fresh[fresh.length - 1].id;
          if (page.length < PAGE || fresh.length === 0) break;
          await writeStatus(PEARL_HISTORY_RUNNING, after);
          if (result.pages % 20 === 0) console.log(`[pearl history] ${result.rowsWritten} rows so far`);
          await sleep(PAGE_GAP_MS);
        }
      } catch (err) {
        if (err instanceof DiscordStatusError && (err.status === 403 || err.status === 404)) {
          await writeStatus(PEARL_HISTORY_NO_ACCESS, after);
          continue;
        }
        if (after !== startAfter || after !== (prev?.lastId ?? '0')) await writeStatus(PEARL_HISTORY_RUNNING, after).catch(() => undefined);
        throw err;
      }
      await writeStatus(PEARL_HISTORY_DONE, after);
      result.channels++;
    }
    result.status = worked ? 'done' : 'already-done';
  } catch (err) {
    result.error = errorCode(err);
    console.error(`[pearl history] stopped (${result.error}; ${result.rowsWritten} rows written, resumes next boot)`);
    return result;
  }
  console.log(`[pearl history] ${result.status} — ${result.rowsWritten} rows, ${result.channels} channels, ${result.pages} pages`);
  return result;
}
