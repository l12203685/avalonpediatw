/**
 * 紅方兩勝的第 4 局（`r4MatchPoint` 位元 2）好人的票，照百科〈聽牌與決勝局〉（wiki-207）一、紅方聽牌・藍方・投票重新校準（#600 第 1、8 點）。
 *
 * 百科原文（wiki-207 一、投票）：
 * - 「內黑防守」：隊上有嫌疑、或「在兩紅前提下尾派為鐵好 => 內黑防守」。
 * - 「外白洗尾」：尾家被認為是紅。
 * - 【邏輯】第 4 局五人隊只要 1 顆外白。派票：1:2 的第 4 局可以容許一人不確定，不讓兩個紅方同車。
 *
 * 位元 2 原本的在隊上那一格只在 P(隊上 ≥ 2 紅) ≥ 0.7（關鍵局內黑門檻）才內黑，自對局裡投過去的第 4 局 1:2 隊有 26% 帶兩個以上的紅
 * （只開位元 1 時 8%）。這裡在隊上先看尾家（誰當第 5 次強制提議的隊長）再決定：
 * 1. 隊上有嫌疑：P(隊上 ≥ 2 紅) ≥ `MP207.innerBlack` → 內黑。例外（贊成）：尾家可疑（紅的機率 > `MP207.tailTrust`）、隊上還沒到 `MP207.tailRedCap`
 *    （4-4 不看這個上限：否決就是讓尾家的強制局直接出任務）、這隊至少和尾家派的隊一樣不會兩紅同車（平手算一樣，`MP207_TIE`），
 *    而且尾家之前沒有可以信任的隊長（後面會輪到的自己）派得出明顯更乾淨的隊（否決只會把局面推給一個會派兩紅的尾家）。
 * 2. 尾家可信：尾家（自己，或紅的機率 ≤ `MP207.tailTrust` 的人）派的隊不到兩個紅的機率比這隊高 `MP207.tailMargin` 以上 → 內黑防守
 *    （否決的代價只是多一次提議）。尾家就是自己（鐵好）、隊上又有兩個以上坐過失敗任務還可疑的人時，不用高那麼多，比這隊穩就內黑。尾家派的隊算「他是藍而且他的隊不到兩個紅」：紅方隊長會放進兩個紅（`leaderTeamSafe`）。
 * 3. 其他 → 贊成（一個紅方讓不了任務失敗）。
 * 不在隊上：P(隊上不到兩個紅) ≥ `MP207.outerWhite` 就外白（五人隊只要一顆外白；原本用關鍵局 0.9 的門檻）；
 *   後面會輪到的自己、或可以信任的尾家派得出明顯更乾淨的隊時不外白（`mpOuterWhite207`）。
 */
import type { PlayerObservation } from './types';
import { bayesRedShare, bayesWorlds, type BayesOptions } from './belief/BayesBelief';
import { leaderAhead, tailLeaderOf } from './GoodVoteAlt';
import { forecastTeam84 } from './Round84';

/** 校準的值（第三輪自對局；見 PR 說明的對照表）。 */
export const MP207 = { innerBlack: 0.4, tailTrust: 0.2, tailMargin: 0.1, outerWhite: 0.8, tailRedCap: 0.7 } as const;
/** 「一樣乾淨」的容許誤差（`safe = 1 − pTwo` 會差幾個 ULP；#604 第 3 點）。 */
export const MP207_TIE = 1e-9;

export interface MpOnTeamVote {
  vote: boolean;
  /** 'suspect' = 隊上有嫌疑內黑；'tail' = 尾家可信內黑防守；'tailRed' = 尾家可疑（紅的機率 > `MP207.tailTrust`）、這隊不比他派的差，不內黑；'clear' = 看不出兩個紅同車。 */
  why: 'suspect' | 'tail' | 'tailRed' | 'clear';
}

/** 尾家（第 5 次強制提議的隊長）、他是紅的機率（自己 = 0）、他派的隊不到兩個紅的機率（`leaderTeamSafe`）。強制局 null。 */
export function mpTailRead207(obs: PlayerObservation, k: number, opts: Readonly<BayesOptions>): { tail: string; tailRed: number; tailSafe: number } | null {
  const tail = tailLeaderOf(obs);
  if (tail === null) return null;
  const share = bayesRedShare(obs, opts);
  return { tail, tailRed: tail === obs.myPlayerId ? 0 : (share.get(tail) ?? 0.5), tailSafe: leaderTeamSafe(obs, tail, k, opts) };
}

