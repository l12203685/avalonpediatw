import { tx, txLocale } from '../i18n/tx';
import type { DailyQuizBoard, MyDailyAnswers, WebAnswer } from '../services/dailyQuiz';

/**
 * 首頁每日一題的作答區（站長 2026-12-14：「直接給回覆區塊」）用的純函式；
 * packages/server/src/__tests__/WebDailyAnswer.test.ts 測（web 沒有測試執行器）。
 */

const DAY_MS = 86_400_000;
/** 台北日期 `YYYY-MM-DD`。 */
const taipeiDate = (ms: number): string => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);

/**
 * 重讀回來的題目換上去。伺服器還在讀的那一塊（剛重啟、重算太久），同一天已經畫著的先留著，填到一半的作答區才不會不見（#674）；
 * 過了台北午夜就不留（昨天的題目不會當成今天的）。比畫面上那一份還舊的（晚到的回應）不用。
 */
export function keepShownQuiz(shown: DailyQuizBoard | null, next: DailyQuizBoard): DailyQuizBoard {
  if (!shown) return next;
  if (next.now < shown.now) return shown;
  const { threads } = next;
  const { today, yesterday } = shown.threads;
  return {
    now: next.now,
    threads: {
      ...threads,
      today: threads.today ?? (threads.pending && today?.date === taipeiDate(next.now) ? today : null),
      yesterday: threads.yesterday ?? (threads.yesterdayPending && yesterday?.date === taipeiDate(next.now - DAY_MS) ? yesterday : null),
    },
  };
}

/** 一個帳號對一題的答案（昨天那一題附真人那一步）。 */
export interface MyAnswer { exerciseId: string; answer: WebAnswer | null; real?: number[] }
/** 讀到的「我的答案」，一個帳號一題一格：換帳號、換題目不會畫到別格的。沒有這一格 = 還沒讀到；null = 讀過了、沒有資料（照樣可以作答）。 */
export type MyAnswerBook = Readonly<Record<string, MyAnswer | null | undefined>>;
export const myAnswerKey = (account: string, exerciseId: string): string => `${account}|${exerciseId}`;

/**
 * 讀回來（讀不到 = null）或剛送出的答案記進去；`asked`：畫面上的題號，回應裡沒有的記成 null。一個帳號一題只能答一次、不能改，
 * 所以答過的不會被舊的回應（送出之前就發出去的、那一台還沒讀到存檔的）改回沒答；讀過的真人那一步也留著。
 */
export function addMyAnswers(book: MyAnswerBook, account: string, asked: readonly (string | null)[], read: MyDailyAnswers | null): MyAnswerBook {
  const out: Record<string, MyAnswer | null | undefined> = { ...book };
  for (const a of [read?.today, read?.yesterday]) {
    if (!a) continue;
    const key = myAnswerKey(account, a.exerciseId);
    out[key] = { ...out[key], ...a, answer: a.answer ?? out[key]?.answer ?? null };
  }
  for (const id of asked) if (id) out[myAnswerKey(account, id)] ??= null;
  return out;
}

/** 座位按鈕的順序：1～9，第 10 位（0家）放最後。 */
export const SEAT_ORDER: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** 第 10 位寫 0。 */
export const seatDigit = (seat: number): string => (seat === 10 ? '0' : String(seat));

/** `3家 4家 0家`。 */
export function seatsText(seats: readonly number[]): string {
  return seats.map((s) => tx`${seatDigit(s)}家`).join(txLocale() === 'en' ? ', ' : ' ');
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

/**
 * 「複製到群組」複製的字（站長 2026-12-24）。用 Discord 斜線指令的選項寫法，LINE 的 /模擬 也收（bots/simulation/commands.ts），
 * 兩邊貼的是同一段；Discord 貼上沒有變成指令時，看得懂要選 /模擬、填哪個題號。
 */
// 不翻：貼到 LINE／DC 的指令
export const groupQuizCommand = (exerciseId: string): string => `/模擬 題號:${exerciseId}`;
