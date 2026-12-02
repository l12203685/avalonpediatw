import { useTranslation } from 'react-i18next';
import { Bot, ChevronDown, Sparkles, Users } from 'lucide-react';
import '../i18n/start';
import { START_NS } from '../i18n/start';
import PlayBlock, { JoinGroupButtons } from '../components/start/PlayBlock';
import ContributeBlock, { useOpenTasks } from '../components/start/ContributeBlock';
import { goSitePage } from '../components/start/siteGo';

/**
 * 首頁（站長 2026-12-02：「我們最終目標是要引導他們 1 加入群組來玩阿瓦隆 2 用AI協助這個系統發展」）。
 * 一進來畫面上就是兩個大入口；下面是兩塊的完整內容（手機上下排、桌機左右排）。
 * 不放戰績牆、勝率表、調參細節（都在「更多」裡）。即時的只有跟兩個目標有關的：等人領的任務、最近大家做了什麼。
 */
function scrollToBlock(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export default function StartPage(): JSX.Element {
  const { t } = useTranslation(START_NS);
  const tasks = useOpenTasks();
  const tile = 'flex min-w-0 flex-col gap-2.5 rounded-2xl border p-4 sm:p-5';
  const jump = 'mt-auto inline-flex items-center gap-1 self-start text-sm font-semibold underline underline-offset-4';
  return (
    <div className="relative z-10 mx-auto max-w-6xl space-y-6 overflow-x-hidden px-4 pb-24 pt-4 text-white xl:max-w-7xl" data-testid="start-page">
      <header className="space-y-1">
        <h1 className="text-xl font-bold sm:text-2xl">{t('hello')}</h1>
        <p className="text-sm text-zinc-300">{t('helloLine')}</p>
      </header>

      <div className="grid gap-3 md:grid-cols-2" data-testid="start-entrances">
        <div className={`${tile} border-emerald-500/50 bg-emerald-950/60`} data-testid="start-entrance-play">
          <h2 className="flex items-center gap-2 text-lg font-bold sm:text-xl"><Users size={22} className="text-emerald-300" aria-hidden="true" />{t('playTitle')}</h2>
          <p className="text-sm leading-relaxed text-zinc-200">{t('playLine')}</p>
          <JoinGroupButtons />
          <button type="button" onClick={() => goSitePage('practice')} data-testid="start-entrance-practice"
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-sky-400/60 bg-zinc-950/60 px-3 py-2 text-sm font-bold text-sky-100 hover:bg-zinc-900">
            <Bot size={16} aria-hidden="true" />{t('practiceTitle')}
          </button>
          <button type="button" onClick={() => scrollToBlock('play-block')} className={`${jump} text-emerald-200`}>
            {t('goPlay')}<ChevronDown size={15} aria-hidden="true" />
          </button>
        </div>

        <div className={`${tile} border-amber-500/50 bg-amber-950/50`} data-testid="start-entrance-contribute">
          <h2 className="flex items-center gap-2 text-lg font-bold sm:text-xl"><Sparkles size={22} className="text-amber-300" aria-hidden="true" />{t('contributeTitle')}</h2>
          <p className="text-sm leading-relaxed text-zinc-200">{t('contributeLine')}</p>
          <ol className="list-decimal space-y-0.5 pl-5 text-sm text-zinc-200">
            <li>{t('step1')}</li>
            <li>{t('step2Short')}</li>
            <li>{t('step3')}</li>
          </ol>
          {tasks && tasks.total > 0 && <p className="text-xs text-amber-200" data-testid="start-entrance-tasks">{t('tasksCount', { count: tasks.total })}</p>}
          <button type="button" onClick={() => scrollToBlock('contribute-block')} data-testid="start-entrance-steps"
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-amber-400 px-3 py-2 text-sm font-bold text-black hover:bg-amber-300">
            {t('goContribute')}<ChevronDown size={15} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-2 lg:gap-6">
        <PlayBlock />
        <ContributeBlock promptRows={5} />
      </div>
    </div>
  );
}
