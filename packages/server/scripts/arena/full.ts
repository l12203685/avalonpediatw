/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 全配置大賽的三個子指令（arenaDaily.ts 轉過來；排程在 .github/workflows/arena-tournament.yml）：
 *
 *   arena:daily plan  --date YYYY-MM-DD --out plan.json [--arena ../../arena] [--github-output 檔案]
 *     讀 arena/schedule.json（量多少）與 arena/state.json（做到哪裡），排出這一批要跑的塊（每塊一個 job）。
 *   arena:daily block --plan plan.json --index i --out block.json [--workers 4]
 *     跑第 i 塊。每局只由 (seed, 配置, 座位, 騎士) 決定，切幾塊、幾個行程都一樣。
 *   arena:daily merge --in 分塊資料夾 --plan plan.json [--arena ../../arena] [--summary 檔案]
 *     把這一批的結果記進 arena/state.json，重寫 arena/leaderboard.json 與 arena/history/<日期>.json。
 *
 * 只跑百科AI 的引擎與 profile 開關，不執行任何社群程式碼，也不用任何 token。
 */
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { SelfPlayEngine } from '../../src/ai/SelfPlayEngine';
import { loadRoster, REFERENCE_ID, type RegisteredBot } from '../../src/arena/registry';
import { playTable, quietly, type Entrant } from '../../src/arena/table';
import {
  applyBlocks, blockGames, configSeed, decodeConfig, drawTableKnights, FULL_SCHEMA, loadState, markComplete, outcomeCode,
  parseSchedule, pickKnight, planWave, PLAYERS, profileHash, type ArenaSchedule, type ArenaState, type Block,
  type BlockResult, type Roster,
} from '../../src/arena/fullCoverage';
import { buildFullLeaderboard } from '../../src/arena/fullBoard';
import { applyRunToDay, buildTrend, parseSnapshot, planRollup, totalGames, type HistorySnapshot } from '../../src/arena/daily';
import { runSharded } from './shard';

const REPO_ROOT = path.resolve(__dirname, '../../../..');

/** 會影響對局結果、但不是騎士 profile 的程式碼：改了就是新的引擎版本（騎士全部重跑、全百科對照重跑一次）。 */
const ENGINE_DIRS = ['packages/server/src/ai', 'packages/server/src/game', 'packages/server/src/arena', 'packages/shared/src'];
/** 只管統計／報表、不影響對局的檔案（改了不必重跑）。 */
const NOT_ENGINE = new Set([
  'packages/server/src/arena/report.ts', 'packages/server/src/arena/daily.ts', 'packages/server/src/arena/rating.ts',
  'packages/server/src/arena/fullBoard.ts', 'packages/server/src/arena/fidelityMetrics.ts', 'packages/server/src/arena/residualFit.ts',
  'packages/server/src/arena/samples.ts', 'packages/server/src/arena/knights.generated.json',
  // AI騎士「像不像」的評估（只有 scripts/knights/ 讀，上場不用）。
  'packages/server/src/arena/fidelityV3.ts', 'packages/server/src/arena/fidelityV4.ts',
]);

export function engineHash(root = REPO_ROOT): string {
  const files: string[] = [];
  const walk = (rel: string): void => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules') walk(r); continue; }
      if (!/\.(ts|json)$/.test(e.name) || /\.test\.ts$/.test(e.name) || NOT_ENGINE.has(r)) continue;
      files.push(r);
    }
  };
  ENGINE_DIRS.forEach(walk);
  const h = createHash('sha256');
  for (const f of files.sort()) h.update(`${f}\0`).update(fs.readFileSync(path.join(root, f))).update('\0');
  return h.digest('hex').slice(0, 12);
}

export function rosterOf(bots: readonly RegisteredBot[]): Roster {
  const knights = bots.filter((b) => b.id !== REFERENCE_ID).map((b) => b.id).sort();
  return { knights, hashes: new Map(bots.filter((b) => b.id !== REFERENCE_ID).map((b) => [b.id, profileHash(b.profile)])) };
}

export function rosterKey(r: Roster): string {
  return createHash('sha256').update(JSON.stringify(r.knights.map((id) => [id, r.hashes.get(id)]))).digest('hex').slice(0, 16);
}

