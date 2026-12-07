/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * Agreement benchmark — how often does the production AI make the same
 * decision a given human made in the logged 10-player games?
 *
 *   pnpm --filter @avalon/server exec tsx scripts/agreementBenchmark.ts \
 *     --player ED [--player Sin] [--limit N] [--json out.json] [--no-population]
 *
 * Options:
 *   --player NAME        named player(s) to score (repeat or comma-separate;
 *                        default "ED,Sin"; the first one is the primary)
 *   --limit N            only the first N replayable games (source order)
 *   --json PATH          write the full aggregated result as JSON
 *   --no-population      skip the all-seats population replay (faster)
 *   --min-role-games N   top-performer eligibility (default 30)
 *   --top N              top performers kept per role (default 10)
 *   --prior K|auto       shrinkage pseudo-games for the adjusted win rate
 *                        (default auto = empirical Bayes per role, clamped 20..300)
 *   --source sheets|canonical
 *                        sheets (default): historical benchmark.
 *                        canonical: separate baseline, ordered as in game_db.
 *   --cache PATH         sheets source only (default ./sheets_cache.json)
 *   --game-db PATH       canonical source game_db.json (optional paired override)
 *   --names-cache PATH   canonical source games_cache.json (optional paired override)
 *                        Pass both overrides or neither; named JSON remains private.
 *   --flag NAME[=V]      AgentTuning switch for the agents (repeatable; see
 *                        src/ai/AgentTuning.ts; default = production default
 *                        + AVALON_TUNING_* env)
 *   --legacy             start from the pre-2026-10-12 tuning (all off)
 *                        before applying --flag
 *
 * Agent = `HeuristicAgent.act` exactly as the GameServer bot calls it (with
 * USE_FORWARD_REASONING the decision is routed through ForwardAgent; the
 * forward telemetry printed below confirms it), plus
 * `HeuristicAgent.pickLakeTarget` / `declareLake` for the lake.
 * Deterministic: Math.random is reseeded per (game, seat, decision).
 * Besides the headline table it prints a Lady-of-the-Lake table (target:
 * all / blue holders / per blue role / red holders / per red role; red
 * holder claim: overall / per role).
 */

import { createHash } from 'node:crypto';
import * as fs from 'fs';
import * as path from 'path';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import {
  LEGACY_AGENT_TUNING,
  describeAgentTuning,
  parseTuningFlag,
  resolveAgentTuning,
  type AgentTuning,
} from '../src/ai/AgentTuning';
import { getForwardTelemetry } from '../src/ai/forward/ForwardAgent';
import {
  DEFAULT_EVIL_LAKE_HUMAN_OPTIONS,
  evilLakeHumanOptionsFromEnv,
  setEvilLakeHumanOptions,
} from '../src/ai/LakePolicy';
import { setVouchFollowUpOptions, vouchFollowUpOptionsFromEnv } from '../src/ai/RedLakeFollowUp';
import { goodVouchOptionsFromEnv, setGoodVouchOptions } from '../src/ai/GoodLakeFollowUp';
import { DEFAULT_TEAM_REUSE_OPTIONS, setTeamReuseOptions, teamReuseOptionsFromEnv } from '../src/ai/TeamReuse';
import { redR1TeammateOptionsFromEnv, setRedR1TeammateOptions } from '../src/ai/RedR1Teammate';
import { rowsFromSheet, parseReplayGame, type ReplayGame } from '../src/ai/benchmark/sheetsReplay';
import { loadGameDbReplays } from '../src/ai/benchmark/gameDbReplay';
import { replayGame, type DecisionOutcome } from '../src/ai/benchmark/agreement';
import { computeTopPerformers, cohortKey, BENCHMARK_ROLES } from '../src/ai/benchmark/cohorts';
import {
  addOutcome,
  emptyCohort,
  formatDivergence,
  formatTable,
  pct,
  topDivergences,
  type CohortReport,
} from '../src/ai/benchmark/report';

