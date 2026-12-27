/**
 * 「牌譜轉圖」（牌譜紀錄的分頁，#draw）：觀眾自己打、貼上的文字牌譜 → RecordGame，並指出哪一行看不懂。
 *
 * 寫法跟每日匯入 DC 牌譜的解析器一樣（packages/server/discord_records_import.py 的 classify_line、_check_rounds、_check_lakes），
 * 差別是這裡邊打邊看：錯一行不會整局不畫，讀得懂的先畫，錯的那行列在 issues；5～10 人都收。
 * 百科文章、每日一題的牌譜是站上自己寫的，照舊用 recordParse.ts（讀不懂就停）。
 *
 * 純函式，packages/web/tests/record-input.test.mjs 直接測。
 */
import { tx as uiTx } from '../i18n/tx';
import { TEAM_SIZES, seatsFromRecord } from './recordParse';
import {
  RECORDS_SEATS,
  approveCount,
  gameSeats,
  isForcedProposal,
  joinItems,
  missionIsRed,
  resultSentence,
  seatLabel,
  type RecordDisplayPrefs,
  type RecordGame,
  type RecordLake,
  type RecordOutcome,
  type RecordProposal,
  type RecordRound,
  type Tx,
} from './records';

export const RECORD_INPUT_MAX = 4000;
const NAME_MAX = 24;

/** 範例（編的）：分頁的「看範例」載入這一局。測試確認它沒有任何問題。不翻：牌譜格式的字和編的名字。 */
export const RECORD_INPUT_EXAMPLE = [
  '124', '259 1+', '367', '478 7-', '156', 'ooo',
  '1567', '1679 1-', '1568 24+', 'ooox', '0>7 x',
  '2490 4-', '1480 26+', 'oooo', '7>4 x',
  '12680 8-', '12480 6+', 'ooooo',
  '379528', '刺客刺殺:2',
  '1.甲', '2.乙', '3.丙', '4.丁', '5.戊', '6.己', '7.庚', '8.辛', '9.壬', '0.癸',
].join('\n');

/** 輸入框空著時的灰字例子（編的）。觀眾會照著打，所以測試確認它也沒有任何問題。 */
export const RECORD_INPUT_SAMPLE = ['257 1+', '146 6- 2890+', 'oox'].join('\n');

export interface RecordInputIssue {
  /** 第幾行（從 1 起）。 */
  line: number;
  /** 那一行原本寫的字。 */
  text: string;
  message: string;
  /** error = 看不懂或不合規則；hint = 畫得出來，但可能記漏了。 */
  level: 'error' | 'hint';
}

export interface RecordInput {
  /** 讀得懂的部分；一次派隊、任務都沒有 → null。 */
  game: RecordGame | null;
  /** 幾人局（自己選的，或從牌譜看出來的）。 */
  seats: number;
  issues: RecordInputIssue[];
}

type Item = { no: number; raw: string } & (
  | { kind: 'proposal'; team: string; tokens: string[]; mission: string; unknown: boolean }
  | { kind: 'mission'; mission: string }
  | { kind: 'lake'; holder: string; target: string; claim: RecordLake['claim'] }
  | { kind: 'config'; config: string }
  | { kind: 'assassin'; target: string }
  | { kind: 'result'; outcome: RecordOutcome }
  | { kind: 'name'; seat: string; name: string }
  | { kind: 'text'; text: string }
);

const SYMBOLS: Readonly<Record<string, string>> = {
  '−': '-', '–': '-', '—': '-', '×': 'x', '✕': 'x', '✗': 'x', '✘': 'x', '❌': 'x', '○': 'o', '◯': 'o', '〇': 'o', '⭕': 'o', '→': '>',
};
const INVISIBLE_RE = /[\ufe0f\u200b-\u200f\u2060\ufeff]/g;

