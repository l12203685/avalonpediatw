/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 第 1 局唯一的紅（隊上只有他一個紅）為什麼幾乎都出失敗：逐層追一張牌從哪一層定下來。
 * 跑法同 `strongSelfPlay.ts`／`redKeepCard99.ts`（第 i 局的座位、角色與每個決策的亂數都由 (seed, i) 決定，兩組開關可以逐局配對）。
 *
 *   --config practice  練習房：一般真人桌讀法＋每座隨機一位 AI騎士＋殘差層（十座都是 AI騎士，沒有真人）
 *   --config ai        十座都是基準線（DEFAULT_AGENT_TUNING）的引擎
 *
 *   cd packages/server && USE_FORWARD_REASONING=true npx tsx scripts/r1LoneHideTrace.ts --config practice --games 1000 --seed 991001 --out /tmp/t.json [--start 0] [--flag k=v ...]
 *
 * 每一張紅方任務牌記：局、座位、角色、騎士、隊上紅的人數（事後算）、引擎那一步的牌與理由（ForwardAgent 的規則名）、
 * 殘差層的 p（出失敗機率）與它給的牌、有沒有心情層、最後的牌。只有座位與角色，沒有名字。
 */
import * as fs from 'fs';
import type { Role } from '@avalon/shared';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

interface Trace {
  engineWhy: string | null;
  engineCard: string | null;
  residualP: number | null;
  residualCard: string | null;
  residualKind: string | null;
  mood: boolean;
}
interface CardRow extends Trace {
  round: number; seat: number; role: string; knight: string | null; card: 'fail' | 'success'; matesOnTeam: number; redWins: number; blueWins: number; teamSize: number;
}

let cur: Trace | null = null;

async function main(): Promise<void> {
  const { HeuristicAgent } = await import('../src/ai/HeuristicAgent');
  const { ForwardAgent } = await import('../src/ai/forward/ForwardAgent');
  const { ResidualPolicy } = await import('../src/arena/residual');
  const { ImitationPolicy } = await import('../src/arena/imitation');
  const { KnightAgent } = await import('../src/arena/knightAgent');
  const { SelfPlayEngine } = await import('../src/ai/SelfPlayEngine');
  const { DEFAULT_AGENT_TUNING, parseTuningFlag } = await import('../src/ai/AgentTuning');
  const { PROFILE_OVERRIDES } = await import('../src/ai/humanProfile');
  const { seededRandom, withSeededRandom } = await import('../src/ai/benchmark/agreement');
  const { createKnightAgent, knightsForSeats, KNIGHT_MIX_ID } = await import('../src/arena/knights');
  const n = Number(arg('--games') ?? 250);
  const start = Number(arg('--start') ?? 0);
  const seed = arg('--seed') ?? '991001';
  const config = arg('--config') ?? 'practice';
  const out = arg('--out');
  if (!out) throw new Error('--out PATH');
  const flags: Record<string, unknown> = {};
  argv.forEach((a, i) => { if (a === '--flag') Object.assign(flags, parseTuningFlag(argv[i + 1])); });
  const cards: CardRow[] = [];

  // ── 逐層攔截（只記錄，不改任何決定） ──
  const fp = ForwardAgent.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const ruleDecision0 = fp.ruleDecision;
  fp.ruleDecision = function (this: unknown, obs: unknown, action: unknown, description: unknown): unknown {
    if (cur && (action as AgentAction).type === 'quest_vote') cur.engineWhy = String(description);
    return ruleDecision0.call(this, obs, action, description);
  };
  const hp = HeuristicAgent.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const hact0 = hp.act;
  let depth = 0;
  hp.act = function (this: unknown, obs: unknown): unknown {
    depth++;
    try {
      const a = hact0.call(this, obs) as AgentAction;
      if (cur && depth === 1 && a.type === 'quest_vote') cur.engineCard = a.vote;
      return a;
    } finally { depth--; }
  };
  for (const [kind, P] of [['residual', ResidualPolicy], ['imitation', ImitationPolicy]] as const) {
    const pp = P.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    const q0 = pp.questCard;
    pp.questCard = function (this: { questFailLogit(o: PlayerObservation, e: string): number | null }, obs: unknown, engineCard: unknown): string {
      const r = q0.call(this, obs, engineCard) as string;
      if (cur) {
        const z = this.questFailLogit(obs as PlayerObservation, engineCard as string);
        cur.residualP = z === null ? null : 1 / (1 + Math.exp(-z));
        cur.residualCard = r;
        cur.residualKind = kind;
      }
      return r;
    };
  }
  const kp = KnightAgent.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const mood0 = kp.moodView;
  kp.moodView = function (this: unknown, obs: unknown): unknown {
    const v = mood0.call(this, obs);
    if (cur && v) cur.mood = true;
    return v;
  };

  class Seat {
    readonly agentType = 'heuristic' as const;
    private inner: AvalonAgent | null = null;
    gameSeed = '';
    role: Role = 'loyal';
    knight: string | null = null;
    winner: 'good' | 'evil' | null = null;
    constructor(readonly agentId: string, private readonly seat: number) {}
    private seedFor(obs: PlayerObservation, extra = ''): string {
      return [this.gameSeed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`,
        `V${obs.voteHistory.length}`, `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`, obs.proposedTeam.join(','), extra].join('|');
    }
    onGameStart(obs: PlayerObservation): void {
      this.role = obs.myRole as Role;
      if (config === 'practice') {
        const kid = knightsForSeats(KNIGHT_MIX_ID, 1, seededRandom(`${this.gameSeed}|knight|${this.seat}`))[0];
        this.knight = kid;
        this.inner = createKnightAgent(this.agentId, kid, obs.myRole as string, obs.myTeam === 'evil' ? 'evil' : 'good', { ...PROFILE_OVERRIDES.avgHuman, ...flags }, {}) as unknown as AvalonAgent;
      } else {
        this.inner = new HeuristicAgent(this.agentId, undefined, undefined, { ...DEFAULT_AGENT_TUNING, ...flags }) as unknown as AvalonAgent;
      }
      this.inner.onGameStart?.(obs);
    }
    act(obs: PlayerObservation): AgentAction {
      const trace = obs.gamePhase === 'quest_vote' && obs.myTeam === 'evil';
      cur = trace ? { engineWhy: null, engineCard: null, residualP: null, residualCard: null, residualKind: null, mood: false } : null;
      const a = withSeededRandom(this.seedFor(obs), () => this.inner!.act(obs));
      if (trace && a.type === 'quest_vote' && cur) {
        const mates = obs.myRole === 'oberon' ? 0 : obs.proposedTeam.filter((id) => id !== obs.myPlayerId && obs.knownEvils.includes(id)).length;
        cards.push({
          ...cur,
          round: obs.currentRound, seat: this.seat, role: obs.myRole as string, knight: this.knight, card: a.vote, matesOnTeam: mates,
          redWins: obs.questResults.filter((r) => r === 'fail').length, blueWins: obs.questResults.filter((r) => r === 'success').length, teamSize: obs.proposedTeam.length,
        });
      }
      cur = null;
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
    for (let i = start; i < start + n; i++) {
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
      if ((i + 1 - start) % 50 === 0) process.stderr.write(`[r1LoneHideTrace] ${i + 1 - start}/${n} games, ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
    }
  } finally {
    console.log = originalLog;
  }
  fs.writeFileSync(out, JSON.stringify({ meta: { games: games.length, seed, config, flags, seconds: Math.round((Date.now() - started) / 1000) }, games }));
  console.log(`wrote ${out}: ${games.length} games`);
  process.exit(0);
}

void main();
