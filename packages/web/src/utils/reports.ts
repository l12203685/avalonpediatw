/**
 * 網站「回報與修正」頁的型別與純函式（站長 2026-11-19：「bug 修正可以直接呈現在百科網站上嗎? (留言功能)」）。
 *
 * 資料：伺服器 GET /api/reports（packages/server/src/services/reportBoard.ts 的 PublicReport；沒有暱稱）。
 * 純函式放這裡，packages/server/src/__tests__/WebReports.test.ts 測（web 沒有測試執行器）。
 */
import { tx, txLocale } from '../i18n/tx';

export type ReportStatus = '收到' | '處理中' | '已修正' | '已處理' | '不處理';
export type ReportKind = 'bug' | 'suggestion' | 'content' | 'correction' | 'question';
export type ReportSource = 'web' | 'line' | 'discord';

export interface PublicReport {
  id: string;
  createdAt: string;
  kind: ReportKind | null;
  kindLabel: string;
  source: ReportSource | null;
  page: string | null;
  text: string;
  status: ReportStatus;
  note: string | null;
  link: string | null;
  updatedAt: string | null;
  /** 留言板開著（伺服器 MESSAGE_BOARD=on）才有：這一串的回覆，舊的在前。 */
  replies?: PublicReply[];
  /** 留言板的提問才有：提問者的名字（其他類型不顯示名字）。 */
  name?: string | null;
}

/** 留言板的一則回覆（具名；只有名字，沒有帳號）。 */
export interface PublicReply {
  createdAt: string;
  source: ReportSource | null;
  text: string;
  name: string | null;
}

/**
 * 登入的人（Email／Google／Discord／LINE／GitHub；自動訪客不算）。留言板開著時網站要登入才能留言
 * （站長 2026-12-08：「不接受匿名回覆或回饋，要求登入」），伺服器也會擋（401）。
 */
export function isLoggedInPlayer(player: { provider?: string } | null | undefined): boolean {
  return Boolean(player?.provider) && player?.provider !== 'guest';
}

/** 留言板的表單要不要先請人登入：留言板開著而且還沒登入。關著 → 照舊不用登入。 */
export function boardNeedsLogin(board: boolean, player: { provider?: string } | null | undefined): boolean {
  return board && !isLoggedInPlayer(player);
}

// ── 留言板：去登入前記住草稿與要回來的地方（只存在這個瀏覽器） ─────────────────────────

export const BOARD_DRAFT_KEY = 'avalon.board.draft';
export const BOARD_RETURN_KEY = 'avalon.board.return';
/** 去登入之後多久內回來還算（超過就照平常回首頁）。 */
export const BOARD_RETURN_TTL_MS = 30 * 60_000;

/** 草稿：thread＝'' 是上面的留言表單，R… 是那一串的回覆。 */
export interface BoardDraft {
  thread: string;
  type?: string;
  message: string;
}

/** localStorage 的字串 → 草稿（壞的、空的 → null）。 */
export function parseBoardDraft(raw: string | null | undefined): BoardDraft | null {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<BoardDraft> | null;
    if (!v || typeof v.message !== 'string' || !v.message.trim() || typeof v.thread !== 'string') return null;
    if (v.thread !== '' && !isThreadCode(v.thread)) return null;
    return { thread: v.thread, type: typeof v.type === 'string' ? v.type : undefined, message: v.message.slice(0, 1000) };
  } catch {
    return null;
  }
}

/** 記下的「去登入」時間 → 現在還要不要回留言板。 */
export function shouldReturnToBoard(raw: string | null | undefined, now: number = Date.now()): boolean {
  const at = Number(raw);
  return Number.isFinite(at) && at > 0 && now - at >= 0 && now - at < BOARD_RETURN_TTL_MS;
}

export function loadBoardDraft(): BoardDraft | null {
  try {
    return parseBoardDraft(localStorage.getItem(BOARD_DRAFT_KEY));
  } catch {
    return null;
  }
}

