/**
 * 練習局局後回顧：一步決策的理由（站長 2026-12-09）。新紀錄先顯示白話三段（它知道什麼／它怎麼看／所以），
 * 原始的理由、規則原文、私有資訊、分數收在「細節」；舊紀錄照舊。顯示邏輯在 utils/practiceReasonView.ts。
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp } from 'lucide-react';
import '../../i18n/practice';
import { PRACTICE_NS } from '../../i18n/practice';
import { seatText } from '../../utils/seatDisplay';
import { practiceReasonView, type ReasonDetail, type ReasonFields } from '../../utils/practiceReasonView';
import { punct } from '../../i18n/tx';
import { useZhText } from '../../hooks/useZhText';

function DetailLine({ d }: { d: ReasonDetail }): JSX.Element {
  const { t } = useTranslation(PRACTICE_NS);
  const zh = useZhText();
  const label = d.key === 'suspects' ? zh(d.label ?? '') : t(d.key === 'reason' ? 'reasonRaw' : d.key);
  return (
    <p>
      {label && <span className="text-zinc-400">{label}{punct('：')}</span>}
      {zh(d.text)}
    </p>
  );
}

export default function PracticeEntryReason({ entry }: { entry: ReasonFields }): JSX.Element {
  const { t } = useTranslation(PRACTICE_NS);
  const zh = useZhText();
  const [open, setOpen] = useState(false);
  const view = practiceReasonView(entry, seatText);

  if (!view.plain) {
    return (
      <>
        {view.main && <p className="text-[12px] leading-relaxed text-zinc-100">{zh(view.main)}</p>}
        {view.details.length > 0 && (
          <div className="space-y-0.5 text-[11px] leading-relaxed text-zinc-300/90">
            {view.details.map((d) => <DetailLine key={d.key} d={d} />)}
          </div>
        )}
      </>
    );
  }

  const rows: Array<[string, string]> = [
    [t('plainKnow'), view.plain.know],
    [t('plainRead'), view.plain.read],
    [t('plainChoice'), view.plain.choice],
  ];
  return (
    <div data-testid="practice-plain-reason" className="space-y-1">
      <dl className="space-y-1 text-[12px] leading-relaxed">
        {rows.map(([label, text]) => (
          <div key={label}>
            <dt className="inline font-semibold text-amber-200/90">{label}{punct('：')}</dt>
            <dd className="inline text-zinc-100">{zh(text)}</dd>
          </div>
        ))}
      </dl>
      {view.details.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="inline-flex items-center gap-0.5 text-[11px] text-zinc-400 hover:text-zinc-200"
          >
            {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            {open ? t('reasonDetailsHide') : t('reasonDetailsShow')}
          </button>
          {open && (
            <div className="mt-0.5 space-y-0.5 border-l border-zinc-700 pl-2 text-[11px] leading-relaxed text-zinc-300/90">
              {view.details.map((d) => <DetailLine key={d.key} d={d} />)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
