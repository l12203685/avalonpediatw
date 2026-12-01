/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 自我改進的評估器（固定、改進的一方不能改；`docs/ai/rsi/README.md`、門檻在 `docs/ai/rsi/gates.json`）：
 * 母體和變體各自跑過 `arenaEval.ts`（同一組種子）與 `replayFidelity.ts`（同一組真人局）之後，成對比較、套固定的門檻，
 * 寫出一列 `docs/ai/rsi/archive.json` 的紀錄。
 *
 *   cd packages/server && npx tsx scripts/knights/rsi/evaluate.ts \
 *       --parent-arena P/arena.json --variant-arena V/arena.json --parent-replay P/replay.json --variant-replay V/replay.json \
 *       [--oos DIR/fidelity_oos.json] [--strength-good V/arena-good.json --strength-evil V/arena-evil.json] \
 *       --id rsi-0002 --parent rsi-0001 --kind model|code|knobs --summary "改了什麼" [--ref 分支或 sha] [--knobs '{"KNIGHT_MODEL":"v5"}'] \
 *       --out row.json [--archive ../../docs/ai/rsi/archive.json]
 *
 * --archive：把這一列加到 archive.json 最後（只能加列；同一個 id 以最後一列為準）。status 只會寫 passed／failed（「採用」要人合併 PR 才算）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { seededRandom } from '../../../src/ai/benchmark/agreement';
import type { ArenaRun } from './arenaEval';
import type { ReplayRun } from './replayFidelity';

const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..');
const GATES = path.join(REPO, 'docs', 'ai', 'rsi', 'gates.json');

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const load = <T>(p: string | undefined): T | undefined => (p ? JSON.parse(fs.readFileSync(p, 'utf8')) as T : undefined);

interface Gates {
  reference: { threeRed: number; merlinKilled: number; threeBlue: number; threeBlueReached: number; assassinHit: number };
  bootstrap: number;
  fidelityMinPoints: number;
  /** 點估計門檻：這幾個距離比母體多超過這麼多（比例）就不過，不管顯不顯著（gates.json v2 起）。 */
  pointWorseMax?: Partial<Record<'distSplit' | 'dist3Blue' | 'distHit', number>>;
}

export interface Interval { value: number; lo: number; hi: number }
const r2 = (x: number): number => Math.round(x * 100) / 100;
const pct = (x: number): number => r2(x * 100);

function quant(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)))];
}

interface AStats {
  threeRed: number; merlinKilled: number; threeBlue: number; threeBlueReached: number; assassinHit: number;
  distSplit: number; dist3Blue: number; distHit: number; showBadRate: number;
}

/** 一組局的結局統計。 */
function arenaStats(rs: ArenaRun['results'], ref: Gates['reference']): AStats {
  const n = rs.length || 1;
  const red = rs.filter((r) => r.outcome === 'threeRed').length / n;
  const mk = rs.filter((r) => r.outcome === 'merlinKilled').length / n;
  const tb = rs.filter((r) => r.outcome === 'threeBlue').length / n;
  const reached = mk + tb;
  const hit = reached > 0 ? mk / reached : 0;
  const sb = rs.reduce((s, r) => s + r.rules.showBad, 0);
  const sbn = rs.reduce((s, r) => s + r.rules.showBadSpots, 0);
  return {
    threeRed: red, merlinKilled: mk, threeBlue: tb, threeBlueReached: reached, assassinHit: hit,
    distSplit: 0.5 * (Math.abs(red - ref.threeRed) + Math.abs(mk - ref.merlinKilled) + Math.abs(tb - ref.threeBlue)),
    dist3Blue: Math.abs(reached - ref.threeBlueReached),
    distHit: Math.abs(hit - ref.assassinHit),
    showBadRate: sbn ? sb / sbn : 0,
  };
}

/** 成對（同一個種子）重抽樣：變體 − 母體。 */
function pairedArena(p: ArenaRun, v: ArenaRun, g: Gates): { parent: AStats; variant: AStats; diff: Record<keyof AStats, Interval> } {
  const bySeed = new Map(p.results.map((r) => [r.seed, r]));
  const pairs = v.results.filter((r) => bySeed.has(r.seed)).map((r) => [bySeed.get(r.seed)!, r] as const);
  const P = pairs.map(([a]) => a); const V = pairs.map(([, b]) => b);
  const sp = arenaStats(P, g.reference); const sv = arenaStats(V, g.reference);
  const rand = seededRandom('rsi-arena-bootstrap');
  const keys = Object.keys(sp) as Array<keyof AStats>;
  const boot: Record<string, number[]> = Object.fromEntries(keys.map((k) => [k, []]));
  for (let b = 0; b < g.bootstrap; b++) {
    const idx = pairs.map(() => Math.floor(rand() * pairs.length));
    const bp = arenaStats(idx.map((i) => P[i]), g.reference); const bv = arenaStats(idx.map((i) => V[i]), g.reference);
    for (const k of keys) boot[k].push(bv[k] - bp[k]);
  }
  const diff = Object.fromEntries(keys.map((k) => [k, { value: sv[k] - sp[k], lo: quant(boot[k], 0.025), hi: quant(boot[k], 0.975) }])) as Record<keyof AStats, Interval>;
  return { parent: sp, variant: sv, diff };
}

