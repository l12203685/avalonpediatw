/**
 * 第 97 回合：資訊理論當引擎的核心（站長 12/03：AI騎士 的引擎要以資訊理論／熵為核心；同日補充：第 96 回合的四個理論都要變成引擎真正的推理，
 * 對上百科文章裡的概念與思考原則，不是外掛的小函式）。
 *
 * 一個核心：每一個決定（派隊、投票、任務牌、刺殺）在 `entropyCore97` 開著時都經過這裡。輸入是兩個後驗：
 *   - 自己的看法 = 公開資訊（提議、票、任務結果與失敗張數、湖的宣告）＋自己的私有資訊（角色視野、自己出的任務牌、自己湖到的真實結果）；
 *   - 公開的看法 = 只有公開資訊（同一個座位、假設自己是好人：`publicView93`）。
 * 兩個都是「紅方是哪四個人」的世界分布（`bayesWorlds`）；熵（位元）＝還不知道多少。
 *
 * 四個理論各是一項（`TeamTerms97` 的欄位；決定紀錄裡逐項寫出來，「這步怪怪的」可以看到為什麼）：
 *   (a) 意外程度／概似比（surprisal、log-LR）：讀——每一個看到的動作用校準過的 log-LR 更新（`readOptions97`：真人表的鐵咬含 3＋1、
 *       完全照派打折（不重複算）、提議／票的溫度照真人局樣本外擬合）；寫——`readBits` = 先驗熵 − 現在的熵（這一家已經讀進多少位元）。
 *   (b) 資訊瀑布（cascade）：照派／跟著共識的動作幾乎沒有獨立的證據，讀的時候不重複算（`copyDiscount55`）；自己的看法和公開的看法不同時
 *       照自己的看法做（`divergence`）；並且問「如果大家都相信的那個人其實是紅呢」——`robust` = 共識最像好人的那一家 F 是紅的世界裡，這一隊會失敗的機率。
 *   (c) RSA 合作溝通：`signal` = 一個只看公開資訊的聽者（假設隊長是好人、照公開看法挑乾淨的隊，軟最大 τ）看到這一隊的意外程度（位元）——
 *       隊長用私有資訊挑的、聽者自己挑不出來的隊，才把私有資訊傳出去；完全照派、照共識的隊 ≈ 0 位元。梅林另扣 `leak`：刺客的世界線模型
 *       看完這一隊之後，「我是梅林」的機率變大多少（log2 倍數）。
 *   (d) 貝氏風險 vs 最大後驗（MAP）：`risk` = 自己看法下的期望損失（w × 會失敗的機率＋κ × 期望紅人數；w＋κ = 1，多一個紅的代價當單位），不是只看最可能的那一個世界；
 *       `mapClean`（最可能的世界裡乾不乾淨）只拿來量真人是不是 MAP（擬合時的對照欄位），決定不用它。
 *   另外 `eig` = 任務結果（失敗張數）預期讓自己的看法少掉幾位元；`eigVotes` = 這一隊會引來的票預期少掉幾位元（每一票各自算再加總，近似）。
 *
 * 藍方隊長的分數 U = −risk + α·eig + αv·eigVotes + β·signal − ρ·robust − γ·leak（梅林才有 leak）。
 * 權重用最大概似從兩邊都強的真人局「實際選了哪一隊」反推（`scripts/infoCore97Fit.py`；條件 logit，每一個決策點的候選 = 同樣人數、有自己的每一隊），
 * 不是手調；擬合出來的數字就是「強的真人有多看重資訊」。
 * 紅方任務牌：不出比需要更多的失敗（多出的失敗＝純洩漏；第 4 局 4 人任務 3 張失敗＝四個人都曝光）：相認的紅裡照座位順序前 need 個出失敗。
 * 刺殺：照刺客的世界線 argmax P(梅林)（現行就是），這裡只記 P(梅林) 的熵。
 *
 * 第 97 回合後段（文獻 PR #390 的候選，併進同一個核心）：
 *   E8 資訊瀑布（`cascade97`）：最近兩次提議（不同隊長）共用同一個核心（至多差一人）時算「瀑布中」；有私有資訊的藍方隊長（梅林、派西、湖過人、
 *       坐過失敗的隊）多問一句「核心裡我自己最懷疑的那一家如果是紅」——`cascade` = 那些世界裡這一隊會失敗的機率，權重 ρc。
 *   E1 公共信念＋私有因子（`factorView97`）：自己的看法 = 公開看法 × 自己私有資訊的概似（角色視野、湖到的真實結果）再正規化；和現行信念的差
 *       （`klBits`）就是現行信念裡「不是資訊」的那一塊（例如第 38 回合 `ownView` 的自我先驗）。開著時（位元 32）核心用分解後的看法。
 *   E2 反事實讀提議（「忠臣會不會這樣派」）：這回合只量可讀的空間（`scripts/infoCore97.ts --part features --all-leaders`），還沒接進信念。
 *
 * 這個檔不 import 決策模組（ForwardAgent、HeuristicAgent），只有純函式與一個「最後一個決定的分解」的暫存（給決定紀錄）。
 */
