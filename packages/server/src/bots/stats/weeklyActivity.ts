/**
 * 週報的「這週大家在做什麼」數字（Edward 2026-12-21）— 零費用、只有結構化統計數字。
 *
 * 每週一發週報前讀私人那份試算表（服務帳號，免費的 Sheets API；不呼叫任何付費 API）：
 *   - 「模擬瓦作答紀錄」（simulation/answerLog.ts SimChoiceLog）近 7 天：題數、作答人次、作答人數（作答者欄本來
 *     就是雜湊）、有寫理由的筆數、與原局真人相同的比例、與百科AI首選相同的比例（同題號、同座位的「公布AI」列）、
 *     各題型／平台筆數；
 *   - 聊天閱讀副本（chatExport/config.ts readingCopyTarget）的「匯出紀錄」分頁：近 7 天每天匯出的列數（只讀
 *     「完成」列的列數，不讀聊天內容）；
 *   - 意見主題計數（feedback/topicCounter.ts）上一個 ISO 週的快照（呼叫者給，純數字）。
 * 讀取範圍：作答紀錄 A2:M 整列會進記憶體（含理由欄與作答者欄），但只做計數：理由欄只檢查「是否非空」來算有寫理由的
 * 筆數，理由原文、答案原文、作答者雜湊都不輸出、不放進回傳值與 log；聊天只讀「匯出紀錄」A2:F 的列數，不碰聊天原文。
 * 公開的週報圖只畫模擬瓦的數字
 * （Edward 2026-12-21：公開圖只放統計數字；聊天、意見與反饋的文字摘要只走本機私人腳本給 Edward）。
 *
 * 讀不到（沒有憑證、分頁不存在、試算表很慢或錯誤）就回 null 或略過那一塊：週報照常發，只是少那一張卡。
 * log 只有固定文字與錯誤代碼。
 */

import { createSheetsClient, a1Range, SheetError, type GoogleSheetsClient } from '../digest/sheets';
import { SIM_CHOICE_TAB, simChoiceSheetId } from '../simulation/answerLog';
import {
  CHAT_EXPORT_LOG_TAB,
  CHAT_EXPORT_READING_COPY_RUN_PREFIX,
  CHAT_EXPORT_STATE_DONE,
  readingCopyTarget,
} from '../chatExport/config';
import { isoWeekKey, type TopicCounts, type TopicWeekSnapshot } from '../feedback/topicCounter';

const DAY_MS = 24 * 60 * 60 * 1000;
const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 每個讀取最多等多久（毫秒）；逾時就略過那一塊。 */
export const WEEKLY_ACTIVITY_READ_TIMEOUT_MS = 8_000;
/** 同一週的結果在記憶體裡留多久（週報的文字和圖各要一次，只讀一次試算表）。 */
export const WEEKLY_ACTIVITY_MEMO_MS = 30 * 60_000;

/** 「模擬瓦作答紀錄」近 7 天的數字。 */
export interface SimWeeklyStats {
  /** 不同題號數（有人作答的題）。 */
  questions: number;
  /** 作答列數（紀錄類型＝作答）。 */
  answers: number;
  /** 不同作答者（雜湊）數。 */
  answerers: number;
  /** 有寫「為什麼」的作答數。 */
  withWhy: number;
  /** 與原局真人相同：same／compared（compared = 「與原局相同」欄是「是」或「否」的筆數）。 */
  sameAsReal: { same: number; compared: number };
  /** 與百科AI首選相同：same／compared（compared = 同題號同座位有「公布AI」列的作答數）。 */
  sameAsAi: { same: number; compared: number };
  /** 題型 → 作答數。 */
  byKind: Record<string, number>;
  /** 來源平台（LINE／DC／網站）→ 作答數。 */
  byPlatform: Record<string, number>;
}

/** 聊天閱讀副本近 7 天每天匯出的列數。 */
export interface ChatWeeklyStats {
  /** 視窗內每一天（YYYY-MM-DD），沒有「完成」列的日子 = null。 */
  days: Array<{ date: string; messages: number | null }>;
  /** 有數字的日子加總。 */
  total: number;
}

export interface WeeklyActivity {
  /** 視窗（+08 日期，兩端都含）：發週報那天往前 7 天，不含當天。 */
  from: string;
  to: string;
  sim: SimWeeklyStats | null;
  chat: ChatWeeklyStats | null;
  /** 意見主題計數（上一個 ISO 週，LINE＋DC 合計）；沒給或沒有那週 = null。 */
  topics: { week: string; counts: TopicCounts } | null;
}

/** 讀試算表需要的最少方法（測試給假的）。 */
export interface ActivitySheetReader {
  readValues(range: string): Promise<unknown[][]>;
}

// ─── Pure parts ──────────────────────────────────────────────────────────

function taipeiDate(epochMs: number): string {
  return new Date(epochMs + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);
}

/** 發文那天（+08）往前 7 天：{from: 當天−7, to: 當天−1, days: 7 個日期}。 */
export function activityWindow(now: number): { from: string; to: string; days: string[] } {
  const days = Array.from({ length: 7 }, (_, i) => taipeiDate(now - (7 - i) * DAY_MS));
  return { from: days[0], to: days[6], days };
}

