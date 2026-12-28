import { useState } from 'react';
import crosstab from '../../../data/opening11Crosstab.json';
import { tx } from '../../../i18n/tx';
import HelpLink from '../../HelpLink';
import { statText } from '../strength/statText';
import { CROSSTAB_ANCHOR_ID, CROSSTAB_MIN_GAMES, CROSSTAB_SHADE_PP } from './crosstabLink';

/**
 * 1-1 派法交叉表（數據分析 › 派隊與投票 › 1-1 派法交叉表；網址 #crosstab）。原本在百科主控台（2026-12-02 主控台搬到 GitHub；
 * 這張是分析，不是主控台，所以搬到數據分析）。資料是 data/opening11Crosstab.json（三種來源：自我對打、真人局、真人局忠臣 1家）。
 * 忠臣 1家 第 1 局第一次派 3 人：列＝派自己／外灑 × 派了幾個 2～4家；欄＝派了幾個 6～9家；四張表＝5家、0家的陣營。
 * 分析的來龍去脈見 docs/ai/optimization_loop.md〈第 44c 回合〉。
 */


type CtRow = { self: string; a: number; b: number; n: number; n50?: number; missionRate?: number; winRate?: number; winDiffVsDefault?: number; winDiffCI95?: number; winCI?: number[] };
type CtDefault = { n: number; missionRate: number; winRate: number };
type CtSource = 'selfplay' | 'real' | 'realLoyal1';
const CT = crosstab as unknown as Record<CtSource, Record<string, CtRow[]>> & { defaults: Record<CtSource, Record<string, CtDefault>>; sources: Record<CtSource, string> };
// 不翻：opening11Crosstab.json 的 key
const CT_CELLS: { key: string; a: string; b: string }[] = [
  { key: '5藍0藍', a: '5藍', b: '0藍' }, { key: '5藍0紅', a: '5藍', b: '0紅' }, { key: '5紅0藍', a: '5紅', b: '0藍' }, { key: '5紅0紅', a: '5紅', b: '0紅' },
];
// 不翻：拿來跟 opening11Crosstab.json 的 self 比對
const CT_ROWS: [string, number][] = [['派自己', 0], ['派自己', 1], ['派自己', 2], ['外灑', 0], ['外灑', 1], ['外灑', 2], ['外灑', 3]];
const pct = (v?: number): string => (v == null ? '—' : `${v.toFixed(1)}%`);
const campLabel = (t: string): string => (t.endsWith('藍') ? tx`${t[0]}藍` : tx`${t[0]}紅`);
const rowLabel = (self: string, a: number): string => (self === '派自己' ? tx`派自己・2～4家 ${a} 人` : tx`外灑・2～4家 ${a} 人`);
const camp = (t: string): string => (t.endsWith('藍') ? 'text-sky-300' : 'text-rose-300');

export default function OpeningCrosstab(): JSX.Element {
  const [src, setSrc] = useState<CtSource>('selfplay');
  return (
    <div id={CROSSTAB_ANCHOR_ID} className="scroll-mt-40 space-y-3" data-testid="opening-crosstab">
      <p className="text-xs leading-relaxed text-zinc-400">
        {tx('忠臣坐 1家，第 1 局第一次派誰比較好？每格由上到下：任務三藍率、藍方最後贏的比例（粗體）、局數。藍底／紅底＝比預設高／低，淡色＝局數太少。')} <HelpLink anchor="help-crosstab" />
      </p>
      <div className="flex flex-wrap gap-1" role="group" aria-label={tx('資料來源')}>
        {(Object.keys(CT.sources) as CtSource[]).map((k) => (
          <button key={k} type="button" aria-pressed={src === k} onClick={() => setSrc(k)}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold ${src === k ? 'bg-amber-400 text-black' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'}`}>
            {statText(CT.sources[k])}
          </button>
        ))}
      </div>
      {CT_CELLS.map((cell) => {
        const rows = CT[src][cell.key] ?? [];
        const def = CT.defaults[src][cell.key];
        return (
          <section key={cell.key} className="rounded-lg border border-zinc-800 bg-zinc-900/80 p-3" data-testid="crosstab-table">
            <h3 className="mb-1 flex flex-wrap items-baseline gap-2 text-sm font-bold">
              <span><span className={camp(cell.a)}>{campLabel(cell.a)}</span> <span className={camp(cell.b)}>{campLabel(cell.b)}</span></span>
              {def && <span className="font-mono text-[11px] font-normal text-zinc-400">{tx`預設：任務三藍 ${pct(def.missionRate)}・三藍活 ${pct(def.winRate)}・${def.n.toLocaleString()} 局`}</span>}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-center font-mono text-xs tabular-nums">
                <thead>
                  <tr className="text-[11px] text-zinc-400">
                    <th className="px-2 py-1 text-left font-normal">{tx('1-1 隊 ／ 6～9家')}</th>
                    {[0, 1, 2, 3].map((b) => <th key={b} className="px-2 py-1 font-normal">{tx`${b} 人`}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {CT_ROWS.map(([self, a]) => (
                    <tr key={`${self}${a}`} className="border-t border-zinc-800">
                      <th className="whitespace-nowrap px-2 py-1.5 text-left font-sans text-xs font-normal text-zinc-200">{rowLabel(self, a)}</th>
                      {[0, 1, 2, 3].map((b) => {
                        const r = rows.find((x) => x.self === self && x.a === a && x.b === b);
                        if (!r || !r.n) return <td key={b} className="px-2 py-1.5 text-zinc-600">·</td>;
                        const diff = def && r.winRate != null ? r.winRate - def.winRate : 0;
                        const cls = r.n < CROSSTAB_MIN_GAMES ? 'opacity-50' : diff >= CROSSTAB_SHADE_PP ? 'bg-sky-500/15' : diff <= -CROSSTAB_SHADE_PP ? 'bg-rose-500/15' : '';
                        return (
                          <td key={b} className={`px-2 py-1.5 ${cls}`} title={r.winCI ? tx`三藍活 95%：${r.winCI[0]}–${r.winCI[1]}%` : undefined}>
                            <span className="block text-zinc-300">{pct(r.missionRate)}</span>
                            <span className="block font-semibold text-white">{pct(r.winRate)}</span>
                            <span className="block text-[10px] text-zinc-500">n={r.n.toLocaleString()}</span>
                            {r.winDiffVsDefault != null && <span className="block text-[10px] text-zinc-500">{tx`對預設 ${`${r.winDiffVsDefault > 0 ? '+' : ''}${r.winDiffVsDefault.toFixed(1)}`} ±${r.winDiffCI95?.toFixed(1)}`}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      <p className="text-[11px] leading-relaxed text-zinc-500">
        {src === 'selfplay'
          ? tx('自我對打：和同一手牌的預設逐局比，只量到差距，沒有推論原因。')
          : tx`真人局：四張表共 ${Object.values(CT.defaults[src]).reduce((n, d) => n + d.n, 0).toLocaleString()} 局；滑過格子看 95% 區間。`}
      </p>
    </div>
  );
}

