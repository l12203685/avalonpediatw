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
  train: {
    title: '用我的練習局訓練我的 AI騎士',
    toggle: '用我的練習局訓練我的 AI騎士',
    on: '開',
    off: '關',
    what: '打開後按「用我的練習局更新」：伺服器會看你用這個帳號登入時打的練習局，只看你自己那個座位的決定，讓你的 AI騎士 投票、派隊、出任務、刺殺更像你。',
    only: '只用你自己的座位，機器人和別人的資料都不用。練習局的對手是機器人，所以算得比真人局輕；而且要在沒拿來學的那一半練習局上也更像你，才會真的改。',
    stop: '關掉：馬上停用，已經學到的也一起拿掉。練習局本身照原本的規則保留（最近 50 局、最多 30 天）後自動刪除。',
    public: '會公開的：騎士綁了 GitHub 的話，學到的開關值、用了幾局、更新時間會出現在公開的 /api/knights/public 和公開 repo 的騎士檔，跟真人局學到的開關一樣公開。不會公開的：任何一局的內容。沒綁 GitHub：只用在網站上的對局，不公開。',
    github: '綁了 GitHub：每天自動開 PR，把改動同步到你的騎士資料夾。',
    update: '用我的練習局更新',
    running: '更新中…大約一分鐘',
    needGames: '至少要 {{n}} 局打完的練習局。',
    nextAt: '下次可以更新：{{time}}',
    lastNone: '還沒更新過。',
    lastTooFew: '上次只找到 {{games}} 局打完的練習局，至少要 {{n}} 局。',
    lastChanged: '上次（{{time}}）用了 {{games}} 局，改了：',
    lastSame: '上次（{{time}}）用了 {{games}} 局：沒有比現在更像你，維持原樣。',
    lastError: '上次沒有更新成功，請晚點再試。',
    using: '目前用著 {{games}} 局練習局學到的設定（{{time}}）。',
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
  train: {
    title: 'Train my AI Knight with my practice games',
    toggle: 'Train my AI Knight with my practice games',
    on: 'On',
    off: 'Off',
    what: 'Turn this on, then press "Update from my practice games": the server looks at the practice games you played while signed in to this account, only at your own seat, and makes your AI Knight vote, pick teams, play quest cards and assassinate more like you.',
    only: 'Only your own seat is used — never the bots or other players. Practice opponents are bots, so practice counts less than real games, and a change is kept only if it also matches you better on the half of your practice games it did not learn from.',
    stop: 'Turning it off stops it right away and removes what it learned. Practice games themselves follow the usual rule (last 50 games, at most 30 days) and are deleted automatically.',
    public: 'What becomes public: if your knight is bound to GitHub, the learned switch values, number of games and update time appear on the public /api/knights/public and in your knight file in the public repo, just like the switches learned from real games. Never public: the content of any game. Not bound to GitHub: used only in games on this site, not published.',
    github: 'Bound to GitHub: a PR is opened every day to sync changes to your knight folder.',
    update: 'Update from my practice games',
    running: 'Updating… about a minute',
    needGames: 'Needs at least {{n}} finished practice games.',
    nextAt: 'Next update available: {{time}}',
    lastNone: 'Not updated yet.',
    lastTooFew: 'Last time only {{games}} finished practice games were found; at least {{n}} are needed.',
    lastChanged: 'Last time ({{time}}), {{games}} games were used. Changed:',
    lastSame: 'Last time ({{time}}), {{games}} games were used: nothing matched you better, so nothing changed.',
    lastError: 'The last update did not finish. Please try again later.',
    using: 'Currently using settings learned from {{games}} practice games ({{time}}).',
  },
  join: {
    title: 'Want your own AI Knight?',
    body: 'Sign up for GitHub and paste this text to your AI (ChatGPT, Claude, Gemini all work). It walks you through the rest. No coding needed.',
    button: 'Open the text to paste to your AI',
    advanced: 'Advanced (developers): style knobs, submitting and how ranking works',
  },
};

registerNamespaceBundles(AI_KNIGHTS_NS, zhTW, en);