import type { PlayerObservation } from '../types';
import { bayesVoteCell, bayesWorlds, type BayesOptions } from '../belief/BayesBelief';
import { missionInfo92 } from '../Round92';
import { combos, failsRequired, isExactCopy93, key, publicView93 } from '../Round93';
import { worldLines75LeaderProbe } from '../assassin/WorldLines75';
import { worldLineTables75 } from '../Round75';
import { missionFailed } from '../missionFacts';

/** 權重（`AgentTuning` 的 `entropy*97`）。 */
export interface InfoWeights97 {
  /** 會失敗的機率在 risk 裡的權重。 */
  dirty: number;
  /** 期望紅人數在 risk 裡的權重（κ）。 */
  kappa: number;
  alpha: number;
  alphaVotes: number;
  beta: number;
  rho: number;
  gamma: number;
  /** 公開聽者的軟最大溫度（乾淨機率的單位）。 */
  tau: number;
  /** E8：瀑布中「核心裡最可疑的那一家是紅」時這一隊會失敗的機率的權重（ρc；0 = 不算）。 */
  cascade?: number;
}

export interface Post97 { worlds: readonly number[]; wts: readonly number[]; bitOf: (id: string) => number }

export interface TeamTerms97 {
  team: string[];
  /** 自己看法：會失敗的機率（紅的人數 ≥ 需要的失敗張數）。 */
  pDirty: number;
  /** 自己看法：期望紅人數。 */
  eReds: number;
  /** 最可能的那一個世界裡乾淨（1／0）。 */
  mapClean: number;
  /** 公開看法：乾淨的機率。 */
  cleanPub: number;
  eig: number;
  eigVotes: number;
  signal: number;
  robust: number;
  leak: number;
  /** E8：瀑布中、核心裡自己最懷疑的那一家是紅的世界裡，這一隊會失敗的機率（不在瀑布中／沒有私有資訊 = 0）。 */
  cascade: number;
  /** 上一隊 − 上一個隊長 ＋ 自己（完全照派）。 */
  copy: number;
  risk: number;
  u: number;
}

