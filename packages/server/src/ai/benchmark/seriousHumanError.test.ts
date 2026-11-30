import { describe, expect, it } from 'vitest';
import { buildScenario, observationOf, type ScenarioFixture } from '../scenarios/scenarioSuite';
import { SERIOUS_HUMAN_ERROR_TEXT, seriousHumanError } from '../ObserverRules';
import { hasSeriousHumanError } from './seriousHumanError';
import { explainTeamVote } from '../explain';

const R1 = ['123', '234', '345', '456', '589', 'oox'];
const R2 = [...R1, '6789', '7890', '1890', '1290', '5678', 'ooox'];
const build = (record: string[], ask: ScenarioFixture['ask']) => buildScenario({ id: 't', cls: 'x', title: 't', source: 's', roles: '659078', record, ask, expect: [] } as ScenarioFixture);

describe('真人嚴重失誤（站長 2026-11-30）', () => {
  it('red two fails + a publicly must-fail non-forced team by a not-proven-red leader → flagged; red one fail → not', () => {
    const two = observationOf(build(R2, { kind: 'vote', seat: '1', team: '1589' }));
    expect(seriousHumanError(two, two.proposedTeam)).toBe(true);
    expect(explainTeamVote(two, false).reason).toContain(SERIOUS_HUMAN_ERROR_TEXT);
    const one = observationOf(build(R1, { kind: 'vote', seat: '1', team: '1589' }));
    expect(seriousHumanError(one, one.proposedTeam)).toBe(false);
    expect(explainTeamVote(one, false).reason).not.toContain(SERIOUS_HUMAN_ERROR_TEXT);
  });

  it('whole-game detector: a game holding such a proposal', () => {
    // 第 3 局第 1 次有人派 1589（被否決），第 2 次 1234 出任務：這一局有嚴重失誤的提議，但沒出任務。
    const g = build([...R2, '1589', '1234 5+ 0+', 'oooo'], { kind: 'team' }).game;
    expect(hasSeriousHumanError(g)).toBe(true);
    expect(hasSeriousHumanError(g, true)).toBe(false);
    expect(hasSeriousHumanError(build([...R1, '1234 5+ 0+', 'oooo'], { kind: 'team' }).game)).toBe(false);
  });
});
