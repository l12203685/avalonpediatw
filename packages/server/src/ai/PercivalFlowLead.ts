/**
 * 派西照資訊流挑隊（`AgentTuning.percivalFlowLead`；Edward 派西校正 Spot 2、Spot 3，`docs/ai/PERCIVAL_CALIBRATION.md`）。
 *
 * 2026-12-11 改成 Edward 的「兩個世界、交集、極化 vs 平滑」（原話見文件末段；取代「帶姆指 ×0.8＋三個例外」）：
 *
 * 第一層：資訊解讀（還沒到挑隊）
 *   - 五種候選其實只來自兩個世界：A 梅 B 娜（世界 A）、A 娜 B 梅（世界 B）。
 *   - 每個世界各自的後驗 = 派西的後驗限制在那個世界（忠臣視角的讀法＋公開資訊＋那根姆指的派法當梅林資訊，`percivalMerlinInfo`）。
 *   - 世界的權重 = 兩個世界在派西後驗裡的質量（忠臣視角的概似 × 姆指／梅林資訊的概似）。
 *     另外算一份純忠臣視角（把自己當忠臣、不看姆指）的兩個世界比例：預設只用來說明「忠臣視角偏信哪個世界」；
 *     `params.leanFromLoyal` 時交集湊不滿一隊的偏信照它（Codex 審查 High；預設關——Spot 3 會改派 5678，見文件「Codex 獨立審查後」）。
 *   - 共同資訊（交集）：兩個世界都認為偏好（P(紅) ≤ `PERCIVAL_FLOW_COMMON_GOOD`）或都認為偏壞（≥ `PERCIVAL_FLOW_COMMON_BAD`）的座位——可信度最高。
 *
 * 第二層：挑隊——極化 vs 平滑（2026-12-11 第 2 輪審查後）
 *   每一隊（大小正確、有自己、可以派）的分數 = W'_A × 乾淨_A × 梅林位置_A ＋ W'_B × 乾淨_B × 梅林位置_B，再乘 vouch、lake（Spot 2）。
 *   - W' = 兩個世界的權重各取 β 次方再正規化（「偏信 A 的資訊多一點」；連續的，50/50 還是 50/50）。
 *     β 跟交集走：交集湊得滿一隊 → β = 1（照實際權重，交集決定）；交集一個人都沒有 → β = `PERCIVAL_FLOW_LEAN`（兩個世界不相交時偏信多一點）；
 *     中間照「共同偏好人數 ÷ (隊伍人數 − 1)」線性內插。
 *   - 派姆指 X ＝ 極化：只在「X 是梅林」的世界可能乾淨（另一個世界 X 是紅，乾淨 = 0，沒有容錯）；
 *     而且在 X 是梅林的世界，X 的位置價值 θ（`PERCIVAL_FLOW_MERLIN_SLOT`）：「派梅林＝多一個忠臣被丟在選擇外」＋梅林上隊幫刺客認人。
 *     公開確定層已經認定 X 鐵藍時（梅林早就被公開認出來）θ = 1。
 *   - 兩根都不派 ＝ 平滑：兩個世界都可能乾淨（有容錯）。
 *   - 交集湊得滿一隊（自己＋共同偏好 ≥ 隊伍人數；兩個世界都還在）：先從交集挑（「AB 都不派，最平化、容錯率最高」「前提是共同資訊有空間」）；
 *     極化的隊要分數（已經乘 θ）贏過交集最好的隊才離開交集，離開時照分數挑最好的隊（交集外的平滑隊比極化好就派平滑）。
 *   - 交集湊不滿一隊：照分數。偏信世界裡的好人先、姆指本人其次、另一個世界的好人最後（Edward 的例子：0 ＋ 2、3 ＋ 4 ＞ A ＞ 8）；
 *     平滑隊在偏信世界都不夠乾淨時（Spot 3：沒有共同偏好）才極化。這些不是例外，是同一個分數的結果。
 *   - 只剩一個世界（公開資訊、自己的湖、任務結果排除了另一個）：就是已知的世界——梅林已知，挑那個世界最乾淨的隊（梅林照 θ；公開鐵藍時 θ = 1）。
 *   - 強制局（第 5 次提議）不投票，只看開不開藍：分數 = 整個後驗的乾淨機率 × vouch／lake（θ = 1、不打折、不偏信）。
 *   - 不同時帶兩根姆指；不帶確定紅（`provenRedBar`）；不違反鐵邏輯（`ironTeamBreach`）；第 1 局照 10/14 裁定不帶姆指
 *     （`percivalNoThumbsR1`，只有姆指派姆指的例外 `percivalR1ThumbOnThumb`）。
 *   - 同分（分數量化到 1e-12 的格子，全序、跟列舉順序無關）：先不帶姆指（平滑），再照隊伍＋局面的雜湊，最後照隊伍字串（不照座位序、不用亂數，解釋重播一定同一隊）。
 *
 * 觸發：派西當隊長（10 人局、第 1 局第 2 次提議起或第 2 局；1-1 歸 `percivalR1Seats`），而且資訊流（`flowRead1210`）或梅林資訊真的改到後驗。
 * 其他時候回傳原本的動作。最後一步仍是 `enforceIronRules`。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesWorlds, flowReadFired } from './belief/BayesBelief';
import { buildCertainty } from './belief/Certainty';
import { provenRedBar } from './ProvenRed';
import { ironTeamBreach } from './IronGate';
import { ironViewNow } from './IronRead';
import { currentLakeHolder } from './BlueRound47';
import { percivalNoThumbsR1Active, percivalR1ThumbException } from './PercivalThumbs';
import { publicView93 } from './Round93';

/**
 * 梅林位置的價值 θ（只在「這根姆指是梅林」的世界乘）：「派梅林＝多一個忠臣被丟在選擇外」＋梅林上隊幫刺客認人。
 * 照 Edward 的答案定（不是牌譜擬合）：β = 3 時 Spot 3 要派 3 → θ ＞ 0.56；他的例子要 4 ＞ A → θ ＜ 0.69（預設、練習房四種情況取最緊的）；0.6。
 */
