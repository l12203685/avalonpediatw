import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ChevronRight, ClipboardList, Loader2, Play, RefreshCw, Swords, UserRound } from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { usePracticeStore } from '../store/practiceStore';
import PracticeHistoryPanel from '../components/practice/PracticeHistoryPanel';
import { retrySiteSession, sessionFailed, subscribeSessionFailed } from '../services/siteSession';
import PracticeSetupPanel from '../components/practice/PracticeSetupPanel';
import DuoPanel from '../components/practice/DuoPanel';
import { useDuoStore } from '../store/duoStore';
import { PRACTICE_NS } from '../i18n/practice';
import HelpLink from '../components/HelpLink';
import { txNode } from '../hooks/txNode';
import { tx } from '../i18n/tx';

/**
 * 與機器人練習（站長 2026-11-03：「如果我希望自己跟 9 個機器人玩呢」）— 自己 + 9 個機器人的 10 人局，不計戰績。
 *
 * 2026-10-30 起沒有首頁，原本首頁的練習卡片搬到這頁：導覽列的「與機器人練習」小按鈕、#practice 連結都開這裡。
 * 不用登入：App 進站時已在背景拿訪客身分（services/siteSession.ts）；伺服器（免費方案）閒置會睡，
 * 第一次連線要等 30–60 秒，這段時間顯示喚醒中、開始鈕先停用，等太久可按「重新連線」。
 * 開始後進原本的遊戲畫面（RoomPage）；結束練習／回練習設定 → 回這頁，「返回」→ 上次的頁籤。
 *
 * 「我的練習局」分頁（站長 2026-11-30）：自己打過的練習局，派票紀錄＋機器人每一步的理由，之後也還能回饋（#my-practice）。
 * 「雙人瓦」分頁（站長 2026-12-03）：兩位玩家各帶自己的 4 位 AI騎士 同桌（#duo、#duo=邀請碼；components/practice/DuoPanel.tsx）。
 */

/** 等這麼久（秒）還沒連上，就顯示「重新連線」。 */
const SLOW_AFTER_S = 60;

function isGuest(player: { name?: string; provider?: string } | null): boolean {
  if (!player) return true;
  if (player.provider) return player.provider === 'guest';
  return /^Guest_\d{3,}$/i.test(player.name ?? '');
}

