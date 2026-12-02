/**
 * AI騎士 像不像（v3）：抽出來的決策點格式（`scripts/knights/fidelityExtract.ts` 寫、`fidelityFit.ts`／`fidelityDaily.ts` 讀）。
 *
 * 座位一律 1..n（幾家）；特徵欄位照 `imitation.ts`（v2 的欄是前綴）。
 */
import {
  CLAIM3, QUEST3, SEAT3, TEAM3, VOTE3, combosOf, prepTeam, teamScores, vectorOf, type ImitationWeights, type LakeSide, type TeamSpot3,
} from './imitation';
import { teamGroupOf, type TeamGroup, type VoteGroup } from './residual';
import { abnormalKind, firstSwitch, trustEvidence, trustPath } from './fidelityMetrics';

/** 一個座位（一位玩家坐過的一局的一個位置）。 */
export interface Job3 {
  g: string;
  s: number;
  /** 入選清單裡的位置 */
  p: number;
  date: string;
  /** 資料庫裡的順序（同一天的先後） */
  ord: number;
  /** 0 = 擬合（較舊的局）、1 = 測試（較新的局）；同一局所有座位一樣。 */
  time: 0 | 1;
  /** 依局號分 5 份（0..4）；同一局所有座位一樣。 */
  fold: number;
}

export interface Meta3 {
  t: 'M';
  j: number;
  role: string;
  thumbs: number[];
  merlin: number;
  morgana: number;
  killed: number;
  winner: string;
}

/** rf = 這一局之前紅方贏的局數；bw = 藍方贏的局數。 */
interface Base3 { j: number; r: number; rf: number; bw: number }

/** 派隊。S = n × SEAT3；pp／lm／ml = 上一次提議／上一次出任務的隊／我上一次派的隊；pf／ps = 成對 [a, b, 次數]（座位索引 0..n-1）；
 * bm = 藍方硬規則會擋下的候選隊（`combosOf(n, sz)` 的索引；只有藍方座位有）。 */
export interface TeamRec3 extends Base3 {
  t: 'T'; p: number; a: number; h: number[]; d: number[]; k: number[]; S: number[][]; sz: number;
  pp: number[]; lm: number[]; ml: number[]; pf: number[][]; ps: number[][]; bm?: number[];
  /** v4（`imitation4Features.ts` 的 `TeamSpot4`；舊的抽出資料沒有）。 */
  S4?: number[][]; lms?: 0 | 1; rej?: number[][]; ru?: number[]; ls?: number[];
}
/** 投票（1 = 贊成）；vb = 藍方、引擎反對時，贊成會被硬規則擋下。 */
export interface VoteRec3 extends Base3 { t: 'V'; p: number; a: number; h: 0 | 1; d: 0 | 1; k: 0 | 1; x: number[]; on: 0 | 1; ld: 0 | 1; tr: 0 | 1; to: 0 | 1; team: number[]; vb: 0 | 1; x4?: number[] }
/** 紅方任務牌（1 = 失敗）；qf = 照引擎的局面（硬規則）。 */
export interface QuestRec3 extends Base3 { t: 'Q'; h: 0 | 1; d: 0 | 1; k: 0 | 1; x: number[]; seen: number; sz: number; qf: 0 | 1 }
export interface LakeRec3 extends Base3 { t: 'L'; h: number; d: number; k: number; c: number[]; X: number[][]; hc: 0 | 1; X4?: number[][] }
export interface ClaimRec3 extends Base3 { t: 'C'; h: 0 | 1; d: number; k: number; x: number[]; te: 0 | 1; ally: 0 | 1; tg: number }
export interface AssassinRec3 extends Base3 { t: 'A'; h: number; d: number; k: number; c: number[]; X: number[][]; m: number }

export type Rec3 = TeamRec3 | VoteRec3 | QuestRec3 | LakeRec3 | ClaimRec3 | AssassinRec3;

/**
 * v4：兩個（以上）相認紅同隊出任務（任務層級，站長的決定 1b）。fc = 實際失敗張數；nr = 隊上真正的紅；kn = 我認得的紅（含自己）；
 * need = 要幾張失敗才算失敗；x = `PAIR_FEATURES`；kc = 我的引擎（K）出不出失敗；mc = 隊友各自的引擎（D）；pin = 我這張牌（−1 = 看不出來）。
 */
