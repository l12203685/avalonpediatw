/**
 * 網站場數段位 chip 工具函式（packages/web/src/utils/gamesTier.ts）的單元測試。
 */
import { describe, expect, it } from 'vitest';
import { GAMES_TIERS, getGamesTier } from '../../../web/src/utils/gamesTier';

describe('GAMES_TIERS 常數定義', () => {
  it('由低到高包含 3 個段位且欄位齊全', () => {
    expect(GAMES_TIERS).toHaveLength(3);
    expect(GAMES_TIERS.map((t) => [t.label, t.minGames])).toEqual([
      ['<100 場', 0],
      ['100-199 場', 100],
      ['≥200 場', 200],
    ]);
    for (const tier of GAMES_TIERS) {
      expect(tier.color).toMatch(/^text-/);
      expect(tier.bgColor).toMatch(/^bg-/);
      expect(tier.borderColor).toMatch(/^border-/);
    }
  });
});

describe('getGamesTier 場數段位判定', () => {
  it('0 到 99 場對應 <100 場（含小數邊界）', () => {
    for (const n of [0, 1, 50, 99, 99.9]) {
      expect(getGamesTier(n)).toBe(GAMES_TIERS[0]);
    }
  });

  it('100 到 199 場對應 100-199 場（含邊界與小數）', () => {
    for (const n of [100, 100.1, 150, 199, 199.9]) {
      expect(getGamesTier(n)).toBe(GAMES_TIERS[1]);
    }
  });

  it('200 場以上對應 ≥200 場（含極大值與 Infinity）', () => {
    for (const n of [200, 201, 9999, Number.MAX_SAFE_INTEGER, Infinity]) {
      expect(getGamesTier(n)).toBe(GAMES_TIERS[2]);
    }
  });

  it('負數、-Infinity 與 NaN 皆退回最低段位 <100 場', () => {
    for (const n of [-1, -100, -Infinity, NaN]) {
      expect(getGamesTier(n)).toBe(GAMES_TIERS[0]);
    }
  });
});
