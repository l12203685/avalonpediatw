/**
 * 第 97 回合 `entropyCore97`（站長 12/03：AI騎士 的引擎要以資訊理論／熵為核心；同日補充：第 96 回合的四個理論——意外程度／概似比、資訊瀑布、
 * RSA 合作溝通、貝氏風險 vs 最大後驗——都要變成引擎真正的推理，對上百科的概念與思考原則）。核心在 `info/core97.ts`，這個檔是開關與接線。
 *
 * `entropyCore97` = 位元組合（預設 0＝關；關著時對局逐一相同）：
 *   1 = 讀（理論 a、b）：信念用校準過的 log-LR——真人表的鐵咬（含 3＋1 續派，`biteRead96`）、完全照派不重複算（瀑布：現在是 `evidenceOnce` 位元 1）、
 *       內黑多讀（`neiHeiRead95`）；值照真人局樣本外的對數損失挑（`scripts/infoCore97.ts --part read`），見 `READ97`。
 *   2 = 藍方隊長的隊（理論 b、c、d）：在引擎原本的關卡（鐵邏輯、表壞認定規則、湖禁區、拇指計畫）裡，挑
 *       U = −risk + α·eig + αv·eigVotes + β·signal − ρ·robust − γ·leak 最大的隊（梅林才有 leak）；權重 = 真人反推（`entropy*97`）。
 *       忠臣、派西維爾；梅林只在 γ > 0 時（預設 0 → 梅林不動，梅林走 `merlinCK97`）。
 *   4 = 紅方任務牌：相認的紅比需要的多時，照座位順序前 need 個一定出失敗、其他出成功（不多出、也不會沒人出；紅方已兩勝時照舊）。
 *   8 = 每一個決定都把各項寫進「最後一個決定的分解」（決定紀錄用；`lastInfo97`）。不改任何決定。
 *   16 = 位元 2 再加瀑布項（E8，文獻 PR #390）：瀑布中、自己有私有資訊時，扣 ρc ×「核心裡自己最懷疑的那一家是紅時這一隊會失敗的機率」（`entropyCascade97`）。
 *   32 = 位元 2 的自己看法改用「公開看法 × 私有因子」（E1）：拿掉現行信念裡不是資訊的自我先驗。
 * `merlinCK97`（另一個開關，0＝關；站長 12/03 的梅林裁定）：梅林放多少資訊看「好人的共同知識現在對不對」。先算忠臣會派的隊（同一個 U、
 * 用公開看法＝梅林假裝只知道公開資訊）；照梅林自己的看法那一隊會失敗的機率 = 共識錯的程度 ckErr。ckErr < 0.1 → 照忠臣的隊（梅林跟著走，不多放）；
 * 否則每一隊 −P_梅林(失敗) − γ0 ÷（ckErr × 關鍵程度）× 比忠臣的隊多曝光的位元（刺客世界線模型；曝光就是「忠臣、派西做不到的事」的對數概似比；
 * 梅林不需要再學東西，所以不算任務／票的資訊，傳達項就是曝光項），
 * 關鍵程度 = 任一方已兩勝時 2、其他 1。只改派隊（票、湖不經過這裡）。一定要配刺客重新擬合。
 * `roleCK97`（站長同日把這個原則擴充到每一個角色；位元組合，預設 0）。共同原則：每個人都想被認成藍方；「做了忠臣在共同知識＋忠臣可能有的私有資訊下做不到的事」
 * 就是放出能力（不像忠臣的位元 = 忠臣模型給這個動作的 −log2 機率比忠臣最可能的動作多幾位元；忠臣模型 = 同一個 U、公開看法、溫度 = 真人擬合的尺度 `LOYAL_SCALE97`）。
 *   1 = 派西維爾隊長：共識對（忠臣會派的隊照派西的看法失敗機率 < 0.1）→ 照忠臣的隊；共識錯 → 用拇指視野換隊，每多 1 位元不像忠臣付 γ ÷（共識錯 × 關鍵程度）
 *       （不像忠臣的動作會讓刺客追到資訊來源＝拇指＝梅林）。
 *   2 = 紅方隊長（相認的紅；奧伯倫不動）：共識越對（帶紅的隊在公開看法裡都不乾淨）紅方越要出手——忠臣會派的隊已經帶到足夠的紅 → 跟著走；
 *       否則每一隊 = [帶到需要的紅] × 公開乾淨機率 − γ ÷（共識對的程度 × 關鍵程度）× 不像忠臣的位元。
 *   派西的讀法（除了自己和兩個拇指，誰做了忠臣做不到的事就是紅方能力者）：這回合只量（`fit.md` 的「每個角色」表），沒有接進信念。
 * 權重：`entropyDirty97`、`entropyKappa97`、`entropyAlpha97`、`entropyAlphaVotes97`、`entropyBeta97`、`entropyRho97`、`entropyGamma97`、`entropyTau97`
 * （預設 = 兩邊都強的真人局條件 logit 擬合的值，`scripts/infoCore97Fit.py`；`docs/ai/gap/r97/fit.md`）。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, type BayesOptions } from './belief/BayesBelief';
import { camp, failsRequired, key, knownReds, publicView93 } from './Round93';
import { hash01 } from './Realism91';
import { percivalR1ThumbException } from './PercivalThumbs';
import {
  breakdownBase97, merlinLeak97, recordInfo97, teamCtx97, teamTerms97, teamsWithMe97, views97,
  type InfoBreakdown97, type InfoWeights97, type TeamTerms97,
} from './info/core97';

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const round97Stats = {
  teamSeen: 0, teamSwap: 0, merlinSeen: 0, cardSeen: 0, cardCap: 0, cascadeSeen: 0, ckSeen: 0, ckRide: 0, ckRelease: 0, ckSwap: 0, pvSeen: 0, pvRelease: 0, rsSeen: 0, rsRelease: 0,
};

/** 共識對的門檻：忠臣會派的隊照梅林的看法失敗機率低於這個 → 梅林跟著走。 */
export const CK_OK97 = 0.1;

