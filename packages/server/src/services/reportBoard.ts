/**
 * 網站「回報與修正」頁的資料（站長 2026-11-19：「bug 修正可以直接呈現在百科網站上嗎? (留言功能)」）。
 *
 * 來源：DC #同步閒聊 裡 bot 自己發的【百科回報…】訊息（網站「問題回報」、LINE／DC 的 /回報、/更正 都貼在那裡，
 * services/communityReports.ts），加上每日例行作業寫在那則最後的狀態行（services/reportStatus.ts）。
 * 伺服器用 DISCORD_BOT_TOKEN 往回讀頻道（最多 REPORT_BOARD_MAX_PAGES 頁、REPORT_BOARD_DAYS 天），記憶體快取 5 分鐘（同 aiGameForum）；
 * 讀過的回報留在記憶體，掃描範圍外的舊回報照樣列（重啟歸零）。
 *
 * 網站上是公開的，所以：
 *   - 只給 編號、日期、類型、來源平台、頁面、內容、狀態、說明、連結；不給暱稱、帳號、DC 訊息連結。
 *   - 「（來自網站・暱稱・頁面 …）」那行整行不給（只從裡面拿頁面路徑）；內容裡的 @提及、「暱稱：…」之類的換成 ○○。
 *   - 牌譜更正（/更正）的內容可能是整份牌譜（有暱稱），只給第一行「[更正] 局號」。
 *   - 狀態「隱藏」的不列；REPORTS_BOARD=off 整個關掉。
 * log 只寫數量與狀態碼。
 */
import {
  DISCORD_API, FEEDBACK_KIND_LABEL, hasDoneMark, messageBoardEnabled, REPORT_DONE_MARK, REPORT_PREFIX, resolveSyncDiscordChannelId,
  type FeedbackKind, type ReportSource,
} from './communityReports';
import { parseAdminIds, parseReportMessage } from './communityReportsList';
import { resolveAiGameGuildId, snowflakeTime } from './aiGameForum';
import { findStatus, type PublicReportStatus } from './reportStatus';
import { BOARD_APPROVE_EMOJI, parseReplyMessage, REPLIES_PER_THREAD_MAX, REPLY_PREFIX } from './messageBoard';

export const REPORT_BOARD_TTL_MS = 5 * 60_000;
export const REPORT_BOARD_DAYS = 60;
export const REPORT_BOARD_MAX_PAGES = 20;
export const REPORT_BOARD_LIST_MAX = 150;
export const REPORTS_NOT_CONFIGURED = 'reports not configured';
export const REPORTS_UNAVAILABLE = 'reports unavailable';
/** 換掉名字用的字。 */
export const NAME_MASK = '○○';

type Fetch = typeof fetch;

export interface PublicReport {
  /** #R… 編號（訊息裡的）。 */
  id: string;
  /** 送出的時間（ISO）。 */
  createdAt: string;
  kind: FeedbackKind | null;
  kindLabel: string;
  source: ReportSource | null;
  /** 回報時的頁面（/…或 /#…；網站送的才有）。 */
  page: string | null;
  text: string;
  status: PublicReportStatus;
  note: string | null;
  link: string | null;
  /** 狀態最後一次更新（DC 那則被編輯的時間）；沒有狀態行 → null。 */
  updatedAt: string | null;
  /** 留言板開著才有：核可過的回覆（舊的在前；沒有暱稱）。 */
  replies?: PublicReply[];
}

/** 留言板的一則回覆（網站版：沒有暱稱、帳號、DC 連結）。 */
export interface PublicReply {
  createdAt: string;
  /** 從哪裡回的（DC 裡直接按「回覆」的＝discord）。 */
  source: ReportSource | null;
  text: string;
}

/** 留言板的設定（MESSAGE_BOARD=on 才給）：誰按 ✅ 算核可。 */
export interface BoardOptions {
  guildId: string;
  /** ADMIN_DISCORD_IDS 拆好的 id（群組擁有者另外查）。 */
  adminIds: readonly string[];
}