const NAME_RE = /^\s*([0-9０-９]{1,2})\s*[.．、:：]\s*(.*?)\s*$/;
const ASSASSIN_RE = /^(?:刺客)?刺殺?(?:對象|目標)? ?:? ?(.*)$/;
const RESULT_RE = /^(?:遊戲)?(?:結果)? ?:? ?(三紅|三藍死|三藍被刀|三藍活|三藍躲刺)$/;
/** 不翻：牌譜裡的結果字 → 資料值。 */
const RESULT_WORD: Readonly<Record<string, RecordOutcome>> = {
  三紅: '三紅', 三藍死: '三藍死', 三藍被刀: '三藍死', 三藍活: '三藍活', 三藍躲刺: '三藍活',
};
const TARGET_RE = /^(10|[0-9]) ?[號家]?$/;
const NO_TARGET_RE = /^(?:x|無|-)?$/i;
const CONFIG_RE = /^[0-9?]{6}$/;
const MISSION_RE = /^[ox](?: ?[ox]){0,4}$/i;
/** 任務結果把字母 o 打成數字 0：000、00x（隊伍不會有兩個 0，不會認錯）。 */
const ZERO_MISSION_RE = /^(?=.*(?:0.*0|[ox]))[0ox]{2,5}$/i;
const LAKE_RE = /^(?:湖中?(?:女神)? ?:? ?)?([0-9]) ?-?> ?([0-9])(?: ?([ox?]|藍|紅))?$/i;
/** 2023 年的寫法「04o」。 */
const OLD_LAKE_RE = /^([0-9])([0-9]) ?([ox])$/i;
const PROPOSAL_RE = /^([0-9]{1,10})((?:[+-][0-9]+)*)((?: [0-9+-]+)*)(?: ?([ox]{1,5}))?$/i;
/** 座位一個一個分開寫的隊伍：「2 5 7」「2,5,7 1+」。 */
const SPACED_TEAM_RE = /^[0-9](?:[ ,、]+[0-9])+(?= |$)/;
const SUFFIX_TOKEN_RE = /^(?:[0-9]+[+-])+$/;
const PREFIX_TOKEN_RE = /^(?:[+-][0-9]+)+$/;
const NOTE_RE = / ?\([^()]*\)$/;
/** 「第四局」「第 2 輪：」這種小標題，略過。 */
const HEADER_RE = /^第 ?[一二三四五1-5] ?[局輪]:?$/;
/** 看起來想寫牌譜的行（寫在牌譜外面也要提醒）。 */
const GAMEISH_RE = /^(?:[0-9]|[ox]{2,}(?![a-z])|[ox]{2,4}[a-z]$)/i;
/** 六碼、刺殺、名字之後的「3 家超神」是心得；沒有中文字的「25a」才像寫錯的牌譜。 */
const CHINESE_RE = /\p{Script=Han}/u;

/** 全形轉半形、符號統一、去掉 Markdown 記號、空白縮成一個。 */
function normalizeLine(raw: string): string {
  const s = raw.replace(INVISIBLE_RE, '').normalize('NFKC').replace(/[−–—×✕✗✘❌○◯〇⭕→]/g, (c) => SYMBOLS[c] ?? c);
  return s.trim().replace(/^[`*_~|]+|[`*_~|]+$/g, '').trim().replace(/\s+/g, ' ');
}

const seatOf = (raw: string): string => (raw === '10' ? '0' : raw);

