/**
 * 「我的練習局」（站長 2026-11-30 玩家回饋：「單機練習局的派票紀錄網站上好像沒有」「單機練習局如果當下完場沒回饋 記錄就會被洗掉」
 * 「找不到記錄 也沒有可以給網站回饋的地方」）——每一局打完的練習局都存下來，之後在網站上看得到、也還能回饋。
 *
 * 存在哪裡：正式機今天唯一有、不用新設定的地方是私人的 Google 試算表（GOOGLE_SERVICE_ACCOUNT_JSON；練習回報、伺服器暫存都寫這份）。
 * 同一份試算表多一個分頁「練習局紀錄」，一局一列：
 *
 *   A 局號  B 玩家（雜湊）  C 結束時間(+08)  D 結束(ms)  E 讀取碼（雜湊）  F 摘要（加密）  G 幾段  H… 內容（加密）
 *
 * - 玩家欄不是帳號 id，是 HMAC(金鑰, 帳號 id)；讀取碼只存雜湊（連結裡的碼本身只在玩家手上）。
 * - 摘要（列表用：結果、自己的座位角色、哪幾位 AI騎士）和內容（整局：座位與角色、每一次派隊投票、任務、湖中、機器人每一步的理由、
 *   回報過哪幾步）都先 gzip 再用 AES-256-GCM 加密（金鑰從伺服器本來就有的 JWT_SECRET 導出，跟「伺服器暫存」不同的用途字串），
 *   看得到試算表的人也看不到內容。JWT_SECRET 換了就解不開（當成沒有這局）。
 * - 保留：每位玩家最近 50 局、最多 30 天；超過的列在下一次寫入時刪掉（整列刪，不留空列）。
 * - 「我的 AI 打 10 局」（`source: 'myKnightSelf'`，局號 `MYKNIGHT-…`；services/myKnightSelfGames.ts）存在同一個分頁、同一個玩家欄，
 *   但跟玩家本人的局分開算：不佔 50 局額度、另外保留最近 `MY_KNIGHT_SELF_KEEP` 局；`list()` 不列它們（訓練、我的練習局都讀 `list()`），
 *   要用 `listMyKnightSelf()` 才讀得到。這些局不是真人資料，不進任何統計、訓練、擬合、模仿層、精準度。
 * - 公開 repo 不放任何一局的內容；log 只印步驟和 HTTP 狀態。
 *
 * 環境變數（都不用設）：
 *   PRACTICE_HISTORY_SHEET_ID  要寫哪一份試算表；預設 PRACTICE_REPORT_SHEET_ID（沒設就是練習回報那份）；off＝不存
 */
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'crypto';
import type { LadyOfTheLakeRecord, QuestRecord, Role, Room, VoteRecord } from '@avalon/shared';
import { a1Range, contiguousRuns, createSheetsClient, type CellValue, type RowRun, type SheetTab } from '../bots/digest/sheets';
import { openJson, sealJson } from '../services/liveStateStore';
import { DEFAULT_PRACTICE_REPORT_SHEET_ID, formatTaipeiTime } from './PracticeReportWriter';
import type { PracticeExploitState, PracticeSession } from './PracticeSessions';
import type { PracticeDecisionKind, PracticeSeatInfo, PracticeTraceEntry } from './types';
import type { DuoGameSummary } from './duo';
import { myKnightFocus, type MyKnightFocus, type MyKnightScenarioResult } from './myKnightFocus';

export const PRACTICE_HISTORY_TAB = '練習局紀錄';
export const PRACTICE_HISTORY_HEADER = [
  '局號', '玩家（雜湊）', '結束時間(+08)', '結束(ms)', '讀取碼（雜湊）', '摘要（加密）', '幾段', '內容（加密過，看不懂是正常的）',
];
/** 保留：每位玩家最近幾局。 */
export const PRACTICE_HISTORY_MAX_PER_PLAYER = 50;
/** 保留：最多幾天。 */
export const PRACTICE_HISTORY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const META_COLUMNS = 7;
const MAX_CHUNKS = 8;
const COLUMNS = META_COLUMNS + MAX_CHUNKS;
const CHUNK_CHARS = 45_000;

function columnLetter(n: number): string {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}
const LAST_COLUMN = columnLetter(COLUMNS);

/**
 * 沒打完的練習局為什麼結束（站長 2026-12-08 裁定：沒打完的練習局也存）：
 *   idle 閒置過期；left 玩家按了離開；replaced 玩家開了新的一局、舊的被換掉；abandoned 雙人瓦「結束這一局」；closed 其他清掉的路徑。
 */
export type PracticeUnfinishedReason = 'idle' | 'left' | 'replaced' | 'abandoned' | 'closed';

/** 「我的 AI 打 10 局」的局：紀錄與列表上的 `source`。 */
export const MY_KNIGHT_SELF_SOURCE = 'myKnightSelf' as const;
/** 「我的 AI 打 10 局」的局號開頭（不是 `PRACTICE-`：練習頁的讀取、回報路徑一律不認這些局）。 */
export const MY_KNIGHT_SELF_PREFIX = 'MYKNIGHT-';
/**
 * 每位玩家保留最近幾局「我的 AI 打的局」：20 局 = 最新一批 10 局＋上一批 10 局
 * （下一批要等最新一批每一局都按過「這局看完了」才能開始，所以上一批一定已經看完；留著給玩家回頭看）。
 */
