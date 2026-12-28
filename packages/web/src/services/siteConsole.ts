/**
 * 百科主控台（#console）與「牌譜紀錄 → 有問題的局」的資料來源（都公開、不用登入）：
 *   - GitHub「站長決定」Issue：瀏覽器直接讀 GitHub REST（公開 repo；每個 IP 每小時 60 次）。
 *   - 問題牌譜：repo main 的 docs/data/problem_games.json（每晚 workflow 重建；raw.githubusercontent.com，不用等網站重新部署）。
 *   - 意見：網站不收。按鈕打開 GitHub，用對方自己的帳號留言或開 Issue（utils/siteConsole.ts 的 newIssueUrl／gameFixComment）。
 */
import { tx } from '../i18n/tx';
import { DECISION_LABEL, REPO, extractJoinPrompt, isSiteFeedbackIssue, type GhComment, type GhIssue } from '../utils/siteConsole';

const GITHUB_API = 'https://api.github.com';
const RAW_MAIN = `https://raw.githubusercontent.com/${REPO}/main`;

export class SiteConsoleError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'SiteConsoleError';
  }
}

async function getJson<T>(url: string, what: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: url.startsWith(GITHUB_API) ? { Accept: 'application/vnd.github+json' } : {} });
  } catch {
    throw new SiteConsoleError(tx`讀不到${what}（網路）`, 0);
  }
  if (!res.ok) {
    const msg = res.status === 403 || res.status === 429 ? tx('GitHub 暫時不讓讀（每小時次數用完），稍後再試') : tx`讀不到${what}（${res.status}）`;
    throw new SiteConsoleError(msg, res.status);
  }
  return (await res.json()) as T;
}

let decisionsPromise: Promise<GhIssue[]> | null = null;

/** 開著的「站長決定」Issue（`[站長決定] …`、`[站長指示] …`、索引）。主控台和「有問題的局」共用一次讀取（GitHub 每小時 60 次）。 */
export function fetchDecisionIssues(force = false): Promise<GhIssue[]> {
  if (!decisionsPromise || force) {
    decisionsPromise = getJson<GhIssue[]>(`${GITHUB_API}/repos/${REPO}/issues?labels=${encodeURIComponent(DECISION_LABEL)}&state=open&per_page=100`, tx('站長決定清單'));
    decisionsPromise.catch(() => { decisionsPromise = null; });
  }
  return decisionsPromise;
}

/** 開著的網站意見與牌譜修正 Issue（標題 `[意見]`、`[牌譜修正]`，從 .github/ISSUE_TEMPLATE 的兩張表單開的）。 */
export async function fetchFeedbackIssues(): Promise<GhIssue[]> {
  const all = await getJson<GhIssue[]>(`${GITHUB_API}/repos/${REPO}/issues?state=open&sort=created&direction=desc&per_page=100`, tx('意見清單'));
  return all.filter(isSiteFeedbackIssue);
}

export function fetchIssueComments(issue: number): Promise<GhComment[]> {
  return getJson<GhComment[]>(`${GITHUB_API}/repos/${REPO}/issues/${issue}/comments?per_page=100`, tx('留言'));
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
    problemsPromise = getJson<PublicProblemGames>(`${RAW_MAIN}/docs/data/problem_games.json`, tx('問題牌譜清單'));
    problemsPromise.catch(() => { problemsPromise = null; });
  }
  return problemsPromise;
}

let joinPromise: Promise<string | null> | null = null;

/** docs/JOIN_PROMPT.md 裡「貼給 AI 的整段文字」（即時讀 repo main，跟文件同步；讀不到回 null，畫面只留連結）。 */
export function fetchJoinPrompt(): Promise<string | null> {
  if (!joinPromise) {
    joinPromise = fetch(`${RAW_MAIN}/docs/JOIN_PROMPT.md`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then(extractJoinPrompt)
      .catch(() => { joinPromise = null; return null; });
  }
  return joinPromise;
}
