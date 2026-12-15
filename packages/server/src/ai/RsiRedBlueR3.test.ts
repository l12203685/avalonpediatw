/**
 * 紅藍互相剝削第 3 輪的開關（`RsiRedBlueR3.ts`）與真人表（`HumanMimic.ts`）：預設關、關的時候不改、硬規則不碰。
 */
import { describe, expect, it } from 'vitest';
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag } from './AgentTuning';
import { buildReplayObservation } from './benchmark/replayObservation';
import type { ReplayGame, ReplayProposal } from './benchmark/sheetsReplay';
import { cardKeys, tierCells, topTables, tables, pApprove, pApprovePublic, pFail, pivotalProb, poissonBinomial, shrunk, voteCtxOf, voteKeys } from './HumanMimic';
import { R3_CARD_KEYS, R3_VOTE_KEYS, hashR3, loyalVoteProb, setLoyalVoteModel, publicJumpBits, rsiR3Stats, r3Card, r3CardOn, r3Vote, r3VoteOn, type R3VoteHooks } from './RsiRedBlueR3';

const T = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const OK: R3VoteHooks = { redHard: false, blueApproveOk: () => true, observerOk: () => true };

/** 虛構的十人局：第 1、2 局成功／失敗（`fails`），第 3 局第 1 次提議被否決，第 2 次提議隊長 2家、隊伍 `team`。紅方 5、6、7、8家，梅林 4家，派西 9家。 */
function game(team: number[], fails: number): ReplayGame {
  const roles = ['loyal', 'loyal', 'loyal', 'merlin', 'assassin', 'morgana', 'mordred', 'oberon', 'percival', 'loyal'];
  const mk = (g: number, round: number, attempt: number, t: number[], went: boolean, leader = g + 1): ReplayProposal => {
    const votes = Array.from({ length: 10 }, (_, k) => (went ? true : t.includes(k + 1)));
    return { round, attempt, globalIndex: g, leaderSeat: leader, teamSeats: t, plusSeats: [], minusSeats: [], votes,
      approveCount: votes.filter(Boolean).length, forced: false, wentOnMission: went, votesReliable: true };
  };
  const proposals = [mk(0, 1, 1, [1, 5, 9], true), mk(1, 2, 1, [2, 6, 8, 10], true), mk(2, 3, 1, [1, 2, 3, 10], false), mk(3, 3, 2, team, false, 2)];
  const quests = [
    { round: 1, teamSeats: [1, 5, 9], successCount: fails >= 1 ? 2 : 3, failCount: fails >= 1 ? 1 : 0, failed: fails >= 1 },
    { round: 2, teamSeats: [2, 6, 8, 10], successCount: fails >= 2 ? 3 : 4, failCount: fails >= 2 ? 1 : 0, failed: fails >= 2 },
  ];
  return { id: 'r3', playerCount: 10, names: Array(10).fill(''), proposals, seatRoles: roles, quests, lakes: [], lakeChainValid: true, winner: 'good' } as unknown as ReplayGame;
}
const voteObs = (team: number[], fails: number, seat: number): PlayerObservation => buildReplayObservation(game(team, fails), seat, { kind: 'team_vote', proposal: 3 });

