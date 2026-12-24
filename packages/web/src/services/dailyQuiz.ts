/**
 * 首頁「每日一題」⇄ 伺服器（packages/server/src/routes/dailyQuiz.ts）。
 *
 *   GET  /api/daily-quiz         不用登入：今天 Threads／IG 那一題（含網站上畫題目、作答要的）與昨天的答案（threads）。
 *   GET  /api/daily-quiz/me      要登入：我今天、昨天在網站上的答案（昨天的附真人那一步）。
 *   POST /api/daily-quiz/answer  要登入：在網站上直接作答今天那一題（一個帳號一天一次）。
 *   GET  /api/daily-quiz/reveal  要登入：今天已經答過的人提早看真人那一步和任務結果。
 *
 * 站長 2026-12-14：首頁「純粹放真正的每日一題（跟 threads & IG 一致）」「直接給回覆區塊」。
 * 聊天室的每日思考題（伺服器回應裡的 open／revealed）首頁不再顯示，這裡也不讀。
 */

import { authHeaders } from './apiRequest';
import { SERVER_URL } from './serverUrl';

/** 網站上畫題目、作答要的（沒有真人那一步）。 */
export interface ThreadsQuizDetail {
  /** `你是 3家・梅林，看到的紅 5家 7家`。 */
  identity: string;
  /** 刺殺題：紅方全部開牌那一行。 */
  redLine: string | null;
  /** 出題那一刻之前的精簡牌譜（一行一次派票）；網站用全站共用的牌譜圖畫。 */
  events: string[];
  /** 每次派票的隊長（1～10）。 */
  leaders: number[];
  /** 要選幾家。 */
  pick: number;
  /** 可以選的座位（1～10）。 */
  choices: number[];
}

export interface ThreadsQuizToday {
  date: string;
  question: string | null;
  exerciseId: string;
  seatLabel: string;
  roleLabel: string;
  recordUrl: string | null;
  threadsUrl: string | null;
  /** 舊伺服器、或題庫讀不到那一局 = null（只顯示連結，不能作答）。 */
  detail: ThreadsQuizDetail | null;
}

export interface ThreadsQuizYesterday {
  date: string;
  question: string;
  exerciseId: string;
  seatLabel: string;
  roleLabel: string;
  lines: string[];
}

export interface ThreadsQuiz {
  today: ThreadsQuizToday | null;
  yesterday: ThreadsQuizYesterday | null;
  /** 今天那一題還在讀／讀不到（不是今天沒有）。 */
  pending: boolean;
  /** 昨天的答案還在讀／讀不到（讀完了就沒有這一欄）。 */
  yesterdayPending?: true;
}

/** 伺服器還在讀今天的題目或昨天的答案：首頁過幾秒補讀一次，不等每分鐘那一次。 */
export function threadsStillLoading(t: Pick<ThreadsQuiz, 'pending' | 'yesterdayPending'> | null | undefined): boolean {
  return !!t && (t.pending || t.yesterdayPending === true);
}

export interface DailyQuizBoard {
  /** 伺服器回這一份的時間（毫秒）：看是不是同一天、哪一份比較新。 */
  now: number;
  /** 今天 Threads／IG 那一題、昨天那一題的答案。舊伺服器沒有 = 兩個都 null。 */
  threads: ThreadsQuiz;
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr) : []);
const isSeat = (n: unknown): n is number => isNum(n) && Number.isInteger(n) && n >= 1 && n <= 10;
const seats = (v: unknown): number[] => (Array.isArray(v) ? v.filter(isSeat) : []);

