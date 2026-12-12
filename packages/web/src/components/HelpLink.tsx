import { HelpCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { openHelp } from '../utils/statsHelp';

/**
 * 小「?」連結：畫面上的說明縮成一句後，細節在說明頁 (HelpPage) 的條目裡；點一下跳過去並展開該條目。
 * anchor = HelpPage 裡條目的 id (例 'help-practice-rules')。
 */
export default function HelpLink({ anchor, text, className = '' }: { anchor: string; text?: string; className?: string }): JSX.Element {
  const { t } = useTranslation('common');
  const label = text ?? t('helpLink', { defaultValue: '說明' });
  return (
    <button
      type="button"
      onClick={() => openHelp(anchor)}
      data-testid={`help-link-${anchor}`}
      title={label}
      aria-label={label}
      className={`inline-flex shrink-0 items-center gap-0.5 align-middle text-[11px] font-normal text-zinc-400 underline-offset-2 hover:text-amber-300 hover:underline ${className}`}
    >
      <HelpCircle size={13} aria-hidden />
      {text !== '' && <span>{label}</span>}
    </button>
  );
}
