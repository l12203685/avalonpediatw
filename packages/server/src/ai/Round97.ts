/**
 * 第 97 回合 `entropyCore97`（站長 12/03：AI騎士 的引擎要以資訊理論／熵為核心；同日補充：第 96 回合的四個理論——意外程度／概似比、資訊瀑布、
 * RSA 合作溝通、貝氏風險 vs 最大後驗——都要變成引擎真正的推理，對上百科的概念與思考原則）。核心在 `info/core97.ts`，這個檔是開關與接線。
 *
 * `entropyCore97` = 位元組合（預設 0＝關；關著時對局逐一相同）：
 *   1 = 讀（理論 a、b）：信念用校準過的 log-LR——真人表的鐵咬（含 3＋1 續派，`biteRead96`）、完全照派不重複算（瀑布：`copyDiscount55`）、
 *       內黑多讀（`neiHeiRead95`）；值照真人局樣本外的對數損失挑（`scripts/infoCore97.ts --part read`），見 `READ97`。
 *   2 = 藍方隊長的隊（理論 b、c、d）：在引擎原本的關卡（鐵邏輯、表壞認定規則、湖禁區、拇指計畫）裡，挑
 *       U = −risk + α·eig + αv·eigVotes + β·signal − ρ·robust − γ·leak 最大的隊（梅林才有 leak）；權重 = 真人反推（`entropy*97`）。
 *   4 = 紅方任務牌：相認的紅不出比需要更多的失敗（照座位順序前 need 個出；紅方已兩勝時照舊）。
 *   8 = 每一個決定都把各項寫進「最後一個決定的分解」（決定紀錄用；`lastInfo97`）。不改任何決定。
 *   16 = 位元 2 再加瀑布項（E8，文獻 PR #390）：瀑布中、自己有私有資訊時，扣 ρc ×「核心裡自己最懷疑的那一家是紅時這一隊會失敗的機率」（`entropyCascade97`）。
 *   32 = 位元 2 的自己看法改用「公開看法 × 私有因子」（E1）：拿掉現行信念裡不是資訊的自我先驗。
 * 權重：`entropyDirty97`、`entropyKappa97`、`entropyAlpha97`、`entropyAlphaVotes97`、`entropyBeta97`、`entropyRho97`、`entropyGamma97`、`entropyTau97`
 * （預設 = 兩邊都強的真人局條件 logit 擬合的值，`scripts/infoCore97Fit.py`；`docs/ai/gap/r97/fit.md`）。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, type BayesOptions } from './belief/BayesBelief';
import { camp, failsRequired, key } from './Round93';
import { hash01 } from './Realism91';
import {
  breakdownBase97, merlinLeak97, recordInfo97, teamCtx97, teamTerms97, teamsWithMe97, views97,
  type InfoBreakdown97, type InfoWeights97, type TeamTerms97,
} from './info/core97';

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const round97Stats = { teamSeen: 0, teamSwap: 0, merlinSeen: 0, cardSeen: 0, cardCap: 0, cascadeSeen: 0 };

export { READ97, readTuning97 } from './info/read97';

export function entropyMode97(t: Readonly<Partial<AgentTuning>>): number {
  return Math.max(0, Math.floor(t.entropyCore97 ?? 0));
}

export function weights97(t: Readonly<Partial<AgentTuning>>): InfoWeights97 {
  return {
    dirty: t.entropyDirty97 ?? 1,
    kappa: t.entropyKappa97 ?? 0,
    alpha: t.entropyAlpha97 ?? 0,
    alphaVotes: t.entropyAlphaVotes97 ?? 0,
    beta: t.entropyBeta97 ?? 0,
    rho: t.entropyRho97 ?? 0,
    gamma: t.entropyGamma97 ?? 0,
    tau: t.entropyTau97 ?? 0.1,
    cascade: (entropyMode97(t) & 16) !== 0 ? t.entropyCascade97 ?? 0 : 0,
  };
}

function opts97(t: Readonly<AgentTuning>): BayesOptions {
  return bayesOptionsOf(t);
}

type Allowed = (team: readonly string[]) => boolean;

/** 梅林的 leak 只算分數最前面的幾隊（＋引擎原本那一隊）。 */
const LEAK_TOP = 12;

