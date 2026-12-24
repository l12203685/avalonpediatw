/**
 * 文字牌譜（DC 格式／每日一題的精簡牌譜）→ RecordGame，好用全站共用的牌譜圖（components/records/RecordSheet.tsx）畫出來。
 * 用在：每日一題（伺服器送精簡牌譜的行）、百科文章裡的牌譜區塊、有問題的局的原文。
 *
 * 認得的行（同 utils/records.ts recordsText 的寫法）：
 *   派票   257 1+ ／ 2579 7- 1+（隊伍座位，內黑 -、外白 +；第 5 次強制局不標）
 *   任務   ooox
 *   湖     0>9 x（持湖>被湖 宣告 o／x／?）
 *   六碼   305791（刺娜德奧派梅的座位；這一局讀到這裡）
 * 行尾的全形括號註記（「（你出失敗）」「（票沒記全）」）先拿掉，放進 notes。
 * 第一個認得的行之前有讀不懂的行 → 不是牌譜（null）；之後遇到讀不懂的行（刺殺、暱稱…）就停。
 * 一個區塊在六碼後面又接下一局：parseRecordGames 一局一局分開讀。
 *
 * 純函式、只 import 型別（packages/web/tests 直接測）。
 */
import type { RecordGame, RecordLake, RecordProposal, RecordRound } from './records';

export interface ParsedRecordText {
  game: RecordGame;
  /** 拿掉的註記，連同那一行（例：「ooox（你出失敗）」）。 */
  notes: string[];
  /** 任務行有幾行。 */
  missions: number;
  /** 認得的行（不含六碼之後）。 */
  lines: string[];
  /** 整段都讀完（或停在六碼）：沒有中途遇到讀不懂的行。 */
  complete: boolean;
}

const PROPOSAL_RE = /^([0-9]{2,5})((?:\s+(?:[0-9]+[+-])+)*)$/;
const MISSION_RE = /^[ox]{2,5}$/;
const LAKE_RE = /^([0-9])\s*>\s*([0-9])(?:\s*([ox?]))?$/;
const CONFIG_RE = /^[0-9?]{6}$/;
const NOTE_RE = /\s*[（(][^（）()]*[）)]\s*$/;

const seatChar = (seat: number): string => (seat === 10 ? '0' : String(seat));

function uniqueDigits(team: string): boolean {
  return new Set(team).size === team.length;
}

/** 一行去掉頭尾空白與行尾的括號註記。 */
function bareLine(raw: string): string {
  let line = raw.trim();
  while (NOTE_RE.test(line)) line = line.replace(NOTE_RE, '');
  return line;
}

interface ParseOptions {
  leaders?: readonly number[];
  seats?: number;
}

/** 從第 start 行讀一局；end = 讀到哪一行為止（六碼的下一行、讀不懂的那一行，或最後）。 */
function parseFrom(all: readonly string[], start: number, opts: ParseOptions = {}): { parsed: ParsedRecordText; end: number } | null {
  const rounds: RecordRound[] = [];
  const lakes: RecordLake[] = [];
  const notes: string[] = [];
  const lines: string[] = [];
  let proposals: RecordProposal[] = [];
  let config = '';
  let missions = 0;
  let complete = true;
  let end = all.length;
  for (let i = start; i < all.length; i++) {
    const original = all[i].trim();
    if (!original) continue;
    const line = bareLine(original);
    const note = line !== original;
    const p = PROPOSAL_RE.exec(line);
    if (p && uniqueDigits(p[1])) {
      // 標記可以連寫（57-6+）：拆成一段一段
      const votes = p[2].match(/[0-9]+[+-]/g) ?? [];
      proposals.push(original.includes('票沒記全') ? { team: p[1], votes, votesUnknown: true } : { team: p[1], votes });
    } else if (MISSION_RE.test(line)) {
      rounds.push({ proposals, mission: line });
      proposals = [];
      missions++;
    } else if (LAKE_RE.test(line)) {
      const m = LAKE_RE.exec(line) as RegExpExecArray;
      lakes.push({ after: rounds.length, holder: m[1], target: m[2], claim: (m[3] ?? '') as RecordLake['claim'] });
    } else if (CONFIG_RE.test(line) && lines.length > 0) {
      config = line;
      end = i + 1;
      break;
    } else {
      if (lines.length === 0) return null;
      complete = false;
      end = i;
      break;
    }
    lines.push(line);
    if (note) notes.push(original);
  }
  if (proposals.length) rounds.push({ proposals, mission: '' });
  if (lines.length === 0 || rounds.length === 0) return null;

  let leaders: string[][] | undefined;
  if (opts.leaders && opts.leaders.length > 0) {
    let k = 0;
    const list = opts.leaders;
    leaders = rounds.map((r) => r.proposals.map(() => (k < list.length ? seatChar(list[k++]) : '')));
    if (leaders.some((r) => r.some((s) => !s))) leaders = undefined;
  }
  const game: RecordGame = {
    config,
    names: [],
    rounds,
    lakes,
    assassination: '',
    outcome: '',
    category: '',
    ...(opts.seats ? { seats: opts.seats } : {}),
    ...(leaders ? { leaders } : {}),
  };
  return { parsed: { game, notes, missions, lines, complete }, end };
}

