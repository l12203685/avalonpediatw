import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Bot, Check, CheckCheck, ChevronRight, ClipboardList, Loader2, Pencil, RefreshCw, Undo2 } from 'lucide-react';
import FullScoresheetLayout from '../FullScoresheetLayout';
import { PracticeReviewBody } from '../practice/PracticeReviewPanel';
import { scoresheetRoom } from '../practice/PracticeHistoryPanel';
import { getStoredToken } from '../../services/socket';
import {
  fetchMyKnightSelfGame,
  fetchMyKnightSelfStatus,
  markMyKnightSelfViewed,
  reviewMyKnightSelfItem,
  startMyKnightSelfGames,
  type MyKnightSelfGameSummary,
  type MyKnightSelfGameView,
  type MyKnightSelfStatus,
  type SelfReviewMark,
} from '../../services/myKnight';
import type { PracticeTraceEntry } from '../../services/practice';
import {
  gameReviewText,
  lastNoteText,
  MY_KNIGHT_SELF_BUTTON,
  partialBatchText,
  ROLE_ZH,
  seatZh,
  selfGamesHint,
  sortSelfGames,
} from '../../utils/myKnightSelf';

function when(ms: number): string {
  try {
    return new Date(ms).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return '';
  }
}

/**
 * 我的騎士頁：「讓我的 AI 打 10 局」（站長 2026-12-09 規格；伺服器 services/myKnightSelfGames.ts）。
 * 一批固定 10 局：1 席是你的 AI騎士、9 席百科AI，座位與角色每局隨機。你的 AI 每一步預設就是「確認沒問題（像我）」，
 * 不用逐步點；不像的按「改」→「我不會這樣（附我會怎麼做）」。每局看完按一次「這局看完了」，最新一批 10 局都按過才能再打下一批
 *（下一張 PR 起，玩家改出來的 if 世界線分支也要打完、按過「看完了」才算）。
 * 打的時候每 4 秒重新讀一次進度。
 */
