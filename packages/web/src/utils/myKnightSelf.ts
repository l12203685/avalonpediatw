/**
 * 「讓我的 AI 打 10 局」網站端的純函式（元件在 components/aiKnights/MyKnightSelfGames.tsx；
 * 測試在 packages/server/src/__tests__/WebMyKnightSelf.test.ts）。座位一律寫 N家，第 10 位寫 0家。
 */
import type {
  MyKnightBranchOutcome,
  MyKnightFocus,
  MyKnightFocusSpot,
  MyKnightBranchView,
  MyKnightPlayerAction,
  MyKnightSelfGameSummary,
  MyKnightSelfGameView,
  MyKnightSelfStatus,
  OwnCompareItem,
  OwnCompareJob,
  OwnCompareMark,
  OwnCompareNote,
  OwnPracticeListItem,
  SelfReviewMark,
} from '../services/myKnight';
import type { PracticeTraceEntry } from '../services/practice';
import { tx, txLocale } from '../i18n/tx';
import { displaySeatNumber } from './seatDisplay';

export const myKnightSelfButton = (): string => tx('讓我的 AI 打 10 局');

/** 列舉時中間的符號。 */
const listSep = (): string => (txLocale() === 'en' ? ', ' : '、');

/** 時間（台北，「12/09 14:05」）。 */
export function whenZh(ms: number): string {
  try {
    return new Date(ms).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  } catch {
    return '';
  }
}

/** 座位 → N家（10 → 0家）。 */
export function seatZh(seat: number): string {
  return tx`${seat === 10 ? '0' : String(seat)}家`;
}

/** 列表順序：新的一批在前；同一批照第幾局（伺服器已照 spot 排：2-5＋湖 → 1-5 → 兩紅後 3-5 → 藍紅紅 → 紅藍紅，各先忠臣再派西）。 */
export function sortSelfGames(games: readonly MyKnightSelfGameSummary[]): MyKnightSelfGameSummary[] {
  return [...games].sort((a, b) => (b.myKnight?.batchStartedAt ?? 0) - (a.myKnight?.batchStartedAt ?? 0)
    || (a.myKnight?.index ?? 0) - (b.myKnight?.index ?? 0));
}

/** 「先看這裡」那一列的名字：派隊 R-A、湖 = 湖中（第幾輪後）。 */
export function focusSpotText(s: MyKnightFocusSpot): string {
  return s.kind === 'proposal' ? `${s.round}-${s.attempt}` : tx`${s.round}湖`;
}

/** 列表上的 spot：「2-5＋湖」（舊的局沒有 spot = null）。 */
export function focusText(focus: MyKnightFocus | undefined): string | null {
  return focus?.label || null;
}

/** 「先看這裡」的列 → 牌譜圖的列鍵（RecordSheet recordRowKey：派隊 p{輪}-{次}、湖 l{輪}）。 */
export function focusRowKey(s: MyKnightFocusSpot): string {
  return s.kind === 'proposal' ? `p${s.round}-${s.attempt}` : `l${s.round}`;
}

/**
 * 這條世界線「先看這裡」的列：0 = 原本那條線（這局的 spot）；if 世界線 = 伺服器照那條線自己的牌譜對過、還留著的列
 * （在 spot 之前就分歧、沒再打到 → 沒有）。
 */
export function lineFocusSpots(info: Pick<MyKnightSelfGameView['myKnight'], 'focus' | 'branches'>, lineId: number): MyKnightFocusSpot[] {
  const focus = lineId === 0 ? info.focus : info.branches.find((b) => b.id === lineId)?.focus;
  return focus?.spots ?? [];
}

/**
 * 騎士的一步在牌譜圖哪一列：派隊、投票 → 那一次派隊；任務牌 → 那一輪任務；湖 → 那一輪任務後的湖。刺殺沒有列（null，放在圖下面）。
 */
export function entryRowKey(e: Pick<PracticeTraceEntry, 'kind' | 'round' | 'attempt'>): string | null {
  if (e.kind === 'team_propose' || e.kind === 'team_vote') return `p${e.round}-${e.attempt}`;
  if (e.kind === 'quest_card') return `m${e.round}`;
  if (e.kind === 'lake_target' || e.kind === 'lake_declare') return `l${e.round}`;
  return null;
}

