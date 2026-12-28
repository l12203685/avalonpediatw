import { tx } from '../i18n/tx';
import { displaySeatNumber, seatText } from './seatDisplay';
/**
 * 百科主控台（網站版，#console，公開、不用登入）的純函式：GitHub「站長決定」Issue 的整理、開到 GitHub 的意見（網址與預先寫好的留言）、草稿與「別處改過就不寫」。
 *
 * 站長 2026-12-02：「百科網站能不能做成即看即改 就是把現行的artifact 放到網站上面」、
 * 「其實不用讓我登入啊 你就列在那邊 反正github 也大家都可以看到也可以送出修改或調整意見」。
 * 站長 2026-12-02（改用 GitHub）：「我覺得這樣好了 要回覆意見的可以登入 github 這樣就可以跟AI協作/AI騎士 全部綁定在一起 對方也可以fork 這個專案?」
 * 網站自己不收意見：按鈕打開 GitHub（既有 Issue → 那張的頁面＋給人複製的留言；還沒有 Issue → 帶入好的新 Issue 表單），用對方自己的帳號送。
 * 觀念卡：開始改之後卡庫被別處改過就不開（請重新整理）；還沒送出的字存在這台裝置。
 */

export const REPO = 'l12203685/avalonpediatw';
// 不翻：GitHub 上的標籤名
export const DECISION_LABEL = '站長決定';

/** GitHub REST 回來的 Issue（只留用得到的欄位）。 */
export interface GhIssue {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  comments: number;
  updated_at: string;
  created_at: string;
  pull_request?: unknown;
}

export interface GhComment {
  id: number;
  body: string | null;
  html_url: string;
  created_at: string;
  user?: { login?: string } | null;
}

export type DecisionKind = 'index' | 'decision' | 'instruction' | 'other';

export interface DecisionCard {
  number: number;
  title: string;
  /** 標題去掉 `[站長決定]`／`[站長指示]`／`[索引]` 前綴。 */
  shortTitle: string;
  kind: DecisionKind;
  body: string;
  url: string;
  comments: number;
  updatedAt: string;
  /** Issue 內文最後那段 yaml 的 `decision_id`（主控台 db 的集合／文件 id）。 */
  decisionId: string | null;
  recommended: string | null;
  /** 內文的勾選清單：勾了幾個／共幾個（沒有清單 = 0/0）。 */
  checked: number;
  total: number;
}

/** `[站長決定][索引] …` → index；`[站長決定] …` → decision；`[站長指示] …` → instruction。 */
export function decisionKind(title: string): DecisionKind {
  const t = title.trim();
  if (/^\[站長決定\]\s*\[索引\]/.test(t)) return 'index';
  if (/^\[站長指示\]/.test(t)) return 'instruction';
  if (/^\[站長決定\]/.test(t)) return 'decision';
  return 'other';
}

export function shortTitle(title: string): string {
  return title.replace(/^(\s*\[[^\]]{1,8}\])+\s*/, '').trim() || title.trim();
}

