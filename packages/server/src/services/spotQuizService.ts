/**
 * 出題學思考：每個人的「為什麼」（docs/ai/CLAUDE_TO_GEMINI_HANDOFF_20261127.md 第 4.6 節）。
 *
 * 與第 4.3 節重玩測驗共用匿名出題引擎（`replayQuizService.ts`），面向所有「已登入且有核准玩家 ID」的玩家：
 *   1. 全匿名局面：公開紀錄＋該座位當時角色視野，所有玩家名稱替換為 `1家`～`9家`、`0家`，
 *      絕不在題目 payload 洩漏玩家名字、對局 ID、日期或真實結果。
 *   2. 主動學習挑題排序：優先挑選「高分歧／低把握度」局面（該玩家騎士與預設百科AI 或參考騎士意見分歧、
 *      或關鍵洗尾／兩紅聽牌／湖中／刺殺局），其次挑選自己的舊局重玩。
 *   3. 隱私嚴格分層：
 *      - 私人儲存（沿用 `GitHubJsonFile` + `GITHUB_ACCOUNTS_*` 寫入 `bot-state/spot-quiz.json`，不新增環境變數）：
 *        保留 `reason` 理由原文、`uid`、`tags` 與對比結果。
 *      - 統一學習語料（`aiLearningCorpus`，來源 `spot_quiz`）：只寫入去個資後的結構化決策＋白名單標籤，
 *        絕不寫入理由原文、uid、email 或玩家名字。
 *      - 公開端點（`GET /api/spot-quiz/public/:knightId`）：只回傳整理後的思考標籤統計與作答次數，
 *        絕不暴露理由原文、uid、email 或對局 ID。
 */

import { randomBytes } from 'crypto';
import type { Role } from '@avalon/shared';
import { BOT_GAME_CATEGORY } from '@avalon/shared/stats';
import type { ConceptStateRepoConfig } from '../bots/conceptDaily/config';
import { GitHubJsonFile } from '../bots/conceptDaily/store';
import { replayGameFromDataset } from '../ai/benchmark/datasetReplay';
import { seatId, seatOfId } from '../ai/benchmark/replayObservation';
import type { Camp } from '../ai/benchmark/sheetsReplay';
import {
  createKnightAgent,
  DEFAULT_KNIGHT_ID,
  DEFAULT_KNIGHT_NAME,
  getKnight,
  listKnights,
  resolveKnightRef,
} from '../arena/knights';
import {
  buildCorpusFromSpotQuiz,
  recordLearningCorpus,
  type LearningCorpusAction,
  type LearningCorpusPhase,
  type LearningCorpusRecord,
  type LearningCorpusWriteResult,
} from './aiLearningCorpus';
import { normalizePlayerIdKey } from './playerKnightsStore';
import {
  extractDecisionItemsForSeat,
  formatAnswerLabel,
  isGameOlderThanDays,
  isValidQuizAction,
  loadDefaultGamesDataset,
  REPLAY_QUIZ_ACTIONS,
  REPLAY_QUIZ_MIN_AGE_DAYS,
  resolvePlayerIndicesInDataset,
  sanitizeOptionalReason,
  seatLabel,
  validateAndCompareAnswer,
  type InternalQuizItem,
  type ReplayQuizAction,
  type ReplayQuizAnswerValue,
  type ReplayQuizDataset,
  type ReplayQuizQuestion,
} from './replayQuizService';

export const SPOT_QUIZ_VERSION = 1;
export const SPOT_QUIZ_PATH = 'bot-state/spot-quiz.json';
export const SPOT_QUIZ_MAX_TAGS = 5;

/** 結構化思考標籤白名單（嚴格白名單確保公開統計絕不洩漏個資或自由輸入原文）。 */
export const SPOT_QUIZ_TAGS = [
  '首局不帶自己',
  '外白洗尾',
  '湖中照實',
  '防刺殺藏身份',
  '兩紅聽牌',
  '讀票找紅',
  '跳車保藍',
  '帶隊驗人',
  '壓尾強制隊',
  '紅方疊隊',
  '紅方假湖',
  '保梅林視角',
] as const;

export type SpotQuizTag = typeof SPOT_QUIZ_TAGS[number];

const SPOT_QUIZ_TAG_SET = new Set<string>(SPOT_QUIZ_TAGS);

export type SpotQuizPriorityKind = 'disagreement' | 'critical' | 'own_replay' | 'general';

export const SPOT_PRIORITY_LABELS: Record<SpotQuizPriorityKind, string> = {
  disagreement: '騎士意見分歧（主動學習優先）',
  critical: '關鍵洗尾／湖中／刺殺局',
  own_replay: '舊局重玩',
  general: '歷史局面練習',
};

export interface SpotQuizCandidate {
  item: InternalQuizItem;
  isOwnGame: boolean;
  isOldReplay: boolean;
  priorityScore: number;
  priorityKind: SpotQuizPriorityKind;
  knightAnswer: ReplayQuizAnswerValue | null;
  baikeAnswer: ReplayQuizAnswerValue | null;
}

export interface SpotQuizAnswerRecord {
  id: string;
  questionId: string;
  gameId: string;
  gameDate: string;
  playerId: string;
  knightId: string | null;
  uid: string;
  seat: number;
  role: Role;
  action: ReplayQuizAction;
  userAnswer: ReplayQuizAnswerValue;
  knightAnswer: ReplayQuizAnswerValue | null;
  matchedKnight: boolean | null;
  tags: SpotQuizTag[];
  /** 私人理由原文：只存私人儲存，絕不寫入統一語料或公開端點。 */
  reason?: string;
  priorityKind: SpotQuizPriorityKind;
  answeredAt: string;
}

