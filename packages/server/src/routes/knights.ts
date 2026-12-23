/**
 * 統一 AI騎士（B2）HTTP 路由（`/api/knights/*`）。
 *
 * 端點：
 *   - `GET  /api/knights/public`              公開：所有已核准玩家騎士的第 2 層白名單開關與必要公開資訊（絕不洩漏 uid / email / 回饋原文）
 *   - `GET  /api/knights/knobs`               公開：白名單開關清單與預設值
 *   - `GET  /api/knights/fidelity`            公開：查詢指定玩家 ID／騎士的逐動作精準度（`docs/ai/gap/knight_fidelity.json`）
 *   - `GET  /api/knights/me`                  需登入：回傳自己的認領狀態、已核准騎士（第 1 層＋第 2 層＋改動紀錄＋精準度）、官方騎士清單與是否為站長
 *   - `POST /api/knights/claim`               需登入：送出「這個 ID 是我」認領申請（預設沒有衝突就直接核准；有衝突的進入 pending 等站長，
 *                                             這時在 Discord 管理員頻道貼「【騎士認領】N 筆待審」；沒存到回 503）
 *   - `POST /api/knights/me/adjust/validate`  需登入：檢查並預覽「用你自己的 AI 調整」貼回的 JSON（不寫入）
 *   - `PUT  /api/knights/me/adjust`           需登入且已核准：儲存第 2 層白名單調整與改動紀錄（含私人回饋）
 *   - `PUT  /api/knights/me/practice`         需登入且已核准：打開／關掉「用我的練習局訓練我的 AI騎士」（預設關；關掉＝清掉練習層）
 *   - `POST /api/knights/me/practice/refit`   需登入、已核准、已打開：「用我的練習局更新」（背景跑；每 6 小時一次，`services/practiceKnightTraining.ts`）
 *   - `PUT  /api/knights/me/lines`            需登入且已核准：存自己騎士的個性化發言（入場、任務成功／失敗、贏、輸；`services/knightLines.ts`）
 *   - `PUT  /api/knights/me/avatar`           需登入且已核准：上傳自己騎士的頭貼（128×128 JPEG，伺服器驗尺寸、去中繼資料；`services/knightAvatar.ts`）
 *   - `DELETE /api/knights/me/avatar`         需登入且已核准：移除自己騎士的頭貼
 *   - `GET  /api/knights/avatars`             公開：有頭貼的騎士清單（玩家 ID＋版本，不含任何帳號資料）
 *   - `GET  /api/knights/avatar/:playerId`    公開：頭貼圖檔（image/jpeg）
 *   - `DELETE /api/knights/admin/avatar/:playerId` 限站長：移除不適當的頭貼
 *   - `GET  /api/knights/me/self-games`       需登入：「讓我的 AI 打 10 局」的狀態（排隊／進行中／看完門檻）與保留著的局（只有自己的；`services/myKnightSelfGames.ts`）
 *   - `POST /api/knights/me/self-games`       需登入、已核准：開始一批 10 局（背景跑；上一批每一局都按過「這局看完了」才能按）
 *   - `GET  /api/knights/me/self-games/:id`   需登入：打開自己的一局（牌譜、玩家騎士每一步與理由、改過的步、看完了沒）
 *   - `POST /api/knights/me/self-games/:id/review` 需登入：改騎士的一步（我不會這樣＋我會怎麼做，寫進練習回報、只當驗證）或撤回（回到預設的像我）；
 *                                                 附上動作 → 開一條樹狀 if 世界線（從那一步換成這個動作接著打完）
 *   - `POST /api/knights/me/self-games/:id/viewed` 需登入：「這局看完了」（一局一次）
 *   - `GET  /api/knights/me/own-practice`     需登入：本人打完的練習局與每一局的「本人練習局對照」狀況（`services/myKnightOwnPractice.ts`）
 *   - `POST /api/knights/me/own-practice/:id/compare` 需登入、已核准：讓我的 AI騎士 對照這一局（背景跑，跟「打 10 局」同一個佇列）
 *   - `GET  /api/knights/me/own-practice/:id` 需登入：打開一局的對照（每個決策點：我的動作、AI 的動作與理由）
 *   - `POST /api/knights/me/own-practice/:id/mark` 需登入：不一樣的那一步標「AI 說得對」或「我是對的（附原因）」（寫進練習回報、只當驗證）
 *   - `GET  /api/knights/admin/claims`        限站長：列出全部認領申請（pending 優先）
 *   - `POST /api/knights/admin/claims/:id/review` 限站長：逐筆核准（approved）或退回（rejected）
 *   - `POST /api/knights/admin/claims/:id/revoke` 限站長：撤銷已核准的認領（騎士解除綁定、調整清掉）
 */

