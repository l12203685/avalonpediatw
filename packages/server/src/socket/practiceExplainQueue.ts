/**
 * 練習局的理由排在空檔算（站長的伺服器只有 0.1 CPU：理由要重算引擎、白話還要「拿掉一件事重算」，
 * 9 隻機器人一輪投票當場算會卡住對局）。
 *
 * - 平常：一次只做一小段（一次後驗，或最後補欄位），房間輪流做，中間讓出給計時器和連線；
 * - 要用到某一房的理由之前（局後回顧、存檔、回報）：`flush` 把那一房的補完，也是分段做、每一段讓出一次，
 *   同一房同時有好幾個地方要等，共用同一個等待；
 * - 不能等的地方（伺服器更新前拍照）：`flushSync` 只在給定的時間內做，做不完的回報剩幾筆；
 * - 一房排太多（正常一局遠遠不到）：最舊的那筆當場算掉，排隊的筆數不會一直長。
 */

/** 排在空檔算的理由：一次走 `steps` 的一步，走完再 `run`（算完直接補進已經記下的那一筆）。 */
export interface PracticeExplainJob {
  roomId: string;
  steps: Iterator<void>;
  run: () => void;
}

export interface PracticeExplainQueueOptions {
  /** 排下一段（預設 setImmediate）。 */
  schedule?: (fn: () => void) => void;
  /** 毫秒時鐘（預設 performance.now）。 */
  now?: () => number;
  /** 一房最多排幾筆（正常一局的機器人決策大約 300 筆以內）。 */
  maxPerRoom?: number;
  /** `flush` 每一段最多連續做多久才讓出（毫秒）。 */
  sliceMs?: number;
  onError?: (err: unknown) => void;
}

/** 一房正常一局用不到這麼多（25 次派隊 × 11 筆 + 任務牌 + 湖 + 刺殺 ≈ 310）。 */
export const PRACTICE_EXPLAIN_MAX_PER_ROOM = 400;
/** `flush` 每一段最多連續做 15 毫秒。 */
export const PRACTICE_EXPLAIN_SLICE_MS = 15;

const defaultNow = (): number => performance.now();
const defaultSchedule = (fn: () => void): void => { setImmediate(fn); };

export class PracticeExplainQueue {
  private readonly rooms = new Map<string, PracticeExplainJob[]>();
  /** 空檔輪到哪一房（Map 的順序輪流）。 */
  private cursor: string | null = null;
  private scheduled = false;
  private detachedSeq = 0;
  private readonly flushing = new Map<string, Promise<void>>();
  private readonly schedule: (fn: () => void) => void;
  private readonly now: () => number;
  private readonly maxPerRoom: number;
  private readonly sliceMs: number;
  private readonly onError: (err: unknown) => void;
  /** 量測用：單一段（一次後驗或一次補欄位）最長花多久（毫秒）。 */
  longestUnitMs = 0;

  constructor(opts: PracticeExplainQueueOptions = {}) {
    this.schedule = opts.schedule ?? defaultSchedule;
    this.now = opts.now ?? defaultNow;
    this.maxPerRoom = Math.max(1, opts.maxPerRoom ?? PRACTICE_EXPLAIN_MAX_PER_ROOM);
    this.sliceMs = Math.max(0, opts.sliceMs ?? PRACTICE_EXPLAIN_SLICE_MS);
    this.onError = opts.onError ?? ((err): void => {
      // eslint-disable-next-line no-console
      console.warn('[practice] deferred explanation failed:', err instanceof Error ? err.message : 'unknown');
    });
  }

  /** 排一筆；一房超過上限就把那一房最舊的當場算掉。 */
  push(job: PracticeExplainJob): void {
    let list = this.rooms.get(job.roomId);
    if (!list) {
      list = [];
      this.rooms.set(job.roomId, list);
    }
    list.push(job);
    while (list.length > this.maxPerRoom) {
      const oldest = list.shift()!;
      this.finish(oldest);
    }
    this.kick();
  }

  /** 這一房還有幾筆沒算（不給 roomId = 全部）。 */
  pending(roomId?: string): number {
    if (roomId !== undefined) return this.rooms.get(roomId)?.length ?? 0;
    let n = 0;
    for (const list of this.rooms.values()) n += list.length;
    return n;
  }

  /** 這一房正在 `flush`（有人在等它的理由）。 */
  isFlushing(roomId: string): boolean {
    return this.flushing.has(roomId);
  }

