/**
 * 資訊流反推（`AgentTuning.flowRead1210`）與派西的梅林資訊（`AgentTuning.percivalMerlinInfo`）——Edward 2026-12-10 派西校正
 * （`docs/ai/PERCIVAL_CALIBRATION.md` Spot 2、Spot 3；「可以 先照我的邏輯做 再看牌譜校正」：強度固定，牌譜校正只報告、不回填）。
 *
 * 藍方忠臣／派西（10 人局）讀第 1–2 局非強制提議的「誰認誰的資訊」，在每個世界（紅方集合）加對數權重：
 *   - T1 開白有敵意：X 對一個沒有我的隊投隊外白（我在隊上就不算——資訊流有先後）。「開白洗 5 的人對 5 有敵意」
 *   - T2 馬上選：隊長 L 選了剛在上一次提議投隊外白的人。「8 外白之後 4 馬上選 8」
 *   - C 隊長連坐：隊長 L 每帶一個 T1 標記的人。「選過 4、9 的 2 偏差」（世界列舉裡紅方人數有限，其他人因此往好人推）
 *   - T4 不認派自己的人：B 坐過 A 的隊，之後自己當隊長不帶 A，卻帶了和 A 的隊完全不重疊的隊上的人。「3 不認派了自己的 1，卻認 2 給的資訊」
 *   - T7 紅隊長反對的隊：D 是紅的世界裡，D 反對過的隊（和 D 的隊不重疊，或 D 坐過卻不帶它的隊長）上的紅人扣分。「2 派 249 是在說 137 多壞」
 *   - T8 疊：紅隊長 L 帶了別的紅隊長先派過的人，而且那人是紅。「3、4 疊的 9 也不好」
 *   - T9 衝失敗的隊：X 對後來出任務失敗的隊投隊外白。「4、9 衝了 7、8 的壞人」
 *   - T6（只有派西）：這個世界的梅林之前只被紅隊長派過，藍隊長卻帶他。「3、4 憑什麼知道 9 是鐵好」
 * 派西的梅林資訊（兩根姆指、自己沒湖過姆指）：每個姆指世界裡，把那根姆指自己上隊的提議當梅林資訊——隊乾淨 1；一個紅而且不是另一根姆指
 * （可能是看不到的莫德雷德）1/紅人數；其他（含姆指派姆指）ε。各姆指世界的總量不變；姆指的分法再加 κ·ln(c_A / c_B)
 * （c = 照梅林讀之後留下的比例；沒派過自己的姆指 0.5）。「沒帶到的人＝梅林在說是壞人」「姆指派了姆指 → 他不可能是梅林」
 *
 * 這個檔案只做純計算（不讀 BayesBelief，避免循環 import）；掛點在 `BayesBelief.posterior` 最外層。
 */
import type { PlayerObservation, VoteRecord } from '../types';
import { missionFailed } from '../missionFacts';

/** 各項的固定強度（對數權重；正 = 那個人是紅的世界加重）。改這裡要先問 Edward（牌譜校正只報告）。 */
export const FLOW_1210 = {
  /** T1 開白有敵意（每一次）。 */
  hostile: 0.7,
  /** T2 馬上選。 */
  quick: 0.9,
  /** C 隊長連坐（每帶一個 T1 標記的人）。 */
  taint: 0.35,
  /** T4 不認派自己的人。 */
  ingratitude: 1.1,
  /** T7 紅隊長反對的隊上的紅人（每人，負號）。 */
  opposed: 0.3,
  /** T8 疊紅隊長先派過的人。 */
  stack: 0.6,
  /** T9 衝失敗的隊（每一次）。 */
  pushedFail: 0.5,
  /** T6 藍隊長沒依據就帶只被紅隊長派過的梅林（負號，該世界）。 */
  noGrounds: 0.5,
} as const;

/** 派西梅林資訊：姆指派到看得到的紅（含另一根姆指）或兩個以上紅的隊。 */
export const MERLIN_INFO_EPS_1210 = 0.03;
/** 派西梅林資訊：姆指分法的一致性強度 κ。 */
export const MERLIN_INFO_KAPPA_1210 = 3;

/** 讀哪幾局的提議。 */
export const FLOW_ROUNDS_1210 = 2;

