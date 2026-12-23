import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_COHORT_CUTS } from '@avalon/shared/stats';
import i18n from '../src/i18n/index.ts';
import { HELP_NS, STAT_TOPIC_IDS } from '../src/i18n/help.ts';

// 網站文字（#553）：畫面上只放短句，長說明在說明區；中英文的 key 和變數要一致，每個「說明」連結都要有那一條。

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const read = (path) => readFileSync(`${SRC}${path}`, 'utf8');
const sources = readdirSync(SRC, { recursive: true })
  .map((f) => String(f).replaceAll('\\', '/'))
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => ({ f, text: read(f).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '') })); // 註解裡的例子不算

/** 巢狀物件 → { 'a.b.c': 字串 }；複數的 _one／_other 併成同一個 key（中文沒有複數）。 */
const flat = (tree, prefix = '', out = {}) => {
  for (const [k, v] of Object.entries(tree)) {
    if (v && typeof v === 'object') flat(v, `${prefix}${k}.`, out);
    else out[`${prefix}${k}`.replace(/_(one|other)$/, '')] = String(v);
  }
  return out;
};
/** 句子裡的變數；xxxEn 是同一個值的英文寫法。 */
const vars = (s) => [...new Set([...s.matchAll(/\{\{\s*(\w+)/g)].map((m) => m[1].replace(/En$/, '')))].sort();
const bundle = (lang, ns) => flat(i18n.getResourceBundle(lang, ns));
// 每一頁自己的文字（i18n/*.ts）也要載入，才看得到全部的 namespace
for (const f of readdirSync(`${SRC}i18n`)) if (/\.ts$/.test(f)) await import(`../src/i18n/${f}`);
const NAMESPACES = Object.keys(i18n.store.data['zh-TW']);

test('中英文的 key 一樣，每一句帶的變數也一樣', () => {
  assert.ok(NAMESPACES.length > 8, `只載入 ${NAMESPACES.length} 個 namespace`);
  for (const ns of NAMESPACES) {
    const zh = bundle('zh-TW', ns);
    const en = bundle('en', ns);
    assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort(), ns);
    // 量詞（{{unit}}：張、場……）英文不用
    for (const key of Object.keys(zh)) assert.deepEqual(vars(en[key]), vars(zh[key]).filter((v) => v !== 'unit' || vars(en[key]).includes(v)), `${ns}:${key}`);
  }
});

test('程式裡寫到的 key 都有文字（沒有的話，畫面會直接印出 key）', () => {
  const known = new Set(NAMESPACES.flatMap((ns) => Object.keys(bundle('zh-TW', ns))));
  // const K = 'analytics.cohort' 再接 `${K}.note`：這個檔自己的常數，或別的檔 export 的
  const constants = (text, start) => {
    const out = {};
    for (const [, name, value] of text.matchAll(new RegExp(`${start}const (\\w+) = '(?:\\w+:)?(\\w+(?:\\.\\w+)*)'`, 'g'))) (out[name] ??= []).push(value);
    return out;
  };
  const shared = Object.assign({}, ...sources.map(({ text }) => constants(text, 'export ')));
  let checked = 0;
  for (const { f, text } of sources) {
    const bases = { ...shared, ...constants(text, '') };
    for (const [, key, hasDefault] of text.matchAll(/(?:\bt\(\s*'|\bi18nKey=")(?:\w+:)?(\w+(?:\.\w+)*)['"]\s*(,\s*\{[^}]*\bdefaultValue\b)?/g)) {
      checked += 1;
      assert.ok(hasDefault || known.has(key), `${f}：${key} 沒有文字`);
    }
    for (const [, name, rest] of text.matchAll(/\bt\(\s*`\$\{(\w+)\}((?:\.\w+)+)`/g)) {
      if (!bases[name]) continue;
      checked += 1;
      assert.ok(bases[name].some((base) => known.has(base + rest)), `${f}：\`\${${name}}${rest}\` 沒有文字`);
    }
  }
  assert.ok(checked > 1000, `只檢查到 ${checked} 個 key`);
});

test('每個「說明」連結、ⓘ 的「完整說明」都指到說明頁裡有的那一條', () => {
  const helpPage = read('pages/HelpPage.tsx');
  const faq = Object.keys(i18n.getResourceBundle('zh-TW', HELP_NS).faq);
  const ids = new Set([...STAT_TOPIC_IDS, ...[...helpPage.matchAll(/\bid: '([\w-]+)'/g)].map((m) => m[1])]);
  for (const id of faq) assert.ok(helpPage.includes(`id: '${id}'`), `說明頁沒有放 ${id}`);
  assert.match(read('components/analysis/StatTermsHelp.tsx'), /STAT_TOPIC_IDS\.map\(id => \(\s*<Group key=\{id\} id=\{id\}/);
  let links = 0;
  for (const { f, text } of sources) {
    if (f === 'pages/HelpPage.tsx' || f === 'i18n/help.ts') continue;
    for (const [, id] of text.matchAll(/["'](help-[\w-]+)["']/g)) {
      links += 1;
      assert.ok(ids.has(id), `${f} 連到說明頁沒有的 ${id}`);
    }
  }
  assert.ok(links > 40, `只找到 ${links} 個連結`);
});

test('說明區的門檻數字都從程式帶進來，沒有漏帶的變數', () => {
  const component = read('components/analysis/StatTermsHelp.tsx');
  const given = component.slice(component.indexOf('const topicVars = {')).split('};')[0];
  for (const [key, text] of Object.entries(bundle('zh-TW', HELP_NS))) {
    // 只有統計條目的內文有帶數字；標題和問答不能有變數
    const allowed = /^topics\.[\w-]+\.body\./.test(key);
    for (const v of vars(text)) assert.ok(allowed && (v in DEFAULT_COHORT_CUTS || new RegExp(`\\b${v}\\b`).test(given)), `${key} 的 {{${v}}} 沒有帶`);
  }
});

test('畫面上的字：沒有內部代號、檔案路徑；太長的移到說明區', () => {
  const INTERNAL = /\bL1[34]\d\b|generate_cache|compute_|\bdocs\/|\.py\b|狀態 ok|split-half|signed EV|\bk = /;
  for (const lang of ['zh-TW', 'en']) {
    for (const ns of NAMESPACES) {
      if (ns === 'collab') continue; // 整段貼給 AI 的提示詞，本來就有檔案路徑
      for (const [key, text] of Object.entries(bundle(lang, ns))) {
        assert.doesNotMatch(text, INTERNAL, `${lang} ${ns}:${key}`);
        // 說明區、名詞表和完整研究是說明本身，不限
        if (lang !== 'zh-TW' || ns === HELP_NS || key.startsWith('statTerms.') || key.includes('.tabsa.study.')) continue;
        const length = [...text.replace(/\{\{[^}]*\}\}/g, '')].length;
        assert.ok(length <= 100, `${ns}:${key} 有 ${length} 個字，畫面上留一句，細節放 i18n/help.ts`);
      }
    }
  }
});
