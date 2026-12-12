// Wave 0（#473）：BlueRound39.ts 刪掉之後，原本 BlueRound39.test.ts 裡測「還在用的功能」的部分搬到這裡（內容照原樣，只拿掉被刪的模組）。
/**
 * 優化迴圈第 39 回合・藍方：藍方持湖（`goodLake39`）、派西的拇指讀法與帶拇指的計畫（`percivalRead39`、`percivalCarry39`）、
 * 被別人宣告紅的人不上隊（`loyalLakePair`）、梅林照忠臣整條流程的隊（`merlinPublicPipeline=2`）。
 */
import { describe, expect, it } from 'vitest';
import type { PlayerObservation } from './types';
import { DEFAULT_AGENT_TUNING, parseTuningFlag } from './AgentTuning';

import { percivalRead39, percivalThumbFeatures, percivalThumbPlan39, percivalThumbPlanAllows } from './BlueRound39Percival';
import { bayesOptionsOf } from './belief/BayesBelief';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const asObs = (o: object) => o as unknown as PlayerObservation;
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
const T = (over: object) => ({ ...DEFAULT_AGENT_TUNING, ...over });

// Percival P7; thumbs P3 (Merlin-like) and P6.
const perc = asObs({
  ...base, myPlayerId: 'P7', myRole: 'percival', knownWizards: ['P3', 'P6'], currentRound: 2, gamePhase: 'team_select', failCount: 1,
  questResults: ['success'], voteHistory: [...R1.slice(0, 4), vote(1, 5, 'P5', ['P5', 'P3', 'P8'], IDS), vote(2, 1, 'P6', ['P6', 'P3', 'P2', 'P4'], ['P6', 'P3', 'P2', 'P4'])],
  questHistory: [{ round: 1, team: ['P5', 'P3', 'P8'], result: 'success', failCount: 0 }],
});

describe('percivalRead39 (Percival thumb read fitted on the human records)', () => {
  it('a thumb that proposed the other thumb (not a re-proposal of the success team) reads as Morgana; one on a success as Merlin', () => {
    const f = percivalThumbFeatures(perc, 'P6', 'P3');
    expect(f.propY_nr).toBe(1);
    expect(percivalThumbFeatures(perc, 'P3', 'P6').onSucc).toBe(1);
    const rd = percivalRead39(perc)!;
    expect(rd.fav).toBe('P3');
    expect(rd.conf).toBeGreaterThan(0.85);
  });
  it('own lake on a thumb settles it; a thumb on my failed mission where the fails equal the others is proven red', () => {
    const own = asObs({ ...(perc as object), myLakeResults: [{ round: 2, targetId: 'P3', result: 'evil' }] });
    expect(percivalRead39(own)!.fav).toBe('P6');
    const proven = asObs({ ...(perc as object), questHistory: [{ round: 1, team: ['P7', 'P6', 'P8'], result: 'fail', failCount: 2 }] });
    expect(percivalRead39(proven)!.fav).toBe('P3');
    expect(percivalRead39(asObs({ ...(perc as object), myRole: 'loyal' }))).toBeNull();
  });
  it('carry plan: never both thumbs; the unfavoured one barred at confidence >= 0.7; a fav only on successes is carried; R1 has no plan', () => {
    const plan = percivalThumbPlan39(T({ percivalRead39: 2, percivalCarry39: 2 }), perc, () => 0.99)!;
    expect(plan.carryFav).toBe(true);
    expect(plan.barred.has('P6')).toBe(true);
    expect(percivalThumbPlanAllows(plan, perc, ['P7', 'P3', 'P2', 'P4'])).toBe(true);
    expect(percivalThumbPlanAllows(plan, perc, ['P7', 'P3', 'P6', 'P4'])).toBe(false);
    expect(percivalThumbPlanAllows(plan, perc, ['P7', 'P6', 'P2', 'P4'])).toBe(false);
    // the successful R1 team re-proposed whole keeps the thumb that was on it
    expect(percivalThumbPlanAllows(plan, perc, ['P7', 'P5', 'P3', 'P8'])).toBe(true);
    expect(percivalThumbPlan39(T({ percivalRead39: 2, percivalCarry39: 2 }), asObs({ ...(perc as object), currentRound: 1 }))).toBeNull();
    expect(percivalThumbPlan39(T({ percivalRead39: 0, percivalCarry39: 2 }), perc)).toBeNull();
    // mode 3: same plan, but nothing is hard-barred (logic-first 1E / INV-Pe2): only the A / B weights change
    const soft = percivalThumbPlan39(T({ percivalRead39: 2, percivalCarry39: 3 }), perc)!;
    expect(soft.soft).toBe(true);
    expect(soft.carryFav).toBe(true);
    expect(percivalThumbPlanAllows(soft, perc, ['P7', 'P3', 'P6', 'P4'])).toBe(true);
  });
});

describe('round 39 review fixes', () => {
  it('a bare percivalCarry39 flag means the adopted mode 3 (no hard bar)', () => {
    expect(parseTuningFlag('percivalCarry39')).toEqual({ percivalCarry39: 3 });
  });
  it('the recursive reader\'s level 0 never reads the pending proposal (its voter views carry no seat camp)', () => {
    const t = { ...DEFAULT_AGENT_TUNING, beliefPendingProposal: true, beliefLeadRecursive: Math.max(1, DEFAULT_AGENT_TUNING.beliefLeadRecursive ?? 0) };
    const o = bayesOptionsOf(t);
    expect(o.pendingProposal).toBe(true);
    expect(o.recursiveLevel0).toBeDefined();
    expect(o.recursiveLevel0!.pendingProposal).toBeUndefined();
  });
});

