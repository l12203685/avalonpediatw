/**
 * 好人的湖：湖「答案會改變下一隊」的人（`AgentTuning.lakeValue`，預設 3）。
 *
 * 百科〈湖中女神〉（wiki-147）十～十四、〈尾家〉（wiki-206）2-5 之後的湖中推理表：
 *  - 湖是為了下一隊。先想「他是好人，下一局派哪一隊；他是壞人，下一局派哪一隊」，勝算差最多的人先湖。
 *    沒人會派的人、自己已經當成紅的人，湖了什麼都不會改變。第一湖湖原組合、湖重疊的人、紅方兩勝時定核心位或尾家，都是同一條算出來的。
 *  - 差不多有用時湖比較像好人的（下一湖在他手上）；再一樣，照下一局的尾家、隊長順序，不照座位號碼（站長 11/10「湖誰跟座位相鄰無關」）。
 *  - 派完自己拿湖的隊長（2-5 的 0 家）：派隊和湖是同一個決定（`lakePlanTeam`）。
 *
 * 怎麼算：拿派隊、投票用的同一份後驗（`bayesWorlds`）看下一局第一次提議。
 *  - 每一任隊長派「全場眼裡勝算最高、有他自己」的隊；前四任的隊不一定會過（`LAKE_PASS`），都沒過就是尾家的隊。再後面的局取勝算最高的隊。
 *  - 每一局的勝算合成藍方拿到三勝的機率。湖一個人的價值 = 知道答案之後的機率（好、壞照自己讀的機率平均）− 現在的機率，
 *    再加上下一湖：他是好人時，下一湖還在好人手上。
 *  - 派隊照全場看得到的（坐在這個位置的忠臣）；派西評勝算時多用一件事：兩根拇指恰好一紅。
 *  - 梅林照忠臣的算法挑，看得到的紅由呼叫端先拿掉。紅方假裝成好人湖（`publicLoyalView`）不走這裡。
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

export const LAKE_PICK = 1;
export const LAKE_PLAN = 2;

/** 前四次提議裡，比「等到尾家」好的隊真的會過的比例。 */
const LAKE_PASS = 0.3;
/** TEMP（探針用，定案後拿掉）。 */
export const LAKE_PRM = { pass: LAKE_PASS, next: false, chain: 1 };
/** 勝算差在這以內算一樣有用。 */
export const LAKE_SAME = 0.002;
/** 派隊時：自己和全場眼裡都不比原本的隊髒超過這麼多，才能為了湖換隊。 */
export const LAKE_PLAN_EPS = 0.01;
/** 一次最多比幾隊（最乾淨的先）。 */
const LAKE_PLAN_TEAMS = 24;

/** 開關有開，而且是好人自己在決定（紅方假裝成忠臣的視角不算）。 */
export function lakeValueOn(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, bit: number): boolean {
  return (Math.round(tuning.lakeValue ?? 0) & bit) !== 0 && (obs.seatTeam ?? obs.myTeam) === 'good' && obs.publicLoyalView !== true && obs.redLoyalView !== true;
}

/** 每一種紅方組合（座位位元）的份量。 */
type Picture = Float64Array;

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
  return { ...obs, currentRound: obs.questResults.length + 1, failCount: 0, proposedTeam: [], currentLeader: lead < 0 ? obs.currentLeader : ids[(lead + 1) % ids.length], gamePhase: 'team_select' };
}

function pictureOf(tuning: Readonly<Partial<AgentTuning>>, view: PlayerObservation): Picture | null {
  const { worlds, wts, bitOf } = bayesWorlds(view, bayesOptionsOf(tuning));
  if (worlds.length === 0) return null;
  const pos = view.allPlayerIds.map((id) => bitOf(id));
  const out = new Float64Array(1 << pos.length);
  worlds.forEach((w, k) => { let m = 0; pos.forEach((b, i) => { if (w & b) m |= 1 << i; }); out[m] += wts[k]; });
  return out;
}

/** 兩份後驗：全場看得到的（坐在這個位置的忠臣）、自己的（派西多知道兩根拇指恰好一紅）。 */
function pictures(tuning: Readonly<Partial<AgentTuning>>, view: PlayerObservation): { seen: Picture; own: Picture } | null {
  const seen = pictureOf(tuning, { ...view, myRole: 'loyal', knownEvils: [], knownWizards: undefined, allEvilIds: undefined });
  // 看的是「手上有沒有兩根拇指」，不是角色名：帶著同樣兩根拇指的忠臣要湖同一個人（INV-PL2）。
  const own = (view.knownWizards ?? []).length === 2 ? pictureOf(tuning, { ...view, myRole: 'percival' }) : seen;
  return seen && own ? { seen, own } : null;
}

