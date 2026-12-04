/**
 * 紅藍互相剝削（RSI 第 2 層，`docs/ai/rsi/RED_BLUE.md`）找到、要交站長決定的藍方混同開關。全部預設關。
 *
 * 站長 2026-12-03（意思）：一個動作如果只有一種角色會做（100%），做的人就等於被認出來——例如紅方聽牌時在可能失敗的隊上內黑，
 * 如果只有梅林會這樣投，刺客就鎖定梅林；派西、忠臣也會這樣投，梅林的範圍就鎖不住。
 *
 * `poolNeiHeiRB = θ`（0–1，0 = 關）：忠臣／派西、投票、自己在隊上、不是隊長、非強制（第 1–4 次提議）、紅方已兩勝、這一票本來是贊成，
 * 而且自己的後驗 P(隊上沒有紅) < θ → 改投反對（內黑）。忠臣的後驗就是公開視角；派西用自己看得到的拇指。
 * 不做：隊長自己的提議、重提自己這一局派過的隊（`leaderSelfApproveReason`，硬規則）；後驗算不出來。
 * `poolNeiHeiScopeRB`（位元）：1 = 第 3 局起紅方還沒兩勝也做（鎖定帳：AI騎士 第 3 局起在有紅的隊上內黑、隊被否決的人 69% 是梅林，真人 21%）；2 = 只有第 3 局起。
 * `poolNeiHeiMixRB = q`（0 = 每次）：只在照座位、局、第幾次提議、隊雜湊 < q 的決策點做（混合策略）。
 * 只改忠臣／派西自己的票（贊成 → 反對），不碰梅林、紅方、派隊、湖、刺殺。A0、A1 不相干。開關關時逐局相同（不抽亂數、不改狀態）。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { PlayerObservation } from './types';
import { bayesOptionsOf, bayesTeamClean } from './belief/BayesBelief';
import { leaderSelfApproveReason } from './GoodLeadConsistent';
import { observerLakeTargets } from './ObserverRules';
import { publicView93 } from './Round93';

/** 診斷計數（研究腳本用；不影響決策）。 */
export const rsiRedBlueStats = { poolNeiHeiApplies: 0, poolNeiHeiFlips: 0, spreads: 0, hides: 0, showBad: 0, mimics: 0 };

function hash01(key: string): number {
  let h = 0x811c9dc5;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return (h % 10000) / 10000;
}

/** 範圍（不含後驗門檻與混合）：純函數，不抽亂數。 */
export function poolNeiHeiApplies(tuning: Readonly<AgentTuning>, obs: PlayerObservation, vote: boolean): boolean {
  if (!((tuning.poolNeiHeiRB ?? 0) > 0) || !vote) return false;
  if (obs.gamePhase !== 'team_vote' || obs.myTeam !== 'good') return false;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return false;
  const team = obs.proposedTeam ?? [];
  if (!team.includes(obs.myPlayerId) || obs.currentLeader === obs.myPlayerId) return false;
  if ((obs.failCount ?? 0) >= 4) return false;
  const scope = tuning.poolNeiHeiScopeRB ?? 0;
  const round = obs.currentRound ?? 1;
  if ((scope & 2) !== 0 && round < 3) return false;
  const redMatch = (obs.questResults ?? []).filter((r) => r === 'fail').length >= 2;
  if (!redMatch && !((scope & 1) !== 0 && round >= 3)) return false;
  if (leaderSelfApproveReason(tuning, obs)) return false;
  return true;
}

/** 這一票要不要改成內黑（true = 改投反對）。 */
export function poolNeiHeiFlip(tuning: Readonly<AgentTuning>, obs: PlayerObservation, vote: boolean): boolean {
  if (!poolNeiHeiApplies(tuning, obs, vote)) return false;
  rsiRedBlueStats.poolNeiHeiApplies++;
  const q = tuning.poolNeiHeiMixRB ?? 0;
  const team = obs.proposedTeam ?? [];
  if (q > 0 && hash01(`rb|${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${team.join(',')}`) >= q) return false;
  const p = bayesTeamClean(obs, team, bayesOptionsOf(tuning));
  if (p === null || !(p < tuning.poolNeiHeiRB)) return false;
  rsiRedBlueStats.poolNeiHeiFlips++;
  return true;
}

