/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 全覆蓋配置（ACD，all cover distribution：151,200 種角色→座位的發法，每種一局）與 1-1～1-3 開局分支
 * （站長 2026-12-01；docs/ai/gap/acd-openings.md；.github/workflows/arena-acd.yml 用）。只跑百科AI 引擎，不用任何 token。
 *
 *   arena:acd play  --lines base,S-F-1,... [--from 0] [--to 151200] [--block i/k] [--seed acd-1] [--measure 1]
 *                   [--subset scripts/arena/acd-subset.json --k 1000] [--workers 2] [--flags "k=v red.k=v"] --out block.json
 *     跑位置 [from, to) 的第 i 塊（共 k 塊）：每個位置一種配置（acdStats.ts `configAt`），每條線各打一局（同一個 seed：成對）。
 *     有 --subset 時改跑代表性樣本組合的第 K 組（docs/ai/acd_subset.md；忽略 from／to），seed 要用 acd-2026-12-01 權重才準。
 *   arena:acd merge --in 資料夾[,資料夾…] [--json out.json] [--md out.md] [--summary 檔案] [--humans games_cache.json]
 *                   [--subset scripts/arena/acd-subset.json --k 1000]
 *     合併分塊，算每條線的三種結局、藍勝、任務三藍、刺中率、資訊量，以及和對照（base）在同樣配置上的成對差（95% 區間）。
 *     有 --subset 時另外印加權估計（≈ 完整 151,200 局的三紅／三藍死／三藍活）。
 *   arena:acd humans [--games games_cache.json]
 *     真人局 1-1～1-3 的類別與組合（只有合計數字）。
 *   arena:acd lines
 *     列出所有線與分類定義。
 */
import * as fs from 'fs';
import * as path from 'path';
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { quietly } from '../src/arena/table';
import { CONFIGS } from '../src/arena/fullCoverage';
import { defaultWorkers, runSharded, stripShardArgs } from './arena/shard';
import { ANY, LINES, lineById } from './arena/acdLines';
import { playAcdGame, type AcdGame } from './arena/acdPlay';
import { ACD_SCHEMA, LEADER_GROUPS, blockPositions, configAt, emptyColumn, mergeBlocks, parseSubset, pushGame, summarize, weightedSplit, type AcdBlockFile, type AcdSubset, type LineSummary } from './arena/acdStats';
import { parseHumanGames, studyHumans, type HumanStudy, type Tally } from './arena/acdHumans';

const SERVER_ROOT = path.resolve(__dirname, '..');

function resolveArg(p: string): string {
  return path.resolve(process.env.INIT_CWD ?? process.cwd(), p);
}

function parseArgs(argv: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`不認得的參數 ${a}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${a} 需要一個值`);
    out.set(a.slice(2), v);
    i++;
  }
  return out;
}

