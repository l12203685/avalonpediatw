/** 進站就看英文、文字還在下載時又改語言：畫面用的語言要跟選的一樣。 */
import assert from 'node:assert/strict';
import test from 'node:test';

const saved = new Map([['avalonpediatw-locale', 'en']]);
const localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, String(v)), removeItem: (k) => saved.delete(k) };
Object.defineProperty(globalThis, 'localStorage', { value: localStorage, configurable: true });
globalThis.window = { localStorage };

const { default: i18n, changeLocale, firstTextReady } = await import('../src/i18n/index.ts');

test('上次選英文：第一個畫面前英文就載好，判斷語言的地方也是英文', async () => {
  await firstTextReady;
  assert.equal(i18n.language, 'en');
  assert.equal(i18n.resolvedLanguage, 'en');
  assert.ok(i18n.getResourceBundle('en', 'common'));
});

test('連按兩種語言：停在最後選的那一個', async () => {
  await Promise.all([changeLocale('zh-CN'), changeLocale('zh-TW')]);
  assert.equal(i18n.resolvedLanguage, 'zh-TW');
  assert.equal(saved.get('avalonpediatw-locale'), 'zh-TW');
});
