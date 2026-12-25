/**
 * 一位 AI騎士 上桌時的機器人：百科AI 的引擎（HeuristicAgent，含這位騎士的開關）＋ 那位玩家的殘差層（#222，`residual.ts`）
 * 或 v3 模仿層（`imitation.ts`；profile 有 `imitation` 時用它，`KNIGHT_MODEL=v2` 退回殘差層）。
 *
 * 擂台（`table.ts` 的座位）、練習台、一般房間（`socket/GameServer.ts`）和補位機器人（`scripts/signagePlayer.ts`）都用這一個類別，
 * 所以同一位騎士在哪裡打都是同一套決定（站長 2026-11-27：正式對局以前只套開關、沒有套殘差層）。
 *
 * 殘差層在引擎決定之後重新打分；硬規則照 `ResidualPolicy`：藍方任務一定成功、紅方已拿兩局時任務牌照引擎（A1）、
 * 藍方湖中宣告照實（A0）、刺客不刺已知的紅、隊伍人數與湖中對象一定合法。殘差層算到一半出錯 → 照引擎原本的決定（不讓一桌卡住）。
 *
 * 附加功能「發言狀態影響行為」（站長 2026-11-30，`chatMood.ts`；預設每一位都關）：房間聊天裡對它的罵／誇變成這一局的心情，
 * 專心時多照引擎、亂掉時在自己的前幾名裡抽（溫度）、改用簡單判斷、冒險程度變、記仇／信任某些座位——換出來的決定全部再過一次
 * 上面的硬規則（藍方任務成功、A1／INV-Q2 照引擎的牌、A0、隊伍與湖中合法、藍方隊伍與投票閘門、強制局不動）。沒有聊天 → 和沒開一樣。
 *
 * 繼承 HeuristicAgent：伺服器其他地方（`instanceof HeuristicAgent`、`tuning`、`assassinationReadout`、理由說明）照樣能用。
 */
import { loneRedCard98 } from '../ai/Round98';
import { keepCard99, rememberCard99 } from '../ai/RedKeepCard99';
import { HeuristicAgent } from '../ai/HeuristicAgent';
import { buildPublicCertainty } from '../ai/belief/Certainty';
import { enforceObserverRules, exposedRed, observerLakeBreach } from '../ai/ObserverRules';
import { enforceIronRules, ironFixDeclare, ironFixLake } from '../ai/IronGate';
import { dropsProven } from '../ai/KeepProven';
import { saveTimeKeepsApprove91, saveTimeWithheld91 } from '../ai/Realism91';
import { merlinSeatLoyalObs } from '../ai/MerlinLoyalBase';
import { percivalSeatRulesBreach } from '../ai/PercivalR1Lead';
import { r1p1ComboOk } from '../ai/forward/ForwardAgent';
import type { AgentTuning } from '../ai/AgentTuning';
import type { AgentAction, PlayerObservation } from '../ai/types';
import { deriveValidLakeTargets } from '../ai/LakePolicy';
import { certaintyFor, goodVoteGate, teamGateBreach, type GateOptions } from '../ai/LogicGates';
import { ownDeclaredRedOnTeam } from '../ai/GoodLakeFollowUp';
import { provenReds } from '../ai/ProvenRed';
import { knightRideBreach94 } from '../ai/Round94';
import { knightCopyAnyBreach95, knightExactCopyBreach95, neiHeiResidualBreach95 } from '../ai/Round95';
import { AVALON_CONFIG, chatMoodActive, type ChatMoodConfig } from '@avalon/shared';
import { RESIDUAL_VERSION, ResidualPolicy, sigmoid, softmax, topK, type RankedTeam, type ResidualWeights } from './residual';
import { ImitationPolicy, type ImitationWeights } from './imitation';
import { ImitationPolicy4, type Imitation4Bundle, type Imitation4Layer } from './imitation4';
import { styleLakeOpen, styleTeamGuard, styleVoteOpen } from './styleGuard';
import { ChatMoodState, type ChatMoodView } from './chatMood';
import type { ResidualAction } from './profile';

/**
 * 引擎決定之後重新打分的一層：v2 殘差層（`ResidualPolicy`）或 v3 模仿層（`ImitationPolicy`，`imitation.ts`），介面一樣
 * （含「發言狀態影響行為」用的原始分數）。
 */
export interface KnightPolicy {
  rankTeams(obs: PlayerObservation, engineTeam: readonly string[], top?: number): RankedTeam[];
  team(obs: PlayerObservation, engineTeam: readonly string[]): string[];
  vote(obs: PlayerObservation, engineVote: boolean): boolean;
  questCard(obs: PlayerObservation, engineCard: 'success' | 'fail'): 'success' | 'fail';
  lakeTarget(obs: PlayerObservation, valid: readonly string[], engineTarget: string): string;
  lakeClaim(obs: PlayerObservation, targetId: string, truth: 'good' | 'evil' | undefined, engineClaim: 'good' | 'evil' | null): 'good' | 'evil' | null;
  assassinate(obs: PlayerObservation, engineTarget: string): string;
  voteLogit(obs: PlayerObservation, engineVote: boolean): number | null;
  questFailLogit(obs: PlayerObservation, engineCard: 'success' | 'fail'): number | null;
  lakeTargetScores(obs: PlayerObservation, valid: readonly string[], engineTarget: string): { ids: string[]; z: number[] } | null;
  lakeClaimLogit(obs: PlayerObservation, targetId: string, truth: 'good' | 'evil' | undefined, engineClaim: 'good' | 'evil' | null): number | null;
  assassinateScores(obs: PlayerObservation, engineTarget: string): { ids: string[]; z: number[] } | null;
  teamScores(obs: PlayerObservation, engineTeam: readonly string[], top: number): { team: string[]; z: number }[];
}