export interface InfoBreakdown97 {
  kind: 'team' | 'vote' | 'card' | 'assassinate';
  round: number;
  attempt: number;
  /** 自己看法的熵（位元）；公開看法的熵。 */
  hOwn: number;
  hPublic: number;
  /** 已經讀進多少位元（先驗熵 − 現在的熵）：自己／公開。 */
  readBits: number;
  readBitsPublic: number;
  /** 自己看法和公開看法每一家紅機率的平均差（私有資訊有多少）。 */
  divergence: number;
  /** 共識最像好人的那一家（公開看法）。 */
  consensusFavourite?: string;
  /** E8：瀑布中的核心與自己最懷疑的那一家。 */
  cascadeCore?: string[];
  cascadeSuspect?: string;
  /** E1：現行信念和「公開 × 私有因子」的差（KL，位元）。 */
  factorKl?: number;
  /** 梅林的共同知識項（`merlinCK97`）：忠臣會派的隊、那一隊照梅林的看法會失敗的機率（共識錯的程度）、關鍵程度、比忠臣的隊多曝光幾位元。 */
  merlinCK?: { loyalTeam: string[]; ckErr: number; stake: number; extraLeak: number; rideAlong: boolean };
  /** `roleCK97`：派西維爾（ck = 共識錯的程度）／紅方隊長（ck = 共識對的程度）；比忠臣的隊多幾位元「不像忠臣」。 */
  role?: { kind: 'percival' | 'red'; loyalTeam: string[]; ck: number; stake: number; extraBits: number; rideAlong: boolean; chosen: string[] };
  chosen?: TeamTerms97;
  engine?: TeamTerms97;
  /** 票：贊成的那一邊、反對的那一邊。 */
  vote?: { approve: boolean; pDirty: number; eig: number; signalApprove: number; signalReject: number };
  card?: { need: number; knownRedsOnTeam: number; designated: boolean; capped: boolean };
  assassin?: { hMerlin: number; topP: number };
  changed: boolean;
  note: string;
}

export const popcount = (x: number): number => { let c = 0; while (x) { x &= x - 1; c++; } return c; };

export function entropyBits(ws: ArrayLike<number>): number {
  let tot = 0;
  for (let i = 0; i < ws.length; i++) tot += ws[i];
  if (!(tot > 0)) return 0;
  let h = 0;
  for (let i = 0; i < ws.length; i++) { const p = ws[i] / tot; if (p > 0) h -= p * Math.log2(p); }
  return h;
}

/** 先驗熵：沒有任何資訊時，其他 n−1 家裡紅是哪 k 家（自己是好人）。 */
export function priorEntropy97(obs: PlayerObservation): number {
  const n = obs.allPlayerIds.length;
  const k = obs.evilCount ?? (n === 10 ? 4 : Math.round(n * 0.4));
  let c = 1;
  for (let i = 0; i < k; i++) c = (c * (n - 1 - i)) / (i + 1);
  return Math.log2(c);
}

export function shareOf(post: Post97, id: string): number {
  const b = post.bitOf(id);
  if (!b) return 0;
  let s = 0;
  let t = 0;
  for (let j = 0; j < post.worlds.length; j++) { t += post.wts[j]; if (post.worlds[j] & b) s += post.wts[j]; }
  return t > 0 ? s / t : 0;
}

/** 兩個看法（自己、公開）。沒有世界 → null。 */
export interface Views97 { own: Post97; pub: Post97; hOwn: number; hPublic: number; prior: number; divergence: number; favourite?: string }

export function views97(obs: PlayerObservation, opts: Readonly<BayesOptions>): Views97 | null {
  const own = bayesWorlds(obs, opts);
  const pub = bayesWorlds(publicView93(obs), opts);
  if (own.worlds.length === 0 || pub.worlds.length === 0) return null;
  const me = obs.myPlayerId;
  const others = obs.allPlayerIds.filter((id) => id !== me);
  let div = 0;
  let fav: string | undefined;
  let favP = 2;
  for (const id of others) {
    const po = shareOf(own, id);
    const pp = shareOf(pub, id);
    div += Math.abs(po - pp);
    // 共識最像好人：公開看法紅機率最低、又不是公開確定的好人（> 0.02）
    if (pp > 0.02 && pp < favP) { favP = pp; fav = id; }
  }
  return { own, pub, hOwn: entropyBits(own.wts), hPublic: entropyBits(pub.wts), prior: priorEntropy97(obs), divergence: div / Math.max(1, others.length), favourite: fav };
}

function maskOf(post: Post97, team: readonly string[]): number {
  return team.reduce((m, id) => m | post.bitOf(id), 0);
}

