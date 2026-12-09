/**
 * 網站「回報與修正」頁的 API（站長 2026-11-19：「bug 修正可以直接呈現在百科網站上嗎? (留言功能)」）。
 *
 *   GET /api/reports   最近的百科回報（網站「問題回報」＋LINE／DC 的 /回報、/更正）與處理狀態、說明、連結
 *
 * 資料在 DC #同步閒聊（bot 貼的【百科回報…】與每日例行作業加的狀態行），伺服器用 DISCORD_BOT_TOKEN 讀、記憶體快取 5 分鐘
 * （services/reportBoard.ts）。不給暱稱、帳號或 DC 連結；內容的 @提及與「暱稱：…」換成 ○○。
 * 沒設 token（或 REPORTS_BOARD=off）→ 503 { ok: false, reports: [] }。每個 IP 每分鐘 30 次。log 只寫狀態碼。
 *
 * 留言板（預設開、MESSAGE_BOARD=off 才關，services/messageBoard.ts）：GET 多回 board: true，清單多了提問（帶名字）與每一串的 replies（帶名字）；
 *   GET  /api/reports/board          { board }  留言板開了沒（不讀 DC；網站的表單用它決定要不要先請人登入）
 *   POST /api/reports/:code/replies  { message }  回覆某一串（貼到 DC 同步閒聊＋LINE，馬上公開；不用審核）。
 *     要登入（Authorization: Bearer；訪客不算）：沒登入 → 401。名字用登入的顯示名稱（對過玩家名單）。
 * 關著時 POST 回 404。每個 IP 10 分鐘 5 次。
 */
import { Router, type IRouter, type Request, type Response } from 'express';
import { createHttpRateLimit } from '../middleware/rateLimit';
import { REPORTS_NOT_CONFIGURED, reportBoardService } from '../services/reportBoard';
import { messageBoardEnabled } from '../services/communityReports';
import { submitBoardReply } from '../services/messageBoardReply';
import { boardAuthor, LOGIN_REQUIRED } from './feedback';

const router: IRouter = Router();
const readLimit = createHttpRateLimit(60_000, 30);
const replyLimit = createHttpRateLimit(10 * 60_000, 5);

router.get('/board', readLimit, (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json({ board: messageBoardEnabled() });
});

router.get('/', readLimit, async (_req: Request, res: Response) => {
  const service = reportBoardService();
  if (!service) {
    res.status(503).json({ ok: false, reports: [], error: REPORTS_NOT_CONFIGURED });
    return;
  }
  try {
    const load = await service.listReports();
    if (!load.ok) {
      res.status(load.status).json({ ok: false, reports: [], error: load.error });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({ ok: true, board: messageBoardEnabled(), reports: load.reports, fetchedAt: new Date(load.fetchedAt).toISOString(), stale: load.stale });
  } catch {
    console.error('[reports] list: unexpected error');
    res.status(500).json({ ok: false, reports: [], error: 'Failed to load reports' });
  }
});

const REPLY_ERROR_STATUS = { disabled: 404, bad_code: 400, empty: 400, name_required: 400, not_found: 404, rate_limited: 429, unavailable: 503 } as const;

router.post('/:code/replies', replyLimit, async (req: Request, res: Response) => {
  if (!messageBoardEnabled()) {
    res.status(404).json({ ok: false, error: 'disabled' });
    return;
  }
  const { message } = (req.body ?? {}) as { message?: unknown };
  try {
    const author = await boardAuthor(req.headers.authorization);
    if (!author) {
      res.status(401).json({ ok: false, error: LOGIN_REQUIRED, message: '請先登入再回覆（訪客不能留言）' });
      return;
    }
    const result = await submitBoardReply({ code: req.params.code, message: typeof message === 'string' ? message : '', name: author.name, source: 'web' });
    if (!result.ok) {
      res.status(REPLY_ERROR_STATUS[result.error]).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, code: result.code });
  } catch {
    console.error('[reports] reply: unexpected error');
    res.status(500).json({ ok: false, error: 'unavailable' });
  }
});

export { router as reportsRouter };