const total = (p: Picture): number => { let s = 0; for (const x of p) s += x; return s; };
/** 只留下 `bit` 是紅（`red`）或是藍的組合。 */
const given = (p: Picture, bit: number, red: boolean): Picture => p.map((x, m) => (((m & bit) !== 0) === red ? x : 0));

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

interface RoundPlan { size: number; need: number; leaders: readonly number[] }

/** 往後的打算：每一局的勝算（第一個是下一局）、下一局的隊、藍方拿到三勝的機率。 */
export interface Prospect { rounds: number[]; team: number; value: number }

function threeBlue(rounds: readonly number[], wins: number, fails: number, at = 0): number {
  if (wins >= 3) return 1;
  if (fails >= 3 || at >= rounds.length) return 0;
  return rounds[at] * threeBlue(rounds, wins + 1, fails, at + 1) + (1 - rounds[at]) * threeBlue(rounds, wins, fails + 1, at + 1);
}

interface Score { wins: number; fails: number }

function prospect(seen: Picture, own: Picture, n: number, plans: readonly RoundPlan[], at: Score): Prospect {
  const cs = chanceOf(seen, n);
  const co = seen === own ? cs : chanceOf(own, n);
  /** 全場眼裡勝算最高的隊（要帶 `must`）；一樣高時挑自己眼裡比較好的。 */
  const best = (pl: RoundPlan, must: number): { team: number; seen: number; own: number } => {
    let b = { team: 0, seen: -1, own: -1 };
    for (const team of teamsOf(n, pl.size)) {
      if ((team & must) !== must) continue;
      const x = cs(team, pl.need);
      if (x < b.seen - 1e-12) continue;
      const y = co === cs ? x : co(team, pl.need);
      if (x > b.seen + 1e-12 || y > b.own + 1e-12) b = { team, seen: x, own: y };
    }
    return b;
  };
  let team = 0;
  const rounds = plans.map((pl, j) => {
    if (j > 0 || pl.leaders.length === 0) { const b = best(pl, 0); if (j === 0) team = b.team; return b.own; }
    const line = pl.leaders.map((l) => best(pl, 1 << l));
    team = line.reduce((b, q) => (q.seen > b.seen + 1e-12 ? q : b)).team;
    // 從尾家往前：等下去越差，前面的好隊越會過（尾家是紅就一定要在他之前出去；尾家是好人就可以留給他）。
    let hope = line[line.length - 1];
    for (let k = line.length - 2; k >= 0; k--) {
      const q = line[k];
      if (q.seen <= hope.seen + 1e-12) continue;
      const pass = LAKE_PRM.pass < 0 ? 1 - hope.seen / q.seen : LAKE_PRM.pass;
      hope = { team: q.team, seen: hope.seen + pass * (q.seen - hope.seen), own: hope.own + pass * (q.own - hope.own) };
    }
    return hope.own;
  });
  return { rounds, team, value: LAKE_PRM.next ? rounds[0] : threeBlue(rounds, at.wins, at.fails) };
}

export interface LakeSeat {
  id: string;
  /** 自己讀他是紅的機率。 */
  pRed: number;
  /** 知道他是好是壞，往後的勝算多多少。 */
  gain: number;
  /** `gain` 加上「下一湖在好人手上」。 */
  score: number;
  ifGood: Prospect | null;
  ifBad: Prospect | null;
}

