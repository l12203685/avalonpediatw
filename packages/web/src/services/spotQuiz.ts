/**
 * 出題學思考：每個人的「為什麼」（第 4.6 節）前端 API 服務。
 *
 * 重用 `replayQuiz.ts` 的匿名局面型別與標籤工具函式，不重複定義。
 */

import {
  ACTION_LABELS,
  REPLAY_QUIZ_ACTIONS,
  ROLE_LABELS,
  seatLabel,
  type ReplayQuizAction,
  type ReplayQuizAnswerValue,
  type ReplayQuizQuestion,
} from './replayQuiz';

export {
  ACTION_LABELS,
  REPLAY_QUIZ_ACTIONS,
  ROLE_LABELS,
  seatLabel,
  type ReplayQuizAction,
  type ReplayQuizAnswerValue,
  type ReplayQuizQuestion,
};

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

export type SpotQuizPriorityKind = 'disagreement' | 'critical' | 'own_replay' | 'general';

export interface SpotQuizTagStat {
  tag: string;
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

export interface SpotQuizNextResponse {
  schema: 1;
  playerId: string;
  knightId: string | null;
  knightDisplayName: string;
  poolSize: number;
  remainingCount: number;
  question: ReplayQuizQuestion | null;
  priorityKind: SpotQuizPriorityKind | null;
  priorityLabel: string | null;
  availableTags: string[];
  stats: SpotQuizPersonalStats;
}

export interface SpotQuizAnswerResponse {
  schema: 1;
  userAnswer: ReplayQuizAnswerValue;
  userAnswerLabel: string;
  knightAnswer: ReplayQuizAnswerValue | null;
  knightAnswerLabel: string | null;
  baikeAnswer: ReplayQuizAnswerValue | null;
  baikeAnswerLabel: string | null;
  matchedKnight: boolean | null;
  knightDisplayName: string;
  tags: string[];
  priorityKind: SpotQuizPriorityKind;
  record: {
    id: string;
    questionId: string;
    seat: number;
    role: string;
    action: ReplayQuizAction;
    matchedKnight: boolean | null;
    tags: string[];
    reason?: string;
    answeredAt: string;
  };
  stats: SpotQuizPersonalStats;
}

export interface SpotQuizRecentItem {
  id: string;
  questionId: string;
  seat: number;
  seatLabel: string;
  role: string;
  action: ReplayQuizAction;
  userAnswerLabel: string;
  knightAnswerLabel: string | null;
  matchedKnight: boolean | null;
  tags: string[];
  reason?: string;
  priorityKind: SpotQuizPriorityKind;
  answeredAt: string;
}

export interface SpotQuizMeStatsResponse {
  schema: 1;
  playerId: string;
  knightId: string | null;
  knightDisplayName: string;
  poolSize: number;
  remainingCount: number;
  availableTags: string[];
  stats: SpotQuizPersonalStats;
  recent: SpotQuizRecentItem[];
}

export interface SpotQuizPublicSummary {
  schema: 1;
  knightId: string;
  totalAnswers: number;
  byAction: Record<ReplayQuizAction, number>;
  topTags: SpotQuizTagStat[];
  updatedAt: string | null;
}

export class SpotQuizApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'SpotQuizApiError';
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${SERVER_URL}${path}`, init);
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    throw new SpotQuizApiError(data.error || `請求失敗 (${res.status})`, res.status, data.code);
  }
  return data as T;
}

function authHeaders(token: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export function fetchNextSpotQuiz(
  token: string,
  opts: { action?: ReplayQuizAction } = {},
): Promise<SpotQuizNextResponse> {
  const params = new URLSearchParams();
  if (opts.action) params.set('action', opts.action);
  const qs = params.toString();
  return requestJson<SpotQuizNextResponse>(`/api/spot-quiz/next${qs ? `?${qs}` : ''}`, {
    headers: authHeaders(token),
  });
}

export function submitSpotQuizAnswer(
  token: string,
  payload: {
    questionId: string;
    answer: ReplayQuizAnswerValue;
    tags?: string[];
    reason?: string;
  },
): Promise<SpotQuizAnswerResponse> {
  return requestJson<SpotQuizAnswerResponse>('/api/spot-quiz/answer', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(payload),
  });
}

export function fetchMySpotQuizStats(
  token: string,
  opts: { limit?: number } = {},
): Promise<SpotQuizMeStatsResponse> {
  const params = new URLSearchParams();
  if (opts.limit) params.set('limit', String(opts.limit));
  const qs = params.toString();
  return requestJson<SpotQuizMeStatsResponse>(`/api/spot-quiz/me/stats${qs ? `?${qs}` : ''}`, {
    headers: authHeaders(token),
  });
}

export function fetchPublicSpotQuizSummary(knightId: string): Promise<SpotQuizPublicSummary> {
  return requestJson<SpotQuizPublicSummary>(`/api/spot-quiz/public/${encodeURIComponent(knightId)}`);
}
