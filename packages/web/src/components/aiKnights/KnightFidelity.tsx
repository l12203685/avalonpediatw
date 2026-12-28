import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Target } from 'lucide-react';
import {
  fetchFidelity, fidelityScopeNote, fmtFidPct, gapTo90, rateOf, smallSample, sortKnights, trendOf,
  type FidKnight, type FidelityFile,
} from '../../utils/knightFidelity';
import { tx, txLocale } from '../../i18n/tx';

/**
 * AI騎士「像不像」：AI騎士團的總表（`FidelityBoard`）與一隻騎士的逐動作表（`KnightFidelityDetail`／`KnightFidelityCard`）。
 * 資料：arena/fidelity.json（每天由 knight-fidelity-daily workflow 產生，見 utils/knightFidelity.ts）。
 */

type ToDisplay = (text: string) => string;
const same: ToDisplay = (s) => s;

function useFidelity(): { file: FidelityFile | null; status: 'loading' | 'ok' | 'failed' } {
  const [file, setFile] = useState<FidelityFile | null>(null);
  const [status, setStatus] = useState<'loading' | 'ok' | 'failed'>('loading');
  useEffect(() => {
    const ctrl = new AbortController();
    fetchFidelity(ctrl.signal).then(
      (f) => { if (ctrl.signal.aborted) return; setFile(f); setStatus(f ? 'ok' : 'failed'); },
      () => { if (!ctrl.signal.aborted) setStatus('failed'); },
    );
    return (): void => ctrl.abort();
  }, []);
  return { file, status };
}

const ACTIONS: Array<{ key: string; label: string; f1?: boolean; weak?: boolean }> = [
  { key: 'overall', get label() { return tx('全部動作'); } },
  { key: 'quest', get label() { return tx('1 出任務（紅方成功／失敗）'); } },
  { key: 'team.top1', get label() { return tx('2 自己派隊：組合完全一樣'); } },
  { key: 'team.top3', get label() { return tx('└ 前三名組合裡有'); } },
  { key: 'vote', get label() { return tx('3 黑白球（全部）'); } },
  { key: 'abn.red', get label() { return tx('└ 紅方異常票（F1）'); }, f1: true },
  { key: 'abn.blue', get label() { return tx('└ 藍方異常票（F1）'); }, f1: true },
  { key: 'lake.top1', get label() { return tx('4 湖中對象'); } },
  { key: 'claimRed', get label() { return tx('└ 湖中宣告（紅方）'); } },
  { key: 'assassin', get label() { return tx('5 刺殺對象（只算三藍局，參考）'); }, weak: true },
  { key: 'percival.round', get label() { return tx('6 派西信任誰'); } },
];

function cell(k: FidKnight, key: string, col: string, f1: boolean | undefined): { v: number | null; n: number | null; lo?: number | null; hi?: number | null } {
  if (f1) { const c = k.f1[key]?.[col]; return { v: c?.f1 ?? null, n: c?.humanAbn ?? null, lo: c?.lo, hi: c?.hi }; }
  const r = rateOf(k, key, col);
  return { v: r?.v ?? null, n: r?.n ?? null, lo: r?.lo, hi: r?.hi };
}

