/**
 * 試算表存檔：兩台伺服器同時寫同一列（#574 d，部署交接那幾分鐘）。
 *
 * 試算表沒有「是這一版才寫」的原子寫入：比版本、寫那一列是兩個請求。A 比完版本、B 寫了一份、A 再寫，就把 B 那一份蓋掉，
 * 而且兩邊都收到成功。這裡確認：寫完等一下再讀一次版本，被蓋掉的那一台（B）會收到 conflict，照原本的「重讀、合併、再寫」
 * 把自己的那一份補回去，最後兩份都在。假的試算表兩台共用，用閘門排出「A 比完版本 → B 寫完 → A 才寫進去」的順序。
 */
import { describe, expect, it } from 'vitest';
import type { CellValue, SheetTab } from '../bots/digest/sheets';
import { LIVE_STATE_TAB, LiveStateStore, deriveLiveStateKey, type LiveSlot, type LiveStateSheets } from '../services/liveStateStore';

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
  /** 下一次寫入先等這個（寫入「在路上」）；`arrived` 在寫入停住時 resolve。 */
  hold: { gate: Deferred; arrived: Deferred } | null = null;

  async listTabs(): Promise<SheetTab[]> {
    return [{ sheetId: 7, title: LIVE_STATE_TAB, index: 0 }];
  }

  async addTab(): Promise<number> {
    return 7;
  }

  async readValues(range: string): Promise<unknown[][]> {
    this.readRanges.push(range);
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
