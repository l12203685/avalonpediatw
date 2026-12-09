import { describe, it, expect } from 'vitest';
import type { PlayerObservation } from '../types.js';
import { analyzeGoodLake } from '../GoodLakeInfo.js';
import {
  DEFAULT_UNIFIED_UTILITY_CONFIG,
  UNIFIED_MODE_LAKE,
  UNIFIED_MODE_TEAM,
  UNIFIED_MODE_VOTE,
  analyzeGoodLakeJoint,
  antiExploitSoftmaxSelect,
  effectivePublicEig,
  independentHash01,
  infoWeightSchedule,
  isBlueUnifiedRole,
  isUnifiedActive,
  jointEntropyBits,
  merlinExposureMultiplier,
  merlinSeatTier,
  merlinTeamExposureCost,
  merlinVoteExposureCost,
  percivalTeamShieldBonus,
  percivalVoteShieldBonus,
  pickGoodLakeTargetJoint,
  pickProposalUnified,
  scoreProposalsUnified,
} from './unifiedUtility.js';

const P10 = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10'];

function makeObs(overrides: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'p10',
    myRole: 'loyal',
    myTeam: 'good',
    playerCount: 10,
    allPlayerIds: [...P10],
    knownEvils: [],
    currentRound: 2,
    currentLeader: 'p1',
    failCount: 0,
    questResults: ['success', 'fail'],
    gamePhase: 'team_select',
    voteHistory: [],
    questHistory: [],
    team: [],
    lakeHistory: [],
    myLakeResults: [],
    ...overrides,
  };
}

