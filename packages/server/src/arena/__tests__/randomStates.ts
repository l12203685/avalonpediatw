/** 測試用：隨機的合法局面（只有座位）。 */
import type { PlayerObservation } from '../../ai/types';

/** 隨機的 10 人局面，輪到一個藍方派隊：前面的任務、投票、湖都是隨機的，任務失敗張數和角色對得起來。`wants` = 要不要這種任務結果（預設：紅方兩勝）。 */
export function randomState(r: () => number, wants: (fails: number, wins: number) => boolean = (fails, wins) => fails === 2 && wins <= 2, firstRound = 3): PlayerObservation | null {
  const pick = <T,>(xs: readonly T[], k: number): T[] => { const a = [...xs]; return Array.from({ length: k }, () => a.splice(Math.floor(r() * a.length), 1)[0]); };
  const roles = pick(['merlin', 'percival', 'loyal', 'loyal', 'loyal', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'], 10);
  const all = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
  const roleOf = (id: string): string => roles[all.indexOf(id)];
  const red = (id: string): boolean => ['assassin', 'morgana', 'mordred', 'oberon'].includes(roleOf(id));
  const round = firstRound + Math.floor(r() * (6 - firstRound));
  const size = [3, 4, 4, 5, 5];
  const voteHistory: unknown[] = [];
  const questHistory: { round: number; team: string[]; failCount: number; result: string }[] = [];
  const vote = (q: number, attempt: number, team: string[], approved: boolean): void => {
    voteHistory.push({ round: q, attempt, leader: team[0], team, approved, votes: Object.fromEntries(all.map((id) => [id, attempt === 5 || (approved ? team.includes(id) || r() < 0.5 : r() < (team.includes(id) ? 0.9 : 0.1))])) });
  };
  for (let q = 1; q < round; q++) {
    const tries = 1 + Math.floor(r() * 5);
    for (let a = 1; a < tries; a++) vote(q, a, pick(all, size[q - 1]), false);
    const good = questHistory.filter((x) => x.result === 'success').pop()?.team ?? [];
    const team = r() < 0.5 && good.length > 0 ? [...good, ...pick(all.filter((x) => !good.includes(x)), size[q - 1] - good.length)] : pick(all, size[q - 1]);
    vote(q, tries, team, true);
    const reds = team.filter(red).length;
    const need = q === 4 ? 2 : 1;
    const failCount = questHistory.filter((x) => x.result === 'fail').length >= 2 && reds >= need ? reds : Math.min(reds, (r() < 0.7 ? 1 : 0) + (r() < 0.4 ? 1 : 0));
    questHistory.push({ round: q, team, failCount, result: failCount >= need ? 'fail' : 'success' });
  }
  const fails = questHistory.filter((x) => x.result === 'fail').length;
  if (!wants(fails, questHistory.length - fails)) return null;
  const me = pick(all.filter((id) => !red(id)), 1)[0];
  const lakeHistory: { round: number; holderId: string; targetId: string; declaredClaim: string }[] = [];
  const myLakeResults: unknown[] = [];
  const held = [pick(all, 1)[0]];
  for (let q = 2; q < round; q++) {
    const holder = held[held.length - 1];
    const target = pick(all.filter((id) => !held.includes(id)), 1)[0];
    const truth = red(target) ? 'evil' : 'good';
    lakeHistory.push({ round: q, holderId: holder, targetId: target, declaredClaim: red(holder) && r() < 0.6 ? (truth === 'evil' ? 'good' : 'evil') : truth });
    if (holder === me) myLakeResults.push({ round: q, targetId: target, result: truth });
    held.push(target);
  }
  const failCount = r() < 0.4 ? 4 : Math.floor(r() * 4);
  for (let a = 1; a <= failCount; a++) vote(round, a, pick(all, size[round - 1]), false);
  const myRole = roleOf(me);
  return {
    myPlayerId: me, myRole, myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: all, evilCount: 4, lobbyRoles: [...roles].sort(),
    knownEvils: myRole === 'merlin' ? all.filter((id) => red(id) && roleOf(id) !== 'mordred') : [],
    knownWizards: myRole === 'percival' ? all.filter((id) => roleOf(id) === 'merlin' || roleOf(id) === 'morgana') : undefined,
    currentRound: round, currentLeader: me, failCount, questResults: questHistory.map((q) => q.result), gamePhase: 'team_select',
    voteHistory, questHistory, proposedTeam: [], lakeHistory, myLakeResults,
  } as unknown as PlayerObservation;
}
