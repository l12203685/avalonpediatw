import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Shield } from 'lucide-react';
import '../../i18n/start';
import { START_NS } from '../../i18n/start';
import KnightAvatar from '../aiKnights/KnightAvatar';
import { arrivingLoginToken } from '../../services/auth';
import { getStoredToken } from '../../services/socket';
import { fetchMyKnight, fetchMyKnightSelfStatus, type MyKnightResponse } from '../../services/myKnight';
import { useGameStore } from '../../store/gameStore';
import { myKnightAccountKey, myKnightEntrySlot, myKnightEntryView, myKnightTokenLikely, type MyKnightEntryLoaded } from '../../utils/myKnightEntry';
import { cardCls } from './PlayBlock';
import { goSitePage } from './siteGo';

/** 疊在同一格（撐高條和真正的卡共用）。 */
const CELL = 'col-start-1 row-start-1';
/** 還不知道是誰時最多留這麼久的位置（socket 第一次連線 10 秒逾時，再加退回訪客的時間）；連不上就收起來。 */
const WAIT_ACCOUNT_MS = 20_000;

/**
 * 首頁「一起做AI研究」最上面的「我的騎士」小卡（站長 2026-12-14：「我的騎士 可以放在首頁右邊 跟一起做AI 那塊放在一起」）。
 * 有騎士：頭貼＋名字＋還沒看完幾局＋打開我的騎士；登入但沒騎士：一行去認領；沒登入／訪客：不畫。完整內容還是在 #my-knight。
 * 跟著目前的帳號（currentPlayer）重讀：登入、登出、換帳號都會更新；訪客不打 API。
 * 正式帳號讀取中先留一樣高的位置（#568）：資料回來、看完狀態回來，下面的三步驟都不會被推動。
 */
export default function MyKnightEntry(): JSX.Element | null {
  const { t } = useTranslation(START_NS);
  const account = useGameStore((s) => myKnightAccountKey(s.currentPlayer));
  const known = useGameStore((s) => s.currentPlayer !== null);
  // 剛進站還不知道是誰：剛登入帶回來的（這時本機存的還是登入前那一顆，#663）、本機存的 token 像不像正式帳號（掛上時看一次）
  const [tokenLikely] = useState(() => myKnightTokenLikely(arrivingLoginToken() ?? getStoredToken(), Date.now()));
  const [gaveUp, setGaveUp] = useState(false);
  // 讀到的結果連同是哪個帳號讀的一起存：帳號換了，舊的就不畫
  const [loaded, setLoaded] = useState<MyKnightEntryLoaded | null>(null);

  useEffect(() => {
    if (known) return;
    const id = window.setTimeout(() => setGaveUp(true), WAIT_ACCOUNT_MS);
    return (): void => window.clearTimeout(id);
  }, [known]);

  useEffect(() => {
    if (!account) return;
    let alive = true;
    void (async (): Promise<void> => {
      const token = getStoredToken();
      let me: MyKnightResponse | null = null;
      try {
        if (token) me = await fetchMyKnight(token);
      } catch {
        // 讀不到：下面當成沒有
      }
      if (!alive) return;
      if (!token || !me) {
        setLoaded({ account, view: { kind: 'hidden' } }); // 讀不到／沒有 token：不畫，也不再留位置
        return;
      }
      setLoaded({ account, view: myKnightEntryView(me, null) }); // 先畫名字，看完狀態讀到再補數字
      if (!me.knight) return;
      const self = await fetchMyKnightSelfStatus(token).catch(() => null);
      if (alive) setLoaded({ account, view: myKnightEntryView(me, self) });
    })();
    // 帳號換了／登出：丟掉這個帳號讀到的結果，同一個帳號再登入時重新讀，不會先閃舊的
    return (): void => { alive = false; setLoaded(null); };
  }, [account]);

  const view = myKnightEntrySlot({ account, known: known || gaveUp, tokenLikely }, loaded);
  if (view.kind === 'hidden') return null;
  const open = (): void => goSitePage('myKnight');

  // 三種狀態一樣高：第一格是看不見的撐高條（＝有騎士那張的三行字），真正的卡疊在同一格；讀取中就讓撐高條自己當骨架。
  return (
    <div className="grid grid-cols-1" data-testid="start-my-knight-slot" aria-busy={view.kind === 'loading'}>
      <div aria-hidden="true" className={`${cardCls} ${CELL} ${view.kind === 'loading' ? 'animate-pulse' : 'invisible'}`}>
        <p className="text-[11px]">&nbsp;</p>
        <p className="text-sm">&nbsp;</p>
        <p className="text-xs">&nbsp;</p>
      </div>
      {view.kind === 'claim' && (
        <button type="button" onClick={open} data-testid="start-my-knight-claim"
          className={`${cardCls} ${CELL} group flex w-full min-w-0 items-center gap-2 text-left transition-colors hover:border-zinc-600 hover:bg-zinc-900`}>
          <Shield size={16} className="flex-shrink-0 text-amber-300" aria-hidden="true" />
          <span className="min-w-0 flex-1 text-sm font-bold text-white">{t('myKnight.title')}</span>
          <span className="flex-shrink-0 whitespace-nowrap text-xs text-zinc-400">{t('myKnight.claim')}</span>
          <ChevronRight size={15} aria-hidden="true" className="flex-shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5" />
        </button>
      )}
      {view.kind === 'knight' && (
        <div className={`${cardCls} ${CELL} flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-sky-700/60`} data-testid="start-my-knight">
          <KnightAvatar name={view.name} size={36} fallback={<Shield size={22} className="flex-shrink-0 text-sky-300" aria-hidden="true" />} />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-zinc-400">{t('myKnight.title')}</p>
            <p className="break-words text-sm font-bold text-white" data-testid="start-my-knight-name">{view.name}</p>
            {view.pending === null ? (
              <p className="text-xs" aria-hidden="true">&nbsp;</p>
            ) : (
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
      )}
    </div>
  );
}
