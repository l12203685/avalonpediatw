import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { useGameStore, type GameState } from './store/gameStore';
import { usePracticeStore } from './store/practiceStore';
import { useDuoStore } from './store/duoStore';
import {
  initializeAuth,
  onAuthStateChange,
  extractOAuthTokenFromUrl,
  extractOAuthErrorFromUrl,
  stashLinkedProviderToken,
  consumeLinkedProviderToken,
} from './services/auth';
import { initializeSocket, disconnectSocket, getStoredToken } from './services/socket';
import { startGuestSession } from './services/siteSession';
import { startPageHistory } from './services/pageHistorySync';
import { connectFailure } from './utils/connectError';
import { pageOnlyState } from './utils/pageHistory';
import { startVersionCheck } from './services/versionCheck';
import { forceRefresh } from './utils/forceRefresh';
import SiteNav from './components/SiteNav';
import { hasSiteNav, lastSitePage } from './utils/siteNav';
import LoginPage from './pages/LoginPage';
import { describeGitHubLinkError } from './utils/githubAccount';
import { openCrosstabAnalysis } from './components/analysis/crosstab/crosstabLink';
import StartPage from './pages/StartPage';
import PlayPage from './pages/PlayPage';
import ContributePage from './pages/ContributePage';
import AiKnightsHub, { isAiKnightsState } from './components/aiKnights/AiKnightsHub';
import ToastContainer from './components/ToastContainer';
import { lazyPage } from './components/lazyPage';
import { submitError } from './services/api';
import { PUBLIC_STATS_STATES, parseStatsHash, type StatsLink } from './utils/statsLinks';
import { takeBoardReturn } from './utils/reports';
import { applySharedFilter } from './stats/sharedFilter';
import { isLegacyRecordsHash, recordsHash } from './utils/records';
import { tx } from './i18n/tx';
import { usePageLanguage } from './hooks/usePageLanguage';

// 首頁和登入頁跟著主程式；其他頁打開才載入。這裡不要改回靜態 import（tests/entry-size.test.mjs 會擋）。
const StreamsPage = lazyPage(() => import('./pages/StreamsPage'));
const RecordsPage = lazyPage(() => import('./pages/RecordsPage'));
const IdClaimPage = lazyPage(() => import('./pages/IdClaimPage'));
const RecordDrawPage = lazyPage(() => import('./pages/RecordDrawPage'));
const PracticePage = lazyPage(() => import('./pages/PracticePage'));
const AiGamesPage = lazyPage(() => import('./pages/AiGamesPage'));
const ReportsPage = lazyPage(() => import('./pages/ReportsPage'));
const RoomPage = lazyPage(() => import('./pages/RoomPage'));
const ForgotPasswordPage = lazyPage(() => import('./pages/ForgotPasswordPage'));
const ResetPasswordPage = lazyPage(() => import('./pages/ResetPasswordPage'));
const WikiPage = lazyPage(() => import('./pages/WikiPage'));
const ProfilePage = lazyPage(() => import('./pages/ProfilePage'));
const FriendsPage = lazyPage(() => import('./pages/FriendsPage'));
const AiStatsPage = lazyPage(() => import('./pages/AiStatsPage'));
const AiHistoryPage = lazyPage(() => import('./pages/AiHistoryPage'));
const AnalyticsPage = lazyPage(() => import('./pages/AnalyticsPage'));
const SettingsPage = lazyPage(() => import('./pages/SettingsPage'));
const PersonalStatsPage = lazyPage(() => import('./pages/PersonalStatsPage'));
const ReplayPage = lazyPage(() => import('./pages/ReplayPage'));
const ClaimsNewPage = lazyPage(() => import('./pages/ClaimsNewPage'));
const AdminClaimsPage = lazyPage(() => import('./pages/AdminClaimsPage'));
const AdminAdminsPage = lazyPage(() => import('./pages/AdminAdminsPage'));
const AdminImportPage = lazyPage(() => import('./pages/AdminImportPage'));
const HelpPage = lazyPage(() => import('./pages/HelpPage'));
const CollabPage = lazyPage(() => import('./pages/CollabPage'));
const ArenaPage = lazyPage(() => import('./pages/ArenaPage'));
const MyKnightPage = lazyPage(() => import('./pages/MyKnightPage'));
const ReplayQuizPage = lazyPage(() => import('./pages/ReplayQuizPage'));
const ConsoleMovedPage = lazyPage(() => import('./pages/ConsoleMovedPage'));

