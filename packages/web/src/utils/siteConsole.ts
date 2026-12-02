/**
 * 百科主控台（網站版，#console，公開、不用登入）的純函式：GitHub「站長決定」Issue 的整理、意見的檢查、草稿與「別處改過就不寫」。
 *
 * 站長 2026-12-02：「百科網站能不能做成即看即改 就是把現行的artifact 放到網站上面」、
 * 「其實不用讓我登入啊 你就列在那邊 反正github 也大家都可以看到也可以送出修改或調整意見」。
 * 寫入規則照主控台 v38（docs/CONSOLE.md〈寫入規則〉）：意見只往後加（每次送出是新的一則，不改舊的）、
 * 整欄取代的欄位送出前比對「開始改時的值」，別處改過就不寫、顯示「儲存失敗」、字留著；還沒送出的字存在這台裝置。
 */

export const REPO = 'l12203685/avalonpediatw';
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
 * 網站上送出的意見一律是「意見」，不是站長裁定（站長 2026-12-02：「其實不用讓我登入啊 你就列在那邊 反正github 也大家都可以看到也可以送出修改或調整意見」）。
 * 開頭打了 `站長裁定：` 也拿掉，例行同步只認決策秘書流程轉錄的 `站長裁定：` 留言。
 */
export function cleanSuggestion(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/^\s*站長裁定[:：]\s*/, '').trim();
}

/** 意見裡不能有連結（防廣告；後端同樣擋）。 */
export function hasLink(text: string): boolean {
  return /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|tw|cc|me|xyz|app|dev)\b)/i.test(text);
}

/** 意見最多幾個字（後端同樣擋）。 */
export const SUGGESTION_MAX_CHARS = 2000;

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

/** 存檔狀態（每張卡顯示）：還沒送出／送出中／已儲存 hh:mm／儲存失敗（原因）。 */
export type SaveState =
  | { kind: 'idle' }
  | { kind: 'dirty' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: string; detail?: string }
  | { kind: 'failed'; reason: string };

export function saveStateLabel(s: SaveState): string {
  switch (s.kind) {
    case 'idle': return '';
    case 'dirty': return '還沒送出';
    case 'saving': return '送出中…';
    case 'saved': return `已儲存 ${taipeiStamp(s.at)}${s.detail ? `（${s.detail}）` : ''}`;
    case 'failed': return `儲存失敗：${s.reason}`;
  }
}
