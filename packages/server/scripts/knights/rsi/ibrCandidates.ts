/**
 * 輪流最佳回應（`ibr.ts`）的候選產生器——改進的一方可以改這份和 `docs/ai/rsi/redblue/ibr_catalog.json`；評估（`ibr.ts`、`ibrSim.ts`）不在這裡。
 *
 * 一步裡動的那一方，固定對手，候選 =
 *   - 現行（參照）；
 *   - 現行 ＋ 清單裡還沒用的每一項（從 start 的值開始）；
 *   - 現行已經用的每一項：每個參數往相鄰的值挪一格（混合比例也是參數），或整項拿掉；
 *   - 組合：上一次這一方粗篩時單獨加進來最好的兩項一起加；
 *   - 紅方另外每一組開關都配「讀鎖的刺客」τ（不用另外打，評估時換掉刺殺）。
 * 全部是現有開關，預設值都不動。純函數、不抽亂數。
 */
import type { Flags } from './ibrSim';

export interface Atom {
  key: string;
  name: string;
  /** 站長 12/03 混同分類：派隊／投票／湖中／出任務（刺殺、讀 = 讀的一方）。 */
  cat?: '派隊' | '投票' | '湖中' | '出任務' | '刺殺' | '讀';
  pool?: boolean;
  params: Record<string, (number | boolean)[]>;
  start: Flags;
  fixed?: Flags;
}
export interface Catalog { lockTaus: number[]; red: Atom[]; blue: Atom[] }
export type SideName = 'red' | 'blue';
/** 一個打法：開關（只寫跟預設不同的）＋紅方的讀鎖刺客門檻（null = 引擎原本的刺客）。 */
export interface Strat { id: string; name: string; flags: Flags; lockTau: number | null }
export interface Cand { strat: Strat; kind: 'current' | 'add' | 'tweak' | 'drop' | 'combo'; atom?: string; pool: boolean }

const fmt = (v: number | boolean): string => (typeof v === 'boolean' ? (v ? '1' : '0') : String(v));

export function canonId(flags: Flags, lockTau: number | null): string {
  const s = Object.keys(flags).sort().map((k) => `${k}=${fmt(flags[k])}`).join(',');
  return `${s || 'default'}${lockTau !== null ? `|lock${lockTau}` : ''}`;
}

export function atomKeys(a: Atom): string[] { return [...Object.keys(a.params), ...Object.keys(a.fixed ?? {})]; }

export function atomsIn(atoms: readonly Atom[], flags: Flags): Atom[] {
  return atoms.filter((a) => Object.keys(a.params).some((k) => k in flags));
}

export function nameOf(atoms: readonly Atom[], flags: Flags, lockTau: number | null): string {
  const parts = atomsIn(atoms, flags).map((a) => {
    const vals = Object.keys(a.params).map((k) => (k in flags ? fmt(flags[k]) : '-'));
    return `${a.name}(${vals.join('/')})`;
  });
  const known = new Set(atoms.flatMap(atomKeys));
  for (const k of Object.keys(flags).sort()) if (!known.has(k)) parts.push(`${k}=${fmt(flags[k])}`);
  if (lockTau !== null) parts.push(`讀鎖${Math.round(lockTau * 100)}`);
  return parts.length ? parts.join('＋') : '預設';
}

export function makeStrat(atoms: readonly Atom[], flags: Flags, lockTau: number | null): Strat {
  return { id: canonId(flags, lockTau), name: nameOf(atoms, flags, lockTau), flags, lockTau };
}

export function withAtom(flags: Flags, a: Atom, values: Flags): Flags {
  const out: Flags = { ...flags };
  for (const k of atomKeys(a)) delete out[k];
  return { ...out, ...(a.fixed ?? {}), ...values };
}

export function withoutAtom(flags: Flags, a: Atom): Flags {
  const out: Flags = { ...flags };
  for (const k of atomKeys(a)) delete out[k];
  return out;
}

/** 參數現在的值往相鄰的值挪一格（不在清單上時取最接近的兩個）。 */
export function neighbours(grid: readonly (number | boolean)[], v: number | boolean | undefined): (number | boolean)[] {
  if (grid.length <= 1) return [];
  const i = grid.findIndex((x) => x === v);
  if (i >= 0) return [grid[i - 1], grid[i + 1]].filter((x) => x !== undefined);
  if (typeof v !== 'number') return [grid[0]];
  const nums = grid.filter((x): x is number => typeof x === 'number');
  return [...nums].sort((a, b) => Math.abs(a - v) - Math.abs(b - v)).slice(0, 2);
}

export function generateCandidates(side: SideName, current: Strat, cat: Catalog, lastSingles: readonly { atom: string; gain: number }[] = []): Cand[] {
  const atoms = cat[side];
  const out: Cand[] = [];
  const seen = new Set<string>();
  const push = (flags: Flags, kind: Cand['kind'], atom?: Atom): void => {
    const s = makeStrat(atoms, flags, side === 'red' ? current.lockTau : null);
    if (seen.has(canonId(s.flags, null))) return;
    seen.add(canonId(s.flags, null));
    out.push({ strat: s, kind, atom: atom?.key, pool: !!atom?.pool });
  };
  push(current.flags, 'current');
  const used = new Set(atomsIn(atoms, current.flags).map((a) => a.key));
  for (const a of atoms) if (!used.has(a.key)) push(withAtom(current.flags, a, a.start), 'add', a);
  for (const a of atoms) {
    if (!used.has(a.key)) continue;
    push(withoutAtom(current.flags, a), 'drop', a);
    for (const [k, grid] of Object.entries(a.params)) {
      for (const v of neighbours(grid, current.flags[k])) {
        const vals: Flags = {};
        for (const kk of Object.keys(a.params)) if (kk in current.flags) vals[kk] = current.flags[kk];
        vals[k] = v;
        push(withAtom(current.flags, a, vals), 'tweak', a);
      }
    }
  }
  const top = lastSingles.filter((x) => x.gain > 0 && !used.has(x.atom)).sort((x, y) => y.gain - x.gain).slice(0, 2);
  if (top.length === 2) {
    const [a, b] = top.map((x) => atoms.find((y) => y.key === x.atom)).filter((x): x is Atom => !!x);
    if (a && b) push(withAtom(withAtom(current.flags, a, a.start), b, b.start), 'combo', a.pool || b.pool ? { ...a, pool: true } : a);
  }
  return out;
}

/** 紅方每一組開關配讀鎖 τ（含「不讀」）：評估時換掉刺殺，不用另外打。 */
export function lockVariants(cat: Catalog, s: Strat): Strat[] {
  const taus: (number | null)[] = [null, ...cat.lockTaus];
  return taus.map((t) => makeStrat(cat.red, s.flags, t));
}
