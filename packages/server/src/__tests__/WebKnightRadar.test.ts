/**
 * 擂台點開 AI騎士 的雷達（web utils/knightRadar.ts；玩家建議：「點開 AI騎士 後能看雷達資料，跟真人玩家統計的雷達一樣」）：
 *  - 八個軸的鍵與順序跟真人玩家雷達（radarModel.AXIS_ORDER）一模一樣；
 *  - 每一軸的算法（加權、門檻）與樣本不足的處理；沒有自己的成對抽樣的騎士不拿百科的數字頂替；
 *  - 真的 arena/leaderboard.json 讀進來每一位都算得出東西、數字在 0–100；
 *  - 繁中、英文都有騎士專用的說明與「樣本不足」字樣。
 * 騎士資料都是排行榜上的數字，沒有玩家資料。
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { parseLeaderboard, type ArenaBot, type ArenaCell } from '../../../web/src/utils/arena';
import { AXIS_ORDER } from '../../../web/src/components/analysis/radar/radarModel';
import {
  buildKnightAxes, MIN_ASSASSIN, MIN_CELL, MIN_SEATS, pooledControl, ROLE_WEIGHT,
} from '../../../web/src/utils/knightRadar';

const ROOT = path.resolve(__dirname, '../../../..');
const web = path.resolve(__dirname, '..', '..', '..', 'web', 'src');
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 讀 i18n JSON，結構很深
const load = (lang: string): Record<string, any> => JSON.parse(fs.readFileSync(path.join(web, 'i18n', 'locales', lang, 'common.json'), 'utf-8'));

const SIDE = { rating: 1500, low: 1450, high: 1550 };
const ROLES = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as const;

function cell(knight: number, control = 40, n = 1000): ArenaCell { return { n, knight, control }; }

function bot(over: Partial<ArenaBot> = {}): ArenaBot {
  return {
    rank: 1, id: 'knight-test-01', name: 'AI騎士_測試', author: null, source: 'house', title: null, style: '', knobs: [],
    rating: { overall: SIDE, red: SIDE, blue: SIDE },
    seats: 10000, games: 10000,
    red: { seats: 4000, winRate: 0.7 }, blue: { seats: 6000, winRate: 0.3 },
    assassin: { tries: 600, hits: 270 },
    paired: {
      n: 10000, diff: 0, low: 0, high: 0, complete: true,
      roles: Object.fromEntries(ROLES.map((r) => [r, cell(r === 'loyal' ? 30 : 60)])),
      seats: Array.from({ length: 10 }, (_, i) => cell(40 + i)),
    },
    ...over,
  };
}

const byKey = (axes: ReturnType<typeof buildKnightAxes>): Record<string, { value: number | null; n: number | null }> =>
  Object.fromEntries(axes.map((a) => [a.key, { value: a.value, n: a.n }]));

describe('AI騎士 雷達：八個軸', () => {
  it('same eight keys in the same order as the human radar', () => {
    expect(buildKnightAxes(bot(), null).map((a) => a.key)).toEqual([...AXIS_ORDER]);
  });

  it('each axis uses the documented formula', () => {
    const v = byKey(buildKnightAxes(bot(), null));
    // (4000 × 0.7 + 6000 × 0.3) ÷ 10000 = 46%
    expect(v.winRate.value).toBeCloseTo(46, 6);
    expect(v.winRate.n).toBe(10000);
    expect(v.redWinRate).toEqual({ value: 70, n: 4000 });
    // 當刺客 270 ÷ 600
    expect(v.redMerlinKillRate).toEqual({ value: 45, n: 600 });
    // 忠臣 4/10 × 30 + 其餘六個角色各 1/10 × 60 = 12 + 36 = 48
    expect(v.roleTheory.value).toBeCloseTo(48, 6);
    expect(v.roleTheory.n).toBe(7000);
    // 座位 40…49 平均 44.5
    expect(v.positionTheory.value).toBeCloseTo(44.5, 6);
    expect(v.positionTheory.n).toBe(10000);
    // 10000 局 ÷ 10 = 1000，上限 100
    expect(v.experience).toEqual({ value: 100, n: 10000 });
    expect(Object.values(ROLE_WEIGHT).reduce((s, x) => s + x, 0)).toBeCloseTo(1, 9);
  });

  it('experience is games ÷ 10 below the cap', () => {
    expect(byKey(buildKnightAxes(bot({ games: 250 }), null)).experience).toEqual({ value: 25, n: 250 });
  });

  it('mission result and assassination-as-blue are never invented (the arena only records wins)', () => {
    const v = byKey(buildKnightAxes(bot(), null));
    expect(v.blueMerlinProtect).toEqual({ value: null, n: null });
    expect(v.missionWinRate).toEqual({ value: null, n: null });
  });

  it('too few games leaves the axis empty instead of computing a number', () => {
    const thin = bot({
      red: { seats: MIN_SEATS - 1, winRate: 1 }, blue: { seats: 6000, winRate: 0.3 },
      assassin: { tries: MIN_ASSASSIN - 1, hits: MIN_ASSASSIN - 1 },
    });
    const v = byKey(buildKnightAxes(thin, null));
    expect(v.winRate.value).toBeNull();
    expect(v.redWinRate.value).toBeNull();
    expect(v.redMerlinKillRate.value).toBeNull();
    // 一個角色局數不夠 → 角色理論整個不算；一個座位不夠 → 位置理論不算
    const roles = Object.fromEntries(ROLES.map((r) => [r, cell(50)]));
    roles.oberon = cell(50, 40, MIN_CELL - 1);
    const seats = Array.from({ length: 10 }, () => cell(50));
    seats[9] = cell(50, 40, MIN_CELL - 1);
    const p = bot({ paired: { n: 1, diff: 0, low: 0, high: 0, complete: false, roles, seats } });
    const w = byKey(buildKnightAxes(p, null));
    expect(w.roleTheory.value).toBeNull();
    expect(w.positionTheory.value).toBeNull();
  });

  it('a knight that has not played yet has no numbers at all', () => {
    const fresh = bot({
      games: 0, seats: 0, red: { seats: 0, winRate: 0 }, blue: { seats: 0, winRate: 0 }, assassin: { tries: 0, hits: 0 }, paired: undefined,
    });
    expect(buildKnightAxes(fresh, null).every((a) => a.value === null)).toBe(true);
  });

  it('a knight without its own paired sample does not borrow the baseline numbers', () => {
    const pooled = pooledControl([bot()]);
    expect(pooled).not.toBeNull();
    const noPaired = bot({ paired: undefined });
    const v = byKey(buildKnightAxes(noPaired, pooled));
    expect(v.roleTheory.value).toBeNull();
    expect(v.positionTheory.value).toBeNull();
  });
});

describe('AI騎士_百科 (reference) uses the pooled all-baseline control', () => {
  it('pools every knight\'s control weighted by games', () => {
    const a = bot({ paired: { n: 1, diff: 0, low: 0, high: 0, complete: true, roles: { merlin: cell(0, 30, 1000) }, seats: [cell(0, 30, 1000)] } });
    const b = bot({ id: 'knight-b', paired: { n: 1, diff: 0, low: 0, high: 0, complete: true, roles: { merlin: cell(0, 50, 3000) }, seats: [cell(0, 50, 3000)] } });
    const pooled = pooledControl([a, b])!;
    expect(pooled.roles.merlin.n).toBe(4000);
    expect(pooled.roles.merlin.win).toBeCloseTo((30 * 1000 + 50 * 3000) / 4000, 6);
    expect(pooled.seats[0].win).toBeCloseTo(45, 6);
    expect(pooledControl([bot({ paired: undefined })])).toBeNull();
  });

  it('baseline gets role / position theory from the pool but no assassin rate', () => {
    const knights = [bot(), bot({ id: 'knight-b' })];
    const pooled = pooledControl(knights);
    const baike = bot({
      id: 'baike', source: 'reference', games: 131200, red: { seats: 524800, winRate: 0.6 }, blue: { seats: 787200, winRate: 0.35 },
      assassin: { tries: 0, hits: 0 }, paired: undefined,
    });
    const v = byKey(buildKnightAxes(baike, pooled));
    expect(v.roleTheory.value).toBeCloseTo(40, 6);
    expect(v.positionTheory.value).toBeCloseTo(40, 6);
    expect(v.redMerlinKillRate.value).toBeNull();
    expect(v.winRate.value).toBeCloseTo((0.6 * 524800 + 0.35 * 787200) / (524800 + 787200) * 100, 6);
  });
});

describe('arena/leaderboard.json 的每一位', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'arena', 'leaderboard.json'), 'utf8')) as unknown;
  const board = parseLeaderboard(raw)!;
  const pooled = pooledControl(board.bots);

  it('parses and has pooled control for the baseline', () => {
    expect(board.bots.length).toBeGreaterThan(5);
    expect(pooled).not.toBeNull();
  });

  it('every knight (baseline and each knight) gets numbers within 0–100 on the axes that can be computed', () => {
    for (const b of board.bots) {
      const axes = buildKnightAxes(b, pooled);
      expect(axes).toHaveLength(8);
      const drawn = axes.filter((a) => a.value !== null);
      // 至少 勝率、紅方勝率、經驗 三軸才畫得出圖
      if (b.games >= 100) expect(drawn.length).toBeGreaterThanOrEqual(3);
      for (const a of drawn) {
        expect(a.value!).toBeGreaterThanOrEqual(0);
        expect(a.value!).toBeLessThanOrEqual(100);
        expect(a.n!).toBeGreaterThan(0);
      }
      expect(axes.find((a) => a.key === 'blueMerlinProtect')!.value).toBeNull();
      expect(axes.find((a) => a.key === 'missionWinRate')!.value).toBeNull();
    }
  });

  it('every house / example knight has role, position and assassin axes (they have a paired sample)', () => {
    for (const b of board.bots.filter((x) => x.source !== 'reference' && x.games >= 1000)) {
      const v = byKey(buildKnightAxes(b, pooled));
      expect(v.roleTheory.value).not.toBeNull();
      expect(v.positionTheory.value).not.toBeNull();
      expect(v.redMerlinKillRate.value).not.toBeNull();
    }
  });
});

describe('i18n：騎士雷達的文字', () => {
  for (const lang of ['zh-TW', 'en']) {
    it(`${lang} has a definition and a not-enough-games line for every axis`, () => {
      const g = load(lang).analytics.glance.radar;
      for (const key of AXIS_ORDER) {
        expect(typeof g.knightDef[key]).toBe('string');
        expect(g.knightDef[key].length).toBeGreaterThan(5);
        expect(typeof g.knightPending[key]).toBe('string');
      }
      for (const k of ['knightNote', 'knightRefLine', 'knightTooFew']) expect(typeof g[k]).toBe('string');
    });
  }

  it('zh-TW says 樣本不足 for an axis that cannot be drawn', () => {
    const g = load('zh-TW').analytics.glance.radar;
    for (const key of AXIS_ORDER) expect(g.knightPending[key]).toContain('樣本不足');
  });
});
