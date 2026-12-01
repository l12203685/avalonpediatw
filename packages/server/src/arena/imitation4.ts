/**
 * AI騎士 v4：更強的「全體真人」模型＋每人那一層（站長 2026-11-30：「這些AI騎士 在真實對戰局面上 碰到同樣情境 都能做出該玩家的同樣行動」）。
 *
 * v3（`imitation.ts`）的全體層是線性的；v4 把最弱的幾個動作換成梯度提升樹（離線用 Python／LightGBM 擬合，
 * `scripts/knights/ml/fit_v4.py`；這裡只讀純 JSON 的樹，決定性、每個決定幾毫秒）：
 *   投票      樹（v3 的投票欄 ＋ v4 多看的欄 ＋ 角色群組）→ 每人那一層（截距、斜率、照引擎）→ 每個群組的截距平移（異常票）。
 *   派隊      座位分數（樹）→ 所有合法的隊一起排名（Σ座位分數 ＋ 整隊欄，每個角色群組一組權重，每人再偏移）→ 前三名。
 *   湖中對象  每個候選一個分數（樹）→ 每人那一層（幾個欄的偏移）→ 最高分。
 *   紅方任務牌（兩個以上相認紅同隊、沒人聽牌）：任務層級模型（站長的決定 1b）——這一隊的相認紅出 0 張／1 張／全部失敗；
 *             0 張 → 成功、全部 → 失敗、1 張 → 照引擎的位階法決定誰出。聽牌（A1、INV-Q2）一律照引擎，不會違反。
 * 每個動作有沒有換成 v4（`adopt`）是照樣本外的評估決定的：v4 沒有比 v3 好的動作照 v3（`ImitationPolicy`）。
 * 全體那一份在 `knightModel4.json`（所有騎士共用）；每人那一層在 profile 的 `imitation4`。`KNIGHT_MODEL=v3` 退回 v3、`v2` 退回 v2。
 *
 * 硬規則照 v3：模型挑「最像他」的合法動作之後才套（`knightAgent.ts`：藍方隊伍與投票閘門、A0、A1／INV-Q2……）。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from '../ai/AgentTuning';
import type { PlayerObservation } from '../ai/types';
import {
  ImitationPolicy, combosOf, pickCandidates3, prepTeam, seatFeatures3, teamSpot3, voteFeatures3, type ImitationWeights,
} from './imitation';
import { TEAM_GROUPS, VOTE_GROUPS, sigmoid, softmax, teamGroupOf, topK, voteGroupOf, type RankedTeam, type TeamGroup, type VoteGroup } from './residual';
import {
  TEAM_EXTRA4, matesOnTeam, pairFeatures, seatExtra4, teamExtra4, teamSpot4, voteExtra4, type TeamSpot4,
} from './imitation4Features';
import MODEL4 from './knightModel4.json';
import { POOLED_MODEL5, knightModel5Enabled } from './knightModel5';

export const IMITATION4_VERSION = 4;

// ── 樹 ─────────────────────────────────────────────────────

/** 一棵樹：內部節點 i：x[f[i]] <= t[i] 往 l[i]，否則 r[i]；負數 = 葉子 v[~索引]。 */
export interface Tree { f: number[]; t: number[]; l: number[]; r: number[]; v: number[] }

export function treesScore(trees: readonly Tree[], x: ArrayLike<number>): number {
  let z = 0;
  for (const tr of trees) {
    let node = 0;
    while (node >= 0) node = x[tr.f[node]] <= tr.t[node] ? tr.l[node] : tr.r[node];
    z += tr.v[~node];
  }
  return z;
}

