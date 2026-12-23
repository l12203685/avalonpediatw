/**
 * 試算表存檔：兩台伺服器同時寫同一列（#574 d，部署交接那幾分鐘）。
 *
 * 試算表沒有「是這一版才寫」的原子寫入：比版本、寫那一列是兩個請求。A 比完版本、B 寫了一份、A 再寫，就把 B 那一份蓋掉，
 * 而且兩邊都收到成功。這裡確認：寫完等一下再讀一次版本，被蓋掉的那一台（B）會收到 conflict，照原本的「重讀、合併、再寫」
 * 把自己的那一份補回去，最後兩份都在。假的試算表兩台共用，用閘門排出「A 比完版本 → B 寫完 → A 才寫進去」的順序。
 * 關機前最後寫的那一次也一樣：程序要等到補寫完才結束（bots/index.ts 的 shutdownBots，server 的 index.ts 收到 SIGTERM 時叫的）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shutdownBots } from '../bots';
import type { CellValue, SheetTab } from '../bots/digest/sheets';
import { initializePrivateBot } from '../bots/privateBot';
import { __setSimForTests } from '../bots/simulation';
import { SheetsSimBackend, SimPersistence, snapshotFromFile } from '../bots/simulation/persist';
import { SimEngine, type SimRequest } from '../bots/simulation/session';
import { LIVE_STATE_TAB, LiveStateStore, deriveLiveStateKey, openJson, type LiveSlot, type LiveStateSheets } from '../services/liveStateStore';
import { fixtureBankWithMid } from './fixtures/simGames';

const KEY = deriveLiveStateKey('test-jwt-secret');

interface Deferred { promise: Promise<void>; resolve: () => void }
function deferred(): Deferred {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

/** 兩台共用的假試算表：每一列一個陣列；`hold` 讓某一次寫入停在送出之後、寫進去之前。 */
class SharedSheets implements LiveStateSheets {
  rows = new Map<number, CellValue[]>();
  readRanges: string[] = [];
  /** 每個讀、寫花多久（假計時器用；0 = 馬上）。 */
  latencyMs = 0;
  /** 下一次寫入先等這個（寫入「在路上」）；`arrived` 在寫入停住時 resolve。 */
  hold: { gate: Deferred; arrived: Deferred } | null = null;

  async listTabs(): Promise<SheetTab[]> {
    return [{ sheetId: 7, title: LIVE_STATE_TAB, index: 0 }];
  }

  async addTab(): Promise<number> {
    return 7;
  }

  private async lag(): Promise<void> {
    if (this.latencyMs > 0) await new Promise<void>((r) => { setTimeout(r, this.latencyMs); });
  }

  async readValues(range: string): Promise<unknown[][]> {
    this.readRanges.push(range);
    await this.lag();
    const m = /!A(\d+):([A-Z]+)\d+$/.exec(range);
    if (!m) throw new Error(`bad range ${range}`);
    const row = this.rows.get(Number(m[1]));
    if (!row) return [];
    const width = m[2] === 'B' ? 2 : row.length;
    const cells = row.slice(0, width);
    while (cells.length && cells[cells.length - 1] === '') cells.pop();
    return cells.length ? [cells] : [];
  }

  async updateValues(range: string, values: CellValue[][]): Promise<void> {
    const m = /!A(\d+):/.exec(range);
    if (!m) throw new Error(`bad range ${range}`);
    await this.lag();
    const hold = this.hold;
    if (hold) {
      this.hold = null;
      hold.arrived.resolve();
      await hold.gate.promise;
    }
    this.rows.set(Number(m[1]), [...values[0]]);
  }
}

/** 一台伺服器：`sleep` 可以換成等閘門（看不到別台的時候先停住）。 */
function server(sheets: SharedSheets, sleep?: (ms: number) => Promise<void>, sleeps: number[] = []): LiveStateStore {
  return new LiveStateStore(sheets, KEY, {
    settleMs: 4_000,
    sleep: async (ms) => {
      sleeps.push(ms);
      if (sleep) await sleep(ms);
    },
  });
}

