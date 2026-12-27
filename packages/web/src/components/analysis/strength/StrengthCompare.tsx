import { useState } from 'react';
import { METRIC_SECTIONS, STRENGTH_DIMENSIONS, type StrengthMetricValue, type StrengthReport } from '@avalon/shared/stats';
import { txNode } from '../../../hooks/txNode';
import { tx, txLocale } from '../../../i18n/tx';
import { StatTable, Takeaway, type StatColumn } from '../ui';
import { GROUPING_OPTIONS, LOW_SAMPLE, formatDelta, formatMetric, type GroupingKind } from './compareFormat';
import { statText } from './statText';

export { buildGrouping, type GroupingKind } from './compareFormat';

/**
 * 不同組成、不同強度的遊戲過程比較（Edward 2026-10-31：「針對不同組成、不同強度去分析遊戲過程跟內容（包含策略、
 * 任務組合、黑白球、湖中女神等等的）」「紅方／忠臣各自的最高／最低、派西／梅林的 ELO & PR 也可以是分析維度」）。
 * 選分組方式 → 每組一欄、最後一欄是全部（只算分得進組的局），每格是比率或平均，旁邊的小字是跟全部的差。
 */

const numberClass = 'w-12 rounded border border-zinc-700 bg-zinc-900 px-1 py-0.5 text-center text-xs text-white focus:border-blue-500 focus:outline-none';

interface Row {
  id: string;
  label: string;
  help: string;
  kind: 'rate' | 'avg';
  values: StrengthMetricValue[];
  all: StrengthMetricValue;
}

/**
 * (2026-11-25 站長「一目瞭然」，第四批) 三種結局的指標名稱在畫面上改用白話（定義在 @avalon/shared STRENGTH_METRICS，
 * 那邊的 label 是三紅率／三藍被刀率／三藍躲刺率；只換顯示的字，數字不動，滑過仍看原本的定義）。
 */
const PLAIN_LABEL: Readonly<Record<string, string>> = {
  get threeRed() { return tx('三個任務失敗'); },
  get blueDead() { return tx('梅林被刺中'); },
  get blueAlive() { return tx('藍方贏'); },
};

