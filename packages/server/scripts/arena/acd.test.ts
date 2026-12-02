import { describe, expect, it } from 'vitest';
import { SelfPlayEngine } from '../../src/ai/SelfPlayEngine';
import { CONFIGS, decodeConfig } from '../../src/arena/fullCoverage';
import { playTable, quietly } from '../../src/arena/table';
import {
  LINES, breaksHardRule, classify11, classify12, classify13, hashOrder, lineById, pickTeam, r1Teams, shapeOf, teamText, teamsOfClass,
} from './acdLines';
import { acdVariantTuning, playAcdGame, type AcdGame } from './acdPlay';
import * as fs from 'fs';
import * as path from 'path';
import { ACD_SCHEMA, blockPositions, blockRange, configAt, emptyColumn, leaderGroup, mergeBlocks, parseSubset, pushGame, summarize, weightedSplit, type AcdBlockFile } from './acdStats';
import { parseHumanGames, studyHumans } from './acdHumans';

const seats = (s: string): number[] => [...s].map((c) => (c === '0' ? 10 : Number(c))).sort((a, b) => a - b);

describe('ACD 開局分類（網站文章的例子）', () => {
  it('1-1：自分散／自相鄰／自碰尾／外灑', () => {
    for (const t of ['147', '148', '169', '136', '179']) expect(classify11(seats(t))).toBe('自分散');
    for (const t of ['123', '178', '167', '124', '134']) expect(classify11(seats(t))).toBe('自相鄰');
    for (const t of ['158', '140', '125', '150']) expect(classify11(seats(t))).toBe('自碰尾');
    for (const t of ['267', '345', '890']) expect(classify11(seats(t))).toBe('外灑');
  });

  it('1-2：延伸 BCD、修正 BDE、反邊填空、新分支', () => {
    expect(classify12(seats('147'), seats('247'))).toBe('延伸');
    expect(classify12(seats('147'), seats('147'))).toBe('延伸');
    expect(classify12(seats('147'), seats('248'))).toBe('修正');
    // wiki-26〈反邊填空〉：1 家 168／138／147／169 → 279／249／258／278
    expect(classify12(seats('168'), seats('279'))).toBe('反邊');
    expect(classify12(seats('138'), seats('249'))).toBe('反邊');
    expect(classify12(seats('147'), seats('258'))).toBe('反邊');
    expect(classify12(seats('169'), seats('278'))).toBe('反邊');
    // wiki-24「1、2 的選擇完全不重複」147, 260：0 只挨著 1家自己 → 不算反邊
    expect(classify12(seats('147'), seats('260'))).toBe('新分支');
    expect(classify12(seats('148'), seats('259'))).toBe('反邊');
    expect(classify12(seats('148'), seats('269'))).toBe('新分支');
    expect(classify12(seats('147'), seats('230'))).toBe('新分支');
  });

  it('1-3：綜合／跟1-1／跟1-2／交集／第三分支', () => {
    const t1 = seats('147');
    const t2 = seats('248');
    expect(classify13(t1, t2, seats('317'))).toBe('跟1-1');
    expect(classify13(t1, t2, seats('328'))).toBe('跟1-2');
    expect(classify13(t1, t2, seats('378'))).toBe('綜合');
    expect(classify13(t1, t2, seats('34'))).toBe('交集');
    expect(classify13(t1, t2, seats('3'))).toBe('第三分支');
    expect(classify13(t1, t2, seats('359'))).toBe('第三分支');
  });

  it('平滑／極化：延伸＋接著前一家 = 平滑線；修正＋改掉前一家 = 極化線', () => {
    expect(shapeOf('延伸', '跟1-2')).toBe('平滑線');
    expect(shapeOf('修正', '跟1-1')).toBe('極化線');
    expect(shapeOf('修正', '跟1-2')).toBe('混合');
  });

  it('每一類都有具體的隊，而且全部真的屬於那一類；1-2、1-3 隊長都派自己', () => {
    expect(r1Teams(1, true)).toHaveLength(36);
    expect(r1Teams(1, false)).toHaveLength(84);
    expect(teamsOfClass(1, '自分散', []).map(teamText)).toEqual(['136', '137', '138', '139', '146', '147', '148', '149', '168', '169', '179']);
    for (const l of LINES) {
      if (l.c11 === null) continue;
      const pool1 = teamsOfClass(1, l.c11, []);
      expect(pool1.length).toBeGreaterThan(0);
      for (const t1 of pool1) {
        const pool2 = teamsOfClass(2, l.c12!, [t1]);
        expect(pool2.length, `${l.id} ${teamText(t1)}`).toBeGreaterThan(0);
        for (const t2 of pool2) {
          expect(t2).toContain(2);
          const pool3 = teamsOfClass(3, l.c13!, [t1, t2]);
          for (const t3 of pool3) expect(t3).toContain(3);
        }
      }
    }
  });

  it('同一類輪流挑：雜湊順序是排列，而且不同配置會挑到不同的隊', () => {
    const order = hashOrder(11, 'S-F-1', 7, 1);
    expect([...order].sort((a, b) => a - b)).toEqual([...Array(11).keys()]);
    const loyal = { role: 'loyal', merlinSees: [], thumbs: [] };
    const picked = new Set<string>();
    for (let c = 0; c < 200; c++) picked.add(teamText(pickTeam(1, '自分散', [], 'S-F-1', c, loyal).team!));
    expect(picked.size).toBe(11);
  });

  it('硬規則：梅林不派看得到的紅、派西第一局不派拇指；同一類都不行才退回', () => {
    expect(breaksHardRule([1, 4, 7], { role: 'merlin', merlinSees: [4], thumbs: [] })).toBe(true);
    expect(breaksHardRule([1, 4, 7], { role: 'percival', merlinSees: [], thumbs: [7, 9] })).toBe(true);
    expect(breaksHardRule([1, 4, 7], { role: 'assassin', merlinSees: [], thumbs: [] })).toBe(false);
    const merlin = { role: 'merlin', merlinSees: [3, 4, 6], thumbs: [] };
    for (let c = 0; c < 50; c++) {
      const p = pickTeam(1, '自分散', [], 'S-F-1', c, merlin);
      expect(p.team).not.toBeNull();
      expect(p.team!.some((s) => merlin.merlinSees.includes(s))).toBe(false);
    }
    // 梅林自己坐 1家、三根拇指 3、4、6 ＋ 7、8、9 都看得到：自分散全部違反 → 退回
    const blocked = pickTeam(1, '自分散', [], 'S-F-1', 0, { role: 'merlin', merlinSees: [3, 4, 6, 7, 8, 9], thumbs: [] });
    expect(blocked.team).toBeNull();
    expect(blocked.tries).toBe(11);
  });

  it('任意（R-R-R）：派自己＋任意 2 人，36 隊', () => {
    expect(teamsOfClass(2, '任意', [[1, 4, 7]])).toHaveLength(36);
    expect(teamsOfClass(3, '任意', [[1, 4, 7], [2, 4, 8]]).every((t) => t.includes(3))).toBe(true);
  });

  it('lineById 找不到時丟錯', () => {
    expect(lineById('S-F-1').c13).toBe('跟1-1');
    expect(() => lineById('nope')).toThrow();
  });
});

