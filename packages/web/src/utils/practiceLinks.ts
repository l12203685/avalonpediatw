/**
 * 「我的練習局」的連結（站長 2026-11-30）：每一局練習打完伺服器都存下來，局後回顧會給這局一個讀取碼。
 * 瀏覽器記得最近 50 局的碼（換了訪客身分、清了登入也找得回來），連結 `#my-practice=<局號>.<讀取碼>` 可以收藏、換裝置打開。
 * 純函式＋localStorage（沒有別的 import：store 和 services 都用這裡）。
 */

export interface PracticeLink {
  gameId: string;
  key: string;
  endedAt: number;
}

const STORAGE_KEY = 'avalon_practice_links';
const MAX_LINKS = 50;
const GAME_ID_RE = /^PRACTICE-[A-Z0-9]{4,32}$/;
const KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;

export function isPracticeLink(v: unknown): v is PracticeLink {
  const l = v as PracticeLink;
  return typeof l === 'object' && l !== null && typeof l.gameId === 'string' && GAME_ID_RE.test(l.gameId)
    && typeof l.key === 'string' && KEY_RE.test(l.key) && typeof l.endedAt === 'number';
}

/** 瀏覽器記得的連結（新的在前）；讀不到 → 空的。 */
export function readPracticeLinks(): PracticeLink[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter(isPracticeLink).slice(0, MAX_LINKS) : [];
  } catch {
    return [];
  }
}

/** 記住一局的讀取碼（同一局只留一筆、最多 50 筆）。存不了就算了。 */
export function rememberPracticeLink(gameId: string, key: string, endedAt: number = Date.now()): void {
  const link = { gameId, key, endedAt };
  if (!isPracticeLink(link)) return;
  try {
    const list = [link, ...readPracticeLinks().filter((l) => l.gameId !== gameId)]
      .sort((a, b) => b.endedAt - a.endedAt)
      .slice(0, MAX_LINKS);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // storage unavailable — the link still works while the page is open
  }
}

/** 這局的讀取碼（瀏覽器記得的話）。 */
export function practiceLinkKey(gameId: string): string | undefined {
  return readPracticeLinks().find((l) => l.gameId === gameId)?.key;
}

/** `#my-practice=PRACTICE-…​.<讀取碼>`（沒有碼：只開列表）。 */
export function practiceHistoryHash(gameId?: string, key?: string): string {
  return gameId && key ? `#my-practice=${gameId}.${key}` : '#my-practice';
}

/** 完整網址（複製連結用）。 */
export function practiceHistoryUrl(gameId: string, key: string): string {
  return `${window.location.origin}/${practiceHistoryHash(gameId, key)}`;
}

/**
 * `my-practice`（`我的練習局`、`practice-log`）→ true（打開列表）；`my-practice=<局號>.<碼>` → 那一局；其他 → null。
 * 參數是去掉 # 的 hash。
 */
export function parsePracticeHistoryHash(raw: string): true | { id: string; key: string } | null {
  let text = raw.trim();
  try { text = decodeURIComponent(text); } catch { /* keep raw */ }
  const m = /^(?:my-?practice|practice-?log|我的練習局)(?:[=/](.+))?$/i.exec(text);
  if (!m) return null;
  if (!m[1]) return true;
  const dot = m[1].indexOf('.');
  const id = dot > 0 ? m[1].slice(0, dot) : m[1];
  const key = dot > 0 ? m[1].slice(dot + 1) : '';
  return GAME_ID_RE.test(id) && KEY_RE.test(key) ? { id, key } : true;
}
