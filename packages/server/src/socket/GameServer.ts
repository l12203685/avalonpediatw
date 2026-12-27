import { Server as SocketIOServer, Socket } from 'socket.io';
import { v4 as uuidv4 } from 'uuid';
import { Room, Player, User, AVALON_CONFIG, TimerConfig, TimerMultiplier, isTimerMultiplier, knightName, type Role } from '@avalon/shared';
import { RoomManager } from '../game/RoomManager';
import { setSharedRoomManager } from '../game/roomManagerSingleton';
import { GameEngine } from '../game/GameEngine';
import { assassinatorRole, isAssassinator } from '../game/assassinator';
import { padBotTeam } from '../ai/BotTeamPadding';
import { getAsyncNotifier } from '../services/AsyncNotifier';
import { HeuristicAgent } from '../ai/HeuristicAgent';
import { OPPONENT_LABEL, PROFILE_OVERRIDES, opponentTypeOfTable, overridesForTable, type OpponentType } from '../ai/humanProfile';
import { liveTableS } from '../ai/tableStrength';
import {
  DEFAULT_KNIGHT_ID, createKnightAgent, getKnight, knightsForLineup, knightsForSeats, listKnightSummaries, nextKnightSeatName, resolveKnightId,
} from '../arena/knights';
import { KnightAgent } from '../arena/knightAgent';
import { chatMoodTarget, classifyChatMood, mentionedSeats } from '../arena/chatMood';
import { hasLakeApi } from '../ai/LakePolicy';
import { lakeStartOf } from '../ai/BlueRound47';
import { privateLakeResults, publicLakeHistory } from '../ai/lakeRecords';
import { PlayerObservation, AvalonAgent } from '../ai/types';
import { gameIdOf } from '../ai/gameId';
import { clearSharedRecords } from '../ai/sharedObs';
import {
  ASSASSIN_ASK_TEXT, AssassinCommandWait, RED_TALK_SUBMIT_DELAY_MS, assassinAutoNotice, assassinAutoStabEnabled, assassinWaitDeadline,
  autoStabRuleText, autoStabText, autoSuggestionText, disconnectStabText, humanAssassinAutoDeadline, pickShownSuggestion, redAssassinView, redTalkEnabled,
  redViewMessage, seatLabel,
} from '../ai/redAssassinTalk';
import { SocketRateLimiter } from '../middleware/rateLimit';
import { guardedSocketOn } from './guardedSocketOn';
import { LobbyChatBuffer, LobbyChatMessage } from './LobbyChatBuffer';
import {
  saveRoom,
  updateRoomState,
  saveGameRecords,
  saveGameEvents,
  awardBadges,
  DbGameRecord,
} from '../services/supabase';
import { GameHistoryRepository } from '../services/GameHistoryRepository';
import { GameHistoryRepositoryV2 } from '../services/GameHistoryRepositoryV2';
import { buildV2RecordFromRoom } from '../services/liveGameToV2';
import { ComputedStatsRepositoryV2 } from '../services/ComputedStatsRepositoryV2';
import { archiveGameRecordToGitHub } from '../services/GitHubGameArchive';
import {
  buildCorpusFromAiRoomGame,
  buildCorpusFromPracticeGame,
  flushLearningCorpus,
  recordLearningCorpus,
  type LearningCorpusChatSignal,
  type LearningCorpusRecord,
} from '../services/aiLearningCorpus';
import {
  explainAssassination,
  explainLakeClaim,
  explainLakeTarget,
  explainQuestCard,
  explainTeamProposal,
  explainTeamVote,
  explainEvidenceSteps,
  explainSnapshot,
  tuningOf,
  type DecisionExplanation,
} from '../ai/explain';
import { plainFallback } from '../ai/explainPlain';
import { PRACTICE_LIMITS, PracticeSessions, sanitizeFlagNote } from '../practice/PracticeSessions';
import {
  createPracticeReportWriter,
  practiceReportUnavailableReason,
  type PracticeFlagRow,
  type PracticeFlagSink,
  type PracticeReportStatus,
} from '../practice/PracticeReportWriter';
import { getPracticeReportDiscord, type PracticeReportCopy } from '../practice/PracticeReportDiscord';
import {
  createPracticeExploitSheetWriter,
  getPracticeExploitAskCounter,
  isNoteworthy,
  isPracticeExploitAskEnabled,
  parseExploitChoices,
  pickFollowUp,
  sanitizeExploitText,
  PRACTICE_FOLLOW_UP_WAIT_MS,
  PRACTICE_WHOLE_GAME_MAX,
  type PracticeExploitAskResult,
  type PracticeExploitRow,
  type PracticeExploitSink,
} from '../practice/PracticeExploitReport';
import { detectPracticeExploits } from '../practice/exploitFlags';
import {
  buildPracticeGameRecord,
  createPracticeHistoryStore,
  newPracticeHistoryToken,
  hashPracticeHistoryToken,
  isUnfinishedRecord,
  practiceHistoryUnavailableReason,
  seatKey,
  PRACTICE_HISTORY_DAYS,
  PRACTICE_HISTORY_MAX_PER_PLAYER,
  type PracticeGameRecord,
  type PracticeUnfinishedReason,
  type PracticeHistoryStatus,
  type PracticeHistoryStore,
  type StoredPracticeGame,
} from '../practice/PracticeHistoryStore';
import type { PracticeSession } from '../practice/PracticeSessions';
import { getInGameFeedback } from '../inGameFeedback';
import type { LiveRoomCounts } from '../services/deploySafety';
import {
  LIVE_RESTORED_TEXT,
  LIVE_RESUME_FLOOR_MS,
  LIVE_SAVING_TEXT,
  LIVE_SNAPSHOT_VERSION,
  type LiveRestore,
  type LiveRoomSnapshot,
  type LiveSnapshotFile,
  type LiveSnapshotHost,
} from './liveSnapshot';
import { PracticeExplainQueue } from './practiceExplainQueue';
import { LAKE_CHAT_SUFFIX, getLakeChatWatcher } from '../game/lakeChatDeclare';
import {
  PRACTICE_PLAYER_COUNT,
  PRACTICE_ROOM_PREFIX,
  isPracticeRoomId,
  parsePracticeOptions,
  seatLabelZh,
  type PracticeDecisionKind,
  type PracticeFlagResult,
  type PracticeHistoryInfo,
  type PracticeTraceEntry,
  type PracticeTracePayload,
} from '../practice/types';
import {
  DUO_GUEST_GAME_SUFFIX,
  DUO_ROOM_PREFIX,
  DUO_SUBSTITUTE_NAME,
  DUO_USED_INVITE_ERROR,
  DuoLobby,
  createDuoRecordStore,
  distinctKnight,
  emptyRecordView,
  flipRecordView,
  isDuoRoomId,
  normalizeDuoCode,
  summarizeDuoGame,
  type DuoMember,
  type DuoRecordStore,
  type DuoSeries,
  type DuoGameSummary,
  type DuoStateView,
} from '../practice/duo';
import { duoBotSeats, duoLineup } from '../practice/duoLineup';
import { createDuoInviteStore, type DuoInviteStore } from '../practice/duoInvites';
import { flaggedFor, isPracticeHuman, practiceHumans } from '../practice/PracticeSessions';
import { getPlayerKnightsStore } from '../services/playerKnightsStore';
import { KnightLineTalk } from '../arena/knightLineTalk';
import type { KnightLines } from '../services/knightLines';

// Rate limiters for different events
const voteLimiter = new SocketRateLimiter({
  windowMs: 1000, // 1 second
  maxRequests: 1, // Max 1 vote per second
});

const chatLimiter = new SocketRateLimiter({
  windowMs: 1000, // 1 second
  maxRequests: 2, // Max 2 messages per second
});

// #63 — lobby (main page) public chat rate limiter. Slightly stricter than the
// in-room chat because a single noisy client is visible to every lobby visitor.
const lobbyChatLimiter = new SocketRateLimiter({
  windowMs: 2000,
  maxRequests: 2,
});

// ─── Discord role-reveal lazy loader ─────────────────────────────────────
//
// `src/bots/**/*` is excluded from the server TypeScript build (pre-existing
// discord.js typing issues in that subtree), so `dist/bots/` is never emitted
// and a static import would fail at build time. We keep the runtime dynamic
// and cache the load outcome in module scope so failed loads warn exactly
// once on first use — not every time a game starts — and successful loads
// avoid paying the require cost on every subsequent game.
type RoleRevealFn = (room: Room) => Promise<unknown>;
let cachedRoleRevealFn: RoleRevealFn | null = null;
let roleRevealLoadAttempted = false;
let roleRevealLoadFailed = false;

function getRoleRevealFn(): RoleRevealFn | null {
  if (roleRevealLoadAttempted) {
    return roleRevealLoadFailed ? null : cachedRoleRevealFn;
  }
  roleRevealLoadAttempted = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('../bots/discord/roleReveal');
    const fn = mod?.sendRoleRevealToRoom;
    if (typeof fn !== 'function') {
      roleRevealLoadFailed = true;
      console.warn('[roleReveal] module loaded but sendRoleRevealToRoom is not a function — DM reveal disabled');
      return null;
    }
    cachedRoleRevealFn = fn as RoleRevealFn;
    return cachedRoleRevealFn;
  } catch (loadErr) {
    roleRevealLoadFailed = true;
    const msg = loadErr instanceof Error ? loadErr.message : String(loadErr);
    console.warn(`[roleReveal] DM helper not available — disabled for this process (${msg})`);
    return null;
  }
}

function roomHasDiscordPlayer(room: Room): boolean {
  for (const pid of Object.keys(room.players)) {
    if (pid.startsWith('discord:')) return true;
  }
  return false;
}

/**
 * 刺殺期限看門狗的一筆（`GameServer.assassinWatches`）。
 *   - bot：刺客是機器人、在等紅方真人隊友的「/刺殺 N」；`picks[0]` = 到期要刺的人（聊天裡 `assassinAutoNotice` 講過的那一家）。
 *   - human：刺客是真人；`picks` = 紅方機器人在聊天說過的第一人選（發言順序），到期照 `pickShownSuggestion` 選。
 */
interface AssassinWatch {
  kind: 'bot' | 'human';
  assassinId: string;
  /** 最晚什麼時候刺（epoch ms，已乘 `redTalkWaitScale`）。 */
  deadlineAt: number;
  picks: string[];
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * Resolve a player's 1-based seat number from `room.players` (insertion-order
 * keyed). Returns the display string — '0' when seat is 10 (paper scoresheet
 * convention; mirrors `web/src/utils/seatDisplay.ts`), otherwise the decimal.
 *
 * Used by lake-declare system chat (#10 spec — Edward 2026-04-26 18:35) to
 * format「系統: N>M o/x」compactly. Returns '?' for unknown ids.
 */
function seatOfInRoom(playerId: string, room: Room): string {
  const ids = Object.keys(room.players);
  const idx = ids.indexOf(playerId);
  if (idx < 0) return '?';
  const seat = idx + 1;
  return seat === 10 ? '0' : String(seat);
}

// ─── ChatMirror (#82) lazy loader ─────────────────────────────────────────
//
// Same dynamic-require pattern as roleReveal above — `src/bots/**/*` is
// excluded from the TypeScript build, so a static import would break `dist/`.
// ChatMirror is optional for the socket hot path: if the env vars or bot
// clients aren't ready, fanout() is a no-op and the lobby emit is unaffected.
//
// We capture the module exports rather than a single function so we can
// both build + retrieve the singleton here.
type MirrorInstance = {
  fanout: (msg: LobbyChatMessage) => Promise<void>;
  setLobbyIngest?: (fn: (msg: LobbyChatMessage) => void) => void;
};
type ChatMirrorModule = {
  initializeChatMirror: (cfg: unknown) => MirrorInstance;
  getChatMirror: () => MirrorInstance | null;
};
let cachedChatMirrorMod: ChatMirrorModule | null = null;
let chatMirrorLoadAttempted = false;
let chatMirrorLoadFailed = false;

function getChatMirrorModule(): ChatMirrorModule | null {
  if (chatMirrorLoadAttempted) {
    return chatMirrorLoadFailed ? null : cachedChatMirrorMod;
  }
  chatMirrorLoadAttempted = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('../bots/ChatMirror');
    if (typeof mod?.initializeChatMirror !== 'function') {
      chatMirrorLoadFailed = true;
      console.warn('[ChatMirror] module loaded but initializeChatMirror missing — mirror disabled');
      return null;
    }
    cachedChatMirrorMod = mod as ChatMirrorModule;
    return cachedChatMirrorMod;
  } catch (loadErr) {
    chatMirrorLoadFailed = true;
    const msg = loadErr instanceof Error ? loadErr.message : String(loadErr);
    console.warn(`[ChatMirror] not available — lobby mirror disabled (${msg})`);
    return null;
  }
}

/**
 * Best-effort fanout of a lobby message to LINE/Discord mirrors. Never throws.
 * Called after the socket emit so UI never waits on external network.
 */
function tryMirrorFanout(msg: LobbyChatMessage): void {
  const mod = getChatMirrorModule();
  if (!mod) return;
  const mirror = mod.getChatMirror();
  if (!mirror) return;
  // Fire-and-forget; errors are logged inside ChatMirror itself.
  mirror.fanout(msg).catch((err) => {
    console.warn('[ChatMirror] fanout promise rejected:', err);
  });
}

/**
 * 第 56b 回合 C（站長 2026-11-20「真人桌另一套」）：這一桌的機器人用哪一套策略層（`ai/humanProfile.ts`）。
 * 桌上沒有真人（全是機器人）→ `ai`（基準線＝自我對打量的那一套）；有真人 → 照桌上強度 S 分弱／一般／強真人桌
 * （`opponentTypeOfTable`；S 讀不到 → `avgHuman`）。
 */
export function opponentTypeForRoom(room: Pick<Room, 'players'>, tableS: number | null = null): OpponentType {
  return opponentTypeOfTable({ humans: humanNamesOfRoom(room).length, tableS });
}

/** 房內真人的顯示名字（機器人不算）；桌上強度 S 用（`ai/tableStrength.ts`）。 */
export function humanNamesOfRoom(room: Pick<Room, 'players'>): string[] {
  return Object.values(room.players).filter((p) => !p.isBot).map((p) => String(p.name ?? ''));
}

/**
 * Live bot Lady-of-the-Lake routing (2026-10-13). On by default: the bot's
 * own agent picks the target and the claim (`LakePolicy` with that bot's
 * `AgentTuning`, the same decisions self-play measures).
 * `AVALON_BOT_LAKE_VIA_AGENT=0` (or false / off / no) restores the
 * pre-2026-10-13 live behaviour for every bot: a uniformly random eligible
 * target, then good = truth / red = invert. Read on every bot lake.
 */
export function isBotLakeViaAgentEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.AVALON_BOT_LAKE_VIA_AGENT ?? '').trim().toLowerCase();
  return !(raw === '0' || raw === 'false' || raw === 'off' || raw === 'no');
}

/**
 * Faction guard on the bot quest-card path (S1-11, 2026-10-14; logic_audit.md
 * F16): a good player can only play success. The human socket path already
 * refuses a good "fail"; the bot path now enforces the same rule on whatever
 * the agent returned. Red bots are untouched.
 */
export function goodBotQuestCard(
  team: string | null | undefined,
  card: 'success' | 'fail',
): 'success' | 'fail' {
  if (team === 'good' && card === 'fail') {
    console.warn('[bot quest-vote] a good bot asked for a fail card; played success');
    return 'success';
  }
  return card;
}

// 網站「與機器人練習」: one new practice room per socket AND per player every
// 3 s at most (keyed separately, so reconnecting does not reset the limit).
const practiceCreateLimiter = new SocketRateLimiter({
  windowMs: 3000,
  maxRequests: 1,
});
/** 練習局一步決策的理由欄位（explain.ts 算的；可以晚一點才補進紀錄）。 */
type PracticeReasonFields = Pick<PracticeTraceEntry, 'reason' | 'rule' | 'suspectsLabel' | 'suspects' | 'suspectsNote' | 'knowledge' | 'plain'>;

/** 準備好、還沒記下的決策要算的理由：`steps` 是可以分段先算的部分（白話的「拿掉一件事重算」），`fill` 算出全部的欄位。 */
interface PracticeExplainWork {
  steps: Iterator<void>;
  fill: () => PracticeReasonFields;
}

/** 伺服器更新前拍照時，還沒算的理由最多當場算多久（全部房間合計；其餘的在關機前的等待裡已經分段算過）。 */
const LIVE_SNAPSHOT_EXPLAIN_BUDGET_MS = 1500;
/** 關機前（拍照之前）等還沒算的理由分段算完，最多等多久。 */
const SHUTDOWN_EXPLAIN_DRAIN_MS = 8000;
/** 伺服器更新前來不及算的理由：存檔裡寫這句，不留空白。 */
const PRACTICE_REASON_LOST = '（伺服器更新前來不及算出這一步的理由）';
/** 關機前（理由那段等完之後）：還在等追問的「練習被針對」照現況寫掉（不再等理由，還空著的寫「來不及算」），最多等多久。 */
const SHUTDOWN_EXPLOIT_WRITE_MS = 3000;
/**
 * 關機前（上面那段等完之後）：打完、理由還在補的練習局，不再等理由，當場存「我的練習局」和語料，最多等多久。
 * 合計：理由 8 秒 + 追問 3 秒 + 這裡 5 秒 + 拍照 1.5 秒 + 寫存檔，留在 Render 的 30 秒（index.ts 自己 25 秒就結束）裡面。
 */
const SHUTDOWN_END_SAVE_MS = 5000;

/** 等 `p`，最多 `ms` 毫秒（時間到就不等了；從不丟錯）。 */
function waitAtMost(p: Promise<unknown>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, Math.max(0, ms));
    const done = (): void => { clearTimeout(timer); resolve(); };
    p.then(done, done);
  });
}

/** 理由還是空的那幾步寫明「來不及算」（複本；原本那幾筆不動，跟拍照時一樣）。 */
function withLostReasons(session: PracticeSession): PracticeSession {
  if (!session.entries.some((e) => e.reason === '')) return session;
  return { ...session, entries: lostReasonEntries(session.entries) };
}

/** 同上，只換決策紀錄（複本）。 */
function lostReasonEntries(entries: readonly PracticeTraceEntry[]): PracticeTraceEntry[] {
  return entries.map((e) => (e.reason === '' ? { ...e, reason: PRACTICE_REASON_LOST } : e));
}

/** 學習語料加上罵／誇訊號（沒有就原樣）。 */
function attachChatSignals(rec: LearningCorpusRecord, signals: LearningCorpusChatSignal[] | undefined): LearningCorpusRecord {
  return signals && signals.length > 0 ? { ...rec, chatSignals: signals } : rec;
}

/** 存「我的練習局」要的、房間清掉就讀不到的東西（座位裡的 AI騎士、雙人瓦摘要）：先讀好。 */
interface PracticeHistoryPre {
  seats: PracticeTracePayload['seats'];
  ownerDuo: DuoGameSummary | undefined;
  guestDuo: DuoGameSummary | undefined;
}

/**
 * 練習局打完那一刻先拍下的東西：理由補完要等好幾秒，這段時間房間可能被清掉
 * （disposePracticeRoom 會清掉 botKnights、罵／誇訊號、玩家的連線對照），之後的語料、存檔、局後回顧都用這份。
 */
interface PracticeEndCapture extends PracticeHistoryPre {
  /** 這一房的機器人 → 帶的 AI騎士。 */
  botKnights: ReadonlyMap<string, string>;
  chatSignals: LearningCorpusChatSignal[] | undefined;
  /** 局結束時每位真人的連線（送局後回顧時，他現在的連線找不到才用；那條連線還在才送）。 */
  sockets: ReadonlyMap<string, string>;
}

/** 「這步怪怪的」寫進「練習回報」的一列。`knightName`：不是百科的 AI騎士 做的決定，理由前面標出是哪一位。 */
function practiceFlagRow(roomId: string, entry: PracticeTraceEntry, knightName: string, note: string): PracticeFlagRow {
  return {
    at: Date.now(),
    roomId,
    round: entry.round,
    attempt: entry.attempt,
    botSeat: entry.botSeat,
    botRole: entry.botRole,
    kind: entry.kind,
    decision: entry.action,
    reason: [knightName ? `［${knightName}］` : '', entry.reason, entry.rule ? `規則：${entry.rule}` : '', entry.knowledge ?? '']
      .filter(Boolean)
      .join(' '),
    note,
  };
}

// 「我的練習局」：列表、打開一局（讀私人試算表）每人每分鐘最多 30 次。
const practiceHistoryLimiter = new SocketRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
});

export interface GameServerOptions {
  /**
   * Multiplier for every bot "thinking" delay (default 1 = production
   * timing). Tests pass a small value so a full game finishes in seconds.
   */
  botDelayScale?: number;
  /**
   * Multiplier for the red assassination-discussion waits (`ai/redAssassinTalk.ts`: how long a bot assassin waits for
   * 「/刺殺 N」 and the few seconds before it acts on one). Default 1 = production timing; game-flow tests that only need
   * the game to finish pass a small value.
   */
  redTalkWaitScale?: number;
  /**
   * Where 「這步怪怪的」 practice reports go. Default: the Sheets writer built
   * from GOOGLE_SERVICE_ACCOUNT_JSON (`createPracticeReportWriter`); `null`
   * = saving unavailable. Tests inject a fake sink.
   */
  practiceReportSink?: PracticeFlagSink | null;
  /**
   * (2026-10-14 Edward：練習回報也貼到大劍管理員) Where a copy of each saved report is
   * posted. Default: the Discord admin-channel copier (`getPracticeReportDiscord`) —
   * unless `practiceReportSink` is injected (tests), then none unless given here.
   */
  practiceReportDiscord?: PracticeReportCopy | null;
  /**
   * Where practice 「被針對」 answers / auto-flags go (practice/PracticeExploitReport.ts). Default: the
   * Sheets writer from env — unless `practiceReportSink` is injected (tests), then none unless given here.
   */
  practiceExploitSink?: PracticeExploitSink | null;
  /**
   * 「我的練習局」存在哪裡（practice/PracticeHistoryStore.ts）。Default: the private sheet from env — unless
   * `practiceReportSink` is injected (tests), then none unless given here.
   */
  practiceHistoryStore?: PracticeHistoryStore | null;
  /**
   * 雙人瓦兩位玩家之間的對戰紀錄（practice/duo.ts）。Default: the private sheet from env（同「我的練習局」），沒有就放記憶體 —
   * unless `practiceReportSink` is injected (tests), then memory.
   */
  duoRecordStore?: DuoRecordStore;
  /** 雙人瓦的邀請存檔（practice/duoInvites.ts；伺服器重開後邀請照樣能用）。Default: 同上的私人試算表，沒有就放記憶體。 */
  duoInviteStore?: DuoInviteStore;
}

export class GameServer implements LiveSnapshotHost {
  private io: SocketIOServer;
  private roomManager: RoomManager;
  // 網站「與機器人練習」(2026-10-13): practice-room registry + bot decision traces.
  private practice: PracticeSessions = new PracticeSessions();
  private practiceSink: PracticeFlagSink | null;
  private practiceSinkStatus: PracticeReportStatus;
  private practiceDiscord: PracticeReportCopy | null;
  private practiceExploitSink: PracticeExploitSink | null;
  private practiceHistory: PracticeHistoryStore | null;
  private practiceHistoryStatus: PracticeHistoryStatus;
  /** 練習局結束後的回報／回饋改了狀態 → 稍等一下再寫回「我的練習局」（同一局合併成一次）。 */
  private practiceHistorySyncTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  /** 「我的練習局」裡已清掉的局：上一則回報的時間（同一局兩則至少隔 2 秒）。 */
  private storedFlagLastAt: Map<string, number> = new Map();
  /** 練習局：準備好、還沒記下的決策 → 算理由的函式（記下時排進 practiceExplains）。 */
  private practiceExplainPending: WeakMap<object, PracticeExplainWork> = new WeakMap();
  /** 練習局：記下了、理由還沒算的決策（空檔分段算；要用之前 await flush，見 socket/practiceExplainQueue.ts）。 */
  private practiceExplains = new PracticeExplainQueue();
  /**
   * 練習局打完、理由還在補的那段時間（本機 12～20 秒，0.1 CPU 更久）：局後要做的事（語料、存「我的練習局」、局後回顧）還沒做完。
   * 這段時間玩家可能按再來一局或離開（房間清掉）：寫回「我的練習局」的那幾個地方先等這份做完，順序才不會反過來。
   */
  private practiceEndSaves: Map<string, Promise<void>> = new Map();
  /** 上面那幾房：不等理由了、當場存（關機用；還沒算的理由寫明「來不及算」）。 */
  private practiceEndForce: Map<string, () => void> = new Map();
  /** 練習局寫進語料、還沒寫完的（關機前等它們）。 */
  private practiceCorpusWrites: Set<Promise<unknown>> = new Set();
  /** 沒打完就清掉的練習局「未完成」存檔、還沒寫完的（理由算完才存，可能拖好幾秒；關機前等它們）。 */
  private practiceUnfinishedSaves: Set<Promise<void>> = new Set();
  /** 練習局打完寫過語料（這個程序裡）：關機時要再刷一次語料（index.ts 那一次可能在寫進來之前就刷完了）。 */
  private practiceCorpusDirty = false;
  /**
   * 練習局寫進語料的筆數（這個程序裡，只增不減）。開了 GitHub 批次時，寫語料的 promise 在放進批次時就好了，還沒真的刷出去：
   * 關機刷語料的期間又寫進來的（`practiceCorpusWrites` 已經空了）只能靠這個數字看出來，再刷一次（#544）。
   */
  private practiceCorpusSeq = 0;
  /** 關機中（等理由那段 drainAll 時間到之後，見 stopWaitingForPracticeReasons）：打完的練習局不等理由，當場存。 */
  private practiceEndNow = false;
  // 雙人瓦（站長 2026-12-03）：邀請、兩位玩家各帶哪一位騎士（practice/duo.ts）；對局本身是一間練習房（session.duo）。
  private duo: DuoLobby = new DuoLobby();
  private duoRecords: DuoRecordStore;
  private duoInvites: DuoInviteStore;
  private readonly botDelayScale: number;
  private readonly redTalkWaitScale: number;
  // `${roomId}:${round}:${holderId}` of bot lake inspections already queued.
  private pendingBotLake: Set<string> = new Set();
  private gameEngines: Map<string, GameEngine> = new Map();
  // botId → HeuristicAgent instance (for bot-controlled players)
  private botAgents: Map<string, AvalonAgent> = new Map();
  /** 第 56b 回合 C：每個機器人現在的策略層（沒有記錄 = `ai`，`addBotToRoom` 建的就是基準線）。 */
  private botProfiles: Map<string, OpponentType> = new Map();
  /**
   * 指定了哪一位 AI騎士 的機器人（站長 2026-11-26「練習台想呼叫AI騎士_ED」；`arena/knights.ts`）。
   * 沒有記錄 = 沒指定（AI騎士_百科）。開局時 `applyOpponentProfile` 把騎士的開關蓋在這一桌的策略層上。
   * 伺服器更新時跟著存檔走（`liveSnapshot.ts` 的 bots[].knight），接回來的房間還是同一位騎士。
   */
  private botKnights: Map<string, string> = new Map();
  /**
   * 附加功能「發言狀態影響行為」的量測掛鉤（站長 2026-11-30）：這一局真人說的罵／誇（誰說、第幾局、點了誰；不存原文），
   * 完局時跟著學習語料存（`chatSignals`）。以引擎區分局（同一間房的下一局重新開始）。
   */
  private chatMoodSignals: Map<string, { engine: unknown; signals: LearningCorpusChatSignal[] }> = new Map();
  /** AI騎士 個性化發言（站長 2026-12-09，`arena/knightLineTalk.ts`）：每間房這一局誰說過哪個時機。 */
  private readonly knightLineTalk = new KnightLineTalk();
  /**
   * 刺殺階段紅方討論（站長 2026-11-25，`ai/redAssassinTalk.ts`）：紅方有真人時，每間房這一局的狀態——紅方機器人說過看法了沒、
   * 刺客機器人在等的隊友指令（`wait`）與它的計時器。紅方全是機器人的房間不會有這筆。
   */
  private redTalk: Map<string, { engine: GameEngine; assassinId: string | null; wait: AssassinCommandWait | null; timer: ReturnType<typeof setInterval> | null; shown?: string[] }> = new Map();
  /**
   * 刺殺期限看門狗（站長 2026-12-09 新規則，轉述：刺殺等超過 5 分鐘就刺 AI 建議的對象）。每間房最多一筆，用 `assassinWatchMap()` 取
   * （測試用 Object.create 造的 GameServer 沒有跑欄位初始化）。不靠 `pollRedTalk` 的計時器、也不綁 engine：同一間房還在刺殺階段，
   * engine 被換掉或紅方討論的計時器被停掉，期限到時一樣用當下的 engine 刺下去。局結束（`onGameEnded`）時清掉。
   */
  private assassinWatches?: Map<string, AssassinWatch>;
  /** 這一局是伺服器替真人刺客代刺的（5 分鐘代刺、斷線自動刺殺；`onGameEnded` 讀一次就清掉；學習語料不能當成真人的選擇）。 */
  private autoStabbedRooms?: Set<string>;
  /**
   * 開局時桌上強度 S（真人的顯示名字 → 網站 Elo 的 PR 平均，`ai/tableStrength.ts`，讀網站同一份 analysis_cache.json）；
   * 讀不到 → null（一般真人桌）。測試可以換掉。
   */
  private tableStrengthOf: (humanNames: readonly string[]) => number | null = liveTableS;
  // uid → supabase UUID (set from socket.data.supabaseId on join/create)
  private supabaseIds: Map<string, string> = new Map();
  // roomId → start timestamp (ms)
  private roomStartTimes: Map<string, number> = new Map();
  // playerId → socketId (for per-player state delivery)
  private playerToSocket: Map<string, string> = new Map();
  // roomId → Set of spectator socketIds
  private spectators: Map<string, Set<string>> = new Map();
  // #63 — ring buffer for the main-page public chat. Memory-only by design
  // (MVP scope); persistent sync is tracked under #82.
  private lobbyChat: LobbyChatBuffer = new LobbyChatBuffer();
  /** 伺服器要關了（SIGTERM，已經存檔）：不再收對局動作。 */
  private frozen = false;
  /** 伺服器更新後接回來的房間 → 還沒看到「已恢復進度」那句的真人。 */
  private restoredGreeting: Map<string, Set<string>> = new Map();
  /** 伺服器更新時保存進度（socket/liveSnapshot.ts）；index.ts 接上。 */
  private liveRestore: LiveRestore | null = null;

  constructor(io: SocketIOServer, options: GameServerOptions = {}) {
    this.io = io;
    this.roomManager = new RoomManager();
    const scale = options.botDelayScale;
    this.botDelayScale = typeof scale === 'number' && Number.isFinite(scale) && scale >= 0 ? scale : 1;
    const talkScale = options.redTalkWaitScale;
    this.redTalkWaitScale = typeof talkScale === 'number' && Number.isFinite(talkScale) && talkScale >= 0 ? talkScale : 1;
    if (options.practiceReportSink !== undefined) {
      this.practiceSink = options.practiceReportSink;
      this.practiceSinkStatus = options.practiceReportSink ? 'ok' : 'no-credentials';
    } else {
      const built = createPracticeReportWriter(process.env);
      this.practiceSink = built.writer;
      this.practiceSinkStatus = built.status;
    }
    this.practiceDiscord = options.practiceReportDiscord !== undefined
      ? options.practiceReportDiscord
      : options.practiceReportSink !== undefined ? null : getPracticeReportDiscord();
    if (options.practiceExploitSink !== undefined) {
      this.practiceExploitSink = options.practiceExploitSink;
      getPracticeExploitAskCounter().sheetStatus = options.practiceExploitSink ? 'ok' : 'disabled';
    } else if (options.practiceReportSink !== undefined) {
      this.practiceExploitSink = null;
    } else {
      const built = createPracticeExploitSheetWriter(process.env);
      this.practiceExploitSink = built.writer;
      getPracticeExploitAskCounter().sheetStatus = built.status;
    }
    if (options.practiceHistoryStore !== undefined) {
      this.practiceHistory = options.practiceHistoryStore;
      this.practiceHistoryStatus = options.practiceHistoryStore ? 'ok' : 'disabled';
    } else if (options.practiceReportSink !== undefined) {
      this.practiceHistory = null;
      this.practiceHistoryStatus = 'disabled';
    } else {
      const built = createPracticeHistoryStore(process.env);
      this.practiceHistory = built.store;
      this.practiceHistoryStatus = built.status;
    }
    this.duoRecords = options.duoRecordStore
      ?? (options.practiceReportSink !== undefined ? createDuoRecordStore({}) : createDuoRecordStore(process.env));
    this.duoInvites = options.duoInviteStore
      ?? (options.practiceReportSink !== undefined ? createDuoInviteStore({}) : createDuoInviteStore(process.env));
    // Make the same RoomManager visible to non-socket callers (Discord /
    // LINE bot handlers) so a room created via /create can be started,
    // joined, and ended from either the web or Discord. Without this wiring
    // the bot throws "RoomManager not initialised" on its first command.
    setSharedRoomManager(this.roomManager);
  }

  /**
   * 「現在合併會不會打斷人？」（站長 2026-11-26，services/deploySafety.ts）：只有數字，沒有房間代號、名字。
   * 真人 = 不是機器人；「連線中」= status 不是 disconnected。
   */
  public liveCounts(): LiveRoomCounts {
    const counts: LiveRoomCounts = {
      roomsInGame: 0,
      roomsInGameWithHumans: 0,
      roomsInGameHumansAway: 0,
      roomsInGameBotsOnly: 0,
      roomsInLobbyWithHumans: 0,
      practiceInGame: 0,
      redTalkWaits: 0,
      practiceExploitPending: 0,
    };
    for (const room of this.roomManager.getAllRooms()) {
      const humans = Object.values(room.players).filter((p) => !p.isBot);
      const connected = humans.some((p) => p.status !== 'disconnected');
      if (room.state === 'lobby') {
        if (connected) counts.roomsInLobbyWithHumans += 1;
        continue;
      }
      if (room.state === 'ended') continue;
      if (this.practice.has(room.id)) {
        if (humans.length > 0) counts.practiceInGame += 1;
        continue;
      }
      counts.roomsInGame += 1;
      if (connected) counts.roomsInGameWithHumans += 1;
      else if (humans.length > 0) counts.roomsInGameHumansAway += 1;
      else counts.roomsInGameBotsOnly += 1;
    }
    for (const st of this.redTalk.values()) {
      if (st.wait && !st.wait.done) counts.redTalkWaits += 1;
    }
    for (const roomId of this.practice.roomIds()) {
      if (this.practice.get(roomId)?.exploit?.pending) counts.practiceExploitPending += 1;
    }
    return counts;
  }

  // ─── 伺服器更新時保存進度（站長 2026-11-26，socket/liveSnapshot.ts）─────────────

  /** index.ts 接上（之後玩家重連到還不在的房間時，先看一次存檔）。 */
  public attachLiveRestore(lr: LiveRestore | null): void {
    this.liveRestore = lr;
  }

  public hasRoom(roomId: string): boolean {
    return !!this.roomManager.getRoom(roomId);
  }