describe('ACD 位置與分塊', () => {
  it('位置 → 配置是一對一（完整 151,200）', () => {
    const seen = new Uint8Array(CONFIGS);
    for (let p = 0; p < CONFIGS; p++) seen[configAt(p)] = 1;
    expect(seen.reduce((a, b) => a + b, 0)).toBe(CONFIGS);
  });

  it('隊長位分組：梅林優先、再看派西', () => {
    expect(leaderGroup(['loyal', 'merlin', 'percival', 'loyal', 'loyal', 'loyal', 'loyal', 'assassin', 'morgana', 'mordred'])).toBe('梅林在1-3家');
    expect(leaderGroup(['percival', 'loyal', 'loyal', 'merlin'])).toBe('派西在1-3家');
    expect(leaderGroup(['assassin', 'loyal', 'loyal', 'merlin', 'percival'])).toBe('其他');
  });

  it('分塊剛好蓋滿範圍、不重疊', () => {
    let next = 100;
    for (let i = 0; i < 7; i++) {
      const r = blockRange(100, 1100, i, 7);
      expect(r.start).toBe(next);
      next = r.end;
    }
    expect(next).toBe(1100);
  });
});

describe('ACD 彙總', () => {
  const game = (o: 'R' | 'K' | 'B', fp: string, h2 = 5): AcdGame => ({ o, h: [6.9, 6.5, h2], id: [o === 'B' ? 1 : 0, 0.5], cls: [0, 1, 2], self: [1, 1], fb: 0, sw: 0, fp });
  const file = (start: number, lines: Record<string, AcdGame[]>): AcdBlockFile => {
    const out: AcdBlockFile = { schema: ACD_SCHEMA, format: 'acd-block', seed: 's', measure: true, start, end: start + 2, elapsedSec: 10, workers: 1, lines: {} };
    for (const [id, gs] of Object.entries(lines)) { const col = emptyColumn(); gs.forEach((g) => pushGame(col, g)); out.lines[id] = col; }
    return out;
  };

  it('成對差只算兩邊都有的配置', () => {
    const m = mergeBlocks([
      file(0, { base: [game('R', 'a'), game('B', 'b')], X: [game('B', 'x'), game('B', 'b')] }),
      file(2, { base: [game('K', 'c'), game('R', 'd')] }),
    ]);
    const base = m.lines.get('base')!;
    const sb = summarize('base', base);
    expect(sb.games).toBe(4);
    expect(sb.threeRed).toBe(0.5);
    expect(sb.hit).toBe(0.5);
    const sx = summarize('X', m.lines.get('X')!, base);
    expect(sx.vsBase!.n).toBe(2);
    expect(sx.vsBase!.blueWin.mean).toBe(0.5);
    expect(sx.vsBase!.threeRed.mean).toBe(-0.5);
    expect(sx.sameAsBase).toBe(0.5);
    expect(sx.cls12['修正']).toBe(1);
    expect(Object.values(sx.vsBase!.blueWinBy).reduce((a, x) => a + x.n, 0)).toBe(2);
  });

  it('重複的位置、不同的 seed 會丟錯', () => {
    const a = file(0, { base: [game('R', 'a'), game('B', 'b')] });
    expect(() => mergeBlocks([a, a])).toThrow();
    expect(() => mergeBlocks([a, { ...file(2, { base: [game('R', 'a'), game('B', 'b')] }), seed: 't' }])).toThrow();
  });
});

