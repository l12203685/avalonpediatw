import { useTranslation } from 'react-i18next';
import { AlertTriangle, ScrollText, UserCheck } from 'lucide-react';
import '../../i18n/start';
import { START_NS } from '../../i18n/start';
import { goSitePage } from '../start/siteGo';
import { RECORDS_TABS, type RecordsTab } from '../../utils/siteNav';

/**
 * 牌譜紀錄的分頁：全部牌譜｜有問題的局｜ID 認領（站長 2026-12-02：「[有問題的局] & [ID認領] 併到 [牌譜紀錄] 裡面」）。
 * 有問題的局是牌譜紀錄頁的篩選（RECORDS_PROBLEMS_KEY）；ID 認領還是自己一頁（gameState 'idClaim'，#id-claim、#claim 照樣打開）。
 */
const ICON: Record<RecordsTab, typeof ScrollText> = { all: ScrollText, problems: AlertTriangle, claim: UserCheck };

export default function RecordsTabs({ active }: { active: RecordsTab }): JSX.Element {
  const { t } = useTranslation(START_NS);
  return (
    <div role="tablist" aria-label={t('recordsTabs.label')} data-testid="records-tabs"
      className="mb-3 grid grid-cols-3 gap-1 rounded-lg bg-zinc-900 p-1">
      {RECORDS_TABS.map((tab) => {
        const on = tab === active;
        const Icon = ICON[tab];
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={on}
            data-testid={`records-tab-${tab}`}
            onClick={() => {
              if (on) return;
              if (tab === 'claim') goSitePage('idClaim');
              else goSitePage('records', { problems: tab === 'problems' });
            }}
            className={`flex min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-md px-1 py-1.5 text-[13px] font-bold transition-colors ${
              on ? 'bg-white text-black' : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            <Icon size={14} aria-hidden="true" className="hidden flex-shrink-0 min-[400px]:block" />
            {t(`recordsTabs.${tab}`)}
          </button>
        );
      })}
    </div>
  );
}