/** 只收 http(s) 連結。 */
const httpUrl = (v: unknown): string | null => (isStr(v) && /^https?:\/\//.test(v) ? v : null);

function parseDetail(raw: unknown): ThreadsQuizDetail | null {
  const d = raw as Record<string, unknown> | null | undefined;
  if (!d || !isStr(d.identity) || !isNum(d.pick) || d.pick < 1 || d.pick > 5) return null;
  const choices = seats(d.choices);
  if (choices.length < d.pick) return null;
  return {
    identity: d.identity, redLine: isStr(d.redLine) ? d.redLine : null, events: strs(d.events),
    leaders: seats(d.leaders), pick: d.pick, choices,
  };
}

function parseThreads(raw: unknown): ThreadsQuiz {
  const d = (raw ?? {}) as Record<string, unknown>;
  const t = d.today as Record<string, unknown> | null | undefined;
  const y = d.yesterday as Record<string, unknown> | null | undefined;
  const base = (r: Record<string, unknown> | null | undefined): r is Record<string, unknown> =>
    !!r && isStr(r.date) && isStr(r.exerciseId) && isStr(r.seatLabel) && isStr(r.roleLabel);
  return {
    pending: d.pending === true,
    ...(d.yesterdayPending === true ? { yesterdayPending: true as const } : {}),
    today: base(t)
      ? { date: t.date as string, question: isStr(t.question) ? t.question : null, exerciseId: t.exerciseId as string, seatLabel: t.seatLabel as string,
        roleLabel: t.roleLabel as string, recordUrl: httpUrl(t.recordUrl), threadsUrl: httpUrl(t.threadsUrl), detail: parseDetail(t.detail) }
      : null,
    yesterday: base(y) && isStr(y.question)
      ? { date: y.date as string, question: y.question, exerciseId: y.exerciseId as string, seatLabel: y.seatLabel as string, roleLabel: y.roleLabel as string, lines: strs(y.lines) }
      : null,
  };
}

/** 讀伺服器的回應；整份壞掉回 null（畫面寫讀不到）。 */
export function parseDailyQuizBoard(raw: unknown): DailyQuizBoard | null {
  const d = raw as Record<string, unknown> | null;
  if (!d || d.ok !== true) return null;
  return { now: isNum(d.now) ? d.now : Date.now(), threads: parseThreads(d.threads) };
}

export async function fetchDailyQuiz(signal?: AbortSignal): Promise<DailyQuizBoard | null> {
  const res = await fetch(`${SERVER_URL}/api/daily-quiz`, { signal });
  if (!res.ok) return null;
  return parseDailyQuizBoard(await res.json());
}

// ─── 在網站上作答（要登入） ─────────────────────────────────────────────────

export interface WebAnswer {
  seats: number[];
  at: number;
}

export interface MyDailyAnswers {
  today: { date: string; exerciseId: string; answer: WebAnswer | null } | null;
  yesterday: { date: string; exerciseId: string; answer: WebAnswer | null; real: number[] } | null;
}

function parseAnswer(raw: unknown): WebAnswer | null {
  const a = raw as Record<string, unknown> | null | undefined;
  if (!a || !isNum(a.at)) return null;
  const s = seats(a.seats);
  return s.length > 0 ? { seats: s, at: a.at } : null;
}

export function parseMyDailyAnswers(raw: unknown): MyDailyAnswers | null {
  const d = raw as Record<string, unknown> | null;
  if (!d || d.ok !== true) return null;
  const t = d.today as Record<string, unknown> | null | undefined;
  const y = d.yesterday as Record<string, unknown> | null | undefined;
  return {
    today: t && isStr(t.date) && isStr(t.exerciseId) ? { date: t.date, exerciseId: t.exerciseId, answer: parseAnswer(t.answer) } : null,
    yesterday: y && isStr(y.date) && isStr(y.exerciseId)
      ? { date: y.date, exerciseId: y.exerciseId, answer: parseAnswer(y.answer), real: seats(y.real) }
      : null,
  };
}

/** 我的答案；登入權杖過期、沒登入（401）→ 'login'（作答區先請他登入）；讀不到 → null。 */
export async function fetchMyDailyAnswers(token: string, signal?: AbortSignal): Promise<MyDailyAnswers | 'login' | null> {
  const res = await fetch(`${SERVER_URL}/api/daily-quiz/me`, { headers: authHeaders(token), signal });
  if (res.status === 401) return 'login';
  if (!res.ok) return null;
  return parseMyDailyAnswers(await res.json());
}

export type SubmitDailyResult =
  | { kind: 'ok'; answer: WebAnswer }
  /** 已經答過（附原本的答案）。 */
  | { kind: 'already'; answer: WebAnswer | null }
  /** 題目換了（頁面放太久）：重新讀。 */
  | { kind: 'stale' }
  | { kind: 'login' }
  | { kind: 'error' };

export async function submitDailyAnswer(token: string, exerciseId: string, picked: number[], why: string): Promise<SubmitDailyResult> {
  let res: Response;
  try {
    res = await fetch(`${SERVER_URL}/api/daily-quiz/answer`, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({ exerciseId, seats: picked, ...(why.trim() ? { why: why.trim() } : {}) }),
    });
  } catch {
    return { kind: 'error' };
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok) {
    const answer = parseAnswer(body?.answer);
    return answer ? { kind: 'ok', answer } : { kind: 'error' };
  }
  if (res.status === 401) return { kind: 'login' };
  if (res.status === 409 && body?.code === 'already') return { kind: 'already', answer: parseAnswer(body.answer) };
  if (res.status === 409 && body?.code === 'stale') return { kind: 'stale' };
  return { kind: 'error' };
}

// ─── 答完就能看答案（站長 2026-12-24） ───────────────────────────────────────

/** 真人那一步；角色、整局牌譜照舊隔天才公布。 */
export interface EarlyAnswer {
  /** 真人派的隊伍／刺的那一家；題庫沒有就空的。 */
  real: number[];
  /** `oox 任務失敗`、`沒有出發`；刺殺題 null（有沒有刺中隔天才公布）。 */
  result: string | null;
}

export type EarlyAnswerResult =
  | { kind: 'ok'; answer: EarlyAnswer }
  /** 題目換了（過了午夜、頁面放太久）：重新讀。 */
  | { kind: 'stale' }
  | { kind: 'login' }
  | { kind: 'error' };

export async function fetchEarlyAnswer(token: string, exerciseId: string): Promise<EarlyAnswerResult> {
  try {
    const res = await fetch(`${SERVER_URL}/api/daily-quiz/reveal?exerciseId=${encodeURIComponent(exerciseId)}`, { headers: authHeaders(token) });
    if (res.status === 401) return { kind: 'login' };
    if (res.status === 409) return { kind: 'stale' };
    if (!res.ok) return { kind: 'error' };
    const d = (await res.json()) as Record<string, unknown> | null;
    if (!d || d.ok !== true || d.exerciseId !== exerciseId) return { kind: 'error' };
    return { kind: 'ok', answer: { real: seats(d.real), result: isStr(d.result) ? d.result : null } };
  } catch {
    return { kind: 'error' };
  }
}
