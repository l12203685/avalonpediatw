/**
 * 網站「與機器人練習」— client side of the practice-room socket API.
 *
 * Server: packages/server/src/socket/GameServer.ts (`practice:*` events) and
 * packages/server/src/practice/types.ts (the types below are a structural copy).
 */
import type { LadyOfTheLakeRecord, QuestRecord, Role, VoteRecord } from '@avalon/shared';
import { tx } from '../i18n/tx';
import { getSocket } from './socket';
import { practiceLinkKey, readPracticeLinks } from '../utils/practiceLinks';
import { useGameStore } from '../store/gameStore';
import { usePracticeStore } from '../store/practiceStore';
import type { DuoGameSummary } from './duo';
import { pageOnlyState } from '../utils/pageHistory';

export const PRACTICE_ROOM_PREFIX = 'PRACTICE-';

export function isPracticeRoomId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(PRACTICE_ROOM_PREFIX);
}

export const PRACTICE_ROLE_CHOICES = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as const;
export type PracticeRoleChoice = (typeof PRACTICE_ROLE_CHOICES)[number];

export interface PracticeOptions {
  /** 1..10, null = random. */
  seat: number | null;
  role: PracticeRoleChoice | null;
  /** 對手／隊友用哪一位 AI騎士（名冊 id，或 `random-mix` 隨機混搭）；沒給 = AI騎士_百科。 */
  knight?: string;
  /**
   * 一隻一隻召喚：9 個機器人座位（照座位順序、跳過玩家）各指定哪一位；null = 沒指定（用 `fill` 補）。
   * 有這一項伺服器就不看 `knight`；舊版伺服器不認得，照 `knight`（送出時一起帶）。
   */
  lineup?: Array<string | null>;
  /** 沒指定的座位用誰補：百科（預設）或隨機。 */
  fill?: 'baike' | 'random';
}

export type PracticeDecisionKind =
  | 'team_propose'
  | 'team_vote'
  | 'quest_card'
  | 'lake_target'
  | 'lake_declare'
  | 'assassinate';

export interface PracticeTraceEntry {
  id: number;
  at: number;
  round: number;
  attempt: number;
  kind: PracticeDecisionKind;
  botSeat: number;
  botRole: Role;
  botTeam: 'good' | 'evil';
  action: string;
  detail: {
    team?: number[];
    vote?: boolean;
    card?: 'success' | 'fail';
    target?: number;
    claim?: 'good' | 'evil' | null;
    actual?: 'good' | 'evil';
  };
  reason: string;
  rule?: string;
  suspectsLabel?: string;
  suspects?: Array<{ seat: number; score: number }>;
  /** Instead of an empty `suspects` list, or after it when ties decide the order. */
  suspectsNote?: string;
  knowledge?: string;
  /** 白話理由（它知道什麼／它怎麼看／所以）；舊版伺服器、舊紀錄沒有。 */
  plain?: { know: string; read: string; choice: string };
  /** 'auto' = 自動代刺：刺客超過 5 分鐘未選擇，伺服器照 AI 建議替真人刺（不是玩家自己的決定）。 */
  source: 'agent' | 'fallback' | 'auto';
}

export interface PracticeSeatInfo {
  seat: number;
  playerId: string;
  name: string;
  role: Role | null;
  team: 'good' | 'evil' | null;
  isBot: boolean;
  /** 這個機器人座位是哪一位 AI騎士（名冊 id、不帶序號的名字）；真人座位、舊版伺服器沒有。 */
  knightId?: string;
  knightName?: string;
}