describe('代表性樣本組合（acd-subset.json）', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'acd-subset.json'), 'utf8'));

  it('四組 K 都在：位置和配置一致、不重複、權重為正而且加起來 = 1', () => {
    for (const k of [100, 300, 1000, 3000]) {
      const s = parseSubset(raw, k);
      expect(s.positions).toHaveLength(k);
      for (const pos of s.positions) expect(pos).toBeLessThan(25200); // 12 條開局線都有的位置（驗證用）
    }
    expect(() => parseSubset(raw, 500)).toThrow();
    const bad = JSON.parse(JSON.stringify(raw));
    bad.subsets['100'].configs[0] = (bad.subsets['100'].configs[0] + 1) % CONFIGS;
    expect(() => parseSubset(bad, 100)).toThrow();
  });

  it('樣本組合的特徵分布接近完整 ACD（梅林、派西各座位約 10%）', () => {
    const s = parseSubset(raw, 3000);
    for (const role of ['merlin', 'percival'] as const) {
      const share = new Array(10).fill(0);
      s.positions.forEach((pos, i) => { share[decodeConfig(configAt(pos)).indexOf(role)] += s.weights[i]; });
      for (const x of share) expect(Math.abs(x - 0.1)).toBeLessThan(0.02);
    }
  });

  it('分塊：有樣本組合時切樣本的位置，沒有時切 [from, to)', () => {
    const s = { k: 5, positions: [9, 3, 7, 1, 4], weights: [0.2, 0.2, 0.2, 0.2, 0.2] };
    expect([0, 1].flatMap((i) => blockPositions(0, 0, i, 2, s))).toEqual(s.positions);
    expect(blockPositions(10, 20, 1, 2, null)).toEqual([15, 16, 17, 18, 19]);
  });

  it('分塊檔帶位置清單時照清單合併，加權估計只算有打到的位置', () => {
    const game = (o: 'R' | 'K' | 'B'): AcdGame => ({ o, h: [-1, -1, -1], id: [-1, -1], cls: [0, 0, 0], self: [1, 1], fb: 0, sw: 0, fp: o });
    const col = emptyColumn();
    [game('R'), game('B'), game('K')].forEach((g) => pushGame(col, g));
    const f: AcdBlockFile = { schema: ACD_SCHEMA, format: 'acd-block', seed: 's', measure: false, start: 0, end: 0, elapsedSec: 1, workers: 1, positions: [40, 7, 900], lines: { base: col } };
    const m = mergeBlocks([f]).lines.get('base')!;
    expect(m.pos).toEqual([40, 7, 900]);
    const w = weightedSplit(m, { k: 4, positions: [7, 40, 900, 5], weights: [0.5, 0.25, 0.15, 0.1] });
    expect(w.games).toBe(3);
    expect(w.coverage).toBeCloseTo(0.9);
    expect(w.threeBlue).toBeCloseTo(0.5 / 0.9);
    expect(w.threeRed).toBeCloseTo(0.25 / 0.9);
    expect(w.merlinKilled).toBeCloseTo(0.15 / 0.9);
  });
});

