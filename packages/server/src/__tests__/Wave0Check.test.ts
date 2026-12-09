/**
 * Wave 0（#433）驗證工具自己的測試：缺格、重複、空檔、不同版本或種子續跑、來源不全、集合不完整，合併與比較都要失敗。
 */
import { describe, expect, it } from 'vitest';
import {
  FIXED_CONFIGS, cellFileName, cellProblem, compareRuns, manifestDiff, mergeCells, mergeRuns, planCells, receiptProblem, segmentDigest,
  type GameRow, type Manifest, type Receipt, type RunFile, type RunMeta,
} from '../../scripts/wave0Check';

const hex = (n: number, tag: string): string => (tag + n.toString(16)).padStart(64, '0').replace(/[^0-9a-f]/g, 'a');
const row = (g: number, salt = ''): GameRow => ({ a: hex(g, `a${salt}`), r: hex(g, `b${salt}`), n: 100 + g, w: g % 3 === 0 ? 'good' : 'evil' });
const META: RunMeta = {
  seed: '20261207', commit: 'a'.repeat(40), srcHash: 'b'.repeat(64), toolHash: 'c'.repeat(64), srcDirty: false, node: 'v22.0.0',
  bundleHash: '1'.repeat(64), tuningHash: '2'.repeat(64), envHash: '3'.repeat(64),
};
const cell = (name: string, g: number, meta: RunMeta | null = META, salt = ''): RunFile => {
  const games = [row(g, salt)];
  const run: RunFile = { [name]: { evilWins: games.filter((x) => x.w === 'evil').length, games, digest: segmentDigest(games), start: g } };
  if (meta) run._meta = meta;
  return run;
};
const N = 3;
const cells = (meta: RunMeta | null = META): { file: string; run: RunFile }[] =>
  FIXED_CONFIGS.flatMap((c, ci) => Array.from({ length: N }, (_, g) => ({ file: `c${ci}_g${g}.json`, run: cell(c, g, meta) })));
const STRICT = { strict: true, configs: FIXED_CONFIGS, start: 0, games: N };

describe('wave0Check.mergeRuns（嚴格）', () => {
  it('完整的 12 × N 格接得起來，帶著來源', () => {
    const m = mergeRuns(cells(), STRICT);
    expect(Object.keys(m).filter((k) => k !== '_meta').sort()).toEqual([...FIXED_CONFIGS].sort());
    expect(m._meta).toEqual(META);
  });
  it('沒有輸入、空的輸出（{}）失敗', () => {
    expect(() => mergeRuns([], STRICT)).toThrow(/沒有任何輸入/);
    expect(() => mergeRuns([...cells(), { file: 'empty.json', run: {} }], STRICT)).toThrow(/空檔/);
    expect(() => mergeRuns([...cells(), { file: 'meta-only.json', run: { _meta: META } }], STRICT)).toThrow(/空檔/);
  });
  it('缺一格失敗（中間、尾端、整個設定）', () => {
    const all = cells();
    expect(() => mergeRuns(all.filter((x) => x.file !== 'c5_g1.json'), STRICT)).toThrow(/缺局/);
    expect(() => mergeRuns(all.filter((x) => x.file !== 'c5_g2.json'), STRICT)).toThrow(/預期 3/);
    expect(() => mergeRuns(all.filter((x) => x.file !== 'c0_g0.json'), STRICT)).toThrow(/起始局號|缺局/);
    expect(() => mergeRuns(all.filter((x) => !x.file.startsWith('c7_')), STRICT)).toThrow(/設定集合不同/);
  });
  it('重複一格失敗', () => {
    expect(() => mergeRuns([...cells(), { file: 'dup.json', run: cell('knights', 1) }], STRICT)).toThrow(/局號重複/);
  });
  it('多出不在清單裡的設定失敗', () => {
    const extra = Array.from({ length: N }, (_, g) => ({ file: `x_g${g}.json`, run: cell('exploiter:new-one', g) }));
    expect(() => mergeRuns([...cells(), ...extra], STRICT)).toThrow(/設定集合不同/);
  });
  it('不同版本、不同種子、不同工具續跑的格子混進來失敗', () => {
    for (const other of [
      { ...META, commit: 'd'.repeat(40) }, { ...META, srcHash: 'e'.repeat(64) }, { ...META, seed: '1' }, { ...META, toolHash: 'f'.repeat(64) }, { ...META, node: 'v20.0.0' },
      { ...META, bundleHash: '9'.repeat(64) }, { ...META, tuningHash: '9'.repeat(64) }, { ...META, envHash: '9'.repeat(64) },
    ]) {
      const mixed = cells().map((x) => (x.file === 'c3_g1.json' ? { file: x.file, run: cell(FIXED_CONFIGS[3], 1, other) } : x));
      expect(() => mergeRuns(mixed, STRICT)).toThrow(/來源和其他檔不同/);
    }
  });
  it('沒有來源、來源是 unknown、提交不是 40 碼、工作區不乾淨都失敗', () => {
    expect(() => mergeRuns(cells(null), STRICT)).toThrow(/沒有來源/);
    expect(() => mergeRuns(cells({ ...META, commit: 'unknown' }), STRICT)).toThrow(/unknown/);
    expect(() => mergeRuns(cells({ ...META, commit: 'abc1234' }), STRICT)).toThrow(/40 碼/);
    expect(() => mergeRuns(cells({ ...META, srcDirty: true }), STRICT)).toThrow(/不乾淨/);
  });
  it('段的內容被動過（雜湊格式、摘要、勝場、0 局）失敗', () => {
    const tamper = (f: (r: RunFile) => void): { file: string; run: RunFile }[] => cells().map((x) => {
      if (x.file !== 'c2_g0.json') return x;
      const run = JSON.parse(JSON.stringify(x.run)) as RunFile;
      f(run);
      return { file: x.file, run };
    });
    const name = FIXED_CONFIGS[2];
    expect(() => mergeRuns(tamper((r) => { (r[name] as { games: GameRow[] }).games[0].a = 'xyz'; }), STRICT)).toThrow(/雜湊格式/);
    expect(() => mergeRuns(tamper((r) => { (r[name] as { digest: string }).digest = '0'.repeat(64); }), STRICT)).toThrow(/摘要/);
    expect(() => mergeRuns(tamper((r) => { (r[name] as { evilWins: number }).evilWins += 1; }), STRICT)).toThrow(/勝場/);
    expect(() => mergeRuns(tamper((r) => { (r[name] as { games: GameRow[] }).games = []; }), STRICT)).toThrow(/0 局/);
  });
});

