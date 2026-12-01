/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * AI騎士 像不像（v3），第 2 步：擬合（全體 → 每位玩家）與逐動作評估。第 1 步 `fidelityExtract.ts`。
 *
 *   cd packages/server && npx tsx scripts/knights/fidelityFit.ts --in DIR/extract3.json --out DIR --mode time|daily
 *        [--summary ../../docs/ai/gap/knight_fidelity_v3.json] [--write-knights] [--only 玩家ID]
 *
 * 擬合（`imitationFit.ts`，L-BFGS）：每一種決策、每個角色群組，先用所有入選玩家擬合部分的全部決策點擬合「全體」（收縮到 0），
 * 再擬合每位玩家自己的那一層（收縮到全體；λ 在擬合部分裡再切出最新的 20% 的局來挑）。投票再挑一個截距平移讓「異常票」
 * 的 F1 最高（整體一致度最多掉 0.5 個百分點），和 v2 同一個做法。
 *
 * --mode time   時間切分（前 70% 的局擬合、後 30% 測試，同一局所有座位在同一邊）：百科AI（D）、騎士開關（K）、
 *               v2（同一份資料、同一個切分重擬 v2 的做法）、v3、v3 只有全體那一層（V3pool）並排，附依局重抽樣的 95% 區間。
 * --mode daily  每天的評估：5 份交叉（依局分份）——每一份用另外 4 份擬合、預測這一份，所以每個決策點都是「沒看過的局」（V3，主數字）；
 *               另外用全部資料擬合後再評同樣的點（V3in，看過答案的，只當參考）；以及百科AI（D）當基準。
 *               有 --profiles-oos 時再加一欄 NEW：repo 裡騎士現在的權重，評擬合之後才進資料庫的新局（純樣本外）。
 * --write-knights  用全部資料擬合 v3，權重寫進 `community-bots/_knights/<id>/profile.json` 的 `imitation`（v2 `residual` 留著當退路）。
 *                  再給 --v4-full DIR/v4_full.json（`scripts/knights/ml/fit_v4.py --mode full`）：每人那一層寫進 profile 的 `imitation4`、
 *                  全體那一份寫進 `src/arena/knightModel4.json`（--adopt vote,team,lake,pair = 上場換成 v4 的動作；沒給照現在的）。
 * --v4 FILE|DIR    v4 的評估欄：time = `v4_time.json`（多 V4pool、V4 兩欄）；daily = 有 v4_fold0..4.json、v4_full.json 的資料夾
 *                  （V3 = 現在上場的模型：--adopt／knightModel4.json 換成 v4 的動作用 v4；V3base = 只有 v3）。
 *
 * --team-train all|scope  v3 派隊的擬合資料：all（預設）= 每一次派隊；scope = 只用評估範圍裡的派隊（`teamInScope`）。
 *
 * 派隊的評估範圍（站長 2026-12-01）：第 3 局起的每一次派隊，加上第 1、2 局的第 5 次（`fidelityV3.ts` 的 `teamInScope`）；
 * 第 1、2 局的第 1–4 次不算進「派隊」「前三名」與「全部」。
 *
 * 私人輸出（DIR，含玩家 ID、逐點的錯誤清單）：fidelity3_<mode>.json、PRIVATE_*.md。公開彙總（--summary）：只有一致度與匿名的局面類型。
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  CLAIM3, QUEST3, SEAT3, TEAM3, VOTE3, V2_LEN, IMITATION_VERSION, type ImitationWeights,
} from '../../src/arena/imitation';
import { TEAM_GROUPS, VOTE_GROUPS, teamGroupOf, type TeamGroup, type VoteGroup } from '../../src/arena/residual';
import { fitChoice3, fitLogistic3, fitTeam3, logLik, teamRow, type CRow, type LRow, type TRow } from '../../src/arena/imitationFit';
import { teamScores } from '../../src/arena/imitation';
import {
  SIDE_OF, TEAM_SCOPE, TEAM_SCOPE_NOTE, engineValue, evaluateKnight, humanCombo, predictWith, spotOfRec, teamInScope, vectorsOfWeights,
  type Job3, type KnightEval, type KnightVectors, type Meta3, type PredValue, type Rec3, type VoteRec3,
} from '../../src/arena/fidelityV3';
import { abnormalKind } from '../../src/arena/fidelityMetrics';
import { predictWith4, type Action4, type V4Spec } from '../../src/arena/fidelityV4';
import { IMITATION4_VERSION, POOLED_MODEL4, pairClass, validateImitation4, type Imitation4Layer, type Model4 } from '../../src/arena/imitation4';
import type { PairRec4 } from '../../src/arena/fidelityV3';
import { validateProfile, type BotProfile } from '../../src/arena/profile';
import { formatKnightProfile, knightFolderId } from '../../src/arena/styleKnights';
import { isInside } from '../../src/ai/benchmark/playerAgreement';

const SERVER = path.resolve(__dirname, '..', '..');
const REPO = path.resolve(SERVER, '..', '..');
const KNIGHTS_DIR = path.join(REPO, 'community-bots', '_knights');

interface Args {
  inFile?: string; out?: string; mode: 'time' | 'daily'; summary?: string; writeKnights: boolean; only: string[];
  bootstrap: number; profilesOos: boolean; fitState?: string; maxIter: number; resummarize: boolean;
  /** v4（`scripts/knights/ml/fit_v4.py` 的輸出）：time = 一個檔；daily = 資料夾（v4_fold0..4.json ＋ v4_full.json）；--write-knights = v4_full.json。 */
  v4?: string;
  /** --write-knights 用的 v4（用全部資料擬合的 v4_full.json）。 */
  v4Full?: string;
  /** 上場換成 v4 的動作（--write-knights 寫進 knightModel4.json；daily 沒給時照 repo 的 knightModel4.json）。 */
  adopt?: Action4[];
  /** v3 派隊的擬合資料：all = 每一次派隊；scope = 只用評估範圍裡的。 */
  teamTrain: 'all' | 'scope';
}

