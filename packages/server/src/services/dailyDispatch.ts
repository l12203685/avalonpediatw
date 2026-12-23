/**
 * 每天到點由伺服器觸發一次的 GitHub workflow（原本只有 Threads，threadsDispatch.ts；2026-12-23 加上每晚的匯入）。
 *
 * GitHub 自己的 schedule 對這個 repo 很不準：每日排程常晚好幾小時才跑，每小時的甚至不跑。所以跟每晚記錄員一樣
 * （services/nightlyDispatch.ts），由 Render 上一直開著的伺服器到點觸發（workflow_dispatch、ref main），schedule 留著當備援：
 *   - 03:17 import-discord-records.yml（auto＝照每天排程的規則跑）。成功後 refresh-analysis-cache.yml 用 workflow_run 接著跑，
 *     再來是 threads-publish.yml，所以整併跑完就發文（#577）。這裡觸發過，晚到的 GitHub 排程會自己看到今天做過了而跳過
 *     （兩個 workflow 的「今天做過了嗎」那一步）。匯入失敗時伺服器不重試：晚到的 GitHub 排程就是重試。
 *   - 07:07 threads-publish.yml（mode=auto、date 空白＝今天）。站長 2026-12-14：「發文可以在每天整併完嗎 或是一大早的時候」：
 *     主要是整併成功跑完時 workflow 自己接著發（台北 03:00 以後），這裡是一大早的備援：整併拖太晚或沒成功時照樣發，
 *     用 main 上前一次整併的資料。那天已經發過，觸發的執行看 threads-state 就跳過（一天只發一則）。起始日與暫停照樣由
 *     workflow 的閘門擋（docs/THREADS.md〈正式發的開關〉）。
 * 都是到 23:00 為止，一天一次。
 *
 * 一天只觸發一次（2026-11-18 修）：「今天觸發過了」原本只記在這個程序的記憶體（doneDay），11/18 12:07 觸發了兩次
 * （相隔 4 秒）、12:16 又一次：部署時新舊兩個程序會同時開著一小段時間，各自的記憶體都還沒記今天；重新部署後記憶體也是空的。
 * 所以觸發前先問 GitHub：今天已經有這種執行（沒被取消）就不再觸發。查不到（網路、權限）就不觸發，下一分鐘再試。
 * 同一個程序裡上一次還沒跑完就不會再開一次（inFlight）。
 * 兩個程序剛好在同一秒查、都還看不到對方的執行，還是可能各觸發一次；這時靠 workflow 擋：同一組 concurrency 讓後到的排隊，
 * 排到時看得到前一個做過了而跳過。
 *
 * Env：GITHUB_DISPATCH_TOKEN（同 /機器人補位、每晚記錄員，Actions 讀寫；查執行紀錄用 Actions 讀）；
 * IMPORT_DISPATCH=off、THREADS_DISPATCH=off 各自關閉；THREADS_POST_HOUR=0–22 改 Threads 幾點（預設 7，跟 workflow 的
 * repo 變數同名、同預設）。Log 只記狀態碼。
 */

import { dispatchWorkflow, REPO_DEFAULT, taipeiClock } from './nightlyDispatch';

type EnvLike = Record<string, string | undefined>;
/** POST（觸發）與 GET（查今天的執行）都走這個；GET 要有 json()。 */
export type DailyFetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json?: () => Promise<unknown> }>;

const END_MIN = 23 * 60;

export interface DailyJob {
  /** log 前綴（[tag-dispatch]）與 User-Agent（avalonpediatw-tag）。 */
  tag: string;
  workflow: string;
  inputs: Record<string, string>;
  /** 這個 env 設 off／false／0／no 就不觸發。 */
  offEnv: string;
  /** 台灣時間一天中的第幾分鐘開始觸發。 */
  startMinute: (env: EnvLike) => number;
  /** 「今天」從台灣幾點算起（問 GitHub 今天有沒有跑過時用）。 */
  dayStartHour: number;
  /** 只問這種事件的執行；沒給就全部。 */
  event?: string;
  /** 今天建立、沒被取消的這次執行，算不算「今天已經有了」。 */
  counts: (run: { title: string; event: unknown }, day: string) => boolean;
}

