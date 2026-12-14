/**
 * 首頁右邊「我的騎士」小卡（站長 2026-12-14：「我的騎士 可以放在首頁右邊 跟一起做AI 那塊放在一起」）。
 * 純函式（packages/server/src/__tests__/WebMyKnightEntry.test.ts 測）：/api/knights/me 與 /me/self-games 的結果 → 小卡要畫什麼。
 *   hidden = 沒登入／訪客／讀不到 → 不畫（一起做AI研究 的加入說明照舊）
 *   claim  = 登入了、還沒有自己的騎士 → 一行「認領你的 ID」
 *   knight = 有騎士 → 名字＋頭貼＋最新一批還有幾局沒按「這局看完了」（還在讀／讀不到 = null，不顯示數字）
 */
export type MyKnightEntryView =
  | { kind: 'hidden' }
  | { kind: 'claim' }
  | { kind: 'knight'; name: string; pending: number | null };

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
