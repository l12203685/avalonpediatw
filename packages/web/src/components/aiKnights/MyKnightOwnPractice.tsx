import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../i18n/practice';
import { PRACTICE_NS } from '../../i18n/practice';
import { ArrowLeft, Check, ChevronRight, Loader2, RefreshCw, Scale, Undo2, UserCheck } from 'lucide-react';
import { getStoredToken } from '../../services/socket';
import HelpLink from '../HelpLink';
import DecisionCard from '../practice/DecisionCard';
import { RecordSheet, RecordTextDetails } from '../records/RecordSheet';
import type { PracticeTracePayload } from '../../services/practice';
import { formatPracticeReplayText, practiceRecordGame } from '../../utils/practiceReplayText';
import { scoresheetRoom } from '../../utils/practiceScoresheet';
import { seatChar } from '../../utils/recordAdapters';
import {
  fetchOwnCompare,
  fetchOwnPractice,
  markOwnCompare,
  startOwnCompare,
  type OwnCompareItem,
  type OwnCompareMark,
  type OwnCompareView,
  type OwnPracticeList,
  type OwnPracticeSheet,
} from '../../services/myKnight';
import {
  ownCompareActive,
  ownCompareNoteText,
  ownCompareStateText,
  ownMarkText,
  ROLE_ZH,
  seatZh,
  sortOwnCompare,
  stepWhere,
  whenZh,
} from '../../utils/myKnightSelf';
import { LoadingHint, LoadError } from '../LoadState';
import { actionErrorText, loadErrorText } from '../../utils/loadError';
import { tx } from '../../i18n/tx';
import { txNode } from '../../hooks/txNode';

const SHOW_STEP = 10;
const winnerZh = (w: 'good' | 'evil' | null): string => (w === 'good' ? tx('好人贏') : w === 'evil' ? tx('壞人贏') : tx('沒打完'));

/**
 * 我的騎士頁：本人練習局對照（站長 2026-12-09；伺服器 services/myKnightOwnPractice.ts）。
 * 挑一局自己打完的練習局 → 你的 AI騎士 在你每個決策點（派隊、投票、紅方任務牌、刺殺）會怎麼做 → 標出一樣／不一樣，
 * 不一樣的放前面、AI 的動作與理由跟你的動作並排；你標「AI 說得對」或「我是對的（附原因）」，寫進練習回報（只當驗證、不拿去訓練）。
 * 不算進「這局看完了」的門檻。對照中每 4 秒重新讀一次。
 */
