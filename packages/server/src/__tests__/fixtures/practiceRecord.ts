/** 測試用的一局練習局（10 人、打完；只有座位，沒有名字）。 */
import type { PracticeGameRecord } from '../../practice/PracticeHistoryStore';

export const PRACTICE_FIXTURE_SEATS = ['merlin', 'percival', 'loyal', 'loyal', 'assassin', 'morgana', 'loyal', 'mordred', 'oberon', 'loyal'] as const;
const ids = PRACTICE_FIXTURE_SEATS.map((_, i) => `s${i + 1}`);
const allVotes = (yes: (seat: number) => boolean): Record<string, boolean> => Object.fromEntries(ids.map((id, i) => [id, yes(i + 1)]));

/** 一局打完的練習局（10 人；真人坐 `humanSeat`）。 */
export function fakePracticeRecord(gameId: string, humanSeat = 3, winner: 'good' | 'evil' | null = 'evil'): PracticeGameRecord {
  const team = (...seats: number[]): string[] => seats.map((s) => `s${s}`);
  return {
    v: 1,
    gameId,
    startedAt: 1,
    endedAt: 2,
    winner,
    humanSeat,
    seats: PRACTICE_FIXTURE_SEATS.map((role, i) => ({
      seat: i + 1, playerId: `s${i + 1}`, name: i + 1 === humanSeat ? '' : `AI騎士_百科_0${i}`, role,
      team: ['assassin', 'morgana', 'mordred', 'oberon'].includes(role) ? 'evil' : 'good', isBot: i + 1 !== humanSeat,
    })),
    voteHistory: [
      { round: 1, attempt: 1, leader: 's1', team: team(1, 2, 3), approved: true, votes: allVotes(() => true) },
      { round: 2, attempt: 1, leader: 's2', team: team(1, 2, 5, 6), approved: false, votes: allVotes((s) => s === 2 || s === 5 || s === 6) },
      { round: 2, attempt: 2, leader: 's3', team: team(2, 3, 4, 7), approved: true, votes: allVotes((s) => s !== 8 && s !== 9) },
      { round: 3, attempt: 1, leader: 's4', team: team(3, 4, 7, 10), approved: true, votes: allVotes((s) => s !== 5) },
    ],
    questHistory: [
      { round: 1, team: team(1, 2, 3), result: 'success', failCount: 0 },
      { round: 2, team: team(2, 3, 4, 7), result: 'success', failCount: 0 },
      { round: 3, team: team(3, 4, 7, 10), result: 'success', failCount: 0 },
    ],
    ladyOfTheLakeHistory: [],
    assassinTargetSeat: 1,
    entries: [],
    flaggedEntryIds: [],
    exploit: null,
    decisionsWritten: false,
  };
}