/**
 * 殘差層的兩道護欄（練習局 §5B〈練習被針對〉PR #263；平常都開，量測腳本 `scripts/knightCopyLake.ts --no-guard` 才關）：
 *   copy  殘差層／心情不能把引擎的隊換成「同一局上一次提議的隊」的完全照抄（引擎自己的隊已經是照抄時不管）——`residualCopyBreach`；
 *   lake  殘差層／心情換掉的湖不能湖公開確定的好／紅（還湖除外），不看 `showBadRules` 開關——`pickLakeTarget`。
 */
export const knightGuards = { copy: true, lake: true };

const teamKey = (t: readonly string[]): string => [...t].sort().join(',');

/** 同一局上一次提議的隊：只看非強制的第 2–4 次提議（第 1 次、第 5 次 → null）。 */
export function previousSameRoundTeam(obs: PlayerObservation): readonly string[] | null {
  const fc = obs.failCount ?? 0;
  if (fc < 1 || fc >= 4) return null;
  const v = obs.voteHistory ?? [];
  const last = v[v.length - 1];
  return last && last.round === obs.currentRound ? last.team : null;
}

/**
 * 照抄護欄（練習局 2026-12-01：6 局玩家說 AI騎士 一直照派／疊票，2 則「這步怪怪的」的決策紀錄寫明是殘差層把引擎的隊換成上一個隊長的隊）：
 * `team` 和同一局上一次提議的隊完全一樣、而引擎自己的隊不是 → true（殘差層不能這樣換）。兩個陣營都一樣；第 1 次、強制局不管。
 * 自我對打（`scripts/knightCopyLake.ts`）：藍方 AI騎士 照抄 16.7%，其中引擎自己 7.1%、殘差層換的 10.3%（真人 7.3%）。
 */
export function residualCopyBreach(obs: PlayerObservation, team: readonly string[], engineTeam: readonly string[]): boolean {
  if (!knightGuards.copy) return false;
  const prev = previousSameRoundTeam(obs);
  if (!prev || prev.length !== team.length) return false;
  const k = teamKey(team);
  return k === teamKey(prev) && teamKey(engineTeam) !== k;
}

/**
 * `rules488` 位元 2（Issue #488 A）：第 1 局第 1 次提議的禁派組合是站長給「所有玩家」的規則——殘差層／心情也換不進來
 * （引擎自己的隊已經過 `ForwardAgent.enforceR1P1Ban`）。兩個陣營都一樣。
 */
function bannedFirstTeam(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[]): boolean {
  return ((tuning.rules488 ?? 0) & 2) !== 0 && !r1p1ComboOk(obs, team);
}

/** 殘差層出錯、退回引擎決定的次數（只記次數）。 */
export const residualFallbackCounter = { errors: 0 };

/** 一個引擎決定經過殘差層之後的決定（擂台與正式對局共用）。 */
export function applyResidualAction(
  r: KnightPolicy,
  obs: PlayerObservation,
  a: AgentAction,
  off?: ReadonlySet<ResidualAction>,
): AgentAction {
  switch (a.type) {
    case 'team_select': return off?.has('team') ? a : { type: 'team_select', teamIds: r.team(obs, a.teamIds) };
    case 'team_vote': return off?.has('vote') ? a : { type: 'team_vote', vote: r.vote(obs, a.vote) };
    case 'quest_vote': return off?.has('quest') ? a : { type: 'quest_vote', vote: r.questCard(obs, a.vote) };
    case 'assassinate': return off?.has('assassinate') ? a : { type: 'assassinate', targetId: r.assassinate(obs, a.targetId) };
  }
}

function safely<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch (err) {
    residualFallbackCounter.errors++;
    if (residualFallbackCounter.errors <= 5 || residualFallbackCounter.errors % 100 === 0) {
      console.warn(`[knight] residual layer failed (${err instanceof Error ? err.name : typeof err}); engine decision kept (total ${residualFallbackCounter.errors})`);
    }
    return fallback;
  }
}

/**
 * 藍方座位一律守的邏輯閘門（站長 2026-12-02 模擬瓦 FPPNS-4-1「0>5 o 怎麼會派0沒派5」）：湖鏈支配（`teamDominanceGate`）和
 * 一定失敗（`mustFailGate`）兩個都開，不看騎士自己（或這一桌）的開關——A0 硬規則，殘差層、心情層換出來的隊／票都要過。
 */
export const BLUE_LOGIC_GATES: Readonly<GateOptions> = Object.freeze({ teamDominance: true, mustFail: true });

export type BlueGateBreach = 'mustFail' | 'dominated' | 'ownDeclaredRed' | 'provenRed' | 'merlinRed';

/**
 * 藍方隊長派 `team` 破了哪一條引擎的邏輯閘門（null = 都守；紅方座位一律 null）：
 *   mustFail       自己的確定層證明一定失敗；
 *   dominated      湖鏈支配（隊上有 A、A 宣告好人的 B——或沿著宣告好人的鏈——不在隊上，而隊上另一個人可能是唯一的紅：換成 B 嚴格比較好）；
 *   ownDeclaredRed 一張失敗就決定的局，隊上有自己湖過宣告紅的人（投票閘門 P2 的派隊版）；
 *   provenRed      自己證明是紅的人（`ProvenRed`）；
 *   merlinRed      梅林看得到的紅。
 */
