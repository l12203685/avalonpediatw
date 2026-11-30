import { describe, expect, it } from 'vitest';
import { SelfPlayEngine } from '../../ai/SelfPlayEngine';
import { playTable, quietly, type Entrant } from '../table';
import {
  allKnightsRows, applyBlocks, blockGames, CELLS, CONFIGS, configSeed, decodeConfig, DEFAULT_SCHEDULE, drawTableKnights,
  emptyState, encodeConfig, GAMES_PER_DAY, loadState, markComplete, pairedEffect, parseSchedule, pickKnight, planWave,
  PLAYERS, sampleConfigs, setupDraws, sideRatingFromPair, sweepConfigCount, taskBlocks, type ArenaSchedule, type BlockResult,
  type Roster,
} from '../fullCoverage';
import { buildFullLeaderboard } from '../fullBoard';
import type { RegisteredBot } from '../registry';

describe('配置列舉', () => {
  it('151,200 種配置每一種剛好一次，編號可以來回換', () => {
    // encode(decode(c)) = c 對每一個 c 都成立 → 151,200 個編號對到 151,200 種不同的發法（10!/4! 正好是全部）。
    let bad = 0;
    for (let c = 0; c < CONFIGS; c++) {
      const roles = decodeConfig(c);
      if (encodeConfig(roles) !== c) bad++;
    }
    expect(bad).toBe(0);
    expect(CONFIGS).toBe(3628800 / 24);
    expect(CELLS).toBe(1_512_000);
    expect(GAMES_PER_DAY).toBe(1_663_200);
  }, 60_000);

  it('每個座位、每個角色的配置數一樣（梅林坐 1家 = 15,120 種；忠臣 = 60,480 種）', () => {
    const merlinAt = new Array(PLAYERS).fill(0);
    const loyalAt = new Array(PLAYERS).fill(0);
    for (let c = 0; c < CONFIGS; c++) {
      const r = decodeConfig(c);
      merlinAt[r.indexOf('merlin')]++;
      r.forEach((x, s) => { if (x === 'loyal') loyalAt[s]++; });
    }
    expect(new Set(merlinAt)).toEqual(new Set([15_120]));
    expect(new Set(loyalAt)).toEqual(new Set([60_480]));
  }, 60_000);

  it('抽樣：系統抽樣不重複、要求全部就是全部', () => {
    const s = sampleConfigs(2000, 'x');
    expect(new Set(s).size).toBe(2000);
    expect(sampleConfigs(2000, 'x')).toEqual(s);
    expect(sampleConfigs(CONFIGS + 5, 'x')).toHaveLength(CONFIGS);
  });
});

describe('誰上場', () => {
  const knights = Array.from({ length: 33 }, (_, i) => `k${String(i).padStart(2, '0')}`);

  it('1 騎士 + 9 百科：每格由 (seed, 配置, 座位) 決定，抽得大致平均', () => {
    expect(pickKnight('s', 5, 3, knights)).toBe(pickKnight('s', 5, 3, knights));
    const count = new Map<string, number>();
    for (let c = 0; c < 3300; c++) for (let s = 0; s < PLAYERS; s++) {
      const k = pickKnight('day', c, s, knights);
      count.set(k, (count.get(k) ?? 0) + 1);
    }
    expect(count.size).toBe(33);
    for (const n of count.values()) expect(Math.abs(n - 1000)).toBeLessThan(150);
  });

  it('全騎士桌：10 位不重複，由 (seed, 配置) 決定', () => {
    const t = drawTableKnights('day', 7, knights);
    expect(new Set(t).size).toBe(PLAYERS);
    expect(drawTableKnights('day', 7, knights)).toEqual(t);
    expect(() => drawTableKnights('day', 7, knights.slice(0, 9))).toThrow();
  });
});

describe('指定發牌（成對對照）', () => {
  const engine = new SelfPlayEngine();
  const baike: Entrant = { id: 'baike', profile: null };

  it('setupDraws 是合法的亂數（0..1）', () => {
    for (const c of [0, 1, 12345, CONFIGS - 1]) {
      for (const x of setupDraws(decodeConfig(c))) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(1); }
    }
  });

  it('每個座位拿到指定的角色；同一 seed 重跑結果一樣；換成同樣打法的騎士 = 對照局一模一樣', async () => {
    const c = 98_765;
    const roles = decodeConfig(c);
    const seed = configSeed('test', c);
    const a = await quietly(() => playTable(engine, new Array(PLAYERS).fill(baike), seed, roles));
    expect(a.seats.map((s) => s.role)).toEqual(roles);
    const b = await quietly(() => playTable(engine, new Array(PLAYERS).fill(baike), seed, roles));
    expect(b.fingerprint).toBe(a.fingerprint);
    const seats = new Array<Entrant>(PLAYERS).fill(baike);
    seats[4] = { id: 'same-as-baike', profile: null };
    const k = await quietly(() => playTable(engine, seats, seed, roles));
    expect(k.fingerprint).toBe(a.fingerprint);
    expect(k.outcome).toBe(a.outcome);
    expect(k.seats[4].entrant).toBe('same-as-baike');
  }, 120_000);
});

