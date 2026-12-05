/**
 * 缺口 5：奧伯倫確認任務裡有相認紅方才藏（`wcOberonHideWC`）。
 *
 * 百科來源 W156-4〈奧伯倫〉、W32-3〈覆盤 - 第一局模擬題〉、W21〈角色玩法 - 奧伯倫〉任務為主：
 * > 【經驗】確認相認紅方在任務裡，才藏起來讓隊友出；只是不確定、擔心任務裡有相認紅方，怕兩張失敗而不出，是常見錯誤。
 * > 【經驗】奧伯倫確認帶進來的是相認紅方時，通常是奧伯倫藏，讓相認紅方出失敗。
 *
 * 奧伯倫在任務上、要出失敗、兩邊都還沒兩勝（聽牌照舊一定出失敗；A1 不動）→ 隊上「確定是紅」的其他人數 ≥ 這一局要的失敗張數時改出成功。
 * 奧伯倫以外的紅都是相認紅，所以確定是紅就是確定是相認紅。只讀自己的視野與公開紀錄（不看別人的牌）。
 * 位元：1 = 自己的確定性（`certaintyFor`，規則＋湖＋任務紀錄）；2 = 也算被湖宣告「壞」的人。0 = 關。
 */
import type { AgentTuning } from '../AgentTuning';
import { certaintyFor } from '../LogicGates';
import { failsRequired } from '../Round93';
import type { PlayerObservation } from '../types';

/** true = 這張任務牌改出成功。 */
export function oberonHideNowWC(tuning: Readonly<AgentTuning>, obs: PlayerObservation, fail: boolean): boolean {
  const bits = tuning.wcOberonHideWC ?? 0;
  if (!(bits & 3) || !fail || obs.myRole !== 'oberon' || obs.gamePhase !== 'quest_vote') return false;
  const team = obs.proposedTeam ?? [];
  const me = obs.myPlayerId;
  if (!team.includes(me)) return false;
  const res = obs.questResults ?? [];
  if (res.filter((r) => r === 'fail').length >= 2 || res.filter((r) => r === 'success').length >= 2) return false;
  const sure = new Set<string>();
  if (bits & 1) for (const id of certaintyFor(obs).certRed('L1*')) sure.add(id);
  if (bits & 2) for (const l of obs.lakeHistory ?? []) if (l.declaredClaim === 'evil') sure.add(l.targetId);
  sure.delete(me);
  const onTeam = team.filter((id) => sure.has(id)).length;
  return onTeam >= failsRequired(obs, obs.currentRound ?? 1);
}
