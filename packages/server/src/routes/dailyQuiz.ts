/**
 * 網站首頁的「每日一題」（玩家建議：「正在進行的每日一題能顯示在平台上」）。
 *
 *   GET /api/daily-quiz   目前開著的每日思考題（題型、題目內容、截止時間、怎麼作答）、最近公布的幾題（答案與牌譜連結）、下一題幾點出
 *
 * 不用登入、只讀。只給公開的內容：沒有答案、局號與題號（公布前）、任何人的作答、聊天室與使用者代號（見 bots/simulation/dailyQuizPublic.ts）。
 * 題目照 LINE／Discord 開題貼的那一局重新算，不改存檔格式。模擬瓦沒開（SIM_COMMANDS_ENABLED 關掉）→ enabled false、空清單。
 * 每個 IP 每分鐘 30 次；回應快取 30 秒。log 只寫狀態碼。
 */
import { Router, type IRouter, type Request, type Response } from 'express';
import { createHttpRateLimit } from '../middleware/rateLimit';
import { SIM_CONFIG } from '../bots/simulation/config';
import { dailyQuizConfig } from '../bots/simulation/dailyQuiz';
import { getSimEngine } from '../bots/simulation';
import { assembleBoard } from '../bots/simulation/dailyQuizPublic';

const router: IRouter = Router();
const readLimit = createHttpRateLimit(60_000, 30);

router.get('/', readLimit, async (_req: Request, res: Response) => {
  try {
    const cfg = dailyQuizConfig();
    const board = SIM_CONFIG.commandsEnabled
      ? await getSimEngine().dailyQuizBoard(cfg)
      : assembleBoard({ cfg: { ...cfg, enabled: false }, now: Date.now(), restoring: false, open: [], revealed: [] });
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({ ok: true, ...board });
  } catch {
    console.error('[daily-quiz] unexpected error');
    res.status(500).json({ ok: false, error: 'Failed to load the daily quiz' });
  }
});

export { router as dailyQuizRouter };
