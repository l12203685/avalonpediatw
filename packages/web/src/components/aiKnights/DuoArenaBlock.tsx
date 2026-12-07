import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, Loader2, RefreshCw, Users } from 'lucide-react';
import '../../i18n/arena';
import { ARENA_NS } from '../../i18n/arena';
import { fmtTaipeiTime } from '../../utils/arena';
import { duoVerdict, fetchDuoMatches, filterDuoMatches, pct, pp, type DuoMatch } from '../../utils/duoArena';

/**
 * 擂台 5 對 5（AI騎士團 → 擂台 底下自己一個區塊；站長 2026-12-03 裁定）。兩位 AI騎士 各坐 5 個座位，
 * 列出 arena-duo workflow 跑出來的每一筆：兩位、局數、各自坐正義／邪惡的勝率、勝率差和 95% 區間（分不出高下時直接寫）。
 * 資料：arena/duo-matches.json（utils/duoArena.ts）。
 */
type KnightOption = { id: string; name: string };

export default function DuoArenaBlock({ knights, toDisplay }: { knights: readonly KnightOption[]; toDisplay: (text: string) => string }): JSX.Element {
  const { t } = useTranslation(ARENA_NS);
  const [matches, setMatches] = useState<DuoMatch[] | null>(null);
  const [status, setStatus] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const selectorId = useId();

  const options = useMemo(() => {
    const byId = new Map<string, KnightOption>();
    for (const knight of knights) byId.set(knight.id, knight);
    for (const match of matches ?? []) {
      for (const knight of [match.a, match.b]) if (!byId.has(knight.id)) byId.set(knight.id, knight);
    }
    return [...byId.values()];
  }, [knights, matches]);
  const shown = filterDuoMatches(matches ?? [], first, second);
  const selecting = Boolean(first || second);
  const selectStyle = 'min-h-[40px] w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 text-sm text-white';
  const pickers = [
    { id: `${selectorId}-first`, label: t('duoFirst'), value: first, other: second, set: setFirst },
    { id: `${selectorId}-second`, label: t('duoSecond'), value: second, other: first, set: setSecond },
  ];


  const load = useCallback((signal?: AbortSignal) => {
    fetchDuoMatches(signal).then(
      (m) => { if (signal?.aborted) return; setMatches(m); setStatus(m ? 'ok' : 'failed'); },
      () => { if (!signal?.aborted) setStatus('failed'); },
    );
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return (): void => ctrl.abort();
  }, [load]);

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4" aria-label={t('duoTitle')} data-testid="arena-duo">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-1.5 text-sm font-bold"><Users size={16} aria-hidden="true" className="flex-shrink-0 text-violet-300" />{t('duoTitle')}</h2>
        {status !== 'loading' && (
          <button type="button" onClick={() => { setStatus('loading'); load(); }} className="inline-flex min-h-[36px] flex-shrink-0 items-center gap-1 rounded-md px-2 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white">
            <RefreshCw size={12} aria-hidden="true" className="flex-shrink-0" />{t('duoReload')}
          </button>
        )}
      </div>
      <p className="text-xs leading-relaxed text-zinc-400">{t('duoIntro')}</p>
      <p className="mt-1 text-xs leading-relaxed text-violet-200/90" data-testid="arena-duo-luck">{t('duoLuck')}</p>
      {options.length > 1 && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          {pickers.map(({ id, label, value, other, set }) => (
            <div key={id} className="min-w-0 flex-1 basis-32">
              <label htmlFor={id} className="mb-1 block text-xs text-zinc-300">{label}</label>
              <select id={id} value={value} onChange={(event) => set(event.currentTarget.value)} className={selectStyle}>
                <option value="">{t('duoAny')}</option>
                {options.map((knight) => (
                  <option key={knight.id} value={knight.id} disabled={knight.id === other}>{toDisplay(knight.name)}</option>
                ))}
              </select>
            </div>
          ))}
          {selecting && <button type="button" onClick={() => { setFirst(''); setSecond(''); }} className="min-h-[40px] rounded-md px-2 text-xs text-zinc-300 underline">{t('duoClear')}</button>}
        </div>
      )}
      {status === 'loading' && <p className="mt-2 flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} aria-hidden="true" className="animate-spin" />{t('loading')}</p>}
      {status === 'failed' && <p className="mt-2 text-xs text-zinc-400">{t('duoLoadFailed')}</p>}
      {status === 'ok' && shown.length === 0 && <p role="status" className="mt-2 text-xs text-zinc-400">{t(selecting ? 'duoNoPair' : 'duoEmpty')}</p>}
      {status === 'ok' && shown.length > 0 && (
        <ul className="mt-3 space-y-3" data-testid="arena-duo-list">
          {shown.map((m) => <DuoMatchCard key={m.id} match={m} toDisplay={toDisplay} />)}
        </ul>
      )}
    </section>
  );
}

