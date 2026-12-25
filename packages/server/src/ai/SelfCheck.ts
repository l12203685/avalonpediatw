/**
 * 派隊送出前，坐到外面再看一次（`AgentTuning.selfCheck`，預設 6 = 只開下面的 0、1；#678）。
 *
 * 好幾支隊差不多穩時，以前挑哪一支看不出道理。百科〈代入場外的旁觀者〉（wiki-27）「派票前，先把自己當成沒有資訊的忠臣，問：場外的人看到這組，
 * 會怎麼解讀？」、wiki-24「回頭檢查是否合理、是否突兀」。這裡是 `HeuristicAgent.act0` 倒數第二步（之後是整隊的下限 `teamFloor`、鐵邏輯關卡）。
 *
 * 只在「差不多穩」的隊裡換（`nearlyEqual`：會過任務的機會不到最穩那隊的九成就不算；紅方已兩勝、強制局要九成五），也不能比原本的隊不穩（第 4 局要兩張失敗：一樣會過時，整隊全好的機會也不能比較低）、讓隊上的紅期望變多，一次只換一個人（自己反對過的隊例外，見 0），所以不會為了好看而變髒，
 * `teamFloor` 也不會把它換回去。依序比，前一項一樣才看下一項；全部一樣就留原本的隊：
 *  0. 自己前後一致（位元 2）：這一局自己在隊上、投過反對的隊，有差不多穩的隊可以換就換（最多換兩個人、可以稍微不穩；紅方已兩勝時不能比較不穩）。
 *     沒有就照送：那一隊明顯最穩時，前後一致不值得多冒險。派過、外白過而且現在也不覺得偏壞的人，加上這一隊要放得下四個壞人（wiki-90、148、206）；
 *     強制局沒有投票，不算外白；後來自己已經看成偏壞的人，那時候說的不再算數（wiki-90：前提被推翻了，靠它排出來的看法也要跟著改）。
 *     好人已兩勝時，不為了前後一致換成又比較不穩、公開紀錄又比較說不通的隊。
 *  1. 好人已兩勝（位元 4）：只看公開紀錄也說得通的隊先（wiki-207 二、三：派「公開推得出來」的隊，不派像照抄梅林的隊）。
 *     其他九個座位各看一次再平均：每個座位都把自己當好人，只坐一個位置看，帶那個人的隊會平白變好。
 * 2～6 是位元 1，預設關：自我對打藍方勝變少、梅林更常被刺（數字和局面見 LOYAL_VIEW.md「送出前坐到外面再看一次」那一節）。
 *  2. 隊上每個人都有公開的理由（wiki-71、56）：我讀起來像好人的隊長帶過（或兩位不偏壞的隊長各自帶過）、上過全藍的任務、可信的湖說是好人、支持過隊上其他人。照抄別人的隊只算原本那一位說的。
 *  3. 看得出我怎麼回應上一支隊（wiki-32）：整隊延伸、換一個人、或上一位隊長明顯偏壞時一個都不留。
 *  4. 旁觀的人（下一位隊長，只看公開紀錄）眼裡比較像壞人的人少（wiki-25、27）。
 *  5. 隊上的紅期望比較少（wiki-12「派紅數期望值最小的隊」）：刺客先刪掉派過紅的隊長，我不被刪掉，梅林就多一個替身。
 *  6. 萬一失敗，分得出我最可能的兩種看法哪一種錯（wiki-90）。
 *
 * 第 2 局要不要拆第 1 局的藍隊（wiki-222「不要永遠三加一」）不在這裡：藍隊三個人比別人乾淨很多，換掉一個就不是差不多穩的隊，在這個範圍裡永遠輪不到拆。
 *
 * 不動的：照派剛成功的隊（站長 11/03，含第 2 局整隊照派第 1 局藍隊）、自己確定全好的隊、1:2 的第 4 局和紅藍紅第 4 局（`r4KeepGuard`）、
 * 派完自己拿湖的尾家（`lakePlanTeam` 已經連湖一起想）、第 1 局前兩次提議（沒有公開紀錄可以比、照真人比例抽）、紅方、10 人以外的局。
 * 第 1、2 局照「怎麼回應上家」（`respondLead`）挑好的隊：換成的隊也要合那幾條，不換回照派。
 * 區間判斷法（`loyalInterval`、`percivalFlowLead` 位元 64）挑好的隊：只換成它自己也會照留的隊，不換回它不派的隊，它挑的隊也不換成比較不穩的。
 * 派西不為了這一步多帶或少帶拇指，也不換成照抄拇指的隊（和挑隊、`teamFloor` 用同一條：`copyOf`）。梅林不走這一步：他派「坐在他位置的忠臣會派的隊」，忠臣改他就跟著改。
 * 不抽亂數；同分照座位相對位置的雜湊（不看名字）。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesRedShare, bayesWorlds } from './belief/BayesBelief';
import { isForcedVoteRecord } from './belief/BeliefOptions';
import { evilCountFor, popcount } from './worlds';
import { lakePlanNow } from './LakeValue';
import { loyalIntervalLeaves, teamsWithMe } from './LoyalInterval';
import { percivalFlowPick, percivalIntervalLeaves } from './PercivalFlowLead';
import { r4KeepGuard, safeChance } from './R4MatchPoint';
import { respondKeeps, respondSet } from './RespondLead';
import { leadSwapGuard } from './Round53';
import { publicView93 } from './Round93';
import { isGoodReuseExact } from './GoodReuseExact';
import { R4_MATCH_POINT_EPS } from './GoodRound5';
import { placeHash, provenBlue, roundStake } from './TeamFloor';

export const SELF_CHECK_RANK = 1;
export const SELF_CHECK_CONSISTENT = 2;
export const SELF_CHECK_BLUE_TWO = 4;

/** 差不多穩：至少有最穩那隊的幾成；紅方已兩勝（輸這一局就結束）要更近。 */
export const NEAR = { usual: 0.9, redTwo: 0.95 } as const;
/** 讀起來偏壞。 */
const LEAN = 0.55;
/** 公開紀錄幾乎一定是紅。 */
const CERTAIN = 0.99;
/** 兩種看法都要有這個份量，才值得拿來比「失敗時分得出哪一種」。 */
const WORLD_MIN = 0.05;
/** 換完隊上的紅期望最多多這麼一點（後驗的雜訊）；強制局派了就出，一點都不能多。 */
const REDS_SLACK = 0.05;
const STEP = { publicClean: 0.05, reds: 0.1 } as const;

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));
const holds = (team: readonly string[], part: readonly string[]): boolean => part.every((id) => team.includes(id));
const count = (obs: PlayerObservation, r: 'success' | 'fail'): number => (obs.questResults ?? []).filter((x) => x === r).length;

