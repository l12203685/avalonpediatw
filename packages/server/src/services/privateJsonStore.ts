/**
 * private repo 上一個 JSON 檔在記憶體裡的那一份：每日小觀念、AI騎士 認領與調整、頭貼、重玩測驗、出題學思考共用（#556）。
 * 各個 store 只管自己的內容；什麼時候讀、什麼時候寫、失敗了怎麼辦都在這裡：
 *
 *   - 還沒讀到檔案＝「現在不能用」，不是「空的」：ready() 回 false，這段時間不收改動、也不寫檔。
 *     過一會兒自己再讀；有人要用時，離上次失敗滿 30 秒也再讀一次。
 *   - 換版時新的一台先起來，舊的一台大約 60 秒後才收到 SIGTERM、最多再寫 25 秒（docs/RENDER_FREE_DEPLOY.md）。
 *     所以讀到以後 90 秒、5 分鐘各再讀一次，檔案變了就合併進來。
 *   - 改動排隊寫回。別人先寫了（版本對不上）→ 重讀、合併、再寫。寫不進去 → 留著，30 秒後再試
 *     （每次加倍，最久 5 分鐘一次），關機前再寫一次。
 */

/** 整份讀、整份寫的存檔位置。load：還沒有檔案 → null，讀不到 → 丟錯。save：檔案被別人改過 → conflict。 */
export interface JsonStateBackend<S> {
  readonly name: string;
  load(): Promise<{ state: S; version: string | null } | null>;
  save(state: S, version: string | null): Promise<{ ok: true; version: string | null } | { ok: false; conflict: boolean }>;
}

export interface StoreLogger {
  warn: (m: string) => void;
  info?: (m: string) => void;
}

const REREAD_AFTER_MS = [90_000, 5 * 60_000];
const RETRY_MIN_MS = 30_000;
const RETRY_MAX_MS = 5 * 60_000;

/** 不會拖住程序的計時器。 */
function later(ms: number, fn: () => void): NodeJS.Timeout {
  return setTimeout(fn, ms).unref();
}

const stores = new Set<Pick<PrivateJsonStore<unknown>, 'flushNow' | 'health'>>();

/** 關機前：每個檔案把還沒存到的再寫一次。最多等多久由呼叫的人管（src/index.ts：25 秒）。 */
export async function flushPrivateStores(): Promise<void> {
  await Promise.all([...stores].map((s) => s.flushNow()));
}

/** /health → stores，只有數字：現在有幾個檔案讀不到、幾個有還沒存到的改動；後兩個是開機以來失敗幾次。 */
export function privateStoresHealth(): Record<'total' | 'unreadable' | 'unsaved' | 'readFailures' | 'saveFailures', number> {
  const out = { total: stores.size, unreadable: 0, unsaved: 0, readFailures: 0, saveFailures: 0 };
  for (const s of stores) {
    const h = s.health();
    if (h.unreadable) out.unreadable += 1;
    if (h.unsaved) out.unsaved += 1;
    out.readFailures += h.readFailures;
    out.saveFailures += h.saveFailures;
  }
  return out;
}

export abstract class PrivateJsonStore<S> {
  /** 讀到過檔案（或確認還沒有檔案）。 */
  protected loaded = false;
  private version: string | null = null;
  private loading: Promise<boolean> | null = null;
  private readFailedAt: number | null = null;
  /** 讀到以後，讀寫都在這裡排隊，一次只做一件。 */
  private queue: Promise<unknown> = Promise.resolve();
  /** 每次改動 +1；savedGen＝最後一次存成功時已包含到第幾次改動。 */
  private gen = 0;
  private savedGen = 0;
  /** 跟檔案合併過幾次。 */
  private merges = 0;
  private retries = 0;
  private retryTimer: NodeJS.Timeout | undefined;
  private readFailures = 0;
  private saveFailures = 0;

