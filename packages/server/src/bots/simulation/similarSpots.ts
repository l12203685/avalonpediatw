/**
 * 模擬瓦（2026-12-02）— 「同樣局面的其他局」：開題最後一行推薦題庫裡**別的局**、局面跟這一題一樣的 2～3 題。
 *
 * 站長 2026-12-02：「你的值得想 應該是放同樣狀況的其他局 而不是同一局」。以前那一行是「這局也值得想」（同一局的其他 spot）。
 *
 * 一題的局面（situationOf）：
 *   - 派票題（K7Q2M-3-2、K7Q2M-4、K7Q2M-1-5…）：第幾局第幾次派票、當下藍紅比數；
 *   - 湖中題（K7Q2M-L1）：湖在第幾局後面、比數、前一局幾張失敗（湖中題的分類，見 lakeQuiz.ts lakeSpots：兩藍之後的湖、
 *     前一局 3 張以上失敗的湖本來就不出題，也不推薦）；
 *   - 刺殺題（K7Q2M-A）：三藍、刺殺前紅了幾局。
 *
 * 怎麼算像（similarity，越高越像）：
 *   1. 一定要一樣（不一樣就不推薦）：題型、位置（派票題同一局同一次；湖中題同一次湖、同一種「前一局幾張失敗」；刺殺題都算同位置）、
 *      當下比數（例：1藍1紅）。
 *   2. 加分：之前每一局的失敗牌張數完全一樣 +4（例：第 1 局 0 張、第 2 局 1 張；都沒失敗的局面本來就一樣，等於不分高下）；
 *      作答的人角色一樣 +2、只有陣營一樣 +1（只在內部比，畫面上不寫角色）；
 *      公開局面：上一次派票有沒有異常票一樣 +1、作答的人（派票題的隊長／湖中題拿湖的人）在不在上一次出任務的隊裡一樣 +1。
 *   3. 分數高的優先；同分用「這一題題號＋候選題號」的固定種子排（同一題每次推薦一樣，不同題會換）。
 *   最多 SIMILAR_SPOTS_MAX 題，一局最多一題，不推薦這一局自己；不夠就少列，一題都沒有就不出那一行。
 * 題庫（bank.games）讀進來時已經擋掉紀錄異常和人工清單（sim_bank_exclude.json）的局（bank.ts addEntry），這裡不會推薦到。
 * 只推薦常客局（tableExperience.ts，Edward 2026-12-10「只挑該局內玩家平均場數 > 30 場的那幾局」；`regulars` 是 null 就不篩）。
 * 推薦那一行只有題號（局號＋位置），不寫角色或任何隱藏資訊（同 #343）。
 */

import type { Role } from '@avalon/shared';
import { seededRandom } from '../../ai/benchmark/agreement';
import { lakeSpots, type LakeSpot } from './lakeQuiz';
import { assassinSeat, exerciseIdOf, isRed, stageDecision, type SimGame } from './scenario';
import { canPickGame } from './tableExperience';

/** 最多推薦幾題。 */
export const SIMILAR_SPOTS_MAX = 3;

/** 加分（見檔頭）。 */
export const SIMILAR_POINTS = { fails: 4, role: 2, side: 1, shape: 1 } as const;

/** 一題是什麼：派票（proposals[] 的索引）、湖（game.lakes[] 的索引）、刺殺。 */
export type SpotRef = { kind: 'proposal'; proposal: number } | { kind: 'lake'; lake: number } | { kind: 'assassin' };

export interface Situation {
  kind: SpotRef['kind'];
  /** 位置：派票 `3-2`；湖 `L第幾局後:前一局失敗張數`；刺殺 `A`。 */
  position: string;
  blue: number;
  red: number;
  /** 之前每一局的失敗牌張數（例：`0,1`）。 */
  fails: string;
  /** 作答的人的角色（只在內部比）。 */
  role: Role;
  /** 上一次派票有沒有異常票（隊外贊成或隊內反對）。 */
  prevAnomaly: boolean;
  /** 作答的人在不在上一次出任務的隊裡。 */
  onLastMission: boolean;
  /** 開這一題的題號。 */
  exerciseId: string;
}

function questsBefore(game: SimGame, round: number): SimGame['quests'] {
  return game.quests.filter((q) => q.round < round);
}

type Common = Omit<Situation, 'kind' | 'position' | 'exerciseId'>;

function common(game: SimGame, done: SimGame['quests'], seat: number, prev: SimGame['proposals'][number] | undefined): Common {
  const red = done.filter((q) => q.failed).length;
  const last = done[done.length - 1];
  return {
    blue: done.length - red,
    red,
    fails: done.map((q) => q.failCount).join(','),
    role: game.seatRoles[seat - 1],
    prevAnomaly: !!prev && prev.plusSeats.length + prev.minusSeats.length > 0,
    onLastMission: !!last && last.teamSeats.includes(seat),
  };
}

/** 每一局能出的湖中題（lakeSpots 要先算公開事件；題庫的局不會變，記住，推薦湖中題時才不用每次重算 2,000 局）。 */
const lakeSpotCache = new WeakMap<SimGame, LakeSpot[]>();
function lakeSpotsOf(game: SimGame): LakeSpot[] {
  let spots = lakeSpotCache.get(game);
  if (!spots) {
    spots = lakeSpots(game);
    lakeSpotCache.set(game, spots);
  }
  return spots;
}

