/**
 * 第 1、2 局非強制提議：先判斷上家是誰，再決定延伸、尊重、修正還是反對（`respondLead`，#678；`docs/ai/LOYAL_VIEW.md` §22）。
 *
 * 百科〈解讀前人派票〉（wiki-24）「反對＝修正…尊重＝參考…不刻意加強；不刻意對立；認同＝贊成＝延伸」、〈思考原理與大局觀〉（wiki-26）
 * 「到 1-4 之前，一位玩家最好不要拿超過三票」「不建議做完全的反邊填空」、wiki-90「無腦跟隨派一模一樣的組合（照派）」。
 * 以前這些規則散在好幾步，後一步會把前一步蓋掉；這裡是同一個候選集合，每一步都用它篩：
 *   a 不重派這一局提過的隊，也不是「上家的隊把隊長換成我」。唯一的例外：成功過的隊再加自己——不在那一隊上的隊長要帶著它，只有這一種派法，
 *     所以前面有人派過、沒過也可以再派（不准的話就得拆掉成功的隊；真人第 2 局重派一模一樣的隊，第 1 局藍開時幾乎都帶著成功的隊）；
 *   b 上家讀起來是好人 → 留他至少一個人、再帶至少一個新的人；讀不出來 → 留一個、不全留，他跳過的區間不同時拿兩個；
 *     像紅方 → 不帶他，他的人自己站得住才留一個，不然可以整組反對；
 *   c 不只拿沒有人提過的人湊滿（前面的隊長全部像紅方時才可以）；
 *   d 這一局已經被三個隊長帶過的人不帶第四次（出過成功任務的人除外；不帶他就明顯變差時也除外）；
 *   e 成功的隊要再加人：先加支持過這一隊的人；
 *   f 第 4 次提議對下一家（強制局的隊長）和下一局的尾家表態：信得過的帶一個，不兩個一起帶；
 *   g 隊上兩個以上的人反對自己這一隊 → 那個隊長當成像紅方。預設關：反對的人自己多半是好人，這裡卻連他們一起不帶（§22）。
 * 派西自己坐在成功的隊上時（忠臣本來就幾乎都留）：合的隊裡有留得住整隊、又差不多乾淨的，就只在那幾隊裡挑——「不照派」拿掉的是那個加的人，不是成功的隊。
 * a 永遠不放寬；其他的在沒有合理的隊時照 d → b、c 放寬。e、f 只在差不多乾淨的隊裡排先後。
 * 忠臣派「成功的隊＋自己」（站長 11/03）：哪一條都不換掉，除非隊上有證明是紅的人。a 關著時照派可以留著，但是這裡換出來的隊不會是新的照派。
 * 忠臣自己坐在成功的隊上、原本的隊留著整隊（隊上沒有證明是紅的人）：可以換加進來的那個人，換完整隊還是要在。
 * 合的隊也要差不多乾淨：不到最乾淨的合格隊 .8 倍就換；換完再過共識層也只能落在這裡面。已經證明整隊都是好人的隊，哪一條都不拿掉。
 */
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation, VoteRecord } from './types';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { sameTeam } from './belief/relayGroups';
import { PERCIVAL_R1_SELF_WEIGHTS } from './PercivalR1Lead';
import { missionFailed } from './missionFacts';
import { provenReds } from './ProvenRed';
import { ironFixTeam } from './IronGate';
import { hash01 } from './Realism91';
import { merlinReuseProposal } from './MerlinLoyalStyle';
import { gatedThumb83Exempt } from './Round83';
import { goLike56Applies } from './Round56';
import { certaintyFor } from './LogicGates';
import { missionInfo92, percivalR1Banned } from './Round92';
import { combos, isExactCopy93, key } from './Round93';

/** 開關 `respondLead` 的位元。 */
export const RESPOND_BOT = 1;
export const RESPOND_HUMAN = 2;
export const RESPOND_POOLS = 4;
export const RESPOND_SUPPORT = 8;
export const RESPOND_REGIONS = 16;
export const RESPOND_STANCE = 32;

/** 每一條規則一個位元：`respondLeadOff` 是關掉的那幾條（量測用；0 = 全開、`RULES_ALL` = 全關）。`respondLead` 沒開時不會走到。 */
export const RULE_IDENTICAL = 1; // a：不重派這一局提過的隊
export const RULE_SWAP = 2; // a：不是「上家的隊把隊長換成我」
export const RULE_IDENTITY = 4; // b
export const RULE_UNNAMED = 8; // c
export const RULE_CARRIED = 16; // d
export const RULE_SUPPORT = 32; // e
export const RULE_STANCE = 64; // f
export const RULE_REJECTED = 128; // g（b 關著時：只對這種隊長照「像紅方」回應）
export const RULE_CORE = 256; // 派西坐在成功的隊上，留得住整隊就留
export const RULE_FLOOR = 512; // 原本的隊合規則、但不到最乾淨的合格隊 `RESPOND_BAND` 倍也換（因為別條而換的隊不管這一位都守下限）
export const RULES_ALL = 1023;
const hasRule = (tuning: Readonly<Partial<AgentTuning>>, rule: number): boolean => (rule & ~(tuning.respondLeadOff ?? 0)) !== 0;

/**
 * 上家是誰，和「這個位置現在的底」比（還沒分出來的人平均有多紅：忠臣開局 4/9，已知兩個紅之後 2/7；派西的兩根拇指自成一組，底是一半）：
 * 紅的勝算到底的這麼多倍 = 讀起來像紅方；不到底的 `RESPOND_GOOD_ODDS` 倍 = 讀起來是好人；中間 = 讀不出來。忠臣開局正好是 .5 和 .4。
 */
