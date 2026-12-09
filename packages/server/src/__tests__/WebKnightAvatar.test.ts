/**
 * AI騎士 頭貼（站長 2026-12-09）網頁端純函式：原圖檢查（格式、1 MB）、座位名 → 玩家 ID、正方形裁切、圖片網址。
 */
import { describe, expect, it } from 'vitest';
import { AVATAR_SOURCE_MAX_BYTES, avatarImageUrl, avatarKey, checkAvatarSource, knightPlayerIdFromName, squareCrop } from '../../../web/src/utils/knightAvatar';

describe('checkAvatarSource', () => {
  it('accepts png, jpg and webp up to 1 MB', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) expect(checkAvatarSource({ type, size: 1000 })).toBeNull();
    expect(checkAvatarSource({ type: 'image/png', size: AVATAR_SOURCE_MAX_BYTES })).toBeNull();
  });
  it('refuses other formats, empty and over-size files', () => {
    expect(checkAvatarSource({ type: 'image/gif', size: 1000 })).toContain('png');
    expect(checkAvatarSource({ type: 'image/svg+xml', size: 1000 })).not.toBeNull();
    expect(checkAvatarSource({ type: 'application/pdf', size: 1000 })).not.toBeNull();
    expect(checkAvatarSource({ type: 'image/png', size: AVATAR_SOURCE_MAX_BYTES + 1 })).toContain('1 MB');
    expect(checkAvatarSource({ type: 'image/png', size: 0 })).not.toBeNull();
  });
});

describe('knightPlayerIdFromName', () => {
  it('turns a seat name into the player id, dropping the seat serial', () => {
    expect(knightPlayerIdFromName('AI騎士_ED')).toBe('ED');
    expect(knightPlayerIdFromName('AI騎士_ED_02')).toBe('ED');
    expect(knightPlayerIdFromName('AI騎士_小花_12')).toBe('小花');
  });
  it('ignores humans and the Baike AI (no avatar lookup for them)', () => {
    expect(knightPlayerIdFromName('ED')).toBeNull();
    expect(knightPlayerIdFromName('小明')).toBeNull();
    expect(knightPlayerIdFromName('AI騎士_百科')).toBeNull();
    expect(knightPlayerIdFromName('AI騎士_百科_02')).toBeNull();
    expect(knightPlayerIdFromName('AI騎士_')).toBeNull();
  });
  it('accepts a name without the prefix only when asked', () => {
    expect(knightPlayerIdFromName('ED_01', { prefixOptional: true })).toBe('ED');
    expect(knightPlayerIdFromName('ED_01')).toBeNull();
  });
});

describe('helpers', () => {
  it('normalizes keys like the server', () => {
    expect(avatarKey(' ＥＤ ')).toBe('ed');
  });
  it('center-crops to a square', () => {
    expect(squareCrop(400, 200)).toEqual({ sx: 100, sy: 0, side: 200 });
    expect(squareCrop(100, 300)).toEqual({ sx: 0, sy: 100, side: 100 });
    expect(squareCrop(64, 64)).toEqual({ sx: 0, sy: 0, side: 64 });
  });
  it('builds a versioned, encoded image url', () => {
    expect(avatarImageUrl('https://x.test', '小花', '2026-12-09T00:00:00.000Z'))
      .toBe('https://x.test/api/knights/avatar/%E5%B0%8F%E8%8A%B1?v=2026-12-09T00%3A00%3A00.000Z');
  });
});
