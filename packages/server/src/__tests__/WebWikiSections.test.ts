/**
 * 百科文章的章節錨點（packages/web/src/utils/wikiSections.ts，2026-11-11 文章合併：被併入的文章成為主文的一節，
 * 舊連結要直接跳到那一節）。web 沒有測試執行器，純函式在這裡測。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createSlugger,
  hasWikiSection,
  rehypeWikiHeadingIds,
  resolveWikiSection,
  seatsInHeading,
  wikiHeadingSlug,
  wikiHeadings,
  wikiHeadingText,
} from '../../../web/src/utils/wikiSections';

describe('wikiHeadingSlug', () => {
  it('keeps Chinese text and full-width punctuation, drops markup, layer marks and ASCII punctuation', () => {
    expect(wikiHeadingSlug('四、內黑的用途')).toBe('四、內黑的用途');
    expect(wikiHeadingSlug('牌局範例二：派西與忠臣怎麼讀 1 家的外灑')).toBe('牌局範例二：派西與忠臣怎麼讀-1-家的外灑');
    expect(wikiHeadingSlug('覆盤（【經驗】解讀）')).toBe('覆盤（解讀）');
    expect(wikiHeadingSlug('**粗體** 與 [連結](wiki:wiki-1) `code`')).toBe('粗體-與-連結-code');
    expect(wikiHeadingSlug('(1) 資訊過度超前者 ☆☆')).toBe('1-資訊過度超前者-☆☆');
    expect(wikiHeadingSlug('6.2 湖中線（連續的湖中）')).toBe('6.2-湖中線（連續的湖中）');
    expect(wikiHeadingSlug('Game Theory Thinking')).toBe('game-theory-thinking');
    expect(wikiHeadingSlug('【邏輯】')).toBe('section');
    expect(wikiHeadingText('<font color=red>注意</font>')).toBe('注意');
  });
});

describe('wikiHeadings', () => {
  const md = [
    '---', 'title: x', '---', '# 標題', '', '## 結論', '- a', '```', '## 不是標題', '```', '### 結論', '#### 3.3 例外', '',
  ].join('\n');

  it('lists ATX headings outside code fences and front matter, numbering repeated slugs', () => {
    expect(wikiHeadings(md)).toEqual([
      { level: 1, text: '標題', slug: '標題' },
      { level: 2, text: '結論', slug: '結論' },
      { level: 3, text: '結論', slug: '結論-2' },
      { level: 4, text: '3.3 例外', slug: '3.3-例外' },
    ]);
    expect(hasWikiSection(md, '結論-2')).toBe(true);
    expect(hasWikiSection(md, '不是標題')).toBe(false);
  });

  it('resolves 〈章節〉 citations: exact, without the leading number, or by their start', () => {
    const doc = '# A\n## 三、異常票基礎 - 內黑與外白的意義\n### 四、派西維爾視角\n## 梅林可以派拇指嗎 - 順應局勢\n### 3.3 例外\n';
    expect(resolveWikiSection(doc, '三、異常票基礎 - 內黑與外白的意義')).toBe('三、異常票基礎-內黑與外白的意義');
    expect(resolveWikiSection(doc, '異常票基礎 - 內黑與外白的意義')).toBe('三、異常票基礎-內黑與外白的意義');
    expect(resolveWikiSection(doc, '派西維爾視角')).toBe('四、派西維爾視角');
    expect(resolveWikiSection(doc, '梅林可以派拇指嗎')).toBe('梅林可以派拇指嗎-順應局勢');
    expect(resolveWikiSection(doc, '3.3 例外')).toBe('3.3-例外');
    expect(resolveWikiSection(doc, '不存在的章節')).toBeNull();
    expect(resolveWikiSection(doc, '')).toBeNull();
  });

  it('the slugger hands out unique names in order', () => {
    const s = createSlugger();
    expect([s('a'), s('b'), s('a'), s('a')]).toEqual(['a', 'b', 'a-2', 'a-3']);
  });
});

describe('rehypeWikiHeadingIds', () => {
  const text = (value: string) => ({ type: 'text', value });
  const el = (tagName: string, children: unknown[], properties: Record<string, unknown> = {}) => ({ type: 'element', tagName, properties, children });

  it('gives rendered headings the same ids wikiHeadings computes from the Markdown', () => {
    const tree = {
      type: 'root',
      children: [
        el('h2', [text('四、內黑的用途')]),
        el('p', [text('內文')]),
        el('h3', [el('strong', [text('結論')])]),
        el('h3', [el('a', [], { href: 'wiki-tag:exp' }), text('結論')]),
        el('h4', [text('牌局範例二：派西與忠臣怎麼讀 1 家的外灑')]),
      ],
    };
    rehypeWikiHeadingIds()(tree as never);
    const ids = tree.children.filter((c) => /^h\d$/.test(c.tagName)).map((c) => (c.properties as { id?: string }).id);
    const md = '## 四、內黑的用途\n內文\n### **結論**\n### 【經驗】結論\n#### 牌局範例二：派西與忠臣怎麼讀 1 家的外灑';
    expect(ids).toEqual(wikiHeadings(md).map((h) => h.slug));
    expect((tree.children[1].properties as { id?: string }).id).toBeUndefined();
  });

  it('tells the code blocks how many players the headings above them name: the innermost one, a range does not count (#674)', () => {
    const blocks = Array.from({ length: 6 }, () => el('pre', [el('code', [text('147\noox')])]));
    const tree = {
      type: 'root',
      children: [
        el('h2', [text('壞人最常露餡的兩件事')]), blocks[0],
        el('h3', [text('派票範例二：8 人局')]), blocks[1],
        el('h4', [text('5 家怎麼看')]), el('ul', [el('li', [blocks[2]])]),
        el('h4', [text('換成 10 人局')]), blocks[3],
        el('h3', [text('7～9 人局的差異')]), blocks[4],
        el('h2', [text('延伸閱讀')]), blocks[5],
      ],
    };
    rehypeWikiHeadingIds()(tree as never);
    expect(blocks.map((b) => b.properties['data-seats'])).toEqual([undefined, 8, 8, 10, undefined, undefined]);
    expect(['二、8 人局', '7–9 人局', '7－9 人局'].map(seatsInHeading)).toEqual([8, undefined, undefined]);
    // 牌譜圖讀這個值（components/WikiContent.tsx）
    const c = readFileSync(resolve(__dirname, '../../../web/src/components/WikiContent.tsx'), 'utf8');
    expect(c).toContain("'data-seats': named }");
    expect(c).toContain('seatsFromRecord(g.game, named)');
  });

  it('a tree rendered after another part of the same article continues its numbering (role articles split around the stats card)', () => {
    const before = '## 結論\n內文\n## 實戰數據怎麼讀\n';
    const tree = {
      type: 'root',
      children: [
        { type: 'element', tagName: 'h2', properties: {}, children: [{ type: 'text', value: '結論' }] },
        { type: 'element', tagName: 'h2', properties: {}, children: [{ type: 'text', value: '延伸閱讀' }] },
      ],
    };
    rehypeWikiHeadingIds({ after: before })(tree as never);
    const ids = tree.children.map((c) => (c.properties as { id?: string }).id);
    expect(ids).toEqual(wikiHeadings(`${before}## 結論\n## 延伸閱讀\n`).slice(2).map((h) => h.slug));
    expect(ids).toEqual(['結論-2', '延伸閱讀']);
  });
});
