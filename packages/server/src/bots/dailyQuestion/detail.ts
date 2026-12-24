/**
 * 網站上直接作答每日一題（站長 2026-12-14：首頁「那邊就純粹放真正的每日一題（跟 threads & IG 一致）」「直接給回覆區塊」）。
 *
 * 今天那一題在網站上要畫的東西：跟群組裡模擬瓦開題一樣的精簡牌譜（網站用全站共用的牌譜圖畫，同 Threads 題目圖），
 * 你是誰、夜裡看到什麼、刺殺題紅方開牌那一行，加上要選幾家、哪些座位可以選。
 * `real`（真人那一步）、`realResult`（那一隊的任務結果）只在伺服器裡用：寫作答紀錄、對答案。今天的公開題目（GET /api/daily-quiz）
 * 絕不帶這兩個；只有今天已經在網站答過的那個帳號按「現在看答案」才拿得到（站長 2026-12-24，routes/dailyQuiz.ts /reveal）。
 */
import type { Role } from '@avalon/shared';
import { assassinationRedLine, compactEventLines, identityLine } from '../simulation/replies';
import { eventIndexOfProposal, isRed, publicEvents, TEAM_SIZES, viewAt, type SimGame } from '../simulation/scenario';
import { proposalResult } from '../threads/draft';
import type { ThreadsPick } from '../threads/plan';

export interface DailyQuestionDetail {
  /** `你是 3家・梅林，看到的紅 5家 7家`。 */
  identity: string;
  /** 刺殺題：紅方全部開牌那一行；派票題 null。 */
  redLine: string | null;
  /** 出題那一刻之前的精簡牌譜（一行一次派票）。 */
  events: string[];
  /** 每一次派票的隊長座位（1～10，照 events 裡派票的順序）。 */
  leaders: number[];
  /** 要選幾家：派票題 = 這一局的隊伍人數，刺殺題 = 1。 */
  pick: number;
  /** 可以選的座位（1～10）：派票題全部；刺殺題不含自己和紅方（刺殺時紅方全部開牌）。 */
  choices: number[];
  /** 作答紀錄的題型：`3-5`、`刺殺`。 */
  kind: string;
  /** 真人那一步（派的隊伍／刺的那一家）；題庫沒有就空的。**不公開**（答過的人可以提早看，見最上面）。 */
  real: number[];
  /**
   * 那一隊的結果：`oox 任務失敗`、`沒有出發`。**不公開**（同 `real`）。刺殺題 null：有沒有刺中等於講出誰是梅林，角色照舊隔天才公布。
   * 隔天接同一局時（週四、週六），隔天題目的牌譜本來就畫得出這一隊和結果，提早講不會破到隔天那一題。
   */
  realResult: string | null;
}

const ALL_SEATS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** 真人在這一題的選擇：派票題是那一隊，刺殺題是刺的那一家。 */
export function realChoiceOf(game: SimGame, pick: Pick<ThreadsPick, 'proposal'>): number[] {
  if (pick.proposal === null) return game.assassinTargetSeat ? [game.assassinTargetSeat] : [];
  const p = game.proposals[pick.proposal];
  return p ? [...p.teamSeats].sort((a, b) => a - b) : [];
}

/** 今天那一題在網站上要畫的東西（同模擬瓦開題：dailyQuizPublic.ts openQuizView）。 */
export function questionDetailOf(game: SimGame, pick: Pick<ThreadsPick, 'proposal' | 'seat'>): DailyQuestionDetail {
  const events = publicEvents(game);
  const assassin = pick.proposal === null;
  const cursor = assassin ? events.length : eventIndexOfProposal(events, pick.proposal as number);
  const view = viewAt(game, pick.seat, cursor, events);
  const role = game.seatRoles[pick.seat - 1] as Role;
  const p = assassin ? undefined : game.proposals[pick.proposal as number];
  return {
    identity: identityLine(pick.seat, role, view.sight),
    redLine: assassin ? assassinationRedLine(game, pick.seat) : null,
    events: compactEventLines(view.events, pick.seat, game),
    leaders: view.events.flatMap((e) => (e.kind === 'proposal' ? [e.leaderSeat] : [])),
    pick: assassin ? 1 : TEAM_SIZES[(p?.round ?? 1) - 1],
    choices: assassin ? ALL_SEATS.filter((s) => s !== pick.seat && !isRed(game.seatRoles[s - 1] as Role)) : ALL_SEATS,
    kind: assassin ? '刺殺' : p ? `${p.round}-${p.attempt}` : '派票',
    real: realChoiceOf(game, pick),
    realResult: assassin ? null : proposalResult(game, pick.proposal as number),
  };
}

/** 網站送來的座位對不對：剛好 `pick` 家、不重複、都在 `choices` 裡。對 → 排好的座位；不對 → null。 */
export function validAnswerSeats(raw: unknown, detail: Pick<DailyQuestionDetail, 'pick' | 'choices'>): number[] | null {
  if (!Array.isArray(raw) || raw.length !== detail.pick) return null;
  const seats = raw.filter((s): s is number => typeof s === 'number' && Number.isInteger(s) && detail.choices.includes(s));
  if (seats.length !== raw.length || new Set(seats).size !== seats.length) return null;
  return [...seats].sort((a, b) => a - b);
}
