import { describe, expect, it } from 'vitest';
import type { ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';
import { doubleOracle, exploitability, solveZeroSum } from './redBlueMeta';
import { compactOf, gameOfCompact, type CompactGame } from './redBlueSim';
import { assassinCandidates, seatEvents } from './lockFeatures';
import { fitLockTable, lockPick } from './lockAssassin';
import { splitAction } from './lockLedger';

describe('紅藍元遊戲：零和均衡、剝削量、雙預言機', () => {
  it('猜硬幣：均衡各一半、值 0.5、剝削量 ≈ 0', () => {
    const M = [[1, 0], [0, 1]];
    const s = solveZeroSum(M);
    expect(s.red[0]).toBeCloseTo(0.5, 2);
    expect(s.blue[0]).toBeCloseTo(0.5, 2);
    expect(s.value).toBeCloseTo(0.5, 2);
    const ex = exploitability(M, s.red, s.blue);
    expect(ex.redGain + ex.blueGain).toBeLessThan(0.01);
    // 純策略 (0, 0) 被紅方剝削 1 − 1 = 0、被藍方剝削 1 − 0 = 1
    expect(exploitability(M, [1, 0], [1, 0])).toEqual({ redGain: 0, blueGain: 1, value: 1 });
  });

  it('有支配策略：雙預言機加入支配的打法後停下', () => {
    // 紅方第 2 列比第 1 列好；藍方第 3 行最好
    const M = [[0.5, 0.6, 0.4], [0.55, 0.65, 0.45]];
    const d = doubleOracle(M, 0.001);
    const last = d.steps[d.steps.length - 1];
    expect(last.reds).toContain(1);
    expect(last.blues).toContain(2);
    expect(last.redGain).toBeLessThan(0.002);
    expect(last.blueGain).toBeLessThan(0.002);
  });
});

/** 十人局：梅林 4家；刺客 5、莫甘娜 6、莫德雷德 7、奧伯倫 8、派西 9。`merlinTell` = 梅林在第 3 局（紅方聽牌）內黑。 */
function fake(seed: number, merlinTell: boolean): ReplayGame {
  const roles = ['L', 'L', 'L', 'M', 'A', 'G', 'D', 'O', 'P', 'L'];
  const rot = seed % 10;
  const r = roles.map((_, k) => roles[(k + rot) % 10]).join('');
  const seatOf = (code: string): number => r.indexOf(code) + 1;
  const merlin = seatOf('M');
  const red = [seatOf('A'), seatOf('G'), seatOf('D'), seatOf('O')];
  const blues = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((s) => !red.includes(s));
  const t1 = [red[0], blues[0], blues[1]];
  const t2 = [red[1], blues[2], blues[3], blues[4]];
  // 第 3 局：隊上有刺客與梅林；梅林內黑，其他人贊成
  const t3 = [red[0], merlin, blues.find((s) => s !== merlin)!, blues.filter((s) => s !== merlin)[1]];
  const yes3 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((s) => !(merlinTell && s === merlin));
  const c: CompactGame = {
    r,
    p: [[1, 1, 1, t1, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 1], [2, 1, 2, t2, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 1], [3, 1, 3, t3, yes3, 1]],
    q: [[1, t1, 1], [2, t2, 1], [3, t3, 0]],
    l: [],
    a: 0,
  };
  // 第 3 局成功只是為了讓這一局「走到刺殺」：再補兩局成功
  c.q.push([4, [blues[0], blues[1], blues[2], blues[3], blues[4]], 0], [5, [blues[0], blues[1], blues[2], blues[3], blues[4]], 0]);
  return gameOfCompact(`f${seed}`, c);
}

describe('動作分類與讀鎖的刺客', () => {
  it('精簡版來回一樣', () => {
    const g = fake(3, true);
    expect(gameOfCompact('x', compactOf(g)).proposals.map((p) => p.votes)).toEqual(g.proposals.map((p) => p.votes));
  });

  it('紅方聽牌的內黑：分類寫出局、聽牌、在隊上、反對；刺客候選不含認得的紅', () => {
    const g = fake(0, true);
    const m = g.seatRoles.indexOf('merlin') + 1;
    expect(seatEvents(g, 'truth').some((e) => e.seat === m && e.cls === 'V|R3+|mpRed|in|r|red|wrong')).toBe(true);
    expect(seatEvents(g, 'red').some((e) => e.seat === m && e.cls === 'V|R3+|mpRed|in|r|v')).toBe(true);
    expect(assassinCandidates(g)).toHaveLength(7);
    expect(splitAction('V|R3+|mpRed|in|r|red|wrong')).toEqual(['V|R3+|mpRed|in|*|red|wrong', 'r']);
    expect(splitAction('P2after1ok|not3+1|c')).toEqual(['P2after1ok|*|c', 'not3+1']);
  });

  it('只有梅林會做的動作 → 讀鎖的刺客刺中', () => {
    const train = Array.from({ length: 60 }, (_, k) => fake(k, true));
    const t = fitLockTable(train);
    for (let k = 100; k < 110; k++) { const g = fake(k, true); expect(lockPick(t, g)).toBe(g.seatRoles.indexOf('merlin') + 1); }
  });
});
