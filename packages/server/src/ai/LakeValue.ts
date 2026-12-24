/**
 * 好人的湖：湖「答案會改變下一隊」的人（`AgentTuning.lakeValue`，預設 3）。
 *
 * 百科〈湖中女神〉（wiki-147）十～十四、〈尾家〉（wiki-206）2-5 之後的湖中推理表：
 *  1. 湖是為了下一隊。先想「他是好人，下一局最穩的是哪一隊；他是壞人，又是哪一隊」，知道答案之後下一隊變穩最多的人先湖。
 *     沒人會派的人、自己已經當成紅的人，湖了什麼都不會改變。
 *  2. 湖到好人，下一湖才在好人手上：紅方還沒兩勝、之後還有湖的時候，把「下一湖的用處 × 他是好人的機率」加進來；差不多有用時也先湖比較像好人的。
 *     **紅方已兩勝、最後一湖：這兩件事都不算**（站長 10/13「兩紅時湖中不一定要湖好人」；11/12 更正：權重 0，也不用好壞排同分）。
 *     差不多有用時先湖前面的隊長比較常派的人（11/12 的同分順序；wiki-207「下一局組合的核心人選」）。
 *  3. 再一樣 → 湖答案還說出最多別人好壞的（「湖原組合的資訊多很多」）→ 前面的隊長比較常派的 → 紀錄裡比較早被派的；
 *     紀錄全都一樣才照下一局的尾家、隊長順序。不照座位號碼（站長 11/10「湖誰跟座位相鄰無關」）。
 *  4. 派西（wiki-147 十六）：差不多有用時先湖不是拇指的人——湖拇指說好，刺殺時會被讀成梅林。
 *     真的要湖拇指、兩根都能湖時，湖哪一根都會知道兩根，只湖比較像梅林的那根，不把下一湖交給莫甘娜。
 *     **派西預設不走這裡**（位元 4 關）：真人重播變差，wiki-176 範例一的鐵咬失敗也湖不到 3／5（docs/ai/wiki_coverage/batches.md 有反例）。
 *  5. 派完自己拿湖的尾家（強制局，2-5 的 0 家）：派隊和湖是同一個決定（`lakePlanTeam`）。
 *
 * 怎麼算：和派隊、投票同一份後驗（`bayesWorlds`，下一局第一次提議的局面）。下一隊照全場看得到的挑（坐在這個位置的忠臣），
 * 派西評那一隊時多用一件事：兩根拇指恰好一紅。梅林照忠臣的算法挑，看得到的紅由呼叫端先拿掉。紅方假裝成好人湖（`publicLoyalView`）不走這裡。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { missionLikelihood } from './GoodLakeInfo';
import { currentLakeHolder, lakeAfterThisRound } from './BlueRound47';
import { ironTeamBreach } from './IronGate';
import { ironViewNow } from './IronRead';
import { provenRedBar } from './ProvenRed';
import { noTwoFailTeamTargets } from './LakeTwoFail';
import { leadSwapGuard } from './Round53';

export const LAKE_PICK = 1;
export const LAKE_PLAN = 2;
/** 手上有拇指的人（派西）也照這裡；預設關。 */
export const LAKE_THUMBS = 4;

/** 差不到一個百分點，算差不多（湖誰、為了湖換隊都用這條）。 */
export const LAKE_SAME = 0.01;
/** 紅的機率差不到這麼多，算一樣像好人。 */
const LOOK_SAME = 0.05;
/** 為了湖換隊時一次最多比幾隊（最乾淨的先）。 */
const LAKE_PLAN_TEAMS = 24;

/** 開關有開，而且是好人自己在決定（紅方假裝成忠臣的視角不算）。手上有拇指時要再開位元 4：看拇指、不看角色名（INV-PL2）。 */
export function lakeValueOn(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, bit: number): boolean {
  const need = (obs.knownWizards ?? []).length > 0 ? bit | LAKE_THUMBS : bit;
  return (Math.round(tuning.lakeValue ?? 0) & need) === need && (obs.seatTeam ?? obs.myTeam) === 'good' && obs.publicLoyalView !== true && obs.redLoyalView !== true;
}

/** 每一種紅方組合（座位位元）的份量。 */
type Picture = Float64Array;
/** `seen` = 全場看得到的（坐在這個位置的忠臣）；`own` = 自己的（派西多知道兩根拇指恰好一紅）。 */
interface Pictures { seen: Picture; own: Picture }

