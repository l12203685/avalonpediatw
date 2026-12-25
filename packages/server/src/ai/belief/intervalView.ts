/**
 * 區間判斷法（Edward 2026-12-16；`docs/ai/LOYAL_VIEW.md` §15、`docs/ai/PERCIVAL_CALIBRATION.md`〈2026-12-16 第七輪〉）：忠臣視角的基底。
 *
 * Edward 原話（只有座位）：「149外白378（378 已經確定至少一壞）以忠臣視角而言 常用的區間判斷或邏輯基點是這樣
 * 149外白 如果多好(最多一壞) => 0偏壞 / 149外白 如果多壞(至少二壞) => 0偏好 / 149裡面要排陣營光譜的話 1>4>9 (好到壞, 不管裡面幾壞)
 * ……因此 最後 26 這個區間 不管走哪條路 都是最多一壞 => 必可以選至少一個」。
 *
 * 這個檔案只做純計算：拿已經算好的後驗（每一種紅方組合一個權重），照 Edward 的步驟把它「讀成區間」，**不加任何新證據**（S2–S5 只是條件機率）：
 *   S1 錨點（`anchorsOf`）：出過失敗牌的任務 = 那隊至少幾壞；乾淨的任務；紅方總數；自己是好人。
 *   S2 分區間（`tiedGroups`、`intervalView`）：公開動作把一群人綁在一個錨點上（例：4 派 378 自己不上、1、9 外白 378 → 149），
 *      照那群人的紅數切成「最多 k 壞（多好）」「至少 k+1 壞（多壞）」兩個區間，每個區間是一條路。
 *   S3 各區間推論：在每個區間裡看其他人往哪邊偏（0 偏壞／偏好）、別的群組最多／至少幾壞（26 最多一壞）、這條路最好的隊。
 *   S4 陣營光譜（`spectrum`）：那群人由好到壞的順序，不管裡面有幾壞都一樣才算（1 ＞ 4 ＞ 9）。
 *   S5 不變量：每一條路都成立的結論（26 最多一壞 → 26 至少一個一定可以選）；`safe` = 每條路都不差的隊。
 *   S6 自己的資訊（呼叫端）：派西每個拇指世界各跑一次（`filter`）；梅林先用公開忠臣視角。
 *   S7 區間份量：每個區間在後驗裡的份量（`weight`）。
 *   S8 選隊（`intervalPick`）：一律照比較重的那條路挑最好的隊；走的那條份量不到 `INTERVAL_PATH`（兩條路差不多可能）而且分數差不多時，
 *      換成容錯比較高的隊（平滑、容錯），再照光譜、公開紀錄。
 *
 * 2026-12-24（#678）：分岔點不只「誰把失敗的隊送出去」。`IntervalBranches` 打開之後另外看：最近一支乾淨的隊全好還是有人藏、湖說的話信不信、
 * 第 1 局話說得最多的隊長是好人還是壞人、自己跟著誰派卻開紅；每條路把四個壞人放滿（`branchReds`）；兩條路差不多時只在兩條路自己的隊裡挑。
 */
import type { PlayerObservation, VoteRecord } from '../types';
import { failCards } from '../missionFacts';
import { relayGroups } from './relayGroups';

/** 後驗：每一種紅方組合（座位位元）一個權重。 */
export interface IntervalPosterior {
  worlds: readonly number[];
  wts: readonly number[];
  bitOf: (id: string) => number;
}

/** S1 錨點（說明用）。 */
export interface IntervalAnchor {
  kind: 'fail' | 'clean' | 'total' | 'self';
  team: string[];
  /** 'fail'：至少幾壞；'total'：紅方總數；其他 0。 */
  n: number;
}

/** S2 綁在錨點（或一次提議）上的一群人。 */
export interface TiedGroup {
  members: string[];
  /** 「最多 k 壞」／「至少 k+1 壞」的 k（= ⌊人數／2⌋，3 人 = 最多一壞／至少兩壞）。 */
  k: number;
  /**
   * 'anchor'：送出一支出過失敗牌的隊（隊長自己不上、隊外白）；'white'：同一次提議的隊外白；'team'：別人當隊長派過的隊。
   * 下面幾種要 `IntervalBranches` 打開才有。k = 0 的（最多 0 壞＝全好）：
   * 'mission'：最近一支沒有失敗牌的隊，全好／有人藏；'lake'：湖過人、說過話的人，他是好人（話是真的）／壞人（`team` = 他湖的人）；
   * 'leader'：第 1 局前面的隊長，他是好人／壞人；'source'：我照他的隊派、結果開紅的那位隊長。
   * k 照人數的：'mine'：我坐過的失敗隊的其他人；'relay'：好幾位隊長各自帶到的同一群人。
   */
  kind: 'anchor' | 'white' | 'team' | 'mission' | 'lake' | 'leader' | 'source' | 'mine' | 'relay';
  /** 綁的那一次提議。 */
  round: number;
  attempt: number;
  leader: string;
  team: string[];
  /** 'lake'：他說湖的人是好是壞。 */
  claim?: 'good' | 'evil';
}

/** 多看哪些分岔點（沒給 = 只有原本的三種）。 */
export interface IntervalBranches {
  /** 最近一支乾淨的隊、湖說的話。 */
  anchors?: boolean;
  /** 第 1 局：前面隊長的身分（只看這一種）。 */
  leaders?: boolean;
  /** 跟著誰派卻開紅、我坐過的失敗隊、好幾位隊長帶到的同一群人；來源被結果推翻的群組不要。 */
  sources?: boolean;
}

/** 一個區間（一條路）。 */
export interface Interval {
  side: 'low' | 'high';
  /** 這條路在（篩過的）後驗裡的份量。 */
  weight: number;
  /** 每個座位在這條路上的 P(紅)。 */
  red: Map<string, number>;
  /** 這條路上明顯往一邊偏的座位（和整體比差 ≥ `INTERVAL_LEAN`；不含那群人、自己）。 */
  leans: { seat: string; dir: 'good' | 'bad' }[];
  /** 這條路最好的隊（`teams` 裡乾淨機率最高；沒有隊 = null）。 */
  best: string[] | null;
}

export interface IntervalSplit {
  group: TiedGroup;
  low: Interval;
  high: Interval;
  /** 兩條路最好的隊差多少（各自用對方最好的隊會少多少乾淨，加起來）；0 = 兩條路挑同一隊，這個區間已經是不變量。 */
  regret: number;
}

/** 一群人最多／至少幾壞（每條路都成立 = 不變量）。 */
export interface IntervalBound {
  seats: string[];
  /** 'atMost'：最多 n 壞；'atLeast'：至少 n 壞。 */
  dir: 'atMost' | 'atLeast';
  n: number;
}

export interface IntervalView {
  anchors: IntervalAnchor[];
  /** 份量排過的切法（最多兩個）；第一個是主要的區間。 */
  splits: IntervalSplit[];
  primary: IntervalSplit | null;
  /** 主要那群人由好到壞（`spectrum`；不同紅數下順序不一樣 = null）。 */
  spectrum: string[] | null;
  /** 不變量：兩條路都成立的偏向（含方向）與人數限制。 */
  invariantLeans: { seat: string; dir: 'good' | 'bad' }[];
  /** 兩條路方向相反的座位（例：0 在多好的路偏壞、在多壞的路偏好）。 */
  flips: { seat: string; low: 'good' | 'bad'; high: 'good' | 'bad' }[];
  invariants: IntervalBound[];
  /**
   * 這組世界裡身分已經定了的人（每個世界都紅、或每個世界都好；例：派西「3 是梅林的世界」裡的 3、6）。
   * 這是世界的定義、不是推出來的，白話不把它寫成不變量（#619）；「最多 n 壞」也不拿他們湊（「2、6 最多一壞」在 6 是梅林的世界裡是廢話）。
   */
  fixed: string[];
  /** 一隊在兩條路各自的乾淨機率 [low, high]。 */
  cleanIn: (team: readonly string[]) => [number, number];
  /**
   * 守住不變量的隊（S8「keep invariant-safe seats」）：不帶「至少 n 壞」那群人（2349 至少二壞 → 2、3、4、9 都不帶），也不帶兩條路都偏壞的人。
   * 「最多 n 壞」那群人（26 最多一壞）不限制——它說的是「至少一個一定可以選」，不是每一個都能選。
   * 另外每一條份量夠的路上都要還可能乾淨（`INTERVAL_SAFE_CLEAN`）：只在一條路上乾淨的隊不算守住。
   */
  safe: (team: readonly string[]) => boolean;
  /** 不帶要避開的人（「至少 n 壞」那群人、兩條路都偏壞的人）；不看每條路上乾不乾淨（`safe` 的前一半）。 */
  clear: (team: readonly string[]) => boolean;
  /** 一條路上四個壞人各在哪一塊（那群人、出過失敗的隊、剩下的人；互不重疊）。`team` 給了：只看整隊全好的放法，沒有 = 空的。 */
  branchReds: (side: 'low' | 'high', team?: readonly string[]) => BranchReds;
}