/** 忠臣模型的溫度：U 的一個單位（多一個紅）在真人條件 logit 裡是 k = −(θ_pDirty + θ_eReds) = 1.55（兩邊都強、full；`fit.md`）。 */
export const LOYAL_SCALE97 = 1.55;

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

/**
 * 鐵律守門（三條路共用；全開不變量量測找到的）：引擎原本的隊以外，候選隊不可以破鐵律——
 * 梅林不放看得見的紅（INV-M1；引擎原本的隊如果是豁免的掩護，那一隊照舊留著），
 * 派西第 1 局（兩個拇指、還沒有任務結果）不放拇指，只留 D5 拇指疊拇指的例外（INV-R1NT）。
 * 第一版沒有這一層：merlinCK97 的「放能力」候選、roleCK97 的派西候選會挑到這種隊（全開：INV-M1 15–19、INV-R1NT 29–46）。
 */
export function ironOk97(tuning: Readonly<AgentTuning>, obs: PlayerObservation): Allowed {
  const banned = new Set<string>();
  if (obs.myRole === 'merlin') for (const id of obs.knownEvils) banned.add(id);
  const thumbs = obs.knownWizards ?? [];
  if (obs.myRole === 'percival' && (obs.currentRound ?? 1) === 1 && thumbs.length === 2) {
    const keep = percivalR1ThumbException(tuning, obs);
    for (const id of thumbs) if (id !== keep) banned.add(id);
  }
  if (banned.size === 0) return () => true;
  return (team) => !team.some((id) => banned.has(id));
}

/**
 * 照派守門（三條路共用）：引擎原本的隊不是完全照派時，候選裡拿掉完全照派的隊。
 * 第一輪量測：忠臣模型最可能的那一隊常常就是照派（公開看法裡最「好讀」），跟著它走的派西、梅林第 1 局完全照派 5.2 → 8–12%（真人 1.6%）。
 */
function noNewCopy97(c: NonNullable<ReturnType<typeof teamCtx97>>, teams: readonly (readonly string[])[], engineTeam: readonly string[], w: InfoWeights97): (readonly string[])[] {
  if (teamTerms97(c, engineTeam, w).copy === 1) return [...teams];
  const k0 = key(engineTeam);
  return teams.filter((t) => key(t) === k0 || teamTerms97(c, t, w).copy !== 1);
}

/** 梅林的 leak 只算分數最前面的幾隊（＋引擎原本那一隊）。 */
const LEAK_TOP = 12;

