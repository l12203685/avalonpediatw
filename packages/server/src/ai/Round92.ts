/**
 * 第 92 回合（第 1、2 局的資訊流；站長 2026-12-01）：
 * 「第一局 & 第二局 的主要目的是 盡可能在有限資訊內找到全好 所以方法跟路本來就不限一種 而且 找的過程中也可以順便完成三藍目標
 *   所以開紅有時候是換取資訊 目前AI騎士 做的都只是把機率最大化 並沒有把後續效應跟資訊傳遞考慮進去」
 * 「而且我覺得還是沒有做到遞迴優化的資訊流思考 ({1-1} => {1-2} = read({1-1}) => {1-3} = read({1-2} & {1-1}) = read(read({1-1}) & {1-1}) => ...)」
 * 「另外也要考慮如果走向分支 也就是要採用 偏向極化/平滑 的哪一種策略」
 *
 * 開關（全部預設 0＝關；關著時對局逐一相同）：
 * - `infoValue92` = λ（0 關）：忠臣／派西當隊長、第 1、2 局（`infoScope92` 位元 1 再加第 3 局）非強制：候選隊（自己＋其他人）的分數
 *   = P(乾淨) + λ × 任務結果對 210 個紅方世界的期望資訊（bits，用隊長自己的後驗）+ μ × 延續價值，挑最高的；
 *   延續價值 `infoCont92` = μ：任務結果出來之後，下一局「最乾淨的隊」的乾淨機率的期望值（Σ_結果 P(結果) × max_T' P(T' 乾淨 | 結果)）。
 *   硬規則照舊：候選隊要過隊長的閘門（必定失敗／被支配、自己的投票規則、湖的禁區、派西的拇指計畫、表壞認定規則都在 `allowed` 裡）。
 * - `branch92` = τ ∈ [−1, 1]（0 關）：分支點的極化／平滑——在乾淨機率 ≥ `BRANCH_BAND_92` × 上一步那一隊的隊裡，
 *   分數 = P(乾淨)/P(上一步) + τ × 期望資訊／最大期望資訊；τ > 0 偏向「結果出來會把讀法分得很開」的隊（極化），τ < 0 偏向「不管結果怎樣讀法都差不多」的隊（平滑）。
 *   `branch92Rule`：0 = 每個分支點都用 τ；1 = 只在第 2 局（第 1 局結果出來之後）；2 = 只在第 1 局；3 = 第 1 局失敗之後的第 2 局用 τ、第 1 局成功之後的第 2 局用 −τ。
 * - `infoScope92` 位元 2：梅林也用同一套（公開視角的後驗算分數，排除他看得到的紅），不讓他因為「不做資訊計畫」被認出來。
 * - `tablePlan92` = δ（0 關；站長 12/01「現在的AI騎士都沒有大局觀 很像各玩各的」）：忠臣／派西當隊長、第 1–3 局第 1–4 次提議：
 *   先用公開視角模擬「這一局接下來到第 5 次為止的每一個隊長」會派的隊（坐在他位置的忠臣看公開紀錄算出來最乾淨、含自己的隊），
 *   再在乾淨機率 ≥ δ × 正式流程那一隊的隊裡，挑讓「這一局全部提議（之前的＋自己的＋模擬的）合起來看過的座位」最多的（整桌一起搜，不是每一家各自算同一支隊）；
 *   同分比乾淨機率，再比固定雜湊。硬規則照舊（`allowed`）。
 * - `redPlan92`（紅方大局觀；站長 12/01「紅方也要有大局觀 不只藍方」「紅方湖中也要考慮下一湖交給誰」；位元，0 關）：
 *   1 = 湖：紅方持湖（不是奧伯倫）把「湖給誰＝下一個持湖者」算進去——後面還有湖時，只有 `RED_LAKE_MATE_NEXT_92` 的機會交給看得到的隊友
 *   （讓下一湖也在紅方手上），其他照公開視角的忠臣挑；最後一湖 `RED_LAKE_MATE_LAST_92`；剛從隊友手上拿到湖的紅方不再用「紅湖紅」洗隊友
 *   （照公開視角的忠臣挑）。比例照兩邊都強的真人紅方（`scripts/bigPicture92.py`）；座位＋第幾湖＋比分雜湊，不用亂數。
 *   A0（藍方持湖說實話）與表壞認定規則不受影響（只動紅方挑誰；被公開證明是紅的持湖者照舊走表壞規則那一段）。
 * - `recursiveRead92` = d（1／2；0 關）：忠臣座位的信念把第 1、2 局每個非強制提議用第 d 層派隊模型讀
 *   （{1-2} 透過 read({1-1}) 讀，{1-3} 透過 read({1-2} & {1-1}) 讀……），加上「第 d 層 − 第 0 層」的對數差；見 `belief/levelK92.ts`。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesWorlds, missionProbPublic } from './belief/BayesBelief';
import { hash01 } from './Realism91';
import { anotherLakeFollows } from './GoodLakeInfo';
import { percivalNoThumbsR1Active, percivalR1ThumbException } from './PercivalThumbs';

export { levelKDelta92, LEVEL_K_92 } from './belief/levelK92';

/** `branch92`：分支點的候選範圍（乾淨機率 ≥ 這個比例 × 上一步那一隊）。 */
export const BRANCH_BAND_92 = 0.8;
/** `redPlan92` 位元 1：後面還有湖時，紅方持湖交給看得到的隊友的比例（兩邊都強的真人紅方 15–27%，機器人 98–99%）。 */
export const RED_LAKE_MATE_NEXT_92 = 0.25;
/** `redPlan92` 位元 1：最後一湖交給看得到的隊友的比例（真人 12–20%，機器人 41–43%）。 */
export const RED_LAKE_MATE_LAST_92 = 0.15;