/** 座位在一條路上的 P(紅) 和整體差這麼多以上 = 往那邊偏。 */
export const INTERVAL_LEAN = 0.1;
/** 翻轉（`IntervalView.flips`）：每一條路上和整體至少差這麼多。 */
export const INTERVAL_FLIP_SIDE = 0.03;
/** 一條路的份量至少這麼多才算一條路（比較輕的不拿來判斷不變量、爭議）。 */
export const INTERVAL_MIN = 0.1;
/**
 * 一條路的份量至少這麼多 → 白話說「這條路比較可能」。S8 一律照比較重的那條路走；走的那條不到這個份量（兩條路差不多可能）時，
 * 才看容錯換隊（`intervalPick` 第 3 步）。
 */
export const INTERVAL_PATH = 0.55;
/**
 * 守住不變量的隊（`IntervalView.safe`）在每一條份量夠的路上至少要這麼可能乾淨（S5 的 τ）：低於這個 = 那條路上幾乎一定失敗（極化）。
 * 只擋「幾乎一定」：Edward 的 [149 至少二] 56＋7／8＋0 在另一條路（0 偏壞）不乾淨，但不是一定失敗，照樣是正當的一條路（2026-12-16）。
 */
export const INTERVAL_SAFE_CLEAN = 0.1;
/** 「至少 n 壞」挑哪一句：每條路上成立的程度差這麼多以內算一樣穩（再比壞人密度）。 */
export const INTERVAL_BOUND_TIE = 0.02;
/** 人數限制當不變量的信心（每條路上至少這麼可信）。 */
export const INTERVAL_BOUND_CONF = 0.8;

const popc = (x: number): number => { let c = 0; for (let y = x; y; y &= y - 1) c++; return c; };
const outsideWhites = (v: VoteRecord): string[] =>
  Object.entries(v.votes ?? {}).filter(([id, yes]) => yes && id !== v.leader && !(v.team ?? []).includes(id)).map(([id]) => id);

/** S1：錨點（任務、紅方總數、自己）。 */
export function anchorsOf(obs: PlayerObservation, reds: number): IntervalAnchor[] {
  const out: IntervalAnchor[] = [{ kind: 'self', team: [obs.myPlayerId], n: 0 }, { kind: 'total', team: [], n: reds }];
  for (const q of obs.questHistory ?? []) {
    const f = failCards(q);
    out.push(f > 0 ? { kind: 'fail', team: [...q.team], n: f } : { kind: 'clean', team: [...q.team], n: 0 });
  }
  return out;
}

/**
 * S2：公開動作綁在一起的群組（不含自己）。
 *   - 'anchor'：一支通過、出過失敗牌的隊（錨點），送它出去的人 = 隊長（自己不在隊上時）＋隊外白（「149 外白 378」：4 派、1、9 外白）。
 *   - 'white'：同一次（非強制）提議的隊外白（兩人以上）。
 *   - 'team'：別人當隊長派過的隊（`merlinReturn` 的「249 多壞」就是這一型）。
 * 同一群人只留一次（先留 'anchor'）。
 */
export function tiedGroups(obs: PlayerObservation): TiedGroup[] {
  const me = obs.myPlayerId;
  const failedRounds = new Set((obs.questHistory ?? []).filter((q) => failCards(q) > 0).map((q) => q.round));
  const out: TiedGroup[] = [];
  const seen = new Set<string>();
  const add = (members: string[], kind: TiedGroup['kind'], v: VoteRecord): void => {
    const ms = [...new Set(members)].filter((id) => id !== me);
    if (ms.length < 2) return;
    const key = [...ms].sort().join(',');
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ members: ms, k: Math.floor(ms.length / 2), kind, round: v.round, attempt: v.attempt, leader: v.leader, team: [...(v.team ?? [])] });
  };
  const vh = (obs.voteHistory ?? []).filter((v) => Array.isArray(v.team) && v.team.length > 0);
  for (const v of vh) {
    if (!v.approved || !failedRounds.has(v.round)) continue;
    // 第 5 次提議（強制）的同意不是自己選的外白：只算隊長。
    const senders = [...(v.team.includes(v.leader) ? [] : [v.leader]), ...(v.attempt < 5 ? outsideWhites(v) : [])].filter((id) => !v.team.includes(id));
    add(senders, 'anchor', v);
  }
  for (const v of vh) if (v.attempt < 5) add(outsideWhites(v), 'white', v);
  for (const v of vh) if (v.attempt < 5 && v.leader !== me) add(v.team, 'team', v);
  return out;
}

/** 隊上至少留了那支隊幾個人才算「照著他派」：只差一個人（隊長把自己放進去也算）。 */
const follows = (team: readonly string[], leader: string, q: VoteRecord): boolean =>
  q.leader !== leader && q.team.filter((id) => !team.includes(id)).length <= 1 && q.team.filter((id) => id !== leader && team.includes(id)).length >= 2;

/**
 * `IntervalBranches` 打開的分岔點。只是把後驗換一種切法，不加任何新證據：每條路的份量照後驗，一個動作不會被讀第二次。
 */
export function branchGroups(obs: PlayerObservation, on: IntervalBranches): TiedGroup[] {
  const me = obs.myPlayerId;
  const vh = (obs.voteHistory ?? []).filter((v) => Array.isArray(v.team) && v.team.length > 0);
  const round = obs.currentRound ?? 1;
  if (on.leaders && round === 1) {
    return vh.filter((v) => v.round === 1 && v.leader !== me)
      .map((v) => ({ members: [v.leader], k: 0, kind: 'leader', round: 1, attempt: v.attempt, leader: v.leader, team: [...v.team] }));
  }
  const out: TiedGroup[] = [];
  const quests = obs.questHistory ?? [];
  const sentOf = (r: number): VoteRecord | undefined => vh.filter((v) => v.round === r && v.approved).pop();
  if (on.anchors) {
    const clean = quests.filter((q) => failCards(q) === 0).pop();
    const v = clean && sentOf(clean.round);
    if (clean && v) out.push({ members: clean.team.filter((id) => id !== me), k: 0, kind: 'mission', round: clean.round, attempt: v.attempt, leader: v.leader, team: [...clean.team] });
    for (const l of obs.lakeHistory ?? []) {
      if (l.holderId === me || l.declaredClaim === 'none') continue;
      out.push({ members: [l.holderId], k: 0, kind: 'lake', round: l.round, attempt: 0, leader: l.holderId, team: [l.targetId], claim: l.declaredClaim });
    }
  }
  if (on.sources) {
    for (const q of quests.filter((x) => failCards(x) > 0)) {
      const v = sentOf(q.round);
      if (!v) continue;
      const others = q.team.filter((id) => id !== me);
      if (q.team.includes(me) && others.length >= 2) out.push({ members: others, k: Math.floor(others.length / 2), kind: 'mine', round: q.round, attempt: v.attempt, leader: v.leader, team: [...q.team] });
      // 我派的、或我在隊外贊成的隊，是照著誰派的：最近一位。強制局的票不是支持。
      if (v.leader !== me && !(v.attempt < 5 && !v.team.includes(me) && v.votes?.[me] === true)) continue;
      const src = vh.filter((x) => x.round === q.round && x.attempt < v.attempt && x.leader !== me && follows(q.team, v.leader, x)).pop();
      if (src) out.push({ members: [src.leader], k: 0, kind: 'source', round: src.round, attempt: src.attempt, leader: src.leader, team: [...src.team] });
    }
    for (const g of relayGroups(obs)) {
      out.push({ members: [...g.members], k: Math.floor(g.members.length / 2), kind: 'relay', round: g.round, attempt: g.last.attempt, leader: g.last.leader, team: [...g.last.team] });
    }
  }
  return out;
}

