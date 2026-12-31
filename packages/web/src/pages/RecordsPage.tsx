import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../i18n/start';
import { START_NS } from '../i18n/start';
import { ChevronRight, ExternalLink, ScrollText, Search, X } from 'lucide-react';
import { tx } from '../i18n/tx';
import { fetchRecordsList, isAnalysisNotGenerated, isAnalysisRouteMissing } from '../services/api';
import RecordsGameView, { OUTCOME_STYLE } from '../components/records/RecordsGameView';
import { closeRecords, openRecords, replaceRecordsId, showFullRecord, useOpenRecords, useRecordsCut } from '../components/records/recordsLink';
import { useRecordsPrefs } from '../components/records/recordsPrefs';
import LineupFilterEditor from '../components/lineup/LineupFilterEditor';
import { branchLabel } from '../components/analysis/stateTree/recordBranch';
import { LineupBadge, MistakeChips } from '../components/records/RecordsLineup';
import ProblemGamesPanel from '../components/records/ProblemGamesPanel';
import RecordsTabs from '../components/records/RecordsTabs';
import { RECORDS_PROBLEMS_EVENT, RECORDS_PROBLEMS_KEY } from '../components/start/siteGo';
import {
  EMPTY_RECORDS_FILTER,
  RECORDS_FILTER_KEY,
  RECORD_MISTAKE_TAGS,
  RESULT_TAGS,
  RESULT_TEXT,
  findRecordPost,
  isDiscordPost,
  joinItems,
  matchesRecords,
  matchingSeats,
  outcomeOf,
  parseRecordsFilter,
  recordsFilterActive,
  seatLabel,
  sourceLabel,
  tagText,
  type RecordDisplayPrefs,
  type RecordFilter,
  type RecordKindFilter,
  type RecordList,
  type RecordPost,
  type RecordResultFilter,
} from '../utils/records';
import { LoadError, LoadingHint } from '../components/LoadState';
import { loadErrorText } from '../utils/loadError';
import { isAwaitingReview } from '../utils/recordReview';

/**
 * 牌譜紀錄頁籤（Edward 2026-10-30：「百科網站可以直接多一個頁籤是『牌譜紀錄與覆盤』，功能跟現在 DC 相同嗎
 * （或是直接同步現在 DC 的牌譜紀錄與覆盤頻道）」）。
 *
 * 第一階段：唯讀同步 DC 論壇 #牌譜紀錄與覆盤。清單（新到舊、依結果／日期／暱稱篩選）每天凌晨跟戰績快取一起更新；
 * 點一篇看整局（components/records/RecordsGameView），討論串回覆由伺服器即時讀 DC。發文、留言仍在 DC。
 * 2026-11-16 起所有來源合成一個資料庫（Edward：「把所有來源的牌譜都整併到自己的資料庫，包括 Discord + Googlesheet
 * （實戰 & 模擬）」）：試算表的「牌譜」與「模擬瓦」分頁也列進來、同一局只列一次；預設看實戰，模擬一鍵切換。
 */

const PAGE_SIZE = 30;
const RESULT_CHIPS: { id: RecordResultFilter; readonly label: string }[] = [
  { id: 'all', get label() { return tx('全部'); } },
  { id: /* 不翻：篩選值 */ '三紅', get label() { return RESULT_TEXT.三紅; } },
  { id: /* 不翻：篩選值 */ '三藍死', get label() { return RESULT_TEXT.三藍死; } },
  { id: /* 不翻：篩選值 */ '三藍活', get label() { return RESULT_TEXT.三藍活; } },
  { id: 'unreadable', get label() { return tx('格式待修正'); } },
];

type ListState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ok'; data: RecordList };

let listPromise: Promise<RecordList> | null = null;

/** 同一次瀏覽只抓一次（切頁籤回來不用重抓）；失敗了下次再抓。 */
function loadList(force = false): Promise<RecordList> {
  if (!listPromise || force) {
    listPromise = fetchRecordsList().catch((err: unknown) => {
      listPromise = null;
      throw err;
    });
  }
  return listPromise;
}

