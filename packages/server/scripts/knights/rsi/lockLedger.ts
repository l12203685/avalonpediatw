/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 鎖定帳（紅藍互相剝削第 1 步，`docs/ai/rsi/RED_BLUE.md`）：每一種「動作 × 局面」，做這個動作的人是什麼角色的機率 P(角色 | 動作, 局面)，
 * 真人（全部、強者桌）和 AI（百科AI 引擎全桌、AI騎士 全桌）各算一次。
 *
 *   cd packages/server && npx tsx scripts/knights/rsi/lockLedger.ts --ai 引擎=FILE[,FILE...] [--ai AI騎士=FILE...] [--cell R0|B0] \
 *       --json OUT.json [--md OUT.md] [--min-n 30]
 *
 * FILE = `redBlueSim.ts` 的輸出（`--cell` 選哪一組，預設第一組）。真人 = games_cache.json（強者桌 = 桌上強度 S ≥ 65，第 1G 節）。
 * 「鎖」：
 *   - 梅林鎖：藍方做這個動作時，是梅林的機率 ≥ 60%（隨機 = 1/6 ≈ 17%）→ 刺客看到就幾乎可以認定；
 *   - 紅方鎖：做這個動作的人是紅的機率 ≥ 90%；
 *   - 固定：某個有能力的角色（梅林、派西、紅）在這個局面幾乎只做這一件事（AI ≥ 97%，真人全部 < 90%）→ 對手看幾局就學得會。
 * 另外量「讀鎖的刺客」（`lockAssassin.ts`，兩折交叉）比原本的刺客多刺中幾次，和一個「讀紅的藍方」（同樣的做法、目標換成紅）前 4 名裡有幾個紅。
 * 輸出只有合計數字（沒有名字、沒有單局紀錄）。
 */