/** 一隊在一個後驗下的乾淨機率。 */
export function cleanIn(post: Post97, team: readonly string[], need: number): number {
  const m = maskOf(post, team);
  let s = 0;
  for (let j = 0; j < post.worlds.length; j++) if (popcount(post.worlds[j] & m) < need) s += post.wts[j];
  return s;
}

/** 票會帶來的資訊：每一個其他座位的票（贊成機率 = 投票格 × 那個世界裡他的陣營、在不在隊上、隊上有沒有紅）各自算、加總。 */
function voteEig(obs: PlayerObservation, post: Post97, team: readonly string[], round: number, cells: (red: boolean, on: boolean, hasRed: boolean) => number): number {
  const me = obs.myPlayerId;
  const tm = maskOf(post, team);
  const h0 = entropyBits(post.wts);
  let tot = 0;
  const n = post.worlds.length;
  const ya = new Float64Array(n);
  const na = new Float64Array(n);
  for (const v of obs.allPlayerIds) {
    if (v === me || v === obs.currentLeader) continue;
    const b = post.bitOf(v);
    const on = team.includes(v);
    let pa = 0;
    for (let j = 0; j < n; j++) {
      const w = post.worlds[j];
      const q = cells((w & b) !== 0, on, (w & tm) !== 0);
      ya[j] = post.wts[j] * q;
      na[j] = post.wts[j] * (1 - q);
      pa += ya[j];
    }
    if (pa <= 1e-12 || pa >= 1 - 1e-12) continue;
    tot += h0 - (pa * entropyBits(ya) + (1 - pa) * entropyBits(na));
  }
  return tot;
}

export interface TeamCtx97 {
  obs: PlayerObservation;
  views: Views97;
  opts: Readonly<BayesOptions>;
  round: number;
  need: number;
  /** 公開聽者的分布：每一隊（有自己）→ log2 P_L(隊)。 */
  listenerLog: Map<string, number>;
  /** F 是紅的世界（自己看法）的權重。 */
  robustPost: Post97 | null;
  prevTeam: { leader: string; team: readonly string[] } | null;
  cells: (red: boolean, on: boolean, hasRed: boolean) => number;
  /** E8：瀑布中（且自己有私有資訊）→ 核心、最可疑的那一家、那一家是紅的世界；其他 null。 */
  cascade: Cascade97 | null;
  /** E1：用了分解後的看法時，和現行信念的差（位元）。 */
  factorKl?: number;
}

/** 自己有沒有公開資訊以外的私有資訊（梅林、派西、湖過人、坐過失敗的隊＝自己出的成功牌）。 */
export function hasPrivateInfo97(obs: PlayerObservation): boolean {
  if (obs.publicLoyalView === true) return false;
  if (obs.myRole === 'merlin' || obs.myRole === 'percival') return true;
  if ((obs.myLakeResults ?? []).length > 0) return true;
  return (obs.questHistory ?? []).some((q) => missionFailed(q) && q.team.includes(obs.myPlayerId));
}

export interface Cascade97 { core: string[]; suspect: string; post: Post97 }

/** 瀑布的樣子：最近兩次提議（不同隊長）共用的核心，至多差一人、至少兩人。不是 → null。 */
export function cascadeCore97(obs: PlayerObservation): string[] | null {
  const v = obs.voteHistory ?? [];
  if (v.length < 2) return null;
  const a = v[v.length - 2];
  const b = v[v.length - 1];
  if (a.leader === b.leader) return null;
  const core = b.team.filter((id) => a.team.includes(id));
  if (core.length < 2 || core.length < Math.min(a.team.length, b.team.length) - 1) return null;
  return [...core];
}

