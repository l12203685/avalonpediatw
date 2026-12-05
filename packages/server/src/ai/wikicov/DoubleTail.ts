/**
 * 缺口 6：洗尾前先算洗掉之後下一局的尾家是誰（雙尾派，`wcDoubleTailWC`）。
 *
 * 百科來源 W206-22〈尾家〉決策順序第 3 步：
 * > 洗掉之後，新的尾家是誰？洗掉當局尾家 = 下一局的尾家跟著換（看雙尾派）。
 * > 速算：一局在第 k 次提議就通過 => 下一局的尾家往前 (5 − k) 家。
 *
 * 忠臣、派西不在隊上、要對非強制的提議開外白（洗尾）時：這隊過了，下一局的尾家是這一任往後數 5 家；
 * 不洗、走到強制局的話，下一局的尾家是當局尾家往後數 5 家。前者在自己的後驗裡是紅的比例比後者高出 ≥ δ → 不開外白（照正常票投黑）。
 * 第 5 局沒有下一局，不做；這隊確定乾淨（後驗 ≥ 0.99）時不改。δ = 開關的值；0 = 關。
 */
import type { AgentTuning } from '../AgentTuning';
import { bayesOptionsOf, bayesRedShare, bayesTeamClean } from '../belief/BayesBelief';
import type { PlayerObservation } from '../types';

/** true = 這顆外白改投黑。 */
export function doubleTailBlackWC(tuning: Readonly<AgentTuning>, obs: PlayerObservation, vote: boolean): boolean {
  const delta = tuning.wcDoubleTailWC ?? 0;
  if (!(delta > 0) || !vote || obs.gamePhase !== 'team_vote' || (obs.seatTeam ?? obs.myTeam) !== 'good') return false;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return false;
  const fc = obs.failCount ?? 0;
  if (fc >= 4 || (obs.currentRound ?? 1) >= 5) return false;
  const team = obs.proposedTeam ?? [];
  if (team.includes(obs.myPlayerId)) return false;
  const ids = obs.allPlayerIds;
  const lead = ids.indexOf(obs.currentLeader ?? '');
  if (lead < 0 || ids.length < 6) return false;
  const opts = bayesOptionsOf(tuning);
  if ((bayesTeamClean(obs, team, opts) ?? 0) >= 0.99) return false;
  const washed = ids[(lead + 5) % ids.length];
  const kept = ids[(lead + (4 - fc) + 5) % ids.length];
  if (washed === kept) return false;
  const share = bayesRedShare(obs, opts);
  const red = (id: string): number => (id === obs.myPlayerId ? 0 : share.get(id) ?? 0.5);
  return red(washed) - red(kept) >= delta;
}