/** 這一局「差不多穩」要幾成：紅方已兩勝，或強制局（派了就出，沒有人能擋）要嚴一點。 */
export const nearRatio = (obs: PlayerObservation): number => (count(obs, 'fail') >= 2 || (obs.failCount ?? 0) >= 4 ? NEAR.redTwo : NEAR.usual);

const recordViews = new WeakMap<PlayerObservation, PlayerObservation>();
/** 只照紀錄讀：第 1 局挑隊的後驗帶著每一家自己抽的偏好（`ownView`，不是證據，還看名字），比「差不多穩」、說「讀起來像好人」都不能算進去。 */
export function recordView(obs: PlayerObservation): PlayerObservation {
  if ((obs.currentRound ?? 1) > 1 || (obs.goLikeOwnViewFc ?? 0) >= 4) return obs;
  let v = recordViews.get(obs);
  if (!v) { v = { ...obs, goLikeOwnViewFc: 4 }; recordViews.set(obs, v); }
  return v;
}

/** `teams` 裡差不多穩的隊：會過任務的機會（自己的後驗）至少有最穩那隊的 `nearRatio`。 */
export function nearlyEqual(obs: PlayerObservation, tuning: Readonly<Partial<AgentTuning>>, teams: readonly (readonly string[])[]): string[][] {
  const opts = bayesOptionsOf(tuning);
  const { need } = roundStake(obs);
  const scored = teams.map((t) => ({ t, p: safeChance(recordView(obs), t, need, opts) ?? 0 }));
  const best = Math.max(0, ...scored.map((s) => s.p));
  return scored.filter((s) => s.p >= nearRatio(obs) * best - 1e-12).map((s) => [...s.t]);
}

