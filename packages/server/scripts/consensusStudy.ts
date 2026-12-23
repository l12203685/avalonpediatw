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
 * --part machine：五格狀態機（`SpectrumMachine.ts`）在真人局上：藍方忠臣隊長的每一次非強制提議（隊長的視角 = 公開視角）——
 *   陣營判斷正確率（照五格規則補隊的隊員是藍方的比例，對真人隊長、前 20% 真人隊長實際派的隊，分局）、格子的校準（每一格真的是紅的比例）、
 *   前 20% 真人（網站 Elo 母體前 20%、生涯 ≥ 50 場，`strongCohort.strongPool`）派隊與投票違反五格規則的比例；
 *   每一局結束時（最後一次提議前）一個忠臣觀察者的連鎖推論命中率（被推成鐵紅的人真的是紅的比例）、回溯次數。`--novote` 不算投票。
 * --part trace --game K：B 半第 K 局（≥ 4 局、有湖的局裡照順序）一個忠臣觀察者的五格軌跡（每一局結束時的格子＋超前程度、每一次換格與觸發來源），
 *   輸出 markdown（只有座位與角色，沒有名字）。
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
import { describeAgentTuning } from '../src/ai/AgentTuning';
import { SPECTRUM_LABEL, type SpectrumBin } from '../src/ai/consensus/ConsensusLayer';
import { AHEAD_LABEL, machineStats, SOURCE_LABEL, spectrumMachine, type MachineState } from '../src/ai/consensus/SpectrumMachine';
import { classOf, ruleVector, teamViolates } from '../src/ai/consensus/ConsensusTeam';
import { strongPool, type RatingRow } from '../src/ai/infl/strongCohort';
import { ironProviderRB, setIronProviderRB, verdictsFromIronRead, type IronReadLike } from '../src/ai/consensus/ironInterface';
import { ironRead, viewerOptions } from '../src/ai/IronRead';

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
  const byRound: Record<number, { n: number; base3: number; cons3: number; baseLl: number; consLl: number; d3sq: number; dllsq: number }> = {};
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
    const c = byRound[r] ?? (byRound[r] = { n: 0, base3: 0, cons3: 0, baseLl: 0, consLl: 0, d3sq: 0, dllsq: 0 });
    c.n++; c.base3 += e0.top3; c.cons3 += e1.top3; c.baseLl += e0.ll; c.consLl += e1.ll;
    // 配對差的平方和（95% 區間用）
    c.d3sq += (e1.top3 - e0.top3) ** 2; c.dllsq += (e1.ll - e0.ll) ** 2;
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
  type Cell = { n: number; exact0: number; exact1: number; jac0: number; jac1: number; changed: number; ex01: number; ex10: number; djsq: number };
  const cells: Record<string, Cell> = {};
  // 誤避率：像能力者（a ≥ 0.5）的人沒被派進隊（隊長自己除外）
  type Av = { good: number; goodOut: [number, number, number]; red: number; redOut: [number, number, number] };
  const av: Record<string, Av> = {};
  const cell = (k: string): Cell => cells[k] ?? (cells[k] = { n: 0, exact0: 0, exact1: 0, jac0: 0, jac1: 0, changed: 0, ex01: 0, ex10: 0, djsq: 0 });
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
        const j0 = jaccard(t0, human);
        const j1 = jaccard(t1, human);
        c.jac0 += j0; c.jac1 += j1; c.djsq += (j1 - j0) ** 2;
        // 配對：只有一邊完全吻合的決策點（95% 區間用）
        if (key0 !== kh && key1 === kh) c.ex01++;
        if (key0 === kh && key1 !== kh) c.ex10++;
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


// ─── 五格狀態機 ───────────────────────────────────────────────────────────

/** 每一局每一個座位是不是前 20% 真人（名字只在記憶體裡）。 */
function strongSeats(): Map<string, Set<number>> {
  const root = path.resolve(__dirname, '..');
  const dataset = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8')) as DatasetHeader & { games: readonly DatasetTuple[]; players: readonly string[] };
  const analysis = JSON.parse(fs.readFileSync(arg('--analysis') ?? path.join(root, 'analysis_cache.json'), 'utf8')) as { rating: { players: RatingRow[] } };
  const pool = new Set(strongPool(analysis.rating.players, { topShare: 0.2, minGames: 50 }));
  const iId = dataset.fields.indexOf('id');
  const iSeats = dataset.fields.indexOf('seats');
  const out = new Map<string, Set<number>>();
  for (const row of dataset.games) {
    const seats = (row[iSeats] as number[] | undefined) ?? [];
    const st = new Set<number>();
    seats.forEach((p, i) => { if (p >= 0 && pool.has(dataset.players[p] ?? '')) st.add(i + 1); });
    out.set(String(row[iId]), st);
  }
  return out;
}

