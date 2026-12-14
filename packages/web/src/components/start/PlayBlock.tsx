import { useTranslation } from 'react-i18next';
import { BookOpen, ChevronRight, ExternalLink, Play, Shield, Tv, Users } from 'lucide-react';
import { PLAY_PLATFORM_URL } from '@avalon/shared';
import '../../i18n/start';
import { BEGINNER_READS, START_NS } from '../../i18n/start';
import { COMMUNITY_LINKS, DISCORD_URL, LINE_GROUP_URL, goSitePage } from './siteGo';
import DailyQuizLive from './DailyQuizLive';

/**
 * 首頁「一起玩阿瓦隆」（站長 2026-12-02 目標 1：加入群組來玩阿瓦隆）。第二輪：「[一起玩阿瓦隆] => 就應該包含
 * 群組(line/dc), 開局, AI騎士補位, AI練習局」。
 * 第三輪：「社群的 IG/YT直撥回放 現在還有 threads 可以放到 [一起玩阿瓦隆] 這個區塊下」——群組那張多一排 IG、YT、直播回放。
 * 站長 2026-12-14：「AI騎士補位放到開局那個框框裡面 打開遊玩網站下方」「新手先看這邊 放到開局那個框框下方的另一個框框中」
 * 「那邊就純粹放真正的每日一題（跟 threads & IG 一致）」「直接給回覆區塊」。
 * 同一天：「與AI練習放到右邊 一起做AI研究好了」「[新手導讀] 看能不能放到"開局" 那塊」——跟AI練習搬到 ContributeBlock，
 * 新手先讀放進開局那張（AI騎士補位下面）。
 *   手機：群組 → 開局（含 AI騎士補位、新手先讀）→ 每日一題；
 *   桌機：群組｜開局 並排；每日一題橫跨兩欄（DailyQuizLive，可以直接作答）。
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
          {/* AI騎士補位：一行＋按鈕，緊接在「打開遊玩網站」下面 */}
          <div className="mt-2.5 border-t border-zinc-800 pt-2.5" data-testid="start-seat-fill">
            <p className="flex items-center gap-1.5 text-sm text-zinc-300">
              <Shield size={15} className="flex-shrink-0 text-amber-200" aria-hidden="true" />{t('seatBody')}
            </p>
            <a href="#seat-filler" className={`${outBtn} mt-2 border border-zinc-700 bg-zinc-900 font-semibold text-zinc-100 hover:bg-zinc-800`}>
              {t('seatFill')}<ChevronRight size={15} aria-hidden="true" />
            </a>
          </div>
          {/* 新手先讀：放在開局這張裡面（站長 2026-12-14），連結排成幾行、字小一點 */}
          <div className="mt-2.5 border-t border-zinc-800 pt-2.5" data-testid="start-reads">
            <h4 className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-zinc-400">
              <BookOpen size={13} className="flex-shrink-0 text-amber-200" aria-hidden="true" />{t('readsTitle')}
            </h4>
            <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-[13px]" data-testid="start-beginner-reads">
              {BEGINNER_READS.map((id) => (
                <li key={id}>
                  <a href={`#wiki=${id}`} className="inline-flex min-h-[28px] items-center text-zinc-100 underline decoration-zinc-600 underline-offset-2 hover:text-white">
                    {t(`reads.${id}`)}
                  </a>
                </li>
              ))}
              <li>
                <button type="button" onClick={() => goSitePage('wiki')} className="inline-flex min-h-[28px] items-center text-xs text-amber-300 underline underline-offset-2">{t('allArticles')}</button>
              </li>
            </ul>
          </div>
        </div>

        {/* 每日一題：跟 Threads／IG 同一題，直接在這裡作答 */}
        <DailyQuizLive />
      </div>
    </section>
  );
}
