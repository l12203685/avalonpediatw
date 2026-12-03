/**
 * 紅藍互相剝削（RSI 第 2 層，`docs/ai/rsi/RED_BLUE.md`）找到、要交站長決定的藍方混同開關。全部預設關。
 *
 * 站長 2026-12-03（意思）：一個動作如果只有一種角色會做（100%），做的人就等於被認出來——例如紅方聽牌時在可能失敗的隊上內黑，
 * 如果只有梅林會這樣投，刺客就鎖定梅林；派西、忠臣也會這樣投，梅林的範圍就鎖不住。
 *
 * `poolNeiHeiRB = θ`（0–1，0 = 關）：忠臣／派西、投票、自己在隊上、不是隊長、非強制（第 1–4 次提議）、紅方已兩勝、這一票本來是贊成，
 * 而且自己的後驗 P(隊上沒有紅) < θ → 改投反對（內黑）。忠臣的後驗就是公開視角；派西用自己看得到的拇指。
 * 不做：隊長自己的提議、重提自己這一局派過的隊（`leaderSelfApproveReason`，硬規則）；後驗算不出來。
 * `poolNeiHeiScopeRB`（位元）：1 = 第 3 局起紅方還沒兩勝也做（鎖定帳：AI騎士 第 3 局起在有紅的隊上內黑、隊被否決的人 69% 是梅林，真人 21%）；2 = 只有第 3 局起。
 * `poolNeiHeiMixRB = q`（0 = 每次）：只在照座位、局、第幾次提議、隊雜湊 < q 的決策點做（混合策略）。
 * 只改忠臣／派西自己的票（贊成 → 反對），不碰梅林、紅方、派隊、湖、刺殺。A0、A1 不相干。開關關時逐局相同（不抽亂數、不改狀態）。
 */
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { bayesOptionsOf, bayesTeamClean } from './belief/BayesBelief';
import { leaderSelfApproveReason } from './GoodLeadConsistent';

/** 診斷計數（研究腳本用；不影響決策）。 */
export const rsiRedBlueStats = { poolNeiHeiApplies: 0, poolNeiHeiFlips: 0 };

function hash01(key: string): number {
  let h = 0x811c9dc5;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return (h % 10000) / 10000;
}

/** 範圍（不含後驗門檻與混合）：純函數，不抽亂數。 */
export function poolNeiHeiApplies(tuning: Readonly<AgentTuning>, obs: PlayerObservation, vote: boolean): boolean {
  if (!((tuning.poolNeiHeiRB ?? 0) > 0) || !vote) return false;
  if (obs.gamePhase !== 'team_vote' || obs.myTeam !== 'good') return false;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return false;
  const team = obs.proposedTeam ?? [];
  if (!team.includes(obs.myPlayerId) || obs.currentLeader === obs.myPlayerId) return false;
  if ((obs.failCount ?? 0) >= 4) return false;
  const scope = tuning.poolNeiHeiScopeRB ?? 0;
  const round = obs.currentRound ?? 1;
  if ((scope & 2) !== 0 && round < 3) return false;
  const redMatch = (obs.questResults ?? []).filter((r) => r === 'fail').length >= 2;
  if (!redMatch && !((scope & 1) !== 0 && round >= 3)) return false;
  if (leaderSelfApproveReason(tuning, obs)) return false;
  return true;
}

/** 這一票要不要改成內黑（true = 改投反對）。 */
export function poolNeiHeiFlip(tuning: Readonly<AgentTuning>, obs: PlayerObservation, vote: boolean): boolean {
  if (!poolNeiHeiApplies(tuning, obs, vote)) return false;
  rsiRedBlueStats.poolNeiHeiApplies++;
  const q = tuning.poolNeiHeiMixRB ?? 0;
  const team = obs.proposedTeam ?? [];
  if (q > 0 && hash01(`rb|${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${team.join(',')}`) >= q) return false;
  const p = bayesTeamClean(obs, team, bayesOptionsOf(tuning));
  if (p === null || !(p < tuning.poolNeiHeiRB)) return false;
  rsiRedBlueStats.poolNeiHeiFlips++;
  return true;
}
