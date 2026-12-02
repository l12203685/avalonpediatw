/**
 * AI騎士 在真人房裡的「先問、有人不要就走」與每局紀錄（純函式；scripts/signagePlayer.ts 用，測試在 src/__tests__/SignageConsent.test.ts）。
 *
 * 站長 2026-12-02（原話）：
 *   「以後百科開真人局的時候先最多加一隻進去看看」
 *   「不是 補滿的功能還是要維持 我是指主動加入局內 最多自動加一隻」
 *   「然後注意有沒有被拒絕 有的話一樣詢問場上 只要有人反應不希望AI騎士加入就退出」
 *   「派進去的都先用AI騎士_百科 最強最新的」
 *
 * - 坐下時在聊天室說一句：觀察期的 AI騎士，不希望它加入就直接說（JOIN_NOTICE）。
 * - 開局前、兩局之間：任何一個人表示不要（objectionIntent，'lobby'）就馬上走。
 * - 對局中：練習台中途離開整桌會卡住（2026-11-03 實測：以暱稱認人，桌子會等這個座位），所以回「這局打完就走」，打完就走。
 *   對局中別人在講遊戲（「不要派他」「不想投」），所以要提到 AI／機器人／騎士 才算（'game'）。
 * - 被拒絕：房間被關掉（被導回大廳）、座位不見、加入被擋 → 記一筆（不記名字），24 小時不再去（src/services/seatFillerRefusals.ts）。
 * - 每局一筆紀錄（房號、日期、騎士、角色、陣營、勝負），反對與拒絕也各一筆；不寫暱稱、不寫聊天內容。
 */
import type { LobbyRoom, SUser } from './signageAdapter';
import { NO_BOT_RE, hasPediaBot } from './signageAdapter';
import { refusalCacheKeyFromHashes, refusalRoomHash } from '../src/services/seatFillerRefusals';

/** 坐下時說的一句話（觀察期；有人不要就走）。 */
export const JOIN_NOTICE = 'AI騎士（觀察期的測試機器人）來補位。有人不希望AI騎士加入，直接說一聲（例如「不要AI」「離開」），我就離開';
/** 開局前／兩局之間有人反對：說完就走。 */
export const LEAVE_NOW_TEXT = '好，我先離開，謝謝！';
/** 對局中有人反對：中途離開整桌會卡住，這局打完再走。 */
export const LEAVE_AFTER_GAME_TEXT = 'AI騎士：收到，這局打完我就離開（中途離開整桌會卡住）';

/** 叫它留下（優先：「不用離開」「不要走」也含「離開」「不要」）。 */
const STAY_RE = /留下|留著|別走|不要走|不用走|不用離開|不必離開|不要離開|繼續|別踢|不要踢|不用踢/u;
/** 叫它走（開局前；原本 11/04 的字＋走開、滾、踢）。 */
const LEAVE_RE = /離開|走吧|請走|你走|快走|走開|滾|退出|退房|bye|掰|踢/iu;
/** 提到 AI騎士 本身。 */
const BOT_REF_RE = /\bai\b|機器人|机器人|騎士|骑士|\bbots?\b|百科|電腦|电脑/iu;
/** 表示不要。 */
const NEG_RE = /不要|不希望|不想|不需要|不用|不歡迎|拒絕|討厭|踢|kick|\bno\b|別來|不可以|不行/iu;
/** 對局中：「不要AI」「踢掉機器人」「AI 離開」這種直接對著 AI騎士 說的才算（「AI 不要派他」是在講遊戲）。 */
const GAME_OBJECTION_RE = new RegExp(
  '(?:不要|不希望|不想要?|不需要|不歡迎|拒絕|踢掉?|kick|\\bno)\\s*(?:跟|和|與)?\\s*(?:這隻|這個|那隻|那個)?\\s*(?:\\bai\\b|機器人|机器人|騎士|骑士|\\bbots?\\b)'
  + '|(?:\\bai\\b|機器人|机器人|騎士|骑士|\\bbots?\\b)\\s*\\S{0,3}?\\s*(?:離開|走開|滾|退出|出去|走吧|快走|請走)',
  'iu',
);
/** 單獨一句就算（開局前，剛問完）：「不要」「不想」「no」。 */
const BARE_NEG_RE = /^(?:不要|不想|不希望|不需要|不用了?|no|nope|不行|拒絕)[!！。.~～]*$/iu;