/** 一條路上的一塊：這條路最說得通的那組四壞放了幾個在這幾家。 */
export interface BranchPart { seats: string[]; reds: number }

/** 一條路把四個壞人放滿：每一塊幾個，加起來剛好是紅方總數。 */
export interface BranchReds { parts: BranchPart[]; reds: string[] }

interface Weighted { idx: number[]; mass: number }

/**
 * S2–S5（＋S7 的份量）：把後驗（`filter` 篩過：派西一個拇指世界）讀成區間。`teams` = 可以派的隊（S3 每條路最好的隊、S5 每條路都不差的隊用）；
 * `need` = 這一局幾張失敗才失敗。沒有可以分的群組（每一種切法都有一邊份量不到 `INTERVAL_MIN`）→ 主要區間 = null。
 */
export function intervalView(
  post: IntervalPosterior,
  obs: PlayerObservation,
  opts: { teams: readonly (readonly string[])[]; need: number; filter?: (w: number) => boolean; groups?: readonly TiedGroup[]; within?: readonly number[]; branches?: IntervalBranches },
): IntervalView {
  const within = opts.within && opts.within.length === post.worlds.length ? opts.within : undefined;
  if (!within) return intervalViewCore(post, obs, opts);
  // 用哪一群人切（S2）也照 `within`：視角讀法只給兩條路份量，不決定切哪裡。`within` 切不出來時照 `post`。
  const soft = intervalViewCore({ worlds: post.worlds, wts: within, bitOf: post.bitOf }, obs, opts);
  if (!soft.primary) return intervalViewCore(post, obs, opts);
  // S7（Edward 2026-12-16「23 相認是從3的派法去反推 但不代表一定是這樣 (非鐵邏輯)」；「如果 149 至少二壞 … 比較可能是這樣 因為 3 派 135 8+」）：
  // 視角讀法（`post`）只決定兩條路的份量；每條路裡面誰偏好偏壞、哪隊乾淨照 `within`（公開資訊＋鐵邏輯，沒有視角讀法）。
  // 每個世界的權重 = within × (這條路在 post 的份量 ÷ 在 within 的份量)：兩條路的份量和 post 一樣，路裡面的比例和 within 一樣。
  const filter = opts.filter ?? ((): boolean => true);
  const g = soft.primary.group;
  const gm = g.members.reduce((m, id) => m | post.bitOf(id), 0);
  const sideOf = (w: number): 0 | 1 => (popc(w & gm) <= g.k ? 0 : 1);
  const sm = [0, 0];
  const wm = [0, 0];
  post.worlds.forEach((w, i) => { if (!filter(w)) return; const s = sideOf(w); sm[s] += post.wts[i]; wm[s] += within[i]; });
  const wts = post.worlds.map((w, i) => {
    if (!filter(w)) return 0;
    const s = sideOf(w);
    return wm[s] > 0 ? within[i] * (sm[s] / wm[s]) : post.wts[i];
  });
  return intervalViewCore({ worlds: post.worlds, wts, bitOf: post.bitOf }, obs, { ...opts, groups: [g] }, true);
}

