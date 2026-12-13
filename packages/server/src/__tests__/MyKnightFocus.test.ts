/**
 * 「我的 AI 打的局」先看哪幾局、哪幾列（practice/myKnightFocus.ts；站長 2026-12-13）。
 */
import { describe, expect, it } from 'vitest';
import { myKnightFocus, type MyKnightFocusLine } from '../practice/myKnightFocus';
import { summarizeRecord, MY_KNIGHT_SELF_SOURCE } from '../practice/PracticeHistoryStore';
import { fakePracticeRecord } from './fixtures/practiceRecord';

type R = 'success' | 'fail';
/** proposals[r] = 第 r+1 輪派了幾次；quests = 每輪任務結果；lakes = 第幾輪任務後湖。 */
function line(proposals: number[], quests: R[], lakes: number[] = [], entries: MyKnightFocusLine['entries'] = []): MyKnightFocusLine {
  return {
    voteHistory: proposals.flatMap((n, r) => Array.from({ length: n }, (_, a) => ({ round: r + 1, attempt: a + 1 }))),
    questHistory: quests.map((result, i) => ({ round: i + 1, result })),
    ladyOfTheLakeHistory: lakes.map((round) => ({ round })),
    entries,
  };
}

describe('先看的局面', () => {
  it('打到 2-5：tier 1，標 2-5 與第一次湖', () => {
    expect(myKnightFocus(line([1, 5, 1], ['success', 'fail', 'success'], [2, 3]), 4)).toEqual({
      tier: 1, mine: false, spots: [{ kind: 'proposal', round: 2, attempt: 5 }, { kind: 'lake', round: 2 }],
    });
  });

  it('兩紅後打到 3-5：tier 2；沒打到 3-5 不算', () => {
    expect(myKnightFocus(line([1, 2, 5], ['fail', 'fail', 'success'], [2]), 4)).toMatchObject({ tier: 2, spots: [{ kind: 'proposal', round: 3, attempt: 5 }] });
    expect(myKnightFocus(line([1, 2, 4], ['fail', 'fail', 'success'], [2]), 4)).toBeNull();
    // 一紅一藍的 3-5 不是這一種。
    expect(myKnightFocus(line([1, 2, 5], ['success', 'fail', 'success'], [2]), 4)).toBeNull();
  });

  it('一藍一紅、第三局紅、第二次湖後有第四輪派隊：tier 3，標第二次湖與第四輪每一次派隊', () => {
    expect(myKnightFocus(line([1, 1, 2, 3], ['fail', 'success', 'fail'], [2, 3]), 4)).toEqual({
      tier: 3, mine: false,
      spots: [{ kind: 'lake', round: 3 }, { kind: 'proposal', round: 4, attempt: 1 }, { kind: 'proposal', round: 4, attempt: 2 }, { kind: 'proposal', round: 4, attempt: 3 }],
    });
    // 第三局藍、沒有第二次湖、兩藍：都不算。
    expect(myKnightFocus(line([1, 1, 2, 3], ['fail', 'success', 'success'], [2, 3]), 4)).toBeNull();
    expect(myKnightFocus(line([1, 1, 2, 3], ['fail', 'success', 'fail'], [2]), 4)).toBeNull();
    expect(myKnightFocus(line([1, 1, 2, 3], ['success', 'success', 'fail'], [2, 3]), 4)).toBeNull();
  });

  it('同時符合好幾種：取最小的 tier，列都標', () => {
    const f = myKnightFocus(line([1, 5, 1, 1], ['success', 'fail', 'fail'], [2, 3]), 4)!;
    expect(f.tier).toBe(1);
    expect(f.spots.map((s) => (s.kind === 'lake' ? `湖${s.round}` : `${s.round}-${s.attempt}`))).toEqual(['2-5', '湖2', '湖3', '4-1']);
  });

  it('mine：你的 AI 在那幾列有動作（2-5 的隊長、湖中）', () => {
    const base = line([1, 5], ['success', 'fail'], [2]);
    expect(myKnightFocus({ ...base, entries: [{ kind: 'team_propose', round: 2, attempt: 5, botSeat: 4 }] }, 4)!.mine).toBe(true);
    expect(myKnightFocus({ ...base, entries: [{ kind: 'lake_declare', round: 2, attempt: 0, botSeat: 4 }] }, 4)!.mine).toBe(true);
    expect(myKnightFocus({ ...base, entries: [{ kind: 'team_vote', round: 2, attempt: 4, botSeat: 4 }] }, 4)!.mine).toBe(false);
    // 每一家都會投票：在 2-5 投票不算。
    expect(myKnightFocus({ ...base, entries: [{ kind: 'team_vote', round: 2, attempt: 5, botSeat: 4 }] }, 4)!.mine).toBe(false);
    // 只在別的 tier 的列有動作（tier 1 局裡第四輪派隊）不算。
    const multi = line([1, 5, 1, 1], ['success', 'fail', 'fail'], [2, 3]);
    expect(myKnightFocus({ ...multi, entries: [{ kind: 'team_propose', round: 4, attempt: 1, botSeat: 4 }] }, 4)).toMatchObject({ tier: 1, mine: false });
    expect(myKnightFocus({ ...base, entries: [{ kind: 'team_propose', round: 2, attempt: 5, botSeat: 7 }] }, 4)!.mine).toBe(false);
  });

  it('列表摘要帶 focus（我的 AI 打的局才有）', () => {
    const rec = fakePracticeRecord('MYKNIGHT-F', 4);
    rec.voteHistory = Array.from({ length: 5 }, (_, a) => ({ round: 2, attempt: a + 1, leader: 's1', team: [], approved: a === 4, votes: {} }));
    rec.source = MY_KNIGHT_SELF_SOURCE;
    rec.myKnight = { batchId: 'b', batchStartedAt: 1, index: 1, batchSize: 10, seed: 's', knightId: 'k', knightName: 'AI騎士_X', knightSeat: 4, reviews: {}, actionLog: [], branches: [] };
    expect(summarizeRecord(rec).myKnight?.focus).toMatchObject({ tier: 1 });
    rec.voteHistory = [];
    expect(summarizeRecord(rec).myKnight?.focus).toBeUndefined();
  });
});