/** 存草稿（內容空的＝清掉）。 */
export function saveBoardDraft(draft: BoardDraft | null): void {
  try {
    if (draft && draft.message.trim()) localStorage.setItem(BOARD_DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(BOARD_DRAFT_KEY);
  } catch {
    // 私密視窗等：不記也沒關係
  }
}

/** 按了登入：記下登入完要回留言板。 */
export function markBoardReturn(now: number = Date.now()): void {
  try {
    localStorage.setItem(BOARD_RETURN_KEY, String(now));
  } catch {
    // 不記也沒關係（登入完回首頁）
  }
}

/** 登入完：要不要回留言板（問一次就清掉）。 */
export function takeBoardReturn(now: number = Date.now()): boolean {
  try {
    const raw = localStorage.getItem(BOARD_RETURN_KEY);
    localStorage.removeItem(BOARD_RETURN_KEY);
    return shouldReturnToBoard(raw, now);
  } catch {
    return false;
  }
}

// ── 留言板的分類（站長 2026-12-08：Q&A 和問題回饋做成同一個留言板） ─────────────────────

export type BoardCategory = 'all' | 'question' | 'problem' | 'suggestion';
export const BOARD_CATEGORIES: readonly BoardCategory[] = ['all', 'question', 'problem', 'suggestion'];

/** 類型 → 分類：提問／回報問題（錯誤、文章內容、牌譜更正、認不得的）／功能建議。 */
export function categoryOf(kind: ReportKind | null): Exclude<BoardCategory, 'all'> {
  if (kind === 'question') return 'question';
  return kind === 'suggestion' ? 'suggestion' : 'problem';
}

export function filterByCategory(reports: readonly PublicReport[], category: BoardCategory): PublicReport[] {
  return category === 'all' ? [...reports] : reports.filter((r) => categoryOf(r.kind) === category);
}

export function countByCategory(reports: readonly PublicReport[]): Record<BoardCategory, number> {
  const out: Record<BoardCategory, number> = { all: reports.length, question: 0, problem: 0, suggestion: 0 };
  for (const r of reports) out[categoryOf(r.kind)] += 1;
  return out;
}

/** 一串的代號格式（R＋8 碼）。 */
export function isThreadCode(code: string): boolean {
  return /^R[0-9A-HJKMNP-TV-Z]{8}$/.test(code);
}

/** 篩選的順序與顏色（Tailwind class）。 */
// 不翻：伺服器給的狀態值；畫面上用 REPORT_STATUS_LABEL
export const REPORT_STATUS_ORDER: readonly ReportStatus[] = ['收到', '處理中', '已修正', '已處理', '不處理'];
export const REPORT_STATUS_STYLE: Readonly<Record<ReportStatus, string>> = {
  收到: 'border-sky-700 bg-sky-950/60 text-sky-200',
  處理中: 'border-amber-600 bg-amber-950/60 text-amber-200',
  已修正: 'border-emerald-600 bg-emerald-950/60 text-emerald-200',
  已處理: 'border-teal-700 bg-teal-950/50 text-teal-200',
  不處理: 'border-zinc-600 bg-zinc-800/80 text-zinc-300',
};
/** 狀態值（中文）→ 畫面上的字。 */
export const REPORT_STATUS_LABEL: Readonly<Record<ReportStatus, string>> = {
  get 收到() { return tx('收到'); },
  get 處理中() { return tx('處理中'); },
  get 已修正() { return tx('已修正'); },
  get 已處理() { return tx('已處理'); },
  get 不處理() { return tx('不處理'); },
};
/** 狀態的一句話說明（chip 的 title）。 */
export const REPORT_STATUS_HINT: Readonly<Record<ReportStatus, string>> = {
  get 收到() { return tx('管理者已經收到，還沒處理'); },
  get 處理中() { return tx('正在處理'); },
  get 已修正() { return tx('已經修好或改好'); },
  get 已處理() { return tx('已處理（舊的回報，沒有附說明）'); },
  get 不處理() { return tx('看過了，這次不改（下面有原因）'); },
};

const KIND_TEXT: Readonly<Record<string, string>> = {
  get 錯誤() { return tx('錯誤'); },
  get 建議() { return tx('建議'); },
  get 文章內容() { return tx('文章內容'); },
  get 牌譜更正() { return tx('牌譜更正'); },
  get 提問() { return tx('提問'); },
  get 回報() { return tx('回報'); },
};
/** 伺服器給的類型名稱（中文）→ 畫面上的字；認不得 → 原樣。 */
export function kindText(kindLabel: string): string {
  return KIND_TEXT[kindLabel] ?? kindLabel;
}

export const SOURCE_LABEL: Readonly<Record<ReportSource, string>> = { get web() { return tx('網站'); }, line: 'LINE', get discord() { return txLocale() === 'en' ? 'Discord' : 'DC'; } };

export type StatusFilter = ReportStatus | 'all' | 'open';

/** 篩選：all＝全部、open＝還沒處理完（收到＋處理中）、其他＝那個狀態。 */
export function filterReports(reports: readonly PublicReport[], filter: StatusFilter): PublicReport[] {
  if (filter === 'all') return [...reports];
  if (filter === 'open') return reports.filter((r) => r.status === '收到' || r.status === '處理中');
  return reports.filter((r) => r.status === filter);
}

/** 每個狀態幾筆（篩選按鈕上的數字）。 */
export function countByStatus(reports: readonly PublicReport[]): Record<ReportStatus, number> {
  const out = { 收到: 0, 處理中: 0, 已修正: 0, 已處理: 0, 不處理: 0 } as Record<ReportStatus, number>;
  for (const r of reports) if (r.status in out) out[r.status] += 1;
  return out;
}

/** 篩選按鈕上的數字。 */
export function filterCount(counts: Readonly<Record<ReportStatus, number>>, filter: StatusFilter): number {
  if (filter === 'all') return REPORT_STATUS_ORDER.reduce((n, s) => n + counts[s], 0);
  if (filter === 'open') return counts['收到'] + counts['處理中'];
  return counts[filter];
}

/** 處理說明的連結字：GitHub PR →「PR #123」，其他 → 網域。 */
export function reportLinkText(url: string): string {
  const pr = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)/.exec(url);
  if (pr) return `PR #${pr[1]}`;
  try {
    return new URL(url).hostname;
  } catch {
    return tx('連結');
  }
}

