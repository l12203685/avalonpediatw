import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_COHORT_CUTS } from '@avalon/shared/stats';
import i18n, { changeLocale, loadEnBundles } from '../src/i18n/index.ts';
import { convertResourceTree, getLoadedTwToCnConverter } from '../src/i18n/opencc.ts';
import { HELP_NS, STAT_TOPIC_IDS } from '../src/i18n/help.ts';
import { RATING_DEFAULTS } from '../src/components/analysis/radar/trendSeries.ts';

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
await loadEnBundles(); // 英文的 common／game／profile 平常切到英文才載入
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

test('簡體：每一個 namespace 都從繁體轉換，沒有漏掉的（以前練習頁整頁是繁體）', async () => {
  // 只有 index.ts 能直接放文字；每一頁的檔案走 registerNamespaceBundles，才會進簡體的轉換
  for (const f of readdirSync(`${SRC}i18n`)) if (/\.ts$/.test(f) && f !== 'index.ts') assert.doesNotMatch(read(`i18n/${f}`), /\.addResourceBundle\(/, `i18n/${f} 要用 registerNamespaceBundles`);
  try {
    await changeLocale('zh-CN');
    const convert = getLoadedTwToCnConverter();
    assert.ok(convert);
    for (const ns of NAMESPACES) assert.deepEqual(i18n.getResourceBundle('zh-CN', ns), convertResourceTree(i18n.getResourceBundle('zh-TW', ns), convert), ns);
    assert.notEqual(i18n.getResourceBundle('zh-CN', 'practice').setupTab, i18n.getResourceBundle('zh-TW', 'practice').setupTab);
  } finally {
    await changeLocale('zh-TW');
  }
});

test('程式裡寫到的 key 中英文都有文字（不能只靠 defaultValue：切到英文會看到中文）', () => {
  const known = Object.fromEntries(['zh-TW', 'en'].map((lang) => [lang, new Set(NAMESPACES.flatMap((ns) => Object.keys(bundle(lang, ns)).map((key) => `${ns}:${key}`)))]));
  // const K = 'analytics.cohort' 再接 `${K}.note`：這個檔自己的常數，或別的檔 export 的
  const constants = (text, start) => {
    const out = {};
    for (const [, name, value] of text.matchAll(new RegExp(`${start}const (\\w+) = '(?:\\w+:)?(\\w+(?:\\.\\w+)*)'`, 'g'))) (out[name] ??= []).push(value);
    return out;
  };
  const shared = Object.assign({}, ...sources.map(({ text }) => constants(text, 'export ')));
  const nsOf = Object.assign({}, ...sources.map(({ text }) => Object.fromEntries([...text.matchAll(/export const (\w+_NS) = '(\w+)'/g)].map(([, name, ns]) => [name, ns]))));
  let checked = 0;
  for (const { f, text } of sources) {
    const bases = { ...shared, ...constants(text, '') };
    // const { t: ts } = useTranslation(START_NS) → ts('…') 是 start 的 key；從別處傳進來的 t 不知道是哪一個 namespace，算給全部
    const opened = new Map();
    for (const [, names, list] of text.matchAll(/(\{[^{}]*\}) = useTranslation\(([^)]*)\)/g)) {
      const fn = /\bt: (\w+)/.exec(names)?.[1] ?? 't';
      const first = /^\[?\s*(?:'(\w+)'|(\w+_NS)\b)/.exec(list);
      opened.set(fn, [...(opened.get(fn) ?? []), first?.[1] ?? nsOf[first?.[2]] ?? 'common']);
    }
    const has = (fn, ns, key) => ['zh-TW', 'en'].every((lang) => (ns ? [ns] : opened.get(fn) ?? NAMESPACES).some((n) => known[lang].has(`${n}:${key}`)));
    for (const [, fn = 't', ns, key] of text.matchAll(/(?:\b(t|t[a-z])\(\s*'|\bi18nKey=")(?:(\w+):)?(\w+(?:[.-]\w+)*)['"]/g)) {
      if (fn !== 't' && !opened.has(fn)) continue;
      checked += 1;
      assert.ok(has(fn, ns, key), `${f}：${ns ? `${ns}:` : ''}${key} 沒有文字`);
    }
    for (const [, name, rest] of text.matchAll(/\bt\(\s*`\$\{(\w+)\}((?:\.\w+)+)`/g)) {
      if (!bases[name]) continue;
      checked += 1;
      assert.ok(bases[name].some((base) => has('t', undefined, base + rest)), `${f}：\`\${${name}}${rest}\` 沒有文字`);
    }
  }
  assert.ok(checked > 1000, `只檢查到 ${checked} 個 key`);
});

test('每個 key 都有人用（不用了就中英文一起刪）', () => {
  const CHAR = '[\\p{L}\\p{N}_.:-]';
  const PART = '[\\p{L}\\p{N}_-]*';
  const LITERAL = new RegExp(`(?:\\b(\\w+)\\(\\s*)?(?:'(${CHAR}+)'|"(${CHAR}+)"|\`((?:${CHAR}|\\$\\{[^{}\`]*\\})+)\`)`, 'gu');
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const constants = (text, start) => {
    const out = {};
    const found = text.matchAll(new RegExp(`${start}const (\\w+)(?:: [^=]+)? = (?:'(${CHAR}+)'|\`((?:${CHAR}|\\$\\{[^{}\`]*\\})+)\`)`, 'gu'));
    for (const [, name, plain, template] of found) (out[name] ??= []).push(plain ?? template);
    return out;
  };
  const shared = {};
  for (const { text } of sources) for (const [name, list] of Object.entries(constants(text, 'export '))) (shared[name] ??= []).push(...list);
  // `${K}.a.${x}` → 正規式：常數換成它的值，條件式拆成兩個，其他 ${…} 當一段；最後一段接在點後面時可以再往下
  const fill = (code, bases, depth) => {
    if (bases[code] && depth < 4) return bases[code].flatMap((v) => expand(v, bases, depth + 1));
    const arms = code.split(/\s\?\s|\s:\s/).slice(1).map((s) => /^'([^']*)'$/.exec(s.trim())?.[1]);
    return arms.length ? arms.map((s) => (s === undefined ? PART : escape(s))) : [PART];
  };
  const expand = (s, bases, depth = 0) => s.split(/(\$\{[^}]*\})/).filter(Boolean)
    .reduce((acc, part) => acc.flatMap((head) => (part.startsWith('${') ? fill(part.slice(2, -1), bases, depth) : [escape(part)]).map((v) => head + v)), ['']);

  const exact = new Set();
  const patterns = [];
  const tails = [];
  const opened = new Set();
  for (const { f, text } of sources) {
    if (f.startsWith('i18n/')) continue;
    const bases = { ...shared, ...constants(text, '') };
    // const { t: ts } = useTranslation(START_NS) → ts('…') 是 start 的 key；別的寫法算給這個檔打開的每一個 namespace，
    // 自己不開 namespace 的檔（組 key 的工具）算給全部
    const byName = new Map();
    for (const [, names, name, constant] of text.matchAll(/(\{[^{}]*\}) = useTranslation\(\[?\s*(?:'(\w+)'|(\w+_NS)\b)?/g)) {
      const fn = /\bt: (\w+)/.exec(names)?.[1] ?? 't';
      byName.set(fn, [...(byName.get(fn) ?? []), name ?? shared[constant]?.[0] ?? 'common']);
    }
    const own = [...byName.values()].flat();
    own.forEach((ns) => opened.add(ns));
    for (const [, fn, a, b, c] of text.matchAll(LITERAL)) for (const v of expand(a ?? b ?? c, bases)) {
      const named = NAMESPACES.find((ns) => v.startsWith(`${ns}:`));
      if (named) opened.add(named);
      const use = { ns: named ? [named] : byName.get(fn) ?? (own.length ? own : NAMESPACES), v: named ? v.slice(named.length + 1) : v };
      if (use.v.startsWith(PART)) tails.push({ ...use, re: new RegExp(`^(.+\\..+)${use.v.slice(PART.length)}$`, 'u') });
      else if (use.v.includes(PART)) patterns.push({ ...use, re: new RegExp(`^${use.v.endsWith(`\\.${PART}`) ? `${use.v.slice(0, -PART.length)}${CHAR}+` : use.v}$`, 'u') });
      else for (const ns of use.ns) exact.add(`${ns}:${use.v.replace(/\\(.)/g, '$1')}`);
    }
  }
  const direct = (ns, key) => exact.has(`${ns}:${key}`) || patterns.some((p) => p.ns.includes(ns) && p.re.test(key));
  // `${k}.title`：前半段要是別處寫到的
  const viaTail = (ns, key) => tails.some((p) => { const head = p.ns.includes(ns) && p.re.exec(key)?.[1]; return head && head !== key && direct(ns, head); });
  const unused = NAMESPACES.flatMap((ns) => Object.keys(bundle('zh-TW', ns)).filter((key) => {
    // 陣列（一段一段的說明，key 是 body.0、body.1…）整個拿出來用，去掉號碼再找一次
    return !opened.has(ns) || ![key, key.replace(/\.\d+$/, '')].some((k) => direct(ns, k) || viaTail(ns, k));
  }).map((key) => `${ns}:${key}`));
  assert.deepEqual(unused, []);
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
  // 「至少 10 票」「未滿 30 場」「3 個百分點以上」這種寫法只能用變數；遊戲規則（7 人以上的局）和公式（局數 ÷ 10，最多 100）不算
  const TYPED = {
    'zh-TW': /(?:至少|不到|不足|未滿|滿|少於|超過|最高只算|前後各|[≥≤<>])要?\s*\d|最多\s*\d+\s*%|\d+\s*(?:%|局|場|張|票|次|位|分|個\S{1,4}?)?\s*以上/,
    en: /\b(?:at least|under|fewer than|less than|more than|over|below|counts? at most(?: PR)?)\s+\d|[≥≤<>]\s*\d|\b\d+\+|\b\d+ or more\b(?! players)|\b\d+% [\w ]*at most/i,
  };
  for (const [lang, typed] of Object.entries(TYPED)) for (const [key, text] of Object.entries(bundle(lang, HELP_NS))) assert.doesNotMatch(text, typed, `${lang} ${key}`);
});

test('說明用的 Elo 設定跟 generate_cache.py 的 RATING_CONFIG 一樣', () => {
  const python = readFileSync(new URL('../../server/generate_cache.py', import.meta.url), 'utf8');
  const config = python.slice(python.indexOf('RATING_CONFIG: dict')).split(/^\}/m)[0];
  for (const [name, value] of Object.entries(RATING_DEFAULTS)) assert.equal(new RegExp(`"${name}": (\\d+)`).exec(config)?.[1], String(value), name);
});

test('認領的審核人一律叫「站長」（網站、LINE／DC 的回覆、文件）', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const files = [
    ...sources.filter(({ f }) => /claim/i.test(f)).map(({ f }) => `packages/web/src/${f}`), 'packages/web/src/pages/HelpPage.tsx',
    'packages/server/src/services/communityReports.ts', 'packages/server/src/bots/reports/commands.ts', 'packages/server/src/bots/help.ts', 'docs/BOT_SETUP.md', 'docs/BOTS.md',
  ];
  const isClaim = (line) => /認領|核准|主 ID/.test(line);
  let approver = 0;
  for (const f of files) for (const line of readFileSync(`${root}${f}`, 'utf8').split('\n').filter(isClaim)) {
    approver += Number(line.includes('站長'));
    assert.doesNotMatch(line, /管理者|管理員(?!頻道)/, `${f}：${line.trim().slice(0, 80)}`);
  }
  for (const ns of NAMESPACES) for (const [key, text] of Object.entries(bundle('zh-TW', ns))) if (isClaim(text)) assert.doesNotMatch(text, /管理者|管理員(?!頻道)/, `${ns}:${key}`);
  assert.ok(approver > 5, `只找到 ${approver} 行`);
});

test('畫面上的字：沒有內部代號、檔案路徑；太長的移到說明區', () => {
  const INTERNAL = /\bL1[34]\d\b|generate_cache|compute_|\bdocs\/|\.py\b|狀態 ok|split-half|signed EV|\bk = |快取|\bcaches?\b|stickiness/i;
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
  // 直接寫在元件裡的中文（行尾的註解不算）
  for (const { f, text } of sources) for (const line of text.split(/\r?\n/)) assert.doesNotMatch(line.replace(/\/\/ .*$/, ''), /快取/, `${f}：${line.trim().slice(0, 80)}`);
});
