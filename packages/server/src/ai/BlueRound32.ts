/**
 * 優化迴圈第 32 回合・藍方（2026-11-05）。Edward 11/05 的新方向（本回合起綁定）：
 *   1.「全面換成強者真人表 判斷更準比較重要 勝率應該從其他玩法或策略上調整」——讀人模型全面換成強者表（`beliefStrongTables`，投票也換），
 *      勝率從玩法與策略拿回來，不從讀人模型拿。
 *   2.「不是只看當下共同資訊增加最多 也要看未來可能延續的共同資訊 所以藍方好人湖中鏈很重要」——12/23 起在 `lakeValue`（LakeValue.ts：下一湖在好人手上）。
 *   3. 先把藍方拉到約 35%（忠臣 → 梅林 → 派西）；紅方凍結在現行預設。
 *
 * 本檔的開關（預設關，走勝率協定；每個候選都報強者同一個 INFL 點的逐點一致）：
 *   - `goodOnTeamSuspect`（忠臣／派西在隊上的票）：見 `onTeamSuspectKeeps`。
 *
 * 第 32 回合結果（`docs/ai/optimization_loop.md` 第 32 回合）：都**沒有採用**（預設關）。`goodOnTeamSuspect=0.8` 讓強者點逐點一致大幅上升
 * （在隊上非關鍵 53 → 85%），但自我對打 −0.70（只非關鍵）／−3.15（連關鍵局）——逐點一致和自我對打方向相反，交給 Edward；
 * 持湖的 `goodLakeChain` 三個版本都中性，12/23 併進 `lakeValue`，程式拿掉。本回合採用的是 `beliefStrongTables`（Edward 11/05 決定）。
 */
import type { PlayerObservation } from './types';
import type { AgentTuning } from './AgentTuning';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';

// ── 忠臣／派西在隊上的內黑要指得出是誰（`goodOnTeamSuspect`）──────────────

/**
 * 強者差距第 1 名（`strong_metrics.md` 第 3、5 節）：第 3 局起藍方在隊上的內黑率 機器人 53%（強者表）、強者 25%。真人局強者藍方座位（`_r32_votes`，強者表後驗）：
 * 在隊上、這隊乾淨的機率 0.1–0.2 時強者仍然贊成 70%（隊上真的有紅 76%）；強者在隊上反對的時候，隊上多半有一個很可疑的人——
 * 隊上（自己以外）最可疑的人紅的機率 ≥ 0.95 時強者贊成 33–34%，< 0.3 時 87%。用門檻比「這隊乾淨的機率」逐點一致最多約 73%（一律贊成 71.8%）；
 * 現行 0.3 的門檻 52.7%。
 *
 * 邏輯：這隊乾淨的機率低，如果只是因為隊上每個人都還不確定（這個階段任何一隊的基準），否決只是把隊長交給下一個人，換來的隊有同樣的基準，
 * 還少了一次提議；指得出一個很可能是紅的人，否決才換得到東西（下一個隊長可以拿掉他）。
 * 規則：自己在隊上、第 3 局起、非強制、忠臣／派西（梅林照忠臣投票時也走這裡），`goodCleanVote`／`goodKeyVote` 要投黑，但隊上（自己以外）
 * 每個人紅的機率都 < t → 不投黑（回傳 true = 保留白）。
 */
export function onTeamSuspectKeeps(tuning: Readonly<AgentTuning>, obs: PlayerObservation, key = false): boolean {
  // 關鍵局（`goodKeyVote`）用自己的門檻 `goodOnTeamSuspectKey`（0 = 關鍵局照舊）。
  const t = key ? tuning.goodOnTeamSuspectKey ?? 0 : tuning.goodOnTeamSuspect ?? 0;
  if (!(t > 0) || obs.myTeam !== 'good') return false;
  if ((obs.currentRound ?? 1) < 3 || (obs.failCount ?? 0) >= 4) return false;
  const team = obs.proposedTeam ?? [];
  const me = obs.myPlayerId;
  if (!team.includes(me)) return false;
  const share = bayesRedShare(obs, bayesOptionsOf(tuning));
  const top = Math.max(0, ...team.filter((id) => id !== me).map((id) => share.get(id) ?? 0));
  return top < t;
}
