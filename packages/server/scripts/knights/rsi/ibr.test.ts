/**
 * 輪流最佳回應（`ibr.ts`、`ibrCandidates.ts`）：候選產生、成對區間、狀態機（換、不動、加到 K、收斂、循環）。用假的對打結果，不打牌。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { advance, initState, pairedCI, reportMd, finalJson, validFlags, voteOrderAllowed, type State } from './ibr';
import { voteOrderGap, voteOrderOk, type SideMetrics, type VoteFreq } from './ibrMetrics';
import { runAnchor } from './ibrAnchors';
import { canonId, generateCandidates, makeStrat, neighbours, type Catalog } from './ibrCandidates';
import type { Flags, IbrSimConfig, SimRow } from './ibrSim';
import { flagsAt } from './ibrSim';

const CAT: Catalog = {
  lockTaus: [0.6],
  red: [
    { key: 'ride', name: '搭車', params: { r1Ride86: [1, 2, 3] }, start: { r1Ride86: 1 } },
    { key: 'lake', name: '湖裝', pool: true, params: { redLakeDisguise50: [0, 1] }, start: { redLakeDisguise50: 1 } },
  ],
  blue: [
    { key: 'read', name: '讀湖', params: { lakePickSuspicion50: [0.5, 0.82] }, start: { lakePickSuspicion50: 0.82 } },
    { key: 'pool', name: '內黑混同', pool: true, params: { poolNeiHeiRB: [0.5, 0.9], poolNeiHeiMixRB: [0, 0.3] }, start: { poolNeiHeiRB: 0.9, poolNeiHeiMixRB: 0.3 } },
  ],
};
const GATES = { threeRed: 0.471, merlinKilled: 0.212, threeBlue: 0.317 };

/** 假的對打：紅方勝率 = base + 紅方開關的加成 − 藍方開關的減成；同一局號同一個亂數（成對）。 */
function fakeRun(cfg: IbrSimConfig, effect: (red: Flags, blue: Flags) => number): Map<string, Map<number, SimRow>> {
  const cells = new Map<string, Map<number, SimRow>>();
  for (const [r, b] of cfg.cells) {
    const m = new Map<number, SimRow>();
    const R = cfg.red.find((x) => x.id === r)!; const B = cfg.blue.find((x) => x.id === b)!;
    for (let g = cfg.start ?? 0; g < cfg.games; g++) {
      const u = ((g * 2654435761) % 1000003) / 1000003;
      const p = effect(flagsAt(R, g), flagsAt(B, g));
      const o = u < p ? 0 : 2;
      m.set(g, [g, o, `${o}${u < p}${JSON.stringify(flagsAt(R, g))}${JSON.stringify(flagsAt(B, g))}`, null]);
    }
    cells.set(`${r}|${b}`, m);
  }
  return cells;
}

/** 跑完一整輪（每一階段用假的結果），回傳最後的狀態。 */
function runRound(st: State, effect: (red: Flags, blue: Flags) => number, guard = 60): State {
  let prevConfirm: Map<string, Map<number, SimRow>> | null = null;
  let out = advance(st, CAT, null, GATES);
  for (let k = 0; k < guard && out.phase !== 'done'; k++) {
    if (out.phase === 'idle') { out = advance(st, CAT, null, GATES); continue; }
    let cells = fakeRun(out.cfg!, effect);
    if (out.phase === 'confirm') prevConfirm = cells;
    if (out.phase === 'big' && prevConfirm) {
      const merged = new Map(prevConfirm);
      for (const [key, m] of cells) merged.set(key, new Map([...(prevConfirm.get(key) ?? new Map()), ...m]));
      cells = merged;
    }
    out = advance(st, CAT, cells, GATES);
  }
  return st;
}

describe('candidates', () => {
  it('current first, add each unused item, tweak / drop used ones, combo of the two best singles; no duplicates', () => {
    const cur = makeStrat(CAT.red, { r1Ride86: 2 }, null);
    const cs = generateCandidates('red', cur, CAT, [{ atom: 'lake', gain: 0.01 }]);
    expect(cs[0].kind).toBe('current');
    const ids = cs.map((c) => canonId(c.strat.flags, null));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('r1Ride86=2,redLakeDisguise50=1');
    expect(ids).toContain('r1Ride86=1');
    expect(ids).toContain('r1Ride86=3');
    expect(ids).toContain('default');
    const blue = generateCandidates('blue', makeStrat(CAT.blue, {}, null), CAT, [{ atom: 'read', gain: 0.02 }, { atom: 'pool', gain: 0.01 }]);
    expect(blue.find((c) => c.kind === 'combo')?.strat.flags).toEqual({ lakePickSuspicion50: 0.82, poolNeiHeiRB: 0.9, poolNeiHeiMixRB: 0.3 });
    expect(blue.find((c) => c.atom === 'pool' && c.kind === 'add')?.pool).toBe(true);
    expect(neighbours([0, 0.15, 0.3], 0.15)).toEqual([0, 0.3]);
    expect(neighbours([1, 2, 3], 2.4)).toEqual([2, 3]);
  });
});