function readJson(file: string): unknown {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function loadAll(arenaDir: string, date: string): { schedule: ArenaSchedule; state: ArenaState; bots: RegisteredBot[]; roster: Roster; engine: string; rejected: { id: string; errors: string[] }[] } {
  const schedule = parseSchedule(readJson(path.join(arenaDir, 'schedule.json')));
  const engine = engineHash();
  const state = loadState(readJson(path.join(arenaDir, 'state.json')), engine, date, schedule);
  const loaded = loadRoster({ includeExamples: true });
  return { schedule, state, bots: loaded.bots, roster: rosterOf(loaded.bots), engine, rejected: loaded.rejected };
}

export interface PlanFile {
  schema: number;
  date: string;
  engineHash: string;
  rosterKey: string;
  blocks: Block[];
  remainingGames: number;
}

export function planCmd(args: Map<string, string>, arenaDir: string, resolveArg: (p: string) => string): void {
  const date = args.get('date')!;
  const { schedule, state, roster, engine } = loadAll(arenaDir, date);
  const wave = planWave(state, schedule, roster);
  const plan: PlanFile = { schema: FULL_SCHEMA, date, engineHash: engine, rosterKey: rosterKey(roster), blocks: wave.blocks, remainingGames: wave.remainingGames };
  const out = resolveArg(args.get('out')!);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(plan));
  const games = wave.blocks.reduce((a, b) => a + blockGames(b), 0);
  console.log(`引擎版本 ${engine}（${state.engineHash === engine ? '和上次一樣' : '新的'}）；模式 ${schedule.mode}；風格騎士 ${roster.knights.length} 位`);
  for (const p of wave.progress) if (p.total) console.log(`  ${p.key.padEnd(28)} ${p.type} ${p.done}/${p.total} 局`);
  console.log(`這一批：${wave.blocks.length} 塊、${games} 局（${wave.blocks.map((b) => b.id).join('、') || '沒有要跑的'}）；之後還剩 ${wave.remainingGames} 局`);
  if (args.has('github-output')) {
    fs.appendFileSync(resolveArg(args.get('github-output')!), `blocks=${wave.blocks.length}\nmatrix=[${wave.blocks.map((_, i) => i).join(',')}]\ngames=${games}\n`);
  }
}

/** 一個配置要打的局：A = 全百科 + 騎士坐 1家..0家；C = 全百科；S = 指定騎士坐 1家..0家；B = 10 位風格騎士。 */
export async function playConfig(engine: SelfPlayEngine, block: Block, c: number, entrants: ReadonlyMap<string, Entrant>, knights: readonly string[]): Promise<string> {
  const roles = decodeConfig(c);
  const seed = configSeed(block.seed, c);
  const baike = entrants.get(REFERENCE_ID)!;
  const play = async (seats: Entrant[]): Promise<string> => outcomeCode((await quietly(() => playTable(engine, seats, seed, roles))).outcome);
  const allBaike = (): Entrant[] => new Array<Entrant>(PLAYERS).fill(baike);
  const withKnight = (s: number, id: string): Entrant[] => { const t = allBaike(); t[s] = entrants.get(id)!; return t; };
  let out = '';
  if (block.type === 'C' || block.type === 'A') out += await play(allBaike());
  if (block.type === 'A') for (let s = 0; s < PLAYERS; s++) out += await play(withKnight(s, pickKnight(block.seed, c, s, knights)));
  if (block.type === 'S') for (let s = 0; s < PLAYERS; s++) out += await play(withKnight(s, block.knight!));
  if (block.type === 'B') out += await play(drawTableKnights(block.seed, c, knights).map((id) => entrants.get(id)!));
  return out;
}

