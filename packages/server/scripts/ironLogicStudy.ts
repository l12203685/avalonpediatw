/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 鐵邏輯（`src/ai/IronRead.ts`、`docs/ai/iron_logic_full.md`；站長 2026-12-05「從任意第三方去讀每個人的主觀視角，也必須成立」）的量測：
 *
 *   cd packages/server && npx tsx scripts/ironLogicStudy.ts --part human [--json out.json] [--private exceptions.tsv]
 *   cd packages/server && npx tsx scripts/ironLogicStudy.ts --part replay --games 150 [--json out.json]
 *   cd packages/server && npx tsx scripts/ironLogicStudy.ts --part selfplay --games 400 --seed 9101 [--json out.json]
 *
 * human    真人局（games_cache.json 嚴格重播、10 人局、不含網站標成壞局／事故的局）：每一個動作（提議、可靠的贊成票、湖）照時間順序讀，
 *          每條規則的違反率（分真人三層：開打前 PR ≥ 80 前 20%、20–80 中 60%、< 20 後 20%），與讀法的命中率（被判鐵紅的人真的是紅的比例）。
 *          不是 100% 的例外局面寫到 `--private`（局號、第幾局、規則；沒有名字），不進 repo。
 * replay   同一批真人局的前 N 局，每個決策點讓百科AI（正式預設、AuditAgent = 正式的決策路徑）替那個座位決定，檢查它的動作有沒有違反。
 * selfplay 百科AI 自我對打（10 人局、固定種子）：每個動作檢查，加上紅方勝率（95% 信賴區間）。
 * 只輸出彙總；不輸出名字。
 */
import * as fs from 'fs';
import * as path from 'path';
import type { Role } from '@avalon/shared';
import { replayGamesFromDataset, type DatasetHeader, type DatasetTuple } from '../src/ai/benchmark/datasetReplay';
import { buildReplayObservation, seatId, toVoteRecord, toQuestRecord, validLakeTargetSeats, type DecisionPoint } from '../src/ai/benchmark/replayObservation';
import { campOf, type ReplayGame } from '../src/ai/benchmark/sheetsReplay';
import { getDefaultAgentTuning } from '../src/ai/AgentTuning';
import { AuditAgent, type DecisionRecord } from '../src/ai/invariants/AuditAgent';
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { seededRandom } from '../src/ai/benchmark/agreement';
import { ironRead, ironViewNow, endorsedThisRound, type IronHistory } from '../src/ai/IronRead';
import { bindingRules, ironAnyCompliantTeam, ironExemption } from '../src/ai/IronGate';
import type { PlayerObservation, VoteRecord } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

type Acc = Record<string, number>;
const inc = (a: Acc, k: string, n = 1): void => { a[k] = (a[k] ?? 0) + n; };

function loadGames(): Array<{ game: ReplayGame; prs: number[] | null }> {
  const root = path.resolve(__dirname, '..');
  const dataset = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8')) as DatasetHeader & { games: readonly DatasetTuple[] };
  return replayGamesFromDataset(dataset).games
    .filter((g) => g.game.playerCount === 10 && !g.noteTags.some((t) => t === 'flag:badGame' || t === 'flag:incident'))
    .map((g) => ({ game: g.game, prs: g.prs }));
}

/** 重建的票不可靠時，那一次提議的贊成票都不算（讀法只看贊成）。 */
function cleanVote(game: ReplayGame, i: number): VoteRecord {
  const p = game.proposals[i];
  const v = toVoteRecord(game, p);
  if (!p.forced && !p.votesReliable) return { ...v, votes: Object.fromEntries(Object.keys(v.votes).map((k) => [k, false])) };
  return v;
}

