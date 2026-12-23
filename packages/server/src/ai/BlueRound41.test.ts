/**
 * 優化迴圈第 41 回合・藍方：持湖者後驗的分湖單調校準（`beliefLakeIso41`）、
 * 梅林在紅方已兩勝、自己在隊上、隊上有他看得到的紅時照比例贊成（`merlinKeyApprove41`，只量）。
 */
import { describe, expect, it } from 'vitest';
import type { PlayerObservation } from './types';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag } from './AgentTuning';
import { merlinKeyApprove41Now } from './BlueRound41';
import { bayesOptionsOf, bayesRedShare, lakeIso41Map } from './belief/BayesBelief';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const asObs = (o: object) => o as unknown as PlayerObservation;
const vote = (round: number, attempt: number, leader: string, team: string[], yes: string[]) => ({
  round, attempt, leader, team, approved: yes.length > 5, votes: Object.fromEntries(IDS.map((id) => [id, yes.includes(id)])),
});
const base = {
  myPlayerId: 'P10', myRole: 'loyal', myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [], evilCount: 4,
  lakeHistory: [], myLakeResults: [], proposedTeam: [], failCount: 0,
};
const R1 = [
  vote(1, 1, 'P1', ['P1', 'P2', 'P3'], ['P1', 'P2', 'P3']), vote(1, 2, 'P2', ['P2', 'P4', 'P6'], ['P2', 'P4', 'P6']),
  vote(1, 3, 'P3', ['P3', 'P5', 'P9'], ['P3', 'P5', 'P9']), vote(1, 4, 'P4', ['P4', 'P7', 'P10'], ['P4', 'P7', 'P10']),
  vote(1, 5, 'P5', ['P5', 'P1', 'P8'], IDS),
];
const R2 = [
  vote(2, 1, 'P6', ['P6', 'P2', 'P3', 'P4'], ['P6', 'P2', 'P3', 'P4']), vote(2, 2, 'P7', ['P7', 'P2', 'P3', 'P9'], ['P7', 'P2', 'P3', 'P9']),
  vote(2, 3, 'P8', ['P8', 'P4', 'P6', 'P9'], ['P8', 'P4', 'P6', 'P9']), vote(2, 4, 'P9', ['P9', 'P2', 'P4', 'P7'], ['P9', 'P2', 'P4', 'P7']),
  vote(2, 5, 'P10', ['P10', 'P1', 'P3', 'P4'], IDS),
];
const VALID = IDS.filter((id) => id !== 'P10');
// 2026-12-11: loyalFlowView (later default) off — these cases measure the lake reads alone.
const T = (over: object) => ({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0, ...over });
/** Lake 1 (holder P10) after R1 (P5/P1/P8) and R2 (P10/P1/P3/P4) with the given results and fail cards. */
const lake1 = (r1: 'success' | 'fail', f1: number, r2: 'success' | 'fail', f2: number) => asObs({
  ...base, currentRound: 2, gamePhase: 'lake', questResults: [r1, r2], voteHistory: [...R1, ...R2],
  questHistory: [{ round: 1, team: ['P5', 'P1', 'P8'], result: r1, failCount: f1 }, { round: 2, team: ['P10', 'P1', 'P3', 'P4'], result: r2, failCount: f2 }],
});

describe('round 41 tuning fields', () => {
  it('off in the legacy table and the default; flags parse', () => {
    for (const k of ['beliefLakeIso41', 'merlinKeyApprove41'] as const) {
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
      expect(DEFAULT_AGENT_TUNING[k]).toBe(0);
    }
    expect(parseTuningFlag('beliefLakeIso41')).toEqual({ beliefLakeIso41: 1 });
    expect(parseTuningFlag('merlinKeyApprove41')).toEqual({ merlinKeyApprove41: 0.6 });
    expect(() => parseTuningFlag('merlinKeyApprove41=1.5')).toThrow();
  });
});

