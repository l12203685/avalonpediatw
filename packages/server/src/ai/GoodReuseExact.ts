/**
 * 忠臣／派西照派成功的隊（優化迴圈第 24 回合・藍方；Edward 2026-11-03 練習台標記，`AgentTuning.goodReuseExact`）。
 *
 * > 為什麼沒有照派 2890？這不是第二局已經過的組合嗎？（第 2 局 2、8、9、0 成功，第 3 局同樣 4 人，隊長 1 號忠臣派 1、2、8、9——把自己換進去，被否決）
 * > 2890 已經成功過，應該要優先認為 0 是梅林才合理吧（同一局派西 2 號看到 7、0，0 在成功的隊上，機器人卻派 2、7、8、9）。
 *
 * 正式流程（`ForwardAgent`）的隊長一定在自己的隊上，忠臣的「最乾淨的隊」（`goodCleanLead`）也一定放自己（自己對自己是確定的藍），
 * 所以「照派上一局成功、自己不在上面的隊」做不出來；真人牌譜裡成功之後的第一個提議 73.8% 整隊保留（`TeamReuse.ts`），隊長不在那一隊的多半照原樣派、不把自己放進去。
 *
 * 規則（忠臣、派西當隊長；上一局任務成功而且沒有失敗牌；這一局還沒有人派過、被否決過那一隊）：
 *   1 = 隊長不在那一隊：人數相同 → 照原樣派；多一人 → 那一隊＋自己；
 *   2 = 1 ＋ 隊長在那一隊上、人數相同 → 照原樣派（派西不再拿另一根拇指換掉成功隊上的那一根）。
 * 照派的隊仍然要過好人的邏輯閘門（必定失敗／被支配的隊，`allowed`）、照派的守門（`TeamReuse.teamReuseGuard`：湖的硬1／硬2、隊長當成紅的人），
 * 也要守住隊長自己湖的宣告（`goodVouchFollowUp`：自己宣藍的人要在隊上、宣紅的人不能在）。不適用時回傳原本的動作。
 */
import type { AgentAction, PlayerObservation } from './types';
import type { AgentTuning } from './AgentTuning';
import { teamReuseGuard } from './TeamReuse';
import { goodVouchTeamConstraint } from './GoodLakeFollowUp';
import { provenRedBar, provenRedStats, refillWithoutProven } from './ProvenRed';
import { hidesRed1129, reuseHidesRed1129 } from './PracticeFix1129';
import { loyalReuseSkip91 } from './Realism91';

const keyOf = (team: readonly string[]): string => [...team].sort().join(',');

/**
 * 規則在這個座位、這一次提議說要照派的那一隊（`size` 人；還沒換掉被證明的紅、還沒過守門）；規則不管這一次 = null。
 */
function reuseTarget(tuning: Readonly<AgentTuning>, obs: PlayerObservation, size: number): string[] | null {
  const mode = tuning.goodReuseExact ?? 0;
  if (mode <= 0 || obs.myTeam !== 'good') return null;
  // Round 26 `merlinReuseExact`: Merlin re-proposes the successful team the same way when it holds no red he sees — what a loyal with
  // the same public record does (assassinReuseRead=11 reads "Merlin skipped a clean successful team" as Merlin-like: ×1.38).
  const merlin = obs.myRole === 'merlin' && tuning.merlinReuseExact === true;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival' && !merlin) return null;
  const round = obs.currentRound ?? 1;
  if (round < 2) return null;
  const last = obs.questHistory.find((q) => q.round === round - 1);
  if (!last || obs.questResults[round - 2] !== 'success' || (last.failCount ?? 0) > 0) return null;
  // Round 30 `goodReuseNoMatchPoint` (BlueRound30.ts): red has two fails (R5, or R4 after an R3 success) — the next fail loses, Merlin's
  // norm and the assassin's re-proposal read stop there, and the exact re-proposal is less clean than the leader's own cleanest team
  // (self-play R5: 79.7% vs 93.5%; human games 40.9% vs 63.1%) → keep the pipeline's team.
  if (tuning.goodReuseNoMatchPoint === true && obs.questResults.filter((r) => r === 'fail').length >= 2) return null;
  const me = obs.myPlayerId;
  const on = last.team.includes(me);
  let team: string[] | null = null;
  if (!on && last.team.length === size) team = [...last.team];
  else if (!on && last.team.length + 1 === size) team = [me, ...last.team];
  else if (on && mode >= 2 && last.team.length === size) team = [...last.team];
  if (team && merlin && team.some((id) => obs.knownEvils.includes(id))) return null;
  return team;
}

