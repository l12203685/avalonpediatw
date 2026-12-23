import { classifyToken } from '@avalon/shared';

/**
 * 首頁右邊「我的騎士」小卡（站長 2026-12-14：「我的騎士 可以放在首頁右邊 跟一起做AI 那塊放在一起」）。
 * 純函式（packages/server/src/__tests__/WebMyKnightEntry.test.ts 測）：/api/knights/me 與 /me/self-games 的結果 → 小卡要畫什麼。
 *   hidden  = 沒登入／訪客／讀不到 → 不畫（一起做AI研究 的加入說明照舊）
 *   loading = 正式帳號、還在讀 → 先留一樣高的位置（#568：資料回來才出現會把下面的三步驟往下推）
 *   claim   = 登入了、還沒有自己的騎士 → 一行「認領你的 ID」
 *   knight  = 有騎士 → 名字＋頭貼＋最新一批還有幾局沒按「這局看完了」（還在讀／讀不到 = null，不顯示數字，那一行留著）
 */
export type MyKnightEntryView =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  | { kind: 'claim' }
  | { kind: 'knight'; name: string; pending: number | null };

/** 讀到的結果連同是哪個帳號讀的（帳號換了，舊的就不畫）。 */
export interface MyKnightEntryLoaded {
  account: string;
  view: MyKnightEntryView;
}

/** 正式帳號才去讀（訪客讀 /api/knights/me 一定 401）：回傳用來當讀取鍵的 id；訪客／沒身分是 null。 */
export function myKnightAccountKey(player: { id?: string | null; provider?: string | null } | null | undefined): string | null {
  if (!player || !player.provider || player.provider === 'guest' || !player.id) return null;
  return `${player.provider}:${player.id}`;
}

export function myKnightEntryView(
  me: { knight: { displayName: string } | null } | null | undefined,
  self: { code?: string; gate?: { games?: readonly unknown[] } | null } | null | undefined,
): MyKnightEntryView {
  if (!me) return { kind: 'hidden' };
  if (!me.knight) return { kind: 'claim' };
  const games = self && !self.code ? self.gate?.games : undefined;
  return { kind: 'knight', name: me.knight.displayName, pending: Array.isArray(games) ? games.length : null };
}

/** JWT 的到期時間（毫秒）；讀不出來 = null。不驗簽，只拿來猜要不要先留位置。 */
function tokenExpiresAt(token: string): number | null {
  try {
    const body = (token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
    const exp = (JSON.parse(atob(body)) as { exp?: unknown }).exp;
    return typeof exp === 'number' ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * 本機存的 token 看起來是不是正式帳號（剛進站、還不知道是誰時用它猜）。
 * 訪客的不算；站內發的過期了也不算（等一下會退回訪客）；Google 登入的由 Firebase 自己換新，不看到期。
 */
export function myKnightTokenLikely(token: string | null | undefined, now: number): boolean {
  const kind = classifyToken(token);
  if (kind === 'firebase-id') return true;
  if (kind !== 'custom-jwt' || !token) return false;
  const exp = tokenExpiresAt(token);
  return exp === null || exp > now;
}

/**
 * 小卡現在畫哪一種（#568）。
 *   account：正式帳號的讀取鍵（myKnightAccountKey）；known：已經知道目前是誰（訪客也算），或等太久不等了；
 *   tokenLikely：進站時本機存的 token 像正式帳號（myKnightTokenLikely）。
 * 正式帳號還沒讀到 → loading；還不知道是誰、但存的是正式帳號的 token → 也先 loading（首頁不等登入就顯示，
 * 等認證完才留位置一樣會推動下面）；訪客／讀不到（loaded 的 view 是 hidden）→ hidden。
 */
export function myKnightEntrySlot(
  who: { account: string | null; known: boolean; tokenLikely: boolean },
  loaded: MyKnightEntryLoaded | null,
): MyKnightEntryView {
  if (who.account) return loaded && loaded.account === who.account ? loaded.view : { kind: 'loading' };
  return !who.known && who.tokenLikely ? { kind: 'loading' } : { kind: 'hidden' };
}
