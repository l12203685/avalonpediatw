/**
 * 全站導覽列的結構（純函式；packages/server/src/__tests__/WebSiteNav.test.ts 測，web 沒有測試執行器）。
 *
 * 站長 2026-12-02：「百科頁面的內容看起來很豐富 但太雜亂無章了 … 我們最終目標是要引導他們 1 加入群組來玩阿瓦隆
 * 2 用AI協助這個系統發展」。同一天第二輪：「上方列表 [首頁] 就包含了 [一起玩] & [一起做] 所以不用重複顯示這兩塊
 * 反而我希望首頁的下一個就是[戰績統計] 再下一個是 [更多內容] => [牌譜紀錄][數據分析]...各區塊跟分頁」，
 * 又「右上角的 [開局] [LINE] [DC] 應該都可以拿掉 因為首頁就有了 … 問題回報可以放在最上方列表」。
 *
 * 所以上層四格：首頁｜戰績統計｜更多內容｜問題回報。
 *  - 首頁：「一起玩阿瓦隆」「一起做AI研究」兩塊（舊網址 #play、#join 打開首頁並捲到那一塊）；AI騎士團、AI 擂台、
 *    與 AI 練習是從首頁的兩塊進去的，導覽列亮「首頁」。
 *  - 戰績統計：原本的戰績排行（gameState 'analytics'；舊路由 'leaderboard' 也算）。
 *  - 更多內容：牌譜紀錄、數據分析、有問題的局、直播回放、百科、百科主控台、ID 認領、社群連結。
 *  - 問題回報：原本的「回報與修正」頁（gameState 'reports'；頁上有回報表單和處理狀態）。
 * 頁面本身、gameState 與舊網址（#stats、#records、#ai-knights、#console、#reports…）都不變。
 */
import type { GameState } from '../store/gameStore';

/** 上層的四格。'more' 不是頁面，是一個選單；選單裡的頁面打開時「更多內容」是按下的樣子。 */
export type SiteTab = 'start' | 'stats' | 'more' | 'reports';

export const TOP_TABS: readonly SiteTab[] = ['start', 'stats', 'more', 'reports'];

/** 上層按下去打開的頁面（'more' 是選單，不在這裡）。 */
export const TOP_TAB_STATE: Readonly<Record<Exclude<SiteTab, 'more'>, GameState>> = {
  start: 'start',
  stats: 'analytics',
  reports: 'reports',
};

/** 「更多內容」選單的分組。 */
export type MoreGroup = 'data' | 'wiki';

export interface MoreItem {
  /** data-testid 的尾巴（site-more-records…），沿用 #342 的名字，舊的自動測試與說明找得到。 */
  id: string;
  state: GameState;
  group: MoreGroup;
  /** 打開牌譜紀錄的「有問題的局」篩選。 */
  problems?: true;
}

export const MORE_ITEMS: readonly MoreItem[] = [
  { id: 'records', state: 'records', group: 'data' },
  { id: 'analysis', state: 'analysis', group: 'data' },
  { id: 'problems', state: 'records', group: 'data', problems: true },
  { id: 'streams', state: 'streams', group: 'data' },
  { id: 'wiki', state: 'wiki', group: 'wiki' },
  { id: 'console', state: 'siteConsole', group: 'wiki' },
  { id: 'id-claim', state: 'idClaim', group: 'wiki' },
];

/** AI騎士團的六個分頁（components/aiKnights/AiKnightsHub.tsx 的 AI_KNIGHTS_TABS；這裡不 import 元件，測試才讀得到）。 */
const AI_KNIGHTS_STATES: ReadonlySet<GameState> = new Set<GameState>(['aiGames', 'aiHistory', 'arena', 'myKnight', 'practice', 'collab']);

/** 收在「更多內容」裡的頁面。 */
const MORE_STATES: ReadonlySet<GameState> = new Set<GameState>(MORE_ITEMS.map((m) => m.state));

/** 這一頁在導覽列上算哪一格；不掛導覽列的頁面（登入、對局、設定、管理…）是 null。 */
export function siteTabOf(state: GameState): SiteTab | null {
  // 首頁的兩塊（#play、#join）和從那兩塊進去的 AI騎士團（含與 AI 練習）、AI 擂台
  if (state === 'start' || state === 'play' || state === 'contribute' || AI_KNIGHTS_STATES.has(state)) return 'start';
  if (state === 'analytics' || state === 'leaderboard') return 'stats';
  if (state === 'reports') return 'reports';
  return MORE_STATES.has(state) ? 'more' : null;
}

/** 「更多內容」選單裡哪一項是現在這頁（有問題的局看牌譜紀錄的篩選）。 */
export function activeMoreItem(state: GameState, problemsOn: boolean): string | null {
  if (state === 'records') return problemsOn ? 'problems' : 'records';
  return MORE_ITEMS.find((m) => m.state === state)?.id ?? null;
}

/** 首頁要捲到哪一塊：#play → 一起玩阿瓦隆、#join → 一起做AI研究；其他是 null（從最上面開始）。 */
export type StartFocus = 'play' | 'contribute';

export function startFocusOf(state: GameState): StartFocus | null {
  return state === 'play' || state === 'contribute' ? state : null;
}

/** 首頁兩塊的 id（scrollIntoView 用；components/start/PlayBlock.tsx、ContributeBlock.tsx）。 */
export const START_BLOCK_ID: Readonly<Record<StartFocus, string>> = {
  play: 'play-block',
  contribute: 'contribute-block',
};

/**
 * 進站時（gameState 'home'）打開哪一頁：上次自己選的，沒有就首頁。
 * 鍵是 v2：#342 改版前記住的頁籤（多半是預設的戰績排行）不沿用。
 */
export const SITE_PAGE_KEY = 'avalon.site.tab.v2';

/** 會被記住、下次進站直接打開的頁面（#play、#join 是首頁的一塊，不另外記）。 */
const REMEMBERED: ReadonlySet<GameState> = new Set<GameState>([
  'start', 'wiki', 'analytics', 'analysis', 'streams', 'records',
]);

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStore(): KeyValueStore | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function lastSitePage(store: KeyValueStore | null = browserStore()): GameState {
  try {
    const v = store?.getItem(SITE_PAGE_KEY);
    return v && REMEMBERED.has(v as GameState) ? (v as GameState) : 'start';
  } catch {
    return 'start';
  }
}

export function rememberSitePage(state: GameState, store: KeyValueStore | null = browserStore()): void {
  if (!REMEMBERED.has(state)) return;
  try { store?.setItem(SITE_PAGE_KEY, state); } catch { /* 無痕／封鎖儲存：只是不記住 */ }
}
