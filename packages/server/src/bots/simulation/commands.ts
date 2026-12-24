/**
 * 模擬瓦（2026-10-14）— 指令解析，純函式（不讀檔、不連網、不記 log）。
 *
 * Edward 2026-10-14：「Line bot/dc bot 有辦法支援模擬瓦嗎? 不是練習局
 * 模擬瓦比較像是練習邏輯思考跟派隊資訊的釋放與解讀」。
 *
 *   /模擬                 隨機一題（第 1 局 2～5 家，任何角色）
 *   /模擬 派西 2          指定角色／座位（順序不拘，也可以只給其中一個；紅、藍 = 隨機紅方／藍方角色）
 *   /模擬 題 K7Q2M-4      指定題號（整群可以做同一題）；2026-11-21 起 `K7Q2M 3-5`、`K7Q2M 4家`、`K7Q2M 刺殺`、
 *                         只打局號 `K7Q2M` 也可以（「題」可以省略；`題號:K7Q2M-4` 也收），見 parseExerciseRef
 *   /派 469               作答（0 = 0 家；`4 6 9`、`4,6,9`、`4 6 10` 都可以）
 *   /區間 789=2 460=1     區間（選填；百科寫法 `7 8 9 *2 4 6 0 *1`、`12=1-2`、`3=紅`、`3 壞`、`5=好`、
 *                         `1 5 9 *1+` 也可以；各組可以重疊，跟百科「1 2 *1-2」「2 3 7 *2」一樣）
 *   /分析                 剛剛那次 /派 的完整解讀（2026-11-16：/派 只回幾好幾壞，解讀改用這個指令看）
 *   /模擬 派西 HAO        玩家題（站長 2026-12-09）：HAO 當派西維爾、輪到他派隊的真實局面（第 n 局至少 (n-1)/2 紅，見 scenario.playerSpotCondition）；
 *                         `/模擬 忠臣 ED` 同理。角色在前、後面剛好一個非數字的字（不是角色、關鍵字、題號）才當玩家暱稱
 *   /模擬 1-5～4-5、5局   從那一局第 5 次派票（尾派）／第 5 局開始（可以加角色、座位：/模擬 3-5 梅林）
 *   /模擬 4局             第 4 局隨機一次忠臣當隊長的派票（2026-11-19；加角色就出那個角色）
 *   /模擬 刺殺            刺殺題（你是刺客），/刺 座位 作答
 *   /模擬 今天            照 Threads 的每週主題出題（2026-11-16）
 *   /區間                 （不帶內容）百科AI 怎麼讀這個局面：各家紅機率、最可能的紅方、百科AI 會派的隊（Edward 2026-11-17）
 *   /公布（/解答）  /結束
 *   /公布 K7Q2M、/公布 K7Q2M-3-5   1 對 1：不用先開題，直接看那一局的答案（2026-12-24）；群組裡照舊要先開題
 *   （/下一步 2026-11-17 拿掉：打了只回一行說明）
 *   /模擬 說明            全部指令，每個一行白話（/模擬 幫助、/模擬 指令、/模擬 ? 也可以；2026-10-22）
 *
 * 斜線可以是全形「／」，指令和內容之間的空白可有可無（跟 /戰績 一樣），全形數字照收。
 * 只認這幾個指令字：`/派西 2` 不是 /派（後面不是數字 → 'usage'，沒有進行中的題目時呼叫端不回），
 * `/結束了嗎` 不是 /結束（不回）。一般聊天一律回 null。
 *
 * Edward 2026-10-14 審查修正：
 *   - 看不懂時**絕不回顯使用者打的字**（鏡像群是公開的，回顯等於機器人替人把名字貼出去），
 *     只說第幾組看不懂；
 *   - 像聊天的斜線句子不回：`/模擬什麼時候可以玩`（沒有角色、座位、題號）、`/派對 今晚`、
 *     `/區間 我覺得…`（後面沒有數字）都是 null。
 */

import type { Role } from '@avalon/shared';
import { DEFAULT_KNIGHT_ID } from '../../arena/knights';
import { resolveSimKnight } from './knightChoice';

export type SimRoleChoice = Role | 'red' | 'blue';

export interface IntervalGroup {
  /** 這一組的座位（1–10，不重複）。 */
  seats: number[];
  /** 這一組有幾紅：min–max（`*2` → 2–2；`=1-2` → 1–2）。 */
  min: number;
  max: number;
}

export type SimUsageCommand = 'start' | 'propose' | 'interval' | 'assassinate' | 'reveal' | 'lake';

export type SimCommand =
  | {
    kind: 'start'; role?: SimRoleChoice; seat?: number; player?: string; exerciseId?: string; midRound?: number; anyAttempt?: boolean; special?: 'assassin' | 'today';
    /**
     * 湖中題（`/模擬 湖`、`/模擬 湖1`，站長 2026-11-27）：拿湖的人要湖誰；`fails` = 湖前面那一局幾張失敗牌（0／1／2；null = 不限；
     * 站長 2026-12-01 改成張數，藍已經兩次成功的湖不出，見 lakeQuiz.ts）。
     */
    lake?: { fails: number | null };
    /** 只有局號（`/模擬 K7Q2M`，2026-11-21）：這一局最值得想的地方。 */
    gameId?: string;
  }
  /** /刺 座位：刺殺題的答案。 */
  | { kind: 'assassinate'; seat: number }
  /**
   * `why`：同一行後面寫的一句「為什麼」（站長 2026-11-27 出題學思考；只存私人那份試算表）。
   * `branches`：2-5＋湖（lakeBranches.ts）派隊連湖一行答（站長 2026-12-14「/派 abcd 成功湖z 一張湖x 兩張湖y」）：
   * `/派 2390 成功湖3 一張湖2 兩張湖5 因為…`；`why` 是湖後面的那一句。
   * `branchSlips`：連湖裡寫錯的那幾組（`湖3` 沒寫結果、`成功湖` 沒寫座位、`一張湖11`，#574）：回覆講出來，不當成為什麼。
   * `plainWhy`：有寫錯的湖時，座位後面的整句（不是 2-5＋湖 的題目沒有湖這一步，那整句是為什麼，#585）。
   */
  | { kind: 'propose'; team: number[]; why?: string; branches?: BranchPick[]; branchSlips?: BranchSlip[]; plainWhy?: string }
  /**
   * /湖 座位 為什麼：湖中題的答案。
   * `branches`：2-5＋湖 的舊寫法 `/湖 全藍 3`（2026-12-09；2026-12-14 起改成 /派 一行答，舊寫法照收、不再寫在任何說明裡）；
   * 有 branches 時 `seat` = 第一組的座位。
   */
  | { kind: 'lake'; seat: number; why?: string; branches?: BranchPick[] }
  /** /分析：這個決定點最後一次 /派 的完整解讀。 */
  | { kind: 'analyze' }
  | { kind: 'interval'; groups: IntervalGroup[] }
  /** /區間（不帶內容）：百科AI 怎麼讀這個局面。 */
  | { kind: 'read' }
  /** 拿掉的指令（/下一步）：回一行說明。 */
  | { kind: 'removed'; command: string }
  /** `knightId`：/公布 藿藿 這類，看那一位 AI騎士 會派什麼（名冊 id；沒有 = 預設 AI騎士_百科）。 */
  /**
   * `gameId`：/公布 2JQTY-3-5 這類帶題號的（2026-12-01 群組）：只公布那一局的題目，現在這題不是那一局就講明。
   * `exerciseId`：題號有寫位置時的正式題號。只有打的人自己看得到回覆時（1 對 1），沒開題也直接公布這一局（站長 2026-12-24，session.ts revealDirect）。
   */
  | { kind: 'reveal'; knightId?: string; gameId?: string; exerciseId?: string }
  | { kind: 'end' }
  /** /模擬 說明：全部指令的白話說明。 */
  | { kind: 'help' }
  /** 是模擬指令，但內容看不懂；`problem` 是給使用者看的一句話。 */
  | { kind: 'usage'; command: SimUsageCommand; problem?: string };