function intervalViewCore(
  post: IntervalPosterior,
  obs: PlayerObservation,
  opts: { teams: readonly (readonly string[])[]; need: number; filter?: (w: number) => boolean; groups?: readonly TiedGroup[]; branches?: IntervalBranches },
  /** 已經選好的那群人（`within` 重算）：兩條路挑同一隊也照樣是主要區間。 */
  keep = false,
): IntervalView {
  const me = obs.myPlayerId;
  const ids = obs.allPlayerIds ?? [];
  const filter = opts.filter ?? ((): boolean => true);
  const base: Weighted = { idx: [], mass: 0 };
  post.worlds.forEach((w, i) => { if (filter(w) && post.wts[i] > 0) { base.idx.push(i); base.mass += post.wts[i]; } });
  const reds = base.idx.length > 0 ? popc(post.worlds[base.idx[0]]) : 0;
  const anchors = anchorsOf(obs, reds);
  const maskOf = (xs: readonly string[]): number => xs.reduce((m, id) => m | post.bitOf(id), 0);
  const sub = (f: (w: number) => boolean): Weighted => {
    const out: Weighted = { idx: [], mass: 0 };
    for (const i of base.idx) if (f(post.worlds[i])) { out.idx.push(i); out.mass += post.wts[i]; }
    return out;
  };
  const prob = (s: Weighted, f: (w: number) => boolean): number => {
    if (!(s.mass > 0)) return 0;
    let c = 0;
    for (const i of s.idx) if (f(post.worlds[i])) c += post.wts[i];
    return c / s.mass;
  };
  const redOf = (s: Weighted): Map<string, number> => new Map(ids.map((id) => { const b = post.bitOf(id); return [id, b === 0 ? 0 : prob(s, (w) => (w & b) !== 0)] as const; }));
  const teamMasks = opts.teams.map((t) => maskOf(t));
  const cleanOf = (s: Weighted, m: number): number => prob(s, (w) => popc(w & m) < opts.need);
  const bestOf = (s: Weighted): { t: number; c: number } => {
    let t = -1;
    let c = -1;
    teamMasks.forEach((m, j) => { const x = cleanOf(s, m); if (x > c + 1e-12) { c = x; t = j; } });
    return { t, c };
  };
  const overall = redOf(base);
  // 來源被結果推翻的群組不要：派那支隊的人確定是紅（他的隊說的是假話），或那支隊自己開紅（任務已經講完，錨點另外讀）。
  const failedTeams = new Set((obs.questHistory ?? []).filter((q) => failCards(q) > 0).map((q) => [...q.team].sort().join(',')));
  const refuted = (g: TiedGroup): boolean => (g.kind === 'team' || g.kind === 'relay')
    && (failedTeams.has([...g.team].sort().join(',')) || (g.kind === 'team' && overall.get(g.leader)! >= 1 - 1e-9));
  const more = opts.branches ?? {};
  const groups = opts.groups ?? (more.leaders && (obs.currentRound ?? 1) === 1 ? branchGroups(obs, more)
    : [...branchGroups(obs, more), ...tiedGroups(obs)].filter((g) => !(more.sources && refuted(g))));
  const empty: IntervalView = {
    anchors, splits: [], primary: null, spectrum: null, invariantLeans: [], flips: [], invariants: [], fixed: [],
    cleanIn: () => [0, 0], safe: () => true, clear: () => true, branchReds: () => ({ parts: [], reds: [] }),
  };
  if (!(base.mass > 0)) return empty;
  // S2：每一群人切兩條路；兩條都有份量才算。
  type Cand = { g: TiedGroup; lo: Weighted; hi: Weighted; regret: number };
  const cands: Cand[] = [];
  for (const g of groups) {
    const gm = maskOf(g.members);
    if (gm === 0) continue;
    const lo = sub((w) => popc(w & gm) <= g.k);
    const hi = sub((w) => popc(w & gm) > g.k);
    if (lo.mass / base.mass < INTERVAL_MIN || hi.mass / base.mass < INTERVAL_MIN) continue;
    let regret = 0;
    if (teamMasks.length > 0) {
      const bl = bestOf(lo);
      const bh = bestOf(hi);
      regret = (bl.c - cleanOf(lo, teamMasks[bh.t])) + (bh.c - cleanOf(hi, teamMasks[bl.t]));
    }
    cands.push({ g, lo, hi, regret });
  }
  // 排序：綁在錨點上的群組優先（Edward「149外白378」是邏輯基點），同一型照「兩條路挑的隊差多少」× 輕的那一邊的份量。
  // 沒有給隊（只讀區間、不挑隊）時，「兩條路差多少」改看其他人的 P(紅) 在兩條路差多少（加起來）。
  const noTeams = teamMasks.length === 0;
  if (noTeams) {
    for (const c of cands) {
      const gm = maskOf(c.g.members);
      c.regret = ids.reduce((a, id) => {
        const b = post.bitOf(id);
        if (b === 0 || (b & gm) !== 0 || id === me) return a;
        return a + Math.abs(prob(c.lo, (w) => (w & b) !== 0) - prob(c.hi, (w) => (w & b) !== 0));
      }, 0);
    }
  }
  // 任務、湖說的話、我跟錯的人和「誰送出失敗的隊」一樣是錨點；別人的派票、接力只是讀法，排後面。
  const ANCHORED: ReadonlySet<TiedGroup['kind']> = new Set(['anchor', 'mission', 'lake', 'source', 'mine']);
  const tier = (c: Cand): number => (ANCHORED.has(c.g.kind) && c.regret > 1e-6 ? 0 : 1);
  // 第 1 局挑「身分一變、最多人跟著變」的那位隊長（不是兩條路的隊差最多的）。
  const moves = (c: Cand): number => ids.reduce((a, id) => {
    const b = post.bitOf(id);
    return b === 0 || id === me || c.g.members.includes(id) ? a : a + Math.abs(prob(c.lo, (w) => (w & b) !== 0) - prob(c.hi, (w) => (w & b) !== 0));
  }, 0);
  const val = (c: Cand): number => (c.g.kind === 'leader' ? moves(c) : c.regret) * Math.min(c.lo.mass, c.hi.mass) / base.mass;
  cands.sort((a, b) => tier(a) - tier(b) || val(b) - val(a));
  const kept = cands.filter((c) => keep || c.regret > 1e-6).slice(0, 2);
  const mkInterval = (s: Weighted, side: 'low' | 'high', g: TiedGroup): Interval => {
    const red = redOf(s);
    const leans: Interval['leans'] = [];
    for (const id of ids) {
      if (id === me || g.members.includes(id)) continue;
      const d = red.get(id)! - overall.get(id)!;
      if (Math.abs(d) >= INTERVAL_LEAN) leans.push({ seat: id, dir: d > 0 ? 'bad' : 'good' });
    }
    const b = teamMasks.length > 0 ? bestOf(s).t : -1;
    return { side, weight: s.mass / base.mass, red, leans, best: b >= 0 ? [...opts.teams[b]] : null };
  };
  const splits: IntervalSplit[] = kept.map((c) => ({ group: c.g, low: mkInterval(c.lo, 'low', c.g), high: mkInterval(c.hi, 'high', c.g), regret: c.regret }));
  const primary = splits[0] ?? null;
  if (!primary) return { ...empty, anchors };
  const P = kept[0];
  const paths: Weighted[] = [P.lo, P.hi].filter((s) => s.mass / base.mass >= INTERVAL_MIN);
  // S4 光譜：那群人每一種紅數（份量夠的）下，由好到壞的順序都一樣才算。
  const spectrum = spectrumOf(post, base, P.g.members, sub, prob);
  // S5 不變量：兩條路都成立的偏向、方向相反的座位。
  const invariantLeans: IntervalView['invariantLeans'] = [];
  const flips: IntervalView['flips'] = [];
  // 翻轉（Edward「149 多好 => 0偏壞 / 149 多壞 => 0偏好」）：兩條路上和整體比的方向相反，兩邊加起來差 `INTERVAL_LEAN` 以上（每邊至少 `INTERVAL_FLIP_SIDE`）。
  // 份量重的那條路離整體近（整體大多就是那條路），所以不要求兩邊各自都過 `INTERVAL_LEAN`。
  for (const id of ids) {
    if (id === me || P.g.members.includes(id)) continue;
    const dl = primary.low.red.get(id)! - overall.get(id)!;
    const dh = primary.high.red.get(id)! - overall.get(id)!;
    if (Math.sign(dl) * Math.sign(dh) < 0 && Math.abs(dl) + Math.abs(dh) >= INTERVAL_LEAN && Math.min(Math.abs(dl), Math.abs(dh)) >= INTERVAL_FLIP_SIDE) {
      flips.push({ seat: id, low: dl > 0 ? 'bad' : 'good', high: dh > 0 ? 'bad' : 'good' });
    }
  }
  // 整體就偏的人（兩條路都偏同一邊、和 50% 差 ≥ 0.25）。
  for (const id of ids) {
    if (id === me) continue;
    const rs = [P.lo, P.hi].map((s) => prob(s, (w) => (w & post.bitOf(id)) !== 0));
    if (rs.every((r) => r <= 0.25)) invariantLeans.push({ seat: id, dir: 'good' });
    else if (rs.every((r) => r >= 0.75)) invariantLeans.push({ seat: id, dir: 'bad' });
  }
  const fixed = ids.filter((id) => id !== me && post.bitOf(id) !== 0 && (overall.get(id)! <= 1e-9 || overall.get(id)! >= 1 - 1e-9));
  const invariants = boundsOf(post, P, paths, me, ids, anchors, prob, fixed, opts.teams[0]?.length ?? 0);
  const cleanIn = (team: readonly string[]): [number, number] => { const m = maskOf(team); return [cleanOf(P.lo, m), cleanOf(P.hi, m)]; };
  const avoid = new Set<string>([...invariants.filter((b) => b.dir === 'atLeast').flatMap((b) => b.seats), ...invariantLeans.filter((x) => x.dir === 'bad').map((x) => x.seat)]);
  avoid.delete(me);
  // 守住不變量 ＝ 不帶要避開的人，而且每一條份量夠的路上都還可能乾淨（至少 `INTERVAL_SAFE_CLEAN`）：只在一條路上乾淨、另一條路幾乎一定失敗的隊是極化的決定
  // （Edward 2026-12-15「極化的決策又是正確的，要嘛剛好賭對，要嘛你就是能力者」；spec S5「safeTeams = 每個區間的乾淨都至少 τ」）。
  const liveLo = P.lo.mass / base.mass >= INTERVAL_MIN;
  const liveHi = P.hi.mass / base.mass >= INTERVAL_MIN;
  const clear = (team: readonly string[]): boolean => team.every((id) => !avoid.has(id));
  const safe = (team: readonly string[]): boolean => {
    if (!clear(team)) return false;
    const c = cleanIn(team);
    // 分岔點是「這幾家是不是好人」（k = 0）：帶他的隊在另一條路上本來就一定有壞人，那不是極化，是照這條路走到底；只要有一條路上還可能乾淨。
    if (P.g.k === 0) return (liveLo && c[0] >= INTERVAL_SAFE_CLEAN) || (liveHi && c[1] >= INTERVAL_SAFE_CLEAN);
    return (!liveLo || c[0] >= INTERVAL_SAFE_CLEAN) && (!liveHi || c[1] >= INTERVAL_SAFE_CLEAN);
  };
  const branchReds = (side: 'low' | 'high', team: readonly string[] = []): BranchReds => redsOf(post, side === 'low' ? P.lo : P.hi, P.g.members, anchors, ids, me, maskOf(team));
  return { anchors, splits, primary, spectrum, invariantLeans, flips, invariants, fixed, cleanIn, safe, clear, branchReds };
}

