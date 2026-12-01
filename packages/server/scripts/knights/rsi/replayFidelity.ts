/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 自我改進的評估器（固定、改進的一方不能改；`docs/ai/rsi/README.md`）：上場的 AI騎士（`KnightAgent`：引擎＋開關＋模仿層＋硬規則，
 * 和擂台、練習台、一般房間同一個類別）在真人牌局的每個決策點會不會做出和那位玩家一樣的動作。
 *
 *   cd packages/server && npx tsx scripts/knights/rsi/replayFidelity.ts --out DIR/replay.json [--games 400] [--workers 2] [--swap 全體模型.json]
 *
 * --swap：AI騎士 改用另一份全體模型（v5 這種「只換模型」的變體）；沒給 → 照這份程式的預設（`KNIGHT_MODEL` 照常有效）。
 *
 * 入選玩家同 `fidelityExtract.ts`（`styleKnights.ts` 的 `selectPlayers`），只取依日期排在後 30% 的局（同 time = 1），
 * 再照局號雜湊取前 --games 局（固定的樣本：同一份資料 → 同樣的局，兩份程式可以成對比較）。
 * 每個座位用那位玩家的 AI騎士 profile（`community-bots/_knights/<id>/profile.json`）建 `KnightAgent`，逐點比：
 *   派隊（評估範圍：第 3 局起的每一次 ＋ 第 1、2 局的第 5 次；完全一樣）、投票（非強制局）、湖中對象、刺殺（只有三藍局）。
 * 每人那一層是用全部的局擬合的（含這些局），所以絕對數字偏高；只拿來比兩份程式／模型的差（成對）。
 * 輸出：每一局每一格的 [點數, 一樣的點數]（局號是資料庫的匿名編號，沒有玩家名字）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { withSeededRandom } from '../../../src/ai/benchmark/agreement';
