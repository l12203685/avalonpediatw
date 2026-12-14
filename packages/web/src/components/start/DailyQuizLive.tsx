import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Brain, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import '../../i18n/start';
import { START_NS } from '../../i18n/start';
import { fetchDailyQuiz, type DailyQuizBoard, type OpenQuiz, type QuizWhere, type RevealedQuiz, type ThreadsQuiz } from '../../services/dailyQuiz';
import { COMMUNITY_LINKS, DISCORD_URL, LINE_GROUP_URL } from './siteGo';
import HelpLink from '../HelpLink';
import { RecordSheet } from '../records/RecordSheet';
import { parseRecordText } from '../../utils/recordParse';
import { seatChar } from '../../utils/recordAdapters';

/**
 * 首頁「每日一題」（玩家建議：「正在進行的每日一題能顯示在平台上」）。資料是 GET /api/daily-quiz（services/dailyQuiz.ts）。
 * 站長 2026-12-14：每日一題改在 Threads／IG → 先顯示今天 Threads／IG 那一題（問題、你是誰、牌譜只到出題那一刻、貼文連結）
 * 和昨天的答案；聊天室的每日思考題預設關掉，伺服器打開（只有 Discord）或還有開著的題目時才顯示下面那一段。
 * 網站目前不能直接作答（答案要打在群組／頻道），所以只顯示題目和怎麼答。
 * 題目內容（題型、紀錄、要答什麼）是伺服器產生的繁體中文，英文介面也照原樣顯示。每分鐘更新一次；讀不到時只寫一行，不影響首頁其他部分。
 */
const REFRESH_MS = 60_000;

const cardCls = 'rounded-xl border border-zinc-800 bg-zinc-900/85 p-3 sm:p-4';

/** 台北時間 `MM/DD HH:mm`。 */
function fmtTaipei(at: number): string {
  const d = new Date(at + 8 * 60 * 60 * 1000);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(d.getUTCMonth() + 1)}/${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

function WhereLinks({ where }: { where: QuizWhere }): JSX.Element {
  const { t } = useTranslation(START_NS);
  const line = <a key="line" href={LINE_GROUP_URL} target="_blank" rel="noopener noreferrer" className="text-emerald-300 underline underline-offset-2">LINE</a>;
  const dc = <a key="dc" href={DISCORD_URL} target="_blank" rel="noopener noreferrer" className="text-indigo-300 underline underline-offset-2">Discord</a>;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <span className="text-zinc-400">{t(`liveWhere.${where}`)}</span>
      {where !== 'discord' && line}
      {where !== 'line' && dc}
    </span>
  );
}

function OpenCard({ q }: { q: OpenQuiz }): JSX.Element {
  const { t } = useTranslation(START_NS);
  // 精簡牌譜 → 全站共用的牌譜圖（同 Threads 題目圖、牌譜紀錄）；讀不懂（舊伺服器的長格式）就照原文。
  const text = q.events.join('\n');
  const parsed = useMemo(() => parseRecordText(text, { leaders: q.leaders }), [text, q.leaders]);
  return (
    <article className="min-w-0 space-y-2 rounded-lg border border-rose-500/40 bg-rose-950/20 p-3" data-testid="daily-quiz-open">
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h4 className="text-sm font-bold text-white">{q.title}</h4>
        <span className="text-xs text-zinc-400">{q.date}{q.time ? ` ${q.time}` : ''}</span>
      </header>
      <p className="text-sm font-semibold text-rose-100">{q.identity}</p>
      {q.redLine && <p className="text-xs text-rose-200">{q.redLine}</p>}
      {parsed?.complete ? (
        <div data-testid="daily-quiz-events">
          <RecordSheet game={parsed.game} highlightSeat={seatChar(q.seat)} text={text} />
          {parsed.notes.length > 0 && (
            <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-amber-200/90">{parsed.notes.map((n, i) => <li key={`${i}-${n}`}>{n}</li>)}</ul>
          )}
        </div>
      ) : q.events.length > 0 ? (
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-zinc-800 bg-zinc-950 p-2 font-mono text-xs leading-relaxed text-zinc-200" data-testid="daily-quiz-events">
          {q.events.join('\n')}
        </pre>
      ) : (
        <p className="text-xs text-zinc-400">{t('liveNoEvents')}</p>
      )}
      <p className="text-sm font-bold text-amber-200" data-testid="daily-quiz-prompt">{q.prompt}</p>
      <dl className="space-y-1 text-xs leading-relaxed text-zinc-300">
        <div className="sm:flex sm:gap-2">
          <dt className="shrink-0 font-semibold text-zinc-100 sm:w-20">{t('liveHow')}</dt>
          <dd className="min-w-0">
            <code className="break-all rounded bg-zinc-800 px-1 py-0.5 text-amber-100">{q.how.command}</code>
            <span className="text-zinc-400">（{t('liveExample')}：<code className="break-all">{q.how.example}</code>）</span>
            <span className="block text-zinc-400">{q.how.seatNote}</span>
          </dd>
        </div>
        <div className="sm:flex sm:gap-2">
          <dt className="shrink-0 font-semibold text-zinc-100 sm:w-20">{t('liveWhereTitle')}</dt>
          <dd className="min-w-0"><WhereLinks where={q.where} /></dd>
        </div>
        <div className="sm:flex sm:gap-2">
          <dt className="shrink-0 font-semibold text-zinc-100 sm:w-20">{t('liveDeadline')}</dt>
          <dd className="min-w-0" data-testid="daily-quiz-deadline">
            {q.closesAt === null ? t('liveNoDeadline', { reveal: q.how.reveal }) : t('liveDeadlineAt', { at: fmtTaipei(q.closesAt), reveal: q.how.reveal })}
          </dd>
        </div>
      </dl>
    </article>
  );
}

