/**
 * 第 95 回合（練習局回饋 12/2：一位真人朋友和練習房的 AI騎士 打的兩局；兩局都在 #349（每一層都守鐵邏輯閘門）、#369（站長裁定 12/02）上線之前）。
 *
 * 回饋的整體印象（轉述）：同一隊在同一局被不同的隊長連派三次（照派）；機器人不管黑白球——真人一直在自己在的隊上投反對（內黑），
 * 沒有人讀這個資訊，卻還是一直派他，而且連他內黑過的那幾個人一起派（玩家的意思：不吃我的資訊，就不要派我）。
 *
 * 真人牌譜（`scripts/neihei95.py`）：內黑的人是紅的比例比在隊上投票的人裡紅的比例低（第 1–2 局 22% 對 28%、第 3–5 局 16%），
 * 藍方內黑時隊上真的有紅 76–79%；之後的隊長還放內黑的人 66%（同一隊投贊成的人 54%）、內黑的是紅時藍方隊長只放 44%。
 * 現在的信念有讀內黑（`BayesBelief` 的投票格子：陣營 × 在隊上 × 贊成 × 隊上有沒有紅），但真人桌的讀法把藍方讀票打折（`blueVoteTemper57`）。
 *
 * 開關（預設 0＝關；關著時對局逐一相同。例外：`knightCopyAny95`、`knightExactCopy95` 預設 1——站長 12/02 少照派（#303/#369）延伸到 AI騎士 那一層，12/03 練習房回饋）：
 * - `neiHeiRead95` = λ（信念，`BayesBelief.ts`）：藍方座位把別人（不是隊長）在非強制提議上的內黑多算 λ 次（和其他票同樣的打折；第一版不打折，自我對打藍方 −11.4pp，太強）。
 * - `neiHeiConsistency95` = δ：忠臣／派西當隊長（非強制），正式流程的隊「放了 X、又放了 X 內黑過的那一隊（這一局或上一局）其他人全部
 *   （不算自己）」→ 前後不一致（信 X 就該換掉那幾個人，不信 X 就別派 X）；在乾淨機率 ≥ δ × 原本那一隊、前後一致、這一局沒派過的隊裡挑最乾淨的。
 *   X 是自己時也算（自己內黑過的隊，不再把那一隊其他人全部派出去）。AI騎士 的殘差層也不能把引擎前後一致的隊換成不一致的（`neiHeiResidualBreach95`）。
 * - `knightCopyAny95`（0／1；AI騎士 那一層）：殘差層的照抄護欄（`arena/knightAgent.residualCopyBreach`，PR #263）現在只看同一局「上一次」的提議；
 *   練習局 A 的 9家（紅）照抄第 2-1／2-2 次的 2679、局 B 的 8家 照抄第 2-1 次的 3680，前面一次都是別的隊，所以擋不到。開著時看這一局前面每一次非強制提議。
 * - `knightExactCopy95`（0／1；AI騎士 那一層）：殘差層不能把引擎「不是完全照派」的隊換成完全照派（上一隊 − 上一個隊長 ＋ 自己；站長 12/02 #303 的定義、
 *   `Round93.isExactCopy93`）。#369 的 `exactCopy93` 只管引擎；練習房（每座隨機 AI騎士）第 1 局 2家 完全照派在 #369 之後還是 27.7%（真人 1.0%）。兩個陣營都看；強制局不管。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { camp, cleanOf, combos, failsRequired, isExactCopy93, key, prevProposal93 } from './Round93';
import { hash01 } from './Realism91';

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const round95Stats = { consSeen: 0, consSwap: 0, consNoAlt: 0, consResidual: 0, copyAnyResidual: 0, exactCopyResidual: 0 };

type Allowed = (team: readonly string[]) => boolean;

/** 一次內黑：`voter` 在 `team` 上（不是隊長）投反對，非強制提議。 */
export interface NeiHei95 { voter: string; team: readonly string[]; round: number }

/** 這一局與上一局的內黑（非強制、第 1–4 次；隊長自己的反對不算）。 */
export function neiHeiEvents95(obs: PlayerObservation): NeiHei95[] {
  const round = obs.currentRound ?? 1;
  const out: NeiHei95[] = [];
  for (const v of obs.voteHistory ?? []) {
    if (v.round < round - 1 || v.round > round || (v.attempt ?? 1) >= 5) continue;
    for (const id of v.team) {
      if (id === v.leader) continue;
      if (v.votes[id] === false) out.push({ voter: id, team: v.team, round: v.round });
    }
  }
  return out;
}

