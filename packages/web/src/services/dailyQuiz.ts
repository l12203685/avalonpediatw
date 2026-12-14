/**
 * 首頁「每日一題」⇄ 伺服器（packages/server/src/routes/dailyQuiz.ts，GET /api/daily-quiz）。不用登入。
 * 今天 Threads／IG 那一題與昨天的答案（threads）；另外是還開著的聊天室每日思考題（預設關掉）、最近公布的幾題、下一題幾點出。題目、時間、指令都是伺服器照 LINE／Discord
 * 開題貼的內容整理的；網站只負責顯示，不能直接作答（答案要打在題目出現的那個群組／頻道裡）。
 */

const SERVER_URL = (import.meta.env.VITE_SERVER_URL as string) || 'http://localhost:3001';

export type QuizKind = 'midRound' | 'proposal' | 'lake' | 'assassin';
export type QuizWhere = 'line' | 'discord' | 'both';

export interface QuizHow { command: string; example: string; reveal: string; seatNote: string }

export interface QuizBase {
  slot: string;
  date: string;
  time: string | null;
  kind: QuizKind;
  title: string;
  where: QuizWhere;
  seat: number;
  seatLabel: string;
  roleLabel: string;
}

export interface OpenQuiz extends QuizBase {
  state: 'open';
  identity: string;
  redLine: string | null;
  /** 決定當下之前的精簡牌譜（一行一次派票）。 */
  events: string[];
  /** 每次派票的隊長（1～10）；舊伺服器沒有 = []。 */
  leaders: number[];
  prompt: string;
  how: QuizHow;
  startedAt: number;
  closesAt: number | null;
}

export interface RevealedQuiz extends QuizBase {
  state: 'revealed';
  exerciseId: string;
  revealedAt: number;
  roles: string;
  actual: string[];
  aiPicks: string[];
  result: string;
  recordUrl: string | null;
}

export interface DailyQuizBoard {
  enabled: boolean;
  restoring: boolean;
  now: number;
  times: string[];
  next: { time: string; at: number; kind: 'midRound' | 'lake'; title: string } | null;
  open: OpenQuiz[];
  revealed: RevealedQuiz[];
  /** 今天 Threads／IG 那一題、昨天那一題的答案（站長 2026-12-14：每日一題改在 Threads／IG）。舊伺服器沒有 = 兩個都 null。 */
  threads: ThreadsQuiz;
}

export interface ThreadsQuizToday {
  date: string;
  question: string | null;
  exerciseId: string;
  seatLabel: string;
  roleLabel: string;
  recordUrl: string | null;
  threadsUrl: string | null;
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
}

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr) : []);
const KINDS: readonly string[] = ['midRound', 'proposal', 'lake', 'assassin'];
const WHERES: readonly string[] = ['line', 'discord', 'both'];

function parseBase(r: Record<string, unknown>): QuizBase | null {
  if (!isStr(r.slot) || !isStr(r.date) || !isStr(r.title) || !isStr(r.kind) || !KINDS.includes(r.kind)) return null;
  if (!isStr(r.where) || !WHERES.includes(r.where) || !isNum(r.seat) || !isStr(r.seatLabel) || !isStr(r.roleLabel)) return null;
  return {
    slot: r.slot, date: r.date, time: isStr(r.time) ? r.time : null, kind: r.kind as QuizKind, title: r.title,
    where: r.where as QuizWhere, seat: r.seat, seatLabel: r.seatLabel, roleLabel: r.roleLabel,
  };
}

function parseHow(raw: unknown): QuizHow | null {
  const h = raw as Record<string, unknown> | null;
  if (!h || !isStr(h.command) || !isStr(h.example) || !isStr(h.reveal) || !isStr(h.seatNote)) return null;
  return { command: h.command, example: h.example, reveal: h.reveal, seatNote: h.seatNote };
}

