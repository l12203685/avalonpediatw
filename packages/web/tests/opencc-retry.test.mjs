import assert from 'node:assert/strict';
import test from 'node:test';
import { createRetryableLoader, convertI18nString, convertResourceTree } from '../src/i18n/opencc.ts';

test('首次載入失敗後，下一次呼叫會重新執行載入器', async () => {
  let attempts = 0;
  const load = createRetryableLoader(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('暫時網路中斷');
    return 'loaded';
  });

  await assert.rejects(load(), /暫時網路中斷/);
  assert.equal(await load(), 'loaded');
  assert.equal(attempts, 2);
  assert.equal(await load(), 'loaded');
  assert.equal(attempts, 2);
});

test('同時切換簡體的請求只啟動一次載入', async () => {
  let attempts = 0;
  const load = createRetryableLoader(async () => {
    attempts += 1;
    await Promise.resolve();
    return { ready: true };
  });

  const first = load();
  const second = load();
  assert.strictEqual(first, second);
  assert.strictEqual(await first, await second);
  assert.equal(attempts, 1);
});

test('同步例外也能重試', async () => {
  let attempts = 0;
  const load = createRetryableLoader(() => {
    attempts += 1;
    if (attempts === 1) throw new Error('轉換器初始化失敗');
    return Promise.resolve('ready');
  });
  await assert.rejects(load(), /轉換器初始化失敗/);
  assert.equal(await load(), 'ready');
  assert.equal(attempts, 2);
});

test('資源轉換保留佔位符與原有資料結構', () => {
  const converter = (text) => text.replaceAll('繁體', '简体');
  assert.equal(convertI18nString('繁體 {{player}}', converter), '简体 {{player}}');
  const original = { title: '繁體', nested: ['繁體 {{count}}'] };
  assert.deepEqual(convertResourceTree(original, converter), {
    title: '简体',
    nested: ['简体 {{count}}'],
  });
  assert.equal(original.title, '繁體');
});
