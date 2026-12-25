/**
 * 忠臣的區間判斷法（2026-12-16，Edward「149外白 如果多好(最多一壞) => 0偏壞 / 149外白 如果多壞(至少二壞) => 0偏好」
 * 「因此 最後 26 這個區間 不管走哪條路 都是最多一壞 => 必可以選至少一個」；方法 S1–S8 見 docs/ai/LOYAL_VIEW.md §15）。
 *
 * 忠臣（10 人局）當隊長時：後驗（忠臣視角的資訊流，`loyalFlowView`）讀成區間（`belief/intervalView.ts`）——錨點（出過失敗的隊）、
 * 綁在錨點上的那群人有幾壞切兩條路、每條路誰偏好偏壞、那群人的光譜、兩條路都成立的不變量；每條路守住不變量各提一隊，派比較重的那條路的隊
 * （不把兩條路的人湊成一隊），分數差不多時照容錯、光譜。和派西共用同一套（派西 = 這一套 ＋ 姆指的兩個世界，`PercivalFlowLead.ts` 位元 32）。
 *
 * 投票（位元 2，spec S8「Same pick for loyal votes」）：同一套讀法——提的隊守住不變量、而且在比較重的那條路上和我自己會派的隊差不多乾淨 → 同意；
 * 提的隊破了不變量（帶「至少 n 壞」那群人、兩條路都偏壞的人，或只在一條路上乾淨）而且在那條路上明顯比較髒 → 反對；其他照原本的票（平滑：只在讀法說得很清楚時才改票）。
 *
 * 不走：沒有可以分的群組（沒有錨點、或每一種切法都有一邊份量太輕）；投票第 1、2 局也不走（沒有異常票）。強制局、紅方兩勝或好人兩勝的局、第 1 局
 * 只有派隊走，而且要開下面的位元（投票照舊不走）。
 *
 * 2026-12-24 補完（#678；`docs/ai/LOYAL_VIEW.md` §23）。只管派隊：
 *   位元 4 = 多兩種錨點：最近一支乾淨的隊全好還是有人藏（wiki-207 紅藍紅、wiki-222 §五）、湖說的話信不信；
 *   位元 8 = 第 1 局：話說得最多的那位前面的隊長是好人還是壞人，各走到底（wiki-90、wiki-32、wiki-106）；不照抄他的隊，也不整隊反過來；
 *   位元 16 = 來源（跟著誰派卻開紅、我坐過的失敗隊、好幾位隊長帶到的同一群人；被結果推翻的不要），和送出前最後檢查「你的四壞在哪裡」：
 *     最說得通的幾組四壞裡，要有一組整隊全好，不然換一隊；
 *   位元 32 = 強制局、有一方兩勝、第 5 局也走；
 *   位元 64 = 兩條路差不多可能時，只在兩條路自己的隊裡挑，不拼第三支（wiki-26、wiki-175）；輸不起的局（位元 32）例外，比的是兩支隊哪一支比較穩——只保證換上的隊不比原本的隊不穩，不保證是所有隊裡最穩的。
 * 開了任何一個新位元，剛成功的隊（或加上自己）不拆，自己本來就在上面、多帶一個人時也整隊留著，除非證明裡面有壞人（站長 11/03）。整隊的下限（`teamFloor`）還是最後一步。
 */
import { isRespondTeam, respondOutText, respondPool, respondPools, respondReversed, respondStands, type RespondOut } from './RespondLead';
import { AVALON_CONFIG } from '@avalon/shared';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { bayesOptionsOf, bayesWorlds } from './belief/BayesBelief';
import { sameTeam } from './belief/relayGroups';
import { cleanUnderLikely, INTERVAL_FAR, INTERVAL_PATH, INTERVAL_SAFE_CLEAN, INTERVAL_SPECTRUM_TOL, INTERVAL_TIE_TOL, intervalBoundText, intervalLateText, intervalPick, intervalPlain, intervalSeats, intervalSideText, intervalView, type IntervalBranches, type IntervalCandidate, type IntervalPickResult, type IntervalPosterior, type IntervalView } from './belief/intervalView';
import { keepOwnTeamApprove488 } from './GoodLeadConsistent';
import { isGoodReuseExact } from './GoodReuseExact';
import { ironTeamBreach } from './IronGate';
import { ironViewNow } from './IronRead';
import { failCards } from './missionFacts';
import { provenRedBar } from './ProvenRed';
import { r4KeepGuard } from './R4MatchPoint';
import { r1Split85Applies, r1SplitCore85 } from './Round85';
import { tailFirstApplies } from './TailFirstVote';

/** 位元 1 = 派隊。 */
export const LOYAL_INTERVAL_TEAM = 1;
/** 位元 2 = 投票（同一套讀法）。 */
export const LOYAL_INTERVAL_VOTE = 2;
/** 位元 4 = 乾淨的隊、湖說的話也是錨點。 */
export const LOYAL_INTERVAL_ANCHORS = 4;
/** 位元 8 = 第 1 局照前面隊長的身分分兩條路。 */
export const LOYAL_INTERVAL_ROUND1 = 8;
/** 位元 16 = 來源、最後檢查四壞在哪裡。 */
export const LOYAL_INTERVAL_FOUR = 16;
/** 位元 32 = 強制局、有一方兩勝、第 5 局。 */
export const LOYAL_INTERVAL_LATE = 32;
/** 位元 64 = 兩條路差不多時只挑兩條路自己的隊。 */
export const LOYAL_INTERVAL_EVEN = 64;
const NEW_BITS = LOYAL_INTERVAL_ANCHORS | LOYAL_INTERVAL_ROUND1 | LOYAL_INTERVAL_FOUR | LOYAL_INTERVAL_LATE | LOYAL_INTERVAL_EVEN;
const bitsOf = (tuning: Readonly<Partial<AgentTuning>>): number => Math.round(tuning.loyalInterval ?? 0);
/** 投票：提的隊在比較重的那條路上的乾淨 ≥ (1 − 這個比例) × 那條路最好的隊 → 算「和我會派的差不多」。 */
export const LOYAL_INTERVAL_VOTE_NEAR = 0.15;
/** 投票：提的隊破了不變量，而且在那條路上的乾淨 < 這個比例 × 最好的隊 → 反對。 */
export const LOYAL_INTERVAL_VOTE_FAR = 0.5;

