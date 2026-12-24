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
 *   - taintPair（2026-12-11 重新量）：隊長 L 帶了這次提議之前就洗過我的 X → L、X 同一邊的世界加重。「選過可疑者的隊長」（超前資訊）
 *   - 第 1 步的舊寫法與變體（給校正腳本對照用）：quickAny（任何更早的隊外白）、ingratOld（O 不必接在 A 後面、可以帶到我）、
 *     ingratExcl（只看「坐過 A 的隊卻不帶 A」）、stackNarrow（三個都紅）。
 * 派西的梅林資訊（兩根姆指、自己沒湖過姆指）：每個姆指世界裡，把那根姆指自己上隊的提議當梅林資訊——隊乾淨 1；一個紅而且不是另一根姆指
 * （可能是看不到的莫德雷德：另一根姆指以外的紅裡選一個）1/(紅人數 − 1)；其他（含姆指派姆指）ε。各姆指世界的總量不變（世界內 ^γ）；
 * 姆指的分法再加 κ·ln(c_A / c_B)，c = 每一次提議的係數各自除以「隊員亂選時的期望值」之後、在那根姆指的世界裡的平均
 * （2026-12-11 審查 #2：沒派過自己的姆指 c = 1 中性；提議次數、隊伍大小不再讓 c 變小）。「沒帶到的人＝梅林在說是壞人」「姆指派了姆指 → 他不可能是梅林」
 *
 * 這個檔案只做純計算（不讀 BayesBelief，避免循環 import）；掛點在 `BayesBelief.posterior` 最外層。
 */
import type { PlayerObservation, VoteRecord } from '../types';
import { failCards, missionFailed } from '../missionFacts';
import { contraOnce } from './voteReads';
import { loyalFlowItems, loyalFlowLogs, percivalLeaderVision, type LoyalFlowItem, type LoyalFlowStrengths, type LoyalFlowTerm } from './loyalFlowView';

/** 特徵（每個世界一個計數；強度 × 計數 = 對數權重）。順序固定：校正腳本和 `FLOW_1210` 都照這個順序。 */
export const FLOW_TERMS_1210 = [
  'hostile', 'hostileOther', 'quick', 'quickAny', 'taint', 'ingratitude', 'ingratOld', 'ingratExcl', 'opposed', 'stack', 'stackNarrow', 'pushedFail', 'noGrounds',
  'taintPair',
] as const;
export type FlowTerm1210 = (typeof FLOW_TERMS_1210)[number];

/**
 * Edward 第 1 步的強度（照他的邏輯定的值；牌譜校正的上限）。正 = 這個特徵越多的世界越重；opposed 的特徵本身是負的計數（紅人在紅隊長反對的隊上）。
 * 變體（hostileOther、quickAny、ingratOld、ingratExcl、stackNarrow）沒有 Edward 自己的值：上限照最接近的那一項。
 */
export const EDWARD_FLOW_1210: Readonly<Record<FlowTerm1210, number>> = {
  hostile: 0.7, hostileOther: 0.7, quick: 0.9, quickAny: 0.9, taint: 0.35, ingratitude: 1.1, ingratOld: 1.1, ingratExcl: 1.1,
  opposed: 0.3, stack: 0.6, stackNarrow: 0.6, pushedFail: 0.5, noGrounds: 0.5, taintPair: 0.35,
};

/**
 * Edward 的邏輯（校正版的寫法、Edward 的值；舊寫法與變體 0）：測試拿來確認「照 Edward 的強度」時讀法和他的答案一致。
 * taintPair 0：它和 taint 量的是同一件事（隊長帶了洗過我的人），兩個都開等於算兩次（第 2 輪審查 #6）。
 */
export const EDWARD_FLOW_1210_LOGIC: Readonly<Record<FlowTerm1210, number>> = {
  ...EDWARD_FLOW_1210, quickAny: 0, ingratOld: 0, ingratExcl: 0, stackNarrow: 0, taintPair: 0,
};