/** 重播一致度，成對（同一局）重抽樣：變體 − 母體。 */
function pairedReplay(p: ReplayRun, v: ReplayRun, g: Gates): Record<string, { n: number; parent: number; variant: number; diff: Interval }> {
  const games = Object.keys(p.perGame).filter((k) => v.perGame[k]);
  const cells = new Set<string>(['overall']);
  for (const k of games) for (const c of Object.keys(p.perGame[k])) cells.add(c);
  const get = (run: ReplayRun, game: string, cell: string): [number, number] => {
    const c = run.perGame[game] ?? {};
    if (cell !== 'overall') return c[cell] ?? [0, 0];
    let n = 0; let h = 0;
    for (const [k, [a, b]] of Object.entries(c)) if (k === 'vote' || k === 'team.top1' || k === 'lake.top1' || k === 'assassin') { n += a; h += b; }
    return [n, h];
  };
  const rate = (run: ReplayRun, gs: readonly string[], cell: string): [number, number] => {
    let n = 0; let h = 0;
    for (const k of gs) { const [a, b] = get(run, k, cell); n += a; h += b; }
    return [n, n ? h / n : 0];
  };
  const rand = seededRandom('rsi-replay-bootstrap');
  const boots = Array.from({ length: g.bootstrap }, () => games.map(() => games[Math.floor(rand() * games.length)]));
  const out: Record<string, { n: number; parent: number; variant: number; diff: Interval }> = {};
  for (const cell of [...cells].sort()) {
    const [n, rp] = rate(p, games, cell); const [, rv] = rate(v, games, cell);
    const ds = boots.map((bg) => rate(v, bg, cell)[1] - rate(p, bg, cell)[1]);
    out[cell] = { n, parent: rp, variant: rv, diff: { value: rv - rp, lo: quant(ds, 0.025), hi: quant(ds, 0.975) } };
  }
  return out;
}

const iv = (x: Interval, f = pct): { value: number; lo: number; hi: number } => ({ value: f(x.value), lo: f(x.lo), hi: f(x.hi) });

