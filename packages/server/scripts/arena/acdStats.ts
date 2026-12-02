/**
 * 全覆蓋配置（ACD）的分塊檔與彙總（純函式）。配置的順序用一個雜湊排列（`configAt`），所以任何一段連續的位置都是均勻的抽樣
 * （配置編號本身的位數和梅林坐哪裡相關，不能直接切）；整個 0..151,199 就是完整的 ACD。
 */
import { CONFIGS, decodeConfig } from '../../src/arena/fullCoverage';
import { CLASSES_11, CLASSES_12, CLASSES_13 } from './acdLines';
import type { AcdGame } from './acdPlay';

export const ACD_SCHEMA = 1;
/** 和 151,200 = 2^5·3^3·5^2·7 互質：位置 → 配置是一對一。 */
export const STRIDE = 7919;

export function configAt(pos: number): number {
  if (!Number.isInteger(pos) || pos < 0 || pos >= CONFIGS) throw new Error(`位置 ${pos} 超出 0..${CONFIGS - 1}`);
  return (pos * STRIDE) % CONFIGS;
}

/** 位置 [from, to) 切成 k 塊的第 i 塊。 */
export function blockRange(from: number, to: number, i: number, k: number): { start: number; end: number } {
  if (!(k >= 1) || i < 0 || i >= k) throw new Error(`第 ${i} 塊／共 ${k} 塊不對`);
  const n = to - from;
  return { start: from + Math.floor((n * i) / k), end: from + Math.floor((n * (i + 1)) / k) };
}

/** 一條線在一塊裡的結果（一局一格，照位置順序）。 */
export interface LineColumn {
  o: string;
  h0: number[];
  h1: number[];
  h2: number[];
  id: number[];
  ip: number[];
  /** 每局 3 個字元：1-1／1-2／1-3 的類別索引，'-' = 沒走到。 */
  cls: string;
  /** 每局 2 個字元：1-2／1-3 隊長有沒有派自己（1/0/-）。 */
  self: string;
  /** 每局 1 個字元：退回引擎自己派的次數。 */
  fb: string;
  sw: number;
  fp: string[];
  /** 第一局前 3 次派隊與贊成的座位（acdPlay.ts AcdGame.r1；舊的分塊檔沒有）。 */
  r1?: string[];
}

export interface AcdBlockFile {
  schema: number;
  format: 'acd-block';
  seed: string;
  measure: boolean;
  start: number;
  end: number;
  elapsedSec: number;
  workers: number;
  /** 代表性樣本（--subset）：第 k 局是位置 positions[k]（沒有這個欄位 = 連續的 start..end−1）。 */
  positions?: number[];
  /** 引擎變體（--variants）：代號 → 寫法（arena/acdVariants.ts）。 */
  variants?: Record<string, string>;
  lines: Record<string, LineColumn>;
}

const dig = (x: number): string => (x < 0 ? '-' : String(x));

export function emptyColumn(): LineColumn {
  return { o: '', h0: [], h1: [], h2: [], id: [], ip: [], cls: '', self: '', fb: '', sw: 0, fp: [], r1: [] };
}

export function pushGame(col: LineColumn, g: AcdGame): void {
  col.o += g.o;
  col.h0.push(g.h[0]);
  col.h1.push(g.h[1]);
  col.h2.push(g.h[2]);
  col.id.push(g.id[0]);
  col.ip.push(g.id[1]);
  col.cls += g.cls.map(dig).join('');
  col.self += g.self.map(dig).join('');
  col.fb += String(Math.min(g.fb, 9));
  col.sw += g.sw;
  col.fp.push(g.fp);
  (col.r1 ??= []).push(g.r1);
}

/** 多塊合成「位置 → 一局」，同一個位置出現兩次就丟錯（不同 seed、不同量法也丟錯）。 */
export interface MergedLine {
  pos: number[];
  byPos: Map<number, number>;
  col: LineColumn;
}

