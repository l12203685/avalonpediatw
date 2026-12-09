import { useTranslation } from 'react-i18next';
import { BookOpen, Bot, ChevronRight, ExternalLink, HelpCircle, Play, Shield, Tv, Users } from 'lucide-react';
import { PLAY_PLATFORM_URL } from '@avalon/shared';
import '../../i18n/start';
import { BEGINNER_READS, START_NS } from '../../i18n/start';
import { COMMUNITY_LINKS, DISCORD_URL, LINE_GROUP_URL, goSitePage } from './siteGo';
import DailyQuizLive from './DailyQuizLive';

/**
 * 首頁「一起玩阿瓦隆」（站長 2026-12-02 目標 1：加入群組來玩阿瓦隆）。第二輪：「[一起玩阿瓦隆] => 就應該包含
 * 群組(line/dc), 開局, AI騎士補位, AI練習局」——這四張在前，後面是每日一題、新手先讀。
 * 第三輪：「社群的 IG/YT直撥回放 現在還有 threads 可以放到 [一起玩阿瓦隆] 這個區塊下」——群組那張多一排 IG、YT、直播回放。
 * 與 AI 練習只有這一個入口（「跟AI練習 (你對上AI，隨時開局，不用登入)」，整張卡都可以按）。
 * 每日一題下面接 DailyQuizLive：現在 LINE／Discord 開著的每日思考題（題目、怎麼答、截止時間；公布後顯示答案與牌譜連結）。
 * 新手文章是百科裡現有的（i18n/start.ts 的 BEGINNER_READS），這裡不寫新的攻略。
 */

export const cardCls = 'rounded-xl border border-zinc-800 bg-zinc-900/85 p-3 sm:p-4';
export const outBtn = 'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold transition-colors';
const h3Cls = 'mb-2 flex items-center gap-1.5 text-sm font-bold text-white';
const chip = 'inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-semibold text-zinc-200 transition-colors hover:bg-zinc-800 hover:text-white';
/** LINE、Discord 已經是上面的大按鈕；這裡是 IG、YT、Threads（站長 2026-12-02 給了 Threads 官方帳號）。 */
const FOLLOW_LINKS = COMMUNITY_LINKS.filter((l) => l.key === 'instagram' || l.key === 'youtube' || l.key === 'threads');

function JoinGroupButtons(): JSX.Element {
  return (
    <div className="grid grid-cols-2 gap-2">
      <a href={LINE_GROUP_URL} target="_blank" rel="noopener noreferrer" data-testid="start-join-line"
        className={`${outBtn} bg-emerald-500 text-black hover:bg-emerald-400`}>
        <Users size={16} aria-hidden="true" className="flex-shrink-0" />LINE
      </a>
      <a href={DISCORD_URL} target="_blank" rel="noopener noreferrer" data-testid="start-join-discord"
        className={`${outBtn} bg-indigo-500 text-white hover:bg-indigo-400`}>
        <Users size={16} aria-hidden="true" className="flex-shrink-0" />Discord
      </a>
    </div>
  );
}

