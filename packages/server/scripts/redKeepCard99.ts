/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * `redKeepCard99`（相認紅同隊時誰負責出失敗：舊的照慣性、新進的看隊友上次的牌；`src/ai/RedKeepCard99.ts`）的自我對打量測：每一局每個紅方在任務上出了什麼牌。
 * 跑法同 `strongSelfPlay.ts`（第 i 局的座位、角色與每個決策的亂數都由 (seed, i) 決定，所以兩組開關可以逐局配對）。
 *
 *   --config ai        十個座位都是基準線（DEFAULT_AGENT_TUNING）的引擎。
 *   --config practice  練習房：一般真人桌讀法＋每座隨機一位 AI騎士＋殘差層（同 `practice1203c.ts`；沒有真人，十座都是 AI騎士）。
 *   --config human     只有一般真人桌讀法（沒有騎士、沒有殘差層）。
 *   --config knight    一般真人桌讀法＋每座隨機一位 AI騎士的開關，沒有殘差層。
 *
 * 練習房每一張紅方任務牌另外記：引擎原本要出的牌（`engine`）、殘差層算出的出失敗機率（`p`，照引擎的局面是 null）。
 *
 *   cd packages/server && USE_FORWARD_REASONING=true npx tsx scripts/redKeepCard99.ts --config practice --games 250 --seed 991001 --out /tmp/a.json [--flag redKeepCard99=1]
 *
 * 輸出：每一局的勝方與每個任務隊上每個紅的牌（只有座位與角色，沒有名字）。彙總用 `scripts/redKeepCard99.py`。
 */
import * as fs from 'fs';
import type { Role } from '@avalon/shared';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

interface CardRow { round: number; seat: number; role: string; card: 'fail' | 'success'; matesOnTeam: number; redWins: number; blueWins: number; teamSize: number; engine?: 'fail' | 'success'; p?: number | null }