/** E8：瀑布中、而且自己有私有資訊 → 核心裡自己最懷疑的那一家（自己除外）與「他是紅」的世界。 */
export function cascade97(obs: PlayerObservation, own: Post97): Cascade97 | null {
  if (!hasPrivateInfo97(obs)) return null;
  const core = cascadeCore97(obs);
  if (!core) return null;
  let suspect: string | undefined;
  let sp = -1;
  for (const id of core) {
    if (id === obs.myPlayerId) continue;
    const p = shareOf(own, id);
    if (p > sp) { sp = p; suspect = id; }
  }
  if (!suspect || !(sp > 1e-6)) return null;
  const b = own.bitOf(suspect);
  const ws = own.worlds.map((wd, j) => ((wd & b) !== 0 ? own.wts[j] : 0));
  const t = ws.reduce((x, y) => x + y, 0);
  if (!(t > 1e-9)) return null;
  return { core, suspect, post: { worlds: own.worlds, wts: ws.map((x) => x / t), bitOf: own.bitOf } };
}

/** E1：自己私有資訊的概似（每一個世界 0／1）。紅方 → null（紅方知道答案）。 */
export function privateFactor97(obs: PlayerObservation, post: Post97): ((w: number) => number) | null {
  if ((obs.seatTeam ?? obs.myTeam) === 'evil') return null;
  const me = post.bitOf(obs.myPlayerId);
  let must = 0;
  let thumbs = 0;
  if (obs.myRole === 'merlin') must = (obs.knownEvils ?? []).reduce((m, id) => m | post.bitOf(id), 0);
  if (obs.myRole === 'percival' && (obs.knownWizards ?? []).length === 2) thumbs = (obs.knownWizards ?? []).reduce((m, id) => m | post.bitOf(id), 0);
  const lakes = (obs.myLakeResults ?? []).map((l) => ({ b: post.bitOf(l.targetId), red: l.result === 'evil' })).filter((l) => l.b !== 0);
  return (w) => {
    if (w & me) return 0;
    if ((w & must) !== must) return 0;
    if (thumbs && popcount(w & thumbs) !== 1) return 0;
    for (const l of lakes) if (((w & l.b) !== 0) !== l.red) return 0;
    return 1;
  };
}

/** E1：公開看法 × 私有因子（正規化）＋和現行信念的 KL（位元，現行 ‖ 分解）。不適用 → null。 */
export function factorView97(obs: PlayerObservation, views: Views97): { post: Post97; klBits: number } | null {
  const f = privateFactor97(obs, views.pub);
  if (!f) return null;
  const pub = views.pub;
  const own = views.own;
  const ws = pub.worlds.map((w, j) => pub.wts[j] * f(w));
  const t = ws.reduce((a, x) => a + x, 0);
  if (!(t > 1e-12)) return null;
  const q = new Map<number, number>();
  pub.worlds.forEach((w, j) => { if (ws[j] > 0) q.set(w, ws[j] / t); });
  // 兩個後驗的世界用同一套座位位元（同一局、同一組座位）；現行信念的世界 → 分解後的機率
  let kl = 0;
  for (let j = 0; j < own.worlds.length; j++) {
    const p = own.wts[j];
    if (!(p > 0)) continue;
    const qq = q.get(own.worlds[j]) ?? 1e-12;
    kl += p * Math.log2(p / qq);
  }
  return { post: { worlds: pub.worlds, wts: ws.map((x) => x / t), bitOf: pub.bitOf }, klBits: kl };
}

export function teamsWithMe97(obs: PlayerObservation, size: number): string[][] {
  const me = obs.myPlayerId;
  return combos(obs.allPlayerIds.filter((id) => id !== me), size - 1).map((fill) => [me, ...fill]);
}

export interface TeamCtxOpts97 {
  /** E8：算瀑布（權重 0 時也算，量測用）。 */
  cascade?: boolean;
  /** E1：自己的看法用「公開 × 私有因子」。 */
  factor?: boolean;
}

