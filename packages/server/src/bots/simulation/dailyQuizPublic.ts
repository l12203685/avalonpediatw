/**
 * 網站上的每日一題（玩家建議：「正在進行的每日一題能顯示在平台上」）。
 *
 * 每日思考題（dailyQuiz.ts；2026-12-14 起預設關、只在 Discord，之前 LINE 開的也照列）只在聊天室出題，網站看不到。這裡把「現在還開著的每日題」整理成可以公開的資料
 * （GET /api/daily-quiz，routes/dailyQuiz.ts），首頁的每日一題卡片顯示。**只讀、不改任何題目與存檔格式**：
 * 資料從記憶體裡開著的題目（SimSession，跟存檔同一份，重啟讀回來也有）加題庫那一局重新算出來，跟開題貼的內容一樣。
 *
 * 能給的（跟貼在群組裡的題目一樣的資訊）：題型、你是幾家什麼角色與夜裡看到什麼、決定當下之前的公開紀錄、要答什麼、
 * 時段、開了多久、哪邊在答（LINE、Discord 或兩邊同步）。
 * 不給的：局號與題號（知道局號就查得到那一局的牌譜，等於洩漏答案）、真人那一步、百科 AI 會怎麼派、任何人的作答（含人數、為什麼）、
 * 聊天室與使用者代號、玩家名字。公布後才給：題號、真人實際怎麼走、各座位角色、AI騎士會怎麼走、完整牌譜連結（跟 /公布 貼的一樣，
 * 不含別人的作答與名字）。
 *
 * 截止時間：模擬瓦的題目預設不會因為時間結束（站長 2026-11-19：「除非有人 /公布 否則不會結束」，config.ts），所以 `closesAt`
 * 通常是 null（寫「公布前一直開著」）；伺服器設了 SIM_SESSION_TTL_MINUTES 才會有時間。另外給下一個時段什麼時候出新題。
 *
 * 公布後的資料只存記憶體（最多 8 題、36 小時；重啟後就沒有，不影響題目本身）。
 */
import type { Role } from '@avalon/shared';
import type { SimBank } from './bank';
import { ROLE_ZH } from './commands';
import { simMirrorPair } from './config';
import { taipeiNow } from '../conceptDaily/schedule';
import { lakeBranchApplies } from './lakeBranches';
import { lakeFailsLabel, lakeSpots, validLakeTargets } from './lakeQuiz';
import { aiPicksLine, assassinationRedLine, branchLine, compactEventLines, identityLine, seatLabel, seatRolesLine } from './replies';
import { isRed, publicEvents, TEAM_SIZES, viewAt, type PublicEvent, type SimGame } from './scenario';
import { teamDigits } from './seats';
import type { AiPicks } from './aiRead';
import type { DailyQuizConfig } from './dailyQuiz';
import type { SimSession } from './session';

export type PublicQuizKind = 'midRound' | 'proposal' | 'lake' | 'assassin';

/** 這一題在哪邊答：LINE 群組、Discord 頻道，或兩邊同步的那一間。 */
export type PublicQuizWhere = 'line' | 'discord' | 'both';

export interface PublicQuizHow {
  /** 作答的指令寫法（兩個平台一樣）。 */
  command: string;
  example: string;
  /** 對答案：有人打這個才會公布。 */
  reveal: string;
  /** 座位的寫法（第 10 位是 0）。 */
  seatNote: string;
}

export interface PublicQuizBase {
  /** `2026-12-09#1`：哪一天第幾個時段（沒有聊天室資訊）。 */
  slot: string;
  date: string;
  /** 台北時間 `HH:MM`；時段已經不在設定裡（改過時段）就是 null。 */
  time: string | null;
  kind: PublicQuizKind;
  /** `2-5（第 2 局第 5 次，派誰）`、`湖中（前一局 1 張失敗，湖誰）`、`刺殺梅林`、`派隊`。 */
  title: string;
  where: PublicQuizWhere;
  /** 1～10。 */
  seat: number;
  seatLabel: string;
  roleLabel: string;
}

export interface PublicOpenQuiz extends PublicQuizBase {
  state: 'open';
  /** `你是 3家・梅林，看到的紅 5家 7家`。 */
  identity: string;
  /** 刺殺題：紅方全部開牌的那一行。 */
  redLine: string | null;
  /** 決定當下之前的公開紀錄：精簡牌譜，一行一行（跟群組裡貼的一樣：`257 1+`、`ooo`、`0>9 x`）。 */
  events: string[];
  /** 每一次派票的隊長座位（1～10，照 events 裡派票的順序）。 */
  leaders: number[];
  /** 要答什麼。 */
  prompt: string;
  how: PublicQuizHow;
  startedAt: number;
  /** 沒有時間限制是 null。 */
  closesAt: number | null;
}

