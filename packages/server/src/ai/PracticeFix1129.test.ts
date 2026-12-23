/**
 * `practiceFix1129`（PracticeFix1129.ts）：練習局 2026-11-29 引擎那一半的兩個基本錯誤，只有座位。
 *   位元 1：派西第 4 局第 5 次照派 1、4、5、8（兩根拇指都在上面、一定有紅）＋自己 → 不照派；
 *   位元 2：派西第一湖（1570 一張失敗、讀成梅林的 1 家在隊上）→ 湖 1 家。
 * 關掉（0）回到原本的決定（照派 14580、湖 7 家）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { ForwardAgent } from './forward/ForwardAgent';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { buildReplayObservation, seatId } from './benchmark/replayObservation';
import { withSeededRandom } from './benchmark/agreement';
import { explainLakeTarget, explainSnapshot } from './explain';
import { PERCIVAL_LAKE_MARGIN, percivalThumbLake1129, reuseHidesRed1129 } from './PracticeFix1129';

const ROLES = '754601'; // 1 梅林、4 莫德雷德、5 莫甘娜、6 奧伯倫、7 刺客、0 派西維爾
const R1 = ['134', '278', '139', '147', '157', 'ooo'];
const R2 = ['1567', '1257', '1578', '1579', '1570', 'ooox'];
const R3 = ['1248', '1248', '1358', '1458', '1458', 'oooo'];
const R4 = ['15678 1- 4+', '14578 1-', '14578 1- 2+', '14589 1- 7+'];

function setup(record: string[], ask: ScenarioAsk, tuning: AgentTuning) {
  const built = buildScenario({ id: 'pg1129', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture);
  const obs = observationOf(built);
  const base = new HeuristicAgent(seatId(built.seat), undefined, undefined, tuning);
  base.onGameStart(buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 }));
  return { obs, base, fwd: new ForwardAgent(seatId(built.seat), base) };
}

const ON: AgentTuning = { ...DEFAULT_AGENT_TUNING };
// 共識層（PR #410，藍方位元預設開）會換掉這一隊；「關」量的是練習局原本的派法，所以共識層也關
const OFF: AgentTuning = { ...DEFAULT_AGENT_TUNING, practiceFix1129: 0, consensusLayerRB: 0 };
const sorted = (ids: readonly string[]): string[] => [...ids].sort();

describe('practiceFix1129 bit 1 — no re-proposal of a successful team the leader proves held a red', () => {
  const record = [...R1, ...R2, '0>7 x', ...R3, '7>5 o', ...R4];

  it('the default is on (3)', () => {
    expect(DEFAULT_AGENT_TUNING.practiceFix1129).toBe(3);
  });

  it('Percival: 1458 held both thumbs (exactly one red) → barred; the forced team leaves 5 and 7 off', () => {
    const { obs, fwd } = setup(record, { kind: 'team', seat: '0' }, ON);
    expect(reuseHidesRed1129(ON, obs, ['P1', 'P4', 'P5', 'P8'])).toBe(true);
    const a = withSeededRandom('pg1129-r4', () => fwd.decide(obs).action);
    const team = a.type === 'team_select' ? a.teamIds : [];
    expect(team).toHaveLength(5);
    expect(team).not.toContain('P5');
    expect(team).not.toContain('P7');
  });

  it('off: the old re-proposal 1, 4, 5, 8, 0 (the practice game)', () => {
    const { obs, fwd } = setup(record, { kind: 'team', seat: '0' }, OFF);
    expect(reuseHidesRed1129(OFF, obs, ['P1', 'P4', 'P5', 'P8'])).toBe(false);
    const a = withSeededRandom('pg1129-r4', () => fwd.decide(obs).action);
    expect(a.type === 'team_select' ? sorted(a.teamIds) : []).toEqual(sorted(['P1', 'P4', 'P5', 'P8', 'P10']));
  });

  it('a successful team the leader cannot prove red is still re-proposable (loyal 2 holds no thumbs)', () => {
    const { obs } = setup(record, { kind: 'team', seat: '0' }, ON);
    const loyal = { ...obs, myPlayerId: 'P2', myRole: 'loyal' as const, knownWizards: undefined, myLakeResults: [] };
    expect(reuseHidesRed1129(ON, loyal, ['P1', 'P4', 'P5', 'P8'])).toBe(false);
  });
});

describe('practiceFix1129 bit 2 — Percival lakes the thumb he reads as Merlin after it sat on a failed mission', () => {
  const record = [...R1, ...R2];
  const valid = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(seatId);

  it('1570 one fail, both thumbs on it, 1 read as Merlin → lake 1 (owner 11/29 ruling)', () => {
    const { obs, base } = setup(record, { kind: 'lakeTarget' }, ON);
    expect(percivalThumbLake1129(ON, obs, valid)).toBe('P1');
    expect(base.pickLakeTarget(obs, valid)).toBe('P1');
  });

  it('the shown reason says it was the thumb rule, not the common-information pick', () => {
    const { obs, base } = setup(record, { kind: 'lakeTarget' }, ON);
    expect(base.pickLakeTarget(obs, valid)).toBe('P1');
    const ex = explainLakeTarget(explainSnapshot(obs, base)!, 'P1', valid, ON);
    expect(ex.plain!.choice).toContain('兩根拇指裡它讀起來 1家 比較像梅林');
    expect(ex.plain!.choice).not.toContain('最能幫全場分清楚');
    expect(ex.rule ?? '').not.toContain('共同資訊極大化');
  });

  it('off: the old common-information pick was 7; `lakeValue` with its Percival bit alone already lakes 1', () => {
    const { obs, base } = setup(record, { kind: 'lakeTarget' }, { ...OFF, lakeValue: 0 });
    expect(percivalThumbLake1129(OFF, obs, valid)).toBeNull();
    expect(base.pickLakeTarget(obs, valid)).toBe('P7');
    expect(setup(record, { kind: 'lakeTarget' }, { ...OFF, lakeValue: 7 }).base.pickLakeTarget(obs, valid)).toBe('P1');
  });

  it('measured, not blanket: no failed mission / a thumb not offered / reads too close → no rule', () => {
    const { obs } = setup(record, { kind: 'lakeTarget' }, ON);
    const clean = { ...obs, questHistory: obs.questHistory.map((q) => ({ ...q, failCount: 0 })) };
    expect(percivalThumbLake1129(ON, clean, valid)).toBeNull();
    expect(percivalThumbLake1129(ON, obs, valid.filter((id) => id !== 'P5'))).toBeNull();
    expect(PERCIVAL_LAKE_MARGIN).toBeGreaterThan(0);
    expect(percivalThumbLake1129(ON, { ...obs, knownWizards: undefined }, valid)).toBeNull();
    // Percival only: the INV-PL2 loyal clone (same observation, role loyal, thumbs kept) does not use it (registered exemption).
    expect(percivalThumbLake1129(ON, { ...obs, myRole: 'loyal' }, valid)).toBeNull();
  });
});