function cellText(row: readonly unknown[], i: number): string {
  const v = row[i];
  return typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
}

/** 「2026-12-15 21:03:07」或「2026/12/15 …」的日期部分（YYYY-MM-DD）；讀不懂 = ''。 */
export function rowDate(cell: string): string {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(cell);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}

// 「模擬瓦作答紀錄」欄位（answerLog.ts SIM_CHOICE_HEADER）：A 時間 B 題號 C 題型 D 每日題時段 E 座位 F 作答者（雜湊）
// G 來源平台 H 答案 I 為什麼 J 原局真人選擇 K 與原局相同 L 百科AI首選 M 紀錄類型
const COL = { at: 0, id: 1, kind: 2, quiz: 3, seat: 4, by: 5, platform: 6, answer: 7, why: 8, same: 10, ai: 11, type: 12 } as const;
const TYPE_ANSWER = '作答';
const TYPE_AI = '公布AI';

function bump(map: Record<string, number>, key: string): void {
  const k = key || '（空白）';
  map[k] = (map[k] ?? 0) + 1;
}

function normAnswer(s: string): string {
  return s.replace(/\s+/g, '').toUpperCase();
}

/**
 * 「模擬瓦作答紀錄」的列（不含表頭）→ [from, to] 之間（+08 日期，兩端都含）的數字。紀錄類型空白的舊列當作答。
 * 純函式；不回傳任何答案、理由或作答者。
 */
export function simStatsFromRows(rows: readonly (readonly unknown[])[], from: string, to: string): SimWeeklyStats {
  const answers: Array<{ id: string; quiz: string; seat: string; answer: string }> = [];
  const aiPick = new Map<string, string>();
  const questions = new Set<string>();
  const answerers = new Set<string>();
  const byKind: Record<string, number> = {};
  const byPlatform: Record<string, number> = {};
  let withWhy = 0;
  let realSame = 0;
  let realCompared = 0;
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const day = rowDate(cellText(row, COL.at));
    if (!day || day < from || day > to) continue;
    const type = cellText(row, COL.type);
    const id = cellText(row, COL.id);
    const key = `${id}\u0000${cellText(row, COL.quiz)}\u0000${cellText(row, COL.seat)}`;
    if (type === TYPE_AI) {
      const pick = cellText(row, COL.ai);
      if (pick) aiPick.set(key, pick);
      continue;
    }
    if (type && type !== TYPE_ANSWER) continue;
    if (id) questions.add(`${id}\u0000${cellText(row, COL.quiz)}`);
    const by = cellText(row, COL.by);
    if (by) answerers.add(by);
    if (cellText(row, COL.why)) withWhy += 1;
    const same = cellText(row, COL.same);
    if (same === '是' || same === '否') {
      realCompared += 1;
      if (same === '是') realSame += 1;
    }
    bump(byKind, cellText(row, COL.kind));
    bump(byPlatform, cellText(row, COL.platform));
    answers.push({ id, quiz: cellText(row, COL.quiz), seat: cellText(row, COL.seat), answer: cellText(row, COL.answer) });
  }
  let aiSame = 0;
  let aiCompared = 0;
  for (const a of answers) {
    const pick = aiPick.get(`${a.id}\u0000${a.quiz}\u0000${a.seat}`);
    if (!pick || !a.answer) continue;
    aiCompared += 1;
    if (normAnswer(pick) === normAnswer(a.answer)) aiSame += 1;
  }
  return {
    questions: questions.size,
    answers: answers.length,
    answerers: answerers.size,
    withWhy,
    sameAsReal: { same: realSame, compared: realCompared },
    sameAsAi: { same: aiSame, compared: aiCompared },
    byKind,
    byPlatform,
  };
}

// 「匯出紀錄」欄位（chatExport/config.ts CHAT_EXPORT_LOG_HEADER）：A 日期 B 狀態 C 列數 D 頻道數 E 時間 F 執行代號
/**
 * 閱讀副本「匯出紀錄」的列（不含表頭）→ `days` 每天的匯出列數：狀態「完成」、執行代號以閱讀副本的前綴開頭
 * （`runIdPrefix`；空字串 = 不限）的最後一列。純函式。
 */
export function chatStatsFromLogRows(
  rows: readonly (readonly unknown[])[],
  days: readonly string[],
  runIdPrefix: string = CHAT_EXPORT_READING_COPY_RUN_PREFIX,
): ChatWeeklyStats {
  const count = new Map<string, number>();
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const day = rowDate(cellText(row, 0));
    if (!day || !days.includes(day) || cellText(row, 1) !== CHAT_EXPORT_STATE_DONE) continue;
    if (runIdPrefix && !cellText(row, 5).startsWith(runIdPrefix)) continue;
    const n = Number(cellText(row, 2));
    if (Number.isFinite(n) && n >= 0) count.set(day, Math.trunc(n));
  }
  const list = days.map((date) => ({ date, messages: count.has(date) ? (count.get(date) as number) : null }));
  return { days: list, total: list.reduce((sum, d) => sum + (d.messages ?? 0), 0) };
}

