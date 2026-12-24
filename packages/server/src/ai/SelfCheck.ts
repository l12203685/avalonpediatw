/**
 * 派隊送出前，坐到外面再看一次（`AgentTuning.selfCheck`，預設 15；#678）。
 *
 * 好幾支隊差不多穩時，以前挑哪一支看不出道理。百科〈代入場外的旁觀者〉（wiki-27）「派票前，先把自己當成沒有資訊的忠臣，問：場外的人看到這組，
 * 會怎麼解讀？」、wiki-24「回頭檢查是否合理、是否突兀」。這裡是 `HeuristicAgent.act0` 倒數第二步（之後是整隊的下限 `teamFloor`、鐵邏輯關卡）。
 *
 * 只在「差不多穩」的隊裡換（`nearlyEqual`：會過任務的機會不到最穩那隊的九成就不算；紅方已兩勝、強制局要九成五），也不能讓隊上的紅期望變多，所以不會為了好看而變髒，
 * `teamFloor` 也不會把它換回去。依序比，前一項一樣才看下一項；全部一樣就留原本的隊：
 *  0. 自己前後一致（位元 4）：這一局自己在隊上、投過反對的隊不再派；派過、外白過的人加起來要放得下四個壞人（wiki-90、148、206）。
 *  1. 好人已兩勝（位元 8）：只看公開紀錄也說得通的隊先（wiki-207 二、三：派「公開推得出來」的隊，不派像照抄梅林的隊）。
 *  2. 隊上每個人都有公開的理由（wiki-71、56）：我讀起來像好人的隊長帶過（或兩位不偏壞的隊長各自帶過）、上過全藍的任務、可信的湖說是好人、支持過隊上其他人。照抄別人的隊只算原本那一位說的。
 *  3. 看得出我怎麼回應上一支隊（wiki-32）：整隊延伸、換一個人、或上一位隊長明顯偏壞時一個都不留。
 *  4. 旁觀的人（下一位隊長，只看公開紀錄）眼裡比較像壞人的人少（wiki-25、27）。
 *  5. 隊上的紅期望比較少（wiki-12「派紅數期望值最小的隊」）：刺客先刪掉派過紅的隊長，我不被刪掉，梅林就多一個替身。
 *  6. 萬一失敗，分得出我最可能的兩種看法哪一種錯（wiki-90）。
 *  7. 第 1、2 局：之後本來就會當尾家的人不急著現在派（wiki-27 第三層）。
 *
 * 拆第 1 局的藍隊（位元 2，wiki-222「不要永遠三加一」）：第 2 局一般提議、忠臣，整隊照派和換掉一個人差不多穩、換上的人沒有比較可疑，而且說得出理由才換。
 *
 * 不動的：照派剛成功的隊（站長 11/03，只有位元 2 在第 2 局的一般提議例外）、自己確定全好的隊、1:2 的第 4 局和紅藍紅第 4 局（`r4KeepGuard`）、
 * 派完自己拿湖的尾家（`lakePlanTeam` 已經連湖一起想）、第 1 局前兩次提議（沒有公開紀錄可以比、照真人比例抽）、紅方、10 人以外的局。
 * 派西不為了這一步多帶或少帶拇指，也不換成整份拿拇指選的人（那等於告訴大家他在看誰）。梅林不走這一步：他派「坐在他位置的忠臣會派的隊」，忠臣改他就跟著改。
 * 不抽亂數；同分先留最多原本的人，再照座位相對位置的雜湊（不看名字）。
 */
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesRedShare, bayesWorlds } from './belief/BayesBelief';
import { evilCountFor, popcount } from './worlds';
import { lakePlanNow } from './LakeValue';
import { teamsWithMe } from './LoyalInterval';
import { percivalFlowPick } from './PercivalFlowLead';
import { r4KeepGuard, safeChance } from './R4MatchPoint';
import { leadSwapGuard } from './Round53';
import { publicView93 } from './Round93';
import { isGoodReuseExact } from './GoodReuseExact';
import { placeHash, provenBlue, roundStake } from './TeamFloor';

export const SELF_CHECK_RANK = 1;
export const SELF_CHECK_SPLIT = 2;
export const SELF_CHECK_CONSISTENT = 4;
export const SELF_CHECK_BLUE_TWO = 8;

