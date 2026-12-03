/**
 * 網站阿瓦隆圖片素材表與挑選函式測試（packages/web/src/utils/avalonAssets.ts）。
 * 測試環境未注入 __BUILD_TIME__，版本後綴預設為 ?v=dev。
 */
import { describe, expect, it } from 'vitest';
import type { Role } from '@avalon/shared';
import {
  LAKE_IMAGE,
  LEADER_CROWN_IMAGE,
  LOYAL_VARIANT_URLS,
  MISSION_SHIELD_IMAGE,
  QUEST_RESULT_IMAGES,
  ROLE_AVATAR_IMAGES,
  ROLE_BACK_IMAGE,
  TEAM_INDICATORS,
  UNKNOWN_AVATAR_URL,
  VOTE_BACK_IMAGE,
  VOTE_IMAGES,
  WINNER_CUPS,
  getBoardImage,
  getCampImage,
  getLakeImage,
  getLeaderCrownUrl,
  getLoyalVariantUrl,
  getMissionShieldUrl,
  getProposalResultImage,
  getRoleBackUrl,
  getVoteBackUrl,
  getVoteTokenImage,
  pickAvatarUrl,
} from '../../../web/src/utils/avalonAssets';

const DEV_SUFFIX = '?v=dev';

describe('靜態素材常數與存取函式', () => {
  it('所有角色大頭貼 URL 均位於 /avalon-assets/ 且帶 ?v=dev 後綴', () => {
    expect(ROLE_AVATAR_IMAGES.merlin).toBe(`/avalon-assets/role-merlin.jpg${DEV_SUFFIX}`);
    expect(ROLE_AVATAR_IMAGES.percival).toBe(`/avalon-assets/role-percival.jpg${DEV_SUFFIX}`);
    expect(ROLE_AVATAR_IMAGES.assassin).toBe(`/avalon-assets/role-assassin.jpg${DEV_SUFFIX}`);
    expect(ROLE_AVATAR_IMAGES.morgana).toBe(`/avalon-assets/role-morgana.jpg${DEV_SUFFIX}`);
    expect(ROLE_AVATAR_IMAGES.mordred).toBe(`/avalon-assets/role-mordred.jpg${DEV_SUFFIX}`);
    expect(ROLE_AVATAR_IMAGES.oberon).toBe(`/avalon-assets/role-oberon.jpg${DEV_SUFFIX}`);
    expect(ROLE_AVATAR_IMAGES.loyal).toBe(`/avalon-assets/role-loyal-1.jpg${DEV_SUFFIX}`);
    expect(ROLE_AVATAR_IMAGES.minion).toBe(`/avalon-assets/role-assassin.jpg${DEV_SUFFIX}`);
  });

  it('四種雜魚變體與未知頭像 URL 正確', () => {
    expect(LOYAL_VARIANT_URLS).toEqual([
      `/avalon-assets/role-loyal-1.jpg${DEV_SUFFIX}`,
      `/avalon-assets/role-loyal-2.jpg${DEV_SUFFIX}`,
      `/avalon-assets/role-loyal-3.jpg${DEV_SUFFIX}`,
      `/avalon-assets/role-loyal-4.jpg${DEV_SUFFIX}`,
    ]);
    expect(UNKNOWN_AVATAR_URL).toBe(`/avalon-assets/unknown.jpg${DEV_SUFFIX}`);
    expect(TEAM_INDICATORS.unknown).toBe(UNKNOWN_AVATAR_URL);
  });

  it('陣營、獎盃、任務、投票與四角圖示輔助函式回傳對應常數', () => {
    expect(getCampImage('good')).toBe(TEAM_INDICATORS.good);
    expect(getCampImage('evil')).toBe(TEAM_INDICATORS.evil);
    expect(WINNER_CUPS.good).toBe(`/avalon-assets/cup-good.jpg${DEV_SUFFIX}`);
    expect(WINNER_CUPS.evil).toBe(`/avalon-assets/cup-evil.jpg${DEV_SUFFIX}`);

    expect(getVoteTokenImage('approve')).toBe(VOTE_IMAGES.yes);
    expect(getVoteTokenImage('reject')).toBe(VOTE_IMAGES.no);
    expect(VOTE_IMAGES.token).toBe(`/avalon-assets/vote-token.png${DEV_SUFFIX}`);

    expect(getProposalResultImage(true)).toBe(QUEST_RESULT_IMAGES.success);
    expect(getProposalResultImage(false)).toBe(QUEST_RESULT_IMAGES.fail);

    expect(getLeaderCrownUrl()).toBe(LEADER_CROWN_IMAGE);
    expect(getMissionShieldUrl()).toBe(MISSION_SHIELD_IMAGE);
    expect(getVoteBackUrl()).toBe(VOTE_BACK_IMAGE);
    expect(getRoleBackUrl()).toBe(ROLE_BACK_IMAGE);
    expect(getLakeImage()).toBe(LAKE_IMAGE);
  });
});

