/**
 * 留言板（站長 2026-12-08：Q&A 區和問題回饋做在一起，和 DC／LINE 機器人連動，可以用 /reply 編號 回覆某一串）。
 *
 * 不另外做一套：一串留言＝原本的百科回報（services/communityReports.ts 的【百科回報・類型】#R…，貼在 DC 同步閒聊＋LINE 群組），
 * 多一個類型「提問」；編號（#R…）就是這一串的代號。回覆＝DC 同步閒聊裡「回覆那一則」的訊息：
 *   - 網站、LINE、DC 的 /reply 編號 內容：bot 貼一則「【留言板回覆】#R… 內容（來自…）」，在 DC 是回覆那一串的原訊息；
 *   - DC 裡直接對那一則按「回覆」打的字不算（那個人沒有要公開到網站）；要上留言板請用 /reply。
 * 不用審核（站長 2026-12-08：「不用審核，只要回覆具名即可；名字可以抓 LINE／DC 的名稱對照」）：送出就公開在網站。
 * 具名：提問與所有回覆顯示名字 — DC＝伺服器顯示名稱、LINE＝群組顯示名稱、網站登入的＝綁了 GitHub 是 @login、否則登入的顯示名稱，顯示名稱先對
 * 玩家名單（戰績快取的玩家名字＋player_aliases.json 的舊名，shared/playerNameMatch 的 findSamePlayerName，跟 /戰績、
 * 網站玩家頁同一套）：對得到用正式寫法，對不到用原來的顯示名稱。只有名字：不給帳號、使用者 id、DC 連結、頭像。
 * 網站一定要登入才能留言（站長 2026-12-08：「不接受匿名回覆或回饋，要求登入」；自動訪客不算登入）：留言板開著時
 * POST /api/feedback 與 POST /api/reports/:code/replies 沒登入回 401（routes/feedback.ts 的 boardAuthor）。
 * 原本三種回報（錯誤／建議／文章內容）與牌譜更正照舊不顯示暱稱。內容的 @提及 照舊換成 ○○（services/reportBoard.ts）。
 * 下架：在 DC 把那一則刪掉（網站最慢 5 分鐘後跟上）；整串可以照舊用 listCommunityReports --status 隱藏。
 *
 * 總開關 MESSAGE_BOARD（預設開，MESSAGE_BOARD=off 才關，communityReports.messageBoardEnabled）。
 */
import { findSamePlayerName } from '@avalon/shared';
import {
  escapeDiscordMarkdown, FEEDBACK_NAME_MAX, REPORT_SOURCE_LABEL, unescapeDiscordMarkdown,
  type ReportSource, type SyncPlatform,
} from './communityReports';

export const REPLY_PREFIX = '【留言板回覆】';
export const REPLY_MESSAGE_MAX = 800;
/** 網站上一串最多列幾則回覆（舊的在前）。 */
export const REPLIES_PER_THREAD_MAX = 30;
/** 拿不到平台顯示名稱時用的字。 */
export const FALLBACK_NAME: Record<ReportSource, string> = { web: '網站會員', line: 'LINE 成員', discord: 'DC 成員' };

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
  /** 顯示的名字（對過玩家名單的）。 */
  name: string;
}

// 控制字元、雙向文字控制、BOM（換行留著）。
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

export function cleanReplyMessage(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\r\n?/g, '\n').replace(UNSAFE_CHARS, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, REPLY_MESSAGE_MAX);
}

/**
 * 名字：去控制字元、空白縮成一個、「・」換成「·」（「（來自…・名字・頁面 …）」用 ・ 分欄）、
 * 最多 FEEDBACK_NAME_MAX 字。空的 → ''。
 */
export function cleanBoardName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const s = raw.replace(/\r?\n/g, ' ').replace(UNSAFE_CHARS, ' ').replace(/・/g, '·').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, FEEDBACK_NAME_MAX).join('').trim();
}

