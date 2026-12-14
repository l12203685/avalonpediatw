/**
 * 「我的 AI 打 10 局」的 10 個 spot（站長 2026-12-14）：
 * 「角色先考慮 忠臣 & 派西維爾 / 2-5 + 湖中 / 1-5 / 兩紅後的 3-5 / 藍紅紅的第四局派票 / 紅藍紅的第四局派票 /
 *   這樣剛好 兩個角色 * 五個情境 = 10 個spot」
 *
 * 記號同百科：R-A = 第 R 輪第 A 次派隊；隊長從 1家 起每次派隊輪下一家；n-5 尾家強制局不投票；湖一開始在 0家，第 2 輪任務後第一次湖。
 * 每一局都是 AI 自然打出來的（站長 2026-12-14：訊號要看整段資訊流，假的票、假的隊伍會壞掉 spot 的資訊）：
 * 玩家的 AI騎士 坐 `seats` 的一家、角色固定（忠臣／派西），其他座位與角色照常隨機，所有人照自己的 AI 打；
 * 每次派隊之前用 `myKnightScenarioCheck` 看公開紀錄（第幾輪第幾次、誰當隊長、任務結果）對不對得上 spot，
 * 對不上就換一個種子重打（`myKnightSelfPlay.ts` `findMyKnightScenarioGame`），不改任何人的票、隊伍或任務牌。
 * 唯一的備案（自然打太久找不到）：壞人自己的任務牌照 spot 要的結果選（出不出失敗本來就是壞人自己決定，不會留下矛盾的公開資訊），
 * 用到的局記在紀錄上（`MyKnightScenarioResult.fallbackCards`）。
 * 只看公開的牌譜（派票、湖），不含任何人的決策理由，列表上可以帶。
 */
import type { VoteRecord } from '@avalon/shared';

export type MyKnightScenarioId = 's25lake' | 's15' | 's35rr' | 's4brr' | 's4rbr';
export type MyKnightScenarioRole = 'loyal' | 'percival';

export interface MyKnightScenario {
  id: MyKnightScenarioId;
  /** 列表上的名字（短）。 */
  label: string;
  /**
   * 玩家騎士坐哪一家（1–10；10 = 0家）。好幾家 = 第 k 次試坐 `seats[(k − 1) % 長度]`
   * （第四局派票：第四輪誰派隊要看前三輪各用了幾次派隊，自然打不固定）。
   */
  seats: readonly number[];
  /** spot 之前的任務結果（第 1、2、… 局，照順序）。 */
  quests: readonly ('success' | 'fail')[];
  /** spot：第 `round` 輪騎士當隊長的那一次派隊（`attempt` 沒給 = 那一輪騎士當隊長的任何一次）。 */
  spot: { round: number; attempt?: number };
}

export const MY_KNIGHT_SCENARIOS: readonly MyKnightScenario[] = [
  // 騎士 0家：第一、二輪都走到尾家 → 2-5 輪到 0家，也是第一次湖的人。
  { id: 's25lake', label: '2-5＋湖', seats: [10], quests: [], spot: { round: 2, attempt: 5 } },
  { id: 's15', label: '1-5', seats: [5], quests: [], spot: { round: 1, attempt: 5 } },
  // 騎士 5家：前兩輪都走到尾家、兩局都紅，第三輪也走到尾家。
  { id: 's35rr', label: '兩紅後 3-5', seats: [5], quests: ['fail', 'fail'], spot: { round: 3, attempt: 5 } },
  // 第四局派票：前三輪多半都走到尾家，第四輪從 6家起派；騎士坐 6家（偶爾 7家）最常輪到（分布見 `docs/ai/my_knight_self_games_plan.md`）。
  { id: 's4brr', label: '藍紅紅 第四局', seats: [6, 6, 7], quests: ['success', 'fail', 'fail'], spot: { round: 4 } },
  { id: 's4rbr', label: '紅藍紅 第四局', seats: [6, 6, 7], quests: ['fail', 'success', 'fail'], spot: { round: 4 } },
];