export const MY_KNIGHT_SELF_KEEP = 20;

/**
 * 玩家對騎士一步的回饋（站長 12/9：每一步預設就是「確認沒問題（像我）」；12/13：沒特別回饋的就視為動作相同）。
 * - `unlike`：按「改」寫下「我不會這樣（我會怎麼做）」。
 * - `like`：像我。撤回改動時存（explicit）；按「這局看完了」時，那條世界線上沒改的步都補一筆 `implicit: true`。
 * 兩種「像我」用法完全一樣（都只是不算改過的步）；`implicit` 只記來源。舊紀錄只有 `unlike`，沒有這筆的步一樣當「像我」。
 */
export type SelfReviewMark =
  | { verdict: 'unlike'; /** 我會怎麼做（必填）。 */ note: string; at: number }
  | { verdict: 'like'; at: number; implicit?: true };

/** 這筆是「我不會這樣」（改過的步）。 */
export function isUnlikeMark(m: SelfReviewMark | undefined): m is Extract<SelfReviewMark, { verdict: 'unlike' }> {
  return m?.verdict === 'unlike';
}

/**
 * 完整動作紀錄的一筆：一局裡第 `d` 個決定（從 1 起，所有座位依序）是 `seat` 這一家做的什麼。
 * `e` = 玩家騎士的這一步在 `entries` 裡的 id（百科AI 的步驟沒有）。任務牌也記（派票紀錄只有失敗張數）。
 */
export interface MyKnightActionLogItem {
  d: number;
  seat: number;
  kind: PracticeDecisionKind;
  /** 派隊：照隊長選的順序（不排序；重播要一模一樣）。 */
  team?: number[];
  vote?: boolean;
  card?: 'success' | 'fail';
  target?: number;
  claim?: 'good' | 'evil' | null;
  e?: number;
}

/** 一條世界線（根局或分支）打出來的東西。 */
export interface MyKnightLine {
  winner: 'good' | 'evil' | null;
  endReason?: string;
  voteHistory: VoteRecord[];
  questHistory: QuestRecord[];
  ladyOfTheLakeHistory: LadyOfTheLakeRecord[];
  assassinTargetSeat?: number;
  /** 玩家騎士那一席的每一步與理由。 */
  entries: PracticeTraceEntry[];
  actionLog: MyKnightActionLogItem[];
}

/**
 * 樹狀 if 世界線的一個分支（`services/myKnightSelfGames.ts` `runBranch`）：
 * 從 `parent`（0 = 根局）那條線上玩家騎士的一步（`fromEntryId`／第 `fromDecision` 個決定）改成玩家給的動作，接著打完。
 * 分支要打完（`line.winner` 有值）、玩家按過「看完了」（`viewedAt`）才算看完；還沒打完的分支也擋門檻。
 * 分歧點之後的騎士步驟可以再改（`reviews` 的鍵是 `e{entry id}`，只算 `d` > `fromDecision` 的步）。
 */
export interface MyKnightBranch {
  id: number;
  parent: number;
  depth: number;
  fromEntryId: number;
  fromDecision: number;
  playerAction: Omit<MyKnightActionLogItem, 'd' | 'seat' | 'e'>;
  note?: string;
  createdAt: number;
  line: MyKnightLine;
  reviews: Record<string, SelfReviewMark>;
  /** 玩家按「看完了」的時間。 */
  viewedAt?: number;
}

/** 「我的 AI 打 10 局」一局的附加資料。 */
export interface MyKnightSelfInfo {
  /** 同一批 10 局共用（`b` ＋ 開始的時間）。 */
  batchId: string;
  batchStartedAt: number;
  /** 這一批的第幾局（1 起）。 */
  index: number;
  batchSize: number;
  /** 這一局的種子（同一個種子、同樣的騎士開關 → 同一局）。 */
  seed: string;
  knightId: string;
  knightName: string;
  knightSeat: number;
  /**
   * 這一局的 spot 與騎士角色、打了幾局才自然打出來、有沒有用到備案（practice/myKnightFocus.ts；舊的局沒有 = 座位、角色隨機）。
   * 這時 `seed`、`knightSeat` 是找到的那一局的，分支照它重播。
   */
  scenario?: MyKnightScenarioResult;
  /** 根局裡改過的步：`e{entryId}`（沒有 = 預設「像我」）。 */
  reviews: Record<string, SelfReviewMark>;
  /** 玩家按「這局看完了」的時間（門檻：最新一批每一局都要有）。 */
  viewedAt?: number;
  /** 根局的完整動作紀錄（所有座位）。 */
  actionLog: MyKnightActionLogItem[];
  /** 樹狀 if 世界線的分支（最多 `MY_KNIGHT_MAX_BRANCHES` 個、`MY_KNIGHT_MAX_DEPTH` 層）。 */
  branches: MyKnightBranch[];
}