  /** 寫掉還在記憶體、重啟會丟的：遊戲內回饋（每一局收掉、寫進試算表）、練習局還在等追問的回答。 */
  public async flushPendingWrites(): Promise<void> {
    const feedback = getInGameFeedback().closeAll();
    // 練習局還沒算的理由：拍照（buildLiveSnapshot，不能等）之前先分段算掉，最多等 SHUTDOWN_EXPLAIN_DRAIN_MS。
    await this.practiceExplains.drainAll(SHUTDOWN_EXPLAIN_DRAIN_MS);
    // 時間到了：從這裡起不再等理由（空檔不再自己算、補理由的迴圈都停掉，CPU 留給下面的寫出和存檔；佇列留著給拍照）。
    this.stopWaitingForPracticeReasons();
    // 還在等追問的：照現況寫掉，不再等理由（還空著的寫「來不及算」），最多等 SHUTDOWN_EXPLOIT_WRITE_MS——
    // 後面打完的練習局存檔和拍照一定要輪得到。
    const exploits: Promise<unknown>[] = [];
    for (const roomId of this.practice.roomIds()) {
      const session = this.practice.get(roomId);
      if (session?.exploit?.pending) exploits.push(this.flushPracticeExploitPending(session, { late: true }));
    }
    // 遊戲內回饋也有時限（試算表卡住不能擋到後面的存檔和拍照；寫入照樣在背景繼續）。
    await Promise.allSettled([waitAtMost(feedback, SHUTDOWN_EXPLOIT_WRITE_MS), waitAtMost(Promise.allSettled(exploits), SHUTDOWN_EXPLOIT_WRITE_MS)]);
    // 已經打完的練習局拍照不會存（buildLiveSnapshot 跳過 ended）：理由還沒補完的不等了，當場存。
    await this.finishPracticeEndSavesNow(SHUTDOWN_END_SAVE_MS);
  }

  /**
   * 關機：打完、局後存檔還沒做完的練習局一定要存——理由還在補的不等了（還空著的寫「來不及算」），當場存「我的練習局」、寫語料，
   * 再把語料刷出去。全部最多等 `budgetMs`。從不丟錯。
   */
  private async finishPracticeEndSavesNow(budgetMs: number): Promise<void> {
    this.stopWaitingForPracticeReasons();
    // 沒有要存的、這個程序也沒寫過練習局語料：不多等、不多刷。
    // （沒打完就清掉的那幾局的「未完成」存檔也算：理由停掉後才開始寫，程序先結束就沒存到。）
    const pendingSaves = (): number => this.practiceEndSaves.size + this.practiceCorpusWrites.size + this.practiceUnfinishedSaves.size;
    if (pendingSaves() === 0 && !this.practiceCorpusDirty) return;
    const deadline = performance.now() + budgetMs;
    const left = (): number => Math.max(0, deadline - performance.now());
    for (;;) {
      // 等的時候又有存檔或語料進來（例如剛好在這段時間打完的）：再催一次、再等，直到都做完或時間到。
      while (left() > 0 && pendingSaves() > 0) {
        for (const force of [...this.practiceEndForce.values()]) force();
        await waitAtMost(Promise.allSettled([...this.practiceEndSaves.values(), ...this.practiceCorpusWrites, ...this.practiceUnfinishedSaves]), left());
      }
      // index.ts 關機時也刷一次，但可能在這幾筆寫進來之前就刷完了；正在刷的那一次不含這幾筆，所以刷兩次。
      // （存檔和語料在前面 drainAll 的等待裡就寫完了也要刷：那時候 index.ts 那一次可能已經刷過。）
      const seq = this.practiceCorpusSeq;
      await waitAtMost(Promise.resolve().then(() => flushLearningCorpus()).then(() => flushLearningCorpus()), left());
      // 刷語料的時候又有局打完（拍照不存打完的局）：還有時間就再等它存完、再刷兩次。看筆數不只看還沒寫完的：開了 GitHub 批次時，
      // 刷的期間寫進來的那筆可能已經「寫完」（只是放進批次），存檔也在刷完前寫好——`pendingSaves()` 是 0，但那筆還沒刷出去（#544）。
      if (left() <= 0 || (pendingSaves() === 0 && this.practiceCorpusSeq === seq)) return;
    }
  }

  /**
   * 關機：從這裡起不再等理由。打完的練習局（現在和之後打完的）當場存、還空著的理由寫「來不及算」（practiceGameEnded、
   * savePracticeHistory 看 practiceEndNow）；空檔不再自己算、每一個補理由的迴圈（含房間清掉後拿出來算的）都停掉——
   * 不然在 0.1 CPU 上會一直搶關機存檔的時間。還在排隊的留著，拍照（buildLiveSnapshot 的 flushSync）照樣算。可以重複呼叫。
   */
  private stopWaitingForPracticeReasons(): void {
    this.practiceEndNow = true;
    this.practiceExplains.pauseIdle();
    for (const force of [...this.practiceEndForce.values()]) force();
    this.practiceExplains.cancelAllFlushes();
  }

  /**
   * 每一間有真人的房間（大廳裡有人連線中的、遊戲中的、練習中的）拍一張：房間、引擎、計時器還剩多久、密碼、機器人的策略層、
   * 開局時間、練習紀錄。只有機器人的房間不存（沒有人會丟掉東西）。
   */
  public buildLiveSnapshot(now: number = Date.now()): LiveSnapshotFile {
    const rooms: LiveRoomSnapshot[] = [];
    // 練習紀錄裡還在排隊的理由：存進檔案前補上（存檔接回來之後就沒辦法算了）。這裡不能等，所以全部房間合計只算
    // LIVE_SNAPSHOT_EXPLAIN_BUDGET_MS；關機前 flushPendingWrites 已經分段算過，剩下的通常是最後幾步。
    const explainStart = performance.now();
    for (const room of this.roomManager.getAllRooms()) {
      if (room.state === 'ended') continue;
      const players = Object.values(room.players);
      const humans = players.filter((p) => !p.isBot);
      if (humans.length === 0) continue;
      if (room.state === 'lobby' && !humans.some((p) => p.status !== 'disconnected')) continue;
      const inGame = room.state !== 'lobby';
      const engine = this.gameEngines.get(room.id);
      if (inGame && !engine) continue;
      const session = this.practice.get(room.id);
      if (session) {
        const budget = Math.max(0, LIVE_SNAPSHOT_EXPLAIN_BUDGET_MS - (performance.now() - explainStart));
        this.practiceExplains.flushSync(room.id, budget);
      }
      const supabaseIds: Record<string, string> = {};
      for (const p of players) {
        const sid = this.supabaseIds.get(p.id);
        if (sid) supabaseIds[p.id] = sid;
      }
      const snap: LiveRoomSnapshot = {
        room,
        engine: inGame && engine ? engine.serialize() : null,
        practiceConfig: engine?.getPracticeConfig() ?? null,
        timerRemainingMs: inGame && engine ? engine.getTimerRemainingMs(now) : null,
        password: this.roomManager.getRoomPassword(room.id),
        bots: players.filter((p) => p.isBot).map((p) => ({ id: p.id, profile: this.botProfiles.get(p.id) ?? null, knight: this.botKnights.get(p.id) ?? null })),
        startedAt: this.roomStartTimes.get(room.id) ?? null,
        supabaseIds,
        practice: session
          ? {
            ...session,
            // 來不及算的（理由還是空的）寫明，不存成空白。
            entries: session.entries.map((e) => (e.reason === '' ? { ...e, reason: PRACTICE_REASON_LOST } : e)),
            flaggedEntryIds: [...session.flaggedEntryIds],
          }
          : null,
      };
      rooms.push(JSON.parse(JSON.stringify(snap)) as LiveRoomSnapshot);
    }
    return { version: LIVE_SNAPSHOT_VERSION, savedAt: now, rooms };
  }

  /** 存好之後：不再收對局動作、機器人不再動；跟存起來的房間說一聲。 */
  public freezeForShutdown(roomIds: readonly string[]): void {
    this.frozen = true;
    // 拍完照了：還在排隊、還在算的理由都停掉（不再搶存檔的 CPU；之後也不會有人看）。
    // 先標成「不再等理由」（flushPendingWrites 出錯沒走到也一樣）：停掉之後放行的局後存檔，還空著的理由寫「來不及算」，不存空白。
    this.stopWaitingForPracticeReasons();
    this.practiceExplains.stop();
    for (const roomId of roomIds) this.emitSystemChat(roomId, LIVE_SAVING_TEXT);
  }

  /** 把存檔裡的房間接回來；已經有的房間不動（重複呼叫不會接兩次）。回接回來幾間。 */
  public restoreLiveSnapshot(file: LiveSnapshotFile, _now: number = Date.now()): number {
    let restored = 0;
    for (const snap of file.rooms) {
      try {
        if (this.restoreLiveRoom(snap)) restored += 1;
      } catch (err) {
        console.warn(`[live-state] a saved room could not be restored (${err instanceof Error ? err.name : 'error'})`);
        this.roomManager.deleteRoom(snap.room.id);
        this.gameEngines.get(snap.room.id)?.cleanup();
        this.gameEngines.delete(snap.room.id);
      }
    }
    return restored;
  }

  private restoreLiveRoom(snap: LiveRoomSnapshot): boolean {
    const roomId = snap.room.id;
    if (this.roomManager.getRoom(roomId)) return false;
    const humanIds: string[] = [];
    for (const p of Object.values(snap.room.players)) {
      if (p.isBot) continue;
      p.status = 'disconnected'; // 還沒連回來；重連時（handleJoinRoom）改回 active
      humanIds.push(p.id);
    }
    if (this.roomManager.rehydrate([snap.room]) !== 1) return false;
    const room = this.roomManager.getRoom(roomId)!;
    if (snap.password) this.roomManager.setRoomPassword(roomId, snap.password);
    const inGame = room.state !== 'lobby';
    const engine = this.createGameEngine(roomId, room);
    if (inGame && snap.engine) engine.loadState(snap.engine);
    if (snap.practiceConfig) engine.configurePractice(snap.practiceConfig);
    this.gameEngines.set(roomId, engine);
    for (const bot of snap.bots) {
      if (!room.players[bot.id]) continue;
      const profile = bot.profile !== null && bot.profile in PROFILE_OVERRIDES ? (bot.profile as OpponentType) : null;
      // 練習房再加練習房的開關（第 98 回合 B、C，`overridesForTable`）：和開局時 applyOpponentProfile 同一套。
      const overrides = profile ? overridesForTable(profile, { practice: isPracticeRoomId(roomId) }) : undefined;
      // 指定的 AI騎士 也接回來（不然接回來的房間會變回百科）；名冊裡已經沒有這一位 → 百科。
      const knightId = bot.knight === null ? null : getKnight(bot.knight) ? bot.knight : DEFAULT_KNIGHT_ID;
      if (knightId) this.botKnights.set(bot.id, knightId);
      else this.botKnights.delete(bot.id);
      const p = room.players[bot.id];
      const team = p.team === 'evil' ? 'evil' : p.team === 'good' ? 'good' : null;
      // 遊戲中：和開局時 applyOpponentProfile 一樣，騎士的開關（照這一局的角色、陣營）蓋在策略層上面、再加那位玩家的殘差層；
      // 大廳裡開局時才蓋。
      const agent = inGame && knightId && knightId !== DEFAULT_KNIGHT_ID
        ? createKnightAgent(bot.id, knightId, p.role, team, overrides)
        : new HeuristicAgent(bot.id, undefined, undefined, overrides);
      this.botAgents.set(bot.id, agent);
      if (profile) this.botProfiles.set(bot.id, profile);
      else this.botProfiles.delete(bot.id);
      // 機器人的記憶是從公開的派票、任務紀錄重算的（每次 act 都會把還沒看過的補上），開局知道的紅方在這裡給。
      if (inGame) agent.onGameStart(this.buildBotObservation(room, bot.id, engine, 'team_select'));
    }
    if (snap.startedAt !== null) this.roomStartTimes.set(roomId, snap.startedAt);
    for (const [pid, sid] of Object.entries(snap.supabaseIds)) this.supabaseIds.set(pid, sid);
    if (snap.practice) {
      this.practice.restore({
        ...snap.practice,
        flaggedEntryIds: new Set(snap.practice.flaggedEntryIds),
        lastActivityAt: Date.now(),
      });
    }
    if (inGame) {
      const isPractice = this.practice.has(roomId);
      const seatIds = Object.keys(room.players);
      if (!isPractice) {
        const botSeats = seatIds.flatMap((id, i) => (room.players[id].isBot ? [i + 1] : []));
        getInGameFeedback().startGame(roomId, { botSeats, seatCount: seatIds.length });
      }
      // 刺殺階段、紅方有真人、刺客是機器人：紅方討論會重新開始（機器人重講看法、重新等「/刺殺 N」），刺殺的計時器也重新算，
      // 不然等指令的時間會超過剩下的時間。其他階段照存檔時剩下的時間（至少 LIVE_RESUME_FLOOR_MS）。
      const reds = seatIds.filter((id) => room.players[id].team === 'evil');
      const killer = assassinatorRole(Object.values(room.players).map((p) => p.role));
      const assassinIsBot = !!killer && Object.values(room.players).some((p) => p.role === killer && p.isBot);
      const redTalkRestarts = room.state === 'discussion' && redTalkEnabled() && reds.some((id) => !room.players[id].isBot) && assassinIsBot;
      engine.resumeTimers(redTalkRestarts ? null : snap.timerRemainingMs, LIVE_RESUME_FLOOR_MS);
      this.scheduleBotActions(roomId);
    }
    if (humanIds.length > 0) this.restoredGreeting.set(roomId, new Set(humanIds));
    console.log(`[live-state] room restored (${room.state}, ${humanIds.length} human, ${snap.bots.length} bot)`);
    return true;
  }

  /** 接回來的房間：每個真人第一次連回來時，私下收到「伺服器更新完成，已恢復進度」。 */
  private greetRestored(socket: Socket, roomId: string, playerId: string): void {
    const waiting = this.restoredGreeting.get(roomId);
    if (!waiting?.delete(playerId)) return;
    if (waiting.size === 0) this.restoredGreeting.delete(roomId);
    // 晚一點送：重新整理的頁面要先收到房間、聊天框掛上去才收得到。
    const t = setTimeout(() => {
      socket.emit('chat:message-received', {
        id: uuidv4(),
        roomId,
        playerId: 'system',
        playerName: '系統',
        message: LIVE_RESTORED_TEXT,
        timestamp: Date.now(),
        isSystem: true,
      });
    }, 1500);
    t.unref?.();
  }

  /**
   * #82 Phase B — inbound bridge. ChatMirror calls this back with messages
   * sourced from LINE / Discord; we append to the ring buffer + emit to every
   * connected web client so the lobby UI stays in sync with the external
   * platforms.
   *
   * MUST be called AFTER `initializeBots()` — the ChatMirror singleton is
   * only constructed inside that call, so trying to wire up the ingest
   * callback earlier is a silent no-op.
   *
   * Safe to call when the mirror is disabled (env vars missing) — we log a
   * single note and move on.
   */
  public wireChatMirrorIngest(): void {
    const mod = getChatMirrorModule();
    if (!mod) return;
    const mirror = mod.getChatMirror();
    if (!mirror) {
      console.log('ℹ️  ChatMirror not initialised — inbound bridge disabled');
      return;
    }
    if (typeof mirror.setLobbyIngest !== 'function') {
      console.warn('[ChatMirror] setLobbyIngest missing — inbound bridge disabled');
      return;
    }
    mirror.setLobbyIngest((msg) => {
      try {
        this.lobbyChat.append(msg);
        this.io.to(GameServer.LOBBY_ROOM).emit('lobby:message-received', msg);
      } catch (err) {
        console.warn('[ChatMirror] lobbyIngest emit failed:', err);
      }
    });
    console.log('✅ ChatMirror inbound bridge wired (LINE/Discord → lobby)');
  }

  public start(): void {
    // Periodic cleanup: remove engine references for rooms that no longer exist
    setInterval(() => {
      for (const roomId of this.gameEngines.keys()) {
        if (!this.roomManager.getRoom(roomId)) {
          this.gameEngines.delete(roomId);
          this.roomStartTimes.delete(roomId);
          this.clearRedTalk(roomId);
          this.clearAssassinWatch(roomId);
        }
      }
      for (const roomId of [...this.redTalk.keys()]) {
        if (!this.roomManager.getRoom(roomId)) this.clearRedTalk(roomId);
      }
      for (const roomId of [...(this.assassinWatches?.keys() ?? [])]) {
        if (!this.roomManager.getRoom(roomId)) this.clearAssassinWatch(roomId);
      }
      for (const roomId of this.restoredGreeting.keys()) {
        if (!this.roomManager.getRoom(roomId)) this.restoredGreeting.delete(roomId);
      }
    }, 10 * 60 * 1000); // every 10 minutes

    // 網站「與機器人練習」: drop practice rooms that ended / went idle.
    const practiceSweep = setInterval(() => this.sweepPracticeRooms(), 60 * 1000);
    practiceSweep.unref?.();

    // 遊戲內回饋（站長 2026-11-26）：收掉局後 15 分鐘到了、或房間已經沒了的局（有回饋就寫進私人試算表）。
    const inGameSweep = setInterval(() => {
      const alive = (id: string): boolean => !!this.roomManager.getRoom(id);
      getInGameFeedback().sweep(alive);
      getLakeChatWatcher().prune(alive);
    }, 60 * 1000);
    inGameSweep.unref?.();

    this.io.on('connection', (socket: Socket) => {
      const on = guardedSocketOn(socket);
      const user = socket.data.user as User;
      console.log(`✓ Player connected: ${user.displayName} (${socket.id})`);

      // Practice rooms: any event the owner sends for the room counts as
      // activity (idle cleanup). Most game events carry roomId first.
      socket.use((packet, next) => {
        // 伺服器要關了、房間已經存好：對局動作不收（接回來後照存檔的樣子繼續）。
        if (this.frozen && typeof packet[0] === 'string' && /^(game|practice):/.test(packet[0])) return;
        const roomArg = packet[1];
        if (typeof roomArg === 'string' && this.practice.has(roomArg)) this.practice.touch(roomArg);
        next();
      });

      on('practice:create', (rawOptions: unknown, ack?: unknown) => {
        this.handlePracticeCreate(socket, user, rawOptions, typeof ack === 'function' ? ack as (res: unknown) => void : undefined);
      });

      on('practice:get-trace', (roomId: unknown, ack?: unknown) => {
        void this.handlePracticeGetTrace(socket, roomId, typeof ack === 'function' ? ack as (res: unknown) => void : undefined);
      });

      on('practice:flag', (payload: unknown, ack?: unknown) => {
        void this.handlePracticeFlag(socket, payload, typeof ack === 'function' ? ack as (res: PracticeFlagResult) => void : undefined);
      });

      // 練習局「被針對」：局後一題（顯示／略過／回答）
      // 「我的練習局」（站長 2026-11-30）：自己打過的練習局列表、打開一局（房間清掉之後也看得到、也還能回饋）。
      on('practice:history-list', (payload: unknown, ack?: unknown) => {
        if (typeof ack === 'function') void this.handlePracticeHistoryList(socket, payload, ack as (res: unknown) => void);
      });
      on('practice:history-get', (payload: unknown, ack?: unknown) => {
        if (typeof ack === 'function') void this.handlePracticeHistoryGet(socket, payload, ack as (res: unknown) => void);
      });

      // 雙人瓦（站長 2026-12-03）：邀請碼、加入、換騎士、開始／再來一局、離開；對局中有人離開 → 讓百科代打或結束。
      const duoAck = (ack: unknown): ((res: unknown) => void) => (typeof ack === 'function' ? ack as (res: unknown) => void : () => undefined);
      on('duo:create', (payload: unknown, ack?: unknown) => { void this.handleDuoCreate(socket, user, payload, duoAck(ack)); });
      on('duo:join', (payload: unknown, ack?: unknown) => { void this.handleDuoJoin(socket, user, payload, duoAck(ack)); });
      on('duo:pick', (payload: unknown, ack?: unknown) => { this.handleDuoPick(socket, payload, duoAck(ack)); });
      on('duo:start', (payload: unknown, ack?: unknown) => { this.handleDuoStart(socket, payload, duoAck(ack)); });
      on('duo:leave', (payload: unknown, ack?: unknown) => { this.handleDuoLeave(socket, payload, duoAck(ack)); });
      on('duo:takeover', (payload: unknown, ack?: unknown) => { this.handleDuoTakeover(socket, payload, duoAck(ack)); });
      on('duo:abandon', (payload: unknown, ack?: unknown) => { this.handleDuoAbandon(socket, payload, duoAck(ack)); });

      on('practice:exploit-ask', (payload: unknown, ack?: unknown) => {
        void this.handlePracticeExploitAsk(socket, payload, typeof ack === 'function' ? ack as (res: PracticeExploitAskResult) => void : undefined);
      });

      // Emit user authenticated
      socket.emit('auth:success', {
        user,
        isAuthenticated: true,
      });

      // Game events
      on(
        'game:create-room',
        (
          playerName: string,
          password?: string,
          timerMultiplier?: TimerMultiplier,
          casual?: boolean,
        ) => {
          this.handleCreateRoom(
            socket,
            playerName,
            user,
            password,
            timerMultiplier,
            casual,
          );
        },
      );

      on('game:join-room', (roomId: string, password?: string) => {
        // 剛開機：舊的那台可能剛把這間存檔，先看一次存檔再進（伺服器更新時保存進度）。
        if (typeof roomId === 'string' && !this.roomManager.getRoom(roomId) && this.liveRestore?.inHandover()) {
          void this.liveRestore.ensureRoom(roomId).finally(() => this.handleJoinRoom(socket, roomId, user, password));
          return;
        }
        this.handleJoinRoom(socket, roomId, user, password);
      });

      on('game:set-room-password', (roomId: string, password: string | null) => {
        this.handleSetRoomPassword(socket, roomId, password);
      });

      on('game:start-game', (roomId: string) => {
        this.handleStartGameRequest(socket, roomId);
      });

      on('game:vote', (roomId: string, playerId: string, vote: boolean) => {
        this.handleVote(socket, roomId, playerId, vote);
      });

      on('game:select-quest-team', (roomId: string, teamMemberIds: string[]) => {
        this.handleSelectQuestTeam(socket, roomId, teamMemberIds);
      });

      on('game:submit-quest-vote', (roomId: string, playerId: string, vote: 'success' | 'fail') => {
        this.handleSubmitQuestVote(socket, roomId, playerId, vote);
      });

      on('game:assassinate', (roomId: string, assassinId: string, targetId: string) => {
        this.handleAssassinate(socket, roomId, assassinId, targetId);
      });

      on('game:lady-of-the-lake', (roomId: string, holderId: string, targetId: string) => {
        this.handleLadyOfTheLake(socket, roomId, holderId, targetId);
      });

      on('game:declare-lake-result', (roomId: string, claim: 'good' | 'evil') => {
        this.handleDeclareLakeResult(socket, roomId, claim);
      });

      on('game:skip-lake-declaration', (roomId: string) => {
        this.handleSkipLakeDeclaration(socket, roomId);
      });

      on('chat:send-message', (roomId: string, message: string) => {
        this.handleChatMessage(socket, roomId, message);
      });

      // #63 — Public lobby chat (main page). Anyone (including guests) can
      // read; only non-guest (authenticated) users can send messages.
      on('lobby:join', () => {
        this.handleLobbyJoin(socket);
      });

      on('lobby:send-message', (message: string) => {
        this.handleLobbySendMessage(socket, message);
      });

      on('game:kick-player', (roomId: string, targetPlayerId: string) => {
        this.handleKickPlayer(socket, roomId, targetPlayerId);
      });

      on('game:add-bot', (roomId: string, opts?: unknown) => {
        // Edward 2026-04-29 — AI no longer split into easy/normal/hard.
        // A legacy difficulty string in the 2nd argument is ignored; every bot
        // uses the unified strongest strategy (see HeuristicAgent docs).
        // 站長 2026-11-26：第 2 個參數也可以是 { knightId }——房主指定哪一位 AI騎士（沒給 = 舊的加法，名字「AI」）。
        const knightRaw = opts && typeof opts === 'object' ? (opts as { knightId?: unknown }).knightId : undefined;
        this.handleAddBot(socket, roomId, knightRaw);
      });

      // AI騎士 名冊（練習台、房間的「指定 AI騎士」選單用）。
      on('knights:list', (ack?: unknown) => {
        if (typeof ack === 'function') (ack as (res: unknown) => void)({ ok: true, knights: listKnightSummaries() });
      });

      on('game:remove-bot', (roomId: string, botId: string) => {
        this.handleRemoveBot(socket, roomId, botId);
      });

      on('game:rematch', (roomId: string) => {
        this.handleRematch(socket, roomId);
      });

      on('game:leave-room', (roomId: string) => {
        this.handleLeaveRoom(socket, roomId);
      });

      on('game:set-max-players', (roomId: string, count: number) => {
        this.handleSetMaxPlayers(socket, roomId, count);
      });

      on('game:set-role-options', (roomId: string, options: Record<string, unknown>) => {
        this.handleSetRoleOptions(socket, roomId, options);
      });

      on('game:toggle-ready', (roomId: string, playerId: string) => {
        this.handleToggleReady(socket, roomId, playerId);
      });

      // Edward 2026-04-25:「思考時間在遊戲開始前可以調整」— host-only
      // mid-lobby update of room.timerConfig. Locked once state !== 'lobby'.
      on('game:set-timer-multiplier', (roomId: string, multiplier: unknown) => {
        this.handleSetTimerMultiplier(socket, roomId, multiplier);
      });

      on('game:spectate-room', (roomId: string) => {
        this.handleSpectateRoom(socket, roomId);
      });

      on('game:leave-spectate', (roomId: string) => {
        this.handleLeaveSpectate(socket, roomId);
      });

      on('game:list-rooms', () => {
        const openRooms = this.roomManager.getAllRooms()
          .filter(r => r.state !== 'ended' && !r.id.startsWith('AI-') && !this.isPracticeRoom(r.id))
          .map(r => ({
            id:          r.id.slice(0, 8).toUpperCase(),
            fullId:      r.id,
            name:        r.name,
            playerCount: Object.values(r.players).filter(p => !p.isBot).length,
            maxPlayers:  r.maxPlayers,
            createdAt:   r.createdAt,
            inProgress:  r.state !== 'lobby',
            isPrivate:   r.isPrivate ?? false,
          }))
          .sort((a, b) => (a.inProgress ? 1 : 0) - (b.inProgress ? 1 : 0) || b.createdAt - a.createdAt);
        socket.emit('game:rooms-list', openRooms);
      });

      on('disconnect', () => {
        this.handleDisconnect(socket);
      });
    });
  }

  private generateRoomCode(attempt = 0): string {
    // Edward 2026-04-25: 4-digit numeric room codes (0000-9999) for simpler
    // human entry on phones. 10000 unique slots cover current concurrency
    // (typical active rooms < 100). Retry up to 50 times on collision; if
    // we somehow exhaust retries, surface the error so the caller can decide
    // whether to fall back (rather than silently looping forever).
    if (attempt > 50) throw new Error('Could not generate unique room code after 50 attempts');
    const code = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
    if (this.roomManager.getRoom(code)) return this.generateRoomCode(attempt + 1);
    return code;
  }

  /**
   * Determine which player IDs are visible (role/team revealed) to the given player
   * based on Avalon knowledge rules. Called only during an active game (not revealAll).
   */
  private getVisiblePlayerIds(playerId: string, room: Room): Set<string> {
    const visible = new Set<string>([playerId]); // always see yourself
    const myPlayer = room.players[playerId];
    if (!myPlayer?.role) return visible;

    const myRole  = myPlayer.role;
    const myTeam  = myPlayer.team;
    // 刺殺階段紅方開牌相認 (Edward 2026-10-26): from the assassination on, every red (Oberon included)
    // sees every red. The server refuses an assassination on a red, so a human assassin must see them.
    const redsRevealed = room.state === 'discussion' && myTeam === 'evil';

    for (const [pid, p] of Object.entries(room.players)) {
      if (pid === playerId || !p.role) continue;
      if (redsRevealed) {
        if (p.team === 'evil') visible.add(pid);
        continue;
      }

      if (myRole === 'merlin') {
        // Edward 2026-04-26 00:22 spec correction:「梅林知道三個紅方位置 (刺客
        // + 莫甘娜 + 奧伯倫), 但無法分辨角色」— 梅林**看得到奧伯倫**, 只看不到
        // 莫德雷德. 之前的 oberon 排除是錯的 (混進了「紅方互看排除奧伯」規則);
        // 該規則只適用紅方互認, 不適用梅林視野.
        // Source: staging/notes/avalon_visibility_full_spec_2026-04-26.md
        if (p.team === 'evil' && p.role !== 'mordred') visible.add(pid);
      } else if (myRole === 'percival') {
        // Percival sees Merlin and Morgana (can't distinguish)
        if (p.role === 'merlin' || p.role === 'morgana') visible.add(pid);
      } else if (myTeam === 'evil' && myRole !== 'oberon') {
        // Evil (except Oberon) sees other evil except Oberon
        if (p.team === 'evil' && p.role !== 'oberon') visible.add(pid);
      }
    }
    return visible;
  }

  /**
   * Returns a copy of room with other players' role/team hidden.
   * Applies Avalon knowledge rules so Merlin/Percival/Evil see correct players.
   * Pass revealAll=true at game end when all roles are disclosed.
   *
   * Edward 2026-04-25 21:52 角色資訊揭露 logic 修正:
   *   - 梅林 / 紅方互看: 只見「陣營」(team='evil') 不見具體角色 (role=null).
   *   - 派西維爾: 見兩位 candidate, 但**不知誰是梅林誰是莫甘娜** —
   *     team/role 皆 null + `revealedCandidates=['merlin','morgana']` 讓 UI 渲染
   *     半梅林半莫甘娜的 split tile.
   *   - 自己: 永遠看到完整 role + team.
   *   - 完全不可見: role=null, team=null (牌背).
   * 修正前 sanitize 把 visible peer 的 full role 直接傳給 client, 違反經典
   * Avalon「只知陣營不知具體角色」規則; 這次改 server-side 切到陣營層, client 端
   * 自然降級為紅方陣營卡, 不靠前端自律.
   */
  private sanitizeRoomForPlayer(room: Room, playerId: string, revealAll = false): Room {
    const visibleIds = revealAll ? null : this.getVisiblePlayerIds(playerId, room);
    const players: Record<string, Player> = {};
    const myPlayer = room.players[playerId];
    const myRole = myPlayer?.role ?? null;
    const myTeam = myPlayer?.team ?? null;
    // 刺殺階段紅方開牌相認 (Edward 2026-10-26): reds show each other their cards — role included.
    const redsRevealed = room.state === 'discussion' && myTeam === 'evil';

    for (const [pid, player] of Object.entries(room.players)) {
      if (pid === playerId || revealAll) {
        // Self always sees full role; revealAll = game-end full disclosure.
        players[pid] = player;
      } else if (redsRevealed && player.team === 'evil') {
        players[pid] = { ...player, vote: undefined };
      } else if (visibleIds?.has(pid)) {
        // Visible peer — apply per-viewer reveal rules. We surface enough info
        // to satisfy each role's canonical knowledge scope without leaking the
        // specific evil role identity.
        if (myRole === 'percival') {
          // Percival sees Merlin AND Morgana but cannot tell them apart.
          // Mask both role + team so the seat reads as "ambiguous"; expose
          // `revealedCandidates` so the client can render a half/half split
          // tile (梅林|莫甘娜) per Edward's spec.
          players[pid] = {
            ...player,
            role: null,
            team: null,
            vote: undefined,
            revealedCandidates: ['merlin', 'morgana'],
          };
        } else if (myRole === 'merlin') {
          // Edward 2026-04-26 00:22 spec: Merlin sees the three thumbs-up
          // evils (assassin + morgana + oberon, excluding only Mordred) but
          // NOT specific evil role identities — keep team='evil' so PlayerCard
          // paints the red-camp card; mask role to null so UI shows ❓ inside.
          // Source: staging/notes/avalon_visibility_full_spec_2026-04-26.md
          players[pid] = { ...player, role: null, team: 'evil', vote: undefined };
        } else if (myTeam === 'evil' && myRole !== 'oberon') {
          // Evil teammate visibility — sees other evil seats (excluding Oberon)
          // as "red-camp teammate" but NOT their specific role (assassin /
          // morgana / mordred / minion stay anonymous from each other).
          players[pid] = { ...player, role: null, team: 'evil', vote: undefined };
        } else {
          // Defensive fallback (shouldn't hit if getVisiblePlayerIds is correct):
          // hide both role and team to be safe.
          players[pid] = { ...player, role: null, team: null, vote: undefined };
        }
      } else {
        // Not visible at all — fully hidden card back.
        players[pid] = { ...player, role: null, team: null, vote: undefined };
      }
    }
    // During voting: hide other players' vote direction (show only who has voted, not which way).
    // After voting resolves or at game end: reveal all votes.
    let votes = room.votes;
    if (room.state === 'voting' && !revealAll) {
      votes = {};
      for (const [vid, v] of Object.entries(room.votes)) {
        votes[vid] = vid === playerId ? v : true; // mask direction as "voted" placeholder
      }
    }
    // Lady of the Lake history: hide inspection result from non-holders
    // (only the holder who performed each inspection knows the actual result)
    const ladyHistory = room.ladyOfTheLakeHistory?.map(record =>
      record.holderId === playerId || revealAll
        ? record
        : { ...record, result: undefined as unknown as 'good' | 'evil' }
    );
    // 2026-10-13: the live inspection result (`ladyOfTheLakeResult`) is
    // private to the player who just inspected. It used to be copied to
    // every client, so devtools showed what a bot saw before it declared.
    const lastLake = room.ladyOfTheLakeHistory?.[room.ladyOfTheLakeHistory.length - 1];
    const seesLakeResult = revealAll
      || (lastLake?.holderId === playerId && lastLake?.targetId === room.ladyOfTheLakeTarget);
    return {
      ...room,
      players,
      votes,
      ladyOfTheLakeHistory: ladyHistory,
      ladyOfTheLakeResult: seesLakeResult ? room.ladyOfTheLakeResult : undefined,
    };
  }

  /**
   * Broadcast room state to every socket in the room, each receiving only their own role.
   * Also broadcasts spectator-sanitized state to any watching sockets.
   */
  private broadcastRoomState(roomId: string, room: Room, revealAll = false): void {
    this.speakKnightLines(roomId, room);
    for (const [pid, socketId] of this.playerToSocket.entries()) {
      if (room.players[pid]) {
        this.io.to(socketId).emit('game:state-updated', this.sanitizeRoomForPlayer(room, pid, revealAll));
      }
    }
    // Spectators get the room with all roles hidden (unless ended)
    const spectatorSet = this.spectators.get(roomId);
    if (spectatorSet && spectatorSet.size > 0) {
      const spectatorRoom = this.sanitizeRoomForSpectator(room, revealAll);
      for (const sid of spectatorSet) {
        this.io.to(sid).emit('game:state-updated', spectatorRoom);
      }
    }
  }

  /** 這位機器人（AI騎士）的擁有者替它寫的台詞；不是騎士、百科、沒寫 → null。 */
  private knightLinesOf(botId: string): KnightLines | null {
    const knightId = this.botKnights.get(botId);
    if (!knightId || knightId === DEFAULT_KNIGHT_ID) return null;
    const store = getPlayerKnightsStore();
    const baseName = getKnight(knightId)?.baseName ?? '';
    const rec = store.getKnightByKnightId(knightId) ?? store.getKnightByPlayerId(baseName.replace(/^AI騎士_/i, ''));
    return rec?.lines ?? null;
  }

  /** 房間狀態每次廣播前看一眼：開局、任務結果、整局結束時，有寫台詞的 AI騎士 說一句（只讀公開資訊，不洩漏角色）。 */
  private speakKnightLines(roomId: string, room: Room): void {
    try {
      for (const s of this.knightLineTalk.observe(roomId, room, (id) => this.knightLinesOf(id))) {
        this.emitBotChat(roomId, s.botId, s.text);
      }
    } catch (err) {
      console.warn(`[knight-lines] failed in room ${roomId}: ${err instanceof Error ? err.name : 'unknown'}`);
    }
  }

  private sanitizeRoomForSpectator(room: Room, revealAll = false): Room {
    const players: Record<string, Player> = {};
    for (const [pid, player] of Object.entries(room.players)) {
      players[pid] = revealAll ? player : { ...player, role: null, team: null, vote: undefined };
    }
    // Spectators never see individual vote directions
    const votes: Record<string, boolean> = {};
    for (const vid of Object.keys(room.votes)) {
      votes[vid] = true; // just show "has voted"
    }
    // Spectators see Lady inspections but never the result
    const ladyHistory = room.ladyOfTheLakeHistory?.map(record =>
      revealAll ? record : { ...record, result: undefined as unknown as 'good' | 'evil' }
    );
    return {
      ...room,
      players,
      votes,
      ladyOfTheLakeHistory: ladyHistory,
      ladyOfTheLakeResult: revealAll ? room.ladyOfTheLakeResult : undefined,
    };
  }

