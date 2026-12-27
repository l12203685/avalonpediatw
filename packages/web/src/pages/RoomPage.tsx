import { useState, useEffect, useRef } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { useGameStore } from '../store/gameStore';
import {
  kickPlayer,
  removeBot,
  leaveRoom,
  setRoleOptions,
  toggleReady,
  setRoomPassword,
  startGame,
  setTimerMultiplier,
  submitVote,
  submitAssassination,
  submitLadyOfTheLake,
  declareLakeResult,
  skipLakeDeclaration,
  leaveSpectate,
} from '../services/socket';
import KnightAddBotButton from '../components/KnightAddBotButton';
import {
  Play,
  Copy,
  Check,
  Link,
  X,
  LogOut,
  ChevronUp,
  ChevronDown,
  Lock,
  Unlock,
  ArrowLeft,
  Clock,
  Bell,
  WifiOff,
  Loader2,
  Eye,
  ClipboardList,
  Pin,
  PinOff,
  Bot,
  RotateCcw,
  Home,
  ListChecks,
  LayoutGrid,
} from 'lucide-react';
import {
  AVALON_CONFIG,
  TIMER_MULTIPLIER_OPTIONS,
  TimerMultiplier,
  Player,
} from '@avalon/shared';
import GameBoard from '../components/GameBoard';
import ChatPanel from '../components/ChatPanel';
import VotePanel from '../components/VotePanel';
import QuestPanel from '../components/QuestPanel';
import QuestTeamToolbar from '../components/QuestTeamToolbar';
import RoleRevealModal from '../components/RoleRevealModal';
import MissionTrack from '../components/MissionTrack';
import FullScoresheetLayout from '../components/FullScoresheetLayout';
import PhaseInfoBanner from '../components/PhaseInfoBanner';
import { motion, AnimatePresence } from 'framer-motion';
import { requestNotificationPermission } from '../services/notifications';
import {
  displaySeatNumber,
  seatOf,
  formatTeamSeatsWithSeparator,
  listSep,
} from '../utils/seatDisplay';
import { LAKE_IMAGE, getBoardImage } from '../utils/avalonAssets';
import { CampDisc } from '../components/CampDisc';
import audioService from '../services/audio';
import PracticeReviewPanel from '../components/practice/PracticeReviewPanel';
import { isPracticeRoomId, startPractice } from '../services/practice';
import { usePracticeStore } from '../store/practiceStore';
import { useDuoStore } from '../store/duoStore';
import { abandonDuo, isDuoRoomId, startDuo, takeoverDuo } from '../services/duo';
import { PRACTICE_NS } from '../i18n/practice';
import { useMediaQuery, WIDE_BOARD_QUERY } from '../hooks/useMediaQuery';
import { actionErrorText } from '../utils/loadError';
import { tx } from '../i18n/tx';

// Friendly label for the room-level thinking-time multiplier.
function timerLabel(multiplier: number | null | undefined): string {
  if (multiplier === null) return tx('無限');
  if (multiplier === 0.5) return '0.5x';
  if (multiplier === 1.5) return '1.5x';
  if (multiplier === 2) return '2x';
  return '1x';
}

/** 下拉選單的字：shared 的 label 是中文資料，這裡照介面語言顯示。 */
function timerOptionLabel(opt: { label: string; value: TimerMultiplier }): string {
  if (opt.value === 0.5) return tx('0.5x (加速)');
  if (opt.value === 1) return tx('1x (標準)');
  if (opt.value === 2) return tx('2x (慢節奏)');
  if (opt.value === null) return tx('無限 (不計時)');
  return opt.label;
}

const LOBBY_TIMEOUT_MS = 12_000;

// Describe what enabling each optional role does.
// Edward 2026-04-26: lobby chips 顯示全名 — 派西+莫甘娜為「+娜 套組」 (因 morgana
// 從 chip 列被 filter 掉, percival 啟用即同時啟用莫甘娜).
const ROLE_OPTION_INFO: Record<string, { label: string; short: string; description: string; paired?: string }> = {
  percival: {
    get label() { return tx('派西維爾 + 莫甘娜'); }, get short() { return tx('派+娜'); },
    get description() { return tx('派西維爾看到梅林（以及莫甘娜，若啟用）'); }, paired: 'morgana',
  },
  morgana: {
    get label() { return tx('莫甘娜'); }, get short() { return tx('娜'); },
    get description() { return tx('莫甘娜偽裝成梅林，混淆派西維爾'); }, paired: 'percival',
  },
  mordred: {
    get label() { return tx('莫德雷德'); }, get short() { return tx('德'); },
    get description() { return tx('莫德雷德對梅林隱形，危險的隱藏邪惡'); },
  },
  oberon: {
    get label() { return tx('奧伯倫'); }, get short() { return tx('奧'); },
    get description() { return tx('奧伯倫對邪惡陣營隱形（孤獨邪惡）'); },
  },
};

const ROLE_LABEL: Record<string, string> = {
  get merlin() { return tx('梅林'); },
  get percival() { return tx('派西維爾'); },
  get loyal() { return tx('忠臣'); },
  get assassin() { return tx('刺客'); },
  get morgana() { return tx('莫甘娜'); },
  get mordred() { return tx('莫德雷德'); },
  get oberon() { return tx('奧伯倫'); },
};
const GOOD_ROLES = new Set(['merlin', 'percival', 'loyal']);
const ALL_ROLES_FOR_CHIPS: string[] = [
  'merlin', 'percival', 'loyal',
  'assassin', 'morgana', 'mordred', 'oberon',
];

// Base seconds per phase (match server constants at 1x multiplier).
const TEAM_SELECT_BASE = 90;
const ASSASSIN_BASE = 180;

/**
 * RoomPage — Edward 2026-04-25 23:39 unified Lobby+Game layout.
 *
 * Single page that handles every `room.state` value (`lobby` | `voting` |
 * `quest` | `lady_of_the_lake` | `discussion` | `ended`). The layout is the
 * same in every phase:
 *
 *   ┌──────────────────────────────────────┐
 *   │ TOP SECTION (phase-specific)         │  ← settings (lobby) /
 *   │ - lobby: 設定 + 開始遊戲              │     mission track + 否決
 *   │ - playing/lady/discussion: 否決 + 牌譜│     (gameplay) /
 *   │ - ended: 牌譜紀錄 (結算)              │     scoresheet (ended)
 *   ├──────────────────────────────────────┤
 *   │ MAIN (rails + chat — phase-agnostic)  │  ← GameBoard always renders
 *   │   left rail │ chat │ right rail       │     here, lobbyMode toggle
 *   ├──────────────────────────────────────┤
 *   │ TOOLBAR (phase-specific, optional)    │  ← start/ready (lobby) /
 *   │ - lobby: 開始遊戲 / 準備好了           │     QuestTeamToolbar /
 *   │ - voting/quest: VotePanel / QuestPanel│     VotePanel / QuestPanel
 *   │ - ended: nothing (auto return to lobby)│
 *   └──────────────────────────────────────┘
 *
 * Edward verbatim: 「準備房間 跟 遊戲房間 應該要可以共用 (版圖配置幾乎一模一樣,
 * 除了最頂端的設定區到開始遊戲這塊可以拿掉外 其他都可以完全相同)」+「遊戲結束的
 * 『返回房間』其實有點多餘」— 結算後 5 秒自動回 lobby，不需要專屬按鈕。
 */