/** 湖每一個人選的價值。 */
function lakeSeats(pic: { seen: Picture; own: Picture }, ids: readonly string[], candidates: readonly string[], plans: readonly RoundPlan[], at: Score): { seats: LakeSeat[]; now: Prospect } {
  const n = ids.length;
  const { seen, own } = pic;
  const all = total(own);
  const now = prospect(seen, own, n, plans, at);
  const look = (bit: number, red: boolean, o: Picture, p: number): Prospect | null => {
    if (!(p > 1e-9)) return null;
    const s = seen === own ? o : given(seen, bit, red);
    return prospect(total(s) > 0 ? s : o, o, n, plans, at);
  };
  const raw = candidates.map((id) => {
    const bit = 1 << ids.indexOf(id);
    const bad = given(own, bit, true);
    const pRed = total(bad) / all;
    const ifGood = look(bit, false, given(own, bit, false), 1 - pRed);
    const ifBad = look(bit, true, bad, pRed);
    return { id, pRed, ifGood, ifBad, gain: (1 - pRed) * (ifGood?.value ?? 0) + pRed * (ifBad?.value ?? 0) - now.value };
  });
  // 下一湖：下一局之後還有湖（還剩兩局以上），而且那時遊戲還沒結束。
  const p = now.rounds[0];
  const goesOn = plans.length >= 2 ? (at.wins + 1 < 3 ? p : 0) + (at.fails + 1 < 3 ? 1 - p : 0) : 0;
  const top = Math.max(0, ...raw.map((c) => c.gain));
  return { now, seats: raw.map((c) => ({ ...c, score: c.gain + LAKE_PRM.chain * goesOn * (1 - c.pRed) * top })) };
}

function plansFrom(obs: PlayerObservation, done: number, first: number): RoundPlan[] {
  const cfg = AVALON_CONFIG[obs.playerCount];
  const n = obs.allPlayerIds.length;
  return (cfg?.questTeams ?? []).slice(done).map((size, j) => ({ size, need: cfg.questFailsRequired[done + j] ?? 1, leaders: j === 0 && first >= 0 ? [0, 1, 2, 3, 4].map((k) => (first + k) % n) : [] }));
}
const scoreOf = (obs: PlayerObservation): Score => ({ wins: obs.questResults.filter((r) => r === 'success').length, fails: obs.questResults.filter((r) => r === 'fail').length });

/** 先比有用，差不多時比誰像好人，再一樣照 `turn`（下一局的尾家、隊長順序）。回傳第一名和跟他一樣有用的人。 */
function bestSeat(seats: readonly LakeSeat[], turn: (id: string) => number): { pick: LakeSeat; same: LakeSeat[] } {
  const top = Math.max(...seats.map((s) => s.score));
  const near = seats.filter((s) => s.score >= top - LAKE_SAME).sort((x, y) => (Math.abs(x.pRed - y.pRed) > 1e-9 ? x.pRed - y.pRed : turn(x.id) - turn(y.id)));
  return { pick: near[0], same: near.slice(1) };
}
/** 一隊（座位位元）→ 座位。 */
export const teamIdsOf = (ids: readonly string[], team: number): string[] => ids.filter((_, i) => (team & (1 << i)) !== 0);

/** 下一局的順序：尾家、第一任到第四任隊長，再來是後面的人。 */
const turnOf = (ids: readonly string[], first: number) => (id: string): number => { const k = (ids.indexOf(id) - first + ids.length) % ids.length; return k === 4 ? -1 : k; };

export interface LakeChoice {
  pick: LakeSeat;
  /** 和他一樣有用、因為比較不像好人或順序比較後面才沒湖的人。 */
  same: LakeSeat[];
  seats: LakeSeat[];
  now: Prospect;
  /** 下一局的尾家。 */
  tail: string;
}

/** 位元 1：持湖者在 `candidates` 裡湖誰；沒有一種紅方組合說得通時 = null（照舊的規則）。 */
export function lakeValueChoice(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, candidates: readonly string[]): LakeChoice | null {
  if (candidates.length === 0) return null;
  const ids = obs.allPlayerIds;
  const view = nextRoundView({ ...obs, seatTeam: 'good' });
  const first = ids.indexOf(view.currentLeader);
  const plans = plansFrom(obs, obs.questResults.length, first);
  const pic = plans.length > 0 ? pictures(tuning, view) : null;
  if (!pic) return null;
  const r = lakeSeats(pic, ids, candidates, plans, scoreOf(obs));
  return { ...r, ...bestSeat(r.seats, turnOf(ids, first)), tail: ids[(first + 4) % ids.length] };
}