export interface PairRec4 { t: 'P'; j: number; r: number; rf: number; bw: number; fc: number; nr: number; kn: number; need: number; x: number[]; kc: 0 | 1; mc: number[]; pin: -1 | 0 | 1 }

// ── 預測（擬合出來的權重 → 每個決策點的選擇；硬規則照上場的 `knightAgent.ts`） ──────────────


export const SIDE_OF = (role: string): 'good' | 'evil' => (['merlin', 'percival', 'loyal'].includes(role) ? 'good' : 'evil');

/** 一隻騎士的權重向量（特徵順序照 `imitation.ts`；v2 重擬時 v3 才有的欄 = 0）。 */
export interface KnightVectors {
  team: Partial<Record<TeamGroup, ArrayLike<number>>>;
  vote: Partial<Record<VoteGroup, ArrayLike<number>>>;
  quest?: ArrayLike<number>;
  lakeTarget: Partial<Record<LakeSide, ArrayLike<number>>>;
  lakeClaim?: ArrayLike<number>;
  assassinate?: ArrayLike<number>;
}

export function vectorsOfWeights(w: ImitationWeights): KnightVectors {
  const g = <K extends string>(m: Partial<Record<K, Record<string, number>>> | undefined, names: readonly string[]): Partial<Record<K, Float64Array>> =>
    Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, vectorOf(v as Record<string, number>, names)])) as Partial<Record<K, Float64Array>>;
  return {
    team: g(w.team, TEAM3), vote: g(w.vote, VOTE3), quest: w.quest ? vectorOf(w.quest, QUEST3) : undefined,
    lakeTarget: g(w.lakeTarget, SEAT3), lakeClaim: w.lakeClaim ? vectorOf(w.lakeClaim, CLAIM3) : undefined,
    assassinate: w.assassinate ? vectorOf(w.assassinate, SEAT3) : undefined,
  };
}

/** 抽出來的派隊決策點 → `TeamSpot3`（座位索引 0..n-1）。 */
export function spotOfRec(r: TeamRec3): TeamSpot3 {
  const ix = (s: readonly number[]): number[] => s.map((x) => x - 1);
  return {
    n: r.S.length, k: r.sz, r1: r.r === 1, S: r.S, eng: ix(r.k), prev: ix(r.pp), last: ix(r.lm), myLast: ix(r.ml),
    pairFail: r.pf.map(([a, b, c]) => [a, b, c] as const), pairSucc: r.ps.map(([a, b, c]) => [a, b, c] as const),
  };
}

/** 真人的隊在 `combosOf(n, sz)` 裡的索引（找不到 −1）。 */
export function humanCombo(r: TeamRec3): number {
  const key = r.h.map((s) => s - 1).join(',');
  return combosOf(r.S.length, r.sz).findIndex((c) => c.join(',') === key);
}

const dot = (w: ArrayLike<number>, x: ArrayLike<number>): number => { let s = 0; for (let i = 0; i < x.length; i++) if (x[i] !== 0) s += w[i] * x[i]; return s; };
const rankIdx = (z: ArrayLike<number>): number[] => Array.from(z, (v, i) => [v, i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, i]) => i);

/** 派隊：前三名（第一名 = 會派的隊）。藍方：前 5 名裡第一個不被硬規則擋下的；都被擋 → 引擎的隊（同 `residualTeam`；照抄護欄 `residualCopyBreach` 這裡還沒算進來）。 */
export function predictTeam(r: TeamRec3, w: ArrayLike<number> | undefined, spot?: TeamSpot3): number[][] {
  if (!w) return [r.k];
  const s = spot ?? spotOfRec(r);
  const prep = prepTeam(s);
  const order = rankIdx(teamScores(s, prep, w));
  const blocked = new Set(r.bm ?? []);
  const seats = (c: number): number[] => prep.combos[c].map((i) => i + 1);
  const ok = order.filter((c) => !blocked.has(c));
  const top1 = order.slice(0, 5).find((c) => !blocked.has(c));
  const first = top1 === undefined ? r.k : seats(top1);
  const rest = ok.map(seats).filter((t) => t.join(',') !== first.join(','));
  return [first, ...rest.slice(0, 2)];
}

