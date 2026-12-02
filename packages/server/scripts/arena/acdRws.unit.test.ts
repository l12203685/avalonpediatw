import { describe, expect, it } from 'vitest';
import { CONFIGS } from '../../src/arena/fullCoverage';
import type { AcdGame } from './acdPlay';
import {
  RWS_FORMAT,
  estimateRws,
  parseRws,
  rwsAsSubset,
  rwsLine,
  rwsPaired,
  type RwsDesign,
  type RwsStratum,
} from './acdRws';
import {
  ACD_SCHEMA,
  configAt,
  emptyColumn,
  mergeBlocks,
  pushGame,
  type AcdBlockFile,
  type MergedLine,
} from './acdStats';

interface SyntheticRawOptions {
  k?: number;
  seed?: string;
  population?: number;
  strata?: RwsStratum[];
  positions?: number[];
  stratum?: number[];
  control?: string;
}

function makeRawRws(opts: SyntheticRawOptions = {}) {
  const population = opts.population ?? 100;
  const strata: RwsStratum[] = opts.strata ?? [
    { label: 'S0', N: 40, ctrl: [0.5, 0.25, 0.25] },
    { label: 'S1', N: 60, ctrl: [0.2, 0.3, 0.5] },
  ];
  const positions = opts.positions ?? [1, 2, 3, 4, 5, 6];
  const stratum = opts.stratum ?? [0, 0, 0, 1, 1, 1];
  const control = opts.control ?? 'RKBBRK';
  const k = opts.k ?? positions.length;
  const nh = new Array(strata.length).fill(0);
  for (const h of stratum) {
    if (h >= 0 && h < strata.length) nh[h]++;
  }
  const weights = stratum.map((h) => (nh[h] ? strata[h].N / population / nh[h] : 0));
  return {
    format: RWS_FORMAT,
    seed: opts.seed ?? 'rws-unit',
    population,
    designs: {
      [String(k)]: {
        strata,
        positions,
        configs: positions.map((p) => configAt(p)),
        stratum,
        control,
        weights,
      },
    },
  };
}

function makeMergedOutcomes(entries: [number, 'R' | 'K' | 'B'][]): MergedLine {
  const col = emptyColumn();
  for (const [, o] of entries) {
    const g: AcdGame = {
      o,
      h: [-1, -1, -1],
      id: [-1, -1],
      cls: [0, 0, 0],
      self: [1, 1],
      fb: 0,
      sw: 0,
      fp: o,
      r1: '',
    };
    pushGame(col, g);
  }
  const file: AcdBlockFile = {
    schema: ACD_SCHEMA,
    format: 'acd-block',
    seed: 'rws-unit',
    measure: false,
    start: 0,
    end: 0,
    elapsedSec: 0,
    workers: 1,
    positions: entries.map(([pos]) => pos),
    lines: { test: col },
  };
  return mergeBlocks([file]).lines.get('test')!;
}

describe('parseRws 與 rwsAsSubset 核對與錯誤路徑', () => {
  it('parseRws 解析合法虛構設計並回傳獨立複本，rwsAsSubset 保留相同權重與位置', () => {
    const raw = makeRawRws();
    const design = parseRws(raw, 6);
    expect(design.k).toBe(6);
    expect(design.seed).toBe('rws-unit');
    expect(design.population).toBe(100);

    const sub = rwsAsSubset(design);
    expect(sub).toEqual({ k: 6, positions: design.positions, weights: design.weights });

    design.positions.push(999);
    expect(raw.designs['6'].positions).toHaveLength(6);
  });

  it('parseRws 遇到缺少欄位、錯誤格式或不存在的 K 時會丟錯', () => {
    expect(() => parseRws(null, 6)).toThrow('看不懂的 RWS 檔');
    expect(() => parseRws({ ...makeRawRws(), format: 'other' }, 6)).toThrow('看不懂的 RWS 檔');
    expect(() => parseRws({ ...makeRawRws(), seed: '' }, 6)).toThrow('看不懂的 RWS 檔');
    expect(() => parseRws({ ...makeRawRws(), population: 0 }, 6)).toThrow('看不懂的 RWS 檔');
    expect(() => parseRws(makeRawRws(), 10)).toThrow('RWS 檔沒有 K = 10');
  });

  it('parseRws 遇到陣列長度不符、配置對不上或位置重複時會丟錯', () => {
    const badLen = makeRawRws();
    badLen.designs['6'].control = 'RKB';
    expect(() => parseRws(badLen, 6)).toThrow('長度不對');

    const badCfg = makeRawRws();
    badCfg.designs['6'].configs[0] = (badCfg.designs['6'].configs[0] + 1) % CONFIGS;
    expect(() => parseRws(badCfg, 6)).toThrow('配置應該是');

    const dupPos = makeRawRws({ positions: [1, 1, 3, 4, 5, 6] });
    expect(() => parseRws(dupPos, 6)).toThrow('重複的位置');
  });

  it('parseRws 遇到母體大小不合、層編號越界、空層、權重不合或非法對照字元時會丟錯', () => {
    const badPop = makeRawRws({ population: 120 });
    expect(() => parseRws(badPop, 6)).toThrow('層的大小加起來');

    const badStratum = makeRawRws();
    badStratum.designs['6'].stratum[0] = 2;
    expect(() => parseRws(badStratum, 6)).toThrow('層的編號不對');

    const negStratum = makeRawRws();
    negStratum.designs['6'].stratum[0] = -1;
    expect(() => parseRws(negStratum, 6)).toThrow('層的編號不對');

    const emptyStratum = makeRawRws({ stratum: [0, 0, 0, 0, 0, 0] });
    expect(() => parseRws(emptyStratum, 6)).toThrow('沒有抽到任何配置');

    const badWeight = makeRawRws();
    badWeight.designs['6'].weights[0] += 0.01;
    expect(() => parseRws(badWeight, 6)).toThrow('權重應該是');

    const badControl = makeRawRws({ control: 'RKBXBK' });
    expect(() => parseRws(badControl, 6)).toThrow('對照結果只能是');
  });
});

