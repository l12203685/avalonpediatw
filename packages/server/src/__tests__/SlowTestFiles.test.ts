/** 測試分給兩台機器跑（fixtures/slowTestFiles.ts、vitest.config.ts、.github/workflows/test.yml）：一個都不能漏、也不重複。 */
import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { FIRST_GROUP_ONLY, slowFirst, SLOW_TEST_FILES, splitTestFiles } from './fixtures/slowTestFiles';

const ROOT = path.resolve(__dirname, '..', '..');

function testFiles(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : testFiles(p);
    return /\.(test|spec)\.ts$/.test(e.name) ? [p] : [];
  });
}

const files = [...testFiles('src'), ...testFiles('scripts')];

describe('測試分成幾組', () => {
  it('名單上的檔都還在（改名、刪掉時一起改名單）', () => {
    expect([...Object.keys(SLOW_TEST_FILES), ...FIRST_GROUP_ONLY].filter((f) => !files.includes(f))).toEqual([]);
  });

  it.each([1, 2, 3])('分成 %i 組：每個檔剛好出現一次，跟傳進來的順序無關', (count) => {
    const groups = splitTestFiles(files, count);
    expect(groups).toHaveLength(count);
    expect(groups.flat().sort()).toEqual([...files].sort());
    expect(splitTestFiles([...files].reverse(), count)).toEqual(groups);
    for (const g of groups) expect(g.length).toBeGreaterThan(50);
  });

  it('要讀統計參考答案的檔都在第 1 組，而且沒有漏列', () => {
    const readers = files.filter((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').includes('process.env.AVALON_STATS_PARITY_DIR'));
    expect(readers.filter((f) => !f.endsWith('/SlowTestFiles.test.ts')).sort()).toEqual([...FIRST_GROUP_ONLY].sort());
    expect(splitTestFiles(files, 2)[0]).toEqual(expect.arrayContaining(FIRST_GROUP_ONLY));
  });

  it('最久的先跑，其他維持原本的順序', () => {
    expect(slowFirst(['src/b.test.ts', 'src/a.test.ts', 'src/ai/BlueRound42.test.ts'])).toEqual(['src/ai/BlueRound42.test.ts', 'src/b.test.ts', 'src/a.test.ts']);
  });

  it('自動測試的兩台機器合起來剛好是全部', () => {
    const yml = fs.readFileSync(path.resolve(ROOT, '..', '..', '.github', 'workflows', 'test.yml'), 'utf8');
    expect([...yml.matchAll(/--shard=(\d+)\/(\d+)/g)].map((m) => `${m[1]}/${m[2]}`)).toEqual(['1/2', '2/2']);
  });
});