export interface PracticeTracePayload {
  /** 雙人瓦（services/duo.ts）：這一局兩邊各自的結果（看的人的角度）。 */
  duo?: DuoGameSummary;
  roomId: string;
  ownerId: string;
  winner: 'good' | 'evil' | null;
  endReason?: string;
  seats: PracticeSeatInfo[];
  entries: PracticeTraceEntry[];
  canFlag: boolean;
  flagUnavailableReason?: string;
  flagsLeft: number;
  flaggedEntryIds: number[];
  /** 局後的整局回饋：enabled＝會問也存得下來；done＝局後那一題已回答或略過；wholeGameLeft＝「整局回饋」還能送幾則。 */
  exploitAsk?: { enabled: boolean; done: boolean; wholeGameLeft?: number };
  /** 玩家坐哪個座位（1-based；舊版伺服器沒有）。 */
  humanSeat?: number;
  endedAt?: number;
  /** 「我的練習局」：沒打完的局（打到一半房間就清掉了）。 */
  unfinished?: boolean;
  unfinishedReason?: PracticeUnfinishedReason;
  /** 「我的練習局」：這局存了沒、連結用的讀取碼（舊版伺服器沒有）。 */
  history?: PracticeHistoryInfo;
  /** 派票紀錄（從「我的練習局」打開的局才有；id 是 `s{座位}`，對到 seats 的 playerId）。 */
  scoresheet?: {
    voteHistory: VoteRecord[];
    questHistory: QuestRecord[];
    ladyOfTheLakeHistory: LadyOfTheLakeRecord[];
    assassinTargetSeat?: number;
  };
}

export interface PracticeHistoryInfo {
  gameId: string;
  key?: string;
  enabled: boolean;
  unavailableReason?: string;
  /** 從「我的練習局」讀回來的（房間已經清掉）。 */
  stored?: boolean;
  days: number;
  maxGames: number;
}

export type PracticeUnfinishedReason = 'idle' | 'left' | 'replaced' | 'abandoned' | 'closed';

/** 「我的練習局」列表上的一局。 */
export interface PracticeGameSummary {
  gameId: string;
  endedAt: number;
  winner: 'good' | 'evil' | null;
  endReason?: string;
  humanSeat: number;
  humanRole: Role | null;
  humanTeam: 'good' | 'evil' | null;
  knights: string[];
  decisionCount: number;
  flaggedCount: number;
  /** 沒打完的局（沒有這欄 = 已完成）。 */
  unfinished?: boolean;
  unfinishedReason?: PracticeUnfinishedReason;
}

export interface PracticeHistoryList {
  games: PracticeGameSummary[];
  days: number;
  maxGames: number;
}

/** 已經清掉的局（「我的練習局」）回報／回饋時帶上讀取碼（瀏覽器記得的話；同帳號不帶也可以）。 */
function withKey(roomId: string): { key?: string } {
  const key = practiceLinkKey(roomId);
  return key ? { key } : {};
}

/** 局後那一題的選項（伺服器 practice/PracticeExploitReport.ts 有同樣一份）。 */
export const PRACTICE_EXPLOIT_CHOICES = [
  'red_bot_play',
  'blue_bot_play',
  'merlin_obvious',
  'assassin_fooled',
  'team_fixed',
  'vote_fixed',
  'lake',
  'none',
] as const;
export type PracticeExploitChoice = (typeof PRACTICE_EXPLOIT_CHOICES)[number];
export const PRACTICE_EXPLOIT_TEXT_MAX = 500;

export interface PracticeFlagResult {
  ok: boolean;
  error?: string;
  flagsLeft?: number;
}

const ACK_TIMEOUT_MS = 10_000;

function emitWithAck<T>(event: string, ...args: unknown[]): Promise<T> {
  const socket = getSocket();
  return new Promise<T>((resolve, reject) => {
    socket.timeout(ACK_TIMEOUT_MS).emit(event, ...args, (err: Error | null, res: T) => {
      if (err) reject(new Error(tx('伺服器沒有回應，請稍後再試')));
      else resolve(res);
    });
  });
}

/** Create + start a practice room (the player + 9 bots). Resolves with the room id. */
export async function createPracticeRoom(options: PracticeOptions): Promise<string> {
  const res = await emitWithAck<{ ok: boolean; roomId?: string; error?: string }>('practice:create', options);
  if (!res?.ok || !res.roomId) throw new Error(res?.error || tx('無法建立練習房'));
  return res.roomId;
}

/** Pull the trace after the game ended (e.g. the push was missed). */
export async function fetchPracticeTrace(roomId: string): Promise<PracticeTracePayload> {
  const res = await emitWithAck<{ ok: boolean; payload?: PracticeTracePayload; error?: string }>('practice:get-trace', roomId);
  if (!res?.ok || !res.payload) throw new Error(res?.error || tx('讀取決策紀錄失敗'));
  return res.payload;
}

/** 「這步怪怪的」 — server appends it to the private report sheet. */
export async function flagPracticeDecision(roomId: string, entryId: number, note: string): Promise<PracticeFlagResult> {
  return emitWithAck<PracticeFlagResult>('practice:flag', { roomId, entryId, note, ...withKey(roomId) });
}