export function mergeBlocks(files: readonly AcdBlockFile[]): { seed: string; measure: boolean; lines: Map<string, MergedLine>; elapsed: number[]; workers: number[] } {
  if (files.length === 0) throw new Error('沒有任何分塊檔');
  const seed = files[0].seed;
  const measure = files[0].measure;
  const lines = new Map<string, MergedLine>();
  for (const f of files) {
    if (f.format !== 'acd-block' || f.schema !== ACD_SCHEMA) throw new Error('看不懂的分塊檔');
    if (f.seed !== seed) throw new Error(`分塊的 seed 不同：${f.seed} 和 ${seed}`);
    if (f.measure !== measure) throw new Error('分塊有的有量資訊量、有的沒有');
    for (const [id, col] of Object.entries(f.lines)) {
      let m = lines.get(id);
      if (!m) { m = { pos: [], byPos: new Map(), col: emptyColumn() }; lines.set(id, m); }
      for (let k = 0; k < col.o.length; k++) {
        const pos = f.positions ? f.positions[k] : f.start + k;
        if (m.byPos.has(pos)) throw new Error(`${id}：位置 ${pos} 重複`);
        m.byPos.set(pos, m.pos.length);
        m.pos.push(pos);
        const c = m.col;
        c.o += col.o[k];
        c.h0.push(col.h0[k]); c.h1.push(col.h1[k]); c.h2.push(col.h2[k]);
        c.id.push(col.id[k]); c.ip.push(col.ip[k]);
        c.cls += col.cls.slice(3 * k, 3 * k + 3);
        c.self += col.self.slice(2 * k, 2 * k + 2);
        c.fb += col.fb[k];
        c.fp.push(col.fp[k]);
        if (col.r1) (c.r1 ??= []).push(col.r1[k]);
      }
      m.col.sw += col.sw;
    }
  }
  return { seed, measure, lines, elapsed: files.map((f) => f.elapsedSec), workers: files.map((f) => f.workers) };
}

// ── 代表性樣本組合（scripts/acdSubset.py 產生的 scripts/arena/acd-subset.json；docs/ai/acd_subset.md） ──

export interface AcdSubset {
  k: number;
  positions: number[];
  weights: number[];
}

/** 讀樣本組合檔的第 K 組：核對位置 → 配置一致、權重為正而且加起來是 1。 */
export function parseSubset(raw: unknown, k: number): AcdSubset {
  const d = raw as { format?: string; subsets?: Record<string, { positions: number[]; configs: number[]; weights: number[] }> };
  if (!d || d.format !== 'acd-subset' || !d.subsets) throw new Error('看不懂的樣本組合檔');
  const s = d.subsets[String(k)];
  if (!s) throw new Error(`樣本組合檔沒有 K = ${k}（有 ${Object.keys(d.subsets).join('、')}）`);
  if (s.positions.length !== k || s.weights.length !== k || s.configs.length !== k) throw new Error(`K = ${k} 的長度不對`);
  s.positions.forEach((pos, i) => {
    if (configAt(pos) !== s.configs[i]) throw new Error(`位置 ${pos} 的配置應該是 ${configAt(pos)}，檔案寫 ${s.configs[i]}`);
  });
  if (new Set(s.positions).size !== k) throw new Error('樣本組合有重複的位置');
  const tot = s.weights.reduce((a, b) => a + b, 0);
  if (s.weights.some((w) => !(w > 0)) || Math.abs(tot - 1) > 1e-6) throw new Error('權重要為正、加起來 = 1');
  return { k, positions: [...s.positions], weights: [...s.weights] };
}

/** 這一塊要打的位置：有樣本組合時是樣本的第 i 段，否則是 [from, to) 的第 i 段。 */
export function blockPositions(from: number, to: number, i: number, k: number, subset: AcdSubset | null): number[] {
  if (!subset) {
    const { start, end } = blockRange(from, to, i, k);
    return Array.from({ length: end - start }, (_, j) => start + j);
  }
  const { start, end } = blockRange(0, subset.positions.length, i, k);
  return subset.positions.slice(start, end);
}