/** 診斷計數（自我對打拆解用；不影響決策）。 */
export const round92Stats = { info: 0, branch: 0, merlin: 0, considered: 0, plan: 0, planConsidered: 0, redLake: 0 };

type Allowed = (team: readonly string[]) => boolean;

const SIZE_BY_ROUND = [3, 4, 4, 5, 5];
const NEED_BY_ROUND = [1, 1, 1, 2, 1];

function combos<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]): void => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i <= items.length - (k - acc.length); i++) { acc.push(items[i]); pick(i + 1, acc); acc.pop(); }
  };
  pick(0, []);
  return out;
}

const popcount = (x: number): number => { let c = 0; while (x) { x &= x - 1; c++; } return c; };

/**
 * 站長 10/14 第 1 局派西不帶拇指（INV-R1NT；D5 拇指疊拇指的例外照舊）：派西第 1 局的候選隊不放這些人。
 * 照這一桌的開關（`percivalNoThumbsR1`、`percivalR1ThumbOnThumb`），和正式流程一樣（站長裁定 2026-12-02 開成預設時補上）。
 */
function percivalR1Banned(obs: PlayerObservation, tuning: Readonly<AgentTuning>): Set<string> {
  if (!percivalNoThumbsR1Active(tuning, obs)) return new Set();
  const keep = percivalR1ThumbException(tuning, obs);
  return new Set((obs.knownWizards ?? []).filter((id) => id !== keep));
}
const key = (team: readonly string[]): string => [...team].sort().join(',');

function entropyBits(ws: ArrayLike<number>): number {
  let tot = 0;
  for (let i = 0; i < ws.length; i++) tot += ws[i];
  if (!(tot > 0)) return 0;
  let h = 0;
  for (let i = 0; i < ws.length; i++) { const p = ws[i] / tot; if (p > 0) h -= p * Math.log2(p); }
  return h;
}