/** 騎士的步照列分組；`rows` = 牌譜圖上有的列鍵，對不到列的放 `others`。 */
export function entriesByRow(entries: readonly PracticeTraceEntry[], rows: ReadonlySet<string>): { byRow: Map<string, PracticeTraceEntry[]>; others: PracticeTraceEntry[] } {
  const byRow = new Map<string, PracticeTraceEntry[]>();
  const others: PracticeTraceEntry[] = [];
  for (const e of entries) {
    const key = entryRowKey(e);
    if (key && rows.has(key)) byRow.set(key, [...(byRow.get(key) ?? []), e]);
    else others.push(e);
  }
  return { byRow, others };
}

/** 改過的步（「我不會這樣」）；「像我」（explicit／implicit）跟沒有回饋一樣。 */
export function isUnlike(m: SelfReviewMark | null | undefined): m is Extract<SelfReviewMark, { verdict: 'unlike' }> {
  return m?.verdict === 'unlike';
}

/** 一條線改過幾步（只算「我不會這樣」）。 */
export function unlikeCount(reviews: Readonly<Record<string, SelfReviewMark>>): number {
  return Object.values(reviews).filter(isUnlike).length;
}

/** 按鈕下面那一行：為什麼不能按、或現在在做什麼。null = 可以按。 */
export function selfGamesHint(status: MyKnightSelfStatus): string | null {
  if (!status.eligible) return status.reason ?? tx('要先有自己的 AI騎士 並用練習局訓練。');
  if (status.state === 'running') {
    const p = status.progress;
    if (p?.waitingMemory) return tx`伺服器記憶體偏高，先暫停一下（已打完 ${p.done}／${p.total} 局）。`;
    return p ? tx`你的 AI 正在打：已打完 ${p.done}／${p.total} 局。` : tx('你的 AI 正在打。');
  }
  if (status.state === 'queued') {
    return status.queuePosition && status.queuePosition > 0
      ? tx`排隊中：前面還有 ${status.queuePosition} 位。整台伺服器一次只打一批。`
      : tx('排隊中，馬上開始。');
  }
  if (status.branchesRunning && status.branchesRunning > 0) {
    return tx`你改出來的分支還在打（${status.branchesRunning} 條），打完、按過「看完了」才能再打 10 局。`;
  }
  if (status.gate.pending > 0) {
    const list = status.gate.games.map((g) => tx`第 ${g.index} 局${g.unviewed > 1 ? tx`（含分支 ${g.unviewed} 條）` : ''}`).join(listSep());
    return tx`上一批還有 ${status.gate.games.length} 局沒按「這局看完了」，都看完才能再打 10 局。還沒看完的：${list}。`;
  }
  return null;
}

/** 上一批怎麼結束的（只在伺服器沒重開前看得到）。 */
export function lastNoteText(note: MyKnightSelfStatus['lastNote']): string | null {
  if (note === 'memory') return tx('上一批因為伺服器記憶體一直偏高，打到一半先停了；已經打完的局照樣要看完。');
  if (note === 'error') return tx('上一批打到一半出錯停了；已經打完的局照樣要看完。');
  if (note === 'unavailable') return tx('上一批打到一半，伺服器暫時存不了紀錄，先停了。');
  if (note === 'skipped') return tx('上一批有局打不出指定的局面，跳過了（清單上少的那幾局）；其他局照樣要看完。');
  return null;
}

/**
 * 最新一批沒打滿（伺服器中途重新啟動、或打到一半停了）：說明只打了幾局、看完這幾局就能再打。
 * 正在打、排隊中、已經有 `lastNote` 說明時不顯示。
 */
export function partialBatchText(status: MyKnightSelfStatus): string | null {
  const { batchId, played, batchSize } = status.gate;
  if (!batchId || status.state !== 'idle' || status.lastNote || played === undefined || batchSize === undefined || played >= batchSize) return null;
  // if 世界線還在打：按鈕說明已經寫了，這裡只說這一批停在哪。
  if ((status.branchesRunning ?? 0) > 0) return tx`上一批只打完 ${played}／${batchSize} 局就停了（例如伺服器中途重新啟動）。`;
  return status.gate.pending > 0
    ? tx`上一批只打完 ${played}／${batchSize} 局就停了（例如伺服器中途重新啟動）；這 ${played} 局（含改出來的分支）都按過「這局看完了」就能再打 10 局。`
    : tx`上一批只打完 ${played}／${batchSize} 局就停了（例如伺服器中途重新啟動），可以再打 10 局。`;
}