/** 全體那一份（`knightModel4.json`）。 */
export interface Model4 {
  version: number;
  /** 哪些動作上場換成 v4（照樣本外評估）。 */
  adopt: { vote: boolean; team: boolean; lake: boolean; pair: boolean };
  vote: { trees: Tree[]; shift: Partial<Record<VoteGroup, number>> };
  team: { trees: Tree[]; stage2: Partial<Record<TeamGroup, number[]>>; rerank?: { trees: Tree[]; k: number } };
  lake: { trees: Tree[]; phi: number[] };
  /** 相認紅同隊：類別 1（剛好一張）、2（全部）對類別 0（沒人出）的權重（`PAIR_FEATURES` 的順序）。 */
  pair: { w: number[][] };
  /**
   * 這一份全體模型自己的每人那一層（v5 起，`knightModel5.json`）：key = profile 上那一層（v4 的 `imitation4`）的指紋（`layerKey`），
   * 值 = 對這一份全體模型重擬的每人那一層。有對應 → 取代 profile 那一層；沒有 → 照 profile 的。v4 沒有這一欄。
   */
  layers?: Record<string, Imitation4Layer>;
}

/** 每人那一層（profile 的 `imitation4`）。 */
export interface Imitation4Layer {
  version: number;
  /** 投票：z ← z + a + b·z + c·（引擎贊成） */
  vote?: Partial<Record<VoteGroup, number[]>>;
  /** 派隊：第二段權重（取代全體那一組；擬合時往全體收縮）。 */
  team?: Partial<Record<TeamGroup, number[]>>;
  /** 湖中：[樹分數的倍數, phi 各欄的權重]。 */
  lake?: number[];
}

export const POOLED_MODEL4: Model4 = MODEL4 as unknown as Model4;

/** 上場用哪一份全體模型：`KNIGHT_MODEL=v5` → v5（`knightModel5.ts`，自我改進第 1 層）；其他 → v4。建一隻騎士時讀一次。 */
export function activePooledModel(env: NodeJS.ProcessEnv = process.env): Model4 {
  return knightModel5Enabled(env) ? POOLED_MODEL5 : POOLED_MODEL4;
}

const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const r3m = (m: readonly (readonly number[])[]): number[][] => m.map((row) => row.map(r3));
const winsOf = (obs: PlayerObservation): number => (obs.questResults ?? []).filter((r) => r === 'success').length;
const failsOf = (obs: PlayerObservation): number => (obs.questResults ?? []).filter((r) => r === 'fail').length;

// ── 投票 ───────────────────────────────────────────────────

export function voteRow4(x3: readonly number[], x4: readonly number[], group: VoteGroup): number[] {
  const g = VOTE_GROUPS.indexOf(group);
  return [...x3, ...x4, ...VOTE_GROUPS.map((_, i) => (i === g ? 1 : 0))];
}

/** 投票的分數（> 0 = 贊成）：樹 → 每人那一層 → 截距平移。 */
export function voteScore4(model: Model4, layer: Imitation4Layer | null | undefined, row: readonly number[], group: VoteGroup, eng: number, withPlayer = true): number {
  let z = treesScore(model.vote.trees, row);
  const w = withPlayer ? layer?.vote?.[group] : undefined;
  if (w) z += w[0] + w[1] * z + w[2] * eng;
  return z + (model.vote.shift[group] ?? 0);
}

// ── 派隊 ───────────────────────────────────────────────────

/** 派隊座位分數的特徵（每個座位一列）。S = SEAT3（四捨五入過）、S4 = SEAT_EXTRA4。 */
export function seatRows4(S: readonly (readonly number[])[], S4: readonly (readonly number[])[], ctx: { k: number; round: number; attempt: number; rf: number; bw: number; group: TeamGroup }): number[][] {
  const n = S.length;
  const pr = S.map((s) => s[2]);
  const order = [...Array(n).keys()].sort((a, b) => pr[b] - pr[a] || a - b);
  const rank = new Array<number>(n);
  order.forEach((i, pos) => { rank[i] = pos; });
  const g = TEAM_GROUPS.indexOf(ctx.group);
  const c = [ctx.k, ctx.round, Math.min(ctx.attempt, 5), ctx.rf, ctx.bw, ...TEAM_GROUPS.map((_, i) => (i === g ? 1 : 0))];
  return S.map((s, i) => [...s, ...S4[i], ...c, rank[i]]);
}

