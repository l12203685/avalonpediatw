/**
 * 鐵邏輯的動作閘門（站長 2026-12-05；規則與讀法在 `IronRead.ts`，清單在 `docs/ai/iron_logic_full.md`）。
 *
 * 百科AI 的每一個派隊、投票、湖中選人，都要過「第三方讀我的主觀視角」這一關（`IronView.teamRules`／`voteRules`／`lakeTargetRules`）：
 *   - 藍方（梅林、派西、忠臣）：一律不違反，沒有例外（強制局也一樣）；只當閘門的規則（R-OVER／V-OVER：外白太多）也算。
 *   - 紅方：會被讀成鐵紅的違反不做，除了兩個例外（`ironExemption`）——
 *       exposed  自己已經是鐵紅（公開的任務／湖或之前的讀法）：再讀一次也沒有新資訊；
 *       win      刻意出手而且值得：這一隊一定失敗（隊上自己認得的紅——自己＋看得到的隊友——夠這一局失敗，或自己的確定層證明
 *                一定失敗），而且這一隊一定會出任務（強制局）或紅方已經兩敗（通過就是第三敗、直接贏）。百科 wiki-206 的「尾家紅方故意表壞」、站長 11/30 的紅方兩敗例外。
 *     只當閘門的規則（外白太多）不會被讀成鐵紅，紅方不受限。
 *
 * 和 `IronLogic.ts` 的兩道閘門同一級：**沒有開關**，任何 AgentTuning、AI騎士、環境變數都關不掉（`enforceIronRules` 在
 * `ForwardAgent.decide`、`HeuristicAgent.act`、`KnightAgent.act`、模擬瓦騎士作答的最後一步無條件執行；湖在 `LakePolicy` 的入口）。
 * 不變量 INV-IR-T／V／L（`invariants/catalog.ts`）在 CI 檢查。
 */
import type { AgentAction, PlayerObservation } from './types';
import { buildCertainty, buildPublicCertainty, type CertaintyView } from './belief/Certainty';
import { seatTeamSafe } from './belief/referencePosterior';
import { IRON_GATE_ONLY, PROTECT_SOFT, endorsedThisRound, failsRequiredOf, ironViewNow, type IronRule, type IronView } from './IronRead';
import { exposedRed, nonForced, observerTeamBreach } from './ObserverRules';
import { teamGateBreach } from './LogicGates';
import { provenReds } from './ProvenRed';

/** 決策紀錄（ForwardAgent 的 summary、explain.ts）裡表示「鐵邏輯閘門換掉了這個動作」的字。 */
export const IRON_TRACE = '鐵邏輯（第三方讀主觀視角）';

/** 診斷計數（不影響決策）。 */
export const ironGateStats = { teamFixed: 0, teamNoFix: 0, voteFixed: 0, lakeFixed: 0, declareFixed: 0 };

export type IronExemption = 'exposed' | 'win';

const campOf = (obs: PlayerObservation): 'good' | 'evil' => obs.seatTeam ?? obs.myTeam;

/** 紅方的例外（藍方永遠 null）。 */
export function ironExemption(obs: PlayerObservation, team: readonly string[], view: IronView = ironViewNow(obs)): IronExemption | null {
  if (campOf(obs) !== 'evil') return null;
  const me = obs.myPlayerId;
  if (view.exposed(me)) return 'exposed';
  const round = obs.currentRound ?? 1;
  const forced = (obs.failCount ?? 0) >= 4 && obs.gamePhase === 'team_select';
  const fails = (obs.questResults ?? []).filter((r) => r === 'fail').length;
  if (!forced && fails < 2) return null;
  // 這一隊一定失敗：自己認得的紅夠，或自己（紅方、含視野）的確定層證明一定失敗（例：看不到的奧伯倫一定在隊上）。
  const known = team.filter((id) => id === me || obs.knownEvils.includes(id)).length;
  if (known >= failsRequiredOf(obs, round)) return 'win';
  try {
    return buildCertainty(obs).provablyFailable(team, round) ? 'win' : null;
  } catch {
    return null;
  }
}

/**
 * 這一個座位要守的規則：藍方全部；紅方只守會被讀成鐵紅的（不守只當閘門的外白規則；保護局隊上確定的紅不到需要的失敗張數時，
 * 派隊、投票的規則也不會被讀成鐵紅）。
 */