export interface FlowReadCfg {
  /** 位元 1 = 挑隊、位元 2 = 投票。 */
  phases: number;
  /** 忠臣視角的資訊流各項（T1–T9、C、T6）。 */
  terms: boolean;
  /** 派西的梅林資訊。 */
  merlinInfo: boolean;
}

/** 這個決定要不要讀（藍方忠臣／派西、10 人局、對的階段；梅林、紅方、公開忠臣視角都不動）。 */
export function flowReadApplies(cfg: FlowReadCfg | undefined, obs: PlayerObservation): boolean {
  if (!cfg || !(cfg.terms || cfg.merlinInfo)) return false;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good' || obs.redLoyalView === true || obs.publicLoyalView === true) return false;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return false;
  if (obs.allPlayerIds.length !== 10) return false;
  const bit = obs.gamePhase === 'team_select' ? 1 : obs.gamePhase === 'team_vote' ? 2 : 0;
  return (cfg.phases & bit) !== 0;
}

/** 讀進來的提議：第 1–2 局、非強制。 */
export function flowRecords1210(obs: PlayerObservation): VoteRecord[] {
  return (obs.voteHistory ?? []).filter((v) => v.round <= FLOW_ROUNDS_1210 && v.attempt < 5);
}

/** 隊外白：投贊成、不在隊上、不是隊長。 */
function outsideWhites(v: VoteRecord): string[] {
  return Object.entries(v.votes ?? {}).filter(([id, yes]) => yes && id !== v.leader && !v.team.includes(id)).map(([id]) => id);
}

/** 和世界無關的標記（給測試、校正腳本、決策軌跡用）。 */
export interface FlowMarks1210 {
  /** T1：座位 → 次數。 */
  hostile: Map<string, number>;
  /** T2：馬上選的隊長（可重複）。 */
  quick: string[];
  /** T4：不認派自己的人的隊長。 */
  ingratitude: string[];
  /** T9：座位 → 次數。 */
  pushedFail: Map<string, number>;
}

export function flowMarks1210(obs: PlayerObservation): FlowMarks1210 {
  const me = obs.myPlayerId;
  const vh = flowRecords1210(obs);
  const hostile = new Map<string, number>();
  const quick: string[] = [];
  const ingratitude: string[] = [];
  const pushedFail = new Map<string, number>();
  const failedRound = new Set((obs.questHistory ?? []).filter(missionFailed).map((q) => q.round));
  for (const v of vh) {
    for (const id of outsideWhites(v)) {
      if (id !== me && !v.team.includes(me)) hostile.set(id, (hostile.get(id) ?? 0) + 1);
    }
    // T9 也算不在自己隊上的隊長（「4、9 衝了 7、8 的壞人」：4 派 378 自己沒上）。
    if (v.approved && failedRound.has(v.round)) {
      for (const [id, yes] of Object.entries(v.votes ?? {})) if (yes && id !== me && !v.team.includes(id)) pushedFail.set(id, (pushedFail.get(id) ?? 0) + 1);
    }
  }
  // T2：緊接的上一次提議（同一份紀錄裡的前一筆，非強制）的隊外白被這一次的隊長帶上。
  const all = obs.voteHistory ?? [];
  all.forEach((v, j) => {
    if (j === 0 || v.leader === me || v.round > FLOW_ROUNDS_1210 || v.attempt >= 5) return;
    const prev = all[j - 1];
    if (prev.attempt >= 5) return;
    if (outsideWhites(prev).some((id) => id !== me && id !== v.leader && v.team.includes(id))) quick.push(v.leader);
  });
  // T4：B 坐過 A 的隊；B 之後當隊長不帶 A，卻帶了一個和 A 的隊完全不重疊的隊（別的隊長）上的人。
  vh.forEach((vb, j) => {
    const B = vb.leader;
    if (B === me) return;
    for (let i = 0; i < j; i++) {
      const va = vh[i];
      const A = va.leader;
      if (A === B || !va.team.includes(B) || vb.team.includes(A)) continue;
      const opp = vh.slice(0, j).filter((q) => q.leader !== A && q.leader !== B && q.team.every((id) => !va.team.includes(id)));
      if (opp.some((q) => q.team.some((id) => id !== B && vb.team.includes(id)))) { ingratitude.push(B); break; }
    }
  });
  return { hostile, quick, ingratitude, pushedFail };
}

/**
 * 每個世界的對數權重（資訊流各項）。`red(w, id)` = 這個世界裡 id 是紅。`thumbs` 只有派西才給（T6）。
 * 全部是 0 時回傳 null（沒有任何一項觸發）。
 */