const popcount = (m: number): number => { let c = 0; for (let x = m; x; x &= x - 1) c++; return c; };

const teamCache = new Map<string, number[]>();
function teamsOf(n: number, size: number): readonly number[] {
  const key = `${n}|${size}`;
  let list = teamCache.get(key);
  if (!list) {
    list = [];
    for (let m = 0; m < 1 << n; m++) if (popcount(m) === size) list.push(m);
    teamCache.set(key, list);
  }
  return list;
}

/** 下一局第一次提議的局面：和下一任隊長派隊時讀的是同一份後驗。 */
function nextRoundView(obs: PlayerObservation): PlayerObservation {
  const ids = obs.allPlayerIds;
  const went = [...obs.voteHistory].reverse().find((v) => v.approved);
  const lead = went ? ids.indexOf(went.leader) : -1;
  return { ...obs, currentRound: obs.questResults.length + 1, failCount: 0, proposedTeam: [], currentLeader: lead < 0 ? obs.currentLeader : ids[(lead + 1) % ids.length], gamePhase: 'team_select', atLake: undefined };
}

function pictureOf(tuning: Readonly<Partial<AgentTuning>>, view: PlayerObservation): Picture | null {
  const { worlds, wts, bitOf } = bayesWorlds(view, bayesOptionsOf(tuning));
  if (worlds.length === 0) return null;
  const pos = view.allPlayerIds.map((id) => bitOf(id));
  const out = new Float64Array(1 << pos.length);
  worlds.forEach((w, k) => { let m = 0; pos.forEach((b, i) => { if (w & b) m |= 1 << i; }); out[m] += wts[k]; });
  return out;
}

function pictures(tuning: Readonly<Partial<AgentTuning>>, view: PlayerObservation): Pictures | null {
  // `goLikeOwnViewFc: 4`＝不加自己的先驗（`ownView`：照名字雜湊、開局時抽亂數）——湖誰不能看名字，也不能多抽亂數。
  const bare = { ...view, knownEvils: [], allEvilIds: undefined, allEvilRoles: undefined, goLikeOwnViewFc: 4 } satisfies PlayerObservation;
  const seen = pictureOf(tuning, { ...bare, myRole: 'loyal', knownWizards: undefined });
  // 看的是「手上有沒有兩根拇指」，不是角色名：帶著同樣兩根拇指的忠臣要湖同一個人（INV-PL2）。
  const own = (view.knownWizards ?? []).length === 2 ? pictureOf(tuning, { ...bare, myRole: 'percival' }) : seen;
  return seen && own ? { seen, own } : null;
}

const total = (p: Picture): number => { let s = 0; for (const x of p) s += x; return s; };

/** 知道 `bit` 那個人是紅（`red`）或是藍之後的兩份；自己眼裡不可能 = null。 */
function given({ seen, own }: Pictures, bit: number, red: boolean): Pictures | null {
  const keep = (p: Picture): Picture => p.map((x, m) => (((m & bit) !== 0) === red ? x : 0));
  const o = keep(own);
  if (!(total(o) > 1e-9 * total(own))) return null;
  const s = seen === own ? o : keep(seen);
  return { own: o, seen: total(s) > 0 ? s : o };
}

/** 一隊「紅不到 `need` 個」的機率（子集和一次算完，每一隊直接查）。 */
function chanceOf(p: Picture, n: number): (team: number, need: number) => number {
  const f = Float64Array.from(p);
  for (let b = 0; b < n; b++) { const x = 1 << b; for (let m = 0; m < f.length; m++) if (m & x) f[m] += f[m ^ x]; }
  const full = f.length - 1;
  const all = f[full];
  return (team, need) => {
    if (!(all > 0)) return 0;
    const rest = full & ~team;
    if (need <= 1) return f[rest] / all;
    let one = 0;
    let size = 0;
    for (let b = 0; b < n; b++) if (team & (1 << b)) { one += f[rest | (1 << b)]; size++; }
    return (one - (size - 1) * f[rest]) / all;
  };
}

/** 下一局：幾個人、幾張失敗才算輸、打完之後還有沒有湖。 */
interface NextRound { size: number; need: number; lakeAgain: boolean }
/** 下一局最穩的隊（座位位元）、自己眼裡它會過的機率。 */
export interface NextTeam { team: number; chance: number }