function errorMessage(err: unknown): string {
  if (isAnalysisNotGenerated(err)) return tx('牌譜紀錄清單還沒產生（每天凌晨從 DC 同步一次），請晚點再來看。');
  if (isAnalysisRouteMissing(err)) return tx('伺服器還沒更新到有牌譜紀錄的版本，請稍後重新整理。');
  return loadErrorText(err);
}

/** 記住的篩選（localStorage；無痕或封鎖儲存時只是不記住）。 */
function storedFilter(): RecordFilter {
  try {
    return parseRecordsFilter(window.localStorage.getItem(RECORDS_FILTER_KEY));
  } catch {
    return EMPTY_RECORDS_FILTER;
  }
}

function saveFilter(filter: RecordFilter): void {
  try {
    window.localStorage.setItem(RECORDS_FILTER_KEY, JSON.stringify(filter));
  } catch { /* 無痕／封鎖儲存：只是不記住 */ }
}

const PROBLEMS_KEY = RECORDS_PROBLEMS_KEY;

function storedProblems(): boolean {
  try { return window.localStorage.getItem(PROBLEMS_KEY) === '1'; } catch { return false; }
}

function saveProblems(on: boolean): void {
  try { window.localStorage.setItem(PROBLEMS_KEY, on ? '1' : '0'); } catch { /* 私密視窗：只記在這次 */ }
}

function shortDate(date: string): string {
  const [y, m, d] = date.split('-');
  return y && m && d ? `${y}/${m}/${d}` : date || tx('沒寫日期');
}

/** 實戰／模擬分頁（Edward 2026-11-16：所有來源的牌譜合成一個資料庫，實戰與模擬都列）。 */
const KIND_CHIPS: { id: RecordKindFilter; readonly label: string }[] = [
  { id: 'real', get label() { return tx('實戰'); } },
  { id: 'sim', get label() { return tx('模擬'); } },
  { id: 'all', get label() { return tx('全部'); } },
];

function PostRow({ post, query, prefs, onOpen }: {
  post: RecordPost; query: string; prefs: RecordDisplayPrefs; onOpen: () => void;
}): JSX.Element {
  const outcome = outcomeOf(post);
  const seats = matchingSeats(post, query);
  const extraTags = post.tags.filter((t) => !Object.values(RESULT_TAGS).includes(t));
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        data-testid="records-row"
        className="flex w-full items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/80 px-3 py-2 text-left transition-colors hover:border-amber-400/70 hover:bg-zinc-800/80"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-[11px] font-mono text-zinc-400">{shortDate(post.date)}</span>
            <span className="min-w-0 break-words text-sm font-bold text-white">{post.title || tx('（沒有標題）')}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {outcome && (
              <span className={`rounded border px-1.5 py-px text-[11px] font-semibold ${OUTCOME_STYLE[outcome]}`}>
                {RESULT_TEXT[outcome]}
              </span>
            )}
            {!post.game && (
              <span className="rounded border border-zinc-600 bg-zinc-800 px-1.5 py-px text-[11px] text-zinc-300">
                {isAwaitingReview(post) ? tx('待檢視') : tx('格式待修正')}
              </span>
            )}
            {post.sim && (
              <span className="rounded border border-violet-500/60 bg-violet-500/15 px-1.5 py-px text-[11px] text-violet-200">{tx('模擬')}</span>
            )}
            {(post.src || !isDiscordPost(post)) && (
              <span className="rounded border border-emerald-600/60 px-1.5 py-px text-[11px] text-emerald-200" data-testid="records-source-chip">
                {sourceLabel(post)}
              </span>
            )}
            {post.game && <LineupBadge post={post} />}
            <MistakeChips post={post} />
            {extraTags.map((t) => (
              <span key={t} className="rounded border border-zinc-700 px-1.5 py-px text-[11px] text-zinc-400">{tagText(t)}</span>
            ))}
          </div>
          {seats.length > 0 && post.game && (
            <div className="mt-1 truncate text-[11px] text-amber-200">
              {joinItems(seats.map((s) => (post.game ? seatLabel(post.game, s, prefs) : '')))}
            </div>
          )}
        </div>
        <ChevronRight size={16} className="flex-shrink-0 text-zinc-500" />
      </button>
    </li>
  );
}