describe('wave0Check.compareRuns（嚴格）', () => {
  const full = (): RunFile => mergeRuns(cells(), STRICT);
  it('兩份相同：全部一致，而且真的比了 12 × N 格', () => {
    const r = compareRuns(full(), full(), STRICT);
    expect(r).toMatchObject({ bad: 0, compared: FIXED_CONFIGS.length * N });
  });
  it('原始碼版本不同但結果相同：可以比（基準對候選）', () => {
    const B = full();
    B._meta = { ...META, commit: 'd'.repeat(40), srcHash: 'e'.repeat(64), bundleHash: '8'.repeat(64), tuningHash: '7'.repeat(64) };
    expect(compareRuns(full(), B, STRICT).bad).toBe(0);
  });
  it('有一格不同：回報那一格', () => {
    const B = mergeRuns(cells().map((x) => (x.file === 'c4_g2.json' ? { file: x.file, run: cell(FIXED_CONFIGS[4], 2, META, 'z') } : x)), STRICT);
    const r = compareRuns(full(), B, STRICT);
    expect(r.bad).toBe(1);
    expect(r.perConfig.find((x) => x.name === FIXED_CONFIGS[4])!.diff).toEqual([2]);
  });
  it('兩邊都空、一邊空、只有來源沒有設定：失敗（不會回報一致）', () => {
    expect(() => compareRuns({}, {}, STRICT)).toThrow(/空集合/);
    expect(() => compareRuns({}, {})).toThrow(/空集合/);
    expect(() => compareRuns(full(), {}, STRICT)).toThrow(/空集合/);
    expect(() => compareRuns({ _meta: META }, { _meta: META }, STRICT)).toThrow(/空集合/);
  });
  it('兩邊缺同樣的格、同樣少一個設定、同樣只有部分局：失敗', () => {
    const drop = (pred: (f: string) => boolean): RunFile => mergeRuns(cells().filter((x) => !pred(x.file)), {});
    const withMeta = (r: RunFile): RunFile => ({ ...r, _meta: META });
    expect(() => compareRuns(withMeta(drop((f) => f.startsWith('c7_'))), withMeta(drop((f) => f.startsWith('c7_'))), STRICT)).toThrow(/設定集合不同/);
    expect(() => compareRuns(withMeta(drop((f) => f.endsWith('_g2.json'))), withMeta(drop((f) => f.endsWith('_g2.json'))), STRICT)).toThrow(/預期 3/);
  });
  it('種子不同、工具不同、Node 不同、缺來源、工作區不乾淨：失敗', () => {
    const withMeta = (m: RunMeta | undefined): RunFile => { const r = full(); if (m) r._meta = m; else delete r._meta; return r; };
    expect(() => compareRuns(full(), withMeta({ ...META, seed: '2' }), STRICT)).toThrow(/種子不同/);
    expect(() => compareRuns(full(), withMeta({ ...META, toolHash: 'f'.repeat(64) }), STRICT)).toThrow(/工具不同/);
    expect(() => compareRuns(full(), withMeta({ ...META, node: 'v20.0.0' }), STRICT)).toThrow(/Node 版本不同/);
    expect(() => compareRuns(full(), withMeta({ ...META, envHash: '9'.repeat(64) }), STRICT)).toThrow(/執行環境不同/);
    expect(() => compareRuns(full(), withMeta(undefined), STRICT)).toThrow(/沒有來源/);
    expect(() => compareRuns(full(), withMeta({ ...META, srcDirty: true }), STRICT)).toThrow(/不乾淨/);
  });
  it('嚴格模式不能只比重疊的部分；非嚴格的重疊比對沒有重疊時失敗', () => {
    expect(() => compareRuns(full(), full(), STRICT, true)).toThrow(/--overlap/);
    const late = mergeRuns(FIXED_CONFIGS.map((c, ci) => ({ file: `l${ci}`, run: cell(c, 50) })), {});
    expect(() => compareRuns(full(), late, {}, true)).toThrow(/沒有重疊/);
    expect(() => compareRuns(full(), late, {})).toThrow(/局號範圍不同/);
  });
});

