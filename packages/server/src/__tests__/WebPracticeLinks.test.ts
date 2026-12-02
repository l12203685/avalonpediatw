/**
 * 網站「我的練習局」連結與 localStorage 紀錄工具（packages/web/src/utils/practiceLinks.ts）的單元測試。
 * 測試資料皆為虛構練習局代號與隨機樣式金鑰。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isPracticeLink,
  parsePracticeHistoryHash,
  practiceHistoryHash,
  practiceHistoryUrl,
  practiceLinkKey,
  readPracticeLinks,
  rememberPracticeLink,
} from '../../../web/src/utils/practiceLinks';

const STORAGE_KEY = 'avalon_practice_links';
const VALID_ID = 'PRACTICE-TEST0001';
const VALID_KEY = 'AbCdEfGh12345678'; // 16 字元下限

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
  };
}

describe('isPracticeLink 格式驗證', () => {
  it('接受合法的局號、金鑰與時間戳（含長度上下界與允許字元）', () => {
    expect(isPracticeLink({ gameId: 'PRACTICE-A1B2', key: VALID_KEY, endedAt: 0 })).toBe(true);
    expect(
      isPracticeLink({
        gameId: `PRACTICE-${'A'.repeat(32)}`,
        key: `${'aZ09_-'.repeat(10)}1234`, // 64 字元上限
        endedAt: 1733100000000,
      }),
    ).toBe(true);
  });

  it('拒絕 null、原始型別、缺少欄位、局號或金鑰格式不符', () => {
    expect(isPracticeLink(null)).toBe(false);
    expect(isPracticeLink(undefined)).toBe(false);
    expect(isPracticeLink('PRACTICE-TEST0001')).toBe(false);
    expect(isPracticeLink({})).toBe(false);
    // 局號格式錯誤（太短、太長、含小寫、缺少前綴）
    expect(isPracticeLink({ gameId: 'PRACTICE-ABC', key: VALID_KEY, endedAt: 1 })).toBe(false);
    expect(isPracticeLink({ gameId: `PRACTICE-${'A'.repeat(33)}`, key: VALID_KEY, endedAt: 1 })).toBe(false);
    expect(isPracticeLink({ gameId: 'PRACTICE-abcd', key: VALID_KEY, endedAt: 1 })).toBe(false);
    expect(isPracticeLink({ gameId: 'ROOM-1234', key: VALID_KEY, endedAt: 1 })).toBe(false);
    // 金鑰格式錯誤（太短、太長、含非法字元）
    expect(isPracticeLink({ gameId: VALID_ID, key: 'short15chars___', endedAt: 1 })).toBe(false);
    expect(isPracticeLink({ gameId: VALID_ID, key: 'a'.repeat(65), endedAt: 1 })).toBe(false);
    expect(isPracticeLink({ gameId: VALID_ID, key: 'invalid.dot.123456', endedAt: 1 })).toBe(false);
    // endedAt 非數字
    expect(isPracticeLink({ gameId: VALID_ID, key: VALID_KEY, endedAt: '100' })).toBe(false);
  });

  it('endedAt 要是有限數字：NaN、Infinity、-Infinity 都不算（#353）', () => {
    expect(isPracticeLink({ gameId: VALID_ID, key: VALID_KEY, endedAt: NaN })).toBe(false);
    expect(isPracticeLink({ gameId: VALID_ID, key: VALID_KEY, endedAt: Infinity })).toBe(false);
    expect(isPracticeLink({ gameId: VALID_ID, key: VALID_KEY, endedAt: -Infinity })).toBe(false);
    expect(isPracticeLink({ gameId: VALID_ID, key: VALID_KEY, endedAt: 1733100000000 })).toBe(true);
  });
});

describe('localStorage 存取（readPracticeLinks / rememberPracticeLink / practiceLinkKey）', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('空的或尚未寫入的 storage 回傳空陣列且查不到金鑰', () => {
    expect(readPracticeLinks()).toEqual([]);
    expect(practiceLinkKey(VALID_ID)).toBeUndefined();
  });

  it('損壞的 JSON、非陣列資料或 storage 拋錯時皆安全回傳空陣列', () => {
    storage.setItem(STORAGE_KEY, '{not-valid-json');
    expect(readPracticeLinks()).toEqual([]);

    storage.setItem(STORAGE_KEY, JSON.stringify({ gameId: VALID_ID }));
    expect(readPracticeLinks()).toEqual([]);

    storage.setItem(STORAGE_KEY, 'null');
    expect(readPracticeLinks()).toEqual([]);

    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('storage blocked');
      },
      setItem: () => {
        throw new Error('storage blocked');
      },
    });
    expect(readPracticeLinks()).toEqual([]);
    expect(() => rememberPracticeLink(VALID_ID, VALID_KEY, 1000)).not.toThrow();
  });

  it('讀取時會過濾掉無效項目並限制最多 50 筆', () => {
    const validItems = Array.from({ length: 55 }, (_, i) => ({
      gameId: `PRACTICE-G${String(i).padStart(4, '0')}`,
      key: `KeyValue_${String(i).padStart(8, '0')}`,
      endedAt: 1000 + i,
    }));
    const mixed = [{ bad: true }, null, ...validItems];
    storage.setItem(STORAGE_KEY, JSON.stringify(mixed));

    const result = readPracticeLinks();
    expect(result).toHaveLength(50);
    expect(result[0].gameId).toBe('PRACTICE-G0000');
    expect(result[49].gameId).toBe('PRACTICE-G0049');
  });

  it('rememberPracticeLink 會依 endedAt 新到舊排序、同局覆蓋、忽略無效輸入並維持最多 50 筆', () => {
    rememberPracticeLink('PRACTICE-OLD1', 'KeyOld1_12345678', 1000);
    rememberPracticeLink('PRACTICE-NEW1', 'KeyNew1_12345678', 3000);
    rememberPracticeLink('PRACTICE-MID1', 'KeyMid1_12345678', 2000);
    // 無效局號與金鑰應直接忽略
    rememberPracticeLink('BAD-ID', VALID_KEY, 9999);
    rememberPracticeLink(VALID_ID, 'short', 9999);

    expect(readPracticeLinks().map((l) => l.gameId)).toEqual([
      'PRACTICE-NEW1',
      'PRACTICE-MID1',
      'PRACTICE-OLD1',
    ]);

    // 同一局更新金鑰與時間後應只留一筆並移到最前面
    rememberPracticeLink('PRACTICE-OLD1', 'KeyOld1_Updated1', 5000);
    expect(readPracticeLinks().map((l) => l.gameId)).toEqual([
      'PRACTICE-OLD1',
      'PRACTICE-NEW1',
      'PRACTICE-MID1',
    ]);
    expect(practiceLinkKey('PRACTICE-OLD1')).toBe('KeyOld1_Updated1');
    expect(practiceLinkKey('PRACTICE-MISSING')).toBeUndefined();

    // 寫入超過 50 筆時保留最新的 50 筆
    storage.clear();
    for (let i = 1; i <= 55; i++) {
      rememberPracticeLink(
        `PRACTICE-L${String(i).padStart(4, '0')}`,
        `KeyLimit_${String(i).padStart(8, '0')}`,
        i * 100,
      );
    }
    const capped = readPracticeLinks();
    expect(capped).toHaveLength(50);
    expect(capped[0].gameId).toBe('PRACTICE-L0055');
    expect(capped[49].gameId).toBe('PRACTICE-L0006');
  });
});

describe('hash 與 URL 組裝與解析', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('practiceHistoryHash 有局號與金鑰時帶參數，否則回傳列表 hash', () => {
    expect(practiceHistoryHash(VALID_ID, VALID_KEY)).toBe(`#my-practice=${VALID_ID}.${VALID_KEY}`);
    expect(practiceHistoryHash(VALID_ID)).toBe('#my-practice');
    expect(practiceHistoryHash(undefined, VALID_KEY)).toBe('#my-practice');
    expect(practiceHistoryHash('', VALID_KEY)).toBe('#my-practice');
    expect(practiceHistoryHash()).toBe('#my-practice');
  });

  it('practiceHistoryUrl 結合 window.location.origin 與 hash', () => {
    vi.stubGlobal('window', { location: { origin: 'https://avalon.example.test' } });
    expect(practiceHistoryUrl(VALID_ID, VALID_KEY)).toBe(
      `https://avalon.example.test/#my-practice=${VALID_ID}.${VALID_KEY}`,
    );
    expect(practiceHistoryUrl('', '')).toBe('https://avalon.example.test/#my-practice');
  });

  it('parsePracticeHistoryHash 解析各種別名、大小寫、URI 編碼與合法局號金鑰', () => {
    expect(parsePracticeHistoryHash('my-practice')).toBe(true);
    expect(parsePracticeHistoryHash('mypractice')).toBe(true);
    expect(parsePracticeHistoryHash('MY-PRACTICE')).toBe(true);
    expect(parsePracticeHistoryHash('practice-log')).toBe(true);
    expect(parsePracticeHistoryHash('practicelog')).toBe(true);
    expect(parsePracticeHistoryHash('我的練習局')).toBe(true);
    expect(parsePracticeHistoryHash(encodeURIComponent('我的練習局'))).toBe(true);
    expect(parsePracticeHistoryHash('  my-practice  ')).toBe(true);

    expect(parsePracticeHistoryHash(`my-practice=${VALID_ID}.${VALID_KEY}`)).toEqual({
      id: VALID_ID,
      key: VALID_KEY,
    });
    expect(parsePracticeHistoryHash(`practice-log/${VALID_ID}.${VALID_KEY}`)).toEqual({
      id: VALID_ID,
      key: VALID_KEY,
    });
    expect(parsePracticeHistoryHash(`${encodeURIComponent('我的練習局')}=${VALID_ID}.${VALID_KEY}`)).toEqual({
      id: VALID_ID,
      key: VALID_KEY,
    });
  });

  it('parsePracticeHistoryHash 面對無效參數退回列表（true），不相關或壞輸入回傳 null', () => {
    // 路由符合但參數格式不合法 → 退回打開列表
    expect(parsePracticeHistoryHash(`my-practice=${VALID_ID}`)).toBe(true);
    expect(parsePracticeHistoryHash(`my-practice=${VALID_ID}.short`)).toBe(true);
    expect(parsePracticeHistoryHash(`my-practice=BADID.${VALID_KEY}`)).toBe(true);
    expect(parsePracticeHistoryHash(`my-practice=.${VALID_KEY}`)).toBe(true);
    expect(parsePracticeHistoryHash(`my-practice=${VALID_ID}.${VALID_KEY}.extra`)).toBe(true);

    // 不相干路徑、含 # 前綴、空字串、損壞的 percent-encoding
    expect(parsePracticeHistoryHash('')).toBeNull();
    expect(parsePracticeHistoryHash('   ')).toBeNull();
    expect(parsePracticeHistoryHash('#my-practice')).toBeNull();
    expect(parsePracticeHistoryHash('records')).toBeNull();
    expect(parsePracticeHistoryHash('my-practice?foo=bar')).toBeNull();
    expect(parsePracticeHistoryHash('%E0%A4%A')).toBeNull();
  });
});