export function predictVote(r: VoteRec3, w: ArrayLike<number> | undefined, side: 'good' | 'evil'): 0 | 1 {
  if (!w) return r.k;
  const v: 0 | 1 = dot(w, r.x) >= 0 ? 1 : 0;
  if (side === 'good' && v === 1 && r.k === 0 && r.vb === 1) return 0;
  return v;
}

export function predictQuest(r: QuestRec3, w: ArrayLike<number> | undefined): 0 | 1 {
  if (r.qf === 1 || !w) return r.k;
  return dot(w, r.x) >= 0 ? 1 : 0;
}

export function predictPick(r: LakeRec3 | AssassinRec3, w: ArrayLike<number> | undefined): number[] {
  if (!w || r.c.length === 0) return [r.k];
  return rankIdx(r.X.map((x) => dot(w, x))).slice(0, 3).map((i) => r.c[i]);
}

export function predictClaim(r: ClaimRec3, w: ArrayLike<number> | undefined, side: 'good' | 'evil'): number {
  if (side !== 'evil' || !w) return r.k;
  return dot(w, r.x) >= 0 ? 1 : 0;
}

/** 一個決策點的預測值：派隊、湖中對象 = 前幾名的清單；其他 = 一個數字。 */
export type PredValue = number | number[] | number[][];

export function predictWith(vec: KnightVectors, r: Rec3, role: string): PredValue {
  const side = SIDE_OF(role);
  switch (r.t) {
    case 'T': return predictTeam(r, vec.team[teamGroupOf(role, side)]);
    case 'V': return predictVote(r, vec.vote[`${teamGroupOf(role, side)}_${r.on ? 'on' : 'off'}` as VoteGroup], side);
    case 'Q': return predictQuest(r, vec.quest);
    case 'L': return predictPick(r, vec.lakeTarget[side]);
    case 'C': return predictClaim(r, vec.lakeClaim, side);
    case 'A': return predictPick(r, vec.assassinate)[0];
  }
}

/** 引擎（D = 百科AI、K = 騎士的開關）本身的選擇，同樣的格式。 */
export function engineValue(r: Rec3, col: 'D' | 'K'): PredValue {
  const v = col === 'D' ? r.d : r.k;
  if (r.t === 'T') return [v as number[]];
  if (r.t === 'L') return [v as number];
  return v as number;
}

// ── 評估（每隻騎士、每個動作；多欄並排；依局重抽樣的信賴區間） ──────────────

/**
 * 派隊的評估範圍（站長 2026-12-01：「派隊組合 可以從第三局後再開始評估 前兩局只要評估 1-5 & 2-5 就好 因為資訊量還不夠
 * 屬於擴展跟長分支階段」）：第 3 局起的每一次派隊，加上第 1、2 局的第 5 次（強制局）。第 1、2 局的第 1–4 次不算進派隊與「全部」，
 * 也不進派隊的錯誤分析、梅林的派隊比率與硬規則統計（派西信任照樣用每一次派隊當證據）。擬合照樣用全部的派隊點。
 */
export const TEAM_SCOPE = 'r3+_or_a5';
export const TEAM_SCOPE_NOTE = '派隊只算第 3 局起，前兩局只算第 5 次派隊';
export function teamInScope(r: { r: number; a: number }): boolean {
  return r.r >= 3 || r.a >= 5;
}

/** 每局一組計數（重抽樣用）：key → 欄 → 局 → 計數向量。 */
class Tally {
  readonly m = new Map<string, Map<string, Map<string, number[]>>>();
  add(key: string, col: string, game: string, v: readonly number[]): void {
    let a = this.m.get(key); if (!a) { a = new Map(); this.m.set(key, a); }
    let b = a.get(col); if (!b) { b = new Map(); a.set(col, b); }
    const c = b.get(game);
    if (!c) b.set(game, [...v]); else for (let i = 0; i < v.length; i++) c[i] += v[i];
  }
}

export interface RateCell { n: number; v: number | null; lo?: number | null; hi?: number | null }
export interface F1Cell { tp: number; fp: number; fn: number; f1: number | null; precision: number | null; recall: number | null; lo?: number | null; hi?: number | null }
/** 異常票 2×2：真人異常＆騎士正常、真人正常＆騎士異常、兩邊都異常、兩邊都正常。 */
export interface Confusion { humanOnly: number; knightOnly: number; both: number; neither: number }