/** 對開著的題目做的事（/派 /分析 /區間 /公布 /結束，以及看不懂的 /派、/區間）。 */
export function isFollowUpCommand(cmd: SimCommand): boolean {
  return isCoAnswerable(cmd) || cmd.kind === 'removed' || (cmd.kind === 'usage' && cmd.command !== 'start');
}

/**
 * 可以幫別人的題目代答的指令：只有**寫對的** /派 /區間 /公布 /結束（2026-10-22 審查修正）。
 * 看不懂的 /派、/區間（像聊天的斜線句子）不代答：自己沒開題的人打的照舊不回、照舊同步、不延長別人的題目。
 */
export function isCoAnswerable(cmd: SimCommand): boolean {
  return cmd.kind === 'propose' || cmd.kind === 'assassinate' || cmd.kind === 'lake' || cmd.kind === 'analyze' || cmd.kind === 'interval' || cmd.kind === 'read' || cmd.kind === 'reveal' || cmd.kind === 'end';
}

/** /模擬 後面的「說明」字：說明、幫助、指令、?（全形也可以）。 */
const HELP_WORDS = new Set(['說明', '说明', '幫助', '帮助', '指令', '?', '？', 'help']);

/** 指令字（長的在前：模擬瓦 先於 模擬）。chatExport/rows.ts 也用它認出打字的指令。 */
export const SIM_COMMAND_RE = /^[/／]\s*(模擬瓦|模拟瓦|模擬|模拟|區間|区间|下一步|公布|解答|結束|结束|分析|刺殺|刺杀|刺|派|湖)/u;

const FULL_RE = /^\/\s*(模擬瓦|模拟瓦|模擬|模拟|區間|区间|下一步|公布|解答|結束|结束|分析|刺殺|刺杀|刺|派|湖)(.*)$/su;

/** 「為什麼」最多存幾個字（一行）。 */
export const SIM_WHY_MAX = 200;

/**
 * `/派 135 因為 2家…`、`/湖 7 他第一局…`：前面的座位、後面的一句為什麼（站長 2026-11-27）。
 * 只有座位 → why 沒有；後面的字去頭尾空白、換行變空白、最多 SIM_WHY_MAX 字。
 */
export function splitAnswerWhy(rest: string): { seats: string; why?: string } {
  const m = /^([0-9\s,、;；/]*)(.*)$/su.exec(rest.normalize('NFKC'));
  const seats = (m?.[1] ?? '').trim();
  const why = clipWhy(m?.[2] ?? '');
  return why ? { seats, why } : { seats };
}

/** 全形轉半形、換行和連續的空白併成一格。讀湖的正規表示式有好幾段 `\s*` 疊在一起，不先併的話一則幾千個空白的訊息會算上好幾分鐘。 */
function oneLine(raw: string | null | undefined): string {
  return (raw ?? '').normalize('NFKC').replace(/\s+/gu, ' ');
}

/** 一句為什麼：換行變空白、去掉開頭的標點、最多 SIM_WHY_MAX 字；空的 → undefined。 */
export function clipWhy(raw: string | null | undefined): string | undefined {
  const t = oneLine(raw).replace(/^[：:，,。.\-—]+/u, '').trim();
  return t ? [...t].slice(0, SIM_WHY_MAX).join('') : undefined;
}

// ─── 2-5＋湖的分支（lakeBranches.ts，2026-12-09） ─────────────────────────

/** 三個分支：前一局（第 2 局）幾張失敗。 */
export type BranchFails = 0 | 1 | 2;
export const BRANCH_FAILS: readonly BranchFails[] = [0, 1, 2];

/** 一次分支作答：哪一個結果、湖誰。 */
export interface BranchPick {
  fails: BranchFails;
  seat: number;
}

/**
 * /派 連湖寫錯的一組（#574）：`湖3`（沒寫成功／一張／兩張）、`成功湖`（沒寫座位，`成功湖 1張湖2` 的 1 是下一組的）、
 * `一張湖11`、`湖11`（沒有這個座位）。`seat` 是打的字（回覆照打的寫）。
 */
export type BranchSlip =
  | { kind: 'noResult'; seat: string }
  | { kind: 'noSeat'; fails: BranchFails }
  | { kind: 'badSeat'; fails?: BranchFails; seat: string };

/** 分支字 → 幾張失敗：成功、全藍、藍、沒失敗、0張；1張、一張、一失敗、1失敗；2張、兩張失敗…；看不懂 null。 */
export function parseBranchWord(raw: string): BranchFails | null {
  const t = (raw ?? '').normalize('NFKC').replace(/\s+/gu, '');
  if (/^(成功|全成功|全藍|全蓝|藍|蓝|沒有?失敗|没有?失败|無失敗|无失败|零失敗|零失败|0張(失敗|失败|敗|败)?|0张(失敗|失败|敗|败)?|0(失敗|失败|敗|败))$/u.test(t)) return 0;
  const m = /^([12一二兩两])(?:張|张)?(?:失敗|失败|敗|败)?$/u.exec(t);
  if (!m || (!/[張张敗败]/u.test(t))) return null;
  return m[1] === '1' || m[1] === '一' ? 1 : 2;
}