describe('getBoardImage', () => {
  it('5 至 10 人局回傳對應計分板圖檔 URL', () => {
    for (const count of [5, 6, 7, 8, 9, 10]) {
      expect(getBoardImage(count)).toBe(`/avalon-assets/board-${count}.jpg${DEV_SUFFIX}`);
    }
  });

  it('小於 5 或大於 10 人回傳 null', () => {
    expect(getBoardImage(0)).toBeNull();
    expect(getBoardImage(-3)).toBeNull();
    expect(getBoardImage(4)).toBeNull();
    expect(getBoardImage(11)).toBeNull();
    expect(getBoardImage(Number.POSITIVE_INFINITY)).toBeNull();
    expect(getBoardImage(Number.NEGATIVE_INFINITY)).toBeNull();
  });

  it('小數或 NaN 在現行實作下未做整數與 isFinite 檢查（對齊現行行為）', () => {
    expect(getBoardImage(5.5)).toBe(`/avalon-assets/board-5.5.jpg${DEV_SUFFIX}`);
    expect(getBoardImage(Number.NaN)).toBe(`/avalon-assets/board-NaN.jpg${DEV_SUFFIX}`);
  });
});

describe('getLoyalVariantUrl', () => {
  it('同一個虛構 playerId 每次都穩定回傳同一個雜魚變體', () => {
    const first = getLoyalVariantUrl('demo-seat-01');
    const second = getLoyalVariantUrl('demo-seat-01');
    expect(first).toBe(second);
    expect(LOYAL_VARIANT_URLS).toContain(first);
  });

  it('空字串、中文與長字串皆回傳合法變體之一', () => {
    expect(LOYAL_VARIANT_URLS).toContain(getLoyalVariantUrl(''));
    expect(LOYAL_VARIANT_URLS).toContain(getLoyalVariantUrl('虛構座位-甲'));
    expect(LOYAL_VARIANT_URLS).toContain(getLoyalVariantUrl('x'.repeat(500)));
  });

  it('多組不同虛構 playerId 可分散涵蓋四個雜魚變體', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      seen.add(getLoyalVariantUrl(`demo-player-${i}`));
    }
    expect(seen.size).toBe(4);
  });
});

describe('pickAvatarUrl', () => {
  it('已知特殊角色直接回傳該角色立繪', () => {
    const specialRoles: Role[] = ['merlin', 'percival', 'assassin', 'morgana', 'mordred', 'oberon'];
    for (const role of specialRoles) {
      expect(pickAvatarUrl(role, 'demo-seat-02')).toBe(ROLE_AVATAR_IMAGES[role]);
    }
  });

  it('忠臣、舊版 minion、null 或 undefined 皆回退至穩定的雜魚變體', () => {
    const expected = getLoyalVariantUrl('demo-seat-03');
    expect(pickAvatarUrl('loyal', 'demo-seat-03')).toBe(expected);
    expect(pickAvatarUrl('minion', 'demo-seat-03')).toBe(expected);
    expect(pickAvatarUrl(null, 'demo-seat-03')).toBe(expected);
    expect(pickAvatarUrl(undefined, 'demo-seat-03')).toBe(expected);
  });
});