/**
 * 容錯的例外：一隊只在一條路上沒守住——那條路上乾淨不到 `INTERVAL_SAFE_CLEAN`（一定或幾乎一定有壞人）、另一條路上還可能乾淨、不帶要避開的人
 * （`intervalBoldSide`）——而且兩條路照份量一起看，乾淨的程度到「守得住兩條路的隊裡最可靠的那一隊」（`bestSafeOverall`，不只方法挑的那一隊）的這麼多倍
 * → 派這隊。投票用同一個基準（`loyalIntervalVoteRead`）。
 * 例：第 1 局 578 全成功、第 2 局隊長 6 家，1 家派過 1-1 的 157。照「157 有幾壞」分兩條路時，5678 在「157 至少二壞」那條路上一定有壞人；
 * 守得住兩條路的隊都得拆掉成功的隊（最可靠的兩隊把 5 換成 9 或 0，兩條路一起看都比 5 可疑得多），裡面最可靠的那一隊兩條路一起看乾淨的程度
 * 也不到 5678 的一半（`IntervalView.test.ts` 釘著）。這時守住兩條路不是容錯，是把成功的隊拆掉
 * （Edward〈平滑〉：好人決策要平滑容錯、忠臣視角說得通；拆掉成功的隊、帶更可疑的人反而說不通）。
 * 2026-12-17 自對戰：只照「守住兩條路」挑，忠臣在第 2 局第 1 局成功之後只有 7 成留著成功的三個人、帶紅的比例 65%（關掉方法時 56%）。
 */
export const LOYAL_INTERVAL_BOLD = INTERVAL_FAR;

export interface LoyalIntervalPick {
  team: string[];
  view: IntervalView;
  result: IntervalPickResult<IntervalCandidate>;
  /** 容錯的例外（`LOYAL_INTERVAL_BOLD`）：派的隊只在 `bold.side` 那條路上不乾淨（`certain` = 那條路上一定有壞人）。 */
  bold?: { side: 'low' | 'high'; certain: boolean };
  /** 強制局、有一方兩勝、第 5 局（位元 32 才會走到）。 */
  late: boolean;
  /** 兩條路差不多可能、只挑兩條路自己的隊（位元 64）。 */
  even: boolean;
  /** 不派的隊，因為真的送出的隊也差不多穩：替分不出的一對選邊（位元 16）；第 1 局照抄前面隊長的隊、或整隊反過來（位元 8）。 */
  barred: (team: readonly string[]) => boolean;
  /** 同上，但不看有沒有差不多穩的隊可以換（`barred` 沒有用上時，方法挑的可能就是這種隊）。 */
  shy: (team: readonly string[]) => boolean;
  /** 因為分不出、兩個都不帶的那幾對（沒有 = 空）。 */
  pairs: string[][];
  /** 兩條路 [low, high] 各自更好、卻沒有拿來挑的那一隊和原因（沒有 = null）。 */
  left: [IntervalLeftOut | null, IntervalLeftOut | null];
  /** [low, high] 提的隊真的是那條路上最乾淨的隊（照所有可以派的隊；說明用）。 */
  cleanest: boolean[];
  /** 第 1、2 局：照這個方法本來會挑、因為回應前面的隊長換掉的隊（說明用）。 */
  respondOut?: RespondOut;
  /** 有 `respondOut` 時：不回應的話這個方法挑的，和哪些隊是照派。 */
  unanswered?: { free: LoyalIntervalPick; dup: (team: readonly string[]) => boolean };
}

/** 沒有拿來挑的隊：照抄、整隊反過來、替分不出的一對選邊、拆了剛成功的隊、紅藍紅沿用第 2 局的隊、比原本的隊容易兩個壞人同車、兩條路合起來不夠穩、不在回應得了上家的隊裡（`respondLead`）。 */
export interface IntervalLeftOut { team: string[]; why: 'copy' | 'reverse' | 'pair' | 'core' | 'rbr' | 'two' | 'loose' | 'respond'; ids: string[] }

/** 這一步真的把隊換掉的原因（決定的當下記的，說明照它寫）。 */
export type LoyalIntervalSwap =
  /** 照區間判斷法換。 */
  | { why: 'path'; team: string[]; pick: LoyalIntervalPick }
  /** 最後檢查：最說得通的幾組四壞裡，原本的隊每一組都有壞人 → 換成有一組整隊全好的隊；`reds` = 那一組四壞。 */
  | { why: 'four'; team: string[]; from: string[]; reds: string[] };

/**
 * 容錯的例外夠不夠格：不帶要避開的人、只在一條路上沒守住（乾淨不到 `INTERVAL_SAFE_CLEAN`）、另一條路上還可能乾淨（至少 `INTERVAL_SAFE_CLEAN`）。
 * 回傳沒守住的那條路，和那條路上是不是一定有壞人（乾淨 = 0；不是 = 幾乎一定）；不夠格 = null。
 * （Gemini 審查 2026-12-18 第二輪：只收乾淨 = 0 的隊時，[0.04, 0.90] 比 [0, 0.80] 兩條路都好卻不夠格。）
 */
export function intervalBoldSide(view: IntervalView, team: readonly string[]): { side: 'low' | 'high'; certain: boolean } | null {
  if (!view.primary || view.safe(team) || !view.clear(team)) return null;
  const c = view.cleanIn(team);
  if (c[0] < INTERVAL_SAFE_CLEAN && c[1] >= INTERVAL_SAFE_CLEAN) return { side: 'low', certain: c[0] <= 1e-9 };
  if (c[1] < INTERVAL_SAFE_CLEAN && c[0] >= INTERVAL_SAFE_CLEAN) return { side: 'high', certain: c[1] <= 1e-9 };
  return null;
}

/** 守得住兩條路的隊裡，兩條路一起看最可靠的程度（沒有 = 0）。 */
function bestSafeOverall(view: IntervalView, teams: readonly (readonly string[])[]): number {
  return Math.max(0, ...teams.filter((t) => view.safe(t)).map((t) => intervalOverallClean(view, t)));
}

/** 兩條路照份量一起看的乾淨程度。 */
export function intervalOverallClean(view: IntervalView, team: readonly string[]): number {
  if (!view.primary) return 0;
  const c = view.cleanIn(team);
  return view.primary.low.weight * c[0] + view.primary.high.weight * c[1];
}

/** 診斷計數（不影響決策；解釋重播不算）。 */
export const loyalIntervalStats = { decisions: 0, kept: 0, replaced: 0, votes: 0, toApprove: 0, toReject: 0 };

/** 這一個決定要不要走。 */
export function loyalIntervalApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (((tuning.loyalInterval ?? 0) & LOYAL_INTERVAL_TEAM) === 0) return false;
  if (obs.gamePhase !== 'team_select' || obs.currentLeader !== obs.myPlayerId) return false;
  return loyalIntervalState(obs, bitsOf(tuning));
}

/** 投票這一個決定要不要走（位元 2；隊長投自己的隊照舊）。 */
export function loyalIntervalVoteApplies(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): boolean {
  if (((tuning.loyalInterval ?? 0) & LOYAL_INTERVAL_VOTE) === 0) return false;
  if (obs.gamePhase !== 'team_vote' || obs.currentLeader === obs.myPlayerId || (obs.proposedTeam ?? []).length === 0) return false;
  // 第 1、2 局沒有異常票（Edward 2026-04-24「R1~R2 是不能有異常票的」）：在隊上一定同意、隊外一定反對，讀法沒有票可以改。
  if ((obs.currentRound ?? 1) <= 2) return false;
  // 這一步只比眼前這隊和自己會派的隊、不看尾家：`tailFirstVote` 管的票讓給它（#678）。
  if (tailFirstApplies(tuning, obs)) return false;
  return loyalIntervalState(obs);
}

