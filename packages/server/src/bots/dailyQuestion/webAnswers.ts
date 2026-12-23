/**
 * 網站上直接作答每日一題（站長 2026-12-14：首頁每日一題「直接給回覆區塊」）的答案存哪裡。
 *
 * 一個帳號一天一次（送出就不能改，跟 Threads／IG 留言一樣只算第一次）。存在記憶體，另外存私人那份試算表的「伺服器暫存」
 * 分頁（services/liveStateStore.ts，跟模擬瓦題目、對局房間同一個地方，加密過；用途 dailyWeb），伺服器更新、重啟後還在。
 * 只留最近 3 天（今天的題目、昨天對答案用）。試算表沒有設定 → 只在記憶體。
 *
 *   - 讀：第一次有人讀／作答時讀回來（等最多幾秒；讀不到就先用記憶體，1 分鐘後再試）。作答前一定重讀；
 *         看自己的答案（/me）先用記憶體，超過一段時間沒讀就在背景重讀（別台剛收的答案，下一次就看得到；#674）。
 *   - 寫：有人作答後 2 秒寫一次（帶版本；別人先寫了 → 重讀、合併、再寫，最多 3 次）。關機時把沒寫的寫完。
 *   - 合併：同一天同一個帳號留比較早的那一筆（新舊兩台伺服器同時活著時，第一次作答算數）。
 *
 * 隱私：存的帳號是雜湊（simIdHash，跟模擬瓦存檔一樣），沒有名字、email；答案只有座位和時間。log 只有固定文字。
 */
import { addDays } from '../threads/plan';
import { simIdHash } from '../simulation/persist';
import { getLiveStateStore } from '../../services/liveStateStore';

export interface WebAnswer {
  /** 選的座位（1～10，排好）。 */
  seats: number[];
  at: number;
}

interface DayRecord {
  exerciseId: string;
  by: Record<string, WebAnswer>;
}

export interface WebAnswersSnapshot {
  version: 1;
  /** 台北日期 → 那一天的題號和每個帳號（雜湊）的答案。 */
  days: Record<string, DayRecord>;
}

export interface WebAnswersBackend {
  read(): Promise<{ json: unknown; version: string } | null>;
  write(json: unknown, expectVersion: string | null): Promise<{ ok: true; version: string | null } | { ok: false; conflict: boolean }>;
}

/** 只留幾天（今天、昨天，加一天緩衝）。 */
export const WEB_ANSWERS_KEEP_DAYS = 3;
const FLUSH_DELAY_MS = 2_000;
const LOAD_RETRY_MS = 60_000;
const WRITE_TRIES = 3;
/** 寫不進去時多久再試。 */
const FLUSH_RETRY_MS = 30_000;

/** 帳號 → 存的鍵（雜湊，不存 uid）。 */
export function webAnswerKey(uid: string): string {
  return simIdHash(`web:${uid}`);
}

const emptySnapshot = (): WebAnswersSnapshot => ({ version: 1, days: {} });

const isSeat = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 10;

/** 存檔讀回來的東西 → 快照；格式不對的部分丟掉。 */
export function parseWebAnswers(raw: unknown): WebAnswersSnapshot {
  const out = emptySnapshot();
  const days = (raw as { version?: unknown; days?: unknown } | null)?.days;
  if ((raw as { version?: unknown } | null)?.version !== 1 || !days || typeof days !== 'object') return out;
  for (const [date, rec] of Object.entries(days as Record<string, unknown>)) {
    const r = rec as { exerciseId?: unknown; by?: unknown } | null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !r || typeof r.exerciseId !== 'string' || !r.by || typeof r.by !== 'object') continue;
    const by: Record<string, WebAnswer> = {};
    for (const [key, a] of Object.entries(r.by as Record<string, unknown>)) {
      const ans = a as { seats?: unknown; at?: unknown } | null;
      if (!ans || !Array.isArray(ans.seats) || !ans.seats.every(isSeat) || typeof ans.at !== 'number') continue;
      by[key] = { seats: ans.seats as number[], at: ans.at };
    }
    out.days[date] = { exerciseId: r.exerciseId, by };
  }
  return out;
}

