/**
 * 首頁「一起做」讀的公開 GitHub 資料（不用登入；utils/startPage.ts 整理）。
 * 一次讀開著的 Issue、一次讀最近關掉的 PR；結果放在瀏覽器 10 分鐘（GitHub 不登入每個 IP 每小時 60 次），
 * 讀不到時用快取裡舊的，連舊的都沒有就丟錯，畫面把那一塊藏起來。
 */
import { REPO } from '../utils/siteConsole';
import {
  monthStats, openTasks, readCached, recentMerged, writeCached,
  type CacheStore, type GhPull, type GhTaskIssue, type MonthStats, type OpenTasks, type RecentWork,
} from '../utils/startPage';

const GITHUB_API = 'https://api.github.com';
const PULLS_PER_PAGE = 100;

function store(): CacheStore | null {
  try { return window.localStorage; } catch { return null; }
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as T;
}

const inflight = new Map<string, Promise<unknown>>();

/** 快取還新就用快取；不然去讀，讀不到用舊的快取。同一個鍵同時只讀一次。 */
function cachedFetch<T>(key: string, load: () => Promise<T>): Promise<T> {
  const cached = readCached<T>(store(), key, Date.now());
  if (cached?.fresh) return Promise.resolve(cached.data);
  const running = inflight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const p = load()
    .then((data) => { writeCached(store(), key, data, Date.now()); return data; })
    .catch((e: unknown) => { if (cached) return cached.data; throw e; })
    .finally(() => { inflight.delete(key); });
  inflight.set(key, p);
  return p;
}

/** 等人領的 `[外部AI]` 任務：總數＋最優先的三張。 */
export function fetchOpenTasks(): Promise<OpenTasks> {
  return cachedFetch('avalon.start.tasks.v1', async () => {
    const issues = await getJson<GhTaskIssue[]>(`${GITHUB_API}/repos/${REPO}/issues?state=open&per_page=100`);
    return openTasks(issues, 3);
  });
}

export interface TeamActivity {
  recent: RecentWork[];
  month: MonthStats;
}

/** 最近合併的五個修改＋這個月參與的人數。 */
export function fetchTeamActivity(): Promise<TeamActivity> {
  return cachedFetch('avalon.start.activity.v1', async () => {
    const prs = await getJson<GhPull[]>(`${GITHUB_API}/repos/${REPO}/pulls?state=closed&sort=updated&direction=desc&per_page=${PULLS_PER_PAGE}`);
    return { recent: recentMerged(prs, 5), month: monthStats(prs, new Date(), prs.length >= PULLS_PER_PAGE) };
  });
}
