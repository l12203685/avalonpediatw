/**
 * 網站首頁的「每日一題」（玩家建議：「正在進行的每日一題能顯示在平台上」）。
 *
 *   GET /api/daily-quiz
 *     threads   今天 Threads／IG 那一題（問題、你是誰、題號、貼文連結）和昨天那一題的答案。
 *               站長 2026-12-14：每日一題改在 Threads／IG（聊天室不再固定出題，bots/simulation/dailyQuiz.ts）；
 *               跟群組裡 /每日一題 同一份（bots/dailyQuestion/commands.ts，記憶體放 10 分鐘）。讀不到 = null。
 *               today.detail：網站上畫題目、作答要的（精簡牌譜、你是誰、要選幾家、可以選哪幾家；沒有真人那一步）。
 *               today.recordUrl：牌譜頁連結，沒有精簡牌譜可以畫時才給（那一頁會把整局讀進瀏覽器，等於看得到答案；#674）。
 *     其他欄位  Discord 開著的每日思考題（預設關掉，SIM_DAILY_QUIZ=on 才有）、最近公布的幾題、下一題幾點出。
 *
 *   GET  /api/daily-quiz/me      要登入（訪客 401）：我今天、昨天在網站上的答案；昨天的附真人那一步（答案已經公布）。
 *               先用記憶體回答；存檔超過 30 秒沒讀就在背景重讀（別台剛收的答案，下一次就看得到）。
 *   POST /api/daily-quiz/answer  要登入：{ exerciseId, seats, why? } 在網站上直接作答今天那一題（站長 2026-12-14
 *               「直接給回覆區塊」）。一個帳號一天一次（bots/dailyQuestion/webAnswers.ts）；題號不是今天的 → 409 stale；
 *               座位不對 → 400；答過 → 409 already；收之前重讀存檔（別台可能收過），從來沒讀到過存檔 → 503。答案也寫進「模擬瓦作答紀錄」分頁（來源：網站），跟群組裡的作答放一起。
 *   GET  /api/daily-quiz/reveal?exerciseId=  要登入：今天已經答過的人提早看答案（站長 2026-12-24：答完就能看，沒作答的照舊等明天）。
 *               只給真人那一步和任務結果；角色、幾好幾壞、刺殺題有沒有刺中、整局牌譜照舊隔天才公布。
 *               還沒答 → 403 not-answered；題號不是今天的 → 409 stale；題目或存檔還在讀 → 503 loading。答案送出就不能改，先看不會影響作答紀錄。
 *
 * GET / 不用登入、只讀。只給公開的內容：今天的題目沒有答案；沒有任何人的作答、聊天室與使用者代號（見 bots/simulation/dailyQuizPublic.ts）。
 * 模擬瓦沒開（SIM_COMMANDS_ENABLED 關掉）→ 聊天室的部分 enabled false、空清單。
 * GET / 每個 IP 每分鐘 30 次、回應快取 30 秒；/me 每分鐘 30 次、作答與提早看答案每分鐘各 10 次，都不快取。log 只寫固定文字。
 */
import { Router, type IRouter, type Request, type Response } from 'express';
import { createHttpRateLimit } from '../middleware/rateLimit';
import { SIM_CONFIG } from '../bots/simulation/config';
import { ROLE_ZH } from '../bots/simulation/commands';
import { dailyQuizConfig } from '../bots/simulation/dailyQuiz';
import { getSimEngine } from '../bots/simulation';
import { assembleBoard } from '../bots/simulation/dailyQuizPublic';
import { loadDailyQuestion, loadYesterdayAnswer, seatName, type DailyQuestionLoad, type YesterdayLoad } from '../bots/dailyQuestion/commands';
import { validAnswerSeats } from '../bots/dailyQuestion/detail';
import { getDailyWebAnswers, webAnswerKey, type DailyWebAnswers, type WebAnswer } from '../bots/dailyQuestion/webAnswers';
import { logSimChoices } from '../bots/simulation';
import type { SimChoiceRow } from '../bots/simulation/session';
import { resolveAuthenticatedKnightUser, type AuthenticatedKnightUser } from '../services/knightAdminAuth';

/** 網站上畫題目、作答要的（沒有真人那一步）。 */
export interface ThreadsQuizDetail {
  identity: string;
  redLine: string | null;
  events: string[];
  leaders: number[];
  pick: number;
  choices: number[];
}

