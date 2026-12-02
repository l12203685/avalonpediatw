import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, ExternalLink, Loader2, RefreshCw, Swords, Trophy } from 'lucide-react';
import '../i18n/arena';
import { ARENA_NS } from '../i18n/arena';
import { normalizeLocale } from '../i18n';
import { loadTwToCnConverter, type TextConverter } from '../i18n/opencc';
import {
  BOTS_FOLDER_URL, BOTS_README_URL, TEMPLATE_URL, fetchLeaderboard, fmtCount, fmtDiff, fmtInterval, fmtPct, fmtRating, fmtTaipeiTime,
  knobLines, sparkPoints, type ArenaAllKnights, type ArenaBot, type ArenaLeaderboard, type ArenaPaired, type ArenaTrend,
  type ArenaSamples,
} from '../utils/arena';
import { FidelityBoard } from '../components/aiKnights/KnightFidelity';
import { stripStyleTitle } from '../services/knights';

/**
 * AI 擂台（#arena；站長 2026-11-26「提供個人AI的雛形 … 以後就可以是一堆自建AI對戰」）。不用登入。
 * 排行榜在瀏覽器裡讀 GitHub main 上的 arena/leaderboard.json（每天由 arena-tournament workflow 產生）。
 * 說明文件：community-bots/README.md、docs/BOTS.md〈AI 擂台〉。
 */