function classifyLine(raw: string, no: number): Item | null {
  const full = normalizeLine(raw);
  if (!full) return null;
  const at = { no, raw: raw.trim() };
  const result = RESULT_RE.exec(full);
  if (result) return { ...at, kind: 'result', outcome: RESULT_WORD[result[1]] };
  const name = NAME_RE.exec(raw.replace(INVISIBLE_RE, '').trim().replace(/^[`*_~|]+|[`*_~|]+$/g, ''));
  if (name) {
    const seat = seatOf(name[1].normalize('NFKC'));
    if (seat.length === 1) return { ...at, kind: 'name', seat, name: [...name[2]].slice(0, NAME_MAX).join('') };
  }
  // 行尾的括號註記「（你出失敗）」不算內容
  let s = full;
  while (NOTE_RE.test(s)) s = s.replace(NOTE_RE, '').trim();
  const assassin = ASSASSIN_RE.exec(s);
  if (assassin) {
    const target = assassin[1].trim();
    if (CONFIG_RE.test(target)) return { ...at, kind: 'config', config: target };
    // 沒有冒號、後面也不是座位的（「刺客很猛」）是心得，不是刺殺行
    if (TARGET_RE.test(target) || NO_TARGET_RE.test(target) || s.includes(':')) return { ...at, kind: 'assassin', target };
  }
  if (CONFIG_RE.test(s)) return { ...at, kind: 'config', config: s };
  if (MISSION_RE.test(s)) return { ...at, kind: 'mission', mission: s.replace(/ /g, '').toLowerCase() };
  if (ZERO_MISSION_RE.test(s)) return { ...at, kind: 'mission', mission: s.toLowerCase().replace(/0/g, 'o') };
  const lake = LAKE_RE.exec(s) ?? OLD_LAKE_RE.exec(s);
  if (lake) {
    // 不翻：解析牌譜的字
    const claim = (lake[3] ?? '').toLowerCase().replace('藍', 'o').replace('紅', 'x') as RecordLake['claim'];
    return { ...at, kind: 'lake', holder: lake[1], target: lake[2], claim };
  }
  const p = PROPOSAL_RE.exec(s.replace(SPACED_TEAM_RE, (m) => m.replace(/[ ,、]/g, '')));
  if (p) {
    const tokens = [...(p[2] ? [p[2]] : []), ...p[3].split(' ').filter(Boolean)];
    return { ...at, kind: 'proposal', team: p[1], tokens, mission: (p[4] ?? '').toLowerCase(), unknown: full.includes('票沒記全') };
  }
  return { ...at, kind: 'text', text: s };
}

/** '+7' → '7+'、'+7-5' → '7+5-'；本來就是座位在前的不變；看不懂 → null。 */
function voteToken(token: string): string | null {
  if (SUFFIX_TOKEN_RE.test(token)) return token;
  if (!PREFIX_TOKEN_RE.test(token)) return null;
  return [...token.matchAll(/([+-])([0-9]+)/g)].map((m) => `${m[2]}${m[1]}`).join('');
}

const isGame = (i: Item): boolean => i.kind === 'proposal' || i.kind === 'mission' || i.kind === 'lake';
const teamSizes = (seats: number): readonly number[] => TEAM_SIZES.find(([n]) => n === Math.min(10, seats < 8 ? seats : 10))?.[1] ?? [];
const seatIndex = (seat: string): number => RECORDS_SEATS.indexOf(seat as (typeof RECORDS_SEATS)[number]);

/** 名字剛好寫 1～n 家（n = 5～9）→ n。 */
function seatsFromNames(items: readonly Item[]): number | undefined {
  const named = new Set(items.flatMap((i) => (i.kind === 'name' && i.name ? [seatIndex(i.seat)] : [])));
  return named.size >= 5 && named.size <= 9 && [...named].every((i) => i < named.size) ? named.size : undefined;
}