interface Args {
  players: string[];
  limit?: number;
  json?: string;
  population: boolean;
  minRoleGames: number;
  top: number;
  prior: number | 'auto';
  cache: string;
  flags: Partial<AgentTuning>;
  legacy: boolean;
  source?: 'sheets' | 'canonical';
  gameDb?: string;
  namesCache?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    players: [],
    population: true,
    minRoleGames: 30,
    top: 10,
    prior: 'auto',
    cache: path.resolve(__dirname, '..', 'sheets_cache.json'),
    flags: {},
    legacy: false,
  };
  let customSheetCache = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case '--player': args.players.push(...next().split(',').map((s) => s.trim()).filter(Boolean)); break;
      case '--limit': args.limit = Number.parseInt(next(), 10); break;
      case '--json': args.json = next(); break;
      case '--no-population': args.population = false; break;
      case '--min-role-games': args.minRoleGames = Number.parseInt(next(), 10); break;
      case '--top': args.top = Number.parseInt(next(), 10); break;
      case '--prior': {
        const v = next();
        args.prior = v === 'auto' ? 'auto' : Number.parseFloat(v);
        break;
      }
      case '--source': {
        const source = next();
        if (source !== 'sheets' && source !== 'canonical') throw new Error('--source must be sheets or canonical');
        args.source = source;
        break;
      }
      case '--cache': args.cache = path.resolve(next()); customSheetCache = true; break;
      case '--game-db': args.gameDb = path.resolve(next()); break;
      case '--names-cache': args.namesCache = path.resolve(next()); break;
      case '--flag': Object.assign(args.flags, parseTuningFlag(next())); break;
      case '--legacy': args.legacy = true; break;
      case '--help': case '-h':
        console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
        process.exit(0);
        break;
      default: throw new Error(`unknown argument ${a}`);
    }
  }
  if (args.source === 'canonical') {
    if (customSheetCache) throw new Error('--cache is only for the sheets source');
    if (Boolean(args.gameDb) !== Boolean(args.namesCache)) {
      throw new Error('--game-db and --names-cache must be supplied together');
    }
  } else if (args.gameDb || args.namesCache) {
    throw new Error('--game-db and --names-cache require --source canonical');
  }
  if (args.players.length === 0) args.players = ['ED', 'Sin'];
  return args;
}

interface InputEvidence { file: string; sha256: string }
interface CanonicalEvidence {
  baseline: 'canonical-v1';
  order: 'game-db';
  named: number;
  gameDb: InputEvidence;
  namesCache: InputEvidence;
}

function readCanonicalInput(file: string): { data: unknown; evidence: InputEvidence } {
  const bytes = fs.readFileSync(file);
  return {
    data: JSON.parse(bytes.toString('utf8')) as unknown,
    evidence: { file: path.basename(file), sha256: createHash('sha256').update(bytes).digest('hex') },
  };
}

function loadBenchmarkSource(args: Args): {
  games: ReplayGame[];
  recorded: number;
  parseFailures: Map<string, number>;
  canonical?: CanonicalEvidence;
} {
  if (args.source === 'canonical') {
    const db = readCanonicalInput(args.gameDb ?? path.resolve(__dirname, '..', 'game_db.json'));
    const names = readCanonicalInput(args.namesCache ?? path.resolve(__dirname, '..', 'games_cache.json'));
    const loaded = loadGameDbReplays(db.data, names.data);
    if (loaded.games.length === 0) throw new Error('No eligible canonical game_db replays');
    if (loaded.named === 0) throw new Error('No canonical replays joined to names; check the paired caches');
    // Keep this independent baseline's source order and canonical IDs. The
    // historical sheet order and numeric-ID seeds still belong to sheets.
    return {
      games: loaded.games,
      recorded: (db.data as { games: unknown[] }).games.length,
      parseFailures: new Map(Object.entries(loaded.rejected)),
      canonical: {
        baseline: 'canonical-v1', order: 'game-db', named: loaded.named,
        gameDb: db.evidence, namesCache: names.evidence,
      },
    };
  }

  const data = JSON.parse(fs.readFileSync(args.cache, 'utf8')) as Record<string, string[][]>;
  const rows = rowsFromSheet(data['牌譜'] ?? []);
  const parseFailures = new Map<string, number>();
  let recorded = 0;
  const games: ReplayGame[] = [];
  for (const row of rows) {
    if (!(row['文字記錄'] ?? '').trim()) continue;
    recorded += 1;
    const res = parseReplayGame(row);
    if (res.ok) games.push(res.game);
    else parseFailures.set(res.reason, (parseFailures.get(res.reason) ?? 0) + 1);
  }
  return { games, recorded, parseFailures };
}

