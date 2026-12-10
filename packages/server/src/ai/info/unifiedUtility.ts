/**
 * 統一效用函數（任務收益 − 暴露代價 ＋ 情報增益）純數學核心模組（A1＋A2）。
 *
 * 對應規格：`docs/ai/research/unified_utility_a1_a2.md`（#451、#491）。
 *
 * 設計契約（站長 2026-12-08 裁定）：
 * 1. 每個 AI 各自獨立思考，嚴禁任何事先約定（座位順序約定、共用亂數序列、假設隊友默契配合）；
 *    所有決定性抽樣之雜湊種子強制納入決策者自己的座位（`seatKey`）。
 * 2. 紅方（`evil`）不歸本統一效用函數管轄（紅方依位階法＋出者恆出、藏者恆藏，大原則定不了時各自獨立判斷）。
 * 3. 冷啟動零變動：6 個正交權重預設全為 0；`mode === 0` 時立即短迴路。
 * 4. 湖中鏈鐵邏輯（「藍方不說謊」）於世界建構階段以硬過濾（`useLakes = true`）執行，絕不降格為軟加分。
 * 5. 本階段為純計算核心，尚未接線至 `ForwardAgent.ts` / `AgentTuning.ts`，對現行正式對局零影響。
 */

import type { Role } from '@avalon/shared';
import type { PlayerObservation } from '../types.js';
import {
  anotherLakeFollows,
  buildWorlds,
  DEFAULT_GOOD_LAKE_INFO_OPTIONS,
  type GoodLakeInfoOptions,
  type World,
} from '../GoodLakeInfo.js';
import { missionFailed } from '../missionFacts.js';

// ── 1. 統一效用權重配置（≤ 6 正交鍵，預設全關 = 0） ─────────────

export const UNIFIED_MODE_TEAM = 1;
export const UNIFIED_MODE_VOTE = 2;
export const UNIFIED_MODE_LAKE = 4;

export interface UnifiedUtilityConfig {
  /** 總開關位元組：1=派隊、2=投票、4=公開聯合熵選湖（0–7，預設 0） */
  mode: number;
  /** λ_exp,0：梅林分級暴露代價權重（>= 0，預設 0） */
  expWeight: number;
  /** τ_mix：梅林近優動作混合溫度（0=確定性，>0=獨立雜湊 Softmax，預設 0） */
  merlinTemp: number;
  /** 派西維爾主動掩護梅林權重（>= 0，預設 0） */
  percivalShield: number;
  /** λ_info,0：A2 公開聯合情報增益基礎權重（>= 0，預設 0） */
  infoWeight: number;
  /** 0=線性拉格朗日效用，1=R1–R3 非聽牌局改用 IDS 資訊比率（預設 0） */
  idsMode: 0 | 1;
}

export const DEFAULT_UNIFIED_UTILITY_CONFIG: Readonly<UnifiedUtilityConfig> = Object.freeze({
  mode: 0,
  expWeight: 0,
  merlinTemp: 0,
  percivalShield: 0,
  infoWeight: 0,
  idsMode: 0,
});

export function isUnifiedActive(
  cfg: Readonly<UnifiedUtilityConfig> | undefined,
  bit: number,
): boolean {
  if (!cfg || cfg.mode <= 0) return false;
  return (cfg.mode & bit) !== 0;
}

/** 紅方管轄邊界（§1.2）：僅藍方角色歸統一效用管轄。 */
export function isBlueUnifiedRole(role: Role): boolean {
  return role === 'merlin' || role === 'percival' || role === 'loyal';
}

// ── 2. 獨立思考決定性雜湊與防反制 Softmax（§1.4 / §2.2） ────────

/**
 * 決定性 FNV-1a 32-bit 雜湊，回傳 [0, 1)。
 * 強制納入決策者自己的座位 `seatKey`（不可為空），確保不同座位絕不共用亂數序列。
 */