export interface KnightEval {
  rates: Record<string, Record<string, RateCell>>;
  f1: Record<string, Record<string, F1Cell>>;
  confusion: Record<string, Record<string, Confusion>>;
  /** 異常票發生在哪裡：側＋位置 → 欄 → {真人異常, 騎士異常, 同一票都異常}。 */
  where: Record<string, Record<string, { human: number; knight: number; both: number }>>;
  merlin: Record<string, { n: number; human: number } & Record<string, number>>;
  overrides: Record<string, { spots: number; overridden: number }>;
  misses: Record<string, Record<string, number>>;
}

export interface EvalSpec {
  records: readonly Rec3[];
  meta: ReadonlyMap<number, Meta3>;
  roleOf: (j: number) => string;
  gameOf: (j: number) => string;
  include: (r: Rec3) => boolean;
  cols: readonly string[];
  predict: (col: string, r: Rec3) => PredValue | undefined;
  /** 錯誤分析用的欄（找「還是不像」的局面類型）。 */
  missCol?: string;
  bootstrap?: number;
}

const eqSeats = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && [...a].sort((x, y) => x - y).join(',') === [...b].sort((x, y) => x - y).join(',');
const SI = (name: string): number => (SEAT3 as readonly string[]).indexOf(name);
const VI = (name: string): number => (VOTE3 as readonly string[]).indexOf(name);

