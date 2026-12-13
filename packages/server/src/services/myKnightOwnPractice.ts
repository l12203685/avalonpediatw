/**
 * 本人練習局對照（站長 2026-12-09；方案文件 `docs/ai/my_knight_self_games_plan.md`）。
 *
 * 玩家在「我的騎士」頁挑一局自己打完的練習局 → 排進「讓我的 AI 打 10 局」同一個佇列（一次一件、同一套限流）→
 * 在玩家座位的每個決策點問玩家自己的 AI騎士 會怎麼做（`practice/myKnightOwnCompare.ts`）→ 結果存在那一局的 `ownCompare`。
 * 網站上不一樣的放前面，AI 的動作與理由跟玩家的動作並排；玩家對不一樣的標「AI 說得對」或「我是對的（附原因）」，
 * 寫進「練習回報」（source = ownPractice，只當驗證，不進訓練）。不算進「這局看完了」的門檻。
 * 只有本人（玩家欄 HMAC）；「我的 AI 打的局」不能拿來對照（那不是真人局）。log 只印步驟，不印玩家或內容。
 */
import {
  isMyKnightSelfRecord,
  type OwnCompareInfo,
  type OwnCompareItem,
  type OwnCompareMark,
  type PracticeGameRecord,
  type PracticeGameSummary,
  type PracticeHistoryStore,
} from '../practice/PracticeHistoryStore';
import { canCompareOwnPractice, compareOwnPractice } from '../practice/myKnightOwnCompare';
import type { PracticeFlagRow } from '../practice/PracticeReportWriter';
import { sanitizeFlagNote } from '../practice/PracticeSessions';
import {
  enqueueMyKnightTask,
  MY_KNIGHT_NOTE_MAX,
  myKnightEligibility,
  myKnightReportSink,
  myKnightTaskNote,
  myKnightTaskState,
  type MyKnightSelfDeps,
} from './myKnightSelfGames';
import { practiceHistorySource } from './practiceKnightTraining';

const taskKey = (gameId: string): string => `own:${gameId}`;

function historyOf(deps: MyKnightSelfDeps): PracticeHistoryStore | null {
  return (deps.history ?? practiceHistorySource)();
}

export type OwnCompareJobState = { state: 'queued' | 'running'; queuePosition?: number } | null;

export interface OwnPracticeListItem {
  gameId: string;
  endedAt: number;
  winner: 'good' | 'evil' | null;
  humanSeat: number;
  humanRole: PracticeGameSummary['humanRole'];
  decisionCount: number;
  duo?: boolean;
  ownCompare?: PracticeGameSummary['ownCompare'];
  job?: { state: 'queued' | 'running'; queuePosition?: number };
  note?: 'invalid' | 'memory' | 'error';
}

export interface OwnPracticeList {
  eligible: boolean;
  code?: 'not_approved' | 'no_knight' | 'unavailable';
  reason?: string;
  knightName: string | null;
  games: OwnPracticeListItem[];
}

/** 本人打完的練習局（新的在前；沒打完的不列）與每一局的對照狀況。 */
export async function listOwnPractice(uid: string, deps: MyKnightSelfDeps = {}): Promise<OwnPracticeList> {
  const el = myKnightEligibility(uid, deps);
  const base = { knightName: el.knight?.baseName ?? null, ...(el.code ? { code: el.code, reason: el.reason } : {}) };
  const history = historyOf(deps);
  if (!history) return { ...base, eligible: false, code: 'unavailable', reason: '這台伺服器目前存不了練習局紀錄，沒辦法對照。', games: [] };
  const games = (await history.list(history.ownerKeyOf(uid)))
    .filter((g) => !g.unfinished && g.winner !== null && !isMyKnightSelfRecord(g))
    .map((g): OwnPracticeListItem => {
      const job = myKnightTaskState(uid, taskKey(g.gameId));
      const note = myKnightTaskNote(uid, taskKey(g.gameId));
      return {
        gameId: g.gameId,
        endedAt: g.endedAt,
        winner: g.winner,
        humanSeat: g.humanSeat,
        humanRole: g.humanRole,
        decisionCount: g.decisionCount,
        ...(g.duo ? { duo: true } : {}),
        ...(g.ownCompare ? { ownCompare: g.ownCompare } : {}),
        ...(job ? { job } : {}),
        ...(note ? { note } : {}),
      };
    });
  return { ...base, eligible: el.ok, games };
}

/** 讀本人的一局真人練習局（別人的、「我的 AI 打的局」→ null）。 */
async function ownRecord(uid: string, gameId: unknown, history: PracticeHistoryStore): Promise<PracticeGameRecord | null> {
  if (typeof gameId !== 'string' || gameId.length === 0 || gameId.length > 64) return null;
  const stored = await history.get(gameId);
  if (!stored || stored.ownerKey !== history.ownerKeyOf(uid) || isMyKnightSelfRecord(stored.record)) return null;
  return stored.record;
}