export interface WeightedSplit {
  /** 樣本裡有打到的局數、權重覆蓋（1 = 全部打完）。 */
  games: number;
  coverage: number;
  threeRed: number;
  merlinKilled: number;
  threeBlue: number;
}

/** 加權估計完整 ACD 的三種結局（權重只算有打到的位置，再除以覆蓋）。 */
export function weightedSplit(m: MergedLine, subset: AcdSubset): WeightedSplit {
  let cov = 0;
  let games = 0;
  const acc = { R: 0, K: 0, B: 0 } as Record<string, number>;
  subset.positions.forEach((pos, i) => {
    const j = m.byPos.get(pos);
    if (j === undefined) return;
    const w = subset.weights[i];
    cov += w;
    games++;
    acc[m.col.o[j]] += w;
  });
  const d = cov > 0 ? cov : 1;
  return { games, coverage: cov, threeRed: acc.R / d, merlinKilled: acc.K / d, threeBlue: acc.B / d };
}

const Z = 1.959964;

export interface MeanCi { mean: number; low: number; high: number; n: number }

export function meanCi(xs: readonly number[]): MeanCi {
  const n = xs.length;
  if (n === 0) return { mean: 0, low: 0, high: 0, n: 0 };
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const v = n > 1 ? xs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (n - 1) : 0;
  const half = Z * Math.sqrt(v / n);
  return { mean, low: mean - half, high: mean + half, n };
}

export interface LineSummary {
  id: string;
  games: number;
  threeRed: number;
  merlinKilled: number;
  threeBlue: number;
  /** 任務三藍（三藍死＋三藍活）與刺中率（三藍死 ÷ 任務三藍）。 */
  missionBlue: number;
  hit: number;
  /** 熵（藍方公開視角，位元）：1-3 後、第一局後、第二局後；第二局結束找到全好的比例與那一隊的全好機率。 */
  h13: number;
  hR1: number;
  hR2: number;
  found: number;
  foundP: number;
  /** 指定組合退回引擎自己派的局（比例）、和對照逐局完全相同的局（比例）。 */
  fallbackGames: number;
  sameAsBase: number;
  /** 實際走出來的類別分布（比例）。 */
  cls11: Record<string, number>;
  cls12: Record<string, number>;
  cls13: Record<string, number>;
  self12: number;
  self13: number;
  /** 和對照（base）在同樣配置上的成對差（這條線 − 對照）。 */
  vsBase?: {
    n: number;
    blueWin: MeanCi;
    threeRed: MeanCi;
    merlinKilled: MeanCi;
    missionBlue: MeanCi;
    hR2: MeanCi;
    found: MeanCi;
    /** 藍勝差按「誰坐 1-1～1-3 的隊長位」分組（`leaderGroup`）。 */
    blueWinBy: Record<string, MeanCi>;
  };
  /** 和參考線（R-R-R：不分角色、任意派自己＋2）在同樣配置上的成對差：只看「派成哪一類」的效果。 */
  vsRef?: LineSummary['vsBase'];
}

/** 1家～3家（1-1～1-3 的隊長）坐了誰：有梅林／沒有梅林但有派西／其他。座位 0..9 的角色。 */
export function leaderGroup(roles: readonly string[]): string {
  const lead = roles.slice(0, 3);
  if (lead.includes('merlin')) return '梅林在1-3家';
  if (lead.includes('percival')) return '派西在1-3家';
  return '其他';
}
export const LEADER_GROUPS = ['梅林在1-3家', '派西在1-3家', '其他'] as const;

function dist(col: LineColumn, offset: number, width: number, names: readonly string[]): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(names.map((n) => [n, 0]));
  out['沒走到'] = 0;
  const n = col.o.length;
  for (let k = 0; k < n; k++) {
    const ch = col.cls[width * k + offset];
    if (ch === '-') out['沒走到']++;
    else out[names[Number(ch)]]++;
  }
  for (const key of Object.keys(out)) out[key] = n ? out[key] / n : 0;
  return out;
}

const avgReached = (xs: readonly number[]): number => {
  const r = xs.filter((x) => x >= 0);
  return r.length ? r.reduce((a, b) => a + b, 0) / r.length : -1;
};

