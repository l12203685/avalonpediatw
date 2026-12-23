/**
 * 以策略為本的投票概似（資訊流研究原型 (a)，2026-11-04；docs/ai/infl_research.md）。
 *
 * P(j 在第 t 次提議的票 | 世界 w, INFL_t) = Σ_角色 P(角色 | w) · σ(β_角色 · x(j, t, w))，x 見 `voteFeatures.ts`。
 * 角色在一個世界裡是一起決定的（一局固定）：同一個人所有的票用同一個角色，紅方四個角色是一個排列（24 種），
 * 梅林是觀察者以外的藍方之一，梅林看不到的紅＝那個排列裡的莫德雷德。所以世界的票概似是
 *   Π_藍 L_藍(b) × (1 / (24·|B|)) Σ_d [ Σ_{d = 莫德雷德的排列} Π_紅 L_角色(r) ] × [ Σ_m L_梅林(m | d) / L_藍(m) ]，
 * 一個世界只要幾千次加法（基本特徵的內積快取在 (提議, 座位, 湖結果)）。觀察者是梅林時，梅林不在別人裡、d 就是他看不到的那個紅。
 */
import type { ReplayGame } from '../benchmark/sheetsReplay';
import { campOf } from '../benchmark/sheetsReplay';
import { fitLogisticRegression, dot, sigmoid } from './logistic';
import { FEATURE_NAMES, FlowFeatures, N_BASE, N_EXTRA, RED_CLASSES, ROLE_CLASSES, roleClassOf, type RoleClass } from './voteFeatures';
import { bitOf, popcount, type Flow } from './flow';

export const P_CLIP = 0.005;

export interface PolicyModel {
  /** β 每個角色類別：前 N_BASE 個對基本特徵、後 N_EXTRA 個對角色私訊特徵。 */
  beta: Record<RoleClass, Float64Array>;
  residual: boolean;
  useBayesView: boolean;
}

/** 一局的真相世界（紅方座位遮罩）與每個座位的角色類別。 */
export function truthOf(game: ReplayGame, flow: Flow): { w: number; cls: RoleClass[]; mordredBit: number } {
  let w = 0;
  let mordredBit = 0;
  game.seatRoles.forEach((r, k) => {
    if (campOf(r) === 'evil') w |= bitOf(flow, flow.ids[k]);
    if (r === 'mordred') mordredBit = bitOf(flow, flow.ids[k]);
  });
  return { w, cls: game.seatRoles.map(roleClassOf), mordredBit };
}

export interface TrainingSet {
  xs: Record<RoleClass, Float32Array[]>;
  ys: Record<RoleClass, number[]>;
  /** 每個樣本來自第幾局（`items` 的索引；交叉擬合分折用）。 */
  game: Record<RoleClass, number[]>;
}

/** 訓練樣本：每一局每一張可信的票，用真相世界算特徵。 */
export function collectTraining(items: readonly { game: ReplayGame; features: FlowFeatures }[]): TrainingSet {
  const xs = Object.fromEntries(ROLE_CLASSES.map((c) => [c, [] as Float32Array[]])) as Record<RoleClass, Float32Array[]>;
  const ys = Object.fromEntries(ROLE_CLASSES.map((c) => [c, [] as number[]])) as Record<RoleClass, number[]>;
  const gameOf = Object.fromEntries(ROLE_CLASSES.map((c) => [c, [] as number[]])) as Record<RoleClass, number[]>;
  items.forEach(({ game, features }, gi) => {
    const flow = features.flow;
    const truth = truthOf(game, flow);
    flow.votes.forEach((v, i) => {
      if (!features.reliable(i)) return;
      flow.ids.forEach((j, k) => {
        const vote = v.votes[j];
        if (vote === undefined) return;
        const cls = truth.cls[k];
        xs[cls].push(Float32Array.from(features.full(i, j, truth.w, cls, truth.mordredBit)));
        ys[cls].push(vote ? 1 : 0);
        gameOf[cls].push(gi);
      });
    });
  });
  return { xs, ys, game: gameOf };
}

/** 模型用到的特徵欄（1 = 用）：沒有殘差就拿掉「隊上有沒有紅」，沒有貝氏視角就拿掉 b* 欄。 */
export function featureColumns(opts: { residual: boolean; useBayesView: boolean }): Uint8Array {
  const cols = new Uint8Array(N_BASE + N_EXTRA).fill(1);
  FEATURE_NAMES.forEach((name, k) => {
    if (!opts.residual && (name === 'hasRed' || name === 'on×hasRed')) cols[k] = 0;
    if (!opts.useBayesView && /^b[A-Z]|×bLogit/.test(name)) cols[k] = 0;
  });
  return cols;
}

