import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, CheckCheck, ChevronDown, ChevronUp, Loader2, MessageSquare, Pencil, RefreshCw, Star, Undo2 } from 'lucide-react';
import '../../i18n/aiKnights';
import { AI_KNIGHTS_NS } from '../../i18n/aiKnights';
import '../../i18n/practice';
import { PRACTICE_NS } from '../../i18n/practice';
import HelpLink from '../HelpLink';
import DecisionCard from '../practice/DecisionCard';
import { RecordSheet, RecordTextDetails, type RecordRowExtra } from '../records/RecordSheet';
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
import { formatPracticeReplayText, practiceRecordGame } from '../../utils/practiceReplayText';
import { seatChar } from '../../utils/recordAdapters';
import { seatText } from '../../utils/seatDisplay';
import { scoresheetRoom } from '../../utils/practiceScoresheet';
import {
  actionReady,
  allReasonsOpen,
  branchLabel,
  branchNoteText,
  branchOutcomeText,
  defaultSelfGameId,
  entriesByRow,
  focusRowKey,
  focusSpotText,
  focusText,
  gameReviewText,
  initialActionFor,
  isUnlike,
  knightEntries,
  lakePrivateResult,
  lastNoteText,
  lineFocusSpots,
  lineTree,
  myKnightSelfButton,
  partialBatchText,
  ROLE_ZH,
  seatZh,
  selfGamesHint,
  selfStepsHint,
  sortSelfGames,
  stepWhereT,
  toggleAllReasons,
  toggleReason,
  unlikeCount,
} from '../../utils/myKnightSelf';
import { LoadingHint, LoadError } from '../LoadState';
import { actionErrorText, loadErrorText } from '../../utils/loadError';
import { punct, tx } from '../../i18n/tx';
import { txNode } from '../../hooks/txNode';