describe('catalog', () => {
  it('every value in docs/ai/rsi/redblue/ibr_catalog.json is a valid tuning value', () => {
    const cat = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../../docs/ai/rsi/redblue/ibr_catalog.json'), 'utf8')) as Catalog;
    for (const a of [...cat.red, ...cat.blue]) {
      for (const [k, grid] of Object.entries(a.params)) for (const v of grid) expect(validFlags({ ...(a.fixed ?? {}), [k]: v }), `${a.key} ${k}=${v}`).toBe(true);
      expect(validFlags({ ...(a.fixed ?? {}), ...a.start }), a.key).toBe(true);
    }
    expect(validFlags({ lakePickSuspicion50: 1 })).toBe(false);
  });

  it('grouped by the owner 12/03 pooling taxonomy: every atom has a category; each of 派隊／投票／湖中／出任務 has a pooling atom on its side', () => {
    const cat = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../../docs/ai/rsi/redblue/ibr_catalog.json'), 'utf8')) as Catalog;
    for (const a of [...cat.red, ...cat.blue]) expect(['派隊', '投票', '湖中', '出任務', '刺殺', '讀'], a.key).toContain(a.cat);
    for (const c of ['派隊', '投票', '湖中', '出任務'] as const) expect(cat.red.some((a) => a.cat === c && a.pool), `red ${c}`).toBe(true);
    for (const c of ['派隊', '投票', '湖中'] as const) expect(cat.blue.some((a) => a.cat === c && a.pool), `blue ${c}`).toBe(true);
    const keys = (side: Catalog['red']): string[] => side.flatMap((a) => Object.keys({ ...a.params, ...(a.fixed ?? {}) }));
    for (const k of ['spreadLeadRB', 'redHideMidRB', 'redLakeShowBadRB', 'redLakeFrameRB', 'redLakeCoverRB']) expect(keys(cat.red)).toContain(k);
    for (const k of ['spreadLeadRB', 'loyalMimicMerlinRB', 'poolNeiHeiRB', 'poolNeiHeiMixRB', 'merlinReuseSkip']) expect(keys(cat.blue)).toContain(k);
  });
});

describe('metrics (owner 12/03)', () => {
  it('vote order: inner < outer < normal; a candidate may not be less ordered than the current play', () => {
    const f = (normal: number, outer: number, inner: number): VoteFreq => ({ n: 100, normal, outer, inner });
    expect(voteOrderOk(f(0.9, 0.07, 0.03))).toBe(true);
    expect(voteOrderOk(f(0.9, 0.03, 0.07))).toBe(false);
    expect(voteOrderGap(f(0.9, 0.03, 0.07))).toBeCloseTo(0.04);
    const m = (v: VoteFreq): SideMetrics => ({ vBlue: v, vRed: v, percivalPost: 0, merlinAbility: 0, merlinAbilityN: 0, redPostFail: 0, sabotage: 0, sabotageN: 0 });
    expect(voteOrderAllowed('blue', m(f(0.9, 0.07, 0.03)), m(f(0.9, 0.07, 0.03)))).toBe(true);
    expect(voteOrderAllowed('blue', m(f(0.9, 0.03, 0.07)), m(f(0.9, 0.07, 0.03)))).toBe(false); // breaks the order
    expect(voteOrderAllowed('blue', m(f(0.9, 0.03, 0.065)), m(f(0.9, 0.03, 0.07)))).toBe(true); // already broken, not worse
    expect(voteOrderAllowed('blue', m(f(0.88, 0.03, 0.09)), m(f(0.9, 0.03, 0.07)))).toBe(false); // worse
  });

  it('three degenerate anchors (owner 12/03): separating blue → Merlin always dies; separating red → 1/6; nobody acts → pure luck', () => {
    const a = runAnchor('separatingBlue', 4000, 't');
    const b = runAnchor('separatingRed', 4000, 't');
    const c = runAnchor('noInfo', 4000, 't');
    expect(a.blueWin).toBe(0);
    expect(a.assassinHit).toBe(1);
    expect(b.threeBlue).toBeGreaterThan(0.95);
    expect(Math.abs(b.assassinHit - 1 / 6)).toBeLessThan(0.03);
    expect(c.blueWin).toBeLessThan(0.05);
  });
});