/**
 * taintPair（2026-12-11 重新量，Edward「選過可疑者的隊長」「這不就明顯超前資訊嗎」）：隊長 L 帶了一個「這次提議之前就洗過我」
 * （對沒有我的隊投隊外白）的人 X → L 和 X 同一邊的世界加權（L 知道 X 是誰）。第 2 步的 taint 用了整個第 1–2 局的標記（含選人之後才投的白球）、
 * 而且只量「L 紅」，單看沒有訊號；改成「選之前就可疑」＋「同一邊」：同一個決策點裡比（Mantel–Haenszel）對數勝算比 0.20 [0.07, 0.38]
 * （常客局 0.23 [0.05, 0.43]）。
 * 第 2 輪審查（Gemini #3）重新量：那 0.20 是「好人隊長帶誰都比較常和那個人同一邊」的一般同邊偏好（同一次提議裡帶沒洗過我的人：+0.20 [0.16, 0.26]），
 * 不是洗過我的人特有的。同一次提議裡比（洗過我的人 帶 vs 不帶 − 沒洗過我的人 帶 vs 不帶）：−0.17 [−0.38, 0.12]（常客局 −0.10 [−0.47, 0.30]）；
 * 疊在 AI 原本的後驗上（交互作用版 taintPairX）：−0.00 [−0.09, 0.09]（常客局 +0.05 [−0.06, 0.16]）；確定性只用那次提議之前的資訊。
 * 區間都含 0 → 0（項目和程式留著；Edward 的值在 `EDWARD_FLOW_1210`）。Edward 的 Spot 答案不靠這一項。
 */
export const TAINT_PAIR_1211 = 0;

/**
 * 現在用的強度（牌譜校正後，2026-12-11；見 `docs/ai/PERCIVAL_CALIBRATION.md`「第 2 步：牌譜校正」）。2245 局、11185 個決策點：
 * 疊在 AI 原本的後驗之上，每一項的最佳強度都在 0 附近或是負的（hostile −0.08 [−0.15, −0.01]、ingratitude −0.08 [−0.15, −0.01]，
 * 其他區間都含 0）——AI 原本的後驗已經讀到這些訊號，再加一次只會過度自信 → 全部 0（程式留著，Edward 的值在 `EDWARD_FLOW_1210`）。
 * 2026-12-11 重新量（Edward「這不就明顯超前資訊嗎」）：taintPair 第一版用單看的 0.2；第 2 輪審查照同一次提議的交互作用重量是 0（`TAINT_PAIR_1211`）。
 */
export const FLOW_1210: Readonly<Record<FlowTerm1210, number>> = {
  hostile: 0, hostileOther: 0, quick: 0, quickAny: 0, taint: 0, ingratitude: 0, ingratOld: 0, ingratExcl: 0,
  opposed: 0, stack: 0, stackNarrow: 0, pushedFail: 0, noGrounds: 0, taintPair: TAINT_PAIR_1211,
};

/**
 * 派西梅林資訊的參數：eps = 姆指派到看得到的紅（含另一根姆指）或兩個以上紅的隊時乘的係數；kappa = 姆指分法的一致性強度 κ；
 * temper = 世界內重分配的次方 γ（1 = 照梅林模型整個讀、0 = 不動其他人，只用來分姆指）。
 */
export interface MerlinInfoParams1210 {
  eps: number;
  kappa: number;
  temper: number;
  /** `percivalWorldRead` 位元 1：一個人只有一位莫德雷德——他每一次派錯的都要是同一個紅（關著 = 每一次提議各自可以派錯一個）。 */
  oneMordred?: boolean;
  /** 位元 1：拇指第 1、2 局每多一張外白，他是梅林的對數勝算加多少（`PERCIVAL_THUMB_WHITE`）。 */
  white?: number;
}

