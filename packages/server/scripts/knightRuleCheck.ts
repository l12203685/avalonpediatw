/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * AI騎士（引擎＋殘差層，`KnightAgent`；練習台、房間同一個類別）守不守硬規則：藍方的 INV-T1／V1（自己的確定層）與所有角色的表壞認定規則。
 *
 *   cd packages/server && npx tsx scripts/knightRuleCheck.ts [--games 100] [--seed kn-check]
 *
 * 每一局 10 個座位各抽一位有殘差層的 AI騎士（照種子），把每一個提議／投票／湖檢查一遍。只印計數。
 */
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { seededRandom } from '../src/ai/benchmark/agreement';
import { buildPublicCertainty } from '../src/ai/belief/Certainty';
import { certaintyFor } from '../src/ai/LogicGates';
import type { AgentAction, PlayerObservation } from '../src/ai/types';
import { listKnights } from '../src/arena/knights';
import { KnightAgent } from '../src/arena/knightAgent';
import { playTable, quietly, type Entrant } from '../src/arena/table';
import { exposedRed, observerLakeBreach, observerTeamBreach, observerVoteBreach } from '../src/ai/ObserverRules';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const C: Record<string, number> = {};
const inc = (k: string): void => { C[k] = (C[k] ?? 0) + 1; };

function check(obs: PlayerObservation, a: AgentAction): void {
  const good = obs.myTeam === 'good';
  const forced = (obs.failCount ?? 0) >= 4;
  const pub = buildPublicCertainty(obs);
  const exposed = exposedRed(obs, pub);
  if (a.type === 'team_select') {
    inc('team');
    if (good && certaintyFor(obs).provablyFailable(a.teamIds, obs.currentRound)) inc(`T1.${obs.myRole}${forced ? '.forced' : ''}.R${obs.currentRound}A${(obs.failCount ?? 0) + 1}`);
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
}

// 每一個 AI騎士 的決定（引擎＋殘差層之後）都檢查一遍。
const origAct = KnightAgent.prototype.act;
// --off：表壞認定規則關掉（showBadRules=0），量規則之前 AI騎士 會不會破。
const OFF = argv.includes('--off');
const offTuning = (k: KnightAgent): void => { if (OFF) (k as unknown as { tuning: Record<string, unknown> }).tuning = { ...k.tuning, showBadRules: 0 }; };
KnightAgent.prototype.act = function (this: KnightAgent, obs: PlayerObservation): AgentAction {
  offTuning(this);
  const a = origAct.call(this, obs);
  try { check(obs, a); } catch (e) { inc('checkError'); if ((C.checkError ?? 0) < 3) console.error(e); }
  return a;
};
const origLake = KnightAgent.prototype.pickLakeTarget;
KnightAgent.prototype.pickLakeTarget = function (this: KnightAgent, obs: PlayerObservation, valid?: readonly string[]): string {
  offTuning(this);
  const t = origLake.call(this, obs, valid);
  inc('lake');
  const b = observerLakeBreach(obs, obs.myPlayerId, t);
  if (b) inc(`${b}${exposedRed(obs) ? '.exposed' : ''}`);
  return t;
};

async function main(): Promise<void> {
  const games = Number(arg('--games') ?? 100);
  const seed = arg('--seed') ?? 'kn-check';
  const knights = listKnights().filter((k) => k.profile?.residual);
  const engine = new SelfPlayEngine();
  for (let g = 0; g < games; g++) {
    const r = seededRandom(`${seed}|${g}|pick`);
    const seats: Entrant[] = Array.from({ length: 10 }, () => { const k = knights[Math.floor(r() * knights.length)]; return { id: k.id, profile: k.profile ?? null }; });
    await quietly(() => playTable(engine, seats, `${seed}|${g}`));
  }
  console.log(JSON.stringify({ games, knights: knights.length, counts: C }, null, 1));
}

void main().then(() => process.exit(0));