/** 幾人局：完整的牌譜照 seatsFromRecord；還沒打完、或有一行人數寫錯時，挑人數對得上最多行的（一樣多就人多的優先）。 */
function guessSeats(items: readonly Item[]): number {
  const named = seatsFromNames(items);
  const rounds: RecordRound[] = [{ proposals: [], mission: '' }];
  const lakes: RecordLake[] = [];
  let top = 0;
  const see = (digits: string): void => { for (const c of digits) if (c >= '0' && c <= '9') top = Math.max(top, seatIndex(c) + 1); };
  for (const i of items) {
    if (i.kind === 'proposal') {
      const votes = i.tokens.map(voteToken).filter((t): t is string => t !== null);
      rounds[rounds.length - 1].proposals.push({ team: i.team, votes });
      see(i.team + votes.join(''));
    }
    const mission = i.kind === 'mission' || i.kind === 'proposal' ? i.mission : '';
    if (mission) {
      rounds[rounds.length - 1].mission = mission;
      rounds.push({ proposals: [], mission: '' });
    }
    if (i.kind === 'lake') {
      lakes.push({ after: rounds.length - 1, holder: i.holder, target: i.target, claim: '' });
      see(i.holder + i.target);
    }
    if (i.kind === 'config') see(i.config);
  }
  const config = items.find((i): i is Item & { kind: 'config' } => i.kind === 'config')?.config ?? '';
  const sure = seatsFromRecord({ rounds, lakes, config }, named);
  if (sure && top <= sure) return sure;
  let best = named ?? 10;
  let most = -1;
  for (const n of [named ?? 10, 10, 7, 6, 5]) {
    if (top > n) continue;
    const sizes = teamSizes(n);
    const fit = rounds.reduce((k, r, i) => k + r.proposals.filter((p) => p.team.length === sizes[i]).length + (r.mission.length === sizes[i] ? 1 : 0), 0);
    if (fit > most) [best, most] = [n, fit];
  }
  return best;
}

/** 看不懂的那一行該怎麼改。 */
function unreadableMessage(text: string, tx: Tx): string {
  if (/^[0-9][0-9 ,、./]*$/.test(text)) return tx('看不懂。隊伍的座位連著寫，不用空格或逗號，例如 257');
  if (/^[0-9].*[+-]/.test(text)) return tx('看不懂投票標記。寫成座位加 + 或 -，用空格跟隊伍隔開，例如 257 7- 1+');
  if (/^[0-9].*>/.test(text)) return tx('看不懂湖。寫成 持湖的人>被湖的人 宣告，例如 0>3 x');
  if (/^[ox]+/i.test(text)) return tx('看不懂任務結果。只用 o（成功）和 x（失敗），例如 oox');
  return tx('看不懂這一行。派隊寫 257 1+、任務結果寫 oox、湖寫 0>3 x');
}

