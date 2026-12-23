/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * Percival self-play A/B — production default on every seat (the live 百科 bot in an all-bot room,
 * `PROFILE_OVERRIDES.ai = {}`), against the same seeds with extra switches (`--flag`) on top of the
 * production default. Unlike `selfPlayHomogeneous.ts` (both arms on top of legacy) both arms start from
 * `getDefaultAgentTuning()`.
 *
 *   pnpm --filter @avalon/server exec tsx scripts/percivalSelfPlay.ts \
 *     [--flag NAME[=V] ...] [--games 4000] [--seed S] [--start 0] [--players 10] [--jsonl out.jsonl]
 *
 * Each seed is played twice from the identical seating + roles (setup PRNG from (seed, index), decision
 * PRNG from (seed, index, seat, context), same as selfPlayHomogeneous.ts). Reports per arm: blue win
 * (三藍活), three blue missions, Merlin assassinated given three blue, and Percival metrics (both thumbs
 * on a Percival team before the thumbs are resolved, Merlin on Percival's teams, Percival's teams with a
 * red) with 95% intervals; paired differences for the win rates.
 *
 * `--jsonl` writes one line per game and arm (roles by seat, every proposal and vote, missions, lake,
 * assassination) for the replay diagnostics.
 */
import * as fs from 'fs';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { describeAgentTuning, getDefaultAgentTuning, parseTuningFlag, resolveAgentTuning, type AgentTuning } from '../src/ai/AgentTuning';
import { seededRandom, withSeededRandom } from '../src/ai/benchmark/agreement';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../src/ai/types';
import { percivalLinesStats } from '../src/ai/PercivalLines';
import { merlinLoyalViewStats } from '../src/ai/MerlinLoyalView';
import { rsiR3Stats } from '../src/ai/RsiRedBlueR3';

interface Args { flags: Partial<AgentTuning>; games: number; seed: number; start: number; players: number; jsonl?: string; only?: 'base' | 'variant' }

function parseArgs(argv: string[]): Args {
  const args: Args = { flags: {}, games: 2000, seed: 20261209, start: 0, players: 10 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    switch (a) {
      case '--flag': Object.assign(args.flags, parseTuningFlag(next())); break;
      case '--games': args.games = Number.parseInt(next(), 10); break;
      case '--seed': args.seed = Number.parseInt(next(), 10); break;
      case '--start': args.start = Number.parseInt(next(), 10); break;
      case '--players': args.players = Number(next()); break;
      case '--jsonl': args.jsonl = next(); break;
      case '--only': args.only = next() === 'variant' ? 'variant' : 'base'; break;
      default: throw new Error(`unknown argument ${a}`);
    }
  }
  if (!Number.isInteger(args.players) || args.players < 5 || args.players > 10) throw new Error(`--players needs 5–10, got ${args.players}`);
  return args;
}

interface PercDecision { round: number; failCount: number; team: string[]; thumbs: string[] }

class SeededAgent implements AvalonAgent {
  readonly agentType = 'heuristic' as const;
  private readonly inner: HeuristicAgent;
  gameSeed = '';
  role = '';
  readonly percTeams: PercDecision[] = [];

  constructor(readonly agentId: string, tuning: AgentTuning) {
    this.inner = new HeuristicAgent(agentId, undefined, undefined, tuning);
  }