/** 每組候選隊的第二段特徵：[Σ座位分數, TEAM_EXTRA3（`prepTeam`）, TEAM_EXTRA4]。 */
export function teamStage2(u: readonly number[], E3: Float32Array, combos: readonly number[][], spot4: TeamSpot4, k: number): number[][] {
  const E3n = E3.length / Math.max(1, combos.length);
  return combos.map((c, ci) => {
    let su = 0;
    let m = 0;
    for (const i of c) { su += u[i]; m |= 1 << i; }
    const e3 = Array.from(E3.subarray(ci * E3n, (ci + 1) * E3n));
    return [su, ...e3, ...teamExtra4(spot4, m, k)];
  });
}

export const STAGE2_DIM = 1 + 13 + TEAM_EXTRA4.length;

export function teamWeights4(model: Model4, layer: Imitation4Layer | null | undefined, group: TeamGroup, withPlayer = true): number[] | undefined {
  return (withPlayer ? layer?.team?.[group] : undefined) ?? model.team.stage2[group];
}

/** 一個派隊決策點要的東西（擬合的抽出資料、上場的局面都整理成這樣）。 */
export interface TeamInput4 {
  /** 座位分數的特徵（`seatRows4`）。 */
  rows: readonly (readonly number[])[];
  S: readonly (readonly number[])[];
  S4: readonly (readonly number[])[];
  E3: Float32Array;
  combos: readonly number[][];
  spot4: TeamSpot4;
  k: number;
  ctx: { round: number; attempt: number; rf: number; bw: number; group: TeamGroup };
}

/**
 * 派隊的排名：座位分數 → 第二段（所有合法的隊，線性）→ 第三段（第二段的前 K 名用樹重排）。
 * 回傳候選（`combos` 的索引）由最像到最不像的順序，和每組的第二段分數 z、前 K 名的第三段分數 rr。
 */
export function teamRank4(model: Model4, w: readonly number[], t: TeamInput4): { order: number[]; z: number[]; rr: Map<number, number> } {
  const u = t.rows.map((x) => treesScore(model.team.trees, x));
  const Z2 = teamStage2(u, t.E3, t.combos, t.spot4, t.k);
  const z = Z2.map((x) => { let s = 0; for (let i = 0; i < x.length; i++) s += w[i] * x[i]; return s; });
  const byZ = [...z.keys()].sort((a, b) => z[b] - z[a] || a - b);
  const rr = new Map<number, number>();
  const re = model.team.rerank;
  if (!re || re.trees.length === 0) return { order: byZ, z, rr };
  const top = byZ.slice(0, re.k);
  const F = t.S[0]?.length ?? 0;
  const F4 = t.S4[0]?.length ?? 0;
  const ctx = [t.ctx.round, Math.min(t.ctx.attempt, 5), t.ctx.rf, t.ctx.bw, TEAM_GROUPS.indexOf(t.ctx.group), t.k];
  for (const c of top) {
    const sS = new Array<number>(F).fill(0);
    const sS4 = new Array<number>(F4).fill(0);
    for (const i of t.combos[c]) { for (let f = 0; f < F; f++) sS[f] += t.S[i][f]; for (let f = 0; f < F4; f++) sS4[f] += t.S4[i][f]; }
    rr.set(c, treesScore(re.trees, [...Z2[c], ...sS, ...sS4, z[c], ...ctx]));
  }
  const reranked = [...top].sort((a, b) => rr.get(b)! - rr.get(a)! || a - b);
  return { order: [...reranked, ...byZ.slice(re.k)], z, rr };
}

// ── 湖中 ───────────────────────────────────────────────────

export function lakeRows4(X: readonly (readonly number[])[], X4: readonly (readonly number[])[], ctx: { round: number; rf: number; bw: number; group: TeamGroup }): number[][] {
  const g = TEAM_GROUPS.indexOf(ctx.group);
  const c = [ctx.round, ctx.rf, ctx.bw, ...TEAM_GROUPS.map((_, i) => (i === g ? 1 : 0)), X.length, ctx.group === 'red' ? 1 : 0];
  return X.map((x, i) => [...x, ...X4[i], ...c]);
}

