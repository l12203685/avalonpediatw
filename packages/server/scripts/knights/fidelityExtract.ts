/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * AI騎士 像不像（v3），第 1 步：重播每位玩家真實牌局的每一個決策點，抽 v3 特徵（v2 的欄是前綴）。
 * 第 2 步（擬合、逐動作評估）在 `scripts/knights/fidelityFit.ts`；每天的評估 `scripts/knights/fidelityDaily.ts`。
 *
 *   cd packages/server && npx tsx scripts/knights/fidelityExtract.ts --out /repo 外的資料夾 [--workers 2] [--only 玩家ID]
 *
 * 入選玩家同 v1／v2（`scripts/styleKnights.ts` 的 `selectPlayers`）。每個座位同一套重播（只給那個座位當時知道的東西），兩隻引擎：
 *   D = 百科AI 本身；K = 那位玩家 AI騎士 的引擎（開關，`community-bots/_knights/<id>/profile.json`；沒有就 = D）。
 * 每個決策點記：真人／D／K 的選擇、v3 特徵（`src/arena/imitation.ts`，`eng` = K 的決定）、硬規則的資訊
 * （藍方派隊：哪些候選隊會被藍方硬規則擋下；藍方投票：贊成會不會被引擎閘門擋下；紅方任務牌：是不是照引擎的局面）。
 *
 * 切分（寫在每個座位上，第 2 步用）：
 *   time = 整個資料庫依日期排的前 70% 的局擬合、後 30% 測試（同一局所有座位在同一邊，不會一局的別的座位漏進擬合）；
 *   fold = 依局號雜湊分 5 份（每天的「沒看過的局」評估用，同一局所有座位在同一份）。
 *
 * 輸出（私人，含玩家 ID，不可以在 repo 裡）：DIR/extract3.json = { players, jobs, records, cutoff }。
 */
import * as fs from 'fs';
import * as path from 'path';
import { AVALON_CONFIG } from '@avalon/shared';
import { fork } from 'child_process';
import { HeuristicAgent } from '../../src/ai/HeuristicAgent';
import type { AgentTuning } from '../../src/ai/AgentTuning';
import type { AgentAction, PlayerObservation } from '../../src/ai/types';
import { pinnedQuestCard, withSeededRandom } from '../../src/ai/benchmark/agreement';
import { replayGameFromDataset } from '../../src/ai/benchmark/datasetReplay';
import { campOf, type ReplayGame } from '../../src/ai/benchmark/sheetsReplay';
import { buildReplayObservation, seatId, seatOfId, validLakeTargetSeats } from '../../src/ai/benchmark/replayObservation';
import { isInside } from '../../src/ai/benchmark/playerAgreement';
import { resolveProfileTuning, validateProfile, type ArenaSide, type BotProfile } from '../../src/arena/profile';
import { knightFolderId } from '../../src/arena/styleKnights';
import { claimFeatures3, combosOf, pickCandidates3, questCardForced, questFeatures3, teamSpot3, voteFeatures3 } from '../../src/arena/imitation';
import { blueTeamBreach, blueVoteBlocked } from '../../src/arena/knightAgent';
import { matesOnTeam, pairFeatures, seatExtra4, teamSpot4, voteExtra4 } from '../../src/arena/imitation4Features';
import type { Job3, Meta3, PairRec4, Rec3 } from '../../src/arena/fidelityV3';
import { parseArgs as parseV1Args, selectPlayers, type Dataset } from '../styleKnights';

const SERVER = path.resolve(__dirname, '..', '..');
const REPO = path.resolve(SERVER, '..', '..');
const KNIGHTS_DIR = path.join(REPO, 'community-bots', '_knights');

interface Args { out?: string; workers: number; only: string[]; dataset: string; shard?: [number, number]; jobs?: string; shardOut?: string; profiles?: string; timeCut: number }

function parseArgs(argv: string[]): Args {
  const a: Args = { workers: 2, only: [], dataset: path.join(SERVER, 'games_cache.json'), timeCut: 0.7 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = (): string => { const v = argv[++i]; if (v === undefined) throw new Error(`${k} needs a value`); return v; };
    switch (k) {
      case '--out': a.out = path.resolve(next()); break;
      case '--workers': a.workers = Math.max(1, Number.parseInt(next(), 10)); break;
      case '--only': a.only.push(next()); break;
      case '--dataset': a.dataset = path.resolve(next()); break;
      case '--time-cut': a.timeCut = Number(next()); break;
      case '--shard': { const [x, n] = next().split('/').map((v) => Number.parseInt(v, 10)); a.shard = [x, n]; break; }
      case '--jobs': a.jobs = next(); break;
      case '--shard-out': a.shardOut = next(); break;
      case '--profiles': a.profiles = next(); break;
      case '--help': case '-h': console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]); process.exit(0); break;
      default: throw new Error(`unknown argument ${k}`);
    }
  }
  return a;
}

const loadJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, 'utf8')) as T;
const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const r3v = (v: number[]): number[] => v.map(r3);
const r3m = (m: readonly (readonly number[])[]): number[][] => m.map((row) => row.map(r3));
const seatsOf = (ids: readonly string[]): number[] => ids.map(seatOfId).sort((a, b) => a - b);

export function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) { h ^= input.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

export const foldOf = (gameId: string): number => fnv1a(`knight-fidelity-v3|${gameId}`) % 5;

function extractSeat(game: ReplayGame, seat: number, j: number, tunD: AgentTuning, tunK: AgentTuning, out: Array<Rec3 | PairRec4>): void {
  const role = game.seatRoles[seat - 1];
  const side = campOf(role);
  const me = seatId(seat);
  const seedOf = (key: string): string => `${game.id}|${seat}|${key}`;
  const agentD = new HeuristicAgent(me, undefined, undefined, tunD);
  const agentK = new HeuristicAgent(me, undefined, undefined, tunK);
  agentD.onGameStart(buildReplayObservation(game, seat, { kind: 'team_select', proposal: 0 }));
  agentK.onGameStart(buildReplayObservation(game, seat, { kind: 'team_select', proposal: 0 }));
  const both = (mk: () => PlayerObservation, key: string): { d: AgentAction; k: AgentAction; obs: PlayerObservation } => {
    const d = withSeededRandom(seedOf(key), () => agentD.act(mk()));
    const obs = mk();
    const k = withSeededRandom(seedOf(key), () => agentK.act(obs));
    return { d, k, obs };
  };
  const evilSeat = (s: number): boolean => campOf(game.seatRoles[s - 1]) === 'evil';

  let proposalIdx = 0;
  for (const quest of game.quests) {
    const round = quest.round;
    const before = game.quests.filter((q) => q.round < round);
    const rf = before.filter((q) => q.failed).length;
    const bw = before.length - rf;
    for (; proposalIdx < game.proposals.length && game.proposals[proposalIdx].round === round; proposalIdx++) {
      const p = game.proposals[proposalIdx];
      const idx = proposalIdx;
      if (p.leaderSeat === seat) {
        const { d, k, obs } = both(() => buildReplayObservation(game, seat, { kind: 'team_select', proposal: idx }), `team-${idx}`);
        const kTeam = k.type === 'team_select' ? k.teamIds : [];
        const spot = teamSpot3(obs, kTeam, tunK);
        if (spot.k === p.teamSeats.length && kTeam.length === spot.k) {
          const s4 = teamSpot4(obs);
          // 藍方硬規則：哪些候選隊會被擋下（引擎自己的隊一定可以）。
          let bm: number[] | undefined;
          if ((obs.seatTeam ?? obs.myTeam) === 'good') {
            const engKey = [...kTeam].sort().join(',');
            bm = [];
            combosOf(spot.n, spot.k).forEach((c, ci) => {
              const team = c.map((i) => obs.allPlayerIds[i]);
              if ([...team].sort().join(',') !== engKey && blueTeamBreach(tunK, obs, team, kTeam)) bm!.push(ci);
            });
          }
          out.push({
            t: 'T', j, p: idx, r: round, a: p.attempt, rf, bw,
            h: [...p.teamSeats].sort((x, y) => x - y), d: d.type === 'team_select' ? seatsOf(d.teamIds) : [], k: seatsOf(kTeam),
            S: r3m(spot.S), sz: spot.k, pp: spot.prev.map((i) => i + 1), lm: spot.last.map((i) => i + 1), ml: spot.myLast.map((i) => i + 1),
            pf: spot.pairFail.map((x) => [...x]), ps: spot.pairSucc.map((x) => [...x]), ...(bm ? { bm } : {}),
            S4: s4.S4, lms: s4.lmSucc, rej: s4.rej, ru: s4.ru, ls: s4.ls,
          });
        }
      }
      if (!p.forced && p.votesReliable) {
        const { d, k, obs } = both(() => buildReplayObservation(game, seat, { kind: 'team_vote', proposal: idx }), `vote-${idx}`);
        const onTeam = p.teamSeats.includes(seat);
        const kVote = k.type === 'team_vote' ? k.vote : onTeam;
        out.push({
          t: 'V', j, p: idx, r: round, a: p.attempt, rf, bw,
          h: p.votes[seat - 1] ? 1 : 0, d: (d.type === 'team_vote' ? d.vote : onTeam) ? 1 : 0, k: kVote ? 1 : 0,
          x: r3v(voteFeatures3(obs, kVote, tunK)), on: onTeam ? 1 : 0, ld: p.leaderSeat === seat ? 1 : 0,
          tr: p.teamSeats.some(evilSeat) ? 1 : 0, to: p.teamSeats.some((s) => s !== seat && evilSeat(s)) ? 1 : 0,
          team: [...p.teamSeats].sort((x, y) => x - y), vb: blueVoteBlocked(tunK, obs, kVote) ? 1 : 0, x4: voteExtra4(obs),
        });
      }
    }
    const pinned = pinnedQuestCard(game, round, seat);
    if (pinned !== null && side === 'evil') {
      const { d, k, obs } = both(() => buildReplayObservation(game, seat, { kind: 'quest_vote', round }), `quest-${round}`);
      const kCard = k.type === 'quest_vote' ? k.vote : 'success';
      const seen = obs.proposedTeam.filter((id) => id !== me && obs.knownEvils.includes(id)).length;
      out.push({
        t: 'Q', j, r: round, rf, bw, h: pinned === 'fail' ? 1 : 0, d: d.type === 'quest_vote' && d.vote === 'fail' ? 1 : 0, k: kCard === 'fail' ? 1 : 0,
        x: r3v(questFeatures3(obs, kCard)), seen, sz: quest.teamSeats.length, qf: questCardForced(obs) ? 1 : 0,
      });
    }
    // 兩個（以上）相認紅同隊（站長的決定 1b）：整隊的失敗張數（不管每張是誰出的都看得到），任務層級一筆。
    if (side === 'evil' && quest.teamSeats.includes(seat)) {
      const obs = buildReplayObservation(game, seat, { kind: 'quest_vote', round });
      const mates = matesOnTeam(obs);
      if (mates.length > 0) {
        const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
        const kCard = withSeededRandom(seedOf(`quest-${round}`), () => agentK.act(obs));
        const mateCards = mates.map((id) => {
          const ms = seatOfId(id);
          const ag = new HeuristicAgent(id, undefined, undefined, resolveProfileTuning(null, game.seatRoles[ms - 1], 'evil'));
          ag.onGameStart(buildReplayObservation(game, ms, { kind: 'team_select', proposal: 0 }));
          const a = withSeededRandom(`${game.id}|${ms}|quest-${round}`, () => ag.act(buildReplayObservation(game, ms, { kind: 'quest_vote', round })));
          return a.type === 'quest_vote' && a.vote === 'fail' ? 1 : 0;
        });
        out.push({
          t: 'P', j, r: round, rf, bw, fc: quest.failCount, nr: quest.teamSeats.filter(evilSeat).length, kn: 1 + mates.length, need,
          x: pairFeatures(obs, need), kc: kCard.type === 'quest_vote' && kCard.vote === 'fail' ? 1 : 0, mc: mateCards,
          pin: pinned === null ? -1 : pinned === 'fail' ? 1 : 0,
        });
      }
    }
    const lakeIdx = game.lakes.findIndex((l) => l.round === round);
    if (lakeIdx >= 0 && game.lakeChainValid && game.lakes[lakeIdx].holderSeat === seat) {
      const lake = game.lakes[lakeIdx];
      const valid = validLakeTargetSeats(game, lakeIdx).map(seatId);
      const human = seatId(lake.targetSeat);
      const mk = (): PlayerObservation => buildReplayObservation(game, seat, { kind: 'lake', lake: lakeIdx });
      const dT = withSeededRandom(seedOf(`lake-${lakeIdx}`), () => agentD.pickLakeTarget(mk(), valid));
      const obs = mk();
      const kT = withSeededRandom(seedOf(`lake-${lakeIdx}`), () => agentK.pickLakeTarget(obs, valid));
      if (valid.includes(human)) {
        const c = pickCandidates3(obs, valid, kT, tunK);
        out.push({
          t: 'L', j, r: round, rf, bw, h: lake.targetSeat, d: seatOfId(dT), k: seatOfId(kT),
          c: c.ids.map(seatOfId), X: r3m(c.X), hc: campOf(game.seatRoles[lake.targetSeat - 1]) === 'evil' ? 1 : 0,
          X4: ((): number[][] => { const S4 = seatExtra4(obs); return c.ids.map((id) => S4[obs.allPlayerIds.indexOf(id)]); })(),
        });
      }
      if (lake.claim !== null) {
        const truth = campOf(game.seatRoles[lake.targetSeat - 1]);
        const dC = withSeededRandom(seedOf(`claim-${lakeIdx}`), () => agentD.declareLake(mk(), human, truth));
        const obsC = mk();
        const kC = withSeededRandom(seedOf(`claim-${lakeIdx}`), () => agentK.declareLake(obsC, human, truth));
        const enc = (c: 'good' | 'evil' | null): number => (c === null ? -1 : c === 'evil' ? 1 : 0);
        out.push({
          t: 'C', j, r: round, rf, bw, h: lake.claim === 'evil' ? 1 : 0, d: enc(dC), k: enc(kC),
          x: r3v(claimFeatures3(obsC, human, truth, kC, tunK)), te: truth === 'evil' ? 1 : 0,
          ally: obsC.knownEvils.includes(human) ? 1 : 0, tg: lake.targetSeat,
        });
      }
    }
  }
  // 刺殺只評三藍局（站長 2026-12-01：「刺殺對象也可以只評估三藍局 (本來就只需要評估三藍局)」）。牌譜解析（sheetsReplay.ts）本來就只有
  // 三藍的局才有刺殺對象；這裡再明寫一次，資料格式以後變了也不會混進別的局。
  const threeBlue = game.quests.filter((q) => !q.failed).length >= 3;
  if (role === 'assassin' && game.assassinTargetSeat !== undefined && threeBlue) {
    const { d, k, obs } = both(() => buildReplayObservation(game, seat, { kind: 'assassination' }), 'assassinate');
    const kT = k.type === 'assassinate' ? k.targetId : '';
    const evil = new Set([...(obs.allEvilIds ?? []), ...obs.knownEvils, me]);
    const cands = obs.allPlayerIds.filter((id) => !evil.has(id));
    if (cands.includes(seatId(game.assassinTargetSeat)) && kT) {
      const c = pickCandidates3(obs, cands, kT, tunK);
      out.push({
        t: 'A', j, r: game.quests.length, rf: 0, bw: 0, h: game.assassinTargetSeat, d: d.type === 'assassinate' ? seatOfId(d.targetId) : 0, k: seatOfId(kT),
        c: c.ids.map(seatOfId), X: r3m(c.X), m: game.seatRoles.indexOf('merlin') + 1,
      });
    }
  }
}

function seatMeta(game: ReplayGame, seat: number, j: number): Meta3 {
  const role = game.seatRoles[seat - 1];
  const obs = buildReplayObservation(game, seat, { kind: 'team_select', proposal: 0 });
  return {
    t: 'M', j, role, thumbs: (obs.knownWizards ?? []).map(seatOfId).sort((a, b) => a - b),
    merlin: game.seatRoles.indexOf('merlin') + 1, morgana: game.seatRoles.indexOf('morgana') + 1,
    killed: game.assassinTargetSeat ?? 0, winner: game.winner,
  };
}

function runShard(a: Args): void {
  const ds = loadJson<Dataset>(a.dataset);
  const jobs = loadJson<Job3[]>(a.jobs!);
  const profiles = loadJson<Record<string, BotProfile | null>>(a.profiles!);
  const [k, n] = a.shard!;
  const iId = ds.fields.indexOf('id');
  const rowOf = new Map(ds.games.map((r) => [String(r[iId]), r]));
  const games = new Map<string, ReplayGame>();
  const out: Array<Rec3 | Meta3 | PairRec4> = [];
  const started = Date.now();
  for (let j = k; j < jobs.length; j += n) {
    const job = jobs[j];
    let game = games.get(job.g);
    if (!game) {
      const res = replayGameFromDataset(rowOf.get(job.g)!, ds);
      if (!res.ok) continue;
      game = res.value.game;
      if (games.size > 400) games.clear();
      games.set(job.g, game);
    }
    const role = game.seatRoles[job.s - 1];
    const side = campOf(role) as ArenaSide;
    const tunD = resolveProfileTuning(null, role, side);
    const tunK = resolveProfileTuning(profiles[String(job.p)] ?? null, role, side);
    out.push(seatMeta(game, job.s, j));
    const recs: Array<Rec3 | PairRec4> = [];
    extractSeat(game, job.s, j, tunD, tunK, recs);
    for (const r of recs) out.push(r);
    if (k === 0 && j % (n * 250) === 0) console.error(`  shard 0: job ${j}/${jobs.length} (${((Date.now() - started) / 1000).toFixed(0)}s)`);
  }
  fs.writeFileSync(a.shardOut!, JSON.stringify(out));
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  if (a.shard) { runShard(a); return; }
  if (!a.out) throw new Error('--out DIR is required (outside the repo)');
  if (isInside(a.out, REPO)) throw new Error(`--out must be outside the repo (${REPO})`);
  fs.mkdirSync(a.out, { recursive: true });
  const ds = loadJson<Dataset>(a.dataset);
  const v1 = parseV1Args(['--dataset', a.dataset]);
  const { selected, jobs: v1Jobs } = selectPlayers(v1, ds);
  const iId = ds.fields.indexOf('id');
  const iDate = ds.fields.indexOf('date');
  const order = new Map(ds.games.map((r, i) => [String(r[iId]), i]));
  const dateOf = new Map(ds.games.map((r) => [String(r[iId]), String(r[iDate] ?? '')]));

  const profiles: Record<string, BotProfile | null> = {};
  selected.forEach((p, pi) => {
    const file = path.join(KNIGHTS_DIR, knightFolderId(p.id, 1), 'profile.json');
    if (!fs.existsSync(file)) { profiles[String(pi)] = null; return; }
    const v = validateProfile(loadJson<unknown>(file), knightFolderId(p.id, 1), { house: true });
    profiles[String(pi)] = v.ok ? v.profile! : null;
  });

  // 時間切分：所有入選座位的局依（日期、資料庫順序）排，前 timeCut 的局擬合、之後測試；同一局一定在同一邊。
  const gameIds = [...new Set(v1Jobs.map(([g]) => g))].sort((x, y) => (dateOf.get(x) ?? '').localeCompare(dateOf.get(y) ?? '') || order.get(x)! - order.get(y)!);
  const cutIdx = Math.floor(gameIds.length * a.timeCut);
  const testGames = new Set(gameIds.slice(cutIdx));
  const cutoff = { firstTestGame: gameIds[cutIdx] ?? null, firstTestDate: dateOf.get(gameIds[cutIdx] ?? '') ?? null, games: gameIds.length, testGames: testGames.size };
  const only = new Set(a.only);
  let jobs: Job3[] = v1Jobs.map(([g, s, p]) => ({ g, s, p, date: dateOf.get(g) ?? '', ord: order.get(g)!, time: testGames.has(g) ? 1 : 0, fold: foldOf(g) }));
  if (only.size) jobs = jobs.filter((j) => only.has(selected[j.p].id));

  const dir = fs.mkdtempSync(path.join(a.out, 'extract3-'));
  const jobsFile = path.join(dir, 'jobs.json');
  const profFile = path.join(dir, 'profiles.json');
  fs.writeFileSync(jobsFile, JSON.stringify(jobs));
  fs.writeFileSync(profFile, JSON.stringify(profiles));
  const started = Date.now();
  console.error(`players ${selected.length} (knight profiles ${Object.values(profiles).filter(Boolean).length}); seats ${jobs.length}; time cut at ${cutoff.firstTestDate}`);
  await Promise.all(Array.from({ length: a.workers }, (_, k) => new Promise<void>((resolve, reject) => {
    const child = fork(process.argv[1], ['--dataset', a.dataset, '--jobs', jobsFile, '--profiles', profFile, '--shard', `${k}/${a.workers}`, '--shard-out', path.join(dir, `s${k}.json`)], {
      execArgv: process.execArgv, stdio: 'inherit',
    });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`shard ${k} exited ${code}`))));
  })));
  const records: Array<Rec3 | Meta3 | PairRec4> = [];
  for (let k = 0; k < a.workers; k++) for (const r of loadJson<Array<Rec3 | Meta3 | PairRec4>>(path.join(dir, `s${k}.json`))) records.push(r);
  console.error(`extract: ${jobs.length} seats → ${records.length} records in ${((Date.now() - started) / 1000).toFixed(0)}s`);
  const players = selected.map((p, pi) => ({ id: p.id, games: p.games, strong: p.strong.length > 0, knight: profiles[String(pi)] !== null }));
  fs.writeFileSync(path.join(a.out, 'extract3.json'), JSON.stringify({ players, jobs, records, cutoff }));
  fs.rmSync(dir, { recursive: true, force: true });
}

if (require.main === module) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
