/**
 * 資訊流反推（`AgentTuning.flowRead1210`）與派西的梅林資訊（`AgentTuning.percivalMerlinInfo`）——Edward 2026-12-10 派西校正
 * （`docs/ai/PERCIVAL_CALIBRATION.md` Spot 2、Spot 3；「可以 先照我的邏輯做 再看牌譜校正」）。
 * 第 1 步照 Edward 的邏輯、固定強度；第 2 步（2026-12-11）拿牌譜校正：每一項的強度 = 真實牌譜裡「在 AI 原本的後驗之上」再加這一項的最佳值
 * （`scripts/percivalFlow1210.ts`，以局為單位 bootstrap；上限是 Edward 的值；區間含 0 或方向相反的項強度 0，程式留著）。
 *
 * 藍方忠臣／派西（10 人局）讀第 1–2 局非強制提議的「誰認誰的資訊」，在每個世界（紅方集合）加對數權重 Σ 強度 × 特徵：
 *   - hostile（T1 開白有敵意）：X 對一個沒有我的隊投隊外白（我在隊上就不算——資訊流有先後）。「開白洗 5 的人對 5 有敵意」
 *   - hostileOther（資訊流先後）：Y 先對沒有我的隊投過隊外白，之後 X 對一個有我、沒有 Y 的隊投隊外白 → X 的白球是對 Y 有敵意；
 *     X 紅、Y 藍的世界加重。「3 派過 5，所以這時 8 的白球反而是對 0 有敵意」
 *   - quick（T2 馬上選）：隊長 L 選了剛在上一次提議投隊外白的人。「8 外白之後 4 馬上選 8」
 *   - taint（C 隊長連坐）：隊長 L 每帶一個 T1 標記的人。「選過 4、9 的 2 偏差」
 *   - ingratitude（T4 不認派自己的人，校正版）：B 坐過 A 的隊；之後有人 O 接在 A 後面派了和 A 的隊完全不重疊的隊（O 反對 A）；
 *     B 當隊長不帶 A，卻帶了 O 的隊上的人（不是我）。「3 不認派了自己的 1，卻認 2 給的資訊（2 派 249 接在 137 後面）」
 *   - opposed（T7 紅隊長反對的隊）：D 是紅的世界裡，D 反對過的隊上的紅人扣分。「2 派 249 是在說 137 多壞」
 *   - stack（T8 疊，校正版）：紅隊長 L 帶了別的隊長先派過的人，而且那人是紅（不再要求先派的隊長也是紅）。「3、4 疊的 9 也不好」
 *   - pushedFail（T9 衝失敗的隊）：X 對後來出任務失敗的隊投隊外白。「4、9 衝了 7、8 的壞人」
 *   - noGrounds（T6，只有派西）：這個世界的梅林之前只被紅隊長派過，藍隊長卻帶他。「3、4 憑什麼知道 9 是鐵好」
 *   - 第 1 步的舊寫法與變體（給校正腳本對照用）：quickAny（任何更早的隊外白）、ingratOld（O 不必接在 A 後面、可以帶到我）、
 *     ingratExcl（只看「坐過 A 的隊卻不帶 A」）、stackNarrow（三個都紅）。
 * 派西的梅林資訊（兩根姆指、自己沒湖過姆指）：每個姆指世界裡，把那根姆指自己上隊的提議當梅林資訊——隊乾淨 1；一個紅而且不是另一根姆指
 * （可能是看不到的莫德雷德）1/紅人數；其他（含姆指派姆指）ε。各姆指世界的總量不變；姆指的分法再加 κ·ln(c_A / c_B)
 * （c = 照梅林讀之後留下的比例；沒派過自己的姆指 0.5）。「沒帶到的人＝梅林在說是壞人」「姆指派了姆指 → 他不可能是梅林」
 *
 * 這個檔案只做純計算（不讀 BayesBelief，避免循環 import）；掛點在 `BayesBelief.posterior` 最外層。
 */
import type { PlayerObservation, VoteRecord } from '../types';
import { missionFailed } from '../missionFacts';