/** 呼叫端（webAnswers、模擬瓦存檔）的寫法：讀、併進自己的、照讀到的版本寫，衝突就重來。 */
async function addItem(store: LiveStateStore, slot: LiveSlot, item: string, firstRead?: { json: unknown; version: string } | null): Promise<number> {
  let cur = firstRead === undefined ? await store.read(slot) : firstRead;
  for (let tries = 1; tries <= 5; tries++) {
    const items = new Set<string>(((cur?.json as { items?: string[] } | undefined)?.items) ?? []);
    items.add(item);
    const res = await store.write(slot, { items: [...items].sort() }, cur?.version ?? null);
    if (res.ok) return tries;
    if (!res.conflict) throw new Error('rejected');
    cur = await store.read(slot);
  }
  throw new Error('gave up');
}

describe('LiveStateStore: two servers writing the same row at once (#574 d)', () => {
  it('A checked the version before B wrote, then A lands on top of B: B finds out and merges its answer back', async () => {
    const sheets = new SharedSheets();
    await addItem(server(sheets), 'sim', 'x');
    const base = await server(sheets).read('sim');

    // A：讀到 base、寫入送出去了但還沒寫進去。
    const aWrite = { gate: deferred(), arrived: deferred() };
    sheets.hold = aWrite;
    const a = server(sheets);
    const aDone = addItem(a, 'sim', 'a', base);
    await aWrite.arrived.promise;

    // B：也是照 base（A 還沒寫進去）寫完，等一下再看一次版本——先停在等的那一步。
    const bWaiting = deferred();
    const bRelease = deferred();
    const b = server(sheets, async () => { bWaiting.resolve(); await bRelease.promise; });
    const bDone = addItem(b, 'sim', 'b', base);
    await Promise.race([bWaiting.promise, bDone]);

    // A 的寫入這時才寫進去（蓋掉 B 那一份）。
    aWrite.gate.resolve();
    expect(await aDone).toBe(1);
    bRelease.resolve();
    // B 發現被蓋掉（第一次不算成功），重讀、合併、再寫。
    expect(await bDone).toBe(2);
    expect((await server(sheets).read('sim'))?.json).toEqual({ items: ['a', 'b', 'x'] });
  });

  it('a write nobody overwrote is ok after one short wait; the check reads only the version cells, not the whole row', async () => {
    const sheets = new SharedSheets();
    const sleeps: number[] = [];
    const store = server(sheets, undefined, sleeps);
    const first = await store.write('dailyWeb', { n: 1 }, null);
    expect(first.ok).toBe(true);
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThanOrEqual(4_000);
    expect(sheets.readRanges.every((r) => r.endsWith(':B4'))).toBe(true);
    expect((await store.read('dailyWeb'))?.json).toEqual({ n: 1 });
  });

  it('clearing a row and the unconditional rooms save do not wait (nothing of ours can be lost there)', async () => {
    const sheets = new SharedSheets();
    const sleeps: number[] = [];
    const store = server(sheets, undefined, sleeps);
    const saved = await store.write('rooms', { r: 1 });
    expect(saved.ok).toBe(true);
    expect((await store.write('rooms', null, saved.ok ? saved.version : null)).ok).toBe(true);
    expect(sleeps).toEqual([]);
    expect(await store.read('rooms')).toBeNull();
  });

  it('another server writing on top of our version while we wait is not a conflict (no ping-pong between two busy servers)', async () => {
    const sheets = new SharedSheets();
    const b = server(sheets);
    const aWaiting = deferred();
    const aRelease = deferred();
    const a = server(sheets, async () => { aWaiting.resolve(); await aRelease.promise; });
    const aDone = a.write('sim', { items: ['a'] }, null);
    await Promise.race([aWaiting.promise, aDone]);
    // B 讀到 A 這一版、照它接著寫（正常的接力），A 還在等。
    const seen = await b.read('sim');
    expect((await b.write('sim', { items: ['a', 'b'] }, seen?.version ?? null)).ok).toBe(true);
    aRelease.resolve();
    expect((await aDone).ok).toBe(true);
    // 版本那一格記著前面幾版，最多 8 個。
    let v = (await b.read('sim'))?.version ?? null;
    for (let i = 0; i < 10; i++) {
      const r = await b.write('sim', { n: i }, v);
      v = r.ok ? r.version : null;
    }
    expect(v?.split(':')).toHaveLength(8);
  });

  it('the wait is capped (shutdown has 25 s)', async () => {
    const sheets = new SharedSheets();
    const sleeps: number[] = [];
    const store = new LiveStateStore(sheets, KEY, { settleMs: 60_000, sleep: async (ms) => { sleeps.push(ms); } });
    expect((await store.write('sim', { n: 1 }, null)).ok).toBe(true);
    expect(sleeps).toEqual([8_000]);
  });

  it('a stale version is still refused before writing (old behaviour)', async () => {
    const sheets = new SharedSheets();
    const store = server(sheets);
    await store.write('sim', { n: 1 }, null);
    expect(await store.write('sim', { n: 2 }, 'stale')).toEqual({ ok: false, conflict: true });
    expect((await store.read('sim'))?.json).toEqual({ n: 1 });
  });
});

