/**
 * 玩家口語「雜魚」＝忠臣（站長 2026-12-02 原話：「然後不要出現"雜魚" 一律 都稱"忠臣" (但其他人口語習慣你要聽的懂 雜魚 = 忠臣)」）。
 * 網站：百科搜尋、觀念卡搜尋把「雜魚」當「忠臣」比對；練習台的角色名「雜魚1」顯示成「忠臣」（web/src/utils/roleSlang.ts）。
 */
import { describe, expect, it } from 'vitest';
import { canonicalRoleWords, displayRoleName, ROLE_SLANG } from '../../../web/src/utils/roleSlang';
import { EMPTY_CONCEPT_FILTER, filterConcepts, type ConceptCard } from '../../../web/src/utils/concepts';

describe('雜魚 = 忠臣 (reading what players type)', () => {
  it('maps the slang to 忠臣 and leaves other words alone', () => {
    expect(canonicalRoleWords('雜魚視角')).toBe('忠臣視角');
    expect(canonicalRoleWords('杂鱼')).toBe('忠臣');
    expect(canonicalRoleWords('梅林')).toBe('梅林');
    expect(ROLE_SLANG.every(([, canonical]) => canonical === '忠臣')).toBe(true);
  });

  it('shows the practice table role names 雜魚1… as 忠臣', () => {
    expect(displayRoleName('雜魚1')).toBe('忠臣');
    expect(displayRoleName('雜魚')).toBe('忠臣');
    expect(displayRoleName('派西維爾')).toBe('派西維爾');
    expect(displayRoleName('')).toBe('');
  });

  it('a concept card search for 雜魚 finds the 忠臣 cards', () => {
    const card = {
      id: 'test-loyal-view',
      article: { slug: 'wiki-175', title: '角色玩法 - 梅林', section: '從忠臣視角思考', url: '', shareUrl: '' },
      情境: '你是梅林。',
      觀念: '先用忠臣視角找出合理故事線。',
      應用: '派忠臣也派得出來的組合。',
      tags: { decision: ['派隊'], round: ['any'] },
    } as unknown as ConceptCard;
    expect(filterConcepts([card], { ...EMPTY_CONCEPT_FILTER, query: '雜魚視角' }).map((c) => c.id)).toEqual(['test-loyal-view']);
    expect(filterConcepts([card], { ...EMPTY_CONCEPT_FILTER, query: '杂鱼' }).map((c) => c.id)).toEqual(['test-loyal-view']);
    expect(filterConcepts([card], { ...EMPTY_CONCEPT_FILTER, query: '刺客' })).toEqual([]);
  });
});
