/**
 * 「AI騎士團」頁 strings (namespace `aiKnights`)。站長 2026-11-26：「可以把百科系統跟網站裡面 與百科AI有關 包括我剛剛提到的
 * 代理騎士擂台 全部挪到一個頁面下 頁面名稱看你建議 / 以後整個系統裡面的百科AI 都改名成 AI騎士_{風格}_{##} / 如果風格沒指定
 * 就是「百科」 就是目前訓練出來的」。頁面：components/aiKnights/AiKnightsHub.tsx。
 */
import { registerNamespaceBundles } from './index';

export const AI_KNIGHTS_NS = 'aiKnights';

const zhTW = {
  title: 'AI騎士團',
  intro: '跟 AI騎士 有關的都在這裡：看它打過的局、它怎麼變強、擂台排行、跟它練習，也可以一起改它。',
  navLabel: 'AI騎士團',
  navShort: 'AI騎士',
  navTitle: 'AI騎士團：AI騎士的對局、優化歷程、擂台、練習',
  tabs: {
    games: '對局',
    history: '優化歷程',
    arena: '擂台',
    mine: '我的騎士',
    practice: '練習',
    collab: '一起改',
  },
  tabsLabel: 'AI騎士團的分頁',
  names: '名字：每一位都叫「AI騎士_玩家ID」＝用那位玩家自己的真人牌局學的；「AI騎士_百科」＝目前訓練出來的那一隻（以前叫「百科AI」）。同一桌有好幾個同一位時，座位名後面加編號（例：AI騎士_百科_03）。',
  mine: {
    title: '我的騎士',
    intro: '每位玩家都有一隻用自己真人牌局學的 AI騎士，名字是「AI騎士_你的玩家ID」。登入、認領你的 ID 之後，就能在這裡看到它。',
    loginTitle: '先登入',
    loginBody: '認領玩家 ID 要用 Email 帳號登入（訪客不行）。登入後送出「這個 ID 是我」，站長核准後就生效。',
    loginGo: '前往登入',
    practiceHint: '練習台可以指定它上桌，跟它打一局。',
    practiceGo: '跟 AI騎士 練習',
  },
  join: {
    title: '想做自己的 AI騎士？',
    body: '註冊 GitHub，把這段話貼給你的 AI（ChatGPT、Claude、Gemini 都可以），它會一步一步帶你做。不用會寫程式。',
    button: '打開要貼給 AI 的那段話',
    advanced: '進階（開發者）：打法開關、投稿和排名方式的說明',
  },
};

const en: typeof zhTW = {
  title: 'AI Knights',
  intro: 'Everything about the AI Knights in one place: the games they played, how they improved, the arena leaderboard, practice games, and how to help improve them.',
  navLabel: 'AI Knights',
  navShort: 'AI',
  navTitle: 'AI Knights: games, progress, arena and practice',
  tabs: {
    games: 'Games',
    history: 'Progress',
    arena: 'Arena',
    mine: 'My knight',
    practice: 'Practice',
    collab: 'Improve',
  },
  tabsLabel: 'AI Knights sections',
  names: 'Names: each knight is "AI騎士_<player ID>", learned from that player\'s own games; "AI騎士_百科" is the engine trained so far (it used to be called "百科AI"). When one knight takes several seats at a table, the seat names get a number (e.g. AI騎士_百科_03).',
  mine: {
    title: 'My knight',
    intro: 'Every player has an AI Knight learned from their own games, named "AI騎士_<your player ID>". Sign in and claim your ID to see yours here.',
    loginTitle: 'Sign in first',
    loginBody: 'Claiming a player ID needs an email account (guests cannot). After signing in, send "this ID is me"; it takes effect once the site owner approves it.',
    loginGo: 'Sign in',
    practiceHint: 'You can seat it at the practice table and play a game against it.',
    practiceGo: 'Practice with AI Knights',
  },
  join: {
    title: 'Want your own AI Knight?',
    body: 'Sign up for GitHub and paste this text to your AI (ChatGPT, Claude, Gemini all work). It walks you through the rest. No coding needed.',
    button: 'Open the text to paste to your AI',
    advanced: 'Advanced (developers): style knobs, submitting and how ranking works',
  },
};

registerNamespaceBundles(AI_KNIGHTS_NS, zhTW, en);