export default function PracticePage(): JSX.Element {
  const { t } = useTranslation(PRACTICE_NS);
  const currentPlayer = useGameStore((s) => s.currentPlayer);
  const socketStatus = useGameStore((s) => s.socketStatus);
  const setGameState = useGameStore((s) => s.setGameState);
  const connected = currentPlayer !== null && socketStatus === 'connected';
  const historyOpen = usePracticeStore((s) => s.historyOpen);
  const openHistory = usePracticeStore((s) => s.openHistory);
  const closeHistory = usePracticeStore((s) => s.closeHistory);
  const duoOpen = useDuoStore((s) => s.open) && !historyOpen;
  const openDuo = useDuoStore((s) => s.openDuo);
  const closeDuo = useDuoStore((s) => s.closeDuo);

  // 等了幾秒：since = 開始等（進頁、斷線、按重新連線）的時間
  const [since, setSince] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [retrying, setRetrying] = useState(false);
  // 背景的訪客身分流程（App 進站時、或這頁的重新連線）失敗了
  const [failed, setFailed] = useState(sessionFailed);
  useEffect(() => subscribeSessionFailed(setFailed), []);
  // 下一步就是進房間：先把那一頁抓好，按開始時不用等。
  useEffect(() => { void import('./RoomPage').catch(() => undefined); }, []);
  const waited = Math.max(0, Math.floor((now - since) / 1000));

  useEffect(() => {
    if (connected) {
      setFailed(false);
      return undefined;
    }
    setSince(Date.now());
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return (): void => window.clearInterval(id);
  }, [connected]);

  const reconnect = async (): Promise<void> => {
    if (retrying) return;
    setRetrying(true);
    setSince(Date.now());
    await retrySiteSession();
    setRetrying(false);
  };

  const reconnectButton = (
    <button
      type="button"
      onClick={() => { void reconnect(); }}
      disabled={retrying}
      data-testid="practice-reconnect"
      className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-zinc-600 bg-zinc-800 px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-zinc-700 disabled:opacity-60"
    >
      {retrying ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
      {retrying ? t('reconnecting') : t('reconnect')}
    </button>
  );

  let status: JSX.Element;
  if (connected) {
    status = (
      <p data-testid="practice-identity" className="flex flex-wrap items-center gap-x-1.5 text-xs text-zinc-400">
        <UserRound size={13} className="flex-shrink-0 text-emerald-300" />
        <span className="text-zinc-200">{t('playingAs', { name: currentPlayer?.name ?? '' })}</span>
        {isGuest(currentPlayer) && <span>{t('guestNote')}</span>}
      </p>
    );
  } else if (failed) {
    status = (
      <div data-testid="practice-conn-failed" role="alert" className="rounded-lg border border-red-800 bg-red-950/60 p-3 text-xs text-red-200">
        <p className="flex items-center gap-1.5 font-bold">
          <AlertTriangle size={14} className="flex-shrink-0" />
          {t('failed')}
        </p>
        {reconnectButton}
      </div>
    );
  } else {
    status = (
      <div data-testid="practice-waking" role="status" className="rounded-lg border border-amber-700/70 bg-amber-950/50 p-3 text-xs text-amber-100">
        <p className="flex items-center gap-1.5 text-sm font-bold">
          <Loader2 size={15} className="flex-shrink-0 animate-spin" />
          {t('waking')}
        </p>
        <p className="mt-1 text-amber-200/80">{t('wakingDetail', { seconds: waited })} <HelpLink anchor="help-server-wake" /></p>
        {waited >= SLOW_AFTER_S && (
          <>
            <p className="mt-1 text-amber-200/80">{t('wakingSlow')}</p>
            {reconnectButton}
          </>
        )}
      </div>
    );
  }

  const tabCls = (on: boolean): string => `flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] font-bold transition-colors ${
    on ? 'bg-white text-black' : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
  }`;
  const tabs = (
    <div role="tablist" aria-label={t('historyTabs')} className="mb-3 grid grid-cols-3 gap-1 rounded-lg bg-zinc-900 p-1">
      <button type="button" role="tab" aria-selected={!historyOpen && !duoOpen} data-testid="practice-tab-setup" onClick={() => { closeHistory(); closeDuo(); }} className={tabCls(!historyOpen && !duoOpen)}>
        <Play size={14} className="flex-shrink-0" />{t('setupTab')}
      </button>
      <button type="button" role="tab" aria-selected={duoOpen} data-testid="practice-tab-duo" onClick={() => { closeHistory(); openDuo(); }} className={tabCls(duoOpen)}>
        <Swords size={14} className="flex-shrink-0" />{tx('雙人瓦')}
      </button>
      <button type="button" role="tab" aria-selected={historyOpen} data-testid="practice-tab-history" onClick={() => { closeDuo(); if (!historyOpen) openHistory(null); }} className={tabCls(historyOpen)}>
        <ClipboardList size={14} className="flex-shrink-0" />{t('historyTab')}
      </button>
    </div>
  );

  if (historyOpen) {
    return (
      <div className="relative mx-auto max-w-3xl px-4 pb-16 pt-4" data-testid="practice-page">
        {tabs}
        <PracticeHistoryPanel connected={connected} status={status} isGuest={isGuest(currentPlayer)} />
      </div>
    );
  }

  if (duoOpen) {
    return (
      <div className="relative mx-auto max-w-xl px-4 pb-16 pt-4" data-testid="practice-page">
        {tabs}
        <DuoPanel connected={connected} status={status} isGuest={isGuest(currentPlayer)} />
      </div>
    );
  }

  return (
    <div className="relative mx-auto max-w-xl px-4 pb-16 pt-4" data-testid="practice-page">
      {tabs}
      <PracticeSetupPanel
        ready={connected}
        status={status}
        onBack={() => {
          setGameState('home');
          window.scrollTo({ top: 0 });
        }}
      />
      {/* 叫百科AI 補位（站長 2026-11-19）：signage-cloud 房間缺人時，不在 LINE／DC 群組也能叫；表單在百科AI 對局頁最上面 */}
      <button
        type="button"
        onClick={() => { setGameState('aiGames'); window.scrollTo({ top: 0 }); }}
        data-testid="practice-seat-filler-link"
        className="mt-2 flex w-full items-center justify-between gap-2 rounded-lg border border-zinc-700 bg-zinc-900/80 px-3 py-2 text-left text-xs text-zinc-200 transition-colors hover:bg-zinc-800"
      >
        <span>{txNode`${<span className="font-bold text-amber-200">{tx('叫AI騎士 補位')}</span>}（開房缺人時）`}</span>
        <ChevronRight size={14} className="flex-shrink-0 text-zinc-500" />
      </button>
    </div>
  );
}
