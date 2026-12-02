import { describe, expect, it } from 'vitest';
import { CONFIGS } from '../../src/arena/fullCoverage';
import type { AcdGame } from './acdPlay';
import {
  ACD_SCHEMA,
  LEADER_GROUPS,
  STRIDE,
  blockPositions,
  blockRange,
  configAt,
  emptyColumn,
  leaderGroup,
  meanCi,
  mergeBlocks,
  pairedDiff,
  parseSubset,
  pushGame,
  summarize,
  weightedSplit,
  type AcdBlockFile,
  type AcdSubset,
} from './acdStats';

const Z_95 = 1.959964;

function makeGame(overrides: Partial<AcdGame> = {}): AcdGame {
  return {
    o: 'B',
    h: [6.5, 5.5, 4.5],
    id: [1, 0.8],
    cls: [0, 1, 2],
    self: [1, 1],
    fb: 0,
    sw: 0,
    fp: 'fp-default',
    r1: '147.123',
    ...overrides,
  };
}

function makeBlock(
  lines: Record<string, AcdGame[]>,
  overrides: Partial<AcdBlockFile> = {},
): AcdBlockFile {
  const built: AcdBlockFile['lines'] = {};
  for (const [id, games] of Object.entries(lines)) {
    const col = emptyColumn();
    for (const g of games) pushGame(col, g);
    built[id] = col;
  }
  const firstCount = Object.values(lines)[0]?.length ?? 0;
  return {
    schema: ACD_SCHEMA,
    format: 'acd-block',
    seed: 'unit-seed',
    measure: true,
    start: 0,
    end: firstCount,
    elapsedSec: 1.5,
    workers: 2,
    lines: built,
    ...overrides,
  };
}

function makeSubsetRaw(k: number, positions: number[], weights: number[]) {
  return {
    format: 'acd-subset',
    subsets: {
      [String(k)]: {
        positions,
        configs: positions.map((p) => configAt(p)),
        weights,
      },
    },
  };
}

describe('configAt 與 blockRange 邊界檢查', () => {
  it('configAt 在起點與終點邊界回傳正確的雜湊配置編號', () => {
    expect(configAt(0)).toBe(0);
    expect(configAt(1)).toBe(STRIDE);
    expect(configAt(CONFIGS - 1)).toBe(((CONFIGS - 1) * STRIDE) % CONFIGS);
  });

  it('configAt 遇到負數、超過上限或非整數位置時會丟錯', () => {
    expect(() => configAt(-1)).toThrow();
    expect(() => configAt(CONFIGS)).toThrow();
    expect(() => configAt(CONFIGS + 5)).toThrow();
    expect(() => configAt(1.5)).toThrow();
    expect(() => configAt(Number.NaN)).toThrow();
    expect(() => configAt(Number.POSITIVE_INFINITY)).toThrow();
  });

  it('blockRange 處理單塊、空區間與區間小於塊數時保持連續且不重疊', () => {
    expect(blockRange(10, 25, 0, 1)).toEqual({ start: 10, end: 25 });
    expect(blockRange(7, 7, 0, 3)).toEqual({ start: 7, end: 7 });
    const ranges = [0, 1, 2, 3, 4].map((i) => blockRange(0, 2, i, 5));
    expect(ranges[0].start).toBe(0);
    expect(ranges[4].end).toBe(2);
    for (let i = 1; i < ranges.length; i++) {
      expect(ranges[i].start).toBe(ranges[i - 1].end);
      expect(ranges[i].end).toBeGreaterThanOrEqual(ranges[i].start);
    }
  });

  it('blockRange 遇到無效的塊數或索引時會丟錯', () => {
    expect(() => blockRange(0, 10, 0, 0)).toThrow();
    expect(() => blockRange(0, 10, 0, -2)).toThrow();
    expect(() => blockRange(0, 10, -1, 3)).toThrow();
    expect(() => blockRange(0, 10, 3, 3)).toThrow();
    expect(() => blockRange(0, 10, 0, Number.NaN)).toThrow();
  });
});

