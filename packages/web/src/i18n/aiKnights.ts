/**
 * 「AI騎士團」頁 strings (namespace `aiKnights`)。站長 2026-11-26：「可以把百科系統跟網站裡面 與百科AI有關 包括我剛剛提到的
 * 代理騎士擂台 全部挪到一個頁面下 頁面名稱看你建議 / 以後整個系統裡面的百科AI 都改名成 AI騎士_{風格}_{##} / 如果風格沒指定
 * 就是「百科」 就是目前訓練出來的」。頁面：components/aiKnights/AiKnightsHub.tsx。
 */
import { registerNamespaceBundles } from './index';

export const AI_KNIGHTS_NS = 'aiKnights';

const zhTW = {
  title: 'AI騎士團',
  intro: 'AI騎士的對局、擂台、練習都在這裡。',
  tabs: {
    games: '對局',
    history: '優化歷程',
    arena: '擂台',
    mine: '我的騎士',
    practice: '練習',
    collab: '一起改',
  },
  tabsLabel: 'AI騎士團的分頁',
  names: 'AI騎士_玩家ID＝學那位玩家的打法。',
  mine: {
    title: '我的騎士',
    intro: '登入並認領你的玩家 ID，就能看到你的 AI騎士。',
    loginTitle: '先登入',
    loginBody: '認領要用 Email 帳號登入（訪客不行），沒有爭議就立刻生效。',
    loginGo: '前往登入',
    practiceHint: '練習台可以指定它上桌，跟它打一局。',
    practiceGo: '跟 AI騎士 練習',
  },
  train: {
    title: '用我的練習局訓練我的 AI騎士',
    toggle: '用我的練習局訓練我的 AI騎士',
    on: '開',
    off: '關',
    what: '用你登入時打的練習局（只看你的座位），讓你的 AI騎士 更像你。',
    stop: '關掉會立刻停用，並清除學到的設定。',
    public: '綁 GitHub 的話，學到的設定會公開；牌局內容不公開。',
    update: '用我的練習局更新',
    running: '更新中…大約一分鐘',
    needGames: '至少要 {{n}} 局打完的練習局。',
    nextAt: '下次可以更新：{{time}}',
    lastNone: '還沒更新過。',
    lastTooFew: '上次只找到 {{games}} 局打完的練習局，至少要 {{n}} 局。',
    lastChanged: '上次（{{time}}）用了 {{games}} 局，改了：',
    lastSame: '上次（{{time}}）用了 {{games}} 局：沒有變化。',
    lastError: '上次沒有更新成功，請晚點再試。',
    using: '目前用著 {{games}} 局練習局學到的設定（{{time}}）。',
  },
  self: {
    chart: '牌譜圖表',
    text: '文字牌譜',
    focus: '先看這裡',
    rowToggle: '理由／改',
    sameHint: '點文字紀錄旁的按鈕看理由、改；沒改的，按「這局看完了」就算像你。',
    reasonsShow: '展開理由',
    reasonsHide: '收起理由',
    reason: '理由',
    noSteps: '這條線你的 AI 沒有動作。',
    lakeSaw: { good: '實際驗到：好人', evil: '實際驗到：壞人' },
  },
  join: {
    title: '想做自己的 AI騎士？',
    body: '註冊 GitHub，把這段話貼給你的 AI（ChatGPT、Claude、Gemini 都行），它會帶你做。不用寫程式。',
    button: '打開要貼給 AI 的那段話',
    advanced: '進階說明（開發者）',
  },
};

const en: typeof zhTW = {
  title: 'AI Knights',
  intro: 'AI Knight games, arena and practice, all here.',
  tabs: {
    games: 'Games',
    history: 'Progress',
    arena: 'Arena',
    mine: 'My knight',
    practice: 'Practice',
    collab: 'Improve',
  },
  tabsLabel: 'AI Knights sections',
  names: 'AI騎士_<player ID> = learned from that player\'s games.',
  mine: {
    title: 'My knight',
    intro: 'Sign in and claim your player ID to see your AI Knight.',
    loginTitle: 'Sign in first',
    loginBody: 'Claiming needs an email sign-in (not guest); it takes effect right away unless the ID is disputed.',
    loginGo: 'Sign in',
    practiceHint: 'You can seat it at the practice table and play a game against it.',
    practiceGo: 'Practice with AI Knights',
  },
  train: {
    title: 'Train my AI Knight with my practice games',
    toggle: 'Train my AI Knight with my practice games',
    on: 'On',
    off: 'Off',
    what: 'Uses your signed-in practice games (your seat only) to make your AI Knight play more like you.',
    stop: 'Turning it off stops it at once and removes what it learned.',
    public: 'If bound to GitHub, the learned settings are public; game content never is.',
    update: 'Update from my practice games',
    running: 'Updating… about a minute',
    needGames: 'Needs at least {{n}} finished practice games.',
    nextAt: 'Next update available: {{time}}',
    lastNone: 'Not updated yet.',
    lastTooFew: 'Last time only {{games}} finished practice games were found; at least {{n}} are needed.',
    lastChanged: 'Last time ({{time}}), {{games}} games were used. Changed:',
    lastSame: 'Last time ({{time}}), {{games}} games were used: no change.',
    lastError: 'The last update did not finish. Please try again later.',
    using: 'Currently using settings learned from {{games}} practice games ({{time}}).',
  },
  self: {
    chart: 'Record chart',
    text: 'Text record',
    focus: 'Look here first',
    rowToggle: 'Reason / change',
    sameHint: 'Tap the button beside a record line for the reason or to change it; anything unchanged counts as like you when you mark the game viewed.',
    reasonsShow: 'Show reasons',
    reasonsHide: 'Hide reasons',
    reason: 'Reason',
    noSteps: 'Your AI made no moves on this line.',
    lakeSaw: { good: 'Actually saw: good', evil: 'Actually saw: evil' },
  },
  join: {
    title: 'Want your own AI Knight?',
    body: 'Sign up for GitHub and paste this text to your AI (ChatGPT, Claude, Gemini all work); it walks you through. No coding needed.',
    button: 'Open the text to paste to your AI',
    advanced: 'Advanced notes (developers)',
  },
};

registerNamespaceBundles(AI_KNIGHTS_NS, zhTW, en);
