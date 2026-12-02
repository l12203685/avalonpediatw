/**
 * 「擂台」分頁 strings (namespace `arena`)。站長 2026-11-26：「我們有辦法提供個人AI的雛形嗎 然後他們再根據這個雛形
 * 送出自己認為的AI樣貌 以後就可以是一堆自建AI對戰」；2026-12-02 收攏：「現在的AI騎士頁有點太過複雜的 收攏精簡一點
 * 不用給太多細項參數 反正想訓練/建立/創造自己AI騎士的就直接透過自己的 github & AI 來進行就好」。
 * 頁面只留：有哪些騎士（名字、一句打法、強弱）、哪些能練習、精簡排行榜。開關、算法細節見 community-bots/README.md、docs/BOTS.md。
 */
import { registerNamespaceBundles } from './index';

export const ARENA_NS = 'arena';

const zhTW = {
  title: '擂台',
  intro: '每一位 AI騎士 都是同一個 AI，用一位玩家自己的真人牌局學出他的打法；AI騎士_百科 是目前訓練出來的那一隻。它們每天自動互打，排出強弱。',
  boardTitle: '排行榜',
  boardHint: '分數以 AI騎士_百科 為 1500，越高越強。標「可練習」的，可以在練習台找它對打。',
  loading: '讀取排行榜…',
  loadFailed: '還沒有排行榜，或暫時讀不到（每天凌晨更新）。',
  retry: '重新讀取',
  updatedDaily: '最後更新 {{time}}',
  stronger: '比百科強',
  weaker: '比百科弱',
  even: '和百科差不多',
  unrated: '還在排',
  baseline: '基準',
  example: '示範',
  practiceable: '可練習',
  by: '作者',
  referenceStyle: '目前訓練出來的那一隻，網站上正在用的。',
  showAll: '顯示全部（{{n}} 位）',
  showLess: '收起',
  practiceTitle: '跟 AI騎士 練習',
  practiceBody: '你和 9 位 AI騎士 打一局，不計戰績；上面標「可練習」的都可以指定上桌。',
  practiceGo: '去練習',
};

const en: typeof zhTW = {
  title: 'Arena',
  intro: 'Every AI Knight is the same AI, trained on one player\'s own games to play like them; AI騎士_百科 is the main one trained so far. They play each other every day and get ranked.',
  boardTitle: 'Leaderboard',
  boardHint: 'AI騎士_百科 is fixed at 1500; higher is stronger. Knights marked "practice" can be picked at the practice table.',
  loading: 'Loading the leaderboard…',
  loadFailed: 'No leaderboard yet, or it cannot be loaded right now (updated every night).',
  retry: 'Retry',
  updatedDaily: 'Updated {{time}}',
  stronger: 'stronger',
  weaker: 'weaker',
  even: 'about even',
  unrated: 'not ranked yet',
  baseline: 'baseline',
  example: 'demo',
  practiceable: 'practice',
  by: 'by',
  referenceStyle: 'The main knight trained so far, the one playing on the site.',
  showAll: 'Show all ({{n}})',
  showLess: 'Show fewer',
  practiceTitle: 'Practice with AI Knights',
  practiceBody: 'Play one unranked game with 9 AI Knights; any knight marked "practice" above can take a seat.',
  practiceGo: 'Practice',
};

registerNamespaceBundles(ARENA_NS, zhTW, en);
