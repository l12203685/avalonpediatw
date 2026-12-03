/**
 * 第 96 回合（Round96.ts、belief/bite96.ts）：鐵咬（含 3＋1 續派）的讀法、自己視角的穩健挑隊、傳達自己看法的挑隊。
 * 只有座位（0 = 10家）；站長 12/03 的例子是匿名重建的局面（159 成功、1590 一張失敗、湖 0→4 好）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { bite96, biteLog96 } from './belief/bite96';
import { listenerShare96, ownViewRiskTeam96, publicClean96, signalGap96, signalTeam96, softenedOptions96 } from './Round96';

// 0 刺客、7 莫甘娜、8 莫德雷得、6 奧伯倫、4 派西、3 梅林（刺娜德奧派梅 = 078643）
const ROLES = '078643';
const REC = ['134', '245', '356', '467', '159', 'ooo', '6789', '7890', '8901', '1590 23+', 'ooox', '0>4 o', '0234'];
const P = (s: string): string => `P${s === '0' ? 10 : s}`;
const team = (t: string): string[] => [...t].map(P);
function obsAt(record: string[], ask: ScenarioAsk) {
  return observationOf(buildScenario({ id: 'r96', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture));
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const ALLOW = (): boolean => true;

describe('round 96 knobs', () => {
  it('default off and parse', () => {
    for (const k of ['biteRead96', 'ownViewRisk96', 'ownViewRiskMode96', 'signal96'] as const) expect(DEFAULT_AGENT_TUNING[k]).toBe(0);
    expect(parseTuningFlag('biteRead96')).toEqual({ biteRead96: 1 });
    expect(parseTuningFlag('biteRead96=0.5')).toEqual({ biteRead96: 0.5 });
    expect(parseTuningFlag('ownViewRisk96')).toEqual({ ownViewRisk96: 0.1 });
    expect(parseTuningFlag('ownViewRiskMode96=2')).toEqual({ ownViewRiskMode96: 2 });
    expect(parseTuningFlag('signal96=0.3')).toEqual({ signal96: 0.3 });
    expect(() => parseTuningFlag('ownViewRiskMode96=4')).toThrow();
    expect(() => parseTuningFlag('ownViewRisk96=1.5')).toThrow();
    expect(() => parseTuningFlag('signal96=-1')).toThrow();
  });
});

describe('鐵咬 pattern', () => {
  const quests = [
    { round: 1, team: team('159'), result: 'success' as const, failCount: 0 },
    { round: 2, team: team('1590'), result: 'fail' as const, failCount: 1 },
  ];
  it("the owner's example: 1 keeps 159 and drops 0 → a 3+1 bite on 0, 1 on the failed team", () => {
    expect(bite96(quests, { round: 3, attempt: 2, leader: P('1'), team: team('1594') })).toEqual({ bitten: [P('0')], plus31: true, leaderOn: true });
  });
  it('a plain bite (kept core never passed) and non-bites', () => {
    expect(bite96(quests, { round: 3, attempt: 1, leader: P('2'), team: team('1502') })).toEqual({ bitten: [P('9')], plus31: false, leaderOn: false });
    expect(bite96(quests, { round: 3, attempt: 1, leader: P('2'), team: team('1590') })).toBeNull();
    expect(bite96(quests, { round: 3, attempt: 1, leader: P('2'), team: team('1234') })).toBeNull();
    // the leader drops himself: not read as a bite
    expect(bite96(quests, { round: 3, attempt: 1, leader: P('0'), team: team('1592') })).toBeNull();
    // forced fifth proposal: not read
    expect(bite96(quests, { round: 3, attempt: 5, leader: P('1'), team: team('1594') })).toBeNull();
  });
  it('the human table: a blue leader bites a red more than a blue; on the failed team more than off it', () => {
    expect(biteLog96(false, true, true, false)).toBeGreaterThan(biteLog96(false, false, true, false));
    expect(biteLog96(false, true, true, false)).toBeGreaterThan(biteLog96(false, true, false, false));
    expect(biteLog96(true, true, false, true)).toBeGreaterThan(biteLog96(true, false, false, true));
  });
});

describe('biteRead96 belief', () => {
  it("after 1 proposes 159+4, the next leader (2, loyal) reads 0 redder with the knob on; off = the same posterior", () => {
    const obs = obsAt([...REC, '1594'], { kind: 'team', seat: '2' });
    const off = bayesRedShare(obs, bayesOptionsOf(T({})));
    const zero = bayesRedShare(obs, bayesOptionsOf(T({ biteRead96: 0 })));
    const on = bayesRedShare(obs, bayesOptionsOf(T({ biteRead96: 1 })));
    expect([...zero]).toEqual([...off]);
    expect(on.get(P('0'))!).toBeGreaterThan(off.get(P('0'))!);
    expect(on.get(P('1'))!).toBeLessThan(off.get(P('1'))!);
  });
  it('a red seat reads nothing new (red frozen)', () => {
    const obs = obsAt([...REC, '1594'], { kind: 'team', seat: '2' });
    const red = { ...obs, myPlayerId: P('7'), myRole: 'morgana', myTeam: 'evil', seatTeam: 'evil', knownEvils: [P('0'), P('8')] } as typeof obs;
    expect([...bayesRedShare(red, bayesOptionsOf(T({ biteRead96: 1 })))]).toEqual([...bayesRedShare(red, bayesOptionsOf(T({})))]);
  });
});

describe('ownViewRisk96 / signal96', () => {
  const obs = obsAt(REC, { kind: 'team', seat: '1' });
  const act = { type: 'team_select' as const, teamIds: team('1590') };
  it('off → the same action object', () => {
    expect(ownViewRiskTeam96(T({}), obs, act, ALLOW)).toBe(act);
    expect(ownViewRiskTeam96(T({ ownViewRisk96: 0.2 }), obs, act, ALLOW)).toBe(act); // mode 0
    expect(signalTeam96(T({}), obs, act, ALLOW)).toBe(act);
  });
  it('on → a team of the same size with the leader, never one the gates bar', () => {
    for (const mode of [1, 2, 3]) {
      const allowed = (t: readonly string[]): boolean => !t.includes(P('0'));
      const out = ownViewRiskTeam96(T({ ownViewRisk96: 0.5, ownViewRiskMode96: mode }), obs, act, allowed);
      const t = out.type === 'team_select' ? out.teamIds : [];
      expect(t).toHaveLength(4);
      expect(t).toContain(P('1'));
      expect(t).not.toContain(P('0'));
    }
    const s = signalTeam96(T({ signal96: 1 }), obs, act, (t) => !t.includes(P('0')));
    const st = s.type === 'team_select' ? s.teamIds : [];
    expect(st).toHaveLength(4);
    expect(st).not.toContain(P('0'));
  });
  it('Merlin and red leaders are untouched', () => {
    const merlin = { ...obs, myPlayerId: P('3'), myRole: 'merlin' } as typeof obs;
    const a3 = { type: 'team_select' as const, teamIds: team('3159') };
    expect(ownViewRiskTeam96(T({ ownViewRisk96: 0.5, ownViewRiskMode96: 1 }), merlin, a3, ALLOW)).toBe(a3);
    expect(signalTeam96(T({ signal96: 1 }), merlin, a3, ALLOW)).toBe(a3);
  });
  it('helpers: the public-only view, the softened options, the listener', () => {
    const opts = bayesOptionsOf(T({}));
    const pc = publicClean96(obs, opts, 1);
    expect(pc).not.toBeNull();
    expect(pc!(team('1594'))).toBeGreaterThan(pc!(team('1590')));
    const soft = softenedOptions96(opts);
    expect(soft.voteTemper).toBeLessThanOrEqual(0.5);
    const own = bayesRedShare(obs, opts);
    const g1 = signalGap96(obs, own, listenerShare96(obs, opts, team('1594')));
    expect(Number.isFinite(g1)).toBe(true);
  });
});
