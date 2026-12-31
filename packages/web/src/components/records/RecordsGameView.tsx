import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowLeft, Eye, ExternalLink, MessageSquare, Paperclip } from 'lucide-react';
import { fetchRecordsReplies, type RecordRepliesData, type RecordReply } from '../../services/api';
import { useRecordsPrefs } from './recordsPrefs';
import { tx } from '../../i18n/tx';
import { txNode } from '../../hooks/txNode';
import { LineupSummary } from './RecordsLineup';
import { MissionTrack, RecordTextDetails, Scoresheet, Toggles } from './RecordSheet';
import {
  RESULT_TEXT,
  ROLE_TEXT,
  cutLabel,
  cutRecordGame,
  cutViewer,
  discordThreadUrl,
  isDiscordPost,
  joinItems,
  kindLabel,
  outcomeOf,
  recordsText,
  resultSentence,
  sourceLabel,
  tagText,
  winnerOf,
  type RecordDisplayPrefs,
  type RecordGame,
  type RecordCut,
  type RecordOutcome,
  type RecordPost,
} from '../../utils/records';
import { LoadingHint, RetryButton } from '../LoadState';
import { isAwaitingReview } from '../../utils/recordReview';

/**
 * 牌譜紀錄的一局（Edward 2026-10-31：「牌譜我希望呈現在一個頁面內呈現，不需要往下拉」「角色跟玩家名稱可以選擇是否展示」）。
 *
 * - 寬度 ≥1024px：整局放在一個畫面，頁面不捲動。左欄投票矩陣（全站共用的 RecordSheet：白格贊成、黑格反對、
 *   盾牌 = 上隊、黃列任務、青列湖），列高依可用高度自動壓縮（14–28px，非正方形格子）。欄位照 Edward 的試算表牌譜
 *   （10/31：「文字牌譜直接顯示在視覺牌譜旁邊」）：隊長｜1～0｜結果｜隊長｜文字紀錄——每一列右邊就是那一列的 DC 牌譜文字，
 *   隊長由輪替推算（utils/records deriveLeaders，推算不出來時第一欄顯示第幾輪第幾次）；右欄標題、到 DC 討論、結果、
 *   任務、開關、DC 格式文字（預設收合）、討論串回覆（面板內捲動）。
 * - 手機：同樣順序排成一欄，矩陣用固定 20px 的列高；DC 文字與回覆在矩陣下面（頁面會捲動）。
 * - 「顯示角色」「顯示名稱」預設都關（recordsPrefs）。角色與暱稱顯示在矩陣表頭 1～0 正上方（Edward 10/31：「就顯示在 1~0
 *   正上方」，所以不再另列座位區）；結果說明與湖列也跟著開關。關掉時哪裡都不出現，只看座位號。DC 格式文字與回覆是原文，不受影響。
 */

export const OUTCOME_STYLE: Readonly<Record<RecordOutcome, string>> = {
  三紅: 'bg-red-500/20 text-red-200 border-red-500/50',
  三藍死: 'bg-pink-700/25 text-pink-200 border-pink-500/60',
  三藍活: 'bg-blue-500/20 text-blue-200 border-blue-500/50',
};

const TAIPEI_DATE = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

export function formatTaipei(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : TAIPEI_DATE.format(d);
}

const DESKTOP_QUERY = '(min-width: 1024px)';
/** ≥1024px 時把整局的高度定成「視窗底部 − 元素頂端」，頁面就不用捲動；手機回傳 null（照內容長）。 */
function useFitToViewport(ref: RefObject<HTMLElement>): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const update = (): void => {
      const el = ref.current;
      if (!mq.matches || !el) {
        setHeight(null);
        return;
      }
      const top = el.getBoundingClientRect().top + window.scrollY;
      setHeight(Math.max(400, Math.floor(window.innerHeight - top - 10)));
    };
    update();
    window.addEventListener('resize', update);
    mq.addEventListener('change', update);
    return (): void => {
      window.removeEventListener('resize', update);
      mq.removeEventListener('change', update);
    };
  }, [ref]);
  return height;
}