export type SelfCheckKey = 'ownNo' | 'ownList' | 'publicBlue' | 'reason' | 'relation' | 'outside' | 'reds' | 'apart';

export interface SelfCheckSwap {
  from: string[];
  to: string[];
  /** 兩隊分出先後的那一項。 */
  key: SelfCheckKey;
  /** 原本的隊也在差不多穩的範圍裡；false = 自己反對過、又明顯比較不穩的隊。 */
  near: boolean;
  /** 換下、換上的人裡，那一項說的是誰（理由用；沒有 = 說的是整隊）；`ownList` = 不在原本那一隊、自己說過好的人。 */
  who: string[];
  /** `reason`：換上的人各自說得出來的那件事。 */
  reasons: { id: string; reason: SeatReason }[];
  /** 上一支隊、換成的隊怎麼回應它（`relation` 用）。 */
  prev: string[];
  relation: Relation;
}

/** 一個人為什麼可以在隊上，公開紀錄說得出來的一件事。 */
export type SeatReason = { kind: 'mission'; round: number } | { kind: 'lake'; by: string } | { kind: 'carried'; by: string } | { kind: 'agreed'; by: string[] } | { kind: 'supports'; with: string[] };

/** 公開紀錄裡的提議，照抄（隊長以外的人全都在前面同一支隊上）的不算新的來源。 */
function firstHand(obs: PlayerObservation): { leader: string; team: readonly string[] }[] {
  const all = obs.voteHistory ?? [];
  return all.filter((v, k) => {
    const others = v.team.filter((id) => id !== v.leader);
    return !all.slice(0, k).some((u) => holds(u.team, others));
  });
}

/** 在隊外贊成過這一隊；強制局沒有投票，紀錄是補上去的，不算。 */
const whitedOutside = (v: PlayerObservation['voteHistory'][number], id: string): boolean => !isForcedVoteRecord(v) && !v.team.includes(id) && v.votes[id] === true;

/** 讀公開理由的函式：`team` 上的 `id` 有沒有一件說得出來的事；沒有 = null。同一個來源不重複算，有一件就夠。 */
export function seatReasons(obs: PlayerObservation, red: (id: string) => number, average: number): (team: readonly string[], id: string) => SeatReason | null {
  const me = obs.myPlayerId;
  const good = (id: string): boolean => id !== me && red(id) < average - 0.02;
  const own = firstHand(obs);
  const quests = (obs.questHistory ?? []).filter((q) => obs.questResults[q.round - 1] === 'success' && (q.failCount ?? 0) === 0);
  return (team, id) => {
    const q = [...quests].reverse().find((x) => x.team.includes(id));
    if (q) return { kind: 'mission', round: q.round };
    const lake = (obs.lakeHistory ?? []).find((l) => l.targetId === id && l.declaredClaim === 'good' && (l.holderId === me || good(l.holderId)));
    if (lake) return { kind: 'lake', by: lake.holderId };
    const lead = own.find((v) => v.leader !== id && v.team.includes(id) && good(v.leader));
    if (lead) return { kind: 'carried', by: lead.leader };
    // 兩位以上不偏壞的隊長各自想到他（wiki-56「挑被最多獨立的隊長帶過的人」）。
    const leaders = [...new Set(own.filter((v) => v.leader !== id && v.leader !== me && v.team.includes(id) && red(v.leader) < LEAN).map((v) => v.leader))];
    if (leaders.length >= 2) return { kind: 'agreed', by: leaders };
    const rest = team.filter((x) => x !== id && x !== me);
    const enough = Math.min(2, rest.length);
    // 支持過隊上其他人：自己派過（不是照抄），或不在隊上時也贊成過。
    const backed = enough === 0 ? null : own.find((v) => v.leader === id && rest.filter((x) => v.team.includes(x)).length >= enough)
      ?? (obs.voteHistory ?? []).find((v) => whitedOutside(v, id) && rest.filter((x) => v.team.includes(x)).length >= enough);
    return backed ? { kind: 'supports', with: rest.filter((x) => backed.team.includes(x)) } : null;
  };
}

