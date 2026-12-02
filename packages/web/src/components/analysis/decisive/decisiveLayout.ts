/**
 * 數據分析「決定性票／關鍵外白內黑」（2026-12-02 前在戰績排行）的版面常數（DecisiveBoard、玩家雷達「兩紅之後」的關鍵票那一行）。
 * 定義與算法在 @avalon/shared stats/decisiveVotes.ts。
 */
import { DECISIVE_MIN_N, type DecisiveGroup, type DecisiveRankScope } from '@avalon/shared/stats';
import { rememberSectionTab } from '../ui/SectionTabs';
import { CORE_PERSIST, requestCoreTarget } from '../core/coreTabs';
import { useDiscoveryNav } from '../discovery/discoveryNav';
import { useGameStore } from '../../../store/gameStore';

/** 以前戰績排行裡這個榜的小分頁 id（2026-12-02 搬到數據分析；記著它的人打開戰績排行時轉到新位置，見 tabs/BoardsTab）。 */
export const DECISIVE_TAB = '__decisive';
/** 數據分析 › 派隊與投票 裡的小分頁 id。 */
export const DECISIVE_SUB = 'decisive';
/** 數據排行小分頁的記憶鍵（LeaderboardBoards 的 SectionTabs persistKey）。 */
export const BOARDS_PERSIST_KEY = 'boards';
/** 範圍切換的記憶鍵。 */
export const DECISIVE_SCOPE_KEY = 'boards.decisive.scope';
/** 分組那一塊（cohort/DecisiveCohortView）「關鍵票／全部投票」的記憶鍵（自動發現的「看數字」也會設）。 */
export const DECISIVE_COHORT_KIND_KEY = 'boards.decisive.cohortKind';
/** 分組那一塊「八格對率／場外藍票／異常票」小分頁的記憶鍵。 */
export const DECISIVE_COHORT_VIEW_KEY = 'boards.decisive.cohortView';
/** 「異常票（內黑／外白）」小分頁「全部／關鍵」的記憶鍵（預設全部）。 */
export const ABNORMAL_MODE_KEY = 'boards.decisive.abnormalMode';

/** 上榜門檻的選項（非中性的關鍵票張數）；預設 DECISIVE_MIN_N = 30。 */
export const DECISIVE_MIN_OPTIONS = [5, 10, 20, DECISIVE_MIN_N, 60, 100] as const;
/** 有篩選（範圍變窄）時的預設門檻。 */
export const DECISIVE_MIN_FILTERED = 10;

/** 四組的統計名詞（表頭的滑鼠提示）。 */
export const DECISIVE_GROUP_TERMS = {
  onYes: 'decisiveOnYes',
  onNo: 'decisiveOnNo',
  offYes: 'decisiveOffYes',
  offNo: 'decisiveOffNo',
} as const satisfies Record<DecisiveGroup, string>;

/** 角色的顏色（小長條）：忠臣藍、派西維爾紫、梅林金。 */
export const DECISIVE_ROLE_COLORS = { 忠臣: '#60a5fa', 派西維爾: '#a78bfa', 梅林: '#fbbf24' } as const;

/**
 * 打開「決定性票／關鍵外白內黑」。站長 2026-12-02：「關鍵內黑外白應該放到數據分析區才對 不是勝率統計」——
 * 原本是戰績排行的一個小分頁（DECISIVE_TAB），現在在 數據分析 › 派隊與投票 › 決定性票／關鍵外白內黑。
 * 玩家雷達「兩紅之後」的「看排行」、自動發現的「看數字」、以前停在戰績排行那個小分頁的人，都經過這裡到新位置。
 * scope：範圍（沒給就沿用上次的）。
 */
export function openDecisiveAnalysis(scope?: DecisiveRankScope): void {
  if (scope) rememberSectionTab(DECISIVE_SCOPE_KEY, scope);
  rememberSectionTab(CORE_PERSIST.teamsVotes, DECISIVE_SUB);
  requestCoreTarget({ tab: 'teamsVotes', sub: DECISIVE_SUB });
  // 數據分析已經開著（例：玩家雷達在「進階」）：直接切過去
  useDiscoveryNav.getState().openView('decisive');
  // 要清掉 statsFocus：數據分析看到新的 statsFocus 會跳到玩家雷達
  useGameStore.setState({ gameState: 'analysis', statsFocus: null });
  window.scrollTo({ top: 0 });
}