/** 列表上一局的狀態文字（看完了沒、改了幾步）。 */
export function gameReviewText(g: MyKnightSelfGameSummary): string {
  const m = g.myKnight;
  if (!m) return '';
  if (m.unviewed === 0) return m.changed > 0 ? tx`已看完（改了 ${m.changed} 步）` : tx('已看完');
  const lines = m.lines > 1 ? tx`還有 ${m.unviewed} 條（含分支）沒按「看完了」` : tx('還沒按「這局看完了」');
  return m.changed > 0 ? tx`${lines}（改了 ${m.changed} 步）` : lines;
}

export const ROLE_ZH: Readonly<Record<string, string>> = {
  get merlin() { return tx('梅林'); },
  get percival() { return tx('派西維爾'); },
  get loyal() { return tx('忠臣'); },
  get assassin() { return tx('刺客'); },
  get morgana() { return tx('莫甘娜'); },
  get mordred() { return tx('莫德雷德'); },
  get oberon() { return tx('奧伯倫'); },
  get minion() { return tx('爪牙'); },
};

// ── 樹狀 if 世界線 ───────────────────────────────────────────────

/** 座位清單 → 「1、4、0」（照數字排）。 */
export function seatsZh(seats: readonly number[]): string {
  return [...seats].sort((a, b) => a - b).map((n) => (n === 10 ? '0' : String(n))).join(listSep());
}

/** 玩家改的動作寫成中文（跟騎士步驟的寫法一樣）。 */
export function playerActionText(a: MyKnightPlayerAction): string {
  switch (a.kind) {
    case 'team_propose': return tx`派隊 ${seatsZh(a.team ?? [])}家`;
    case 'team_vote': return a.vote ? tx('贊成') : tx('反對');
    case 'quest_card': return a.card === 'fail' ? tx('出失敗') : tx('出成功');
    case 'lake_target': return tx`湖 ${displaySeatNumber(a.target ?? 0)}家`;
    case 'lake_declare': return a.claim === null || a.claim === undefined ? tx('不公開湖中結果') : a.claim === 'good' ? tx('宣告是好人') : tx('宣告是壞人');
    case 'assassinate': return tx`刺殺 ${seatZh(a.target ?? 0)}`;
    default: return '';
  }
}

/** 「改」的時候動作選單的起始值：原本那一步的動作（玩家再改）。null = 這一步不能分支。 */
export function initialActionFor(entry: PracticeTraceEntry): MyKnightPlayerAction | null {
  const d = entry.detail;
  switch (entry.kind) {
    case 'team_propose': return d.team ? { kind: 'team_propose', team: [...d.team] } : null;
    case 'team_vote': return typeof d.vote === 'boolean' ? { kind: 'team_vote', vote: d.vote } : null;
    case 'quest_card': return entry.botTeam === 'evil' ? { kind: 'quest_card', card: d.card ?? 'success' } : null;
    case 'lake_target': return typeof d.target === 'number' ? { kind: 'lake_target', target: d.target } : null;
    case 'lake_declare': return { kind: 'lake_declare', target: d.target, claim: d.claim ?? null };
    case 'assassinate': return typeof d.target === 'number' ? { kind: 'assassinate', target: d.target } : null;
    default: return null;
  }
}

/** 動作選好了沒、跟原本一不一樣。 */
export function actionReady(a: MyKnightPlayerAction, entry: PracticeTraceEntry): { ok: boolean; same: boolean } {
  const orig = initialActionFor(entry);
  const sorted = (x?: number[]): string => [...(x ?? [])].sort((p, q) => p - q).join(',');
  const ok = a.kind !== 'team_propose' || (a.team ?? []).length === (entry.detail.team ?? []).length;
  const same = !!orig && sorted(a.team) === sorted(orig.team) && a.vote === orig.vote && a.card === orig.card
    && a.target === orig.target && (a.kind !== 'lake_declare' || (a.claim ?? null) === (orig.claim ?? null));
  return { ok, same };
}

