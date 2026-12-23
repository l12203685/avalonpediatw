/**
 * 出題學思考：每個人的「為什麼」HTTP 路由（`/api/spot-quiz/*`）。
 *
 * 端點：
 *   - `GET  /api/spot-quiz/next`              需登入且已核准玩家 ID：取下一題主動學習匿名局面
 *   - `POST /api/spot-quiz/answer`            需登入且已核准玩家 ID：送出決策、白名單思考標籤與選填理由文字
 *                                             （私人落盤含理由原文 ＋ 去個資寫入統一學習語料 `spot_quiz`）
 *   - `GET  /api/spot-quiz/me/stats`          需登入且已核准玩家 ID：個人作答數、動作分布與常用思考標籤
 *   - `GET  /api/spot-quiz/public/:knightId`  公開去個資：這位騎士看重的線索標籤統計與作答次數（絕不含理由原文或 uid／email）
 */

import { Router, type IRouter, type Request, type Response } from 'express';
import { createHttpRateLimit } from '../middleware/rateLimit';
import { requireStores } from '../middleware/requireStores';
import {
  resolveAuthenticatedKnightUser,
  type AuthenticatedKnightUser,
  type KnightAuthDeps,
} from '../services/knightAdminAuth';
import {
  getPlayerKnightsStore,
  type PlayerKnightRecord,
  type PlayerKnightsStore,
} from '../services/playerKnightsStore';
import {
  isValidQuizAction,
  REPLAY_QUIZ_ACTIONS,
  type ReplayQuizAction,
} from '../services/replayQuizService';
import {
  getSpotQuizService,
  type SpotQuizService,
} from '../services/spotQuizService';

export interface SpotQuizRouterDeps {
  service?: SpotQuizService;
  playerKnightsStore?: PlayerKnightsStore;
  auth?: KnightAuthDeps;
  disableRateLimit?: boolean;
}

export function createSpotQuizRouter(deps: SpotQuizRouterDeps = {}): IRouter {
  const router: IRouter = Router();
  const getService = (): SpotQuizService => deps.service ?? getSpotQuizService();
  const getKnightsStore = (): PlayerKnightsStore => deps.playerKnightsStore ?? getPlayerKnightsStore();

  const readLimiter = deps.disableRateLimit
    ? (_req: Request, _res: Response, next: () => void): void => next()
    : createHttpRateLimit(60 * 1000, 60);
  const writeLimiter = deps.disableRateLimit
    ? (_req: Request, _res: Response, next: () => void): void => next()
    : createHttpRateLimit(60 * 1000, 30);

  router.use(requireStores(getKnightsStore, () => getService().store));

  async function requireApprovedPlayer(
    req: Request,
    res: Response,
  ): Promise<{ user: AuthenticatedKnightUser; owned: PlayerKnightRecord } | null> {
    const user = await resolveAuthenticatedKnightUser(req.headers.authorization, deps.auth);
    if (!user) {
      res.status(401).json({ error: '請先登入正式帳號才能使用出題學思考', code: 'unauthorized' });
      return null;
    }
    const owned = getKnightsStore().getApprovedKnightByUid(user.uid);
    if (!owned) {
      res.status(403).json({
        error: '請先在「我的騎士」完成玩家 ID 認領並由站長核准，才能開始出題學思考',
        code: 'not_approved',
      });
      return null;
    }
    return { user, owned };
  }

  // ── GET /api/spot-quiz/next ──────────────────────────────────────────
  router.get('/next', readLimiter, async (req: Request, res: Response) => {
    const auth = await requireApprovedPlayer(req, res);
    if (!auth) return;

    let action: ReplayQuizAction | undefined;
    if (typeof req.query.action === 'string' && req.query.action.trim()) {
      const rawAction = req.query.action.trim();
      if (!isValidQuizAction(rawAction)) {
        res.status(400).json({
          error: `不認得的動作「${rawAction}」（只接受 ${REPLAY_QUIZ_ACTIONS.join('、')}）`,
          code: 'invalid_action',
        });
        return;
      }
      action = rawAction;
    }

    const result = await getService().getNextQuestion({
      playerId: auth.owned.playerId,
      knightId: auth.owned.knightId,
      action,
    });

    res.json({
      schema: 1,
      ...result,
    });
  });

  // ── POST /api/spot-quiz/answer ───────────────────────────────────────
  router.post('/answer', writeLimiter, async (req: Request, res: Response) => {
    const auth = await requireApprovedPlayer(req, res);
    if (!auth) return;

    const body = req.body as {
      questionId?: unknown;
      answer?: unknown;
      tags?: unknown;
      reason?: unknown;
    } | undefined;

    if (!body || typeof body.questionId !== 'string' || !body.questionId.trim()) {
      res.status(400).json({ error: '缺少題目 ID（questionId）', code: 'missing_question_id' });
      return;
    }

    const outcome = await getService().submitAnswer({
      playerId: auth.owned.playerId,
      knightId: auth.owned.knightId,
      uid: auth.user.uid,
      questionId: body.questionId.trim(),
      answer: body.answer,
      tags: body.tags,
      reason: body.reason,
    });

    if (!outcome.ok) {
      const status = outcome.code === 'question_not_found' ? 404 : 400;
      res.status(status).json({ error: outcome.error, code: outcome.code });
      return;
    }

    res.json({
      schema: 1,
      userAnswer: outcome.userAnswer,
      userAnswerLabel: outcome.userAnswerLabel,
      knightAnswer: outcome.knightAnswer,
      knightAnswerLabel: outcome.knightAnswerLabel,
      baikeAnswer: outcome.baikeAnswer,
      baikeAnswerLabel: outcome.baikeAnswerLabel,
      matchedKnight: outcome.matchedKnight,
      knightDisplayName: outcome.knightDisplayName,
      tags: outcome.tags,
      priorityKind: outcome.priorityKind,
      record: {
        id: outcome.record.id,
        questionId: outcome.record.questionId,
        seat: outcome.record.seat,
        role: outcome.record.role,
        action: outcome.record.action,
        matchedKnight: outcome.record.matchedKnight,
        tags: outcome.record.tags,
        ...(outcome.record.reason ? { reason: outcome.record.reason } : {}),
        answeredAt: outcome.record.answeredAt,
      },
      stats: outcome.stats,
    });
  });

  // ── GET /api/spot-quiz/me/stats ──────────────────────────────────────
  router.get('/me/stats', readLimiter, async (req: Request, res: Response) => {
    const auth = await requireApprovedPlayer(req, res);
    if (!auth) return;

    const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : undefined;
    const recentLimit = Number.isFinite(rawLimit) ? rawLimit : 15;

    const result = await getService().getMyStats({
      playerId: auth.owned.playerId,
      knightId: auth.owned.knightId,
      recentLimit,
    });

    res.json({
      schema: 1,
      ...result,
    });
  });

  // ── GET /api/spot-quiz/public/:knightId ──────────────────────────────
  // 公開去個資端點：只回傳整理後的思考標籤統計與作答次數，絕不含理由原文、uid、email 或對局 ID。
  router.get('/public/:knightId', readLimiter, async (req: Request, res: Response) => {
    const rawKnightId = (req.params.knightId || '').trim();
    if (!rawKnightId || rawKnightId.length > 64) {
      res.status(400).json({ error: '無效的騎士 ID', code: 'invalid_knight_id' });
      return;
    }

    const summary = await getService().getPublicSummary(rawKnightId);
    res.json({
      schema: 1,
      ...summary,
    });
  });

  return router;
}

export const spotQuizRouter: IRouter = createSpotQuizRouter();