/** 派這一隊之後的打算：每一種失敗張數會發生的機率、那時湖誰、往後的勝算。 */
export interface LakePlan {
  team: readonly string[];
  after: { fails: number; p: number; target: string | null; value: number }[];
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
  const pic = pictures(tuning, { ...obs, seatTeam: 'good' });
  if (!pic) return null;
  const round = obs.currentRound;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  const first = (ids.indexOf(obs.myPlayerId) + 1) % n;
  const plans = plansFrom(obs, round, first);
  const at = scoreOf(obs);
  const used = new Set([obs.myPlayerId, ...(obs.lakeHistory ?? []).flatMap((l) => [l.holderId, l.targetId])]);
  const free = ids.filter((id) => !used.has(id));
  const all = total(pic.own);
  const maskOf = (team: readonly string[]): number => team.reduce((m, id) => m | (1 << ids.indexOf(id)), 0);
  const co = chanceOf(pic.own, n);
  const cs = pic.seen === pic.own ? co : chanceOf(pic.seen, n);
  const plan = (team: readonly string[]): LakePlan => {
    const mask = maskOf(team);
    const after: LakePlan['after'] = [];
    for (let f = 0; f < team.length; f++) {
      const then = (p: Picture): Picture => p.map((x, m) => (x > 0 ? x * missionLikelihood(round, popcount(m & mask), f) : 0));
      const own = then(pic.own);
      const p = total(own) / all;
      if (!(p > 1e-6)) continue;
      const won = f < need;
      const s: Score = { wins: at.wins + (won ? 1 : 0), fails: at.fails + (won ? 0 : 1) };
      if (s.wins >= 3 || s.fails >= 3) { after.push({ fails: f, p, target: null, value: s.wins >= 3 ? 1 : 0 }); continue; }
      const quest = { round, team: [...team], result: won ? 'success' : 'fail', failCount: f } as PlayerObservation['questHistory'][number];
      const cands = noTwoFailTeamTargets({ ...obs, questHistory: [...(obs.questHistory ?? []), quest] }, free, tuning.lakeNoTwoFailTeam ?? 0);
      const seen = pic.seen === pic.own ? own : then(pic.seen);
      const r = lakeSeats({ seen: total(seen) > 0 ? seen : own, own }, ids, cands, plans, s);
      const best = r.seats.length > 0 ? bestSeat(r.seats, turnOf(ids, first)).pick : null;
      after.push({ fails: f, p, target: best?.id ?? null, value: r.now.value + (best?.score ?? 0) });
    }
    return { team, after, value: after.reduce((x, a) => x + a.p * a.value, 0) };
  };
  return { own: (team) => co(maskOf(team), need), seen: (team) => cs(maskOf(team), need), plan };
}

/**
 * 位元 2：派完自己拿湖的忠臣、派西隊長，連湖一起想。隊伍本身的勝算先看：只在和原本的隊差不多乾淨（自己和全場眼裡都差不到 `LAKE_PLAN_EPS`）
 * 的隊裡，換成結果出來之後這一湖最有用的那一隊。鐵邏輯、確定的紅照擋；派西不為了湖改變拇指的帶法。
 */
export function lakePlanTeam(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  if (action.type !== 'team_select' || !lakePlanNow(tuning, obs)) return action;
  const swap = lakePlanSwap(tuning, obs, action.teamIds);
  return swap ? { ...action, teamIds: [...swap.to.team] } : action;
}

/** 這一手要不要連湖一起想：忠臣、派西當隊長，這一局打完湖在他手上。 */
export function lakePlanNow(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  return lakeValueOn(tuning, obs, LAKE_PLAN) && (obs.myRole === 'loyal' || obs.myRole === 'percival') && obs.gamePhase === 'team_select'
    && lakeAfterThisRound(obs) && currentLakeHolder(obs) === obs.myPlayerId;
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
  const near = choose(others, base.length - fixed.length)
    .map((t) => [...fixed, ...t])
    .filter((t) => !t.every((id) => base.includes(id)) && p.own(t) >= p.own(base) - LAKE_PLAN_EPS && p.seen(t) >= p.seen(base) - LAKE_PLAN_EPS)
    .sort((x, y) => p.own(y) - p.own(x))
    .slice(0, LAKE_PLAN_TEAMS)
    .filter((t) => ironTeamBreach(obs, t, iron).length === 0);
  if (near.length === 0) return null;
  const to = near.map((t) => p.plan(t)).reduce((b, x) => (x.value > b.value + 1e-12 ? x : b));
  const from = p.plan(base);
  return to.value > from.value + LAKE_SAME ? { from, to } : null;
}

function choose(items: readonly string[], k: number): string[][] {
  if (k <= 0) return k === 0 ? [[]] : [];
  return items.flatMap((x, i) => choose(items.slice(i + 1), k - 1).map((c) => [x, ...c]));
}
