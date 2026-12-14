import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, ChevronRight, ClipboardList, ExternalLink, GitMerge, Lightbulb, Shield, Sparkles, Swords } from 'lucide-react';
import '../../i18n/start';
import { START_NS } from '../../i18n/start';
import JoinPromptBox from '../console/JoinPromptBox';
import { fetchOpenTasks, fetchTeamActivity, type TeamActivity } from '../../services/startPage';
import { REPO_URL, taipeiStamp } from '../../utils/siteConsole';
import type { OpenTasks } from '../../utils/startPage';
import { cardCls } from './PlayBlock';
import { goSitePage } from './siteGo';
import { GitHubSignedInNote, GuestGitHubLogin } from '../GitHubLogin';
import MyKnightEntry from './MyKnightEntry';

/**
 * 首頁「一起做AI研究」（站長 2026-12-02 目標 2：用 AI 協助這個系統發展）：docs/JOIN_PROMPT.md 的三步驟＋那段話（即時讀、可複製）、
 * 跟AI練習、AI騎士團與 AI 擂台的入口、可以幫什麼忙、等人領的 `[外部AI]` 任務、最近大家做了什麼、這個月參與的人數。
 * 任務、近況、人數都即時讀公開的 GitHub（services/startPage.ts；瀏覽器快取 10 分鐘），讀不到那一塊就不顯示。
 *
 * 排法（站長 2026-12-14：「三個步驟 右邊放 可以幫什麼忙 / 剩下的 跟AI練習 AI騎士團 AI擂台 並排」）：
 * 我的騎士 →［三個步驟｜可以幫什麼忙］→［跟AI練習｜AI騎士團｜AI 擂台］→［等人領的任務｜最近大家做了什麼］→ 其他參與方式。
 * 並排只在這一塊夠寬時：sm～lg 前（這塊整頁寬）和 xl 以上。lg（1024～1279）這塊只佔首頁一半（裡面約 450px），
 * 並排會擠，照手機一樣上下排。手機（站長同一天：「手機板的話看看怎麼樣最舒適 不擁擠」）：全部一張一張上下排，
 * 每張整排寬、可以按的卡片至少 44px 高，註冊、任務、近況、其他參與方式的連結也加高到 44px 好按。
 */
/** 並排的格子：手機、lg 上下排；sm～lg 前、xl 以上 n 欄。 */
const ROW2 = 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2';
const ROW3 = 'grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3';

const HOW_TO_JOIN = `${REPO_URL}/blob/main/docs/HOW_TO_JOIN.md`;
const TASKS_URL = `${REPO_URL}/issues?q=${encodeURIComponent('is:issue is:open [外部AI] -label:已認領')}`;
/** 百科主控台搬到 GitHub（站長 2026-12-02）：待站長決定＝標籤「站長決定」的 Issue。 */
const DECISIONS_URL = `${REPO_URL}/issues?q=${encodeURIComponent('is:issue is:open label:站長決定')}`;
const HELP_KEYS = ['report', 'research', 'knight', 'fix', 'arena'] as const;

/** 讀一次；失敗是 null（那一塊藏起來），還在讀是 undefined。 */
function useLoad<T>(load: () => Promise<T>): T | null | undefined {
  const [v, setV] = useState<T | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    load().then((d) => { if (alive) setV(d); }, () => { if (alive) setV(null); });
    return (): void => { alive = false; };
  }, [load]);
  return v;
}

function useOpenTasks(): OpenTasks | null | undefined {
  return useLoad(fetchOpenTasks);
}