async function play(args: Map<string, string>): Promise<void> {
  const lineIds = (args.get('lines') ?? 'base').split(',').map((s) => s.trim()).filter(Boolean);
  const lines = lineIds.map((id) => (id === 'base' ? { id, line: null } : { id, line: lineById(id) }));
  const from = Number.parseInt(args.get('from') ?? '0', 10);
  const to = Number.parseInt(args.get('to') ?? String(CONFIGS), 10);
  const [bi, bk] = (args.get('block') ?? '0/1').split('/').map((x) => Number.parseInt(x, 10));
  const subset = loadSubsetArg(args);
  const positions = blockPositions(from, to, bi, bk, subset);
  const start = subset ? 0 : positions[0] ?? from;
  const end = subset ? 0 : start + positions.length;
  const seed = args.get('seed') ?? 'acd-1';
  // 第 93 回合：引擎變體的開關（`k=v` 藍方、`red.k=v` 紅方；分片的子行程從環境變數繼承，見 acdPlay.ts `acdVariantTuning`）
  if (args.has('flags')) process.env.ACD_FLAGS = args.get('flags');
  const measure = (args.get('measure') ?? '1') !== '0';
  const workers = args.has('workers') ? Number.parseInt(args.get('workers')!, 10) : defaultWorkers();
  const out = resolveArg(args.get('out') ?? 'acd-block.json');
  const n = positions.length;
  const where = subset ? `代表性樣本 K = ${subset.k} 的第 ${bi + 1}／${bk} 段` : `ACD 位置 ${start}..${end - 1}`;
  console.log(`${where}（${n} 種配置 × ${lines.length} 條線 = ${n * lines.length} 局）；seed ${seed}；${measure ? '量' : '不量'}資訊量；${workers} 個行程`);
  const engine = new SelfPlayEngine();
  const started = Date.now();
  const games = await runSharded<Record<string, AcdGame>>(n, async (k) => {
    const c = configAt(positions[k]);
    const rec: Record<string, AcdGame> = {};
    for (const l of lines) rec[l.id] = await quietly(() => playAcdGame(engine, seed, c, l.line, { measure }));
    return rec;
  }, workers, `arena:acd ${bi + 1}/${bk}`);
  const elapsedSec = Math.round((Date.now() - started) / 100) / 10;
  const file: AcdBlockFile = { schema: ACD_SCHEMA, format: 'acd-block', seed, measure, start, end, elapsedSec, workers, lines: {} };
  if (subset) file.positions = positions;
  for (const l of lines) {
    const col = emptyColumn();
    for (const g of games) pushGame(col, g[l.id]);
    file.lines[l.id] = col;
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(file));
  const total = n * lines.length;
  console.log(`完成 ${total} 局，${elapsedSec} 秒（這台每秒 ${(total / Math.max(elapsedSec, 0.1)).toFixed(2)} 局）→ ${out}`);
}

function loadSubsetArg(args: Map<string, string>): AcdSubset | null {
  if (!args.has('subset')) return null;
  const k = Number.parseInt(args.get('k') ?? '', 10);
  if (!(k > 0)) throw new Error('--subset 要配 --k（100、300、1000 或 3000）');
  return parseSubset(JSON.parse(fs.readFileSync(resolveArg(args.get('subset')!), 'utf8')), k);
}

function listJson(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listJson(p));
    else if (e.isFile() && e.name.endsWith('.json')) out.push(p);
  }
  return out.sort();
}

const pct = (x: number, d = 1): string => `${(x * 100).toFixed(d)}%`;
const pp = (m: { mean: number; low: number; high: number }): string =>
  `${m.mean >= 0 ? '+' : ''}${(m.mean * 100).toFixed(1)} [${(m.low * 100).toFixed(1)}, ${(m.high * 100).toFixed(1)}]`;
const bits = (x: number): string => (x < 0 ? '—' : x.toFixed(2));

function tallyText(t: Tally): string {
  if (!t.n) return '—';
  return `${t.n}：${pct(t.R / t.n, 0)}／${pct(t.K / t.n, 0)}／${pct(t.B / t.n, 0)}`;
}