/** 位元 2：藍方隊長（忠臣、派西、梅林），非強制。見檔頭。不適用、沒有更好的隊時回傳原本的動作（同一個物件）。 */
export function entropyCoreTeam97(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const mode = entropyMode97(tuning);
  if ((mode & 2) === 0 || action.type !== 'team_select') return action;
  if (camp(obs) !== 'good' || obs.publicLoyalView === true || obs.redLoyalView === true) return action;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival' && obs.myRole !== 'merlin') return action;
  if ((obs.failCount ?? 0) >= 4 || obs.allPlayerIds.length !== 10) return action;
  const w = weights97(tuning);
  const size = action.teamIds.length;
  const c = teamCtx97(obs, opts97(tuning), size, w, { factor: (mode & 32) !== 0 });
  if (!c) return action;
  round97Stats.teamSeen++;
  if (c.cascade) round97Stats.cascadeSeen++;
  const me = obs.myPlayerId;
  const k0 = key(action.teamIds);
  const round = obs.currentRound ?? 1;
  const engine = teamTerms97(c, action.teamIds, w);
  const pool: TeamTerms97[] = [];
  for (const team of teamsWithMe97(obs, size)) {
    if (key(team) === k0 || !allowed(team)) continue;
    pool.push(teamTerms97(c, team, w));
  }
  const merlin = obs.myRole === 'merlin' && w.gamma > 0;
  if (merlin) {
    round97Stats.merlinSeen++;
    pool.sort((a, b) => b.u - a.u);
    const top = pool.slice(0, LEAK_TOP);
    const leak = merlinLeak97(obs, c.views.own, [action.teamIds, ...top.map((t) => t.team)]);
    if (leak) {
      engine.leak = leak[0];
      engine.u -= w.gamma * leak[0];
      top.forEach((t, i) => { t.leak = leak[i + 1]; t.u -= w.gamma * leak[i + 1]; });
    }
    pool.length = 0;
    pool.push(...top);
  }
  let best: TeamTerms97 | null = null;
  let bestH = 2;
  for (const t of pool) {
    if (!(t.u > engine.u + 1e-9)) continue;
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${key(t.team)}|ec97`);
    if (!best || t.u > best.u + 1e-12 || (Math.abs(t.u - best.u) <= 1e-12 && h < bestH)) { best = t; bestH = h; }
  }
  const b: InfoBreakdown97 = {
    ...breakdownBase97(obs, 'team', c.views), chosen: best ?? engine, engine, changed: best !== null,
    ...(c.cascade ? { cascadeCore: c.cascade.core, cascadeSuspect: c.cascade.suspect } : {}),
    ...(c.factorKl !== undefined ? { factorKl: c.factorKl } : {}),
  };
  recordInfo97(me, b);
  if (!best) return action;
  round97Stats.teamSwap++;
  return { type: 'team_select', teamIds: best.team };
}

/** 位元 4：紅方任務牌不多出失敗。`vote` = 引擎原本的牌；回傳要出的牌。 */
export function entropyCard97(tuning: Readonly<AgentTuning>, obs: PlayerObservation, vote: 'success' | 'fail'): 'success' | 'fail' {
  const mode = entropyMode97(tuning);
  if ((mode & 4) === 0 || vote !== 'fail' || obs.myTeam !== 'evil' || obs.myRole === 'oberon') return vote;
  const team = obs.proposedTeam ?? [];
  const round = obs.currentRound ?? 1;
  const need = failsRequired(obs, round);
  const redWins = (obs.questResults ?? []).filter((r) => r === 'fail').length;
  const known = new Set([obs.myPlayerId, ...obs.knownEvils]);
  // 照座位順序（每一個相認的紅看到的都一樣）
  const mates = obs.allPlayerIds.filter((id) => team.includes(id) && known.has(id));
  round97Stats.cardSeen++;
  const designated = mates.slice(0, need).includes(obs.myPlayerId);
  const capped = redWins < 2 && mates.length > need && !designated;
  if ((mode & 8) !== 0) recordInfo97(obs.myPlayerId, { ...breakdownBase97(obs, 'card', null), card: { need, knownRedsOnTeam: mates.length, designated, capped }, changed: capped });
  if (!capped) return vote;
  round97Stats.cardCap++;
  return 'success';
}

/** 位元 8：投票的分解（不改票）。 */
export function entropyVoteInfo97(tuning: Readonly<AgentTuning>, obs: PlayerObservation, approve: boolean): void {
  if ((entropyMode97(tuning) & 8) === 0 || camp(obs) !== 'good' || obs.publicLoyalView === true) return;
  const team = obs.proposedTeam ?? [];
  if (team.length === 0) return;
  const w = weights97(tuning);
  const opts = opts97(tuning);
  const c = teamCtx97({ ...obs, myPlayerId: obs.myPlayerId }, opts, team.length, w);
  if (!c) return;
  const t = teamTerms97(c, team, w);
  // 公開聽者：好人投贊成的機率 = 公開看法下 Σ 世界 × 投票格
  const on = team.includes(obs.myPlayerId);
  const pub = c.views.pub;
  const tm = team.reduce((m, id) => m | pub.bitOf(id), 0);
  let pa = 0;
  for (let j = 0; j < pub.worlds.length; j++) pa += pub.wts[j] * c.cells(false, on, (pub.worlds[j] & tm) !== 0);
  const s = (p: number): number => -Math.log2(Math.min(1 - 1e-6, Math.max(1e-6, p)));
  recordInfo97(obs.myPlayerId, { ...breakdownBase97(obs, 'vote', c.views), vote: { approve, pDirty: t.pDirty, eig: t.eig, signalApprove: s(pa), signalReject: s(1 - pa) }, changed: false });
}

/** 位元 8：刺殺的分解（不改刺殺）。`merlinLog` = 刺客世界線的 log P(梅林 = 座位)。 */
export function entropyAssassinInfo97(tuning: Readonly<AgentTuning>, obs: PlayerObservation, merlinLog: ReadonlyMap<string, number> | null): void {
  if ((entropyMode97(tuning) & 8) === 0 || !merlinLog || merlinLog.size === 0) return;
  const ps = [...merlinLog.values()].map((x) => Math.exp(x));
  const tot = ps.reduce((a, b) => a + b, 0);
  let h = 0;
  for (const p of ps) { const q = p / tot; if (q > 0) h -= q * Math.log2(q); }
  recordInfo97(obs.myPlayerId, { ...breakdownBase97(obs, 'assassinate', null), assassin: { hMerlin: h, topP: Math.max(...ps) / tot }, changed: false });
}

/** 位元 8：任何決定前先記兩個看法的熵（沒有更細的分解時用）。 */
export function entropyViewsInfo97(tuning: Readonly<AgentTuning>, obs: PlayerObservation): void {
  if ((entropyMode97(tuning) & 8) === 0 || camp(obs) !== 'good') return;
  recordInfo97(obs.myPlayerId, breakdownBase97(obs, 'team', views97(obs, opts97(tuning))));
}