/** 一支隊在 (worlds, wts) 下：P(乾淨＝紅的人數 < 需要的失敗張數)、任務結果的期望資訊（bits）、各結果的後驗（給延續價值）。 */
export function missionInfo92(round: number, worlds: readonly number[], wts: readonly number[], teamMask: number, wantPosts = false):
  { clean: number; eig: number; posts: { p: number; w: number[] }[] } {
  const need = NEED_BY_ROUND[round - 1] ?? 1;
  const ks = worlds.map((w) => popcount(w & teamMask));
  let clean = 0;
  for (let j = 0; j < worlds.length; j++) if (ks[j] < need) clean += wts[j];
  const h0 = entropyBits(wts);
  const maxF = Math.min(5, Math.max(0, ...ks));
  let eig = 0;
  const posts: { p: number; w: number[] }[] = [];
  for (let f = 0; f <= maxF; f++) {
    const joint = worlds.map((_, j) => wts[j] * missionProbPublic(round, ks[j], f));
    const p = joint.reduce((a, b) => a + b, 0);
    if (!(p > 1e-12)) continue;
    eig += p * (h0 - entropyBits(joint));
    if (wantPosts) posts.push({ p, w: joint.map((x) => x / p) });
  }
  return { clean, eig, posts };
}

/** 第 r 局的分支規則：τ 的正負號（0 = 這裡不用）。 */
function branchSign(rule: number, obs: PlayerObservation): number {
  const round = obs.currentRound ?? 1;
  if (rule === 1) return round === 2 ? 1 : 0;
  if (rule === 2) return round === 1 ? 1 : 0;
  if (rule === 3) {
    if (round !== 2) return 0;
    return obs.questResults[0] === 'fail' ? 1 : -1;
  }
  return 1;
}

/**
 * `infoValue92`／`infoCont92`／`branch92`：見檔頭。不適用或沒有更好的隊時回傳原本的動作（同一個物件）。
 */
