/**
 * 雙人瓦的陣容（站長 2026-12-03）——網站上的雙人瓦（真人＋自己的 4 位 AI騎士，對上另一位真人＋他的 4 位）
 * 和擂台的 5 對 5（兩位 AI騎士 各坐 5 個座位）共用這一份：
 *
 *   雙人瓦裡兩位真人都換成自己的騎士 = 擂台 5 對 5。
 *
 * 一邊 = 5 個座位（真人 0 或 1 位＋騎士補滿）。座位怎麼分、角色怎麼發都是隨機的（網站上照常洗牌；擂台每種配置抽一種分法，
 * 再把兩位騎士對調打第二局，座位與角色的運氣就抵掉了），所以比的是「哪一種打法讓自己這一邊更常站在贏的陣營」。
 *
 * 這個檔案沒有任何依賴（不 import 引擎），伺服器（socket/GameServer.ts）和擂台腳本（scripts/arenaDuo.ts）都用。
 * 故意不放在 src/arena、src/ai：那兩個資料夾算進擂台的引擎版本（scripts/arena/full.ts `engineHash`），改了會讓擂台全部重跑。
 */

export const DUO_SEATS = 10;
export const DUO_SIDE_SIZE = 5;

export type DuoSideId = 'A' | 'B';

export interface DuoSideSpec {
  knightId: string;
  /** 這一邊有沒有真人（有的話真人佔 1 個座位，騎士補 4 位）。 */
  human: boolean;
}

export interface DuoLineupSeat {
  side: DuoSideId;
  knightId: string;
  /** true = 真人的座位（網站上是那位玩家；擂台沒有真人）。 */
  human: boolean;
}

/** 10 個座位的陣容（洗牌前的加入順序：A 那一邊 5 位、再 B 那一邊 5 位；每一邊真人在最前面）。 */
export function duoLineup(a: DuoSideSpec, b: DuoSideSpec): DuoLineupSeat[] {
  const side = (id: DuoSideId, s: DuoSideSpec): DuoLineupSeat[] => [
    ...(s.human ? [{ side: id, knightId: s.knightId, human: true }] : []),
    ...Array.from({ length: DUO_SIDE_SIZE - (s.human ? 1 : 0) }, () => ({ side: id, knightId: s.knightId, human: false })),
  ];
  return [...side('A', a), ...side('B', b)];
}

/** 騎士的座位（不含真人）：每一邊幾位、照順序。 */
export function duoBotSeats(lineup: readonly DuoLineupSeat[]): DuoLineupSeat[] {
  return lineup.filter((s) => !s.human);
}

/**
 * 擂台用：10 個座位裡哪 5 個是 A（`rand` = 0..1 的亂數；同一個 seed 一定分得一樣）。
 * 回傳長度 10：第 i 個 = (i+1) 家是哪一邊。
 */
export function duoSeatSplit(rand: () => number): DuoSideId[] {
  const seats = Array.from({ length: DUO_SEATS }, (_, i) => i);
  for (let i = seats.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [seats[i], seats[j]] = [seats[j], seats[i]];
  }
  const a = new Set(seats.slice(0, DUO_SIDE_SIZE));
  return Array.from({ length: DUO_SEATS }, (_, i) => (a.has(i) ? 'A' : 'B'));
}

/** 兩位騎士對調（擂台的第二局）。 */
export function swapSides(split: readonly DuoSideId[]): DuoSideId[] {
  return split.map((s) => (s === 'A' ? 'B' : 'A'));
}

export interface DuoSideScore {
  /** 這一邊幾位是正義、幾位是邪惡。 */
  good: number;
  evil: number;
  /** 這一邊幾位站在贏的陣營（沒有結果 = 0）。 */
  seatsWon: number;
  /** 正義的座位裡贏了幾位、邪惡的座位裡贏了幾位。 */
  goodWon: number;
  evilWon: number;
}

/** 一局結束：每一邊的座位數與贏的座位數。`seatSide[i]`、`seatTeam[i]` = (i+1) 家；winner = null → 都算沒贏。 */
export function scoreDuoSides(
  seatSide: readonly (DuoSideId | null)[],
  seatTeam: readonly ('good' | 'evil' | null)[],
  winner: 'good' | 'evil' | null,
): Record<DuoSideId, DuoSideScore> {
  const empty = (): DuoSideScore => ({ good: 0, evil: 0, seatsWon: 0, goodWon: 0, evilWon: 0 });
  const out: Record<DuoSideId, DuoSideScore> = { A: empty(), B: empty() };
  seatSide.forEach((side, i) => {
    const team = seatTeam[i];
    if (!side || !team) return;
    const s = out[side];
    const won = winner !== null && team === winner;
    if (team === 'good') { s.good += 1; if (won) s.goodWon += 1; } else { s.evil += 1; if (won) s.evilWon += 1; }
    if (won) s.seatsWon += 1;
  });
  return out;
}