const BINS: SpectrumBin[] = ['ironRed', 'leanRed', 'neutral', 'leanBlue', 'ironBlue'];

/** 照五格規則補隊（自己以外 size − 1 個；同一類裡後驗最不像紅的先）。 */
function ruleTeam(m: MachineState, ids: readonly string[], me: string, size: number): string[] {
  return ids.filter((id) => id !== me).map((id) => [id, classOf(m.seats.get(id)), m.seats.get(id)?.pRed ?? 0.5] as const)
    .sort((a, b) => a[1] - b[1] || a[2] - b[2] || (a[0] < b[0] ? -1 : 1)).slice(0, size - 1).map(([id]) => id);
}

function partMachine(out: string): void {
  const t = tuning();
  const opts = bayesOptionsOf(t);
  const optsKey = describeAgentTuning(t);
  const half = arg('--half');
  const lim = Number(arg('--limit') ?? '1000000');
  const noVote = argv.includes('--novote');
  const strong = strongSeats();
  const gs = humanGames().filter((g) => !half || g.hb === half).slice(0, lim);
  const [sk, sn] = shard();
  type Acc = { n: number; sys: number; hum: number; hn: number };
  const acc: Record<string, Acc> = {};
  const cell = (k: string): Acc => acc[k] ?? (acc[k] = { n: 0, sys: 0, hum: 0, hn: 0 });
  const calib: Record<string, { n: number; red: number }> = {};
  type Viol = { n: number; redIn: number; missBlue: number; order: number; any: number };
  const viol: Record<string, Viol> = {};
  const vcell = (k: string): Viol => viol[k] ?? (viol[k] = { n: 0, redIn: 0, missBlue: 0, order: 0, any: 0 });
  type Vt = { n: number; badApprove: number; bad: number };
  const votes: Record<string, Vt> = {};
  const vt = (k: string): Vt => votes[k] ?? (votes[k] = { n: 0, badApprove: 0, bad: 0 });
  const chain = { games: 0, chainIron: 0, chainIronRed: 0, iron: 0, ironRed: 0, ironBlue: 0, ironBlueBlue: 0, lean: 0, leanRight: 0, backtrack: 0, gamesWithBacktrack: 0,
    leanRed: 0, leanRedRed: 0, overruled: 0, gamesWithOverrule: 0, flip: 0, flipGood: 0, flipMission: 0, flipMissionGood: 0 };
  gs.forEach((d, gi) => {
    if (gi % sn !== sk) return;
    const g = d.game;
    const st = strong.get(g.id) ?? new Set<number>();
    const isRedSeat = (id: string): boolean => RED.has(g.seatRoles[Number(id.slice(1)) - 1]);
    for (let pi = 0; pi < g.proposals.length; pi++) {
      const p = g.proposals[pi];
      const role = g.seatRoles[p.leaderSeat - 1];
      if (p.forced || p.attempt >= 5 || role !== 'loyal') continue;
      const obs = hideLobbyOrder(buildReplayObservation(g, p.leaderSeat, { kind: 'team_select', proposal: pi }));
      const m = withSeededRandom(`${g.id}|${p.leaderSeat}|${pi}|m`, () => spectrumMachine(obs, opts, optsKey));
      const me = obs.myPlayerId;
      const human = p.teamSeats.map(seatId);
      const size = human.length;
      const sys = ruleTeam(m, obs.allPlayerIds, me, size);
      const blueFrac = (team: readonly string[]): number => { const o = team.filter((id) => id !== me); return o.length ? o.filter((id) => !isRedSeat(id)).length / o.length : 0; };
      const isStrong = st.has(p.leaderSeat);
      for (const k of [`r${p.round}`, 'all']) {
        const c = cell(k); c.n++; c.sys += blueFrac(sys); c.hum += blueFrac(human); c.hn++;
        if (isStrong) { const cs = cell(`${k}|strong`); cs.n++; cs.sys += blueFrac(sys); cs.hum += blueFrac(human); cs.hn++; }
      }
      for (const s of m.seats.values()) { const c = calib[`${s.bin}|r${p.round}`] ?? (calib[`${s.bin}|r${p.round}`] = { n: 0, red: 0 }); c.n++; if (isRedSeat(s.id)) c.red++; const c2 = calib[s.bin] ?? (calib[s.bin] = { n: 0, red: 0 }); c2.n++; if (isRedSeat(s.id)) c2.red++; }
      // 真人隊長違反五格規則
      const redIn = human.some((id) => id !== me && (m.seats.get(id)?.bin === 'ironRed' || m.seats.get(id)?.bin === 'leanRed'));
      const missBlue = teamViolates(m, human, me, me) && !redIn;
      const hv = human.filter((id) => id !== me).map((id) => classOf(m.seats.get(id))).sort((a, b) => a - b);
      const order = hv.join(',') !== ruleVector(m, obs.allPlayerIds, me, size).join(',');
      for (const k of [isStrong ? 'strong' : 'other', 'all']) { const v = vcell(k); v.n++; if (redIn) v.redIn++; if (missBlue) v.missBlue++; if (order) v.order++; if (redIn || missBlue) v.any++; }
      // 投票：忠臣投票者（隊長除外）
      if (!noVote) {
        for (let s = 1; s <= 10; s++) {
          if (s === p.leaderSeat || g.seatRoles[s - 1] !== 'loyal') continue;
          const vote = p.votes[s - 1];
          if (vote === undefined) continue;
          const ov = hideLobbyOrder(buildReplayObservation(g, s, { kind: 'team_select', proposal: pi }));
          const mv = withSeededRandom(`${g.id}|${s}|${pi}|mv`, () => spectrumMachine(ov, opts, optsKey));
          const bad = teamViolates(mv, human, seatId(p.leaderSeat), ov.myPlayerId);
          for (const k of [st.has(s) ? 'strong' : 'other', 'all']) { const v = vt(k); v.n++; if (bad) { v.bad++; if (vote) v.badApprove++; } }
        }
      }
    }
    // 局末：一個忠臣觀察者（座位最小的忠臣）
    const ls = g.seatRoles.findIndex((r) => r === 'loyal') + 1;
    if (ls > 0 && g.proposals.length > 0) {
      const b0 = machineStats.backtrack;
      const o0 = machineStats.overruled;
      const obs = hideLobbyOrder(buildReplayObservation(g, ls, { kind: 'team_select', proposal: g.proposals.length - 1 }));
      const m = withSeededRandom(`${g.id}|${ls}|end`, () => spectrumMachine(obs, opts, optsKey));
      chain.games++;
      const bt = machineStats.backtrack - b0;
      chain.backtrack += bt; if (bt > 0) chain.gamesWithBacktrack++;
      const ov = machineStats.overruled - o0;
      chain.overruled += ov; if (ov > 0) chain.gamesWithOverrule++;
      // 偏紅 → 鐵藍：曾經在偏紅的人，之後被結論層（任務計數＋內建資訊、湖＋任務）或模組的公開推得翻成鐵藍
      const wasLeanRed = new Set<string>();
      const flipped = new Set<string>();
      for (const h of m.history) {
        if (h.to === 'leanRed') wasLeanRed.add(h.seat);
        if (h.to === 'ironBlue' && wasLeanRed.has(h.seat) && !flipped.has(h.seat)) {
          flipped.add(h.seat);
          chain.flip++; if (!isRedSeat(h.seat)) chain.flipGood++;
          if (h.trigger.includes('任務計數')) { chain.flipMission++; if (!isRedSeat(h.seat)) chain.flipMissionGood++; }
        }
      }
      for (const h of m.history) {
        if (h.to !== 'ironRed') continue;
        const viaChain = h.trigger.includes('連鎖') || h.trigger.includes('連坐');
        if (viaChain) { chain.chainIron++; if (isRedSeat(h.seat)) chain.chainIronRed++; }
      }
      for (const s of m.seats.values()) {
        if (s.bin === 'ironRed') { chain.iron++; if (isRedSeat(s.id)) chain.ironRed++; }
        if (s.bin === 'ironBlue') { chain.ironBlue++; if (!isRedSeat(s.id)) chain.ironBlueBlue++; }
        if (s.bin === 'leanRed' || s.bin === 'leanBlue') { chain.lean++; if ((s.bin === 'leanRed') === isRedSeat(s.id)) chain.leanRight++; }
        if (s.bin === 'leanRed') { chain.leanRed++; if (isRedSeat(s.id)) chain.leanRedRed++; }
      }
    }
  });
  fs.writeFileSync(out, JSON.stringify({ half: half ?? 'all', games: gs.length, acc, calib, viol, votes, chain, flags: argv.filter((_, i) => argv[i - 1] === '--flag') }));
  console.log(`machine → ${out}`);
}

