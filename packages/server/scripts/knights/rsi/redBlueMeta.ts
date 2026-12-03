/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 紅藍互相剝削（RSI 第 2 層，`docs/ai/rsi/RED_BLUE.md`）的評估器：把 `redBlueSim.ts` 各份的結果合起來 →
 *   1. 每一組（紅方打法 × 藍方打法）的紅方勝率、三種結局（同一批種子 → 成對）；
 *   2. 讀鎖的刺客：每一個紅方打法另外加一個「＋讀鎖」版本（刺殺改用 `lockAssassin.ts`，用那一列全部藍方打法的局學、兩折交叉）——
 *      刺殺是最後一步，換刺客不改變前面任何一步，所以直接在同一批局上換掉刺殺的結果（不用重打）；
 *   3. 元遊戲（零和：紅方要勝率高、藍方要低）的均衡（虛擬對局 fictitious play），和「可被剝削的量」：
 *      現行（預設 × 預設）被對方最好的打法多贏幾個百分點；均衡的總剝削量（NashConv）；
 *   4. 雙預言機（double oracle，PSRO 在已經打過的打法裡的版本）：從 {預設} 出發，每一步各加對方均衡下最好的打法，直到兩邊都 < ε；
 *   5. 錨（像真人）：每一組的三種結局對強者真人局基準（`docs/ai/rsi/gates.json`，評估器不能改）的總變異距離；
 *      和預設比點估計多超過 `pointWorseMax.distSplit` 的打法標「不像」，另外解一次只用像的打法的均衡。
 *
 *   cd packages/server && npx tsx scripts/knights/rsi/redBlueMeta.ts --config CFG.json --in DIR [--json OUT.json] [--md OUT.md] [--eps 0.005]
 *
 * 輸出只有合計數字。
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';
import { gameOfCompact, type CompactGame, type SimConfig } from './redBlueSim';
import { fitLockTable, lockPick, lockPickIfSure } from './lockAssassin';
import { reachedAssassination } from './lockFeatures';

const argv = process.argv.slice(2);
const arg = (name: string, d?: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : d; };

type Row = [number, number, string, CompactGame | null];

/** 零和矩陣遊戲（列 = 紅方，取最大；行 = 藍方，取最小）的近似均衡：虛擬對局。 */
export function solveZeroSum(M: readonly (readonly number[])[], iters = 20000): { red: number[]; blue: number[]; value: number } {
  const R = M.length; const C = M[0].length;
  const rc = new Array<number>(R).fill(0); const cc = new Array<number>(C).fill(0);
  const rowPay = new Array<number>(R).fill(0); const colPay = new Array<number>(C).fill(0);
  let r = 0; let c = 0;
  for (let t = 0; t < iters; t++) {
    rc[r]++; cc[c]++;
    for (let i = 0; i < R; i++) rowPay[i] += M[i][c];
    for (let j = 0; j < C; j++) colPay[j] += M[r][j];
    r = rowPay.indexOf(Math.max(...rowPay));
    c = colPay.indexOf(Math.min(...colPay));
  }
  const red = rc.map((x) => x / iters); const blue = cc.map((x) => x / iters);
  let value = 0;
  for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) value += red[i] * blue[j] * M[i][j];
  return { red, blue, value };
}

/** 一組混合策略的總剝削量：紅方最好的反應比均衡多多少 ＋ 藍方最好的反應比均衡少多少。 */
export function exploitability(M: readonly (readonly number[])[], red: readonly number[], blue: readonly number[]): { redGain: number; blueGain: number; value: number } {
  const R = M.length; const C = M[0].length;
  let value = 0;
  for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) value += red[i] * blue[j] * M[i][j];
  let bestRow = -Infinity;
  for (let i = 0; i < R; i++) { let v = 0; for (let j = 0; j < C; j++) v += blue[j] * M[i][j]; bestRow = Math.max(bestRow, v); }
  let bestCol = Infinity;
  for (let j = 0; j < C; j++) { let v = 0; for (let i = 0; i < R; i++) v += red[i] * M[i][j]; bestCol = Math.min(bestCol, v); }
  return { redGain: bestRow - value, blueGain: value - bestCol, value };
}

