import { useTranslation } from 'react-i18next';
import { ARENA_NS } from '../../i18n/arena';
import snapshot from '../../data/acdSummary.json';

interface AcdSummaryProps {
  toDisplay: (text: string) => string;
  lang: 'zh' | 'en';
}
const pct = (v: number): string => v.toFixed(1) + '%';
const pp = (v: number): string => (v > 0 ? '+' : '') + v.toFixed(1);

/** 靜態唯讀的公開研究快照；不發送 API 請求。 */
export function AcdSummary({ toDisplay, lang }: AcdSummaryProps): JSX.Element {
  const { t } = useTranslation(ARENA_NS);
  const label = (s: string): string => (lang === 'en' ? s : toDisplay(s));
  const { bot, human } = snapshot.overview;
  const base = 'https://github.com/l12203685/avalonpediatw/blob/' + snapshot.snapshotMainSha + '/';

  return (
    <section aria-label={t('acdTitle')} className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4" data-testid="arena-acd-summary">
      <details>
        <summary className="min-h-[44px] cursor-pointer text-sm font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400">
          {t('acdTitle')}
          <span className="ml-2 text-[11px] font-normal text-zinc-400">{t('acdSnapshotDate', { date: snapshot.asOf })}</span>
        </summary>
        <div className="space-y-4 border-t border-zinc-800 pt-3">
          <p className="text-xs leading-relaxed text-zinc-300">
            {t('acdIntro', { games: bot.games.toLocaleString(), human: human.games.toLocaleString() })}
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="arena-acd-outcomes">
            {([
              { id: 'bot', data: bot, title: t('acdBot') },
              { id: 'human', data: human, title: t('acdHuman') },
            ] as const).map(({ id, data, title }) => (
              <div key={id} className="min-w-0 rounded-lg border border-zinc-700/80 bg-black/25 p-3">
                <h3 className="mb-2 text-xs font-semibold text-amber-100">{title} · {data.games.toLocaleString()} {t('acdGames')}</h3>
                <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 text-xs">
                  <dt className="text-zinc-300">{t('acdThreeRed')}</dt><dd className="text-right tabular-nums text-white">{pct(data.threeRedPct)}</dd>
                  <dt className="text-zinc-300">{t('acdMerlinKilled')}</dt><dd className="text-right tabular-nums text-white">{pct(data.merlinKilledPct)}</dd>
                  <dt className="text-zinc-300">{t('acdThreeBlue')}</dt><dd className="text-right tabular-nums text-white">{pct(data.threeBluePct)}</dd>
                  <dt className="border-t border-zinc-700 pt-1 font-semibold text-zinc-200">{t('acdRedWins')}</dt>
                  <dd className="border-t border-zinc-700 pt-1 text-right font-semibold tabular-nums text-amber-100">{pct(data.redWinPct)}</dd>
                </dl>
              </div>
            ))}
          </div>
          <div className="space-y-1">
            <h3 className="text-xs font-semibold text-zinc-100">{t('acdSeatTitle')}</h3>
            <p className="text-[11px] leading-relaxed text-zinc-400">{t('acdSeatHint')}</p>
            <div className="overflow-x-auto rounded-lg border border-zinc-700/80">
              <table className="w-full min-w-[330px] table-fixed text-left text-[11px] tabular-nums" data-testid="arena-acd-merlin">
                <thead className="bg-zinc-800 text-zinc-100">
                  <tr>
                    <th scope="col" className="w-1/4 px-2 py-2">{t('acdSeat')}</th>
                    <th scope="col" className="w-1/4 px-2 py-2 text-right">{t('acdBotRedWins')}</th>
                    <th scope="col" className="w-1/4 px-2 py-2 text-right">{t('acdHumanRedWins')}</th>
                    <th scope="col" className="w-1/4 px-2 py-2 text-right">{t('acdHumanN')}</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.merlinSeats.map((row) => (
                    <tr key={row.seat} className="border-t border-zinc-800 text-zinc-200">
                      <th scope="row" className="px-2 py-1.5 font-medium">{lang === 'en' ? row.seat.replace('家', '') : label(row.seat)}</th>
                      <td className="px-2 py-1.5 text-right">{pct(row.botRedWinPct)}</td>
                      <td className="px-2 py-1.5 text-right" title={row.humanLowPct + '% – ' + row.humanHighPct + '%'}>{pct(row.humanRedWinPct)}</td>
                      <td className="px-2 py-1.5 text-right text-zinc-400">{row.humanGames}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-zinc-100">{t('acdOpeningsTitle')}</h3>
            <p className="text-[11px] leading-relaxed text-zinc-400">{t('acdOpeningsHint')}</p>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="arena-acd-openings">
              {snapshot.fixedOpenings.map((line) => (
                <li key={line.id} className="min-w-0 rounded-lg border border-zinc-800 bg-black/20 p-2.5 text-[11px]">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="font-semibold text-amber-100">{line.id}</span>
                    <span className="tabular-nums text-zinc-200">{pp(line.blueWinDiffPp)} {t('acdPp')}</span>
                  </div>
                  {lang !== 'en' && <p className="mt-1 break-words text-zinc-300">{label(line.labelZh)}</p>}
                  <p className="mt-1 text-zinc-400">{t('acdInterval')}: [{pp(line.ciLowPp)}, {pp(line.ciHighPp)}] · n={line.games.toLocaleString()}</p>
                </li>
              ))}
            </ul>
          </div>
          <p className="text-[11px] leading-relaxed text-zinc-400">{t('acdCaution')}</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
            <a className="text-sky-300 underline-offset-2 hover:underline" href={base + snapshot.sources.overview + '#L7-L9'} target="_blank" rel="noopener noreferrer">{t('acdSourceOverview')}</a>
            <a className="text-sky-300 underline-offset-2 hover:underline" href={base + snapshot.sources.merlin + '#L43-L52'} target="_blank" rel="noopener noreferrer">{t('acdSourceSeats')}</a>
            <a className="text-sky-300 underline-offset-2 hover:underline" href={base + snapshot.sources.openingsReport + '#L105-L117'} target="_blank" rel="noopener noreferrer">{t('acdSourceOpenings')}</a>
          </div>
        </div>
      </details>
    </section>
  );
}