/** 差不多穩：至少有最穩那隊的幾成；紅方已兩勝（輸這一局就結束）要更近。 */
export const NEAR = { usual: 0.9, redTwo: 0.95 } as const;
/** 讀起來偏壞。 */
const LEAN = 0.55;
/** 公開紀錄幾乎一定是紅。 */
const CERTAIN = 0.99;
/** 第 1 局的藍隊裡，紅的機會到場上平均的這個比例，才算「第 1 局就覺得他怪」。 */
const CORE_LEAN = 0.75;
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

export type SelfCheckKey = 'ownNo' | 'ownList' | 'publicBlue' | 'reason' | 'relation' | 'outside' | 'reds' | 'apart' | 'later' | 'split';

export interface SelfCheckSwap {
  from: string[];
  to: string[];
  /** 兩隊分出先後的那一項。 */
  key: SelfCheckKey;
  /** 換下、換上的人裡，那一項說的是誰（理由用；沒有 = 說的是整隊）。 */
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
      ?? (obs.voteHistory ?? []).find((v) => !v.team.includes(id) && v.votes[id] === true && rest.filter((x) => v.team.includes(x)).length >= enough);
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

/** 自己說過好的人（派過、外白過；那一局任務失敗就不算數）。 */
function endorsed(obs: PlayerObservation): Set<string> {
  const me = obs.myPlayerId;
  const out = new Set<string>([me]);
  for (const v of obs.voteHistory ?? []) {
    if (obs.questResults[v.round - 1] === 'fail') continue;
    if (v.leader === me || (!v.team.includes(me) && v.votes[me] === true)) v.team.forEach((id) => out.add(id));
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

/** 第 1 局的藍隊整隊都在 `team` 上，而且這是第 2 局的一般提議 → 那一隊。 */
function blueCore(obs: PlayerObservation, team: readonly string[]): readonly string[] | null {
  if (obs.currentRound !== 2 || (obs.failCount ?? 0) >= 4 || obs.questResults[0] !== 'success') return null;
  const q = (obs.questHistory ?? []).find((x) => x.round === 1);
  return q && (q.failCount ?? 0) === 0 && holds(team, q.team) ? q.team : null;
}

/** 位元 2：整隊照派和換一個人差不多穩，換上的人不比較可疑，又說得出理由（他第 1 局就偏怪，或換上的人支持過這一隊而且比較像好人）。 */
function splitCore(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, sent: readonly string[], core: readonly string[], red: (id: string) => number, average: number): SelfCheckSwap | null {
  const me = obs.myPlayerId;
  const teams = teamsWithMe(tuning, obs, sent.length);
  const near = nearlyEqual(obs, tuning, [sent, ...teams]);
  if (!near.some((t) => same(t, sent))) return null;
  const said = (obs.voteHistory ?? []).filter((v) => !same(v.team, core));
  const supporter = (id: string, rest: readonly string[]): boolean => said.some((v) => (v.leader === id || (!v.team.includes(id) && v.votes[id] === true)) && rest.some((x) => x !== id && v.team.includes(x)));
  const rejected = (obs.voteHistory ?? []).filter((v) => v.round === obs.currentRound).map((v) => v.team);
  const options = near.flatMap((t) => {
    const out = sent.filter((id) => !t.includes(id));
    const add = t.filter((id) => !sent.includes(id));
    if (out.length !== 1 || !core.includes(out[0]) || out[0] === me || !t.includes(me) || rejected.some((r) => same(r, t)) || selfRejected(obs, t)) return [];
    if (red(add[0]) > red(out[0]) + 1e-9) return [];
    const why = red(out[0]) >= CORE_LEAN * average || (supporter(add[0], core.filter((id) => id !== out[0])) && red(add[0]) < red(out[0]) - 1e-9);
    return why ? [{ team: t, who: [out[0], add[0]], gap: red(out[0]) - red(add[0]) }] : [];
  });
  if (options.length === 0) return null;
  const to = options.sort((a, b) => Math.round((b.gap - a.gap) * 1e9) || placeHash(obs, a.team) - placeHash(obs, b.team))[0];
  return { from: [...sent], to: to.team, key: 'split', who: to.who, reasons: [], prev: [], relation: null };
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
  if (!sent.includes(me) && !isGoodReuseExact(full, obs, sent)) return null;
  if (lakePlanNow(tuning, obs) || provenBlue(obs, sent, opts)) return null;
  const share = bayesRedShare(obs, opts);
  const red = (id: string): number => (id === me ? 0 : share.get(id) ?? 0.5);
  const average = (obs.evilCount ?? evilCountFor(obs.allPlayerIds.length)) / Math.max(1, obs.allPlayerIds.length - 1);
  const core = blueCore(obs, sent);
  if (core) return on(SELF_CHECK_SPLIT) && obs.myRole === 'loyal' && sent.includes(me) ? splitCore(tuning, obs, sent, core, red, average) : null;
  if (!sent.includes(me) || isGoodReuseExact(full, obs, sent) || r4KeepGuard(full, obs, sent, opts, 0)) return null;
  if (!on(SELF_CHECK_RANK) && !on(SELF_CHECK_CONSISTENT) && !on(SELF_CHECK_BLUE_TWO)) return null;

  const loyal = obs.myRole === 'loyal';
  const flow = loyal ? null : percivalFlowPick(tuning, obs);
  if (!loyal && !flow) return null;
  const guard = leadSwapGuard(tuning, obs, sent);
  if (!guard) return null;
  const thumbs = loyal ? [] : obs.knownWizards ?? [];
  const thumbLed = (obs.voteHistory ?? []).filter((v) => thumbs.includes(v.leader)).map((v) => v.team.filter((id) => !thumbs.includes(id)));
  const pointsAtThumb = (t: readonly string[]): boolean => { const rest = t.filter((id) => id !== me); return thumbLed.some((l) => holds(l, rest)); };
  const flowBase = flow?.scoreOf(sent)?.score ?? 0;
  const rejected = roundStake(obs).forced ? [] : (obs.voteHistory ?? []).filter((v) => v.round === obs.currentRound).map((v) => v.team);
  // 剛成功的隊整隊都在上面時，不在這一步拆它（要拆走位元 2）。
  const lastWon = (obs.questHistory ?? []).find((q) => q.round === obs.currentRound - 1 && obs.questResults[q.round - 1] === 'success' && (q.failCount ?? 0) === 0)?.team ?? [];
  const keepWon = lastWon.length > 0 && holds(sent, lastWon);
  // 最穩的隊從能派的每一支隊裡找（派西：拇指帶法一樣的），再從差不多穩的裡面拿掉不能換的。
  const all = teamsWithMe(tuning, obs, sent.length).filter((t) => !same(t, sent) && !rejected.some((r) => same(r, t)) && thumbs.every((x) => t.includes(x) === sent.includes(x)));
  const near = nearlyEqual(obs, tuning, [sent, ...all]);
  const sentNear = near.some((t) => same(t, sent));
  // 原本的隊不在差不多穩的範圍裡：前面的步驟有它的理由，太差的交給 `teamFloor`；只有自己反對過的隊不照送。
  if (!sentNear && !(on(SELF_CHECK_CONSISTENT) && selfRejected(obs, sent))) return null;
  // 換完隊上的紅期望不能變多：說得出理由的人比較可疑時，還是帶原本的人。
  const reds = (t: readonly string[]): number => t.reduce((s, id) => s + red(id), 0);
  const cands = near.filter((t) => !same(t, sent) && reds(t) <= reds(sent) + (roundStake(obs).forced ? 1e-9 : REDS_SLACK) && guard.allowed(t) && (!keepWon || holds(t, lastWon)) && (loyal || ((flow!.scoreOf(t)?.score ?? -1) >= nearRatio(obs) * flowBase && (pointsAtThumb(sent) || !pointsAtThumb(t)))));
  if (cands.length === 0) return null;

  const listed = endorsed(obs);
  const roomFor = obs.allPlayerIds.length - (obs.evilCount ?? evilCountFor(obs.allPlayerIds.length));
  const next = obs.allPlayerIds[(obs.allPlayerIds.indexOf(me) + 1) % obs.allPlayerIds.length];
  const outside = bayesWorlds(publicView93({ ...obs, myPlayerId: next }), opts);
  const { need } = roundStake(obs);
  const outClean = (t: readonly string[]): number => {
    const m = t.reduce((a, id) => a | outside.bitOf(id), 0);
    return outside.worlds.reduce((s, w, i) => (popcount(w & m) < need ? s + outside.wts[i] : s), 0);
  };
  const outRed = new Map(obs.allPlayerIds.map((id) => { const b = outside.bitOf(id); return [id, outside.worlds.reduce((s, w, i) => (w & b ? s + outside.wts[i] : s), 0)] as const; }));
  const outLook = (id: string): number => { const p = id === next || id === me ? 0 : outRed.get(id) ?? 0; return p >= CERTAIN ? 3 : p >= LEAN ? 1 : 0; };
  const reasonOf = seatReasons(obs, red, average);
  const bare = (t: readonly string[]): string[] => t.filter((id) => id !== me && reasonOf(t, id) === null);
  const prev = previousTeam(obs);
  const post = bayesWorlds(obs, opts);
  const [w1, w2] = post.worlds.map((w, i) => ({ w, p: post.wts[i] })).sort((a, b) => b.p - a.p);
  const tells = (t: readonly string[]): boolean => { const m = t.reduce((a, id) => a | post.bitOf(id), 0); return (popcount(w1.w & m) >= need) !== (popcount(w2.w & m) >= need); };
  const at = (k: number): string => obs.allPlayerIds[(obs.allPlayerIds.indexOf(me) + k) % obs.allPlayerIds.length];
  // 這一局的尾家（還沒輪到）、這一隊過了之後下一局的尾家：之後本來就輪到他派。
  const tails = [...((obs.failCount ?? 0) < 4 ? [at(4 - (obs.failCount ?? 0))] : []), ...(obs.currentRound < 5 ? [at(5)] : [])].filter((id) => id !== me);
  const blueTwo = count(obs, 'success') >= 2;

  // 每一項越小越好。
  const keys: { key: SelfCheckKey; of: (t: readonly string[]) => number }[] = [
    ...(on(SELF_CHECK_CONSISTENT) ? [
      { key: 'ownNo' as const, of: (t: readonly string[]) => (selfRejected(obs, t) ? 1 : 0) },
      { key: 'ownList' as const, of: (t: readonly string[]) => (listed.size <= roomFor && new Set([...listed, ...t]).size > roomFor ? 1 : 0) },
    ] : []),
    ...(on(SELF_CHECK_BLUE_TWO) && blueTwo && outside.worlds.length > 0 ? [{ key: 'publicBlue' as const, of: (t: readonly string[]) => -Math.round(outClean(t) / STEP.publicClean) }] : []),
    ...(on(SELF_CHECK_RANK) ? [
      { key: 'reason' as const, of: (t: readonly string[]) => bare(t).length },
      ...(prev ? [{ key: 'relation' as const, of: (t: readonly string[]) => (relationTo(obs, prev, t, red) ? 0 : 1) }] : []),
      ...(outside.worlds.length > 0 ? [{ key: 'outside' as const, of: (t: readonly string[]) => t.reduce((s, id) => s + outLook(id), 0) }] : []),
      { key: 'reds' as const, of: (t: readonly string[]) => Math.round(reds(t) / STEP.reds) },
      ...(w2 && w2.p >= WORLD_MIN ? [{ key: 'apart' as const, of: (t: readonly string[]) => (tells(t) ? 0 : 1) }] : []),
      ...(obs.currentRound <= 2 ? [{ key: 'later' as const, of: (t: readonly string[]) => t.filter((id) => tails.includes(id)).length }] : []),
    ] : []),
  ];
  const base = keys.map((k) => k.of(sent));
  const kept = (t: readonly string[]): number => t.filter((id) => sent.includes(id)).length;
  const better = cands.map((team) => ({ team, v: keys.map((k) => k.of(team)) }))
    .map((c) => ({ ...c, at: c.v.findIndex((x, i) => x !== base[i]) }))
    .filter((c) => c.at >= 0 && c.v[c.at] < base[c.at])
    .sort((a, b) => { for (let i = 0; i < keys.length; i++) if (a.v[i] !== b.v[i]) return a.v[i] - b.v[i]; return kept(b.team) - kept(a.team) || placeHash(obs, a.team) - placeHash(obs, b.team); });
  const to = better.find((c) => guard.fits(c.team));
  if (!to) return null;
  const key = keys[to.at].key;
  const out = sent.filter((id) => !to.team.includes(id));
  const add = to.team.filter((id) => !sent.includes(id));
  // 先說換下的人；換下的都說得出理由時，說留下來、原本沒有理由的那幾位。
  const lone = bare(sent).filter((id) => !bare(to.team).includes(id));
  const who = key === 'reason' ? (lone.some((id) => out.includes(id)) ? lone.filter((id) => out.includes(id)) : lone) : key === 'outside' ? out.filter((id) => outLook(id) > 0) : key === 'later' ? out.filter((id) => tails.includes(id)) : add;
  return {
    from: [...sent], to: [...to.team], key, who,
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