/** Edward 第 1 步（牌譜校正的界線：ε 不低於、κ 和 γ 不高於）。 */
export const EDWARD_MERLIN_INFO_1210: Readonly<MerlinInfoParams1210> = { eps: 0.03, kappa: 3, temper: 1 };
/**
 * 現在用的參數（牌譜校正後；2181 個派西決策點，格點找真實紅方集合的對數概似最大）。
 * 2026-12-11 第 2 版（審查 #2：一致性改成每一次提議各自除以「隊員亂選時的期望值」、沒派過自己的姆指 = 1；莫德雷德 1/(紅人數 − 1)）重新校正：
 * ε 0.03（格點下限＝Edward）、γ 0.5 [0.5, 0.5]、κ 0.4 [0.3, 0.5]；比不用梅林資訊多 136.3 [111.3, 162.9]
 * （第 1 版的寫法最佳是 118.6；Edward 的 γ 1、κ 3 反而少 627.5）。
 * 真實牌譜裡姆指派姆指的那根是梅林 88/507（17%），不是「不可能」。
 */
export const MERLIN_INFO_1210: Readonly<MerlinInfoParams1210> = { eps: 0.03, kappa: 0.4, temper: 0.5 };
/** 舊名字（測試、腳本用）。 */
export const MERLIN_INFO_EPS_1210 = MERLIN_INFO_1210.eps;
export const MERLIN_INFO_KAPPA_1210 = MERLIN_INFO_1210.kappa;

/** 讀哪幾局的提議。 */
export const FLOW_ROUNDS_1210 = 2;

export interface FlowReadCfg {
  /** 忠臣視角的資訊流各項（`flowRead1210`）讀哪些階段：位元 1 = 挑隊、位元 2 = 投票；0 = 不讀。 */
  termPhases: number;
  /** 派西的梅林資訊（`percivalMerlinInfo`）讀哪些階段（同上；自己的階段，不跟著 `termPhases`——審查 #1）。 */
  merlinPhases: number;
  /** `percivalWorldRead` 位元 1：拇指自己的動作照整局一起讀（一位莫德雷德、外白）。 */
  acts?: boolean;
}

/**
 * 這個座位現在是在挑隊，不是在湖。湖沒有自己的階段：正式對局、真人重播給湖的觀察也寫 `team_select`（自我對打寫 `team_vote`），
 * 所以看建觀察的人標的 `atLake`。不看 `currentLeader`：共用後驗的觀察沒有這一欄（`obsContentOf(obs, false)`），拿湖的人也可能就是隊長。
 * 也不看「這一局的任務已經在 `questHistory` 裡」：共識層逐步重看紀錄的視角（SpectrumMachine `prefixOf`）也長那樣，會改到真的挑隊。
 */
export function pickingTeam(obs: PlayerObservation): boolean {
  return obs.gamePhase === 'team_select' && obs.atLake !== true;
}

/** 這個決定兩部分各要不要讀（藍方忠臣／派西、10 人局、各自的階段；梅林、紅方、公開忠臣視角都不動）。 */
export function flowReadParts(cfg: FlowReadCfg | undefined, obs: PlayerObservation): { terms: boolean; merlinInfo: boolean } {
  const none = { terms: false, merlinInfo: false };
  if (!cfg || !((cfg.termPhases ?? 0) > 0 || (cfg.merlinPhases ?? 0) > 0)) return none;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good' || obs.redLoyalView === true || obs.publicLoyalView === true) return none;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return none;
  if ((obs.allPlayerIds ?? []).length !== 10) return none;
  const bit = obs.gamePhase === 'team_select' ? 1 : obs.gamePhase === 'team_vote' ? 2 : 0;
  // 梅林資訊的「挑隊」不含湖（`pickingTeam`）；資訊流各項照舊。
  const own = bit === 1 && !pickingTeam(obs) ? 0 : bit;
  return { terms: ((cfg.termPhases ?? 0) & bit) !== 0, merlinInfo: ((cfg.merlinPhases ?? 0) & own) !== 0 };
}

