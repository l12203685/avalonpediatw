/**
 * 刺殺模型的訓練（從 `scripts/assassinModel.ts` 原封不動搬出來，讓腳本、量測與測試共用同一份）。
 * 條件邏輯回歸：P(c = 梅林) ∝ exp(w · x_c)，候選 = 一局的藍方座位；說明見那支腳本的開頭。
 */
import {
  ASSASSIN_FEATURE_NAMES,
  assassinCandidateFeatures,
  type AssassinModelWeights,
} from './AssassinModel';
import { buildReplayObservation, seatId } from '../benchmark/replayObservation';
import { campOf, type ReplayGame } from '../benchmark/sheetsReplay';

// ── Data ───────────────────────────────────────────────────────

export function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export interface Example {
  game: ReplayGame;
  assassinSeat: number;
  merlinSeat: number;
  humanSeat: number;
  /** Candidate ids (good seats), seat order. */
  candidates: string[];
  /** rows[i] = features of candidates[i]. */
  rows: number[][];
  /** Index of Merlin in `candidates`. */
  label: number;
  bucket: number;
}

export function buildExample(game: ReplayGame): Example | null {
  if (game.assassinTargetSeat === undefined) return null;
  const assassinSeat = game.seatRoles.indexOf('assassin') + 1;
  const merlinSeat = game.seatRoles.indexOf('merlin') + 1;
  if (assassinSeat === 0 || merlinSeat === 0) return null;
  const obs = buildReplayObservation(game, assassinSeat, { kind: 'assassination' });
  const candidates = game.seatRoles
    .map((r, i) => ({ r, id: seatId(i + 1) }))
    .filter(({ r }) => campOf(r) === 'good')
    .map(({ id }) => id);
  const rows = candidates.map((id) => assassinCandidateFeatures(obs, id));
  return {
    game,
    assassinSeat,
    merlinSeat,
    humanSeat: game.assassinTargetSeat,
    candidates,
    rows,
    label: candidates.indexOf(seatId(merlinSeat)),
    bucket: fnv1a(`assassin|${game.id}`) % 100,
  };
}

// ── Model ──────────────────────────────────────────────────────

export interface Standardiser {
  mean: number[];
  std: number[];
}

export function fitStandardiser(examples: readonly Example[]): Standardiser {
  const d = ASSASSIN_FEATURE_NAMES.length;
  const mean = new Array<number>(d).fill(0);
  const std = new Array<number>(d).fill(0);
  let n = 0;
  for (const ex of examples) for (const row of ex.rows) {
    n++;
    for (let j = 0; j < d; j++) mean[j] += row[j];
  }
  for (let j = 0; j < d; j++) mean[j] /= Math.max(1, n);
  for (const ex of examples) for (const row of ex.rows) {
    for (let j = 0; j < d; j++) std[j] += (row[j] - mean[j]) ** 2;
  }
  for (let j = 0; j < d; j++) {
    std[j] = Math.sqrt(std[j] / Math.max(1, n - 1));
    if (!(std[j] > 1e-9)) std[j] = 1;
  }
  return { mean, std };
}

export function standardise(ex: Example, s: Standardiser): number[][] {
  return ex.rows.map((row) => row.map((v, j) => (v - s.mean[j]) / s.std[j]));
}

export function softmax(scores: readonly number[]): number[] {
  const max = Math.max(...scores);
  const exps = scores.map((v) => Math.exp(v - max));
  const z = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / z);
}

export function dot(w: readonly number[], x: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < w.length; i++) s += w[i] * x[i];
  return s;
}

/** Conditional logit by full-batch Adam. Returns standardised-scale weights. */
export function train(xs: readonly number[][][], labels: readonly number[], l2: number, iters: number): number[] {
  const d = ASSASSIN_FEATURE_NAMES.length;
  const n = xs.length;
  const w = new Array<number>(d).fill(0);
  const m = new Array<number>(d).fill(0);
  const v = new Array<number>(d).fill(0);
  const lr = 0.05, b1 = 0.9, b2 = 0.999, eps = 1e-8;
  for (let t = 1; t <= iters; t++) {
    const grad = new Array<number>(d).fill(0);
    for (let g = 0; g < n; g++) {
      const rows = xs[g];
      const p = softmax(rows.map((row) => dot(w, row)));
      const y = labels[g];
      for (let c = 0; c < rows.length; c++) {
        const coef = (c === y ? 1 : 0) - p[c];
        for (let j = 0; j < d; j++) grad[j] -= coef * rows[c][j];
      }
    }
    for (let j = 0; j < d; j++) {
      const gj = grad[j] / n + l2 * w[j];
      m[j] = b1 * m[j] + (1 - b1) * gj;
      v[j] = b2 * v[j] + (1 - b2) * gj * gj;
      const mh = m[j] / (1 - b1 ** t);
      const vh = v[j] / (1 - b2 ** t);
      w[j] -= (lr * mh) / (Math.sqrt(vh) + eps);
    }
  }
  return w;
}

export interface Eval {
  n: number;
  hits: number;
  top2: number;
  /** Mean log P(Merlin). */
  logLik: number;
  wilson: { rate: number; low: number; high: number };
}

