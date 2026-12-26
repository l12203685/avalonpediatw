/**
 * 百科舊式 HTML → 網站樣式（packages/web/src/utils/wikiMarkup.ts，Edward 2026-10-28）。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import WIKI_DATA from '../../wiki_data.json';
import { hasWikiLayers, normalizeWikiMarkup, wikiArticleId, wikiArticleRef, wikiBlockLayer, wikiExcerpt, wikiLayerOf, wikiSearchText, wikiShortTitle, wikiUrlTransform } from '../../../web/src/utils/wikiMarkup';

describe('normalizeWikiMarkup', () => {
  it('a run of whole-line red text becomes a warning callout (the 點跳夾 notice)', () => {
    const src = [
      '# <font color=#FF0000>注意！！！</font>',
      '',
      '* <font color=#FF0000>此方法不代表唯一玩法</font>',
      '* <font color=#FF0000>Ed: 強烈建議不要過度使用或解讀</font>',
    ].join('\n');
    // The blank line breaks the run: the heading alone is inline-colored, the two list items are one callout.
    const out = normalizeWikiMarkup(src);
    expect(out).not.toMatch(/<font/);
    expect(out).toContain('> ⚠️ 此方法不代表唯一玩法');
    expect(out).toContain('> - Ed: 強烈建議不要過度使用或解讀');
  });

  it('inline colors become pseudo-links with a semantic color; <br> becomes a line break', () => {
    const out = normalizeWikiMarkup('重點是<font color=#FF0000>**平衡**</font>，藍方<font color=#0000ff>好人</font><br>下一行');
    expect(out).toBe('重點是[**平衡**](wiki-color:red)，藍方[好人](wiki-color:blue)  \n下一行');
  });

  it('HackMD front matter and [TOC] are dropped', () => {
    const out = normalizeWikiMarkup('---\ntitle: x\n最後編輯者: someone\n---\n[TOC]\n\n正文');
    expect(out.trim()).toBe('正文');
  });

  it('both front matter blocks of a HackMD export are dropped, a later --- rule stays', () => {
    const src = '---\ntitle: a\ntags: [x]\n\n---\n\n---\ntitle: b\ntags: x\n---\n# 標題\n\n---\n\n下一段';
    expect(normalizeWikiMarkup(src)).toBe('# 標題\n\n---\n\n下一段');
  });

  it('HTML comments (text commented out in HackMD) are not shown', () => {
    const src = '## 亞瑟的忠臣\n<!-- * 可以說是這個遊戲最重要的角色\n* 遊戲一開始…    -->\n* 任務派票就是選你視角中的"好人"\n* 文字 <!-- 註解 --> 後面';
    const out = normalizeWikiMarkup(src);
    expect(out).not.toMatch(/<!--|-->|最重要的角色|註解/);
    expect(out).toContain('* 任務派票就是選你視角中的"好人"');
    expect(out).toContain('* 文字後面');
  });

  it('the url transform keeps only our color scheme and article links', () => {
    const fallback = (u: string) => (u.startsWith('javascript:') ? '' : u);
    expect(wikiUrlTransform('wiki-color:red', fallback)).toBe('wiki-color:red');
    expect(wikiUrlTransform('wiki:wiki-57', fallback)).toBe('wiki:wiki-57');
    expect(wikiUrlTransform('javascript:alert(1)', fallback)).toBe('');
  });

  it('標記在句子裡當名詞講時字要留著，不然畫面只剩「（表格：）」', () => {
    expect(normalizeWikiMarkup('（表格：【經驗】）')).toBe('（表格：經驗[](wiki-tag:exp)）');
    expect(normalizeWikiMarkup('本節屬於【經驗】。')).toBe('本節屬於經驗[](wiki-tag:exp)。');
    expect(normalizeWikiMarkup('* 第一局票很少【經驗】。')).toBe('* 第一局票很少[](wiki-tag:exp)。');
    expect(normalizeWikiMarkup('先記住立場【經驗】：')).toBe('先記住立場[](wiki-tag:exp)：');
  });

  it('內文直接寫的文章代號變成連結；標題、程式碼、原本就是連結的不動', () => {
    expect(normalizeWikiMarkup('（wiki-203、wiki-50）')).toBe('（[wiki-203](wiki:wiki-203)、[wiki-50](wiki:wiki-50)）');
    expect(normalizeWikiMarkup('wiki-90「該說謊沒說謊」')).toBe('[wiki-90](wiki:wiki-90)「該說謊沒說謊」');
    for (const same of ['## 照 wiki-26 做', '`wiki-26`', '[看這篇](wiki:wiki-26#1-1)', 'https://x.test/#wiki=wiki-26', 'https://x.test/w/wiki-26/']) {
      expect(normalizeWikiMarkup(same)).toBe(same);
    }
  });

  it('文章代號顯示成文章名字：每一篇的短名都不一樣，也不會只剩「角色玩法」', () => {
    expect(wikiShortTitle('湖中女神 - 規則、湖誰、怎麼讀與各比分的湖法')).toBe('湖中女神');
    expect(wikiShortTitle('角色玩法 - 梅林')).toBe('梅林');
    expect(wikiShortTitle('阿瓦隆規則說明書（10 人局）')).toBe('阿瓦隆規則說明書（10 人局）');
    const names = (WIKI_DATA as { title: string }[]).map((a) => wikiShortTitle(a.title));
    expect(new Set(names).size).toBe(names.length);
  });

  it('畫面上看不到代號了，文章裡就不能再教人認代號（例：「括號裡的 wiki-xx 是相關文章」）', () => {
    for (const article of WIKI_DATA as { id: string; content: string }[]) {
      expect(article.content, article.id).not.toMatch(/\bwiki-(?:x+|N|\?+)/i);
    }
  });

  it('文章裡的連結是 <a>：句子太長時跟著字換行，也能另開分頁', () => {
    const src = readFileSync(new URL('../../../web/src/components/WikiContent.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/<a\s+href=\{wikiHash\(target\.id, ref\.section\)\}/);
  });

  it('layer markers become empty wiki-tag: links; old labels map to 邏輯／經驗, 時效 disappears, list nesting stays', () => {
    const src = [
      '- 【邏輯】壞人總數只有 4：',
      '  - 三類全部成立 ⇒ 不可能',
      '- 文字。【經驗】',
      '- 遊戲認知：【建議】說明',
      '- 【規則】規則書寫明 【時效】',
      '- 【慣例】【本站立場】【百科建議】',
      '```',
      '【邏輯】程式碼裡不動',
      '```',
    ].join('\n');
    expect(normalizeWikiMarkup(src).split('\n')).toEqual([
      '- [](wiki-tag:logic)壞人總數只有 4：',
      '  - 三類全部成立 ⇒ 不可能',
      '- 文字。[](wiki-tag:exp)',
      '- 遊戲認知：[](wiki-tag:exp)說明',
      '- [](wiki-tag:logic)規則書寫明 ',
      '- [](wiki-tag:exp)[](wiki-tag:exp)[](wiki-tag:exp)',
      '```',
      '【邏輯】程式碼裡不動',
      '```',
    ]);
    expect(hasWikiLayers(normalizeWikiMarkup('- 【經驗】x'))).toBe(true);
    expect(hasWikiLayers(normalizeWikiMarkup('- 【時效】x'))).toBe(false);
    expect(wikiLayerOf('wiki-tag:logic')).toBe('logic');
    expect(wikiLayerOf('wiki-tag:rule')).toBeNull();
    expect(wikiLayerOf('https://x')).toBeNull();
  });

  it('a block takes the layer of a marker in its own content, not in its nested list', () => {
    const mark = (layer: string) => ({ type: 'element', tagName: 'a', properties: { href: `wiki-tag:${layer}` }, children: [] });
    const text = (value: string) => ({ type: 'text', value });
    const nested = { type: 'element', tagName: 'ul', children: [{ type: 'element', tagName: 'li', children: [mark('exp'), text('子項目')] }] };
    expect(wikiBlockLayer({ type: 'element', tagName: 'li', children: [mark('logic'), text('壞人總數'), nested] })).toEqual({ layer: 'logic', alone: false });
    expect(wikiBlockLayer({ type: 'element', tagName: 'li', children: [text('沒有標記'), nested] })).toBeNull();
    // loose list item: the marker sits inside its paragraph
    expect(wikiBlockLayer({ type: 'element', tagName: 'li', children: [{ type: 'element', tagName: 'p', children: [text('結尾。'), mark('exp')] }] })).toEqual({ layer: 'exp', alone: false });
    // a table cell holding only the marker shows the label itself
    expect(wikiBlockLayer({ type: 'element', tagName: 'td', children: [text(' '), mark('logic'), text(' ')] })).toEqual({ layer: 'logic', alone: true });
    expect(wikiBlockLayer(undefined)).toBeNull();
  });

  it('wiki: links name an article id; other hrefs are not article links', () => {
    expect(wikiArticleId('wiki:wiki-57')).toBe('wiki-57');
    expect(wikiArticleId('wiki-color:red')).toBeNull();
    expect(wikiArticleId('https://hackmd.io/x')).toBeNull();
    expect(wikiArticleId('wiki:')).toBeNull();
    expect(wikiArticleId(undefined)).toBeNull();
  });

  it('wiki: links may name a section (2026-11-11); react-markdown hands it over percent-encoded', () => {
    const sec = '四、內黑的用途';
    expect(wikiArticleRef('wiki:wiki-148')).toEqual({ id: 'wiki-148' });
    expect(wikiArticleRef(`wiki:wiki-148#${sec}`)).toEqual({ id: 'wiki-148', section: sec });
    expect(wikiArticleRef(`wiki:wiki-148#${encodeURIComponent(sec)}`)).toEqual({ id: 'wiki-148', section: sec });
    expect(wikiArticleRef('wiki:wiki-148#')).toEqual({ id: 'wiki-148' });
    expect(wikiArticleId(`wiki:wiki-148#${sec}`)).toBe('wiki-148');
    expect(wikiArticleRef('wiki:#x')).toBeNull();
    expect(wikiArticleRef('https://example.com/#wiki')).toBeNull();
  });

  it('site-relative image paths get the deploy base; external and empty srcs are left alone', async () => {
    const { wikiImageSrc } = await import('../../../web/src/utils/wikiMarkup');
    expect(wikiImageSrc('/wiki-images/a.png', '/')).toBe('/wiki-images/a.png');
    expect(wikiImageSrc('/wiki-images/a.png', '/avalonpediatw/')).toBe('/avalonpediatw/wiki-images/a.png');
    expect(wikiImageSrc('https://example.com/a.png', '/avalonpediatw/')).toBe('https://example.com/a.png');
    expect(wikiImageSrc('//cdn.example.com/a.png', '/x/')).toBe('//cdn.example.com/a.png');
    expect(wikiImageSrc(undefined, '/x/')).toBeUndefined();
  });

  it('card excerpts drop front-matter lines and tags', () => {
    expect(wikiExcerpt('title: 名詞說明與簡稱\ntags: roles\n名詞的<font color=red>說明</font>')).toBe('名詞的說明');
  });
});

describe('wikiCardExcerpt', () => {
  it('a stored excerpt that is only the HackMD title line falls back to the opening prose', async () => {
    const { wikiCardExcerpt } = await import('../../../web/src/utils/wikiMarkup');
    expect(wikiCardExcerpt('title: 視角', '---\ntitle: 視角\n---\n## 視角\n* 視角通常用以描述該玩家對場上其他玩家陣營的看法')).toContain('視角通常用以描述');
    expect(wikiCardExcerpt('為遊戲新手解答基本問題', '# x')).toBe('為遊戲新手解答基本問題');
  });
});

describe('wikiSearchText', () => {
  const article = { title: '規則說明', excerpt: '勝利條件', content: '任務 ABC', tags: ['入門'] };
  it('標題、摘要、內文、標籤都找得到；英文不分大小寫', () => {
    const text = wikiSearchText(article, (s) => s);
    for (const q of ['規則', '勝利', '任務 abc', '入門']) expect(text).toContain(q);
  });
  it('簡體頁：文章先轉成畫面上的簡體字，打簡體字才找得到', () => {
    const toCn = (s: string): string => s.replace(/規/g, '规').replace(/則/g, '则').replace(/門/g, '门');
    const text = wikiSearchText(article, toCn);
    expect(text).toContain('规则');
    expect(text).toContain('入门');
  });
});
