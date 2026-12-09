/**
 * 「讓我的 AI 打 10 局」網站端的純函式（web/src/utils/myKnightSelf.ts）：按鈕文字、停用時的說明（還有哪幾局沒按「這局看完了」）、
 * 進度、列表順序；座位寫 N家、第 10 位 0家。
 */
import { describe, expect, it } from 'vitest';
import {
  gameReviewText,
  lastNoteText,
  MY_KNIGHT_SELF_BUTTON,
  partialBatchText,
  seatZh,
  selfGamesHint,
  sortSelfGames,
} from '../../../web/src/utils/myKnightSelf';
import type { MyKnightSelfGameSummary, MyKnightSelfStatus } from '../../../web/src/services/myKnight';

const base: MyKnightSelfStatus = {
  eligible: true, trained: true, knightName: 'AI騎士_ED', batchSize: 10, keep: 20, state: 'idle',
  gate: { batchId: null, pending: 0, games: [] }, canStart: true, games: [],
};

function game(index: number, batchStartedAt: number, unviewed = 0, changed = 0, lines = 1): MyKnightSelfGameSummary {
  return {
    gameId: `MYKNIGHT-${batchStartedAt}-${index}`, endedAt: batchStartedAt + index, winner: 'good', humanSeat: 10, humanRole: 'merlin', humanTeam: 'good',
    knights: [], decisionCount: 3, flaggedCount: 0, source: 'myKnightSelf',
    myKnight: { batchId: `b${batchStartedAt}`, batchStartedAt, index, batchSize: 10, knightName: 'AI騎士_ED', lines, unviewed, changed },
  };
}

describe('我的 AI 打 10 局：網站文字', () => {
  it('按鈕固定 10 局；座位 10 寫 0家', () => {
    expect(MY_KNIGHT_SELF_BUTTON).toBe('讓我的 AI 打 10 局');
    expect(seatZh(10)).toBe('0家');
    expect(seatZh(4)).toBe('4家');
  });

  it('可以按 → 沒有說明；沒騎士、排隊、進行中、記憶體暫停、還有局沒按「這局看完了」→ 各自的說明', () => {
    expect(selfGamesHint(base)).toBeNull();
    expect(selfGamesHint({ ...base, eligible: false, reason: '要先訓練' })).toBe('要先訓練');
    expect(selfGamesHint({ ...base, state: 'queued', queuePosition: 2 })).toContain('前面還有 2 位');
    expect(selfGamesHint({ ...base, state: 'running', progress: { done: 3, total: 10, waitingMemory: false } })).toContain('3／10');
    expect(selfGamesHint({ ...base, state: 'running', progress: { done: 3, total: 10, waitingMemory: true } })).toContain('記憶體');
    const blocked = selfGamesHint({
      ...base, canStart: false,
      gate: { batchId: 'b', pending: 3, games: [{ gameId: 'a', index: 2, unviewed: 1 }, { gameId: 'b', index: 9, unviewed: 2 }] },
    });
    expect(blocked).toContain('還有 2 局沒按「這局看完了」');
    expect(blocked).toContain('第 2 局、');
    expect(blocked).toContain('第 9 局（2 條世界線）');
    expect(lastNoteText('memory')).toContain('記憶體');
    // 伺服器中途重開：上一批只存下 4 局。
    const partial = { ...base, canStart: false, gate: { batchId: 'b', pending: 2, games: [{ gameId: 'a', index: 1, unviewed: 1 }, { gameId: 'c', index: 3, unviewed: 1 }], played: 4, batchSize: 10 } };
    expect(partialBatchText(partial)).toContain('只打完 4／10 局');
    expect(partialBatchText(partial)).toContain('都按過「這局看完了」就能再打');
    expect(partialBatchText({ ...partial, canStart: true, gate: { ...partial.gate, pending: 0, games: [] } })).toContain('可以再打 10 局');
    expect(partialBatchText({ ...partial, state: 'running' })).toBeNull();
    expect(partialBatchText({ ...partial, lastNote: 'error' })).toBeNull();
    expect(partialBatchText({ ...partial, gate: { ...partial.gate, played: 10 } })).toBeNull();
    expect(partialBatchText(base)).toBeNull();
    expect(lastNoteText(undefined)).toBeNull();
  });

  it('列表：新的一批在前、同一批照局序；看完了沒、改了幾步', () => {
    const sorted = sortSelfGames([game(2, 100), game(1, 200), game(1, 100), game(3, 200)]);
    expect(sorted.map((g) => `${g.myKnight!.batchStartedAt}-${g.myKnight!.index}`)).toEqual(['200-1', '200-3', '100-1', '100-2']);
    expect(gameReviewText(game(1, 1, 1))).toBe('還沒按「這局看完了」');
    expect(gameReviewText(game(1, 1, 1, 2))).toBe('還沒按「這局看完了」（改了 2 步）');
    expect(gameReviewText(game(1, 1, 2, 0, 3))).toBe('還有 2 條世界線沒按「看完了」');
    expect(gameReviewText(game(1, 1, 0))).toBe('已看完');
    expect(gameReviewText(game(1, 1, 0, 2))).toBe('已看完（改了 2 步）');
  });
});