function ResultBanner({ post, game, prefs }: { post: RecordPost; game: RecordGame; prefs: RecordDisplayPrefs }): JSX.Element {
  if (game.outcome === '') {
    // 模擬局沒打完：沒有勝負
    return (
      <div className="rounded-lg border border-zinc-600 bg-zinc-800/70 px-3 py-1.5 text-zinc-100" data-testid="records-result">
        <span className="text-base font-bold">{tx('模擬')}</span>
        <p className="text-xs text-zinc-300">{resultSentence(game, prefs)}</p>
      </div>
    );
  }
  const winner = winnerOf(game.outcome);
  return (
    <div className={`rounded-lg border px-3 py-1.5 ${OUTCOME_STYLE[game.outcome]}`} data-testid="records-result">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-base font-bold">{RESULT_TEXT[game.outcome]}</span>
        <span className={`text-sm font-semibold ${winner === 'red' ? 'text-red-300' : 'text-blue-300'}`}>
          {winner === 'red' ? tx('紅方勝') : tx('藍方勝')}
        </span>
        {game.category && <span className="text-xs text-zinc-300">· {tagText(game.category)}</span>}
        {post.tags.includes('已收錄') && <span className="text-xs text-zinc-400">· {tx('已收錄')}</span>}
      </div>
      <p className="text-xs text-zinc-200">{resultSentence(game, prefs)}</p>
    </div>
  );
}

/**
 * 「只到出題的那一刻」的說明（#records=<id>&upto=…&seat=…，每日小觀念與 Threads 題目的牌局連結）：停在哪裡、你是誰、你看得到什麼，
 * 與「看完整牌譜」。結果、刺殺、其他人的角色、標題、標籤與 DC 回覆都不顯示。
 */
function CutBanner({ game, cut, onShowFull }: { game: RecordGame; cut: RecordCut; onShowFull?: () => void }): JSX.Element {
  const viewer = cutViewer(game.config, cut.seat);
  const role = viewer && <span className={viewer.role.red ? 'text-red-300' : 'text-blue-200'}> {ROLE_TEXT[viewer.role.name].name}</span>;
  return (
    <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-amber-100" data-testid="records-cut">
      <p className="text-base font-bold">{tx`只到出題的那一刻：${cutLabel(game, cut)}`}</p>
      {viewer && (
        <p className="text-sm" data-testid="records-cut-viewer">
          {viewer.knows ? txNode`你是 ${viewer.seat} 家${role}；${viewer.knows}` : txNode`你是 ${viewer.seat} 家${role}；沒有夜晚資訊`}
        </p>
      )}
      <p className="mt-0.5 text-xs text-amber-200/80">{tx('之後的派票、任務、結果和其他人的角色都先藏起來，想好再看。')}</p>
      {onShowFull && (
        <button
          type="button"
          onClick={onShowFull}
          data-testid="records-show-full"
          className="mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-amber-400 px-3 py-1 text-sm font-bold text-black hover:bg-amber-300"
        >
          <Eye size={15} />{tx('看完整牌譜')}
        </button>
      )}
    </div>
  );
}

const URL_RE = /(https?:\/\/[^\s<>]+)/g;

function Linkified({ text }: { text: string }): JSX.Element {
  const parts = text.split(URL_RE);
  return (
    <>
      {parts.map((part, i) => (i % 2 === 1
        ? <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-sky-300 underline">{part}</a>
        : <span key={i}>{part}</span>))}
    </>
  );
}

function ReplyItem({ reply, byId }: { reply: RecordReply; byId: Map<string, RecordReply> }): JSX.Element {
  const parent = reply.replyTo ? byId.get(reply.replyTo) : undefined;
  return (
    <li className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2" data-testid="records-reply">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm font-bold text-zinc-100">{reply.author}</span>
        <span className="text-[11px] text-zinc-500">{formatTaipei(reply.time)}{reply.edited ? tx('（已編輯）') : ''}</span>
      </div>
      {parent && <div className="mt-0.5 truncate text-[11px] text-zinc-500">{tx`↪ 回覆 ${parent.author}：${parent.text}`}</div>}
      {reply.text && (
        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-200"><Linkified text={reply.text} /></p>
      )}
      {reply.attachments.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-2">
          {reply.attachments.map((a) => (a.image ? (
            <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer">
              <img src={a.url} alt={a.name} loading="lazy" className="max-h-48 max-w-full rounded border border-zinc-700" />
            </a>
          ) : (
            <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-sky-300 underline">
              <Paperclip size={12} />{a.name}
            </a>
          )))}
        </div>
      )}
    </li>
  );
}

type RepliesState = { status: 'loading' } | { status: 'error' } | { status: 'ok'; data: RecordRepliesData };