/** 特徵（每個世界一個計數；強度 × 計數 = 對數權重）。順序固定：校正腳本和 `FLOW_1210` 都照這個順序。 */
export const FLOW_TERMS_1210 = [
  'hostile', 'hostileOther', 'quick', 'quickAny', 'taint', 'ingratitude', 'ingratOld', 'ingratExcl', 'opposed', 'stack', 'stackNarrow', 'pushedFail', 'noGrounds',
] as const;
export type FlowTerm1210 = (typeof FLOW_TERMS_1210)[number];

/**
 * Edward 第 1 步的強度（照他的邏輯定的值；牌譜校正的上限）。正 = 這個特徵越多的世界越重；opposed 的特徵本身是負的計數（紅人在紅隊長反對的隊上）。
 * 變體（hostileOther、quickAny、ingratOld、ingratExcl、stackNarrow）沒有 Edward 自己的值：上限照最接近的那一項。
 */
export const EDWARD_FLOW_1210: Readonly<Record<FlowTerm1210, number>> = {
  hostile: 0.7, hostileOther: 0.7, quick: 0.9, quickAny: 0.9, taint: 0.35, ingratitude: 1.1, ingratOld: 1.1, ingratExcl: 1.1,
  opposed: 0.3, stack: 0.6, stackNarrow: 0.6, pushedFail: 0.5, noGrounds: 0.5,
};

/** Edward 的邏輯（校正版的寫法、Edward 的值；舊寫法與變體 0）：測試拿來確認「照 Edward 的強度」時讀法和他的答案一致。 */
export const EDWARD_FLOW_1210_LOGIC: Readonly<Record<FlowTerm1210, number>> = {
  ...EDWARD_FLOW_1210, quickAny: 0, ingratOld: 0, ingratExcl: 0, stackNarrow: 0,
};

/**
 * 現在用的強度（牌譜校正後，2026-12-11；見 `docs/ai/PERCIVAL_CALIBRATION.md`「第 2 步：牌譜校正」）。2245 局、11185 個決策點：
 * 疊在 AI 原本的後驗之上，每一項的最佳強度都在 0 附近或是負的（hostile −0.08 [−0.15, −0.01]、ingratitude −0.08 [−0.15, −0.01]，
 * 其他區間都含 0）——AI 原本的後驗已經讀到這些訊號，再加一次只會過度自信 → 全部 0（程式留著，Edward 的值在 `EDWARD_FLOW_1210`）。
 */
export const FLOW_1210: Readonly<Record<FlowTerm1210, number>> = {
  hostile: 0, hostileOther: 0, quick: 0, quickAny: 0, taint: 0, ingratitude: 0, ingratOld: 0, ingratExcl: 0,
  opposed: 0, stack: 0, stackNarrow: 0, pushedFail: 0, noGrounds: 0,
};

/**
 * 派西梅林資訊的參數：eps = 姆指派到看得到的紅（含另一根姆指）或兩個以上紅的隊時乘的係數；kappa = 姆指分法的一致性強度 κ；
 * temper = 世界內重分配的次方 γ（1 = 照梅林模型整個讀、0 = 不動其他人，只用來分姆指）。
 */
export interface MerlinInfoParams1210 { eps: number; kappa: number; temper: number }
/** Edward 第 1 步（牌譜校正的界線：ε 不低於、κ 和 γ 不高於）。 */
export const EDWARD_MERLIN_INFO_1210: Readonly<MerlinInfoParams1210> = { eps: 0.03, kappa: 3, temper: 1 };
/**
 * 現在用的參數（牌譜校正後，2026-12-11；2181 個派西決策點，格點找真實紅方集合的對數概似最大）：ε 0.03（格點下限＝Edward）、
 * γ 0.3 [0.3, 0.5]、κ 0.4 [0.3, 0.5]；比不用梅林資訊多 118.6 [98.0, 143.2]（Edward 的 γ 1、κ 3 反而少 666）。
 * 真實牌譜裡姆指派姆指的那根是梅林 88/507（17%），不是「不可能」；有效倍率 ε^κ ≈ 0.25 和這個比例對得上。
 */