export function bindingRules(obs: PlayerObservation, rules: readonly IronRule[], team: readonly string[] = [], view?: IronView): IronRule[] {
  if (campOf(obs) !== 'evil') return [...rules];
  let r = rules.filter((x) => !IRON_GATE_ONLY.has(x));
  const f = failsRequiredOf(obs, obs.currentRound ?? 1);
  if (f >= 2 && r.length > 0 && r.every((x) => PROTECT_SOFT.has(x)) && !(view ?? ironViewNow(obs)).certainReds(obs.myPlayerId, team, f)) r = [];
  return r;
}

/** 隊長 `obs.myPlayerId` 派 `team` 違反、而且沒有例外的規則（空 = 可以派）。 */
export function ironTeamBreach(obs: PlayerObservation, team: readonly string[], view: IronView = ironViewNow(obs)): IronRule[] {
  const me = obs.myPlayerId;
  const r = bindingRules(obs, view.teamRules(me, team, endorsedThisRound(obs, me)).rules, team, view);
  if (r.length === 0 || ironExemption(obs, team, view)) return [];
  return r;
}

/** `obs.myPlayerId` 贊成目前提議違反、而且沒有例外的規則（空 = 可以贊成）。強制局不投票。 */
export function ironVoteBreach(obs: PlayerObservation, view?: IronView): IronRule[] {
  if ((obs.failCount ?? 0) >= 4) return [];
  const team = obs.proposedTeam ?? [];
  if (team.length === 0) return [];
  const v = view ?? ironViewNow(obs);
  const me = obs.myPlayerId;
  const r = bindingRules(obs, v.voteRules(me, team, endorsedThisRound(obs, me)).rules, team, v);
  if (r.length === 0 || ironExemption(obs, team, v)) return [];
  return r;
}

/** 還湖：上一湖說持湖者壞。 */
function returnSpot(obs: PlayerObservation): boolean {
  const lakes = obs.lakeHistory ?? [];
  const last = lakes[lakes.length - 1];
  return !!last && last.declaredClaim === 'evil' && last.targetId === obs.myPlayerId;
}

/** 湖的人選：拿掉違反的目標（拿完沒人時不拿；自己已經是鐵紅時不拿）。 */
export function ironLakeTargets(obs: PlayerObservation, validTargets: readonly string[]): string[] {
  if (validTargets.length === 0) return [...validTargets];
  const view = ironViewNow(obs);
  const me = obs.myPlayerId;
  if (view.worlds.length === 0 || view.exposed(me)) return [...validTargets];
  const back = returnSpot(obs);
  const kept = validTargets.filter((t) => view.lakeTargetRules(me, t, back).length === 0);
  if (kept.length === 0 || kept.length === validTargets.length) return [...validTargets];
  ironGateStats.lakeFixed++;
  return kept;
}

function combos<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick = (start: number, acc: T[]): void => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i <= items.length - (k - acc.length); i++) { acc.push(items[i]); pick(i + 1, acc); acc.pop(); }
  };
  pick(0, []);
  return out;
}

function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h / 4294967296;
}

/** 表壞認定規則管不管這一次派隊（和 `observerFixTeam`、INV-SB-* 同一個條件）：強制局不管；公開紀錄已經證明是紅的隊長不管。 */
export function observerTeamRuleApplies(obs: PlayerObservation, pub: CertaintyView = buildPublicCertainty(obs)): boolean {
  return nonForced(obs) && !exposedRed(obs, pub);
}

/**
 * 「證明一定會過」的唯一定義（`keepProvenTeam`、AI騎士那一層、閘門的例外都用這一個），不是「機率很高」。四個條件都要：
 *   - 自己的確定層每一種可能裡，隊上的紅都不到要輸的張數；
 *   - 推的時候沒有放掉慣例（`conventionsDropped`）：有人的行為和慣例對不上，推出來的就不算證明；
 *   - 公開紀錄沒有說這隊不能派（`observerTeamBreach`：公開必敗、被湖鏈支配、有公開確定的紅），公開必敗優先——
 *     只在表壞認定規則管得到的時候（`observerTeamRuleApplies`）：強制局、已經被公開讀成紅的隊長，守那條規則也不會有人更信他，照自己的證明派；
 *   - 隊上沒有已經證明的紅（第 4 局要兩張失敗，帶一個證明的紅「會過」也不行）。
 * 證明還是靠這一桌守慣例（好人湖不說謊、兩敗後紅方不拖延），不是絕對的。
 */