export const PERCIVAL_FLOW_MERLIN_SLOT = 0.6;
/**
 * 偏信的次方 β（交集一個人都沒有時；交集越多越接近 1，湊得滿一隊時 = 1）：兩個世界的權重各取 β 次方再正規化。
 * 「兩個世界不相交時忠臣視角決定偏信哪個世界」「偏信 A 的資訊多一點」——連續的（50/50 還是 50/50，沒有斷點），取代 2026-12-11 第一版的 τ = 0.5 斷點。
 */
export const PERCIVAL_FLOW_LEAN = 3;
/** 共同資訊：兩個世界的 P(紅) 都不超過這個 → 兩個世界都認為偏好。 */
export const PERCIVAL_FLOW_COMMON_GOOD = 0.3;
/** 共同資訊：兩個世界的 P(紅) 都至少這個 → 兩個世界都認為偏壞。 */
export const PERCIVAL_FLOW_COMMON_BAD = 0.55;
/** 被別的偏藍隊長派過的人（每人）。 */
export const PERCIVAL_FLOW_VOUCH = 1.05;
/** 持湖者在隊上。 */
export const PERCIVAL_FLOW_LAKE = 0.98;

/** 診斷計數（不影響決策；解釋重播不算）。 */
export const percivalFlowLeadStats = { decisions: 0, replaced: 0, thumbSent: 0, smooth: 0 };

/** 這一個決定要不要走（不含「後驗有沒有被改到」）。 */
export function percivalFlowLeadApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (!((tuning.percivalFlowLead ?? 0) > 0)) return false;
  if (obs.myRole !== 'percival' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return false;
  if (obs.gamePhase !== 'team_select' || obs.currentLeader !== obs.myPlayerId || obs.playerCount !== 10 || (obs.allPlayerIds ?? []).length !== 10) return false;
  if (!thumbsOf(obs)) return false;
  const round = obs.currentRound ?? 1;
  if (round === 1) return (obs.voteHistory ?? []).some((v) => v.round === 1);
  return round === 2;
}

/** 兩根不同、都在桌上、都不是自己的姆指；不是的話 null。 */
function thumbsOf(obs: PlayerObservation): [string, string] | null {
  const t = obs.knownWizards ?? [];
  const ids = obs.allPlayerIds ?? [];
  if (t.length !== 2 || t[0] === t[1] || !ids.includes(t[0]) || !ids.includes(t[1]) || t.includes(obs.myPlayerId)) return null;
  return [t[0], t[1]];
}

/** 隊伍的型：平滑（兩根都不派）、極化在 A（派 A）、極化在 B（派 B）。 */
export type PercivalTeamKind = 'smooth' | 'polarA' | 'polarB';

/** 兩個世界的讀法。 */
export interface PercivalTwoWorlds {
  /** [A, B]：世界 A = A 是梅林（B 是莫甘娜）。 */
  thumbs: [string, string];
  /** 兩個世界的權重（派西後驗；加起來 1）。 */
  weight: [number, number];
  /**
   * 挑隊用的權重：偏信的來源取 β 次方再正規化（β 見 `PERCIVAL_FLOW_LEAN`；交集湊得滿一隊時 = weight）。
   * 預設偏信的來源＝weight；`params.leanFromLoyal` 時＝純忠臣視角的比例和 weight 照交集比例內插（`leanSourceOf`）。
   */
  leanWeight: [number, number];
  /** 偏信的方向和強度有用到忠臣視角（`params.leanFromLoyal`、交集湊不滿一隊、而且忠臣視角算得出來）。 */
  leanFromLoyal: boolean;
  /** 交集佔一隊（扣掉自己）的比例：0 = 兩個世界不相交，1 = 交集湊得滿一隊（說明用：`leanFromLoyal` 時是純忠臣視角還是和後驗混合）。 */
  overlap: number;
  /** 兩個世界各自有沒有質量（只剩一個 = 已知的世界）。 */
  alive: [boolean, boolean];
  /** 純忠臣視角（自己當忠臣、不看姆指）的兩個世界比例 [A, B]（說明用；`params.leanFromLoyal` 時也決定偏信）。沒要求、算不出來、只剩一個世界、強制局 = null。 */
  loyalWeight: [number, number] | null;
  /** 每個世界裡每個座位的 P(紅)（沒有質量的世界照另一個世界）。 */
  red: [Map<string, number>, Map<string, number>];
  /** 共同資訊：兩個世界都偏好／都偏壞的座位（不含自己、姆指）。 */
  commonGood: string[];
  commonBad: string[];
  /** 交集有沒有空間：自己＋共同偏好的人湊得滿一隊。 */
  room: boolean;
  /** 偏信的世界（leanWeight 大的；說明用）。 */
  lean: 0 | 1;
  /** 兩個世界一樣重（差距在 `PERCIVAL_FLOW_EVEN` 內）：說明寫「不偏信」（分數本來就對稱，不讓座位序／姆指順序決定偏信哪邊）。 */
  even: boolean;
  forced: boolean;
}

