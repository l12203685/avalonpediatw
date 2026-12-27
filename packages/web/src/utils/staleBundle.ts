/**
 * 網站重新部署後，還開著的舊分頁去載入新分頁（觀念卡、統計引擎…）的程式檔會找不到：重試也是同一個舊網址，只能重新整理。
 * Vite 在動態載入失敗時發 vite:preloadError；這裡重新整理一次。同一分鐘內不再重整（真的斷線時不會一直轉），對局中不動。
 * 重整後回到剛剛要打開的那一頁（takeReloadPage），不是回首頁。
 */
const KEY = 'avalon.bundle.reloadedAt';
const PAGE_KEY = 'avalon.bundle.page';
export const RELOAD_GAP_MS = 60_000;

export function shouldReload(last: string | null, now: number): boolean {
  const at = Number(last);
  return !(at > 0 && now - at < RELOAD_GAP_MS);
}

export function watchStaleBundle(inGame: () => boolean, page: () => string): void {
  window.addEventListener('vite:preloadError', () => {
    if (inGame() || !navigator.onLine) return;
    try {
      if (!shouldReload(window.sessionStorage.getItem(KEY), Date.now())) return;
      window.sessionStorage.setItem(KEY, String(Date.now()));
      window.sessionStorage.setItem(PAGE_KEY, page());
    } catch {
      return; // 記不住就不重整，免得一直重來
    }
    window.location.reload();
  });
}

/** 按「重試」重新整理前先記住這一頁，重整後回到同一頁。 */
export function rememberReloadPage(page: string): void {
  try { window.sessionStorage.setItem(PAGE_KEY, page); } catch { /* 記不住就回平常的那一頁 */ }
}

/** 上面那次自動重整前開著的頁面；讀過就清掉，自己按重新整理不受影響。 */
export function takeReloadPage(): string | null {
  try {
    const page = window.sessionStorage.getItem(PAGE_KEY);
    window.sessionStorage.removeItem(PAGE_KEY);
    return page;
  } catch {
    return null;
  }
}