export const RESPOND_RED_ODDS = 1.25;
export const RESPOND_GOOD_ODDS = 1 / 1.2;
/** 「差不多乾淨」：自己後驗的乾淨機率 ≥ 這個倍數 × 最好的。 */
export const RESPOND_BAND = 0.8;
/** 這一局被幾個隊長帶過就不再帶。 */
export const RESPOND_CARRIED = 3;

export type RespondIdentity = 'good' | 'undecided' | 'red';
/** 改了隊的原因（說明用）。 */
export type RespondWhy = 'regions' | 'copy' | 'oppose' | 'extend' | 'respect' | 'span' | 'reversed' | 'unnamed' | 'carried' | 'core' | 'support' | 'stance' | 'clean';

export interface RespondLeaderRead {
  leader: string;
  team: readonly string[];
  /** 他隊上除了他自己和我以外的人。 */
  picks: string[];
  identity: RespondIdentity;
  /** g：隊上兩個以上的人反對自己這一隊。 */
  rejected: boolean;
}

type Allowed = (team: readonly string[]) => boolean;
interface Cand { team: string[]; k: string; clean: number; /** 不含個人偏好的乾淨機率（放寬、d 的例外看這個）。 */ evid: number; eig: number; pref: number }

export interface RespondSet {
  reads: RespondLeaderRead[];
  /** 放寬到第幾級：0 = 全部守住、1 = 放寬 d、2 = 只剩 a。 */
  level: 0 | 1 | 2;
  ok: Allowed;
  /** 不合的話是哪一條（合 = null）。 */
  why: (team: readonly string[]) => RespondWhy | null;
  /** e、f 的先後（大的先）。 */
  pref: (team: readonly string[]) => number;
  /** 合的隊裡差不多乾淨的那些。 */
  band: ReadonlySet<string>;
  /** 比最乾淨的合格隊髒很多（不到 `RESPOND_BAND` 倍）。閘門外的隊也能問。 */
  low: Allowed;
  /** 證明整隊都是好人。 */
  proven: Allowed;
  /** 要換的話換成哪一隊（不會是新的照派；沒有差不多乾淨的 = null，不換）。 */
  best: Cand | null;
  /** 原本是 `team` 時要換成哪一隊：同 `best`，但是忠臣留著的成功隊不拆（`respondKeeps`）。 */
  bestFor: (team: readonly string[]) => Cand | null;
  /** 忠臣派「成功的隊＋自己」、隊上沒有證明是紅的人：哪一條都不換。 */
  stands: Allowed;
  /** 照派：和這一局派過的隊一樣，或只是把隊長換成自己（成功的隊加自己、證明全好的隊不算）。a 關著時也不拿來當換的隊。 */
  dup: Allowed;
  /** 合的隊要不要因為先後換掉：真的差在 e 還是 f（不用換 = null）。 */
  outranked: (team: readonly string[]) => 'support' | 'stance' | null;
}

export const respondStats = { seen: 0, changed: 0, relaxed: 0, none: 0 };

/** 這一次決定走哪一個位元：真人桌、練習房（第 1、2 局照會出任務挑）= 2，機器人桌 = 1。 */
function pathBit(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): number {
  return goLike56Applies(tuning, obs) ? RESPOND_HUMAN : RESPOND_BOT;
}

type Identify = (id: string) => RespondIdentity;

/** 每個人讀起來是誰：和同一組（派西的兩根拇指一組、其他人一組）還沒分出來的人的平均比。全部的紅加起來固定，所以平均就是「剩下的紅 ÷ 剩下的位子」。 */
export function respondIdentities(obs: PlayerObservation, share: ReadonlyMap<string, number>): Identify {
  const me = obs.myPlayerId;
  const thumbs = new Set(obs.myRole === 'percival' ? obs.knownWizards ?? [] : []);
  const at = (id: string): number => share.get(id) ?? 0.5;
  const open = (p: number): boolean => p > 1e-6 && p < 1 - 1e-6;
  const baseOf = (ids: readonly string[]): number => {
    const left = ids.map(at).filter(open);
    return left.length > 0 ? left.reduce((a, p) => a + p, 0) / left.length : 0.5;
  };
  const seats = obs.allPlayerIds.filter((id) => id !== me);
  const baseThumb = baseOf(seats.filter((id) => thumbs.has(id)));
  const baseRest = baseOf(seats.filter((id) => !thumbs.has(id)));
  const odds = (p: number): number => p / (1 - p);
  return (id) => {
    const p = at(id);
    if (!open(p)) return p > 0.5 ? 'red' : 'good';
    const r = odds(p) / odds(thumbs.has(id) ? baseThumb : baseRest);
    return r >= RESPOND_RED_ODDS - 1e-9 ? 'red' : r <= RESPOND_GOOD_ODDS + 1e-9 ? 'good' : 'undecided';
  };
}

/** 適用：10 人局的忠臣、派西當隊長，第 1、2 局第 1–4 次提議。 */
export function respondApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  const bits = tuning.respondLead ?? 0;
  if (!(bits > 0) || !hasRule(tuning, RULES_ALL) || obs.gamePhase !== 'team_select' || obs.currentLeader !== obs.myPlayerId || obs.publicLoyalView === true) return false;
  if ((obs.seatTeam ?? obs.myTeam) !== 'good' || (obs.myRole !== 'loyal' && obs.myRole !== 'percival')) return false;
  if ((obs.allPlayerIds ?? []).length !== 10 || (obs.currentRound ?? 1) > 2 || (obs.failCount ?? 0) >= 4) return false;
  return (bits & pathBit(tuning, obs)) !== 0;
}