describe('pushGame 與 mergeBlocks 行為與錯誤處理', () => {
  it('pushGame 正確編碼未走到的負數類別與退回次數上限九', () => {
    const col = emptyColumn();
    delete col.r1;
    pushGame(col, makeGame({ o: 'R', cls: [0, -1, -1], self: [-1, 0], fb: 12, sw: 3, r1: '147.1' }));
    pushGame(col, makeGame({ o: 'K', cls: [2, 1, 3], self: [1, -1], fb: 2, sw: 4, r1: '158.2' }));

    expect(col.o).toBe('RK');
    expect(col.cls).toBe('0--213');
    expect(col.self).toBe('-01-');
    expect(col.fb).toBe('92');
    expect(col.sw).toBe(7);
    expect(col.r1).toEqual(['147.1', '158.2']);
  });

  it('mergeBlocks 收到空清單、錯誤格式、錯誤版本或量法不一致時會丟錯', () => {
    expect(() => mergeBlocks([])).toThrow('沒有任何分塊檔');
    const valid = makeBlock({ base: [makeGame()] });
    expect(() => mergeBlocks([{ ...valid, format: 'wrong' as 'acd-block' }])).toThrow('看不懂的分塊檔');
    expect(() => mergeBlocks([{ ...valid, schema: ACD_SCHEMA + 1 }])).toThrow('看不懂的分塊檔');
    const diffMeasure = makeBlock({ base: [makeGame()] }, { start: 1, end: 2, measure: false });
    expect(() => mergeBlocks([valid, diffMeasure])).toThrow('資訊量');
  });

  it('mergeBlocks 在不同分塊出現重複位置時會丟錯，即使是 positions 清單也一樣', () => {
    const a = makeBlock({ base: [makeGame(), makeGame()] }, { positions: [5, 10] });
    const b = makeBlock({ base: [makeGame()] }, { positions: [10] });
    expect(() => mergeBlocks([a, b])).toThrow('重複');
  });

  it('mergeBlocks 合併多塊並保留各塊耗時、執行緒數、累積換隊次數與舊檔省略的 r1', () => {
    const b1 = makeBlock({ base: [makeGame({ sw: 2 })] }, { start: 0, end: 1, elapsedSec: 3, workers: 4 });
    delete b1.lines.base.r1;
    const b2 = makeBlock(
      { base: [makeGame({ sw: 5 })], alt: [makeGame({ sw: 1 })] },
      { start: 1, end: 2, elapsedSec: 4, workers: 2 },
    );
    delete b2.lines.base.r1;
    const merged = mergeBlocks([b1, b2]);

    expect(merged.seed).toBe('unit-seed');
    expect(merged.measure).toBe(true);
    expect(merged.elapsed).toEqual([3, 4]);
    expect(merged.workers).toEqual([4, 2]);
    expect(merged.lines.get('base')!.col.sw).toBe(7);
    expect(merged.lines.get('base')!.col.r1).toEqual([]);
    expect(merged.lines.get('alt')!.pos).toEqual([1]);
    expect(merged.lines.get('alt')!.col.sw).toBe(1);
  });
});

