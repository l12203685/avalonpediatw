import { describe, expect, it } from 'vitest';
import { PracticeExplainQueue, type PracticeExplainJob } from '../socket/practiceExplainQueue';

/** 一筆：`steps` 步，每一步記一次；走完 run 把 done 設 true。 */
function job(roomId: string, steps: number, log: string[], tag: string): PracticeExplainJob & { done: () => boolean } {
  let done = false;
  function* gen(): Generator<void, void, void> {
    for (let i = 0; i < steps; i++) {
      log.push(`${tag}.${i}`);
      yield;
    }
  }
  return { roomId, steps: gen(), run: () => { done = true; log.push(`${tag}!`); }, done: () => done };
}

/** 手動排程：拿到的 callback 先收著，tick() 一次跑一個。 */
function manual(): { schedule: (fn: () => void) => void; tick: () => boolean; size: () => number } {
  const q: Array<() => void> = [];
  return {
    schedule: (fn): void => { q.push(fn); },
    tick: (): boolean => { const fn = q.shift(); if (!fn) return false; fn(); return true; },
    size: (): number => q.length,
  };
}

describe('PracticeExplainQueue', () => {
  it('空檔一次只做一段，房間輪流', () => {
    const m = manual();
    const log: string[] = [];
    const q = new PracticeExplainQueue({ schedule: m.schedule });
    q.push(job('A', 2, log, 'a'));
    q.push(job('B', 1, log, 'b'));
    expect(m.size()).toBe(1); // 只排一個 callback（合併）
    m.tick();
    m.tick();
    expect(log).toEqual(['a.0', 'b.0']);
    while (m.tick());
    expect(log).toEqual(['a.0', 'b.0', 'a.1', 'b!', 'a!']);
    expect(q.pending()).toBe(0);
  });

  it('flush 分段做、每一段讓出；同一房同時等的人共用一個 Promise', async () => {
    let clock = 0;
    const m = manual();
    const log: string[] = [];
    // 每一步 10ms；一段最多 15ms → 每一段做兩步就讓出。
    const q = new PracticeExplainQueue({ schedule: m.schedule, now: () => clock, sliceMs: 15 });
    const j = job('A', 5, log, 'a');
    const steps = j.steps;
    j.steps = { next: () => { clock += 10; return steps.next(); } } as Iterator<void>;
    q.push(j);
    const p1 = q.flush('A');
    const p2 = q.flush('A');
    expect(p1).toBe(p2);
    expect(q.isFlushing('A')).toBe(true);
    let resolved = false;
    void p1.then(() => { resolved = true; });
    let slices = 0;
    while (!resolved && m.tick()) {
      slices += 1;
      await Promise.resolve();
    }
    await p1;
    expect(j.done()).toBe(true);
    expect(q.pending('A')).toBe(0);
    expect(q.isFlushing('A')).toBe(false);
    expect(slices).toBeGreaterThan(2);
  });

  it('沒有排隊的房間 flush 立刻好', async () => {
    const q = new PracticeExplainQueue({ schedule: () => { throw new Error('不該排'); } });
    await q.flush('none');
  });

  it('flushSync 只在時間內做，剩下的留著', () => {
    let clock = 0;
    const log: string[] = [];
    const q = new PracticeExplainQueue({ schedule: () => undefined, now: () => clock });
    for (let i = 0; i < 5; i++) {
      const j = job('A', 1, log, `j${i}`);
      const steps = j.steps;
      j.steps = { next: () => { clock += 10; return steps.next(); } } as Iterator<void>;
      q.push(j);
    }
    // 每筆兩段（一步 + 走完補欄位，第二段也 +10ms）→ 30ms 內做完一筆半
    const left = q.flushSync('A', 30);
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(5);
    expect(q.flushSync('A', Infinity)).toBe(0);
    expect(log.filter((x) => x.endsWith('!'))).toHaveLength(5);
  });

  it('一房超過上限：最舊的當場算掉，不會一直長', () => {
    const log: string[] = [];
    const q = new PracticeExplainQueue({ schedule: () => undefined, maxPerRoom: 3 });
    const jobs = [0, 1, 2, 3, 4].map((i) => job('A', 2, log, `j${i}`));
    for (const j of jobs) q.push(j);
    expect(q.pending('A')).toBe(3);
    expect(jobs[0].done()).toBe(true);
    expect(jobs[1].done()).toBe(true);
    expect(jobs[2].done()).toBe(false);
  });

  it('drop 丟掉；正在 flush 的房間不丟', async () => {
    const m = manual();
    const log: string[] = [];
    const q = new PracticeExplainQueue({ schedule: m.schedule });
    q.push(job('A', 1, log, 'a'));
    q.drop('A');
    expect(q.pending('A')).toBe(0);
    const b = job('B', 1, log, 'b');
    q.push(b);
    const p = q.flush('B');
    q.drop('B');
    expect(q.take('B')).toEqual([]);
    while (m.tick());
    await p;
    expect(b.done()).toBe(true);
  });

  it('take + runDetached：房間清掉之後照樣算完', async () => {
    const m = manual();
    const log: string[] = [];
    const q = new PracticeExplainQueue({ schedule: m.schedule });
    const a = job('A', 3, log, 'a');
    q.push(a);
    const taken = q.take('A');
    expect(q.pending('A')).toBe(0);
    const p = q.runDetached(taken);
    while (m.tick());
    await p;
    expect(a.done()).toBe(true);
  });

  it('run 出錯不會卡住後面的', async () => {
    const m = manual();
    const errors: unknown[] = [];
    const q = new PracticeExplainQueue({ schedule: m.schedule, onError: (e) => errors.push(e) });
    const log: string[] = [];
    q.push({ roomId: 'A', steps: [][Symbol.iterator](), run: () => { throw new Error('x'); } });
    const ok = job('A', 0, log, 'ok');
    q.push(ok);
    const p = q.flush('A');
    while (m.tick());
    await p;
    expect(errors).toHaveLength(1);
    expect(ok.done()).toBe(true);
  });

  it('drainAll：期限到了就回，回還剩幾筆', async () => {
    const q = new PracticeExplainQueue();
    const log: string[] = [];
    const a = job('A', 3, log, 'a');
    const b = job('B', 2, log, 'b');
    q.push(a);
    q.push(b);
    expect(await q.drainAll(5000)).toBe(0);
    expect(a.done() && b.done()).toBe(true);
    // 很慢的（40 步、每步 10ms）：期限到就回，之後照樣算完
    let n = 0;
    let cDone = false;
    const slow: Iterator<void> = {
      next: (): IteratorResult<void> => {
        const end = performance.now() + 10;
        while (performance.now() < end) { /* busy */ }
        n += 1;
        return n >= 40 ? { done: true, value: undefined } : { done: false, value: undefined };
      },
    };
    q.push({ roomId: 'C', steps: slow, run: () => { cDone = true; } });
    const left = await q.drainAll(50);
    expect(left).toBe(1);
    await q.flush('C');
    expect(cDone).toBe(true);
  });

  it('drainAll 時間到：不留還在跑的迴圈、不留「有人在等」，drop／take 照樣清得掉', async () => {
    const q = new PracticeExplainQueue();
    let n = 0;
    const slow: Iterator<void> = {
      next: (): IteratorResult<void> => {
        const end = performance.now() + 5;
        while (performance.now() < end) { /* busy */ }
        n += 1;
        return { done: false, value: undefined }; // 怎樣都算不完
      },
    };
    q.push({ roomId: 'A', steps: slow, run: () => undefined });
    expect(await q.drainAll(40)).toBe(1);
    expect(q.isFlushing('A')).toBe(false);
    q.drop('A');
    expect(q.pending()).toBe(0);
    const after = n;
    for (let i = 0; i < 20; i++) await new Promise<void>((r) => { setImmediate(r); });
    expect(n).toBe(after); // 沒有被放掉的迴圈在背景繼續算
  });

  it('cancelFlush：在等的人當場放行，那個迴圈不再排下一段；剩下的留著（要丟再 drop）', async () => {
    const m = manual();
    const log: string[] = [];
    const q = new PracticeExplainQueue({ schedule: m.schedule, sliceMs: 0 });
    const a = job('A', 50, log, 'a');
    q.push(a);
    const p = q.flush('A');
    m.tick();
    let released = false;
    void p.then(() => { released = true; });
    q.cancelFlush('A');
    await p;
    expect(released).toBe(true);
    expect(q.isFlushing('A')).toBe(false);
    expect(q.pending('A')).toBe(1);
    q.drop('A');
    expect(q.pending()).toBe(0);
    const before = log.length;
    while (m.tick());
    expect(log.length).toBe(before);
    expect(a.done()).toBe(false);
  });

  it('stop：在等的都放行、佇列清空，之後排進來的也不算', async () => {
    const m = manual();
    const log: string[] = [];
    const q = new PracticeExplainQueue({ schedule: m.schedule });
    q.push(job('A', 50, log, 'a'));
    q.push(job('B', 50, log, 'b'));
    const pa = q.flush('A');
    q.stop();
    await pa;
    expect(q.pending()).toBe(0);
    expect(q.isFlushing('A')).toBe(false);
    const c = job('C', 1, log, 'c');
    q.push(c);
    await q.flush('C');
    expect(await q.drainAll(1000)).toBe(0);
    while (m.tick());
    expect(c.done()).toBe(false);
    expect(log.filter((x) => x.startsWith('c'))).toEqual([]);
  });

  it('stop 之後 runDetached：當場放行，不留沒人處理的佇列', async () => {
    const m = manual();
    const log: string[] = [];
    const q = new PracticeExplainQueue({ schedule: m.schedule });
    q.stop();
    await q.runDetached([job('A', 3, log, 'a')]);
    expect(q.pending()).toBe(0);
    expect(m.size()).toBe(0);
  });

  it('pauseIdle：空檔不再自己算（已經排好的那一段也不做），flushSync 照樣算', () => {
    const m = manual();
    const log: string[] = [];
    const q = new PracticeExplainQueue({ schedule: m.schedule });
    q.push(job('A', 3, log, 'a'));
    expect(m.size()).toBe(1);
    q.pauseIdle();
    while (m.tick());
    expect(log).toEqual([]);
    q.push(job('A', 1, log, 'a2'));
    expect(m.size()).toBe(0);
    expect(q.pending('A')).toBe(2);
    expect(q.flushSync('A', 1000)).toBe(0);
    expect(log).toEqual(['a.0', 'a.1', 'a.2', 'a!', 'a2.0', 'a2!']);
  });

  it('cancelAllFlushes：每一個 flush（含 runDetached）都放行、迴圈停掉；之後的 flush 不再開迴圈；房間佇列留給 flushSync', async () => {
    const m = manual();
    const log: string[] = [];
    const q = new PracticeExplainQueue({ schedule: m.schedule });
    q.pauseIdle();
    q.push(job('A', 50, log, 'a'));
    q.push(job('B', 50, log, 'b'));
    const pa = q.flush('A');
    const pd = q.runDetached([job('gone', 50, log, 'd')]);
    m.tick();
    m.tick();
    q.cancelAllFlushes();
    await Promise.all([pa, pd]);
    expect(q.isFlushing('A')).toBe(false);
    // 房間清掉後拿出來算的丟掉；房間的留著。
    expect(q.pending()).toBe(q.pending('A') + q.pending('B'));
    expect(q.pending('B')).toBe(1);
    const n = log.length;
    while (m.tick());
    expect(log.length).toBe(n);
    // 之後的 flush／runDetached 當場放行、不排東西。
    await q.flush('B');
    await q.runDetached([job('late', 5, log, 'l')]);
    expect(m.size()).toBe(0);
    expect(q.pending('B')).toBe(1);
    expect(log.length).toBe(n);
    // 拍照照樣算得到。
    expect(q.flushSync('B', 10_000)).toBe(0);
    expect(log).toContain('b!');
  });
});