export interface BoardNameDeps {
  /** 玩家名字（場數多的在前）；預設讀戰績快取。 */
  playerNames?: () => Promise<readonly string[]>;
  /** player_aliases（舊名 → 正式名字）；預設讀戰績快取的 players.aliases。 */
  aliases?: () => Promise<Readonly<Record<string, string>>>;
}

/**
 * 平台顯示名稱 → 留言板上的名字：是某位玩家（名字一樣，只差大小寫／全半形／空白；或是 player_aliases 裡的舊名）
 * → 那位玩家的正式寫法；不是 → 原來的名字。名單讀不到就用原來的名字。空的 → ''。
 */
export async function resolveBoardName(raw: unknown, deps: BoardNameDeps = {}): Promise<string> {
  const name = cleanBoardName(raw);
  if (!name) return '';
  try {
    const sheets = deps.playerNames && deps.aliases ? null : await import('./sheetsAnalysis');
    const [names, aliases] = await Promise.all([
      deps.playerNames ? deps.playerNames() : sheets!.getAllPlayerStats().then((ps) => ps.slice().sort((a, b) => b.totalGames - a.totalGames).map((p) => p.name)),
      deps.aliases ? deps.aliases() : sheets!.getPlayerAliases(),
    ]);
    return cleanBoardName(findSamePlayerName(name, names, undefined, aliases) ?? name) || name;
  } catch {
    return name;
  }
}

/** 「（來自網站・名字・頁面 …）」那行 → 名字（DC 版要先拿掉跳脫）；沒有名字 → null。 */
export function parseFromLine(line: string): string | null {
  const m = /^（來自(?:網站|LINE|DC)(?:・([\s\S]*))?）$/u.exec((line ?? '').trim());
  if (!m || !m[1]) return null;
  const parts = m[1].split('・');
  if (parts[parts.length - 1].startsWith('頁面 ')) parts.pop();
  return cleanBoardName(unescapeDiscordMarkdown(parts.join('・'))) || null;
}

/** 「【留言板回覆】#R8X3KQ2A 內容…」＋「（來自LINE・名字）」。DC 版內容與名字跳脫 markdown。 */
export function formatReplyMessage(r: BoardReply, platform: SyncPlatform): string {
  const show = platform === 'discord' ? escapeDiscordMarkdown : (s: string): string => s;
  const name = cleanBoardName(r.name) || FALLBACK_NAME[r.source];
  const from = [`來自${REPORT_SOURCE_LABEL[r.source]}`, show(name)];
  const head = `${REPLY_PREFIX}#${r.code} `;
  const tail = `\n（${from.join('・')}）`;
  const room = 2000 - head.length - tail.length;
  const body = show(cleanReplyMessage(r.message));
  return `${head}${body.length > room ? `${body.slice(0, room - 1)}…` : body}${tail}`;
}

const SOURCE_BY_LABEL = new Map<string, ReportSource>(
  (Object.entries(REPORT_SOURCE_LABEL) as [ReportSource, string][]).map(([k, v]) => [v, k]),
);

/** bot 貼的回覆 → 代號、內容（不含「（來自…）」那行）、來源、名字；不是 → null。 */
export function parseReplyMessage(content: string): { code: string; text: string; source: ReportSource | null; name: string | null } | null {
  const m = /^【留言板回覆】#([0-9A-Z]{4,12}) ?([\s\S]*)$/u.exec(content ?? '');
  if (!m) return null;
  const lines = m[2].split('\n');
  // 「（來自…）」是 bot 加的最後一行（內容裡自己寫的不算）。
  let fromAt = -1;
  for (let i = lines.length - 1; i >= 0 && fromAt < 0; i -= 1) if (lines[i].trim().startsWith('（來自')) fromAt = i;
  const from = fromAt >= 0 ? /^（來自(網站|LINE|DC)[・）]/u.exec(lines[fromAt].trim()) : null;
  const text = unescapeDiscordMarkdown((fromAt >= 0 ? lines.slice(0, fromAt) : lines).join('\n')).trim();
  return { code: m[1], text, source: from ? SOURCE_BY_LABEL.get(from[1]) ?? null : null, name: fromAt >= 0 ? parseFromLine(lines[fromAt]) : null };
}
