import assert from 'node:assert/strict';
import test from 'node:test';
import { isAwaitingReview } from '../src/utils/recordReview.ts';

test('機器人紀錄員還沒檢視的局不算格式錯', () => {
  assert.equal(isAwaitingReview({ title: '【待檢視】20260101_2100_Room-1', game: null }), true);
  assert.equal(isAwaitingReview({ title: '0101一般場1', game: null }), false, '人寫的、讀不懂的才是格式待修正');
  assert.equal(isAwaitingReview({ title: '【待檢視】20260101_2100_Room-1', game: {} }), false, '讀得懂就照一般的局顯示');
});
