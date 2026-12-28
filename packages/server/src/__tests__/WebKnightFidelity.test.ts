/**
 * 網站 AI騎士「像不像」資料解析與計算工具（packages/web/src/utils/knightFidelity.ts）的單元測試。
 * 測試資料皆為虛構騎士代號與虛構數值。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FIDELITY_URL,
  fetchFidelity,
  fidelityScopeNote,
  fmtFidPct,
  gapTo90,
  parseFidelity,
  rateOf,
  smallSample,
  sortKnights,
  trendOf,
  type FidHistoryDay,
  type FidKnight,
} from '../../../web/src/utils/knightFidelity';

function makeKnight(
  knight: string,
  overall?: { n: number; v: number | null },
  teamTop1?: { n: number; v: number | null },
  extraRates?: FidKnight['rates'],
): FidKnight {
  const rates: FidKnight['rates'] = { ...(extraRates ?? {}) };
  if (overall) rates.overall = { V3: overall };
  if (teamTop1) rates['team.top1'] = { V3: teamTop1 };
  return {
    knight,
    games: 10,
    rates,
    f1: {},
    confusion: {},
    where: {},
    overrides: {},
    misses: [],
  };
}

describe('常數與 parseFidelity 解析', () => {
  it('常數字串與遠端資料網址符合預期', () => {
    expect(fidelityScopeNote('r3_plus_5th')).toContain('第 3 局起');
    expect(fidelityScopeNote('r3_plus_5th')).toContain('三藍局');
    expect(fidelityScopeNote(undefined)).toBe('刺殺只算三藍局。');
    expect(FIDELITY_URL).toMatch(/^https:\/\/raw\.githubusercontent\.com\/.+\/arena\/fidelity\.json$/);
  });

  it('無效或缺少必要欄位的輸入回傳 null', () => {
    expect(parseFidelity(null)).toBeNull();
    expect(parseFidelity(undefined)).toBeNull();
    expect(parseFidelity('string')).toBeNull();
    expect(parseFidelity(123)).toBeNull();
    expect(parseFidelity({})).toBeNull();
    expect(parseFidelity({ generatedAt: '2026-12-01', cols: ['V3'] })).toBeNull();
    expect(parseFidelity({ generatedAt: '2026-12-01', knights: [] })).toBeNull();
    expect(parseFidelity({ generatedAt: 20261201, cols: ['V3'], knights: [] })).toBeNull();
  });

  it('正確解析有效資料、補齊預設空結構並過濾壞掉的騎士項目', () => {
    const raw = {
      generatedAt: '2026-12-01T00:00:00Z',
      method: 42, // 非字串 → 退回 ''
      teamScope: 'r3_plus_5th',
      cols: ['V3', 'D'],
      knights: [
        { knight: 'AI騎士_甲', games: 12, rates: { overall: { V3: { n: 1600, v: 0.85 } } } },
        null,
        { knight: 123, rates: {} },
        { knight: '缺rates的騎士', games: 5 },
        { knight: 'rates是null的騎士', games: 5, rates: null },
        { knight: 'rates是陣列的騎士', games: 5, rates: [] },
      ],
      history: 'not-an-array',
    };

    const parsed = parseFidelity(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.generatedAt).toBe('2026-12-01T00:00:00Z');
    expect(parsed!.method).toBe('');
    expect(parsed!.teamScope).toBe('r3_plus_5th');
    expect(parsed!.cols).toEqual(['V3', 'D']);
    expect(parsed!.history).toEqual([]);
    // rates 是 null（typeof null === 'object'）或陣列的騎士也要擋掉，不然 rateOf 會讀 null[key] 當掉（#353）
    expect(parsed!.knights.map((k) => k.knight)).toEqual(['AI騎士_甲']);
    expect(() => sortKnights(parsed!.knights)).not.toThrow();
    expect(parsed!.knights[0]).toMatchObject({
      f1: {},
      confusion: {},
      where: {},
      overrides: {},
      misses: [],
    });
  });

  it('teamScope 為空字串或省略時不寫入 teamScope 欄位', () => {
    const emptyScope = parseFidelity({ generatedAt: '2026-12-01', method: 'cv', teamScope: '', cols: [], knights: [] });
    expect(emptyScope).not.toBeNull();
    expect('teamScope' in emptyScope!).toBe(false);
    expect(emptyScope!.method).toBe('cv');

    const noScope = parseFidelity({ generatedAt: '2026-12-01', cols: [], knights: [] });
    expect(noScope).not.toBeNull();
    expect('teamScope' in noScope!).toBe(false);
  });
});

describe('fetchFidelity 遠端抓取', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('HTTP 200 且 JSON 合法時回傳解析結果並傳遞 signal 與 no-cache', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        generatedAt: '2026-12-01T00:00:00Z',
        method: 'daily',
        cols: ['V3'],
        knights: [],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchFidelity(controller.signal);
    expect(fetchMock).toHaveBeenCalledWith(FIDELITY_URL, { signal: controller.signal, cache: 'no-cache' });
    expect(res).toEqual({
      generatedAt: '2026-12-01T00:00:00Z',
      method: 'daily',
      cols: ['V3'],
      knights: [],
      history: [],
    });
  });

  it('HTTP 非 2xx 或回應結構無效時回傳 null', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }));
    expect(await fetchFidelity()).toBeNull();

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ bad: true }) }));
    expect(await fetchFidelity()).toBeNull();
  });
});

describe('rateOf、fmtFidPct 與 gapTo90', () => {
  it('rateOf 預設讀 V3，支援指定欄位，找不到時回傳 null', () => {
    const k = makeKnight('AI騎士_甲', undefined, undefined, {
      overall: { V3: { n: 2000, v: 0.88 }, D: { n: 2000, v: 0.72 } },
    });
    expect(rateOf(k, 'overall')).toEqual({ n: 2000, v: 0.88 });
    expect(rateOf(k, 'overall', 'D')).toEqual({ n: 2000, v: 0.72 });
    expect(rateOf(k, 'overall', 'NEW')).toBeNull();
    expect(rateOf(k, 'missing.key')).toBeNull();
  });

  it('fmtFidPct 正確四捨五入百分比，空值顯示破折號', () => {
    expect(fmtFidPct(null)).toBe('—');
    expect(fmtFidPct(undefined)).toBe('—');
    expect(fmtFidPct(0)).toBe('0%');
    expect(fmtFidPct(1)).toBe('100%');
    expect(fmtFidPct(0.854)).toBe('85%');
    expect(fmtFidPct(0.856)).toBe('86%');
  });

  it('gapTo90 計算離 90% 差距，達標歸零，空值回傳 null', () => {
    expect(gapTo90(null)).toBeNull();
    expect(gapTo90(undefined)).toBeNull();
    expect(gapTo90(0.9)).toBe(0);
    expect(gapTo90(0.95)).toBe(0);
    expect(gapTo90(1)).toBe(0);
    expect(gapTo90(0.85)).toBe(5);
    expect(gapTo90(0)).toBe(90);
    expect(gapTo90(0.896)).toBe(0);
    expect(gapTo90(0.894)).toBe(1);
  });
});

describe('smallSample、sortKnights 與 trendOf', () => {
  it('smallSample 依有無 teamScope 套用不同派隊樣本門檻（80 vs 40）與 overall 門檻 1500', () => {
    expect(smallSample(makeKnight('K1', { n: 1500, v: 0.8 }, { n: 80, v: 0.7 }))).toBe(false);
    expect(smallSample(makeKnight('K1', { n: 1499, v: 0.8 }, { n: 80, v: 0.7 }))).toBe(true);
    expect(smallSample(makeKnight('K1', { n: 1500, v: 0.8 }, { n: 79, v: 0.7 }))).toBe(true);

    // 有 teamScope 時派隊門檻降為 40
    expect(smallSample(makeKnight('K1', { n: 1500, v: 0.8 }, { n: 40, v: 0.7 }), 'r3_plus_5th')).toBe(false);
    expect(smallSample(makeKnight('K1', { n: 1500, v: 0.8 }, { n: 39, v: 0.7 }), 'r3_plus_5th')).toBe(true);
    expect(smallSample(makeKnight('K1', { n: 1499, v: 0.8 }, { n: 40, v: 0.7 }), 'r3_plus_5th')).toBe(true);

    // 缺少 rates 時視為樣本不足
    expect(smallSample(makeKnight('K_empty'))).toBe(true);
  });

  it('sortKnights 依 V3 overall 由高到低排序、同分依名稱升冪、無分數置底且不修改原陣列', () => {
    const kLow = makeKnight('K_Beta', { n: 2000, v: 0.7 });
    const kTieB = makeKnight('K_Charlie', { n: 2000, v: 0.85 });
    const kTieA = makeKnight('K_Alpha', { n: 2000, v: 0.85 });
    const kZero = makeKnight('K_Zero', { n: 2000, v: 0 });
    const kNull = makeKnight('K_Null', { n: 2000, v: null });
    const kMissing = makeKnight('K_Missing');

    const input = [kLow, kTieB, kNull, kTieA, kMissing, kZero];
    const snapshot = [...input];
    const sorted = sortKnights(input);

    expect(sorted.map((k) => k.knight)).toEqual([
      'K_Alpha',
      'K_Charlie',
      'K_Beta',
      'K_Zero',
      'K_Missing',
      'K_Null',
    ]);
    expect(input).toEqual(snapshot);
    expect(sortKnights([])).toEqual([]);
  });

  it('trendOf 只取相同 teamScope 的最近 N 天並對缺漏騎士或指標回傳 null', () => {
    const history: FidHistoryDay[] = [
      { date: '2026-11-28', knights: { K1: { overall: 0.71, vote: 0.8 } } },
      { date: '2026-11-29', teamScope: 'r3_plus_5th', knights: { K1: { overall: 0.81, vote: 0.82 } } },
      { date: '2026-11-30', teamScope: 'r3_plus_5th', knights: { K2: { overall: 0.9 } } },
      { date: '2026-12-01', teamScope: 'r3_plus_5th', knights: { K1: { overall: 0.86, vote: 0.88 } } },
      { date: '2026-12-02', teamScope: 'r3_plus_5th', knights: { K1: { overall: null } } },
    ];

    // 無 teamScope 只取舊版紀錄
    expect(trendOf(history, 'K1')).toEqual([0.71]);
    // 指定 teamScope 取最近 3 天
    expect(trendOf(history, 'K1', 'overall', 3, 'r3_plus_5th')).toEqual([null, 0.86, null]);
    // 指定其他指標
    expect(trendOf(history, 'K1', 'vote', 30, 'r3_plus_5th')).toEqual([0.82, null, 0.88, null]);
    // history 為 undefined 或空陣列
    expect(trendOf(undefined, 'K1')).toEqual([]);
    expect(trendOf([], 'K1')).toEqual([]);
    // 0 天、不到 1 天、負的、NaN 都回空的（slice(-0) 會拿全部，#353）；小數天數往下取整
    expect(trendOf(history, 'K1', 'overall', 0, 'r3_plus_5th')).toEqual([]);
    expect(trendOf(history, 'K1', 'overall', 0.5, 'r3_plus_5th')).toEqual([]);
    expect(trendOf(history, 'K1', 'overall', -2, 'r3_plus_5th')).toEqual([]);
    expect(trendOf(history, 'K1', 'overall', Number.NaN, 'r3_plus_5th')).toEqual([]);
    expect(trendOf(history, 'K1', 'overall', 2.9, 'r3_plus_5th')).toEqual([0.86, null]);
  });
});