export function lakeScores4(model: Model4, layer: Imitation4Layer | null | undefined, rows: readonly (readonly number[])[], withPlayer = true): number[] {
  const w = withPlayer ? layer?.lake : undefined;
  return rows.map((x) => {
    const z = treesScore(model.lake.trees, x);
    if (!w) return z;
    let s = w[0] * z;
    model.lake.phi.forEach((f, i) => { s += w[i + 1] * x[f]; });
    return s;
  });
}

// ── 相認紅同隊的任務牌 ─────────────────────────────────────

/** 0 = 沒人出失敗、1 = 剛好一張（照引擎的位階法決定誰出）、2 = 認得的紅全部出失敗。 */
export function pairClass(model: Model4, x: readonly number[]): 0 | 1 | 2 {
  const z = [0, ...model.pair.w.map((w) => w.reduce((s, v, i) => s + v * (x[i] ?? 0), 0))];
  let best = 0;
  for (let c = 1; c < 3; c++) if (z[c] > z[best]) best = c;
  return best as 0 | 1 | 2;
}

/** 這一張紅方任務牌走不走「相認紅同隊」的模型：有認得的紅同隊、兩邊都沒聽牌（聽牌照引擎：A1／INV-Q2）。 */
export function pairSpot(obs: PlayerObservation): boolean {
  return obs.myTeam === 'evil' && failsOf(obs) < 2 && winsOf(obs) < 2 && matesOnTeam(obs).length > 0;
}

export function pairCard(model: Model4, x: readonly number[], engineCard: 'success' | 'fail'): 'success' | 'fail' {
  const c = pairClass(model, x);
  return c === 0 ? 'success' : c === 2 ? 'fail' : engineCard;
}

/** profile 上每人那一層的指紋（整理過的 `validateImitation4` 輸出 → JSON → FNV-1a），v5 的 `layers` 用它對到每一隻騎士（不用存玩家 ID）。 */
export function layerKey(layer: Imitation4Layer): string {
  const norm = validateImitation4(layer, []) ?? layer;
  const text = JSON.stringify(norm);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

// ── 檢查（profile.ts 用） ───────────────────────────────────

const LAYER_MAX = 50;

function checkNums(where: string, raw: unknown, len: number, errors: string[]): number[] | undefined {
  if (!Array.isArray(raw) || raw.length !== len || !raw.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= LAYER_MAX)) {
    errors.push(`${where} 要是 ${len} 個 −${LAYER_MAX} 到 ${LAYER_MAX} 的數字`);
    return undefined;
  }
  return raw as number[];
}

/** 檢查 profile 的 `imitation4`（每人那一層）；回傳整理過的（有錯時 undefined）。 */
export function validateImitation4(raw: unknown, errors: string[]): Imitation4Layer | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) { errors.push('imitation4 要是物件'); return undefined; }
  const r = raw as Record<string, unknown>;
  const before = errors.length;
  for (const k of Object.keys(r)) if (!['version', 'vote', 'team', 'lake'].includes(k)) errors.push(`imitation4 不認得的欄位「${k}」`);
  if (r.version !== IMITATION4_VERSION) errors.push(`imitation4.version 要是 ${IMITATION4_VERSION}`);
  const out: Imitation4Layer = { version: IMITATION4_VERSION };
  const groups = <G extends string>(key: string, names: readonly G[], len: number): Partial<Record<G, number[]>> | undefined => {
    const v = r[key];
    if (v === undefined) return undefined;
    if (typeof v !== 'object' || v === null || Array.isArray(v)) { errors.push(`imitation4.${key} 要是物件`); return undefined; }
    const o: Partial<Record<G, number[]>> = {};
    for (const [g, w] of Object.entries(v)) {
      if (!(names as readonly string[]).includes(g)) { errors.push(`imitation4.${key} 不認得「${g}」`); continue; }
      const nums = checkNums(`imitation4.${key}.${g}`, w, len, errors);
      if (nums) o[g as G] = nums;
    }
    return o;
  };
  const vote = groups('vote', VOTE_GROUPS, 3); if (vote) out.vote = vote;
  const team = groups('team', TEAM_GROUPS, STAGE2_DIM); if (team) out.team = team;
  if (r.lake !== undefined) { const l = checkNums('imitation4.lake', r.lake, 1 + POOLED_MODEL4.lake.phi.length, errors); if (l) out.lake = l; }
  return errors.length === before ? out : undefined;
}