/** 兩份合併：同一天同一個帳號留比較早的那一筆；同一天題號不同（不該發生）→ 留 `a` 的。 */
export function mergeWebAnswers(a: WebAnswersSnapshot, b: WebAnswersSnapshot): WebAnswersSnapshot {
  const out: WebAnswersSnapshot = { version: 1, days: {} };
  for (const date of new Set([...Object.keys(a.days), ...Object.keys(b.days)])) {
    const x = a.days[date];
    const y = b.days[date];
    if (!x || !y || x.exerciseId !== y.exerciseId) {
      const keep = x ?? y;
      out.days[date] = { exerciseId: keep.exerciseId, by: { ...keep.by } };
      continue;
    }
    const by: Record<string, WebAnswer> = { ...y.by };
    for (const [key, ans] of Object.entries(x.by)) {
      const other = by[key];
      if (!other || ans.at <= other.at) by[key] = ans;
    }
    out.days[date] = { exerciseId: x.exerciseId, by };
  }
  return out;
}

/** 只留 `today` 往前 WEB_ANSWERS_KEEP_DAYS 天（含今天）。 */
export function pruneWebAnswers(snap: WebAnswersSnapshot, today: string): WebAnswersSnapshot {
  const oldest = addDays(today, -(WEB_ANSWERS_KEEP_DAYS - 1));
  const days: Record<string, DayRecord> = {};
  for (const [date, rec] of Object.entries(snap.days)) if (date >= oldest) days[date] = rec;
  return { version: 1, days };
}

/** 只留最新那一天往前 WEB_ANSWERS_KEEP_DAYS 天（合併存檔時用：存檔裡舊的日子不會被救回來）。 */
export function pruneToLatest(snap: WebAnswersSnapshot): WebAnswersSnapshot {
  const dates = Object.keys(snap.days).sort();
  return dates.length ? pruneWebAnswers(snap, dates[dates.length - 1]) : snap;
}

export type SubmitResult = { ok: true; answer: WebAnswer } | { ok: false; reason: 'already'; answer: WebAnswer };

export class DailyWebAnswers {
  private snap: WebAnswersSnapshot = emptySnapshot();
  private loaded = false;
  private loading: Promise<void> | null = null;
  private lastLoadFail = -Infinity;
  /** 上次讀到存檔的時間。 */
  private lastReadAt = -Infinity;
  private dirty = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flushing: Promise<void> | null = null;
  private readonly now: () => number;
  private readonly flushDelayMs: number;

  constructor(private readonly backend: WebAnswersBackend | null, opts: { now?: () => number; flushDelayMs?: number } = {}) {
    this.now = opts.now ?? Date.now;
    this.flushDelayMs = opts.flushDelayMs ?? FLUSH_DELAY_MS;
    if (!backend) this.loaded = true;
  }

  /** 存檔讀回來了沒（沒有存檔的地方 = 一開始就算讀好）。 */
  get isLoaded(): boolean {
    return this.loaded;
  }

  /** 剛讀到存檔：記下時間；之前讀失敗的等待也不用再等。 */
  private markRead(): void {
    this.loaded = true;
    this.lastReadAt = this.now();
    this.lastLoadFail = -Infinity;
  }

  /**
   * 用之前把存檔讀回來；最多等 `waitMs`（讀不完就先用記憶體，背景繼續讀）。不丟錯。
   * `maxAgeMs`：上次讀到存檔超過這麼久就再讀一次（別台剛收的答案才看得到）；沒給 = 讀過就不再讀。
   * 只有第一次要等：讀過了就先用記憶體，重讀在背景跑（合併進來，不會蓋掉剛收的答案）。
   */
  async ready(waitMs = 4_000, maxAgeMs?: number): Promise<void> {
    if (!this.backend) return;
    if (this.loaded && (maxAgeMs === undefined || this.now() - this.lastReadAt < maxAgeMs)) return;
    if (!this.loading && this.now() - this.lastLoadFail >= LOAD_RETRY_MS) {
      const backend = this.backend;
      this.loading = backend.read().then(
        (cur) => {
          this.snap = pruneToLatest(mergeWebAnswers(this.snap, parseWebAnswers(cur?.json ?? null)));
          this.markRead();
        },
        () => {
          this.lastLoadFail = this.now();
          console.warn('[daily-web-answers] could not read the saved answers');
        },
      ).finally(() => { this.loading = null; });
    }
    const pending = this.loading;
    if (!pending || this.loaded) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([pending, new Promise<void>((resolve) => { timer = setTimeout(resolve, waitMs); })]);
    if (timer) clearTimeout(timer);
  }