/** 共用的局面條件：10 人局的忠臣、第 2 局起、不是強制局、沒有一方兩勝；派隊時（`bits`）位元 8 加第 1 局、位元 32 加強制局和有一方兩勝。 */
function loyalIntervalState(obs: PlayerObservation, bits = 0): boolean {
  if (obs.myRole !== 'loyal' || (obs.seatTeam ?? obs.myTeam) !== 'good' || obs.publicLoyalView === true) return false;
  if (obs.playerCount !== 10 || (obs.allPlayerIds ?? []).length !== 10) return false;
  const round = obs.currentRound ?? 1;
  const late = (bits & LOYAL_INTERVAL_LATE) !== 0;
  if (round < 2 && (bits & LOYAL_INTERVAL_ROUND1) === 0) return false;
  if ((obs.failCount ?? 0) >= 4 && !late) return false;
  if (late) return true;
  // 好人兩勝（藏梅林放第一）、紅方兩勝（只看開不開藍）照舊：wiki-207，派西也一樣不走。
  return !someTwoWins(obs);
}

/** 所有帶自己的隊（不帶確定紅、不違反鐵邏輯）；`withMe` = false：所有隊（投票時比「我會派的隊」用，隊長的隊不一定有我）。 */
export function teamsWithMe(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, size: number, withMe = true): string[][] {
  const me = withMe ? obs.myPlayerId : null;
  const others = obs.allPlayerIds.filter((id) => id !== me);
  const view = ironViewNow(obs);
  const bar = new Set(provenRedBar(tuning, obs));
  const out: string[][] = [];
  const pick = (start: number, acc: string[]): void => {
    if (acc.length === size - (me ? 1 : 0)) {
      const team = me ? [me, ...acc] : [...acc];
      if (team.some((id) => bar.has(id))) return;
      if (ironTeamBreach(obs, team, view).length > 0) return;
      out.push(team);
      return;
    }
    for (let i = start; i < others.length; i++) { acc.push(others[i]); pick(i + 1, acc); acc.pop(); }
  };
  pick(0, []);
  return out;
}

/** 剛成功（沒有失敗牌）的那支隊；沒有、或證明裡面有壞人 = null。 */
export function succeededCore(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): string[] | null {
  const last = (obs.questHistory ?? []).find((q) => q.round === (obs.currentRound ?? 1) - 1);
  if (!last || failCards(last) > 0) return null;
  const bar = provenRedBar(tuning, obs);
  return last.team.some((id) => bar.includes(id)) ? null : [...last.team];
}

/** 剛成功的那支隊整隊都在這一隊上（人數一樣，或多帶人）。 */
export function keepsSucceeded(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[]): boolean {
  const core = succeededCore(tuning, obs);
  return core !== null && core.every((id) => team.includes(id));
}

/** 剛成功（沒有失敗牌）的那支隊，或它加上自己（站長 11/03「2890 已經成功過」）；證明裡面有壞人的不算。 */
export function justSucceededTeam(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[]): boolean {
  const core = succeededCore(tuning, obs);
  if (!core || (!sameTeam(team, core) && !(!core.includes(obs.myPlayerId) && sameTeam(team, [obs.myPlayerId, ...core])))) return false;
  const bar = provenRedBar(tuning, obs);
  return !team.some((id) => bar.includes(id));
}