export default function MyKnightSelfGames(): JSX.Element {
  const [status, setStatus] = useState<MyKnightSelfStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  const reload = useCallback((): void => setReloads((n) => n + 1), []);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) return undefined;
    let alive = true;
    fetchMyKnightSelfStatus(token)
      .then((s) => { if (alive) { setStatus(s); setError(null); } })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : '讀取失敗'); });
    return (): void => { alive = false; };
  }, [reloads]);

  // 打的時候、排隊時：每 4 秒重新讀一次。
  const active = status?.state === 'running' || status?.state === 'queued';
  useEffect(() => {
    if (!active) return undefined;
    const timer = window.setTimeout(reload, 4000);
    return (): void => window.clearTimeout(timer);
  }, [active, status, reload]);

  const start = async (): Promise<void> => {
    const token = getStoredToken();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await startMyKnightSelfGames(token);
      setStatus(res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : '沒有開始');
      reload();
    } finally {
      setBusy(false);
    }
  };

  if (openId) {
    return <SelfGameDetail gameId={openId} onBack={() => { setOpenId(null); reload(); }} onChanged={reload} />;
  }

  const hint = status ? selfGamesHint(status) : null;
  const note = status ? lastNoteText(status.lastNote) ?? partialBatchText(status) : null;
  const games = status ? sortSelfGames(status.games) : [];
  const pendingIds = new Set(status?.gate.games.map((g) => g.gameId) ?? []);

  return (
    <section className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4" data-testid="my-knight-self">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-bold text-zinc-100">
          <Bot size={16} aria-hidden="true" className="flex-shrink-0 text-amber-300" />
          <span>我的 AI 打的局</span>
        </h2>
        <button
          type="button"
          onClick={reload}
          className="inline-flex items-center gap-1 rounded border border-zinc-600 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
        >
          <RefreshCw size={12} aria-hidden="true" />重新整理
        </button>
      </div>
      <p className="text-xs leading-relaxed text-zinc-300">
        讓你的 AI騎士 自己打 10 局：10 個座位裡 1 席是你的 AI騎士，另外 9 席是百科AI，你的 AI 坐哪一家、拿什麼角色每局隨機。
        打完後看你的 AI 每一步和理由：每一步預設就是「像我」，不用逐步點；不像你的，按那一步旁邊的「改」，寫下你會怎麼做。
        每局看完按一次「這局看完了」。
      </p>
      <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-zinc-400">
        <li>最新一批 10 局都按過「這局看完了」，才能再打下一批 10 局；整台伺服器一次只打一批，人多時要排隊。</li>
        <li>改過的步（我不會這樣）會寫進練習回報，只用來檢查你的 AI 像不像你，不拿去訓練。</li>
        <li>這些局不是真人對局，不算進任何戰績、統計或訓練；只有你自己看得到，保留最近 {status?.keep ?? 20} 局。</li>
      </ul>

      {!status && !error && (
        <p className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} className="animate-spin" aria-hidden="true" />讀取中…</p>
      )}

      {status && (
        <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950/70 p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void start()}
              disabled={busy || !status.canStart}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-black hover:bg-amber-300 disabled:opacity-50"
              data-testid="my-knight-self-start"
            >
              {status.state === 'running' || busy ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <Bot size={14} aria-hidden="true" />}
              {MY_KNIGHT_SELF_BUTTON}
            </button>
            {status.knightName && <span className="text-[11px] text-zinc-400">{status.knightName}</span>}
          </div>
          {hint && <p className="text-xs leading-relaxed text-amber-200" data-testid="my-knight-self-hint">{hint}</p>}
          {status.eligible && !status.trained && (
            <p className="text-[11px] leading-relaxed text-zinc-400" data-testid="my-knight-self-untrained">
              你的 AI騎士 還沒用你的練習局訓練過，打出來的會比較不像你。建議先在上面打開「用我的練習局訓練我的 AI騎士」並按「用我的練習局更新」。
            </p>
          )}
          {note && <p className="text-[11px] text-zinc-400">{note}</p>}
        </div>
      )}
      {error && <p className="text-xs text-rose-300">{error}</p>}

      {games.length > 0 && (
        <ul className="space-y-1.5" data-testid="my-knight-self-games">
          {games.map((g) => (
            <li key={g.gameId}>
              <GameRow game={g} pending={pendingIds.has(g.gameId)} onOpen={() => { setOpenId(g.gameId); window.scrollTo({ top: 0 }); }} />
            </li>
          ))}
        </ul>
      )}
      {status && games.length === 0 && status.state === 'idle' && (
        <p className="text-[11px] text-zinc-500">還沒有你的 AI 打過的局。</p>
      )}
    </section>
  );
}

function GameRow({ game, pending, onOpen }: { game: MyKnightSelfGameSummary; pending: boolean; onOpen: () => void }): JSX.Element {
  const m = game.myKnight;
  const won = game.humanTeam !== null && game.winner !== null ? game.humanTeam === game.winner : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="my-knight-self-game"
      className="flex w-full items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900/70 px-3 py-2 text-left hover:bg-zinc-800"
    >
      <span className={`w-1 self-stretch rounded-full ${game.humanTeam === 'evil' ? 'bg-rose-500' : 'bg-sky-500'}`} aria-hidden="true" />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2 text-sm font-bold text-white">
          第 {m?.index ?? '?'} 局
          <span className="text-[11px] font-normal text-zinc-500 tabular-nums">{when(game.endedAt)}</span>
          {won !== null && (
            <span className={`rounded px-1.5 text-[11px] ${won ? 'bg-emerald-900/70 text-emerald-200' : 'bg-zinc-800 text-zinc-300'}`}>{won ? '你的 AI 贏' : '你的 AI 輸'}</span>
          )}
        </span>
        <span className="block text-xs text-zinc-300">
          你的 AI：{seatZh(game.humanSeat)} {game.humanRole ? ROLE_ZH[game.humanRole] ?? game.humanRole : ''}
        </span>
        <span className={`block text-[11px] ${pending ? 'text-amber-300' : 'text-zinc-500'}`}>{gameReviewText(game)}</span>
      </span>
      <ChevronRight size={16} className="flex-shrink-0 text-zinc-500" aria-hidden="true" />
    </button>
  );
}