function parseArgs(argv: string[]): Args {
  const a: Args = { mode: 'time', writeKnights: false, only: [], bootstrap: 300, profilesOos: false, maxIter: 150, resummarize: false, teamTrain: 'all' };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = (): string => { const v = argv[++i]; if (v === undefined) throw new Error(`${k} needs a value`); return v; };
    switch (k) {
      case '--in': a.inFile = path.resolve(next()); break;
      case '--out': a.out = path.resolve(next()); break;
      case '--mode': { const m = next(); if (m !== 'time' && m !== 'daily') throw new Error('--mode time|daily'); a.mode = m; break; }
      case '--summary': a.summary = path.resolve(next()); break;
      case '--write-knights': a.writeKnights = true; break;
      case '--only': a.only.push(next()); break;
      case '--bootstrap': a.bootstrap = Number.parseInt(next(), 10); break;
      case '--profiles-oos': a.profilesOos = true; break;
      case '--fit-state': a.fitState = path.resolve(next()); break;
      case '--max-iter': a.maxIter = Number.parseInt(next(), 10); break;
      case '--resummarize': a.resummarize = true; break;
      case '--v4': a.v4 = path.resolve(next()); break;
      case '--v4-full': a.v4Full = path.resolve(next()); break;
      case '--adopt': a.adopt = next().split(',').filter(Boolean) as Action4[]; break;
      case '--team-train': { const m = next(); if (m !== 'all' && m !== 'scope') throw new Error('--team-train all|scope'); a.teamTrain = m; break; }
      case '--help': case '-h': console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]); process.exit(0); break;
      default: throw new Error(`unknown argument ${k}`);
    }
  }
  return a;
}

interface Extract {
  players: Array<{ id: string; games: number; strong: boolean; knight: boolean }>;
  jobs: Job3[];
  records: Array<Rec3 | Meta3 | PairRec4>;
  cutoff: { firstTestGame: string | null; firstTestDate: string | null; games: number; testGames: number };
}

type Kind = 'team' | 'vote' | 'quest' | 'lakeTarget' | 'lakeClaim' | 'assassinate';
const KINDS: readonly Kind[] = ['team', 'vote', 'quest', 'lakeTarget', 'lakeClaim', 'assassinate'];
const DIM: Record<Kind, number> = { team: TEAM3.length, vote: VOTE3.length, quest: QUEST3.length, lakeTarget: SEAT3.length, lakeClaim: CLAIM3.length, assassinate: SEAT3.length };
const LOSS: Record<Kind, 'team' | 'logistic' | 'choice'> = { team: 'team', vote: 'logistic', quest: 'logistic', lakeTarget: 'choice', lakeClaim: 'logistic', assassinate: 'choice' };

/** v2 重擬時能動的欄（v2 的特徵 = v3 特徵的前綴）。 */
const V2_ACTIVE: Record<Kind, boolean[]> = {
  team: TEAM3.map((_, i) => i < V2_LEN.seat || (i >= SEAT3.length && i < SEAT3.length + V2_LEN.teamExtra)),
  vote: VOTE3.map((_, i) => i < V2_LEN.vote),
  quest: QUEST3.map((_, i) => i < V2_LEN.quest),
  lakeTarget: SEAT3.map((_, i) => i < V2_LEN.seat),
  lakeClaim: CLAIM3.map((_, i) => i < V2_LEN.claim),
  assassinate: SEAT3.map((_, i) => i < V2_LEN.seat),
};

