/**
 * 網站「強制更新（清除本機快取並保留登入狀態）」純邏輯測試（packages/web/src/utils/forceRefresh.ts）。
 * 僅使用虛構資料與 stub 全域物件，不在真實瀏覽器環境執行。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forceRefresh } from '../../../web/src/utils/forceRefresh';

interface MemoryStorage {
  readonly length: number;
  key: (index: number) => string | null;
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  clear: () => void;
  dump: () => Record<string, string>;
}

function createMemoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length(): number {
      return store.size;
    },
    key(index: number): string | null {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key) ?? null : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
    dump(): Record<string, string> {
      return Object.fromEntries(store.entries());
    },
  };
}

function stubWindowLocation(href: string): { replace: ReturnType<typeof vi.fn> } {
  const replace = vi.fn();
  vi.stubGlobal('window', {
    location: { href, replace },
  });
  return { replace };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('forceRefresh', () => {
  it('清除非登入相關的 localStorage，並保留白名單與 firebase: 前綴鍵', async () => {
    const local = createMemoryStorage({
      'firebase:authUser:demo:[DEFAULT]': '{"uid":"demo-uid"}',
      'firebase:host:demo.firebaseio.com': 'demo-host',
      avalon_bind_refresh_token: 'tok-demo-001',
      avalon_player_name: '測試代號A',
      avalon_room_cache: 'stale-room',
      avalon_locale: 'zh-TW',
      'Firebase:case-sensitive': 'should-be-cleared',
    });
    const session = createMemoryStorage({ temp_draft: '123' });
    const clearSession = vi.spyOn(session, 'clear');
    const deleteCache = vi.fn().mockResolvedValue(true);
    const cacheKeys = vi.fn().mockResolvedValue(['cache-v1', 'cache-v2']);
    const { replace } = stubWindowLocation('https://example.test/lobby?room=R001#top');

    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('sessionStorage', session);
    vi.stubGlobal('caches', { keys: cacheKeys, delete: deleteCache });
    vi.spyOn(Date, 'now').mockReturnValue(1700000000123);

    await forceRefresh();

    expect(local.dump()).toEqual({
      'firebase:authUser:demo:[DEFAULT]': '{"uid":"demo-uid"}',
      'firebase:host:demo.firebaseio.com': 'demo-host',
      avalon_bind_refresh_token: 'tok-demo-001',
      avalon_player_name: '測試代號A',
    });
    expect(clearSession).toHaveBeenCalledTimes(1);
    expect(session.dump()).toEqual({});
    expect(cacheKeys).toHaveBeenCalledTimes(1);
    expect(deleteCache).toHaveBeenCalledTimes(2);
    expect(deleteCache).toHaveBeenCalledWith('cache-v1');
    expect(deleteCache).toHaveBeenCalledWith('cache-v2');
    expect(replace).toHaveBeenCalledWith('https://example.test/lobby?room=R001&t=1700000000123#top');
  });

  it('原本網址已有 ?t= 參數時會覆寫為新的時間戳記', async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.stubGlobal('sessionStorage', createMemoryStorage());
    vi.stubGlobal('caches', undefined);
    const { replace } = stubWindowLocation('https://example.test/?t=111&tab=wiki#wiki=wiki-26');
    vi.spyOn(Date, 'now').mockReturnValue(1700000099999);

    await forceRefresh();

    expect(replace).toHaveBeenCalledWith('https://example.test/?t=1700000099999&tab=wiki#wiki=wiki-26');
  });

  it('localStorage.key 回傳 null 或 getItem 回傳 null 時安全跳過', async () => {
    const setItem = vi.fn();
    const clear = vi.fn();
    vi.stubGlobal('localStorage', {
      length: 3,
      key: (i: number) => (i === 0 ? null : i === 1 ? 'avalon_player_name' : 'firebase:session'),
      getItem: (k: string) => (k === 'avalon_player_name' ? null : 'kept-val'),
      setItem,
      clear,
    });
    vi.stubGlobal('sessionStorage', createMemoryStorage());
    vi.stubGlobal('caches', undefined);
    const { replace } = stubWindowLocation('https://example.test/');
    vi.spyOn(Date, 'now').mockReturnValue(1700000000001);

    await forceRefresh();

    expect(clear).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith('firebase:session', 'kept-val');
    expect(replace).toHaveBeenCalledWith('https://example.test/?t=1700000000001');
  });

  it('localStorage、sessionStorage 與 caches 皆拋出例外時仍會執行強制重載', async () => {
    vi.stubGlobal('localStorage', {
      get length(): number {
        throw new Error('storage disabled');
      },
      clear: vi.fn(),
    });
    vi.stubGlobal('sessionStorage', {
      clear: vi.fn(() => {
        throw new Error('session disabled');
      }),
    });
    vi.stubGlobal('caches', {
      keys: vi.fn().mockRejectedValue(new Error('opaque iframe')),
      delete: vi.fn(),
    });
    const { replace } = stubWindowLocation('https://example.test/settings');
    vi.spyOn(Date, 'now').mockReturnValue(1700000000456);

    await expect(forceRefresh()).resolves.toBeUndefined();
    expect(replace).toHaveBeenCalledWith('https://example.test/settings?t=1700000000456');
  });

  it('caches 為未定義或缺少 keys 方法時不報錯並正常重載', async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.stubGlobal('sessionStorage', createMemoryStorage());
    vi.stubGlobal('caches', {});
    const { replace } = stubWindowLocation('https://example.test/');
    vi.spyOn(Date, 'now').mockReturnValue(1700000000789);

    await expect(forceRefresh()).resolves.toBeUndefined();
    expect(replace).toHaveBeenCalledWith('https://example.test/?t=1700000000789');
  });

  it('window.location.href 為不合法網址時會 reject（現行行為未包 try/catch）', async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.stubGlobal('sessionStorage', createMemoryStorage());
    vi.stubGlobal('caches', undefined);
    stubWindowLocation('not-a-valid-url');

    await expect(forceRefresh()).rejects.toThrow();
  });
});
