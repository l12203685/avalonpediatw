/**
 * 首頁的小資料（純函式；packages/server/src/__tests__/WebSiteNav.test.ts 測）。
 *
 * 首頁不讀 GitHub 的 PR 和 Issue，也不列合併的修改和等人領的任務（站長 2026-12-22：「百科那邊不要把合併內容呈現好了
 * 可能會有我們隱私的東西」、「我看到現在也沒人認領」）。任務照舊在 GitHub 的 `[外部AI]` Issue 上領。
 */

/**
 * 新手先讀：規則、角色、第一次玩、常見錯誤、入門（百科裡現有的文章，不寫新的攻略；
 * packages/server/src/__tests__/WebSiteNav.test.ts 檢查這些 id 都還在、沒有被併到別篇）。
 */
export const BEGINNER_READS = ['wiki-203', 'wiki-165', 'wiki-217', 'wiki-90', 'wiki-71'] as const;

/** 以前首頁存在瀏覽器裡的合併清單與任務（2026-12-22 拿掉）；打開首頁時清掉。 */
export const OLD_START_CACHE_KEYS = ['avalon.start.activity.v1', 'avalon.start.tasks.v1'] as const;

export function dropOldStartCache(store: Pick<Storage, 'removeItem'>): void {
  for (const key of OLD_START_CACHE_KEYS) store.removeItem(key);
}
