/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 共識層的量測（`src/ai/consensus/`；`docs/ai/consensus_layer.md`）。真人局 = games_cache 10 人局，照日期切前後兩半（A／B）。
 *
 *   cd packages/server && npx tsx scripts/consensusStudy.ts --part fit [--half A|B] [--shard k/n] --json out.json
 *   cd packages/server && npx tsx scripts/consensusStudy.ts --part accuracy [--bot b.jsonl --limit N] [--half A|B] [--shard k/n] --json out.json [--flag k=v]
 *   cd packages/server && npx tsx scripts/consensusStudy.ts --part agree --half B [--limit N] [--shard k/n] --json out.json --flag consensusLayerRB=15
 *
 * --part fit：每一局第 2–5 局的第 1 次提議（回合開始）、每一個藍方座位的公開視角（`publicView93`）：先算一次公開後驗與共識的各項
 *   （像能力者的程度、被派進隊的紀錄），再對一個格子（α、κ、δ）算「真正的紅方集合」的對數概似與「最像好人的三家」和真正藍方的重疊。
 *   擬合只用前半（A）；輸出兩半的數字，挑 A 最好的那一組當預設。
 * --part accuracy：同樣的決策點（第 1–5 局），用 --flag 的權重：共識（公開後驗 × 共識的調整）與公開後驗本身最像好人的三家和真正藍方的重疊、
 *   對數概似，分局；「像能力者」（a ≥ 0.5）的人真的是紅的比例、是梅林、派西的比例。`--bot` = 自我對打（`keySpotStudy.ts --export-bot` 的格式）。
 * --part agree：真人局的隊長（非強制、第 1–4 次提議），用現行預設與 --flag 的設定各派一次（`HeuristicAgent.act`，每一個決策點自己的種子），
 *   和真人實際派的隊比（完全相同、Jaccard），分角色；另外量「誤避率」：隊長以外、像能力者（a ≥ 0.5，隊長的公開視角）的人沒被派進隊的比例，
 *   分真的是好人／紅方——真人、現行、共識層三組。
 * 輸出只有合計數字（沒有名字）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';