export const MERLIN_INFO_1210: Readonly<MerlinInfoParams1210> = { eps: 0.03, kappa: 0.4, temper: 0.3 };
/** 舊名字（測試、腳本用）。 */
export const MERLIN_INFO_EPS_1210 = MERLIN_INFO_1210.eps;
export const MERLIN_INFO_KAPPA_1210 = MERLIN_INFO_1210.kappa;

/** 讀哪幾局的提議。 */
export const FLOW_ROUNDS_1210 = 2;

export interface FlowReadCfg {
  /** 位元 1 = 挑隊、位元 2 = 投票。 */
  phases: number;
  /** 忠臣視角的資訊流各項。 */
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
  /** hostileOther：[X, Y] = X 的白球對 Y 有敵意。 */
  hostileOther: [string, string][];
  /** T2：馬上選的隊長（可重複）。 */
  quick: string[];
  /** quickAny：帶了任何更早投過隊外白的人的隊長（每次提議最多一次）。 */
  quickAny: string[];
  /** T4（校正版）：不認派自己的人、反而認 A 的反對者的資訊的隊長。 */
  ingratitude: string[];
  /** T4 第 1 步的寫法。 */
  ingratOld: string[];
  /** 坐過 A 的隊、當隊長不帶 A（每次提議最多一次）。 */
  ingratExcl: string[];
  /** T9：座位 → 次數。 */
  pushedFail: Map<string, number>;
}

export function flowMarks1210(obs: PlayerObservation): FlowMarks1210 {
  const me = obs.myPlayerId;
  const vh = flowRecords1210(obs);
  const hostile = new Map<string, number>();
  const hostileOther: [string, string][] = [];
  const quick: string[] = [];
  const quickAny: string[] = [];
  const ingratitude: string[] = [];
  const ingratOld: string[] = [];
  const ingratExcl: string[] = [];
  const pushedFail = new Map<string, number>();
  const failedRound = new Set((obs.questHistory ?? []).filter(missionFailed).map((q) => q.round));
  vh.forEach((v, j) => {
    const whites = outsideWhites(v);
    for (const id of whites) {
      if (id !== me && !v.team.includes(me)) hostile.set(id, (hostile.get(id) ?? 0) + 1);
    }
    // hostileOther：這次有我；更早對沒有我的隊開白的 Y 不在這隊上 → X 的白球對 Y 有敵意。
    if (v.team.includes(me)) {
      const ys = new Set<string>();
      for (const q of vh.slice(0, j)) if (!q.team.includes(me)) for (const y of outsideWhites(q)) if (y !== me && !v.team.includes(y)) ys.add(y);
      for (const x of whites) if (x !== me) for (const y of ys) if (y !== x) hostileOther.push([x, y]);
    }
    // T9 也算不在自己隊上的隊長（「4、9 衝了 7、8 的壞人」：4 派 378 自己沒上）。
    if (v.approved && failedRound.has(v.round)) {
      for (const [id, yes] of Object.entries(v.votes ?? {})) if (yes && id !== me && !v.team.includes(id)) pushedFail.set(id, (pushedFail.get(id) ?? 0) + 1);
    }
    // quickAny：隊長帶了任何更早的提議（第 1–2 局、非強制）投過隊外白的人。
    if (v.leader !== me && vh.slice(0, j).some((q) => outsideWhites(q).some((id) => id !== me && id !== v.leader && v.team.includes(id)))) quickAny.push(v.leader);
  });
  // T2：緊接的上一次提議（同一份紀錄裡的前一筆，非強制）的隊外白被這一次的隊長帶上。
  const all = obs.voteHistory ?? [];
  all.forEach((v, j) => {
    if (j === 0 || v.leader === me || v.round > FLOW_ROUNDS_1210 || v.attempt >= 5) return;
    const prev = all[j - 1];
    if (prev.attempt >= 5) return;
    if (outsideWhites(prev).some((id) => id !== me && id !== v.leader && v.team.includes(id))) quick.push(v.leader);
  });
  vh.forEach((vb, j) => {
    const B = vb.leader;
    if (B === me) return;
    let excl = false;
    let corrected = false;
    let old = false;
    for (let i = 0; i < j; i++) {
      const va = vh[i];
      const A = va.leader;
      if (A === B || !va.team.includes(B) || vb.team.includes(A)) continue;
      excl = true;
      // 校正版：O 接在 A 後面（i < o < j）、和 A 的隊完全不重疊；B 帶了 O 的隊上的人（不是 B、不是我）。
      for (let o = i + 1; o < j && !corrected; o++) {
        const vo = vh[o];
        if (vo.leader === A || vo.leader === B || vo.team.some((id) => va.team.includes(id))) continue;
        if (vo.team.some((id) => id !== B && id !== me && vb.team.includes(id))) corrected = true;
      }
      // 第 1 步的寫法：任何（不必在 A 之後）和 A 的隊不重疊的別人的隊。
      const opp = vh.slice(0, j).filter((q) => q.leader !== A && q.leader !== B && q.team.every((id) => !va.team.includes(id)));
      if (opp.some((q) => q.team.some((id) => id !== B && vb.team.includes(id)))) old = true;
    }
    if (excl) ingratExcl.push(B);
    if (corrected) ingratitude.push(B);
    if (old) ingratOld.push(B);
  });
  return { hostile, hostileOther, quick, quickAny, ingratitude, ingratOld, ingratExcl, pushedFail };
}

