import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, ChevronRight, ExternalLink, Lightbulb, Shield, Sparkles, Swords } from 'lucide-react';
import '../../i18n/start';
import { START_NS } from '../../i18n/start';
import JoinPromptBox from '../console/JoinPromptBox';
import { REPO_URL } from '../../utils/siteConsole';
import { dropOldStartCache } from '../../utils/startPage';
import { cardCls } from './PlayBlock';
import { goSitePage } from './siteGo';
import { GitHubSignedInNote, GuestGitHubLogin } from '../GitHubLogin';
import MyKnightEntry from './MyKnightEntry';
import { punct } from '../../i18n/tx';

/**
 * 首頁「一起做AI研究」（站長 2026-12-02 目標 2：用 AI 協助這個系統發展）：docs/JOIN_PROMPT.md 的三步驟＋那段話（即時讀、可複製）、
 * 跟AI練習、AI騎士團與 AI 擂台的入口、可以幫什麼忙。
 * 合併的修改和等人領的任務不放（站長 2026-12-22，見 utils/startPage.ts）。
 *
 * 排法（站長 2026-12-14：「三個步驟 右邊放 可以幫什麼忙 / 剩下的 跟AI練習 AI騎士團 AI擂台 並排」）：
 * 我的騎士 →［三個步驟｜可以幫什麼忙］→［跟AI練習｜AI騎士團｜AI 擂台］→ 其他參與方式。
 * 並排只在這一塊夠寬時：sm～lg 前（這塊整頁寬）和 xl 以上。lg（1024～1279）這塊只佔首頁一半（裡面約 450px），
 * 並排會擠，照手機一樣上下排。手機（站長同一天：「手機板的話看看怎麼樣最舒適 不擁擠」）：全部一張一張上下排，
 * 每張整排寬、可以按的卡片至少 44px 高，註冊、其他參與方式的連結也加高到 44px 好按。
 */
/** 並排的格子：手機、lg 上下排；sm～lg 前、xl 以上 n 欄。 */
const ROW2 = 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2';
const ROW3 = 'grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3';

const HOW_TO_JOIN = `${REPO_URL}/blob/main/docs/HOW_TO_JOIN.md`;
/** 百科主控台搬到 GitHub（站長 2026-12-02）：待站長決定＝標籤「站長決定」的 Issue。 */
// 不翻：GitHub 上的標籤名，網址用
const DECISIONS_URL = `${REPO_URL}/issues?q=${encodeURIComponent('is:issue is:open label:站長決定')}`;
const HELP_KEYS = ['report', 'research', 'knight', 'fix', 'arena'] as const;

/**
 * AI騎士團、AI 擂台（站長 2026-12-02：「[一起做AI研究] => 包含 你目前的說明以外 + AI騎士團, AI擂台」；不再放在「更多內容」）。
 * 跟AI練習（站長 2026-12-14：「與AI練習放到右邊 一起做AI研究好了」）排在它們前面；首頁只有這一個入口，整張卡都可以按。
 * 站長 2026-12-14：「跟AI練習 AI騎士團 AI擂台 並排」——三張一樣大一排；跟AI練習留天藍色，看得出是主要入口。
 */
const KNIGHT_LINKS = [
  { id: 'ai-knights', state: 'aiGames', Icon: Shield, tone: 'text-sky-300' },
  { id: 'arena', state: 'arena', Icon: Swords, tone: 'text-rose-300' },
] as const;