export default function ArenaPage(): JSX.Element {
  const { t, i18n } = useTranslation(ARENA_NS);
  const activeLocale = normalizeLocale(i18n.resolvedLanguage ?? i18n.language);
  const lang: 'zh' | 'en' = activeLocale === 'en' ? 'en' : 'zh';
  const [twToCn, setTwToCn] = useState<TextConverter | null>(null);
  const [board, setBoard] = useState<ArenaLeaderboard | null>(null);
  const [status, setStatus] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');
  const [tab, setTab] = useState<'main' | 'all'>('main');

  useEffect(() => {
    if (activeLocale !== 'zh-CN') return;
    let cancelled = false;
    void loadTwToCnConverter().then((converter) => {
      if (!cancelled) setTwToCn(() => converter);
    });
    return (): void => { cancelled = true; };
  }, [activeLocale]);

  const toDisplay = useCallback(
    // 舊排行榜的說明可能還帶著風格稱號（站長 2026-11-30 拿掉了）：顯示前去掉。
    (text: string): string => { const plain = stripStyleTitle(text); return activeLocale === 'zh-CN' && twToCn ? twToCn(plain) : plain; },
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

  const rawKnobs = knobLines(board?.knobCatalog, lang);
  const knobs = rawKnobs ? toDisplay(rawKnobs) : '';
  const promptText = knobs ? `${t('prompt')}\n${knobs}` : t('prompt');

  const copyPrompt = (): void => {
    const done = (ok: boolean): void => {
      setCopy(ok ? 'done' : 'failed');
      window.setTimeout(() => setCopy('idle'), 2000);
    };
    const clip = navigator.clipboard;
    if (!clip) { done(false); return; }
    clip.writeText(promptText).then(() => done(true), () => done(false));
  };

  const linkCls = 'inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 hover:text-white';
  const cardCls = 'rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4';

  return (
    <div className="relative z-10 mx-auto max-w-4xl space-y-4 overflow-x-hidden px-3 py-4 text-white sm:px-4" data-testid="arena-page">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-lg font-bold"><Swords size={20} className="flex-shrink-0 text-rose-300" />{t('title')}</h1>
        <p className="text-xs leading-relaxed text-zinc-300">{t('intro')}</p>
      </header>

      <section className={cardCls} aria-label={t('boardTitle')} data-testid="arena-board">
        <div className="mb-1 flex items-center justify-between gap-2">
          <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-bold"><Trophy size={16} className="flex-shrink-0 text-amber-300" />{t('boardTitle')}</h2>
          {status !== 'loading' && (
            <button type="button" onClick={() => { setStatus('loading'); load(); }} className="inline-flex min-h-[36px] flex-shrink-0 items-center gap-1 rounded-md px-2 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white">
              <RefreshCw size={12} className="flex-shrink-0" />{t('retry')}
            </button>
          )}
        </div>
        <p className="mb-2 text-xs leading-relaxed text-zinc-400">{t('boardHint')}</p>
        {status === 'loading' && <p className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} className="animate-spin" />{t('loading')}</p>}
        {status === 'failed' && <p className="text-xs text-zinc-400">{t('loadFailed')}</p>}
        {status === 'ok' && board && (
          <>
            {board.daily ? (
              <div className="mb-2 space-y-1" data-testid="arena-daily">
                <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums">
                  <span className="rounded-md border border-emerald-800/70 bg-emerald-950/40 px-2 py-0.5 text-emerald-200">{t('gamesToday', { today: fmtCount(board.daily.gamesToday) })}</span>
                  <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-zinc-200">{t('gamesTotal', { total: fmtCount(board.daily.gamesTotal) })}</span>
                  <span className="px-0.5 py-0.5 text-zinc-500">{t('updatedDaily', { time: fmtTaipeiTime(board.generatedAt) })}</span>
                </div>
                {board.coverage && (
                  <div className="flex flex-wrap gap-1.5 text-[11px] tabular-nums" data-testid="arena-coverage">
                    <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-zinc-200">{t('covSweep', { done: board.coverage.sweep.complete, total: board.coverage.sweep.knights })}</span>
                    <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-zinc-200">{t('covA', { games: fmtCount(board.coverage.typeA.games), pct: board.coverage.typeA.pct })}</span>
                    <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-zinc-200">{t('covB', { games: fmtCount(board.coverage.typeB.games), pct: board.coverage.typeB.pct })}</span>
                  </div>
                )}
                <p className="text-[11px] leading-relaxed text-zinc-500">
                  {board.coverage
                    ? t(board.coverage.mode === 'full' ? 'fullHintFull' : 'fullHint', { perKnight: fmtCount(board.coverage.sweep.gamesPerKnight) })
                    : t('dailyHint')}
                </p>
              </div>
            ) : (
              <p className="mb-2 text-[11px] text-zinc-500">
                {t('updated', { date: board.generatedAt.slice(0, 10), games: board.games, sizes: board.sizes.join('/') })}
              </p>
            )}
            {board.allKnights && (
              <div className="mb-2 flex gap-1.5" role="tablist" data-testid="arena-tabs">
                {(['main', 'all'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={tab === k}
                    onClick={() => setTab(k)}
                    className={`min-h-[36px] rounded-lg border px-3 py-1.5 text-xs font-semibold ${tab === k ? 'border-amber-500/70 bg-amber-950/40 text-amber-100' : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'}`}
                  >
                    {t(k === 'main' ? 'tabMain' : 'tabAll')}
                  </button>
                ))}
              </div>
            )}
            {tab === 'all' && board.allKnights ? (
              <AllKnightsView data={board.allKnights} toDisplay={toDisplay} />
            ) : (
              <>
                <BoardTable bots={board.bots} trend={board.trend} toDisplay={toDisplay} />
                <ul className="space-y-2 md:hidden">
                  {board.bots.map((b) => <BotCard key={b.id} bot={b} trend={board.trend} toDisplay={toDisplay} />)}
                </ul>
              </>
            )}
          </>
        )}
      </section>

      <FidelityBoard toDisplay={toDisplay} />

      <section className={cardCls}>
        <h2 className="mb-2 text-sm font-bold">{t('howTitle')}</h2>
        <ol className="list-decimal space-y-1 break-words pl-5 text-xs leading-relaxed text-zinc-300">
          <li>{t('how1')}</li>
          <li>{t('how2')}</li>
          <li>{t('how3')}</li>
          <li>{t('how4')}</li>
        </ol>
      </section>

      <section className={cardCls}>
        <h2 className="mb-1 text-sm font-bold">{t('rulesTitle')}</h2>
        <p className="text-xs leading-relaxed text-zinc-300">{t('rulesBody')}</p>
      </section>

      <section className={cardCls} aria-label={t('promptTitle')}>
        <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold">{t('promptTitle')}</h2>
            <p className="text-xs text-zinc-400">{t('promptHint')}</p>
          </div>
          <button
            type="button"
            onClick={copyPrompt}
            data-testid="arena-copy"
            className="inline-flex min-h-[36px] flex-shrink-0 items-center gap-1.5 rounded-lg border border-zinc-600 bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-700"
          >
            {copy === 'done' ? <Check size={14} className="flex-shrink-0 text-emerald-300" /> : <Copy size={14} className="flex-shrink-0" />}
            {copy === 'done' ? t('copied') : copy === 'failed' ? t('copyFailed') : t('copy')}
          </button>
        </div>
        <pre tabIndex={0} className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-zinc-800 bg-black/60 p-3 text-xs leading-relaxed text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
          <code>{promptText}</code>
        </pre>
      </section>

      <section className={cardCls}>
        <h2 className="mb-2 text-sm font-bold">{t('linksTitle')}</h2>
        <div className="flex flex-wrap gap-2">
          <a href={BOTS_README_URL} target="_blank" rel="noopener noreferrer" className={linkCls}><ExternalLink size={13} className="flex-shrink-0" />{t('linkReadme')}</a>
          <a href={TEMPLATE_URL} target="_blank" rel="noopener noreferrer" className={linkCls}><ExternalLink size={13} className="flex-shrink-0" />{t('linkTemplate')}</a>
          <a href={BOTS_FOLDER_URL} target="_blank" rel="noopener noreferrer" className={linkCls}><ExternalLink size={13} className="flex-shrink-0" />{t('linkFolder')}</a>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-zinc-500">{t('phase2')}</p>
      </section>
    </div>
  );
}