/**
 * 一段開頭的分支字＋座位（`成功湖3`、`一張 湖2`、`兩張湖7`；舊的 /湖 寫法 `全藍 3`、`1失敗:5`）。座位後面緊接著數字開頭的下一個分支字
 * （`成功湖31張湖2`）也可以；其他緊接著的數字不行（`成功湖12` 看不懂；`成功湖13張` 的 13 不是 1家：分支字只有 0–2 開頭；
 * /派 連湖的下一組還要接「湖」，`成功湖12張` 的 12 也不是 1家）。座位寫了「家／號」就到那裡為止（`成功湖1家2張` = 成功湖1家）。
 * 座位 0–2 後面緊接著「張／失敗」時那個數字是下一組的分支字（`成功湖 1張湖2` = 成功湖沒寫座位、一張湖2，#574），不是座位；
 * 10 一定是 0家（`成功湖10 失敗湖5` 不拆成 成功湖1、0失敗湖5）。「湖」和座位中間可以有冒號（`成功湖:3`）。
 */
const BRANCH_WORD_SRC = '(成功|全成功|全藍|全蓝|藍|蓝|沒有?失敗|没有?失败|無失敗|无失败|零失敗|零失败|[0-2一二兩两]\\s*(?:張|张)\\s*(?:失敗|失败|敗|败)?|[0-2一二兩两]\\s*(?:失敗|失败|敗|败))';
const CARD_SRC = '(?:張|张|失敗|失败|敗|败)';
/** 座位後面接的是下一組的分支字（`1張湖2`、`1 張湖2`：後面真的接「湖」才算；`成功湖2張三可疑` 的 2 是座位）。 */
const NEXT_WORD_SRC = '\\s*(?:(?:張|张)\\s*(?:失敗|失败|敗|败)?|(?:失敗|失败|敗|败))\\s*[：:=]?\\s*湖';
const LAKE_SRC = '湖(?:\\s*[：:=])?';
/** `next`：座位後面緊接著的 0–2 要接什麼才算下一組的分支字。 */
const pairRe = (lake: string, next: string): RegExp => new RegExp(`^\\s*${BRANCH_WORD_SRC}\\s*[：:=]?\\s*${lake}\\s*(10|[3-9]|[0-2](?!${NEXT_WORD_SRC}))\\s*(?:[家號号]|(?![3-9]|[0-2](?!${next})))\\s*[,，、;；/]?`, 'u');
const BRANCH_PAIR_RE = pairRe(`(?:${LAKE_SRC})?`, `\\s*${CARD_SRC}`);
/** /派 連湖用的：一定要寫「湖」（`/派 2890 沒失敗 3家好` 的「沒失敗 3」是為什麼，不是湖），下一組也是。 */
const BRANCH_PAIR_LAKE_RE = pairRe(LAKE_SRC, NEXT_WORD_SRC);
/**
 * 寫錯的一組裡打的座位（一串數字）：最後一個數字是 0–2、後面接「張／失敗」和「湖」時，它是下一組的分支字，不算在座位裡
 * （`湖112張湖5` = 湖11、兩張湖5，#585）；整串剛好是 10 就是 0家，跟寫對的那一邊一樣。
 */
const SLIP_SEAT_SRC = `(10(?![0-9])|[0-9]+(?![3-9]|[0-2](?!${NEXT_WORD_SRC})|(?<=[0-2])${NEXT_WORD_SRC}))`;
/** /派 連湖寫錯的一組（#574）：`湖3`（沒寫結果）。 */
const SLIP_NO_RESULT_RE = new RegExp(`^\\s*${LAKE_SRC}\\s*${SLIP_SEAT_SRC}\\s*[家號号]?\\s*[,，、;；/]?`, 'u');
/** `成功湖`（沒寫座位）、`一張湖11`（沒有這個座位）。 */
const SLIP_WORD_RE = new RegExp(`^\\s*${BRANCH_WORD_SRC}\\s*[：:=]?\\s*${LAKE_SRC}(?:\\s*${SLIP_SEAT_SRC}\\s*[家號号]?)?\\s*[,，、;；/]?`, 'u');

/** 開頭是寫錯的一組湖 → 哪裡錯、用掉幾個字；不是 → null。 */
function branchSlipAt(t: string): { slip: BranchSlip; length: number } | null {
  const bare = SLIP_NO_RESULT_RE.exec(t);
  // 沒寫結果、座位也不對（`湖11`）：先講座位不對。
  if (bare) return { slip: /^(?:[0-9]|10)$/u.test(bare[1]) ? { kind: 'noResult', seat: bare[1] } : { kind: 'badSeat', seat: bare[1] }, length: bare[0].length };
  const m = SLIP_WORD_RE.exec(t);
  const fails = m ? parseBranchWord(m[1]) : null;
  if (!m || fails === null) return null;
  return { slip: m[2] ? { kind: 'badSeat', fails, seat: m[2] } : { kind: 'noSeat', fails }, length: m[0].length };
}

/**
 * 一段文字開頭是不是分支作答：一組或幾組「分支字 座位」，後面可以接一句為什麼（`成功湖3 一張湖2 兩張湖5 因為…`）。
 * 不是分支寫法（開頭不是分支字）→ null。同一個分支寫兩次 → 後面的算數。
 * `needLake`（/派 連湖）：寫錯的那幾組（`湖3`、`成功湖`、`一張湖11`）記在 `slips`、跳過去接著讀（#574），不會把後面寫對的變成為什麼。
 * `rest` 先用 oneLine 整理過（一則只整理一次：branchSplit 會從好幾個地方試）。
 */