/** 全場眼裡最穩的隊；一樣穩時挑自己眼裡比較好的；再一樣，人離下一局第一個隊長（位置 `first`）近的（只影響理由說哪一隊，不照座位號碼）。 */
function nextTeam({ seen, own }: Pictures, n: number, { size, need }: NextRound, first: number): NextTeam {
  const full = (1 << n) - 1;
  const from = (m: number): number => ((m >> first) | (m << (n - first))) & full;
  const cs = chanceOf(seen, n);
  const co = seen === own ? cs : chanceOf(own, n);
  let best = { team: 0, seen: -1, chance: -1 };
  for (const team of teamsOf(n, size)) {
    const x = cs(team, need);
    if (x < best.seen - 1e-12) continue;
    const chance = co === cs ? x : co(team, need);
    if (x > best.seen + 1e-12 || chance > best.chance + 1e-12 || (chance > best.chance - 1e-12 && from(team) < from(best.team))) best = { team, seen: Math.max(x, best.seen), chance };
  }
  return { team: best.team, chance: best.chance };
}

/** `skip` 以外每個人好壞的不確定加起來（位元）。 */
function unsure(p: Picture, n: number, skip: number): number {
  const all = total(p);
  let sum = 0;
  for (let b = 0; b < n; b++) {
    if (b === skip) continue;
    let red = 0;
    for (let m = 0; m < p.length; m++) if (m & (1 << b)) red += p[m];
    const q = red / all;
    if (q > 1e-12 && q < 1 - 1e-12) sum -= q * Math.log2(q) + (1 - q) * Math.log2(1 - q);
  }
  return sum;
}

export interface LakeSeat {
  id: string;
  /** 自己讀他是紅的機率。 */
  pRed: number;
  /** 知道他是好是壞，下一隊會過的機率多多少。 */
  gain: number;
  /** `gain` 加上「下一湖在好人手上」。 */
  score: number;
  /** 他的答案還說出多少別人的好壞。 */
  tells: number;
  /** 他是好人、是壞人時，下一局最穩的隊（自己眼裡不可能 = null）。 */
  ifGood: NextTeam | null;
  ifBad: NextTeam | null;
}

/** 湖每一個人選的用處。`score`：藍、紅方已經拿了幾局。 */
function lakeSeats(pic: Pictures, ids: readonly string[], candidates: readonly string[], next: NextRound, first: number, wins: number, fails: number): { trust: boolean; seats: LakeSeat[]; now: NextTeam } {
  const n = ids.length;
  const all = total(pic.own);
  const now = nextTeam(pic, n, next, first);
  const raw = candidates.map((id) => {
    const at = ids.indexOf(id);
    const [good, bad] = [given(pic, 1 << at, false), given(pic, 1 << at, true)];
    const pRed = bad ? total(bad.own) / all : 0;
    const ifGood = good && nextTeam(good, n, next, first);
    const ifBad = bad && nextTeam(bad, n, next, first);
    return {
      id, pRed, ifGood, ifBad,
      gain: (1 - pRed) * (ifGood?.chance ?? 0) + pRed * (ifBad?.chance ?? 0) - now.chance,
      tells: unsure(pic.own, n, at) - (good ? (1 - pRed) * unsure(good.own, n, at) : 0) - (bad ? pRed * unsure(bad.own, n, at) : 0),
    };
  });
  // 下一湖：下一局打完遊戲還沒結束的機率 × 這一湖最多能有的用處。紅方已兩勝、最後一湖 = 0（站長 10/13、11/12）。
  const trust = next.lakeAgain && fails < 2;
  const again = trust ? (wins < 2 ? now.chance : 0) + 1 - now.chance : 0;
  const top = Math.max(0, ...raw.map((s) => s.gain));
  return { now, trust, seats: raw.map((s) => ({ ...s, score: s.gain + again * (1 - s.pRed) * top })) };
}

/** 第 `round` 局的人數（房間自己的設定優先）和失敗張數；打完之後還有湖 = 後面還有一局。 */
function roundOf(obs: PlayerObservation, round: number): NextRound | null {
  const cfg = AVALON_CONFIG[obs.playerCount];
  const size = obs.questTeamSizes?.[round - 1] ?? cfg?.questTeams[round - 1];
  return cfg && size ? { size, need: cfg.questFailsRequired[round - 1] ?? 1, lakeAgain: round < cfg.questTeams.length } : null;
}