export interface SpotQuizState {
  version: number;
  updatedAt: string;
  answers: SpotQuizAnswerRecord[];
}

export interface SpotQuizTagStat {
  tag: SpotQuizTag;
  count: number;
  ratio: number;
}

export interface SpotQuizPersonalStats {
  totalAnswered: number;
  knightAgreed: number;
  knightCompared: number;
  knightAgreementRate: number | null;
  byAction: Record<ReplayQuizAction, number>;
  topTags: SpotQuizTagStat[];
}

/** 公開端點 `/api/spot-quiz/public/:knightId` 回傳結構（絕不含理由原文、uid、email 或對局 ID）。 */
export interface PublicSpotQuizSummary {
  knightId: string;
  totalAnswers: number;
  byAction: Record<ReplayQuizAction, number>;
  topTags: SpotQuizTagStat[];
  updatedAt: string | null;
}

export interface SpotQuizSubmitSuccess {
  ok: true;
  record: SpotQuizAnswerRecord;
  userAnswer: ReplayQuizAnswerValue;
  userAnswerLabel: string;
  knightAnswer: ReplayQuizAnswerValue | null;
  knightAnswerLabel: string | null;
  baikeAnswer: ReplayQuizAnswerValue | null;
  baikeAnswerLabel: string | null;
  matchedKnight: boolean | null;
  knightDisplayName: string;
  tags: SpotQuizTag[];
  priorityKind: SpotQuizPriorityKind;
  stats: SpotQuizPersonalStats;
}

export type SpotQuizSubmitOutcome =
  | SpotQuizSubmitSuccess
  | { ok: false; code: string; error: string };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 驗證並正規化白名單思考標籤。 */
export function sanitizeSpotTags(raw: unknown): { ok: true; tags: SpotQuizTag[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, tags: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, error: '思考標籤必須是陣列' };
  }
  const seen = new Set<SpotQuizTag>();
  for (const entry of raw) {
    if (typeof entry !== 'string') {
      return { ok: false, error: '思考標籤必須是文字' };
    }
    const trimmed = entry.trim();
    if (!trimmed) continue;
    if (!SPOT_QUIZ_TAG_SET.has(trimmed)) {
      return { ok: false, error: `不認得的思考標籤「${trimmed}」` };
    }
    seen.add(trimmed as SpotQuizTag);
    if (seen.size > SPOT_QUIZ_MAX_TAGS) {
      return { ok: false, error: `每題最多選擇 ${SPOT_QUIZ_MAX_TAGS} 個思考標籤` };
    }
  }
  return { ok: true, tags: [...seen] };
}

/** 比對兩個決策答案是否相同。 */
export function quizAnswersEqual(
  action: ReplayQuizAction,
  a: ReplayQuizAnswerValue | null | undefined,
  b: ReplayQuizAnswerValue | null | undefined,
): boolean {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (action === 'team') {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    const sa = [...a].sort((x, y) => x - y);
    const sb = [...b].sort((x, y) => x - y);
    return sa.every((v, i) => v === sb[i]);
  }
  return a === b;
}

/** 使用指定 AI 騎士（含開關與殘差層）對匿名局面做即時推論，供主動學習分歧偵測與作答後對比使用。 */
export function predictKnightDecision(
  item: InternalQuizItem,
  knightId: string | null | undefined,
): ReplayQuizAnswerValue | null {
  const obs = item.observation;
  if (!obs) return null;
  const { question } = item;
  try {
    const agent = createKnightAgent(
      seatId(question.mySeat),
      knightId ?? DEFAULT_KNIGHT_ID,
      question.myRole,
      question.myTeam,
    );
    switch (question.action) {
      case 'team': {
        const act = agent.act(obs);
        if (act.type !== 'team_select') return null;
        return act.teamIds.map(seatOfId).sort((a, b) => a - b);
      }
      case 'vote': {
        const act = agent.act(obs);
        if (act.type !== 'team_vote') return null;
        return Boolean(act.vote);
      }
      case 'lakeTarget': {
        const validIds = (question.validTargetSeats ?? []).map(seatId);
        const picked = agent.pickLakeTarget(obs, validIds.length > 0 ? validIds : undefined);
        const seat = seatOfId(picked);
        return Number.isInteger(seat) && seat >= 1 ? seat : null;
      }
      case 'lakeClaim': {
        if (typeof question.inspectedTargetSeat !== 'number') return null;
        const claim = agent.declareLake(obs, seatId(question.inspectedTargetSeat), question.inspectedResult);
        if (claim === 'good' || claim === 'evil') return claim;
        return question.inspectedResult ?? null;
      }
      case 'assassinate': {
        const act = agent.act(obs);
        if (act.type !== 'assassinate') return null;
        const seat = seatOfId(act.targetId);
        return Number.isInteger(seat) && seat >= 1 ? seat : null;
      }
    }
  } catch {
    return null;
  }
}

export type KnightPredictor = (
  item: InternalQuizItem,
  knightId: string | null | undefined,
) => ReplayQuizAnswerValue | null;

