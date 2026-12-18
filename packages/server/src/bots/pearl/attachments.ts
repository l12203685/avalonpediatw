/**
 * 珍珠同步 — Discord 附件清單（2026-12-18）。
 *
 * 試算表只記了「[圖片]」「[檔案] 檔名」，檔案本身還在 Discord。這裡把貓腳印伺服器每個公開文字頻道
 * 從頭掃一遍，每個附件（照片、影片、其他檔案）一列寫進同一張私人試算表的「附件清單」分頁：
 * 時間、頻道、訊息 id、附件 id、檔名、類型、大小、說話的人、下載網址、網址更新時間。
 * K–M 欄（備份狀態、Drive 檔案 id、SHA256）留給把檔案搬進 Google Drive 的人（站長自己帳號的 Apps Script）。
 *
 * Discord 的下載網址有簽章、大約 24 小時失效，所以開機跑一次、之後每 12 小時再掃一次：
 * 新附件加在最後，舊列只改寫 I:J（新的網址），K–M 不動。已刪的訊息找不到，網址欄寫「找不到」。
 * 上鎖的私人頻道不讀。紀錄（console）只印數字和錯誤代碼，絕不印檔名、內容或網址。
 */
import { a1Range, SheetError, type CellValue, type SheetTab } from '../digest/sheets';
import { formatTaipeiTime } from '../../practice/PracticeReportWriter';
import { isPrivateGuildChannel, snowflakeCompare, type RawDiscordChannel } from './history';

export const PEARL_ATTACH_TAB = '附件清單';
export const PEARL_ATTACH_HEADER = [
  '時間(+08)',
  '頻道',
  '訊息ID',
  '附件ID',
  '檔名',
  '類型',
  '大小(位元組)',
  '說話的人',
  '下載網址(約24小時有效)',
  '網址更新(+08)',
  '備份狀態',
  'Drive檔案ID',
  'SHA256',
];
export const PEARL_ATTACH_MISSING = '找不到';
const DISCORD_API = 'https://discord.com/api/v10';
const PAGE = 100;
const TEXT_CHANNEL_TYPES = new Set([0, 5]);
const PAGE_GAP_MS = 250;
const CALL_TIMEOUT_MS = 60_000;
const MAX_FAILURES = 5;
/** 一次改寫多少列的網址。 */
const URL_CHUNK = 2_000;

export interface AttachSheets {
  listTabs(): Promise<SheetTab[]>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number; index?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
}

export interface RawAttachment {
  id: string;
  filename?: string;
  content_type?: string | null;
  size?: number;
  url?: string;
}

export interface RawAttachMessage {
  id: string;
  type?: number;
  timestamp: string;
  author: { id: string; username: string; global_name?: string | null; bot?: boolean };
  member?: { nick?: string | null };
  attachments?: RawAttachment[];
}

export interface AttachmentRow {
  at: number;
  channel: string;
  messageId: string;
  attachmentId: string;
  filename: string;
  contentType: string;
  size: number;
  speaker: string;
  url: string;
}

export interface AttachResult {
  status: 'done' | 'failed';
  /** 這次掃到的附件數。 */
  found: number;
  /** 新加的列數。 */
  added: number;
  /** 掃到的附件總大小（位元組）。 */
  bytes: number;
  channels: number;
  pages: number;
  error: string | null;
}

export interface AttachOptions {
  sheets: AttachSheets;
  botToken: string;
  guildId: string;
  mainChannelId: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  callTimeoutMs?: number;
}

/** 副檔名或 content_type 推不出時用的類型。 */
export function attachmentType(a: RawAttachment): string {
  const ct = (a.content_type ?? '').split(';')[0].trim().toLowerCase();
  if (ct) return ct;
  const ext = (/\.([a-z0-9]+)$/i.exec(a.filename ?? '')?.[1] ?? '').toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic'].includes(ext)) return `image/${ext === 'jpg' ? 'jpeg' : ext}`;
  if (['mp4', 'mov', 'webm', 'm4v'].includes(ext)) return `video/${ext === 'mov' ? 'quicktime' : ext}`;
  return 'application/octet-stream';
}

export function attachmentRows(m: RawAttachMessage, channel: string): AttachmentRow[] {
  return (m.attachments ?? [])
    .filter((a) => /^\d+$/.test(a.id ?? ''))
    .map((a) => ({
      at: Date.parse(m.timestamp),
      channel,
      messageId: m.id,
      attachmentId: a.id,
      filename: a.filename ?? '',
      contentType: attachmentType(a),
      size: typeof a.size === 'number' ? a.size : 0,
      speaker: m.member?.nick ?? m.author.global_name ?? m.author.username,
      url: a.url ?? '',
    }));
}

class DiscordStatusError extends Error {
  constructor(readonly status: number) {
    super(`discord ${status}`);
  }
}

