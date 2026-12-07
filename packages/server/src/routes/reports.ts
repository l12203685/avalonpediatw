/**
 * 網站「回報與修正」頁的 API（站長 2026-11-19：「bug 修正可以直接呈現在百科網站上嗎? (留言功能)」）。
 *
 *   GET /api/reports   最近的百科回報（網站「問題回報」＋LINE／DC 的 /回報、/更正）與處理狀態、說明、連結
 *
 * 資料在 DC #同步閒聊（bot 貼的【百科回報…】與每日例行作業加的狀態行），伺服器用 DISCORD_BOT_TOKEN 讀、記憶體快取 5 分鐘
 * （services/reportBoard.ts）。不給暱稱、帳號或 DC 連結；內容的 @提及與「暱稱：…」換成 ○○。
 * 沒設 token（或 REPORTS_BOARD=off）→ 503 { ok: false, reports: [] }。每個 IP 每分鐘 30 次。log 只寫狀態碼。
 *
 * 留言板（MESSAGE_BOARD=on，services/messageBoard.ts；預設關）：GET 多回 board: true，清單多了核可過的提問與每一串的 replies；
 *   POST /api/reports/:code/replies  { message, name? }  回覆某一串（貼到 DC 同步閒聊＋LINE；核可的人按 ✅ 才上網站）
 * 關著時 POST 回 404。每個 IP 10 分鐘 5 次。
 */
import { Router, type IRouter, type Request, type Response } from 'express';
import { createHttpRateLimit } from '../middleware/rateLimit';
import { REPORTS_NOT_CONFIGURED, reportBoardService } from '../services/reportBoard';
import { messageBoardEnabled } from '../services/communityReports';
import { submitBoardReply } from '../services/messageBoardReply';

const router: IRouter = Router();
const readLimit = createHttpRateLimit(60_000, 30);
const replyLimit = createHttpRateLimit(10 * 60_000, 5);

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

const REPLY_ERROR_STATUS = { disabled: 404, bad_code: 400, empty: 400, not_found: 404, rate_limited: 429, unavailable: 503 } as const;

router.post('/:code/replies', replyLimit, async (req: Request, res: Response) => {
  if (!messageBoardEnabled()) {
    res.status(404).json({ ok: false, error: 'disabled' });
    return;
  }
  const { message, name } = (req.body ?? {}) as { message?: unknown; name?: unknown };
  try {
    const result = await submitBoardReply(
      { code: req.params.code, message: typeof message === 'string' ? message : '', name: typeof name === 'string' ? name : undefined, source: 'web' },
      { publicOnly: true },
    );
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
