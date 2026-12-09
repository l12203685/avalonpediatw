/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * Assassin target model — train + evaluate the conditional-logit model in
 * `src/ai/assassin/AssassinModel.ts` on the logged 10-player games.
 *
 *   pnpm --filter @avalon/server exec tsx scripts/assassinModel.ts \
 *     [--write] [--json out.json] [--cache PATH] [--train-share 0.7] \
 *     [--l2 auto|VALUE] [--folds 5] [--iters 3000] \
 *     [--source sheets|gamedb] [--out FILE]
 *
 * `--source gamedb` (2026-12-08, 站長裁定「改用總庫重算」): the same procedure on
 * the game database `game_db.json` (`benchmark/tableGames.ts`) instead of the
 * frozen `sheets_cache.json` snapshot. Same sampling as before (every replayable
 * 10-player game with a recorded assassination target; no strength or date
 * filter), same split rule (the ids differ, so the buckets do too). `--write`
 * then goes to `assassinModelWeights.gamedb.ts` (export
 * `ASSASSIN_MODEL_WEIGHTS_GAMEDB`), never to the current weights file; the
 * runtime reads it only with `AVALON_AI_TABLES=gamedb` (`aiTableSource.ts`).
 * The version line carries the latest game date and the input digest, not the
 * day of the run: the same database gives byte-identical output.
 *
 * Data: every replayable game (`parseReplayGame`) that reached three blue
 * and has a recorded assassination target. Label = the real Merlin seat;
 * inputs = the assassin's own observation at the assassination phase
 * (`buildReplayObservation`), i.e. public history + the assassin's known
 * allies + the full evil roster (used only to exclude candidates).
 *
 * Split: game id hashed (FNV-1a) mod 100 < 70·share → train, else test.
 * Fixed, so every run sees the same split.
 *
 * Model: P(c = Merlin) ∝ exp(w · x_c) over the good candidates of a game.
 * Features are standardised on the training rows; w is fitted by
 * full-batch Adam on the mean negative log-likelihood + (λ/2)‖w‖²; λ is
 * chosen by k-fold cross-validation on the training games (log-lik).
 * The standardisation is folded into the stored weights.
 *
 * Baselines on the same test games: random (1 / #candidates), the rule
 * baseline of the agreement benchmark, the current HeuristicAgent (legacy
 * tuning, replayed exactly as the agreement benchmark does), the agent
 * with `assassinModel` on and the freshly fitted weights injected (so the
 * line tracks this run's fit, not the weights file on disk), and the human
 * assassin. `--write` regenerates `src/ai/assassin/assassinModelWeights.ts`.
 */

import * as fs from 'fs';
import * as path from 'path';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { LEGACY_AGENT_TUNING } from '../src/ai/AgentTuning';
import {
  ASSASSIN_FEATURE_NAMES,
  pickAssassinTargetByModel,
  type AssassinModelWeights,
} from '../src/ai/assassin/AssassinModel';
import {
  buildExample, dot, evaluate, fitAssassinWeights, renderAssassinWeightsTs, standardise, wilson,
  type Eval, type Example,
} from '../src/ai/assassin/assassinTrain';
import { replaySeat, ruleAssassinate } from '../src/ai/benchmark/agreement';
import { buildReplayObservation, seatOfId } from '../src/ai/benchmark/replayObservation';
import { loadTableGames, parseTableDataSource, type TableDataSource } from '../src/ai/benchmark/tableGames';

interface Args {
  write: boolean;
  json?: string;
  /** Input file; default `sheets_cache.json` / `game_db.json` by `source`. */
  cache?: string;
  source: TableDataSource;
  /** `--write` target; default by `source`. */
  out?: string;
  trainShare: number;
  l2: number | 'auto';
  folds: number;
  iters: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    write: false,
    source: 'sheets',
    trainShare: 0.7,
    l2: 'auto',
    folds: 5,
    iters: 3000,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case '--write': args.write = true; break;
      case '--json': args.json = next(); break;
      case '--cache': args.cache = path.resolve(next()); break;
      case '--source': args.source = parseTableDataSource(next()); break;
      case '--out': args.out = path.resolve(next()); break;
      case '--train-share': args.trainShare = Number.parseFloat(next()); break;
      case '--l2': { const v = next(); args.l2 = v === 'auto' ? 'auto' : Number.parseFloat(v); break; }
      case '--folds': args.folds = Number.parseInt(next(), 10); break;
      case '--iters': args.iters = Number.parseInt(next(), 10); break;
      case '--help': case '-h':
        console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
        process.exit(0);
        break;
      default: throw new Error(`unknown argument ${a}`);
    }
  }
  return args;
}