  /**
   * 作答前重讀一次存檔（新舊兩台同時活著、或剛開機讀得慢時，別台已經收過這個帳號的答案）。
   * 讀到了 → true；讀不到但之前讀過 → true（照記憶體）；從來沒讀到過 → false（先別收，免得一個帳號收兩次）。不丟錯。
   */
  async sync(waitMs = 4_000): Promise<boolean> {
    if (!this.backend) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const cur = await Promise.race([
        this.backend.read(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), waitMs); }),
      ]);
      this.snap = pruneToLatest(mergeWebAnswers(this.snap, parseWebAnswers(cur?.json ?? null)));
      this.markRead();
    } catch {
      console.warn('[daily-web-answers] could not re-read the saved answers');
    } finally {
      if (timer) clearTimeout(timer);
    }
    return this.loaded;
  }

  /** 這個帳號（雜湊）這一天這一題的答案；沒答過 → null。 */
  get(date: string, exerciseId: string, key: string): WebAnswer | null {
    const rec = this.snap.days[date];
    return rec && rec.exerciseId === exerciseId ? rec.by[key] ?? null : null;
  }

  /** 作答：一個帳號一天一次（已經答過 → already，附原本的答案）。 */
  submit(date: string, exerciseId: string, key: string, seats: number[]): SubmitResult {
    const before = this.get(date, exerciseId, key);
    if (before) return { ok: false, reason: 'already', answer: before };
    const answer: WebAnswer = { seats: [...seats], at: this.now() };
    const rec = this.snap.days[date];
    // 同一天換了題目（站長改了當天的題）：那一天從新的題號重新算
    if (!rec || rec.exerciseId !== exerciseId) this.snap.days[date] = { exerciseId, by: {} };
    this.snap.days[date].by[key] = answer;
    this.snap = pruneWebAnswers(this.snap, date);
    this.dirty = true;
    this.schedule();
    return { ok: true, answer };
  }

  private schedule(delayMs = this.flushDelayMs): void {
    if (!this.backend || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, delayMs);
    this.timer.unref?.();
  }

  /** 把還沒寫的寫進存檔（關機時也叫）。不丟錯。 */
  async flush(): Promise<void> {
    if (!this.backend) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    while (this.flushing) await this.flushing;
    if (!this.dirty) return;
    const backend = this.backend;
    this.flushing = (async (): Promise<void> => {
      this.dirty = false;
      try {
        for (let i = 0; i < WRITE_TRIES; i++) {
          const cur = await backend.read();
          const merged = pruneToLatest(mergeWebAnswers(this.snap, parseWebAnswers(cur?.json ?? null)));
          const res = await backend.write(merged, cur?.version ?? null);
          if (res.ok) {
            // 寫的時候又有人作答：記憶體那幾筆也留著（下一次寫）
            this.snap = pruneToLatest(mergeWebAnswers(this.snap, merged));
            this.markRead();
            return;
          }
          if (!res.conflict) break;
        }
        this.dirty = true;
        console.warn('[daily-web-answers] could not save the answers');
      } catch {
        this.dirty = true;
        console.warn('[daily-web-answers] could not save the answers');
      }
    })().finally(() => { this.flushing = null; });
    await this.flushing;
    if (this.dirty) this.schedule(FLUSH_RETRY_MS);
  }
}

/** 試算表「伺服器暫存」分頁的 dailyWeb 那一列。 */
function liveStateBackend(): WebAnswersBackend | null {
  const store = getLiveStateStore().store;
  if (!store) return null;
  return {
    read: () => store.read('dailyWeb'),
    write: (json, expectVersion) => store.write('dailyWeb', json, expectVersion),
  };
}

let shared: DailyWebAnswers | null = null;

export function getDailyWebAnswers(): DailyWebAnswers {
  shared ??= new DailyWebAnswers(liveStateBackend());
  return shared;
}

/** 關機前：把還沒寫的寫完（沒用過就什麼都不做）。 */
export async function flushDailyWebAnswers(): Promise<void> {
  if (shared) await shared.flush();
}

/** 測試用：換掉單例（null = 下次重建）。 */
export function __setDailyWebAnswersForTests(next: DailyWebAnswers | null): void {
  shared = next;
}