/** 分支排進去了沒（「我不會這樣」都已經記了）。 */
export function branchOutcomeText(outcome: MyKnightBranchOutcome | undefined, limits: { maxBranches: number; maxDepth: number }): string | null {
  switch (outcome) {
    case 'queued': return tx('已排進去：AI 會從這一步照你改的接著打完，打好會出現在上面的分支清單。');
    case 'same': return tx('跟原本的動作一樣，沒有開新的分支（改動照樣記了）。');
    case 'limit': return tx`這局已經有 ${limits.maxBranches} 條分支，這次只記下來、不再分支。`;
    case 'depth': return tx`已經是第 ${limits.maxDepth} 層的分支，這次只記下來、不再分支。`;
    case 'duplicate': return tx('這一步已經照這個動作分過了，這次只記下來。');
    case 'queue_full': return tx('現在排隊的太多，這次只記下來、沒有分支；過幾分鐘再改一次就會排進去。');
    default: return null;
  }
}

/** 上一個分支沒打成的原因。 */
export function branchNoteText(note: MyKnightSelfGameView['myKnight']['branchNote']): string | null {
  if (note === 'invalid') return tx('上一條分支沒打成：你改的動作在那個局面不合法（例如湖過的人不能再湖），或重播對不上原本的紀錄。改動照樣記了。');
  if (note === 'memory') return tx('上一條分支沒打成：伺服器記憶體一直偏高。改動照樣記了，過一陣子再改一次。');
  if (note === 'limit') return tx('上一條分支沒打成：這局的分支已經滿了。');
  if (note === 'error') return tx('上一條分支打到一半出錯了。改動照樣記了。');
  return null;
}

/** 世界線清單：根局在最上面，分支照樹的順序（父線底下接它的分支），`depth` 用來縮排。 */
export function lineTree(branches: readonly MyKnightBranchView[]): Array<{ id: number; depth: number }> {
  const out: Array<{ id: number; depth: number }> = [{ id: 0, depth: 0 }];
  const walk = (parent: number): void => {
    for (const b of branches.filter((x) => x.parent === parent).sort((x, y) => x.id - y.id)) {
      out.push({ id: b.id, depth: b.depth });
      walk(b.id);
    }
  };
  walk(0);
  return out;
}

/** 一步在哪裡：第 R 局第 A 次派隊／第 R 局任務／湖中／刺殺。 */
export function stepWhere(e: Pick<PracticeTraceEntry, 'kind' | 'round' | 'attempt'>): string {
  if (e.kind === 'team_propose' || e.kind === 'team_vote') return tx`第 ${e.round} 局第 ${e.attempt} 次派隊`;
  if (e.kind === 'quest_card') return tx`第 ${e.round} 局任務`;
  if (e.kind === 'lake_target' || e.kind === 'lake_declare') return tx`第 ${e.round} 局湖中`;
  return tx('刺殺');
}

/** i18n 翻譯函式（react-i18next 的 `t`，練習命名空間）。 */
export type PracticeT = (key: string, opts?: Record<string, unknown>) => string;

/**
 * 決策卡標頭「這一步在哪」：用練習頁現成的 round／attempt 翻譯（英文介面不出中文）。
 * 任務牌、湖中只寫第幾局（種類那一格已經寫了動作類型）；刺殺沒有第幾局，種類那一格就是「刺殺」，位置不重複寫（空字串）。
 */
export function stepWhereT(e: Pick<PracticeTraceEntry, 'kind' | 'round' | 'attempt'>, tp: PracticeT): string {
  const round = tp('round', { round: e.round });
  if (e.kind === 'team_propose' || e.kind === 'team_vote') return `${round} ${tp('attempt', { attempt: e.attempt })}`;
  if (e.kind === 'quest_card' || e.kind === 'lake_target' || e.kind === 'lake_declare') return round;
  return '';
}

/**
 * 湖中宣告那一步，你的 AI 私下驗到的結果：跟公開宣告不一樣（說謊、不公開）才回傳——牌譜圖只畫公開宣告，
 * 一樣的話圖上那一格就是了，不用再寫一次。
 */
export function lakePrivateResult(e: Pick<PracticeTraceEntry, 'kind' | 'detail'>): 'good' | 'evil' | null {
  if (e.kind !== 'lake_declare') return null;
  const actual = e.detail?.actual;
  return (actual === 'good' || actual === 'evil') && e.detail.claim !== actual ? actual : null;
}