describe('parseSubset、blockPositions 與 weightedSplit 邊界測試', () => {
  it('parseSubset 驗證合法虛構樣本並回傳獨立陣列複本', () => {
    const raw = makeSubsetRaw(2, [3, 12], [0.25, 0.75]);
    const parsed = parseSubset(raw, 2);
    expect(parsed).toEqual({ k: 2, positions: [3, 12], weights: [0.25, 0.75] });
    parsed.positions.push(99);
    parsed.weights[0] = 0.99;
    expect(raw.subsets['2'].positions).toEqual([3, 12]);
    expect(raw.subsets['2'].weights).toEqual([0.25, 0.75]);
  });

  it('parseSubset 遇到壞格式、缺少 K、長度不符或重複位置時會丟錯', () => {
    expect(() => parseSubset(null, 2)).toThrow('看不懂的樣本組合檔');
    expect(() => parseSubset({ format: 'other', subsets: {} }, 2)).toThrow('看不懂的樣本組合檔');
    expect(() => parseSubset(makeSubsetRaw(2, [1, 2], [0.5, 0.5]), 3)).toThrow('沒有 K = 3');

    const shortWeights = makeSubsetRaw(2, [1, 2], [0.5]);
    expect(() => parseSubset(shortWeights, 2)).toThrow('長度不對');

    const badConfig = makeSubsetRaw(2, [1, 2], [0.5, 0.5]);
    badConfig.subsets['2'].configs[1] = (configAt(2) + 1) % CONFIGS;
    expect(() => parseSubset(badConfig, 2)).toThrow('配置應該是');

    const dupPos = makeSubsetRaw(2, [5, 5], [0.5, 0.5]);
    expect(() => parseSubset(dupPos, 2)).toThrow('重複的位置');
  });

  it('parseSubset 遇到非正權重、NaN 權重或權重總和不為一時會丟錯', () => {
    expect(() => parseSubset(makeSubsetRaw(2, [1, 2], [0, 1]), 2)).toThrow('權重要為正');
    expect(() => parseSubset(makeSubsetRaw(2, [1, 2], [-0.2, 1.2]), 2)).toThrow('權重要為正');
    expect(() => parseSubset(makeSubsetRaw(2, [1, 2], [Number.NaN, 1]), 2)).toThrow('權重要為正');
    expect(() => parseSubset(makeSubsetRaw(2, [1, 2], [0.4, 0.4]), 2)).toThrow('權重要為正');
  });

  it('blockPositions 在空區間或樣本數小於塊數時仍能正確切分位置', () => {
    expect(blockPositions(5, 5, 0, 2, null)).toEqual([]);
    const subset: AcdSubset = { k: 2, positions: [100, 200], weights: [0.5, 0.5] };
    const chunks = [0, 1, 2, 3].map((i) => blockPositions(99, 999, i, 4, subset));
    expect(chunks.flat()).toEqual([100, 200]);
    expect(chunks.some((c) => c.length === 0)).toBe(true);
  });

  it('weightedSplit 在沒有任何符合位置時回傳零覆蓋且不產生 NaN，並忽略樣本外位置', () => {
    const merged = mergeBlocks([
      makeBlock({ base: [makeGame({ o: 'R' }), makeGame({ o: 'B' })] }, { positions: [10, 20] }),
    ]).lines.get('base')!;

    const empty = weightedSplit(merged, { k: 2, positions: [1, 2], weights: [0.6, 0.4] });
    expect(empty).toEqual({ games: 0, coverage: 0, threeRed: 0, merlinKilled: 0, threeBlue: 0 });

    const partial = weightedSplit(merged, { k: 2, positions: [10, 99], weights: [0.2, 0.8] });
    expect(partial.games).toBe(1);
    expect(partial.coverage).toBeCloseTo(0.2, 9);
    expect(partial.threeRed).toBeCloseTo(1, 9);
    expect(partial.merlinKilled).toBe(0);
    expect(partial.threeBlue).toBe(0);
  });
});