/** 這個決定要不要讀（兩部分任一）。 */
export function flowReadApplies(cfg: FlowReadCfg | undefined, obs: PlayerObservation): boolean {
  const p = flowReadParts(cfg, obs);
  return p.terms || p.merlinInfo;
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
  /** taintPair：[L, X] = 隊長 L 帶了這次提議之前就洗過我的 X。 */
  taintPairs: [string, string][];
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
  const taintPairs: [string, string][] = [];
  const hostileBefore = new Set<string>();
  for (const v of vh) {
    if (v.leader !== me) for (const id of v.team) if (id !== v.leader && hostileBefore.has(id)) taintPairs.push([v.leader, id]);
    if (!v.team.includes(me)) for (const id of outsideWhites(v)) if (id !== me) hostileBefore.add(id);
  }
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
  return { hostile, hostileOther, quick, quickAny, ingratitude, ingratOld, ingratExcl, pushedFail, taintPairs };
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
  if (thumbs.length === 2 && thumbs[0] !== thumbs[1]) {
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
  const tpBits = m.taintPairs.map(([l, x]) => ({ l: bitOf(l), x: bitOf(x) }));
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
    let tp = 0;
    for (const x of tpBits) if (((w & x.l) !== 0) === ((w & x.x) !== 0)) tp++;
    return [hostile, other, count(w, quickBits), count(w, quickAnyBits), taintN, count(w, ingratBits), count(w, ingratOldBits), count(w, ingratExclBits), opp, st, stN, fail, ng, tp];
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

/** 派西梅林資訊的結果：新權重、兩根姆指的一致性 c、姆指分法前後。null = 沒觸發（兩根都沒派過自己）或數字不正常。 */
export interface MerlinInfo1210 {
  wts: number[];
  /** 兩根姆指各自的一致性：照梅林讀的概似 ÷ 沒資訊的基準（每一次提議各自除；沒派過自己 = 1，中性）。 */
  consistency: [number, number];
  pFirstBefore: number;
  pFirstAfter: number;
}

/** C(n, k)（小數字，直接乘）。 */
function choose(n: number, k: number): number {
  if (k < 0 || n < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/**
 * 沒資訊的基準（2026-12-11 審查 #2）：梅林 M 的隊裡另外 size − 1 人從其他 n − 1 個座位亂選（其中 K 紅、一個是另一根姆指）時，
 * 梅林讀法係數的期望值——隊乾淨 1；一紅、不是另一根姆指 1/(K − 1)（莫德雷德是另一根姆指以外 K − 1 個紅裡的一個）；其他 ε。
 * 每一次提議的證據 = 係數 ÷ 這個基準：提議次數多、隊伍大的姆指不會因為「乘了比較多個小於 1 的數」吃虧，沒派過自己的姆指 = 1（中性）。
 */
export function merlinInfoBaseline1210(size: number, n: number, K: number, eps: number): number {
  const N = n - 1;
  const k = size - 1;
  if (k <= 0 || N <= 0) return 1;
  const all = choose(N, k);
  if (!(all > 0)) return 1;
  const p0 = choose(N - K, k) / all;
  const p1 = (Math.max(0, K - 1) * choose(N - K, k - 1)) / all;
  const b = p0 + p1 / Math.max(1, K - 1) + Math.max(0, 1 - p0 - p1) * eps;
  return b > 0 && Number.isFinite(b) ? b : 1;
}

/** 數值穩定的 [1/(1 + e^(−z)), 1/(1 + e^z)]（z 很大時小的那一邊不會變成 1 − 1 = 0）。 */
function sigmoidPair(z: number): [number, number] {
  if (z >= 0) { const e = Math.exp(-z); return [1 / (1 + e), e / (1 + e)]; }
  const e = Math.exp(z);
  return [e / (1 + e), 1 / (1 + e)];
}

/** 一致性取對數時的下限（ε = 0 而且整類都不一致時不會變成 −∞／NaN）。 */
const MERLIN_INFO_C_FLOOR = 1e-300;

/**
 * 拇指第 1、2 局的外白比現在的讀法更偏梅林（`percivalWorldRead` 位元 1）。擬合：真人牌譜，派西看到的 875 個局面，疊在現在的後驗上 +0.33 [+0.11, +0.45]
 * （`docs/ai/PERCIVAL_CALIBRATION.md`〈分不出來就兩根都不帶〉）；內黑、整隊改派、延伸疊上去都沒有多的訊號，不另外加。
 */
export const PERCIVAL_THUMB_WHITE = 0.3;

/** 拇指自己做過、另一根沒做（或做得比較少）的外白：thumbs[0] 的次數減 thumbs[1] 的次數。 */
export function percivalThumbWhites(obs: PlayerObservation): number {
  const [A, B] = obs.knownWizards ?? [];
  let d = 0;
  // 出任務開紅的隊不算：梅林看得到隊上的紅，外白那一隊不會讓他更像梅林（真人牌譜：246 個局面，+0.02 [−0.14, +0.23]）。
  const red = (v: VoteRecord): boolean => v.approved === true && (obs.questHistory ?? []).some((q) => q.round === v.round && (q.failCount ?? 0) > 0);
  for (const v of flowRecords1210(obs)) { if (red(v)) continue; const w = outsideWhites(v); if (w.includes(A)) d += 1; if (w.includes(B)) d -= 1; }
  return d;
}

export function percivalMerlinInfo1210(
  obs: PlayerObservation,
  worlds: readonly number[],
  wts: readonly number[],
  bitOf: (id: string) => number,
  params: MerlinInfoParams1210 = MERLIN_INFO_1210,
): MerlinInfo1210 | null {
  const thumbs = obs.knownWizards ?? [];
  if (thumbs.length !== 2 || thumbs[0] === thumbs[1] || worlds.length === 0 || wts.length !== worlds.length) return null;
  if (!wts.every((x) => Number.isFinite(x) && x >= 0)) return null;
  const eps = Number.isFinite(params.eps) ? Math.min(1, Math.max(0, params.eps)) : 0;
  const kappa = Number.isFinite(params.kappa) ? Math.max(0, params.kappa) : 0;
  const temper = Number.isFinite(params.temper) ? Math.max(0, params.temper) : 0;
  const [A, B] = thumbs;
  const ba = bitOf(A);
  const bb = bitOf(B);
  if (ba === 0 || bb === 0 || ba === bb) return null;
  const n = obs.allPlayerIds.length;
  const own = (t: string): VoteRecord[] => (obs.voteHistory ?? []).filter((v) => v.attempt < 5 && v.leader === t && Array.isArray(v.team) && v.team.includes(t));
  const props: Record<string, VoteRecord[]> = { [A]: own(A), [B]: own(B) };
  const whites = (params.white ?? 0) * ((params.white ?? 0) !== 0 ? percivalThumbWhites(obs) : 0);
  if (props[A].length === 0 && props[B].length === 0 && whites === 0) return null;
  const merlinOf = (w: number): string | null => ((w & ba) === 0 && (w & bb) !== 0 ? A : (w & bb) === 0 && (w & ba) !== 0 ? B : null);
  const teams: Record<string, { mask: number; size: number; other: boolean }[]> = {};
  for (const t of [A, B]) {
    const other = t === A ? B : A;
    teams[t] = props[t].map((v) => { let m = 0; for (const id of v.team) m |= bitOf(id); return { mask: m, size: v.team.length, other: v.team.includes(other) }; });
  }
  const baseCache = new Map<string, number>();
  const baseline = (size: number, K: number): number => {
    const key = `${size}|${K}`;
    let b = baseCache.get(key);
    if (b === undefined) { b = merlinInfoBaseline1210(size, n, K, eps); baseCache.set(key, b); }
    return b;
  };
  // f = 梅林讀法的係數（世界內重分配用）；r = 每一次提議各自除以沒資訊的基準之後的乘積（姆指分法的一致性用）。
  const f: number[] = new Array<number>(worlds.length).fill(1);
  const r: number[] = new Array<number>(worlds.length).fill(1);
  worlds.forEach((w, i) => {
    const M = merlinOf(w);
    if (!M) return;
    const K = pop(w);
    let x = 1;
    let y = 1;
    let none = 1;
    for (const v of teams[M]) {
      const reds = pop(w & v.mask);
      const k = reds === 0 ? 1 : reds === 1 && !v.other ? 1 / Math.max(1, K - 1) : eps;
      x *= k;
      y *= k / baseline(v.size, K);
      none *= baseline(v.size, K);
    }
    if (params.oneMordred && teams[M].length > 1) {
      // 梅林看不到的紅只有一位：對「誰是莫德雷德」取平均，同一個人要解釋他每一次派錯的隊（基準不變：每一次提議各自的期望值相同）。
      const others = w & ~(M === A ? bb : ba);
      let sum = 0;
      for (let d = others; d; d &= d - 1) {
        const D = d & -d;
        let p = 1;
        for (const v of teams[M]) if ((w & v.mask & ~D) !== 0) p *= eps;
        sum += p;
      }
      x = sum / Math.max(1, pop(others));
      y = x / none;
    }
    f[i] = x;
    r[i] = y;
  });
  // 世界內的重分配用 f^γ（γ = temper；每一類總量不變，基準在同一類裡是同一個常數，約掉）。
  const ft = temper === 1 ? f : f.map((x) => (temper === 0 ? 1 : x > 0 ? x ** temper : 0));
  const out = [...wts];
  const c: Record<string, number> = {};
  for (const t of [A, B]) {
    let mass = 0;
    let rmass = 0;
    let tmass = 0;
    const idx: number[] = [];
    worlds.forEach((w, i) => { if (merlinOf(w) === t) { idx.push(i); mass += wts[i]; rmass += wts[i] * r[i]; tmass += wts[i] * ft[i]; } });
    c[t] = props[t].length > 0 && mass > 0 ? rmass / mass : 1;
    if (tmass > 0 && mass > 0) for (const i of idx) out[i] = (wts[i] * ft[i] * mass) / tmass;
  }
  let pA = 0;
  let pB = 0;
  worlds.forEach((w, i) => { const M = merlinOf(w); if (M === A) pA += out[i]; else if (M === B) pB += out[i]; });
  const tot = pA + pB;
  const p0 = tot > 0 ? pA / tot : 0.5;
  const consistency: [number, number] = [c[A], c[B]];
  if (!(pA > 0 && pB > 0) || ((kappa === 0 || c[A] === c[B]) && whites === 0)) {
    return out.every(Number.isFinite) ? { wts: out, consistency, pFirstBefore: p0, pFirstAfter: p0 } : null;
  }
  // 先驗的對數勝算直接用 ln pA − ln pB（不經過 p0 / (1 − p0)）；一致性有下限。
  const z = Math.log(pA) - Math.log(pB) + kappa * (Math.log(Math.max(MERLIN_INFO_C_FLOOR, c[A])) - Math.log(Math.max(MERLIN_INFO_C_FLOOR, c[B]))) + whites;
  if (!Number.isFinite(z)) return null;
  const [q, q1] = sigmoidPair(z);
  const fa = (q * tot) / pA;
  const fb = (q1 * tot) / pB;
  const final = out.map((x, i) => { const M = merlinOf(worlds[i]); return M === A ? x * fa : M === B ? x * fb : x; });
  if (!final.every(Number.isFinite)) return null;
  return { wts: final, consistency, pFirstBefore: p0, pFirstAfter: q };
}

// ─── 兩個拇指世界裡讀其他七個人（`percivalWorldRead` 位元 2、`percivalLeaderReads`） ───────────────────────────────

/**
 * 派西在兩個拇指世界裡讀其他人派隊、外白的那幾項（派西本來就讀的「別人怎麼對待我」`PERCIVAL_SELF_TERMS` 不在裡面）。
 * 一項一項寫出來，忠臣加了新讀法不會自動跟著讀：`leaderReads`（#706，忠臣才讀）的十一項還沒接到兩個拇指世界，也還沒量。要加 = 加在這份清單，並在 `percivalWorldWeights` 餵進去。
 */
export const PERCIVAL_LEADER_TERMS: readonly LoyalFlowTerm[] = [
  'rat', 'recip', 'recipVictim', 'copy', 'stack', 'snub', 'keep', 'oppose', 'hostileOther', 'whiteRecip', 'pushedFail',
  'extend', 'extendLeader', 'extendReject', 'contra', 'contraPick', 'merlinReturn', 'morganaReturn', 'redOppose', 'selfContra', 'washTail', 'keepTail',
];

/**
 * 忠臣做不到的派隊（位元 2）：他是好人的話，照當時的任務結果，這一隊一定藏著紅方（不管紅方怎麼分配）。
 * 做得出這種隊的好人只有忠臣算錯，所以往紅讀，不往梅林讀；真人牌譜裡這樣派的人（派西看、不是拇指、還沒確定）約九成是紅，現在的讀法只給七成。
 */
export const PERCIVAL_IMPOSSIBLE = 1.2;

export interface PercivalWorldCfg {
  /** 其他人的派隊、外白讀幾成（忠臣視角 = 1）。 */
  leader: number;
  /** 位元 2。 */
  impossible: boolean;
}

/** 藍方派西、10 人局、兩根拇指、挑隊或投票。 */
export function percivalWorldApplies(obs: PlayerObservation): boolean {
  if (obs.myRole !== 'percival' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.redLoyalView === true || obs.publicLoyalView === true) return false;
  const t = obs.knownWizards ?? [];
  return (obs.allPlayerIds ?? []).length === 10 && t.length === 2 && t[0] !== t[1] && (obs.gamePhase === 'team_select' || obs.gamePhase === 'team_vote');
}

/**
 * 派了忠臣做不到的隊的人。只用他派隊當時已經出來的任務結果；他自己坐過的失敗任務照他的視角算（他知道自己沒出失敗牌）；
 * 要兩張失敗的局不算（帶一個紅還是會成功）；湖驗過人的不算（他知道的比公開紀錄多）。
 */
export function percivalImpossibleLeads(obs: PlayerObservation, twoFails: (round: number) => boolean): string[] {
  return percivalImpossibleActs(obs, twoFails).map((x) => x.seat);
}

/** 同上，連同讀到的是哪一次派隊（「第幾局-第幾次:座位」；一個人只讀第一次）：`ironReadBelief` 要知道這個動作付過了。 */
function percivalImpossibleActs(obs: PlayerObservation, twoFails: (round: number) => boolean): { seat: string; act: string }[] {
  const vh = obs.voteHistory ?? [];
  const me = obs.myPlayerId;
  const thumbs = obs.knownWizards ?? [];
  const out = new Map<string, string>();
  vh.forEach((v, j) => {
    const L = v.leader;
    if (L === me || thumbs.includes(L) || out.has(L) || twoFails(v.round) || !Array.isArray(v.team)) return;
    if ((obs.lakeHistory ?? []).some((l) => l.holderId === L && l.round < v.round)) return;
    const hit = (obs.questHistory ?? []).some((q) => {
      const at = vh.findIndex((r) => r.round === q.round && r.approved);
      const fails = failCards(q);
      return fails > 0 && at >= 0 && at < j && q.team.filter((id) => id !== L && !v.team.includes(id)).length < fails;
    });
    if (hit) out.set(L, `${v.round}-${v.attempt}:${L}`);
  });
  return [...out].map(([seat, act]) => ({ seat, act }));
}

/** 派西在兩個拇指世界裡讀的忠臣視角那幾項（`percivalLeaderReads`）。 */
const percivalWorldItems = (obs: PlayerObservation, st: LoyalFlowStrengths, evidenceOnce: number): LoyalFlowItem[] =>
  contraOnce(percivalLeaderVision(obs, loyalFlowItems(obs, FLOW_ROUNDS_1210, undefined, st, { reads1215: true, late: 7 })).filter((x) => PERCIVAL_LEADER_TERMS.includes(x.term)), evidenceOnce, st);

/**
 * `percivalWorldWeights` 照某一個動作，在每個世界乘進去的對數權重（各自的拇指世界裡比；沒讀到 = null）。`ironReadBelief` 補同一個動作之前先扣掉這一份。
 * `baseOf` 和 `percivalWorldWeights` 給的是同一份。
 */
export function percivalWorldActLogs(
  obs: PlayerObservation,
  base: { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number },
  cfg: PercivalWorldCfg,
  st: LoyalFlowStrengths,
  twoFails: (round: number) => boolean,
  baseOf: (act: string) => readonly number[] | null,
  evidenceOnce = 0,
): (act: string) => number[] | null {
  const items = cfg.leader > 0 ? percivalWorldItems(obs, st, evidenceOnce) : [];
  const bad = cfg.impossible ? percivalImpossibleActs(obs, twoFails) : [];
  return (act) => {
    const read = items.filter((x) => x.act === act);
    const hit = bad.filter((x) => x.act === act).map((x) => base.bitOf(x.seat));
    if (read.length === 0 && hit.length === 0) return null;
    const out = base.worlds.map((w) => PERCIVAL_IMPOSSIBLE * hit.filter((b) => (w & b) !== 0).length);
    for (const M of obs.knownWizards ?? []) {
      const on = base.worlds.map((w, i) => (w & base.bitOf(M)) !== 0 && base.wts[i] > 0);
      const mine = read.filter((x) => !(x.offIfRed ?? []).includes(M)).map((x) => ({ ...x, offIfRed: undefined }));
      const lp = mine.length > 0 ? loyalFlowLogs(mine, base.worlds, base.bitOf, st, { dedupe: true, baseOf, wts: base.wts.map((x, i) => (on[i] ? x : 0)) }) : null;
      if (lp) on.forEach((o, i) => { if (o) out[i] += cfg.leader * lp[i]; });
    }
    return out;
  };
}

/**
 * 每個拇指世界裡各自重分配其他人的紅藍；兩個世界各佔多少不變（讀其他人不當成拇指的證據）。
 * `baseOf`：同一個動作在原本的後驗裡已經讀了多少（一個動作只算一次，和忠臣視角同一套）。沒有改到 = null。
 */
export function percivalWorldWeights(
  obs: PlayerObservation,
  base: { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number },
  cfg: PercivalWorldCfg,
  st: LoyalFlowStrengths,
  twoFails: (round: number) => boolean,
  baseOf: (acts: ReadonlySet<string>) => (act: string) => readonly number[] | null,
  evidenceOnce = 0,
): number[] | null {
  const thumbs = obs.knownWizards ?? [];
  const items = cfg.leader > 0 ? percivalWorldItems(obs, st, evidenceOnce) : [];
  const bad = cfg.impossible ? percivalImpossibleLeads(obs, twoFails).map(base.bitOf).filter((b) => b !== 0) : [];
  if (items.length === 0 && bad.length === 0) return null;
  const of = items.length > 0 ? baseOf(new Set(items.map((x) => x.act).filter((a): a is string => typeof a === 'string'))) : undefined;
  const wts = [...base.wts];
  let any = false;
  for (const [X, M] of [[thumbs[0], thumbs[1]], [thumbs[1], thumbs[0]]] as const) {
    const bx = base.bitOf(X);
    const bm = base.bitOf(M);
    const on = base.worlds.map((w, i) => (w & bx) === 0 && (w & bm) !== 0 && base.wts[i] > 0);
    const mine = items.filter((x) => !(x.offIfRed ?? []).includes(M)).map((x) => ({ ...x, offIfRed: undefined }));
    const lp = mine.length > 0 ? loyalFlowLogs(mine, base.worlds, base.bitOf, st, { dedupe: true, baseOf: of, wts: base.wts.map((x, i) => (on[i] ? x : 0)) }) : null;
    const add = base.worlds.map((w, i) => (lp ? cfg.leader * lp[i] : 0) + PERCIVAL_IMPOSSIBLE * bad.reduce((n, b) => n + ((w & b) !== 0 ? 1 : 0), 0));
    const mx = Math.max(...add.filter((_, i) => on[i]));
    if (!Number.isFinite(mx)) continue;
    let before = 0;
    let after = 0;
    on.forEach((o, i) => { if (o) { before += wts[i]; after += wts[i] * Math.exp(add[i] - mx); } });
    if (!(after > 0) || !Number.isFinite(after)) continue;
    on.forEach((o, i) => { if (o) { const x = (wts[i] * Math.exp(add[i] - mx) * before) / after; if (x !== wts[i]) any = true; wts[i] = x; } });
  }
  return any ? wts : null;
}