/** 湖誰，和「差不多有用、但沒湖他」的人各輸在哪一條（理由照這個說，不另外算一次）。 */
export interface LakeRank {
  pick: LakeSeat;
  /** 差不多有用時先看誰像好人；紅方已兩勝、最後一湖 = false：不看好壞，先看誰被前面的隊長派得多。 */
  looks: boolean;
  /** 派西：差不多有用、但有別人可以湖，先不湖的拇指。 */
  thumbs: LakeSeat[];
  /** 差不多有用，但比較不像好人（`looks`）／前面的隊長比較少派他（不看好壞時）。 */
  less: LakeSeat[];
  /** 上一條一樣，但他的答案說出比較少別人的事。 */
  quiet: LakeSeat[];
  /** 他的答案能說的也一樣多，只差在被別人派過幾次、誰先被派、下一局誰先當隊長。 */
  twins: LakeSeat[];
  /** 和 `twins` 分出先後靠的是哪一件事，一件事一組（每一家可能不一樣）。 */
  ties: { by: 'picked' | 'early' | 'turn'; seats: LakeSeat[] }[];
  /** 派西：兩根拇指都能湖時，比較像莫甘娜、先拿掉的那根。 */
  off: LakeSeat | null;
}

/** 被別人派過幾次、第一次被派是第幾次提議（沒有 = 很大）：同分時的公開紀錄順序（第 41 回合；站長 11/11「不用亂數、不用座位號碼」）。 */
function pickedBy(obs: PlayerObservation, id: string): [times: number, at: number] {
  const on = obs.voteHistory.flatMap((v, k) => (v.team.includes(id) ? [{ k, other: v.leader !== id }] : []));
  return [on.filter((x) => x.other).length, on[0]?.k ?? Number.MAX_SAFE_INTEGER];
}

/** 有用 → （派西）不是拇指 → 像好人（`looks`；不看好壞時：被別人派過最多次）→ 說出最多別人的好壞 → 被別人派過最多次 → 最早被派 → 下一局的尾家、隊長順序。 */
export function bestSeat(seats: readonly LakeSeat[], obs: PlayerObservation, first: number, looks: boolean): LakeRank {
  const ids = obs.allPlayerIds;
  const turn = (id: string): number => { const k = (ids.indexOf(id) - first + ids.length) % ids.length; return k === 4 ? -1 : k; };
  const isThumb = (s: LakeSeat): boolean => obs.knownWizards?.includes(s.id) ?? false;
  const [a, b] = seats.filter(isThumb).sort((x, y) => x.pRed - y.pRed);
  const off = b && b.pRed > a.pRed + 1e-9 ? b : null;
  const pool = seats.filter((s) => s !== off);
  const top = Math.max(...pool.map((s) => s.score));
  const close = pool.filter((s) => s.score >= top - LAKE_SAME);
  const others = close.filter((s) => !isThumb(s));
  const near = others.length > 0 ? others : close;
  const shown = new Map(near.map((s) => [s.id, pickedBy(obs, s.id)]));
  const times = (s: LakeSeat): number => shown.get(s.id)![0];
  const at = (s: LakeSeat): number => shown.get(s.id)![1];
  const look = Math.min(...near.map((s) => s.pRed)) + LOOK_SAME;
  const most = Math.max(...near.map(times));
  const like = near.filter((s) => (looks ? s.pRed <= look : times(s) === most));
  const says = Math.max(...like.map((s) => s.tells)) - 1e-9;
  const [pick, ...twins] = like.filter((s) => s.tells >= says).sort((x, y) => times(y) - times(x) || at(x) - at(y) || turn(x.id) - turn(y.id));
  const byOf = (s: LakeSeat): 'picked' | 'early' | 'turn' => (times(pick) > times(s) ? 'picked' : at(pick) < at(s) ? 'early' : 'turn');
  const ties = (['picked', 'early', 'turn'] as const).map((by) => ({ by, seats: twins.filter((s) => byOf(s) === by) })).filter((t) => t.seats.length > 0);
  return { pick, looks, ties, thumbs: close.filter((s) => !near.includes(s)), less: near.filter((s) => !like.includes(s)), quiet: like.filter((s) => s.tells < says), twins, off };
}