/** 判斷局面是否屬於關鍵洗尾／兩紅聽牌／湖中／刺殺局。 */
export function isCriticalSpotQuestion(q: ReplayQuizQuestion): boolean {
  if (q.action === 'assassinate' || q.action === 'lakeTarget' || q.action === 'lakeClaim') {
    return true;
  }
  const fails = q.questHistory.filter((x) => x.result === 'fail').length;
  const successes = q.questHistory.filter((x) => x.result === 'success').length;
  if (fails >= 2 || successes >= 2) return true;
  if (q.currentRound >= 3 && (q.currentAttempt ?? 1) >= 3) return true;
  if ((q.currentAttempt ?? 1) >= 4) return true;
  return false;
}

/** 為主動學習計算候選題目的優先分數與分類。 */
export function scoreSpotCandidate(params: {
  item: InternalQuizItem;
  knightId: string | null;
  referenceKnightId?: string | null;
  isOwnGame: boolean;
  isOldReplay: boolean;
  predictor?: KnightPredictor;
}): SpotQuizCandidate {
  const predictor = params.predictor ?? predictKnightDecision;
  const { item, knightId, isOwnGame, isOldReplay } = params;
  const q = item.question;

  const targetKnightId = knightId || DEFAULT_KNIGHT_ID;
  const knightAnswer = predictor(item, targetKnightId);
  const baikeAnswer = targetKnightId === DEFAULT_KNIGHT_ID
    ? knightAnswer
    : predictor(item, DEFAULT_KNIGHT_ID);

  // 若玩家尚無專屬騎士（即使用百科預設），改與參考官方騎士比較分歧度
  let hasDisagreement = false;
  if (targetKnightId !== DEFAULT_KNIGHT_ID) {
    if (knightAnswer !== null && baikeAnswer !== null && !quizAnswersEqual(q.action, knightAnswer, baikeAnswer)) {
      hasDisagreement = true;
    }
  } else if (params.referenceKnightId && params.referenceKnightId !== DEFAULT_KNIGHT_ID) {
    const peerAnswer = predictor(item, params.referenceKnightId);
    if (knightAnswer !== null && peerAnswer !== null && !quizAnswersEqual(q.action, knightAnswer, peerAnswer)) {
      hasDisagreement = true;
    }
  }

  let score = 0;
  if (hasDisagreement) score += 50;

  if (q.action === 'assassinate') score += 35;
  else if (q.action === 'lakeTarget' || q.action === 'lakeClaim') score += 25;
  else if (q.action === 'team') score += 10;

  const critical = isCriticalSpotQuestion(q);
  if (critical) score += 20;

  if (isOwnGame && isOldReplay) score += 15;
  else if (isOwnGame) score += 6;

  let priorityKind: SpotQuizPriorityKind = 'general';
  if (hasDisagreement) priorityKind = 'disagreement';
  else if (critical) priorityKind = 'critical';
  else if (isOwnGame && isOldReplay) priorityKind = 'own_replay';

  return {
    item,
    isOwnGame,
    isOldReplay,
    priorityScore: score,
    priorityKind,
    knightAnswer,
    baikeAnswer,
  };
}

const MAX_OWN_GAMES = 35;
const MAX_FALLBACK_GAMES = 25;
const MAX_SCORED_CANDIDATES = 160;