import { bayesOptionsOf, bayesWorlds } from '../src/ai/belief/BayesBelief';
import { buildReplayObservation, seatId } from '../src/ai/benchmark/replayObservation';
import type { ReplayGame } from '../src/ai/benchmark/sheetsReplay';
import { replayGamesFromDataset, type DatasetHeader, type DatasetTuple } from '../src/ai/benchmark/datasetReplay';
import { withSeededRandom } from '../src/ai/benchmark/agreement';
import { hideLobbyOrder } from '../src/bots/simulation/aiRead';
import { publicView93 } from '../src/ai/Round93';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { ABILITY_HIGH, abilityReads, consensusTerms, sourceStates, tiltPost, topGood, type Post } from '../src/ai/consensus/ConsensusLayer';
import type { PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const NEED = [1, 1, 1, 2, 1];
const RED = new Set(['assassin', 'morgana', 'mordred', 'oberon']);

interface G { game: ReplayGame; hb: 'A' | 'B' | '-' }

function humanGames(): G[] {
  const root = path.resolve(__dirname, '..');
  const dataset = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8')) as DatasetHeader & { games: readonly DatasetTuple[] };
  const all = replayGamesFromDataset(dataset).games.filter((g) => g.game.playerCount === 10 && !g.noteTags.some((t) => t === 'flag:badGame' || t === 'flag:incident'));
  const dated = all.map((g, gi) => ({ gi, d: g.date || '' })).filter((x) => x.d).sort((a, b) => a.d.localeCompare(b.d));
  const rank = new Map(dated.map((x, i) => [x.gi, i]));
  return all.map((d, gi) => {
    const r = rank.get(gi);
    return { game: d.game, hb: r === undefined ? '-' : r >= Math.floor(dated.length / 2) ? 'B' : 'A' } as G;
  });
}

/** `keySpotStudy.ts --export-bot` 的一局 → ReplayGame（同 `infoCore97.ts`）。 */
function botGame(o: { gi: number; roles: string[]; props: [number, number, number, number[], number[] | null, boolean, boolean][]; quests: [number, number[], number][]; lakes: [number, number, number, string][]; out?: string }): ReplayGame {
  const proposals = o.props.map((p, i) => {
    const [round, attempt, leader, team, appr, forced, went] = p;
    const ap = new Set(appr ?? []);
    const votes = Array.from({ length: 10 }, (_, k) => ap.has(k + 1));
    return {
      round, attempt, globalIndex: i, leaderSeat: leader, teamSeats: [...team],
      plusSeats: forced ? [] : votes.map((v, k) => (v && !team.includes(k + 1) ? k + 1 : 0)).filter(Boolean),
      minusSeats: forced ? [] : votes.map((v, k) => (!v && team.includes(k + 1) ? k + 1 : 0)).filter(Boolean),
      votes, approveCount: ap.size, forced, wentOnMission: went, votesReliable: !forced,
    };
  });
  const quests = o.quests.map(([round, team, fails]) => ({ round, teamSeats: [...team], successCount: team.length - fails, failCount: fails, failed: fails >= NEED[round - 1] }));
  const lakes = (o.lakes ?? []).filter((l) => l[1] && l[2]).map(([round, h, t, c]) => ({ round, holderSeat: h, targetSeat: t, claim: c === 'o' ? 'good' as const : c === 'x' ? 'evil' as const : null }));
  return { id: `b${o.gi}`, playerCount: 10, seatRoles: o.roles as ReplayGame['seatRoles'], names: Array(10).fill(''), proposals, quests, lakes, lakeChainValid: true, winner: o.out && o.out.startsWith('blue') ? 'good' : 'evil' } as ReplayGame;
}

function games(): G[] {
  const bot = arg('--bot');
  if (!bot) {
    const half = arg('--half');
    return humanGames().filter((g) => !half || g.hb === half);
  }
  const lim = Number(arg('--limit') ?? '1000000');
  const lines = fs.readFileSync(bot, 'utf8').split('\n').filter(Boolean).slice(0, lim);
  return lines.map((l) => ({ game: botGame(JSON.parse(l)), hb: '-' as const }));
}

function tuning(): AgentTuning {
  const t: AgentTuning = { ...DEFAULT_AGENT_TUNING };
  argv.forEach((a, i) => { if (a === '--flag') Object.assign(t, parseTuningFlag(argv[i + 1])); });
  return t;
}

const shard = (): [number, number] => { const s = arg('--shard'); if (!s) return [0, 1]; const [k, n] = s.split('/').map(Number); return [k, n]; };
const r4 = (x: number): number => Math.round(x * 1e4) / 1e4;

/** 一個藍方座位、一個時間點的公開視角共識的原料（格子上重算用）。 */
interface Point {
  round: number;
  base: Post;
  trueMask: number;
  /** 觀察者以外的人。 */
  others: string[];
  blues: Set<string>;
  a: Map<string, number>;
  wrong: Set<string>;
  /** 被派進隊的紀錄：x、來源權重、之前已被派幾次（照時間）。 */
  endorse: { x: string; w: number; n: number }[];
}

function pointOf(obs0: PlayerObservation, g: ReplayGame, opts: ReturnType<typeof bayesOptionsOf>, thumbSure: number): Point | null {
  const view = publicView93(obs0);
  const b = bayesWorlds(view, opts);
  if (b.worlds.length === 0) return null;
  const base: Post = { worlds: b.worlds, wts: b.wts, bitOf: b.bitOf };
  const me = view.myPlayerId;
  const ab = abilityReads(view, opts);
  const src = sourceStates(view, ab, base, [], thumbSure);
  const endorse: Point['endorse'] = [];
  const seen = new Map<string, number>();
  for (const v of view.voteHistory) {
    if (v.attempt >= 5 || v.leader === me) continue;
    const s = src.get(v.leader);
    if (!s) continue;
    for (const x of v.team) {
      if (x === v.leader || x === me) continue;
      const n = seen.get(x) ?? 0;
      endorse.push({ x, w: s.weight, n });
      if (s.weight > 0) seen.set(x, n + 1);
    }
  }
  const reds = g.seatRoles.map((r, i) => (RED.has(r) ? seatId(i + 1) : '')).filter(Boolean);
  const trueMask = reds.reduce((m, id) => m | base.bitOf(id), 0);
  const others = view.allPlayerIds.filter((id) => id !== me);
  const blues = new Set(others.filter((id) => !reds.includes(id)));
  return {
    round: view.currentRound ?? 1, base, trueMask, others, blues,
    a: new Map([...ab].map(([id, r]) => [id, r.a])),
    wrong: new Set([...src.values()].filter((s) => s.state === 'wrong').map((s) => s.id)),
    endorse,
  };
}

function tiltFor(p: Point, alpha: number, kappa: number, delta: number): Map<string, number> {
  const g = new Map<string, number>();
  for (const e of p.endorse) g.set(e.x, (g.get(e.x) ?? 0) + e.w * Math.pow(delta, e.n));
  const t = new Map<string, number>();
  for (const id of p.others) {
    let x = alpha * (p.a.get(id) ?? 0) - kappa * (g.get(id) ?? 0);
    if (p.wrong.has(id)) x += 1;
    if (x !== 0) t.set(id, x);
  }
  return t;
}

function evalPoint(p: Point, post: Post): { ll: number; top3: number } {
  let pt = 0;
  for (let j = 0; j < post.worlds.length; j++) if (post.worlds[j] === p.trueMask) pt += post.wts[j];
  const top = topGood(post, p.others, '', 3);
  return { ll: Math.log(Math.max(pt, 1e-9)), top3: top.filter((id) => p.blues.has(id)).length };
}

/** 每一局要看的時間點：第 rounds 局的第 1 次提議，每一個藍方座位（或 `--seats k` 個，照局號雜湊）。 */
function forPoints(gs: G[], rounds: readonly number[], fn: (g: G, obs: PlayerObservation, pi: number) => void): void {
  const [sk, sn] = shard();
  const maxSeats = Number(arg('--seats') ?? '6');
  gs.forEach((d, gi) => {
    if (gi % sn !== sk) return;
    const g = d.game;
    const blueSeats = g.seatRoles.map((r, i) => (RED.has(r) ? 0 : i + 1)).filter(Boolean);
    for (let pi = 0; pi < g.proposals.length; pi++) {
      const p = g.proposals[pi];
      if (p.attempt !== 1 || !rounds.includes(p.round)) continue;
      const seats = blueSeats.slice().sort((x, y) => ((x * 7919 + gi * 31 + p.round) % 97) - ((y * 7919 + gi * 31 + p.round) % 97)).slice(0, maxSeats);
      for (const s of seats) {
        const obs = hideLobbyOrder(buildReplayObservation(g, s, { kind: 'team_select', proposal: pi }));
        withSeededRandom(`${g.id}|${s}|${pi}|cs`, () => fn(d, obs, pi));
      }
    }
  });
}

function partFit(out: string): void {
  const t = tuning();
  const opts = bayesOptionsOf(t);
  const grid: [number, number, number][] = [];
  for (const al of (arg('--alphas') ?? '-0.5,0,0.5,1,2').split(',').map(Number)) for (const ka of (arg('--kappas') ?? '-0.15,0,0.15,0.3,0.6').split(',').map(Number)) for (const de of [0.25, 0.5, 1]) grid.push([al, ka, de]);
  const acc = new Map<string, { A: { ll: number; top3: number; n: number }; B: { ll: number; top3: number; n: number } }>();
  for (const [al, ka, de] of grid) acc.set(`${al}|${ka}|${de}`, { A: { ll: 0, top3: 0, n: 0 }, B: { ll: 0, top3: 0, n: 0 } });
  let n = 0;
  forPoints(humanGames(), [2, 3, 4, 5], (d, obs) => {
    if (d.hb === '-') return;
    const p = pointOf(obs, d.game, opts, t.consensusThumbRB);
    if (!p) return;
    n++;
    for (const [al, ka, de] of grid) {
      const e = evalPoint(p, tiltPost(p.base, tiltFor(p, al, ka, de)));
      const c = acc.get(`${al}|${ka}|${de}`)![d.hb];
      c.ll += e.ll; c.top3 += e.top3; c.n++;
    }
  });
  const rows = [...acc].map(([k, v]) => ({ k, A: { ll: r4(v.A.ll), top3: v.A.top3, n: v.A.n }, B: { ll: r4(v.B.ll), top3: v.B.top3, n: v.B.n } }));
  fs.writeFileSync(out, JSON.stringify({ points: n, rows }));
  console.log(`fit: ${n} points → ${out}`);
}

function partAccuracy(out: string): void {
  const t = tuning();
  const opts = bayesOptionsOf(t);
  const byRound: Record<number, { n: number; base3: number; cons3: number; baseLl: number; consLl: number }> = {};
  const abil = { high: 0, highRed: 0, highMerlin: 0, highPercival: 0, all: 0 };
  forPoints(games(), [1, 2, 3, 4, 5], (d, obs) => {
    const view = publicView93(obs);
    const b = bayesWorlds(view, opts);
    if (b.worlds.length === 0) return;
    const base: Post = { worlds: b.worlds, wts: b.wts, bitOf: b.bitOf };
    const terms = consensusTerms(view, opts, base, [], t);
    const post = tiltPost(base, terms.tilt);
    const g = d.game;
    const reds = g.seatRoles.map((r, i) => (RED.has(r) ? seatId(i + 1) : '')).filter(Boolean);
    const trueMask = reds.reduce((m, id) => m | base.bitOf(id), 0);
    const others = view.allPlayerIds.filter((id) => id !== view.myPlayerId);
    const p: Point = { round: view.currentRound ?? 1, base, trueMask, others, blues: new Set(others.filter((id) => !reds.includes(id))), a: new Map(), wrong: new Set(), endorse: [] };
    const e0 = evalPoint(p, base);
    const e1 = evalPoint(p, post);
    const r = p.round;
    const c = byRound[r] ?? (byRound[r] = { n: 0, base3: 0, cons3: 0, baseLl: 0, consLl: 0 });
    c.n++; c.base3 += e0.top3; c.cons3 += e1.top3; c.baseLl += e0.ll; c.consLl += e1.ll;
    for (const [id, ar] of terms.ability) {
      abil.all++;
      if (ar.a < ABILITY_HIGH) continue;
      abil.high++;
      const role = g.seatRoles[Number(id.slice(1)) - 1];
      if (RED.has(role)) abil.highRed++;
      if (role === 'merlin') abil.highMerlin++;
      if (role === 'percival') abil.highPercival++;
    }
  });
  fs.writeFileSync(out, JSON.stringify({ byRound, abil, flags: argv.filter((_, i) => argv[i - 1] === '--flag') }));
  console.log(`accuracy → ${out}`);
}

function jaccard(a: readonly string[], b: readonly string[]): number {
  const s = new Set(a);
  const inter = b.filter((x) => s.has(x)).length;
  return inter / (a.length + b.length - inter);
}

function partAgree(out: string): void {
  const base = { ...DEFAULT_AGENT_TUNING };
  const variant = tuning();
  const opts = bayesOptionsOf(base);
  const lim = Number(arg('--limit') ?? '1000000');
  const half = arg('--half') ?? 'B';
  const gs = humanGames().filter((g) => g.hb === half).slice(0, lim);
  const [sk, sn] = shard();
  type Cell = { n: number; exact0: number; exact1: number; jac0: number; jac1: number; changed: number };
  const cells: Record<string, Cell> = {};
  // 誤避率：像能力者（a ≥ 0.5）的人沒被派進隊（隊長自己除外）
  type Av = { good: number; goodOut: [number, number, number]; red: number; redOut: [number, number, number] };
  const av: Record<string, Av> = {};
  const cell = (k: string): Cell => cells[k] ?? (cells[k] = { n: 0, exact0: 0, exact1: 0, jac0: 0, jac1: 0, changed: 0 });
  gs.forEach((d, gi) => {
    if (gi % sn !== sk) return;
    const g = d.game;
    for (let pi = 0; pi < g.proposals.length; pi++) {
      const p = g.proposals[pi];
      if (p.forced || p.attempt >= 5) continue;
      const role = g.seatRoles[p.leaderSeat - 1];
      const kind = RED.has(role) ? 'red' : role;
      const human = p.teamSeats.map(seatId);
      const obs = hideLobbyOrder(buildReplayObservation(g, p.leaderSeat, { kind: 'team_select', proposal: pi }));
      const pick = (t: AgentTuning): string[] | null => withSeededRandom(`${g.id}|${p.leaderSeat}|${pi}|agree`, () => {
        const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, t);
        agent.onGameStart(obs);
        const a = agent.act(obs);
        return a.type === 'team_select' ? a.teamIds : null;
      });
      const t0 = pick(base);
      const t1 = pick(variant);
      if (!t0 || !t1) continue;
      for (const k of [kind, 'all', p.round === 1 ? 'r1' : 'r2+']) {
        const c = cell(k);
        c.n++;
        const key0 = [...t0].sort().join(',');
        const key1 = [...t1].sort().join(',');
        const kh = [...human].sort().join(',');
        if (key0 === kh) c.exact0++;
        if (key1 === kh) c.exact1++;
        c.jac0 += jaccard(t0, human); c.jac1 += jaccard(t1, human);
        if (key0 !== key1) c.changed++;
      }
      if (kind === 'red') continue;
      const ab = withSeededRandom(`${g.id}|${p.leaderSeat}|${pi}|ab`, () => abilityReads(publicView93(obs), opts));
      const a = av[kind] ?? (av[kind] = { good: 0, goodOut: [0, 0, 0], red: 0, redOut: [0, 0, 0] });
      const aa = av.blue ?? (av.blue = { good: 0, goodOut: [0, 0, 0], red: 0, redOut: [0, 0, 0] });
      for (const [id, r] of ab) {
        if (r.a < ABILITY_HIGH) continue;
        const red = RED.has(g.seatRoles[Number(id.slice(1)) - 1]);
        for (const x of [a, aa]) {
          const outs = [!human.includes(id), !t0.includes(id), !t1.includes(id)];
          if (red) { x.red++; outs.forEach((o, i) => { if (o) x.redOut[i]++; }); } else { x.good++; outs.forEach((o, i) => { if (o) x.goodOut[i]++; }); }
        }
      }
    }
  });
  fs.writeFileSync(out, JSON.stringify({ half, games: gs.length, cells, av, flags: argv.filter((_, i) => argv[i - 1] === '--flag') }));
  console.log(`agree → ${out}`);
}

function main(): void {
  const part = arg('--part');
  const out = arg('--json') ?? 'consensus.json';
  if (part === 'fit') return partFit(out);
  if (part === 'accuracy') return partAccuracy(out);
  if (part === 'agree') return partAgree(out);
  throw new Error('--part fit|accuracy|agree');
}
main();