export function parseRecordText(text: string, opts: ParseOptions = {}): ParsedRecordText | null {
  return parseFrom(text.split('\n'), 0, opts)?.parsed ?? null;
}

export interface RecordTextGame extends ParsedRecordText {
  /** 這一局自己的那幾行（六碼後面的四碼、刺殺行算這一局的；結尾的空行不留）。 */
  text: string;
}

/**
 * 六碼之後，下一局從哪一行開始：第 1 輪的派票行——隊伍 2 或 3 人，讀下去第一個任務也是這個人數。
 * 沒有這樣的行（只有四碼的指認、刺殺、暱稱，或接的是中途的片段）→ 最後，那些行都算前一局的。
 */
function nextGameStart(all: readonly string[], from: number): number {
  for (let i = from; i < all.length; i++) {
    const p = PROPOSAL_RE.exec(bareLine(all[i]));
    if (!p || !uniqueDigits(p[1]) || p[1].length > 3) continue;
    if (parseFrom(all, i)?.parsed.game.rounds[0].mission.length === p[1].length) return i;
  }
  return all.length;
}

/**
 * 一個區塊裡的每一局，各附自己的那幾行文字。平常只有一局；六碼後面又接下一局時分開讀（百科一個區塊放兩局，兩局都畫得出來）。
 * 第一行就讀不懂 → null。
 */
export function parseRecordGames(text: string): RecordTextGame[] | null {
  const all = text.split('\n');
  const games: RecordTextGame[] = [];
  let start = 0;
  while (start < all.length) {
    const cur = parseFrom(all, start);
    if (!cur) break;
    const next = cur.parsed.game.config ? nextGameStart(all, cur.end) : all.length;
    games.push({ ...cur.parsed, text: all.slice(start, next).join('\n').trimEnd() });
    start = next;
  }
  return games.length > 0 ? games : null;
}

/** 各人數每輪出任務的人數（8～10 人一樣）。 */
export const TEAM_SIZES: ReadonlyArray<readonly [number, readonly number[]]> = [
  [10, [3, 4, 4, 5, 5]], [5, [2, 3, 2, 3, 3]], [6, [2, 3, 4, 3, 4]], [7, [2, 3, 3, 4, 4]],
];

const seatNumber = (seat: string): number => (seat === '0' ? 10 : Number(seat));

type SeatEvidence = Pick<RecordGame, 'rounds' | 'lakes' | 'config'>;

/** 牌譜裡沒有比第 n 家更後面的座位。 */
function seatsWithin(game: SeatEvidence, n: number): boolean {
  const seen = [
    ...game.rounds.flatMap((r) => r.proposals.flatMap((p) => [p.team, ...p.votes])),
    ...game.lakes.flatMap((l) => [l.holder, l.target]),
    game.config,
  ].join('').replace(/[^0-9]/g, '');
  return [...seen].every((s) => seatNumber(s) <= n);
}

/**
 * 8～10 人的任務人數一樣，看首湖分：湖中女神開局在最後一家手上，第 2 輪任務後第一次用，
 * 所以首湖的持有者是 8 家 → 8 人、9 家 → 9 人、0 家 → 10 人。
 * 沒有首湖，或牌譜裡出現比他更後面的座位（對不上）→ 10（本站以 10 人局為主）。
 */
function largeTableSeats(game: SeatEvidence): number {
  const holder = seatNumber(game.lakes.find((l) => l.after === 2)?.holder ?? '0');
  return holder >= 8 && seatsWithin(game, holder) ? holder : 10;
}

/**
 * 從牌譜看是幾人局（假設從第 1 輪開始）。`named`：上面的標題寫的「8 人局」（utils/wikiSections.ts）——任務人數和座位都對得上就照它。
 * 沒寫或對不上：任務人數只對得上一種 5～7 人 → 那個人數；對得上 8～10 人 → 再看首湖（largeTableSeats）；分不出來 → null。
 */
export function seatsFromRecord(game: SeatEvidence, named?: number): number | null {
  const sizes = game.rounds.filter((r) => r.mission).map((r) => r.mission.length);
  if (sizes.length === 0) return null;
  const fits = TEAM_SIZES.filter(([, t]) => sizes.every((s, i) => t[i] === s)).map(([n]) => n);
  if (named && fits.includes(named < 8 ? named : 10) && seatsWithin(game, named)) return named;
  if (fits.includes(10)) return largeTableSeats(game);
  return fits.length === 1 ? fits[0] : null;
}

/** 一段文字是不是文字牌譜，而且夠畫牌譜圖（至少一個任務）。 */
export function recordTextGame(text: string): RecordGame | null {
  const parsed = parseRecordText(text);
  return parsed && parsed.missions > 0 ? parsed.game : null;
}
