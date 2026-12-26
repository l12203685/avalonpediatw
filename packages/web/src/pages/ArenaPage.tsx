import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, ChevronDown, ChevronRight, Loader2, Radar as RadarIcon, RefreshCw, Swords, Trophy } from 'lucide-react';
import '../i18n/arena';
import { ARENA_NS } from '../i18n/arena';
import { normalizeLocale } from '../i18n';
import { loadTwToCnConverter, type TextConverter } from '../i18n/opencc';
import {
  canPracticeWith, fetchLeaderboard, fmtRating, fmtTaipeiTime, knightStrength,
  type ArenaBot, type ArenaLeaderboard, type KnightStrength,
} from '../utils/arena';
import { knightBlurb } from '../services/knights';
import { openAiKnightsTab } from '../components/aiKnights/AiKnightsHub';
import JoinKnightBlock from '../components/aiKnights/JoinKnightBlock';
import KnightAvatar from '../components/aiKnights/KnightAvatar';
import DuoArenaBlock from '../components/aiKnights/DuoArenaBlock';
import HelpLink from '../components/HelpLink';
import { AcdSummary } from '../components/arena/AcdSummary';
import { pooledControl, type PooledControl } from '../utils/knightRadar';
import ErrorBoundary from '../components/ErrorBoundary';
import { LoadError } from '../components/LoadState';

// 雷達圖用 recharts，點開才載入
const KnightRadar = lazy(() => import('../components/arena/KnightRadar'));

/**
 * 擂台（AI騎士團的分頁，#arena）。不用登入。排行榜在瀏覽器裡讀 GitHub main 上的 arena/leaderboard.json
 * （每天由 arena-tournament workflow 產生）。
 *
 * 站長 2026-12-02 收攏：「現在的AI騎士頁有點太過複雜的 收攏精簡一點 不用給太多細項參數 反正想訓練/建立/創造自己AI騎士的
 * 就直接透過自己的 github & AI 來進行就好」。所以這頁只留一般玩家要的：
 *   1. 有哪些騎士：名字、一句打法、強弱（精簡排行榜，先列前幾名）。
 *   2. 哪些能在練習台對打（「可練習」）＋ 去練習。
 *   3. 想做自己的 AI騎士：一段話貼給你的 AI（JoinKnightBlock）。
 *   4. 擂台 5 對 5（站長 2026-12-03 裁定）：兩位騎士各坐 5 個座位的對戰結果（DuoArenaBlock；arena/duo-matches.json）。
 * 點開一位騎士可以看雷達（跟真人玩家統計同一組八個軸、同一個元件；算法見 utils/knightRadar.ts）。
 * 開關表、紅藍分、區間、樣本數、全騎士桌、「像不像」表都不放在頁面上（資料和 leaderboard.json 照舊）；
 * 細節見 community-bots/README.md、docs/BOTS.md（頁面最下面一個「進階（開發者）」連結）。
 */

/** 先列幾位，其他按「顯示全部」。 */
const TOP_N = 10;

const STRENGTH_CLS: Record<KnightStrength, string> = {
  baseline: 'text-zinc-400',
  unrated: 'text-zinc-500',
  stronger: 'text-emerald-300',
  weaker: 'text-rose-300',
  even: 'text-zinc-300',
};