export function teamCtx97(obs: PlayerObservation, opts: Readonly<BayesOptions>, size: number, w: Readonly<InfoWeights97>, xo: Readonly<TeamCtxOpts97> = {}): TeamCtx97 | null {
  const v0 = views97(obs, opts);
  if (!v0) return null;
  let views = v0;
  let factorKl: number | undefined;
  if (xo.factor === true) {
    const fv = factorView97(obs, v0);
    if (fv) { views = { ...v0, own: fv.post, hOwn: entropyBits(fv.post.wts) }; factorKl = fv.klBits; }
  }
  const round = obs.currentRound ?? 1;
  const need = failsRequired(obs, round);
  // 公開聽者：好人隊長照公開看法的乾淨機率軟最大挑隊
  const cands = teamsWithMe97(obs, size);
  const tau = w.tau > 0 ? w.tau : 0.1;
  const cp = cands.map((t) => cleanIn(views.pub, t, need) / tau);
  const mx = Math.max(...cp);
  const z = Math.log(cp.reduce((a, x) => a + Math.exp(x - mx), 0)) + mx;
  const listenerLog = new Map<string, number>();
  cands.forEach((t, i) => listenerLog.set(key(t), (cp[i] - z) / Math.LN2));
  let robustPost: Post97 | null = null;
  if (views.favourite) {
    const b = views.own.bitOf(views.favourite);
    const ws = views.own.worlds.map((wd, j) => ((wd & b) !== 0 ? views.own.wts[j] : 0));
    const t = ws.reduce((a, x) => a + x, 0);
    if (t > 1e-9) robustPost = { worlds: views.own.worlds, wts: ws.map((x) => x / t), bitOf: views.own.bitOf };
  }
  const v = obs.voteHistory ?? [];
  const last = v[v.length - 1];
  const prevTeam = last && last.round === round ? { leader: last.leader, team: last.team } : null;
  const tab = new Map<string, number>();
  for (const red of [false, true]) for (const on of [false, true]) for (const hr of [false, true]) tab.set(`${red}|${on}|${hr}`, bayesVoteCell(opts, red ? 'evil' : 'good', on, hr, round));
  const cells = (red: boolean, on: boolean, hasRed: boolean): number => tab.get(`${red}|${on}|${hasRed}`) ?? 0.5;
  const cascade = xo.cascade === true || (w.cascade ?? 0) !== 0 ? cascade97(obs, views.own) : null;
  return { obs, views, opts, round, need, listenerLog, robustPost, prevTeam, cells, cascade, ...(factorKl !== undefined ? { factorKl } : {}) };
}

/** 一隊的各項（leak 先填 0，梅林另外算）。 */
export function teamTerms97(c: TeamCtx97, team: readonly string[], w: Readonly<InfoWeights97>): TeamTerms97 {
  const { own, pub } = c.views;
  const m = maskOf(own, team);
  let pDirty = 0;
  let eReds = 0;
  let best = -1;
  let bestW = -1;
  for (let j = 0; j < own.worlds.length; j++) {
    const k = popcount(own.worlds[j] & m);
    eReds += own.wts[j] * k;
    if (k >= c.need) pDirty += own.wts[j];
    if (own.wts[j] > bestW) { bestW = own.wts[j]; best = j; }
  }
  const mapClean = best >= 0 && popcount(own.worlds[best] & m) < c.need ? 1 : 0;
  const eig = c.round >= 1 && c.round <= 5 && c.obs.allPlayerIds.length === 10 ? missionInfo92(c.round, own.worlds, own.wts, m).eig : 0;
  const eigVotes = voteEig(c.obs, own, team, c.round, c.cells);
  const signal = -(c.listenerLog.get(key(team)) ?? Math.log2(1 / 126));
  const robust = c.robustPost ? 1 - cleanIn(c.robustPost, team, c.need) : pDirty;
  const copy = c.prevTeam && isExactCopy93(team, c.obs.myPlayerId, c.prevTeam) ? 1 : 0;
  const cleanPub = cleanIn(pub, team, c.need);
  const cascade = c.cascade ? 1 - cleanIn(c.cascade.post, team, c.need) : 0;
  const risk = w.dirty * pDirty + w.kappa * eReds;
  const u = -risk + w.alpha * eig + w.alphaVotes * eigVotes + w.beta * signal - w.rho * robust - (w.cascade ?? 0) * cascade;
  return { team: [...team], pDirty, eReds, mapClean, cleanPub, eig, eigVotes, signal, robust, leak: 0, cascade, copy, risk, u };
}