/** 從歷史對局資料集建立某位玩家的匿名出題池，並依主動學習優先度排序。 */
export function buildSpotQuizPool(params: {
  dataset: ReplayQuizDataset;
  playerId: string;
  knightId: string | null;
  now?: Date;
  predictor?: KnightPredictor;
  referenceKnightId?: string | null;
}): SpotQuizCandidate[] {
  const { dataset, playerId, knightId } = params;
  const now = params.now ?? new Date();
  const catAt = dataset.fields.indexOf('cat');
  const seatsAt = dataset.fields.indexOf('seats');
  const dateAt = dataset.fields.indexOf('date');
  if (seatsAt < 0 || dateAt < 0) return [];

  const playerIndices = resolvePlayerIndicesInDataset(dataset, playerId);
  const rawEntries: Array<{ item: InternalQuizItem; isOwnGame: boolean; isOldReplay: boolean }> = [];

  // 1. 先收該玩家自己參與過的歷史局（優先超過 30 天的舊局，也涵蓋其他非機器人局）
  let ownGamesPicked = 0;
  if (playerIndices.size > 0) {
    for (const row of dataset.games) {
      if (ownGamesPicked >= MAX_OWN_GAMES) break;
      if (catAt >= 0 && dataset.vocab.category?.[row[catAt] as number] === BOT_GAME_CATEGORY) {
        continue;
      }
      const seats = row[seatsAt];
      if (!Array.isArray(seats) || seats.length !== 10) continue;
      const seatIdx = seats.findIndex((idx) => typeof idx === 'number' && playerIndices.has(idx));
      if (seatIdx < 0) continue;

      const parsed = replayGameFromDataset(row, dataset);
      if (!parsed.ok) continue;
      const rawDate = typeof row[dateAt] === 'string' ? (row[dateAt] as string) : '';
      const isOldReplay = isGameOlderThanDays(rawDate, now, REPLAY_QUIZ_MIN_AGE_DAYS);
      const extracted = extractDecisionItemsForSeat(parsed.value.game, seatIdx + 1, {
        gameDate: parsed.value.date,
        playerId,
        source: parsed.value.source,
        includeObservation: true,
      });
      for (const item of extracted) {
        rawEntries.push({ item, isOwnGame: true, isOldReplay });
      }
      ownGamesPicked += 1;
    }
  }

  // 2. 若該玩家自己的局數較少（或尚未出現在歷史牌譜），補充一般非機器人歷史局的匿名座位
  if (rawEntries.length < 30) {
    let fallbackGamesPicked = 0;
    for (const row of dataset.games) {
      if (fallbackGamesPicked >= MAX_FALLBACK_GAMES) break;
      if (catAt >= 0 && dataset.vocab.category?.[row[catAt] as number] === BOT_GAME_CATEGORY) {
        continue;
      }
      const seats = row[seatsAt];
      if (!Array.isArray(seats) || seats.length !== 10) continue;
      // 跳過剛收過的自己對局
      if (playerIndices.size > 0 && seats.some((idx) => typeof idx === 'number' && playerIndices.has(idx))) {
        continue;
      }
      const parsed = replayGameFromDataset(row, dataset);
      if (!parsed.ok) continue;
      // 取最具代表性的座位（刺客或隊長 1 家）避免單局重複太多瑣碎票
      const focusSeat = (fallbackGamesPicked % 10) + 1;
      const extracted = extractDecisionItemsForSeat(parsed.value.game, focusSeat, {
        gameDate: parsed.value.date,
        playerId,
        source: parsed.value.source,
        includeObservation: true,
      });
      for (const item of extracted) {
        rawEntries.push({ item, isOwnGame: false, isOldReplay: false });
      }
      fallbackGamesPicked += 1;
    }
  }

  // 去重（避免重複 questionId）並先保留高價值題型在上限內
  const uniqueMap = new Map<string, { item: InternalQuizItem; isOwnGame: boolean; isOldReplay: boolean }>();
  for (const e of rawEntries) {
    if (!uniqueMap.has(e.item.question.questionId)) {
      uniqueMap.set(e.item.question.questionId, e);
    }
  }

  const deduped = [...uniqueMap.values()];
  deduped.sort((a, b) => {
    const aPre = (isCriticalSpotQuestion(a.item.question) ? 2 : 0) + (a.isOldReplay ? 1 : 0);
    const bPre = (isCriticalSpotQuestion(b.item.question) ? 2 : 0) + (b.isOldReplay ? 1 : 0);
    if (bPre !== aPre) return bPre - aPre;
    return a.item.question.questionId.localeCompare(b.item.question.questionId);
  });

  const capped = deduped.slice(0, MAX_SCORED_CANDIDATES);

  // 找一位參考官方騎士（當玩家尚無專屬騎士時用來計算騎士間分歧）
  const refKnightId = params.referenceKnightId !== undefined
    ? params.referenceKnightId
    : listKnights().find((k) => k.id !== DEFAULT_KNIGHT_ID)?.id ?? null;

  const scored = capped.map((entry) =>
    scoreSpotCandidate({
      item: entry.item,
      knightId,
      referenceKnightId: refKnightId,
      isOwnGame: entry.isOwnGame,
      isOldReplay: entry.isOldReplay,
      predictor: params.predictor,
    }),
  );

  scored.sort((a, b) => {
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    return a.item.question.questionId.localeCompare(b.item.question.questionId);
  });

  return scored;
}

// ── 統計與公開去個資投影 ──────────────────────────────────────────────────

export function computeSpotQuizStats(records: readonly SpotQuizAnswerRecord[]): SpotQuizPersonalStats {
  const byAction = {} as Record<ReplayQuizAction, number>;
  for (const a of REPLAY_QUIZ_ACTIONS) byAction[a] = 0;

  const tagCounts = new Map<SpotQuizTag, number>();
  let totalAnswered = 0;
  let knightCompared = 0;
  let knightAgreed = 0;

  for (const r of records) {
    if (!isValidQuizAction(r.action)) continue;
    totalAnswered += 1;
    byAction[r.action] += 1;
    if (typeof r.matchedKnight === 'boolean') {
      knightCompared += 1;
      if (r.matchedKnight) knightAgreed += 1;
    }
    for (const tag of r.tags) {
      if (SPOT_QUIZ_TAG_SET.has(tag)) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }
  }

  const topTags: SpotQuizTagStat[] = [...tagCounts.entries()]
    .map(([tag, count]) => ({
      tag,
      count,
      ratio: totalAnswered > 0 ? count / totalAnswered : 0,
    }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.tag.localeCompare(b.tag, 'zh-Hant')));

  return {
    totalAnswered,
    knightAgreed,
    knightCompared,
    knightAgreementRate: knightCompared > 0 ? knightAgreed / knightCompared : null,
    byAction,
    topTags,
  };
}

/** 公開端點安全投影：只輸出標籤統計與動作計數，絕不含 `reason`、`uid`、`email`、`gameId`。 */
export function buildPublicSpotQuizSummary(
  knightId: string,
  records: readonly SpotQuizAnswerRecord[],
): PublicSpotQuizSummary {
  const stats = computeSpotQuizStats(records);
  let updatedAt: string | null = null;
  for (const r of records) {
    if (!updatedAt || r.answeredAt > updatedAt) updatedAt = r.answeredAt;
  }
  return {
    knightId,
    totalAnswers: stats.totalAnswered,
    byAction: stats.byAction,
    topTags: stats.topTags,
    updatedAt,
  };
}

// ── 私人儲存（沿用 GitHubJsonFile + GITHUB_ACCOUNTS_*，不新增環境變數）────

export function emptySpotQuizState(): SpotQuizState {
  return {
    version: SPOT_QUIZ_VERSION,
    updatedAt: new Date(0).toISOString(),
    answers: [],
  };
}

