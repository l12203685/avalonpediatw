/**
 * 網站數據頁跳說明頁的返回狀態與錨點工具（packages/web/src/utils/statsHelp.ts）的單元測試。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useGameStore } from '../../../web/src/store/gameStore';
import {
  STATS_HELP_ANCHOR,
  clearStatsHelpAnchor,
  openStatsHelp,
  peekStatsHelpAnchor,
  takeStatsHelpReturn,
} from '../../../web/src/utils/statsHelp';

describe('statsHelp 說明頁導覽狀態', () => {
  beforeEach(() => {
    useGameStore.setState({ gameState: 'home', statsFocus: null });
    takeStatsHelpReturn();
    clearStatsHelpAnchor();
  });

  it('初始狀態下返回頁面與待捲動錨點皆為 null', () => {
    expect(STATS_HELP_ANCHOR).toBe('stat-terms');
    expect(takeStatsHelpReturn()).toBeNull();
    expect(peekStatsHelpAnchor()).toBeNull();
  });

  it('從數據頁打開說明頁會記住原頁面、切到 help 並設定預設錨點', () => {
    useGameStore.setState({ gameState: 'analytics', statsFocus: { name: '測試員A', seq: 1 } });

    openStatsHelp();

    expect(useGameStore.getState().gameState).toBe('help');
    expect(useGameStore.getState().statsFocus).toBeNull();
    expect(peekStatsHelpAnchor()).toBe(STATS_HELP_ANCHOR);
    expect(takeStatsHelpReturn()).toBe('analytics');
    // takeStatsHelpReturn 取一次就清掉
    expect(takeStatsHelpReturn()).toBeNull();
  });

  it('支援自訂錨點與空字串錨點，且 peekStatsHelpAnchor 可重複讀取直到明確清除', () => {
    useGameStore.setState({ gameState: 'leaderboard' });

    openStatsHelp('elo-section');
    expect(peekStatsHelpAnchor()).toBe('elo-section');
    expect(peekStatsHelpAnchor()).toBe('elo-section'); // StrictMode 雙重讀取不應清除

    clearStatsHelpAnchor();
    expect(peekStatsHelpAnchor()).toBeNull();

    openStatsHelp('');
    expect(peekStatsHelpAnchor()).toBe('');
  });

  it('已在 help 頁面再次呼叫 openStatsHelp 不會把返回目標覆蓋成 help', () => {
    useGameStore.setState({ gameState: 'analysis' });
    openStatsHelp('first-anchor');

    // 此時 gameState 已是 help，再呼叫一次改錨點，returnTo 應維持原本的 analysis
    openStatsHelp('second-anchor');
    expect(useGameStore.getState().gameState).toBe('help');
    expect(peekStatsHelpAnchor()).toBe('second-anchor');
    expect(takeStatsHelpReturn()).toBe('analysis');
  });

  it('若一開始就在 help 頁面呼叫 openStatsHelp，返回目標維持 null', () => {
    useGameStore.setState({ gameState: 'help' });

    openStatsHelp('direct-anchor');

    expect(useGameStore.getState().gameState).toBe('help');
    expect(peekStatsHelpAnchor()).toBe('direct-anchor');
    expect(takeStatsHelpReturn()).toBeNull();
  });
});
