/**
 * 派西照資訊流挑隊（`AgentTuning.percivalFlowLead`，2026-12-10；Edward 派西校正 Spot 2、Spot 3，`docs/ai/PERCIVAL_CALIBRATION.md`）。
 *
 * 派西當隊長（10 人局、第 1 局第 2 次提議起或第 2 局；1-1 歸 `percivalR1Seats`），而且資訊流反推（`flowRead1210`）或梅林資訊
 * （`percivalMerlinInfo`）真的改到他的後驗時：列舉所有大小正確的隊，取新後驗下「紅人數少於這一局失敗張數」機率最高的隊。
 *   - 不同時帶兩根姆指（梅林必閃可見姆指；兩根同上一定有紅）。
 *   - 不帶確定紅（`provenRedBar`），不違反鐵邏輯（`ironTeamBreach`）。
 *   - 第 1 局照 10/14 裁定不帶姆指（`percivalNoThumbsR1`），只有姆指派姆指的例外（`percivalR1ThumbOnThumb`：被放進隊的那根可以帶）。
 *   - 某根姆指 P(梅林) ≥ `PERCIVAL_FLOW_KEEP_MERLIN` 時帶他（Spot 3「選 3」「兩根都不帶……都不如直接選 3／6」）。
 *   - 被別的、讀起來偏藍（P(紅) < 0.5）的隊長派過的人 ×`PERCIVAL_FLOW_VOUCH`（Spot 2「5、9 ＋ 7」：7 是 1 給的好人資訊，1 偏好）。
 *   - 持湖者在隊上 ×`PERCIVAL_FLOW_LAKE`（Spot 2「0 有湖中，可能還是放最後選擇」）。
 * 其他時候（沒觸發、不是派西當隊長……）回傳原本的動作。最後一步仍是 `enforceIronRules`。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesWorlds, flowReadFired } from './belief/BayesBelief';
import { provenRedBar } from './ProvenRed';
import { ironTeamBreach } from './IronGate';
import { ironViewNow } from './IronRead';
import { currentLakeHolder } from './BlueRound47';
import { percivalNoThumbsR1Active, percivalR1ThumbException } from './PercivalThumbs';

/** 某根姆指 P(梅林) 到這裡就帶他。 */
export const PERCIVAL_FLOW_KEEP_MERLIN = 0.6;
/** 被別的偏藍隊長派過的人（每人）。 */
export const PERCIVAL_FLOW_VOUCH = 1.05;
/** 持湖者在隊上。 */
export const PERCIVAL_FLOW_LAKE = 0.98;

/** 診斷計數（不影響決策）。 */
export const percivalFlowLeadStats = { decisions: 0, replaced: 0 };

/** 這一個決定要不要走（不含「後驗有沒有被改到」）。 */
export function percivalFlowLeadApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (!((tuning.percivalFlowLead ?? 0) > 0)) return false;
  if (obs.myRole !== 'percival' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return false;
  if (obs.gamePhase !== 'team_select' || obs.currentLeader !== obs.myPlayerId || obs.playerCount !== 10 || obs.allPlayerIds.length !== 10) return false;
  const thumbs = obs.knownWizards ?? [];
  if (thumbs.length !== 2 || thumbs[0] === thumbs[1]) return false;
  const round = obs.currentRound ?? 1;
  if (round === 1) return (obs.voteHistory ?? []).some((v) => v.round === 1);
  return round === 2;
}

export interface PercivalFlowPick {
  team: string[];
  score: number;
  /** P(thumbs[0] 是梅林)。 */
  pFirstMerlin: number;
}