function partTrace(out: string): void {
  const t = tuning();
  const opts = bayesOptionsOf(t);
  const optsKey = describeAgentTuning(t);
  const k = Number(arg('--game') ?? '0');
  const gs = humanGames().filter((g) => g.hb === 'B' && g.game.quests.length >= 4 && g.game.lakes.length > 0);
  // `--iron-first`：從第 k 局往後找第一局「鐵邏輯模組有直接讀和連坐讀」的（軌跡表才看得到模組觸發的換格）
  const endObs = (gg: typeof gs[number]['game']): PlayerObservation => hideLobbyOrder(buildReplayObservation(gg, gg.seatRoles.findIndex((r) => r === 'loyal') + 1, { kind: 'team_select', proposal: gg.proposals.length - 1 }));
  let gi = k;
  if (argv.includes('--iron-first') && ironModule) {
    while (gi < gs.length - 1) {
      const vs = ironModule(publicView93(endObs(gs[gi].game))).violations.filter((x) => x.status === 'applied');
      if (vs.some((x) => x.cascade) && vs.some((x) => !x.cascade)) break;
      gi++;
    }
  }
  const g = gs[gi].game;
  const ls = g.seatRoles.findIndex((r) => r === 'loyal') + 1;
  const obs = endObs(g);
  const m = withSeededRandom(`${g.id}|${ls}|trace`, () => spectrumMachine(obs, opts, optsKey));
  const seatName = (id: string): string => { const n = Number(id.slice(1)); return `${n === 10 ? 0 : n}家`; };
  const ROLE_ZH: Record<string, string> = { loyal: '忠臣', merlin: '梅林', percival: '派西', assassin: '刺客', morgana: '莫甘娜', mordred: '莫德雷德', oberon: '奧伯倫' };
  const rounds = Math.max(...g.proposals.map((p) => p.round));
  const lines: string[] = [];
  lines.push(`觀察者：${ls === 10 ? 0 : ls}家（忠臣，公開視角）。每一格 = 那一局結束時的「格子／超前程度」；* = 那一局有換格。`);
  lines.push('');
  lines.push(`| 座位（角色） | ${Array.from({ length: rounds }, (_, i) => `第 ${i + 1} 局`).join(' | ')} | 來源狀態（局末） |`);
  lines.push(`|---|${Array.from({ length: rounds }, () => '---').join('|')}|---|`);
  for (const [id, s] of m.seats) {
    let bin: SpectrumBin = 'neutral';
    const cells: string[] = [];
    for (let r = 1; r <= rounds; r++) {
      const ch = m.history.filter((h) => h.seat === id && h.round === r);
      if (ch.length) bin = ch[ch.length - 1].to;
      cells.push(`${SPECTRUM_LABEL[bin]}${ch.length ? '*' : ''}`);
    }
    cells[cells.length - 1] += `／${AHEAD_LABEL[s.ahead]}（${s.bits.toFixed(1)} 位元）`;
    const facts = s.facts?.length ? `；事實：${[...new Set(s.facts)].join('、')}` : '';
    lines.push(`| ${seatName(id)}（${ROLE_ZH[g.seatRoles[Number(id.slice(1)) - 1]] ?? '?'}） | ${cells.join(' | ')} | ${SOURCE_LABEL[s.source]}${facts} |`);
  }
  lines.push('');
  lines.push('| 事件 | 座位 | 換格 | 觸發來源 |');
  lines.push('|---|---|---|---|');
  for (const h of m.history) lines.push(`| ${h.eventLabel} | ${seatName(h.seat)} | ${SPECTRUM_LABEL[h.from]} → ${SPECTRUM_LABEL[h.to]} | ${h.trigger || '—'} |`);
  fs.writeFileSync(out, lines.join('\n') + '\n');
  console.log(`trace → ${out}（${BINS.length} 格）`);
}

