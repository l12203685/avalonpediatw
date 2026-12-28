import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Brain, Check, Copy, ExternalLink, Eye, Loader2, LogIn, RefreshCw } from 'lucide-react';
import '../../i18n/start';
import { START_NS } from '../../i18n/start';
import {
  fetchDailyQuiz, fetchEarlyAnswer, fetchMyDailyAnswers, submitDailyAnswer, threadsStillLoading,
  type DailyQuizBoard, type EarlyAnswer, type MyDailyAnswers, type ThreadsQuizToday, type ThreadsQuizYesterday, type WebAnswer,
} from '../../services/dailyQuiz';
import { getStoredToken } from '../../services/socket';
import { useGameStore } from '../../store/gameStore';
import { myKnightAccountKey } from '../../utils/myKnightEntry';
import {
  SEAT_ORDER, addMyAnswers, canSend, dailyAnswerView, dailyQuizLinks, groupQuizCommand, keepShownQuiz, myAnswerKey, seatDigit, seatsText, toggleSeat,
  type MyAnswer, type MyAnswerBook,
} from '../../utils/dailyAnswer';
import { COMMUNITY_LINKS } from './siteGo';
import HelpLink from '../HelpLink';
import { RecordSheet } from '../records/RecordSheet';
import { parseRecordText } from '../../utils/recordParse';
import { copyTextToClipboard } from '../../utils/clipboard';
import { LoadingHint } from '../LoadState';
import { punct } from '../../i18n/tx';
import { useZhText } from '../../hooks/useZhText';

/**
 * 首頁「每日一題」（站長 2026-12-14：「那邊就純粹放真正的每日一題（跟 threads & IG 一致）」「直接給回覆區塊」）。
 * 跟 Threads／IG 同一題（GET /api/daily-quiz 的 threads，跟群組裡 /每日一題 同一份）：問題、你是誰、牌譜（全站共用的牌譜圖，
 * 同 Threads 題目圖，只到出題那一刻）、貼文連結；下面直接作答（要登入，一個帳號一天一次，POST /api/daily-quiz/answer）。
 * 答過寫「已作答」，可以按「現在看答案」先看真人那一步和任務結果（站長 2026-12-24；角色和整局牌譜照舊隔天）；隔天在「昨天的答案」裡看答案，跟自己的答案並排。
 * 每題一顆「複製到群組」：複製 /模擬 題號，貼到群組大家一起做。聊天室的每日思考題不在首頁。
 * 題目內容是伺服器產生的繁體中文：簡體介面轉成簡體，英文介面照原樣顯示。每分鐘更新一次（伺服器還在讀題目時，過幾秒先補讀一次）；
 * 讀不到時只寫一行，不影響首頁其他部分。今天的題目沒換，重讀就在背景做：畫面留著，讀到新的才換，填到一半的不會被打斷（#674）。
 */
const REFRESH_MS = 60_000;
const RETRY_MS = 5_000;

const cardCls = 'rounded-xl border border-zinc-800 bg-zinc-900/85 p-3 sm:p-4';
const linkCls = 'inline-flex min-h-[32px] items-center gap-1 font-semibold text-sky-300 underline underline-offset-2';
const THREADS_HREF = COMMUNITY_LINKS.find((l) => l.key === 'threads')?.href ?? '';
const IG_HREF = COMMUNITY_LINKS.find((l) => l.key === 'instagram')?.href ?? '';

/**
 * 我今天、昨天的答案（GET /api/daily-quiz/me）。`todayId`、`yesterdayId`：兩天的題號（都沒有題目就不讀）；
 * `nonce`：按「重新讀取」時加一，連我的答案一起重讀。還沒讀到 = undefined；讀不到 = null（作答區照樣可以送，送出時伺服器會擋重複）。
 * 重讀時手上的留著，讀到的才記進去（addMyAnswers）。
 * `expired`：登入權杖過期（伺服器回 401）——作答區先請他登入，不等填完按送出才知道。
 */
