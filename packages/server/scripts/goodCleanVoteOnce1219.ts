/**
 * `goodCleanVoteOnce` 的校準（#621 第三次審查，2026-12-19）：真人 10 人局（game_db）每一個第 3 局起、非強制的提議，挑一位不是隊長的忠臣
 * （照提議序號輪），用練習房讀法算這隊乾淨的機率：只算一次（`loyalFlowView` 51）和每個讀法各算一次（19）。
 * 找只算一次之下 `goodCleanVote` 投黑的票數和 19 之下門檻 0.3 一樣的門檻。
 *   npx tsx scripts/goodCleanVoteOnce1219.ts [最多幾局]
 * 2026-12-19 結果：2324 局、11604 票；19 @0.3 投黑 8634、51 @0.3 8772、51 @0.29 8639 → 0.29（只看自己在隊上的票也是 0.291）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../src/ai/AgentTuning';
import { overridesForTable } from '../src/ai/humanProfile';
import { loadGameDbReplays } from '../src/ai/benchmark/gameDbReplay';
import { buildReplayObservation } from '../src/ai/benchmark/replayObservation';
import { bayesOptionsOf, bayesTeamClean } from '../src/ai/belief/BayesBelief';
import { goodCleanVoteReject } from '../src/ai/GoodCleanVote';

const once: AgentTuning = { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }), goodCleanVoteOnce: 0 };
const each: AgentTuning = { ...once, loyalFlowView: 19 };
const data: unknown = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../game_db.json'), 'utf8'));
const games = loadGameDbReplays(data).games.filter((g) => g.playerCount === 10).slice(0, Number(process.argv[2] ?? Infinity));
const optsOnce = bayesOptionsOf(once);
const optsEach = bayesOptionsOf(each);
// 門檻設成 1.01：其他條件（第 3 局起、非強制、`goodVoteAlt`、`goodOnTeamSuspect`）都過、只差門檻的票。
const rows: { pEach: number; pOnce: number; inEach: boolean; inOnce: boolean; onTeam: boolean }[] = [];
for (const g of games) {
  g.proposals.forEach((p, idx) => {
    if (p.round < 3 || p.attempt > 4) return;
    const loyals = g.seatRoles.map((r, i) => [r, i + 1] as const).filter(([r, s]) => r === 'loyal' && s !== p.leaderSeat);
    if (loyals.length === 0) return;
    const obs = buildReplayObservation(g, loyals[idx % loyals.length][1], { kind: 'team_vote', proposal: idx });
    const team = obs.proposedTeam ?? [];
    const pEach = bayesTeamClean(obs, team, optsEach);
    const pOnce = bayesTeamClean(obs, team, optsOnce);
    if (team.length === 0 || pEach === null || pOnce === null) return;
    rows.push({ pEach, pOnce, inEach: goodCleanVoteReject({ ...each, goodCleanVote: 1.01 }, obs), inOnce: goodCleanVoteReject({ ...once, goodCleanVote: 1.01 }, obs), onTeam: team.includes(obs.myPlayerId) });
  });
}
const rejects = (rs: typeof rows, onceScale: boolean, tau: number): number => rs.filter((r) => (onceScale ? r.inOnce && r.pOnce < tau : r.inEach && r.pEach < tau)).length;
const matched = (rs: typeof rows): number => {
  const target = rejects(rs, false, 0.3);
  let best = 0.3;
  for (let tau = 0.2; tau <= 0.35 + 1e-9; tau += 0.001) if (Math.abs(rejects(rs, true, tau) - target) < Math.abs(rejects(rs, true, best) - target)) best = tau;
  return Number(best.toFixed(3));
};
const onTeam = rows.filter((r) => r.onTeam);
console.log(JSON.stringify({
  games: games.length, votes: rows.length,
  rejectEachAt03: rejects(rows, false, 0.3), rejectOnceAt03: rejects(rows, true, 0.3), matched: matched(rows), rejectOnceAtMatched: rejects(rows, true, matched(rows)),
  onTeamVotes: onTeam.length, onTeamMatched: matched(onTeam),
}));