interface Sample { r: Rec3; player: number; game: string; ord: number; key: string; kind: Kind; row: LRow | CRow | TRow }

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) { h ^= input.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** 一筆決策點屬於哪一種、哪一組（紅方任務牌：照引擎的局面不學；湖中宣告只學紅方）。 */
function kindGroup(r: Rec3, role: string): [Kind, string] | null {
  const side = SIDE_OF(role);
  switch (r.t) {
    case 'T': return ['team', teamGroupOf(role, side)];
    case 'V': return ['vote', `${teamGroupOf(role, side)}_${r.on ? 'on' : 'off'}`];
    case 'Q': return r.qf ? null : ['quest', 'all'];
    case 'L': return ['lakeTarget', side];
    case 'C': return side === 'evil' ? ['lakeClaim', 'all'] : null;
    case 'A': return ['assassinate', 'all'];
  }
}

function buildSamples(ex: Extract, recs: readonly Rec3[], roleOf: (j: number) => string, teamTrain: 'all' | 'scope' = 'all'): Sample[] {
  const out: Sample[] = [];
  for (const r of recs) {
    if (teamTrain === 'scope' && r.t === 'T' && !teamInScope(r)) continue;
    const kg = kindGroup(r, roleOf(r.j));
    if (!kg) continue;
    const job = ex.jobs[r.j];
    let row: LRow | CRow | TRow;
    if (r.t === 'T') { const y = humanCombo(r); if (y < 0) continue; row = teamRow(spotOfRec(r), y); }
    else if (r.t === 'L' || r.t === 'A') { const y = r.c.indexOf(r.h); if (y < 0) continue; row = { X: r.X, y }; }
    else row = { x: r.x, y: r.h as 0 | 1 };
    out.push({ r, player: job.p, game: job.g, ord: job.ord, key: `${kg[0]}|${kg[1]}`, kind: kg[0], row });
  }
  return out;
}

interface Recipe { name: string; v2: boolean; popCap: number; lambdas: number[]; select: 'loglik-time' | 'hits-half'; maxIter: number }
interface Model { pop: Map<string, Float64Array>; per: Map<number, Map<string, Float64Array>>; lambda: Record<Kind, number>; shift: Record<string, number> }

function fitRows(kind: Kind, rows: Array<LRow | CRow | TRow>, prior: Float64Array | undefined, lambda: number, recipe: Recipe): Float64Array {
  const o = { lambda, prior, active: recipe.v2 ? V2_ACTIVE[kind] : undefined, maxIter: recipe.maxIter };
  switch (LOSS[kind]) {
    case 'team': return fitTeam3(rows as TRow[], o);
    case 'logistic': return fitLogistic3(rows as LRow[], DIM[kind], o);
    case 'choice': return fitChoice3(rows as CRow[], DIM[kind], o);
  }
}

function subsample<T>(xs: readonly T[], cap: number, salt: string): T[] {
  if (xs.length <= cap) return [...xs];
  return xs.map((x, i) => [fnv1a(`${salt}|${i}`), x] as const).sort((a, b) => a[0] - b[0]).slice(0, cap).map(([, x]) => x);
}

function groupBy<T>(xs: readonly T[], f: (x: T) => string | number): Map<string | number, T[]> {
  const m = new Map<string | number, T[]>();
  for (const x of xs) { const k = f(x); const l = m.get(k); if (l) l.push(x); else m.set(k, [x]); }
  return m;
}

/** 一個決策點用這組權重的第一名是不是真人的選擇（v2 的 λ 選擇用）。 */
function hit(kind: Kind, row: LRow | CRow | TRow, beta: Float64Array): number {
  const argmax = (z: ArrayLike<number>): number => { let b = 0; for (let i = 1; i < z.length; i++) if (z[i] > z[b]) b = i; return b; };
  if (LOSS[kind] === 'logistic') {
    const r = row as LRow;
    let z = 0;
    for (let i = 0; i < beta.length; i++) if (r.x[i] !== 0) z += beta[i] * r.x[i];
    return (z >= 0 ? 1 : 0) === r.y ? 1 : 0;
  }
  if (LOSS[kind] === 'choice') {
    const r = row as CRow;
    return argmax(r.X.map((x) => { let v = 0; for (let i = 0; i < beta.length; i++) if (x[i] !== 0) v += beta[i] * x[i]; return v; })) === r.y ? 1 : 0;
  }
  const r = row as TRow;
  return argmax(teamScores(r.spot, r.prep, beta)) === r.y ? 1 : 0;
}

function fitModel(train: readonly Sample[], players: readonly number[], recipe: Recipe, fixed?: Record<Kind, number>): Model {
  const byKey = groupBy(train, (s) => s.key) as Map<string, Sample[]>;
  const fitPop = (subset: Map<string, Sample[]>): Map<string, Float64Array> => {
    const pop = new Map<string, Float64Array>();
    for (const [key, list] of subset) {
      const kind = list[0].kind;
      const use = Number.isFinite(recipe.popCap) ? subsample(list, recipe.popCap, key) : list;
      pop.set(key, fitRows(kind, use.map((s) => s.row), undefined, 1, recipe));
    }
    return pop;
  };
  const fitPer = (subset: Map<string, Sample[]>, pop: Map<string, Float64Array>, lambda: Record<Kind, number>): Map<number, Map<string, Float64Array>> => {
    const per = new Map<number, Map<string, Float64Array>>();
    for (const p of players) per.set(p, new Map());
    for (const [key, list] of subset) {
      const kind = list[0].kind;
      const lam = lambda[kind] * (kind === 'assassinate' ? 5 : 1);
      const mine = groupBy(list, (s) => s.player);
      for (const p of players) {
        const own = mine.get(p) ?? [];
        per.get(p)!.set(key, own.length ? fitRows(kind, own.map((s) => s.row), pop.get(key)!, lam, recipe) : pop.get(key)!);
      }
    }
    return per;
  };
  let lambda: Record<Kind, number> = fixed ?? Object.fromEntries(KINDS.map((k) => [k, recipe.lambdas[Math.floor(recipe.lambdas.length / 2)]])) as Record<Kind, number>;
  if (!fixed && recipe.lambdas.length > 1) {
    // 在擬合部分裡再切：v3 = 最新 20% 的局當驗證、比 log-likelihood；v2 = 依局號對半、比命中數（同 v2）。
    const ords = [...new Set(train.map((s) => s.ord))].sort((x, y) => x - y);
    const cutOrd = ords[Math.floor(ords.length * 0.8)] ?? Infinity;
    const isVal = (s: Sample): boolean => (recipe.select === 'loglik-time' ? s.ord >= cutOrd : ((fnv1a(`lambda|${s.game}`) >>> 13) & 1) === 1);
    const tr = new Map<string, Sample[]>();
    const va = new Map<string, Sample[]>();
    for (const [key, list] of byKey) { tr.set(key, list.filter((s) => !isVal(s))); va.set(key, list.filter(isVal)); }
    for (const [key, list] of tr) if (!list.length) { tr.delete(key); }
    const pop = fitPop(tr);
    const score: Record<string, number[]> = {};
    recipe.lambdas.forEach((lam, li) => {
      const per = fitPer(tr, pop, Object.fromEntries(KINDS.map((k) => [k, lam])) as Record<Kind, number>);
      for (const [key, list] of va) {
        const kind = key.split('|')[0] as Kind;
        score[kind] ??= recipe.lambdas.map(() => 0);
        for (const s of list) {
          const beta = per.get(s.player)?.get(key) ?? pop.get(key);
          if (!beta) continue;
          score[kind][li] += recipe.select === 'loglik-time' ? logLik(LOSS[kind], [s.row], beta) : hit(kind, s.row, beta);
        }
      }
    });
    lambda = { ...lambda };
    for (const [kind, sc] of Object.entries(score)) {
      let best = 0;
      sc.forEach((v, i) => { if (v >= sc[best]) best = i; });
      lambda[kind as Kind] = recipe.lambdas[best];
    }
    console.error(`  [${recipe.name}] λ ${JSON.stringify(lambda)}`);
  }
  const pop = fitPop(byKey);
  const model: Model = { pop, per: fitPer(byKey, pop, lambda), lambda, shift: {} };
  model.shift = calibrateAbnormal(model, train, 0.005);
  return model;
}

/**
 * 每一組投票權重的截距再平移 δ：在擬合部分挑「異常票」F1 最高的 δ，整體投票一致度最多只能比 δ = 0 低 `slack`（同 v2）。
 * 平移直接加進 `bias`（第 0 欄，恆為 1），上場時不用另外處理。
 */
function calibrateAbnormal(model: Model, fit: readonly Sample[], slack: number): Record<string, number> {
  const out: Record<string, number> = {};
  const byKey = new Map<string, Array<{ z: number; r: VoteRec3 }>>();
  for (const s of fit) {
    if (s.r.t !== 'V') continue;
    const beta = model.per.get(s.player)?.get(s.key) ?? model.pop.get(s.key);
    if (!beta) continue;
    let z = 0;
    for (let i = 0; i < beta.length; i++) if (s.r.x[i] !== 0) z += beta[i] * s.r.x[i];
    const l = byKey.get(s.key) ?? [];
    l.push({ z, r: s.r });
    byKey.set(s.key, l);
  }
  const grid = Array.from({ length: 25 }, (_, i) => (i - 12) * 0.25);
  for (const [key, list] of byKey) {
    const score = (delta: number): { acc: number; f1: number } => {
      let h = 0; let tp = 0; let fp = 0; let fn = 0;
      for (const { z, r } of list) {
        const pred = z + delta >= 0 ? 1 : 0;
        if (pred === r.h) h++;
        const pa = abnormalKind(r.on === 1, r.ld === 1, pred === 1) !== null;
        const ha = abnormalKind(r.on === 1, r.ld === 1, r.h === 1) !== null;
        if (pa && ha) tp++; else if (pa) fp++; else if (ha) fn++;
      }
      return { acc: h / list.length, f1: tp ? (2 * tp) / (2 * tp + fp + fn) : 0 };
    };
    const base = score(0);
    let best = 0; let bestF1 = base.f1;
    for (const d of grid) { const sc = score(d); if (sc.acc >= base.acc - slack && sc.f1 > bestF1 + 1e-9) { best = d; bestF1 = sc.f1; } }
    out[key] = best;
    if (best !== 0) {
      const shiftAll = (b: Float64Array): void => { b[0] += best; };
      const pop = model.pop.get(key);
      const seen = new Set<Float64Array>();
      for (const per of model.per.values()) { const b = per.get(key); if (b && !seen.has(b)) { seen.add(b); shiftAll(b); } }
      if (pop && !seen.has(pop)) shiftAll(pop);
    }
  }
  return out;
}

function vectorsFor(model: Model, player: number, poolOnly = false): KnightVectors {
  const get = (key: string): Float64Array | undefined => (poolOnly ? undefined : model.per.get(player)?.get(key)) ?? model.pop.get(key);
  const v: KnightVectors = { team: {}, vote: {}, lakeTarget: {} };
  for (const g of TEAM_GROUPS) { const b = get(`team|${g}`); if (b) v.team[g] = b; }
  for (const g of VOTE_GROUPS) { const b = get(`vote|${g}`); if (b) v.vote[g] = b; }
  v.quest = get('quest|all');
  for (const s of ['good', 'evil'] as const) { const b = get(`lakeTarget|${s}`); if (b) v.lakeTarget[s] = b; }
  v.lakeClaim = get('lakeClaim|all');
  v.assassinate = get('assassinate|all');
  return v;
}

function weightsOf(model: Model, player: number): ImitationWeights {
  const w: ImitationWeights = { version: IMITATION_VERSION };
  const obj = (names: readonly string[], b: Float64Array): Record<string, number> => {
    const o: Record<string, number> = {};
    names.forEach((n, i) => { const v = Math.round(b[i] * 1000) / 1000; if (v !== 0) o[n] = Math.max(-50, Math.min(50, v)); });
    return o;
  };
  const get = (key: string): Float64Array | undefined => model.per.get(player)?.get(key) ?? model.pop.get(key);
  for (const g of TEAM_GROUPS) { const b = get(`team|${g}`); if (b) (w.team ??= {})[g as TeamGroup] = obj(TEAM3, b); }
  for (const g of VOTE_GROUPS) { const b = get(`vote|${g}`); if (b) (w.vote ??= {})[g as VoteGroup] = obj(VOTE3, b); }
  const q = get('quest|all'); if (q) w.quest = obj(QUEST3, q);
  for (const s of ['good', 'evil'] as const) { const b = get(`lakeTarget|${s}`); if (b) (w.lakeTarget ??= {})[s] = obj(SEAT3, b); }
  const c = get('lakeClaim|all'); if (c) w.lakeClaim = obj(CLAIM3, c);
  const a = get('assassinate|all'); if (a) w.assassinate = obj(SEAT3, a);
  return w;
}

// ── 報表 ───────────────────────────────────────────────────

const pct = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`);
const ci = (c: { lo?: number | null; hi?: number | null }): string => (c.lo === undefined || c.lo === null ? '' : ` (${(c.lo * 100).toFixed(0)}–${((c.hi ?? 0) * 100).toFixed(0)})`);

const RATE_ROWS: Array<[string, string]> = [
  ['overall', '全部（各動作合計）'], ['quest', '1 任務牌（紅方）'], ['team.top1', '2 派隊（完全一樣）'], ['team.top3', '└ 派隊前三名命中'],
  ['vote', '3 投票（全部）'], ['lake.top1', '4 湖中對象'], ['lake.top3', '└ 湖中對象前三名'], ['claimRed', '└ 湖中宣告（紅方）'],
  ['assassin', '5 刺殺（只算三藍局，弱訊號）'], ['percival.round', '6 派西信任（每局結束時信同一根）'], ['percival.game', '└ 派西整場最後信的那根'], ['percival.switch', '└ 派西有沒有換過'],
];

export function formatKnight(name: string, e: KnightEval, cols: readonly string[], label: string): string {
  const out: string[] = [`#### ${name}（${label}）`, '', `| 動作 | 決策點 | ${cols.join(' | ')} |`, `|---|---|${cols.map(() => '---').join('|')}|`];
  const row = (key: string, lab: string): void => {
    const r = e.rates[key];
    if (!r) return;
    const n = Math.max(...Object.values(r).map((c) => c.n));
    out.push(`| ${lab} | ${n} | ${cols.map((c) => (r[c] ? `${pct(r[c].v)}${ci(r[c])}` : '—')).join(' | ')} |`);
  };
  for (const [k, l] of RATE_ROWS) row(k, l);
  for (const side of ['red', 'blue'] as const) {
    const f = e.f1[`abn.${side}`];
    if (!f) continue;
    out.push(`| 異常票 F1（${side === 'red' ? '紅方' : '藍方'}） | ${(Object.values(f)[0]?.tp ?? 0) + (Object.values(f)[0]?.fn ?? 0)} 張真人異常票 | ${cols.map((c) => (f[c] ? `${f[c].f1?.toFixed(2) ?? '—'}${f[c].lo !== undefined && f[c].lo !== null ? ` (${f[c].lo!.toFixed(2)}–${f[c].hi!.toFixed(2)})` : ''}` : '—')).join(' | ')} |`);
  }
  const sub = Object.keys(e.rates).filter((k) => /^(quest\.|team\.R|vote\.|lake\.(red|blue))/.test(k)).sort();
  for (const k of sub) row(k, `└ ${k}`);
  out.push('', '異常票 2×2（真人異常＆騎士正常／真人正常＆騎士異常／都異常／都正常）', '', `| 位置 | ${cols.join(' | ')} |`, `|---|${cols.map(() => '---').join('|')}|`);
  for (const [loc, byCol] of Object.entries(e.confusion).sort()) {
    out.push(`| ${loc} | ${cols.map((c) => (byCol[c] ? `${byCol[c].humanOnly}／${byCol[c].knightOnly}／${byCol[c].both}／${byCol[c].neither}` : '—')).join(' | ')} |`);
  }
  out.push('', '硬規則擋下真人實際動作（模型怎麼學都追不到的部分）', '');
  for (const [k, o] of Object.entries(e.overrides)) out.push(`- ${k}：${o.overridden}／${o.spots}`);
  if (Object.keys(e.merlin).length) {
    out.push('', '梅林（比率：真人／各欄）', '', `| 項目 | 決策點 | 真人 | ${cols.join(' | ')} |`, `|---|---|---|${cols.map(() => '---').join('|')}|`);
    for (const [k, m] of Object.entries(e.merlin).sort()) out.push(`| ${k} | ${m.n} | ${pct(m.human / m.n)} | ${cols.map((c) => (m[c] === undefined ? '—' : pct(m[c] / m.n))).join(' | ')} |`);
  }
  const topMiss = Object.entries(e.misses).flatMap(([, m]) => Object.entries(m)).sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (topMiss.length) { out.push('', '還是不像的局面（次數最多的）', ''); for (const [k, n] of topMiss) out.push(`- ${k}：${n} 次`); }
  return out.join('\n');
}