export function blueGateBreach(obs: PlayerObservation, team: readonly string[]): BlueGateBreach | null {
  if ((obs.seatTeam ?? obs.myTeam) !== 'good') return null;
  const round = obs.currentRound ?? 1;
  const g = teamGateBreach(obs, certaintyFor(obs), team, round, BLUE_LOGIC_GATES);
  if (g) return g;
  if ((AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1) === 1 && ownDeclaredRedOnTeam(obs, team)) return 'ownDeclaredRed';
  if (provenReds(obs).some((id) => team.includes(id))) return 'provenRed';
  if (obs.myRole === 'merlin' && team.some((id) => obs.knownEvils.includes(id))) return 'merlinRed';
  return null;
}

/**
 * 藍方座位的隊伍硬規則（練習局 2026-11-29：殘差層讓派西第 2 局第 5 次派了兩根拇指都在上面的 1、5、7、0——一定有紅的隊）。
 * 殘差層換掉的隊／票不能破引擎的邏輯閘門（`blueGateBreach`，一律開，不看 `tuning` 的開關——2026-12-02 FPPNS-4-1）；
 * 有引擎的隊可以比的時候，也不能比它多一個自己的確定層證明的紅
 * （第 4 局第 5 次派西照派 1、4、5、8＋自己：兩根拇指都在上面，一定有紅；引擎自己的隊沒有）。紅方座位不檢查（回傳 false）。
 * 派西的姆指規則（`percivalSeatRulesBreach`，#545 (b)）：第 1 局自己派隊，換出來的隊不能帶引擎的隊沒有的姆指（引擎排除的姆指換不回來，
 * 引擎自己的隊永遠過）；1-1 當隊長再加上不夾姆指、不派 1-1 禁組。
 * 這一條照這位座位自己的開關（`percivalNoThumbsR1`、`percivalR1ThumbOnThumb`、`percivalR1Seats`），和引擎同一套；其他閘門不看 `tuning`。
 */
export function blueTeamBreach(tuning: Readonly<AgentTuning>, obs: PlayerObservation, team: readonly string[], engineTeam?: readonly string[]): boolean {
  if ((obs.seatTeam ?? obs.myTeam) !== 'good') return false;
  if (blueGateBreach(obs, team) !== null) return true;
  if (percivalSeatRulesBreach(tuning, obs, team, engineTeam)) return true;
  if (engineTeam && dropsProven(tuning, obs, engineTeam, team)) return true;
  const view = certaintyFor(obs);
  return !!engineTeam && view.minReds(team, 'L1*') > view.minReds(engineTeam, 'L1*');
}

/** 風格在差不多穩的隊裡挑時，看自己前幾名。 */
const STYLE_RANKS = 60;

/**
 * 殘差層的隊：前幾名裡第一個可以用的（引擎的隊本身一定可以）；都不行 → 引擎的隊。
 * 不能用 = 照抄同一局上一次提議而引擎沒有照抄（`residualCopyBreach`，兩個陣營）、第 1 局第 1 次提議的禁派組合（`bannedFirstTeam`，兩個陣營），
 * 或藍方座位破了藍方硬規則（`blueTeamBreach`）。
 * 紅方座位沒有照抄時和以前一樣是第一名（`applyResidualAction`）。
 */
export function residualTeam(r: KnightPolicy, tuning: Readonly<AgentTuning>, obs: PlayerObservation, engineTeam: readonly string[]): string[] {
  const engineKey = teamKey(engineTeam);
  const blue = (obs.seatTeam ?? obs.myTeam) === 'good';
  // 風格只在差不多穩的隊裡挑（`styleNearEqual`，styleGuard.ts）：名次往下看多一點，才挑得到範圍裡自己最喜歡的那一隊。
  const fits = styleTeamGuard(tuning, obs, engineTeam);
  for (const { team } of r.rankTeams(obs, engineTeam, fits ? STYLE_RANKS : 5)) {
    if (teamKey(team) === engineKey) return team;
    if (fits && !fits(team)) continue;
    if (residualCopyBreach(obs, team, engineTeam) || bannedFirstTeam(tuning, obs, team)) continue;
    // 第 94 回合 `knightRideGuard94`（站長裁定 2026-12-03 #371 起預設開）：紅方座位不把引擎沒騎著的公開乾淨核心換成騎著核心的隊。
    if (!blue && knightRideBreach94(tuning, obs, team, engineTeam)) continue;
    // 第 95 回合 `knightCopyAny95`／`knightExactCopy95`（預設開：站長 12/02 少照派延伸到 AI騎士 那一層，12/03 練習房回饋）、`neiHeiConsistency95`（預設關）：照抄同一局前面任何一次提議；完全照派；放了內黑的人又放他內黑過的那一隊其他人全部。
    if (knightCopyAnyBreach95(tuning, obs, team, engineTeam)) continue;
    if (knightExactCopyBreach95(tuning, obs, team, engineTeam)) continue;
    if (blue && neiHeiResidualBreach95(tuning, obs, team, engineTeam)) continue;
    if (!blue || !blueTeamBreach(tuning, obs, team, engineTeam)) return team;
  }
  return [...engineTeam];
}

