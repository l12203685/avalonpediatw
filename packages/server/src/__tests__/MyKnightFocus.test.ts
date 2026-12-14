/**
 * 「先看這裡」= 這局 spot 的那幾列（practice/myKnightFocus.ts；站長 2026-12-14）。真的引擎打的檢查在 MyKnightScenarios.test.ts。
 */
import { describe, expect, it } from 'vitest';
import { myKnightFocus, scenarioMustReject, scenarioQuest, myKnightScenario } from '../practice/myKnightFocus';
import { summarizeRecord, MY_KNIGHT_SELF_SOURCE } from '../practice/PracticeHistoryStore';
import { fakePracticeRecord } from './fixtures/practiceRecord';

const votes = (pairs: Array<[number, number]>): Array<{ round: number; attempt: number }> => pairs.map(([round, attempt]) => ({ round, attempt }));

describe('先看這裡', () => {
  it('每個 spot 的列；舊的局（沒有 spot）沒有', () => {
    const line = { voteHistory: votes([[1, 5], [2, 5], [3, 5], [4, 1], [4, 2]]) };
    expect(myKnightFocus(line, { id: 's25lake', role: 'loyal' })).toEqual({
      scenario: 's25lake', role: 'loyal', label: '2-5＋湖', spots: [{ kind: 'proposal', round: 2, attempt: 5 }, { kind: 'lake', round: 2 }],
    });
    expect(myKnightFocus(line, { id: 's15', role: 'percival' })?.spots).toEqual([{ kind: 'proposal', round: 1, attempt: 5 }]);
    expect(myKnightFocus(line, { id: 's35rr', role: 'loyal' })?.spots).toEqual([{ kind: 'proposal', round: 3, attempt: 5 }]);
    // 第四局派票：第四輪每一次派隊。
    expect(myKnightFocus(line, { id: 's4brr', role: 'loyal' })?.spots).toEqual([{ kind: 'proposal', round: 4, attempt: 1 }, { kind: 'proposal', round: 4, attempt: 2 }]);
    expect(myKnightFocus(line, undefined)).toBeNull();
  });

  it('spot 之前怎麼帶：那幾輪 1～4 次不過、指定的任務結果；spot 之後不帶', () => {
    const s = myKnightScenario('s4rbr');
    expect([1, 2, 3, 4, 5].map((a) => scenarioMustReject(s, 3, a))).toEqual([true, true, true, true, false]);
    expect(scenarioMustReject(s, 4, 1)).toBe(false);
    expect([1, 2, 3, 4].map((r) => scenarioQuest(s, r))).toEqual(['fail', 'success', 'fail', null]);
    expect(scenarioMustReject(myKnightScenario('s25lake'), 3, 1)).toBe(false);
  });

  it('列表摘要帶 focus（有 spot 的局才有）', () => {
    const rec = fakePracticeRecord('MYKNIGHT-F', 10);
    rec.source = MY_KNIGHT_SELF_SOURCE;
    rec.myKnight = { batchId: 'b', batchStartedAt: 1, index: 1, batchSize: 10, seed: 's', knightId: 'k', knightName: 'AI騎士_X', knightSeat: 10, reviews: {}, actionLog: [], branches: [] };
    expect(summarizeRecord(rec).myKnight?.focus).toBeUndefined();
    rec.myKnight.scenario = { id: 's25lake', role: 'percival' };
    expect(summarizeRecord(rec).myKnight?.focus).toMatchObject({ scenario: 's25lake', role: 'percival', label: '2-5＋湖' });
  });
});
