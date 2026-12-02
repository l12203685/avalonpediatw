/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * AI騎士 藍方的提議／投票，經過殘差層（和心情層）之後，還守不守引擎自己的邏輯閘門（站長 2026-12-02 模擬瓦 FPPNS-4-1：
 * 「0>5 o 怎麼會派0沒派5」——AI騎士_HAO 帶了湖主 0家、沒帶 0家 驗過是好人的 5家）。
 *
 * 閘門（藍方座位，一律開，不看騎士自己的開關）：
 *   dominated     湖鏈支配（`teamDominanceGate`：隊上有 A、A 宣告好人的 B 不在隊上、隊上另一個人可能是唯一的紅）；
 *   mustFail      自己的確定層證明一定失敗（`mustFailGate`）；
 *   ownDeclaredRed 一張失敗就決定的局，隊上有自己湖過宣告紅的人；
 *   provenRed     自己證明是紅的人（`ProvenRed`）；
 *   merlinRed     梅林看得到的紅。
 * 投票：R3 起、非強制，`goodVoteGate`（同一組閘門）說要反對，結果卻贊成。
 *
 * 兩種樣本（只印計數，不印名字）：
 *   selfplay  每一局 10 個座位各抽一位有殘差層／模仿層的 AI騎士（`playTable`，擂台；練習局、房間是同一個 `KnightAgent`）。
 *   bank      模擬瓦題庫（sim_bank.json）裡藍方當隊長的第 3 局起的派隊點，每一位騎士都派一次：
 *               practice = `createKnightAgent`（練習局、房間、補位用的同一條路）；
 *               reveal   = 模擬瓦 /公布 騎士作答（`aiPicks`）。
 *             另外藍方投票點（第 3 局起、非強制）用 practice 那條路投一次。
 *
 *   cd packages/server && npx tsx scripts/knightGateAudit.ts [--games 60] [--points 60] [--votes 60] [--seed kn-gate]
 */
import * as fs from 'fs';
import * as path from 'path';
import { AVALON_CONFIG } from '@avalon/shared';
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { seededRandom, withSeededRandom } from '../src/ai/benchmark/agreement';
import { seatId, seatOfId } from '../src/ai/benchmark/replayObservation';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { certaintyFor, goodVoteGate, teamGateBreach, type GateOptions } from '../src/ai/LogicGates';
import { ownDeclaredRedOnTeam } from '../src/ai/GoodLakeFollowUp';
import { provenReds } from '../src/ai/ProvenRed';
import type { AgentAction, PlayerObservation } from '../src/ai/types';
import { createKnightAgent, listKnights } from '../src/arena/knights';
import { KnightAgent } from '../src/arena/knightAgent';
import { playTable, quietly, type Entrant } from '../src/arena/table';
import { buildSimBank } from '../src/bots/simulation/bank';
import { aiPicks, decisionObservation } from '../src/bots/simulation/aiRead';
import { isRed } from '../src/bots/simulation/scenario';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const C: Record<string, number> = {};
const inc = (k: string, n = 1): void => { C[k] = (C[k] ?? 0) + n; };
const key = (t: readonly string[]): string => [...t].sort().join(',');
const ALL_GATES: GateOptions = { teamDominance: true, mustFail: true };

/** 藍方隊長派這一隊破了哪一條閘門（null = 都守）。 */
function auditTeam(obs: PlayerObservation, team: readonly string[]): string | null {
  if ((obs.seatTeam ?? obs.myTeam) !== 'good') return null;
  const round = obs.currentRound ?? 1;
  const g = teamGateBreach(obs, certaintyFor(obs), team, round, ALL_GATES);
  if (g) return g;
  if ((AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1) === 1 && ownDeclaredRedOnTeam(obs, team)) return 'ownDeclaredRed';
  if (provenReds(obs).some((id) => team.includes(id))) return 'provenRed';
  if (obs.myRole === 'merlin' && team.some((id) => obs.knownEvils.includes(id))) return 'merlinRed';
  return null;
}

