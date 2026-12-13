import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, Check, CheckCheck, ChevronDown, ChevronUp, Loader2, Pencil, RefreshCw, Undo2 } from 'lucide-react';
import '../../i18n/aiKnights';
import { AI_KNIGHTS_NS } from '../../i18n/aiKnights';
import '../../i18n/practice';
import { PRACTICE_NS } from '../../i18n/practice';
import FullScoresheetLayout from '../FullScoresheetLayout';
import HelpLink from '../HelpLink';
import PracticeEntryReason from '../practice/PracticeEntryReason';
import { RecordTextBlock } from '../records/RecordTextLine';
import { getStoredToken } from '../../services/socket';
import {
  fetchMyKnightSelfGame,
  fetchMyKnightSelfStatus,
  markMyKnightSelfViewed,
  reviewMyKnightSelfItem,
  startMyKnightSelfGames,
  type MyKnightBranchOutcome,
  type MyKnightLineView,
  type MyKnightPlayerAction,
  type MyKnightSelfGameSummary,
  type MyKnightSelfGameView,
  type MyKnightSelfStatus,
  type SelfReviewMark,
} from '../../services/myKnight';
import type { PracticeTraceEntry, PracticeTracePayload } from '../../services/practice';
import { formatPracticeReplayText } from '../../utils/practiceReplayText';
import { scoresheetRoom } from '../../utils/practiceScoresheet';
import {
  actionReady,
  allReasonsOpen,
  branchLabel,
  branchNoteText,
  branchOutcomeText,
  defaultSelfGameId,
  gameReviewText,
  initialActionFor,
  knightEntries,
  lastNoteText,
  lineTree,
  MY_KNIGHT_SELF_BUTTON,
  partialBatchText,
  ROLE_ZH,
  seatZh,
  selfGamesHint,
  sortSelfGames,
  stepWhereT,
  toggleAllReasons,
  toggleReason,
} from '../../utils/myKnightSelf';

/**
 * 我的騎士頁：「讓我的 AI 打 10 局」（站長 2026-12-09 規格；伺服器 services/myKnightSelfGames.ts）。
 * 一批固定 10 局：1 席是你的 AI騎士、9 席百科AI，座位與角色每局隨機。你的 AI 每一步預設就是「確認沒問題（像我）」，
 * 不像的按「改」→「我不會這樣（附我會怎麼做）」，還可以順便選「我會改成的動作」→ 開一條樹狀 if 世界線
 *（同一副牌、同樣的 AI，從那一步照你改的接著打完）。每局看完按一次「這局看完了」，最新一批 10 局都按過才能再打下一批。
 *
 * 版面（站長 2026-12-13：「[牌譜圖表][文字牌譜][回饋(動作像不像我)] 這樣就好 並且可以點選把理由收起來或打開」）：
 * 左邊局的清單，右邊（手機疊在下面）只放三塊：牌譜圖表、文字牌譜、回饋（只列你的 AI 自己的動作）；理由預設收起，
 * 可以一次全部展開／收起，也可以逐條點開。長說明在說明頁（help-knight-self-games）。
 * 打的時候每 4 秒重新讀一次進度。
 */
