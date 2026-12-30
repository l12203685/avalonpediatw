import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// 每日更新、匯入、部署開頭都會先跑 Python 測試，沒過就整個停住。那些測試在 PR 沒跑到的話，合併時看不出來，
// 要等當天晚上更新失敗才知道（2026-12-29 牌譜更新就是這樣停了四次）。所以別的流程會跑的，Test & Lint 一定要先跑過。

const DIR = fileURLToPath(new URL('../../../.github/workflows/', import.meta.url));
const read = (file) => readFileSync(DIR + file, 'utf8').split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');

test('別的流程會跑的 Python 測試，PR 的 Test & Lint 都先跑過', () => {
  const inPr = new Set(read('test.yml').match(/\btest_\w+/g));
  const missing = [];
  let seen = 0;
  for (const file of readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f) && f !== 'test.yml')) {
    for (const [, path] of read(file).matchAll(/python3?\s+(\S*\btest_\w+\.py)\b/g)) {
      seen += 1;
      const name = basename(path, '.py');
      if (!inPr.has(name)) missing.push(`${file}：${path}`);
    }
  }
  assert.ok(seen >= 5, `只找到 ${seen} 支，抓法可能壞了`);
  assert.deepEqual(missing, [], '加進 .github/workflows/test.yml，不然這些只有合併以後才會跑到');
});