/** tx：畫面用 useTx() 的那個傳進來，換語言時會重算；沒給就照網站現在的語言。 */
export function parseRecordInput(text: string, opts: { seats?: number; tx?: Tx } = {}): RecordInput {
  const tx = opts.tx ?? uiTx;
  const items: Item[] = [];
  let blankKill: Extract<Item, { kind: 'assassin' }> | null = null;
  text.split(/\r\n?|\n/).forEach((raw, i) => {
    const item = classifyLine(raw, i + 1);
    if (!item) return;
    // 「刺客刺殺:」下一行才寫座位（或 x）
    const alone = normalizeLine(raw);
    if (blankKill && (TARGET_RE.test(alone) || /^(?:x|無)$/i.test(alone))) {
      blankKill.target = alone;
      blankKill = null;
      return;
    }
    blankKill = item.kind === 'assassin' && !item.target ? item : null;
    items.push(item);
  });

  const seats = opts.seats ?? guessSeats(items);
  const sizes = teamSizes(seats);
  const seatList = gameSeats({ seats });
  const majority = Math.floor(seats / 2) + 1;
  const issues: RecordInputIssue[] = [];
  const say = (item: Item, level: RecordInputIssue['level'], message: string): void => { issues.push({ line: item.no, text: item.raw, message, level }); };
  /** 這幾個座位都在這一局裡嗎；不在就記一筆。 */
  const known = (item: Item, digits: string): boolean => {
    const out = [...new Set(digits.replace(/[^0-9]/g, ''))].filter((s) => !seatList.includes(s));
    if (out.length > 0) say(item, 'error', tx`${seats} 人局沒有 ${joinItems(out)} 家`);
    return out.length === 0;
  };

  const first = items.findIndex(isGame);
  const last = items.reduce((k, i, n) => (isGame(i) ? n : k), -1);
  const rounds: RecordRound[] = [];
  const lakes: RecordLake[] = [];
  const names = RECORDS_SEATS.map(() => '');
  const namedSeats = new Set<string>();
  let current: { p: RecordProposal; item: Item; ok: boolean }[] = [];
  let config: string | null = null;
  let kill: string | null = null;
  let word: { outcome: RecordOutcome; item: Item } | null = null;
  let red = 0;
  let blue = 0;
  /** 牌譜後面的六碼、刺殺、名字開始了：再出現派隊就是另一局。 */
  let footer = false;
  let stopped = false;

  const checkVotes = (passed: boolean): void => {
    current.forEach(({ p, item, ok }, a) => {
      const lastOne = a === current.length - 1;
      if (!ok || a >= 4 || p.votesUnknown || isForcedProposal(a, p)) return;
      const yes = approveCount(p, a, seatList) ?? 0;
      if (lastOne && passed && yes < majority) say(item, 'hint', tx`這隊算起來只有 ${yes} 票贊成，要 ${majority} 票才會出任務。是不是漏記隊外的贊成（+）？`);
      if (!lastOne && yes >= majority) say(item, 'hint', tx`這隊算起來有 ${yes} 票贊成、已經過了，後面卻又派一隊。是不是漏記隊上的反對（-）或任務結果？`);
    });
  };
  const closeRound = (item: Item, mission: string): void => {
    const r = rounds.length;
    if (current.length === 0) say(item, 'error', tx('這行任務結果前面沒有派隊'));
    if (mission.length !== sizes[r]) say(item, 'error', tx`第 ${r + 1} 局出 ${sizes[r]} 個人，任務結果要剛好 ${sizes[r]} 個 o／x`);
    checkVotes(true);
    rounds.push({ proposals: current.map((c) => c.p), mission });
    current = [];
    if (missionIsRed(mission, r, seats)) red++; else blue++;
  };

  items.forEach((item, n) => {
    if (isGame(item)) {
      if (stopped) return;
      if (footer) {
        stopped = true;
        say(item, 'error', tx('前面已經寫了六碼、刺殺或名字，這裡又開始派隊。一次只畫一局，從這行起沒有畫'));
        return;
      }
      if (item.kind !== 'lake' && (red >= 3 || blue >= 3)) {
        stopped = true;
        say(item, 'error', red >= 3 ? tx('紅方已經拿下三次任務，這局結束了。從這行起沒有畫') : tx('藍方已經拿下三次任務，這局結束了。從這行起沒有畫'));
        return;
      }
    }
    switch (item.kind) {
      case 'proposal': {
        const r = rounds.length;
        let ok = known(item, item.team);
        if (new Set(item.team).size !== item.team.length) {
          ok = false;
          say(item, 'error', tx('同一隊裡有重複的座位（第十個座位寫 0）'));
        } else if (item.team.length !== sizes[r] && item.tokens.every((t) => voteToken(t))) {
          ok = false;
          say(item, 'error', tx`第 ${r + 1} 局要派 ${sizes[r]} 個人，這行寫了 ${item.team.length} 個`);
        }
        if (current.length === 5) say(item, 'error', tx`第 ${r + 1} 局已經派了 5 次。是不是漏了任務結果？`);
        const votes: string[] = [];
        for (const t of item.tokens) {
          const v = voteToken(t);
          if (v) votes.push(v);
          else {
            ok = false;
            say(item, 'error', /^[0-9]+$/.test(t)
              ? tx`看不懂「${t}」。投票標記寫成座位加 + 或 -，例如 7- 1+；如果是隊伍的座位，要連著寫`
              : tx`看不懂「${t}」。投票標記寫成座位加 + 或 -，例如 7- 1+`);
          }
        }
        const plus = new Set(votes.join(' ').match(/[0-9]+(?=\+)/g)?.join('') ?? '');
        const minus = new Set(votes.join(' ').match(/[0-9]+(?=-)/g)?.join('') ?? '');
        if (!known(item, [...plus, ...minus].join(''))) ok = false;
        const both = [...plus].filter((s) => minus.has(s));
        if (both.length > 0) {
          ok = false;
          say(item, 'error', tx`${joinItems(both)} 家同時寫了贊成和反對`);
        }
        const inTeam = [...plus].filter((s) => item.team.includes(s) && !minus.has(s));
        if (inTeam.length > 0) say(item, 'hint', tx`${joinItems(inTeam)} 家本來就在隊上，贊成不用寫。如果是反對，寫 ${inTeam.join('')}-`);
        current.push({ p: item.unknown ? { team: item.team, votes, votesUnknown: true } : { team: item.team, votes }, item, ok });
        if (item.mission) closeRound(item, item.mission);
        break;
      }
      case 'mission':
        closeRound(item, item.mission);
        break;
      case 'lake': {
        const after = rounds.length;
        const prev = lakes[lakes.length - 1];
        if (after === 0) say(item, 'error', tx('湖要寫在任務結果後面，這行沒有畫'));
        else if (prev?.after === after) say(item, 'error', tx`第 ${after} 局任務後已經用過湖，這行沒有畫`);
        else if (known(item, item.holder + item.target)) {
          if (current.length > 0) say(item, 'error', tx`湖要寫在下一局派隊前面，這裡當成第 ${after} 局任務後用的`);
          if (item.holder === item.target) say(item, 'error', tx('持湖的人和被湖的人是同一家'));
          else if (prev && item.holder !== prev.target) say(item, 'hint', tx`上一次湖給了 ${prev.target} 家，這次應該是 ${prev.target} 家用湖`);
          lakes.push({ after, holder: item.holder, target: item.target, claim: item.claim });
        }
        break;
      }
      case 'config': {
        if (n > first && first >= 0) footer = true;
        if (stopped) break;
        const seen = item.config.replace(/\?/g, '');
        if (new Set(seen).size !== seen.length) say(item, 'error', tx('六碼裡有重複的座位。順序是 刺客、莫甘娜、莫德雷德、奧伯倫、派西維爾、梅林'));
        else if (config !== null && config !== item.config) say(item, 'error', tx`前面已經寫了六碼 ${config}，跟這行不一樣`);
        else if (known(item, item.config)) config = item.config;
        break;
      }
      case 'assassin': {
        if (n > first && first >= 0) footer = true;
        if (stopped) break;
        const m = TARGET_RE.exec(item.target);
        if (m) {
          if (kill && kill !== seatOf(m[1])) say(item, 'error', tx`前面已經寫刺殺 ${kill} 家，跟這行不一樣`);
          else if (known(item, seatOf(m[1]))) kill = seatOf(m[1]);
        } else if (!NO_TARGET_RE.test(item.target)) say(item, 'error', tx('看不懂刺殺的對象。寫座位就好，例如 刺客刺殺:5'));
        break;
      }
      case 'result':
        if (n > first && first >= 0) footer = true;
        if (!stopped) word = { outcome: item.outcome, item };
        break;
      case 'name': {
        if (n > first && first >= 0) footer = true;
        if (stopped || !item.name) break;
        if (namedSeats.has(item.seat)) say(item, 'error', tx`${item.seat} 家的名字寫了兩次`);
        else if (known(item, item.seat)) names[seatIndex(item.seat)] = item.name;
        namedSeats.add(item.seat);
        break;
      }
      default:
        // 牌譜前後的標題、心得不管；夾在中間的、看起來想寫牌譜的才提醒
        if (stopped || HEADER_RE.test(item.text)) break;
        if (n > first && n < last) say(item, 'error', unreadableMessage(item.text, tx));
        else if ((first < 0 || n > last) && GAMEISH_RE.test(item.text) && !(footer && CHINESE_RE.test(item.text))) say(item, 'error', unreadableMessage(item.text, tx));
    }
  });
  checkVotes(false);
  if (current.length > 0) rounds.push({ proposals: current.map((c) => c.p), mission: '' });
  issues.sort((a, b) => a.line - b.line);
  if (rounds.length === 0) return { game: null, seats, issues };

  let outcome: RecordOutcome | '' = '';
  const w = word as { outcome: RecordOutcome; item: Item } | null;
  const merlin = config === null ? '?' : (config as string)[5];
  // 不翻：牌譜的結果值
  if (red >= 3) outcome = '三紅';
  else if (blue >= 3 && kill && merlin !== '?') outcome = kill === merlin ? '三藍死' : '三藍活';
  else if (blue >= 3 && w && w.outcome !== '三紅') outcome = w.outcome;
  if (w && (outcome ? outcome !== w.outcome : true)) {
    say(w.item, 'hint', !outcome
      ? tx('照前面的任務結果，還沒打到這個結果')
      : outcome === '三紅'
        ? tx('照任務算起來是三紅，跟這行不一樣')
        : outcome === '三藍死'
          ? tx('照任務和刺殺算起來是三藍死，跟這行不一樣')
          : tx('照任務和刺殺算起來是三藍活，跟這行不一樣'));
  }
  const game: RecordGame = {
    config: config ?? '',
    names,
    rounds,
    lakes,
    assassination: kill ?? '',
    outcome,
    category: '',
    seats,
  };
  return { game, seats, issues };
}

