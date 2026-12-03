import { describe, expect, it } from 'vitest';
import { decodeConfig } from '../../src/arena/fullCoverage';
import { configAt } from './acdStats';
import {
  DUO_ARENA_SCHEMA,
  Z95,
  duoMarkdown,
  estimate,
  maskToSplit,
  pairNumbers,
  splitToMask,
  summarizeDuo,
  toDuoMatch,
  upsertDuoMatch,
  DUO_MATCHES_MAX,
  type DuoBlockFile,
  type DuoPairGame,
} from './duoArena';

const RED = new Set(['assassin', 'morgana', 'mordred', 'oberon']);

const block = (games: DuoPairGame[], over: Partial<DuoBlockFile> = {}): DuoBlockFile => ({
  schema: DUO_ARENA_SCHEMA, format: 'duo-block', seed: 's', a: 'ka', b: 'kb', games, elapsedSec: 1, workers: 1, ...over,
});

/** A 坐前 5 家。 */
const FIRST_FIVE = 0b0000011111;

describe('擂台 5 對 5：成對差', () => {
  it('seat mask round-trips', () => {
    const split = maskToSplit(FIRST_FIVE);
    expect(split.slice(0, 5)).toEqual(['A', 'A', 'A', 'A', 'A']);
    expect(splitToMask(split)).toBe(FIRST_FIVE);
  });

  it('same winner both games → each knight sits every seat once → difference 0', () => {
    for (const o of ['B', 'R', 'K'] as const) {
      const n = pairNumbers({ p: 7, s: FIRST_FIVE, o1: o, o2: o, same: 1 });
      expect(n.d).toBe(0);
      expect(n.a.good + n.b.good).toBe(12);
      expect(n.a.good).toBe(6);
      expect(n.a.evil).toBe(4);
    }
  });

  it('evil wins game 1, good wins after the swap → difference counts seats on the winning camp', () => {
    const p = 3;
    const teams = decodeConfig(configAt(p)).map((r) => (RED.has(r) ? 'evil' : 'good'));
    const aGood1 = teams.slice(0, 5).filter((t) => t === 'good').length; // 第一局 A 的正義座位
    const n = pairNumbers({ p, s: FIRST_FIVE, o1: 'R', o2: 'B', same: 0 });
    // 第一局邪惡贏：A 贏 (5 − aGood1) 席、B 贏 4 − (5 − aGood1)；第二局正義贏：A 坐第一局 B 的位置
    const aWon = (5 - aGood1) + (6 - aGood1);
    const bWon = (4 - (5 - aGood1)) + aGood1;
    expect(n.d).toBeCloseTo((aWon - bWon) / 10, 10);
    expect(n.a.goodWon + n.a.evilWon).toBe(aWon);
  });
});

describe('擂台 5 對 5：區間與彙總', () => {
  it('plain estimate: mean, standard error, 95% interval', () => {
    const e = estimate([0.1, -0.1, 0.3, -0.3]);
    expect(e.mean).toBeCloseTo(0, 12);
    const sd = Math.sqrt((0.01 + 0.01 + 0.09 + 0.09) / 3);
    expect(e.se).toBeCloseTo(sd / 2, 12);
    expect(e.high).toBeCloseTo(Z95 * e.se, 12);
    expect(estimate([]).n).toBe(0);
  });

  it('weighted estimate uses the weights for the mean', () => {
    const e = estimate([1, 0, 0], [2, 1, 1], [0, 1, 1]);
    expect(e.mean).toBeCloseTo(0.5, 12);
    expect(e.se).toBeGreaterThan(0);
  });

  it('summary: dedupes positions across blocks, refuses mixed blocks, symmetric knights → 50/50', () => {
    const games: DuoPairGame[] = [];
    for (let p = 0; p < 40; p++) games.push({ p, s: FIRST_FIVE, o1: p % 2 ? 'B' : 'R', o2: p % 2 ? 'B' : 'R', same: 1 });
    const s = summarizeDuo([block(games.slice(0, 25)), block(games.slice(20))]);
    expect(s.pairs).toBe(40);
    expect(s.games).toBe(80);
    expect(s.diff.mean).toBe(0);
    expect(s.sameGame).toBe(1);
    expect(s.knights[0].goodWin).toBeCloseTo(s.knights[1].goodWin, 12);
    expect(s.outcomes.B + s.outcomes.R + s.outcomes.K).toBeCloseTo(1, 12);
    expect(() => summarizeDuo([block(games), block(games, { b: 'kc' })])).toThrow();
    const md = duoMarkdown(s, { ka: 'AI騎士_甲', kb: 'AI騎士_乙' });
    expect(md).toContain('AI騎士_甲 vs AI騎士_乙');
    expect(md).toContain('95% 區間');
  });

  it('RWS design: weights by position, design label', () => {
    const games: DuoPairGame[] = [0, 1, 2, 3].map((p) => ({ p, s: FIRST_FIVE, o1: 'B', o2: 'R', same: 0 }));
    const s = summarizeDuo([block(games)], {
      weightOf: new Map([[0, 1], [1, 1], [2, 2], [3, 2]]),
      stratumOf: new Map([[0, 0], [1, 0], [2, 1], [3, 1]]),
    });
    expect(s.design).toBe('rws');
    expect(s.diff.n).toBe(4);
  });
});

describe('擂台 5 對 5：網站讀的公開檔', () => {
  const games: DuoPairGame[] = [0, 1, 2, 3].map((p) => ({ p, s: FIRST_FIVE, o1: 'B', o2: p % 2 ? 'R' : 'B', same: 0 }));
  const summary = summarizeDuo([block(games)]);

  it('one match: names, rounded numbers, id per pair/seed/design/scope; no player data', () => {
    const m = toDuoMatch(summary, { names: { ka: 'AI騎士_甲', kb: 'AI騎士_乙' }, scope: 'acd 0-4', generatedAt: '2026-12-03T00:00:00Z' });
    expect(m.id).toBe('ka~kb~s~acd~acd 0-4');
    expect(m.a).toEqual({ id: 'ka', name: 'AI騎士_甲' });
    expect(m.games).toBe(8);
    expect(m.diff.low).toBeLessThanOrEqual(m.diff.mean);
    expect(String(m.knights[0].goodWin).split('.')[1]?.length ?? 0).toBeLessThanOrEqual(4);
    expect(m.runUrl).toBeUndefined();
  });

  it('upsert: newest first, same id replaced, capped', () => {
    const m1 = toDuoMatch(summary, { names: {}, scope: 'x', generatedAt: 't1' });
    const m2 = { ...m1, id: 'other' };
    let f = upsertDuoMatch(null, m1, 'n1');
    f = upsertDuoMatch(f, m2, 'n2');
    f = upsertDuoMatch(f, { ...m1, generatedAt: 't3' }, 'n3');
    expect(f.matches.map((m) => [m.id, m.generatedAt])).toEqual([[m1.id, 't3'], ['other', 't1']]);
    expect(f.updatedAt).toBe('n3');
    for (let i = 0; i < DUO_MATCHES_MAX + 5; i++) f = upsertDuoMatch(f, { ...m1, id: `k${i}` }, 'n');
    expect(f.matches).toHaveLength(DUO_MATCHES_MAX);
    expect(upsertDuoMatch({ schema: 99, updatedAt: '', matches: [m2] }, m1, 'n').matches).toHaveLength(1);
  });
});