function historyOf(game: ReplayGame): IronHistory {
  return {
    allPlayerIds: Array.from({ length: game.playerCount }, (_, i) => seatId(i + 1)),
    playerCount: game.playerCount,
    voteHistory: game.proposals.map((_, i) => cleanVote(game, i)),
    questHistory: game.quests.map(toQuestRecord),
    lakeHistory: game.lakes.map((l) => ({ round: l.round, holderId: seatId(l.holderSeat), targetId: seatId(l.targetSeat), declaredClaim: l.claim ?? 'none' })),
  };
}

const tierOf = (pr: number | undefined): string => (pr === undefined ? 'unknown' : pr >= 80 ? 'top20' : pr < 20 ? 'bottom20' : 'mid60');

// ── human ───────────────────────────────────────────────────────

function partHuman(): unknown {
  const games = loadGames();
  const decisions: Acc = {};
  const viol: Acc = {};
  const violRed: Acc = {};
  const reads: Acc = {};
  const readsRed: Acc = {};
  const finalRed: Acc = {};
  const conflicts: Acc = {};
  const exceptions: string[] = ['game\tround\tattempt\tkind\trule\trules\trole\tstatus\tcascade'];
  for (const { game, prs } of games) {
    const h = historyOf(game);
    const r = ironRead(h, { conventions: argv.includes('--conventions') });
    const roleOf = (id: string): Role => game.seatRoles[Number(id.replace(/\D/g, '')) - 1];
    const red = (id: string): boolean => campOf(roleOf(id)) === 'evil';
    const tier = (id: string): string => tierOf(prs?.[Number(id.replace(/\D/g, '')) - 1]);
    // 決策數（分母）：提議、可靠的非強制提議的每一張票、湖
    const cmp = (id: string): string => (red(id) ? 'red' : 'blue');
    const dec = (kind: string, id: string): void => {
      for (const k of [`${kind}|${tier(id)}`, `${kind}|all`, `${kind}|${tier(id)}|${cmp(id)}`, `${kind}|all|${cmp(id)}`]) inc(decisions, k);
    };
    game.proposals.forEach((p, i) => {
      dec('propose', seatId(p.leaderSeat));
      if (p.forced || !p.votesReliable) return;
      const v = cleanVote(game, i);
      for (const id of Object.keys(v.votes)) dec('vote', id);
    });
    for (const l of game.lakes) dec('lake', seatId(l.holderSeat));
    for (const v of r.violations) {
      if (v.status === 'exposed') continue;
      // 分層（陣營＋前 20／中 60／後 20）：每個決定只算一次（第一條規則）；紅方只算會被讀成鐵紅的（不算只當閘門）
      const kindOf = v.kind;
      if (!red(v.seat) || v.status !== 'gate') {
        for (const k of [`dec:${kindOf}|${tier(v.seat)}|${cmp(v.seat)}`, `dec:${kindOf}|all|${cmp(v.seat)}`, `rule:${v.rule}|${tier(v.seat)}|${cmp(v.seat)}`]) inc(viol, k);
      }
      for (const k of [`${v.rule}|${tier(v.seat)}`, `${v.rule}|all`]) { inc(viol, k); if (red(v.seat)) inc(violRed, k); }
      for (const rule of v.rules) { inc(viol, `any:${rule}|all`); if (red(v.seat)) inc(violRed, `any:${rule}|all`); }
      if (v.status === 'applied' || v.status === 'gate') {
        const s = v.status === 'gate' ? 'gate' : 'read';
        inc(reads, `${s}|${v.rule}`); if (red(v.seat)) inc(readsRed, `${s}|${v.rule}`);
        inc(reads, `${s}|all`); if (red(v.seat)) inc(readsRed, `${s}|all`);
        inc(reads, `${s}|${v.rule}|R${v.round}`); if (red(v.seat)) inc(readsRed, `${s}|${v.rule}|R${v.round}`);
        const c = v.cascade ? 'cascade' : 'direct';
        inc(reads, `${s}|${v.rule}|${c}`); if (red(v.seat)) inc(readsRed, `${s}|${v.rule}|${c}`);
        inc(reads, `${s}|all|${c}`); if (red(v.seat)) inc(readsRed, `${s}|all|${c}`);
        if (!red(v.seat)) exceptions.push([game.id, v.round, v.attempt ?? '', v.kind, v.rule, v.rules.join(','), roleOf(v.seat), v.status, v.cascade ? 'cascade' : 'direct'].join('\t'));
      } else if (v.status === 'disputed') inc(conflicts, 'disputed');
    }
    inc(conflicts, 'games');
    if (r.conflicts.length > 0) inc(conflicts, 'gamesWithConflict');
    if (r.l1Empty) inc(conflicts, 'l1Empty');
    for (const [id, st] of Object.entries(r.seats)) {
      if (st.status !== 'red') continue;
      const kind = st.reasons[0]?.kind ?? 'public';
      inc(finalRed, kind); if (red(id)) inc(finalRed, `${kind}|red`);
    }
  }
  const out = { games: games.length, decisions, viol, violRed, reads, readsRed, finalRed, conflicts };
  const priv = arg('--private');
  if (priv) fs.writeFileSync(priv, `${exceptions.join('\n')}\n`);
  return out;
}

