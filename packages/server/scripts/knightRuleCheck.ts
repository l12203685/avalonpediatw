/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * AI騎士（引擎＋殘差層，`KnightAgent`；練習台、房間同一個類別）守不守硬規則：藍方的 INV-T1／V1（自己的確定層）與所有角色的表壞認定規則。
 *
 *   cd packages/server && npx tsx scripts/knightRuleCheck.ts [--games 100] [--seed kn-check]
 *
 * 每一局 10 個座位各抽一位有殘差層的 AI騎士（照種子），把每一個提議／投票／湖檢查一遍。只印計數。
 */
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { seededRandom, withSeededRandom } from '../src/ai/benchmark/agreement';
import { buildPublicCertainty } from '../src/ai/belief/Certainty';
import { certaintyFor } from '../src/ai/LogicGates';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../src/ai/types';
import type { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { listKnights } from '../src/arena/knights';
import { resolveProfileTuning, type ArenaSide } from '../src/arena/profile';
import { buildKnightAgent } from '../src/arena/knightAgent';
import { exposedRed, observerLakeBreach, observerTeamBreach, observerVoteBreach } from '../src/ai/ObserverRules';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const C: Record<string, number> = {};
const inc = (k: string): void => { C[k] = (C[k] ?? 0) + 1; };

class Seat implements AvalonAgent {
  readonly agentType = 'heuristic' as const;
  private inner: HeuristicAgent | null = null;
  constructor(readonly agentId: string, private readonly knight: ReturnType<typeof listKnights>[number], private readonly seed: string) {}
  private s(obs: PlayerObservation, x = ''): string { return [this.seed, obs.myPlayerId, obs.gamePhase, obs.currentRound, obs.failCount, obs.voteHistory.length, obs.questHistory.length, x].join('|'); }
  onGameStart(obs: PlayerObservation): void {
    const team: ArenaSide = obs.myTeam === 'evil' ? 'evil' : 'good';
    this.inner = buildKnightAgent(this.agentId, resolveProfileTuning(this.knight.profile ?? null, obs.myRole as string, team), this.knight.profile?.residual, this.knight.profile?.residualOff);
    this.inner.onGameStart(obs);
  }
  act(obs: PlayerObservation): AgentAction {
    const a = withSeededRandom(this.s(obs), () => this.inner!.act(obs));
    const good = obs.myTeam === 'good';
    const forced = (obs.failCount ?? 0) >= 4;
    const pub = buildPublicCertainty(obs);
    const exposed = exposedRed(obs, pub);
    if (a.type === 'team_select') {
      inc('team');
      if (good && certaintyFor(obs).provablyFailable(a.teamIds, obs.currentRound)) inc(`T1.${obs.myRole}${forced ? '.forced' : ''}`);
      const b = observerTeamBreach(obs, a.teamIds, pub);
      if (b && !forced) inc(`${b}${exposed ? '.exposed' : ''}`);
    }
    if (a.type === 'team_vote') {
      inc('vote');
      if (good && a.vote && !forced && obs.currentRound >= 3 && certaintyFor(obs).provablyFailable(obs.proposedTeam, obs.currentRound)
        && !(obs.myRole === 'merlin' && obs.proposedTeam.includes(obs.myPlayerId))) inc(`V1.${obs.myRole}`);
      const b = observerVoteBreach(obs, obs.myPlayerId, obs.proposedTeam, pub);
      if (a.vote && b && !forced) inc(`${b}${exposed ? '.exposed' : ''}`);
    }
    return a;
  }
  pickLakeTarget(obs: PlayerObservation, valid?: readonly string[]): string {
    const t = withSeededRandom(this.s(obs, 'lake'), () => this.inner!.pickLakeTarget(obs, valid));
    inc('lake');
    const b = observerLakeBreach(obs, obs.myPlayerId, t);
    if (b) inc(`${b}${exposedRed(obs) ? '.exposed' : ''}`);
    return t;
  }
  declareLake(obs: PlayerObservation, targetId: string, f: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    return withSeededRandom(this.s(obs, `c${targetId}`), () => this.inner!.declareLake(obs, targetId, f));
  }
  onGameEnd(obs: PlayerObservation, won: boolean): void { this.inner?.onGameEnd(obs, won); }
}

async function main(): Promise<void> {
  const games = Number(arg('--games') ?? 100);
  const seed = arg('--seed') ?? 'kn-check';
  const knights = listKnights().filter((k) => k.profile?.residual);
  const engine = new SelfPlayEngine();
  for (let g = 0; g < games; g++) {
    const r = seededRandom(`${seed}|${g}|pick`);
    const seats = Array.from({ length: 10 }, (_, i) => new Seat(`P${i + 1}`, knights[Math.floor(r() * knights.length)], `${seed}|${g}`));
    const orig = Math.random;
    Math.random = seededRandom(`${seed}|${g}|setup`);
    try { await engine.runGame(seats, false); } finally { Math.random = orig; }
  }
  console.log(JSON.stringify({ games, knights: knights.length, counts: C }, null, 1));
}

void main();