/**
 * 藍方座位、引擎投反對時，模型想改成贊成會不會被擋下：這一隊過不了引擎的投票閘門（R3 起、非強制）或有梅林看得到的紅（R3 起）。
 * （`scripts/knights/fidelityExtract.ts` 也用它記下「硬規則擋下真人的贊成」的決策點。）
 */
export function blueVoteBlocked(tuning: Readonly<AgentTuning>, obs: PlayerObservation, engineVote: boolean): boolean {
  if (engineVote || (obs.seatTeam ?? obs.myTeam) !== 'good') return false;
  return blueApproveBlocked(tuning, obs);
}

/** 殘差層的票：藍方把引擎的反對改成贊成，而 `blueVoteBlocked` → 照引擎。 */
export function residualBlueVote(r: KnightPolicy, tuning: Readonly<AgentTuning>, obs: PlayerObservation, engineVote: boolean): boolean {
  const v = r.vote(obs, engineVote);
  if (v !== engineVote && !styleVoteOpen(tuning, obs, engineVote)) return engineVote;
  // 第 91 回合 `saveTime91` 位元 1（Realism91.ts）：引擎贊成一支自己證明不可能失敗的隊 → 殘差層不改成反對（省時間；開關關著時不看）。
  if (!v && engineVote && saveTimeKeepsApprove91(tuning, obs)) return engineVote;
  if (!v || engineVote) return v;
  return blueVoteBlocked(tuning, obs, engineVote) ? engineVote : v;
}

/**
 * 「發言狀態影響行為」的邏輯深度面向：壓力大時改用的簡單判斷——同一套引擎，關掉信念層（貝氏後驗、世界比例、信念串接、
 * 信念投票、統一信念），回到較早的嫌疑分數。引擎自己的硬規則與閘門照舊；換出來的決定還要再過一次下面的硬規則檢查。
 */
export const SHALLOW_LOGIC_TUNING: Partial<AgentTuning> = Object.freeze({
  bayesBelief: false,
  worldShareBelief: false,
  beliefChainProjection: false,
  beliefPolicyVotes: false,
  beliefUnified: false,
});

/** 心情影響的大小（調這裡就好；`chatMood.ts` 的強度是 0–1）。 */
const MOOD = {
  /** 專心：照引擎的機率 = base + span × 強度。 */
  focusBase: 0.3,
  focusSpan: 0.6,
  /** 邏輯深度：改用簡單判斷的機率 = span × 強度。 */
  logicSpan: 0.6,
  /** 出手準度：溫度 = 1 + span × 強度（只在自己的前 `top` 名裡抽）。 */
  tempSpan: 3,
  top: 3,
  /** 冒險：贊成／出失敗的 logit 加 risk × span × 強度。 */
  riskSpan: 1.5,
  /** 推理情緒：記仇的座位扣分、信任的座位加分（× 那個座位的強度）。 */
  grudge: 2,
  trust: 1.2,
} as const;

function maxOver(ids: readonly string[], m: ReadonlyMap<string, number>): number {
  let v = 0;
  for (const id of ids) v = Math.max(v, m.get(id) ?? 0);
  return v;
}

/** 前 `top` 名裡照溫度 `T` 抽一個（`T` = 0 → 取最大）。回傳索引。 */
function pickTempered(z: readonly number[], T: number, rand: () => number): number {
  if (z.length === 0) return -1;
  const order = topK(z, T > 0 ? MOOD.top : 1);
  if (T <= 0 || order.length === 1) return order[0];
  const p = softmax(order.map((i) => z[i] / T));
  let u = rand();
  for (let k = 0; k < order.length; k++) {
    u -= p[k];
    if (u <= 0) return order[k];
  }
  return order[order.length - 1];
}

function pickBinary(z: number, T: number, rand: () => number): boolean {
  return T > 0 ? rand() < sigmoid(z / T) : z >= 0;
}

const failsOf = (obs: PlayerObservation): number => (obs.questResults ?? []).filter((r) => r === 'fail').length;
const winsOf = (obs: PlayerObservation): number => (obs.questResults ?? []).filter((r) => r === 'success').length;

/** 紅方任務牌一定照引擎的局面（A1、INV-Q2：任一方聽牌；隊上有自己認得的紅＝位階約定）。 */
function redCardLocked(obs: PlayerObservation): boolean {
  return failsOf(obs) >= 2 || winsOf(obs) >= 2 || obs.proposedTeam.some((id) => id !== obs.myPlayerId && obs.knownEvils.includes(id));
}

/** 藍方把引擎的反對改成贊成時要過的閘門（同 `residualBlueVote`；閘門一律開，`BLUE_LOGIC_GATES`）；不過 → true。 */
function blueApproveBlocked(_tuning: Readonly<AgentTuning>, obs: PlayerObservation): boolean {
  if (goodVoteGate(obs, BLUE_LOGIC_GATES) !== null) return true;
  const team = obs.proposedTeam ?? [];
  return (obs.currentRound ?? 1) >= 3 && obs.failCount < 4 && obs.myRole === 'merlin' && team.some((id) => obs.knownEvils.includes(id));
}

/**
 * 引擎之後的每一層（殘差層、心情、簡單判斷）看到的局面。平常就是自己的局面；`rules488` 位元 1、16 管的那一格
 * （Issue #488 B：只有自己看得到的資訊才證得出這一隊不可能失敗，`saveTimeWithheld91`）換成坐在同一個位置的忠臣看到的——
 * 引擎投反對或贊成都一樣，同一位騎士當忠臣也會贊成才贊成（站長 2026-11-04「忠臣做得到 梅林跟派西維爾才能做」），看得到的紅、拇指影響不了這張票。
 * 不是一律反對：第 4 局照派成功的隊再加一人這種大家都贊成的隊，只有梅林反對一樣會被認出來。
 */