/** 畫得出角色（寫了六碼）。 */
export const hasRoles = (game: RecordGame): boolean => /[0-9]/.test(game.config);
export const hasNames = (game: RecordGame): boolean => game.names.some(Boolean);

/** 圖上面那一句結果（觀眾貼的局可能沒打完、沒寫刺殺，不能說成「模擬」）。 */
export function inputResultText(game: RecordGame, prefs: RecordDisplayPrefs, tx: Tx = uiTx): string {
  if (game.outcome) return resultSentence(game, prefs, tx);
  const n = game.seats ?? 10;
  const done = game.rounds.filter((r) => r.mission);
  const blue = done.filter((r, i) => !missionIsRed(r.mission, i, n)).length;
  if (blue >= 3 && game.assassination) return tx`藍方拿下三次任務；刺殺 ${seatLabel(game, game.assassination, { roles: false, names: false }, tx)}`;
  if (blue >= 3) return tx('藍方拿下三次任務');
  return done.length > 0 ? tx`打完 ${done.length} 局任務，還沒分出勝負` : tx('還沒出任務');
}

// ── 網址 ──────────────────────────────────────────────────────────────────────────────
// #draw = 打開這一頁；#draw=<編碼> = 帶著牌譜。內容只在網址的 # 後面，瀏覽器不會送到伺服器。

const DRAW_RE = /^(?:draw|record-?draw|%E7%89%8C%E8%AD%9C%E8%BD%89%E5%9C%96|牌譜轉圖)(?:[=/]([A-Za-z0-9_-]{1,20000}))?$/i;

export function encodeRecordInput(text: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function drawHash(text?: string): string {
  return text ? `#draw=${encodeRecordInput(text)}` : '#draw';
}

/** #draw → { text: null }；#draw=<編碼> → { text }（解不開也當作沒帶）；其他 → null。 */
export function parseDrawHash(hash: string | null | undefined): { text: string | null } | null {
  const m = DRAW_RE.exec((hash ?? '').replace(/^#/, '').trim());
  if (!m) return null;
  if (!m[1]) return { text: null };
  try {
    const bin = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    return { text: text.slice(0, RECORD_INPUT_MAX) };
  } catch {
    return { text: null };
  }
}