const MORDRED_COVER = 0.8;
const MORDRED_MAX = 2;
const PERMS: readonly (readonly [number, number, number])[] = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

function mordredDist88(obs: PlayerObservation, own: ReadonlyMap<string, number>): Map<string, number> {
  const me = obs.myPlayerId;
  const seen = new Set(obs.knownEvils);
  const unseen = obs.allPlayerIds.filter((id) => id !== me && !seen.has(id));
  const out = new Map<string, number>();
  let tot = 0;
  for (const id of unseen) { const v = Math.max(own.get(id) ?? 0, 1e-6); out.set(id, v); tot += v; }
  for (const id of unseen) out.set(id, (out.get(id) ?? 0) / tot);
  return out;
}

/** P(刺客的世界線認我是梅林)，梅林的估計（三個看得到的紅的角色排法 × 莫德雷德的假設平均）。不是 10 人局、看得到的紅不是 3 個時 null。 */
function merlinExposure88(obs: PlayerObservation, teams: readonly (readonly string[])[], own: ReadonlyMap<string, number>): { base: number; after: number[] } | null {
  if (obs.myRole !== 'merlin' || obs.playerCount !== 10 || obs.allPlayerIds.length !== 10) return null;
  const me = obs.myPlayerId;
  const seen = obs.knownEvils.filter((id) => id !== me);
  if (seen.length !== 3) return null;
  const dist = [...mordredDist88(obs, own).entries()].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
  const picks: [string, number][] = [];
  let cover = 0;
  for (const [id, w] of dist) {
    if (picks.length >= MORDRED_MAX || (picks.length > 0 && cover >= MORDRED_COVER)) break;
    picks.push([id, w]);
    cover += w;
  }
  const tables = worldLineTables75();
  let wsum = 0;
  let base = 0;
  const after = teams.map(() => 0);
  for (const [d, wd] of picks) {
    for (const [ia, im, io] of PERMS) {
      const roles: Record<string, string> = { [seen[ia]]: 'assassin', [seen[im]]: 'morgana', [seen[io]]: 'oberon', [d]: 'mordred' };
      const hyp = { ...obs, allEvilRoles: roles } as PlayerObservation;
      const pr = worldLines75LeaderProbe(hyp, me, teams, tables);
      if (!pr) continue;
      const w = wd / PERMS.length;
      wsum += w;
      base += w * Math.exp(pr.base);
      pr.after.forEach((v, i) => { after[i] += w * Math.exp(v); });
    }
  }
  if (!(wsum > 0)) return null;
  return { base: base / wsum, after: after.map((v) => v / wsum) };
}

/** 梅林：刺客的世界線看完每一隊之後「我是梅林」的機率是現在的幾倍（log2）。不適用 → null。 */
export function merlinLeak97(obs: PlayerObservation, own: Post97, teams: readonly (readonly string[])[]): number[] | null {
  if (obs.myRole !== 'merlin') return null;
  const share = new Map(obs.allPlayerIds.map((id) => [id, shareOf(own, id)] as [string, number]));
  const ex = merlinExposure88(obs, teams, share);
  if (!ex || !(ex.base > 0)) return null;
  return ex.after.map((a) => Math.log2(Math.max(a, 1e-9) / ex.base));
}

export function breakdownBase97(obs: PlayerObservation, kind: InfoBreakdown97['kind'], v: Views97 | null): InfoBreakdown97 {
  return {
    kind,
    round: obs.currentRound ?? 1,
    attempt: (obs.failCount ?? 0) + 1,
    hOwn: v ? v.hOwn : NaN,
    hPublic: v ? v.hPublic : NaN,
    readBits: v ? v.prior - v.hOwn : NaN,
    readBitsPublic: v ? v.prior - v.hPublic : NaN,
    divergence: v ? v.divergence : NaN,
    ...(v?.favourite ? { consensusFavourite: v.favourite } : {}),
    changed: false,
    note: '',
  };
}