// ── 上場用 ─────────────────────────────────────────────────

/** 上場時 v4 用到的東西：每人那一層 ＋ v3 的權重（v4 沒換的動作照 v3）。 */
export interface Imitation4Bundle {
  version: 4;
  layer: Imitation4Layer;
  v3: ImitationWeights;
}

/**
 * 一隻 v4 AI騎士 的模仿層（同 `ImitationPolicy` 的介面）。`adopt` 沒開的動作、或 v4 這個局面沒有模型時，照 v3。
 */
export class ImitationPolicy4 extends ImitationPolicy {
  private readonly model: Model4;

  private key: string | null = null;

  constructor(private readonly bundle: Imitation4Bundle, private readonly tun: Readonly<Partial<AgentTuning>>, model: Model4 = activePooledModel()) {
    super(bundle.v3, tun);
    this.model = model;
  }

  /** 每人那一層：全體模型有對這一隻騎士重擬的（v5 的 `layers`）就用它，否則照 profile 的。每次用時讀（評估器會換掉 `model`）。 */
  private layer(): Imitation4Layer {
    const layers = this.model.layers;
    if (!layers) return this.bundle.layer;
    this.key ??= layerKey(this.bundle.layer);
    return layers[this.key] ?? this.bundle.layer;
  }

  private teamCtx(obs: PlayerObservation, engineTeam: readonly string[]): { order: number[]; score: (c: number) => number; combos: number[][] } | null {
    const k = AVALON_CONFIG[obs.playerCount]?.questTeams[obs.currentRound - 1] ?? 3;
    const n = obs.allPlayerIds.length;
    if (k > n || engineTeam.length !== k) return null;
    const group = teamGroupOf(obs.myRole as string, obs.myTeam);
    const w = teamWeights4(this.model, this.layer(), group);
    if (!w) return null;
    const S = r3m(seatFeatures3(obs, engineTeam, this.tun));
    const spot3 = teamSpot3(obs, engineTeam, this.tun);
    const spot4 = teamSpot4(obs);
    const ctx = { round: obs.currentRound, attempt: (obs.failCount ?? 0) + 1, rf: failsOf(obs), bw: winsOf(obs), group };
    const rows = seatRows4(S, spot4.S4, { k, ...ctx });
    const prep = prepTeam(spot3);
    const r = teamRank4(this.model, w, { rows, S, S4: spot4.S4, E3: prep.E, combos: prep.combos, spot4, k, ctx });
    // 分數（給「發言狀態」的溫度抽樣、前三名的機率）：重排過的前 K 名用第三段分數，其他用第二段（排在後面）。
    const low = Math.min(...r.z);
    const score = (c: number): number => (r.rr.size ? (r.rr.get(c) ?? low - 100) : r.z[c]);
    return { order: r.order, score, combos: combosOf(n, k) };
  }

  override rankTeams(obs: PlayerObservation, engineTeam: readonly string[], top = 3): RankedTeam[] {
    if (!this.model.adopt.team) return super.rankTeams(obs, engineTeam, top);
    const c = this.teamCtx(obs, engineTeam);
    if (!c) return super.rankTeams(obs, engineTeam, top);
    const head = c.order.slice(0, Math.max(top, 1));
    const p = softmax(head.map(c.score));
    return head.slice(0, top).map((i, n) => ({ team: c.combos[i].map((s) => obs.allPlayerIds[s]), p: p[n] }));
  }

