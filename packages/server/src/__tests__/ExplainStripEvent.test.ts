/**
 * 白話「拿掉一件事重算」：拿掉一局任務時，後面那幾局的結果不能往前移（questResults 照局數排，第 n 局在 n−1）。
 * 假資料，不連任何外部服務。
 */
import { describe, expect, it } from 'vitest';
import type { PlayerObservation } from '../ai/types';
import { stripEvent } from '../ai/explainEvidence';

function obsWith(results: ('success' | 'fail')[]): PlayerObservation {
  return {
    questHistory: results.map((r, i) => ({ round: i + 1, team: ['a', 'b'], result: r, failCount: r === 'fail' ? 1 : 0 })),
    questResults: results,
  } as unknown as PlayerObservation;
}

describe('stripEvent quest', () => {
  it('拿掉第 1 局：第 2 局的失敗還在第 2 局的位置', () => {
    const out = stripEvent(obsWith(['success', 'fail']), { kind: 'quest', round: 1 });
    expect(out.questHistory.map((q) => q.round)).toEqual([2]);
    expect(out.questResults[1]).toBe('fail');
    expect(out.questResults[0]).toBeUndefined();
    expect(out.questResults.filter((r) => r === 'fail')).toHaveLength(1);
  });

  it('拿掉最後一局：直接拿掉', () => {
    const out = stripEvent(obsWith(['success', 'fail']), { kind: 'quest', round: 2 });
    expect(out.questResults).toEqual(['success']);
  });
});