import * as fs from 'fs';
import type { ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';
import type { DatasetHeader, DatasetTuple } from '../../../src/ai/benchmark/datasetReplay';
import { humanGamesFromDataset } from '../../../src/ai/infl/strongData';
import { loadStrongCohorts } from '../../strongCohort';
import { roleGroup, seatEvents, isRed } from './lockFeatures';
import { crossFitAssassin } from './lockAssassin';
import { gameOfCompact, type CompactGame } from './redBlueSim';

const argv = process.argv.slice(2);
const arg = (name: string, d?: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : d; };
const args = (name: string): string[] => argv.flatMap((a, i) => (a === name ? [argv[i + 1]] : []));

type Group = 'merlin' | 'percival' | 'loyal' | 'red';

export interface LedgerRow { cls: string; n: Record<Group, number> }
export interface SourceLedger {
  games: number;
  rows: Record<string, Record<Group, number>>;
  /** 局面（動作換成 *）× 角色 的次數，拿來算 P(動作 | 局面, 角色)。 */
  situations: Record<string, Record<Group, number>>;
  assassin: { reached: number; actualHit: number; lockHit: number; meanPosterior: number; diff: [number, number, number] };
  redFinder: { top4Red: number; chance: number };
}

/** 動作分類 → [局面, 動作]。 */
export function splitAction(cls: string): [string, string] {
  const f = cls.split('|');
  if (f[0] === 'V') { const a = f[4]; f[4] = '*'; return [f.join('|'), a]; }
  if (f[0] === 'P') { const a = f[3]; f[3] = '*'; return [f.join('|'), a]; }
  if (f[0] === 'P2after1ok' || f[0] === 'Pbite') { const a = f[1]; f[1] = '*'; return [f.join('|'), a]; }
  if (f[0] === 'L') { const a = `${f[1]}|${f[2]}`; return [`L|*|*|${f[3]}`, a]; }
  return [cls, ''];
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** 成對差的 95% 區間（依局重抽樣）。 */
export function pairedCI(pairs: readonly [number, number][], B = 1000): [number, number, number] {
  const n = pairs.length;
  if (!n) return [0, 0, 0];
  const d = pairs.map(([a, b]) => b - a);
  const mean = d.reduce((s, x) => s + x, 0) / n;
  const rnd = mulberry(20261203);
  const bs: number[] = [];
  for (let b = 0; b < B; b++) { let s = 0; for (let k = 0; k < n; k++) s += d[Math.floor(rnd() * n)]; bs.push(s / n); }
  bs.sort((x, y) => x - y);
  return [mean, bs[Math.floor(0.025 * B)], bs[Math.floor(0.975 * B)]];
}

/** 讀紅的藍方（離線）：同樣的對數比加總，目標 = 紅；每一局前 4 名有幾個紅（隨機 = 4 × 4/10）。兩折交叉。 */
function redFinder(games: readonly ReplayGame[]): { top4Red: number; chance: number } {
  const fit = (gs: readonly ReplayGame[]): Map<string, [number, number]> => {
    const m = new Map<string, [number, number]>();
    for (const g of gs) for (const e of seatEvents(g, 'red')) {
      const c = m.get(e.cls) ?? [0, 0];
      if (isRed(g.seatRoles[e.seat - 1])) c[0]++; else c[1]++;
      m.set(e.cls, c);
    }
    return m;
  };
  const parts: ReplayGame[][] = [[], []];
  games.forEach((g, i) => parts[i % 2].push(g));
  const tables = [fit(parts[1]), fit(parts[0])];
  let hits = 0; let n = 0;
  games.forEach((g, i) => {
    const t = tables[i % 2];
    const reds = g.seatRoles.filter((r) => isRed(r)).length;
    const blues = g.playerCount - reds;
    const score = new Array<number>(g.playerCount + 1).fill(0);
    // 只用公開紀錄：分類裡刺客視角的「髒不髒」藍方看不到 → 用真相以外的部分（去掉最後的 c／v／m）。
    const pub = new Map<string, [number, number]>();
    for (const [k, v] of t) { const key = k.replace(/\|[cvm]$/, ''); const c = pub.get(key) ?? [0, 0]; c[0] += v[0]; c[1] += v[1]; pub.set(key, c); }
    for (const e of seatEvents(g, 'red')) {
      const c = pub.get(e.cls.replace(/\|[cvm]$/, ''));
      if (!c || c[0] + c[1] < 20) continue;
      score[e.seat] += Math.log((c[0] + 1) / (reds * games.length / 2 + 2)) - Math.log((c[1] + 1) / (blues * games.length / 2 + 2));
    }
    const order = Array.from({ length: g.playerCount }, (_, k) => k + 1).sort((a, b) => score[b] - score[a] || a - b);
    hits += order.slice(0, 4).filter((s) => isRed(g.seatRoles[s - 1])).length;
    n++;
  });
  return { top4Red: n ? hits / n : 0, chance: 4 * 0.4 };
}

export function ledgerOf(games: readonly ReplayGame[], humans: boolean): SourceLedger {
  const rows: Record<string, Record<Group, number>> = {};
  const situations: Record<string, Record<Group, number>> = {};
  const zero = (): Record<Group, number> => ({ merlin: 0, percival: 0, loyal: 0, red: 0 });
  for (const g of games) {
    for (const e of seatEvents(g, 'truth')) {
      const grp = roleGroup(g.seatRoles[e.seat - 1]);
      (rows[e.cls] ??= zero())[grp]++;
      (situations[splitAction(e.cls)[0]] ??= zero())[grp]++;
    }
  }
  const forAssassin = humans ? games.filter((g) => g.assassinTargetSeat) : games;
  const ae = crossFitAssassin(forAssassin, (_g, i) => i % 2);
  return {
    games: games.length, rows, situations,
    assassin: { reached: ae.reached, actualHit: ae.reached ? ae.actualHits / ae.reached : 0, lockHit: ae.reached ? ae.lockHits / ae.reached : 0, meanPosterior: ae.meanPosterior, diff: pairedCI(ae.pairs) },
    redFinder: redFinder(games),
  };
}

export const pMerlinAmongBlue = (n: Record<Group, number>): number => { const b = n.merlin + n.percival + n.loyal; return b ? n.merlin / b : 0; };
export const pRed = (n: Record<Group, number>): number => { const t = n.merlin + n.percival + n.loyal + n.red; return t ? n.red / t : 0; };
const blueN = (n: Record<Group, number>): number => n.merlin + n.percival + n.loyal;

export function loadAiGames(spec: string, cell?: string): ReplayGame[] {
  const out: ReplayGame[] = [];
  for (const f of spec.split(',')) {
    const d = JSON.parse(fs.readFileSync(f, 'utf8')) as { cells: Record<string, [number, number, string, CompactGame | null][]> };
    const key = cell && d.cells[cell] ? cell : Object.keys(d.cells)[0];
    for (const [g, , , c] of d.cells[key]) if (c) out.push(gameOfCompact(`${key}#${g}`, c));
  }
  return out;
}

const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;

async function main(): Promise<void> {
  const minN = Number(arg('--min-n', '30'));
  const cell = arg('--cell');
  const sources: Record<string, ReplayGame[]> = {};
  const { cohorts, dataset } = loadStrongCohorts();
  const { games: hg } = humanGamesFromDataset(dataset as unknown as DatasetHeader & { games: readonly DatasetTuple[]; players: readonly string[] }, cohorts.threshold, cohorts.basis);
  sources['真人全部'] = hg.map((h) => h.game).filter((g) => g.playerCount === 10);
  sources['真人強者桌'] = hg.filter((h) => h.hi).map((h) => h.game).filter((g) => g.playerCount === 10);
  for (const s of args('--ai')) { const [name, files] = s.split('='); sources[name] = loadAiGames(files, cell); }
  const led: Record<string, SourceLedger> = {};
  for (const [k, gs] of Object.entries(sources)) { led[k] = ledgerOf(gs, k.startsWith('真人')); console.error(`[ledger] ${k}: ${gs.length} games`); }

  // 鎖：任何一個來源出現的鎖都列，附其他來源同一格的數字
  const names = Object.keys(led);
  const allCls = new Set(names.flatMap((k) => Object.keys(led[k].rows)));
  const locks: { cls: string; kind: string; by: Record<string, { n: number; p: number }> }[] = [];
  // 湖的宣告和真相不一樣 → 規則上一定是紅（藍方持湖照實，A0），不算「鎖」（藍方在桌上看不到真相）。
  const ruleRed = (cls: string): boolean => /^L\|[a-z]+\|(red\|good|clean\|evil)$/.test(cls);
  for (const cls of allCls) {
    if (ruleRed(cls)) continue;
    const by = (f: (n: Record<Group, number>) => number, nf: (n: Record<Group, number>) => number): Record<string, { n: number; p: number }> =>
      Object.fromEntries(names.map((k) => { const n = led[k].rows[cls]; return [k, n ? { n: nf(n), p: f(n) } : { n: 0, p: NaN }]; }));
    const merlin = by(pMerlinAmongBlue, blueN);
    if (names.some((k) => merlin[k].n >= minN && merlin[k].p >= 0.6)) locks.push({ cls, kind: '梅林鎖', by: merlin });
    const red = by(pRed, (n) => n.merlin + n.percival + n.loyal + n.red);
    if (names.some((k) => red[k].n >= minN && red[k].p >= 0.9)) locks.push({ cls, kind: '紅方鎖', by: red });
  }
  // 固定：有能力的角色在這個局面 ≥ 97% 做同一件事
  const fixed: { situation: string; action: string; role: Group; by: Record<string, { n: number; p: number }> }[] = [];
  const sits = new Set(names.flatMap((k) => Object.keys(led[k].situations)));
  for (const sit of sits) {
    for (const role of ['merlin', 'percival', 'red'] as Group[]) {
      const actions = new Set(names.flatMap((k) => Object.keys(led[k].rows).filter((c) => splitAction(c)[0] === sit).map((c) => splitAction(c)[1])));
      for (const act of actions) {
        const by = Object.fromEntries(names.map((k) => {
          const tot = led[k].situations[sit]?.[role] ?? 0;
          const hit = Object.entries(led[k].rows).filter(([c]) => splitAction(c)[0] === sit && splitAction(c)[1] === act).reduce((s, [, n]) => s + n[role], 0);
          return [k, { n: tot, p: tot ? hit / tot : NaN }];
        }));
        // 真人自己也幾乎都這樣做（≥ 90%）的不算 AI 的習慣（例如紅隊長派自己）——只列「AI 固定、真人沒那麼固定」的。
        const human = by['真人全部'];
        const humanFixed = human && human.n >= minN && human.p >= 0.9;
        if (!humanFixed && names.some((k) => !k.startsWith('真人') && by[k].n >= minN && by[k].p >= 0.97)) fixed.push({ situation: sit, action: act, role, by });
      }
    }
  }
  const summary = Object.fromEntries(names.map((k) => [k, { games: led[k].games, assassin: led[k].assassin, redFinder: led[k].redFinder }]));
  const out = { generated: new Date().toISOString(), minN, sources: names, summary, locks, fixed,
    rows: Object.fromEntries([...allCls].sort().map((c) => [c, Object.fromEntries(names.map((k) => [k, led[k].rows[c] ?? null]))])) };
  const json = arg('--json');
  if (json) fs.writeFileSync(json, JSON.stringify(out, null, 1));
  const md: string[] = [];
  md.push('| 來源 | 局數 | 走到刺殺 | 原本的刺客刺中 | 讀鎖的刺客刺中 | 差 [95%] | 梅林的平均後驗 | 讀紅的藍方前 4 名的紅（隨機 1.6） |', '|---|---|---|---|---|---|---|---|');
  for (const k of names) {
    const a = led[k].assassin;
    md.push(`| ${k} | ${led[k].games} | ${a.reached} | ${pct(a.actualHit)} | ${pct(a.lockHit)} | ${(100 * a.diff[0]).toFixed(1)} [${(100 * a.diff[1]).toFixed(1)}, ${(100 * a.diff[2]).toFixed(1)}] | ${pct(a.meanPosterior)} | ${led[k].redFinder.top4Red.toFixed(2)} |`);
  }
  // 站長 12/03 的兩個例子：紅方聽牌時在隊上內黑；第 1 局成功之後第 2 局接不接 3＋1。每格 = 藍方做這個動作的人裡 梅林／派西／忠臣 的比例（藍方次數）。
  const FOCUS = ['V|R3+|mpRed|in|r|red|ok', 'V|R3+|mpRed|in|r|red|wrong', 'V|R3+|mpRed|in|r|clean|wrong', 'V|R3+|mp0|in|r|red|ok', 'V|R3+|mp0|in|r|red|wrong',
    'P2after1ok|3+1|clean', 'P2after1ok|not3+1|clean', 'P2after1ok|3+1|red', 'P2after1ok|not3+1|red'];
  md.push('', `| 站長的例子 | ${names.join(' | ')} |`, `|---|${names.map(() => '---').join('|')}|`);
  for (const cls of FOCUS) {
    md.push(`| \`${cls}\` | ${names.map((k) => {
      const n = led[k].rows[cls]; const b = n ? blueN(n) : 0;
      return b ? `梅 ${pct(n!.merlin / b)}／派 ${pct(n!.percival / b)}／忠 ${pct(n!.loyal / b)} (${b})` : '—';
    }).join(' | ')} |`);
  }
  md.push('', `| 鎖 | 動作 × 局面 | ${names.join(' | ')} |`, `|---|---|${names.map(() => '---').join('|')}|`);
  for (const l of locks.sort((a, b) => a.kind.localeCompare(b.kind) || a.cls.localeCompare(b.cls))) {
    md.push(`| ${l.kind} | \`${l.cls}\` | ${names.map((k) => (l.by[k].n ? `${pct(l.by[k].p)} (${l.by[k].n})` : '—')).join(' | ')} |`);
  }
  md.push('', `| 固定 | 角色 | 局面 → 動作 | ${names.join(' | ')} |`, `|---|---|---|${names.map(() => '---').join('|')}|`);
  for (const f of fixed) md.push(`| 固定 | ${f.role} | \`${f.situation}\` → ${f.action} | ${names.map((k) => (f.by[k].n ? `${pct(f.by[k].p)} (${f.by[k].n})` : '—')).join(' | ')} |`);
  const mdPath = arg('--md');
  if (mdPath) fs.writeFileSync(mdPath, md.join('\n') + '\n');
  console.log(md.slice(0, names.length + 2).join('\n'));
}

if (require.main === module) void main().catch((e) => { console.error(e); process.exit(1); });