export default function MyKnightSelfGames(): JSX.Element {
  const [status, setStatus] = useState<MyKnightSelfStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  // 按「重新整理」才加：右邊那一局也重讀（每 4 秒的進度輪詢不算）。
  const [manualRefresh, setManualRefresh] = useState(0);

  const reload = useCallback((): void => setReloads((n) => n + 1), []);

  // 打的時候、排隊時、還有 if 世界線在打：這一次讀完（成功或失敗）之後隔 4 秒再讀。
  // 讀失敗時照上一次成功讀到的狀態決定要不要再讀；請求慢也不會被下一次蓋掉。
  const activeRef = useRef(false);
  useEffect(() => {
    const token = getStoredToken();
    if (!token) return undefined;
    let alive = true;
    let timer: number | undefined;
    const next = (): void => { if (alive && activeRef.current) timer = window.setTimeout(reload, 4000); };
    fetchMyKnightSelfStatus(token)
      .then((s) => {
        if (!alive) return;
        setStatus(s);
        setError(null);
        activeRef.current = s.state === 'running' || s.state === 'queued' || (s.branchesRunning ?? 0) > 0;
        next();
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : '讀取失敗');
        next();
      });
    return (): void => { alive = false; window.clearTimeout(timer); };
  }, [reloads, reload]);

  const start = async (): Promise<void> => {
    const token = getStoredToken();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await startMyKnightSelfGames(token);
      setStatus(res.status);
      // 開始打了：照新的狀態接著每 4 秒讀（輪詢只在每次讀完時排下一次）。
      // 不另外開計時器：直接重讀一次，之後由讀取那一段自己排（同一時間只有一個讀取、一個計時器）。
      activeRef.current = res.status.state === 'running' || res.status.state === 'queued' || (res.status.branchesRunning ?? 0) > 0;
      if (activeRef.current) reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '沒有開始');
      reload();
    } finally {
      setBusy(false);
    }
  };

  const hint = status ? selfGamesHint(status) : null;
  const note = status ? lastNoteText(status.lastNote) ?? partialBatchText(status) : null;
  const games = useMemo(() => (status ? sortSelfGames(status.games) : []), [status]);
  const pendingIds = useMemo(() => new Set(status?.gate.games.map((g) => g.gameId) ?? []), [status]);
  // 正在看的局還在清單上就繼續看它；不然（剛打開、那局被新的一批擠掉）換成還沒按「看完了」的第一局。
  // 記住看的是哪一局：按完「看完了」、輪詢之後不會跳到別局。
  const activeId = selectedId && games.some((g) => g.gameId === selectedId) ? selectedId : defaultSelfGameId(games, pendingIds);
  if (activeId !== selectedId) setSelectedId(activeId);

  return (
    <section className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4" data-testid="my-knight-self">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-bold text-zinc-100">
          <Bot size={16} aria-hidden="true" className="flex-shrink-0 text-amber-300" />
          <span>我的 AI 打的局</span>
          <HelpLink anchor="help-knight-self-games" />
        </h2>
        <button
          type="button"
          onClick={() => { reload(); setManualRefresh((n) => n + 1); }}
          className="inline-flex items-center gap-1 rounded border border-zinc-600 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
        >
          <RefreshCw size={12} aria-hidden="true" />重新整理
        </button>
      </div>

      {!status && !error && (
        <p className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} className="animate-spin" aria-hidden="true" />讀取中…</p>
      )}

      {status && (
        <div className="space-y-1.5">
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
              還沒用練習局訓練過，可能不太像你。
            </p>
          )}
          {note && <p className="text-[11px] text-zinc-400">{note}</p>}
        </div>
      )}
      {error && <p className="text-xs text-rose-300">{error}</p>}

      {games.length > 0 && (
        <div className="grid gap-3 md:grid-cols-[10.5rem_minmax(0,1fr)]">
          <ul className="space-y-1.5 md:max-h-[80vh] md:overflow-y-auto" data-testid="my-knight-self-games">
            {games.map((g) => (
              <li key={g.gameId}>
                <GameRow game={g} pending={pendingIds.has(g.gameId)} selected={g.gameId === activeId} onOpen={() => setSelectedId(g.gameId)} />
              </li>
            ))}
          </ul>
          {activeId && <SelfGameDetail key={activeId} gameId={activeId} refresh={manualRefresh} onChanged={reload} />}
        </div>
      )}
      {status && games.length === 0 && status.state === 'idle' && (
        <p className="text-[11px] text-zinc-500">還沒有你的 AI 打過的局。</p>
      )}
    </section>
  );
}