/** 藍方這一票破了投票閘門（R3 起、非強制、閘門說反對而贊成）。 */
function auditVote(obs: PlayerObservation, vote: boolean): string | null {
  if (!vote || (obs.seatTeam ?? obs.myTeam) !== 'good') return null;
  return goodVoteGate(obs, ALL_GATES);
}

// ── selfplay：記下引擎的決定（KnightAgent.act 先呼叫 HeuristicAgent.prototype.act）──
const engineOf = new WeakMap<object, AgentAction>();
const baseAct = HeuristicAgent.prototype.act;
HeuristicAgent.prototype.act = function (this: HeuristicAgent, obs: PlayerObservation): AgentAction {
  const a = baseAct.call(this, obs);
  if (this instanceof KnightAgent) engineOf.set(this, a);
  return a;
};
let scope = 'selfplay';
const knightAct = KnightAgent.prototype.act;
KnightAgent.prototype.act = function (this: KnightAgent, obs: PlayerObservation): AgentAction {
  const a = knightAct.call(this, obs);
  if (scope !== 'selfplay') return a;
  try { tally('selfplay', obs, engineOf.get(this), a); } catch (err) { inc('checkError'); if ((C.checkError ?? 0) < 3) console.error(err); }
  return a;
};

function tally(s: string, obs: PlayerObservation, e: AgentAction | undefined, a: AgentAction): void {
  if ((obs.seatTeam ?? obs.myTeam) !== 'good') return;
  if (a.type === 'team_select') {
    inc(`${s}.team`);
    const fb = auditTeam(obs, a.teamIds);
    const eb = e?.type === 'team_select' ? auditTeam(obs, e.teamIds) : null;
    if (eb) inc(`${s}.team.engineBreach.${eb}`);
    if (fb) inc(`${s}.team.finalBreach.${fb}`);
    if (fb && e?.type === 'team_select' && key(e.teamIds) !== key(a.teamIds)) inc(`${s}.team.residualBreach.${fb}`);
  }
  if (a.type === 'team_vote' && obs.gamePhase === 'team_vote') {
    inc(`${s}.vote`);
    const fb = auditVote(obs, a.vote);
    const eb = e?.type === 'team_vote' ? auditVote(obs, e.vote) : null;
    if (eb) inc(`${s}.vote.engineBreach.${eb}`);
    if (fb) inc(`${s}.vote.finalBreach.${fb}`);
    if (fb && e?.type === 'team_vote' && e.vote !== a.vote) inc(`${s}.vote.residualFlip.${fb}`);
  }
}

async function selfplay(games: number, seed: string): Promise<void> {
  const knights = listKnights().filter((k) => k.profile?.residual || k.profile?.imitation || k.profile?.imitation4);
  const engine = new SelfPlayEngine();
  for (let g = 0; g < games; g++) {
    const r = seededRandom(`${seed}|${g}|pick`);
    const seats: Entrant[] = Array.from({ length: 10 }, () => { const k = knights[Math.floor(r() * knights.length)]; return { id: k.id, profile: k.profile ?? null }; });
    await quietly(() => playTable(engine, seats, `${seed}|${g}`));
  }
}

