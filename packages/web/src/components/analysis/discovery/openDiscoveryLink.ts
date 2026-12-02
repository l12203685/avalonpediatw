import { rememberSectionTab } from '../ui/SectionTabs';
import { DECISIVE_COHORT_KIND_KEY, DECISIVE_COHORT_VIEW_KEY, openDecisiveAnalysis } from '../decisive/decisiveLayout';
import { useGameStore } from '../../../store/gameStore';
import { useDiscoveryNav } from './discoveryNav';
import type { FindingLink } from './discoveryText';

/**
 * 自動發現的卡片「看數字」：兩紅派隊 → 數據分析 › 發現與策略 › 兩紅派隊分組（強者／一般人／新手的表與九宮格）；
 * 關鍵票／全部投票 → 數據分析 › 派隊與投票 › 決定性票／關鍵外白內黑（2026-12-02 前在戰績排行）（範圍、「關鍵票／全部投票」與八格對率小分頁先記住，那一頁掛載時讀到；最上面就是分組九宮格）。
 */
export function openDiscoveryLink(link: FindingLink): void {
  if (link.kind === 'twoRedCohort') {
    useGameStore.setState({ gameState: 'analysis' });
    useDiscoveryNav.getState().openView('twoRedCohort');
  } else {
    rememberSectionTab(DECISIVE_COHORT_KIND_KEY, link.kind === 'decisiveBoardAll' ? 'all' : 'decisive');
    // 卡片的數字是八格對率；上次停在「場外藍票」也要切回八格
    rememberSectionTab(DECISIVE_COHORT_VIEW_KEY, 'cells');
    openDecisiveAnalysis(link.scope ?? 'r35');
    return;
  }
  window.scrollTo({ top: 0 });
}