/**
 * 我的騎士頁：「讓我的 AI 打 10 局」（站長 2026-12-09 規格；伺服器 services/myKnightSelfGames.ts）。
 * 一批固定 10 局：1 席是你的 AI騎士、9 席百科AI；10 局 = 忠臣、派西 × 5 個 spot（2-5＋湖、1-5、兩紅後 3-5、藍紅紅／紅藍紅 第四局），
 * 每一局都是自然打出 spot、你的 AI 當 spot 隊長的局（伺服器 practice/myKnightFocus.ts、myKnightSelfPlay.ts）。你的 AI 每一步預設就是「確認沒問題（像我）」，
 * 不像的按「改」→「我不會這樣（附我會怎麼做）」，還可以順便選「我會改成的動作」→ 開一條樹狀 if 世界線
 *（同一副牌、同樣的 AI，從那一步照你改的接著打完）。每局看完按一次「這局看完了」，最新一批 10 局都按過才能再打下一批。
 *
 * 版面（站長 2026-12-13：「回饋 直接 加在 文字紀錄旁邊 這樣就可以直接點開不一樣的動作來回饋 其他沒特別回饋的就視為動作相同」）：
 * 左邊局的清單（照 spot 排、標 spot 名），
 * 右邊（手機疊在下面）牌譜圖表＋文字牌譜。你的 AI 有動作的列，文字紀錄旁邊有小按鈕：點開看理由、按「改」。
 * 「先看這裡」的列框起來、打開時捲過去。沒改的步，按「這局看完了」時伺服器存成「像我」（implicit）。長說明在說明頁（help-knight-self-games）。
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
        setError(loadErrorText(err));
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
      setError(actionErrorText(err, tx('沒有開始')));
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
          <span>{tx('我的 AI 打的局')}</span>
          <HelpLink anchor="help-knight-self-games" />
        </h2>
        <button
          type="button"
          onClick={() => { reload(); setManualRefresh((n) => n + 1); }}
          className="inline-flex items-center gap-1 rounded border border-zinc-600 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
        >
          <RefreshCw size={12} aria-hidden="true" />{tx('重新整理')}
        </button>
      </div>

      {!status && !error && (
        <LoadingHint label={tx('讀取中…')} className="flex items-center gap-2 text-xs text-zinc-400" iconSize={14} />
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
              {myKnightSelfButton()}
            </button>
            {status.knightName && <span className="text-[11px] text-zinc-400">{status.knightName}</span>}
          </div>
          {hint && <p className="text-xs leading-relaxed text-amber-200" data-testid="my-knight-self-hint">{hint}</p>}
          {status.eligible && !status.trained && (
            <p className="text-[11px] leading-relaxed text-zinc-400" data-testid="my-knight-self-untrained">
              {tx('還沒用練習局訓練過，可能不太像你。')}
            </p>
          )}
          {note && <p className="text-[11px] text-zinc-400">{note}</p>}
        </div>
      )}
      {error && (status
        ? <p className="text-xs text-rose-300">{error}</p>
        : <LoadError message={error} onRetry={() => { setError(null); reload(); }} className="text-xs" align="start" />)}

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
        <p className="text-[11px] text-zinc-500">{tx('還沒有你的 AI 打過的局。')}</p>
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
          {txNode`第 ${m?.index ?? '?'} 局${won !== null && (
            <span className={`rounded px-1 text-[11px] font-normal ${won ? 'bg-emerald-900/70 text-emerald-200' : 'bg-zinc-800 text-zinc-300'}`}>{won ? tx('贏') : tx('輸')}</span>
          )}`}
        </span>
        <span className="block text-[11px] text-zinc-300">
          {seatZh(game.humanSeat)} {game.humanRole ? ROLE_ZH[game.humanRole] ?? game.humanRole : ''}
        </span>
        <span className={`block text-[11px] ${pending ? 'text-amber-300' : 'text-zinc-500'}`}>{gameReviewText(game)}</span>
        {focusText(m?.focus) && (
          <span className="flex items-center gap-0.5 text-[11px] text-amber-200" data-testid="my-knight-self-game-focus">
            <Star size={10} aria-hidden="true" className="flex-shrink-0" />{focusText(m?.focus)}
          </span>
        )}
      </span>
    </button>
  );
}

type UnlikeMark = Extract<SelfReviewMark, { verdict: 'unlike' }>;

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

const winnerZh = (w: MyKnightLineView['winner']): string => (w === 'good' ? tx('好人贏') : w === 'evil' ? tx('壞人贏') : tx('沒打完'));

/** onChanged：存了改動、按了看完了、if 世界線打完 → 左邊清單與「打 10 局」重讀。refresh：按「重新整理」時加一，這一局也重讀。 */
function SelfGameDetail({ gameId, refresh, onChanged }: { gameId: string; refresh: number; onChanged: () => void }): JSX.Element {
  const { t } = useTranslation(AI_KNIGHTS_NS);
  const { t: tp } = useTranslation(PRACTICE_NS);
  const [view, setView] = useState<MyKnightSelfGameView | null>(null);
  const [lineId, setLineId] = useState(0);
  const [marking, setMarking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openReasons, setOpenReasons] = useState<ReadonlySet<number>>(() => new Set());
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(() => new Set());
  const boxRef = useRef<HTMLDivElement>(null);
  const autoFocusedRef = useRef(false);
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
        setError(loadErrorText(err));
        if (!loadedRef.current) firstFailsRef.current++;
        next();
      });
    return (): void => { alive = false; window.clearTimeout(timer); };
  }, [gameId, reloads, reload, refresh, onChanged]);

  const lines = useMemo(() => (view ? linesOf(view) : new Map<number, LineData>()), [view]);
  const current = lines.get(lineId) ?? lines.get(0);
  const sheet = useMemo(() => (current ? scoresheetRoom(current.trace) : null), [current]);
  const record = useMemo(() => (sheet ? practiceRecordGame(sheet.room) : null), [sheet]);
  const recordText = useMemo(() => (sheet ? formatPracticeReplayText(sheet.room) : ''), [sheet]);
  const mine = useMemo(() => (current && view ? knightEntries(current.line.entries, view.myKnight.knightSeat) : []), [current, view]);
  const mineIds = useMemo(() => mine.map((e) => e.id), [mine]);
  // 牌譜圖上有的列（派隊 p輪-次、任務 m輪、湖 l輪），騎士的步照列分組；對不到列的（刺殺）放圖下面。
  const rowKeys = useMemo(() => {
    const s = new Set<string>();
    record?.rounds.forEach((rd, r) => {
      rd.proposals.forEach((_, a) => s.add(`p${r + 1}-${a + 1}`));
      if (rd.mission) s.add(`m${r + 1}`);
    });
    record?.lakes.forEach((l) => s.add(`l${l.after}`));
    return s;
  }, [record]);
  const grouped = useMemo(() => entriesByRow(mine, rowKeys), [mine, rowKeys]);
  // 「先看這裡」照每條線自己的牌譜：if 世界線只標還留著的 spot 列（伺服器對過；在 spot 之前就分歧的沒有）。
  const focusSpots = useMemo(() => (current && view ? lineFocusSpots(view.myKnight, current.id) : []), [current, view]);
  const focusKeys = useMemo(() => new Set(focusSpots.map(focusRowKey).filter((k) => rowKeys.has(k))), [focusSpots, rowKeys]);
  const scrollToRow = useCallback((key: string): void => {
    const el = boxRef.current?.querySelector(`[data-row="${key}"]`);
    if (el && 'scrollIntoView' in el) (el as HTMLElement).scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);
  // 剛打開這一局、換一條世界線：「先看這裡」有你的 AI 動作的列直接展開，捲到第一列（換一次線做一次；這一段要排在下面那一段前面）。
  useEffect(() => { autoFocusedRef.current = false; }, [lineId]);
  useEffect(() => {
    if (autoFocusedRef.current || focusKeys.size === 0) return;
    autoFocusedRef.current = true;
    const keys = [...focusKeys];
    const rows = keys.filter((k) => grouped.byRow.has(k));
    setOpenRows(new Set(rows));
    setOpenReasons(new Set(rows.flatMap((k) => grouped.byRow.get(k)!.map((e) => e.id))));
    window.requestAnimationFrame?.(() => scrollToRow(keys[0]));
  }, [focusKeys, grouped, scrollToRow]);

  // 「這局看完了」送出中存的回饋（`線:鍵`）：回來的結果不蓋掉這些。
  const inFlightMarksRef = useRef<Set<string> | null>(null);
  const onMarked = useCallback((line: number, key: string, mark: SelfReviewMark | null): void => {
    writesRef.current++;
    inFlightMarksRef.current?.add(`${line}:${key}`);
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

  // 「這局看完了」：伺服器把這條線沒改的步都存成「像我」（implicit），回傳存好的回饋。
  const markViewed = async (): Promise<void> => {
    const token = getStoredToken();
    if (!token || marking || !current) return;
    setMarking(true);
    setError(null);
    try {
      const local = new Set<string>();
      inFlightMarksRef.current = local;
      const res = await markMyKnightSelfViewed(token, gameId, current.id || undefined).finally(() => { inFlightMarksRef.current = null; });
      writesRef.current++;
      setView((v) => {
        if (!v) return v;
        // 伺服器只補沒回饋的步；畫面上已經有的（例如送出中剛存的「改」）優先。
        const merge = (r: Record<string, SelfReviewMark>): Record<string, SelfReviewMark> => {
          if (!res.reviews) return r;
          const next = { ...res.reviews };
          for (const k of Object.keys(r)) if (local.has(`${current.id}:${k}`)) next[k] = r[k];
          for (const k of Object.keys(next)) if (local.has(`${current.id}:${k}`) && !r[k]) delete next[k];
          return next;
        };
        if (current.id === 0) return { ...v, myKnight: { ...v.myKnight, viewedAt: res.viewedAt, unviewed: res.unviewed, reviews: merge(v.myKnight.reviews) } };
        return { ...v, myKnight: { ...v.myKnight, unviewed: res.unviewed, branches: v.myKnight.branches.map((b) => (b.id === current.id ? { ...b, viewedAt: res.viewedAt, reviews: merge(b.reviews) } : b)) } };
      });
      onChanged();
    } catch (err) {
      setError(actionErrorText(err, tx('沒有存成功')));
    } finally {
      setMarking(false);
    }
  };

  if (!view || !current) {
    return (
      <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
        {error ? <LoadError message={error} onRetry={() => { setError(null); reload(); }} className="text-xs" align="start" /> : <LoadingHint label={tx('讀取中…')} className="flex items-center gap-2 text-xs text-zinc-400" iconSize={14} />}
      </div>
    );
  }
  const info = view.myKnight;
  const isRoot = current.id === 0;
  const changed = unlikeCount(current.reviews);
  const canBranchHere = current.depth < info.limits.maxDepth && info.branches.length + info.branchJobs.length < info.limits.maxBranches;
  const branchBlocked = current.depth >= info.limits.maxDepth
    ? tx`已經是第 ${info.limits.maxDepth} 層，不能再分支（改動照樣記）。`
    : tx`已經有 ${info.limits.maxBranches} 條分支，不能再分支（改動照樣記）。`;

  const actions = (entry: PracticeTraceEntry): JSX.Element => {
    if (!isRoot && entry.id < current.fromEntryId) return <p className="text-[11px] text-zinc-500">{tx('分歧前')}</p>;
    if (!isRoot && entry.id === current.fromEntryId) return <p className="text-[11px] text-sky-300">{tx('你改的這步')}</p>;
    return (
      <StepChange
        key={`${current.id}-${entry.id}`}
        gameId={gameId}
        line={current.id}
        entry={entry}
        mark={((m): UnlikeMark | undefined => (isUnlike(m) ? m : undefined))(current.reviews[`e${entry.id}`])}
        canBranch={canBranchHere}
        branchBlocked={branchBlocked}
        limits={info.limits}
        onMarked={onMarked}
        onQueued={onQueued}
      />
    );
  };
  const viewedLabel = isRoot ? tx('這局看完了') : tx('這條看完了');
  const tree = lineTree(info.branches);
  const note = branchNoteText(info.branchNote);
  // 全部展開 = 每條理由、每個有動作的列都開著（手動收起一列就不算）。
  const allOpen = allReasonsOpen(openReasons, mineIds) && [...grouped.byRow.keys()].every((k) => openRows.has(k));
  // 點開一列 = 那一列的理由一起打開；收起 = 一起收。
  const toggleRow = (key: string, ids: readonly number[]): void => {
    const opening = !openRows.has(key);
    setOpenRows((o) => toggleReason(o, key));
    setOpenReasons((o) => {
      const next = new Set(o);
      for (const id of ids) {
        if (opening) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };
  const h3 = 'text-xs font-bold text-amber-200';
  const card = (e: PracticeTraceEntry): JSX.Element => {
    // 牌譜圖只畫公開宣告：湖中宣告跟你的 AI 私下驗到的不一樣時，卡片上補一格「實際驗到」。
    const saw = lakePrivateResult(e);
    return (
      <DecisionCard
        key={`${current.id}-${e.id}`}
        testId="my-knight-self-entry"
        team={e.botTeam}
        tag={tp(`kind.${e.kind}`)}
        who={`${seatText(e.botSeat)} ${tp(`role.${e.botRole}`)}`}
        action={e.action}
        badges={saw && <span className="rounded bg-cyan-900/60 px-1.5 py-0.5 text-[10px] text-cyan-200" data-testid="my-knight-self-lake-saw">{t(`self.lakeSaw.${saw}`)}</span>}
        where={stepWhereT(e, tp)}
        reason={e}
        reasonToggle={{ open: openReasons.has(e.id), onToggle: () => setOpenReasons((o) => toggleReason(o, e.id)), label: t('self.reason'), testId: 'my-knight-self-reason-toggle', reasonTestId: 'my-knight-self-reason' }}
      >
        {actions(e)}
      </DecisionCard>
    );
  };
  // 文字紀錄旁邊：你的 AI 有動作的列放小按鈕（點開 = 理由＋改），「先看這裡」的列框起來加星號。
  const rowExtra = (key: string): RecordRowExtra | null => {
    const list = grouped.byRow.get(key);
    const focus = focusKeys.has(key);
    if (!list && !focus) return null;
    const open = openRows.has(key);
    const edited = list?.some((e) => isUnlike(current.reviews[`e${e.id}`])) ?? false;
    return {
      focus,
      control: (
        <>
          {focus && <Star size={10} aria-label={t('self.focus')} className="flex-shrink-0 text-amber-300" />}
          {list && (
            <button
              type="button"
              onClick={() => toggleRow(key, list.map((e) => e.id))}
              aria-expanded={open}
              title={t('self.rowToggle')}
              className={`inline-flex h-4 flex-shrink-0 items-center rounded border px-0.5 ${edited ? 'border-amber-500 bg-amber-950/60 text-amber-200' : 'border-zinc-600 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'}`}
              data-testid="my-knight-self-row-toggle"
            >
              {edited ? <Pencil size={10} aria-hidden="true" /> : <MessageSquare size={10} aria-hidden="true" />}
              {open ? <ChevronUp size={10} aria-hidden="true" /> : <ChevronDown size={10} aria-hidden="true" />}
            </button>
          )}
        </>
      ),
      // 收起只是藏起來（不卸載）：寫到一半的「改」不會不見。
      panel: list ? <div className="space-y-1.5">{list.map(card)}</div> : null,
      panelHidden: !open,
    };
  };
  const toggleAll = (): void => {
    if (allOpen) {
      setOpenReasons(new Set());
      setOpenRows(new Set());
    } else {
      setOpenReasons(toggleAllReasons(new Set(), mineIds));
      setOpenRows(new Set(grouped.byRow.keys()));
    }
  };
  const allButton = mine.length > 0 ? (
    <button
      type="button"
      onClick={toggleAll}
      aria-expanded={allOpen}
      className="inline-flex items-center gap-0.5 rounded border border-zinc-600 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-800"
      data-testid="my-knight-self-reasons-all"
    >
      {allOpen ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
      {allOpen ? t('self.reasonsHide') : t('self.reasonsShow')}
    </button>
  ) : null;
  // 牌譜圖下面那句提示。牌譜組不出來時「這條線你的 AI 沒有動作」也要看得到（以前只畫在牌譜圖區塊裡）。
  const hint = selfStepsHint(mine.length, !!record);
  const hintLine = hint && <p className="text-[11px] text-zinc-500" data-testid="my-knight-self-same-hint">{t(`self.${hint}`)}</p>;

  return (
    <div className="min-w-0 space-y-3" data-testid="my-knight-self-detail">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-bold text-white">{tx`第 ${info.index} 局 · ${seatZh(info.knightSeat)} · ${winnerZh(current.line.winner)}`}</h3>
        {current.viewedAt ? (
          <span className="inline-flex items-center gap-1 text-xs text-emerald-300" data-testid="my-knight-self-viewed-state">
            <CheckCheck size={14} aria-hidden="true" />{viewedLabel}{changed > 0 ? tx`（改 ${changed} 步）` : ''}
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
          <span className="text-[11px] text-amber-300" data-testid="my-knight-self-unviewed">{tx`還有 ${info.unviewed} 條沒看完`}</span>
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
                onClick={() => { setLineId(id); setOpenReasons(new Set()); setOpenRows(new Set()); }}
                title={b ? branchLabel(b, parentEntries) : undefined}
                aria-pressed={selected}
                className={`rounded border px-2 py-0.5 text-[11px] ${selected ? 'border-sky-400 bg-sky-900/50 text-white' : 'border-zinc-700 bg-zinc-900/70 text-zinc-200 hover:bg-zinc-800'}`}
                data-testid="my-knight-self-line"
              >
                {b ? tx`分支 ${b.id}` : tx('原本')}
                <span className={`ml-1 ${d.viewedAt ? 'text-emerald-300' : 'text-amber-300'}`}>{d.viewedAt ? '✓' : '•'}</span>
              </button>
            );
          })}
          {info.branchJobs.length > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] text-sky-200">
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />{tx`${info.branchJobs.length} 條在打`}
            </span>
          )}
          {note && <span className="text-[11px] text-amber-300">{note}</span>}
        </div>
      )}

      {/* 牌譜圖表（全站同一個牌譜圖）：你的 AI 有動作的列，文字紀錄旁邊點開 = 理由＋改 */}
      {record && (
        <section className="space-y-1.5" data-testid="my-knight-self-chart">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className={h3}>{t('self.chart')}</h4>
            {allButton}
          </div>
          {focusKeys.size > 0 && (
            <p className="flex flex-wrap items-center gap-1 text-[11px] text-amber-200" data-testid="my-knight-self-focus">
              <Star size={12} aria-hidden="true" />{t('self.focus')}{punct('：')}
              {focusSpots.filter((s) => focusKeys.has(focusRowKey(s))).map((s) => (
                <button
                  key={focusRowKey(s)}
                  type="button"
                  onClick={() => scrollToRow(focusRowKey(s))}
                  className="rounded border border-amber-500/60 px-1.5 font-mono text-amber-100 hover:bg-amber-900/40"
                >
                  {focusSpotText(s)}
                </button>
              ))}
            </p>
          )}
          <div ref={boxRef}>
            <RecordSheet game={record} toggles highlightSeat={seatChar(info.knightSeat)} rowExtra={rowExtra} />
          </div>
          {hintLine}
        </section>
      )}
      {!record && hintLine}
      {/* 牌譜圖上沒有列的步（刺殺；牌譜組不出來時是全部）：照樣可以看理由、改 */}
      {grouped.others.length > 0 && (
        <div className="space-y-1.5" data-testid="my-knight-self-others">
          {!record && <div className="flex justify-end">{allButton}</div>}
          {grouped.others.map(card)}
        </div>
      )}

      {/* 文字牌譜（同牌譜紀錄頁，可複製） */}
      {recordText && (
        <section data-testid="my-knight-self-text">
          <RecordTextDetails text={recordText} seats={record?.seats} open label={t('self.text')} />
        </section>
      )}
    </div>
  );
}