const popcount = (x: number): number => { let c = 0; while (x) { x &= x - 1; c++; } return c; };

function combos<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]): void => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i <= items.length - (k - acc.length); i++) { acc.push(items[i]); pick(i + 1, acc); acc.pop(); }
  };
  pick(0, []);
  return out;
}

/**
 * 觀察者眼裡 `leader` 當隊長時，派出去的 k 人隊不到兩個紅的機率：
 * - 自己：自己派得出的最好的隊（含自己的 k 人隊裡 P(不到兩個紅) 最高的，跟 `r4MatchPoint` 位元 1 派票同一個量）。
 * - 別人：他是藍時照他公開的視角派（`forecastTeam84`）；他是紅時放得進兩個紅就放（wiki-207：紅方隊長只要放進足夠的紅方就贏了），算 0。
 *   所以 = P(他是藍 而且 他會派的隊不到兩個紅)。
 */
function leaderTeamSafe(obs: PlayerObservation, leader: string, k: number, opts: Readonly<BayesOptions>): number {
  const post = bayesWorlds(obs, opts);
  if (post.worlds.length === 0) return 0;
  const me = obs.myPlayerId;
  const below2 = (team: readonly string[], leaderBit: number): number => {
    const mask = team.reduce((m, id) => m | post.bitOf(id), 0);
    let s = 0;
    post.worlds.forEach((w, i) => { if ((w & leaderBit) === 0 && popcount(w & mask) < 2) s += post.wts[i]; });
    return s;
  };
  if (leader === me) {
    let best = 0;
    for (const fill of combos(obs.allPlayerIds.filter((id) => id !== me), k - 1)) best = Math.max(best, below2([me, ...fill], 0));
    return best;
  }
  return below2(forecastTeam84(obs, leader, k, opts), post.bitOf(leader));
}

/**
 * 這一局後面（下一任到尾家）可以信任的隊長——後面會輪到的自己、或紅的機率 ≤ `MP207.tailTrust` 的尾家——會派的隊裡 P(隊上不到兩個紅) 最高的值；
 * 沒有就 0。否決是把提議交給後面的隊長，不只交給尾家（百科〈黑白球投票〉異常票 4：把派票權留給更可靠的隊長）。
 * 中間的別人不算（只有尾家的提議一定會出任務；連中間 ≤ 0.2 的人也算時，自對局藍方 −0.42pp ±0.49、走到 4-5 21% → 25%，#603 第二輪審查量測）。
 */
export function mpTrustedAheadSafe207(obs: PlayerObservation, k: number, opts: Readonly<BayesOptions>): number {
  const fc = obs.failCount ?? 0;
  const share = bayesRedShare(obs, opts);
  let best = 0;
  for (let o = 1; o <= 4 - fc; o++) {
    const leader = leaderAhead(obs, o);
    if (leader === null || (leader !== obs.myPlayerId && (o !== 4 - fc || (share.get(leader) ?? 0.5) > MP207.tailTrust))) continue;
    best = Math.max(best, leaderTeamSafe(obs, leader, k, opts));
  }
  return best;
}

/**
 * 不在隊上：P(隊上不到兩個紅) 過 `MP207.outerWhite` 就外白（五人隊只要一顆外白）；但後面有可以信任的隊長（含自己）派得出明顯更不會兩紅同車的隊時
 * 不外白（wiki-207 一、投票：組合有疑慮、後面的隊長可信時把任務留給他）。
 */
export function mpOuterWhite207(obs: PlayerObservation, team: readonly string[], below2: number, opts: Readonly<BayesOptions>): boolean {
  return below2 >= MP207.outerWhite && mpTrustedAheadSafe207(obs, team.length, opts) < below2 + MP207.tailMargin;
}

/**
 * 在隊上、P(隊上 ≥ 2 紅) = `pTwo` 過了 `MP207.innerBlack` 時的例外（贊成，'tailRed'）：尾家可疑、這隊還有機會（P(不到兩紅) > `MP207_TIE`）、
 * 還沒到 `MP207.tailRedCap`（`lastVote` = 4-4 時不看）、至少和尾家派的隊一樣乾淨（平手算一樣），而且尾家之前可以信任的隊長（`aheadSafe`，用到時才算）
 * 派不出明顯更乾淨的隊。
 */