/**
 * 一條路上四個壞人在哪裡（〈資訊的來源與驗證〉「你的四壞在哪裡？」、〈任務派票〉「算出了第 5 個壞人，表示至少有一個壞人算錯了」）：
 * 座位切成互不重疊的幾塊——那群人、出過失敗的隊（扣掉已經算過的人；新的在前）、剩下的人。四壞取這條路最說得通的那一組
 * （`clean` 那幾家都是好人的），所以加起來一定剛好四個。
 */
function redsOf(
  post: IntervalPosterior,
  s: Weighted,
  members: readonly string[],
  anchors: readonly IntervalAnchor[],
  ids: readonly string[],
  me: string,
  clean: number,
): BranchReds {
  let top = -1;
  for (const i of s.idx) if ((post.worlds[i] & clean) === 0 && (top < 0 || post.wts[i] > post.wts[top])) top = i;
  if (top < 0) return { parts: [], reds: [] };
  const world = post.worlds[top];
  const used = new Set<string>([me]);
  const parts: BranchPart[] = [];
  const add = (seats: readonly string[]): void => {
    const xs = ids.filter((id) => seats.includes(id) && !used.has(id));
    if (xs.length === 0) return;
    xs.forEach((id) => used.add(id));
    const m = xs.reduce((a, id) => a | post.bitOf(id), 0);
    parts.push({ seats: xs, reds: popc(world & m) });
  };
  add(members);
  for (const a of [...anchors].reverse()) if (a.kind === 'fail') add(a.team);
  add(ids);
  return { parts, reds: ids.filter((id) => (world & post.bitOf(id)) !== 0) };
}

/** 最說得通的幾組四壞：由重到輕，加起來到一半。 */
export const LIKELY_REDS_SHARE = 0.5;

/** 送出前的檢查：最說得通的那幾組四壞裡，至少有一組整隊全好（〈心法語錄〉「若假設不出來，代表你一定派錯」）。回傳那一組；沒有 = null。 */
export function cleanUnderLikely(post: IntervalPosterior, ids: readonly string[], team: readonly string[]): string[] | null {
  const m = team.reduce((a, id) => a | post.bitOf(id), 0);
  const order = post.worlds.map((_, i) => i).filter((i) => post.wts[i] > 0).sort((a, b) => post.wts[b] - post.wts[a]);
  const total = order.reduce((a, i) => a + post.wts[i], 0);
  let acc = 0;
  let last = 0;
  for (const i of order) {
    // 和前一組一樣重的照樣算進去，不看排列的先後。
    if (acc >= total * LIKELY_REDS_SHARE - 1e-12 && post.wts[i] < last * (1 - 1e-9)) break;
    if ((post.worlds[i] & m) === 0) return ids.filter((id) => (post.worlds[i] & post.bitOf(id)) !== 0);
    acc += post.wts[i];
    last = post.wts[i];
  }
  return null;
}

/** S4：那群人每一種份量夠的紅數 j（0 ＜ j ＜ 人數）下照 P(紅 | j 壞) 由好到壞；每一種 j 的順序都一樣才回傳。 */
function spectrumOf(
  post: IntervalPosterior,
  base: Weighted,
  members: readonly string[],
  sub: (f: (w: number) => boolean) => Weighted,
  prob: (s: Weighted, f: (w: number) => boolean) => number,
): string[] | null {
  const gm = members.reduce((m, id) => m | post.bitOf(id), 0);
  let order: string[] | null = null;
  for (let j = 1; j < members.length; j++) {
    const s = sub((w) => popc(w & gm) === j);
    if (s.mass / base.mass < 0.05) continue;
    const r = new Map(members.map((id) => [id, prob(s, (w) => (w & post.bitOf(id)) !== 0)] as const));
    const o = [...members].sort((a, b) => r.get(a)! - r.get(b)!);
    // 差不到 0.02 的兩個人算一樣（不排）：順序不確定。
    for (let k = 1; k < o.length; k++) if (r.get(o[k])! - r.get(o[k - 1])! < 0.02) return null;
    if (order && order.join(',') !== o.join(',')) return null;
    order = o;
  }
  return order;
}

/**
 * S5 的人數限制（每條份量夠的路都成立，信心 `INTERVAL_BOUND_CONF`）：
 *   - 最多：錨點、那群人以外剩下的人（26 這一型）裡，兩人以上的組合「最多 n 壞」而且 n ≤ 人數的一半（至少一個一定可以選）。
 *   - 至少：每條路都偏紅的人照「最不可能是好人」排，前幾個人「至少 n 壞」而且 n ≥ 2、n ≥ 人數的一半（2349 至少二壞這一型）；
 *     先取每條路上都最穩的那一句，一樣穩時取壞人密度最高的（Edward 2026-12-16「不管哪個區間 2349 就是至少二壞可以三壞」：
 *     6 梅時兩條路都穩的是「2349 至少二壞」，不是比較緊的「234 至少二壞」——149 多壞、2 不紅時 234 只有 3 一壞；
 *     3 梅時「678 至少二壞」（378 失敗、3 是好人 → 7、8 至少一壞）每條路都一定成立，比「4678 至少二壞」緊）。
 *   - 身分已經定了的人（`fixed`，世界的定義）不拿來湊「最多 n 壞」。
 * 都只留最大的那一組（同一型裡被包含的不重複寫）。
 */
function boundsOf(
  post: IntervalPosterior,
  P: { g: TiedGroup; lo: Weighted; hi: Weighted },
  paths: readonly Weighted[],
  me: string,
  ids: readonly string[],
  anchors: readonly IntervalAnchor[],
  prob: (s: Weighted, f: (w: number) => boolean) => number,
  fixed: readonly string[] = [],
  teamSize = 0,
): IntervalBound[] {
  const out: IntervalBound[] = [];
  const maskOf = (xs: readonly string[]): number => xs.reduce((m, id) => m | post.bitOf(id), 0);
  const failed = new Set(anchors.filter((a) => a.kind === 'fail').flatMap((a) => a.team));
  const rest = ids.filter((id) => id !== me && !P.g.members.includes(id) && !failed.has(id) && post.bitOf(id) !== 0 && !fixed.includes(id));
  const atMost = (seats: readonly string[]): number => {
    const m = maskOf(seats);
    let n = 0;
    for (const s of paths) { let k = 0; while (k < seats.length && prob(s, (w) => popc(w & m) <= k) < INTERVAL_BOUND_CONF) k++; n = Math.max(n, k); }
    return n;
  };
  const atLeast = (seats: readonly string[]): number => {
    const m = maskOf(seats);
    let n = seats.length;
    for (const s of paths) { let k = seats.length; while (k > 0 && prob(s, (w) => popc(w & m) >= k) < INTERVAL_BOUND_CONF) k--; n = Math.min(n, k); }
    return n;
  };
  // 最多：剩下的人的所有兩人以上組合（最多 6 人 → 57 組）。
  if (rest.length >= 2 && rest.length <= 6) {
    const found: { seats: string[]; n: number }[] = [];
    for (let mask = 1; mask < 1 << rest.length; mask++) {
      const seats = rest.filter((_, k) => (mask & (1 << k)) !== 0);
      if (seats.length < 2) continue;
      const n = atMost(seats);
      if (n <= Math.floor(seats.length / 2) && n < seats.length) found.push({ seats, n });
    }
    found.sort((a, b) => b.seats.length - a.seats.length);
    for (const f of found) if (!out.some((o) => o.dir === 'atMost' && f.seats.every((id) => o.seats.includes(id)))) out.push({ seats: f.seats, dir: 'atMost', n: f.n });
  }
  // 至少：每條路的 P(紅) 取小的那個，由大到小排，前 2–6 人。
  const minRed = ids.filter((id) => id !== me && post.bitOf(id) !== 0).map((id) => ({ id, r: Math.min(...[P.lo, P.hi].map((s) => prob(s, (w) => (w & post.bitOf(id)) !== 0))) }));
  minRed.sort((a, b) => b.r - a.r || ids.indexOf(a.id) - ids.indexOf(b.id));
  // 「至少 n 壞」那群人都要避開（`avoid`），所以群組不能大到剩下的人湊不出兩支以上的隊（`teamSize` = 這一局的隊伍人數；0 = 不限）。
  const others = ids.filter((id) => id !== me).length;
  const maxLen = Math.min(6, minRed.length, teamSize > 0 ? others - teamSize : 6);
  const found: { b: IntervalBound; conf: number; dens: number }[] = [];
  for (let len = 2; len <= maxLen; len++) {
    const seats = minRed.slice(0, len).map((x) => x.id);
    const n = atLeast(seats);
    if (!(n >= 2 && n * 2 >= seats.length)) continue;
    // 每條路上都成立的程度（取最不穩的那條路）。
    const m = maskOf(seats);
    found.push({ b: { seats, dir: 'atLeast', n }, conf: Math.min(...paths.map((s) => prob(s, (w) => popc(w & m) >= n))), dens: n / seats.length });
  }
  // 先取兩條路上都最穩的那一句（和最穩的差 `INTERVAL_BOUND_TIE` 以內算一樣穩），再取壞人密度高的，再取人少的。
  const maxConf = Math.max(0, ...found.map((f) => f.conf));
  const best = found
    .filter((f) => f.conf >= maxConf - INTERVAL_BOUND_TIE)
    .sort((a, b) => b.dens - a.dens || a.b.seats.length - b.b.seats.length)[0];
  if (best) out.push(best.b);
  return out;
}