export async function blockCmd(args: Map<string, string>, resolveArg: (p: string) => string, workers: number): Promise<void> {
  const plan = readJson(resolveArg(args.get('plan')!)) as PlanFile;
  const index = Number.parseInt(args.get('index')!, 10);
  const block = plan.blocks[index];
  if (!block) throw new Error(`plan 裡沒有第 ${index} 塊`);
  const engineNow = engineHash();
  if (engineNow !== plan.engineHash) throw new Error(`引擎版本 ${engineNow} 和 plan 的 ${plan.engineHash} 不同（要用同一個 commit）`);
  const loaded = loadRoster({ includeExamples: true });
  const roster = rosterOf(loaded.bots);
  if (rosterKey(roster) !== plan.rosterKey) throw new Error('名冊和 plan 的不同（要用同一個 commit）');
  const entrants = new Map<string, Entrant>(loaded.bots.map((b) => [b.id, { id: b.id, profile: b.profile }]));
  console.log(`第 ${index + 1}/${plan.blocks.length} 塊 ${block.id}：${block.configs.length} 個配置、${blockGames(block)} 局；${workers} 個行程`);
  const engine = new SelfPlayEngine();
  const started = Date.now();
  const results = await runSharded<string>(block.configs.length, (k) => playConfig(engine, block, block.configs[k], entrants, roster.knights), workers, `arena:block ${block.id}`);
  const elapsedSec = Math.round((Date.now() - started) / 100) / 10;
  const file: BlockResult = { schema: FULL_SCHEMA, format: 'full-block', engineHash: plan.engineHash, rosterHash: plan.rosterKey, block, results, elapsedSec, workers };
  const out = resolveArg(args.get('out')!);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(file));
  const rate = blockGames(block) / Math.max(elapsedSec, 0.1);
  console.log(`完成 ${blockGames(block)} 局，${elapsedSec} 秒（這台每秒 ${rate.toFixed(2)} 局，每個行程每秒 ${(rate / workers).toFixed(2)} 局）→ ${out}`);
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

function readHistory(dir: string): HistorySnapshot[] {
  if (!fs.existsSync(dir)) return [];
  const snaps: HistorySnapshot[] = [];
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const s = parseSnapshot(readJson(path.join(dir, name)));
    if (s && `${s.period}.json` === name) snaps.push(s);
  }
  return snaps;
}

function compactJson(s: HistorySnapshot): string {
  const bots = Object.entries(s.bots).map(([id, t]) => `    ${JSON.stringify(id)}: ${JSON.stringify(t)}`).join(',\n');
  const head = { schema: s.schema, kind: s.kind, period: s.period, games: s.games, runs: s.runs };
  return `${JSON.stringify(head, null, 2).replace(/\n}$/, '')},\n  "bots": {\n${bots}\n  }\n}\n`;
}

