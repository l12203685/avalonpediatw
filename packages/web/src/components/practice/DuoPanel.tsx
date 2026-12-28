/**
 * 雙人瓦（站長 2026-12-03：「兩個玩家各帶自己的 4 位 AI騎士 對打」）— 練習頁的「雙人瓦」分頁（#duo、#duo=邀請碼）。
 *
 * 1. 一位按「開一個雙人瓦」→ 拿到邀請碼與連結，傳給對方。
 * 2. 對方打開連結（或輸入邀請碼）加入。兩邊各挑自己的 AI騎士（預設：我的騎士認領到的那一位；沒有就從名冊挑）。
 * 3. 開邀請的人按「開始」→ 10 人房：兩位真人＋兩邊各 4 位騎士（AI騎士_{名字}_01…04）。座位照常洗牌、角色照常隨機發。
 * 4. 打完：局後回顧最上面是兩邊各自的結果；「再來一局」同樣的陣容。兩位之間的對戰紀錄會累計。
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Copy, Loader2, LogIn, LogOut, Play, Swords, UserRound } from 'lucide-react';
import { useGameStore } from '../../store/gameStore';
import { useDuoStore } from '../../store/duoStore';
import { DEFAULT_KNIGHT_ID, knightOptionLabel, useKnights } from '../../services/knights';
import { getSocket } from '../../services/socket';
import HelpLink from '../HelpLink';
import { createDuo, duoInviteLink, joinDuo, leaveDuo, pickDuoKnight, recordLine, startDuo, type DuoStateView } from '../../services/duo';
import { actionErrorText } from '../../utils/loadError';
import { pageOnlyState } from '../../utils/pageHistory';
import { txNode } from '../../hooks/txNode';
import { tx } from '../../i18n/tx';

interface Props {
  connected: boolean;
  status?: ReactNode;
  isGuest: boolean;
}

/** 邀請碼：6 個英文字母或數字（不分大小寫）。 */
function cleanCode(raw: string): string {
  return raw.replace(/^.*#duo=/i, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
}

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-60';

export default function DuoPanel({ connected, status, isGuest }: Props): JSX.Element {
  const addToast = useGameStore((s) => s.addToast);
  const room = useGameStore((s) => s.room);
  const state = useDuoStore((s) => s.state);
  const pendingCode = useDuoStore((s) => s.pendingCode);
  const { knights, ready: knightsReady } = useKnights(connected);
  const [knight, setKnight] = useState<string>('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const nameOf = useMemo(() => {
    const m = new Map(knights.map((k) => [k.id, k.name]));
    return (id: string): string => m.get(id) ?? (id === DEFAULT_KNIGHT_ID ? /* 不翻：騎士的名字 */ 'AI騎士_百科' : id);
  }, [knights]);

  const run = async (key: string, fn: () => Promise<unknown>): Promise<void> => {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      addToast(actionErrorText(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  // #duo=邀請碼：連上之後自動加入（連結用完就從網址列拿掉）。
  useEffect(() => {
    if (!connected || !pendingCode) return;
    const c = useDuoStore.getState().consumePendingCode();
    if (!c) return;
    setCode(c);
    try {
      if (/^#duo=/i.test(window.location.hash)) window.history.replaceState(pageOnlyState(window.history.state), '', `${window.location.pathname}${window.location.search}`);
    } catch { /* ignore */ }
    if (state?.code === c) return;
    void run('join', () => joinDuo(c, knight || undefined));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, pendingCode]);

  const optionText = (label: string, claimed: boolean, taken: boolean): string => {
    const mine = claimed ? tx`${label}（我的騎士）` : label;
    return taken ? tx`${mine}（對方帶了）` : mine;
  };
  const knightSelect = (value: string, onChange: (v: string) => void, opts: { allowAuto?: boolean; disabled?: boolean; testId: string; claimed?: string | null; taken?: string | null }): JSX.Element => (
    <select
      data-testid={opts.testId}
      value={value}
      disabled={opts.disabled || (!knightsReady && connected)}
      onChange={(e) => onChange(e.target.value)}
      className="w-full min-w-0 rounded-lg border border-zinc-700 bg-black px-3 py-2 text-sm text-white focus:border-white focus:outline-none disabled:opacity-60"
    >
      {opts.allowAuto && <option value="">{isGuest ? tx('AI騎士_百科（加入後可換）') : tx('我的騎士（沒有就百科）')}</option>}
      {knights.map((k) => (
        <option key={k.id} value={k.id} disabled={opts.taken === k.id}>
          {optionText(knightOptionLabel(k), opts.claimed === k.id, opts.taken === k.id)}
        </option>
      ))}
    </select>
  );

  const intro = (
    <div className="space-y-1.5 text-xs leading-relaxed text-zinc-300 sm:text-sm">
      <p>{txNode`${<span className="text-white">{tx('你＋4 位 AI騎士')}</span>} 對上 ${<span className="text-white">{tx('對方＋4 位 AI騎士')}</span>}；${<span className="text-amber-200/90">{tx('不計戰績')}</span>}。`} <HelpLink anchor="help-duo" /></p>
    </div>
  );

  if (!state) {
    return (
      <div data-testid="duo-panel" className="space-y-4 rounded-lg border border-violet-700/60 bg-zinc-900/80 p-4 text-left sm:p-6">
        <h2 className="flex items-center justify-center gap-2 text-xl font-bold text-white sm:text-2xl">
          <Swords size={22} className="text-violet-300" />{tx('雙人瓦')}
        </h2>
        {intro}
        <label className="block space-y-1">
          <span className="text-xs font-semibold text-zinc-400">{tx('你要帶哪一位 AI騎士（坐 4 個座位）')}</span>
          {knightSelect(knight, setKnight, { allowAuto: true, testId: 'duo-knight-new' })}
        </label>
        {status}
        <button
          type="button"
          data-testid="duo-create"
          disabled={!connected || busy !== null}
          onClick={() => { void run('create', () => createDuo(knight || undefined)); }}
          className={`${btn} w-full bg-violet-500 text-black hover:bg-violet-400`}
        >
          {busy === 'create' ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}{tx('開一個雙人瓦（拿邀請碼）')}
        </button>
        <div className="space-y-1.5 border-t border-zinc-800 pt-3">
          <span className="text-xs font-semibold text-zinc-400">{tx('對方傳了邀請碼給你？')}</span>
          <div className="flex gap-2">
            <input
              data-testid="duo-code-input"
              value={code}
              onChange={(e) => setCode(cleanCode(e.target.value))}
              placeholder={tx('6 個字的邀請碼')}
              inputMode="text"
              autoCapitalize="characters"
              className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-black px-3 py-2 font-mono text-sm uppercase tracking-widest text-white focus:border-white focus:outline-none"
            />
            <button
              type="button"
              data-testid="duo-join"
              disabled={!connected || busy !== null || code.length !== 6}
              onClick={() => { void run('join', () => joinDuo(code, knight || undefined)); }}
              className={`${btn} border border-zinc-600 bg-zinc-800 text-white hover:bg-zinc-700`}
            >
              {busy === 'join' ? <Loader2 size={15} className="animate-spin" /> : <LogIn size={15} />}{tx('加入')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return <DuoLobby state={state} connected={connected} busy={busy} run={run} nameOf={nameOf} knightSelect={knightSelect} inRoom={room?.id === state.roomId && !!state.roomId} />;
}

interface LobbyProps {
  state: DuoStateView;
  connected: boolean;
  busy: string | null;
  run: (key: string, fn: () => Promise<unknown>) => Promise<void>;
  nameOf: (id: string) => string;
  knightSelect: (value: string, onChange: (v: string) => void, opts: { allowAuto?: boolean; disabled?: boolean; testId: string; claimed?: string | null; taken?: string | null }) => JSX.Element;
  inRoom: boolean;
}

function DuoLobby({ state, connected, busy, run, nameOf, knightSelect, inRoom }: LobbyProps): JSX.Element {
  const addToast = useGameStore((s) => s.addToast);
  const mine = state.you === 'host' ? state.host : state.guest;
  const theirs = state.you === 'host' ? state.guest : state.host;
  const link = duoInviteLink(state.code);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(link);
      addToast(tx('邀請連結已複製，傳給對方'), 'success');
    } catch {
      addToast(tx`複製失敗，請手動複製：${link}`, 'info');
    }
  };
  const dot = (on: boolean): JSX.Element => (
    <span className={`inline-block h-2 w-2 flex-shrink-0 rounded-full ${on ? 'bg-emerald-400' : 'bg-zinc-600'}`} aria-label={on ? tx('在線上') : tx('不在線上')} />
  );

  return (
    <div data-testid="duo-lobby" className="space-y-4 rounded-lg border border-violet-700/60 bg-zinc-900/80 p-4 text-left sm:p-6">
      <h2 className="flex items-center justify-center gap-2 text-xl font-bold text-white sm:text-2xl">
        <Swords size={22} className="text-violet-300" />{tx('雙人瓦')}
      </h2>

      {state.you === 'host' && (
        <div className="space-y-1.5 rounded-lg border border-zinc-700 bg-black/40 p-3">
          <p className="text-xs text-zinc-400">{tx('邀請碼（傳給對方）')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <span data-testid="duo-code" className="font-mono text-2xl font-bold tracking-[0.3em] text-white">{state.code}</span>
            <button type="button" data-testid="duo-copy" onClick={() => { void copy(); }} className={`${btn} border border-zinc-600 bg-zinc-800 py-1.5 text-xs text-white hover:bg-zinc-700`}>
              <Copy size={13} />{tx('複製邀請連結')}
            </button>
          </div>
          <p className="break-all text-[11px] text-zinc-500">{link}</p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div data-testid="duo-side-me" className="space-y-2 rounded-lg border border-violet-500/60 bg-violet-950/30 p-3">
          <p className="flex items-center gap-1.5 text-sm font-bold text-white">{dot(true)}<UserRound size={14} />{state.you === 'host' ? tx('你（開邀請的人）') : tx('你')}</p>
          {mine && knightSelect(mine.knightId, (v) => { void run('pick', () => pickDuoKnight(state.code, v)); }, {
            testId: 'duo-knight-mine', disabled: state.playing || busy !== null, claimed: mine.claimedKnightId, taken: theirs?.knightId ?? null,
          })}
          <p className="text-[11px] text-zinc-400">{tx`你的 4 個座位：${mine ? nameOf(mine.knightId) : ''}_01～_04`}</p>
        </div>
        <div data-testid="duo-side-them" className="space-y-2 rounded-lg border border-zinc-700 bg-black/40 p-3">
          {theirs ? (
            <>
              <p className="flex items-center gap-1.5 text-sm font-bold text-white">{dot(theirs.online)}<UserRound size={14} />{theirs.online ? theirs.name : tx`${theirs.name}（不在線上）`}</p>
              <p className="text-sm text-zinc-200">{theirs.claimedKnightId === theirs.knightId ? tx`${nameOf(theirs.knightId)}（他的騎士）` : nameOf(theirs.knightId)}</p>
              <p className="text-[11px] text-zinc-400">{tx`他的 4 個座位：${nameOf(theirs.knightId)}_01～_04`}</p>
            </>
          ) : (
            <p className="flex items-center gap-1.5 text-sm text-zinc-400"><Loader2 size={14} className="animate-spin" />{tx('等對方用邀請連結加入…')}</p>
          )}
        </div>
      </div>

      <p data-testid="duo-record" className="text-xs text-zinc-300">
        {state.record && state.record.games > 0
          ? tx`你們的對戰紀錄：${recordLine(state.record)}（站贏座位 ${state.record.meSeatWins} : ${state.record.themSeatWins}）`
          : tx`你們的對戰紀錄：${recordLine(state.record)}`}
      </p>

      <div className="space-y-2">
        {state.playing && state.roomId && !inRoom && (
          <button
            type="button"
            data-testid="duo-back-to-game"
            onClick={() => { try { getSocket().emit('game:join-room', state.roomId); } catch { addToast(tx('還沒連上伺服器'), 'error'); } }}
            className={`${btn} w-full bg-emerald-500 text-black hover:bg-emerald-400`}
          >
            <Play size={16} />{tx('回到對局')}
          </button>
        )}
        {state.you === 'host' ? (
          <button
            type="button"
            data-testid="duo-start"
            disabled={!connected || !state.canStart || busy !== null}
            onClick={() => { void run('start', () => startDuo(state.code)); }}
            className={`${btn} w-full bg-violet-500 text-black hover:bg-violet-400`}
          >
            {busy === 'start' ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
            {state.record && state.record.games > 0 ? tx('再來一局（同樣的陣容）') : tx('開始')}
          </button>
        ) : (
          !state.playing && <p className="text-center text-xs text-zinc-400">{tx('等開邀請的人按開始')}</p>
        )}
        {!state.canStart && state.blocker && state.you === 'host' && <p data-testid="duo-blocker" className="text-center text-xs text-amber-200/90">{state.blocker}</p>}
        <button
          type="button"
          data-testid="duo-leave"
          disabled={busy !== null}
          onClick={() => {
            if (state.playing && !window.confirm(tx('這一局還在打，確定離開？（對方可以讓百科代打你的座位）'))) return;
            void run('leave', () => leaveDuo(state.code));
          }}
          className={`${btn} w-full border border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700`}
        >
          <LogOut size={15} />{state.you === 'host' ? tx('關掉這個雙人瓦') : tx('離開這個雙人瓦')}
        </button>
      </div>
    </div>
  );
}
