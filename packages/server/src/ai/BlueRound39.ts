/**
 * 優化迴圈第 39、40 回合・藍方（2026-11-11）：上一湖宣告之後，隊上帶不帶被宣告紅的人、宣告的人（`loyalLakePair`）。
 * 同一回合的藍方持湖規則（`goodLake39`）12/23 併進 `lakeValue`（LakeValue.ts），程式拿掉。
 */
import type { PlayerObservation } from './types';
import type { AgentTuning } from './AgentTuning';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { missionFailed } from './missionFacts';

// ── 被別人宣告紅的人不上隊（`loyalLakePair`，檢查表 LP-12／LK-09 第 1 部分＋ML-05 第 3 部分）────────────────
/**
 * 最近一次湖（上一局結束時）持湖者 H 宣告 X 是紅、我不是 H 也不是 X：這一局非強制的提議不帶 X（整隊照派成功的隊也一樣），
 * 除非我自己估 H 是紅的機率 ≥ 0.5（和投票規則用同一個測試，派的隊和投的票一致）。真人強者在這個點帶 X 11%、全部 17%，機器人 21%；
 * 第 1 局失敗、第 2 局成功之後（SF）機器人帶 X 48%（真人 21%），那時 X 是紅 62%。
 * 忠臣當隊長適用；梅林照派成功的隊（`merlinReuseNorm`／`merlinReuseExact`）也用同一條公開的限制（用公開視角估 H），
 * 免得只有梅林會整隊重派有被宣告紅的人的隊。持湖者自己的宣告照原本的規則（`goodVouchTeamConstraint`）。座位只當持湖者／被湖的人，沒有鄰座。
 * 位元 4（只量）：不看持湖者的後驗，一律不帶 X。回傳要擋掉的 X，不適用時回傳 null。
 */
export function lakePairBarred(tuning: Readonly<AgentTuning>, obs: PlayerObservation): string | null {
  if (!((tuning.loyalLakePair ?? 0) & 1) || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.gamePhase !== 'team_select') return null;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'merlin') return null;
  if ((obs.failCount ?? 0) >= 4) return null;
  const lakes = obs.lakeHistory ?? [];
  const last = lakes[lakes.length - 1];
  if (!last || last.declaredClaim !== 'evil' || last.round !== (obs.currentRound ?? 1) - 1) return null;
  const me = obs.myPlayerId;
  if (last.holderId === me || last.targetId === me) return null;
  const view: PlayerObservation = obs.myRole === 'merlin'
    ? { ...obs, myRole: 'loyal', knownEvils: [], knownWizards: undefined, allEvilIds: undefined, myLakeResults: [], publicLoyalView: true }
    : obs;
  if ((tuning.loyalLakePair ?? 0) & 4) return last.targetId;
  const pH = bayesRedShare(view, bayesOptionsOf(tuning)).get(last.holderId) ?? 0.5;
  return pH >= 0.5 ? null : last.targetId;
}

/**
 * 第 40 回合 `loyalLakePair` 位元 2／8（檢查表 LP-12 第 2 部分）：最近一次湖（上一局結束時）持湖者 H 宣告別人是紅、我是忠臣隊長而且不是 H 也不是被湖的人，
 * 第 3 局（第 1 湖之後）第 1–3 次提議不帶 H。真人第 3 局只帶持湖者（不帶被湖的人）21%，機器人 55–56%；強者帶持湖者比其他人多（44% 對 34%）。
 * 位元 2＝照檢查表：H 上過失敗的任務才不帶；位元 8＝我自己的讀法不同意這個宣告（我估被湖的人是紅的機率 < 0.5）才不帶。
 * 座位只當持湖者／被湖的人，沒有鄰座。回傳要擋掉的 H，不適用時 null。
 */
export function lakeHolderBarred40(tuning: Readonly<AgentTuning>, obs: PlayerObservation): string | null {
  const bits = tuning.loyalLakePair ?? 0;
  if ((bits & 10) === 0 || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.gamePhase !== 'team_select' || obs.myRole !== 'loyal') return null;
  // 只在第 3 局（第 1 湖之後）：第 4、5 局真人帶持湖者 63–68%，第 1 關在那裡明顯變差（第 4 局類別一致 70 → 42%）。
  if ((obs.failCount ?? 0) >= 3 || (obs.currentRound ?? 1) !== 3) return null;
  const lakes = obs.lakeHistory ?? [];
  const last = lakes[lakes.length - 1];
  if (!last || last.declaredClaim !== 'evil' || last.round !== (obs.currentRound ?? 1) - 1) return null;
  const me = obs.myPlayerId;
  if (last.holderId === me || last.targetId === me) return null;
  if ((bits & 2) !== 0 && (obs.questHistory ?? []).some((q) => missionFailed(q) && q.team.includes(last.holderId))) {
    // 第 42 回合 `loyalLakeHolderP42`：較鬆的版本，只在自己估這個持湖者是紅的機率夠高時才不帶（位元 2 一律不帶會比真人少帶很多）。
    const tau = tuning.loyalLakeHolderP42 ?? 0;
    if (tau <= 0) return last.holderId;
    const pH = bayesRedShare(obs, bayesOptionsOf(tuning)).get(last.holderId) ?? 0.5;
    if (pH >= tau) return last.holderId;
  }
  if ((bits & 8) !== 0 && (bayesRedShare(obs, bayesOptionsOf(tuning)).get(last.targetId) ?? 0.5) < 0.5) return last.holderId;
  return null;
}