function RevealedCard({ q }: { q: RevealedQuiz }): JSX.Element {
  const { t } = useTranslation(START_NS);
  return (
    <article className="min-w-0 space-y-1.5 rounded-lg border border-zinc-700 bg-zinc-950/60 p-3 text-xs leading-relaxed text-zinc-300" data-testid="daily-quiz-revealed">
      <header className="flex flex-wrap items-baseline gap-x-2">
        <h4 className="text-sm font-bold text-white">{t('liveRevealedTitle', { title: q.title })}</h4>
        <span className="text-zinc-400">{q.exerciseId}</span>
      </header>
      <p>{q.roles}</p>
      {q.actual.map((line) => <p key={line} className="font-semibold text-zinc-100">{line}</p>)}
      {q.aiPicks.map((line) => <p key={line}>{line}</p>)}
      <p>{t('liveResult', { result: q.result })}</p>
      {q.recordUrl ? (
        <a href={q.recordUrl} target="_blank" rel="noopener noreferrer" data-testid="daily-quiz-record"
          className="inline-flex min-h-[32px] items-center gap-1 font-semibold text-sky-300 underline underline-offset-2">
          {t('liveRecord')}<ExternalLink size={12} aria-hidden="true" />
        </a>
      ) : <p className="text-zinc-500">{t('liveNoRecord')}</p>}
    </article>
  );
}

const THREADS_HREF = COMMUNITY_LINKS.find((l) => l.key === 'threads')?.href ?? '';
const linkCls = 'inline-flex min-h-[32px] items-center gap-1 font-semibold text-sky-300 underline underline-offset-2';

/** 今天 Threads／IG 那一題（沒有答案）和昨天的答案（收起來）。 */
function ThreadsCard({ tq }: { tq: ThreadsQuiz }): JSX.Element {
  const { t } = useTranslation(START_NS);
  const q = tq.today;
  const y = tq.yesterday;
  return (
    <div className="space-y-2" data-testid="daily-quiz-threads">
      {q ? (
        <article className="min-w-0 space-y-1.5 rounded-lg border border-rose-500/40 bg-rose-950/20 p-3 text-xs leading-relaxed text-zinc-300">
          {q.question && <p className="text-sm font-bold text-amber-200" data-testid="daily-quiz-threads-question">{q.question}</p>}
          <p className="font-semibold text-rose-100">{t('tqYou', { seat: q.seatLabel, role: q.roleLabel, id: q.exerciseId })}</p>
          <div className="flex flex-wrap gap-x-3">
            {q.recordUrl && <a href={q.recordUrl} target="_blank" rel="noopener noreferrer" className={linkCls}>{t('tqRecord')}<ExternalLink size={12} aria-hidden="true" /></a>}
            <a href={q.threadsUrl ?? THREADS_HREF} target="_blank" rel="noopener noreferrer" className={linkCls}>{t('tqPost')}<ExternalLink size={12} aria-hidden="true" /></a>
          </div>
          <p className="text-zinc-400"><code className="break-all">{t('tqAnswer', { id: q.exerciseId })}</code></p>
        </article>
      ) : <p className="text-sm text-zinc-300" data-testid="daily-quiz-threads-none">{t(tq.pending ? 'liveLoading' : 'tqNone')}</p>}
      {y && (
        <details className="rounded-lg border border-zinc-700 bg-zinc-950/60 p-3 text-xs leading-relaxed text-zinc-300">
          <summary className="cursor-pointer font-bold text-zinc-100">{t('tqYesterday', { date: y.date })}</summary>
          <p className="mt-1.5 font-semibold text-zinc-100">{y.question}</p>
          <p>{t('tqYou', { seat: y.seatLabel, role: y.roleLabel, id: y.exerciseId })}</p>
          {y.lines.map((line, i) => <p key={`${i}-${line}`} className="break-words">{line}</p>)}
        </details>
      )}
    </div>
  );
}

