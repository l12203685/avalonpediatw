import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Shield } from 'lucide-react';
import '../../i18n/start';
import { START_NS } from '../../i18n/start';
import KnightAvatar from '../aiKnights/KnightAvatar';
import { getStoredToken } from '../../services/socket';
import { fetchMyKnight, fetchMyKnightSelfStatus } from '../../services/myKnight';
import { myKnightEntryView, type MyKnightEntryView } from '../../utils/myKnightEntry';
import { cardCls } from './PlayBlock';
import { goSitePage } from './siteGo';

/**
 * 首頁「一起做AI研究」最上面的「我的騎士」小卡（站長 2026-12-14：「我的騎士 可以放在首頁右邊 跟一起做AI 那塊放在一起」）。
 * 有騎士：頭貼＋名字＋還沒看完幾局＋打開我的騎士；登入但沒騎士：一行去認領；沒登入／訪客：不畫。完整內容還是在 #my-knight。
 */
export default function MyKnightEntry(): JSX.Element | null {
  const { t } = useTranslation(START_NS);
  const [view, setView] = useState<MyKnightEntryView>({ kind: 'hidden' });

  useEffect(() => {
    const token = getStoredToken();
    if (!token) return;
    let alive = true;
    void (async (): Promise<void> => {
      try {
        const me = await fetchMyKnight(token);
        const self = me.knight ? await fetchMyKnightSelfStatus(token).catch(() => null) : null;
        if (alive) setView(myKnightEntryView(me, self));
      } catch {
        // 沒登入正式帳號（401）或讀不到：不畫
      }
    })();
    return (): void => { alive = false; };
  }, []);

  if (view.kind === 'hidden') return null;
  const open = (): void => goSitePage('myKnight');

  if (view.kind === 'claim') {
    return (
      <button type="button" onClick={open} data-testid="start-my-knight-claim"
        className={`${cardCls} group flex w-full min-w-0 items-center gap-2 text-left transition-colors hover:border-zinc-600 hover:bg-zinc-900`}>
        <Shield size={16} className="flex-shrink-0 text-amber-300" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-sm font-bold text-white">{t('myKnight.title')}</span>
        <span className="text-xs text-zinc-400">{t('myKnight.claim')}</span>
        <ChevronRight size={15} aria-hidden="true" className="flex-shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5" />
      </button>
    );
  }

  return (
    <div className={`${cardCls} flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-sky-700/60`} data-testid="start-my-knight">
      <KnightAvatar name={view.name} size={36} fallback={<Shield size={22} className="flex-shrink-0 text-sky-300" aria-hidden="true" />} />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-zinc-400">{t('myKnight.title')}</p>
        <p className="break-words text-sm font-bold text-white" data-testid="start-my-knight-name">{view.name}</p>
        {view.pending !== null && (
          <p className={`text-xs ${view.pending > 0 ? 'text-amber-300' : 'text-zinc-400'}`} data-testid="start-my-knight-pending">
            {view.pending > 0 ? t('myKnight.pending', { count: view.pending }) : t('myKnight.allViewed')}
          </p>
        )}
      </div>
      <button type="button" onClick={open} data-testid="start-my-knight-open"
        className="inline-flex min-h-[40px] flex-shrink-0 items-center gap-1 rounded-lg bg-sky-500 px-3 text-sm font-bold text-black hover:bg-sky-400">
        {view.pending ? t('myKnight.review') : t('myKnight.open')}<ChevronRight size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