export default function ArenaPage(): JSX.Element {
  const { t, i18n } = useTranslation(ARENA_NS);
  const activeLocale = normalizeLocale(i18n.resolvedLanguage ?? i18n.language);
  const [twToCn, setTwToCn] = useState<TextConverter | null>(null);
  const [board, setBoard] = useState<ArenaLeaderboard | null>(null);
  const [status, setStatus] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (activeLocale !== 'zh-CN') return;
    let cancelled = false;
    void loadTwToCnConverter().then((converter) => {
      if (!cancelled) setTwToCn(() => converter);
    });
    return (): void => { cancelled = true; };
  }, [activeLocale]);

  const toDisplay = useCallback(
    (text: string): string => (activeLocale === 'zh-CN' && twToCn ? twToCn(text) : text),
    [activeLocale, twToCn],
  );

  const load = useCallback((signal?: AbortSignal) => {
    fetchLeaderboard(signal).then(
      (b) => { if (signal?.aborted) return; setBoard(b); setStatus(b ? 'ok' : 'failed'); },
      () => { if (!signal?.aborted) setStatus('failed'); },
    );
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return (): void => ctrl.abort();
  }, [load]);

  const bots = useMemo(() => board?.bots ?? [], [board]);
  const shown = showAll ? bots : bots.slice(0, TOP_N);
  // 百科自己沒有成對抽樣，雷達上它的角色、座位勝率用各騎士那一批全百科對照合併
  const pooled = useMemo(() => pooledControl(bots), [bots]);
  const [openId, setOpenId] = useState<string | null>(null);
  const cardCls = 'rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4';

  return (
    <div className="relative z-10 mx-auto max-w-4xl space-y-4 overflow-x-hidden px-3 py-4 text-white sm:px-4" data-testid="arena-page">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-lg font-bold"><Swords size={20} aria-hidden="true" className="flex-shrink-0 text-rose-300" />{t('title')}</h1>
        <p className="text-xs leading-relaxed text-zinc-300">{t('intro')} <HelpLink anchor="help-knight-learn" /></p>
      </header>

      <section className={cardCls} aria-label={t('boardTitle')} data-testid="arena-board">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-bold"><Trophy size={16} aria-hidden="true" className="flex-shrink-0 text-amber-300" />{t('boardTitle')}</h2>
          {status !== 'loading' && (
            <button type="button" onClick={() => { setStatus('loading'); load(); }} className="inline-flex min-h-[36px] flex-shrink-0 items-center gap-1 rounded-md px-2 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white">
              <RefreshCw size={12} aria-hidden="true" className="flex-shrink-0" />{t('retry')}
            </button>
          )}
        </div>
        <p className="text-xs leading-relaxed text-zinc-400">{t('boardHint')}</p>
        {status === 'loading' && <p className="mt-2 flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} aria-hidden="true" className="animate-spin" />{t('loading')}</p>}
        {status === 'failed' && <p className="mt-2 text-xs text-zinc-400">{t('loadFailed')}</p>}
        {status === 'ok' && board && (
          <>
            {board.generatedAt && <p className="mt-1 text-[11px] text-zinc-500 tabular-nums">{t('updatedDaily', { time: fmtTaipeiTime(board.generatedAt) })}</p>}
            <ol className="mt-2 divide-y divide-zinc-800/80" data-testid="arena-list">
              {shown.map((b) => (
                <KnightRow
                  key={b.id}
                  bot={b}
                  toDisplay={toDisplay}
                  pooled={pooled}
                  open={openId === b.id}
                  onToggle={() => setOpenId((cur) => (cur === b.id ? null : b.id))}
                />
              ))}
            </ol>
            {bots.length > TOP_N && (
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                aria-expanded={showAll}
                data-testid="arena-show-all"
                className="mt-2 min-h-[36px] w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:bg-zinc-800 hover:text-white"
              >
                {showAll ? t('showLess') : t('showAll', { n: bots.length })}
              </button>
            )}
          </>
        )}
      </section>

      <AcdSummary toDisplay={toDisplay} lang={activeLocale === 'en' ? 'en' : 'zh'} />

      <DuoArenaBlock knights={bots} toDisplay={toDisplay} />

      <section className={`${cardCls} flex flex-wrap items-center justify-between gap-2`} data-testid="arena-practice">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="flex items-center gap-1.5 text-sm font-bold"><Bot size={16} aria-hidden="true" className="flex-shrink-0 text-sky-300" />{t('practiceTitle')}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">{t('practiceBody')}</p>
        </div>
        <button
          type="button"
          onClick={() => openAiKnightsTab('practice')}
          data-testid="arena-practice-go"
          className="inline-flex min-h-[36px] flex-shrink-0 items-center gap-1 rounded-lg border border-sky-500/60 bg-sky-950/40 px-3 py-1.5 text-xs font-bold text-sky-100 hover:bg-sky-900/50"
        >
          {t('practiceGo')}<ChevronRight size={14} aria-hidden="true" className="flex-shrink-0" />
        </button>
      </section>

      <JoinKnightBlock advanced />
    </div>
  );
}