export type ThreadLookup =
  | { ok: true; messageId: string; isPublic: boolean }
  | { ok: false; error: 'not_found' | 'unavailable' };

interface DiscordMessage {
  id?: string;
  content?: string;
  author?: { id?: string };
  message_reference?: { message_id?: string };
  edited_timestamp?: string | null;
  reactions?: { emoji?: { name?: string | null }; count?: number }[];
}

// 控制字元、雙向文字控制、BOM。
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const NAME_LABELS = '暱稱|名字|名稱|署名|回報者|回報人|聯絡方式|聯絡|帳號|玩家名稱|使用者|用戶|稱呼|ID|nickname|username|name|user|contact|from';
/** 「我的ID是…」「暱稱叫…」「我叫…」：這幾個標籤後面接 是／為／叫 也算名字（「名字是」太常是一般句子，不算）。 */
const NAME_IS_LABELS = '暱稱|帳號|ID|署名';
/**
 * 名字：到空白或標點為止；英數結尾、後面空白再接英數開頭的字，一起算（「Kip Lune」不會只遮掉 Kip；「測試甲 abc」只遮測試甲）。
 */
const nameToken = (stop: string): string => String.raw`[^\s${stop}]+(?:(?<=[A-Za-z0-9_])[ \t]+[A-Za-z0-9_][^\s${stop}]*)*`;
const NAME_TOKEN = nameToken(',，。、;；)）');
const MENTION_TOKEN = nameToken('@＠,，.。、!！?？:：;；()（）「」『』[\\]<>');

/**
 * 內容去名字：DC 提及（<@123>、<@&123>）、@everyone／@here、「@某人」、「暱稱：某人」「name: 某人」這種標籤、
 * 「我的ID是某人」「我叫某人」、最後一行「by 某人」「—某人」「~某人」「某人 敬上」。
 * 其他照回報者寫的原樣（電子郵件的 @ 不動）。
 */
export function anonymizeReportText(raw: string): string {
  let s = (raw ?? '').replace(/\r\n?/g, '\n').replace(UNSAFE, '');
  s = s.replace(/<@[!&]?\d+>/g, `@${NAME_MASK}`).replace(/<#\d+>/g, '#頻道');
  s = s.replace(new RegExp(`(^|[^\\w.])[@＠]${MENTION_TOKEN}`, 'gu'), `$1@${NAME_MASK}`);
  s = s.replace(new RegExp(`(^|[^\\w])(${NAME_LABELS})\\s*[:：]\\s*${NAME_TOKEN}`, 'giu'), `$1$2：${NAME_MASK}`);
  s = s.replace(new RegExp(`(^|[^\\w])(${NAME_IS_LABELS})\\s*(是|為|叫)\\s*${NAME_TOKEN}`, 'giu'), `$1$2$3${NAME_MASK}`);
  s = s.replace(new RegExp(`我叫\\s*${NAME_TOKEN}`, 'gu'), `我叫${NAME_MASK}`);
  const lines = s.split('\n');
  const last = lines[lines.length - 1] ?? '';
  const signature = /^\s*(?:(?:by|from)(?:\s+|\s*[:：]\s*)|(?:—{1,2}|–|－{2}|-{2}|─{2}|[~～]{1,2})\s*)\S{1,20}\s*$/iu;
  if (lines.length > 1 && (signature.test(last) || /^\s*\S{1,20}\s*敬上\s*$/u.test(last))) lines.pop();
  return lines.join('\n').trim();
}

/**
 * 「（來自網站・…・頁面 <https://avalonpediatw.com/#records=123>）」→ '/#records'；沒有 → null。
 * 只給 # 後面的頁面名稱：#player=名字、#stats?f=…（篩選裡有玩家名字）後面的部分常常就是回報者自己，不公開
 * （網站也只拿頁面名稱顯示「牌譜紀錄」這種字）。
 */
export function pageOfReport(content: string): string | null {
  const from = (content ?? '').split('\n').map((l) => l.trim()).find((l) => l.startsWith('（來自')) ?? '';
  const m = /頁面 <?https:\/\/avalonpediatw\.com(\/[^\s<>）)]*)>?/u.exec(from);
  if (!m) return null;
  const route = /#([A-Za-z][\w-]{0,40})/.exec(m[1]);
  return route ? `/#${route[1]}` : null;
}

