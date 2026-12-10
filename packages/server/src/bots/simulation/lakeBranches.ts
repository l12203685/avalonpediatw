/**
 * 2-5＋湖（站長 2026-11-27 原話：「我覺得對於理解思考幫助最大的應該會是2-5的選擇跟湖中（沒有失敗/一張失敗/兩張失敗 分別會湖誰）」；
 * 2026-12-09 站長回報（轉述）：2-5＋湖中這類題目只出到 2-5 的派隊就結束，沒有接著問三種任務結果時要怎麼湖）。
 *
 * 2-5 的隊長幾乎都是 0家（第 1、2 局都派到第 5 次時：1-5 是 5家、2-5 是 0家），而 0家 手上有首湖（湖中女神一開始在 0家，
 * 第 2 局結束後第一次用）。百科〈開局與派票位置〉：「0 家：第一次派票是 2-5 尾家強制局，而且手上有首湖。組合和湖中要當成
 * 同一套決定一起想」。題庫裡 2-5 的題目 98% 以上是這種（2026-12-09 量：1353 題裡 1332 題）。
 *
 * 所以這種 2-5 題（隊長＝首湖的持有者，這一桌有用湖）在你 /派 之後接一步：**你派的那一隊**出任務，結果是
 *   全藍（0 張失敗）／1 張失敗／2 張失敗
 * 時你（拿湖的 0家）各會湖誰（`/湖 全藍 3 為什麼`）。三個分支在同一題、同一個題號裡答，/公布 一起對：
 * 每個分支列你湖誰、AI騎士 會湖誰（現有湖中題的解法 aiRead.aiPicks，照「這一隊出這個結果」的假想紀錄重算）和理由，
 * 以及題庫裡同處境真人的分布（human.ts lakeHumanAggFor）。
 *
 * 分支要「從你的角度可能發生」才出（`branchOptions`）：隊伍裡至少要有 N 個可能是紅的人才會出 N 張失敗——
 * 好人自己、你確定是好人的人不算（梅林派的隊裡沒有看到的紅時，只剩莫德雷德可能在隊上，就不出 2 張失敗）。
 *
 * 跟 lakeQuiz.ts（湖中題）的差別：湖中題停在真人那一次湖的當下，紀錄是真的；這裡的三個結果是假想的
 * （只有其中一個可能跟真人那一局一樣），所以 /公布 另外寫真人那一局實際的結果和湖。
 * 站長 2026-12-01 湖中題「藍已經兩次成功的不出」：這裡照 2026-11-27 的原話三種都出（第 1 局成功時「全藍」就是兩藍），題目上講明。
 */
import { BRANCH_FAILS, type BranchFails } from './commands';
import { enumerateWorlds, viewerConstraints } from './logic';
import { FAILS_REQUIRED, eventIndexOfProposal, publicEvents, viewAt, type SimGame } from './scenario';
import { maskOf } from './seats';

/** 首湖的持有者（湖中女神一開始在 0家）。 */
export const FIRST_LAKE_HOLDER = 10;

export { BRANCH_FAILS, type BranchFails, type BranchPick } from './commands';

/** 分支的白話：全藍／1 失敗／2 失敗。 */
export function branchLabel(fails: number): string {
  return fails === 0 ? '全藍' : `${fails} 失敗`;
}

/** 題型字串（紀錄的「題型」欄、公布的標題）：`2-5＋湖（全藍）`、`2-5＋湖（1 失敗）`、`2-5＋湖（2 失敗）`。 */
export function branchKindLabel(fails: number): string {
  return `2-5＋湖（${branchLabel(fails)}）`;
}

/** 這一題（派票題）有沒有「2-5＋湖」那一步：第 2 局第 5 次、隊長是首湖的持有者、這一桌有用湖。 */
export function lakeBranchApplies(game: SimGame, s: { decision: number; seat: number; assassin?: boolean; lake?: number }): boolean {
  if (s.assassin || s.lake !== undefined) return false;
  const p = game.proposals[s.decision];
  if (!p || p.round !== 2 || p.attempt !== 5 || p.leaderSeat !== s.seat || s.seat !== FIRST_LAKE_HOLDER) return false;
  return game.lakes[0]?.round === 2;
}

/** 首湖可以湖的座位：拿湖的人以外每一家。 */
export function branchTargets(holderSeat: number = FIRST_LAKE_HOLDER): number[] {
  return Array.from({ length: 10 }, (_, i) => i + 1).filter((s) => s !== holderSeat);
}

/**
 * 你派的這一隊出任務，從你（`seat`，2-5 那一刻看得到的資訊）的角度可能出現哪幾種結果。
 * 0 張一定可能（紅方可以出成功）；N 張要隊上至少 N 個可能是紅的人：用確定資訊的世界（logic.ts）找有沒有一個世界成立。
 * 隊伍人數比 N 少也不出。
 */
export function branchOptions(game: SimGame, seat: number, decision: number, team: readonly number[]): BranchFails[] {
  const events = publicEvents(game);
  const view = viewAt(game, seat, eventIndexOfProposal(events, decision), events);
  const base = viewerConstraints(view);
  const mask = maskOf(team);
  return BRANCH_FAILS.filter((f) => {
    if (f === 0) return true;
    if (team.length < f) return false;
    return enumerateWorlds({ ...base, missions: [...base.missions, { mask, fails: f }] }).length > 0;
  });
}

/**
 * 假想的紀錄：到 2-5 為止的派票，2-5 換成 `team` 出任務、第 2 局出 `fails` 張失敗，接著 0家 拿湖（還沒湖）。
 * 給現有湖中題的 AI 解法用（aiRead.aiPicks 的 `{ kind: 'lake', lake: 0 }`）：buildReplayObservation 只放湖之前的東西，
 * 所以湖的目標用不到（填第一個可以湖的座位）。局號加尾巴，AI 的種子跟真的那一局分開（同一隊、同一個結果每次一樣）。
 */
export function branchGame(game: SimGame, decision: number, team: readonly number[], fails: BranchFails): SimGame {
  const sorted = [...team].sort((a, b) => a - b);
  const proposals = game.proposals.slice(0, decision + 1).map((p) => (p.globalIndex === decision
    ? { ...p, teamSeats: sorted, plusSeats: [], minusSeats: [], wentOnMission: true }
    : p));
  const round = game.proposals[decision].round;
  const quests = [
    ...game.quests.filter((q) => q.round < round),
    { round, teamSeats: sorted, successCount: sorted.length - fails, failCount: fails, failed: fails >= FAILS_REQUIRED[round - 1] },
  ];
  const holder = FIRST_LAKE_HOLDER;
  const lakes = [{ round, holderSeat: holder, targetSeat: branchTargets(holder)[0], claim: null }];
  // 後面的事（刺殺、湖鏈修正）跟假想的紀錄無關：不帶。
  return {
    id: `${game.id}~${sorted.map((s) => (s === 10 ? 0 : s)).join('')}~${fails}`,
    playerCount: game.playerCount,
    seatRoles: game.seatRoles,
    proposals,
    quests,
    lakes,
    lakeChainValid: true,
    winner: game.winner,
  };
}
