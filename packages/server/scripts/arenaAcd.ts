/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 全覆蓋配置（ACD，all cover distribution：151,200 種角色→座位的發法，每種一局）與 1-1～1-3 開局分支
 * （站長 2026-12-01；docs/ai/gap/acd-openings.md；.github/workflows/arena-acd.yml 用）。只跑百科AI 引擎，不用任何 token。
 *
 *   arena:acd play  --lines base,S-F-1,... [--from 0] [--to 151200] [--block i/k] [--seed acd-1] [--measure 1]
 *                   [--subset scripts/arena/acd-subset.json --k 1000] [--workers 2] --out block.json
 *     跑位置 [from, to) 的第 i 塊（共 k 塊）：每個位置一種配置（acdStats.ts `configAt`），每條線各打一局（同一個 seed：成對）。
 *     有 --subset 時改跑代表性樣本組合的第 K 組（docs/ai/acd_subset.md；忽略 from／to），seed 要用 acd-2026-12-01 權重才準。
 *   （RWS：--rws scripts/arena/acd-rws.json --k 1000 改跑有代表性的權重樣本；--variants "IV:infoValue92=0.3,S2:seed=x" 定義引擎變體，
 *    --lines base,IV 同一批配置、同一個 seed 一起打＝共同亂數的成對比較；docs/ai/rws.md）
 *   arena:acd merge --in 資料夾[,資料夾…] [--json out.json] [--md out.md] [--summary 檔案] [--humans games_cache.json]
 *                   [--subset scripts/arena/acd-subset.json --k 1000 | --rws scripts/arena/acd-rws.json --k 1000 [--parent base]]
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
import { parseVariants } from './arena/acdVariants';
import { parseRws, rwsAsSubset, rwsLine, rwsPaired, type RwsDesign, type RwsEstimate } from './arena/acdRws';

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
  const variants = parseVariants(args.get('variants'));
  const lines = lineIds.map((id) => {
    const v = variants.get(id);
    if (v) return { id, line: null, tuning: v.tuning, seed: v.seed };
    return { id, line: id === 'base' ? null : lineById(id), tuning: null, seed: null as string | null };
  });
  const from = Number.parseInt(args.get('from') ?? '0', 10);
  const to = Number.parseInt(args.get('to') ?? String(CONFIGS), 10);
  const [bi, bk] = (args.get('block') ?? '0/1').split('/').map((x) => Number.parseInt(x, 10));
  const subset = loadSubsetArg(args) ?? loadRwsArg(args);
  const positions = blockPositions(from, to, bi, bk, subset);
  const start = subset ? 0 : positions[0] ?? from;
  const end = subset ? 0 : start + positions.length;
  const seed = args.get('seed') ?? 'acd-1';
  const measure = (args.get('measure') ?? '1') !== '0';
  const workers = args.has('workers') ? Number.parseInt(args.get('workers')!, 10) : defaultWorkers();
  const out = resolveArg(args.get('out') ?? 'acd-block.json');
  const n = positions.length;
  const where = subset ? `${args.has('rws') ? 'RWS' : '代表性樣本'} K = ${subset.k} 的第 ${bi + 1}／${bk} 段` : `ACD 位置 ${start}..${end - 1}`;
  console.log(`${where}（${n} 種配置 × ${lines.length} 條線 = ${n * lines.length} 局）；seed ${seed}；${measure ? '量' : '不量'}資訊量；${workers} 個行程`);
  const engine = new SelfPlayEngine();
  const started = Date.now();
  const games = await runSharded<Record<string, AcdGame>>(n, async (k) => {
    const c = configAt(positions[k]);
    const rec: Record<string, AcdGame> = {};
    for (const l of lines) rec[l.id] = await quietly(() => playAcdGame(engine, l.seed ?? seed, c, l.line, { measure, tuning: l.tuning }));
    return rec;
  }, workers, `arena:acd ${bi + 1}/${bk}`);
  const elapsedSec = Math.round((Date.now() - started) / 100) / 10;
  const file: AcdBlockFile = { schema: ACD_SCHEMA, format: 'acd-block', seed, measure, start, end, elapsedSec, workers, lines: {} };
  if (subset) file.positions = positions;
  if (variants.size) file.variants = Object.fromEntries(lines.filter((l) => variants.has(l.id)).map((l) => [l.id, variants.get(l.id)!.spec]));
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

function loadRwsArg(args: Map<string, string>): AcdSubset | null {
  const r = loadRwsDesign(args);
  return r ? rwsAsSubset(r) : null;
}

