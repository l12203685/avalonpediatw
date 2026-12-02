import { useTranslation } from 'react-i18next';
import { BookOpen, Bot, ChevronRight, ExternalLink, HelpCircle, Play, Tv, Users } from 'lucide-react';
import { PLAY_PLATFORM_URL } from '@avalon/shared';
import '../../i18n/start';
import { BEGINNER_READS, START_NS } from '../../i18n/start';
import { DISCORD_URL, LINE_GROUP_URL, goSitePage } from './siteGo';

/**
 * 「來玩」（站長 2026-12-02 目標 1：加入群組來玩阿瓦隆）：加入群組、怎麼開局、每日一題、先跟 AI 練習、新手先讀。
 * 首頁和「來玩」頁共用。新手文章是百科裡現有的（i18n/start.ts 的 BEGINNER_READS），這裡不寫新的攻略。
 */

export const cardCls = 'rounded-xl border border-zinc-800 bg-zinc-900/85 p-3 sm:p-4';
const outBtn = 'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold transition-colors';

export function JoinGroupButtons({ size = 'md' }: { size?: 'md' | 'lg' }): JSX.Element {
  const { t } = useTranslation(START_NS);
  const big = size === 'lg' ? 'min-h-[44px] text-base' : '';
  return (
    <div className="grid grid-cols-2 gap-2">
      <a href={LINE_GROUP_URL} target="_blank" rel="noopener noreferrer" data-testid="start-join-line"
        className={`${outBtn} ${big} bg-emerald-500 text-black hover:bg-emerald-400`}>
        <Users size={16} aria-hidden="true" className="flex-shrink-0" />{t('joinLine')}
      </a>
      <a href={DISCORD_URL} target="_blank" rel="noopener noreferrer" data-testid="start-join-discord"
        className={`${outBtn} ${big} bg-indigo-500 text-white hover:bg-indigo-400`}>
        <Users size={16} aria-hidden="true" className="flex-shrink-0" />{t('joinDiscord')}
      </a>
    </div>
  );
}

/**
 * onHome：首頁上面的大入口已經有標題和加入群組的按鈕，這裡不再重複（標題只在手機上留一個小的，桌機排在入口正下方）。
 */
export default function PlayBlock({ onHome = false }: { onHome?: boolean }): JSX.Element {
  const { t } = useTranslation(START_NS);
  return (
    <section id="play-block" data-testid="play-block" className="min-w-0 scroll-mt-28 space-y-3" aria-labelledby="play-block-title">
      {onHome ? (
        <h2 id="play-block-title" className="flex items-center gap-2 text-base font-bold text-emerald-200 lg:sr-only">
          <Users size={18} aria-hidden="true" />{t('playTitle')}
        </h2>
      ) : (
        <header className="space-y-1">
          <h2 id="play-block-title" className="flex items-center gap-2 text-lg font-bold text-white">
            <Users size={20} className="text-emerald-300" aria-hidden="true" />{t('playTitle')}
          </h2>
          <p className="text-sm leading-relaxed text-zinc-300">{t('playLine')}</p>
        </header>
      )}

      {!onHome && <JoinGroupButtons size="lg" />}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className={cardCls}>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-white"><Play size={15} className="text-amber-300" aria-hidden="true" />{t('howTitle')}</h3>
          <ol className="list-decimal space-y-1 pl-5 text-sm leading-relaxed text-zinc-300">
            <li>{t('how1')}</li>
            <li>{t('how2')}</li>
            <li>{t('how3')}</li>
          </ol>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <a href={PLAY_PLATFORM_URL} target="_blank" rel="noopener noreferrer" data-testid="start-play-site"
              className={`${outBtn} bg-amber-400 text-black hover:bg-amber-300`}>
              {t('playSite')}<ExternalLink size={13} aria-hidden="true" />
            </a>
            <a href="#seat-filler" className={`${outBtn} border border-zinc-700 bg-zinc-900 font-semibold text-zinc-200 hover:bg-zinc-800`}>
              {t('seatFill')}
            </a>
          </div>
        </div>

        <div className={cardCls}>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-white"><Bot size={15} className="text-sky-300" aria-hidden="true" />{t('practiceTitle')}</h3>
          <p className="text-sm leading-relaxed text-zinc-300">{t('practiceBody')}</p>
          <button type="button" onClick={() => goSitePage('practice')} data-testid="start-practice"
            className={`${outBtn} mt-2.5 bg-sky-500 text-black hover:bg-sky-400`}>
            {t('practiceCta')}<ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>

        <div className={cardCls}>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-white"><HelpCircle size={15} className="text-rose-300" aria-hidden="true" />{t('dailyTitle')}</h3>
          <p className="text-sm leading-relaxed text-zinc-300">{t('dailyBody')}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-xs text-zinc-400">{t('dailyCta')}：</span>
            <a href={LINE_GROUP_URL} target="_blank" rel="noopener noreferrer" className="text-emerald-300 underline underline-offset-2">LINE</a>
            <a href={DISCORD_URL} target="_blank" rel="noopener noreferrer" className="text-indigo-300 underline underline-offset-2">Discord</a>
          </div>
        </div>

        <div className={cardCls}>
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-white"><BookOpen size={15} className="text-amber-200" aria-hidden="true" />{t('readsTitle')}</h3>
          <ul className="space-y-1 text-sm" data-testid="start-beginner-reads">
            {BEGINNER_READS.map((id) => (
              <li key={id}>
                <a href={`#wiki=${id}`} className="inline-flex items-center gap-1 text-zinc-100 underline decoration-zinc-600 underline-offset-2 hover:text-white">
                  <ChevronRight size={13} className="flex-shrink-0 text-zinc-500" aria-hidden="true" />{t(`reads.${id}`)}
                </a>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
            <button type="button" onClick={() => goSitePage('wiki')} className="text-amber-300 underline underline-offset-2">{t('allArticles')}</button>
            <button type="button" onClick={() => goSitePage('streams')} className="inline-flex items-center gap-1 text-zinc-300 underline underline-offset-2">
              <Tv size={12} aria-hidden="true" />{t('watchStreams')}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
