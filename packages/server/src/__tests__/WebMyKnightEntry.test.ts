/**
 * 首頁「我的騎士」小卡（站長 2026-12-14：「我的騎士 可以放在首頁右邊 跟一起做AI 那塊放在一起」）。
 * 純函式在 packages/web/src/utils/myKnightEntry.ts（web 沒有測試執行器，在這裡測）。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { myKnightEntryView } from '../../../web/src/utils/myKnightEntry';

const WEB = join(__dirname, '..', '..', '..', 'web', 'src');

describe('myKnightEntryView', () => {
  it('沒登入／訪客／讀不到：不畫', () => {
    expect(myKnightEntryView(null, null)).toEqual({ kind: 'hidden' });
    expect(myKnightEntryView(undefined, undefined)).toEqual({ kind: 'hidden' });
  });

  it('登入但沒有騎士：去認領', () => {
    expect(myKnightEntryView({ knight: null }, null)).toEqual({ kind: 'claim' });
  });

  it('有騎士：名字＋還沒看完幾局；讀不到看完狀態就不給數字', () => {
    const me = { knight: { displayName: 'AI騎士_ED_02' } };
    expect(myKnightEntryView(me, { gate: { games: [{}, {}, {}] } })).toEqual({ kind: 'knight', name: 'AI騎士_ED_02', pending: 3 });
    expect(myKnightEntryView(me, { gate: { games: [] } })).toEqual({ kind: 'knight', name: 'AI騎士_ED_02', pending: 0 });
    expect(myKnightEntryView(me, null)).toEqual({ kind: 'knight', name: 'AI騎士_ED_02', pending: null });
    expect(myKnightEntryView(me, { gate: null })).toEqual({ kind: 'knight', name: 'AI騎士_ED_02', pending: null });
  });

  it('放在「一起做AI研究」最上面（三步驟之前），點了打開我的騎士', () => {
    const c = readFileSync(join(WEB, 'components', 'start', 'ContributeBlock.tsx'), 'utf8');
    expect(c.indexOf('<MyKnightEntry />')).toBeGreaterThan(-1);
    expect(c.indexOf('<MyKnightEntry />')).toBeLessThan(c.indexOf('id="join-prompt"'));
    const e = readFileSync(join(WEB, 'components', 'start', 'MyKnightEntry.tsx'), 'utf8');
    expect(e).toContain("goSitePage('myKnight')");
    const i18n = readFileSync(join(WEB, 'i18n', 'start.ts'), 'utf8');
    expect(i18n).toContain("title: '我的騎士'");
    expect(i18n).toContain("title: 'My Knight'");
  });
});