const pop = (x: number): number => { let c = 0; while (x) { x &= x - 1; c++; } return c; };

/**
 * 每個世界的特徵計數（`FLOW_TERMS_1210` 的順序）。`thumbs` 只有派西才給（T6）。沒有任何讀進來的提議時回傳 null。
 */
export function flowFeatures1210(
  obs: PlayerObservation,
  worlds: readonly number[],
  bitOf: (id: string) => number,
  thumbs: readonly string[],
): number[][] | null {
  const me = obs.myPlayerId;
  const vh = flowRecords1210(obs);
  if (vh.length === 0) return null;
  const m = flowMarks1210(obs);
  const hostileBits = [...m.hostile].map(([id, n]) => ({ b: bitOf(id), n }));
  const otherPairs = m.hostileOther.map(([x, y]) => ({ x: bitOf(x), y: bitOf(y) }));
  const failBits = [...m.pushedFail].map(([id, n]) => ({ b: bitOf(id), n }));
  const bitsOf = (ids: string[]): number[] => ids.map((id) => bitOf(id));
  const quickBits = bitsOf(m.quick);
  const quickAnyBits = bitsOf(m.quickAny);
  const ingratBits = bitsOf(m.ingratitude);
  const ingratOldBits = bitsOf(m.ingratOld);
  const ingratExclBits = bitsOf(m.ingratExcl);
  // C：隊長 → 帶到的 T1 標記人數。
  const taint = vh.filter((v) => v.leader !== me).map((v) => ({ b: bitOf(v.leader), n: v.team.filter((id) => id !== v.leader && m.hostile.has(id)).length })).filter((x) => x.n > 0);
  // T8：紅隊長 L 帶的 id，先前被別的隊長（不是 L、不是 id、不是我）派過——校正版只要 L、id 紅；舊寫法還要先派的隊長之一紅。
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
  const count = (w: number, bits: number[]): number => { let c = 0; for (const b of bits) if ((w & b) !== 0) c++; return c; };
  return worlds.map((w) => {
    let hostile = 0;
    for (const x of hostileBits) if ((w & x.b) !== 0) hostile += x.n;
    let other = 0;
    for (const x of otherPairs) if ((w & x.x) !== 0 && (w & x.y) === 0) other++;
    let fail = 0;
    for (const x of failBits) if ((w & x.b) !== 0) fail += x.n;
    let taintN = 0;
    for (const x of taint) if ((w & x.b) !== 0) taintN += x.n;
    let st = 0;
    let stN = 0;
    for (const x of stack) if ((w & x.lb) !== 0 && (w & x.ib) !== 0) { st++; if ((w & x.before) !== 0) stN++; }
    let opp = 0;
    for (const x of opposed) if ((w & x.db) !== 0) opp -= pop(w & x.mask);
    let ng = 0;
    for (const x of grounds) if ((w & x.t) === 0 && (w & x.lb) === 0 && (x.before & ~w) === 0) ng -= 1;
    return [hostile, other, count(w, quickBits), count(w, quickAnyBits), taintN, count(w, ingratBits), count(w, ingratOldBits), count(w, ingratExclBits), opp, st, stN, fail, ng];
  });
}