export interface PercivalScored {
  team: string[];
  kind: PercivalTeamKind;
  /** 兩個世界各自的乾淨機率（不含梅林位置價值、vouch、lake）。 */
  clean: [number, number];
  /** 整個後驗的乾淨機率（兩根同色的世界也算；不含 θ、vouch、lake）。 */
  whole: number;
  /** vouch × lake 的乘數（說明用：這隊贏是不是靠被偏藍的隊長派過／沒帶持湖的人）。 */
  bonus: number;
  score: number;
  /** 平滑、而且自己以外的人全是共同偏好（從交集挑出來的隊）。 */
  fromCommon: boolean;
}

export interface PercivalFlowPick {
  team: string[];
  score: number;
  kind: PercivalTeamKind;
  /** 這隊是從交集挑出來的（平滑、自己以外全是共同偏好）。 */
  fromCommon: boolean;
  /** P(thumbs[0] 是梅林)（= weight[0]）。 */
  pFirstMerlin: number;
  worlds: PercivalTwoWorlds;
  /** 每一型最好的隊（說明用：平滑的最好是哪隊、派 A／派 B 的最好是哪隊）。 */
  best: Partial<Record<PercivalTeamKind, PercivalScored>>;
  /** 從交集挑出來的最好的隊（沒有 = null）。 */
  bestCommon: PercivalScored | null;
  /** 所有可以派的隊裡，整個後驗乾淨機率最高的隊（說明用：強制局的隊是不是「最有機會全是好人」）。 */
  bestWhole: PercivalScored;
  /** 被別的偏藍隊長（不含自己、姆指）派過的人。 */
  vouched: string[];
  /** 持湖的人（自己持湖 = null；帶他的隊乘 `PERCIVAL_FLOW_LAKE`）。 */
  lakeHolder: string | null;
  /** 任意一隊的分數（不能派的隊 = null）；測試、說明用。 */
  scoreOf: (team: readonly string[]) => PercivalScored | null;
}