export function parseBranchPicks(rest: string, opts: { needLake?: boolean } = {}): { picks: BranchPick[]; slips: BranchSlip[]; tail: string } | null {
  let t = rest;
  const got = new Map<BranchFails, number>();
  const slips: BranchSlip[] = [];
  const re = opts.needLake ? BRANCH_PAIR_LAKE_RE : BRANCH_PAIR_RE;
  for (;;) {
    const m = re.exec(t);
    const fails = m ? parseBranchWord(m[1]) : null;
    if (m && fails !== null) {
      got.set(fails, m[2] === '0' || m[2] === '10' ? 10 : Number(m[2]));
      t = t.slice(m[0].length);
      continue;
    }
    const slip = opts.needLake ? branchSlipAt(t) : null;
    if (!slip) break;
    slips.push(slip.slip);
    t = t.slice(slip.length);
  }
  if (got.size === 0 && slips.length === 0) return null;
  const picks = BRANCH_FAILS.filter((f) => got.has(f)).map((f) => ({ fails: f, seat: got.get(f) as number }));
  return { picks, slips, tail: t };
}

/** 角色別名 → 角色（長的先比）。 */
const ROLE_ALIASES: ReadonlyArray<readonly [string, SimRoleChoice]> = ([
  // 2026-11-21（玩家回饋「/模擬 奧伯5」不認得）：補上常見的短寫與同音字（奧伯、歐伯倫、莫甘、娜娜、莫德雷、魔德、派西維…）。
  ['派西維爾', 'percival'], ['派西维尔', 'percival'], ['派西瓦爾', 'percival'], ['派西瓦尔', 'percival'], ['派西維', 'percival'], ['派西维', 'percival'],
  ['派希維爾', 'percival'], ['派希维尔', 'percival'], ['派西', 'percival'], ['派希', 'percival'], ['派', 'percival'],
  // 2026-11-30（群組裡「/模擬 3-5 派西威爾」「/模擬 0雜」都回用法）：威／維 同音、雜魚 只打一個字。
  ['派西威爾', 'percival'], ['派西威尔', 'percival'], ['派西威', 'percival'], ['派希威爾', 'percival'], ['派希威尔', 'percival'],
  ['梅林', 'merlin'], ['梅', 'merlin'],
  ['忠臣', 'loyal'], ['雜魚', 'loyal'], ['杂鱼', 'loyal'], ['雜', 'loyal'], ['杂', 'loyal'], ['忠', 'loyal'],
  ['刺客', 'assassin'], ['刺', 'assassin'],
  ['莫甘娜', 'morgana'], ['魔甘娜', 'morgana'], ['摩甘娜', 'morgana'], ['莫甘', 'morgana'], ['魔甘', 'morgana'], ['娜娜', 'morgana'], ['娜', 'morgana'],
  ['莫德雷德', 'mordred'], ['默德雷德', 'mordred'], ['莫德雷', 'mordred'], ['默德雷', 'mordred'], ['莫德', 'mordred'], ['默德', 'mordred'], ['魔德', 'mordred'], ['德', 'mordred'],
  ['奧伯倫', 'oberon'], ['奥伯伦', 'oberon'], ['奧柏倫', 'oberon'], ['奥柏伦', 'oberon'], ['歐伯倫', 'oberon'], ['欧伯伦', 'oberon'],
  ['奧伯龍', 'oberon'], ['奥伯龙', 'oberon'], ['奧伯', 'oberon'], ['奥伯', 'oberon'], ['奧柏', 'oberon'], ['奥柏', 'oberon'], ['歐伯', 'oberon'], ['欧伯', 'oberon'],
  ['奧', 'oberon'], ['奥', 'oberon'],
  ['紅方', 'red'], ['红方', 'red'], ['壞人', 'red'], ['坏人', 'red'], ['紅', 'red'], ['红', 'red'],
  ['藍方', 'blue'], ['蓝方', 'blue'], ['好人', 'blue'], ['藍', 'blue'], ['蓝', 'blue'],
] as Array<[string, SimRoleChoice]>).sort((a, b) => b[0].length - a[0].length);

/** 角色的中文全名（回覆用）。 */
export const ROLE_ZH: Readonly<Record<Role, string>> = {
  merlin: '梅林',
  percival: '派西維爾',
  loyal: '忠臣',
  assassin: '刺客',
  morgana: '莫甘娜',
  mordred: '莫德雷德',
  oberon: '奧伯倫',
  minion: '爪牙',
};

/** 文字 → 角色選擇，或 null。 */
export function parseRoleChoice(raw: string): SimRoleChoice | null {
  const t = (raw ?? '').normalize('NFKC').trim();
  for (const [alias, role] of ROLE_ALIASES) if (t === alias) return role;
  return null;
}

/** Crockford base32 的局號字元（題號前半段）。 */
const GAME_CODE = '[0-9A-HJKMNP-TV-Z]{5,8}';

/** I/L 當 1、O 當 0，不分大小寫。 */
function crockfordUpper(raw: string): string {
  return (raw ?? '').normalize('NFKC').trim().toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0');
}

/**
 * Crockford base32：題號裡 I/L 當 1、O 當 0，不分大小寫。
 * `K7Q2M-4`（4 家的第一個決定）或 `K7Q2M-3-5`（第 3 局第 5 次開始，2026-11-16）。
 */
export function normalizeExerciseId(raw: string): string | null {
  const t = crockfordUpper(raw);
  return new RegExp(`^${GAME_CODE}-(?:[0-9]|[1-5]-[1-5]|A)$`).test(t) ? t : null;
}

/** 局號（題號前半段，例如 `K7Q2M`），或 null。 */
export function normalizeGameCode(raw: string): string | null {
  const t = crockfordUpper(raw);
  return new RegExp(`^${GAME_CODE}$`).test(t) ? t : null;
}

/**
 * 題號的寫法（2026-11-21，玩家回饋：想跳到同一局的別的時間點，打 `K7Q2M 3-5`、`K7Q2M-5 1-1` 都回用法）。
 * 題號 = **局號 + 位置**，中間空白或 `-` 都可以：
 *   - `K7Q2M 3-5`／`K7Q2M-3-5`：第 3 局第 5 次（坐那一次的隊長）；`1-1`～`5-5` 都可以；
 *   - `K7Q2M 4家`／`K7Q2M 4`／`K7Q2M-4`：4 家第一次派票（舊寫法照舊）；
 *   - `K7Q2M 刺殺`／`K7Q2M-A`：刺殺題；
 *   - `K7Q2M L1`／`K7Q2M-L1`／`K7Q2M 湖1`：那一局第 1 次湖的湖中題（2026-12-02）；
 *   - 只打 `K7Q2M`：這一局最值得想的地方（跟什麼都沒指定的 /模擬 同一套評分）；
 *   - 舊題號後面再接位置（`K7Q2M-4 3-5`）：換到那個位置（同一局）。
 * 回傳：`exerciseId`（正式題號，`K7Q2M-3-5` 這種，Threads 與題庫用的同一個）、`gameId`（只有局號），
 * 或 `problem`（局號看得懂、位置看不懂）。不像題號 → null。
 */