/** 每個世界的對數權重（特徵 × 強度，`strengths` 預設 `FLOW_1210`）。全部是 0 時回傳 null（沒有任何一項觸發）。 */
export function flowLogs1210(
  obs: PlayerObservation,
  worlds: readonly number[],
  bitOf: (id: string) => number,
  thumbs: readonly string[],
  strengths: Readonly<Record<FlowTerm1210, number>> = FLOW_1210,
): number[] | null {
  const k = FLOW_TERMS_1210.map((t) => strengths[t]);
  if (k.every((x) => x === 0)) return null;
  const F = flowFeatures1210(obs, worlds, bitOf, thumbs);
  if (!F) return null;
  let any = false;
  const out = F.map((f) => {
    let lp = 0;
    for (let i = 0; i < k.length; i++) if (k[i] !== 0 && f[i] !== 0) lp += k[i] * f[i];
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
  params: MerlinInfoParams1210 = MERLIN_INFO_1210,
): MerlinInfo1210 | null {
  const thumbs = obs.knownWizards ?? [];
  if (thumbs.length !== 2 || worlds.length === 0) return null;
  const [A, B] = thumbs;
  const ba = bitOf(A);
  const bb = bitOf(B);
  const own = (t: string): VoteRecord[] => (obs.voteHistory ?? []).filter((v) => v.attempt < 5 && v.leader === t && v.team.includes(t));
  const props: Record<string, VoteRecord[]> = { [A]: own(A), [B]: own(B) };
  if (props[A].length === 0 && props[B].length === 0) return null;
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
      x *= reds === 1 && !v.team.includes(other) ? 1 / Math.max(1, pop(w)) : params.eps;
    }
    return x;
  });
  // 世界內的重分配用 f^γ（γ = temper；姆指分法的一致性 c 用原本的 f）。
  const ft = params.temper === 1 ? f : f.map((x) => x ** params.temper);
  const out = [...wts];
  const c: Record<string, number> = {};
  for (const t of [A, B]) {
    const cls = worlds.map((w) => merlinOf(w) === t);
    let mass = 0;
    let rmass = 0;
    let tmass = 0;
    worlds.forEach((_, i) => { if (cls[i]) { mass += wts[i]; rmass += wts[i] * f[i]; tmass += wts[i] * ft[i]; } });
    c[t] = props[t].length > 0 && mass > 0 ? rmass / mass : 0.5;
    if (tmass > 0) worlds.forEach((_, i) => { if (cls[i]) out[i] = (wts[i] * ft[i] * mass) / tmass; });
  }
  let pA = 0;
  let pB = 0;
  worlds.forEach((w, i) => { const M = merlinOf(w); if (M === A) pA += out[i]; else if (M === B) pB += out[i]; });
  const tot = pA + pB;
  if (!(pA > 0 && pB > 0)) return { wts: out, consistency: [c[A], c[B]], pFirstBefore: tot > 0 ? pA / tot : 0.5, pFirstAfter: tot > 0 ? pA / tot : 0.5 };
  const p0 = pA / tot;
  const z = Math.log(p0 / (1 - p0)) + params.kappa * Math.log(c[A] / c[B]);
  const q = 1 / (1 + Math.exp(-z));
  const fa = (q * tot) / pA;
  const fb = ((1 - q) * tot) / pB;
  const final = out.map((x, i) => { const M = merlinOf(worlds[i]); return M === A ? x * fa : M === B ? x * fb : x; });
  return { wts: final, consistency: [c[A], c[B]], pFirstBefore: p0, pFirstAfter: q };
}
