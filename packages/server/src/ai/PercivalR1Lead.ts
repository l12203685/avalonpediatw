/**
 * 派西 1-1 當隊長怎麼派（`AgentTuning.percivalR1Seats`，2026-12-10，**預設開**；校正紀錄 `docs/ai/PERCIVAL_CALIBRATION.md` Spot 1、
 * 「追問：1-1 要不要外灑」、「實測：1-1 外灑頻率」）。
 *
 * Edward 2026-12-10 用 Spot 1（10 人局，派西 1 家，姆指 4、8，1-1 隊長，3 人車）校正，原話（整理）：
 *   - 「1-1 接近無資訊。唯一確定：100% 不會派 4 和 8」→ 絕不派姆指。
 *   - 「先決定要不要外灑」；外灑與否是混合策略：「也不是每場都外灑」「派法本身就是資訊傳遞的過程」。
 *   - 不外灑：「第一個選擇一定是自己」；「馬上有派票權的 2，是僅次於 4、8 不會選的人」；「派 5 等於跟 5 說『我認你是好人』，
 *     但沒給 5 更多好人資訊」；「大家會認為派 0 普遍是在說 5 家不好，所以 1-1 派 0 的頻率非常低」；
 *     「7、9 幾乎不同時選，否則 8 容易對我有敵意」→ 1 ＋ 7／9（最多一）＋ 3、6。
 *   - 外灑：「不選自己 → 1、4、5、8、0 都不派 → 從 2、3、6、7、9 選三」；「2 接下來馬上有派票權，除非認為 3 不好，否則不特別派 2」；
 *     「一般不刻意同時派 7 和 9（夾得太明顯）」→ 3、6 ＋ 7 或 9；「要更強烈指出 5／0 誰壞，就會派 0 或 5」。
 *   - 決定：「當然是全套用」→ 預設開，所有房間生效。
 *
 * 座位用相對自己的位移寫（+1 = 下一個隊長，+9 = 上家）。Spot 1 的 2、5、0 = +1、+4、+9。規則：
 *   - 硬規則：不派姆指；不同時派同一根姆指的兩側鄰座（夾姆指；姆指在 +1／+9 時自己也算鄰座）；1-1 的固定無腦組合
 *     （`r1p1ComboOk`）不派。
 *   - 外灑的機率：基準 10%（實測：Edward 1-1 當隊長外灑 28%、強者 10%、強者派西 4%；取 10%）。姆指越緊接在自己後面（越早輪到
 *     他們派）外灑越高：兩根都在下家 3 位（+1..+3）20%、兩根都在上家 3 位（+7..+9，最後才輪到）3%、其他 10%。
 *     Edward 2026-12-10（「追問：姆指位置與外灑」，A 姆指 4、8／B 姆指 2、3／C 姆指 9、0）：「我沒辦法直接說外灑幾成，
 *     但外灑想傳遞的資訊跟邏輯還有思考想法方式，都是跟 Spot 1 那邊講的相同」「外灑可能性 B 最高，A 次之，C 最低」。
 *     （第一版照強者資料做成相反方向；那兩格只有 n=10、n=13，以 Edward 為準。）
 *   - 不外灑：自己＋兩人；+1 權重最低、其次 +4、+9（Edward 的順序「4、8 ＞ 2 ≧ 5 ≧ 0」）；強者最常見的「自己＋+3＋+6」在不衝突時加權。
 *   - 外灑：三人都不是自己、不是姆指；+1 低權重，+4／+9（指向 5／0 的強訊號）低權重；同一根姆指的鄰座最多一個。
 * 用 `Math.random`（`withSeededRandom` 下可重現）。最後一步仍是 `enforceIronRules`（`HeuristicAgent.act`）。
 *
 * 外灑時隊長不在隊上，自己投贊成是第 1 局唯一的外白；`HeuristicAgent.r1r2_zero.test.ts` 正式路徑那一段為此開了例外
 * （只限派西隊長對自己 1-1 外灑的隊）。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { r1p1ComboOk } from './forward/ForwardAgent';
import { AVALON_CONFIG } from '@avalon/shared';
import { percivalNoThumbsR1Active, percivalR1ThumbException } from './PercivalThumbs';

/** 診斷計數（不影響決策）。 */
export const percivalR1LeadStats = { decisions: 0, spill: 0, noCandidate: 0 };

/** 10 人局第 1 局的標準人數（這一層只在 10 人局生效；房主開 `swapR1R2` 時第 1 局是 4 人車，見 `percivalR1TeamSize`）。 */
export const PERCIVAL_R1_TEAM_SIZE = 3;