/** 這一局前面別人的提議（照順序）。 */
function earlierOf(obs: PlayerObservation): VoteRecord[] {
  const round = obs.currentRound ?? 1;
  return (obs.voteHistory ?? []).filter((v) => v.round === round && v.team.length > 0);
}

/** g：隊上（隊長以外、不算已經證明是紅的）兩個以上的人反對自己在的這一隊。 */
function rejectedByOwnTeam(v: VoteRecord, proven: ReadonlySet<string>): boolean {
  return v.team.filter((id) => id !== v.leader && !proven.has(id) && v.votes?.[id] === false).length >= 2;
}

function sharesOf(obs: PlayerObservation, post: ReturnType<typeof bayesWorlds>): Map<string, number> {
  const total = post.wts.reduce((a, w) => a + w, 0);
  return new Map(obs.allPlayerIds.map((id) => {
    const b = post.bitOf(id);
    let r = 0;
    post.worlds.forEach((w, i) => { if ((w & b) !== 0) r += post.wts[i]; });
    return [id, total > 0 ? r / total : 0.5] as const;
  }));
}

/**
 * 我的後驗，但不含開局的個人偏好（`ownView`，每個座位隨機抽的）：判斷上家是誰、要不要放寬，都要有紀錄上的根據；
 * 個人偏好只決定合的隊裡派哪一支。
 */
function evidenceWorlds(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): ReturnType<typeof bayesWorlds> {
  return bayesWorlds(obs, bayesOptionsOf({ ...tuning, ownView: 0 }));
}

/** 這一局前面每一個提議：隊長是誰、他帶的人乾不乾淨（`evidenceWorlds`）。 */
export function respondRead(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, share = sharesOf(obs, evidenceWorlds(tuning, obs))): RespondLeaderRead[] {
  const me = obs.myPlayerId;
  const proven = new Set(provenReds(obs));
  const g = ((tuning.respondLead ?? 0) & RESPOND_STANCE) !== 0 && hasRule(tuning, RULE_REJECTED);
  const who = respondIdentities(obs, share);
  return earlierOf(obs).filter((v) => v.leader !== me).map((v) => {
    const picks = v.team.filter((id) => id !== me && id !== v.leader);
    const rejected = g && rejectedByOwnTeam(v, proven);
    return { leader: v.leader, team: [...v.team], picks, identity: rejected ? 'red' : who(v.leader), rejected };
  });
}

/** 前面幾局成功過的任務隊。 */
function succeededTeams(obs: PlayerObservation): string[][] {
  const round = obs.currentRound ?? 1;
  return (obs.questHistory ?? []).filter((q) => q.round < round && !missionFailed(q)).map((q) => [...q.team]);
}

/** 忠臣派「成功的隊＋自己」（自己不在那一隊上）、隊上沒有證明是紅的人：這個開關的哪一條都不換掉（站長 11/03）。 */
export function respondStands(obs: PlayerObservation, team: readonly string[]): boolean {
  const me = obs.myPlayerId;
  if (obs.myRole !== 'loyal' || !team.includes(me)) return false;
  if (!succeededTeams(obs).some((c) => !c.includes(me) && c.length === team.length - 1 && c.every((id) => team.includes(id)))) return false;
  const reds = new Set(provenReds(obs));
  return !team.some((id) => reds.has(id));
}

/**
 * 忠臣自己坐在成功的隊上、原本的隊（`from`）留著整隊、隊上沒有證明是紅的人：換的隊（`to`）也要留著整隊，只能換加進來的人。
 * 其他情形不管（true）。
 */
export function respondKeeps(obs: PlayerObservation, from: readonly string[], to: readonly string[]): boolean {
  const me = obs.myPlayerId;
  if (obs.myRole !== 'loyal') return true;
  const held = succeededTeams(obs).filter((c) => c.includes(me) && c.every((id) => from.includes(id)));
  if (held.length === 0 || held.some((c) => c.every((id) => to.includes(id)))) return true;
  const reds = new Set(provenReds(obs));
  return from.some((id) => reds.has(id));
}

/** 他的隊把座位圈切成幾個區間；`id` 在哪一個區間（隊上的人 = null）。 */
function regionOf(obs: PlayerObservation, team: readonly string[], id: string): number | null {
  const n = obs.allPlayerIds.length;
  const cuts = team.map((x) => obs.allPlayerIds.indexOf(x)).filter((i) => i >= 0);
  const at = obs.allPlayerIds.indexOf(id);
  if (cuts.length === 0 || cuts.includes(at)) return null;
  for (let d = 1; d < n; d++) { const j = (at - d + n) % n; if (cuts.includes(j)) return j; }
  return null;
}

/** 對這個隊長照不照他的身分回應：b；b 關著時只有 g 認出來的隊長。 */
function answers(tuning: Readonly<Partial<AgentTuning>>, r: RespondLeaderRead): boolean {
  return hasRule(tuning, RULE_IDENTITY) || r.rejected;
}

