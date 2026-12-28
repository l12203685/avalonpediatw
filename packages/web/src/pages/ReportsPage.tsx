import { useEffect, useMemo, useState } from 'react';
import { ClipboardList, ExternalLink, Loader2, MessageCircle, RefreshCw, Send } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BOARD_NS } from '../i18n/board';
import { punct, tx } from '../i18n/tx';
import { useGameStore } from '../store/gameStore';
import { getStoredToken } from '../services/socket';
import BoardLoginPrompt, { useBoardEnabled } from '../components/BoardLoginPrompt';
import FeedbackForm from '../components/FeedbackForm';
import HelpLink from '../components/HelpLink';
import { LoadError, LoadingHint } from '../components/LoadState';
import { fetchReports, ReportsError, reportsErrorText, submitReply } from '../services/reports';
import {
  BOARD_CATEGORIES, boardNeedsLogin, loadBoardDraft, saveBoardDraft, REPORT_STATUS_HINT, REPORT_STATUS_LABEL, REPORT_STATUS_ORDER, REPORT_STATUS_STYLE, SOURCE_LABEL, countByCategory, countByStatus, filterByCategory,
  filterCount, filterReports, kindText, loadMyReports, pageLabel, reportDateText, reportLinkText, sortNewest,
  type BoardCategory, type PublicReport, type StatusFilter,
} from '../utils/reports';

/**
 * 回報與修正（站長 2026-11-19：「bug 修正可以直接呈現在百科網站上嗎? (留言功能)」）。
 *
 * 上面是問題回報表單（同右下角「問題回報」），下面是最近的回報（網站＋LINE／DC 的 /回報），新的在前：狀態、管理者寫的
 * 處理說明與連結（例如修正的 PR）。資料來自伺服器 GET /api/reports（DC #同步閒聊 裡 bot 貼的【百科回報】與每日例行作業加的
 * 狀態行；伺服器快取 5 分鐘，剛送出的會馬上重讀）。不顯示暱稱。網址 #reports。不用登入。
 *
 * 留言板（站長 2026-12-08；伺服器 API 回 board: true，MESSAGE_BOARD=off 才關）：同一頁變成留言板 — 多一個類型「提問」、
 * 分類篩選（提問／回報問題／功能建議）、每一串底下的回覆與回覆表單（也可以在 LINE／DC 打 /reply 代號 內容）。不用審核；
 * 提問與回覆顯示名字（LINE／DC 顯示名稱或網站登入的名字，伺服器對過玩家名單），回報問題／功能建議照舊不顯示。
 * 網站要登入才能留言與回覆：沒登入時表單的位置是說明＋登入按鈕，草稿存在瀏覽器，登入完回到這頁。
 * 新加的字走 i18n（namespace board）。關著時這頁跟以前一樣。
 */

type ListState =
  | { state: 'loading' }
  | { state: 'ready'; reports: PublicReport[]; stale: boolean; board: boolean }
  | { state: 'failed'; error: unknown };

const CATEGORY_KEY: Record<BoardCategory, string> = { all: 'catAll', question: 'catQuestion', problem: 'catProblem', suggestion: 'catSuggestion' };

const FILTERS: { id: StatusFilter; label: string }[] = [
  { id: 'all', get label() { return tx('全部'); } },
  { id: 'open', get label() { return tx('還沒處理完'); } },
  ...REPORT_STATUS_ORDER.map((s) => ({ id: s as StatusFilter, get label() { return REPORT_STATUS_LABEL[s]; } })),
];