export type ExerciseRef = { exerciseId: string } | { gameId: string } | { problem: string };

/** 題號後半段（位置）→ 正式題號的尾巴（`4`、`3-5`、`A`、`L1`），看不懂 null。 */
function spotSuffix(raw: string): string | null {
  const t = raw.normalize('NFKC').trim();
  if (/^(?:A|a|刺殺|刺杀|刺殺題|刺)$/u.test(t)) return 'A';
  // 湖中題（2026-12-02，「同樣局面的其他局」會推薦湖中題）：`K7Q2M L1`（第 1 次湖），`湖1` 也可以。
  const lake = /^(?:[Ll]|湖中?)\s*([1-3])$/u.exec(t);
  if (lake) return `L${lake[1]}`;
  const stage = /^([1-5])\s*[-－~～]\s*([1-5])$/u.exec(t);
  if (stage) return `${stage[1]}-${stage[2]}`;
  const seat = /^(10|[0-9])\s*[家號号]?$/u.exec(t);
  if (seat) return seat[1] === '10' ? '0' : seat[1];
  return null;
}

export const SAME_GAME_HINT = '同一局換位置：題號後面空一格寫位置，例如 /模擬 K7Q2M 3-5（第 3 局第 5 次）、/模擬 K7Q2M 4家（4家第一次派票）、/模擬 K7Q2M 刺殺；只打 /模擬 K7Q2M = 這局最值得想的地方';

export function parseExerciseRef(raw: string): ExerciseRef | null {
  const t = (raw ?? '').normalize('NFKC').trim();
  const whole = normalizeExerciseId(t);
  if (whole) return { exerciseId: whole };
  const m = /^([0-9A-Za-z]{5,8})(.*)$/su.exec(t);
  const code = m ? normalizeGameCode(m[1]) : null;
  if (!m || !code) return null;
  const rest = m[2];
  if (!rest.trim()) return { gameId: code };
  // 舊題號（K7Q2M-4、K7Q2M-A）後面再接位置：位置算數（同一局）。
  const after = /^-(?:10|[0-9]|[Aa])\s+(.+)$/su.exec(rest) ?? /^[-\s]+(.+)$/su.exec(rest);
  if (!after) return null;
  const suffix = spotSuffix(after[1]);
  return suffix ? { exerciseId: `${code}-${suffix}` } : { problem: SAME_GAME_HINT };
}

/**
 * `/模擬 1-5`～`4-5`（尾派）、`4局`（第 4 局任何一次，2026-11-19）、`5局`（第 5 局）的局面字（-、－、~ 都可以）。
 * 後面直接接角色也可以（`/模擬 3-5派西`，2026-11-30 群組裡打了回用法）。
 */
const MID_RE = /(?:^|\s)(?:([1-4])\s*[-－~～]\s*5|(?:第\s*)?([45四五])\s*局)(?=\s|$|[^\d\s\-－~～家號号])/u;

/** `/模擬 刺殺`、`/模擬 今天`（只能單獨用）。 */
const SPECIAL_WORDS: ReadonlyMap<string, 'assassin' | 'today'> = new Map([
  ['刺殺', 'assassin'], ['刺杀', 'assassin'], ['刺殺題', 'assassin'],
  ['今天', 'today'], ['今日', 'today'], ['本日', 'today'],
]);

/** 座位字：1–9、0 或 10 → 1–10。 */
function seatOfToken(tok: string): number | null {
  if (tok === '10' || tok === '0') return 10;
  if (/^[1-9]$/.test(tok)) return Number(tok);
  return null;
}

/**
 * 座位字串 → 座位。`469`、`4 6 9`、`4,6,9`、`4、6、9`、`4 6 10`：用分隔符號分開的
 * 一段剛好是 `10` 也當成 0 家（第十個座位），其他每個數字一個座位（0 = 0 家）。
 * 有數字以外的字 → null。重複座位照樣回傳（呼叫端檢查）。
 */
export function parseSeatDigits(raw: string): number[] | null {
  const t = (raw ?? '').normalize('NFKC').trim();
  if (!t || !/^[0-9\s,、;；/]+$/u.test(t)) return null;
  const seats: number[] = [];
  for (const tok of t.split(/[\s,、;；/]+/u).filter(Boolean)) {
    if (tok === '10') { seats.push(10); continue; }
    for (const ch of tok) seats.push(ch === '0' ? 10 : Number(ch));
  }
  return seats;
}

/**
 * /派 的內容 → 隊伍，或看不懂的原因。人數由呼叫端依局數檢查。
 * 座位後面空一格接一句中文說明也可以（`/派 2890 不出失敗`、`/派 2390 一張湖2 兩張湖5`，2026-11-30 群組裡第一種回用法）：
 * 只看前面的座位，說明不管。
 */
export function parseTeam(raw: string): { team: number[] } | { problem: string } {
  const noted = /^\s*([0-9][0-9\s,、;；/]*?)\s+(?=\p{Script=Han})/u.exec((raw ?? '').normalize('NFKC'));
  const seats = parseSeatDigits(noted ? noted[1] : raw);
  if (!seats || seats.length === 0) return { problem: '請在 /派 後面寫座位，例如 /派 123（0 家寫 0）' };
  if (new Set(seats).size !== seats.length) return { problem: '同一個座位寫了兩次' };
  return { team: [...seats].sort((a, b) => a - b) };
}

/**
 * /派 的內容 → 派票作答（LINE 的 /派、Discord 的 /派 隊伍:）。座位後面空一格接中文（#246：/派 2890 不出失敗）→ 隊伍照座位，
 * 那句話當「為什麼」存起來（2026-11-27 出題學思考）。2-5＋湖（站長 2026-12-14）：座位後面先接湖
 * `/派 2390 成功湖3 一張湖2 兩張湖5 因為…` → `branches`，湖後面的才是為什麼。寫錯的那幾組（`湖3`、`成功湖`、`一張湖11`，#574）
 * → `branchSlips`，也不算為什麼；有寫錯的湖時，`plainWhy` 留著整句（不是 2-5＋湖 的題目，`/派 1450 湖3 說好`、
 * `/派 1450 湖3 兩張湖5 說好` 都是一句為什麼，#585）。
 */