describe('pairedCI', () => {
  it('identical → 0; clear gain → interval above 0', () => {
    expect(pairedCI([1, 0, 1], [1, 0, 1])).toEqual([0, 0, 0]);
    const a = Array.from({ length: 400 }, (_, i) => (i % 2));
    const b = a.map((x, i) => (i % 5 === 0 ? 1 : x));
    const [m, lo] = pairedCI(a, b);
    expect(m).toBeGreaterThan(0);
    expect(lo).toBeGreaterThan(0);
  });
});

describe('iterated best response', () => {
  it('red adopts a clear exploit, blue answers, then both stop (converged)', () => {
    const st = initState(CAT, { round: 't', seedBase: 't' });
    st.screenGames = 2000; st.confirmGames = 3000; st.bigGames = 6000; st.probe = 0;
    // 搭車 +8pp；讀湖 −6pp（只有在搭車時）；其他沒作用
    const fx = (r: Flags, b: Flags): number => 0.6 + (r.r1Ride86 === 1 ? 0.08 : 0) - (r.r1Ride86 === 1 && b.lakePickSuspicion50 === 0.82 ? 0.06 : 0);
    runRound(st, fx);
    expect(st.done).toBe(true);
    expect(st.log[0].moved).toBe(true);
    expect(st.log[0].to).toContain('搭車(1)');
    expect(st.log[1].mover).toBe('blue');
    expect(st.log[1].moved).toBe(true);
    expect(st.blue.current.flags.lakePickSuspicion50).toBe(0.82);
    expect(st.log.slice(-2).every((s) => !s.moved)).toBe(true);
    expect(reportMd(st)).toContain('最後的一對打法');
    expect((finalJson(st).blue as { flags: string[] }).flags).toContain('lakePickSuspicion50=0.82');
  });

  it('a small gain goes to the big sample (K = bigGames) before deciding', () => {
    const st = initState(CAT, { round: 't', seedBase: 't2' });
    st.screenGames = 2000; st.confirmGames = 3000; st.bigGames = 20000; st.probe = 0;
    const fx = (r: Flags): number => 0.6 + (r.redLakeDisguise50 === 1 ? 0.012 : 0);
    runRound(st, fx);
    const k = st.log[0].K;
    expect([0, 3000, 20000]).toContain(k);
    if (st.log[0].confirmed.length) expect(k).toBe(20000);
  });

  it('a cycle switches to fictitious play (respond to the average of the opponent history)', () => {
    const st = initState(CAT, { round: 't', seedBase: 't3' });
    st.screenGames = 2000; st.confirmGames = 3000; st.bigGames = 6000; st.probe = 0; st.maxSteps = 8;
    // 剪刀石頭布式：紅搭車剋藍預設、藍讀湖剋搭車、紅不搭車剋讀湖（−）、藍不讀湖剋不搭車
    const fx = (r: Flags, b: Flags): number => {
      const ride = r.r1Ride86 === 1; const read = b.lakePickSuspicion50 === 0.82;
      return 0.6 + (ride && !read ? 0.08 : 0) + (!ride && read ? 0.08 : 0);
    };
    runRound(st, fx);
    expect(st.cycles.length).toBeGreaterThan(0);
    expect(st.mode).toBe('fp');
    expect(st.log.some((s) => s.opponent.startsWith('平均'))).toBe(true);
  });
});

// ───────────── 第 3 輪：PSRO、元賽局 Nash、演化搜尋、piKL ─────────────
import { prune, slotsOf, solveZeroSum } from './ibrNash';
import { esCandidates, rngOf } from './ibrCandidates';
import { scoreKl, mixtureOf } from './ibr';

describe('round 3: meta-game Nash', () => {
  it('matching pennies → (½, ½), value ½; a dominated row gets no weight', () => {
    const s = solveZeroSum([[1, 0], [0, 1]]);
    expect(s.x[0]).toBeCloseTo(0.5, 2);
    expect(s.y[0]).toBeCloseTo(0.5, 2);
    expect(s.value).toBeCloseTo(0.5, 2);
    const d = solveZeroSum([[0.6, 0.6], [0.4, 0.5]]);
    expect(prune(d.x)).toEqual([1, 0]);
  });
  it('slots follow the weights and interleave', () => {
    const sl = slotsOf([0.75, 0.25], 20);
    expect(sl.filter((i) => i === 0).length).toBe(15);
    expect(sl.slice(0, 4)).toContain(1);
    expect(slotsOf([1], 20).every((i) => i === 0)).toBe(true);
  });
});

