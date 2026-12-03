/**
 * 網站「百科AI 對局」深連結管理函式測試（packages/web/src/components/aiGames/aiGamesLink.ts）。
 * 只測匯出的純函式（不含 React hook useOpenAiGame），全部使用虛構討論串 id。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearAiGamesHash,
  closeAiGame,
  openAiGame,
} from '../../../web/src/components/aiGames/aiGamesLink';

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
    pathname: opts.pathname ?? '/ai',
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

const DEMO_THREAD_ID = '1590000000000000101';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('openAiGame', () => {
  it('打開新對局時 pushState 並發送 avalon:ai-games-hash 事件', () => {
    const env = stubBrowser({ hash: '#ai-games', pathname: '/', search: '?tab=ai' });

    openAiGame(DEMO_THREAD_ID);

    expect(env.history.pushState).toHaveBeenCalledWith(
      { avalonAiGame: DEMO_THREAD_ID },
      '',
      `/?tab=ai#ai-games=${DEMO_THREAD_ID}`,
    );
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
    expect((env.dispatchEvent.mock.calls[0][0] as Event).type).toBe('avalon:ai-games-hash');
  });

  it('網址已經是同一局時不重複 pushState 也不發送事件', () => {
    const env = stubBrowser({ hash: `#ai-games=${DEMO_THREAD_ID}` });

    openAiGame(DEMO_THREAD_ID);

    expect(env.history.pushState).not.toHaveBeenCalled();
    expect(env.dispatchEvent).not.toHaveBeenCalled();
  });

  it('pushState 拋出例外時改寫 window.location.hash 且不發送事件', () => {
    const env = stubBrowser({
      hash: '',
      pushStateImpl: () => {
        throw new Error('pushState blocked');
      },
    });

    openAiGame(DEMO_THREAD_ID);

    expect(env.location.hash).toBe(`#ai-games=${DEMO_THREAD_ID}`);
    expect(env.dispatchEvent).not.toHaveBeenCalled();
  });

  it('傳入空字串時會組出清單 hash #ai-games（對齊現行行為）', () => {
    const env = stubBrowser({ hash: '' });

    openAiGame('');

    expect(env.history.pushState).toHaveBeenCalledWith({ avalonAiGame: '' }, '', '/ai#ai-games');
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
  });
});

describe('closeAiGame', () => {
  it('未打開合法對局 id 時不動作', () => {
    for (const hash of ['', '#ai-games', '#ai-games=abc', '#ai-games=12345', '#records=S9901']) {
      const env = stubBrowser({ hash });
      closeAiGame();
      expect(env.history.back).not.toHaveBeenCalled();
      expect(env.history.replaceState).not.toHaveBeenCalled();
      expect(env.dispatchEvent).not.toHaveBeenCalled();
    }
  });

  it('由站內 pushState 打開的對局關閉時呼叫 history.back()', () => {
    const env = stubBrowser({
      hash: `#ai-games=${DEMO_THREAD_ID}`,
      state: { avalonAiGame: DEMO_THREAD_ID },
    });

    closeAiGame();

    expect(env.history.back).toHaveBeenCalledTimes(1);
    expect(env.history.replaceState).not.toHaveBeenCalled();
    expect(env.dispatchEvent).not.toHaveBeenCalled();
  });

  it('外部連結直接進來（含 #aigames 別名）關閉時 replaceState 回清單 #ai-games 並發送事件', () => {
    const env = stubBrowser({
      hash: `#aigames/${DEMO_THREAD_ID}`,
      pathname: '/site',
      search: '?k=1',
      state: null,
    });

    closeAiGame();

    expect(env.history.replaceState).toHaveBeenCalledWith(null, '', '/site?k=1#ai-games');
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
    expect((env.dispatchEvent.mock.calls[0][0] as Event).type).toBe('avalon:ai-games-hash');
  });

  it('外連關閉時 replaceState 失敗仍退回設定 #ai-games 並發送事件', () => {
    const env = stubBrowser({
      hash: `#ai-games=${DEMO_THREAD_ID}`,
      state: null,
      replaceStateImpl: () => {
        throw new Error('blocked');
      },
    });

    closeAiGame();

    expect(env.location.hash).toBe('#ai-games');
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
  });
});

describe('clearAiGamesHash', () => {
  it('window 不存在或非 #ai-games hash 時不動作', () => {
    vi.stubGlobal('window', undefined);
    expect(() => clearAiGamesHash()).not.toThrow();

    for (const hash of ['', '#wiki=wiki-26', '#ai-games=not-digits']) {
      const env = stubBrowser({ hash });
      clearAiGamesHash();
      expect(env.history.replaceState).not.toHaveBeenCalled();
    }
  });

  it('離開頁籤時清掉 #ai-games、#aigames 與帶局號的 hash，且不發送事件', () => {
    for (const hash of ['#ai-games', '#aigames', `#ai-games=${DEMO_THREAD_ID}`]) {
      const env = stubBrowser({ hash, pathname: '/p', search: '?x=1' });
      clearAiGamesHash();
      expect(env.history.replaceState).toHaveBeenCalledWith(null, '', '/p?x=1');
      expect(env.dispatchEvent).not.toHaveBeenCalled();
    }
  });

  it('clearAiGamesHash 遇到 replaceState 拋錯時退回清空 window.location.hash', () => {
    const env = stubBrowser({
      hash: '#ai-games',
      replaceStateImpl: () => {
        throw new Error('blocked');
      },
    });

    clearAiGamesHash();

    expect(env.location.hash).toBe('');
  });
});