function main(): void {
  const g = JSON.parse(fs.readFileSync(GATES, 'utf8')) as Gates;
  const pa = load<ArenaRun>(arg('--parent-arena')); const va = load<ArenaRun>(arg('--variant-arena'));
  const pr = load<ReplayRun>(arg('--parent-replay')); const vr = load<ReplayRun>(arg('--variant-replay'));
  if (!pa || !va || !pr || !vr) throw new Error('need --parent-arena --variant-arena --parent-replay --variant-replay');
  const oos = load<{ cells: Record<string, { n: number; rate: Record<string, number>; diff: Record<string, { pp: number; lo: number; hi: number }> }>; models: string[] }>(arg('--oos'));
  const arena = pairedArena(pa, va, g);
  const replay = pairedReplay(pr, vr, g);
  const hard = va.results.reduce((s, r) => ({ a0: s.a0 + r.rules.a0, a1: s.a1 + r.rules.a1, blueFail: s.blueFail + r.rules.blueFail, a0Spots: s.a0Spots + r.rules.a0Spots, a1Spots: s.a1Spots + r.rules.a1Spots }),
    { a0: 0, a1: 0, blueFail: 0, a0Spots: 0, a1Spots: 0 });
  const hardParent = pa.results.reduce((s, r) => ({ a0: s.a0 + r.rules.a0, a1: s.a1 + r.rules.a1, blueFail: s.blueFail + r.rules.blueFail }), { a0: 0, a1: 0, blueFail: 0 });

  const why: string[] = [];
  const gHard = hard.a0 === 0 && hard.a1 === 0 && hard.blueFail === 0;
  if (!gHard) why.push(`硬規則：A0 ${hard.a0}、A1 ${hard.a1}、藍方出失敗 ${hard.blueFail}（母體 ${hardParent.a0}／${hardParent.a1}／${hardParent.blueFail}）`);
  let gFid = true;
  for (const [cell, c] of Object.entries(replay)) {
    if (c.n >= g.fidelityMinPoints && c.diff.hi < 0) { gFid = false; why.push(`重播一致度 ${cell}：${pct(c.diff.value)}pp [${pct(c.diff.lo)}, ${pct(c.diff.hi)}]`); }
  }
  if (oos) {
    const vname = oos.models[oos.models.length - 1];
    for (const [cell, c] of Object.entries(oos.cells)) {
      const d = c.diff[vname];
      if (d && c.n >= g.fidelityMinPoints && d.hi < 0) { gFid = false; why.push(`樣本外一致度 ${cell}：${d.pp}pp [${d.lo}, ${d.hi}]`); }
    }
  }
  let gSplit = true;
  for (const k of ['distSplit', 'dist3Blue', 'distHit'] as const) {
    if (arena.diff[k].lo > 0) { gSplit = false; why.push(`離基準更遠 ${k}：+${pct(arena.diff[k].value)}pp [${pct(arena.diff[k].lo)}, ${pct(arena.diff[k].hi)}]`); }
    const max = g.pointWorseMax?.[k];
    if (max !== undefined && arena.diff[k].value > max) {
      gSplit = false;
      why.push(`離基準更遠 ${k}（點估計）：+${pct(arena.diff[k].value)}pp > ${pct(max)}pp`);
    }
  }
  const gShow = !(arena.diff.showBadRate.lo > 0);
  if (!gShow) why.push(`表壞認定違反率變高：+${pct(arena.diff.showBadRate.value)}pp`);
  const passed = gHard && gFid && gSplit && gShow;

  const strength: Record<string, unknown> = {};
  for (const side of ['good', 'evil'] as const) {
    const s = load<ArenaRun>(arg(`--strength-${side}`));
    if (!s) continue;
    const bySeed = new Map(pa.results.map((r) => [r.seed, r]));
    const pairs = s.results.filter((r) => bySeed.has(r.seed)).map((r) => [bySeed.get(r.seed)!, r] as const);
    const win = (o: string): number => ((side === 'good') === (o === 'threeBlue') ? 1 : 0);
    const d = pairs.map(([a, b]) => win(b.outcome) - win(a.outcome));
    const rand = seededRandom(`rsi-strength-${side}`);
    const bs = Array.from({ length: g.bootstrap }, () => { let t = 0; for (let i = 0; i < d.length; i++) t += d[Math.floor(rand() * d.length)]; return t / d.length; });
    const mean = d.reduce((x, y) => x + y, 0) / (d.length || 1);
    strength[side] = { games: pairs.length, parentWin: pct(pairs.reduce((x, [a]) => x + win(a.outcome), 0) / (pairs.length || 1)),
      variantWin: pct(pairs.reduce((x, [, b]) => x + win(b.outcome), 0) / (pairs.length || 1)), diffPp: iv({ value: mean, lo: quant(bs, 0.025), hi: quant(bs, 0.975) }) };
  }

  const row = {
    id: arg('--id') ?? 'unnamed', parent: arg('--parent') ?? null, kind: arg('--kind') ?? 'code', ref: arg('--ref') ?? null,
    knobs: arg('--knobs') ? JSON.parse(arg('--knobs')!) as Record<string, string> : {}, summary: arg('--summary') ?? '',
    date: new Date().toISOString(),
    metrics: {
      fidelity: {
        replay: Object.fromEntries(Object.entries(replay).map(([k, c]) => [k, { n: c.n, parent: pct(c.parent), variant: pct(c.variant), diffPp: iv(c.diff) }])),
        ...(oos ? { oos: oos.cells } : {}),
      },
      arena: {
        games: va.results.length,
        variant: { threeRed: pct(arena.variant.threeRed), merlinKilled: pct(arena.variant.merlinKilled), threeBlue: pct(arena.variant.threeBlue), threeBlueReached: pct(arena.variant.threeBlueReached), assassinHit: pct(arena.variant.assassinHit) },
        parent: { threeRed: pct(arena.parent.threeRed), merlinKilled: pct(arena.parent.merlinKilled), threeBlue: pct(arena.parent.threeBlue), threeBlueReached: pct(arena.parent.threeBlueReached), assassinHit: pct(arena.parent.assassinHit) },
        distance: { split: iv(arena.diff.distSplit), threeBlue: iv(arena.diff.dist3Blue), assassinHit: iv(arena.diff.distHit) },
        ...(Object.keys(strength).length ? { strength } : {}),
      },
      hard,
      showBad: { parent: r2(arena.parent.showBadRate * 1000), variant: r2(arena.variant.showBadRate * 1000), unit: '‰（非強制局的提議／贊成／湖）', diffPp: iv(arena.diff.showBadRate) },
      score: { parent: r2(100 * (replay.overall?.parent ?? 0) - 100 * arena.parent.distSplit), variant: r2(100 * (replay.overall?.variant ?? 0) - 100 * arena.variant.distSplit) },
    },
    gates: { hard: gHard, fidelity: gFid, split: gSplit, showBad: gShow },
    status: passed ? 'passed' : 'failed',
    why,
  };
  const out = arg('--out');
  if (out) fs.writeFileSync(out, `${JSON.stringify(row, null, 1)}\n`);
  const archive = arg('--archive');
  if (archive) {
    const a = JSON.parse(fs.readFileSync(archive, 'utf8')) as { variants: Array<{ id: string }> };
    a.variants = [...a.variants, row]; // 只能加列：同一個 id 以最後一列為準（autoPrior.ts）
    fs.writeFileSync(archive, `${JSON.stringify(a, null, 1)}\n`);
  }
  console.log(JSON.stringify({ id: row.id, status: row.status, gates: row.gates, why }, null, 1));
}

if (require.main === module) main();
