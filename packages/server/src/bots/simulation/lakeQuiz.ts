/**
 * 湖中題（站長 2026-11-27：「我覺得對於理解思考幫助最大的應該會是2-5的選擇跟湖中（沒有失敗/一張失敗/兩張失敗 分別會湖誰）」）。
 *
 * 一題 = 真人局停在某一次湖中女神的當下：你是拿湖的那一家，看得到湖之前的公開紀錄和自己的身分，要湖誰（/湖 座位 為什麼）。
 * 依湖之前出了幾次失敗分三種：沒有失敗／一張失敗／兩張失敗（任務失敗的次數，不是失敗牌的張數）。
 * 公布：真人湖了誰、宣告什麼、那一家其實是好是壞，每位作答者湖誰，AI騎士 會湖的前幾名。
 */
import type { SimBank } from './bank';
import { isRed, publicEvents, type PublicEvent, type SelectResult, type SimGame } from './scenario';

export interface LakeSpot {
  /** game.lakes[] 的索引。 */
  lake: number;
  /** 湖之前失敗的任務數（0–2）。 */
  fails: number;
  holderSeat: number;
  /** 這次湖在公開事件裡的位置（它之前的事件 = 當下看得到的）。 */
  cursor: number;
}

/** 這一局可以出的湖中題（紀錄完整、湖鏈對得上的）。 */
export function lakeSpots(game: SimGame, events: readonly PublicEvent[] = publicEvents(game)): LakeSpot[] {
  if (!game.lakeChainValid) return [];
  const out: LakeSpot[] = [];
  events.forEach((e, cursor) => {
    if (e.kind !== 'lake') return;
    const fails = game.quests.filter((q) => q.round <= e.round && q.failed).length;
    if (fails > 2) return;
    out.push({ lake: e.index, fails, holderSeat: e.holderSeat, cursor });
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

/** 選一題湖中題：`fails` = 0／1／2（null = 不限），隨機一局。沒有符合的 → no-lake。 */
export function selectLake(bank: Pick<SimBank, 'games'>, fails: number | null, rng: () => number): SelectResult {
  const pool: { game: number; spot: LakeSpot; decision: number }[] = [];
  bank.games.forEach((g, gi) => {
    const events = publicEvents(g);
    for (const spot of lakeSpots(g, events)) {
      if (fails === null || spot.fails === fails) pool.push({ game: gi, spot, decision: lastProposalBefore(events, spot.cursor) });
    }
  });
  if (pool.length === 0) return { ok: false, reason: 'no-lake', fails };
  const pick = pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
  return { ok: true, game: pick.game, seat: pick.spot.holderSeat, decision: pick.decision, lake: pick.spot.lake };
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

/** 湖之前出了幾次失敗 → 白話。 */
export function lakeFailsLabel(fails: number): string {
  return fails === 0 ? '前面沒有失敗' : fails === 1 ? '前面一次任務失敗' : '前面兩次任務失敗';
}

export function lakeTargetIsRed(game: SimGame, seat: number): boolean {
  return isRed(game.seatRoles[seat - 1]);
}