/**
 * `--iron-module PATH`：換上別的鐵邏輯模組（`ironInterface.ts`；預設已經接 `defaultIronProvider`）。PATH 的模組要 export `ironRead(history)`，
 * 照 `verdictsFromIronRead` 放進五格（直接讀 → 鐵紅、連坐讀與 R-CHAIN → 偏紅、公開推得 → 鐵紅／鐵藍、V-OVER → 只記事實）。
 */
let ironModule: ((h: PlayerObservation) => IronReadLike) | null = null;
async function plugIron(): Promise<void> {
  const ip = arg('--iron-module');
  if (!ip) return;
  const mod = (await import(path.resolve(ip))) as { ironRead: (h: PlayerObservation) => IronReadLike };
  ironModule = mod.ironRead;
  setIronProviderRB((obs) => verdictsFromIronRead(mod.ironRead(obs), obs.allPlayerIds));
}

/**
 * 暫代版（狀態機自己的鐵邏輯＋連鎖＋回溯）和鐵邏輯模組（`--iron-module`，做法 B）在每一局局末（座位最小的忠臣觀察者）對每一家的判定；
 * 另外照模組的分類（直接讀／R-CHAIN／連坐讀／公開推得／V-OVER）算命中率：局末的判定（每家一次）與局末的讀法清單（每一條讀法一次）。
 */