function errorCode(err: unknown): string {
  if (err instanceof SheetError) return `${err.step} ${err.status ?? '-'}`;
  return err instanceof Error ? err.message.slice(0, 60) : typeof err;
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timeout`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

async function discordGet<T>(o: AttachOptions, path: string): Promise<T> {
  const doFetch = o.fetchImpl ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const ms = o.callTimeoutMs ?? CALL_TIMEOUT_MS;
  let failures = 0;
  for (;;) {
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
    if (r.status === 401 || r.status === 403 || r.status === 404 || failures >= MAX_FAILURES) throw new DiscordStatusError(r.status);
    await sleep(2000 * failures);
  }
}

/** 掃一個頻道的全部附件（由舊到新）。 */
async function scanChannel(o: AttachOptions, id: string, name: string, result: AttachResult): Promise<AttachmentRow[]> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const out: AttachmentRow[] = [];
  let after = '0';
  for (;;) {
    const page = await discordGet<RawAttachMessage[]>(o, `/channels/${id}/messages?limit=${PAGE}&after=${after}`);
    result.pages++;
    const fresh = page.filter((m) => snowflakeCompare(m.id, after) > 0).sort((a, b) => snowflakeCompare(a.id, b.id));
    for (const m of fresh) out.push(...attachmentRows(m, name));
    if (fresh.length > 0) after = fresh[fresh.length - 1].id;
    if (page.length < PAGE || fresh.length === 0) break;
    await sleep(PAGE_GAP_MS);
  }
  return out;
}

export function attachmentCells(r: AttachmentRow, stamp: string): CellValue[] {
  return [
    formatTaipeiTime(r.at),
    r.channel,
    r.messageId,
    r.attachmentId,
    r.filename,
    r.contentType,
    r.size,
    r.speaker,
    r.url,
    stamp,
  ];
}

/** 掃一次：新附件加到最後，舊列改寫網址。不丟錯。 */
export async function runAttachmentManifest(o: AttachOptions): Promise<AttachResult> {
  const result: AttachResult = { status: 'failed', found: 0, added: 0, bytes: 0, channels: 0, pages: 0, error: null };
  const ms = o.callTimeoutMs ?? CALL_TIMEOUT_MS;
  const stamp = formatTaipeiTime((o.now ?? Date.now)());
  try {
    const tabs = await o.sheets.listTabs();
    if (!tabs.some((t) => t.title === PEARL_ATTACH_TAB)) {
      await o.sheets.addTab(PEARL_ATTACH_TAB, { frozenRows: 1, columns: PEARL_ATTACH_HEADER.length });
    }
    await o.sheets.updateValues(a1Range(PEARL_ATTACH_TAB, 'A1:M1'), [PEARL_ATTACH_HEADER]);

    const raw = await discordGet<RawDiscordChannel[]>(o, `/guilds/${o.guildId}/channels`);
    const channels = raw
      .filter((c) => TEXT_CHANNEL_TYPES.has(c.type) && !isPrivateGuildChannel(c, o.guildId))
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .map((c) => ({ id: c.id, name: c.name ?? '' }));
    if (!channels.some((c) => c.id === o.mainChannelId) && !raw.some((c) => c.id === o.mainChannelId)) {
      channels.unshift({ id: o.mainChannelId, name: 'chat-chat' });
    }

    const scanned: AttachmentRow[] = [];
    for (const ch of channels) {
      try {
        scanned.push(...(await scanChannel(o, ch.id, ch.name, result)));
        result.channels++;
      } catch (err) {
        if (err instanceof DiscordStatusError && (err.status === 403 || err.status === 404)) continue;
        throw err;
      }
    }
    result.found = scanned.length;
    result.bytes = scanned.reduce((s, r) => s + r.size, 0);

    const existing = (await o.sheets.readValues(a1Range(PEARL_ATTACH_TAB, 'D2:D'))).map((r) => String(r[0] ?? ''));
    const byId = new Map(scanned.map((r) => [r.attachmentId, r]));
    const known = new Set(existing);
    const fresh = scanned.filter((r) => !known.has(r.attachmentId));

    // 舊列：只改寫 I:J（K–M 是搬檔的人寫的，不碰）。
    for (let start = 0; start < existing.length; start += URL_CHUNK) {
      const part = existing.slice(start, start + URL_CHUNK);
      const values: CellValue[][] = part.map((id) => {
        const hit = byId.get(id);
        return hit ? [hit.url, stamp] : [PEARL_ATTACH_MISSING, stamp];
      });
      await withTimeout(
        o.sheets.updateValues(a1Range(PEARL_ATTACH_TAB, `I${start + 2}:J${start + 1 + part.length}`), values),
        ms,
        'sheet urls',
      );
    }
    for (let start = 0; start < fresh.length; start += URL_CHUNK) {
      await withTimeout(
        o.sheets.appendValues(
          a1Range(PEARL_ATTACH_TAB, 'A1:J1'),
          fresh.slice(start, start + URL_CHUNK).map((r) => attachmentCells(r, stamp)),
        ),
        ms,
        'sheet append',
      );
      result.added += Math.min(URL_CHUNK, fresh.length - start);
    }
    result.status = 'done';
    console.log(
      `[pearl attachments] done — ${result.found} attachments (${Math.round(result.bytes / 1_048_576)} MB), ` +
        `${result.added} new, ${result.channels} channels, ${result.pages} pages`,
    );
  } catch (err) {
    result.error = errorCode(err);
    console.error(`[pearl attachments] stopped (${result.error})`);
  }
  return result;
}