function BotName({ bot, toDisplay }: { bot: ArenaBot; toDisplay: (text: string) => string }): JSX.Element {
  const { t } = useTranslation(ARENA_NS);
  const tag = bot.source === 'reference'
    ? t('reference')
    : bot.source === 'example'
      ? t('example')
      : bot.title
        ? toDisplay(bot.title)
        : null;
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1 break-words">
      <span className="break-words font-semibold text-white">{toDisplay(bot.name)}</span>
      {tag && <span className="rounded border border-zinc-700 px-1 text-[10px] text-zinc-400">{tag}</span>}
      {bot.author && (
        <a href={`https://github.com/${encodeURIComponent(bot.author)}`} target="_blank" rel="noopener noreferrer" className="break-all text-[11px] text-sky-300 hover:underline">
          {t('by')} {bot.author}
        </a>
      )}
    </span>
  );
}

/** 官方 AI騎士 的學習樣本數（站長 2026-11-27）：一行摘要，點開看依座位／角色／任務結果／遊戲結果的表。 */
function SamplesLine({ samples }: { samples?: ArenaSamples | null }): JSX.Element | null {
  const { t } = useTranslation(ARENA_NS);
  // 舊的排行榜、格式壞掉的不顯示（不要整頁壞掉）。
  if (!samples || !(samples.games > 0) || !Array.isArray(samples.bySeat) || !samples.byRole || !samples.byMissions || !samples.byResult) return null;
  const row = (title: string, labels: string[], values: number[]): JSX.Element => (
    <div className="flex flex-wrap gap-x-2">
      <span className="text-zinc-500">{title}</span>
      {labels.map((l, i) => <span key={l} className="tabular-nums">{l} {values[i] ?? 0}</span>)}
    </div>
  );
  const seatLabels = samples.bySeat.map((_, i) => `${(i + 1) % 10}家`);
  const r = samples.byRole;
  const d = samples.decisions;
  return (
    <details className="mt-0.5 max-w-md text-[10px] text-zinc-400" data-testid="arena-samples">
      <summary className="cursor-pointer select-none text-emerald-200/90 hover:underline">{t('samplesLine', { games: samples.games, seats: samples.seats })}</summary>
      <div className="mt-1 space-y-0.5 whitespace-normal rounded border border-zinc-800 bg-black/30 p-1.5">
        {row(t('samplesSeat'), seatLabels, samples.bySeat)}
        {row(t('samplesRole'), t('samplesRoles').split(','), [r.merlin, r.percival, r.loyal, r.morgana, r.assassin, r.mordred, r.oberon])}
        {row(t('samplesMissions'), t('samplesMissionLabels').split(','), [samples.byMissions.blue3, samples.byMissions.red3])}
        {row(t('samplesResult'), t('samplesResultLabels').split(','), [samples.byResult.red3, samples.byResult.merlinKilled, samples.byResult.blueWin])}
        {d && row(t('samplesDecisions'), t('samplesDecisionLabels').split(','), [d.propose, d.vote, d.quest, d.lake, d.assassinate])}
        <p className="text-zinc-500">{t('samplesNote')}</p>
      </div>
    </details>
  );
}