export default function MyKnightOwnPractice(): JSX.Element {
  const [list, setList] = useState<OwnPracticeList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [shown, setShown] = useState(SHOW_STEP);
  const [reloads, setReloads] = useState(0);
  const reload = useCallback((): void => setReloads((n) => n + 1), []);

  // 有對照在排隊或在做：這一次讀完（成功或失敗）之後隔 4 秒再讀；打開一局時列表不輪詢（那一頁自己會讀）。
  const activeRef = useRef(false);
  useEffect(() => {
    const token = getStoredToken();
    if (!token || openId) return undefined;
    let alive = true;
    let timer: number | undefined;
    const next = (): void => { if (alive && activeRef.current) timer = window.setTimeout(reload, 4000); };
    fetchOwnPractice(token)
      .then((l) => {
        if (!alive) return;
        setList(l);
        setError(null);
        activeRef.current = l.games.some((g) => ownCompareActive(g.job));
        next();
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(loadErrorText(err));
        next();
      });
    return (): void => { alive = false; window.clearTimeout(timer); };
  }, [reloads, reload, openId]);

  const start = async (gameId: string): Promise<void> => {
    const token = getStoredToken();
    if (!token) return;
    setBusyId(gameId);
    setStartError(null);
    try {
      await startOwnCompare(token, gameId);
    } catch (err) {
      // 跟列表讀取的錯誤分開放：重新讀列表成功不會把這個訊息清掉。
      setStartError(actionErrorText(err, tx('沒有開始')));
    } finally {
      setBusyId(null);
      reload();
    }
  };

  if (openId) return <OwnCompareDetail gameId={openId} onBack={() => { setOpenId(null); reload(); }} />;

  const games = list?.games ?? [];
  return (
    <section className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4" data-testid="my-knight-own">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-bold text-zinc-100">
          <Scale size={16} aria-hidden="true" className="flex-shrink-0 text-amber-300" />{tx('本人練習局對照')}
        </h2>
        <button
          type="button"
          onClick={reload}
          className="inline-flex items-center gap-1 rounded border border-zinc-600 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
        >
          <RefreshCw size={12} aria-hidden="true" />{tx('重新整理')}
        </button>
      </div>
      <p className="text-xs leading-relaxed text-zinc-300">
        {tx('挑一局練習局，比比你和你的 AI 每一步哪裡不一樣。')} <HelpLink anchor="help-knight-own-compare" />
      </p>
      {!list && !error && (
        <LoadingHint label={tx('讀取中…')} className="flex items-center gap-2 text-xs text-zinc-400" iconSize={14} />
      )}
      {list && !list.eligible && list.reason && <p className="text-xs leading-relaxed text-amber-200">{list.reason}</p>}
      {error && <LoadError message={error} onRetry={() => { setError(null); reload(); }} className="text-xs" align="start" />}
      {startError && <p className="text-xs text-rose-300">{startError}</p>}
      {list && games.length === 0 && <p className="text-[11px] text-zinc-500">{tx('還沒有打完的練習局。')}</p>}
      {games.length > 0 && (
        <ul className="space-y-1.5" data-testid="my-knight-own-games">
          {games.slice(0, shown).map((g) => {
            const working = ownCompareActive(g.job) || busyId === g.gameId;
            return (
              <li key={g.gameId} className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900/70 px-3 py-2">
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="flex flex-wrap items-baseline gap-x-2 text-sm font-bold text-white">
                    {seatZh(g.humanSeat)}・{g.humanRole ? ROLE_ZH[g.humanRole] ?? g.humanRole : tx('角色不明')}
                    <span className="text-[11px] font-normal text-zinc-500 tabular-nums">{whenZh(g.endedAt)}</span>
                    <span className="text-[11px] font-normal text-zinc-400">{winnerZh(g.winner)}</span>
                  </span>
                  <span className="block text-xs text-zinc-300">{ownCompareStateText(g)}</span>
                </span>
                {list?.eligible && (
                  <button
                    type="button"
                    onClick={() => { void start(g.gameId); }}
                    disabled={working}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1 text-xs font-bold text-black hover:bg-amber-300 disabled:opacity-50"
                  >
                    {working ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Scale size={12} aria-hidden="true" />}
                    {g.ownCompare ? tx('重新對照') : tx('讓我的 AI 對照')}
                  </button>
                )}
                {g.ownCompare && (
                  <button
                    type="button"
                    onClick={() => setOpenId(g.gameId)}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-600 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-800"
                  >
                    {tx('打開')}<ChevronRight size={12} aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {games.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + SHOW_STEP)} className="text-[11px] text-amber-300 hover:underline">
          {tx`再多看 ${Math.min(SHOW_STEP, games.length - shown)} 局`}
        </button>
      )}
    </section>
  );
}

function OwnCompareDetail({ gameId, onBack }: { gameId: string; onBack: () => void }): JSX.Element {
  const [view, setView] = useState<OwnCompareView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const reload = useCallback((): void => setReloads((n) => n + 1), []);

  // 對照還在排隊或在做：這一次讀完（成功或失敗）之後隔 4 秒再讀。
  const pollRef = useRef(false);
  useEffect(() => {
    const token = getStoredToken();
    if (!token) return undefined;
    let alive = true;
    let timer: number | undefined;
    const next = (): void => { if (alive && pollRef.current) timer = window.setTimeout(reload, 4000); };
    fetchOwnCompare(token, gameId)
      .then((v) => {
        if (!alive) return;
        setView(v);
        setError(null);
        pollRef.current = ownCompareActive(v.job);
        next();
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(loadErrorText(err));
        next();
      });
    return (): void => { alive = false; window.clearTimeout(timer); };
  }, [gameId, reloads, reload]);

  // `rev` = 送出時畫面上那一份對照：回來時已經換成重新對照的那一份 → 不套用（伺服器那邊也不會留）。
  const onMarked = (rev: number, id: number, mark: OwnCompareMark | null): void => {
    setView((v) => {
      if (!v?.ownCompare || v.ownCompare.at !== rev) return v;
      const marks = { ...v.ownCompare.marks };
      if (mark) marks[String(id)] = mark;
      else delete marks[String(id)];
      return { ...v, ownCompare: { ...v.ownCompare, marks } };
    });
  };

  const back = (
    <button
      type="button"
      onClick={onBack}
      className="inline-flex items-center gap-1 rounded-lg border border-zinc-600 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800"
    >
      <ArrowLeft size={14} aria-hidden="true" />{tx('回到列表')}
    </button>
  );
  if (!view) {
    return (
      <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4">
        {back}
        {error ? <LoadError message={error} onRetry={() => { setError(null); reload(); }} className="text-xs" align="start" /> : <LoadingHint label={tx('讀取中…')} className="flex items-center gap-2 text-xs text-zinc-400" iconSize={14} />}
      </section>
    );
  }
  const oc = view.ownCompare;
  const items = oc ? sortOwnCompare(oc.items) : [];
  const humanTeam = view.sheet?.seats.find((s) => s.seat === view.humanSeat)?.team ?? null;
  const different = items.filter((i) => !i.same).length;
  const note = ownCompareNoteText(view.note);
  return (
    <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4" data-testid="my-knight-own-detail">
      <div className="flex flex-wrap items-center gap-2">
        {back}
        <h2 className="text-sm font-bold text-white">
          {seatZh(view.humanSeat)}・{view.humanRole ? ROLE_ZH[view.humanRole] ?? view.humanRole : tx('角色不明')} · {winnerZh(view.winner)}
        </h2>
        <span className="text-[11px] text-zinc-500 tabular-nums">{whenZh(view.endedAt)}</span>
      </div>
      {ownCompareActive(view.job) && (
        <p className="flex items-center gap-2 text-xs text-amber-200"><Loader2 size={14} className="animate-spin" aria-hidden="true" />{tx('你的 AI 正在重新對照…')}</p>
      )}
      {note && <p className="text-[11px] text-amber-300">{note}</p>}
      {view.sheet && <OwnGameRecord view={view} sheet={view.sheet} />}
      {oc ? (
        <>
          <p className="text-xs text-zinc-300" data-testid="my-knight-own-summary">
            {different > 0
              ? tx`${oc.knightName}（${whenZh(oc.at)} 對照）：${items.length} 步裡 ${different} 步跟你不一樣，放在最前面。`
              : tx`${oc.knightName}（${whenZh(oc.at)} 對照）：${items.length} 步裡 ${different} 步跟你不一樣。`}
          </p>
          <ul className="space-y-2">
            {items.map((it) => (
              <OwnCompareRow key={`${oc.at}-${it.id}`} gameId={gameId} rev={oc.at} item={it} team={humanTeam} mark={oc.marks[String(it.id)]} onMarked={onMarked} />
            ))}
          </ul>
        </>
      ) : (
        <p className="text-[11px] text-zinc-500">{tx('這局還沒有對照。')}</p>
      )}
    </section>
  );
}

/** 這局的牌譜圖與文字牌譜（全站同一套，跟「我的 AI 打的局」一樣）。 */
function OwnGameRecord({ view, sheet }: { view: OwnCompareView; sheet: OwnPracticeSheet }): JSX.Element | null {
  const room = useMemo(() => {
    const { seats, ...scoresheet } = sheet;
    const trace: PracticeTracePayload = {
      roomId: view.gameId, ownerId: '', winner: view.winner, seats, entries: [], canFlag: false, flagsLeft: 0, flaggedEntryIds: [],
      humanSeat: view.humanSeat, endedAt: view.endedAt, scoresheet,
    };
    return scoresheetRoom(trace)?.room ?? null;
  }, [view.gameId, view.winner, view.humanSeat, view.endedAt, sheet]);
  const record = useMemo(() => (room ? practiceRecordGame(room) : null), [room]);
  const text = useMemo(() => (room ? formatPracticeReplayText(room) : ''), [room]);
  if (!record) return null;
  return (
    <div className="space-y-2" data-testid="my-knight-own-record">
      <RecordSheet game={record} toggles highlightSeat={seatChar(view.humanSeat)} />
      {text && <RecordTextDetails text={text} seats={record.seats} label={tx('文字牌譜')} />}
    </div>
  );
}

function OwnCompareRow({ gameId, rev, item, team, mark, onMarked }: {
  gameId: string;
  rev: number;
  item: OwnCompareItem;
  team: 'good' | 'evil' | null;
  mark: OwnCompareMark | undefined;
  onMarked: (rev: number, id: number, mark: OwnCompareMark | null) => void;
}): JSX.Element {
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const { t: tp } = useTranslation(PRACTICE_NS);

  const send = async (verdict: 'ai_right' | 'me_right' | 'clear'): Promise<void> => {
    const token = getStoredToken();
    if (!token) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await markOwnCompare(token, gameId, { id: item.id, verdict, rev, ...(verdict === 'me_right' ? { note: note.trim() } : {}) });
      onMarked(rev, item.id, res.mark);
      setWriting(false);
      setMsg(res.reportSaved === false ? tx('標記存了，但練習回報目前寫不了。') : null);
    } catch (err) {
      setMsg(actionErrorText(err, tx('沒有存成功')));
    } finally {
      setSaving(false);
    }
  };

  const markText = ownMarkText(mark);
  return (
    <li
      className={`space-y-1.5 rounded-lg border p-2.5 ${item.same ? 'border-zinc-800 bg-zinc-950/40' : 'border-amber-700/60 bg-amber-950/10'}`}
      data-testid="my-knight-own-item"
    >
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="font-semibold text-zinc-300">{stepWhere(item)}</span>
        {item.same
          ? <span className="inline-flex items-center gap-1 text-emerald-300/80"><Check size={12} aria-hidden="true" />{tx('一樣')}</span>
          : <span className="font-semibold text-amber-300">{tx('不一樣')}</span>}
      </div>
      <p className="text-xs text-zinc-300">{txNode`你 → ${<span className="font-semibold text-white">{item.human}</span>}`}</p>
      <DecisionCard testId="my-knight-own-ai" team={team} tag={tp(`kind.${item.kind}`)} who={tx('你的 AI')} action={item.ai} reason={item} />
      {!item.same && (
        <div className="space-y-1.5">
          {markText ? (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 text-sky-300"><UserCheck size={12} aria-hidden="true" />{markText}</span>
              <button
                type="button"
                onClick={() => { void send('clear'); }}
                disabled={saving}
                className="inline-flex items-center gap-1 rounded border border-zinc-600 px-2 py-0.5 text-zinc-300 hover:bg-zinc-800 disabled:opacity-60"
              >
                <Undo2 size={12} aria-hidden="true" />{tx('撤回')}
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => { void send('ai_right'); }}
                disabled={saving}
                className="rounded border border-emerald-600/70 bg-emerald-950/40 px-2 py-0.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-60"
              >
                {tx('AI 說得對')}
              </button>
              <button
                type="button"
                onClick={() => setWriting((w) => !w)}
                disabled={saving}
                className="rounded border border-amber-600/70 bg-amber-950/40 px-2 py-0.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-900/50 disabled:opacity-60"
              >
                {tx('我是對的（附原因）')}
              </button>
            </div>
          )}
          {writing && !markText && (
            <div className="space-y-1">
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={500}
                rows={2}
                placeholder={tx('為什麼你那樣做比較好？')}
                className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100"
              />
              <button
                type="button"
                onClick={() => { void send('me_right'); }}
                disabled={saving || note.trim().length === 0}
                className="inline-flex items-center gap-1 rounded bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-black hover:bg-amber-300 disabled:opacity-50"
              >
                {saving && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}{tx('送出')}
              </button>
            </div>
          )}
          {msg && <p className="text-[11px] text-rose-300">{msg}</p>}
        </div>
      )}
    </li>
  );
}