export function fitPolicyModel(
  train: TrainingSet,
  opts: { residual: boolean; useBayesView: boolean; lambda?: number; include?: (index: number) => boolean },
): PolicyModel {
  const beta = {} as Record<RoleClass, Float64Array>;
  const cols = featureColumns(opts);
  for (const c of ROLE_CLASSES) {
    const keep = opts.include ? train.xs[c].map((_, n) => opts.include!(train.game[c][n])) : null;
    const xs = keep ? train.xs[c].filter((_, n) => keep[n]) : train.xs[c];
    const ys = keep ? train.ys[c].filter((_, n) => keep[n]) : train.ys[c];
    beta[c] = fitLogisticRegression(xs, ys, { lambda: opts.lambda ?? 2, iters: 15, cols });
  }
  return { beta, residual: opts.residual, useBayesView: opts.useBayesView };
}

export function policyVoteProb(m: PolicyModel, cls: RoleClass, x: ArrayLike<number>, approve: boolean): number {
  const p = Math.min(1 - P_CLIP, Math.max(P_CLIP, sigmoid(dot(m.beta[cls], x))));
  return approve ? p : 1 - p;
}

function logSumExp(xs: ArrayLike<number>, n = xs.length): number {
  let mx = -Infinity;
  for (let k = 0; k < n; k++) if (xs[k] > mx) mx = xs[k];
  if (!Number.isFinite(mx)) return mx;
  let s = 0;
  for (let k = 0; k < n; k++) s += Math.exp(xs[k] - mx);
  return mx + Math.log(s);
}

const readers = new WeakMap<FlowFeatures, Map<PolicyModel, PolicyVoteReader>>();

/**
 * 這份資訊流特徵、這個模型的讀者（2026-12-02）：同一局的每個觀察者共用，算過的票跟著留下來
 * （以前每次後驗都開一個新的，十個視角各算一次同樣的票）。`shorterOf` = 同一局較短的資訊流（前 `upTo` 次提議一樣），新開的讀者接著它算。
 */
export function readerFor(model: PolicyModel, features: FlowFeatures, shorterOf?: (ff: FlowFeatures) => { parent: FlowFeatures; upTo: number } | null): PolicyVoteReader {
  let byModel = readers.get(features);
  if (!byModel) { byModel = new Map(); readers.set(features, byModel); }
  let r = byModel.get(model);
  if (!r) {
    r = new PolicyVoteReader(model, features);
    const from = shorterOf?.(features);
    const shorter = from ? readers.get(from.parent)?.get(model) : undefined;
    if (from && shorter) r.adoptFrom(shorter, from.upTo);
    byModel.set(model, r);
  }
  return r;
}

/** 三個角色排到三個人的六種排列。 */
const PERMS3: readonly (readonly number[])[] = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

/** 一次提議、一個座位（j 湖到的結果固定）：七類內積，和這張票在每一種情況下的 log 機率（NaN = 還沒算）。 */
interface VoteCell { dots: Float64Array; logs: Float64Array }
/** `VoteCell.logs` 的位置：四個紅角色 ×（隊上隊友 0／1／2+）×（這隊能不能失敗）、藍 ×（隊上有沒有紅）、梅林 ×（看不看得到紅）×（有沒有紅）。 */
const BLUE_AT = 24;
const MERLIN_AT = 26;
const CELL_LOGS = 30;

/** `RED_CLASSES` 裡莫德雷德的位置和其他三個（直接寫：循環匯入，模組最上層讀不到 `voteFeatures` 的常數）。 */
const MORDRED = 2;
const NOT_MORDRED: readonly number[] = [0, 1, 3];

/**
 * 一個世界裡，每個座位到第 `len` 次提議為止的票（log，照提議的順序加；NaN = 還沒算）。`logs` 依序是：
 * [座位 × 4 ＋ 紅角色]（藍的座位用第 0 格）、從 `merlin` 起 [座位 × 紅的人數 ＋ 第幾個紅是莫德雷德]、
 * 從 `perm` 起 [第幾個紅是莫德雷德]（其他三個紅的角色排列）、從 `camp` 起 [座位]（四個紅角色平均）。
 */
interface WorldVotes { reds: number[]; logs: Float64Array; merlin: number; perm: number; camp: number }
/** 同樣長度的資訊流、每個世界一份；`prev` = 同一局較短的那一份，接著往下加就好。 */
interface VotesUpTo { len: number; byWorld: Map<number, WorldVotes>; prev: VotesUpTo | null }
const longest = (all: readonly VotesUpTo[], upTo: number): VotesUpTo | null =>
  all.reduce<VotesUpTo | null>((best, u) => (u.len <= upTo && (!best || u.len > best.len) ? u : best), null);

