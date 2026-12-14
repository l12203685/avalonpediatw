/**
 * 首頁右邊「我的騎士」小卡（站長 2026-12-14：「我的騎士 可以放在首頁右邊 跟一起做AI 那塊放在一起」）。
 * 純函式（packages/server/src/__tests__/WebMyKnightEntry.test.ts 測）：/api/knights/me 與 /me/self-games 的結果 → 小卡要畫什麼。
 *   hidden = 沒登入／訪客／讀不到 → 不畫（一起做AI研究 的加入說明照舊）
 *   claim  = 登入了、還沒有自己的騎士 → 一行「認領你的 ID」
 *   knight = 有騎士 → 名字＋頭貼＋最新一批還有幾局沒按「這局看完了」（讀不到 = null，不顯示數字）
 */
export type MyKnightEntryView =
  | { kind: 'hidden' }
  | { kind: 'claim' }
  | { kind: 'knight'; name: string; pending: number | null };

export function myKnightEntryView(
  me: { knight: { displayName: string } | null } | null | undefined,
  self: { gate?: { games?: readonly unknown[] } | null } | null | undefined,
): MyKnightEntryView {
  if (!me) return { kind: 'hidden' };
  if (!me.knight) return { kind: 'claim' };
  const games = self?.gate?.games;
  return { kind: 'knight', name: me.knight.displayName, pending: Array.isArray(games) ? games.length : null };
}