function SelfGameDetail({ gameId, onBack, onChanged }: { gameId: string; onBack: () => void; onChanged: () => void }): JSX.Element {
  const [view, setView] = useState<MyKnightSelfGameView | null>(null);
  const [reviews, setReviews] = useState<Record<string, SelfReviewMark>>({});
  const [viewedAt, setViewedAt] = useState<number | null>(null);
  const [marking, setMarking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) return undefined;
    let alive = true;
    fetchMyKnightSelfGame(token, gameId)
      .then((v) => { if (alive) { setView(v); setReviews(v.myKnight.reviews); setViewedAt(v.myKnight.viewedAt ?? null); } })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : '讀取失敗'); });
    return (): void => { alive = false; };
  }, [gameId]);

  const sheet = useMemo(() => (view ? scoresheetRoom(view.trace) : null), [view]);
  const onMarked = useCallback((key: string, mark: SelfReviewMark | null): void => {
    setReviews((prev) => {
      const next = { ...prev };
      if (mark) next[key] = mark;
      else delete next[key];
      return next;
    });
  }, []);

  const markViewed = async (): Promise<void> => {
    const token = getStoredToken();
    if (!token || marking) return;
    setMarking(true);
    setError(null);
    try {
      const res = await markMyKnightSelfViewed(token, gameId);
      setViewedAt(res.viewedAt);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '沒有存成功');
    } finally {
      setMarking(false);
    }
  };

  const back = (
    <button
      type="button"
      onClick={onBack}
      className="inline-flex items-center gap-1 rounded-lg border border-zinc-600 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800"
      data-testid="my-knight-self-back"
    >
      <ArrowLeft size={14} aria-hidden="true" />回到我的 AI 打的局
    </button>
  );
  if (!view) {
    return (
      <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4">
        {back}
        {error ? <p className="text-xs text-rose-300">{error}</p> : <p className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} className="animate-spin" aria-hidden="true" />讀取中…</p>}
      </section>
    );
  }
  const info = view.myKnight;
  const changed = Object.keys(reviews).length;
  const actions = (entry: PracticeTraceEntry): JSX.Element => (
    <StepChange gameId={gameId} id={entry.id} mark={reviews[`e${entry.id}`]} onMarked={onMarked} />
  );
  const viewedLine = viewedAt ? `已看完（${when(viewedAt)}）${changed > 0 ? `，改了 ${changed} 步` : ''}` : `還沒按「這局看完了」${changed > 0 ? `（改了 ${changed} 步）` : ''}`;
  return (
    <section className="space-y-3" data-testid="my-knight-self-detail">
      <div className="flex flex-wrap items-center gap-2">
        {back}
        <h2 className="text-sm font-bold text-white">第 {info.index} 局 · 你的 AI：{seatZh(info.knightSeat)}</h2>
        <span className={`text-xs ${viewedAt ? 'text-emerald-300' : 'text-amber-300'}`} data-testid="my-knight-self-viewed-state">{viewedLine}</span>
      </div>

      {sheet && (
        <section className="space-y-2 rounded-lg border border-zinc-700 bg-zinc-900/80 p-2 sm:p-3">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-amber-200"><ClipboardList size={14} aria-hidden="true" />派票紀錄</h3>
          <p className="text-[11px] leading-relaxed text-zinc-400">
            {seatZh(info.knightSeat)} 是你的 AI騎士（{info.knightName}），其他 9 家都是百科AI；百科AI 的動作只在這張表裡。
          </p>
          <FullScoresheetLayout room={sheet.room} currentPlayer={sheet.me} />
        </section>
      )}

      <p className="text-[11px] leading-relaxed text-zinc-400">
        下面是你的 AI 每一步和理由。每一步預設就是「像我」；不像你的，按那一步的「改」，寫下你會怎麼做（會寫進練習回報，只當驗證、不拿去訓練）。
      </p>
      <PracticeReviewBody trace={view.trace} currentPlayerId="" hideHistoryNote entryActions={actions} />

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900/80 p-2.5" data-testid="my-knight-self-viewed">
        {viewedAt ? (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-300"><CheckCheck size={14} aria-hidden="true" />這局看完了</span>
        ) : (
          <button
            type="button"
            disabled={marking}
            onClick={() => void markViewed()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-black hover:bg-emerald-400 disabled:opacity-60"
            data-testid="my-knight-self-mark-viewed"
          >
            {marking ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <CheckCheck size={14} aria-hidden="true" />}這局看完了
          </button>
        )}
        <span className="text-[11px] text-zinc-400">一局按一次；這一批 10 局都按過，才能再打下一批。按過之後還是可以回來改步驟。</span>
        {error && <span className="text-[11px] text-rose-300">{error}</span>}
      </div>
    </section>
  );
}

