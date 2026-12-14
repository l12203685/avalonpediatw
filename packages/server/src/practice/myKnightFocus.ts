/**
 * 「我的 AI 打 10 局」的 10 個 spot（站長 2026-12-14）：
 * 「角色先考慮 忠臣 & 派西維爾 / 2-5 + 湖中 / 1-5 / 兩紅後的 3-5 / 藍紅紅的第四局派票 / 紅藍紅的第四局派票 /
 *   這樣剛好 兩個角色 * 五個情境 = 10 個spot」
 *
 * 記號同百科：R-A = 第 R 輪第 A 次派隊；隊長從 1家 起每次派隊輪下一家；n-5 尾家強制局不投票；湖一開始在 0家，第 2 輪任務後第一次湖。
 * 每一局玩家的 AI騎士 坐在那個 spot 的隊長位、角色固定（忠臣／派西）；spot 之前的局面由 `myKnightSelfPlay.ts` 帶到：
 *   - `forcedRounds` 裡那幾輪的 1～4 次派隊都不過（AI 自己投；過了才把隊外白球改成黑球，到不過為止）→ 每一輪都走到 n-5。
 *     R1、R2 本來就沒有異常票，自然也是走到 n-5；所以 spot 之前每一輪都是 n-5，座位照輪替算出來。
 *   - `quests` 指定的那幾輪任務結果：要紅 → 隊上沒壞人就換一個好人成壞人、隊上最後一個壞人出失敗（前面沒人出的話）；
 *     要藍 → 壞人出的失敗改成功。
 * spot 開始之後全部是 AI 自己的決定，照常打完。只帶根局；if 世界線分支在分歧點之後不帶（玩家改的動作照它的結果走）。
 * 只看公開的牌譜（派票、湖），不含任何人的決策理由，列表上可以帶。
 */
import type { VoteRecord } from '@avalon/shared';

export type MyKnightScenarioId = 's25lake' | 's15' | 's35rr' | 's4brr' | 's4rbr';
export type MyKnightScenarioRole = 'loyal' | 'percival';

export interface MyKnightScenario {
  id: MyKnightScenarioId;
  /** 列表上的名字（短）。 */
  label: string;
  /** 玩家騎士的座位（1–10；10 = 0家）= spot 的隊長。 */
  knightSeat: number;
  /** 這幾輪的 1～4 次派隊都不過（走到 n-5）。 */
  forcedRounds: readonly number[];
  /** spot 之前要的任務結果（第 r 輪 → 結果）。 */
  quests: Readonly<Record<number, 'success' | 'fail'>>;
}

export const MY_KNIGHT_SCENARIOS: readonly MyKnightScenario[] = [
  { id: 's25lake', label: '2-5＋湖', knightSeat: 10, forcedRounds: [1, 2], quests: {} },
  { id: 's15', label: '1-5', knightSeat: 5, forcedRounds: [1], quests: {} },
  { id: 's35rr', label: '兩紅後 3-5', knightSeat: 5, forcedRounds: [1, 2, 3], quests: { 1: 'fail', 2: 'fail' } },
  { id: 's4brr', label: '藍紅紅 第四局', knightSeat: 6, forcedRounds: [1, 2, 3], quests: { 1: 'success', 2: 'fail', 3: 'fail' } },
  { id: 's4rbr', label: '紅藍紅 第四局', knightSeat: 6, forcedRounds: [1, 2, 3], quests: { 1: 'fail', 2: 'success', 3: 'fail' } },
];

export const MY_KNIGHT_SCENARIO_ROLES: readonly MyKnightScenarioRole[] = ['loyal', 'percival'];

/** 存在每一局上：哪個 spot、騎士的角色。 */
export interface MyKnightScenarioPick {
  id: MyKnightScenarioId;
  role: MyKnightScenarioRole;
}

/** 一批 10 局的順序：S1～S5，每個情境先忠臣再派西。 */
export function myKnightBatchPlan(): MyKnightScenarioPick[] {
  return MY_KNIGHT_SCENARIOS.flatMap((s) => MY_KNIGHT_SCENARIO_ROLES.map((role) => ({ id: s.id, role })));
}

export function myKnightScenario(id: MyKnightScenarioId): MyKnightScenario {
  const s = MY_KNIGHT_SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error(`unknown my-knight scenario ${id}`);
  return s;
}

/** spot 之前：第 round 輪第 attempt 次派隊要不要讓它不過。 */
export function scenarioMustReject(s: MyKnightScenario, round: number, attempt: number): boolean {
  return attempt <= 4 && s.forcedRounds.includes(round);
}

/** spot 之前：第 round 輪任務要的結果（沒指定 = null）。 */
export function scenarioQuest(s: MyKnightScenario, round: number): 'success' | 'fail' | null {
  return s.quests[round] ?? null;
}

export type MyKnightFocusSpot = { kind: 'proposal'; round: number; attempt: number } | { kind: 'lake'; round: number };

export interface MyKnightFocus {
  scenario: MyKnightScenarioId;
  role: MyKnightScenarioRole;
  label: string;
  spots: MyKnightFocusSpot[];
}

/** 這一局「先看這裡」的列（spot 那幾列）；不是照 spot 打的局（舊的局）= null。 */
export function myKnightFocus(
  line: { voteHistory: readonly Pick<VoteRecord, 'round' | 'attempt'>[] },
  pick: MyKnightScenarioPick | undefined,
): MyKnightFocus | null {
  if (!pick) return null;
  const s = MY_KNIGHT_SCENARIOS.find((x) => x.id === pick.id);
  if (!s) return null;
  let spots: MyKnightFocusSpot[];
  switch (s.id) {
    case 's25lake': spots = [{ kind: 'proposal', round: 2, attempt: 5 }, { kind: 'lake', round: 2 }]; break;
    case 's15': spots = [{ kind: 'proposal', round: 1, attempt: 5 }]; break;
    case 's35rr': spots = [{ kind: 'proposal', round: 3, attempt: 5 }]; break;
    case 's4brr':
    case 's4rbr': {
      const r4 = [...new Set(line.voteHistory.filter((v) => v.round === 4).map((v) => v.attempt))].sort((a, b) => a - b);
      spots = (r4.length > 0 ? r4 : [1]).map((attempt) => ({ kind: 'proposal' as const, round: 4, attempt }));
    }
  }
  return { scenario: s.id, role: pick.role, label: s.label, spots };
}
