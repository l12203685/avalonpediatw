/**
 * 文字牌譜（DC 格式／每日一題的精簡牌譜）→ RecordGame，好用全站共用的牌譜圖（components/records/RecordSheet.tsx）畫出來。
 * 用在：每日一題（伺服器送精簡牌譜的行）、百科文章裡的牌譜區塊、有問題的局的原文。
 *
 * 認得的行（同 utils/records.ts recordsText 的寫法）：
 *   派票   257 1+ ／ 2579 7- 1+（隊伍座位，內黑 -、外白 +；第 5 次強制局不標）
 *   任務   ooox
 *   湖     0>9 x（持湖>被湖 宣告 o／x／?）
 *   六碼   305791（刺娜德奧派梅的座位；之後的行不讀）
 * 行尾的全形括號註記（「（你出失敗）」「（票沒記全）」）先拿掉，放進 notes。
 * 第一個認得的行之前有讀不懂的行 → 不是牌譜（null）；之後遇到讀不懂的行（刺殺、暱稱…）就停。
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

export function parseRecordText(text: string, opts: { leaders?: readonly number[]; seats?: number } = {}): ParsedRecordText | null {
  const rounds: RecordRound[] = [];
  const lakes: RecordLake[] = [];
  const notes: string[] = [];
  const lines: string[] = [];
  let proposals: RecordProposal[] = [];
  let config = '';
  let missions = 0;
  let complete = true;
  for (const raw of text.split('\n')) {
    const original = raw.trim();
    if (!original) continue;
    let line = original;
    let note = false;
    while (NOTE_RE.test(line)) {
      line = line.replace(NOTE_RE, '');
      note = true;
    }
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
      break;
    } else {
      if (lines.length === 0) return null;
      complete = false;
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
  return { game, notes, missions, lines, complete };
}

/** 各人數每輪出任務的人數（8～10 人一樣）。 */
const TEAM_SIZES: ReadonlyArray<readonly [number, readonly number[]]> = [
  [10, [3, 4, 4, 5, 5]], [5, [2, 3, 2, 3, 3]], [6, [2, 3, 4, 3, 4]], [7, [2, 3, 3, 4, 4]],
];

/**
 * 從任務人數看是幾人局（假設從第 1 輪開始）：對得上 8～10 人 → 10；只對得上一種 5～7 人 → 那個人數；對不上或分不出來 → null。
 */
export function seatsFromMissions(game: Pick<RecordGame, 'rounds'>): number | null {
  const sizes = game.rounds.filter((r) => r.mission).map((r) => r.mission.length);
  if (sizes.length === 0) return null;
  const fits = TEAM_SIZES.filter(([, t]) => sizes.every((s, i) => t[i] === s)).map(([n]) => n);
  if (fits.includes(10)) return 10;
  return fits.length === 1 ? fits[0] : null;
}

/** 一段文字是不是文字牌譜，而且夠畫牌譜圖（至少一個任務）。 */
export function recordTextGame(text: string): RecordGame | null {
  const parsed = parseRecordText(text);
  return parsed && parsed.missions > 0 ? parsed.game : null;
}