  private handleSetRoomPassword(socket: Socket, roomId: string, password: unknown): void {
    const room = this.roomManager.getRoom(roomId);
    if (!room) { socket.emit('error', 'Room not found'); return; }
    if (room.host !== socket.data.playerId) { socket.emit('error', 'Only the host can set a password'); return; }
    // null／空字串 = 拿掉密碼；其他型別是壞資料，不能當成「拿掉」把上鎖的房間打開。
    if (password !== null && password !== undefined && typeof password !== 'string') {
      socket.emit('error', 'Invalid password');
      return;
    }
    const pw = password?.trim() || null;
    this.roomManager.setRoomPassword(roomId, pw);
    this.broadcastRoomState(roomId, this.roomManager.getRoom(roomId)!);
  }

  private handleCreateRoom(
    socket: Socket,
    playerName: string,
    user: User,
    password?: string,
    timerMultiplier?: TimerMultiplier,
    casual?: boolean,
  ): void {
    try {
      // 先看密碼的型別再開房：開到一半才丟錯，會留下一間沒有引擎的空房。
      if (password !== null && password !== undefined && typeof password !== 'string') {
        socket.emit('error', 'Invalid password');
        return;
      }
      const roomId = this.generateRoomCode();
      const playerId = user.uid;

      // Only honor the multiplier if it passes the shared validator; fall
      // back to 1x for anything else (including legacy clients that don't
      // send the field).
      const timerConfig: TimerConfig | undefined = isTimerMultiplier(timerMultiplier)
        ? { multiplier: timerMultiplier }
        : undefined;
      const room = this.roomManager.createRoom(
        roomId,
        (typeof playerName === 'string' && playerName) || user.displayName,
        playerId,
        timerConfig,
        Boolean(casual),
      );
      if (password?.trim()) {
        this.roomManager.setRoomPassword(roomId, password.trim());
      }
      const gameEngine = this.createGameEngine(roomId, room);
      this.gameEngines.set(roomId, gameEngine);

      socket.join(roomId);
      socket.data.roomId = roomId;
      socket.data.playerId = playerId;
      this.playerToSocket.set(playerId, socket.id);

      // Track supabase UUID for game-record persistence
      if (socket.data.supabaseId) {
        this.supabaseIds.set(playerId, socket.data.supabaseId as string);
      }

      // Update player info with user avatar
      room.players[playerId].avatar = user.photoURL;

      // Persist to Supabase (non-blocking)
      const hostSupabaseId = this.supabaseIds.get(playerId) || null;
      saveRoom(roomId, hostSupabaseId, room.maxPlayers).catch(err =>
        console.error('[supabase] saveRoom error:', err)
      );

      this.broadcastRoomState(roomId, room);
      console.log(`✓ Room created: ${roomId} by ${user.displayName}`);
    } catch (error) {
      console.error('Error creating room:', error);
      socket.emit('error', 'Failed to create room');
    }
  }

