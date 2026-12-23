/**
 * 湖中不往「自己坐過、開出至少兩張失敗」的任務隊湖（`AgentTuning.lakeNoTwoFailTeam`，預設 1）。
 *
 * 百科〈湖中女神〉（wiki-147）十、一藍一紅的第一次湖中・重點觀念：
 * - 【邏輯】若結果是兩張任務失敗，絕對不能湖原組合（對你而言，原組合三人中至少有兩位壞人）。
 * 〈尾家〉（wiki-206）2-5 之後的湖中推理表・兩張失敗：a、b、c 至少兩壞 → 不要往組合內湖，湖組合外最像好人的人。
 *
 * 好人持湖的人自己是藍：同隊開出 k 張失敗，其他隊員裡至少 k 個紅。兩張以上、而且其他隊員至多一個可能是好人時（2-5 的四人隊）那幾位至少兩紅、最多一好——湖進去多半把湖交給紅方，
 * 湖到那一個好人也推不出另外兩人以外的東西。忠臣、派西持湖；梅林看得到紅，百科給他自己的例外（wiki-147 十：梅林持湖時例外），不在這裡。
 *
 * 位元：1 = 自己在隊上的兩張失敗隊（【邏輯】）；2 = 自己不在隊上的兩張失敗隊也算（【經驗】，預設不開）。全部候選都被濾掉時照原本的名單。
 */
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';

/** 一支要避開的兩張失敗任務隊：`others` 是自己以外的隊員，`mine` 是持湖者在不在隊上，`fails` 是那一局實際開出的失敗張數（白話照實寫，#600）。 */
export interface TwoFailTeam {
  others: string[];
  mine: boolean;
  fails: number;
}

/** 照位元算出的兩張失敗任務隊（一支一筆，白話逐隊說）。 */
export function twoFailTeams(obs: PlayerObservation, bits: number): TwoFailTeam[] {
  if ((bits & 3) === 0) return [];
  const me = obs.myPlayerId;
  const out: TwoFailTeam[] = [];
  for (const q of obs.questHistory ?? []) {
    const fails = q.failCount ?? 0;
    if (fails < 2) continue;
    const mine = q.team.includes(me);
    // 百科的推論是「原組合（其他隊員）至少兩壞、最多一好」：其他隊員裡可能的好人 ≤ 1 才算（2-5 的四人隊兩張失敗、三人隊）。
    // 第 4 局五人隊兩張失敗時其他四人可能兩好兩壞，這條推不出來（也不是 wiki-147 十 說的局面），不擋。
    if (q.team.length - (mine ? 1 : 0) - fails > 1) continue;
    if ((mine && (bits & 1) === 0) || (!mine && (bits & 2) === 0)) continue;
    out.push({ others: obs.allPlayerIds.filter((id) => id !== me && q.team.includes(id)), mine, fails });
  }
  return out;
}

/** 這一湖要避開的人（兩張以上失敗的任務隊，照位元），不含自己。 */
export function twoFailTeamSeats(obs: PlayerObservation, bits: number): string[] {
  const out = new Set(twoFailTeams(obs, bits).flatMap((t) => t.others));
  return obs.allPlayerIds.filter((id) => out.has(id));
}

/** `targets` 濾掉兩張失敗隊的人（照 `bits`）；全部被濾掉時回原本的名單。 */
export function noTwoFailTeamTargets(obs: PlayerObservation, targets: readonly string[], bits: number): string[] {
  const bad = new Set(twoFailTeamSeats(obs, bits));
  if (bad.size === 0) return [...targets];
  const kept = targets.filter((id) => !bad.has(id));
  return kept.length > 0 ? kept : [...targets];
}

/**
 * 持湖者適用時的過濾（忠臣、派西；藍方持湖）：`kept` 是要用的名單，`removed` 是因此拿掉的人，
 * `teams` 是拿掉他們的那幾支兩張失敗隊（照開著的位元，白話逐隊說）。不適用時 `removed`、`teams` 空的。
 */
export function lakeTwoFailFilter(
  tuning: Readonly<AgentTuning>,
  obs: PlayerObservation,
  targets: readonly string[],
): { kept: string[]; removed: string[]; teams: TwoFailTeam[] } {
  const bits = tuning.lakeNoTwoFailTeam ?? 0;
  if (bits <= 0 || obs.myTeam !== 'good' || (obs.myRole !== 'loyal' && obs.myRole !== 'percival')) return { kept: [...targets], removed: [], teams: [] };
  const kept = noTwoFailTeamTargets(obs, targets, bits);
  const removed = targets.filter((id) => !kept.includes(id));
  return { kept, removed, teams: twoFailTeams(obs, bits).filter((t) => t.others.some((id) => removed.includes(id))) };
}
