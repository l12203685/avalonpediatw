import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import '../i18n/start';
import { START_NS } from '../i18n/start';
import PlayBlock from '../components/start/PlayBlock';
import ContributeBlock from '../components/start/ContributeBlock';
import { parseStatsHash } from '../utils/statsLinks';
import { START_BLOCK_ID, type StartFocus } from '../utils/siteNav';

/**
 * 首頁（站長 2026-12-02：「我們最終目標是要引導他們 1 加入群組來玩阿瓦隆 2 用AI協助這個系統發展」）。
 * 第二輪（同一天）：「[首頁] 的 [一起玩阿瓦隆] => 就應該包含 群組(line/dc), 開局, AI騎士補位, AI練習局
 * [一起做AI研究] => 包含 你目前的說明以外 + AI騎士團, AI擂台」——首頁就是這兩塊（手機上下排、桌機左右排），
 * 不再另外放一排大入口（入口和下面的內容重複）。2026-12-14：跟AI練習搬到「一起做AI研究」，新手先讀放進開局那張。#play、#join 打開首頁並捲到那一塊（pages/PlayPage.tsx、ContributePage.tsx）。
 */
function scrollToBlock(focus: StartFocus, smooth: boolean): void {
  document.getElementById(START_BLOCK_ID[focus])?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
}

export default function StartPage({ focus }: { focus?: StartFocus }): JSX.Element {
  const { t } = useTranslation(START_NS);

  // 從 #play／#join 進來：捲到那一塊（等一個畫面，版面排好再捲）
  useEffect(() => {
    if (!focus) return;
    const id = window.requestAnimationFrame(() => scrollToBlock(focus, false));
    return (): void => window.cancelAnimationFrame(id);
  }, [focus]);

  // 已經在首頁時又點了 #play／#join 的連結（頁面不會重新打開）：一樣捲過去
  useEffect(() => {
    const onHash = (): void => {
      const link = parseStatsHash(window.location.hash);
      if (link?.kind === 'play' || link?.kind === 'contribute') scrollToBlock(link.kind, true);
    };
    window.addEventListener('hashchange', onHash);
    return (): void => window.removeEventListener('hashchange', onHash);
  }, []);

  const jump = 'inline-flex min-h-[36px] items-center gap-1 rounded-full border px-3 text-xs font-bold';
  return (
    <div className="relative z-10 mx-auto max-w-6xl space-y-5 overflow-x-hidden px-4 pb-24 pt-4 text-white xl:max-w-7xl" data-testid="start-page">
      <header className="space-y-1.5">
        <h1 className="text-xl font-bold sm:text-2xl">{t('hello')}</h1>
        <p className="text-sm text-zinc-300">{t('helloLine')}</p>
        {/* 手機上兩塊上下排，第二塊在很下面：給兩顆跳過去的小按鈕（桌機左右排，看得到兩塊，不用） */}
        <div className="flex flex-wrap gap-2 pt-0.5 lg:hidden">
          <button type="button" onClick={() => scrollToBlock('play', true)} className={`${jump} border-emerald-500/60 text-emerald-200`}>
            {t('playTitle')}<ChevronDown size={14} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => scrollToBlock('contribute', true)} className={`${jump} border-amber-500/60 text-amber-200`}>
            {t('contributeTitle')}<ChevronDown size={14} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <PlayBlock />
        <ContributeBlock />
      </div>
    </div>
  );
}