function partIronCompare(out: string): void {
  const ext = ironProviderRB();
  if (!ext) throw new Error('--part ironcompare needs a module (not --internal)');
  if (!ironModule) ironModule = (h): IronReadLike => ironRead(h, viewerOptions(h));
  const t = tuning();
  const opts = bayesOptionsOf(t);
  const optsKey = describeAgentTuning(t);
  const half = arg('--half');
  const gs = humanGames().filter((g) => !half || g.hb === half).slice(0, Number(arg('--limit') ?? '1000000'));
  const [sk, sn] = shard();
  const LBL: Record<string, string> = { ironRed: '鐵紅', leanRed: '偏紅', neutral: '中立', leanBlue: '偏藍', ironBlue: '鐵藍' };
  const cells: Record<string, { n: number; red: number }> = {};
  const byClass: Record<string, { n: number; red: number }> = {};
  const byRead: Record<string, { n: number; red: number }> = {};
  const examples: string[] = [];
  const perKind = new Map<string, number>();
  const inc = (o: Record<string, { n: number; red: number }>, k: string, red: boolean): void => { const c = o[k] ?? (o[k] = { n: 0, red: 0 }); c.n++; if (red) c.red++; };
  gs.forEach((d, gi) => {
    if (gi % sn !== sk) return;
    const g = d.game;
    const ls = g.seatRoles.findIndex((r) => r === 'loyal') + 1;
    if (ls <= 0 || g.proposals.length === 0) return;
    const obs = hideLobbyOrder(buildReplayObservation(g, ls, { kind: 'team_select', proposal: g.proposals.length - 1 }));
    const isRed = (id: string): boolean => RED.has(g.seatRoles[Number(id.slice(1)) - 1]);
    setIronProviderRB(null);
    const m = withSeededRandom(`${g.id}|${ls}|ic`, () => spectrumMachine(obs, opts, optsKey));
    setIronProviderRB(ext);
    const pub = publicView93(obs);
    const verdicts = ext(pub);
    const v = new Map(verdicts.filter((x) => x.state !== 'fact').map((x) => [x.id, x] as const));
    for (const x of verdicts) inc(byClass, `${x.cls ?? '?'}|${x.state}`, isRed(x.id));
    // 讀法清單（每一條當成事實的讀法一次；V-OVER 是閘門）
    const raw = ironModule!(pub);
    for (const r of raw.violations) {
      if (r.status !== 'applied' && r.status !== 'lean' && r.status !== 'yield' && r.rule !== 'V-OVER') continue;
      const k = r.rule === 'V-OVER' ? 'V-OVER' : r.status === 'yield' ? '讓位' : r.rule === 'R-CHAIN' ? 'R-CHAIN' : r.cascade ? '連坐讀' : r.status === 'lean' ? '隊內白' : '直接讀';
      inc(byRead, k, isRed(r.seat));
    }
    for (const s of m.seats.values()) {
      const a = LBL[s.bin];
      const b = v.has(s.id) ? LBL[v.get(s.id)!.state] : '—';
      const k = `暫代${a}|模組${b}`;
      inc(cells, k, isRed(s.id));
      const ironA = s.bin === 'ironRed' || s.bin === 'ironBlue';
      const ironB = b === '鐵紅' || b === '鐵藍';
      if ((ironA || ironB) && a !== b && (perKind.get(k) ?? 0) < 3) {
        perKind.set(k, (perKind.get(k) ?? 0) + 1);
        const last = [...m.history].reverse().find((h) => h.seat === s.id);
        examples.push(`暫代${a}／模組${b}（實際${isRed(s.id) ? '紅' : '藍'}）：暫代的觸發「${last?.trigger ?? '—'}」；模組的原因「${v.get(s.id)?.reason ?? '—'}」`);
      }
    }
  });
  fs.writeFileSync(out, JSON.stringify({ half: half ?? 'all', games: gs.length, cells, byClass, byRead, examples }));
  console.log(`ironcompare → ${out}`);
}