export function mpTailRedOk207(pTwo: number, t: { tailRed: number; tailSafe: number }, lastVote: boolean, aheadSafe: number | (() => number)): boolean {
  const safe = 1 - pTwo;
  return t.tailRed > MP207.tailTrust && safe > MP207_TIE && (lastVote || pTwo < MP207.tailRedCap) && safe + MP207_TIE >= t.tailSafe
    && (typeof aheadSafe === 'function' ? aheadSafe() : aheadSafe) < safe + MP207.tailMargin;
}

/** 隊上（不算自己）坐過出過失敗的任務、還可疑（紅的機率 > `MP207.tailTrust`）的有幾個。 */
function failedSuspects(obs: PlayerObservation, team: readonly string[], opts: Readonly<BayesOptions>): number {
  const share = bayesRedShare(obs, opts);
  const sat = new Set(obs.questHistory.filter((q) => (q.failCount ?? 0) > 0).flatMap((q) => q.team));
  return team.filter((id) => id !== obs.myPlayerId && sat.has(id) && (share.get(id) ?? 0.5) > MP207.tailTrust).length;
}

/**
 * 在隊上（不是隊長、不是強制局）的票。`pTwo` = P(隊上 ≥ 2 紅)（呼叫端已經讀好的量）。強制局（沒有尾家）null。
 */
export function mpOnTeamVote207(obs: PlayerObservation, team: readonly string[], pTwo: number, opts: Readonly<BayesOptions>): MpOnTeamVote | null {
  const t = mpTailRead207(obs, team.length, opts);
  if (t === null) return null;
  const safe = 1 - pTwo;
  if (pTwo >= MP207.innerBlack) {
    // 尾家不可信（紅的機率 > `MP207.tailTrust`）、他派的隊又不比這隊乾淨：否決只會把局面推給他（〈黑白球投票〉異常票 4「後面的隊長是壞人或可疑時……
    // 卻還開黑球，是常見錯誤」）——除非尾家之前有可以信任的隊長（例如自己就是下一任）派得出明顯更乾淨的隊。
    // 隊上已經很可能兩紅同車（≥ `MP207.tailRedCap`，原本位元 2 的內黑門檻）就照樣內黑——4-4 除外：第 5 次提議是尾家強制局、不投票直接出任務，
    // 否決就是讓尾家的隊出任務（wiki-207【邏輯】紅方隊長只要放進足夠的紅方就贏了），所以只比兩隊（#604 第 1 點）。
    // 一樣乾淨（差在 `MP207_TIE` 以內）算不比尾家的差：否決換不到更好的隊（#604 第 3 點）。
    // 一定兩紅同車的隊（P(不到兩紅) ≤ `MP207_TIE`）照樣內黑：贊成就是確定輸，否決至少留給尾家派錯的機會。
    if (mpTailRedOk207(pTwo, t, (obs.failCount ?? 0) >= 3, () => mpTrustedAheadSafe207(obs, team.length, opts))) return { vote: true, why: 'tailRed' };
    return { vote: false, why: 'suspect' };
  }
  // 尾家可以信任（自己、或紅的機率 ≤ `MP207.tailTrust`），他派的隊明顯更不會兩紅同車：內黑防守，把任務留給他（「在兩紅前提下尾派為鐵好 => 內黑防守」）。
  // 只看尾家：連下一任起後面會輪到的自己也算時，自對局藍方 −0.42pp ±0.49、真人牌譜價值派西 1.44 → 1.27pp（#603 第二輪審查的量測）。
  if (t.tailRed <= MP207.tailTrust && t.tailSafe >= safe + MP207.tailMargin) return { vote: false, why: 'tail' };
  // 尾家就是自己＝鐵好（wiki-90「在兩紅的前提下，尾派是鐵好 ⇒ 內黑防守」；wiki-207「組合裡有你懷疑的人」＋「尾家是信任的好人」）：上面那個差距是留給「尾家可能看錯人、可能是紅」的，
  // 自己當尾家沒有這個風險。隊上有兩個以上坐過失敗任務、還可疑的人（兩紅同車就輸），自己派得出比這隊穩的隊，就把任務留給自己，不問穩多少。
  if (t.tail === obs.myPlayerId && t.tailSafe > safe + MP207_TIE && failedSuspects(obs, team, opts) >= 2) return { vote: false, why: 'tail' };
  return { vote: true, why: 'clear' };
}