export default function RecordsPage(): JSX.Element {
  const { t: ts } = useTranslation(START_NS);
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [filter, setFilter] = useState<RecordFilter>(storedFilter);
  const [shown, setShown] = useState(PAGE_SIZE);
  // 「有問題的局」（站長 2026-12-02：有問題的局跟牌譜紀錄合在一起、修正按鈕一起放過去、用篩選把牌譜篩出來）
  const [problems, setProblems] = useState<boolean>(storedProblems);
  const openId = useOpenRecords();
  const cut = useRecordsCut();
  const [prefs] = useRecordsPrefs();

  const fetchList = (force: boolean): void => {
    loadList(force)
      .then((data) => setState({ status: 'ok', data }))
      .catch((err: unknown) => setState({ status: 'error', error: err }));
  };
  const retry = (): void => {
    setState({ status: 'loading' });
    fetchList(true);
  };
  /** 換篩選時從頭顯示。 */
  const updateFilter = (change: (f: RecordFilter) => RecordFilter): void => {
    setFilter(change);
    setShown(PAGE_SIZE);
  };

  useEffect(() => {
    fetchList(false);
  }, []);

  useEffect(() => { window.scrollTo({ top: 0 }); }, [openId]);
  useEffect(() => { saveFilter(filter); }, [filter]);
  useEffect(() => { saveProblems(problems); }, [problems]);
  // 分頁「全部牌譜／有問題的局」、導覽列「牌譜紀錄」在這頁開著時也要切換篩選（components/start/siteGo.ts）
  useEffect(() => {
    const onToggle = (e: Event): void => { setProblems(Boolean((e as CustomEvent<boolean>).detail)); };
    window.addEventListener(RECORDS_PROBLEMS_EVENT, onToggle);
    return (): void => window.removeEventListener(RECORDS_PROBLEMS_EVENT, onToggle);
  }, []);

  const posts = useMemo(() => (state.status === 'ok' ? state.data.posts : []), [state]);
  const filtered = useMemo(() => posts.filter((p) => matchesRecords(p, filter)), [posts, filter]);
  const filterActive = recordsFilterActive(filter);
  const postIds = useMemo(() => new Set(posts.flatMap((p) => [p.id, ...(p.aka ?? [])])), [posts]);
  const forumUrl = state.status === 'ok'
    ? `https://discord.com/channels/${state.data.guildId}/${state.data.forumId}`
    : 'https://discord.com/invite/mBqFqM2TXs';

  // #records=<id>：id 是同一局的另一個局號（試算表 S…、D… 等，aka）也打開那一篇，網址換成那一篇的局號
  const openPost = useMemo(() => (openId ? findRecordPost(posts, openId) : undefined), [posts, openId]);
  useEffect(() => {
    if (openPost && openPost.id !== openId) replaceRecordsId(openPost.id, cut);
  }, [openPost, openId, cut]);

  if (openId && state.status === 'ok') {
    const post = openPost;
    return (
      <div className="mx-auto max-w-7xl px-3 pb-10 pt-2 sm:px-4 lg:pb-0">
        {post ? (
          <RecordsGameView post={post} guildId={state.data.guildId} onBack={closeRecords} cut={cut} onShowFull={() => showFullRecord(post.id)} />
        ) : (
          <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/80 p-4 text-sm text-zinc-300">
            <p>{tx('找不到這篇牌譜（可能已刪除，或是今天剛發、剛加進試算表還沒同步）。')}</p>
            <button type="button" onClick={closeRecords} className="text-amber-300 underline">{tx('回到牌譜列表')}</button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl overflow-x-hidden px-3 pb-10 pt-3 sm:px-4" data-testid="records-page">
      <RecordsTabs active={problems ? 'problems' : 'all'} />
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-1.5">
          <ScrollText size={20} className="text-amber-300" />
          <h2 className="text-lg font-bold text-white">{tx('牌譜紀錄')}</h2>
          {state.status === 'ok' && <span className="text-xs text-zinc-400">{tx`· ${state.data.counts.posts} 局`}</span>}
        </div>
        <a
          href={forumUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-indigo-300 hover:text-indigo-200"
        >
          {tx('DC #牌譜紀錄與覆盤')}<ExternalLink size={12} />
        </a>
      </div>
      <p className="mb-3 text-xs leading-relaxed text-zinc-400">
        {tx('所有來源的牌譜合在一起：Discord 論壇 #牌譜紀錄與覆盤＋Google 試算表的「牌譜」與「模擬瓦」分頁，同一局只列一次（每天凌晨更新）。 點一局看座位、角色、每次提議的投票與湖；發牌譜、留言請到 DC。')}
      </p>

      {!problems && (
      <div className="mb-3 space-y-2 rounded-lg border border-zinc-800 bg-zinc-950/80 p-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label={tx('實戰或模擬')} data-testid="records-kind">
          {KIND_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={filter.kind === chip.id}
              onClick={() => updateFilter((f) => ({ ...f, kind: chip.id }))}
              className={`rounded-md border px-2.5 py-1 text-xs font-bold transition-colors ${
                filter.kind === chip.id
                  ? 'border-violet-400 bg-violet-600 text-white'
                  : 'border-zinc-700 text-zinc-300 hover:border-zinc-500 hover:text-white'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search size={16} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            inputMode="search"
            enterKeyHint="search"
            value={filter.query}
            onChange={(e) => updateFilter((f) => ({ ...f, query: e.target.value }))}
            placeholder={ts('recordsTabs.search')}
            aria-label={ts('recordsTabs.search')}
            data-testid="records-search"
            className="w-full rounded-md border border-zinc-700 bg-zinc-900 py-1.5 pl-8 pr-8 text-sm text-white placeholder-zinc-500 focus:border-amber-400 focus:outline-none"
          />
          {filter.query && (
            <button
              type="button"
              aria-label={tx('清除搜尋')}
              onClick={() => updateFilter((f) => ({ ...f, query: '' }))}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
            >
              <X size={15} />
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label={tx('結果')}>
          {RESULT_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={filter.result === chip.id}
              onClick={() => updateFilter((f) => ({ ...f, result: chip.id }))}
              className={`rounded-md border px-2 py-1 text-xs font-semibold transition-colors ${
                filter.result === chip.id
                  ? 'border-amber-400 bg-amber-400 text-black'
                  : 'border-zinc-700 text-zinc-300 hover:border-zinc-500 hover:text-white'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
          <span>{tx('日期')}</span>
          <input
            type="date"
            value={filter.from}
            max={filter.to || undefined}
            onChange={(e) => updateFilter((f) => ({ ...f, from: e.target.value }))}
            aria-label={tx('從')}
            className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-1 text-xs text-white [color-scheme:dark] sm:w-[8.5rem] sm:flex-none"
          />
          <span>{tx('到')}</span>
          <input
            type="date"
            value={filter.to}
            min={filter.from || undefined}
            onChange={(e) => updateFilter((f) => ({ ...f, to: e.target.value }))}
            aria-label={tx('到')}
            className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-1 text-xs text-white [color-scheme:dark] sm:w-[8.5rem] sm:flex-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-zinc-400" data-testid="records-lineup-row">
          <span className="mr-0.5" title={tx('開打前每個座位在「生涯已 ≥30 場」的玩家池裡的 PR；S = 10 人平均')}>{tx('陣容強度')}</span>
          <LineupFilterEditor
            value={filter.lineup}
            onChange={(lineup) => updateFilter((f) => ({ ...f, lineup }))}
            testIdPrefix="records-lineup"
          />
        </div>
        {filter.branch && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
            <span>{tx('局勢樹分支')}</span>
            <span className="inline-flex items-center gap-1 rounded-md border border-blue-500/60 bg-blue-500/10 px-1.5 py-0.5 text-[11px] text-blue-100">
              {branchLabel(filter.branch)}
              <button type="button" aria-label={tx('移除局勢樹分支')} onClick={() => updateFilter(({ branch: _drop, ...f }) => f)} className="text-blue-200 hover:text-white">
                <X size={12} />
              </button>
            </span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1 text-xs text-zinc-400" role="group" aria-label={tx('失誤標籤')} data-testid="records-mistake-row">
          <span className="mr-0.5">{tx('失誤')}</span>
          {RECORD_MISTAKE_TAGS.map(({ tag, serious, label, help }) => {
            const on = filter.mistakes.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={on}
                title={help}
                onClick={() => updateFilter((f) => ({ ...f, mistakes: on ? f.mistakes.filter((t) => t !== tag) : [...f.mistakes, tag] }))}
                className={`rounded-md border px-1.5 py-0.5 text-[11px] transition-colors ${
                  on
                    ? serious ? 'border-red-400 bg-red-500 font-semibold text-white' : 'border-amber-400 bg-amber-400 font-semibold text-black'
                    : serious ? 'border-red-500/50 text-red-200 hover:border-red-400' : 'border-zinc-700 text-zinc-300 hover:border-zinc-500'
                }`}
              >
                {label}
              </button>
            );
          })}
          {filterActive && (
            <button
              type="button"
              onClick={() => updateFilter((f) => ({ ...EMPTY_RECORDS_FILTER, kind: f.kind }))}
              className="ml-auto rounded-md px-1.5 py-1 text-xs text-amber-300 hover:bg-zinc-800"
            >
              {tx('清除篩選')}
            </button>
          )}
        </div>
      </div>
      )}

      {problems && <ProblemGamesPanel postIds={postIds} />}

      {!problems && state.status === 'loading' && <LoadingHint label={tx('載入牌譜紀錄中…')} className="flex items-center justify-center gap-2 py-8 text-sm text-zinc-400" iconSize={16} />}
      {!problems && state.status === 'error' && (
        <LoadError message={errorMessage(state.error)} onRetry={retry} className="py-8" />
      )}
      {!problems && state.status === 'ok' && (
        <>
          <p className="mb-1.5 text-xs text-zinc-500">
            {filterActive
              ? tx`符合 ${filtered.length} 局（共 ${posts.length} 局）`
              : tx`${KIND_CHIPS.find((c) => c.id === filter.kind)?.label ?? ''} ${filtered.length} 局（全部 ${posts.length} 局），新的在上面`}
          </p>
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-sm text-zinc-400">{tx('沒有符合的牌譜')}</p>
          ) : (
            <ol className="space-y-1.5" data-testid="records-list">
              {filtered.slice(0, shown).map((post) => (
                <PostRow key={post.id} post={post} query={filter.query} prefs={prefs} onOpen={() => openRecords(post.id)} />
              ))}
            </ol>
          )}
          {filtered.length > shown && (
            <button
              type="button"
              onClick={() => setShown((n) => n + PAGE_SIZE)}
              className="mt-2 w-full rounded-lg border border-zinc-700 py-2 text-sm text-zinc-300 hover:bg-zinc-800 hover:text-white"
            >
              {tx`顯示更多（還有 ${filtered.length - shown} 局）`}
            </button>
          )}
        </>
      )}
    </div>
  );
}