const PRIORITY_SET = new Set<string>(['disagreement', 'critical', 'own_replay', 'general']);

export function normalizeSpotQuizState(raw: unknown): SpotQuizState {
  const s = emptySpotQuizState();
  if (!isPlainObject(raw)) return s;
  if (typeof raw.updatedAt === 'string') s.updatedAt = raw.updatedAt;
  if (Array.isArray(raw.answers)) {
    for (const item of raw.answers) {
      if (!isPlainObject(item)) continue;
      if (
        typeof item.id === 'string' &&
        typeof item.questionId === 'string' &&
        typeof item.gameId === 'string' &&
        typeof item.playerId === 'string' &&
        typeof item.uid === 'string' &&
        typeof item.seat === 'number' &&
        typeof item.role === 'string' &&
        isValidQuizAction(item.action) &&
        typeof item.answeredAt === 'string'
      ) {
        const cleanTags = Array.isArray(item.tags)
          ? item.tags.filter((t): t is SpotQuizTag => typeof t === 'string' && SPOT_QUIZ_TAG_SET.has(t))
          : [];
        const priorityKind: SpotQuizPriorityKind =
          typeof item.priorityKind === 'string' && PRIORITY_SET.has(item.priorityKind)
            ? (item.priorityKind as SpotQuizPriorityKind)
            : 'general';
        s.answers.push({
          id: item.id,
          questionId: item.questionId,
          gameId: item.gameId,
          gameDate: typeof item.gameDate === 'string' ? item.gameDate : '',
          playerId: item.playerId,
          knightId: typeof item.knightId === 'string' ? item.knightId : null,
          uid: item.uid,
          seat: item.seat,
          role: item.role as Role,
          action: item.action,
          userAnswer: item.userAnswer as ReplayQuizAnswerValue,
          knightAnswer: (item.knightAnswer ?? null) as ReplayQuizAnswerValue | null,
          matchedKnight: typeof item.matchedKnight === 'boolean' ? item.matchedKnight : null,
          tags: cleanTags,
          ...(typeof item.reason === 'string' && item.reason ? { reason: item.reason } : {}),
          priorityKind,
          answeredAt: item.answeredAt,
        });
      }
    }
  }
  return s;
}

export function mergeSpotQuizStates(base: SpotQuizState, mine: SpotQuizState): SpotQuizState {
  const byId = new Map<string, SpotQuizAnswerRecord>();
  for (const a of base.answers) byId.set(a.id, a);
  for (const a of mine.answers) byId.set(a.id, a);
  const answers = [...byId.values()].sort((a, b) => (a.answeredAt < b.answeredAt ? -1 : a.answeredAt > b.answeredAt ? 1 : 0));
  return {
    version: SPOT_QUIZ_VERSION,
    updatedAt: base.updatedAt > mine.updatedAt ? base.updatedAt : mine.updatedAt,
    answers,
  };
}

/** 沿用既有 `GITHUB_ACCOUNTS_*`（不新增環境變數），存到 private repo 的 `bot-state/spot-quiz.json`。 */
export function spotQuizRepoConfig(env: NodeJS.ProcessEnv = process.env): ConceptStateRepoConfig | null {
  const token = (env.GITHUB_ACCOUNTS_TOKEN || '').trim();
  const repo = (env.GITHUB_ACCOUNTS_REPO || '').trim();
  if (!token || !/^[^/\s]+\/[^/\s]+$/.test(repo)) return null;
  return {
    token,
    repo,
    branch: (env.GITHUB_ACCOUNTS_BRANCH || 'main').trim(),
    path: SPOT_QUIZ_PATH,
    api: (env.GITHUB_API_BASE || 'https://api.github.com').trim(),
  };
}

export interface SpotQuizBackend {
  readonly name: string;
  load(): Promise<{ state: SpotQuizState; version: string | null } | null>;
  save(state: SpotQuizState, version: string | null): Promise<{ ok: true; version: string | null } | { ok: false; conflict: boolean }>;
}

export class MemorySpotQuizBackend implements SpotQuizBackend {
  readonly name = 'memory';
  private raw: string | null = null;
  private v = 0;

  async load(): Promise<{ state: SpotQuizState; version: string | null } | null> {
    if (!this.raw) return null;
    return { state: normalizeSpotQuizState(JSON.parse(this.raw)), version: String(this.v) };
  }

  async save(state: SpotQuizState, version: string | null): Promise<{ ok: true; version: string } | { ok: false; conflict: boolean }> {
    if (this.raw !== null && version !== String(this.v)) return { ok: false, conflict: true };
    this.raw = JSON.stringify(state);
    this.v += 1;
    return { ok: true, version: String(this.v) };
  }
}

export class GitHubSpotQuizBackend implements SpotQuizBackend {
  readonly name = 'github';
  private readonly file: GitHubJsonFile;

  constructor(cfg: ConceptStateRepoConfig, fetchImpl: typeof fetch = fetch, timeoutMs = 8_000) {
    this.file = new GitHubJsonFile(cfg, fetchImpl, timeoutMs);
  }

  async load(): Promise<{ state: SpotQuizState; version: string | null } | null> {
    const got = await this.file.read();
    return got ? { state: normalizeSpotQuizState(got.json), version: got.sha } : null;
  }