export function parseProposeArgs(rest: string): Extract<SimCommand, { kind: 'propose' }> | Extract<SimCommand, { kind: 'usage' }> {
  const t = oneLine(rest);
  const split = branchSplit(t);
  const r = parseTeam(split ? split.seats : t);
  if (!('team' in r)) return { kind: 'usage', command: 'propose', problem: r.problem };
  if (split) {
    const { picks, slips, tail } = split.picked;
    const why = clipWhy(tail);
    const plainWhy = slips.length ? clipWhy(t.slice(split.at)) : undefined;
    return {
      kind: 'propose',
      team: r.team,
      ...(picks.length ? { branches: picks } : {}),
      ...(slips.length ? { branchSlips: slips } : {}),
      ...(why ? { why } : {}),
      ...(plainWhy ? { plainWhy } : {}),
    };
  }
  const why = clipWhy(/^\s*[0-9][0-9\s,、;；/]*?\s+(?=\p{Script=Han})(.+)$/su.exec(t)?.[1]);
  return why ? { kind: 'propose', team: r.team, why } : { kind: 'propose', team: r.team };
}

interface BranchSplit { seats: string; at: number; picked: { picks: BranchPick[]; slips: BranchSlip[]; tail: string } }

/**
 * `2390 成功湖3 …`、`2390 1張湖2 …`：座位後面（空白之後）從哪裡開始是湖。分支字可能是數字開頭（`1張`、`2張失敗`），所以在座位那一段的
 * 每一個空白、標點後面都試一次（`1 2 3 0` 這種純座位不會被當成湖：數字開頭的分支字一定要接「張」或「失敗」）；座位後面沒空白、直接接中文開頭的
 * 分支字（`2390成功湖3`）也可以。沒有湖 → null。`at` = 湖從第幾個字開始（前面是座位和分隔）。
 */
function branchSplit(t: string): BranchSplit | null {
  const lead = /^\s*[0-9][0-9\s,、;；/]*/u.exec(t)?.[0] ?? '';
  const cuts = [...lead.matchAll(/[\s,、;；/]+/gu)].map((m) => ({ seatsEnd: m.index ?? 0, at: (m.index ?? 0) + m[0].length }));
  if (lead && !/\s$/u.test(lead)) {
    cuts.push({ seatsEnd: lead.length, at: lead.length });
    // `23901張湖2`：最後一個數字是分支字（1張／2張）的開頭。
    if (/[0-9]$/u.test(lead)) cuts.push({ seatsEnd: lead.length - 1, at: lead.length - 1 });
  }
  // 寫對的湖優先：這一刀只讀到寫錯的、後面的刀讀得到寫對的 → 用後面的。
  let slipsOnly: BranchSplit | null = null;
  for (const { seatsEnd, at } of cuts) {
    const picked = parseBranchPicks(t.slice(at), { needLake: true });
    if (!picked || !t.slice(0, seatsEnd).trim()) continue;
    if (picked.picks.length) return { seats: t.slice(0, seatsEnd), at, picked };
    slipsOnly ??= { seats: t.slice(0, seatsEnd), at, picked };
  }
  return slipsOnly;
}

/** 紅數：`2`、`1-2`（`~`、`～`、`到` 也可以）、`1+`（至少 1）。 */
const COUNT_RE = /^(\d{1,2})(?:\s*(?:[-~～到]\s*(\d{1,2})|(\+)))?$/u;

/**
 * /區間 的內容 → 各組。每組 = 座位 + `=k` 或 `*k`（k 可以是 `1-2` 這種範圍、`1+`（至少），
 * 或 `紅`（全紅）、`好`（全好）），或座位直接接 `紅`／`壞`／`好`（百科：「3 壞」）。
 * 各組可以重疊（百科 4家：「1 2 *1-2」「2 3 7 *2」）。看不懂時只說第幾組，不回顯打的字。
 */
export function parseInterval(raw: string): { groups: IntervalGroup[] } | { problem: string } {
  const t = (raw ?? '').normalize('NFKC').replace(/[壞坏]/g, '紅').replace(/红/g, '紅').trim();
  if (!t) return { problem: '請寫區間，例如 /區間 789=2 460=1' };
  const groups: IntervalGroup[] = [];
  const re = /([0-9][0-9\s,、]*?)\s*(?:[=*]\s*(\d{1,2}\s*(?:[-~～到]\s*\d{1,2}|\+)?|紅|好)|(紅|好))/gu;
  const unreadable = (): { problem: string } => ({ problem: `第 ${groups.length + 1} 組看不懂（每組寫成 789=2、7 8 9 *2 或 3 紅）` });
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t)) !== null) {
    if (t.slice(last, m.index).trim()) return unreadable();
    last = re.lastIndex;
    const spec = (m[2] ?? m[3] ?? '').trim();
    const seats = parseSeatDigits(m[1]);
    if (!seats || seats.length === 0) return unreadable();
    if (new Set(seats).size !== seats.length) return { problem: `第 ${groups.length + 1} 組裡座位重複` };
    let min: number;
    let max: number;
    if (spec === '紅') { min = seats.length; max = seats.length; }
    else if (spec === '好') { min = 0; max = 0; }
    else {
      const c = COUNT_RE.exec(spec);
      if (!c) return unreadable();
      min = Number(c[1]);
      max = c[3] ? Math.min(seats.length, 4) : c[2] === undefined ? min : Number(c[2]);
      if (min > max) [min, max] = [max, min];
    }
    if (max > seats.length) return { problem: `${seats.map((s) => (s === 10 ? 0 : s)).join('')} 只有 ${seats.length} 人，不會有 ${max} 紅` };
    if (max > 4) return { problem: '全場只有 4 紅' };
    groups.push({ seats: [...seats].sort((a, b) => a - b), min, max });
    if (groups.length > 10) return { problem: '最多 10 組' };
  }
  if (t.slice(last).trim()) return unreadable();
  if (groups.length === 0) return { problem: '請寫區間，例如 /區間 789=2 460=1' };
  return { groups };
}