/** 局後那一題：題目顯示了（伺服器只算一次）。失敗不用管。 */
export function notePracticeExploitShown(roomId: string): void {
  try {
    emitWithAck<PracticeFlagResult>('practice:exploit-ask', { roomId, action: 'shown', ...withKey(roomId) }).catch(() => undefined);
  } catch {
    // not connected — only a counter, nothing to retry
  }
}

/** 局後那一題：略過（這局被伺服器標記的話照樣記一列）。 */
export async function skipPracticeExploitAsk(roomId: string): Promise<PracticeFlagResult> {
  return emitWithAck<PracticeFlagResult>('practice:exploit-ask', { roomId, action: 'skip', ...withKey(roomId) });
}

export type PracticeExploitSource = 'end-card' | 'whole-game';

export interface PracticeExploitAskResult {
  ok: boolean;
  error?: string;
  /** 有的話：一個開放的追問（伺服器用簡單規則挑），答案寫在同一列。 */
  followUp?: { code: string; question: string };
}

/** 整局回饋：送出描述（主要）＋選填標籤。`source`：局後那一題，或回顧裡的「整局回饋（不限某一步）」。 */
export async function answerPracticeExploitAsk(
  roomId: string,
  choices: readonly PracticeExploitChoice[],
  text: string,
  source: PracticeExploitSource = 'end-card',
): Promise<PracticeExploitAskResult> {
  return emitWithAck<PracticeExploitAskResult>('practice:exploit-ask', { roomId, action: 'answer', choices, text, source, ...withKey(roomId) });
}

/** 追問的回答（空字串＝略過）。 */
export async function answerPracticeFollowUp(roomId: string, text: string): Promise<PracticeExploitAskResult> {
  return emitWithAck<PracticeExploitAskResult>('practice:exploit-ask', { roomId, action: 'follow-up', text, ...withKey(roomId) });
}

/** 「我的練習局」列表：自己帳號的局＋瀏覽器記得讀取碼的局。 */
export async function fetchPracticeHistory(): Promise<PracticeHistoryList> {
  const keys = readPracticeLinks().map((l) => ({ gameId: l.gameId, key: l.key }));
  const res = await emitWithAck<{ ok: boolean; error?: string } & Partial<PracticeHistoryList>>('practice:history-list', { keys });
  if (!res?.ok || !Array.isArray(res.games)) throw new Error(res?.error || tx('讀取練習局失敗'));
  return { games: res.games, days: res.days ?? 30, maxGames: res.maxGames ?? 50 };
}

/** 打開「我的練習局」裡的一局（`key`：連結裡的讀取碼；沒給就用瀏覽器記得的）。 */
export async function fetchPracticeHistoryGame(gameId: string, key?: string): Promise<PracticeTracePayload> {
  const k = key ?? practiceLinkKey(gameId);
  const res = await emitWithAck<{ ok: boolean; payload?: PracticeTracePayload; error?: string }>(
    'practice:history-get',
    { gameId, ...(k ? { key: k } : {}) },
  );
  if (!res?.ok || !res.payload) throw new Error(res?.error || tx('讀取這一局失敗'));
  return res.payload;
}

/**
 * Start a practice game with `options` (setup card and 「再練一局」). Shows
 * RoomPage's "連線中…" state until the started room arrives; on failure goes
 * back to the practice setup page with a toast built by `errorText`.
 */
export async function startPractice(options: PracticeOptions, errorText: (error: string) => string): Promise<boolean> {
  const { setGameState, setRoom, addToast } = useGameStore.getState();
  usePracticeStore.getState().setLastOptions(options);
  try {
    // Drop a previous (ended) practice room so the spinner shows, not its review.
    setRoom(null);
    setGameState('lobby');
    await createPracticeRoom(options);
    // The #practice deep link has done its job (App normally consumes it already).
    if (window.location.hash === '#practice') {
      try { window.history.replaceState(pageOnlyState(window.history.state), '', `${window.location.pathname}${window.location.search}`); } catch { /* ignore */ }
    }
    return true;
  } catch (err) {
    setGameState('practice');
    addToast(errorText(err instanceof Error ? err.message : String(err)), 'error');
    return false;
  }
}
