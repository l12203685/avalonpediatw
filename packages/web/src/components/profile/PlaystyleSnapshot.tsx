/** 對戰風格：牌譜每日重算投票；刺座與同隊重提比仍沿用既有資料。 */
import { useEffect, useState } from 'react';
import { VOTING_MIN_VOTES } from '@avalon/shared/stats';
import {
  fetchPlayerPlaystyle,
  type PlaystylePlayerResponse,
} from '../../services/api';
import { seatListLabel, seatRangeLabel } from '../../utils/seatDisplay';
import HelpLink from '../HelpLink';
import { LoadError, LoadingHint } from '../LoadState';
import { loadErrorText } from '../../utils/loadError';
import { tx } from '../../i18n/tx';

interface PlaystyleSnapshotProps {
  playerName: string;
}

export default function PlaystyleSnapshot({ playerName }: PlaystyleSnapshotProps): JSX.Element {
  const [resp, setResp]       = useState<PlaystylePlayerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState<string | null>(null);
  const [reload, setReload]   = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchPlayerPlaystyle(playerName)
      .then(d => { if (!cancelled) setResp(d); })
      .catch(e => { if (!cancelled) setError(loadErrorText(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [playerName, reload]);

  if (loading) {
    return (
      <LoadingHint label={tx('載入對戰風格...')} className="flex items-center justify-center py-8 text-gray-400 gap-3" />
    );
  }

  if (error) {
    return (
      <LoadError message={error} onRetry={() => setReload(n => n + 1)} className="py-8" />
    );
  }

  if (!resp) return <p className="text-sm text-gray-400">{tx('下次每日更新後提供')}</p>;

  const d = resp.data;
  const labels = resp.labels;
  const voting = resp.voting;
  const rows: Array<{ label: string; value: string; pctile: number | null; sub?: string }> = [];

  if (voting) {
    for (const [key, label] of [['loyal', tx('忠臣')], ['red', tx('紅方')]] as const) {
      const cell = voting.r3Reject[key];
      rows.push({
        label: tx`${label}第 3 局後反對率`,
        value: cell.rate === null ? tx('樣本不足') : `${cell.rate.toFixed(1)}%`,
        pctile: cell.pr,
        sub: tx`反對 ${cell.hits}／${cell.votes} 票；跟 ${cell.cohortPlayers} 位玩家比`,
      });
    }
    for (const [window, title] of [['r3Plus', tx('第 3 局後')], ['all', tx('全部')]] as const) {
      for (const [metric, label] of [['evilTeamReject', tx('有紅方的隊反對率')], ['goodTeamApprove', tx('全藍的隊贊成率')]] as const) {
        const cell = voting.teamComposition[window][metric];
        rows.push({
          label: `${title} · ${label}`,
          value: cell.rate === null ? tx('樣本不足') : `${cell.rate.toFixed(1)}%`,
          pctile: null,
          sub: metric === 'evilTeamReject' ? tx`反對 ${cell.hits}／${cell.votes} 票` : tx`贊成 ${cell.hits}／${cell.votes} 票`,
        });
      }
    }
  }
  if (d.assassinTopSeats && d.assassinTopSeats.length > 0) {
    const range = seatRangeLabel(d.assassinTopSeats);
    rows.push({
      label: labels.assassinTargetLabel,
      value: seatListLabel(d.assassinTopSeats),
      pctile: null,
      sub: tx`刺 ${d.assassinAttempts} 次，偏好區間 ${range}`,
    });
  }
  if (d.captainStickiness !== null) {
    rows.push({
      label: tx('同隊重提比'),
      value: `${d.captainStickiness.toFixed(1)}%`,
      pctile: d.captainStickinessPercentile,
      sub: tx('把同一局前一次的隊原封不動再派一次的比例'),
    });
  }

  return (
    <div className="bg-zinc-900/50 border border-gray-700 rounded-xl p-4 space-y-3">
      <h3 className="text-sm font-bold text-gray-300">{tx('對戰風格')}</h3>

      {!voting && <p className="text-sm text-gray-400">{tx('第 3 局後反對率：下次每日更新後提供')}</p>}
      <p className="text-xs text-gray-400 leading-relaxed">
        {tx`每項至少 ${voting?.minVotes ?? VOTING_MIN_VOTES} 票才顯示。隊伍好壞用賽後的真實身分算，看的是習慣，不是實力。`} <HelpLink anchor="help-playstyle" />
      </p>
      <div className="space-y-2">
        {rows.map(r => (
          <div
            key={r.label}
            className="flex items-baseline justify-between gap-2 px-3 py-2 rounded-lg bg-zinc-800/40 border border-gray-700/60"
          >
            <div className="flex min-w-0 flex-col">
              <span className="text-xs font-semibold text-gray-300">{r.label}</span>
              {r.sub && <span className="text-[10px] text-gray-500">{r.sub}</span>}
            </div>
            <div className="flex shrink-0 flex-col items-end">
              <span className="text-sm font-bold text-gray-100 font-mono">{r.value}</span>
              {r.pctile !== null && (
                <span className="text-[10px] text-slate-300">
                  PR {r.pctile.toFixed(1)}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="text-[10px] text-gray-500">
        {tx`刺客的座位要刺過 ${resp.thresholds.assassinMinAttempts} 次以上才列；派隊習慣跟 ${resp.cohort.captainStickiness.n} 位玩家比。這兩項不會每天更新。`}
      </div>
    </div>
  );
}