/** 題號（parseExerciseRef 的結果）→ 開題指令；不像題號或位置看不懂 → 用法。 */
export function refCommand(ref: ExerciseRef | null): SimCommand {
  if (ref && 'exerciseId' in ref) return { kind: 'start', exerciseId: ref.exerciseId };
  if (ref && 'gameId' in ref) return { kind: 'start', gameId: ref.gameId };
  return { kind: 'usage', command: 'start', problem: ref ? ref.problem : `題號長得像 K7Q2M-4 或 K7Q2M 3-5。${SAME_GAME_HINT}` };
}

/** 玩家暱稱最多幾個字（跟網站戰績的名字上限一樣：seatNames.SEAT_NAME_MAX）。 */
export const PLAYER_NAME_MAX = 20;

/** `/模擬 湖`、`湖1` 這類整段就是湖中題的寫法（parseStartArgs 與玩家暱稱共用）。 */
const LAKE_WORD_RE = /^湖中?\s*(?:([0-2])\s*(?:張|张)?\s*(?:失敗|失败|敗)?)?$/u;

/**
 * 玩家題（`/模擬 派西 HAO`，站長 2026-12-09）的暱稱：一個非數字的字，而且不是現有的關鍵字。
 * 不能是：純數字（座位）、角色別名、說明字、刺殺／今天、湖中題、局面字（3-5、4局）、題號（K7Q2M、K7Q2M-4；局號都有數字）、`題…`／`#…`。
 * 通過 → 整理過的暱稱（NFKC、去頭尾空白）；不行 → null。比對時不分大小寫由 scenario.selectPlayerSpot 做。
 */
