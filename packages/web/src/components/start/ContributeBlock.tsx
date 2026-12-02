import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardList, ExternalLink, GitMerge, Lightbulb, Sparkles } from 'lucide-react';
import '../../i18n/start';
import { START_NS } from '../../i18n/start';
import JoinPromptBox from '../console/JoinPromptBox';
import { fetchOpenTasks, fetchTeamActivity, type TeamActivity } from '../../services/startPage';
import { REPO_URL, taipeiStamp } from '../../utils/siteConsole';
import type { OpenTasks } from '../../utils/startPage';
import { cardCls } from './PlayBlock';
import { goSitePage } from './siteGo';

/**
 * 「一起做」（站長 2026-12-02 目標 2：用 AI 協助這個系統發展）：docs/JOIN_PROMPT.md 的三步驟＋那段話（即時讀、可複製）、
 * 可以幫什麼忙、等人領的 `[外部AI]` 任務、最近大家做了什麼、這個月參與的人數。首頁和「一起做」頁共用。
 * 任務、近況、人數都即時讀公開的 GitHub（services/startPage.ts；瀏覽器快取 10 分鐘），讀不到那一塊就不顯示。
 */

const HOW_TO_JOIN = `${REPO_URL}/blob/main/docs/HOW_TO_JOIN.md`;
const TASKS_URL = `${REPO_URL}/issues?q=${encodeURIComponent('is:issue is:open [外部AI] -label:已認領')}`;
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

export function useOpenTasks(): OpenTasks | null | undefined {
  return useLoad(fetchOpenTasks);
}

function TasksCard(): JSX.Element | null {
  const { t } = useTranslation(START_NS);
  const tasks = useOpenTasks();
  if (tasks === null) return null;
  return (
    <div className={cardCls} data-testid="start-open-tasks">
      <h3 className="mb-1 flex items-center gap-1.5 text-sm font-bold text-white"><ClipboardList size={15} className="text-amber-300" aria-hidden="true" />{t('tasksTitle')}</h3>
      {tasks === undefined ? <p className="text-xs text-zinc-500">…</p> : (
        <>
          <p className="mb-2 text-xs text-zinc-400">{tasks.total > 0 ? t('tasksCount', { count: tasks.total }) : t('tasksNone')}</p>
          <ul className="space-y-2">
            {tasks.top.map((task) => (
              <li key={task.number} className="min-w-0">
                <a href={task.url} target="_blank" rel="noopener noreferrer" data-testid="start-task-link"
                  className="break-words text-sm font-semibold text-zinc-100 underline decoration-zinc-600 underline-offset-2 hover:text-white">
                  {task.title}
                </a>
                {task.summary && <p className="mt-0.5 break-words text-xs leading-relaxed text-zinc-400">{task.summary}</p>}
              </li>
            ))}
          </ul>
          {tasks.total > 0 && (
            <a href={TASKS_URL} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-amber-300 underline underline-offset-2">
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
    <div className={cardCls} data-testid="start-recent-work">
      <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-white"><GitMerge size={15} className="text-violet-300" aria-hidden="true" />{t('recentTitle')}</h3>
      {activity === undefined ? <p className="text-xs text-zinc-500">…</p> : (
        <>
          <ul className="space-y-1.5">
            {activity.recent.map((w) => (
              <li key={w.number} className="min-w-0 text-xs leading-relaxed">
                <a href={w.url} target="_blank" rel="noopener noreferrer" className="break-words text-zinc-100 underline decoration-zinc-600 underline-offset-2 hover:text-white">{w.title}</a>
                <span className="ml-1.5 text-[11px] text-zinc-500">
                  {[w.ai ? t('byAi', { ai: w.ai }) : null, w.sponsor ? t('bySponsor', { login: w.sponsor }) : null, taipeiStamp(w.mergedAt)].filter(Boolean).join('・')}
                </span>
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

/** onHome：首頁上面的大入口已經有標題和三個步驟，這裡只放那段話（＋複製）與下面的即時資料。 */
export default function ContributeBlock({ onHome = false }: { onHome?: boolean }): JSX.Element {
  const { t } = useTranslation(START_NS);
  return (
    <section id="contribute-block" data-testid="contribute-block" className="min-w-0 scroll-mt-28 space-y-3" aria-labelledby="contribute-block-title">
      {onHome ? (
        <h2 id="contribute-block-title" className="flex items-center gap-2 text-base font-bold text-amber-200 lg:sr-only">
          <Sparkles size={18} aria-hidden="true" />{t('contributeTitle')}
        </h2>
      ) : (
        <header className="space-y-1">
          <h2 id="contribute-block-title" className="flex items-center gap-2 text-lg font-bold text-white">
            <Sparkles size={20} className="text-amber-300" aria-hidden="true" />{t('contributeTitle')}
          </h2>
          <p className="text-sm leading-relaxed text-zinc-300">{t('contributeLine')}</p>
        </header>
      )}

      <div id="join-prompt" className={`${cardCls} scroll-mt-28 space-y-2.5 border-amber-500/40`} data-testid="how-to-join">
        <h3 className="text-sm font-bold text-white">{onHome ? t('promptTitle') : t('stepsTitle')}</h3>
        {!onHome && (
        <ol className="list-decimal space-y-1 pl-5 text-sm leading-relaxed text-zinc-300">
          <li>
            {t('step1')}{' '}
            <a href="https://github.com/signup" target="_blank" rel="noopener noreferrer" className="text-indigo-300 underline">github.com/signup</a>
          </li>
          <li>{t('step2')}</li>
          <li>{t('step3')}</li>
        </ol>
        )}
        <JoinPromptBox rows={onHome ? 5 : 7} />
        <p className="text-xs leading-relaxed text-zinc-400">{t('rulesNote')}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <TasksCard />
        <div className={cardCls}>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-white"><Lightbulb size={15} className="text-emerald-300" aria-hidden="true" />{t('helpTitle')}</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-zinc-300">
            {HELP_KEYS.map((k) => <li key={k}>{t(`help.${k}`)}</li>)}
          </ul>
        </div>
      </div>

      <RecentCard />

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
        <span>{t('moreWays')}：</span>
        <button type="button" onClick={() => goSitePage('siteConsole')} className="text-amber-300 underline underline-offset-2">{t('moreConsole')}</button>
        <button type="button" onClick={() => goSitePage('arena')} className="text-amber-300 underline underline-offset-2">{t('moreArena')}</button>
        <a href={HOW_TO_JOIN} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-amber-300 underline underline-offset-2">
          {t('moreGuide')}<ExternalLink size={11} aria-hidden="true" />
        </a>
      </p>
    </section>
  );
}