export default function StrengthCompare({ report, kind, setKind, pr, setPr, count, setCount, weak, setWeak, dim, setDim }: {
  report: StrengthReport;
  kind: GroupingKind; setKind: (k: GroupingKind) => void;
  pr: number; setPr: (v: number) => void;
  count: number; setCount: (v: number) => void;
  weak: number; setWeak: (v: number) => void;
  dim: string; setDim: (d: string) => void;
}): JSX.Element {
  const [section, setSection] = useState<string>(/* 不翻：指標分類的值 */ '結果');
  const cmp = report.comparison;
  const rows: Row[] = cmp.metrics.filter((m) => m.section === section);
  const clamp = (v: number, lo: number, hi: number): number => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : lo);
  const cell = (i: number | 'all') => (value: unknown, r: Row): JSX.Element => {
    const v = i === 'all' ? r.all : r.values[i];
    const delta = i === 'all' ? null : formatDelta(v.value, r.all.value, r.kind);
    return (
      <span className="whitespace-nowrap">
        {formatMetric(v.value, r.kind)}
        {delta && (
          <span className={`ml-1 text-[10px] ${delta.tone === 'up' ? 'text-emerald-300' : delta.tone === 'down' ? 'text-rose-300' : 'text-zinc-500'}`}>
            {delta.text}
          </span>
        )}
      </span>
    );
  };
  const columns: StatColumn<Row>[] = [
    {
      key: 'label', label: tx('指標'), className: 'whitespace-normal min-w-[8.5rem]',
      format: (_, r) => <span title={statText(r.help)} className="cursor-help underline decoration-dotted decoration-zinc-600 underline-offset-2">{PLAIN_LABEL[r.id] ?? statText(r.label)}</span>,
    },
    ...cmp.groups.map((g, i): StatColumn<Row> => ({
      key: `g${i}`,
      label: <span title={statText(g.help)}>{statText(g.label)}<span className="block text-[10px] font-normal text-zinc-500">{tx`${g.games} 局`}</span></span>,
      align: 'right',
      format: cell(i),
      n: (r) => r.values[i].n,
      lowSample: LOW_SAMPLE,
    })),
    {
      key: 'all', label: <span title={tx('分得進上面任一組的全部局')}>{tx('全部')}<span className="block text-[10px] font-normal text-zinc-500">{tx`${cmp.groups.reduce((a, g) => a + g.games, 0)} 局`}</span></span>,
      align: 'right', format: cell('all'), n: (r) => r.all.n, lowSample: LOW_SAMPLE, emphasis: true,
    },
  ];
  const hit = cmp.metrics.find((m) => m.id === 'hit');
  const red = cmp.metrics.find((m) => m.id === 'threeRed');
  return (
    <div className="space-y-2" data-testid="strength-compare">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-300">
        <label className="inline-flex items-center gap-1">
          <span className="text-zinc-500">{tx('分組')}</span>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as GroupingKind)}
            data-testid="strength-grouping"
            className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 focus:border-blue-500 focus:outline-none"
          >
            {GROUPING_OPTIONS.map((o) => <option key={o.kind} value={o.kind} title={o.help}>{o.label}</option>)}
          </select>
        </label>
        {kind === 'count' && (
          <span className="inline-flex items-center gap-1">
            {txNode`PR ${(
              <input type="number" className={numberClass} value={pr} min={0} max={100} aria-label={tx('PR 門檻')} onChange={(e) => setPr(clamp(Number(e.target.value), 0, 100))} />
            )}以上至少 ${(
              <input type="number" className={numberClass} value={count} min={1} max={10} aria-label={tx('人數')} onChange={(e) => setCount(clamp(Number(e.target.value), 1, 10))} />
            )} 人`}
          </span>
        )}
        {kind === 'tertile' && (
          <select
            value={dim}
            onChange={(e) => setDim(e.target.value)}
            aria-label={tx('維度')}
            data-testid="strength-dimension"
            className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-100 focus:border-blue-500 focus:outline-none"
          >
            {STRENGTH_DIMENSIONS.map((d) => <option key={d.id} value={d.id} title={statText(d.help)}>{statText(d.group)}{txLocale() === 'en' ? ': ' : '：'}{statText(d.label)}</option>)}
          </select>
        )}
        {(kind === 'weakRed' || kind === 'weakLoyal') && (
          <span className="inline-flex items-center gap-1">
            X = <input type="number" className={numberClass} value={weak} min={0} max={100} aria-label={tx('PR 門檻')} onChange={(e) => setWeak(clamp(Number(e.target.value), 0, 100))} />
          </span>
        )}
        <span className="text-[11px] text-zinc-500">{GROUPING_OPTIONS.find((o) => o.kind === kind)?.help}</span>
      </div>
      {hit && red && (
        <Takeaway>
          {cmp.groups.map((g, i) => (
            <span key={g.id} className="mr-3 inline-block">
              {txNode`${<b>{statText(g.label)}</b>}：三個任務失敗 ${formatMetric(red.values[i].value, 'rate')}、做完三個任務後梅林被刺中 ${formatMetric(hit.values[i].value, 'rate')}`}
              {txLocale() === 'en' && ' '}<span className="text-zinc-500">{tx`（${g.games} 局）`}</span>
            </span>
          ))}
        </Takeaway>
      )}
      <div className="flex gap-1 overflow-x-auto pb-1" role="tablist" aria-label={tx('指標分類')}>
        {METRIC_SECTIONS.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={section === s}
            onClick={() => setSection(s)}
            data-testid={`strength-section-${s}`}
            className={`whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-semibold transition-colors ${
              section === s ? 'border-blue-500 bg-blue-600 text-white' : 'border-zinc-700 text-zinc-300 hover:border-zinc-500'
            }`}
          >
            {statText(s)}
          </button>
        ))}
      </div>
      <StatTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        maxHeight="26rem"
        footnote={cmp.excluded
          ? tx`每格是這組的比率或平均，小字是跟「全部」的差；${cmp.excluded} 局分不進任何一組，不算。`
          : tx('每格是這組的比率或平均，小字是跟「全部」的差。')}
        footnoteHelp="help-strength-tables"
      />
    </div>
  );
}