export function mergeCmd(args: Map<string, string>, arenaDir: string, resolveArg: (p: string) => string): void {
  const plan = readJson(resolveArg(args.get('plan')!)) as PlanFile;
  const { schedule, state, bots, roster, engine, rejected } = loadAll(arenaDir, plan.date);
  if (engine !== plan.engineHash) throw new Error('合併用的程式碼和 plan 的引擎版本不同（要用同一個 commit）');
  const files = listJson(resolveArg(args.get('in')!)).map((f) => readJson(f) as BlockResult).filter((f) => f && f.format === 'full-block');
  const usable = files.filter((f) => f.rosterHash === plan.rosterKey);
  const { games, skipped } = applyBlocks(state, usable, roster);
  markComplete(state, schedule);
  if (games > 0) { state.today.runs++; state.today.games += games; }
  const elapsed = files.map((f) => f.elapsedSec).filter((x) => x > 0);
  const rates = files.filter((f) => f.elapsedSec > 0).map((f) => blockGames(f.block) / f.elapsedSec).sort((a, b) => a - b);
  const median = rates.length ? rates[Math.floor(rates.length / 2)] : 0;

  // 排行榜：下一批還要跑多少用「合併後」的狀態重新算。
  const next = planWave(state, schedule, roster);
  // 還沒做完的全部局數（不只是下一批排不下的）。
  const after = { progress: next.progress, remainingGames: next.progress.reduce((a, p) => a + p.total - p.done, 0) };
  const board = buildFullLeaderboard({ bots, state, schedule, plan: after, generatedAt: new Date().toISOString(), rejected });
  const histDir = path.join(arenaDir, 'history');
  const existing = readHistory(histDir);
  const prev = existing.find((s) => s.kind === 'day' && s.period === plan.date) ?? null;
  const day = applyRunToDay(prev, plan.date, games, board);
  if (prev && games === 0) day.runs = prev.runs;
  const snaps = [...existing.filter((s) => s !== prev), day];
  const rollup = planRollup(snaps, plan.date);
  fs.mkdirSync(histDir, { recursive: true });
  const final = snaps.filter((s) => !(s.kind === 'day' && rollup.remove.includes(`${s.period}.json`)) && !(s.kind === 'week' && rollup.write.has(`${s.period}.json`)));
  final.push(...rollup.write.values());
  fs.writeFileSync(path.join(histDir, `${day.period}.json`), compactJson(day));
  for (const [name, s] of rollup.write) fs.writeFileSync(path.join(histDir, name), compactJson(s));
  for (const name of rollup.remove) fs.rmSync(path.join(histDir, name), { force: true });
  const missing = plan.blocks.filter((b) => !files.some((f) => f.block.id === b.id)).map((b) => b.id);
  board.daily = {
    date: plan.date,
    kind: 'daily',
    gamesToday: state.today.games,
    runsToday: state.today.runs,
    gamesTotal: totalGames(final),
    shards: files.length,
    missingGames: plan.blocks.filter((b) => missing.includes(b.id)).reduce((a, b) => a + blockGames(b), 0),
    gamesPerSecPerRunner: Math.round(median * 100) / 100,
    slowestShardSec: elapsed.length ? Math.max(...elapsed) : 0,
  };
  board.trend = buildTrend(final, board.bots.map((b) => b.id));
  fs.writeFileSync(path.join(arenaDir, 'state.json'), `${JSON.stringify(state)}\n`);
  fs.writeFileSync(path.join(arenaDir, 'leaderboard.json'), `${JSON.stringify(board, null, 2)}\n`);

  const cov = board.coverage!;
  const fmt = (n: number): string => n.toLocaleString('en-US');
  const lines = [
    `### AI 擂台（全配置，${plan.date}，模式 ${schedule.mode}）`,
    '',
    `這一批收進 ${fmt(games)} 局（${files.length}/${plan.blocks.length} 塊${missing.length ? `；沒收到：${missing.join('、')}` : ''}${skipped.length ? `；略過：${skipped.join('、')}` : ''}）；今天 ${fmt(state.today.games)} 局；之後還剩 ${fmt(after.remainingGames)} 局排在下一批。`,
    `每個 runner 每秒 ${board.daily.gamesPerSecPerRunner} 局（各塊中位數）；最慢的一塊 ${(board.daily.slowestShardSec / 60).toFixed(1)} 分鐘。引擎版本 \`${state.engineHash}\`。`,
    `涵蓋率：全百科對照 ${fmt(cov.reference.games)}/${fmt(cov.reference.total)}；騎士抽樣跑完 ${cov.sweep.complete}/${cov.sweep.knights} 位（每位 ${fmt(cov.sweep.gamesPerKnight)} 局）；`
      + `今天 1騎士+9百科 ${fmt(cov.typeA.games)} 局（全部配置的 ${cov.typeA.pct}%）、全騎士桌 ${fmt(cov.typeB.games)} 局（${cov.typeB.pct}%）。`,
    '',
    '| 名次 | 機器人 | 總分 [95%] | 紅方分 | 藍方分 | 勝率差（百分點） | 抽樣局數 | 今天抽查 | 今天全騎士桌 |',
    '|---|---|---|---|---|---|---|---|---|',
    ...board.bots.map((b) => {
      const r = b.rating;
      const pd = b.paired ? `${b.paired.all.diff >= 0 ? '+' : ''}${b.paired.all.diff} [${b.paired.all.low}, ${b.paired.all.high}]${b.paired.complete ? '' : '（跑到一半）'}` : '—';
      return `| ${b.rank} | ${b.name} | ${r.overall.rating.toFixed(0)} [${r.overall.low.toFixed(0)}, ${r.overall.high.toFixed(0)}] | ${r.red.rating.toFixed(0)} | ${r.blue.rating.toFixed(0)} | ${pd} | ${b.games} | ${b.today?.typeA.n ?? 0} | ${b.today?.typeB ?? 0} |`;
    }),
    '',
  ];
  const md = lines.join('\n');
  console.log(md);
  if (args.has('summary')) fs.appendFileSync(resolveArg(args.get('summary')!), `${md}\n`);
}