/**
 * 一步旁邊的「改」：預設就是「像我」；按「改」寫下「我不會這樣（我會怎麼做）」→ 存起來、寫進練習回報。改過的可以再改或撤回。
 * `branch` = 樹狀 if 世界線的分支編號（下一張 PR；0 或不給 = 根局）。
 */
function StepChange({ gameId, branch, id, mark, onMarked }: {
  gameId: string;
  branch?: number;
  id: number;
  mark?: SelfReviewMark;
  onMarked: (key: string, mark: SelfReviewMark | null) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(mark?.note ?? '');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const send = async (verdict: 'like' | 'unlike'): Promise<void> => {
    const token = getStoredToken();
    if (!token || sending) return;
    if (verdict === 'unlike' && !note.trim()) {
      setMessage('請寫下你會怎麼做');
      return;
    }
    setSending(true);
    setMessage(null);
    try {
      const res = await reviewMyKnightSelfItem(token, gameId, { ...(branch ? { branch } : {}), id, verdict, ...(verdict === 'unlike' ? { note: note.trim() } : {}) });
      onMarked(`e${id}`, res.mark);
      setOpen(false);
      if (!res.mark) setNote('');
      if (res.reportSaved === false) setMessage('改好了；練習回報目前寫不進去，改動照樣存了。');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '沒有存成功');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-1.5 pt-0.5" data-testid="my-knight-self-step">
      <div className="flex flex-wrap items-center gap-2">
        {mark ? (
          <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
            <Pencil size={12} aria-hidden="true" />我不會這樣：{mark.note}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300/80">
            <Check size={12} aria-hidden="true" />像我
          </span>
        )}
        <button
          type="button"
          disabled={sending}
          onClick={() => { setOpen((v) => !v); setMessage(null); }}
          className="inline-flex items-center gap-1 rounded border border-amber-600/70 bg-amber-950/40 px-2 py-0.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-900/50 disabled:opacity-60"
          data-testid="my-knight-self-change"
        >
          <Pencil size={12} aria-hidden="true" />改
        </button>
        {mark && (
          <button
            type="button"
            disabled={sending}
            onClick={() => void send('like')}
            className="inline-flex items-center gap-1 rounded border border-zinc-600 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-60"
            data-testid="my-knight-self-revert"
          >
            <Undo2 size={12} aria-hidden="true" />撤回（改回像我）
          </button>
        )}
        {sending && <Loader2 size={12} className="animate-spin text-zinc-400" aria-hidden="true" />}
        {message && <span className="text-[11px] text-amber-300">{message}</span>}
      </div>
      {open && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-zinc-400">我不會這樣，我會：</p>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, 500))}
            maxLength={500}
            rows={2}
            placeholder="你會怎麼做？（例如：我會反對，因為 3家 剛出過失敗）"
            className="w-full rounded border border-zinc-700 bg-black/70 px-2 py-1 text-[12px] text-white placeholder-zinc-500 focus:border-zinc-400 focus:outline-none"
          />
          <button
            type="button"
            disabled={sending}
            onClick={() => void send('unlike')}
            className="inline-flex items-center gap-1 rounded bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-black hover:bg-amber-400 disabled:opacity-60"
          >
            送出
          </button>
        </div>
      )}
    </div>
  );
}