describe('分批與版本快取', () => {
  const knights = Array.from({ length: 12 }, (_, i) => `k${String(i).padStart(2, '0')}`);
  const roster: Roster = { knights, hashes: new Map(knights.map((k) => [k, `h-${k}`])) };
  const small: ArenaSchedule = { ...DEFAULT_SCHEDULE, sweepGames: 30, dailyTypeA: 22, dailyTypeB: 5, gamesPerBlock: 20, maxBlocksPerWave: 4, referenceOnEngineChange: false };

  it('預設是 lean；改成 full 就是每天跑滿兩種桌型', () => {
    expect(parseSchedule(null).mode).toBe('lean');
    const full = parseSchedule({ mode: 'full' });
    const st = emptyState('e', '2026-12-01', sweepConfigCount(full));
    const plan = planWave(st, full, roster);
    expect(plan.progress.find((p) => p.key === 'da')!.total).toBe(GAMES_PER_DAY);
    expect(plan.progress.find((p) => p.key === 'db')!.total).toBe(CONFIGS);
  });

  it('依序排：對照 → 騎士抽樣 → 今天 A → 今天 B；一批最多幾塊、剩下的下一批', () => {
    const st = emptyState('e', '2026-12-01', sweepConfigCount(small));
    const plan = planWave(st, small, roster);
    expect(plan.blocks.map((b) => b.id)).toEqual(['ctl#0', 'sw:k00#0', 'sw:k00#1', 'sw:k01#0']);
    const total = plan.progress.reduce((a, p) => a + p.total, 0);
    expect(plan.blocks.reduce((a, b) => a + blockGames(b), 0) + plan.remainingGames).toBe(total);
    expect(plan.progress.map((p) => p.key).slice(-2)).toEqual(['da', 'db']);
  });

  /** 假的結果：每個配置的每一局都由配置與座位決定。 */
  function fake(block: ReturnType<typeof planWave>['blocks'][number], winKnight = true): BlockResult {
    const per = { A: 11, C: 1, S: 10, B: 1 }[block.type];
    return {
      schema: 1, format: 'full-block', engineHash: 'e', rosterHash: 'r', block, elapsedSec: 1, workers: 1,
      results: block.configs.map((c) => Array.from({ length: per }, (_, k) => {
        if (block.type === 'S' && winKnight) return decodeConfig(c)[k] === 'loyal' || decodeConfig(c)[k] === 'merlin' || decodeConfig(c)[k] === 'percival' ? 'B' : 'R';
        return (c + k) % 3 === 0 ? 'B' : (c + k) % 3 === 1 ? 'R' : 'K';
      }).join('')),
    };
  }

  it('騎士抽樣要先有對照；做完的塊不重跑；引擎或 profile 沒變就不再排', () => {
    const st = emptyState('e', '2026-12-01', sweepConfigCount(small));
    const blocks = planWave(st, small, roster).blocks;
    // 只有騎士的塊、沒有對照 → 略過，不算完成
    const r1 = applyBlocks(st, [fake(blocks[1])], roster);
    expect(r1.skipped).toHaveLength(1);
    expect(st.knights.k00?.doneBlocks ?? []).toEqual([]);
    applyBlocks(st, blocks.map((b) => fake(b)), roster);
    markComplete(st, small);
    expect(st.knights.k00.complete).toBe(true);
    expect(st.knights.k01.complete).toBe(false);
    // 騎士全贏（騎士那一邊永遠贏）→ 成對效果是正的
    expect(pairedEffect(st.knights.k00.stats.all).diff).toBeGreaterThan(0);
    const next = planWave(st, small, roster);
    expect(next.blocks.map((b) => b.id)).not.toContain('sw:k00#0');
    expect(next.blocks[0].id).toBe('sw:k01#1');
    // profile 改了 → 重跑那一位
    const changed: Roster = { knights, hashes: new Map([...roster.hashes, ['k00', 'h-new']]) };
    expect(planWave(st, small, changed).blocks[0].id).toBe('sw:k00#0');
  });

  it('只有引擎改了：沒改的騎士跑半份（1 萬局）、新的／改過的跑全份；全百科對照排在最後', () => {
    const sched: ArenaSchedule = { ...DEFAULT_SCHEDULE, maxBlocksPerWave: 99 };
    expect(DEFAULT_SCHEDULE.maxBlocksPerWave).toBe(8);
    const st = emptyState('e1', '2026-12-01', sweepConfigCount(sched));
    st.knights.k00 = { profileHash: 'h-k00', doneBlocks: [], complete: true, stats: {} as never };
    st.knights.k01 = { profileHash: 'h-old', doneBlocks: [], complete: true, stats: {} as never };
    const next = loadState(JSON.parse(JSON.stringify(st)), 'e2', '2026-12-01', sched);
    expect(next.knights).toEqual({});
    const plan = planWave(next, sched, roster);
    const total = (key: string): number => plan.progress.find((p) => p.key === key)?.total ?? 0;
    expect(total('swh:k00')).toBe(10_000);
    expect(total('sw:k01')).toBe(20_000);
    expect(total('sw:k02')).toBe(20_000);
    expect(plan.progress[plan.progress.length - 1].key).toBe('ref');
    expect(plan.blocks[plan.blocks.length - 1].task).toBe('ref');
    // 半份跑完就算完成
    const ctl = plan.blocks.filter((b) => b.task === 'ctl' || b.task === 'swh:k00');
    const res = applyBlocks(next, ctl.map((b) => ({ ...fake(b), engineHash: 'e2' })), roster);
    expect(res.skipped).toEqual([]);
    markComplete(next, sched);
    expect(next.knights.k00.half).toBe(true);
    expect(next.knights.k00.complete).toBe(true);
    expect(next.knights.k00.stats.all[0]).toBe(10_000);
    expect(planWave(next, sched, roster).blocks.some((b) => b.task === 'swh:k00')).toBe(false);
  });

  it('引擎版本變了就從頭來；換一天只重置今天', () => {
    const st = emptyState('e', '2026-12-01', sweepConfigCount(small));
    st.knights.k00 = { profileHash: 'h-k00', doneBlocks: ['sw:k00#0'], complete: false, stats: st.knights.k00?.stats ?? ({} as never) };
    st.today.A.doneBlocks.push('da#0');
    const raw = JSON.parse(JSON.stringify(st));
    expect(loadState(raw, 'e2', '2026-12-01', small).knights).toEqual({});
    const nextDay = loadState(JSON.parse(JSON.stringify(st)), 'e', '2026-12-02', small);
    expect(nextDay.knights.k00.doneBlocks).toEqual(['sw:k00#0']);
    expect(nextDay.today.A.doneBlocks).toEqual([]);
  });

  it('今天的 A 與全騎士桌：每位騎士的格數、各座位／角色格數、全騎士桌的分數', () => {
    const st = emptyState('e', '2026-12-01', sweepConfigCount(small));
    const tasks = planWave(st, { ...small, maxBlocksPerWave: 99 }, roster).blocks.filter((b) => b.task === 'da' || b.task === 'db');
    applyBlocks(st, tasks.map((b) => fake(b)), roster);
    const cells = Object.values(st.today.A.bots).reduce((a, b) => a + b.all[0], 0);
    expect(cells).toBe(st.today.A.control.games * PLAYERS);
    const rows = allKnightsRows(st.today.B);
    expect(rows.reduce((a, r) => a + r.n, 0)).toBe(st.today.B.games * PLAYERS);
    const bots: RegisteredBot[] = [{ id: 'baike', source: 'reference', profile: null }, ...knights.map((id) => ({ id, source: 'example' as const, profile: null }))];
    const board = buildFullLeaderboard({ bots, state: st, schedule: small, plan: { remainingGames: 0, progress: [] }, generatedAt: 'now' });
    expect(board.coverage!.typeA.games).toBe(st.today.A.games);
    expect(board.allKnights!.rows.length).toBe(rows.length);
    const withToday = board.bots.find((b) => b.today);
    expect(withToday!.today!.seatCounts).toHaveLength(PLAYERS);
  });

  it('塊的切法固定（同一個工作、同樣的塊大小 → 同樣的塊 id）', () => {
    const t = { key: 'x', type: 'S' as const, seed: 's', configs: sampleConfigs(7, 's'), done: [] };
    expect(taskBlocks(t, 20).map((b) => b.configs.length)).toEqual([2, 2, 2, 1]);
  });
});

describe('成對效果換成分數', () => {
  it('騎士那邊多贏 → 分數高於 1500；一樣 → 1500', () => {
    expect(sideRatingFromPair([1000, 600, 500, 150, 50], 4).rating).toBeGreaterThan(1500);
    expect(Math.round(sideRatingFromPair([1000, 500, 500, 50, 50], 6).rating)).toBe(1500);
    const e = pairedEffect([1000, 600, 500, 150, 50]);
    expect(e.diff).toBeCloseTo(0.1);
    expect(e.low).toBeLessThan(0.1);
    expect(e.high).toBeGreaterThan(0.1);
  });
});