/** S8 的候選：一支隊和它在兩條路上的分數（派西 = 乾淨 × 派梅林的代價 × vouch／湖；忠臣 = 乾淨）。 */
export interface IntervalCandidate {
  team: string[];
  /** [low, high] 兩條路上的分數。 */
  byPath: [number, number];
}

/** S8 選隊的結果。 */
export interface IntervalPickResult<T extends IntervalCandidate> {
  pick: T;
  /** 照哪一條路派（'low' = 那群人最多 k 壞那條）。 */
  side: 'low' | 'high';
  /** 兩條路各自提出的隊（每條路上最好、而且每條路都不差的隊；那條路份量不夠 = null）。 */
  proposals: [T | null, T | null];
  /** 'likely' = 照比較重的那條路；'same' = 兩條路提同一隊；'even' = 兩條路差不多可能，而且比較輕的那條路的隊兩條路合起來明顯比較穩 → 派它；
   *  'far' = 走的那條路比較可能，但比較輕的那條路的隊兩條路合起來穩得多（`INTERVAL_FAR`；分岔點是身分時）；'late' = 這一局輸不起，派兩條路合起來比較穩的。 */
  because: 'likely' | 'same' | 'even' | 'far' | 'late';
  /** 那條路的隊、再因為容錯／光譜／公開紀錄換掉之前的隊（沒換 = null）。 */
  from: T | null;
  /** 換隊的原因（說明用）。 */
  why: 'robust' | 'spectrum' | 'support' | null;
}

/** S8 換隊的容許：分數差在這個比例以內才看容錯、光譜、公開紀錄（和 C7、C4 一樣 15%）。 */
export const INTERVAL_TIE_TOL = 0.15;
/** S8：容錯（最差那條路的分數）至少要多這麼多才換（和 C7 一樣）。 */
export const INTERVAL_ROBUST_GAIN = 0.05;
/** 一支隊兩條路合起來看要比照方法挑的隊穩這麼多倍，才不照比較重的那條路（忠臣 `LOYAL_INTERVAL_BOLD`、分岔點是身分時都用它）。 */
export const INTERVAL_FAR = 1.5;
/** S8：光譜只在分數差 2% 以內時決定。 */
export const INTERVAL_SPECTRUM_TOL = 0.02;

/**
 * S8（Edward：「剩下的選擇 [149 至少二]: 56 + 7/8 + 0 / [149 最多一]: 15 + 7/8 + 6」）：
 *   1. 每一條份量夠的路各提一隊：那條路上分數最高的隊，只從守住不變量（`safe`：不帶「至少 n 壞」那群人、不帶兩條路都偏壞的人）的隊裡挑（沒有就從全部挑）。
 *   2. 照比較重的那條路走（S8「follow the more likely interval」），派那條路提的隊；不把兩條路的人湊成一隊
 *      （〈思考原理與大局觀〉〈一致性〉：兩個假設各自推出的人湊成一隊，看起來很像能力者——1570 被退回的原因）。
 *   3. 在那條路上分數差 `INTERVAL_TIE_TOL` 以內：兩條路差不多可能（走的那條份量不到 `INTERVAL_PATH`）時，先換成容錯比較高的（最差那條路多 `INTERVAL_ROBUST_GAIN` 以上；C7）——
 *      一條路明顯比較可能時照那條路走、不換（不然會換成兩條路的人湊成的隊，例：6 梅 149 至少二壞的份量高時 5670 被換成 1570），
 *      再在 2% 以內照光譜（那群人裡用比較好的人），最後照公開紀錄的支持（`support`，C4；不降低容錯）。`better` = 同分時的全序。
 */