export function wilson(k: number, n: number): { rate: number; low: number; high: number } {
  if (n === 0) return { rate: 0, low: 0, high: 0 };
  const z = 1.959964;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return { rate: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

export function evaluate(w: readonly number[], xs: readonly number[][][], labels: readonly number[]): Eval {
  let hits = 0, top2 = 0, logLik = 0;
  for (let g = 0; g < xs.length; g++) {
    const scores = xs[g].map((row) => dot(w, row));
    const p = softmax(scores);
    const y = labels[g];
    logLik += Math.log(Math.max(p[y], 1e-12));
    const order = scores.map((s, i) => ({ s, i })).sort((a, b) => b.s - a.s || a.i - b.i);
    if (order[0].i === y) hits++;
    if (order[0].i === y || order[1]?.i === y) top2++;
  }
  const n = xs.length;
  return { n, hits, top2, logLik: n === 0 ? 0 : logLik / n, wilson: wilson(hits, n) };
}

// ── 整套擬合（挑 λ → 訓練 → 換回原始尺度） ─────────────────────

export const L2_GRID: readonly number[] = [0.001, 0.003, 0.01, 0.03, 0.1, 0.3, 1];

export interface CvRow { l2: number; logLik: number; hit: number }

/** λ 用訓練局的 k 折交叉驗證挑（折 = 局 id 雜湊；平均對數概似最高的那個，同分取格點裡前面的）。 */
export function chooseL2(
  trainSet: readonly Example[], xTrain: readonly number[][][], yTrain: readonly number[],
  folds: number, iters: number, onRow?: (row: CvRow) => void,
): { l2: number; cv: CvRow[] } {
  const cv: CvRow[] = [];
  let best = { l2: L2_GRID[0], logLik: Number.NEGATIVE_INFINITY };
  for (const lam of L2_GRID) {
    let ll = 0, hits = 0, n = 0;
    for (let f = 0; f < folds; f++) {
      const foldOf = (e: Example): number => fnv1a(`fold|${e.game.id}`) % folds;
      const trIdx: number[] = [];
      const vaIdx: number[] = [];
      trainSet.forEach((e, i) => (foldOf(e) === f ? vaIdx : trIdx).push(i));
      const w = train(trIdx.map((i) => xTrain[i]), trIdx.map((i) => yTrain[i]), lam, iters);
      const ev = evaluate(w, vaIdx.map((i) => xTrain[i]), vaIdx.map((i) => yTrain[i]));
      ll += ev.logLik * ev.n;
      hits += ev.hits;
      n += ev.n;
    }
    const row = { l2: lam, logLik: ll / n, hit: hits / n };
    cv.push(row);
    onRow?.(row);
    if (row.logLik > best.logLik) best = { l2: lam, logLik: row.logLik };
  }
  return { l2: best.l2, cv };
}

export interface AssassinFit {
  scaler: Standardiser;
  /** 標準化尺度的權重。 */
  w: number[];
  /** 原始尺度的權重（標準化折進去；softmax 裡常數項會消掉），6 位小數——寫進權重檔的就是這組。 */
  weights: number[];
  l2: number;
  cv: CvRow[];
}

/** 一組訓練局 → 權重。`l2: 'auto'` 用 `chooseL2`。決定性：同樣的局、同樣的順序，輸出逐位元相同。 */
export function fitAssassinWeights(
  trainSet: readonly Example[],
  opts: { l2: number | 'auto'; folds: number; iters: number; onCvRow?: (row: CvRow) => void },
): AssassinFit {
  const scaler = fitStandardiser(trainSet);
  const xTrain = trainSet.map((e) => standardise(e, scaler));
  const yTrain = trainSet.map((e) => e.label);
  let l2 = typeof opts.l2 === 'number' ? opts.l2 : 0.01;
  let cv: CvRow[] = [];
  if (opts.l2 === 'auto') ({ l2, cv } = chooseL2(trainSet, xTrain, yTrain, opts.folds, opts.iters, opts.onCvRow));
  const w = train(xTrain, yTrain, l2, opts.iters);
  const weights = w.map((wj, j) => Number((wj / scaler.std[j]).toFixed(6)));
  return { scaler, w, weights, l2, cv };
}

/** 產生權重檔（`assassinModelWeights.ts`；總庫版是 `assassinModelWeights.gamedb.ts`、匯出名 `ASSASSIN_MODEL_WEIGHTS_GAMEDB`）。 */
export function renderAssassinWeightsTs(model: AssassinModelWeights, exportName = 'ASSASSIN_MODEL_WEIGHTS', extraHeader: readonly string[] = []): string {
  return [
    '/**',
    ' * 刺殺模型權重 — 由 `scripts/assassinModel.ts --write` 產生，請勿手改。',
    ` * ${model.version}`,
    ...(extraHeader.length ? extraHeader.map((line) => ` * ${line}`) : [' * 測試集刺中率等數字見 docs/ai/strength_benchmark.md。']),
    ' */',
    "import type { AssassinModelWeights } from './AssassinModel';",
    '',
    `export const ${exportName}: AssassinModelWeights = {`,
    `  version: ${JSON.stringify(model.version)},`,
    '  features: [',
    ...model.features.map((f) => `    ${JSON.stringify(f)},`),
    '  ],',
    '  weights: [',
    ...model.weights.map((x, i) => `    ${x}, // ${model.features[i]}`),
    '  ],',
    '};',
    '',
  ].join('\n');
}
