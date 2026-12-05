import { describe, expect, it } from 'vitest';
import type { Role } from '@avalon/shared';
import type { ReplayGame, ReplayProposal } from '../../../src/ai/benchmark/sheetsReplay';
import { revealedInfo } from './infoLevel';

// 座位 1–10：1 梅林、2 派西、3–6 忠臣、7 刺客、8 莫甘娜、9 莫德雷德、10 奧伯倫
const roles: Role[] = ['merlin', 'percival', 'loyal', 'loyal', 'loyal', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as Role[];
const RED = new Set([7, 8, 9, 10]);

function game(voteOf: (seat: number, team: number[]) => boolean): ReplayGame {
  const teams = [[1, 2, 3], [3, 4, 7], [2, 5, 8, 6], [1, 4, 5], [6, 9, 3], [2, 3, 10, 4], [1, 3, 5, 6], [4, 8, 2, 1]];
  const proposals = teams.map((t, i) => ({
    round: 1 + (i % 5), attempt: 1, globalIndex: i, leaderSeat: 2, teamSeats: t, plusSeats: [], minusSeats: [],
    votes: Array.from({ length: 10 }, (_, k) => voteOf(k + 1, t)), approveCount: 0, forced: false, wentOnMission: false,
  })) as unknown as ReplayProposal[];
  return { id: 'x', playerCount: 10, seatRoles: roles, names: [], proposals, quests: [], lakes: [], lakeChainValid: true, winner: 'evil' } as ReplayGame;
}

describe('infoLevel revealedInfo', () => {
  const ab = { a: 0.6, b: 0.3 };
  it('a seat whose votes follow the truth reveals more than one voting at random, and an oracle overrides the votes', () => {
    const g = game((s, t) => (s === 3 ? !t.some((x) => RED.has(x)) : (s * 7 + t[0]) % 2 === 0));
    const truthful = revealedInfo(g, 3, ab);
    const noisy = revealedInfo(g, 4, ab);
    expect(truthful.bits).toBeGreaterThan(noisy.bits);
    expect(truthful.bits).toBeGreaterThan(0);
    const oracle = revealedInfo(game(() => false), 3, ab, (t) => !t.some((x) => RED.has(x)));
    expect(oracle.bits).toBeCloseTo(truthful.bits, 6);
    expect(truthful.entropy).toBeLessThan(Math.log2(126));
  });
  it('skips the seat\'s own proposals (leader 2)', () => {
    const g = game(() => true);
    expect(revealedInfo(g, 2, ab).votes).toBe(0);
    expect(revealedInfo(g, 3, ab).votes).toBe(8);
  });
});