export function flowLogs1210(
  obs: PlayerObservation,
  worlds: readonly number[],
  bitOf: (id: string) => number,
  thumbs: readonly string[],
): number[] | null {
  const me = obs.myPlayerId;
  const vh = flowRecords1210(obs);
  if (vh.length === 0) return null;
  const k = FLOW_1210;
  const m = flowMarks1210(obs);
  const hostileBits = [...m.hostile].map(([id, n]) => ({ b: bitOf(id), d: k.hostile * n }));
  const failBits = [...m.pushedFail].map(([id, n]) => ({ b: bitOf(id), d: k.pushedFail * n }));
  const quickBits = m.quick.map((id) => bitOf(id));
  const ingratBits = m.ingratitude.map((id) => bitOf(id));
  // C：隊長 → 帶到的 T1 標記人數。
  const taint = vh.filter((v) => v.leader !== me).map((v) => ({ b: bitOf(v.leader), n: v.team.filter((id) => id !== v.leader && m.hostile.has(id)).length })).filter((x) => x.n > 0);
  // T8：紅隊長 L 帶的 id，先前被別的隊長（不是 L、不是 id、不是我）派過——那些隊長的位元。
  const stack: { lb: number; ib: number; before: number }[] = [];
  vh.forEach((v, j) => {
    if (v.leader === me) return;
    for (const id of v.team) {
      if (id === v.leader || id === me) continue;
      let before = 0;
      for (const q of vh.slice(0, j)) if (q.leader !== v.leader && q.leader !== id && q.leader !== me && q.team.includes(id)) before |= bitOf(q.leader);
      if (before !== 0) stack.push({ lb: bitOf(v.leader), ib: bitOf(id), before });
    }
  });
  // T7：紅隊長 D 反對的隊（不重疊，或 D 坐過卻不帶它的隊長）上、不是我也不是 D 的人。
  const opposed: { db: number; mask: number }[] = [];
  vh.forEach((v, j) => {
    if (v.leader === me) return;
    for (const q of vh.slice(0, j)) {
      if (q.leader === v.leader) continue;
      const disjoint = !q.team.some((id) => v.team.includes(id));
      const ingr = q.team.includes(v.leader) && !v.team.includes(q.leader);
      if (!disjoint && !ingr) continue;
      let mask = 0;
      for (const id of q.team) if (id !== me && id !== v.leader) mask |= bitOf(id);
      if (mask !== 0) opposed.push({ db: bitOf(v.leader), mask });
    }
  });
  // T6（派西）：姆指 t 是梅林的世界裡，藍隊長 L 帶 t，而之前帶過 t 的隊長（不是 t）全是紅（不能有我）。
  const grounds: { t: number; lb: number; before: number }[] = [];
  if (thumbs.length === 2) {
    for (const t of thumbs) {
      vh.forEach((v, j) => {
        if (v.leader === me || v.leader === t || !v.team.includes(t)) return;
        const prior = vh.slice(0, j).filter((q) => q.team.includes(t) && q.leader !== t);
        if (prior.length === 0 || prior.some((q) => q.leader === me)) return;
        let before = 0;
        for (const q of prior) before |= bitOf(q.leader);
        grounds.push({ t: bitOf(t), lb: bitOf(v.leader), before });
      });
    }
  }
  const pop = (x: number): number => { let c = 0; while (x) { x &= x - 1; c++; } return c; };
  let any = false;
  const out = worlds.map((w) => {
    let lp = 0;
    for (const x of hostileBits) if ((w & x.b) !== 0) lp += x.d;
    for (const x of failBits) if ((w & x.b) !== 0) lp += x.d;
    for (const b of quickBits) if ((w & b) !== 0) lp += k.quick;
    for (const b of ingratBits) if ((w & b) !== 0) lp += k.ingratitude;
    for (const x of taint) if ((w & x.b) !== 0) lp += k.taint * x.n;
    for (const x of stack) if ((w & x.lb) !== 0 && (w & x.ib) !== 0 && (w & x.before) !== 0) lp += k.stack;
    for (const x of opposed) if ((w & x.db) !== 0) lp -= k.opposed * pop(w & x.mask);
    for (const x of grounds) if ((w & x.t) === 0 && (w & x.lb) === 0 && (x.before & ~w) === 0) lp -= k.noGrounds;
    if (lp !== 0) any = true;
    return lp;
  });
  return any ? out : null;
}

