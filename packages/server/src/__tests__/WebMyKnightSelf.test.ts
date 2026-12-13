/**
 * 「讓我的 AI 打 10 局」網站端的純函式（web/src/utils/myKnightSelf.ts）：按鈕文字、停用時的說明（還有哪幾局沒按「這局看完了」）、
 * 進度、列表順序；座位寫 N家、第 10 位 0家。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  actionReady,
  branchLabel,
  branchOutcomeText,
  allReasonsOpen,
  defaultSelfGameId,
  entriesByRow,
  entryRowKey,
  focusRank,
  focusRowKey,
  focusText,
  isUnlike,
  knightEntries,
  unlikeCount,
  toggleAllReasons,
  toggleReason,
  gameReviewText,
  initialActionFor,
  lineTree,
  playerActionText,
  lastNoteText,
  MY_KNIGHT_SELF_BUTTON,
  ownCompareActive,
  ownCompareStateText,
  ownMarkText,
  sortOwnCompare,
  whenZh,
  partialBatchText,
  seatZh,
  selfGamesHint,
  sortSelfGames,
  stepWhereT,
} from '../../../web/src/utils/myKnightSelf';
import type { MyKnightBranchView, MyKnightLineView, MyKnightSelfGameSummary, MyKnightSelfStatus, OwnCompareItem } from '../../../web/src/services/myKnight';
import type { PracticeTraceEntry, PracticeTracePayload } from '../../../web/src/services/practice';
import { scoresheetRoom } from '../../../web/src/utils/practiceScoresheet';
import { formatPracticeReplayText } from '../../../web/src/utils/practiceReplayText';

const base: MyKnightSelfStatus = {
  eligible: true, trained: true, knightName: 'AI騎士_ED', batchSize: 10, keep: 20, state: 'idle',
  gate: { batchId: null, pending: 0, games: [] }, canStart: true, games: [],
};

function game(index: number, batchStartedAt: number, unviewed = 0, changed = 0, lines = 1): MyKnightSelfGameSummary {
  return {
    gameId: `MYKNIGHT-${batchStartedAt}-${index}`, endedAt: batchStartedAt + index, winner: 'good', humanSeat: 10, humanRole: 'merlin', humanTeam: 'good',
    knights: [], decisionCount: 3, flaggedCount: 0, source: 'myKnightSelf',
    myKnight: { batchId: `b${batchStartedAt}`, batchStartedAt, index, batchSize: 10, knightName: 'AI騎士_ED', lines, unviewed, changed },
  };
}

describe('我的 AI 打 10 局：網站文字', () => {
  it('按鈕固定 10 局；座位 10 寫 0家', () => {
    expect(MY_KNIGHT_SELF_BUTTON).toBe('讓我的 AI 打 10 局');
    expect(seatZh(10)).toBe('0家');
    expect(seatZh(4)).toBe('4家');
  });

  it('可以按 → 沒有說明；沒騎士、排隊、進行中、記憶體暫停、還有局沒按「這局看完了」→ 各自的說明', () => {
    expect(selfGamesHint(base)).toBeNull();
    expect(selfGamesHint({ ...base, eligible: false, reason: '要先訓練' })).toBe('要先訓練');
    expect(selfGamesHint({ ...base, state: 'queued', queuePosition: 2 })).toContain('前面還有 2 位');
    expect(selfGamesHint({ ...base, state: 'running', progress: { done: 3, total: 10, waitingMemory: false } })).toContain('3／10');
    expect(selfGamesHint({ ...base, state: 'running', progress: { done: 3, total: 10, waitingMemory: true } })).toContain('記憶體');
    const blocked = selfGamesHint({
      ...base, canStart: false,
      gate: { batchId: 'b', pending: 3, games: [{ gameId: 'a', index: 2, unviewed: 1 }, { gameId: 'b', index: 9, unviewed: 2 }] },
    });
    expect(blocked).toContain('還有 2 局沒按「這局看完了」');
    expect(blocked).toContain('第 2 局、');
    expect(blocked).toContain('第 9 局（2 條世界線）');
    expect(lastNoteText('memory')).toContain('記憶體');
    // 伺服器中途重開：上一批只存下 4 局。
    const partial = { ...base, canStart: false, gate: { batchId: 'b', pending: 2, games: [{ gameId: 'a', index: 1, unviewed: 1 }, { gameId: 'c', index: 3, unviewed: 1 }], played: 4, batchSize: 10 } };
    expect(partialBatchText(partial)).toContain('只打完 4／10 局');
    expect(partialBatchText(partial)).toContain('都按過「這局看完了」就能再打');
    expect(partialBatchText({ ...partial, branchesRunning: 1 })).toBe('上一批只打完 4／10 局就停了（例如伺服器中途重新啟動）。');
    expect(partialBatchText({ ...partial, canStart: true, gate: { ...partial.gate, pending: 0, games: [] } })).toContain('可以再打 10 局');
    expect(partialBatchText({ ...partial, state: 'running' })).toBeNull();
    expect(partialBatchText({ ...partial, lastNote: 'error' })).toBeNull();
    expect(partialBatchText({ ...partial, gate: { ...partial.gate, played: 10 } })).toBeNull();
    expect(partialBatchText(base)).toBeNull();
    expect(lastNoteText(undefined)).toBeNull();
  });

  it('列表：新的一批在前、同一批照局序；看完了沒、改了幾步', () => {
    const sorted = sortSelfGames([game(2, 100), game(1, 200), game(1, 100), game(3, 200)]);
    expect(sorted.map((g) => `${g.myKnight!.batchStartedAt}-${g.myKnight!.index}`)).toEqual(['200-1', '200-3', '100-1', '100-2']);
    expect(gameReviewText(game(1, 1, 1))).toBe('還沒按「這局看完了」');
    expect(gameReviewText(game(1, 1, 1, 2))).toBe('還沒按「這局看完了」（改了 2 步）');
    expect(gameReviewText(game(1, 1, 2, 0, 3))).toBe('還有 2 條世界線沒按「看完了」');
    expect(gameReviewText(game(1, 1, 0))).toBe('已看完');
    expect(gameReviewText(game(1, 1, 0, 2))).toBe('已看完（改了 2 步）');
  });

  it('先看的局面排前面：同一批裡 2-5＋湖 → 兩紅後 3-5 → 一藍一紅後第三局紅；同一種你的 AI 有動作的先；新的一批還是在前', () => {
    const withFocus = (g: MyKnightSelfGameSummary, tier?: 1 | 2 | 3, mine = false): MyKnightSelfGameSummary => (tier
      ? { ...g, myKnight: { ...g.myKnight!, focus: { tier, mine, spots: [{ kind: 'proposal', round: tier + 1, attempt: 5 }] } } }
      : g);
    const sorted = sortSelfGames([
      withFocus(game(1, 200)),
      withFocus(game(2, 200), 3),
      withFocus(game(3, 200), 2),
      withFocus(game(4, 200), 1),
      withFocus(game(5, 200), 2, true),
      withFocus(game(1, 100), 1, true),
    ]);
    expect(sorted.map((g) => `${g.myKnight!.batchStartedAt}-${g.myKnight!.index}`)).toEqual(['200-4', '200-5', '200-3', '200-2', '200-1', '100-1']);
    expect(focusRank(undefined)).toBeGreaterThan(focusRank({ tier: 3, mine: false, spots: [] }));
    // 預設打開的局 = 排第一個還沒看完的（先看的局面）。
    expect(defaultSelfGameId(sorted, new Set(sorted.map((g) => g.gameId)))).toBe(sorted[0].gameId);
    expect(focusText({ tier: 1, mine: false, spots: [{ kind: 'proposal', round: 2, attempt: 5 }, { kind: 'lake', round: 2 }] })).toBe('2-5、2湖');
    expect(focusText(undefined)).toBeNull();
  });

  it('還有 if 世界線在打：按鈕說明先講這個', () => {
    expect(selfGamesHint({ ...base, canStart: false, branchesRunning: 2 })).toContain('if 世界線還在打（2 條）');
  });
});

const entry = (over: Partial<PracticeTraceEntry>): PracticeTraceEntry => ({
  id: 3, at: 0, round: 1, attempt: 4, kind: 'team_propose', botSeat: 4, botRole: 'merlin', botTeam: 'good',
  action: '派隊 1、4、9家', detail: { team: [1, 4, 9] }, reason: 'r', source: 'agent', ...over,
});
const line = (winner: 'good' | 'evil', quests: Array<['success' | 'fail', number]>): MyKnightLineView => ({
  winner, voteHistory: [], ladyOfTheLakeHistory: [], entries: [],
  questHistory: quests.map(([result, failCount], i) => ({ round: i + 1, team: [], result, failCount })),
});
const branch = (id: number, parent: number, depth: number, team: number[]): MyKnightBranchView => ({
  id, parent, depth, fromEntryId: 3, fromDecision: 9, playerAction: { kind: 'team_propose', team }, createdAt: 0,
  line: line('evil', []), reviews: {},
});

describe('我的 AI 打 10 局：樹狀 if 世界線（網站）', () => {
  it('改的動作寫成中文；選單起始值是原本的動作；好人出任務不能改成失敗', () => {
    expect(playerActionText({ kind: 'team_propose', team: [8, 4, 7] })).toBe('派隊 4、7、8家');
    expect(playerActionText({ kind: 'team_propose', team: [10, 1] })).toBe('派隊 1、0家');
    expect(playerActionText({ kind: 'team_vote', vote: false })).toBe('反對');
    expect(playerActionText({ kind: 'lake_declare', target: 3, claim: null })).toBe('不公開湖中結果');
    expect(playerActionText({ kind: 'assassinate', target: 10 })).toBe('刺殺 0家');
    expect(initialActionFor(entry({}))).toEqual({ kind: 'team_propose', team: [1, 4, 9] });
    expect(initialActionFor(entry({ kind: 'quest_card', detail: { card: 'success' } }))).toBeNull();
    expect(initialActionFor(entry({ kind: 'quest_card', botTeam: 'evil', detail: { card: 'success' } }))).toEqual({ kind: 'quest_card', card: 'success' });
  });

  it('派隊要選滿同樣人數；跟原本一樣（順序不同也算）不開新世界線', () => {
    const e = entry({});
    expect(actionReady({ kind: 'team_propose', team: [4, 7] }, e)).toEqual({ ok: false, same: false });
    expect(actionReady({ kind: 'team_propose', team: [4, 7, 8] }, e)).toEqual({ ok: true, same: false });
    expect(actionReady({ kind: 'team_propose', team: [9, 4, 1] }, e)).toEqual({ ok: true, same: true });
  });

  it('到上限、已經分過：說明照樣記了、只是不分支', () => {
    const limits = { maxBranches: 3, maxDepth: 2 };
    expect(branchOutcomeText('limit', limits)).toContain('3 條');
    expect(branchOutcomeText('depth', limits)).toContain('第 2 層');
    expect(branchOutcomeText('queued', limits)).toContain('接著打完');
    expect(branchOutcomeText(undefined, limits)).toBeNull();
  });

  it('世界線清單照樹的順序；分支名字寫哪一步改成什麼', () => {
    const bs = [branch(1, 0, 1, [4, 7, 8]), branch(2, 0, 1, [2, 3, 4]), branch(3, 1, 2, [1, 2, 3])];
    expect(lineTree(bs)).toEqual([{ id: 0, depth: 0 }, { id: 1, depth: 1 }, { id: 3, depth: 2 }, { id: 2, depth: 1 }]);
    expect(branchLabel(bs[0], [entry({})])).toBe('分支 1：第 1 回合第 4 次派隊 派隊 1、4、9家 → 派隊 4、7、8家');
  });

  it('回饋只列自己的 AI 的動作', () => {
    const es = [entry({ id: 1, botSeat: 3 }), entry({ id: 2, botSeat: 10 }), entry({ id: 3, botSeat: 3 })];
    expect(knightEntries(es, 3).map((e) => e.id)).toEqual([1, 3]);
    expect(knightEntries(es, 5)).toEqual([]);
  });

  it('理由：預設收起；逐條點開／收起；全部展開／收起', () => {
    const ids = [1, 2, 3];
    let open: ReadonlySet<number> = new Set<number>();
    expect(allReasonsOpen(open, ids)).toBe(false);
    open = toggleReason(open, 2);
    expect([...open]).toEqual([2]);
    expect(allReasonsOpen(open, ids)).toBe(false);
    open = toggleAllReasons(open, ids);
    expect([...open].sort()).toEqual([1, 2, 3]);
    expect(allReasonsOpen(open, ids)).toBe(true);
    open = toggleReason(open, 1);
    expect(allReasonsOpen(open, ids)).toBe(false);
    open = toggleAllReasons(toggleAllReasons(open, ids), ids);
    expect(open.size).toBe(0);
    expect(allReasonsOpen(new Set(), [])).toBe(false);
  });

  it('文字紀錄旁的回饋：騎士的步對到牌譜圖的列（派隊／投票 → 那次派隊、任務牌 → 任務列、湖 → 湖列），刺殺放圖下面', () => {
    expect(entryRowKey({ kind: 'team_vote', round: 2, attempt: 5 })).toBe('p2-5');
    expect(entryRowKey({ kind: 'team_propose', round: 1, attempt: 1 })).toBe('p1-1');
    expect(entryRowKey({ kind: 'quest_card', round: 3, attempt: 0 })).toBe('m3');
    expect(entryRowKey({ kind: 'lake_declare', round: 2, attempt: 0 })).toBe('l2');
    expect(entryRowKey({ kind: 'assassinate', round: 5, attempt: 0 })).toBeNull();
    expect(focusRowKey({ kind: 'lake', round: 3 })).toBe('l3');
    expect(focusRowKey({ kind: 'proposal', round: 3, attempt: 5 })).toBe('p3-5');
    const es = [
      entry({ id: 1, kind: 'team_vote', round: 2, attempt: 5 }),
      entry({ id: 2, kind: 'team_propose', round: 2, attempt: 5 }),
      entry({ id: 3, kind: 'lake_target', round: 2, attempt: 0 }),
      entry({ id: 4, kind: 'assassinate', round: 5, attempt: 0 }),
      entry({ id: 5, kind: 'team_vote', round: 4, attempt: 1 }),
    ];
    const { byRow, others } = entriesByRow(es, new Set(['p2-5', 'l2']));
    expect(byRow.get('p2-5')!.map((e) => e.id)).toEqual([1, 2]);
    expect(byRow.get('l2')!.map((e) => e.id)).toEqual([3]);
    expect(others.map((e) => e.id)).toEqual([4, 5]);
  });

  it('「像我」（explicit／implicit）不算改過的步', () => {
    expect(isUnlike({ verdict: 'unlike', note: 'x', at: 1 })).toBe(true);
    expect(isUnlike({ verdict: 'like', at: 1, implicit: true })).toBe(false);
    expect(isUnlike(undefined)).toBe(false);
    expect(unlikeCount({ e1: { verdict: 'like', at: 1, implicit: true }, e2: { verdict: 'unlike', note: 'x', at: 1 }, e3: { verdict: 'like', at: 2 } })).toBe(1);
  });

  it('預設先看還沒按「看完了」的第一局，都看完了看第一局', () => {
    const gs = [game(1, 2000), game(2, 2000), game(3, 2000)];
    expect(defaultSelfGameId(gs, new Set([gs[1].gameId, gs[2].gameId]))).toBe(gs[1].gameId);
    expect(defaultSelfGameId(gs, new Set())).toBe(gs[0].gameId);
    expect(defaultSelfGameId([], new Set())).toBeNull();
  });
});

describe('我的 AI 打的局：牌譜圖表／文字牌譜用的房間', () => {
  const ROLES = ['merlin', 'percival', 'loyal', 'loyal', 'assassin', 'loyal', 'morgana', 'loyal', 'oberon', 'mordred'] as const;
  const trace = (assassinTargetSeat?: number): PracticeTracePayload => ({
    roomId: 'MYKNIGHT-1', ownerId: 's3', winner: 'good', canFlag: false, flagsLeft: 0, flaggedEntryIds: [], entries: [], humanSeat: 3, endedAt: 1,
    seats: ROLES.map((role, i) => ({
      seat: i + 1, playerId: `s${i + 1}`, name: `AI騎士_百科_${i + 1}`, role, team: ['assassin', 'morgana', 'oberon', 'mordred'].includes(role) ? 'evil' : 'good', isBot: true,
    })),
    scoresheet: {
      voteHistory: [], ladyOfTheLakeHistory: [],
      questHistory: [1, 2, 3].map((round) => ({ round, team: ['s1', 's2'], result: 'success' as const, failCount: 0 })),
      ...(assassinTargetSeat ? { assassinTargetSeat } : {}),
    },
  });

  it('刺殺對象（座位）→ assassinTargetId；文字牌譜寫出被刺的座位；分支刺別人就寫別人', () => {
    const root = scoresheetRoom(trace(2));
    expect(root?.room.assassinTargetId).toBe('s2');
    expect(root?.me.id).toBe('s3');
    expect(formatPracticeReplayText(root!.room)).toContain('刺殺對象: 2');
    const branch = scoresheetRoom(trace(10));
    expect(branch?.room.assassinTargetId).toBe('s10');
    expect(formatPracticeReplayText(branch!.room)).toContain('刺殺對象: 0');
  });

  it('沒有刺殺：沒有 assassinTargetId，文字牌譜寫「無」', () => {
    const r = scoresheetRoom(trace());
    expect(r?.room.assassinTargetId).toBeUndefined();
    expect(formatPracticeReplayText(r!.room)).toContain('刺殺對象: 無');
  });
});

describe('本人練習局對照（網站）', () => {
  const item = (id: number, same: boolean): OwnCompareItem => ({ id, kind: 'team_vote', round: 1, attempt: 1, human: '贊成', ai: same ? '贊成' : '反對', same, reason: 'r' });

  it('不一樣的放前面，同一類照時間順序', () => {
    expect(sortOwnCompare([item(1, true), item(2, false), item(3, true), item(4, false)]).map((i) => i.id)).toEqual([2, 4, 1, 3]);
  });

  it('列表上的狀況：還沒對照／排隊／正在對照／沒對照成／幾步不一樣', () => {
    expect(ownCompareStateText({})).toBe('還沒對照');
    expect(ownCompareStateText({ job: { state: 'queued', queuePosition: 2 } })).toBe('排隊中（前面還有 2 件）');
    expect(ownCompareStateText({ job: { state: 'running' } })).toBe('你的 AI 正在對照…');
    expect(ownCompareStateText({ note: 'invalid' })).toContain('牌譜不完整');
    expect(ownCompareStateText({ ownCompare: { knightName: 'AI騎士_X', at: 1, total: 6, different: 0, marked: 0 } })).toBe('對照 6 步，全部跟你一樣');
    expect(ownCompareStateText({ ownCompare: { knightName: 'AI騎士_X', at: 1, total: 6, different: 2, marked: 1 } })).toBe('對照 6 步，2 步不一樣，標了 1 步');
    expect(ownCompareActive({ state: 'queued' })).toBe(true);
    expect(ownCompareActive(undefined)).toBe(false);
  });

  it('標記文字與時間', () => {
    expect(ownMarkText(undefined)).toBeNull();
    expect(ownMarkText({ verdict: 'ai_right', at: 1 })).toBe('AI 說得對');
    expect(ownMarkText({ verdict: 'me_right', note: '5 家很可疑', at: 1 })).toBe('我是對的：5 家很可疑');
    expect(whenZh(Date.UTC(2026, 11, 9, 6, 5))).toContain('14:05');
  });
});

describe('回饋清單「這一步在哪」走練習頁翻譯', () => {
  // 用 practice.ts 裡真正的 en／zh-TW 字串當翻譯表（簡單 {{x}} 代入），確認英文介面不出中文。
  const src = readFileSync(resolve(__dirname, '../../../web/src/i18n/practice.ts'), 'utf8');
  const enStart = src.indexOf('const en');
  const table = (block: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const k of ['round', 'attempt', 'assassination']) {
      const m = block.match(new RegExp(`\\n  ${k}: '([^']+)'`));
      if (m) out[k] = m[1];
    }
    return out;
  };
  const tFor = (dict: Record<string, string>) => (key: string, opts?: Record<string, unknown>): string =>
    (dict[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, n: string) => String(opts?.[n] ?? ''));
  const en = tFor(table(src.slice(enStart)));
  const zh = tFor(table(src.slice(0, enStart)));
  const cjk = /[㐀-鿿]/;

  it('英文：派隊／投票／任務／湖中／刺殺都沒有中文', () => {
    const kinds = ['team_propose', 'team_vote', 'quest_card', 'lake_target', 'lake_declare', 'assassinate'] as const;
    for (const kind of kinds) {
      const text = stepWhereT({ kind, round: 2, attempt: 3 }, en);
      expect(text).not.toMatch(cjk);
    }
    expect(stepWhereT({ kind: 'team_vote', round: 2, attempt: 3 }, en)).toBe('Round 2 Proposal 3');
    expect(stepWhereT({ kind: 'quest_card', round: 4, attempt: 1 }, en)).toBe('Round 4');
    expect(stepWhereT({ kind: 'assassinate', round: 5, attempt: 1 }, en)).toBe('Assassination');
  });

  it('中文照常', () => {
    expect(stepWhereT({ kind: 'team_propose', round: 1, attempt: 2 }, zh)).toBe('第 1 回合 第 2 次派隊');
    expect(stepWhereT({ kind: 'lake_target', round: 3, attempt: 1 }, zh)).toBe('第 3 回合');
    expect(stepWhereT({ kind: 'assassinate', round: 5, attempt: 1 }, zh)).toBe('刺殺');
  });
});