export default function ReportsPage(): JSX.Element {
  const [list, setList] = useState<ListState>({ state: 'loading' });
  const [reload, setReload] = useState<{ n: number; fresh: boolean }>({ n: 0, fresh: false });
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [mine, setMine] = useState<string[]>(() => loadMyReports());
  const [justSent, setJustSent] = useState<string | null>(null);
  const [category, setCategory] = useState<BoardCategory>('all');
  const { t } = useTranslation(BOARD_NS);

  useEffect(() => {
    let cancelled = false;
    fetchReports(reload.fresh)
      .then((r) => { if (!cancelled) setList({ state: 'ready', reports: sortNewest(r.reports), stale: r.stale, board: r.board }); })
      .catch((err: unknown) => { if (!cancelled) setList({ state: 'failed', error: err }); });
    return (): void => { cancelled = true; };
  }, [reload]);

  // 清單還沒讀到：照留言板開著顯示（伺服器預設開），不會先說「不用登入」再改口
  const boardAsked = useBoardEnabled();
  const board = list.state === 'ready' ? list.board : boardAsked;
  const inCategory = useMemo(() => (list.state === 'ready' ? filterByCategory(list.reports, board ? category : 'all') : []), [list, board, category]);
  const categoryCounts = useMemo(() => (list.state === 'ready' && board ? countByCategory(list.reports) : null), [list, board]);
  const counts = useMemo(() => (list.state === 'ready' ? countByStatus(inCategory) : null), [list, inCategory]);
  const shown = useMemo(() => filterReports(inCategory, filter), [inCategory, filter]);
  const mineSet = useMemo(() => new Set(mine), [mine]);
  const justSentMissing = justSent !== null && list.state === 'ready' && !list.reports.some((r) => r.id === justSent);

  const refresh = (): void => {
    setList({ state: 'loading' });
    setReload((r) => ({ n: r.n + 1, fresh: true }));
  };

  return (
    <div className="relative z-10 mx-auto max-w-3xl space-y-4 overflow-x-hidden px-3 py-4 text-white sm:px-4">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-lg font-bold"><ClipboardList size={20} className="text-sky-300" />{board ? t('title') : tx('問題回報')}</h1>
        <p className="text-xs leading-relaxed text-zinc-300">
          {board ? t('intro') : tx('網站壞了、文章有誤、想要什麼功能，都可以留言；網站上不顯示暱稱。')}{' '}
          <HelpLink anchor="help-feedback" />
        </p>
      </header>

      <section className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4" aria-label={tx('回報表單')}>
        <h2 className="mb-2 text-sm font-bold">{board ? t('formTitle') : tx('我要回報')}</h2>
        <FeedbackForm
          board={board}
          onSent={(id) => {
            setJustSent(id);
            setMine(loadMyReports());
            refresh();
          }}
        />
      </section>

      <section className="space-y-2" aria-label={tx('回報清單')}>
        {board && categoryCounts && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('catLabel')} data-testid="board-categories">
            {BOARD_CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                aria-pressed={category === c}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  category === c ? 'border-violet-400 bg-violet-900/60 text-white' : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:text-white'
                }`}
              >
                {t(CATEGORY_KEY[c])}<span className="ml-1 opacity-70">{categoryCounts[c]}</span>
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={tx('依狀態篩選')}>
          {FILTERS.map(({ id, label }) => {
            const n = counts ? filterCount(counts, id) : null;
            if (id === '已處理' && n === 0) return null; // 舊標記沒有就不顯示這顆
            return (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                aria-pressed={filter === id}
                className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                  filter === id ? 'border-white bg-white text-black' : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:text-white'
                }`}
              >
                {label}{n !== null ? <span className="ml-1 opacity-70">{n}</span> : null}
              </button>
            );
          })}
          <button
            type="button"
            onClick={refresh}
            className="ml-auto inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
            aria-label={tx('重新讀取')}
          >
            <RefreshCw size={12} />{tx('重新讀取')}
          </button>
        </div>

        {list.state === 'loading' && (
          <LoadingHint className="flex items-center gap-2 py-8 text-sm text-zinc-300" iconSize={16} />
        )}
        {list.state === 'failed' && (
          <LoadError message={reportsErrorText(list.error)} onRetry={refresh} align="start" className="py-6" />
        )}
        {list.state === 'ready' && (
          <>
            {list.stale && <p className="text-[11px] text-amber-300/90">{tx('DC 暫時讀不到，顯示的是稍早的清單')}</p>}
            {justSentMissing && (
              <p className="text-[11px] text-zinc-400">{tx`你剛送的 #${justSent} 還沒出現，過幾分鐘再按「重新讀取」。`}</p>
            )}
            {shown.length === 0 ? (
              <p className="py-8 text-center text-sm text-zinc-400">{filter === 'all' ? tx('最近還沒有回報') : tx('這個狀態目前沒有回報')}</p>
            ) : (
              <ul data-testid="reports-list" className="space-y-2">
                {shown.map((r) => <ReportItem key={`${r.id}-${r.createdAt}`} report={r} mine={mineSet.has(r.id)} board={board} />)}
              </ul>
            )}
            <p className="pt-1 text-[11px] leading-relaxed text-zinc-500">
              {board
                ? t('listNote')
                : tx('最近約 60 天的回報；想拿掉請跟管理者說。')}
            </p>
          </>
        )}
      </section>
    </div>
  );
}