// ───────────── 站長 12/03 混同分類（輪流最佳回應的候選；全部預設關，關的時候不抽亂數、不改狀態） ─────────────

/**
 * 派隊・外灑（`spreadLeadRB`；站長 12/03 釐清：外灑＝隊長派一支「不含自己」的隊，兩方都有、低頻）：隊長（非強制）以比例 q
 * （照座位、局、第幾次提議雜湊）把自己從原本的隊拿掉，換成隊外一個人——
 *   藍方：自己最信任的（P(紅) 最低）；紅方：隊上沒有別的紅時先換進一個隊友（保留出失敗的能力），否則公開視角最不可疑的人。
 * 換完要過 `ok`（呼叫端給：藍方的閘門與自己的票、所有角色的旁觀規則）；都不過 → null。
 * 誰會做看 `spreadLeadRolesRB`（位元）：1 忠臣、2 派西、4 梅林、8 紅方；0 = 3。派西還沒有任務結果時不做（INV-R1NT）；紅方已兩勝時藍方不做。
 */
export function spreadLeadTeam(tuning: Readonly<AgentTuning>, obs: PlayerObservation, team: readonly string[], ok: (t: readonly string[]) => boolean): string[] | null {
  const q = tuning.spreadLeadRB ?? 0;
  if (!(q > 0) || (obs.failCount ?? 0) >= 4 || !team.includes(obs.myPlayerId)) return null;
  const roles = (tuning.spreadLeadRolesRB ?? 0) || 3;
  const red = obs.myTeam === 'evil';
  const bit = red ? 8 : obs.myRole === 'loyal' ? 1 : obs.myRole === 'percival' ? 2 : obs.myRole === 'merlin' ? 4 : 0;
  if ((roles & bit) === 0) return null;
  if (!red && (obs.questResults ?? []).filter((r) => r === 'fail').length >= 2) return null;
  if (obs.myRole === 'percival' && (obs.questResults ?? []).length === 0) return null;
  if (hash01(`sp|${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}`) >= q) return null;
  const opts = bayesOptionsOf(tuning);
  const view = red ? publicView93(obs) : obs;
  const pRed = (id: string): number => { const c = bayesTeamClean(view, [id], opts); return c === null ? 0.5 : 1 - c; };
  const evils = obs.knownEvils ?? [];
  const mateOnTeam = team.some((id) => id !== obs.myPlayerId && evils.includes(id));
  const rank = (id: string): number => (red && !mateOnTeam && evils.includes(id) ? -1 : pRed(id));
  const outsiders = obs.allPlayerIds.filter((id) => id !== obs.myPlayerId && !team.includes(id))
    .map((id) => [id, rank(id)] as const)
    .filter(([, v]) => red || v < 0.9)
    .sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0]));
  for (const [id] of outsiders) {
    const t = team.map((x) => (x === obs.myPlayerId ? id : x));
    if (ok(t)) { rsiRedBlueStats.spreads++; return t; }
  }
  return null;
}

/**
 * 投票・忠臣模仿梅林的訊號（`loyalMimicMerlinRB`；站長 12/03：藍方不被認出是因為忠臣也混同、模仿能力者的訊號）：忠臣／派西
 * （非強制、不是隊長、第 2 局起）本來要投贊成，隊上有自己最懷疑的 k 個人之一（k = 梅林看得到的紅的人數）而且他的 P(紅) ≥ 0.3 →
 * 以比例 q 改投反對（梅林式的黑球）。只會把贊成改成反對（不碰 INV-V1 這類「不能贊成」的閘門）。0 = 關。
 */
export function loyalMimicMerlinFlip(tuning: Readonly<AgentTuning>, obs: PlayerObservation, vote: boolean): boolean {
  const q = tuning.loyalMimicMerlinRB ?? 0;
  if (!(q > 0) || !vote || obs.gamePhase !== 'team_vote' || obs.myTeam !== 'good') return false;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return false;
  if ((obs.failCount ?? 0) >= 4 || obs.currentLeader === obs.myPlayerId || (obs.currentRound ?? 1) < 2) return false;
  if (leaderSelfApproveReason(tuning, obs)) return false;
  const team = obs.proposedTeam ?? [];
  if (hash01(`mm|${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${team.join(',')}`) >= q) return false;
  const k = (AVALON_CONFIG[obs.playerCount]?.roles ?? []).filter((r) => MERLIN_SEES.has(r)).length;
  if (k === 0) return false;
  const opts = bayesOptionsOf(tuning);
  const scored = obs.allPlayerIds.filter((id) => id !== obs.myPlayerId)
    .map((id) => [id, 1 - (bayesTeamClean(obs, [id], opts) ?? 1)] as const)
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  const top = scored.slice(0, k).filter(([, v]) => v >= 0.3).map(([id]) => id);
  if (!team.some((id) => top.includes(id))) return false;
  rsiRedBlueStats.mimics++;
  return true;
}