/** 列表上一局的樣子（不含任何決策內容）。 */
export interface PracticeGameSummary {
  gameId: string;
  endedAt: number;
  winner: 'good' | 'evil' | null;
  endReason?: string;
  humanSeat: number;
  humanRole: Role | null;
  humanTeam: 'good' | 'evil' | null;
  /** 這局有哪幾位 AI騎士（不帶座位序號的名字）。 */
  knights: string[];
  decisionCount: number;
  flaggedCount: number;
  /** 雙人瓦的局（列表上標出來）。 */
  duo?: boolean;
  /** 沒打完的局（列表上標「未完成」）。舊紀錄沒有這欄 = 已完成。 */
  unfinished?: true;
  unfinishedReason?: PracticeUnfinishedReason;
  /** 「我的 AI 打 10 局」的局（`list()` 不會列出）。 */
  source?: typeof MY_KNIGHT_SELF_SOURCE;
  myKnight?: {
    batchId: string;
    batchStartedAt: number;
    index: number;
    batchSize: number;
    knightName: string;
    /** 要按「看完了」的世界線數（根局＋分支）、還沒按的（含還沒打完的分支）、改過的步數。 */
    lines: number;
    unviewed: number;
    changed: number;
    /** 這局的 spot 與「先看這裡」的列（practice/myKnightFocus.ts；舊的局沒有）。 */
    focus?: MyKnightFocus;
  };
  /** 本人練習局對照（`ownCompare`）的摘要：對照過幾步、幾步不一樣、標了幾步。 */
  ownCompare?: { knightName: string; at: number; total: number; different: number; marked: number };
}

/** 一個座位的 id 在紀錄裡寫成 `s1`…`s10`（不存帳號 id）。 */
export function seatKey(seat: number): string {
  return `s${seat}`;
}

/** 一整局（加密後存在「內容」欄）。 */
export interface PracticeGameRecord {
  v: 1;
  gameId: string;
  startedAt: number;
  endedAt: number;
  winner: 'good' | 'evil' | null;
  endReason?: string;
  humanSeat: number;
  /** 座位、角色、AI騎士（playerId 是 `s{座位}`；真人座位的名字不存）。 */
  seats: PracticeSeatInfo[];
  /** 派票紀錄（id 都是 `s{座位}`）。 */
  voteHistory: VoteRecord[];
  questHistory: QuestRecord[];
  ladyOfTheLakeHistory: LadyOfTheLakeRecord[];
  assassinTargetSeat?: number;
  entries: PracticeTraceEntry[];
  flaggedEntryIds: number[];
  /** 局後回饋的狀態（同 PracticeSession.exploit；`pending` 一律 null）。 */
  exploit: PracticeExploitState | null;
  decisionsWritten: boolean;
  /** 雙人瓦：這一局兩邊各自的結果（這份紀錄主人的角度；practice/duo.ts）。 */
  duo?: DuoGameSummary;
  /**
   * 沒有這欄（舊紀錄）= 已完成。`unfinished` = 房間在打完前就結束（閒置過期、離開、被換掉…），內容是到那一刻為止；
   * `endedAt` 是結束的時間、`winner` 一定是 null。未完成的局不進任何統計、訓練、評分（用 `isUnfinishedRecord` 排除）。
   */
  status?: 'finished' | 'unfinished';
  unfinishedReason?: PracticeUnfinishedReason;
  /**
   * `myKnightSelf` = 「我的 AI 打 10 局」：10 席都是機器人（玩家騎士 1 席＋百科AI 9 席），`humanSeat` 是玩家騎士的座位、
   * `entries` 只有玩家騎士那一席。不是真人資料：不進任何統計、訓練、擬合（`replayGameFromPracticeRecord` 也會因為 humanSeat 是機器人而拒絕）。
   */
  source?: typeof MY_KNIGHT_SELF_SOURCE;
  myKnight?: MyKnightSelfInfo;
  /** 本人練習局對照：玩家自己的 AI騎士 在這局玩家每個決策點會怎麼做（只當驗證，不進訓練；訓練只讀牌譜）。 */
  ownCompare?: OwnCompareInfo;
}

/** 本人練習局對照的一個決策點：真人的動作、玩家 AI騎士 的動作與理由。 */
export interface OwnCompareItem {
  id: number;
  kind: PracticeDecisionKind;
  round: number;
  /** 第幾次派隊（任務牌、刺殺 = 0）。 */
  attempt: number;
  human: string;
  ai: string;
  same: boolean;
  reason: string;
  rule?: string;
  knowledge?: string;
  suspectsLabel?: string;
  suspects?: PracticeTraceEntry['suspects'];
}

/** 玩家對一個不一樣的決策點的判斷：AI 說得對／我是對的（附原因）。 */
export interface OwnCompareMark {
  verdict: 'ai_right' | 'me_right';
  note?: string;
  at: number;
}

export interface OwnCompareInfo {
  knightId: string;
  knightName: string;
  at: number;
  items: OwnCompareItem[];
  /** 鍵 = item id。 */
  marks: Record<string, OwnCompareMark>;
}

