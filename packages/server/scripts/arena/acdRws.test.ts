import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { SelfPlayEngine } from '../../src/ai/SelfPlayEngine';
import { quietly } from '../../src/arena/table';
import { playAcdGame } from './acdPlay';
import { estimateRws, parseRws, rwsAsSubset, rwsLine, rwsPaired } from './acdRws';
import { emptyColumn, mergeBlocks, pushGame, type AcdBlockFile } from './acdStats';
import { parseVariants } from './acdVariants';

const RWS = JSON.parse(fs.readFileSync(path.join(__dirname, 'acd-rws.json'), 'utf8'));
const onehot = (c: number): number[] => [0, 1, 2].map((j) => (j === c ? 1 : 0));

describe('RWS 樣本檔（scripts/acdRws.py build）', () => {
  it('四組 K 都過核對：位置 → 配置、層的大小加起來 = 151,200、權重 = 層權重 ÷ 層內局數', () => {
    for (const k of [300, 1000, 3000, 20000]) {
      const d = parseRws(RWS, k);
      expect(d.positions).toHaveLength(k);
      expect(d.seed).toBe('acd-2026-12-01');
      const tot = d.weights.reduce((a, b) => a + b, 0);
      expect(Math.abs(tot - 1)).toBeLessThan(1e-9);
      expect(rwsAsSubset(d).k).toBe(k);
    }
    expect(() => parseRws(RWS, 100)).toThrow();
    const bad = JSON.parse(JSON.stringify(RWS));
    bad.designs['300'].weights[0] *= 1.1;
    expect(() => parseRws(bad, 300)).toThrow();
  });

  it('估計和 acdRws.py 的 estimate 一樣（同一組人工資料）', () => {
    const d = parseRws(RWS, 300);
    const cfg: number[] = RWS.designs['300'].configs;
    const x = [...d.control].map((ch) => 'RKB'.indexOf(ch));
    const y = cfg.map((c, i) => (c % 5 === 0 ? (x[i] + 1) % 3 : x[i]));
    const all = estimateRws(d, y.map(onehot), d.stratum, [...d.control]);
    const py = { strat: [0.3663232405390791, 0.2830349151078964, 0.35064184435302453], reg: [0.3337468758244314, 0.3172857381587207, 0.348967386016848] };
    all.strat.forEach((v, c) => expect(v).toBeCloseTo(py.strat[c], 9));
    all.reg.forEach((v, c) => expect(v).toBeCloseTo(py.reg[c], 9));
    expect(all.coverage).toBeCloseTo(1, 9);
    // 只打了一半：層權重只算有打到的層
    const half = estimateRws(d, y.slice(0, 150).map(onehot), d.stratum.slice(0, 150), [...d.control.slice(0, 150)]);
    [0.26800409969159583, 0.36757422868664913, 0.36442167162175504].forEach((v, c) => expect(half.reg[c]).toBeCloseTo(v, 9));
    expect(half.coverage).toBeLessThan(1);
  });

  it('和對照一模一樣的線：迴歸估計 = 完整 ACD 的對照比例、標準誤 0；成對差 = 0', () => {
    const d = parseRws(RWS, 1000);
    const col = emptyColumn();
    col.o = d.control;
    const file: AcdBlockFile = { schema: 1, format: 'acd-block', seed: d.seed, measure: false, start: 0, end: 0, elapsedSec: 0, workers: 1, positions: d.positions, lines: { base: col } };
    const m = mergeBlocks([file]).lines.get('base')!;
    const e = rwsLine(d, m);
    const exact = [0, 1, 2].map((c) => d.strata.reduce((a, h) => a + (h.N / d.population) * h.ctrl[c], 0));
    e.reg.forEach((v, c) => expect(v).toBeCloseTo(exact[c], 6));
    e.regSe.forEach((v) => expect(v).toBeLessThan(1e-9));
    const p = rwsPaired(d, m, null);
    p.reg.forEach((v) => expect(Math.abs(v)).toBeLessThan(1e-12));
  });
});

describe('引擎變體（--variants）', () => {
  it('解析：開關、多個開關、另一個 seed；壞的寫法丟錯', () => {
    const v = parseVariants('IV:infoValue92=0.3,RP:redPlan92=1+infoCont92=0.5,S2:seed=rws-2');
    expect(v.get('IV')!.tuning).toEqual({ infoValue92: 0.3 });
    expect(v.get('RP')!.tuning).toEqual({ redPlan92: 1, infoCont92: 0.5 });
    expect(v.get('S2')!.seed).toBe('rws-2');
    expect(v.get('S2')!.tuning).toEqual({});
    expect(parseVariants(undefined).size).toBe(0);
    expect(() => parseVariants('IV')).toThrow();
    expect(() => parseVariants('base:infoValue92=0.3')).toThrow();
    expect(() => parseVariants('X:noSuchSwitch=1')).toThrow();
    expect(() => parseVariants('A:infoValue92=0.3,A:redPlan92=1')).toThrow();
  });

  it('沒有覆寫的變體和預設引擎逐局相同；有覆寫時同一個 seed 打（共同亂數）', async () => {
    const engine = new SelfPlayEngine();
    for (const c of [0, 104729]) {
      const a = await quietly(() => playAcdGame(engine, 'acd-t', c, null));
      const b = await quietly(() => playAcdGame(engine, 'acd-t', c, null, { tuning: {} }));
      expect(b.fp).toBe(a.fp);
    }
    const col = emptyColumn();
    pushGame(col, await quietly(() => playAcdGame(engine, 'acd-t', 5, null, { tuning: { infoValue92: 0.3 } })));
    expect(col.o).toHaveLength(1);
  }, 120_000);
});