/** b、c 的骨架：這一隊對上家的回應說不說得通。 */
function answerWhy(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, reads: readonly RespondLeaderRead[], who: Identify, reachable: ReadonlySet<string>, team: readonly string[]): RespondWhy | null {
  const me = obs.myPlayerId;
  const prev = reads[reads.length - 1];
  if (!prev) return null;
  const mates = team.filter((id) => id !== me);
  const him = team.includes(prev.leader);
  const kept = prev.picks.filter((id) => team.includes(id));
  // 他帶的人裡留得下來的：讀起來不像紅方，而且帶得出去（派西第 1 局不帶的拇指、已經被三個人帶過的人不算）。
  const usable = prev.picks.filter((id) => who(id) !== 'red' && reachable.has(id));
  if (!answers(tuning, prev)) {
    // b 關著：不照身分回應。
  } else if (prev.identity === 'red') {
    if (him || kept.length > 1 || kept.some((id) => who(id) !== 'good')) return 'oppose';
  } else if (prev.identity === 'good') {
    if ((usable.length > 0 || reachable.has(prev.leader)) && kept.length === 0 && !him) return 'reversed';
    if (mates.every((id) => prev.team.includes(id))) return 'extend';
  } else {
    if (usable.length > 0 && kept.length === 0) return 'reversed';
    if (kept.length + (him ? 1 : 0) > Math.max(1, prev.picks.length - 1)) return 'respect';
    const regions = mates.filter((id) => !prev.team.includes(id)).map((id) => regionOf(obs, prev.team, id));
    if (new Set(regions).size < regions.length) return 'span';
  }
  if (!hasRule(tuning, RULE_UNNAMED)) return null;
  const named = new Set(reads.flatMap((r) => r.team));
  if (reads.some((r) => r.identity !== 'red') && mates.every((id) => !named.has(id)) && [...named].some((id) => id !== me && reachable.has(id) && who(id) !== 'red')) return 'unnamed';
  return null;
}

/**
 * e：支持過這個成功的隊 = 自己當隊長帶過其中兩個以上，或不在隊上還投了贊成。
 * 強制局（第 5 次）沒有投票，紀錄上是補的全員贊成，不算；「成功的隊＋自己」誰不在隊上都會這樣派，看不出支持，也不算。
 */
function supportersOf(obs: PlayerObservation, core: readonly string[]): Set<string> {
  const out = new Set<string>();
  const ck = key(core);
  for (const v of obs.voteHistory ?? []) {
    if (!core.includes(v.leader) && v.team.filter((id) => core.includes(id)).length >= 2 && key(v.team) !== key([...core, v.leader])) out.add(v.leader);
    if (v.attempt < 5 && key(v.team) === ck) for (const id of obs.allPlayerIds) if (!core.includes(id) && v.votes?.[id] === true) out.add(id);
  }
  return out;
}

/** 有沒有要回應的東西：這一局前面的提議，或前面成功的隊。 */
function hasContext(obs: PlayerObservation): boolean {
  return earlierOf(obs).length > 0 || succeededTeams(obs).length > 0;
}

/**
 * 這一次提議的候選集合。`teams` = 過了閘門的隊；最乾淨的合格隊不到最乾淨的隊的 `RESPOND_BAND` 倍就放寬（忠臣、派西一樣）。
 * 沒有要回應的東西時 null。
 */
