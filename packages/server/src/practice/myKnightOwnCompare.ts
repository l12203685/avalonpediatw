/**
 * 本人練習局對照（站長 2026-12-09）：逐一走過玩家自己打完的一局練習局，在玩家座位的每個決策點，
 * 問玩家自己的 AI騎士 同一個局面會怎麼做，跟玩家實際的動作比「同動作／不同動作」，不同的附上 AI 的理由。
 *
 * 決策點與觀察跟「用我的練習局更新」的擬合同一套（`arena/styleReplay.ts` `seatSpots`）：派隊、投票（票可靠的那幾次）、
 * 確定得出來的紅方任務牌、刺殺；每個決策點只給那個座位當時知道的東西，之後照真人牌譜走。湖中不在裡面（真人局的牌譜沒有看到的真相）。
 * 擲骰照種子（局號｜座位｜決策點），同一局、同樣的騎士開關結果一樣。
 * 只當驗證：結果存在那一局的 `ownCompare`，不進訓練（訓練只讀牌譜）。
 */
import type { Role } from '@avalon/shared';
import { buildReplayObservation, seatId, seatOfId } from '../ai/benchmark/replayObservation';
import { replayGameFromPracticeRecord } from '../arena/practiceFit';
import { createKnightAgent } from '../arena/knights';
import { seatSpots, withSeed } from '../arena/styleReplay';
import type { OwnCompareItem, PracticeGameRecord } from './PracticeHistoryStore';
import { describeDecision } from './myKnightSelfPlay';
import { seatLabelZh, type PracticeDecisionKind } from './types';

const teamZh = (seats: readonly number[]): string => `派隊 ${[...seats].sort((a, b) => a - b).map((n) => (n === 10 ? '0' : String(n))).join('、')}家`;

/** 這一局能不能對照（打完、角色齊、玩家座位是真人）。 */
export function canCompareOwnPractice(rec: PracticeGameRecord): boolean {
  return replayGameFromPracticeRecord(rec) !== null;
}

/**
 * 對照一局：回傳每個決策點（照時間順序）。不能重播 → null。`pause` 在每個決策點之前呼叫一次（伺服器上讓出事件迴圈）。
 */
export async function compareOwnPractice(
  rec: PracticeGameRecord,
  knightId: string,
  pause: () => Promise<void> = async () => undefined,
): Promise<OwnCompareItem[] | null> {
  const game = replayGameFromPracticeRecord(rec);
  if (!game) return null;
  const seat = rec.humanSeat;
  const me = rec.seats.find((s) => s.seat === seat);
  const role = (me?.role ?? null) as Role | null;
  const team: 'good' | 'evil' = me?.team === 'evil' ? 'evil' : 'good';
  if (!role) return null;
  const spots = seatSpots(game, seat);
  const agent = createKnightAgent(seatId(seat), knightId, role, team);
  agent.onGameStart(buildReplayObservation(game, seat, { kind: 'team_select', proposal: 0 }));
  const items: OwnCompareItem[] = [];
  for (const sp of spots) {
    await pause();
    const obs = sp.obs();
    const action = withSeed(`${game.id}|${seat}|${sp.seedKey}`, () => agent.act(obs));
    let kind: PracticeDecisionKind;
    let human: string;
    let ai: string;
    let same: boolean;
    let entry: ReturnType<typeof describeDecision> | null = null;
    switch (sp.lite.type) {
      case 'team': {
        kind = 'team_propose';
        const humanSeats = sp.human.split(',').map(Number);
        const aiIds = action.type === 'team_select' ? action.teamIds : [];
        human = teamZh(humanSeats);
        ai = aiIds.length > 0 ? teamZh(aiIds.map(seatOfId)) : '（沒有派隊）';
        same = aiIds.map(seatOfId).sort((a, b) => a - b).join(',') === sp.human;
        if (aiIds.length > 0) entry = describeDecision(obs, { kind: 'team_propose', teamIds: aiIds }, agent, role, team);
        break;
      }
      case 'vote': {
        kind = 'team_vote';
        const vote = action.type === 'team_vote' ? action.vote : false;
        human = sp.human === 'approve' ? '贊成' : '反對';
        ai = vote ? '贊成' : '反對';
        same = (sp.human === 'approve') === vote;
        entry = describeDecision(obs, { kind: 'team_vote', vote }, agent, role, team);
        break;
      }
      case 'quest': {
        kind = 'quest_card';
        const card = action.type === 'quest_vote' ? action.vote : 'success';
        human = sp.human === 'fail' ? '出失敗' : '出成功';
        ai = card === 'fail' ? '出失敗' : '出成功';
        same = card === sp.human;
        entry = describeDecision(obs, { kind: 'quest_card', card }, agent, role, team);
        break;
      }
      case 'assassinate': {
        kind = 'assassinate';
        const target = action.type === 'assassinate' ? seatOfId(action.targetId) : 0;
        human = `刺殺 ${seatLabelZh(Number(sp.human))}`;
        ai = target ? `刺殺 ${seatLabelZh(target)}` : '（沒有刺殺）';
        same = String(target) === sp.human;
        if (action.type === 'assassinate') entry = describeDecision(obs, { kind: 'assassinate', targetId: action.targetId }, agent, role, team);
        break;
      }
    }
    items.push({
      id: items.length + 1,
      kind,
      round: sp.lite.round,
      attempt: sp.attempt,
      human,
      ai,
      same,
      reason: entry?.reason ?? '',
      ...(entry?.rule ? { rule: entry.rule } : {}),
      ...(entry?.knowledge ? { knowledge: entry.knowledge } : {}),
      ...(entry?.suspectsLabel ? { suspectsLabel: entry.suspectsLabel } : {}),
      ...(entry?.suspects && entry.suspects.length > 0 ? { suspects: entry.suspects } : {}),
    });
  }
  return items;
}
