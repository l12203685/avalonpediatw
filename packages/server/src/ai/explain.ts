/**
 * explain — read-only, human-readable reasons for bot decisions
 * (網站「與機器人練習」賽後回顧, 2026-10-13).
 *
 * Every function here is a pure projection of the SAME `PlayerObservation`
 * the bot decided from, plus the action it actually took. Nothing here
 * changes a decision or touches the live agent's memory:
 *
 *   - Suspects come from the public pyramid scores (`computePyramidScores`,
 *     the scorer the agents use) for good bots, and from the public
 *     Merlin-likeness proxy (`estimateMerlinLikenessFromHistory`) for red
 *     bots; assassination adds the ToM Merlin probability (`interpret`).
 *   - "Which rule fired" is read from the agent's own reasoning trace: the
 *     decision is replayed through `ForwardAgent.decide` on a SHADOW baseline
 *     (fresh `HeuristicAgent` with the bot's tuning), so the live agent is
 *     never called twice. The forward pipeline is deterministic, so for its
 *     own decisions the replay reproduces the real choice (checked; a
 *     mismatch is flagged in the text). Delegated decisions (R1–R2 vote rule,
 *     quest-card rule, assassination) only report which path was taken.
 *
 * Text is Traditional Chinese (Taiwan); seat 10 reads「0家」.
 */
import type { AgentAction, AvalonAgent, PlayerObservation } from './types';
import { SERIOUS_HUMAN_ERROR_TEXT, seriousHumanError } from './ObserverRules';
import { HeuristicAgent } from './HeuristicAgent';
import { computePyramidScores } from './baseline';
import { defaultBeliefOptions } from './belief/BeliefOptions';
import { missionFailed } from './missionFacts';
import { ForwardAgent, USE_FORWARD_REASONING, interpret } from './forward';
import { estimateMerlinLikenessFromHistory, estimateSuspicionFromHistory, goodLakeAvoidSet, goodLakeChoice, type GoodLakeChoice } from './LakePolicy';
import { claimPossibleForGoodHolder, returnLakeOptions } from './belief/Certainty';
import { anyGate, certaintyFor, gateOptionsFrom, teamGateBreach } from './LogicGates';
import { analyzeGoodLake } from './GoodLakeInfo';
import { LAKE_PLAN, LAKE_SAME, lakePlanNow, lakePlanSwap, teamIdsOf, type LakeSeat, type NextTeam } from './LakeValue';
import { lakeTwoFailFilter, mordredSeats, type TwoFailTeam } from './LakeTwoFail';
import { getDefaultAgentTuning, type AgentTuning } from './AgentTuning';
import { withSeededRandom } from './benchmark/agreement';
import { redR1TeamPlanDraws, replayBothDraws, visibleTeammatesOn } from './RedR1Teammate';
import { percivalNoThumbsR1Active, percivalR1ThumbException } from './PercivalThumbs';
import { percivalR1LeadApplies, percivalR1TeamLegal } from './PercivalR1Lead';
import { percivalFlowLeadTeam, percivalFlowPick, percivalFlowPlain } from './PercivalFlowLead';
import { loyalIntervalPick, loyalIntervalPlain, loyalIntervalTeam, loyalIntervalVote, loyalIntervalVotePlain, loyalIntervalVoteRead } from './LoyalInterval';
import { MERLIN_LV_TRACE, merlinLoyalViewPlain } from './MerlinLoyalView';
import { MERLIN_BASE_TRACE, merlinLoyalBasePlain } from './MerlinLoyalBase';
import { percivalLinesStats, percivalLinesTeam } from './PercivalLines';
import { AVALON_CONFIG } from '@avalon/shared';
import { IRON_TRACE, enforceIronRules, ironGateStats } from './IronGate';
import { exactPick53Team } from './Round53';
import { clearInfo97, infoText97, lastInfo97 } from './info/core97';
import { scoreAssassinCandidates } from './assassin/AssassinModel';
import { adjustedProbabilities, doomedTierCandidates, tierCandidates, visibleRedEvidence } from './assassin/VisibleRedProposals';
import {
  type PlainKind, type PlainReason, type SeatWhy, plainActionTxt, plainAlliesOn, plainKnow, plainMismatch, plainMissionsOn, plainReadMerlin, plainReadRed, plainRuleText,
  plainScored, plainSeat, plainSeats, plainTeamCompare, readBasis, teamStepLabels, unknownTeamSteps, voteKindTxt,
} from './explainPlain';
import { BayesEvidence, certaintyDrivers, eventZh } from './explainEvidence';
import { offTeamR5NoWhite, onTeamRedsRead, onTeamRuleVote, r1Appearances } from './BlueRound33';
import { teamSafeMinReds } from './GoodCleanVote';
import { bayesOptionsOf, type BayesOptions } from './belief/BayesBelief';

export type { PlainReason } from './explainPlain';

export interface ExplainedSuspect {
  seat: number;
  score: number;
}

export interface DecisionExplanation {
  /** One or two sentences. */
  reason: string;
  /** Which rule / decision path fired, when known. */
  rule?: string;
  /** What `suspects` ranks. */
  suspectsLabel?: string;
  suspects: ExplainedSuspect[];
  /** Shown instead of an empty `suspects` list (「尚無區分（全員 0.50）」), or after it when ties decide the order. */
  suspectsNote?: string;
  /** Private knowledge the bot's role gives it. */
  knowledge?: string;
  /** Round 97 `entropyCore97`: the information core's per-term breakdown of this decision (when the core ran on the replay). */
  info?: { text: string; terms: Record<string, number | string | boolean> };
  /**
   * 白話理由（站長 2026-12-09，explainPlain.ts）：它知道什麼／怎麼看各家／所以選了什麼。網站局後回顧優先顯示這一段，
   * 上面的 reason／rule／suspects（原始分數、規則原文）收在「細節」。
   */
  plain?: PlainReason;
}

const PURPOSE_LABEL: Readonly<Record<string, string>> = {
  threeBlueWins: '三藍',
  threeRedWins: '三紅',
  hideMerlin: '隱藏梅林',
  findMerlin: '找梅林',
  mimicMerlin: '偽裝梅林',
  hidePercival: '隱藏派西',
  hideFromMerlin: '躲梅林',
  avoidFriendlyFire: '不誤傷隊友',
  findGoodTeam: '找好人',
  dontOverPushRed: '不過度排紅',
  forceMerlinKill: '逼出梅林',
};

// ── Seat helpers ────────────────────────────────────────────────

export function seatOfId(obs: PlayerObservation, id: string): number {
  return obs.allPlayerIds.indexOf(id) + 1;
}

function digit(seat: number): string {
  return seat === 10 ? '0' : String(seat);
}

function seatTxt(obs: PlayerObservation, id: string): string {
  return `${digit(seatOfId(obs, id))}家`;
}

/** 「1、4、0家」— seats in table order (seat 10 last). */
export function seatsTxt(obs: PlayerObservation, ids: readonly string[]): string {
  if (ids.length === 0) return '無';
  const seats = ids.map((id) => seatOfId(obs, id)).filter((s) => s > 0).sort((a, b) => a - b);
  return `${seats.map(digit).join('、')}家`;
}

function fmt(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

function questScore(obs: PlayerObservation): { good: number; evil: number } {
  const results = obs.questResults ?? [];
  return {
    good: results.filter((r) => r === 'success').length,
    evil: results.filter((r) => r === 'fail').length,
  };
}

function proposalNumber(obs: PlayerObservation): number {
  return obs.voteHistory.filter((v) => v.round === obs.currentRound).length + 1;
}

// ── Knowledge + suspects ────────────────────────────────────────

/** What the bot's role privately knows, in one line. */
export function describeKnowledge(obs: PlayerObservation): string | undefined {
  const role = obs.myRole as string;
  if (role === 'merlin') return `梅林：看到紅方 ${seatsTxt(obs, obs.knownEvils)}（看不到莫德雷德）`;
  if (role === 'percival') {
    return `派西維爾：看到 ${seatsTxt(obs, obs.knownWizards ?? [])}（梅林與莫甘娜，分不出誰是誰）`;
  }
  if (role === 'loyal') return '忠臣：沒有私有資訊';
  if (role === 'oberon') return '奧伯倫：不認識隊友，隊友也不認識他';
  if (obs.myTeam === 'evil') return `紅方隊友：${seatsTxt(obs, obs.knownEvils)}（看不到奧伯倫）`;
  return undefined;
}

interface Ranked {
  id: string;
  score: number;
}

/**
 * The pyramid on the public record only. Round 38 `ownView`: a loyal's own team-pick prior (a fixed per-game preference, drawn at random on
 * the game's first proposal) is not a reading of the record, so the shown red-suspicion leaves it out.
 */
function publicPyramid(obs: PlayerObservation): ReturnType<typeof computePyramidScores> {
  const opts = defaultBeliefOptions();
  return computePyramidScores(obs, opts.bayesTuning ? { ...opts, bayesTuning: { ...opts.bayesTuning, ownView: 0, ownViewKeep: 0 } } : opts);
}

/** Other seats ranked by public pyramid red-suspicion (high first). */
function rankRedSuspicion(obs: PlayerObservation, among?: readonly string[]): Ranked[] {
  const pyramid = publicPyramid(obs);
  const ids = (among ?? obs.allPlayerIds).filter((id) => id !== obs.myPlayerId);
  return ids
    .map((id) => ({ id, score: pyramid.scores.get(id) ?? 0.5 }))
    .sort((a, b) => b.score - a.score || seatOfId(obs, a.id) - seatOfId(obs, b.id));
}

/** Opponents (not known allies) ranked by public Merlin-likeness (high first). */
function rankMerlinLike(obs: PlayerObservation, among?: readonly string[]): Ranked[] {
  const allies = new Set(obs.knownEvils);
  const ids = (among ?? obs.allPlayerIds).filter((id) => id !== obs.myPlayerId && !allies.has(id));
  return ids
    .map((id) => ({ id, score: estimateMerlinLikenessFromHistory(id, obs) }))
    .sort((a, b) => b.score - a.score || seatOfId(obs, a.id) - seatOfId(obs, b.id));
}

/** Equal as displayed (two decimals) — what the reader sees as a tie. */
function same(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100);
}

/** Two or more seats and every score equal — a ranking would only be seat order. */
function allTied(ranked: readonly Ranked[]): boolean {
  return ranked.length > 1 && ranked.every((r) => same(r.score, ranked[0].score));
}

function noSpreadTxt(ranked: readonly Ranked[]): string {
  return `尚無區分（全員 ${fmt(ranked[0].score)}）`;
}

function toSuspects(obs: PlayerObservation, ranked: Ranked[], n = 3): ExplainedSuspect[] {
  if (allTied(ranked)) return [];
  return ranked.slice(0, n).map((r) => ({ seat: seatOfId(obs, r.id), score: Math.round(r.score * 100) / 100 }));
}

/** How many seats past the first `n` share the n-th score (a tie the cut hides). */
function hiddenTies(ranked: readonly Ranked[], n: number): number {
  if (ranked.length <= n || n <= 0) return 0;
  const edge = ranked[n - 1].score;
  return ranked.slice(n).filter((r) => same(r.score, edge)).length;
}

/** Note for a top-`n` list whose order is partly seat order (ties). */
function tieNote(ranked: readonly Ranked[], n: number): string | undefined {
  const hidden = hiddenTies(ranked, n);
  if (hidden > 0) return `另有 ${hidden} 人同為 ${fmt(ranked[n - 1].score)}，依座位順序只列前 ${n} 位`;
  const top = ranked.slice(0, n);
  const tiedInside = top.some((r, i) => i > 0 && same(r.score, top[i - 1].score));
  return tiedInside ? '同分者依座位順序' : undefined;
}

/** `suspects` + `suspectsNote` for one ranking (no list when every score ties). */
function suspectsOf(
  obs: PlayerObservation,
  label: string,
  ranked: Ranked[],
): Pick<DecisionExplanation, 'suspects' | 'suspectsLabel' | 'suspectsNote'> {
  if (allTied(ranked)) return { suspectsLabel: label, suspects: [], suspectsNote: noSpreadTxt(ranked) };
  const note = tieNote(ranked, 3);
  return { suspectsLabel: label, suspects: toSuspects(obs, ranked), ...(note ? { suspectsNote: note } : {}) };
}

function rankedTxt(obs: PlayerObservation, ranked: Ranked[], n = 3): string {
  if (allTied(ranked)) return noSpreadTxt(ranked);
  const list = ranked.slice(0, n).map((r) => `${seatTxt(obs, r.id)} ${fmt(r.score)}`).join('、') || '無';
  const hidden = hiddenTies(ranked, n);
  return hidden > 0 ? `${list}（另有 ${hidden} 人同分）` : list;
}

/** 「隊上最可疑 4家 0.70」, or「隊上最可疑：尚無區分（全員 0.50）」when nobody stands out. */
function topTxt(obs: PlayerObservation, label: string, ranked: Ranked[]): string {
  if (allTied(ranked)) return `${label}：${noSpreadTxt(ranked)}`;
  const hidden = hiddenTies(ranked, 1);
  return `${label} ${seatTxt(obs, ranked[0].id)} ${fmt(ranked[0].score)}${hidden > 0 ? `（另有 ${hidden} 人同分）` : ''}`;
}