/** 同分的順序：隊伍＋局面的雜湊（FNV-1a；不照座位序，也不用亂數——解釋重播和實際決定一定一樣）。 */
function tieKey(obs: PlayerObservation, team: readonly string[]): number {
  const s = `pfl|${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${(obs.voteHistory ?? []).length}|${[...team].sort().join(',')}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

const SCORE_TOL = 1e-12;

/**
 * 「a 比 b 好」：分數（量化到 SCORE_TOL 的格子）高；同一格先平滑，再照雜湊，最後照隊伍字串。
 * 這是全序（Codex 審查 Low：原本「差在 1e-12 內算同分」不可遞移，0、0.75e-12、1.5e-12 三隊的結果會跟列舉順序有關）。
 */
export function percivalFlowBetter(obs: PlayerObservation): (a: Pick<PercivalScored, 'team' | 'kind' | 'score'>, b: Pick<PercivalScored, 'team' | 'kind' | 'score'>) => boolean {
  const bucket = (x: number): number => Math.round(x / SCORE_TOL);
  const teamKey = (t: readonly string[]): string => [...t].sort().join(',');
  return (a, b) => {
    const qa = bucket(a.score);
    const qb = bucket(b.score);
    if (qa !== qb) return qa > qb;
    if ((a.kind === 'smooth') !== (b.kind === 'smooth')) return a.kind === 'smooth';
    const ha = tieKey(obs, a.team);
    const hb = tieKey(obs, b.team);
    if (ha !== hb) return ha < hb;
    return teamKey(a.team) < teamKey(b.team);
  };
}
/** 兩個世界的權重差在這以內 = 一樣重（不偏信）。 */
const PERCIVAL_FLOW_EVEN = 1e-9;

/** 純忠臣視角的兩個世界比例（自己當忠臣、不看姆指）；說明用（`params.leanFromLoyal` 時也決定偏信）。 */
function loyalSplit(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, A: string, B: string): [number, number] | null {
  try {
    const lo: PlayerObservation = { ...obs, myRole: 'loyal', knownWizards: [] };
    const p = bayesWorlds(lo, bayesOptionsOf({ ...tuning, percivalMerlinInfo: 0 }));
    const ba = p.bitOf(A);
    const bb = p.bitOf(B);
    let a = 0;
    let b = 0;
    p.worlds.forEach((w, i) => { if ((w & ba) === 0 && (w & bb) !== 0) a += p.wts[i]; else if ((w & bb) === 0 && (w & ba) !== 0) b += p.wts[i]; });
    return a + b > 0 ? [a / (a + b), b / (a + b)] : null;
  } catch {
    return null;
  }
}

/**
 * 測試、校正用：覆寫 θ（梅林位置）與偏信的次方 β（不給、或不是有效的數就用常數）；
 * `leanFromLoyal`：交集湊不滿一隊時，偏信的來源改成純忠臣視角的比例（`leanSourceOf`；預設關，見 `percivalFlowPick` 裡的說明）。
 */
export interface PercivalFlowParams { slot?: number; lean?: number; leanFromLoyal?: boolean }

/**
 * 偏信的次方：兩個世界的權重各取 β 次方再正規化（W'_k ∝ W_k^β）。
 * 交集湊得滿一隊（共同偏好 ≥ 隊伍人數 − 1）→ β = 1（照實際權重，不另外偏信：交集決定）；交集一個人都沒有 → β = `PERCIVAL_FLOW_LEAN`；
 * 中間照交集佔一隊的比例線性內插。50/50 時任何 β 都還是 50/50（沒有斷點）。
 */
function leanPower(commonGood: number, size: number, lean: number): number {
  return 1 + (lean - 1) * (1 - overlapOf(commonGood, size));
}

/** 交集佔一隊（扣掉自己）的比例：0 = 兩個世界不相交，1 = 交集湊得滿一隊。 */
function overlapOf(commonGood: number, size: number): number {
  return size > 1 ? Math.min(1, commonGood / (size - 1)) : 1;
}

/**
 * 偏信的來源（取 β 次方之前）：交集一個人都沒有 → 純忠臣視角的兩個世界比例（「兩個世界不相交時忠臣視角決定偏信哪個世界」）；
 * 交集湊得滿一隊 → 派西的後驗（交集決定）；中間照交集比例線性內插。忠臣視角算不出來（null、不是有限的數）→ 派西的後驗。
 */
export function leanSourceOf(weight: readonly [number, number], loyal: readonly [number, number] | null, overlap: number): [number, number] {
  if (!loyal || !Number.isFinite(loyal[0]) || !Number.isFinite(loyal[1]) || !(loyal[0] + loyal[1] > 0)) return [weight[0], weight[1]];
  const l0 = loyal[0] / (loyal[0] + loyal[1]);
  const ov = Math.min(1, Math.max(0, overlap));
  const a = ov * weight[0] + (1 - ov) * l0;
  return [a, 1 - a];
}

function validSlot(x: number | undefined): boolean { return typeof x === 'number' && Number.isFinite(x) && x >= 0; }
function validLean(x: number | undefined): boolean { return typeof x === 'number' && Number.isFinite(x) && x >= 1; }

/** 兩個世界的讀法與每一隊的分數（不檢查閘門以外的條件）；沒有可以派的隊、或兩個世界都沒有質量時 null。 */
export function percivalFlowPick(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  opts: { loyalView?: boolean; params?: PercivalFlowParams } = {},
): PercivalFlowPick | null {
  const thumbs = thumbsOf(obs);
  if (!thumbs) return null;
  const [A, B] = thumbs;
  const ids = obs.allPlayerIds;
  const me = obs.myPlayerId;
  if (!ids.includes(me)) return null;
  const round = obs.currentRound ?? 1;
  const size = AVALON_CONFIG[obs.playerCount]?.questTeams[round - 1] ?? 0;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  if (!(size > 0) || size > ids.length) return null;
  // 覆寫值要是有限的數（θ ≥ 0、β ≥ 1），不然用預設（Codex 審查 Low：NaN 會讓每一隊的分數都不是數字、默默退回原本的隊）。
  const THETA = validSlot(opts.params?.slot) ? opts.params!.slot! : PERCIVAL_FLOW_MERLIN_SLOT;
  const LEAN = validLean(opts.params?.lean) ? opts.params!.lean! : PERCIVAL_FLOW_LEAN;
  const post = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0 || post.wts.length !== post.worlds.length) return null;
  const ba = post.bitOf(A);
  const bb = post.bitOf(B);
  // 世界類別：0 = A 是梅林（A 藍 B 紅）、1 = B 是梅林；其他（兩根同色）= −1。
  const cls: number[] = post.worlds.map((w): number => ((w & ba) === 0 && (w & bb) !== 0 ? 0 : (w & bb) === 0 && (w & ba) !== 0 ? 1 : -1));
  const mass: [number, number] = [0, 0];
  let total = 0;
  post.worlds.forEach((_, i) => { total += post.wts[i]; const k = cls[i]; if (k === 0 || k === 1) mass[k] += post.wts[i]; });
  // 審查 #1（第 2 輪）：只剩一個世界（公開資訊、自己的湖、任務結果排除了另一個）也要能挑——那就是「已知的世界」。
  if (!(mass[0] + mass[1] > 0) || !(total > 0)) return null;
  const alive: [boolean, boolean] = [mass[0] > 0, mass[1] > 0];
  const weight: [number, number] = [mass[0] / (mass[0] + mass[1]), mass[1] / (mass[0] + mass[1])];
  const redIn = (k: 0 | 1): Map<string, number> => new Map(ids.map((id) => {
    const b = post.bitOf(id);
    let r = 0;
    post.worlds.forEach((w, i) => { if (cls[i] === k && (w & b) !== 0) r += post.wts[i]; });
    return [id, r / mass[k]] as const;
  }));
  // 沒有質量的世界：讀法照另一個（只有一個已知世界；共同資訊 = 那個世界的讀法）。
  const live = alive[0] ? 0 : 1;
  const redLive = redIn(live);
  const red: [Map<string, number>, Map<string, number>] = [alive[0] ? (live === 0 ? redLive : redIn(0)) : redLive, alive[1] ? (live === 1 ? redLive : redIn(1)) : redLive];
  const plain = ids.filter((id) => id !== me && id !== A && id !== B);
  const commonGood = plain.filter((id) => Math.max(red[0].get(id)!, red[1].get(id)!) <= PERCIVAL_FLOW_COMMON_GOOD);
  const commonBad = plain.filter((id) => Math.min(red[0].get(id)!, red[1].get(id)!) >= PERCIVAL_FLOW_COMMON_BAD);
  const forced = (obs.failCount ?? 0) >= 4;
  const room = commonGood.length >= size - 1;
  const overlap = overlapOf(commonGood.length, size);
  const both = alive[0] && alive[1];
  // 偏信的來源（Codex 審查 High，2026-12-11）：預設是派西的後驗（忠臣視角的概似 × 姆指／梅林資訊的概似）。
  // 「只照純忠臣視角偏信」（`params.leanFromLoyal`）會讓 Spot 3 改派 5678：3 坐過失敗的 378，純忠臣視角 29:71 偏 6 是梅林（Edward 的強度也是 21:79），
  // Edward 選 3 靠的是 3 的派法像梅林（姆指那一層）。這個衝突記在 `docs/ai/PERCIVAL_CALIBRATION.md`「Codex 審查後」，等 Edward 裁定，預設不改。
  const fromLoyal = opts.params?.leanFromLoyal === true;
  const loyalWeight = both && !forced && (opts.loyalView || (fromLoyal && overlap < 1)) ? loyalSplit(tuning, obs, A, B) : null;
  const leanBase = leanSourceOf(weight, fromLoyal && overlap < 1 ? loyalWeight : null, overlap);
  const beta = leanPower(commonGood.length, size, LEAN);
  const pw: [number, number] = [leanBase[0] > 0 ? leanBase[0] ** beta : 0, leanBase[1] > 0 ? leanBase[1] ** beta : 0];
  const pz = pw[0] + pw[1];
  // 只剩一個世界時 leanBase = weight（沒有質量的世界是 0）；算不出來（不是有限的數）→ 照派西的後驗。
  const leanWeight: [number, number] = pz > 0 && Number.isFinite(pz) ? [pw[0] / pz, pw[1] / pz] : [weight[0], weight[1]];
  const worlds: PercivalTwoWorlds = {
    thumbs: [A, B],
    weight,
    leanWeight,
    leanFromLoyal: fromLoyal && overlap < 1 && loyalWeight !== null && Number.isFinite(loyalWeight[0]),
    overlap,
    alive,
    loyalWeight,
    red,
    commonGood,
    commonBad,
    room,
    lean: leanWeight[1] > leanWeight[0] ? 1 : 0,
    even: Math.abs(leanWeight[0] - leanWeight[1]) <= PERCIVAL_FLOW_EVEN,
    forced,
  };
  // 梅林位置價值：公開確定層已經認定這根鐵藍（梅林早就被認出來）→ 1。
  let pub: ReturnType<typeof buildCertainty> | null = null;
  if (!forced) { try { pub = buildCertainty(publicView93(obs)); } catch { pub = null; } }
  const slot = (t: string): number => (forced || (pub && pub.isCertGood(t)) ? 1 : THETA);
  const slotA = slot(A);
  const slotB = slot(B);
  // 第 1 局不帶姆指的裁定（例外：另一根姆指當隊長時放進隊的那一根）。
  const r1NoThumbs = percivalNoThumbsR1Active(tuning as AgentTuning, obs);
  const r1Allowed = r1NoThumbs ? percivalR1ThumbException(tuning as AgentTuning, obs) : null;
  const thumbOk = (t: string): boolean => !r1NoThumbs || t === r1Allowed;
  const barred = new Set(provenRedBar(tuning, obs));
  const lake = currentLakeHolder(obs);
  const pRed = new Map(ids.map((id) => { const b = post.bitOf(id); return [id, post.worlds.reduce((a, w, i) => a + ((w & b) !== 0 ? post.wts[i] : 0), 0) / total] as const; }));
  // 被別的偏藍隊長派過的人。姆指自己的提議不算（審查 #5，第 2 輪）：姆指的派法已經在每個世界裡當梅林資訊讀過，再 vouch 一次是重複算。
  const vouched = new Set<string>();
  for (const v of obs.voteHistory ?? []) {
    if (v.attempt >= 5 || v.leader === me || v.leader === A || v.leader === B || (pRed.get(v.leader) ?? 1) >= 0.5) continue;
    for (const id of v.team ?? []) if (id !== v.leader && id !== me) vouched.add(id);
  }
  const view = ironViewNow(obs);
  const bonus = (team: readonly string[]): number => {
    let x = 1;
    for (const id of team) if (vouched.has(id)) x *= PERCIVAL_FLOW_VOUCH;
    // 持湖者是自己時不扣（審查 #4）。
    if (lake && lake !== me && team.includes(lake)) x *= PERCIVAL_FLOW_LAKE;
    return x;
  };
  const legal = (team: readonly string[]): boolean => {
    if (team.length !== size || !team.includes(me) || new Set(team).size !== size || team.some((id) => !ids.includes(id))) return false;
    if (team.includes(A) && team.includes(B)) return false;
    if ((team.includes(A) && !thumbOk(A)) || (team.includes(B) && !thumbOk(B))) return false;
    if (team.some((id) => barred.has(id))) return false;
    return ironTeamBreach(obs, [...team], view).length === 0;
  };
  const commonSet = new Set(commonGood);
  const evaluate = (team: readonly string[]): PercivalScored => {
    let mask = 0;
    for (const id of team) mask |= post.bitOf(id);
    const sendA = team.includes(A);
    const sendB = team.includes(B);
    const c: [number, number] = [0, 0];
    let all = 0;
    post.worlds.forEach((w, i) => {
      let x = w & mask;
      let n = 0;
      while (x) { x &= x - 1; n++; }
      if (n >= need) return;
      all += post.wts[i];
      const k = cls[i]; if (k === 0 || k === 1) c[k] += post.wts[i];
    });
    const clean: [number, number] = [alive[0] ? c[0] / mass[0] : 0, alive[1] ? c[1] / mass[1] : 0];
    const whole = all / total;
    const fromCommon = !sendA && !sendB && team.every((id) => id === me || commonSet.has(id));
    let score: number;
    if (forced) {
      // 強制局只看開不開藍：整個後驗的乾淨機率（兩根同色的世界也算）× vouch／lake。
      // Codex 審查 Medium（vouch 會讓後驗比較髒的隊贏）：拿掉 vouch 的話 Spot 2 預設設定變成 6、8、0 同分（後驗對稱）、7 少 0.0012 → 派 589，
      // Edward 的「7 ＞ 6／8 ＞ 0」（1 派過 137）正是 vouch 這個後驗沒算到的資訊，所以保留；說明文字照實寫（`whole`，見 `percivalFlowPlain`）。
      score = whole * bonus(team);
    } else {
      // 兩個世界照偏信後的權重加起來；派姆指 X 在「X 是梅林」的世界乘 θ（另一個世界 X 是紅，隊本來就不乾淨）。
      const valued: [number, number] = [clean[0] * (sendA ? slotA : 1), clean[1] * (sendB ? slotB : 1)];
      score = (leanWeight[0] * valued[0] + leanWeight[1] * valued[1]) * bonus(team);
    }
    return { team: [...team], kind: sendA ? 'polarA' : sendB ? 'polarB' : 'smooth', clean, whole, bonus: bonus(team), score, fromCommon };
  };
  // 所有大小正確、有自己（審查 #4）、可以派的隊。
  const others = ids.filter((id) => id !== me);
  const scored: PercivalScored[] = [];
  const walk = (start: number, cur: string[]): void => {
    if (cur.length === size) { if (legal(cur)) scored.push(evaluate(cur)); return; }
    for (let k = start; k <= others.length - (size - cur.length); k++) walk(k + 1, [...cur, others[k]]);
  };
  walk(0, [me]);
  const finite = scored.filter((s) => Number.isFinite(s.score));
  if (finite.length === 0) return null;
  const better = percivalFlowBetter(obs);
  const best: Partial<Record<PercivalTeamKind, PercivalScored>> = {};
  let bestCommon: PercivalScored | null = null;
  let top = finite[0];
  for (const s of finite) {
    if (better(s, top)) top = s;
    const cur = best[s.kind];
    if (!cur || better(s, cur)) best[s.kind] = s;
    if (s.fromCommon && (!bestCommon || better(s, bestCommon))) bestCommon = s;
  }
  // 交集湊得滿一隊（兩個世界都還在、不是強制局）：先從交集挑（交集的資訊可信度最高）。
  // 只有極化的隊（已經乘 θ）贏過交集最好的隊時才離開交集——既然要離開，就照分數挑最好的隊（審查第 3 輪 #1a：
  // 交集外兩根都不派的隊比極化的隊好時，不能為了「平滑只從交集挑」反而去極化）。
  // 只剩一個世界時沒有「兩個世界的交集」可言，照分數挑那個世界最好的隊（審查第 3 輪 #1b）。
  let chosen = top;
  if (alive[0] && alive[1] && room && !forced && bestCommon) {
    const common = bestCommon;
    chosen = finite.some((s) => s.kind !== 'smooth' && better(s, common)) ? top : common;
  }
  return {
    team: chosen.team,
    score: chosen.score,
    kind: chosen.kind,
    fromCommon: chosen.fromCommon,
    pFirstMerlin: weight[0],
    worlds,
    best,
    bestCommon,
    // 照 whole 的實際值比（不量化；Codex 第 2 輪：說明裡「最乾淨」要是嚴格的最大值），同值再照 better 的順序。
    bestWhole: finite.reduce((m, x) => (x.whole > m.whole || (x.whole === m.whole && better({ ...x, score: x.whole }, { ...m, score: m.whole })) ? x : m)),
    vouched: [...vouched],
    lakeHolder: lake && lake !== me ? lake : null,
    scoreOf: (team) => (legal(team) ? evaluate(team) : null),
  };
}

/**
 * `HeuristicAgent.act0` 的掛點：適用而且後驗被改到時換成 `percivalFlowPick` 的隊，其他時候原樣回傳。
 * `record: false`（解釋重播）不動診斷計數。
 */
export function percivalFlowLeadTeam(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  action: AgentAction,
  opts: { record?: boolean } = {},
): AgentAction {
  if (action.type !== 'team_select' || !percivalFlowLeadApplies(tuning, obs)) return action;
  if (!flowReadFired(obs, bayesOptionsOf(tuning))) return action;
  const record = opts.record !== false;
  if (record) percivalFlowLeadStats.decisions += 1;
  const p = percivalFlowPick(tuning, obs);
  if (!p) return action;
  if (record) { if (p.kind === 'smooth') percivalFlowLeadStats.smooth += 1; else percivalFlowLeadStats.thumbSent += 1; }
  const same = p.team.length === action.teamIds.length && p.team.every((id) => action.teamIds.includes(id));
  if (same) return action;
  if (record) percivalFlowLeadStats.replaced += 1;
  return { ...action, teamIds: p.team };
}

/** 座位的白話（「4家」，10 號位「0家」）。 */
function seatText(obs: PlayerObservation, id: string): string {
  const n = obs.allPlayerIds.indexOf(id) + 1;
  return `${n === 10 ? 0 : n}家`;
}
function seatsText(obs: PlayerObservation, list: readonly string[]): string {
  if (list.length === 0) return '沒有人';
  // 照座位序（0 家排最後），不照傳進來的順序（隊伍的第一個是隊長自己）。
  const ds = list.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((x, y) => x - y).map((n) => (n === 10 ? 0 : n));
  return `${ds.join('、')}家`;
}

/**
 * 給人看的理由（純邏輯，不寫機率；`explain.ts` 用）：兩個世界、共同資訊、偏信哪個世界、這隊是極化還是平滑。
 */
export function percivalFlowPlain(obs: PlayerObservation, p: PercivalFlowPick): { rule: string; plain: string } {
  const [A, B] = p.worlds.thumbs;
  const w = p.worlds;
  const leanT = w.thumbs[w.lean];
  const otherT = w.thumbs[1 - w.lean];
  const single = !(w.alive[0] && w.alive[1]);
  const knownT = w.alive[0] ? A : B;
  const loyalLean = w.loyalWeight && Math.abs(w.loyalWeight[0] - w.loyalWeight[1]) > PERCIVAL_FLOW_EVEN ? (w.loyalWeight[0] > w.loyalWeight[1] ? A : B) : null;
  const worldsTxt = single
    ? `兩根姆指已經分出來：${seatText(obs, knownT)}是梅林（另一個世界被排除了），只剩一個世界`
    : `兩個世界：${seatText(obs, A)}梅林${seatText(obs, B)}莫甘娜，或反過來`;
  const common = single
    ? `這個世界裡偏好的是${seatsText(obs, w.commonGood)}，偏壞的是${seatsText(obs, w.commonBad)}`
    : `兩個世界都認為偏好的是${seatsText(obs, w.commonGood)}，都認為偏壞的是${seatsText(obs, w.commonBad)}`;
  const joined = single ? '' : w.even ? '合起來兩個世界一樣可信，不偏信哪一邊' : `合起來偏信${seatText(obs, leanT)}是梅林的世界`;
  // 強制局的分數不偏信（整個後驗的乾淨機率），不寫偏信哪個世界（Codex 第 2 輪；後面「強制局只看開不開藍」已經說了）。
  // `leanFromLoyal`：交集一個人都沒有才是「照忠臣視角」；有一些交集時是忠臣視角和合起來的讀法照交集比例混合（Gemini／Codex 第 2 輪）。
  const loyalSrc = w.overlap > 0 ? '把忠臣視角和合起來的讀法照交集的比例混在一起' : '照忠臣視角';
  const leanTxt = single
    ? ''
    : w.forced
      ? ''
      : w.leanFromLoyal
        ? w.even ? `兩個世界的交集湊不滿一隊，${loyalSrc}也分不出哪邊，不偏信哪一邊` : `兩個世界的交集湊不滿一隊，${loyalSrc}，偏信${seatText(obs, leanT)}是梅林的世界`
        : loyalLean ? `忠臣視角比較支持${seatText(obs, loyalLean)}是梅林，${joined}` : joined;
  // 兩隊的差別裡，讀法以外的資訊（vouch、湖）：a 有、b 沒有的被派過的人；b 帶了、a 沒帶的持湖者。
  const extraInfo = (a: PercivalScored, b: PercivalScored): string[] => {
    const out: string[] = [];
    const v = a.team.filter((id) => p.vouched.includes(id) && !b.team.includes(id));
    const vb = b.team.filter((id) => p.vouched.includes(id) && !a.team.includes(id));
    // 兩隊各有一樣多的被派過的人時互相抵掉，不寫。
    if (v.length > vb.length) out.push(`${seatsText(obs, v)}被偏藍的隊長派過（讀法沒算到的資訊）`);
    if (p.lakeHolder && b.team.includes(p.lakeHolder) && !a.team.includes(p.lakeHolder)) out.push(`那隊帶了持湖的${seatText(obs, p.lakeHolder)}`);
    return out;
  };
  let pick: string;
  if (w.forced) {
    // 這隊的後驗乾淨機率是不是最高：不是的話（vouch／湖讓它贏）照實說是哪個讀法以外的資訊補上的（Codex 審查 Medium、第 2 輪）。
    // 不是最乾淨的時候，絕不說「最有機會全是好人」。
    const mine = p.scoreOf(p.team);
    // 嚴格比較（不留容差）：有任何一隊更乾淨就不說「最有機會全是好人」。
    const top = !mine || mine.whole >= p.bestWhole.whole;
    const extra = mine && !top ? extraInfo(mine, p.bestWhole) : [];
    const why = top
      ? '這隊最有機會全是好人'
      : extra.length > 0
        ? `這隊照讀法沒有比最乾淨的隊（${seatsText(obs, p.bestWhole.team)}）乾淨，但${extra.join('，')}，所以選這隊`
        : `這隊照讀法沒有比最乾淨的隊（${seatsText(obs, p.bestWhole.team)}）乾淨，算進被偏藍的隊長派過的人和湖的資訊後還是選這隊`;
    // 強制局的分數是整個後驗（兩根同色的情況也算），帶姆指不代表信他是梅林（Codex 第 2 輪）。
    pick = p.kind === 'smooth'
      ? `強制局只看開不開藍，兩根姆指都不派：${why}`
      : single
        ? `強制局只看開不開藍：梅林${seatText(obs, p.kind === 'polarA' ? A : B)}也上，${why}`
        : `強制局只看開不開藍：這隊帶了姆指${seatText(obs, p.kind === 'polarA' ? A : B)}（強制局不分世界、不偏信，兩根同色的情況也算在內），${why}`;
  } else if (single) {
    // 公開確定層已經認定梅林鐵藍（θ = 1）：他就是一個乾淨的位置，不說「幫刺客認人」。
    // 這隊沒帶他 = 帶他的隊沒有比較好（Codex 審查 Low：不說「帶不帶一樣」——拿他換掉一個有風險的人可能更乾淨，那時就會帶他）。
    let pubKnown = false;
    try { pubKnown = buildCertainty(publicView93(obs)).isCertGood(knownT); } catch { pubKnown = false; }
    pick = p.kind === 'smooth'
      ? pubKnown
        ? `照這個世界挑隊：梅林${seatText(obs, knownT)}大家都已經知道是好人，算一個乾淨的位置，但帶他的隊沒有這隊好`
        : `照這個世界挑隊，不派梅林${seatText(obs, knownT)}（派梅林等於多丟一個忠臣在外面，也幫刺客認人；帶他的隊算進這個代價就沒有這隊好）`
      : pubKnown
        ? `照這個世界挑隊，梅林${seatText(obs, knownT)}也上（大家都已經知道他是好人，算一個乾淨的位置）`
        : `照這個世界挑隊，梅林${seatText(obs, knownT)}也上（算進派梅林的代價，這隊還是最好）`;
  } else if (p.kind === 'smooth') {
    // 只有這隊真的是從交集挑出來的，才說「交集夠湊滿一隊」（審查 #2c，第 2 輪）。
    // 交集的人數夠、但湊不出可以派的一隊（有人不能派）時，不說「交集湊不滿一隊」。
    // 交集湊得出一隊、但信某根姆指極化的隊更好，所以離開交集；交集外兩根都不派的這隊又比極化好（審查第 3 輪 #1a）。
    const noRoom = p.bestCommon
      ? '交集湊得出一隊，但信一根姆指去極化都比交集的隊好；不過交集外兩根都不派的這隊又更好'
      : w.room ? '交集的人雖然夠，但湊不出一隊可以派的' : '交集湊不滿一隊';
    pick = p.fromCommon
      ? '交集夠湊滿一隊，就從交集挑、兩根姆指都不派（平滑，兩個世界都站得住，容錯最高）'
      : w.even
        ? `${noRoom}；兩個世界一樣可信，兩根姆指都不派（平滑，兩邊都留容錯空間）`
        // 分數是兩個世界照偏信的比重加起來（Codex 第 2 輪：不說「挑偏信的世界的好人」——可能為了另一個世界的容錯或 vouch／湖選了在偏信的世界比較髒的人）。
        : `${noRoom}；把兩個世界照偏信的比重加起來挑最好的隊，不派${seatText(obs, leanT)}本人（平滑，留下認錯${seatText(obs, leanT)}的容錯空間），${seatText(obs, otherT)}也不派`;
  } else {
    const sent = p.kind === 'polarA' ? A : B;
    const k = p.kind === 'polarA' ? 0 : 1;
    const sm = p.best.smooth;
    const mine = p.scoreOf(p.team);
    // 交集湊得出可以派的一隊（bestCommon）才說「從交集挑的隊不如」。
    // 其他情況照實際的比較寫（Codex 審查 Medium：不說「平滑隊在兩個世界都不夠乾淨」——平滑隊在另一個世界可能很乾淨，是偏信後加起來輸）。
    // 讀法以外的資訊（vouch、湖）有沒有決定勝負：拿掉兩隊各自的乘數（score ÷ bonus）再比（Codex 第 2 輪）。
    // 決定勝負 → 照實說「照讀法那隊比較好，但……」；只是幫了一點 → 補「（也算進：……）」；這隊反而吃虧 → 不提。
    const rawOf = (x: PercivalScored): number => (x.bonus > 0 ? x.score / x.bonus : x.score);
    const vsInfo = (other: PercivalScored): { decisive: boolean; helped: boolean; txt: string } => {
      if (!mine) return { decisive: false, helped: false, txt: '' };
      const helped = mine.bonus > other.bonus + 1e-12;
      const ex = helped ? extraInfo(mine, other) : [];
      return { decisive: helped && rawOf(mine) < rawOf(other), helped, txt: ex.length > 0 ? ex.join('，') : '被偏藍的隊長派過的人和湖的資訊補上了差距' };
    };
    let why: string;
    if (!sm || !mine) {
      why = '沒有兩根都不派、又可以派的隊';
    } else {
      const v = vsInfo(sm);
      const smTxt = `兩根都不派最好的隊（${seatsText(obs, sm.team)}）`;
      if (v.decisive) {
        why = `${smTxt}照讀法（兩個世界照偏信的比重、扣掉派梅林的代價）比這隊好一點，但${v.txt}，所以這隊比較好`;
      } else if (sm.clean[k] < mine.clean[k]) {
        why = `${smTxt}在${seatText(obs, sent)}是梅林的世界沒有這隊乾淨；把另一個世界的容錯算進去、也扣掉派梅林的代價，照偏信的比重加起來還是這隊比較好${v.helped ? `（也算進：${v.txt}）` : ''}`;
      } else {
        why = `${smTxt}把兩個世界照偏信的比重加起來，還是比不上這隊（已經扣掉派梅林的代價）`;
      }
    }
    let commonTxt = `交集雖然湊得滿一隊，但從交集挑的隊還是不如信${seatText(obs, sent)}是梅林、派他上去（極化）`;
    if (p.bestCommon && mine) {
      const v = vsInfo(p.bestCommon);
      if (v.decisive) commonTxt = `交集雖然湊得滿一隊，從交集挑的隊照讀法也比較好一點，但${v.txt}，所以信${seatText(obs, sent)}是梅林、派他上去（極化）`;
      else if (v.helped) commonTxt = `交集雖然湊得滿一隊，但從交集挑的隊還是不如信${seatText(obs, sent)}是梅林、派他上去（極化；也算進：${v.txt}）`;
    }
    pick = p.bestCommon ? commonTxt : `${why}：信${seatText(obs, sent)}是梅林、派他上去（極化）`;
  }
  const parts = (xs: string[]): string => xs.filter((x) => x.length > 0).join('；');
  const rule = single
    ? `派西照兩個世界挑隊：${parts([worldsTxt, pick])}`
    : `派西照兩個世界挑隊：${parts([worldsTxt, '共同資訊（交集）可信度最高', leanTxt, w.forced ? '強制局只看整體的乾淨機率（不分世界、不偏信）' : '派姆指＝極化（只在他是梅林的世界成立）、兩根都不派＝平滑（容錯）', pick])}`;
  const head = single ? `派西維爾的兩根姆指已經分出來：${seatText(obs, knownT)}是梅林。` : `派西維爾把兩根姆指分成兩個世界來讀（${seatText(obs, A)}是梅林，或${seatText(obs, B)}是梅林）。`;
  const plainTxt = `${head}${common}。${leanTxt ? `${leanTxt}。` : ''}${pick}。`;
  return { rule, plain: plainTxt };
}