function Replies({ id, url, fit }: { id: string; url: string; fit: boolean }): JSX.Element {
  const [state, setState] = useState<RepliesState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetchRecordsReplies(id)
      .then((data) => { if (!cancelled) setState({ status: 'ok', data }); })
      .catch(() => { if (!cancelled) setState({ status: 'error' }); });
    return (): void => { cancelled = true; };
  }, [id, reload]);
  const byId = useMemo(
    () => new Map(state.status === 'ok' ? state.data.replies.map((r) => [r.id, r]) : []),
    [state],
  );
  return (
    <section
      className={`flex flex-col gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/60 p-2 ${fit ? 'min-h-[7rem] flex-1' : ''}`}
      data-testid="records-replies"
    >
      <h3 className="flex flex-shrink-0 items-center gap-1.5 text-sm font-bold text-zinc-200">
        <MessageSquare size={15} />
        {state.status === 'ok' ? tx`討論串回覆（${state.data.replies.length}）` : tx('討論串回覆')}
      </h3>
      {state.status === 'loading' && <LoadingHint label={tx('載入回覆中…')} className="flex items-center gap-2 text-xs text-zinc-500" iconSize={13} />}
      {state.status === 'error' && (
        <div className="space-y-1.5 text-xs text-zinc-400">
          <p>
            {txNode`討論串回覆暫時無法載入，也可以${<a href={url} target="_blank" rel="noopener noreferrer" className="mx-1 text-indigo-300 underline">{tx('到 DC 查看')}</a>}。`}
          </p>
          <RetryButton onRetry={() => { setState({ status: 'loading' }); setReload((n) => n + 1); }} />
        </div>
      )}
      {state.status === 'ok' && state.data.replies.length === 0 && (
        <p className="text-xs text-zinc-500">{tx('還沒有人回覆。')}</p>
      )}
      {state.status === 'ok' && state.data.replies.length > 0 && (
        <ol className={`space-y-1.5 ${fit ? 'min-h-0 flex-1 overflow-y-auto pr-1' : ''}`} data-testid="records-reply-list">
          {state.data.replies.map((r) => <ReplyItem key={r.id} reply={r} byId={byId} />)}
        </ol>
      )}
      <p className="flex-shrink-0 text-[10px] text-zinc-500">
        {state.status === 'ok' && state.data.stale
          ? tx('回覆即時取自 DC 討論串（不含機器人訊息）；DC 暫時讀不到，顯示的是稍早的內容。要留言請到 DC 討論。')
          : tx('回覆即時取自 DC 討論串（不含機器人訊息）。要留言請到 DC 討論。')}
      </p>
    </section>
  );
}

