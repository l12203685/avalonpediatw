/** 介面文字三種語言都要有（規則見 src/i18n/tx.ts）：新加的中文沒走翻譯、英文漏寫、變數對不上都會失敗。 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scanSource } from './support/untranslated.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const TEXT_DIR = `${SRC}i18n/locales/en/text/`;
const TX_SLOT = /\{(\d+)(?:\|[^|{}]*\|[^|{}]*)?\}/g;

/** 整個檔不檢查的，每一個都要寫原因。 */
const NOT_UI = {
  'i18n/': '字典本身，中英文由 site-copy.test.mjs 對',
  'data/': '百科文章、影片和舊網址對照：內容，不是介面',
  'hooks/useTx.ts': 'tx 本身',
  'utils/llmsTxt.ts': '給 AI 讀的說明檔，網站上不顯示',
};
// 只檢查指定的檔：node tests/translated-text.test.mjs 前面加 ONLY=pages/A.tsx,utils/b.ts（做到一半時用）
const only = process.env.ONLY?.split(',');

const files = readdirSync(SRC, { recursive: true }).map((f) => String(f).replaceAll('\\', '/'))
  .filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.d.ts') && !Object.keys(NOT_UI).some((p) => f.startsWith(p)))
  .sort();
const scanned = files.map((f) => ({ f, ...scanSource(f, readFileSync(`${SRC}${f}`, 'utf8')) })).filter(({ f }) => !only || only.includes(f));
const areas = readdirSync(TEXT_DIR).filter((f) => f.endsWith('.json')).map((f) => [f, JSON.parse(readFileSync(`${TEXT_DIR}${f}`, 'utf8'))]);
const slots = (s) => [...new Set([...s.matchAll(TX_SLOT)].map((m) => m[1]))].sort();

test('畫面上的中文都走翻譯', () => {
  assert.deepEqual(scanned.flatMap(({ f, problems }) => problems.map((p) => `${f}:${p.line} ${p.message}`)), []);
});

test('每一句都有英文，帶的變數一樣', () => {
  const en = Object.assign({}, ...areas.map(([, texts]) => texts));
  const missing = [];
  for (const { f, sentences } of scanned) {
    for (const { text, line } of sentences) {
      if (!en[text]) missing.push(`${f}:${line} 沒有英文：「${text}」`);
      else if (slots(en[text]).some((s) => !slots(text).includes(s)) || slots(text).some((s) => !slots(en[text]).includes(s))) missing.push(`${f}:${line} 變數對不上：「${text}」→ ${en[text]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('英文字典：同一句只有一種翻法，沒有用不到的，也真的會載入', { skip: Boolean(only) }, () => {
  const used = new Set(scanned.flatMap(({ sentences }) => sentences.map((s) => s.text)));
  const seen = new Map();
  const problems = [];
  for (const [file, texts] of areas) {
    for (const [zh, en] of Object.entries(texts)) {
      if (!used.has(zh)) problems.push(`${file} 用不到：「${zh}」`);
      if (seen.has(zh)) problems.push(`${file} 重複（${seen.get(zh)[0]} 已經有）：「${zh}」${seen.get(zh)[1] === en ? '' : `：${seen.get(zh)[1]} / ${en}`}`);
      seen.set(zh, [file, en]);
    }
  }
  assert.deepEqual(problems, []);
  const index = readFileSync(`${SRC}i18n/index.ts`, 'utf8');
  for (const [file] of areas) assert.ok(index.includes(`./locales/en/text/${file}`), `i18n/index.ts 沒有載入 ${file}`);
});

test('檢查本身：漏翻、放在最外層、寫錯樣板都抓得到；比對用的中文不管', () => {
  const messages = (code) => scanSource('a.tsx', code).problems.map((p) => p.message.replace(/[：:].*/, ''));
  assert.deepEqual(messages("const A = () => <p title='說明'>第 {n} 局</p>;"), ['沒翻譯', '沒翻譯', '沒翻譯']);
  assert.deepEqual(messages("const label = tx('重試');"), ['tx 在檔案最外層就算好了，換語言不會跟著換']);
  assert.deepEqual(messages("const rows = ids.map((id) => tx('重試'));"), ['tx 在檔案最外層就算好了（包在最外層呼叫的函式裡）']);
  assert.deepEqual(messages("const A = () => { const a = useMemo(() => tx('重試'), []); };"), ['useMemo 裡的 tx']);
  assert.deepEqual(messages('const f = () => tx(`第 ${n} 局`);'), ['tx(`…${}…`) 要寫成 tx`…${}…`']);
  assert.deepEqual(messages("const O = { get label() { return tx('重試'); } }; const f = () => tx`第 ${n} 局`;"), []);
  assert.deepEqual(messages("if (role === '梅林' || names.includes('忠臣')) { /* 不翻：存檔用的值 */ save('紅方'); }"), []);
  assert.deepEqual(scanSource('a.ts', 'const f = () => tx`第 ${n} 局，${a ? tx(\'贏\') : \'輸\'}`;').sentences.map((s) => s.text), ['第 {0} 局，{1}', '贏']);
});

test('分頁標題：繁體那句跟 index.html 一樣', () => {
  const html = readFileSync(`${SRC}../index.html`, 'utf8');
  const title = /<title>([^<]+)<\/title>/.exec(html)?.[1];
  assert.ok(readFileSync(`${SRC}hooks/usePageLanguage.ts`, 'utf8').includes(`tx('${title}')`));
});
