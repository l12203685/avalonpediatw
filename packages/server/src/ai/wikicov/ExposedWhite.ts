/**
 * 缺口 3：已經曝光的紅方無限開白（`wcExposedWhiteWC`）。
 *
 * 百科來源（`docs/ai/wiki_coverage/rules.tsv`）：
 * - W106-12〈入門行動方針〉：紅方已被驗證是鐵壞 ⇒ 無限開白。
 * - W177-8／W177-13〈紅方基礎原則〉：出了兩張失敗而登出的紅方無限開白，讓隊友打速攻；鐵壞的壞人沒必要做好事。
 * - W38-4〈外白〉「例外：無限白球」：被湖成壞人的奧伯倫索性表壞、無限開白；外置位的壞人只要再開一顆白就能讓隊友的隊出去，
 *   好人也分不出他的隊友是誰。
 * - W72-3〈心法語錄〉：被發現是鐵壞時拿出最後的價值，那顆白球。
 * - 站長 2026-11-05：「表壞就一直表壞」。
 *
 * 只讀公開紀錄（任務結果、湖中宣告）和自己的視野；不碰任務牌（A1 照舊）。
 */
import type { AgentTuning } from '../AgentTuning';
import { buildPublicCertainty } from '../belief/Certainty';
import type { PlayerObservation } from '../types';

/** 這個紅方座位在公開紀錄裡算不算已經曝光（位元 1：公開確定是紅；位元 2：被湖宣告壞）。 */
export function exposedRedWC(bits: number, obs: PlayerObservation): boolean {
  const me = obs.myPlayerId;
  if ((bits & 2) && (obs.lakeHistory ?? []).some((l) => l.targetId === me && l.declaredClaim === 'evil')) return true;
  if (bits & 1) return buildPublicCertainty(obs).certRed('L1*').includes(me);
  return false;
}

/** true = 這一票照「無限開白」贊成；false = 照原本的流程。 */
export function exposedWhiteNowWC(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  const bits = tuning.wcExposedWhiteWC ?? 0;
  if (!(bits & 3) || obs.gamePhase !== 'team_vote' || (obs.seatTeam ?? obs.myTeam) !== 'evil') return false;
  if ((obs.failCount ?? 0) >= 4) return false; // 強制局不投票
  if (!exposedRedWC(bits, obs)) return false;
  const team = obs.proposedTeam ?? [];
  const wins = obs.questResults.filter((r) => r === 'success').length;
  if (wins >= 2 && !(bits & 4)) {
    const mates = new Set(obs.knownEvils);
    if (!team.some((id) => id === obs.myPlayerId || mates.has(id))) return false;
  }
  return true;
}