describe('meanCi、leaderGroup、pairedDiff 與 summarize 統計計算', () => {
  it('meanCi 在空陣列、單一數值與相同數值時回傳零寬度信賴區間', () => {
    expect(meanCi([])).toEqual({ mean: 0, low: 0, high: 0, n: 0 });
    expect(meanCi([5])).toEqual({ mean: 5, low: 5, high: 5, n: 1 });
    expect(meanCi([3, 3, 3, 3])).toEqual({ mean: 3, low: 3, high: 3, n: 4 });
  });

  it('meanCi 對多筆不同數值計算精確平均與九十五趴常態信賴區間', () => {
    const ci = meanCi([1, 2, 3, 4]);
    const expectedHalf = Z_95 * Math.sqrt((5 / 3) / 4);
    expect(ci.n).toBe(4);
    expect(ci.mean).toBeCloseTo(2.5, 10);
    expect(ci.low).toBeCloseTo(2.5 - expectedHalf, 10);
    expect(ci.high).toBeCloseTo(2.5 + expectedHalf, 10);
    expect(ci.high - ci.mean).toBeCloseTo(ci.mean - ci.low, 10);

    const signed = meanCi([-1, 1]);
    expect(signed.mean).toBe(0);
    expect(signed.low).toBeCloseTo(-Z_95, 10);
    expect(signed.high).toBeCloseTo(Z_95, 10);
  });

  it('leaderGroup 依前三個座位判斷梅林優先、其次派西、否則其他', () => {
    expect(leaderGroup([])).toBe('其他');
    expect(leaderGroup(['loyal', 'loyal', 'merlin'])).toBe('梅林在1-3家');
    expect(leaderGroup(['loyal', 'loyal', 'percival', 'merlin'])).toBe('派西在1-3家');
    expect(leaderGroup(['loyal', 'assassin', 'loyal', 'percival'])).toBe('其他');
  });

  it('pairedDiff 在沒有共同位置時回傳零筆數與零信賴區間', () => {
    const a = mergeBlocks([makeBlock({ a: [makeGame()] }, { positions: [0] })]).lines.get('a')!;
    const b = mergeBlocks([makeBlock({ b: [makeGame()] }, { positions: [1] })]).lines.get('b')!;
    const res = pairedDiff(a, b, () => ['loyal', 'loyal', 'loyal']);
    expect(res.same).toBe(0);
    expect(res.diff.n).toBe(0);
    expect(res.diff.blueWin).toEqual({ mean: 0, low: 0, high: 0, n: 0 });
    for (const g of LEADER_GROUPS) {
      expect(res.diff.blueWinBy[g]).toEqual({ mean: 0, low: 0, high: 0, n: 0 });
    }
  });

  it('pairedDiff 計算各項成對差信賴區間、按隊長分組並略過未走到的熵與找到全好', () => {
    const mGames = [
      makeGame({ o: 'B', h: [6, 5, 4], id: [1, 0.9], fp: 'same-0' }),
      makeGame({ o: 'K', h: [6, 5, -1], id: [0, 0.2], fp: 'diff-1' }),
      makeGame({ o: 'R', h: [6, 5, 3], id: [-1, -1], fp: 'diff-2' }),
    ];
    const bGames = [
      makeGame({ o: 'R', h: [6, 5, 5], id: [0, 0.4], fp: 'same-0' }),
      makeGame({ o: 'B', h: [6, 5, 4], id: [1, 0.8], fp: 'base-1' }),
      makeGame({ o: 'K', h: [6, 5, 2], id: [0, 0.5], fp: 'base-2' }),
    ];
    const merged = mergeBlocks([
      makeBlock({ m: mGames, b: bGames }, { positions: [0, 1, 2] }),
    ]);
    const roleMap: Record<number, string[]> = {
      0: ['merlin', 'loyal', 'loyal'],
      1: ['percival', 'loyal', 'loyal'],
      2: ['loyal', 'loyal', 'loyal'],
    };
    const { diff, same } = pairedDiff(merged.lines.get('m')!, merged.lines.get('b')!, (pos) => roleMap[pos]);

    expect(same).toBeCloseTo(1 / 3, 10);
    expect(diff.n).toBe(3);
    // blueWin 差：[+1, -1, 0]
    expect(diff.blueWin.mean).toBeCloseTo(0, 10);
    expect(diff.blueWin.low).toBeLessThan(0);
    expect(diff.blueWin.high).toBeGreaterThan(0);
    // threeRed 差：[-1, 0, +1]；merlinKilled 差：[0, +1, -1]；missionBlue 差：[+1, 0, -1]
    expect(diff.threeRed.mean).toBeCloseTo(0, 10);
    expect(diff.merlinKilled.mean).toBeCloseTo(0, 10);
    expect(diff.missionBlue.mean).toBeCloseTo(0, 10);
    // hR2 只算 pos 0 (4-5=-1) 與 pos 2 (3-2=+1)，跳過 pos 1 (m.h2 = -1)
    expect(diff.hR2.n).toBe(2);
    expect(diff.hR2.mean).toBeCloseTo(0, 10);
    // found 只算 pos 0 (1-0=+1) 與 pos 1 (0-1=-1)，跳過 pos 2 (m.id = -1)
    expect(diff.found.n).toBe(2);
    expect(diff.found.mean).toBeCloseTo(0, 10);
    // 分組藍勝差
    expect(diff.blueWinBy['梅林在1-3家']).toEqual({ mean: 1, low: 1, high: 1, n: 1 });
    expect(diff.blueWinBy['派西在1-3家']).toEqual({ mean: -1, low: -1, high: -1, n: 1 });
    expect(diff.blueWinBy['其他']).toEqual({ mean: 0, low: 0, high: 0, n: 1 });
  });

  it('summarize 在零局與全三紅時避免除以零並正確回傳負一與沒走到比例', () => {
    const emptyLine = { pos: [], byPos: new Map<number, number>(), col: emptyColumn() };
    const sEmpty = summarize('empty', emptyLine);
    expect(sEmpty.games).toBe(0);
    expect(sEmpty.threeRed).toBe(0);
    expect(sEmpty.hit).toBe(0);
    expect(sEmpty.h13).toBe(-1);
    expect(sEmpty.found).toBe(-1);
    expect(sEmpty.self12).toBe(0);
    expect(sEmpty.cls11['沒走到']).toBe(0);

    const allRed = mergeBlocks([
      makeBlock({
        red: [
          makeGame({ o: 'R', h: [-1, -1, -1], id: [-1, -1], cls: [0, -1, -1], self: [-1, -1], fb: 1 }),
          makeGame({ o: 'R', h: [6, -1, -1], id: [-1, -1], cls: [0, 1, -1], self: [0, 1], fb: 0 }),
        ],
      }),
    ]).lines.get('red')!;
    const sRed = summarize('red', allRed);
    expect(sRed.missionBlue).toBe(0);
    expect(sRed.hit).toBe(0);
    expect(sRed.h13).toBe(6);
    expect(sRed.hR1).toBe(-1);
    expect(sRed.fallbackGames).toBe(0.5);
    expect(sRed.cls12['沒走到']).toBe(0.5);
    expect(sRed.cls12['修正']).toBe(0.5);
    expect(sRed.cls13['沒走到']).toBe(1);
    expect(sRed.self12).toBe(0);
    expect(sRed.self13).toBe(1);
  });

  it('summarize 帶入 ref 時會計算 vsRef，且 base 或 ref 指向自己時不產生自身成對差', () => {
    const merged = mergeBlocks([
      makeBlock(
        {
          base: [makeGame({ o: 'R', fp: 'a' }), makeGame({ o: 'K', fp: 'b' })],
          ref: [makeGame({ o: 'B', fp: 'c' }), makeGame({ o: 'B', fp: 'd' })],
          line: [makeGame({ o: 'B', fp: 'a' }), makeGame({ o: 'R', fp: 'x' })],
        },
        { positions: [0, 1] },
      ),
    ]);
    const base = merged.lines.get('base')!;
    const ref = merged.lines.get('ref')!;
    const line = merged.lines.get('line')!;
    const rolesAt = () => ['loyal', 'loyal', 'loyal'];

    const sSelf = summarize('line', line, line, rolesAt, line);
    expect(sSelf.vsBase).toBeUndefined();
    expect(sSelf.vsRef).toBeUndefined();
    expect(sSelf.sameAsBase).toBe(0);

    const sBoth = summarize('line', line, base, rolesAt, ref);
    expect(sBoth.sameAsBase).toBe(0.5);
    expect(sBoth.vsBase!.blueWin.mean).toBeCloseTo(0.5, 10);
    expect(sBoth.vsRef!.n).toBe(2);
    expect(sBoth.vsRef!.blueWin.mean).toBeCloseTo(-0.5, 10);
    expect(sBoth.vsRef!.threeRed.mean).toBeCloseTo(0.5, 10);
  });
});