/**
 * 這一局要派幾個人：照遊戲規則（引擎的人數 `obs.questTeamSizes`，`swapR1R2`／9 人變體會改），沒有時查 `AVALON_CONFIG`。
 * 不看上游層給的隊有幾人——上游照表派，`swapR1R2` 房的 10 人第 1 局會少一人。
 */
export function percivalR1TeamSize(obs: PlayerObservation): number {
  const round = obs.currentRound ?? 1;
  return obs.questTeamSizes?.[round - 1] ?? AVALON_CONFIG[obs.playerCount]?.questTeams[round - 1] ?? PERCIVAL_R1_TEAM_SIZE;
}
/** 外灑的基準機率（強者 1-1 當隊長外灑 10%）。 */
export const PERCIVAL_R1_SPILL_BASE = 0.1;
/** 兩根姆指都在下家 3 位（+1..+3，緊接在後、馬上輪到他們派）時的外灑機率（Edward：B 最高）。 */
export const PERCIVAL_R1_SPILL_NEAR = 0.2;
/** 兩根姆指都在上家 3 位（+7..+9，最後才輪到他們派）時的外灑機率（Edward：C 最低）。 */
export const PERCIVAL_R1_SPILL_FAR = 0.03;

/** 不外灑時每個位移的權重（沒列的 = 1）。+1 ≦ +4 ≦ +9 照 Edward「4、8 ＞ 2 ≧ 5 ≧ 0」（越不會派權重越低）；+3、+6 = 強者最常見的組合。 */
export const PERCIVAL_R1_SELF_WEIGHTS: Readonly<Record<number, number>> = { 1: 0.08, 3: 1.6, 4: 0.1, 6: 1.6, 9: 0.1 };
/** 外灑時每個位移的權重（沒列的 = 1）。 */
export const PERCIVAL_R1_SPILL_WEIGHTS: Readonly<Record<number, number>> = { 1: 0.1, 4: 0.15, 9: 0.15 };

/** 這一個決定要不要走這一層：開關開、藍方派西、看得到兩根姆指、10 人局、1-1（還沒有任何提議）、要派隊。 */
export function percivalR1LeadApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  const thumbs = obs.knownWizards ?? [];
  return (tuning.percivalR1Seats ?? 0) > 0
    && obs.myRole === 'percival'
    && (obs.seatTeam ?? obs.myTeam) === 'good'
    && obs.publicLoyalView !== true
    && obs.gamePhase === 'team_select'
    && obs.currentLeader === obs.myPlayerId
    && (obs.currentRound ?? 1) === 1
    && (obs.failCount ?? 0) === 0
    && (obs.voteHistory ?? []).length === 0
    && obs.playerCount === 10
    && obs.allPlayerIds.length === 10
    && obs.allPlayerIds.includes(obs.myPlayerId)
    && thumbs.length === 2
    && thumbs[0] !== thumbs[1]
    && thumbs.every((id) => id !== obs.myPlayerId && obs.allPlayerIds.includes(id));
}

/** 兩根姆指相對自己的位移（1..n−1）。 */
export function thumbOffsets(obs: PlayerObservation): [number, number] {
  const n = obs.allPlayerIds.length;
  const me = obs.allPlayerIds.indexOf(obs.myPlayerId);
  const [a, b] = (obs.knownWizards ?? []).map((id) => (obs.allPlayerIds.indexOf(id) - me + n) % n);
  return [a, b];
}

/** 外灑的機率（只看姆指位置）：姆指越早輪到派（越緊接在自己後面）越高——B（+1..+3）＞ A（其他）＞ C（+7..+9）。 */
export function percivalR1SpillProb(offsets: readonly [number, number]): number {
  if (offsets.every((o) => o >= 1 && o <= 3)) return PERCIVAL_R1_SPILL_NEAR;
  if (offsets.every((o) => o >= 7 && o <= 9)) return PERCIVAL_R1_SPILL_FAR;
  return PERCIVAL_R1_SPILL_BASE;
}

function combos<T>(xs: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  const out: T[][] = [];
  xs.forEach((x, i) => { for (const rest of combos(xs.slice(i + 1), k - 1)) out.push([x, ...rest]); });
  return out;
}

/** 位移組合（0 = 自己）有沒有夾住某一根姆指（兩側鄰座都在隊上）。 */
export function sandwichesThumb(team: readonly number[], offsets: readonly number[], n: number): boolean {
  return offsets.some((t) => team.includes((t + n - 1) % n) && team.includes((t + 1) % n));
}