/** 這一局是「我的 AI 打 10 局」嗎。 */
export function isMyKnightSelfRecord(rec: Pick<PracticeGameRecord, 'source'> | Pick<PracticeGameSummary, 'source'> | null | undefined): boolean {
  return rec?.source === MY_KNIGHT_SELF_SOURCE;
}

/**
 * 這一局玩家可以改的步：根局玩家騎士的每一步（`e{id}`），加上每個分支分歧點之後玩家騎士的每一步（`b{分支}e{id}`）。
 */
export function myKnightReviewKeys(rec: Pick<PracticeGameRecord, 'entries' | 'myKnight'>): string[] {
  const seat = rec.myKnight?.knightSeat;
  const keys = rec.entries.filter((e) => e.botSeat === seat).map((e) => `e${e.id}`);
  for (const br of rec.myKnight?.branches ?? []) {
    const after = new Set(br.line.actionLog.filter((a) => a.e !== undefined && a.d > br.fromDecision).map((a) => a.e as number));
    for (const e of br.line.entries) if (e.botSeat === seat && after.has(e.id)) keys.push(`b${br.id}e${e.id}`);
  }
  return keys;
}

/** 一條世界線（0 = 根局）上玩家可以回饋的步，寫成那條線 `reviews` 裡的鍵（`e{id}`）。 */
export function myKnightLineReviewKeys(rec: Pick<PracticeGameRecord, 'entries' | 'myKnight'>, branch: number): string[] {
  const prefix = branch > 0 ? `b${branch}e` : 'e';
  return myKnightReviewKeys(rec).filter((k) => k.startsWith(prefix) && /^\d+$/.test(k.slice(prefix.length))).map((k) => k.slice(prefix.length - 1));
}

/** 一步改過的紀錄存在哪裡（根局或某個分支）。 */
export function myKnightReviewOf(info: Pick<MyKnightSelfInfo, 'reviews' | 'branches'>, key: string): SelfReviewMark | undefined {
  const m = /^b(\d+)(e\d+)$/.exec(key);
  if (!m) return info.reviews[key];
  return (info.branches ?? []).find((b) => b.id === Number(m[1]))?.reviews[m[2]];
}

/** 改過的步數（根局＋分支）。 */
export function myKnightChangedCount(rec: Pick<PracticeGameRecord, 'entries' | 'myKnight'>): number {
  const info = rec.myKnight;
  if (!info) return 0;
  return myKnightReviewKeys(rec).filter((k) => isUnlikeMark(myKnightReviewOf(info, k))).length;
}

/** 這一局要按「看完了」的世界線：`root`（根局）與每個分支 `b{id}`。 */
export function myKnightLineKeys(rec: Pick<PracticeGameRecord, 'myKnight'>): string[] {
  return rec.myKnight ? ['root', ...(rec.myKnight.branches ?? []).map((b) => `b${b.id}`)] : [];
}

/** 還沒看完的世界線：沒按「看完了」，或分支還沒打完。 */
export function myKnightUnviewedLines(rec: Pick<PracticeGameRecord, 'myKnight'>): string[] {
  const info = rec.myKnight;
  if (!info) return [];
  const out = info.viewedAt ? [] : ['root'];
  for (const b of info.branches ?? []) if (!b.viewedAt || !b.line.winner) out.push(`b${b.id}`);
  return out;
}

/** 樹狀 if 世界線：一局最多幾個分支、最多幾層（從根局分出去是第 1 層，從分支再分出去是第 2 層）。 */
export const MY_KNIGHT_MAX_BRANCHES = 3;
export const MY_KNIGHT_MAX_DEPTH = 2;

/** 一局（或一個分支打出來的那一局）的世界線資料。 */
export function myKnightLineOf(rec: PracticeGameRecord): MyKnightLine {
  return {
    winner: rec.winner,
    ...(rec.endReason ? { endReason: rec.endReason } : {}),
    voteHistory: rec.voteHistory,
    questHistory: rec.questHistory,
    ladyOfTheLakeHistory: rec.ladyOfTheLakeHistory,
    ...(rec.assassinTargetSeat ? { assassinTargetSeat: rec.assassinTargetSeat } : {}),
    entries: rec.entries,
    actionLog: rec.myKnight?.actionLog ?? [],
  };
}

/** `branch` 那條世界線（0 = 根局）；沒有這個分支 → null。 */
export function myKnightLineById(rec: PracticeGameRecord, branch: number): { line: MyKnightLine; depth: number; fromDecision: number } | null {
  if (branch === 0) return { line: myKnightLineOf(rec), depth: 0, fromDecision: 0 };
  const br = rec.myKnight?.branches?.find((b) => b.id === branch);
  return br ? { line: br.line, depth: br.depth, fromDecision: br.fromDecision } : null;
}

/** 這一局沒打完嗎（舊紀錄沒有 status → 已完成）。 */
export function isUnfinishedRecord(rec: Pick<PracticeGameRecord, 'status'>): boolean {
  return rec.status === 'unfinished';
}