/** 一位騎士一列：名次、名字（示範／可練習）、一句打法、分數＋強弱；整列可以點開看雷達。 */
function KnightRow({ bot: b, toDisplay, pooled, open, onToggle }: {
  bot: ArenaBot;
  toDisplay: (text: string) => string;
  pooled: PooledControl | null;
  open: boolean;
  onToggle: () => void;
}): JSX.Element {
  const { t } = useTranslation(ARENA_NS);
  const strength = knightStrength(b);
  const style = b.source === 'reference'
    ? t('referenceStyle')
    : toDisplay(knightBlurb(b.style.replace(/^示範對手[。：:]\s*/, '')));
  const panelId = `knight-radar-${b.id}`;
  return (
    <li className="py-2 text-xs" data-testid="arena-row">
      <div className="flex items-start gap-2">
        <span className="w-6 flex-shrink-0 pt-px text-right tabular-nums text-zinc-500">{strength === 'unrated' ? '—' : b.rank}</span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <KnightAvatar name={b.name} size={20} />
            <span className="break-all font-semibold text-white">{toDisplay(b.name)}</span>
            {b.source === 'example' && <span className="rounded border border-zinc-700 px-1 text-[10px] text-zinc-400">{t('example')}</span>}
            {canPracticeWith(b) && <span className="rounded border border-sky-700/70 bg-sky-950/40 px-1 text-[10px] text-sky-200" data-testid="arena-practiceable">{t('practiceable')}</span>}
            {b.author && (
              <a href={`https://github.com/${encodeURIComponent(b.author)}`} target="_blank" rel="noopener noreferrer" className="break-all text-[10px] text-sky-300 hover:underline">
                {t('by')} {b.author}
              </a>
            )}
          </div>
          <p className="mt-0.5 line-clamp-2 break-words leading-relaxed text-zinc-400 sm:line-clamp-1" title={style}>{style}</p>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-controls={panelId}
            data-testid="arena-radar-toggle"
            className="mt-1 inline-flex min-h-[32px] items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-zinc-800 hover:text-white"
          >
            <RadarIcon size={12} aria-hidden="true" className="flex-shrink-0 text-sky-300" />
            {open ? t('radarClose') : t('radarOpen')}
            <ChevronDown size={12} aria-hidden="true" className={`flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
        <div className="flex-shrink-0 text-right">
          <span className="block text-sm font-bold tabular-nums">{strength === 'unrated' ? '—' : fmtRating(b.rating.overall)}</span>
          <span className={`block text-[10px] ${STRENGTH_CLS[strength]}`}>{t(strength)}</span>
        </div>
      </div>
      {open && (
        <div id={panelId} className="mt-2 rounded-lg border border-zinc-800 bg-zinc-950/60 p-2" data-testid="arena-radar-panel">
          <ErrorBoundary fallback={<LoadError message={t('common:load.chunkFailed')} onRetry={() => window.location.reload()} className="text-xs" align="start" />}>
            <Suspense fallback={<p className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} aria-hidden="true" className="animate-spin" />{t('radarLoading')}</p>}>
              <KnightRadar bot={b} pooled={pooled} toDisplay={toDisplay} />
            </Suspense>
          </ErrorBoundary>
        </div>
      )}
    </li>
  );
}