/** 今天 Threads／IG 那一題（沒有答案）。 */
export interface ThreadsQuizToday {
  date: string;
  question: string | null;
  exerciseId: string;
  /** `3家`（第 10 位寫 0家）。 */
  seatLabel: string;
  roleLabel: string;
  /** 牌譜連結（只到出題那一刻）；已經給了精簡牌譜（detail.events）、或網站上沒有這一局是 null。 */
  recordUrl: string | null;
  /** 貼文已經發出去、網址知道時才有。 */
  threadsUrl: string | null;
  /** 題庫讀不到那一局時 null（網站只顯示連結、不能作答）。 */
  detail: ThreadsQuizDetail | null;
}

/** 昨天那一題和答案（跟 /每日一題 昨天 一樣的幾行）。 */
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
  /** 今天那一題還在讀、或這次讀不到（不是「今天沒有題目」）：網站寫「讀取中」，回應不快取。 */
  pending: boolean;
  /** 昨天的答案還在讀、或這次讀不到：回應不快取，網站過幾秒再讀一次。讀完了就沒有這一欄。 */
  yesterdayPending?: true;
}

/** 等 Threads 那一題最多多久（讀不完就先回 null，背景繼續讀，下一次就有）。 */
const THREADS_WAIT_MS = 3000;

export function threadsQuizOf(today: DailyQuestionLoad, yesterday: YesterdayLoad): ThreadsQuiz {
  const q = today.kind === 'found' ? today.question : null;
  const a = yesterday.kind === 'found' ? yesterday.answer : null;
  return {
    pending: today.kind === 'loading' || today.kind === 'unavailable',
    ...(yesterday.kind === 'loading' || yesterday.kind === 'unavailable' ? { yesterdayPending: true as const } : {}),
    today: q ? {
      date: q.date,
      question: q.question,
      exerciseId: q.exerciseId,
      seatLabel: seatName(q.seat),
      roleLabel: ROLE_ZH[q.role],
      recordUrl: q.detail?.events.length ? null : q.recordUrl,
      threadsUrl: q.threadsUrl ?? null,
      detail: q.detail ? {
        identity: q.detail.identity,
        redLine: q.detail.redLine,
        events: q.detail.events,
        leaders: q.detail.leaders,
        pick: q.detail.pick,
        choices: q.detail.choices,
      } : null,
    } : null,
    yesterday: a ? {
      date: a.date,
      question: a.question,
      exerciseId: a.exerciseId,
      seatLabel: seatName(a.seat),
      roleLabel: ROLE_ZH[a.role],
      lines: a.lines,
    } : null,
  };
}

/** 今天的題目、昨天的答案（每日一題 /每日一題 同一份）；測試可以換掉。兩個分開接：昨天的答案出錯不影響今天的題目。 */
interface DailyLoads {
  today(): Promise<DailyQuestionLoad>;
  yesterday(): Promise<YesterdayLoad>;
}

const DEFAULT_LOADS: DailyLoads = {
  today: () => loadDailyQuestion({}, THREADS_WAIT_MS).catch((): DailyQuestionLoad => ({ kind: 'unavailable' })),
  yesterday: () => loadYesterdayAnswer({}, THREADS_WAIT_MS).catch((): YesterdayLoad => ({ kind: 'unavailable' })),
};

let loads: DailyLoads = DEFAULT_LOADS;
let resolveUser: (authHeader: string | undefined) => Promise<AuthenticatedKnightUser | null> = (h) => resolveAuthenticatedKnightUser(h);
let answers: () => DailyWebAnswers = getDailyWebAnswers;
let logChoices: (rows: SimChoiceRow[]) => void = logSimChoices;

/** 測試用：換掉讀題目、認帳號、存答案的方法（null = 換回預設）。 */
export function __setDailyAnswerDepsForTests(next: {
  loads?: DailyLoads | null;
  resolveUser?: ((authHeader: string | undefined) => Promise<AuthenticatedKnightUser | null>) | null;
  answers?: (() => DailyWebAnswers) | null;
  logChoices?: ((rows: SimChoiceRow[]) => void) | null;
}): void {
  if (next.loads !== undefined) loads = next.loads ?? DEFAULT_LOADS;
  if (next.resolveUser !== undefined) resolveUser = next.resolveUser ?? ((h): Promise<AuthenticatedKnightUser | null> => resolveAuthenticatedKnightUser(h));
  if (next.answers !== undefined) answers = next.answers ?? getDailyWebAnswers;
  if (next.logChoices !== undefined) logChoices = next.logChoices ?? logSimChoices;
}