export function summarizeRecord(rec: PracticeGameRecord): PracticeGameSummary {
  const me = rec.seats.find((s) => s.seat === rec.humanSeat);
  const knights = [...new Set(rec.seats.filter((s) => s.isBot && s.knightName).map((s) => s.knightName as string))];
  return {
    gameId: rec.gameId,
    endedAt: rec.endedAt,
    winner: rec.winner,
    ...(rec.endReason ? { endReason: rec.endReason } : {}),
    humanSeat: rec.humanSeat,
    humanRole: me?.role ?? null,
    humanTeam: me?.team ?? null,
    knights,
    decisionCount: rec.entries.length,
    flaggedCount: rec.flaggedEntryIds.length,
    ...(rec.duo ? { duo: true } : {}),
    ...(isUnfinishedRecord(rec) ? { unfinished: true as const, ...(rec.unfinishedReason ? { unfinishedReason: rec.unfinishedReason } : {}) } : {}),
    ...(isMyKnightSelfRecord(rec) && rec.myKnight ? {
      source: MY_KNIGHT_SELF_SOURCE,
      myKnight: {
        batchId: rec.myKnight.batchId,
        batchStartedAt: rec.myKnight.batchStartedAt,
        index: rec.myKnight.index,
        batchSize: rec.myKnight.batchSize,
        knightName: rec.myKnight.knightName,
        lines: myKnightLineKeys(rec).length,
        unviewed: myKnightUnviewedLines(rec).length,
        changed: myKnightChangedCount(rec),
        ...((): { focus?: MyKnightFocus } => {
          const focus = myKnightFocus(rec, rec.myKnight.scenario);
          return focus ? { focus } : {};
        })(),
      },
    } : {}),
    ...(rec.ownCompare ? {
      ownCompare: {
        knightName: rec.ownCompare.knightName,
        at: rec.ownCompare.at,
        total: rec.ownCompare.items.length,
        different: rec.ownCompare.items.filter((i) => !i.same).length,
        marked: Object.keys(rec.ownCompare.marks).length,
      },
    } : {}),
  };
}

/** 試算表裡用得到的幾個動作（GoogleSheetsClient，或測試用的假的）。 */
export interface PracticeHistorySheets {
  listTabs(): Promise<SheetTab[]>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
  deleteRows(sheetId: number, runs: RowRun[]): Promise<void>;
}

interface IndexRow {
  /** 1-based 試算表列號。 */
  row: number;
  gameId: string;
  ownerKey: string;
  endedAt: number;
  tokenHash: string;
  summary: PracticeGameSummary | null;
}

export interface StoredPracticeGame {
  record: PracticeGameRecord;
  ownerKey: string;
  tokenHash: string;
}

export function derivePracticeHistoryKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.from('avalonpediatw-practice-history'), Buffer.from('v1'), 32));
}

/** 給玩家的讀取碼（連結裡帶著；伺服器只存雜湊）。 */
export function newPracticeHistoryToken(): string {
  return randomBytes(18).toString('base64url');
}

export function hashPracticeHistoryToken(token: string): string {
  return createHash('sha256').update(`practice-history:${token}`, 'utf8').digest('hex').slice(0, 40);
}

