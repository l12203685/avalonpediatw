/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 擂台 5 對 5（站長 2026-12-03；docs/BOTS.md「雙人瓦」、.github/workflows/arena-duo.yml 用）：兩位 AI騎士 各坐 5 個座位。
 * 陣容和網站上的雙人瓦同一份（src/practice/duoLineup.ts）：雙人瓦裡兩位真人都換成自己的騎士 = 這一桌。
 *
 *   arena:duo play --a <騎士 id> --b <騎士 id> [--from 0] [--to 151200] [--block i/k] [--seed duo-2026-12-03]
 *                  [--rws scripts/arena/acd-rws.json --k 1000] [--workers 2] --out block.json
 *     每個位置一種配置（ACD；acdStats.ts `configAt`）：抽一種座位分法（哪 5 家是 A），打一局；再把兩位騎士對調、
 *     同一個 seed 再打一局（共同亂數）。有 --rws 時改跑 RWS 的第 K 組（docs/ai/rws.md；忽略 from／to）。
 *   arena:duo merge --in 資料夾[,資料夾…] [--rws scripts/arena/acd-rws.json --k 1000] [--json out.json] [--md out.md] [--summary 檔案]
 *     合併：每位騎士坐正義／邪惡時的勝率，以及勝率差（A − B）的 95% 區間（全部座位、正義座位、邪惡座位）。
 *   arena:duo publish --summary duo-summary.json --file arena/duo-matches.json --scope "acd 0-1000" [--run-url 網址]
 *     把 merge 的 --json 彙總加進網站讀的公開檔（arena/duo-matches.json；同一組再跑 → 換掉舊的那一筆）。
 *   arena:duo knights
 *     列出名冊裡可以用的騎士 id。
 *
 * 只跑引擎，不用任何 token。大量的跑在 GitHub Actions（arena-duo.yml），本機只跑幾十局試試。
 */
import * as fs from 'fs';
import * as path from 'path';
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { seededRandom } from '../src/ai/benchmark/agreement';
import { CONFIGS, decodeConfig } from '../src/arena/fullCoverage';
import { loadRoster } from '../src/arena/registry';
import { playTable, quietly, type Entrant } from '../src/arena/table';
import { duoLineup, duoSeatSplit, swapSides, type DuoSideId } from '../src/practice/duoLineup';
import { defaultWorkers, runSharded, stripShardArgs } from './arena/shard';
import { blockPositions, configAt } from './arena/acdStats';
import { parseRws, rwsAsSubset, type RwsDesign } from './arena/acdRws';
import {
  DUO_ARENA_SCHEMA, duoMarkdown, splitToMask, summarizeDuo, toDuoMatch, upsertDuoMatch,
  type DuoArenaSummary, type DuoBlockFile, type DuoMatchesFile, type DuoPairGame, type OutcomeCode,
} from './arena/duoArena';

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

function loadRwsDesign(args: Map<string, string>): RwsDesign | null {
  if (!args.has('rws')) return null;
  const k = Number.parseInt(args.get('k') ?? '', 10);
  if (!(k > 0)) throw new Error('--rws 要配 --k（300、1000、3000 或 20000）');
  return parseRws(JSON.parse(fs.readFileSync(resolveArg(args.get('rws')!), 'utf8')), k);
}

function entrantsOf(a: string, b: string): { A: Entrant; B: Entrant; names: Record<string, string> } {
  const roster = loadRoster({ includeExamples: false });
  const find = (id: string): Entrant => {
    const bot = roster.bots.find((x) => x.id === id);
    if (!bot) throw new Error(`名冊裡沒有 ${id}（arena:duo knights 列出可以用的）`);
    return { id: bot.id, profile: bot.profile };
  };
  if (a === b) throw new Error('兩位要不一樣（同一位對自己，差一定是 0）');
  const names: Record<string, string> = {};
  for (const bot of roster.bots) names[bot.id] = bot.profile?.name ? `AI騎士_${bot.profile.name.replace(/^AI騎士_/, '')}` : 'AI騎士_百科';
  return { A: find(a), B: find(b), names };
}

const outcome = (o: string): OutcomeCode => (o === 'threeRed' ? 'R' : o === 'merlinKilled' ? 'K' : 'B');