const MERLIN_SEES = new Set<string>(['assassin', 'morgana', 'oberon', 'minion']);

/** 出任務・藏（`redHideMidRB`）：紅方在任務隊上、第 3 局起、兩方都沒聽牌（A1／INV-Q2 不碰）、隊上沒有其他看得到的紅，本來要出失敗 → 以比例 p 出成功。 */
export function redHideMidFlip(tuning: Readonly<AgentTuning>, obs: PlayerObservation, fail: boolean): boolean {
  const p = tuning.redHideMidRB ?? 0;
  if (!(p > 0) || !fail || obs.myTeam !== 'evil' || obs.gamePhase !== 'quest_vote') return false;
  if ((obs.currentRound ?? 1) < 3) return false;
  const res = obs.questResults ?? [];
  if (res.filter((r) => r === 'fail').length >= 2 || res.filter((r) => r === 'success').length >= 2) return false;
  const team = obs.proposedTeam ?? [];
  if (!team.includes(obs.myPlayerId) || team.some((id) => id !== obs.myPlayerId && (obs.knownEvils ?? []).includes(id))) return false;
  if (hash01(`hm|${obs.myPlayerId}|${obs.currentRound ?? 1}|${team.join(',')}`) >= p) return false;
  rsiRedBlueStats.hides++;
  return true;
}

/**
 * 湖中・表壞（`redLakeShowBadRB`）：紅方持湖以比例 p 湖一個藍方很少湖的人——旁觀規則允許的目標裡（INV-SB-LR／LG 是硬規則，
 * 公開證明紅／藍的人不能湖），公開視角最不可疑的那一個（藍方湖最可疑的人，最不可疑的就是藍方很少湖的）；同分先挑隊友。
 * 只剩一個合法目標 → null（沒得選，照原本的規則）。
 */
export function redLakeShowBadTarget(tuning: Readonly<AgentTuning>, obs: PlayerObservation, validTargets: readonly string[]): string | null {
  const p = tuning.redLakeShowBadRB ?? 0;
  if (!(p > 0) || obs.myTeam !== 'evil' || validTargets.length === 0) return null;
  if (hash01(`lb|${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.lakeHistory?.length ?? 0}`) >= p) return null;
  const allowed = observerLakeTargets(obs, validTargets);
  if (allowed.length < 2) return null;
  const pub = publicView93(obs);
  const opts = bayesOptionsOf(tuning);
  const scored = allowed.map((id) => [id, 1 - (bayesTeamClean(pub, [id], opts) ?? 0.5)] as const);
  const mate = (id: string): number => ((obs.knownEvils ?? []).includes(id) ? 0 : 1);
  scored.sort((a, b) => a[1] - b[1] || mate(a[0]) - mate(b[0]) || a[0].localeCompare(b[0]));
  rsiRedBlueStats.showBad++;
  return scored[0][0];
}

/** 湖中・宣告假結果（`redLakeFrameRB`／`redLakeCoverRB`）：湖到藍說紅、湖到紅說藍的比例。沒開或不適用 → null（照原本的規則）。 */
export function redLakeClaimOverride(tuning: Readonly<AgentTuning>, obs: PlayerObservation, targetId: string, actual: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
  if (obs.myTeam !== 'evil') return null;
  const key = `lc|${obs.myPlayerId}|${targetId}|${obs.lakeHistory?.length ?? 0}`;
  const frame = tuning.redLakeFrameRB ?? 0;
  const cover = tuning.redLakeCoverRB ?? 0;
  if (actual === 'good' && frame > 0) return hash01(key) < frame ? 'evil' : 'good';
  if (actual === 'evil' && cover > 0) return hash01(key) < cover ? 'good' : 'evil';
  return null;
}