export function independentHash01(seatKey: string, stateKey: string): number {
  const seat = seatKey.trim();
  if (seat.length === 0) {
    throw new Error('independentHash01 requires a non-empty decision-maker seatKey');
  }
  const input = `${seat}\u001f${stateKey}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0x100000000;
}

export interface ScoredCandidate<T> {
  item: T;
  score: number;
}

/**
 * 防反制混合策略選擇（§2.2 Anti-Exploit Softmax）：
 * - `temp <= 0`：純確定性 argmax（同分保留第一個）。
 * - `temp > 0`：在 `score >= maxScore - deltaBand` 的近優合法候選中，
 *   以包含決策者自身座位 `seatKey` 的 `independentHash01` 依 Softmax 機率抽樣。
 */
export function antiExploitSoftmaxSelect<T>(
  candidates: readonly ScoredCandidate<T>[],
  temp: number,
  seatKey: string,
  stateKey: string,
  deltaBand = 0.05,
): T {
  if (candidates.length === 0) {
    throw new Error('antiExploitSoftmaxSelect requires at least one candidate');
  }
  let bestIdx = 0;
  let maxScore = candidates[0].score;
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].score > maxScore) {
      maxScore = candidates[i].score;
      bestIdx = i;
    }
  }
  if (!(temp > 0) || candidates.length === 1) {
    return candidates[bestIdx].item;
  }

  const band = Math.max(0, deltaBand);
  const near = candidates.filter((c) => c.score >= maxScore - band);
  if (near.length <= 1) {
    return candidates[bestIdx].item;
  }

  const weights = near.map((c) => Math.exp((c.score - maxScore) / temp));
  let total = 0;
  for (const w of weights) total += w;
  if (!(total > 0) || !Number.isFinite(total)) {
    return candidates[bestIdx].item;
  }

  const u = independentHash01(seatKey, stateKey) * total;
  let acc = 0;
  for (let i = 0; i < near.length; i++) {
    acc += weights[i];
    if (u < acc) return near[i].item;
  }
  return near[near.length - 1].item;
}

// ── 3. A1：梅林分級暴露代價函數（§2.2） ────────────────────────

export type MerlinSeatTier = 'S' | 'M' | 'L';

export interface MerlinTierInfo {
  tier: MerlinSeatTier;
  baseMultiplier: number;
}

/**
 * 10 人標準局座位分級（0-based index：`4` = 5家、`9` = 0家）。
 * 非 10 人局一律歸 Tier-L（1.00）。
 */
export function merlinSeatTier(seatIndex: number, playerCount: number): MerlinTierInfo {
  if (playerCount === 10) {
    if (seatIndex === 4) return { tier: 'S', baseMultiplier: 1.6 };
    if (seatIndex === 9) return { tier: 'M', baseMultiplier: 1.15 };
  }
  return { tier: 'L', baseMultiplier: 1.0 };
}

export interface MerlinExposureMultiplier {
  tier: MerlinSeatTier;
  base: number;
  pubFactor: number;
  total: number;
}

/**
 * 計算梅林座位分級倍率 ω_seat × φ_pub（僅讀合法公開欄位，絕不觸碰私有身分）。
 */
export function merlinExposureMultiplier(obs: Readonly<PlayerObservation>): MerlinExposureMultiplier {
  const seatIndex = obs.allPlayerIds.indexOf(obs.myPlayerId);
  const { tier, baseMultiplier: base } = merlinSeatTier(seatIndex, obs.playerCount);
  let pubFactor = 1.0;

  if (tier === 'S') {
    // R1 1-1～1-4 提議（依公開 voteHistory）
    const r1Props = obs.voteHistory.filter((v) => v.round === 1 && v.attempt <= 4);
    if (r1Props.length > 0) {
      const pickedCount = r1Props.filter((v) => v.team.includes(obs.myPlayerId)).length;
      if (pickedCount === 0) {
        pubFactor *= 1.25;
      }
    }
    const r1First3 = obs.voteHistory.filter((v) => v.round === 1 && v.attempt <= 3);
    if (r1First3.length >= 2) {
      let pairs = 0;
      let overlapSum = 0;
      for (let i = 0; i < r1First3.length; i++) {
        const setA = new Set(r1First3[i].team);
        for (let j = i + 1; j < r1First3.length; j++) {
          pairs++;
          for (const id of r1First3[j].team) {
            if (setA.has(id)) overlapSum++;
          }
        }
      }
      if (pairs > 0 && overlapSum / pairs < 1.0) {
        pubFactor *= 1.15;
      }
    }
  } else if (tier === 'M') {
    const lakes = obs.lakeHistory ?? [];
    if (lakes.length > 0) {
      const tainted = new Set<string>();
      for (const q of obs.questHistory) {
        if (missionFailed(q)) {
          for (const id of q.team) tainted.add(id);
        }
      }
      const hasOtherCleanCover = obs.questHistory.some(
        (q) =>
          !missionFailed(q) &&
          q.team.some((id) => id !== obs.myPlayerId && !tainted.has(id)),
      );
      if (!hasOtherCleanCover) {
        pubFactor *= 1.1;
      }
    }
  } else {
    const meOnSuccess = obs.questHistory.some(
      (q) => !missionFailed(q) && q.team.includes(obs.myPlayerId),
    );
    if (meOnSuccess) {
      pubFactor *= 0.85;
    }
  }

  return { tier, base, pubFactor, total: base * pubFactor };
}

/**
 * 梅林派隊超額暴露代價（§2.2）：
 *   Cost_team = mult * max(0, leakExtra) / (S_stake * max(ckErr, 0.1))
 */
export function merlinTeamExposureCost(
  leakExtra: number,
  ckErr: number,
  blueWins: number,
  redWins: number,
  multiplier: number,
): number {
  const posLeak = Math.max(0, leakExtra);
  if (posLeak === 0 || multiplier <= 0) return 0;
  const stake = blueWins >= 2 || redWins >= 2 ? 2 : 1;
  const denom = stake * Math.max(ckErr, 0.1);
  return (multiplier * posLeak) / denom;
}

/**
 * 梅林分級藏身投票暴露代價（§2.2）：
 *   Cost_vote(v) = mult * max(0, -log2(P_pub(v)) - (-log2(P_pub(!v))))
 */
export function merlinVoteExposureCost(
  vote: 'approve' | 'reject',
  pPubApprove: number,
  multiplier: number,
): number {
  if (multiplier <= 0) return 0;
  const pApp = Math.min(1 - 1e-6, Math.max(1e-6, pPubApprove));
  const pVote = vote === 'approve' ? pApp : 1 - pApp;
  const pOther = 1 - pVote;
  const surprisalGap = -Math.log2(pVote) - -Math.log2(pOther);
  return multiplier * Math.max(0, surprisalGap);
}

// ── 4. A1：派西維爾主動掩護梅林（§2.3，零資訊外洩） ───────────

export interface PercivalThumbRead {
  fav: string;
  unfav: string;
  conf: number;
}

export const PERCIVAL_SHIELD_MIN_CONF = 0.7;

/**
 * 派西維爾派隊主動掩護收益（負暴露代價，§2.3）。
 * 嚴格零外洩：僅讀取 `myRole`、`knownWizards`、`currentRound`、`allPlayerIds`、`playerCount`。
 * 嚴格遵守 `INV-R1NT`（`currentRound < 2` 一律回傳 0）。
 */
export function percivalTeamShieldBonus(
  obs: Readonly<Pick<PlayerObservation, 'myRole' | 'knownWizards' | 'currentRound' | 'allPlayerIds' | 'playerCount'>>,
  team: readonly string[],
  cleanOwn: number,
  read: Readonly<PercivalThumbRead> | null,
): number {
  if (obs.myRole !== 'percival') return 0;
  if ((obs.knownWizards ?? []).length !== 2) return 0;
  if (obs.currentRound < 2) return 0; // INV-R1NT
  if (!read || read.conf < PERCIVAL_SHIELD_MIN_CONF) return 0;
  if (team.includes(read.unfav)) return 0;

  const hasFav = team.includes(read.fav) ? 1 : 0;
  const isClean = cleanOwn >= 0.75 ? 1 : 0;
  const favIdx = obs.allPlayerIds.indexOf(read.fav);
  const beta = obs.playerCount === 10 && favIdx === 4 ? 1.4 : 1.0; // 5家梅林強化擋刀
  return read.conf * (0.5 * hasFav + 0.5 * isClean) * beta;
}

/**
 * 派西維爾投票主動掩護收益（§2.3）：
 * 對含 `read.unfav` 隊伍投反對時給予掩護增量；R1 或信心不足一律回傳 0。
 */
export function percivalVoteShieldBonus(
  obs: Readonly<Pick<PlayerObservation, 'myRole' | 'knownWizards' | 'currentRound'>>,
  team: readonly string[],
  vote: 'approve' | 'reject',
  read: Readonly<PercivalThumbRead> | null,
  gamma = 1.0,
): number {
  if (obs.myRole !== 'percival') return 0;
  if ((obs.knownWizards ?? []).length !== 2) return 0;
  if (obs.currentRound < 2) return 0;
  if (!read || read.conf < PERCIVAL_SHIELD_MIN_CONF) return 0;
  if (vote === 'reject' && team.includes(read.unfav)) {
    return gamma * read.conf;
  }
  return 0;
}

// ── 5. A2：公開聯合熵 EIG 選湖（§3.1） ─────────────────────────

/** 精確計算世界權重分布的聯合香農熵 H_joint(P)（單位：bits）。 */
export function jointEntropyBits(
  worlds: readonly World[],
  filter?: (mask: number) => boolean,
): { entropy: number; totalWeight: number } {
  let totalWeight = 0;
  for (let i = 0; i < worlds.length; i++) {
    const world = worlds[i];
    if (filter && !filter(world.mask)) continue;
    if (world.w > 0) totalWeight += world.w;
  }
  if (!(totalWeight > 0)) return { entropy: 0, totalWeight: 0 };

  let entropy = 0;
  for (let i = 0; i < worlds.length; i++) {
    const world = worlds[i];
    if (filter && !filter(world.mask)) continue;
    if (world.w <= 0) continue;
    const p = world.w / totalWeight;
    if (p > 1e-15) entropy -= p * Math.log2(p);
  }
  return { entropy, totalWeight };
}

export interface GoodLakeJointCandidateScore {
  id: string;
  pEvil: number;
  pEvilCommon: number;
  /** 公開聯合世界熵的期望下降量 EIG_lake^joint(c)（單位：bits） */
  jointEig: number;
  /** 信任鏈延續價值 T_chain(c) */
  trust: number;
  /** jointEig + trust */
  score: number;
  wentOnMission: boolean;
}

export interface GoodLakeJointAnalysis {
  candidates: GoodLakeJointCandidateScore[];
  trustWeight: number;
  /** 選湖前公開聯合熵 H_joint(P_pub)（單位：bits） */
  publicJointEntropy: number;
  /** 是否因歷史宣告矛盾而退回不含湖約束之世界 */
  droppedLakes: boolean;
}

function marginalEvilProb(worlds: readonly World[], bit: number): number {
  let total = 0;
  let evil = 0;
  for (let i = 0; i < worlds.length; i++) {
    const { mask, w } = worlds[i];
    if (w <= 0) continue;
    total += w;
    if ((mask & bit) !== 0) evil += w;
  }
  return total > 0 ? evil / total : 0.5;
}

/**
 * A2 公開聯合熵 EIG 選湖分析器（§3.1）。
 * 1. 先以 `useLakes = true` 建構世界，將「藍方不說謊」湖中鏈鐵邏輯作為硬過濾。
 * 2. 計算 `EIG_lake^joint(c) = H_joint(P_pub) - E_{X_c ~ P_own}[H_joint(P_pub | X_c)]`。
 * 3. 保留 `GoodLakeInfo.ts` 既有的信任鏈延續價值 `T_chain(c)`。
 */
export function analyzeGoodLakeJoint(
  obs: PlayerObservation,
  candidates: readonly string[],
  options: Readonly<GoodLakeInfoOptions> = DEFAULT_GOOD_LAKE_INFO_OPTIONS,
  trustAtRedTwo = false,
): GoodLakeJointAnalysis | null {
  if (candidates.length === 0) return null;
  if (!isBlueUnifiedRole(obs.myRole)) return null;

  let droppedLakes = false;
  let belief = buildWorlds(obs, true, true);
  let common = buildWorlds(obs, false, true);
  if (belief.length === 0 || common.length === 0) {
    droppedLakes = true;
    belief = buildWorlds(obs, true, false);
    common = buildWorlds(obs, false, false);
  }
  if (belief.length === 0 || common.length === 0) return null;

  const ids = obs.allPlayerIds;
  const { entropy: h0 } = jointEntropyBits(common);
  const onMission = new Set(obs.questHistory.flatMap((q) => q.team));

  const raw = candidates.map((id) => {
    const idx = ids.indexOf(id);
    if (idx < 0) {
      return { id, pEvil: 0.5, pEvilCommon: 0.5, jointEig: 0, wentOnMission: false };
    }
    const bit = 1 << idx;
    const pEvil = marginalEvilProb(belief, bit);
    const pEvilCommon = marginalEvilProb(common, bit);

    let expectedEntropy = 0;
    for (const [isEvil, p] of [[true, pEvil], [false, 1 - pEvil]] as const) {
      if (p <= 1e-12) continue;
      const cond = jointEntropyBits(common, (mask) => ((mask & bit) !== 0) === isEvil);
      expectedEntropy += p * (cond.totalWeight > 0 ? cond.entropy : h0);
    }

    return {
      id,
      pEvil,
      pEvilCommon,
      jointEig: h0 - expectedEntropy,
      wentOnMission: onMission.has(id),
    };
  });

  const redHasTwo = obs.questResults.filter((r) => r === 'fail').length >= 2;
  const trustWeight = anotherLakeFollows(obs) && (!redHasTwo || trustAtRedTwo) ? options.trustWeight : 0;
  const bestEig = Math.max(...raw.map((c) => c.jointEig));
  const nextLakeValue = Math.max(0, bestEig);

  const scored: GoodLakeJointCandidateScore[] = raw.map((c) => {
    const trust = trustWeight * (1 - 2 * c.pEvil) * nextLakeValue;
    return { ...c, trust, score: c.jointEig + trust };
  });

  return {
    candidates: scored,
    trustWeight,
    publicJointEntropy: h0,
    droppedLakes,
  };
}

/** 依公開聯合熵 EIG＋信任鏈挑選最高分選湖目標（同分依輸入順序決定性決斷）。 */
export function pickGoodLakeTargetJoint(
  obs: PlayerObservation,
  candidates: readonly string[],
  options: Readonly<GoodLakeInfoOptions> = DEFAULT_GOOD_LAKE_INFO_OPTIONS,
  trustAtRedTwo = false,
): string | null {
  const analysis = analyzeGoodLakeJoint(obs, candidates, options, trustAtRedTwo);
  if (!analysis || analysis.candidates.length === 0) return null;
  let best = analysis.candidates[0];
  for (let i = 1; i < analysis.candidates.length; i++) {
    if (analysis.candidates[i].score > best.score + 1e-12) {
      best = analysis.candidates[i];
    }
  }
  return best.id;
}

// ── 6. A2：局數衰減排程與統一／IDS 資訊導向派隊（§3.2） ───────

/**
 * 探索權重 λ_info(i, r, s) 局數與比分門控衰減（§3.2）：
 * - 聽牌局（w_B >= 2 或 w_R >= 2）或 R4/R5：嚴格歸零（零探索）。
 * - R1/R2 第 5 次強制局（failCount >= 4）：0.20 × baseWeight。
 * - R1 非強制：1.00；R2 非強制：0.75；R3 非聽牌：0.40。
 */
export function infoWeightSchedule(
  baseWeight: number,
  round: number,
  failCount: number,
  blueWins: number,
  redWins: number,
): number {
  if (!(baseWeight > 0)) return 0;
  if (blueWins >= 2 || redWins >= 2 || round >= 4) return 0;
  if (round <= 2 && failCount >= 4) return 0.2 * baseWeight;
  if (round === 1) return 1.0 * baseWeight;
  if (round === 2) return 0.75 * baseWeight;
  if (round === 3) return 0.4 * baseWeight;
  return 0;
}

/**
 * 計算隊伍之有效公開情報增益（§3.2）：
 * 若為無故照派（`isExactCopy && !isReuse`），扣除 `copyDiscount` 並壓至 >= 0（預設直接歸零）。
 */
export function effectivePublicEig(
  eigMission: number,
  eigVote: number,
  isExactCopy: boolean,
  isReuse: boolean,
  kappaVote = 1.0,
  copyDiscount?: number,
): number {
  const raw = Math.max(0, eigMission) + Math.max(0, kappaVote) * Math.max(0, eigVote);
  if (!isExactCopy || isReuse) return raw;
  if (copyDiscount === undefined) return 0;
  return Math.max(0, raw - copyDiscount);
}

export interface ProposalUnifiedInput<T = readonly string[]> {
  team: T;
  evMission: number;
  /** 梅林為正暴露代價；派西維爾主動掩護為負暴露代價；忠臣為 0 */
  costExposure: number;
  eigPublic: number;
}

export interface ProposalUnifiedContext {
  role: Role;
  round: number;
  failCount: number;
  blueWins: number;
  redWins: number;
  /** IDS 安全遺憾護欄 Δ_max（預設 0.08） */
  idsDeltaMax?: number;
  /** IDS 後驗遺憾下界 δ_floor（預設 0.02；依 #517 修正忠臣 Δ=0 時退化問題） */
  idsRegretFloor?: number;
  /** IDS 分母防零常數 ε_ids（預設 0.05） */
  idsEpsilon?: number;
}

export const DEFAULT_IDS_REGRET_FLOOR = 0.02;

export interface ScoredProposal<T = readonly string[]> {
  team: T;
  utility: number;
  regret: number;
  eigPublic: number;
  idsRatio: number | null;
  usedIds: boolean;
}

/**
 * 統一效用／IDS 派隊評分器（§1.2 ＋ §3.2）。
 * - 紅方角色不套用暴露與探索項，僅回傳 `evMission`。
 * - `idsMode = 0`（或聽牌／R4+）：線性統一效用 `EV - λ_exp * Cost + λ_info * EIG`。
 * - `idsMode = 1`（且處於 R1–R3 非聽牌非強制局）：在滿足 `Δ(T) <= Δ_max` 之候選中最小化
 *   `Ψ(T) = (Δ(T)^2 + λ_exp * max(0, Cost)) / (EIG + ε_ids)`（輸出 `utility = -Ψ(T)` 以便統一取最大值）。
 */
export function scoreProposalsUnified<T>(
  candidates: readonly ProposalUnifiedInput<T>[],
  cfg: Readonly<UnifiedUtilityConfig>,
  ctx: Readonly<ProposalUnifiedContext>,
): ScoredProposal<T>[] {
  if (candidates.length === 0) return [];

  if (!isBlueUnifiedRole(ctx.role) || !isUnifiedActive(cfg, UNIFIED_MODE_TEAM)) {
    return candidates.map((c) => ({
      team: c.team,
      utility: c.evMission,
      regret: 0,
      eigPublic: Math.max(0, c.eigPublic),
      idsRatio: null,
      usedIds: false,
    }));
  }

  let maxEv = -Infinity;
  for (const c of candidates) {
    if (c.evMission > maxEv) maxEv = c.evMission;
  }

  const lambdaExp = Math.max(0, cfg.expWeight);
  const lambdaInfo = infoWeightSchedule(
    cfg.infoWeight,
    ctx.round,
    ctx.failCount,
    ctx.blueWins,
    ctx.redWins,
  );

  const idsEligible =
    cfg.idsMode === 1 &&
    lambdaInfo > 0 &&
    ctx.round <= 3 &&
    ctx.blueWins < 2 &&
    ctx.redWins < 2 &&
    !(ctx.round <= 2 && ctx.failCount >= 4);

  const deltaMax = ctx.idsDeltaMax ?? 0.08;
  const regretFloor = Math.max(0, ctx.idsRegretFloor ?? DEFAULT_IDS_REGRET_FLOOR);
  const eps = ctx.idsEpsilon ?? 0.05;

  if (idsEligible) {
    return candidates.map((c) => {
      const regret = Math.max(0, maxEv - c.evMission);
      const eig = Math.max(0, c.eigPublic);
      if (regret > deltaMax + 1e-12) {
        return {
          team: c.team,
          utility: -Infinity,
          regret,
          eigPublic: eig,
          idsRatio: Infinity,
          usedIds: true,
        };
      }
      // §3.2 (#517)：後驗遺憾下界 δ̃(T) = max(Δ(T), δ_floor)，避免忠臣最佳隊 Δ=0 退化為純 EV argmax
      const effRegret = Math.max(regret, regretFloor);
      const exposureTerm = lambdaExp * Math.max(0, c.costExposure);
      const shieldBonus = lambdaExp * Math.max(0, -c.costExposure);
      const numerator = Math.max(0, effRegret * effRegret + exposureTerm - shieldBonus);
      const ratio = numerator / (eig + eps);
      return {
        team: c.team,
        utility: -ratio,
        regret,
        eigPublic: eig,
        idsRatio: ratio,
        usedIds: true,
      };
    });
  }

  return candidates.map((c) => {
    const regret = Math.max(0, maxEv - c.evMission);
    const eig = Math.max(0, c.eigPublic);
    const utility = c.evMission - lambdaExp * c.costExposure + lambdaInfo * eig;
    return {
      team: c.team,
      utility,
      regret,
      eigPublic: eig,
      idsRatio: null,
      usedIds: false,
    };
  });
}

/**
 * 從已評分候選中選出最終派隊（§2.2 ＋ §3.2 #517）：
 * - 梅林且 `merlinTemp > 0` 時，在近優帶內以自身座位獨立雜湊 Softmax 抽樣；
 * - 其餘情況採確定性最高效用，效用同分（誤差 <= 1e-12）時優先取較高 `eigPublic`。
 */
export function pickProposalUnified<T>(
  scored: readonly ScoredProposal<T>[],
  cfg: Readonly<UnifiedUtilityConfig>,
  role: Role,
  seatKey: string,
  stateKey: string,
  deltaBand = 0.05,
): T {
  if (scored.length === 0) {
    throw new Error('pickProposalUnified requires at least one scored proposal');
  }
  if (role === 'merlin' && cfg.merlinTemp > 0) {
    return antiExploitSoftmaxSelect(
      scored.map((s) => ({ item: s.team, score: s.utility })),
      cfg.merlinTemp,
      seatKey,
      stateKey,
      deltaBand,
    );
  }
  let best = scored[0];
  for (let i = 1; i < scored.length; i++) {
    const cur = scored[i];
    if (
      cur.utility > best.utility + 1e-12 ||
      (Math.abs(cur.utility - best.utility) <= 1e-12 && cur.eigPublic > best.eigPublic + 1e-12)
    ) {
      best = cur;
    }
  }
  return best.team;
}
