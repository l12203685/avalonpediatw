import { useGameStore, type GameState } from '../store/gameStore';
import { argOfHistoryState, historyMove, historyPageOf, isInGame, pageOfHistoryState, pageState } from '../utils/pageHistory';

/** 這一頁是誰的（記進歷史紀錄，上一頁才回得到同一位玩家、同一局重播）。 */
function argOf(page: GameState): string | null {
  const s = useGameStore.getState();
  if (page === 'profile') return s.profileUserId;
  if (page === 'replay') return s.replayRoomId;
  if (page === 'analysis') return s.statsFocus?.name ?? null;
  return null;
}

function openPage(page: GameState, arg: string | null): void {
  const s = useGameStore.getState();
  if (page === 'profile' && arg) s.navigateToProfile(arg);
  else if (page === 'replay' && arg) s.navigateToReplay(arg);
  else if (page === 'analysis' && arg) s.openPlayerStats(arg);
  else s.setGameState(page);
}

export interface PageHistory {
  stop: () => void;
  /** 上一頁／下一頁已經照記的頁面換好了：接著來的 hashchange 不要再當成新連結打開一次。 */
  handledPop: (hash: string) => boolean;
}

/**
 * 換頁記進瀏覽器歷史（說明見 utils/pageHistory.ts）。App 掛載時、打開網址的 # 連結之前呼叫。
 * shownPage：gameState（'home'＝進站）實際顯示哪一頁；hashPage：# 連結是哪一頁的，不是頁面連結就 null。
 */
export function startPageHistory(
  shownPage: (state: GameState) => GameState,
  hashPage: (hash: string) => GameState | null,
): PageHistory {
  const pageNow = (): GameState | null => historyPageOf(shownPage(useGameStore.getState().gameState));
  const cleanUrl = (): string => `${window.location.pathname}${window.location.search}`;
  const stamp = (page: GameState, arg: string | null = argOf(page)): void => {
    const { avalonArg: _old, ...rest } = (window.history.state ?? {}) as { avalonArg?: string };
    window.history.replaceState({ ...rest, ...pageState(page, arg) }, '');
  };

  let current = pageNow();
  let popped: string | null = null;
  // 進站、重新整理：這一筆就是現在看到的頁面
  try { if (current) stamp(current); } catch { /* 不能改歷史紀錄（沙箱）：照舊只換畫面 */ }

  const unsubscribe = useGameStore.subscribe((s, prev) => {
    if (s.gameState === prev.gameState) {
      // 同一頁換了一位玩家：這一筆改記新的那位
      const now = window.history.state as unknown;
      if (current && argOf(current) && pageOfHistoryState(now) === current && argOfHistoryState(now) !== argOf(current)) {
        try { stamp(current); } catch { /* 同下 */ }
      }
      return;
    }
    const from = current;
    const to = pageNow();
    current = to;
    const linked = hashPage(window.location.hash);
    try {
      const move = historyMove({
        from, to, entry: pageOfHistoryState(window.history.state), hashPage: linked && historyPageOf(linked),
      });
      if (move === 'none' || !to) return;
      if (move === 'stamp') { stamp(to); return; }
      if (from && !pageOfHistoryState(window.history.state)) stamp(from, null);
      window.history.pushState(pageState(to, argOf(to)), '', cleanUrl());
    } catch { /* 同上 */ }
  });

  const onPop = (e: PopStateEvent): void => {
    popped = null;
    const { gameState } = useGameStore.getState();
    const page = pageOfHistoryState(e.state);
    if (!page) return; // 點了 # 連結、或改版前留下的紀錄：交給 hashchange
    popped = window.location.hash;
    const arg = argOfHistoryState(e.state);
    if (isInGame(gameState) || (page === current && arg === argOf(page))) return;
    openPage(page, arg); // 這一筆已經記著 page，上面的訂閱不會再多記
  };
  window.addEventListener('popstate', onPop);

  return {
    stop: (): void => {
      unsubscribe();
      window.removeEventListener('popstate', onPop);
    },
    handledPop: (hash) => {
      const done = popped === hash && pageOfHistoryState(window.history.state) !== null;
      popped = null;
      return done;
    },
  };
}