/** 上一個 ISO 週（發文那天的前一天所在的週）的主題計數，LINE＋DC 合計；沒有 = null。 */
export function previousWeekTopics(snapshots: readonly TopicWeekSnapshot[] | null | undefined, now: number): WeeklyActivity['topics'] {
  if (!snapshots || snapshots.length === 0) return null;
  const week = isoWeekKey(now - DAY_MS);
  const snap = snapshots.find((s) => s.week === week);
  if (!snap) return null;
  const counts: TopicCounts = {};
  for (const src of [snap.line, snap.discord]) {
    for (const [k, v] of Object.entries(src ?? {})) counts[k] = (counts[k] ?? 0) + (Number.isFinite(v) ? v : 0);
  }
  return { week, counts };
}

// ─── Reading the sheets ──────────────────────────────────────────────────

export interface WeeklyActivityOptions {
  env?: NodeJS.ProcessEnv;
  /** 意見主題的週快照（feedback service 的 snapshot().weeks）。 */
  topics?: () => readonly TopicWeekSnapshot[] | null | undefined;
  /** 測試：用假的讀取器代替 Google（sheetId → reader；回 null = 沒設定）。 */
  readerFor?: (sheetId: string) => ActivitySheetReader | null;
  timeoutMs?: number;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
    timer.unref?.();
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

function errorCode(err: unknown): string {
  if (err instanceof SheetError) return `${err.step}${err.status !== null ? ` ${err.status}` : ''}`;
  return err instanceof Error ? err.message === 'timeout' ? 'timeout' : err.name : typeof err;
}

function defaultReader(env: NodeJS.ProcessEnv): (sheetId: string) => GoogleSheetsClient | null {
  return (sheetId) => createSheetsClient(sheetId, env.GOOGLE_SERVICE_ACCOUNT_JSON).client;
}

/**
 * 這週的數字（讀兩個分頁，平行）；每一塊讀不到就是 null。從不丟錯。沒有任何一塊時回 null。
 */
export async function readWeeklyActivity(now: number, opts: WeeklyActivityOptions = {}): Promise<WeeklyActivity | null> {
  const env = opts.env ?? process.env;
  const readerFor = opts.readerFor ?? defaultReader(env);
  const ms = opts.timeoutMs ?? WEEKLY_ACTIVITY_READ_TIMEOUT_MS;
  const win = activityWindow(now);

  const sim = (async (): Promise<SimWeeklyStats | null> => {
    const sheetId = simChoiceSheetId(env);
    const reader = sheetId ? readerFor(sheetId) : null;
    if (!reader) return null;
    try {
      const rows = await withTimeout(reader.readValues(a1Range(SIM_CHOICE_TAB, 'A2:M')), ms);
      return simStatsFromRows(rows, win.from, win.to);
    } catch (err) {
      console.warn(`[stats-digest] sim answer log not read (${errorCode(err)}) — the 模擬瓦 card is left out`);
      return null;
    }
  })();

  const chat = (async (): Promise<ChatWeeklyStats | null> => {
    const target = readingCopyTarget(env);
    const reader = target.state === 'on' && target.sheetId ? readerFor(target.sheetId) : null;
    if (!reader) return null;
    try {
      const rows = await withTimeout(reader.readValues(a1Range(CHAT_EXPORT_LOG_TAB, 'A2:F')), ms);
      return chatStatsFromLogRows(rows, win.days);
    } catch (err) {
      console.warn(`[stats-digest] chat export log not read (${errorCode(err)})`);
      return null;
    }
  })();

  let topics: WeeklyActivity['topics'] = null;
  try {
    topics = previousWeekTopics(opts.topics?.() ?? null, now);
  } catch {
    topics = null;
  }
  const [simStats, chatStats] = await Promise.all([sim, chat]);
  if (!simStats && !chatStats && !topics) return null;
  return { from: win.from, to: win.to, sim: simStats, chat: chatStats, topics };
}

let memo: { key: string; at: number; value: Promise<WeeklyActivity | null> } | null = null;

/**
 * readWeeklyActivity，同一個視窗 WEEKLY_ACTIVITY_MEMO_MS 內只讀一次（週報的文字與圖共用）。從不丟錯。
 * STATS_DIGEST_ACTIVITY=false／0／off／no 時不讀（回 null）。
 */
export function loadWeeklyActivity(now: number = Date.now(), opts: WeeklyActivityOptions = {}): Promise<WeeklyActivity | null> {
  const env = opts.env ?? process.env;
  const flag = (env.STATS_DIGEST_ACTIVITY || '').trim().toLowerCase();
  if (['false', '0', 'off', 'no'].includes(flag)) return Promise.resolve(null);
  const key = activityWindow(now).to;
  if (memo && memo.key === key && Date.now() - memo.at < WEEKLY_ACTIVITY_MEMO_MS) return memo.value;
  const value = readWeeklyActivity(now, opts).catch(() => null);
  memo = { key, at: Date.now(), value };
  return value;
}

/** Test hook. */
export function __resetWeeklyActivityMemoForTests(): void {
  memo = null;
}