/** 同分時的先後：照座位相對自己的位置打散，不偏向哪個座位號碼。 */
export function placeHash(obs: PlayerObservation, team: readonly string[], salt = 'interval'): number {
  const ids = obs.allPlayerIds;
  const me = ids.indexOf(obs.myPlayerId);
  const at = team.map((id) => (ids.indexOf(id) - me + ids.length) % ids.length).sort((a, b) => a - b).join('.');
  let h = 0x811c9dc5;
  for (const ch of `${obs.currentRound}|${obs.failCount ?? 0}|${at}|${salt}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h;
}

/** 有一方兩勝。 */
function someTwoWins(obs: PlayerObservation): boolean {
  const done = obs.questResults ?? [];
  return done.filter((r) => r === 'success').length >= 2 || done.filter((r) => r === 'fail').length >= 2;
}

/** 湖說壞人的一對：兩個人的 P(紅) 差在這以內才算分不出（wiki-57 說的是公開資訊下可以互換的兩個人）。 */
export const LOYAL_INTERVAL_PAIR = 0.2;

/**
 * 湖說壞人的那一對（說的人、被說的人）：一定有一個壞人，公開資訊分不出是誰（wiki-57〈無奈區間〉）。有自己、有人已經證明是紅的、
 * 或任務、派票已經讀得出誰比較像壞人的（差超過 `LOYAL_INTERVAL_PAIR`）不算：照讀法選，不把讀成好人的一起丟掉。
 */
function lakePairs(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, post: IntervalPosterior): string[][] {
  const total = post.wts.reduce((a, x) => a + x, 0);
  const red = (id: string): number => post.worlds.reduce((a, w, i) => ((w & post.bitOf(id)) !== 0 ? a + post.wts[i] : a), 0) / total;
  const bar = provenRedBar(tuning, obs);
  return (obs.lakeHistory ?? []).filter((l) => l.declaredClaim === 'evil').map((l) => [l.holderId, l.targetId])
    .filter((p) => !p.includes(obs.myPlayerId) && !p.some((id) => bar.includes(id)) && Math.abs(red(p[0]) - red(p[1])) <= LOYAL_INTERVAL_PAIR);
}

/** 新位元開著時多守的：原本的隊整隊留著剛成功的隊時，換的隊也要留著（只能換多帶的人）；紅藍紅、紅方兩勝的第 4 局照 `r4KeepGuard`。 */
function pickGuard(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, sent: readonly string[] | null): (t: readonly string[]) => IntervalLeftOut['why'] | null {
  if ((bitsOf(tuning) & NEW_BITS) === 0 || !sent) return () => null;
  const core = keepsSucceeded(tuning, obs, sent);
  const keep = r4KeepGuard(tuning as Readonly<AgentTuning>, obs, sent, bayesOptionsOf(tuning), 0);
  const r2 = (obs.questHistory ?? []).find((q) => q.round === 2)?.team ?? [];
  const rbr = (tuning.wcRbrR4WC ?? 0) > 0 && (obs.questResults ?? []).join() === 'fail,success,fail' && !r2.every((id) => sent.includes(id));
  return (t) => (core && !keepsSucceeded(tuning, obs, t) ? 'core' : keep === null || keep(t) ? null : rbr && r2.every((id) => t.includes(id)) ? 'rbr' : 'two');
}

/** 兩條路差不多可能，而且位元 64 開著。 */
const evenPaths = (view: IntervalView, bits: number): boolean => (bits & LOYAL_INTERVAL_EVEN) !== 0 && view.primary !== null
  && Math.max(view.primary.low.weight, view.primary.high.weight) < INTERVAL_PATH;

/** 區間判斷法挑的隊（沒有可以分的群組 = null）。`sent`：前面步驟的隊（第 4 局的規則拿它比）。 */
export function loyalIntervalPick(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, sent: readonly string[] | null = null): LoyalIntervalPick | null {
  const bits = bitsOf(tuning);
  const round = obs.currentRound ?? 1;
  const size = AVALON_CONFIG[obs.playerCount]?.questTeams[round - 1] ?? 0;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  if (!(size > 0) || size > obs.allPlayerIds.length) return null;
  const post = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0 || post.wts.length !== post.worlds.length) return null;
  const guard = pickGuard(tuning, obs, sent);
  const legal = teamsWithMe(tuning, obs, size);
  const teams = legal.filter((t) => guard(t) === null);
  if (teams.length === 0) return null;
  const branches: IntervalBranches = { anchors: (bits & LOYAL_INTERVAL_ANCHORS) !== 0, leaders: (bits & LOYAL_INTERVAL_ROUND1) !== 0, sources: (bits & LOYAL_INTERVAL_FOUR) !== 0 };
  const view = intervalView(post, obs, { teams, need, branches });
  if (!view.primary) return null;
  // 第 1 局回應前面的隊長：至少留一位派過的人或他隊上的人（站在別的隊長那邊也算），不整隊反過來（上家讀起來像紅方、`respondLead` 准許整組反對時不擋）。
  const g = view.primary.group;
  const spoke = new Set((g.kind === 'leader' ? obs.voteHistory ?? [] : []).flatMap((v) => (v.leader === obs.myPlayerId ? [] : [v.leader, ...v.team])));
  const answers = (t: readonly string[]): boolean => !respondReversed(tuning, obs, !t.some((id) => id !== obs.myPlayerId && spoke.has(id)));
  const seatOrder = (t: readonly string[]): string => t.map((id) => obs.allPlayerIds.indexOf(id)).sort((a, b) => a - b).map((n) => String.fromCharCode(65 + n)).join('');
  // 同分時不用亂數：新位元開著照相對位置打散，關著照舊（座位序）。
  const order = (bits & NEW_BITS) !== 0 ? (t: readonly string[]): string => `${String(placeHash(obs, t)).padStart(10, '0')}${seatOrder(t)}` : seatOrder;
  const late = round >= 5 || (obs.failCount ?? 0) >= 4 || someTwoWins(obs);
  // 分不出的一對留著「兩個裡一個」：不選邊的隊差不多穩時，不為了選邊帶其中一個（也不把已經定下來的區間翻掉去湊）。
  const pairs = (bits & LOYAL_INTERVAL_FOUR) !== 0 ? lakePairs(tuning, obs, post) : [];
  const takes = (t: readonly string[]): boolean => pairs.some((q) => q.some((id) => t.includes(id)));
  const copied = g.kind === 'leader' ? (obs.voteHistory ?? []).filter((v) => v.round === 1).map((v) => v.team) : [];
  const fresh = (t: readonly string[]): boolean => answers(t) && !copied.some((x) => sameTeam(x, t));
  // 強制局派了就出：只看哪一隊穩，不為了不照抄換隊。
  const reply = g.kind === 'leader' && !late;
  const bar = (t: readonly string[]): boolean => (takes(t) || (reply && !fresh(t))) && !justSucceededTeam(tuning, obs, t);
  // 第 1、2 局：方法挑的隊回應不了上家時，只在回應得了的隊裡再挑一次（`respondLead`，RespondLead.ts）——區間判斷法不把照派找回來。
  const pickFrom = (items: readonly string[][]): LoyalIntervalPick | null => {
    const leftOut = (t: readonly string[], barred: (x: readonly string[]) => boolean): IntervalLeftOut => {
      const why = guard(t);
      if (why !== null) return { team: [...t], why, ids: [] };
      if (!barred(t)) return { team: [...t], why: items.includes(t as string[]) ? 'loose' : 'respond', ids: [] };
      const by = (obs.voteHistory ?? []).filter((v) => reply && v.round === 1 && sameTeam(v.team, t)).map((v) => v.leader);
      if (by.length > 0) return { team: [...t], why: 'copy', ids: [...new Set(by)] };
      if (reply && !answers(t)) return { team: [...t], why: 'reverse', ids: [] };
      const on = pairs.flat().filter((id) => t.includes(id));
      return { team: [...t], why: 'pair', ids: [...new Set(on)] };
    };
    const choose = (barred: (t: readonly string[]) => boolean, apart: string[][], from: readonly string[][] = items): LoyalIntervalPick | null =>
      chooseAmong(view, from.filter((t) => !barred(t)), legal, (t) => leftOut(t, barred), order, bits, { late, barred, shy: bar, pairs: apart });
    const free = choose(() => false, []);
    if (!free || (pairs.length === 0 && !reply)) return free;
    // 不照抄、不選邊的門檻看真的送出的隊：不管這一條時會送出的（原本的隊或方法挑的）本來就可以派，就不用管；
    // 要管時，換上的隊不能明顯比較不穩（輸不起的局要一樣穩，`INTERVAL_SPECTRUM_TOL`）；那條路最好的隊不夠穩，就只從夠穩的隊裡再挑一次，都沒有就算了。
    const out = sent && loyalIntervalStays(tuning, obs, sent, free, false) ? sent : free.team;
    if (!bar(out)) return free;
    const floor = Math.max(intervalOverallClean(view, out), sent ? intervalOverallClean(view, sent) : 0) * (1 - (late ? INTERVAL_SPECTRUM_TOL : INTERVAL_TIE_TOL));
    const steady = (t: readonly string[]): boolean => intervalOverallClean(view, t) >= floor - 1e-12;
    const p = choose(bar, pairs);
    return p && steady(p.team) ? p : choose(bar, pairs, items.filter(steady)) ?? free;
  };
  const p = pickFrom(teams);
  if (!p || !respondPools(tuning, obs)) return p;
  const pool = respondPool(tuning, obs, teams, (t) => t, p.team, sent !== null && isRespondTeam(sent));
  const r = pool.out ? pickFrom(pool.items) : null;
  return r ? { ...r, respondOut: pool.out ?? undefined, unanswered: { free: p, dup: pool.dup } } : p;
}

/** 從 `teams` 裡照方法挑（含容錯的例外）；`legal` = 所有可以派的隊，`leftOut` = 沒有拿來挑的原因（說明用）。 */
function chooseAmong(
  view: IntervalView,
  teams: readonly string[][],
  legal: readonly string[][],
  leftOut: (t: readonly string[]) => IntervalLeftOut | null,
  order: (t: readonly string[]) => string,
  bits: number,
  how: Pick<LoyalIntervalPick, 'late' | 'barred' | 'shy' | 'pairs'>,
): LoyalIntervalPick | null {
  const { late, barred, shy, pairs } = how;
  const cands: IntervalCandidate[] = teams.map((team) => ({ team, byPath: view.cleanIn(team) }));
  const result = intervalPick(view, cands, (a, b) => order(a.team) < order(b.team), { safe: view.safe, ownTeams: (bits & LOYAL_INTERVAL_EVEN) !== 0, late });
  if (!result) return null;
  // 每條路上，比挑出來的那隊更好、卻沒有拿來挑的隊裡最好的。
  const pool = teams.length === legal.length ? [] : legal.some((t) => view.safe(t)) ? legal.filter((t) => view.safe(t)) : legal;
  const left = result.proposals.map((c, j) => {
    let best: readonly string[] | null = null;
    for (const t of c ? pool : []) {
      const x = view.cleanIn(t)[j];
      const y = view.cleanIn(best ?? c!.team)[j];
      if (x > y + 1e-9 || (best !== null && x >= y - 1e-9 && order(t) < order(best))) best = t;
    }
    return best && leftOut(best);
  }) as LoyalIntervalPick['left'];
  const cleanest = result.proposals.map((c, j) => !c || !legal.some((t) => view.cleanIn(t)[j] > view.cleanIn(c.team)[j] + 1e-9));
  // 容錯的例外（`LOYAL_INTERVAL_BOLD`）：方法挑的隊守住兩條路時，找只在一條路上沒守住（一定或幾乎一定有壞人）、兩條路一起看可靠得多的隊。
  // 方法挑的隊自己沒守住（沒有守得住的隊）時不用例外：那時沒有「守住兩條路的隊」可以比。
  const even = evenPaths(view, bits) && !late;
  // 兩條路差不多可能（位元 64）也不用：只派兩條路自己的隊，例外的隊是第三支。輸不起的局照舊只看哪一隊穩。
  if (!view.safe(result.pick.team) || even) return { team: [...result.pick.team], view, result, late, even, barred, shy, pairs, left, cleanest };
  // 和投票同一個基準：守得住兩條路的隊裡兩條路一起看最可靠的那一隊（不只方法挑的那一隊）。
  const floor = bestSafeOverall(view, cands.map((c) => c.team)) * (late ? 1 : LOYAL_INTERVAL_BOLD) - 1e-12;
  let bold: { c: IntervalCandidate; e: number; b: { side: 'low' | 'high'; certain: boolean } } | null = null;
  for (const c of cands) {
    const b = intervalBoldSide(view, c.team);
    if (!b) continue;
    const e = intervalOverallClean(view, c.team);
    if (e < floor || (late && e <= intervalOverallClean(view, result.pick.team) + 1e-12)) continue;
    if (!bold || e > bold.e + 1e-12 || (Math.abs(e - bold.e) <= 1e-12 && order(c.team) < order(bold.c.team))) bold = { c, e, b };
  }
  if (bold) return { team: [...bold.c.team], view, result, bold: bold.b, late, even, barred, shy, pairs, left, cleanest };
  return { team: [...result.pick.team], view, result, late, even, barred, shy, pairs, left, cleanest };
}

/** 送出前最後檢查（位元 16）：`team` 在最說得通的幾組四壞裡每一組都有壞人時，換成有一組整隊全好、最可能過的隊。不用換、或 `team` 就是剛成功的隊 = null。 */
function fourRedsSwap(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, team: readonly string[], shy: LoyalIntervalPick['shy']): LoyalIntervalSwap | null {
  if ((bitsOf(tuning) & LOYAL_INTERVAL_FOUR) === 0 || justSucceededTeam(tuning, obs, team)) return null;
  const post: IntervalPosterior = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0 || post.wts.length !== post.worlds.length) return null;
  const ids = obs.allPlayerIds;
  if (cleanUnderLikely(post, ids, team) !== null) return null;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[(obs.currentRound ?? 1) - 1] ?? 1;
  const pass = (t: readonly string[]): number => {
    const m = t.reduce((x, id) => x | post.bitOf(id), 0);
    let p = 0;
    post.worlds.forEach((w, i) => { let n = 0; for (let y = w & m; y; y &= y - 1) n++; if (n < need) p += post.wts[i]; });
    return p;
  };
  const guard = pickGuard(tuning, obs, team);
  // 換上的隊不能比較不會過（第 4 局容許一個不確定的人，全好和會過不是同一件事）。
  const mine = pass(team);
  type Four = { team: string[]; p: number; h: number; reds: string[] };
  // 照抄、整隊反過來、帶了分不出的一對的隊（`shy`）只在沒有別的隊時才用。
  let best: Four | null = null;
  let bestShy: Four | null = null;
  // 第 1、2 局：換上的隊也要回應得了上家。
  for (const t of respondPool(tuning, obs, teamsWithMe(tuning, obs, team.length), (x) => x).items) {
    if (guard(t) !== null) continue;
    const p = pass(t);
    const avoid = shy(t);
    const b: Four | null = avoid ? bestShy : best;
    if (p < mine - 1e-12 || (avoid && best) || (b && p < b.p - 1e-12)) continue;
    const reds = cleanUnderLikely(post, ids, t);
    if (reds === null) continue;
    const h = placeHash(obs, t);
    if (b && p <= b.p + 1e-12 && h >= b.h) continue;
    if (avoid) bestShy = { team: t, p, h, reds };
    else best = { team: t, p, h, reds };
  }
  const to: Four | null = best ?? bestShy;
  return to ? { why: 'four', team: to.team, from: [...team], reds: to.reds } : null;
}

/** 這一步要把 `sent` 換成哪一隊、為什麼；不換 = null。 */
export function loyalIntervalSwap(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, sent: readonly string[], record = false): LoyalIntervalSwap | null {
  // 剛成功的隊（或加上自己）不拆（站長 11/03）；證明裡面有壞人的不算剛成功的隊。
  if ((bitsOf(tuning) & NEW_BITS) !== 0 && justSucceededTeam(tuning, obs, sent)) return null;
  const p = loyalIntervalPick(tuning, obs, sent);
  if (record && p) loyalIntervalStats.decisions += 1;
  const taken = p !== null && !loyalIntervalStays(tuning, obs, sent, p, record);
  const last = fourRedsSwap(tuning, obs, taken ? p.team : sent, p ? p.shy : () => false);
  if (last) return sameTeam(last.team, sent) ? null : last;
  return taken ? { why: 'path', team: p.team, pick: p } : null;
}

/** 方法挑好隊之後，原本的隊還是照留。 */
function loyalIntervalStays(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, sent: readonly string[], p: LoyalIntervalPick, record: boolean): boolean {
  if (sameTeam(p.team, sent)) return true;
  // 回應上家換掉的是這個方法挑的隊：不換的話本來就會留著原本的隊時照留；忠臣的「成功的隊＋自己」也留。
  if (p.unanswered && (respondStands(obs, sent) || loyalIntervalKeeps(p.unanswered.free, sent))) return true;
  // 練習房的拆車（`r1Split85`，Round85.ts；百科回報 #RNJ9B5DRC）：前面的流程已經因為第 1 局的隊整隊坐在開紅的任務上而拆開時，
  // 區間判斷法不把整個第 1 局的隊找回來（關著或不在範圍內：照舊）。
  const core = r1Split85Applies(tuning as Readonly<AgentTuning>, obs) ? r1SplitCore85(obs, tuning.r1Split85Scope ?? 0) : null;
  const split = core !== null && core.every((id) => p.team.includes(id)) && !core.every((id) => sent.includes(id));
  // 原本的隊照同一套方法也說得通（守住不變量、在走的那條路上和方法挑的隊差不多乾淨）→ 留著（和投票同一條：自己會投同意的隊就不換；
  // 平滑：方法只在原本的隊說不通時才改。2026-12-16 真人重播：一律換成方法的隊，忠臣派隊顯著變差）。
  // 第 3 局 1:1，方法挑的就是剛成功的那一隊：照派（站長 11/03），不因為原本的隊也說得通就留著一支更動過的隊（`teamFloor` 位元 8；#656）。
  const resend = ((tuning.teamFloor ?? 0) & 8) !== 0 && obs.currentRound === 3 && isGoodReuseExact(tuning as Readonly<AgentTuning>, obs, p.team);
  const stays = split || (!resend && loyalIntervalKeeps(p, sent) && !p.unanswered?.dup(sent));
  if (record && stays) loyalIntervalStats.kept += 1;
  return stays;
}

/**
 * 後面的步驟（`selfCheck`）想把這一步送出的 `sent` 再換一次時，哪些隊換了不算推翻這一步：
 * 送到這一步來也會照留的隊（四壞檢查一樣要過）、不是這一次不派的隊（照抄、整隊反過來、替分不出的一對選邊、拆了剛成功的隊）；
 * `sent` 是這一步自己挑的（或四壞檢查換上的；`picked` = 直接當成是）時，兩條路合起來也不能比它不穩。這一步不管的決定都可以。
 */
export function loyalIntervalLeaves(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation, sent: readonly string[], picked = false): (team: readonly string[]) => boolean {
  if (!loyalIntervalApplies(tuning, obs)) return () => true;
  const p = loyalIntervalPick(tuning, obs, sent);
  const guard = pickGuard(tuning, obs, sent);
  const floor = p && (picked || sameTeam(p.team, sent) || !loyalIntervalStays(tuning, obs, sent, p, false)) ? intervalOverallClean(p.view, sent) - 1e-9 : 0;
  return (t) => guard(t) === null && !(p && (p.barred(t) || (p.shy(t) && !p.shy(sent)) || intervalOverallClean(p.view, t) < floor))
    && loyalIntervalSwap(tuning, obs, t) === null;
}

/** act0 的掛勾：走的時候換成區間判斷法挑的隊。 */
export function loyalIntervalTeam(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  action: AgentAction,
  opts: { record?: boolean } = {},
): AgentAction {
  if (action.type !== 'team_select' || !loyalIntervalApplies(tuning, obs)) return action;
  const record = opts.record !== false;
  const swap = loyalIntervalSwap(tuning, obs, action.teamIds, record);
  if (!swap) return action;
  if (record) loyalIntervalStats.replaced += 1;
  return { ...action, teamIds: swap.team };
}

/** 換隊的白話：照真的換掉它的那一條寫。 */
export function loyalIntervalSwapPlain(obs: PlayerObservation, s: LoyalIntervalSwap): string {
  if (s.why === 'path') return loyalIntervalPlain(obs, s.pick);
  return `送出前先問自己的四個壞人在哪裡：${intervalSeats(obs, s.from)}在它覺得最說得通的每一組四壞裡都帶到壞人，所以不派；四個壞人是${intervalSeats(obs, s.reds)}時，${intervalSeats(obs, s.team)}整隊全好，改派這隊`;
}

/** 原本的隊照區間判斷法說得通：守住不變量，而且在走的那條路上的乾淨 ≥ (1 − `LOYAL_INTERVAL_VOTE_NEAR`) × 方法挑的隊。 */
export function loyalIntervalKeeps(p: Pick<LoyalIntervalPick, 'team' | 'view' | 'result' | 'bold' | 'late' | 'even' | 'barred' | 'shy'>, team: readonly string[]): boolean {
  if (team.length !== p.team.length) return false;
  const mine = intervalOverallClean(p.view, team);
  const other = intervalOverallClean(p.view, p.team);
  // 輸不起的局只看哪一隊穩：換上的隊沒有比較穩就不換；只有原本的隊替分不出的一對選了邊時，一樣穩（`INTERVAL_SPECTRUM_TOL`）就換。
  if (p.late && mine * (p.barred(team) ? 1 - INTERVAL_SPECTRUM_TOL : 1) >= other - 1e-12) return true;
  if (p.barred(team)) return false;
  // 方法挑的是照抄（或整隊反過來、選了邊）的隊，原本的隊不是、也差不多穩：不為了它換。
  if (p.shy(p.team) && !p.shy(team) && mine >= other * (1 - INTERVAL_TIE_TOL) - 1e-12) return true;
  // 兩條路差不多可能：這一步自己不挑容錯例外的隊（那是第三支），可是原本的隊就夠格時也不拆（同一個基準）。
  if (p.even && intervalBoldSide(p.view, team) !== null && mine >= other * LOYAL_INTERVAL_BOLD - 1e-12) return true;
  // 容錯的例外：原本的隊不帶要避開的人、兩條路一起看和方法挑的隊差不多乾淨 → 留著。
  if (p.bold) return (p.view.safe(team) || intervalBoldSide(p.view, team) !== null) && mine >= other * (1 - LOYAL_INTERVAL_VOTE_NEAR) - 1e-12;
  if (!p.view.safe(team)) return false;
  // 分岔點是某幾家的身分（k = 0）：換上的隊兩條路合起來沒有比較穩，就不為了走到底而換。
  if (p.view.primary?.group.k === 0 && mine >= other - 1e-12) return true;
  // 兩條路差不多可能：方法比的是兩條路合起來，原本的隊也照同一個數比。
  if (p.result.because !== 'same' && p.result.because !== 'likely') return mine >= other * (1 - LOYAL_INTERVAL_VOTE_NEAR) - 1e-12;
  const j = p.result.side === 'low' ? 0 : 1;
  const best = p.view.cleanIn(p.team)[j];
  return p.view.cleanIn(team)[j] >= best * (1 - LOYAL_INTERVAL_VOTE_NEAR) - 1e-12;
}

/** 白話（覆盤的寫法：錨點、區間、光譜、不變量；不寫機率）。 */
export function loyalIntervalPlain(obs: PlayerObservation, p: LoyalIntervalPick): string {
  if (p.respondOut) return `${loyalIntervalPlain(obs, { ...p, respondOut: undefined, unanswered: undefined })}；${respondOutText(obs, p.respondOut)}`;
  if (p.bold && p.view.primary) {
    // 容錯的例外：先寫錨點、區間、光譜、不變量，再寫為什麼不派守住兩條路的隊。
    const g = p.view.primary.group;
    const extra = p.result.pick.team.filter((id) => !p.team.includes(id));
    const why = extra.length > 0 ? `要帶${intervalSeats(obs, extra)}` : '';
    return `忠臣照區間判斷：${intervalPlain(obs, p.view, null, null)}。守住兩條路的隊是${intervalSeats(obs, p.result.pick.team)}${why ? `，${why}` : ''}；`
      + `${intervalSeats(obs, p.team)}只有在${intervalSideText(obs, g, p.bold.side)}時${p.bold.certain ? '一定' : '幾乎一定'}有壞人，兩條路一起看比守得住兩條路的隊可靠${p.late ? `，${intervalLateText(obs)}` : '得多'}，派${intervalSeats(obs, p.team)}${twoFailText(obs)}`;
  }
  return `忠臣照區間判斷：${intervalPlain(obs, p.view, p.result, p.team, { left: p.left.map((x) => x && leftOutText(obs, x)), cleanest: p.cleanest })}${pairsText(obs, p)}${fourRedsText(obs, p)}${twoFailText(obs)}`;
}

/** 更好、卻沒有拿來挑的隊：為什麼。 */
function leftOutText(obs: PlayerObservation, x: IntervalLeftOut): string {
  const why = { copy: `${intervalSeats(obs, x.ids)}派過，不照抄`, reverse: '前面隊長的人一個都沒帶，等於整隊反過來', pair: `帶了分不出好壞的${intervalSeats(obs, x.ids)}`,
    core: '拆了剛成功的隊', rbr: '直接沿用第2局的隊', two: '比原本的隊容易讓兩個壞人同車', loose: '兩條路合起來不夠穩', respond: '不在回應得了前面隊長、又夠穩的隊裡' }[x.why];
  return `${intervalSeats(obs, x.team)}更好，可是${why}`;
}

/** 要兩張失敗的局：每條路比的是「隊上不到兩個壞人」，不是整隊全好。 */
const twoFailText = (obs: PlayerObservation): string => ((AVALON_CONFIG[obs.playerCount]?.questFailsRequired[(obs.currentRound ?? 1) - 1] ?? 1) >= 2
  ? '。這一局要兩張失敗才失敗，比的是不讓兩個紅方同車' : '');

/** 分不出的一對。 */
const pairsText = (obs: PlayerObservation, p: LoyalIntervalPick): string => p.pairs.filter((q) => !q.some((id) => p.team.includes(id))).map((q) => `。${intervalSeats(obs, q)}一定有一個壞人、分不出是誰，兩個都先不帶`).join('');

/** 走的那條路四個壞人放在哪裡（只有位元 16 以後的分岔點才寫：一塊一塊數，加起來四個）。 */
function fourRedsText(obs: PlayerObservation, p: LoyalIntervalPick): string {
  const kind = p.view.primary?.group.kind;
  if (kind === undefined || kind === 'anchor' || kind === 'white' || kind === 'team') return '';
  // 這條路上整隊全好的放法；沒有（第 4 局容許一個不確定的人）就不寫。
  const { parts } = p.view.branchReds(p.result.side, p.team);
  // 只有一塊（第 1 局還沒有任何任務）等於沒說。
  if (parts.length < 3) return '';
  const has = parts.filter((x) => x.reds > 0).map((x) => `${intervalSeats(obs, x.seats)}${['', '一', '兩', '三', '四'][x.reds]}個`);
  return has.length > 0 ? `。這條路上，這隊整隊全好時，最說得通的放法：壞人在${has.join('、')}` : '';
}

/** 投票的讀法（白話、測試用）。 */
export interface LoyalIntervalVoteRead {
  /** 照哪一條路（比較重的那條）。 */
  side: 'low' | 'high';
  /** 那條路的份量（白話：到 `INTERVAL_PATH` 才說「比較可能」）。 */
  weight: number;
  /** 提的隊在那條路上的乾淨、那條路上最好的隊的乾淨。 */
  clean: number;
  best: number;
  /** 提的隊守不守得住不變量。 */
  safe: boolean;
  /** 提的隊夠格當容錯的例外（`LOYAL_INTERVAL_BOLD`）：沒守住的那條路；不夠格 = null。 */
  bold: { side: 'low' | 'high'; certain: boolean } | null;
  /** 讀法會同意的隊（在隊上時）：守得住、和最好的差不多；或夠格的例外、和最好的例外差不多。 */
  approvable: boolean;
  /** 提的隊帶到確定的紅、或違反鐵邏輯。 */
  breach: boolean;
  /** 提的隊裡確定的紅（白話用）。 */
  proven: string[];
  /** 我在不在提的隊上。 */
  onTeam: boolean;
  /** 讀法給的票（null = 讀法說得不夠清楚，照原本的票）。 */
  vote: boolean | null;
  view: IntervalView;
}

/** 投票的讀法（沒有可以分的群組 = null）。 */
export function loyalIntervalVoteRead(tuning: Readonly<Partial<AgentTuning>>, obs: PlayerObservation): LoyalIntervalVoteRead | null {
  const team = obs.proposedTeam ?? [];
  const round = obs.currentRound ?? 1;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[round - 1] ?? 1;
  if (team.length === 0) return null;
  const post = bayesWorlds(obs, bayesOptionsOf(tuning));
  if (post.worlds.length === 0 || post.wts.length !== post.worlds.length) return null;
  const teams = teamsWithMe(tuning, obs, team.length, false);
  if (teams.length === 0) return null;
  const view = intervalView(post, obs, { teams, need });
  if (!view.primary) return null;
  const side: 'low' | 'high' = view.primary.high.weight > view.primary.low.weight ? 'high' : 'low';
  const j = side === 'low' ? 0 : 1;
  // `teams` 本來就不含帶到確定的紅、違反鐵邏輯的隊（`teamsWithMe`）：守得住的隊、沒有守得住的隊時退回的基準都不會是它們（#623）。
  const safeTeams = teams.filter((t) => view.safe(t));
  const best = Math.max(0, ...(safeTeams.length > 0 ? safeTeams : teams).map((t) => view.cleanIn(t)[j]));
  const clean = view.cleanIn(team)[j];
  // 提的隊帶到確定的紅、或違反鐵邏輯（和 `teamsWithMe` 同一個門）：不是「守住不變量」的隊（#619 第 4 點）。
  const bar = provenRedBar(tuning, obs);
  const proven = team.filter((id) => bar.includes(id));
  const breach = proven.length > 0 || ironTeamBreach(obs, [...team], ironViewNow(obs)).length > 0;
  const safe = !breach && view.safe(team);
  // 容錯的例外（和當隊長同一條，Gemini 審查 2026-12-18）：只在一條路上沒守住、兩條路一起看比守得住的隊可靠 1.5 倍以上 → 不反對；
  // 在隊上、而且和最好的例外差不多（`LOYAL_INTERVAL_VOTE_NEAR`）就同意。
  const floor = bestSafeOverall(view, safeTeams) * LOYAL_INTERVAL_BOLD - 1e-12;
  const boldOf = (t: readonly string[]): boolean => safeTeams.length > 0 && intervalBoldSide(view, t) !== null && intervalOverallClean(view, t) >= floor;
  const bold = !breach && boldOf(team) ? intervalBoldSide(view, team) : null;
  const bestBold = Math.max(0, ...teams.filter(boldOf).map((t) => intervalOverallClean(view, t)));
  const approvable = (bold !== null && intervalOverallClean(view, team) >= bestBold * (1 - LOYAL_INTERVAL_VOTE_NEAR) - 1e-12)
    || (safe && clean >= best * (1 - LOYAL_INTERVAL_VOTE_NEAR) - 1e-12);
  // 沒帶我的隊：讀法只會把同意改成反對、不會主動外白（#619 第 4 點：第 1、2 次提議在 15% 內就同意 = 主動外白，那是另一個決定）。
  const onTeam = team.includes(obs.myPlayerId);
  const vote = onTeam && approvable
    ? true
    : !safe && bold === null && clean < best * LOYAL_INTERVAL_VOTE_FAR - 1e-12 ? false : null;
  return { side, weight: j === 0 ? view.primary.low.weight : view.primary.high.weight, clean, best, safe, bold, approvable, breach, proven, onTeam, vote, view };
}

/** act0 的掛勾（投票）：讀法說得清楚而且和原本的票不同時換票。 */
export function loyalIntervalVote(
  tuning: Readonly<Partial<AgentTuning>>,
  obs: PlayerObservation,
  action: AgentAction,
  opts: { record?: boolean } = {},
): AgentAction {
  if (action.type !== 'team_vote' || !loyalIntervalVoteApplies(tuning, obs)) return action;
  const record = opts.record !== false;
  const r = loyalIntervalVoteRead(tuning, obs);
  if (!r) return action;
  if (record) loyalIntervalStats.votes += 1;
  if (r.vote === null || r.vote === action.vote) return action;
  // 自己這一局派過的隊被別人再派一次：不改成反對（`rules488` 位元 4）。
  if (!r.vote && keepOwnTeamApprove488(tuning, obs)) return action;
  if (record) { if (r.vote) loyalIntervalStats.toApprove += 1; else loyalIntervalStats.toReject += 1; }
  return { ...action, vote: r.vote };
}

/** 投票的白話（覆盤的寫法，不寫機率）。 */
export function loyalIntervalVotePlain(obs: PlayerObservation, r: LoyalIntervalVoteRead): string {
  const P = r.view.primary;
  if (!P) return '';
  const path = intervalSideText(obs, P.group, r.side);
  const team = intervalSeats(obs, obs.proposedTeam ?? []);
  // 份量到 `INTERVAL_PATH` 才說「比較可能」（每個動作只算一次的份量，`loyalFlowView` 位元 32）；不到就照實說兩條路差不多。
  const which = r.weight >= INTERVAL_PATH ? `${path}這條路比較可能` : `兩條路差不多可能，${path}這條路稍微重一點`;
  if (r.vote === null) {
    // 不在隊上、隊也說得通：讀法不讓我主動外白（Gemini 審查 2026-12-18：和「說不上好壞」分開寫）。
    if (!r.onTeam && r.approvable) return `忠臣照區間判斷投票：${which}；${team}說得通，但它不在隊上，不主動開外白，照原本的想法投`;
    // 夠格當例外、但比最好的例外差一截，而且沒守住的正是比較重的那條路（#623 第 3 點）：這條路上不是「說不上好壞」，是一定／幾乎一定有壞人。
    if (r.bold !== null && r.bold.side === r.side) {
      return `忠臣照區間判斷投票：${which}；${team}在這條路上${r.bold.certain ? '一定' : '幾乎一定'}有壞人，另一條路成立時才乾淨；兩條路一起看它比守住兩條路的隊可靠，所以讀法不反對，但還有明顯更好的隊，也不主動同意，照原本的想法投`;
    }
    return `忠臣照區間判斷投票：${which}；${team}在這條路上說不上明顯好或明顯壞，照原本的想法投`;
  }
  if (r.vote) {
    return r.bold !== null
      ? `忠臣照區間判斷投票：${which}；${team}只有在${intervalSideText(obs, P.group, r.bold.side)}時${r.bold.certain ? '一定' : '幾乎一定'}有壞人，兩條路一起看比守住兩條路的隊可靠得多，所以同意`
      : `忠臣照區間判斷投票：${which}；${team}不管走哪條路都還可能乾淨，在這條路上和它自己會派的隊差不多，所以同意`;
  }
  return `忠臣照區間判斷投票：${which}；${rejectWhy(obs, r, team)}，所以反對`;
}

/** 讀法為什麼反對這一隊：帶了誰（確定是壞人的、不管走哪條路都要避開的），或哪一條路上會失敗。 */
function rejectWhy(obs: PlayerObservation, r: LoyalIntervalVoteRead, team: string): string {
  const ids = obs.proposedTeam ?? [];
  const dirty = '，這隊在比較重的那條路上也明顯比較髒';
  if (r.proven.length > 0) return `${team}帶了已經確定是壞人的${intervalSeats(obs, r.proven)}${dirty}`;
  if (r.breach) return `${team}照鐵邏輯是好人不會派的隊${dirty}`;
  const avoid = ids.filter((id) => !r.view.clear([id]));
  if (avoid.length > 0) {
    const groups = r.view.invariants.filter((b) => b.dir === 'atLeast' && avoid.some((id) => b.seats.includes(id)));
    return `隊上的${intervalSeats(obs, avoid)}不管走哪條路都比較可疑${groups.length > 0 ? `（${groups.map((b) => intervalBoundText(obs, b)).join('、')}）` : ''}${dirty}`;
  }
  // 沒守住的是哪一條路（`IntervalView.safe`：那條路上的乾淨不到 `INTERVAL_SAFE_CLEAN`）。
  const clean = r.view.cleanIn(ids);
  const lost = (['low', 'high'] as const).filter((_, j) => clean[j] < INTERVAL_SAFE_CLEAN);
  const sure = clean.every((c) => c >= INTERVAL_SAFE_CLEAN || c <= 1e-9) ? '一定' : '幾乎一定';
  if (lost.includes(r.side)) return `${team}在${lost.length > 1 ? '兩條路' : '這條路'}上${sure}有壞人`;
  return `${team}在${intervalSideText(obs, r.view.primary!.group, lost[0])}時${sure}有壞人${dirty}`;
}