function sameHash(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export interface PracticeHistoryStoreOptions {
  now?: () => number;
  tab?: string;
  maxPerPlayer?: number;
  /** 「我的 AI 打的局」每位玩家保留幾局（預設 `MY_KNIGHT_SELF_KEEP`）。 */
  maxSelfPerPlayer?: number;
  days?: number;
  /** 最近讀寫過的幾局留在記憶體（省得每次都讀試算表）。 */
  cacheSize?: number;
}

export class PracticeHistoryStore {
  private readonly now: () => number;
  private readonly tab: string;
  private readonly maxPerPlayer: number;
  private readonly maxSelfPerPlayer: number;
  private readonly ttlMs: number;
  private readonly cacheSize: number;
  private sheetId: number | null = null;
  private tabReady: Promise<void> | null = null;
  private index: IndexRow[] | null = null;
  private readonly cache = new Map<string, StoredPracticeGame>();
  /** 一次只做一個讀寫。 */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly sheets: PracticeHistorySheets, private readonly key: Buffer, opts: PracticeHistoryStoreOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.tab = opts.tab ?? PRACTICE_HISTORY_TAB;
    this.maxPerPlayer = opts.maxPerPlayer ?? PRACTICE_HISTORY_MAX_PER_PLAYER;
    this.maxSelfPerPlayer = opts.maxSelfPerPlayer ?? MY_KNIGHT_SELF_KEEP;
    this.ttlMs = (opts.days ?? PRACTICE_HISTORY_DAYS) * DAY_MS;
    this.cacheSize = opts.cacheSize ?? 40;
  }

  /** 帳號 id → 玩家欄（HMAC；同一個 id 永遠一樣，看不出原本的 id）。 */
  ownerKeyOf(uid: string): string {
    return createHmac('sha256', this.key).update(`owner:${uid}`, 'utf8').digest('hex').slice(0, 32);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private ensureTab(): Promise<void> {
    this.tabReady ??= (async (): Promise<void> => {
      const tabs = await this.sheets.listTabs();
      const found = tabs.find((t) => t.title === this.tab);
      if (found) {
        this.sheetId = found.sheetId;
        return;
      }
      this.sheetId = await this.sheets.addTab(this.tab, { frozenRows: 1, columns: COLUMNS + 1 });
      await this.sheets.updateValues(a1Range(this.tab, `A1:${columnLetter(PRACTICE_HISTORY_HEADER.length)}1`), [PRACTICE_HISTORY_HEADER]);
    })().catch((err: unknown) => {
      this.tabReady = null;
      throw err;
    });
    return this.tabReady;
  }

  private alive(r: Pick<IndexRow, 'endedAt'>): boolean {
    return this.now() - r.endedAt <= this.ttlMs;
  }

  private async loadIndex(): Promise<IndexRow[]> {
    if (this.index) return this.index;
    await this.ensureTab();
    const values = await this.sheets.readValues(a1Range(this.tab, `A2:${columnLetter(META_COLUMNS)}`));
    const rows: IndexRow[] = [];
    values.forEach((cells, i) => {
      if (!Array.isArray(cells)) return;
      const gameId = typeof cells[0] === 'string' ? cells[0] : '';
      const ownerKey = typeof cells[1] === 'string' ? cells[1] : '';
      const endedAt = Number(cells[3]);
      const tokenHash = typeof cells[4] === 'string' ? cells[4] : '';
      if (!gameId || !ownerKey || !Number.isFinite(endedAt)) return;
      let summary: PracticeGameSummary | null = null;
      if (typeof cells[5] === 'string' && cells[5]) {
        try { summary = openJson(cells[5], this.key) as PracticeGameSummary; } catch { summary = null; }
      }
      rows.push({ row: i + 2, gameId, ownerKey, endedAt, tokenHash, summary });
    });
    this.index = rows;
    return rows;
  }

  private remember(gameId: string, stored: StoredPracticeGame): void {
    this.cache.delete(gameId);
    this.cache.set(gameId, stored);
    while (this.cache.size > this.cacheSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private rowCells(stored: StoredPracticeGame): CellValue[] | null {
    const text = sealJson(stored.record, this.key);
    const chunks: string[] = [];
    for (let i = 0; i < text.length; i += CHUNK_CHARS) chunks.push(text.slice(i, i + CHUNK_CHARS));
    if (chunks.length > MAX_CHUNKS) return null;
    const row: CellValue[] = new Array<CellValue>(COLUMNS).fill('');
    row[0] = stored.record.gameId;
    row[1] = stored.ownerKey;
    row[2] = formatTaipeiTime(stored.record.endedAt);
    row[3] = stored.record.endedAt;
    row[4] = stored.tokenHash;
    row[5] = sealJson(summarizeRecord(stored.record), this.key);
    row[6] = chunks.length;
    chunks.forEach((c, i) => { row[META_COLUMNS + i] = c; });
    return row;
  }

  /** 新增或整列換掉一局；之後刪掉超過保留的列。網路、權限 → 丟出原本的錯；太大 → false。 */
  save(stored: StoredPracticeGame): Promise<boolean> {
    return this.serial(async () => {
      const cells = this.rowCells(stored);
      if (!cells) return false;
      const index = await this.loadIndex();
      const existing = index.find((r) => r.gameId === stored.record.gameId);
      // 同一局只留一筆：已經是完成版，就不讓晚到的「未完成」蓋回去（反過來——完成蓋掉未完成——照常）。
      if (existing && isUnfinishedRecord(stored.record) && existing.summary && !existing.summary.unfinished) return true;
      if (existing) {
        await this.sheets.updateValues(a1Range(this.tab, `A${existing.row}:${LAST_COLUMN}${existing.row}`), [cells]);
        existing.ownerKey = stored.ownerKey;
        existing.endedAt = stored.record.endedAt;
        existing.tokenHash = stored.tokenHash;
        existing.summary = summarizeRecord(stored.record);
      } else {
        await this.sheets.appendValues(a1Range(this.tab, `A1:${LAST_COLUMN}1`), [cells]);
        // 新的一列接在最後面（每一列 A 欄都有字，表格是連續的）。
        const last = index.reduce((m, r) => Math.max(m, r.row), 1);
        index.push({
          row: last + 1,
          gameId: stored.record.gameId,
          ownerKey: stored.ownerKey,
          endedAt: stored.record.endedAt,
          tokenHash: stored.tokenHash,
          summary: summarizeRecord(stored.record),
        });
      }
      this.remember(stored.record.gameId, stored);
      await this.prune();
      return true;
    });
  }

  /**
   * 刪掉超過 30 天、或同一位玩家第 51 局以後的列。「我的 AI 打的局」分開算：同一位玩家第 `maxSelfPerPlayer`＋1 局以後的刪掉，
   * 不佔玩家本人 50 局的額度。
   */
  private async prune(): Promise<void> {
    const index = this.index;
    if (!index || this.sheetId === null) return;
    const drop = new Set<number>();
    const byOwner = new Map<string, { rows: IndexRow[]; limit: number }>();
    for (const r of index) {
      if (!this.alive(r)) { drop.add(r.row); continue; }
      const self = isMyKnightSelfRecord(r.summary);
      const key = `${self ? 'self' : 'own'}|${r.ownerKey}`;
      const group = byOwner.get(key) ?? { rows: [], limit: self ? this.maxSelfPerPlayer : this.maxPerPlayer };
      group.rows.push(r);
      byOwner.set(key, group);
    }
    for (const { rows: list, limit } of byOwner.values()) {
      if (list.length <= limit) continue;
      list.sort((a, b) => b.endedAt - a.endedAt);
      for (const r of list.slice(limit)) drop.add(r.row);
    }
    if (drop.size === 0) return;
    // 試算表列號（1-based）→ 0-based 的列區段。
    const runs = contiguousRuns([...drop].map((row) => row - 1));
    for (const r of index) if (drop.has(r.row)) this.cache.delete(r.gameId);
    this.index = null; // 列號變了：下次重讀
    await this.sheets.deleteRows(this.sheetId, runs);
  }

  /** 讀一局（還在保留期內）；沒有、解不開 → null。網路、權限 → 丟出原本的錯。 */
  get(gameId: string): Promise<StoredPracticeGame | null> {
    return this.serial(() => this.getUnlocked(gameId));
  }

  private async getUnlocked(gameId: string): Promise<StoredPracticeGame | null> {
    const index = await this.loadIndex();
    const meta = index.find((r) => r.gameId === gameId);
    if (!meta || !this.alive(meta)) return null;
    const cached = this.cache.get(gameId);
    if (cached) return cached;
    const values = await this.sheets.readValues(a1Range(this.tab, `A${meta.row}:${LAST_COLUMN}${meta.row}`));
    const cells = values[0];
    if (!Array.isArray(cells) || cells[0] !== gameId) {
      this.index = null; // 列被別人動過：下次重讀
      return null;
    }
    const parts = Number(cells[6]);
    if (!Number.isInteger(parts) || parts < 1 || parts > MAX_CHUNKS) return null;
    const text = cells.slice(META_COLUMNS, META_COLUMNS + parts).map((c) => (typeof c === 'string' ? c : '')).join('');
    let record: PracticeGameRecord;
    try {
      record = openJson(text, this.key) as PracticeGameRecord;
    } catch {
      return null;
    }
    if (!record || record.gameId !== gameId || !Array.isArray(record.entries)) return null;
    const stored: StoredPracticeGame = { record, ownerKey: meta.ownerKey, tokenHash: meta.tokenHash };
    this.remember(gameId, stored);
    return stored;
  }

  /**
   * 讀一局、改、寫回（找不到、改完太大存不下 → false）。改的是一份複本，寫進試算表之後才換掉快取：
   * 存不下或寫入丟例外時，快取裡還是原本那一局（打開那一局、列表、門檻看到的一致）。
   */
  update(gameId: string, mutate: (rec: PracticeGameRecord) => void): Promise<boolean> {
    return this.serial(async () => {
      const stored = await this.getUnlocked(gameId);
      if (!stored) return false;
      const next: StoredPracticeGame = { ...stored, record: structuredClone(stored.record) };
      mutate(next.record);
      const cells = this.rowCells(next);
      if (!cells) return false;
      const meta = (await this.loadIndex()).find((r) => r.gameId === gameId);
      if (!meta) return false;
      await this.sheets.updateValues(a1Range(this.tab, `A${meta.row}:${LAST_COLUMN}${meta.row}`), [cells]);
      meta.summary = summarizeRecord(next.record);
      this.remember(gameId, next);
      return true;
    });
  }

  /**
   * 一位玩家的練習局（新的在前）＋玩家手上有讀取碼的那幾局（訪客換了瀏覽器身分、或分享的連結）。
   * `keys`：[{ gameId, key }]；碼不對的不列。「我的 AI 打的局」不列（用 `listMyKnightSelf`）：訓練、我的練習局都讀這裡。
   */
  list(ownerKey: string | null, keys: ReadonlyArray<{ gameId: string; key: string }> = []): Promise<PracticeGameSummary[]> {
    return this.serial(async () => {
      const index = await this.loadIndex();
      const wanted = new Map(keys.map((k) => [k.gameId, hashPracticeHistoryToken(k.key)]));
      return index
        .filter((r) => this.alive(r) && r.summary && !isMyKnightSelfRecord(r.summary)
          && ((ownerKey && r.ownerKey === ownerKey) || sameHash(wanted.get(r.gameId) ?? '', r.tokenHash)))
        .sort((a, b) => b.endedAt - a.endedAt)
        .slice(0, this.maxPerPlayer * 2)
        .map((r) => r.summary as PracticeGameSummary);
    });
  }

  /** 一位玩家的「我的 AI 打的局」（只看玩家欄；沒有讀取碼這條路；新的在前）。 */
  listMyKnightSelf(ownerKey: string): Promise<PracticeGameSummary[]> {
    return this.serial(async () => {
      const index = await this.loadIndex();
      return index
        .filter((r) => this.alive(r) && r.ownerKey === ownerKey && isMyKnightSelfRecord(r.summary))
        .sort((a, b) => b.endedAt - a.endedAt)
        .slice(0, this.maxSelfPerPlayer)
        .map((r) => r.summary as PracticeGameSummary);
    });
  }

  /** 這個人可以看／回饋這局嗎：同一個帳號，或帶著對的讀取碼。 */
  canAccess(stored: Pick<StoredPracticeGame, 'ownerKey' | 'tokenHash'>, uid: string | null | undefined, token: unknown): boolean {
    if (uid && stored.ownerKey === this.ownerKeyOf(uid)) return true;
    return typeof token === 'string' && token.length >= 16 && token.length <= 64 && sameHash(hashPracticeHistoryToken(token), stored.tokenHash);
  }
}

export type PracticeHistoryStatus = 'ok' | 'disabled' | 'no-credentials' | 'bad-credentials' | 'no-secret';

/** 照環境變數建；不能用時 store = null，status 說為什麼。 */
export function createPracticeHistoryStore(
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl?: typeof fetch,
): { store: PracticeHistoryStore | null; status: PracticeHistoryStatus } {
  const own = (env.PRACTICE_HISTORY_SHEET_ID ?? '').trim();
  if (own.toLowerCase() === 'off') return { store: null, status: 'disabled' };
  const practice = (env.PRACTICE_REPORT_SHEET_ID ?? '').trim();
  const sheetId = own || (practice && practice.toLowerCase() !== 'off' ? practice : DEFAULT_PRACTICE_REPORT_SHEET_ID);
  const secret = env.JWT_SECRET ?? '';
  if (!secret) return { store: null, status: 'no-secret' };
  const { client, reason } = createSheetsClient(sheetId, env.GOOGLE_SERVICE_ACCOUNT_JSON, fetchImpl);
  if (!client) return { store: null, status: reason === 'bad-credentials' ? 'bad-credentials' : 'no-credentials' };
  return { store: new PracticeHistoryStore(client, derivePracticeHistoryKey(secret)), status: 'ok' };
}

/** 存不了時給玩家看的一句話。 */
export function practiceHistoryUnavailableReason(status: PracticeHistoryStatus): string {
  return status === 'disabled' ? '這台伺服器沒有開「我的練習局」' : '這台伺服器目前存不了練習局紀錄';
}

/** 局結束時的房間 → 存下來的一整局（帳號 id 換成 `s{座位}`；真人座位不存名字）。 */
export function buildPracticeGameRecord(args: {
  room: Room;
  session: Pick<PracticeSession, 'roomId' | 'ownerId' | 'createdAt' | 'endedAt' | 'entries' | 'flaggedEntryIds' | 'exploit' | 'exploitDecisionsWritten'>;
  seats: readonly PracticeSeatInfo[];
  /** 房間在打完前就清掉：寫成「未完成」（結束時間 = 這一刻、沒有勝負）。 */
  unfinished?: { reason: PracticeUnfinishedReason; at?: number };
}): PracticeGameRecord {
  const { room, session } = args;
  const ids = Object.keys(room.players);
  const key = (id: string): string => {
    const i = ids.indexOf(id);
    return i >= 0 ? seatKey(i + 1) : '';
  };
  const keys = (list: readonly string[]): string[] => list.map(key).filter(Boolean);
  const votes = (v: Record<string, boolean>): Record<string, boolean> => {
    const out: Record<string, boolean> = {};
    for (const [id, yes] of Object.entries(v)) { const k = key(id); if (k) out[k] = yes; }
    return out;
  };
  const humanSeat = ids.indexOf(session.ownerId) + 1;
  const assassinTarget = room.assassinTargetId ? ids.indexOf(room.assassinTargetId) + 1 : 0;
  const exploit = session.exploit ? { ...session.exploit, flags: [...session.exploit.flags], pending: null } : null;
  const unfinished = args.unfinished;
  return {
    v: 1,
    gameId: session.roomId,
    startedAt: session.createdAt,
    endedAt: unfinished ? unfinished.at ?? Date.now() : session.endedAt ?? Date.now(),
    winner: unfinished ? null : room.evilWins === true ? 'evil' : room.evilWins === false ? 'good' : null,
    ...(!unfinished && room.endReason ? { endReason: room.endReason } : {}),
    ...(unfinished ? { status: 'unfinished' as const, unfinishedReason: unfinished.reason } : {}),
    humanSeat,
    seats: args.seats.map((s) => ({ ...s, playerId: seatKey(s.seat), name: s.isBot ? s.name : '' })),
    voteHistory: (room.voteHistory ?? []).map((v) => ({ ...v, leader: key(v.leader), team: keys(v.team), votes: votes(v.votes) })),
    questHistory: (room.questHistory ?? []).map((q) => ({ ...q, team: keys(q.team) })),
    ladyOfTheLakeHistory: (room.ladyOfTheLakeHistory ?? []).map((l) => ({ ...l, holderId: key(l.holderId), targetId: key(l.targetId) })),
    ...(assassinTarget > 0 ? { assassinTargetSeat: assassinTarget } : {}),
    entries: [...session.entries],
    flaggedEntryIds: [...session.flaggedEntryIds],
    exploit,
    decisionsWritten: session.exploitDecisionsWritten,
  };
}