function GameRow({ game, pending, selected, onOpen }: { game: MyKnightSelfGameSummary; pending: boolean; selected: boolean; onOpen: () => void }): JSX.Element {
  const m = game.myKnight;
  const won = game.humanTeam !== null && game.winner !== null ? game.humanTeam === game.winner : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={selected}
      data-testid="my-knight-self-game"
      className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left ${selected ? 'border-amber-400 bg-zinc-800' : 'border-zinc-700 bg-zinc-900/70 hover:bg-zinc-800'}`}
    >
      <span className={`w-1 self-stretch rounded-full ${game.humanTeam === 'evil' ? 'bg-rose-500' : 'bg-sky-500'}`} aria-hidden="true" />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex flex-wrap items-baseline gap-x-1.5 text-sm font-bold text-white">
          第 {m?.index ?? '?'} 局
          {won !== null && (
            <span className={`rounded px-1 text-[11px] font-normal ${won ? 'bg-emerald-900/70 text-emerald-200' : 'bg-zinc-800 text-zinc-300'}`}>{won ? '贏' : '輸'}</span>
          )}
        </span>
        <span className="block text-[11px] text-zinc-300">
          {seatZh(game.humanSeat)} {game.humanRole ? ROLE_ZH[game.humanRole] ?? game.humanRole : ''}
        </span>
        <span className={`block text-[11px] ${pending ? 'text-amber-300' : 'text-zinc-500'}`}>{gameReviewText(game)}</span>
      </span>
    </button>
  );
}

/** 一條世界線（0 = 根局）在畫面上要用的東西。 */
interface LineData {
  id: number;
  line: MyKnightLineView;
  trace: PracticeTracePayload;
  reviews: Record<string, SelfReviewMark>;
  viewedAt?: number;
  depth: number;
  /** 分支：從哪一步分出去（這一步以前沿用父線，不能改）。 */
  fromEntryId: number;
}

function linesOf(view: MyKnightSelfGameView): Map<number, LineData> {
  const t = view.trace;
  const info = view.myKnight;
  const sheet = t.scoresheet;
  const out = new Map<number, LineData>();
  out.set(0, {
    id: 0,
    line: {
      winner: t.winner as MyKnightLineView['winner'],
      ...(t.endReason ? { endReason: t.endReason } : {}),
      voteHistory: sheet?.voteHistory ?? [],
      questHistory: sheet?.questHistory ?? [],
      ladyOfTheLakeHistory: sheet?.ladyOfTheLakeHistory ?? [],
      ...(sheet?.assassinTargetSeat ? { assassinTargetSeat: sheet.assassinTargetSeat } : {}),
      entries: t.entries,
    },
    trace: t,
    reviews: info.reviews,
    viewedAt: info.viewedAt,
    depth: 0,
    fromEntryId: 0,
  });
  for (const b of info.branches) {
    out.set(b.id, {
      id: b.id,
      line: b.line,
      trace: {
        ...t,
        roomId: `${t.roomId}#${b.id}`,
        winner: b.line.winner,
        endReason: b.line.endReason,
        entries: b.line.entries,
        scoresheet: {
          voteHistory: b.line.voteHistory,
          questHistory: b.line.questHistory,
          ladyOfTheLakeHistory: b.line.ladyOfTheLakeHistory,
          ...(b.line.assassinTargetSeat ? { assassinTargetSeat: b.line.assassinTargetSeat } : {}),
        },
      },
      reviews: b.reviews,
      viewedAt: b.viewedAt,
      depth: b.depth,
      fromEntryId: b.fromEntryId,
    });
  }
  return out;
}

const winnerZh = (w: MyKnightLineView['winner']): string => (w === 'good' ? '好人贏' : w === 'evil' ? '壞人贏' : '沒打完');