/**
 * 一個觀察者讀前 `upTo` 次提議的票時，策略模型的世界概似（log）。`viewer` 自己的票不算、強制局不算。
 * `viewerSeesReds`：觀察者是梅林時他看得到的紅（世界裡不在這裡面的那個紅就是莫德雷德），否則 null。
 *
 * 每個座位的票只看 (座位, 世界, 角色, 莫德雷德)，跟誰在看無關：同一局每個觀察者共用同一個讀者（`readerFor`），資訊流變長時接著上一次加
 * （`adoptFrom`；加的順序一樣，數字就一樣）。
 */
export class PolicyVoteReader {
  private readonly cells: (Map<number, VoteCell> | undefined)[] = [];
  private readonly upTos: VotesUpTo[] = [];
  private readonly extra = new Float64Array(N_EXTRA);
  private readonly scratch = new Float64Array(16);

  constructor(readonly model: PolicyModel, readonly features: FlowFeatures) {}

  /** 前 `upTo` 次提議和 `other` 的資訊流完全一樣（含那幾局之前的任務與湖）：那幾次的內積和加總直接接手。 */
  adoptFrom(other: PolicyVoteReader, upTo: number): void {
    const n = this.features.flow.ids.length;
    for (let at = 0; at < upTo * n; at++) this.cells[at] ??= other.cells[at] ??= new Map();
    const u = longest(other.upTos, upTo);
    if (u) this.upTos.push({ ...u, prev: null });
  }

  private cell(i: number, k: number, w: number): VoteCell {
    const f = this.features;
    const j = f.flow.ids[k];
    const byLake = this.cells[i * f.flow.ids.length + k] ??= new Map();
    const lake = f.lakeKey(i, j, w);
    let c = byLake.get(lake);
    if (!c) {
      const x = f.base(i, j, w);
      const dots = Float64Array.from(ROLE_CLASSES, (r) => { const b = this.model.beta[r]; let s = 0; for (let q = 0; q < N_BASE; q++) s += b[q] * x[q]; return s; });
      c = { dots, logs: new Float64Array(CELL_LOGS).fill(NaN) };
      byLake.set(lake, c);
    }
    return c;
  }

  /** 座位 k 在第 i 次提議的票（log）；`ci` = `ROLE_CLASSES` 的位置。這張票只看 `at` 那幾件事，所以每一種算一次。 */
  private voteLog(i: number, k: number, w: number, ci: number, vote: boolean, mordredBit: number): number {
    const f = this.features;
    const team = f.teamMask(i);
    const on = w & team;
    const at = ci === 0 ? BLUE_AT + (on !== 0 ? 1 : 0)
      : ci === 1 ? MERLIN_AT + ((on & ~mordredBit) !== 0 ? 2 : 0) + (on !== 0 ? 1 : 0)
        : (ci - 2) * 6 + Math.min(2, popcount(on & ~(1 << k))) * 2 + (popcount(on) >= f.failsRequired(i) ? 1 : 0);
    const c = this.cell(i, k, w);
    let lp = c.logs[at];
    if (Number.isNaN(lp)) {
      const cls = ROLE_CLASSES[ci];
      const b = this.model.beta[cls];
      let z = c.dots[ci];
      const ex = f.extras(i, f.flow.ids[k], w, cls, mordredBit, this.extra);
      for (let q = 0; q < N_EXTRA; q++) if (ex[q] !== 0) z += b[N_BASE + q] * ex[q];
      const p = Math.min(1 - P_CLIP, Math.max(P_CLIP, sigmoid(z)));
      lp = Math.log(vote ? p : 1 - p);
      c.logs[at] = lp;
    }
    return lp;
  }

  /** `lp` 加上座位 k 在第 from … upTo − 1 次提議的票。 */
  private addVotes(lp: number, k: number, from: number, upTo: number, w: number, ci: number, mordredBit: number): number {
    const f = this.features;
    const j = f.flow.ids[k];
    for (let i = from; i < upTo; i++) {
      if (!f.voted(i)) continue;
      const vote = f.flow.votes[i].votes[j];
      if (vote !== undefined) lp += this.voteLog(i, k, w, ci, vote, mordredBit);
    }
    return lp;
  }

  private votesUpTo(len: number): VotesUpTo {
    const last = this.upTos[this.upTos.length - 1];
    if (last?.len === len) return last;
    const prev = longest(this.upTos, len);
    if (prev?.len === len) return prev;
    if (prev) prev.prev = null; // 只留上一份，整局的每一份才不會串在一起放不掉
    const u = { len, byWorld: new Map<number, WorldVotes>(), prev };
    this.upTos.push(u);
    return u;
  }