// ── bot decision checks ────────────────────────────────────────

interface BotAcc { n: Acc; v: Acc; ex: Acc }
const emptyBot = (): BotAcc => ({ n: {}, v: {}, ex: {} });

function checkRec(rec: DecisionRecord, A: BotAcc, cleanObs?: PlayerObservation): void {
  const obs = cleanObs ?? rec.obs;
  const side = obs.myTeam === 'evil' ? 'red' : 'blue';
  const me = obs.myPlayerId;
  if (rec.kind === 'team_select' && rec.action?.type === 'team_select') {
    const team = rec.action.teamIds;
    const view = ironViewNow(obs);
    inc(A.n, `${side}|propose`);
    const r = { rules: bindingRules(obs, view.teamRules(me, team, endorsedThisRound(obs, me)).rules, team, view) };
    if (r.rules.length === 0) return;
    const ex = ironExemption(obs, team, view);
    if (ex) { inc(A.ex, `${side}|${r.rules[0]}|${ex}`); return; }
    if (!ironAnyCompliantTeam(obs, team.length, team.includes(me), view)) { inc(A.ex, `${side}|${r.rules[0]}|noTeam`); return; }
    inc(A.v, `${side}|${r.rules[0]}`);
    if (side === 'blue') process.stderr.write(`blue team violation ${r.rules.join(',')} R${obs.currentRound} fc${obs.failCount}\n`);
  } else if (rec.kind === 'team_vote' && rec.action?.type === 'team_vote') {
    if ((obs.failCount ?? 0) >= 4) return;
    inc(A.n, `${side}|vote`);
    if (!rec.action.vote) return;
    const team = obs.proposedTeam ?? [];
    const view = ironViewNow(obs);
    const r = { rules: bindingRules(obs, view.voteRules(me, team, endorsedThisRound(obs, me)).rules, team, view) };
    if (r.rules.length === 0) return;
    const ex = ironExemption(obs, team, view);
    if (ex) { inc(A.ex, `${side}|${r.rules[0]}|${ex}`); return; }
    inc(A.v, `${side}|${r.rules[0]}`);
  } else if (rec.kind === 'lake_target' && rec.lakeTarget) {
    inc(A.n, `${side}|lake`);
    const view = ironViewNow(obs);
    const lakes = obs.lakeHistory ?? [];
    const last = lakes[lakes.length - 1];
    const back = !!last && last.declaredClaim === 'evil' && last.targetId === me;
    const r = view.lakeTargetRules(me, rec.lakeTarget, back);
    if (r.length === 0) return;
    const others = (rec.validTargets ?? []).filter((t) => view.lakeTargetRules(me, t, back).length === 0);
    if (others.length === 0) { inc(A.ex, `${side}|${r[0]}|noOtherTarget`); return; }
    if (view.exposed(me)) { inc(A.ex, `${side}|${r[0]}|exposed`); return; }
    inc(A.v, `${side}|${r[0]}`);
  }
}