describe('unifiedUtility core (A1 + A2)', () => {
  describe('cold-start & evil boundary contract', () => {
    it('defaults all 6 orthogonal weights to 0 and short-circuits', () => {
      expect(DEFAULT_UNIFIED_UTILITY_CONFIG).toEqual({
        mode: 0,
        expWeight: 0,
        merlinTemp: 0,
        percivalShield: 0,
        infoWeight: 0,
        idsMode: 0,
      });
      expect(isUnifiedActive(DEFAULT_UNIFIED_UTILITY_CONFIG, UNIFIED_MODE_TEAM)).toBe(false);
      expect(isUnifiedActive(DEFAULT_UNIFIED_UTILITY_CONFIG, UNIFIED_MODE_VOTE)).toBe(false);
      expect(isUnifiedActive(DEFAULT_UNIFIED_UTILITY_CONFIG, UNIFIED_MODE_LAKE)).toBe(false);
    });

    it('strictly excludes evil roles from unified utility (owner 2026-12-08 ruling)', () => {
      expect(isBlueUnifiedRole('merlin')).toBe(true);
      expect(isBlueUnifiedRole('percival')).toBe(true);
      expect(isBlueUnifiedRole('loyal')).toBe(true);
      expect(isBlueUnifiedRole('assassin')).toBe(false);
      expect(isBlueUnifiedRole('morgana')).toBe(false);
      expect(isBlueUnifiedRole('mordred')).toBe(false);
      expect(isBlueUnifiedRole('oberon')).toBe(false);
      expect(isBlueUnifiedRole('minion')).toBe(false);

      const scored = scoreProposalsUnified(
        [
          { team: ['p1', 'p2', 'p3'], evMission: 0.7, costExposure: 5.0, eigPublic: 0.0 },
          { team: ['p1', 'p4', 'p5'], evMission: 0.5, costExposure: 0.0, eigPublic: 2.0 },
        ],
        { ...DEFAULT_UNIFIED_UTILITY_CONFIG, mode: 7, expWeight: 1, infoWeight: 1, idsMode: 1 },
        { role: 'morgana', round: 1, failCount: 0, blueWins: 0, redWins: 0 },
      );
      expect(scored[0].utility).toBe(0.7);
      expect(scored[1].utility).toBe(0.5);
      expect(scored[0].usedIds).toBe(false);

      const evilObs = makeObs({ myRole: 'assassin', myTeam: 'evil' });
      expect(analyzeGoodLakeJoint(evilObs, ['p1', 'p2'])).toBeNull();
    });
  });

  describe('independent thinking & anti-exploit Softmax', () => {
    it('requires non-empty seatKey and produces distinct streams across seats', () => {
      expect(() => independentHash01('', 'round1-state')).toThrow();
      expect(() => independentHash01('   ', 'round1-state')).toThrow();

      const h1 = independentHash01('p1', 'r2-p1-p2-p3');
      const h2 = independentHash01('p2', 'r2-p1-p2-p3');
      expect(h1).toBeGreaterThanOrEqual(0);
      expect(h1).toBeLessThan(1);
      expect(h2).toBeGreaterThanOrEqual(0);
      expect(h2).toBeLessThan(1);
      expect(h1).not.toBe(h2);
      // Deterministic for the same seat + state
      expect(independentHash01('p1', 'r2-p1-p2-p3')).toBe(h1);
    });

    it('uses deterministic argmax when temp=0 and mixes near-optimal actions when temp>0', () => {
      const items = [
        { item: 'A', score: 0.80 },
        { item: 'B', score: 0.78 },
        { item: 'C', score: 0.20 },
      ];
      expect(antiExploitSoftmaxSelect(items, 0, 'p5', 's1')).toBe('A');

      const seen = new Set<string>();
      for (let i = 0; i < 40; i++) {
        const pick = antiExploitSoftmaxSelect(items, 0.2, 'p5', `state-${i}`, 0.05);
        seen.add(pick);
        expect(pick).not.toBe('C'); // Outside deltaBand
      }
      expect(seen.has('A')).toBe(true);
      expect(seen.has('B')).toBe(true);
    });
  });

  describe('A1: Merlin tiered exposure', () => {
    it('classifies 5家 as Tier-S (1.60), 0家 as Tier-M (1.15), others as Tier-L (1.00)', () => {
      expect(merlinSeatTier(4, 10)).toEqual({ tier: 'S', baseMultiplier: 1.6 });
      expect(merlinSeatTier(9, 10)).toEqual({ tier: 'M', baseMultiplier: 1.15 });
      expect(merlinSeatTier(0, 10)).toEqual({ tier: 'L', baseMultiplier: 1.0 });
      expect(merlinSeatTier(4, 8)).toEqual({ tier: 'L', baseMultiplier: 1.0 });
    });

    it('applies dynamic public multipliers for 5家 unpicked & low overlap, and discounts Tier-L on success', () => {
      const obs5 = makeObs({
        myPlayerId: 'p5',
        myRole: 'merlin',
        voteHistory: [
          { round: 1, attempt: 1, leader: 'p1', team: ['p1', 'p2', 'p3'], votes: {}, approved: false },
          { round: 1, attempt: 2, leader: 'p2', team: ['p4', 'p6', 'p7'], votes: {}, approved: false },
        ],
      });
      const m5 = merlinExposureMultiplier(obs5);
      expect(m5.tier).toBe('S');
      expect(m5.total).toBeCloseTo(1.6 * 1.25 * 1.15, 6);

      const obs1 = makeObs({
        myPlayerId: 'p1',
        myRole: 'merlin',
        questHistory: [{ round: 1, team: ['p1', 'p2', 'p3'], failCount: 0, result: 'success' }],
      });
      const m1 = merlinExposureMultiplier(obs1);
      expect(m1.tier).toBe('L');
      expect(m1.total).toBeCloseTo(0.85, 6);
    });

    it('scales team exposure cost by stake and ckErr floor, and penalizes minority vote', () => {
      const normal = merlinTeamExposureCost(0.5, 0.25, 1, 1, 1.6);
      const matchPt = merlinTeamExposureCost(0.5, 0.25, 2, 1, 1.6);
      expect(matchPt).toBeCloseTo(normal / 2, 6);

      const cleanConsensus = merlinTeamExposureCost(0.5, 0.02, 1, 1, 1.0);
      expect(cleanConsensus).toBeCloseTo(0.5 / 0.1, 6);

      // Public consensus strongly approves (0.8) -> rejecting has positive exposure cost, approving has 0
      expect(merlinVoteExposureCost('approve', 0.8, 1.6)).toBe(0);
      expect(merlinVoteExposureCost('reject', 0.8, 1.6)).toBeCloseTo(1.6 * Math.log2(0.8 / 0.2), 6);
    });
  });

  describe('A1: Percival active shielding (zero-leakage & INV-R1NT)', () => {
    const read = { fav: 'p5', unfav: 'p2', conf: 0.85 };

    it('returns 0 in R1 (INV-R1NT), when unfav is in team, or when conf < 0.70', () => {
      const obsR1 = makeObs({ myRole: 'percival', knownWizards: ['p2', 'p5'], currentRound: 1 });
      expect(percivalTeamShieldBonus(obsR1, ['p5', 'p6', 'p7'], 0.9, read)).toBe(0);

      const obsR2 = makeObs({ myRole: 'percival', knownWizards: ['p2', 'p5'], currentRound: 2 });
      expect(percivalTeamShieldBonus(obsR2, ['p2', 'p5', 'p6'], 0.9, read)).toBe(0);
      expect(percivalTeamShieldBonus(obsR2, ['p5', 'p6', 'p7'], 0.9, { ...read, conf: 0.65 })).toBe(0);
    });

    it('boosts 5家 Merlin shielding by 1.4x and rewards rejecting unfav team', () => {
      const obsR2 = makeObs({ myRole: 'percival', knownWizards: ['p2', 'p5'], currentRound: 2 });
      const bonus5 = percivalTeamShieldBonus(obsR2, ['p5', 'p6', 'p7', 'p8'], 0.85, read);
      expect(bonus5).toBeCloseTo(0.85 * 1.0 * 1.4, 6);

      const bonusNon5 = percivalTeamShieldBonus(
        obsR2,
        ['p3', 'p6', 'p7', 'p8'],
        0.85,
        { fav: 'p3', unfav: 'p2', conf: 0.85 },
      );
      expect(bonusNon5).toBeCloseTo(0.85 * 1.0 * 1.0, 6);

      expect(percivalVoteShieldBonus(obsR2, ['p2', 'p6', 'p7'], 'reject', read)).toBeCloseTo(0.85, 6);
      expect(percivalVoteShieldBonus(obsR2, ['p2', 'p6', 'p7'], 'approve', read)).toBe(0);
    });
  });

  describe('A2: Public joint-entropy EIG lake evaluator', () => {
    it('computes exact joint entropy over correlated worlds without marginal overcounting', () => {
      // Two equiprobable worlds: {seat 0 is evil} vs {seat 1 is evil}
      // Marginal entropy sum = h2(0.5) + h2(0.5) = 2.0 bits, true joint entropy = 1.0 bit
      const worlds = [
        { mask: 0b01, w: 1 },
        { mask: 0b10, w: 1 },
      ];
      expect(jointEntropyBits(worlds).entropy).toBeCloseTo(1.0, 10);
    });

    it('guarantees non-negative joint EIG for a loyal holder and honors lake-chain iron-logic hard filter', () => {
      // 10p game after R2: R1 (p1,p2,p3) succeeded, R2 (p1,p2,p4,p5) had 1 fail
      const obs = makeObs({
        myPlayerId: 'p10',
        myRole: 'loyal',
        currentRound: 2,
        questResults: ['success', 'fail'],
        questHistory: [
          { round: 1, team: ['p1', 'p2', 'p3'], failCount: 0, result: 'success' },
          { round: 2, team: ['p1', 'p2', 'p4', 'p5'], failCount: 1, result: 'fail' },
        ],
      });
      const cands = ['p1', 'p2', 'p4', 'p5', 'p6', 'p7'];
      const joint = analyzeGoodLakeJoint(obs, cands);
      const marginal = analyzeGoodLake(obs, cands);

      expect(joint).not.toBeNull();
      expect(marginal).not.toBeNull();
      expect(joint!.droppedLakes).toBe(false);
      // Joint entropy must be strictly <= sum of marginal entropies (subadditivity of entropy)
      expect(joint!.publicJointEntropy).toBeLessThanOrEqual(marginal!.uncertainty + 1e-9);
      for (const c of joint!.candidates) {
        expect(c.jointEig).toBeGreaterThanOrEqual(-1e-12);
      }

      const picked = pickGoodLakeTargetJoint(obs, cands);
      expect(picked).not.toBeNull();
      expect(cands).toContain(picked);
    });

    it('hard-filters worlds inconsistent with a known blue lake declaration (藍方不說謊)', () => {
      // Holder is p8 (loyal), earlier p10 (who is on a clean quest) laked p4 as evil.
      // Any world where p10 is good MUST have p4 evil.
      const obs = makeObs({
        myPlayerId: 'p8',
        myRole: 'loyal',
        currentRound: 3,
        questResults: ['success', 'fail', 'success'],
        questHistory: [
          { round: 1, team: ['p1', 'p2', 'p3'], failCount: 0, result: 'success' },
          { round: 2, team: ['p4', 'p5', 'p6', 'p7'], failCount: 1, result: 'fail' },
          { round: 3, team: ['p1', 'p2', 'p3', 'p10'], failCount: 0, result: 'success' },
        ],
        lakeHistory: [
          { round: 2, holderId: 'p10', targetId: 'p4', declaredResult: 'evil' },
        ],
      });
      const joint = analyzeGoodLakeJoint(obs, ['p4', 'p5', 'p6', 'p9']);
      expect(joint).not.toBeNull();
      expect(joint!.droppedLakes).toBe(false);
      const p4Score = joint!.candidates.find((c) => c.id === 'p4')!;
      expect(p4Score.pEvil).toBeGreaterThan(0.5);
    });
  });

  describe('A2: Info decay schedule & IDS proposal scoring', () => {
    it('enforces zero exploration at match point and R4/R5, and decays R1 -> R2 -> R3 -> forced', () => {
      expect(infoWeightSchedule(1.0, 1, 0, 0, 0)).toBe(1.0);
      expect(infoWeightSchedule(1.0, 2, 0, 1, 0)).toBe(0.75);
      expect(infoWeightSchedule(1.0, 1, 4, 0, 0)).toBe(0.2);
      expect(infoWeightSchedule(1.0, 3, 0, 1, 1)).toBe(0.4);
      expect(infoWeightSchedule(1.0, 3, 0, 2, 0)).toBe(0); // blue match point
      expect(infoWeightSchedule(1.0, 3, 0, 0, 2)).toBe(0); // red match point
      expect(infoWeightSchedule(1.0, 4, 0, 1, 1)).toBe(0); // R4+
    });

    it('zeroes out EIG on gratuitous exact-copy while preserving reuse of succeeded team', () => {
      expect(effectivePublicEig(0.6, 0.2, true, false)).toBe(0);
      expect(effectivePublicEig(0.6, 0.2, true, true)).toBeCloseTo(0.8, 6);
      expect(effectivePublicEig(0.6, 0.2, false, false)).toBeCloseTo(0.8, 6);
    });

    it('ranks high-EIG low-regret team above high-exposure/low-info team in IDS mode while rejecting high-regret dirty teams', () => {
      const cfg = {
        ...DEFAULT_UNIFIED_UTILITY_CONFIG,
        mode: UNIFIED_MODE_TEAM,
        expWeight: 0.1,
        infoWeight: 0.3,
        idsMode: 1 as const,
      };
      const scored = scoreProposalsUnified(
        [
          { team: ['p1', 'p2', 'p3'], evMission: 0.80, costExposure: 0.5, eigPublic: 0.05 }, // high EV but exposes + low info
          { team: ['p1', 'p4', 'p5'], evMission: 0.77, costExposure: 0.0, eigPublic: 0.80 }, // tiny regret (0.03), high info
          { team: ['p1', 'p4', 'p6'], evMission: 0.77, costExposure: 0.0, eigPublic: 0.10 }, // same regret (0.03), low info
          { team: ['p6', 'p7', 'p8'], evMission: 0.50, costExposure: 0.0, eigPublic: 1.50 }, // huge regret (0.30 > 0.08) -> blocked
        ],
        cfg,
        { role: 'merlin', round: 1, failCount: 0, blueWins: 0, redWins: 0 },
      );

      expect(scored[0].usedIds).toBe(true);
      expect(scored[1].utility).toBeGreaterThan(scored[0].utility);
      expect(scored[1].utility).toBeGreaterThan(scored[2].utility);
      expect(scored[3].utility).toBe(-Infinity);
    });

    it('falls back to linear zero-exploration utility on match point even when idsMode=1', () => {
      const cfg = {
        ...DEFAULT_UNIFIED_UTILITY_CONFIG,
        mode: UNIFIED_MODE_TEAM,
        expWeight: 0.0,
        infoWeight: 0.5,
        idsMode: 1 as const,
      };
      const scored = scoreProposalsUnified(
        [
          { team: ['p1', 'p2', 'p3'], evMission: 0.80, costExposure: 0, eigPublic: 0.0 },
          { team: ['p1', 'p4', 'p5'], evMission: 0.77, costExposure: 0, eigPublic: 1.0 },
        ],
        cfg,
        { role: 'loyal', round: 3, failCount: 0, blueWins: 2, redWins: 1 },
      );
      expect(scored[0].usedIds).toBe(false);
      expect(scored[0].utility).toBe(0.80);
      expect(scored[1].utility).toBe(0.77);
    });
    it('does NOT degenerate to pure EV argmax for loyal servants in IDS mode (#517 δ_floor)', () => {
      const cfg = {
        ...DEFAULT_UNIFIED_UTILITY_CONFIG,
        mode: UNIFIED_MODE_TEAM,
        expWeight: 0,
        infoWeight: 0.3,
        idsMode: 1 as const,
      };
      const scored = scoreProposalsUnified(
        [
          { team: ['p1', 'p2', 'p3'], evMission: 0.80, costExposure: 0, eigPublic: 0.05 },
          { team: ['p1', 'p4', 'p5'], evMission: 0.79, costExposure: 0, eigPublic: 0.90 },
        ],
        cfg,
        { role: 'loyal', round: 1, failCount: 0, blueWins: 0, redWins: 0 },
      );
      expect(scored[0].usedIds).toBe(true);
      expect(scored[1].utility).toBeGreaterThan(scored[0].utility);
      const picked = pickProposalUnified(scored, cfg, 'loyal', 'p1', 'r1-state');
      expect(picked).toEqual(['p1', 'p4', 'p5']);
    });

    it('breaks utility ties in favor of higher eigPublic via pickProposalUnified', () => {
      const cfg = { ...DEFAULT_UNIFIED_UTILITY_CONFIG, mode: UNIFIED_MODE_TEAM };
      const picked = pickProposalUnified(
        [
          { team: ['p1', 'p2', 'p3'], utility: 0.75, regret: 0, eigPublic: 0.1, idsRatio: null, usedIds: false },
          { team: ['p1', 'p4', 'p5'], utility: 0.75, regret: 0, eigPublic: 0.9, idsRatio: null, usedIds: false },
        ],
        cfg,
        'loyal',
        'p1',
        'tie-state',
      );
      expect(picked).toEqual(['p1', 'p4', 'p5']);
    });

    it('applies Tier-M (0家) 1.10 multiplier after lake only when no other seat has an untainted success cover (#517)', () => {
      const obsTainted = makeObs({
        myPlayerId: 'p10',
        myRole: 'merlin',
        questHistory: [
          { round: 1, team: ['p1', 'p2', 'p3'], failCount: 0, result: 'success' },
          { round: 2, team: ['p1', 'p2', 'p3', 'p4'], failCount: 1, result: 'fail' },
        ],
        lakeHistory: [{ round: 2, holderId: 'p10', targetId: 'p4', declaredResult: 'good' }],
      });
      expect(merlinExposureMultiplier(obsTainted).total).toBeCloseTo(1.15 * 1.1, 6);

      const obsCleanCover = makeObs({
        myPlayerId: 'p10',
        myRole: 'merlin',
        questHistory: [
          { round: 1, team: ['p1', 'p2', 'p3'], failCount: 0, result: 'success' },
          { round: 2, team: ['p4', 'p5', 'p6', 'p7'], failCount: 1, result: 'fail' },
        ],
        lakeHistory: [{ round: 2, holderId: 'p10', targetId: 'p4', declaredResult: 'good' }],
      });
      expect(merlinExposureMultiplier(obsCleanCover).total).toBeCloseTo(1.15, 6);
    });

  });
});