export interface PercivalR1Pick {
  /** 位移（0 = 自己）。 */
  offsets: number[];
  spill: boolean;
}

/**
 * 挑 1-1 的隊（回傳位移；沒有合法的隊回 null）。`rand` 預設 `Math.random`，第一個數決定外灑、第二個數抽組合。
 * `ok` 是額外的過濾（座位 id 的隊）——正式路徑傳 `r1p1ComboOk`。
 */
export function percivalR1Pick(
  n: number,
  size: number,
  offsets: readonly [number, number],
  ok: (team: number[]) => boolean = () => true,
  rand: () => number = Math.random,
): PercivalR1Pick | null {
  const others = Array.from({ length: n - 1 }, (_, i) => i + 1).filter((o) => !offsets.includes(o));
  const draw = (cands: number[][], w: Readonly<Record<number, number>>): number[] | null => {
    const legal = cands.filter((t) => !sandwichesThumb(t, offsets, n) && ok(t));
    if (legal.length === 0) return null;
    const ws = legal.map((t) => t.reduce((p, o) => p * (w[o] ?? 1), 1));
    const tot = ws.reduce((s, x) => s + x, 0);
    let r = rand() * tot;
    for (let i = 0; i < legal.length; i++) { r -= ws[i]; if (r < 0) return legal[i]; }
    return legal[legal.length - 1];
  };
  const spillRoll = rand();
  if (spillRoll < percivalR1SpillProb(offsets)) {
    const t = draw(combos(others, size), PERCIVAL_R1_SPILL_WEIGHTS);
    if (t) return { offsets: t, spill: true };
  }
  const t = draw(combos(others, size - 1).map((rest) => [0, ...rest]), PERCIVAL_R1_SELF_WEIGHTS);
  return t ? { offsets: t, spill: false } : null;
}

/** 派西 1-1 當隊長：照上面的規則換掉原本的隊（不適用或挑不到合法的隊時照舊）。 */
export function percivalR1LeadTeam(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  if (action.type !== 'team_select' || !percivalR1LeadApplies(tuning, obs)) return action;
  percivalR1LeadStats.decisions++;
  const n = obs.allPlayerIds.length;
  const me = obs.allPlayerIds.indexOf(obs.myPlayerId);
  const idOf = (o: number): string => obs.allPlayerIds[(me + o) % n];
  // 人數照規則（`swapR1R2` 房 4 人），挑出來就是完整的一隊，不用再補人（補人不懂姆指與外灑的規則）。
  const pick = percivalR1Pick(n, percivalR1TeamSize(obs), thumbOffsets(obs), (t) => r1p1ComboOk(obs, t.map(idOf)));
  if (!pick) { percivalR1LeadStats.noCandidate++; return action; }
  if (pick.spill) percivalR1LeadStats.spill++;
  return { type: 'team_select', teamIds: pick.offsets.map(idOf) };
}

/**
 * 這一票是不是「派西隊長對自己 1-1 外灑的隊投贊成」（R1–R2 零異常票的唯一例外，`HeuristicAgent.r1r2_zero.test.ts`）。
 * 條件和 `percivalR1LeadApplies` 對齊（10 人、藍方、兩根姆指、1-1），只是階段換成投票、而且隊上有人但沒有自己。
 */
export function isPercivalR1SpillLeaderVote(obs: PlayerObservation): boolean {
  const thumbs = obs.knownWizards ?? [];
  const team = obs.proposedTeam ?? [];
  return obs.myRole === 'percival'
    && (obs.seatTeam ?? obs.myTeam) === 'good'
    && obs.gamePhase === 'team_vote'
    && obs.currentLeader === obs.myPlayerId
    && (obs.currentRound ?? 1) === 1
    && (obs.failCount ?? 0) === 0
    && (obs.voteHistory ?? []).length === 0
    && obs.playerCount === 10
    && obs.allPlayerIds.length === 10
    && obs.publicLoyalView !== true
    && obs.allPlayerIds.includes(obs.myPlayerId)
    && thumbs.length === 2
    && thumbs[0] !== thumbs[1]
    && thumbs.every((id) => id !== obs.myPlayerId && obs.allPlayerIds.includes(id))
    && team.length > 0
    && !team.includes(obs.myPlayerId)
    && percivalR1TeamLegal(obs, team);
}

