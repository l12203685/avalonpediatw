/**
 * 輪流最佳回應（`ibr.ts`）的候選產生器——改進的一方只能改清單 `docs/ai/rsi/redblue/ibr_catalog.json`；這份和評估（`ibr.ts`、`ibrSim.ts`）都在它能改的資料夾外面（`rsi-guard.yml`）。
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
  /** 第 3 輪：候選族（報告用）——r2 原有、human 真人模仿、wiki 百科、piKL／cheapTalk／persuasion／rebel 文獻、conv 慣例價值（藍方關掉一個慣例）。 */
  fam?: string;
  /** 第 3 輪：連續參數的範圍（演化搜尋在這個範圍裡抽；`generateCandidates` 的 es）。 */
  range?: Record<string, [number, number]>;
  /** 第 3 輪：還沒用時，第一個參數的每個格點都當成一個候選（參數掃描，例如忠臣模仿率的最適雜訊）。 */
  sweep?: boolean;
}
export interface Catalog { lockTaus: number[]; red: Atom[]; blue: Atom[] }
export type SideName = 'red' | 'blue';
/** 一個打法：開關（只寫跟預設不同的）＋紅方的讀鎖刺客門檻（null = 引擎原本的刺客）。 */
export interface Strat { id: string; name: string; flags: Flags; lockTau: number | null }
export interface Cand { strat: Strat; kind: 'current' | 'add' | 'tweak' | 'drop' | 'combo' | 'es' | 'base'; atom?: string; pool: boolean; fam?: string }

/** 演化搜尋（第 3 輪）：每一步在連續參數上抽 n 個候選；σ 是範圍的比例（一步裡有候選勝出 ×1.5，沒有 ×0.8，夾在 [0.05, 0.5]）。 */
export interface EsOpts { n: number; sigma: number; seed: string }

/** 固定種子的亂數（字串雜湊 → mulberry32）。 */
export function rngOf(seed: string): () => number {
  let h = 0x811c9dc5;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  let a = h >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function gauss(rnd: () => number): number {
  const u = Math.max(1e-12, rnd()); const v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** 演化搜尋的候選：從 `flags` 出發，挑一項有範圍的（現行用的 60%、清單裡任何一項 40%），每個連續參數加常態雜訊。 */
export function esCandidates(atoms: readonly Atom[], flags: Flags, es: EsOpts): { flags: Flags; atom: Atom }[] {
  const rnd = rngOf(es.seed);
  const ranged = atoms.filter((a) => a.range && Object.keys(a.range).length > 0);
  if (ranged.length === 0) return [];
  const used = ranged.filter((a) => Object.keys(a.params).some((k) => k in flags));
  const out: { flags: Flags; atom: Atom }[] = [];
  for (let i = 0; i < es.n; i++) {
    const pool = used.length > 0 && rnd() < 0.6 ? used : ranged;
    const a = pool[Math.floor(rnd() * pool.length)];
    const vals: Flags = {};
    for (const k of Object.keys(a.params)) if (k in flags) vals[k] = flags[k];
    for (const [k, [lo, hi]] of Object.entries(a.range!)) {
      const cur = typeof flags[k] === 'number' ? (flags[k] as number) : typeof a.start[k] === 'number' ? (a.start[k] as number) : (lo + hi) / 2;
      const v = Math.min(hi, Math.max(lo, cur + gauss(rnd) * es.sigma * (hi - lo)));
      vals[k] = Math.round(v * 1000) / 1000;
    }
    for (const k of Object.keys(a.start)) if (!(k in vals)) vals[k] = a.start[k];
    out.push({ flags: withAtom(flags, a, vals), atom: a });
  }
  return out;
}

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

export function generateCandidates(side: SideName, current: Strat, cat: Catalog, lastSingles: readonly { atom: string; gain: number }[] = [], es?: EsOpts): Cand[] {
  const atoms = cat[side];
  const out: Cand[] = [];
  const seen = new Set<string>();
  const push = (flags: Flags, kind: Cand['kind'], atom?: Atom): void => {
    const s = makeStrat(atoms, flags, side === 'red' ? current.lockTau : null);
    if (seen.has(canonId(s.flags, null))) return;
    seen.add(canonId(s.flags, null));
    out.push({ strat: s, kind, atom: atom?.key, pool: !!atom?.pool, fam: kind === 'es' ? 'es' : atom?.fam ?? (atom ? 'r2' : undefined) });
  };
  push(current.flags, 'current');
  const used = new Set(atomsIn(atoms, current.flags).map((a) => a.key));
  for (const a of atoms) {
    if (used.has(a.key)) continue;
    push(withAtom(current.flags, a, a.start), 'add', a);
    if (a.sweep) {
      const [k, grid] = Object.entries(a.params)[0];
      for (const v of grid) push(withAtom(current.flags, a, { ...a.start, [k]: v }), 'add', a);
    }
  }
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
  if (es && es.n > 0) for (const c of esCandidates(atoms, current.flags, es)) push(c.flags, 'es', c.atom);
  return out;
}

/** 紅方每一組開關配讀鎖 τ（含「不讀」）：評估時換掉刺殺，不用另外打。 */
export function lockVariants(cat: Catalog, s: Strat): Strat[] {
  const taus: (number | null)[] = [null, ...cat.lockTaus];
  return taus.map((t) => makeStrat(cat.red, s.flags, t));
}
