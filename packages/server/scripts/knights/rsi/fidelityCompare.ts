/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 自我改進第 1 層：兩份（或更多）全體模型在「沒看過的真人局」上的一致度，成對比較（`docs/ai/rsi/README.md`）。
 *
 *   cd packages/server && npx tsx scripts/knights/rsi/fidelityCompare.ts --in DIR/extract3.json \
 *       --model ref=DIR/ref_time.json --model v5=DIR/v5_time.json [--bootstrap 1000] [--json out.json]
 *
 * 第一個 --model 是對照組。只算 time = 1（依日期排在後 30%）的真人決策點（模型擬合時沒看過這些局）：
 *   投票（每一張票）、派隊（現在的評估範圍：第 3 局起的每一次 ＋ 第 1、2 局的第 5 次；第一名完全一樣）、湖中對象（第一名）。
 * 只用全體那一層（不套每人那一層：每人那一層是對 v4 擬合的，兩邊都不套才公平）；打分函式和上場同一組（`fidelityV4.ts`）。
 * 差 = 模型 − 對照組（百分點），95% 區間 = 依局重抽樣（同一局的決策點一起抽）。
 * 輸出只有彙總數字（沒有玩家名字），可以進 repo。
 */
import * as fs from 'fs';
import { teamInScope, TEAM_SCOPE, type Job3, type Meta3, type Rec3 } from '../../../src/arena/fidelityV3';
import { predictWith4, type Action4 } from '../../../src/arena/fidelityV4';
import type { Model4 } from '../../../src/arena/imitation4';
import { seededRandom } from '../../../src/ai/benchmark/agreement';

const argv = process.argv.slice(2);
const arg = (name: string, dflt?: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; };
const args = (name: string): string[] => argv.flatMap((v, i) => (v === name ? [argv[i + 1]] : []));

export interface CompareCell { n: number; rate: Record<string, number>; diff: Record<string, { pp: number; lo: number; hi: number }> }
export interface CompareResult { scope: string; split: string; games: number; models: string[]; baseline: string; cells: Record<string, CompareCell> }

const eq = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && [...a].sort((x, y) => x - y).every((v, i) => v === [...b].sort((x, y) => x - y)[i]);

export function compareModels(ex: { jobs: Job3[]; records: Array<Rec3 | Meta3 | { t: string }> }, models: Array<[string, Model4]>, B: number): CompareResult {
  const role = new Map<number, string>();
  for (const r of ex.records) if (r.t === 'M') role.set((r as Meta3).j, (r as Meta3).role);
  const use = new Set<Action4>(['vote', 'team', 'lake']);
  const v3 = { team: {}, vote: {}, lakeTarget: {} };
  const names = models.map(([n]) => n);
  // 每一局：cell → [n, 每個模型的命中數…]
  const perGame = new Map<string, Map<string, number[]>>();
  const add = (game: string, cell: string, hits: boolean[]): void => {
    let g = perGame.get(game); if (!g) { g = new Map(); perGame.set(game, g); }
    let v = g.get(cell); if (!v) { v = new Array(1 + hits.length).fill(0); g.set(cell, v); }
    v[0]++;
    hits.forEach((h, i) => { if (h) v![i + 1]++; });
  };
  for (const r0 of ex.records) {
    if (r0.t !== 'V' && r0.t !== 'T' && r0.t !== 'L') continue;
    const r = r0 as Rec3;
    const job = ex.jobs[r.j];
    if (!job || job.time !== 1) continue;
    const ro = role.get(r.j);
    if (!ro) continue;
    if (r.t === 'T' && (!teamInScope(r) || !r.S4)) continue;
    if (r.t === 'V' && !r.x4) continue;
    if (r.t === 'L' && !r.X4) continue;
    const hits = models.map(([, m]) => {
      const p = predictWith4({ model: m, layer: null, withPlayer: false, use, v3, pairOf: new Map() }, r, ro);
      if (r.t === 'T') return eq((p as number[][])[0] ?? [], r.h);
      if (r.t === 'L') return (p as number[])[0] === r.h;
      return p === r.h;
    });
    const cell = r.t === 'T' ? 'team.top1' : r.t === 'L' ? 'lake.top1' : 'vote';
    add(job.g, cell, hits);
    add(job.g, 'overall', hits);
    if (r.t === 'V') add(job.g, `vote.${['merlin', 'percival', 'loyal'].includes(ro) ? 'blue' : 'red'}`, hits);
  }
  const games = [...perGame.keys()];
  const cellNames = [...new Set(games.flatMap((g) => [...perGame.get(g)!.keys()]))].sort();
  const sum = (gs: readonly string[], cell: string): number[] => {
    const s = new Array(1 + models.length).fill(0);
    for (const g of gs) { const v = perGame.get(g)!.get(cell); if (v) v.forEach((x, i) => { s[i] += x; }); }
    return s;
  };
  const cells: Record<string, CompareCell> = {};
  const rand = seededRandom('rsi-fidelity-bootstrap');
  const boots: string[][] = Array.from({ length: B }, () => games.map(() => games[Math.floor(rand() * games.length)]));
  for (const cell of cellNames) {
    const s = sum(games, cell);
    const rate: Record<string, number> = {};
    names.forEach((n, i) => { rate[n] = s[0] ? s[i + 1] / s[0] : 0; });
    const diff: CompareCell['diff'] = {};
    for (let i = 1; i < names.length; i++) {
      const ds = boots.map((bg) => { const t = sum(bg, cell); return t[0] ? (t[i + 1] - t[1]) / t[0] : 0; }).sort((a, b) => a - b);
      const q = (p: number): number => ds[Math.min(ds.length - 1, Math.max(0, Math.floor(p * ds.length)))];
      const pp = (x: number): number => Math.round(x * 10000) / 100;
      diff[names[i]] = { pp: pp(rate[names[i]] - rate[names[0]]), lo: pp(q(0.025)), hi: pp(q(0.975)) };
    }
    Object.keys(rate).forEach((k) => { rate[k] = Math.round(rate[k] * 10000) / 10000; });
    cells[cell] = { n: s[0], rate, diff };
  }
  return { scope: TEAM_SCOPE, split: 'time=1（依日期排的後 30% 真人局）', games: games.length, models: names, baseline: names[0], cells };
}

function main(): void {
  const inp = arg('--in');
  if (!inp) throw new Error('--in extract3.json is required');
  const models = args('--model').map((s) => { const [n, p] = s.split('='); return [n, JSON.parse(fs.readFileSync(p, 'utf8')) as Model4] as [string, Model4]; });
  if (models.length < 2) throw new Error('need at least two --model name=path');
  const ex = JSON.parse(fs.readFileSync(inp, 'utf8')) as { jobs: Job3[]; records: Array<Rec3 | Meta3> };
  const res = compareModels(ex, models, Number(arg('--bootstrap', '1000')));
  const out = arg('--json');
  if (out) fs.writeFileSync(out, `${JSON.stringify(res, null, 1)}\n`);
  console.log(JSON.stringify(res, null, 1));
}

if (require.main === module) main();