export default function ContributeBlock(): JSX.Element {
  const { t } = useTranslation(START_NS);
  useEffect(() => {
    try { dropOldStartCache(window.localStorage); } catch { /* 封鎖儲存：沒有東西可清 */ }
  }, []);
  return (
    <section id="contribute-block" data-testid="contribute-block" aria-labelledby="contribute-block-title"
      className="min-w-0 scroll-mt-40 space-y-3 rounded-2xl border border-amber-500/50 bg-amber-950/30 p-3 sm:p-4 lg:scroll-mt-20">
      <header className="space-y-1">
        {/* 2026-12-02 用 GitHub 登入的人：「已用 GitHub 帳號 @login 登入」（沒綁就不顯示）。手機排在標題下面整行顯示不截字，桌機放標題右邊（#663、#696） */}
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
          <h2 id="contribute-block-title" className="flex flex-shrink-0 items-center gap-2 text-lg font-bold text-white sm:text-xl">
            <Sparkles size={22} className="flex-shrink-0 text-amber-300" aria-hidden="true" />{t('contributeTitle')}
          </h2>
          <GitHubSignedInNote testId="start-github-signed-in" />
        </div>
        <p className="text-sm leading-relaxed text-zinc-200">{t('contributeLine')}</p>
      </header>

      {/* 我的騎士（站長 2026-12-14：跟一起做AI 放在一起；登入了才有內容） */}
      <MyKnightEntry />

      {/* 三個步驟｜可以幫什麼忙（站長 2026-12-14：「三個步驟 右邊放 可以幫什麼忙」） */}
      <div className={ROW2} data-testid="start-steps-row">
        <div id="join-prompt" className={`${cardCls} min-w-0 scroll-mt-40 space-y-2.5 border-amber-500/40`} data-testid="how-to-join">
          <h3 className="text-sm font-bold text-white">{t('stepsTitle')}</h3>
          <ol className="list-decimal space-y-1 pl-5 text-sm leading-relaxed text-zinc-300">
            <li>
              {t('step1')}{' '}
              <a href="https://github.com/signup" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center text-indigo-300 underline sm:inline sm:min-h-0">github.com/signup</a>
              {/* 訪客、server 設定好 GitHub 時：註冊完直接在這裡用 GitHub 登入（已登入就看上面那行「已用 GitHub 帳號 @login 登入」） */}
              <div className="mt-1.5">
                <GuestGitHubLogin testId="start-github-login" label={t('account.github')} hint={t('githubLoginHint')} />
              </div>
            </li>
            <li>{t('step2')}</li>
            <li>{t('step3')}</li>
          </ol>
          <JoinPromptBox rows={6} />
          <p className="text-xs leading-relaxed text-zinc-400">{t('rulesNote')}</p>
        </div>
        <div className={`${cardCls} min-w-0`} data-testid="start-help">
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-white"><Lightbulb size={15} className="text-emerald-300" aria-hidden="true" />{t('helpTitle')}</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-zinc-300">
            {HELP_KEYS.map((k) => <li key={k}>{t(`help.${k}`)}</li>)}
          </ul>
        </div>
      </div>

      <div className={ROW3} data-testid="start-knight-links">
        <button type="button" onClick={() => goSitePage('practice')} data-testid="start-practice"
          className={`${cardCls} group flex min-w-0 flex-col items-start gap-1 !border-sky-500/60 !bg-sky-950/50 text-left transition-colors hover:!border-sky-400 hover:!bg-sky-900/50`}>
          <span className="flex items-center gap-1.5 text-base font-bold text-sky-100">
            <Bot size={18} className="flex-shrink-0 text-sky-300" aria-hidden="true" />{t('practiceTitle')}
            <ChevronRight size={16} aria-hidden="true" className="flex-shrink-0 text-sky-300 transition-transform group-hover:translate-x-0.5" />
          </span>
          <span className="text-sm leading-relaxed text-zinc-300">{t('practiceBody')}</span>
        </button>
        {KNIGHT_LINKS.map(({ id, state, Icon, tone }) => (
          <button key={id} type="button" onClick={() => goSitePage(state)} data-testid={`start-${id}`}
            className={`${cardCls} group flex min-w-0 flex-col items-start gap-1 text-left transition-colors hover:border-zinc-600 hover:bg-zinc-900`}>
            <span className="flex items-center gap-1.5 text-sm font-bold text-white">
              <Icon size={16} className={`flex-shrink-0 ${tone}`} aria-hidden="true" />{t(`knights.${id}.title`)}
              <ChevronRight size={15} aria-hidden="true" className="flex-shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5" />
            </span>
            <span className="text-xs leading-relaxed text-zinc-400">{t(`knights.${id}.body`)}</span>
          </button>
        ))}
      </div>

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
        <span>{t('moreWays')}{punct('：')}</span>
        <a href={DECISIONS_URL} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center gap-1 text-amber-300 underline underline-offset-2 sm:min-h-0">
          {t('moreConsole')}<ExternalLink size={11} aria-hidden="true" />
        </a>
        <a href={HOW_TO_JOIN} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center gap-1 text-amber-300 underline underline-offset-2 sm:min-h-0">
          {t('moreGuide')}<ExternalLink size={11} aria-hidden="true" />
        </a>
      </p>
    </section>
  );
}