function DuoMatchCard({ match: m, toDisplay }: { match: DuoMatch; toDisplay: (text: string) => string }): JSX.Element {
  const { t } = useTranslation(ARENA_NS);
  const nameA = toDisplay(m.a.name);
  const nameB = toDisplay(m.b.name);
  const verdict = duoVerdict(m.diff);
  const verdictText = verdict.kind === 'even'
    ? t('duoEven')
    : t('duoStronger', { name: verdict.kind === 'a' ? nameA : nameB });
  const verdictCls = verdict.kind === 'even' ? 'border-zinc-600 bg-zinc-800/60 text-zinc-200' : 'border-emerald-600/60 bg-emerald-950/40 text-emerald-200';
  const rows: Array<{ name: string; k: DuoMatch['knights'][number] }> = [{ name: nameA, k: m.knights[0] }, { name: nameB, k: m.knights[1] }];
  const ci = (e: DuoMatch['diff']): string => t('duoCi', { mean: pp(e.mean), low: pp(e.low), high: pp(e.high) });
  return (
    <li className="space-y-2 rounded-lg border border-zinc-800 bg-black/30 p-3 text-xs" data-testid="arena-duo-match">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="min-w-0 break-words text-sm font-bold text-white">{nameA} <span className="font-normal text-zinc-400">vs</span> {nameB}</h3>
        <span className="text-[11px] text-zinc-400 tabular-nums">
          {t('duoGames', { games: m.games.toLocaleString('en-US'), pairs: m.pairs.toLocaleString('en-US') })}
        </span>
      </div>
      <p className={`rounded-md border px-2 py-1.5 font-semibold ${verdictCls}`} data-testid="arena-duo-verdict">{verdictText}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-0 table-fixed border-collapse text-left tabular-nums">
          <thead>
            <tr className="text-[11px] text-zinc-400">
              <th className="w-[40%] py-1 pr-2 font-normal">{t('duoKnight')}</th>
              <th className="py-1 pr-2 font-normal">{t('duoGood')}</th>
              <th className="py-1 pr-2 font-normal">{t('duoEvil')}</th>
              <th className="py-1 font-normal">{t('duoAll')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ name, k }) => (
              <tr key={k.id} className="border-t border-zinc-800/80">
                <td className="break-words py-1.5 pr-2 font-semibold text-white">{name}</td>
                <td className="py-1.5 pr-2 text-sky-200">{pct(k.goodWin)}</td>
                <td className="py-1.5 pr-2 text-rose-200">{pct(k.evilWin)}</td>
                <td className="py-1.5 text-zinc-200">{pct(k.seatWin)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="space-y-0.5 text-zinc-300">
        <div className="flex flex-wrap gap-x-2"><dt className="text-zinc-400">{t('duoDiffAll', { a: nameA, b: nameB })}</dt><dd className="font-semibold text-white" data-testid="arena-duo-diff">{ci(m.diff)}</dd></div>
        <div className="flex flex-wrap gap-x-2"><dt className="text-zinc-400">{t('duoDiffGood')}</dt><dd>{ci(m.diffGood)}</dd></div>
        <div className="flex flex-wrap gap-x-2"><dt className="text-zinc-400">{t('duoDiffEvil')}</dt><dd>{ci(m.diffEvil)}</dd></div>
      </dl>
      <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-zinc-500">
        {m.generatedAt && <span className="tabular-nums">{t('updatedDaily', { time: fmtTaipeiTime(m.generatedAt) })}</span>}
        <span>{m.design === 'rws' ? t('duoDesignRws') : t('duoDesignAcd')}</span>
        {m.runUrl && (
          <a href={m.runUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-zinc-400 underline-offset-2 hover:text-white hover:underline">
            {t('duoRun')}<ExternalLink size={10} aria-hidden="true" />
          </a>
        )}
      </p>
    </li>
  );
}
