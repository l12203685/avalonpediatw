// Wave 0（#473）：BlueRound40.ts 刪掉之後，原本 BlueRound40.test.ts 裡測「還在用的功能」的部分搬到這裡（內容照原樣，只拿掉被刪的模組）。
/**
 * 優化迴圈第 40 回合・藍方：投票門檻分局面、分角色（`vote40*`）、派西在只有一根拇指的隊上的票（`percivalThumbVote40`）、
 * 讀法放進派西自己的後驗（`percivalRead39=1`）、持湖者宣告的份量（`beliefLakeCal40`）、宣告紅的持湖者第 3 局不上隊（`loyalLakePair` 位元 2／8）、
 * 梅林照忠臣整條流程的隊只從第 2 局起（`merlinPublicPipeline=3`）、湖的位元 4 拿掉照座位的同分排序。全部預設關。
 */
import { describe, expect, it } from 'vitest';
import type { PlayerObservation } from './types';
import { DEFAULT_AGENT_TUNING } from './AgentTuning';

import { merlinPublicPipelineOn } from './MerlinLoyalStyle';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { percivalRead39 } from './BlueRound39Percival';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const asObs = (o: object) => o as unknown as PlayerObservation;
const T = (over: object) => ({ ...DEFAULT_AGENT_TUNING, ...over });
const vote = (round: number, attempt: number, leader: string, team: string[], yes: string[]) => ({
  round, attempt, leader, team, approved: yes.length > 5, votes: Object.fromEntries(IDS.map((id) => [id, yes.includes(id)])),
});
const base = {
  myPlayerId: 'P10', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [], evilCount: 4,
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
  vote(2, 5, 'P10', ['P10', 'P2', 'P3', 'P4'], IDS),
];
const QH = [{ round: 1, team: ['P5', 'P1', 'P8'], result: 'success', failCount: 0 }, { round: 2, team: ['P10', 'P2', 'P3', 'P4'], result: 'fail', failCount: 1 }];


describe('percivalRead39=1: the fitted read inside Percival\'s own posterior', () => {
  const perc = asObs({
    ...base, myPlayerId: 'P10', myRole: 'percival', knownWizards: ['P7', 'P8'], currentRound: 3, gamePhase: 'team_select', questResults: ['success', 'fail'],
    voteHistory: [...R1, ...R2], questHistory: QH, seatTeam: 'good',
  });
  it('P(thumb red) follows 1 − P(thumb is Merlin) of the read; the default keeps the old posterior', () => {
    const read = percivalRead39(perc)!;
    // 這一題量的是讀法本身的恆等式（後驗的姆指分法 = 讀法）；2026-12-11 派西的梅林資訊（percivalMerlinInfo，牌譜校正後預設開）在最外層再分一次姆指，
    // 恆等式就不會成立，只有這一行關掉它。預設的姆指分法見 PercivalFlow1210.test.ts。
    const share = bayesRedShare(perc, bayesOptionsOf(T({ percivalRead39: 1, percivalMerlinInfo: 0 })));
    expect(share.get('P7')!).toBeCloseTo(1 - read.pFirst, 6);
    expect(share.get('P8')!).toBeCloseTo(read.pFirst, 6);
    expect(bayesOptionsOf(T({})).thumbRead39).toBeUndefined();
  });
});

describe('beliefLakeCal40 (another holder\'s claim term, blue seats only)', () => {
  it('only in blue options; the recursive reader\'s level 0 never takes it', () => {
    const o = bayesOptionsOf(T({ beliefLakeCal40: 0.5 }));
    expect(o.lakeCal).toBe(0.5);
    if (o.recursiveLevel0) expect(o.recursiveLevel0.lakeCal).toBeUndefined();
    expect(bayesOptionsOf(T({})).lakeCal).toBeUndefined();
  });
  it('a holder who declared someone evil reads redder with the claim tempered (blue seat); a red seat\'s view is unchanged', () => {
    const obs = asObs({
      ...base, myPlayerId: 'P2', currentRound: 3, gamePhase: 'team_vote', questResults: ['success', 'fail'], voteHistory: [...R1, ...R2], questHistory: QH,
      lakeHistory: [{ round: 2, holderId: 'P10', targetId: 'P5', declaredClaim: 'evil' }], proposedTeam: ['P3', 'P4', 'P6'], currentLeader: 'P3', seatTeam: 'good',
    });
    const a = bayesRedShare(obs, bayesOptionsOf(T({}))).get('P10')!;
    const b = bayesRedShare(obs, bayesOptionsOf(T({ beliefLakeCal40: 0.3 }))).get('P10')!;
    expect(b).toBeGreaterThan(a);
    const red = asObs({ ...(obs as object), seatTeam: 'evil' });
    expect(bayesRedShare(red, bayesOptionsOf(T({ beliefLakeCal40: 0.3 }))).get('P10')).toBeCloseTo(bayesRedShare(red, bayesOptionsOf(T({}))).get('P10')!, 12);
  });
  it('the lead-blend cache keeps the claim power apart (same observation object at a team pick, with and without it)', () => {
    const blend = { beliefLeadRecursive: 1, beliefLeadBlend: 0.5, beliefRecursiveLeadScope: 5 };
    const mk = () => asObs({
      ...base, myPlayerId: 'P2', currentRound: 3, gamePhase: 'team_select', questResults: ['success', 'fail'], voteHistory: [...R1, ...R2], questHistory: QH,
      lakeHistory: [{ round: 2, holderId: 'P10', targetId: 'P5', declaredClaim: 'evil' }], currentLeader: 'P2', seatTeam: 'good',
    });
    const shared = mk();
    const withCal = bayesRedShare(shared, bayesOptionsOf(T({ ...blend, beliefLakeCal40: 0.3 }))).get('P10')!;
    const plainShared = bayesRedShare(shared, bayesOptionsOf(T(blend))).get('P10')!;
    const plainFresh = bayesRedShare(mk(), bayesOptionsOf(T(blend))).get('P10')!;
    expect(plainShared).toBeCloseTo(plainFresh, 12);
    expect(withCal).not.toBeCloseTo(plainFresh, 6);
  });
});


describe('merlinPublicPipeline=3 (value 2 from round 2 on)', () => {
  it('off in round 1, on from round 2; values 1 / 2 every round', () => {
    expect(merlinPublicPipelineOn(T({ merlinPublicPipeline: 3 }), asObs({ ...base, currentRound: 1 }))).toBe(false);
    expect(merlinPublicPipelineOn(T({ merlinPublicPipeline: 3 }), asObs({ ...base, currentRound: 2 }))).toBe(true);
    expect(merlinPublicPipelineOn(T({ merlinPublicPipeline: 2 }), asObs({ ...base, currentRound: 1 }))).toBe(true);
    expect(merlinPublicPipelineOn(T({}), asObs({ ...base, currentRound: 2 }))).toBe(false);
  });
});