function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}

function fmtEval(e: Eval): string {
  return `${pct(e.wilson.rate)} [${pct(e.wilson.low)}, ${pct(e.wilson.high)}] (${e.hits}/${e.n}; top-2 ${pct(e.n === 0 ? 0 : e.top2 / e.n)}; mean log-lik ${e.logLik.toFixed(3)})`;
}

// ── Baselines ──────────────────────────────────────────────────

interface BaselineHits {
  human: number;
  random: number;
  rule: number;
  agentLegacy: number;
  agentModel: number;
}

/**
 * `model` = the weights just fitted in this run; the "model" agent replay
 * injects them into `HeuristicAgent`, so the number does not depend on
 * what `assassinModelWeights.ts` held when the process started.
 */
function baselineHits(examples: readonly Example[], model: AssassinModelWeights): BaselineHits {
  let human = 0, random = 0, rule = 0, agentLegacy = 0, agentModel = 0;
  const variants = [
    ['legacy', { ...LEGACY_AGENT_TUNING }, undefined],
    ['model', { ...LEGACY_AGENT_TUNING, assassinModel: true }, model],
  ] as const;
  for (const ex of examples) {
    if (ex.humanSeat === ex.merlinSeat) human++;
    random += 1 / ex.candidates.length;
    const obs = buildReplayObservation(ex.game, ex.assassinSeat, { kind: 'assassination' });
    if (seatOfId(ruleAssassinate(obs)) === ex.merlinSeat) rule++;
    for (const [variant, tuning, weights] of variants) {
      const outcomes = replaySeat(ex.game, ex.assassinSeat, {
        makeAgent: (id) => new HeuristicAgent(id, undefined, undefined, tuning, weights),
      });
      const shot = outcomes.find((o) => o.type === 'assassinate');
      if (shot?.agentHitMerlin) {
        if (variant === 'legacy') agentLegacy++; else agentModel++;
      }
    }
  }
  return { human, random, rule, agentLegacy, agentModel };
}

