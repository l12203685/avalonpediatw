import { tx } from '../../../i18n/tx';
import { InfoTip } from '../ui';

/** 自動發現的說明（每個區塊旁的 ⓘ）：一句話，怎麼挑的寫在說明區 help-discovery。 */
export default function DiscoveryHelp(): JSX.Element {
  return (
    <InfoTip title={tx('自動發現怎麼挑')} help="help-discovery">
      {tx('電腦把每種分法跟每個數字都比一次，只列差得明顯、不太像運氣的；是相關，不是因果。跟著上方的篩選重算。')}
    </InfoTip>
  );
}