async function main(): Promise<void> {
  const { HeuristicAgent } = await import('../src/ai/HeuristicAgent');
  const { SelfPlayEngine } = await import('../src/ai/SelfPlayEngine');
  const { DEFAULT_AGENT_TUNING, parseTuningFlag } = await import('../src/ai/AgentTuning');
  const { PROFILE_OVERRIDES } = await import('../src/ai/humanProfile');
  const { seededRandom, withSeededRandom } = await import('../src/ai/benchmark/agreement');
  const { createKnightAgent, knightsForSeats, KNIGHT_MIX_ID } = await import('../src/arena/knights');
  const { keepCard99Stats } = await import('../src/ai/RedKeepCard99');
  const n = Number(arg('--games') ?? 250);
  const seed = arg('--seed') ?? '991001';
  const config = arg('--config') ?? 'practice';
  const out = arg('--out');
  if (!out) throw new Error('--out PATH');
  const flags: Record<string, unknown> = {};
  argv.forEach((a, i) => { if (a === '--flag') Object.assign(flags, parseTuningFlag(argv[i + 1])); });
  const cards: CardRow[] = [];
  // 引擎那一步原本要出的牌（殘差層之前）：包一層記下來，不改任何決定。
  const engineCard = new WeakMap<object, 'fail' | 'success'>();
  const engineAct = HeuristicAgent.prototype.act;
  HeuristicAgent.prototype.act = function patched(this: InstanceType<typeof HeuristicAgent>, obs: PlayerObservation): AgentAction {
    const a = engineAct.call(this, obs);
    if (a.type === 'quest_vote') engineCard.set(this, a.vote);
    return a;
  };
  const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));

  class Seat {
    readonly agentType = 'heuristic' as const;
    private inner: AvalonAgent | null = null;
    gameSeed = '';
    role: Role = 'loyal';
    winner: 'good' | 'evil' | null = null;
    constructor(readonly agentId: string, private readonly seat: number) {}
    private seedFor(obs: PlayerObservation, extra = ''): string {
      return [this.gameSeed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`,
        `V${obs.voteHistory.length}`, `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`, obs.proposedTeam.join(','), extra].join('|');
    }
    onGameStart(obs: PlayerObservation): void {
      this.role = obs.myRole as Role;
      if (config === 'practice' || config === 'knight') {
        const kid = knightsForSeats(KNIGHT_MIX_ID, 1, seededRandom(`${this.gameSeed}|knight|${this.seat}`))[0];
        this.inner = createKnightAgent(this.agentId, kid, obs.myRole as string, obs.myTeam === 'evil' ? 'evil' : 'good', { ...PROFILE_OVERRIDES.avgHuman, ...flags }, config === 'knight' ? { residual: false } : {}) as unknown as AvalonAgent;
      } else if (config === 'human') {
        this.inner = new HeuristicAgent(this.agentId, undefined, undefined, { ...DEFAULT_AGENT_TUNING, ...PROFILE_OVERRIDES.avgHuman, ...flags }) as unknown as AvalonAgent;
      } else {
        this.inner = new HeuristicAgent(this.agentId, undefined, undefined, { ...DEFAULT_AGENT_TUNING, ...flags }) as unknown as AvalonAgent;
      }
      this.inner.onGameStart?.(obs);
    }
    act(obs: PlayerObservation): AgentAction {
      const a = withSeededRandom(this.seedFor(obs), () => this.inner!.act(obs));
      if (a.type === 'quest_vote' && obs.myTeam === 'evil') {
        const mates = obs.myRole === 'oberon' ? 0 : obs.proposedTeam.filter((id) => id !== obs.myPlayerId && obs.knownEvils.includes(id)).length;
        const eng = engineCard.get(this.inner as object);
        const policy = (this.inner as unknown as { residualPolicy?: { questFailLogit(o: PlayerObservation, e: 'fail' | 'success'): number | null } }).residualPolicy;
        const z = config === 'practice' && policy && eng ? policy.questFailLogit(obs, eng) : null;
        cards.push({
          engine: eng, p: z === null ? null : Math.round(sigmoid(z) * 1000) / 1000,
          round: obs.currentRound, seat: this.seat, role: obs.myRole as string, card: a.vote, matesOnTeam: mates,
          redWins: obs.questResults.filter((r) => r === 'fail').length, blueWins: obs.questResults.filter((r) => r === 'success').length, teamSize: obs.proposedTeam.length,
        });
      }
      return a;
    }
    pickLakeTarget(obs: PlayerObservation, valid?: readonly string[]): string {
      return withSeededRandom(this.seedFor(obs, 'lake'), () => (this.inner as unknown as { pickLakeTarget(o: PlayerObservation, v?: readonly string[]): string }).pickLakeTarget(obs, valid));
    }
    declareLake(obs: PlayerObservation, target: string, truth: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
      return withSeededRandom(this.seedFor(obs, `claim-${target}`), () => (this.inner as unknown as { declareLake(o: PlayerObservation, t: string, tr: 'good' | 'evil' | undefined): 'good' | 'evil' | null }).declareLake(obs, target, truth));
    }
    onGameEnd(obs: PlayerObservation, won: boolean): void {
      this.winner = (obs.myTeam === 'evil') === won ? 'evil' : 'good';
      this.inner?.onGameEnd?.(obs, won);
    }
  }

  const engine = new SelfPlayEngine();
  const games: { i: number; winner: string | null; cards: CardRow[] }[] = [];
  const started = Date.now();
  const originalLog = console.log;
  const originalRandom = Math.random;
  console.log = (): void => undefined;
  try {
    for (let i = 0; i < n; i++) {
      const agents = Array.from({ length: 10 }, (_, s) => new Seat(`P${s + 1}`, s + 1));
      const gameSeed = `${seed}|${i}`;
      for (const a of agents) a.gameSeed = gameSeed;
      cards.length = 0;
      Math.random = seededRandom(`${gameSeed}|setup`);
      try {
        await engine.runGame(agents as unknown as AvalonAgent[], false);
      } finally {
        Math.random = originalRandom;
      }
      games.push({ i, winner: agents[0].winner, cards: cards.map((c) => ({ ...c })) });
      if ((i + 1) % 25 === 0) process.stderr.write(`[redKeepCard99] ${i + 1}/${n} games, ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
    }
  } finally {
    console.log = originalLog;
  }
  fs.writeFileSync(out, JSON.stringify({ meta: { games: games.length, seed, config, flags, stats: { ...keepCard99Stats }, seconds: Math.round((Date.now() - started) / 1000) }, games }));
  console.log(`wrote ${out}: ${games.length} games, stats ${JSON.stringify(keepCard99Stats)}`);
  process.exit(0);
}

void main();