describe('關機：shutdownBots 等到存檔寫完才讓程序結束（#574）', () => {
  const BANK = fixtureBankWithMid();
  const OLD_USER: SimRequest = { platform: 'line', chatId: 'U-old', userId: 'U-old' };
  const NEW_USER: SimRequest = { platform: 'line', chatId: 'U-new', userId: 'U-new' };

  /** 一台真的伺服器：引擎＋存檔＋試算表（等待的秒數是正式機那一組）；計時器寫入關掉，只看關機那一次。 */
  function simServer(sheets: SharedSheets): { engine: SimEngine; persistence: SimPersistence } {
    const persistence = new SimPersistence({
      backend: new SheetsSimBackend(new LiveStateStore(sheets, KEY)),
      debounceMs: 3_600_000,
      firstDelayMs: 3_600_000,
      catchUpDelaysMs: [],
      handoverMs: 0,
      logger: { info: () => undefined, warn: () => undefined },
    });
    return { engine: new SimEngine({ bank: async () => BANK, random: () => () => 0, persistence }), persistence };
  }
  const say = async (engine: SimEngine, text: string, req: SimRequest): Promise<void> => { (await engine.handleText(text, req))?.commit(); };
  /** 讓假的時間往前走，直到這件事做完。 */
  async function run<T>(p: Promise<T>): Promise<T> {
    let done = false;
    const mark = (): void => { done = true; };
    void p.then(mark, mark);
    for (let i = 0; i < 200 && !done; i++) await vi.advanceTimersByTimeAsync(500);
    return p;
  }
  /** 試算表上現在的內容（sim 那一列）：每一題的題號和派過的隊。 */
  function saved(sheets: SharedSheets): string[] {
    const got = snapshotFromFile(openJson((sheets.rows.get(3) ?? []).slice(4).join(''), KEY));
    if (got === 'version') throw new Error('bad file');
    return got.snapshot.sessions.map((s) => `${s.exerciseId}:${[...s.answers.values()].flat().map((a) => a.team.join('')).join(',')}`).sort();
  }

  /** 站長自用 bot 換成假的（沒給權杖 → 不下載，直接用 fallback），只看它的收尾。 */
  async function privateBot(flush: () => Promise<void>): Promise<void> {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await initializePrivateBot(
      { PEARL_LINE_CHANNEL_ACCESS_TOKEN: 'a', PEARL_LINE_CHANNEL_SECRET: 'b', PEARL_LINE_GROUP_ID: 'c', PEARL_LOG_SHEET_ID: 'd' },
      { fallback: { HOST_API: 1, initialize: () => undefined, start: () => undefined, flush, status: () => ({}), handleWebhook: async () => false } },
    );
  }

  beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2026, 11, 23, 0, 0) }); });
  afterEach(async () => {
    __setSimForTests({ engine: null, persistence: null });
    await initializePrivateBot({});
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('the process stays up until the overwritten answer is merged and written again (each request takes 1 s)', async () => {
    const sheets = new SharedSheets();
    sheets.latencyMs = 1_000;
    const old = simServer(sheets);
    await run(old.persistence.restore());
    await say(old.engine, '/模擬 W0000-4', OLD_USER);
    await run(old.persistence.flush());
    const fresh = simServer(sheets);
    await run(fresh.persistence.restore());

    // 新的那台：比完版本、寫入送出去了但還沒寫進去。
    const freshWrite = { gate: deferred(), arrived: deferred() };
    sheets.hold = freshWrite;
    await say(fresh.engine, '/模擬 W0001-4', NEW_USER);
    const freshDone = fresh.persistence.flush();
    await run(freshWrite.arrived.promise);

    // 舊的那台：剛收到一個作答就要關機。它寫進去之後，新的那台的寫入才蓋上來。
    await say(old.engine, '/派 469', OLD_USER);
    __setSimForTests({ engine: old.engine, persistence: old.persistence });
    const sigterm = Date.now();
    const atExit = shutdownBots().then(() => ({ rows: saved(sheets), tookMs: Date.now() - sigterm }));
    await vi.advanceTimersByTimeAsync(3_000);
    freshWrite.gate.resolve();

    // 程序結束的那一刻，試算表上兩台的都在；是真的補寫完、確認過才結束，不是等到上限（22 秒）。
    const exit = await run(atExit);
    expect(exit.rows).toEqual(['W0000-4:469', 'W0001-4:']);
    expect(exit.tookMs).toBeLessThan(20_000);
    expect(old.persistence.status()).toMatchObject({ conflicts: 1, writeFailures: 0, pending: false });
    await run(freshDone);
    // 新的那台看到自己那一版在後面那幾版裡，不會再蓋回去。
    expect(fresh.persistence.status()).toMatchObject({ conflicts: 0, writeFailures: 0 });
    old.persistence.stop();
    fresh.persistence.stop();
  });

  it('試算表一直不回應：等 20 秒以上才放手，趕在 index.ts 的 25 秒之前；站長自用 bot 的收尾馬上開始，不排在後面', async () => {
    const sheets = new SharedSheets();
    const old = simServer(sheets);
    await run(old.persistence.restore());
    await say(old.engine, '/模擬 W0000-4', OLD_USER);
    __setSimForTests({ engine: old.engine, persistence: old.persistence });
    sheets.hold = { gate: deferred(), arrived: deferred() };
    const sigterm = Date.now();
    let botFlushAt = Number.NaN;
    await privateBot(async () => { botFlushAt = Date.now() - sigterm; });
    const tookMs = await run(shutdownBots().then(() => Date.now() - sigterm));
    expect(botFlushAt).toBe(0);
    expect(tookMs).toBeGreaterThan(20_000);
    expect(tookMs).toBeLessThan(25_000);
  });

  it('一邊出錯，另一邊照樣做完；從不丟錯，log 只有固定文字', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const sheets = new SharedSheets();
    const old = simServer(sheets);
    await run(old.persistence.restore());
    await say(old.engine, '/模擬 W0000-4', OLD_USER);
    await say(old.engine, '/派 469', OLD_USER);
    __setSimForTests({ engine: old.engine, persistence: old.persistence });
    await privateBot(async () => { throw new Error('private'); });
    await run(shutdownBots());
    expect(saved(sheets)).toEqual(['W0000-4:469']);
    expect(warn).not.toHaveBeenCalled();

    __setSimForTests({ persistence: { stop: () => { throw new Error('private'); } } as unknown as SimPersistence });
    let botFlushed = false;
    await privateBot(async () => { await new Promise<void>((r) => { setTimeout(r, 3_000); }); botFlushed = true; });
    await run(shutdownBots());
    expect(botFlushed).toBe(true);
    expect(warn.mock.calls).toEqual([['[sim] flushing open exercises at shutdown failed']]);
  });
});