/** 公開彙總用：一隻騎士一列（只有一致度、樣本數、匿名的局面類型）。 */
function publicRow(e: KnightEval, cols: readonly string[]): Record<string, unknown> {
  // 細項只放主要的欄（百科、v2、v3），檔案才不會太大；完整的在私人輸出。
  const main = cols.filter((c) => c === 'D' || c === 'V2' || c === 'V3' || c === 'V3base' || c === 'V4');
  const pick = (key: string, use: readonly string[]): Record<string, unknown> | undefined => {
    const r = e.rates[key];
    if (!r) return undefined;
    return Object.fromEntries(use.filter((c) => r[c]).map((c) => [c, { n: r[c].n, v: r[c].v, ...(r[c].lo !== undefined && r[c].lo !== null ? { lo: r[c].lo, hi: r[c].hi } : {}) }]));
  };
  const rates: Record<string, unknown> = {};
  for (const [k] of RATE_ROWS) { const p = pick(k, cols); if (p) rates[k] = p; }
  for (const k of Object.keys(e.rates).sort()) if (/^(quest\.|team\.R|vote\.|lake\.(red|blue))/.test(k)) rates[k] = pick(k, main);
  const f1 = Object.fromEntries(Object.entries(e.f1).map(([k, byCol]) => [k, Object.fromEntries(cols.filter((c) => byCol[c]).map((c) => [c, { f1: byCol[c].f1, precision: byCol[c].precision, recall: byCol[c].recall, humanAbn: byCol[c].tp + byCol[c].fn, ...(byCol[c].lo !== undefined && byCol[c].lo !== null ? { lo: byCol[c].lo, hi: byCol[c].hi } : {}) }]))]));
  const confusion = Object.fromEntries(Object.entries(e.confusion).map(([k, byCol]) => [k, Object.fromEntries(cols.filter((c) => byCol[c]).map((c) => [c, byCol[c]]))]));
  const where = Object.fromEntries(Object.entries(e.where)
    .sort((a, b) => (b[1].V3?.human ?? 0) - (a[1].V3?.human ?? 0)).slice(0, 12)
    .map(([k, byCol]) => [k, Object.fromEntries(main.filter((c) => byCol[c]).map((c) => [c, byCol[c]]))]));
  // 梅林：只放「比率和本人差多少」（各項平均絕對差，決策點 ≥ 5 的項目），不放本人自己的比率。
  const ms = Object.values(e.merlin).filter((m) => m.n >= 5);
  const merlinGap = ms.length ? Object.fromEntries(cols.filter((c) => ms.every((m) => m[c] !== undefined)).map((c) => [c, Math.round((1000 * ms.reduce((t, m) => t + Math.abs(m[c] - m.human) / m.n, 0)) / ms.length) / 1000])) : {};
  const misses = Object.entries(e.misses).flatMap(([, m]) => Object.entries(m)).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([type, n]) => ({ type, n }));
  return { rates, f1, confusion, where, overrides: e.overrides, merlinGap, misses };
}