describe('estimateRws 分層與迴歸估計邊界測試', () => {
  const baseDesign: RwsDesign = parseRws(makeRawRws(), 6);

  it('estimateRws 在零筆樣本時回傳全零估計與零覆蓋且不產生 NaN', () => {
    const res = estimateRws(baseDesign, [], [], []);
    expect(res).toEqual({
      games: 0,
      coverage: 0,
      strat: [0, 0, 0],
      stratSe: [0, 0, 0],
      reg: [0, 0, 0],
      regSe: [0, 0, 0],
    });
  });

  it('estimateRws 在某層只有一筆樣本時借用其他層合併變異，且套用有限母體修正', () => {
    // 層 0 (W=0.4, N=40)：1 筆 [1,0,0]；層 1 (W=0.6, N=60)：2 筆 [1,0,0] 與 [0,0,1]
    const res = estimateRws(
      baseDesign,
      [[1, 0, 0], [1, 0, 0], [0, 0, 1]],
      [0, 1, 1],
      ['R', 'R', 'R'],
    );
    expect(res.games).toBe(3);
    expect(res.coverage).toBeCloseTo(1, 10);
    // strat[0] = 0.4 * 1 + 0.6 * 0.5 = 0.7；strat[2] = 0.6 * 0.5 = 0.3
    expect(res.strat[0]).toBeCloseTo(0.7, 10);
    expect(res.strat[1]).toBeCloseTo(0, 10);
    expect(res.strat[2]).toBeCloseTo(0.3, 10);
    // 層 1 樣本變異 = 0.5，合併變異 pooled = 0.5 給層 0 借用
    const expectedVar0 = (0.4 ** 2) * 0.5 * (1 - 1 / 40) / 1 + (0.6 ** 2) * 0.5 * (1 - 2 / 60) / 2;
    expect(res.stratSe[0]).toBeCloseTo(Math.sqrt(expectedVar0), 10);
    expect(res.stratSe[1]).toBe(0);
    // 所有 x 皆為 'R' → Sxx 奇異 → beta = 0 → reg 與 strat 完全相同
    expect(res.reg).toEqual(res.strat);
    expect(res.regSe).toEqual(res.stratSe);
  });

  it('estimateRws 在每層都只有一筆樣本時標準誤歸零且迴歸退回分層估計', () => {
    const res = estimateRws(baseDesign, [[1, 0, 0], [0, 0, 1]], [0, 1], ['R', 'B']);
    expect(res.strat).toEqual([0.4, 0, 0.6]);
    expect(res.stratSe).toEqual([0, 0, 0]);
    expect(res.reg).toEqual([0.4, 0, 0.6]);
    expect(res.regSe).toEqual([0, 0, 0]);
  });

  it('estimateRws 在部分層未打到時只用有打到的層重新正規化權重', () => {
    const res = estimateRws(baseDesign, [[1, 0, 0], [0, 1, 0]], [0, 0], ['R', 'R']);
    expect(res.coverage).toBeCloseTo(0.4, 10);
    expect(res.strat[0]).toBeCloseTo(0.5, 10);
    expect(res.strat[1]).toBeCloseTo(0.5, 10);
    expect(res.strat[2]).toBeCloseTo(0, 10);
  });

  it('estimateRws 在滿秩對照且 y 等於 x 時精準還原母體對照比例並將迴歸標準誤降為零', () => {
    const res = estimateRws(
      baseDesign,
      [
        [1, 0, 0], [0, 1, 0], [0, 0, 1],
        [0, 0, 1], [1, 0, 0], [0, 1, 0],
      ],
      [0, 0, 0, 1, 1, 1],
      ['R', 'K', 'B', 'B', 'R', 'K'],
    );
    const popCtrl = [
      0.4 * 0.5 + 0.6 * 0.2,
      0.4 * 0.25 + 0.6 * 0.3,
      0.4 * 0.25 + 0.6 * 0.5,
    ];
    for (let c = 0; c < 3; c++) {
      expect(res.reg[c]).toBeCloseTo(popCtrl[c], 10);
      expect(res.regSe[c]).toBeLessThan(1e-12);
    }
  });

  it('estimateRws 在全數抽完母體或樣本數超過層大小時有限母體修正歸零而不產生 NaN', () => {
    const tinyDesign = parseRws(
      makeRawRws({
        population: 4,
        strata: [
          { label: 'A', N: 2, ctrl: [0.5, 0.5, 0] },
          { label: 'B', N: 2, ctrl: [0, 0.5, 0.5] },
        ],
        positions: [1, 2, 3, 4],
        stratum: [0, 0, 1, 1],
        control: 'RKKB',
      }),
      4,
    );
    const res = estimateRws(
      tinyDesign,
      [[1, 0, 0], [0, 1, 0], [0, 1, 0], [0, 0, 1]],
      [0, 0, 1, 1],
      ['R', 'K', 'K', 'B'],
    );
    expect(res.stratSe).toEqual([0, 0, 0]);
    expect(res.regSe).toEqual([0, 0, 0]);

    // 超過層大小（3 > N=2）時 fpc 夾到 0
    const over = estimateRws(
      tinyDesign,
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      [0, 0, 0],
      ['R', 'K', 'B'],
    );
    expect(over.stratSe).toEqual([0, 0, 0]);
  });
});