import { Router, type IRouter, type Request, type Response } from 'express';
import { DEFAULT_AGENT_TUNING } from '../ai/AgentTuning';
import { ARENA_KNOBS } from '../arena/knobs';
import { DEFAULT_KNIGHT_ID, listKnights, type Knight } from '../arena/knights';
import { createHttpRateLimit } from '../middleware/rateLimit';
import {
  resolveAuthenticatedKnightUser,
  resolveKnightAdminEmail,
  type AuthenticatedKnightUser,
  type KnightAuthDeps,
} from '../services/knightAdminAuth';
import { findKnightFidelity, type KnightFidelitySummary } from '../services/knightFidelity';
import { getKnightClaimAlert, type KnightClaimAlert } from '../services/knightClaimAlert';
import {
  AVATAR_SIZE,
  canonicalizeAvatarJpeg,
  decodeAvatarBase64,
  getAvatarStore,
  type AvatarStore,
} from '../services/knightAvatar';
import { LINE_MAX_CHARS, LINE_SLOTS, LINE_SLOT_LABELS, LINES_PER_SLOT_MAX } from '../services/knightLines';
import { practiceStatusOf, startPracticeRefit, type PracticeTrainingDeps } from '../services/practiceKnightTraining';
import {
  getMyKnightSelfGame,
  myKnightSelfStatus,
  markMyKnightSelfViewed,
  myKnightBranchStatus,
  reviewMyKnightSelf,
  startMyKnightSelfBatch,
  type MyKnightSelfDeps,
} from '../services/myKnightSelfGames';
import { myKnightUnviewedLines, seatKey, type PracticeGameRecord } from '../practice/PracticeHistoryStore';
import { myKnightFocus } from '../practice/myKnightFocus';
import { getOwnCompare, listOwnPractice, markOwnCompare, startOwnCompare } from '../services/myKnightOwnPractice';
import {
  getPlayerKnightsStore,
  normalizePlayerIdKey,
  RESIDUAL_ACTION_KEYS,
  summarizeAdjustDiff,
  validatePlayerKnightAdjust,
  type PlayerKnightsStore,
} from '../services/playerKnightsStore';

export interface KnobMeta {
  key: string;
  kind: 'number' | 'boolean';
  side: 'good' | 'evil' | 'assassin';
  min?: number;
  max?: number;
  defaultValue: number | boolean;
  zh: string;
  en: string;
  zhUp: string;
  zhDown: string;
}

export interface OfficialKnightOption {
  id: string;
  name: string;
  playerId: string;
  style: string;
}

export interface KnightsRouterDeps {
  store?: PlayerKnightsStore;
  /** 頭貼儲存（測試注入）。 */
  avatarStore?: AvatarStore;
  auth?: KnightAuthDeps;
  listKnights?: () => readonly Knight[];
  findFidelity?: (playerIdOrKnight: string) => KnightFidelitySummary | null;
  disableRateLimit?: boolean;
  /** 「用我的練習局更新」的依賴（測試注入）。 */
  practice?: Omit<PracticeTrainingDeps, 'store'>;
  /** 「讓我的 AI 打 10 局」的依賴（測試注入）。 */
  myKnightSelf?: Omit<MyKnightSelfDeps, 'store'>;
  /** 新認領存好後提醒站長（測試注入；預設 Discord 管理員頻道，services/knightClaimAlert.ts）。 */
  claimAlert?: KnightClaimAlert;
  /** 認領沒存到時的錯誤日誌（測試注入；預設 console.error）。 */
  claimLogger?: { error: (msg: string) => void };
}

/** 「我的 AI 打的局」→ 網站看的樣子（同練習局局後回顧的資料形狀，加上改過的步、看完了沒與樹狀 if 世界線的分支）。 */
export function myKnightGameView(rec: PracticeGameRecord): { trace: Record<string, unknown>; myKnight: Record<string, unknown> } {
  const info = rec.myKnight!;
  const focus = myKnightFocus(rec, info.scenario);
  return {
    trace: {
      roomId: rec.gameId,
      ownerId: seatKey(rec.humanSeat),
      winner: rec.winner,
      ...(rec.endReason ? { endReason: rec.endReason } : {}),
      seats: rec.seats,
      entries: rec.entries,
      canFlag: false,
      flagsLeft: 0,
      flaggedEntryIds: [],
      humanSeat: rec.humanSeat,
      endedAt: rec.endedAt,
      scoresheet: {
        voteHistory: rec.voteHistory,
        questHistory: rec.questHistory,
        ladyOfTheLakeHistory: rec.ladyOfTheLakeHistory,
        ...(rec.assassinTargetSeat ? { assassinTargetSeat: rec.assassinTargetSeat } : {}),
      },
    },
    myKnight: {
      batchId: info.batchId,
      index: info.index,
      batchSize: info.batchSize,
      knightName: info.knightName,
      knightSeat: info.knightSeat,
      // 回饋（改過的步、像我；沒有的步 = 預設「像我」）、「這局看完了」的時間、先看哪幾列（根局）。
      reviews: info.reviews,
      ...(focus ? { focus } : {}),
      ...(info.viewedAt ? { viewedAt: info.viewedAt } : {}),
      // 樹狀 if 世界線：分支的牌譜、步驟、改過的步、看完了沒。完整動作紀錄（actionLog）不送到網站。
      // 先看哪幾列照分支自己的牌譜對（可能在 spot 之前就分歧、沒再打到 → 不帶）。
      branches: (info.branches ?? []).map((b) => {
        const kept = myKnightFocus(b.line, info.scenario, seatKey(info.knightSeat));
        return { ...b, line: { ...b.line, actionLog: undefined }, ...(kept && kept.spots.length > 0 ? { focus: kept } : {}) };
      }),
      unviewed: myKnightUnviewedLines(rec).length,
    },
  };
}

