/**
 * 「先看這裡」= 這局 spot 的那幾列（practice/myKnightFocus.ts；站長 2026-12-14）。真的引擎打的檢查在 MyKnightScenarios.test.ts。
 */
import { describe, expect, it } from 'vitest';
import { myKnightFocus, myKnightScenario, myKnightScenarioCheck, myKnightScenarioSeat } from '../practice/myKnightFocus';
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
    // 用到備案的局：清單上註明。
    expect(myKnightFocus(line, { id: 's4rbr', role: 'loyal', tries: 70, fallbackCards: [41] })?.label).toBe('紅藍紅 第四局・壞人任務牌照 spot 出');
    expect(myKnightFocus(line, { id: 's4rbr', role: 'loyal', tries: 3 })?.label).toBe('紅藍紅 第四局');
  });

  it('找 spot：每次派隊之前看公開紀錄（第幾輪第幾次、誰當隊長、前面的任務結果）→ 對上了／還有機會／不可能', () => {
    const at = (round: number, attempt: number, leaderSeat: number, quests: Array<'success' | 'fail'> = []) => ({ round, attempt, leaderSeat, quests });
    // 1-5（騎士 5家）：1-1 1家派 → 還有機會；1-1 2家派 → 1-5 輪到 6家，不可能；1-5 5家派 = spot；過了第一輪 = 不可能。
    const s15 = myKnightScenario('s15');
    expect(myKnightScenarioCheck(s15, 5, at(1, 1, 1))).toBe('wait');
    expect(myKnightScenarioCheck(s15, 5, at(1, 1, 2))).toBe('no');
    expect(myKnightScenarioCheck(s15, 5, at(1, 5, 5))).toBe('spot');
    expect(myKnightScenarioCheck(s15, 5, at(2, 1, 6))).toBe('no');
    // 2-5＋湖（騎士 0家）：第一輪 1家起派、走到 1-5 → 2-1 6家派 → 2-5 0家派；第一輪 1-3 就過 → 2-1 4家派，2-5 輪到 8家。
    const s25 = myKnightScenario('s25lake');
    expect(myKnightScenarioCheck(s25, 10, at(1, 1, 1))).toBe('wait');
    expect(myKnightScenarioCheck(s25, 10, at(2, 1, 6))).toBe('wait');
    expect(myKnightScenarioCheck(s25, 10, at(2, 1, 4))).toBe('no');
    expect(myKnightScenarioCheck(s25, 10, at(2, 5, 10))).toBe('spot');
    // 兩紅後 3-5（騎士 5家）：第一局藍 = 不可能；兩紅、3-5 5家派 = spot。
    const s35 = myKnightScenario('s35rr');
    expect(myKnightScenarioCheck(s35, 5, at(2, 1, 6, ['success']))).toBe('no');
    expect(myKnightScenarioCheck(s35, 5, at(2, 1, 6, ['fail']))).toBe('wait');
    expect(myKnightScenarioCheck(s35, 5, at(3, 5, 5, ['fail', 'fail']))).toBe('spot');
    expect(myKnightScenarioCheck(s35, 5, at(3, 4, 5, ['fail', 'fail']))).toBe('no');
    // 第四局派票（騎士 6家）：藍紅紅、4-1 6家派 = spot；4-1 2家派 → 4-5 輪到 6家，還有機會；4-1 1家派 → 第四輪輪不到 6家；結果不對 = 不可能。
    const s4 = myKnightScenario('s4brr');
    const brr: Array<'success' | 'fail'> = ['success', 'fail', 'fail'];
    expect(myKnightScenarioCheck(s4, 6, at(4, 1, 6, brr))).toBe('spot');
    expect(myKnightScenarioCheck(s4, 6, at(4, 1, 2, brr))).toBe('wait');
    expect(myKnightScenarioCheck(s4, 6, at(4, 1, 1, brr))).toBe('no');
    expect(myKnightScenarioCheck(s4, 6, at(3, 1, 1, ['fail']))).toBe('no');
    expect(myKnightScenarioCheck(s4, 6, at(3, 1, 1, ['success', 'fail']))).toBe('wait');
    expect(myKnightScenarioCheck(myKnightScenario('s4rbr'), 6, at(4, 2, 6, ['fail', 'success', 'fail']))).toBe('spot');
    // 第 k 局騎士坐哪一家：照 seats 輪流。
    expect([1, 2, 3, 4].map((k) => myKnightScenarioSeat(s4, k))).toEqual([6, 6, 7, 6]);
    expect(myKnightScenarioSeat(s25, 7)).toBe(10);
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