  private handleJoinRoom(socket: Socket, roomId: string, user: User, password?: string): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) {
        socket.emit('error', 'Room not found');
        return;
      }

      const playerId = user.uid;
      const playerExists = room.players[playerId];

      // 網站「與機器人練習」: only the owner may (re)join a practice room.
      if (!playerExists && this.isPracticeRoom(roomId)) {
        socket.emit('error', '練習房不開放加入');
        return;
      }
      // 雙人瓦：已經由百科代打的座位不能再回來（那個座位現在是機器人）。
      if (playerExists && this.practice.get(roomId)?.duo?.replaced.includes(playerId)) {
        socket.emit('error', '你的座位已經由 AI騎士_百科 代打');
        return;
      }

      // Check password for non-members (reconnects bypass password check)
      if (!playerExists && !this.roomManager.checkRoomPassword(roomId, password)) {
        socket.emit('error', '密碼錯誤 (Wrong password)');
        return;
      }

      // Handle rejoin scenario (player was disconnected and reconnecting)
      //
      // 2026-04-24 P0 fix (Edward: "跳出後 重新整理 回不到遊戲"):
      // Previously only entered the rejoin branch when status === 'disconnected'.
      // But page reload / crash recovery hits a race: the new socket finishes
      // Socket.IO handshake + emits `game:join-room` *before* the old socket's
      // `disconnect` event reaches our handler, so status is still 'active' →
      // server rejects with "Already in this room" → client never gets room
      // state → player stuck on HomePage. Now: if the player is already
      // registered but their previous socket is gone from `io.sockets.sockets`
      // (or it's a different socket.id from what we mapped), treat as rejoin
      // rather than reject.
      if (playerExists) {
        const prevSocketId = this.playerToSocket.get(playerId);
        const prevSocketStillConnected =
          prevSocketId !== undefined &&
          prevSocketId !== socket.id &&
          this.io.sockets.sockets.get(prevSocketId)?.connected === true;

        if (prevSocketStillConnected) {
          // Same player genuinely holds a live second socket (e.g. two tabs
          // open). Keep the legacy guard — Avalon is a single-session game
          // and dual clients would see duplicate state events.
          socket.emit('error', 'Already in this room');
          return;
        }

        // Either marked disconnected, or the previous socket is stale /
        // identical — either way this is a reconnect.
        playerExists.status = 'active';
        // 練習房：真人連回來 → 閒置計時重置。
        if (this.practice.has(roomId)) this.practice.touch(roomId);
        socket.join(roomId);
        socket.data.roomId = roomId;
        socket.data.playerId = playerId;
        this.playerToSocket.set(playerId, socket.id);
        if (socket.data.supabaseId) {
          this.supabaseIds.set(playerId, socket.data.supabaseId as string);
        }

        this.io.to(roomId).emit('game:player-reconnected', playerId);
        // Use broadcastRoomState so every client (including the rejoining
        // socket) receives a fresh, sanitised snapshot — the rejoining
        // client specifically needs this to re-derive role/team/current
        // phase from an empty store after a page refresh.
        this.broadcastRoomState(roomId, room);
        this.greetRestored(socket, roomId, playerId);
        this.onDuoHumanBack(roomId, playerId, socket);

        console.log(`✓ Player ${user.displayName} reconnected to room ${roomId}`);
        return;
      }

      // Check room capacity
      if (Object.keys(room.players).length >= room.maxPlayers) {
        socket.emit('error', 'Room is full');
        return;
      }

      // Check if room is already started
      if (room.state !== 'lobby') {
        socket.emit('error', 'Game already in progress');
        return;
      }

      const player: Player = {
        id: playerId,
        name: user.displayName,
        avatar: user.photoURL,
        role: null,
        team: null,
        status: 'active',
        createdAt: Date.now(),
      };

      room.players[playerId] = player;
      socket.join(roomId);
      socket.data.roomId = roomId;
      socket.data.playerId = playerId;
      this.playerToSocket.set(playerId, socket.id);

      // Track supabase UUID for game-record persistence
      if (socket.data.supabaseId) {
        this.supabaseIds.set(playerId, socket.data.supabaseId as string);
      }

      this.broadcastRoomState(roomId, room);
      this.io.to(roomId).emit('game:player-joined', player);
      this.emitSystemChat(roomId, `${player.name} 加入了房間`);

      console.log(`✓ Player ${user.displayName} joined room ${roomId} (${Object.keys(room.players).length}/${room.maxPlayers})`);
    } catch (error) {
      console.error('Error joining room:', error);
      socket.emit('error', 'Failed to join room');
    }
  }

  /**
   * `game:start-game` from a client. 2026-10-13: only the host of the room
   * may start, only from the lobby. Before this any socket that knew a room
   * id could restart a game in progress (wiping its history), and a practice
   * room could be restarted after it ended (its trace then mixed two games).
   * Practice rooms are started by the server itself (`practice:create`).
   */
  private handleStartGameRequest(socket: Socket, roomId: string): void {
    const room = typeof roomId === 'string' ? this.roomManager.getRoom(roomId) : undefined;
    if (!room) {
      socket.emit('error', 'Room not found');
      return;
    }
    if (this.isPracticeRoom(roomId)) {
      socket.emit('error', '練習房請按「再練一局」');
      return;
    }
    const requesterId = socket.data.playerId as string | undefined;
    if (!requesterId || room.host !== requesterId) {
      socket.emit('error', 'Only the host can start the game');
      return;
    }
    if (room.state !== 'lobby') {
      socket.emit('error', 'Game already started');
      return;
    }
    this.handleStartGame(socket, roomId);
  }

  private handleStartGame(socket: Socket, roomId: string): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) {
        socket.emit('error', 'Room not found');
        return;
      }

      const gameEngine = this.gameEngines.get(roomId);
      if (!gameEngine) {
        socket.emit('error', 'Game engine not found');
        return;
      }

      gameEngine.startGame();
      const updatedRoom = this.roomManager.getRoom(roomId)!;
      // Clear ready flags now that the game has started
      updatedRoom.readyPlayerIds = [];

      this.roomStartTimes.set(roomId, Date.now());
      const isPractice = this.isPracticeRoom(roomId);
      // Practice rooms are never recorded anywhere (網站「與機器人練習」).
      if (!isPractice) {
        updateRoomState(roomId, 'playing').catch(err =>
          console.error('[supabase] updateRoomState error:', err)
        );
      }

      // 第 56b 回合 C：開局時照這一桌有沒有真人換成對應的策略層（機器人在開局前才知道最後的座位組成）。
      this.applyOpponentProfile(updatedRoom);

      // 遊戲內回饋（站長 2026-11-26）：有百科AI 坐的局開始收聊天（練習房不收：練習局一律不記錄）。
      if (!isPractice) {
        const seatIds = Object.keys(updatedRoom.players);
        const botSeats = seatIds.flatMap((id, i) => (updatedRoom.players[id].isBot ? [i + 1] : []));
        getInGameFeedback().startGame(roomId, { botSeats, seatCount: seatIds.length });
      }

      // Notify each bot agent about their assigned role
      for (const [botId, agent] of this.botAgents.entries()) {
        if (updatedRoom.players[botId]) {
          const obs = this.buildBotObservation(updatedRoom, botId, gameEngine, 'team_select');
          agent.onGameStart(obs);
        }
      }

      // game:started reveals each player's own role only
      for (const [pid, socketId] of this.playerToSocket.entries()) {
        if (updatedRoom.players[pid]) {
          this.io.to(socketId).emit('game:started', this.sanitizeRoomForPlayer(updatedRoom, pid));
        }
      }

      // DM role reveal to every Discord player. Fire-and-forget: a DM
      // failure (user has DMs off, transient Discord outage, …) must not
      // block game start. The helper internally skips non-Discord players
      // (e.g. socket/web clients) — those already got their role via the
      // `game:started` event above.
      //
      // Skip loading entirely when no Discord player is in the room — most
      // socket/bot-only games never need this helper, and loading it would
      // just emit noise in the log. Also skip if a previous load failed (the
      // lazy loader caches the outcome so we warn once, not every game).
      if (!isPractice && roomHasDiscordPlayer(updatedRoom)) {
        const sendRoleRevealToRoom = getRoleRevealFn();
        if (sendRoleRevealToRoom) {
          Promise.resolve(sendRoleRevealToRoom(updatedRoom)).catch((err: unknown) =>
            console.error(`[roleReveal] unexpected error in room ${roomId}:`, err)
          );
        }
      }

      // Edward 2026-04-26 18:31「"遊戲開始! 第一輪隊長: AI" 這串不用顯示」—
      // 砍 game-start chat noise, 玩家從 phase banner / leader crown 已知遊戲已開始
      // 與當前隊長, 不需 chat 重複. Console log 保留供 server-side observability.
      console.log(`✓ Game started in room ${roomId}`);

      // Kick off bot actions if the first leader is a bot
      this.scheduleBotActions(roomId);
    } catch (error) {
      console.error('Error starting game:', error);
      socket.emit('error', 'Failed to start game');
    }
  }

  private handleVote(socket: Socket, roomId: string, _clientPlayerId: string, vote: boolean): void {
    try {
      // Rate limiting
      const voteIdentifier = `${socket.id}:vote`;
      if (!voteLimiter.isAllowed(voteIdentifier)) {
        socket.emit('error', 'Voting too frequently. Please wait.');
        return;
      }

      // Use server-verified player ID — ignore client-supplied ID to prevent spoofing
      const playerId = socket.data.playerId as string | undefined;
      if (!playerId) { socket.emit('error', 'Not authenticated in room'); return; }

      const room = this.roomManager.getRoom(roomId);
      if (!room) {
        socket.emit('error', 'Room not found');
        return;
      }

      // Verify player is in room
      if (!(playerId in room.players)) {
        socket.emit('error', 'Player not in room');
        return;
      }

      // Verify game state
      if (room.state !== 'voting') {
        socket.emit('error', 'Not in voting phase');
        return;
      }

      const gameEngine = this.gameEngines.get(roomId);
      if (!gameEngine) {
        socket.emit('error', 'Game engine not found');
        return;
      }

      gameEngine.submitVote(playerId, vote);
      const updatedRoom = this.roomManager.getRoom(roomId)!;

      this.broadcastRoomState(roomId, updatedRoom);

      if (updatedRoom.state === 'ended') {
        this.onGameEnded(roomId, updatedRoom);
      } else {
        this.scheduleBotActions(roomId);
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      console.error('Error processing vote:', errorMsg);
      socket.emit('error', `Failed to submit vote: ${errorMsg}`);
    }
  }

  private handleSelectQuestTeam(socket: Socket, roomId: string, teamMemberIds: string[]): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) {
        socket.emit('error', 'Room not found');
        return;
      }

      // Verify room is in voting state
      if (room.state !== 'voting') {
        socket.emit('error', 'Not in voting phase');
        return;
      }

      const gameEngine = this.gameEngines.get(roomId);
      if (!gameEngine) {
        socket.emit('error', 'Game engine not found');
        return;
      }

      // Verify the player is the current leader
      const currentLeader = gameEngine.getCurrentLeaderId();
      const requestingPlayerId = socket.data.playerId;
      if (requestingPlayerId !== currentLeader) {
        socket.emit('error', 'Only the leader can select the quest team');
        return;
      }

      // 同一個人選兩次，任務牌永遠收不齊；不在房裡的名字也不收。
      if (!Array.isArray(teamMemberIds)
        || new Set(teamMemberIds).size !== teamMemberIds.length
        || !teamMemberIds.every((id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(room.players, id))) {
        socket.emit('error', 'Invalid quest team');
        return;
      }

      gameEngine.selectQuestTeam(teamMemberIds);
      const updatedRoom = this.roomManager.getRoom(roomId)!;

      this.broadcastRoomState(roomId, updatedRoom);
      this.scheduleBotActions(roomId);
      console.log(`✓ Quest team selected in room ${roomId}: ${teamMemberIds.length} players`);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      console.error('Error selecting quest team:', errorMsg);
      socket.emit('error', `Failed to select quest team: ${errorMsg}`);
    }
  }

  private handleSubmitQuestVote(
    socket: Socket,
    roomId: string,
    _clientPlayerId: string,
    vote: 'success' | 'fail'
  ): void {
    try {
      // Use server-verified player ID — ignore client-supplied ID to prevent spoofing
      const playerId = socket.data.playerId as string | undefined;
      if (!playerId) { socket.emit('error', 'Not authenticated in room'); return; }

      const room = this.roomManager.getRoom(roomId);
      if (!room) {
        socket.emit('error', 'Room not found');
        return;
      }

      // Verify room is in quest state
      if (room.state !== 'quest') {
        socket.emit('error', 'Not in quest phase');
        return;
      }

      // Verify player is in room and on the quest team
      if (!(playerId in room.players)) {
        socket.emit('error', 'Player not in room');
        return;
      }
      if (!room.questTeam.includes(playerId)) {
        socket.emit('error', 'Not on quest team');
        return;
      }

      // Avalon rule: good-side players can only vote success.
      // Server-side guard prevents cheating/modified clients from sending fail.
      const playerTeam = room.players[playerId]?.team;
      if (playerTeam === 'good' && vote === 'fail') {
        socket.emit('error', 'Good players can only vote success');
        return;
      }

      const gameEngine = this.gameEngines.get(roomId);
      if (!gameEngine) {
        socket.emit('error', 'Game engine not found');
        return;
      }

      gameEngine.submitQuestVote(playerId, vote);
      const updatedRoom = this.roomManager.getRoom(roomId)!;

      this.broadcastRoomState(roomId, updatedRoom);

      if (updatedRoom.state === 'ended') {
        this.onGameEnded(roomId, updatedRoom);
      } else {
        this.scheduleBotActions(roomId);
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      console.error('Error processing quest vote:', errorMsg);
      socket.emit('error', `Failed to submit quest vote: ${errorMsg}`);
    }
  }

  private handleAssassinate(socket: Socket, roomId: string, _clientAssassinId: string, targetId: string): void {
    try {
      // Use server-verified player ID — ignore client-supplied assassinId to prevent spoofing
      const assassinId = socket.data.playerId as string | undefined;
      if (!assassinId) { socket.emit('error', 'Not authenticated in room'); return; }

      const room = this.roomManager.getRoom(roomId);
      if (!room) {
        socket.emit('error', 'Room not found');
        return;
      }

      // Verify room is in discussion state
      if (room.state !== 'discussion') {
        socket.emit('error', 'Not in discussion phase');
        return;
      }

      // Verify this player is actually the assassin
      if (!(assassinId in room.players)) {
        socket.emit('error', 'Assassin not in room');
        return;
      }

      const gameEngine = this.gameEngines.get(roomId);
      if (!gameEngine) {
        socket.emit('error', 'Game engine not found');
        return;
      }

      gameEngine.submitAssassination(assassinId, targetId);
      const updatedRoom = this.roomManager.getRoom(roomId)!;

      // Edward 2026-04-26 19:31 spec 31「刺殺對象顯系統訊息」: announce who
      // killed whom in compact 「系統: A 刺殺 T」format (對齊 lake declare
      // 的「系統: N>M o」shorthand). Emitted BEFORE onGameEnded so the
      // assassination line lands in chat ahead of the「正義/邪惡方獲勝」
      // winner announcement (chronological event order).
      this.emitSystemChat(
        roomId,
        `系統: ${seatOfInRoom(assassinId, updatedRoom)} 刺殺 ${seatOfInRoom(targetId, updatedRoom)}`
      );

      this.broadcastRoomState(roomId, updatedRoom);
      this.onGameEnded(roomId, updatedRoom);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      console.error('Error processing assassination:', errorMsg);
      socket.emit('error', `Failed to submit assassination: ${errorMsg}`);
    }
  }

  private handleLadyOfTheLake(socket: Socket, roomId: string, _clientHolderId: string, targetId: string): void {
    try {
      const holderId = socket.data.playerId as string | undefined;
      if (!holderId) { socket.emit('error', 'Not authenticated in room'); return; }

      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }
      if (room.state !== 'lady_of_the_lake') { socket.emit('error', 'Not in Lady of the Lake phase'); return; }

      const gameEngine = this.gameEngines.get(roomId);
      if (!gameEngine) { socket.emit('error', 'Game engine not found'); return; }

      gameEngine.submitLadyOfTheLakeTarget(holderId, targetId);
      // Note: the engine broadcasts via onStateChange callback; result is shown via room state
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      console.error('Error processing Lady of the Lake:', errorMsg);
      socket.emit('error', `Failed to submit Lady of the Lake: ${errorMsg}`);
    }
  }

  /**
   * Part 4 of #90 — public Lady of the Lake declaration. Holder who just
   * inspected a target can publicly claim 'good' or 'evil' (can also
   * remain silent by simply not calling this handler). The engine records
   * the declaration; we then emit a system-chat message so the whole
   * table sees the claim in-context.
   */
  private handleDeclareLakeResult(socket: Socket, roomId: string, claim: 'good' | 'evil'): void {
    try {
      const playerId = socket.data.playerId as string | undefined;
      if (!playerId) { socket.emit('error', 'Not authenticated in room'); return; }

      if (claim !== 'good' && claim !== 'evil') {
        socket.emit('error', `Invalid claim "${claim}"`);
        return;
      }

      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }

      const gameEngine = this.gameEngines.get(roomId);
      if (!gameEngine) { socket.emit('error', 'Game engine not found'); return; }

      const record = gameEngine.declareLakeResult(playerId, claim);
      if (!record) return; // already declared — silent no-op

      // Edward 2026-04-26 18:35「"AI 宣告 AI 是好人" 不需要, 等宣告後直接顯示
      // "系統: 4 > 1 o" 就知道」— 砍 verbose, 對齊 #200 simple 格式 N>M o/x
      // (o = 宣告好人, x = 宣告壞人). 對齊 ChatPanel 客戶端從 ladyOfTheLakeHistory
      // 同步合成的「系統: 湖 H>T o/x/?」格式.
      const declarerSeatNum = seatOfInRoom(playerId, room);
      const targetSeatNum = seatOfInRoom(record.targetId, room);
      const claimSymbol = claim === 'good' ? 'o' : 'x';
      this.emitSystemChat(
        roomId,
        `系統: ${declarerSeatNum}>${targetSeatNum} ${claimSymbol}`
      );

      this.broadcastRoomState(roomId, room);
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      console.error('Error processing declare-lake-result:', errorMsg);
      socket.emit('error', `Failed to declare Lady of the Lake result: ${errorMsg}`);
    }
  }

  /**
   * Companion to `handleDeclareLakeResult` — the declarer may choose to
   * keep the inspection result private. This advances the Lady phase
   * without recording a declaration so the game can progress.
   */
  private handleSkipLakeDeclaration(socket: Socket, roomId: string): void {
    try {
      const playerId = socket.data.playerId as string | undefined;
      if (!playerId) { socket.emit('error', 'Not authenticated in room'); return; }

      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }

      const gameEngine = this.gameEngines.get(roomId);
      if (!gameEngine) { socket.emit('error', 'Game engine not found'); return; }

      gameEngine.skipLakeDeclaration(playerId);
      // Engine broadcasts via onStateChange; nothing else to emit.
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      console.error('Error processing skip-lake-declaration:', errorMsg);
      socket.emit('error', `Failed to skip Lady of the Lake declaration: ${errorMsg}`);
    }
  }

  /**
   * Bot lake target (live games, 2026-10-13 parity with self-play).
   *
   * Asks the holder's own agent (`HeuristicAgent.pickLakeTarget` →
   * `LakePolicy`, with that bot's `AgentTuning`: good holders inspect the
   * most suspicious seat, red holders follow the evil branch / the
   * `evilLakeHumanStrategy` switch) — the same decision self-play and the
   * benchmarks measure. Falls back to the pre-2026-10-13 behaviour (a
   * uniformly random eligible target) when the agent is missing, lacks the
   * lake API, throws, or returns an ineligible id, and for every bot when
   * `AVALON_BOT_LAKE_VIA_AGENT=0` (`isBotLakeViaAgentEnabled`).
   */
  private pickBotLakeTarget(
    r: Room,
    holderId: string,
    eligible: readonly string[],
    engine: GameEngine,
  ): string | undefined {
    return this.pickBotLakeTargetDetailed(r, holderId, eligible, engine)?.target;
  }

  /** `pickBotLakeTarget` plus whether the agent or the random fallback decided（agent 決定的附上它和它讀的觀察，理由照那一次說）。 */
  private pickBotLakeTargetDetailed(
    r: Room,
    holderId: string,
    eligible: readonly string[],
    engine: GameEngine,
  ): { target: string; source: 'agent' | 'fallback'; agent?: AvalonAgent; obs?: PlayerObservation } | undefined {
    if (eligible.length === 0) return undefined;
    const agent = this.botAgents.get(holderId);
    if (isBotLakeViaAgentEnabled() && hasLakeApi(agent)) {
      try {
        const obs = this.buildBotObservation(r, holderId, engine, 'team_select');
        const pick = agent.pickLakeTarget(obs, eligible);
        if (eligible.includes(pick)) return { target: pick, source: 'agent', agent, obs };
        console.warn(`[bot] lake target ${pick} from ${holderId} is not eligible; using random fallback`);
      } catch (err) {
        console.error(`[bot] Agent threw in pickLakeTarget for ${holderId}:`, err);
      }
    }
    return { target: eligible[Math.floor(Math.random() * eligible.length)], source: 'fallback' };
  }

  /**
   * Bot lake announcement (live games).
   *
   * Asks the holder's own agent (`HeuristicAgent.declareLake` →
   * `LakePolicy.decideLakeClaimForTeam`, with that bot's `AgentTuning`) —
   * the same decision self-play and the benchmarks measure (2026-10-13
   * parity fix: the live path used to run its own inversion rule, so the
   * lake tuning switches had no effect on live games). When the agent is
   * missing, lacks the lake API or throws — and for every bot when
   * `AVALON_BOT_LAKE_VIA_AGENT=0` — falls back to the old rule:
   *   - Good holder  → declare the actual team (loyal players are honest).
   *   - Evil holder  → declare 'good' for an evil ally (washes pressure);
   *                    declare 'evil' for a good target (seeds doubt).
   *   - Unknown team → null (caller falls back to skip).
   *
   * The actual target team is read from `room.ladyOfTheLakeResult` (the
   * private result the engine just exposed to the holder).
   */
  private decideBotLakeClaim(
    room: Room,
    holderId: string,
    targetId: string,
    engine?: GameEngine,
  ): 'good' | 'evil' | null {
    return this.decideBotLakeClaimDetailed(room, holderId, targetId, engine).claim;
  }

  /** `decideBotLakeClaim` plus the seen camp and whether the agent decided（agent 決定的附上它和它讀的觀察）。 */
  private decideBotLakeClaimDetailed(
    room: Room,
    holderId: string,
    targetId: string,
    engine?: GameEngine,
  ): { claim: 'good' | 'evil' | null; actual?: 'good' | 'evil'; source: 'agent' | 'fallback'; agent?: AvalonAgent; obs?: PlayerObservation } {
    const holder = room.players[holderId];
    const target = room.players[targetId];
    const holderTeam = holder?.team;
    if (holderTeam !== 'good' && holderTeam !== 'evil') return { claim: null, source: 'fallback' };

    // Prefer the engine-exposed inspection result (authoritative); fall
    // back to target.team if the live snapshot already cleared the
    // private result.
    const actualTargetTeam: 'good' | 'evil' | undefined =
      (room.ladyOfTheLakeResult === 'good' || room.ladyOfTheLakeResult === 'evil')
        ? room.ladyOfTheLakeResult
        : (target?.team === 'good' || target?.team === 'evil')
          ? target.team
          : undefined;
    if (actualTargetTeam === undefined) return { claim: null, source: 'fallback' };

    const agent = this.botAgents.get(holderId);
    if (engine && isBotLakeViaAgentEnabled() && hasLakeApi(agent)) {
      try {
        const obs = this.buildBotObservation(room, holderId, engine, 'team_select');
        const claim = agent.declareLake(obs, targetId, actualTargetTeam);
        if (claim === 'good' || claim === 'evil' || claim === null) {
          return { claim, actual: actualTargetTeam, source: 'agent', agent, obs };
        }
      } catch (err) {
        console.error(`[bot] Agent threw in declareLake for ${holderId}:`, err);
      }
    }

    if (holderTeam === 'good') {
      // Loyal — declare what was seen.
      return { claim: actualTargetTeam, actual: actualTargetTeam, source: 'fallback' };
    }

    // Evil holder — invert truth to muddy the water (ally→good, opponent→evil).
    return { claim: actualTargetTeam === 'good' ? 'evil' : 'good', actual: actualTargetTeam, source: 'fallback' };
  }

  /** Called whenever a room transitions to 'ended' state */
  private onGameEnded(roomId: string, room: Room): void {
    clearSharedRecords(); // 百科AI 共用的計算（`sharedObs.ts`）：打完就放掉記憶體；別的房間只是重算，決定不變
    // 刺殺階段紅方討論：這局結束了，不再等指令
    this.stopRedTalk(roomId);
    this.redTalk?.delete(roomId);
    this.clearAssassinWatch(roomId);
    // 真人刺客被代刺（5 分鐘代刺、斷線自動刺殺）：學習語料不能當成真人的選擇（練習房看 trace 的 source: 'auto'）
    const autoStabbed = this.autoStabbedRooms?.delete(roomId) ?? false;
    // Practice rooms announce the end exactly once (the trace is sent once).
    if (this.isPracticeRoom(roomId) && !this.practice.markEnded(roomId)) return;
    // 遊戲內回饋：記下百科AI 的角色（寫試算表用），局後聊天再收 15 分鐘。
    if (!this.isPracticeRoom(roomId)) {
      const botRoles: Record<number, string> = {};
      Object.keys(room.players).forEach((id, i) => {
        const p = room.players[id];
        if (p.isBot && p.role) botRoles[i + 1] = p.role;
      });
      getInGameFeedback().endGame(roomId, botRoles);
    }
    const evilWins = room.evilWins === true;
    const playerCount = Object.keys(room.players).length;
    const startTime = this.roomStartTimes.get(roomId);
    const durationSec = startTime ? Math.round((Date.now() - startTime) / 1000) : undefined;

    console.log(`✓ Game ended in room ${roomId}. Winner: ${evilWins ? 'Evil' : 'Good'}`);

    // Edward 2026-04-26 19:31 spec 30「正義方獲勝顯系統訊息」: keep terse
    // 「系統: 正義方獲勝」/「系統: 邪惡方獲勝」format — drop emoji + 「！遊戲
    // 結束。」postfix so the announcement matches the existing system-chat
    // shorthand (對齊 lake declare 的「系統: N>M o」compact style).
    const endMsg = evilWins ? '系統: 邪惡方獲勝' : '系統: 正義方獲勝';
    this.emitSystemChat(roomId, endMsg);

    // Emit game:ended — reveal all roles to all players
    this.broadcastRoomState(roomId, room, true);
    this.io.to(roomId).emit('game:ended', room);

    // 網站「與機器人練習」: practice games are never recorded (no Supabase /
    // Firestore / GitHub archive / stats). The bot decision trace goes
    // to the owner now that every role is public; the sweep removes the room
    // after the review window.
    if (this.isPracticeRoom(roomId)) {
      this.onPracticeGameEnded(roomId, room);
      return;
    }

    // 統一學習資源語料層：一般房間含 AI 補位／AI 騎士時，非阻塞留存去個資學習語料
    if (Object.values(room.players).some((p) => p.isBot === true)) {
      try {
        void recordLearningCorpus(this.withChatSignals(roomId, buildCorpusFromAiRoomGame(room, this.botKnights, { autoAssassination: autoStabbed, startedAt: startTime })));
      } catch (err) {
        console.warn('[ai-corpus] ai_room hook failed:', err instanceof Error ? err.message : 'unknown');
      }
    }

    // Persist asynchronously — never blocks the game flow
    this.persistGameResult(roomId, room, evilWins, playerCount, durationSec).catch(err =>
      console.error('[supabase] persistGameResult error:', err)
    );

    // V2 戰績雙寫（Phase 2c 2026-04-24）：Firestore games/ + games_v2/.
    // 平行於 supabase 寫入，獨立 try/catch 不讓任一路徑失敗影響另一條。
    // 同時觸發該局玩家的 computed_stats 增量重算（冪等，只重算這些 UUID）。
    this.persistGameToFirestore(roomId, room).catch((err) =>
      console.error('[firestore] persistGameToFirestore error:', err),
    );

    // Cleanup engine reference after a short delay (allow late stragglers to reconnect)
    setTimeout(() => {
      this.gameEngines.delete(roomId);
      this.roomStartTimes.delete(roomId);
      const still = this.roomManager.getRoom(roomId);
      if (!still || still.state === 'ended') this.knightLineTalk.forget(roomId);
    }, 5 * 60 * 1000); // 5 minutes
  }

  private async persistGameResult(
    roomId: string,
    room: Room,
    evilWins: boolean,
    playerCount: number,
    durationSec?: number
  ): Promise<void> {
    // Update room state in Supabase
    await updateRoomState(roomId, 'ended', evilWins);

    // Build game records for Supabase users (skip guests with no supabase ID)
    const records: DbGameRecord[] = [];
    for (const [uid, player] of Object.entries(room.players)) {
      const supabaseId = this.supabaseIds.get(uid);
      if (!supabaseId) continue; // guest or unregistered — skip

      const team = player.team as 'good' | 'evil' | null;
      if (!team) continue;

      const playerWon = evilWins ? team === 'evil' : team === 'good';

      records.push({
        room_id:        roomId,
        player_user_id: supabaseId,
        role:           player.role || 'unknown',
        team,
        won:            playerWon,
        // 舊 ±20/−15 ELO 已移除（2026-10-30：網站唯一的 Elo 是分析快取的 rating 區塊，由牌譜重放）；
        // game_records 的 elo_* 欄位是 NOT NULL 的舊欄位，固定寫 0，users.elo_rating 不再變動。
        elo_before:     0,
        elo_after:      0,
        elo_delta:      0,
        player_count:   playerCount,
        duration_sec:   durationSec,
      });
    }

    if (records.length > 0) {
      const recordsSaved = await saveGameRecords(records);
      if (recordsSaved) {
        console.log(`[supabase] Saved ${records.length} game records for room ${roomId}`);
      }

      // Award badges based on this game's results
      for (const record of records) {
        const badges = this.evaluateBadges(record, playerCount, records, room);
        if (badges.length > 0) {
          await awardBadges(record.player_user_id, badges);
        }
      }
    }

    // Flush event log for replay & AI training
    const engine = this.gameEngines.get(roomId);
    if (engine) {
      const events = engine.getEventLog().map(e => ({
        room_id:    roomId,
        seq:        e.seq,
        event_type: e.event_type,
        actor_id:   e.actor_id,
        event_data: e.event_data,
      }));
      const eventsSaved = await saveGameEvents(events);
      if (eventsSaved) {
        console.log(`[supabase] Saved ${events.length} game events for room ${roomId}`);
      }
    }
  }

  /**
   * Firestore dual-write on game end (Phase 2c 2026-04-24).
   *
   * 1. V1 write: `games/{gameId}` via `GameHistoryRepository.saveGameRecord`
   *    （保留舊欄位以支援 leaderboard cache invalidation + 歷史遷移鏡像）
   * 2. V2 write: `games_v2/{gameId}` via `GameHistoryRepositoryV2.saveV2`
   *    （組 V2 原子結構，含 missions / ladyChain / finalResult）
   * 3. V2 computed_stats 增量重算：只針對該局玩家 UUID
   *
   * 每條路徑獨立 try/catch — 任一失敗不影響其他；engine 不阻塞。
   */
  private async persistGameToFirestore(
    roomId: string,
    room: Room,
  ): Promise<void> {
    // 未 end 的房間不落 Firestore（防禦性）
    if (room.state !== 'ended') return;

    const startedAt = this.roomStartTimes.get(roomId) ?? room.createdAt;
    const endedAt = Date.now();

    // V1 write —— winReason 字串對齊 endReason（GameEngine 寫 room.endReason 的語意）
    const winReasonStr =
      room.endReason ??
      (room.evilWins ? 'failed_quests_limit' : 'assassination_failed');

    try {
      const v1Repo = new GameHistoryRepository();
      await v1Repo.saveGameRecord(room, winReasonStr);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'firestore_v1_save_error',
          roomId,
          error: err instanceof Error ? err.message : 'unknown',
        }),
      );
    }

    // V2 write —— 從 Room + engine state 組 V2 record，寫 games_v2/
    let v2Record;
    try {
      const engine = this.gameEngines.get(roomId);
      if (!engine) {
        console.warn(`[firestore] engine missing for room ${roomId}; skip V2 write`);
        return;
      }
      v2Record = buildV2RecordFromRoom(room, engine, {
        startedAtMs: startedAt,
        endedAtMs: endedAt,
      });
      // GitHub 完賽歸檔（一場一檔 append-only JSON）。fire-and-forget：內部
      // best-effort、env 未設則 no-op、絕不 throw。**必須擺在 saveV2 之前**：
      // GitHub-only 模式沒有 Firebase，saveV2 會 throw（getAdminFirestore），
      // 擺後面就會被跳過 → 歸檔漏掉。擺前面確保 Firestore 在不在都能歸檔。
      void archiveGameRecordToGitHub(v2Record);
      const v2Repo = new GameHistoryRepositoryV2();
      await v2Repo.saveV2(v2Record);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: 'firestore_v2_save_error',
          roomId,
          error: err instanceof Error ? err.message : 'unknown',
        }),
      );
      return;
    }

    // V2 computed_stats 增量重算 — 只針對該局玩家 UUID（冪等；不阻塞 game flow）
    if (v2Record) {
      try {
        const statsRepo = new ComputedStatsRepositoryV2();
        await statsRepo.recomputeForGame(v2Record);
      } catch (err) {
        console.warn(
          JSON.stringify({
            event: 'firestore_computed_stats_incremental_warn',
            roomId,
            error: err instanceof Error ? err.message : 'unknown',
          }),
        );
      }
    }
  }

  private evaluateBadges(record: DbGameRecord, playerCount: number, _allRecords: DbGameRecord[], room: Room): string[] {
    const badges: string[] = [];

    // 首次勝利 — pushed on every win; awardBadges() deduplicates so it only stores once
    if (record.won) badges.push('初勝');

    // 梅林之盾 — 以梅林身份獲勝（且未被暗殺）
    if (record.won && record.role === 'merlin') badges.push('梅林之盾');

    // 刺客之影 — 以刺客身份獲勝
    if (record.won && record.role === 'assassin') badges.push('刺客之影');

    // 完美刺客 — 暗殺階段成功找出梅林
    if (record.role === 'assassin' && room.endReason === 'merlin_assassinated') badges.push('完美刺客');

    // 梅林逃脫 — 刺客猜錯，梅林存活並獲勝
    if (record.role === 'merlin' && record.won && room.endReason === 'assassination_failed') badges.push('梅林逃脫');

    // 十人戰場 — 10人局
    if (playerCount >= 10) badges.push('十人戰場');

    // 大局觀 — 8人以上獲勝
    if (record.won && playerCount >= 8) badges.push('大局觀');

    // 速戰速決 — 5 分鐘內獲勝
    if (record.won && record.duration_sec != null && record.duration_sec < 300) badges.push('速戰速決');

    return badges;
  }

  /** Broadcast a system chat message to all players in a room */
  private emitSystemChat(roomId: string, message: string): void {
    this.io.to(roomId).emit('chat:message-received', {
      id: uuidv4(),
      roomId,
      playerId: 'system',
      playerName: '系統',
      message,
      timestamp: Date.now(),
      isSystem: true,
    });
  }

  /** A bot player's own chat line (same shape as a player's message). */
  private emitBotChat(roomId: string, botId: string, message: string): void {
    const room = this.roomManager.getRoom(roomId);
    this.io.to(roomId).emit('chat:message-received', {
      id: uuidv4(),
      roomId,
      playerId: botId,
      playerName: room?.players[botId]?.name ?? botId,
      message,
      timestamp: Date.now(),
    });
  }

  // ─── 刺殺階段紅方討論（站長 2026-11-25，`ai/redAssassinTalk.ts`）────────────
  //
  // Only when at least one red is human. Every red bot posts its Merlin view in the room chat (there is no red-only channel;
  // reds are revealed to each other from the assassination on). A bot assassin does not pick by itself: it asks the reds for
  // 「/刺殺 N」 and assassinates the latest valid seat a few seconds after it arrives, or its own pick when time runs out
  // (inside the room's assassination timer, or 5 minutes without one; the line after the ask names that seat). All-bot reds
  // never reach this: unchanged. The deadline is also kept by the assassination watchdog (`armAssassinWatch`), which does not
  // depend on `pollRedTalk`'s interval or on the engine instance.

  /**
   * Start the red discussion for this game (once per engine). Returns true while a bot assassin is handed to the reds
   * (the caller then must not assassinate by itself).
   */
  private startRedTalk(roomId: string, r: Room, engine: GameEngine, assassinId: string | null): boolean {
    const prev = this.redTalk.get(roomId);
    if (prev && prev.engine === engine) return prev.wait !== null;
    if (prev?.timer) clearInterval(prev.timer);
    this.redTalk.delete(roomId);
    if (!redTalkEnabled()) return false;
    const ids = Object.keys(r.players);
    const reds = ids.filter((id) => r.players[id].team === 'evil');
    if (!reds.some((id) => !r.players[id].isBot)) return false; // 紅方全是機器人：照舊
    const seatOf = (id: string): number => ids.indexOf(id) + 1;
    // 刺殺階段紅方開牌相認：每個紅方都知道隊友的角色與位置
    const allEvilRoles = Object.fromEntries(reds.map((id) => [id, r.players[id].role as Role]));
    const state: { engine: GameEngine; assassinId: string | null; wait: AssassinCommandWait | null; timer: ReturnType<typeof setInterval> | null; shown?: string[] } = {
      engine, assassinId, wait: null, timer: null, shown: [],
    };
    this.redTalk.set(roomId, state);
    let assassinPick: string | null = null;
    for (const id of reds) {
      if (!r.players[id].isBot) continue;
      try {
        const obs: PlayerObservation = { ...this.buildBotObservation(r, id, engine, 'assassination'), allEvilIds: [...reds], allEvilRoles: { ...allEvilRoles } };
        const view = redAssassinView(this.botAgents.get(id), obs, seatOf);
        if (!view) continue;
        if (id === assassinId) assassinPick = view.pick;
        this.emitBotChat(roomId, id, redViewMessage(view, seatOf));
        // 真人刺客等太久時，照紅方機器人在聊天說過的人選代刺（刺客座位以外的機器人）
        if (id !== assassinId) state.shown!.push(view.pick);
      } catch (err) {
        console.error(`[bot] red talk view error in room ${roomId}:`, err);
      }
    }
    if (!assassinId || !r.players[assassinId]?.isBot) return false; // 真人刺客自己決定
    const goods = ids.filter((id) => r.players[id].team !== 'evil');
    const fallback = assassinPick && goods.includes(assassinPick) ? assassinPick : goods[0];
    if (!fallback) return false;
    const now = Date.now();
    // 實際要等多久（正式環境的時間；聊天裡講的也是這個）：沒有倒數 5 分鐘，有倒數取較短、不超過倒數
    const waitMs = assassinWaitDeadline(now, this.assassinationTimerLeftMs(engine)) - now;
    // `redTalkWaitScale` is 1 in production; game-flow tests shrink it so a practice game still finishes in seconds.
    const deadlineAt = now + this.redTalkWait(waitMs);
    state.wait = new AssassinCommandWait({
      mySeat: seatOf(assassinId),
      redSeats: new Set(reds.map(seatOf)),
      tableSeats: new Set(ids.map(seatOf)),
      fallbackSeat: seatOf(fallback),
      deadlineAt,
      submitDelayMs: this.redTalkWait(RED_TALK_SUBMIT_DELAY_MS),
    });
    this.emitBotChat(roomId, assassinId, ASSASSIN_ASK_TEXT);
    // 緊接一句：到時候沒有指令就刺哪一家（就是 fallbackSeat，到期刺的一定是聊天裡講過的這一家）
    this.emitBotChat(roomId, assassinId, assassinAutoNotice(seatOf(fallback), waitMs));
    state.timer = setInterval(() => this.pollRedTalk(roomId), Math.max(50, this.redTalkWait(1000)));
    this.armAssassinWatch(roomId, { kind: 'bot', assassinId, deadlineAt, picks: [fallback] });
    return true;
  }

  /**
   * How long the platform's assassination timer still has (ms), or null when the room has none. Normally the full length
   * (the phase just started); after a live-snapshot restore it is what was left, so neither the bot assassin's wait nor the
   * human auto-stab is armed past the real countdown.
   */
  private assassinationTimerLeftMs(engine: GameEngine): number | null {
    const left = typeof engine.getTimerRemainingMs === 'function' ? engine.getTimerRemainingMs() : null;
    return left ?? engine.getAssassinationTimeoutMs();
  }

  private stopRedTalk(roomId: string): void {
    const st = this.redTalk.get(roomId);
    if (st?.timer) clearInterval(st.timer);
    if (st) st.timer = null;
  }

  /** 停計時器並把這間房的紅方等待從 Map 移除（房間消失／離開刺殺階段時用，否則 redTalkWaits 會一直算 1）。 */
  private clearRedTalk(roomId: string): void {
    this.stopRedTalk(roomId);
    this.redTalk.delete(roomId);
  }

  /** A human's chat line while a bot assassin waits for 「/刺殺 N」. */
  private onRedTalkChat(roomId: string, playerId: string, text: string): void {
    const st = this.redTalk.get(roomId);
    if (!st?.wait || st.wait.done || !st.assassinId) return;
    const r = this.roomManager.getRoom(roomId);
    if (!r || r.state !== 'discussion') return;
    const reply = st.wait.onChat(Object.keys(r.players).indexOf(playerId) + 1, text, Date.now());
    if (reply) this.emitBotChat(roomId, st.assassinId, reply);
  }

  private pollRedTalk(roomId: string): void {
    const st = this.redTalk.get(roomId);
    if (!st?.wait || !st.assassinId) { this.clearRedTalk(roomId); return; }
    const r = this.roomManager.getRoom(roomId);
    if (!r || r.state !== 'discussion' || this.gameEngines.get(roomId) !== st.engine) { this.clearRedTalk(roomId); return; }
    const step = st.wait.poll(Date.now());
    if (!step) return;
    this.stopRedTalk(roomId);
    this.redTalkStab(roomId, r, st.engine, st.assassinId, step.seat, step.reply);
  }

  /** The bot assassin assassinates `seat` (after saying `reply`); a backup good seat when that fails and the room still waits. */
  private redTalkStab(roomId: string, r: Room, engine: GameEngine, assassinId: string, seat: number, reply: string): void {
    const ids = Object.keys(r.players);
    this.emitBotChat(roomId, assassinId, reply);
    const chosen = ids[seat - 1];
    const backup = ids.find((id) => id !== assassinId && r.players[id].team !== 'evil');
    for (const targetId of [chosen, backup]) {
      if (!targetId) continue;
      try {
        const agent = this.botAgents.get(assassinId);
        const killTrace = this.isPracticeRoom(roomId)
          ? this.preparePracticeTrace(r, assassinId, this.buildBotObservation(r, assassinId, engine, 'assassination'), {
              kind: 'assassinate', targetId, source: 'agent', agent,
            })
          : null;
        engine.submitAssassination(assassinId, targetId);
        this.commitPracticeTrace(roomId, killTrace);
        const updated = this.roomManager.getRoom(roomId)!;
        this.emitSystemChat(roomId, `系統: ${seatOfInRoom(assassinId, updated)} 刺殺 ${seatOfInRoom(targetId, updated)}`);
        this.broadcastRoomState(roomId, updated, true);
        this.onGameEnded(roomId, updated);
        return;
      } catch (err) {
        console.error(`[bot] red talk assassination error in room ${roomId}:`, err);
        // 刺不成（例如狀態已變）：房間還在刺殺階段才試備用對象，不讓遊戲卡住
        if (this.roomManager.getRoom(roomId)?.state !== 'discussion') return;
      }
    }
  }

  // ─── 刺殺期限看門狗（站長 2026-12-09 新規則，轉述：刺殺階段等超過 5 分鐘，就刺 AI 建議的對象，建議要顯示在房間聊天）──────
  //
  // One setTimeout per room at the deadline. It looks the room and its engine up again when it fires, so it still works when
  // the engine was replaced or `pollRedTalk`'s interval was stopped while the room stayed in the assassination phase.
  // A live-snapshot restore starts a fresh process: `scheduleBotActions` re-arms it from the restore time (a new 5 minutes).

  private assassinWatchMap(): Map<string, AssassinWatch> {
    if (!this.assassinWatches) this.assassinWatches = new Map();
    return this.assassinWatches;
  }

  private clearAssassinWatch(roomId: string): void {
    const map = this.assassinWatches;
    const w = map?.get(roomId);
    if (w?.timer) clearTimeout(w.timer);
    map?.delete(roomId);
  }

  /** (Re)arm the watchdog of this room. A bot watch fires a little after the deadline so `pollRedTalk` normally acts first. */
  private armAssassinWatch(roomId: string, w: Omit<AssassinWatch, 'timer'>): void {
    this.clearAssassinWatch(roomId);
    const entry: AssassinWatch = { ...w, timer: null };
    this.assassinWatchMap().set(roomId, entry);
    const grace = w.kind === 'bot' ? Math.max(50, this.redTalkWait(1500)) : 0;
    entry.timer = setTimeout(() => this.fireAssassinWatch(roomId, entry), Math.max(0, w.deadlineAt - Date.now()) + grace);
    entry.timer.unref?.();
  }

  private fireAssassinWatch(roomId: string, w: AssassinWatch): void {
    const map = this.assassinWatchMap();
    if (map.get(roomId) !== w) return; // 已經換成新的一筆
    w.timer = null;
    if (this.frozen) return; // 伺服器要關了、已經存檔：接回來後重新算
    const r = this.roomManager.getRoom(roomId);
    const engine = this.gameEngines.get(roomId);
    if (!r || r.state !== 'discussion' || !engine) { map.delete(roomId); return; }
    map.delete(roomId);
    try {
      if (w.kind === 'bot') this.watchdogBotStab(roomId, r, engine, w);
      else this.autoStabForHuman(roomId, r, engine, w);
    } catch (err) {
      console.error(`[assassin-watch] error in room ${roomId}:`, err);
    }
  }

  /** Bot assassin past its deadline and `pollRedTalk` did not finish it (stopped interval, replaced engine…). */
  private watchdogBotStab(roomId: string, r: Room, engine: GameEngine, w: AssassinWatch): void {
    const ids = Object.keys(r.players);
    const killer = assassinatorRole(Object.values(r.players).map((p) => p.role));
    const assassinId = killer ? ids.find((id) => r.players[id].role === killer) : undefined;
    if (!assassinId || assassinId !== w.assassinId || !r.players[assassinId].isBot) return;
    const st = this.redTalk.get(roomId);
    // 還在等指令：照等待的規則收尾（有隊友的指令就照指令，沒有就是到期的人選）
    const step = st?.wait && !st.wait.done && st.assassinId === assassinId ? st.wait.poll(Math.max(Date.now(), w.deadlineAt)) : null;
    if (step) {
      this.stopRedTalk(roomId);
      this.redTalkStab(roomId, r, engine, assassinId, step.seat, step.reply);
      return;
    }
    const target = w.picks[0];
    if (!target || !r.players[target]) return;
    const seat = ids.indexOf(target) + 1;
    this.redTalkStab(roomId, r, engine, assassinId, seat, `沒有收到紅方隊友的 /刺殺 指令，時間到了，我照 AI 的建議刺 ${seatLabel(seat)}`);
  }

  /**
   * Human assassin in the assassination phase: arm the 5-minute auto-stab once per game (kept when the engine is replaced).
   * Not when the platform's assassination timer is 5 minutes or shorter (that timer decides, as before), not in async rooms
   * (pause-and-wait, players may take days), and not when `ASSASSIN_AUTO_STAB=off`.
   */
  private armHumanAssassinAuto(roomId: string, r: Room, engine: GameEngine, assassinId: string): void {
    if (!assassinAutoStabEnabled() || r.mode === 'async') return;
    const existing = this.assassinWatches?.get(roomId);
    if (existing && existing.kind === 'human' && existing.assassinId === assassinId) return;
    const now = Date.now();
    const deadline = humanAssassinAutoDeadline(now, this.assassinationTimerLeftMs(engine));
    if (deadline === null) return;
    // startRedTalk 剛跑過：紅方機器人這一局在聊天說過的第一人選
    const picks = [...(this.redTalk.get(roomId)?.shown ?? [])];
    this.armAssassinWatch(roomId, { kind: 'human', assassinId, deadlineAt: now + this.redTalkWait(deadline - now), picks });
    const ids = Object.keys(r.players);
    const goods = new Set(ids.filter((id) => r.players[id].team !== 'evil' && id !== assassinId));
    const suggested = pickShownSuggestion(picks, goods);
    this.emitSystemChat(roomId, autoStabRuleText(suggested ? ids.indexOf(suggested) + 1 : null));
  }

  /**
   * Disconnected assassin (3 s after the disconnect, non-practice rooms only): auto-target a random good player. The behaviour is
   * unchanged; since 2026-12-10 it is marked like #499's auto-stab — this kill is not the player's decision: `autoStabbedRooms`
   * keeps it out of the learning corpus as a human choice, and the chat says 「斷線自動刺殺，不是玩家自己的決定」 before the
   * usual 「系統: A 刺殺 T」. Practice rooms never get here (the disconnect auto-act skips them), so there is no practice trace.
   */
  private autoStabForDisconnected(roomId: string, r: Room, engine: GameEngine, playerId: string): void {
    const killer = assassinatorRole(Object.values(r.players).map((p) => p.role));
    const assassinId = killer ? Object.keys(r.players).find(id => r.players[id].role === killer) : undefined;
    if (assassinId !== playerId) return;
    const goodPlayers = Object.keys(r.players).filter(id => id !== playerId && r.players[id].team === 'good');
    if (goodPlayers.length === 0) return;
    const target = goodPlayers[Math.floor(Math.random() * goodPlayers.length)];
    engine.submitAssassination(playerId, target);
    const updated = this.roomManager.getRoom(roomId)!;
    this.emitSystemChat(roomId, disconnectStabText(Object.keys(updated.players).indexOf(target) + 1));
    // Edward 2026-04-26 19:31 spec 31 —「系統: A 刺殺 T」
    // for disconnect-auto path too (consistent across all
    // assassination entry points).
    this.emitSystemChat(
      roomId,
      `系統: ${seatOfInRoom(playerId, updated)} 刺殺 ${seatOfInRoom(target, updated)}`
    );
    this.broadcastRoomState(roomId, updated, true);
    // 斷線自動刺殺不是真人的選擇：學習語料不記成那位真人的刺殺決定（同 #499 自動代刺）。標記緊貼著 `onGameEnded` 才設、
    // 用完一定清掉：前面任何一步丟錯（呼叫端會吞掉）都不會留下標記，害同一間房下一局真人自己的刺殺被當成自動刺殺。
    if (!this.autoStabbedRooms) this.autoStabbedRooms = new Set();
    this.autoStabbedRooms.add(roomId);
    try {
      this.onGameEnded(roomId, updated);
    } finally {
      this.autoStabbedRooms.delete(roomId);
    }
    console.log(`[auto] Submitted assassination for disconnected assassin ${playerId} → ${target}`);
  }

  /**
   * The human assassin did not choose within 5 minutes: assassinate the AI suggestion. Red bots' picks already shown in chat
   * come first (`pickShownSuggestion`); with none, the assassin seat's own view (same `redAssassinView` /
   * `HeuristicAgent.assassinationReadout` as a bot assassin) is computed and shown in chat first. Practice rooms trace it with
   * source 'auto' (not the player's decision); `autoStabbedRooms` keeps it out of the learning corpus as a human choice.
   */
  private autoStabForHuman(roomId: string, r: Room, engine: GameEngine, w: AssassinWatch): void {
    const ids = Object.keys(r.players);
    const killer = assassinatorRole(Object.values(r.players).map((p) => p.role));
    const assassinId = killer ? ids.find((id) => r.players[id].role === killer) : undefined;
    if (!assassinId || assassinId !== w.assassinId || r.players[assassinId].isBot) return;
    const seatOf = (id: string): number => ids.indexOf(id) + 1;
    const reds = ids.filter((id) => r.players[id].team === 'evil');
    const goods = ids.filter((id) => r.players[id].team !== 'evil' && id !== assassinId);
    if (goods.length === 0) return;
    const agent = new HeuristicAgent(assassinId);
    const obs: PlayerObservation = {
      ...this.buildBotObservation(r, assassinId, engine, 'assassination'),
      allEvilIds: [...reds],
      allEvilRoles: Object.fromEntries(reds.map((id) => [id, r.players[id].role as Role])),
    };
    let targetId = pickShownSuggestion(w.picks, new Set(goods));
    if (!targetId) {
      let view: ReturnType<typeof redAssassinView> = null;
      try { view = redAssassinView(agent, obs, seatOf); } catch { view = null; }
      if (view && goods.includes(view.pick)) {
        targetId = view.pick;
        this.emitSystemChat(roomId, autoSuggestionText(view, seatOf));
      }
    }
    if (!targetId) {
      targetId = goods[0];
      this.emitSystemChat(roomId, `系統: AI 建議刺殺 ${seatLabel(seatOf(targetId))}。`);
    }
    // 刺不成（例如狀態已變）：房間還在刺殺階段才換下一個藍方，不讓遊戲卡住
    for (const id of [targetId, ...goods.filter((g) => g !== targetId)]) {
      try {
        this.emitSystemChat(roomId, autoStabText(seatOf(id)));
        // 練習房照 trace 的寫法記錄，來源標成自動代刺（source: 'auto'），不是玩家自己的決定
        const killTrace = this.isPracticeRoom(roomId)
          ? this.preparePracticeTrace(r, assassinId, obs, { kind: 'assassinate', targetId: id, source: 'auto', agent })
          : null;
        engine.submitAssassination(assassinId, id);
        this.commitPracticeTrace(roomId, killTrace);
        if (!this.autoStabbedRooms) this.autoStabbedRooms = new Set();
        this.autoStabbedRooms.add(roomId);
        const updated = this.roomManager.getRoom(roomId)!;
        this.emitSystemChat(roomId, `系統: ${seatOfInRoom(assassinId, updated)} 刺殺 ${seatOfInRoom(id, updated)}`);
        this.broadcastRoomState(roomId, updated, true);
        this.onGameEnded(roomId, updated);
        return;
      } catch (err) {
        console.error(`[assassin-watch] auto-stab error in room ${roomId}:`, err);
        if (this.roomManager.getRoom(roomId)?.state !== 'discussion') return;
      }
    }
  }

  private handleChatMessage(socket: Socket, roomId: string, message: string): void {
    try {
      // Rate limiting
      const chatIdentifier = `${socket.id}:chat`;
      if (!chatLimiter.isAllowed(chatIdentifier)) {
        socket.emit('error', 'Sending messages too frequently. Please wait.');
        return;
      }

      const room = this.roomManager.getRoom(roomId);
      if (!room) return;

      const playerId = socket.data.playerId;
      const player = room.players[playerId];
      if (!player) return;

      // Validate message content
      const trimmedMessage = message.trim();
      if (!trimmedMessage || trimmedMessage.length > 500) {
        socket.emit('error', 'Message must be between 1 and 500 characters');
        return;
      }

      this.io.to(roomId).emit('chat:message-received', {
        id: uuidv4(),
        roomId,
        playerId,
        playerName: player.name,
        message: trimmedMessage,
        timestamp: Date.now(),
      });
      // 刺殺階段：刺客機器人在等紅方隊友的「/刺殺 N」
      this.onRedTalkChat(roomId, playerId, trimmedMessage);
      // 湖中宣告只打在聊天裡（站長 2026-11-26）：讀得懂就照按鈕一樣記下
      this.onLakeChat(roomId, playerId, trimmedMessage);
      // 遊戲內回饋（站長 2026-11-26）：有百科AI 的局，對它玩法的回饋記下來
      this.onInGameFeedbackChat(roomId, playerId, trimmedMessage);
      // 發言狀態影響行為（站長 2026-11-30）：開了這個附加功能的 AI騎士 讀對它的罵／誇
      this.onChatMood(roomId, playerId, trimmedMessage);
    } catch (error) {
      console.error('Error sending chat message:', error);
    }
  }

  /**
   * 湖中宣告只打在聊天裡（站長 2026-11-26「因為有時候玩家的湖中宣告會只送文字」，game/lakeChatDeclare.ts）：
   * 剛驗完湖、還沒宣告的那位在下一個任務結果出來前打「湖3好」「2>3 o」這類話，讀得懂就照按鈕一樣
   * declareLakeResult（紀錄多 declaredVia: 'chat'），系統訊息多「（取自聊天）」。每個房間都適用；LAKE_CHAT_DECLARE=off 關掉。
   */
  private onLakeChat(roomId: string, playerId: string, text: string): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room || room.players[playerId]?.isBot) return;
      const watcher = getLakeChatWatcher();
      const claim = watcher.claimFor(roomId, room, playerId, text);
      if (!claim) return;
      const engine = this.gameEngines.get(roomId);
      if (!engine) return;
      const record = engine.declareLakeResult(playerId, claim, { via: 'chat' });
      if (!record) return;
      watcher.noteDeclared();
      const updated = this.roomManager.getRoom(roomId) ?? room;
      this.emitSystemChat(
        roomId,
        `系統: ${seatOfInRoom(playerId, updated)}>${seatOfInRoom(record.targetId, updated)} ${claim === 'good' ? 'o' : 'x'}${LAKE_CHAT_SUFFIX}`,
      );
      // 跟按鈕一樣：引擎的 onStateChange 已經廣播並排好百科AI 的下一步，這裡只補一次廣播。
      this.broadcastRoomState(roomId, updated);
    } catch (err) {
      console.error(`[lake-chat] declare failed in room ${roomId}: ${err instanceof Error ? err.message : 'unknown'}`);
    }
  }

  /**
   * 附加功能「發言狀態影響行為」（站長 2026-11-30，`arena/chatMood.ts`）：真人在遊戲中的一句話，交給這間房每一位開了這個功能的
   * AI騎士（點到它的座位「N家」、名字，或桌上只有它一個 AI 時說「AI／機器人」→ 全額；對整桌說 → 打折）。心情換了、玩家也開了
   * 「回一句」→ 那位騎士在聊天室回一句短的（一個任務最多一次）。另外記一筆量測用的訊號（`chatMoodSignals`）。內容不寫 log。
   */
  private onChatMood(roomId: string, playerId: string, text: string): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room || room.players[playerId]?.isBot || room.state === 'lobby' || room.state === 'ended') return;
      const signal = classifyChatMood(text);
      if (!signal) return;
      const ids = Object.keys(room.players);
      const round = room.currentRound ?? 1;
      const engine = this.gameEngines.get(roomId);
      if (engine) {
        let entry = this.chatMoodSignals.get(roomId);
        if (!entry || entry.engine !== engine) { entry = { engine, signals: [] }; this.chatMoodSignals.set(roomId, entry); }
        if (entry.signals.length < 300) {
          entry.signals.push({ seat: ids.indexOf(playerId) + 1, round, scold: signal.scold, praise: signal.praise, targets: mentionedSeats(text) });
        }
      }
      const botIds = ids.filter((id) => room.players[id].isBot);
      for (const botId of botIds) {
        const agent = this.botAgents.get(botId);
        if (!(agent instanceof KnightAgent) || !agent.chatMood) continue;
        const knight = getKnight(this.botKnights.get(botId));
        const names = [String(room.players[botId].name ?? ''), knight?.baseName ?? '', (knight?.baseName ?? '').replace(/^AI騎士_/, '')];
        const weight = chatMoodTarget(text, { seat: ids.indexOf(botId) + 1, names, onlyBot: botIds.length === 1 });
        agent.chatMood.onChat(playerId, signal, weight, round);
        const reply = agent.chatMood.takeReaction(round);
        if (reply) this.emitBotChat(roomId, botId, reply);
      }
    } catch (err) {
      console.warn(`[chat-mood] failed in room ${roomId}: ${err instanceof Error ? err.name : 'unknown'}`);
    }
  }

  /** 學習語料加上這一局的罵／誇訊號（沒有就原樣），並清掉。 */
  private withChatSignals(roomId: string, rec: LearningCorpusRecord): LearningCorpusRecord {
    return attachChatSignals(rec, this.takeChatSignals(roomId));
  }

  /** 這一局的罵／誇訊號拿出來（沒有 → undefined），並清掉。 */
  private takeChatSignals(roomId: string): LearningCorpusChatSignal[] | undefined {
    const entry = this.chatMoodSignals.get(roomId);
    this.chatMoodSignals.delete(roomId);
    if (!entry || entry.engine !== this.gameEngines.get(roomId) || entry.signals.length === 0) return undefined;
    return entry.signals;
  }

  /** 遊戲內回饋（src/inGameFeedback）：有在收的局，交給它判斷；內容不寫 log。 */
  private onInGameFeedbackChat(roomId: string, playerId: string, text: string): void {
    const capture = getInGameFeedback();
    if (!capture.isCapturing(roomId)) return;
    const room = this.roomManager.getRoom(roomId);
    if (!room || room.players[playerId]?.isBot) return;
    const ids = Object.keys(room.players);
    const leaderId = ids[room.leaderIndex];
    const attemptsThisRound = (room.voteHistory ?? []).filter((v) => v.round === room.currentRound).length;
    capture.onChat(roomId, {
      seat: ids.indexOf(playerId) + 1,
      text,
      phase: room.state,
      round: room.currentRound,
      proposal: attemptsThisRound + (room.state === 'voting' ? 1 : 0),
      leaderIsBot: !!(leaderId && room.players[leaderId]?.isBot),
    });
  }

  // ─── #63 Public lobby chat ──────────────────────────────────────────────
  //
  // Rooms use Socket.IO rooms keyed by roomId. For the lobby we reuse that
  // primitive with a single well-known room name so every connected socket
  // that joined it receives broadcasts. Snapshot-on-join means late arrivals
  // see the last 50 messages instead of an empty panel.
  //
  // Auth policy: reads open to everyone (guests included); writes restricted
  // to non-guest users. Guest clients still get `lobby:snapshot` on join so
  // they can read along, but their `lobby:send-message` is rejected with a
  // friendly i18n-friendly error code the client translates on the UI side.

  private static readonly LOBBY_ROOM = 'lobby:public';

  private handleLobbyJoin(socket: Socket): void {
    try {
      socket.join(GameServer.LOBBY_ROOM);
      socket.emit('lobby:snapshot', this.lobbyChat.snapshot());
    } catch (error) {
      console.error('[lobby] join error:', error);
    }
  }

  private handleLobbySendMessage(socket: Socket, message: unknown): void {
    try {
      const user = socket.data.user as User | undefined;
      if (!user) {
        socket.emit('lobby:error', 'not-authenticated');
        return;
      }

      // Guests can read the lobby chat but cannot send. Upsell to registration.
      if (user.provider === 'guest') {
        socket.emit('lobby:error', 'guest-read-only');
        return;
      }

      const chatIdentifier = `${socket.id}:lobby-chat`;
      if (!lobbyChatLimiter.isAllowed(chatIdentifier)) {
        socket.emit('lobby:error', 'rate-limited');
        return;
      }

      const trimmed = LobbyChatBuffer.validateBody(message);
      if (!trimmed) {
        socket.emit('lobby:error', 'invalid-message');
        return;
      }

      const msg: LobbyChatMessage = {
        id: uuidv4(),
        playerId: user.uid,
        playerName: user.displayName,
        message: trimmed,
        timestamp: Date.now(),
        source: 'lobby',
      };

      this.lobbyChat.append(msg);
      this.io.to(GameServer.LOBBY_ROOM).emit('lobby:message-received', msg);

      // #82 — mirror lobby-origin messages to external LINE group + Discord
      // channel (fire-and-forget; no-op if env vars or bot clients missing).
      tryMirrorFanout(msg);
    } catch (error) {
      console.error('[lobby] send-message error:', error);
    }
  }

  private handleAddBot(socket: Socket, roomId: string, knightRaw?: unknown): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }
      if (room.host !== (socket.data.playerId as string)) {
        socket.emit('error', 'Only the host can add bots'); return;
      }
      if (room.state !== 'lobby') {
        socket.emit('error', 'Cannot add bots after game has started'); return;
      }
      if (Object.keys(room.players).length >= room.maxPlayers) {
        socket.emit('error', 'Room is full'); return;
      }

      const knightId = resolveKnightId(knightRaw);
      this.addBotToRoom(room, knightId ?? undefined);
      this.broadcastRoomState(roomId, room);
      console.log(`✓ Bot AI added to room ${roomId}${knightId ? ` (knight ${knightId})` : ''}`);
    } catch (error) {
      console.error('Error adding bot:', error);
      socket.emit('error', 'Failed to add bot');
    }
  }

  /**
   * 第 56b 回合 C：這一桌每一個機器人換成 `opponentTypeForRoom` 的策略層（基準線＋`PROFILE_OVERRIDES`；環境變數照舊蓋在基準線上）。
   * 只換 HeuristicAgent（開局前還沒有任何對局狀態）；已經是同一套的就不換。
   */
  private applyOpponentProfile(room: Room): OpponentType {
    const humans = humanNamesOfRoom(room);
    const tableS = humans.length > 0 ? this.tableStrengthOf(humans) : null;
    const type = opponentTypeForRoom(room, tableS);
    // 練習房（PRACTICE-…）在真人桌讀法上再加練習房的開關（第 98 回合 B、C；站長決定 #406）。
    const overrides = overridesForTable(type, { practice: isPracticeRoomId(room.id) });
    for (const [pid, p] of Object.entries(room.players)) {
      if (!p.isBot) continue;
      const agent = this.botAgents.get(pid);
      if (!(agent instanceof HeuristicAgent)) continue;
      // 指定了 AI騎士（不是百科）：角色剛發好，每一局都照這一局的角色、陣營重建（騎士的開關蓋在策略層上面，
      // 再加那位玩家的殘差層——同擂台 table.ts，arena/knightAgent.ts）。
      const knightId = this.botKnights.get(pid);
      if (knightId && knightId !== DEFAULT_KNIGHT_ID) {
        const team = p.team === 'evil' ? 'evil' : p.team === 'good' ? 'good' : null;
        this.botAgents.set(pid, createKnightAgent(pid, knightId, p.role, team, overrides));
        this.botProfiles.set(pid, type);
        continue;
      }
      if ((this.botProfiles.get(pid) ?? 'ai') === type) continue;
      this.botAgents.set(pid, new HeuristicAgent(pid, undefined, undefined, overrides));
      this.botProfiles.set(pid, type);
    }
    if (type !== 'ai') console.log(`[bot] room ${room.id}: ${OPPONENT_LABEL[type]}（S ${tableS ?? '—'}）`);
    return type;
  }

  /**
   * Seat a new bot (HeuristicAgent) in `room`; returns its id.
   * `knightId`（名冊裡的 id）：座位名換成那位 AI騎士（AI騎士_ED）；同一間房有第二位同一騎士時才加序號（AI騎士_ED_01、AI騎士_ED_02）；
   * 沒給 = 百科（AI騎士_百科；兩位以上 AI騎士_百科_01、_02…）。
   */
  private addBotToRoom(room: Room, knightId?: string): string {
    let botId = `BOT-${uuidv4().slice(0, 6).toUpperCase()}`;
    while (room.players[botId]) botId = `BOT-${uuidv4().slice(0, 6).toUpperCase()}`;
    // Edward 2026-04-29: AI no longer split into difficulty tiers.
    // Every bot is named "AI" and runs the unified strongest strategy
    // (Wave A baseline + Wave B pyramid + Wave C role-aware decision
    //  tree + 4 hard rules). Per-player seat numbers (the PlayerCard
    // chip) disambiguate multiple bots in the same room.
    // 站長 2026-11-26：百科AI 改名 AI騎士_{風格}_{##}；2026-11-27 起一位騎士一個名字，同房有兩位以上同一騎士才加序號（tidyKnightSeatNames）。
    const knight = knightId ? getKnight(knightId) : undefined;
    const name = nextKnightSeatName(knight ? knight.baseName : knightName(), Object.values(room.players).map((p) => String(p.name ?? '')));
    room.players[botId] = {
      id: botId,
      name,
      role: null,
      team: null,
      status: 'active',
      isBot: true,
      createdAt: Date.now(),
    };
    this.botAgents.set(botId, new HeuristicAgent(botId));
    this.botProfiles.delete(botId);
    if (knight) this.botKnights.set(botId, knight.id);
    else this.botKnights.delete(botId);
    this.tidyKnightSeatNames(room, knight ? knight.baseName : knightName());
    return botId;
  }

  /**
   * 站長 2026-11-27：「所有的AI騎士應該都只有一隻 … 那個數字本來是場上如果有多個同一隻AI騎士才需要的」。
   * 這間房裡 `baseName` 這位騎士的機器人座位：只有一個 → 名字不帶序號（`AI騎士_ED`）；好幾個 → 照加入順序 `_01`、`_02`…。
   * 只在大廳（加、移除機器人）和練習房開局前呼叫；開局後名字不再動。
   */
  private tidyKnightSeatNames(room: Room, baseName: string): void {
    const base = baseName.toLowerCase();
    const seatRe = /_\d{2,3}$/;
    const seats = Object.values(room.players).filter((p) => {
      if (!p.isBot) return false;
      const n = String(p.name ?? '').toLowerCase();
      return n === base || (n.startsWith(`${base}_`) && seatRe.test(n) && n.slice(0, n.lastIndexOf('_')) === base);
    });
    seats.forEach((p, i) => { p.name = seats.length === 1 ? baseName : `${baseName}_${i < 9 ? `0${i + 1}` : String(i + 1)}`; });
  }

  private handleRemoveBot(socket: Socket, roomId: string, botId: string): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }
      if (room.host !== (socket.data.playerId as string)) {
        socket.emit('error', 'Only the host can remove bots'); return;
      }
      if (room.state !== 'lobby') {
        socket.emit('error', 'Cannot remove bots after game has started'); return;
      }
      if (!room.players[botId]?.isBot) {
        socket.emit('error', 'Player is not a bot'); return;
      }

      const removedKnight = getKnight(this.botKnights.get(botId));
      const removedName = String(room.players[botId].name ?? '');
      delete room.players[botId];
      this.botAgents.delete(botId);
      this.botProfiles.delete(botId);
      this.botKnights.delete(botId);
      // 同一位騎士只剩一個座位時拿掉序號（AI騎士_ED_02 移走 → 剩下的 AI騎士_ED_01 變回 AI騎士_ED）。
      this.tidyKnightSeatNames(room, removedKnight ? removedKnight.baseName : removedName.replace(/_\d{2,3}$/, ''));
      this.broadcastRoomState(roomId, room);
    } catch (error) {
      console.error('Error removing bot:', error);
      socket.emit('error', 'Failed to remove bot');
    }
  }

  /**
  /**
   * Factory: create a GameEngine wired to broadcast state changes autonomously
   * (vote timeouts, quest timeouts, assassination timeout).
   *
   * Async mode (棋瓦 P2): also passes hooks so the engine can fire-and-forget
   * push notifications via AsyncNotifier whenever pending actors change or
   * the game ends. The hooks no-op for realtime rooms (notify() inspects
   * `room.mode === 'async'` itself), so this wiring is zero-regression for
   * the existing realtime path.
   */
  private createGameEngine(roomId: string, room: Room): GameEngine {
    return new GameEngine(
      room,
      (updatedRoom: Room) => {
        const r = this.roomManager.getRoom(roomId);
        if (!r) return;
        if (r.state === 'ended') {
          this.broadcastRoomState(roomId, r, true);
          this.onGameEnded(roomId, r);
        } else {
          this.broadcastRoomState(roomId, r);
          this.scheduleBotActions(roomId);
        }
      },
      {
        onPendingChanged: (r, pending) => {
          const notifier = getAsyncNotifier();
          if (!notifier) return;
          // Fire-and-forget; AsyncNotifier swallows per-player errors and
          // returns a summary that callers don't need on the hot path.
          void notifier.notify(r, pending).catch((err) => {
            console.error('[GameServer] AsyncNotifier.notify failed:', err);
          });
        },
        onGameEnded: (r) => {
          const notifier = getAsyncNotifier();
          if (!notifier) return;
          void notifier.notifyGameEnded(r).catch((err) => {
            console.error('[GameServer] AsyncNotifier.notifyGameEnded failed:', err);
          });
        },
      },
    );
  }

  /**
   * Build a PlayerObservation for a bot player, applying Avalon role-knowledge rules
   * so each bot only sees what their role is entitled to see.
   */
  private buildBotObservation(
    r: Room,
    botId: string,
    engine: GameEngine,
    gamePhase: PlayerObservation['gamePhase']
  ): PlayerObservation {
    const player = r.players[botId];
    const myRole = player.role!;
    const myTeam = player.team!;

    // Compute which other players this bot can identify as evil
    let knownEvils: string[] = [];
    if (myRole === 'merlin') {
      // Edward 2026-04-26 00:22 spec: Merlin sees ALL evil EXCEPT
      // Mordred. Oberon IS visible to Merlin (the three thumbs-up evils
      // = 刺/娜/奧). The "exclude Oberon" rule applies only to evil-evil
      // recognition, NOT to Merlin. Mirrors getVisiblePlayerIds and
      // SelfPlayEngine.getKnownEvils. See GameServer.visibility.test.ts.
      knownEvils = Object.entries(r.players)
        .filter(([id, p]) => id !== botId && p.team === 'evil' && p.role !== 'mordred')
        .map(([id]) => id);
    } else if (myTeam === 'evil' && myRole !== 'oberon') {
      // Evil (except Oberon) sees other evil except Oberon
      knownEvils = Object.entries(r.players)
        .filter(([id, p]) => id !== botId && p.team === 'evil' && p.role !== 'oberon')
        .map(([id]) => id);
    }

    // Percival sees both Merlin and Morgana — can't tell which is which
    const knownWizards: string[] | undefined = myRole === 'percival'
      ? Object.entries(r.players)
          .filter(([id, p]) => id !== botId && (p.role === 'merlin' || p.role === 'morgana'))
          .map(([id]) => id)
      : undefined;

    // Edward 2026-04-24 batch 3 — assassin hard-filter at assassination
    // phase: inject the full evil roster so the assassin cannot pick
    // Oberon/Mordred (hidden from `knownEvils` mid-game). Mirrors
    // SelfPlayEngine.buildObservation. Narrow-scope field — undefined
    // in all other phases and roles. Wave C 2026-04-29 prod fix
    // (audit `staging/subagent_results/round4_audit_3items_2026-04-29.md`
    // §其他 #7).
    // The assassinator: the assassin, or Mordred (7 players) / Morgana when
    // no assassin is dealt (`game/assassinator.ts`, 2026-10-26 fix).
    const dealtRoles = Object.values(r.players).map((p) => p.role);
    const allEvilIds = isAssassinator(myRole, dealtRoles) && gamePhase === 'assassination'
      ? Object.entries(r.players)
          .filter(([, p]) => p.team === 'evil')
          .map(([id]) => id)
      : undefined;
    // 刺殺階段紅方開牌相認 (Edward 2026-10-26): the assassinator also knows each red's role.
    const allEvilRoles = allEvilIds
      ? Object.fromEntries(allEvilIds.map((id) => [id, r.players[id].role as Role]))
      : undefined;

    // Public-only Lake history: declared records, plus finished undeclared
    // ones as 'none' (S1-9c, 2026-10-14) — the pending lake stays hidden so
    // the holder's intermediate state stays private. `result` (private) is
    // stripped; the holder alone gets it through `myLakeResults` (S1-9b).
    const lakeHistory = publicLakeHistory(r);
    const myLakeResults = privateLakeResults(r, botId);

    return {
      myPlayerId:    botId,
      myRole,
      myTeam,
      playerCount:   Object.keys(r.players).length,
      allPlayerIds:  Object.keys(r.players),
      knownEvils,
      knownWizards,
      // The engine's sizes (swapR1R2 / the 9-player variant change them; `PercivalR1Lead` picks this size).
      // Partial engine stand-ins (tests) may lack the method → undefined = the AVALON_CONFIG table.
      questTeamSizes: typeof engine.getEffectiveQuestSizes === 'function' ? engine.getEffectiveQuestSizes() : undefined,
      allEvilIds,
      allEvilRoles,
      currentRound:  r.currentRound,
      currentLeader: engine.getCurrentLeaderId(),
      failCount:     r.failCount,
      questResults:  r.questResults as ('success' | 'fail')[],
      gamePhase,
      ...(r.state === 'lady_of_the_lake' ? { atLake: true as const } : {}),
      voteHistory:   r.voteHistory,
      questHistory:  r.questHistory,
      proposedTeam:  r.questTeam,
      lakeHistory,
      lakeStart:     lakeStartOf(r),
      myLakeResults,
      evilCount:     Object.values(r.players).filter((p) => p.team === 'evil').length,
      // The public lobby setup (which roles are dealt, never who holds them).
      lobbyRoles:    dealtRoles.filter((x): x is NonNullable<typeof x> => x !== null && x !== undefined),
      // #435：跟著一局累積的快取以這個字串分局（一局一個 `GameEngine`；同一個房間再開一局是新的引擎）。
      gameId:        gameIdOf(engine),
    };
  }

  /**
   * After each state broadcast, schedule bot actions for any pending bot turns.
   * Uses a small random delay to simulate thinking without making humans wait.
   *
   * Edward 2026-04-25 「AI 選人會卡住 3/4/9 都卡特別久」— previous delays
   * (0.6–1.5s leader pick + 0.6–1.4s × N bots vote stagger) compounded to
   * 7–17s per voting attempt × up to 5 attempts per round = 30-80s of dead
   * air, which UX-wise reads as "stuck" even though the agent never actually
   * blocked. We tightened all three delays to keep the human-feel cue but
   * cap per-attempt latency well under 5 s.
   */
  // Bounded recovery per proposal; do not create an unbounded timer loop if
  // GameEngine consistently rejects a bot ballot (#20).
  private readonly botVoteRecovery = new Map<string, { round: number; proposal: number; attempts: number }>();

  private scheduleBotActions(roomId: string): void {
    if (this.frozen) return; // 伺服器要關了、已經存檔：機器人不再動，接回來後重新排
    const room = this.roomManager.getRoom(roomId);
    if (!room || room.state === 'lobby' || room.state === 'ended') return;

    const engine = this.gameEngines.get(roomId);
    if (!engine) return;

    const delay = this.botDelay(250 + Math.random() * 350); // 0.25–0.6s (was 0.6–1.5s)

    setTimeout(() => {
      const r = this.roomManager.getRoom(roomId);
      if (!r || r.state === 'ended') return;

      try {
        if (r.state === 'voting' && r.questTeam.length === 0) {
          // Team selection — check if leader is a bot
          const leaderId = engine.getCurrentLeaderId();
          const leader = r.players[leaderId];
          if (leader?.isBot) {
            // Fallback: if anything in the AI agent path blows up (agent missing,
            // wrong action type, illegal teamIds, etc.) we MUST still advance the
            // game. The previous code silently `return`ed and left the room
            // hanging on the bot leader's turn — #bug "AI 選人卡住" (2026-04-24).
            // The engine's own quest sizes (swapR1R2 and the 9-player variant
            // change them; 2026-10-26 fix — the AVALON_CONFIG size made the
            // fallback fail too and left the room hanging).
            const roundSize = (): number =>
              engine.getEffectiveQuestSizes()[r.currentRound - 1]
                ?? AVALON_CONFIG[Object.keys(r.players).length]?.questTeams[r.currentRound - 1] ?? 2;

            let chosenTeam: string[] | null = null;
            const leaderAgent = this.botAgents.get(leaderId);
            // Practice trace needs the pre-decision view (selectQuestTeam mutates history).
            const leaderObs = this.isPracticeRoom(roomId)
              ? this.buildBotObservation(r, leaderId, engine, 'team_select')
              : null;
            // The leader's pre-decision view, reused by the padding below (#545 (a)).
            let padObs: PlayerObservation | null = leaderObs;
            // Padding keeps the leader's private seat rules: a Percival leader never gets a thumb
            // padded in (`BotTeamPadding.ts`); other roles pad in seat order as before.
            const pickFallbackTeam = (preferred: readonly string[] = []): string[] => {
              if (!padObs) {
                try {
                  padObs = this.buildBotObservation(r, leaderId, engine, 'team_select');
                } catch (obsErr) {
                  console.error(`[bot] Padding view failed for ${leaderId} in room ${roomId}:`, obsErr);
                }
              }
              return padBotTeam(padObs, preferred, roundSize(), leaderId, Object.keys(r.players));
            };
            let teamSource: 'agent' | 'fallback' = 'agent';
            try {
              const agent = leaderAgent;
              if (agent) {
                // 練習局：交給 AI 的就是理由要拍照的那一份（Round 38 `ownView` 的偏移掛在 AI 從它做出來的觀察上，拍照才接得到）。
                const obs = leaderObs ?? this.buildBotObservation(r, leaderId, engine, 'team_select');
                padObs = obs;
                const action = agent.act(obs);
                if (action.type === 'team_select' && Array.isArray(action.teamIds) && action.teamIds.length > 0) {
                  chosenTeam = action.teamIds;
                }
              }
            } catch (agentErr) {
              console.error(`[bot] Agent threw in selectTeam for ${leaderId} in room ${roomId}:`, agentErr);
            }

            if (!chosenTeam) {
              chosenTeam = pickFallbackTeam();
              teamSource = 'fallback';
              console.warn(`[bot] Using fallback team for bot leader ${leaderId} in room ${roomId}: ${chosenTeam.join(',')}`);
            }

            // Practice trace is prepared before the engine call (the forced
            // 5th proposal appends to the shared vote history) and stored
            // only once the engine accepted the team.
            const traceTeam = (
              team: string[],
              source: 'agent' | 'fallback',
            ): Omit<PracticeTraceEntry, 'id' | 'at'> | null => leaderObs
              ? this.preparePracticeTrace(r, leaderId, leaderObs, { kind: 'team_propose', teamIds: team, source, agent: leaderAgent })
              : null;
            try {
              const teamTrace = traceTeam(chosenTeam, teamSource);
              engine.selectQuestTeam(chosenTeam);
              this.commitPracticeTrace(roomId, teamTrace);
            } catch (selectErr) {
              // selectQuestTeam can throw on wrong size / unknown id. Retry with fallback.
              console.error(`[bot] selectQuestTeam rejected AI pick for ${leaderId} in room ${roomId}:`, selectErr);
              // Keep as much of the agent's pick as fits the engine's size.
              const safe = pickFallbackTeam(chosenTeam);
              try {
                const safeTrace = traceTeam(safe, 'fallback');
                engine.selectQuestTeam(safe);
                this.commitPracticeTrace(roomId, safeTrace);
              } catch (safeErr) {
                console.error(`[bot] Fallback selectQuestTeam also failed in room ${roomId}:`, safeErr);
                return; // truly unrecoverable; leave for operator intervention
              }
            }

            const updated = this.roomManager.getRoom(roomId)!;
            this.broadcastRoomState(roomId, updated);
            this.scheduleBotActions(roomId); // schedule voting bots
          }
        } else if (r.state === 'voting' && r.questTeam.length > 0) {
          // Team vote — stagger each bot vote by 150–350 ms so they feel
          // human-ish but the whole batch finishes in ≤3 s even with 9 bots.
          // Edward 2026-04-25 「AI 選人會卡住 3/4/9 都卡特別久」 — old
          // 0.6–1.4 s × 9 = up to 12.6 s/attempt × 5 attempts = 60+ s.
          const botVoters = Object.entries(r.players).filter(
            ([pid, player]) => player.isBot && !(pid in r.votes)
          );
          // 2026-10-13: identify the proposal these ballots belong to. A
          // duplicate timer (a second scheduleBotActions tick queued while
          // bots were still voting) used to fire after the proposal resolved
          // and drop a ballot into the NEXT, not-yet-proposed team (stale vote).
          const proposalKey = r.voteHistory.length;
          let offset = 0;
          for (const [pid] of botVoters) {
            const stagger = offset;
            offset += this.botDelay(150 + Math.random() * 200);
            setTimeout(() => {
              // Each bot callback runs in a fresh timer stack: the outer
              // scheduleBotActions try/catch cannot protect it (#20).
              try {
                const snapshot = this.roomManager.getRoom(roomId);
                if (!snapshot || snapshot.state !== 'voting' || pid in snapshot.votes) return;
                if (snapshot.questTeam.length === 0 || snapshot.voteHistory.length !== proposalKey) return;
                const eng = this.gameEngines.get(roomId);
                if (!eng) return;
                const agent = this.botAgents.get(pid);
                let voteObs: PlayerObservation | null = null;
                let voteSource: 'agent' | 'fallback' = 'fallback';
                // Normal ballot is the station's R1/R2 rule: approve when
                // included in the proposed team, reject otherwise.
                let vote = snapshot.questTeam.includes(pid);
                try {
                  if (agent) {
                    const obs = this.buildBotObservation(snapshot, pid, eng, 'team_vote');
                    voteObs = obs;
                    const action = agent.act(obs);
                    if (action.type === 'team_vote' && typeof action.vote === 'boolean') {
                      vote = action.vote;
                      voteSource = 'agent';
                    }
                  }
                } catch (agentError) {
                  console.error(`[bot] Vote agent failed for ${pid} in room ${roomId}; using normal ballot:`, agentError);
                }
                // Trace is optional; it must never prevent the fallback vote.
                let voteTrace: Omit<PracticeTraceEntry, 'id' | 'at'> | null = null;
                try {
                  voteTrace = this.isPracticeRoom(roomId)
                    ? this.preparePracticeTrace(snapshot, pid, voteObs ?? this.buildBotObservation(snapshot, pid, eng, 'team_vote'), {
                        kind: 'team_vote', vote, source: voteSource, agent,
                      })
                    : null;
                } catch (traceError) {
                  console.error(`[bot] Vote trace failed for ${pid} in room ${roomId}:`, traceError);
                }
                eng.submitVote(pid, vote);
                // The ballot is now committed. Optional trace / broadcast
                // failures must not suppress scheduling the next phase or
                // cause this accepted vote to be submitted a second time.
                try {
                  this.commitPracticeTrace(roomId, voteTrace);
                } catch (traceCommitError) {
                  console.error(`[bot] Vote trace commit failed for ${pid} in room ${roomId}:`, traceCommitError);
                }
                const updated = this.roomManager.getRoom(roomId);
                if (!updated) return;
                try {
                  this.broadcastRoomState(roomId, updated);
                } catch (broadcastError) {
                  console.error(`[bot] Vote state broadcast failed for ${pid} in room ${roomId}:`, broadcastError);
                }
                if (updated.state === 'ended') {
                  try {
                    this.onGameEnded(roomId, updated);
                  } catch (endError) {
                    console.error(`[bot] Vote game-end hook failed for ${pid} in room ${roomId}:`, endError);
                  }
                  return;
                }
              // Edward 2026-04-25 P0「輪到我投任務成功 就斷線」 — bot-as-last-
              // team-voter stuck-quest fix.
              //
              // Original guard: `votes.length === playerCount` → schedule
              // next bots. But when this bot's submitVote completed the
              // tally, `engine.resolveVoting()` synchronously fired and
              // cleared `room.votes = {}` plus advanced state to 'quest'
              // (or 'voting' next round / 'ended'). So `votes.length === 0`,
              // the guard never matched, and `scheduleBotActions` was NOT
              // queued for the new phase. Quest then sat idle until the 30s
              // QUEST_TIMEOUT auto-success fired — UX-wise reads as "卡住 /
              // 斷線" because a player on the quest team sees their UI hang
              // for 30 s before the next phase appears.
              //
              // Fix: also trigger scheduleBotActions when the engine state
              // moved away from 'voting' (resolveVoting fired this tick).
              // Original "all players voted" guard preserved so non-resolve
              // ticks still chain into late-arriving bot ballots correctly.
              //
              // 2026-10-13: a REJECTED proposal keeps state 'voting' and clears
              // the ballots, so neither guard above matched and the next
              // (bot) leader waited for the 90 s AFK timer — forever in rooms
              // without timers. A resolved proposal is detected by the vote
              // history growing.
                if (updated.state !== 'voting'
                    || updated.voteHistory.length !== proposalKey
                    || Object.keys(updated.votes).length === Object.keys(updated.players).length) {
                  this.scheduleBotActions(roomId);
                }
              } catch (voteError) {
                // Do not crash Node.js or strand all other bot timers.
                console.error(`[bot] Vote timer failed for ${pid} in room ${roomId}:`, voteError);
              }
            }, stagger);
          }
          // Recheck after the last staggered callback: a transient exception
          // must not strand a practice room with no AFK timer. Bound retries
          // to two per proposal so a broken engine cannot spin forever.
          if (botVoters.length > 0) {
            setTimeout(() => {
              const current = this.roomManager.getRoom(roomId);
              if (!current || current.state !== 'voting' || current.questTeam.length === 0
                  || current.voteHistory.length !== proposalKey) {
                this.botVoteRecovery.delete(roomId);
                return;
              }
              const missing = Object.entries(current.players).some(
                ([id, player]) => player.isBot && !(id in current.votes)
              );
              if (!missing) {
                this.botVoteRecovery.delete(roomId);
                return;
              }
              const prior = this.botVoteRecovery.get(roomId);
              const attempts = prior?.round === current.currentRound && prior.proposal === proposalKey
                ? prior.attempts : 0;
              if (attempts >= 2) {
                console.error(`[bot] Vote recovery exhausted for room ${roomId}, proposal ${proposalKey}`);
                return;
              }
              this.botVoteRecovery.set(roomId, { round: current.currentRound, proposal: proposalKey, attempts: attempts + 1 });
              console.warn(`[bot] Retrying missing bot votes in room ${roomId}, attempt ${attempts + 1}`);
              this.scheduleBotActions(roomId);
            }, offset + this.botDelay(100));
          }
        } else if (r.state === 'quest') {
          // Quest vote — stagger each bot member vote by 200–450 ms (was
          // 0.7–1.5 s). Edward 2026-04-25 stuck-feel root cause: cumulative
          // stagger reads as "AI 選人會卡住" even though no real block.
          const botMembers = r.questTeam.filter(id => r.players[id]?.isBot);
          let offset = 0;
          for (const memberId of botMembers) {
            const stagger = offset;
            offset += this.botDelay(200 + Math.random() * 250);
            setTimeout(() => {
              // Defensive try/catch: a `scheduleBotActions` re-tick (line ~1896,
              // fired so still-pending HUMAN members get re-evaluated) can
              // re-enter this timer for a bot that ALREADY quest-voted this
              // round → GameEngine.submitQuestVote throws "already voted". That
              // throw runs on a fresh timer stack, so it escaped the outer
              // scheduleBotActions try/catch and crashed the whole process
              // (repro: mixed human+bot quest team, human slow to vote).
              // Swallow the redundant double-vote — the engine already rejected
              // it; there is nothing further to advance.
              try {
                const snapshot = this.roomManager.getRoom(roomId);
                if (!snapshot || snapshot.state !== 'quest') return;
                const eng = this.gameEngines.get(roomId);
                if (!eng) return;
                const player = snapshot.players[memberId];
                if (!player?.isBot) return;
                const agent = this.botAgents.get(memberId);
                let questObs: PlayerObservation | null = null;
                let questSource: 'agent' | 'fallback' = 'fallback';
                const chosenCard = agent
                  ? (() => {
                      const obs = this.buildBotObservation(snapshot, memberId, eng, 'quest_vote');
                      questObs = obs;
                      const action = agent.act(obs);
                      if (action.type === 'quest_vote') {
                        questSource = 'agent';
                        return action.vote;
                      }
                      return 'success';
                    })()
                  : (player.team === 'evil' && Math.random() > 0.5 ? 'fail' : 'success');
                // S1-11 (2026-10-14): the same faction guard as the human path
                // ("Good players can only vote success") — a good bot's card is
                // success whatever its agent returned.
                const vote = goodBotQuestCard(player.team, chosenCard);
                const questTrace = this.isPracticeRoom(roomId)
                  ? this.preparePracticeTrace(snapshot, memberId, questObs ?? this.buildBotObservation(snapshot, memberId, eng, 'quest_vote'), {
                      kind: 'quest_card', card: vote, source: questSource, agent,
                    })
                  : null;
                eng.submitQuestVote(memberId, vote);
                this.commitPracticeTrace(roomId, questTrace);
                const updated = this.roomManager.getRoom(roomId)!;
                if (updated.state === 'ended') {
                  this.broadcastRoomState(roomId, updated, true);
                  this.onGameEnded(roomId, updated);
                  return;
                }
                this.broadcastRoomState(roomId, updated);
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (!/already voted/i.test(msg)) {
                  console.error(`[bot quest-vote] ${memberId} in room ${roomId}:`, err);
                }
              }
            }, stagger);
          }
          // After all bots have submitted, check state (human members may still need to vote)
          if (botMembers.length > 0) {
            setTimeout(() => { this.scheduleBotActions(roomId); }, offset);
          }
        } else if (r.state === 'lady_of_the_lake') {
          // Lady of the Lake — if bot holds the Lady, its agent picks the
          // target (`pickBotLakeTarget`; random fallback) and then declares
          // (`decideBotLakeClaim`). After inspection, the bot must declare
          // or skip so the phase finalizes and the round advances; otherwise the next
          // scheduleBotActions tick (triggered by submitLadyOfTheLakeTarget's
          // onStateChange) sees the new bot holder and chains another inspect,
          // burning the entire lady_of_the_lake round in a single tick and
          // leaving any human eventually on the chain unable to act (Edward
          // 2026-04-25 10:20 +08 — "湖中女神使用卡住了").
          const holderId = r.ladyOfTheLakeHolder;
          // CASE 1 — pre-inspection: bot is the current holder and has yet
          // to pick a target. After inspect we synchronously skip declaration.
          //
          // 2026-10-13: two scheduleBotActions ticks in the same lady phase
          // used to queue two inspections; the second always failed with
          // "not the Lady of the Lake holder". One pending pick per holder.
          const lakeKey = `${roomId}:${r.currentRound}:${holderId ?? ''}`;
          if (
            holderId
            && r.players[holderId]?.isBot
            && !r.ladyOfTheLakeResult
            && !this.pendingBotLake.has(lakeKey)
          ) {
            const usedIds = r.ladyOfTheLakeUsed ?? [];
            const eligible = Object.keys(r.players).filter(id => id !== holderId && !usedIds.includes(id));
            const lakePick = this.pickBotLakeTargetDetailed(r, holderId, eligible, engine);
            const targetId = lakePick?.target;
            const lakeTargetTrace = lakePick && this.isPracticeRoom(roomId)
              ? this.preparePracticeTrace(r, holderId, lakePick.obs ?? this.buildBotObservation(r, holderId, engine, 'team_select'), {
                  kind: 'lake_target', targetId: lakePick.target, eligible, source: lakePick.source, agent: lakePick.agent,
                })
              : null;
            if (targetId) {
              this.pendingBotLake.add(lakeKey);
              setTimeout(() => {
                this.pendingBotLake.delete(lakeKey);
                const snapshot = this.roomManager.getRoom(roomId);
                if (!snapshot || snapshot.state !== 'lady_of_the_lake') return;
                const eng = this.gameEngines.get(roomId);
                if (!eng) return;
                try {
                  eng.submitLadyOfTheLakeTarget(holderId, targetId);
                  this.commitPracticeTrace(roomId, lakeTargetTrace);
                  // Edward 2026-04-25 22:38 +08「湖中女神宣告怪怪的 0>1 ?
                  // 但 0 跟 1 都是忠臣」— bot 之前 100% skip → chat 永遠 `?`，
                  // 即便忠臣 bot 看到忠臣 target 也沒誠實宣告。改成讓 bot 開口：
                  //   - 好人 holder: 誠實宣告 actual target team
                  //   - 壞人 holder: 同夥洗 'good'，對手隨機（簡化版 SelfPlay 啟發）
                  // 失敗 fallback 仍走 skip 維持原 phase advance 保險。
                  setTimeout(() => {
                    const s2 = this.roomManager.getRoom(roomId);
                    if (!s2 || s2.state !== 'lady_of_the_lake') return;
                    const eng2 = this.gameEngines.get(roomId);
                    if (!eng2) return;
                    try {
                      const decided = this.decideBotLakeClaimDetailed(s2, holderId, targetId, eng2);
                      const claim = decided.claim;
                      const claimTrace = this.isPracticeRoom(roomId)
                        ? this.preparePracticeTrace(s2, holderId, decided.obs ?? this.buildBotObservation(s2, holderId, eng2, 'team_select'), {
                            kind: 'lake_declare', targetId, claim, actual: decided.actual, source: decided.source, agent: decided.agent,
                          })
                        : null;
                      if (claim !== null) {
                        const record = eng2.declareLakeResult(holderId, claim);
                        this.commitPracticeTrace(roomId, claimTrace);
                        if (record) {
                          // Edward 2026-04-26 18:35: bot lake-declare 也走 simple
                          // 格式 (對齊 human declare path 上方修改).
                          const declarerSeatNum = seatOfInRoom(holderId, s2);
                          const targetSeatNum = seatOfInRoom(record.targetId, s2);
                          const claimSymbol = claim === 'good' ? 'o' : 'x';
                          this.emitSystemChat(
                            roomId,
                            `系統: ${declarerSeatNum}>${targetSeatNum} ${claimSymbol}`
                          );
                          this.broadcastRoomState(roomId, s2);
                        }
                      } else {
                        eng2.skipLakeDeclaration(holderId);
                        this.commitPracticeTrace(roomId, claimTrace);
                      }
                    } catch (err) {
                      console.error(`[bot] declareLakeResult error in room ${roomId}:`, err);
                      // Best-effort fallback — keep phase moving even if declare failed.
                      try {
                        eng2.skipLakeDeclaration(holderId);
                      } catch (skipErr) {
                        console.error(`[bot] skipLakeDeclaration fallback error in room ${roomId}:`, skipErr);
                      }
                    }
                  }, this.botDelay(1500));
                } catch (err) {
                  console.error(`[bot] submitLadyOfTheLakeTarget error in room ${roomId}:`, err);
                }
              }, this.botDelay(1000 + Math.random() * 1000));
            }
          } else if (
            // CASE 2 — post-inspection by a human: a human just inspected a
            // bot, the bot is now waiting on a declaration that will never
            // come from the engine. The human declarer (history[last].holderId)
            // owns declare/skip — bots should NOT declare on their behalf.
            // Nothing to schedule here; the human's declare/skip click or the
            // 90s AFK timeout drives the phase forward.
            r.ladyOfTheLakeResult
            && r.ladyOfTheLakeHistory
            && r.ladyOfTheLakeHistory.length > 0
          ) {
            const last = r.ladyOfTheLakeHistory[r.ladyOfTheLakeHistory.length - 1];
            // If the last declarer is a bot (e.g. bot inspected a human and
            // human is now holder), skip on the bot's behalf so the phase
            // advances and the human can play their lady on the next round.
            if (last && r.players[last.holderId]?.isBot) {
              setTimeout(() => {
                const snapshot = this.roomManager.getRoom(roomId);
                if (!snapshot || snapshot.state !== 'lady_of_the_lake') return;
                const eng = this.gameEngines.get(roomId);
                if (!eng) return;
                try {
                  const skipTrace = this.isPracticeRoom(roomId)
                    ? this.preparePracticeTrace(snapshot, last.holderId, this.buildBotObservation(snapshot, last.holderId, eng, 'team_select'), {
                        kind: 'lake_declare', targetId: last.targetId, claim: null, actual: last.result, source: 'fallback',
                      })
                    : null;
                  eng.skipLakeDeclaration(last.holderId);
                  this.commitPracticeTrace(roomId, skipTrace);
                } catch (err) {
                  console.error(`[bot] skipLakeDeclaration (post-human) error in room ${roomId}:`, err);
                }
              }, this.botDelay(1500));
            }
          }
        } else if (r.state === 'discussion') {
          // Find assassin — if bot, use HeuristicAgent to pick the most Merlin-like target
          // The assassinator (assassin; Mordred at 7 players; Morgana when neither is dealt).
          const killer = assassinatorRole(Object.values(r.players).map((p) => p.role));
          const assassinEntry = killer ? Object.entries(r.players).find(([, p]) => p.role === killer) : undefined;
          // 紅方有真人：紅方機器人先在聊天說梅林看法；刺客是機器人時交給紅方隊友用「/刺殺 N」決定（紅方全是機器人：照舊，直接刺）
          const handedToReds = this.startRedTalk(roomId, r, engine, assassinEntry?.[0] ?? null);
          // 真人刺客：刺殺階段開始起算 5 分鐘沒選，伺服器照 AI 建議代刺（站長 2026-12-09 新規則，轉述）
          if (assassinEntry && !r.players[assassinEntry[0]]?.isBot) this.armHumanAssassinAuto(roomId, r, engine, assassinEntry[0]);
          if (!handedToReds && assassinEntry && r.players[assassinEntry[0]]?.isBot) {
            const assassinId = assassinEntry[0];
            const agent = this.botAgents.get(assassinId);
            let targetId: string;
            let assassinObs: PlayerObservation | null = null;
            if (agent) {
              const obs = this.buildBotObservation(r, assassinId, engine, 'assassination');
              assassinObs = obs;
              const action = agent.act(obs);
              targetId = action.type === 'assassinate' ? action.targetId : '';
            } else {
              const goodPlayers = Object.keys(r.players).filter(
                id => r.players[id].team === 'good' && id !== assassinId
              );
              targetId = goodPlayers[Math.floor(Math.random() * goodPlayers.length)] ?? '';
            }
            if (targetId && r.players[targetId]) {
              const killTrace = this.isPracticeRoom(roomId)
                ? this.preparePracticeTrace(r, assassinId, assassinObs ?? this.buildBotObservation(r, assassinId, engine, 'assassination'), {
                    kind: 'assassinate', targetId, source: assassinObs ? 'agent' : 'fallback', agent,
                  })
                : null;
              engine.submitAssassination(assassinId, targetId);
              this.commitPracticeTrace(roomId, killTrace);
              const updated = this.roomManager.getRoom(roomId)!;
              // Edward 2026-04-26 19:31 spec 31 — same「系統: A 刺殺 T」
              // announcement for bot-driven assassination (mirror handler
              // path so chat is consistent regardless of human/bot).
              this.emitSystemChat(
                roomId,
                `系統: ${seatOfInRoom(assassinId, updated)} 刺殺 ${seatOfInRoom(targetId, updated)}`
              );
              this.broadcastRoomState(roomId, updated, true);
              this.onGameEnded(roomId, updated);
            }
          }
        }
      } catch (err) {
        console.error(`[bot] Error processing bot action in room ${roomId}:`, err);
      }
    }, delay);
  }

  private handleSpectateRoom(socket: Socket, roomId: string): void {
    try {
      // Normalize short code to full ID
      const allRooms = this.roomManager.getAllRooms();
      const room = allRooms.find(r => r.id === roomId || r.id.slice(0, 8).toUpperCase() === roomId.toUpperCase());
      if (!room) { socket.emit('error', 'Room not found'); return; }
      if (this.isPracticeRoom(room.id)) {
        socket.emit('error', '練習房不開放觀戰');
        return;
      }
      if (room.state === 'lobby' || room.state === 'ended') {
        socket.emit('error', '此房間不可觀戰 (No spectating in lobby/ended rooms)');
        return;
      }
      // Cannot spectate if already a player — use canonical playerId, fall back to uid
      const spectatorPlayerId = (socket.data.playerId as string | undefined) || (socket.data.user?.uid as string | undefined);
      if (spectatorPlayerId && room.players[spectatorPlayerId]) {
        socket.emit('error', 'Already a player in this room');
        return;
      }

      const fullRoomId = room.id;
      socket.join(fullRoomId);
      socket.data.spectatingRoomId = fullRoomId;
      if (!this.spectators.has(fullRoomId)) {
        this.spectators.set(fullRoomId, new Set());
      }
      this.spectators.get(fullRoomId)!.add(socket.id);

      // Send current state immediately
      const spectatorRoom = this.sanitizeRoomForSpectator(room);
      socket.emit('game:state-updated', spectatorRoom);
      socket.emit('game:spectating', fullRoomId);
      console.log(`👁 Spectator joined room ${fullRoomId} (${socket.id})`);
    } catch (err) {
      console.error('Error handling spectate-room:', err);
    }
  }

  private handleLeaveSpectate(socket: Socket, roomId: string): void {
    const spectatorSet = this.spectators.get(roomId);
    if (spectatorSet) spectatorSet.delete(socket.id);
    socket.leave(roomId);
    socket.data.spectatingRoomId = undefined;
    socket.emit('game:left-room');
  }

  private handleLeaveRoom(socket: Socket, roomId: string): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }

      // 網站「與機器人練習」: the owner leaving removes the practice room.
      if (this.isPracticeRoom(roomId)) {
        // 雙人瓦：任一位真人離開 → 另一位可以讓百科代打或結束（打完了就只是離開，對方還能看回顧）。
        const leaveSession = this.practice.get(roomId);
        if (leaveSession?.duo && isPracticeHuman(leaveSession, socket.data.playerId as string | undefined)) {
          this.handleDuoRoomLeave(socket, roomId, leaveSession);
          return;
        }
        const practiceOwner = this.practice.get(roomId)?.ownerId;
        if (practiceOwner && socket.data.playerId === practiceOwner) {
          this.disposePracticeRoom(roomId, 'left');
          this.playerToSocket.delete(practiceOwner);
          socket.leave(roomId);
          socket.data.roomId = undefined;
          socket.data.playerId = undefined;
          socket.emit('game:left-room');
          console.log(`✓ Practice room ${roomId} closed by its player`);
          return;
        }
      }

      const playerId = socket.data.playerId as string;
      const inLobby  = room.state === 'lobby';
      const inActive = room.state !== 'lobby' && room.state !== 'ended';
      const wasHost  = room.host === playerId;
      const previousHost = room.host;

      // Edward 2026-04-25: 房主離開 → 自動交接給下一位座位順位的真人玩家.
      // 座位順序 = Object.keys(room.players) 插入順序（GameEngine seat 索引同源）.
      // Active game 中也要交接而不中斷遊戲；唯一真人離開 = 房間解散.
      const seatOrder = Object.keys(room.players);
      const nextHumanHostId = seatOrder.find(
        id => id !== playerId && !room.players[id]?.isBot,
      );

      if (wasHost && !nextHumanHostId) {
        // No other humans — delete room across all states (host was the only human).
        this.playerToSocket.delete(playerId);
        socket.leave(roomId);
        socket.data.roomId = undefined;
        socket.data.playerId = undefined;
        this.roomManager.deleteRoom(roomId);
        this.gameEngines.delete(roomId);
        this.roomStartTimes.delete(roomId);
        this.clearRedTalk(roomId);
        this.clearAssassinWatch(roomId);
        socket.emit('game:left-room');
        console.log(`✓ Host ${playerId} left room ${roomId} — no other humans, room dissolved`);
        return;
      }

      if (wasHost && nextHumanHostId) {
        room.host = nextHumanHostId;
        console.log(
          `✓ Host transfer in room ${roomId}: ${previousHost} → ${nextHumanHostId} (state=${room.state})`,
        );
      }

      // Player removal vs disconnection:
      //  - lobby/ended: hard-remove (no GameEngine state to break).
      //  - active game: mark disconnected to keep engine references intact
      //    (votes, questTeam, leaderIndex). Auto-act fallbacks already handle
      //    disconnected players (handleDisconnect logic).
      if (inLobby || room.state === 'ended') {
        delete room.players[playerId];
      } else if (inActive) {
        const player = room.players[playerId];
        if (player) player.status = 'disconnected';
      }

      this.playerToSocket.delete(playerId);
      socket.leave(roomId);
      socket.data.roomId = undefined;
      socket.data.playerId = undefined;

      this.broadcastRoomState(roomId, room);
      this.io.to(roomId).emit('game:player-left', playerId);
      socket.emit('game:left-room');

      console.log(`✓ Player ${playerId} left room ${roomId} (state=${room.state}, hostTransferred=${wasHost})`);
    } catch (error) {
      console.error('Error leaving room:', error);
      socket.emit('error', 'Failed to leave room');
    }
  }

  private handleSetRoleOptions(socket: Socket, roomId: string, options: Record<string, unknown>): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }
      if (room.host !== (socket.data.playerId as string)) { socket.emit('error', 'Only the host can change role options'); return; }
      if (room.state !== 'lobby') { socket.emit('error', 'Cannot change roles after game starts'); return; }

      // Boolean toggles (canonical evil roles + Lady enable + R1/R2 swap +
      // 9-variant option 2 inverted protection).
      const boolKeys = ['percival', 'morgana', 'oberon', 'mordred', 'ladyOfTheLake', 'swapR1R2', 'variant9Option2'] as const;
      for (const key of boolKeys) {
        if (key in options) {
          ((room.roleOptions as unknown) as Record<string, boolean>)[key] = Boolean(options[key]);
        }
      }

      // `variant9Player` — enum 'standard' | 'oberonMandatory' (Part 6).
      // When reverting to 'standard', clear the dependent `variant9Option2`
      // flag so stale state can never leak into a non-9-variant game.
      if ('variant9Player' in options) {
        const v = options.variant9Player;
        if (v === 'standard' || v === 'oberonMandatory') {
          ((room.roleOptions as unknown) as Record<string, string>).variant9Player = v;
          if (v === 'standard') {
            ((room.roleOptions as unknown) as Record<string, boolean>).variant9Option2 = false;
          }
        }
      }

      // `ladyStart` — enum 'random' | 'seat0'..'seat9' (Part 3).
      if ('ladyStart' in options) {
        const v = options.ladyStart;
        const validLadyStart = typeof v === 'string' && /^(random|seat[0-9])$/.test(v);
        if (validLadyStart) {
          ((room.roleOptions as unknown) as Record<string, string>).ladyStart = v;
        }
      }

      room.updatedAt = Date.now();
      this.broadcastRoomState(roomId, room);
    } catch (error) {
      console.error('Error setting role options:', error);
      socket.emit('error', 'Failed to set role options');
    }
  }

  private handleToggleReady(socket: Socket, roomId: string, playerId: string): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }
      if (room.state !== 'lobby') return; // only in lobby
      if (typeof playerId !== 'string' || !Object.prototype.hasOwnProperty.call(room.players, playerId)) return;

      // Ensure readyPlayerIds exists (backward compat)
      if (!room.readyPlayerIds) room.readyPlayerIds = [];

      const idx = room.readyPlayerIds.indexOf(playerId);
      if (idx >= 0) {
        room.readyPlayerIds.splice(idx, 1); // un-ready
      } else {
        room.readyPlayerIds.push(playerId); // ready
      }
      room.updatedAt = Date.now();
      this.broadcastRoomState(roomId, room);
    } catch (error) {
      console.error('Error toggling ready:', error);
    }
  }

  private handleSetMaxPlayers(socket: Socket, roomId: string, count: number): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }

      if (room.host !== (socket.data.playerId as string)) {
        socket.emit('error', 'Only the host can change max players');
        return;
      }

      if (room.state !== 'lobby') {
        socket.emit('error', 'Cannot change max players after game starts');
        return;
      }

      if (typeof count !== 'number' || !Number.isFinite(count)) {
        socket.emit('error', 'Invalid player count');
        return;
      }
      const clamped = Math.max(5, Math.min(10, Math.round(count)));
      if (clamped < Object.keys(room.players).length) {
        socket.emit('error', `目前已有 ${Object.keys(room.players).length} 名玩家，無法設為 ${clamped} 人`);
        return;
      }

      room.maxPlayers = clamped;
      room.updatedAt = Date.now();
      this.broadcastRoomState(roomId, room);
    } catch (error) {
      console.error('Error setting max players:', error);
      socket.emit('error', 'Failed to set max players');
    }
  }

  /**
   * Edward 2026-04-25:「思考時間在遊戲開始前可以調整」— host-only timer
   * adjustment while the room is in the `lobby` state. Mirrors the guard
   * shape of {@link handleSetMaxPlayers} / {@link handleSetRoleOptions}:
   *   - room exists
   *   - caller is the room host
   *   - room.state === 'lobby' (game has not started)
   *   - value passes {@link isTimerMultiplier} (0.5 | 1 | 1.5 | 2 | null)
   *
   * The GameEngine reads `room.timerConfig?.multiplier` lazily inside
   * {@code getTimerMultiplier()} per phase, so updating the field
   * pre-game just changes the value the engine resolves on first read.
   * Once {@link handleStartGame} flips state to `voting`, this handler
   * rejects further changes — the running game's timer values stay locked.
   */
  private handleSetTimerMultiplier(socket: Socket, roomId: string, multiplier: unknown): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }

      if (room.host !== (socket.data.playerId as string)) {
        socket.emit('error', 'Only the host can change thinking time');
        return;
      }

      if (room.state !== 'lobby') {
        socket.emit('error', 'Cannot change thinking time after game starts');
        return;
      }

      if (!isTimerMultiplier(multiplier)) {
        socket.emit('error', 'Invalid thinking-time multiplier');
        return;
      }

      const next: TimerConfig = { multiplier: multiplier as TimerMultiplier };
      room.timerConfig = next;
      room.updatedAt = Date.now();
      this.broadcastRoomState(roomId, room);
    } catch (error) {
      console.error('Error setting timer multiplier:', error);
      socket.emit('error', 'Failed to set thinking time');
    }
  }

  private handleRematch(socket: Socket, roomId: string): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }

      // Only host can trigger rematch
      const requesterId = socket.data.playerId as string;
      if (room.host !== requesterId) {
        socket.emit('error', 'Only the host can start a rematch');
        return;
      }

      if (room.state !== 'ended') {
        socket.emit('error', 'Rematch only available after game ends');
        return;
      }

      if (this.isPracticeRoom(roomId)) {
        socket.emit('error', '練習房請按「再練一局」');
        return;
      }

      // Clean up old game engine
      const oldEngine = this.gameEngines.get(roomId);
      if (oldEngine) {
        oldEngine.cleanup();
        this.gameEngines.delete(roomId);
      }
      this.roomStartTimes.delete(roomId);

      // Remove old bot agents, then re-create them for bots still in the room
      for (const pid of Object.keys(room.players)) {
        if (room.players[pid].isBot) {
          this.botAgents.delete(pid);
          this.botProfiles.delete(pid);
        }
      }
      for (const [pid, player] of Object.entries(room.players)) {
        if (!player.isBot) continue;
        // Edward 2026-04-29 — unified strongest strategy for every bot.
        // Legacy `botDifficulty` on Player is ignored; all rematched
        // bots are re-instantiated as HeuristicAgent (hard).
        const agent = new HeuristicAgent(pid);
        this.botAgents.set(pid, agent);
      }

      // Reset room state (keep players and host, clear all game data)
      room.state = 'lobby';
      room.currentRound = 0;
      room.votes = {};
      room.questTeam = [];
      room.questResults = [];
      room.failCount = 0;
      room.evilWins = null;
      room.leaderIndex = 0;
      room.voteHistory = [];
      room.questHistory = [];
      room.questVotedCount = 0;
      room.endReason = undefined;
      room.assassinTargetId = undefined;
      room.ladyOfTheLakeHolder = undefined;
      room.ladyOfTheLakeTarget = undefined;
      room.ladyOfTheLakeResult = undefined;
      room.ladyOfTheLakeUsed = [];
      room.readyPlayerIds = [];
      room.updatedAt = Date.now();

      // Reset each player's role and team
      for (const player of Object.values(room.players)) {
        player.role = null;
        player.team = null;
        player.vote = undefined;
        player.kills = undefined;
        player.status = player.status === 'disconnected' ? 'disconnected' : 'active';
      }

      // Create fresh engine
      this.gameEngines.set(roomId, this.createGameEngine(roomId, room));

      this.broadcastRoomState(roomId, room);
      console.log(`↩ Rematch started in room ${roomId} by ${requesterId}`);
    } catch (error) {
      console.error('Error handling rematch:', error);
      socket.emit('error', 'Failed to start rematch');
    }
  }

  private handleKickPlayer(socket: Socket, roomId: string, targetPlayerId: string): void {
    try {
      const room = this.roomManager.getRoom(roomId);
      if (!room) { socket.emit('error', 'Room not found'); return; }

      // Only host can kick
      const requesterId = socket.data.playerId as string;
      if (room.host !== requesterId) {
        socket.emit('error', 'Only the host can kick players');
        return;
      }

      // Can only kick during lobby
      if (room.state !== 'lobby') {
        socket.emit('error', 'Cannot kick players after game has started');
        return;
      }

      // Cannot kick yourself
      if (targetPlayerId === requesterId) {
        socket.emit('error', 'Cannot kick yourself');
        return;
      }

      if (!(targetPlayerId in room.players)) {
        socket.emit('error', 'Player not in room');
        return;
      }

      // Remove player from room
      delete room.players[targetPlayerId];

      // Notify the kicked player
      const kickedSocketId = this.playerToSocket.get(targetPlayerId);
      if (kickedSocketId) {
        this.io.to(kickedSocketId).emit('game:kicked', roomId);
        this.playerToSocket.delete(targetPlayerId);
      }

      this.broadcastRoomState(roomId, room);
      console.log(`✓ Player ${targetPlayerId} kicked from room ${roomId} by host ${requesterId}`);
    } catch (error) {
      console.error('Error kicking player:', error);
      socket.emit('error', 'Failed to kick player');
    }
  }

  private handleDisconnect(socket: Socket): void {
    // Clean up spectator registration
    const spectatingRoomId = socket.data.spectatingRoomId as string | undefined;
    if (spectatingRoomId) {
      const spectatorSet = this.spectators.get(spectatingRoomId);
      if (spectatorSet) spectatorSet.delete(socket.id);
    }
    // 雙人瓦：邀請裡的這一位斷線了（跟另一位說）。
    this.onDuoSocketGone(socket);

    const roomId   = socket.data.roomId;
    const playerId = socket.data.playerId;
    if (playerId) this.playerToSocket.delete(playerId);

    if (roomId && playerId) {
      const room = this.roomManager.getRoom(roomId);
      if (room && room.players[playerId]) {
        room.players[playerId].status = 'disconnected';
        // 練習房：閒置計時從真人斷線這一刻起算。
        if (this.practice.has(roomId)) this.practice.touch(roomId);
        this.io.to(roomId).emit('game:player-left', playerId);

        // Push updated room state so all clients reflect the disconnect immediately
        this.broadcastRoomState(roomId, room);
        this.onDuoHumanAway(roomId, playerId);

        // If all players are disconnected and game hasn't started, clean up lobby immediately
        if (room.state === 'lobby') {
          const allGone = Object.values(room.players).every(p => p.status === 'disconnected');
          if (allGone) {
            this.roomManager.deleteRoom(roomId);
            this.gameEngines.delete(roomId);
            this.roomStartTimes.delete(roomId);
            console.log(`✓ Empty lobby cleaned up: ${roomId}`);
          }
        }

        // Auto-act for disconnected player to prevent game from stalling
        // Use a short delay (3s) to allow quick reconnects to cancel this.
        // Not in practice rooms (2026-10-13): only the owner is human, nobody
        // waits on them, and a locked phone screen must not auto-reject a
        // vote or auto-assassinate. Abandoned practice rooms are swept.
        const engine = this.gameEngines.get(roomId);
        if (engine && room.state !== 'lobby' && room.state !== 'ended' && !this.isPracticeRoom(roomId)) {
          setTimeout(() => {
            const r = this.roomManager.getRoom(roomId);
            if (!r || r.state === 'ended' || r.players[playerId]?.status === 'active') return;
            try {
              if (r.state === 'voting' && r.questTeam.length > 0 && !(playerId in r.votes)) {
                // Auto-reject on behalf of disconnected voter
                engine.submitVote(playerId, false);
                const updated = this.roomManager.getRoom(roomId)!;
                if (updated.state === 'ended') {
                  this.broadcastRoomState(roomId, updated);
                  this.onGameEnded(roomId, updated);
                } else {
                  this.broadcastRoomState(roomId, updated);
                  this.scheduleBotActions(roomId);
                }
                console.log(`[auto] Submitted reject vote for disconnected player ${playerId}`);
              } else if (r.state === 'quest' && r.questTeam.includes(playerId)) {
                // Auto-success on behalf of disconnected quest team member
                engine.submitQuestVote(playerId, 'success');
                const updated = this.roomManager.getRoom(roomId)!;
                if (updated.state === 'ended') {
                  this.broadcastRoomState(roomId, updated, true);
                  this.onGameEnded(roomId, updated);
                } else {
                  this.broadcastRoomState(roomId, updated);
                  this.scheduleBotActions(roomId);
                }
                console.log(`[auto] Submitted quest vote for disconnected player ${playerId}`);
              } else if (r.state === 'voting' && r.questTeam.length === 0 && engine.getCurrentLeaderId() === playerId) {
                // Disconnected leader — rotate to next player
                const playerIds = Object.keys(r.players);
                const config = AVALON_CONFIG[playerIds.length];
                if (config) {
                  // The engine's sizes (swapR1R2 / the 9-player variant change them).
                  const teamSize = engine.getEffectiveQuestSizes()[r.currentRound - 1] ?? config.questTeams[r.currentRound - 1];
                  const candidates = playerIds.filter(id => id !== playerId);
                  const team = candidates.slice(0, teamSize);
                  if (team.length === teamSize) {
                    engine.selectQuestTeam(team);
                    const updated = this.roomManager.getRoom(roomId)!;
                    this.broadcastRoomState(roomId, updated);
                    this.scheduleBotActions(roomId);
                    console.log(`[auto] Selected quest team for disconnected leader ${playerId}`);
                  }
                }
              } else if (r.state === 'discussion') {
                this.autoStabForDisconnected(roomId, r, engine, playerId);
              }
            } catch (err) {
              // Silently swallow — player may have reconnected or state may have changed
            }
          }, 3000);
        }
      }
    }

    console.log(`✓ Player disconnected: ${socket.id}`);
  }

  // ─── 網站「與機器人練習」(2026-10-13) ─────────────────────────────────
  //
  // A practice room = the player + 9 bots, created and started in one step
  // (`practice:create`). It is unlisted, cannot be joined or watched, never
  // recorded (see onGameEnded / handleStartGame guards), has no phase timers,
  // and is removed by `sweepPracticeRooms` after it ends or goes idle. Every
  // bot decision is traced with a reason (`preparePracticeTrace`); the trace
  // stays server-side until the game ends (`practice:trace`).

  /** Scale a red-discussion wait (`redTalkWaitScale`, 1 in production). */
  private redTalkWait(ms: number): number {
    return Math.max(0, Math.round(ms * this.redTalkWaitScale));
  }

  /** Scale a bot "thinking" delay (tests run with a small `botDelayScale`). */
  private botDelay(ms: number): number {
    return Math.max(0, Math.round(ms * this.botDelayScale));
  }

  private isPracticeRoom(roomId: string | undefined | null): boolean {
    return this.practice.has(roomId);
  }

  private handlePracticeCreate(
    socket: Socket,
    user: User,
    rawOptions: unknown,
    ack?: (res: unknown) => void,
  ): void {
    const fail = (error: string): void => {
      if (ack) ack({ ok: false, error });
      else socket.emit('error', error);
    };
    try {
      const uid = user.uid;
      const socketOk = practiceCreateLimiter.isAllowed(`${socket.id}:practice-create`);
      const userOk = practiceCreateLimiter.isAllowed(`user:${uid}:practice-create`);
      if (!socketOk || !userOk) {
        fail('建立太頻繁，請稍等幾秒再試');
        return;
      }
      const options = parsePracticeOptions(rawOptions);

      // Refuse while the player sits in any other (non-practice) room, from
      // any tab: one socket per player, so a practice room would otherwise
      // take over that room's updates. A lobby the player already left
      // (disconnected) does not count.
      const busyIn = this.roomManager.getAllRooms().find((r) => {
        if (this.isPracticeRoom(r.id) || r.state === 'ended') return false;
        const me = r.players[uid];
        if (!me) return false;
        return r.state !== 'lobby' || me.status !== 'disconnected';
      });
      if (busyIn) {
        fail('你目前在其他房間中，請先離開再開始練習');
        return;
      }
      if (this.duoGameOf(uid)) {
        fail('你在雙人瓦對局中，請先打完或離開');
        return;
      }
      // One practice room per player: a new one replaces the old.
      for (const old of this.practice.findByOwner(uid)) this.disposePracticeRoom(old.roomId, 'replaced');
      // Server-wide cap: make room by dropping the review of the game that
      // ended first; refuse when every practice room is still being played.
      if (this.practice.isFull()) {
        const oldest = this.practice.oldestEnded();
        if (oldest) this.disposePracticeRoom(oldest);
      }
      if (this.practice.isFull()) {
        fail('目前練習的人太多，請稍後再試');
        return;
      }

      let roomId = `${PRACTICE_ROOM_PREFIX}${uuidv4().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
      while (this.roomManager.getRoom(roomId)) {
        roomId = `${PRACTICE_ROOM_PREFIX}${uuidv4().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
      }
      // Unlimited thinking time (no AFK timers) + casual: never ranked.
      const room = this.roomManager.createRoom(roomId, user.displayName || '玩家', uid, { multiplier: null }, true);
      room.name = '練習房（不計戰績）';
      room.isPrivate = true;
      room.roleOptions = { ...room.roleOptions, ladyOfTheLake: true };
      room.players[uid].avatar = user.photoURL;
      // 對手／隊友用哪一位 AI騎士（預設百科；練習房的機器人一律用騎士的座位名，複盤看得出誰坐哪裡）。
      // 一隻一隻召喚（lineup）：第 k 個機器人照座位順序坐第 k 個機器人座位（引擎的 botOrder），同一位的序號照座位順序 _01、_02。
      const botIds = (options.lineup
        ? knightsForLineup(options.lineup, PRACTICE_PLAYER_COUNT - 1, options.fill)
        : knightsForSeats(options.knight, PRACTICE_PLAYER_COUNT - 1)
      ).map((id) => this.addBotToRoom(room, id));

      this.practice.create(roomId, uid, options, botIds);
      const engine = this.createGameEngine(roomId, room);
      engine.configurePractice({
        playerId: uid,
        seatIndex: options.seat !== null ? options.seat - 1 : undefined,
        role: options.role ?? undefined,
        quietEventLog: true,
        ...(options.lineup ? { botOrder: botIds } : {}),
      });
      this.gameEngines.set(roomId, engine);

      socket.join(roomId);
      socket.data.roomId = roomId;
      socket.data.playerId = uid;
      this.playerToSocket.set(uid, socket.id);

      if (ack) ack({ ok: true, roomId });
      this.handleStartGame(socket, roomId);
      console.log(
        `✓ Practice room ${roomId} started (seat=${options.seat ?? 'random'}, role=${options.role ?? 'random'}, ${options.lineup
          ? `lineup=${options.lineup.filter(Boolean).length}/9 picked, fill=${options.fill}`
          : `knight=${options.knight}`})`,
      );
    } catch (error) {
      console.error('[practice] create failed:', error instanceof Error ? error.message : 'unknown');
      fail('無法建立練習房，請稍後再試');
    }
  }

  private async handlePracticeGetTrace(socket: Socket, rawRoomId: unknown, ack?: (res: unknown) => void): Promise<void> {
    if (!ack) return;
    const roomId = typeof rawRoomId === 'string' ? rawRoomId : '';
    const session = this.practice.get(roomId);
    const uid = (socket.data.user as User | undefined)?.uid;
    if (!session || !uid || !practiceHumans(session).includes(uid)) {
      ack({ ok: false, error: '找不到這個練習房（可能已逾時清除）' });
      return;
    }
    const room = this.roomManager.getRoom(roomId);
    if (!room) {
      ack({ ok: false, error: '這個練習房已清除' });
      return;
    }
    if (session.endedAt === null || room.state !== 'ended') {
      ack({ ok: false, error: '對局結束後才會公開機器人的決策' });
      return;
    }
    // 理由還在排隊的先分段補完（不卡住別的房間）；等的時候房間可能被清掉（botKnights、練習紀錄都清掉）：
    // 座位先讀好，之後用 await 之前拿到的紀錄和座位（局後回顧照樣完整，回報走「我的練習局」那條）。
    const seats = this.practiceSeats(room);
    await this.practiceExplains.flush(roomId);
    ack({ ok: true, payload: this.buildPracticePayload(roomId, room, uid, { session, seats }) });
  }

  private async handlePracticeFlag(
    socket: Socket,
    rawPayload: unknown,
    ack?: (res: PracticeFlagResult) => void,
  ): Promise<void> {
    const reply = (res: PracticeFlagResult): void => { if (ack) ack(res); };
    const obj = rawPayload && typeof rawPayload === 'object' ? rawPayload as Record<string, unknown> : {};
    const roomId = typeof obj.roomId === 'string' ? obj.roomId : '';
    const uid = (socket.data.user as User | undefined)?.uid;
    const sink = this.practiceSink;
    if (!sink) {
      reply({ ok: false, error: practiceReportUnavailableReason(this.practiceSinkStatus) ?? '目前無法儲存回報' });
      return;
    }
    // 房間已經清掉（「我的練習局」裡打開的舊局）→ 從存下來的紀錄回報（局後的整局存檔還沒寫好就先等它）。
    if (!this.practice.has(roomId)) {
      await this.awaitPracticeEndSave(roomId);
      await this.handleStoredPracticeFlag(uid, this.historyOwnerUid(socket), obj, sink, reply);
      return;
    }
    await this.practiceExplains.flush(roomId);
    // 等理由的時候房間被清掉了 → 同上，從存下來的紀錄回報（不然這一則回報會丟掉）。
    if (!this.practice.has(roomId)) {
      await this.awaitPracticeEndSave(roomId);
      await this.handleStoredPracticeFlag(uid, this.historyOwnerUid(socket), obj, sink, reply);
      return;
    }
    const check = this.practice.checkFlag(roomId, obj.entryId, uid);
    if (!check.ok) {
      reply({ ok: false, error: check.error });
      return;
    }
    const entry = check.entry;
    const note = sanitizeFlagNote(obj.note);
    this.practice.commitFlag(roomId, entry.id, uid);
    // 不是百科的 AI騎士 做的決定：理由前面標出是哪一位（回報的人看的是那位騎士的打法，不是百科AI 本身）。
    const flagRoom = this.roomManager.getRoom(roomId);
    const flagSession = this.practice.get(roomId);
    const flagBotId = flagRoom ? Object.keys(flagRoom.players)[entry.botSeat - 1] : undefined;
    const flagKnight = flagBotId ? getKnight(this.botKnights.get(flagBotId)) : undefined;
    const row = practiceFlagRow(roomId, entry, flagKnight && flagKnight.id !== DEFAULT_KNIGHT_ID ? flagKnight.baseName : '', note);
    try {
      await sink.appendFlag(row);
    } catch (error) {
      this.practice.releaseFlag(roomId, entry.id, uid);
      // Step + HTTP status only — never the note or a response body.
      const what = error instanceof Error && error.name === 'PracticeReportError' ? error.message : 'unexpected error';
      console.warn(`[practice] flag not saved for room ${roomId}: ${what}`);
      reply({ ok: false, error: '儲存失敗，請稍後再試' });
      return;
    }
    reply({ ok: true, flagsLeft: this.practice.flagsLeft(roomId, uid) });
    // 寫試算表的時候房間可能被清掉：用 await 之前拿到的紀錄寫回「我的練習局」。
    this.schedulePracticeHistorySync(roomId, flagSession);
    // Saved → also a short post in the admin channel 大劍管理員 (2026-10-14). Detached (the ack
    // never waits for Discord) and never rejects; only after the sheet write, so a failed write
    // that the player retries never posts twice.
    void this.practiceDiscord?.forward(row);
  }

  /** 「這步怪怪的」送在已經清掉的局上（「我的練習局」）：同一套上限，寫同一個分頁，再把「回報過」寫回紀錄。 */
  private async handleStoredPracticeFlag(
    uid: string | undefined,
    ownerUid: string | undefined,
    obj: Record<string, unknown>,
    sink: PracticeFlagSink,
    reply: (res: PracticeFlagResult) => void,
  ): Promise<void> {
    const gameId = typeof obj.roomId === 'string' ? obj.roomId : '';
    const found = await this.loadStoredPracticeGame(gameId, ownerUid, obj.key);
    if (!found.ok) {
      reply({ ok: false, error: found.error });
      return;
    }
    const rec = found.stored.record;
    const id = typeof obj.entryId === 'number' ? obj.entryId : Number(obj.entryId);
    const entry = Number.isInteger(id) ? rec.entries.find((e) => e.id === id) : undefined;
    if (!uid) { reply({ ok: false, error: '只有這局的玩家可以回報' }); return; }
    if (!entry) { reply({ ok: false, error: '找不到這一步' }); return; }
    if (rec.flaggedEntryIds.includes(entry.id)) { reply({ ok: false, error: '這一步已經回報過了' }); return; }
    if (rec.flaggedEntryIds.length >= PRACTICE_LIMITS.maxFlagsPerRoom) {
      reply({ ok: false, error: `每局最多回報 ${PRACTICE_LIMITS.maxFlagsPerRoom} 步` });
      return;
    }
    const now = Date.now();
    if (now - (this.storedFlagLastAt.get(gameId) ?? 0) < PRACTICE_LIMITS.minFlagIntervalMs) {
      reply({ ok: false, error: '回報太快了，請稍等一下再送' });
      return;
    }
    const quota = this.practice.quotaError(uid);
    if (quota) { reply({ ok: false, error: quota }); return; }
    this.storedFlagLastAt.set(gameId, now);
    this.practice.stampStoredFlag(uid, gameId, entry.id);
    const seat = rec.seats.find((x) => x.seat === entry.botSeat);
    const knightName = seat?.knightId && seat.knightId !== DEFAULT_KNIGHT_ID ? seat.knightName ?? '' : '';
    const row = practiceFlagRow(gameId, entry, knightName, sanitizeFlagNote(obj.note));
    try {
      await sink.appendFlag(row);
    } catch (error) {
      this.practice.releaseFlag(gameId, entry.id);
      this.storedFlagLastAt.delete(gameId);
      const what = error instanceof Error && error.name === 'PracticeReportError' ? error.message : 'unexpected error';
      console.warn(`[practice] stored-game flag not saved for ${gameId}: ${what}`);
      reply({ ok: false, error: '儲存失敗，請稍後再試' });
      return;
    }
    let flagged = rec.flaggedEntryIds.length + 1;
    try {
      await this.practiceHistory?.update(gameId, (r) => {
        if (!r.flaggedEntryIds.includes(entry.id)) r.flaggedEntryIds.push(entry.id);
        flagged = r.flaggedEntryIds.length;
      });
    } catch (error) {
      console.warn(`[practice-history] flag not written back for ${gameId}: ${error instanceof Error ? error.name : 'unknown'}`);
    }
    reply({ ok: true, flagsLeft: Math.max(0, PRACTICE_LIMITS.maxFlagsPerRoom - flagged) });
    void this.practiceDiscord?.forward(row);
  }

  /**
   * 「我的練習局」用帳號認人：正式帳號，或伺服器簽發的訪客身分。舊格式的訪客 JSON（uid 是自己填的）不算——
   * 那樣的連線只能用讀取碼（連結）打開。
   */
  private historyOwnerUid(socket: Socket): string | undefined {
    const user = socket.data.user as User | undefined;
    if (!user?.uid) return undefined;
    if (user.provider === 'guest' && socket.data.guestSigned !== true) return undefined;
    return user.uid;
  }

  /**
   * 「我的練習局」裡的一局：讀出來並確認是這局的玩家（同一個帳號，或帶著對的讀取碼）。
   * 找不到、沒權限都回同一句話（不透露那一局存不存在）。
   */
  private async loadStoredPracticeGame(
    gameId: string,
    uid: string | undefined,
    key: unknown,
  ): Promise<{ ok: true; stored: StoredPracticeGame } | { ok: false; error: string }> {
    const store = this.practiceHistory;
    const missing = '找不到這一局（可能已超過保留期限，或連結不完整）';
    if (!store) return { ok: false, error: '找不到這個練習房（可能已逾時清除）' };
    if (!isPracticeRoomId(gameId) || gameId.length > 40) return { ok: false, error: missing };
    let stored: StoredPracticeGame | null;
    try {
      stored = await store.get(gameId);
    } catch (error) {
      console.warn(`[practice-history] read failed: ${error instanceof Error ? error.name : 'unknown'}`);
      return { ok: false, error: '讀取失敗，請稍後再試' };
    }
    if (!stored || !store.canAccess(stored, uid, key)) return { ok: false, error: missing };
    return { ok: true, stored };
  }

  private onPracticeGameEnded(roomId: string, room: Room): void {
    const session = this.practice.get(roomId);
    if (!session) return;
    // The engine mutates the room in place and never bumps updatedAt, so the
    // general RoomManager cleanup (ended + 30 min since updatedAt) would
    // otherwise delete the room ~30 min after it was CREATED, cutting the
    // review window short. Count the window from the end of the game.
    room.updatedAt = Date.now();
    // 練習局「被針對」（2026-11-26）：記下結果和自動標記，等玩家回答、略過，或房間清掉時寫。
    // 雙人瓦不問（那一題問的是「有沒有針對百科AI 的習慣」；雙人瓦的機器人是兩位玩家各自帶的騎士）。
    if (!session.duo) {
      try {
        const ids = Object.keys(room.players);
        const human = room.players[session.ownerId];
        // 自動代刺（真人刺客超過 5 分鐘未選擇）不算玩家刺中
        const assassinAuto = session.entries.some((e) => e.kind === 'assassinate' && e.source === 'auto');
        const flags = detectPracticeExploits({ ...room, assassinAuto }, session.ownerId);
        session.exploit = {
          base: {
            traceId: roomId,
            humanSeat: ids.indexOf(session.ownerId) + 1,
            humanRole: human?.role ?? null,
            humanTeam: human?.team === 'good' || human?.team === 'evil' ? human.team : null,
            winner: room.evilWins === true ? 'evil' : room.evilWins === false ? 'good' : null,
            endReason: room.endReason,
          },
          flags,
          shown: false,
          endCardDone: false,
          flagsRecorded: false,
          pending: null,
          wholeGameCount: 0,
        };
        getPracticeExploitAskCounter().noteFlags(flags);
      } catch (err) {
        console.warn('[practice] exploit check failed:', err instanceof Error ? err.message : 'unknown');
      }
    }
    // 「我的練習局」（站長 2026-11-30）：每一局打完都存（不管有沒有回饋）；連結用的讀取碼只給這局的玩家。
    // 讀取碼現在就發（不等理由補完）：補的時候房間被清掉，清房間時的寫回（syncPracticeHistory）要認得這一局。
    if (this.practiceHistory) {
      session.historyToken ??= newPracticeHistoryToken();
      if (session.duo) session.duo.guestHistoryToken ??= newPracticeHistoryToken();
    }
    // 理由補完要等好幾秒，這段時間房間可能被清掉（再來一局、離開）：之後要讀、清房間會清掉的，現在先拍下。
    const capture = this.capturePracticeEnd(roomId, room, session);
    // 語料、存檔、局後回顧都要完整的理由：還在排隊的分段補完（不一口氣算、卡住別的房間），補完再做。
    // 伺服器要關了（finishPracticeEndSavesNow）→ 不等理由，當場做；還空著的理由寫明「來不及算」。
    let late = false;
    let forceNow: () => void = () => undefined;
    const forced = new Promise<void>((resolve) => {
      forceNow = (): void => {
        if (late) return;
        late = true;
        resolve();
        // 不等了：那個補理由的迴圈也停掉（不再搶關機存檔的 CPU）；這一局已經打完、沒有開新局的話，剩下的也丟掉。
        this.practiceExplains.cancelFlush(roomId);
        const now = this.roomManager.getRoom(roomId);
        if (!now || now.state === 'ended') this.practiceExplains.drop(roomId);
      };
    });
    const done = Promise.race([this.practiceExplains.flush(roomId), forced])
      .then(() => this.finishPracticeGameEnded(roomId, room, late || this.practiceEndNow ? withLostReasons(session) : session, capture))
      .catch((err: unknown) => {
        console.warn('[practice] game-end follow-up failed:', err instanceof Error ? err.message : 'unknown');
      })
      .finally(() => {
        if (this.practiceEndSaves.get(roomId) === done) this.practiceEndSaves.delete(roomId);
        if (this.practiceEndForce.get(roomId) === forceNow) this.practiceEndForce.delete(roomId);
      });
    this.practiceEndSaves.set(roomId, done);
    this.practiceEndForce.set(roomId, forceNow);
    if (this.practiceEndNow) forceNow();
  }

  /** 練習局打完那一刻：之後的語料、存檔、局後回顧要讀、房間清掉就讀不到的，先讀好。 */
  private capturePracticeEnd(roomId: string, room: Room, session: PracticeSession): PracticeEndCapture {
    const botKnights = new Map<string, string>();
    for (const [pid, p] of Object.entries(room.players)) {
      const knightId = p.isBot ? this.botKnights.get(pid) : undefined;
      if (knightId !== undefined) botKnights.set(pid, knightId);
    }
    const sockets = new Map<string, string>();
    for (const uid of practiceHumans(session)) {
      const socketId = this.playerToSocket.get(uid);
      if (socketId) sockets.set(uid, socketId);
    }
    return {
      seats: this.practiceSeats(room),
      ownerDuo: session.duo ? this.duoSummaryFor(session, room, session.ownerId) : undefined,
      guestDuo: session.duo ? this.duoSummaryFor(session, room, session.duo.guestId) : undefined,
      botKnights,
      chatSignals: this.takeChatSignals(roomId),
      sockets,
    };
  }

  /**
   * 練習局結束、理由都補完之後：語料、「我的練習局」、局後回顧、雙人瓦對戰紀錄。
   * 房間可能已經清掉：全部用局結束時拍下的（`capture`）。回「我的練習局」存好（或不用存）。
   */
  private finishPracticeGameEnded(roomId: string, room: Room, session: PracticeSession, capture: PracticeEndCapture): Promise<void> {
    // 統一學習資源語料層：練習台完局紀錄非阻塞留存（去個資，不寫公開戰績/ELO）
    try {
      const write = recordLearningCorpus(attachChatSignals(buildCorpusFromPracticeGame(room, session, capture.botKnights), capture.chatSignals));
      this.practiceCorpusWrites.add(write);
      this.practiceCorpusDirty = true;
      this.practiceCorpusSeq += 1;
      void write.finally(() => { this.practiceCorpusWrites.delete(write); });
    } catch (err) {
      console.warn('[ai-corpus] practice_table hook failed:', err instanceof Error ? err.message : 'unknown');
    }
    const saved = this.practiceHistory ? this.savePracticeHistory(session, room, undefined, undefined, capture) : Promise.resolve();
    // 雙人瓦：兩位都收到（各自的座位、各自的回報、各自的讀取碼）；對戰紀錄加這一局。
    // 房間清掉了 → 送到他現在的連線（局後回顧照局號存，不會蓋掉新的一局）；找不到就用局結束時那條（還連著才送）。
    for (const uid of practiceHumans(session)) {
      if (session.duo?.replaced.includes(uid)) continue;
      const then = capture.sockets.get(uid);
      const socketId = this.playerToSocket.get(uid) ?? (then && this.io.sockets.sockets.has(then) ? then : undefined);
      if (socketId) this.io.to(socketId).emit('practice:trace', this.buildPracticePayload(roomId, room, uid, { session, seats: capture.seats }));
    }
    if (session.duo) void this.recordDuoGame(session, room);
    console.log(`✓ Practice game ended in room ${roomId} (${session.entries.length} bot decisions traced)`);
    return saved;
  }

  /** 這一房局後的「我的練習局」存檔還沒做完 → 等它（寫回、從存檔回報之前；從不丟錯）。 */
  private awaitPracticeEndSave(roomId: string): Promise<void> {
    return this.practiceEndSaves.get(roomId) ?? Promise.resolve();
  }

  /** 「我的練習局」（沒開、存不了 → null）。「用我的練習局訓練我的 AI騎士」讀這份（`services/practiceKnightTraining.ts`）。 */
  getPracticeHistoryStore(): PracticeHistoryStore | null {
    return this.practiceHistory;
  }

  /** 每個座位（含 AI騎士）——局後回顧、存進「我的練習局」都用這份。 */
  private practiceSeats(room: Room): PracticeTracePayload['seats'] {
    return Object.entries(room.players).map(([pid, p], i) => {
      const seat: PracticeTracePayload['seats'][number] = {
        seat: i + 1,
        playerId: pid,
        name: p.name,
        role: p.role ?? null,
        team: p.team ?? null,
        isBot: p.isBot === true,
      };
      const knight = p.isBot ? getKnight(this.botKnights.get(pid)) : undefined;
      if (knight) { seat.knightId = knight.id; seat.knightName = knight.baseName; }
      return seat;
    });
  }

  /**
   * 整局存進「我的練習局」（局剛結束時）。從不丟錯。
   * `unfinished`：房間在打完前清掉（站長 2026-12-08 裁定：沒打完的練習局也存）→ 存到那一刻為止、標「未完成」。
   * 座位、雙人瓦摘要在第一個 await 之前讀好（呼叫端接著就清房間）；`explainsReady`：理由還在算，先拍下房間和紀錄，算完再建紀錄。
   * `pre`：呼叫端更早就讀好的座位、雙人瓦摘要（局後：局結束那一刻拍的，之後房間可能已經清掉）。
   */
  private async savePracticeHistory(
    session: PracticeSession,
    room: Room,
    unfinished?: { reason: PracticeUnfinishedReason },
    explainsReady?: Promise<void>,
    pre?: PracticeHistoryPre,
  ): Promise<void> {
    const store = this.practiceHistory;
    if (!store || !session.historyToken) return;
    try {
      const at = Date.now();
      const seats = pre?.seats ?? this.practiceSeats(room);
      const duo = session.duo;
      const ownerDuo = duo ? (pre ? pre.ownerDuo : this.duoSummaryFor(session, room, session.ownerId)) : undefined;
      const guestDuo = duo?.guestHistoryToken ? (pre ? pre.guestDuo : this.duoSummaryFor(session, room, duo.guestId)) : undefined;
      let roomAt = room;
      let sessionAt = session;
      if (explainsReady) {
        // 還有理由在算、房間接著就清掉：先拍下現在的房間和紀錄（決策那幾筆是同一批物件，理由算完就補在上面），算完再建紀錄。
        roomAt = JSON.parse(JSON.stringify(room)) as Room;
        sessionAt = {
          ...session,
          entries: [...session.entries],
          flaggedEntryIds: new Set(session.flaggedEntryIds),
          duo: duo ? { ...duo, guestFlagged: [...duo.guestFlagged] } : duo,
        };
        await explainsReady;
      }
      // 關機中（理由停掉、不等了）：還空著的寫明「來不及算」，不存成空白（佇列已經停掉、沒有等到理由的也一樣）。
      if (this.practiceEndNow) sessionAt = withLostReasons(sessionAt);
      const record = buildPracticeGameRecord({ room: roomAt, session: sessionAt, seats, ...(unfinished ? { unfinished: { ...unfinished, at } } : {}) });
      if (duo) record.duo = ownerDuo;
      // 雙人瓦：對方也有一份（局號 = 房間 id + -B；座位、回報是他自己的）。
      let guestRecord: PracticeGameRecord | null = null;
      const guestDuoState = sessionAt.duo;
      if (guestDuoState?.guestHistoryToken) {
        guestRecord = buildPracticeGameRecord({
          room: roomAt,
          session: {
            ...sessionAt,
            roomId: `${session.roomId}${DUO_GUEST_GAME_SUFFIX}`,
            ownerId: guestDuoState.guestId,
            flaggedEntryIds: new Set(guestDuoState.guestFlagged),
            exploit: null,
          },
          seats,
          ...(unfinished ? { unfinished: { ...unfinished, at } } : {}),
        });
        guestRecord.duo = guestDuo;
      }
      const ok = await store.save({
        record,
        ownerKey: store.ownerKeyOf(session.ownerId),
        tokenHash: hashPracticeHistoryToken(session.historyToken),
      });
      if (!ok) console.warn(`[practice-history] game ${session.roomId} too large to save`);
      if (guestRecord && duo?.guestHistoryToken) {
        await store.save({ record: guestRecord, ownerKey: store.ownerKeyOf(duo.guestId), tokenHash: hashPracticeHistoryToken(duo.guestHistoryToken) });
      }
    } catch (error) {
      console.warn(`[practice-history] game ${session.roomId} not saved: ${error instanceof Error ? error.name : 'unknown'}`);
    }
  }

  /**
   * 練習房在打完前被清掉（閒置過期、玩家離開、被新的一局換掉、雙人瓦結束這一局）→ 清之前先存一筆「未完成」。
   * 不存：已經打完的、還在大廳的、一步都還沒走的；伺服器重啟（沒經過這裡，房間由 live snapshot 接回來）。
   */
  private saveUnfinishedPracticeGame(roomId: string, reason: PracticeUnfinishedReason): void {
    if (!this.practiceHistory) return;
    const session = this.practice.get(roomId);
    const room = this.roomManager.getRoom(roomId);
    if (!session || !room || session.endedAt !== null) return;
    if (room.state === 'lobby' || room.state === 'ended') return;
    // 「一步都還沒走」看的是派票紀錄（至少一次派隊投票結算過，真人也投過票），不看機器人決策：
    // 機器人開局幾秒內就會派隊、投票（entries 就不是空的），只看 entries 的話「開局看一眼就離開／開新局」也會存一筆、佔掉 50 局上限。
    if ((room.voteHistory ?? []).length === 0) return;
    session.historyToken ??= newPracticeHistoryToken();
    if (session.duo) session.duo.guestHistoryToken ??= newPracticeHistoryToken();
    // 還在排隊的理由從這一房拿出來，房間清掉之後照樣分段算完，再存（不在這裡一口氣算）。
    const jobs = this.practiceExplains.take(roomId);
    // （有人正在等這一房的理由時 take 拿不到，等同一個 flush。）
    const ready = jobs.length > 0
      ? this.practiceExplains.runDetached(jobs)
      : this.practiceExplains.isFlushing(roomId) ? this.practiceExplains.flush(roomId) : undefined;
    // 理由算完才存（可能拖好幾秒）：記下來，關機時等它寫完（finishPracticeEndSavesNow），不然程序先結束這一局就沒存到。
    const save = this.savePracticeHistory(session, room, { reason }, ready);
    this.practiceUnfinishedSaves.add(save);
    void save.finally(() => { this.practiceUnfinishedSaves.delete(save); });
  }

  /** 局後回報／回饋改了狀態：1.5 秒後寫回「我的練習局」（同一局合併成一次）。 */
  private schedulePracticeHistorySync(roomId: string, known?: PracticeSession): void {
    if (!this.practiceHistory) return;
    const old = this.practiceHistorySyncTimers.get(roomId);
    if (old) clearTimeout(old);
    const timer = setTimeout(() => {
      this.practiceHistorySyncTimers.delete(roomId);
      // 呼叫端在 await 之前拿到的紀錄（await 的時候房間可能已經清掉、清房間時的寫回已經做過）。
      const session = this.practice.get(roomId) ?? known;
      if (session) void this.syncPracticeHistory(session);
    }, 1500);
    timer.unref?.();
    this.practiceHistorySyncTimers.set(roomId, timer);
  }

  /** 把這局現在的回報／回饋狀態寫回「我的練習局」。從不丟錯。 */
  private async syncPracticeHistory(session: PracticeSession): Promise<void> {
    const pending = this.practiceHistorySyncTimers.get(session.roomId);
    if (pending) { clearTimeout(pending); this.practiceHistorySyncTimers.delete(session.roomId); }
    // 局後的整局存檔還沒寫（理由還在補）→ 先等它寫好，不然這裡改的是還不存在的紀錄、或被之後的整局存檔蓋掉。
    await this.awaitPracticeEndSave(session.roomId);
    if (!this.practiceHistory || !session.historyToken || session.endedAt === null) return;
    const flagged = [...session.flaggedEntryIds];
    const exploit = session.exploit ? { ...session.exploit, flags: [...session.exploit.flags], pending: null } : null;
    const decisionsWritten = session.exploitDecisionsWritten;
    try {
      await this.practiceHistory.update(session.roomId, (r: PracticeGameRecord) => {
        r.flaggedEntryIds = [...new Set([...r.flaggedEntryIds, ...flagged])];
        r.exploit = exploit;
        r.decisionsWritten = r.decisionsWritten || decisionsWritten;
      });
      if (session.duo?.guestHistoryToken) {
        const guestFlagged = [...session.duo.guestFlagged];
        await this.practiceHistory.update(`${session.roomId}${DUO_GUEST_GAME_SUFFIX}`, (r: PracticeGameRecord) => {
          r.flaggedEntryIds = [...new Set([...r.flaggedEntryIds, ...guestFlagged])];
        });
      }
    } catch (error) {
      console.warn(`[practice-history] game ${session.roomId} not updated: ${error instanceof Error ? error.name : 'unknown'}`);
    }
  }

  /** 局後回顧帶的「我的練習局」資訊（存不了時說為什麼）。 */
  private practiceHistoryInfo(gameId: string, key: string | undefined, stored = false): PracticeHistoryInfo {
    const base = { gameId, days: PRACTICE_HISTORY_DAYS, maxGames: PRACTICE_HISTORY_MAX_PER_PLAYER };
    if (!this.practiceHistory) {
      return { ...base, enabled: false, unavailableReason: practiceHistoryUnavailableReason(this.practiceHistoryStatus) };
    }
    return { ...base, enabled: true, ...(key ? { key } : {}), ...(stored ? { stored: true } : {}) };
  }

  /**
   * 呼叫端先 `await this.practiceExplains.flush(roomId)`（理由都補完）。
   * `known`：呼叫端在 await 之前拿到的紀錄、座位（局後：房間可能已經清掉，練習紀錄和 botKnights 都讀不到了）。
   */
  private buildPracticePayload(
    roomId: string,
    room: Room,
    viewer?: string,
    known?: { session: PracticeSession; seats: PracticeTracePayload['seats'] },
  ): PracticeTracePayload {
    const session = known?.session ?? this.practice.get(roomId);
    const seats = known?.seats ?? this.practiceSeats(room);
    // 雙人瓦：看的人是誰（房主或對方），座位、回報、讀取碼都是他自己的。
    const me = session && viewer && practiceHumans(session).includes(viewer) ? viewer : session?.ownerId;
    const isGuest = !!session?.duo && me === session.duo.guestId;
    const humanSeat = session && me ? Object.keys(room.players).indexOf(me) + 1 : 0;
    const flagged = session ? flaggedFor(session, me) : [];
    const historyId = isGuest ? `${roomId}${DUO_GUEST_GAME_SUFFIX}` : roomId;
    const historyKey = isGuest ? session?.duo?.guestHistoryToken : session?.historyToken;
    return {
      roomId,
      ownerId: session?.ownerId ?? room.host,
      winner: room.evilWins === true ? 'evil' : room.evilWins === false ? 'good' : null,
      endReason: room.endReason,
      seats,
      entries: session ? [...session.entries] : [],
      canFlag: this.practiceSink !== null,
      flagUnavailableReason: this.practiceSink ? undefined : practiceReportUnavailableReason(this.practiceSinkStatus),
      flagsLeft: session ? Math.max(0, PRACTICE_LIMITS.maxFlagsPerRoom - flagged.length) : 0,
      flaggedEntryIds: flagged,
      exploitAsk: {
        enabled: this.practiceExploitSink !== null && isPracticeExploitAskEnabled() && !session?.duo,
        done: session?.exploit?.endCardDone === true,
        wholeGameLeft: Math.max(0, PRACTICE_WHOLE_GAME_MAX - (session?.exploit?.wholeGameCount ?? 0)),
      },
      ...(humanSeat > 0 ? { humanSeat } : {}),
      ...(session?.endedAt ? { endedAt: session.endedAt } : {}),
      history: this.practiceHistoryInfo(historyId, historyKey),
      ...(session?.duo && me ? { duo: this.duoSummaryFor(session, room, me) } : {}),
    };
  }

  /** 「我的練習局」讀回來的一局 → 跟局後回顧一樣的資料（加上派票紀錄）。局後那一題不再問（只剩整局回饋和「這步怪怪的」）。 */
  private buildStoredPracticePayload(stored: StoredPracticeGame, key: string | undefined): PracticeTracePayload {
    const rec = stored.record;
    const exploitOn = this.practiceExploitSink !== null && isPracticeExploitAskEnabled() && rec.exploit !== null;
    return {
      roomId: rec.gameId,
      ownerId: seatKey(rec.humanSeat),
      winner: rec.winner,
      ...(rec.endReason ? { endReason: rec.endReason } : {}),
      seats: rec.seats,
      entries: rec.entries,
      canFlag: this.practiceSink !== null,
      flagUnavailableReason: this.practiceSink ? undefined : practiceReportUnavailableReason(this.practiceSinkStatus),
      flagsLeft: Math.max(0, PRACTICE_LIMITS.maxFlagsPerRoom - rec.flaggedEntryIds.length),
      flaggedEntryIds: [...rec.flaggedEntryIds],
      exploitAsk: {
        enabled: exploitOn,
        done: true,
        wholeGameLeft: Math.max(0, PRACTICE_WHOLE_GAME_MAX - (rec.exploit?.wholeGameCount ?? 0)),
      },
      humanSeat: rec.humanSeat,
      endedAt: rec.endedAt,
      ...(isUnfinishedRecord(rec) ? { unfinished: true, ...(rec.unfinishedReason ? { unfinishedReason: rec.unfinishedReason } : {}) } : {}),
      history: this.practiceHistoryInfo(rec.gameId, key, true),
      ...(rec.duo ? { duo: rec.duo } : {}),
      scoresheet: {
        voteHistory: rec.voteHistory,
        questHistory: rec.questHistory,
        ladyOfTheLakeHistory: rec.ladyOfTheLakeHistory,
        ...(rec.assassinTargetSeat ? { assassinTargetSeat: rec.assassinTargetSeat } : {}),
      },
    };
  }

  /** 「我的練習局」列表：自己帳號的局＋瀏覽器記得讀取碼的局（訪客換了身分、分享的連結）。 */
  private async handlePracticeHistoryList(socket: Socket, rawPayload: unknown, ack: (res: unknown) => void): Promise<void> {
    const uid = (socket.data.user as User | undefined)?.uid;
    const base = { days: PRACTICE_HISTORY_DAYS, maxGames: PRACTICE_HISTORY_MAX_PER_PLAYER };
    const store = this.practiceHistory;
    if (!store) {
      ack({ ok: false, unavailable: true, error: practiceHistoryUnavailableReason(this.practiceHistoryStatus), ...base });
      return;
    }
    if (!uid || !practiceHistoryLimiter.isAllowed(`user:${uid}:practice-history`)) {
      ack({ ok: false, error: '讀取太頻繁，請稍等一下再試', ...base });
      return;
    }
    const obj = rawPayload && typeof rawPayload === 'object' ? rawPayload as Record<string, unknown> : {};
    const keys = (Array.isArray(obj.keys) ? obj.keys : [])
      .slice(0, PRACTICE_HISTORY_MAX_PER_PLAYER * 2)
      .map((k) => (k && typeof k === 'object' ? k as Record<string, unknown> : {}))
      .filter((k) => typeof k.gameId === 'string' && isPracticeRoomId(k.gameId) && typeof k.key === 'string' && k.key.length <= 64)
      .map((k) => ({ gameId: k.gameId as string, key: k.key as string }));
    try {
      const owner = this.historyOwnerUid(socket);
      const games = await store.list(owner ? store.ownerKeyOf(owner) : null, keys);
      ack({ ok: true, games, ...base });
    } catch (error) {
      console.warn(`[practice-history] list failed: ${error instanceof Error ? error.name : 'unknown'}`);
      ack({ ok: false, error: '讀取失敗，請稍後再試', ...base });
    }
  }

  /** 「我的練習局」打開一局：房間還在（剛打完）就用記憶體裡的，不然從存下來的紀錄讀。 */
  private async handlePracticeHistoryGet(socket: Socket, rawPayload: unknown, ack: (res: unknown) => void): Promise<void> {
    const uid = (socket.data.user as User | undefined)?.uid;
    const obj = rawPayload && typeof rawPayload === 'object' ? rawPayload as Record<string, unknown> : {};
    const gameId = typeof obj.gameId === 'string' ? obj.gameId : '';
    const key = typeof obj.key === 'string' && obj.key.length <= 64 ? obj.key : undefined;
    if (!uid || !practiceHistoryLimiter.isAllowed(`user:${uid}:practice-history`)) {
      ack({ ok: false, error: '讀取太頻繁，請稍等一下再試' });
      return;
    }
    const found = await this.loadStoredPracticeGame(gameId, this.historyOwnerUid(socket), key);
    if (!found.ok) {
      ack({ ok: false, error: found.error });
      return;
    }
    // 還在記憶體裡（剛打完、房間還沒清）：回報／回饋的狀態以記憶體為準。
    const session = this.practice.get(gameId);
    const payload = this.buildStoredPracticePayload(found.stored, key);
    if (session) {
      payload.flaggedEntryIds = [...new Set([...payload.flaggedEntryIds, ...session.flaggedEntryIds])];
      payload.flagsLeft = Math.max(0, PRACTICE_LIMITS.maxFlagsPerRoom - payload.flaggedEntryIds.length);
      if (payload.exploitAsk) payload.exploitAsk.wholeGameLeft = Math.max(0, PRACTICE_WHOLE_GAME_MAX - (session.exploit?.wholeGameCount ?? 0));
    }
    ack({ ok: true, payload });
  }

  /**
   * 練習局「被針對」回饋（站長 2026-11-26；同日再裁定「…用描述性跟對話性的方式 開放式的」）。`action`：
   *   'shown'      題目顯示出來（只算一次）
   *   'skip'       局後那一題略過／先別再問（被自動標記的局照樣寫一列）
   *   'answer'     { source: 'end-card' | 'whole-game', text, choices }：整局的描述（主要）＋選填標籤。
   *                有寫字或選了標籤 → 回 `followUp`（一個開放的追問），先不寫，等 'follow-up'；否則直接寫。
   *   'follow-up'  { text }（空字串＝略過）：寫那一列，追問的回答放在同一列。
   * 只有練習房的玩家、局結束後。局後那一題一局一次；整局回饋每局最多 5 則。玩家寫的字從不寫 log。
   */
  private async handlePracticeExploitAsk(
    socket: Socket,
    rawPayload: unknown,
    ack?: (res: PracticeExploitAskResult) => void,
  ): Promise<void> {
    let roomId = '';
    let changed = false;
    let liveSession: PracticeSession | undefined;
    const reply = (res: PracticeExploitAskResult): void => {
      if (ack) ack(res);
      // 回答、略過、追問改了狀態 → 寫回「我的練習局」。寫之前要等理由補完，這段時間房間可能被清掉：用一開始拿到的紀錄。
      if (res.ok && changed) this.schedulePracticeHistorySync(roomId, liveSession);
    };
    try {
      const obj = rawPayload && typeof rawPayload === 'object' ? rawPayload as Record<string, unknown> : {};
      roomId = typeof obj.roomId === 'string' ? obj.roomId : '';
      const uid = (socket.data.user as User | undefined)?.uid;
      const session = this.practice.get(roomId);
      liveSession = session;
      // 房間已經清掉（「我的練習局」裡打開的舊局）→ 從存下來的紀錄回饋（局後的整局存檔還沒寫好就先等它）。
      if (!session && this.practiceHistory) {
        await this.awaitPracticeEndSave(roomId);
        await this.handleStoredPracticeExploitAsk(this.historyOwnerUid(socket), obj, reply);
        return;
      }
      if (!session || !uid || session.ownerId !== uid) {
        reply({ ok: false, error: '找不到這個練習房（可能已逾時清除）' });
        return;
      }
      const st = session.exploit;
      if (!st) {
        reply({ ok: false, error: '對局結束後才能回答' });
        return;
      }
      session.lastActivityAt = Date.now();
      const counter = getPracticeExploitAskCounter();
      const action = obj.action;
      changed = action === 'skip' || action === 'follow-up' || action === 'answer';
      if (action === 'shown') {
        if (!st.shown) { st.shown = true; counter.noteShown(); }
        reply({ ok: true });
        return;
      }
      if (action === 'skip') {
        if (!st.endCardDone) {
          st.endCardDone = true;
          counter.noteSkipped();
          if (st.flags.length > 0 && !st.flagsRecorded) {
            await this.writePracticeExploitRow(session, {
              source: 'end-card', choices: [], text: '', followUpQuestion: '', followUpAnswer: '', status: 'skipped',
            });
          }
        }
        reply({ ok: true });
        return;
      }
      if (action === 'follow-up') {
        const pending = st.pending;
        if (!pending) {
          reply({ ok: true });
          return;
        }
        const answer = sanitizeExploitText(obj.text);
        st.pending = null;
        const ok = await this.writePracticeExploitRow(session, { ...pending, followUpAnswer: answer, status: 'answered' });
        if (!ok) {
          st.pending = pending;
          reply({ ok: false, error: '儲存失敗，請稍後再試' });
          return;
        }
        if (answer) counter.noteFollowUpAnswered();
        reply({ ok: true });
        return;
      }
      if (action !== 'answer') {
        reply({ ok: false, error: '看不懂這個回答' });
        return;
      }
      const source = obj.source === 'whole-game' ? 'whole-game' : 'end-card';
      if (source === 'end-card' && st.endCardDone) {
        reply({ ok: true });
        return;
      }
      if (source === 'whole-game' && st.wholeGameCount >= PRACTICE_WHOLE_GAME_MAX) {
        reply({ ok: false, error: `每局最多 ${PRACTICE_WHOLE_GAME_MAX} 則整局回饋` });
        return;
      }
      const choices = parseExploitChoices(obj.choices);
      const text = sanitizeExploitText(obj.text);
      if (choices.length === 0 && !text) {
        reply({ ok: false, error: '寫一點或選一項再送' });
        return;
      }
      if (!this.practiceExploitSink) {
        reply({ ok: false, error: '這台伺服器目前存不下回答' });
        return;
      }
      // 上一則還在等追問 → 先照現況寫掉。
      if (st.pending) await this.flushPracticeExploitPending(session);
      const followUp = pickFollowUp(choices, text);
      if (followUp) {
        st.pending = { source, choices, text, followUpQuestion: followUp.question, at: Date.now() };
        counter.noteFollowUpAsked();
      } else {
        const ok = await this.writePracticeExploitRow(session, {
          source, choices, text, followUpQuestion: '', followUpAnswer: '', status: 'answered',
        });
        if (!ok) {
          reply({ ok: false, error: '儲存失敗，請稍後再試' });
          return;
        }
      }
      if (source === 'end-card') st.endCardDone = true;
      else st.wholeGameCount += 1;
      counter.noteAnswered(source, choices, text !== '');
      reply(followUp ? { ok: true, followUp: { code: followUp.code, question: followUp.question } } : { ok: true });
    } catch (err) {
      console.warn('[practice] exploit answer failed:', err instanceof Error ? err.message : 'unknown');
      reply({ ok: false, error: '儲存失敗，請稍後再試' });
    }
  }

  /**
   * 整局回饋送在已經清掉的局上（「我的練習局」）：只收整局回饋（局後那一題不再問），直接寫一列（不追問），
   * 寫完把回饋的狀態寫回紀錄。同一套上限：每局最多 5 則。
   */
  private async handleStoredPracticeExploitAsk(
    uid: string | undefined,
    obj: Record<string, unknown>,
    reply: (res: PracticeExploitAskResult) => void,
  ): Promise<void> {
    const gameId = typeof obj.roomId === 'string' ? obj.roomId : '';
    const found = await this.loadStoredPracticeGame(gameId, uid, obj.key);
    if (!found.ok) {
      reply({ ok: false, error: found.error });
      return;
    }
    const rec = found.stored.record;
    const st = rec.exploit;
    const action = obj.action;
    if (action === 'shown' || action === 'follow-up' || action === 'skip') {
      reply({ ok: true });
      return;
    }
    if (action !== 'answer') {
      reply({ ok: false, error: '看不懂這個回答' });
      return;
    }
    if (!st) {
      reply({ ok: false, error: '這一局沒有可以回饋的紀錄' });
      return;
    }
    if (st.wholeGameCount >= PRACTICE_WHOLE_GAME_MAX) {
      reply({ ok: false, error: `每局最多 ${PRACTICE_WHOLE_GAME_MAX} 則整局回饋` });
      return;
    }
    const choices = parseExploitChoices(obj.choices);
    const text = sanitizeExploitText(obj.text);
    if (choices.length === 0 && !text) {
      reply({ ok: false, error: '寫一點或選一項再送' });
      return;
    }
    if (!this.practiceExploitSink) {
      reply({ ok: false, error: '這台伺服器目前存不下回答' });
      return;
    }
    const target = {
      exploit: { ...st, flags: [...st.flags], pending: null },
      entries: rec.entries,
      exploitDecisionsWritten: rec.decisionsWritten,
    };
    const ok = await this.writePracticeExploitRow(target, {
      source: 'whole-game', choices, text, followUpQuestion: '', followUpAnswer: '', status: 'answered',
    });
    if (!ok) {
      reply({ ok: false, error: '儲存失敗，請稍後再試' });
      return;
    }
    getPracticeExploitAskCounter().noteAnswered('whole-game', choices, text !== '');
    try {
      await this.practiceHistory?.update(gameId, (r) => {
        const cur = r.exploit ?? target.exploit;
        r.exploit = { ...cur, flagsRecorded: cur.flagsRecorded || target.exploit.flagsRecorded, wholeGameCount: cur.wholeGameCount + 1, pending: null };
        r.decisionsWritten = r.decisionsWritten || target.exploitDecisionsWritten;
      });
    } catch (error) {
      console.warn(`[practice-history] feedback not written back for ${gameId}: ${error instanceof Error ? error.name : 'unknown'}`);
    }
    reply({ ok: true });
  }

  /** 等追問的那一則照現況寫掉（追問沒答）。從不丟錯。 */
  private async flushPracticeExploitPending(session: PracticeSession, opts: { late?: boolean } = {}): Promise<void> {
    const pending = session.exploit?.pending;
    if (!session.exploit || !pending) return;
    session.exploit.pending = null;
    await this.writePracticeExploitRow(session, { ...pending, followUpAnswer: '', status: 'answered' }, opts);
  }

  /**
   * 寫一列「練習被針對」（有內容的列連同那局的決策紀錄），成功後有內容的也貼管理員頻道。
   * 這局還沒有一列帶自動標記時，這一列帶上（之後清房間就不用再寫「沒回答」）。從不丟錯。
   * `late`（關機中也算）：不等理由補完，還空著的寫「來不及算」。
   */
  private async writePracticeExploitRow(
    session: Pick<PracticeSession, 'exploit' | 'entries' | 'exploitDecisionsWritten'>,
    answer: Pick<PracticeExploitRow, 'source' | 'choices' | 'text' | 'followUpQuestion' | 'followUpAnswer' | 'status'>,
    opts: { late?: boolean } = {},
  ): Promise<boolean> {
    const st = session.exploit;
    const sink = this.practiceExploitSink;
    if (!st || !sink) return false;
    const late = opts.late === true || this.practiceEndNow;
    if (!late) await this.practiceExplains.flush(st.base.traceId);
    const carriesFlags = !st.flagsRecorded;
    const row: PracticeExploitRow = {
      at: Date.now(),
      ...st.base,
      ...answer,
      flags: carriesFlags ? st.flags : [],
      decisionCount: session.entries.length,
    };
    st.flagsRecorded = true;
    const noteworthy = isNoteworthy(row);
    // 決策紀錄每局只寫一次（第一則有內容的列）。
    const withDecisions = noteworthy && !session.exploitDecisionsWritten;
    if (withDecisions) session.exploitDecisionsWritten = true;
    const counter = getPracticeExploitAskCounter();
    try {
      await sink.appendExploit(row, withDecisions ? (late || this.practiceEndNow ? lostReasonEntries(session.entries) : [...session.entries]) : []);
      counter.noteSaved(true);
    } catch (error) {
      counter.noteSaved(false);
      if (carriesFlags) st.flagsRecorded = false;
      if (withDecisions) session.exploitDecisionsWritten = false;
      // Step + HTTP status only — never the player's text or a response body.
      const what = error instanceof Error && error.name === 'PracticeExploitSheetError' ? error.message : 'unexpected error';
      console.warn(`[practice] exploit row not saved for room ${st.base.traceId}: ${what}`);
      return false;
    }
    if (noteworthy) void this.practiceDiscord?.forwardExploit?.(row);
    return true;
  }

  /** 定期：等追問超過 10 分鐘的照現況寫掉。 */
  private flushStalePracticeExploitAnswers(): void {
    const now = Date.now();
    for (const roomId of this.practice.roomIds()) {
      const session = this.practice.get(roomId);
      const pending = session?.exploit?.pending;
      if (session && pending && now - pending.at >= PRACTICE_FOLLOW_UP_WAIT_MS) void this.flushPracticeExploitPending(session);
    }
  }

  /**
   * Build one trace entry (with its explanation) from the observation the bot
   * decided from. Must run BEFORE the engine call — the observation shares the
   * room's history arrays. Never throws; returns null outside practice rooms.
   */
  private preparePracticeTrace(
    room: Room,
    botId: string,
    obs: PlayerObservation,
    input:
      | { kind: 'team_propose'; teamIds: string[]; source: 'agent' | 'fallback'; agent?: AvalonAgent }
      | { kind: 'team_vote'; vote: boolean; source: 'agent' | 'fallback'; agent?: AvalonAgent }
      | { kind: 'quest_card'; card: 'success' | 'fail'; source: 'agent' | 'fallback'; agent?: AvalonAgent }
      | { kind: 'lake_target'; targetId: string; eligible: readonly string[]; source: 'agent' | 'fallback'; agent?: AvalonAgent }
      | {
          kind: 'lake_declare';
          targetId: string;
          claim: 'good' | 'evil' | null;
          actual?: 'good' | 'evil';
          source: 'agent' | 'fallback';
          agent?: AvalonAgent;
        }
      // 'auto'：真人刺客超過 5 分鐘未選擇，伺服器照 AI 建議代刺（記在真人的座位，但不是他的決定）
      | { kind: 'assassinate'; targetId: string; source: 'agent' | 'fallback' | 'auto'; agent?: AvalonAgent },
  ): Omit<PracticeTraceEntry, 'id' | 'at'> | null {
    try {
      if (!this.isPracticeRoom(room.id)) return null;
      const player = room.players[botId];
      if (!player?.role || (player.team !== 'good' && player.team !== 'evil')) return null;
      // 理由（重算引擎、白話的「拿掉一件事重算」）很花 CPU：不在機器人出手的路上算，留到空檔（practiceExplains）。
      // 觀察跟房間共用紀錄陣列，所以先複製一份當下的；複製不了就照舊當場算。
      const snap = explainSnapshot(obs, 'agent' in input ? input.agent : undefined);
      const src = snap ?? obs;
      const seatOf = (id: string): number => obs.allPlayerIds.indexOf(id) + 1;
      const seatsZh = (ids: readonly string[]): string =>
        ids.map(seatOf).sort((a, b) => a - b).map((n) => (n === 10 ? '0' : String(n))).join('、') + '家';
      const proposalsSoFar = obs.voteHistory.filter((v) => v.round === obs.currentRound).length;
      const kind: PracticeDecisionKind = input.kind;
      // 湖的理由照那位 AI 自己的設定說；理由是之後才算的，那時房間可能已經收掉，先拿著。
      const lakeTuning = tuningOf(this.botAgents.get(botId));
      let attempt = proposalsSoFar;
      let action = '';
      let detail: PracticeTraceEntry['detail'] = {};
      let explain: () => DecisionExplanation;
      switch (input.kind) {
        case 'team_propose':
          attempt = proposalsSoFar + 1;
          action = `派隊 ${seatsZh(input.teamIds)}`;
          detail = { team: input.teamIds.map(seatOf).sort((a, b) => a - b) };
          explain = (): DecisionExplanation => explainTeamProposal(src, [...input.teamIds], input.agent);
          break;
        case 'team_vote':
          attempt = proposalsSoFar + 1;
          action = input.vote ? '贊成' : '反對';
          detail = { vote: input.vote, team: (obs.proposedTeam ?? []).map(seatOf).sort((a, b) => a - b) };
          explain = (): DecisionExplanation => explainTeamVote(src, input.vote, input.agent);
          break;
        case 'quest_card':
          action = input.card === 'fail' ? '出失敗' : '出成功';
          detail = { card: input.card };
          explain = (): DecisionExplanation => explainQuestCard(src, input.card, input.agent);
          break;
        case 'lake_target':
          action = `湖 ${seatLabelZh(seatOf(input.targetId))}`;
          detail = { target: seatOf(input.targetId) };
          explain = (): DecisionExplanation => explainLakeTarget(src, input.targetId, [...input.eligible], lakeTuning);
          break;
        case 'lake_declare':
          action = input.claim === null
            ? `不公開 ${seatLabelZh(seatOf(input.targetId))} 的湖中結果`
            : `宣告 ${seatLabelZh(seatOf(input.targetId))} 是${input.claim === 'good' ? '好人' : '壞人'}`;
          detail = { target: seatOf(input.targetId), claim: input.claim, actual: input.actual };
          explain = (): DecisionExplanation => explainLakeClaim(src, input.targetId, input.actual, input.claim, lakeTuning);
          break;
        case 'assassinate':
          action = `刺殺 ${seatLabelZh(seatOf(input.targetId))}`;
          detail = { target: seatOf(input.targetId) };
          explain = (): DecisionExplanation => explainAssassination(src, input.targetId, input.agent);
          break;
      }
      const fallbackNote = input.source === 'fallback'
        ? '（AI 沒有給出可用的決定，改用備援規則）'
        : input.source === 'auto' ? '（刺客超過 5 分鐘未選擇，伺服器照 AI 建議自動代刺，不是玩家自己的決定）' : '';
      // 發言狀態影響行為：開了這個附加功能、心情不是平常 → 理由前面標出來（「心情：被罵了，打得比較隨便」）。
      // 心情是出手當下的狀態，所以在這裡讀，不等到算理由的時候。
      const moodAgent = this.botAgents.get(botId);
      const moodNote = moodAgent instanceof KnightAgent ? moodAgent.chatMoodNote(obs.currentRound, (id) => seatsZh([id])) ?? '' : '';
      const reasonFields = (): PracticeReasonFields => {
        let ex: DecisionExplanation;
        try {
          ex = explain();
        } catch {
          ex = { reason: '（理由產生失敗）', suspects: [] };
        }
        return {
          // 備援規則代打：不是照 AI 的規則決定的，不附規則；湖人是隨機的，也不寫像「還湖」那樣的理由。
          reason: `${fallbackNote}${moodNote}${input.source === 'fallback' && kind === 'lake_target' ? `${action}。` : ex.reason}`,
          rule: input.source === 'fallback' ? undefined : ex.rule,
          suspectsLabel: ex.suspectsLabel,
          suspects: ex.suspects,
          suspectsNote: ex.suspectsNote,
          knowledge: ex.knowledge,
          // 白話理由（explainPlain.ts）：備援規則代打時不說成 AI 自己的判斷；自動代刺標明不是玩家自己的決定；
          // 心情不是平常時標在「所以」前面。
          ...(ex.plain ? {
            plain: input.source === 'fallback'
              ? { ...ex.plain, choice: `${plainFallback()}（${action}）` }
              : input.source === 'auto' ? { ...ex.plain, choice: `${fallbackNote}${ex.plain.choice}` }
              : moodNote ? { ...ex.plain, choice: `${moodNote}${ex.plain.choice}` } : ex.plain,
          } : {}),
        };
      };
      const head = {
        round: obs.currentRound,
        attempt,
        kind,
        botSeat: seatOf(botId),
        botRole: player.role,
        botTeam: player.team,
        action,
        detail,
        source: input.source,
      };
      if (!snap) return { ...head, ...reasonFields() };
      // 先存一筆沒有理由的（記下來之後排進空檔算，局後回顧、存檔、回報前一定補完：practiceExplains.flush）。
      const entry: Omit<PracticeTraceEntry, 'id' | 'at'> = { ...head, reason: '' };
      // 好人派隊、投票的白話要「拿掉一件事重算」（最花時間的部分）：先分段算在同一份觀察上，最後 fill 直接用。
      const steps: Iterator<void> = input.kind === 'team_propose' || input.kind === 'team_vote'
        ? explainEvidenceSteps(snap, input.agent, input.kind)
        : [][Symbol.iterator]();
      this.practiceExplainPending.set(entry, { steps, fill: reasonFields });
      return entry;
    } catch (err) {
      console.warn('[practice] could not build a trace entry:', err instanceof Error ? err.message : 'unknown');
      return null;
    }
  }

  /** Store a prepared trace entry once the engine accepted the decision. */
  private commitPracticeTrace(roomId: string, entry: Omit<PracticeTraceEntry, 'id' | 'at'> | null): void {
    if (!entry) return;
    const full = this.practice.record(roomId, entry);
    const work = this.practiceExplainPending.get(entry);
    if (!full || !work) return;
    this.practiceExplainPending.delete(entry);
    this.practiceExplains.push({ roomId, steps: work.steps, run: () => { Object.assign(full, work.fill()); } });
  }

  /** Remove a practice room completely (engine timers, bots, session, room). */
  private disposePracticeRoom(roomId: string, reason: PracticeUnfinishedReason = 'closed'): void {
    const session = this.practice.get(roomId);
    // 還沒打完 → 先存一筆「未完成」（要在下面清房間之前；紀錄同步建好）。
    this.saveUnfinishedPracticeGame(roomId, reason);
    // 存完（或不用存）之後，這一房還在排隊的理由沒有人會看了：丟掉（有人正在等的不丟）。
    this.practiceExplains.drop(roomId);
    // 練習局「被針對」：還在等追問的照現況寫；被自動標記、玩家沒回答也沒略過 → 清掉前寫一列（不等它寫完）。
    if (session?.exploit) {
      const st = session.exploit;
      void (async (): Promise<void> => {
        await this.flushPracticeExploitPending(session);
        if (!st.flagsRecorded && st.flags.length > 0) {
          await this.writePracticeExploitRow(session, {
            source: 'auto', choices: [], text: '', followUpQuestion: '', followUpAnswer: '', status: 'no-answer',
          });
        }
        // 「我的練習局」：房間清掉前，回報／回饋的最後狀態寫回紀錄。
        await this.syncPracticeHistory(session);
      })();
    } else if (session) {
      void this.syncPracticeHistory(session);
    }
    const engine = this.gameEngines.get(roomId);
    if (engine) engine.cleanup();
    const room = this.roomManager.getRoom(roomId);
    if (room) {
      for (const [pid, p] of Object.entries(room.players)) {
        if (p.isBot) { this.botAgents.delete(pid); this.botProfiles.delete(pid); this.botKnights.delete(pid); }
      }
    }
    this.chatMoodSignals.delete(roomId);
    this.clearRedTalk(roomId);
    this.clearAssassinWatch(roomId);
    // Also when the room is already gone (removed by another cleanup path).
    for (const botId of session?.botIds ?? []) { this.botAgents.delete(botId); this.botProfiles.delete(botId); this.botKnights.delete(botId); }
    this.spectators.delete(roomId);
    if (session) {
      for (const uid of practiceHumans(session)) {
        const socketId = this.playerToSocket.get(uid);
        const sock = socketId ? this.io.sockets.sockets.get(socketId) : undefined;
        if (sock && sock.data.roomId === roomId) {
          sock.leave(roomId);
          sock.data.roomId = undefined;
          sock.data.playerId = undefined;
          this.playerToSocket.delete(uid);
        }
      }
    }
    // 雙人瓦：邀請還在（可以再來一局），只是這間房沒了。
    const series = this.duo.findByRoom(roomId);
    if (series) series.roomId = null;
    this.roomManager.deleteRoom(roomId);
    this.gameEngines.delete(roomId);
    this.roomStartTimes.delete(roomId);
    this.practice.delete(roomId);
  }

  // ─── 雙人瓦（站長 2026-12-03；practice/duo.ts） ─────────────────────────
  //
  // 邀請（DuoLobby，記憶體）：房主開 → 邀請碼／連結 → 對方加入 → 各自挑騎士 → 房主按開始。
  // 開始 = 開一間 `PRACTICE-DUO-…` 練習房：2 位真人 + 兩邊各 4 位 AI騎士（陣容 practice/duoLineup.ts，和擂台 5 對 5 同一份），
  // 座位照常洗牌、角色照常隨機發。再來一局 = 同樣的陣容開新的一間。對局中有人離開 → 另一位選「百科代打」或「結束這局」。

  /** 這位玩家正在打（還沒結束）的雙人瓦房間。 */
  private duoGameOf(uid: string): string | null {
    for (const roomId of this.practice.roomIds()) {
      const s = this.practice.get(roomId);
      if (!s?.duo || s.endedAt !== null || !isPracticeHuman(s, uid)) continue;
      const room = this.roomManager.getRoom(roomId);
      if (room && room.state !== 'ended') return roomId;
    }
    return null;
  }

  /** 這位玩家坐在別的（不是練習房的）房間裡嗎（同練習房的規則）。 */
  private busyRoomOf(uid: string): Room | undefined {
    return this.roomManager.getAllRooms().find((r) => {
      if (this.isPracticeRoom(r.id) || r.state === 'ended') return false;
      const me = r.players[uid];
      if (!me) return false;
      return r.state !== 'lobby' || me.status !== 'disconnected';
    });
  }

  private duoPlaying(series: DuoSeries): boolean {
    if (!series.roomId) return false;
    const room = this.roomManager.getRoom(series.roomId);
    return !!room && room.state !== 'ended' && room.state !== 'lobby';
  }

  private duoOnline(m: DuoMember | null): boolean {
    return !!m?.socketId && this.io.sockets.sockets.get(m.socketId)?.connected === true;
  }

  /** 我的騎士認領到、名冊裡也有的那一位（訪客、沒認領、名冊沒有 → null）。最多等 2 秒讀認領狀態。 */
  private async claimedKnightOf(user: User): Promise<string | null> {
    if (!user?.uid || user.provider === 'guest') return null;
    try {
      const store = getPlayerKnightsStore();
      await Promise.race([store.ready(), new Promise((r) => { const t = setTimeout(r, 2000); t.unref?.(); })]);
      const rec = store.getApprovedKnightByUid(user.uid);
      return rec?.knightId && getKnight(rec.knightId) ? rec.knightId : null;
    } catch {
      return null;
    }
  }

  private duoKnightLabel(id: string): string {
    return getKnight(id)?.baseName ?? 'AI騎士_百科';
  }

  private duoSummaryFor(session: PracticeSession, room: Room, viewer: string): DuoGameSummary | undefined {
    if (!session.duo) return undefined;
    return summarizeDuoGame(room, session.duo, viewer, (id) => this.duoKnightLabel(id));
  }

  private duoView(series: DuoSeries, uid: string): DuoStateView {
    const role = this.duo.roleOf(series, uid) ?? 'host';
    const side = (m: DuoMember): DuoStateView['host'] => ({ name: m.name, knightId: m.knightId, claimedKnightId: m.claimedKnightId, online: this.duoOnline(m) });
    const playing = this.duoPlaying(series);
    let blocker: string | undefined;
    if (!series.guest) blocker = series.startedAt !== null ? '對方已經離開；這個邀請開過局了，請關掉再開一個新的' : '等對方用邀請連結加入';
    else if (!this.duoOnline(series.guest)) blocker = '對方目前不在線上';
    else if (!this.duoOnline(series.host)) blocker = '房主目前不在線上';
    else if (playing) blocker = '這一局還在打';
    else if (series.host.knightId === series.guest.knightId) blocker = '兩邊要帶不同的騎士';
    const record = series.record ? (role === 'guest' ? flipRecordView(series.record) : { ...series.record }) : null;
    return {
      code: series.code,
      you: role,
      host: side(series.host),
      guest: series.guest ? side(series.guest) : null,
      roomId: series.roomId,
      playing,
      record,
      canStart: !blocker,
      ...(blocker ? { blocker } : {}),
    };
  }

  private emitDuoState(series: DuoSeries): void {
    for (const m of [series.host, series.guest]) {
      if (m?.socketId) this.io.to(m.socketId).emit('duo:state', this.duoView(series, m.uid));
    }
  }

  private duoSeriesOf(socket: Socket, rawPayload: unknown): { uid: string; series: DuoSeries } | { error: string } {
    const uid = (socket.data.user as User | undefined)?.uid;
    const obj = rawPayload && typeof rawPayload === 'object' ? rawPayload as Record<string, unknown> : {};
    const code = normalizeDuoCode(obj.code);
    const series = code ? this.duo.get(code) : undefined;
    if (!uid || !series || !this.duo.roleOf(series, uid)) return { error: '找不到這個雙人瓦（可能已經關掉了）' };
    return { uid, series };
  }

  private async handleDuoCreate(socket: Socket, user: User, rawPayload: unknown, ack: (res: unknown) => void): Promise<void> {
    try {
      const uid = user?.uid;
      if (!uid) { ack({ ok: false, error: '請重新整理頁面再試' }); return; }
      if (!practiceCreateLimiter.isAllowed(`${socket.id}:duo-create`) || !practiceCreateLimiter.isAllowed(`user:${uid}:duo-create`)) {
        ack({ ok: false, error: '建立太頻繁，請稍等幾秒再試' });
        return;
      }
      if (this.duoGameOf(uid)) { ack({ ok: false, error: '你在雙人瓦對局中，請先打完或離開' }); return; }
      if (this.busyRoomOf(uid)) { ack({ ok: false, error: '你目前在其他房間中，請先離開再開雙人瓦' }); return; }
      const old = this.duo.findByUid(uid);
      if (old) this.leaveDuoSeries(old, uid);
      const obj = rawPayload && typeof rawPayload === 'object' ? rawPayload as Record<string, unknown> : {};
      const claimed = await this.claimedKnightOf(user);
      const knightId = resolveKnightId(obj.knight) ?? claimed ?? DEFAULT_KNIGHT_ID;
      const res = this.duo.create({
        uid, name: user.displayName || '玩家', knightId, claimedKnightId: claimed, account: user.provider !== 'guest', socketId: socket.id,
      });
      if (!res.ok) { ack(res); return; }
      this.persistDuo(res.value);
      ack({ ok: true, state: this.duoView(res.value, uid) });
      console.log(`✓ Duo invite ${res.value.code} opened`);
    } catch (error) {
      console.error('[duo] create failed:', error instanceof Error ? error.message : 'unknown');
      ack({ ok: false, error: '無法建立雙人瓦，請稍後再試' });
    }
  }

  /** 加入（對方第一次）或重新連上（兩位都用這個；網頁重新整理後帶著記得的邀請碼再送一次）。 */
  private async handleDuoJoin(socket: Socket, user: User, rawPayload: unknown, ack: (res: unknown) => void): Promise<void> {
    try {
      const uid = user?.uid;
      const obj = rawPayload && typeof rawPayload === 'object' ? rawPayload as Record<string, unknown> : {};
      const code = normalizeDuoCode(obj.code);
      if (!uid) { ack({ ok: false, error: '請重新整理頁面再試' }); return; }
      if (!code) { ack({ ok: false, error: '邀請碼不對（6 個英文字母或數字）' }); return; }
      const series = this.duo.get(code) ?? await this.reviveDuo(code);
      if (!series) { ack({ ok: false, error: '找不到這個邀請碼（可能打錯、已經過期，或對方已經關掉了）' }); return; }
      const role = this.duo.roleOf(series, uid);
      if (role) {
        const me = this.duo.memberOf(series, uid)!;
        me.socketId = socket.id;
        this.duo.touch(series);
        ack({ ok: true, state: this.duoView(series, uid) });
        this.emitDuoState(series);
        return;
      }
      if (!practiceCreateLimiter.isAllowed(`user:${uid}:duo-join`)) { ack({ ok: false, error: '太頻繁了，請稍等幾秒再試' }); return; }
      if (series.guest) { ack({ ok: false, error: '這個雙人瓦已經有兩位玩家了' }); return; }
      if (series.startedAt !== null) { ack({ ok: false, error: DUO_USED_INVITE_ERROR }); return; }
      if (this.duoGameOf(uid)) { ack({ ok: false, error: '你在雙人瓦對局中，請先打完或離開' }); return; }
      if (this.busyRoomOf(uid)) { ack({ ok: false, error: '你目前在其他房間中，請先離開再加入' }); return; }
      const claimed = await this.claimedKnightOf(user);
      const wanted = resolveKnightId(obj.knight) ?? claimed ?? DEFAULT_KNIGHT_ID;
      const knightId = distinctKnight(wanted, series.host.knightId, listKnightSummaries().map((k) => k.id));
      const old = this.duo.findByUid(uid);
      if (old && old !== series) this.leaveDuoSeries(old, uid);
      const res = this.duo.join(code, {
        uid, name: user.displayName || '玩家', knightId, claimedKnightId: claimed, account: user.provider !== 'guest', socketId: socket.id,
      });
      if (!res.ok) { ack(res); return; }
      this.persistDuo(series);
      try {
        series.record = (await this.duoRecords.get(series.host.uid, uid)) ?? emptyRecordView();
      } catch {
        series.record = emptyRecordView();
      }
      ack({ ok: true, state: this.duoView(series, uid) });
      this.emitDuoState(series);
    } catch (error) {
      console.error('[duo] join failed:', error instanceof Error ? error.message : 'unknown');
      ack({ ok: false, error: '無法加入，請稍後再試' });
    }
  }

  private handleDuoPick(socket: Socket, rawPayload: unknown, ack: (res: unknown) => void): void {
    const found = this.duoSeriesOf(socket, rawPayload);
    if ('error' in found) { ack({ ok: false, error: found.error }); return; }
    const raw = (rawPayload as Record<string, unknown>).knight;
    const knightId = typeof raw === 'string' && getKnight(raw) ? raw : null;
    if (!knightId) { ack({ ok: false, error: '名冊裡沒有這位騎士' }); return; }
    const res = this.duo.pick(found.series, found.uid, knightId, this.duoPlaying(found.series));
    if (!res.ok) { ack(res); return; }
    this.persistDuo(found.series);
    ack({ ok: true, state: this.duoView(found.series, found.uid) });
    this.emitDuoState(found.series);
  }

  /** 開始（第一局）或再來一局（同樣的陣容）：只有房主。 */
  private handleDuoStart(socket: Socket, rawPayload: unknown, ack: (res: unknown) => void): void {
    try {
      const found = this.duoSeriesOf(socket, rawPayload);
      if ('error' in found) { ack({ ok: false, error: found.error }); return; }
      const { uid, series } = found;
      if (series.host.uid !== uid) { ack({ ok: false, error: '只有開邀請的人可以按開始' }); return; }
      series.host.socketId = socket.id;
      const view = this.duoView(series, uid);
      if (!view.canStart || !series.guest) { ack({ ok: false, error: view.blocker ?? '還不能開始' }); return; }
      if (this.busyRoomOf(series.host.uid) || this.busyRoomOf(series.guest.uid)) { ack({ ok: false, error: '有一位玩家還坐在其他房間裡，請先離開' }); return; }
      const guestSock = this.io.sockets.sockets.get(series.guest.socketId ?? '');
      if (!guestSock) { ack({ ok: false, error: '對方目前不在線上' }); return; }
      const roomId = this.startDuoRoom(series, socket, guestSock);
      if (!roomId) { ack({ ok: false, error: '目前練習的人太多，請稍後再試' }); return; }
      ack({ ok: true, roomId });
    } catch (error) {
      console.error('[duo] start failed:', error instanceof Error ? error.message : 'unknown');
      ack({ ok: false, error: '無法開始，請稍後再試' });
    }
  }

  /** 開一間雙人瓦的房間並開始；回房間 id（練習房滿了 → null）。 */
  private startDuoRoom(series: DuoSeries, hostSock: Socket, guestSock: Socket): string | null {
    const host = series.host;
    const guest = series.guest!;
    if (series.roomId) this.disposePracticeRoom(series.roomId, 'replaced');
    if (this.practice.isFull()) {
      const oldest = this.practice.oldestEnded();
      if (oldest) this.disposePracticeRoom(oldest);
    }
    if (this.practice.isFull()) return null;
    const newId = (): string => `${DUO_ROOM_PREFIX}${uuidv4().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    let roomId = newId();
    while (this.roomManager.getRoom(roomId)) roomId = newId();
    const hostUser = hostSock.data.user as User;
    const guestUser = guestSock.data.user as User;
    // 不限時間（沒有 AFK 計時）、不計戰績；跟練習房一樣不公開、不能觀戰。
    const room = this.roomManager.createRoom(roomId, hostUser?.displayName || host.name, host.uid, { multiplier: null }, true);
    room.name = '雙人瓦（不計戰績）';
    room.isPrivate = true;
    room.roleOptions = { ...room.roleOptions, ladyOfTheLake: true };
    room.players[host.uid].avatar = hostUser?.photoURL;
    room.players[guest.uid] = {
      id: guest.uid,
      name: guestUser?.displayName || guest.name,
      avatar: guestUser?.photoURL,
      role: null,
      team: null,
      status: 'active',
      createdAt: Date.now(),
    };
    // 陣容：兩邊各 1 位真人 + 4 位自己的騎士（和擂台 5 對 5 同一份；兩位都換成騎士就是擂台那一桌）。
    const hostBots: string[] = [];
    const guestBots: string[] = [];
    for (const seat of duoBotSeats(duoLineup({ knightId: host.knightId, human: true }, { knightId: guest.knightId, human: true }))) {
      const botId = this.addBotToRoom(room, seat.knightId);
      (seat.side === 'A' ? hostBots : guestBots).push(botId);
    }
    const session = this.practice.create(roomId, host.uid, { seat: null, role: null, knight: host.knightId, lineup: null, fill: 'baike' }, [...hostBots, ...guestBots]);
    session.duo = {
      code: series.code,
      hostId: host.uid,
      guestId: guest.uid,
      hostKnight: host.knightId,
      guestKnight: guest.knightId,
      hostBots,
      guestBots,
      guestFlagged: [],
      away: [],
      replaced: [],
    };
    const engine = this.createGameEngine(roomId, room);
    // 座位、角色都不指定（照常洗牌、照常隨機發）；只是不印每個事件。
    engine.configurePractice({ playerId: host.uid, quietEventLog: true });
    this.gameEngines.set(roomId, engine);
    for (const [uid, sock] of [[host.uid, hostSock], [guest.uid, guestSock]] as const) {
      const prev = sock.data.roomId as string | undefined;
      if (prev && prev !== roomId) sock.leave(prev);
      sock.join(roomId);
      sock.data.roomId = roomId;
      sock.data.playerId = uid;
      this.playerToSocket.set(uid, sock.id);
    }
    series.roomId = roomId;
    series.startedAt ??= Date.now();
    this.duo.touch(series);
    this.persistDuo(series);
    this.handleStartGame(hostSock, roomId);
    this.emitDuoState(series);
    console.log(`✓ Duo room ${roomId} started (invite ${series.code})`);
    return roomId;
  }

  private leaveDuoSeries(series: DuoSeries, uid: string): void {
    const other = this.duo.otherOf(series, uid);
    const result = this.duo.leave(series, uid);
    if (result === 'closed') this.forgetDuo(series.code);
    if (result === 'guest-left') this.persistDuo(series);
    if (result === 'closed' && other?.socketId) this.io.to(other.socketId).emit('duo:closed', { code: series.code, reason: '對方關掉了這個雙人瓦' });
    if (result === 'guest-left') this.emitDuoState(series);
  }

  private handleDuoLeave(socket: Socket, rawPayload: unknown, ack: (res: unknown) => void): void {
    const found = this.duoSeriesOf(socket, rawPayload);
    if ('error' in found) { ack({ ok: true }); return; }
    // 還在打：照「離開房間」處理（另一位可以讓百科代打或結束）。
    const playing = this.duoGameOf(found.uid);
    const session = playing ? this.practice.get(playing) : undefined;
    if (playing && session && socket.data.roomId === playing) this.handleDuoRoomLeave(socket, playing, session);
    this.leaveDuoSeries(found.series, found.uid);
    ack({ ok: true });
  }

  /** 雙人瓦的真人離開房間（按了離開）。打完了：只是離開（兩位都走了才清掉）；還在打：跟另一位說。 */
  private handleDuoRoomLeave(socket: Socket, roomId: string, session: PracticeSession): void {
    const uid = socket.data.playerId as string;
    const room = this.roomManager.getRoom(roomId);
    socket.leave(roomId);
    socket.data.roomId = undefined;
    socket.data.playerId = undefined;
    if (this.playerToSocket.get(uid) === socket.id) this.playerToSocket.delete(uid);
    socket.emit('game:left-room');
    if (!room || room.state === 'ended' || session.endedAt !== null) {
      const stillHere = practiceHumans(session).some((id) => {
        const sid = this.playerToSocket.get(id);
        return !!sid && this.io.sockets.sockets.get(sid)?.data.roomId === roomId;
      });
      if (!stillHere) this.disposePracticeRoom(roomId);
      return;
    }
    if (room.players[uid]) room.players[uid].status = 'disconnected';
    this.broadcastRoomState(roomId, room);
    this.onDuoHumanAway(roomId, uid, 'left');
  }

  /** 對局中一位真人不見了（斷線或離開）：另一位收到「讓百科代打／結束這局」。 */
  private onDuoHumanAway(roomId: string, uid: string, how: 'away' | 'left' = 'away'): void {
    const session = this.practice.get(roomId);
    const duo = session?.duo;
    if (!session || !duo || session.endedAt !== null || duo.replaced.includes(uid) || !practiceHumans(session).includes(uid)) return;
    const room = this.roomManager.getRoom(roomId);
    if (!room || room.state === 'ended' || room.state === 'lobby') return;
    if (!duo.away.includes(uid)) duo.away.push(uid);
    const seat = Object.keys(room.players).indexOf(uid) + 1;
    for (const other of practiceHumans(session)) {
      if (other === uid || duo.away.includes(other) || duo.replaced.includes(other)) continue;
      const sid = this.playerToSocket.get(other);
      if (sid) this.io.to(sid).emit('duo:partner', { roomId, state: how, seat });
    }
  }

  /** 不見的那一位回來了。 */
  private onDuoHumanBack(roomId: string, uid: string, socket: Socket): void {
    const session = this.practice.get(roomId);
    const duo = session?.duo;
    if (!session || !duo) return;
    duo.away = duo.away.filter((id) => id !== uid);
    const room = this.roomManager.getRoom(roomId);
    if (!room) return;
    const ids = Object.keys(room.players);
    for (const other of practiceHumans(session)) {
      if (other === uid || duo.replaced.includes(other)) continue;
      const sid = this.playerToSocket.get(other);
      if (sid) this.io.to(sid).emit('duo:partner', { roomId, state: 'back', seat: ids.indexOf(uid) + 1 });
      // 另一位還不在：回來的這一位也看得到選項。
      if (duo.away.includes(other) && room.state !== 'ended' && session.endedAt === null) {
        socket.emit('duo:partner', { roomId, state: 'away', seat: ids.indexOf(other) + 1 });
      }
    }
  }

  /** 邀請裡的這一位斷線了（大廳時跟另一位說；房間裡的另外由 onDuoHumanAway 處理）。 */
  private onDuoSocketGone(socket: Socket): void {
    const uid = (socket.data.user as User | undefined)?.uid;
    if (!uid) return;
    const series = this.duo.findByUid(uid);
    const me = series ? this.duo.memberOf(series, uid) : null;
    if (!series || !me || me.socketId !== socket.id) return;
    me.socketId = null;
    this.emitDuoState(series);
  }

  /** 另一位不見了：讓 AI騎士_百科 坐他的座位打完（座位名標「代打」，這局不算進對戰紀錄）。 */
  private handleDuoTakeover(socket: Socket, rawPayload: unknown, ack: (res: unknown) => void): void {
    try {
      const uid = (socket.data.user as User | undefined)?.uid;
      const obj = rawPayload && typeof rawPayload === 'object' ? rawPayload as Record<string, unknown> : {};
      const roomId = typeof obj.roomId === 'string' ? obj.roomId : '';
      const session = this.practice.get(roomId);
      const duo = session?.duo;
      const room = this.roomManager.getRoom(roomId);
      const engine = this.gameEngines.get(roomId);
      if (!session || !duo || !room || !engine || !isPracticeHuman(session, uid)) { ack({ ok: false, error: '找不到這間雙人瓦' }); return; }
      if (room.state === 'ended' || session.endedAt !== null) { ack({ ok: false, error: '這一局已經結束了' }); return; }
      const target = practiceHumans(session).find((id) => id !== uid);
      if (!target || !duo.away.includes(target) || duo.replaced.includes(target) || !room.players[target]) {
        ack({ ok: false, error: '對方已經回來了' });
        return;
      }
      const p = room.players[target];
      p.isBot = true;
      p.name = DUO_SUBSTITUTE_NAME;
      p.status = 'active';
      // 和這一桌其他機器人同一套策略層；百科本身（沒有騎士的開關）。記憶從公開的派票、任務紀錄重算（同伺服器更新後接回來的機器人）。
      const profile = duo.hostBots.map((id) => this.botProfiles.get(id)).find((x): x is OpponentType => !!x) ?? null;
      const agent = new HeuristicAgent(target, undefined, undefined, profile ? overridesForTable(profile, { practice: isPracticeRoomId(roomId) }) : undefined);
      this.botAgents.set(target, agent);
      this.botKnights.set(target, DEFAULT_KNIGHT_ID);
      if (profile) this.botProfiles.set(target, profile);
      agent.onGameStart(this.buildBotObservation(room, target, engine, 'team_select'));
      duo.replaced.push(target);
      duo.away = duo.away.filter((id) => id !== target);
      session.botIds.push(target);
      const oldSid = this.playerToSocket.get(target);
      const oldSock = oldSid ? this.io.sockets.sockets.get(oldSid) : undefined;
      if (oldSock && oldSock.data.roomId === roomId) {
        oldSock.leave(roomId);
        oldSock.data.roomId = undefined;
        oldSock.data.playerId = undefined;
        oldSock.emit('game:left-room');
      }
      this.playerToSocket.delete(target);
      const seat = Object.keys(room.players).indexOf(target) + 1;
      this.emitSystemChat(roomId, `系統: ${seatLabelZh(seat)} 改由 ${DUO_SUBSTITUTE_NAME} 代打（這局不算進雙人瓦對戰紀錄）`);
      this.broadcastRoomState(roomId, room);
      this.scheduleBotActions(roomId);
      ack({ ok: true });
      socket.emit('duo:partner', { roomId, state: 'replaced', seat });
      const series = this.duo.get(duo.code);
      if (series) this.emitDuoState(series);
    } catch (error) {
      console.error('[duo] takeover failed:', error instanceof Error ? error.message : 'unknown');
      ack({ ok: false, error: '代打失敗，請稍後再試' });
    }
  }

  /** 結束這一局（沒有結果、不算進對戰紀錄）：兩位都回到雙人瓦，房主可以再開一局。 */
  private handleDuoAbandon(socket: Socket, rawPayload: unknown, ack: (res: unknown) => void): void {
    const uid = (socket.data.user as User | undefined)?.uid;
    const obj = rawPayload && typeof rawPayload === 'object' ? rawPayload as Record<string, unknown> : {};
    const roomId = typeof obj.roomId === 'string' ? obj.roomId : '';
    const session = this.practice.get(roomId);
    if (!session?.duo || !isPracticeHuman(session, uid)) { ack({ ok: false, error: '找不到這間雙人瓦' }); return; }
    const room = this.roomManager.getRoom(roomId);
    if (!room || room.state === 'ended' || session.endedAt !== null) { ack({ ok: false, error: '這一局已經結束了' }); return; }
    const sockets = practiceHumans(session)
      .map((id) => this.io.sockets.sockets.get(this.playerToSocket.get(id) ?? ''))
      .filter((s): s is Socket => !!s && s.data.roomId === roomId);
    const code = session.duo.code;
    this.disposePracticeRoom(roomId, 'abandoned');
    for (const s of sockets) {
      s.emit('duo:abandoned', { roomId });
      s.emit('game:left-room');
    }
    ack({ ok: true });
    const series = this.duo.get(code);
    if (series) this.emitDuoState(series);
    console.log(`✓ Duo room ${roomId} abandoned`);
  }

  /** 一局打完：加進兩位之間的對戰紀錄（有人中途離開的不算），再跟兩位說。從不丟錯。 */
  private async recordDuoGame(session: PracticeSession, room: Room): Promise<void> {
    const duo = session.duo;
    if (!duo) return;
    try {
      const hostView = summarizeDuoGame(room, duo, duo.hostId, (id) => this.duoKnightLabel(id));
      const record = await this.duoRecords.add(duo.hostId, duo.guestId, hostView);
      const series = this.duo.get(duo.code);
      if (series && series.host.uid === duo.hostId && series.guest?.uid === duo.guestId) {
        series.record = record;
        this.duo.touch(series);
        this.persistDuo(series);
        this.emitDuoState(series);
      }
    } catch (error) {
      console.warn(`[duo] record not updated: ${error instanceof Error ? error.name : 'unknown'}`);
    }
  }

  /** 太久沒動的邀請收掉（還在打的不收）。 */
  private sweepDuoSeries(): void {
    for (const series of this.duo.expired((s) => this.duoPlaying(s))) {
      for (const m of [series.host, series.guest]) {
        if (m?.socketId) this.io.to(m.socketId).emit('duo:closed', { code: series.code, reason: '太久沒有動作，這個雙人瓦已經關掉了' });
      }
      this.duo.delete(series.code);
      this.forgetDuo(series.code);
    }
  }

  /** 邀請有變動 → 存一份（不等、不丟錯）。 */
  private persistDuo(series: DuoSeries): void {
    this.duoInvites.save(series).catch(() => undefined);
  }

  private forgetDuo(code: string): void {
    this.duoInvites.remove(code).catch(() => undefined);
  }

  /** 記憶體裡沒有這個邀請碼（例如伺服器剛重開）：從存檔接回來；過期、沒有 → null。 */
  private async reviveDuo(code: string): Promise<DuoSeries | null> {
    try {
      const stored = await this.duoInvites.load(code);
      if (!stored) return null;
      const series = this.duo.get(code) ?? this.duo.restore(stored);
      if (!series) return null;
      if (series.guest && !series.record) {
        try {
          series.record = (await this.duoRecords.get(series.host.uid, series.guest.uid)) ?? emptyRecordView();
        } catch {
          series.record = emptyRecordView();
        }
      }
      console.log(`✓ Duo invite ${code} restored`);
      return series;
    } catch (error) {
      console.warn(`[duo] invite restore failed: ${error instanceof Error ? error.name : 'unknown'}`);
      return null;
    }
  }

  /** 這間練習房的真人（雙人瓦：任一位）現在還連線著嗎。 */
  private practiceHumanOnline(session: PracticeSession): boolean {
    const room = this.roomManager.getRoom(session.roomId);
    if (!room) return false;
    return practiceHumans(session).some((uid) => room.players[uid]?.status === 'active' && this.playerToSocket.has(uid));
  }

  /** Periodic cleanup: ended (review window over), idle, or orphaned practice rooms. */
  private sweepPracticeRooms(): void {
    // 伺服器要關了、房間已經拍進存檔：不再清（不然清掉時寫的「未完成」紀錄會跟新的那台接回來的房間同時存在——
    // 玩家可以先看紀錄裡的角色再連回去；新的那台之後清掉還會再寫一筆）。
    if (this.frozen) return;
    try {
      this.flushStalePracticeExploitAnswers();
      for (const roomId of this.practice.expired((sess) => this.practiceHumanOnline(sess))) this.disposePracticeRoom(roomId, 'idle');
      this.sweepDuoSeries();
      // A room removed by some other path (e.g. RoomManager's own cleanup)
      // leaves its session and bot agents behind — free them too.
      for (const roomId of this.practice.roomIds()) {
        if (!this.roomManager.getRoom(roomId)) this.disposePracticeRoom(roomId);
      }
    } catch (err) {
      console.error('[practice] sweep failed:', err instanceof Error ? err.message : 'unknown');
    }
  }
}
