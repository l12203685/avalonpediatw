/**
 * 「真人嚴重失誤局」（站長 2026-11-30）：一局真人牌譜裡有沒有「紅方已兩敗、非強制、公開必敗的隊、隊長還沒被公開證明是紅」的提議
 * （`ObserverRules.seriousHumanError`）。給分析腳本挑出／排除這種局用（兩邊都強的參考、AI騎士 學習標籤）。
 * 量測（`scripts/observerRulesStudy.ts`，2026-11-30）：全部真人 86／2,250 局有這種提議、其中 21 次真的出任務；兩邊都強 8／191 局、1 次出任務——
 * 很少，現有的參考與標籤**沒有排除**；需要時用 `passedOnly` 只挑真的出任務的局。
 */
import { buildPublicCertainty } from '../belief/Certainty';
import { seriousHumanError } from '../ObserverRules';
import { buildReplayObservation, seatId } from './replayObservation';
import type { ReplayGame } from './sheetsReplay';

/** 這一局有沒有真人嚴重失誤的提議（`passedOnly`：只算真的出任務的）。 */
export function hasSeriousHumanError(game: ReplayGame, passedOnly = false): boolean {
  return game.proposals.some((p, i) => {
    if (p.forced || (passedOnly && !p.wentOnMission)) return false;
    if (game.quests.filter((q) => q.round < p.round && q.failed).length < 2) return false;
    const obs = buildReplayObservation(game, p.leaderSeat, { kind: 'team_select', proposal: i });
    return seriousHumanError(obs, p.teamSeats.map(seatId), seatId(p.leaderSeat), buildPublicCertainty(obs));
  });
}