function lakeSituation(game: SimGame, spot: LakeSpot): Situation | null {
  const lake = game.lakes[spot.lake];
  if (!lake) return null;
  const done = game.quests.filter((q) => q.round <= lake.round);
  const mission = game.proposals.filter((p) => p.round === lake.round && p.wentOnMission).pop();
  return {
    kind: 'lake',
    position: `L${lake.round}:${spot.fails}`,
    ...common(game, done, spot.holderSeat, mission),
    exerciseId: exerciseIdOf(game.id, spot.holderSeat, undefined, false, spot.lake),
  };
}

/** 一題的局面；這一局沒有這一題（湖不出題、沒有刺殺…）就 null。 */
export function situationOf(game: SimGame, ref: SpotRef): Situation | null {
  if (ref.kind === 'proposal') {
    const p = game.proposals[ref.proposal];
    if (!p) return null;
    return {
      kind: 'proposal',
      position: `${p.round}-${p.attempt}`,
      ...common(game, questsBefore(game, p.round), p.leaderSeat, game.proposals[p.globalIndex - 1]),
      exerciseId: exerciseIdOf(game.id, p.leaderSeat, { round: p.round, attempt: p.attempt }),
    };
  }
  if (ref.kind === 'lake') {
    const spot = lakeSpotsOf(game).find((s) => s.lake === ref.lake);
    return spot ? lakeSituation(game, spot) : null;
  }
  const seat = assassinSeat(game);
  if (seat === null) return null;
  return {
    kind: 'assassin',
    position: 'A',
    ...common(game, game.quests, seat, game.proposals[game.proposals.length - 1]),
    exerciseId: exerciseIdOf(game.id, seat, undefined, true),
  };
}

function computeSamePosition(game: SimGame, target: Situation): Situation | null {
  if (target.kind === 'proposal') {
    const [round, attempt] = target.position.split('-').map(Number);
    const d = stageDecision(game, { round, attempt });
    return d === null ? null : situationOf(game, { kind: 'proposal', proposal: d });
  }
  if (target.kind === 'lake') {
    for (const spot of lakeSpotsOf(game)) {
      const s = lakeSituation(game, spot);
      if (s && s.position === target.position) return s;
    }
    return null;
  }
  return situationOf(game, { kind: 'assassin' });
}

/** 每一局各個位置的局面（題庫的局不會變；照局物件記，換掉的局自然重算）。 */
const positionCache = new WeakMap<SimGame, Map<string, Situation | null>>();

/** 另一局裡同一個位置的題（派票：同一局同一次；湖：同一局後面、同一種失敗張數；刺殺）；沒有就 null。 */
export function samePositionIn(game: SimGame, target: Situation): Situation | null {
  let byPos = positionCache.get(game);
  if (!byPos) {
    byPos = new Map();
    positionCache.set(game, byPos);
  }
  const key = `${target.kind}|${target.position}`;
  if (!byPos.has(key)) byPos.set(key, computeSamePosition(game, target));
  return byPos.get(key) ?? null;
}

/** 兩題有多像：一定要一樣的不一樣 → null；否則加分（見檔頭）。 */
export function similarity(a: Situation, b: Situation): number | null {
  if (a.kind !== b.kind || a.position !== b.position || a.blue !== b.blue || a.red !== b.red) return null;
  const P = SIMILAR_POINTS;
  let points = 0;
  if (a.fails === b.fails) points += P.fails;
  if (a.role === b.role) points += P.role;
  else if (isRed(a.role) === isRed(b.role)) points += P.side;
  if (a.prevAnomaly === b.prevAnomaly) points += P.shape;
  if (a.onLastMission === b.onLastMission) points += P.shape;
  return points;
}

/**
 * 題庫裡別的局、局面跟這一題一樣的題號（最多 `max` 題，像的在前；見檔頭）。同一題每次一樣。
 * `gi` = 這一題的局（games[] 的索引），不推薦這一局。
 */
export function similarSpots(
  bank: { games: readonly SimGame[]; regulars?: ReadonlySet<number> | null },
  gi: number,
  ref: SpotRef,
  max: number = SIMILAR_SPOTS_MAX,
): string[] {
  const game = bank.games[gi];
  const target = game ? situationOf(game, ref) : null;
  if (!target || max <= 0) return [];
  const scored: { id: string; points: number; tie: number }[] = [];
  bank.games.forEach((g, i) => {
    if (i === gi || g.id === game.id || !canPickGame(bank, i)) return;
    const s = samePositionIn(g, target);
    const points = s ? similarity(target, s) : null;
    if (s && points !== null) scored.push({ id: s.exerciseId, points, tie: 0 });
  });
  scored.sort((a, b) => b.points - a.points);
  // 固定種子的同分排序只需要算到第 max 名那一個分數為止。
  const cut = scored[Math.min(max, scored.length) - 1]?.points ?? 0;
  const top = scored.filter((x) => x.points >= cut);
  for (const x of top) x.tie = seededRandom(`${target.exerciseId}|${x.id}`)();
  top.sort((a, b) => b.points - a.points || a.tie - b.tie);
  return top.slice(0, max).map((x) => x.id);
}