const ROLE_COLUMNS: Array<{ label: string; key: (role: string) => string }> = [
  { label: 'team R2+', key: (r) => `team/R2+ role=${r}` },
  { label: 'vote R2', key: (r) => `vote/R2 role=${r}` },
  { label: 'vote R3+', key: (r) => `vote/R3+ role=${r}` },
  { label: 'anomaly', key: (r) => `vote/human-anomaly role=${r}` },
  { label: 'quest', key: (r) => `quest/role=${r}` },
  { label: 'lake tgt', key: (r) => `lakeTarget/role=${r}` },
  { label: 'lake claim', key: (r) => `lakeClaim/role=${r}` },
  { label: 'assassin', key: (r) => `assassinate/role=${r}` },
];

function roleTable(cohorts: readonly CohortReport[]): string {
  const header = ['role', 'cohort', ...ROLE_COLUMNS.map((c) => c.label)];
  const rows: string[][] = [];
  for (const role of BENCHMARK_ROLES) {
    cohorts.forEach((c, i) => {
      rows.push([
        i === 0 ? role : '',
        c.label,
        ...ROLE_COLUMNS.map((col) => {
          const t = c.metrics[col.key(role)];
          return t && t.n > 0 ? `${pct(t.agent, t.n)}/${t.n}` : '—';
        }),
      ]);
    });
  }
  const all = [header, ...rows];
  const widths = header.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  return all.map((r) => r.map((c, i) => c.padEnd(widths[i])).join('  ')).join('\n');
}

const EVIL_LAKE_ROLES = ['assassin', 'morgana', 'mordred', 'oberon'] as const;
const GOOD_LAKE_ROLES = ['merlin', 'percival', 'loyal'] as const;

/**
 * Lady-of-the-Lake rows for every cohort: target (all / blue holders / per
 * blue role / red holders / per red role) and the red holder's claim
 * (overall / per red role). Format: agent% (default% / rule%) n.
 */