async function play(args: Map<string, string>): Promise<void> {
  const a = args.get('a');
  const b = args.get('b');
  if (!a || !b) throw new Error('要給 --a 和 --b（騎士 id）');
  const { A, B } = entrantsOf(a, b);
  // 陣容（兩邊都沒有真人 = 各 5 位騎士）。座位怎麼分每種配置另外抽。
  const lineup = duoLineup({ knightId: a, human: false }, { knightId: b, human: false });
  if (lineup.length !== 10 || lineup.some((s) => s.human)) throw new Error('陣容不對');
  const from = Number.parseInt(args.get('from') ?? '0', 10);
  const to = Number.parseInt(args.get('to') ?? String(CONFIGS), 10);
  const [bi, bk] = (args.get('block') ?? '0/1').split('/').map((x) => Number.parseInt(x, 10));
  const rws = loadRwsDesign(args);
  const positions = blockPositions(from, to, bi, bk, rws ? rwsAsSubset(rws) : null);
  const seed = args.get('seed') ?? 'duo-2026-12-03';
  const workers = args.has('workers') ? Number.parseInt(args.get('workers')!, 10) : defaultWorkers();
  const out = resolveArg(args.get('out') ?? 'duo-block.json');
  console.log(`${a} vs ${b}：${rws ? `RWS K = ${rws.k} 的第 ${bi + 1}／${bk} 段` : `ACD 位置 ${positions[0] ?? from}..${(positions[positions.length - 1] ?? from)}`}（${positions.length} 種配置 × 2 局）；seed ${seed}；${workers} 個行程`);
  const engine = new SelfPlayEngine();
  const started = Date.now();
  const games = await runSharded<DuoPairGame>(positions.length, async (k) => {
    const p = positions[k];
    const c = configAt(p);
    const roles = decodeConfig(c);
    const gameSeed = `${seed}|c${c}`;
    const split = duoSeatSplit(seededRandom(`${gameSeed}|split`));
    const seatsFor = (sides: readonly DuoSideId[]): Entrant[] => sides.map((s) => (s === 'A' ? A : B));
    const g1 = await quietly(() => playTable(engine, seatsFor(split), gameSeed, roles));
    const g2 = await quietly(() => playTable(engine, seatsFor(swapSides(split)), gameSeed, roles));
    return { p, s: splitToMask(split), o1: outcome(g1.outcome), o2: outcome(g2.outcome), same: g1.fingerprint === g2.fingerprint ? 1 : 0 };
  }, workers, `arena:duo ${bi + 1}/${bk}`);
  const elapsedSec = Math.round((Date.now() - started) / 100) / 10;
  const file: DuoBlockFile = { schema: DUO_ARENA_SCHEMA, format: 'duo-block', seed, a, b, games, elapsedSec, workers };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(file));
  console.log(`完成 ${games.length * 2} 局，${elapsedSec} 秒 → ${out}`);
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

function merge(args: Map<string, string>): void {
  const dirs = (args.get('in') ?? '').split(',').filter(Boolean).map(resolveArg);
  const files = dirs.flatMap(listJson).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')) as DuoBlockFile).filter((f) => f && f.format === 'duo-block');
  const rws = loadRwsDesign(args);
  const design = rws ? {
    weightOf: new Map(rws.positions.map((p, i) => [p, rws.weights[i]])),
    stratumOf: new Map(rws.positions.map((p, i) => [p, rws.stratum[i]])),
  } : undefined;
  const summary = summarizeDuo(files, design);
  const { names } = entrantsOf(summary.a, summary.b);
  const md = duoMarkdown(summary, names);
  console.log(md);
  if (args.has('json')) fs.writeFileSync(resolveArg(args.get('json')!), `${JSON.stringify({ ...summary, names: { [summary.a]: names[summary.a], [summary.b]: names[summary.b] }, generatedAt: new Date().toISOString() }, null, 1)}\n`);
  if (args.has('md')) fs.writeFileSync(resolveArg(args.get('md')!), md);
  if (args.has('summary')) fs.appendFileSync(resolveArg(args.get('summary')!), `${md}\n`);
}

function publish(args: Map<string, string>): void {
  const summaryPath = args.get('summary');
  const filePath = args.get('file');
  const scope = args.get('scope');
  if (!summaryPath || !filePath || !scope) throw new Error('要給 --summary、--file、--scope');
  if (!/^[A-Za-z0-9 ._-]{1,40}$/.test(scope)) throw new Error('--scope 只能有英數字、空白、._-');
  const runUrl = args.get('run-url');
  if (runUrl && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(runUrl)) throw new Error('--run-url 要是 GitHub Actions 的執行網址');
  const raw = JSON.parse(fs.readFileSync(resolveArg(summaryPath), 'utf8')) as DuoArenaSummary & { names?: Record<string, string>; generatedAt?: string };
  if (raw.schema !== DUO_ARENA_SCHEMA || !raw.a || !raw.b) throw new Error('彙總檔格式不對');
  const target = resolveArg(filePath);
  const old = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, 'utf8')) as DuoMatchesFile : null;
  const now = new Date().toISOString();
  const match = toDuoMatch(raw, { names: raw.names ?? {}, scope, generatedAt: raw.generatedAt ?? now, ...(runUrl ? { runUrl } : {}) });
  const next = upsertDuoMatch(old, match, now);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(next, null, 1)}\n`);
  console.log(`${match.a.name} vs ${match.b.name}（${match.games} 局）→ ${target}（共 ${next.matches.length} 筆）`);
}

async function main(): Promise<void> {
  const [cmd, ...rest] = stripShardArgs(process.argv.slice(2));
  const args = parseArgs(rest);
  if (cmd === 'play') return play(args);
  if (cmd === 'merge') return merge(args);
  if (cmd === 'publish') return publish(args);
  if (cmd === 'knights') {
    for (const bot of loadRoster({ includeExamples: false }).bots) console.log(`${bot.id}\t${bot.profile?.name ?? '百科'}`);
    return;
  }
  console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
  if (cmd !== '--help' && cmd !== '-h') throw new Error('要給子指令 play、merge、publish 或 knights');
}

main().then(() => process.exit(0), (err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