/**
 * 一步旁邊的「改」：沒改就是「像我」（按「這局看完了」時存）；按「改」寫下「我不會這樣（我會怎麼做）」→ 存起來、寫進練習回報。改過的可以再改或撤回。
 * 也可以選「我會改成的動作」→ 開一條樹狀 if 世界線（`line` = 這一步在哪條世界線上，0 = 根局）。
 */
function StepChange({ gameId, line, entry, mark, canBranch, branchBlocked, limits, onMarked, onQueued }: {
  gameId: string;
  line: number;
  entry: PracticeTraceEntry;
  mark?: UnlikeMark;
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
      setMessage(tx('請寫下你會怎麼做'));
      return;
    }
    if (verdict === 'unlike' && fork && action && !ready.ok) {
      setMessage(tx`要選 ${(entry.detail.team ?? []).length} 家`);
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
      if (!isUnlike(res.mark)) setNote('');
      const parts = [
        res.reportSaved === false ? tx('改好了；練習回報目前寫不進去，改動照樣存了。') : null,
        branchOutcomeText(res.branch as MyKnightBranchOutcome | undefined, limits),
      ].filter(Boolean);
      setMessage(parts.length > 0 ? parts.join(' ') : null);
      if (res.branch === 'queued') onQueued();
    } catch (err) {
      setMessage(actionErrorText(err, tx('沒有存成功')));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-1.5 pt-0.5" data-testid="my-knight-self-step">
      <div className="flex flex-wrap items-center gap-2">
        {mark && (
          <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
            <Pencil size={12} aria-hidden="true" />{tx`我不會這樣：${mark.note}`}
          </span>
        )}
        <button
          type="button"
          disabled={sending}
          onClick={() => { setOpen((v) => !v); setMessage(null); }}
          className="inline-flex items-center gap-1 rounded border border-amber-600/70 bg-amber-950/40 px-2 py-0.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-900/50 disabled:opacity-60"
          data-testid="my-knight-self-change"
        >
          <Pencil size={12} aria-hidden="true" />{tx('改')}
        </button>
        {mark && (
          <button
            type="button"
            disabled={sending}
            onClick={() => void send('like')}
            className="inline-flex items-center gap-1 rounded border border-zinc-600 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-60"
            data-testid="my-knight-self-revert"
          >
            <Undo2 size={12} aria-hidden="true" />{tx('撤回（改回像我）')}
          </button>
        )}
        {sending && <Loader2 size={12} className="animate-spin text-zinc-400" aria-hidden="true" />}
        {message && <span className="text-[11px] text-amber-300">{message}</span>}
      </div>
      {open && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-zinc-400">{tx('我不會這樣，我會：')}</p>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, 500))}
            maxLength={500}
            rows={2}
            placeholder={tx('你會怎麼做？（例如：我會反對，因為 3家 剛出過失敗）')}
            className="w-full rounded border border-zinc-700 bg-black/70 px-2 py-1 text-[12px] text-white placeholder-zinc-500 focus:border-zinc-400 focus:outline-none"
          />
          {initial && (
            canBranch ? (
              <div className="space-y-1.5 rounded border border-sky-800/60 bg-sky-950/20 p-2">
                <label className="flex items-center gap-1.5 text-[11px] text-sky-200">
                  <input type="checkbox" checked={fork} onChange={(e) => setFork(e.target.checked)} />
                  {tx('從這步照我的改法重打（開一條分支）')}
                </label>
                {fork && action && (
                  <ActionPicker entry={entry} action={action} onChange={setAction} />
                )}
                {fork && ready.same && <p className="text-[11px] text-zinc-500">{tx('跟原本一樣的話不會開新的分支。')}</p>}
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
            {tx('送出')}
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
          <p className="text-[11px] text-zinc-400">{tx`選 ${need} 家（已選 ${team.length} 家）`}</p>
          <div className="flex flex-wrap gap-1">
            {SEATS.map((seat) => (
              <button key={seat} type="button" className={chip(team.includes(seat))} onClick={() => toggle(seat)}>{seatZh(seat)}</button>
            ))}
          </div>
        </div>
      );
    }
    case 'team_vote':
      return choice<boolean>([[true, tx('贊成')], [false, tx('反對')]], action.vote ?? true, (vote) => onChange({ ...action, vote }));
    case 'quest_card':
      return choice<'success' | 'fail'>([['success', tx('出成功')], ['fail', tx('出失敗')]], action.card ?? 'success', (card) => onChange({ ...action, card }));
    case 'lake_declare':
      return choice<'good' | 'evil' | null>([['good', tx('宣告好人')], ['evil', tx('宣告壞人')], [null, tx('不公開')]], action.claim ?? null, (claim) => onChange({ ...action, claim }));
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