/** 新的在前（同一秒的照編號）。 */
export function sortNewest(reports: readonly PublicReport[]): PublicReport[] {
  return [...reports].sort((a, b) => (b.createdAt === a.createdAt ? b.id.localeCompare(a.id) : b.createdAt.localeCompare(a.createdAt)));
}

/** ISO → 台北時間「11/19」（今年）或「2025/11/19」；壞的 → ''。 */
export function reportDateText(iso: string | null | undefined, now: number = Date.now()): string {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  const d = new Date(t + 8 * 3600_000);
  const thisYear = new Date(now + 8 * 3600_000).getUTCFullYear();
  const md = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  return d.getUTCFullYear() === thisYear ? md : `${d.getUTCFullYear()}/${md}`;
}

const PAGE_LABELS: readonly [RegExp, () => string][] = [
  [/^(stats|analytics|leaderboard|rank)\b/i, () => tx('戰績統計')],
  [/^(analysis|player|study)\b/i, () => tx('數據分析')],
  [/^(wiki|concepts)\b/i, () => tx('百科攻略')],
  [/^(streams)\b/i, () => tx('直播回放')],
  [/^(records|paipu)\b/i, () => tx('牌譜紀錄')],
  [/^(ai-?games?|seat-?filler|fill)\b/i, () => tx('AI騎士 對局')],
  [/^practice\b/i, () => tx('與機器人練習')],
  [/^(id-?)?claim\b|^idClaim\b/i, () => tx('ID 認領')],
  [/^(draw|recordDraw)\b/i, () => tx('牌譜轉圖')],
  [/^(reports?|feedback)\b/i, () => tx('問題回報')],
];

/** 回報時的頁面（'/#records=123'）→「牌譜紀錄」；認不得 → 原樣；沒有或只有 '/' → ''。 */
export function pageLabel(page: string | null | undefined): string {
  const p = (page ?? '').trim();
  const hash = p.includes('#') ? p.slice(p.indexOf('#') + 1) : '';
  if (!hash) return p && p !== '/' ? p : '';
  for (const [re, label] of PAGE_LABELS) if (re.test(hash)) return label();
  return `#${hash}`.slice(0, 40);
}

/** 網站回報時要帶的頁面：網址有 # 就用它，沒有就用現在的頁面（App 切頁籤時會清掉 #）。 */
export function feedbackPage(pathname: string, hash: string, gameState: string | null | undefined): string {
  if (hash && hash !== '#') return `${pathname}${hash}`;
  return gameState && gameState !== 'home' ? `${pathname}#${gameState}` : pathname;
}

// ── 網址 ──────────────────────────────────────────────────────────────────────────────

/** #reports（#report、#feedback、#fixes、#回報）→ true。 */
export function isReportsHash(hash: string | null | undefined): boolean {
  let raw = (hash ?? '').replace(/^#/, '').trim();
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // 留原樣
  }
  return /^(reports?|feedback|fixes|回報|問題回報|回報與修正)$/i.test(raw);
}

export const REPORTS_HASH = '#reports';

// ── 自己送過的編號（只存在這個瀏覽器，用來標「你送的」） ─────────────────────────────

export const MY_REPORTS_KEY = 'avalon.reports.mine';
const MY_REPORTS_MAX = 50;

/** localStorage 的字串 → 編號清單（壞的 → []）。 */
export function parseMyReports(raw: string | null | undefined): string[] {
  try {
    const v = JSON.parse(raw ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^R[0-9A-Z]{4,12}$/.test(x)).slice(0, MY_REPORTS_MAX) : [];
  } catch {
    return [];
  }
}

/** 加一個編號（新的在前、不重複、最多 50 個）。 */
export function addMyReport(list: readonly string[], id: string): string[] {
  if (!/^R[0-9A-Z]{4,12}$/.test(id)) return [...list];
  return [id, ...list.filter((x) => x !== id)].slice(0, MY_REPORTS_MAX);
}

export function loadMyReports(): string[] {
  try {
    return parseMyReports(localStorage.getItem(MY_REPORTS_KEY));
  } catch {
    return [];
  }
}

export function rememberMyReport(id: string): string[] {
  const next = addMyReport(loadMyReports(), id);
  try {
    localStorage.setItem(MY_REPORTS_KEY, JSON.stringify(next));
  } catch {
    // 私密視窗等：不記也沒關係
  }
  return next;
}