/** 沒設 THREADS_POST_HOUR 時幾點觸發（台北；跟 threads-publish.yml 的 `${POST_HOUR:-7}` 一樣）。 */
export const DEFAULT_POST_HOUR = 7;

/** Threads 開始觸發的分鐘數（台灣時間）：THREADS_POST_HOUR 點 07 分；格式不對就用 DEFAULT_POST_HOUR。 */
export function threadsStartMinute(env: EnvLike): number {
  const raw = (env.THREADS_POST_HOUR ?? '').trim();
  const h = /^\d{1,2}$/.test(raw) ? Number(raw) : NaN;
  return (Number.isInteger(h) && h >= 0 && h < 23 ? h : DEFAULT_POST_HOUR) * 60 + 7;
}

/** threads-publish 的 run-name（"… mode=auto date=today"）是不是伺服器每天那種觸發（mode=auto、今天）。 */
export function isAutoRunTitle(title: string, day: string): boolean {
  const m = /\bmode=(\S+) date=(\S+)\s*$/.exec(title);
  return !!m && m[1] === 'auto' && (m[2] === 'today' || m[2] === day);
}

export const THREADS_JOB: DailyJob = {
  tag: 'threads',
  workflow: 'threads-publish.yml',
  inputs: { mode: 'auto', date: '' },
  offEnv: 'THREADS_DISPATCH',
  startMinute: threadsStartMinute,
  dayStartHour: 0,
  event: 'workflow_dispatch',
  counts: (run, day) => isAutoRunTitle(run.title, day),
};

export const IMPORT_JOB: DailyJob = {
  tag: 'import',
  workflow: 'import-discord-records.yml',
  inputs: { auto: 'true' },
  offEnv: 'IMPORT_DISPATCH',
  startMinute: () => 3 * 60 + 17,
  // 03:00 以前跑的是前一天晚到的排程，不算今天。
  dayStartHour: 3,
  counts: (run) => run.event === 'schedule' || /\bmode=auto\s*$/.test(run.title),
};

/** 台灣日期 day 的 hour 點換成 UTC 的 ISO（不帶毫秒），例如 2026-11-18 的 0 點 → 2026-11-17T16:00:00Z。 */
export function taipeiHourIso(day: string, hour: number): string {
  return new Date(Date.parse(`${day}T00:00:00+08:00`) + hour * 3600_000).toISOString().replace('.000Z', 'Z');
}

export type RunCheck = { ok: true; found: boolean } | { ok: false; error: string };