/** 這一隊這一局已經有人派過（被否決了）。 */
function proposedThisRound(obs: PlayerObservation, team: readonly string[]): boolean {
  const key = keyOf(team);
  return obs.voteHistory.some((v) => v.round === (obs.currentRound ?? 1) && keyOf(v.team) === key);
}

/** 照派的隊也要守住隊長自己湖過宣告的人（宣藍的在、宣紅的不在），和照派的守門（湖的硬規則、隊長當成紅的人）。 */
function reuseAccepts(tuning: Readonly<AgentTuning>, obs: PlayerObservation, team: readonly string[]): boolean {
  if (tuning.goodVouchFollowUp) {
    const c = goodVouchTeamConstraint(obs);
    if (c && (c.banned.some((id) => team.includes(id)) || c.required.some((id) => !team.includes(id)))) return false;
  }
  return teamReuseGuard(obs)(team);
}

/**
 * `team` 是不是這條規則會照派的那一隊（被證明的紅換掉時，其他人都留著也算；規則自己不肯照派的——確定藏了紅、違反自己湖的宣告、過不了照派的
 * 守門——不算）。後面換隊的步驟用它認出照派的隊、照原樣留著（`Round53.ts` 的精確挑隊）。不抽亂數、不動計數；真人桌照比例跳過照派
 * （`loyalReuse91`）不在這裡管：隊本來就是那一隊時照樣留著。
 */
export function isGoodReuseExact(tuning: Readonly<AgentTuning>, obs: PlayerObservation, team: readonly string[]): boolean {
  const target = reuseTarget(tuning, obs, team.length);
  if (!target || new Set(team).size !== team.length || !team.every((id) => obs.allPlayerIds.includes(id)) || proposedThisRound(obs, team)) return false;
  const proven = provenRedBar(tuning, obs);
  if (team.some((id) => proven.includes(id)) || !target.every((id) => proven.includes(id) || team.includes(id))) return false;
  return !hidesRed1129(tuning, obs, team) && reuseAccepts(tuning, obs, team);
}

export function goodReuseExactTeam(
  tuning: Readonly<AgentTuning>,
  obs: PlayerObservation,
  action: AgentAction,
  allowed: (team: readonly string[]) => boolean = () => true,
): AgentAction {
  if (action.type !== 'team_select') return action;
  let team = reuseTarget(tuning, obs, action.teamIds.length);
  if (!team) return action;
  // `goodProvenRedBar` (owner ruling 2026-11-16): a successful team that held a now-proven red is not re-proposed whole — the rest stays,
  // the open seats take the cleanest seats of the leader's own posterior.
  const proven = provenRedBar(tuning, obs);
  if (team.some((id) => proven.includes(id))) {
    provenRedStats.reuseRefill++;
    team = refillWithoutProven(tuning, obs, team, proven, allowed);
    if (!team) return action;
  }
  // `practiceFix1129` bit 1 (PracticeFix1129.ts; practice game 2026-11-29): the leader's own certainty still proves a red on the re-proposal
  // (Percival: both thumbs on the successful team) — a hidden success, not a clean team → keep the pipeline's team. Checked after the
  // proven-red refill, so a re-proposal without the proven red stays.
  if (reuseHidesRed1129(tuning, obs, team)) return action;
  if (proposedThisRound(obs, team)) return action;
  if (keyOf(action.teamIds) === keyOf(team) || !allowed(team)) return action;
  // The leader keeps its own lake word, and the reuse guard (lake hard rules, seats it treats as red) binds as on any reuse.
  if (!reuseAccepts(tuning, obs, team)) return action;
  // Round 91 `loyalReuse91` (Realism91.ts; human tables only): a loyal leader skips the exact re-proposal a share ρ of the time (fixed hash).
  if (loyalReuseSkip91(tuning, obs)) return action;
  return { type: 'team_select', teamIds: team };
}