/** 位元 2：藍方隊長（忠臣、派西、梅林），非強制。見檔頭。不適用、沒有更好的隊時回傳原本的動作（同一個物件）。 */
export function entropyCoreTeam97(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const mode = entropyMode97(tuning);
  const ck = (tuning.merlinCK97 ?? 0) > 0 && obs.myRole === 'merlin';
  const rk = Math.floor(tuning.roleCK97 ?? 0);
  const pv = (rk & 1) !== 0 && obs.myRole === 'percival';
  const rs = (rk & 2) !== 0 && camp(obs) === 'evil' && obs.myRole !== 'oberon';
  if (((mode & 2) === 0 && !ck && !pv && !rs) || action.type !== 'team_select') return action;
  if (rs && obs.publicLoyalView !== true && obs.redLoyalView !== true && (obs.failCount ?? 0) < 4 && obs.allPlayerIds.length === 10) {
    return roleReleaseTeam97(tuning, obs, action, allowed, 'red');
  }
  if (camp(obs) !== 'good' || obs.publicLoyalView === true || obs.redLoyalView === true) return action;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival' && obs.myRole !== 'merlin') return action;
  if ((obs.failCount ?? 0) >= 4 || obs.allPlayerIds.length !== 10) return action;
  if (ck) return merlinCKTeam97(tuning, obs, action, allowed);
  if (pv) return roleReleaseTeam97(tuning, obs, action, allowed, 'percival');
  const w = weights97(tuning);
  // 梅林只有在 γ > 0（曝光有代價）時才走一般的目標；γ = 0 時梅林不動（第一輪量測：梅林照一般的目標派隊，刺中率 43 → 53%）。梅林另走 `merlinCK97`。
  if (obs.myRole === 'merlin' && !(w.gamma > 0)) return action;
  const size = action.teamIds.length;
  const c = teamCtx97(obs, opts97(tuning), size, w, { factor: (mode & 32) !== 0 });
  if (!c) return action;
  round97Stats.teamSeen++;
  if (c.cascade) round97Stats.cascadeSeen++;
  const me = obs.myPlayerId;
  const k0 = key(action.teamIds);
  const round = obs.currentRound ?? 1;
  const engine = teamTerms97(c, action.teamIds, w);
  const iron = ironOk97(tuning, obs);
  const pool: TeamTerms97[] = [];
  for (const team of teamsWithMe97(obs, size)) {
    if (key(team) === k0 || !allowed(team) || !iron(team)) continue;
    const t = teamTerms97(c, team, w);
    // 照派不重複算（理論 b）：引擎原本不是完全照派，核心也不換成完全照派（第一輪量測：擂台藍方第 2 局起的完全照派 10.8 → 14.3%，真人 12.0%）
    if (t.copy === 1 && engine.copy === 0) continue;
    pool.push(t);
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

/** `merlinCK97`：梅林照共同知識對不對決定放多少資訊（見檔頭）。只在 `entropyCoreTeam97` 裡呼叫（關卡已檢查過）。 */
function merlinCKTeam97(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction & { type: 'team_select' }, allowed: Allowed): AgentAction {
  const w = { ...weights97(tuning), gamma: 0 };
  const size = action.teamIds.length;
  const opts = opts97(tuning);
  const c = teamCtx97(obs, opts, size, w);
  const lv = publicView93(obs);
  const cl = teamCtx97(lv, opts, size, w);
  if (!c || !cl) return action;
  round97Stats.ckSeen++;
  const me = obs.myPlayerId;
  const round = obs.currentRound ?? 1;
  const k0 = key(action.teamIds);
  const iron = ironOk97(tuning, obs);
  const teams = noNewCopy97(cl, teamsWithMe97(obs, size).filter((t) => key(t) === k0 || (allowed(t) && iron(t))), action.teamIds, w);
  // 忠臣會派的隊：同一個 U、公開看法
  let loyal = action.teamIds as readonly string[];
  let lu = -Infinity;
  for (const t of teams) {
    const u = teamTerms97(cl, t, w).u;
    if (u > lu + 1e-12) { lu = u; loyal = t; }
  }
  const lt = teamTerms97(c, loyal, w);
  const ckErr = lt.pDirty;
  const qr = obs.questResults ?? [];
  const stake = qr.filter((r) => r === 'fail').length >= 2 || qr.filter((r) => r === 'success').length >= 2 ? 2 : 1;
  let best = lt;
  let extra = 0;
  const ride = ckErr < CK_OK97;
  if (ride) {
    round97Stats.ckRide++;
  } else {
    round97Stats.ckRelease++;
    // 候選：照梅林自己的看法最不會失敗的幾隊（同分時期望紅人數少的先）
    const pool = teams.map((t) => teamTerms97(c, t, w)).sort((a, b) => a.pDirty - b.pDirty || a.eReds - b.eReds).slice(0, LEAK_TOP);
    const cands = [lt, ...pool.filter((t) => key(t.team) !== key(lt.team))];
    const leak = merlinLeak97(obs, c.views.own, cands.map((t) => t.team));
    const g0 = tuning.merlinCK97 ?? 0;
    const price = g0 / Math.max(1e-3, ckErr * stake);
    let bs = -Infinity;
    let bh = 2;
    cands.forEach((t, i) => {
      const x = leak ? Math.max(0, leak[i] - leak[0]) : 0;
      t.leak = leak ? leak[i] : 0;
      const sc = -t.pDirty - price * x;
      const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${key(t.team)}|ck97`);
      if (sc > bs + 1e-12 || (Math.abs(sc - bs) <= 1e-12 && h < bh)) { bs = sc; bh = h; best = t; extra = x; }
    });
  }
  const changed = key(best.team) !== k0;
  recordInfo97(me, {
    ...breakdownBase97(obs, 'team', c.views), chosen: best, engine: teamTerms97(c, action.teamIds, w), changed,
    merlinCK: { loyalTeam: [...loyal], ckErr, stake, extraLeak: extra, rideAlong: ride },
  });
  if (!changed) return action;
  round97Stats.ckSwap++;
  return { type: 'team_select', teamIds: best.team };
}

/** 忠臣模型：每一隊「不像忠臣」的位元（比忠臣最可能的那一隊多幾位元的 −log2 機率）與忠臣最可能的那一隊。 */
function loyalPolicy97(cl: NonNullable<ReturnType<typeof teamCtx97>>, teams: readonly (readonly string[])[], w: InfoWeights97): { best: readonly string[]; bits: Map<string, number> } {
  const us = teams.map((t) => teamTerms97(cl, t, w).u);
  let bi = 0;
  us.forEach((u, i) => { if (u > us[bi] + 1e-12) bi = i; });
  const bits = new Map<string, number>();
  teams.forEach((t, i) => bits.set(key(t), (LOYAL_SCALE97 * (us[bi] - us[i])) / Math.LN2));
  return { best: teams[bi], bits };
}

/** `roleCK97`：派西維爾、紅方隊長照共同知識決定放多少能力（見檔頭）。 */
function roleReleaseTeam97(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction & { type: 'team_select' }, allowed: Allowed, kind: 'percival' | 'red'): AgentAction {
  const w = { ...weights97(tuning), gamma: 0 };
  const size = action.teamIds.length;
  const opts = opts97(tuning);
  const cl = teamCtx97(publicView93(obs), opts, size, w);
  if (!cl) return action;
  const me = obs.myPlayerId;
  const round = obs.currentRound ?? 1;
  const k0 = key(action.teamIds);
  const iron = ironOk97(tuning, obs);
  const teams = noNewCopy97(cl, teamsWithMe97(obs, size).filter((t) => key(t) === k0 || (allowed(t) && iron(t))), action.teamIds, w);
  if (teams.length === 0) return action;
  const lp = loyalPolicy97(cl, teams, w);
  const qr = obs.questResults ?? [];
  const stake = qr.filter((r) => r === 'fail').length >= 2 || qr.filter((r) => r === 'success').length >= 2 ? 2 : 1;
  const g0 = tuning.roleCKPrice97 ?? 0.25;
  const need = failsRequired(obs, round);
  let best: readonly string[] = lp.best;
  let ckErr: number;
  let ride: boolean;
  let extra = 0;
  if (kind === 'percival') {
    const c = teamCtx97(obs, opts, size, w);
    if (!c) return action;
    const own = teams.map((t) => teamTerms97(c, t, w));
    const lt = own.find((t) => key(t.team) === key(lp.best))!;
    ckErr = lt.pDirty;
    ride = ckErr < CK_OK97;
    if (!ride) {
      const price = g0 / Math.max(1e-3, ckErr * stake);
      let bs = -Infinity;
      let bh = 2;
      for (const t of own) {
        const x = lp.bits.get(key(t.team)) ?? 0;
        const sc = -t.pDirty - price * x;
        const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${key(t.team)}|pv97`);
        if (sc > bs + 1e-12 || (Math.abs(sc - bs) <= 1e-12 && h < bh)) { bs = sc; bh = h; best = t.team; extra = x; }
      }
    }
  } else {
    // 紅方：帶到需要的紅（自己＋相認的隊友）、公開看起來乾淨
    const carry = (t: readonly string[]): boolean => knownReds(obs, t) >= need;
    const pubClean = (t: readonly string[]): number => teamTerms97(cl, t, w).cleanPub;
    let bestCarry = 0;
    for (const t of teams) if (carry(t)) bestCarry = Math.max(bestCarry, pubClean(t));
    // 共識對的程度 = 1 − 帶紅的隊在公開看法裡最乾淨的那一隊的乾淨機率
    ckErr = 1 - bestCarry;
    ride = carry(lp.best) || bestCarry <= 0;
    if (!ride) {
      const price = g0 / Math.max(1e-3, ckErr * stake);
      let bs = 0; // 忠臣的隊（沒帶到紅）= 0
      let bh = 2;
      for (const t of teams) {
        if (!carry(t)) continue;
        const x = lp.bits.get(key(t)) ?? 0;
        const sc = pubClean(t) - price * x;
        const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${key(t)}|rs97`);
        if (sc > bs + 1e-12 || (Math.abs(sc - bs) <= 1e-12 && h < bh)) { bs = sc; bh = h; best = t; extra = x; }
      }
    }
  }
  if (kind === 'percival') { round97Stats.pvSeen++; if (!ride) round97Stats.pvRelease++; } else { round97Stats.rsSeen++; if (!ride) round97Stats.rsRelease++; }
  const changed = key(best) !== k0;
  recordInfo97(me, {
    ...breakdownBase97(obs, 'team', null), changed,
    role: { kind, loyalTeam: [...lp.best], ck: ckErr, stake, extraBits: extra, rideAlong: ride, chosen: [...best] },
  });
  if (!changed) return action;
  return { type: 'team_select', teamIds: [...best] };
}

/** 位元 4：紅方任務牌不多出失敗。`vote` = 引擎原本的牌；回傳要出的牌。 */
export function entropyCard97(tuning: Readonly<AgentTuning>, obs: PlayerObservation, vote: 'success' | 'fail'): 'success' | 'fail' {
  const mode = entropyMode97(tuning);
  if ((mode & 4) === 0 || obs.myTeam !== 'evil' || obs.myRole === 'oberon') return vote;
  const team = obs.proposedTeam ?? [];
  const round = obs.currentRound ?? 1;
  const need = failsRequired(obs, round);
  const redWins = (obs.questResults ?? []).filter((r) => r === 'fail').length;
  const known = new Set([obs.myPlayerId, ...obs.knownEvils]);
  // 照座位順序（每一個相認的紅看到的都一樣）
  const mates = obs.allPlayerIds.filter((id) => team.includes(id) && known.has(id));
  round97Stats.cardSeen++;
  const designated = mates.slice(0, need).includes(obs.myPlayerId);
  // 多個相認的紅同進任務（比需要的多）：照座位順序前 need 個一定出失敗（出者恆出），其他出成功（藏者恆藏）——
  // 第一版只把多出的那幾個改成成功，指定的那一個如果引擎本來要藏，就會變成沒有人出失敗（擂台任務三藍 +1.6）。
  const applies = redWins < 2 && mates.length > need;
  const card: 'success' | 'fail' = applies ? (designated ? 'fail' : 'success') : vote;
  const capped = applies && !designated && vote === 'fail';
  if ((mode & 8) !== 0) recordInfo97(obs.myPlayerId, { ...breakdownBase97(obs, 'card', null), card: { need, knownRedsOnTeam: mates.length, designated, capped }, changed: card !== vote });
  if (card === vote) return vote;
  if (capped) round97Stats.cardCap++;
  return card;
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