function mulberry(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function f1Of(tp: number, fp: number, fn: number): { f1: number | null; precision: number | null; recall: number | null } {
  const precision = tp + fp ? tp / (tp + fp) : null;
  const recall = tp + fn ? tp / (tp + fn) : null;
  const f1 = tp + fp + fn ? (2 * tp) / (2 * tp + fp + fn) : null;
  return { f1, precision, recall };
}

/** 依局重抽樣的 95% 區間。 */
function bootstrapCI(games: Map<string, number[]>, stat: (v: number[]) => number | null, B: number, seed: number): [number | null, number | null] {
  if (B <= 0 || games.size < 2) return [null, null];
  const list = [...games.values()];
  const rnd = mulberry(seed);
  const vals: number[] = [];
  const dim = list[0].length;
  for (let b = 0; b < B; b++) {
    const acc = new Array<number>(dim).fill(0);
    for (let i = 0; i < list.length; i++) { const g = list[Math.floor(rnd() * list.length)]; for (let k = 0; k < dim; k++) acc[k] += g[k]; }
    const s = stat(acc);
    if (s !== null) vals.push(s);
  }
  if (vals.length < B / 2) return [null, null];
  vals.sort((a, b) => a - b);
  const q = (p: number): number => Math.round(vals[Math.min(vals.length - 1, Math.max(0, Math.floor(p * vals.length)))] * 1000) / 1000;
  return [q(0.025), q(0.975)];
}

const r3 = (x: number | null): number | null => (x === null ? null : Math.round(x * 1000) / 1000);

/** 局面類型（錯誤分析；不含玩家、局號）。 */
function spotType(r: Rec3, role: string, human: PredValue, knight: PredValue): string {
  const side = SIDE_OF(role) === 'evil' ? '紅方' : '藍方';
  const rolez: Record<string, string> = { merlin: '梅林', percival: '派西', loyal: '忠臣', assassin: '刺客', morgana: '莫甘娜', mordred: '莫德雷德', oberon: '奧伯倫' };
  const rl = rolez[role] ?? side;
  switch (r.t) {
    case 'T': {
      const h = r.h; const k = (knight as number[][])[0] ?? [];
      const diff = h.filter((s) => !k.includes(s)).length;
      const where = r.r === 1 ? `第 1 局第 ${Math.min(r.a, 5)} 次` : r.a >= 5 ? `第 ${r.r} 局強制局` : `第 ${r.r} 局`;
      return `派隊｜${rl}｜${where}｜差 ${diff >= 2 ? '2 個以上' : '1 個'}人`;
    }
    case 'V': {
      const on = r.on === 1 || r.ld === 1;
      const hk = abnormalKind(r.on === 1, r.ld === 1, r.h === 1);
      const kk = abnormalKind(r.on === 1, r.ld === 1, knight === 1);
      const rr = r.r <= 2 ? `第 ${r.r} 局` : '第 3 局起';
      return `投票｜${rl}｜${on ? '在隊上' : '不在隊上'}｜${rr}｜真人${hk ?? '正常票'}、騎士${kk ?? '正常票'}`;
    }
    case 'Q': return `任務牌｜第 ${r.r} 局｜隊友 ${Math.min(2, r.seen)}${r.seen >= 2 ? '+' : ''}｜真人${r.h ? '失敗' : '成功'}、騎士${knight === 1 ? '失敗' : '成功'}`;
    case 'L': return `湖中對象｜${side}｜第 ${r.r} 局`;
    case 'C': return `湖中宣告｜紅方｜對象${r.te ? '是紅' : '是藍'}｜真人說${r.h ? '紅' : '藍'}`;
    case 'A': return '刺殺';
  }
}

export function evaluateKnight(spec: EvalSpec): KnightEval {
  const { records, meta, roleOf, gameOf, cols, predict } = spec;
  const B = spec.bootstrap ?? 0;
  const rates = new Tally();
  const f1t = new Tally();
  const confusion: KnightEval['confusion'] = {};
  const where: KnightEval['where'] = {};
  const merlin: KnightEval['merlin'] = {};
  const overrides: KnightEval['overrides'] = {};
  const misses: KnightEval['misses'] = {};
  const percEv = new Map<number, Record<string, Array<{ round: number; e: number }>>>();
  const ov = (key: string, hit: boolean): void => { const o = (overrides[key] ??= { spots: 0, overridden: 0 }); o.spots++; if (hit) o.overridden++; };
  const rate = (key: string, game: string, hits: Record<string, boolean>): void => { for (const c of cols) if (c in hits) rates.add(key, c, game, [1, hits[c] ? 1 : 0]); };
  const mer = (key: string, h: boolean, vals: Record<string, boolean>): void => {
    const m = (merlin[key] ??= { n: 0, human: 0 } as KnightEval['merlin'][string]);
    m.n++; m.human += h ? 1 : 0;
    for (const c of cols) if (c in vals) m[c] = (m[c] ?? 0) + (vals[c] ? 1 : 0);
  };

  for (const r of records) {
    if (!spec.include(r)) continue;
    const role = roleOf(r.j);
    const side = SIDE_OF(role);
    const game = gameOf(r.j);
    const P: Record<string, PredValue> = {};
    for (const c of cols) { const v = predict(c, r); if (v !== undefined) P[c] = v; }
    let missed = false;
    switch (r.t) {
      case 'T': {
        const scoped = teamInScope(r);
        if (scoped) {
          const top1: Record<string, boolean> = {}; const top3: Record<string, boolean> = {};
          for (const [c, v] of Object.entries(P)) { const t = v as number[][]; top1[c] = eqSeats(t[0] ?? [], r.h); top3[c] = t.some((x) => eqSeats(x, r.h)); }
          rate('team.top1', game, top1); rate('team.top3', game, top3); rate('overall', game, top1);
          rate(`team.${r.r === 1 ? `R1A${Math.min(r.a, 5)}` : r.a >= 5 ? `R${r.r}強制` : `R${r.r}`}`, game, top1);
          if (r.bm) { const hc = humanCombo(r); ov('team', hc >= 0 && r.bm.includes(hc)); }
          missed = spec.missCol !== undefined && top1[spec.missCol] === false;
        }
        if (scoped && role === 'merlin') {
          const self = r.S.findIndex((row) => row[SI('self')] === 1) + 1;
          const vis = (t: readonly number[]): boolean => t.some((s) => r.S[s - 1][SI('knownRed')] === 1);
          const rb = r.a >= 5 ? '強制局' : r.r <= 2 ? `第 ${r.r} 局` : '第 3 局起';
          mer(`梅林派隊帶自己｜${rb}`, r.h.includes(self), Object.fromEntries(Object.entries(P).map(([c, v]) => [c, ((v as number[][])[0] ?? []).includes(self)])));
          mer(`梅林派隊帶看得到的紅｜${rb}`, vis(r.h), Object.fromEntries(Object.entries(P).map(([c, v]) => [c, vis((v as number[][])[0] ?? [])])));
        }
        if (role === 'percival') {
          const m = meta.get(r.j);
          if (m && m.thumbs.length === 2) {
            const e = percEv.get(r.j) ?? {};
            (e.H ??= []).push({ round: r.r, e: trustEvidence('T', r.h, m.thumbs) });
            for (const [c, v] of Object.entries(P)) (e[c] ??= []).push({ round: r.r, e: trustEvidence('T', (v as number[][])[0] ?? [], m.thumbs) });
            percEv.set(r.j, e);
          }
        }
        break;
      }
      case 'V': {
        const hits: Record<string, boolean> = {};
        for (const [c, v] of Object.entries(P)) hits[c] = v === r.h;
        rate('vote', game, hits); rate('overall', game, hits);
        const sideKey = side === 'evil' ? 'red' : 'blue';
        const on = r.on === 1 || r.ld === 1;
        const hk = abnormalKind(r.on === 1, r.ld === 1, r.h === 1) !== null;
        const loc = `${sideKey}｜${on ? '在隊上' : '不在隊上'}`;
        rate(`vote.${loc}`, game, hits);
        const place = `${sideKey}｜${on ? '內黑' : '外白'}｜${r.r === 1 ? `第 1 局第 ${r.a} 次` : r.r === 2 ? '第 2 局' : `第 ${r.r} 局${r.a >= 4 ? '（第 4 次）' : ''}`}`;
        for (const [c, v] of Object.entries(P)) {
          const kk = abnormalKind(r.on === 1, r.ld === 1, v === 1) !== null;
          const cf = ((confusion[loc] ??= {})[c] ??= { humanOnly: 0, knightOnly: 0, both: 0, neither: 0 });
          if (hk && kk) cf.both++; else if (hk) cf.humanOnly++; else if (kk) cf.knightOnly++; else cf.neither++;
          f1t.add(`abn.${sideKey}`, c, game, [hk && kk ? 1 : 0, !hk && kk ? 1 : 0, hk && !kk ? 1 : 0]);
          if (hk || kk) { const w = ((where[place] ??= {})[c] ??= { human: 0, knight: 0, both: 0 }); if (hk) w.human++; if (kk) w.knight++; if (hk && kk) w.both++; }
        }
        if (side === 'good' && r.h === 1 && r.k === 0) ov('vote', r.vb === 1);
        missed = spec.missCol !== undefined && hits[spec.missCol] === false;
        if (role === 'merlin') {
          const dirty = r.x[VI('teamKnownRed')] > 0;
          mer(`梅林投票｜${on ? '在隊上' : '不在隊上'}｜${dirty ? '隊上有看得到的紅' : '隊上沒有看得到的紅'}｜贊成`, r.h === 1, Object.fromEntries(Object.entries(P).map(([c, v]) => [c, v === 1])));
        }
        if (role === 'percival') {
          const m = meta.get(r.j);
          if (m && m.thumbs.length === 2) {
            const e = percEv.get(r.j) ?? {};
            (e.H ??= []).push({ round: r.r, e: trustEvidence('V', r.team, m.thumbs, r.h === 1) });
            for (const [c, v] of Object.entries(P)) (e[c] ??= []).push({ round: r.r, e: trustEvidence('V', r.team, m.thumbs, v === 1) });
            percEv.set(r.j, e);
          }
        }
        break;
      }
      case 'Q': {
        const hits: Record<string, boolean> = {};
        for (const [c, v] of Object.entries(P)) hits[c] = v === r.h;
        rate('quest', game, hits); rate('overall', game, hits);
        rate(`quest.R${r.r}`, game, hits);
        rate(`quest.隊友${Math.min(2, r.seen)}${r.seen >= 2 ? '+' : ''}`, game, hits);
        rate(`quest.比分${r.bw}比${r.rf}`, game, hits);
        ov('quest', r.qf === 1 && r.h !== r.k);
        missed = spec.missCol !== undefined && hits[spec.missCol] === false;
        break;
      }
      case 'L': {
        const top1: Record<string, boolean> = {}; const top3: Record<string, boolean> = {};
        for (const [c, v] of Object.entries(P)) { const t = v as number[]; top1[c] = t[0] === r.h; top3[c] = t.includes(r.h); }
        rate('lake.top1', game, top1); rate('lake.top3', game, top3); rate('overall', game, top1);
        rate(`lake.${side === 'evil' ? 'red' : 'blue'}`, game, top1);
        missed = spec.missCol !== undefined && top1[spec.missCol] === false;
        if (role === 'merlin') {
          const vis = (s: number): boolean => r.X[r.c.indexOf(s)]?.[SI('knownRed')] === 1;
          mer('梅林湖看得到的紅', vis(r.h), Object.fromEntries(Object.entries(P).map(([c, v]) => [c, vis((v as number[])[0])])));
        }
        break;
      }
      case 'C': {
        if (side === 'evil') {
          const hits: Record<string, boolean> = {};
          for (const [c, v] of Object.entries(P)) hits[c] = v === r.h;
          rate('claimRed', game, hits); rate('overall', game, hits);
          missed = spec.missCol !== undefined && hits[spec.missCol] === false;
        }
        if (role === 'merlin') mer('梅林湖中說謊', r.h !== r.te, Object.fromEntries(Object.entries(P).map(([c, v]) => [c, v !== r.te && v !== -1])));
        break;
      }
      case 'A': {
        // 刺殺紀錄只有三藍的局才有（`fidelityExtract.ts`；站長 2026-12-01：刺殺只評三藍局）。
        const hits: Record<string, boolean> = {};
        for (const [c, v] of Object.entries(P)) hits[c] = v === r.h;
        rate('assassin', game, hits);
        missed = spec.missCol !== undefined && hits[spec.missCol] === false;
        break;
      }
    }
    if (missed && spec.missCol) {
      const key = spotType(r, role, r.h, P[spec.missCol]);
      const kind = key.split('｜')[0];
      (misses[kind] ??= {})[key] = (misses[kind][key] ?? 0) + 1;
    }
  }

  // 派西信任：每局結束時信同一根、整場最後信的那根、有沒有換過。
  for (const [j, e] of percEv) {
    const game = gameOf(j);
    const H = trustPath(e.H ?? []);
    const last = (p: number[]): number => [...p].reverse().find((x) => x !== 0) ?? 0;
    for (const c of cols) {
      if (!e[c]) continue;
      const p = trustPath(e[c]);
      for (let i = 0; i < 5; i++) if (H[i] !== 0) rates.add('percival.round', c, game, [1, p[i] === H[i] ? 1 : 0]);
      if (last(H) !== 0) rates.add('percival.game', c, game, [1, last(p) === last(H) ? 1 : 0]);
      rates.add('percival.switch', c, game, [1, (firstSwitch(p) > 0) === (firstSwitch(H) > 0) ? 1 : 0]);
    }
  }

  const out: KnightEval = { rates: {}, f1: {}, confusion, where, merlin, overrides, misses };
  let seed = 1;
  for (const [key, byCol] of rates.m) {
    out.rates[key] = {};
    for (const [c, games] of byCol) {
      let n = 0; let h = 0;
      for (const v of games.values()) { n += v[0]; h += v[1]; }
      const cell: RateCell = { n, v: n ? r3(h / n) : null };
      if (B > 0 && /^(overall|quest|team\.top1|team\.top3|vote|lake\.top1|lake\.top3|claimRed|assassin|percival\.round)$/.test(key)) {
        [cell.lo, cell.hi] = bootstrapCI(games, (v) => (v[0] ? v[1] / v[0] : null), B, seed++);
      }
      out.rates[key][c] = cell;
    }
  }
  for (const [key, byCol] of f1t.m) {
    out.f1[key] = {};
    for (const [c, games] of byCol) {
      let tp = 0; let fp = 0; let fn = 0;
      for (const v of games.values()) { tp += v[0]; fp += v[1]; fn += v[2]; }
      const s = f1Of(tp, fp, fn);
      const cell: F1Cell = { tp, fp, fn, f1: r3(s.f1), precision: r3(s.precision), recall: r3(s.recall) };
      if (B > 0) [cell.lo, cell.hi] = bootstrapCI(games, (v) => f1Of(v[0], v[1], v[2]).f1, B, seed++);
      out.f1[key][c] = cell;
    }
  }
  return out;
}