export function buildKnobCatalog(): KnobMeta[] {
  return ARENA_KNOBS.map((k) => {
    const rawDefault = DEFAULT_AGENT_TUNING[k.key];
    const defaultValue = typeof rawDefault === 'boolean' || typeof rawDefault === 'number'
      ? rawDefault
      : k.kind === 'boolean' ? false : 0;
    return {
      key: k.key,
      kind: k.kind,
      side: k.side,
      ...(k.kind === 'number' ? { min: k.min, max: k.max } : {}),
      defaultValue,
      zh: k.zh,
      en: k.en,
      zhUp: k.zhUp,
      zhDown: k.zhDown,
    };
  });
}

/** 從官方騎士 `baseName`（`AI騎士_ED`）抽出玩家 ID（`ED`）。 */
export function extractPlayerIdFromKnight(knight: Knight): string | null {
  if (knight.id === DEFAULT_KNIGHT_ID) return null;
  const fromProfile = (knight.profile as { playerId?: unknown } | null)?.playerId;
  if (typeof fromProfile === 'string' && fromProfile.trim()) return fromProfile.trim();
  const stripped = knight.baseName.replace(/^AI騎士_/i, '').trim();
  return stripped || null;
}

export function findOfficialKnightByPlayerId(knights: readonly Knight[], playerId: string): Knight | null {
  const key = normalizePlayerIdKey(playerId);
  for (const k of knights) {
    const pid = extractPlayerIdFromKnight(k);
    if (pid && normalizePlayerIdKey(pid) === key) return k;
  }
  return null;
}

function officialKnightOptions(knights: readonly Knight[]): OfficialKnightOption[] {
  const out: OfficialKnightOption[] = [];
  for (const k of knights) {
    const pid = extractPlayerIdFromKnight(k);
    if (!pid) continue;
    out.push({
      id: k.id,
      name: k.baseName,
      playerId: pid,
      style: k.style,
    });
  }
  return out;
}

/** 將官方騎士第 1 層 profile 轉成給前端顯示／AI 提示用的精簡物件（不含龐大的 residual 權重矩陣）。 */
function summarizeLayer1Profile(knight: Knight | null): {
  id: string;
  name: string;
  style: string;
  fit: 'fitted' | 'none';
  hasResidual: boolean;
  overrides?: Record<string, number | boolean>;
  sides?: Record<string, Record<string, number | boolean>>;
  roles?: Record<string, Record<string, number | boolean>>;
} | null {
  if (!knight || !knight.profile) return null;
  const p = knight.profile;
  return {
    id: knight.id,
    name: knight.baseName,
    style: knight.style,
    fit: (p as { fit?: string }).fit === 'none' ? 'none' : 'fitted',
    hasResidual: Boolean(p.residual),
    ...(p.overrides ? { overrides: p.overrides as Record<string, number | boolean> } : {}),
    ...(p.sides ? { sides: p.sides as Record<string, Record<string, number | boolean>> } : {}),
    ...(p.roles ? { roles: p.roles as Record<string, Record<string, number | boolean>> } : {}),
  };
}

