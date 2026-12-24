/**
 * 紅方兩勝的第 4 局（比分 藍:紅 = 1:2、這局要兩張失敗）：好人照「最多一個不確定的人」想（`AgentTuning.r4MatchPoint`，預設 3）。
 *
 * 百科〈聽牌與決勝局〉（wiki-207）一、紅方聽牌・藍方・派票：
 * - 【邏輯】1:2 的第 4 局（5 人隊，2 張失敗開紅）：只有一個壞人時任務不會開紅，所以可以容許一人不確定；兩個壞人就會輸。
 * - 【經驗】這一局的核心目標是「不讓兩個壞人同車」，不必強求五人全好。
 * 同篇・投票【邏輯】：第 4 局（5 人隊）只要 1 顆外白。〈尾家〉（wiki-206）4-5：藍方隊長可以容許一位「不確定」的人。
 *
 * 只在 1:2：2:1 時百科（wiki-207 二）把藏梅林放第一，第 49 回合量到改目標的代價（刺中梅林 +4.5pp）來自那一格。隊長與投票一起改
 * （第 49 回合另一個原因：隊長改了、投票的人還在看「沒有紅」）。
 *
 * 適用的座位：真的藍方座位（`seatTeam` 藍）。梅林、派西「照只看公開紀錄的忠臣」的視角（`publicLoyalView`）也算：那是在模仿忠臣，忠臣
 * 現在這樣想，模仿的也要一樣；紅方照忠臣投票的視角（`redLoyalView`）不算。
 */
import type { AgentTuning } from './AgentTuning';
import { bayesTeamClean, bayesTeamRedsBelow, type BayesOptions } from './belief/BayesBelief';
import { failsRequired47 } from './BlueRound47';
import type { PlayerObservation } from './types';

/** 一隊會過任務的機會：隊上的紅不到 `need` 個（自己的後驗）。派隊、投票、換隊的守門都用這一個；沒有說得通的紅方組合 = null。 */
export function safeChance(obs: PlayerObservation, team: readonly string[], need: number, opts: Readonly<BayesOptions>): number | null {
  return need >= 2 ? bayesTeamRedsBelow(obs, team, need, opts) : bayesTeamClean(obs, team, opts);
}

/** 局面：第 4 局、要兩張失敗、比分 1:2（只看公開比分，不看座位）。 */
export function r4MatchPointCell(obs: PlayerObservation): boolean {
  if ((obs.currentRound ?? 1) !== 4 || failsRequired47(obs) !== 2) return false;
  const q = obs.questResults ?? [];
  return q.filter((r) => r === 'fail').length === 2 && q.filter((r) => r === 'success').length === 1;
}

/** `r4MatchPoint` 的位元 `bit`（1 = 隊長挑隊、2 = 投票）在這個座位、這個局面適用嗎。 */
export function r4MatchPointNow(tuning: Readonly<AgentTuning>, obs: PlayerObservation, bit: 1 | 2): boolean {
  if (((tuning.r4MatchPoint ?? 0) & bit) === 0) return false;
  if (obs.myTeam !== 'good' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.redLoyalView === true) return false;
  // `percivalStance` 位元 16（#599）：梅林、派西模仿的公開忠臣視角不套這一條。
  if (obs.publicLoyalView === true && (Math.round(tuning.percivalStance ?? 0) & 16) !== 0) return false;
  return r4MatchPointCell(obs);
}

/**
 * 好人投票比較隊伍時用的「夠安全」：適用時是 P(隊上不到兩個紅)，否則 P(隊上沒有紅)。所有投票規則用同一個量（`GoodCleanVote`、
 * `BlueRound33`、`Round84`）。
 */
export function matchPointSafe(
  tuning: Readonly<AgentTuning>,
  obs: PlayerObservation,
  team: readonly string[],
  opts: Readonly<BayesOptions>,
): number | null {
  return safeChance(obs, team, r4MatchPointNow(tuning, obs, 2) ? 2 : 1, opts);
}

/**
 * 後面換隊的層（共識層 `consensusTeamRB`）不能把前面的決定換回去：
 * - 紅方兩勝的第 4 局（位元 1）：換的隊 P(隊上不到兩個紅) 不能比原本的隊低超過 `eps`（百科 wiki-207【經驗】「不讓兩個壞人同車」）。
 * - 紅藍紅（`wcRbrR4WC` 開、忠臣／派西）：原本的隊沒有整支第 2 局的隊，換的隊也不能有（wiki-207【經驗】紅藍紅不要直接沿用第 2 局開藍的隊）。
 * 不適用時回傳 null（不擋）。
 */
export function r4KeepGuard(
  tuning: Readonly<AgentTuning>,
  obs: PlayerObservation,
  team: readonly string[],
  opts: Readonly<BayesOptions>,
  eps: number,
): ((t: readonly string[]) => boolean) | null {
  if ((obs.currentRound ?? 1) !== 4 || obs.myTeam !== 'good' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.redLoyalView === true) return null;
  const mp = r4MatchPointNow(tuning, obs, 1);
  const q = obs.questResults ?? [];
  const r2 = obs.questHistory.find((h) => h.round === 2)?.team ?? [];
  const rbr = (tuning.wcRbrR4WC ?? 0) > 0 && (obs.myRole === 'loyal' || obs.myRole === 'percival')
    && q.length === 3 && q[0] === 'fail' && q[1] === 'success' && q[2] === 'fail' && r2.length > 0 && !r2.every((id) => team.includes(id));
  if (!mp && !rbr) return null;
  const p0 = mp ? safeChance(obs, team, 2, opts) : null;
  return (t) => (!rbr || !r2.every((id) => t.includes(id)))
    && (p0 === null || (safeChance(obs, t, 2, opts) ?? 0) >= p0 - eps);
}