function Spark({ values }: { values: Array<number | null> }): JSX.Element | null {
  const pts = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null);
  if (pts.length < 2) return null;
  const w = 64; const h = 16;
  const lo = Math.min(...pts.map((p) => p.v)); const hi = Math.max(...pts.map((p) => p.v));
  const span = Math.max(hi - lo, 0.04); const mid = (hi + lo) / 2;
  const x = (i: number): number => 1 + (i / Math.max(1, values.length - 1)) * (w - 2);
  const y = (v: number): number => 1 + (1 - ((v - mid) / span + 0.5)) * (h - 2);
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="inline-block align-middle text-amber-300" role="img" aria-label={tx('最近的走勢')} data-testid="fidelity-spark">
      <polyline points={pts.map((p) => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')} fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

const CONF_LABEL: Record<string, string> = {
  get 'red｜在隊上'() { return tx('紅方在隊上'); },
  get 'red｜不在隊上'() { return tx('紅方不在隊上'); },
  get 'blue｜在隊上'() { return tx('藍方在隊上'); },
  get 'blue｜不在隊上'() { return tx('藍方不在隊上'); },
};
const OVR_LABEL: Record<string, string> = {
  get team() { return tx('派隊'); },
  get vote() { return tx('投票'); },
  get quest() { return tx('出任務'); },
};

/** 一隻騎士的逐動作「像不像」表、異常票 2×2、異常票發生在哪裡、還不像的局面。 */
export function KnightFidelityDetail({ k, file, toDisplay = same }: { k: FidKnight; file: FidelityFile; toDisplay?: ToDisplay }): JSX.Element {
  const hasNew = file.cols.includes('NEW');
  const places = Object.entries(k.where)
    .map(([place, byCol]) => ({ place, v: byCol?.V3 }))
    .filter((p): p is { place: string; v: { human: number; knight: number; both: number } } => !!p.v)
    .sort((a, b) => b.v.human - a.v.human)
    .slice(0, 6);
  return (
    <div className="space-y-3 text-xs" data-testid="knight-fidelity-detail">
      <div tabIndex={0} className="overflow-x-auto rounded-lg border border-zinc-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
        <table className="w-full text-left tabular-nums">
          <thead className="bg-zinc-950 text-[11px] text-zinc-400">
            <tr>
              <th className="px-2 py-1.5">{tx('動作')}</th>
              <th className="px-2 py-1.5 text-right">{tx('決策點')}</th>
              <th className="px-2 py-1.5 text-right text-amber-200">{tx('像不像')}</th>
              <th className="hidden px-2 py-1.5 text-right sm:table-cell">{tx('離 90%')}</th>
              <th className="px-2 py-1.5 text-right">{tx('百科')}</th>
              <th className="hidden px-2 py-1.5 text-right sm:table-cell">{tx('看過答案')}</th>
              {hasNew && <th className="px-2 py-1.5 text-right">{tx('新局')}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/80 bg-zinc-900/50">
            {ACTIONS.map(({ key, label, f1, weak }) => {
              const c = cell(k, key, 'V3', f1);
              if (c.v === null && c.n === null) return null;
              const gap = f1 || weak ? null : gapTo90(c.v);
              return (
                <tr key={key} className={weak ? 'text-zinc-500' : ''}>
                  <td className="px-2 py-1.5 text-zinc-200">{label}</td>
                  <td className="px-2 py-1.5 text-right text-zinc-400">{c.n ?? '—'}</td>
                  <td className="px-2 py-1.5 text-right font-semibold text-amber-200">
                    {f1 ? (c.v === null ? '—' : c.v.toFixed(2)) : fmtFidPct(c.v)}
                    {c.lo !== undefined && c.lo !== null && <span className="ml-1 hidden text-[10px] font-normal text-zinc-500 sm:inline">{f1 ? `${c.lo.toFixed(2)}–${(c.hi ?? 0).toFixed(2)}` : `${Math.round(c.lo * 100)}–${Math.round((c.hi ?? 0) * 100)}`}</span>}
                  </td>
                  <td className="hidden px-2 py-1.5 text-right text-zinc-400 sm:table-cell">{gap === null ? '' : gap === 0 ? tx('已到') : tx`差 ${gap}`}</td>
                  <td className="px-2 py-1.5 text-right text-zinc-400">{f1 ? (cell(k, key, 'D', true).v?.toFixed(2) ?? '—') : fmtFidPct(cell(k, key, 'D', false).v)}</td>
                  <td className="hidden px-2 py-1.5 text-right text-zinc-500 sm:table-cell">{f1 ? (cell(k, key, 'V3in', true).v?.toFixed(2) ?? '—') : fmtFidPct(cell(k, key, 'V3in', false).v)}</td>
                  {hasNew && <td className="px-2 py-1.5 text-right text-zinc-400">{f1 ? (cell(k, key, 'NEW', true).v?.toFixed(2) ?? '—') : fmtFidPct(cell(k, key, 'NEW', false).v)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div>
        <h4 className="mb-1 font-bold text-zinc-200">{tx('異常票對得上嗎（2×2，沒看過的局）')}</h4>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {Object.entries(CONF_LABEL).map(([loc, label]) => {
            const c = k.confusion[loc]?.V3;
            if (!c) return null;
            return (
              <div key={loc} className="rounded-md border border-zinc-800 bg-black/30 px-2 py-1.5" data-testid="fidelity-confusion">
                <div className="mb-0.5 text-zinc-300">{label}</div>
                <div className="grid grid-cols-2 gap-x-2 text-[11px] tabular-nums text-zinc-400">
                  <span>{tx('兩邊都異常')} <b className="text-emerald-300">{c.both}</b></span>
                  <span>{tx('玩家異常、騎士沒有')} <b className="text-rose-300">{c.humanOnly}</b></span>
                  <span>{tx('騎士異常、玩家沒有')} <b className="text-rose-300">{c.knightOnly}</b></span>
                  <span>{tx('兩邊都正常')} <b className="text-zinc-300">{c.neither}</b></span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {places.length > 0 && (
        <div>
          <h4 className="mb-1 font-bold text-zinc-200">{tx('異常票發生在哪裡（玩家最常開的地方）')}</h4>
          <ul className="space-y-0.5 text-[11px] text-zinc-400">
            {places.map(({ place, v }) => (
              <li key={place}>{tx`${toDisplay(place.replace('red', tx('紅方')).replace('blue', tx('藍方')))}：玩家 ${v.human} 次、騎士 ${v.knight} 次、同一票 ${v.both} 次`}</li>
            ))}
          </ul>
        </div>
      )}

      {k.misses.length > 0 && (
        <div>
          <h4 className="mb-1 font-bold text-zinc-200">{tx('還不像的局面（次數最多的）')}</h4>
          <ul className="space-y-0.5 text-[11px] text-zinc-400">
            {k.misses.slice(0, 6).map((m) => <li key={m.type}>{tx`${toDisplay(m.type)}：${m.n} 次`}</li>)}
          </ul>
        </div>
      )}

      {Object.keys(k.overrides).length > 0 && (
        <p className="text-[11px] leading-relaxed text-zinc-500">
          {tx`硬規則擋下玩家實際做的（騎士照規則一定不會這樣做）：${Object.entries(k.overrides).map(([a, o]) => `${OVR_LABEL[a] ?? a} ${o.overridden}／${o.spots}`).join(txLocale() === 'en' ? ', ' : '、')}`}
        </p>
      )}
    </div>
  );
}

/** 一隻騎士的「像不像」卡片（騎士頁、我的騎士）。名字 = `AI騎士_{玩家ID}`。 */
export function KnightFidelityCard({ knightName, toDisplay = same }: { knightName: string; toDisplay?: ToDisplay }): JSX.Element | null {
  const { file, status } = useFidelity();
  if (status === 'loading') return <p className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} className="animate-spin" />{tx('讀取像不像…')}</p>;
  const k = file?.knights.find((x) => x.knight === knightName);
  if (!file || !k) return <p className="text-xs text-zinc-400">{tx('還沒有這隻騎士的「像不像」（每天早上用真實牌局重算一次）。')}</p>;
  return (
    <div className="space-y-2" data-testid="knight-fidelity-card">
      <p className="text-[11px] leading-relaxed text-zinc-500">
        {tx`每一個決策點都用「沒看過那一局」的騎士預測，看它會不會做和你一樣的事。更新：${file.generatedAt.slice(0, 10)}`}
        {smallSample(k, file.teamScope) && <span className="ml-1 rounded border border-amber-700/60 px-1 text-amber-300">{tx('樣本少，數字會晃')}</span>}
        <span className="ml-1"><Spark values={trendOf(file.history, k.knight, 'overall', 30, file.teamScope)} /></span>
      </p>
      <p className="text-[11px] text-zinc-500" data-testid="fidelity-team-scope">{fidelityScopeNote(file.teamScope)}</p>
      <KnightFidelityDetail k={k} file={file} toDisplay={toDisplay} />
    </div>
  );
}

const BOARD_COLS: Array<{ key: string; label: string; f1?: boolean }> = [
  { key: 'overall', get label() { return tx('全部'); } },
  { key: 'quest', get label() { return tx('出任務'); } },
  { key: 'team.top1', get label() { return tx('派隊'); } },
  { key: 'team.top3', get label() { return tx('前三名'); } },
  { key: 'vote', get label() { return tx('黑白球'); } },
  { key: 'abn.red', get label() { return tx('紅異常'); }, f1: true },
  { key: 'abn.blue', get label() { return tx('藍異常'); }, f1: true },
  { key: 'lake.top1', get label() { return tx('湖中'); } },
];

function fmtCell(k: FidKnight, key: string, col: string, f1?: boolean): string {
  const c = cell(k, key, col, f1);
  return f1 ? (c.v === null ? '—' : c.v.toFixed(2)) : fmtFidPct(c.v);
}

/** AI騎士團：所有騎士的「像不像」總表（主數字 = 沒看過的局；灰字 = AI騎士_百科 的基準）。點一列展開逐動作表。 */
export function FidelityBoard({ toDisplay = same }: { toDisplay?: ToDisplay }): JSX.Element {
  const { file, status } = useFidelity();
  const [open, setOpen] = useState<string | null>(null);
  const knights = file ? sortKnights(file.knights) : [];
  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 sm:p-4" aria-label={tx('AI騎士 像不像')} data-testid="fidelity-board">
      <h2 className="mb-1 flex items-center gap-1.5 text-sm font-bold"><Target size={16} className="flex-shrink-0 text-amber-300" />{tx('AI騎士 像不像本人')}</h2>
      <p className="mb-2 text-xs leading-relaxed text-zinc-400">
        {tx('每天把每位玩家的真實牌局重播一次：同一個局面，他的 AI騎士 會不會做一樣的事。主數字是「沒看過那一局」的騎士（誠實的數字），灰字是 AI騎士_百科。目標每個動作 90%。點一列看細項。')}
      </p>
      {status === 'loading' && <p className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={14} className="animate-spin" />{tx('讀取中…')}</p>}
      {status === 'failed' && <p className="text-xs text-zinc-400">{tx('還沒有資料（每日評估跑完後會出現）。')}</p>}
      {status === 'ok' && file && (
        <>
          <p className="mb-2 text-[11px] text-zinc-500">
            {tx`更新：${file.generatedAt.slice(0, 10)}・${knights.length} 隻`}
            {file.teamScope && <span className="block sm:ml-1 sm:inline" data-testid="fidelity-team-scope">{fidelityScopeNote(file.teamScope)}</span>}
          </p>
          <div tabIndex={0} className="hidden overflow-x-auto rounded md:block focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
            <table className="w-full border-collapse text-xs tabular-nums" data-testid="fidelity-table">
              <thead className="text-[11px] text-zinc-400">
                <tr className="border-b border-zinc-800">
                  <th className="px-1.5 py-1 text-left">#</th>
                  <th className="px-1.5 py-1 text-left">{tx('騎士')}</th>
                  {BOARD_COLS.map((c) => <th key={c.key} className="px-1.5 py-1 text-right">{c.label}</th>)}
                  <th className="px-1.5 py-1 text-right">{tx('決策點')}</th>
                </tr>
              </thead>
              <tbody>
                {knights.map((k, i) => (
                  <FragmentRow key={k.knight} k={k} rank={i + 1} open={open === k.knight} onToggle={() => setOpen(open === k.knight ? null : k.knight)} file={file} toDisplay={toDisplay} />
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 md:hidden">
            {knights.map((k, i) => (
              <li key={k.knight} className="rounded-lg border border-zinc-800 bg-black/30 p-2.5 text-xs" data-testid="fidelity-card">
                <button type="button" className="flex w-full items-start justify-between gap-2 text-left" onClick={() => setOpen(open === k.knight ? null : k.knight)} aria-expanded={open === k.knight}>
                  <span className="min-w-0 break-words">
                    <span className="mr-1.5 text-zinc-500">#{i + 1}</span>
                    <span className="font-semibold text-zinc-100">{k.knight}</span>
                    {smallSample(k, file.teamScope) && <span className="ml-1 text-[10px] text-amber-300">{tx('樣本少')}</span>}
                  </span>
                  <span className="flex-shrink-0 text-right">
                    <span className="text-base font-bold text-amber-200">{fmtCell(k, 'overall', 'V3')}</span>
                    <span className="block text-[10px] text-zinc-500">{tx('百科')} {fmtCell(k, 'overall', 'D')}</span>
                  </span>
                </button>
                <div className="mt-1.5 grid grid-cols-3 gap-x-2 gap-y-0.5 text-[11px] tabular-nums text-zinc-300">
                  {BOARD_COLS.slice(1).map((c) => <span key={c.key}>{c.label} {fmtCell(k, c.key, 'V3', c.f1)}</span>)}
                </div>
                {open === k.knight && <div className="mt-2"><KnightFidelityDetail k={k} file={file} toDisplay={toDisplay} /></div>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function FragmentRow({ k, rank, open, onToggle, file, toDisplay }: { k: FidKnight; rank: number; open: boolean; onToggle: () => void; file: FidelityFile; toDisplay: ToDisplay }): JSX.Element {
  return (
    <>
      <tr className="cursor-pointer border-b border-zinc-800/70 hover:bg-zinc-800/40" onClick={onToggle} data-testid="fidelity-row">
        <td className="px-1.5 py-1.5 text-zinc-500">{rank}</td>
        <td className="px-1.5 py-1.5">
          <span className="inline-flex items-center gap-1 font-semibold text-zinc-100">
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{k.knight}
          </span>
          {smallSample(k, file.teamScope) && <span className="ml-1 text-[10px] text-amber-300">{tx('樣本少')}</span>}
          <span className="ml-1"><Spark values={trendOf(file.history, k.knight, 'overall', 30, file.teamScope)} /></span>
        </td>
        {BOARD_COLS.map((c) => (
          <td key={c.key} className="px-1.5 py-1.5 text-right">
            <span className={c.key === 'overall' ? 'font-bold text-amber-200' : 'text-zinc-200'}>{fmtCell(k, c.key, 'V3', c.f1)}</span>
            <span className="block text-[10px] text-zinc-500">{fmtCell(k, c.key, 'D', c.f1)}</span>
          </td>
        ))}
        <td className="px-1.5 py-1.5 text-right text-zinc-400">{rateOf(k, 'overall')?.n ?? '—'}</td>
      </tr>
      {open && (
        <tr className="border-b border-zinc-800/70">
          <td colSpan={BOARD_COLS.length + 3} className="px-1.5 py-2"><KnightFidelityDetail k={k} file={file} toDisplay={toDisplay} /></td>
        </tr>
      )}
    </>
  );
}