/**
 * Where `id` stands in `ranked` (high first), with ties counted honestly:
 * 「候選中第 2 高」「候選中第 2 高，與 3 人同分」「候選全員同分」.
 */
function rankTxt(ranked: readonly Ranked[], id: string, word: string): string {
  const me = ranked.find((r) => r.id === id);
  if (!me) return '不在候選中';
  if (allTied(ranked)) return '候選全員同分';
  const rank = 1 + ranked.filter((r) => r.score > me.score && !same(r.score, me.score)).length;
  const ties = ranked.filter((r) => r.id !== id && same(r.score, me.score)).length;
  return `候選中第 ${rank} ${word}${ties > 0 ? `，與 ${ties} 人同分` : ''}`;
}

function scoreOf(ranked: readonly Ranked[], id: string, fallback: number): number {
  return ranked.find((r) => r.id === id)?.score ?? fallback;
}

/**
 * 「像梅林分數 0.40（候選中第 2 高；前三：…）」, or「像梅林分數：尚無區分（全員 0.00）」
 * when every candidate ties.
 */
function scoreTxt(
  ranked: readonly Ranked[],
  id: string,
  label: string,
  word: string,
  fallback: number,
  extra?: string,
): string {
  if (allTied(ranked)) return `${label}：${noSpreadTxt(ranked)}`;
  return `${label} ${fmt(scoreOf(ranked, id, fallback))}（${rankTxt(ranked, id, word)}${extra ? `；${extra}` : ''}）`;
}

/** Ranked by the lake policy's public-history suspicion proxy (high first). */
function rankHistorySuspicion(obs: PlayerObservation, among: readonly string[]): Ranked[] {
  return among
    .filter((id) => id !== obs.myPlayerId)
    .map((id) => ({ id, score: estimateSuspicionFromHistory(id, obs) }))
    .sort((a, b) => b.score - a.score || seatOfId(obs, a.id) - seatOfId(obs, b.id));
}

/** Oberon is red but sees nobody: no allies to exclude, no Merlin hunt to report. */
function isOberon(obs: PlayerObservation): boolean {
  return (obs.myRole as string) === 'oberon';
}

/**
 * Default suspect list for the bot's camp: red-suspicion (good) /
 * Merlin-likeness (red). Oberon knows no ally, so a Merlin-likeness list
 * would include his own teammates; he gets the public red-suspicion view.
 */
function campSuspects(obs: PlayerObservation): Pick<DecisionExplanation, 'suspects' | 'suspectsLabel' | 'suspectsNote'> {
  if (obs.myTeam === 'evil' && !isOberon(obs)) return suspectsOf(obs, '像梅林', rankMerlinLike(obs));
  if (isOberon(obs)) return suspectsOf(obs, '紅方嫌疑（公開紀錄）', rankRedSuspicion(obs));
  return suspectsOf(obs, '紅方嫌疑', rankRedSuspicion(obs));
}

const OBERON_NOTE = '奧伯倫不認識隊友，只能看公開紀錄';

function questRecordTxt(obs: PlayerObservation, id: string): string {
  let ok = 0;
  let bad = 0;
  for (const q of obs.questHistory) {
    if (!q.team.includes(id)) continue;
    // The public outcome, as the table reads it (the review shows the score, not the cards).
    if (!missionFailed(q)) ok += 1;
    else bad += 1;
  }
  if (ok + bad === 0) return '還沒出過任務';
  return `出過任務（成功 ${ok}、失敗 ${bad}）`;
}

// ── Rule read-back from the agent's own reasoning trace ─────────

interface ReplayResult {
  rule: string;
  /** Pipeline decision whose replay differs from the real action. */
  mismatch: boolean;
  /** The same path in plain words (explainPlain.ts); undefined when it has none. */
  plain?: string;
  /** The replayed (engine) action; undefined when the replay has two draws (red R1 teammate). */
  engine?: AgentAction;
  /** The replayed decision path (`trace.chosen.description`), set together with `engine`. */
  path?: string;
  /** The replayed decision's `reasoningTrace.summary` (the adjustment steps after scoring), set together with `engine`. */
  summary?: string;
}

/**
 * Whether `HeuristicAgent.act` routes through ForwardAgent.
 * `HeuristicAgent` uses a static ES import of `ForwardAgent` /
 * `USE_FORWARD_REASONING` (Issue #475), so vitest, tsx, and compiled CJS
 * (`node dist/`) all follow `USE_FORWARD_REASONING === true` consistently.
 */
export function isForwardRoutingActive(): boolean {
  const flag: unknown = USE_FORWARD_REASONING;
  return flag === true;
}

/** 鐵邏輯閘門換掉動作時的理由（IronGate.ts）。 */
function ironExplain(obs: PlayerObservation, action: AgentAction): string {
  if (action.type === 'team_select') {
    return `鐵邏輯（第三方讀主觀視角）：前向推理原本的隊，從「自己若是好人」的視角讀會被讀成鐵紅（派鐵紅、一定有紅、湖鏈 a > b o 派 a 不派 b、漏派鐵藍、外白太多）→ 改派 ${seatsTxt(obs, action.teamIds)}`;
  }
  if (action.type === 'team_vote') return '鐵邏輯（第三方讀主觀視角）：贊成會違反「自己若是好人」的視角（隊上有鐵紅、一定有紅或外白太多）→ 反對';
  return '鐵邏輯（第三方讀主觀視角）';
}

/** 鐵邏輯閘門換掉動作時的白話。 */
function ironPlain(obs: PlayerObservation, action: AgentAction): string {
  if (action.type === 'team_select') {
    return `鐵邏輯檢查：原本挑的隊，換成「假設自己是好人」的角度來看，會被看出一定有紅方（例如派了公開推得是紅方的人、漏派公開推得是好人的人，或外白的人太多），所以改派 ${plainSeats(obs, action.teamIds)}`;
  }
  if (action.type === 'team_vote') return '鐵邏輯檢查：贊成這隊會跟「自己是好人」的立場矛盾（隊上有公開推得是紅方的人、一定有紅方，或外白的人太多），所以反對';
  return '鐵邏輯檢查換掉了原本的決定';
}

function sameAction(a: AgentAction, b: AgentAction): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'team_select' && b.type === 'team_select') {
    return [...a.teamIds].sort().join('|') === [...b.teamIds].sort().join('|');
  }
  if (a.type === 'team_vote' && b.type === 'team_vote') return a.vote === b.vote;
  if (a.type === 'quest_vote' && b.type === 'quest_vote') return a.vote === b.vote;
  if (a.type === 'assassinate' && b.type === 'assassinate') return a.targetId === b.targetId;
  return false;
}

function topPurposes(purposes: Readonly<Record<string, number>>): string {
  return Object.entries(purposes)
    .filter(([, w]) => w > 0.001)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([k, w]) => `${PURPOSE_LABEL[k] ?? k} ${Math.round(w * 100)}%`)
    .join('、');
}

/**
 * Replay the decision through `ForwardAgent.decide` on a shadow baseline and
 * describe which path fired. Returns undefined when the agent is not a
 * HeuristicAgent, forward reasoning is off, or anything throws.
 */
export function replayRule(
  obs: PlayerObservation,
  agent: AvalonAgent | undefined,
  real: AgentAction,
  opts: { forwardActive?: boolean } = {},
): ReplayResult | undefined {
  if (!(agent instanceof HeuristicAgent)) return undefined;
  const forwardActive = opts.forwardActive ?? isForwardRoutingActive();
  if (!forwardActive) return { rule: '基準策略（HeuristicAgent；前向推理未啟用）', mismatch: false, plain: '照基本策略決定（進階推理沒有開）' };
  // The engine's own action, kept so a mismatch can say what the engine would have done (explainPlain.plainMismatch).
  const seen: { engine?: AgentAction; path?: string; summary?: string } = {};
  const res = replayPath(obs, agent, real, (a, p, s) => { seen.engine = a; seen.path = p; seen.summary = s; });
  return res && seen.engine ? { ...res, engine: seen.engine, path: seen.path, summary: seen.summary } : res;
}

/** 派隊和湖一起想、真的換了隊時的理由；沒換、或重算出來不是這一隊 = null（照原本的理由說）。 */
function explainLakePlan(obs: PlayerObservation, tuning: AgentTuning, real: AgentAction): ReplayResult | null {
  if (real.type !== 'team_select' || !lakePlanNow(tuning, obs)) return null;
  // 重算包在自己的亂數裡：不動外面的亂數順序，同一個局面每次說的一樣。
  const base = withSeededRandom('lakePlan', () => new HeuristicAgent(obs.myPlayerId, undefined, undefined, { ...tuning, lakeValue: tuning.lakeValue & ~LAKE_PLAN }).act(obs));
  const swap = base.type === 'team_select' ? lakePlanSwap(tuning, obs, base.teamIds) : null;
  if (!swap || !sameAction({ ...real, teamIds: [...swap.to.team] }, real)) return null;
  // 打完遊戲還沒結束、而且真的有湖的那幾種結果；最多說兩種。
  const then = swap.to.after.flatMap(({ fails, pick }) => (pick ? [`${['沒有', '一張', '兩張'][fails] ?? `${fails} 張`}失敗就湖 ${plainSeat(obs, pick.id)}`] : [])).slice(0, 2).join('，');
  return {
    rule: '派隊和湖一起想（lakeValue）：差不多穩的隊裡，挑湖完之後下一局最穩的',
    mismatch: false,
    plain: `${plainSeats(obs, swap.from.team)} 和 ${plainSeats(obs, swap.to.team)} 差不多穩；這一局打完是它自己拿湖，派隊時就先想好湖誰（〈尾家〉）：派 ${plainSeats(obs, swap.to.team)}${then ? `，${then}` : ''}`,
  };
}