/**
 * 前後不一致：`team` 放了某個內黑的 X，又放了 X 內黑過的那一隊其他人全部（不算 `me`；那一隊扣掉 X、`me` 之後還有人才算）。
 */
export function neiHeiInconsistent95(obs: PlayerObservation, team: readonly string[], me: string = obs.myPlayerId): boolean {
  const set = new Set(team);
  for (const e of neiHeiEvents95(obs)) {
    if (!set.has(e.voter)) continue;
    const need = e.team.filter((id) => id !== e.voter && id !== me);
    if (need.length > 0 && need.every((id) => set.has(id))) return true;
  }
  return false;
}

function consistencyApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (!((tuning.neiHeiConsistency95 ?? 0) > 0) || camp(obs) !== 'good' || obs.publicLoyalView === true) return false;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return false;
  return (obs.failCount ?? 0) < 4;
}

/** `neiHeiConsistency95`：見檔頭。不適用或沒有可換的隊時回傳原本的動作（同一個物件）。 */
export function neiHeiConsistencyTeam95(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  if (action.type !== 'team_select' || !consistencyApplies(tuning, obs)) return action;
  const me = obs.myPlayerId;
  if (!neiHeiInconsistent95(obs, action.teamIds, me)) return action;
  round95Stats.consSeen++;
  const round = obs.currentRound ?? 1;
  const clean = cleanOf(obs, tuning, failsRequired(obs, round));
  if (!clean) return action;
  const delta = tuning.neiHeiConsistency95 ?? 0;
  const size = action.teamIds.length;
  const p0 = clean(action.teamIds);
  const used = new Set((obs.voteHistory ?? []).filter((v) => v.round === round).map((v) => key(v.team)));
  let best: { team: string[]; p: number; h: number } | null = null;
  for (const fill of combos(obs.allPlayerIds.filter((id) => id !== me), size - 1)) {
    const team = [me, ...fill];
    const k = key(team);
    if (used.has(k) || neiHeiInconsistent95(obs, team, me)) continue;
    const p = clean(team);
    if (!(p >= delta * p0)) continue;
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${k}|nh95`);
    if (best && (p < best.p - 1e-12 || (Math.abs(p - best.p) <= 1e-12 && h >= best.h))) continue;
    if (!allowed(team)) continue;
    best = { team, p, h };
  }
  if (!best) { round95Stats.consNoAlt++; return action; }
  round95Stats.consSwap++;
  return { type: 'team_select', teamIds: best.team };
}

/** AI騎士 殘差層：換出來的隊前後不一致、引擎原本的隊不是 → true（這一隊不能用）。`neiHeiConsistency95` 開著才看。 */
export function neiHeiResidualBreach95(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[], engineTeam: readonly string[]): boolean {
  if (!consistencyApplies(tuning, obs)) return false;
  const bad = neiHeiInconsistent95(obs, team) && !neiHeiInconsistent95(obs, engineTeam);
  if (bad) round95Stats.consResidual++;
  return bad;
}

/** 同一局前面每一次非強制提議的隊（第 1 次提議 → 空）。 */
export function earlierSameRoundTeams95(obs: PlayerObservation): (readonly string[])[] {
  const round = obs.currentRound ?? 1;
  return (obs.voteHistory ?? []).filter((v) => v.round === round && (v.attempt ?? 1) < 5).map((v) => v.team);
}

/**
 * `knightCopyAny95`：殘差層換出來的隊和同一局前面某一次（非強制）提議完全一樣、引擎原本的隊不是 → true（這一隊不能用）。兩個陣營都看；強制局不管。
 */
export function knightCopyAnyBreach95(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[], engineTeam: readonly string[]): boolean {
  if (!((tuning.knightCopyAny95 ?? 0) > 0) || (obs.failCount ?? 0) >= 4) return false;
  const k = key(team);
  if (key(engineTeam) === k) return false;
  const bad = earlierSameRoundTeams95(obs).some((t) => t.length === team.length && key(t) === k);
  if (bad) round95Stats.copyAnyResidual++;
  return bad;
}

/** `knightExactCopy95`：殘差層換出來的隊是完全照派、引擎原本的隊不是 → true（這一隊不能用）。 */
export function knightExactCopyBreach95(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[], engineTeam: readonly string[]): boolean {
  if (!((tuning.knightExactCopy95 ?? 0) > 0) || (obs.failCount ?? 0) >= 4) return false;
  const prev = prevProposal93(obs);
  if (!prev) return false;
  const me = obs.myPlayerId;
  const bad = isExactCopy93(team, me, prev) && !isExactCopy93(engineTeam, me, prev);
  if (bad) round95Stats.exactCopyResidual++;
  return bad;
}