export interface PublicRevealedQuiz extends PublicQuizBase {
  state: 'revealed';
  exerciseId: string;
  revealedAt: number;
  /** `1梅 2派 3德 …`：各家角色。 */
  roles: string;
  /** 真人實際怎麼走（派票題：派誰、結果；湖中題：湖誰、宣告；刺殺題：刺誰、中了沒）。 */
  actual: string[];
  /** 「AI騎士 會派／湖／刺：…」（跟 /公布 一樣）。 */
  aiPicks: string[];
  /** 這局原本的結果（三紅／三藍死／三藍活）。 */
  result: string;
  /** 網站上這一局牌譜（解說）的連結；網站沒有這一局是 null。 */
  recordUrl: string | null;
}

export interface DailyQuizNextSlot {
  /** 台北時間 `HH:MM` 與 epoch 毫秒。 */
  time: string;
  at: number;
  kind: 'midRound' | 'lake';
  /** `2-5（第 2 局第 5 次，派誰）`、`湖中（湖誰）`。湖中題的張數每天輪流，這裡不寫。 */
  title: string;
}

export interface DailyQuizBoard {
  enabled: boolean;
  /** 伺服器剛重啟、進行中的題目還在讀回來（open 可能還是空的，不代表沒有題目）。 */
  restoring: boolean;
  now: number;
  /** 台北時間，今天的各個時段。 */
  times: string[];
  next: DailyQuizNextSlot | null;
  open: PublicOpenQuiz[];
  revealed: PublicRevealedQuiz[];
}

const HOUR = 3_600_000;
/** 公布後的資料留多久、最多幾題。 */
export const REVEALED_KEEP_MS = 36 * HOUR;
export const REVEALED_MAX = 8;
/** 開著超過這麼久的每日題不再列在網站上（還是照舊開著，只是不當「今天的題目」）。 */
export const OPEN_SHOW_MS = 72 * HOUR;

const hhmm = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

/** 每日題時段 key（`2026-12-09#1`）→ 日期與第幾個。不是這個格式 → null。 */
export function parseQuizKey(key: string): { date: string; index: number } | null {
  const m = /^(\d{4}-\d{2}-\d{2})#(\d{1,2})$/.exec(key);
  return m ? { date: m[1], index: Number(m[2]) } : null;
}

/** 這題的題型：刺殺題、湖中題、第 2 局第 5 次（2-5）、其他派隊。 */
export function quizKindOf(session: Pick<SimSession, 'assassin' | 'lake'>, decision: PublicEvent | undefined): PublicQuizKind {
  if (session.assassin) return 'assassin';
  if (session.lake !== undefined) return 'lake';
  return decision?.kind === 'proposal' && decision.round === 2 && decision.attempt === 5 ? 'midRound' : 'proposal';
}

function baseOf(session: SimSession, kind: PublicQuizKind, title: string, where: PublicQuizWhere, cfg: DailyQuizConfig): PublicQuizBase | null {
  const slot = parseQuizKey(session.quiz ?? '');
  if (!slot) return null;
  const minute = cfg.times[slot.index];
  return {
    slot: session.quiz as string,
    date: slot.date,
    time: minute === undefined ? null : hhmm(minute),
    kind,
    title,
    where,
    seat: session.seat,
    seatLabel: seatLabel(session.seat),
    roleLabel: ROLE_ZH[session.role],
  };
}

/** 這間聊天室是哪一邊：鏡像的那一對（key 是 LINE 鏡像群那一間）= 兩邊都看得到。 */
export function quizWhere(chatKey: string, mirrorChatKey: string | null): PublicQuizWhere {
  if (mirrorChatKey && chatKey === mirrorChatKey) return 'both';
  return chatKey.startsWith('discord:') ? 'discord' : 'line';
}

/** 鏡像那一對有沒有設（有設才有 `both`）；呼叫端用 chatKeyFor 算出 LINE 鏡像群那一間。 */
export function mirrorLineGroupId(env: NodeJS.ProcessEnv = process.env): string | null {
  return simMirrorPair(env)?.lineGroupId ?? null;
}

const SEAT_NOTE = '座位用數字寫：1家寫 1，第 10 位（0家）寫 0';