describe('round 3: evolution-strategy candidates and sweeps', () => {
  const C: Catalog = {
    lockTaus: [0.6],
    red: [{ key: 'lake', name: '湖裝', params: { redLakeDisguise50: [0, 1] }, start: { redLakeDisguise50: 1 }, range: { redLakeDisguise50: [0, 1] } }],
    blue: [{ key: 'mm', name: '模仿', params: { loyalMimicMerlinRB: [0.1, 0.2, 0.4] }, start: { loyalMimicMerlinRB: 0.2 }, sweep: true, fam: 'persuasion' }],
  };
  it('es samples stay in range, are reproducible, and are tagged es', () => {
    const a = esCandidates(C.red, { redLakeDisguise50: 0.5 }, { n: 5, sigma: 0.3, seed: 'x' });
    const b = esCandidates(C.red, { redLakeDisguise50: 0.5 }, { n: 5, sigma: 0.3, seed: 'x' });
    expect(a).toEqual(b);
    for (const c of a) expect(c.flags.redLakeDisguise50 as number).toBeGreaterThanOrEqual(0);
    const cs = generateCandidates('red', makeStrat(C.red, { redLakeDisguise50: 0.5 }, null), C, [], { n: 3, sigma: 0.3, seed: 'y' });
    expect(cs.some((c) => c.kind === 'es' && c.fam === 'es')).toBe(true);
    expect(rngOf('a')()).toBe(rngOf('a')());
  });
  it('a sweep atom adds every grid value', () => {
    const cs = generateCandidates('blue', makeStrat(C.blue, {}, null), C);
    const vals = cs.filter((c) => c.atom === 'mm').map((c) => c.strat.flags.loyalMimicMerlinRB);
    expect(new Set(vals)).toEqual(new Set([0.1, 0.2, 0.4]));
    expect(cs.find((c) => c.atom === 'mm')?.fam).toBe('persuasion');
  });
  it('piKL score subtracts λ × ΔKL of the moving side', () => {
    const e = { gain: 0.02, m: { klRed: 0.05 } } as never;
    const ref = { gain: 0, m: { klRed: 0.03 } } as never;
    expect(scoreKl({ mover: 'red', lambda: 1 }, e, ref)).toBeCloseTo(0, 9);
    expect(scoreKl({ mover: 'red' }, e, ref)).toBeCloseTo(0.02, 9);
  });
});

describe('round 3: PSRO state machine', () => {
  it('adds a significant best response to the population, fills the matrix, re-solves Nash, and converges', () => {
    const st = initState(CAT, { round: 'p', seedBase: 'p', maxSteps: 8, algo: 'psro', lambda: 0, esN: 0 });
    st.screenGames = 400; st.confirmGames = 400; st.bigGames = 800; st.fillGames = 400;
    // 紅方搭車 +15pp；藍方讀湖對搭車 −15pp（對沒搭車的紅方 +5pp）
    const eff = (r: Flags, b: Flags): number => 0.5 + (r.r1Ride86 ? 0.15 : 0) - (b.lakePickSuspicion50 ? (r.r1Ride86 ? 0.15 : -0.05) : 0);
    runRound(st, eff, 200);
    expect(st.done).toBe(true);
    expect(st.pop!.red.length).toBeGreaterThan(1);
    expect(st.M!.every((r) => r.every((v) => v !== null && Number.isFinite(v)))).toBe(true);
    const w = st.nash!.red.reduce((a, b) => a + b, 0);
    expect(w).toBeCloseTo(1, 6);
    expect(st.log.some((s) => s.psro?.added)).toBe(true);
    const md = reportMd(st, { cat: CAT });
    expect(md).toContain('PSRO');
    expect(md).toContain('元賽局 Nash 混合');
    expect(st.log.every((s) => Array.isArray(s.psro?.rows))).toBe(true);
    if (st.log.some((s) => (s.psro?.rows ?? []).length > 0)) expect(md).toContain('第 3 輪新族每個候選');
    expect((finalJson(st) as { nash?: unknown }).nash).toBeTruthy();
    // 混合的參照：兩個以上成員時 mixtureOf 回傳格子
    const mix = mixtureOf(st, 'red');
    if (st.nash!.red.filter((x) => x > 0).length > 1) expect(mix.mix?.length).toBe(20);
  });
});
