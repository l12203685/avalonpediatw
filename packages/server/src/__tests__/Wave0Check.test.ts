/**
 * Wave 0（#433）驗證工具自己的測試：缺格、重複、空檔、不同版本或種子續跑、來源不全、集合不完整，合併與比較都要失敗。
 */
import { describe, expect, it } from 'vitest';
import { FIXED_CONFIGS, compareRuns, mergeRuns, segmentDigest, type GameRow, type RunFile, type RunMeta } from '../../scripts/wave0Check';

const hex = (n: number, tag: string): string => (tag + n.toString(16)).padStart(64, '0').replace(/[^0-9a-f]/g, 'a');
const row = (g: number, salt = ''): GameRow => ({ a: hex(g, `a${salt}`), r: hex(g, `b${salt}`), n: 100 + g, w: g % 3 === 0 ? 'good' : 'evil' });
const META: RunMeta = { seed: '20261207', commit: 'a'.repeat(40), srcHash: 'b'.repeat(64), toolHash: 'c'.repeat(64), srcDirty: false, node: 'v22.0.0' };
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
    for (const other of [{ ...META, commit: 'd'.repeat(40) }, { ...META, srcHash: 'e'.repeat(64) }, { ...META, seed: '1' }, { ...META, toolHash: 'f'.repeat(64) }, { ...META, node: 'v20.0.0' }]) {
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
    B._meta = { ...META, commit: 'd'.repeat(40), srcHash: 'e'.repeat(64) };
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