export function respondSet(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, teams: readonly (readonly string[])[]): RespondSet | null {
  if (!respondApplies(tuning, obs) || teams.length === 0 || !hasContext(obs)) return null;
  const post = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0) return null;
  const bits = tuning.respondLead ?? 0;
  const me = obs.myPlayerId;
  const round = obs.currentRound ?? 1;
  const evidence = evidenceWorlds(tuning, obs);
  if (evidence.worlds.length === 0) return null;
  const share = sharesOf(obs, evidence);
  const who = respondIdentities(obs, share);
  const mine = respondIdentities(obs, sharesOf(obs, post));
  const reads = respondRead(tuning, obs, share);
  const earlier = earlierOf(obs);
  const cores = succeededTeams(obs);
  const holds = (team: readonly string[]): boolean => cores.some((c) => c.every((id) => team.includes(id)));
  const coreAndMe = (team: readonly string[]): boolean => cores.some((c) => !c.includes(me) && c.length === team.length - 1 && c.every((id) => team.includes(id)));

  // a
  // 派西只看上家那一隊有沒有換隊長照派：再前面的拇指派的隊「拿掉他本人、照他的資訊派」是派西的平滑派法（Edward 2026-12-11 的例子：0 ＋ 2、3 ＋ 4）。
  const used = new Set(earlier.map((v) => key(v.team)));
  const others = earlier.filter((v) => v.leader !== me);
  const swapFrom = obs.myRole === 'percival' ? others.slice(-1) : others;
  const [same, swap] = [hasRule(tuning, RULE_IDENTICAL), hasRule(tuning, RULE_SWAP)];
  const again = (team: readonly string[], repeats: boolean, from: readonly VoteRecord[]): boolean => !coreAndMe(team)
    && ((repeats && used.has(key(team))) || from.some((v) => isExactCopy93(team, me, v)));
  const copied = (team: readonly string[]): boolean => again(team, same, swap ? swapFrom : []);
  const stands = (team: readonly string[]): boolean => coreAndMe(team) && respondStands(obs, team);
  const cands: Cand[] = teams.map((t) => {
    const mi = missionInfo92(round, post.worlds, post.wts, t.reduce((m, id) => m | post.bitOf(id), 0));
    const ev = missionInfo92(round, evidence.worlds, evidence.wts, t.reduce((m, id) => m | evidence.bitOf(id), 0));
    return { team: [...t], k: key(t), clean: mi.clean, evid: ev.clean, eig: mi.eig, pref: 0 };
  });
  const good = new Set([me, ...certaintyFor(obs).certGood('L1*')]);
  const proven = (team: readonly string[]): boolean => team.every((id) => good.has(id));
  // 這裡換出來的隊更嚴：前面每一隊都比（派西也是），a 關著也一樣。
  const dup = (team: readonly string[]): boolean => again(team, true, others) && !proven(team);
  const free = cands.filter((c) => !copied(c.team) || proven(c.team));
  if (free.length === 0) { respondStats.none++; return null; }
  const top = Math.max(...free.map((c) => c.evid));

  // d
  const blue = new Set((obs.questHistory ?? []).filter((q) => !missionFailed(q)).flatMap((q) => q.team));
  const carried = new Set(!hasRule(tuning, RULE_CARRIED) ? [] : obs.allPlayerIds.filter((id) => id !== me && !blue.has(id)
    && new Set(earlier.filter((v) => v.leader !== me && v.team.includes(id)).map((v) => v.leader)).size >= RESPOND_CARRIED
    && Math.max(0, ...free.filter((c) => !c.team.includes(id)).map((c) => c.evid)) >= RESPOND_BAND * top));

  // b、c：帶得出去的人（過了閘門、沒有照派、沒有被 d 擋下的隊裡出現過）。
  const reachable = new Set(free.filter((c) => !c.team.some((id) => carried.has(id))).flatMap((c) => c.team));
  const whyAt = (level: number) => (team: readonly string[]): RespondWhy | null => {
    if (proven(team) || stands(team)) return null;
    if (copied(team)) return 'copy';
    if (level >= 2) return null;
    if (level < 1 && team.some((id) => carried.has(id))) return 'carried';
    return holds(team) ? null : answerWhy(tuning, obs, reads, who, reachable, team);
  };
  let level: 0 | 1 | 2 = 2;
  for (const l of [0, 1] as const) {
    const set = free.filter((c) => !dup(c.team) && whyAt(l)(c.team) === null); // 要有換得過去的隊
    if (set.length > 0 && Math.max(...set.map((c) => c.evid)) >= RESPOND_BAND * top) { level = l; break; }
  }
  if (level > 0) respondStats.relaxed++;
  const whyNot = whyAt(level);
  const fits = free.filter((c) => whyNot(c.team) === null);
  // 派西坐在成功的隊上：留得住整隊、又差不多乾淨的隊還在，就留著它。
  const sat = obs.myRole === 'percival' && hasRule(tuning, RULE_CORE) ? cores.filter((c) => c.includes(me)) : [];
  const keeps = (team: readonly string[]): boolean => sat.some((c) => c.every((id) => team.includes(id)));
  const cleanest = (cs: readonly Cand[]): number => Math.max(0, ...cs.map((c) => c.clean));
  const kept = fits.filter((c) => keeps(c.team));
  const stay = kept.length > 0 && cleanest(kept) >= RESPOND_BAND * cleanest(fits) - 1e-12;
  const why = (team: readonly string[]): RespondWhy | null => whyNot(team) ?? (stay && !keeps(team) && !proven(team) ? 'core' : null);
  const set = stay ? fits.filter((c) => keeps(c.team) || proven(c.team)) : fits;

  // e、f
  const supporters = (bits & RESPOND_SUPPORT) !== 0 && hasRule(tuning, RULE_SUPPORT) ? cores.map((c) => ({ core: c, by: supportersOf(obs, c) })) : [];
  const support = (team: readonly string[]): number => (supporters.some(({ core, by }) => core.every((id) => team.includes(id))
    && team.some((id) => id !== me && !core.includes(id)) && team.every((id) => id === me || core.includes(id) || (by.has(id) && who(id) !== 'red'))) ? 1 : 0);
  const n = obs.allPlayerIds.length;
  const at = obs.allPlayerIds.indexOf(me);
  const ends = (bits & RESPOND_STANCE) !== 0 && hasRule(tuning, RULE_STANCE) && (obs.failCount ?? 0) === 3 ? [obs.allPlayerIds[(at + 1) % n], obs.allPlayerIds[(at + 6) % n]] : [];
  const stance = (team: readonly string[]): number => {
    const on = ends.filter((id) => team.includes(id));
    if (on.length === 2) return cores.some((c) => on.every((id) => c.includes(id))) ? 0 : -1;
    const is = on.length === 0 ? 'undecided' : mine(on[0]);
    return is === 'red' ? -1 : is === 'good' ? 1 : 0;
  };
  const pref = (team: readonly string[]): number => support(team) + stance(team);
  for (const c of set) c.pref = pref(c.team);
  const topOk = Math.max(...set.map((c) => c.clean));
  const band = set.filter((c) => c.clean >= RESPOND_BAND * topOk - 1e-12);
  const low = (team: readonly string[]): boolean => missionInfo92(round, post.worlds, post.wts, team.reduce((m, id) => m | post.bitOf(id), 0)).clean < RESPOND_BAND * topOk - 1e-12;
  const swaps = band.filter((c) => !dup(c.team));
  const topPref = (cs: readonly Cand[]): number => Math.max(...cs.map((c) => c.pref));
  const lam = tuning.infoValue92 ?? 0;
  const score = (c: Cand): number => c.clean + lam * c.eig;
  const tie = (c: Cand): number => hash01(`${me}|${round}|${obs.failCount ?? 0}|${c.k}|respond`);
  const bestOf = (cs: readonly Cand[]): Cand | null => cs.filter((c) => c.pref === topPref(cs)).reduce<Cand | null>((a, b) => {
    if (!a) return b;
    const d = score(b) - score(a);
    return d > 1e-9 || (Math.abs(d) <= 1e-9 && tie(b) < tie(a)) ? b : a;
  }, null);
  const best = bestOf(swaps);
  const bestFor = (team: readonly string[]): Cand | null => bestOf(swaps.filter((c) => respondKeeps(obs, team, c.team)));
  const outranked = (team: readonly string[]): 'support' | 'stance' | null => {
    if (stands(team) || proven(team)) return null;
    const best = bestFor(team);
    if (!best || pref(team) >= best.pref) return null;
    // e 只管「成功的隊再加誰」：原本的隊沒有帶著整支成功的隊時，不為了支持者換過去。
    if (support(best.team) > 0 && !holds(team)) return null;
    return support(best.team) > support(team) ? 'support' : 'stance';
  };
  return { reads, level, ok: (t) => why(t) === null, why, pref, band: new Set(band.map((c) => c.k)), low, proven, best, bestFor, stands, dup, outranked };
}

