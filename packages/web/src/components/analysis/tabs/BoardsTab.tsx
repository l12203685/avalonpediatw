import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import LeaderboardBoards from '../LeaderboardBoards';
import PeriodWinRates from '../PeriodWinRates';
import { BOARDS_PERSIST_KEY, DECISIVE_TAB, openDecisiveAnalysis } from '../decisive/decisiveLayout';
import { rememberSectionTab, storedSectionTab } from '../ui/SectionTabs';

/**
 * 排行：角色理論勝率排行等各榜 (LeaderboardBoards)。
 * (2026-10-14 從 AnalyticsPage 的 BoardsSection 拆成獨立檔案，內容不變)
 * (2026-10-14 Edward：「頁面不要拉太長，最好分頁切過去一頁可以顯示全部該分頁的內容」)
 *   各榜改成小分頁、一次一個榜。
 * (2026-10-26 篩選) 各榜隨篩選重算。
 * (2026-10-28 Edward：「精算榜呈現的內容是不是跟前面有點重複 應該可以合併? … 精準勝率怎麼算的有點看不懂 …
 *   倒是可以加 任務勝率 … 刺殺勝率」) 精算榜不再是排行的小分頁：期望勝與最終勝率重複、精準勝率是舊的任務口徑
 *   (三藍死算藍勝) 又不隨每日重算的口徑更新；任務勝率／刺殺勝率併進「理論勝率」表。LeaderboardV3Table 與
 *   /api/leaderboard/v3 保留，要恢復把 precision 傳回 LeaderboardBoards 即可。
 * (2026-11-11 Edward) 加「關鍵外白／內黑」(DecisiveBoard)：真的決定了提議過不過的藍方投票。
 * (站長 2026-12-02：「關鍵內黑外白應該放到數據分析區才對 不是勝率統計」) 搬到 數據分析 › 派隊與投票（CoreTabViews）。
 *   上次停在這裡那個小分頁的人，打開戰績排行時轉到新位置（一次；之後戰績排行從理論勝率開始）。
 */
export default function BoardsTab(): JSX.Element {
  const { t } = useTranslation('common');
  useEffect(() => {
    if (storedSectionTab(BOARDS_PERSIST_KEY) !== DECISIVE_TAB) return;
    rememberSectionTab(BOARDS_PERSIST_KEY, 'theory');
    openDecisiveAnalysis();
  }, []);
  return (
    <LeaderboardBoards
      winRates={{ label: t('analytics.winRates.tab'), content: <PeriodWinRates /> }}
    />
  );
}