  async save(state: SpotQuizState, version: string | null): Promise<{ ok: true; version: string | null } | { ok: false; conflict: boolean }> {
    const res = await this.file.write(
      `${JSON.stringify(state, null, 2)}\n`,
      `bot-state: spot quiz ${state.updatedAt.slice(0, 10)}`,
      version,
    );
    return res.ok ? { ok: true, version: res.sha } : res;
  }
}

export class SpotQuizStore {
  private state: SpotQuizState = emptySpotQuizState();
  private version: string | null = null;
  private loading: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private dirty = false;

  constructor(
    readonly backend: SpotQuizBackend,
    private readonly logger: { warn: (m: string) => void } = { warn: (m) => console.warn(`[spot-quiz] ${m}`) },
  ) {}

  ready(): Promise<void> {
    this.loading ??= (async (): Promise<void> => {
      try {
        const got = await this.backend.load();
        if (got) {
          this.state = mergeSpotQuizStates(got.state, this.state);
          this.version = got.version;
        }
      } catch (err) {
        this.logger.warn(`loading state from ${this.backend.name} failed (${err instanceof Error ? err.message.slice(0, 80) : typeof err})`);
      }
    })();
    return this.loading;
  }

  getAnswersByPlayer(playerId: string): SpotQuizAnswerRecord[] {
    const key = normalizePlayerIdKey(playerId);
    return this.state.answers.filter((a) => normalizePlayerIdKey(a.playerId) === key);
  }

  getAnswersByKnightOrPlayer(knightIdOrPlayer: string): SpotQuizAnswerRecord[] {
    const rawKey = normalizePlayerIdKey(knightIdOrPlayer);
    const resolvedId = resolveKnightRef(knightIdOrPlayer);
    const resolvedKey = resolvedId ? normalizePlayerIdKey(resolvedId) : null;
    const strippedKey = rawKey.replace(/^ai騎士_/, '');
    return this.state.answers.filter((a) => {
      const aPlayerKey = normalizePlayerIdKey(a.playerId);
      const aKnightKey = a.knightId ? normalizePlayerIdKey(a.knightId) : null;
      if (aKnightKey && (aKnightKey === rawKey || (resolvedKey && aKnightKey === resolvedKey))) return true;
      if (aPlayerKey === rawKey || aPlayerKey === strippedKey) return true;
      return false;
    });
  }

  async appendAnswer(record: SpotQuizAnswerRecord): Promise<void> {
    await this.ready();
    await this.mutate((s) => {
      s.answers.push(record);
      s.updatedAt = record.answeredAt;
    });
  }

  private mutate(fn: (s: SpotQuizState) => void): Promise<void> {
    fn(this.state);
    this.dirty = true;
    this.writing = this.writing.then(() => this.flush());
    return this.writing;
  }

  private async flush(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await this.backend.save(this.state, this.version);
        if (res.ok) {
          this.version = res.version;
          return;
        }
        if (!res.conflict) break;
        const fresh = await this.backend.load();
        if (fresh) {
          this.state = mergeSpotQuizStates(fresh.state, this.state);
          this.version = fresh.version;
        } else {
          this.version = null;
        }
      } catch (err) {
        this.logger.warn(`saving state to ${this.backend.name} failed (${err instanceof Error ? err.message.slice(0, 80) : typeof err})`);
        break;
      }
    }
    this.dirty = true;
  }
}

// ── 主服務 ──────────────────────────────────────────────────────────────────

function mapQuizActionToCorpusPhase(action: ReplayQuizAction): LearningCorpusPhase {
  switch (action) {
    case 'team': return 'team_select';
    case 'vote': return 'team_vote';
    case 'lakeTarget': return 'lake_target';
    case 'lakeClaim': return 'lake_declare';
    case 'assassinate': return 'assassinate';
  }
}

function mapQuizAnswerToCorpusAction(action: ReplayQuizAction, value: ReplayQuizAnswerValue): LearningCorpusAction {
  switch (action) {
    case 'team': return { teamSeats: [...(value as number[])] };
    case 'vote': return { vote: Boolean(value) };
    case 'lakeTarget':
    case 'assassinate': return { targetSeat: value as number };
    case 'lakeClaim': return { lakeClaim: value as Camp };
  }
}

export interface SpotQuizServiceDeps {
  store?: SpotQuizStore;
  loadDataset?: () => ReplayQuizDataset | null;
  now?: () => Date;
  predictor?: KnightPredictor;
  referenceKnightId?: string | null;
  recordCorpus?: (entry: LearningCorpusRecord) => Promise<LearningCorpusWriteResult>;
}

export class SpotQuizService {
  readonly store: SpotQuizStore;
  private readonly loadDataset: () => ReplayQuizDataset | null;
  private readonly now: () => Date;
  private readonly predictor?: KnightPredictor;
  private readonly referenceKnightId?: string | null;
  private readonly recordCorpusFn: (entry: LearningCorpusRecord) => Promise<LearningCorpusWriteResult>;
  private datasetCache: ReplayQuizDataset | null | undefined = undefined;
  private poolCache = new Map<string, { dayKey: string; items: SpotQuizCandidate[]; byId: Map<string, SpotQuizCandidate> }>();

  constructor(deps: SpotQuizServiceDeps = {}) {
    this.store = deps.store ?? getSpotQuizStore();
    this.loadDataset = deps.loadDataset ?? loadDefaultGamesDataset;
    this.now = deps.now ?? ((): Date => new Date());
    this.predictor = deps.predictor;
    this.referenceKnightId = deps.referenceKnightId;
    this.recordCorpusFn = deps.recordCorpus ?? recordLearningCorpus;
  }

