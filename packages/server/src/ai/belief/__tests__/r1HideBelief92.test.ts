import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_TUNING,
  LEGACY_AGENT_TUNING,
  parseTuningFlag,
  type AgentTuning,
} from '../../AgentTuning';
import { bayesOptionsOf, bayesRedShare, bayesTeamClean } from '../BayesBelief';
import { HeuristicAgent } from '../../HeuristicAgent';
import { ForwardAgent } from '../../forward/ForwardAgent';
import type { PlayerObservation } from '../../types';

const ids = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const votes = (yes: readonly string[]): Record<string, boolean> =>
  Object.fromEntries(ids.map((id) => [id, yes.includes(id)]));

const r1 = ['P1', 'P2', 'P5'];
const r2 = ['P1', 'P2', 'P5', 'P10'];

function makeR3Obs(
  role: 'loyal' | 'merlin' | 'assassin',
  knownEvils: string[],
  r1FailCount = 0,
): PlayerObservation {
  const isEvil = role === 'assassin';
  return {
    myPlayerId: 'P3',
    myRole: role,
    myTeam: isEvil ? 'evil' : 'good',
    seatTeam: isEvil ? 'evil' : 'good',
    playerCount: 10,
    allPlayerIds: ids,
    knownEvils,
    currentRound: 3,
    currentLeader: 'P3',
    failCount: 0,
    questResults: [r1FailCount > 0 ? 'fail' : 'success', 'fail'],
    gamePhase: 'team_select',
    voteHistory: [
      { round: 1, attempt: 5, leader: 'P5', team: r1, approved: true, votes: votes(ids) },
      { round: 2, attempt: 5, leader: 'P10', team: r2, approved: true, votes: votes(ids) },
    ],
    questHistory: [
      { round: 1, team: r1, result: r1FailCount > 0 ? 'fail' : 'success', failCount: r1FailCount },
      { round: 2, team: r2, result: 'fail', failCount: 1 },
    ],
    proposedTeam: [],
    myLakeResults: [],
    lakeHistory: [],
  } as PlayerObservation;
}

describe('r1HideBelief92 (Bayesian R1 hidden-red likelihood floor)', () => {
  it('defaults to 0 in DEFAULT and LEGACY tunings and parses flags safely', () => {
    expect(DEFAULT_AGENT_TUNING.r1HideBelief92).toBe(0);
    expect(LEGACY_AGENT_TUNING.r1HideBelief92).toBe(0);
    expect(parseTuningFlag('r1HideBelief92')).toEqual({ r1HideBelief92: 0.65 });
    expect(parseTuningFlag('r1HideBelief92=0.8')).toEqual({ r1HideBelief92: 0.8 });
    expect(parseTuningFlag('r1HideBelief92=0')).toEqual({ r1HideBelief92: 0 });
    expect(() => parseTuningFlag('r1HideBelief92=1.5')).toThrow();
    expect(() => parseTuningFlag('r1HideBelief92=-0.1')).toThrow();
  });

  it('reduces over-blaming 0家 and lowers 3+1 clean probability for blue seats after R1=blue, R2=(R1+0家)=red', () => {
    const obs = makeR3Obs('loyal', []);
    const baseOpts = bayesOptionsOf(DEFAULT_AGENT_TUNING);
    const fixOpts = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, r1HideBelief92: 0.65 });

    const baseShare = bayesRedShare(obs, baseOpts);
    const fixShare = bayesRedShare(obs, fixOpts);

    // Baseline heavily blames 0家 (P10) and underestimates R1 hidden reds
    expect(baseShare.get('P10')!).toBeGreaterThan(0.55);
    expect(fixShare.get('P10')!).toBeLessThan(baseShare.get('P10')! - 0.08);
    expect(fixShare.get('P1')!).toBeGreaterThan(baseShare.get('P1')! + 0.05);

    const base31 = bayesTeamClean(obs, ['P3', ...r1], baseOpts)!;
    const fix31 = bayesTeamClean(obs, ['P3', ...r1], fixOpts)!;
    expect(fix31).toBeLessThan(base31 - 0.12);
  });

  it('keeps red seats frozen and has no effect when R1 failed', () => {
    const baseOpts = bayesOptionsOf(DEFAULT_AGENT_TUNING);
    const fixOpts = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, r1HideBelief92: 0.65 });

    // Red seat frozen
    const redObs = makeR3Obs('assassin', ['P7', 'P8']);
    const redBase = bayesRedShare(redObs, baseOpts);
    const redFix = bayesRedShare(redObs, fixOpts);
    for (const id of ids) {
      expect(redFix.get(id)).toBeCloseTo(redBase.get(id)!, 9);
    }

    // R1 failed -> untouched
    const r1FailObs = makeR3Obs('loyal', [], 1);
    const failBase = bayesRedShare(r1FailObs, baseOpts);
    const failFix = bayesRedShare(r1FailObs, fixOpts);
    for (const id of ids) {
      expect(failFix.get(id)).toBeCloseTo(failBase.get(id)!, 9);
    }
  });

  it('Merlin with no-thumb 0家: drops visible R1 thumb and lowers over-attribution to 0家 when Mordred is in R2', () => {
    const baseOpts = bayesOptionsOf(DEFAULT_AGENT_TUNING);
    const fixOpts = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, r1HideBelief92: 0.65 });

    // Case A: R1 contains visible red P5, 0家 (P10) has no thumb -> Merlin never proposes 3+1 with P5
    const obsA = makeR3Obs('merlin', ['P5', 'P7', 'P8']);
    const runMerlin = (tuning: AgentTuning, obs: PlayerObservation): string[] => {
      const base = new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning);
      base.onGameStart({ ...obs, currentRound: 1, questResults: [], questHistory: [], voteHistory: [] } as PlayerObservation);
      const d = new ForwardAgent(obs.myPlayerId, base).decide(obs);
      return d.action.type === 'team_select' ? d.action.teamIds : [];
    };
    const teamA = runMerlin(DEFAULT_AGENT_TUNING, obsA);
    expect(teamA).not.toContain('P5');

    // Case B: Neither R1 nor 0家 has a thumb (Mordred is in R2) -> r1HideBelief92 lowers Merlin's P(0家=Mordred)
    const obsB = makeR3Obs('merlin', ['P6', 'P7', 'P8']);
    const shareBaseB = bayesRedShare(obsB, baseOpts);
    const shareFixB = bayesRedShare(obsB, fixOpts);
    expect(shareBaseB.get('P10')!).toBeGreaterThan(0.55);
    expect(shareFixB.get('P10')!).toBeLessThan(0.45);
  });
});
