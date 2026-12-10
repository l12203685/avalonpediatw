/**
 * 湖中題（站長 2026-11-27：「我覺得對於理解思考幫助最大的應該會是2-5的選擇跟湖中（沒有失敗/一張失敗/兩張失敗 分別會湖誰）」）。
 *
 * 一題 = 真人局停在某一次湖中女神的當下：你是拿湖的那一家，看得到湖之前的公開紀錄和自己的身分，要湖誰（/湖 座位 為什麼）。
 *
 * 站長 2026-12-01：「每日一題的湖中 出題根本有問題 湖中怎麼會去考慮兩藍怎麼湖」。改成（站長選的做法）：
 *   - 湖的當下藍已經兩次任務成功的不出（兩藍之後的湖不是要練的局面）；
 *   - 其餘依「湖前面那一局的失敗牌張數」分三種：0 張（那一局成功）／1 張／2 張。不再是「出了幾次任務失敗」。
 *     3 張以上失敗牌的不出（不算進「2 張」——題目上寫「2 張失敗」就要是真的 2 張）。
 * 題目上同時寫當下比數（例：「1藍1紅，前一局 1 張失敗」）。/模擬 湖0～湖2 的數字也是同一個意思。
 * 公布：真人湖了誰、宣告什麼、那一家其實是好是壞，每位作答者湖誰，AI騎士 會湖的前幾名。
 */
import type { SimBank } from './bank';
import { freshOnly, isRed, publicEvents, spotKeyOf, type PublicEvent, type SelectAvoid, type SelectResult, type SimGame } from './scenario';
import { canPickGame } from './tableExperience';

export interface LakeSpot {
  /** game.lakes[] 的索引。 */
  lake: number;
  /** 湖前面那一局的失敗牌張數（0–2；0 = 那一局成功）。 */
  fails: number;
  /** 湖的當下：藍（任務成功）、紅（任務失敗）各幾次。藍一定 ≤ 1。 */
  blue: number;
  red: number;
  holderSeat: number;
  /** 這次湖在公開事件裡的位置（它之前的事件 = 當下看得到的）。 */
  cursor: number;
}

/** 前一局最多幾張失敗牌還出題（3 張以上不出）。 */
export const LAKE_MAX_FAIL_CARDS = 2;

/**
 * 這一局可以出的湖中題（紀錄完整、湖鏈對得上的）：湖的當下藍已經兩次成功的不出、前一局 3 張以上失敗牌的不出
 * （站長 2026-12-01）。
 */
export function lakeSpots(game: SimGame, events: readonly PublicEvent[] = publicEvents(game)): LakeSpot[] {
  if (!game.lakeChainValid) return [];
  const out: LakeSpot[] = [];
  events.forEach((e, cursor) => {
    if (e.kind !== 'lake') return;
    const done = game.quests.filter((q) => q.round <= e.round);
    const blue = done.filter((q) => !q.failed).length;
    if (blue >= 2) return;
    const before = done.find((q) => q.round === e.round);
    if (!before || before.failCount > LAKE_MAX_FAIL_CARDS) return;
    out.push({ lake: e.index, fails: before.failCount, blue, red: done.length - blue, holderSeat: e.holderSeat, cursor });
  });
  return out;
}

/** 湖之前最後一次提議（session 的 decision 欄位用；題目本身不派票）。 */
export function lastProposalBefore(events: readonly PublicEvent[], cursor: number): number {
  for (let i = cursor - 1; i >= 0; i--) {
    const e = events[i];
    if (e.kind === 'proposal') return e.index;
  }
  return 0;
}

/**
 * 選一題湖中題：`fails` = 前一局 0／1／2 張失敗（null = 不限），隨機一局。沒有符合的 → no-lake。
 * 只出常客局（tableExperience.ts，2026-12-10；`regulars` 沒給或是 null 就不篩）。
 */
export function selectLake(
  bank: Pick<SimBank, 'games'> & { regulars?: ReadonlySet<number> | null },
  fails: number | null,
  rng: () => number,
  avoid?: SelectAvoid,
): SelectResult {
  let pool: readonly { game: number; spot: LakeSpot; decision: number }[] = [];
  const all: { game: number; spot: LakeSpot; decision: number }[] = [];
  bank.games.forEach((g, gi) => {
    if (!canPickGame(bank, gi)) return;
    const events = publicEvents(g);
    for (const spot of lakeSpots(g, events)) {
      if (fails === null || spot.fails === fails) all.push({ game: gi, spot, decision: lastProposalBefore(events, spot.cursor) });
    }
  });
  if (all.length === 0) return { ok: false, reason: 'no-lake', fails };
  // 最近出過的不再出（#407）。
  pool = freshOnly(all, avoid, (p) => bank.games[p.game].id, (p) => spotKeyOf(bank.games[p.game].id, p.decision, false, p.spot.lake));
  const pick = pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
  return { ok: true, game: pick.game, seat: pick.spot.holderSeat, decision: pick.decision, lake: pick.spot.lake };
}

/** 湖中題的題號 `K7Q2M-L1` → 局號、game.lakes[] 的索引；不是就 null。 */
export function splitLakeId(id: string): { gameId: string; lake: number } | null {
  const m = /^([0-9A-Z]+)-L([1-3])$/.exec(id);
  return m ? { gameId: m[1], lake: Number(m[2]) - 1 } : null;
}

/**
 * 指定湖中題（`/模擬 K7Q2M L1`，2026-12-02：「同樣局面的其他局」會推薦湖中題）：這一局的這一次湖要能出題（lakeSpots），不然 unknown-id。
 */
export function selectLakeById(bank: { games: readonly SimGame[] }, gi: number, lake: number): SelectResult {
  const g = bank.games[gi];
  const events = publicEvents(g);
  const spot = lakeSpots(g, events).find((s) => s.lake === lake);
  if (!spot) return { ok: false, reason: 'unknown-id' };
  return { ok: true, game: gi, seat: spot.holderSeat, decision: lastProposalBefore(events, spot.cursor), lake: spot.lake };
}

/** 以前拿過湖的座位（不能再被湖）：開局的 0家，加上這次之前每一次被湖的人。 */
export function pastLakeHolders(game: SimGame, lake: number): number[] {
  return [10, ...game.lakes.slice(0, lake).map((l) => l.targetSeat)];
}

/** 這一題可以湖的座位（不能湖自己、不能湖拿過湖的人）。 */
export function validLakeTargets(game: SimGame, lake: number): number[] {
  const holder = game.lakes[lake].holderSeat;
  const past = new Set(pastLakeHolders(game, lake));
  return Array.from({ length: 10 }, (_, i) => i + 1).filter((s) => s !== holder && !past.has(s));
}

/** 前一局幾張失敗牌 → 白話（每日題的時段標題、/模擬 湖N 用；還不知道比數時）。 */
export function lakeFailsLabel(fails: number): string {
  return `前一局 ${fails} 張失敗`;
}

/** 這一題：比數＋前一局幾張失敗（例：「1藍1紅，前一局 1 張失敗」）。 */
export function lakeSpotLabel(spot: Pick<LakeSpot, 'fails' | 'blue' | 'red'>): string {
  return `${spot.blue}藍${spot.red}紅，${lakeFailsLabel(spot.fails)}`;
}

export function lakeTargetIsRed(game: SimGame, seat: number): boolean {
  return isRed(game.seatRoles[seat - 1]);
}