/** 逐點的錯誤（私人：局號、座位、真人做了什麼、騎士做了什麼）。 */
function privateMisses(name: string, recs: readonly Rec3[], ex: Extract, roleOf: (j: number) => string, predict: (r: Rec3) => PredValue | undefined, include: (r: Rec3) => boolean): string[] {
  const out: string[] = [];
  const show = (v: PredValue | undefined): string => (v === undefined ? '—' : Array.isArray(v) ? (Array.isArray(v[0]) ? (v as number[][]).map((t) => t.join('')).join(' / ') : (v as number[]).join(' / ')) : String(v));
  for (const r of recs) {
    if (!include(r)) continue;
    if (r.t === 'T' && !teamInScope(r)) continue;
    const p = predict(r);
    if (p === undefined) continue;
    const human = r.t === 'T' ? r.h : r.h;
    let same: boolean;
    if (r.t === 'T') same = ((p as number[][])[0] ?? []).join(',') === r.h.join(',');
    else if (r.t === 'L') same = (p as number[])[0] === r.h;
    else if (r.t === 'C' && SIDE_OF(roleOf(r.j)) !== 'evil') continue;
    else same = p === r.h;
    if (same) continue;
    const job = ex.jobs[r.j];
    const a = 'a' in r ? `第 ${r.a} 次` : '';
    out.push(`| ${name} | ${job.g} | ${job.s}家 | ${roleOf(r.j)} | ${r.t} | 第 ${r.r} 局${a} | ${Array.isArray(human) ? human.join('') : human} | ${show(p)} |`);
  }
  return out;
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  if (!a.inFile || !a.out) throw new Error('--in and --out are required');
  const outDir = a.out;
  if (isInside(a.out, REPO)) throw new Error(`--out must be outside the repo (${REPO})`);
  fs.mkdirSync(a.out, { recursive: true });
  const t0 = Date.now();
  const ex = JSON.parse(fs.readFileSync(a.inFile, 'utf8')) as Extract;
  const meta = new Map<number, Meta3>();
  const recs: Rec3[] = [];
  const pairs: PairRec4[] = [];
  for (const r of ex.records) { if (r.t === 'M') meta.set(r.j, r); else if (r.t === 'P') pairs.push(r); else recs.push(r); }
  const pairOf = new Map(pairs.map((r) => [`${r.j}|${r.r}`, r]));
  const ALL4: ReadonlySet<Action4> = new Set(['vote', 'team', 'lake', 'pair']);
  const loadV4 = (file: string): Model4 & { players: Record<string, Imitation4Layer> } => JSON.parse(fs.readFileSync(file, 'utf8')) as Model4 & { players: Record<string, Imitation4Layer> };
  const spec4 = (m: Model4 & { players: Record<string, Imitation4Layer> }, p: number, v3: KnightVectors, withPlayer: boolean, use: ReadonlySet<Action4>): V4Spec =>
    ({ model: m, layer: m.players[ex.players[p].id] ?? null, withPlayer, use, v3, pairOf });
  const adoptRepo = new Set((Object.entries(POOLED_MODEL4.adopt) as Array<[Action4, boolean]>).filter(([, on]) => on).map(([k]) => k));
  const adopt: ReadonlySet<Action4> = a.adopt ? new Set(a.adopt) : adoptRepo;
  const pairStats: Record<string, { n: number; hit: Record<string, number> }> = {};
  ex.records = [];
  const roleOf = (j: number): string => meta.get(j)?.role ?? 'loyal';
  const gameOf = (j: number): string => ex.jobs[j].g;
  const allPlayers = ex.players.map((_, i) => i);
  const only = new Set(a.only);
  const players = allPlayers.filter((i) => !only.size || only.has(ex.players[i].id));
  const samples = a.resummarize ? [] : buildSamples(ex, recs, roleOf, a.teamTrain);
  const recsOf = groupBy(recs, (r) => ex.jobs[r.j].p) as Map<number, Rec3[]>;
  console.error(`records ${recs.length}, samples ${samples.length}, players ${players.length} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);

  const V3: Recipe = { name: 'v3', v2: false, popCap: Infinity, lambdas: [1, 4, 16, 64, 256, 1024], select: 'loglik-time', maxIter: a.maxIter };
  const V2: Recipe = { name: 'v2', v2: true, popCap: 3000, lambdas: [8, 32, 128, 512], select: 'hits-half', maxIter: a.maxIter };
  const results: Record<string, KnightEval> = {};
  const misses: string[] = [];
  let cols: string[] = [];
  let label = '';
  let lambdaV3: Record<Kind, number> | undefined;
  let fullModel: Model | undefined;

  if (a.resummarize) {
    // 只重寫公開彙總（用上一次的私人結果，不重新擬合）。
    const prev = JSON.parse(fs.readFileSync(path.join(a.out, `fidelity3_${a.mode}.json`), 'utf8')) as { cols: string[]; label: string; lambda: Record<Kind, number>; results: Record<string, KnightEval> };
    cols = prev.cols; label = prev.label; lambdaV3 = prev.lambda; Object.assign(results, prev.results);
  } else if (a.mode === 'time') {
    const m4 = a.v4 ? loadV4(a.v4) : undefined;
    cols = m4 ? ['D', 'K', 'V2', 'V3pool', 'V3', 'V4pool', 'V4'] : ['D', 'K', 'V2', 'V3pool', 'V3'];
    label = `時間切分：${ex.cutoff.firstTestDate} 以前的局擬合、之後的局測試`;
    const isTest = (j: number): boolean => ex.jobs[j].time === 1;
    const train = samples.filter((s) => !isTest(s.r.j));
    const m2 = fitModel(train, allPlayers, V2);
    console.error(`  v2 fitted (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    const m3 = fitModel(train, allPlayers, V3);
    lambdaV3 = m3.lambda;
    console.error(`  v3 fitted (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    for (const p of players) {
      const vec: Record<string, KnightVectors> = { V2: vectorsFor(m2, p), V3: vectorsFor(m3, p), V3pool: vectorsFor(m3, p, true) };
      const s4 = m4 ? { V4: spec4(m4, p, vec.V3, true, ALL4), V4pool: spec4(m4, p, vec.V3pool, false, ALL4) } : undefined;
      const predict = (c: string, r: Rec3): PredValue | undefined => {
        if (c === 'D' || c === 'K') return engineValue(r, c);
        if (c === 'V4' || c === 'V4pool') return predictWith4(s4![c], r, roleOf(r.j));
        return predictWith(vec[c], r, roleOf(r.j));
      };
      const include = (r: Rec3): boolean => isTest(r.j);
      const missCol = m4 ? 'V4' : 'V3';
      results[ex.players[p].id] = evaluateKnight({ records: recsOf.get(p) ?? [], meta, roleOf, gameOf, include, cols, predict, missCol, bootstrap: a.bootstrap });
      misses.push(...privateMisses(ex.players[p].id, recsOf.get(p) ?? [], ex, roleOf, (r) => predict(missCol, r), include));
    }
    if (m4) tallyPairs(pairs, (r) => ex.jobs[r.j].time === 1, () => m4);
  } else {
    const v4dir = a.v4;
    const live = v4dir !== undefined && adopt.size > 0;
    cols = live ? ['D', 'V3', 'V3base', 'V3in'] : ['D', 'V3', 'V3in'];
    label = live
      ? `每個決策點都用「沒看過那一局」的模型預測（依局分 5 份交叉）。V3 = 現在上場的模型（${[...adopt].join('、')} 用 v4，其他用 v3）；V3base = 只有 v3；V3in = 用全部資料擬合後再評（看過答案，只當參考）`
      : '每個決策點都用「沒看過那一局」的模型預測（依局分 5 份交叉）；V3in = 用全部資料擬合後再評（看過答案，只當參考）';
    const oof = new Map<Rec3, PredValue>();
    const oofBase = new Map<Rec3, PredValue>();
    for (let f = 0; f < 5; f++) {
      const train = samples.filter((s) => ex.jobs[s.r.j].fold !== f);
      const m = fitModel(train, allPlayers, V3, lambdaV3);
      lambdaV3 ??= m.lambda;
      const m4 = live ? loadV4(path.join(v4dir!, `v4_fold${f}.json`)) : undefined;
      for (const p of players) {
        const vec = vectorsFor(m, p);
        const s4 = m4 ? spec4(m4, p, vec, true, adopt) : undefined;
        for (const r of recsOf.get(p) ?? []) {
          if (ex.jobs[r.j].fold !== f) continue;
          const base = predictWith(vec, r, roleOf(r.j));
          oofBase.set(r, base);
          oof.set(r, s4 ? predictWith4(s4, r, roleOf(r.j)) : base);
        }
      }
      if (m4) tallyPairs(pairs, (r) => ex.jobs[r.j].fold === f, () => m4);
      console.error(`  fold ${f} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    }
    fullModel = fitModel(samples, allPlayers, V3, lambdaV3);
    const full4 = live ? loadV4(path.join(v4dir!, 'v4_full.json')) : undefined;
    let oos: Map<number, { vec: KnightVectors; after: number; layer?: Imitation4Layer }> | undefined;
    if (a.profilesOos && a.fitState && fs.existsSync(a.fitState)) {
      // 純樣本外：repo 裡騎士現在的權重，只評擬合之後才進資料庫的局。
      const state = JSON.parse(fs.readFileSync(a.fitState, 'utf8')) as { fitThroughOrd: number };
      oos = new Map<number, { vec: KnightVectors; after: number; layer?: Imitation4Layer }>();
      for (const p of players) {
        const file = path.join(KNIGHTS_DIR, knightFolderId(ex.players[p].id, 1), 'profile.json');
        if (!fs.existsSync(file)) continue;
        const prof = JSON.parse(fs.readFileSync(file, 'utf8')) as BotProfile;
        if (prof.imitation) oos.set(p, { vec: vectorsOfWeights(prof.imitation), after: state.fitThroughOrd, layer: prof.imitation4 });
      }
      if ([...oos.values()].length) cols.push('NEW');
    }
    for (const p of players) {
      const vec = vectorsFor(fullModel, p);
      const o = oos?.get(p);
      const sIn = full4 ? spec4(full4, p, vec, true, adopt) : undefined;
      const predict = (c: string, r: Rec3): PredValue | undefined => {
        if (c === 'D') return engineValue(r, 'D');
        if (c === 'V3') return oof.get(r) ?? predictWith(vec, r, roleOf(r.j));
        if (c === 'V3base') return oofBase.get(r) ?? predictWith(vec, r, roleOf(r.j));
        if (c === 'V3in') return sIn ? predictWith4(sIn, r, roleOf(r.j)) : predictWith(vec, r, roleOf(r.j));
        if (c === 'NEW') {
          if (!o || ex.jobs[r.j].ord <= o.after) return undefined;
          return o.layer && adoptRepo.size
            ? predictWith4({ model: POOLED_MODEL4, layer: o.layer, withPlayer: true, use: adoptRepo, v3: o.vec, pairOf }, r, roleOf(r.j))
            : predictWith(o.vec, r, roleOf(r.j));
        }
        return undefined;
      };
      results[ex.players[p].id] = evaluateKnight({ records: recsOf.get(p) ?? [], meta, roleOf, gameOf, include: () => true, cols, predict, missCol: 'V3', bootstrap: a.bootstrap });
      misses.push(...privateMisses(ex.players[p].id, recsOf.get(p) ?? [], ex, roleOf, (r) => predict('V3', r), () => true));
    }
  }
  console.error(`evaluated (${((Date.now() - t0) / 1000).toFixed(0)}s)`);

  /**
   * 相認紅同隊（任務層級、沒人聽牌、隊上的紅都互相認得）：這一隊出了幾張失敗（0／1／全部）猜得對不對。
   * 引擎 = 每個紅各自照引擎；v4 = 任務層級模型（「剛好一張」時誰出照引擎，所以那時的張數 = 引擎的張數）。
   */
  function tallyPairs(list: readonly PairRec4[], include: (r: PairRec4) => boolean, model: () => Model4): void {
    const seen = new Set<string>();
    const cls = (c: number, kn: number): number => (c === 0 ? 0 : c >= kn ? 2 : c === 1 ? 1 : -1);
    for (const r of list) {
      if (!include(r) || r.rf >= 2 || r.bw >= 2 || r.nr !== r.kn) continue;
      const key = `${ex.jobs[r.j].g}|${r.r}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const human = cls(r.fc, r.kn);
      if (human < 0) continue;
      const eng = cls(r.kc + r.mc.reduce((t, v) => t + v, 0), r.kn);
      const pc = pairClass(model(), r.x);
      const v4 = pc === 1 ? eng : pc;
      for (const bucket of ['all', r.kn >= 3 ? '3+' : '2', `R${r.r}`]) {
        const t = (pairStats[bucket] ??= { n: 0, hit: { engine: 0, v4: 0, human0: 0, human1: 0, human2: 0 } });
        t.n++;
        if (eng === human) t.hit.engine++;
        if (v4 === human) t.hit.v4++;
        t.hit[`human${human}`]++;
      }
    }
  }

  // 私人輸出。
  if (!a.resummarize) writePrivate();
  function writePrivate(): void {
  const tables = players.filter((p) => results[ex.players[p].id]).map((p) => formatKnight(ex.players[p].id, results[ex.players[p].id], cols, label));
  fs.writeFileSync(path.join(outDir, `PRIVATE_fidelity3_${a.mode}.md`), `# AI騎士 像不像 v3（私人：含玩家 ID）\n\n${label}\n\n${TEAM_SCOPE_NOTE}（第 1、2 局的第 1–4 次不算進派隊與「全部」）。\n\n欄：${cols.join('、')}\n\n${tables.join('\n\n')}\n`);
  fs.writeFileSync(path.join(outDir, `PRIVATE_misses_${a.mode}.md`), `# 逐點的不一樣（私人）\n\n| 騎士 | 局號 | 座位 | 角色 | 動作 | 局面 | 真人 | 騎士（前三名） |\n|---|---|---|---|---|---|---|---|\n${misses.join('\n')}\n`);
  fs.writeFileSync(path.join(outDir, `fidelity3_${a.mode}.json`), JSON.stringify({ cols, label, teamScope: TEAM_SCOPE, teamTrain: a.teamTrain, lambda: lambdaV3, cutoff: ex.cutoff, pairStats, results }, null, 1));
  }

  if (a.summary) {
    const knights = players.filter((p) => results[ex.players[p].id]).map((p) => ({
      knight: `AI騎士_${ex.players[p].id}`, games: ex.players[p].games, ...publicRow(results[ex.players[p].id], cols),
    }));
    let history: unknown[] = [];
    if (a.mode === 'daily' && fs.existsSync(a.summary)) {
      try { history = (JSON.parse(fs.readFileSync(a.summary, 'utf8')) as { history?: unknown[] }).history ?? []; } catch { history = []; }
    }
    const today = new Date().toISOString().slice(0, 10);
    const head = (k: { knight: string; rates: Record<string, Record<string, { v: number | null }> | undefined>; f1: Record<string, Record<string, { f1: number | null }>> }): Record<string, number | null> => ({
      overall: k.rates.overall?.V3?.v ?? null, quest: k.rates.quest?.V3?.v ?? null, teamTop1: k.rates['team.top1']?.V3?.v ?? null, teamTop3: k.rates['team.top3']?.V3?.v ?? null,
      vote: k.rates.vote?.V3?.v ?? null, abnRed: k.f1['abn.red']?.V3?.f1 ?? null, abnBlue: k.f1['abn.blue']?.V3?.f1 ?? null,
      lake: k.rates['lake.top1']?.V3?.v ?? null, claimRed: k.rates.claimRed?.V3?.v ?? null, baseline: k.rates.overall?.D?.v ?? null,
    });
    if (a.mode === 'daily') {
      history = history.filter((h) => (h as { date: string }).date !== today);
      history.push({ date: today, teamScope: TEAM_SCOPE, knights: Object.fromEntries(knights.map((k) => [k.knight, head(k as never)])) });
      history = history.slice(-120);
    }
    const summary = {
      // schema 2（2026-12-01）：派隊（team.*）與「全部」只算評估範圍裡的派隊（`teamScope`）；欄位名稱不變。
      // history 裡沒有 teamScope 的日子是舊的算法（每一次派隊都算），網站的走勢不會把兩種接在一起。
      schema: 2,
      teamScope: TEAM_SCOPE,
      teamScopeNote: TEAM_SCOPE_NOTE,
      assassinScope: 'three-blue',
      generatedAt: new Date().toISOString(),
      mode: a.mode,
      method: a.mode === 'daily'
        ? '每位玩家真實牌局的每一個決策點重播一次（只給那個座位當時知道的東西），看 AI騎士 會不會做一樣的事。主數字 V3 = 依局分 5 份交叉，每個決策點都用「沒看過那一局」的模型預測；V3in = 用全部資料擬合後再評同樣的點（看過答案，偏高，只當參考）；D = AI騎士_百科（基準）；NEW = repo 裡騎士現在的權重評擬合之後才進來的新局（純樣本外）。硬規則（A0／A1、藍方的引擎閘門）照上場一樣套在模型之後。派隊（完全一樣、前三名）與「全部」裡的派隊只算第 3 局起的每一次派隊，加上第 1、2 局的第 5 次（前兩局的第 1–4 次資訊還不夠，不評）；刺殺只算三藍局。'
        : `時間切分（${ex.cutoff.firstTestDate} 以前的局擬合、之後的局測試；同一局所有座位在同一邊）。D = 百科AI、K = 騎士的開關、V2 = 殘差層（同一份資料重擬）、V3pool = 只有全體那一層、V3 = 全體 ＋ 他自己那一層。括號 = 依局重抽樣的 95% 區間。派隊只算第 3 局起的每一次派隊，加上第 1、2 局的第 5 次；刺殺只算三藍局。`,
      cols, lambda: lambdaV3, cutoff: a.mode === 'time' ? ex.cutoff : undefined,
      ...(Object.keys(pairStats).length ? { pairMissions: pairStats } : {}),
      knights,
      ...(a.mode === 'daily' ? { history } : {}),
    };
    fs.writeFileSync(a.summary, `${JSON.stringify(summary)}\n`);
    console.error(`wrote ${a.summary}`);
  }

  if (a.writeKnights && !a.resummarize) {
    const model = fullModel ?? fitModel(samples, allPlayers, V3, lambdaV3);
    // v4：全體那一份 → src/arena/knightModel4.json（所有騎士共用；adopt = 上場換成 v4 的動作），每人那一層 → profile 的 imitation4。
    const full4 = a.v4Full ? loadV4(a.v4Full) : undefined;
    if (full4) {
      const on: ReadonlySet<Action4> = adopt;
      const pooled: Model4 = {
        version: IMITATION4_VERSION, adopt: { vote: on.has('vote'), team: on.has('team'), lake: on.has('lake'), pair: on.has('pair') },
        vote: { trees: full4.vote.trees, shift: full4.vote.shift }, team: { trees: full4.team.trees, stage2: full4.team.stage2 },
        lake: { trees: full4.lake.trees, phi: full4.lake.phi }, pair: { w: full4.pair.w },
      };
      fs.writeFileSync(path.join(SERVER, 'src', 'arena', 'knightModel4.json'), `${JSON.stringify(pooled)}\n`);
      console.error(`wrote knightModel4.json (adopt ${[...on].join(',') || 'none'})`);
    }
    let wrote = 0;
    for (const p of players) {
      const id = ex.players[p].id;
      const folder = knightFolderId(id, 1);
      const file = path.join(KNIGHTS_DIR, folder, 'profile.json');
      if (!fs.existsSync(file)) continue;
      const base = JSON.parse(fs.readFileSync(file, 'utf8')) as BotProfile;
      const prof: BotProfile = { ...base, schema: 2, imitation: weightsOf(model, p) };
      delete prof.imitation4;
      if (full4) {
        const layer = full4.players[id];
        if (layer) {
          const errs: string[] = [];
          const v = validateImitation4({ ...layer, version: IMITATION4_VERSION }, errs);
          if (!v) throw new Error(`${id}: ${errs.join('; ')}`);
          prof.imitation4 = v;
        }
      }
      const v = validateProfile(prof, folder, { house: true });
      if (!v.ok) throw new Error(`${id}: ${v.errors.join('; ')}`);
      fs.writeFileSync(file, formatKnightProfile(v.profile!));
      wrote++;
    }
    const maxOrd = Math.max(...ex.jobs.map((j) => j.ord));
    const last = ex.jobs.find((j) => j.ord === maxOrd);
    if (a.fitState) fs.writeFileSync(a.fitState, `${JSON.stringify({ fittedAt: new Date().toISOString(), fitThroughOrd: maxOrd, fitThroughDate: last?.date ?? null, lambda: model.lambda }, null, 1)}\n`);
    console.error(`wrote v3 imitation weights into ${wrote} knights`);
  }
  console.error(`done (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}

if (require.main === module) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
