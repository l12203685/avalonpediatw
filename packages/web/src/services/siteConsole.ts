/**
 * 百科主控台（#console）與「牌譜紀錄 → 有問題的局」的資料來源（都公開、不用登入）：
 *   - GitHub「站長決定」Issue：瀏覽器直接讀 GitHub REST（公開 repo；每個 IP 每小時 60 次）。
 *   - 問題牌譜：repo main 的 docs/data/problem_games.json（每晚 workflow 重建；raw.githubusercontent.com，不用等網站重新部署）。
 *   - 意見：後端 `/api/console/suggestions`。網站送出的一律是「意見」，不會直接改資料，也不算站長裁定。
 */
import { DECISION_LABEL, REPO, type ConceptText, type GhComment, type GhIssue } from '../utils/siteConsole';

const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';
const GITHUB_API = 'https://api.github.com';
const RAW_MAIN = `https://raw.githubusercontent.com/${REPO}/main`;

export class SiteConsoleError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly fields?: string[]) {
    super(message);
    this.name = 'SiteConsoleError';
  }
}

async function getJson<T>(url: string, what: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: url.startsWith(GITHUB_API) ? { Accept: 'application/vnd.github+json' } : {} });
  } catch {
    throw new SiteConsoleError(`讀不到${what}（網路）`, 0);
  }
  if (!res.ok) {
    const msg = res.status === 403 || res.status === 429 ? 'GitHub 暫時不讓讀（每小時次數用完），稍後再試' : `讀不到${what}（${res.status}）`;
    throw new SiteConsoleError(msg, res.status);
  }
  return (await res.json()) as T;
}

/** 開著的「站長決定」Issue（`[站長決定] …`、`[站長指示] …`、索引）。 */
export function fetchDecisionIssues(): Promise<GhIssue[]> {
  return getJson<GhIssue[]>(`${GITHUB_API}/repos/${REPO}/issues?labels=${encodeURIComponent(DECISION_LABEL)}&state=open&per_page=100`, '站長決定清單');
}

export function fetchIssueComments(issue: number): Promise<GhComment[]> {
  return getJson<GhComment[]>(`${GITHUB_API}/repos/${REPO}/issues/${issue}/comments?per_page=100`, '留言');
}

// ── 問題牌譜（公開版） ────────────────────────────────────────────

export type ProblemGroup = 'excluded' | 'error' | 'conflict' | 'dup' | 'stuck';

export interface ProblemSource {
  id: string;
  label?: string;
  date?: string;
  venue?: string;
  problem?: string;
  /** DC 牌譜格式（只有座位號碼與記號）。 */
  text?: string;
  /** 沒有解析結果時的試算表原文（只留牌譜記號的行）。 */
  raw?: string;
}

export interface ProblemGame {
  id: string;
  group: ProblemGroup;
  kind?: string;
  date?: string;
  venue?: string;
  problem: string;
  detail?: string;
  rules?: string[];
  options?: string[];
  sourceLabel?: string;
}

export interface HandledGame {
  id: string;
  kind: 'set' | 'exclude' | 'dup' | 'other';
  date: string;
  duplicateOf?: string;
}

export interface PublicProblemGames {
  dbVersion: string;
  groups: Record<ProblemGroup, string>;
  games: ProblemGame[];
  records: Record<string, { sources?: ProblemSource[]; pairSources?: ProblemSource[] }>;
  handled: HandledGame[];
}

let problemsPromise: Promise<PublicProblemGames> | null = null;

export function fetchPublicProblemGames(force = false): Promise<PublicProblemGames> {
  if (!problemsPromise || force) {
    problemsPromise = getJson<PublicProblemGames>(`${RAW_MAIN}/docs/data/problem_games.json`, '問題牌譜清單');
    problemsPromise.catch(() => { problemsPromise = null; });
  }
  return problemsPromise;
}

// ── 意見（後端） ────────────────────────────────────────────────

/** 牌譜的修正動作（同私人主控台與「牌譜除錯」頁的選項）。 */
export type GameFixAction = 'retype' | 'exclude' | 'same' | 'sheet' | 'seat' | 'other';

export type SuggestionTarget =
  | { kind: 'issue'; issue: number }
  | { kind: 'game'; gameId: string; action: GameFixAction; otherId?: string; seat?: number }
  | { kind: 'concept'; conceptId: string; base: ConceptText; next: ConceptText }
  | { kind: 'general' };

export interface Suggestion {
  id: string;
  target: SuggestionTarget;
  /** 座位改名的意見含名字：公開清單不顯示內文（只給例行同步讀）。 */
  text: string;
  createdAt: string;
  status: 'queued' | 'posted' | 'applied' | 'rejected';
  commentUrl?: string;
}

export interface SuggestionList {
  suggestions: Suggestion[];
  /** 'sheet' = 存在伺服器的私人試算表（重啟還在）；'memory' = 只在記憶體（重啟就不見）。 */
  store: 'sheet' | 'memory';
  /** 後端會不會把意見直接留言到 GitHub Issue。 */
  issuePosting: boolean;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${SERVER_URL}/api/console${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  } catch {
    throw new SiteConsoleError('連不到伺服器（可能正在喚醒），稍後再試', 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string; fields?: string[] } & T;
  if (!res.ok) {
    const msg = res.status === 404 ? '伺服器還沒有收意見的功能（等伺服器更新）'
      : res.status === 429 ? '送太多次了，請過幾分鐘再送'
        : data.error || `伺服器回 ${res.status}`;
    throw new SiteConsoleError(msg, res.status, data.code, data.fields);
  }
  return data;
}

export function fetchSuggestions(): Promise<SuggestionList> {
  return api<SuggestionList>('/suggestions');
}

/** 送出一則意見（只往後加；不改、不刪舊的）。觀念卡：卡庫已經不是 `base`（別處改過）→ 409，`fields` 是被改過的欄位。 */
export async function postSuggestion(input: { target: SuggestionTarget; text: string; clientId: string }): Promise<Suggestion> {
  return (await api<{ suggestion: Suggestion }>('/suggestions', { method: 'POST', body: JSON.stringify(input) })).suggestion;
}