/** 今天（台北 dayStartHour 點以後）main 上有沒有這種執行（被取消的不算）。不丟例外。 */
export async function findRunToday(job: DailyJob, fetchFn: DailyFetchLike, token: string, repo: string, day: string): Promise<RunCheck> {
  const since = taipeiHourIso(day, job.dayStartHour);
  const q = new URLSearchParams({ branch: 'main', ...(job.event ? { event: job.event } : {}), created: `>=${since}`, per_page: '100' });
  try {
    const res = await fetchFn(`https://api.github.com/repos/${repo}/actions/workflows/${job.workflow}/runs?${q}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': `avalonpediatw-${job.tag}`,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok || !res.json) return { ok: false, error: `runs status=${res.status}` };
    const data = (await res.json()) as { workflow_runs?: unknown };
    if (!Array.isArray(data.workflow_runs)) return { ok: false, error: 'runs bad-body' };
    const sinceMs = Date.parse(since);
    const found = data.workflow_runs.some((r: { display_title?: unknown; conclusion?: unknown; created_at?: unknown; event?: unknown; head_branch?: unknown }) =>
      typeof r?.display_title === 'string'
      && job.counts({ title: r.display_title, event: r.event }, day)
      && r.conclusion !== 'cancelled'
      && (!job.event || r.event === undefined || r.event === job.event)
      && (r.head_branch === undefined || r.head_branch === 'main')
      && (typeof r.created_at !== 'string' || Date.parse(r.created_at) >= sinceMs));
    return { ok: true, found };
  } catch (err) {
    return { ok: false, error: `runs ${err instanceof Error ? err.name : 'error'}` };
  }
}

export interface DailyDispatchState {
  enabled: boolean;
  /** 已經觸發成功（或查到今天已經有人觸發過）的台灣日期（YYYY-MM-DD）。 */
  doneDay: string | null;
  lastError: string | null;
}

export class DailyDispatcher {
  readonly state: DailyDispatchState = { enabled: true, doneDay: null, lastError: null };
  private inFlight = false;
  constructor(
    private readonly job: DailyJob,
    private readonly env: () => EnvLike = () => process.env,
    private readonly fetchFn: DailyFetchLike = (url, init) => fetch(url, init),
    private readonly logger: Pick<Console, 'info' | 'warn'> = console,
  ) {}

  /** 到時間、今天還沒觸發過（這個程序和 GitHub 上都沒有）就觸發；回傳這次有沒有觸發成功。 */
  async tick(now = Date.now()): Promise<boolean> {
    if (this.inFlight) return false;
    this.inFlight = true;
    try {
      return await this.tickOnce(now);
    } finally {
      this.inFlight = false;
    }
  }

  private async tickOnce(now: number): Promise<boolean> {
    const env = this.env();
    const { workflow, tag } = this.job;
    if (['off', 'false', '0', 'no'].includes((env[this.job.offEnv] ?? '').trim().toLowerCase())) { this.state.enabled = false; return false; }
    this.state.enabled = true;
    const token = (env.GITHUB_DISPATCH_TOKEN ?? '').trim();
    if (!token) return false;
    const { day, minute } = taipeiClock(now);
    if (minute < this.job.startMinute(env) || minute >= END_MIN) return false;
    if (this.state.doneDay === day) return false;
    const repo = (env.GITHUB_DISPATCH_REPO ?? '').trim() || REPO_DEFAULT;
    // 別的程序（部署時新舊並存、重啟前的自己）今天可能已經觸發過：先問 GitHub。
    const seen = await findRunToday(this.job, this.fetchFn, token, repo, day);
    if (!seen.ok) {
      this.state.lastError = seen.error;
      this.logger.warn(`[${tag}-dispatch] could not list today's ${workflow} runs (${seen.error}); retry next minute`);
      return false;
    }
    if (seen.found) {
      this.state.doneDay = day;
      this.logger.info(`[${tag}-dispatch] ${workflow} already started today (${day}); skip`);
      return false;
    }
    const r = await dispatchWorkflow(this.fetchFn, token, repo, workflow, this.job.inputs, `avalonpediatw-${tag}`);
    if (r.ok) {
      this.state.doneDay = day;
      this.logger.info(`[${tag}-dispatch] dispatched ${workflow} (status=${r.status})`);
      return true;
    }
    this.state.lastError = r.status !== undefined ? `status=${r.status}` : (r.error ?? 'error');
    this.logger.warn(`[${tag}-dispatch] dispatch ${workflow} failed (${this.state.lastError})`);
    return false;
  }
}

let timer: ReturnType<typeof setInterval> | null = null;

/** 每分鐘看一次時間（index.ts 啟動時呼叫）。 */
export function startDailyDispatch(): void {
  if (timer) return;
  const dispatchers = [IMPORT_JOB, THREADS_JOB].map((job) => new DailyDispatcher(job));
  const tick = (): void => { for (const d of dispatchers) void d.tick(); };
  timer = setInterval(tick, 60_000);
  timer.unref?.();
  tick();
}