/**
 * bot 的一則【百科回報…】→ 網站版；不是回報、或狀態是「隱藏」→ null。
 * `doneByReply`：bot 回覆過這則、內容有「已處理」（舊的標記法）。
 */
export function toPublicReport(m: DiscordMessage, doneByReply = false): PublicReport | null {
  const content = m.content ?? '';
  if (!content.startsWith(REPORT_PREFIX) || typeof m.id !== 'string') return null;
  const r = parseReportMessage(content);
  if (!r) return null;
  const st = findStatus(content);
  if (st?.status === '隱藏') return null;
  const status: PublicReportStatus = st
    ? (st.status as PublicReportStatus)
    : (hasDoneMark(content, REPORT_DONE_MARK) || doneByReply ? '已處理' : '收到');
  // 牌譜更正：只給第一行（[更正] 局號），後面可能是整份牌譜。
  const text = r.kind === 'correction' ? r.text.split('\n')[0].trim() : r.text;
  return {
    id: r.id,
    createdAt: snowflakeTime(m.id),
    kind: r.kind,
    kindLabel: r.kind ? FEEDBACK_KIND_LABEL[r.kind] : '回報',
    source: r.source,
    page: pageOfReport(content),
    text: anonymizeReportText(text),
    status,
    note: st?.note ? anonymizeReportText(st.note) : null,
    link: st?.link ?? null,
    updatedAt: st && m.edited_timestamp ? new Date(m.edited_timestamp).toISOString() : null,
  };
}

export type ReportBoardLoad =
  | { ok: true; reports: PublicReport[]; fetchedAt: number; stale: boolean }
  | { ok: false; status: number; error: string };

export interface ReportBoardOptions {
  token: string;
  channelId: string;
  fetchImpl?: Fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (m: string) => void;
  days?: number;
  maxPages?: number;
  /** 留言板（沒給＝關：不列提問、沒有回覆）。 */
  board?: BoardOptions;
}

/** 找不到代號時最多多久重掃一次（/reply 打錯代號不會每次都去讀 DC）。 */
export const THREAD_LOOKUP_RESCAN_MS = 60_000;

