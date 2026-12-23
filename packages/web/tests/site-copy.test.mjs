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
  .map((f) => ({ f, text: read(f) }));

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
const LOCALES = ['common', 'game', 'leaderboard', 'profile'];

test('中英文的 key 一樣，每一句帶的變數也一樣', () => {
  for (const ns of [...LOCALES, HELP_NS]) {
    const zh = bundle('zh-TW', ns);
    const en = bundle('en', ns);
    assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort(), ns);
    // 量詞（{{unit}}：張、場……）英文不用
    for (const key of Object.keys(zh)) assert.deepEqual(vars(en[key]), vars(zh[key]).filter((v) => v !== 'unit' || vars(en[key]).includes(v)), `${ns}:${key}`);
  }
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
    for (const [, id] of text.matchAll(/\b(?:anchor|help|footnoteHelp)\s*=\s*(?:\{[^}]*?)?["'](help-[\w-]+)["']/g)) {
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
    for (const v of vars(text)) assert.ok(v in DEFAULT_COHORT_CUTS || new RegExp(`\\b${v}\\b`).test(given), `${key} 的 {{${v}}} 沒有帶`);
  }
});

test('畫面上的字：沒有內部代號、檔案路徑；太長的移到說明區', () => {
  const INTERNAL = /\bL1[34]\d\b|generate_cache|compute_|\bdocs\/|\.py\b|狀態 ok|split-half|signed EV|\bk = /;
  for (const lang of ['zh-TW', 'en']) {
    for (const ns of LOCALES) {
      for (const [key, text] of Object.entries(bundle(lang, ns))) {
        assert.doesNotMatch(text, INTERNAL, `${lang} ${ns}:${key}`);
        // 名詞表和完整研究是說明本身，不限
        if (lang !== 'zh-TW' || key.startsWith('statTerms.') || key.includes('.tabsa.study.')) continue;
        const length = [...text.replace(/\{\{[^}]*\}\}/g, '')].length;
        assert.ok(length <= 100, `${ns}:${key} 有 ${length} 個字，畫面上留一句，細節放 i18n/help.ts`);
      }
    }
  }
});
