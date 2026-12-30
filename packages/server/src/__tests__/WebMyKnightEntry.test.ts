/**
 * 首頁「我的騎士」小卡（站長 2026-12-14：「我的騎士 可以放在首頁右邊 跟一起做AI 那塊放在一起」）。
 * 純函式在 packages/web/src/utils/myKnightEntry.ts（web 沒有測試執行器，在這裡測）。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { arrivingLoginToken } from '../../../web/src/services/auth';
import { gitHubTokenLikely, myKnightAccountKey, myKnightEntrySlot, myKnightEntryView, myKnightTokenLikely } from '../../../web/src/utils/myKnightEntry';

const WEB = join(__dirname, '..', '..', '..', 'web', 'src');

describe('myKnightEntryView', () => {
  it('沒登入／訪客／讀不到：不畫', () => {
    expect(myKnightEntryView(null, null)).toEqual({ kind: 'hidden' });
    expect(myKnightEntryView(undefined, undefined)).toEqual({ kind: 'hidden' });
  });

  it('登入但沒有騎士：去認領', () => {
    expect(myKnightEntryView({ knight: null }, null)).toEqual({ kind: 'claim' });
  });

  it('有騎士：名字＋還沒看完幾局；讀不到看完狀態就不給數字', () => {
    const me = { knight: { displayName: 'AI騎士_ED_02' } };
    expect(myKnightEntryView(me, { gate: { games: [{}, {}, {}] } })).toEqual({ kind: 'knight', name: 'AI騎士_ED_02', pending: 3 });
    expect(myKnightEntryView(me, { gate: { games: [] } })).toEqual({ kind: 'knight', name: 'AI騎士_ED_02', pending: 0 });
    expect(myKnightEntryView(me, null)).toEqual({ kind: 'knight', name: 'AI騎士_ED_02', pending: null });
    expect(myKnightEntryView(me, { gate: null })).toEqual({ kind: 'knight', name: 'AI騎士_ED_02', pending: null });
    // 伺服器讀不到練習紀錄（code: unavailable）時 games 也是空的：不能說「都看完了」
    expect(myKnightEntryView(me, { code: 'unavailable', gate: { games: [] } })).toEqual({ kind: 'knight', name: 'AI騎士_ED_02', pending: null });
  });

  it('訪客／沒身分不讀；正式帳號用 provider:id 當讀取鍵（換帳號會重讀）', () => {
    expect(myKnightAccountKey(null)).toBeNull();
    expect(myKnightAccountKey({ id: 'g1', provider: 'guest' })).toBeNull();
    expect(myKnightAccountKey({ id: 'u1', provider: null })).toBeNull();
    expect(myKnightAccountKey({ id: 'u1', provider: 'github' })).toBe('github:u1');
  });

  it('放在「一起做AI研究」最上面（三步驟之前），點了打開我的騎士', () => {
    const c = readFileSync(join(WEB, 'components', 'start', 'ContributeBlock.tsx'), 'utf8');
    expect(c.indexOf('<MyKnightEntry />')).toBeGreaterThan(-1);
    expect(c.indexOf('<MyKnightEntry />')).toBeLessThan(c.indexOf('id="join-prompt"'));
    const e = readFileSync(join(WEB, 'components', 'start', 'MyKnightEntry.tsx'), 'utf8');
    expect(e).toContain("goSitePage('myKnight')");
    const i18n = readFileSync(join(WEB, 'i18n', 'start.ts'), 'utf8');
    expect(i18n).toContain("title: '我的騎士'");
    expect(i18n).toContain("title: 'My knight'");
  });
});

// #568：小卡讀到資料才出現，會把下面的三步驟往下推 → 正式帳號讀取中先留一樣高的位置。
describe('myKnightEntrySlot（讀取中先留位置）', () => {
  const NOW = 1_800_000_000_000;
  const jwt = (payload: Record<string, unknown>): string => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
  const knight = { kind: 'knight' as const, name: 'AI騎士_X', pending: null };

  it('本機存的 token 像不像正式帳號：訪客、過期的、讀不懂的都不算', () => {
    const later = NOW / 1000 + 60;
    // 名字長度不同 → base64 補不補「=」的三種情況都走到；中文名字也讀得出到期時間
    for (const name of ['a', 'ab', 'abc', '騎士']) {
      expect(myKnightTokenLikely(jwt({ sub: 'u1', provider: 'discord', displayName: name, exp: later }), NOW)).toBe(true);
      expect(myKnightTokenLikely(jwt({ sub: 'u1', provider: 'discord', displayName: name, exp: NOW / 1000 - 60 }), NOW)).toBe(false);
    }
    expect(myKnightTokenLikely(jwt({ sub: 'u1', provider: 'line' }), NOW)).toBe(true); // 沒寫到期時間：當還有效
    expect(myKnightTokenLikely(jwt({ sub: 'g1', provider: 'guest', exp: later }), NOW)).toBe(false);
    // Google 登入（Firebase）的 token 一小時就過期，Firebase 自己會換新：不看到期
    expect(myKnightTokenLikely(jwt({ iss: 'https://securetoken.google.com/x', sub: 'f1', exp: NOW / 1000 - 3600 }), NOW)).toBe(true);
    expect(myKnightTokenLikely(null, NOW)).toBe(false);
    expect(myKnightTokenLikely('not-a-token', NOW)).toBe(false);
  });

  // #663：剛從 Discord／LINE／GitHub 登入回來，本機存的還是登入前那一顆（訪客），要看網址帶回來的
  it('剛登入回來的 token：網址的、綁定後重新載入前暫存的；只看，不拿走', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null });
    const at = (search: string): string | null => { vi.stubGlobal('window', { location: { search } }); return arrivingLoginToken(); };
    const token = jwt({ sub: 'u1', provider: 'github', exp: NOW / 1000 + 60 });
    expect(at('')).toBeNull();
    expect(at('?link_ok=1&provider=line')).toBeNull();
    const back = `?oauth_token=${encodeURIComponent(token)}&provider=github`;
    expect(myKnightTokenLikely(at(back), NOW)).toBe(true);
    expect(at(back)).toBe(token);
    store.set('avalon_bind_refresh_token', token);
    expect(at('')).toBe(token);
    expect(store.size).toBe(1);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); } });
    expect(at('')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('gitHubTokenLikely: 只有未過期的 GitHub 正式帳號 token 回 true（#696）', () => {
    const later = NOW / 1000 + 60;
    const past = NOW / 1000 - 60;
    expect(gitHubTokenLikely(jwt({ sub: 'u1', provider: 'github', exp: later }), NOW)).toBe(true);
    expect(gitHubTokenLikely(jwt({ sub: 'u1', provider: 'github', exp: past }), NOW)).toBe(false);
    expect(gitHubTokenLikely(jwt({ sub: 'u1', provider: 'discord', exp: later }), NOW)).toBe(false);
    expect(gitHubTokenLikely(jwt({ sub: 'u1', provider: 'line', exp: later }), NOW)).toBe(false);
    expect(gitHubTokenLikely(jwt({ sub: 'g1', provider: 'guest', exp: later }), NOW)).toBe(false);
    expect(gitHubTokenLikely(jwt({ iss: 'https://securetoken.google.com/x', sub: 'f1', exp: later }), NOW)).toBe(false);
    expect(gitHubTokenLikely(null, NOW)).toBe(false);
    expect(gitHubTokenLikely('not-a-token', NOW)).toBe(false);
  });

  it('首頁三步驟不被推動：小卡、「用 GitHub 登入」按鈕都先看剛登入回來的 token；訪客按鈕載入中先留位；GitHub 帳號手機整行不截字、載入中留一行（#663、#696）', () => {
    const src = (...p: string[]): string => readFileSync(join(WEB, ...p), 'utf8');
    expect(src('hooks', 'useMemberTokenLikely.ts')).toContain('myKnightTokenLikely(arrivingLoginToken() ?? getStoredToken(), Date.now())');
    expect(src('components', 'start', 'MyKnightEntry.tsx')).toContain('const tokenLikely = useMemberTokenLikely();');
    const g = src('components', 'GitHubLogin.tsx');
    expect(g).toContain('const slot = guestGitHubLoginSlot(provider, providers, memberLikely);');
    expect(g).toMatch(/if \(slot === 'loading'\) \{[\s\S]*?aria-busy="true"/);
    expect(g).not.toContain('line-clamp-2');
    expect(g).toContain('<span className="min-w-0 [overflow-wrap:anywhere]">');
    expect(g).toMatch(/if \(!className && pending\) \{[\s\S]*?sm:hidden/);
    expect(src('components', 'start', 'ContributeBlock.tsx')).toMatch(/<div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">\s*<h2 id="contribute-block-title"[\s\S]*?<\/h2>\s*<GitHubSignedInNote testId="start-github-signed-in" \/>\s*<\/div>/);
  });

  it('正式帳號：還沒讀到先留位置，讀到了畫讀到的，讀不到收起來；換帳號不畫上一個的', () => {
    const who = { account: 'github:u1', known: true, tokenLikely: true };
    expect(myKnightEntrySlot(who, null)).toEqual({ kind: 'loading' });
    expect(myKnightEntrySlot(who, { account: 'github:u1', view: knight })).toEqual(knight);
    expect(myKnightEntrySlot(who, { account: 'github:u1', view: { kind: 'claim' } })).toEqual({ kind: 'claim' });
    expect(myKnightEntrySlot(who, { account: 'github:u1', view: { kind: 'hidden' } })).toEqual({ kind: 'hidden' });
    expect(myKnightEntrySlot(who, { account: 'line:u2', view: knight })).toEqual({ kind: 'loading' });
  });

  it('還不知道是誰：存的是正式帳號的 token 才先留位置；訪客、沒登入、等太久都不留', () => {
    expect(myKnightEntrySlot({ account: null, known: false, tokenLikely: true }, null)).toEqual({ kind: 'loading' });
    expect(myKnightEntrySlot({ account: null, known: false, tokenLikely: false }, null)).toEqual({ kind: 'hidden' });
    // known = 認證完是訪客，或等太久不等了
    expect(myKnightEntrySlot({ account: null, known: true, tokenLikely: true }, null)).toEqual({ kind: 'hidden' });
    expect(myKnightEntrySlot({ account: null, known: true, tokenLikely: true }, { account: 'github:u1', view: knight })).toEqual({ kind: 'hidden' });
  });

  it('小卡：留位置、認領、有騎士疊在同一格（一樣高）；看完狀態還沒讀到那一行先留著', () => {
    const e = readFileSync(join(WEB, 'components', 'start', 'MyKnightEntry.tsx'), 'utf8');
    // 撐高條＋認領＋有騎士，三個都放進同一格
    expect(e.split('${CELL}').length - 1).toBe(3);
    expect(e).toContain("const CELL = 'col-start-1 row-start-1'");
    expect(e).toMatch(/view\.pending === null \? \(\s*<p className="text-xs" aria-hidden="true">&nbsp;<\/p>/);
    // 讀不到要收起來，不能一直留著位置
    expect(e).toContain("setLoaded({ account, view: { kind: 'hidden' } })");
  });
});