/** `lakeBranch`：2-5＋湖 的題目（lakeBranches.ts）：派隊連湖一行答（站長 2026-12-14）。 */
export function howToAnswer(kind: PublicQuizKind, lakeBranch = false): PublicQuizHow {
  if (lakeBranch) return { command: `${branchLine('line', { options: [0, 1, 2] })} 為什麼`, example: branchLine('line'), reveal: '/公布', seatNote: SEAT_NOTE };
  if (kind === 'lake') return { command: '/湖 座位 為什麼', example: '/湖 3 因為他第一局沒有被我看過', reveal: '/公布', seatNote: SEAT_NOTE };
  if (kind === 'assassin') return { command: '/刺 座位', example: '/刺 3', reveal: '/公布', seatNote: SEAT_NOTE };
  return { command: '/派 座位數字 為什麼', example: '/派 135 因為我想看他們的反應', reveal: '/公布', seatNote: SEAT_NOTE };
}

/** 一個還開著的每日題 → 網站要的資料。題庫那一局找不到（題庫換過）→ null。 */
export function openQuizView(
  session: SimSession,
  game: SimGame,
  ctx: { cfg: DailyQuizConfig; mirrorChatKey: string | null; closesAt: number | null },
): PublicOpenQuiz | null {
  const events = publicEvents(game);
  const decision = events[session.cursor];
  const kind = quizKindOf(session, session.assassin || session.lake !== undefined ? undefined : decision);
  const where = quizWhere(session.chatKey, ctx.mirrorChatKey);
  const view = viewAt(game, session.seat, session.cursor, events);
  // 跟群組裡貼的一樣：精簡牌譜（一行一次派票，257 1+／ooo／0>9 x）；網站用全站的牌譜圖畫，隊長另外給。
  const shown = compactEventLines(view.events, session.seat, game);
  const leaders = view.events.flatMap((e) => (e.kind === 'proposal' ? [e.leaderSeat] : []));
  let title: string;
  let prompt: string;
  let redLine: string | null = null;
  if (kind === 'assassin') {
    title = '刺殺梅林';
    redLine = assassinationRedLine(game, session.seat);
    prompt = '三藍了，輪到你刺：刺哪一家是梅林？';
  } else if (kind === 'lake') {
    const spot = lakeSpots(game, events).find((x) => x.lake === session.lake);
    const fails = spot ? lakeFailsLabel(spot.fails) : '';
    title = `湖中${fails ? `（${fails}，湖誰）` : '（湖誰）'}`;
    const targets = session.lake === undefined ? [] : validLakeTargets(game, session.lake);
    prompt = `湖中女神在你手上${spot ? `（${spot.blue}藍${spot.red}紅，${fails}）` : ''}，要湖誰？可以湖：${targets.map(seatLabel).join(' ')}`;
  } else {
    const p = decision?.kind === 'proposal' ? decision : null;
    title = kind === 'midRound' ? '2-5（第 2 局第 5 次，派誰）' : '派隊（派誰）';
    if (p) {
      const who = p.leaderSeat === session.seat ? '你' : seatLabel(p.leaderSeat);
      prompt = `第 ${p.round} 局第 ${p.attempt} 次${p.forced ? '（強制出發）' : ''}，輪到${who}派隊，要派 ${TEAM_SIZES[p.round - 1]} 人：派誰？`;
    } else {
      prompt = '輪到你派隊：派誰？';
    }
  }
  const base = baseOf(session, kind, title, where, ctx.cfg);
  if (!base) return null;
  return {
    ...base,
    state: 'open',
    identity: identityLine(session.seat, game.seatRoles[session.seat - 1] as Role, view.sight),
    redLine,
    events: shown,
    leaders,
    prompt,
    how: howToAnswer(kind, kind !== 'assassin' && kind !== 'lake' && lakeBranchApplies(game, session)),
    startedAt: session.startedAt,
    closesAt: ctx.closesAt,
  };
}