/**
 * 1-1 的隊有沒有守住 `percivalR1Pick` 的硬規則（自己在不在隊上都適用）：不派姆指、不夾姆指（自己也算鄰座）、1-1 禁組（`r1p1ComboOk`）。
 * 投票例外只認這種外灑隊——派西自己挑得出來的隊；別的不在隊上卻投贊成仍算異常票。重播理由（`explain.ts`）也用它核對實際的隊。
 */
export function percivalR1TeamLegal(obs: PlayerObservation, team: readonly string[]): boolean {
  const thumbs = obs.knownWizards ?? [];
  // 人數照規則（10 人局第 1 局是 3 人車，`swapR1R2` 房 4 人）；座位不能重複。
  if (team.length !== percivalR1TeamSize(obs) || new Set(team).size !== team.length) return false;
  if (team.some((id) => thumbs.includes(id) || !obs.allPlayerIds.includes(id))) return false;
  const n = obs.allPlayerIds.length;
  const me = obs.allPlayerIds.indexOf(obs.myPlayerId);
  const off = (id: string): number => (obs.allPlayerIds.indexOf(id) - me + n) % n;
  if (sandwichesThumb(team.map(off), thumbOffsets(obs), n)) return false;
  return r1p1ComboOk(obs, team);
}

/**
 * 換掉引擎的隊的層（AI騎士 殘差層、心情、簡單判斷，`arena/knightAgent.ts` 的 `blueTeamBreach`；#545 (b)）換出來的隊有沒有破派西的姆指規則。
 * 這些層會把引擎照規則挑的第 1 局隊換成別的隊，所以換出來的隊要守和引擎一樣的規則（docs/avalon-wiki/角色/派西維爾.md〈派西維爾要點〉）：
 *   - 1-1 當隊長（`percivalR1LeadApplies`）：`percivalR1TeamLegal`——不派姆指、不夾姆指、不派 1-1 禁組；
 *   - 第 1 局其他提議，有引擎的隊（`engineTeam`，knightAgent 的每條路都有）：換出來的隊不能帶引擎的隊沒有的姆指。
 *     引擎各條路（基準 `selectPercivalTeam` 的不派姆指分支、ForwardAgent 的鐵咬／尾放、`percivalR1ThumbOnThumb` 例外、鐵邏輯閘門）
 *     最後交出來的隊就是它守過的結果，照它的隊比，換隊就不可能把引擎排除的姆指換回來，引擎自己的隊也永遠過
 *     （前半區盡量不踩拇指：換隊只能少帶姆指，不能多帶或換一根）；
 *   - 沒有引擎的隊可以比（直接呼叫）：照基準 `HeuristicAgent.selectTeam`／`selectPercivalTeam` 的條件——看得到姆指，而且
 *     （全場第一個提議，但不是「`percivalNoThumbsR1` 開著、只有一根姆指＝一定是梅林」）或 `percivalNoThumbsR1Active`；
 *     5 人局、兩個開關都關的第一個提議也算。只有 `percivalR1ThumbOnThumb` 的例外姆指可以上。
 * 只管自己當隊長派隊（`team_select`）；投票不在這裡。都看這位座位自己的開關（`tuning`）；不是藍方派西、或規則沒生效 → false。
 */
export function percivalSeatRulesBreach(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  team: readonly string[],
  engineTeam?: readonly string[],
): boolean {
  if (obs.myRole !== 'percival' || (obs.seatTeam ?? obs.myTeam) !== 'good') return false;
  if (obs.currentLeader !== obs.myPlayerId || (obs.gamePhase !== undefined && obs.gamePhase !== 'team_select')) return false;
  if (percivalR1LeadApplies(tuning, obs)) return !percivalR1TeamLegal(obs, team);
  const thumbs = obs.knownWizards ?? [];
  if ((obs.currentRound ?? 1) !== 1 || thumbs.length === 0) return false;
  if (engineTeam) return team.some((id) => thumbs.includes(id) && !engineTeam.includes(id));
  const full = { percivalNoThumbsR1: tuning.percivalNoThumbsR1 ?? false, percivalR1ThumbOnThumb: tuning.percivalR1ThumbOnThumb ?? false };
  const loneMerlin = full.percivalNoThumbsR1 && thumbs.length === 1;
  const firstProposal = (obs.voteHistory ?? []).length === 0;
  if (!((firstProposal && !loneMerlin) || percivalNoThumbsR1Active(full, obs))) return false;
  const allowed = percivalR1ThumbException(full, obs);
  return team.some((id) => thumbs.includes(id) && id !== allowed);
}