function useMyAnswers(account: string | null, todayId: string | null, yesterdayId: string | null, nonce: number): {
  today: MyAnswer | null | undefined; yesterday: MyAnswer | null | undefined; add: (read: MyDailyAnswers | null) => void; expired: boolean;
} {
  const [book, setBook] = useState<MyAnswerBook>({});
  // 過期的是哪一個權杖：權杖換了（重新登入、重連時換新）會重讀，也不再算過期
  const [expired, setExpired] = useState<string | null>(null);
  const token = account ? getStoredToken() : null;
  const add = useCallback((read: MyDailyAnswers | null) => {
    if (account) setBook((cur) => addMyAnswers(cur, account, [todayId, yesterdayId], read));
  }, [account, todayId, yesterdayId]);
  useEffect(() => {
    if (!token || !(todayId || yesterdayId)) return undefined;
    const ctrl = new AbortController();
    void fetchMyDailyAnswers(token, ctrl.signal).catch(() => null).then((read) => {
      if (ctrl.signal.aborted) return;
      if (read === 'login') { setExpired(token); return; }
      if (read) setExpired(null);
      add(read);
    });
    return (): void => ctrl.abort();
  }, [token, todayId, yesterdayId, nonce, add]);
  const of = (id: string | null): MyAnswer | null | undefined => (account && id ? book[myAnswerKey(account, id)] : undefined);
  return { today: of(todayId), yesterday: of(yesterdayId), add, expired: token !== null && expired === token };
}

/** 每題一顆：複製 `/模擬 題號:…`，貼到群組討論。 */
function CopyToGroup({ exerciseId }: { exerciseId: string }): JSX.Element {
  const { t } = useTranslation(START_NS);
  const [done, setDone] = useState<boolean | null>(null);
  const text = groupQuizCommand(exerciseId);
  return (
    <div className="space-y-1 text-xs">
      <button type="button" data-testid="daily-quiz-copy" onClick={() => { void copyTextToClipboard(text).then(setDone); }}
        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 font-semibold text-zinc-100 hover:bg-zinc-800">
        <Copy size={12} aria-hidden="true" />{t('dqCopy')}
      </button>
      {done !== null && <p className="break-words text-zinc-400" role="status">{t(done ? 'dqCopied' : 'dqCopyFailed', { text })}</p>}
    </div>
  );
}

/** 答過的人：「現在看答案」（按了才跟伺服器拿；伺服器確認這個帳號今天答過才給）。 */
function EarlyAnswerBox({ exerciseId, assassin, onStale }: { exerciseId: string; assassin: boolean; onStale: () => void }): JSX.Element {
  const { t } = useTranslation(START_NS);
  const zh = useZhText();
  const setGameState = useGameStore((s) => s.setGameState);
  const [answer, setAnswer] = useState<EarlyAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<'dqStale' | 'dqEarlyError' | null>(null);

  if (answer) {
    return (
      <div className="space-y-0.5 text-sm" data-testid="daily-quiz-early">
        <p className="font-semibold text-amber-200">
          {answer.real.length > 0 ? t(assassin ? 'dqEarlyStab' : 'dqEarlyTeam', { seats: seatsText(answer.real) }) : t('dqEarlyNone')}
          {answer.result && `${punct('｜')}${zh(answer.result)}`}
        </p>
        <p className="text-xs text-zinc-400">{t(assassin ? 'dqEarlyRestStab' : 'dqEarlyRest')}</p>
      </div>
    );
  }

  const show = async (): Promise<void> => {
    const token = getStoredToken();
    if (!token) { setGameState('settings'); return; }
    setBusy(true);
    setNote(null);
    const r = await fetchEarlyAnswer(token, exerciseId);
    setBusy(false);
    if (r.kind === 'ok') setAnswer(r.answer);
    else if (r.kind === 'login') setGameState('settings');
    else if (r.kind === 'stale') { setNote('dqStale'); onStale(); }
    else setNote('dqEarlyError');
  };

  return (
    <div className="space-y-1">
      <button type="button" disabled={busy} data-testid="daily-quiz-early-btn" onClick={() => { void show(); }}
        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-amber-400 px-3 text-sm font-bold text-black hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40">
        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}{t('dqEarly')}
      </button>
      {note && <p className="text-xs text-amber-200" role="status">{t(note)}</p>}
    </div>
  );
}