function replayPath(
  obs: PlayerObservation,
  agent: HeuristicAgent,
  real: AgentAction,
  seen: (engine: AgentAction, path: string, summary: string) => void,
): ReplayResult | undefined {
  try {
    const shadow = new HeuristicAgent(obs.myPlayerId, undefined, undefined, { ...agent.tuning });
    // redR1Teammate draws whether an R1 red leader brings a teammate; replay both outcomes.
    if (redR1TeamPlanDraws(obs, shadow.tuning)) {
      const both = replayBothDraws(() => new ForwardAgent(obs.myPlayerId, shadow).decide(obs).action);
      const brought = real.type === 'team_select' && visibleTeammatesOn(obs, real.teamIds) > 0;
      return {
        rule: `紅方首局帶隊友：R1 依真人比例抽籤決定要不要帶一位看得到的隊友（這次${brought ? '帶' : '不帶'}），其餘照前向推理評分`,
        mismatch: !sameAction(both.withTeammate, real) && !sameAction(both.without, real),
        plain: `紅方第 1 局當隊長：照真人的比例抽籤決定要不要帶一位認得的隊友（這次${brought ? '帶了' : '沒帶'}），其餘人選照評分挑`,
      };
    }
    const fa0 = new ForwardAgent(obs.myPlayerId, shadow);
    const { action: forwardAction, reasoningTrace: trace } = fa0.decide(obs);
    // `exactPick53=3`（Round53.ts，只給忠臣）：忠臣隊長在 act1 最後一步把前向推理的隊換成自己後驗明顯比較乾淨的隊（HeuristicAgent.act1 同一個順序）。
    // 舊的模式 1、2（預設沒開；同分抽亂數、也給派西）重播不跟，照 main 的重播。
    const action = obs.gamePhase === 'team_select' && shadow.tuning.exactPick53 === 3 ? exactPick53Team(shadow.tuning, obs, forwardAction) : forwardAction;
    const desc = trace.chosen.description;
    seen(action, desc, typeof trace.summary === 'string' ? trace.summary : '');
    // `lakeValue` 位元 2（LakeValue.ts）：派完自己拿湖的尾家為了湖換了隊（HeuristicAgent.act0 最外面那一步）。
    const planned = explainLakePlan(obs, shadow.tuning, real);
    if (planned) return planned;
    // 2026-12-10 `percivalR1Seats`（PercivalR1Lead.ts）：派西 1-1 當隊長的隊在所有層之後換過（HeuristicAgent.act0），前向推理的軌跡看不到。
    // 外灑與否、挑哪一隊是混合策略（Math.random），重播抽不到同一隊；所以照實際的隊說明，並核對它守住硬規則（不派姆指、不夾姆指、1-1 禁組、人數）。
    if (obs.gamePhase === 'team_select' && action.type === 'team_select' && real.type === 'team_select' && percivalR1LeadApplies(shadow.tuning, obs)) {
      const spill = !real.teamIds.includes(obs.myPlayerId);
      // 人數照規則核對（`percivalR1TeamLegal`），不比前向推理的隊：`swapR1R2` 房 1-1 是 4 人，前向推理照表給 3 人。
      const legal = percivalR1TeamLegal(obs, real.teamIds);
      const others = real.teamIds.filter((id) => id !== obs.myPlayerId);
      return {
        rule: spill
          ? '派西 1-1 當隊長（percivalR1Seats）：兩根姆指都不派、不夾姆指、避開 1-1 禁組；這次外灑（自己不上），把沒派到的人交給後面的隊長和梅林去讀'
          : '派西 1-1 當隊長（percivalR1Seats）：兩根姆指都不派、不夾姆指、避開 1-1 禁組；不外灑時自己必上，下一個隊長、自己右手和對面暗示位少派',
        mismatch: !legal,
        plain: spill
          ? `派西維爾第 1 局第 1 次當隊長：兩根姆指（梅林和莫甘娜）都不派，也不同時派同一根姆指兩邊的人；這次外灑、自己不上，派 ${plainSeats(obs, real.teamIds)}，讓沒被派到的人成為大家要讀的對象`
          : `派西維爾第 1 局第 1 次當隊長：兩根姆指（梅林和莫甘娜）都不派，也不同時派同一根姆指兩邊的人；自己上，再派 ${plainSeats(obs, others)}`,
      };
    }
    if (trace.usedFallback) {
      return { rule: `前向推理出錯（${trace.fallbackReason ?? '未知'}），改用基準策略`, mismatch: false, plain: '進階推理這步出錯，改用基本策略決定' };
    }
    // 2026-12-16 `loyalInterval`（LoyalInterval.ts）：忠臣隊長照區間判斷法換了隊（act0 最裡面那一步）；理由照覆盤的寫法（錨點、區間、不變量、光譜，不寫機率）。
    if (obs.gamePhase === 'team_select' && action.type === 'team_select') {
      const iv = loyalIntervalTeam(shadow.tuning, obs, action, { record: false });
      if (iv !== action) {
        const ironSaved = { ...ironGateStats };
        let final: AgentAction = iv;
        try { final = enforceIronRules(obs, iv); } finally { Object.assign(ironGateStats, ironSaved); }
        const p = loyalIntervalPick(shadow.tuning, obs);
        const rule = '忠臣照區間判斷挑隊（loyalInterval）：錨點 → 兩條路 → 守住不變量 → 比較重的那條路';
        if (sameAction(final, iv)) return { rule, mismatch: !sameAction(iv, real), plain: p ? loyalIntervalPlain(obs, p) : '忠臣照區間判斷挑隊' };
        return { rule: `${rule}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: ironPlain(obs, final) };
      }
    }
    // 忠臣精確挑隊（`exactPick53=3`）換了前向推理的隊、區間判斷法（上一段）沒有再換：說是這一步。之後 act0 的幾步只給派西，忠臣只剩鐵邏輯。
    if (obs.gamePhase === 'team_select' && action !== forwardAction && action.type === 'team_select' && shadow.tuning.exactPick53 === 3 && obs.myRole === 'loyal') {
      const ironSaved = { ...ironGateStats };
      let final: AgentAction = action;
      try { final = enforceIronRules(obs, action); } finally { Object.assign(ironGateStats, ironSaved); }
      const rule = '忠臣精確挑隊（exactPick53）：含自己、守得住前面規則的隊裡，照自己讀到的公開紀錄最可能全好的一隊';
      const missions = plainMissionsOn(obs, action.teamIds);
      const plain = `把任務結果、派隊、投票一起看，自己能派的隊裡 ${plainSeats(obs, action.teamIds)} 最可能全好${missions ? `：${missions}` : ''}`;
      if (sameAction(final, action)) return { rule, mismatch: !sameAction(action, real), plain };
      return { rule: `${rule}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: ironPlain(obs, final) };
    }
    // 同一套讀法的投票（`loyalInterval` 位元 2）：讀法說得清楚、換了票時說是這一步。
    if (obs.gamePhase === 'team_vote' && action.type === 'team_vote') {
      const iv = loyalIntervalVote(shadow.tuning, obs, action, { record: false });
      if (iv !== action) {
        const r = loyalIntervalVoteRead(shadow.tuning, obs);
        const ironSaved = { ...ironGateStats };
        let final: AgentAction = iv;
        try { final = enforceIronRules(obs, iv); } finally { Object.assign(ironGateStats, ironSaved); }
        const rule = '忠臣照區間判斷投票（loyalInterval）：比較重的那條路 → 守住不變量、和自己會派的隊差不多才同意';
        if (sameAction(final, iv)) return { rule, mismatch: !sameAction(iv, real), plain: r ? loyalIntervalVotePlain(obs, r) : '忠臣照區間判斷投票' };
        return { rule: `${rule}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: ironPlain(obs, final) };
      }
    }
    // 2026-12-10 `percivalFlowLead`（PercivalFlowLead.ts）：派西當隊長的隊在所有層之後換過（HeuristicAgent.act0），前向推理的軌跡看不到。
    // 重播不動診斷計數（record: false）；同分照雜湊（不用亂數），所以和實際決定是同一隊。之後的兩步（`percivalLinesTeam`、鐵邏輯）也照
    // act0 的順序重播（它們的計數先存起來、重播完放回去）：最後換掉的是後面那一步時，說是哪一步，不說成資訊流挑的隊。
    if (obs.gamePhase === 'team_select' && action.type === 'team_select') {
      const flow = percivalFlowLeadTeam(shadow.tuning, obs, action, { record: false });
      if (flow !== action) {
        const linesSaved = { ...percivalLinesStats };
        const ironSaved = { ...ironGateStats };
        let afterLines: AgentAction = flow;
        let final: AgentAction = flow;
        try {
          afterLines = percivalLinesTeam(shadow.tuning, obs, flow);
          final = enforceIronRules(obs, afterLines);
        } finally {
          Object.assign(percivalLinesStats, linesSaved);
          Object.assign(ironGateStats, ironSaved);
        }
        // 2026-12-11：理由照 Edward 的「兩個世界、交集、極化 vs 平滑」說（純邏輯、不寫機率）。
        const pick = percivalFlowPick(shadow.tuning, obs, { loyalView: true });
        const txt = pick ? percivalFlowPlain(obs, pick) : null;
        const base = txt ? txt.rule : '派西照兩個世界挑隊';
        // 後面接「。」（choiceTxt 的 joinParts），這裡不留句號。
        const basePlain = (txt ? txt.plain : '派西維爾把兩根姆指分成兩個世界來讀，挑照讀法最乾淨的隊').replace(/。+$/, '');
        if (sameAction(final, flow)) return { rule: base, mismatch: !sameAction(flow, real), plain: basePlain };
        if (!sameAction(afterLines, flow)) {
          return {
            rule: `${base}；之後派西的五條線（percivalLines）又換了隊`,
            mismatch: !sameAction(final, real),
            plain: `${basePlain}；之後再照「派西的五條線」換了一次隊`,
          };
        }
        return { rule: `${base}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: ironPlain(obs, final) };
      }
    }
    // 2026-12-16 `merlinLoyalBase`（MerlinLoyalBase.ts）：梅林以忠臣視角為地基挑的隊——理由照覆盤的寫法，只寫公開紀錄的邏輯（不寫機率、不寫他看得到誰）。
    if (obs.gamePhase === 'team_select' && action.type === 'team_select' && obs.myRole === 'merlin' && fa0.merlinLoyalBaseLast
      && typeof trace.summary === 'string' && trace.summary.endsWith(MERLIN_BASE_TRACE)) {
      const mb = fa0.merlinLoyalBaseLast;
      const how: Record<typeof mb.mode, string> = {
        flow: '照派成功的隊／順著這一局的提議（全桌都在派的隊）',
        loyal: '派坐在這個位置、只看公開紀錄的忠臣流程也會派的那隊',
        clean: '在只看公開紀錄的忠臣說得通的隊裡，照公開容錯、公開紀錄的支持挑',
        doomedThumb: '注定被否決的提議：照只看公開紀錄的忠臣說得通的隊派',
        ability: '說得通的隊都不能派（會出任務的提議，或注定被否決但每一支都不只一個問題）：用自己的資訊改最少',
        critical: '紅方兩勝：只看這隊能不能過任務',
      };
      return {
        rule: `梅林以忠臣視角為地基（merlinLoyalBase，2026-12-16）：${how[mb.mode]}`,
        mismatch: !sameAction(action, real),
        plain: merlinLoyalBasePlain(obs, mb),
      };
    }
    // 2026-12-16 `merlinLoyalView`（MerlinLoyalView.ts）：梅林照忠臣視角換了隊——理由照覆盤的寫法，只寫公開紀錄的邏輯（不寫機率、不寫他看得到誰）。
    if (obs.gamePhase === 'team_select' && action.type === 'team_select' && obs.myRole === 'merlin' && fa0.merlinLoyalViewLast
      && typeof trace.summary === 'string' && trace.summary.endsWith(MERLIN_LV_TRACE)) {
      const lv = fa0.merlinLoyalViewLast;
      return {
        rule: `梅林忠臣視角（merlinLoyalView，2026-12-16）：${lv.mode === 'ability' ? '只看公開資訊派得出來的隊都不行，用自己的資訊避開、挑公開最乾淨又不鐵咬的隊' : '在只看公開資訊的忠臣也派得出來的隊裡挑公開最乾淨的'}`,
        mismatch: !sameAction(action, real),
        plain: merlinLoyalViewPlain(obs, lv),
      };
    }
    if (obs.gamePhase === 'team_select' && percivalR1ThumbException(shadow.tuning, obs)) {
      return {
        rule: '派西首局不放拇指的例外：先前有一根拇指當隊長時把另一根放進自己的隊，被放的那根（多半是梅林）可以進派西的隊，另一根不放',
        mismatch: !sameAction(action, real),
        plain: '派西維爾第 1 局原則上不放拇指；例外是：先前有一根拇指當隊長時把另一根放進隊，被放的那根多半是梅林，所以只放它、不放另一根',
      };
    }
    if (obs.gamePhase === 'team_select' && percivalNoThumbsR1Active(shadow.tuning, obs)) {
      return {
        rule: '派西首局不放拇指：第一個任務結果出來之前，兩根拇指（梅林／莫甘娜候選）都不放，其餘照前向推理評分',
        mismatch: !sameAction(action, real),
        plain: '派西維爾在第一個任務結果出來前，兩根拇指（梅林和莫甘娜）都不放進隊，其餘人選照評分挑',
      };
    }
    if (desc.startsWith('logic gate reject')) {
      const why = desc.includes('mustFail')
        ? '依任務失敗張數、自己的視野、湖的結果（好人持湖者說實話），這隊每一種可能的紅方組合都有足夠讓任務失敗的紅'
        : desc.includes('dominated')
          ? '隊上有某人、卻沒有他宣藍的人（湖鏈 A→B→C：選 A 必選 B 必選 C），而且隊上另有人可能是唯一的紅 —— 換成被宣藍的人一定不會更差'
          : '自己在隊上，隊上有自己湖到並宣紅的人，這一局一張失敗就夠';
      return { rule: `邏輯閘門（R3 起、非強制局）：${why} → 反對`, mismatch: !sameAction(action, real), plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined };
    }
    if (desc === 'baseline R1-R2 force normal') {
      return { rule: 'R1–R2 只投正常票（在隊上贊成、不在隊上反對）', mismatch: false, plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined };
    }
    if (desc === 'percival both thumbs reject') {
      return {
        rule: '派西兩拇指同隊：梅林與莫甘娜恰好一紅，兩根拇指都在隊上就一定有紅，這一局一張失敗就夠（R3 起、非強制局） → 反對',
        mismatch: !sameAction(action, real),
        plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined,
      };
    }
    if (desc === 'baseline morgana on-team approve hard rule') {
      return { rule: '莫甘娜在隊上一律贊成（紅方規則）', mismatch: false, plain: '莫甘娜在隊上一律贊成' };
    }
    if (desc.endsWith('on-team approve hard rule')) {
      // Only with AgentTuning.percivalLoyalVote off (legacy tuning): the
      // production Percival votes as a loyal since logic-first batch 1E.
      return { rule: '舊版規則（「派西維爾照忠臣投票」關閉時）：派西維爾在隊上一律贊成', mismatch: false, plain: '派西維爾在隊上一律贊成（舊版規則）' };
    }
    if (desc === 'blue vouch follow-up reject') {
      return {
        rule: '持湖者言行一致：自己不在隊上，隊伍漏掉自己（或湖鏈上）宣藍的人、或放了宣紅的人 → 反對',
        mismatch: !sameAction(action, real),
        plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined,
      };
    }
    if (desc === 'good clean vote (posterior)') {
      return {
        rule: '好人看機率投票：第 3 局起，估「這隊沒有紅」的機率太低（低於門檻） → 反對（忠臣與派西）',
        mismatch: !sameAction(action, real),
        plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined,
      };
    }
    if (desc === 'good key-round vote (posterior)') {
      return {
        rule: '關鍵局好人票：紅方已兩勝，第 3 局起，估「這隊沒有紅」的機率低於關鍵局的門檻 → 反對（忠臣與派西，在不在隊上都一樣）',
        mismatch: !sameAction(action, real),
        plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined,
      };
    }
    if (desc.startsWith('good tail vote')) {
      return {
        rule: desc.includes('wash the tail')
          ? '好人場外票：不在隊上，這隊夠乾淨，而且要洗掉偏紅的尾派（或這隊過了就三藍） → 外白贊成'
          : '好人場外票：第 3 局起不在隊上照一般票，外白只用來洗尾或三藍 → 反對（忠臣與派西）',
        mismatch: !sameAction(action, real),
        plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined,
      };
    }
    if (desc === 'red vouch follow-up reject') {
      return {
        rule: '紅方持湖者言行一致：自己不在隊上，隊伍漏掉自己宣藍的人、或放了宣紅的人 → 反對',
        mismatch: !sameAction(action, real),
        plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined,
      };
    }
    // Red quest-card rules (practice game 2026-11-29: they all read as a bare 「前向推理：評估 1 個選項」).
    if (desc.startsWith('red rank order')) {
      return { rule: '紅方位階法：隊上認得的紅分配失敗牌（第 1–3 局刺客先出、莫甘娜其次、莫德雷德藏；第 4 局要兩張時一起出；第 5 局都出）', mismatch: !sameAction(action, real), plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined };
    }
    if (desc.startsWith('two recognised reds on a one-fail mission')) {
      return { rule: '兩個相認紅在一張失敗就夠的任務：照約定剛好出一張', mismatch: !sameAction(action, real), plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined };
    }
    if (desc === 'red match point: every known red fails') {
      return { rule: '紅方已拿兩局、自己知道的紅夠讓任務失敗：每一個都出失敗（A1）', mismatch: !sameAction(action, real), plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined };
    }
    if (desc.startsWith('human quest-card rule')) {
      return { rule: '真人任務牌規則（R1 莫甘娜為隊上唯一紅方時出失敗）', mismatch: !sameAction(action, real), plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined };
    }
    if (desc.startsWith('baseline assassinate')) {
      return { rule: '基準刺殺評分（梅林特徵與刺殺模型）', mismatch: false, plain: '照刺殺評分挑最像梅林的人' };
    }
    // 鐵邏輯閘門（IronGate.ts，站長 2026-12-05）換掉了原本的動作：說是哪一條。
    if (typeof trace.summary === 'string' && trace.summary.endsWith(IRON_TRACE)) {
      return { rule: ironExplain(obs, action), mismatch: !sameAction(action, real), plain: ironPlain(obs, action) };
    }
    const purposes = topPurposes(trace.purposes as unknown as Record<string, number>);
    // A good leader's team gates (batch 1D): replay with both gates off; when
    // that pick is barred, the gates replaced it (2026-10-26 review).
    if (obs.gamePhase === 'team_select' && obs.myTeam === 'good' && anyGate(gateOptionsFrom(shadow.tuning))) {
      const ungated = new HeuristicAgent(obs.myPlayerId, undefined, undefined, {
        ...shadow.tuning, teamDominanceGate: false, mustFailGate: false,
      });
      // 鐵邏輯閘門（IronGate.ts）一定會跑；這裡要的是兩道舊閘門關掉時前向推理原本挑的隊（閘門之前的動作，診斷用）。
      const fa = new ForwardAgent(obs.myPlayerId, ungated);
      const altD = fa.decide(obs);
      const alt = fa.preIronAction ?? altD.action;
      const breach = alt.type === 'team_select'
        ? teamGateBreach(obs, certaintyFor(obs), alt.teamIds, obs.currentRound ?? 1, gateOptionsFrom(shadow.tuning))
        : null;
      if (alt.type === 'team_select' && breach !== null && !sameAction(alt, action)) {
        const why = breach === 'mustFail'
          ? '依任務失敗張數、自己的視野與湖的結果，這隊每一種可能的紅方組合都有足夠讓任務失敗的紅（必敗隊）'
          : '隊上有某人、卻沒有他宣藍的人（湖鏈 A→B→C：選 A 必選 B 必選 C），而且隊上另有人可能是唯一的紅（被支配的隊）';
        const whyPlain = breach === 'mustFail'
          ? '照任務失敗的張數、它自己的視野和湖的結果，那隊不管紅方怎麼分布都一定會失敗'
          : '那隊有某人卻沒帶上他湖過、宣告是好人的人，而且隊上另有人可能是紅方，換成被宣告好人的人一定不會更差';
        return {
          rule: `邏輯閘門（好人隊長）：前向推理原本最高分的隊 ${seatsTxt(obs, alt.teamIds)} ${why} → 不派，改從其餘的隊裡取分數最高者`,
          mismatch: !sameAction(action, real),
          plain: `它評分最高的隊原本是 ${plainSeats(obs, alt.teamIds)}，但被邏輯檢查擋下：${whyPlain}；所以改從其餘的隊裡挑分數最高的`,
        };
      }
    }
    // 規則決定的（不是評分取最高）：說出是哪一條（2026-12-09：投票原本都只顯示「評估 1 個選項」，看不出是哪條規則）。
    const scored = /^(team \[|approve proposed team|reject proposed team|play success|play fail)/.test(desc);
    const named = scored ? null : plainRuleText(desc, obs, real, shadow.tuning);
    // 規則原文只附在白話翻不出來的時候（細節裡才查得到）；翻得出來的就不再把英文代號塞進「規則」。
    const steps = action.type === 'team_select' && typeof trace.summary === 'string' ? unknownTeamSteps(trace.summary) : [];
    return {
      rule: `前向推理：評估 ${trace.candidatesEvaluated} 個選項，取分數最高者（${fmt(trace.chosenScore)}）`
        + (purposes ? `；目標權重 ${purposes}` : '')
        + (scored || named ? '' : `；規則原文：${desc}`)
        + (steps.length > 0 ? `；其他調整規則原文：${steps.join(' → ')}` : ''),
      mismatch: !sameAction(action, real),
      plain: named ?? (scored
        ? plainScored(obs, action, { candidatesEvaluated: trace.candidatesEvaluated, purposes: trace.purposes as unknown as Record<string, number>, summary: typeof trace.summary === 'string' ? trace.summary : '' })
        : '這步由一條特定規則決定（規則原文在細節裡）'),
    };
  } catch {
    return undefined;
  }
}

/** An AI騎士 with a residual layer (`arena/knightAgent.ts` KnightAgent; duck-typed so this file does not import the arena). */
function hasResidualLayer(agent: AvalonAgent | undefined): boolean {
  return typeof agent === 'object' && agent !== null && 'residualPolicy' in agent;
}

type Part = string | undefined | null | false;

function joinParts(parts: readonly Part[]): string {
  return parts.filter((p): p is string => typeof p === 'string' && p.length > 0).join('。');
}

/**
 * 「所以…」：`head`（實際的動作）、`engineParts`（引擎這一手的理由：規則的白話、它讀的證據）、`facts`（跟引擎無關的事實）。
 * 重算的引擎決定跟實際不同時（AI騎士 的模仿層換掉、或抽籤），引擎的理由不拿來解釋實際的動作：開頭直接說「這手是模仿…，引擎本來會＿＿」，
 * 只留 `facts`（站長 2026-12-10）。
 */
function choiceTxt(
  obs: PlayerObservation,
  real: AgentAction,
  head: string,
  engineParts: readonly Part[],
  facts: readonly Part[],
  replay: ReplayResult | undefined,
  agent?: AvalonAgent,
): string {
  if (replay?.mismatch) {
    const actual = head || `它${plainActionTxt(obs, real)}`;
    // 殘差層換掉的：引擎的決定是確定的，說出來。抽籤的：重算那一次只是另一次抽籤，不說抽到什麼（說了也不固定）。
    const residual = hasResidualLayer(agent);
    const engine = residual && replay.engine ? plainActionTxt(obs, replay.engine) : null;
    return `${joinParts([plainMismatch(residual, actual, engine), ...facts])}。`;
  }
  return `${joinParts([head, ...engineParts, ...facts])}。`;
}

/**
 * 好人派隊、投票讀的那個後驗（`bayesOptionsOf(這位 AI 的參數)`，跟 `bayesTeamClean`／派隊評分同一個），加上「拿掉一件事重算」
 * （explainEvidence.ts）。紅方（含奧伯倫）的決定不讀這個後驗：null。
 */
function evidenceFor(obs: PlayerObservation, agent?: AvalonAgent): BayesEvidence | null {
  if (obs.myTeam !== 'good') return null;
  return BayesEvidence.of(obs, tuningOf(agent));
}

/**
 * 練習局（GameServer）先分段把 `evidenceFor` 要的後驗和「拿掉一件事重算」算好：每一步一次後驗，步與步之間讓出 CPU，
 * 最後再呼叫 explainTeamProposal／explainTeamVote（同一個觀察物件）就直接用算好的。觀察物件之後不能再改。
 * 紅方沒有這一段（空的）。
 * 投票（`kind`，沒給就看 `obs.gamePhase`）讀的後驗選項跟它平常的不同時（在隊上的第 4 局角色混合讀法，`voteRead`），那一份也先分段算好——
 * 不然 `voteEvidence` 會在一步裡把每一件事都重算完（#544）。
 */
export function* explainEvidenceSteps(obs: PlayerObservation, agent?: AvalonAgent, kind?: 'team_propose' | 'team_vote'): Generator<void, void, void> {
  if (obs.myTeam !== 'good') return;
  const tuning = tuningOf(agent);
  yield* BayesEvidence.steps(obs, tuning);
  if ((kind ?? (obs.gamePhase === 'team_vote' ? 'team_vote' : 'team_propose')) !== 'team_vote') return;
  const opts = voteOptsToWarm(obs, tuning);
  if (opts) yield* BayesEvidence.stepsWithOpts(obs, opts);
}

/**
 * 這一票可能讀、而且跟平常不同的後驗選項（`voteRead` 在隊上那一格的 `onTeamRedsRead`）；沒有就 null。
 * 投票路徑要等理由產生時才知道，這裡只看「在隊上、不是規則票」：在隊上的後驗票才會讀它。
 */
function voteOptsToWarm(obs: PlayerObservation, tuning: Readonly<AgentTuning>): BayesOptions | null {
  try {
    const team = obs.proposedTeam ?? [];
    if (!team.includes(obs.myPlayerId) || team.every((id) => id === obs.myPlayerId)) return null;
    if (onTeamRuleVote(tuning, obs, team) !== null) return null;
    const { opts } = onTeamRedsRead(tuning, obs, team);
    return JSON.stringify(opts) === JSON.stringify(bayesOptionsOf(tuning)) ? null : opts;
  } catch {
    return null;
  }
}

/** 這位 AI 決策用的參數（重算用的同一份）。 */
function tuningOf(agent?: AvalonAgent): AgentTuning {
  return agent instanceof HeuristicAgent ? agent.tuning : getDefaultAgentTuning();
}

/** 一家的理由：推動它在後驗裡那個判斷的那件事（拿掉就變的那件），沒有就 null（呼叫端寫「先保留」）。 */
function seatWhyOf(obs: PlayerObservation, ev: BayesEvidence): SeatWhy {
  return (id, up) => {
    if (obs.myRole === 'merlin' && obs.knownEvils.includes(id)) return '是它親眼看到的紅方';
    // 派西的拇指：兩根裡有一根是莫甘娜，嫌疑來自角色資訊，不是哪一件紀錄。
    if (up && (obs.knownWizards ?? []).includes(id)) return '是它看到的拇指之一（兩根拇指裡有一位是莫甘娜）';
    const d = ev.seatDriver(id, up);
    if (d) return eventZh(obs, d.ev, id, up);
    // 後驗幾乎確定、又找不到單一件事：公開邏輯推得出來才標【邏輯】，否則說是它讀的紀錄（【經驗】）。
    const s = ev.share(id);
    if (up && s >= 0.999) {
      return ev.provenSeat(id) === 'red' ? `照${readBasis(obs)}推得出他一定是紅方（不只靠一件事）【邏輯】` : '照它讀的紀錄幾乎一定是紅方（不是單靠哪一件事）【經驗】';
    }
    if (!up && s <= 0.001) {
      return ev.provenSeat(id) === 'good' ? `照${readBasis(obs)}推得出他一定是好人（不只靠一件事）【邏輯】` : '照它讀的紀錄幾乎一定是好人（不是單靠哪一件事）【經驗】';
    }
    return null;
  };
}

/** 這個座位「怎麼看各家」：好人照這一手讀的後驗（有的話），奧伯倫看公開紀錄，看得到隊友的紅方看誰像梅林。 */
function readTxt(obs: PlayerObservation, ev?: BayesEvidence | null): string {
  if (seesAlliesOf(obs)) return plainReadMerlin(obs, rankMerlinLike(obs));
  if (ev) return plainReadRed(obs, ev.ranked(), '', seatWhyOf(obs, ev));
  return plainReadRed(obs, rankRedSuspicion(obs));
}

/** 好人投票靠後驗決定的路徑（贊成／反對都看「這隊有紅」的份量）；被投票關卡擋下的不算。 */
const POSTERIOR_VOTE = /^(good Bayesian vote criteria \((onDefault|onState|bad|good|alt|r4|offDefault|mp)\)$|good key-round vote|good clean vote)/;
const PROVEN_VOTE = /^good Bayesian vote criteria \((provRed|provFail)\)$/;
const LAKE_VOTE = /^good Bayesian vote criteria \(lakeRed\)$/;
/** 在隊上那一格（`onTeamRedsRead`）。 */
const ON_TEAM_VOTE = /^good Bayesian vote criteria \((onDefault|onState|bad)\)$/;

/** 「要這隊出兩張失敗，得有兩個紅」。 */
const ZH_COUNT = ['零', '一', '兩', '三', '四', '五'];

/**
 * 這一票實際讀的量：「隊上至少 `minReds` 個紅」，和那一票用的後驗選項（跟 `bayesOptionsOf(tuning)` 不同時才給）。跟決策同一套：
 * - 在隊上（`onDefault`／`onState`／`bad`）：`onTeamRedsRead`（第 4 局照字面讀時是 2，例如 `onTeamBar76`／`onTeamBar59` 的 req）；
 * - 不在隊上：`r4` 讀 P(隊上不到兩個紅)，其他（`good`／`alt`／`offDefault`）讀 P(這隊乾淨)；
 * - 關鍵局票、乾淨票：`teamSafeMinReds`（第 24 回合 `goodR4TwoFail` 開著的第 4 局是 2）。
 */
function voteRead(obs: PlayerObservation, team: readonly string[], path: string, tuning: Readonly<AgentTuning>): { minReds: number; opts?: BayesOptions } {
  if (ON_TEAM_VOTE.test(path)) {
    const r = onTeamRedsRead(tuning, obs, team);
    return { minReds: r.minReds, opts: r.opts };
  }
  if (path === 'good Bayesian vote criteria (r4)') return { minReds: 2 };
  // `r4MatchPoint` 位元 2（R4MatchPoint.ts）：紅方兩勝的第 4 局在隊上照 `onTeamRedsRead`（req = 2），不在隊上讀 P(隊上不到兩個紅)。
  if (path === 'good Bayesian vote criteria (mp)') {
    if (!team.includes(obs.myPlayerId)) return { minReds: 2 };
    const r = onTeamRedsRead(tuning, obs, team);
    return { minReds: r.minReds, opts: r.opts };
  }
  if (path.startsWith('good key-round vote')) return { minReds: teamSafeMinReds(tuning, obs, 1) };
  if (path.startsWith('good clean vote')) return { minReds: teamSafeMinReds(tuning, obs, 2) };
  return { minReds: 1 };
}

/**
 * 好人投票「所以」裡的證據：只寫真的推動這一票的東西（站長 2026-12-10）。
 * - 後驗決定的：這隊最可能藏紅的是誰，和推動「這隊有紅」最多的那件事（反對找推高的、贊成找壓低的；拿掉一件事重算）【經驗】；
 * - 公開邏輯推得出隊上一定有紅的：少了就推不出來的那件事【邏輯】；
 * - 被湖宣告壞人的：哪一次湖。
 * 其他路徑（第 1、2 局正常票、隊長、尾家…）規則本身就是理由，不另外附。
 * （export 給測試用。）
 */
export function voteEvidence(
  obs: PlayerObservation,
  team: readonly string[],
  approve: boolean,
  path: string | undefined,
  ev: BayesEvidence | null,
  tuning: Readonly<AgentTuning>,
): string[] {
  if (!path) return [];
  const others = team.filter((id) => id !== obs.myPlayerId);
  if (others.length === 0) return [];
  // 在隊上的派西拇指票、第 4 局留下第 3 局成功的整隊：標籤跟後驗的一樣，但沒有讀後驗——規則本身就是理由，不引用後驗的那一件事。
  if (ON_TEAM_VOTE.test(path) && team.includes(obs.myPlayerId) && onTeamRuleVote(tuning, obs, team) !== null) return [];
  // 第 5 局不在隊上直接反對（`goodR5NoWhite`）：一樣沒有讀後驗。
  if (path === 'good Bayesian vote criteria (offDefault)' && !team.includes(obs.myPlayerId) && offTeamR5NoWhite(tuning, obs)) return [];
  if (ev && POSTERIOR_VOTE.test(path)) {
    const read = voteRead(obs, team, path, tuning);
    const k = read.minReds;
    // 那一票讀的後驗選項跟「它怎麼看」的不同（第 4 局角色混合讀法）：照那一票的後驗重算。
    const evv = read.opts && JSON.stringify(read.opts) !== JSON.stringify(ev.opts) ? BayesEvidence.withOpts(obs, read.opts) ?? ev : ev;
    const n = ZH_COUNT[k] ?? String(k);
    const top = evv.teamTop(others, k);
    // 先找推動這一票的那一件事（跟 seatWhyOf 同一個順序）：單靠一件事就到定局的，引用那一件，不說「不只靠一件事」。
    const d = evv.teamDriver(team, !approve, top.length === 1 ? top[0] : undefined, k);
    if (!d) {
      // 找不到單一件事、這一票讀的量又已經是定局（拿掉任何一件都一樣）：直接說，不寫「先保留」——只在方向跟這一票一致時
      // （反對＋一定有紅、贊成＋不可能有紅）。公開邏輯推得出來的標【邏輯】；只是後驗幾乎確定（概似壓下去的）標【經驗】。
      const p = evv.teamRedsAtLeast(team, k);
      if (!approve && p >= 0.999) {
        const reds = k >= 2 ? `至少${n}個紅` : '紅';
        return [evv.provenTeam(team, k) === 'red'
          ? `照${readBasis(obs)}推得出這隊一定有${reds}（不只靠一件事）【邏輯】`
          : `照它讀的紀錄，這隊幾乎一定有${reds}（不是單靠哪一件事）【經驗】`];
      }
      if (approve && p <= 0.001) {
        const none = k >= 2 ? `${n}個紅` : '紅';
        return [evv.provenTeam(team, k) === 'clean'
          ? `照${readBasis(obs)}推得出這隊不可能有${none}（不只靠一件事）【邏輯】`
          : `照它讀的紀錄，這隊幾乎不可能有${none}（不是單靠哪一件事）【經驗】`];
      }
    }
    if (top.length === 0) {
      // 照它讀的紀錄這隊湊不到那麼多紅（第 4 局要兩個紅、後驗裡一個這樣的組合都沒有）：沒有「最可能是誰」可說，
      // 但找得到推動這一票的那件事就照樣引用（贊成＝拿掉它就比較不放心；反對＝拿掉它就比較放心），不整段丟掉。
      if (!d) return [];
      return approve
        ? [`照它讀的紀錄，這隊湊不到${n}個紅，主要因為${eventZh(obs, d.ev)}（少了這件事，它會比較不放心這隊）【經驗】`]
        : [`讓它不放心這隊的主要是：${eventZh(obs, d.ev)}（少了這件事，它會比較放心這隊）【經驗】`];
    }
    const who = k >= 2
      ? `要這隊出${n}張失敗，得有${n}個紅，最可能是 ${plainSeats(obs, top)} 都是紅`
      : `要這隊有紅，最可能是 ${plainSeat(obs, top[0])} 是紅`;
    if (!d) return [`${who}；不過沒有哪一件紀錄特別${approve ? '替這隊擔保' : '指向這隊'}，先保留`];
    return approve
      ? [`${who}，可是${eventZh(obs, d.ev)}（少了這件事，它會比較不放心這隊）【經驗】`]
      : [`${who}；讓它不放心這隊的主要是：${eventZh(obs, d.ev)}（少了這件事，它會比較放心這隊）【經驗】`];
  }
  const proven = path.match(PROVEN_VOTE);
  if (proven) {
    const need = proven[1] === 'provFail' ? failsRequiredFor(obs) : 1;
    const evs = certaintyDrivers(obs, team, need) ?? (need > 1 ? certaintyDrivers(obs, team, 1) : null);
    if (evs === null) return [];
    if (evs.length === 0) return ['這點不只靠一件紀錄就推得出來【邏輯】'];
    // 整句最後已經標【邏輯】，引用的事自己帶的那個標記拿掉（湖到它自己、宣告壞人＝持湖者說謊）。
    const shown = evs.slice(0, 2).map((e) => eventZh(obs, e).replace(/【邏輯】$/, ''));
    return [`推得出來靠的是${shown.join('、')}：少了${shown.length > 1 ? '其中任何一件' : '這件事'}就推不出來【邏輯】`];
  }
  if (LAKE_VOTE.test(path)) {
    const lakes = (obs.lakeHistory ?? []).filter((l) => l.holderId !== obs.myPlayerId && l.declaredClaim === 'evil' && team.includes(l.targetId));
    return lakes.map((l) => `第 ${l.round} 局 ${plainSeat(obs, l.holderId)} 湖 ${plainSeat(obs, l.targetId)}、宣告是壞人，而 ${plainSeat(obs, l.targetId)} 在這隊上`);
  }
  return [];
}

function failsRequiredFor(obs: PlayerObservation): number {
  return AVALON_CONFIG[obs.playerCount ?? obs.allPlayerIds.length]?.questFailsRequired?.[(obs.currentRound ?? 1) - 1] ?? 1;
}

function seesAlliesOf(obs: PlayerObservation): boolean {
  return obs.myTeam === 'evil' && !isOberon(obs);
}

function plainOf(obs: PlayerObservation, kind: PlainKind, choice: string, read?: string): PlainReason {
  return { know: plainKnow(obs, kind), read: read ?? readTxt(obs), choice };
}

function withReplay(base: DecisionExplanation, replay: ReplayResult | undefined, agent?: AvalonAgent): DecisionExplanation {
  if (!replay) return base;
  // Practice game 2026-11-29: the bots were AI騎士 with a residual layer; every decision the layer changed read as a bare
  // 「重算結果與實際不同」 — say which layer changed it.
  const why = hasResidualLayer(agent)
    ? '（這是引擎的決定；實際的決定被這位 AI騎士 的殘差層（模仿那位玩家的習慣）換掉了）'
    : '（重算結果與實際不同，僅供參考）';
  const rule = replay.mismatch ? `${replay.rule}${why}` : replay.rule;
  return { ...base, rule };
}

/**
 * Round 97: the replay above re-runs the decision; when `entropyCore97` is on, the information core records its per-term breakdown
 * (`info/core97.ts`) — attach it (bits read, risk, EIG, signal, cascade robustness, Merlin leak) so 「這步怪怪的」 can show why.
 */
function withInfo97(obs: PlayerObservation, run: () => DecisionExplanation): DecisionExplanation {
  clearInfo97(obs.myPlayerId);
  const ex = run();
  const b = lastInfo97(obs.myPlayerId);
  if (!b) return ex;
  const terms: Record<string, number | string | boolean> = { kind: b.kind, readBits: b.readBits, readBitsPublic: b.readBitsPublic, divergence: b.divergence, changed: b.changed };
  const t = b.chosen;
  if (t) Object.assign(terms, { risk: t.risk, pDirty: t.pDirty, eReds: t.eReds, eig: t.eig, eigVotes: t.eigVotes, signal: t.signal, robust: t.robust, leak: t.leak, u: t.u });
  if (b.vote) Object.assign(terms, b.vote);
  if (b.card) Object.assign(terms, b.card);
  if (b.assassin) Object.assign(terms, b.assassin);
  for (const k of Object.keys(terms)) { const v = terms[k]; if (typeof v === 'number') terms[k] = Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0; }
  return { ...ex, info: { text: infoText97(b), terms } };
}

// ── Per-decision explanations ───────────────────────────────────

export function explainTeamProposal(obs: PlayerObservation, teamIds: readonly string[], agent?: AvalonAgent): DecisionExplanation {
  const parts: string[] = [];
  const attempt = proposalNumber(obs);
  if (attempt > 1) parts.push(`本回合第 ${attempt} 次派隊（前面否決 ${attempt - 1} 次）`);
  parts.push(teamIds.includes(obs.myPlayerId) ? '隊上含自己' : '隊上不含自己');
  const known = new Set(obs.knownEvils);
  const knownOnTeam = teamIds.filter((id) => known.has(id) && id !== obs.myPlayerId);
  // 白話「所以」：facts＝跟引擎理由無關的事實（引擎的決定被換掉時也留著）。
  const facts: string[] = [];
  let ranked: Ranked[] | null = null;
  if (obs.myTeam === 'evil' && !isOberon(obs)) {
    parts.push(`隊上的紅方隊友：${seatsTxt(obs, knownOnTeam)}`);
    facts.push(plainAlliesOn(obs, teamIds));
  } else {
    if (isOberon(obs)) parts.push(OBERON_NOTE);
    ranked = rankRedSuspicion(obs);
    const onTeam = ranked.filter((r) => teamIds.includes(r.id));
    const offTeam = ranked.filter((r) => !teamIds.includes(r.id));
    if (onTeam.length > 0) parts.push(topTxt(obs, '隊上最可疑', onTeam));
    if (offTeam.length > 0) parts.push(`沒選的人裡最可疑：${rankedTxt(obs, offTeam, 2)}`);
    if (knownOnTeam.length > 0) parts.push(`注意：隊上有自己知道的紅方 ${seatsTxt(obs, knownOnTeam)}`);
    const wizards = (obs.knownWizards ?? []).filter((id) => teamIds.includes(id));
    if (obs.myRole === 'percival' && wizards.length > 0) parts.push(`帶了梅林／莫甘娜候選 ${seatsTxt(obs, wizards)}`);
    if (knownOnTeam.length > 0) facts.push(`注意：隊上有它親眼看到的紅方 ${plainSeats(obs, knownOnTeam)}`);
    if (obs.myRole === 'percival' && wizards.length > 0) facts.push(`隊上帶了拇指 ${plainSeats(obs, wizards)}`);
  }
  const base: DecisionExplanation = {
    reason: `${parts.join('；')}。`,
    knowledge: describeKnowledge(obs),
    ...campSuspects(obs),
  };
  return withInfo97(obs, () => {
    const real: AgentAction = { type: 'team_select', teamIds: [...teamIds] };
    const replay = replayRule(obs, agent, real);
    const self = teamIds.includes(obs.myPlayerId) ? '含自己' : '不含自己，外灑';
    // 好人派隊評分讀的後驗（派隊的比較和「它怎麼看」都照它，理由是拿掉一件事重算推動那個判斷的那件事）。
    const ev = evidenceFor(obs, agent);
    // 第 1 局不疊人（`loyalR1Spread`）換掉的隊：人選是照前面的提議挑的，不拿後驗的嫌疑比較來解釋（#544）。
    const spread = ranked && replay && !replay.mismatch && r1SpreadReplaced(replay.summary) ? r1SpreadTxt(obs, teamIds, tuningOf(agent)) : null;
    const compare = spread ?? (ranked ? plainTeamCompare(obs, teamIds, ev ? ev.ranked() : ranked, ev ? seatWhyOf(obs, ev) : undefined) : null);
    const choice = choiceTxt(obs, real, `它派 ${plainSeats(obs, teamIds)}（${self}）`, [replay?.plain, compare], facts, replay, agent);
    return { ...withReplay(base, replay, agent), plain: plainOf(obs, 'team_propose', choice, readTxt(obs, ev)) };
  });
}

/** 重算的派隊最後是第 1 局不疊人（`loyalR1Spread`，ForwardAgent）換的（之後還有別的規則換過人選的，人選就不是它決定的）。 */
function r1SpreadReplaced(summary: string | undefined): boolean {
  if (typeof summary !== 'string') return false;
  const labels = teamStepLabels(summary);
  return labels.length > 0 && R1_SPREAD_STEP.test(labels[labels.length - 1]);
}

const R1_SPREAD_STEP = /^R1: do not stack on the players already proposed/;

/**
 * 第 1 局不疊人換掉的隊：引用換掉它的那件事——這一局前面的提議派了誰、這隊的隊友裡哪些前面派過、哪些沒有。
 * 同樣合格的隊裡才照後驗挑最乾淨的（`r1SpreadTeam`），所以不說「它最懷疑誰」。（export 給測試用。）
 */
export function r1SpreadTxt(obs: PlayerObservation, team: readonly string[], tuning: Readonly<AgentTuning>): string {
  const round = obs.currentRound ?? 1;
  const earlier = obs.voteHistory.filter((v) => v.round === round);
  const props = earlier.map((v, i) => `第 ${i + 1} 次 ${plainSeat(obs, v.leader)} 派 ${plainSeats(obs, v.team)}`);
  const seen = r1Appearances(obs);
  const others = team.filter((id) => id !== obs.myPlayerId);
  const reused = others.filter((id) => (seen.get(id) ?? 0) > 0);
  const fresh = others.filter((id) => (seen.get(id) ?? 0) === 0);
  const parts: string[] = [];
  if (props.length > 0) parts.push(`這一局前面的提議：${props.join('、')}`);
  const mine = [
    fresh.length > 0 ? `${plainSeats(obs, fresh)} 前面都沒被派過` : '',
    reused.length > 0 ? `${plainSeats(obs, reused)} 前面派過` : '',
  ].filter((s) => s.length > 0);
  if (mine.length > 0) parts.push(`它這隊的隊友裡 ${mine.join('，')}`);
  const mode = tuning.loyalR1Spread ?? 0;
  parts.push(mode >= 3
    ? '所以人選照「這隊被投票之後，大家最能讀出新東西」來挑，不是照誰比較可疑挑（一樣好的隊裡才挑它眼中最乾淨的）'
    : '所以人選照「不一直疊前面派過的人」來挑，不是照誰比較可疑挑（一樣不疊人的隊裡才挑它眼中最乾淨的）');
  return parts.join('；');
}

export function explainTeamVote(obs: PlayerObservation, approve: boolean, agent?: AvalonAgent): DecisionExplanation {
  const team = obs.proposedTeam ?? [];
  const onTeam = team.includes(obs.myPlayerId);
  const parts: string[] = [];
  parts.push(`自己${onTeam ? '在' : '不在'}隊上`);
  parts.push(`隊長 ${seatTxt(obs, obs.currentLeader)}，本回合第 ${proposalNumber(obs)} 次派隊（已連續否決 ${obs.failCount} 次）`);
  // 站長 11/30：紅方已兩敗、公開必敗的隊（隊長還沒被證明是紅）＝真人嚴重失誤，標出來。
  if (seriousHumanError(obs, team)) parts.push(SERIOUS_HUMAN_ERROR_TEXT);
  const known = new Set(obs.knownEvils);
  const knownOnTeam = team.filter((id) => known.has(id) && id !== obs.myPlayerId);
  const facts: string[] = [];
  if (obs.myTeam === 'evil' && !isOberon(obs)) {
    parts.push(`隊上的紅方隊友：${seatsTxt(obs, knownOnTeam)}`);
    facts.push(plainAlliesOn(obs, team));
  } else {
    if (isOberon(obs)) parts.push(OBERON_NOTE);
    const onTeamRanked = rankRedSuspicion(obs, team);
    if (onTeamRanked.length > 0) parts.push(topTxt(obs, '隊上最可疑', onTeamRanked));
    if (knownOnTeam.length > 0) parts.push(`隊上有自己知道的紅方 ${seatsTxt(obs, knownOnTeam)}`);
    if (knownOnTeam.length > 0) facts.push(`隊上有它親眼看到的紅方 ${plainSeats(obs, knownOnTeam)}`);
  }
  const base: DecisionExplanation = {
    reason: `${approve ? '贊成' : '反對'}：${parts.join('；')}。`,
    knowledge: describeKnowledge(obs),
    ...campSuspects(obs),
  };
  return withInfo97(obs, () => {
    const real: AgentAction = { type: 'team_vote', vote: approve };
    const replay = replayRule(obs, agent, real);
    // 證據只附推動這一票的那條路徑讀的東西（voteEvidence）；引擎的決定被換掉時不附（choiceTxt）。
    const ev = evidenceFor(obs, agent);
    const evidence = replay && !replay.mismatch ? voteEvidence(obs, team, approve, replay.path, ev, tuningOf(agent)) : [];
    const choice = choiceTxt(obs, real, `它投${approve ? '贊成' : '反對'}（${voteKindTxt(onTeam, approve)}）`, [replay?.plain, ...evidence], facts, replay, agent);
    return { ...withReplay(base, replay, agent), plain: plainOf(obs, 'team_vote', choice, readTxt(obs, ev)) };
  });
}

export function explainQuestCard(obs: PlayerObservation, card: 'success' | 'fail', agent?: AvalonAgent): DecisionExplanation {
  const score = questScore(obs);
  if (obs.myTeam !== 'evil') {
    return {
      reason: `好人只能出成功（比分 藍 ${score.good}：紅 ${score.evil}）。`,
      rule: '好人只能出成功',
      knowledge: describeKnowledge(obs),
      ...campSuspects(obs),
      plain: plainOf(obs, 'quest_card', '它出成功：好人只能出成功，沒有別的選擇。'),
    };
  }
  const team = obs.proposedTeam ?? [];
  const known = new Set(obs.knownEvils);
  const visible = team.filter((id) => id === obs.myPlayerId || known.has(id));
  const required = AVALON_CONFIG[obs.playerCount]?.questFailsRequired[obs.currentRound - 1] ?? 1;
  const parts = [
    `${card === 'fail' ? '出失敗' : '出成功'}：隊上看得到的紅方 ${visible.length} 人（含自己：${seatsTxt(obs, visible)}）`,
    `本局需要 ${required} 張失敗`,
    `比分 藍 ${score.good}：紅 ${score.evil}`,
  ];
  if (obs.myRole === 'oberon') parts.push('奧伯倫看不到隊友，不知道隊上還有沒有紅方');
  const base: DecisionExplanation = {
    reason: `${parts.join('；')}。`,
    knowledge: describeKnowledge(obs),
    ...campSuspects(obs),
  };
  return withInfo97(obs, () => {
    const replay = replayRule(obs, agent, { type: 'quest_vote', vote: card });
    const facts = obs.myRole === 'oberon'
      ? `這局要 ${required} 張失敗才會失敗；奧伯倫看不到隊友，不知道隊上還有沒有其他紅方`
      : `這局要 ${required} 張失敗才會失敗；隊上它認得的紅方（含自己）有 ${visible.length} 位：${plainSeats(obs, visible)}`;
    const choice = choiceTxt(obs, { type: 'quest_vote', vote: card }, `它${card === 'fail' ? '出失敗' : '出成功'}`, [replay?.plain], [facts], replay, agent);
    return { ...withReplay(base, replay, agent), plain: plainOf(obs, 'quest_card', choice) };
  });
}

/** 逐隊說為什麼不往兩張失敗隊湖。 */
const twoFailText = (obs: PlayerObservation) => (t: TwoFailTeam): string => {
  const n = ['零', '一', '兩', '三', '四'][t.fails] ?? String(t.fails);
  return t.mine
    ? `${plainSeats(obs, t.others)} 和它一起出過${n}張失敗的任務：它自己是好人，那${n}張失敗就是他們裡至少${n}個紅，不往那隊湖`
    : `${plainSeats(obs, t.others)} 出過${n}張失敗、人數又少的任務：那隊最多一個好人，不往那隊湖`;
};

interface GoodLakeModel {
  /** `lakeValue`：湖的是引擎挑的人，而且他的答案真的會改變下一隊（規則那一行照這個說）。 */
  moves?: boolean;
  parts: string[];
  redRanked: Ranked[];
  /** 白話：純邏輯（湖是找好人、為什麼是他、之後還有沒有湖）；數字只留在 `parts`（細節）。 */
  plain: string;
}

/**
 * `lakeValue`（LakeValue.ts）的理由：他是好人、是壞人，下一局各是哪一隊最穩。`choice` = 引擎照這條算出來的；實際湖的人不是第一名時
 * （騎士自己的風格換過）只說湖他會知道什麼，不說他最有用。白話不寫機率，數字留在 `parts`（細節）。
 * 梅林湖誰照公開的讀法挑（LakeValue.ts），這些數字和隊伍都沒有算他看得到的紅：照實說是大家的讀法，他自己確定的事另外說，不混成一句。
 */
function explainLakeValue(obs: PlayerObservation, targetId: string, choice: GoodLakeChoice, twoFail: readonly TwoFailTeam[]): GoodLakeModel | null {
  const me = choice.seats.find((s) => s.id === targetId);
  if (!me) return null;
  const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;
  const merlin = obs.myRole === 'merlin';
  // 梅林自己推得出目標是誰（`mordredSeats`，最後一湖也算）：不在名單裡 = 一定是好人；名單只剩他 = 他就是莫德雷德。
  const could = mordredSeats(obs);
  const sure = could.length === 0 ? null : !could.includes(targetId) ? 'good' : could.length === 1 ? 'red' : null;
  const byScore = [...choice.seats].sort((a, b) => b.score - a.score);
  const parts = [
    `${merlin ? '以下照公開紀錄，不算它看得到的紅：' : ''}知道他是好是壞，下一隊會過的機率預期多 ${pct(me.gain)}（候選最高 ${pct(Math.max(...choice.seats.map((s) => s.gain)))}）`,
    `${merlin ? '公開紀錄裡' : '我看'}他是紅方的機率 ${Math.round(me.pRed * 100)}%`,
    `${choice.looks ? '加上下一湖在誰手上，' : ''}前三：${byScore.slice(0, 3).map((s) => `${seatTxt(obs, s.id)} ${pct(s.score)}`).join('、')}`,
  ];
  const redRanked = choice.seats.map((s) => ({ id: s.id, score: s.pRed })).sort((a, b) => b.score - a.score || seatOfId(obs, a.id) - seatOfId(obs, b.id));
  const x = plainSeat(obs, targetId);
  const next = obs.questResults.length + 1;
  const { ifGood, ifBad } = me;
  const team = (t: NextTeam): string => plainSeats(obs, teamIdsOf(obs.allPlayerIds, t.team));
  // 最穩的隊換了、但知道答案之後下一隊差不多一樣穩（下一隊本來就幾乎確定會過）= 沒有改變什麼。
  const moves = ifGood !== null && ifBad !== null && ifGood.team !== ifBad.team && me.gain >= LAKE_SAME;
  const first = choice.pick.id === targetId;
  const names = (l: readonly LakeSeat[]): string => plainSeats(obs, l.map((s) => s.id));
  const thumbs = obs.knownWizards ?? [];
  const plain = [
    first && moves ? '湖答案會改變下一隊的人（〈湖中女神〉）' : '湖中是用來找好人（〈湖中女神〉）',
    ...twoFail.map(twoFailText(obs)),
    // 名單照推論的（`could`），不照拿掉的候選：上一個持湖者不能再被湖，但一樣可能是莫德雷德。
    choice.skipped.length > 0 ? `${plainSeats(obs, could)} 那邊開出的失敗比它看得到的紅還多，莫德雷德${could.length > 1 ? '就在他們裡面' : '就是他'}，這一湖不往那裡湖` : '',
    choice.skipped.length === 0 && obs.questResults.length < 4 && could.includes(targetId) ? `莫德雷德${could.length > 1 ? `就在 ${plainSeats(obs, could)} 裡面` : `就是 ${x}`}，但其他能湖的人好壞都確定了，湖了沒有新資訊，才湖回這一隊` : '',
    sure ? `${x} 在它眼裡一定是${sure === 'good' ? '好人' : '莫德雷德'}，這一湖是給全場看的` : '',
    merlin ? '下一隊照大家看得到的紀錄想，不算它看到的紅' : '',
    ifGood && ifBad
      ? moves ? `${merlin ? '大家要是知道 ' : ''}${x} 是好人，第 ${next} 局最穩的是 ${team(ifGood)}；${merlin ? '要是知道他' : ''}是壞人，就換成 ${team(ifBad)}` : `${x} 是好是壞，第 ${next} 局都派 ${team(choice.now)} 就好`
      : `${x} 的好壞照紀錄已經很清楚`,
    first && choice.thumbs.length > 0 ? `湖拇指 ${names(choice.thumbs)} 也差不多有用，但湖他說好，刺殺時會被讀成梅林，先湖別人` : '',
    first && choice.less.length > 0 ? `湖 ${names(choice.less)} 也差不多有用，${choice.looks ? `${x} ${merlin ? '在大家眼裡' : ''}比較像好人` : `前面的隊長比較常派 ${x}，下一隊多半要用到他`}` : '',
    first && choice.quiet.length > 0 ? `${names(choice.quiet)} 差不多有用、${choice.looks ? `${merlin ? '在大家眼裡' : ''}也一樣像好人` : '前面的隊長也一樣常派'}，但 ${x} 是好是壞能說出更多別人的事` : '',
    first && choice.twins.length > 0
      ? `${names(choice.twins)} 和他分不出高下，先湖${choice.by === 'picked' ? '被別人派過比較多次的' : choice.by === 'early' ? '比較早被派過的' : targetId === choice.tail ? '下一局的尾家' : '下一局比較早當隊長的'}` : '',
    thumbs.length === 2 && thumbs.includes(targetId) ? `兩根拇指恰好一紅，湖一根就知道兩根${first && choice.off && next < 5 ? '；另一根比較像莫甘娜，不把下一湖交給他' : ''}` : '',
    targetId === choice.tail ? `他是第 ${next} 局的尾家，前面的隊都沒過就由他派` : '',
    obs.questResults.filter((r) => r === 'fail').length >= 2
      ? moves ? `紅方已經兩勝，第 ${next} 局沒過就輸，先定這一局的人` : ''
      : next < 5 && sure !== 'red' ? sure ? '下一湖也在好人手上' : '湖到好人，下一湖就交到好人手上' : '',
  ].filter(Boolean).join('；');
  return { parts, redRanked, plain, moves: first && moves };
}

/**
 * The `goodLakeInfoMax` numbers for one pick: expected drop of the blues'
 * common uncertainty, the holder's P(red), the trust-chain term and the
 * model's top three. `null` when the model has no consistent world (the
 * policy then fell back to the older rule).
 */
function explainGoodLakeInfo(
  obs: PlayerObservation,
  targetId: string,
  candidates: readonly string[],
  twoFail: readonly TwoFailTeam[] = [],
): GoodLakeModel | null {
  const analysis = analyzeGoodLake(obs, candidates);
  const me = analysis?.candidates.find((c) => c.id === targetId);
  if (!analysis || !me) return null;
  const byScore = [...analysis.candidates].sort(
    (a, b) => b.score - a.score || seatOfId(obs, a.id) - seatOfId(obs, b.id),
  );
  const bestGain = Math.max(...analysis.candidates.map((c) => c.infoGain));
  const parts = [
    `湖下去後藍方共同資訊預期增加 ${fmt(me.infoGain)} bits（候選最高 ${fmt(bestGain)}）`,
    `我看他是紅方的機率 ${Math.round(me.pEvil * 100)}%`,
    analysis.trustWeight > 0
      ? `之後還有湖、紅方還沒拿兩局 → 加信任鏈分 ${fmt(me.trust)}（湖到好人就多一位可信的持湖者）`
      : '紅方已拿兩局或這是最後一次湖 → 不加信任鏈分，只看資訊量',
    `模型總分前三：${byScore.slice(0, 3).map((c) => `${seatTxt(obs, c.id)} ${fmt(c.score)}`).join('、')}`,
  ];
  if (analysis.droppedLakes) parts.push('先前的湖宣告彼此矛盾，這次計算沒有採用它們');
  const redRanked = analysis.candidates
    .map((c) => ({ id: c.id, score: c.pEvil }))
    .sort((a, b) => b.score - a.score || seatOfId(obs, a.id) - seatOfId(obs, b.id));
  const bestInfo = analysis.candidates.filter((c) => Math.round(c.infoGain * 100) === Math.round(bestGain * 100)).map((c) => c.id);
  // 白話只講邏輯（站長 2026-12-10「我們都是純邏輯 思維 想法」）：湖中是找好人（wiki-147「先記住三句話」3）、為什麼是他、之後還有沒有湖；
  // 機率與分數只留在 `parts`（細節）。
  const x = plainSeat(obs, targetId);
  const leastRed = Math.min(...analysis.candidates.map((c) => c.pEvil));
  const why = bestInfo.includes(targetId)
    // 「最分不出好壞」比的是公開紀錄的不確定（`analyzeGoodLake` 的 infoGain 用 common worlds，不含自己看得到的），派西也照實說公開紀錄。
    ? `${x} 還沒被任務或湖確認，公開紀錄裡對他的看法最分不出好壞，湖完它自己知道他的好壞，全場聽到它的宣告`
    : Math.round(me.pEvil * 100) === Math.round(leastRed * 100)
      ? `${x} 是${readBasis(obs) === '公開紀錄' ? '公開紀錄裡' : '它把公開紀錄和它看到的拇指放在一起讀時'}最像好人、又還沒確認的人`
      : `${x} 還沒被任務或湖確認，湖完它自己知道他的好壞，全場聽到它的宣告`;
  // 逐隊說（這次真的拿掉人的那幾支、照開著的位元）：自己坐過的兩張失敗隊（位元 1）和其他的（位元 2）。說的是那一隊的其他隊員（推論的對象）。
  const plain = [
    '湖中是用來找好人（〈湖中女神〉）',
    ...twoFail.map(twoFailText(obs)),
    why,
    analysis.trustWeight > 0
      ? '之後還有湖：湖到好人，下一湖就交到好人手上'
      : '紅方已經兩勝（或這是最後一湖）：這一湖只為了下一局的組合',
    analysis.droppedLakes ? '先前的湖宣告彼此矛盾，這次沒有採用它們' : '',
  ].filter(Boolean).join('；');
  return { parts, redRanked, plain };
}

const LAKE_REF_NOTE = '（湖誰還牽涉到其他規則，這裡列的是它當時看得到的參考資料，不代表就是這個原因）';

export function explainLakeTarget(
  obs: PlayerObservation,
  targetId: string,
  eligible: readonly string[],
  tuning: AgentTuning = getDefaultAgentTuning(),
): DecisionExplanation {
  const candidates = eligible.filter((id) => id !== obs.myPlayerId);
  const pick = `它湖 ${plainSeat(obs, targetId)}`;
  // 還湖 (Edward 2026-10-26, `returnLake`): the previous lake declared this holder red and a publicly
  // certain-good seat could be laked — the pick returns the lake (not returning it = 認壞).
  const back = tuning.returnLake ? returnLakeOptions(obs, obs.myPlayerId, candidates) : [];
  if (back.includes(targetId)) {
    return {
      reason: `湖 ${seatTxt(obs, targetId)}：上一個湖宣告自己是紅，${seatsTxt(obs, back)} 照公開紀錄確定是好人，把湖交給其中一位（還湖）。`,
      rule: '還湖：被上一個湖說壞的人，把湖交給確定是好人的玩家；不還湖等於認壞',
      knowledge: describeKnowledge(obs),
      suspects: [],
      plain: plainOf(obs, 'lake_target', `${pick}。上一個湖宣告它是壞人，而 ${plainSeats(obs, back)} 照公開紀錄確定是好人：把湖交給確定的好人（還湖），不還湖等於承認自己是壞人。`),
    };
  }
  const parts: string[] = [`候選 ${candidates.length} 人`];
  parts.push(`${seatTxt(obs, targetId)} ${questRecordTxt(obs, targetId)}`);
  if (obs.myTeam === 'evil' && !isOberon(obs)) {
    const isAlly = obs.knownEvils.includes(targetId);
    const ranked = rankMerlinLike(obs, candidates);
    let choice: string;
    if (isAlly) {
      const allies = rankHistorySuspicion(obs, candidates.filter((id) => obs.knownEvils.includes(id)));
      const pressure = scoreOf(allies, targetId, 0);
      parts.push(`${seatTxt(obs, targetId)} 是紅方隊友（湖隊友可以幫他洗白；任務紀錄嫌疑分 ${fmt(pressure)}）`);
      choice = `${pick}：他是它的紅方隊友，湖隊友之後可以宣告他是好人、幫他洗白。`;
    } else {
      parts.push(`${seatTxt(obs, targetId)} 不是已知隊友，${scoreTxt(ranked, targetId, '像梅林分數', '高', 0)}`);
      choice = `${pick}（不是它認得的隊友）：照公開紀錄，${plainSeat(obs, targetId)} 像梅林的程度${allTied(ranked) ? '跟其他候選一樣（還看不出誰像梅林）' : `在候選中${rankTxt(ranked, targetId, '高').replace('候選中', '')}`}。${LAKE_REF_NOTE}`;
    }
    return {
      reason: `湖 ${seatTxt(obs, targetId)}：${parts.join('；')}。`,
      knowledge: describeKnowledge(obs),
      ...suspectsOf(obs, '像梅林', ranked),
      plain: plainOf(obs, 'lake_target', choice, plainReadMerlin(obs, ranked, '在可以湖的人裡：')),
    };
  }
  if (isOberon(obs)) parts.push(OBERON_NOTE);
  // The avoid set the pick itself uses (2026-10-26 review): a good holder's is
  // `goodLakeAvoidSet` — Percival's blue lake (`percivalBlueLake`, D4) avoids
  // the known reds only, never the thumbs (Percival cannot tell Merlin from
  // Morgana, so lake a thumb DOES give new information).
  const avoid = obs.myTeam === 'good'
    ? goodLakeAvoidSet(obs, tuning)
    : new Set([...obs.knownEvils, ...(obs.knownWizards ?? [])]);
  let settled = false;
  // A good holder picks with `lakeValue` (LakeValue.ts, 2026-12-23 default; before that `goodLakeInfoMax`,
  // GoodLakeInfo.ts) — show that model's numbers, not a proxy score.
  if (obs.myTeam === 'good' && !avoid.has(targetId)) {
    // `lakeNoTwoFailTeam`（LakeTwoFail.ts）：忠臣、派西持湖不往自己坐過的兩張失敗隊湖——說出拿掉了誰，模型也只比剩下的人。
    const two = lakeTwoFailFilter(tuning, obs, candidates.filter((id) => !avoid.has(id)));
    const choice = goodLakeChoice(tuning, obs, two.kept);
    const model = choice ? explainLakeValue(obs, targetId, choice, two.teams) : tuning.goodLakeInfoMax ? explainGoodLakeInfo(obs, targetId, two.kept, two.teams) : null;
    // 照紀錄已經確定的人（`lakeOffIron`）不在 `choice` 裡：不拿別的模型的數字當理由，走下面的一般說法。
    settled = choice !== null && !model && !choice.skipped.includes(targetId);
    if (model) {
      return {
        reason: `湖 ${seatTxt(obs, targetId)}：${[...parts, ...model.parts].join('；')}。`,
        rule: !choice ? '好人湖：共同資訊極大化' : model.moves ? '好人湖：答案會改變下一隊的人' : '好人湖',
        knowledge: describeKnowledge(obs),
        suspects: toSuspects(obs, model.redRanked),
        suspectsLabel: choice && obs.myRole === 'merlin' ? '紅方機率（公開紀錄）' : '紅方機率（持湖者看法）',
        suspectsNote: tieNote(model.redRanked, 3),
        plain: plainOf(obs, 'lake_target', `${pick}。${model.plain}。`, plainReadRed(obs, model.redRanked, '在可以湖的人裡，', undefined, choice && obs.myRole === 'merlin' ? '照公開紀錄大家' : '它')),
      };
    }
  }
  // Both public scores are shown; neither is claimed to be the one the lake
  // policy used (the good / Oberon lake rule may change between versions).
  const ranked = rankRedSuspicion(obs, candidates);
  parts.push(scoreTxt(ranked, targetId, '金字塔紅方嫌疑', '可疑', 0.5));
  const hist = rankHistorySuspicion(obs, candidates);
  parts.push(scoreTxt(hist, targetId, '任務／投票紀錄嫌疑分', '高', 0, `最高 ${rankedTxt(obs, hist, 2)}`));
  if (ranked.length > 0 && !allTied(ranked)) {
    parts.push(`金字塔最可疑：${rankedTxt(obs, ranked, 2)}；最不可疑：${rankedTxt(obs, [...ranked].reverse(), 2)}`);
  }
  if (avoid.has(targetId)) parts.push('注意：目標是自己已知身分的人，這次湖得不到新資訊');
  if (settled) parts.push('注意：目標的好壞照紀錄已經確定，這次湖得不到新資訊');
  const where = allTied(ranked) ? '候選看起來都差不多可疑' : `${plainSeat(obs, targetId)} 的可疑程度在候選中${rankTxt(ranked, targetId, '可疑').replace('候選中', '')}`;
  const choice = [
    `${pick}（${plainSeat(obs, targetId)} ${questRecordTxt(obs, targetId)}）`,
    `照公開紀錄，${where}`,
    avoid.has(targetId) ? `注意：${plainSeat(obs, targetId)} 的身分它已經知道，這次湖得不到新資訊` : '',
    settled ? `注意：${plainSeat(obs, targetId)} 的好壞照紀錄已經確定，這次湖得不到新資訊` : '',
  ].filter(Boolean).join('。');
  return {
    reason: `湖 ${seatTxt(obs, targetId)}：${parts.join('；')}。`,
    knowledge: describeKnowledge(obs),
    ...suspectsOf(obs, isOberon(obs) ? '紅方嫌疑（公開紀錄）' : '紅方嫌疑', ranked),
    plain: plainOf(obs, 'lake_target', `${choice}。${LAKE_REF_NOTE}`, plainReadRed(obs, ranked, '在可以湖的人裡，')),
  };
}

export function explainLakeClaim(
  obs: PlayerObservation,
  targetId: string,
  actual: 'good' | 'evil' | undefined,
  claim: 'good' | 'evil' | null,
  tuning: AgentTuning = getDefaultAgentTuning(),
): DecisionExplanation {
  const seen = actual === 'good' ? '好人' : actual === 'evil' ? '壞人' : '（未知）';
  const parts: string[] = [];
  const truthful = claim !== null && actual !== undefined && claim === actual;
  if (claim === null) {
    parts.push(`看到 ${seatTxt(obs, targetId)} 是${seen}，不公開結果`);
  } else {
    parts.push(`看到 ${seatTxt(obs, targetId)} 是${seen}，宣告${claim === 'good' ? '好人' : '壞人'}（${truthful ? '說實話' : '說謊'}）`);
  }
  const isAlly = obs.myTeam === 'evil' && !isOberon(obs) && obs.knownEvils.includes(targetId);
  if (obs.myTeam === 'evil' && !isOberon(obs)) {
    parts.push(isAlly ? '對象是紅方隊友' : '對象不是已知隊友');
  } else if (isOberon(obs)) {
    parts.push('奧伯倫不認識隊友，看到紅方也不知道是誰');
  }
  // A red holder who declares nothing because both claims would prove it red
  // (batch 1F, `redPossibleClaimsOnly`): say so (2026-10-26 review).
  let rule: string | undefined = obs.myTeam === 'good' ? '好人照實宣告' : undefined;
  let bothImpossible = false;
  if (obs.myTeam === 'evil' && claim === null && tuning.redPossibleClaimsOnly
    && !claimPossibleForGoodHolder(obs, obs.myPlayerId, targetId, 'good')
    && !claimPossibleForGoodHolder(obs, obs.myPlayerId, targetId, 'evil')) {
    rule = '紅方只做可能為真的宣告：照公開紀錄，好人持湖者宣「好人」或「壞人」都不可能，兩種宣告都會證明自己是紅 → 不宣告';
    bothImpossible = true;
  }
  const target = plainSeat(obs, targetId);
  const said = claim === 'good' ? '好人' : '壞人';
  let choice: string;
  if (obs.myTeam === 'good') {
    choice = claim === null
      ? `它湖了 ${target}，沒有可以宣告的結果，所以不宣告。`
      : `它湖了 ${target}，看到是${seen}。好人持湖一律照實宣告，所以說 ${target} 是${said}。`;
  } else if (claim === null) {
    choice = bothImpossible
      ? `它湖了 ${target}，看到是${seen}。照公開紀錄，不管宣告好人或壞人都會證明它自己是紅方，所以不宣告。`
      : `它湖了 ${target}，看到是${seen}，選擇不公開結果。`;
  } else {
    const who = isAlly ? `（${target} 是它的紅方隊友）` : isOberon(obs) ? '（奧伯倫不認識隊友，看到壞人也不知道是不是自己人）' : '';
    choice = truthful
      ? `它湖了 ${target}，看到是${seen}${who}，照實宣告 ${target} 是${said}。`
      : `它湖了 ${target}，看到是${seen}${who}，卻宣告 ${target} 是${said}（說謊${isAlly && claim === 'good' ? '，替隊友洗白' : ''}）。`;
  }
  return {
    reason: `${parts.join('；')}。`,
    rule,
    knowledge: describeKnowledge(obs),
    ...campSuspects(obs),
    plain: plainOf(obs, 'lake_declare', choice),
  };
}

/** 刺殺的白話名次：先看分層，再看分數；`front` 是真正挑人的那一層。 */
function assassinPlain(
  obs: PlayerObservation,
  targetId: string,
  candidates: readonly string[],
  tiers: string[],
  front: readonly string[],
  scoreOf: (id: string) => number,
  scoreWord: string,
): { read: string; choice: string } {
  const ranked = [...front].sort((a, b) => scoreOf(b) - scoreOf(a) || seatOfId(obs, a) - seatOfId(obs, b));
  const head = `候選是 ${candidates.length} 位不是紅方的人：${plainSeats(obs, candidates)}`;
  const tierTxt = tiers.length > 0 ? `${tiers.join('；')}` : '';
  let rankLine = '';
  if (ranked.length > 1) {
    const [a, b] = ranked;
    // 分數換成「在這一層裡是梅林的機會」（softmax）只為了說「領先多少」，數字本身收在細節。
    const mx = Math.max(...ranked.map(scoreOf));
    const w = ranked.map((id) => Math.exp(scoreOf(id) - mx));
    const sum = w.reduce((x, y) => x + y, 0) || 1;
    const gap = (w[0] - w[1]) / sum;
    rankLine = `${front.length < candidates.length ? `剩下的 ${front.length} 人裡，` : ''}照${scoreWord}，最像梅林的是 ${plainSeat(obs, a)}，其次 ${plainSeat(obs, b)}（${gap >= 0.1 ? `${plainSeat(obs, a)} 明顯領先` : '兩人很接近'}）`;
  } else if (ranked.length === 1) {
    rankLine = `只剩 ${plainSeat(obs, ranked[0])} 一個人可以選`;
  }
  const read = [head, tierTxt, rankLine].filter(Boolean).join('。') + '。';
  const top = ranked[0];
  const choice = top === targetId
    ? `它刺 ${plainSeat(obs, targetId)}：在最後考慮的人裡最像梅林`
    : front.includes(targetId)
      ? `它刺 ${plainSeat(obs, targetId)}（照${scoreWord}他不是第一名）`
      : `它刺 ${plainSeat(obs, targetId)}（他本來被排在後面）`;
  return { read, choice };
}

/**
 * The assassination. Since logic-first batch 1G (2026-10-26, practice report
 * (b)) the text states the visible-red tier whenever it applies: the
 * candidates who, as captain on a non-forced proposal, certainly put a red
 * Merlin sees on their team, ranked below everyone who never did
 * (`assassin/VisibleRedProposals.ts`). With the assassination model on, the
 * ranked list is the model's probability (what the pick uses, with the
 * batch-1G likelihood when that switch is on); the ToM Merlin probability
 * stays in the text as a second opinion.
 */
export function explainAssassination(
  obs: PlayerObservation,
  targetId: string,
  agent?: AvalonAgent,
  tuning: AgentTuning = agent instanceof HeuristicAgent ? agent.tuning : getDefaultAgentTuning(),
): DecisionExplanation {
  const evil = new Set([...(obs.allEvilIds ?? []), ...obs.knownEvils, obs.myPlayerId]);
  const candidates = obs.allPlayerIds.filter((id) => !evil.has(id));
  let tom: Ranked[] = [];
  try {
    const { mindBy } = interpret(obs);
    tom = candidates
      .map((id) => ({ id, score: mindBy.get(id)?.predictedRoleProb.merlin ?? 0 }))
      .sort((a, b) => b.score - a.score || seatOfId(obs, a.id) - seatOfId(obs, b.id));
  } catch {
    tom = [];
  }
  let model: Ranked[] = [];
  if (tuning.assassinModel && candidates.length > 0) {
    const probs = adjustedProbabilities(obs, candidates, scoreAssassinCandidates(obs, candidates), tuning.assassinVisibleRedLikelihood);
    model = candidates
      .map((id) => ({ id, score: probs.get(id) ?? 0 }))
      .sort((a, b) => b.score - a.score || seatOfId(obs, a.id) - seatOfId(obs, b.id));
  }
  const like = rankMerlinLike(obs, candidates);
  const parts: string[] = [`候選 ${candidates.length} 人（排除紅方）`];
  const tierPlain: string[] = [];
  let pool: string[] = [...candidates];
  let rule: string | undefined;
  if (tuning.assassinVisibleRedTier && candidates.length > 0) {
    const evidence = visibleRedEvidence(obs, candidates, tuning.assassinIgnoreDoomed, (tuning.assassinReuseRead ?? 0) >= 1, ((tuning.assassinNeedTwo73 ?? 0) & 1) !== 0);
    const flagged = candidates.filter((id) => evidence.get(id)?.tier === 1);
    if (flagged.length > 0 && flagged.length < candidates.length) {
      parts.push(
        `${seatsTxt(obs, flagged)}當隊長時把梅林一定看得到的紅（刺殺者自己、奧伯倫，或兩位隊友都在、其中一位一定是莫甘娜）放進自己的隊（第 5 次強制提議也算），`
          + `真人梅林很少這樣派（刺殺時約一成的梅林有過、其他好人約四成），排在其餘 ${candidates.length - flagged.length} 人之後`,
      );
      tierPlain.push(`${plainSeats(obs, flagged)} 當隊長時曾把梅林一定看得到的紅方放進自己的隊——真人梅林很少這樣派（刺殺時約一成的梅林有過、其他好人約四成），所以先排到後面`);
      rule = '刺殺（像真人的規則）：當隊長時確定把梅林看得到的紅放進自己隊的人排在後面，其餘再看分數';
    } else if (flagged.length === candidates.length) {
      parts.push('每位候選當隊長時都曾把梅林一定看得到的紅放進自己的隊，改照分數');
      tierPlain.push('每位候選當隊長時都曾把梅林一定看得到的紅方放進自己的隊，這一條分不出人，改照分數');
    }
    pool = tierCandidates(candidates, evidence);
    // Round 23 `assassinDoomedRead` 1 / 3: the second tier (doomed R1–R2 leads with a seen red, R2 re-proposal of R1 excepted).
    const doomedMode = tuning.assassinDoomedRead ?? 0;
    if (doomedMode === 1 || doomedMode === 3) {
      const tierPool = pool;
      const kept = doomedTierCandidates(obs, tierPool);
      if (kept.length < tierPool.length) {
        const dropped = tierPool.filter((id) => !kept.includes(id));
        parts.push(`${seatsTxt(obs, dropped)}在第 1、2 局注定被否決的提議放了梅林看得到的紅（第 2 局照派成功的第 1 局隊不算），排在其餘 ${kept.length} 人之後`);
        tierPlain.push(`${plainSeats(obs, dropped)} 在第 1、2 局注定被否決的提議裡放了梅林看得到的紅方，也往後排`);
      }
      pool = kept;
    }
  }
  if (model.length > 0) {
    parts.push(scoreTxt(model, targetId, '刺殺模型機率', '高', 0, `前三：${rankedTxt(obs, model)}`));
  }
  if (tom.length > 0) {
    parts.push(scoreTxt(tom, targetId, 'ToM 梅林機率', '高', 0, `前三：${rankedTxt(obs, tom)}`));
  }
  parts.push(scoreTxt(like, targetId, '像梅林分數', '高', 0));
  const ranked = model.length > 0 ? model : tom.length > 0 ? tom : like;
  const label = model.length > 0 ? '刺殺模型機率' : tom.length > 0 ? '梅林機率' : '像梅林';
  const base: DecisionExplanation = {
    reason: `刺 ${seatTxt(obs, targetId)}：${parts.join('；')}。`,
    knowledge: describeKnowledge(obs),
    ...suspectsOf(obs, label, ranked),
  };
  const replay = replayRule(obs, agent, { type: 'assassinate', targetId });
  const replayed = withReplay(base, replay, agent);
  // 白話：刺殺真正用的分數（`assassinationReadout`：分層之後挑分數最高的）；沒有時用上面的排名。
  let readout: ReturnType<HeuristicAgent['assassinationReadout']> = null;
  try {
    readout = agent instanceof HeuristicAgent ? agent.assassinationReadout(obs) : null;
  } catch {
    readout = null;
  }
  const front = readout ? readout.front : (pool.length > 0 ? pool : candidates);
  const scoreFn = readout
    ? (id: string): number => readout?.scores.get(id) ?? -Infinity
    : (id: string): number => Math.log(Math.max(1e-9, scoreOf(ranked, id, 0)));
  const ap = assassinPlain(obs, targetId, readout ? readout.candidates : candidates, tierPlain, front, scoreFn, readout || model.length > 0 ? '它的刺殺評分' : '像梅林的程度');
  const plain: PlainReason = {
    know: plainKnow(obs, 'assassinate'),
    read: ap.read,
    choice: choiceTxt(obs, { type: 'assassinate', targetId }, '', [ap.choice], [], replay, agent),
  };
  const out = rule ? { ...replayed, rule: replayed.rule ? `${rule}（${replayed.rule}）` : rule } : replayed;
  return { ...out, plain };
}
