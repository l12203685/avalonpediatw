/**
 * 不吃個別 AI 調參的「這個座位怎麼看」：正式預設的後驗設定，拿掉每一家自己抽的隨機看法（`ownView`，會用到亂數）。
 * 給不能讀開關的鐵邏輯閘門（`IronGate.ironFixTeam`）在幾支都不違反的隊裡挑用；不決定能不能派。
 */
import { DEFAULT_AGENT_TUNING } from '../AgentTuning';
import type { PlayerObservation } from '../types';
import { loyalViewOf } from '../RedR1Teammate';
import { bayesOptionsOf, bayesTeamRedsBelow, type BayesOptions } from './BayesBelief';

let options: Readonly<BayesOptions> | null = null;

/**
 * 藍方座位看 `team` 的紅少於 `fails` 個（任務會成功）的機率。梅林用忠臣視角：看得到的紅不能從他換出來的隊讀出來。
 * 算不出來 → null。
 */
export function seatTeamSafe(obs: PlayerObservation, team: readonly string[], fails: number): number | null {
  options ??= bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ownView: 0, ownViewKeep: 0 });
  return bayesTeamRedsBelow(obs.myRole === 'merlin' ? loyalViewOf(obs) : obs, team, fails, options);
}