export type PairedDiff = NonNullable<LineSummary['vsBase']>;

/** 這條線 − 參考線，只算兩邊都有的配置；same = 兩局公開紀錄完全相同的比例。 */
export function pairedDiff(m: MergedLine, base: MergedLine, rolesAt: (pos: number) => readonly string[]): { diff: PairedDiff; same: number } {
  const c = m.col;
  const d = { bw: [] as number[], tr: [] as number[], mk: [] as number[], mb: [] as number[], h: [] as number[], f: [] as number[] };
  const by: Record<string, number[]> = Object.fromEntries(LEADER_GROUPS.map((g) => [g, [] as number[]]));
  let same = 0;
  m.pos.forEach((pos, i) => {
    const j = base.byPos.get(pos);
    if (j === undefined) return;
    const a = c.o[i]; const b = base.col.o[j];
    if (c.fp[i] === base.col.fp[j]) same++;
    d.bw.push((a === 'B' ? 1 : 0) - (b === 'B' ? 1 : 0));
    by[leaderGroup(rolesAt(pos))].push(d.bw[d.bw.length - 1]);
    d.tr.push((a === 'R' ? 1 : 0) - (b === 'R' ? 1 : 0));
    d.mk.push((a === 'K' ? 1 : 0) - (b === 'K' ? 1 : 0));
    d.mb.push((a !== 'R' ? 1 : 0) - (b !== 'R' ? 1 : 0));
    if (c.h2[i] >= 0 && base.col.h2[j] >= 0) d.h.push(c.h2[i] - base.col.h2[j]);
    if (c.id[i] >= 0 && base.col.id[j] >= 0) d.f.push(c.id[i] - base.col.id[j]);
  });
  return {
    same: d.bw.length ? same / d.bw.length : 0,
    diff: { n: d.bw.length, blueWin: meanCi(d.bw), threeRed: meanCi(d.tr), merlinKilled: meanCi(d.mk), missionBlue: meanCi(d.mb), hR2: meanCi(d.h), found: meanCi(d.f), blueWinBy: Object.fromEntries(LEADER_GROUPS.map((g) => [g, meanCi(by[g])])) },
  };
}

export function summarize(id: string, m: MergedLine, base?: MergedLine, rolesAt: (pos: number) => readonly string[] = (pos) => decodeConfig(configAt(pos)), ref?: MergedLine): LineSummary {
  const c = m.col;
  const n = c.o.length;
  const cnt = (ch: string): number => [...c.o].filter((x) => x === ch).length;
  const R = cnt('R'); const K = cnt('K'); const B = cnt('B');
  const selfRate = (k: number): number => {
    let yes = 0; let tot = 0;
    for (let i = 0; i < n; i++) { const ch = c.self[2 * i + k]; if (ch !== '-') { tot++; if (ch === '1') yes++; } }
    return tot ? yes / tot : 0;
  };
  const s: LineSummary = {
    id, games: n,
    threeRed: n ? R / n : 0, merlinKilled: n ? K / n : 0, threeBlue: n ? B / n : 0,
    missionBlue: n ? (K + B) / n : 0, hit: K + B ? K / (K + B) : 0,
    h13: avgReached(c.h0), hR1: avgReached(c.h1), hR2: avgReached(c.h2),
    found: avgReached(c.id), foundP: avgReached(c.ip),
    fallbackGames: n ? [...c.fb].filter((x) => x !== '0').length / n : 0,
    sameAsBase: 0,
    cls11: dist(c, 0, 3, CLASSES_11), cls12: dist(c, 1, 3, CLASSES_12), cls13: dist(c, 2, 3, CLASSES_13),
    self12: selfRate(0), self13: selfRate(1),
  };
  if (base && base !== m) {
    const p = pairedDiff(m, base, rolesAt);
    s.sameAsBase = p.same;
    s.vsBase = p.diff;
  }
  if (ref && ref !== m) s.vsRef = pairedDiff(m, ref, rolesAt).diff;
  return s;
}