/** 內文裡最後一段 yaml 的單行欄位（`key: value`）。 */
export function yamlField(body: string, key: string): string | null {
  const blocks = [...body.matchAll(/```ya?ml\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  const src = blocks.length ? blocks[blocks.length - 1] : '';
  const re = new RegExp(`^\\s*${key}\\s*:\\s*(.+?)\\s*$`, 'm');
  const m = re.exec(src);
  if (!m) return null;
  return m[1].replace(/^['"]|['"]$/g, '').trim() || null;
}

export function checklistProgress(body: string): { checked: number; total: number } {
  const items = [...body.matchAll(/^\s*[-*]\s+\[( |x|X)\]\s+/gm)];
  return { checked: items.filter((m) => m[1] !== ' ').length, total: items.length };
}

export function toDecisionCard(issue: GhIssue): DecisionCard {
  const body = issue.body ?? '';
  const { checked, total } = checklistProgress(body);
  return {
    number: issue.number,
    title: issue.title,
    shortTitle: shortTitle(issue.title),
    kind: decisionKind(issue.title),
    body,
    url: issue.html_url,
    comments: issue.comments,
    updatedAt: issue.updated_at,
    decisionId: yamlField(body, 'decision_id'),
    recommended: yamlField(body, 'recommended'),
    checked,
    total,
  };
}

/** 索引放最後；其餘新的（更新時間）在前。PR 不算。 */
export function sortDecisionCards(issues: GhIssue[]): DecisionCard[] {
  return issues
    .filter((i) => !i.pull_request)
    .map(toDecisionCard)
    .sort((a, b) => {
      if ((a.kind === 'index') !== (b.kind === 'index')) return a.kind === 'index' ? 1 : -1;
      return b.updatedAt.localeCompare(a.updatedAt) || b.number - a.number;
    });
}

/** 第一行是 `站長裁定：` 的留言才是裁定（docs/CONSOLE.md〈0.〉）；其他是討論。 */
export function isRuling(body: string | null | undefined): boolean {
  return /^\s*站長裁定[:：]/.test(body ?? '');
}

/** 台北時間 `M/D HH:mm`。 */
export function taipeiStamp(iso: string | number | Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (t: string): string => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
}

/**
 * 網站不收意見，意見一律用自己的 GitHub 帳號留在 GitHub（站長 2026-12-02：「我覺得這樣好了 要回覆意見的可以登入 github
 * 這樣就可以跟AI協作/AI騎士 全部綁定在一起 對方也可以fork 這個專案?」）。
 * 預先寫好的留言開頭打了 `站長裁定：` 也拿掉；站長裁定只認站長本人帳號（OWNER_LOGIN）的留言。
 */
export function cleanSuggestion(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/^\s*站長裁定[:：]\s*/, '').trim();
}

// ── 用 GitHub 送意見（網站不經手；不用伺服器金鑰、不用 OAuth） ─────────────────────

/** 站長本人的 GitHub 帳號：只有這個帳號第一行是 `站長裁定：` 的留言才算裁定（決策秘書轉錄也用這個帳號貼）。 */
export const OWNER_LOGIN = 'l12203685';
export const REPO_URL = `https://github.com/${REPO}`;

/** 只有站長本人帳號、第一行是 `站長裁定：` 的留言才是裁定；別人打同樣的字只是意見。 */
export function isOwnerRuling(c: Pick<GhComment, 'body' | 'user'>): boolean {
  return isRuling(c.body) && (c.user?.login ?? '').toLowerCase() === OWNER_LOGIN;
}

export const issueUrl = (n: number): string => `${REPO_URL}/issues/${n}`;

/** 網站上的三張 Issue 表單（.github/ISSUE_TEMPLATE/）。 */
export type IssueTemplate = 'feedback.yml' | 'game-fix.yml' | 'concept-card.yml';
// 不翻：GitHub Issue 標題的開頭
export const TEMPLATE_TITLE: Record<IssueTemplate, string> = {
  'feedback.yml': '[意見] ', 'game-fix.yml': '[牌譜修正] ', 'concept-card.yml': '[觀念卡] ',
};

/** 帶入網址太長時 GitHub 會拒絕（414）；超過就不帶長的欄位，改成畫面上複製。 */
export const NEW_ISSUE_URL_MAX = 7000;

/**
 * 開新 Issue 的網址（自動帶入標題與表單欄位）。Issue 表單用欄位 id 當網址參數帶值（markdown 範本才用 body）。
 * 太長時從最後一個欄位開始拿掉，回傳拿掉了哪些（畫面上請對方自己貼）。
 */
export function newIssueUrl(template: IssueTemplate, title: string, fields: Record<string, string> = {}): { url: string; dropped: string[] } {
  const entries = Object.entries(fields).filter(([, v]) => v.trim());
  const dropped: string[] = [];
  const build = (): string => {
    const q = new URLSearchParams({ template, title: `${TEMPLATE_TITLE[template]}${title}`.trim() });
    for (const [k, v] of entries) q.set(k, v);
    return `${REPO_URL}/issues/new?${q.toString()}`;
  };
  let url = build();
  while (url.length > NEW_ISSUE_URL_MAX && entries.length) {
    dropped.unshift(entries.pop()![0]);
    url = build();
  }
  return { url, dropped };
}

/** 牌譜的修正動作（同私人主控台與「牌譜除錯」頁的選項）。 */
export type GameFixAction = 'retype' | 'exclude' | 'same' | 'sheet' | 'seat' | 'other';

/** game-fix.yml「要怎麼修正」下拉選單的選項（字要和表單一模一樣）。 */
// 不翻：送進 GitHub 表單的值；畫面上用 GAME_FIX_LABEL
export const GAME_FIX_OPTION: Record<GameFixAction, string> = {
  retype: '重打紀錄',
  exclude: '這局不要記',
  same: '是同一局',
  sheet: '以試算表為準',
  seat: '座位寫錯',
  other: '其他',
};

/** 修正動作在畫面上的名稱。 */
export const GAME_FIX_LABEL: Readonly<Record<GameFixAction, string>> = {
  get retype() { return tx('重打紀錄'); },
  get exclude() { return tx('這局不要記'); },
  get same() { return tx('是同一局'); },
  get sheet() { return tx('以試算表為準'); },
  get seat() { return tx('座位寫錯'); },
  get other() { return tx('其他'); },
};

// 不翻：寫進 GitHub Issue 的座位（seatText 會跟著介面語言變）
const issueSeat = (seat: number): string => `${displaySeatNumber(seat)}家`;

/** 座位寫法：10 號位寫「0家」。 */
export interface GameFix {
  gameId: string;
  action: GameFixAction;
  /** 是同一局：另一個局號；座位寫錯：其實是另一局（選填）。 */
  otherId?: string;
  /** 座位寫錯：這一局的哪一家（1–10）。 */
  seat?: number;
  /** 座位寫錯：其實是另一局的哪一家。 */
  otherSeat?: number;
}

/** 一句話的修正建議，例如「建議：S515 以試算表為準」。只有局號與座位，沒有名字。 */
// 不翻：寫進 GitHub 的留言與標題
export function gameFixSummary(f: GameFix): string {
  const other = f.otherId?.trim();
  switch (f.action) {
    case 'same': return `建議：${f.gameId} 和 ${other || '（另一局）'} 是同一局`;
    case 'seat': {
      const who = f.seat ? `${f.gameId} 的 ${issueSeat(f.seat)}` : `${f.gameId} 有一家`;
      const real = other && f.otherSeat ? `其實是 ${other} 的 ${issueSeat(f.otherSeat)}那位` : '寫錯';
      return `建議：${who} ${real}`;
    }
    case 'other': return `建議（其他）：${f.gameId}`;
    default: return `建議：${f.gameId} ${GAME_FIX_OPTION[f.action]}`;
  }
}

/** 貼到既有 Issue 的留言（GitHub 不能預先帶入留言，所以給人複製）。補充說明照打，紀錄放程式碼區塊。 */
// 不翻：貼到 GitHub 的留言
export function gameFixComment(f: GameFix, note = ''): string {
  const n = cleanSuggestion(note);
  if (!n) return gameFixSummary(f);
  return f.action === 'retype' ? `${gameFixSummary(f)}\n\n\`\`\`\n${n}\n\`\`\`` : `${gameFixSummary(f)}\n補充：${n}`;
}

/** 這一局還沒有 Issue 時：開 game-fix.yml，帶入局號、動作、座位、補充。 */
// 不翻：帶進 GitHub 表單的內容
export function gameFixNewIssue(f: GameFix, note = ''): { url: string; dropped: string[] } {
  const seat = f.action === 'seat' && f.seat
    ? `${issueSeat(f.seat)}${f.otherId?.trim() && f.otherSeat ? ` → ${f.otherId.trim()} 的 ${issueSeat(f.otherSeat)}` : ''}`
    : f.action === 'same' && f.otherId?.trim() ? `另一局：${f.otherId.trim()}` : '';
  return newIssueUrl('game-fix.yml', gameFixSummary(f).replace(/^建議(（其他）)?：/, ''), {
    game_id: f.gameId,
    fix: GAME_FIX_OPTION[f.action],
    seat,
    note: cleanSuggestion(note),
  });
}

/** 對既有 Issue 的一般意見（留言給人複製）。 */
// 不翻：貼到 GitHub 的留言
export function issueComment(text: string): string {
  const t = cleanSuggestion(text);
  return t ? `意見：${t}` : '';
}

/** 局號在 Issue 內文裡（前後不是英數字，S20 不會配到 S2005）。 */
export function mentionsId(body: string, id: string): boolean {
  if (!id) return false;
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9])${esc}(?![A-Za-z0-9])`).test(body);
}

/** 這一局有沒有開著的「站長決定」Issue（索引不算；有好幾張取號碼小的，通常是原本那張）。 */
export function issueForGame(gameId: string, issues: Pick<GhIssue, 'number' | 'title' | 'body' | 'pull_request'>[]): number | null {
  const hits = issues
    .filter((i) => !i.pull_request && decisionKind(i.title) !== 'index' && mentionsId(i.body ?? '', gameId))
    .map((i) => i.number)
    .sort((a, b) => a - b);
  return hits[0] ?? null;
}

/** 觀念卡修改意見的內文：改了哪幾欄的原本／改成，加上為什麼（卡庫本來就公開）。 */
// 不翻：GitHub Issue 的內文
export function conceptFeedbackText(base: ConceptText, next: ConceptText, reason = ''): string {
  const lines = changedConceptFields(base, next).map((f) => `${f}\n- 原本：${base[f].trim()}\n- 改成：${next[f].trim()}`);
  const why = cleanSuggestion(reason);
  return [lines.join('\n\n'), why ? `為什麼：${why}` : ''].filter(Boolean).join('\n\n');
}

/** 觀念卡修改意見：開 feedback.yml，帶入卡號、改了哪幾欄與新的三句。 */
// 不翻：GitHub Issue 的標題與表單值
export function conceptFeedbackIssue(id: string, base: ConceptText, next: ConceptText, reason = ''): { url: string; dropped: string[] } {
  return newIssueUrl('feedback.yml', `觀念卡 ${id}：改${changedConceptFields(base, next).join('、')}`, {
    area: '觀念卡',
    target: `觀念卡 ${id}`,
    details: conceptFeedbackText(base, next, reason),
  });
}

/**
 * 觀念卡上的「提修改意見」：開 concept-card.yml（標籤 觀念卡＋網站意見），帶入卡號和原本的三句；建議改法、理由由對方填。
 */
// 不翻：GitHub Issue 的表單值
export function conceptCardIssue(card: { id: string } & ConceptText): { url: string; dropped: string[] } {
  return newIssueUrl('concept-card.yml', `${card.id}`, {
    card: card.id,
    original: CONCEPT_FIELDS.map((f) => `${f}：${card[f].trim()}`).join('\n'),
  });
}

/** 一般意見：開 feedback.yml。 */
// 不翻：GitHub Issue 的表單值
export function feedbackIssue(text: string, area = '網站'): { url: string; dropped: string[] } {
  const t = cleanSuggestion(text);
  const first = t.split('\n')[0].slice(0, 40);
  return newIssueUrl('feedback.yml', first, { area, details: t });
}

/** 網站開的意見與牌譜修正 Issue（標題開頭 `[意見]`、`[牌譜修正]`）。 */
export function isSiteFeedbackIssue(i: Pick<GhIssue, 'title' | 'pull_request'>): boolean {
  return !i.pull_request && /^\s*\[(意見|牌譜修正)\]/.test(i.title);
}

// ── 草稿（這台裝置的 localStorage；讀寫失敗當作沒有） ─────────────────────────

const DRAFT_KEY = 'site-console-drafts-v1';

export type Drafts = Record<string, string>;

export function loadDrafts(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Drafts {
  try {
    const raw = storage?.getItem(DRAFT_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (!v || typeof v !== 'object') return {};
    const out: Drafts = {};
    for (const [k, s] of Object.entries(v as Record<string, unknown>)) if (typeof s === 'string' && s) out[k] = s;
    return out;
  } catch {
    return {};
  }
}

export function saveDrafts(drafts: Drafts, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(DRAFT_KEY, JSON.stringify(drafts));
  } catch {
    /* 私密視窗、容量滿：草稿只留在這次的畫面 */
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

// ── 觀念卡編輯：別處改過就不寫 ──────────────────────────────────────────

// 不翻：觀念卡資料的欄位名
export const CONCEPT_FIELDS = ['情境', '觀念', '應用'] as const;
export type ConceptField = typeof CONCEPT_FIELDS[number];
export type ConceptText = Record<ConceptField, string>;

/** 改了哪幾欄（跟開始改時的值比；前後空白不算）。 */
export function changedConceptFields(base: ConceptText, next: ConceptText): ConceptField[] {
  return CONCEPT_FIELDS.filter((f) => next[f].trim() !== base[f].trim());
}

/** 開始改之後，卡庫（網站上的那一版）的這幾欄有沒有被別人改過。 */
export function conceptConflict(base: ConceptText, current: ConceptText): ConceptField[] {
  return CONCEPT_FIELDS.filter((f) => base[f] !== current[f]);
}

// ── 三步驟加入（docs/JOIN_PROMPT.md） ──────────────────────────────────

/**
 * 從 docs/JOIN_PROMPT.md 拿出「貼給 AI 的整段文字」（那個標題底下的第一段 ``` 區塊；沒有那個標題就拿第一段）。
 * 網站執行時讀 repo main 的檔，不在網站裡另存一份（站長 2026-12-02：「讓人手動要做的事情越少越好」）。
 */
export function extractJoinPrompt(md: string): string | null {
  const text = md.replace(/\r\n/g, '\n');
  const at = text.search(/^#{1,6}\s*貼給 AI/m);
  const from = at >= 0 ? text.slice(at) : text;
  const m = /^(`{3,})[^\n]*\n([\s\S]*?)\n\1\s*$/m.exec(from);
  return m ? m[2].trim() || null : null;
}

export { seatText };

// ── 有問題的局：待處理／已處理 ──────────────────────────────────────

/** 一局的公開局號加上它每個來源的局號（sourceLabel 是「試算表 S1、Discord 123…」或「S1、123…」）。 */
function problemGameIds(g: { id: string; sourceLabel?: string }): string[] {
  return [g.id, ...(g.sourceLabel ?? '').split('、').map((x) => x.trim().split(/\s+/).pop() ?? '').filter(Boolean)];
}

/**
 * 每一局只在一邊：站長已經裁定不記錄的局（handled 的 exclude）算已處理，不留在待處理。每晚重建的清單照規則列出所有錯誤局，
 * 不記錄的局不進總庫、下一次重建還是會被列出來，所以要在這裡對裁定紀錄。已更正（set）或已併（dup）卻還檢查出問題的局留在待處理。
 * 裁定記的是當時的局號；後來補上 Discord 貼文時公開局號會換掉，所以每個來源的局號都要對。
 */
export function splitProblemGames<G extends { id: string; group: string; sourceLabel?: string }, H extends { id: string; kind: string }>(
  games: readonly G[], handled: readonly H[],
): { open: G[]; settled: { ruling: H; game: G | null }[] } {
  const excluded = new Set(handled.filter((h) => h.kind === 'exclude').map((h) => h.id));
  const open: G[] = [];
  const openIds = new Set<string>();
  const ruled = new Map<string, G>();
  for (const g of games) {
    const ids = problemGameIds(g);
    if (g.group === 'excluded' && ids.some((id) => excluded.has(id))) {
      for (const id of ids) ruled.set(id, g);
    } else {
      open.push(g);
      for (const id of ids) openIds.add(id);
    }
  }
  return {
    open,
    settled: handled.filter((h) => !openIds.has(h.id)).map((h) => ({ ruling: h, game: ruled.get(h.id) ?? null })),
  };
}
