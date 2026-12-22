/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 騎士 AI 量測的彙總：把各片的牌譜接起來，算成對結果，寫 summary.json 與 summary.md。
 *
 *   cd packages/server && npx tsx scripts/measure/aggregate.ts --in <資料夾> --out <資料夾>
 *     [--mode selfplay|human|both] [--games N] [--meta meta.json]
 *
 * `--in` 裡要有（`.github/workflows/knight-measure.yml` 的各片就是這樣命名；本機自己跑的牌譜照這個名字放也可以）：
 *   自我對打  sp_base_*.jsonl、sp_cand_*.jsonl      （percivalSelfPlay.ts --jsonl；一邊可以很多片）
 *   真人重播  h_{base,cand}_{bot,tier}.jsonl          （humanPrBenchmark.ts --dump）
 *             h_{base,cand}_{bot,tier}.dataset        （選填：那一邊 games_cache.json 的 sha256，用來確認兩邊資料集相同）
 *   各片回報  run_*.json                              （給了 --meta 才看：{kind, arm, sha, flags}＝那一片實際跑的版本與開關）
 * `--games N`：自我對打兩邊都要剛好有局號 0..N−1，少一局就失敗（不給＝有幾局算幾局）。
 * `--meta`：這次量測宣告的版本與開關（工作流程帶進來）。給了就逐片對 run_*.json，有一片不一樣就失敗。
 * 只印彙總數字，不印任何一局的內容。說明見 docs/ai/MEASURE.md。
 */
import * as fs from 'fs';
import * as path from 'path';
import { addGame, pairHuman, pairSelfPlay, rangeGaps, type GameStat, type HumanRow, type SelfPlayGame } from './pair';
import { renderMarkdown, runProblems, type HumanTable, type MeasureMeta, type MeasureSummary, type RunFact } from './summary';

interface Args { in: string; out: string; mode: 'selfplay' | 'human' | 'both'; games?: number; meta?: string }

function parseArgs(argv: string[]): Args {
  const args: Partial<Args> = { mode: 'both' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case '--in': args.in = path.resolve(next()); break;
      case '--out': args.out = path.resolve(next()); break;
      case '--mode': {
        const v = next();
        if (v !== 'selfplay' && v !== 'human' && v !== 'both') throw new Error(`--mode 要是 selfplay、human 或 both：${v}`);
        args.mode = v;
        break;
      }
      case '--games': {
        const v = Number(next());
        if (!Number.isInteger(v) || v < 1) throw new Error('--games 要是正整數');
        args.games = v;
        break;
      }
      case '--meta': args.meta = path.resolve(next()); break;
      default: throw new Error(`unknown argument ${a}`);
    }
  }
  if (!args.in || !args.out) throw new Error('--in 與 --out 必填');
  return args as Args;
}

const lines = (file: string): string[] => fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);

/** 一邊所有片的自我對打牌譜 → 局號 → 濃縮的一局。`expect`：要剛好有局號 0..expect−1。 */
function loadSelfPlay(dir: string, arm: 'base' | 'cand', expect?: number): Map<number, GameStat> {
  const games = new Map<number, GameStat>();
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(`sp_${arm}_`) && f.endsWith('.jsonl')).sort();
  if (files.length === 0) throw new Error(`找不到 sp_${arm}_*.jsonl`);
  for (const f of files) {
    try {
      for (const line of lines(path.join(dir, f))) addGame(games, JSON.parse(line) as SelfPlayGame);
    } catch (e) {
      throw new Error(`${f}：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (expect !== undefined) {
    const gaps = rangeGaps(games, expect);
    if (gaps.missing > 0 || gaps.outside > 0) throw new Error(`${arm} 應該剛好有局號 0..${expect - 1}：缺 ${gaps.missing} 局、範圍外 ${gaps.outside} 局`);
  }
  return games;
}

function loadHuman(dir: string, table: 'bot' | 'tier'): HumanTable {
  const read = (arm: string): { rows: HumanRow[]; dataset: string | null } => {
    const file = path.join(dir, `h_${arm}_${table}.jsonl`);
    if (!fs.existsSync(file)) throw new Error(`找不到 h_${arm}_${table}.jsonl`);
    const ds = path.join(dir, `h_${arm}_${table}.dataset`);
    return {
      rows: lines(file).map((l) => {
        const x = JSON.parse(l) as HumanRow;
        return { gi: x.gi, seat: x.seat, type: x.type, role: x.role, idx: x.idx, bot: x.bot, agree: x.agree, botAction: x.botAction };
      }),
      dataset: fs.existsSync(ds) ? fs.readFileSync(ds, 'utf8').trim() : null,
    };
  };
  const base = read('base');
  const cand = read('cand');
  const pair = pairHuman(base.rows, cand.rows);
  if (pair.rows.paired === 0) throw new Error(`真人重播 ${table} 表兩邊沒有相同的決策（基準 ${pair.rows.base}、候選 ${pair.rows.cand}）`);
  return { ...pair, datasetSame: base.dataset && cand.dataset ? base.dataset === cand.dataset : null };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const meta = args.meta ? (JSON.parse(fs.readFileSync(args.meta, 'utf8')) as MeasureMeta) : {};
  const summary: MeasureSummary = { schema: 1, meta: { ...meta, mode: meta.mode ?? args.mode }, runsChecked: null, selfplay: null, human: null };
  if (args.meta) {
    const runs = fs.readdirSync(args.in).filter((f) => /^run_.*\.json$/.test(f)).map((f) => JSON.parse(fs.readFileSync(path.join(args.in, f), 'utf8')) as RunFact);
    const problems = runProblems(meta, runs, args.mode);
    if (problems.length > 0) throw new Error(`各片實際跑的和這次量測宣告的不一樣：\n${problems.join('\n')}`);
    summary.runsChecked = runs.filter((r) => args.mode === 'both' || r.kind === args.mode).length;
  }
  if (args.mode !== 'human') {
    summary.selfplay = pairSelfPlay(loadSelfPlay(args.in, 'base', args.games), loadSelfPlay(args.in, 'cand', args.games));
    if (summary.selfplay.n === 0) throw new Error('自我對打兩邊沒有相同的局號');
  }
  if (args.mode !== 'selfplay') summary.human = { bot: loadHuman(args.in, 'bot'), tier: loadHuman(args.in, 'tier') };
  fs.mkdirSync(args.out, { recursive: true });
  fs.writeFileSync(path.join(args.out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  const md = renderMarkdown(summary);
  fs.writeFileSync(path.join(args.out, 'summary.md'), md);
  console.log(md);
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