function AnswerBox({ q, account, mine, onAnswered, onStale }: {
  q: ThreadsQuizToday & { detail: NonNullable<ThreadsQuizToday['detail']> };
  account: string | null;
  mine: MyAnswer | null | undefined;
  onAnswered: (answer: WebAnswer) => void;
  onStale: () => void;
}): JSX.Element {
  const { t } = useTranslation(START_NS);
  const setGameState = useGameStore((s) => s.setGameState);
  const [picked, setPicked] = useState<number[]>([]);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<'stale' | 'error' | null>(null);
  const { pick, choices } = q.detail;

  // undefined = 還在讀；null = 讀不到（照樣可以作答）
  const view = dailyAnswerView(account, mine, q.exerciseId);
  if (view === 'login') {
    return (
      <div className="flex flex-wrap items-center gap-2 border-t border-zinc-800 pt-2.5" data-testid="daily-quiz-login">
        <p className="text-sm text-zinc-300">{t('dqLogin')}</p>
        <button type="button" onClick={() => setGameState('settings')}
          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-amber-400 px-3 text-sm font-bold text-black hover:bg-amber-300">
          <LogIn size={14} aria-hidden="true" />{t('dqLoginBtn')}
        </button>
      </div>
    );
  }
  if (view === 'loading') {
    return <LoadingHint label={t('dqLoading')} className="flex items-center gap-2 border-t border-zinc-800 pt-2.5 text-xs text-zinc-400" iconSize={14} />;
  }
  if (view === 'answered' && mine?.answer) {
    return (
      <div className="space-y-1.5 border-t border-zinc-800 pt-2.5" data-testid="daily-quiz-answered">
        <p className="flex items-center gap-1 text-sm font-bold text-emerald-300"><Check size={15} aria-hidden="true" />{t('dqDone', { seats: seatsText(mine.answer.seats) })}</p>
        {/* 換帳號（key）：上一個帳號看過的答案不留著 */}
        <EarlyAnswerBox key={account} exerciseId={q.exerciseId} assassin={q.detail.redLine !== null} onStale={onStale} />
      </div>
    );
  }

  const send = async (): Promise<void> => {
    const token = getStoredToken();
    if (!token || !canSend(picked, pick)) return;
    setBusy(true);
    setNote(null);
    const r = await submitDailyAnswer(token, q.exerciseId, picked, why);
    setBusy(false);
    if (r.kind === 'ok' || (r.kind === 'already' && r.answer)) onAnswered(r.answer as WebAnswer);
    else if (r.kind === 'stale') { setNote('stale'); onStale(); }
    else if (r.kind === 'login') setGameState('settings');
    else setNote('error');
  };

  return (
    <form className="space-y-2 border-t border-zinc-800 pt-2.5" data-testid="daily-quiz-answer"
      onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <p className="text-xs font-semibold text-zinc-200">{t('dqPick', { count: pick, n: picked.length })}</p>
      <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10" role="group" aria-label={t('dqSeats')}>
        {SEAT_ORDER.map((seat) => {
          const on = picked.includes(seat);
          const can = choices.includes(seat);
          return (
            <button key={seat} type="button" disabled={!can || busy} aria-pressed={on} data-testid={`daily-quiz-seat-${seatDigit(seat)}`}
              onClick={() => setPicked((cur) => toggleSeat(cur, seat, pick, choices))}
              className={`min-h-[40px] rounded-lg border text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
                on ? 'border-amber-300 bg-amber-400 text-black' : 'border-zinc-700 bg-zinc-950 text-zinc-100 hover:bg-zinc-800'}`}>
              {seatDigit(seat)}
            </button>
          );
        })}
      </div>
      <input type="text" value={why} onChange={(e) => setWhy(e.target.value)} maxLength={300} placeholder={t('dqWhy')} aria-label={t('dqWhy')}
        className="min-h-[38px] w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 text-sm text-zinc-100 placeholder:text-zinc-500" />
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={!canSend(picked, pick) || busy} data-testid="daily-quiz-send"
          className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-rose-400 px-4 text-sm font-bold text-black hover:bg-rose-300 disabled:cursor-not-allowed disabled:opacity-40">
          {busy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{t('dqSend')}
        </button>
        <span className="text-xs text-zinc-500">{t('dqOnce')}</span>
      </div>
      {note && <p className="text-xs text-amber-200" role="status">{t(note === 'stale' ? 'dqStale' : 'dqError')}</p>}
    </form>
  );
}

function TodayCard({ q, children }: { q: ThreadsQuizToday; children?: JSX.Element | null }): JSX.Element {
  const { t } = useTranslation(START_NS);
  const zh = useZhText();
  const d = q.detail;
  // 精簡牌譜 → 全站共用的牌譜圖（同 Threads 題目圖、牌譜紀錄）
  const text = d ? d.events.join('\n') : '';
  const parsed = useMemo(() => (d && text ? parseRecordText(text, { leaders: d.leaders }) : null), [d, text]);
  const links = dailyQuizLinks(q, !!d && d.events.length > 0, { threads: THREADS_HREF, ig: IG_HREF });
  const linkText = { record: t('dqRecord'), threads: 'Threads', ig: 'IG' };
  return (
    <article className="min-w-0 space-y-2" data-testid="daily-quiz-today">
      {q.question && <p className="text-sm font-bold text-amber-200" data-testid="daily-quiz-question">{zh(q.question)}</p>}
      <p className="text-xs font-semibold text-rose-100">
        {d ? zh(d.identity) : t('dqYou', { seat: q.seatLabel, role: zh(q.roleLabel), id: q.exerciseId })}
        {d && <span className="font-normal text-zinc-500">{punct('｜')}{q.exerciseId}</span>}
      </p>
      {d?.redLine && <p className="text-xs text-rose-200">{zh(d.redLine)}</p>}
      {parsed?.complete ? (
        <div data-testid="daily-quiz-sheet">
          <RecordSheet game={parsed.game} highlightSeat={q.seatLabel.replace(/* 不翻：拿掉伺服器給的座位的「家」，只留數字 */ '家', '')} text={text} />
          {parsed.notes.length > 0 && (
            <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-amber-200/90">{parsed.notes.map((n, i) => <li key={`${i}-${n}`}>{zh(n)}</li>)}</ul>
          )}
        </div>
      ) : d && d.events.length > 0 ? (
        // 讀不懂的牌譜（不該發生）：照原文
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-zinc-800 bg-zinc-950 p-2 font-mono text-xs leading-relaxed text-zinc-200" data-testid="daily-quiz-sheet">
          {text}
        </pre>
      ) : null}
      {links.length > 0 && (
        <div className="flex flex-wrap gap-x-3 text-xs">
          {links.map((l) => (
            <a key={l.key} href={l.href} target="_blank" rel="noopener noreferrer" className={linkCls}>{linkText[l.key]}<ExternalLink size={12} aria-hidden="true" /></a>
          ))}
        </div>
      )}
      {/* key 加字首：children（作答區）的 key 也是題號，同一層兩個一樣的 key 會讓按鈕越畫越多 */}
      <CopyToGroup key={`copy-${q.exerciseId}`} exerciseId={q.exerciseId} />
      {children}
    </article>
  );
}

function YesterdayCard({ y, mine }: { y: ThreadsQuizYesterday; mine: MyAnswer | null | undefined }): JSX.Element {
  const { t } = useTranslation(START_NS);
  const zh = useZhText();
  return (
    <details className="rounded-lg border border-zinc-700 bg-zinc-950/60 p-3 text-xs leading-relaxed text-zinc-300" data-testid="daily-quiz-yesterday">
      <summary className="cursor-pointer font-bold text-zinc-100">{t('dqYesterday', { date: y.date })}</summary>
      <p className="mt-1.5 font-semibold text-zinc-100">{zh(y.question)}</p>
      <p>{t('dqYou', { seat: y.seatLabel, role: zh(y.roleLabel), id: y.exerciseId })}</p>
      {mine?.answer && (
        <p className="font-semibold text-amber-200" data-testid="daily-quiz-mine">
          {t('dqMine', { seats: seatsText(mine.answer.seats) })}{!!mine.real?.length && `${punct('｜')}${t('dqReal', { seats: seatsText(mine.real) })}`}
        </p>
      )}
      {y.lines.map((line, i) => <p key={`${i}-${line}`} className="break-words">{zh(line)}</p>)}
      <div className="mt-1.5"><CopyToGroup key={y.exerciseId} exerciseId={y.exerciseId} /></div>
    </details>
  );
}

export default function DailyQuizLive(): JSX.Element {
  const { t } = useTranslation(START_NS);
  const [board, setBoard] = useState<DailyQuizBoard | null>(null);
  const [status, setStatus] = useState<'loading' | 'ok' | 'failed'>('loading');
  const player = useGameStore((s) => myKnightAccountKey(s.currentPlayer));
  // 正式帳號、而且有登入權杖才算登入（沒有權杖 → 照沒登入，顯示登入）
  const account = player && getStoredToken() ? player : null;
  const [nonce, setNonce] = useState(0);

  const load = useCallback((signal?: AbortSignal) => {
    fetchDailyQuiz(signal).then(
      (b) => { if (signal?.aborted) return; if (b) setBoard((cur) => keepShownQuiz(cur, b)); setStatus(b ? 'ok' : 'failed'); },
      () => { if (!signal?.aborted) setStatus('failed'); },
    );
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    const id = window.setInterval(() => { if (document.visibilityState !== 'hidden') load(ctrl.signal); }, REFRESH_MS);
    return (): void => { ctrl.abort(); window.clearInterval(id); };
  }, [load]);

  const tq = board?.threads ?? null;
  // 伺服器還在讀題目（或昨天的答案）：過幾秒補讀一次。還是沒讀完就等每分鐘那一次，不一直重試。
  const waiting = threadsStillLoading(tq);
  useEffect(() => {
    if (!waiting) return undefined;
    const id = window.setTimeout(() => { if (document.visibilityState !== 'hidden') load(); }, RETRY_MS);
    return (): void => window.clearTimeout(id);
  }, [waiting, load]);

  const today = tq?.today ?? null;
  const mine = useMyAnswers(account, today?.exerciseId ?? null, tq?.yesterday?.exerciseId ?? null, nonce);

  const onAnswered = (answer: WebAnswer): void => {
    if (today) mine.add({ yesterday: null, today: { date: today.date, exerciseId: today.exerciseId, answer } });
  };

  return (
    <section className={`${cardCls} sm:col-span-2`} data-testid="daily-quiz" aria-labelledby="daily-quiz-title">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 id="daily-quiz-title" className="flex items-center gap-1.5 text-sm font-bold text-white">
          <Brain size={15} className="text-rose-300" aria-hidden="true" />{t('dailyTitle')}
          {today && <span className="text-xs font-normal text-zinc-400">{today.date.slice(5).replace('-', '/')}</span>}
          <HelpLink anchor="help-daily-quiz" />
        </h3>
        {status !== 'loading' && (
          <button type="button" onClick={() => { setStatus('loading'); load(); setNonce((n) => n + 1); }}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white">
            <RefreshCw size={12} aria-hidden="true" />{t('dqRetry')}
          </button>
        )}
      </div>

      {status === 'loading' && !board && <LoadingHint label={t('dqLoading')} className="flex items-center gap-2 text-xs text-zinc-400" iconSize={14} />}
      {status === 'failed' && !board && <p className="text-xs text-zinc-400" data-testid="daily-quiz-failed">{t('dqFailed')}</p>}

      {tq && (
        <div className="space-y-3">
          {today ? (
            <TodayCard q={today}>
              {today.detail ? (
                // 換題目（key）：選到一半的清掉
                <AnswerBox key={today.exerciseId} q={{ ...today, detail: today.detail }} account={mine.expired ? null : account} mine={mine.today}
                  onAnswered={onAnswered} onStale={() => load()} />
              ) : null}
            </TodayCard>
          ) : <p className="text-sm text-zinc-300" data-testid="daily-quiz-none">{t(tq.pending ? 'dqLoading' : 'dqNone')}</p>}
          {tq.yesterday && <YesterdayCard y={tq.yesterday} mine={mine.yesterday} />}
        </div>
      )}
    </section>
  );
}