  private world(u: VotesUpTo, w: number): WorldVotes {
    let x = u.byWorld.get(w);
    if (!x) {
      const n = this.features.flow.ids.length;
      const reds: number[] = [];
      for (let k = 0; k < n; k++) if ((w & (1 << k)) !== 0) reds.push(k);
      const merlin = 4 * n;
      const perm = merlin + n * reds.length;
      const camp = perm + reds.length;
      x = { reds, logs: new Float64Array(camp + n).fill(NaN), merlin, perm, camp };
      u.byWorld.set(w, x);
    }
    return x;
  }

  /** 座位 k 的每一票（`WorldVotes.logs` 的第 `at` 格）：短的那一份有就接著加，沒有就從頭加。 */
  private votesLog(u: VotesUpTo, x: WorldVotes, at: number, w: number, k: number, ci: number, mordredBit: number): number {
    let lp = x.logs[at];
    if (Number.isNaN(lp)) {
      const before = u.prev?.byWorld.get(w)?.logs[at] ?? NaN;
      lp = Number.isNaN(before) ? this.addVotes(0, k, 0, u.len, w, ci, mordredBit) : this.addVotes(before, k, u.prev!.len, u.len, w, ci, mordredBit);
      x.logs[at] = lp;
    }
    return lp;
  }

  /** log P(座位 k 的每一票 | 紅角色 `RED_CLASSES[c]`；c = −1 = 一般的藍)。 */
  private seatLog(u: VotesUpTo, x: WorldVotes, w: number, k: number, c: number): number {
    return this.votesLog(u, x, 4 * k + Math.max(0, c), w, k, c < 0 ? 0 : c + 2, 0);
  }

  /** 四個紅裡第 di 個是莫德雷德：其他三個人的角色排列平均（和四選一的莫德雷德一起是 24 種）。 */
  private permLog(u: VotesUpTo, x: WorldVotes, w: number, di: number): number {
    let lp = x.logs[x.perm + di];
    if (Number.isNaN(lp)) {
      const L = (r: number, c: number): number => this.seatLog(u, x, w, x.reds[r], c);
      const rest = [0, 1, 2, 3].filter((r) => r !== di);
      lp = logSumExp(PERMS3.map((perm) => rest.reduce((a, r, pi) => a + L(r, NOT_MORDRED[perm[pi]]), L(di, MORDRED)))) - Math.log(24);
      x.logs[x.perm + di] = lp;
    }
    return lp;
  }

  /** 紅的座位 k：四個紅角色平均。 */
  private campLog(u: VotesUpTo, x: WorldVotes, w: number, k: number): number {
    let lp = x.logs[x.camp + k];
    if (Number.isNaN(lp)) {
      lp = logSumExp([0, 1, 2, 3].map((c) => this.seatLog(u, x, w, k, c))) - Math.log(RED_CLASSES.length);
      x.logs[x.camp + k] = lp;
    }
    return lp;
  }

  /** 世界 w 的票概似（log），角色在世界裡一起決定（見檔頭）。 */
  worldLog(viewer: string, upTo: number, w: number, viewerSeesReds: number | null): number {
    const { ids } = this.features.flow;
    const n = ids.length;
    const me = ids.indexOf(viewer);
    const u = this.votesUpTo(upTo);
    const x = this.world(u, w);
    let lp = 0;
    let blues = 0;
    for (let k = 0; k < n; k++) if (k !== me && (w & (1 << k)) === 0) { lp += this.seatLog(u, x, w, k, -1); blues++; }
    if (x.reds.length !== 4 || x.reds.includes(me)) {
      // 觀察者自己是紅的、或這一桌不是四個紅：其他紅方角色平均、沒有梅林層。
      for (const k of x.reds) if (k !== me) lp += this.campLog(u, x, w, k);
      return lp;
    }
    const terms: number[] = [];
    for (let di = 0; di < 4; di++) {
      if (viewerSeesReds !== null && (viewerSeesReds & (1 << x.reds[di])) !== 0) continue;
      const perm = this.permLog(u, x, w, di);
      if (viewerSeesReds !== null) { terms.push(perm); continue; }
      const merlin = this.scratch;
      let m = 0;
      for (let k = 0; k < n; k++) if (k !== me && (w & (1 << k)) === 0) merlin[m++] = this.votesLog(u, x, x.merlin + 4 * k + di, w, k, 1, 1 << x.reds[di]) - x.logs[4 * k];
      terms.push(perm + logSumExp(merlin, m) - Math.log(Math.max(1, blues)));
    }
    return lp + (terms.length > 0 ? logSumExp(terms) : 0);
  }
}