/** 一隻機器人最近幾天的總分走勢（小折線，至少兩天有分數才畫）。 */
function Spark({ trend, id }: { trend?: ArenaTrend; id: string }): JSX.Element | null {
  const { t } = useTranslation(ARENA_NS);
  const values = trend?.ratings[id];
  if (!trend || !values) return null;
  const w = 64; const h = 18;
  const points = sparkPoints(values, w, h);
  if (!points) return null;
  const known = values.filter((v): v is number => v !== null);
  const first = known[0]; const last = known[known.length - 1];
  const color = last > first + 5 ? 'text-emerald-300' : last < first - 5 ? 'text-rose-300' : 'text-zinc-400';
  const label = t('trendAria', { days: trend.dates.length, values: known.map((v) => Math.round(v)).join(' → ') });
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className={`inline-block align-middle ${color}`} role="img" aria-label={label} data-testid="arena-spark">
      <title>{label}</title>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function BoardTable({
  bots,
  trend,
  toDisplay,
}: {
  bots: ArenaBot[];
  trend?: ArenaTrend;
  toDisplay: (text: string) => string;
}): JSX.Element {
  const { t } = useTranslation(ARENA_NS);
  const showTrend = !!trend && trend.dates.length >= 2;
  const showDiff = bots.some((b) => b.paired);
  const sep = t('listSep');
  const th = 'px-2 py-1.5 text-left font-semibold text-zinc-400 whitespace-nowrap';
  const td = 'px-2 py-1.5 align-top whitespace-nowrap tabular-nums';
  return (
    <div tabIndex={0} className="hidden overflow-x-auto rounded md:block focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
      <table className="w-full border-collapse text-xs" data-testid="arena-table">
        <thead>
          <tr className="border-b border-zinc-800">
            <th className={th}>{t('colRank')}</th>
            <th className={th}>{t('colBot')}</th>
            <th className={th} title={t('ci')}>{t('colRating')}</th>
            {showDiff && <th className={th} title={t('diffTitle')}>{t('colDiff')}</th>}
            <th className={th}>{t('colRed')}</th>
            <th className={th}>{t('colBlue')}</th>
            <th className={th}>{t('colRedWin')}</th>
            <th className={th}>{t('colBlueWin')}</th>
            <th className={th}>{t('colSeats')}</th>
            {showTrend && <th className={th}>{t('colTrend')}</th>}
          </tr>
        </thead>
        <tbody>
          {bots.map((b) => (
            <tr key={b.id} className="border-b border-zinc-800/60">
              <td className={td}>{b.rank}</td>
              <td className="px-2 py-1.5 align-top">
                <BotName bot={b} toDisplay={toDisplay} />
                <p className="mt-0.5 max-w-md break-words text-[11px] leading-relaxed text-zinc-400">
                  {b.source === 'reference' ? t('referenceStyle') : toDisplay(b.style)}
                </p>
                <p className="mt-0.5 max-w-md break-words text-[10px] text-zinc-500">{b.knobs.length ? b.knobs.join(sep) : t('noKnobs')}</p>
                <SamplesLine samples={b.samples} />
                {b.today && <p className="mt-0.5 text-[10px] text-zinc-500 tabular-nums">{t('todayLine', { a: fmtCount(b.today.typeA), b: fmtCount(b.today.typeB) })}</p>}
                {b.chatMood && <p className="mt-0.5 max-w-md break-words text-[10px] text-amber-200/90">{toDisplay(b.chatMood)}</p>}
              </td>
              <td className={td}>
                <span className="font-semibold text-white">{fmtRating(b.rating.overall)}</span>
                {b.source !== 'reference' && <span className="block text-[10px] text-zinc-500">{fmtInterval(b.rating.overall)}</span>}
              </td>
              {showDiff && <td className={td}><DiffCell paired={b.paired} /></td>}
              <td className={`${td} text-rose-200`}>{fmtRating(b.rating.red)}</td>
              <td className={`${td} text-sky-200`}>{fmtRating(b.rating.blue)}</td>
              <td className={td}>{fmtPct(b.red.winRate)}</td>
              <td className={td}>{fmtPct(b.blue.winRate)}</td>
              <td className={td}>{b.seats}</td>
              {showTrend && <td className={td}>{b.source !== 'reference' && <Spark trend={trend} id={b.id} />}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BotCard({
  bot: b,
  trend,
  toDisplay,
}: {
  bot: ArenaBot;
  trend?: ArenaTrend;
  toDisplay: (text: string) => string;
}): JSX.Element {
  const { t } = useTranslation(ARENA_NS);
  const sep = t('listSep');
  return (
    <li className="rounded-lg border border-zinc-800 bg-black/30 p-2.5 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="mr-1.5 text-zinc-500">#{b.rank}</span>
          <BotName bot={b} toDisplay={toDisplay} />
        </div>
        <div className="flex-shrink-0 text-right">
          <span className="flex items-center justify-end gap-1.5">
            {b.source !== 'reference' && <Spark trend={trend} id={b.id} />}
            <span className="text-base font-bold tabular-nums">{fmtRating(b.rating.overall)}</span>
          </span>
          {b.source !== 'reference' && <span className="block text-[10px] text-zinc-500 tabular-nums">{fmtInterval(b.rating.overall)}</span>}
        </div>
      </div>
      <p className="mt-1 break-words leading-relaxed text-zinc-400">
        {b.source === 'reference' ? t('referenceStyle') : toDisplay(b.style)}
      </p>
      <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 tabular-nums text-zinc-300">
        <span>{t('colRed')} <span className="text-rose-200">{fmtRating(b.rating.red)}</span></span>
        <span>{t('colBlue')} <span className="text-sky-200">{fmtRating(b.rating.blue)}</span></span>
        <span>{t('colRedWin')} {fmtPct(b.red.winRate)}</span>
        <span>{t('colBlueWin')} {fmtPct(b.blue.winRate)}</span>
        <span>{t('colSeats')} {b.seats}</span>
        {b.paired && <span>{t('colDiff')} <DiffCell paired={b.paired} inline /></span>}
      </div>
      {b.today && <p className="mt-1 text-[10px] text-zinc-500 tabular-nums">{t('todayLine', { a: fmtCount(b.today.typeA), b: fmtCount(b.today.typeB) })}</p>}
      <p className="mt-1 break-words text-[10px] text-zinc-500">
        {t('knobsLine', { list: b.knobs.length ? b.knobs.join(sep) : t('noKnobs') })}
      </p>
      <SamplesLine samples={b.samples} />
      {b.chatMood && <p className="mt-1 break-words text-[10px] text-amber-200/90">{toDisplay(b.chatMood)}</p>}
    </li>
  );
}

/** 勝率差（百分點）＋ 95% 區間；騎士重跑到一半時標出來。 */
function DiffCell({ paired, inline = false }: { paired?: ArenaPaired; inline?: boolean }): JSX.Element | null {
  const { t } = useTranslation(ARENA_NS);
  if (!paired) return <span className="text-zinc-600">—</span>;
  const color = paired.low > 0 ? 'text-emerald-300' : paired.high < 0 ? 'text-rose-300' : 'text-zinc-200';
  const range = `${fmtDiff(paired.low)} ~ ${fmtDiff(paired.high)}`;
  return (
    <span className={inline ? '' : 'inline-block'}>
      <span className={`font-semibold ${color}`}>{fmtDiff(paired.diff)}</span>
      {inline ? <span className="text-[10px] text-zinc-500"> [{range}]</span> : <span className="block text-[10px] text-zinc-500">{range}</span>}
      {!paired.complete && <span className={`${inline ? 'ml-1' : 'block'} text-[10px] text-amber-300/80`}>{t('partial')}</span>}
    </span>
  );
}

/** 全騎士桌：10 位都是風格騎士；勝率差 = 那一邊勝率 − 同角色同座位的平均。 */
function AllKnightsView({ data, toDisplay }: { data: ArenaAllKnights; toDisplay: (text: string) => string }): JSX.Element {
  const { t } = useTranslation(ARENA_NS);
  const th = 'px-2 py-1.5 text-left font-semibold text-zinc-400 whitespace-nowrap';
  const td = 'px-2 py-1.5 align-top whitespace-nowrap tabular-nums';
  const diff = (r: ArenaAllKnights['rows'][number]): JSX.Element => (
    <DiffCell paired={{ n: r.n, diff: r.diff, low: r.low, high: r.high, complete: true }} inline />
  );
  return (
    <div data-testid="arena-all-knights">
      <p className="mb-2 text-[11px] leading-relaxed text-zinc-500">{t('allHint', { games: fmtCount(data.games) })}</p>
      {data.rows.length === 0 ? (
        <p className="text-xs text-zinc-400">{t('allEmpty')}</p>
      ) : (
        <>
          <div tabIndex={0} className="hidden overflow-x-auto rounded md:block focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-800">
                  <th className={th}>{t('colRank')}</th>
                  <th className={th}>{t('colBot')}</th>
                  <th className={th} title={t('ci')}>{t('colDiff')}</th>
                  <th className={th}>{t('colWin')}</th>
                  <th className={th}>{t('colExpected')}</th>
                  <th className={th}>{t('colTimes')}</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id} className="border-b border-zinc-800/60">
                    <td className={td}>{r.rank}</td>
                    <td className="px-2 py-1.5 align-top font-semibold text-white">{toDisplay(r.name)}</td>
                    <td className={td}>{diff(r)}</td>
                    <td className={td}>{r.winRate.toFixed(1)}%</td>
                    <td className={td}>{r.expected.toFixed(1)}%</td>
                    <td className={td}>{fmtCount(r.n)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-1.5 md:hidden">
            {data.rows.map((r) => (
              <li key={r.id} className="rounded-lg border border-zinc-800 bg-black/30 p-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-words"><span className="mr-1.5 text-zinc-500">#{r.rank}</span><span className="font-semibold text-white">{toDisplay(r.name)}</span></span>
                  <span className="flex-shrink-0 tabular-nums">{diff(r)}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 tabular-nums text-zinc-400">
                  <span>{t('colWin')} {r.winRate.toFixed(1)}%</span>
                  <span>{t('colExpected')} {r.expected.toFixed(1)}%</span>
                  <span>{t('colTimes')} {fmtCount(r.n)}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