/** 一隊（座位位元）→ 座位。 */
export const teamIdsOf = (ids: readonly string[], team: number): string[] => ids.filter((_, i) => (team & (1 << i)) !== 0);

export interface LakeChoice extends LakeRank {
  seats: LakeSeat[];
  now: NextTeam;
  /** 下一局的尾家。 */
  tail: string;
}

/** 位元 1：持湖者在 `candidates` 裡湖誰；沒有一種紅方組合說得通時 = null（照舊的規則）。 */
export function lakeValueChoice(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, candidates: readonly string[]): LakeChoice | null {
  const ids = obs.allPlayerIds;
  const view = nextRoundView({ ...obs, seatTeam: 'good' });
  const first = Math.max(0, ids.indexOf(view.currentLeader));
  const next = roundOf(obs, view.currentRound);
  const pic = candidates.length > 0 && next ? pictures(tuning, view) : null;
  if (!pic || !next) return null;
  const won = obs.questResults.filter((r) => r === 'success').length;
  const { trust, ...r } = lakeSeats(pic, ids, candidates, next, first, won, obs.questResults.length - won);
  return { ...r, ...bestSeat(r.seats, obs, first, trust), tail: ids[(first + 4) % ids.length] };
}

/**
 * 派這一隊之後的打算：每一種失敗張數會發生的機率、那時湖誰、湖完下一隊會過的機率（這局打完就贏 = 1、就輸 = 0）。
 * 「下一湖在好人手上」只在同一個局面裡挑人時算；不同結果、不同隊之間不能加，否則湖之前越亂的隊分數越高。
 */
export interface LakePlan {
  team: readonly string[];
  after: { fails: number; p: number; pick: LakeSeat | null; value: number }[];
  value: number;
}
export interface LakePlanner {
  /** 這一隊會成功的機率：自己眼裡、全場眼裡。 */
  own(team: readonly string[]): number;
  seen(team: readonly string[]): number;
  plan(team: readonly string[]): LakePlan;
}

/** 派完自己拿湖的隊長：每一隊出去之後，照失敗張數各湖誰。 */
export function lakePlanner(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): LakePlanner | null {
  const ids = obs.allPlayerIds;
  const n = ids.length;
  const round = obs.currentRound;
  const [here, next] = [roundOf(obs, round), roundOf(obs, round + 1)];
  const pic = here && next ? pictures(tuning, { ...obs, seatTeam: 'good' }) : null;
  if (!pic || !here || !next) return null;
  const first = (ids.indexOf(obs.myPlayerId) + 1) % n;
  const wins = obs.questResults.filter((r) => r === 'success').length;
  const lost = obs.questResults.length - wins;
  const used = new Set([obs.myPlayerId, ...(obs.lakeHistory ?? []).flatMap((l) => [l.holderId, l.targetId])]);
  const free = ids.filter((id) => !used.has(id));
  const all = total(pic.own);
  const maskOf = (team: readonly string[]): number => team.reduce((m, id) => m | (1 << ids.indexOf(id)), 0);
  const co = chanceOf(pic.own, n);
  const cs = pic.seen === pic.own ? co : chanceOf(pic.seen, n);
  const plan = (team: readonly string[]): LakePlan => {
    const mask = maskOf(team);
    const after: LakePlan['after'] = [];
    for (let f = 0; f <= team.length; f++) {
      const then = (p: Picture): Picture => p.map((x, m) => (x > 0 ? x * missionLikelihood(round, popcount(m & mask), f) : 0));
      const own = then(pic.own);
      const p = total(own) / all;
      if (!(p > 1e-6)) continue;
      const won = f < here.need;
      const [w, x] = [wins + (won ? 1 : 0), lost + (won ? 0 : 1)];
      if (w >= 3 || x >= 3) { after.push({ fails: f, p, pick: null, value: w >= 3 ? 1 : 0 }); continue; }
      const quest = { round, team: [...team], result: won ? 'success' : 'fail', failCount: f } as PlayerObservation['questHistory'][number];
      const cands = noTwoFailTeamTargets({ ...obs, questHistory: [...(obs.questHistory ?? []), quest] }, free, tuning.lakeNoTwoFailTeam ?? 0);
      const seen = pic.seen === pic.own ? own : then(pic.seen);
      const r = lakeSeats({ seen: total(seen) > 0 ? seen : own, own }, ids, cands, next, first, w, x);
      const pick = r.seats.length > 0 ? bestSeat(r.seats, obs, first, r.trust).pick : null;
      after.push({ fails: f, p, pick, value: r.now.chance + (pick?.gain ?? 0) });
    }
    return { team, after, value: after.reduce((s, a) => s + a.p * a.value, 0) };
  };
  return { own: (team) => co(maskOf(team), here.need), seen: (team) => cs(maskOf(team), here.need), plan };
}