export type OwnCompareStart =
  | { ok: true; state: 'queued' | 'running' }
  | { ok: false; code: 'not_approved' | 'no_knight' | 'unavailable' | 'not_found' | 'invalid' | 'running' | 'queue_full'; error: string };

/**
 * 按「讓我的 AI 對照這一局」：排進佇列，背景做完存進這一局。再按一次 = 用現在的騎士重新對照；
 * 同一步 AI 的動作沒變的標記保留，變了的清掉（那一步的回報已經寫過，不會刪）。
 */
export async function startOwnCompare(uid: string, gameId: string, deps: MyKnightSelfDeps = {}): Promise<OwnCompareStart> {
  const el = myKnightEligibility(uid, deps);
  if (!el.ok || !el.knight) return { ok: false, code: el.code ?? 'no_knight', error: el.reason ?? '要先訓練你的 AI騎士' };
  const history = historyOf(deps);
  if (!history) return { ok: false, code: 'unavailable', error: '這台伺服器目前存不了練習局紀錄' };
  const rec = await ownRecord(uid, gameId, history);
  if (!rec) return { ok: false, code: 'not_found', error: '找不到這一局' };
  if (!canCompareOwnPractice(rec)) return { ok: false, code: 'invalid', error: '這一局沒有完整的牌譜（沒打完或座位不齊），沒辦法對照' };
  const knightId = el.knight.id;
  const knightName = el.knight.baseName;
  const now = deps.now ?? Date.now;
  const queued = enqueueMyKnightTask(uid, taskKey(gameId), async ({ pause, waitMemory }) => {
    if (!(await waitMemory())) return 'memory';
    const fresh = await ownRecord(uid, gameId, history);
    if (!fresh) return 'invalid';
    const items = await compareOwnPractice(fresh, knightId, pause);
    if (!items) return 'invalid';
    // 寫不進去（紀錄太大、找不到那一列）→ 記 error，網站會說沒對照成功。
    const saved = await history.update(gameId, (r) => {
      const old = r.ownCompare;
      const marks: OwnCompareInfo['marks'] = {};
      if (old && old.knightId === knightId) {
        for (const [k, m] of Object.entries(old.marks)) {
          const before = old.items.find((i) => String(i.id) === k);
          const after = items.find((i) => String(i.id) === k);
          if (before && after && !after.same && before.ai === after.ai && before.human === after.human) marks[k] = m;
        }
      }
      r.ownCompare = { knightId, knightName, at: now(), items, marks };
    });
    return saved ? undefined : 'error';
  }, deps);
  if (queued === 'exists') return { ok: false, code: 'running', error: '這一局已經在對照（或排隊中）' };
  if (queued === 'queue_full') return { ok: false, code: 'queue_full', error: '現在排隊的太多，請過幾分鐘再試' };
  return { ok: true, state: queued };
}

export interface OwnCompareView {
  gameId: string;
  endedAt: number;
  winner: 'good' | 'evil' | null;
  humanSeat: number;
  humanRole: string | null;
  ownCompare: OwnCompareInfo | null;
  job?: { state: 'queued' | 'running'; queuePosition?: number };
  note?: 'invalid' | 'memory' | 'error';
  /** 這局的座位與派票紀錄：網頁畫全站同一套牌譜圖、文字牌譜（紀錄不完整就不給）。 */
  sheet?: {
    seats: PracticeGameRecord['seats'];
    voteHistory: PracticeGameRecord['voteHistory'];
    questHistory: PracticeGameRecord['questHistory'];
    ladyOfTheLakeHistory: PracticeGameRecord['ladyOfTheLakeHistory'];
    assassinTargetSeat?: number;
  };
}

/** 打開一局的對照（只有本人）。 */
export async function getOwnCompare(uid: string, gameId: string, deps: MyKnightSelfDeps = {}): Promise<OwnCompareView | null> {
  const history = historyOf(deps);
  if (!history) return null;
  const rec = await ownRecord(uid, gameId, history);
  if (!rec) return null;
  const job = myKnightTaskState(uid, taskKey(rec.gameId));
  const note = myKnightTaskNote(uid, taskKey(rec.gameId));
  return {
    gameId: rec.gameId,
    endedAt: rec.endedAt,
    winner: rec.winner,
    humanSeat: rec.humanSeat,
    humanRole: rec.seats.find((s) => s.seat === rec.humanSeat)?.role ?? null,
    ownCompare: rec.ownCompare ?? null,
    ...(job ? { job } : {}),
    ...(note ? { note } : {}),
    ...(Array.isArray(rec.seats) && Array.isArray(rec.voteHistory) && Array.isArray(rec.questHistory)
      ? {
        sheet: {
          seats: rec.seats,
          voteHistory: rec.voteHistory,
          questHistory: rec.questHistory,
          ladyOfTheLakeHistory: Array.isArray(rec.ladyOfTheLakeHistory) ? rec.ladyOfTheLakeHistory : [],
          ...(rec.assassinTargetSeat ? { assassinTargetSeat: rec.assassinTargetSeat } : {}),
        },
      }
      : {}),
  };
}