/** 坐在梅林位置的忠臣（`seat`）為什麼不派這些隊裡的哪一隊；沒有開、或一隊都沒有拿掉 = null（梅林照舊）。 */
export function respondSeatWhy(tuning: Readonly<Partial<AgentTuning>>, seat: PlayerObservation, teams: readonly (readonly string[])[]): RespondSet['why'] | null {
  const why = respondSet(tuning, seat, teams)?.why;
  return why && teams.some((t) => why(t) !== null) ? why : null;
}

/** 帶自己、過了閘門的隊（派西第 1 局不帶拇指的裁定照守，和 `infoTeam92` 同一條）。 */
function gatedTeams(tuning: Readonly<AgentTuning>, obs: PlayerObservation, size: number, allowed: Allowed): string[][] {
  const me = obs.myPlayerId;
  const barred = obs.myRole === 'percival' ? percivalR1Banned(obs, tuning) : new Set<string>();
  return combos(obs.allPlayerIds.filter((id) => id !== me && !barred.has(id)), size - 1).map((fill) => [me, ...fill]).filter(allowed);
}

/**
 * 後面的步驟（資訊量，`pick`）：照原本的閘門挑的隊合、而且差不多乾淨就用它（下限那一位關著時只看合不合）；不合才在合的隊裡重挑，不換成新的照派。
 * 忠臣原本派的是「成功的隊＋自己」就留著。不適用時就是原本的那一步。
 */
export function respondStep(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed, pick: (gate: Allowed) => AgentAction): AgentAction {
  const raw = pick(allowed);
  if (raw === action || raw.type !== 'team_select' || action.type !== 'team_select' || !respondApplies(tuning, obs) || !hasContext(obs)) return raw;
  const set = respondSet(tuning, obs, gatedTeams(tuning, obs, action.teamIds.length, allowed));
  if (!set) return raw;
  const fits = (team: readonly string[]): boolean => set.stands(team) || (hasRule(tuning, RULE_FLOOR) ? set.band.has(key(team)) : set.ok(team));
  if (fits(raw.teamIds)) return raw;
  if (set.stands(action.teamIds)) return action;
  const next = pick((team) => allowed(team) && fits(team) && !set.dup(team) && respondKeeps(obs, raw.teamIds, team));
  // 換不到留著成功隊的隊：不換。
  if (next.type === 'team_select' && !respondKeeps(obs, raw.teamIds, next.teamIds)) return raw;
  // 沒有可以換的就留著原本的隊；原本的隊是照派、而資訊量本來會離開它時，不因為這裡擋住就留在照派上。
  if (next !== action || !set.dup(action.teamIds) || set.dup(raw.teamIds)) return next;
  const best = set.bestFor(raw.teamIds);
  return best ? { type: 'team_select', teamIds: best.team } : raw;
}

/** 區間判斷法、派西的候選要不要篩（位元 4）。 */
export function respondPools(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  return ((tuning.respondLead ?? 0) & RESPOND_POOLS) !== 0 && respondApplies(tuning, obs);
}

/**
 * 區間判斷法、派西的候選：留下合的；全部不合時照舊。`why` = 沒留下的是哪一條（沒有在篩 = null）。
 * 兩個方法都不是只看整體乾不乾淨（派西先選世界、忠臣先選比較重的那條路），所以 `pick`（不篩時挑的隊）合就照舊；不合才換，
 * 而且只在合的隊裡差不多乾淨的那些裡換——換隊是這裡造成的，不能換成髒很多的，也不換成新的照派。
 * `out` = `pick` 為什麼換掉（沒有換 = null；理由寫這個）。`fresh`：手上的隊是這個開關換出來的，`pick` 是照派也換掉。
 */
