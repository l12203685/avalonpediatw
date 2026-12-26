/**
 * 換頁也記進瀏覽器歷史（packages/web/src/utils/pageHistory.ts、services/pageHistorySync.ts）：
 * 以前在牌譜紀錄看完一局再按上一頁會直接離開網站。這裡用假的 window 走一遍真的會按的路。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useGameStore, type GameState } from '../../../web/src/store/gameStore';
import { historyMove, historyPageOf, pageOfHistoryState, pageOnlyState } from '../../../web/src/utils/pageHistory';
import { startPageHistory, type PageHistory } from '../../../web/src/services/pageHistorySync';
import { openRecords } from '../../../web/src/components/records/recordsLink';
import { goSitePage } from '../../../web/src/components/start/siteGo';
import { parseStatsHash } from '../../../web/src/utils/statsLinks';

/** 測試用到的連結就這幾種（正式的對照在 App.tsx 的 stateOfLink）。 */
const hashPage = (hash: string): GameState | null => {
  const link = parseStatsHash(hash);
  if (!link) return null;
  if (link.kind === 'study' || link.kind === 'player') return 'analysis';
  if (link.kind === 'records' || link.kind === 'wiki' || link.kind === 'aiGames') return link.kind;
  return 'analytics';
};

class FakeWindow extends EventTarget {
  entries: { state: unknown; url: string }[] = [{ state: null, url: '/' }];
  at = 0;
  scrollTo = (): void => undefined;
  localStorage = { getItem: (): null => null, setItem: (): void => undefined };

  get location(): URL { return new URL(this.entries[this.at].url, 'https://site.test'); }

  get history(): Pick<History, 'state' | 'pushState' | 'replaceState' | 'back'> {
    return {
      state: this.entries[this.at].state,
      pushState: (state, _title, url): void => {
        this.entries = [...this.entries.slice(0, this.at + 1), { state, url: String(url ?? this.entries[this.at].url) }];
        this.at += 1;
      },
      replaceState: (state, _title, url): void => {
        this.entries[this.at] = { state, url: String(url ?? this.entries[this.at].url) };
      },
      back: (): void => this.go(-1),
    };
  }

  go(delta: number): void {
    const before = this.location.hash;
    this.at += delta;
    this.dispatchEvent(Object.assign(new Event('popstate'), { state: this.entries[this.at].state }));
    if (before !== this.location.hash) this.dispatchEvent(new Event('hashchange'));
  }

  /** 點一個 # 連結：瀏覽器自己多一筆、state 是 null。 */
  clickHash(hash: string): void {
    this.entries = [...this.entries.slice(0, this.at + 1), { state: null, url: `/${hash}` }];
    this.at += 1;
    this.dispatchEvent(Object.assign(new Event('popstate'), { state: null }));
    this.dispatchEvent(new Event('hashchange'));
  }
}

let win: FakeWindow;
let pages: PageHistory;
let opened: string[];

function start(link = '', home: GameState = 'start'): void {
  win = new FakeWindow();
  win.entries[0].url = `/${link}`;
  (globalThis as { window?: unknown }).window = win;
  useGameStore.setState({ gameState: 'home', statsFocus: null });
  pages = startPageHistory((s) => (s === 'home' ? home : s), hashPage);
  opened = [];
  // App 的 onHash：連結打開頁面；上一頁已經換好的就不再開一次
  win.addEventListener('hashchange', () => {
    if (pages.handledPop(hash())) return;
    const linked = hashPage(hash());
    if (linked) { opened.push(hash()); useGameStore.getState().setGameState(linked); }
  });
}
const page = (): GameState => useGameStore.getState().gameState;
const hash = (): string => win.location.hash;