describe('wave0Check 冷啟動的格子（對 manifest、對檔名、對自己記的設定與局號）', () => {
  const MANIFEST: Manifest = { ...META, start: 0, games: N, configs: [...FIXED_CONFIGS] };
  const coldCell = (ci: number, g: number, meta: RunMeta = META): RunFile => ({ ...cell(FIXED_CONFIGS[ci], g, meta), _cell: { config: FIXED_CONFIGS[ci], game: g } });
  const dir = (meta: RunMeta = META): Map<string, RunFile> => {
    const m = new Map<string, RunFile>();
    FIXED_CONFIGS.forEach((_, ci) => { for (let g = 0; g < N; g++) m.set(cellFileName(ci, g), coldCell(ci, g, meta)); });
    return m;
  };
  const asCells = (m: Map<string, RunFile | undefined>): { file: string; run: RunFile | undefined }[] => [...m].map(([file, run]) => ({ file, run }));

  it('完整的一批：每一格都合格，接得起來，來源就是 manifest', () => {
    const d = dir();
    for (const [name, run] of d) expect(cellProblem(name, run, MANIFEST)).toBeNull();
    const merged = mergeCells(asCells(d), MANIFEST);
    expect(merged._meta).toEqual(META);
    expect(merged._cell).toBeUndefined();
    expect(planCells([...d.keys()], (n) => d.get(n), MANIFEST)).toEqual({ missing: [], bad: [] });
  });
  it('各格彼此一致、但和 manifest 的版本／種子／工具／打包檔／調參／環境不同：失敗', () => {
    for (const other of [
      { ...META, commit: 'd'.repeat(40) }, { ...META, srcHash: 'e'.repeat(64) }, { ...META, seed: '1' }, { ...META, toolHash: 'f'.repeat(64) },
      { ...META, bundleHash: '9'.repeat(64) }, { ...META, tuningHash: '9'.repeat(64) }, { ...META, envHash: '9'.repeat(64) }, { ...META, node: 'v20.0.0' },
    ]) {
      const d = dir(other);
      expect(() => mergeCells(asCells(d), MANIFEST)).toThrow(/來源和 manifest 不同/);
      const plan = planCells([...d.keys()], (n) => d.get(n), MANIFEST);
      expect(plan.bad).toHaveLength(FIXED_CONFIGS.length * N);
      expect(plan.missing).toHaveLength(FIXED_CONFIGS.length * N);
    }
  });
  it('交換兩個格檔的檔名（不同設定、或不同局號）：失敗', () => {
    for (const [x, y] of [[cellFileName(0, 1), cellFileName(5, 1)], [cellFileName(3, 0), cellFileName(3, 2)]]) {
      const d = dir();
      const a = d.get(x)!;
      d.set(x, d.get(y)!);
      d.set(y, a);
      expect(cellProblem(x, d.get(x), MANIFEST)).toMatch(/格檔記的是/);
      expect(() => mergeCells(asCells(d), MANIFEST)).toThrow(/格檔記的是/);
    }
  });
  it('全部 12 種設定的檔名整批輪換：失敗', () => {
    const d = dir();
    const rotated = new Map<string, RunFile>();
    FIXED_CONFIGS.forEach((_, ci) => { for (let g = 0; g < N; g++) rotated.set(cellFileName(ci, g), d.get(cellFileName((ci + 1) % FIXED_CONFIGS.length, g))!); });
    expect(() => mergeCells(asCells(rotated), MANIFEST)).toThrow(/格檔記的是/);
  });
  it('格檔自己記的設定局號被改成和檔名一樣、但內容是別的設定：失敗', () => {
    const d = dir();
    const name = cellFileName(0, 1);
    d.set(name, { ...d.get(cellFileName(5, 1))!, _cell: { config: FIXED_CONFIGS[0], game: 1 } });
    expect(cellProblem(name, d.get(name), MANIFEST)).toMatch(/應該只有/);
  });
  it('沒有 _cell、內容不只一局、局號不在範圍、不認得的檔、讀不出來的檔：失敗', () => {
    const name = cellFileName(2, 1);
    const good = coldCell(2, 1);
    const noCell: RunFile = { ...good };
    delete noCell._cell;
    expect(cellProblem(name, noCell, MANIFEST)).toMatch(/_cell/);
    expect(cellProblem(cellFileName(2, N), coldCell(2, N), MANIFEST)).toMatch(/不在 manifest 的範圍/);
    expect(cellProblem('c99_g00000.json', good, MANIFEST)).toMatch(/不在 manifest/);
    expect(cellProblem(name, undefined, MANIFEST)).toMatch(/不是有效的輸出/);
    const d = dir();
    const plan = planCells([...d.keys(), 'stray.json'], (n) => (n === name ? undefined : d.get(n)), MANIFEST);
    expect(plan.bad.map((b) => b.name).sort()).toEqual([name, 'stray.json'].sort());
    expect(plan.missing.map((x) => x.name)).toEqual([name]);
    expect(() => mergeCells([...asCells(d), { file: 'stray.json', run: good }], MANIFEST)).toThrow(/不在這次執行的預期格檔裡/);
  });
  it('缺一格：合併失敗，盤點列出那一格', () => {
    const d = dir();
    d.delete(cellFileName(7, 2));
    expect(() => mergeCells(asCells(d), MANIFEST)).toThrow(/缺 1 格/);
    expect(planCells([...d.keys()], (n) => d.get(n), MANIFEST).missing).toEqual([{ name: cellFileName(7, 2), config: FIXED_CONFIGS[7], game: 2 }]);
  });
  it('manifest 不同（續跑換了版本、種子、範圍、打包檔）會被指出來', () => {
    expect(manifestDiff(MANIFEST, { ...MANIFEST })).toBeNull();
    expect(manifestDiff(MANIFEST, { ...MANIFEST, seed: '1' })).toMatch(/seed/);
    expect(manifestDiff(MANIFEST, { ...MANIFEST, commit: 'd'.repeat(40) })).toMatch(/commit/);
    expect(manifestDiff(MANIFEST, { ...MANIFEST, bundleHash: '9'.repeat(64) })).toMatch(/bundleHash/);
    expect(manifestDiff(MANIFEST, { ...MANIFEST, tuningHash: '9'.repeat(64) })).toMatch(/tuningHash/);
    expect(manifestDiff(MANIFEST, { ...MANIFEST, games: N + 1 })).toMatch(/範圍/);
  });
  it('完成回條：沒有、雜湊對不上、格數不對、來源對不上都失敗', () => {
    const cold = mergeCells(asCells(dir()), MANIFEST);
    const ok: Receipt = { manifest: MANIFEST, coldSha256: 'a'.repeat(64), cells: FIXED_CONFIGS.length * N, finishedAt: '2026-12-07T00:00:00Z' };
    expect(receiptProblem('a'.repeat(64), cold, ok)).toBeNull();
    expect(receiptProblem('a'.repeat(64), cold, undefined)).toMatch(/沒有完成回條/);
    expect(receiptProblem('b'.repeat(64), cold, ok)).toMatch(/雜湊和實際不同/);
    expect(receiptProblem('a'.repeat(64), cold, { ...ok, cells: 5 })).toMatch(/格數/);
    expect(receiptProblem('a'.repeat(64), cold, { ...ok, manifest: { ...MANIFEST, commit: 'd'.repeat(40) } })).toMatch(/來源和回條不同/);
  });
});