/**
 * 位元 2：派完自己拿湖的尾家（忠臣、派西），連湖一起想。隊伍本身會不會過先看：只在和原本的隊差不多穩（自己和全場眼裡都差不到 `LAKE_SAME`）
 * 的隊裡，換成湖完之後下一局最會過的那一隊。鐵邏輯、確定的紅照擋；一般換隊要守的也都守（`leadSwapGuard`：五格的組成、自己湖過說過的話、
 * 派隊閘門、自己的票、照派的規則）；派西不為了湖改變拇指的帶法。
 */
export function lakePlanTeam(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  if (action.type !== 'team_select' || !lakePlanNow(tuning, obs)) return action;
  const swap = lakePlanSwap(tuning, obs, action.teamIds);
  return swap ? { ...action, teamIds: [...swap.to.team] } : action;
}

/**
 * 這一手要不要連湖一起想：忠臣、派西派強制局（第 5 次提議，一定出任務），這一局打完湖在他手上。
 * 百科說的是尾家（〈尾家〉藍方 2-5「派隊和湖中要合起來想」）；前 4 次提議還要表決，`seen` 說的是會不會過、不是大家會不會讓它出去，不在這裡。
 */
export function lakePlanNow(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  return lakeValueOn(tuning, obs, LAKE_PLAN) && (obs.myRole === 'loyal' || obs.myRole === 'percival') && obs.gamePhase === 'team_select'
    && obs.failCount >= 4 && obs.currentLeader === obs.myPlayerId && lakeAfterThisRound(obs) && currentLakeHolder(obs) === obs.myPlayerId;
}

/** 為了湖換隊：原本的隊、換成的隊各自的打算；不換 = null。 */
export function lakePlanSwap(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, base: readonly string[]): { from: LakePlan; to: LakePlan } | null {
  const me = obs.myPlayerId;
  const p = base.includes(me) ? lakePlanner(tuning, obs) : null;
  if (!p) return null;
  const thumbs = obs.knownWizards ?? [];
  const bar = new Set(provenRedBar(tuning, obs));
  const fixed = [me, ...base.filter((id) => thumbs.includes(id))];
  // 從自己的下一家開始數：一樣好的隊照離隊長的遠近，不照座位號碼。
  const at = obs.allPlayerIds.indexOf(me);
  const others = [...obs.allPlayerIds.slice(at + 1), ...obs.allPlayerIds.slice(0, at)].filter((id) => !bar.has(id) && !thumbs.includes(id));
  const iron = ironViewNow(obs);
  const guard = leadSwapGuard(tuning, obs, base);
  if (!guard) return null;
  const near: string[][] = [];
  const teams = choose(others, base.length - fixed.length)
    .map((t) => [...fixed, ...t])
    .filter((t) => !t.every((id) => base.includes(id)) && p.own(t) >= p.own(base) - LAKE_SAME && p.seen(t) >= p.seen(base) - LAKE_SAME)
    // 小數最後幾位會跟著座位的排法變：差不到那麼多算一樣，留著上面的順序。
    .map((t) => ({ t, p: Math.round(p.own(t) * 1e9) }))
    .sort((x, y) => y.p - x.p);
  for (const { t } of teams) {
    if (near.length === LAKE_PLAN_TEAMS) break;
    if (guard.allowed(t) && ironTeamBreach(obs, t, iron).length === 0 && guard.fits(t)) near.push(t);
  }
  if (near.length === 0) return null;
  const to = near.map((t) => p.plan(t)).reduce((b, x) => (x.value > b.value + 1e-12 ? x : b));
  const from = p.plan(base);
  return to.value > from.value + LAKE_SAME ? { from, to } : null;
}

function choose(items: readonly string[], k: number): string[][] {
  if (k <= 0) return k === 0 ? [[]] : [];
  return items.flatMap((x, i) => choose(items.slice(i + 1), k - 1).map((c) => [x, ...c]));
}