const byNewest = (a: { key: string }, b: { key: string }): number => (BigInt(b.key) > BigInt(a.key) ? 1 : BigInt(b.key) < BigInt(a.key) ? -1 : 0);

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- 回傳型別由實作推導（同 createAiGameService）
export function createReportBoardService(options: ReportBoardOptions) {
  const f = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms)));
  const log = options.log ?? ((m: string): void => console.warn(`[reports] ${m}`));
  const headers = { Authorization: `Bot ${options.token}`, 'User-Agent': 'DiscordBot (avalonpediatw, 1.0)' };
  let botId = '';
  /** 讀過的回報（DC 訊息 id → 網站版）。 */
  const known = new Map<string, PublicReport>();
  const board = options.board ?? null;
  /** 留言板：還沒核可的提問（DC 訊息 id；可以回覆，但網站不列）。 */
  const pending = new Set<string>();
  /** 留言板：核可過的回覆（回覆的 DC 訊息 id → 哪一串、網站版）。 */
  const replies = new Map<string, { thread: string; reply: PublicReply }>();
  /** ✅ 查過的結果（訊息 id → 當時的 ✅ 數、有沒有核可的人按）。 */
  const approvals = new Map<string, { count: number; approved: boolean }>();
  let ownerId: string | null = null;
  let lastForcedScan = 0;
  let cache: { reports: PublicReport[]; fetchedAt: number } | null = null;
  let task: Promise<ReportBoardLoad> | null = null;
  let dirty = false;

  async function get(path: string): Promise<{ status: number; body: unknown }> {
    let res = await f(`${DISCORD_API}${path}`, { headers });
    if (res.status === 429) {
      const b = (await res.json().catch(() => ({}))) as { retry_after?: number };
      await sleep(Math.min(5, Math.max(0.5, Number(b.retry_after) || 1)) * 1000);
      res = await f(`${DISCORD_API}${path}`, { headers });
    }
    return { status: res.status, body: res.ok ? await res.json() : null };
  }

  /** 核可的人（群組擁有者＋ADMIN_DISCORD_IDS）。擁有者讀不到就只認名單，下次再試。 */
  async function approverIds(): Promise<Set<string>> {
    const ids = new Set<string>(board?.adminIds ?? []);
    if (board && ownerId === null) {
      const guild = await get(`/guilds/${board.guildId}`).catch(() => ({ status: 0, body: null }));
      const id = String((guild.body as { owner_id?: string } | null)?.owner_id ?? '');
      if (guild.status === 200 && id) ownerId = id;
      else log(`讀群組擁有者失敗：HTTP ${guild.status}（只認 ADMIN_DISCORD_IDS）`);
    }
    if (ownerId) ids.add(ownerId);
    return ids;
  }

  /** 這則有沒有核可的人按 ✅（✅ 數沒變就用上次查的）。讀不到＝沒核可。 */
  async function isApproved(m: DiscordMessage, approvers: Set<string>): Promise<boolean> {
    const id = m.id as string;
    const count = (m.reactions ?? []).find((r) => r.emoji?.name === BOARD_APPROVE_EMOJI)?.count ?? 0;
    if (count <= 0 || approvers.size === 0) return false;
    const seen = approvals.get(id);
    if (seen && seen.count === count) return seen.approved;
    const res = await get(`/channels/${options.channelId}/messages/${id}/reactions/${encodeURIComponent(BOARD_APPROVE_EMOJI)}?limit=100`)
      .catch(() => ({ status: 0, body: null }));
    if (res.status !== 200 || !Array.isArray(res.body)) return false;
    const approved = (res.body as { id?: string }[]).some((u) => typeof u.id === 'string' && approvers.has(u.id));
    approvals.set(id, { count, approved });
    if (approvals.size > 2000) approvals.delete(approvals.keys().next().value as string);
    return approved;
  }

  /** 網站版清單：留言板開著時拿掉還沒核可的提問、接上核可過的回覆。 */
  function assemble(sorted: { key: string; r: PublicReport }[]): PublicReport[] {
    if (!board) return sorted.map((x) => x.r);
    const byThread = new Map<string, { key: string; reply: PublicReply }[]>();
    for (const [key, v] of replies) byThread.set(v.thread, [...(byThread.get(v.thread) ?? []), { key, reply: v.reply }]);
    return sorted.filter((x) => !pending.has(x.key)).map(({ key, r }) => ({
      ...r,
      replies: (byThread.get(key) ?? []).sort((a, b) => -byNewest(a, b)).slice(0, REPLIES_PER_THREAD_MAX).map((x) => x.reply),
    }));
  }

  async function scan(): Promise<PublicReport[]> {
    if (!botId) {
      const me = await get('/users/@me');
      if (me.status !== 200) throw new Error(`HTTP ${me.status}`);
      botId = String((me.body as { id?: string }).id ?? '');
      if (!botId) throw new Error('no bot id');
    }
    const cutoff = now() - (options.days ?? REPORT_BOARD_DAYS) * 86_400_000;
    const messages: DiscordMessage[] = [];
    let before = '';
    let reachedEnd = false;
    for (let page = 0; page < (options.maxPages ?? REPORT_BOARD_MAX_PAGES); page += 1) {
      const res = await get(`/channels/${options.channelId}/messages?limit=100${before ? `&before=${before}` : ''}`);
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      const batch = Array.isArray(res.body) ? (res.body as DiscordMessage[]) : [];
      messages.push(...batch);
      const last = batch[batch.length - 1]?.id;
      if (batch.length < 100 || !last) { reachedEnd = true; break; }
      if (Date.parse(snowflakeTime(last)) < cutoff) { reachedEnd = true; break; }
      before = last;
    }
    const fromBot = messages.filter((m) => m.author?.id === botId && typeof m.id === 'string' && /^\d+$/.test(m.id));
    const doneByReply = new Set<string>();
    for (const m of fromBot) {
      const ref = m.message_reference?.message_id;
      // 留言板的回覆（【留言板回覆】…，內容是使用者寫的）不算處理標記
      if (ref && !(m.content ?? '').startsWith(REPLY_PREFIX) && /已處理/u.test(m.content ?? '')) doneByReply.add(ref);
    }
    // 這次掃到的範圍裡：重新算（刪掉的、改成隱藏的拿掉）；範圍外的舊回報留著。
    const ids = messages.map((m) => m.id).filter((x): x is string => typeof x === 'string' && /^\d+$/.test(x));
    const oldest = reachedEnd ? 0n : ids.reduce((min, x) => (BigInt(x) < min ? BigInt(x) : min), ids.length ? BigInt(ids[0]) : 0n);
    for (const key of [...known.keys()]) if (BigInt(key) >= oldest) { known.delete(key); pending.delete(key); }
    for (const key of [...replies.keys()]) if (BigInt(key) >= oldest) replies.delete(key);
    const approvers = board ? await approverIds() : new Set<string>();
    for (const m of fromBot) {
      const r = toPublicReport(m, doneByReply.has(m.id as string));
      if (!r || Date.parse(r.createdAt) < cutoff) continue;
      if (r.kind === 'question') {
        // 提問：留言板關著不列；開著要核可（按 ✅，或每日例行作業標過狀態）才上網站。
        if (!board) continue;
        if (!findStatus(m.content ?? '') && !(await isApproved(m, approvers))) pending.add(m.id as string);
      }
      known.set(m.id as string, r);
    }
    if (board) {
      // 回覆：回覆某一串原訊息的訊息（bot 貼的【留言板回覆】，或群組裡的人在 DC 直接按「回覆」），核可的人按了 ✅ 才列。
      for (const m of messages) {
        const id = m.id;
        const ref = m.message_reference?.message_id;
        if (typeof id !== 'string' || !/^\d+$/.test(id) || !ref || !known.has(ref)) continue;
        const content = m.content ?? '';
        const own = m.author?.id === botId;
        const parsed = own ? parseReplyMessage(content) : null;
        if (own && (!parsed || !content.startsWith(REPLY_PREFIX))) continue; // bot 的其他回覆（「已處理，謝謝」）不算
        const text = anonymizeReportText(parsed ? parsed.text : content);
        if (!text || !(await isApproved(m, approvers))) continue;
        replies.set(id, { thread: ref, reply: { createdAt: snowflakeTime(id), source: parsed ? parsed.source : 'discord', text } });
      }
    }
    for (const [key, r] of known) if (Date.parse(r.createdAt) < cutoff) { known.delete(key); pending.delete(key); }
    const sorted = [...known.entries()].map(([key, r]) => ({ key, r })).sort(byNewest);
    for (const { key } of sorted.slice(REPORT_BOARD_LIST_MAX)) { known.delete(key); pending.delete(key); }
    for (const [key, v] of replies) if (!known.has(v.thread)) replies.delete(key);
    log(`讀了 ${messages.length} 則訊息，回報 ${known.size} 則${board ? `（待核可的提問 ${pending.size}、回覆 ${replies.size}）` : ''}`);
    return assemble(sorted.slice(0, REPORT_BOARD_LIST_MAX));
  }

  /** 最近的回報（快取 REPORT_BOARD_TTL_MS；讀不到時有舊的回舊的）。 */
  async function listReports(): Promise<ReportBoardLoad> {
    if (cache && !dirty && now() - cache.fetchedAt < REPORT_BOARD_TTL_MS) return { ok: true, ...cache, stale: false };
    if (task) return task;
    dirty = false;
    task = (async (): Promise<ReportBoardLoad> => {
      try {
        const reports = await scan();
        cache = { reports, fetchedAt: now() };
        return { ok: true, ...cache, stale: false };
      } catch (err) {
        log(`讀取失敗：${err instanceof Error ? err.message : 'error'}`);
        if (cache) return { ok: true, ...cache, stale: true };
        return { ok: false, status: 503, error: REPORTS_UNAVAILABLE };
      } finally {
        task = null;
      }
    })();
    return task;
  }

  /** 有人剛送出回報：下一次讀就重新掃（不用等 5 分鐘）。 */
  function invalidate(): void {
    dirty = true;
  }

  /**
   * 留言板：代號（R…）→ 那一串在 DC 的原訊息（/reply 與網站回覆用）。清單裡沒有就重掃一次（最多每分鐘一次）。
   * isPublic＝網站上看得到（還沒核可的提問＝false：DC／LINE 可以回，網站不能）。
   */
  async function findThread(code: string): Promise<ThreadLookup> {
    const lookup = (): ThreadLookup | null => {
      for (const [key, r] of known) if (r.id === code) return { ok: true, messageId: key, isPublic: !pending.has(key) };
      return null;
    };
    const first = await listReports();
    if (!first.ok) return { ok: false, error: 'unavailable' };
    const hit = lookup();
    if (hit) return hit;
    if (first.stale || now() - lastForcedScan < THREAD_LOOKUP_RESCAN_MS || now() - (cache?.fetchedAt ?? 0) < 5_000) return { ok: false, error: 'not_found' };
    lastForcedScan = now();
    dirty = true;
    const again = await listReports();
    if (!again.ok) return { ok: false, error: 'unavailable' };
    return lookup() ?? { ok: false, error: 'not_found' };
  }

  return { listReports, invalidate, findThread, boardEnabled: board !== null };
}