/** onChanged：存了改動、按了看完了、if 世界線打完 → 左邊清單與「打 10 局」重讀。refresh：按「重新整理」時加一，這一局也重讀。 */
function SelfGameDetail({ gameId, refresh, onChanged }: { gameId: string; refresh: number; onChanged: () => void }): JSX.Element {
  const { t } = useTranslation(AI_KNIGHTS_NS);
  const { t: tp } = useTranslation(PRACTICE_NS);
  const [view, setView] = useState<MyKnightSelfGameView | null>(null);
  const [lineId, setLineId] = useState(0);
  const [marking, setMarking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openReasons, setOpenReasons] = useState<ReadonlySet<number>>(() => new Set());
  const [reloads, setReloads] = useState(0);
  const reload = useCallback((): void => setReloads((n) => n + 1), []);

  // 分支還在排隊或打（或剛排進去、還沒讀到）：這一次讀完（成功或失敗）之後隔 4 秒再讀，直到成功讀到沒有分支在打。
  // 還沒成功讀到過（剛打開）時讀失敗也會再試。改步驟、按看完了之後，在那之前送出的讀取結果不用（不蓋掉剛存的）。
  const pollRef = useRef(false);
  const loadedRef = useRef(false);
  const firstFailsRef = useRef(0);
  const writesRef = useRef(0);
  const onQueued = useCallback((): void => { pollRef.current = true; reload(); onChanged(); }, [reload, onChanged]);
  // 按「重新整理」：之前讀失敗用完的重試次數歸零（下面那一段會因為 refresh 變了再讀一次）。
  useEffect(() => { firstFailsRef.current = 0; }, [refresh]);
  useEffect(() => {
    const token = getStoredToken();
    if (!token) return undefined;
    let alive = true;
    let timer: number | undefined;
    const writesAtStart = writesRef.current;
    // 剛打開就讀失敗：最多再試 5 次（找不到這一局之類的不會一直試）。
    const next = (): void => { if (alive && (pollRef.current || (!loadedRef.current && firstFailsRef.current <= 5))) timer = window.setTimeout(reload, 4000); };
    fetchMyKnightSelfGame(token, gameId)
      .then((v) => {
        if (!alive) return;
        if (writesRef.current !== writesAtStart) {
          // 讀的時候剛好存了東西：這份是舊的，丟掉、馬上再讀一次。
          reload();
          return;
        }
        loadedRef.current = true;
        setView(v);
        setError(null);
        const wasPolling = pollRef.current;
        pollRef.current = v.myKnight.branchJobs.length > 0;
        // if 世界線剛打完：左邊清單（多了一條沒看完）、「打 10 局」也要跟著更新。
        if (wasPolling && !pollRef.current) onChanged();
        next();
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : '讀取失敗');
        if (!loadedRef.current) firstFailsRef.current++;
        next();
      });
    return (): void => { alive = false; window.clearTimeout(timer); };
  }, [gameId, reloads, reload, refresh, onChanged]);

  const lines = useMemo(() => (view ? linesOf(view) : new Map<number, LineData>()), [view]);
  const current = lines.get(lineId) ?? lines.get(0);
  const sheet = useMemo(() => (current ? scoresheetRoom(current.trace) : null), [current]);
  const recordText = useMemo(() => (sheet ? formatPracticeReplayText(sheet.room) : ''), [sheet]);
  const mine = useMemo(() => (current && view ? knightEntries(current.line.entries, view.myKnight.knightSeat) : []), [current, view]);
  const mineIds = useMemo(() => mine.map((e) => e.id), [mine]);

  const onMarked = useCallback((line: number, key: string, mark: SelfReviewMark | null): void => {
    writesRef.current++;
    setView((v) => {
      if (!v) return v;
      const apply = (r: Record<string, SelfReviewMark>): Record<string, SelfReviewMark> => {
        const next = { ...r };
        if (mark) next[key] = mark;
        else delete next[key];
        return next;
      };
      if (line === 0) return { ...v, myKnight: { ...v.myKnight, reviews: apply(v.myKnight.reviews) } };
      return { ...v, myKnight: { ...v.myKnight, branches: v.myKnight.branches.map((b) => (b.id === line ? { ...b, reviews: apply(b.reviews) } : b)) } };
    });
    // 左邊那一局的「改了幾步」跟著更新。
    onChanged();
  }, [onChanged]);

  const markViewed = async (): Promise<void> => {
    const token = getStoredToken();
    if (!token || marking || !current) return;
    setMarking(true);
    setError(null);
    try {
      const res = await markMyKnightSelfViewed(token, gameId, current.id || undefined);
      writesRef.current++;
      setView((v) => {
        if (!v) return v;
        if (current.id === 0) return { ...v, myKnight: { ...v.myKnight, viewedAt: res.viewedAt, unviewed: res.unviewed } };
        return { ...v, myKnight: { ...v.myKnight, unviewed: res.unviewed, branches: v.myKnight.branches.map((b) => (b.id === current.id ? { ...b, viewedAt: res.viewedAt } : b)) } };
      });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : '沒有存成功');
    } finally {
      setMarking(false);
    }
  };

  if (!view || !current) {
    return (
      <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
        {error ? <p className="text-xs text-rose-300">{error}</p> : <p className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} className="animate-spin" aria-hidden="true" />讀取中…</p>}
      </div>
    );
  }
  const info = view.myKnight;
  const isRoot = current.id === 0;
  const changed = Object.keys(current.reviews).length;
  const canBranchHere = current.depth < info.limits.maxDepth && info.branches.length + info.branchJobs.length < info.limits.maxBranches;
  const branchBlocked = current.depth >= info.limits.maxDepth
    ? `已經是第 ${info.limits.maxDepth} 層，不能再分支（改動照樣記）。`
    : `已經有 ${info.limits.maxBranches} 條世界線，不能再分支（改動照樣記）。`;

  const actions = (entry: PracticeTraceEntry): JSX.Element => {
    if (!isRoot && entry.id < current.fromEntryId) return <p className="text-[11px] text-zinc-500">分歧前</p>;
    if (!isRoot && entry.id === current.fromEntryId) return <p className="text-[11px] text-sky-300">你改的這步</p>;
    return (
      <StepChange
        key={`${current.id}-${entry.id}`}
        gameId={gameId}
        line={current.id}
        entry={entry}
        mark={current.reviews[`e${entry.id}`]}
        canBranch={canBranchHere}
        branchBlocked={branchBlocked}
        limits={info.limits}
        onMarked={onMarked}
        onQueued={onQueued}
      />
    );
  };
  const viewedLabel = isRoot ? '這局看完了' : '這條看完了';
  const tree = lineTree(info.branches);
  const note = branchNoteText(info.branchNote);
  const allOpen = allReasonsOpen(openReasons, mineIds);
  const h3 = 'text-xs font-bold text-amber-200';

  return (
    <div className="min-w-0 space-y-3" data-testid="my-knight-self-detail">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-bold text-white">第 {info.index} 局 · {seatZh(info.knightSeat)} · {winnerZh(current.line.winner)}</h3>
        {current.viewedAt ? (
          <span className="inline-flex items-center gap-1 text-xs text-emerald-300" data-testid="my-knight-self-viewed-state">
            <CheckCheck size={14} aria-hidden="true" />{viewedLabel}{changed > 0 ? `（改 ${changed} 步）` : ''}
          </span>
        ) : (
          <button
            type="button"
            disabled={marking}
            onClick={() => void markViewed()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-bold text-black hover:bg-emerald-400 disabled:opacity-60"
            data-testid="my-knight-self-mark-viewed"
          >
            {marking ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <CheckCheck size={14} aria-hidden="true" />}{viewedLabel}
          </button>
        )}
        {info.unviewed > 0 && current.viewedAt && (
          <span className="text-[11px] text-amber-300" data-testid="my-knight-self-unviewed">還有 {info.unviewed} 條沒看完</span>
        )}
        {error && <span className="text-[11px] text-rose-300">{error}</span>}
      </div>

      {(info.branches.length > 0 || info.branchJobs.length > 0 || note) && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="my-knight-self-lines">
          {tree.map(({ id }) => {
            const d = lines.get(id);
            if (!d) return null;
            const b = info.branches.find((x) => x.id === id);
            const parentEntries = b ? lines.get(b.parent)?.line.entries ?? [] : [];
            const selected = id === current.id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => { setLineId(id); setOpenReasons(new Set()); }}
                title={b ? branchLabel(b, parentEntries) : undefined}
                aria-pressed={selected}
                className={`rounded border px-2 py-0.5 text-[11px] ${selected ? 'border-sky-400 bg-sky-900/50 text-white' : 'border-zinc-700 bg-zinc-900/70 text-zinc-200 hover:bg-zinc-800'}`}
                data-testid="my-knight-self-line"
              >
                {b ? `分支 ${b.id}` : '原本'}
                <span className={`ml-1 ${d.viewedAt ? 'text-emerald-300' : 'text-amber-300'}`}>{d.viewedAt ? '✓' : '•'}</span>
              </button>
            );
          })}
          {info.branchJobs.length > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] text-sky-200">
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />{info.branchJobs.length} 條在打
            </span>
          )}
          {note && <span className="text-[11px] text-amber-300">{note}</span>}
        </div>
      )}

      {/* 1. 牌譜圖表 */}
      {sheet && (
        <section className="space-y-1.5" data-testid="my-knight-self-chart">
          <h4 className={h3}>{t('self.chart')}</h4>
          <div className="overflow-x-auto">
            <FullScoresheetLayout room={sheet.room} currentPlayer={sheet.me} />
          </div>
        </section>
      )}

      {/* 2. 文字牌譜 */}
      {recordText && (
        <section className="space-y-1.5" data-testid="my-knight-self-text">
          <h4 className={h3}>{t('self.text')}</h4>
          <div className="overflow-x-auto rounded-md border border-zinc-800 bg-black/60 p-2 font-mono text-[11px] leading-relaxed text-zinc-200">
            <RecordTextBlock text={recordText} />
          </div>
        </section>
      )}

      {/* 3. 回饋：只列你的 AI 自己的動作；理由預設收起 */}
      <section className="space-y-1.5" data-testid="my-knight-self-feedback">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className={h3}>{t('self.feedback')}</h4>
          {mine.length > 0 && (
            <button
              type="button"
              onClick={() => setOpenReasons((o) => toggleAllReasons(o, mineIds))}
              aria-expanded={allOpen}
              className="inline-flex items-center gap-0.5 rounded border border-zinc-600 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-800"
              data-testid="my-knight-self-reasons-all"
            >
              {allOpen ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
              {allOpen ? t('self.reasonsHide') : t('self.reasonsShow')}
            </button>
          )}
        </div>
        {mine.length === 0 ? (
          <p className="text-[11px] text-zinc-500">{t('self.noSteps')}</p>
        ) : (
          <ul className="space-y-1.5">
            {mine.map((e) => {
              const open = openReasons.has(e.id);
              return (
                <li key={`${current.id}-${e.id}`} className="space-y-1 rounded-md border border-zinc-800 bg-zinc-950/60 px-2.5 py-1.5" data-testid="my-knight-self-entry">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="text-zinc-400">{stepWhereT(e, tp)} · {tp(`kind.${e.kind}`)}</span>
                    <span className="font-semibold text-white">→ {e.action}</span>
                    <button
                      type="button"
                      onClick={() => setOpenReasons((o) => toggleReason(o, e.id))}
                      aria-expanded={open}
                      className="ml-auto inline-flex items-center gap-0.5 text-[11px] text-zinc-400 hover:text-zinc-200"
                      data-testid="my-knight-self-reason-toggle"
                    >
                      {t('self.reason')}{open ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
                    </button>
                  </div>
                  {open && (
                    <div className="border-l border-zinc-700 pl-2" data-testid="my-knight-self-reason">
                      <PracticeEntryReason entry={e} />
                    </div>
                  )}
                  {actions(e)}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

/**
 * 一步旁邊的「改」：預設就是「像我」；按「改」寫下「我不會這樣（我會怎麼做）」→ 存起來、寫進練習回報。改過的可以再改或撤回。
 * 也可以選「我會改成的動作」→ 開一條樹狀 if 世界線（`line` = 這一步在哪條世界線上，0 = 根局）。
 */
function StepChange({ gameId, line, entry, mark, canBranch, branchBlocked, limits, onMarked, onQueued }: {
  gameId: string;
  line: number;
  entry: PracticeTraceEntry;
  mark?: SelfReviewMark;
  canBranch: boolean;
  branchBlocked: string;
  limits: { maxBranches: number; maxDepth: number };
  onMarked: (line: number, key: string, mark: SelfReviewMark | null) => void;
  onQueued: () => void;
}): JSX.Element {
  const initial = useMemo(() => initialActionFor(entry), [entry]);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(mark?.note ?? '');
  const [fork, setFork] = useState(false);
  const [action, setAction] = useState<MyKnightPlayerAction | null>(initial);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const ready = action ? actionReady(action, entry) : { ok: false, same: true };

  const send = async (verdict: 'like' | 'unlike'): Promise<void> => {
    const token = getStoredToken();
    if (!token || sending) return;
    if (verdict === 'unlike' && !note.trim()) {
      setMessage('請寫下你會怎麼做');
      return;
    }
    if (verdict === 'unlike' && fork && action && !ready.ok) {
      setMessage(`要選 ${(entry.detail.team ?? []).length} 家`);
      return;
    }
    setSending(true);
    setMessage(null);
    try {
      const withAction = verdict === 'unlike' && fork && action && canBranch;
      const res = await reviewMyKnightSelfItem(token, gameId, {
        ...(line ? { branch: line } : {}),
        id: entry.id,
        verdict,
        ...(verdict === 'unlike' ? { note: note.trim() } : {}),
        ...(withAction ? { action } : {}),
      });
      onMarked(line, `e${entry.id}`, res.mark);
      setOpen(false);
      if (!res.mark) setNote('');
      const parts = [
        res.reportSaved === false ? '改好了；練習回報目前寫不進去，改動照樣存了。' : null,
        branchOutcomeText(res.branch as MyKnightBranchOutcome | undefined, limits),
      ].filter(Boolean);
      setMessage(parts.length > 0 ? parts.join(' ') : null);
      if (res.branch === 'queued') onQueued();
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
          {initial && (
            canBranch ? (
              <div className="space-y-1.5 rounded border border-sky-800/60 bg-sky-950/20 p-2">
                <label className="flex items-center gap-1.5 text-[11px] text-sky-200">
                  <input type="checkbox" checked={fork} onChange={(e) => setFork(e.target.checked)} />
                  從這步照我的改法重打（if 世界線）
                </label>
                {fork && action && (
                  <ActionPicker entry={entry} action={action} onChange={setAction} />
                )}
                {fork && ready.same && <p className="text-[11px] text-zinc-500">跟原本一樣的話不會開新的世界線。</p>}
              </div>
            ) : (
              <p className="text-[11px] text-zinc-500">{branchBlocked}</p>
            )
          )}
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

const SEATS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** 選「我會改成的動作」：派隊選幾家、投票贊成反對、任務成功失敗、湖誰、宣告什麼、刺誰。 */
function ActionPicker({ entry, action, onChange }: {
  entry: PracticeTraceEntry;
  action: MyKnightPlayerAction;
  onChange: (a: MyKnightPlayerAction) => void;
}): JSX.Element {
  const chip = (active: boolean): string => `rounded border px-2 py-0.5 text-[11px] font-semibold ${active ? 'border-sky-400 bg-sky-800/70 text-white' : 'border-zinc-600 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'}`;
  const choice = <T,>(options: Array<[T, string]>, value: T, set: (v: T) => void): JSX.Element => (
    <div className="flex flex-wrap gap-1">
      {options.map(([v, label]) => (
        <button key={label} type="button" className={chip(v === value)} onClick={() => set(v)}>{label}</button>
      ))}
    </div>
  );
  switch (action.kind) {
    case 'team_propose': {
      const need = (entry.detail.team ?? []).length;
      const team = action.team ?? [];
      const toggle = (seat: number): void => {
        const next = team.includes(seat) ? team.filter((x) => x !== seat) : [...team, seat];
        onChange({ ...action, team: next.sort((a, b) => a - b) });
      };
      return (
        <div className="space-y-1">
          <p className="text-[11px] text-zinc-400">選 {need} 家（已選 {team.length} 家）</p>
          <div className="flex flex-wrap gap-1">
            {SEATS.map((seat) => (
              <button key={seat} type="button" className={chip(team.includes(seat))} onClick={() => toggle(seat)}>{seatZh(seat)}</button>
            ))}
          </div>
        </div>
      );
    }
    case 'team_vote':
      return choice<boolean>([[true, '贊成'], [false, '反對']], action.vote ?? true, (vote) => onChange({ ...action, vote }));
    case 'quest_card':
      return choice<'success' | 'fail'>([['success', '出成功'], ['fail', '出失敗']], action.card ?? 'success', (card) => onChange({ ...action, card }));
    case 'lake_declare':
      return choice<'good' | 'evil' | null>([['good', '宣告好人'], ['evil', '宣告壞人'], [null, '不公開']], action.claim ?? null, (claim) => onChange({ ...action, claim }));
    case 'lake_target':
    case 'assassinate':
      return (
        <div className="flex flex-wrap gap-1">
          {SEATS.filter((seat) => seat !== entry.botSeat).map((seat) => (
            <button key={seat} type="button" className={chip(action.target === seat)} onClick={() => onChange({ ...action, target: seat })}>{seatZh(seat)}</button>
          ))}
        </div>
      );
    default:
      return <></>;
  }
}