export function surelyPasses(obs: PlayerObservation, team: readonly string[]): boolean {
  const own = buildCertainty(obs);
  if (own.conventionsDropped) return false;
  const worlds = own.worlds('L1*');
  const mask = own.maskOf(team);
  const need = failsRequiredOf(obs, obs.currentRound ?? 1);
  if (worlds.length === 0 || !worlds.every((w) => own.idsOf(w & mask).length < need)) return false;
  const reds = provenReds(obs);
  if (team.some((id) => reds.includes(id))) return false;
  const pub = buildPublicCertainty(obs);
  return !observerTeamRuleApplies(obs, pub) || observerTeamBreach(obs, team, pub) === null;
}

/**
 * 任何一步要自己換上一隊時，那一隊一定要守的硬規則（鐵邏輯以外的）：表壞認定規則（管得到的時候，INV-SB-*）、
 * 藍方自己確定層的一定失敗（INV-T1、INV-K2）與湖鏈支配（INV-K1）、已經證明的紅（INV-PR1）。閘門只修鐵邏輯，後面沒有人再修這些。
 * 不看 AgentTuning；梅林看得到的紅（INV-M1）的例外要看開關，在 `Round83.merlinTeamKeepsM1`。
 */
export function hardTeamRules(obs: PlayerObservation): (t: readonly string[]) => boolean {
  const good = campOf(obs) === 'good';
  const own = good ? buildCertainty(obs) : null;
  const proven = good ? provenReds(obs) : [];
  const pub = buildPublicCertainty(obs);
  const round = obs.currentRound ?? 1;
  const obsOn = observerTeamRuleApplies(obs, pub);
  return (t) => {
    if (obsOn && observerTeamBreach(obs, t, pub) !== null) return false;
    if (own && teamGateBreach(obs, own, t, round, { teamDominance: true, mustFail: true }) !== null) return false;
    return !t.some((id) => proven.includes(id));
  };
}

/**
 * 換隊時每一個候選隊都要過的檢查（鐵邏輯＋表壞認定規則＋藍方自己的閘門）；同一份給 `ironFixTeam` 與 `ironAnyCompliantTeam`。
 * `from` = 原本的隊：紅方兩勝、藍方原本的隊自己證明一定會過時，換上的隊也要證明一定會過（派錯一次就輸，wiki-207）；一支都沒有 → 照原本的（私人的真相優先）。
 */
function teamChecker(obs: PlayerObservation, view: IronView, from: readonly string[] = []): (t: readonly string[]) => boolean {
  const good = campOf(obs) === 'good';
  const own = good ? buildCertainty(obs) : null;
  const proven = good ? provenReds(obs) : [];
  const pub = buildPublicCertainty(obs);
  const round = obs.currentRound ?? 1;
  const obsOn = observerTeamRuleApplies(obs, pub);
  const mustPass = good && from.length > 0 && (obs.questResults ?? []).filter((r) => r === 'fail').length >= 2 && surelyPasses(obs, from);
  return (t) => {
    if (mustPass && !surelyPasses(obs, t)) return false;
    if (ironTeamBreach(obs, t, view).length > 0) return false;
    if (obsOn && observerTeamBreach(obs, t, pub) !== null) return false;
    if (own) {
      if (teamGateBreach(obs, own, t, round, { teamDominance: true, mustFail: true }) !== null) return false;
      if (t.some((id) => proven.includes(id))) return false;
    }
    return true;
  };
}

/**
 * 藍方派西第 1 局（看得到一或兩根不同的姆指；只有一根＝莫甘娜沒開、一定是梅林，一樣不加）換隊時的姆指規則（#545；docs/avalon-wiki/角色/派西維爾.md〈派西維爾要點〉）：
 * 換出來的隊不加原本沒有的姆指，原本沒有夾住姆指（同一根姆指兩側鄰座都在隊上）就不夾。回傳依序放寬的過濾：先兩條都守，再只守不加姆指
 * （不加姆指比不夾重要）；不是這種局面 → 空陣列（不限制）。
 * 沒有開關：只看原本的隊（上游各層已經照自己的開關挑過），閘門不會比原本的隊多帶姆指。
 */