function lakeTable(cohorts: readonly CohortReport[]): string {
  const rows: Array<{ label: string; key: string }> = [
    { label: 'lake target (all)', key: 'lakeTarget/all' },
    { label: 'lake target (blue holder)', key: 'lakeTarget/side=good' },
    ...GOOD_LAKE_ROLES.map((r) => ({ label: `lake target ${r}`, key: `lakeTarget/role=${r}` })),
    { label: 'lake target (red holder)', key: 'lakeTarget/side=evil' },
    ...EVIL_LAKE_ROLES.map((r) => ({ label: `lake target ${r}`, key: `lakeTarget/role=${r}` })),
    { label: 'lake claim (red holder)', key: 'lakeClaim/side=evil' },
    ...EVIL_LAKE_ROLES.map((r) => ({ label: `lake claim ${r}`, key: `lakeClaim/role=${r}` })),
  ];
  return formatTable(cohorts, rows).split('\n').slice(0, rows.length + 1).join('\n');
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const tuning = resolveAgentTuning(args.flags, args.legacy ? { ...LEGACY_AGENT_TUNING } : undefined);
  // Benchmark-only tactic mix for `evilLakeHumanStrategy`
  // (AVALON_EVIL_LAKE_HUMAN_VARIANT, e.g. "chaos=never"); the server never reads it.
  const evilLakeOptions = evilLakeHumanOptionsFromEnv();
  setEvilLakeHumanOptions(evilLakeOptions);
  // Benchmark-only knob for `evilVouchFollowUp` (AVALON_VOUCH_FOLLOW_UP_VARIANT, e.g.
  // "decisiveWindow=exempt"); the server never reads it.
  const vouchOptions = vouchFollowUpOptionsFromEnv();
  setVouchFollowUpOptions(vouchOptions);
  if (process.env.AVALON_VOUCH_FOLLOW_UP_VARIANT) process.stderr.write(`evilVouchFollowUp variant: ${JSON.stringify(vouchOptions)}\n`);
  // Benchmark-only knob for `goodVouchFollowUp` (AVALON_GOOD_VOUCH_VARIANT, e.g. "scope=own").
  const goodVouchOptions = goodVouchOptionsFromEnv();
  setGoodVouchOptions(goodVouchOptions);
  if (process.env.AVALON_GOOD_VOUCH_VARIANT) process.stderr.write(`goodVouchFollowUp variant: ${JSON.stringify(goodVouchOptions)}\n`);
  // Benchmark-only weights of `teamReuse` (AVALON_TEAM_REUSE_VARIANT, e.g.
  // "success=1,reject=0.45,mission=0.6", "evil.success=9", "camps=good"); the server never reads it.
  // Always printed, so every run's log records the weights it used.
  const teamReuseOptions = teamReuseOptionsFromEnv();
  setTeamReuseOptions(teamReuseOptions);
  const teamReuseIsDefault = JSON.stringify(teamReuseOptions) === JSON.stringify(DEFAULT_TEAM_REUSE_OPTIONS);
  process.stderr.write(`teamReuse weights${teamReuseIsDefault ? ' (defaults)' : ' (variant)'}: ${JSON.stringify(teamReuseOptions)}\n`);
  // Benchmark-only knob for `redR1Teammate` (AVALON_RED_R1_TEAMMATE_VARIANT, e.g.
  // "talk=always"); the server never reads it.
  setRedR1TeammateOptions(redR1TeammateOptionsFromEnv());
  if (process.env.AVALON_RED_R1_TEAMMATE_VARIANT) process.stderr.write(`redR1Teammate variant: ${JSON.stringify(redR1TeammateOptionsFromEnv())}\n`);
  if (JSON.stringify(evilLakeOptions) !== JSON.stringify(DEFAULT_EVIL_LAKE_HUMAN_OPTIONS)) {
    process.stderr.write(`evilLakeHumanStrategy tactic mix: ${JSON.stringify(evilLakeOptions)}\n`);
  }
  const started = Date.now();
  const { games: allGames, recorded, parseFailures, canonical } = loadBenchmarkSource(args);
  const games = args.limit !== undefined ? allGames.slice(0, args.limit) : allGames;

  const top = computeTopPerformers(allGames, {
    minGames: args.minRoleGames,
    perRole: args.top,
    priorStrength: args.prior,
  });

  const playerCohorts = new Map(args.players.map((p) => [p, emptyCohort(p)]));
  const topCohort = emptyCohort('top/role');
  const population = emptyCohort('population');
  const playerGames = new Map(args.players.map((p) => [p, 0]));

  for (const game of games) {
    const seats: number[] = [];
    for (let seat = 1; seat <= game.playerCount; seat++) {
      const name = game.names[seat - 1];
      const wanted = args.population
        || playerCohorts.has(name)
        || top.members.has(cohortKey(name, game.seatRoles[seat - 1]));
      if (wanted) seats.push(seat);
      if (playerGames.has(name)) playerGames.set(name, (playerGames.get(name) ?? 0) + 1);
    }
    const outcomes: DecisionOutcome[] = replayGame(game, seats, {
      makeAgent: (id) => new HeuristicAgent(id, undefined, undefined, tuning),
    });
    for (const o of outcomes) {
      if (args.population) addOutcome(population, o);
      const pc = playerCohorts.get(o.name);
      if (pc) addOutcome(pc, o);
      if (top.members.has(cohortKey(o.name, o.role))) addOutcome(topCohort, o);
    }
  }

  const telemetry = getForwardTelemetry();
  const cohorts = [...playerCohorts.values(), topCohort, ...(args.population ? [population] : [])];
  const primary = cohorts[0];

  if (canonical) {
    console.log(`independent benchmark baseline: ${canonical.baseline} (order: ${canonical.order}; not comparable to historical sheets results)`);
    console.log(`game_db rows: ${recorded}; replayable 10p games: ${allGames.length}; joined to names: ${canonical.named}; evaluated: ${games.length}`);
    for (const input of [canonical.gameDb, canonical.namesCache]) console.log(`input: ${input.file} SHA-256 ${input.sha256}`);
  } else {
    console.log(`牌譜 rows with a record: ${recorded}; replayable 10p games: ${allGames.length}; evaluated: ${games.length}`);
  }
  console.log(`skipped: ${[...parseFailures].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join('; ')}`);
  console.log(`games per named player: ${[...playerGames].map(([p, n]) => `${p}=${n}`).join(', ')}`);
  console.log(`agent tuning: ${describeAgentTuning(tuning)}`);
  console.log(`forward telemetry: ${telemetry.totalDecisions} decisions via ForwardAgent, ${telemetry.fallbacks} fallbacks`);
  if (telemetry.totalDecisions === 0) {
    console.warn('WARNING: ForwardAgent path not active — results reflect the baseline HeuristicAgent only.');
  }
  console.log('\nAgreement: agent% (default-baseline% / rule-baseline%) n');
  console.log(formatTable(cohorts));
  console.log('\nLady of the Lake: agent% (default-baseline% / rule-baseline%) n');
  console.log(lakeTable(cohorts));
  console.log('\nPer-role agent agreement (agent%/n)');
  console.log(roleTable([primary, topCohort, ...(args.population ? [population] : [])]));
  for (const c of cohorts) {
    console.log(`\nTop divergences — ${c.label}`);
    for (const d of topDivergences(c.situations, 5)) console.log(`  ${formatDivergence(d)}`);
  }
  console.log('\nTop performers (rule: ≥' +
    `${top.options.minGames} games in role, adj = (wins + K·p_role) / (games + K), K per role, top ${top.options.perRole})`);
  for (const role of BENCHMARK_ROLES) {
    const list = top.byRole[role] ?? [];
    console.log(`  ${role.padEnd(9)} p=${pct(top.roleWinRate[role] ?? 0, 1)} K=${(top.priorStrengthByRole[role] ?? 0).toFixed(0)}  ` +
      list.map((r) => `${r.name}(${r.games}g ${pct(r.wins, r.games)}→${pct(r.adjWinRate, 1)})`).join(', '));
  }
  console.log(`\nelapsed ${((Date.now() - started) / 1000).toFixed(1)}s`);

  if (args.json) {
    const perRoleDivergences: Record<string, Record<string, ReturnType<typeof topDivergences>>> = {};
    for (const c of cohorts) {
      perRoleDivergences[c.label] = {};
      for (const role of BENCHMARK_ROLES) {
        perRoleDivergences[c.label][role] = topDivergences(c.roleSituations, 5, (k) => k.startsWith(`${role} | `));
      }
    }
    const out = {
      generatedBy: 'packages/server/scripts/agreementBenchmark.ts',
      options: canonical
        ? { ...args, cache: undefined, gameDb: canonical.gameDb.file, namesCache: canonical.namesCache.file }
        : { ...args, cache: path.basename(args.cache) },
      tuning,
      dataset: {
        ...(canonical ? { canonical } : {}),
        recorded,
        replayable: allGames.length,
        evaluated: games.length,
        skipped: Object.fromEntries(parseFailures),
        gamesPerPlayer: Object.fromEntries(playerGames),
      },
      forwardTelemetry: telemetry,
      topPerformers: { ...top, members: [...top.members] },
      cohorts: Object.fromEntries(cohorts.map((c) => [c.label, c])),
      divergences: Object.fromEntries(cohorts.map((c) => [c.label, topDivergences(c.situations, 15)])),
      perRoleDivergences,
    };
    fs.writeFileSync(path.resolve(args.json), JSON.stringify(out, null, 2));
    console.log(`wrote ${path.resolve(args.json)}`);
  }
}

main();