describe('round-3 flags: default off (but merlinWithinLoyalRB), parse', () => {
  it('every new key is 0 in the default and legacy tunings (except merlinWithinLoyalRB = 0.05 since 2026-12-16, measured neutral)', () => {
    for (const k of [...R3_VOTE_KEYS, ...R3_CARD_KEYS, 'humanBlueVoteRolesRB'] as const) {
      expect(DEFAULT_AGENT_TUNING[k]).toBe(k === 'merlinWithinLoyalRB' ? 0.05 : 0);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
    }
    expect(r3VoteOn(DEFAULT_AGENT_TUNING)).toBe(true);
    expect(r3VoteOn({ ...DEFAULT_AGENT_TUNING, merlinWithinLoyalRB: 0 })).toBe(false);
    expect(r3CardOn(DEFAULT_AGENT_TUNING)).toBe(false);
  });
  it('parses values and rejects out-of-range ones', () => {
    expect(parseTuningFlag('humanRedVoteRB=0.25')).toEqual({ humanRedVoteRB: 0.25 });
    expect(parseTuningFlag('redPublicVoteRB=2.5')).toEqual({ redPublicVoteRB: 2.5 });
    expect(parseTuningFlag('humanBlueVoteRolesRB=7')).toEqual({ humanBlueVoteRolesRB: 7 });
    expect(() => parseTuningFlag('merlinPivotalRB=1.5')).toThrow();
    expect(() => parseTuningFlag('humanBlueVoteRolesRB=8')).toThrow();
  });
});

describe('hashR3', () => {
  it('is uniform on [0, 1) (no negative values; independent tags)', () => {
    let lo = 0; let both = 0; let a = 0; let b = 0; const n = 20000;
    for (let i = 0; i < n; i++) {
      const k = `|p${i % 10}|${1 + (i % 5)}|${i % 4}|p${i % 7},p${(i * 3) % 10}`;
      const x = hashR3(`hr${k}|${i}`); const y = hashR3(`hrs${k}|${i}`);
      expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(1);
      if (x < 0.12) lo++;
      if (x < 0.5) a++; if (y < 0.5) b++; if (x < 0.5 && y < 0.5) both++;
    }
    expect(Math.abs(lo / n - 0.12)).toBeLessThan(0.015);
    expect(Math.abs(a / n - 0.5)).toBeLessThan(0.015);
    expect(Math.abs(both / n - (a / n) * (b / n))).toBeLessThan(0.015);
  });
});