function percivalR1ThumbFilters(obs: PlayerObservation, team: readonly string[]): ((t: readonly string[]) => boolean)[] {
  const thumbs = obs.knownWizards ?? [];
  if (campOf(obs) !== 'good' || obs.myRole !== 'percival' || (obs.currentRound ?? 1) !== 1) return [];
  if (!(thumbs.length === 1 || (thumbs.length === 2 && thumbs[0] !== thumbs[1])) || !thumbs.every((id) => obs.allPlayerIds.includes(id))) return [];
  const ids = obs.allPlayerIds;
  const n = ids.length;
  // 夾姆指只看兩根姆指的情形（和 `BotTeamPadding`、`PercivalR1Lead` 一樣）。
  const sandwiches = (t: readonly string[]): boolean => thumbs.length === 2 && thumbs.some((th) => {
    const i = ids.indexOf(th);
    return t.includes(ids[(i + n - 1) % n]) && t.includes(ids[(i + 1) % n]);
  });
  const origSandwich = sandwiches(team);
  const noAddedThumb = (t: readonly string[]): boolean => !t.some((id) => thumbs.includes(id) && !team.includes(id));
  return [(t: readonly string[]): boolean => noAddedThumb(t) && (origSandwich || !sandwiches(t)), noAddedThumb];
}

/** 換隊的一個候選：會成功的機率、全好的機率（百萬分之幾；紅方 0；只有保護局兩個才不同）、和原本的重疊、雜湊。 */
interface Repair { t: string[]; p: number; c: number; s: number; h: number }

/**
 * 隊長的提議違反鐵邏輯 → 換成同樣人數、不違反的隊：原本有放自己就放自己；藍方挑自己看起來最會成功的（`seatTeamSafe`），一樣會成功就挑比較乾淨的，還是同分才比
 * 和原本的隊重疊多少，同分照局面雜湊（固定、不用亂數）。紅方照舊只比重疊（自己是紅，不照「最乾淨」挑）。
 * 換的隊也要過表壞認定規則（非強制）與藍方自己的閘門（一定失敗、湖鏈支配、證明的紅、梅林看到的紅）。找不到就照原本的（計數）——
 * 那是鐵邏輯（公開＋自己是好人）和自己的私人資訊（自己的湖、梅林的視野）衝突：私人的真相優先（A0），不派自己證明的紅。
 * `first`：先只在這種隊裡找，沒有才照上面的順序（閘門自己不傳；`respondMerlinSwap` 用）。
 */
export function ironFixTeam(obs: PlayerObservation, team: readonly string[], first?: (t: readonly string[]) => boolean): string[] {
  const view = ironViewNow(obs);
  if (view.worlds.length === 0 || ironTeamBreach(obs, team, view).length === 0) return [...team];
  const me = obs.myPlayerId;
  const good = campOf(obs) === 'good';
  const keepSeen = team.some((id) => obs.knownEvils.includes(id));
  const round = obs.currentRound ?? 1;
  const withMe = team.includes(me);
  const orig = new Set(team);
  const knownRedsIn = (t: readonly string[]): number => t.filter((id) => id === me || obs.knownEvils.includes(id)).length;
  const origReds = knownRedsIn(team);
  const ok = teamChecker(obs, view, team);
  const fails = failsRequiredOf(obs, round);
  const search = (keep: ((t: readonly string[]) => boolean) | null): Repair | null => {
    let best: Repair | null = null;
    for (const t of combos(obs.allPlayerIds, team.length)) {
      if (withMe && !t.includes(me)) continue;
      if (good && obs.myRole === 'merlin' && !keepSeen && t.some((id) => obs.knownEvils.includes(id))) continue;
      if (keep && !keep(t)) continue;
      if (!ok(t)) continue;
      // 紅方：盡量保留原本帶的紅（同分時）。
      const s = t.filter((id) => orig.has(id)).length * 2 + (good ? 0 : (knownRedsIn(t) === origReds ? 1 : 0));
      const h = hash01(`${me}|${round}|${obs.failCount ?? 0}|${[...t].sort().join(',')}|iron`);
      const safe = (n: number): number => (good ? Math.round((seatTeamSafe(obs, t, n) ?? 0) * 1e6) : 0);
      const p = safe(fails);
      const c = fails > 1 ? safe(1) : p;
      const d = best ? p - best.p || c - best.c || s - best.s || best.h - h : 1;
      if (d > 0) best = { t, p, c, s, h };
    }
    return best;
  };
  // 派西第 1 局的姆指規則先守（依序放寬）；沒有任何一隊守得住才只看鐵邏輯（鐵邏輯優先）。
  let best: Repair | null = null;
  for (const keep of [...(first ? [first] : []), ...percivalR1ThumbFilters(obs, team), null]) {
    best = search(keep);
    if (best) break;
  }
  if (!best) { ironGateStats.teamNoFix++; return [...team]; }
  ironGateStats.teamFixed++;
  return best.t;
}