export default function RoomPage(): JSX.Element {
  const { t } = useTranslation(['game', 'common']);
  const { t: tp } = useTranslation(PRACTICE_NS);
  // 網站「與機器人練習」: ended practice rooms show the bot decision review;
  // this remembers which room the player switched to the table view for.
  const [practiceBoardFor, setPracticeBoardFor] = useState<string | null>(null);
  // 雙人瓦：這一組的狀態（再來一局要邀請碼）、對方不見了的通知。
  const duoState = useDuoStore((s) => s.state);
  const duoPartner = useDuoStore((s) => s.partner);
  // 寬視窗將操作列放在中欄，保留側欄完整高度；手機維持底部操作。action panels (隊長選人 / 投票 / 任務) go under the
  // center column (GameBoard `centerFooter`), so the player rails keep the full
  // height and all 10 cards fit; phones keep them full-width at the bottom.
  const panelsInCenter = useMediaQuery(WIDE_BOARD_QUERY);
  const {
    room,
    currentPlayer,
    setGameState,
    addToast,
    isSpectator,
    socketStatus,
  } = useGameStore();

  // ─── Lobby-only state ───────────────────────────────────────────────
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [showPasswordInput, setShowPasswordInput] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [timedOut, setTimedOut] = useState(false);
  const [showMoreRules, setShowMoreRules] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ─── Game-only state ────────────────────────────────────────────────
  const [isVoting, setIsVoting] = useState(false);
  const [selectedTarget, setSelectedTarget] = useState<string | null>(null);
  const [isAssassinating, setIsAssassinating] = useState(false);
  const [showRoleReveal, setShowRoleReveal] = useState(true);
  const prevRoomState = useRef<string | null>(null);
  // `null` = unlimited thinking time; only a MISSING config means 1x
  // (`?? 1` turned null into 1, so unlimited rooms showed a countdown).
  const rawTimerMultiplier = room?.timerConfig?.multiplier;
  const timerMultiplier = rawTimerMultiplier === undefined ? 1 : rawTimerMultiplier;
  const isUnlimitedTimer = timerMultiplier === null;
  const teamSelectBase = isUnlimitedTimer ? 0 : Math.round(TEAM_SELECT_BASE * (timerMultiplier as number));
  const assassinBase = isUnlimitedTimer ? 0 : Math.round(ASSASSIN_BASE * (timerMultiplier as number));
  const [assassinTimer, setAssassinTimer] = useState(assassinBase);
  const [teamSelectTimer, setTeamSelectTimer] = useState(teamSelectBase);
  const [loyalView, setLoyalView] = useState(false);
  const [selectedTeamIds, setSelectedTeamIds] = useState<Set<string>>(new Set());
  // Edward 2026-04-26 17:05: 牌譜全展 toggle. true => 主畫面 (rails+chat) 整個被
  // FullScoresheetLayout 替換, 不顯 10 個 PlayerCard. 點頂端 ClipboardList icon
  // 切換. Phase 變化時不自動重置 — 由玩家自主控制.
  //
  // Edward 2026-04-27 #192 試行 mode: 玩家可「釘住」牌譜全展為 GamePage 主 layout
  // (預設 expanded + lobby→voting 不自動 collapse). localStorage 持久化, opt-in,
  // 默認 OFF. 釘住按鈕在頂端 toolbar (ClipboardList 旁), 用 Pin/PinOff icon. 一鍵
  // 進入試行模式後, 每場 game 開始時自動 expand; 解除釘住即回 #229 一次性 toggle
  // 行為. Default 不破 — 沒釘住時與當前 ship 完全一致.
  const TRIAL_KEY = 'avalon:scoresheetTrialPinned';
  const [scoresheetTrialPinned, setScoresheetTrialPinnedState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(TRIAL_KEY) === '1';
    } catch {
      return false;
    }
  });
  const setScoresheetTrialPinned = (next: boolean): void => {
    setScoresheetTrialPinnedState(next);
    try {
      if (next) localStorage.setItem(TRIAL_KEY, '1');
      else localStorage.removeItem(TRIAL_KEY);
    } catch {
      // localStorage unavailable (privacy mode) — silently degrade to in-memory only
    }
  };
  // 試行模式下, scoresheet 預設展開. 玩家仍可單擊 ClipboardList 暫時 collapse,
  // 但下一場開始 (lobby→voting) 會再次 auto-expand (見 effect 下方).
  const [scoresheetExpanded, setScoresheetExpanded] = useState(scoresheetTrialPinned);
  const prevVoteHistoryLen = useRef(0);
  const prevQuestHistoryLen = useRef(0);

  // Lobby connection timeout
  useEffect(() => {
    if (room) {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
      setTimedOut(false);
      return;
    }
    timerRef.current = setTimeout(() => setTimedOut(true), LOBBY_TIMEOUT_MS);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [room]);

  // Browser notification permission
  useEffect(() => {
    requestNotificationPermission();
  }, []);

  // A different room (「再練一局」 opens a new practice room without passing
  // through the lobby): reset every per-game UI state, as the lobby → voting
  // transition below does for a rematch. Otherwise the previous game's
  // assassination pick kept every target button disabled.
  const prevRoomId = useRef<string | null>(null);
  useEffect(() => {
    const id = room?.id ?? null;
    if (id === null) {
      // Left / between rooms: the next room counts as a fresh start.
      prevRoomState.current = null;
      return;
    }
    if (prevRoomId.current !== null && prevRoomId.current !== id) {
      setShowRoleReveal(true);
      setIsVoting(false);
      setIsAssassinating(false);
      setSelectedTarget(null);
      setSelectedTeamIds(new Set());
      setScoresheetExpanded(scoresheetTrialPinned);
      prevRoomState.current = null;
    }
    prevRoomId.current = id;
  }, [room?.id]);

  // Show role reveal each time game starts (lobby → voting transition)
  useEffect(() => {
    if (!room) return;
    if (prevRoomState.current === 'lobby' && room.state === 'voting') {
      setShowRoleReveal(true);
      setIsVoting(false);
      setIsAssassinating(false);
      setSelectedTarget(null);
      // Edward 2026-04-26 19:31 spec 29: when a new round starts, collapse any
      // lingering「看牌譜」full-screen overlay from the lobby so players land
      // on the live board, not the previous game's replay.
      //
      // Edward 2026-04-27 #192 試行 mode: 釘住模式下反過來 — 新場開始時 auto-expand
      // 牌譜為主 layout (玩家明示 opt-in, 預期就是要這樣).
      setScoresheetExpanded(scoresheetTrialPinned);
    }
    if (prevRoomState.current === null && room.state !== 'lobby') {
      setShowRoleReveal(true);
    }
    prevRoomState.current = room.state;
  }, [room?.state]);

  // Team-select countdown
  useEffect(() => {
    if (!room || room.state !== 'voting' || room.questTeam.length > 0) return;
    if (isUnlimitedTimer) {
      setTeamSelectTimer(0);
      return;
    }
    setTeamSelectTimer(teamSelectBase);
    const interval = setInterval(() => {
      setTeamSelectTimer(t => Math.max(0, t - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [room?.state, room?.questTeam?.length, room?.leaderIndex, isUnlimitedTimer, teamSelectBase]);

  // Assassination countdown
  useEffect(() => {
    if (!room || room.state !== 'discussion') return;
    if (isUnlimitedTimer) {
      setAssassinTimer(0);
      return;
    }
    setAssassinTimer(assassinBase);
    const interval = setInterval(() => {
      setAssassinTimer(t => Math.max(0, t - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [room?.state, isUnlimitedTimer, assassinBase]);

  // Reset isVoting once server confirms
  useEffect(() => {
    if (!room || !currentPlayer) return;
    if (room.votes[currentPlayer.id] !== undefined) {
      setIsVoting(false);
    }
  }, [room?.votes]);

  // Reset leader's selected-team picks on phase change
  useEffect(() => {
    if (!room) return;
    if (room.state !== 'voting' || room.questTeam.length > 0) {
      setSelectedTeamIds(new Set());
    }
  }, [room?.state, room?.questTeam?.length, room?.leaderIndex, room?.currentRound]);

  // Audio cues for vote / quest history
  useEffect(() => {
    if (!room) return;
    const len = room.voteHistory.length;
    if (len > prevVoteHistoryLen.current && len > 0) {
      const latest = room.voteHistory[len - 1];
      audioService.playSound(latest.approved ? 'approval' : 'rejection');
    }
    prevVoteHistoryLen.current = len;
  }, [room?.voteHistory?.length]);

  useEffect(() => {
    if (!room) return;
    const len = room.questHistory.length;
    if (len > prevQuestHistoryLen.current && len > 0) {
      const latest = room.questHistory[len - 1];
      audioService.playSound(latest.result === 'success' ? 'quest-success' : 'quest-fail');
    }
    prevQuestHistoryLen.current = len;
  }, [room?.questHistory?.length]);

  // Edward 2026-04-26 19:31 spec 26-28「結束直接回 lobby (砍返回通知)」: drop
  // the 8-second wait — Edward verbatim「結束就是回到 lobby 頁面 只是依然可以
  // 看牌譜 & 看到系統訊息紀錄」. Switch happens in 1.2s (just enough to let the
  //「正義/邪惡方獲勝」system-chat line + final scoresheet update visually
  // settle before the layout transitions). Lobby retains the previous game's
  // chat history + scoresheet via the「看牌譜」toggle (spec 29).
  useEffect(() => {
    if (!room || room.state !== 'ended') return;
    const id = window.setTimeout(() => {
      // Only flip GameState; room.state stays 'ended' until server transitions.
      // GameState='lobby' lets the layout treat the room as the waiting page
      // (settings + start/ready) so the host can spin up the next round.
      setGameState('lobby');
    }, 1200);
    return () => window.clearTimeout(id);
  }, [room?.state, setGameState]);

  if (!room || !currentPlayer) {
    return (
      // Edward 2026-04-27 PWA status-bar fix: pt-safe so 連線中... 與離線
      // toast 不被手機 status bar (notch + signal/clock/battery) 蓋住。
      <div className="flex flex-col items-center justify-center min-h-screen gap-4 text-white pt-safe">
        {timedOut ? (
          <>
            <p className="text-red-400 font-semibold">
              {tx('連線逾時，請重新整理再試。')}
            </p>
            <button
              onClick={() => { addToast(tx('已返回首頁'), 'info'); setGameState('home'); }}
              className="flex items-center gap-2 bg-gray-700 hover:bg-gray-600 text-white font-bold py-2 px-6 rounded-lg transition-colors"
            >
              <ArrowLeft size={16} />
              {tx('返回首頁')}
            </button>
          </>
        ) : (
          <>
            <div className="inline-block animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-blue-400" />
            <p>{tx('連線中...')}</p>
            <button
              onClick={() => setGameState('home')}
              className="mt-2 text-sm text-gray-500 hover:text-gray-300 transition-colors underline"
            >
              {tx('取消')}
            </button>
          </>
        )}
      </div>
    );
  }

  // ─── Derived state shared by lobby + game phases ─────────────────────
  const isLobbyPhase = room.state === 'lobby';
  const isGameplayPhase =
    room.state === 'voting' ||
    room.state === 'quest' ||
    room.state === 'lady_of_the_lake' ||
    room.state === 'discussion';
  const isEndedPhase = room.state === 'ended';
  const isPractice = isPracticeRoomId(room.id);
  // 雙人瓦（站長 2026-12-03）：也是練習房，另外有「對方不見了」的選項和「再來一局（同樣的陣容）」。
  const isDuo = isDuoRoomId(room.id);
  const showPracticeReview = isPractice && isEndedPhase && practiceBoardFor !== room.id;

  const playerList = Object.values(room.players);
  const playerIds = Object.keys(room.players);
  const isHost = room.host === currentPlayer.id;
  const canStart = playerList.length >= 5;
  const readyIds = room.readyPlayerIds ?? [];
  const isReady = readyIds.includes(currentPlayer.id);
  const humanPlayers = playerList.filter(p => !p.isBot && p.id !== room.host);
  const readyCount = humanPlayers.filter(p => readyIds.includes(p.id)).length;
  const shortCode = room.id.slice(0, 8).toUpperCase();

  // Lobby preview config (5..10 players)
  const previewPlayerCount = Math.min(Math.max(playerList.length, 5), 10);
  const previewConfig = AVALON_CONFIG[previewPlayerCount];
  const is9Variant = previewPlayerCount === 9
    && (room.roleOptions as unknown as Record<string, string>)?.variant9Player === 'oberonMandatory';

  const previewQuestSizes: number[] = (() => {
    if (!previewConfig) return [];
    const sizes = is9Variant ? [4, 3, 4, 5, 5] : [...previewConfig.questTeams];
    if (room.roleOptions?.swapR1R2 && sizes.length >= 2) {
      const t = sizes[0]; sizes[0] = sizes[1]; sizes[1] = t;
    }
    return sizes;
  })();

  const activeRolesSet: Set<string> = (() => {
    const set = new Set<string>();
    if (!previewConfig) return set;
    let baseRoster: string[];
    if (is9Variant) {
      baseRoster = ['merlin', 'percival', 'loyal', 'loyal', 'loyal',
                    'assassin', 'morgana', 'mordred', 'oberon'];
    } else {
      baseRoster = (previewConfig.roles as unknown as string[]).slice();
      const is9StandardWithOberon = previewPlayerCount === 9
        && Boolean(room.roleOptions?.oberon);
      if (is9StandardWithOberon) {
        const loyalIdx = baseRoster.indexOf('loyal');
        if (loyalIdx !== -1) baseRoster[loyalIdx] = 'oberon';
      }
    }
    for (const r of baseRoster) {
      if (r === 'percival' && !room.roleOptions?.percival) continue;
      if (r === 'morgana'  && !room.roleOptions?.morgana)  continue;
      if (r === 'oberon'   && !room.roleOptions?.oberon && !is9Variant) continue;
      if (r === 'mordred'  && !room.roleOptions?.mordred)  continue;
      set.add(r);
    }
    return set;
  })();

  const handleToggleRole = (key: string) => {
    if (!room.roleOptions) return;
    const opts = (room.roleOptions as unknown) as Record<string, boolean>;
    const newVal = !opts[key];
    const info = ROLE_OPTION_INFO[key];
    const updates: Record<string, boolean> = { [key]: newVal };
    if (info.paired) updates[info.paired] = newVal;
    setRoleOptions(room.id, updates);
  };

  const handleToggleAdvanced = (key: string) => {
    if (!room.roleOptions) return;
    const opts = (room.roleOptions as unknown) as Record<string, unknown>;
    const newVal = !opts[key];
    setRoleOptions(room.id, { [key]: newVal });
  };

  const handleSelectAdvanced = (key: string, value: string) => {
    setRoleOptions(room.id, { [key]: value });
  };

  const ladyFieldUndefined = typeof ((room.roleOptions as unknown) as Record<string, unknown>)?.ladyOfTheLake === 'undefined';
  const ladyDefaultOn = ladyFieldUndefined && playerList.length >= 7;
  const ladyChecked = ladyFieldUndefined
    ? ladyDefaultOn
    : Boolean(room.roleOptions?.ladyOfTheLake);

  const handleCopyRoomId = () => {
    navigator.clipboard.writeText(shortCode).then(() => {
      setCopied('code');
      setTimeout(() => setCopied(null), 2000);
    });
  };

  const handleCopyLink = () => {
    const link = `${window.location.origin}/?room=${shortCode}`;
    navigator.clipboard.writeText(link).then(() => {
      setCopied('link');
      setTimeout(() => setCopied(null), 2000);
    });
  };

  // ─── Game phase handlers ────────────────────────────────────────────
  const leaderId = playerIds[room.leaderIndex % playerIds.length];
  const isCurrentPlayerLeader = currentPlayer.id === leaderId;
  const teamSelected = room.questTeam.length > 0;
  const config = AVALON_CONFIG[playerIds.length];

  const handleVote = (approve: boolean): void => {
    if (isVoting) return;
    setIsVoting(true);
    submitVote(room.id, currentPlayer.id, approve);
    setTimeout(() => setIsVoting(false), 3000);
  };

  const expectedTeamSize = config?.questTeams[room.currentRound - 1] ?? 0;
  const handleSeatClick = (playerId: string): void => {
    setSelectedTeamIds(prev => {
      const next = new Set(prev);
      if (next.has(playerId)) {
        next.delete(playerId);
      } else if (next.size < expectedTeamSize) {
        next.add(playerId);
      }
      return next;
    });
  };
  const clearSelectedTeam = (): void => setSelectedTeamIds(new Set());
  const isLeaderPicking =
    room.state === 'voting' && !teamSelected && isCurrentPlayerLeader && !isSpectator;

  const handleAssassinate = (targetId: string): void => {
    if (isAssassinating) return;
    setSelectedTarget(targetId);
    setIsAssassinating(true);
    submitAssassination(room.id, currentPlayer.id, targetId);
    setTimeout(() => setIsAssassinating(false), 3000);
  };

  const alreadyVoted = room.votes[currentPlayer.id] !== undefined;
  void alreadyVoted;
  const isOnQuestTeam = room.questTeam.includes(currentPlayer.id);
  const isAssassin = currentPlayer.role === 'assassin';
  const isLadyHolder = room.ladyOfTheLakeHolder === currentPlayer.id;
  const lastLadyRecord = (room.ladyOfTheLakeHistory ?? [])[
    (room.ladyOfTheLakeHistory?.length ?? 0) - 1
  ];
  const isRecentLadyDeclarer =
    !!lastLadyRecord
    && lastLadyRecord.round === room.currentRound
    && lastLadyRecord.holderId === currentPlayer.id;

  type ActionBanner = { msg: string; color: string } | null;
  const actionBanner: ActionBanner =
    room.state === 'voting' && !teamSelected && isCurrentPlayerLeader
      ? { msg: t('game:action.leaderTurn'), color: 'border-amber-500 bg-amber-900/30 text-amber-200' }
      : room.state === 'quest' && isOnQuestTeam
      ? { msg: t('game:action.questTurn'), color: 'border-blue-500 bg-blue-900/30 text-blue-200' }
      : room.state === 'lady_of_the_lake' && isLadyHolder
      ? { msg: t('game:action.ladyTurn'), color: 'border-blue-500 bg-blue-900/30 text-blue-200' }
      : room.state === 'discussion' && isAssassin
      ? { msg: t('game:action.assassinTurn'), color: 'border-red-500 bg-red-900/30 text-red-200' }
      : null;

  const teamVotePhaseSticky =
    room.state === 'voting' && teamSelected && !isSpectator;
  const questPhaseSticky = room.state === 'quest' && !isSpectator;

  // Edward 2026-04-27 08:01 ROOT-FIX「投票上方仍有大黑塊」(已多次 patch 仍復發):
  // 真因不是 padding 數值對不齊 — 是架構錯誤. 三個 sticky panel 原本都是
  // `position: fixed bottom-0` + `max-h-[30dvh] overflow-y-auto`. fixed 把它們
  // 從 normal flow 抽出, 父層必須用 `pb` 預留空間. BUT panel 的實際高度由內容
  // 決定 (e.g. 18dvh), max-h 只是上限. 父層 `pb-[30dvh]` 死預留 = 30 - 18
  // = 12dvh 的 gradient bg 露出 = "黑塊感". 永遠 patch 不掉, 因為內容大小變動.
  //
  // 真正解: 把 panel 拉回 normal flex flow (改 `relative w-full flex-none`).
  // 父層 RoomPage 用 flex column 排版, panel 自己用實際高度佔位, 沒有 magic
  // number, 不再有 gap. `pb-safe` (iOS 底部安全區) 仍透過 panel 內 padding 保留.
  // 此處保留 `hasStickyToolbar` 以供其他邏輯 (例如 scoresheetExpanded) 參考,
  // 但不再用來計算 padding-bottom.
  const hasStickyToolbar = isLeaderPicking || teamVotePhaseSticky || questPhaseSticky;

  // Per-table-size board watermark — 5..10 only; null falls back to lobby preview size.
  const tableCountForBoard = isLobbyPhase
    ? Math.max(playerList.length, room.maxPlayers, 5)
    : playerIds.length;
  const boardImageUrl = getBoardImage(tableCountForBoard);

  // ─── Lobby-mode per-player overlay (kick X + ready badge) ───────────
  const renderLobbyOverlay = (player: Player, _seatIndex: number, _side: 'left' | 'right') => {
    const isMe = player.id === currentPlayer.id;
    const isHostBadge = player.id === room.host;
    return (
      <>
        {/* 準備勾勾置中，與右上角踢人按鈕分開。 */}
        {!player.isBot && !isHostBadge && (
          <span className={`absolute top-1 ${panelsInCenter ? 'left-1/2 -translate-x-1/2' : 'left-9 sm:left-11'} text-[8px] sm:text-[10px] px-1 py-0.5 rounded-full font-bold border z-30 ${
            readyIds.includes(player.id)
              ? 'bg-blue-900/70 border-blue-500 text-blue-200'
              : 'bg-gray-800/70 border-gray-600 text-gray-500'
          }`}>
            {readyIds.includes(player.id) ? '✓' : '…'}
          </span>
        )}
        {isHost && !isMe && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              if (player.isBot) removeBot(room.id, player.id);
              else kickPlayer(room.id, player.id);
            }}
            className="absolute -top-1 -right-1 p-0.5 bg-red-900/80 hover:bg-red-800 border border-red-500 text-red-100 hover:text-white rounded-full transition-colors z-40 shadow-md"
            title={player.isBot ? tx('移除機器人') : tx`踢出 ${player.name}`}
            aria-label={player.isBot ? tx`移除機器人 ${player.name}` : tx`踢出 ${player.name}`}
          >
            <X size={11} />
          </button>
        )}
      </>
    );
  };

  // ─── Phase-specific TOP SECTION ──────────────────────────────────────
  const lobbyTopSection = (
    <>
      {/* Header row — host name + tags + room code + add AI + leave + lock */}
      <div className="relative z-10 shrink-0 flex items-center justify-between gap-1 px-2 py-1 text-[clamp(0.5rem,1.7vw,0.65rem)]">
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-yellow-900/30 border border-yellow-700/60 text-yellow-200 font-semibold whitespace-nowrap min-w-0 truncate">
          <span className="hidden sm:inline">{tx('房主：')}</span>
          <span className="truncate">{room.players[room.host]?.name ?? '—'}</span>
        </span>

        <div className="flex items-center gap-1 flex-nowrap shrink-0">
          {(room.casual || playerList.some(p => p.isBot)) && (
            <span
              className="inline-flex items-center px-1 py-0.5 rounded-full text-[clamp(0.5rem,1.5vw,0.62rem)] font-semibold bg-amber-900/40 border border-amber-600 text-amber-200 whitespace-nowrap"
              title={tx('此局不計入戰績統計')}
            >
              {room.casual ? tx('娛樂') : tx('含 AI')}
            </span>
          )}
          <div className="inline-flex items-center gap-0.5 bg-avalon-card/50 border border-gray-600 rounded px-1 py-0.5 whitespace-nowrap">
            <span className="text-[clamp(0.65rem,2vw,0.85rem)] font-mono font-bold text-yellow-400 tracking-wider">
              {shortCode.slice(0, 4)}
            </span>
            <button onClick={handleCopyRoomId} className="text-gray-300 hover:text-white" title={tx('複製代碼')}>
              {copied === 'code' ? <Check size={11} className="text-blue-400" /> : <Copy size={11} />}
            </button>
            <button onClick={handleCopyLink} className="text-blue-300 hover:text-blue-100 ml-0.5 border-l border-gray-700 pl-1" title={tx('複製邀請連結')}>
              {copied === 'link' ? <Check size={11} className="text-amber-400" /> : <Link size={11} />}
            </button>
          </div>

          {isHost && room.state === 'lobby' && playerList.length < room.maxPlayers && (
            <KnightAddBotButton roomId={room.id} />
          )}

          <button
            type="button"
            onClick={() => {
              if (isHost) {
                const otherHumans = playerList.filter(p => !p.isBot && p.id !== currentPlayer.id).length;
                const msg = otherHumans > 0 ? tx('確定離開房間？') : tx('確定離開？房間將解散。');
                if (!window.confirm(msg)) return;
              }
              leaveRoom(room.id);
            }}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[clamp(0.5rem,1.5vw,0.62rem)] font-semibold bg-gray-800/40 border-gray-700 text-gray-300 hover:bg-red-900/30 hover:border-red-700 hover:text-red-300 transition-colors whitespace-nowrap"
            title={tx('離開房間')}
            data-testid="lobby-leave-button"
          >
            <LogOut size={9} />
            {tx('離房')}
          </button>

          {isHost && (
            <button
              onClick={() => {
                if (room.isPrivate) setRoomPassword(room.id, null);
                else setShowPasswordInput(v => !v);
              }}
              className={`inline-flex items-center gap-0.5 text-[clamp(0.5rem,1.5vw,0.62rem)] px-1 py-0.5 rounded border transition-colors whitespace-nowrap ${
                room.isPrivate
                  ? 'bg-yellow-900/40 border-yellow-600 text-yellow-300 hover:bg-yellow-900/60'
                  : 'bg-gray-800/40 border-gray-700 text-gray-400 hover:border-gray-500 hover:text-white'
              }`}
              data-testid="lobby-password-toggle"
            >
              {room.isPrivate ? <><Lock size={9} /> {tx('鎖')}</> : <><Unlock size={9} /> {tx('公')}</>}
            </button>
          )}
        </div>
      </div>

      {isHost && showPasswordInput && !room.isPrivate && (
        <div className="relative z-10 shrink-0 flex items-center gap-2 max-w-sm px-2 pb-1">
          <input
            type="password"
            placeholder={tx('設定密碼')}
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && newPassword.trim()) {
                setRoomPassword(room.id, newPassword.trim());
                setNewPassword('');
                setShowPasswordInput(false);
              }
            }}
            className="flex-1 bg-gray-800 border border-gray-600 rounded px-2 py-0.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-yellow-500"
          />
          <button
            onClick={() => {
              if (newPassword.trim()) {
                setRoomPassword(room.id, newPassword.trim());
                setNewPassword('');
                setShowPasswordInput(false);
              }
            }}
            className="px-2 py-0.5 bg-yellow-600 hover:bg-yellow-700 text-white text-xs rounded transition-colors"
          >
            {tx('確認')}
          </button>
        </div>
      )}

      {/* Settings strip (special roles, lake, timer, quest sizes, role chips, more rules) */}
      {previewConfig && (
        <div className="relative z-10 shrink-0 px-2 py-0.5 space-y-0.5 border-y border-gray-800/60 bg-black/20">
          {isHost && (
            <div className="flex flex-nowrap items-center gap-0.5 overflow-x-auto">
              <span className="text-[clamp(0.5rem,1.5vw,0.62rem)] uppercase tracking-wider text-gray-500 font-semibold mr-0.5 shrink-0">{tx('角色')}</span>
              {(Object.keys(ROLE_OPTION_INFO) as (keyof typeof ROLE_OPTION_INFO)[])
                .filter(k => k !== 'morgana')
                .map(key => {
                  const info = ROLE_OPTION_INFO[key];
                  const enabled = Boolean(((room.roleOptions as unknown) as Record<string, boolean>)?.[key]);
                  return (
                    <button
                      key={key}
                      onClick={() => handleToggleRole(key)}
                      className={`min-w-fit px-1.5 py-0.5 rounded border text-[clamp(0.6rem,1.8vw,0.75rem)] font-semibold transition-all shrink-0 whitespace-nowrap ${
                        enabled
                          ? 'bg-amber-900/40 border-amber-500 text-amber-200 shadow-sm shadow-amber-500/30'
                          : 'bg-gray-800/30 border-transparent text-gray-500 opacity-50 hover:opacity-80 hover:border-gray-600'
                      }`}
                      aria-pressed={enabled}
                      title={info.description}
                    >
                      {info.label}
                    </button>
                  );
                })}
            </div>
          )}

          <div className="flex flex-nowrap items-center gap-2 text-[clamp(0.6rem,1.8vw,0.75rem)] overflow-x-auto">
            <label className="inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap">
              <input
                type="checkbox"
                checked={ladyChecked}
                onChange={() => setRoleOptions(room.id, { ladyOfTheLake: !ladyChecked })}
                disabled={!isHost}
                className="w-3 h-3 accent-cyan-500"
              />
              <span className="text-gray-300 font-semibold">{tx('湖')}</span>
            </label>
            {ladyChecked && playerList.length >= 7 && isHost && (
              <select
                value={(room.roleOptions as unknown as Record<string, string>)?.ladyStart ?? 'seat0'}
                onChange={e => handleSelectAdvanced('ladyStart', e.target.value)}
                className="bg-gray-900 border border-gray-600 rounded px-1 py-0.5 text-[clamp(0.5rem,1.5vw,0.62rem)] text-white focus:outline-none focus:border-cyan-500 shrink-0"
              >
                <option value="seat0">{tx('隊長右')}</option>
                <option value="random">{tx('隨機起始')}</option>
                {Array.from({ length: playerList.length }, (_, i) => (
                  <option key={i + 1} value={`seat${i + 1}`}>{i + 1}</option>
                ))}
              </select>
            )}

            <div className="inline-flex items-center gap-0.5 shrink-0 whitespace-nowrap">
              <Clock size={10} className="text-blue-400" />
              {isHost && room.state === 'lobby' ? (
                <select
                  value={room.timerConfig?.multiplier === null ? 'null' : String(room.timerConfig?.multiplier ?? 1)}
                  onChange={(e) => {
                    const v = e.target.value;
                    const next: TimerMultiplier = v === 'null' ? null : (Number(v) as TimerMultiplier);
                    setTimerMultiplier(room.id, next);
                  }}
                  className="bg-gray-900 border border-gray-600 rounded px-1 py-0.5 text-[clamp(0.5rem,1.5vw,0.62rem)] text-white focus:outline-none focus:border-amber-500"
                  data-testid="lobby-thinking-time-select"
                >
                  {TIMER_MULTIPLIER_OPTIONS.map(opt => (
                    <option
                      key={opt.value === null ? 'null' : String(opt.value)}
                      value={opt.value === null ? 'null' : String(opt.value)}
                    >
                      {timerOptionLabel(opt)}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-gray-300 font-semibold">{timerLabel(room.timerConfig?.multiplier)}</span>
              )}
            </div>
          </div>

          {previewQuestSizes.length > 0 && (
            <div className="flex flex-nowrap items-center gap-1 text-[clamp(0.5rem,1.5vw,0.62rem)] overflow-x-auto">
              <span className="uppercase tracking-wider text-gray-500 font-semibold mr-0.5 shrink-0">{tx('任務')}</span>
              {previewQuestSizes.map((sz, i) => (
                <span
                  key={i}
                  className="px-1 py-0.5 rounded font-semibold border bg-gray-800/40 border-gray-700 text-gray-300 whitespace-nowrap shrink-0"
                >
                  {tx`第 ${i + 1} 局 ${sz} 人`}
                </span>
              ))}
              {room.roleOptions?.swapR1R2 && (
                <span className="text-amber-400 ml-0.5 whitespace-nowrap shrink-0">{tx('·第 1、2 局對調')}</span>
              )}
              {is9Variant && (
                <span className="text-amber-400 ml-0.5 whitespace-nowrap shrink-0">{tx('·奧伯倫')}</span>
              )}
            </div>
          )}

          <div className="flex flex-nowrap items-center gap-1 text-[clamp(0.5rem,1.5vw,0.62rem)] overflow-x-auto">
            <span className="uppercase tracking-wider text-gray-500 font-semibold mr-0.5 shrink-0">{tx('配置')}</span>
            {ALL_ROLES_FOR_CHIPS.map(role => {
              const isActive = activeRolesSet.has(role);
              const isGood = GOOD_ROLES.has(role);
              const baseColor = isGood
                ? 'bg-blue-900/40 border-blue-600 text-blue-200'
                : 'bg-red-900/40 border-red-600 text-red-200';
              return (
                <span
                  key={role}
                  className={`px-1 py-0.5 rounded font-semibold border whitespace-nowrap transition-all shrink-0 ${
                    isActive ? `${baseColor} shadow-sm` : 'bg-gray-800/30 border-transparent text-gray-500 opacity-50'
                  }`}
                  title={isActive ? tx`${ROLE_LABEL[role]} · 該局會出現` : tx`${ROLE_LABEL[role]} · 該局不會出現`}
                >
                  {ROLE_LABEL[role] ?? role}
                </span>
              );
            })}
          </div>

          {isHost && (
            <button
              type="button"
              onClick={() => setShowMoreRules(v => !v)}
              className="w-full flex items-center justify-between bg-gray-800/40 border border-gray-700 rounded px-2 py-0.5 text-[clamp(0.5rem,1.5vw,0.62rem)] font-bold text-gray-400 hover:border-gray-500 hover:text-white transition-colors"
              aria-expanded={showMoreRules}
              aria-controls="lobby-more-rules"
            >
              <span>{tx('更多規則')}</span>
              {showMoreRules ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            </button>
          )}

          {isHost && showMoreRules && (
            <div id="lobby-more-rules" className="space-y-1 pt-1">
              <label className="flex items-center justify-between bg-gray-800/40 border border-gray-700 rounded px-2 py-1 cursor-pointer">
                <div className="flex-1 pr-2 min-w-0">
                  <div className="text-[clamp(0.6rem,1.8vw,0.75rem)] font-bold text-white">{tx('第 1、2 局人數對調')}</div>
                  <p className="text-[9px] text-gray-500 leading-tight truncate">{tx('交換第 1、2 局任務人數')}</p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(room.roleOptions?.swapR1R2)}
                  onChange={() => handleToggleAdvanced('swapR1R2')}
                  className="w-3.5 h-3.5 accent-amber-500 shrink-0"
                />
              </label>

              <label className="flex items-center justify-between bg-gray-800/40 border border-gray-700 rounded px-2 py-1 cursor-pointer">
                <div className="flex-1 pr-2 min-w-0">
                  <div className="text-[clamp(0.6rem,1.8vw,0.75rem)] font-bold text-white">{tx('奧伯倫必出失敗')}</div>
                  <p className="text-[9px] text-gray-500 leading-tight truncate">{tx('奧伯倫強制投失敗票')}</p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean((room.roleOptions as unknown as Record<string, boolean>)?.oberonAlwaysFail)}
                  onChange={() => handleToggleAdvanced('oberonAlwaysFail')}
                  className="w-3.5 h-3.5 accent-amber-500 shrink-0"
                />
              </label>

              {playerList.length === 9 && (
                <div className="bg-gray-800/40 border border-gray-700 rounded px-2 py-1 space-y-1">
                  <div>
                    <p className="text-[clamp(0.6rem,1.8vw,0.75rem)] font-bold text-white mb-0.5">{tx('9 人局變體')}</p>
                    <select
                      value={(room.roleOptions as unknown as Record<string, string>)?.variant9Player ?? 'standard'}
                      onChange={e => handleSelectAdvanced('variant9Player', e.target.value)}
                      className="w-full bg-gray-900 border border-gray-600 rounded px-1.5 py-0.5 text-[clamp(0.5rem,1.5vw,0.62rem)] text-white focus:outline-none focus:border-amber-500"
                    >
                      <option value="standard">{tx('標準 (6 好 3 壞)')}</option>
                      <option value="oberonMandatory">{tx('奧伯倫強制 (5 好 4 壞)')}</option>
                    </select>
                  </div>

                  {(() => {
                    const v9 = (room.roleOptions as unknown as Record<string, string>)?.variant9Player;
                    const v9Enabled = v9 === 'oberonMandatory';
                    const v9Opt2 = Boolean((room.roleOptions as unknown as Record<string, boolean>)?.variant9Option2);
                    return (
                      <label
                        className={`flex items-center justify-between bg-gray-900/60 border rounded px-2 py-0.5 ${
                          v9Enabled ? 'cursor-pointer border-gray-600' : 'cursor-not-allowed border-gray-800 opacity-50'
                        }`}
                      >
                        <div className="flex-1 pr-2 min-w-0">
                          <div className="text-[clamp(0.6rem,1.8vw,0.75rem)] font-bold text-white">{tx('保護局反轉')}</div>
                          <p className="text-[9px] text-gray-500 leading-tight truncate">{tx('第 1/2/3/5 局 1 失敗 = 任務失敗')}</p>
                        </div>
                        <input
                          type="checkbox"
                          checked={v9Enabled && v9Opt2}
                          disabled={!v9Enabled}
                          onChange={() => {
                            if (!v9Enabled) return;
                            handleToggleAdvanced('variant9Option2');
                          }}
                          className="w-3.5 h-3.5 accent-amber-500 shrink-0"
                        />
                      </label>
                    );
                  })()}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/*
        Edward 2026-04-26 19:31 spec 29「Lobby 加『看牌譜』按鈕」: only render
        when the room retains history from a previous game (voteHistory or
        questHistory non-empty). Click → flip `scoresheetExpanded` so the main
        area swaps GameBoard for FullScoresheetLayout (same toggle game phase
        uses). Re-click hides it. Disabled-look fallback when there's nothing
        to review (fresh lobby) — we just don't render it at all so newcomers
        aren't confused by a button that opens an empty replay.
      */}
      {(room.voteHistory.length > 0 || room.questHistory.length > 0) && (
        <div className="relative z-10 shrink-0 px-2 pb-1">
          <button
            type="button"
            onClick={() => setScoresheetExpanded(v => !v)}
            data-testid="lobby-btn-scoresheet-toggle"
            aria-pressed={scoresheetExpanded}
            className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg border text-[clamp(0.6rem,1.8vw,0.75rem)] font-semibold transition-colors ${
              scoresheetExpanded
                ? 'bg-emerald-700/40 border-emerald-500 text-emerald-100 hover:bg-emerald-700/60'
                : 'bg-slate-800/60 border-slate-600 text-slate-200 hover:bg-slate-700/60 hover:border-slate-500'
            }`}
          >
            <ClipboardList size={12} />
            {scoresheetExpanded ? tx('收回牌譜') : tx('看牌譜')}
          </button>
        </div>
      )}

      {/* Start / Ready bar */}
      <div className="relative z-10 shrink-0 px-2 py-1">
        {isHost ? (
          <div className="space-y-0.5">
            {humanPlayers.length > 0 && (
              <div className={`text-[clamp(0.5rem,1.5vw,0.62rem)] text-center py-0.5 rounded border ${
                readyCount === humanPlayers.length
                  ? 'bg-blue-900/30 border-blue-700 text-blue-300'
                  : 'bg-gray-800/30 border-gray-700 text-gray-400'
              }`}>
                {readyCount === humanPlayers.length
                  ? tx`✓ 全部已準備（${readyCount}/${humanPlayers.length}）`
                  : tx`${readyCount}/${humanPlayers.length} 位玩家已準備`}
              </div>
            )}
            <button
              onClick={() => startGame(room.id)}
              disabled={!canStart}
              className={`w-full font-bold py-1.5 px-3 rounded-lg text-[clamp(0.75rem,2.2vw,0.9rem)] transition-all flex items-center justify-center gap-2 ${
                canStart
                  ? 'bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white shadow-lg hover:shadow-amber-500/30'
                  : 'bg-gray-700 text-gray-500 cursor-not-allowed'
              }`}
            >
              <Play size={14} />
              {tx('開始遊戲')}
              {!canStart && (
                <span className="text-[clamp(0.5rem,1.5vw,0.62rem)] opacity-80">{tx`（還需 ${5 - playerList.length} 人）`}</span>
              )}
            </button>
          </div>
        ) : (
          <button
            onClick={() => toggleReady(room.id, currentPlayer.id)}
            className={`w-full font-bold py-1.5 px-3 rounded-lg text-[clamp(0.75rem,2.2vw,0.9rem)] transition-all flex items-center justify-center gap-2 border-2 ${
              isReady
                ? 'bg-blue-900/50 border-blue-500 text-blue-300 hover:bg-red-900/30 hover:border-red-600 hover:text-red-300'
                : 'bg-gray-800/50 border-gray-600 text-gray-300 hover:bg-blue-900/30 hover:border-blue-600 hover:text-blue-300'
            }`}
          >
            {isReady ? tx('✓ 已準備（點擊取消）') : tx('準備好了')}
          </button>
        )}
      </div>
    </>
  );

  // 寬視窗將輪到你的提示放在中欄，避免側欄隨回合縮放。
  const actionBannerInCenter = panelsInCenter && !scoresheetExpanded;
  const actionBannerEl = (
    <AnimatePresence>
      {actionBanner && (
        <motion.div
          key={actionBanner.msg}
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          className={`relative z-10 shrink-0 ${actionBannerInCenter ? '' : 'mx-3 mt-1'} flex items-center gap-2 border rounded-lg px-3 py-1.5 text-[11px] sm:text-xs font-semibold ${actionBanner.color}`}
        >
          <Bell size={14} className="flex-shrink-0" />
          {actionBanner.msg}
        </motion.div>
      )}
    </AnimatePresence>
  );

  const gameTopSection = (
    <>
      <AnimatePresence>
        {(socketStatus === 'reconnecting' || socketStatus === 'disconnected') && (
          <motion.div
            key="reconnect-banner"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className={`relative z-10 shrink-0 flex items-center gap-2 mx-3 mt-2 rounded-xl px-4 py-2 text-[11px] sm:text-xs font-semibold ${
              socketStatus === 'reconnecting'
                ? 'bg-yellow-900/60 border border-yellow-600 text-yellow-200'
                : 'bg-red-900/60 border border-red-600 text-red-200'
            }`}
          >
            {socketStatus === 'reconnecting' ? (
              <><Loader2 size={16} className="animate-spin flex-shrink-0" />{t('game:connection.reconnecting')}</>
            ) : (
              <><WifiOff size={16} className="flex-shrink-0" />{t('game:connection.disconnected')}</>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {isPractice && (
        <div
          data-testid="practice-banner"
          className="relative z-10 shrink-0 flex items-center justify-between gap-2 mx-3 mt-2 rounded-lg border border-emerald-600/60 bg-emerald-950/50 px-3 py-1 text-[10px] sm:text-[11px] text-emerald-100"
        >
          <span className="inline-flex items-center gap-1 min-w-0"><Bot size={12} className="shrink-0" /><span className="truncate">{isDuo ? tx('雙人瓦・不計戰績') : tp('banner')}</span></span>
          <button
            type="button"
            onClick={() => { if (window.confirm(isDuo && !isEndedPhase ? tx('確定離開這局雙人瓦？（對方可以讓百科代打你的座位）') : tp('leaveConfirm'))) leaveRoom(room.id); }}
            className="shrink-0 rounded border border-emerald-700 px-2 py-0.5 text-emerald-200 hover:bg-emerald-900/60"
          >
            {isDuo ? tx('離開這局') : tp('leave')}
          </button>
        </div>
      )}

      {isDuo && duoPartner && duoPartner.roomId === room.id && !isEndedPhase && (duoPartner.state === 'away' || duoPartner.state === 'left') && (
        <div
          data-testid="duo-partner-banner"
          role="alert"
          className="relative z-10 shrink-0 mx-3 mt-2 rounded-lg border border-amber-600/70 bg-amber-950/60 px-3 py-1.5 text-[11px] sm:text-xs text-amber-100"
        >
          <p>{duoPartner.state === 'left'
            ? tx`對方（${displaySeatNumber(duoPartner.seat)}家）離開了。可以等他回來，或：`
            : tx`對方（${displaySeatNumber(duoPartner.seat)}家）斷線了。可以等他回來，或：`}</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <button
              type="button"
              data-testid="duo-takeover"
              onClick={() => { takeoverDuo(room.id).catch((err: unknown) => addToast(actionErrorText(err), 'error')); }}
              className="rounded border border-amber-500 bg-amber-600/80 px-2 py-0.5 font-bold text-black hover:bg-amber-500"
            >
              {tx('讓 AI騎士_百科 代打他的座位')}
            </button>
            <button
              type="button"
              data-testid="duo-abandon"
              onClick={() => {
                if (!window.confirm(tx('結束這一局？（沒有結果，不算進對戰紀錄）'))) return;
                abandonDuo(room.id).catch((err: unknown) => addToast(actionErrorText(err), 'error'));
              }}
              className="rounded border border-zinc-500 bg-zinc-800 px-2 py-0.5 font-semibold text-zinc-100 hover:bg-zinc-700"
            >
              {tx('結束這局')}
            </button>
          </div>
        </div>
      )}

      {isSpectator && (
        <div className="relative z-10 shrink-0 flex items-center justify-between mx-3 mt-2 bg-slate-800/40 border border-slate-600 rounded-xl px-4 py-1.5">
          <span className="text-slate-300 text-[11px] sm:text-xs font-semibold">{t('game:spectator.bannerTitle')}</span>
          <button
            onClick={() => leaveSpectate(room.id)}
            className="text-[10px] sm:text-[11px] text-slate-400 hover:text-white border border-slate-600 hover:border-white px-3 py-0.5 rounded-lg transition-colors"
          >
            {t('game:spectator.leave')}
          </button>
        </div>
      )}

      {/* Edward 2026-04-26 17:03 compact 2-row top header (mockup
          screenshots/avalon_top_compact_2026-04-26_1703.png):
            Row 1: R1-R5 任務軌 (mission circles only, 結果用藍紅圓圈整個蓋)
            Row 2: 否決: 4 灰格 + ⏰ 倒數 + 眼睛 + 牌譜 (右側)
          砍掉舊「Row1=否決+眼睛 / Row2=mission」分離 + 中間空白 — 對齊 Edward
          「上方排版太佔空間」原則.
          寬視窗的行動提示移至中欄。 */}
      <div className="relative z-10 shrink-0">
        {/* Row 1 — mission circles */}
        <div className="px-3 pt-2">
          <MissionTrack room={room} variant="mission-only" />
        </div>

        {/* Row 2 — 否決 + countdown + eye + 牌譜 */}
        <div
          className={`flex items-center justify-between gap-2 px-3 ${
            panelsInCenter
              ? 'absolute inset-x-0 top-1/2 -translate-y-1/2 pt-2 pointer-events-none [&>*]:pointer-events-auto'
              : 'pt-1.5'
          }`}
        >
          <div className={`${panelsInCenter ? '' : 'flex-1'} min-w-0 flex items-center gap-2`}>
            <MissionTrack room={room} variant="rejection-only" />
            {room.state === 'voting' && room.questTeam.length === 0 && !isUnlimitedTimer && (
              <span
                className={`inline-flex items-center gap-1 text-[10px] sm:text-[11px] px-1.5 py-0.5 rounded-full font-semibold border ${
                  teamSelectTimer < 20
                    ? 'bg-red-900/60 text-red-300 border-red-800'
                    : 'bg-gray-800/60 text-gray-400 border-gray-700'
                }`}
              >
                <Clock size={10} />
                {teamSelectTimer}s
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <button
              onClick={() => setLoyalView(v => !v)}
              title={loyalView ? t('game:header.loyalViewOff') : t('game:header.loyalViewOn')}
              aria-label={loyalView ? t('game:header.loyalViewOff') : t('game:header.loyalViewOn')}
              aria-pressed={loyalView}
              className={`flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full transition-colors border ${
                loyalView
                  ? 'bg-yellow-500/30 hover:bg-yellow-500/50 border-yellow-400 text-yellow-200 shadow-md shadow-yellow-400/30'
                  : 'bg-blue-900/40 hover:bg-blue-800/70 border-blue-700/60 text-blue-300'
              }`}
            >
              <Eye size={14} />
            </button>
            {/* Edward 2026-04-26 17:05 牌譜 toggle — 點開後主畫面整個替換為
                FullScoresheetLayout (砍 PlayerCardGrid + ChatPanel), 再點收回. */}
            <button
              onClick={() => setScoresheetExpanded(v => !v)}
              title={scoresheetExpanded ? t('game:scoresheet.collapse') : t('game:scoresheet.expand')}
              aria-label={scoresheetExpanded ? t('game:scoresheet.collapse') : t('game:scoresheet.expand')}
              aria-pressed={scoresheetExpanded}
              data-testid="game-btn-scoresheet-toggle"
              className={`flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full transition-colors border ${
                scoresheetExpanded
                  ? 'bg-emerald-500/30 hover:bg-emerald-500/50 border-emerald-400 text-emerald-200'
                  : 'bg-slate-800/60 hover:bg-slate-700 border-slate-600 text-slate-300'
              }`}
            >
              <ClipboardList size={14} />
            </button>
            {/* Edward 2026-04-27 #192 試行 mode 釘住按鈕 — 一鍵讓牌譜全展變 GamePage
                主 layout (持久化 localStorage). 釘住後新場開始 auto-expand. 解除即
                回 #229 一次性 toggle 行為. 預設 OFF, 不破默認. */}
            <button
              onClick={() => {
                const next = !scoresheetTrialPinned;
                setScoresheetTrialPinned(next);
                setScoresheetExpanded(next);
              }}
              title={scoresheetTrialPinned ? tx('取消釘住牌譜（試行模式）') : tx('釘住牌譜為主畫面（試行模式）')}
              aria-label={scoresheetTrialPinned ? tx('取消釘住牌譜') : tx('釘住牌譜為主畫面')}
              aria-pressed={scoresheetTrialPinned}
              data-testid="game-btn-scoresheet-pin"
              className={`flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full transition-colors border ${
                scoresheetTrialPinned
                  ? 'bg-amber-500/30 hover:bg-amber-500/50 border-amber-400 text-amber-200'
                  : 'bg-slate-800/60 hover:bg-slate-700 border-slate-600 text-slate-300'
              }`}
            >
              {scoresheetTrialPinned ? <Pin size={14} /> : <PinOff size={14} />}
            </button>
          </div>
        </div>
      </div>

      {!actionBannerInCenter && actionBannerEl}
    </>
  );

  // Edward 2026-04-25 23:39「ended → 上面應該是拿來放牌譜紀錄」: ended phase keeps the
  // gameplay top section (rejection chip + mission circles) so players can
  // review the full scoresheet before the auto-return countdown sweeps them
  // back to the lobby waiting room. No actionBanner (no live actor).
  // Edward 2026-04-26 17:03+17:05: compact 2-row + 牌譜 toggle 對齊 gameTopSection.
  const endedTopSection = (
    <>
      <div className="relative z-10 shrink-0 px-3 pt-2">
        <MissionTrack room={room} variant="mission-only" />
      </div>
      <div className="relative z-10 shrink-0 flex items-center justify-between gap-2 px-3 pt-1.5">
        <div className="flex-1 min-w-0">
          <MissionTrack room={room} variant="rejection-only" />
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            onClick={() => setScoresheetExpanded(v => !v)}
            title={scoresheetExpanded ? tx('收回牌譜') : tx('展開牌譜')}
            aria-label={scoresheetExpanded ? tx('收回牌譜') : tx('展開牌譜')}
            aria-pressed={scoresheetExpanded}
            data-testid="game-btn-scoresheet-toggle-ended"
            className={`flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full transition-colors border ${
              scoresheetExpanded
                ? 'bg-emerald-500/30 hover:bg-emerald-500/50 border-emerald-400 text-emerald-200'
                : 'bg-slate-800/60 hover:bg-slate-700 border-slate-600 text-slate-300'
            }`}
          >
            <ClipboardList size={14} />
          </button>
          {/* Edward 2026-04-27 #192 試行 mode pin — ended phase 也提供, 對齊
              gameTopSection. */}
          <button
            onClick={() => {
              const next = !scoresheetTrialPinned;
              setScoresheetTrialPinned(next);
              setScoresheetExpanded(next);
            }}
            title={scoresheetTrialPinned ? tx('取消釘住牌譜（試行模式）') : tx('釘住牌譜為主畫面（試行模式）')}
            aria-label={scoresheetTrialPinned ? tx('取消釘住牌譜') : tx('釘住牌譜為主畫面')}
            aria-pressed={scoresheetTrialPinned}
            data-testid="game-btn-scoresheet-pin-ended"
            className={`flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full transition-colors border ${
              scoresheetTrialPinned
                ? 'bg-amber-500/30 hover:bg-amber-500/50 border-amber-400 text-amber-200'
                : 'bg-slate-800/60 hover:bg-slate-700 border-slate-600 text-slate-300'
            }`}
          >
            {scoresheetTrialPinned ? <Pin size={14} /> : <PinOff size={14} />}
          </button>
        </div>
      </div>
    </>
  );

  // 網站「與機器人練習」ended view: mission track + review/table toggle +
  // 「再練一局」/「回練習設定」 (no lobby, no rematch — each game is a new room).
  // Leaving lands on the practice setup page (socket.ts 'game:left-room').
  const leavePracticeToHome = (): void => {
    try {
      leaveRoom(room.id);
    } catch {
      useGameStore.getState().setRoom(null);
      setGameState('practice');
    }
  };
  const practiceEndedTopSection = (
    <>
      <div className="relative z-10 shrink-0 px-3 pt-2">
        <MissionTrack room={room} variant="mission-only" />
      </div>
      <div className="relative z-10 shrink-0 flex flex-wrap items-center gap-1.5 px-3 pt-1.5 text-[11px] sm:text-xs">
        <button
          type="button"
          onClick={() => {
            // 「看牌桌」 always lands on the table, even with the scoresheet pinned.
            if (showPracticeReview) setScoresheetExpanded(false);
            setPracticeBoardFor(showPracticeReview ? room.id : null);
          }}
          data-testid="practice-toggle-view"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-600 bg-slate-800/60 px-2.5 py-1 font-semibold text-slate-100 hover:bg-slate-700/60"
        >
          {showPracticeReview ? <LayoutGrid size={13} /> : <ListChecks size={13} />}
          {showPracticeReview ? tp('viewBoard') : tp('viewReview')}
        </button>
        {/* 牌譜 toggle (the normal ended header's ClipboardList, which the
            practice header replaces). From the review it opens the scoresheet. */}
        <button
          type="button"
          onClick={() => {
            if (showPracticeReview) {
              setPracticeBoardFor(room.id);
              setScoresheetExpanded(true);
            } else {
              setScoresheetExpanded(v => !v);
            }
          }}
          aria-pressed={!showPracticeReview && scoresheetExpanded}
          data-testid="practice-toggle-scoresheet"
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-semibold ${
            !showPracticeReview && scoresheetExpanded
              ? 'border-emerald-400 bg-emerald-500/30 text-emerald-100 hover:bg-emerald-500/50'
              : 'border-slate-600 bg-slate-800/60 text-slate-100 hover:bg-slate-700/60'
          }`}
        >
          <ClipboardList size={13} />
          {!showPracticeReview && scoresheetExpanded ? tp('hideScoresheet') : tp('viewScoresheet')}
        </button>
        {isDuo ? (
          duoState?.you === 'host' && duoState.roomId === room.id ? (
            <button
              type="button"
              onClick={() => { startDuo(duoState.code).catch((err: unknown) => addToast(actionErrorText(err), 'error')); }}
              data-testid="duo-again"
              className="inline-flex items-center gap-1 rounded-lg border border-violet-400 bg-violet-600/80 px-2.5 py-1 font-bold text-white hover:bg-violet-500"
            >
              <RotateCcw size={13} />{tx('再來一局（同樣的陣容）')}
            </button>
          ) : (
            <span data-testid="duo-wait-host" className="inline-flex items-center rounded-lg border border-zinc-700 px-2.5 py-1 text-zinc-300">
              {duoState?.roomId === room.id ? tx('等開邀請的人開下一局') : tx('雙人瓦已經關掉了')}
            </span>
          )
        ) : (
          <button
            type="button"
            onClick={() => { void startPractice(usePracticeStore.getState().lastOptions, (error) => tp('createFailed', { error })); }}
            data-testid="practice-again"
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500 bg-emerald-600/80 px-2.5 py-1 font-bold text-white hover:bg-emerald-500"
          >
            <RotateCcw size={13} />{tp('again')}
          </button>
        )}
        <button
          type="button"
          onClick={leavePracticeToHome}
          data-testid="practice-home"
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-600 bg-zinc-800/60 px-2.5 py-1 font-semibold text-zinc-200 hover:bg-zinc-700/60"
        >
          <Home size={13} />{isDuo ? tx('回雙人瓦') : tp('home')}
        </button>
      </div>
    </>
  );

  // ─── Center column phase panel (gameplay only) ──────────────────────
  // Edward 2026-04-26 18:30-18:31 spec 7「砍遊戲資訊方塊 (只用對話紀錄)」+
  // spec 6「本次任務隊伍 chip」: 砍 teamSelected 後的 yellow「本次任務隊伍: ...」
  // 方框 — 同樣資訊從 ChatPanel 合成的「系統: R-A, L: TEAM」直接讀更精簡 + chronological.
  // 也砍 voting 階段非隊長路徑的 redundant timer chip (頂端 row2 已有 teamSelectTimer,
  // 對齊 spec 9). 留 leader-only banner (有 instructional 動作提示).
  const gameCenterPanel = (
    <>
      {room.state === 'voting' && !isSpectator && !teamSelected && isCurrentPlayerLeader && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-avalon-card/50 border-2 border-amber-500 rounded-lg p-4 sm:p-5 text-center space-y-2"
        >
          <h2 className="text-base sm:text-lg font-bold text-amber-200">
            {t('game:teamSelect.youAreLeaderBanner')}
          </h2>
          <p className="text-xs sm:text-[13px] text-amber-100">
            {t('game:teamSelect.youAreLeaderInstruction', { count: expectedTeamSize })}
          </p>
        </motion.div>
      )}

      {room.state === 'lady_of_the_lake' && !isSpectator && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-avalon-card/50 border-2 border-blue-600 rounded-lg p-3 sm:p-4 space-y-3"
        >
          <motion.img
            key="lake-header"
            src={LAKE_IMAGE}
            alt=""
            aria-hidden="true"
            initial={{ scale: 0.7, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 280, damping: 20 }}
            className="mx-auto w-14 h-14 sm:w-20 sm:h-20 object-cover rounded-full border-2 border-cyan-400/70 shadow-lg shadow-cyan-500/30 drop-shadow-xl"
            draggable={false}
          />
          {isRecentLadyDeclarer && room.ladyOfTheLakeResult ? (
            <div className="text-center space-y-2">
              <h2 className="text-base sm:text-xl font-bold text-blue-400">{t('game:lady.title')}</h2>
              <p className="text-[11px] sm:text-xs text-gray-300">
                <Trans
                  i18nKey="game:lady.targetTeamLabel"
                  values={{
                    name: room.ladyOfTheLakeTarget
                      ? displaySeatNumber(seatOf(room.ladyOfTheLakeTarget, room.players))
                      : '',
                  }}
                  components={{ target: <span className="font-bold text-white" /> }}
                />
              </p>
              <div className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm sm:text-lg font-bold border-2 ${
                room.ladyOfTheLakeResult === 'good'
                  ? 'bg-blue-900/40 border-blue-500 text-blue-300'
                  : 'bg-red-900/40 border-red-500 text-red-300'
              }`}>
                <CampDisc team={room.ladyOfTheLakeResult === 'good' ? 'good' : 'evil'} className="w-4 h-4 sm:w-5 sm:h-5" />
                {room.ladyOfTheLakeResult === 'good' ? t('game:lady.resultGood') : t('game:lady.resultEvil')}
              </div>

              {lastLadyRecord?.declared ? (
                <div className="pt-1">
                  <p className="text-amber-300 text-[11px] sm:text-xs font-semibold">
                    {t('game:lady.declared', {
                      claim: lastLadyRecord.declaredClaim === 'good'
                        ? t('game:lady.declareGood')
                        : t('game:lady.declareEvil'),
                    })}
                  </p>
                </div>
              ) : (
                <div className="space-y-2 pt-1">
                  <p className="text-[10px] sm:text-[11px] text-gray-400 uppercase tracking-wider font-semibold">
                    {t('game:lady.declareTitle')}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => declareLakeResult(room.id, 'good')}
                      className="py-2 px-3 rounded-lg border-2 bg-blue-900/30 border-blue-600 text-blue-200 hover:bg-blue-800/60 font-semibold text-xs sm:text-[13px] transition-all"
                    >
                      {t('game:lady.declareGood')}
                    </button>
                    <button
                      onClick={() => declareLakeResult(room.id, 'evil')}
                      className="py-2 px-3 rounded-lg border-2 bg-red-900/30 border-red-600 text-red-200 hover:bg-red-800/60 font-semibold text-xs sm:text-[13px] transition-all"
                    >
                      {t('game:lady.declareEvil')}
                    </button>
                  </div>
                  <p className="text-[10px] sm:text-[11px] text-gray-500">{t('game:lady.declareKeepPrivate')}</p>
                  <button
                    onClick={() => skipLakeDeclaration(room.id)}
                    className="mt-1 py-1.5 px-3 rounded-lg border border-gray-600 text-gray-300 hover:bg-gray-700/40 text-[11px] sm:text-xs font-medium transition-all"
                  >
                    {t('game:lady.skipDeclaration')}
                  </button>
                </div>
              )}
            </div>
          ) : isLadyHolder && !room.ladyOfTheLakeTarget ? (
            <>
              <div className="text-center">
                <h2 className="text-base sm:text-xl font-bold text-blue-400">{t('game:lady.title')}</h2>
                <p className="text-xs sm:text-sm text-gray-300 mt-1">{t('game:lady.pickTitle')}</p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {Object.values(room.players)
                  .filter(p => p.id !== currentPlayer.id && !(room.ladyOfTheLakeUsed ?? []).includes(p.id))
                  .map((player) => (
                    <button
                      key={player.id}
                      onClick={() => submitLadyOfTheLake(room.id, currentPlayer.id, player.id)}
                      className="py-2 px-3 rounded-lg border-2 transition-all font-semibold text-xs sm:text-[13px] bg-blue-900/30 border-blue-600 text-white hover:bg-blue-800/60"
                    >
                      {displaySeatNumber(seatOf(player.id, room.players))}
                    </button>
                  ))}
              </div>
            </>
          ) : (
            <div className="text-center space-y-2">
              <h2 className="text-base sm:text-xl font-bold text-blue-400">{t('game:lady.title')}</h2>
              <p className="text-[11px] sm:text-xs text-gray-300">
                <Trans
                  i18nKey="game:lady.waitingDesc"
                  values={{
                    name: room.ladyOfTheLakeHolder
                      ? displaySeatNumber(seatOf(room.ladyOfTheLakeHolder, room.players))
                      : '',
                  }}
                  components={{ holder: <span className="text-blue-400 font-bold" /> }}
                />
              </p>
            </div>
          )}
        </motion.div>
      )}

      {isSpectator && (room.state === 'voting' || room.state === 'quest' || room.state === 'lady_of_the_lake' || room.state === 'discussion') && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="bg-avalon-card/30 border border-slate-700/50 rounded-xl p-3 text-center"
        >
          <p className="text-slate-400 text-[11px] sm:text-xs">
            {room.state === 'voting' && t('game:spectator.hintVoting')}
            {room.state === 'quest' && t('game:spectator.hintQuest')}
            {room.state === 'lady_of_the_lake' && t('game:spectator.hintLady')}
            {room.state === 'discussion' && t('game:spectator.hintDiscussion')}
          </p>
        </motion.div>
      )}

      {room.state === 'discussion' && !isSpectator && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-avalon-card/50 border-2 border-red-700 rounded-lg p-3 sm:p-4 space-y-3"
        >
          {room.questHistory.length > 0 && (
            <div className="bg-gray-800/40 border border-gray-700 rounded-xl p-2">
              <p className="text-[10px] sm:text-xs text-gray-500 mb-1 font-semibold uppercase tracking-wider">{t('game:assassin.questHistoryHeader')}</p>
              <div className="space-y-1">
                {room.questHistory.map(q => (
                  <div key={q.round} className="flex items-center gap-2 text-[11px] sm:text-xs">
                    <span className={`w-3.5 h-3.5 flex-shrink-0 flex items-center justify-center rounded-full font-bold ${q.result === 'success' ? 'bg-blue-600 text-white' : 'bg-red-600 text-white'}`}>
                      {q.result === 'success' ? '✓' : '✗'}
                    </span>
                    <span className="text-gray-400">{t('game:assassin.roundPrefix', { round: q.round })}</span>
                    <span className="text-gray-300 truncate">{formatTeamSeatsWithSeparator(q.team, room.players, listSep())}</span>
                    {q.result === 'fail' && q.failCount > 0 && <span className="text-red-400 ml-1">{t('game:assassin.failBadge', { count: q.failCount })}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {currentPlayer.role === 'assassin' ? (
            <>
              <div className="text-center">
                <h2 className="text-base sm:text-xl font-bold text-red-400 mb-1">{t('game:assassin.title')}</h2>
                <p className="text-[11px] sm:text-xs text-gray-300">{t('game:assassin.prompt')}</p>
                {isUnlimitedTimer ? (
                  <div className="inline-flex items-center gap-2 mt-2 px-3 py-1 rounded-full font-bold text-xs bg-blue-700 text-blue-100">
                    {t('game:teamSelect.unlimitedTimer')}
                  </div>
                ) : (
                  <div className={`inline-flex items-center gap-2 mt-2 px-3 py-1 rounded-full font-bold text-xs ${assassinTimer < 30 ? 'bg-red-600 text-white' : 'bg-gray-700 text-gray-300'}`}>
                    {t('game:teamSelect.timer', { seconds: assassinTimer })}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {/*
                  Edward 2026-04-26 19:31 spec 32「紅方刺殺不能選紅方陣營」:
                  filter out evil-team players so the assassin only sees the
                  legitimate (good-team) targets — server-side GameEngine.
                  submitAssassination also rejects evil targets as a defence
                  layer, but filtering here matches the「砍掉不可選的選項」
                  pattern used elsewhere (Lady picker hides used targets,
                  team-pick toolbar hides full slots).
                  The assassin sees their own team via the role-reveal modal
                  so this UI never accidentally exposes hidden alignment
                  (only the assassin reaches this branch — `currentPlayer.role
                  === 'assassin'` is the parent guard).
                */}
                {Object.values(room.players)
                  .filter(p => p.id !== currentPlayer.id && p.team !== 'evil')
                  .map((player) => (
                    <button
                      key={player.id}
                      onClick={() => handleAssassinate(player.id)}
                      disabled={isAssassinating || selectedTarget !== null}
                      className={`py-2 px-2 rounded-lg border-2 transition-all font-semibold text-xs sm:text-[13px] ${
                        selectedTarget === player.id
                          ? 'bg-red-600/40 border-red-400 text-white'
                          : 'bg-avalon-evil/30 border-red-600 text-white hover:bg-avalon-evil/60 disabled:opacity-50'
                      }`}
                    >
                      {displaySeatNumber(seatOf(player.id, room.players))}
                      {selectedTarget === player.id && ' ✓'}
                    </button>
                  ))}
              </div>
              {selectedTarget && (
                <p className="text-center text-gray-400 text-[10px] sm:text-xs">{t('game:assassin.selectedHint')}</p>
              )}
            </>
          ) : (
            <div className="text-center space-y-2">
              <h2 className="text-base sm:text-xl font-bold text-red-400">{t('game:assassin.discussionTitle')}</h2>
              <p className="text-[11px] sm:text-xs text-gray-300">{t('game:assassin.goodWonIntro')}</p>
              <p className="text-[11px] sm:text-xs text-gray-400">{t('game:assassin.pickingTarget')}</p>
              <div className="text-[10px] sm:text-[11px] text-yellow-500 bg-yellow-900/20 border border-yellow-700 rounded-lg p-2">
                {t('game:assassin.warning')}
              </div>
            </div>
          )}
        </motion.div>
      )}

      {/* Edward 2026-04-26 19:31 spec 26-28「結束直接回 lobby (砍返回通知)」:
          砍掉「8 秒後自動回到房間」hint — switch 已縮到 1.2s, 等同瞬切;
          winner 結果由 chat 的「系統: 正義/邪惡方獲勝」line 顯示, 不需中央
          冗餘公告. 留空 (這個 branch 整個變 null) 讓 ended phase 中央區乾淨,
          牌譜可由頂端 ClipboardList toggle 全展. */}
      {/* room.state === 'ended' — intentionally renders nothing here */}
    </>
  );

  // 派隊／投票／任務操作：寬視窗放中欄下方，手機放頁面底部。
  const stickyPanels = (
    <>
      <AnimatePresence>
        {isLeaderPicking && !scoresheetExpanded && (
          <QuestTeamToolbar
            key="quest-team-toolbar"
            room={room}
            selectedTeamIds={selectedTeamIds}
            onClear={clearSelectedTeam}
            isSubmitting={isVoting}
            timer={teamSelectTimer}
            timerTotal={teamSelectBase}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {teamVotePhaseSticky && !scoresheetExpanded && (
          <VotePanel
            key="vote-panel-sticky"
            room={room}
            currentPlayer={currentPlayer}
            onVote={handleVote}
            isLoading={isVoting}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {questPhaseSticky && !scoresheetExpanded && (
          <QuestPanel
            key="quest-panel-sticky"
            room={room}
            currentPlayer={currentPlayer}
          />
        )}
      </AnimatePresence>
    </>
  );

  return (
    // Edward 2026-04-27 PWA status-bar fix: pt-safe pushes the Lobby /
    // Game / Ended top section below the iOS / Android status bar (notch +
    // 電信/時間/電量) when the site is launched as a PWA via 加到桌面.
    // viewport-fit=cover + apple-mobile-web-app-status-bar-style=
    // black-translucent (index.html) make safe-area-inset-top non-zero on
    // notch devices so this kicks in only where needed; on desktop /
    // browser tabs the inset is 0 → no visual change.
    <div className="relative h-[100dvh] flex flex-col overflow-hidden bg-gradient-to-b from-avalon-dark to-black pt-safe">
      {boardImageUrl && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 bg-no-repeat bg-center bg-cover opacity-[0.08] sm:opacity-10 mix-blend-luminosity"
          style={{ backgroundImage: `url('${boardImageUrl}')` }}
        />
      )}

      {/* Role Reveal Modal — only during gameplay phases */}
      {!isLobbyPhase && !isEndedPhase && showRoleReveal && !isSpectator && (
        <RoleRevealModal
          room={room}
          currentPlayer={currentPlayer}
          onClose={() => setShowRoleReveal(false)}
        />
      )}

      {/* ────────── TOP SECTION (phase-specific) ────────── */}
      {isLobbyPhase && !panelsInCenter && lobbyTopSection}
      {isGameplayPhase && gameTopSection}
      {isEndedPhase && (isPractice ? practiceEndedTopSection : endedTopSection)}

      {/* ────────── PHASE-INFO BANNER (Edward 2026-04-26 spec 33) ──────────
          常駐 sticky 方塊顯當下動作; 不靠 chat 訊息驅動 (避 #25 lag), 直接從
          room.state + questTeam + votes + leader/lady 派生. 只在 gameplay phases
          render (lobby/ended 不顯). scoresheet 全展模式藏起 (專注 review). */}
      {isGameplayPhase && !scoresheetExpanded && <PhaseInfoBanner room={room} />}

      {/* ────────── MAIN: GameBoard with rails + chat (phase-agnostic) ──────────
          Edward 2026-04-27 08:01 ROOT-FIX: panels 改 `flex-none` 進 normal flow
          (見 hasStickyToolbar 上方註解), 主畫面只需 `flex-1 min-h-0`, 自動吃
          剩餘 viewport 空間. 不再 reserve `pb-[30dvh]` 死預留 = 不再有黑塊. */}
      <div
        className="relative z-10 flex-1 min-h-0 flex flex-col px-2 sm:px-3 pb-1"
      >
        {/* Edward 2026-04-26 17:05: 牌譜全展模式 — 點頂端 ClipboardList icon 後
            主畫面整個 (rails + chat + center panel) 替換為 FullScoresheetLayout.
            不顯 10 個 PlayerCard, 不顯 ChatPanel, 也不 reserve sticky toolbar
            空間.
            Edward 2026-04-26 19:31 spec 29: lobby phase 也支援 — 房間 state
            從 ended 切回 lobby 時 voteHistory / questHistory 仍保留, 玩家可
            review 上場牌譜後再準備下一局. lobby 會用上方專屬「看牌譜」按鈕
            觸發 (gameplay/ended 用頂端 ClipboardList icon). */}
        {showPracticeReview ? (
          <div className="flex-1 min-h-0 overflow-y-auto pt-2">
            <PracticeReviewPanel roomId={room.id} currentPlayerId={currentPlayer.id} room={room} />
          </div>
        ) : scoresheetExpanded && (room.voteHistory.length > 0 || room.questHistory.length > 0) ? (
          <div className="flex-1 min-h-0 overflow-y-auto">
            <FullScoresheetLayout room={room} currentPlayer={currentPlayer} />
          </div>
        ) : (
          <GameBoard
            room={room}
            currentPlayer={currentPlayer}
            isPicking={isLeaderPicking}
            selectedTeamIds={selectedTeamIds}
            onSeatClick={handleSeatClick}
            loyalView={loyalView}
            lobbyMode={isLobbyPhase}
            renderPlayerOverlay={isLobbyPhase ? renderLobbyOverlay : undefined}
            chatSlot={
              <ChatPanel roomId={room.id} currentPlayerId={currentPlayer.id} variant="inline" room={room} />
            }
            // Edward 2026-04-26 18:28 spec 3「game 下方牌譜砍 (#229 右上眼睛旁
            // 已有重複)」: 砍 CompactScoresheet — 同等 toggle 已在 gameTopSection
            // 的 ClipboardList icon (eye 旁) 提供, 點開後整個主畫面切到
            // FullScoresheetLayout. 留 chat panel 獨佔 center column 下半.
            scoresheetSlot={undefined}
            centerFooter={panelsInCenter ? stickyPanels : undefined}
          >
            {isLobbyPhase && panelsInCenter && lobbyTopSection}
            {isGameplayPhase && actionBannerInCenter && actionBannerEl}
            {(isGameplayPhase || isEndedPhase) && gameCenterPanel}
          </GameBoard>
        )}
      </div>

      {/* ────────── BOTTOM TOOLBAR (phase-specific sticky panels) ──────────
          Edward 2026-04-26 17:05: 牌譜全展時也藏 sticky toolbar — 對齊「主畫面
          整個替換」精神; 收回後 sticky 自然回來.
          寬視窗改由 GameBoard 的 centerFooter 顯示。 */}
      {!panelsInCenter && stickyPanels}
    </div>
  );
}