/**
 * 牌譜圖下面那句提示：這條線你的 AI 沒有動作 → noSteps（牌譜組不出來也要看得到）；
 * 有動作、有牌譜圖 → sameHint（講的是圖旁邊的按鈕）；其他不寫。
 */
export function selfStepsHint(steps: number, hasRecord: boolean): 'noSteps' | 'sameHint' | null {
  if (steps === 0) return 'noSteps';
  return hasRecord ? 'sameHint' : null;
}

/** 分支在清單上的名字：「分支 2：第 1 局第 4 次派隊 派隊 1、4、9家 → 派隊 4、7、8家」。 */
export function branchLabel(b: MyKnightBranchView, parentEntries: readonly PracticeTraceEntry[]): string {
  const e = parentEntries.find((x) => x.id === b.fromEntryId);
  const where = e ? stepWhere(e) : '';
  return tx`分支 ${b.id}：${where} ${e?.action ?? ''} → ${playerActionText(b.playerAction)}`.replace(/\s+/g, ' ').trim();
}

/** 回饋只列你的 AI騎士 自己的動作（百科AI 的動作看牌譜圖表／文字牌譜）。 */
export function knightEntries(entries: readonly PracticeTraceEntry[], knightSeat: number): PracticeTraceEntry[] {
  return entries.filter((e) => e.botSeat === knightSeat);
}

/** 單條理由（或一列）展開／收起。 */
export function toggleReason<T>(open: ReadonlySet<T>, id: T): Set<T> {
  const next = new Set(open);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** 理由是不是全部展開（沒有動作時算沒展開）。 */
export function allReasonsOpen<T>(open: ReadonlySet<T>, ids: readonly T[]): boolean {
  return ids.length > 0 && ids.every((id) => open.has(id));
}

/** 「全部展開／收起」：全開著就全收，不然全開。 */
export function toggleAllReasons<T>(open: ReadonlySet<T>, ids: readonly T[]): Set<T> {
  return allReasonsOpen(open, ids) ? new Set() : new Set(ids);
}

/** 預設先看哪一局（清單已照 sortSelfGames 排）：還沒按「這局看完了」的第一局，都看完了就第一局。 */
export function defaultSelfGameId(games: readonly MyKnightSelfGameSummary[], pendingIds: ReadonlySet<string>): string | null {
  return (games.find((g) => pendingIds.has(g.gameId)) ?? games[0])?.gameId ?? null;
}

// ── 本人練習局對照 ───────────────────────────────────────────────

/** 不一樣的放前面，同一類照時間順序。 */
export function sortOwnCompare(items: readonly OwnCompareItem[]): OwnCompareItem[] {
  return [...items].sort((a, b) => Number(a.same) - Number(b.same) || a.id - b.id);
}

/** 列表上一局的對照狀況。 */
export function ownCompareStateText(g: Pick<OwnPracticeListItem, 'ownCompare' | 'job' | 'note'>): string {
  if (g.job) return g.job.state === 'running' ? tx('你的 AI 正在對照…') : tx`排隊中（前面還有 ${g.job.queuePosition ?? 0} 件）`;
  const note = ownCompareNoteText(g.note);
  if (note) return note;
  const c = g.ownCompare;
  if (!c) return tx('還沒對照');
  if (c.different === 0) return tx`對照 ${c.total} 步，全部跟你一樣`;
  return tx`對照 ${c.total} 步，${c.different} 步不一樣，標了 ${c.marked} 步`;
}

/** 上一次沒對照成的原因。 */
export function ownCompareNoteText(note: OwnCompareNote | undefined): string | null {
  if (note === 'invalid') return tx('上一次沒對照成：這局的牌譜不完整（沒打完或座位不齊）。');
  if (note === 'memory') return tx('上一次沒對照成：伺服器記憶體太高，請晚點再按。');
  if (note === 'error') return tx('上一次沒對照成：伺服器出錯，請晚點再按。');
  return null;
}

/** 對照中也在排隊或在做。 */
export function ownCompareActive(job: OwnCompareJob | undefined): boolean {
  return job?.state === 'queued' || job?.state === 'running';
}

/** 標記的文字。 */
export function ownMarkText(mark: OwnCompareMark | undefined): string | null {
  if (!mark) return null;
  return mark.verdict === 'ai_right' ? tx('AI 說得對') : mark.note ? tx`我是對的：${mark.note}` : tx('我是對的');
}