describe('換頁與上一頁', () => {
  beforeEach(() => start());
  afterEach(() => { pages.stop(); delete (globalThis as { window?: unknown }).window; });

  it('首頁 → 戰績統計 → 牌譜紀錄：上一頁一頁一頁退回去，下一頁再往前', () => {
    goSitePage('analytics');
    goSitePage('records');
    expect(win.entries).toHaveLength(3);
    win.go(-1);
    expect(page()).toBe('analytics');
    win.go(-1);
    expect(page()).toBe('start');
    win.go(1);
    expect(page()).toBe('analytics');
    expect(win.entries).toHaveLength(3); // 退回去不會再多記
  });

  it('看一局牌譜時換到別頁，上一頁回到那一局，再上一頁回清單', () => {
    goSitePage('records');
    openRecords('123456789012345678');
    const record = hash();
    expect(record).toContain('123456789012345678');
    goSitePage('analytics');
    expect(hash()).toBe('');
    win.go(-1);
    expect([page(), hash()]).toEqual(['records', record]);
    win.go(-1);
    expect([page(), hash()]).toEqual(['records', '']);
    expect(opened).toEqual([]); // 沒有被當成新連結再開一次
  });

  it('看一局牌譜時按導覽列的「牌譜紀錄」：回到清單，不是留在那一局', () => {
    goSitePage('records');
    openRecords('123456789012345678');
    goSitePage('records');
    expect([page(), hash()]).toEqual(['records', '']);
  });

  it('點 # 連結只記一筆，上一頁回到原本那一頁', () => {
    goSitePage('analytics');
    win.clickHash('#wiki=wiki-24');
    expect(page()).toBe('wiki');
    expect(win.entries).toHaveLength(3);
    win.go(-1);
    expect(page()).toBe('analytics');
    win.go(1);
    expect([page(), hash()]).toEqual(['wiki', '#wiki=wiki-24']);
    expect(opened).toEqual(['#wiki=wiki-24']);
    // 退回來以後再點一次同一個連結照樣有用
    win.go(-1);
    win.clickHash('#wiki=wiki-24');
    expect(page()).toBe('wiki');
  });

  it('個人頁、玩家雷達：上一頁回到同一位玩家，不是別人或自己', () => {
    const store = useGameStore.getState();
    store.navigateToProfile('player-a');
    store.setGameState('friends');
    store.navigateToProfile('player-b');
    win.go(-2);
    expect([page(), useGameStore.getState().profileUserId]).toEqual(['profile', 'player-a']);
    win.go(2);
    expect(useGameStore.getState().profileUserId).toBe('player-b');
    store.openPlayerStats('測試員A');
    store.openPlayerStats('測試員B');
    goSitePage('wiki');
    expect(useGameStore.getState().statsFocus).toBeNull();
    win.go(-1);
    expect([page(), useGameStore.getState().statsFocus?.name]).toEqual(['analysis', '測試員B']);
  });

  it('重新整理後，這一筆改成現在看到的頁面，不留舊的玩家', () => {
    useGameStore.getState().navigateToProfile('player-a');
    pages.stop();
    useGameStore.setState({ gameState: 'home', profileUserId: null });
    pages = startPageHistory((s) => (s === 'home' ? 'start' : s), hashPage);
    expect(win.history.state).toEqual({ avalonPage: 'start' });
  });

  it('對局中按上一頁不離開對局；打完回到設定頁再換頁照常記', () => {
    goSitePage('practice');
    useGameStore.getState().setGameState('lobby');
    useGameStore.getState().setGameState('voting');
    win.go(-1);
    expect(page()).toBe('voting');
    useGameStore.getState().setGameState('practice');
    goSitePage('analytics');
    win.go(-1);
    expect(page()).toBe('practice');
  });

  it('從連結進站：那一筆記成連結的頁面，清掉網址後照樣退得回來', () => {
    pages.stop();
    start('#stats', 'analytics');
    expect(pageOfHistoryState(win.history.state)).toBe('analytics');
    useGameStore.getState().setGameState('analytics');
    expect(win.entries).toHaveLength(1);
    goSitePage('wiki');
    win.go(-1);
    expect(page()).toBe('analytics');
  });
});

describe('historyMove', () => {
  const move = (from: GameState | null, to: GameState | null, entry: GameState | null, linked: GameState | null = null) =>
    historyMove({ from, to, entry, hashPage: linked });
  it('同一頁不動、對局不記、連結多出來的那一筆只補頁面、其他多記一筆', () => {
    expect(move('wiki', 'wiki', 'wiki')).toBe('none');
    expect(move('practice', null, 'practice')).toBe('none');
    expect(move('analytics', 'wiki', null, 'wiki')).toBe('stamp');
    expect(move('analytics', 'wiki', 'analytics', 'wiki')).toBe('push');
    expect(move('records', 'wiki', null, 'records')).toBe('push');
  });

  it('首頁兩塊算首頁；房間、對局、進站、重設密碼不記', () => {
    expect(historyPageOf('play')).toBe('start');
    expect(historyPageOf('contribute')).toBe('start');
    expect(historyPageOf('help')).toBe('help');
    for (const s of ['home', 'lobby', 'voting', 'playing', 'ended', 'resetPassword'] as const) expect(historyPageOf(s)).toBeNull();
  });

  it('清網址時只留頁面，不留「是自己打開的」記號', () => {
    expect(pageOnlyState({ avalonPage: 'records', avalonRecords: '1' })).toEqual({ avalonPage: 'records' });
    expect(pageOnlyState({ avalonPage: 'profile', avalonArg: 'a', avalonWiki: 'x' })).toEqual({ avalonPage: 'profile', avalonArg: 'a' });
    expect(pageOnlyState({ avalonRecords: '1' })).toBeNull();
    expect(pageOnlyState(null)).toBeNull();
  });
});

describe('看過玩家雷達以後', () => {
  it('按「戰績統計」留在戰績統計（以前會跳回那位玩家）', () => {
    useGameStore.getState().openPlayerStats('測試員A');
    expect(useGameStore.getState().statsFocus?.name).toBe('測試員A');
    useGameStore.getState().setGameState('analytics');
    expect(useGameStore.getState().statsFocus).toBeNull();
  });
});
