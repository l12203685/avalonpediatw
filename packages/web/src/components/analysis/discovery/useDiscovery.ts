import { useEffect, useState } from 'react';
import type { DiscoveryResult } from '@avalon/shared/stats';
import { discoveryResult } from '../../../stats/statsEngine';
import { useStatsFilter } from '../../../stats/statsFilter';
import { useCohortCuts } from '../../../stats/cohortCuts';
import { loadErrorText } from '../../../utils/loadError';

export type DiscoveryState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ok'; result: DiscoveryResult };

/** 自動發現的結果（retry 只重算這一塊，同一頁其他選好的條件不動）：跟著上方的篩選與分組切點（強者／新手、高端／歡樂），在統計 Worker 裡掃描（同一個篩選只算一次，各分頁共用）。 */
export function useDiscovery(): { state: DiscoveryState; retry: () => void } {
  const filter = useStatsFilter((s) => s.filter);
  const filterKey = useStatsFilter((s) => `${s.key}|${s.nonce}`);
  const cuts = useCohortCuts((s) => s.cuts);
  const [reload, setReload] = useState(0);
  const key = `${filterKey}|${cuts.prHi}-${cuts.prLo}-${cuts.sHi}-${cuts.sLo}|${reload}`;
  const [result, setResult] = useState<{ key: string; state: DiscoveryState } | null>(null);
  useEffect(() => {
    let cancelled = false;
    discoveryResult(filter, filterKey, cuts)
      .then((r) => { if (!cancelled) setResult({ key, state: { status: 'ok', result: r } }); })
      .catch((err: unknown) => {
        if (!cancelled) setResult({ key, state: { status: 'error', message: loadErrorText(err) } });
      });
    return (): void => { cancelled = true; };
  }, [filter, filterKey, cuts, key]);
  const retry = (): void => setReload((n) => n + 1);
  return { state: result && result.key === key ? result.state : { status: 'loading' }, retry };
}
