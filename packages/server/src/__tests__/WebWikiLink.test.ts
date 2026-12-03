/**
 * 網站百科深連結管理函式測試（packages/web/src/components/wikiLink.ts）。
 * 只測匯出的純函式（不含 React hook useOpenWiki），使用 stub window 與 history 避免互相污染。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canonicalizeWikiHash,
  clearWikiHash,
  closeWikiArticle,
  currentWikiTarget,
  openWikiArticle,
} from '../../../web/src/components/wikiLink';
import { wikiHash } from '../../../web/src/utils/wikiHash';

interface MockWindowOpts {
  hash?: string;
  pathname?: string;
  search?: string;
  state?: unknown;
  pushStateImpl?: (state: unknown, unused: string, url?: string | URL | null) => void;
  replaceStateImpl?: (state: unknown, unused: string, url?: string | URL | null) => void;
}

interface MockWindowEnv {
  location: { hash: string; pathname: string; search: string };
  history: {
    state: unknown;
    pushState: ReturnType<typeof vi.fn>;
    replaceState: ReturnType<typeof vi.fn>;
    back: ReturnType<typeof vi.fn>;
  };
  dispatchEvent: ReturnType<typeof vi.fn>;
}

function stubBrowser(opts: MockWindowOpts = {}): MockWindowEnv {
  const location = {
    hash: opts.hash ?? '',
    pathname: opts.pathname ?? '/pedia',
    search: opts.search ?? '',
  };
  const history = {
    state: opts.state ?? null,
    pushState: vi.fn((state: unknown, unused: string, url?: string | URL | null) => {
      if (opts.pushStateImpl) {
        opts.pushStateImpl(state, unused, url);
        return;
      }
      history.state = state;
      const u = String(url ?? '');
      const idx = u.indexOf('#');
      location.hash = idx >= 0 ? u.slice(idx) : '';
    }),
    replaceState: vi.fn((state: unknown, unused: string, url?: string | URL | null) => {
      if (opts.replaceStateImpl) {
        opts.replaceStateImpl(state, unused, url);
        return;
      }
      history.state = state;
      const u = String(url ?? '');
      const idx = u.indexOf('#');
      location.hash = idx >= 0 ? u.slice(idx) : '';
    }),
    back: vi.fn(),
  };
  const dispatchEvent = vi.fn(() => true);
  vi.stubGlobal('window', { location, history, dispatchEvent });
  return { location, history, dispatchEvent };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('currentWikiTarget', () => {
  it('window 不存在時回傳 null', () => {
    vi.stubGlobal('window', undefined);
    expect(currentWikiTarget()).toBeNull();
  });

  it('空 hash、無文章 id 的 #wiki 或其他頁籤 hash 回傳 null', () => {
    for (const hash of ['', '#wiki', '#wiki/', '#wiki=bad id!', '#records=S9001', '#concepts']) {
      stubBrowser({ hash });
      expect(currentWikiTarget()).toBeNull();
    }
  });

  it('解析一般文章與章節錨點', () => {
    stubBrowser({ hash: '#wiki=wiki-26' });
    expect(currentWikiTarget()).toEqual({ id: 'wiki-26' });

    stubBrowser({ hash: wikiHash('wiki-26', '乙、大局觀') });
    expect(currentWikiTarget()).toEqual({ id: 'wiki-26', section: '乙、大局觀' });
  });

  it('自動解析舊文章轉址（含附帶章節與不含章節的轉址）', () => {
    stubBrowser({ hash: '#wiki=wiki-62' });
    expect(currentWikiTarget()).toEqual({ id: 'wiki-26', section: '乙、大局觀' });

    stubBrowser({ hash: '#wiki=wiki-211' });
    expect(currentWikiTarget()).toEqual({ id: 'wiki-66' });
  });

  it('網址明確帶了 &sec= 時優先於轉址預設章節，並一併套用章節別名', () => {
    const oldSec = '後置位梅林：給資訊，還是派雜魚認得下的組合？';
    const newSec = '後半區梅林：給資訊，還是派忠臣認得下的組合？';

    stubBrowser({ hash: wikiHash('wiki-33', oldSec) });
    expect(currentWikiTarget()).toEqual({ id: 'wiki-175', section: newSec });

    stubBrowser({ hash: wikiHash('wiki-175', oldSec) });
    expect(currentWikiTarget()).toEqual({ id: 'wiki-175', section: newSec });

    // 第一次改名後的舊連結（已是「後半區」，仍使用已廢止的「雜魚」）也必須轉到最新版。
    const intermediateSec = '後半區梅林：給資訊，還是派雜魚認得下的組合？';
    stubBrowser({ hash: wikiHash('wiki-175', intermediateSec) });
    expect(currentWikiTarget()).toEqual({ id: 'wiki-175', section: newSec });
  });
});

describe('canonicalizeWikiHash', () => {
  it('window 不存在、非文章 hash 或已是正式網址時不改寫 history', () => {
    vi.stubGlobal('window', undefined);
    expect(() => canonicalizeWikiHash()).not.toThrow();

    const envEmpty = stubBrowser({ hash: '#wiki' });
    canonicalizeWikiHash();
    expect(envEmpty.history.replaceState).not.toHaveBeenCalled();

    const envCanonical = stubBrowser({ hash: '#wiki=wiki-26' });
    canonicalizeWikiHash();
    expect(envCanonical.history.replaceState).not.toHaveBeenCalled();
  });

  it('舊文章 id 會以 replaceState 換成主文網址並更新 avalonWiki state', () => {
    const env = stubBrowser({
      hash: '#wiki=wiki-62',
      pathname: '/app',
      search: '?lang=zh',
      state: { avalonWiki: 'wiki-62', from: 'list' },
    });

    canonicalizeWikiHash();

    const expectedHash = wikiHash('wiki-26', '乙、大局觀');
    expect(env.history.replaceState).toHaveBeenCalledWith(
      { avalonWiki: 'wiki-26', from: 'list' },
      '',
      `/app?lang=zh${expectedHash}`,
    );
    expect(env.dispatchEvent).not.toHaveBeenCalled();
  });

  it('舊章節別名會換成新章節，且外連進來無 state 時保持 state 為 null', () => {
    const oldSec = '後置位梅林：給資訊，還是派雜魚認得下的組合？';
    const newSec = '後半區梅林：給資訊，還是派忠臣認得下的組合？';
    const env = stubBrowser({ hash: wikiHash('wiki-175', oldSec), state: null });

    canonicalizeWikiHash();

    expect(env.history.replaceState).toHaveBeenCalledWith(
      null,
      '',
      `/pedia${wikiHash('wiki-175', newSec)}`,
    );

    // 另一條已分享出去的中間版本網址，也需被 canonicalize（非只在讀取時解別名）。
    const intermediateSec = '後半區梅林：給資訊，還是派雜魚認得下的組合？';
    const intermediate = stubBrowser({ hash: wikiHash('wiki-175', intermediateSec), state: null });
    canonicalizeWikiHash();
    expect(intermediate.history.replaceState).toHaveBeenCalledWith(
      null,
      '',
      `/pedia${wikiHash('wiki-175', newSec)}`,
    );
  });

  it('replaceState 失敗時改為直接寫入 window.location.hash', () => {
    const env = stubBrowser({
      hash: '#wiki=wiki-211',
      replaceStateImpl: () => {
        throw new Error('blocked');
      },
    });

    canonicalizeWikiHash();

    expect(env.location.hash).toBe('#wiki=wiki-66');
  });
});

describe('openWikiArticle', () => {
  it('從清單打開文章時 pushState 並發送自訂事件，同時解析轉址與章節別名', () => {
    const env = stubBrowser({ hash: '#wiki', pathname: '/', search: '?v=1' });

    openWikiArticle('wiki-62');

    const expectedHash = wikiHash('wiki-26', '乙、大局觀');
    expect(env.history.pushState).toHaveBeenCalledWith(
      { avalonWiki: 'wiki-26' },
      '',
      `/?v=1${expectedHash}`,
    );
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
    expect((env.dispatchEvent.mock.calls[0][0] as Event).type).toBe('avalon:wiki-hash');
  });

  it('點擊與目前網址相同的文章與章節時不改 history，仍發送事件以便重新捲動', () => {
    const current = wikiHash('wiki-26', '乙、大局觀');
    const env = stubBrowser({ hash: current });

    openWikiArticle('wiki-26', '乙、大局觀');

    expect(env.history.pushState).not.toHaveBeenCalled();
    expect(env.history.replaceState).not.toHaveBeenCalled();
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
  });

  it('已打開某篇文章時切換另一篇使用 replaceState 並保留原本的 history.state', () => {
    const originalState = { avalonWiki: 'wiki-26' };
    const env = stubBrowser({ hash: '#wiki=wiki-26', state: originalState });

    openWikiArticle('wiki-66');

    expect(env.history.pushState).not.toHaveBeenCalled();
    expect(env.history.replaceState).toHaveBeenCalledWith(originalState, '', '/pedia#wiki=wiki-66');
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
  });

  it('pushState 拋出例外時退回直接設定 window.location.hash 且不重複發送事件', () => {
    const env = stubBrowser({
      hash: '',
      pushStateImpl: () => {
        throw new Error('SecurityError');
      },
    });

    openWikiArticle('wiki-26');

    expect(env.location.hash).toBe('#wiki=wiki-26');
    expect(env.dispatchEvent).not.toHaveBeenCalled();
  });
});

describe('closeWikiArticle 與 clearWikiHash', () => {
  it('目前未打開文章時 closeWikiArticle 不動作', () => {
    const env = stubBrowser({ hash: '#wiki' });
    closeWikiArticle();
    expect(env.history.back).not.toHaveBeenCalled();
    expect(env.history.replaceState).not.toHaveBeenCalled();
    expect(env.dispatchEvent).not.toHaveBeenCalled();
  });

  it('由站內 pushState 打開的文章關閉時呼叫 history.back()', () => {
    const env = stubBrowser({ hash: '#wiki=wiki-26', state: { avalonWiki: 'wiki-26' } });
    closeWikiArticle();
    expect(env.history.back).toHaveBeenCalledTimes(1);
    expect(env.history.replaceState).not.toHaveBeenCalled();
    expect(env.dispatchEvent).not.toHaveBeenCalled();
  });

  it('外部連結直接進來的文章關閉時清掉 hash 並發送事件', () => {
    const env = stubBrowser({ hash: '#wiki=wiki-26', pathname: '/home', search: '?a=1', state: null });
    closeWikiArticle();
    expect(env.history.back).not.toHaveBeenCalled();
    expect(env.history.replaceState).toHaveBeenCalledWith(null, '', '/home?a=1');
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
  });

  it('clearWikiHash 會清掉 #wiki 與 #concepts，並忽略其他頁籤與無 window 情境', () => {
    vi.stubGlobal('window', undefined);
    expect(() => clearWikiHash()).not.toThrow();

    const envWiki = stubBrowser({ hash: '#wiki=wiki-26', pathname: '/p', search: '?x=1' });
    clearWikiHash();
    expect(envWiki.history.replaceState).toHaveBeenCalledWith(null, '', '/p?x=1');
    expect(envWiki.dispatchEvent).toHaveBeenCalledTimes(1);

    const envConcepts = stubBrowser({ hash: '#concepts=demo-card-01', pathname: '/p', search: '' });
    clearWikiHash();
    expect(envConcepts.history.replaceState).toHaveBeenCalledWith(null, '', '/p');
    expect(envConcepts.dispatchEvent).toHaveBeenCalledTimes(1);

    const envOther = stubBrowser({ hash: '#records=S9001' });
    clearWikiHash();
    expect(envOther.history.replaceState).not.toHaveBeenCalled();
    expect(envOther.dispatchEvent).not.toHaveBeenCalled();
  });
});