// ── Main ───────────────────────────────────────────────────────

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const started = Date.now();
  const loaded = loadTableGames(args.source, path.resolve(__dirname, '..'), args.cache);
  const replayable = loaded.games.length;
  const examples: Example[] = [];
  for (const game of loaded.games) {
    const ex = buildExample(game);
    if (ex) examples.push(ex);
  }
  const trainCut = Math.round(args.trainShare * 100);
  const trainSet = examples.filter((e) => e.bucket < trainCut);
  const testSet = examples.filter((e) => e.bucket >= trainCut);
  console.log(`replayable games ${replayable}; with assassination ${examples.length}; train ${trainSet.length}; test ${testSet.length}`);

  const fit = fitAssassinWeights(trainSet, {
    l2: args.l2, folds: args.folds, iters: args.iters,
    onCvRow: (row) => console.log(`  cv λ=${row.l2}: mean log-lik ${row.logLik.toFixed(4)}, hit ${pct(row.hit)}`),
  });
  const { scaler, w, l2 } = fit;
  const cvRows = fit.cv;
  if (args.l2 === 'auto') console.log(`chosen λ=${l2}`);
  const xTrain = trainSet.map((e) => standardise(e, scaler));
  const yTrain = trainSet.map((e) => e.label);
  const xTest = testSet.map((e) => standardise(e, scaler));
  const yTest = testSet.map((e) => e.label);
  const trainEval = evaluate(w, xTrain, yTrain);
  const testEval = evaluate(w, xTest, yTest);

  // Standardisation folded into raw-scale weights (bias cancels in softmax).
  const rawWeights = w.map((wj, j) => wj / scaler.std[j]);
  const stamp = args.source === 'gamedb' ? `game_db（資料到 ${loaded.lastDate}）` : '2026-10-12 sheets_cache';
  const model: AssassinModelWeights = {
    version: `${stamp} ${examples.length} games (train ${trainSet.length}), λ=${l2}`,
    features: [...ASSASSIN_FEATURE_NAMES],
    weights: fit.weights,
  };
  // Sanity: raw-scale model picks the same target as the standardised one.
  let agreeRaw = 0;
  for (const ex of testSet) {
    const obs = buildReplayObservation(ex.game, ex.assassinSeat, { kind: 'assassination' });
    const target = pickAssassinTargetByModel(obs, ex.candidates, model);
    const scores = standardise(ex, scaler).map((row) => dot(w, row));
    const best = scores.map((s, i) => ({ s, i })).sort((a, b) => b.s - a.s || a.i - b.i)[0].i;
    if (ex.candidates[best] === target) agreeRaw++;
  }

  if (args.write) {
    const gamedb = args.source === 'gamedb';
    const file = args.out ?? path.resolve(__dirname, '..', 'src', 'ai', 'assassin', gamedb ? 'assassinModelWeights.gamedb.ts' : 'assassinModelWeights.ts');
    const body = gamedb
      ? renderAssassinWeightsTs(model, 'ASSASSIN_MODEL_WEIGHTS_GAMEDB', [`${loaded.label}；可重播 ${replayable} 局`, `inputDigest ${loaded.digest}`, '執行期要 `AVALON_AI_TABLES=gamedb` 才會讀這個檔（`aiTableSource.ts`）；和現行權重的對照量測：`scripts/aiTablesCompare.ts`。'])
      : renderAssassinWeightsTs(model);
    fs.writeFileSync(file, body);
    console.log(`wrote ${file}`);
  }

  // Baselines. The "model" agent replay runs with the weights fitted above
  // injected (not the file on disk — Node's module cache would still hold
  // the old weights after --write), so "agent+model(fresh fit)" is this
  // run's number and should equal `test: model` when the agent's candidate
  // filter agrees with the training candidates.
  const testBase = baselineHits(testSet, model);
  const allBase = baselineHits(examples, model);
  const nTest = testSet.length;
  const nAll = examples.length;

  const weightTable = ASSASSIN_FEATURE_NAMES
    .map((name, j) => ({ name, std: w[j], raw: rawWeights[j] }))
    .sort((a, b) => Math.abs(b.std) - Math.abs(a.std));

  console.log('');
  console.log(`train: model ${fmtEval(trainEval)}`);
  console.log(`test:  model ${fmtEval(testEval)}  (raw-scale argmax agrees with standardised on ${agreeRaw}/${nTest})`);
  console.log(`test baselines (n=${nTest}): human ${pct(testBase.human / nTest)} (${testBase.human}); random ${pct(testBase.random / nTest)}; rule ${pct(testBase.rule / nTest)} (${testBase.rule}); agent legacy ${pct(testBase.agentLegacy / nTest)} (${testBase.agentLegacy}); agent+model(fresh fit) ${pct(testBase.agentModel / nTest)} (${testBase.agentModel})`);
  console.log(`all games (n=${nAll}): human ${pct(allBase.human / nAll)}; random ${pct(allBase.random / nAll)}; rule ${pct(allBase.rule / nAll)}; agent legacy ${pct(allBase.agentLegacy / nAll)}; agent+model(fresh fit) ${pct(allBase.agentModel / nAll)}`);
  console.log('');
  console.log('| 特徵 | 標準化權重 | 原始尺度權重 |');
  console.log('|---|---|---|');
  for (const r of weightTable) console.log(`| ${r.name} | ${r.std.toFixed(3)} | ${r.raw.toFixed(3)} |`);
  console.log(`\nelapsed ${((Date.now() - started) / 1000).toFixed(1)}s`);

  if (args.json) {
    const out = {
      generatedBy: 'packages/server/scripts/assassinModel.ts',
      options: { ...args, cache: args.cache ? path.basename(args.cache) : undefined, out: undefined },
      dataset: { source: args.source, digest: loaded.digest, lastDate: loaded.lastDate, replayable, withAssassination: examples.length, train: trainSet.length, test: testSet.length },
      l2,
      cv: cvRows,
      train: trainEval,
      test: testEval,
      baselines: {
        test: { n: nTest, ...testBase },
        all: { n: nAll, ...allBase },
        testRates: {
          human: wilson(testBase.human, nTest),
          rule: wilson(testBase.rule, nTest),
          agentLegacy: wilson(testBase.agentLegacy, nTest),
          agentModel: wilson(testBase.agentModel, nTest),
          random: testBase.random / nTest,
        },
      },
      weights: weightTable,
      model,
    };
    fs.writeFileSync(path.resolve(args.json), JSON.stringify(out, null, 2));
    console.log(`wrote ${path.resolve(args.json)}`);
  }
}

main();