function layerView(tuning: Readonly<AgentTuning>, obs: PlayerObservation, engine: AgentAction): PlayerObservation {
  return engine.type === 'team_vote' && saveTimeWithheld91(tuning, obs) ? merlinSeatLoyalObs(obs) : obs;
}

/**
 * 殘差層／心情換掉的湖（`r`，引擎原本湖 `t`）：不能湖公開確定的紅、不能把湖交給公開確定的好（還湖除外）——湖護欄（`knightGuards.lake`）
 * 一直守，不看 `showBadRules`（練習局 2026-12-01：藍方持湖湖了公開已確定的好人；殘差層不能比引擎多浪費一次湖）。
 * 表壞認定規則開著時另外：已經被公開證明是紅的持湖者不交給公開確定的好人。擂台、正式對局、模擬瓦騎士作答共用。
 */
export function guardedLakeTarget(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, t: string, r: string): string {
  const sbr = (tuning.showBadRules ?? 0) > 0;
  if (r === t) return r;
  if (!safely(() => styleLakeOpen(tuning, obs, t, r), false)) return t;
  if (!(sbr || knightGuards.lake)) return r;
  return safely(() => {
    const pub = buildPublicCertainty(obs);
    if (pub.worlds('L1*').length === 0) return r;
    if (exposedRed(obs, pub)) return sbr && pub.isCertGood(r) && !pub.isCertGood(t) ? t : r;
    return observerLakeBreach(obs, obs.myPlayerId, r, pub) !== null ? t : r;
  }, r);
}

/**
 * 模擬瓦騎士作答（/公布 某位 AI騎士，`bots/simulation/aiRead.ts`）的隊：引擎（正式機器人）派 `engineTeam` 之後，和擂台、正式對局的
 * `KnightAgent` 一樣過殘差層的護欄（`residualTeam`：照抄護欄＋藍方邏輯閘門），再套表壞認定規則（`showBadRules` 開著時）。
 * 2026-12-02 FPPNS-4-1：以前這裡直接用殘差層的第一名，AI騎士_HAO 派了湖主 0家、沒派 0家 驗過是好人的 5家。
 */
export function guardedKnightTeam(r: KnightPolicy, tuning: Readonly<AgentTuning>, obs: PlayerObservation, engineTeam: readonly string[]): string[] {
  const team = safely(() => residualTeam(r, tuning, obs, engineTeam), [...engineTeam]);
  const a0 = (tuning.showBadRules ?? 0) > 0 ? enforceObserverRules(obs, { type: 'team_select', teamIds: team }) : { type: 'team_select' as const, teamIds: team };
  // 鐵邏輯（IronGate.ts；沒有開關）：最後一步。
  const a = enforceIronRules(obs, a0);
  return a.type === 'team_select' ? [...a.teamIds] : team;
}

/** 模擬瓦騎士作答的湖：殘差層重新打分之後過湖護欄（`guardedLakeTarget`，同 `KnightAgent.pickLakeTarget`）。 */
export function guardedKnightLake(r: KnightPolicy, tuning: Readonly<AgentTuning>, obs: PlayerObservation, valid: readonly string[], t: string): string {
  return ironFixLake(obs, valid, guardedLakeTarget(tuning, obs, t, safely(() => r.lakeTarget(obs, valid, t), t)));
}

export class KnightAgent extends HeuristicAgent {
  readonly residualPolicy: KnightPolicy;
  /** 用的是哪一版（2 = 殘差層、3 = 模仿層、4 = v4 模仿層）。 */
  readonly policyVersion: 2 | 3 | 4;
  readonly residualOff: ReadonlySet<ResidualAction>;
  /** 附加功能「發言狀態影響行為」這一局的心情（沒開 → null）。 */
  readonly chatMood: ChatMoodState | null;
  private readonly moodRand: () => number;
  private shallow: HeuristicAgent | null = null;

  constructor(
    agentId: string,
    tuning: Partial<AgentTuning> | undefined,
    residual: KnightLayer | undefined | null,
    residualOff?: readonly ResidualAction[],
    chatMood?: ChatMoodConfig | null,
    moodRand: () => number = () => Math.random(),
  ) {
    super(agentId, undefined, undefined, tuning);
    this.policyVersion = residual?.version === 4 ? 4 : residual?.version === 3 ? 3 : 2;
    this.residualPolicy = knightPolicyOf(residual ?? { version: RESIDUAL_VERSION }, this.tuning);
    this.residualOff = new Set(residualOff ?? []);
    this.chatMood = chatMoodActive(chatMood) ? new ChatMoodState(chatMood) : null;
    this.moodRand = moodRand;
  }

  /** 現在的心情（完全沒作用 → null；擂台、沒有聊天的局一直是 null，決定和沒開一樣、也不抽亂數）。 */
  private moodView(obs: PlayerObservation): ChatMoodView | null {
    if (!this.chatMood) return null;
    const v = this.chatMood.view(obs.currentRound);
    return v.level === 'neutral' && v.grudge.size === 0 && v.trust.size === 0 ? null : v;
  }

  /** 專心時照引擎（打得比較好）：抽中 → true。 */
  private focusHit(v: ChatMoodView): boolean {
    return v.level === 'focus' && this.moodRand() < MOOD.focusBase + MOOD.focusSpan * v.intensity;
  }