function loadRwsDesign(args: Map<string, string>): RwsDesign | null {
  if (!args.has('rws')) return null;
  if (args.has('subset')) throw new Error('--rws 和 --subset 只能選一個');
  const k = Number.parseInt(args.get('k') ?? '', 10);
  if (!(k > 0)) throw new Error('--rws 要配 --k（300、1000、3000 或 20000）');
  return parseRws(JSON.parse(fs.readFileSync(resolveArg(args.get('rws')!), 'utf8')), k);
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

const ppSe = (e: number, se: number): string => `${e >= 0 ? '+' : ''}${(e * 100).toFixed(2)} ± ${(se * 100 * Z95).toFixed(2)}`;
const Z95 = 1.959964;

export function rwsMarkdown(design: RwsDesign, rows: readonly { id: string; line: RwsEstimate; paired: RwsEstimate | null }[], parentId: string | null): string {
  const out = [
    `RWS K = ${design.k} 的估計（≈ 完整 151,200 局；docs/ai/rws.md）。分層 = 只用層權重；＋迴歸 = 再用同一個配置的 ACD 對照結果校正（建議看這一欄）。± = 95% 區間的半寬，百分點。`,
    '',
    '| 線 | 局數 | 權重覆蓋 | 三紅（分層／＋迴歸） | 三藍死 | 三藍活 |',
    '|---|---|---|---|---|---|',
  ];
  const cell = (e: RwsEstimate, c: number): string => `${(e.strat[c] * 100).toFixed(1)} ± ${(e.stratSe[c] * 100 * Z95).toFixed(1)}／**${(e.reg[c] * 100).toFixed(1)} ± ${(e.regSe[c] * 100 * Z95).toFixed(1)}**`;
  for (const r of rows) out.push(`| ${r.id} | ${r.line.games} | ${pct(r.line.coverage)} | ${cell(r.line, 0)} | ${cell(r.line, 1)} | ${cell(r.line, 2)} |`);
  const paired = rows.filter((r) => r.paired);
  if (paired.length) {
    out.push('');
    out.push(parentId
      ? `成對差（這條線 − ${parentId}，同一批配置、同一個 seed：共同亂數），百分點：`
      : '成對差（這條線 − ACD 對照：分塊裡沒有 base，用 RWS 檔裡同一個 seed 的 ACD 對照結果當母體；只有母體引擎和 ACD 那天一樣時才對），百分點：');
    out.push('');
    out.push('| 線 | 配對局數 | 三紅差（＋迴歸） | 三藍死差 | 三藍活差 | 只分層的三藍活差 |');
    out.push('|---|---|---|---|---|---|');
    for (const r of paired) {
      const p = r.paired!;
      out.push(`| ${r.id} | ${p.games} | ${ppSe(p.reg[0], p.regSe[0])} | ${ppSe(p.reg[1], p.regSe[1])} | **${ppSe(p.reg[2], p.regSe[2])}** | ${ppSe(p.strat[2], p.stratSe[2])} |`);
    }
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
  const rws = loadRwsDesign(args);
  let rwsMd = '';
  if (rws) {
    if (merged.seed !== rws.seed) console.log(`注意：分塊的 seed ${merged.seed} 和 RWS 檔的 ${rws.seed} 不同，迴歸校正的好處會小很多（估計仍然不偏）。`);
    const parentId = args.get('parent') ?? 'base';
    const parent = merged.lines.get(parentId) ?? null;
    const useControl = !parent && merged.seed === rws.seed;
    const rwsRows = order.map((id) => ({
      id,
      line: rwsLine(rws, merged.lines.get(id)!),
      paired: id === parentId ? null : parent ? rwsPaired(rws, merged.lines.get(id)!, parent) : useControl ? rwsPaired(rws, merged.lines.get(id)!, null) : null,
    }));
    Object.assign(result, { rwsK: rws.k, rwsParent: parent ? parentId : useControl ? 'acd-control' : null, rws: rwsRows });
    rwsMd = rwsMarkdown(rws, rwsRows, parent ? parentId : null);
  }
  const md = [
    `### ACD 開局分支（seed \`${merged.seed}\`，${files.length} 塊、${games.toLocaleString('en-US')} 局）`,
    '',
    `runner 時間合計 ${(runnerSec / 3600).toFixed(2)} 小時；每台每秒 ${result.gamesPerRunnerSec} 局；最慢的一塊 ${(result.slowestBlockSec / 60).toFixed(1)} 分鐘。`,
    '',
    ...(weighted ? [weightedMarkdown(weighted, subset!.k), ''] : []),
    ...(rwsMd ? [rwsMd, ''] : []),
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
