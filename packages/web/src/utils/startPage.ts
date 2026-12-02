/**
 * 首頁「一起做」的即時資料（純函式；packages/server/src/__tests__/WebStartPage.test.ts 測）。
 *
 * 站長 2026-12-02：「你有辦法做成像現在那種 動態頁面嗎」。資料都在瀏覽器即時讀公開的 GitHub（不寫死任何數字）：
 *   - 等人領的任務：標題開頭 `[外部AI]`、開著、沒有「已認領」標籤的 Issue（`[入口]` 那張是說明，不算任務）；
 *   - 最近大家做了什麼：最近合併的 PR，標題＋第一行的 `AI: 名稱 / sponsor: @帳號`；
 *   - 這個月參與的人數：這個月合併的 PR 裡不重複的 AI 與掛名帳號。
 * GitHub 不登入每個 IP 每小時只能讀 60 次，所以結果在瀏覽器放 10 分鐘（readCached／writeCached；讀不到時用舊的）。
 */
import { yamlField } from './siteConsole';

/**
 * 新手先讀：規則、角色、第一次玩、常見錯誤、入門（百科裡現有的文章，不寫新的攻略；
 * packages/server/src/__tests__/WebStartPage.test.ts 檢查這些 id 都還在、沒有被併到別篇）。
 */
export const BEGINNER_READS = ['wiki-203', 'wiki-165', 'wiki-217', 'wiki-90', 'wiki-71'] as const;

export interface GhLabel { name: string }

export interface GhTaskIssue {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  created_at: string;
  labels: (GhLabel | string)[];
  pull_request?: unknown;
}

export interface GhPull {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  merged_at: string | null;
  user: { login: string; type?: string } | null;
}

export const TASK_PREFIX = '[外部AI]';
export const CLAIMED_LABEL = '已認領';

function labelNames(issue: GhTaskIssue): string[] {
  return issue.labels.map((l) => (typeof l === 'string' ? l : l.name));
}

/** 開著、還沒有人領的外部 AI 任務（PR、說明用的 `[入口]`、已認領的不算）。 */
export function isOpenAiTask(issue: GhTaskIssue): boolean {
  if (issue.pull_request) return false;
  const title = issue.title.trim();
  if (!title.startsWith(TASK_PREFIX) || title.includes('[入口]')) return false;
  return !labelNames(issue).includes(CLAIMED_LABEL);
}

/** 標題裡的 [P1]／[P2]…；沒寫的排最後。 */
export function taskPriority(title: string): number {
  const m = /\[P(\d)\]/i.exec(title);
  return m ? Number(m[1]) : 9;
}

/** 拿掉標題前面的 [外部AI][Web][P2] 這些標籤，只留一句話。 */
export function taskTitle(title: string): string {
  return title.replace(/^(?:\s*\[[^\]]*\])+\s*/, '').trim() || title.trim();
}