  private tilt(v: ChatMoodView): number {
    return v.level === 'tilt' ? v.intensity : 0;
  }

  private aspect(a: 'execution' | 'reasoning' | 'logic' | 'risk'): boolean {
    return !!this.chatMood?.config.aspects.includes(a);
  }

  private temperature(v: ChatMoodView): number {
    const t = this.tilt(v);
    return t > 0 && this.aspect('execution') ? 1 + MOOD.tempSpan * t : 0;
  }

  private riskShift(v: ChatMoodView): number {
    const t = this.tilt(v);
    return t > 0 && this.aspect('risk') ? (this.chatMood?.config.risk ?? 0) * MOOD.riskSpan * t : 0;
  }

  /** 邏輯深度：抽中 → true（之後用 `shallowAgent`）。 */
  private logicHit(v: ChatMoodView): boolean {
    const t = this.tilt(v);
    return t > 0 && this.aspect('logic') && this.moodRand() < MOOD.logicSpan * t;
  }

  private shallowAgent(obs: PlayerObservation): HeuristicAgent {
    if (!this.shallow) this.shallow = new HeuristicAgent(this.agentId, undefined, undefined, { ...this.tuning, ...SHALLOW_LOGIC_TUNING });
    // 記憶從公開紀錄重建（引擎的讀紀錄是冪等的，同 Round70 的代理）。
    this.shallow.onGameStart(obs);
    return this.shallow;
  }

  /** 簡單判斷的決定，過了硬規則才用；不過 → null（照原本的路）。 */
  private shallowAction(obs: PlayerObservation, engine: AgentAction): AgentAction | null {
    const blue = (obs.seatTeam ?? obs.myTeam) === 'good';
    const s = this.shallowAgent(obs).act(obs);
    if (s.type !== engine.type) return null;
    switch (s.type) {
      case 'team_select': {
        if (engine.type !== 'team_select' || s.teamIds.length !== engine.teamIds.length) return null;
        const same = teamKey(s.teamIds) === teamKey(engine.teamIds);
        return !same && (!(styleTeamGuard(this.tuning, obs, engine.teamIds)?.(s.teamIds) ?? true) || residualCopyBreach(obs, s.teamIds, engine.teamIds) || bannedFirstTeam(this.tuning, obs, s.teamIds) || blueTeamBreach(this.tuning, obs, s.teamIds, engine.teamIds)) ? null : s;
      }
      case 'team_vote':
        if (engine.type !== 'team_vote' || obs.failCount >= 4) return null;
        if (s.vote !== engine.vote && !styleVoteOpen(this.tuning, obs, engine.vote)) return null;
        return blue && s.vote && !engine.vote && blueApproveBlocked(this.tuning, obs) ? null : s;
      case 'quest_vote':
        if (obs.myTeam !== 'evil') return { type: 'quest_vote', vote: 'success' };
        return redCardLocked(obs) ? engine : s;
      case 'assassinate': {
        const evil = new Set([...(obs.allEvilIds ?? []), ...obs.knownEvils, obs.myPlayerId]);
        return evil.has(s.targetId) ? null : s;
      }
    }
  }

  /** 沒有心情時的決定（引擎 → 殘差層，藍方守硬規則）。 */
  private residualAct(obs: PlayerObservation, a: AgentAction): AgentAction {
    // 派隊：照抄護欄（兩個陣營）＋藍方座位守引擎的硬規則（`residualTeam`）；藍方的票守投票閘門；其他照 `applyResidualAction`。
    if (a.type === 'team_select' && !this.residualOff.has('team')) return { type: 'team_select', teamIds: residualTeam(this.residualPolicy, this.tuning, obs, a.teamIds) };
    if ((obs.seatTeam ?? obs.myTeam) === 'good' && a.type === 'team_vote' && !this.residualOff.has('vote')) {
      return { type: 'team_vote', vote: residualBlueVote(this.residualPolicy, this.tuning, obs, a.vote) };
    }
    return applyResidualAction(this.residualPolicy, obs, a, this.residualOff);
  }