export default function RecordsGameView({ post, guildId, onBack, cut, onShowFull }: {
  post: RecordPost;
  guildId: string;
  onBack: () => void;
  /** 只到出題的那一刻（#records=<id>&upto=…）；沒有就是整局。 */
  cut?: RecordCut | null;
  onShowFull?: () => void;
}): JSX.Element {
  // 只在試算表的局（S…／M…）沒有 DC 貼文：不放「到 DC 討論」、不讀回覆
  const cutActive = !!(cut && post.game);
  const discord = isDiscordPost(post) && !cutActive;
  const url = discordThreadUrl(post.id, guildId);
  const fullGame = post.game;
  const game = fullGame && cut ? cutRecordGame(fullGame, cut) : fullGame;
  const outcome = cutActive ? null : outcomeOf(post);
  const [storedPrefs, setPref] = useRecordsPrefs();
  // 只到那一刻：角色與名字一律不顯示（那一家自己的資訊寫在上面的說明裡）。
  const prefs = cutActive ? { roles: false, names: false } : storedPrefs;
  const rootRef = useRef<HTMLElement>(null);
  const fitHeight = useFitToViewport(rootRef);
  const fit = fitHeight !== null;
  const text = game ? recordsText(game) : '';

  const side = game ? 'lg:col-start-2' : 'lg:col-start-1';
  return (
    <article
      ref={rootRef}
      style={fit ? { height: fitHeight } : undefined}
      data-testid="records-game"
      className={`flex flex-col gap-2 lg:grid lg:gap-x-4 lg:gap-y-2 lg:overflow-hidden lg:grid-rows-[auto_minmax(0,1fr)] ${
        game ? 'lg:grid-cols-[minmax(0,1fr)_minmax(340px,400px)]' : 'lg:mx-auto lg:w-full lg:max-w-2xl lg:grid-cols-1'
      }`}
    >
      {/* 右欄上半（手機：最上面） */}
      <div className={`flex flex-col gap-2 ${side} lg:row-start-1`}>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            data-testid="records-back"
            className="-ml-1.5 inline-flex min-h-[40px] items-center gap-1 rounded-md px-1.5 text-sm text-zinc-300 hover:bg-zinc-800 hover:text-white"
          >
            <ArrowLeft size={16} />{tx('牌譜列表')}
          </button>
          {discord && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="records-discord"
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1 text-sm font-bold text-white transition-colors hover:bg-indigo-400"
            >
              <MessageSquare size={15} />{tx('到 DC 討論')}<ExternalLink size={13} />
            </a>
          )}
        </div>
        {cutActive ? (
          <header>
            <h2 className="text-lg font-bold leading-snug text-white">{tx('牌譜（題目）')}</h2>
            <p className="text-[11px] text-zinc-400" data-testid="records-source">{tx`來源 ${sourceLabel(post)} · 標題與標籤先藏起來（可能寫了結果）`}</p>
          </header>
        ) : (
          <header>
            <h2 className="break-words text-lg font-bold leading-snug text-white">{post.title || tx('（沒有標題）')}</h2>
            <p className="text-[11px] text-zinc-400" data-testid="records-source">
              {[
                post.date ? tx`牌譜日期 ${post.date}` : tx('牌譜日期 沒寫'),
                post.created && tx`發文 ${formatTaipei(post.created)}`,
                tx`來源 ${sourceLabel(post)}`,
                kindLabel(post),
                joinItems(post.tags.map(tagText)),
              ].filter(Boolean).join(' · ')}
            </p>
          </header>
        )}
        {game && cutActive && fullGame && cut ? (
          <>
            <CutBanner game={fullGame} cut={cut} onShowFull={onShowFull} />
            <MissionTrack game={game} />
            <LineupSummary post={post} showRoles={false} />
          </>
        ) : game ? (
          <>
            <ResultBanner post={post} game={game} prefs={prefs} />
            <MissionTrack game={game} />
            <LineupSummary post={post} showRoles={prefs.roles} />
            <Toggles prefs={prefs} onChange={setPref} />
          </>
        ) : (
          <div className="rounded-lg border border-zinc-700 bg-zinc-900/70 px-3 py-3 text-sm text-zinc-200" data-testid="records-unreadable">
            {outcome && <p className="mb-1 font-bold">{RESULT_TEXT[outcome]}</p>}
            {discord ? (
              <p>
                {isAwaitingReview(post)
                  ? tx('這局是機器人自動記錄的，還沒人檢視，多半是人數不到 10 人，不會算進戰績。原文請到 DC 看。')
                  : !post.problem
                    ? tx('這篇的牌譜格式目前讀不懂，請到 DC 看原文。修好後隔天就會出現在這裡。')
                    : post.problemLine
                      ? tx`這篇的牌譜格式目前讀不懂（第 ${post.problemLine} 行：${post.problem}），請到 DC 看原文。修好後隔天就會出現在這裡。`
                      : tx`這篇的牌譜格式目前讀不懂（${post.problem}），請到 DC 看原文。修好後隔天就會出現在這裡。`}
              </p>
            ) : (
              <p>{post.problem ? tx`${post.problem}，請到試算表修正。修好後隔天就會出現在這裡。` : tx('試算表裡這局的紀錄讀不懂，請到試算表修正。修好後隔天就會出現在這裡。')}</p>
            )}
          </div>
        )}
      </div>

      {/* 左欄：投票矩陣（手機：結果下面） */}
      {game && (
        <section className="min-h-0 rounded-lg border border-zinc-800 bg-black/50 p-1 sm:p-1.5 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <Scoresheet game={game} prefs={prefs} fit={fit} lineup={post.lineup} />
        </section>
      )}

      {/* 右欄下半：DC 文字（收合）、回覆（面板內捲動） */}
      <div className={`flex min-h-0 flex-col gap-2 ${side} lg:row-start-2`}>
        {game && !cutActive && (
          <div className="flex-shrink-0"><RecordTextDetails text={text} label={tx('DC 牌譜格式（文字）')} /></div>
        )}
        {discord && <Replies key={post.id} id={post.id} url={url} fit={fit} />}
      </div>
    </article>
  );
}