/**
 * 一則聊天的意思。'lobby'（開局前、兩局之間）：叫它走的字、或「不要＋AI／機器人」、或單獨一句「不要」都算；
 * 'game'（對局中）：一定要提到 AI／機器人／騎士（或「AI 離開」這類），免得把遊戲討論當成趕人。留下優先。
 */
export function objectionIntent(msg: string, phase: 'lobby' | 'game' = 'lobby'): 'leave' | 'stay' | null {
  const m = (msg ?? '').normalize('NFKC').trim();
  if (!m) return null;
  if (STAY_RE.test(m)) return 'stay';
  if (phase === 'game') return GAME_OBJECTION_RE.test(m) ? 'leave' : null;
  if (LEAVE_RE.test(m) || BARE_NEG_RE.test(m) || (BOT_REF_RE.test(m) && NEG_RE.test(m))) return 'leave';
  return null;
}

/** 幾則新訊息裡有沒有人反對（只要一個人反對就算，別人說留下也一樣）。 */
export function anyObjection(msgs: readonly string[], phase: 'lobby' | 'game' = 'lobby'): boolean {
  return msgs.some((m) => objectionIntent(m, phase) === 'leave');
}

// ── 主動加入（每晚補位 open 規則） ───────────────────────────────────────────────────────

/** 每晚自動補位的規則：last-seat（原本：9 個真人缺 1 人）／open（站長 12/02：有空位、真人在等就加 1 隻）。 */
export type AutoJoinRule = 'last-seat' | 'open';

export function parseAutoJoinRule(raw: string | null | undefined): AutoJoinRule {
  return (raw ?? '').trim().toLowerCase() === 'open' ? 'open' : 'last-seat';
}

/** open 規則最少要幾個真人在等（預設 5；最少 4、最多 9）。 */
export function parseMinHumans(raw: string | null | undefined): number {
  const n = Math.floor(Number((raw ?? '').trim() || '5'));
  return Number.isFinite(n) ? Math.min(9, Math.max(4, n)) : 5;
}

/** 大廳上看得到的條件（open）：野團（沒密碼）、等待中、minHumans–9 人、標題沒說不要機器人。 */
export function openLobbyCandidate(r: LobbyRoom, minHumans: number): boolean {
  const n = r.length ?? 0;
  return Boolean(r.is_publish_room) && !r.gaming && n >= minHumans && n <= 9 && !NO_BOT_RE.test(r.description_title ?? '');
}

/** 觀眾席看到的座位（open）：全是真人（沒有練習台機器人、沒有任何 AI騎士）、minHumans–9 人、還沒開局。 */
export function openSeatsCandidate(users: readonly Pick<SUser, 'is_robot' | 'name'>[], gaming: boolean, minHumans: number): boolean {
  return !gaming && users.length >= minHumans && users.length <= 9 && users.every((u) => !u.is_robot) && !hasPediaBot(users);
}

// ── 每局紀錄 ────────────────────────────────────────────────────────────────────────────

/** 台灣日期 YYYY-MM-DD。 */
export function taipeiDate(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}

export type SeatFillerMode = 'live' | 'room';

/** 一局（AI騎士 有打到結束的）。不含暱稱、聊天。 */
export interface SeatFillerGameRow {
  kind: 'game';
  room: string;
  date: string;
  at: string;
  mode: SeatFillerMode;
  /** 自己加入的（每晚補位），不是玩家叫的。 */
  auto: boolean;
  knightId: string;
  role: string;
  team: 'good' | 'evil' | null;
  winner: 'good' | 'evil' | null;
  result: 'win' | 'loss' | 'unknown';
  /** 桌上真人幾個（不含練習台機器人、AI騎士）。 */
  humans: number;
  /** 同桌 AI騎士 幾個（含自己）。 */
  knights: number;
}

/** 反對或拒絕（不含暱稱、聊天內容；reason 是固定的字）。 */
export interface SeatFillerEventRow {
  kind: 'objection' | 'refusal';
  room: string;
  date: string;
  at: string;
  mode: SeatFillerMode;
  auto: boolean;
  /** objection：開局前／兩局之間（lobby）或對局中（game）。 */
  phase?: 'lobby' | 'game';
  /** refusal：bounced（被導回大廳：房間關了或被請出）、removed（座位不見）、join_denied（有空位卻加入不了）、emptied（真人都走了）。 */
  reason?: 'bounced' | 'removed' | 'join_denied' | 'emptied';
  /** 這間房的雜湊（房號、指定時的房間描述；src/services/seatFillerRefusals.ts refusalRoomHash）：24 小時不再去用，不存原文。 */
  roomHashes: string[];
}

