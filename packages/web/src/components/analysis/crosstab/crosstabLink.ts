import { useGameStore } from '../../../store/gameStore';
import { rememberSectionTab } from '../ui/SectionTabs';
import { CORE_PERSIST, requestCoreTarget } from '../core/coreTabs';
import { useDiscoveryNav } from '../discovery/discoveryNav';

/** 1-1 派法交叉表在「派隊與投票」裡的小分頁 id，和捲動用的錨點。 */
export const CROSSTAB_SUB = 'crosstab';
export const CROSSTAB_ANCHOR_ID = 'crosstab';
/** 底色：比「預設」高（低）幾個百分點以上才上色；淡色：不到幾局。說明頁的數字也讀這兩個。 */
export const CROSSTAB_SHADE_PP = 3;
export const CROSSTAB_MIN_GAMES = 30;

/**
 * 打開 數據分析 › 派隊與投票 › 1-1 派法交叉表（網址 #crosstab、#1-1、#派法交叉表；#console 的搬家說明也連這裡）。
 * 數據分析還沒掛載：第一次掛載時打開（requestCoreTarget）；已經開著：discoveryNav 切過去。
 */
export function openCrosstabAnalysis(): void {
  rememberSectionTab(CORE_PERSIST.teamsVotes, CROSSTAB_SUB);
  requestCoreTarget({ tab: 'teamsVotes', sub: CROSSTAB_SUB });
  useDiscoveryNav.getState().openView('crosstab');
  useGameStore.setState({ gameState: 'analysis', statsFocus: null });
  window.scrollTo({ top: 0 });
}