async function loadThreadsQuizDefault(): Promise<ThreadsQuiz> {
  const [today, yesterday] = await Promise.all([loads.today(), loads.yesterday()]);
  return threadsQuizOf(today, yesterday);
}

let loadThreadsQuiz: () => Promise<ThreadsQuiz> = loadThreadsQuizDefault;

/** 測試用：換掉讀 Threads 那一題的方法（null = 換回預設）。 */
export function __setThreadsQuizForTests(fn: (() => Promise<ThreadsQuiz>) | null): void {
  loadThreadsQuiz = fn ?? loadThreadsQuizDefault;
}

const router: IRouter = Router();
const readLimit = createHttpRateLimit(60_000, 30);
const meLimit = createHttpRateLimit(60_000, 30);
const answerLimit = createHttpRateLimit(60_000, 10);
const revealLimit = createHttpRateLimit(60_000, 10);

/** 作答紀錄的寫法：派票 `123`（0 = 第 10 位），刺殺 `3家`。 */
function choiceLabel(seats: readonly number[], assassin: boolean): string {
  if (assassin) return seats.length ? seatName(seats[0]) : '';
  return seats.map((s) => (s === 10 ? 0 : s)).join('');
}

const WHY_MAX = 300;
/** /me：存檔超過這麼久沒讀就在背景重讀一次（讀試算表有額度，不是每次都讀）。 */
const ME_REREAD_MS = 30_000;

/** 我今天、昨天在網站上的答案。 */
export interface MyDailyAnswers {
  today: { date: string; exerciseId: string; answer: WebAnswer | null } | null;
  yesterday: { date: string; exerciseId: string; answer: WebAnswer | null; real: number[] } | null;
}

/** 提早看的答案（今天已經答過的人才拿得到）。 */
export interface EarlyAnswer {
  exerciseId: string;
  /** 真人派的隊伍／刺的那一家；題庫沒有就空的。 */
  real: number[];
  /** `oox 任務失敗`、`沒有出發`；刺殺題 null（有沒有刺中隔天才公布）。 */
  result: string | null;
}

router.get('/', readLimit, async (_req: Request, res: Response) => {
  try {
    const cfg = dailyQuizConfig();
    const [board, threads] = await Promise.all([
      SIM_CONFIG.commandsEnabled
        ? getSimEngine().dailyQuizBoard(cfg)
        : Promise.resolve(assembleBoard({ cfg: { ...cfg, enabled: false }, now: Date.now(), restoring: false, open: [], revealed: [] })),
      loadThreadsQuiz().catch((): ThreadsQuiz => ({ today: null, yesterday: null, pending: true })),
    ]);
    // Threads 那一題（或昨天的答案）還在讀／讀不到：不快取，下一次就拿得到。
    res.setHeader('Cache-Control', threads.pending || threads.yesterdayPending ? 'no-store' : 'public, max-age=30');
    res.json({ ok: true, ...board, threads });
  } catch {
    console.error('[daily-quiz] unexpected error');
    res.status(500).json({ ok: false, error: 'Failed to load the daily quiz' });
  }
});

router.get('/me', meLimit, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const user = await resolveUser(req.headers.authorization);
    if (!user) { res.status(401).json({ ok: false, code: 'unauthorized', error: '請先登入' }); return; }
    const store = answers();
    const [today, yesterday] = await Promise.all([loads.today(), loads.yesterday(), store.ready(4_000, ME_REREAD_MS)]);
    const key = webAnswerKey(user.uid);
    const q = today.kind === 'found' ? today.question : null;
    const y = yesterday.kind === 'found' ? yesterday.answer : null;
    const body: MyDailyAnswers = {
      today: q ? { date: q.date, exerciseId: q.exerciseId, answer: store.get(q.date, q.exerciseId, key) } : null,
      yesterday: y ? { date: y.date, exerciseId: y.exerciseId, answer: store.get(y.date, y.exerciseId, key), real: y.real ?? [] } : null,
    };
    res.json({ ok: true, ...body });
  } catch {
    console.error('[daily-quiz] /me unexpected error');
    res.status(500).json({ ok: false, error: 'Failed to load your answers' });
  }
});

