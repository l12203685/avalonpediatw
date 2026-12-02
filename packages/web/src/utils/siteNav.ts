/**
 * 全站導覽列的結構（純函式；packages/server/src/__tests__/WebSiteNav.test.ts 測，web 沒有測試執行器）。
 *
 * 站長 2026-12-02：「百科頁面的內容看起來很豐富 但太雜亂無章了 … 我們最終目標是要引導他們 1 加入群組來玩阿瓦隆
 * 2 用AI協助這個系統發展 主要是這兩個 後續的細節 比如策略優化 AI騎士優化 數據分細 勝率展示等等的 那都是其次」。
 *
 * 所以上層只剩五格：首頁｜來玩｜一起做｜百科｜更多。原本的頁籤與按鈕（戰績排行、數據分析、牌譜紀錄、直播回放、
 * AI騎士團、百科主控台、回報與修正、ID 認領…）都收進「更多」，頁面本身、gameState 與舊網址（#stats、#records、
 * #ai-knights、#console…）都不變，舊連結照樣打開同一頁。
 */
import type { GameState } from '../store/gameStore';

/** 上層的五格。'more' 不是頁面，是一個選單；選單裡的頁面打開時「更多」是按下的樣子。 */
export type SiteTab = 'start' | 'play' | 'contribute' | 'wiki' | 'more';

export const TOP_TABS: readonly SiteTab[] = ['start', 'play', 'contribute', 'wiki', 'more'];

/** 「更多」選單的分組（站長：戰績、數據、AI騎士 這些都是其次，但都還在、找得到）。 */
export type MoreGroup = 'data' | 'knights' | 'help';

export interface MoreItem {
  /** data-testid 的尾巴；沿用舊頁籤／按鈕的名字（site-tab-analytics、site-ai-knights…），舊的自動測試與說明找得到。 */
  id: string;
  state: GameState;
  group: MoreGroup;
  /** 打開牌譜紀錄的「有問題的局」篩選。 */
  problems?: true;
}

export const MORE_ITEMS: readonly MoreItem[] = [
  { id: 'analytics', state: 'analytics', group: 'data' },
  { id: 'analysis', state: 'analysis', group: 'data' },
  { id: 'records', state: 'records', group: 'data' },
  { id: 'problems', state: 'records', group: 'data', problems: true },
  { id: 'streams', state: 'streams', group: 'data' },
  { id: 'ai-knights', state: 'aiGames', group: 'knights' },
  { id: 'arena', state: 'arena', group: 'knights' },
  { id: 'console', state: 'siteConsole', group: 'help' },
  { id: 'reports', state: 'reports', group: 'help' },
  { id: 'id-claim', state: 'idClaim', group: 'help' },
];

/** AI騎士團的六個分頁（components/aiKnights/AiKnightsHub.tsx 的 AI_KNIGHTS_TABS；這裡不 import 元件，測試才讀得到）。 */
const AI_KNIGHTS_STATES: ReadonlySet<GameState> = new Set<GameState>(['aiGames', 'aiHistory', 'arena', 'myKnight', 'practice', 'collab']);

/** 收在「更多」裡、掛導覽列的頁面。'leaderboard' 是舊路由（併進戰績排行）。 */
const MORE_STATES: ReadonlySet<GameState> = new Set<GameState>([
  'analytics', 'analysis', 'leaderboard', 'streams', 'records', 'siteConsole', 'reports', 'idClaim', ...AI_KNIGHTS_STATES,
]);

/** 這一頁在導覽列上算哪一格；不掛導覽列的頁面（登入、對局、設定、管理…）是 null。 */
export function siteTabOf(state: GameState): SiteTab | null {
  if (state === 'start' || state === 'play' || state === 'contribute' || state === 'wiki') return state;
  // 「與 AI 練習」是 AI騎士團的一個分頁，但新手是從「來玩」進去的：導覽列亮「來玩」
  if (state === 'practice') return 'play';
  return MORE_STATES.has(state) ? 'more' : null;
}

/** 「更多」選單裡哪一項是現在這頁（AI騎士團的其他分頁算 AI騎士團；有問題的局看牌譜紀錄的篩選）。 */
export function activeMoreItem(state: GameState, problemsOn: boolean): string | null {
  if (state === 'leaderboard') return 'analytics';
  if (state === 'records') return problemsOn ? 'problems' : 'records';
  if (state === 'arena') return 'arena';
  if (AI_KNIGHTS_STATES.has(state) && state !== 'practice') return 'ai-knights';
  return MORE_ITEMS.find((m) => m.state === state)?.id ?? null;
}

/**
 * 進站時（gameState 'home'）打開哪一頁：上次自己選的，沒有就首頁。
 * 鍵換成 v2：改版前記住的頁籤（多半是預設的戰績排行）不沿用，大家先看一次新的首頁，之後再記自己選的。
 */
export const SITE_PAGE_KEY = 'avalon.site.tab.v2';

/** 會被記住、下次進站直接打開的頁面（上層四頁＋原本五個頁籤）。 */
const REMEMBERED: ReadonlySet<GameState> = new Set<GameState>([
  'start', 'play', 'contribute', 'wiki', 'analytics', 'analysis', 'streams', 'records',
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

/** 右下角「問題回報」出現的頁面（原本五個頁籤＋新的三頁）。 */
const FEEDBACK_STATES: ReadonlySet<GameState> = new Set<GameState>([
  'start', 'play', 'contribute', 'wiki', 'analytics', 'analysis', 'leaderboard', 'streams', 'records',
]);

export function showsFeedbackButton(state: GameState): boolean {
  return FEEDBACK_STATES.has(state);
}
