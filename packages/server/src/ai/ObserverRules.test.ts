/**
 * 表壞認定規則（`ObserverRules.ts`；站長 2026-11-30）：只有座位的局面。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { ForwardAgent } from './forward/ForwardAgent';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { buildPublicCertainty } from './belief/Certainty';
import {
  enforceObserverRules, exposedRed, observerFixTeam, observerFixVote, observerLakeBreach, observerLakeTargets, observerTeamBreach, observerVoteBreach, redWinVoteExempt,
} from './ObserverRules';
import type { ResidualWeights } from '../arena/residual';
import { KnightAgent } from '../arena/knightAgent';
import { buildReplayObservation, seatId } from './benchmark/replayObservation';
import { withSeededRandom } from './benchmark/agreement';

function obsOf(roles: string, record: string[], ask: ScenarioAsk) {
  return observationOf(buildScenario({ id: 't', cls: 'x', title: 't', source: 's', roles, record, ask, expect: [] } as ScenarioFixture));
}
const sorted = (t: readonly string[]): string[] => [...t].sort();
const R1 = ['123', '234', '345', '456', '589', 'oox']; // 589 一張失敗
const X589 = ['P5', 'P8', 'P9'];

describe('表壞認定規則 — proposals', () => {
  it('after 1-5 589 oox: 589 + anyone is publicly must-fail in a one-fail round; the red leader\'s proposal is repaired', () => {
    const obs = obsOf('659078', R1, { kind: 'team', seat: '6' });
    expect(observerTeamBreach(obs, [...X589, 'P6'])).toBe('OBS-T');
    expect(observerTeamBreach(obs, ['P5', 'P8', 'P6', 'P1'])).toBeNull();
    const fixed = observerFixTeam(obs, [...X589, 'P6']);
    expect(X589.every((id) => fixed.includes(id))).toBe(false);
    expect(fixed).toContain('P6');
    expect(fixed).toHaveLength(4);
  });

  it('R4 needs two fails: 589 + two others is not must-fail', () => {
    const rec = [...R1, '1234 5+ 0+', 'oooo', '1234 5+ 0+', 'oooo'];
    const obs = obsOf('659078', rec, { kind: 'team' });
    expect(obs.currentRound).toBe(4);
    expect(buildPublicCertainty(obs).failsRequired(4)).toBe(2);
    expect(observerTeamBreach(obs, [...X589, 'P1', 'P2'])).toBeNull();
  });

  it('the forced fifth proposal is never touched (A0 / 尾家故意表壞)', () => {
    const obs = { ...obsOf('659078', R1, { kind: 'team', seat: '6' }), failCount: 4 };
    expect(observerFixTeam(obs, [...X589, 'P6'])).toEqual([...X589, 'P6']);
  });

  it('a seat already publicly proven red is exempt; an unexposed red is not', () => {
    // 第 1 局 560 三張失敗：5、6、0 公開確定是紅。第 2 局 6 家當隊長。
    const obs = obsOf('560789', ['123', '234', '345', '456', '560', 'xxx'], { kind: 'team', seat: '6' });
    expect(exposedRed(obs)).toBe(true);
    const mf = ['P6', 'P5', 'P1', 'P2'];
    expect(observerTeamBreach(obs, mf)).not.toBeNull();
    expect(observerFixTeam(obs, mf)).toEqual(mf);
    const unexposed = obsOf('659078', R1, { kind: 'team', seat: '6' });
    expect(exposedRed(unexposed)).toBe(false);
  });
});

describe('表壞認定規則 — votes', () => {
  it('589 + x: everyone rejects, the on-team blue and Merlin included (R2 normal votes and 正常票內白 do not apply)', () => {
    for (const seat of ['1', '8', '5', '6', '7']) {
      const obs = obsOf('659078', R1, { kind: 'vote', seat, team: '1589' });
      expect(observerVoteBreach(obs, obs.myPlayerId, obs.proposedTeam)).toBe('OBS-V');
      expect(observerFixVote(obs, true)).toBe(false);
    }
  });

  it('the full engine with the baseline (saveTime91 = 1 since round 91) still black-balls 589 + x, on-team blue included', () => {
    expect(DEFAULT_AGENT_TUNING.saveTime91).toBe(1);
    const built = buildScenario({ id: 't', cls: 'x', title: 't', source: 's', roles: '659078', record: R1, ask: { kind: 'vote', seat: '1', team: '1589' }, expect: [] } as ScenarioFixture);
    const obs = observationOf(built);
    const base = new HeuristicAgent(seatId(1), undefined, undefined, { ...DEFAULT_AGENT_TUNING });
    base.onGameStart(buildReplayObservation(built.game, 1, { kind: 'team_select', proposal: 0 }));
    const a = withSeededRandom('sb-save', () => new ForwardAgent(seatId(1), base).decide(obs).action);
    expect(a).toEqual({ type: 'team_vote', vote: false });
  });

  it('an exposed red may approve a must-fail team', () => {
    const obs = obsOf('560789', ['123', '234', '345', '456', '560', 'xxx'], { kind: 'vote', seat: '5', team: '1256' });
    expect(observerVoteBreach(obs, obs.myPlayerId, obs.proposedTeam)).toBe('OBS-V');
    expect(observerFixVote(obs, true)).toBe(true);
  });

  it('OBS-P3 / OBS-L1: approving a one-fail team holding your accuser / your own declared red', () => {
    const rec = ['123', '234', '345', '456', '567', 'oox', '6789', '7890', '1890', '1290', '1678 5+ 0+', 'oooo', '0>6 x'];
    const accused = obsOf('678951', rec, { kind: 'vote', seat: '6', team: '1230' });
    expect(observerVoteBreach(accused, 'P6', ['P1', 'P2', 'P3', 'P10'])).toBe('OBS-P3');
    const holder = obsOf('678951', rec, { kind: 'vote', seat: '0', team: '1236' });
    expect(observerVoteBreach(holder, 'P10', ['P1', 'P2', 'P3', 'P6'])).toBe('OBS-L1');
  });
});

describe('表壞認定規則 — 紅方兩敗、通過就贏的例外（站長 2026-11-30「可以加這個例外」）', () => {
  // 第 1 局 589 一張失敗、第 2 局 5678 一張失敗：紅方兩敗；第 3 局有人派 1589（589 公開至少一紅 → 公開必敗，通過就是紅方第三敗）。
  const R2 = [...R1, '6789', '7890', '1890', '1290', '5678', 'ooox'];
  it('a red voter (not publicly proven red) may approve: the exception fires; blue, Merlin and Percival still black-ball', () => {
    for (const seat of ['6', '5']) {
      const obs = obsOf('659078', R2, { kind: 'vote', seat, team: '1589' });
      expect(exposedRed(obs)).toBe(false);
      expect(observerVoteBreach(obs, obs.myPlayerId, obs.proposedTeam)).toBe('OBS-V');
      expect(redWinVoteExempt(obs, obs.proposedTeam)).toBe(true);
      expect(observerFixVote(obs, true)).toBe(true);
    }
    for (const seat of ['1', '8', '7', '2']) { // 忠臣 1、梅林 8、派西 7、忠臣 2
      const obs = obsOf('659078', R2, { kind: 'vote', seat, team: '1589' });
      expect(redWinVoteExempt(obs, obs.proposedTeam)).toBe(false);
      expect(observerFixVote(obs, true)).toBe(false);
    }
  });

  it('not at red ≤ 1 fail: the red voter still black-balls 589 + x', () => {
    const obs = obsOf('659078', R1, { kind: 'vote', seat: '6', team: '1589' });
    expect(redWinVoteExempt(obs, obs.proposedTeam)).toBe(false);
    expect(observerFixVote(obs, true)).toBe(false);
  });

  it('the same final step the AI騎士 residual / mood paths use (enforceObserverRules): red approve kept, blue approve turned into a reject', () => {
    const red = obsOf('659078', R2, { kind: 'vote', seat: '6', team: '1589' });
    expect(enforceObserverRules(red, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: true });
    const blue = obsOf('659078', R2, { kind: 'vote', seat: '2', team: '1589' });
    expect(enforceObserverRules(blue, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: false });
  });

  it('only a publicly must-fail team: a team that may pass is not covered', () => {
    const obs = obsOf('659078', R2, { kind: 'vote', seat: '6', team: '1234' });
    expect(redWinVoteExempt(obs, obs.proposedTeam)).toBe(false);
  });
});

describe('表壞認定規則 — lake', () => {
  const SB = ['123', '234', '345', '456', '560', 'xxx', '6789', '7890', '1890', '1290', '1278', 'ooox'];
  it('never a publicly proven red; a publicly proven good only as 還湖', () => {
    const obs = obsOf('560789', [...SB, '0>7 o', '1234 5+ 0+', 'oooo'], { kind: 'lakeTarget' });
    expect(observerLakeBreach(obs, obs.myPlayerId, 'P5')).toBe('OBS-LR');
    expect(observerLakeBreach(obs, obs.myPlayerId, 'P1')).toBe('OBS-LG');
    // 9 家也公開確定是好：5、6、0 三紅，第 2 局 1278 一張失敗、1、2 是好 → 第四個紅在 7、8 裡。
    expect(observerLakeTargets(obs, ['P1', 'P5', 'P8', 'P9'])).toEqual(['P8']);
    const ret = obsOf('678951', ['123', '234', '345', '456', '567', 'oox', '6789', '7890', '1890', '1290', '5678', 'ooxx', '0>6 x', '1234', '1234', '1235', '1245', '1234', 'oooo'], { kind: 'lakeTarget' });
    expect(observerLakeBreach(ret, ret.myPlayerId, 'P1')).toBeNull();
  });
});

describe('表壞認定規則 — AI騎士 residual layer', () => {
  it('a red residual swap to 589 + x is repaired; a red residual approve of 1589 becomes a reject', () => {
    const team = obsOf('659078', R1, { kind: 'team', seat: '6' });
    expect(enforceObserverRules(team, { type: 'team_select', teamIds: ['P6', ...X589] }).type).toBe('team_select');
    const a = enforceObserverRules(team, { type: 'team_select', teamIds: ['P6', ...X589] });
    expect(a.type === 'team_select' && X589.every((id) => a.teamIds.includes(id))).toBe(false);
    const vote = obsOf('659078', R1, { kind: 'vote', seat: '5', team: '1589' });
    const built = buildScenario({ id: 't', cls: 'x', title: 't', source: 's', roles: '659078', record: R1, ask: { kind: 'vote', seat: '5', team: '1589' }, expect: [] } as ScenarioFixture);
    const APPROVE: ResidualWeights = { version: 1, vote: { red_on: { bias: 20 } } } as ResidualWeights;
    const k = new KnightAgent(seatId(5), { ...DEFAULT_AGENT_TUNING }, APPROVE);
    k.onGameStart(buildReplayObservation(built.game, 5, { kind: 'team_select', proposal: 0 }));
    const v = withSeededRandom('sb-knight', () => k.act(vote));
    expect(sorted([v.type])).toEqual(['team_vote']);
    expect(v.type === 'team_vote' && v.vote).toBe(false);
  });
});