/** 新後驗下的最好的隊（不檢查閘門以外的條件）；沒有候選人時 null。 */
export function percivalFlowPick(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): PercivalFlowPick | null {
  const post = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0) return null;
  const ids = obs.allPlayerIds;
  const me = obs.myPlayerId;
  const round = obs.currentRound ?? 1;
  const size = AVALON_CONFIG[obs.playerCount]?.questTeams[round - 1] ?? 0;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  if (size <= 0) return null;
  const thumbs = obs.knownWizards as [string, string];
  const pRed = new Map(ids.map((id) => { const b = post.bitOf(id); return [id, post.worlds.reduce((a, w, i) => a + ((w & b) !== 0 ? post.wts[i] : 0), 0)] as const; }));
  const ba = post.bitOf(thumbs[0]);
  const bb = post.bitOf(thumbs[1]);
  let pa = 0;
  let tot = 0;
  post.worlds.forEach((w, i) => {
    const ar = (w & ba) !== 0;
    const br = (w & bb) !== 0;
    if (ar !== br) { tot += post.wts[i]; if (br) pa += post.wts[i]; }
  });
  const pFirst = tot > 0 ? pa / tot : 0.5;
  // 第 1 局不帶姆指的裁定（例外：另一根姆指當隊長時放進隊的那一根）。
  const r1NoThumbs = percivalNoThumbsR1Active(tuning as AgentTuning, obs);
  const r1Allowed = r1NoThumbs ? percivalR1ThumbException(tuning as AgentTuning, obs) : null;
  const thumbOk = (t: string): boolean => !r1NoThumbs || t === r1Allowed;
  const keep0 = pFirst >= PERCIVAL_FLOW_KEEP_MERLIN ? thumbs[0] : 1 - pFirst >= PERCIVAL_FLOW_KEEP_MERLIN ? thumbs[1] : null;
  const keep = keep0 && thumbOk(keep0) ? keep0 : null;
  const barred = new Set(provenRedBar(tuning, obs));
  const lake = currentLakeHolder(obs);
  const vouched = new Set<string>();
  for (const v of obs.voteHistory ?? []) {
    if (v.attempt >= 5 || v.leader === me || (pRed.get(v.leader) ?? 1) >= 0.5) continue;
    for (const id of v.team) if (id !== v.leader && id !== me) vouched.add(id);
  }
  const view = ironViewNow(obs);
  let best: { team: string[]; score: number }[] = [];
  const pick = (start: number, cur: string[]): void => {
    if (cur.length === size) {
      if (cur.includes(thumbs[0]) && cur.includes(thumbs[1])) return;
      if (thumbs.some((t) => cur.includes(t) && !thumbOk(t))) return;
      if (keep && !cur.includes(keep)) return;
      if (cur.some((id) => barred.has(id))) return;
      let mask = 0;
      for (const id of cur) mask |= post.bitOf(id);
      let clean = 0;
      post.worlds.forEach((w, i) => {
        let x = w & mask;
        let c = 0;
        while (x) { x &= x - 1; c++; }
        if (c < need) clean += post.wts[i];
      });
      for (const id of cur) if (vouched.has(id)) clean *= PERCIVAL_FLOW_VOUCH;
      if (lake && cur.includes(lake)) clean *= PERCIVAL_FLOW_LAKE;
      const top = best.length > 0 ? best[0].score : -1;
      if (clean < top - 1e-12) return;
      if (ironTeamBreach(obs, cur, view).length > 0) return;
      if (clean > top + 1e-12) best = [{ team: [...cur], score: clean }];
      else best.push({ team: [...cur], score: clean });
      return;
    }
    for (let k = start; k <= ids.length - (size - cur.length); k++) pick(k + 1, [...cur, ids[k]]);
  };
  pick(0, []);
  if (best.length === 0) return null;
  // 同分不照座位序（11/10 裁定）：決策亂數抽一個。
  const chosen = best.length === 1 ? best[0] : best[Math.min(best.length - 1, Math.floor(Math.random() * best.length))];
  return { team: chosen.team, score: chosen.score, pFirstMerlin: pFirst };
}

/** `HeuristicAgent.act0` 的掛點：適用而且後驗被改到時換成 `percivalFlowPick` 的隊，其他時候原樣回傳。 */
export function percivalFlowLeadTeam(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  if (action.type !== 'team_select' || !percivalFlowLeadApplies(tuning, obs)) return action;
  if (!flowReadFired(obs, bayesOptionsOf(tuning))) return action;
  percivalFlowLeadStats.decisions += 1;
  const p = percivalFlowPick(tuning, obs);
  if (!p) return action;
  const same = p.team.length === action.teamIds.length && p.team.every((id) => action.teamIds.includes(id));
  if (same) return action;
  percivalFlowLeadStats.replaced += 1;
  return { ...action, teamIds: p.team };
}
