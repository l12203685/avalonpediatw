/**
 * 首頁每日一題的作答區（站長 2026-12-14：「直接給回覆區塊」）用的純函式；
 * packages/server/src/__tests__/WebDailyAnswer.test.ts 測（web 沒有測試執行器）。
 */

/** 座位按鈕的順序：1～9，第 10 位（0家）放最後。 */
export const SEAT_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** 第 10 位寫 0。 */
export const seatDigit = (seat: number): string => (seat === 10 ? '0' : String(seat));

/** `3家 4家 0家`。 */
export function seatsText(seats: readonly number[]): string {
  return seats.map((s) => `${seatDigit(s)}家`).join(' ');
}

/**
 * 按一個座位：已選 → 取消；只能選 1 家 → 換成這一家；還沒選滿 → 加進去；選滿了 → 不變。
 * 不在 `choices` 裡的不理。回傳排好的新陣列。
 */
export function toggleSeat(selected: readonly number[], seat: number, pick: number, choices: readonly number[]): number[] {
  if (!choices.includes(seat)) return [...selected];
  if (selected.includes(seat)) return selected.filter((s) => s !== seat);
  if (pick === 1) return [seat];
  if (selected.length >= pick) return [...selected];
  return [...selected, seat].sort((a, b) => a - b);
}

/** 選滿了才能送。 */
export function canSend(selected: readonly number[], pick: number): boolean {
  return selected.length === pick;
}

/** 兩組座位一樣（不管順序）。 */
export function sameSeats(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  return x.every((s, i) => s === y[i]);
}

export interface DailyQuizLink {
  key: 'record' | 'threads' | 'ig';
  href: string;
}

/**
 * 今天那一題下面放哪些連結。「看牌譜」那一頁是把整局讀進瀏覽器再切到出題那一刻，
 * 所以首頁已經畫了牌譜（`sheetShown`）就不放；沒有網址的也不放。Threads 用那一篇貼文，還沒有就用帳號首頁。
 */
export function dailyQuizLinks(
  q: { recordUrl: string | null; threadsUrl: string | null },
  sheetShown: boolean,
  site: { threads: string; ig: string },
): DailyQuizLink[] {
  const links: DailyQuizLink[] = [
    { key: 'record', href: sheetShown ? '' : q.recordUrl ?? '' },
    { key: 'threads', href: q.threadsUrl || site.threads },
    { key: 'ig', href: site.ig },
  ];
  return links.filter((l) => l.href);
}

/** 作答區要畫什麼：沒登入／訪客 → login；還在讀我的答案 → loading；答過 → answered；其他 → open。 */
export type DailyAnswerView = 'login' | 'loading' | 'open' | 'answered';

export function dailyAnswerView(
  account: string | null,
  mine: { exerciseId: string; answer: unknown | null } | null | undefined,
  exerciseId: string,
): DailyAnswerView {
  if (!account) return 'login';
  if (mine === undefined) return 'loading';
  return mine && mine.exerciseId === exerciseId && mine.answer ? 'answered' : 'open';
}
