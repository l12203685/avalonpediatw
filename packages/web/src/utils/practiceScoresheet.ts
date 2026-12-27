/**
 * 存下來的練習局（PracticeTracePayload）→ 派票紀錄表／文字牌譜用的房間。「我的練習局」與我的騎士頁「我的 AI 打的局」共用。
 * 測試在 packages/server/src/__tests__/WebMyKnightSelf.test.ts。
 */
import type { Player, Room } from '@avalon/shared';
import type { PracticeTracePayload } from '../services/practice';

/** 存下來的一局 → 派票紀錄表用的房間（座位 id 是 `s1`…`s10`）。我的騎士頁「我的 AI 打的局」也用。 */
export function scoresheetRoom(trace: PracticeTracePayload): { room: Room; me: Player } | null {
  const sheet = trace.scoresheet;
  if (!sheet) return null;
  const at = trace.endedAt ?? 0;
  const players: Record<string, Player> = {};
  for (const s of [...trace.seats].sort((a, b) => a.seat - b.seat)) {
    players[s.playerId] = {
      id: s.playerId,
      name: s.isBot ? s.name : /* 不翻：寫進牌譜的座位名稱，會跟著文字牌譜整份複製出去 */ '你',
      role: s.role,
      team: s.team,
      status: 'active',
      isBot: s.isBot,
      createdAt: at,
    } as Player;
  }
  // 刺殺對象：文字牌譜（formatPracticeReplayText）與派票紀錄表都看 assassinTargetId。
  const targetId = sheet.assassinTargetSeat ? trace.seats.find((s) => s.seat === sheet.assassinTargetSeat)?.playerId : undefined;
  const meId = trace.ownerId && players[trace.ownerId] ? trace.ownerId : `s${trace.humanSeat ?? 0}`;
  const room = {
    id: trace.roomId,
    name: '',
    host: meId,
    state: 'ended',
    players,
    maxPlayers: 10,
    currentRound: Math.max(1, ...sheet.questHistory.map((q) => q.round)),
    maxRounds: 5,
    votes: {},
    questTeam: [],
    questResults: sheet.questHistory.map((q) => q.result),
    failCount: 0,
    evilWins: trace.winner === 'evil' ? true : trace.winner === 'good' ? false : null,
    leaderIndex: 0,
    voteHistory: sheet.voteHistory,
    questHistory: sheet.questHistory,
    questVotedCount: 0,
    roleOptions: { percival: true, morgana: true, oberon: true, mordred: true, ladyOfTheLake: true },
    readyPlayerIds: [],
    ladyOfTheLakeEnabled: true,
    ladyOfTheLakeHistory: sheet.ladyOfTheLakeHistory,
    ...(targetId ? { assassinTargetId: targetId } : {}),
    createdAt: at,
    updatedAt: at,
  } as unknown as Room;
  const me = players[meId] ?? Object.values(players)[0];
  return me ? { room, me } : null;
}
