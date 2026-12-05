/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 開關整併的「行為逐一相同」檢查（`docs/ai/tuning_audit.md` 第一階段）。
 *
 *   pnpm --filter @avalon/server exec tsx scripts/tuningDeterminism.ts [--games 200] [--seed 20261205] [--out hashes.json] [--only default] [--flag NAME=V ...]
 *
 * 用固定種子讓 10 人局自我對打，每一局把完整的 V2 對局紀錄（派隊、投票、任務牌、湖、刺殺）去掉時間與房號後做雜湊。
 * 刪開關之前、之後各跑一次，兩份輸出逐局一樣 = 預設行為逐一相同（勝率、每一個決定都一樣）。
 *
 * 跑的設定（每一種 N 局，同一組種子）：
 *   - `default`：正式預設（`getDefaultAgentTuning()`，含環境變數；跑的時候不要設 AVALON_TUNING_*）；
 *   - `human:<type>`：四種真人桌的讀法（`humanProfile.tuningForOpponent`）；
 *   - `knights`：擂台名冊上每一位 AI騎士 輪流坐滿 10 個座位（`createKnightAgent`，含殘差層）；
 *   - `exploiter:<id>`：聯賽的每一個剝削者（`resolveExploiterTuning`）對正式預設。
 * 每一個決定都在照局面算的種子底下跑（同 `selfPlayStrength.ts`），所以兩次執行可以逐局比較。
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { getDefaultAgentTuning, parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';
import { seededRandom, withSeededRandom } from '../src/ai/benchmark/agreement';
import { OPPONENT_TYPES, tuningForOpponent } from '../src/ai/humanProfile';
import { createKnightAgent, listKnights } from '../src/arena/knights';
import { EXPLOITER_PROFILES, resolveExploiterTuning } from '../src/ai/league/exploiterProfiles';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../src/ai/types';

type Factory = (agentId: string, role: string, team: 'good' | 'evil') => HeuristicAgent;

/** 角色在開局才知道：開局時用工廠建出真正的機器人；每一個決定照局面種子跑。 */
class SeededAgent implements AvalonAgent {
  readonly agentType = 'heuristic' as const;
  private inner: HeuristicAgent | null = null;
  gameSeed = '';
  constructor(readonly agentId: string, private readonly factory: Factory) {}
  private seedFor(obs: PlayerObservation, extra = ''): string {
    return [this.gameSeed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`, `V${obs.voteHistory.length}`,
      `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`, obs.proposedTeam.join(','), extra].join('|');
  }
  onGameStart(obs: PlayerObservation): void {
    this.inner = this.factory(this.agentId, obs.myRole, obs.myTeam === 'evil' ? 'evil' : 'good');
    this.inner.onGameStart(obs);
  }
  act(obs: PlayerObservation): AgentAction {
    return withSeededRandom(this.seedFor(obs), () => this.inner!.act(obs));
  }
  pickLakeTarget(obs: PlayerObservation, validTargets?: readonly string[]): string {
    return withSeededRandom(this.seedFor(obs, 'lake'), () => this.inner!.pickLakeTarget(obs, validTargets));
  }
  declareLake(obs: PlayerObservation, targetId: string, trueFaction: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    return withSeededRandom(this.seedFor(obs, `claim-${targetId}`), () => this.inner!.declareLake(obs, targetId, trueFaction));
  }
  onGameEnd(obs: PlayerObservation, won: boolean): void {
    this.inner?.onGameEnd(obs, won);
  }
}

const VOLATILE = new Set(['roomId', 'id', 'gameId', 'createdAt', 'updatedAt', 'startedAt', 'endedAt', 'finishedAt', 'timestamp', 'time', 'ts', 'date', 'durationMs']);

function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) if (!VOLATILE.has(k)) out[k] = stable((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const opt = (name: string, def: string): string => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };
  const games = Number.parseInt(opt('--games', '200'), 10);
  const seed = opt('--seed', '20261205');
  const out = opt('--out', '');
  const only = opt('--only', '');
  // `--flag NAME[=V]`（可重複）：疊在每一種設定上（量「關掉某個開關會不會改變任何一局」）。
  const flags: Partial<AgentTuning> = {};
  argv.forEach((a, i) => { if (a === '--flag') Object.assign(flags, parseTuningFlag(argv[i + 1])); });
  const engine = new SelfPlayEngine();
  const base = { ...getDefaultAgentTuning(), ...flags };
  const plain = (t: AgentTuning): Factory => (id) => new HeuristicAgent(id, undefined, undefined, t);
  const configs: [string, (seat: number, game: number) => Factory][] = [['default', () => plain(base)]];
  for (const type of OPPONENT_TYPES) configs.push([`human:${type}`, () => plain(tuningForOpponent(type, base))]);
  const knights = listKnights();
  if (knights.length > 0) {
    configs.push(['knights', (seat, game) => {
      const k = knights[(seat + game) % knights.length];
      return (id, role, team) => createKnightAgent(id, k.id, role, team, flags, { residual: true });
    }]);
  }
  for (const ex of EXPLOITER_PROFILES) {
    configs.push([`exploiter:${ex.id}`, () => (id, role, team) => new HeuristicAgent(id, undefined, undefined, { ...resolveExploiterTuning(ex, role, team), ...flags })]);
  }
  const result: Record<string, { evilWins: number; hashes: string[]; digest: string }> = {};
  const originalRandom = Math.random;
  const quiet = console.log;
  for (const [name, factoryFor] of configs) {
    if (only && !name.startsWith(only)) continue;
    const hashes: string[] = [];
    let evilWins = 0;
    for (let g = 0; g < games; g++) {
      const gameSeed = `${seed}|${g}`;
      const agents = Array.from({ length: 10 }, (_, i) => new SeededAgent(`P${i + 1}`, factoryFor(i, g)));
      for (const a of agents) a.gameSeed = gameSeed;
      Math.random = seededRandom(`${gameSeed}|setup`);
      console.log = () => {};
      try {
        const r = await engine.runGame(agents, false);
        if (r.winner === 'evil') evilWins++;
        hashes.push(crypto.createHash('sha256').update(JSON.stringify(stable({ w: r.winner, q: r.questResults, k: r.merlinKilled, rec: r.v2Record }))).digest('hex').slice(0, 16));
      } finally {
        Math.random = originalRandom;
        console.log = quiet;
      }
      if (process.env.TD_PROGRESS) process.stderr.write(`${name} ${g + 1}/${games}\n`);
    }
    const digest = crypto.createHash('sha256').update(hashes.join(',')).digest('hex').slice(0, 16);
    result[name] = { evilWins, hashes, digest };
    console.log(`${name.padEnd(36)} games=${games} evilWins=${evilWins} digest=${digest}`);
  }
  if (out) fs.writeFileSync(out, JSON.stringify(result, null, 1));
}

main().catch((e) => { console.error(e); process.exit(1); });
