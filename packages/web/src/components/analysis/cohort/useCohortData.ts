import { useEffect, useState } from 'react';
import type { AbnormalCohortData, DecisiveCohortData, DecisiveScope, TwoRedCohortData } from '@avalon/shared/stats';
import { abnormalCohort, decisiveCohort, twoRedCohort } from '../../../stats/statsEngine';
import { useStatsFilter } from '../../../stats/statsFilter';
import { loadErrorText } from '../../../utils/loadError';

export type LoadState<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ok'; data: T };

/** 目前篩選下的一份資料（key 換了就重拿；舊的結果不會蓋掉新的）。 */
function useFilterScoped<T>(extra: string, load: (filter: ReturnType<typeof useStatsFilter.getState>['filter'], filterKey: string) => Promise<T>): LoadState<T> {
  const filter = useStatsFilter((s) => s.filter);
  const filterKey = useStatsFilter((s) => `${s.key}|${s.nonce}`);
  const key = `${filterKey}|${extra}`;
  const [result, setResult] = useState<{ key: string; state: LoadState<T> } | null>(null);
  useEffect(() => {
    let cancelled = false;
    load(filter, filterKey)
      .then((data) => { if (!cancelled) setResult({ key, state: { status: 'ok', data } }); })
      .catch((err: unknown) => {
        if (!cancelled) setResult({ key, state: { status: 'error', message: loadErrorText(err) } });
      });
    return (): void => { cancelled = true; };
  }, [filter, filterKey, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return result && result.key === key ? result.state : { status: 'loading' };
}

/** 「兩紅之後的派隊」分組的資料（統計 Worker 裡算，stats/statsEngine twoRedCohort）。attempt 加一就重讀。 */
export function useTwoRedCohort(attempt = 0): LoadState<TwoRedCohortData> {
  return useFilterScoped(`twoRedCohort|${attempt}`, (filter, filterKey) => twoRedCohort(filter, filterKey));
}

/** 「關鍵外白／內黑」分組的資料（一個範圍；stats/statsEngine decisiveCohort）。 */
export function useDecisiveCohort(scope: DecisiveScope): LoadState<DecisiveCohortData> {
  return useFilterScoped(`decisiveCohort|${scope}`, (filter, filterKey) => decisiveCohort(filter, filterKey, scope));
}

/** 「異常票（內黑／外白）」的資料（所有情境一起；stats/statsEngine abnormalCohort）。 */
export function useAbnormalCohort(): LoadState<AbnormalCohortData> {
  return useFilterScoped('abnormalCohort', (filter, filterKey) => abnormalCohort(filter, filterKey));
}