/**
 * 有沒有任何一隊（同樣人數；`withMe` 時要有自己）同時過鐵邏輯與自己的閘門（同 `ironFixTeam` 的候選條件）。
 * 沒有 = 不變量與量測的「沒有任何一隊」例外（鐵邏輯和自己的私人資訊衝突，或根本沒有不違反的隊）。`from` = 送出的隊（同 `teamChecker`）。
 */
export function ironAnyCompliantTeam(obs: PlayerObservation, size: number, withMe: boolean, view: IronView = ironViewNow(obs), from: readonly string[] = []): boolean {
  const me = obs.myPlayerId;
  const ok = teamChecker(obs, view, from);
  return combos(obs.allPlayerIds, size).some((t) => (!withMe || t.includes(me)) && ok(t));
}

/** 投票：贊成會違反 → 反對。 */
export function ironFixVote(obs: PlayerObservation, vote: boolean): boolean {
  if (!vote) return vote;
  if (ironVoteBreach(obs).length === 0) return vote;
  ironGateStats.voteFixed++;
  return false;
}

/** 湖的最後一步：選的人違反 → 換成不違反的人（照局面雜湊挑，固定）。 */
export function ironFixLake(obs: PlayerObservation, validTargets: readonly string[] | undefined, target: string): string {
  try {
    const valid = validTargets && validTargets.length > 0 ? validTargets : null;
    if (!valid) return target;
    const kept = ironLakeTargets(obs, valid);
    if (kept.includes(target) || kept.length === valid.length) return target;
    let best = kept[0];
    let bh = Infinity;
    for (const t of kept) {
      const h = hash01(`${obs.myPlayerId}|${obs.currentRound ?? 0}|${t}|ironLake`);
      if (h < bh) { bh = h; best = t; }
    }
    return best;
  } catch {
    return target;
  }
}

/**
 * 紅方持湖的宣告：說了會和自己的主觀視角矛盾（L-DECL：說鐵紅是好、說鐵好是壞）→ 換成另一個說法。藍方照實說（A0，不碰）。
 * 自己已經是鐵紅時不管。
 */
export function ironFixDeclare<C extends 'good' | 'evil' | null>(obs: PlayerObservation, targetId: string, claim: C): C | 'good' | 'evil' {
  try {
    if (campOf(obs) !== 'evil' || (claim !== 'good' && claim !== 'evil')) return claim;
    const view = ironViewNow(obs);
    const me = obs.myPlayerId;
    if (view.worlds.length === 0 || view.exposed(me)) return claim;
    if (view.declareRules(me, targetId, claim).length === 0) return claim;
    const other = claim === 'good' ? 'evil' : 'good';
    if (view.declareRules(me, targetId, other).length > 0) return claim;
    ironGateStats.declareFixed++;
    return other;
  } catch {
    return claim;
  }
}

/** 任何一個動作套鐵邏輯閘門（決策的最後一步）。其他種類的動作照舊。沒有開關。 */
export function enforceIronRules(obs: PlayerObservation, action: AgentAction): AgentAction {
  try {
    if (action.type === 'team_select' && obs.gamePhase === 'team_select') {
      const t = ironFixTeam(obs, action.teamIds);
      return [...t].sort().join(',') === [...action.teamIds].sort().join(',') ? action : { type: 'team_select', teamIds: t };
    }
    if (action.type === 'team_vote' && obs.gamePhase === 'team_vote') {
      const v = ironFixVote(obs, action.vote);
      return v === action.vote ? action : { type: 'team_vote', vote: v };
    }
  } catch {
    return action;
  }
  return action;
}
