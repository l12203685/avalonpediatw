// Synthetic only: no production archive, key, or player identity.
export function practiceArchive(gameId = 'PRACTICE-TEST01') {
  return {
    roomId: gameId, ownerId: 's2', humanSeat: 2, winner: 'evil',
    endedAt: 1_800_000_000_100, canFlag: false, flagsLeft: 0, flaggedEntryIds: [],
    history: { gameId, stored: true, enabled: true, days: 30, maxGames: 50 },
    seats: Array.from({ length: 10 }, (_, index) => ({
      seat: index + 1, playerId: 's' + (index + 1), name: 'Synthetic name ' + (index + 1),
      isBot: index !== 1,
      role: index === 9 ? 'oberon' : index === 0 ? 'mordred' : 'loyal',
      team: index === 9 || index === 0 ? 'evil' : 'good',
    })),
    entries: [{
      id: 17, at: 1_800_000_000_000, round: 2, attempt: 5,
      kind: 'quest_card', botSeat: 10, botRole: 'oberon', botTeam: 'evil',
      action: 'Untrusted action text', reason: 'Untrusted reason text', rule: 'Untrusted rule',
      source: 'agent', detail: { card: 'fail' },
    }],
    scoresheet: {
      voteHistory: [{ round: 2, attempt: 5, leader: 's2', team: ['s1', 's2', 's10'], approved: true, votes: {} }],
      questHistory: [{ round: 2, team: ['s10', 's2', 's1'], result: 'fail', failCount: 1 }],
      ladyOfTheLakeHistory: [],
    },
  };
}