/** 派西梅林資訊的閘門：派西、兩根姆指、不是公開忠臣視角、自己沒湖過姆指。 */
export function merlinInfoApplies1210(obs: PlayerObservation): boolean {
  const thumbs = obs.knownWizards ?? [];
  if (obs.myRole !== 'percival' || thumbs.length !== 2 || thumbs[0] === thumbs[1] || obs.publicLoyalView === true) return false;
  const me = obs.myPlayerId;
  if ((obs.myLakeResults ?? []).some((r) => thumbs.includes(r.targetId))) return false;
  if ((obs.lakeHistory ?? []).some((l) => l.holderId === me && thumbs.includes(l.targetId))) return false;
  return true;
}

/** 派西梅林資訊的結果：新權重、兩根姆指的一致性 c、姆指分法前後。null = 沒觸發（兩根都沒派過自己）。 */
export interface MerlinInfo1210 {
  wts: number[];
  consistency: [number, number];
  pFirstBefore: number;
  pFirstAfter: number;
}

export function percivalMerlinInfo1210(
  obs: PlayerObservation,
  worlds: readonly number[],
  wts: readonly number[],
  bitOf: (id: string) => number,
): MerlinInfo1210 | null {
  const thumbs = obs.knownWizards ?? [];
  if (thumbs.length !== 2 || worlds.length === 0) return null;
  const [A, B] = thumbs;
  const ba = bitOf(A);
  const bb = bitOf(B);
  const own = (t: string): VoteRecord[] => (obs.voteHistory ?? []).filter((v) => v.attempt < 5 && v.leader === t && v.team.includes(t));
  const props: Record<string, VoteRecord[]> = { [A]: own(A), [B]: own(B) };
  if (props[A].length === 0 && props[B].length === 0) return null;
  const pop = (x: number): number => { let c = 0; while (x) { x &= x - 1; c++; } return c; };
  const merlinOf = (w: number): string | null => ((w & ba) === 0 && (w & bb) !== 0 ? A : (w & bb) === 0 && (w & ba) !== 0 ? B : null);
  const f = worlds.map((w) => {
    const M = merlinOf(w);
    if (!M) return 1;
    const other = M === A ? B : A;
    let x = 1;
    for (const v of props[M]) {
      let mask = 0;
      for (const id of v.team) mask |= bitOf(id);
      const reds = pop(w & mask);
      if (reds === 0) continue;
      x *= reds === 1 && !v.team.includes(other) ? 1 / Math.max(1, pop(w)) : MERLIN_INFO_EPS_1210;
    }
    return x;
  });
  const out = [...wts];
  const c: Record<string, number> = {};
  for (const t of [A, B]) {
    const cls = worlds.map((w) => merlinOf(w) === t);
    let mass = 0;
    let rmass = 0;
    worlds.forEach((_, i) => { if (cls[i]) { mass += wts[i]; rmass += wts[i] * f[i]; } });
    c[t] = props[t].length > 0 && mass > 0 ? rmass / mass : 0.5;
    if (rmass > 0) worlds.forEach((_, i) => { if (cls[i]) out[i] = (wts[i] * f[i] * mass) / rmass; });
  }
  let pA = 0;
  let pB = 0;
  worlds.forEach((w, i) => { const M = merlinOf(w); if (M === A) pA += out[i]; else if (M === B) pB += out[i]; });
  const tot = pA + pB;
  if (!(pA > 0 && pB > 0)) return { wts: out, consistency: [c[A], c[B]], pFirstBefore: tot > 0 ? pA / tot : 0.5, pFirstAfter: tot > 0 ? pA / tot : 0.5 };
  const p0 = pA / tot;
  const z = Math.log(p0 / (1 - p0)) + MERLIN_INFO_KAPPA_1210 * Math.log(c[A] / c[B]);
  const q = 1 / (1 + Math.exp(-z));
  const fa = (q * tot) / pA;
  const fb = ((1 - q) * tot) / pB;
  const final = out.map((x, i) => { const M = merlinOf(worlds[i]); return M === A ? x * fa : M === B ? x * fb : x; });
  return { wts: final, consistency: [c[A], c[B]], pFirstBefore: p0, pFirstAfter: q };
}