router.post('/answer', answerLimit, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const user = await resolveUser(req.headers.authorization);
    if (!user) { res.status(401).json({ ok: false, code: 'unauthorized', error: '請先登入' }); return; }
    const body = (req.body ?? {}) as { exerciseId?: unknown; seats?: unknown; why?: unknown };
    const store = answers();
    const today = await loads.today();
    if (today.kind === 'loading' || today.kind === 'unavailable') {
      res.status(503).json({ ok: false, code: 'loading', error: '題目還在讀，請稍後再送一次' });
      return;
    }
    const q = today.kind === 'found' ? today.question : null;
    if (!q || !q.detail || typeof body.exerciseId !== 'string' || body.exerciseId !== q.exerciseId) {
      res.status(409).json({ ok: false, code: 'stale', error: '題目換了，請重新整理' });
      return;
    }
    const seats = validAnswerSeats(body.seats, q.detail);
    if (!seats) { res.status(400).json({ ok: false, code: 'bad-seats', error: `請選 ${q.detail.pick} 家` }); return; }
    // 收之前重讀存檔：別台（部署時新舊兩台同時活著）可能已經收過這個帳號的答案。從來沒讀到過存檔 → 先不收。
    if (!(await store.sync())) {
      res.status(503).json({ ok: false, code: 'loading', error: '暫時存不了答案，請稍後再送一次' });
      return;
    }
    const key = webAnswerKey(user.uid);
    const result = store.submit(q.date, q.exerciseId, key, seats);
    if (!result.ok) { res.status(409).json({ ok: false, code: 'already', answer: result.answer }); return; }
    const why = typeof body.why === 'string' ? body.why.trim().slice(0, WHY_MAX) : '';
    const real = q.detail.real;
    logChoices([{
      at: result.answer.at,
      exerciseId: q.exerciseId,
      kind: q.detail.kind,
      quiz: `每日一題 ${q.date}`,
      seat: q.seat,
      by: key,
      platform: 'web',
      answer: choiceLabel(seats, q.assassin),
      why,
      real: choiceLabel(real, q.assassin),
      ...(real.length ? { sameAsReal: real.length === seats.length && real.every((s, i) => s === seats[i]) } : {}),
      aiPick: '',
      type: '作答',
    }]);
    res.json({ ok: true, answer: result.answer });
  } catch {
    console.error('[daily-quiz] /answer unexpected error');
    res.status(500).json({ ok: false, error: 'Failed to save the answer' });
  }
});

router.get('/reveal', revealLimit, async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const user = await resolveUser(req.headers.authorization);
    if (!user) { res.status(401).json({ ok: false, code: 'unauthorized', error: '請先登入' }); return; }
    const today = await loads.today();
    if (today.kind === 'loading' || today.kind === 'unavailable') {
      res.status(503).json({ ok: false, code: 'loading', error: '題目還在讀，請稍後再試' });
      return;
    }
    const q = today.kind === 'found' ? today.question : null;
    if (!q || !q.detail || req.query.exerciseId !== q.exerciseId) {
      res.status(409).json({ ok: false, code: 'stale', error: '題目換了，請重新整理' });
      return;
    }
    // 記憶體裡沒有 → 重讀存檔再看一次（剛換版、別台收的答案）；從來沒讀到過存檔 → 不知道答過沒，請他稍後再試。
    const store = answers();
    const key = webAnswerKey(user.uid);
    const answered = (): boolean => store.get(q.date, q.exerciseId, key) !== null;
    if (!answered() && !(await store.sync())) {
      res.status(503).json({ ok: false, code: 'loading', error: '暫時讀不到你的答案，請稍後再試' });
      return;
    }
    if (!answered()) { res.status(403).json({ ok: false, code: 'not-answered', error: '作答後才能看答案' }); return; }
    const body: EarlyAnswer = { exerciseId: q.exerciseId, real: q.detail.real, result: q.detail.realResult };
    res.json({ ok: true, ...body });
  } catch {
    console.error('[daily-quiz] /reveal unexpected error');
    res.status(500).json({ ok: false, error: 'Failed to load the answer' });
  }
});

export { router as dailyQuizRouter };