function parseOpen(raw: unknown): OpenQuiz | null {
  const r = raw as Record<string, unknown> | null;
  if (!r) return null;
  const base = parseBase(r);
  const how = parseHow(r.how);
  if (!base || !how || !isStr(r.identity) || !isStr(r.prompt) || !isNum(r.startedAt)) return null;
  return {
    ...base, state: 'open', identity: r.identity, redLine: isStr(r.redLine) ? r.redLine : null, events: strs(r.events),
    leaders: Array.isArray(r.leaders) ? r.leaders.filter((n): n is number => isNum(n) && n >= 1 && n <= 10) : [],
    prompt: r.prompt, how, startedAt: r.startedAt, closesAt: isNum(r.closesAt) ? r.closesAt : null,
  };
}

function parseRevealed(raw: unknown): RevealedQuiz | null {
  const r = raw as Record<string, unknown> | null;
  if (!r) return null;
  const base = parseBase(r);
  if (!base || !isStr(r.exerciseId) || !isNum(r.revealedAt) || !isStr(r.roles) || !isStr(r.result)) return null;
  return {
    ...base, state: 'revealed', exerciseId: r.exerciseId, revealedAt: r.revealedAt, roles: r.roles, actual: strs(r.actual),
    aiPicks: strs(r.aiPicks), result: r.result,
    // 只收 http(s) 連結（伺服器給的牌譜連結）
    recordUrl: isStr(r.recordUrl) && /^https?:\/\//.test(r.recordUrl) ? r.recordUrl : null,
  };
}

/** 只收 http(s) 連結。 */
const httpUrl = (v: unknown): string | null => (isStr(v) && /^https?:\/\//.test(v) ? v : null);

function parseThreads(raw: unknown): ThreadsQuiz {
  const d = (raw ?? {}) as Record<string, unknown>;
  const t = d.today as Record<string, unknown> | null | undefined;
  const y = d.yesterday as Record<string, unknown> | null | undefined;
  const base = (r: Record<string, unknown> | null | undefined): r is Record<string, unknown> =>
    !!r && isStr(r.date) && isStr(r.exerciseId) && isStr(r.seatLabel) && isStr(r.roleLabel);
  return {
    pending: d.pending === true,
    today: base(t)
      ? { date: t.date as string, question: isStr(t.question) ? t.question : null, exerciseId: t.exerciseId as string, seatLabel: t.seatLabel as string,
        roleLabel: t.roleLabel as string, recordUrl: httpUrl(t.recordUrl), threadsUrl: httpUrl(t.threadsUrl) }
      : null,
    yesterday: base(y) && isStr(y.question)
      ? { date: y.date as string, question: y.question, exerciseId: y.exerciseId as string, seatLabel: y.seatLabel as string, roleLabel: y.roleLabel as string, lines: strs(y.lines) }
      : null,
  };
}

/** 讀伺服器的回應；格式不對就丟掉那一題，整份壞掉回 null（畫面不顯示這一塊）。 */
export function parseDailyQuizBoard(raw: unknown): DailyQuizBoard | null {
  const d = raw as Record<string, unknown> | null;
  if (!d || d.ok !== true || typeof d.enabled !== 'boolean' || !isNum(d.now)) return null;
  const next = d.next as Record<string, unknown> | null;
  return {
    enabled: d.enabled,
    restoring: d.restoring === true,
    now: d.now,
    times: strs(d.times),
    next: next && isStr(next.time) && isNum(next.at) && isStr(next.title) && (next.kind === 'midRound' || next.kind === 'lake')
      ? { time: next.time, at: next.at, kind: next.kind, title: next.title }
      : null,
    open: (Array.isArray(d.open) ? d.open : []).map(parseOpen).filter((q): q is OpenQuiz => q !== null),
    revealed: (Array.isArray(d.revealed) ? d.revealed : []).map(parseRevealed).filter((q): q is RevealedQuiz => q !== null),
    threads: parseThreads(d.threads),
  };
}

export async function fetchDailyQuiz(signal?: AbortSignal): Promise<DailyQuizBoard | null> {
  const res = await fetch(`${SERVER_URL}/api/daily-quiz`, { signal });
  if (!res.ok) return null;
  return parseDailyQuizBoard(await res.json());
}
