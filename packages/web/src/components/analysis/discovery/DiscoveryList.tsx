import { useState } from 'react';
import { Search } from 'lucide-react';
import { UNIT_LABELS, type DiscoveryPage, type DiscoveryUnit } from '@avalon/shared/stats';
import { tx } from '../../../i18n/tx';
import DiscoveryCard from './DiscoveryCard';
import DiscoveryHelp from './DiscoveryHelp';
import { useDiscovery } from './useDiscovery';
import { useDiscoveryNav } from './discoveryNav';
import { EMPTY_DISCOVERY_QUERY, PAGE_LABELS, queryFindings, type DiscoveryQuery } from './discoveryText';
import { statText } from '../strength/statText';
import { Takeaway } from '../ui';
import { useMediaQuery, WIDE_BOARD_QUERY } from '../../../hooks/useMediaQuery';
import { LoadingHint, LoadError } from '../../LoadState';

/** 一次列幾張卡：桌機 30；手機 10（2026-11-25 第四批：手機上一次 30 張卡有五千多像素高，先看最前面的）。 */
const PAGE_SIZE = 30;
const PHONE_PAGE_SIZE = 10;
const selectClass = 'rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 focus:border-blue-500 focus:outline-none';

/** 自動發現的完整清單：關鍵字、分頁、單位、要不要列結構性差異、排序。 */
export default function DiscoveryList(): JSX.Element {
  const { state, retry } = useDiscovery();
  const navPage = useDiscoveryNav((s) => s.page);
  const nonce = useDiscoveryNav((s) => s.nonce);
  const [q, setQ] = useState<DiscoveryQuery>({ ...EMPTY_DISCOVERY_QUERY, page: navPage ?? 'all' });
  const wide = useMediaQuery(WIDE_BOARD_QUERY);
  const pageSize = wide ? PAGE_SIZE : PHONE_PAGE_SIZE;
  const [shown, setShown] = useState(pageSize);
  const [seenNonce, setSeenNonce] = useState(nonce);
  if (nonce !== seenNonce) {
    setSeenNonce(nonce);
    if (navPage) setQ((x) => ({ ...x, page: navPage }));
  }
  const update = (next: DiscoveryQuery): void => {
    setQ(next);
    setShown(pageSize);
  };
  if (state.status === 'loading') return <LoadingHint label={tx('掃描中（約幾秒）…')} className="flex items-center gap-2 py-8 text-sm text-zinc-400" iconSize={16} />;
  if (state.status === 'error') return <LoadError message={state.message} onRetry={retry} className="py-8" align="start" />;
  const list = queryFindings(state.result.findings, q);
  return (
    <div className="space-y-2" data-testid="discovery-list">
      <Takeaway>
        <p className="text-sm font-semibold text-white sm:text-[15px]" data-testid="discovery-lead">
          {tx`電腦把每種分法跟每個數字都比過，這 ${list.length} 項差得比較多、不太像運氣。`}
        </p>
        <p className="text-zinc-400">{tx('每張卡是一組跟「其他情況」比，長條越長數字越大；是相關，不是因果。')}</p>
      </Takeaway>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-300">
        <span className="relative">
          <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input
            value={q.text}
            onChange={(e) => update({ ...q, text: e.target.value })}
            placeholder={tx('搜尋維度或指標（例：梅林、外白）')}
            className="w-56 rounded-md border border-zinc-700 bg-zinc-900 py-1 pl-7 pr-2 text-xs text-white placeholder-zinc-500 focus:border-blue-500 focus:outline-none"
            data-testid="discovery-search"
          />
        </span>
        <select className={selectClass} value={q.page} onChange={(e) => update({ ...q, page: e.target.value as DiscoveryPage | 'all' })} aria-label={tx('分頁')} data-testid="discovery-page">
          <option value="all">{tx('全部分頁')}</option>
          {(Object.keys(PAGE_LABELS) as DiscoveryPage[]).map((p) => <option key={p} value={p}>{PAGE_LABELS[p]}</option>)}
        </select>
        <select className={selectClass} value={q.unit} onChange={(e) => update({ ...q, unit: e.target.value as DiscoveryUnit | 'all' })} aria-label={tx('單位')}>
          <option value="all">{tx('全部單位')}</option>
          {(Object.keys(UNIT_LABELS) as DiscoveryUnit[]).map((u) => <option key={u} value={u}>{tx`以${statText(UNIT_LABELS[u])}為單位`}</option>)}
        </select>
        <select className={selectClass} value={q.sort} onChange={(e) => update({ ...q, sort: e.target.value as DiscoveryQuery['sort'] })} aria-label={tx('排序')}>
          <option value="effect">{tx('差得最明顯的在前')}</option>
          <option value="diff">{tx('差距最大的在前')}</option>
          <option value="q">{tx('最不像運氣的在前')}</option>
        </select>
        <label className="inline-flex items-center gap-1 text-zinc-400" title={tx('局勢、第幾局、第幾次提議、隊長座位：規則本來就會造成的差距')}>
          <input type="checkbox" checked={q.structural} onChange={(e) => update({ ...q, structural: e.target.checked })} data-testid="discovery-structural" />{tx('包含局勢（任務順序）與第幾局的差異')}
        </label>
        <DiscoveryHelp />
      </div>
      {list.length === 0
        ? <p className="py-6 text-center text-sm text-zinc-500">{tx('沒有符合的發現')}</p>
        : <ul className="grid gap-2 md:grid-cols-2">{list.slice(0, shown).map((f) => <DiscoveryCard key={f.id} finding={f} />)}</ul>}
      {list.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + pageSize)} className="w-full rounded-lg border border-zinc-700 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800">
          {tx`顯示更多（還有 ${list.length - shown} 項）`}
        </button>
      )}
    </div>
  );
}