describe('beliefLakeIso41 (per-lake isotonic recalibration of another holder\'s P(red))', () => {
  it('the maps are monotone with 0 -> 0 and 1 -> 1; lake 2 lifts a near-certain blue holder', () => {
    for (const lake of [1, 2, 3]) {
      let prev = -1;
      for (let p = 0; p <= 1.0001; p += 0.01) { const q = lakeIso41Map(lake, Math.min(1, p)); expect(q).toBeGreaterThanOrEqual(prev - 1e-12); prev = q; }
      expect(lakeIso41Map(lake, 0)).toBe(0);
      expect(lakeIso41Map(lake, 1)).toBe(1);
    }
    expect(lakeIso41Map(2, 0.01)).toBeGreaterThan(0.05);
  });
  it('moves the holder share for a loyal seat only; red seats and Merlin unchanged', () => {
    const obs = asObs({
      ...(lake1('success', 0, 'fail', 1) as object), myPlayerId: 'P2', currentRound: 3, gamePhase: 'team_vote', proposedTeam: ['P3', 'P4', 'P6', 'P7'], currentLeader: 'P3',
      lakeHistory: [{ round: 2, holderId: 'P10', targetId: 'P5', declaredClaim: 'evil' }],
    });
    const d = bayesRedShare(obs, bayesOptionsOf(T({}))).get('P10')!;
    const c = bayesRedShare(obs, bayesOptionsOf(T({ beliefLakeIso41: 1 }))).get('P10')!;
    expect(c).toBeCloseTo(lakeIso41Map(1, d), 6);
    const red = asObs({ ...(obs as object), seatTeam: 'evil' });
    expect(bayesRedShare(red, bayesOptionsOf(T({ beliefLakeIso41: 1 }))).get('P10')).toBeCloseTo(bayesRedShare(red, bayesOptionsOf(T({}))).get('P10')!, 12);
  });
});

describe('merlinKeyApprove41 (measured only)', () => {
  const key = asObs({
    ...base, myPlayerId: 'P3', myRole: 'merlin', knownEvils: ['P5', 'P8', 'P9'], currentRound: 3, gamePhase: 'team_vote',
    questResults: ['fail', 'fail'], proposedTeam: ['P2', 'P3', 'P5', 'P6'], currentLeader: 'P2',
  });
  it('only Merlin, on the team, rounds 3-4 with red on two wins, non-forced; deterministic; off = never', () => {
    expect(merlinKeyApprove41Now(T({}), key)).toBe(false);
    expect(merlinKeyApprove41Now(T({ merlinKeyApprove41: 1 }), key)).toBe(true);
    expect(merlinKeyApprove41Now(T({ merlinKeyApprove41: 1 }), asObs({ ...(key as object), proposedTeam: ['P2', 'P4', 'P5', 'P6'] }))).toBe(false);
    expect(merlinKeyApprove41Now(T({ merlinKeyApprove41: 1 }), asObs({ ...(key as object), questResults: ['fail', 'success'] }))).toBe(false);
    expect(merlinKeyApprove41Now(T({ merlinKeyApprove41: 1 }), asObs({ ...(key as object), failCount: 4 }))).toBe(false);
    expect(merlinKeyApprove41Now(T({ merlinKeyApprove41: 1 }), asObs({ ...(key as object), myRole: 'loyal' }))).toBe(false);
    expect(merlinKeyApprove41Now(T({ merlinKeyApprove41: 1 }), asObs({ ...(key as object), seatTeam: 'evil' }))).toBe(false);
    const a = merlinKeyApprove41Now(T({ merlinKeyApprove41: 0.5 }), key);
    expect(merlinKeyApprove41Now(T({ merlinKeyApprove41: 0.5 }), key)).toBe(a);
    // not on his own proposal (the human cell excludes it)
    expect(merlinKeyApprove41Now(T({ merlinKeyApprove41: 1 }), asObs({ ...(key as object), currentLeader: 'P3' }))).toBe(false);
  });
  it('the rate varies with the public game state, not only seat / round / attempt', () => {
    const others = ['P1', 'P2', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];
    const outs = new Set<boolean>();
    for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) for (let k = j + 1; k < others.length; k++) {
      outs.add(merlinKeyApprove41Now(T({ merlinKeyApprove41: 0.5 }), asObs({ ...(key as object), proposedTeam: ['P3', others[i], others[j], others[k]] })));
    }
    expect(outs.size).toBe(2);
  });
});