export function summaryMarkdown(rows: readonly LineSummary[], humans: HumanStudy | null): string {
  const out: string[] = [];
  out.push('| 線 | 1-1→1-2→1-3 | 局數 | 三紅／三藍死／三藍活 | 任務三藍 | 刺中率 | 藍勝差 vs 對照 [95%] | 三紅差 | 熵 1-3後／R1後／R2後 | R2 找到全好 | 退回 | 和對照同局 |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    const line = LINES.find((l) => l.id === r.id);
    out.push(`| ${r.id} | ${line?.name ?? r.id} | ${r.games} | ${pct(r.threeRed)}／${pct(r.merlinKilled)}／${pct(r.threeBlue)} | ${pct(r.missionBlue)} | ${pct(r.hit)} | `
      + `${r.vsBase ? pp(r.vsBase.blueWin) : '—'} | ${r.vsBase ? pp(r.vsBase.threeRed) : '—'} | ${bits(r.h13)}／${bits(r.hR1)}／${bits(r.hR2)} | ${r.found < 0 ? '—' : pct(r.found)} | `
      + `${pct(r.fallbackGames, 2)} | ${r.vsBase ? pct(r.sameAsBase) : '—'} |`);
  }
  const refRows = rows.filter((r) => r.vsRef);
  if (refRows.length) {
    out.push('');
    out.push('和 R-R-R（同樣不分角色照派、但 1-1～1-3 任意派自己＋2 人）在同樣配置上的成對差 [95%]：只看「派成哪一類」的效果。');
    out.push('');
    out.push('| 線 | 藍勝差 | 三紅差 | 三藍死差 | R2 熵差（位元） | R2 找到全好差 |');
    out.push('|---|---|---|---|---|---|');
    for (const r of refRows) {
      const v = r.vsRef!;
      out.push(`| ${r.id} | ${pp(v.blueWin)} | ${pp(v.threeRed)} | ${pp(v.merlinKilled)} | ${v.hR2.mean >= 0 ? '+' : ''}${v.hR2.mean.toFixed(3)} [${v.hR2.low.toFixed(3)}, ${v.hR2.high.toFixed(3)}] | ${pp(v.found)} |`);
    }
  }
  const split = rows.filter((r) => r.vsBase);
  if (split.length) {
    out.push('');
    out.push('藍勝差 vs 對照，按誰坐 1家～3家（1-1～1-3 的隊長）分組 [95%]：');
    out.push('');
    out.push(`| 線 | ${LEADER_GROUPS.join(' | ')} |`);
    out.push(`|---|${LEADER_GROUPS.map(() => '---').join('|')}|`);
    for (const r of split) out.push(`| ${r.id} | ${LEADER_GROUPS.map((g) => `${pp(r.vsBase!.blueWinBy[g])}（${r.vsBase!.blueWinBy[g].n}）`).join(' | ')} |`);
  }
  if (humans) {
    out.push('');
    out.push(`真人局（線瓦／面瓦、1-1～1-3 都有派）${humans.games} 局，其中兩邊都強 ${humans.strongGames} 局；格子 = 局數：三紅／三藍死／三藍活。`);
    out.push('');
    out.push('| 線 | 組合 | 真人全部 | 真人兩邊都強 |');
    out.push('|---|---|---|---|');
    for (const r of rows) {
      const line = LINES.find((l) => l.id === r.id);
      if (!line || line.c11 === null || line.c11 === ANY) continue;
      const key = `${line.c11}→${line.c12}→${line.c13}`;
      const h = humans.combos.find((c) => c.key === key);
      out.push(`| ${r.id} | ${key} | ${h ? tallyText(h.all) : '—'} | ${h ? tallyText(h.strong) : '—'} |`);
    }
  }
  return out.join('\n');
}

export function weightedMarkdown(rows: readonly ({ id: string } & ReturnType<typeof weightedSplit>)[], k: number): string {
  const out = [
    `代表性樣本 K = ${k} 的加權估計（≈ 完整 151,200 局；docs/ai/acd_subset.md）：`,
    '',
    '| 線 | 局數 | 權重覆蓋 | 三紅／三藍死／三藍活（加權） | 任務三藍 |',
    '|---|---|---|---|---|',
  ];
  for (const r of rows) {
    out.push(`| ${r.id} | ${r.games} | ${pct(r.coverage)} | ${pct(r.threeRed)}／${pct(r.merlinKilled)}／${pct(r.threeBlue)} | ${pct(r.merlinKilled + r.threeBlue)} |`);
  }
  return out.join('\n');
}