export default function DailyQuizLive(): JSX.Element | null {
  const { t } = useTranslation(START_NS);
  const [board, setBoard] = useState<DailyQuizBoard | null>(null);
  const [status, setStatus] = useState<'loading' | 'ok' | 'failed'>('loading');

  const load = useCallback((signal?: AbortSignal) => {
    fetchDailyQuiz(signal).then(
      (b) => { if (signal?.aborted) return; setBoard(b); setStatus(b ? 'ok' : 'failed'); },
      () => { if (!signal?.aborted) setStatus('failed'); },
    );
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    const id = window.setInterval(() => { if (document.visibilityState !== 'hidden') load(ctrl.signal); }, REFRESH_MS);
    return (): void => { ctrl.abort(); window.clearInterval(id); };
  }, [load]);

  // 聊天室每日題：伺服器打開了，或還有開著／剛公布的題目才顯示
  const chat = !!board && (board.enabled || board.open.length > 0 || board.revealed.length > 0);

  return (
    <section className={`${cardCls} sm:col-span-2`} data-testid="daily-quiz-live" aria-labelledby="daily-quiz-live-title">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 id="daily-quiz-live-title" className="flex items-center gap-1.5 text-sm font-bold text-white">
          <Brain size={15} className="text-rose-300" aria-hidden="true" />{t('liveTitle')}
        </h3>
        {status !== 'loading' && (
          <button type="button" onClick={() => { setStatus('loading'); load(); }}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white">
            <RefreshCw size={12} aria-hidden="true" />{t('liveRetry')}
          </button>
        )}
      </div>
      <p className="mb-2 text-xs leading-relaxed text-zinc-400">{t('liveIntro')} <HelpLink anchor="help-daily-quiz" /></p>

      {status === 'loading' && !board && <p className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} className="animate-spin" aria-hidden="true" />{t('liveLoading')}</p>}
      {status === 'failed' && !board && <p className="text-xs text-zinc-400" data-testid="daily-quiz-failed">{t('liveFailed')}</p>}

      {board && <ThreadsCard tq={board.threads} />}

      {board && chat && (
        <div className="mt-3 space-y-3" data-testid="daily-quiz-chat">
          <h4 className="text-xs font-bold text-zinc-200">{t('liveChatHead')}</h4>
          {board.restoring && <p className="text-xs text-amber-200">{t('liveRestoring')}</p>}
          {board.open.length > 0 ? (
            <div className="space-y-3">{board.open.map((q) => <OpenCard key={`${q.slot}-${q.where}-${q.startedAt}`} q={q} />)}</div>
          ) : !board.restoring && (
            <p className="text-sm text-zinc-300" data-testid="daily-quiz-none">
              {board.next ? t('liveNone', { time: board.next.time, title: board.next.title }) : t('liveNoneNext')}
            </p>
          )}
          {board.open.length > 0 && board.next && <p className="text-xs text-zinc-400">{t('liveNext', { time: board.next.time, title: board.next.title })}</p>}
          {board.times.length > 0 && <p className="text-xs text-zinc-500">{t('liveTimes', { times: board.times.join('、') })}</p>}
          {board.revealed.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-zinc-200">{t('liveRevealedHead')}</h4>
              {board.revealed.map((q) => <RevealedCard key={`${q.slot}-${q.where}-${q.revealedAt}`} q={q} />)}
            </div>
          )}
          <p className="text-xs leading-relaxed text-zinc-500" data-testid="daily-quiz-web-note">{t('liveWebNote')}</p>
        </div>
      )}
    </section>
  );
}