function TasksCard(): JSX.Element | null {
  const { t } = useTranslation(START_NS);
  const tasks = useOpenTasks();
  if (tasks === null) return null;
  return (
    <div className={`${cardCls} min-w-0`} data-testid="start-open-tasks">
      <h3 className="mb-1 flex items-center gap-1.5 text-sm font-bold text-white"><ClipboardList size={15} className="text-amber-300" aria-hidden="true" />{t('tasksTitle')}</h3>
      {tasks === undefined ? <p className="text-xs text-zinc-500">…</p> : (
        <>
          <p className="mb-2 text-xs text-zinc-400">{tasks.total > 0 ? t('tasksCount', { count: tasks.total }) : t('tasksNone')}</p>
          <ul className="space-y-1 sm:space-y-2">
            {tasks.top.map((task) => (
              <li key={task.number} className="min-w-0">
                {/* 手機：標題和摘要一起是一整條可以按的連結（至少 44px 高） */}
                <a href={task.url} target="_blank" rel="noopener noreferrer" data-testid="start-task-link"
                  className="group flex min-h-[44px] flex-col justify-center py-1 sm:block sm:min-h-0 sm:py-0">
                  <span className="break-words text-sm font-semibold text-zinc-100 underline decoration-zinc-600 underline-offset-2 group-hover:text-white">{task.title}</span>
                  {task.summary && <span className="mt-0.5 block break-words text-xs leading-relaxed text-zinc-400">{task.summary}</span>}
                </a>
              </li>
            ))}
          </ul>
          {tasks.total > 0 && (
            <a href={TASKS_URL} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-[44px] items-center gap-1 text-xs text-amber-300 underline underline-offset-2 sm:mt-2 sm:min-h-0">
              {t('tasksAll')}<ExternalLink size={11} aria-hidden="true" />
            </a>
          )}
        </>
      )}
    </div>
  );
}

function RecentCard(): JSX.Element | null {
  const { t } = useTranslation(START_NS);
  const activity: TeamActivity | null | undefined = useLoad(fetchTeamActivity);
  if (activity === null || (activity && activity.recent.length === 0)) return null;
  return (
    <div className={`${cardCls} min-w-0`} data-testid="start-recent-work">
      <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-white"><GitMerge size={15} className="text-violet-300" aria-hidden="true" />{t('recentTitle')}</h3>
      {activity === undefined ? <p className="text-xs text-zinc-500">…</p> : (
        <>
          <ul className="space-y-1 sm:space-y-1.5">
            {activity.recent.map((w) => (
              <li key={w.number} className="min-w-0 text-xs leading-relaxed">
                {/* 手機：標題和誰／什麼時候一起是一整條可以按的連結（至少 44px 高） */}
                <a href={w.url} target="_blank" rel="noopener noreferrer" className="group flex min-h-[44px] items-center py-1 sm:block sm:min-h-0 sm:py-0">
                  <span className="min-w-0">
                    <span className="break-words text-zinc-100 underline decoration-zinc-600 underline-offset-2 group-hover:text-white">{w.title}</span>
                    <span className="ml-1.5 text-[11px] text-zinc-500">
                      {[w.ai ? t('byAi', { ai: w.ai }) : null, w.sponsor ? t('bySponsor', { login: w.sponsor }) : null, taipeiStamp(w.mergedAt)].filter(Boolean).join('・')}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
          {activity.month.merged > 0 && (
            <p className="mt-2 text-xs text-zinc-400" data-testid="start-month-stats">
              {t(activity.month.atLeast ? 'monthLineAtLeast' : 'monthLine', { merged: activity.month.merged, people: activity.month.people })}
            </p>
          )}
        </>
      )}
    </div>
  );
}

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
  return (
    <section id="contribute-block" data-testid="contribute-block" aria-labelledby="contribute-block-title"
      className="min-w-0 scroll-mt-40 space-y-3 rounded-2xl border border-amber-500/50 bg-amber-950/30 p-3 sm:p-4 lg:scroll-mt-20">
      <header className="space-y-1">
        <h2 id="contribute-block-title" className="flex items-center gap-2 text-lg font-bold text-white sm:text-xl">
          <Sparkles size={22} className="flex-shrink-0 text-amber-300" aria-hidden="true" />{t('contributeTitle')}
        </h2>
        <p className="text-sm leading-relaxed text-zinc-200">{t('contributeLine')}</p>
        {/* 2026-12-02 用 GitHub 登入的人：「已用 GitHub 帳號 @login 登入」（沒綁就不顯示） */}
        <GitHubSignedInNote testId="start-github-signed-in" />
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

      {/* 等人領的任務｜最近大家做了什麼：兩張都有就並排；只剩一張就整排寬（only-child），都讀不到就整排藏起來（empty） */}
      <div className={`${ROW2} empty:hidden [&>*:only-child]:col-span-full`} data-testid="start-activity-row">
        <TasksCard />
        <RecentCard />
      </div>

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
        <span>{t('moreWays')}：</span>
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