export type OwnCompareMarkResult =
  | { ok: true; id: number; mark: OwnCompareMark | null; marked: number; reportSaved: boolean | null }
  | { ok: false; code: 'not_found' | 'invalid' | 'unavailable'; error: string };

/**
 * 對一個不一樣的決策點標「AI 說得對」（ai_right）或「我是對的」（me_right，要寫原因）；clear = 撤回。
 * 標了就寫一列練習回報（source = ownPractice）。
 */
export async function markOwnCompare(
  uid: string,
  gameId: string,
  body: { id?: unknown; verdict?: unknown; note?: unknown; rev?: unknown },
  deps: MyKnightSelfDeps = {},
): Promise<OwnCompareMarkResult> {
  const id = typeof body.id === 'number' ? body.id : Number(body.id);
  const verdict = body.verdict === 'ai_right' || body.verdict === 'me_right' || body.verdict === 'clear' ? body.verdict : null;
  if (!Number.isInteger(id) || id < 1 || !verdict) return { ok: false, code: 'invalid', error: '要選「AI 說得對」或「我是對的」' };
  const note = sanitizeFlagNote(body.note).slice(0, MY_KNIGHT_NOTE_MAX);
  const rev = typeof body.rev === 'number' && Number.isFinite(body.rev) ? body.rev : null;
  if (verdict === 'me_right' && !note) return { ok: false, code: 'invalid', error: '請寫下你為什麼是對的' };
  const history = historyOf(deps);
  if (!history) return { ok: false, code: 'unavailable', error: '這台伺服器目前存不了練習局紀錄' };
  const rec = await ownRecord(uid, gameId, history);
  if (!rec?.ownCompare) return { ok: false, code: 'not_found', error: '這一局還沒有對照' };
  const item = rec.ownCompare.items.find((i) => i.id === id);
  if (!item) return { ok: false, code: 'invalid', error: '找不到這一步' };
  if (item.same) return { ok: false, code: 'invalid', error: '這一步 AI 跟你一樣，不用標' };
  const mark: OwnCompareMark | null = verdict === 'clear'
    ? null
    : { verdict, ...(verdict === 'me_right' || note ? { note } : {}), at: (deps.now ?? Date.now)() };
  let marked = 0;
  let stale = false;
  const updated = await history.update(rec.gameId, (r) => {
    if (!r.ownCompare) return;
    // 讀完到寫入之間可能重新對照過：那一步要還是同一個騎士、同樣的「AI／我」、還是不一樣，才標（回報寫的也是這一步）。
    const cur = r.ownCompare.items.find((i) => i.id === id);
    // 網站送了 `rev`（畫面上那一份對照的時間）：伺服器上已經是另一份（別的分頁重新對照過）→ 不標。
    if ((rev !== null && r.ownCompare.at !== rev) || r.ownCompare.knightId !== rec.ownCompare!.knightId || !cur || cur.same || cur.ai !== item.ai || cur.human !== item.human) {
      stale = true;
      return;
    }
    const next = { ...r.ownCompare.marks };
    if (mark) next[String(id)] = mark;
    else delete next[String(id)];
    r.ownCompare.marks = next;
    marked = Object.keys(next).length;
  });
  if (!updated) return { ok: false, code: 'not_found', error: '找不到這一局' };
  if (stale) return { ok: false, code: 'invalid', error: '這一局剛重新對照過，請重新整理再標' };
  let reportSaved: boolean | null = null;
  if (mark) {
    const sink = myKnightReportSink(deps);
    if (!sink) reportSaved = false;
    else {
      try {
        await sink.appendFlag(ownPracticeReportRow(rec, item, mark));
        reportSaved = true;
      } catch (err) {
        reportSaved = false;
        console.warn(`[my-knight-own] report not written (${err instanceof Error ? err.name : 'unknown'})`);
      }
    }
  }
  return { ok: true, id, mark, marked, reportSaved };
}

/** 對照的標記 → 練習回報的一列（source = ownPractice；座位、角色是玩家自己的）。 */
export function ownPracticeReportRow(rec: PracticeGameRecord, item: OwnCompareItem, mark: OwnCompareMark): PracticeFlagRow {
  const info = rec.ownCompare!;
  const me = rec.seats.find((s) => s.seat === rec.humanSeat);
  const verdictZh = mark.verdict === 'ai_right' ? 'AI 說得對' : '我是對的';
  return {
    at: mark.at,
    roomId: rec.gameId,
    round: item.round,
    attempt: item.attempt,
    botSeat: rec.humanSeat,
    botRole: me?.role ?? '',
    kind: item.kind,
    decision: `AI：${item.ai}｜我：${item.human}`,
    reason: item.reason + (item.rule ? `（${item.rule}）` : ''),
    note: `${info.knightName}｜${verdictZh}${mark.note ? `：${mark.note}` : ''}`,
    source: 'ownPractice',
  };
}