  protected constructor(
    readonly backend: JsonStateBackend<S>,
    protected state: S,
    private readonly merge: (fresh: S, mine: S) => S,
    protected readonly logger: StoreLogger,
  ) {
    stores.add(this);
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  /** 讀到了沒；沒讀過就讀一次（同時來的等同一個）。不會丟錯。 */
  ready(): Promise<boolean> {
    // 上一次讀不到：過一段時間才再讀，不是每個請求都等一次逾時。
    if (this.readFailedAt !== null && Date.now() - this.readFailedAt >= RETRY_MIN_MS) this.loading = null;
    this.loading ??= this.firstRead();
    return this.loading;
  }

  private async firstRead(): Promise<boolean> {
    this.readFailedAt = null;
    if (!(await this.read())) {
      this.readFailedAt = Date.now();
      this.retryLater();
      return false;
    }
    this.loaded = true;
    this.recovered();
    for (const ms of REREAD_AFTER_MS) later(ms, () => { void this.enqueue(() => this.read()); });
    await this.onLoaded();
    return true;
  }

  /** 第一次讀到以後做一次（ready() 會等它；自己接住錯誤）。 */
  protected async onLoaded(): Promise<void> { /* 預設沒有要做的 */ }

  /** 讀檔案、合併進記憶體。 */
  private async read(): Promise<boolean> {
    try {
      await this.pull();
      return true;
    } catch (err) {
      this.readFailures += 1;
      this.warn('reading', err);
      return false;
    }
  }

  private async pull(): Promise<void> {
    const fresh = await this.backend.load();
    // 一律合併、不直接換掉：記憶體裡可能有還沒存的改動，GitHub 也可能短暫回舊的一份。
    if (fresh && (fresh.version === null || fresh.version !== this.version)) {
      this.state = this.merge(fresh.state, this.state);
      this.merges += 1;
    }
    this.version = fresh?.version ?? null;
  }

  /**
   * 改狀態並排隊寫回；resolve 成 true＝存到了，false＝這次沒存到（留在記憶體，之後會再試）。
   * `onNotSaved`：沒存到、也還沒跟檔案合併過時，在下一輪存檔之前把這次改動收回（合併可能已經因為它改了別的東西，收不乾淨）。
   * 收回以後照樣再試一次：逾時的那次可能其實寫進去了，再寫一次會撞到、合併，兩邊才一致。
   */
  protected mutate(fn: (s: S) => void, onNotSaved?: (s: S) => void): Promise<boolean> {
    if (!this.loaded) throw new Error(`${this.backend.name} store not read yet`);
    fn(this.state);
    const mine = ++this.gen;
    const mergesBefore = this.merges;
    return this.enqueue(async () => {
      await this.flush();
      const ok = this.savedGen >= mine;
      if (!ok && this.merges === mergesBefore) onNotSaved?.(this.state);
      return ok;
    });
  }

  /** 等排隊中的寫完；還有沒存到的就再寫一次。 */
  async flushNow(): Promise<void> {
    await this.enqueue(() => this.flush());
  }

  health(): { unreadable: boolean; unsaved: boolean; readFailures: number; saveFailures: number } {
    return {
      unreadable: !this.loaded && this.readFailures > 0,
      unsaved: this.savedGen !== this.gen,
      readFailures: this.readFailures,
      saveFailures: this.saveFailures,
    };
  }

  private async flush(): Promise<void> {
    if (this.savedGen === this.gen) return;
    let why: unknown = 'refused';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // backend.save 一開始就把 state 序列化，所以這輪存的是到 gen 為止的改動。
        const gen = this.gen;
        const res = await this.backend.save(this.state, this.version);
        if (res.ok) {
          this.version = res.version;
          this.savedGen = gen;
          this.recovered();
          return;
        }
        if (!res.conflict) break;
        await this.pull();
      } catch (err) {
        why = err;
        break;
      }
    }
    this.saveFailures += 1;
    this.warn('saving', why);
    this.retryLater();
  }

  /** 讀到或存到了：排著的重試作廢，下次失敗又從 30 秒算起。 */
  private recovered(): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.retries = 0;
  }

  private retryLater(): void {
    if (this.retryTimer) return;
    this.retryTimer = later(Math.min(RETRY_MIN_MS * 2 ** this.retries, RETRY_MAX_MS), () => {
      this.retryTimer = undefined;
      if (this.loaded) void this.flushNow();
      else if (this.readFailedAt !== null) this.loading = this.firstRead(); // null＝有人正在讀，讀不到會自己再排
    });
    this.retries += 1;
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private warn(what: string, why: unknown): void {
    this.logger.warn(`${what} ${this.backend.name} file failed (${why instanceof Error ? why.message.slice(0, 80) : String(why)})`);
  }
}