export function respondPool<T>(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, items: T[], teamOf: (x: T) => readonly string[], pick: readonly string[] | null = null, fresh = false, on = true): { items: T[]; out: RespondOut | null; dup: Allowed } {
  const all = { items, out: null, dup: (): boolean => false };
  if (!on || !respondPools(tuning, obs)) return all;
  const set = respondSet(tuning, obs, items.map(teamOf));
  if (!set) return all;
  // e、f 只排忠臣的先後。
  const why = pick === null ? null : set.why(pick) ?? (fresh && set.dup(pick) ? 'copy' : null) ?? (obs.myRole === 'loyal' ? set.outranked(pick) : null);
  if (pick !== null && why === null) return all;
  const ok = items.filter((x) => set.band.has(key(teamOf(x))) && !set.dup(teamOf(x)) && (pick === null || respondKeeps(obs, pick, teamOf(x))));
  const top = Math.max(...ok.map((x) => set.pref(teamOf(x))));
  const first = obs.myRole === 'loyal' ? ok.filter((x) => set.pref(teamOf(x)) === top || set.proven(teamOf(x))) : ok;
  if (ok.length === 0) return all;
  return { items: first.length > 0 ? first : ok, out: pick && why ? { team: [...pick], why, prev: set.reads[set.reads.length - 1] ?? null } : null, dup: set.dup };
}

/** 最後一步換出來的隊（記陣列本身）：後面的區間判斷法不把它再換成照派。 */
const replaced = new WeakSet<readonly string[]>();
export function markRespondTeam(team: readonly string[]): void { replaced.add(team); }
export function isRespondTeam(team: readonly string[]): boolean { return replaced.has(team); }

/** 照讀法本來會派、這裡換掉的隊：哪一隊、哪一條、上家是誰。 */
export interface RespondOut { team: string[]; why: RespondWhy; prev: RespondLeaderRead | null }

/** `RespondOut` 的白話（派西、忠臣共用）；沒有換 = 空字串。 */
export function respondOutText(obs: PlayerObservation, r: RespondOut | null | undefined): string {
  if (!r) return '';
  const digits = (ids: readonly string[]): string => ids.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((x, y) => x - y).map((n) => n % 10).join('、');
  const him = r.prev ? `${digits([r.prev.leader])}家` : '上家';
  const TXT: Partial<Record<RespondWhy, string>> = {
    copy: '這一局有人派過、還沒成功，不重派，也不只是把隊長換成自己',
    core: '會拆掉自己出過、成功的那一隊，所以不派',
    carried: '帶了這一局已經被三個隊長帶過的人，所以不派',
    oppose: `${r.prev?.rejected ? `${him}派的${digits(r.prev.team)}家，隊上有兩個人以上反對，` : ''}${him}讀起來像紅方，不帶他，他帶的人也只留站得住的，所以不派`,
    extend: `${him}讀起來是好人，只留他的人、沒有加新的人，所以不派`,
    respect: `還看不出${him}是誰，他的人不全留，所以不派`,
    span: `從${him}跳過的同一個區間拿了兩個人，所以不派`,
    unnamed: '全是這一局沒人提過的人，前面的隊長又不是每個都像紅方，所以不派',
    support: '成功的隊再加人，先加支持過那一隊的人，所以不派',
    stance: '再沒過就是強制局，先對下一家和下一局的尾家表態，所以不派',
  };
  return `照讀法本來會選${digits(r.team)}家；${TXT[r.why] ?? '沒有回應到前面隊長派的人，所以不派'}`;
}

/** `loyalFlowPick`、`loyalR2View` 的「完全反向」：這個開關開著時由 b、c 決定可不可以反對，這裡不擋。b 關著時只有 g 認出來的上家不擋。 */
export function respondReversed(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, reversed: boolean): boolean {
  if (!reversed || !respondApplies(tuning, obs)) return reversed;
  if (hasRule(tuning, RULE_IDENTITY)) return false;
  const last = hasRule(tuning, RULE_REJECTED) ? respondRead(tuning, obs).slice(-1)[0] : undefined;
  return last?.rejected !== true;
}

/** 「不只換隊長」由 a 管時，舊的 `exactCopy93` 不用再看；a 的那一位關著就照舊。 */
export function respondOwnsCopy(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  return hasRule(tuning, RULE_SWAP) && respondApplies(tuning, obs);
}

/** `loyalFresh43`：第 1 家讀起來像紅方（而且那一條開著）→ 可以整組反對，不必留他的人。 */
export function respondOpposesFirst(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (!respondApplies(tuning, obs)) return false;
  const first = respondRead(tuning, obs)[0];
  return first !== undefined && first.identity === 'red' && answers(tuning, first);
}

/**
 * 梅林照派成功的隊（隊上有他看得到的紅，站長准的例外）、但鐵邏輯閘門會換掉其中一個人 → 換完就不是照派了，不變量 INV-M1 不准再帶看得到的紅。
 * 第 1、2 局的回應一變，自我對戰就走得到這種局面（種子 7102 的第 4 局），所以這個開關在這張桌開著時，閘門之前先換成不帶看得到的紅、也過得了閘門的隊；
 * `merlinSwapNarrow` = 1：閘門換完的隊本來就准（不帶看得到的紅；還是照派成功的隊；第 83 回合的把關，站長 11/26 准梅林非強制的第 3、4 局帶一個）就照閘門的，
 * 只有真的會違反 INV-M1 時才先換。
 * `merlinSwapNarrow` = 2（預設）：閘門反正要換隊，換完卻還帶著看得到的紅（第 83 回合只准帶、沒有要他帶）→ 有乾淨又合規則的隊就換成它；
 * 閘門換完剛好是坐在他位置的忠臣會派的隊時照閘門的（故意跟忠臣一樣）。原本的隊自己過得了閘門就不動。
 * 找不到就照舊。關著時不動（和以前一樣）：只差在第 4 局，那一局要兩張失敗，帶一個看得到的紅不一定會輸；拿掉他量起來梅林被刺中的比較多。
 */