  override team(obs: PlayerObservation, engineTeam: readonly string[]): string[] {
    return this.rankTeams(obs, engineTeam, 1)[0].team;
  }

  override teamScores(obs: PlayerObservation, engineTeam: readonly string[], top: number): { team: string[]; z: number }[] {
    if (!this.model.adopt.team) return super.teamScores(obs, engineTeam, top);
    const c = this.teamCtx(obs, engineTeam);
    if (!c) return super.teamScores(obs, engineTeam, top);
    return c.order.slice(0, top).map((i) => ({ team: c.combos[i].map((s) => obs.allPlayerIds[s]), z: c.score(i) }));
  }

  override voteLogit(obs: PlayerObservation, engineVote: boolean): number | null {
    if (!this.model.adopt.vote) return super.voteLogit(obs, engineVote);
    const on = obs.proposedTeam.includes(obs.myPlayerId);
    const group = voteGroupOf(obs.myRole as string, obs.myTeam, on);
    const x3 = voteFeatures3(obs, engineVote, this.tun).map(r3);
    return voteScore4(this.model, this.layer(), voteRow4(x3, voteExtra4(obs), group), group, x3[1]);
  }

  override approveProb(obs: PlayerObservation, engineVote: boolean): number | null {
    if (!this.model.adopt.vote) return super.approveProb(obs, engineVote);
    const z = this.voteLogit(obs, engineVote);
    return z === null ? null : sigmoid(z);
  }

  override vote(obs: PlayerObservation, engineVote: boolean): boolean {
    const z = this.model.adopt.vote ? this.voteLogit(obs, engineVote) : null;
    return z === null ? super.vote(obs, engineVote) : z >= 0;
  }

  override questCard(obs: PlayerObservation, engineCard: 'success' | 'fail'): 'success' | 'fail' {
    if (obs.myTeam !== 'evil') return 'success';
    if (this.model.adopt.pair && pairSpot(obs)) {
      const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[obs.currentRound - 1] ?? 1;
      return pairCard(this.model, pairFeatures(obs, need), engineCard);
    }
    return super.questCard(obs, engineCard);
  }

  override questFailLogit(obs: PlayerObservation, engineCard: 'success' | 'fail'): number | null {
    // 相認紅同隊照模型（或引擎）決定、不給「發言狀態」改；其他同 v3。
    if (obs.myTeam === 'evil' && this.model.adopt.pair && pairSpot(obs)) return null;
    return super.questFailLogit(obs, engineCard);
  }

  private lakeCtx(obs: PlayerObservation, valid: readonly string[], engineTarget: string): { ids: string[]; z: number[] } | null {
    const c = pickCandidates3(obs, valid, engineTarget, this.tun);
    if (c.ids.length === 0) return null;
    const S4 = seatExtra4(obs);
    const X4 = c.ids.map((id) => S4[obs.allPlayerIds.indexOf(id)]);
    const rows = lakeRows4(r3m(c.X), X4, { round: obs.currentRound, rf: failsOf(obs), bw: winsOf(obs), group: teamGroupOf(obs.myRole as string, obs.myTeam) });
    return { ids: c.ids, z: lakeScores4(this.model, this.layer(), rows) };
  }

  override lakeTarget(obs: PlayerObservation, valid: readonly string[], engineTarget: string): string {
    if (!this.model.adopt.lake || valid.length === 0) return super.lakeTarget(obs, valid, engineTarget);
    const c = this.lakeCtx(obs, valid, engineTarget);
    return c ? c.ids[topK(c.z, 1)[0]] : super.lakeTarget(obs, valid, engineTarget);
  }

  override lakeTargetScores(obs: PlayerObservation, valid: readonly string[], engineTarget: string): { ids: string[]; z: number[] } | null {
    if (!this.model.adopt.lake || valid.length === 0) return super.lakeTargetScores(obs, valid, engineTarget);
    return this.lakeCtx(obs, valid, engineTarget) ?? super.lakeTargetScores(obs, valid, engineTarget);
  }
}
