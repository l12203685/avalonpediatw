/**
 * 全站導覽列的結構（純函式；packages/server/src/__tests__/WebSiteNav.test.ts 測，web 沒有測試執行器）。
 *
 * 站長 2026-12-02：「我們最終目標是要引導他們 1 加入群組來玩阿瓦隆 2 用AI協助這個系統發展」。
 * 第二輪（#373）：首頁｜戰績統計｜更多內容｜問題回報。第三輪：「百科 => 百科攻略 / 更多內容是不是其實可以全部放到列表上?
 * 社群的 IG/YT直撥回放 現在還有 threads 可以放到 [一起玩阿瓦隆] 這個區塊下 / [有問題的局] & [ID認領] 併到 [牌譜紀錄] 裡面 /
 * [數據分析]拿出來 / 百科主控台全部搬到 github 上吧」。
 *
 * 所以上層六格，沒有下拉選單：首頁｜戰績統計｜數據分析｜牌譜紀錄｜百科攻略｜問題回報。
 *  - 首頁：「一起玩阿瓦隆」（含社群連結、直播回放）「一起做AI研究」（含 AI騎士團、AI 擂台）。從這兩塊進去的頁面
 *    （直播回放、AI騎士團的各分頁、與 AI 練習）導覽列亮「首頁」；舊網址 #play、#join 打開首頁並捲到那一塊。
 *  - 牌譜紀錄：分頁 全部牌譜｜牌譜轉圖｜有問題的局｜ID 認領（ID 認領還是 gameState 'idClaim'，#id-claim 照樣打開它；
 *    牌譜轉圖是 'recordDraw'，#draw）。
 *  - 百科主控台搬到 GitHub：#console 只剩一段說明和 GitHub 連結（pages/ConsoleMovedPage.tsx），不掛在任何一格。
 * 頁面本身、gameState 與舊網址都不變。
 */
import type { GameState } from '../store/gameStore';

/** 上層的六格。 */
export type SiteTab = 'start' | 'stats' | 'analysis' | 'records' | 'wiki' | 'reports';

export const TOP_TABS: readonly SiteTab[] = ['start', 'stats', 'analysis', 'records', 'wiki', 'reports'];

/** 上層按下去打開的頁面。 */
export const TOP_TAB_STATE: Readonly<Record<SiteTab, GameState>> = {
  start: 'start',
  stats: 'analytics',
  analysis: 'analysis',
  records: 'records',
  wiki: 'wiki',
  reports: 'reports',
};

/** AI騎士團的六個分頁（components/aiKnights/AiKnightsHub.tsx 的 AI_KNIGHTS_TABS；這裡不 import 元件，測試才讀得到）。 */
const AI_KNIGHTS_STATES: ReadonlySet<GameState> = new Set<GameState>(['aiGames', 'aiHistory', 'arena', 'myKnight', 'practice', 'collab']);

/** 從首頁兩塊進去的頁面：導覽列亮「首頁」。 */
const FROM_START: ReadonlySet<GameState> = new Set<GameState>(['start', 'play', 'contribute', 'streams', ...AI_KNIGHTS_STATES]);

/** 這一頁在導覽列上算哪一格；不亮任何一格的頁面是 null（#console 的搬家說明、登入、對局、設定、管理…）。 */
export function siteTabOf(state: GameState): SiteTab | null {
  if (FROM_START.has(state)) return 'start';
  if (state === 'analytics' || state === 'leaderboard') return 'stats';
  if (state === 'analysis') return 'analysis';
  if (state === 'records' || state === 'idClaim' || state === 'recordDraw') return 'records';
  if (state === 'wiki') return 'wiki';
  if (state === 'reports') return 'reports';
  return null;
}

/** 掛導覽列與網站背景的頁面：六格裡的頁面，加上 #console 的搬家說明。 */
export function hasSiteNav(state: GameState): boolean {
  return siteTabOf(state) !== null || state === 'siteConsole';
}

/** 牌譜紀錄的分頁（站長：「[有問題的局] & [ID認領] 併到 [牌譜紀錄] 裡面」）。 */
export type RecordsTab = 'all' | 'draw' | 'problems' | 'claim';

export const RECORDS_TABS: readonly RecordsTab[] = ['all', 'draw', 'problems', 'claim'];

/** 現在是牌譜紀錄的哪個分頁；不是牌譜紀錄的頁面是 null。 */
export function recordsTabOf(state: GameState, problemsOn: boolean): RecordsTab | null {
  if (state === 'idClaim') return 'claim';
  if (state === 'recordDraw') return 'draw';
  if (state === 'records') return problemsOn ? 'problems' : 'all';
  return null;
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