/** 公布時存的那一份（只有可以公開的東西）。 */
export function revealedQuizView(
  session: SimSession,
  game: SimGame,
  ctx: { cfg: DailyQuizConfig; mirrorChatKey: string | null; now: number; recordUrl: string | null; ai: AiPicks | null; more: readonly AiPicks[] },
): PublicRevealedQuiz | null {
  const events = publicEvents(game);
  const decision = events[session.cursor];
  const kind = quizKindOf(session, session.assassin || session.lake !== undefined ? undefined : decision);
  const open = openQuizView(session, game, { cfg: ctx.cfg, mirrorChatKey: ctx.mirrorChatKey, closesAt: null });
  if (!open) return null;
  const actual: string[] = [];
  if (kind === 'assassin') {
    const merlin = game.seatRoles.indexOf('merlin') + 1;
    const target = game.assassinTargetSeat;
    actual.push(target ? `真人刺 ${seatLabel(target)}：${target === merlin ? '刺中梅林' : '沒刺中（梅林是 ' + seatLabel(merlin) + '）'}` : '這局沒有刺殺');
  } else if (kind === 'lake' && session.lake !== undefined) {
    const lake = events.find((e): e is Extract<PublicEvent, { kind: 'lake' }> => e.kind === 'lake' && e.index === session.lake);
    if (lake) {
      const said = lake.claim === 'evil' ? '說是紅' : lake.claim === 'good' ? '說是好人' : '沒有宣告';
      actual.push(`真人：${seatLabel(lake.holderSeat)} 湖 ${seatLabel(lake.targetSeat)}，${said}（其實是${isRed(game.seatRoles[lake.targetSeat - 1]) ? '紅' : '好人'}）`);
    }
  } else if (decision?.kind === 'proposal') {
    actual.push(`真人：${seatLabel(decision.leaderSeat)} 派 ${teamDigits(decision.teamSeats)}（${decision.forced ? '第 5 次，強制出發' : decision.approved ? '通過出發' : '被否決'}）`);
  }
  const fails = game.quests.filter((q) => q.failed).length;
  const result = fails >= 3 ? '三紅' : game.winner === 'evil' ? '三藍死' : '三藍活';
  const aiPicks = [ctx.ai, ...ctx.more].map((a) => aiPicksLine(a)).filter(Boolean);
  return {
    slot: open.slot, date: open.date, time: open.time, kind: open.kind, title: open.title, where: open.where,
    seat: open.seat, seatLabel: open.seatLabel, roleLabel: open.roleLabel,
    state: 'revealed',
    exerciseId: session.exerciseId,
    revealedAt: ctx.now,
    roles: seatRolesLine(game),
    actual,
    aiPicks,
    result,
    recordUrl: ctx.recordUrl,
  };
}

/** 下一個出新題的時段（台北時間）。今天還有就是今天的下一個，沒有就是明天第一個。 */
export function nextQuizSlot(now: number, cfg: DailyQuizConfig): DailyQuizNextSlot | null {
  if (!cfg.enabled || cfg.times.length === 0) return null;
  const t = taipeiNow(now);
  const dayStart = Date.parse(`${t.date}T00:00:00+08:00`);
  const index = cfg.times.findIndex((m) => m > t.minute);
  const minute = index >= 0 ? cfg.times[index] : cfg.times[0];
  const at = dayStart + (index >= 0 ? 0 : 24 * HOUR) + minute * 60_000;
  const slotIndex = index >= 0 ? index : 0;
  // 偶數個時段 2-5，奇數個時段湖中（dailyQuiz.ts slotSpec）
  const kind = slotIndex % 2 === 0 ? 'midRound' : 'lake';
  return { time: hhmm(minute), at, kind, title: kind === 'midRound' ? '2-5（第 2 局第 5 次，派誰）' : '湖中（湖誰）' };
}

/** 每天的出題時段（台北）；關掉時沒有。 */
export function boardTimes(cfg: DailyQuizConfig): string[] {
  if (!cfg.enabled) return [];
  return cfg.times.map(hhmm);
}

/** 整理成網站資料：最新的在前。 */
export function assembleBoard(args: {
  cfg: DailyQuizConfig;
  now: number;
  restoring: boolean;
  open: PublicOpenQuiz[];
  revealed: PublicRevealedQuiz[];
}): DailyQuizBoard {
  const { cfg, now } = args;
  return {
    enabled: cfg.enabled,
    restoring: args.restoring,
    now,
    times: boardTimes(cfg),
    next: nextQuizSlot(now, cfg),
    open: [...args.open].sort((a, b) => b.startedAt - a.startedAt),
    revealed: args.revealed.filter((r) => now - r.revealedAt <= REVEALED_KEEP_MS).sort((a, b) => b.revealedAt - a.revealedAt).slice(0, REVEALED_MAX),
  };
}

/** 這題是不是該列在網站上（每日題、開了不到 OPEN_SHOW_MS）。 */
export function showableQuiz(session: Pick<SimSession, 'quiz' | 'startedAt'>, now: number): boolean {
  return !!session.quiz && parseQuizKey(session.quiz) !== null && now - session.startedAt <= OPEN_SHOW_MS;
}