  /** 有心情時的決定：專心 → 照引擎；亂掉 → 簡單判斷／高溫／冒險／記仇信任，全部都過硬規則。 */
  private moodAct(obs: PlayerObservation, a: AgentAction, v: ChatMoodView): AgentAction {
    if (this.focusHit(v)) return a;
    if (this.logicHit(v)) {
      const s = this.shallowAction(obs, a);
      if (s) return s;
    }
    const T = this.temperature(v);
    const risk = this.riskShift(v);
    const bias = v.grudge.size > 0 || v.trust.size > 0;
    if (T <= 0 && risk === 0 && !bias) return this.residualAct(obs, a);
    const blue = (obs.seatTeam ?? obs.myTeam) === 'good';
    const r = this.residualPolicy;
    switch (a.type) {
      case 'team_select': {
        if (this.residualOff.has('team') || (T <= 0 && !bias)) return this.residualAct(obs, a);
        const engineKey = teamKey(a.teamIds);
        const fits = styleTeamGuard(this.tuning, obs, a.teamIds);
        const cands = r.teamScores(obs, a.teamIds, fits ? STYLE_RANKS : 8)
          .filter(({ team }) => teamKey(team) === engineKey
            || ((fits === null || fits(team)) && !residualCopyBreach(obs, team, a.teamIds) && !bannedFirstTeam(this.tuning, obs, team) && (!blue || !blueTeamBreach(this.tuning, obs, team, a.teamIds))));
        if (cands.length === 0) return a;
        const z = cands.map(({ team, z: s }) => s - MOOD.grudge * maxOver(team, v.grudge) + MOOD.trust * maxOver(team, v.trust));
        return { type: 'team_select', teamIds: [...cands[pickTempered(z, T, this.moodRand)].team] };
      }
      case 'team_vote': {
        // 強制局（第 5 次提議）不讓心情動。
        if (this.residualOff.has('vote') || obs.failCount >= 4) return this.residualAct(obs, a);
        const team = obs.proposedTeam ?? [];
        const z = (r.voteLogit(obs, a.vote) ?? (a.vote ? 2 : -2))
          - MOOD.grudge * maxOver(team, v.grudge) + MOOD.trust * maxOver(team, v.trust) + risk;
        const vote = pickBinary(z, T, this.moodRand);
        if (vote !== a.vote && !styleVoteOpen(this.tuning, obs, a.vote)) return a;
        if (blue && vote && !a.vote && blueApproveBlocked(this.tuning, obs)) return a;
        // 第 91 回合 `saveTime91`：一定過的隊，心情也不把贊成改成反對。
        if (blue && !vote && a.vote && saveTimeKeepsApprove91(this.tuning, obs)) return a;
        return { type: 'team_vote', vote };
      }
      case 'quest_vote': {
        if (obs.myTeam !== 'evil') return { type: 'quest_vote', vote: 'success' };
        const z = this.residualOff.has('quest') ? null : r.questFailLogit(obs, a.vote);
        if (z === null || (T <= 0 && risk === 0)) return this.residualAct(obs, a);
        return { type: 'quest_vote', vote: pickBinary(z + risk, T, this.moodRand) ? 'fail' : 'success' };
      }
      case 'assassinate': {
        const sc = this.residualOff.has('assassinate') ? null : r.assassinateScores(obs, a.targetId);
        if (!sc || (T <= 0 && !bias)) return this.residualAct(obs, a);
        const z = sc.z.map((s, i) => s + MOOD.grudge * (v.grudge.get(sc.ids[i]) ?? 0) - MOOD.trust * (v.trust.get(sc.ids[i]) ?? 0));
        return { type: 'assassinate', targetId: sc.ids[pickTempered(z, T, this.moodRand)] };
      }
    }
  }

  override act(obs: PlayerObservation): AgentAction {
    const a = super.act(obs);
    const v = this.moodView(obs);
    // 表壞認定規則（ObserverRules.ts）：殘差層／心情換掉的提議與票也要過（兩個陣營都一樣；已經被公開證明是紅的座位不管）。
    return safely(() => {
      const seen = layerView(this.tuning, obs, a);
      // 第 98 回合 `overFail98c`：殘差層換出來的牌也一樣（同一個固定雜湊，引擎那一步已經換過時結果不變；關著 → 同一個物件）。
      // `redKeepCard99`（RedKeepCard99.ts）：殘差層／心情換出來的牌也照「相認紅同隊：舊的照慣性、新進的看隊友上次的牌」（關著 → 同一個物件）；定案的牌再記一次。
      const r = keepCard99(this.tuning, obs, loneRedCard98(this.tuning, obs, v ? this.moodAct(seen, a, v) : this.residualAct(seen, a)));
      const o = (this.tuning.showBadRules ?? 0) > 0 ? enforceObserverRules(obs, r) : r;
      // 鐵邏輯（IronGate.ts；沒有開關）：殘差層／心情換掉的提議與票也要過。
      // （閘門只管提議與票、不動任務牌，所以任務牌在這裡就定案了：先記下來，最後一步照舊無條件過閘門。）
      rememberCard99(this.tuning, obs, o);
      return enforceIronRules(obs, o);
    }, enforceIronRules(obs, a));
  }

  override pickLakeTarget(obs: PlayerObservation, validTargets?: readonly string[]): string {
    const t = super.pickLakeTarget(obs, validTargets);
    const layer = guardedLakeTarget(this.tuning, obs, t, this.pickLakeTarget0(obs, validTargets, t));
    // 理由要說得出鐵邏輯和模仿層各換成誰（explain.ts；決策不讀）；引擎的規則挑的人、走的規則 `super` 已經記了。
    if (this.lastLake?.target) Object.assign(this.lastLake.target, { gated: t, layer });
    return ironFixLake(obs, validTargets ?? deriveValidLakeTargets(obs), layer);
  }

  private pickLakeTarget0(obs: PlayerObservation, validTargets: readonly string[] | undefined, t: string): string {
    const valid = validTargets ?? deriveValidLakeTargets(obs);
    const v = this.moodView(obs);
    if (v) {
      const moodPick = safely<string | null>(() => {
        if (this.focusHit(v)) return t;
        if (this.logicHit(v)) {
          const s = this.shallowAgent(obs).pickLakeTarget(obs, validTargets);
          if (valid.includes(s)) return s;
        }
        const T = this.temperature(v);
        if (this.residualOff.has('lakeTarget') || (T <= 0 && v.grudge.size === 0 && v.trust.size === 0)) return null;
        const sc = this.residualPolicy.lakeTargetScores(obs, valid, t);
        if (!sc) return null;
        // 記仇的人比較想驗、信任的人比較不驗。
        const z = sc.z.map((s, i) => s + MOOD.grudge * (v.grudge.get(sc.ids[i]) ?? 0) - MOOD.trust * (v.trust.get(sc.ids[i]) ?? 0));
        const pick = sc.ids[pickTempered(z, T, this.moodRand)];
        return valid.includes(pick) ? pick : null;
      }, null);
      if (moodPick !== null) return moodPick;
    }
    if (this.residualOff.has('lakeTarget')) return t;
    return safely(() => this.residualPolicy.lakeTarget(obs, valid, t), t);
  }