function ReportItem({ report: r, mine, board }: { report: PublicReport; mine: boolean; board: boolean }): JSX.Element {
  const where = pageLabel(r.page);
  const meta = [reportDateText(r.createdAt), kindText(r.kindLabel), r.source ? tx`來自${SOURCE_LABEL[r.source]}` : '', where ? tx`頁面：${where}` : ''].filter(Boolean);
  const updated = r.updatedAt ? reportDateText(r.updatedAt) : '';
  const { t } = useTranslation(BOARD_NS);
  return (
    <li className={`rounded-lg border bg-zinc-900/70 p-3 ${mine ? 'border-sky-700' : 'border-zinc-800'}`} data-testid="report-item">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-400">
        <span
          title={REPORT_STATUS_HINT[r.status]}
          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${REPORT_STATUS_STYLE[r.status]}`}
        >
          {REPORT_STATUS_LABEL[r.status] ?? r.status}
        </span>
        <span className="font-mono text-zinc-500">#{r.id}</span>
        {mine && <span className="rounded bg-sky-900/70 px-1.5 py-0.5 text-sky-200">{tx('你送的')}</span>}
        <span className="min-w-0 break-words">{meta.join('・')}</span>
      </div>
      <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-100">{r.text}</p>
      {board && r.name && <p className="mt-0.5 text-[11px] text-zinc-400" data-testid="board-asker">{t(r.kind === 'question' ? 'askedBy' : 'postedBy', { name: r.name })}</p>}
      {(r.note || r.link) && (
        <div className="mt-2 rounded-md border-l-2 border-emerald-600 bg-emerald-950/30 px-2.5 py-1.5 text-xs leading-relaxed text-emerald-100">
          <span className="font-semibold">{tx('管理者：')}</span>
          {r.note && <span className="whitespace-pre-wrap break-words">{r.note}</span>}
          {r.link && (
            <a href={r.link} target="_blank" rel="noopener noreferrer nofollow" className="ml-1 inline-flex items-center gap-0.5 break-all text-sky-300 underline underline-offset-2 hover:text-sky-200">
              {reportLinkText(r.link)} <ExternalLink size={10} />
            </a>
          )}
          {updated && <span className="ml-1 text-emerald-300/60">{punct('（')}{updated}{punct('）')}</span>}
        </div>
      )}
      {board && <Replies report={r} />}
    </li>
  );
}

/** 留言板：一串底下的回覆（具名）＋回覆表單（要登入；沒登入＝說明＋登入按鈕，草稿留著）。 */
function Replies({ report: r }: { report: PublicReport }): JSX.Element {
  const { t } = useTranslation(BOARD_NS);
  const addToast = useGameStore((s) => s.addToast);
  // 去登入前打到一半的回覆：回來時這一串的表單直接打開、內容還在
  const [draft] = useState(() => { const d = loadBoardDraft(); return d && d.thread === r.id ? d.message : ''; });
  const [open, setOpen] = useState(draft !== '');
  const [message, setMessage] = useState(draft);
  const [rejected, setRejected] = useState(false);
  const needLogin = boardNeedsLogin(true, useGameStore((s) => s.currentPlayer)) || rejected;
  const [sending, setSending] = useState(false);
  const replies = r.replies ?? [];

  const send = async (): Promise<void> => {
    if (!message.trim() || sending || needLogin) return;
    setSending(true);
    try {
      await submitReply(r.id, message.trim(), getStoredToken() ?? undefined);
      addToast(t('replySent'), 'success');
      setMessage('');
      saveBoardDraft(null);
      setOpen(false);
    } catch (err) {
      const status = err instanceof ReportsError ? err.status : 0;
      if (status === 401) {
        setRejected(true);
        addToast(t('loginRequiredToast'), 'error');
        return;
      }
      addToast(status === 429 ? t('replyTooFast') : status === 404 ? t('replyGone') : t('replyFailed', { code: r.id }), 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mt-2 space-y-1.5 border-t border-zinc-800 pt-2" data-testid="board-replies">
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
        <span className="inline-flex items-center gap-1"><MessageCircle size={12} />{replies.length > 0 ? t('replies', { count: replies.length }) : t('noReplies')}</span>
        {!open && (
          <button type="button" onClick={() => setOpen(true)} className="ml-auto rounded-lg border border-zinc-700 px-2 py-1 text-xs text-zinc-200 hover:bg-zinc-800">
            {t('replyButton')}
          </button>
        )}
      </div>
      {replies.length > 0 && (
        <ul className="space-y-1.5">
          {replies.map((reply, i) => (
            <li key={`${reply.createdAt}-${i}`} className="rounded-md border-l-2 border-violet-600 bg-violet-950/20 px-2.5 py-1.5" data-testid="board-reply">
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-100">{reply.text}</p>
              <p className="mt-0.5 text-[11px] text-zinc-500">
                {reply.name && <span className="font-semibold text-zinc-300" data-testid="board-reply-name">{reply.name}・</span>}
                {[reportDateText(reply.createdAt), reply.source ? t('replyFrom', { source: SOURCE_LABEL[reply.source] }) : ''].filter(Boolean).join('・')}
              </p>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div className="space-y-2" data-testid="board-reply-form">
          <textarea
            value={message}
            onChange={(e) => { setMessage(e.target.value); saveBoardDraft({ thread: r.id, message: e.target.value }); }}
            placeholder={t('replyPlaceholder')}
            aria-label={t('replyPlaceholder')}
            rows={3}
            maxLength={800}
            className="w-full resize-none rounded-lg border border-zinc-700 bg-zinc-800 p-2.5 text-sm text-white placeholder-zinc-500 focus:border-violet-500 focus:outline-none"
          />
          <p className="text-[11px] leading-relaxed text-zinc-500">{t('replyHint', { code: r.id })}</p>
          {needLogin ? <BoardLoginPrompt testId="board-reply-login" /> : (
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800">{t('replyCancel')}</button>
            <button
              type="button"
              onClick={send}
              disabled={!message.trim() || sending}
              className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-violet-700 disabled:opacity-40"
            >
              {sending ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
              {t('replySend')}
            </button>
          </div>
          )}
        </div>
      )}
    </div>
  );
}