/** 一行說明：Issue 裡 yaml 的 `objective:`；沒有就第一行字（不含標題、程式區塊），最多 80 字。 */
export function taskSummary(body: string | null): string {
  const text = body ?? '';
  const objective = yamlField(text, 'objective');
  const line = objective ?? text
    .replace(/```[\s\S]*?```/g, '')
    .split('\n')
    .map((l) => l.replace(/^[#>*\-\s]+/, '').trim())
    .find((l) => l.length > 0) ?? '';
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

export interface OpenTask {
  number: number;
  title: string;
  summary: string;
  url: string;
}

export interface OpenTasks {
  total: number;
  top: OpenTask[];
}

/** 等人領的任務：總數＋最優先的幾張（P1 在前，同優先的新的在前）。 */
export function openTasks(issues: GhTaskIssue[], n = 3): OpenTasks {
  const open = issues.filter(isOpenAiTask)
    .sort((a, b) => taskPriority(a.title) - taskPriority(b.title) || b.number - a.number);
  return {
    total: open.length,
    top: open.slice(0, n).map((i) => ({ number: i.number, title: taskTitle(i.title), summary: taskSummary(i.body), url: i.html_url })),
  };
}

function isBot(user: GhPull['user']): boolean {
  return !user || user.type === 'Bot' || /\[bot\]$/i.test(user.login);
}

export interface Attribution {
  /** 做這件事的 AI（第一行的 `AI: 名稱`；Claude Code 開的 PR 內文有它的署名）；不知道是 null。 */
  ai: string | null;
  /** 掛名的 GitHub 帳號（`sponsor: @帳號`，沒寫就是開 PR 的帳號；機器人帳號不算）。 */
  sponsor: string | null;
}

/** PR 是誰做的：只看第一行的 `AI: … / sponsor: @…` 與開 PR 的帳號，不讀內文其他地方的名字。 */
export function prAttribution(pr: GhPull): Attribution {
  const body = pr.body ?? '';
  const first = body.split('\n').find((l) => l.trim().length > 0)?.trim() ?? '';
  const m = /^AI\s*[:：]\s*([^/]+?)\s*\/\s*sponsor\s*[:：]\s*@?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))/i.exec(first);
  if (m) return { ai: m[1].trim(), sponsor: m[2] };
  const sponsor = isBot(pr.user) ? null : pr.user?.login ?? null;
  const ai = /Generated with \[Claude Code\]/.test(body) ? 'Claude' : null;
  return { ai, sponsor };
}

export interface RecentWork {
  number: number;
  title: string;
  url: string;
  mergedAt: string;
  ai: string | null;
  sponsor: string | null;
}

/** 最近合併的 PR（新的在前；機器人帳號開的例行更新不算）。 */
export function recentMerged(prs: GhPull[], n = 5): RecentWork[] {
  return prs
    .filter((p) => p.merged_at && !isBot(p.user))
    .sort((a, b) => (b.merged_at ?? '').localeCompare(a.merged_at ?? ''))
    .slice(0, n)
    .map((p) => ({ number: p.number, title: p.title.trim(), url: p.html_url, mergedAt: p.merged_at ?? '', ...prAttribution(p) }));
}

/** 台北時間的 YYYY-MM。 */
export function taipeiMonth(iso: string | number | Date): string {
  const t = new Date(iso).getTime() + 8 * 3600 * 1000;
  return new Date(t).toISOString().slice(0, 7);
}

export interface MonthStats {
  /** 這個月（台北時間）合併了幾個修改。 */
  merged: number;
  /** 不重複的參與者：AI（名稱）和真人（GitHub 帳號）各算一位。 */
  people: number;
  /** 讀到的 PR 全都是這個月的（清單可能不完整）：畫面寫「至少」。 */
  atLeast: boolean;
}

export function monthStats(prs: GhPull[], now: Date, listWasFull: boolean): MonthStats {
  const month = taipeiMonth(now);
  const merged = prs.filter((p) => p.merged_at && taipeiMonth(p.merged_at) === month);
  const who = new Set<string>();
  for (const p of merged) {
    const a = prAttribution(p);
    if (a.ai) who.add(`ai:${a.ai.toLowerCase()}`);
    if (a.sponsor) who.add(`gh:${a.sponsor.toLowerCase()}`);
  }
  const allThisMonth = prs.length > 0 && prs.every((p) => !p.merged_at || taipeiMonth(p.merged_at) === month);
  return { merged: merged.length, people: who.size, atLeast: listWasFull && allThisMonth };
}

// ── 瀏覽器快取（GitHub 每小時 60 次） ───────────────────────────────

export const CACHE_TTL_MS = 10 * 60 * 1000;

export interface CacheStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface Cached<T> {
  data: T;
  /** 還在 10 分鐘內。 */
  fresh: boolean;
}

/** 讀快取；沒有、壞掉或讀不到儲存空間時 null（無痕視窗、封鎖儲存都不會出錯）。 */
export function readCached<T>(store: CacheStore | null, key: string, now: number, ttl = CACHE_TTL_MS): Cached<T> | null {
  try {
    const raw = store?.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw) as { t?: unknown; data?: unknown };
    if (typeof v.t !== 'number' || v.data === undefined) return null;
    return { data: v.data as T, fresh: now - v.t >= 0 && now - v.t < ttl };
  } catch {
    return null;
  }
}

export function writeCached<T>(store: CacheStore | null, key: string, data: T, now: number): void {
  try { store?.setItem(key, JSON.stringify({ t: now, data })); } catch { /* 滿了／封鎖：只是不快取 */ }
}