describe('human tables', () => {
  it('shrinks toward the coarser level and stays inside (0, 1)', () => {
    const t = { 'v5|R': [90, 100] as [number, number], 'v4|R|1': [2, 2] as [number, number] };
    const keys = voteKeys({ g: 'R', on: true, round: 3, attempt: 1, fails: 0, succ: 0, k: 1 });
    const p = shrunk(t, keys);
    expect(p).toBeGreaterThan(0.89);
    expect(p).toBeLessThan(0.995);
    expect(cardKeys({ round: 1, fails: 0, succ: 0, sus: false, lead: false })[3]).toBe('c3');
  });
  it('the shipped tables say: a red on the team approves more than off it, loyals inner-black more than reds, single reds mostly fail', () => {
    const base = { on: false, round: 3, attempt: 1, fails: 1, succ: 1 };
    expect(pApprove({ g: 'R', ...base, on: true, k: 1 })).toBeGreaterThan(pApprove({ g: 'R', ...base, k: 1 }));
    expect(1 - shrunk(tables().vote, ['q3|B|1', 'q4|B'])).toBeGreaterThan(1 - shrunk(tables().vote, ['q3|R|1', 'q4|R']));
    expect(pApprovePublic('R', base)).toBeGreaterThan(0);
    expect(pFail({ round: 1, fails: 0, succ: 0, sus: false, lead: false })).toBeGreaterThan(0.6);
  });
  it('poisson-binomial sums to one; a vote is pivotal only near the majority line', () => {
    const d = poissonBinomial([0.5, 0.5, 0.5]);
    expect(d.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    expect(d[1]).toBeCloseTo(0.375, 9);
    const o = voteObs([2, 4, 5, 6], 1, 4);
    const pv = pivotalProb(o);
    expect(pv).toBeGreaterThanOrEqual(0);
    expect(pv).toBeLessThanOrEqual(1);
  });
});

describe('round-3 vote switches', () => {
  it('off: never changes a vote', () => {
    for (const seat of [1, 4, 5, 9]) for (const v of [true, false]) expect(r3Vote(T(), voteObs([2, 4, 5, 6], 1, seat), v, OK)).toBeNull();
  });
  it('human red vote at rate 1 follows the table; red hard constraints keep the vote', () => {
    let changed = 0;
    for (const team of [[2, 4, 5, 6], [2, 3, 5, 10], [1, 2, 3, 10], [2, 6, 7, 9]]) {
      for (const v of [true, false]) {
        const r = r3Vote(T({ humanRedVoteRB: 1 }), voteObs(team, 1, 5), v, OK);
        if (r) { changed++; expect(r.vote).toBe(!v); }
        expect(r3Vote(T({ humanRedVoteRB: 1 }), voteObs(team, 1, 5), v, { ...OK, redHard: true })).toBeNull();
      }
    }
    expect(changed).toBeGreaterThan(0);
  });
  it('a blue approve must pass the gates and the observer rules', () => {
    for (const team of [[2, 4, 5, 6], [2, 3, 5, 10], [1, 2, 3, 10], [2, 6, 7, 9]]) {
      const r = r3Vote(T({ humanBlueVoteRB: 1, humanBlueVoteRolesRB: 7 }), voteObs(team, 1, 1), false, { ...OK, blueApproveOk: () => false });
      expect(r).toBeNull();
      const r2 = r3Vote(T({ humanBlueVoteRB: 1, humanBlueVoteRolesRB: 7 }), voteObs(team, 1, 1), false, { ...OK, observerOk: () => false });
      expect(r2).toBeNull();
    }
  });
  it('Merlin pivotal-only: an abnormal vote becomes the normal one when the vote is not pivotal; never at a match point', () => {
    const o = voteObs([2, 4, 5, 6], 1, 4); // Merlin on a team with a red he sees
    const r = r3Vote(T({ merlinPivotalRB: 1 }), o, false, OK);
    expect(r?.vote).toBe(true);
    expect(r3Vote(T({ merlinPivotalRB: 1 }), voteObs([2, 4, 5, 6], 2, 4), false, OK)).toBeNull();
    expect(r3Vote(T({ merlinPivotalRB: 1 }), o, true, OK)).toBeNull(); // already normal
  });
  it('red public-belief guard flips only a vote that jumps more than κ bits toward red', () => {
    const o = voteObs([2, 3, 1, 10], 1, 5); // red off team
    const jApprove = publicJumpBits(o, true);
    const jReject = publicJumpBits(o, false);
    const r = r3Vote(T({ redPublicVoteRB: 0.01 }), o, jApprove > jReject ? true : false, OK);
    if (Math.max(jApprove, jReject) > 0.01) expect(r).not.toBeNull();
    expect(r3Vote(T({ redPublicVoteRB: 8 }), o, true, OK)).toBeNull();
  });
  it('vote context: red counts the reds it knows on the team, Merlin the reds he sees', () => {
    expect(voteCtxOf(voteObs([2, 4, 5, 6], 1, 5)).k).toBe(2);
    expect(voteCtxOf(voteObs([2, 4, 5, 6], 1, 4)).k).toBe(2);
    expect(voteCtxOf(voteObs([2, 4, 5, 6], 1, 1)).k).toBe(0);
  });
});

describe('round-3 card switches', () => {
  const cardObs = (fails: number): PlayerObservation => ({ ...voteObs([2, 3, 5, 10], fails, 5), gamePhase: 'quest_vote' } as PlayerObservation);
  it('off and blue: never; at a match point: never (A1 / INV-Q2)', () => {
    expect(r3Card(T(), cardObs(1), 'fail')).toBeNull();
    const blue = { ...voteObs([2, 3, 5, 10], 1, 2), gamePhase: 'quest_vote' } as PlayerObservation;
    expect(r3Card(T({ humanRedCardRB: 1, redPublicCardRB: 0.01 }), blue, 'success')).toBeNull();
    expect(r3Card(T({ humanRedCardRB: 1, redPublicCardRB: 0.01 }), cardObs(2), 'fail')).toBeNull();
  });
  it('public-belief guard hides a fail that leaves the red publicly exposed', () => {
    const r = r3Card(T({ redPublicCardRB: 0.01 }), cardObs(1), 'fail');
    expect(r?.card).toBe('success');
    expect(r3Card(T({ redPublicCardRB: 0.01 }), cardObs(1), 'success')).toBeNull();
  });
});

describe('round-3 owner 12/05 switches: Merlin/Percival within the loyal set, second-order, human tiers', () => {
  it('Merlin within the loyal set: a vote no loyal would cast becomes the feasible one; otherwise kept', () => {
    const o = voteObs([2, 3, 5, 10], 1, 4); // Merlin off a team with a red he sees
    for (const v of [true, false]) {
      const r = r3Vote(T({ merlinWithinLoyalRB: 0.5 }), o, v, OK);
      if (loyalVoteProb(o, v) >= 0.5) expect(r).toBeNull();
      else if (loyalVoteProb(o, !v) >= 0.5) expect(r?.vote).toBe(!v);
    }
    // the feasible vote would be an approve the gates refuse → deviate (counted), keep the engine's vote
    const on = voteObs([2, 3, 4, 10], 1, 4); // Merlin on a clean team: a loyal approves; a reject is infeasible
    expect(loyalVoteProb(on, true)).toBeGreaterThan(loyalVoteProb(on, false));
    const before = rsiR3Stats.withinDeviate;
    const r = r3Vote(T({ merlinWithinLoyalRB: loyalVoteProb(on, false) + 1e-6 }), on, false, { ...OK, blueApproveOk: () => false });
    expect(r).toBeNull();
    expect(rsiR3Stats.withinDeviate).toBe(before + 1);
    expect(r3Vote(T({ merlinWithinLoyalRB: loyalVoteProb(on, false) + 1e-6 }), on, false, OK)?.vote).toBe(true);
    expect(r3Vote(T({ merlinWithinLoyalRB: 0.5 }), voteObs([2, 3, 5, 10], 1, 1), true, OK)).toBeNull(); // a loyal: not affected
  });
  it('Merlin second-order: flips only a revealing, non-pivotal vote; never at a match point', () => {
    const o = voteObs([2, 4, 5, 6], 1, 4);
    const r = r3Vote(T({ merlinSecondOrderRB: 0.01 }), o, false, OK);
    if (r) expect(r.vote).toBe(true);
    expect(r3Vote(T({ merlinSecondOrderRB: 0.01 }), voteObs([2, 4, 5, 6], 2, 4), false, OK)).toBeNull();
    expect(r3Vote(T({ merlinSecondOrderRB: 8 }), o, false, OK)).toBeNull();
  });
  it('tier tables and cells are shipped; the bottom-20% guard flips the bottom pattern only in its cells', () => {
    expect(Object.keys(topTables().vote).length).toBeGreaterThan(50);
    for (const [k, a] of tierCells().bad) { expect(k).toMatch(/^(v2|c1)\|/); expect([0, 1]).toContain(a); }
    for (const k of tierCells().good) expect(k).toMatch(/^(v2|c1)\|/);
  });
});

describe('loyal feasible set is pluggable (for the consensus layer)', () => {
  it('setLoyalVoteModel replaces the source; null from the model or a reset falls back to the top-20% table', () => {
    const o = voteObs([2, 3, 4, 10], 1, 4);
    const base = loyalVoteProb(o, true);
    try {
      setLoyalVoteModel(() => 0.99);
      expect(loyalVoteProb(o, true)).toBeCloseTo(0.99, 9);
      expect(loyalVoteProb(o, false)).toBeCloseTo(0.01, 9);
      setLoyalVoteModel(() => null);
      expect(loyalVoteProb(o, true)).toBeCloseTo(base, 9);
    } finally { setLoyalVoteModel(null); }
    expect(loyalVoteProb(o, true)).toBeCloseTo(base, 9);
  });
});