/** 雙預言機：從 (0, 0) 出發，在限制的打法集合裡解均衡，各加一個對方均衡下最好的打法，直到兩邊增益都 < eps。 */
export function doubleOracle(M: readonly (readonly number[])[], eps: number): { steps: { reds: number[]; blues: number[]; value: number; redGain: number; blueGain: number; addRed: number | null; addBlue: number | null }[] } {
  const reds = [0]; const blues = [0];
  const steps = [];
  for (let k = 0; k < 50; k++) {
    const sub = reds.map((i) => blues.map((j) => M[i][j]));
    const sol = solveZeroSum(sub);
    const red = new Array<number>(M.length).fill(0); const blue = new Array<number>(M[0].length).fill(0);
    reds.forEach((i, a) => { red[i] = sol.red[a]; });
    blues.forEach((j, b) => { blue[j] = sol.blue[b]; });
    const ex = exploitability(M, red, blue);
    let addRed: number | null = null; let addBlue: number | null = null;
    if (ex.redGain > eps) {
      let best = -Infinity;
      for (let i = 0; i < M.length; i++) { let v = 0; for (let j = 0; j < M[0].length; j++) v += blue[j] * M[i][j]; if (v > best) { best = v; addRed = i; } }
      if (addRed !== null && reds.includes(addRed)) addRed = null;
    }
    if (ex.blueGain > eps) {
      let best = Infinity;
      for (let j = 0; j < M[0].length; j++) { let v = 0; for (let i = 0; i < M.length; i++) v += red[i] * M[i][j]; if (v < best) { best = v; addBlue = j; } }
      if (addBlue !== null && blues.includes(addBlue)) addBlue = null;
    }
    steps.push({ reds: [...reds], blues: [...blues], value: sol.value, redGain: ex.redGain, blueGain: ex.blueGain, addRed, addBlue });
    if (addRed === null && addBlue === null) break;
    if (addRed !== null) reds.push(addRed);
    if (addBlue !== null) blues.push(addBlue);
  }
  return { steps };
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** 成對差（同一批局）的平均與 95% 區間。 */
function pairedDiff(a: readonly number[], b: readonly number[], B = 1000): [number, number, number] {
  const n = a.length;
  const d = a.map((x, k) => b[k] - x);
  const mean = d.reduce((s, x) => s + x, 0) / n;
  const rnd = mulberry(1203);
  const bs: number[] = [];
  for (let k = 0; k < B; k++) { let s = 0; for (let t = 0; t < n; t++) s += d[Math.floor(rnd() * n)]; bs.push(s / n); }
  bs.sort((x, y) => x - y);
  return [mean, bs[Math.floor(0.025 * B)], bs[Math.floor(0.975 * B)]];
}

const pp = (x: number): string => `${x >= 0 ? '+' : ''}${(100 * x).toFixed(1)}`;
const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;

async function main(): Promise<void> {
  const cfg = JSON.parse(fs.readFileSync(arg('--config')!, 'utf8')) as SimConfig;
  const dir = arg('--in')!;
  const eps = Number(arg('--eps', '0.005'));
  const gates = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../../docs/ai/rsi/gates.json'), 'utf8')) as {
    reference: { threeRed: number; merlinKilled: number; threeBlue: number }; pointWorseMax: { distSplit: number };
  };
  // 合併
  const cells: Record<string, Map<number, Row>> = {};
  const files = fs.readdirSync(dir, { recursive: true } as never).map(String).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { meta?: { mode?: string }; cells?: Record<string, Row[]> };
    if (!d.cells || d.meta?.mode === 'knights') continue;
    for (const [k, rows] of Object.entries(d.cells)) { const m = cells[k] ?? (cells[k] = new Map()); for (const r of rows) m.set(r[0], r); }
  }
  const redIds = cfg.red.map((r) => r.id); const blueIds = cfg.blue.map((b) => b.id);
  for (const r of redIds) for (const b of blueIds) if (!cells[`${r}|${b}`]) throw new Error(`missing cell ${r}|${b}`);
  // 每一組都有的局
  let common: number[] | null = null;
  for (const m of Object.values(cells)) { const ks = [...m.keys()]; common = common ? common.filter((g) => m.has(g)) : ks; }
  const G = (common ?? []).sort((a, b) => a - b);
  const games: Record<string, (ReplayGame | null)[]> = {};
  const outcome: Record<string, number[]> = {};
  for (const [k, m] of Object.entries(cells)) {
    games[k] = G.map((g) => { const c = m.get(g)![3]; return c ? gameOfCompact(`${k}#${g}`, c) : null; });
    outcome[k] = G.map((g) => m.get(g)![1]);
  }
  // ＋讀鎖：每一個紅方打法，用那一列全部藍方打法的局學（兩折：局號奇偶）。τ = 0：一律照讀鎖刺（「＋鎖」）；
  // τ > 0：讀鎖的頭號候選後驗 ≥ τ 才換掉原本刺客的目標（「＋鎖τ」，例如 ＋鎖50）。
  const taus = ((cfg as SimConfig & { lockTaus?: number[] }).lockTaus ?? [0]);
  const lockTag = (tau: number): string => (tau > 0 ? `+鎖${Math.round(tau * 100)}` : '+鎖');
  const lockOutcome: Record<string, number[]> = {};
  const lockStats: Record<string, { reached: number; engineHit: number; lockHit: number }> = {};
  for (const r of redIds) {
    const pool: ReplayGame[][] = [[], []];
    for (const b of blueIds) games[`${r}|${b}`].forEach((g, t) => { if (g) pool[G[t] % 2].push(g); });
    const tables = [fitLockTable(pool[1]), fitLockTable(pool[0])];
    for (const tau of taus) {
      for (const b of blueIds) {
        const k = `${r}|${b}`;
        const st = { reached: 0, engineHit: 0, lockHit: 0 };
        lockOutcome[`${r}${lockTag(tau)}|${b}`] = outcome[k].map((o, t) => {
          const g = games[k][t];
          if (o === 0 || !g || !reachedAssassination(g)) return o;
          const m = g.seatRoles.indexOf('merlin') + 1;
          const pick = lockPickIfSure(tables[G[t] % 2], g, tau);
          const hit = pick === null ? o === 1 : pick === m;
          st.reached++; if (o === 1) st.engineHit++; if (hit) st.lockHit++;
          return hit ? 1 : 2;
        });
        lockStats[`${r}${lockTag(tau)}|${b}`] = st;
      }
    }
  }
  // 讀鎖的刺客「知道藍方用哪一套」（只學這一組的局）的上限：每個藍方打法被讀鎖剝削多少
  const oracle: Record<string, { reached: number; engineHit: number; lockHit: number }> = {};
  for (const b of blueIds) {
    const k = `${redIds[0]}|${b}`;
    const parts: ReplayGame[][] = [[], []];
    games[k].forEach((g, t) => { if (g) parts[G[t] % 2].push(g); });
    const tables = [fitLockTable(parts[1]), fitLockTable(parts[0])];
    const st = { reached: 0, engineHit: 0, lockHit: 0 };
    games[k].forEach((g, t) => {
      if (!g || outcome[k][t] === 0 || !reachedAssassination(g)) return;
      st.reached++; if (outcome[k][t] === 1) st.engineHit++;
      if (lockPick(tables[G[t] % 2], g) === g.seatRoles.indexOf('merlin') + 1) st.lockHit++;
    });
    oracle[b] = st;
  }
  const allRed = [...redIds, ...taus.flatMap((tau) => redIds.map((r) => `${r}${lockTag(tau)}`))];
  const oc = (r: string, b: string): number[] => (r.includes('+鎖') ? lockOutcome[`${r}|${b}`] : outcome[`${r}|${b}`]);
  const redWin = (r: string, b: string): number[] => oc(r, b).map((o) => (o <= 1 ? 1 : 0));
  const mean = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);
  const M = allRed.map((r) => blueIds.map((b) => mean(redWin(r, b))));
  const ref = gates.reference;
  const tv = (r: string, b: string): number => {
    const o = oc(r, b); const n = o.length;
    const p = [o.filter((x) => x === 0).length / n, o.filter((x) => x === 1).length / n, o.filter((x) => x === 2).length / n];
    return 0.5 * (Math.abs(p[0] - ref.threeRed) + Math.abs(p[1] - ref.merlinKilled) + Math.abs(p[2] - ref.threeBlue));
  };
  const D = allRed.map((r) => blueIds.map((b) => tv(r, b)));
  // 現行被剝削多少（成對）
  const base = redWin(redIds[0], blueIds[0]);
  const redBR = allRed.map((r, i) => ({ r, i, v: M[i][0] })).sort((a, b) => b.v - a.v)[0];
  const blueBR = blueIds.map((b, j) => ({ b, j, v: M[0][j] })).sort((a, b) => a.v - b.v)[0];
  const redGainCI = pairedDiff(base, redWin(redBR.r, blueIds[0]));
  const blueGainCI = pairedDiff(redWin(redIds[0], blueBR.b), base);
  // 均衡與雙預言機（全部打法；只用像的打法）
  const sol = solveZeroSum(M);
  const exNash = exploitability(M, sol.red, sol.blue);
  const dOracle = doubleOracle(M, eps);
  const like = (i: number, j: number): boolean => D[i][j] - D[0][0] <= gates.pointWorseMax.distSplit;
  const likeRed = allRed.map((_, i) => like(i, 0)); const likeBlue = blueIds.map((_, j) => like(0, j));
  const ri = allRed.map((_, i) => i).filter((i) => likeRed[i]); const bj = blueIds.map((_, j) => j).filter((j) => likeBlue[j]);
  const Ma = ri.map((i) => bj.map((j) => M[i][j]));
  const solA = solveZeroSum(Ma);
  const exA = exploitability(Ma, solA.red, solA.blue);
  const summary = {
    generated: new Date().toISOString(), seed: cfg.seed, games: G.length, red: allRed, blue: blueIds,
    flags: { red: Object.fromEntries(cfg.red.map((r) => [r.id, r.flags])), blue: Object.fromEntries(cfg.blue.map((b) => [b.id, b.flags])) },
    matrix: M, dist: D, lockStats, oracle,
    current: { redWin: M[0][0], redBest: { id: redBR.r, gain: redGainCI }, blueBest: { id: blueBR.b, gain: blueGainCI } },
    nash: { red: sol.red, blue: sol.blue, value: sol.value, redGain: exNash.redGain, blueGain: exNash.blueGain },
    doubleOracle: dOracle.steps.map((s) => ({ ...s, reds: s.reds.map((i) => allRed[i]), blues: s.blues.map((j) => blueIds[j]), addRed: s.addRed === null ? null : allRed[s.addRed], addBlue: s.addBlue === null ? null : blueIds[s.addBlue] })),
    anchored: { red: ri.map((i) => allRed[i]), blue: bj.map((j) => blueIds[j]), mixRed: solA.red, mixBlue: solA.blue, value: solA.value, redGain: exA.redGain, blueGain: exA.blueGain },
  };
  const json = arg('--json');
  if (json) fs.writeFileSync(json, JSON.stringify(summary, null, 1));
  const md: string[] = [];
  md.push(`種子 \`${cfg.seed}\`，每一組 ${G.length} 局（同一批種子）。數字 = 紅方勝率；括號 = 三種結局對強者真人局的總變異距離。`, '');
  md.push(`| 紅方 ＼ 藍方 | ${blueIds.join(' | ')} |`, `|---|${blueIds.map(() => '---').join('|')}|`);
  allRed.forEach((r, i) => md.push(`| ${r} | ${blueIds.map((_, j) => `${pct(M[i][j])} (${D[i][j].toFixed(3)})`).join(' | ')} |`));
  md.push('', '讀鎖的刺客（只換刺殺；用那一列全部藍方打法的局學、兩折交叉）：', '', '| 組 | 走到刺殺 | 原本刺中 | 讀鎖刺中 |', '|---|---|---|---|');
  for (const [k, s] of Object.entries(lockStats)) md.push(`| ${k} | ${s.reached} | ${pct(s.engineHit / Math.max(1, s.reached))} | ${pct(s.lockHit / Math.max(1, s.reached))} |`);
  md.push('', '讀鎖的刺客只學這一個藍方打法（上限；紅方 = 預設）：', '', '| 藍方 | 走到刺殺 | 原本刺中 | 讀鎖刺中 |', '|---|---|---|---|');
  for (const [b, s] of Object.entries(oracle)) md.push(`| ${b} | ${s.reached} | ${pct(s.engineHit / Math.max(1, s.reached))} | ${pct(s.lockHit / Math.max(1, s.reached))} |`);
  md.push('', `**現行（${redIds[0]} × ${blueIds[0]}）**：紅方勝率 ${pct(M[0][0])}。`,
    `- 紅方最好的打法 ${redBR.r}：紅方 ${pp(redGainCI[0])} [${pp(redGainCI[1])}, ${pp(redGainCI[2])}]pp`,
    `- 藍方最好的打法 ${blueBR.b}：藍方 ${pp(blueGainCI[0])} [${pp(blueGainCI[1])}, ${pp(blueGainCI[2])}]pp`,
    '', `**均衡**（全部打法）：紅方勝率 ${pct(sol.value)}；紅方混合 ${allRed.map((r, i) => (sol.red[i] > 0.01 ? `${r} ${pct(sol.red[i])}` : '')).filter(Boolean).join('、')}；藍方混合 ${blueIds.map((b, j) => (sol.blue[j] > 0.01 ? `${b} ${pct(sol.blue[j])}` : '')).filter(Boolean).join('、')}；剩下的剝削量 紅 ${pp(exNash.redGain)}／藍 ${pp(exNash.blueGain)}pp。`,
    '', '**雙預言機**：', '', '| 步 | 紅方集合 | 藍方集合 | 均衡紅方勝率 | 紅方還能多贏 | 藍方還能多贏 | 加入 |', '|---|---|---|---|---|---|---|');
  summary.doubleOracle.forEach((s, k) => md.push(`| ${k} | ${s.reds.join('、')} | ${s.blues.join('、')} | ${pct(s.value)} | ${pp(s.redGain)} | ${pp(s.blueGain)} | ${[s.addRed, s.addBlue].filter(Boolean).join('、') || '—'} |`));
  md.push('', `**只用像真人的打法**（結局距離比預設多 ≤ ${gates.pointWorseMax.distSplit * 100}pp）：紅方 ${summary.anchored.red.join('、')}；藍方 ${summary.anchored.blue.join('、')}；均衡紅方勝率 ${pct(solA.value)}，剩下 紅 ${pp(exA.redGain)}／藍 ${pp(exA.blueGain)}pp。`);
  const mdPath = arg('--md');
  if (mdPath) fs.writeFileSync(mdPath, md.join('\n') + '\n');
  console.log(md.join('\n'));
}

if (require.main === module) void main().catch((e) => { console.error(e); process.exit(1); });