  private getDataset(): ReplayQuizDataset | null {
    if (this.datasetCache === undefined) {
      this.datasetCache = this.loadDataset();
    }
    return this.datasetCache;
  }

  private resolveKnightDisplayName(playerId: string, knightId: string | null): string {
    if (knightId) {
      const k = getKnight(knightId);
      if (k) return k.baseName;
    }
    return playerId ? `AI騎士_${playerId}` : DEFAULT_KNIGHT_NAME;
  }

  private getPool(playerId: string, knightId: string | null): {
    items: SpotQuizCandidate[];
    byId: Map<string, SpotQuizCandidate>;
  } {
    const cacheKey = `${normalizePlayerIdKey(playerId)}::${knightId ?? DEFAULT_KNIGHT_ID}`;
    const currentNow = this.now();
    const dayKey = currentNow.toISOString().slice(0, 10);
    const cached = this.poolCache.get(cacheKey);
    if (cached && cached.dayKey === dayKey) {
      return cached;
    }

    const dataset = this.getDataset();
    const items = dataset
      ? buildSpotQuizPool({
          dataset,
          playerId,
          knightId,
          now: currentNow,
          predictor: this.predictor,
          referenceKnightId: this.referenceKnightId,
        })
      : [];
    const byId = new Map<string, SpotQuizCandidate>();
    for (const c of items) {
      byId.set(c.item.question.questionId, c);
    }
    const entry = { dayKey, items, byId };
    this.poolCache.set(cacheKey, entry);
    return entry;
  }

  async getNextQuestion(params: {
    playerId: string;
    knightId: string | null;
    action?: ReplayQuizAction;
  }): Promise<{
    playerId: string;
    knightId: string | null;
    knightDisplayName: string;
    poolSize: number;
    remainingCount: number;
    question: ReplayQuizQuestion | null;
    priorityKind: SpotQuizPriorityKind | null;
    priorityLabel: string | null;
    availableTags: readonly SpotQuizTag[];
    stats: SpotQuizPersonalStats;
  }> {
    await this.store.ready();
    const pool = this.getPool(params.playerId, params.knightId);
    const answers = this.store.getAnswersByPlayer(params.playerId);
    const answeredIds = new Set(answers.map((a) => a.questionId));

    const filtered = params.action
      ? pool.items.filter((c) => c.item.question.action === params.action)
      : pool.items;
    const remaining = filtered.filter((c) => !answeredIds.has(c.item.question.questionId));

    // 主動學習排序：池子已依 priorityScore 降冪排好，取最高優先未作答題
    const chosen = remaining[0] ?? null;

    return {
      playerId: params.playerId,
      knightId: params.knightId,
      knightDisplayName: this.resolveKnightDisplayName(params.playerId, params.knightId),
      poolSize: filtered.length,
      remainingCount: remaining.length,
      question: chosen ? chosen.item.question : null,
      priorityKind: chosen ? chosen.priorityKind : null,
      priorityLabel: chosen ? SPOT_PRIORITY_LABELS[chosen.priorityKind] : null,
      availableTags: SPOT_QUIZ_TAGS,
      stats: computeSpotQuizStats(answers),
    };
  }

  async submitAnswer(params: {
    playerId: string;
    knightId: string | null;
    uid: string;
    questionId: string;
    answer: unknown;
    tags?: unknown;
    reason?: unknown;
  }): Promise<SpotQuizSubmitOutcome> {
    await this.store.ready();
    const pool = this.getPool(params.playerId, params.knightId);
    const candidate = pool.byId.get(params.questionId);
    if (!candidate) {
      return { ok: false, code: 'question_not_found', error: '找不到對應的出題局面（可能題目 ID 無效）' };
    }

    const checked = validateAndCompareAnswer(candidate.item, params.answer);
    if (!checked.ok) {
      return { ok: false, code: 'invalid_answer', error: checked.error };
    }

    const tagsChecked = sanitizeSpotTags(params.tags);
    if (!tagsChecked.ok) {
      return { ok: false, code: 'invalid_tags', error: tagsChecked.error };
    }

    const reasonChecked = sanitizeOptionalReason(params.reason);
    if (!reasonChecked.ok) {
      return { ok: false, code: 'invalid_reason', error: reasonChecked.error };
    }

    const q = candidate.item.question;
    const knightAnswer = candidate.knightAnswer;
    const matchedKnight = knightAnswer !== null
      ? quizAnswersEqual(q.action, checked.normalized, knightAnswer)
      : null;

    const nowDate = this.now();
    const nowIso = nowDate.toISOString();
    const record: SpotQuizAnswerRecord = {
      id: `sq_${nowDate.getTime()}_${randomBytes(4).toString('hex')}`,
      questionId: q.questionId,
      gameId: candidate.item.gameId,
      gameDate: candidate.item.gameDate,
      playerId: params.playerId,
      knightId: params.knightId,
      uid: params.uid,
      seat: q.mySeat,
      role: q.myRole,
      action: q.action,
      userAnswer: checked.normalized,
      knightAnswer,
      matchedKnight,
      tags: tagsChecked.tags,
      ...(reasonChecked.reason ? { reason: reasonChecked.reason } : {}),
      priorityKind: candidate.priorityKind,
      answeredAt: nowIso,
    };

    // 1. 私人落盤（含選填理由原文）
    await this.store.appendAnswer(record);

    // 2. 去個資後寫入統一學習語料（絕不含理由原文、uid、email、玩家名）
    const corpusEntry = buildCorpusFromSpotQuiz({
      answerId: record.id,
      questionId: q.questionId,
      uid: params.uid,
      knightId: params.knightId,
      playerCount: q.playerCount,
      round: q.currentRound,
      attempt: q.currentAttempt,
      seat: q.mySeat,
      role: q.myRole,
      phase: mapQuizActionToCorpusPhase(q.action),
      questResults: q.questHistory.map((h) => h.result),
      proposedTeamSeats: q.proposedTeamSeats,
      leaderSeat: q.currentLeaderSeat,
      action: mapQuizAnswerToCorpusAction(q.action, checked.normalized),
      tags: tagsChecked.tags,
      ...(typeof matchedKnight === 'boolean' ? { matchedKnight } : {}),
      ...(candidate.isOwnGame ? { matchedReal: checked.matched } : {}),
      now: nowDate.getTime(),
    });
    await this.recordCorpusFn(corpusEntry);

    const answers = this.store.getAnswersByPlayer(params.playerId);
    const knightDisplayName = this.resolveKnightDisplayName(params.playerId, params.knightId);

    return {
      ok: true,
      record,
      userAnswer: checked.normalized,
      userAnswerLabel: formatAnswerLabel(q.action, checked.normalized),
      knightAnswer,
      knightAnswerLabel: knightAnswer !== null ? formatAnswerLabel(q.action, knightAnswer) : null,
      baikeAnswer: candidate.baikeAnswer,
      baikeAnswerLabel: candidate.baikeAnswer !== null ? formatAnswerLabel(q.action, candidate.baikeAnswer) : null,
      matchedKnight,
      knightDisplayName,
      tags: tagsChecked.tags,
      priorityKind: candidate.priorityKind,
      stats: computeSpotQuizStats(answers),
    };
  }

