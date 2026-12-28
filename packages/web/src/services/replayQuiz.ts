/**
 * 統一 AI騎士（C）— 站長私人重玩測驗（Replay Quiz）前端 API 服務。
 */

import { authHeaders, requestJson } from './apiRequest';
import { tx } from '../i18n/tx';

export type ReplayQuizAction = 'team' | 'vote' | 'lakeTarget' | 'lakeClaim' | 'assassinate';

export type ReplayQuizAnswerValue = number[] | boolean | number | 'good' | 'evil';

export const REPLAY_QUIZ_ACTIONS: readonly ReplayQuizAction[] = [
  'team',
  'vote',
  'lakeTarget',
  'lakeClaim',
  'assassinate',
];

export const ACTION_LABELS: Record<ReplayQuizAction, string> = {
  get team() { return tx('派隊'); },
  get vote() { return tx('投票'); },
  get lakeTarget() { return tx('選湖'); },
  get lakeClaim() { return tx('湖中宣告'); },
  get assassinate() { return tx('刺殺'); },
};

export const ROLE_LABELS: Record<string, string> = {
  get merlin() { return tx('梅林'); },
  get percival() { return tx('派西維爾'); },
  get loyal() { return tx('忠臣'); },
  get assassin() { return tx('刺客'); },
  get morgana() { return tx('莫甘娜'); },
  get mordred() { return tx('莫德雷德'); },
  get oberon() { return tx('奧伯倫'); },
  get minion() { return tx('爪牙'); },
};

export function seatLabel(seat: number): string {
  return tx`${seat === 10 ? '0' : seat}家`;
}

export interface ReplayQuizSeatInfo {
  seat: number;
  label: string;
}

export interface ReplayQuizVoteHistoryItem {
  round: number;
  attempt: number;
  leaderSeat: number;
  leaderLabel: string;
  teamSeats: number[];
  approved: boolean;
  forced: boolean;
  approveSeats: number[];
  rejectSeats: number[];
}

export interface ReplayQuizQuestHistoryItem {
  round: number;
  teamSeats: number[];
  result: 'success' | 'fail';
  failCount: number;
}

export interface ReplayQuizLakeHistoryItem {
  round: number;
  holderSeat: number;
  holderLabel: string;
  targetSeat: number;
  targetLabel: string;
  declaredClaim: 'good' | 'evil' | 'none';
}

export interface ReplayQuizPrivateLakeResult {
  round: number;
  targetSeat: number;
  targetLabel: string;
  result: 'good' | 'evil';
}

export interface ReplayQuizVision {
  knownEvils: number[];
  knownWizards?: number[];
  allEvilSeats?: number[];
  allEvilRoles?: Record<number, string>;
  myLakeResults: ReplayQuizPrivateLakeResult[];
}

export interface ReplayQuizQuestion {
  questionId: string;
  action: ReplayQuizAction;
  mySeat: number;
  mySeatLabel: string;
  myRole: string;
  myTeam: 'good' | 'evil';
  playerCount: number;
  seats: ReplayQuizSeatInfo[];
  evilCount: number;
  currentRound: number;
  currentAttempt?: number;
  currentLeaderSeat: number;
  currentLeaderLabel: string;
  proposedTeamSeats?: number[];
  requiredTeamSize?: number;
  validTargetSeats?: number[];
  inspectedTargetSeat?: number;
  inspectedTargetLabel?: string;
  inspectedResult?: 'good' | 'evil';
  vision: ReplayQuizVision;
  questHistory: ReplayQuizQuestHistoryItem[];
  voteHistory: ReplayQuizVoteHistoryItem[];
  lakeHistory: ReplayQuizLakeHistoryItem[];
}

export interface ActionAgreementStat {
  answered: number;
  matched: number;
  rate: number | null;
}

export interface ReplayQuizStats {
  overall: ActionAgreementStat;
  byAction: Record<ReplayQuizAction, ActionAgreementStat>;
}

export interface ReplayQuizNextResponse {
  schema: 1;
  playerId: string;
  poolSize: number;
  remainingCount: number;
  question: ReplayQuizQuestion | null;
  stats: ReplayQuizStats;
}

export interface ReplayQuizAnswerResponse {
  schema: 1;
  matched: boolean;
  actualAnswer: ReplayQuizAnswerValue;
  actualAnswerLabel: string;
  userAnswerLabel: string;
  gameDate: string;
  record: {
    id: string;
    questionId: string;
    seat: number;
    role: string;
    action: ReplayQuizAction;
    matched: boolean;
    reason?: string;
    answeredAt: string;
  };
  stats: ReplayQuizStats;
}

export interface ReplayQuizRecentItem {
  id: string;
  questionId: string;
  gameDate: string;
  seat: number;
  seatLabel: string;
  role: string;
  action: ReplayQuizAction;
  userAnswerLabel: string;
  actualAnswerLabel: string;
  matched: boolean;
  reason?: string;
  answeredAt: string;
}

export interface ReplayQuizStatsResponse {
  schema: 1;
  playerId: string;
  poolSize: number;
  remainingCount: number;
  stats: ReplayQuizStats;
  recent: ReplayQuizRecentItem[];
}

export function fetchNextReplayQuiz(
  token: string,
  opts: { action?: ReplayQuizAction; playerId?: string } = {},
): Promise<ReplayQuizNextResponse> {
  const params = new URLSearchParams();
  if (opts.action) params.set('action', opts.action);
  if (opts.playerId) params.set('playerId', opts.playerId);
  const qs = params.toString();
  return requestJson<ReplayQuizNextResponse>(`/api/replay-quiz/next${qs ? `?${qs}` : ''}`, {
    headers: authHeaders(token),
  });
}

export function submitReplayQuizAnswer(
  token: string,
  payload: {
    questionId: string;
    answer: ReplayQuizAnswerValue;
    reason?: string;
    playerId?: string;
  },
): Promise<ReplayQuizAnswerResponse> {
  return requestJson<ReplayQuizAnswerResponse>('/api/replay-quiz/answer', {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(payload),
  });
}

export function fetchReplayQuizStats(
  token: string,
  opts: { playerId?: string; limit?: number } = {},
): Promise<ReplayQuizStatsResponse> {
  const params = new URLSearchParams();
  if (opts.playerId) params.set('playerId', opts.playerId);
  if (opts.limit) params.set('limit', String(opts.limit));
  const qs = params.toString();
  return requestJson<ReplayQuizStatsResponse>(`/api/replay-quiz/stats${qs ? `?${qs}` : ''}`, {
    headers: authHeaders(token),
  });
}