export function createKnightsRouter(deps: KnightsRouterDeps = {}): IRouter {
  const router: IRouter = Router();
  const getStore = (): PlayerKnightsStore => deps.store ?? getPlayerKnightsStore();
  const getAvatars = (): AvatarStore => deps.avatarStore ?? getAvatarStore();
  const getKnights = (): readonly Knight[] => (deps.listKnights ?? listKnights)();
  const getFidelity = (q: string): KnightFidelitySummary | null => (deps.findFidelity ?? findKnightFidelity)(q);
  const getClaimAlert = (): KnightClaimAlert => deps.claimAlert ?? getKnightClaimAlert();
  const claimLog = deps.claimLogger ?? { error: (m: string): void => console.error(m) };

  const publicLimiter = deps.disableRateLimit
    ? (_req: Request, _res: Response, next: () => void): void => next()
    : createHttpRateLimit(60 * 1000, 60);
  const writeLimiter = deps.disableRateLimit
    ? (_req: Request, _res: Response, next: () => void): void => next()
    : createHttpRateLimit(60 * 1000, 20);
  // 「我的 AI 打的局」改步驟、按「看完了」：一批 10 局、可能改很多步，所以比一般寫入寬。
  const reviewLimiter = deps.disableRateLimit
    ? (_req: Request, _res: Response, next: () => void): void => next()
    : createHttpRateLimit(60 * 1000, 120);
  const selfDeps = (): MyKnightSelfDeps => ({ ...deps.myKnightSelf, store: getStore() });

  // 頭貼圖檔有帶版本號的網址、瀏覽器會快取，一頁可能同時載好幾張，上限放寬一些。
  const imageLimiter = deps.disableRateLimit
    ? (_req: Request, _res: Response, next: () => void): void => next()
    : createHttpRateLimit(60 * 1000, 300);

  /** 目前這位騎士有頭貼的話回 `{ v }`（版本 = 更新時間）；擁有者換人以後舊頭貼不跟著走。 */
  function avatarInfoOf(playerId: string, ownerUid: string): { v: string } | null {
    const e = getAvatars().get(playerId);
    return e && e.ownerUid === ownerUid ? { v: e.updatedAt } : null;
  }

  async function requireUser(req: Request, res: Response): Promise<AuthenticatedKnightUser | null> {
    const user = await resolveAuthenticatedKnightUser(req.headers.authorization, deps.auth);
    if (!user) {
      res.status(401).json({ error: '請先登入正式帳號（訪客無法認領或調整騎士）', code: 'unauthorized' });
      return null;
    }
    return user;
  }

  async function requireAdmin(req: Request, res: Response): Promise<{ user: AuthenticatedKnightUser; adminEmail: string } | null> {
    const user = await requireUser(req, res);
    if (!user) return null;
    const adminEmail = await resolveKnightAdminEmail(user, deps.auth);
    if (!adminEmail) {
      res.status(403).json({ error: '此操作僅限站長使用', code: 'forbidden' });
      return null;
    }
    return { user, adminEmail };
  }

  // ── GET /api/knights/public ─────────────────────────────────────────
  // 公開資料：只含已核准騎士的白名單開關、必要公開資訊與官方騎士清單摘要。
  // 絕不洩漏 uid / ownerUid / email / note / feedback / history / pending 或 rejected 認領。
  router.get('/public', publicLimiter, async (_req: Request, res: Response) => {
    const store = getStore();
    await store.ready();
    const pub = store.getPublicPayload();
    const official = officialKnightOptions(getKnights()).map((k) => ({
      id: k.id,
      name: k.name,
      playerId: k.playerId,
      style: k.style,
    }));
    res.json({
      schema: pub.schema,
      updatedAt: pub.updatedAt,
      knights: pub.knights,
      officialKnights: official,
      residualActions: [...RESIDUAL_ACTION_KEYS],
    });
  });

  // ── GET /api/knights/knobs ──────────────────────────────────────────
  router.get('/knobs', publicLimiter, (_req: Request, res: Response) => {
    res.json({
      schema: 1,
      knobs: buildKnobCatalog(),
      residualActions: [...RESIDUAL_ACTION_KEYS],
    });
  });

  // ── GET /api/knights/fidelity ───────────────────────────────────────
  router.get('/fidelity', publicLimiter, (req: Request, res: Response) => {
    const raw = typeof req.query.playerId === 'string'
      ? req.query.playerId
      : typeof req.query.knight === 'string'
        ? req.query.knight
        : '';
    if (!raw.trim()) {
      res.status(400).json({ error: '請提供 playerId 或 knight 查詢參數' });
      return;
    }
    const fidelity = getFidelity(raw);
    res.json({ fidelity });
  });

  // ── GET /api/knights/me ─────────────────────────────────────────────
  router.get('/me', publicLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const store = getStore();
    await store.ready();
    await getAvatars().ready();

    const adminEmail = await resolveKnightAdminEmail(user, deps.auth);
    const claims = store.getClaimsByUid(user.uid).map((c) => ({
      id: c.id,
      playerId: c.playerId,
      knightId: c.knightId,
      ...(c.note ? { note: c.note } : {}),
      status: c.status,
      createdAt: c.createdAt,
      ...(c.reviewedAt ? { reviewedAt: c.reviewedAt } : {}),
      ...(c.reviewReason ? { reviewReason: c.reviewReason } : {}),
    }));

    const owned = store.getApprovedKnightByUid(user.uid);
    const allKnights = getKnights();
    const officialMatch = owned ? findOfficialKnightByPlayerId(allKnights, owned.playerId) : null;
    const fidelity = owned ? getFidelity(owned.playerId) : null;

    res.json({
      user: {
        uid: user.uid,
        displayName: user.displayName,
        isAdmin: adminEmail !== null,
      },
      claims,
      knight: owned
        ? {
            playerId: owned.playerId,
            knightId: owned.knightId ?? officialMatch?.id ?? null,
            displayName: officialMatch ? officialMatch.baseName : `AI騎士_${owned.playerId}`,
            layer1: summarizeLayer1Profile(officialMatch),
            adjust: owned.adjust,
            updatedAt: owned.updatedAt,
            history: [...owned.history].reverse().map((h) => ({
              id: h.id,
              at: h.at,
              source: h.source,
              ...(h.note ? { note: h.note } : {}),
              ...(h.feedback ? { feedback: h.feedback } : {}),
              summary: h.summary,
              adjust: h.adjust,
            })),
            practice: practiceStatusOf(owned, user.uid),
            lines: owned.lines ?? {},
            avatar: avatarInfoOf(owned.playerId, owned.ownerUid),
          }
        : null,
      lineRules: {
        slots: LINE_SLOTS.map((id) => ({ id, label: LINE_SLOT_LABELS[id] })),
        perSlotMax: LINES_PER_SLOT_MAX,
        maxChars: LINE_MAX_CHARS,
        avatarSize: AVATAR_SIZE,
      },
      fidelity,
      knobs: buildKnobCatalog(),
      residualActions: [...RESIDUAL_ACTION_KEYS],
      officialKnights: officialKnightOptions(allKnights),
    });
  });

  // ── POST /api/knights/claim ─────────────────────────────────────────
  router.post('/claim', writeLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const body = (req.body ?? {}) as { playerId?: unknown; note?: unknown };
    const rawPlayerId = typeof body.playerId === 'string' ? body.playerId : '';
    const officialMatch = rawPlayerId.trim() ? findOfficialKnightByPlayerId(getKnights(), rawPlayerId) : null;

    const store = getStore();
    const result = await store.submitClaim({
      uid: user.uid,
      displayName: user.displayName,
      playerId: rawPlayerId,
      knightId: officialMatch?.id ?? null,
      note: typeof body.note === 'string' ? body.note : undefined,
    });
    if (!result.ok && result.code === 'persist_failed') {
      // 沒存進騎士庫：回 503（以前回 201，玩家以為送出了、站長卻永遠看不到）。這行要留在 Render 日誌
      // （scripts/render_ops.py KEEP_LINE_RE 認得 "error"）；不寫玩家 ID、名字或帳號。
      claimLog.error('[player-knights] error: knight claim not saved to the knights store (persist_failed); replied 503');
      res.status(503).json({ error: result.error, code: result.code });
      return;
    }
    if (!result.ok) {
      const status = result.code === 'already_claimed' || result.code === 'duplicate_pending' || result.code === 'claim_in_flight' || result.code === 'user_already_has_knight' || result.code === 'already_owned'
        ? 409
        : result.code === 'unavailable' ? 503 : 400;
      res.status(status).json({ error: result.error, code: result.code });
      return;
    }
    // 留給站長看的（有爭議或關掉直接核准）才提醒（Discord 管理員頻道、只有筆數；不等它，失敗也不影響玩家）。
    if (result.data.status === 'pending') {
      void getClaimAlert().notify(store.pendingClaimCount() ?? 1).catch(() => undefined);
    }
    res.status(201).json({
      claim: {
        id: result.data.id,
        playerId: result.data.playerId,
        knightId: result.data.knightId,
        ...(result.data.note ? { note: result.data.note } : {}),
        status: result.data.status,
        createdAt: result.data.createdAt,
      },
    });
  });

  // ── POST /api/knights/me/adjust/validate ────────────────────────────
  router.post('/me/adjust/validate', writeLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const body = (req.body ?? {}) as { adjust?: unknown };
    const candidate = body.adjust !== undefined ? body.adjust : req.body;
    const result = validatePlayerKnightAdjust(candidate);
    const store = getStore();
    await store.ready();
    const owned = store.getApprovedKnightByUid(user.uid);
    const diffSummary = result.ok && result.adjust
      ? summarizeAdjustDiff(owned?.adjust, result.adjust)
      : null;

    res.json({
      ok: result.ok,
      errors: result.errors,
      warnings: result.warnings,
      adjust: result.adjust ?? null,
      diffSummary,
    });
  });

  // ── PUT /api/knights/me/adjust ──────────────────────────────────────
  router.put('/me/adjust', writeLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const body = (req.body ?? {}) as { adjust?: unknown; feedback?: unknown; source?: unknown };
    const store = getStore();
    const result = await store.saveAdjust({
      uid: user.uid,
      adjust: body.adjust,
      feedback: typeof body.feedback === 'string' ? body.feedback : undefined,
      source: typeof body.source === 'string' ? body.source : 'web',
    });
    if (!result.ok) {
      const status = result.code === 'not_approved' ? 403 : 400;
      res.status(status).json({ error: result.error, code: result.code });
      return;
    }
    res.json({
      ok: true,
      warnings: result.data.warnings,
      adjust: result.data.record.adjust,
      updatedAt: result.data.record.updatedAt,
      history: [...result.data.record.history].reverse().map((h) => ({
        id: h.id,
        at: h.at,
        source: h.source,
        ...(h.note ? { note: h.note } : {}),
        ...(h.feedback ? { feedback: h.feedback } : {}),
        summary: h.summary,
        adjust: h.adjust,
      })),
    });
  });

  // ── PUT /api/knights/me/practice ────────────────────────────────────
  // 打開／關掉「用我的練習局訓練我的 AI騎士」。只有騎士認領核准給這個帳號的人。
  router.put('/me/practice', writeLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const body = (req.body ?? {}) as { enabled?: unknown };
    if (typeof body.enabled !== 'boolean') {
      res.status(400).json({ error: 'enabled 要是 true 或 false', code: 'invalid_body' });
      return;
    }
    const store = getStore();
    const result = await store.setPracticeEnabled({ uid: user.uid, enabled: body.enabled });
    if (!result.ok) {
      res.status(result.code === 'not_approved' ? 403 : 400).json({ error: result.error, code: result.code });
      return;
    }
    res.json({ ok: true, practice: practiceStatusOf(result.data, user.uid) });
  });

  // ── POST /api/knights/me/practice/refit ─────────────────────────────
  // 「用我的練習局更新」：背景跑，馬上回 202；網站重新整理 /me 看結果。
  router.post('/me/practice/refit', writeLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const store = getStore();
    await store.ready();
    const { start } = startPracticeRefit(user.uid, { ...deps.practice, store });
    if (!start.ok) {
      const status = start.code === 'not_approved' ? 403
        : start.code === 'cooldown' || start.code === 'busy' || start.code === 'running' ? 429
          : start.code === 'unavailable' ? 503
            : 400;
      res.status(status).json({ error: start.error, code: start.code, ...(start.retryAt ? { retryAt: start.retryAt } : {}) });
      return;
    }
    res.status(202).json({ ok: true, practice: practiceStatusOf(store.getApprovedKnightByUid(user.uid), user.uid) });
  });

  // ── PUT /api/knights/me/lines ───────────────────────────────────────
  // 個性化發言：要改哪一隻騎士完全由伺服器從登入帳號查（不收 playerId 參數），非擁有者（沒認領、待審、被退回）一律 403。
  router.put('/me/lines', writeLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const body = (req.body ?? {}) as { lines?: unknown };
    const store = getStore();
    const result = await store.saveLines({ uid: user.uid, lines: body.lines });
    if (!result.ok) {
      res.status(result.code === 'not_approved' ? 403 : 400).json({ error: result.error, code: result.code });
      return;
    }
    res.json({ ok: true, lines: result.data.lines ?? {}, updatedAt: result.data.updatedAt });
  });

  // ── PUT /api/knights/me/avatar ──────────────────────────────────────
  router.put('/me/avatar', writeLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const store = getStore();
    await store.ready();
    const owned = store.getApprovedKnightByUid(user.uid);
    if (!owned) {
      res.status(403).json({ error: '請先完成玩家 ID 認領並由站長核准，才能設定自己騎士的頭貼', code: 'not_approved' });
      return;
    }
    const raw = decodeAvatarBase64((req.body as { image?: unknown } | undefined)?.image);
    if (!raw) {
      res.status(400).json({ error: '沒有收到圖片，或圖片太大（原圖請小於 1 MB，網頁會自動縮小）', code: 'invalid_image' });
      return;
    }
    const checked = canonicalizeAvatarJpeg(raw);
    if (!checked.ok) {
      res.status(400).json({ error: checked.error, code: 'invalid_image' });
      return;
    }
    const entry = await getAvatars().set(owned.playerId, owned.ownerUid, checked.jpeg);
    res.json({ ok: true, avatar: { v: entry.updatedAt } });
  });

  // ── DELETE /api/knights/me/avatar ───────────────────────────────────
  router.delete('/me/avatar', writeLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    const store = getStore();
    await store.ready();
    const owned = store.getApprovedKnightByUid(user.uid);
    if (!owned) {
      res.status(403).json({ error: '這個帳號沒有已核准的騎士', code: 'not_approved' });
      return;
    }
    await getAvatars().remove(owned.playerId, owned.ownerUid);
    res.json({ ok: true, avatar: null });
  });

  // ── GET /api/knights/avatars ────────────────────────────────────────
  router.get('/avatars', publicLimiter, async (_req: Request, res: Response) => {
    const store = getStore();
    await store.ready();
    await getAvatars().ready();
    const avatars = getAvatars().list()
      .filter(({ entry }) => store.getKnightByPlayerId(entry.playerId)?.ownerUid === entry.ownerUid)
      .map(({ entry }) => ({ playerId: entry.playerId, v: entry.updatedAt }))
      .sort((a, b) => a.playerId.localeCompare(b.playerId, 'zh-Hant'));
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ schema: 1, avatars });
  });

  // ── GET /api/knights/avatar/:playerId ───────────────────────────────
  router.get('/avatar/:playerId', imageLimiter, async (req: Request, res: Response) => {
    const store = getStore();
    await store.ready();
    await getAvatars().ready();
    const entry = getAvatars().get(String(req.params.playerId ?? ''));
    if (!entry || store.getKnightByPlayerId(entry.playerId)?.ownerUid !== entry.ownerUid || !entry.jpegBase64) {
      res.status(404).json({ error: '沒有頭貼', code: 'not_found' });
      return;
    }
    res.set({
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'public, max-age=86400',
      ETag: `"${entry.updatedAt}"`,
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(Buffer.from(entry.jpegBase64, 'base64'));
  });

  // ── DELETE /api/knights/admin/avatar/:playerId ──────────────────────
  router.delete('/admin/avatar/:playerId', writeLimiter, async (req: Request, res: Response) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const avatars = getAvatars();
    await avatars.ready();
    const entry = avatars.get(String(req.params.playerId ?? ''));
    if (!entry) {
      res.status(404).json({ error: '這位騎士沒有頭貼', code: 'not_found' });
      return;
    }
    await avatars.remove(entry.playerId, entry.ownerUid);
    res.json({ ok: true });
  });

  // ── GET /api/knights/me/self-games ──────────────────────────────────
  // 「讓我的 AI 打 10 局」：狀態、看完門檻、保留著的局（只有自己的）。
  router.get('/me/self-games', publicLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    await getStore().ready();
    try {
      res.json(await myKnightSelfStatus(user.uid, selfDeps()));
    } catch (err) {
      console.warn(`[my-knight-self] status failed (${err instanceof Error ? err.name : 'unknown'})`);
      res.status(503).json({ error: '讀取失敗，請稍後再試', code: 'unavailable' });
    }
  });

  // ── POST /api/knights/me/self-games ─────────────────────────────────
  // 開始一批 10 局（背景跑，馬上回 202）。上一批還有局沒按「這局看完了」→ 409。
  router.post('/me/self-games', writeLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    await getStore().ready();
    try {
      const start = await startMyKnightSelfBatch(user.uid, selfDeps());
      if (!start.ok) {
        const status = start.code === 'not_approved' ? 403
          : start.code === 'unconfirmed' || start.code === 'running' ? 409
            : start.code === 'queue_full' ? 429
              : start.code === 'unavailable' ? 503
                : 400;
        res.status(status).json({ error: start.error, code: start.code, ...(start.pending !== undefined ? { pending: start.pending } : {}) });
        return;
      }
      res.status(202).json({ ok: true, status: await myKnightSelfStatus(user.uid, selfDeps()) });
    } catch (err) {
      console.warn(`[my-knight-self] start failed (${err instanceof Error ? err.name : 'unknown'})`);
      res.status(503).json({ error: '沒有開始，請稍後再試', code: 'unavailable' });
    }
  });

  // ── GET /api/knights/me/self-games/:gameId ──────────────────────────
  router.get('/me/self-games/:gameId', publicLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const rec = await getMyKnightSelfGame(user.uid, req.params.gameId, selfDeps());
      if (!rec) {
        res.status(404).json({ error: '找不到這一局', code: 'not_found' });
        return;
      }
      const view = myKnightGameView(rec);
      const status = myKnightBranchStatus(user.uid, rec.gameId);
      // 還在排隊或打的分支也算沒看完（跟門檻、「看完了」回傳的 unviewed 一致）。
      res.json({ ...view, myKnight: { ...view.myKnight, ...status, unviewed: myKnightUnviewedLines(rec).length + status.branchJobs.length } });
    } catch (err) {
      console.warn(`[my-knight-self] get failed (${err instanceof Error ? err.name : 'unknown'})`);
      res.status(503).json({ error: '讀取失敗，請稍後再試', code: 'unavailable' });
    }
  });

  // ── POST /api/knights/me/self-games/:gameId/review ──────────────────
  router.post('/me/self-games/:gameId/review', reviewLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const result = await reviewMyKnightSelf(user.uid, req.params.gameId, (req.body ?? {}) as Record<string, unknown>, selfDeps());
      if (!result.ok) {
        res.status(result.code === 'not_found' ? 404 : result.code === 'unavailable' ? 503 : 400).json({ error: result.error, code: result.code });
        return;
      }
      res.json(result);
    } catch (err) {
      console.warn(`[my-knight-self] review failed (${err instanceof Error ? err.name : 'unknown'})`);
      res.status(503).json({ error: '沒有存成功，請稍後再試', code: 'unavailable' });
    }
  });

  // ── POST /api/knights/me/self-games/:gameId/viewed ──────────────────
  router.post('/me/self-games/:gameId/viewed', reviewLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const result = await markMyKnightSelfViewed(user.uid, req.params.gameId, (req.body ?? {}) as Record<string, unknown>, selfDeps());
      if (!result.ok) {
        res.status(result.code === 'not_found' ? 404 : result.code === 'unavailable' ? 503 : 400).json({ error: result.error, code: result.code });
        return;
      }
      res.json(result);
    } catch (err) {
      console.warn(`[my-knight-self] viewed failed (${err instanceof Error ? err.name : 'unknown'})`);
      res.status(503).json({ error: '沒有存成功，請稍後再試', code: 'unavailable' });
    }
  });

  // ── GET /api/knights/me/own-practice ────────────────────────────────
  // 本人練習局對照：本人打完的練習局與對照狀況（只有自己的）。
  router.get('/me/own-practice', publicLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    await getStore().ready();
    try {
      res.json(await listOwnPractice(user.uid, selfDeps()));
    } catch (err) {
      console.warn(`[my-knight-own] list failed (${err instanceof Error ? err.name : 'unknown'})`);
      res.status(503).json({ error: '讀取失敗，請稍後再試', code: 'unavailable' });
    }
  });

  // ── POST /api/knights/me/own-practice/:gameId/compare ───────────────
  router.post('/me/own-practice/:gameId/compare', writeLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    await getStore().ready();
    try {
      const start = await startOwnCompare(user.uid, req.params.gameId, selfDeps());
      if (!start.ok) {
        const status = start.code === 'not_approved' ? 403
          : start.code === 'not_found' ? 404
            : start.code === 'running' ? 409
              : start.code === 'queue_full' ? 429
                : start.code === 'unavailable' ? 503
                  : 400;
        res.status(status).json({ error: start.error, code: start.code });
        return;
      }
      res.status(202).json(start);
    } catch (err) {
      console.warn(`[my-knight-own] start failed (${err instanceof Error ? err.name : 'unknown'})`);
      res.status(503).json({ error: '沒有開始，請稍後再試', code: 'unavailable' });
    }
  });

  // ── GET /api/knights/me/own-practice/:gameId ────────────────────────
  router.get('/me/own-practice/:gameId', publicLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const view = await getOwnCompare(user.uid, req.params.gameId, selfDeps());
      if (!view) {
        res.status(404).json({ error: '找不到這一局', code: 'not_found' });
        return;
      }
      res.json(view);
    } catch (err) {
      console.warn(`[my-knight-own] get failed (${err instanceof Error ? err.name : 'unknown'})`);
      res.status(503).json({ error: '讀取失敗，請稍後再試', code: 'unavailable' });
    }
  });

  // ── POST /api/knights/me/own-practice/:gameId/mark ──────────────────
  router.post('/me/own-practice/:gameId/mark', reviewLimiter, async (req: Request, res: Response) => {
    const user = await requireUser(req, res);
    if (!user) return;
    try {
      const result = await markOwnCompare(user.uid, req.params.gameId, (req.body ?? {}) as Record<string, unknown>, selfDeps());
      if (!result.ok) {
        res.status(result.code === 'not_found' ? 404 : result.code === 'unavailable' ? 503 : 400).json({ error: result.error, code: result.code });
        return;
      }
      res.json(result);
    } catch (err) {
      console.warn(`[my-knight-own] mark failed (${err instanceof Error ? err.name : 'unknown'})`);
      res.status(503).json({ error: '沒有存成功，請稍後再試', code: 'unavailable' });
    }
  });

  // ── GET /api/knights/admin/claims ───────────────────────────────────
  router.get('/admin/claims', publicLimiter, async (req: Request, res: Response) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const store = getStore();
    await store.ready();
    const claims = store.getAllClaims().map((c) => ({
      id: c.id,
      uid: c.uid,
      displayName: c.displayName,
      playerId: c.playerId,
      knightId: c.knightId,
      ...(c.note ? { note: c.note } : {}),
      status: c.status,
      createdAt: c.createdAt,
      ...(c.reviewedAt ? { reviewedAt: c.reviewedAt } : {}),
      ...(c.reviewedBy ? { reviewedBy: c.reviewedBy } : {}),
      ...(c.reviewReason ? { reviewReason: c.reviewReason } : {}),
    }));
    res.json({ claims });
  });

  // ── POST /api/knights/admin/claims/:claimId/review ──────────────────
  router.post('/admin/claims/:claimId/review', writeLimiter, async (req: Request, res: Response) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const claimId = req.params.claimId;
    const body = (req.body ?? {}) as { decision?: unknown; reason?: unknown };
    if (body.decision !== 'approved' && body.decision !== 'rejected') {
      res.status(400).json({ error: 'decision 必須是 approved 或 rejected', code: 'invalid_decision' });
      return;
    }
    const store = getStore();
    const knights = getKnights();
    const result = await store.reviewClaim({
      claimId,
      decision: body.decision,
      adminEmail: admin.adminEmail,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
      resolveKnightId: (pid) => findOfficialKnightByPlayerId(knights, pid)?.id ?? null,
    });
    if (!result.ok) {
      const status = result.code === 'not_found' ? 404 : result.code === 'already_reviewed' || result.code === 'already_claimed' || result.code === 'user_already_has_knight' ? 409 : 400;
      res.status(status).json({ error: result.error, code: result.code });
      return;
    }
    res.json({ claim: result.data });
  });

  // ── POST /api/knights/admin/claims/:claimId/revoke ──────────────────
  router.post('/admin/claims/:claimId/revoke', writeLimiter, async (req: Request, res: Response) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const body = (req.body ?? {}) as { reason?: unknown };
    const result = await getStore().revokeClaim({
      claimId: req.params.claimId,
      adminEmail: admin.adminEmail,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
    });
    if (!result.ok) {
      const status = result.code === 'not_found' ? 404 : result.code === 'not_approved' ? 409 : 400;
      res.status(status).json({ error: result.error, code: result.code });
      return;
    }
    // 被撤銷的帳號上傳的頭貼一起拿掉（同一個帳號之後重新核准也不會再冒出來）。
    const avatars = getAvatars();
    await avatars.ready();
    if (avatars.get(result.data.playerId)?.ownerUid === result.data.uid) await avatars.remove(result.data.playerId, result.data.uid);
    res.json({ claim: result.data });
  });

  return router;
}

export const knightsRouter: IRouter = createKnightsRouter();
