/**
 * 「我的 AI 打的局」先看哪幾局、哪幾列（站長 2026-12-13）：
 * 「都先測 2-5 + 湖中 因為這個位置最能發現每個不同角色會有的不同動作 /
 *   再來是 兩紅後的 3-5 & 前兩局是一藍一紅 第三局開紅 + 第二次湖中宣告後的 第四局派票」
 *
 * 記號同百科：R-A = 第 R 輪第 A 次派隊。三種局面（`tier` 越小越先看）：
 *   1. 打到 2-5 的局：2-5 那一列＋第一次湖中。
 *   2. 前兩輪任務都失敗、打到 3-5 的局：3-5 那一列。
 *   3. 前兩輪一成一敗、第三輪失敗、第二次湖中之後還有第四輪派隊的局：第二次湖中＋第四輪每一次派隊。
 * 一局符合好幾種時取最小的 tier、列都標。`mine` = 你的 AI騎士 在最小 tier 那幾列是隊長（派隊）或拿湖，同一個 tier 裡排前面
 *（每一家都會投票，投票不算）。
 * 只看公開的牌譜（派票、任務、湖），不含任何人的決策理由，列表上可以帶。
 * 「我的 AI 打 10 局」每局座位、角色隨機，局面沒辦法事先指定，所以是打完之後挑順序（網站 utils/myKnightSelf.ts sortSelfGames）。
 */
import type { LadyOfTheLakeRecord, QuestRecord, VoteRecord } from '@avalon/shared';
import type { PracticeTraceEntry } from './types';

export type MyKnightFocusSpot = { kind: 'proposal'; round: number; attempt: number } | { kind: 'lake'; round: number };

export interface MyKnightFocus {
  tier: 1 | 2 | 3;
  spots: MyKnightFocusSpot[];
  mine: boolean;
}

export interface MyKnightFocusLine {
  voteHistory: readonly Pick<VoteRecord, 'round' | 'attempt'>[];
  questHistory: readonly Pick<QuestRecord, 'round' | 'result'>[];
  ladyOfTheLakeHistory: readonly Pick<LadyOfTheLakeRecord, 'round'>[];
  entries: readonly Pick<PracticeTraceEntry, 'kind' | 'round' | 'attempt' | 'botSeat'>[];
}

/** 這一局要先看的局面；都不符合 = null。 */
export function myKnightFocus(line: MyKnightFocusLine, knightSeat: number): MyKnightFocus | null {
  const has = (round: number, attempt: number): boolean => line.voteHistory.some((v) => v.round === round && v.attempt === attempt);
  const quest = (round: number): 'success' | 'fail' | undefined => line.questHistory.find((q) => q.round === round)?.result;
  const lakes = [...line.ladyOfTheLakeHistory].sort((a, b) => a.round - b.round);
  const tiers: number[] = [];
  const spots: MyKnightFocusSpot[] = [];
  const same = (x: MyKnightFocusSpot, s: MyKnightFocusSpot): boolean => x.kind === s.kind && x.round === s.round && (x.kind === 'lake' || (s.kind === 'proposal' && x.attempt === s.attempt));
  // 最小 tier 的列（算 mine 用）：第一個符合的 tier 加進來的列。
  const firstTier: MyKnightFocusSpot[] = [];
  const add = (s: MyKnightFocusSpot): void => {
    if (tiers.length === 1) firstTier.push(s);
    if (!spots.some((x) => same(x, s))) spots.push(s);
  };

  if (has(2, 5)) {
    tiers.push(1);
    add({ kind: 'proposal', round: 2, attempt: 5 });
    if (lakes[0]) add({ kind: 'lake', round: lakes[0].round });
  }
  if (quest(1) === 'fail' && quest(2) === 'fail' && has(3, 5)) {
    tiers.push(2);
    add({ kind: 'proposal', round: 3, attempt: 5 });
  }
  const oneEach = [quest(1), quest(2)].filter((r) => r === 'fail').length === 1 && quest(1) !== undefined && quest(2) !== undefined;
  const r4 = line.voteHistory.filter((v) => v.round === 4).map((v) => v.attempt).sort((a, b) => a - b);
  if (oneEach && quest(3) === 'fail' && lakes[1] && r4.length > 0) {
    tiers.push(3);
    add({ kind: 'lake', round: lakes[1].round });
    for (const attempt of r4) add({ kind: 'proposal', round: 4, attempt });
  }
  if (tiers.length === 0) return null;

  const mine = line.entries.some((e) => e.botSeat === knightSeat && firstTier.some((s) => (s.kind === 'proposal'
    ? e.kind === 'team_propose' && e.round === s.round && e.attempt === s.attempt
    : (e.kind === 'lake_target' || e.kind === 'lake_declare') && e.round === s.round)));
  spots.sort((a, b) => a.round - b.round || (a.kind === b.kind ? (a.kind === 'proposal' && b.kind === 'proposal' ? a.attempt - b.attempt : 0) : a.kind === 'proposal' ? -1 : 1));
  return { tier: Math.min(...tiers) as 1 | 2 | 3, spots, mine };
}