export type SeatFillerRow = SeatFillerGameRow | SeatFillerEventRow;

export function gameResult(team: 'good' | 'evil' | null, winner: 'good' | 'evil' | null): 'win' | 'loss' | 'unknown' {
  if (!team || !winner) return 'unknown';
  return team === winner ? 'win' : 'loss';
}

/** 一局的紀錄（winner：'good'|'evil'|'?'）。 */
export function gameRow(a: {
  room: string; at: number; mode: SeatFillerMode; auto: boolean; knightId: string; role: string;
  team: 'good' | 'evil' | null; winner: string; humans: number; knights: number;
}): SeatFillerGameRow {
  const winner = a.winner === 'good' || a.winner === 'evil' ? a.winner : null;
  return {
    kind: 'game', room: a.room, date: taipeiDate(a.at), at: new Date(a.at).toISOString(), mode: a.mode, auto: a.auto,
    knightId: a.knightId, role: a.role, team: a.team, winner, result: gameResult(a.team, winner), humans: a.humans, knights: a.knights,
  };
}

export function eventRow(a: {
  kind: 'objection' | 'refusal'; room: string; at: number; mode: SeatFillerMode; auto: boolean;
  phase?: SeatFillerEventRow['phase']; reason?: SeatFillerEventRow['reason']; aliases?: readonly string[];
}): SeatFillerEventRow {
  const roomHashes = [...new Set([a.room, ...(a.aliases ?? [])].filter((x) => x.trim()).map(refusalRoomHash))];
  return {
    kind: a.kind, room: a.room, date: taipeiDate(a.at), at: new Date(a.at).toISOString(), mode: a.mode, auto: a.auto,
    ...(a.phase ? { phase: a.phase } : {}), ...(a.reason ? { reason: a.reason } : {}), roomHashes,
  };
}

/** 紀錄裡的反對／拒絕 → 存成「24 小時不再去」的快取名字（沒有 → null）。時間取最後一次反對／拒絕（讀不到就用 `fallbackAt`）。 */
export function refusalKeyOfRows(rows: readonly SeatFillerRow[], fallbackAt: number): string | null {
  const events = rows.filter((r): r is SeatFillerEventRow => r.kind !== 'game');
  const times = events.map((r) => Date.parse(r.at)).filter((t) => Number.isFinite(t));
  return refusalCacheKeyFromHashes(events.flatMap((r) => r.roomHashes ?? []), times.length ? Math.max(...times) : fallbackAt);
}

/** games.jsonl 的內容 → 紀錄（壞掉的行略過）。 */
export function parseSeatFillerRows(text: string): SeatFillerRow[] {
  const out: SeatFillerRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as SeatFillerRow;
      if (r && (r.kind === 'game' || r.kind === 'objection' || r.kind === 'refusal')) out.push(r);
    } catch { /* 壞掉的行 */ }
  }
  return out;
}

/** 彙總：每位騎士對真人的勝負，加上反對與拒絕次數（auto＝自己加入的、called＝玩家叫的）。 */
export interface SeatFillerSummary {
  games: number;
  byKnight: Record<string, { games: number; win: number; loss: number; unknown: number; good: number; evil: number }>;
  objections: { auto: number; called: number };
  refusals: { auto: number; called: number };
  /** 有坐進去的房間次數裡被反對或拒絕的（粗估：房間數）。 */
  declinedRooms: number;
}

export function summarizeSeatFillerRows(rows: readonly SeatFillerRow[]): SeatFillerSummary {
  const out: SeatFillerSummary = { games: 0, byKnight: {}, objections: { auto: 0, called: 0 }, refusals: { auto: 0, called: 0 }, declinedRooms: 0 };
  const declined = new Set<string>();
  for (const r of rows) {
    if (r.kind === 'game') {
      // 只算有真人的桌（全是機器人的私房測試不算對真人）
      if (r.humans <= 0) continue;
      out.games += 1;
      const k = (out.byKnight[r.knightId] ??= { games: 0, win: 0, loss: 0, unknown: 0, good: 0, evil: 0 });
      k.games += 1;
      k[r.result] += 1;
      if (r.team) k[r.team] += 1;
    } else {
      const bucket = r.kind === 'objection' ? out.objections : out.refusals;
      bucket[r.auto ? 'auto' : 'called'] += 1;
      declined.add(`${r.date}|${r.room}`);
    }
  }
  out.declinedRooms = declined.size;
  return out;
}
