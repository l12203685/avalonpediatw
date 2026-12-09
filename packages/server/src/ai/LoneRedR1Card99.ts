/**
 * `loneRedR1Card99`：第 1 局落單的紅（隊上沒有自己認得的紅，含奧伯倫）的任務牌，AI騎士 殘差層不再「取機率大的那一邊」。
 *
 * 根因（2026-12-08 量的，練習房設定 1,000 局逐張追蹤，`scripts/r1LoneHideTrace.ts`）：引擎那一步照強者真人的比例藏
 * （`redHideHuman`：刺客 33%、莫甘娜 28%、莫德雷德 11%、奧伯倫 45%），但殘差層（`arena/residual.ts`／`arena/imitation.ts` 的
 * `questCard`）算出「出失敗的機率 p」之後取 `p ≥ 0.5 → 失敗`。這一格真人出失敗的比例約七成，模型的 p 幾乎都 > 0.5，
 * 取最大值之後少數的「藏」整個消失——引擎藏的牌大多被改回失敗。
 *
 * 模式（預設 0＝關；關著時呼叫端照原本取最大值，行為不變）：
 *   1 = 照殘差層的 p 抽（每個座位自己的固定雜湊：自己的座位、角色、這一局的隊、到目前的公開紀錄；不和別人共用亂數，
 *       同一個局面每次一樣）。保留每位騎士學到的個人比例。
 *   2 = 照引擎那一張（引擎已經照強者真人的比例、用自己座位的雜湊決定藏或出）。
 *
 * 適用：紅方、第 1 局、在隊上、隊上沒有自己認得的紅（殘差層原本的硬規則已經把「隊上有認得的紅」「任一方聽牌」交回引擎）。
 * 落單的紅不適用「出者恆出、藏者恆藏」（站長 12/08 說明的範圍只有兩個相認紅同隊），第 1 局也沒有「上一張牌」。
 * 第 1 局一張失敗就夠、沒有人聽牌，第 3 局起的硬規則碰不到；之後照舊過表壞認定規則與鐵邏輯閘門。
 * 每個人只用自己看得到的東西，不看座位順序、不假設隊友怎麼出。
 */
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { cardDraw98 } from './Round98';

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const loneRedR1Stats = { seen: 0, flip: 0 };

/** 殘差層的任務牌：適用時回傳這一張，不適用或關著 → null（呼叫端照原本的規則）。`p` = 殘差層算的出失敗機率。 */
export function loneRedR1Card99(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, p: number, engineCard: 'success' | 'fail'): 'success' | 'fail' | null {
  const mode = tuning.loneRedR1Card99 ?? 0;
  if (!(mode > 0) || obs.myTeam !== 'evil' || obs.gamePhase !== 'quest_vote') return null;
  if ((obs.currentRound ?? 1) !== 1) return null;
  const me = obs.myPlayerId;
  const team = obs.proposedTeam ?? [];
  if (!team.includes(me) || team.some((id) => id !== me && obs.knownEvils.includes(id))) return null;
  const card = mode === 2 ? engineCard : cardDraw98(obs, 'lr99') < p ? 'fail' : 'success';
  loneRedR1Stats.seen++;
  if ((card === 'fail') !== (p >= 0.5)) loneRedR1Stats.flip++;
  return card;
}