/** 上一支隊：同一局上一次提議；這一局第一次提議時，上一局出任務的隊。 */
export function previousTeam(obs: PlayerObservation): { team: readonly string[]; leader: string | null } | null {
  const last = (obs.voteHistory ?? [])[(obs.voteHistory ?? []).length - 1];
  return last && (last.round === obs.currentRound || last.approved) ? { team: last.team, leader: last.leader } : null;
}

export type Relation = 'extend' | 'correct' | 'oppose' | null;
/** 我這支隊怎麼回應上一支：全從裡面挑、換一個人、一個都不留（隊長明顯偏壞才說得通）；都不是 = 看不出來。 */
export function relationTo(obs: PlayerObservation, prev: { team: readonly string[]; leader: string | null }, team: readonly string[], red: (id: string) => number): Relation {
  const others = team.filter((id) => id !== obs.myPlayerId);
  const fresh = others.filter((id) => !prev.team.includes(id)).length;
  if (fresh === 0) return 'extend';
  if (fresh === others.length) return prev.leader !== null && prev.leader !== obs.myPlayerId && red(prev.leader) >= LEAN ? 'oppose' : null;
  return fresh === 1 ? 'correct' : null;
}

/** 這一局自己在隊上、投過反對的隊（中間不會有新的任務或湖）。 */
export const selfRejected = (obs: PlayerObservation, team: readonly string[]): boolean => (obs.voteHistory ?? [])
  .some((v) => v.round === obs.currentRound && v.leader !== obs.myPlayerId && v.team.includes(obs.myPlayerId) && v.votes[obs.myPlayerId] === false && same(v.team, team));

/** 自己說過好、現在也不覺得偏壞的人（派過、外白過；那一局任務失敗就不算數，`red` 已經偏壞的也不算）。 */
function endorsed(obs: PlayerObservation, red: (id: string) => number): Set<string> {
  const me = obs.myPlayerId;
  const out = new Set<string>([me]);
  for (const v of obs.voteHistory ?? []) {
    if (obs.questResults[v.round - 1] === 'fail') continue;
    if (v.leader === me || whitedOutside(v, me)) v.team.filter((id) => red(id) < LEAN).forEach((id) => out.add(id));
  }
  return out;
}

/** 這個座位、這次提議歸這一步管嗎（紅方照忠臣想的視角不算）。 */
export function selfCheckNow(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if ((tuning.selfCheck ?? 0) === 0 || obs.gamePhase !== 'team_select' || obs.currentLeader !== obs.myPlayerId) return false;
  if ((obs.myRole !== 'loyal' && obs.myRole !== 'percival') || obs.myTeam !== 'good' || (obs.seatTeam ?? obs.myTeam) !== 'good') return false;
  if (obs.publicLoyalView === true || obs.redLoyalView === true || obs.playerCount !== 10 || (obs.allPlayerIds ?? []).length !== 10) return false;
  // 1-1 沒有公開紀錄，1-2 照真人比例抽（`r12Mix94`）。
  return (obs.currentRound ?? 1) > 1 || (obs.failCount ?? 0) >= 2;
}

/** 第 1 局的藍隊整隊都在 `team` 上，而且這是第 2 局的一般提議。 */
function onBlueCore(obs: PlayerObservation, team: readonly string[]): boolean {
  if (obs.currentRound !== 2 || (obs.failCount ?? 0) >= 4 || obs.questResults[0] !== 'success') return false;
  const q = (obs.questHistory ?? []).find((x) => x.round === 1);
  return !!q && (q.failCount ?? 0) === 0 && holds(team, q.team);
}

/**
 * 只看公開紀錄，這一隊會過任務的機會：其他九個座位各看一次再平均。
 * 公開紀錄已經證明是紅的座位沒有「把自己當好人」的看法，不算。
 */
