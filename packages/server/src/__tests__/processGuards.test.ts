/**
 * 程序層的保護（services/processGuards.ts，2026-12-09）：漏接的 promise 錯誤記一行、算一次，程序照常跑。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { EventEmitter } from 'events';
import {
  getProcessGuardStatus,
  installProcessGuards,
  noteUnhandledRejection,
  resetProcessGuardsForTest,
} from '../services/processGuards';

afterEach(() => resetProcessGuardsForTest());

describe('processGuards', () => {
  it('漏接的錯誤：記名稱、訊息、堆疊前幾行，算一次；/health 只帶名稱和時間', () => {
    resetProcessGuardsForTest();
    const lines: string[] = [];
    const err = new TypeError("Cannot read properties of undefined (reading 'x')");
    noteUnhandledRejection(err, (l) => lines.push(l), 1234);
    expect(lines[0]).toBe("[process] unhandledRejection #1 (kept running): TypeError: Cannot read properties of undefined (reading 'x')");
    expect(lines[1]).toMatch(/^\s+at /);
    expect(lines[1].split('\n').length).toBeLessThanOrEqual(8);
    const st = getProcessGuardStatus();
    expect(st).toMatchObject({ unhandledRejections: 1, lastUnhandledAt: 1234, lastUnhandledName: 'TypeError' });
    expect(JSON.stringify(st)).not.toContain('Cannot read');
  });

  it('不是 Error（字串、物件）：只記型別，不印內容', () => {
    resetProcessGuardsForTest();
    const lines: string[] = [];
    noteUnhandledRejection('玩家說的話', (l) => lines.push(l));
    noteUnhandledRejection({ secret: 'x' }, (l) => lines.push(l));
    expect(lines).toEqual([
      '[process] unhandledRejection #1 (kept running): string',
      '[process] unhandledRejection #2 (kept running): object',
    ]);
  });

  it('很多次之後只偶爾印（前 20 次每次印，之後每 100 次）', () => {
    resetProcessGuardsForTest();
    const lines: string[] = [];
    for (let i = 0; i < 250; i += 1) noteUnhandledRejection('x', (l) => lines.push(l));
    expect(lines).toHaveLength(22); // 1..20、100、200
    expect(getProcessGuardStatus().unhandledRejections).toBe(250);
  });

  it('installProcessGuards：掛上 unhandledRejection（只掛一次），事件來了就記', () => {
    resetProcessGuardsForTest();
    const fake = new EventEmitter();
    installProcessGuards(fake as unknown as NodeJS.Process);
    installProcessGuards(fake as unknown as NodeJS.Process);
    expect(fake.listenerCount('unhandledRejection')).toBe(1);
    expect(fake.listenerCount('uncaughtException')).toBe(0);
    const orig = console.error;
    console.error = (): void => undefined;
    try {
      fake.emit('unhandledRejection', new RangeError('boom'), Promise.resolve());
    } finally {
      console.error = orig;
    }
    expect(getProcessGuardStatus()).toMatchObject({ unhandledRejections: 1, lastUnhandledName: 'RangeError' });
  });
});