export function playerNameToken(raw: string): string | null {
  const t = (raw ?? '').normalize('NFKC').trim();
  if (!t || [...t].length > PLAYER_NAME_MAX || /[\s/\\]/u.test(t)) return null;
  if (/^\d+\s*[家號号]?$/u.test(t)) return null;
  if (parseRoleChoice(t) !== null || HELP_WORDS.has(t.toLowerCase()) || SPECIAL_WORDS.has(t) || LAKE_WORD_RE.test(t)) return null;
  // 局號（K7Q2M）有數字；純字母的 5～8 字（Qwerty）算暱稱，真的不是玩家就回「找不到這位玩家」。
  if (MID_RE.test(t) || normalizeExerciseId(t) || (/\d/u.test(t) && normalizeGameCode(t))) return null;
  if (/^(?:題號?|题号?|#)/u.test(t)) return null;
  return t;
}

/**
 * /模擬 後面的內容。照段落看：數字（可以接「家」）是座位、其他字要剛好是角色別名。
 * 一個都認不得（`/模擬什麼時候可以玩`）→ null，當一般聊天；認得一部分 → 用法。
 */
function parseStartArgs(rest: string): SimCommand | null {
  const t = rest.normalize('NFKC').trim();
  if (!t) return { kind: 'start' };
  if (HELP_WORDS.has(t.toLowerCase())) return { kind: 'help' };
  // `題號:K7Q2M-3-5`（Discord 選項的寫法）也收：首頁每日一題「複製到群組」複製的就是這一種，LINE、Discord 用同一段字。
  const byId = /^(?:題號?|题号?|#)\s*:?\s*(.+)$/su.exec(t);
  if (byId) return refCommand(parseExerciseRef(byId[1]));
  // 不加「題」也可以：開頭是局號（裡面有英文字母，免得跟座位數字混在一起）或完整的舊題號。
  if (normalizeExerciseId(t) || /^(?=[0-9]*[A-Za-z])[0-9A-Za-z]{5,8}(?:$|[-\s])/u.test(t)) {
    const ref = parseExerciseRef(t);
    if (ref) return refCommand(ref);
  }

  // 湖中題（站長 2026-11-27）：/模擬 湖、/模擬 湖0、湖1、湖2 = 前一局 0／1／2 張失敗（2026-12-01 起是失敗牌張數，lakeQuiz.ts）。
  const lake = LAKE_WORD_RE.exec(t);
  if (lake) return { kind: 'start', lake: { fails: lake[1] === undefined ? null : Number(lake[1]) } };

  const special = SPECIAL_WORDS.get(t);
  if (special) return { kind: 'start', special };
  if ([...SPECIAL_WORDS.keys()].some((w) => t.split(/\s+/u).includes(w))) return { kind: 'usage', command: 'start' };

  // 局面（1-5～4-5、5局）：先拿掉局面字，剩下的照角色、座位讀（`/模擬 3-5 梅林`）。
  const mid = MID_RE.exec(t);
  if (mid) {
    const others = t.replace(MID_RE, ' ').trim();
    const parsed = others ? parseStartArgs(others) : { kind: 'start' as const };
    if (!parsed) return { kind: 'usage', command: 'start' };
    if (parsed.kind !== 'start' || parsed.exerciseId || parsed.gameId || parsed.midRound !== undefined || parsed.special) return { kind: 'usage', command: 'start' };
    if (mid[1]) return { ...parsed, midRound: Number(mid[1]) };
    return mid[2] === '4' || mid[2] === '四' ? { ...parsed, midRound: 4, anyAttempt: true } : { ...parsed, midRound: 5 };
  }

  // 玩家題（站長 2026-12-09）：角色在前、後面剛好一個玩家暱稱（`派西 HAO`）；暱稱不能是現有關鍵字或題號，見 playerNameToken。
  const words = t.split(/\s+/u);
  if (words.length === 2) {
    const asRole = parseRoleChoice(words[0]);
    const player = asRole ? playerNameToken(words[1]) : null;
    if (asRole && player) return { kind: 'start', role: asRole, player };
  }

  let role: SimRoleChoice | undefined;
  let seat: number | undefined;
  let recognized = false;
  let junk = false;
  for (const m of t.matchAll(/(\d+)\s*[家號号]?|([^\d\s,、]+)/gu)) {
    if (m[1] !== undefined) {
      // 數字一定是想選座位（`/模擬 11` 給用法，不是聊天）。
      recognized = true;
      const s = seatOfToken(m[1]);
      if (s === null || seat !== undefined) junk = true;
      else seat = s;
      continue;
    }
    const r = parseRoleChoice(m[2]);
    if (r === null || role !== undefined) { junk = true; continue; }
    role = r;
    recognized = true;
  }
  if (junk) return recognized ? { kind: 'usage', command: 'start' } : null;
  return { kind: 'start', ...(role ? { role } : {}), ...(seat !== undefined ? { seat } : {}) };
}

/**
 * 一段聊天文字 → 模擬指令，或 null（不是模擬指令，呼叫端照一般聊天處理、不回）。
 */
export function parseSimCommand(text: string): SimCommand | null {
  const m = FULL_RE.exec((text ?? '').normalize('NFKC').trim());
  if (!m) return null;
  const rest = m[2];
  // `/派對 今晚`、`/區間 我覺得…`：後面有字但沒有任何數字 → 聊天，不是作答。
  const chatty = rest.trim() !== '' && !/[0-9]/.test(rest);
  switch (m[1]) {
    case '模擬瓦':
    case '模拟瓦':
    case '模擬':
    case '模拟':
      return parseStartArgs(rest);
    case '派': {
      if (chatty) return null;
      return parseProposeArgs(rest);
    }
    case '湖': {
      // `/湖中女神好難`：沒有數字 → 聊天。
      if (chatty || rest.trim() === '') return null;
      // 2-5＋湖 的舊寫法（2026-12-09）：`/湖 全藍 3`、`/湖 1失敗 5 2失敗 7 因為…`（分支字在前）。照收，說明裡只寫 /派 一行答。
      const branched = parseBranchPicks(oneLine(rest));
      if (branched) {
        const bwhy = clipWhy(branched.tail);
        return { kind: 'lake', seat: branched.picks[0].seat, branches: branched.picks, ...(bwhy ? { why: bwhy } : {}) };
      }
      const { seats, why } = splitAnswerWhy(rest);
      const picked = parseSeatDigits(seats);
      if (!picked || picked.length !== 1) return { kind: 'usage', command: 'lake', problem: '只能湖一個座位，例如 /湖 3 因為…' };
      return why ? { kind: 'lake', seat: picked[0], why } : { kind: 'lake', seat: picked[0] };
    }
    case '區間':
    case '区间': {
      if (chatty) return null;
      if (rest.trim() === '') return { kind: 'read' };
      const r = parseInterval(rest);
      return 'groups' in r ? { kind: 'interval', groups: r.groups } : { kind: 'usage', command: 'interval', problem: r.problem };
    }
    case '分析':
      return rest.trim() ? null : { kind: 'analyze' };
    case '刺':
    case '刺殺':
    case '刺杀': {
      // `/刺客`、`/刺殺梅林吧`：後面沒有數字 → 聊天。
      if (rest.trim() === '' || chatty) return null;
      const seats = parseSeatDigits(rest);
      if (!seats || seats.length !== 1) return { kind: 'usage', command: 'assassinate', problem: '只能刺一個座位，例如 /刺 3' };
      return { kind: 'assassinate', seat: seats[0] };
    }
    case '下一步':
      return rest.trim() ? null : { kind: 'removed', command: '下一步' };
    case '公布':
    case '解答': {
      // 站長 2026-11-27：/公布 藿藿、/公布 ED。後面一個詞看得懂 → 那一位；看不懂的一個短詞 → 用法；更長的一句 → 聊天（照舊不回）。
      const word = rest.trim();
      if (!word) return { kind: 'reveal' };
      // 「/公布欄」這類黏在一起的字是聊天：騎士名字要空一格（/公布 藿藿）。
      if (!/^\s/u.test(rest)) return null;
      const id = resolveSimKnight(word);
      if (id) return id === DEFAULT_KNIGHT_ID ? { kind: 'reveal' } : { kind: 'reveal', knightId: id };
      // 2026-12-01 群組打 /公布 2JQTY-3-5 回了「不認得這位 AI騎士」，重開那題後前面 4 位的作答都沒了：題號也看得懂。
      const byId = revealByExercise(word);
      if (byId) return byId;
      return /^\S{1,16}$/u.test(word) ? { kind: 'usage', command: 'reveal', problem: '不認得這位 AI騎士。' } : null;
    }
    case '結束':
    case '结束':
      return rest.trim() ? null : { kind: 'end' };
    default:
      return null;
  }
}

/**
 * `/公布 2JQTY-3-5`、`/公布 2JQTY 3-5`、`/公布 2JQTY`、`/公布 2JQTY 藿藿`：題號（可以接位置）＋可選的 AI騎士 名字。
 * 前面的「題號:」「題」可有可無（跟 /模擬 一樣）。開頭不像題號 → null（照舊當騎士名字或聊天）。Discord 的 /公布 題號: 也用這個。
 */
export function revealByExercise(word: string): SimCommand | null {
  const tokens = word.normalize('NFKC').replace(/^\s*(?:題號?|题号?|#)\s*:?\s*/u, '').split(/\s+/u).filter(Boolean);
  // 題號可以寫成幾段（`K7Q2M 3-5`、`K7Q2M 4 家`、`K7Q2M-L1`）：從最長的開頭試起，剩下的是騎士名字。
  let restAt = Math.min(tokens.length, 4);
  let ref: ExerciseRef | null = null;
  for (; restAt > 0; restAt -= 1) {
    ref = parseExerciseRef(tokens.slice(0, restAt).join(' '));
    if (ref && !('problem' in ref)) break;
  }
  if (!ref || 'problem' in ref) return null;
  const spot = 'exerciseId' in ref ? { exerciseId: ref.exerciseId } : {};
  const code = 'exerciseId' in ref ? ref.exerciseId.split('-')[0] : ref.gameId;
  const knightWord = tokens.slice(restAt).join(' ');
  if (!knightWord) return { kind: 'reveal', gameId: code, ...spot };
  const knight = resolveSimKnight(knightWord);
  if (!knight) return { kind: 'usage', command: 'reveal', problem: '不認得這位 AI騎士。' };
  return { kind: 'reveal', gameId: code, ...spot, ...(knight === DEFAULT_KNIGHT_ID ? {} : { knightId: knight }) };
}

/** 是不是模擬指令（含看不懂的 /派西 2 這種）：意見計數、聊天匯出跳過它。 */
export function isSimCommandText(text: string): boolean {
  return parseSimCommand(text) !== null;
}

/** 區間的寫法（回覆用）：`789=2`、`12=1-2`。 */
export function formatIntervalGroup(g: IntervalGroup): string {
  const seats = g.seats.map((s) => (s === 10 ? '0' : String(s))).join('');
  if (g.min === 0 && g.max === 0) return `${seats}=好`;
  if (g.min === g.seats.length && g.max === g.seats.length) return `${seats}=紅`;
  return `${seats}=${g.min === g.max ? g.min : `${g.min}-${g.max}`}`;
}