function cleanObsOf(game: ReplayGame, obs: PlayerObservation): PlayerObservation {
  return { ...obs, voteHistory: obs.voteHistory.map((_, i) => cleanVote(game, i)) };
}

async function partReplay(): Promise<unknown> {
  const n = Number(arg('--games') ?? 150);
  const skip = Number(arg('--skip') ?? 0);
  const games = loadGames().slice(skip, skip + n);
  const tuning = getDefaultAgentTuning();
  const A = emptyBot();
  let k = 0;
  for (const { game } of games) {
    for (let seat = 1; seat <= game.playerCount; seat++) {
      const agent = new AuditAgent(seatId(seat), tuning);
      agent.onGameStart(buildReplayObservation(game, seat, { kind: 'team_select', proposal: 0 }));
      const seed = (key: string): string => `${game.id}|${seat}|${key}`;
      game.proposals.forEach((p, i) => {
        if (p.leaderSeat === seat) {
          const point: DecisionPoint = { kind: 'team_select', proposal: i };
          const obs = buildReplayObservation(game, seat, point);
          checkRec(agent.decideSeeded(obs, seed(`team-${i}`)), A, cleanObsOf(game, obs));
        }
        if (!p.forced) {
          const point: DecisionPoint = { kind: 'team_vote', proposal: i };
          const obs = buildReplayObservation(game, seat, point);
          checkRec(agent.decideSeeded(obs, seed(`vote-${i}`)), A, cleanObsOf(game, obs));
        }
      });
      game.lakes.forEach((l, li) => {
        if (!game.lakeChainValid || l.holderSeat !== seat) return;
        const obs = buildReplayObservation(game, seat, { kind: 'lake', lake: li });
        const valid = validLakeTargetSeats(game, li).map(seatId);
        const rec = agent.pickLakeTargetSeeded(obs, valid, seed(`lake-${li}`));
        rec.validTargets = valid;
        checkRec(rec, A, cleanObsOf(game, obs));
      });
    }
    k++;
    if (k % 25 === 0) console.error(`replay ${k}/${games.length}`);
  }
  return { games: games.length, ...A };
}

async function partSelfplay(): Promise<unknown> {
  const n = Number(arg('--games') ?? 400);
  const seed0 = Number(arg('--seed') ?? 9101);
  const tuning = getDefaultAgentTuning();
  const engine = new SelfPlayEngine();
  const A = emptyBot();
  const outcomes: string[] = [];
  for (let i = 0; i < n; i++) {
    const agents = Array.from({ length: 10 }, (_, k) => new AuditAgent(`P${k + 1}`, tuning));
    const gameSeed = `${seed0}|${i}`;
    for (const a of agents) a.gameSeed = gameSeed;
    const orig = Math.random;
    const log = console.log;
    Math.random = seededRandom(`${gameSeed}|setup`);
    console.log = (): void => undefined;
    let winner = '?';
    try {
      const res = await engine.runGame(agents, false);
      winner = res.winner;
    } finally {
      Math.random = orig;
      console.log = log;
    }
    outcomes.push(winner === 'evil' ? 'R' : 'B');
    for (const a of agents) for (const rec of a.records) checkRec(rec, A);
    if ((i + 1) % 50 === 0) console.error(`selfplay ${i + 1}/${n}`);
  }
  return { games: n, seed: seed0, outcomes: outcomes.join(''), redWins: outcomes.filter((o) => o === 'R').length, ...A };
}

async function main(): Promise<void> {
  const part = arg('--part') ?? 'human';
  const out = part === 'human' ? partHuman() : part === 'replay' ? await partReplay() : await partSelfplay();
  const json = arg('--json');
  const text = JSON.stringify(out, null, 1);
  if (json) fs.writeFileSync(json, text);
  else console.log(text);
  process.exit(0);
}

void main();