import { replayGameFromDataset } from '../../../src/ai/benchmark/datasetReplay';
import { campOf, type ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';
import { buildReplayObservation, seatId, seatOfId, validLakeTargetSeats } from '../../../src/ai/benchmark/replayObservation';
import type { HeuristicAgent } from '../../../src/ai/HeuristicAgent';
import { resolveProfileTuning, validateProfile, type ArenaSide, type BotProfile } from '../../../src/arena/profile';
import { knightFolderId } from '../../../src/arena/styleKnights';
import { KnightAgent, buildKnightAgent, knightLayerOf } from '../../../src/arena/knightAgent';
import type { Model4 } from '../../../src/arena/imitation4';
import { teamInScope } from '../../../src/arena/fidelityV3';
import { parseArgs as parseV1Args, selectPlayers, type Dataset } from '../../styleKnights';
import { defaultWorkers, runSharded } from '../../arena/shard';

const SERVER = path.resolve(__dirname, '..', '..', '..');
const REPO = path.resolve(SERVER, '..', '..');
const KNIGHTS_DIR = path.join(REPO, 'community-bots', '_knights');

const argv = process.argv.slice(2);
const arg = (name: string, dflt?: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; };

export type Counts = Record<string, [number, number]>;
export interface ReplayRun { games: number; seats: number; knightModel: string; swap: string | null; perGame: Record<string, Counts> }

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) { h ^= input.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

interface Job { g: string; s: number; p: number }

function loadJobs(dataset: string, nGames: number): { jobs: Job[]; profiles: Array<BotProfile | null>; ds: Dataset } {
  const ds = JSON.parse(fs.readFileSync(dataset, 'utf8')) as Dataset;
  const v1 = parseV1Args(['--dataset', dataset]);
  const { selected, jobs: v1Jobs } = selectPlayers(v1, ds);
  const iId = ds.fields.indexOf('id');
  const iDate = ds.fields.indexOf('date');
  const order = new Map(ds.games.map((r, i) => [String(r[iId]), i]));
  const dateOf = new Map(ds.games.map((r) => [String(r[iId]), String(r[iDate] ?? '')]));
  const gameIds = [...new Set(v1Jobs.map(([g]) => g))].sort((x, y) => (dateOf.get(x) ?? '').localeCompare(dateOf.get(y) ?? '') || order.get(x)! - order.get(y)!);
  const test = gameIds.slice(Math.floor(gameIds.length * 0.7));
  const sample = new Set([...test].sort((a, b) => fnv1a(`rsi-replay|${a}`) - fnv1a(`rsi-replay|${b}`) || a.localeCompare(b)).slice(0, nGames));
  const profiles = selected.map((p) => {
    const file = path.join(KNIGHTS_DIR, knightFolderId(p.id, 1), 'profile.json');
    if (!fs.existsSync(file)) return null;
    const v = validateProfile(JSON.parse(fs.readFileSync(file, 'utf8')) as unknown, knightFolderId(p.id, 1), { house: true });
    return v.ok ? v.profile! : null;
  });
  const jobs = v1Jobs.filter(([g, , p]) => sample.has(g) && profiles[p]).map(([g, s, p]) => ({ g, s, p }));
  return { jobs, profiles, ds };
}

function scoreSeat(game: ReplayGame, seat: number, agent: HeuristicAgent, c: Counts): void {
  const role = game.seatRoles[seat - 1];
  const me = seatId(seat);
  const add = (cell: string, hit: boolean): void => { const v = c[cell] ?? [0, 0]; v[0]++; if (hit) v[1]++; c[cell] = v; };
  const seeded = <T>(key: string, fn: () => T): T => withSeededRandom(`${game.id}|${seat}|${key}`, fn);
  agent.onGameStart(buildReplayObservation(game, seat, { kind: 'team_select', proposal: 0 }));
  const eq = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && [...a].sort((x, y) => x - y).join(',') === [...b].sort((x, y) => x - y).join(',');
  let idx = 0;
  for (const quest of game.quests) {
    for (; idx < game.proposals.length && game.proposals[idx].round === quest.round; idx++) {
      const p = game.proposals[idx];
      const pi = idx;
      if (p.leaderSeat === seat && teamInScope({ r: quest.round, a: p.attempt })) {
        const a = seeded(`team-${pi}`, () => agent.act(buildReplayObservation(game, seat, { kind: 'team_select', proposal: pi })));
        if (a.type === 'team_select' && a.teamIds.length === p.teamSeats.length) { add('team.top1', eq(a.teamIds.map(seatOfId), p.teamSeats)); }
      }
      if (!p.forced && p.votesReliable) {
        const a = seeded(`vote-${pi}`, () => agent.act(buildReplayObservation(game, seat, { kind: 'team_vote', proposal: pi })));
        if (a.type === 'team_vote') {
          const hit = a.vote === !!p.votes[seat - 1];
          add('vote', hit);
          add(`vote.${campOf(role) === 'good' ? 'blue' : 'red'}`, hit);
        }
      }
    }
    const li = game.lakes.findIndex((l) => l.round === quest.round);
    if (li >= 0 && game.lakeChainValid && game.lakes[li].holderSeat === seat) {
      const valid = validLakeTargetSeats(game, li).map(seatId);
      const human = seatId(game.lakes[li].targetSeat);
      if (valid.includes(human)) {
        const t = seeded(`lake-${li}`, () => agent.pickLakeTarget(buildReplayObservation(game, seat, { kind: 'lake', lake: li }), valid));
        add('lake.top1', t === human);
      }
    }
  }
  const threeBlue = game.quests.filter((q) => !q.failed).length >= 3;
  if (role === 'assassin' && game.assassinTargetSeat !== undefined && threeBlue) {
    const a = seeded('assassinate', () => agent.act(buildReplayObservation(game, seat, { kind: 'assassination' })));
    if (a.type === 'assassinate') add('assassin', a.targetId === seatId(game.assassinTargetSeat));
  }
}

async function main(): Promise<void> {
  const dataset = arg('--dataset', path.join(SERVER, 'games_cache.json'))!;
  const nGames = Number(arg('--games', '400'));
  const workers = Number(arg('--workers', String(defaultWorkers())));
  const out = arg('--out');
  const swapPath = arg('--swap');
  const swap = swapPath ? JSON.parse(fs.readFileSync(swapPath, 'utf8')) as Model4 : null;
  const { jobs, profiles, ds } = loadJobs(dataset, nGames);
  const iId = ds.fields.indexOf('id');
  const rowOf = new Map(ds.games.map((r) => [String(r[iId]), r]));
  const cache = new Map<string, ReplayGame | null>();
  const results = await runSharded(jobs.length, async (j): Promise<[string, Counts]> => {
    const job = jobs[j];
    let game = cache.get(job.g);
    if (game === undefined) {
      const res = replayGameFromDataset(rowOf.get(job.g)!, ds);
      game = res.ok ? res.value.game : null;
      if (cache.size > 200) cache.clear();
      cache.set(job.g, game);
    }
    const c: Counts = {};
    if (!game) return [job.g, c];
    const role = game.seatRoles[job.s - 1];
    const side = campOf(role) as ArenaSide;
    const prof = profiles[job.p];
    const agent = buildKnightAgent(seatId(job.s), resolveProfileTuning(prof, role, side), knightLayerOf(prof), prof?.residualOff);
    if (swap && agent instanceof KnightAgent) (agent.residualPolicy as unknown as { model: Model4 }).model = swap;
    scoreSeat(game, job.s, agent, c);
    return [job.g, c];
  }, workers, 'rsi-replay');
  const perGame: Record<string, Counts> = {};
  for (const [g, c] of results) {
    const m = perGame[g] ?? (perGame[g] = {});
    for (const [k, [n, h]] of Object.entries(c)) { const v = m[k] ?? [0, 0]; v[0] += n; v[1] += h; m[k] = v; }
  }
  const run: ReplayRun = { games: Object.keys(perGame).length, seats: jobs.length, knightModel: (process.env.KNIGHT_MODEL ?? '').trim() || 'default', swap: swapPath ? path.basename(swapPath) : null, perGame };
  if (!out) throw new Error('--out FILE is required');
  fs.writeFileSync(out, JSON.stringify(run));
  const tot: Counts = {};
  for (const c of Object.values(perGame)) for (const [k, [n, h]] of Object.entries(c)) { const v = tot[k] ?? [0, 0]; v[0] += n; v[1] += h; tot[k] = v; }
  console.log(JSON.stringify({ games: run.games, seats: run.seats, rate: Object.fromEntries(Object.entries(tot).map(([k, [n, h]]) => [k, `${(h / n * 100).toFixed(1)}% of ${n}`])) }));
}

void main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