/** The page a public link (#wiki=…, #records=…, #stats …) opens; mirrors `open` in App's hash effect. */
function stateOfLink(link: StatsLink | null): GameState | null {
  if (!link) return null;
  switch (link.kind) {
    case 'player':
    case 'study':
    case 'crosstab':
      return 'analysis';
    case 'claim':
      return 'idClaim';
    case 'analysis':
    case 'streams':
    case 'help':
    case 'recordDraw':
    case 'practice':
    case 'aiGames':
    case 'reports':
    case 'aiHistory':
    case 'collab':
    case 'arena':
    case 'myKnight':
    case 'replayQuiz':
    case 'siteConsole':
    case 'start':
    case 'play':
    case 'contribute':
    case 'records':
      return link.kind;
    case 'wiki':
    case 'concepts':
      return 'wiki';
    default:
      return 'analytics';
  }
}

/** ?provider= 的值 → 顯示用的名字；不認得 → 空字串。 */
function oauthProviderLabel(provider: string): string {
  return provider === 'github'  ? 'GitHub'
       : provider === 'discord' ? 'Discord'
       : provider === 'line'    ? 'LINE'
       : provider === 'google'  ? 'Google'
       : '';
}

function App(): JSX.Element {
  const { t } = useTranslation();
  const { gameState, currentPlayer, socketStatus } = useGameStore();
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [newVersionAvailable, setNewVersionAvailable] = useState(false);
  // 2026-10-13 (players: 「統計要登入？」「看不到排行」): stats pages never wait for
  // the session. A #stats / #player=名字 link, or the button on the loading screen,
  // shows them right away; they also stay reachable when the guest session fails.
  const [statsFirst, setStatsFirst] = useState<boolean>(() => parseStatsHash(window.location.hash) !== null);
  // The store only switches pages in the effect below (after the first commit); until then show the linked page,
  // not lastSitePage(), so a visitor from a share link (#wiki=<id>) does not mount the stats page first.
  const [bootState, setBootState] = useState<GameState | null>(() => stateOfLink(parseStatsHash(window.location.hash)));
  // The link as opened, read during the first render: the stats page's hash sync (useFilterHashSync) runs its effect
  // before this component's effect and rewrites the hash to the current filter/cuts, which would drop a shared
  // #stats?f=…&c=… link before it is applied.
  const [initialHash] = useState<string>(() => window.location.hash);

  usePageLanguage();
  useEffect(() => {
    // 換頁記進瀏覽器歷史；要在打開連結之前掛上，連結那一頁才記得到（utils/pageHistory.ts）
    let linked = stateOfLink(parseStatsHash(initialHash));
    const pages = startPageHistory(
      (state) => (state === 'home' ? linked ?? lastSitePage() : state),
      (hash) => stateOfLink(parseStatsHash(hash)),
    );
    const open = (hash: string): void => {
      const link: StatsLink | null = parseStatsHash(hash);
      if (!link) return;
      setBootState(null); // the store now holds the linked page
      const store = useGameStore.getState();
      if (link.kind === 'player') store.openPlayerStats(link.name);
      else if (link.kind === 'claim') store.setGameState('idClaim');
      else if (link.kind === 'practice') {
        store.setGameState('practice');
        // #my-practice（=<局號>.<碼>）：打開「我的練習局」（那一局）。連結用完就從網址列拿掉（讀取碼不留在網址上）。
        if (link.log) usePracticeStore.getState().openHistory(link.log === true ? null : link.log);
        // #duo（=邀請碼）：練習頁的「雙人瓦」分頁（加入那一組）。
        if (link.duo) { usePracticeStore.getState().closeHistory(); useDuoStore.getState().openDuo(link.duo === true ? null : link.duo); }
      }
      else if (link.kind === 'crosstab') openCrosstabAnalysis();
      else if (link.kind === 'records') {
        store.setGameState('records');
        // 舊連結 #paipu… 換成 #records…（不留一筆舊網址的歷史紀錄）
        if (isLegacyRecordsHash(window.location.hash)) {
          try {
            window.history.replaceState(pageOnlyState(window.history.state), '', `${window.location.pathname}${window.location.search}${recordsHash(link.id ?? undefined)}`);
          } catch { /* ignore */ }
        }
      }
      else store.setGameState(stateOfLink(link) ?? 'analytics');
      setStatsFirst(true);
      // #study=… stays while that study is open (FeatureStudyReport reads it and clears it on close);
      // #records=<id> likewise while that game is open (RecordsPage)
      // #ai-games=<id> 同上（AiGamesPage 讀它、關閉時清掉）；#wiki=<id> 同上（WikiContent 讀它、關閉時清掉）
      // #concepts（=<id>）同上（觀念卡檢視讀它、換回心智圖／列表時清掉）
      // #draw（=<牌譜>）由 RecordDrawPage 讀、離開時清掉
      if (link.kind === 'study' || link.kind === 'concepts' || link.kind === 'recordDraw' || (link.kind === 'records' && link.id) || (link.kind === 'aiGames' && link.id) || (link.kind === 'wiki' && link.id)) return;
      // #stats?f=… (a shared filter) stays too: the filter bar keeps it in sync with the filter
      if (link.kind === 'stats' && (link.filter || link.preset || link.cuts)) {
        applySharedFilter(link);
        return;
      }
      // consumed: a later reload starts where the user is, not back on this link — unless the stats page has
      // already replaced it with the current filter/cuts (#stats?…), which should stay in the address bar
      if (link.kind === 'stats' && window.location.hash !== hash) return;
      try {
        window.history.replaceState(pageOnlyState(window.history.state), '', `${window.location.pathname}${window.location.search}`);
      } catch { /* ignore */ }
    };
    open(initialHash);
    linked = null; // 連結開過了：之後的 'home' 是上次自己選的頁面
    // newURL = the hash that was navigated to (the hash sync may already have rewritten location.hash)
    const onHash = (e: HashChangeEvent): void => {
      let hash = window.location.hash;
      try {
        hash = new URL(e.newURL).hash;
      } catch {
        // keep location.hash
      }
      if (!pages.handledPop(hash)) { open(hash); return; }
      // 上一頁回到帶篩選的數據頁（中間重新整理過，篩選已經不在記憶體裡）：照那一筆的網址再套用一次
      const link = parseStatsHash(hash);
      if (link?.kind === 'stats' && (link.filter || link.preset || link.cuts)) applySharedFilter(link);
    };
    window.addEventListener('hashchange', onHash);
    return (): void => {
      window.removeEventListener('hashchange', onHash);
      pages.stop();
    };
  }, [initialHash]);

  // Version check poller — detects a fresh server deploy and prompts the
  // user to refresh so they don't keep running against a stale JS bundle
  // (root cause of the intermittent xhr/ws errors Edward reported 2026-04-23).
  // Safe to start before login: the endpoint is unauthenticated.
  //
  // 2026-04-24 #cache-upgrade (hineko_20260424_1030): escalate toast to a
  // sticky banner so Edward doesn't miss it behind other toasts. Keep the
  // toast as a secondary signal for when the banner is hidden mid-game.
  useEffect(() => {
    startVersionCheck((_current, _latest) => {
      setNewVersionAvailable(true);
      const { addToast } = useGameStore.getState();
      addToast(t('connection.newVersionAvailable'), 'info');
    });
    // No teardown — this is a singleton and polls once a minute; a hot
    // reload replaces the module rather than leaking timers.
  }, [t]);

  // Hide the version banner mid-match so a fresh deploy doesn't yank focus
  // during voting / quest resolution. It re-appears once Edward returns to
  // the lobby.
  const bannerHiddenInGame =
    gameState === 'playing' || gameState === 'voting';
  const [versionBannerClosed, setVersionBannerClosed] = useState(false);
  const showNewVersionBanner = newVersionAvailable && !bannerHiddenInGame && !versionBannerClosed;

  // Global error capture — auto-report JS errors to server
  useEffect(() => {
    const handleError = (event: ErrorEvent): void => {
      const { gameState: gs } = useGameStore.getState();
      submitError({ message: event.message, stack: event.error?.stack, gameState: gs });
    };
    const handleUnhandled = (event: PromiseRejectionEvent): void => {
      const { gameState: gs } = useGameStore.getState();
      const msg = event.reason instanceof Error ? event.reason.message : String(event.reason);
      const stack = event.reason instanceof Error ? event.reason.stack : undefined;
      submitError({ message: `Unhandled: ${msg}`, stack, gameState: gs });
    };
    window.addEventListener('error', handleError);
    window.addEventListener('unhandledrejection', handleUnhandled);
    return () => {
      window.removeEventListener('error', handleError);
      window.removeEventListener('unhandledrejection', handleUnhandled);
    };
  }, []);

  useEffect(() => {
    // Phase B 新登入架構 (2026-04-23)：email 寄出的重設密碼連結格式為
    // `${FRONTEND_URL}/reset-password?token=xxxx`。SPA 本身沒 router，我們靠
    // window.location.pathname 判斷是否從該連結進入，是就把 gameState 切到
    // resetPassword；ResetPasswordPage 會從 search params 讀 token。Landing
    // 完成後把 pathname 清成 `/` 避免 reload 把 user 又打回同頁。
    if (window.location.pathname === '/reset-password') {
      const { setGameState } = useGameStore.getState();
      setGameState('resetPassword');
      // 保留 search（token）讓 ResetPasswordPage 讀，但把 path 清掉
      // ResetPasswordPage mount 後會自己 replaceState 清 query。
      window.history.replaceState(window.history.state, '', '/' + window.location.search + window.location.hash);
    }

    // 2026-04-24 LINE-bind landing fix：authed 用戶走 /auth/link/<provider> 成功後，
    // 後端會 302 到 `${FRONTEND_URL}?link_ok=1&provider=line`（以前是 /profile?...，
    // 但 SPA 無 client-side router → 落在 Home 看起來像「舊訪客頁面」）。這段在
    // mount 的最前面讀 query，flag 一筆 pendingLinkNotice 到 localStorage，等
    // socket init / Firebase auth 回來之後再由下一個 useEffect 撈出來 toast +
    // setGameState('settings')，把使用者帶回他原本按「綁定」那頁。
    // 登入失敗（?auth_error=...）：以前只有舊的登入頁會讀，現在進站直接當訪客、登入頁不會出現，錯誤就整個被吞掉
    // （站長 2026-12-02「我點登入後畫面沒有顯示我登入的狀態」）。先記下來，等訪客身分接上後跳一則提示。
    {
      const authError = extractOAuthErrorFromUrl();
      if (authError) {
        try {
          localStorage.setItem('pendingLinkNotice', JSON.stringify({ kind: 'auth_error', reason: authError }));
        } catch {
          // private mode / quota — no stash, user just won't see toast
        }
      }
    }
    {
      const params = new URLSearchParams(window.location.search);
      const linkOk     = params.get('link_ok');
      const linkMerged = params.get('link_merged');
      const linkError  = params.get('link_error');
      const linkProv   = params.get('provider') || '';
      // 訪客綁定 (oauth_token + link_merged) 由下面原本的 flow 接走；這裡只處理
      // 不帶 oauth_token 的 authed-bind callback（url 只有 link_* + provider）。
      const hasOauthToken = params.get('oauth_token') !== null;
      if (!hasOauthToken && (linkOk || linkMerged || linkError)) {
        const kind = linkError ? 'error' : linkMerged ? 'merged' : 'ok';
        const reason = linkError || '';
        try {
          localStorage.setItem('pendingLinkNotice', JSON.stringify({ kind, provider: linkProv, reason }));
        } catch {
          // private mode / quota — no stash, user just won't see toast
        }
        ['link_ok', 'link_merged', 'link_error', 'provider'].forEach(k => params.delete(k));
        const qs = params.toString();
        window.history.replaceState(window.history.state, '', `/${qs ? `?${qs}` : ''}${window.location.hash}`);
      }
    }

    // 處理 Discord / Line OAuth callback（URL 帶有 ?oauth_token=...）
    //
    // 2026-04-23 bind-name-sync (重建 orphan 01785fa8)：若 URL 帶 `?link_merged=1`
    // 代表訪客剛剛完成 Discord / Line 綁定，server 已經幫我們合併戰績並發了新的
    // 真帳號 JWT。直接接上 socket 有時會被 Firebase `onAuthStateChange` 或
    // guest_session cookie 搶先 race — 所以改走 stash → reload → 下一輪 mount
    // consume 的硬 reload 流程，確保所有 React state / zustand store / 舊 socket
    // 都重置，不會殘留 provider='guest'。
    const oauthResult = extractOAuthTokenFromUrl();
    if (oauthResult) {
      if (oauthResult.linkMerged) {
        // 訪客綁定 flow：stash 新 JWT → hard reload → 下一輪 mount consume 起 socket
        stashLinkedProviderToken(oauthResult.token);
        window.location.reload();
        return;
      }
      const { setGameState, addToast } = useGameStore.getState();
      const label = oauthProviderLabel(oauthResult.provider);
      initializeSocket(oauthResult.token)
        .then(() => {
          setIsAuthenticated(true);
          // 從留言板按登入的（BoardLoginPrompt）：登入完回留言板，草稿還在
          setGameState(takeBoardReturn() ? 'reports' : 'home');
          setIsLoading(false);
          // 登入成功要看得到（站長 2026-12-02）：右上角帳號鈕會換成名字，這裡再跳一則提示。
          addToast(label ? tx`已用 ${label} 登入` : tx('登入成功'), 'success');
        })
        .catch((error: unknown) => {
          if (connectFailure(error) === 'superseded') return;
          setIsLoading(false);
          addToast(label ? tx`${label} 登入完成，但連不上伺服器，請重新整理再試` : tx('登入完成，但連不上伺服器，請重新整理再試'), 'error');
        });
      return;
    }

    // Bind-name-sync reload 後，localStorage 裡會有 stash 的真帳號 JWT — 優先用它
    // 起 socket，繞過 guest cookie 續簽，provider='discord' / 'line' 乾淨寫入。
    const stashed = consumeLinkedProviderToken();
    if (stashed) {
      const { setGameState } = useGameStore.getState();
      initializeSocket(stashed)
        .then(() => { setGameState(takeBoardReturn() ? 'reports' : 'home'); setIsLoading(false); })
        .catch(() => { setIsLoading(false); });
      return;
    }

    // Initialize Firebase Auth
    initializeAuth();

    // 2026-04-26 Edward landing-route fix：清快取後重新整理直接進大廳，不再
    // 強制經 LoginPage。三層 fallback：
    //   1) Firebase user 存在 → 走原本 OAuth 流程
    //   2) 已 stored JWT → 用既有 token 起 socket（reload 後最常見路徑）
    //   3) 都沒有 → 試 /auth/guest/resume cookie 續簽 → 失敗就 mint 新訪客
    //      JWT (/auth/guest)，自動進大廳訪客模式（chip 顯「登入/綁定」）。
    //   4) 訪客 mint 失敗（後端離線）→ 才退回 LoginPage 顯示給使用者選擇。
    //
    // 大廳對訪客的限制（建立/加入房間 → AuthGateModal）已由 #177 / #196 wired，
    // 此修改只動 routing：從「強制登入」變「lazy 登入」。
    const ensureGuestSession = async (): Promise<void> => {
      // services/siteSession.ts：guest_session cookie 續簽（/auth/guest/resume）→ 失敗就 mint 新訪客 JWT
      // （名字沿用本機暫存的 avalon_player_name，沒有就 Guest_<6 位>）。「與機器人練習」頁的重試也走這裡。
      if (await startGuestSession()) {
        setIsAuthenticated(true);
        return;
      }
      // Guest mint failed — server outage. Fall back to LoginPage so the
      // user has an explicit recovery path; connection banner will surface.
      setIsAuthenticated(false);
      disconnectSocket();
    };

    // 只有伺服器不收這個登入（過期）才改當訪客；伺服器還沒醒就留著登入一直試，內容頁照樣看得到。
    const resumeStoredSession = async (stored: string): Promise<void> => {
      for (;;) {
        try {
          await initializeSocket(stored);
          setIsAuthenticated(true);
          return;
        } catch (error) {
          const why = connectFailure(error);
          if (why === 'superseded') return;
          if (why !== 'timeout') { await ensureGuestSession(); return; }
          setIsAuthenticated(true);
          setIsLoading(false);
        }
      }
    };

    const unsubscribe = onAuthStateChange(async (userWithToken) => {
      if (userWithToken) {
        // Firebase user present (Google / email login persisted) → OAuth path
        setIsAuthenticated(true);
        try {
          await initializeSocket(userWithToken.token);
        } catch {
          // Socket init failed — user will see connection banner
        }
      } else {
        const stored = getStoredToken();
        if (stored) {
          // Page reload with stored JWT (most common warm-start path).
          await resumeStoredSession(stored);
        } else {
          // Cold start, cleared cache → auto-issue guest session so the user
          // lands directly on the lobby (HomePage in 訪客 mode) instead of the
          // OAuth wall.
          await ensureGuestSession();
        }
      }
      setIsLoading(false);
    });

    return () => {
      unsubscribe();
    };
  }, []);

  // 2026-04-24 LINE-bind landing fix (part 2): 等 authed 完成後把暫存的
  // pendingLinkNotice 撈出來 → toast + setGameState('settings')。這樣使用者
  // 綁定回來不會卡在 HomePage（看起來像「舊訪客頁面」），而是回到 Settings
  // 頁繼續看「已綁定 LINE」的狀態。currentPlayer 變化時才檢查，避免還沒
  // 登入就亂跳。
  useEffect(() => {
    // 登入失敗的提示（kind 'auth_error'）不用等登入：載入完就顯示（伺服器連不上、退回登入頁時也看得到）。
    if (!currentPlayer && isLoading) return;
    let raw: string | null = null;
    try { raw = localStorage.getItem('pendingLinkNotice'); } catch { return; }
    if (!raw) return;

    let parsed: { kind?: string; provider?: string; reason?: string };
    try {
      parsed = JSON.parse(raw) as { kind?: string; provider?: string; reason?: string };
    } catch {
      try { localStorage.removeItem('pendingLinkNotice'); } catch { /* noop */ }
      return;
    }
    if (!currentPlayer && parsed.kind !== 'auth_error') return;
    try { localStorage.removeItem('pendingLinkNotice'); } catch { /* noop */ }
    const { addToast, setGameState } = useGameStore.getState();
    if (parsed.kind === 'auth_error') {
      addToast(parsed.reason || tx('登入失敗，請再試一次'), 'error');
      return;
    }
    const provider = oauthProviderLabel(parsed.provider ?? '') || t('settings.bindAccount');
    if (parsed.kind === 'ok') addToast(t('settings.bindSuccess', { provider }), 'success');
    else if (parsed.kind === 'merged') addToast(t('settings.bindMerged', { provider }), 'success');
    else if (parsed.kind === 'error') addToast(t('settings.bindError', { provider, reason: describeGitHubLinkError(parsed.reason ?? '') }), 'error');
    else return;
    setGameState('settings');
  }, [currentPlayer, isLoading, t]);

  const publicStatsPage = PUBLIC_STATS_STATES.has(gameState);

  // 'home'（進站）開上次自己選的頁面，沒有就首頁（站長 2026-12-02：引導大家 1 加入群組來玩 2 用 AI 協助這個系統發展；
  // 2026-10-30 的「不要有首頁」改成首頁本身就是內容：兩個入口＋新手文章＋即時的任務與近況）。內容頁不等登入就顯示。
  const shownState = gameState === 'home' ? (bootState ?? lastSitePage()) : gameState;
  // 上層六格的頁面（含從首頁進去的直播回放、AI騎士團，牌譜紀錄的 ID 認領）和 #console 的搬家說明都掛導覽列與背景（utils/siteNav.ts）
  const withSiteNav = hasSiteNav(shownState);

  if (isLoading && !(statsFirst || publicStatsPage)) {
    return (
      <div className="flex items-center justify-center min-h-screen px-4 bg-gradient-to-br from-avalon-dark to-avalon-card">
        <div className="text-white text-center">
          <div className="inline-block animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-400 mb-4"></div>
          <p>{t('app.loading')}</p>
          <button
            type="button"
            data-testid="loading-skip-to-stats"
            onClick={() => {
              setStatsFirst(true);
              useGameStore.getState().setGameState('analytics');
            }}
            className="mt-4 text-xs text-emerald-200 underline underline-offset-2 hover:text-white"
          >
            {t('app.skipToStats')}
          </button>
        </div>
      </div>
    );
  }

  const showConnectionBanner = currentPlayer && socketStatus !== 'connected';

  // Edward 2026-04-25 18:08 mobile root fix: routes that own a full-height
  // single-viewport layout (LobbyPage / GamePage) need `h-[100dvh]` rather
  // than `min-h-screen` so the inner overflow-hidden actually clips. We keep
  // `min-h-screen` for the rest (HomePage / ProfilePage / WikiPage etc.) so
  // long content pages still scroll naturally.
  const fullViewportRoute =
    gameState === 'lobby'
    || gameState === 'playing'
    || gameState === 'voting'
    || gameState === 'ended';
  // 有導覽列的頁面，提示放最下面：放上面會蓋住導覽列，按不到別頁
  const bannerPlace = withSiteNav ? 'bottom-0 border-t pb-safe' : 'top-0 border-b pt-safe';
  const bannerHidden = { y: withSiteNav ? 48 : -48, opacity: 0 };
  const rootClass = fullViewportRoute
    ? 'h-[100dvh] overflow-hidden bg-gradient-to-br from-avalon-dark to-avalon-card'
    : 'min-h-screen bg-gradient-to-br from-avalon-dark to-avalon-card';

  return (
    <div className={rootClass}>
      {/* Edward 2026-10-30：原本首頁背景那個模糊淡化的阿瓦隆百科 logo 很好 — 沒有首頁之後改成內容頁的共同背景。 */}
      {withSiteNav && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 bg-cover bg-center bg-no-repeat opacity-30 blur-sm"
          style={{ backgroundImage: 'url(/logo.png)' }}
        />
      )}
      {/* Connection status banner */}
      <AnimatePresence>
        {showConnectionBanner && (
          <motion.div
            key="conn-banner"
            initial={bannerHidden}
            animate={{ y: 0, opacity: 1 }}
            exit={bannerHidden}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            // Edward 2026-04-27 PWA status-bar fix: pt-safe so the connection
            // banner sits below the iOS/Android status bar instead of being
            // overlapped by the notch + 電信/時間/電量 row in standalone PWA.
            className={`fixed left-0 right-0 z-[100] flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold ${bannerPlace} ${
              socketStatus === 'reconnecting'
                ? 'bg-yellow-900/90 border-yellow-700 text-yellow-200'
                : 'bg-red-900/90 border-red-700 text-red-200'
            }`}
          >
            <span className={`inline-block w-2 h-2 rounded-full ${socketStatus === 'reconnecting' ? 'bg-yellow-400 animate-pulse' : 'bg-red-400'}`} />
            {socketStatus === 'reconnecting'
              ? t('connection.reconnecting')
              : t('connection.disconnected')}
            {/* P0 2026-04-23: when disconnected (not mid-reconnect), offer an
                explicit refresh button so guests whose browser/PWA cache got
                out of sync with a fresh deploy can recover without knowing
                about Ctrl+Shift+R. */}
            {socketStatus === 'disconnected' && (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="ml-2 px-2 py-0.5 rounded bg-red-800 hover:bg-red-700 text-red-100 text-xs font-semibold transition-colors"
              >
                {t('connection.refresh')}
              </button>
            )}
          </motion.div>
        )}

        {/* 2026-04-24 #cache-upgrade: sticky banner when /api/version flips.
            Hidden mid-match (playing/voting) so Edward isn't pulled out of a
            live round; re-appears on lobby return. */}
        {showNewVersionBanner && (
          <motion.div
            key="new-version-banner"
            initial={bannerHidden}
            animate={{ y: 0, opacity: 1 }}
            exit={bannerHidden}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            // Edward 2026-04-27 PWA status-bar fix: pt-safe so the new-version
            // banner clears the iOS/Android status bar (PWA standalone mode).
            className={`fixed left-0 right-0 z-[100] flex items-center justify-center gap-3 px-4 py-2 text-sm font-semibold bg-amber-900/90 border-amber-700 text-amber-100 ${bannerPlace}`}
          >
            <span className="inline-block w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            {t('connection.newVersionBanner')}
            <button
              type="button"
              onClick={() => { void forceRefresh(); }}
              className="ml-2 px-3 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-amber-50 text-xs font-semibold transition-colors"
            >
              {t('connection.updateNow')}
            </button>
            <button
              type="button"
              onClick={() => setVersionBannerClosed(true)}
              aria-label={t('action.close')}
              className="inline-flex h-9 w-9 items-center justify-center rounded text-amber-200 hover:text-white"
            >
              <X size={16} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {!isAuthenticated && !currentPlayer && !publicStatsPage ? (
        // Phase C 簡化登入架構 (2026-04-23)：LoginPage 單頁登入/註冊；
        // forgot-password / reset-password 兩頁保留給忘密流程。
        gameState === 'forgotPassword' ? <ForgotPasswordPage />
        : gameState === 'resetPassword'  ? <ResetPasswordPage />
        : <LoginPage />
      ) : (
        <div className="relative z-10 h-full">
          {withSiteNav && <SiteNav active={shownState} />}
          <main className={fullViewportRoute ? 'h-full' : undefined}>
          {/* AI騎士團（站長 2026-11-26）：AI騎士 相關的頁面上面都有同一排分頁 */}
          {withSiteNav && isAiKnightsState(shownState) && <AiKnightsHub active={shownState} />}
          {/* Edward 2026-04-25 23:39 — Lobby + Game 共用 RoomPage. RoomPage
              internally branches on `room.state` to swap top section + toolbar
              while keeping the rails+chat layout phase-agnostic. */}
          {(gameState === 'lobby' || gameState === 'playing' || gameState === 'voting' || gameState === 'ended') && <RoomPage />}
          {shownState === 'start' && <StartPage />}
          {shownState === 'play' && <PlayPage />}
          {shownState === 'contribute' && <ContributePage />}
          {shownState === 'wiki' && <WikiPage />}
          {gameState === 'profile' && <ProfilePage />}
          {gameState === 'friends' && <FriendsPage />}
          {gameState === 'aiStats' && <AiStatsPage />}
          {/* legacy 'analysis' route (WikiPage / PersonalStatsPage links) lands on the merged analytics page;
              legacy 'leaderboard' (舊排行頁，2026-10-30 起併入戰績排行：原本的「傳統 ELO 分層」已移除) = 戰績排行 */}
          {(shownState === 'analysis' || shownState === 'analytics' || shownState === 'leaderboard') && <AnalyticsPage state={shownState} />}
          {shownState === 'streams' && <StreamsPage />}
          {shownState === 'records' && <RecordsPage />}
          {shownState === 'idClaim' && <IdClaimPage />}
          {shownState === 'recordDraw' && <RecordDrawPage />}
          {shownState === 'practice' && <PracticePage />}
          {shownState === 'aiGames' && <AiGamesPage />}
          {shownState === 'reports' && <ReportsPage />}
          {shownState === 'aiHistory' && <AiHistoryPage />}
          {shownState === 'collab' && <CollabPage />}
          {shownState === 'arena' && <ArenaPage />}
          {shownState === 'myKnight' && <MyKnightPage />}
          {shownState === 'replayQuiz' && <ReplayQuizPage />}
          {/* 百科主控台搬到 GitHub（站長 2026-12-02）：#console 只剩說明和連結 */}
          {shownState === 'siteConsole' && <ConsoleMovedPage />}
          {gameState === 'settings' && <SettingsPage />}
          {gameState === 'personalStats' && <PersonalStatsPage />}
          {/* P0 fix 2026-04-25: PersonalStatsPage timeline grid + ProfilePage
              GameRow ↗ buttons both call navigateToReplay() which sets
              gameState='replay'. Without this line the page renders blank
              (Edward 16:08 "歷史戰績查詢點了最近一場打不開"). ReplayPage already
              exists at /pages/ReplayPage.tsx and uses replayRoomId from store. */}
          {gameState === 'replay' && <ReplayPage />}
          {/* #86 backward compat: 舊 profileSettings state 自動 redirect 到 settings */}
          {gameState === 'profileSettings' && <SettingsPage />}
          {gameState === 'claimsNew' && <ClaimsNewPage />}
          {gameState === 'adminClaims' && <AdminClaimsPage />}
          {gameState === 'adminAdmins' && <AdminAdminsPage />}
          {gameState === 'adminImport' && <AdminImportPage />}
          {gameState === 'help' && <HelpPage />}
          {/* Phase C 簡化：保留 forgot/reset 兩頁給密碼重設流程；註冊頁已併入 LoginPage */}
          {gameState === 'forgotPassword'   && <ForgotPasswordPage />}
          {gameState === 'resetPassword'    && <ResetPasswordPage />}
          </main>
        </div>
      )}
      {/* 問題回報（Edward 2026-11-02）原本是內容頁右下角的浮動按鈕；站長 2026-12-02「問題回報可以放在最上方列表」：
          搬到導覽列，打開「回報與修正」頁（同一份表單，送出後一樣貼到 LINE 群組＋DC #同步閒聊）。 */}
      <ToastContainer />
    </div>
  );
}

export default App;