function merge(args: Map<string, string>): void {
  const dirs = (args.get('in') ?? '').split(',').filter(Boolean).map(resolveArg);
  const files = dirs.flatMap(listJson).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')) as AcdBlockFile).filter((f) => f && f.format === 'acd-block');
  const merged = mergeBlocks(files);
  const base = merged.lines.get('base');
  const order = [...merged.lines.keys()].sort((a, b) => (a === 'base' ? -1 : b === 'base' ? 1 : LINES.findIndex((l) => l.id === a) - LINES.findIndex((l) => l.id === b)));
  const ref = merged.lines.get('R-R-R');
  const rows = order.map((id) => summarize(id, merged.lines.get(id)!, base, undefined, ref));
  const humansPath = args.get('humans');
  const humans = humansPath ? studyHumans(parseHumanGames(JSON.parse(fs.readFileSync(resolveArg(humansPath), 'utf8')))) : null;
  const runnerSec = merged.elapsed.reduce((a, b) => a + b, 0);
  const games = rows.reduce((a, r) => a + r.games, 0);
  const result = {
    schema: ACD_SCHEMA, seed: merged.seed, measure: merged.measure, generatedAt: new Date().toISOString(),
    blocks: files.length, games, runnerSec: Math.round(runnerSec), slowestBlockSec: Math.max(...merged.elapsed),
    gamesPerRunnerSec: runnerSec > 0 ? Math.round((games / runnerSec) * 100) / 100 : 0,
    lines: rows, humans,
  };
  const subset = loadSubsetArg(args);
  const weighted = subset ? order.map((id) => ({ id, ...weightedSplit(merged.lines.get(id)!, subset) })) : null;
  if (weighted) Object.assign(result, { subsetK: subset!.k, weighted });
  const md = [
    `### ACD 開局分支（seed \`${merged.seed}\`，${files.length} 塊、${games.toLocaleString('en-US')} 局）`,
    '',
    `runner 時間合計 ${(runnerSec / 3600).toFixed(2)} 小時；每台每秒 ${result.gamesPerRunnerSec} 局；最慢的一塊 ${(result.slowestBlockSec / 60).toFixed(1)} 分鐘。`,
    '',
    ...(weighted ? [weightedMarkdown(weighted, subset!.k), ''] : []),
    summaryMarkdown(rows, humans),
    '',
  ].join('\n');
  console.log(md);
  if (args.has('json')) fs.writeFileSync(resolveArg(args.get('json')!), `${JSON.stringify(result, null, 1)}\n`);
  if (args.has('md')) fs.writeFileSync(resolveArg(args.get('md')!), md);
  if (args.has('summary')) fs.appendFileSync(resolveArg(args.get('summary')!), `${md}\n`);
}

function humansCmd(args: Map<string, string>): void {
  const p = args.has('games') ? resolveArg(args.get('games')!) : path.join(SERVER_ROOT, 'games_cache.json');
  const s = studyHumans(parseHumanGames(JSON.parse(fs.readFileSync(p, 'utf8'))));
  console.log(`真人局 ${s.games}（兩邊都強 ${s.strongGames}）；1-2 派自己 ${pct(s.self12)}、1-3 派自己 ${pct(s.self13)}`);
  console.log('格子 = 局數：三紅／三藍死／三藍活');
  for (const k of ['c11', 'c12', 'c13', 'shape'] as const) {
    for (const [c, v] of Object.entries(s[k])) console.log(`${k} ${c}\t全部 ${tallyText(v.all)}\t兩邊都強 ${tallyText(v.strong)}`);
  }
  console.log('組合（前 25）');
  for (const r of s.combos.slice(0, 25)) console.log(`${r.key}\t全部 ${tallyText(r.all)}\t兩邊都強 ${tallyText(r.strong)}`);
}

async function main(): Promise<void> {
  const [cmd, ...rest] = stripShardArgs(process.argv.slice(2));
  const args = parseArgs(rest);
  if (cmd === 'play') return play(args);
  if (cmd === 'merge') return merge(args);
  if (cmd === 'humans') return humansCmd(args);
  if (cmd === 'lines') { for (const l of LINES) console.log(`${l.id}\t${l.name}`); return; }
  console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
  if (cmd !== '--help' && cmd !== '-h') throw new Error('要給子指令 play、merge、humans 或 lines');
}

main().then(() => process.exit(0), (err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
