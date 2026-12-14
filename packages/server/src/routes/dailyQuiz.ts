/**
 * 網站首頁的「每日一題」（玩家建議：「正在進行的每日一題能顯示在平台上」）。
 *
 *   GET /api/daily-quiz
 *     threads   今天 Threads／IG 那一題（問題、你是誰、題號、只到出題那一刻的牌譜連結、貼文連結）和昨天那一題的答案。
 *               站長 2026-12-14：每日一題改在 Threads／IG（聊天室不再固定出題，bots/simulation/dailyQuiz.ts）；
 *               跟群組裡 /每日一題 同一份（bots/dailyQuestion/commands.ts，記憶體放 10 分鐘）。讀不到 = null。
 *     其他欄位  Discord 開著的每日思考題（預設關掉，SIM_DAILY_QUIZ=on 才有）、最近公布的幾題、下一題幾點出。
 *
 * 不用登入、只讀。只給公開的內容：今天的題目沒有答案；沒有任何人的作答、聊天室與使用者代號（見 bots/simulation/dailyQuizPublic.ts）。
 * 模擬瓦沒開（SIM_COMMANDS_ENABLED 關掉）→ 聊天室的部分 enabled false、空清單。
 * 每個 IP 每分鐘 30 次；回應快取 30 秒。log 只寫狀態碼。
 */
import { Router, type IRouter, type Request, type Response } from 'express';
import { createHttpRateLimit } from '../middleware/rateLimit';
import { SIM_CONFIG } from '../bots/simulation/config';
import { ROLE_ZH } from '../bots/simulation/commands';
import { dailyQuizConfig } from '../bots/simulation/dailyQuiz';
import { getSimEngine } from '../bots/simulation';
import { assembleBoard } from '../bots/simulation/dailyQuizPublic';
import { loadDailyQuestion, loadYesterdayAnswer, seatName, type DailyQuestionLoad, type YesterdayLoad } from '../bots/dailyQuestion/commands';

/** 今天 Threads／IG 那一題（沒有答案）。 */
export interface ThreadsQuizToday {
  date: string;
  question: string | null;
  exerciseId: string;
  /** `3家`（第 10 位寫 0家）。 */
  seatLabel: string;
  roleLabel: string;
  /** 牌譜連結（只到出題那一刻）；網站上沒有這一局是 null。 */
  recordUrl: string | null;
  /** 貼文已經發出去、網址知道時才有。 */
  threadsUrl: string | null;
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
}

/** 等 Threads 那一題最多多久（讀不完就先回 null，背景繼續讀，下一次就有）。 */
const THREADS_WAIT_MS = 3000;

export function threadsQuizOf(today: DailyQuestionLoad, yesterday: YesterdayLoad): ThreadsQuiz {
  const q = today.kind === 'found' ? today.question : null;
  const a = yesterday.kind === 'found' ? yesterday.answer : null;
  return {
    pending: today.kind === 'loading' || today.kind === 'unavailable',
    today: q ? {
      date: q.date,
      question: q.question,
      exerciseId: q.exerciseId,
      seatLabel: seatName(q.seat),
      roleLabel: ROLE_ZH[q.role],
      recordUrl: q.recordUrl,
      threadsUrl: q.threadsUrl ?? null,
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

async function loadThreadsQuizDefault(): Promise<ThreadsQuiz> {
  // 兩個分開接：昨天的答案出錯不影響今天的題目。
  const [today, yesterday] = await Promise.all([
    loadDailyQuestion({}, THREADS_WAIT_MS).catch((): DailyQuestionLoad => ({ kind: 'unavailable' })),
    loadYesterdayAnswer({}, THREADS_WAIT_MS).catch((): YesterdayLoad => ({ kind: 'unavailable' })),
  ]);
  return threadsQuizOf(today, yesterday);
}

let loadThreadsQuiz: () => Promise<ThreadsQuiz> = loadThreadsQuizDefault;

/** 測試用：換掉讀 Threads 那一題的方法（null = 換回預設）。 */
export function __setThreadsQuizForTests(fn: (() => Promise<ThreadsQuiz>) | null): void {
  loadThreadsQuiz = fn ?? loadThreadsQuizDefault;
}

const router: IRouter = Router();
const readLimit = createHttpRateLimit(60_000, 30);

router.get('/', readLimit, async (_req: Request, res: Response) => {
  try {
    const cfg = dailyQuizConfig();
    const [board, threads] = await Promise.all([
      SIM_CONFIG.commandsEnabled
        ? getSimEngine().dailyQuizBoard(cfg)
        : Promise.resolve(assembleBoard({ cfg: { ...cfg, enabled: false }, now: Date.now(), restoring: false, open: [], revealed: [] })),
      loadThreadsQuiz().catch((): ThreadsQuiz => ({ today: null, yesterday: null, pending: true })),
    ]);
    // Threads 那一題還在讀／讀不到：不快取，下一次就拿得到。
    res.setHeader('Cache-Control', threads.pending ? 'no-store' : 'public, max-age=30');
    res.json({ ok: true, ...board, threads });
  } catch {
    console.error('[daily-quiz] unexpected error');
    res.status(500).json({ ok: false, error: 'Failed to load the daily quiz' });
  }
});

export { router as dailyQuizRouter };