export function respondMerlinSwap(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, action: AgentAction, loyalTeam?: () => readonly string[] | null): AgentAction {
  const table = (tuning.goLike56 ?? 0) > 0 ? RESPOND_HUMAN : RESPOND_BOT;
  if (((tuning.respondLead ?? 0) & table) === 0 || !hasRule(tuning, RULES_ALL) || (obs.allPlayerIds ?? []).length !== 10) return action;
  if (action.type !== 'team_select' || obs.gamePhase !== 'team_select' || obs.myRole !== 'merlin' || (obs.seatTeam ?? obs.myTeam) !== 'good') return action;
  const cover = (obs.currentRound ?? 1) <= 2 && (obs.failCount ?? 0) < 4;
  const seen = (t: readonly string[]): boolean => t.some((id) => obs.knownEvils.includes(id));
  if (cover || !seen(action.teamIds)) return action;
  const narrow = tuning.merlinSwapNarrow ?? 0;
  if (narrow > 0) {
    const gate = ironFixTeam(obs, action.teamIds);
    if (!seen(gate)) return action;
    const loyal = narrow >= 2 && !sameTeam(gate, action.teamIds) ? loyalTeam?.() ?? null : null;
    const keep = narrow < 2 || sameTeam(gate, action.teamIds) || (loyal !== null && sameTeam(loyal, gate));
    if (keep && (merlinReuseProposal(obs, gate) || gatedThumb83Exempt(tuning as Readonly<AgentTuning>, obs, gate))) return action;
  }
  const t = ironFixTeam(obs, action.teamIds, (x) => !seen(x));
  return seen(t) ? action : { type: 'team_select', teamIds: t };
}

/**
 * 1-1：全場第一隊把其他座位切成差不多大的區間（wiki-205、wiki-26；給後面的人回應的空間），5、0 少帶一點（權重同派西的 1-1）。
 * 只在自己覺得差不多乾淨的隊裡挑，所以不會每次都一樣；抽法固定在自己這一次的看法上（重播會抽到同一隊）。
 */
function regionsTeam(tuning: Readonly<AgentTuning>, obs: PlayerObservation, teams: readonly string[][]): string[] | null {
  const post = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0 || teams.length === 0) return null;
  const n = obs.allPlayerIds.length;
  const at = obs.allPlayerIds.indexOf(obs.myPlayerId);
  const clean = teams.map((t) => missionInfo92(1, post.worlds, post.wts, t.reduce((m, id) => m | post.bitOf(id), 0)).clean);
  const top = Math.max(...clean);
  const weigh = (team: readonly string[]): number => {
    const off = team.map((id) => (obs.allPlayerIds.indexOf(id) - at + n) % n).sort((x, y) => x - y);
    const gaps = off.map((o, i) => (i + 1 < off.length ? off[i + 1] : n) - o - 1);
    return off.reduce((w, o) => w * (PERCIVAL_R1_SELF_WEIGHTS[o] ?? 1), 1) * 2 ** (Math.min(...gaps) - Math.max(...gaps));
  };
  const pool = teams.map((team, i) => ({ team, w: clean[i] >= RESPOND_BAND * top ? weigh(team) : 0 })).filter((x) => x.w > 0);
  const total = pool.reduce((a, x) => a + x.w, 0);
  let u = hash01(`${obs.myPlayerId}|regions|${clean.map((c) => c.toFixed(9)).join(',')}`) * total;
  for (const x of pool) { u -= x.w; if (u <= 0) return x.team; }
  return pool.length > 0 ? pool[pool.length - 1].team : null;
}

/** 最後一步：原本的隊合、又差不多乾淨就留著，不然換成合的隊裡最好的。不適用、沒有可換的隊時回傳原本的動作（同一個物件）。 */
export function respondLeadTeam(tuning: Readonly<AgentTuning>, obs: PlayerObservation, action: AgentAction, allowed: Allowed): { action: AgentAction; why: RespondWhy | null; set: RespondSet | null } {
  const same = { action, why: null, set: null };
  if (action.type !== 'team_select' || !respondApplies(tuning, obs)) return same;
  const round = obs.currentRound ?? 1;
  const size = AVALON_CONFIG[obs.playerCount]?.questTeams[round - 1] ?? 0;
  if (action.teamIds.length !== size) return same;
  if (round === 1 && earlierOf(obs).length === 0) {
    if (((tuning.respondLead ?? 0) & RESPOND_REGIONS) === 0 || obs.myRole !== 'loyal') return same;
    const t = regionsTeam(tuning, obs, gatedTeams(tuning, obs, size, allowed));
    return t && key(t) !== key(action.teamIds) ? { action: { type: 'team_select', teamIds: t }, why: 'regions', set: null } : same;
  }
  const set = respondSet(tuning, obs, gatedTeams(tuning, obs, size, allowed));
  if (!set) return same;
  respondStats.seen++;
  if (set.proven(action.teamIds) || set.stands(action.teamIds)) return same;
  const why = set.why(action.teamIds) ?? (hasRule(tuning, RULE_FLOOR) && set.low(action.teamIds) ? 'clean' : null) ?? set.outranked(action.teamIds);
  const best = why === null ? null : set.bestFor(action.teamIds);
  if (why === null || !best || best.k === key(action.teamIds)) return same;
  respondStats.changed++;
  return { action: { type: 'team_select', teamIds: best.team }, why, set };
}