export default function PlayBlock(): JSX.Element {
  const { t } = useTranslation(START_NS);
  return (
    <section id="play-block" data-testid="play-block" aria-labelledby="play-block-title"
      className="min-w-0 scroll-mt-40 space-y-3 rounded-2xl border border-emerald-500/50 bg-emerald-950/40 p-3 sm:p-4 lg:scroll-mt-20">
      <header className="space-y-1">
        <h2 id="play-block-title" className="flex items-center gap-2 text-lg font-bold text-white sm:text-xl">
          <Users size={22} className="flex-shrink-0 text-emerald-300" aria-hidden="true" />{t('playTitle')}
        </h2>
        <p className="text-sm leading-relaxed text-zinc-200">{t('playLine')}</p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className={cardCls} data-testid="start-play-groups">
          <h3 className={h3Cls}><Users size={15} className="text-emerald-300" aria-hidden="true" />{t('groupTitle')}</h3>
          <p className="mb-2.5 text-sm leading-relaxed text-zinc-300">{t('groupBody')}</p>
          <JoinGroupButtons />
          <p className="mb-1.5 mt-3 text-xs font-semibold text-zinc-400">{t('followTitle')}</p>
          <div className="flex flex-wrap gap-1.5" data-testid="start-follow">
            {FOLLOW_LINKS.map(({ key, label, href, Icon }) => (
              <a key={key} href={href} target="_blank" rel="noopener noreferrer" data-testid={`start-follow-${key}`} className={chip}>
                <Icon size={14} aria-hidden="true" className="flex-shrink-0" />{label}
              </a>
            ))}
            <button type="button" onClick={() => goSitePage('streams')} data-testid="start-streams" className={chip}>
              <Tv size={14} aria-hidden="true" className="flex-shrink-0" />{t('streamsLink')}
            </button>
          </div>
        </div>

        <div className={cardCls} data-testid="start-play-how">
          <h3 className={h3Cls}><Play size={15} className="text-amber-300" aria-hidden="true" />{t('howTitle')}</h3>
          <ol className="list-decimal space-y-1 pl-5 text-sm leading-relaxed text-zinc-300">
            <li>{t('how1')}</li>
            <li>{t('how2')}</li>
          </ol>
          <a href={PLAY_PLATFORM_URL} target="_blank" rel="noopener noreferrer" data-testid="start-play-site"
            className={`${outBtn} mt-2.5 bg-amber-400 text-black hover:bg-amber-300`}>
            {t('playSite')}<ExternalLink size={13} aria-hidden="true" />
          </a>
        </div>

        <div className={cardCls} data-testid="start-seat-fill">
          <h3 className={h3Cls}><Shield size={15} className="text-amber-200" aria-hidden="true" />{t('seatTitle')}</h3>
          <p className="text-sm leading-relaxed text-zinc-300">{t('seatBody')}</p>
          <a href="#seat-filler" className={`${outBtn} mt-2.5 border border-zinc-700 bg-zinc-900 font-semibold text-zinc-100 hover:bg-zinc-800`}>
            {t('seatFill')}<ChevronRight size={15} aria-hidden="true" />
          </a>
        </div>

        <button type="button" onClick={() => goSitePage('practice')} data-testid="start-practice"
          className={`${cardCls} group flex min-w-0 flex-col items-start gap-1.5 !border-sky-500/60 !bg-sky-950/50 text-left transition-colors hover:!border-sky-400 hover:!bg-sky-900/50`}>
          <span className="flex items-center gap-1.5 text-base font-bold text-sky-100">
            <Bot size={18} className="flex-shrink-0 text-sky-300" aria-hidden="true" />{t('practiceTitle')}
            <ChevronRight size={16} aria-hidden="true" className="flex-shrink-0 text-sky-300 transition-transform group-hover:translate-x-0.5" />
          </span>
          <span className="text-sm leading-relaxed text-zinc-300">{t('practiceBody')}</span>
        </button>

        <div className={cardCls}>
          <h3 className={h3Cls}><HelpCircle size={15} className="text-rose-300" aria-hidden="true" />{t('dailyTitle')}</h3>
          <p className="text-sm leading-relaxed text-zinc-300">{t('dailyBody')}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-xs text-zinc-400">{t('dailyCta')}：</span>
            <a href={LINE_GROUP_URL} target="_blank" rel="noopener noreferrer" className="text-emerald-300 underline underline-offset-2">LINE</a>
            <a href={DISCORD_URL} target="_blank" rel="noopener noreferrer" className="text-indigo-300 underline underline-offset-2">Discord</a>
          </div>
        </div>

        {/* 現在 LINE／Discord 開著的每日思考題（玩家建議：正在進行的每日一題顯示在平台上） */}
        <DailyQuizLive />

        <div className={cardCls}>
          <h3 className={h3Cls}><BookOpen size={15} className="text-amber-200" aria-hidden="true" />{t('readsTitle')}</h3>
          <ul className="space-y-1 text-sm" data-testid="start-beginner-reads">
            {BEGINNER_READS.map((id) => (
              <li key={id}>
                <a href={`#wiki=${id}`} className="inline-flex items-center gap-1 text-zinc-100 underline decoration-zinc-600 underline-offset-2 hover:text-white">
                  <ChevronRight size={13} className="flex-shrink-0 text-zinc-500" aria-hidden="true" />{t(`reads.${id}`)}
                </a>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => goSitePage('wiki')} className="mt-2 text-xs text-amber-300 underline underline-offset-2">{t('allArticles')}</button>
        </div>
      </div>
    </section>
  );
}