  private seedFor(obs: PlayerObservation, extra = ''): string {
    return [
      this.gameSeed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`,
      `V${obs.voteHistory.length}`, `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`,
      obs.proposedTeam.join(','), extra,
    ].join('|');
  }

  onGameStart(obs: PlayerObservation): void { this.role = obs.myRole; this.inner.onGameStart(obs); }

  act(obs: PlayerObservation): AgentAction {
    const action = withSeededRandom(this.seedFor(obs), () => this.inner.act(obs));
    if (obs.myRole === 'percival' && action.type === 'team_select') {
      this.percTeams.push({ round: obs.currentRound, failCount: obs.failCount, team: [...action.teamIds], thumbs: [...(obs.knownWizards ?? [])] });
    }
    return action;
  }

  pickLakeTarget(obs: PlayerObservation, validTargets?: readonly string[]): string {
    return withSeededRandom(this.seedFor(obs, 'lake'), () => this.inner.pickLakeTarget(obs, validTargets));
  }

  declareLake(obs: PlayerObservation, targetId: string, trueFaction: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    return withSeededRandom(this.seedFor(obs, `claim-${targetId}`), () => this.inner.declareLake(obs, targetId, trueFaction));
  }

  onGameEnd(obs: PlayerObservation, won: boolean): void { this.inner.onGameEnd(obs, won); }
}

interface Tally {
  n: number; blue: number; threeBlue: number; killed: number;
  percDouble: number; percTeams: number; percMerlin: number; percRed: number; percTeamsR2: number; percMerlinR2: number;
}
const emptyTally = (): Tally => ({ n: 0, blue: 0, threeBlue: 0, killed: 0, percDouble: 0, percTeams: 0, percMerlin: 0, percRed: 0, percTeamsR2: 0, percMerlinR2: 0 });

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const base = getDefaultAgentTuning();
  const tunings: Record<'base' | 'variant', AgentTuning> = { base, variant: resolveAgentTuning(args.flags, base) };
  const arms = args.only ? [args.only] : (['base', 'variant'] as const);
  const engine = new SelfPlayEngine();
  const tally: Record<'base' | 'variant', Tally> = { base: emptyTally(), variant: emptyTally() };
  const blueDiff: number[] = [];
  const out = args.jsonl ? fs.createWriteStream(args.jsonl) : null;
  const originalLog = console.log;
  const originalRandom = Math.random;
  const started = Date.now();
  console.log = (): void => undefined;
  try {
    for (let i = args.start; i < args.start + args.games; i++) {
      const blue: Partial<Record<'base' | 'variant', number>> = {};
      for (const arm of arms) {
        const agents = Array.from({ length: args.players }, (_, k) => new SeededAgent(`P${k + 1}`, tunings[arm]));
        const gameSeed = `${args.seed}|${i}`;
        for (const a of agents) a.gameSeed = gameSeed;
        Math.random = seededRandom(`${gameSeed}|setup`);
        let res;
        try {
          res = await engine.runGame(agents, false);
        } finally {
          Math.random = originalRandom;
        }
        const t = tally[arm];
        t.n++;
        blue[arm] = res.winner === 'good' ? 1 : 0;
        t.blue += blue[arm]!;
        if (res.threeBlue) t.threeBlue++;
        if (res.merlinKilled) t.killed++;
        const roleOf = new Map(agents.map((a) => [a.agentId, a.role]));
        const evil = new Set(['assassin', 'morgana', 'mordred', 'oberon', 'minion']);
        const merlin = agents.find((a) => a.role === 'merlin')?.agentId;
        for (const a of agents) {
          for (const d of a.percTeams) {
            t.percTeams++;
            if (d.thumbs.length === 2 && d.thumbs.every((x) => d.team.includes(x))) t.percDouble++;
            if (merlin && d.team.includes(merlin)) t.percMerlin++;
            if (d.team.some((x) => evil.has(roleOf.get(x) ?? ''))) t.percRed++;
            if (d.round >= 2) { t.percTeamsR2++; if (merlin && d.team.includes(merlin)) t.percMerlinR2++; }
          }
        }
        if (out) {
          const rec = res.v2Record as unknown as Record<string, unknown>;
          out.write(`${JSON.stringify({ i, arm, winner: res.winner, threeBlue: res.threeBlue, merlinKilled: res.merlinKilled, roles: Object.fromEntries(roleOf), rec })}\n`);
        }
      }
      if (blue.base !== undefined && blue.variant !== undefined) blueDiff.push(blue.variant - blue.base);
      const done = i - args.start + 1;
      if (done % 250 === 0) process.stderr.write(`${done}/${args.games} seeds, ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
    }
  } finally {
    console.log = originalLog;
    if (out) await new Promise<void>((resolve) => out.end(resolve));
  }
  const ci = (k: number, n: number): string => {
    const p = k / n;
    const h = 1.959964 * Math.sqrt((p * (1 - p)) / n);
    return `${(p * 100).toFixed(2)}% ±${(h * 100).toFixed(2)} (${k}/${n})`;
  };
  console.log(`variant flags: ${describeAgentTuning(tunings.variant) === describeAgentTuning(base) ? '(none)' : JSON.stringify(args.flags)}`);
  console.log(`seed ${args.seed}, games ${args.start}..${args.start + args.games - 1}${args.players === 10 ? '' : `, ${args.players} players`}`);
  for (const arm of arms) {
    const t = tally[arm];
    console.log(`[${arm}] blue win ${ci(t.blue, t.n)} | three blue ${ci(t.threeBlue, t.n)} | Merlin killed | 3 blue ${ci(t.killed, t.threeBlue)}`);
    console.log(`[${arm}] Percival teams ${t.percTeams}: both thumbs ${ci(t.percDouble, t.percTeams)} | with Merlin ${ci(t.percMerlin, t.percTeams)} | R2+ with Merlin ${ci(t.percMerlinR2, t.percTeamsR2)} | with a red ${ci(t.percRed, t.percTeams)}`);
  }
  console.log(`percivalLines: ${JSON.stringify(percivalLinesStats)}`);
  console.log(`merlinLoyalView: ${JSON.stringify(merlinLoyalViewStats)} | within-loyal votes: kept ${rsiR3Stats.withinKept}, flipped ${rsiR3Stats.withinFlip}, deviated ${rsiR3Stats.withinDeviate}`);
  if (blueDiff.length > 0) {
    const n = blueDiff.length;
    const mean = blueDiff.reduce((a, b) => a + b, 0) / n;
    const v = blueDiff.reduce((a, d) => a + (d - mean) ** 2, 0) / Math.max(1, n - 1);
    const h = 1.959964 * Math.sqrt(v / n);
    const pp = (x: number): string => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}pp`;
    console.log(`paired blue win variant − base ${pp(mean)} [${pp(mean - h)}, ${pp(mean + h)}] over ${n} seeds`);
  }
}

main().then(() => process.exit(0), (e: unknown) => { console.error(e); process.exit(1); });