export const MY_KNIGHT_SCENARIO_ROLES: readonly MyKnightScenarioRole[] = ['loyal', 'percival'];

/** 一批裡的一局：哪個 spot、騎士的角色。 */
export interface MyKnightScenarioPick {
  id: MyKnightScenarioId;
  role: MyKnightScenarioRole;
}

/** 存在每一局上：哪個 spot、騎士的角色，加上怎麼找到的。舊的局（2026-12-14 前）沒有 `tries`。 */
export interface MyKnightScenarioResult extends MyKnightScenarioPick {
  /** 打了幾局才自然打出這個 spot（含這一局）。 */
  tries?: number;
  /**
   * 備案：自然打一直找不到，這幾個決定（完整動作紀錄的 `d`）是壞人的任務牌照 spot 要的結果選的（不是他的 AI 選的）。
   * 沒有 = 整局都是 AI 自己的決定。
   */
  fallbackCards?: number[];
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

/** 第 k 次試（1 起）騎士坐哪一家。 */
export function myKnightScenarioSeat(s: MyKnightScenario, attemptNo: number): number {
  return s.seats[(Math.max(1, attemptNo) - 1) % s.seats.length];
}

const mod10 = (n: number): number => ((n % 10) + 10) % 10;

/** 現在打到哪：第 `round` 輪第 `attempt` 次派隊、隊長 `leaderSeat` 家（還沒派），前面幾局的任務結果。 */
export interface MyKnightScenarioAt {
  round: number;
  attempt: number;
  leaderSeat: number;
  quests: readonly ('success' | 'fail')[];
}

/**
 * 自然打的局，每一次派隊之前問一次（只看公開紀錄，什麼都不改）：
 *   - 'spot'：這一次派隊就是 spot（騎士當隊長、前面的任務結果都對）；
 *   - 'no'：已經不可能打到 spot（任務結果不對、spot 輪不到騎士派、spot 已經過了）→ 這一局不要；
 *   - 'wait'：還不知道，接著打。
 * spot 有指定第幾次時，前面幾輪也看得出來：從現在到 spot 還會有幾次派隊（這一輪剩 0～(5 − 第幾次) 次、中間每一輪 1～5 次、
 * spot 那一輪第 A 次），怎麼算都輪不到騎士就是 'no'（例：騎士 5家 的 3-5 = 前兩輪都要走到尾家，第一輪提早過了就不可能）。
 */
export function myKnightScenarioCheck(s: MyKnightScenario, knightSeat: number, at: MyKnightScenarioAt): 'spot' | 'no' | 'wait' {
  for (let i = 0; i < Math.min(at.quests.length, s.quests.length); i++) {
    if (at.quests[i] !== s.quests[i]) return 'no';
  }
  const { round, attempt } = s.spot;
  if (at.round > round) return 'no';
  const need = mod10(knightSeat - at.leaderSeat);
  if (at.round === round) {
    if (attempt === undefined) {
      // 這一輪騎士是第幾次派隊：超過 5 次就輪不到。
      const mine = at.attempt + need;
      if (mine > 5) return 'no';
      return need === 0 ? 'spot' : 'wait';
    }
    if (at.attempt > attempt || mod10(at.leaderSeat + attempt - at.attempt - knightSeat) !== 0) return 'no';
    return at.attempt === attempt ? 'spot' : 'wait';
  }
  if (attempt === undefined) return 'wait';
  const mid = round - at.round - 1;
  const min = mid + attempt;
  const max = 5 - at.attempt + 5 * mid + attempt;
  for (let t = min; t <= max; t++) if (mod10(t) === need) return 'wait';
  return 'no';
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
  pick: MyKnightScenarioPick | MyKnightScenarioResult | undefined,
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
  // 用到備案（壞人自己的任務牌照 spot 出）的局：清單上註明。
  const fallback = 'fallbackCards' in pick && (pick.fallbackCards?.length ?? 0) > 0;
  return { scenario: s.id, role: pick.role, label: fallback ? `${s.label}・壞人任務牌照 spot 出` : s.label, spots };
}