export function publicClean(obs: PlayerObservation, tuning: Readonly<Partial<AgentTuning>>): ((team: readonly string[]) => number) | null {
  const opts = bayesOptionsOf(tuning);
  const { need } = roundStake(obs);
  const views = obs.allPlayerIds.filter((id) => id !== obs.myPlayerId).map((id) => bayesWorlds(publicView93({ ...obs, myPlayerId: id }), opts)).filter((v) => v.worlds.length > 0);
  if (views.length === 0) return null;
  return (team) => views.reduce((sum, v) => {
    const m = team.reduce((a, id) => a | v.bitOf(id), 0);
    return sum + v.worlds.reduce((s, w, i) => (popcount(w & m) < need ? s + v.wts[i] : s), 0);
  }, 0) / views.length;
}

/** 換成哪一隊、為什麼；不換 = null。`sent` = 前面所有步驟挑好的隊。 */
export function selfCheckSwap(tuning: Readonly<Partial<AgentTuning>>, seen: PlayerObservation, sent: readonly string[]): SelfCheckSwap | null {
  if (!selfCheckNow(tuning, seen)) return null;
  const obs = recordView(seen);
  const full = tuning as Readonly<AgentTuning>;
  const bits = Math.round(tuning.selfCheck ?? 0);
  const on = (bit: number): boolean => (bits & bit) !== 0;
  const me = obs.myPlayerId;
  const opts = bayesOptionsOf(tuning);
  if (lakePlanNow(tuning, obs) || provenBlue(obs, sent, opts)) return null;
  const share = bayesRedShare(obs, opts);
  const red = (id: string): number => (id === me ? 0 : share.get(id) ?? 0.5);
  const average = (obs.evilCount ?? evilCountFor(obs.allPlayerIds.length)) / Math.max(1, obs.allPlayerIds.length - 1);
  if (onBlueCore(obs, sent) || !sent.includes(me) || isGoodReuseExact(full, obs, sent) || r4KeepGuard(full, obs, sent, opts, 0)) return null;

  const loyal = obs.myRole === 'loyal';
  const flow = loyal ? null : percivalFlowPick(tuning, obs);
  if (!loyal && !flow) return null;
  const guard = leadSwapGuard(tuning, obs, sent);
  if (!guard) return null;
  const thumbs = loyal ? [] : obs.knownWizards ?? [];
  const flowBase = flow?.scoreOf(sent)?.score ?? 0;
  const rejected = roundStake(obs).forced ? [] : (obs.voteHistory ?? []).filter((v) => v.round === obs.currentRound).map((v) => v.team);
  // 剛成功的隊整隊都在上面時，不在這一步拆它。
  const lastWon = (obs.questHistory ?? []).find((q) => q.round === obs.currentRound - 1 && obs.questResults[q.round - 1] === 'success' && (q.failCount ?? 0) === 0)?.team ?? [];
  const keepWon = lastWon.length > 0 && holds(sent, lastWon);
  // 最穩的隊從能派的每一支隊裡找（派西：拇指帶法一樣的），再從差不多穩的裡面拿掉不能換的。
  const all = teamsWithMe(tuning, obs, sent.length).filter((t) => !same(t, sent) && !rejected.some((r) => same(r, t)) && thumbs.every((x) => t.includes(x) === sent.includes(x)));
  const near = nearlyEqual(obs, tuning, [sent, ...all]);
  const sentNear = near.some((t) => same(t, sent));
  const redo = on(SELF_CHECK_CONSISTENT) && selfRejected(obs, sent);
  // 原本的隊不在差不多穩的範圍裡：前面的步驟有它的理由，太差的交給 `teamFloor`；只有自己反對過的隊不照送。
  if (!sentNear && !redo) return null;
  // 換完隊上的紅期望不能變多：說得出理由的人比較可疑時，還是帶原本的人。
  const reds = (t: readonly string[]): number => t.reduce((s, id) => s + red(id), 0);
  // 一次只換一個人：換兩個以上的，隊上真的紅變多（同上）。自己反對過的隊最多換兩個。
  const kept = (t: readonly string[]): number => t.filter((id) => sent.includes(id)).length;
  // 也不能比原本的隊不穩：原本的隊用過很多這個數字看不到的讀法，數字只低一點的隊實際上差很多（量過，見 LOYAL_VIEW.md 同一節）。
  // 自己反對過的隊例外；紅方已兩勝時求的是最穩（wiki-207 一），不例外。
  const { need } = roundStake(obs);
  const sentClean = safeChance(obs, sent, need, opts) ?? 0;
  // 要兩張失敗的第 4 局：一樣會過（差不到 `R4_MATCH_POINT_EPS`，和 `r4MatchPoint` 同一條）時，不換成比較不會整隊全好的隊。
  const allBlue = (t: readonly string[]): number => (need > 1 ? safeChance(obs, t, 1, opts) ?? 0 : 0);
  const sentBlue = allBlue(sent);
  const asSteady = (t: readonly string[]): boolean => {
    const p = safeChance(obs, t, need, opts) ?? 0;
    return p >= sentClean - 1e-9 && (p >= sentClean + R4_MATCH_POINT_EPS || allBlue(t) >= sentBlue - 1e-9);
  };
  // 第 1、2 局：前面已經照「怎麼回應上家」挑過（`respondLead`），這一步不把它換掉——「成功的隊＋自己」不動；換成的隊也要回應得了，不能是照派，先後不能比較差。
  const answer = respondSet(tuning, obs, loyal ? teamsWithMe(tuning, obs, sent.length) : teamsWithMe(tuning, obs, sent.length).filter((t) => flow!.scoreOf(t) !== null));
  if (answer?.stands(sent)) return null;
  const answers = (t: readonly string[]): boolean => answer === null || (answer.ok(t) && !answer.dup(t) && answer.pref(t) >= answer.pref(sent) && respondKeeps(obs, sent, t));
  // 好人已兩勝：又比較不穩、公開紀錄又比較說不通的隊，為了前後一致也不換。
  const clean = count(obs, 'success') >= 2 ? publicClean(obs, tuning) : null;
  const worseOnBoth = (t: readonly string[]): boolean => clean !== null && (safeChance(obs, t, need, opts) ?? 0) < sentClean - 1e-9 && clean(t) < clean(sent) - 1e-9;
  const cands = near.filter((t) => !same(t, sent) && kept(t) >= sent.length - (redo ? 2 : 1) && ((redo && count(obs, 'fail') < 2) || asSteady(t)) && reds(t) <= reds(sent) + (roundStake(obs).forced ? 1e-9 : REDS_SLACK) && guard.allowed(t) && (!keepWon || holds(t, lastWon)) && (loyal || ((flow!.scoreOf(t)?.score ?? -1) >= nearRatio(obs) * flowBase && flow!.copyOf(t) === null)))
    .filter((t) => answers(t) && !worseOnBoth(t));
  if (cands.length === 0) return null;

  const listed = endorsed(obs, red);
  const roomFor = obs.allPlayerIds.length - (obs.evilCount ?? evilCountFor(obs.allPlayerIds.length));
  const rank = on(SELF_CHECK_RANK);
  const next = obs.allPlayerIds[(obs.allPlayerIds.indexOf(me) + 1) % obs.allPlayerIds.length];
  // 下一位隊長的看法只有位元 1 用得到。
  const outside = rank ? bayesWorlds(publicView93({ ...obs, myPlayerId: next }), opts) : null;
  const outRed = new Map(outside ? obs.allPlayerIds.map((id) => { const b = outside.bitOf(id); return [id, outside.worlds.reduce((s, w, i) => (w & b ? s + outside.wts[i] : s), 0)] as const; }) : []);
  const outLook = (id: string): number => { const p = id === next || id === me ? 0 : outRed.get(id) ?? 0; return p >= CERTAIN ? 3 : p >= LEAN ? 1 : 0; };
  const reasonOf = seatReasons(obs, red, average);
  const bare = (t: readonly string[]): string[] => t.filter((id) => id !== me && reasonOf(t, id) === null);
  const prev = previousTeam(obs);
  const post = bayesWorlds(obs, opts);
  const [w1, w2] = post.worlds.map((w, i) => ({ w, p: post.wts[i] })).sort((a, b) => b.p - a.p);
  const tells = (t: readonly string[]): boolean => { const m = t.reduce((a, id) => a | post.bitOf(id), 0); return (popcount(w1.w & m) >= need) !== (popcount(w2.w & m) >= need); };
  const publicly = on(SELF_CHECK_BLUE_TWO) ? clean : null;

  // 每一項越小越好。
  const keys: { key: SelfCheckKey; of: (t: readonly string[]) => number }[] = [
    ...(on(SELF_CHECK_CONSISTENT) ? [
      { key: 'ownNo' as const, of: (t: readonly string[]) => (selfRejected(obs, t) ? 1 : 0) },
      { key: 'ownList' as const, of: (t: readonly string[]) => (listed.size <= roomFor && new Set([...listed, ...t]).size > roomFor ? 1 : 0) },
    ] : []),
    ...(publicly ? [{ key: 'publicBlue' as const, of: (t: readonly string[]) => -Math.round(publicly(t) / STEP.publicClean) }] : []),
    ...(rank ? [
      { key: 'reason' as const, of: (t: readonly string[]) => bare(t).length },
      ...(prev ? [{ key: 'relation' as const, of: (t: readonly string[]) => (relationTo(obs, prev, t, red) ? 0 : 1) }] : []),
      ...(outside && outside.worlds.length > 0 ? [{ key: 'outside' as const, of: (t: readonly string[]) => t.reduce((s, id) => s + outLook(id), 0) }] : []),
      { key: 'reds' as const, of: (t: readonly string[]) => Math.round(reds(t) / STEP.reds) },
      ...(w2 && w2.p >= WORLD_MIN ? [{ key: 'apart' as const, of: (t: readonly string[]) => (tells(t) ? 0 : 1) }] : []),
    ] : []),
  ];
  const base = keys.map((k) => k.of(sent));
  const better = cands.map((team) => ({ team, v: keys.map((k) => k.of(team)) }))
    .map((c) => ({ ...c, at: c.v.findIndex((x, i) => x !== base[i]) }))
    .filter((c) => c.at >= 0 && c.v[c.at] < base[c.at])
    .sort((a, b) => { for (let i = 0; i < keys.length; i++) if (a.v[i] !== b.v[i]) return a.v[i] - b.v[i]; return kept(b.team) - kept(a.team) || placeHash(obs, a.team) - placeHash(obs, b.team); });
  if (better.length === 0) return null;
  // 區間判斷法挑的隊、不派的隊：照它自己的規則問。只照紀錄讀（`recordView`）時看不出 `sent` 是不是它挑的，一律當成是。
  const leaves = loyal ? loyalIntervalLeaves(tuning, obs, sent, obs !== seen) : percivalIntervalLeaves(tuning, obs, sent);
  const to = better.find((c) => guard.fits(c.team) && leaves(c.team));
  if (!to) return null;
  const key = keys[to.at].key;
  const out = sent.filter((id) => !to.team.includes(id));
  const add = to.team.filter((id) => !sent.includes(id));
  // 先說換下的人；換下的都說得出理由時，說留下來、原本沒有理由的那幾位。
  const lone = bare(sent).filter((id) => !bare(to.team).includes(id));
  const who = key === 'reason' ? (lone.some((id) => out.includes(id)) ? lone.filter((id) => out.includes(id)) : lone) : key === 'outside' ? out.filter((id) => outLook(id) > 0) : key === 'ownList' ? [...listed].filter((id) => !sent.includes(id)) : add;
  return {
    from: [...sent], to: [...to.team], key, near: sentNear, who,
    reasons: key === 'reason' ? add.flatMap((id) => { const reason = reasonOf(to.team, id); return reason ? [{ id, reason }] : []; }) : [],
    prev: [...(prev?.team ?? [])],
    relation: prev ? relationTo(obs, prev, to.team, red) : null,
  };
}

/** act0 倒數第二步。 */
export function selfCheckTeam(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction): AgentAction {
  const s = action.type === 'team_select' ? selfCheckSwap(tuning, obs, action.teamIds) : null;
  return s ? { type: 'team_select', teamIds: s.to } : action;
}
