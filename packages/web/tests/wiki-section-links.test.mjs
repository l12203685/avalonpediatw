/**
 * 百科章節連結不分語言（#453 的做法接到現在的 main）：章節錨點一律是原文（正體）的錨點，簡體頁只換顯示的字；
 * 在簡體頁產生的舊連結（簡體錨點）也對得回原文的那一節。用真的文章、真的簡繁轉換表、真的 react-markdown 畫。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { WIKI_SECTION_ALIASES } from '../src/data/wikiRedirects.ts';
import { loadTwToCnConverter } from '../src/i18n/opencc.ts';
import { normalizeWikiMarkup } from '../src/utils/wikiMarkup.ts';
import { rehypeWikiHeadingIds, resolveWikiAnchor, wikiHeadingLocaleAliases, wikiHeadings } from '../src/utils/wikiSections.ts';

const toCn = await loadTwToCnConverter();
const articles = JSON.parse(readFileSync(new URL('../../server/wiki_data.json', import.meta.url), 'utf8')).map((a) => ({
  id: a.id,
  source: normalizeWikiMarkup(a.content ?? ''),
}));
const slugs = (markdown) => wikiHeadings(markdown).map((h) => h.slug);

/** What a page shows: heading ids and the code blocks' data-seats, in document order. */
function render(markdown, options) {
  const ids = [];
  const seats = [];
  const heading = ({ id }) => { ids.push(id); return null; };
  const components = Object.fromEntries(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((tag) => [tag, heading]));
  components.pre = (props) => { seats.push(props['data-seats']); return null; };
  renderToStaticMarkup(
    React.createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], rehypePlugins: [[rehypeWikiHeadingIds, options]], components }, markdown),
  );
  return { ids, seats };
}
/** The page in the display language, wired as components/WikiContent.tsx does. */
const page = (source, convert) => {
  const shown = convert ? convert(source) : source;
  return render(shown, { canonicalIds: convert ? wikiHeadingLocaleAliases(source, shown) : undefined });
};

test('真的文章：正體、簡體產生的連結，在正體（英文介面同一份）與簡體頁都打開同一節', () => {
  let links = 0;
  const wrong = [];
  for (const { id, source } of articles) {
    const pages = { tw: page(source).ids, cn: page(source, toCn).ids };
    for (const [by, made] of [['tw', slugs(source)], ['cn', slugs(toCn(source))]]) {
      made.forEach((section, i) => {
        const anchor = resolveWikiAnchor(source, section, toCn);
        for (const [on, ids] of Object.entries(pages)) {
          links += 1;
          if (ids.indexOf(anchor) !== i) wrong.push(`${id} ${by}→${on} ${section}`);
        }
      });
    }
  }
  assert.ok(links > 1000, `只檢查了 ${links} 個連結`);
  assert.deepEqual(wrong, []);
});

test('真的文章：原本的正體連結不變，不需要簡繁轉換表', () => {
  for (const { source } of articles) {
    const own = slugs(source);
    assert.deepEqual(page(source).ids, own);
    for (const section of own) assert.equal(resolveWikiAnchor(source, section), section);
  }
});

test('真的文章：牌譜的人數（data-seats）在簡體頁和正體頁一樣', () => {
  let named = 0;
  for (const { id, source } of articles) {
    const { seats } = page(source);
    named += seats.filter(Boolean).length;
    assert.deepEqual(page(source, toCn).seats, seats, id);
  }
  assert.ok(named > 0);
});

const FENCE = '```\n147\noox\n```';

test('原文錨點和 data-seats 一起給：重複標題、數字、表情符號、標題裡的標記', () => {
  const source = [
    '## 結論', FENCE, '## 🎯 派票範例二：8 人局', FENCE, '### 3.3 **結論**', FENCE, '### 換成 10 人局', FENCE, '## 結論', FENCE, '## 🏆', '## 🏆',
  ].join('\n\n');
  const own = ['結論', '🎯-派票範例二：8-人局', '3.3-結論', '換成-10-人局', '結論-2', '🏆', '🏆-2'];
  assert.deepEqual(slugs(source), own);
  assert.deepEqual(page(source, toCn), { ids: own, seats: [undefined, 8, 8, 10, undefined] });
  const shown = slugs(toCn(source));
  assert.equal(shown[4], '结论-2');
  assert.deepEqual(shown.map((s) => resolveWikiAnchor(source, s, toCn)), own);
});

test('不同的標題轉成同樣的簡體字：照順序各自對回原文；角色文章分成兩段畫也一樣', () => {
  const before = '## 後備\n\n## 結論\n';
  const after = '## 後備\n\n## 8 人局：后備\n\n' + FENCE + '\n\n## 后備\n';
  const source = `${before}\n${after}`;
  const own = ['後備', '結論', '後備-2', '8-人局：后備', '后備'];
  assert.deepEqual(slugs(source), own);
  const canonicalIds = wikiHeadingLocaleAliases(source, toCn(source));
  const first = render(toCn(before), { canonicalIds });
  const second = render(toCn(after), { after: toCn(before), canonicalIds });
  assert.deepEqual([...first.ids, ...second.ids], own);
  assert.deepEqual(second.seats, [8]);
});

test('改過名的標題：簡體的舊錨點也對到現在的標題', () => {
  let checked = 0;
  for (const { id, source } of articles) {
    const renamed = WIKI_SECTION_ALIASES[id] ?? {};
    for (const [old, now] of Object.entries(renamed)) {
      assert.equal(resolveWikiAnchor(source, toCn(old), toCn, renamed), now, `${id} ${old}`);
      checked += 1;
    }
  }
  assert.ok(checked > 0);
});

test('對不上就不猜：沒有的章節、標題數或層級不同', () => {
  assert.equal(resolveWikiAnchor('## 結論', '不存在', toCn), null);
  assert.equal(resolveWikiAnchor('## 結論', '结论'), null); // 轉換表還沒載入
  assert.equal(wikiHeadingLocaleAliases('## 結論\n## 後記', '## 结论').size, 0);
  assert.equal(wikiHeadingLocaleAliases('## 結論', '### 结论').size, 0);
});
