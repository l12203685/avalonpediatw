import { AtSign, Instagram, MessageCircle, MessageSquare, Youtube } from 'lucide-react';
import { useGameStore, type GameState } from '../../store/gameStore';
import { rememberSitePage } from '../../utils/siteNav';
import { clearRecordsHash, closeRecords } from '../records/recordsLink';
import { clearAiGamesHash } from '../aiGames/aiGamesLink';
import { clearWikiHash } from '../wikiLink';

/** 牌譜紀錄「有問題的局」篩選記在這裡（pages/RecordsPage.tsx 的 PROBLEMS_KEY）；換了就發這個事件，開著的頁面跟著換。 */
export const RECORDS_PROBLEMS_KEY = 'records-problems-v1';
export const RECORDS_PROBLEMS_EVENT = 'avalon:records-problems';

/**
 * 換到網站的某一頁（導覽列、首頁的按鈕共用）：記住上層頁、清掉別頁留在網址上的 #records=… #ai-games=… #wiki=…，捲回最上面。
 * problems：打開牌譜紀錄時順便開／關「有問題的局」。
 */
export function goSitePage(state: GameState, opts: { problems?: boolean } = {}): void {
  rememberSitePage(state);
  if (opts.problems !== undefined) {
    try { window.localStorage.setItem(RECORDS_PROBLEMS_KEY, opts.problems ? '1' : '0'); } catch { /* 私密視窗 */ }
    window.dispatchEvent(new CustomEvent<boolean>(RECORDS_PROBLEMS_EVENT, { detail: opts.problems }));
  }
  // 先換頁：歷史紀錄多一筆乾淨網址，原本那一筆的 #records=… 留著，按上一頁就回得去（utils/pageHistory.ts）
  useGameStore.getState().setGameState(state);
  if (state === 'records') closeRecords(); // 正在看一局時按「牌譜紀錄」：回到清單
  else clearRecordsHash();
  clearAiGamesHash();
  if (state !== 'wiki') clearWikiHash();
  window.scrollTo({ top: 0 });
}

/** 社群連結（原 Linktree）。short = 手機上的字（Edward 的寫法 LINE／DC／IG／YT）。 */
export const COMMUNITY_LINKS = [
  { key: 'line', label: 'LINE', short: 'LINE', href: 'https://line.me/ti/g/oO5RUpWeoj', Icon: MessageCircle },
  { key: 'discord', label: 'Discord', short: 'DC', href: 'https://discord.com/invite/mBqFqM2TXs', Icon: MessageSquare },
  { key: 'instagram', label: 'Instagram', short: 'IG', href: 'https://www.instagram.com/avalonpediatw/', Icon: Instagram },
  { key: 'youtube', label: 'YouTube', short: 'YT', href: 'https://www.youtube.com/@AvalonPediaTW', Icon: Youtube },
  // 站長 2026-12-02 給的官方帳號（lucide 0.294 沒有 Threads 圖示，用 @ 代替）
  { key: 'threads', label: 'Threads', short: 'Threads', href: 'https://www.threads.com/@avalonpediatw', Icon: AtSign },
] as const;

export const LINE_GROUP_URL = COMMUNITY_LINKS[0].href;
export const DISCORD_URL = COMMUNITY_LINKS[1].href;
