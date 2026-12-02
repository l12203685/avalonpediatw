/**
 * 網站牌譜紀錄深連結管理函式測試（packages/web/src/components/records/recordsLink.ts）。
 * 只測匯出的常數與純函式（不含 React hooks），全部使用虛構局號（如 S9901、1590000000000000001）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RECORDS_EVENT,
  clearRecordsHash,
  closeRecords,
  openRecords,
  replaceRecordsId,
  showFullRecord,
} from '../../../web/src/components/records/recordsLink';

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
    pathname: opts.pathname ?? '/records',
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

describe('RECORDS_EVENT 與 openRecords', () => {
  it('RECORDS_EVENT 常數名稱正確', () => {
    expect(RECORDS_EVENT).toBe('avalon:records-hash');
  });

  it('打開新局號時 pushState 並發送 RECORDS_EVENT', () => {
    const env = stubBrowser({ hash: '#records', pathname: '/', search: '?tab=r' });

    openRecords('S9901');

    expect(env.history.pushState).toHaveBeenCalledWith(
      { avalonRecords: 'S9901' },
      '',
      '/?tab=r#records=S9901',
    );
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
    expect((env.dispatchEvent.mock.calls[0][0] as Event).type).toBe(RECORDS_EVENT);
  });

  it('網址已經是同一局時不重複 pushState 也不發送事件', () => {
    const env = stubBrowser({ hash: '#records=S9901' });

    openRecords('S9901');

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

    openRecords('M9002');

    expect(env.location.hash).toBe('#records=M9002');
    expect(env.dispatchEvent).not.toHaveBeenCalled();
  });
});

describe('showFullRecord', () => {
  it('把帶 cut 的網址以 replaceState 換成完整牌譜網址並保留原本 state', () => {
    const originalState = { avalonRecords: 'S9901', extra: true };
    const env = stubBrowser({
      hash: '#records=S9901&upto=5&seat=3',
      pathname: '/r',
      search: '?m=1',
      state: originalState,
    });

    showFullRecord('S9901');

    expect(env.history.replaceState).toHaveBeenCalledWith(
      originalState,
      '',
      '/r?m=1#records=S9901',
    );
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
  });

  it('replaceState 失敗時改寫 window.location.hash 並提前返回不發送事件', () => {
    const env = stubBrowser({
      hash: '#records=S9901&upto=A',
      replaceStateImpl: () => {
        throw new Error('replaceState blocked');
      },
    });

    showFullRecord('S9901');

    expect(env.location.hash).toBe('#records=S9901');
    expect(env.dispatchEvent).not.toHaveBeenCalled();
  });
});

describe('replaceRecordsId', () => {
  it('將別名局號換成正式局號，同時保留 cut（upto 與 seat）並更新 avalonRecords state', () => {
    const env = stubBrowser({
      hash: '#records=S9901&upto=4&seat=2',
      pathname: '/app',
      search: '',
      state: { avalonRecords: 'S9901', keep: 1 },
    });

    replaceRecordsId('1590000000000000001', { upto: 4, seat: '2' });

    expect(env.history.replaceState).toHaveBeenCalledWith(
      { avalonRecords: '1590000000000000001', keep: 1 },
      '',
      '/app#records=1590000000000000001&upto=4&seat=2',
    );
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
  });

  it('目標 hash 與現況相同時不動作', () => {
    const env = stubBrowser({ hash: '#records=S9901&upto=A' });

    replaceRecordsId('S9901', { upto: 'A' });

    expect(env.history.replaceState).not.toHaveBeenCalled();
    expect(env.dispatchEvent).not.toHaveBeenCalled();
  });

  it('沒有 avalonRecords state 時原樣保留 state，且 replaceState 失敗時靜默保留原網址', () => {
    const envNull = stubBrowser({ hash: '#records=S9901', state: null });
    replaceRecordsId('1590000000000000002', null);
    expect(envNull.history.replaceState).toHaveBeenCalledWith(
      null,
      '',
      '/records#records=1590000000000000002',
    );
    expect(envNull.dispatchEvent).toHaveBeenCalledTimes(1);

    const envFail = stubBrowser({
      hash: '#records=S9901',
      replaceStateImpl: () => {
        throw new Error('fail');
      },
    });
    replaceRecordsId('1590000000000000003', null);
    expect(envFail.location.hash).toBe('#records=S9901');
    expect(envFail.dispatchEvent).not.toHaveBeenCalled();
  });
});

describe('closeRecords 與 clearRecordsHash', () => {
  it('目前未打開合法局號時 closeRecords 不動作', () => {
    for (const hash of ['', '#records', '#records=bad-id', '#wiki=wiki-26']) {
      const env = stubBrowser({ hash });
      closeRecords();
      expect(env.history.back).not.toHaveBeenCalled();
      expect(env.history.replaceState).not.toHaveBeenCalled();
      expect(env.dispatchEvent).not.toHaveBeenCalled();
    }
  });

  it('由站內 pushState 打開的局號關閉時呼叫 history.back()', () => {
    const env = stubBrowser({ hash: '#records=S9901', state: { avalonRecords: 'S9901' } });
    closeRecords();
    expect(env.history.back).toHaveBeenCalledTimes(1);
    expect(env.history.replaceState).not.toHaveBeenCalled();
    expect(env.dispatchEvent).not.toHaveBeenCalled();
  });

  it('外連進來（含 #paipu 別名與 cut）關閉時清掉 hash 並發送事件', () => {
    const env = stubBrowser({
      hash: '#paipu=S9901&upto=3',
      pathname: '/site',
      search: '?x=2',
      state: null,
    });
    closeRecords();
    expect(env.history.replaceState).toHaveBeenCalledWith(null, '', '/site?x=2');
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
  });

  it('外連關閉時若 replaceState 拋錯仍退回清空 hash 並發送事件', () => {
    const env = stubBrowser({
      hash: '#records=S9901',
      state: null,
      replaceStateImpl: () => {
        throw new Error('blocked');
      },
    });
    closeRecords();
    expect(env.location.hash).toBe('');
    expect(env.dispatchEvent).toHaveBeenCalledTimes(1);
  });

  it('clearRecordsHash 只清除 #records / #paipu hash（不發送事件），無 window 或其他 hash 不動作', () => {
    vi.stubGlobal('window', undefined);
    expect(() => clearRecordsHash()).not.toThrow();

    const envList = stubBrowser({ hash: '#records', pathname: '/p', search: '?q=1' });
    clearRecordsHash();
    expect(envList.history.replaceState).toHaveBeenCalledWith(null, '', '/p?q=1');
    expect(envList.dispatchEvent).not.toHaveBeenCalled();

    const envItem = stubBrowser({ hash: '#paipu=M9005', pathname: '/p', search: '' });
    clearRecordsHash();
    expect(envItem.history.replaceState).toHaveBeenCalledWith(null, '', '/p');

    const envOther = stubBrowser({ hash: '#wiki=wiki-26' });
    clearRecordsHash();
    expect(envOther.history.replaceState).not.toHaveBeenCalled();

    const envBadId = stubBrowser({ hash: '#records=not_valid' });
    clearRecordsHash();
    expect(envBadId.history.replaceState).not.toHaveBeenCalled();
  });
});