  /**
   * 這一房的理由補完（分段做、每一段讓出一次）。同一房同時好幾個人等 → 同一個 Promise。從不丟錯。
   * 等的時候又排進來的也一起補完。
   */
  flush(roomId: string): Promise<void> {
    if (!this.rooms.has(roomId)) return this.flushing.get(roomId) ?? Promise.resolve();
    const running = this.flushing.get(roomId);
    if (running) return running;
    const p = new Promise<void>((resolve) => {
      const slice = (): void => {
        const start = this.now();
        while (this.rooms.has(roomId)) {
          this.unit(roomId);
          if (this.now() - start >= this.sliceMs) break;
        }
        if (this.rooms.has(roomId)) {
          this.schedule(slice);
          return;
        }
        this.flushing.delete(roomId);
        resolve();
      };
      this.schedule(slice);
    });
    this.flushing.set(roomId, p);
    return p;
  }

  /** 全部房間補完，最多等到 `budgetMs` 毫秒（關機前）。回還剩幾筆。 */
  async drainAll(budgetMs: number): Promise<number> {
    const deadline = this.now() + budgetMs;
    const ids = [...this.rooms.keys()];
    const all = Promise.all(ids.map((id) => this.flush(id))).then(() => undefined);
    await new Promise<void>((resolve) => {
      let done = false;
      void all.then(() => { if (!done) { done = true; resolve(); } });
      const check = (): void => {
        if (done) return;
        if (this.now() >= deadline) { done = true; resolve(); return; }
        setTimeout(check, 20).unref?.();
      };
      check();
    });
    return this.pending();
  }

  /**
   * 不能等的地方（伺服器更新前拍照）：這一房在 `budgetMs` 內能算多少算多少（只有最後那一段可能超過）。回還剩幾筆（留在佇列裡）。
   */
  flushSync(roomId: string, budgetMs: number): number {
    const start = this.now();
    while (this.rooms.has(roomId) && this.now() - start < budgetMs) this.unit(roomId);
    return this.pending(roomId);
  }

  /** 這一房剩下的拿出來（呼叫端自己處理）；正在 flush 的不拿。 */
  take(roomId: string): PracticeExplainJob[] {
    if (this.flushing.has(roomId)) return [];
    const list = this.rooms.get(roomId) ?? [];
    this.rooms.delete(roomId);
    return list;
  }

  /** 房間清掉：剩下的沒有人會看了，丟掉。有人正在等這一房（flush）就不丟，讓它算完。 */
  drop(roomId: string): void {
    if (this.flushing.has(roomId)) return;
    this.rooms.delete(roomId);
  }

  /** 拿出來的那幾筆照樣分段算完（存「未完成」用；房間可能已經清掉了）。從不丟錯。 */
  runDetached(jobs: readonly PracticeExplainJob[]): Promise<void> {
    if (jobs.length === 0) return Promise.resolve();
    this.detachedSeq += 1;
    const key = `\u0000detached:${this.detachedSeq}`;
    const list = jobs.map((j) => ({ ...j, roomId: key }));
    this.rooms.set(key, list);
    return this.flush(key);
  }

  /** 做一段：走 head 那一筆的一步；走完（或出錯）就補欄位、拿掉。 */
  private unit(roomId: string): void {
    const list = this.rooms.get(roomId);
    if (!list || list.length === 0) {
      this.rooms.delete(roomId);
      return;
    }
    const job = list[0];
    const t0 = this.now();
    let more: boolean;
    try {
      more = job.steps.next().done !== true;
    } catch {
      more = false;
    }
    if (!more) {
      list.shift();
      this.finish(job);
      if (list.length === 0) this.rooms.delete(roomId);
    }
    const dt = this.now() - t0;
    if (dt > this.longestUnitMs) this.longestUnitMs = dt;
  }

  private finish(job: PracticeExplainJob): void {
    try {
      job.run();
    } catch (err) {
      this.onError(err);
    }
  }

  /** 空檔：輪流每房做一段。 */
  private kick(): void {
    if (this.scheduled || this.rooms.size === 0) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      const id = this.nextRoom();
      if (id !== null) this.unit(id);
      this.kick();
    });
  }

  private nextRoom(): string | null {
    const ids = [...this.rooms.keys()];
    if (ids.length === 0) return null;
    const at = this.cursor === null ? -1 : ids.indexOf(this.cursor);
    const id = ids[(at + 1) % ids.length] ?? ids[0];
    this.cursor = id;
    return id;
  }
}