export function intervalPick<T extends IntervalCandidate>(
  view: Pick<IntervalView, 'spectrum' | 'primary'>,
  pool: readonly T[],
  better: (a: T, b: T) => boolean,
  /** `ownTeams`：兩條路差不多可能時只在兩條路自己的隊裡挑，不為了容錯、光譜、公開紀錄換成第三支（兩條路的人湊成的隊）。`late`：後面的換隊也不能比較不穩。 */
  opts: { support?: (team: readonly string[]) => number; safe?: (team: readonly string[]) => boolean; ownTeams?: boolean; late?: boolean } = {},
): IntervalPickResult<T> | null {
  if (pool.length === 0 || !view.primary) return null;
  const wl = view.primary.low.weight;
  const wh = view.primary.high.weight;
  const live = [wl >= INTERVAL_MIN, wh >= INTERVAL_MIN];
  const worst = (c: T): number => Math.min(...c.byPath.filter((_, j) => live[j]));
  const avg = (c: T): number => (wl * c.byPath[0] + wh * c.byPath[1]) / Math.max(1e-12, wl + wh);
  const safeOf = opts.safe ?? ((): boolean => true);
  const safePool = pool.filter((c) => safeOf(c.team));
  const src = safePool.length > 0 ? safePool : pool;
  const onPath = (j: number) => (a: T, b: T): boolean => {
    if (Math.abs(a.byPath[j] - b.byPath[j]) > 1e-12) return a.byPath[j] > b.byPath[j];
    if (Math.abs(avg(a) - avg(b)) > 1e-12) return avg(a) > avg(b);
    return better(a, b);
  };
  const proposals: [T | null, T | null] = [null, null];
  for (const j of [0, 1]) {
    if (!live[j]) continue;
    let b = src[0];
    for (const c of src) if (onPath(j)(c, b)) b = c;
    proposals[j] = b;
  }
  const likely = wh > wl ? 1 : 0;
  const [p0, p1] = proposals;
  // 差不多可能：比兩支隊兩條路合起來多穩；差在 `INTERVAL_TIE_TOL` 以內算一樣穩，照比較重的那條路。一條路比較可能就照它走到底，
  // 只有分岔點是「這幾家是不是好人」、另一支隊兩條路合起來穩得多時例外；輸不起的局（`late`）只看哪一支比較穩。
  const [flipWhy, times]: ['late' | 'even' | 'far', number] = opts.late ? ['late', 1]
    : Math.max(wl, wh) < INTERVAL_PATH ? ['even', opts.ownTeams ? 1 / (1 - INTERVAL_TIE_TOL) : Infinity]
      : ['far', view.primary.group?.k === 0 ? INTERVAL_FAR : Infinity];
  const other = proposals[1 - likely];
  const mine = proposals[likely];
  const flip = other !== null && mine !== null && other !== mine && avg(other) > avg(mine) * times + 1e-9;
  const side = !mine || flip ? 1 - likely : likely;
  const because: IntervalPickResult<T>['because'] = p0 && p1 && p0 === p1 ? 'same' : flip ? flipWhy : 'likely';
  const top = proposals[side]!;
  const cmp = onPath(side);
  let pick = top;
  const s0 = top.byPath[side];
  const sideName: 'low' | 'high' = side === 0 ? 'low' : 'high';
  if (!(s0 > 0)) return { pick: top, side: sideName, proposals, because, from: null, why: null };
  // 換隊只在同一條路上、分數差不多的隊裡（top 守住不變量時，換的也要守住）。
  const own = opts.ownTeams === true && Math.max(wl, wh) < INTERVAL_PATH;
  const near = (safePool.includes(top) ? safePool : pool).filter((c) => c.byPath[side] >= s0 * (1 - INTERVAL_TIE_TOL) - 1e-12
    && (!own || proposals.includes(c)) && (!opts.late || avg(c) >= avg(top) - 1e-12));
  let why: IntervalPickResult<T>['why'] = null;
  const r0 = worst(top);
  let pr = r0;
  const sideW = side === 0 ? wl : wh;
  for (const c of sideW < INTERVAL_PATH && opts.ownTeams !== true ? near : []) {
    const r = worst(c);
    if (r < r0 + INTERVAL_ROBUST_GAIN - 1e-9) continue;
    if (r > pr + 1e-9 || (Math.abs(r - pr) <= 1e-9 && cmp(c, pick))) { pick = c; pr = r; }
  }
  if (pick !== top) why = 'robust';
  const rKeep = worst(pick);
  if (view.spectrum && view.spectrum.length > 0) {
    // 只比帶一樣多光譜裡的人的隊（換成光譜裡比較好的人；不是把光譜裡的人換成光譜外的人）。
    const inSp = (c: T): number => c.team.filter((id) => view.spectrum!.includes(id)).length;
    const rank = (c: T): number => c.team.reduce((a, id) => { const k = view.spectrum!.indexOf(id); return a + (k >= 0 ? k + 1 : 0); }, 0);
    const sp = pick.byPath[side];
    const n0 = inSp(pick);
    let alt = pick;
    for (const c of n0 > 0 ? near : []) {
      if (inSp(c) !== n0 || c.byPath[side] < sp * (1 - INTERVAL_SPECTRUM_TOL) - 1e-12 || worst(c) < rKeep - 1e-9) continue;
      if (rank(c) < rank(alt) || (rank(c) === rank(alt) && alt !== pick && cmp(c, alt))) alt = c;
    }
    if (alt !== pick && rank(alt) < rank(pick)) { pick = alt; why = why ?? 'spectrum'; }
  }
  if (opts.support) {
    const e0 = opts.support(pick.team);
    let pe = e0;
    let alt = pick;
    for (const c of near) {
      if (c === pick || worst(c) < worst(pick) - 1e-9) continue;
      const e = opts.support(c.team);
      if (e > pe || (e === pe && e > e0 && cmp(c, alt))) { alt = c; pe = e; }
    }
    if (alt !== pick) { pick = alt; why = 'support'; }
  }
  return { pick, side: sideName, proposals, because, from: pick === top ? null : top, why: pick === top ? null : why };
}

// ── 白話（覆盤的寫法：錨點、區間、不變量、光譜；不寫機率） ─────────────────────────────

const CN = ['零', '一', '二', '三', '四', '五', '六'];
/** 座位的白話（「1、4、9家」，10 號位「0家」，照座位序）。 */
export function intervalSeats(obs: PlayerObservation, list: readonly string[]): string {
  if (list.length === 0) return '沒有人';
  const ds = list.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((x, y) => x - y).map((n) => (n === 10 ? 0 : n));
  return `${ds.join('、')}家`;
}
/** 一隊的數字（「378」，0 家排最後），記法和 spot 一樣。 */
function digits(obs: PlayerObservation, team: readonly string[]): string {
  return team.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((x, y) => x - y).map((n) => (n === 10 ? 0 : n)).join('');
}
const seat1 = (obs: PlayerObservation, id: string): string => intervalSeats(obs, [id]);

/** 一群人的人數限制（「2、3、4、9家至少二壞」）。 */
export function intervalBoundText(obs: PlayerObservation, b: IntervalBound): string {
  return `${intervalSeats(obs, b.seats)}${b.dir === 'atMost' ? '最多' : '至少'}${CN[b.n] ?? b.n}壞`;
}

/** 為什麼這一局只看哪隊穩：強制局一定出任務；紅方兩勝（含第 5 局）輸不起；好人兩勝再開藍就三藍。 */
export const intervalLateText = (obs: PlayerObservation): string => ((obs.failCount ?? 0) >= 4 ? '這隊一定會出任務'
  : (obs.questResults ?? []).filter((r) => r === 'fail').length >= 2 ? '這一局輸不起' : '這一局開藍就三藍');

/** 一條路的條件（「1、4、9家最多一壞（多好）」）。 */
export function intervalSideText(obs: PlayerObservation, g: TiedGroup, side: 'low' | 'high'): string {
  if (g.k === 0) {
    const who = intervalSeats(obs, g.members);
    return g.kind === 'mission' ? (side === 'low' ? `${who}全好` : `${who}有人藏`) : `${who}是${side === 'low' ? '好人' : '壞人'}`;
  }
  return side === 'low' ? `${intervalSeats(obs, g.members)}最多${CN[g.k] ?? g.k}壞（多好）` : `${intervalSeats(obs, g.members)}至少${CN[g.k + 1] ?? g.k + 1}壞（多壞）`;
}

/**
 * 區間判斷法的白話（S1–S8；派西、忠臣共用）：錨點 → 那群人怎麼綁在錨點上 → 兩條路各自誰偏好／偏壞 → 光譜 → 不變量 → 照哪條路、挑的隊。
 * `pick`：S8 的結果（沒有 = 只寫讀法）。`team`：最後派的隊。不寫機率。
 * `opts.once`：每個動作只算一次（`loyalFlowView` 位元 32）時「多壞」那條路的份量（派西 `PercivalFlowPick.interval.once`；沒有 = 不比）。
 * `opts.cleanest`：[low, high] 提的隊真的是那條路上最乾淨的隊（沒有 = 是）；不是就只說「挑的是」。
 * `opts.left`：[low, high] 每條路上更好、卻沒有拿來挑的隊和原因（忠臣；沒有 = null）。
 */