/**
 * --part threered：第三方的公開讀法（`ironRead`，開 `lean`、不給內建資訊）在每一局局末：
 *   被讀成偏紅（連坐讀、R-CHAIN）的好人有幾個 → 這一局三紅（三個任務失敗）的比例（站長 12/05：兩個好人都被讀成偏紅幾乎保證三紅，轉述——量看看）；
 *   偏紅的人後來被公開推得（任務、湖、人數）翻成鐵藍的次數與準確度。
 */
function partThreeRed(out: string): void {
  const half = arg('--half');
  const gs = humanGames().filter((g) => !half || g.hb === half).slice(0, Number(arg('--limit') ?? '1000000'));
  const [sk, sn] = shard();
  const groups: Record<string, { games: number; threeRed: number; evilWin: number }> = {};
  const flip = { leanSeats: 0, leanRed: 0, flipped: 0, flippedGood: 0, voided: 0 };
  const byRule: Record<string, { n: number; red: number }> = {};
  gs.forEach((d, gi) => {
    if (gi % sn !== sk) return;
    const g = d.game;
    if (g.proposals.length === 0) return;
    const obs = hideLobbyOrder(buildReplayObservation(g, 1, { kind: 'team_select', proposal: g.proposals.length - 1 }));
    const isRed = (id: string): boolean => RED.has(g.seatRoles[Number(id.slice(1)) - 1]);
    const r = ironRead(obs, { lean: true });
    const leanSeats = [...new Set(r.violations.filter((v) => v.status === 'lean').map((v) => v.seat))];
    for (const v of r.violations) {
      if (v.status !== 'lean') continue;
      const k = v.cascade ? '連坐讀' : v.rule === 'R-CHAIN' ? 'R-CHAIN' : '隊內白';
      const c = byRule[k] ?? (byRule[k] = { n: 0, red: 0 }); c.n++; if (isRed(v.seat)) c.red++;
    }
    flip.voided += r.violations.filter((v) => v.status === 'disputed').length;
    for (const id of leanSeats) {
      flip.leanSeats++; if (isRed(id)) flip.leanRed++;
      const st = r.seats[id];
      if (st?.status === 'blue' && st.reasons.some((x) => x.kind === 'public')) { flip.flipped++; if (!isRed(id)) flip.flippedGood++; }
    }
    const goodLean = leanSeats.filter((id) => !isRed(id)).length;
    const k = goodLean >= 2 ? '≥2' : String(goodLean);
    const c = groups[k] ?? (groups[k] = { games: 0, threeRed: 0, evilWin: 0 });
    c.games++;
    if (g.quests.filter((q) => q.failed).length >= 3) c.threeRed++;
    if (g.winner === 'evil') c.evilWin++;
  });
  fs.writeFileSync(out, JSON.stringify({ half: half ?? 'all', games: gs.length, groups, flip, byRule }));
  console.log(`threered → ${out}`);
}

async function main(): Promise<void> {
  await plugIron();
  // 預設接的是 `defaultIronProvider`（開 lean、knownGood）；--internal = 不接模組（暫代版），對照用
  if (argv.includes('--internal')) setIronProviderRB(null);
  const part = arg('--part');
  const out = arg('--json') ?? 'consensus.json';
  if (part === 'fit') return partFit(out);
  if (part === 'accuracy') return partAccuracy(out);
  if (part === 'agree') return partAgree(out);
  if (part === 'machine') return partMachine(out);
  if (part === 'trace') return partTrace(out);
  if (part === 'ironcompare') return partIronCompare(out);
  if (part === 'threered') return partThreeRed(out);
  throw new Error('--part fit|accuracy|agree|machine|trace|ironcompare|threered');
}
void main();
