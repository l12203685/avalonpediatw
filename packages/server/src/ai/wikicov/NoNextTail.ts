/**
 * 缺口 4：紅方隊長帶隊友時，不要帶下一局的尾家（`wcNoNextTailWC`）。
 *
 * 百科來源 W21-10〈角色玩法 - 奧伯倫〉擔任尾派時、W206-15〈尾家〉紅方：
 * > 若要帶隊友，就不要再帶下一局的尾派（以 1-5 而言，就是不要帶 0 家；0 是好人的話會很好派）。
 * > 【經驗】原因：如果帶 0 家＋隊友出任務、任務失敗，0 家通常不會再派這個隊伍裡的其他人。自然就有兩個紅方被排除在外。
 *
 * 這次提議出任務的話，下一局的第 1 任隊長是這一任的下一家，下一局的尾家就是這一任往後數 5 家（1-5 的隊長 5 家 → 0 家）。
 * 相認紅（看得到隊友的刺客、莫甘娜、莫德雷德）當隊長、隊上有看得到的隊友、下一局的尾家在隊上而且不是紅 →
 * 把他換成隊外、不是隊友、公開視角最像好人的人。換完要過 `allowed`（表壞認定規則）。第 5 局沒有下一局，不做。
 * 位元：1 = 強制局（第 5 次提議）；2 = 第 1–4 次提議。0 = 關。
 */
import type { AgentTuning } from '../AgentTuning';
import { bayesOptionsOf, bayesRedShare } from '../belief/BayesBelief';
import { publicView93 } from '../Round93';
import type { PlayerObservation } from '../types';

const RECOGNISED = new Set(['assassin', 'morgana', 'mordred']);

/** 這一任的提議出任務的話，下一局的尾家（第 5 次提議的隊長）；算不出來 = null。 */
export function nextRoundTailWC(obs: PlayerObservation): string | null {
  const ids = obs.allPlayerIds;
  const lead = ids.indexOf(obs.currentLeader ?? '');
  if (lead < 0 || ids.length < 6) return null;
  return ids[(lead + 5) % ids.length];
}

export function noNextTailTeamWC(
  tuning: Readonly<AgentTuning>,
  obs: PlayerObservation,
  team: readonly string[],
  allowed: (team: readonly string[]) => boolean,
): string[] | null {
  const bits = tuning.wcNoNextTailWC ?? 0;
  if (!(bits & 3) || obs.gamePhase !== 'team_select' || (obs.seatTeam ?? obs.myTeam) !== 'evil') return null;
  if (!RECOGNISED.has(obs.myRole as string) || obs.currentLeader !== obs.myPlayerId) return null;
  if ((obs.currentRound ?? 1) >= 5) return null;
  const forced = (obs.failCount ?? 0) >= 4;
  if (!(bits & (forced ? 1 : 2))) return null;
  const mates = new Set(obs.knownEvils);
  const me = obs.myPlayerId;
  if (!team.some((id) => id !== me && mates.has(id))) return null;
  const tail = nextRoundTailWC(obs);
  if (!tail || tail === me || mates.has(tail) || !team.includes(tail)) return null;
  const share = bayesRedShare(publicView93(obs), bayesOptionsOf(tuning));
  const red = (id: string): number => share.get(id) ?? 0.5;
  // 同分不照座位序（站長 11/10）：照座位與局面雜湊
  const tie = (id: string): number => {
    let h = 0x811c9dc5;
    for (const ch of `${id}|${me}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|wctail`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    return h;
  };
  const pool = obs.allPlayerIds
    .filter((id) => id !== tail && id !== me && !team.includes(id) && !mates.has(id))
    .sort((a, b) => red(a) - red(b) || tie(a) - tie(b));
  for (const x of pool) {
    const t = team.map((id) => (id === tail ? x : id));
    if (allowed(t)) return t;
  }
  return null;
}