export function infoTeam92(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const lam = tuning.infoValue92 ?? 0;
  const mu = tuning.infoCont92 ?? 0;
  const tau = tuning.branch92 ?? 0;
  if (!(lam > 0) && !(mu > 0) && tau === 0) return action;
  if (action.type !== 'team_select' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return action;
  const scope = tuning.infoScope92 ?? 0;
  const merlin = obs.myRole === 'merlin';
  if (!(obs.myRole === 'loyal' || obs.myRole === 'percival' || (merlin && (scope & 2) !== 0))) return action;
  const round = obs.currentRound ?? 1;
  if (round > ((scope & 1) !== 0 ? 3 : 2) || (obs.failCount ?? 0) >= 4 || obs.allPlayerIds.length !== 10) return action;
  const size = action.teamIds.length;
  if (size !== SIZE_BY_ROUND[round - 1]) return action;
  const me = obs.myPlayerId;
  const seen = merlin ? new Set(obs.knownEvils) : percivalR1Banned(obs, tuning);
  // 梅林用公開視角的後驗（坐在他位置的忠臣看到的），不用他看得到的紅。
  const view: PlayerObservation = merlin
    ? { ...obs, myRole: 'loyal', myTeam: 'good', knownEvils: [], knownWizards: undefined, allEvilIds: undefined, myLakeResults: [], publicLoyalView: true } as PlayerObservation
    : obs;
  const post = bayesWorlds(view, bayesOptionsOf(tuning));
  if (post.worlds.length === 0) return action;
  const mask = (team: readonly string[]): number => team.reduce((m, id) => m | post.bitOf(id), 0);
  const nextSize = SIZE_BY_ROUND[round] ?? size;
  const nextTeams = mu > 0 ? combos(obs.allPlayerIds, nextSize).map(mask) : [];
  const contOf = (posts: { p: number; w: number[] }[]): number => {
    let v = 0;
    const need = NEED_BY_ROUND[round] ?? 1;
    for (const { p, w } of posts) {
      let best = 0;
      for (const t of nextTeams) {
        let c = 0;
        for (let j = 0; j < post.worlds.length; j++) if (popcount(post.worlds[j] & t) < need) c += w[j];
        if (c > best) best = c;
      }
      v += p * best;
    }
    return v;
  };
  const curKey = key(action.teamIds);
  const cands = combos(obs.allPlayerIds.filter((id) => id !== me && !seen.has(id)), size - 1).map((fill) => [me, ...fill]);
  const scored = cands.map((team) => {
    const mi = missionInfo92(round, post.worlds, post.wts, mask(team), mu > 0);
    const cont = mu > 0 ? contOf(mi.posts) : 0;
    return { team, k: key(team), clean: mi.clean, eig: mi.eig, s: mi.clean + lam * mi.eig + mu * cont, h: hash01(`${me}|${round}|${obs.failCount ?? 0}|${key(team)}`) };
  });
  round92Stats.considered++;
  const cur = scored.find((x) => x.k === curKey) ?? ((): (typeof scored)[number] => {
    const mi = missionInfo92(round, post.worlds, post.wts, mask(action.teamIds), mu > 0);
    return { team: [...action.teamIds], k: curKey, clean: mi.clean, eig: mi.eig, s: mi.clean + lam * mi.eig + mu * (mu > 0 ? contOf(mi.posts) : 0), h: 1 };
  })();
  let pick = cur;
  let why: 'info' | 'branch' | null = null;
  const better = (a: { s: number; clean: number; h: number }, b: { s: number; clean: number; h: number }): boolean =>
    a.s > b.s + 1e-9 || (Math.abs(a.s - b.s) <= 1e-9 && (a.clean > b.clean + 1e-12 || (Math.abs(a.clean - b.clean) <= 1e-12 && a.h < b.h)));
  if (lam > 0 || mu > 0) {
    // 原本那一隊只在分數真的比較低時才換（同分留原本的）。
    const sorted = [...scored].sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
    for (const c of sorted) {
      if (!(c.s > cur.s + 1e-9)) break;
      if (c.k === curKey || !allowed(c.team)) continue;
      pick = c;
      why = 'info';
      break;
    }
  }
  const sign = tau !== 0 ? branchSign(tuning.branch92Rule ?? 0, obs) : 0;
  if (sign !== 0 && pick.clean > 0) {
    const t = tau * sign;
    const base = pick;
    const band = scored.filter((c) => c.clean >= BRANCH_BAND_92 * base.clean);
    const eMax = Math.max(1e-9, ...band.map((c) => c.eig));
    const bs = (c: typeof base): number => c.clean / base.clean + t * c.eig / eMax;
    const sBase = bs(base);
    const sorted = band.map((c) => ({ c, s: bs(c) })).sort((a, b) => b.s - a.s || a.c.h - b.c.h);
    for (const { c, s } of sorted) {
      if (!(s > sBase + 1e-9)) break;
      if (c.k === base.k || !allowed(c.team)) continue;
      pick = c;
      why = 'branch';
      break;
    }
  }
  if (pick.k === curKey || why === null) return action;
  if (why === 'info') round92Stats.info++; else round92Stats.branch++;
  if (merlin) round92Stats.merlin++;
  return { type: 'team_select', teamIds: pick.team };
}

/** 公開視角：坐在 `viewer` 的忠臣只看公開紀錄（沒有自己的先驗、沒有私人資訊）。 */
function publicView92(obs: PlayerObservation, viewer: string): PlayerObservation {
  return { ...obs, myPlayerId: viewer, myRole: 'loyal', myTeam: 'good', seatTeam: 'good', knownEvils: [], knownWizards: undefined, allEvilIds: undefined, myLakeResults: [], publicLoyalView: true, gamePhase: 'team_vote' } as PlayerObservation;
}

/**
 * `tablePlan92`：見檔頭。不適用或沒有更好的隊時回傳原本的動作（同一個物件）。
 */
export function tablePlanTeam92(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): AgentAction {
  const delta = tuning.tablePlan92 ?? 0;
  if (!(delta > 0) || action.type !== 'team_select' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return action;
  if (obs.myRole !== 'loyal' && obs.myRole !== 'percival') return action;
  const round = obs.currentRound ?? 1;
  const attempt = (obs.failCount ?? 0) + 1;
  const ids = obs.allPlayerIds;
  if (round > 3 || attempt >= 5 || ids.length !== 10) return action;
  const size = action.teamIds.length;
  if (size !== SIZE_BY_ROUND[round - 1]) return action;
  const me = obs.myPlayerId;
  const opts = bayesOptionsOf(tuning);
  const cleanIn = (post: ReturnType<typeof bayesWorlds>, team: readonly string[]): number => {
    const m = team.reduce((x, id) => x | post.bitOf(id), 0);
    const need = NEED_BY_ROUND[round - 1] ?? 1;
    let c = 0;
    for (let j = 0; j < post.worlds.length; j++) if (popcount(post.worlds[j] & m) < need) c += post.wts[j];
    return c;
  };
  // 這一局之前的提議，與接下來到第 5 次為止的隊長（模擬他們公開視角的隊）。
  const earlier = obs.voteHistory.filter((v) => v.round === round && v.team.length > 0).map((v) => v.team);
  const at = ids.indexOf(me);
  const future: string[][] = [];
  for (let k = 1; attempt + k <= 5; k++) {
    const leader = ids[(at + k) % ids.length];
    const post = bayesWorlds(publicView92(obs, leader), opts);
    if (post.worlds.length === 0) continue;
    let best: string[] | null = null;
    let bc = -1;
    let bh = 2;
    for (const fill of combos(ids.filter((id) => id !== leader), size - 1)) {
      const team = [leader, ...fill];
      const c = cleanIn(post, team);
      const h = hash01(`plan|${leader}|${round}|${key(team)}`);
      if (c > bc + 1e-12 || (Math.abs(c - bc) <= 1e-12 && h < bh)) { best = team; bc = c; bh = h; }
    }
    if (best) future.push(best);
  }
  round92Stats.planConsidered++;
  const base = new Set([...earlier.flat(), ...future.flat()]);
  const cover = (team: readonly string[]): number => new Set([...base, ...team]).size;
  const own = bayesWorlds(obs, opts);
  if (own.worlds.length === 0) return action;
  const p0 = cleanIn(own, action.teamIds);
  if (!(p0 > 0)) return action;
  const c0 = cover(action.teamIds);
  const curKey = key(action.teamIds);
  let pick: { team: string[]; c: number; p: number; h: number } | null = null;
  const banned = percivalR1Banned(obs, tuning);
  for (const fill of combos(ids.filter((id) => id !== me && !banned.has(id)), size - 1)) {
    const team = [me, ...fill];
    if (key(team) === curKey) continue;
    const c = cover(team);
    if (c <= c0) continue;
    const p = cleanIn(own, team);
    if (p < delta * p0) continue;
    const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${key(team)}`);
    if (!pick || c > pick.c || (c === pick.c && (p > pick.p + 1e-12 || (Math.abs(p - pick.p) <= 1e-12 && h < pick.h)))) {
      if (!allowed(team)) continue;
      pick = { team, c, p, h };
    }
  }
  if (!pick) return action;
  round92Stats.plan++;
  return { type: 'team_select', teamIds: pick.team };
}

/**
 * `redPlan92` 位元 1：這一個紅方持湖要不要照公開視角的忠臣挑目標（true）——否則走現行（站長 10/13「盡量湖隊友」）的紅方湖。
 */
export function redLakePlan92(tuning: Readonly<AgentTuning>, obs: PlayerObservation): boolean {
  const bits = tuning.redPlan92 ?? 0;
  if ((bits & 1) === 0 || obs.myTeam !== 'evil' || obs.myRole === 'oberon') return false;
  const lakes = obs.lakeHistory ?? [];
  const prev = lakes[lakes.length - 1];
  // 剛從看得到的隊友手上拿到湖：不用「紅湖紅」再洗一次隊友。
  if (prev && prev.targetId === obs.myPlayerId && obs.knownEvils.includes(prev.holderId)) { round92Stats.redLake++; return true; }
  const mate = anotherLakeFollows(obs) ? RED_LAKE_MATE_NEXT_92 : RED_LAKE_MATE_LAST_92;
  const state = obs.questHistory.map((q) => `${q.round}:${q.failCount ?? 0}`).join(',');
  const loyal = hash01(`${obs.myPlayerId}|${lakes.length}|${state}|redplan92`) >= mate;
  if (loyal) round92Stats.redLake++;
  return loyal;
}