export type ReportBoardService = ReturnType<typeof createReportBoardService>;

let service: ReportBoardService | null = null;
let serviceKey = '';
let override: ReportBoardService | null | undefined;

/** 伺服器的回報看板（DISCORD_BOT_TOKEN 沒設、或 REPORTS_BOARD=off → null）。 */
export function reportBoardService(env: NodeJS.ProcessEnv = process.env): ReportBoardService | null {
  if (override !== undefined) return override;
  const token = (env.DISCORD_BOT_TOKEN ?? '').trim();
  if (!token || ['off', 'none', 'false', '0', 'no'].includes((env.REPORTS_BOARD ?? '').trim().toLowerCase())) return null;
  const channelId = resolveSyncDiscordChannelId(env);
  const board: BoardOptions | undefined = messageBoardEnabled(env)
    ? { guildId: resolveAiGameGuildId(env), adminIds: parseAdminIds(env.ADMIN_DISCORD_IDS) }
    : undefined;
  const key = `${token}:${channelId}:${board ? `${board.guildId}:${board.adminIds.join(',')}` : 'off'}`;
  if (!service || serviceKey !== key) {
    service = createReportBoardService({ token, channelId, board });
    serviceKey = key;
  }
  return service;
}

/** 網站剛送出一筆回報（routes/feedback.ts）：看板下一次讀就重新掃。 */
export function invalidateReportBoard(env: NodeJS.ProcessEnv = process.env): void {
  reportBoardService(env)?.invalidate();
}

/** 測試用：換掉伺服器的服務（null＝沒設定；undefined＝回到正常）。 */
export function setReportBoardServiceForTests(next: ReportBoardService | null | undefined): void {
  override = next;
}