describe('真人局的分類統計', () => {
  it('只算 1-1～1-3 都有派的線瓦／面瓦局，強者局看兩邊平均 PR', () => {
    const cache = {
      fields: ['cat', 'outcome', 'config', 'votes', 'lineup'],
      vocab: { category: ['線瓦', '娛樂'], outcome: ['三紅', '三藍死', '三藍活'] },
      games: [
        [0, 2, '234567', [[1, 1, '147', ''], [1, 2, '248', ''], [1, 3, '317', '']], [0, 0, [60, 60, 60, 60, 60, 60, 60, 60, 60, 60]]],
        [0, 0, '234567', [[1, 1, '147', ''], [1, 2, '248', '']], null],
        [1, 0, '234567', [[1, 1, '147', ''], [1, 2, '248', ''], [1, 3, '317', '']], null],
      ],
    };
    const g = parseHumanGames(cache);
    expect(g).toHaveLength(1);
    expect(g[0].strong).toBe(true);
    const s = studyHumans(g);
    expect(s.combos[0].key).toBe('自分散→修正→跟1-1');
    expect(s.combos[0].strong.B).toBe(1);
  });
});

describe('ACD 一局（真的打）', () => {
  const engine = new SelfPlayEngine();
  it('沒有指定組合時和擂台的 playTable 逐局相同；量資訊量不改變打法', async () => {
    for (const c of [0, 104729]) {
      const t = await quietly(() => playTable(engine, new Array(10).fill({ id: 'baike', profile: null }), `acd-t|c${c}`, decodeConfig(c)));
      const a = await quietly(() => playAcdGame(engine, 'acd-t', c, null));
      const m = await quietly(() => playAcdGame(engine, 'acd-t', c, null, { measure: true }));
      expect(a.fp).toBe(t.fingerprint);
      expect(m.fp).toBe(t.fingerprint);
      expect(m.h[0]).toBeGreaterThan(0);
      expect(m.h[0]).toBeLessThanOrEqual(Math.log2(126) + 1e-9);
    }
  }, 120_000);

  it('指定組合：走出來的 1-1～1-3 就是指定的類別', async () => {
    const line = lineById('S-N-2');
    for (const c of [5, 777]) {
      const g = await quietly(() => playAcdGame(engine, 'acd-t', c, line));
      if (g.fb > 0) continue;
      expect(g.cls[0]).toBe(0);
      if (g.cls[1] >= 0) expect(g.cls[1]).toBe(3);
      if (g.cls[2] >= 0) expect(g.cls[2]).toBe(2);
    }
  }, 120_000);
});

describe('引擎變體的開關（ACD_FLAGS，第 93 回合）', () => {
  it('沒有設定 = 空；k=v 給藍方、red.k=v 給紅方', () => {
    expect(acdVariantTuning({})).toEqual({ good: {}, evil: {} });
    expect(acdVariantTuning({ ACD_FLAGS: 'exactCopy93=0.9 red.ironBite93=2' })).toEqual({ good: { exactCopy93: 0.9 }, evil: { ironBite93: 2 } });
    expect(() => acdVariantTuning({ ACD_FLAGS: 'exactCopy93=7' })).toThrow();
  });
});