  async getMyStats(params: {
    playerId: string;
    knightId: string | null;
    recentLimit?: number;
  }): Promise<{
    playerId: string;
    knightId: string | null;
    knightDisplayName: string;
    poolSize: number;
    remainingCount: number;
    availableTags: readonly SpotQuizTag[];
    stats: SpotQuizPersonalStats;
    recent: Array<{
      id: string;
      questionId: string;
      seat: number;
      seatLabel: string;
      role: Role;
      action: ReplayQuizAction;
      userAnswerLabel: string;
      knightAnswerLabel: string | null;
      matchedKnight: boolean | null;
      tags: SpotQuizTag[];
      reason?: string;
      priorityKind: SpotQuizPriorityKind;
      answeredAt: string;
    }>;
  }> {
    await this.store.ready();
    const pool = this.getPool(params.playerId, params.knightId);
    const answers = this.store.getAnswersByPlayer(params.playerId);
    const answeredIds = new Set(answers.map((a) => a.questionId));
    const remainingCount = pool.items.filter((c) => !answeredIds.has(c.item.question.questionId)).length;
    const limit = Math.max(1, Math.min(50, params.recentLimit ?? 15));

    const recent = [...answers]
      .sort((a, b) => (a.answeredAt < b.answeredAt ? 1 : a.answeredAt > b.answeredAt ? -1 : 0))
      .slice(0, limit)
      .map((r) => ({
        id: r.id,
        questionId: r.questionId,
        seat: r.seat,
        seatLabel: seatLabel(r.seat),
        role: r.role,
        action: r.action,
        userAnswerLabel: formatAnswerLabel(r.action, r.userAnswer),
        knightAnswerLabel: r.knightAnswer !== null ? formatAnswerLabel(r.action, r.knightAnswer) : null,
        matchedKnight: r.matchedKnight,
        tags: r.tags,
        ...(r.reason ? { reason: r.reason } : {}),
        priorityKind: r.priorityKind,
        answeredAt: r.answeredAt,
      }));

    return {
      playerId: params.playerId,
      knightId: params.knightId,
      knightDisplayName: this.resolveKnightDisplayName(params.playerId, params.knightId),
      poolSize: pool.items.length,
      remainingCount,
      availableTags: SPOT_QUIZ_TAGS,
      stats: computeSpotQuizStats(answers),
      recent,
    };
  }

  async getPublicSummary(knightIdOrPlayer: string): Promise<PublicSpotQuizSummary> {
    await this.store.ready();
    const resolvedId = resolveKnightRef(knightIdOrPlayer) ?? knightIdOrPlayer.trim();
    const records = this.store.getAnswersByKnightOrPlayer(knightIdOrPlayer);
    return buildPublicSpotQuizSummary(resolvedId, records);
  }
}

let storeSingleton: SpotQuizStore | null = null;

export function getSpotQuizStore(): SpotQuizStore {
  if (!storeSingleton) {
    const cfg = spotQuizRepoConfig();
    const backend: SpotQuizBackend = cfg
      ? new GitHubSpotQuizBackend(cfg)
      : new MemorySpotQuizBackend();
    if (!cfg) {
      console.warn('[spot-quiz] GITHUB_ACCOUNTS_REPO/TOKEN not set; using in-memory store');
    }
    storeSingleton = new SpotQuizStore(backend);
  }
  return storeSingleton;
}

let serviceSingleton: SpotQuizService | null = null;

export function getSpotQuizService(): SpotQuizService {
  if (!serviceSingleton) {
    serviceSingleton = new SpotQuizService({ store: getSpotQuizStore() });
  }
  return serviceSingleton;
}