export function intervalPlain(
  obs: PlayerObservation,
  view: IntervalView,
  pick: IntervalPickResult<IntervalCandidate> | null,
  team: readonly string[] | null,
  opts: { once?: number | null; left?: readonly (string | null)[]; cleanest?: readonly boolean[] } = {},
): string {
  const P = view.primary;
  if (!P) return '';
  const g = P.group;
  const parts: string[] = [];
  const fails = view.anchors.filter((a) => a.kind === 'fail');
  if (fails.length > 0) parts.push(`錨點：${fails.map((a) => `${digits(obs, a.team)}至少${CN[a.n] ?? a.n}壞`).join('、')}`);
  const whites = g.members.filter((id) => id !== g.leader);
  const at = `${g.round}-${g.attempt}的${digits(obs, g.team)}`;
  const tie = g.kind === 'mission'
    ? `第${g.round}局的${digits(obs, g.team)}沒有失敗牌`
    : g.kind === 'lake'
      ? `${seat1(obs, g.leader)}湖${seat1(obs, g.team[0])}說是${g.claim === 'evil' ? '壞人' : '好人'}`
      : g.kind === 'leader'
        ? `${seat1(obs, g.leader)}派過${at}，他的身分牽動最多人`
        : g.kind === 'source'
          ? `它照著${seat1(obs, g.leader)}${at}走，結果開紅`
          : g.kind === 'mine'
            ? `它自己坐過開紅的${digits(obs, g.team)}，壞人在另外幾家`
            : g.kind === 'relay'
              ? `第${g.round}局好幾位隊長各自都帶到${intervalSeats(obs, g.members)}`
              : g.kind === 'anchor'
    ? `${g.members.includes(g.leader) ? `${seat1(obs, g.leader)}派${digits(obs, g.team)}自己不上、` : ''}${whites.length > 0 ? `${intervalSeats(obs, whites)}外白${digits(obs, g.team)}` : ''}，${intervalSeats(obs, g.members)}和這個錨點綁在一起`
    : g.kind === 'white'
      ? `${intervalSeats(obs, g.members)}一起外白${g.round}-${g.attempt}的${digits(obs, g.team)}`
      : `${seat1(obs, g.leader)}派過${g.round}-${g.attempt}的${digits(obs, g.team)}`;
  parts.push(`區間：${tie}，照${g.k > 0 ? `${intervalSeats(obs, g.members)}有幾壞` : `${intervalSideText(obs, g, 'low')}還是${intervalSideText(obs, g, 'high').replace(intervalSeats(obs, g.members), '').replace(/^是/, '')}`}分兩條路`);
  const leanTxt = (iv: Interval): string => {
    const flips = view.flips.map((x) => x.seat);
    // 翻轉的人兩條路都寫（份量重的那條路離整體近，`leans` 不一定有他）。
    const fl = view.flips.filter((x) => !iv.leans.some((l) => l.seat === x.seat)).map((x) => ({ seat: x.seat, dir: iv.side === 'low' ? x.low : x.high }));
    const xs = [...iv.leans, ...fl].sort((a, b) => Number(flips.includes(b.seat)) - Number(flips.includes(a.seat)) || obs.allPlayerIds.indexOf(a.seat) - obs.allPlayerIds.indexOf(b.seat))
      // 跟著區間翻的人全部寫（S3 的重點，例：0 在多好那條路偏壞、多壞那條路偏好）；其他偏向的人最多補到四個。
      .slice(0, Math.max(4, flips.length));
    const bad = xs.filter((x) => x.dir === 'bad').map((x) => x.seat);
    const good = xs.filter((x) => x.dir === 'good').map((x) => x.seat);
    const t = [bad.length > 0 ? `${intervalSeats(obs, bad)}比較可疑` : '', good.length > 0 ? `${intervalSeats(obs, good)}比較可信` : ''].filter((x) => x.length > 0).join('、');
    return t || '其他人沒有明顯偏向';
  };
  parts.push(`${intervalSideText(obs, g, 'low')}時，${leanTxt(P.low)}；${intervalSideText(obs, g, 'high')}時，${leanTxt(P.high)}`);
  if (view.spectrum && view.spectrum.length >= 2) parts.push(`光譜：${intervalSeats(obs, g.members)}裡由好到壞是${view.spectrum.map((id) => seat1(obs, id)).join(' ＞ ')}（不管裡面幾壞都一樣）`);
  // 「最多幾壞」的組常常有好幾組重疊的（挑隊不看它們）：只寫人最多的兩組，括號裡那句只寫一次。
  const bound = (b: IntervalBound): string => intervalBoundText(obs, b);
  const most = view.invariants.filter((b) => b.dir === 'atMost').slice(0, 2);
  const inv = most.length > 0 ? [`${most.map(bound).join('、')}（${most.length > 1 ? '每組' : ''}至少一個一定可以選）`] : [];
  inv.push(...view.invariants.filter((b) => b.dir === 'atLeast').map(bound));
  // 身分已經定了的人（世界的定義，例：「3 是梅林的世界」裡 3 偏好、6 偏壞）不寫成不變量（#619）。
  const invLean = view.invariantLeans.filter((x) => !g.members.includes(x.seat) && !view.fixed.includes(x.seat));
  const ig = invLean.filter((x) => x.dir === 'good').map((x) => x.seat);
  const ib = invLean.filter((x) => x.dir === 'bad').map((x) => x.seat);
  if (ig.length > 0) inv.push(`${intervalSeats(obs, ig)}比較可信`);
  if (ib.length > 0) inv.push(`${intervalSeats(obs, ib)}比較可疑`);
  if (inv.length > 0) parts.push(`不管走哪條路都成立的（不變量）：${inv.join('、')}`);
  if (pick && team) {
    const left = [...new Set((opts.left ?? []).filter((x) => x))];
    const props = (['low', 'high'] as const).map((s, j) => (pick.proposals[j] ? `${intervalSideText(obs, g, s)}這條路${opts.left?.[j] ? `挑的是${intervalSeats(obs, pick.proposals[j]!.team)}（${opts.left[j]}）` : `${opts.cleanest?.[j] === false ? '挑的是' : '最好的是'}${intervalSeats(obs, pick.proposals[j]!.team)}`}` : '')).filter((x) => x.length > 0);
    if (pick.because === 'same') parts.push(`兩條路都挑${intervalSeats(obs, pick.proposals[pick.side === 'low' ? 0 : 1]!.team)}${left.length > 0 ? `（${left.join('；')}）` : ''}`);
    else parts.push(`兩條路各自的隊（${inv.length > 0 ? '守住不變量、' : ''}不把兩條路的人湊成一隊）：${props.join('；')}`);
    const sideTxt = intervalSideText(obs, g, pick.side);
    const w = pick.side === 'low' ? P.low.weight : P.high.weight;
    // S7 照實說（#618 第二位審查）：`opts.once` = 同一份讀法、每個動作只算一次時「多壞」那條路的份量。走的那條路要靠重複讀同一個動作才夠重時，
    // 不說「比較可能」，照實寫份量有一部分來自哪裡（不寫機率）。
    const once = opts.once === null || opts.once === undefined ? null : pick.side === 'high' ? opts.once : 1 - opts.once;
    const dupTxt = '（同一個公開動作被當成好幾種讀法、各算了一次）';
    const likelyTxt = once !== null && once < 0.5
      ? `${sideTxt}這條路比較重，但有一部分份量是同一個動作被讀了好幾次${dupTxt}；每個動作只算一次時，另一條路${1 - once >= INTERVAL_PATH ? '反而比較重' : '還稍微重一點'}`
      : once !== null && w >= INTERVAL_PATH && once < INTERVAL_PATH
        ? `${sideTxt}這條路比較重，但有一部分份量是同一個動作被讀了好幾次${dupTxt}；每個動作只算一次時，兩條路差不多可能`
        : w >= INTERVAL_PATH ? `${sideTxt}這條路比較可能` : `兩條路差不多可能，${sideTxt}這條路稍微重一點`;
    const flipHead = pick.because === 'even' ? '兩條路差不多可能' : pick.because === 'late' ? `${intervalLateText(obs)}，不管哪條路比較可能` : pick.because === 'far' ? `${intervalSideText(obs, g, pick.side === 'low' ? 'high' : 'low')}這條路比較可能，但那條路的隊也不穩` : '';
    if (flipHead) parts.push(`${flipHead}：${intervalSeats(obs, (pick.from ?? pick.pick).team)}兩條路合起來看比較穩`);
    else if (pick.because !== 'same') parts.push(`${likelyTxt}，照這條路走`);
    const from = pick.from;
    const head = `派${intervalSeats(obs, from ? from.team : team)}`;
    const tail = !from
      ? ''
      : pick.why === 'robust'
        ? `；不過${intervalSeats(obs, from.team)}在另一條路容易失敗，${intervalSeats(obs, team)}兩條路都還可能乾淨（一個假設錯了還可能對），整體也差不多，所以改派${intervalSeats(obs, team)}`
        : pick.why === 'spectrum'
          ? `；${intervalSeats(obs, team)}差不多安全，照光譜用比較好的人，所以改派${intervalSeats(obs, team)}`
          : `；${intervalSeats(obs, team)}差不多安全，公開紀錄比較支持（別的忠臣讀得懂），所以改派${intervalSeats(obs, team)}`;
    parts.push(`${head}${tail}`);
  }
  return parts.join('。');
}