// ── 最後一個決定的分解（給決定紀錄；同一個座位最新的一筆） ──────────────────────────
const LAST = new Map<string, InfoBreakdown97>();
export function recordInfo97(seat: string, b: InfoBreakdown97): void {
  if (LAST.size > 5000) LAST.clear();
  LAST.set(seat, b);
}
export function lastInfo97(seat: string): InfoBreakdown97 | undefined {
  return LAST.get(seat);
}
export function clearInfo97(seat?: string): void {
  if (seat === undefined) LAST.clear();
  else LAST.delete(seat);
}

/** 決定紀錄用的短字串（白話）。 */
export function infoText97(b: InfoBreakdown97): string {
  const f = (x: number, d = 2): string => (Number.isFinite(x) ? x.toFixed(d) : '—');
  const head = `資訊核心：自己已讀進 ${f(b.readBits, 1)} 位元（公開 ${f(b.readBitsPublic, 1)}），自己和公開看法平均差 ${f(b.divergence)}`;
  if (b.kind === 'team' && b.role) {
    const r = b.role;
    const who = r.kind === 'percival' ? '派西維爾：忠臣會派的隊照我的看法失敗機率' : '紅方：共識對的程度';
    return `資訊核心：${who} ${f(r.ck)}（關鍵程度 ${r.stake}）${r.rideAlong ? '，跟著忠臣的隊（不多放）' : `，多放 ${f(r.extraBits)} 位元「不像忠臣」`}`;
  }
  if (b.kind === 'team' && b.chosen && b.merlinCK) {
    const m = b.merlinCK;
    return `${head}；梅林：忠臣會派的隊照我的看法失敗機率 ${f(m.ckErr)}（關鍵程度 ${m.stake}）${m.rideAlong ? '，共識對，照忠臣的隊（不多放資訊）' : `，共識錯，多放 ${f(m.extraLeak)} 位元換這一隊（失敗機率 ${f(b.chosen.pDirty)}）`}`;
  }
  if (b.kind === 'team' && b.chosen) {
    const t = b.chosen;
    return `${head}；這一隊 風險 ${f(t.risk)}（失敗機率 ${f(t.pDirty)}）、任務資訊 ${f(t.eig)} 位元、票資訊 ${f(t.eigVotes)} 位元、傳達 ${f(t.signal, 1)} 位元、共識錯時失敗 ${f(t.robust)}${t.cascade ? `、瀑布中最可疑的 ${b.cascadeSuspect ?? '?'} 是紅時失敗 ${f(t.cascade)}` : ''}${t.leak ? `、梅林曝光 ${f(t.leak)} 位元` : ''}${b.changed && b.engine ? `（引擎原本的隊 分數 ${f(b.engine.u)} → ${f(t.u)}）` : ''}`;
  }
  if (b.kind === 'vote' && b.vote) return `${head}；這一隊失敗機率 ${f(b.vote.pDirty)}、任務資訊 ${f(b.vote.eig)} 位元；贊成的意外程度 ${f(b.vote.signalApprove, 1)} 位元、反對 ${f(b.vote.signalReject, 1)} 位元`;
  if (b.kind === 'card' && b.card) return `資訊核心：需要 ${b.card.need} 張失敗、隊上相認的紅 ${b.card.knownRedsOnTeam} 個${b.card.capped ? '，不多出失敗（多出的失敗只會讓隊友曝光）' : ''}`;
  if (b.kind === 'assassinate' && b.assassin) return `資訊核心：刺客眼中梅林是誰還有 ${f(b.assassin.hMerlin)} 位元不確定，最可能的那一家 ${f(b.assassin.topP)}`;
  return head;
}
