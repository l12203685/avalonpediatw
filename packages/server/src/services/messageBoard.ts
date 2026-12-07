/**
 * 留言板（站長 2026-12-08：Q&A 區和問題回饋做在一起，和 DC／LINE 機器人連動，可以用 /reply 編號 回覆某一串）。
 *
 * 不另外做一套：一串留言＝原本的百科回報（services/communityReports.ts 的【百科回報・類型】#R…，貼在 DC 同步閒聊＋LINE 群組），
 * 多一個類型「提問」；編號（#R…）就是這一串的代號。回覆＝DC 同步閒聊裡「回覆那一則」的訊息：
 *   - 網站、LINE、DC 的 /reply 編號 內容：bot 貼一則「【留言板回覆】#R… 內容（來自…）」，在 DC 是回覆那一串的原訊息；
 *   - DC 裡直接對那一則按「回覆」打字也算。
 * 公開在網站前要核可（群組擁有者或 ADMIN_DISCORD_IDS 在 DC 那則按 ✅）：提問、每一則回覆都要；
 * 原本的三種回報（錯誤／建議／文章內容）照舊直接列。提問有狀態行（每日例行作業標過）也算核可。
 * 網站上不顯示暱稱與帳號，內容的 @提及 換成 ○○（services/reportBoard.ts）。
 *
 * 總開關 MESSAGE_BOARD（預設關，communityReports.messageBoardEnabled）。
 */
import {
  escapeDiscordMarkdown, FEEDBACK_NAME_MAX, REPORT_SOURCE_LABEL, unescapeDiscordMarkdown,
  type ReportSource, type SyncPlatform,
} from './communityReports';

export const REPLY_PREFIX = '【留言板回覆】';
export const REPLY_MESSAGE_MAX = 800;
/** 網站上一串最多列幾則回覆（舊的在前）。 */
export const REPLIES_PER_THREAD_MAX = 30;
export const BOARD_APPROVE_EMOJI = '✅';

/** 一串的代號：R＋8 碼（同回報編號）；使用者可能打小寫、前面帶 #。認不得 → null。 */
export function normalizeThreadCode(raw: string | null | undefined): string | null {
  const s = (raw ?? '').normalize('NFKC').trim().replace(/^#/, '').toUpperCase();
  return /^R[0-9A-HJKMNP-TV-Z]{8}$/.test(s) ? s : null;
}

export interface BoardReply {
  /** 回哪一串（#R…）。 */
  code: string;
  message: string;
  source: ReportSource;
  /** 回覆者自己填的暱稱（選填；只貼到 DC／LINE，網站不顯示）。 */
  name?: string;
}

// 控制字元、雙向文字控制、BOM（換行留著）。
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

export function cleanReplyMessage(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n?/g, '\n').replace(UNSAFE_CHARS, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, REPLY_MESSAGE_MAX);
}

/** 「【留言板回覆】#R8X3KQ2A 內容…」＋「（來自LINE）」。DC 版內容跳脫 markdown。 */
export function formatReplyMessage(r: BoardReply, platform: SyncPlatform): string {
  const show = platform === 'discord' ? escapeDiscordMarkdown : (s: string): string => s;
  const name = (r.name ?? '').replace(UNSAFE_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, FEEDBACK_NAME_MAX);
  const from = [`來自${REPORT_SOURCE_LABEL[r.source]}`];
  if (name) from.push(show(name));
  const head = `${REPLY_PREFIX}#${r.code} `;
  const tail = `\n（${from.join('・')}）`;
  const room = 2000 - head.length - tail.length;
  const body = show(cleanReplyMessage(r.message));
  return `${head}${body.length > room ? `${body.slice(0, room - 1)}…` : body}${tail}`;
}

const SOURCE_BY_LABEL = new Map<string, ReportSource>(
  (Object.entries(REPORT_SOURCE_LABEL) as [ReportSource, string][]).map(([k, v]) => [v, k]),
);

/** bot 貼的回覆 → 代號、內容（不含「（來自…）」那行，所以沒有暱稱）、來源；不是 → null。 */
export function parseReplyMessage(content: string): { code: string; text: string; source: ReportSource | null } | null {
  const m = /^【留言板回覆】#([0-9A-Z]{4,12}) ?([\s\S]*)$/u.exec(content ?? '');
  if (!m) return null;
  const lines = m[2].split('\n');
  // 「（來自…）」是 bot 加的最後一行（內容裡自己寫的不算）。
  let fromAt = -1;
  for (let i = lines.length - 1; i >= 0 && fromAt < 0; i -= 1) if (lines[i].trim().startsWith('（來自')) fromAt = i;
  const from = fromAt >= 0 ? /^（來自(網站|LINE|DC)[・）]/u.exec(lines[fromAt].trim()) : null;
  const text = unescapeDiscordMarkdown((fromAt >= 0 ? lines.slice(0, fromAt) : lines).join('\n')).trim();
  return { code: m[1], text, source: from ? SOURCE_BY_LABEL.get(from[1]) ?? null : null };
}
