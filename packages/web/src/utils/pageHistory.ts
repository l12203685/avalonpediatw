/**
 * 換頁也記進瀏覽器歷史：手機的「上一頁」回到剛剛那一頁，不是離開網站。
 *
 * 網站沒有路由器，頁面是 store 的 gameState；以前換頁不動歷史紀錄，在牌譜紀錄按上一頁就直接離開網站。做法：
 *  - 換到另一頁時 pushState 一筆乾淨網址，state 記 { avalonPage: 頁面 }；離開前先把原本那一筆補上它自己的頁面，
 *    那一筆的 #records=…、#stats?f=… 留著，按上一頁就回到剛剛那一局、那個篩選；
 *  - 因為點了 # 連結（#wiki=…、#ai-games）瀏覽器已經多一筆的，只補上頁面，不再多記；
 *  - 對局中不記，也不因為上一頁離開對局。
 * 這裡是純函式（packages/server/src/__tests__/WebPageHistory.test.ts 測）；接上瀏覽器的部分在 services/pageHistorySync.ts。
 */
import type { GameState } from '../store/gameStore';

/** 房間與對局：按上一頁不離開。 */
const IN_GAME: ReadonlySet<GameState> = new Set<GameState>(['lobby', 'voting', 'playing', 'ended']);

export function isInGame(state: GameState): boolean {
  return IN_GAME.has(state);
}

/** 歷史紀錄裡的頁面名稱；不記的（對局、信裡來的重設密碼）是 null。首頁的兩塊（#play、#join）算同一頁。 */
export function historyPageOf(state: GameState): GameState | null {
  if (IN_GAME.has(state) || state === 'home' || state === 'resetPassword') return null;
  return state === 'play' || state === 'contribute' ? 'start' : state;
}

/** 一筆歷史紀錄記的頁面；沒記（剛點連結多出來的、改版前的）是 null。 */
export function pageOfHistoryState(state: unknown): GameState | null {
  const page = (state as { avalonPage?: unknown } | null)?.avalonPage;
  return typeof page === 'string' && page !== '' ? (page as GameState) : null;
}

/** 有些頁面還要知道是誰的：個人頁的玩家、重播的房號、玩家雷達的名字。 */
export function argOfHistoryState(state: unknown): string | null {
  const arg = (state as { avalonArg?: unknown } | null)?.avalonArg;
  return typeof arg === 'string' && arg !== '' ? arg : null;
}

export interface PageState {
  avalonPage: GameState;
  avalonArg?: string;
}

export function pageState(page: GameState, arg: string | null): PageState {
  return arg ? { avalonPage: page, avalonArg: arg } : { avalonPage: page };
}

/** 換掉網址的 # 時用的 state：只留頁面（和它是誰的），不留 avalonRecords 這類「是自己打開的」記號。 */
export function pageOnlyState(state: unknown): PageState | null {
  const page = pageOfHistoryState(state);
  return page ? pageState(page, argOfHistoryState(state)) : null;
}

/**
 * 換頁時怎麼記。from：原本那一頁；to：新的一頁；entry：現在這一筆歷史紀錄記的頁面；hashPage：網址的 # 連結是哪一頁的。
 * push＝多一筆、stamp＝就用這一筆，補上頁面、none＝不動。
 */
export function historyMove(
  { from, to, entry, hashPage }: Record<'from' | 'to' | 'entry' | 'hashPage', GameState | null>,
): 'push' | 'stamp' | 'none' {
  if (to === null || entry === to) return 'none';
  if (entry !== null) return 'push';
  return from === null || from === to || hashPage === to ? 'stamp' : 'push';
}
