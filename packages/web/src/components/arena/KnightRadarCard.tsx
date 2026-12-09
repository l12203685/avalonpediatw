import { useTranslation } from 'react-i18next';
import { ARENA_NS } from '../../i18n/arena';
import { fmtCount, fmtDiff, fmtPct, type ArenaBot } from '../../utils/arena';
import { knightRadarAxes } from '../../utils/knightRadar';

const center = [78, 79] as const;
const corners = [[78, 10], [138, 114], [18, 114]] as const;
const dotColors = ['#7dd3fc', '#fda4af', '#c4b5fd'];
const labelColors = ['text-sky-300', 'text-rose-300', 'text-violet-300'];

function point(i: number, rate: number): [number, number] {
  const [x, y] = corners[i];
  return [center[0] + (x - center[0]) * rate, center[1] + (y - center[1]) * rate];
}

export default function KnightRadarCard({ bot }: { bot: ArenaBot }): JSX.Element {
  const { t } = useTranslation(ARENA_NS);
  const axes = knightRadarAxes(bot);
  const points = axes.flatMap(({ rate }, i) => rate === null ? [] : [point(i, rate)]);
  const paired = bot.paired;
  return (
    <div className="mt-1 rounded-lg border border-zinc-800 px-3 py-2" data-testid="knight-radar">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {points.length === axes.length && (
          // The adjacent definition list supplies the same data without color or geometry.
          <svg viewBox="0 0 156 126" className="w-32 max-w-full shrink-0" aria-hidden="true" focusable="false">
            {[.25, .5, .75, 1].map((r) => (
              <polygon key={r} points={corners.map((_, i) => point(i, r).join(',')).join(' ')} fill="none" stroke="#52525b" />
            ))}
            {corners.map(([x, y]) => <line key={x} x1={center[0]} y1={center[1]} x2={x} y2={y} stroke="#52525b" />)}
            <polygon points={points.map((p) => p.join(',')).join(' ')} fill="#8b5cf666" stroke="#c4b5fd" strokeWidth="2" />
            {points.map(([cx, cy], i) => <circle key={axes[i].key} cx={cx} cy={cy} r="3" fill={dotColors[i]} />)}
          </svg>
        )}
        <dl className="min-w-0 flex-1 basis-40 space-y-1 tabular-nums">
          {axes.map(({ key, rate, n }, i) => (
            <div key={key} className="flex flex-wrap items-baseline gap-x-2" data-radar-axis={key}>
              <dt className={labelColors[i]}>{t(`radarAxis.${key}`)}</dt>
              <dd>
                {rate !== null ? fmtPct(rate) : t(n === 0 ? 'radarNoSamples' : 'radarMissing')}
                {n !== null && <span className="ml-1 text-zinc-400">{t(key === 'assassin' ? 'radarAttemptN' : 'radarSeatN', { n: fmtCount(n) })}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-zinc-400">{t('radarHint')}</p>
      {paired && (
        <details className="mt-1 border-t border-zinc-800 pt-1" data-testid="knight-radar-paired">
          <summary className="w-fit cursor-pointer rounded py-1 font-medium text-violet-300">{t('radarPairTitle')}</summary>
          <p className="font-medium tabular-nums">{t('radarPairResult', {
            diff: fmtDiff(paired.diff), low: fmtDiff(paired.low), high: fmtDiff(paired.high),
          })} <span className="text-zinc-400">{t('radarPairN', { n: fmtCount(paired.n) })}</span></p>
          <p className="text-[11px] leading-relaxed text-zinc-400">{t('radarPairHint')}</p>
          {!paired.complete && <p className="text-[11px] text-amber-200">{t('radarPairIncomplete')}</p>}
        </details>
      )}
    </div>
  );
}