  override declareLake(obs: PlayerObservation, targetId: string, trueFaction: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    // 鐵邏輯（IronGate.ts；沒有開關）：紅方和自己主觀視角矛盾的宣告換掉（殘差層／心情換過之後也一樣）。
    return ironFixDeclare(obs, targetId, this.declareLake0(obs, targetId, trueFaction));
  }

  private declareLake0(obs: PlayerObservation, targetId: string, trueFaction: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    const c = super.declareLake(obs, targetId, trueFaction);
    // A0：藍方持湖者照實宣告——心情不碰。
    const v = obs.myTeam === 'evil' && trueFaction !== undefined ? this.moodView(obs) : null;
    if (v) {
      const moodClaim = safely<'good' | 'evil' | null | undefined>(() => {
        if (this.focusHit(v)) return c;
        if (this.logicHit(v)) return this.shallowAgent(obs).declareLake(obs, targetId, trueFaction);
        const T = this.temperature(v);
        const g = v.grudge.get(targetId) ?? 0;
        const tr = v.trust.get(targetId) ?? 0;
        if (this.residualOff.has('lakeClaim') || (T <= 0 && g === 0 && tr === 0)) return undefined;
        const z = this.residualPolicy.lakeClaimLogit(obs, targetId, trueFaction, c);
        if (z === null) return undefined;
        return pickBinary(z + MOOD.grudge * g - MOOD.trust * tr, T, this.moodRand) ? 'evil' : 'good';
      }, undefined);
      if (moodClaim !== undefined) return moodClaim;
    }
    if (this.residualOff.has('lakeClaim')) return c;
    return safely(() => this.residualPolicy.lakeClaim(obs, targetId, trueFaction, c), c);
  }

  /** 決定理由前面加的心情（平常 → null）。 */
  chatMoodNote(round: number | undefined, seatLabel: (id: string) => string): string | null {
    return this.chatMood ? this.chatMood.note(round, seatLabel) : null;
  }
}

/** 正式對局要不要套殘差層：環境變數 `KNIGHT_RESIDUAL_LIVE=off` 關掉（只套開關，同 #222 以前）。擂台一律套。 */
export function liveResidualEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.KNIGHT_RESIDUAL_LIVE ?? '').trim().toLowerCase() !== 'off';
}

/** 要不要用 v3 模仿層：環境變數 `KNIGHT_MODEL=v2` 關掉（有 v3 權重的騎士也退回 v2 殘差層）。 */
export function imitationEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.KNIGHT_MODEL ?? '').trim().toLowerCase() !== 'v2';
}

/** 要不要用 v4：`KNIGHT_MODEL=v3`（或 v2）關掉，退回 v3（或 v2）。 */
export function imitation4Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const m = (env.KNIGHT_MODEL ?? '').trim().toLowerCase();
  return m !== 'v2' && m !== 'v3';
}

/** 一位騎士上桌時的那一層（v2 殘差層、v3 模仿層、v4 = 每人那一層 ＋ v3 的權重）。 */
export type KnightLayer = ResidualWeights | ImitationWeights | Imitation4Bundle;

/**
 * 一位騎士上桌時用哪一層：profile 有 v4 `imitation4`（＋ v3 `imitation`）→ v4；`KNIGHT_MODEL=v3` → v3；`KNIGHT_MODEL=v2` → v2 `residual`；
 * 都沒有 → 只有開關。
 */
export function knightLayerOf(
  profile: { residual?: ResidualWeights; imitation?: ImitationWeights; imitation4?: Imitation4Layer } | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): KnightLayer | undefined {
  if (!profile) return undefined;
  if (profile.imitation4 && profile.imitation && imitation4Enabled(env)) return { version: 4, layer: profile.imitation4, v3: profile.imitation };
  if (profile.imitation && imitationEnabled(env)) return profile.imitation;
  return profile.residual;
}

/** 那一層 → 重新打分的物件（擂台、正式對局、模擬瓦的騎士作答共用）。 */
export function knightPolicyOf(layer: KnightLayer, tuning: Readonly<Partial<AgentTuning>>): KnightPolicy {
  if (layer.version === 4) return new ImitationPolicy4(layer as Imitation4Bundle, tuning);
  if (layer.version === 3) return new ImitationPolicy(layer as ImitationWeights, tuning);
  return new ResidualPolicy(layer as ResidualWeights, tuning);
}

/** 有殘差層／模仿層或開了「發言狀態影響行為」→ KnightAgent；都沒有 → 一般的 HeuristicAgent（同樣的開關）。 */
export function buildKnightAgent(
  agentId: string,
  tuning: Partial<AgentTuning> | undefined,
  residual: KnightLayer | undefined | null,
  residualOff?: readonly ResidualAction[],
  chatMood?: ChatMoodConfig | null,
): HeuristicAgent {
  return residual || chatMoodActive(chatMood)
    ? new KnightAgent(agentId, tuning, residual, residualOff, chatMood)
    : new HeuristicAgent(agentId, undefined, undefined, tuning);
}