async function bank(points: number, votes: number, seed: string): Promise<void> {
  scope = 'bank';
  const file = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'sim_bank.json'), 'utf8'));
  const b = buildSimBank(file);
  const knights = listKnights().filter((k) => k.profile?.residual || k.profile?.imitation || k.profile?.imitation4);
  type Spot = { gi: number; seat: number; proposal: number };
  const leads: Spot[] = [];
  const voters: Spot[] = [];
  b.games.forEach((g, gi) => {
    for (const p of g.proposals) {
      if (p.round < 3) continue;
      if (!isRed(g.seatRoles[p.leaderSeat - 1])) leads.push({ gi, seat: p.leaderSeat, proposal: p.globalIndex });
      if (!p.forced) {
        const blue = Array.from({ length: g.playerCount }, (_, i) => i + 1).filter((s) => !isRed(g.seatRoles[s - 1]));
        voters.push({ gi, seat: blue[p.globalIndex % blue.length], proposal: p.globalIndex });
      }
    }
  });
  const pick = <T>(xs: T[], n: number, tag: string): T[] => {
    const r = seededRandom(`${seed}|${tag}`);
    const a = [...xs];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a.slice(0, n);
  };
  // 一定放 FPPNS-4-1（站長回報的那一題）。
  const spot = b.byId.get('FPPNS');
  const chosen = pick(leads, points, 'leads');
  if (spot !== undefined) {
    const p = b.games[spot].proposals.find((x) => x.round === 4 && x.attempt === 1);
    if (p && !chosen.some((c) => c.gi === spot && c.proposal === p.globalIndex)) chosen.unshift({ gi: spot, seat: p.leaderSeat, proposal: p.globalIndex });
  }
  for (const k of knights) {
    for (const s of chosen) {
      const g = b.games[s.gi];
      const role = g.seatRoles[s.seat - 1];
      const obs = decisionObservation(g, s.seat, { kind: 'team_select', proposal: s.proposal });
      // practice：練習局／房間的那一條路。
      const agent = createKnightAgent(seatId(s.seat), k.id, role, 'good', undefined, { residual: true });
      const a = withSeededRandom(`${g.id}|${s.seat}|${s.proposal}|${k.id}|practice`, () => agent.act(obs));
      const e = engineOf.get(agent);
      tally('bank.practice', obs, e, a);
      // reveal：模擬瓦 /公布 騎士作答（第 0 次種子）。
      const r = await aiPicks(g, s.seat, { kind: 'team_select', proposal: s.proposal }, { knightId: k.id, samples: 1, probe: 1, yieldFn: async () => {} });
      if (r && r.picks[0]) {
        const team = r.picks[0].seats.map(seatId);
        inc('bank.reveal.team');
        const fb = auditTeam(obs, team);
        if (fb) inc(`bank.reveal.team.finalBreach.${fb}`);
        if (g.id === 'FPPNS' && k.id === 'knight-hao-01') console.error(`FPPNS-4-1 ${k.id}: practice ${a.type === 'team_select' ? a.teamIds.map(seatOfId).sort((x, y) => x - y).join('') : '?'} reveal ${r.picks[0].seats.join('')}`);
      }
    }
    for (const s of pick(voters, votes, `votes|${k.id}`)) {
      const g = b.games[s.gi];
      const role = g.seatRoles[s.seat - 1];
      const obs = decisionObservation(g, s.seat, { kind: 'team_vote', proposal: s.proposal });
      const agent = createKnightAgent(seatId(s.seat), k.id, role, 'good', undefined, { residual: true });
      const a = withSeededRandom(`${g.id}|${s.seat}|${s.proposal}|${k.id}|vote`, () => agent.act(obs));
      tally('bank.practice', obs, engineOf.get(agent), a);
    }
  }
}

async function main(): Promise<void> {
  const games = Number(arg('--games') ?? 60);
  const points = Number(arg('--points') ?? 60);
  const votes = Number(arg('--votes') ?? 60);
  const seed = arg('--seed') ?? 'kn-gate';
  const t0 = Date.now();
  if (games > 0) await selfplay(games, seed);
  if (points > 0 || votes > 0) await bank(points, votes, seed);
  const sum = (prefix: string): number => Object.entries(C).filter(([k]) => k.startsWith(prefix)).reduce((n, [, v]) => n + v, 0);
  const summary = {
    'selfplay blue teams breaching a gate after residual': sum('selfplay.team.finalBreach.'),
    'selfplay blue votes breaching a gate after residual': sum('selfplay.vote.finalBreach.'),
    'bank practice-path blue teams breaching a gate': sum('bank.practice.team.finalBreach.'),
    'bank practice-path blue votes breaching a gate': sum('bank.practice.vote.finalBreach.'),
    'bank reveal-path blue teams breaching a gate': sum('bank.reveal.team.finalBreach.'),
  };
  console.log(JSON.stringify({ games, points, votes, seed, seconds: Math.round((Date.now() - t0) / 1000), summary, counts: C }, null, 1));
}

void main().then(() => process.exit(0));
