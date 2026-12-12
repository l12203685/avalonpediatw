// Wave 0（#473）：Round96.ts 刪掉之後，原本 Round96.test.ts 裡測「還在用的功能」的部分搬到這裡（內容照原樣，只拿掉被刪的模組）。
/**
 * 第 96 回合（Round96.ts、belief/bite96.ts）：鐵咬（含 3＋1 續派）的讀法、自己視角的穩健挑隊、傳達自己看法的挑隊。
 * 只有座位（0 = 10家）；站長 12/03 的例子是匿名重建的局面（159 成功、1590 一張失敗、湖 0→4 好）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { bite96, biteLog96 } from './belief/bite96';


// 0 刺客、7 莫甘娜、8 莫德雷得、6 奧伯倫、4 派西、3 梅林（刺娜德奧派梅 = 078643）
const ROLES = '078643';
const REC = ['134', '245', '356', '467', '159', 'ooo', '6789', '7890', '8901', '1590 23+', 'ooox', '0>4 o', '0234'];
const P = (s: string): string => `P${s === '0' ? 10 : s}`;
const team = (t: string): string[] => [...t].map(P);
function obsAt(record: string[], ask: ScenarioAsk) {
  return observationOf(buildScenario({ id: 'r96', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture));
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });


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