describe('rwsLine 與 rwsPaired 整合估計測試', () => {
  const design: RwsDesign = parseRws(makeRawRws(), 6);

  it('rwsLine 只計入設計裡有打到的位置，未覆蓋時回傳對應覆蓋率', () => {
    const emptyLine = makeMergedOutcomes([[999, 'B']]);
    expect(rwsLine(design, emptyLine).games).toBe(0);
    expect(rwsLine(design, emptyLine).coverage).toBe(0);

    // 只打層 0 的位置 1、2（皆為三藍活），忽略設計外位置 999
    const partial = makeMergedOutcomes([[1, 'B'], [2, 'B'], [999, 'R']]);
    const est = rwsLine(design, partial);
    expect(est.games).toBe(2);
    expect(est.coverage).toBeCloseTo(0.4, 10);
    expect(est.strat).toEqual([0, 0, 1]);
  });

  it('rwsPaired 在母體為 null 時以設計檔對照為基準計算成對差', () => {
    // 設計對照為 R, K, B, B, R, K；將全部結果改成 B → 位置 1(R->B), 2(K->B), 5(R->B), 6(K->B)
    const allBlue = makeMergedOutcomes([[1, 'B'], [2, 'B'], [3, 'B'], [4, 'B'], [5, 'B'], [6, 'B']]);
    const diff = rwsPaired(design, allBlue, null);
    expect(diff.games).toBe(6);
    // 層 0 差：([-1,0,1] + [0,-1,1] + [0,0,0]) / 3 = [-1/3, -1/3, 2/3]
    // 層 1 差：([0,0,0] + [-1,0,1] + [0,-1,1]) / 3 = [-1/3, -1/3, 2/3]
    expect(diff.strat[0]).toBeCloseTo(-1 / 3, 10);
    expect(diff.strat[1]).toBeCloseTo(-1 / 3, 10);
    expect(diff.strat[2]).toBeCloseTo(2 / 3, 10);
    // 成對差三維總和必為 0
    expect(diff.strat[0] + diff.strat[1] + diff.strat[2]).toBeCloseTo(0, 10);
    expect(diff.reg[0] + diff.reg[1] + diff.reg[2]).toBeCloseTo(0, 10);
  });

  it('rwsPaired 傳入明確母體線時只比兩邊都有的共同位置並正確計算零差與非零差', () => {
    const parent = makeMergedOutcomes([[1, 'R'], [2, 'R'], [4, 'R'], [5, 'R']]);
    const sameVariant = makeMergedOutcomes([[1, 'R'], [2, 'R'], [4, 'R'], [5, 'R']]);
    const zeroDiff = rwsPaired(design, sameVariant, parent);
    expect(zeroDiff.games).toBe(4);
    expect(zeroDiff.strat).toEqual([0, 0, 0]);
    expect(zeroDiff.stratSe).toEqual([0, 0, 0]);

    // variant 只和 parent 共同有位置 1、2（皆由 R 變 B），位置 3 不在 parent 中應略過
    const shifted = makeMergedOutcomes([[1, 'B'], [2, 'B'], [3, 'K']]);
    const shiftDiff = rwsPaired(design, shifted, parent);
    expect(shiftDiff.games).toBe(2);
    expect(shiftDiff.coverage).toBeCloseTo(0.4, 10);
    expect(shiftDiff.strat).toEqual([-1, 0, 1]);
  });
});
