/**
 * 擂台 5 對 5 的公開檔（arena/duo-matches.json）：腳本寫的格式網站讀得懂、結論文字對、檔案裡沒有玩家資料。
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { duoVerdict, parseDuoMatches, pct, pp } from '../../../web/src/utils/duoArena';
import { DUO_ARENA_SCHEMA, toDuoMatch, upsertDuoMatch, type DuoArenaSummary } from '../../scripts/arena/duoArena';

const FILE = path.resolve(__dirname, '../../../../arena/duo-matches.json');

describe('arena/duo-matches.json', () => {
  it('the committed file parses on the site; today\'s trial (C5 vs Dal, 2,000 games) reads as no clear winner', () => {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8')) as unknown;
    const matches = parseDuoMatches(raw)!;
    expect(matches.length).toBeGreaterThanOrEqual(1);
    const trial = matches.find((m) => m.a.id === 'knight-c5-01' && m.b.id === 'knight-dal-01')!;
    expect(trial.games).toBe(2000);
    expect(trial.a.name).toBe('AI騎士_C5');
    expect(duoVerdict(trial.diff)).toEqual({ kind: 'even' });
    expect(trial.runUrl).toMatch(/^https:\/\/github\.com\/l12203685\/avalonpediatw\/actions\/runs\/\d+$/);
    // 只有騎士 id、騎士名字、數字
    const text = JSON.stringify(raw);
    for (const m of matches) {
      for (const side of [m.a, m.b]) {
        expect(side.id).toMatch(/^(baike|knight-[a-z0-9-]+)$/);
        expect(side.name).toMatch(/^AI騎士_/);
      }
    }
    expect(text).not.toMatch(/uid|email|displayName/i);
  });

  it('what the script writes is what the site reads', () => {
    const summary: DuoArenaSummary = {
      schema: DUO_ARENA_SCHEMA, seed: 's', a: 'knight-x-01', b: 'baike', pairs: 10, games: 20, design: 'rws',
      knights: [
        { id: 'knight-x-01', goodWin: 0.4, evilWin: 0.7, seatWin: 0.52, goodSeats: 60, evilSeats: 40 },
        { id: 'baike', goodWin: 0.3, evilWin: 0.6, seatWin: 0.42, goodSeats: 60, evilSeats: 40 },
      ],
      diff: { mean: 0.1, se: 0.02, low: 0.06, high: 0.14, n: 10 },
      diffGood: { mean: 0.1, se: 0.02, low: 0.06, high: 0.14, n: 10 },
      diffEvil: { mean: -0.1, se: 0.02, low: -0.14, high: -0.06, n: 10 },
      outcomes: { R: 0.5, K: 0.2, B: 0.3 }, sameGame: 0, runnerSec: 1,
    };
    const file = upsertDuoMatch(null, toDuoMatch(summary, { names: { 'knight-x-01': 'AI騎士_X', baike: 'AI騎士_百科' }, scope: 'rws 300', generatedAt: 'g' }), 'n');
    const [m] = parseDuoMatches(JSON.parse(JSON.stringify(file)))!;
    expect(m.design).toBe('rws');
    expect(duoVerdict(m.diff)).toEqual({ kind: 'a' });
    expect(duoVerdict(m.diffEvil)).toEqual({ kind: 'b' });
    expect(parseDuoMatches({ schema: 2, matches: [] })).toBeNull();
    expect(parseDuoMatches({ schema: 1, matches: [{ a: 1 }] })).toEqual([]);
  });

  it('formatting', () => {
    expect(pct(0.2957)).toBe('29.6%');
    expect(pp(-0.0092)).toBe('−0.9');
    expect(pp(0.0029)).toBe('+0.3');
    expect(pp(0.00001)).toBe('0.0');
  });
});
