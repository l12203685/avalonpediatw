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
 *     decision it kept (`decisionOf`, `explainSnapshot`); when it kept none,
 *     the decision is replayed through `ForwardAgent.decide` on a SHADOW
 *     baseline (fresh `HeuristicAgent` with the bot's tuning), so the live
 *     agent is never called twice, and a mismatch with the real choice is
 *     flagged in the text. Delegated decisions (R1–R2 vote rule, quest-card
 *     rule, assassination) only report which path was taken.
 *
 * Text is Traditional Chinese (Taiwan); seat 10 reads「0家」.
 */
import type { AgentAction, AvalonAgent, PlayerObservation, QuestRecord, VoteRecord } from './types';
import { SERIOUS_HUMAN_ERROR_TEXT, observerLakeTargets, observerStats, observerVoteBreach, seriousHumanError } from './ObserverRules';
import { HeuristicAgent } from './HeuristicAgent';
import { computePyramidScores } from './baseline';
import { beliefOptionsFrom, defaultBeliefOptions } from './belief/BeliefOptions';
import { failCards, missionFailed } from './missionFacts';
import { ForwardAgent, USE_FORWARD_REASONING, interpret, type ForwardDecision } from './forward';
import { estimateMerlinLikenessFromHistory, estimateSuspicionFromHistory, goodLakeAvoidSet, nextLakeExists, pickLakeTargetForTeam, type GoodLakeChoice, type LakeRule, type LakeTrace } from './LakePolicy';
import { claimPossibleForGoodHolder, returnLakeOptions } from './belief/Certainty';
import { anyGate, certaintyFor, gateOptionsFrom, teamGateBreach } from './LogicGates';
import { analyzeGoodLake } from './GoodLakeInfo';
import { LAKE_SAME, lakePlanNow, lakePlanSwap, lakePlanTeam, teamIdsOf, type LakeSeat, type NextTeam } from './LakeValue';
import { mordredAvoidNow, mordredSeats, type TwoFailTeam } from './LakeTwoFail';
import { getDefaultAgentTuning, type AgentTuning } from './AgentTuning';
import { withSeededRandom } from './benchmark/agreement';
import { redR1TeamPlanDraws, replayBothDraws, visibleTeammatesOn } from './RedR1Teammate';
import { percivalNoThumbsR1Active, percivalR1ThumbException } from './PercivalThumbs';
import { percivalR1LeadApplies, percivalR1TeamLegal } from './PercivalR1Lead';
import { percivalFlowLeadRoute, percivalFlowLeadTeam, percivalFlowPick, percivalFlowPlain, percivalThumbSeatCheck, percivalThumbSeatPlain } from './PercivalFlowLead';
import { loyalIntervalSwap, loyalIntervalSwapPlain, loyalIntervalTeam, loyalIntervalVote, loyalIntervalVotePlain, loyalIntervalVoteRead } from './LoyalInterval';
import { MERLIN_LV_ABILITY_TRACE, MERLIN_LV_TRACE, merlinLoyalViewPlain } from './MerlinLoyalView';
import { MERLIN_BASE_TRACE, merlinLoyalBasePlain } from './MerlinLoyalBase';
import { r12MixFirst94 } from './Round94';
import { round92Stats } from './Round92';
import { AVALON_CONFIG } from '@avalon/shared';
import { IRON_TRACE, enforceIronRules, ironFixDeclare, ironGateStats, ironLakeTargets } from './IronGate';
import { ironViewNow } from './IronRead';
import { consensusActRB, consensusStats, earlyOnTeamVote, machineOf } from './consensus/ConsensusTeam';
import type { MachineState } from './consensus/SpectrumMachine';
import { exactPick53Team } from './Round53';
import { roundStake, teamFloor, teamFloorNow, teamFloorSwap } from './TeamFloor';
import { keepProvenNow, keepProvenSwap } from './KeepProven';
import { selfCheckNow, selfCheckSwap, selfCheckTeam } from './SelfCheck';
import { clearInfo97, infoText97, lastInfo97 } from './info/core97';
import { scoreAssassinCandidates } from './assassin/AssassinModel';
import { merlinPickFacts } from './redAssassinTalk';
import { adjustedProbabilities, doomedTierCandidates, tierCandidates, visibleRedEvidence } from './assassin/VisibleRedProposals';
import {
  type PlainKind, type PlainReason, type SeatWhy, plainActionTxt, plainAlliesOn, plainDoubtOn, plainKnow, plainMismatch, plainMissionsOn, plainMostSuspected, plainReadMerlin, plainReadRed, plainRuleText,
  plainCopyBan, plainScored, plainSeat, plainSeatFacts, plainSeats, plainSecondProposal, plainSelfCheck, plainTeamCompare, plainTeamFloor, plainTeamSteps, readBasis, seesAllies, teamStepLabels, unknownTeamSteps,
  voteKindTxt,
} from './explainPlain';
import { BayesEvidence, certaintyDrivers, driversSuffice, eventZh, type EvidenceEvent } from './explainEvidence';
import { flowReadFor, flowTailZh, type SeatLean } from './explainFlow';
import { offTeamR5NoWhite, onTeamRedsRead, onTeamRuleVote, r1Appearances } from './BlueRound33';
import { teamSafeMinReds } from './GoodCleanVote';
import { bayesOptionsOf, shareOwnViewOffsets, type BayesOptions } from './belief/BayesBelief';
import { ownViewParents } from './belief/ownViewLink';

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

/** 白話用的名次（不寫第幾名、幾人同分，#596）：最前面的 = `most`、最後面的 = `least`（有人並列加「人之一」）、其他 = `mid`。 */
function standTxt(ranked: readonly Ranked[], id: string, most: string, least: string, mid: string): string {
  const me = ranked.find((r) => r.id === id);
  if (!me) return mid;
  const tied = ranked.some((r) => r.id !== id && same(r.score, me.score)) ? '人之一' : '';
  if (!ranked.some((r) => r.score > me.score && !same(r.score, me.score))) return `${most}${tied}`;
  if (!ranked.some((r) => r.score < me.score && !same(r.score, me.score))) return `${least}${tied}`;
  return mid;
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

/**
 * 出手當下的觀察複製一份，之後拿它產生理由（觀察跟房間共用紀錄陣列，晚一點算時房間已經往下走了）。複製不了（不是純資料）回 null，呼叫端當場算。
 * 複製帶不走掛在原本觀察上的 Round 38 `ownView` 偏移（WeakMap）：接過來共用同一份，不然全場第一次派隊（沒有紀錄當種子）複本會重新抽，
 * 理由講的就不是那一手讀的後驗。`agent` = 剛做完這個決定的 AI：它當時走的前向推理（`decisionOf`）、持湖時挑的人和宣告（`lakes`）也接到複本上。
 * 練習局（GameServer）和「我的騎士」自我對打（myKnightSelfPlay）都用這一個。
 */
export function explainSnapshot(obs: PlayerObservation, agent?: AvalonAgent): PlayerObservation | null {
  let snap: PlayerObservation;
  try {
    snap = structuredClone(obs);
  } catch {
    return null;
  }
  shareOwnViewOffsets(obs, snap);
  const made = decisionOf(obs, agent);
  if (made) decisions.set(snap, { ...made, obs: undefined }); // 原本那一份的紀錄會跟著房間變長：複本照自己（抽樣已經接過來）
  const lake = agent instanceof HeuristicAgent && agent.lastLake?.obs === obs ? agent.lastLake : null;
  if (lake) lakes.set(snap, { target: lake.target && { ...lake.target }, claim: lake.claim && { ...lake.claim }, knight: hasResidualLayer(agent) });
  return snap;
}

/** 那一次持湖真的挑了誰、宣告什麼（`HeuristicAgent.lastLake`）；`knight` = 有模仿層的 AI騎士。 */
type MadeLake = Pick<NonNullable<HeuristicAgent['lastLake']>, 'target' | 'claim'> & { knight: boolean };
const lakes = new WeakMap<PlayerObservation, MadeLake>();

/** 湖的人就是引擎的規則挑的、中間沒有被換過：走的是哪一條規則；換過 = null；沒有留下當時的決定 = undefined。 */
function keptLakeRule(obs: PlayerObservation, targetId: string): LakeRule | null | undefined {
  const t = lakes.get(obs)?.target;
  if (!t) return undefined;
  return [t.engine, t.gated ?? targetId, t.layer ?? targetId].every((id) => id === targetId) ? t.rule : null;
}

/** 一個決定當時真的走的前向推理（動作和軌跡在 `forward.last`）和所有層之後的動作（最後一步的鐵邏輯閘門之前，見 `ironFinal`）。 */
interface MadeDecision { agent: HeuristicAgent; forward: ForwardAgent; action: AgentAction; /** 那個決定讀的那一份觀察（複本沒有）。 */ obs?: PlayerObservation }
const decisions = new WeakMap<PlayerObservation, MadeDecision>();

/** `agent` 在 `obs`（或它的複本，`explainSnapshot`）上做的那個決定；它上一個決定不是這一手、或沒有留下來 = null（呼叫端重算）。 */
function decisionOf(obs: PlayerObservation, agent: AvalonAgent | undefined): MadeDecision | null {
  // 資訊核心（`entropyCore97`）的逐項拆解是重算的時候記的（`withInfo97`）：開著就照舊重算。
  if (!(agent instanceof HeuristicAgent) || (agent.tuning.entropyCore97 ?? 0) > 0) return null;
  const kept = decisions.get(obs);
  if (kept) return kept.agent === agent ? kept : null;
  // 同一手的複本才認；換成別的角色去想的那種觀察（梅林用忠臣視角）也連得到原本那一手，不算。
  const last = agent.lastForward;
  return last?.forward.last && last.obs.myRole === obs.myRole && [last.obs, ...ownViewParents(last.obs)].includes(obs) ? { agent, forward: last.forward, action: last.action, obs: last.obs } : null;
}

interface ReplayResult {
  rule: string;
  /** The engine's decision (kept or replayed) differs from the real action. */
  mismatch: boolean;
  /** 沒有留下當時的決定、重算又用到亂數：重算的動作只是另一次抽籤，不能說成引擎本來的決定。 */
  drawn?: boolean;
  /** 對不上的原因（`plainMismatch` 的 `why`）。 */
  why?: 'imitated' | 'drawn' | 'replaced';
  /** The same path in plain words (explainPlain.ts); undefined when it has none. */
  plain?: string;
  /** `plain` 已經把這一隊從頭推到尾（區間、兩個世界、梅林的忠臣視角地基）：後面不再接「隊上最沒把握的是誰」那種比較。 */
  derived?: boolean;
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

/** 決策最後一步的鐵邏輯閘門（IronGate.ts）把 `a` 換成什麼。重播用：它的計數先存起來、跑完放回去。 */
function ironFinal(obs: PlayerObservation, a: AgentAction): AgentAction {
  const saved = { ...ironGateStats };
  try { return enforceIronRules(obs, a); } finally { Object.assign(ironGateStats, saved); }
}

/** 鐵邏輯閘門換掉動作時的理由（IronGate.ts）。 */
function ironExplain(obs: PlayerObservation, action: AgentAction): string {
  if (action.type === 'team_select') {
    return `鐵邏輯（第三方讀主觀視角）：前向推理原本的隊，從「自己若是好人」的視角讀會被讀成鐵紅（派鐵紅、一定有紅、湖鏈 a > b o 派 a 不派 b、漏派鐵藍、外白太多）→ 改派 ${seatsTxt(obs, action.teamIds)}`;
  }
  if (action.type === 'team_vote') return '鐵邏輯（第三方讀主觀視角）：贊成會違反「自己若是好人」的視角（隊上有鐵紅、一定有紅或外白太多）→ 反對';
  return '鐵邏輯（第三方讀主觀視角）';
}

/**
 * 前向推理最後一關（鐵邏輯、表壞認定規則）換過動作時的理由；沒有換過 = null。描述（`chosen.description`）還是原本那條規則的，
 * 不能拿來解釋換過的動作——第 1、2 局的正常票也會過這兩關（原本會說「在隊上就贊成」，可是它投了反對）。
 */
function gateReason(obs: PlayerObservation, action: AgentAction, summary: unknown): { rule: string; plain: string } | null {
  if (typeof summary !== 'string') return null;
  if (summary.endsWith(IRON_TRACE)) return { rule: ironExplain(obs, action), plain: ironPlain(obs, action) };
  if (action.type !== 'team_vote' || !/→ 表壞認定規則[^→]*$/.test(summary)) return null;
  const why = observerVoteBreach(obs, obs.myPlayerId, obs.proposedTeam ?? []);
  const plain = why === 'OBS-P3'
    ? '隊上有湖過它、說它是壞人的人：它要是好人，那個人一定是紅方；這局一張失敗就夠，贊成等於承認自己是紅方，所以反對'
    : why === 'OBS-L1'
      ? '隊上有它湖過、宣告是壞人的人；這局一張失敗就夠，贊成等於承認自己是紅方，所以反對'
      : '照公開紀錄，這隊一定會失敗，誰贊成都會被當成紅方，所以反對';
  return { rule: `表壞認定規則（${why ?? 'OBS-V'}）：贊成這隊，公開紀錄就會把自己認成紅方 → 反對`, plain };
}

/** 鐵邏輯閘門換掉動作時的白話。 */
function ironPlain(obs: PlayerObservation, action: AgentAction): string {
  if (action.type === 'team_select') {
    return `鐵邏輯檢查：原本挑的隊，換成「假設自己是好人」的角度來看，會被看出一定有紅方（例如派了公開推得是紅方的人、漏派公開推得是好人的人，或外白的人太多），所以改派 ${plainSeats(obs, action.teamIds)}`;
  }
  if (action.type === 'team_vote') return '鐵邏輯檢查：贊成這隊會跟「自己是好人」的立場矛盾（隊上有公開推得是紅方的人、一定有紅方，或外白的人太多），所以反對';
  return '鐵邏輯檢查換掉了原本的決定';
}

/** `replayPath` 給軌跡之後的步驟（共識層、區間判斷、最後一關）改過的票的路徑名稱：原本那條路徑讀的證據不是這一票的理由，`voteEvidence` 不引用。 */
const LATER_VOTE = 'vote changed by a later step';
const REJECT: AgentAction = { type: 'team_vote', vote: false };

/** 共識層（`consensusActRB`）會不會把這張贊成改成反對。說明用：它的計數先存起來、跑完放回去。 */
function consensusRejects(tuning: Readonly<AgentTuning>, obs: PlayerObservation, yes: AgentAction): boolean {
  const saved = { ...consensusStats.vote };
  try {
    const a = consensusActRB(tuning, obs, yes);
    return a.type === 'team_vote' && !a.vote;
  } finally {
    Object.assign(consensusStats.vote, saved);
  }
}

/**
 * 五格為什麼把一家放在紅的那一邊：照狀態機自己記的來源寫（推得出來的、鐵邏輯的讀法、出過的任務、湖的宣告，都沒有才說派隊和票；
 * `SeatState`、`sourceKeyLabel`）。沒有記來源 = ''。（export 給測試用。）
 */
export function consensusRedWhy(obs: PlayerObservation, m: Pick<MachineState, 'seats' | 'history'>, id: string): string {
  const s = m.seats.get(id);
  if (!s) return '';
  const read = s.moduleBin ? [...m.history].reverse().find((h) => h.seat === id)?.trigger ?? '' : null;
  if (s.fact === 'red' || read?.includes('公開推得')) return '照任務和湖推得出一定是紅方';
  if (s.source === 'thumbFake') return '另一根拇指幾乎確定是梅林，剩下這根就是莫甘娜';
  if (read !== null) return read.includes('R-CHAIN') ? '派了湖人的那位、卻沒帶他宣告是好人的人' : read.includes('隊內白') ? '在隊上贊成過一定有紅方的隊' : '假設是好人，派的隊或投的票就說不通';
  const of = (kind: string): string[] => s.red.filter((k) => k.startsWith(kind)).map((k) => k.slice(kind.length));
  const quests = of('Q:');
  const lakes = of('L:');
  const said = [
    quests.length > 0 ? `出過第 ${quests.join('、')} 局有失敗牌的任務` : '',
    lakes.length > 0 ? `被 ${plainSeats(obs, lakes)} 湖、宣告是壞人` : '',
  ].filter((x) => x.length > 0);
  if (said.length > 0) return said.join('、');
  if (of('S:').length > 0) return '自己派的隊或宣告跟紀錄對不上';
  if (of('A:').length > 0) return '派隊和票像是多知道了什麼，還沒有驗證';
  // 帶過他、外白過他的隊的人：不是「那個人像紅方」，是那個人自己的派隊、宣告跟紀錄對不上（`wrong`），或就是莫甘娜那根拇指。
  const led = of('T:');
  const backed = of('V:');
  const by = [...new Set([...led, ...backed])];
  const fake = by.filter((x) => m.seats.get(x)?.source === 'thumbFake');
  const via = (who: readonly string[], what: string): string => {
    const how = [who.some((x) => led.includes(x)) ? '帶過' : '', who.some((x) => backed.includes(x)) ? '外白挺過' : ''].filter((x) => x.length > 0);
    return who.length > 0 ? `被 ${plainSeats(obs, who)} ${how.join('、')}，而 ${plainSeats(obs, who)} ${what}` : '';
  };
  return [via(fake, '幾乎確定是莫甘娜'), via(by.filter((x) => !fake.includes(x)), '自己派的隊或宣告跟紀錄對不上')].filter((x) => x.length > 0).join('；');
}

/**
 * 共識層把贊成改成反對的理由（規則在 `consensus/ConsensusTeam.ts`：隊上有鐵紅、偏紅的人，或鐵藍沒放、隊上卻有可以換掉的人；第 1、2 局在隊上只看鐵紅，`leanVoteR12`）。
 * 梅林用的是只看公開紀錄的五格。
 */
function consensusVoteTxt(obs: PlayerObservation, tuning: Readonly<AgentTuning>): { rule: string; plain: string } {
  const m = machineOf(tuning, obs, obs.myRole as 'loyal' | 'percival' | 'merlin');
  const bin = (id: string): string | undefined => m.seats.get(id)?.bin;
  const team = obs.proposedTeam ?? [];
  const early = earlyOnTeamVote(tuning, obs);
  const reds = team.filter((id) => id !== obs.myPlayerId && (bin(id) === 'ironRed' || (!early && bin(id) === 'leanRed')));
  const left = obs.allPlayerIds.filter((id) => bin(id) === 'ironBlue' && !team.includes(id));
  // 可以換掉的人：先說還分不出好壞的；它自己也讀成幾乎一定是好人的不點名（都是那樣時才全列）。
  const open = team.filter((id) => id !== obs.currentLeader && id !== obs.myPlayerId && bin(id) !== 'ironBlue');
  const unsure = open.filter((id) => (m.seats.get(id)?.pRed ?? 0.5) >= 0.02);
  const swap = unsure.length > 0 ? unsure : open;
  // 它想完要贊成之後才做的檢查，跟「它怎麼看」不是同一份讀法。
  const by = `最後再${obs.myRole === 'merlin' ? '只看公開紀錄' : `照${readBasis(obs)}`}檢查一次`;
  // 理由相同的合在一起說。
  const why = new Map<string, string[]>();
  for (const id of reds) { const w = consensusRedWhy(obs, m, id); why.set(w, [...(why.get(w) ?? []), id]); }
  if (early) {
    return {
      rule: '共識層投票（consensusLayerRB、leanVoteR12）：第 1、2 局在隊上只有鐵紅才反對',
      plain: `${by}：第 1、2 局在隊上，只有隊上有確定是紅方的人才反對，這一隊有 ${[...why].map(([w, ids]) => `${plainSeats(obs, ids)}${w ? `（${w}）` : ''}`).join('、')}`,
    };
  }
  return {
    rule: '共識層投票（consensusLayerRB）：隊上有鐵紅或偏紅的人，或鐵藍沒派、隊上卻有可以換掉的人 → 反對',
    plain: reds.length > 0
      ? `${by}：隊上比較像紅方的是 ${[...why].map(([w, ids]) => `${plainSeats(obs, ids)}${w ? `（${w}）` : ''}`).join('、')}，所以反對`
      : `${by}：${plainSeats(obs, left)} 幾乎一定是好人卻沒有派，隊上的 ${plainSeats(obs, swap)} 可以換掉，所以反對`,
  };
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
 * Describe which path of the decision fired: read back the decision the agent
 * kept (`decisionOf`), or — when it kept none — replay it through
 * `ForwardAgent.decide` on a shadow baseline. Returns undefined when the agent
 * is not a HeuristicAgent, forward reasoning is off, or anything throws.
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
  const made = decisionOf(obs, agent);
  const { out: res, draws } = countDraws(() => replayPath(made?.obs ?? obs, agent, real, (a, p, s) => { seen.engine = a; seen.path = p; seen.summary = s; }, made?.forward));
  if (!res) return res;
  // 最後送出的不是引擎的決定（模仿層換掉）：引擎本來的動作是它最後的決定；其他時候是前向推理的動作（之後的層又換過時，那就是「原本」）。
  const final = made ? ironFinal(obs, made.action) : null;
  const changed = final !== null && !sameAction(final, real);
  const engine = changed ? final : seen.engine;
  const drawn = made === null && (draws > 0 || res.drawn === true);
  const knight = hasResidualLayer(agent);
  const out: ReplayResult = {
    ...res,
    mismatch: res.mismatch || changed,
    drawn,
    // 留著當時的決定時，引擎最後的決定真的被換掉才是模仿；引擎自己後面的規則換的不是。沒留著又有抽籤：分不出是抽到別的還是模仿，只說有抽籤。
    why: drawn ? 'drawn' : knight && (made === null || changed) ? 'imitated' : 'replaced',
    ...(engine ? { engine, path: seen.path, summary: seen.summary } : {}),
  };
  // 第 1 局第 2 次提議的派法是照真人比例抽的（`r12Mix94`，抽出來的隊一定有自己）：照實際那一隊說抽到哪一種（重算的多半抽到別種，所以對不上也照說）。
  // 模仿層換掉的（對不上）照舊說是模仿；抽完之後別的規則又換過人選的（最後一步不是抽派法、或送出的不是抽到的那一隊），照那條規則說。
  const first = real.type === 'team_select' && real.teamIds.includes(obs.myPlayerId) ? r12MixFirst94(agent.tuning, obs) : null;
  const mixed = out.mismatch ? drawn && !knight : !engine || (sameAction(engine, real) && R12_MIX_STEP.test(teamStepLabels(out.summary ?? '').pop() ?? ''));
  if (first && real.type === 'team_select' && mixed) {
    return {
      ...out,
      mismatch: false,
      rule: '第 1 局第 2 次提議（r12Mix94）：照真人同一種角色的比例抽一種派法，再從那一種裡挑公開視角最乾淨的隊',
      plain: plainSecondProposal(obs, first.team, real.teamIds),
    };
  }
  return out;
}

const R12_MIX_STEP = /^a 1-2 choice drawn at the human rate/;

/** 跑一次 `run`，順便數它用了幾次亂數（抽到什麼不變）。 */
function countDraws<T>(run: () => T): { out: T; draws: number } {
  const original = Math.random;
  let draws = 0;
  Math.random = (): number => { draws++; return original(); };
  try {
    return { out: run(), draws };
  } finally {
    Math.random = original;
  }
}

/** 前向推理一般路徑的白話（`plainScored`）：人選怎麼挑的、之後又調整過什麼。 */
function scoredTxt(obs: PlayerObservation, d: ForwardDecision): string {
  const { candidatesEvaluated, purposes, summary } = d.reasoningTrace;
  return plainScored(obs, d.action, { candidatesEvaluated, purposes: purposes as unknown as Record<string, number>, summary: typeof summary === 'string' ? summary : '' });
}

/** `engine` = 前向推理（連同精確挑隊）那一步的隊：照 act0 的順序接區間判斷（忠臣）、派西那一步，不重做一次決定、不抽亂數。 */
function teamAfterRoleSteps(obs: PlayerObservation, tuning: AgentTuning, engine: AgentAction): AgentAction {
  return percivalFlowLeadTeam(tuning, obs, loyalIntervalTeam(tuning, obs, engine, { record: false }), { record: false });
}

/** 這一步之前，派西已經因為不照抄拇指換過一次隊（`from` 是換成的那一隊）：兩次都要說。沒有 = ''。 */
function copyBanBefore(obs: PlayerObservation, tuning: AgentTuning, from: readonly string[]): string {
  const pick = obs.myRole === 'percival' && percivalFlowLeadRoute(tuning, obs) === 'worlds' ? percivalFlowPick(tuning, obs) : null;
  return pick?.copied && sameAction({ type: 'team_select', teamIds: pick.team }, { type: 'team_select', teamIds: [...from] }) ? plainCopyBan(obs, pick.copied, [...from]) : '';
}

/** 最後一步（`teamFloor`，TeamFloor.ts）真的換了隊時的理由；沒換 = null（照前面的步驟說）。 */
function explainTeamFloor(obs: PlayerObservation, tuning: AgentTuning, engine: AgentAction, real: AgentAction): ReplayResult | null {
  if (engine.type !== 'team_select' || !teamFloorNow(tuning, obs)) return null;
  const base = selfCheckTeam(tuning, obs, lakePlanTeam(tuning, obs, teamAfterRoleSteps(obs, tuning, engine)));
  const swap = base.type === 'team_select' ? teamFloorSwap(tuning, obs, base.teamIds) : null;
  if (!swap) return null;
  const sent: AgentAction = { type: 'team_select', teamIds: swap.to };
  const final = ironFinal(obs, sent);
  const ban = copyBanBefore(obs, tuning, swap.from);
  const rule = `${ban ? `${ban}；` : ''}最後送出的隊不能比自己算得最穩的隊差太多（teamFloor）：${{ proven: '自己確定全好的隊一定派', passes: '紅方兩勝的第 4 局，派自己確定最多一個壞人的隊', follow: '強制局差不多穩時，照帶過自己、沒被推翻的隊', floor: '原本的隊差太多，換成最穩的隊' }[swap.why]}`;
  if (!sameAction(final, sent)) return { rule: `${rule}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: `${ban ? `${ban}；再換成比較穩的 ${plainSeats(obs, swap.to)}。` : ''}${ironPlain(obs, final)}` };
  return { rule, mismatch: !sameAction(sent, real), derived: true, plain: `${ban ? `${ban}。` : ''}${plainTeamFloor(obs, swap)}` };
}

/** 紅方兩勝，最外面一步換回自己證明一定會過的隊（`keepProvenTeam`，KeepProven.ts）時的理由；沒換 = null。梅林只說公開的理由，不說他證明了什麼。 */
function explainKeepProven(obs: PlayerObservation, tuning: AgentTuning, engine: AgentAction, real: AgentAction, fa: ForwardAgent): ReplayResult | null {
  if (engine.type !== 'team_select' || !keepProvenNow(tuning, obs)) return null;
  const merlin = obs.myRole === 'merlin';
  const base = merlin ? engine : teamFloor(tuning, obs, selfCheckTeam(tuning, obs, lakePlanTeam(tuning, obs, teamAfterRoleSteps(obs, tuning, engine))));
  const loyal = merlin ? fa.loyalSeatTeam(obs) : null;
  const to = base.type === 'team_select' ? keepProvenSwap(tuning, obs, base.teamIds, () => loyal) : null;
  if (!to || base.type !== 'team_select') return null;
  const sent: AgentAction = { type: 'team_select', teamIds: to };
  const final = ironFinal(obs, sent);
  const rule = '紅方兩勝，派錯一次就輸：後面的步驟不能把一定會過的隊換掉（keepProvenTeam）';
  if (!sameAction(final, sent)) return { rule: `${rule}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: ironPlain(obs, final) };
  const asLoyal = loyal !== null && sameAction({ type: 'team_select', teamIds: loyal }, sent);
  const redTwo = (obs.questResults ?? []).filter((r) => r === 'fail').length >= 2;
  const plain = merlin
    ? merlinLoyalBasePlain(obs, { team: to, from: base.teamIds, mode: asLoyal ? 'loyal' : 'critical', doomed: false, mostRobust: false, hasCells: false, teamBites: false, inL: false, isLoyalPick: asLoyal })
    : plainTeamFloor(obs, { from: base.teamIds, to, why: roundStake(obs).need >= 2 ? 'passes' : 'proven', stake: roundStake(obs) });
  return { rule: merlin ? `梅林：${redTwo ? '紅方兩勝' : '藍方 2:0 的強制局，過了就三藍'}，只看這隊能不能過（keepProvenTeam）` : rule, mismatch: !sameAction(sent, real), derived: true, plain };
}

/** 送出前坐到外面再看一次（`selfCheck`，SelfCheck.ts）真的換了隊時的理由；沒換 = null（照前面的步驟說）。 */
function explainSelfCheck(obs: PlayerObservation, tuning: AgentTuning, engine: AgentAction, real: AgentAction): ReplayResult | null {
  if (engine.type !== 'team_select' || !selfCheckNow(tuning, obs)) return null;
  const base = lakePlanTeam(tuning, obs, teamAfterRoleSteps(obs, tuning, engine));
  const swap = base.type === 'team_select' ? selfCheckSwap(tuning, obs, base.teamIds) : null;
  if (!swap) return null;
  const sent: AgentAction = { type: 'team_select', teamIds: swap.to };
  const final = ironFinal(obs, sent);
  const ban = copyBanBefore(obs, tuning, swap.from);
  const rule = `${ban ? `${ban}；` : ''}送出前坐到外面再看一次（selfCheck：${swap.key}）：${swap.near ? '只在差不多穩的隊裡換' : '原本的隊自己反對過，換成比較穩的隊'}`;
  if (!sameAction(final, sent)) return { rule: `${rule}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: ironPlain(obs, final) };
  return { rule, mismatch: !sameAction(sent, real), derived: true, plain: `${ban ? `${ban}。` : ''}${plainSelfCheck(obs, swap)}` };
}

/** 派隊和湖一起想、真的換了隊時的理由；沒換 = null（照原本的理由說）。 */
function explainLakePlan(obs: PlayerObservation, tuning: AgentTuning, engine: AgentAction, real: AgentAction): ReplayResult | null {
  if (engine.type !== 'team_select' || !lakePlanNow(tuning, obs)) return null;
  const base = teamAfterRoleSteps(obs, tuning, engine);
  const swap = base.type === 'team_select' ? lakePlanSwap(tuning, obs, base.teamIds) : null;
  if (!swap) return null;
  const planned: AgentAction = { type: 'team_select', teamIds: [...swap.to.team] };
  const final = ironFinal(obs, planned);
  const rule = '派隊和湖一起想（lakeValue）：差不多穩的隊裡，挑湖完之後下一局最穩的';
  if (!sameAction(final, planned)) return { rule: `${rule}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: ironPlain(obs, final) };
  // 打完遊戲還沒結束、而且真的有湖的那幾種結果；最多說兩種。
  const then = swap.to.after.flatMap(({ fails, pick }) => (pick ? [`${['沒有', '一張', '兩張'][fails] ?? `${fails} 張`}失敗先打算湖 ${plainSeat(obs, pick.id)}`] : [])).slice(0, 2).join('，');
  return {
    rule,
    mismatch: !sameAction(planned, real),
    plain: `${plainSeats(obs, swap.from.team)} 和 ${plainSeats(obs, swap.to.team)} 差不多穩；這一局打完是它自己拿湖，派隊時就先想好湖誰（〈尾家〉）：派 ${plainSeats(obs, swap.to.team)}${then ? `，${then}` : ''}`,
  };
}

function replayPath(
  obs: PlayerObservation,
  agent: HeuristicAgent,
  real: AgentAction,
  seen: (engine: AgentAction, path: string, summary: string) => void,
  made?: ForwardAgent,
): ReplayResult | undefined {
  try {
    const shadow = new HeuristicAgent(obs.myPlayerId, undefined, undefined, { ...agent.tuning });
    // redR1Teammate draws whether an R1 red leader brings a teammate: the decision itself when it is kept (`made`), else replay both outcomes.
    if (redR1TeamPlanDraws(obs, shadow.tuning)) {
      const kept = made?.last;
      if (kept) seen(kept.action, kept.reasoningTrace.chosen.description, kept.reasoningTrace.summary);
      const plans = kept ? [kept] : Object.values(replayBothDraws(() => new ForwardAgent(obs.myPlayerId, shadow).decide(obs)));
      const plan = plans.find((d) => sameAction(d.action, real));
      const brought = real.type === 'team_select' && visibleTeammatesOn(obs, real.teamIds) > 0;
      return {
        rule: `紅方首局帶隊友：R1 依真人比例抽籤決定要不要帶一位看得到的隊友（這次${brought ? '帶' : '不帶'}），其餘照前向推理評分`,
        mismatch: !plan,
        drawn: !kept,
        plain: `紅方第 1 局當隊長：真人紅方隊長有時帶一位認得的隊友、有時不帶，它這次${brought ? '帶了' : '沒帶'}${plan ? `。${scoredTxt(obs, plan)}` : ''}`,
      };
    }
    const fa0 = made ?? new ForwardAgent(obs.myPlayerId, shadow);
    const { action: traced, reasoningTrace: trace } = made?.last ?? fa0.decide(obs);
    // 共識層（`ForwardAgent.act` 的最後一步）在軌跡之後還會把贊成改成反對：照改過的票說（區間判斷又換回贊成的，下面照區間判斷說；
    // 沒有換回來、最後卻投了贊成 = 引擎以外的層換的，對不上）。
    const consensusNo = traced.type === 'team_vote' && traced.vote && consensusRejects(shadow.tuning, obs, traced);
    // `exactPick53=3`（Round53.ts，只給忠臣）：忠臣隊長在 act1 最後一步把前向推理的隊換成自己後驗明顯比較乾淨的隊（HeuristicAgent.act1 同一個順序）。
    // 舊的模式 1、2（預設沒開；同分抽亂數、也給派西）重播不跟。
    const exact = obs.gamePhase === 'team_select' && shadow.tuning.exactPick53 === 3 ? exactPick53Team(shadow.tuning, obs, traced) : traced;
    const action: AgentAction = consensusNo ? REJECT : exact;
    const desc = consensusNo ? LATER_VOTE : trace.chosen.description;
    const summary = typeof trace.summary === 'string' ? trace.summary : '';
    seen(action, desc, summary);
    // `keepProvenTeam`（KeepProven.ts）：HeuristicAgent.act0 最外面那一步，換了隊就說是它；再來是裡面一步的 `teamFloor`（TeamFloor.ts）。
    const proven = explainKeepProven(obs, shadow.tuning, action, real, fa0);
    if (proven) return proven;
    const floored = explainTeamFloor(obs, shadow.tuning, action, real);
    if (floored) return floored;
    // `selfCheck`（SelfCheck.ts）：`teamFloor` 前一步。
    const checked = explainSelfCheck(obs, shadow.tuning, action, real);
    if (checked) return checked;
    // `lakeValue` 位元 2（LakeValue.ts）：派完自己拿湖的尾家為了湖換了隊（act0 再裡面一步）。
    const planned = explainLakePlan(obs, shadow.tuning, action, real);
    if (planned) return planned;
    // 2026-12-10 `percivalR1Seats`（PercivalR1Lead.ts）：派西 1-1 當隊長的隊在所有層之後換過（HeuristicAgent.act0），前向推理的軌跡看不到。
    // 外灑與否、挑哪一隊是混合策略（Math.random），重播抽不到同一隊；所以照實際的隊說明，並核對它守住硬規則（不派姆指、不夾姆指、1-1 禁組、人數）。
    if (obs.gamePhase === 'team_select' && action.type === 'team_select' && real.type === 'team_select' && percivalR1LeadApplies(shadow.tuning, obs)) {
      const spill = !real.teamIds.includes(obs.myPlayerId);
      // 人數照規則核對（`percivalR1TeamLegal`），不比前向推理的隊：`swapR1R2` 房 1-1 是 4 人，前向推理照表給 3 人。
      const legal = percivalR1TeamLegal(obs, real.teamIds);
      return {
        rule: spill
          ? '派西 1-1 當隊長（percivalR1Seats）：兩根拇指都不派、不夾拇指、避開 1-1 禁組；這次外灑（自己不上），把沒派到的人交給後面的隊長和梅林去讀'
          : '派西 1-1 當隊長（percivalR1Seats）：兩根拇指都不派、不夾拇指、避開 1-1 禁組；不外灑時自己必上，下一個隊長、自己右手和對面暗示位少派',
        mismatch: !legal,
        plain: spill
          ? '派西維爾第 1 局第 1 次當隊長：兩根拇指（梅林和莫甘娜）都不派，也不同時派同一根拇指兩邊的人；這次外灑、自己不上，讓沒被派到的人成為大家要讀的對象'
          : '派西維爾第 1 局第 1 次當隊長：兩根拇指（梅林和莫甘娜）都不派，也不同時派同一根拇指兩邊的人',
      };
    }
    if (trace.usedFallback) {
      return { rule: `前向推理出錯（${trace.fallbackReason ?? '未知'}），改用基準策略`, mismatch: false, plain: '進階推理這步出錯，改用基本策略決定' };
    }
    // 2026-12-16 `loyalInterval`（LoyalInterval.ts）：忠臣隊長照區間判斷法換了隊（act0 最裡面那一步）；理由照覆盤的寫法（錨點、區間、不變量、光譜，不寫機率）。
    if (obs.gamePhase === 'team_select' && action.type === 'team_select') {
      const iv = loyalIntervalTeam(shadow.tuning, obs, action, { record: false });
      if (iv !== action) {
        const final = ironFinal(obs, iv);
        const s = loyalIntervalSwap(shadow.tuning, obs, action.teamIds);
        const rule = s?.why === 'four' ? '忠臣送出前檢查四個壞人在哪裡（loyalInterval）：最說得通的幾組四壞裡，要有一組整隊全好'
          : '忠臣照區間判斷挑隊（loyalInterval）：錨點 → 兩條路 → 守住不變量 → 比較重的那條路';
        if (sameAction(final, iv)) return { rule, mismatch: !sameAction(iv, real), derived: s !== null, plain: s ? loyalIntervalSwapPlain(obs, s) : '忠臣照區間判斷挑隊' };
        return { rule: `${rule}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: ironPlain(obs, final) };
      }
    }
    // 忠臣精確挑隊（`exactPick53=3`）換了前向推理的隊、區間判斷法（上一段）沒有再換：說是這一步。之後 act0 的幾步只給派西，忠臣只剩鐵邏輯。
    if (obs.gamePhase === 'team_select' && action !== traced && action.type === 'team_select' && shadow.tuning.exactPick53 === 3 && obs.myRole === 'loyal') {
      const final = ironFinal(obs, action);
      const rule = '忠臣精確挑隊（exactPick53）：含自己、守得住前面規則的隊裡，照自己讀到的公開紀錄最可能全好的一隊';
      const missions = plainMissionsOn(obs, action.teamIds);
      const plain = `把任務結果、派隊、投票一起看，它能派的隊裡這一隊最可能全好${missions ? `：${missions}` : ''}`;
      if (sameAction(final, action)) return { rule, mismatch: !sameAction(action, real), plain };
      return { rule: `${rule}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: ironPlain(obs, final) };
    }
    // 同一套讀法的投票（`loyalInterval` 位元 2）：讀法說得清楚、換了票時說是這一步。
    if (obs.gamePhase === 'team_vote' && action.type === 'team_vote') {
      const iv = loyalIntervalVote(shadow.tuning, obs, action, { record: false });
      if (iv !== action) {
        const r = loyalIntervalVoteRead(shadow.tuning, obs);
        const final = ironFinal(obs, iv);
        seen(final, LATER_VOTE, summary);
        const rule = '忠臣照區間判斷投票（loyalInterval）：比較重的那條路 → 守住不變量、和自己會派的隊差不多才同意';
        if (sameAction(final, iv)) return { rule, mismatch: !sameAction(iv, real), plain: r ? loyalIntervalVotePlain(obs, r) : '忠臣照區間判斷投票' };
        return { rule: `${rule}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: ironPlain(obs, final) };
      }
    }
    // 2026-12-10 `percivalFlowLead`（PercivalFlowLead.ts）：派西當隊長的隊在所有層之後換過（HeuristicAgent.act0），前向推理的軌跡看不到。
    // 重播不動診斷計數（record: false）；同分照雜湊（不用亂數），所以和實際決定是同一隊。之後的鐵邏輯也照
    // act0 的順序重播：最後換掉的是後面那一步時，說是哪一步，不說成資訊流挑的隊。
    if (obs.gamePhase === 'team_select' && action.type === 'team_select') {
      const flow = percivalFlowLeadTeam(shadow.tuning, obs, action, { record: false });
      // 前面的層剛好挑到同一隊時，決定的還是兩個世界這一步：照樣用它的理由，不看有沒有換過隊。
      const samePick = flow === action && percivalFlowLeadRoute(shadow.tuning, obs) === 'worlds' && percivalFlowPick(shadow.tuning, obs) !== null;
      if (flow !== action || samePick) {
        const final = ironFinal(obs, flow);
        // 2026-12-11：理由照 Edward 的「兩個世界、交集、極化 vs 平滑」說（純邏輯、不寫機率）。
        // #590：第 3 局起沒走兩個世界挑隊的提議只檢查拇指那一格（`percivalFlowLeadRoute` = 'seat'）——理由照那一步寫，不說成兩個世界挑的隊。
        const seatRoute = percivalFlowLeadRoute(shadow.tuning, obs) === 'seat';
        const seat = seatRoute ? percivalThumbSeatCheck(shadow.tuning, obs, action.teamIds) : null;
        const pick = seatRoute ? null : percivalFlowPick(shadow.tuning, obs, { loyalView: true });
        const txt = seatRoute ? (seat ? percivalThumbSeatPlain(obs, seat) : null) : pick ? percivalFlowPlain(obs, pick) : null;
        const base = txt ? txt.rule : seatRoute ? '派西檢查拇指那一格' : '派西照兩個世界挑隊';
        // 後面接「。」（choiceTxt 的 joinParts），這裡不留句號。
        const basePlain = (txt ? txt.plain : seatRoute ? '派西維爾照公開資訊組隊，只換掉拇指那一格' : '派西維爾把兩根拇指分成兩個世界來讀，挑照讀法最乾淨的隊').replace(/。+$/, '');
        if (sameAction(final, flow)) return { rule: base, mismatch: !sameAction(flow, real), derived: txt !== null, plain: basePlain };
        return { rule: `${base}；鐵邏輯檢查再換：${ironExplain(obs, final)}`, mismatch: !sameAction(final, real), plain: ironPlain(obs, final) };
      }
    }
    if (consensusNo) return { ...consensusVoteTxt(obs, shadow.tuning), mismatch: !sameAction(action, real) };
    const gate = gateReason(obs, action, trace.summary);
    if (gate) {
      if (action.type === 'team_vote') seen(action, LATER_VOTE, summary);
      return { ...gate, mismatch: !sameAction(action, real) };
    }
    // 2026-12-16 `merlinLoyalBase`（MerlinLoyalBase.ts）：梅林以忠臣視角為地基挑的隊——理由照覆盤的寫法，只寫公開紀錄的邏輯（不寫機率、不寫他看得到誰）。
    // 之後的關卡（鐵邏輯、表壞認定規則）換過隊時，最後派的就不是地基挑的那一隊：不拿地基的理由解釋（#616 第 6 點；那時 trace 的結尾也不是地基）。
    if (obs.gamePhase === 'team_select' && action.type === 'team_select' && obs.myRole === 'merlin' && fa0.merlinLoyalBaseLast
      && typeof trace.summary === 'string' && trace.summary.endsWith(MERLIN_BASE_TRACE)
      && sameAction(action, { type: 'team_select', teamIds: [...fa0.merlinLoyalBaseLast.team] })) {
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
        derived: true,
        plain: merlinLoyalBasePlain(obs, mb),
      };
    }
    // 2026-12-16 `merlinLoyalView`（MerlinLoyalView.ts）：梅林照忠臣視角換了隊——理由照覆盤的寫法，只寫公開紀錄的邏輯（不寫機率、不寫他看得到誰）。
    if (obs.gamePhase === 'team_select' && action.type === 'team_select' && obs.myRole === 'merlin' && fa0.merlinLoyalViewLast
      && typeof trace.summary === 'string' && (trace.summary.endsWith(MERLIN_LV_TRACE) || trace.summary.endsWith(MERLIN_LV_ABILITY_TRACE))
      && sameAction(action, { type: 'team_select', teamIds: [...fa0.merlinLoyalViewLast.team] })) {
      const lv = fa0.merlinLoyalViewLast;
      return {
        rule: `梅林忠臣視角（merlinLoyalView，2026-12-16）：${lv.mode === 'ability' ? `只看公開資訊派得出來的隊都不行，用自己的資訊避開、在剩下的隊裡挑公開最乾淨的${lv.teamBites ? '（只剩鐵咬的隊）' : ''}` : '在只看公開資訊的忠臣也派得出來的隊裡挑公開最乾淨的'}`,
        mismatch: !sameAction(action, real),
        derived: true,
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
        plain: `派西維爾在第一個任務結果出來前，兩根拇指（梅林和莫甘娜）都不放進隊。${scoredTxt(obs, { action, reasoningTrace: trace })}`,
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
      const forced = (obs.failCount ?? 0) >= 4;
      return { rule: forced ? '強制局一律贊成' : 'R1–R2 只投正常票（在隊上贊成、不在隊上反對）', mismatch: !sameAction(action, real), plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined };
    }
    if (desc === 'percival both thumbs reject') {
      return {
        rule: '派西兩拇指同隊：梅林與莫甘娜恰好一紅，兩根拇指都在隊上就一定有紅，這一局一張失敗就夠（R3 起、非強制局） → 反對',
        mismatch: !sameAction(action, real),
        plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined,
      };
    }
    if (desc === 'baseline morgana on-team approve hard rule') {
      return { rule: '莫甘娜在隊上一律贊成（紅方規則）', mismatch: !sameAction(action, real), plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined };
    }
    if (desc.endsWith('on-team approve hard rule')) {
      // Only with AgentTuning.percivalLoyalVote off (legacy tuning): the
      // production Percival votes as a loyal since logic-first batch 1E.
      return { rule: '舊版規則（「派西維爾照忠臣投票」關閉時）：派西維爾在隊上一律贊成', mismatch: !sameAction(action, real), plain: '派西維爾在隊上一律贊成（舊版規則）' };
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
      return { rule: '基準刺殺評分（梅林特徵與刺殺模型）', mismatch: false, plain: '照整局的派隊、投票紀錄，挑最像梅林的人' };
    }
    // 放在鐵邏輯閘門後面：它把贊成換成反對時，理由是上面那一條。
    if (desc.startsWith('tail first vote')) {
      return {
        rule: '投票先看尾家（第 3 局起、非強制局）：比「這隊現在出任務」和「否決之後，後面的隊長一路到尾家派的隊」；在隊上預設贊成，不在隊上預設反對',
        mismatch: !sameAction(action, real),
        plain: plainRuleText(desc, obs, real, shadow.tuning) ?? undefined,
      };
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
          plain: `它原本最想派的隊是 ${plainSeats(obs, alt.teamIds)}，但被邏輯檢查擋下：${whyPlain}；所以改派其餘的隊裡最好的一支`,
        };
      }
    }
    // 規則決定的（不是評分取最高）：說出是哪一條（2026-12-09：投票原本都只顯示「評估 1 個選項」，看不出是哪條規則）。
    const scored = /^(team \[|approve proposed team|reject proposed team|play success|play fail)/.test(desc);
    const named = scored ? null : plainRuleText(desc, obs, real, shadow.tuning);
    // 規則原文只附在白話翻不出來的時候（細節裡才查得到）；翻得出來的就不再把英文代號塞進「規則」。
    const steps = action.type === 'team_select' && typeof trace.summary === 'string' ? unknownTeamSteps(trace.summary) : [];
    const known = action.type === 'team_select' && typeof trace.summary === 'string' ? plainTeamSteps(trace.summary, obs).steps : [];
    return {
      rule: `前向推理：評估 ${trace.candidatesEvaluated} 個選項，取分數最高者（${fmt(trace.chosenScore)}）`
        + (purposes ? `；目標權重 ${purposes}` : '')
        + (scored || named ? '' : `；規則原文：${desc}`)
        + (known.length > 0 ? `；評分之後依序調整：${known.join(' → ')}` : '')
        + (steps.length > 0 ? `；其他調整規則原文：${steps.join(' → ')}` : ''),
      mismatch: !sameAction(action, real),
      plain: named ?? (scored
        ? scoredTxt(obs, { action, reasoningTrace: trace })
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
): string {
  if (replay?.mismatch) {
    const actual = head || `它${plainActionTxt(obs, real)}`;
    // 引擎的決定是確定的就說出來；抽籤的，重算那一次只是另一次抽籤，不說抽到什麼（說了也不固定）。
    return `${joinParts([plainMismatch(replay.why ?? 'replaced', actual, replay.engine && !replay.drawn ? plainActionTxt(obs, replay.engine) : null), ...facts])}。`;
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
export function tuningOf(agent?: AvalonAgent): AgentTuning {
  return agent instanceof HeuristicAgent ? agent.tuning : getDefaultAgentTuning();
}

/**
 * 推動判斷的那個動作（一次提議或一張票）在忠臣視角資訊流裡的讀法，接在那件事後面（#596：理由是「那件事＋它代表什麼」）。
 * `ids` 照順序找第一個有讀法的座位；`subject` = 前面那句的主詞（他自己的動作不重複主詞）。任務、湖，或資訊流沒讀這個決定 = ''。
 */
function flowTail(obs: PlayerObservation, ev: BayesEvidence, e: EvidenceEvent, ids: readonly string[], up: boolean, subject?: string): string {
  if (e.kind !== 'proposal' && e.kind !== 'ballot') return '';
  const v = obs.voteHistory[e.index];
  if (!v) return '';
  const lean = leanIn(obs, ev);
  for (const id of ids) {
    const read = flowReadFor(obs, ev.opts, v, e.kind === 'ballot' ? e.voter : undefined, id, up, lean);
    if (read) return flowTailZh(read, subject);
  }
  return '';
}

/**
 * 它在這個後驗裡怎麼看一家：比平均可疑 = 1（懷疑）、比平均乾淨 = -1（比較相信）、差不多 = 0。平均只算還沒確定的人：已經知道的紅方
 * （梅林看到的、推得出來的）也算進去的話，剩下的人裡最可疑的那位會變成「比較相信」。（export 給測試用。）
 */
export function leanOf(ev: Pick<BayesEvidence, 'ranked' | 'share'>): SeatLean {
  const open = ev.ranked().filter((r) => r.score > 0.02 && r.score < 0.98);
  const mean = open.length > 0 ? open.reduce((s, r) => s + r.score, 0) / open.length : 0.5;
  return (id) => { const d = ev.share(id) - mean; return Math.abs(d) < 0.05 ? 0 : Math.sign(d); };
}

/**
 * `leanOf`，再加上鐵邏輯（`ironViewNow`，和動作閘門同一把尺）：在它的視角裡一定是紅的人，後驗還沒跟上也算懷疑。
 * 不然閘門已經說「假設他是好人，那一隊就說不通」、不准帶他，理由卻拿同一次派隊說「他是好人的話，他懷疑誰」。（export 給測試用。）
 */
export function leanIn(obs: PlayerObservation, ev: Pick<BayesEvidence, 'ranked' | 'share'>): SeatLean {
  const lean = leanOf(ev);
  const iron = ironViewNow(obs);
  return (id) => (id.length > 0 && id !== obs.myPlayerId && iron.certainReds(obs.myPlayerId, [id], 1) ? 1 : lean(id));
}

/** 那一隊出了任務的結果：有失敗牌 'fail'、乾淨 'clean'；沒出任務 null。 */
function missionOf(obs: PlayerObservation, v: VoteRecord): 'fail' | 'clean' | null {
  const q = v.approved ? obs.questHistory.find((x) => x.round === v.round) : undefined;
  return q ? (failCards(q) > 0 ? 'fail' : 'clean') : null;
}

/** 那次任務的失敗牌它算在誰頭上（隊上其他人裡幾乎一定是紅方的，夠湊滿那幾張失敗才算）；算不出來 = []。 */
function blamedFor(obs: PlayerObservation, ev: BayesEvidence, q: QuestRecord, id: string): string[] {
  const reds = q.team.filter((x) => x !== id && x !== obs.myPlayerId && ev.share(x) >= 0.9);
  return reds.length >= failCards(q) ? reds : [];
}

/**
 * 這件事說得出「為什麼懷疑（`up`）／放心 `ids` 這幾家」嗎（`seatDriver`／`teamDriver` 的 `tells`）。拿掉任何一件事後驗都會動一點，
 * 可是「在被否決的隊上投正常票」「別人湖了別人」講不出道理，拿來當理由只會讓人看不懂（#596）：不引用，換下一件說得出來的。
 * - 任務：有失敗牌的，隊上的人可疑、隊外的人比較乾淨（那幾張失敗已經算在別人頭上時，隊上的人也放心）；乾淨成功的反過來。
 * - 湖：被宣告的人照宣告讀；持湖的人看他說的跟它的看法合不合；沒牽涉到的，看是不是跟被宣告的人一起出過有失敗牌的任務。
 * - 派隊、票：資訊流讀得出意思的（不認誰、抄誰、外灑……），或那一隊出了任務、結果對得上的；票另外收異常票（外白、內黑）。
 */
function tells(obs: PlayerObservation, ev: BayesEvidence, e: EvidenceEvent, ids: readonly string[], up: boolean): boolean {
  switch (e.kind) {
    case 'quest': {
      const q = obs.questHistory.find((x) => x.round === e.round);
      if (!q) return false;
      const on = ids.filter((id) => q.team.includes(id));
      if (failCards(q) === 0) return up ? on.length < ids.length : on.length > 0;
      return up ? on.length > 0 : on.length === 0 || (ids.length === 1 && blamedFor(obs, ev, q, ids[0]).length > 0);
    }
    case 'lake': {
      const l = lakeRead(obs, e.index);
      if (!l) return false;
      if (ids.includes(l.targetId)) return l.bad === up || (!l.own && leanIn(obs, ev)(l.holderId) > 0);
      if (l.targetId === obs.myPlayerId) return ids.includes(l.holderId) && l.bad === up;
      if (!l.own && ids.includes(l.holderId)) return leanIn(obs, ev)(l.targetId) === (l.bad === up ? -1 : 1);
      // 一整隊（`ids` 不只一家）：被宣告是壞人的那位不在這隊上，這隊就少一個可疑的人。
      return l.bad !== up && (failedWith(obs, l.targetId, ids).length > 0 || (l.bad && ids.length > 1));
    }
    case 'proposal': {
      const v = obs.voteHistory[e.index];
      return !!v && (flowTail(obs, ev, e, ids, up) !== '' || (ids.includes(v.leader) && missionOf(obs, v) === (up ? 'fail' : 'clean')));
    }
    case 'ballot': {
      const v = obs.voteHistory[e.index];
      if (!v) return false;
      const yes = v.votes[e.voter] === true;
      const res = missionOf(obs, v);
      // 正常票只反映在不在隊上。外白：沒出任務或後來失敗就可疑，後來成功就比較像好人；內黑反過來。
      const odd = v.team.includes(e.voter) !== yes && (yes ? up !== (res === 'clean') : up === (res === 'clean'));
      return odd || flowTail(obs, ev, e, ids, up) !== '';
    }
  }
}

/** 一次湖的結果：自己湖的看自己看到的，別人湖的看宣告；沒宣告 = null。 */
function lakeRead(obs: PlayerObservation, index: number): { holderId: string; targetId: string; bad: boolean; own: boolean } | null {
  const l = (obs.lakeHistory ?? [])[index];
  if (!l) return null;
  const mine = l.holderId === obs.myPlayerId ? (obs.myLakeResults ?? []).find((r) => r.round === l.round && r.targetId === l.targetId) : undefined;
  const said = mine ? mine.result : l.declaredClaim;
  return said === 'good' || said === 'evil' ? { holderId: l.holderId, targetId: l.targetId, bad: said === 'evil', own: !!mine } : null;
}

/** `ids` 裡跟 `target` 一起出過有失敗牌的任務的人。 */
function failedWith(obs: PlayerObservation, target: string, ids: readonly string[]): string[] {
  const shared = obs.questHistory.filter((q) => failCards(q) > 0 && q.team.includes(target));
  return ids.filter((id) => id !== target && shared.some((q) => q.team.includes(id)));
}

/**
 * 推動判斷的那件事＋它為什麼讓人懷疑（`up`）／放心（`tells` 說得出道理的那一種）。`about` 有給 = 接在「N家」後面、講的是那一家；
 * 沒給 = 一句完整的事，講的是 `ids`（這一隊的人）。
 */
function whyZh(obs: PlayerObservation, ev: BayesEvidence, e: EvidenceEvent, ids: readonly string[], up: boolean, about?: string): string {
  const fact = eventZh(obs, e, about, up);
  if (e.kind === 'proposal' || e.kind === 'ballot') return `${fact}${flowTail(obs, ev, e, ids, up, about === undefined ? undefined : plainSeat(obs, about))}`;
  if (e.kind === 'quest') {
    const q = obs.questHistory.find((x) => x.round === e.round);
    if (!q) return fact;
    const on = ids.filter((id) => q.team.includes(id));
    const dirty = failCards(q) > 0;
    const reds = dirty && !up && on.length > 0 ? blamedFor(obs, ev, q, on[0]) : [];
    if (reds.length > 0) return `${about === undefined ? fact : `出過第 ${q.round} 局有失敗牌的任務`}，不過那 ${failCards(q)} 張失敗它算在 ${plainSeats(obs, reds)} 頭上`;
    if (about !== undefined || (dirty && on.length > 0)) return fact;
    // 講一整隊：說出那次任務跟這隊的關係，不然看不出為什麼。
    if (dirty) return `${fact}，${q.team.includes(obs.myPlayerId) && (obs.proposedTeam ?? []).includes(obs.myPlayerId) ? '那一隊的其他人這隊都沒帶' : '這隊一個都沒帶'}`;
    return up ? `${fact}，紅方多半在隊外，這隊有 ${plainSeats(obs, ids.filter((id) => !on.includes(id)))}` : `${fact}，這隊有 ${plainSeats(obs, on)}`;
  }
  const l = lakeRead(obs, e.index);
  if (!l || l.targetId === obs.myPlayerId) return fact;
  if (ids.includes(l.targetId)) {
    const told = about === undefined ? `隊上的 ${plainSeat(obs, l.targetId)} ${eventZh(obs, e, l.targetId)}` : fact;
    return l.bad === up ? told : `${told}，可是它懷疑 ${plainSeat(obs, l.holderId)}`;
  }
  const target = plainSeat(obs, l.targetId);
  if (!l.own && ids.includes(l.holderId)) return `${fact}，${up ? '可是它' : '它也'}${l.bad === up ? '比較相信' : '懷疑'} ${target}`;
  const mates = failedWith(obs, l.targetId, ids);
  if (about !== undefined) return `跟 ${target} 一起出過有失敗牌的任務，而 ${target} ${eventZh(obs, e, l.targetId)}`;
  return `${fact}（${mates.length > 0 ? `${target} 跟 ${plainSeats(obs, mates)} 一起出過有失敗牌的任務` : `${target} 不在這隊上`}）`;
}

/** 一家的理由：推動它在後驗裡那個判斷、而且說得出道理的那件事（`tells`），沒有就 null（呼叫端寫「先保留」）。（export 給測試用。） */
export function seatWhyOf(obs: PlayerObservation, ev: BayesEvidence): SeatWhy {
  return (id, up) => {
    if (obs.myRole === 'merlin' && obs.knownEvils.includes(id)) return '是它親眼看到的紅方';
    const s = ev.share(id);
    const thumbs = obs.knownWizards ?? [];
    // 派西的拇指還沒分出來：兩根裡有一根是莫甘娜，嫌疑來自角色資訊，不是哪一件紀錄。
    if (up && thumbs.includes(id) && s < 0.999) return '是它看到的拇指之一（兩根拇指裡有一位是莫甘娜）';
    const d = ev.seatDriver(id, up, (e) => tells(obs, ev, e, [id], up));
    const told = d ? whyZh(obs, ev, d.ev, [id], up, id) : null;
    // 推得出一定是好人、那件事本身又不是推論的（「不在第 1 局任務的隊上」）：說邏輯，不拿一件紀錄當理由（同一局裡別家也這樣說）。
    if (told && !up && s <= 0.001 && !thumbs.includes(id) && !told.includes('【邏輯】') && ev.provenSeat(id) === 'good') return `照${readBasis(obs)}推得出他一定是好人【邏輯】`;
    if (told) return told;
    // 分出來了、又不是哪一件事直接指著他：靠的是另一根拇指。
    const twin = thumbs.includes(id) && (up ? s >= 0.999 : s <= 0.001) ? thumbs.find((x) => x !== id) : undefined;
    if (twin !== undefined) {
      const sure = ev.provenSeat(id) !== null;
      // 兩根都說不出是哪一件事時，不能互相當理由（5家 是梅林所以 6家 是莫甘娜、6家 是莫甘娜所以 5家 是梅林）：莫甘娜那根照紀錄說，梅林那根才說「剩下這根」。
      if (up && !ev.seatDriver(twin, false, (e) => tells(obs, ev, e, [twin], false))) {
        return sure ? `照${readBasis(obs)}推得出他一定是莫甘娜【邏輯】` : '照它讀的紀錄幾乎一定是莫甘娜【經驗】';
      }
      return `另一根拇指 ${plainSeat(obs, twin)} ${sure ? '一定' : '幾乎確定'}是${up ? '梅林' : '莫甘娜'}，剩下這根就是${up ? '莫甘娜' : '梅林'}【${sure ? '邏輯' : '經驗'}】`;
    }
    // 後驗幾乎確定、又說不出是哪一件事：公開邏輯推得出來才標【邏輯】，否則說是它讀的紀錄（【經驗】）。
    if (up && s >= 0.999) return ev.provenSeat(id) === 'red' ? `照${readBasis(obs)}推得出他一定是紅方【邏輯】` : '照它讀的紀錄幾乎一定是紅方【經驗】';
    if (!up && s <= 0.001) return ev.provenSeat(id) === 'good' ? `照${readBasis(obs)}推得出他一定是好人【邏輯】` : '照它讀的紀錄幾乎一定是好人【經驗】';
    return null;
  };
}

/** 這個座位「怎麼看各家」：好人照這一手讀的後驗（有的話），奧伯倫看公開紀錄，看得到隊友的紅方看誰像梅林。 */
function readTxt(obs: PlayerObservation, ev?: BayesEvidence | null): string {
  if (seesAllies(obs)) return plainReadMerlin(obs, rankMerlinLike(obs));
  if (ev) return plainReadRed(obs, ev.ranked(), '', seatWhyOf(obs, ev));
  return plainReadRed(obs, rankRedSuspicion(obs));
}

/** 好人投票靠後驗決定的路徑（贊成／反對都看「這隊有紅」的份量）；被投票關卡擋下的不算。 */
const POSTERIOR_VOTE = /^(good Bayesian vote criteria \((onDefault|onState|bad|good|alt|r4|offDefault|mp)\)$|tail first vote \((normalOn|idleOn|calmOn|styleOn|suspect|keepTail|trustTail|lostNow|keepOwn|clear|wash|washBest|better|lastChance|notGood)\)$|good key-round vote|good clean vote)/;
const PROVEN_VOTE = /^(?:good Bayesian vote criteria|tail first vote) \((provRed|provFail)\)$/;
const LAKE_VOTE = /^good Bayesian vote criteria \(lakeRed\)$/;
/** 在隊上那一格（`onTeamRedsRead`）。 */
const ON_TEAM_VOTE = /^good Bayesian vote criteria \((onDefault|onState|bad)\)$/;

/** 「要這隊出兩張失敗，得有兩個紅」。 */
const ZH_COUNT = ['零', '一', '兩', '三', '四', '五'];

/**
 * 這一票實際讀的量：「隊上至少 `minReds` 個紅」，和那一票用的後驗選項（跟 `bayesOptionsOf(tuning)` 不同時才給）。跟決策同一套：
 * - 在隊上（`onDefault`／`onState`／`bad`）：`onTeamRedsRead`（第 4 局照字面讀時是 2，例如 `onTeamBar76`／`onTeamBar59` 的 req）；
 * - 不在隊上：`r4` 讀 P(隊上不到兩個紅)，其他（`good`／`alt`／`offDefault`）讀 P(這隊乾淨)；
 * - 先看尾家的票（TailFirstVote.ts）：這一局要幾張失敗就讀幾個紅；
 * - 關鍵局票、乾淨票：`teamSafeMinReds`（第 24 回合 `goodR4TwoFail` 開著的第 4 局是 2）。
 */
function voteRead(obs: PlayerObservation, team: readonly string[], path: string, tuning: Readonly<AgentTuning>): { minReds: number; opts?: BayesOptions } {
  if (ON_TEAM_VOTE.test(path)) {
    const r = onTeamRedsRead(tuning, obs, team);
    return { minReds: r.minReds, opts: r.opts };
  }
  if (path === 'good Bayesian vote criteria (r4)') return { minReds: 2 };
  // 投票先看尾家（TailFirstVote.ts）：這一局要幾張失敗，就讀「隊上有沒有那麼多個紅」。
  if (path.startsWith('tail first vote')) return { minReds: failsRequiredFor(obs) };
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
 * `told`：「它怎麼看」已經說過為什麼懷疑的那幾家，反對時只說隊上有他，不再說一次原因。
 * （export 給測試用。）
 */
export function voteEvidence(
  obs: PlayerObservation,
  team: readonly string[],
  approve: boolean,
  path: string | undefined,
  ev: BayesEvidence | null,
  tuning: Readonly<AgentTuning>,
  told: readonly string[] = [],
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
    // 先找推動這一票、說得出道理的那一件事（跟 seatWhyOf 同一個順序）：單靠一件事就到定局的，引用那一件，不說「不只靠一件事」。
    const near = [...top, ...others.filter((id) => !top.includes(id))];
    const d = evv.teamDriver(team, !approve, top.length === 1 ? top[0] : undefined, k, (e) => tells(obs, evv, e, near, !approve));
    const why = d ? whyZh(obs, evv, d.ev, near, !approve) : '';
    // 接在字後面、開頭是座位的，中間留一個空白（「可是 3家 在 3-2…」）。
    const then = why.replace(/^(?=\d)/, ' ');
    // 有一件事推得動、只是說不出道理時，不說「不是單靠哪一件事」。
    const alone = (s: string): string => (evv.teamDriver(team, !approve, undefined, k) ? '' : s);
    if (!d) {
      // 找不到單一件事、這一票讀的量又已經是定局（拿掉任何一件都一樣）：直接說，不寫「先保留」——只在方向跟這一票一致時
      // （反對＋一定有紅、贊成＋不可能有紅）。公開邏輯推得出來的標【邏輯】；只是後驗幾乎確定（概似壓下去的）標【經驗】。
      const p = evv.teamRedsAtLeast(team, k);
      if (!approve && p >= 0.999) {
        const reds = k >= 2 ? `至少${n}個紅` : '紅';
        const proven = evv.provenTeam(team, k) === 'red';
        // 少了哪一件就推不出來，而且光靠這幾件就推得出來的，全部列出來（其他紀錄也讓它不放心這隊時，拿掉那一件後驗動得不多，上面找不到）；
        // 還要靠別的事才推得出來時不列，免得把不完整的清單說成【邏輯】。
        const by = proven ? certaintyDrivers(obs, team, k) ?? [] : [];
        if (driversSuffice(obs, team, k, by)) return [`照${readBasis(obs)}推得出這隊一定有${reds}：${by.map((e) => eventZh(obs, e).replace(/【邏輯】$/, '')).join('、')}【邏輯】`];
        return [proven
          ? `照${readBasis(obs)}推得出這隊一定有${reds}${alone('（不只靠一件事）')}【邏輯】`
          : `照它讀的紀錄，這隊幾乎一定有${reds}${alone('（不是單靠哪一件事）')}【經驗】`];
      }
      if (approve && p <= 0.001) {
        const none = k >= 2 ? `${n}個紅` : '紅';
        return [evv.provenTeam(team, k) === 'clean'
          ? `照${readBasis(obs)}推得出這隊不可能有${none}${alone('（不只靠一件事）')}【邏輯】`
          : `照它讀的紀錄，這隊幾乎不可能有${none}${alone('（不是單靠哪一件事）')}【經驗】`];
      }
    }
    if (top.length === 0) {
      // 照它讀的紀錄這隊湊不到那麼多紅（第 4 局要兩個紅、後驗裡一個這樣的組合都沒有）：沒有「最可能是誰」可說，
      // 但找得到推動這一票的那件事就照樣引用（贊成＝拿掉它就比較不放心；反對＝拿掉它就比較放心），不整段丟掉。
      if (!d) return [];
      return approve
        ? [`照它讀的紀錄，這隊湊不到${n}個紅，主要因為${then}；少了這件事，它會比較不放心這隊【經驗】`]
        : [`讓它不放心這隊的主要是：${why}；少了這件事，它會比較放心這隊【經驗】`];
    }
    if (!approve && k === 1 && told.includes(top[0])) return [`隊上有它最懷疑的 ${plainSeat(obs, top[0])}【經驗】`];
    const who = k >= 2
      ? `要這隊出${n}張失敗，得有${n}個紅，最可能是 ${plainSeats(obs, top)}`
      : `要這隊有紅，最可能是 ${plainSeat(obs, top[0])}`;
    if (!d) return [approve ? `${who}，不過沒有哪一件紀錄特別指向${top.length > 1 ? '他們' : '他'}【經驗】` : `${who}（照整體的紀錄，說不出單獨哪一件事）【經驗】`];
    return approve
      ? [`${who}，可是${then}；少了這件事，它會比較不放心這隊【經驗】`]
      : [`${who}；讓它不放心這隊的主要是：${why}；少了這件事，它會比較放心這隊【經驗】`];
  }
  const proven = path.match(PROVEN_VOTE);
  if (proven) {
    const need = proven[1] === 'provFail' ? failsRequiredFor(obs) : 1;
    const evs = certaintyDrivers(obs, team, need) ?? (need > 1 ? certaintyDrivers(obs, team, 1) : null);
    if (evs === null) return [];
    if (evs.length === 0) return ['少了哪一件紀錄都還推得出來【邏輯】'];
    // 整句最後已經標【邏輯】，引用的事自己帶的那個標記拿掉（湖到它自己、宣告壞人＝持湖者說謊）。
    const shown = evs.map((e) => eventZh(obs, e).replace(/【邏輯】$/, ''));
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

function plainOf(obs: PlayerObservation, kind: PlainKind, choice: string, read?: string): PlainReason {
  return { know: plainKnow(obs, kind), read: read ?? readTxt(obs), choice };
}

function withReplay(base: DecisionExplanation, replay: ReplayResult | undefined): DecisionExplanation {
  if (!replay) return base;
  // Practice game 2026-11-29: the bots were AI騎士 with a residual layer; every decision the layer changed read as a bare
  // 「重算結果與實際不同」 — say which layer changed it.
  const why = replay.why === 'imitated'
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
  // 白話「所以」：facts＝跟引擎理由無關的事實（引擎的決定被換掉時也留著）；`said` = 引擎的理由已經說了什麼。
  const facts = (said: string, derived: boolean): Part[] => {
    if (seesAllies(obs)) return [plainAlliesOn(obs, teamIds, said)];
    const thumbs = (obs.knownWizards ?? []).filter((id) => teamIds.includes(id));
    return [
      knownOnTeam.length > 0 && `注意：隊上有它親眼看到的紅方 ${plainSeats(obs, knownOnTeam)}`,
      // 從頭推到尾的理由已經說了帶不帶拇指。
      obs.myRole === 'percival' && thumbs.length > 0 && !derived && `隊上帶了拇指 ${plainSeats(obs, thumbs)}`,
    ];
  };
  let ranked: Ranked[] | null = null;
  if (obs.myTeam === 'evil' && !isOberon(obs)) {
    parts.push(`隊上的紅方隊友：${seatsTxt(obs, knownOnTeam)}`);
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
    const derived = replay?.derived === true && !replay.mismatch;
    // 奧伯倫也是紅方：派隊不是在挑最乾淨的人，不拿「誰更不可疑」來比。
    const compare = spread ?? (ranked && !derived && obs.myTeam === 'good' ? plainTeamCompare(obs, teamIds, ev ? ev.ranked() : ranked, ev ? seatWhyOf(obs, ev) : undefined) : null);
    // 梅林看得到的紅方另外說（`facts`）。
    const whole = derived && ev && obs.myRole !== 'merlin' ? plainDoubtOn(obs, teamIds, ev.ranked(), seatWhyOf(obs, ev)) : null;
    const said = replay?.plain ? untoldTeam(obs, teamIds, replay.plain) : '';
    const choice = choiceTxt(obs, real, `它派 ${plainSeats(obs, teamIds)}（${self}）`, [said, compare, whole], facts(replay?.mismatch ? '' : said, derived), replay);
    return { ...withReplay(base, replay), plain: plainOf(obs, 'team_propose', choice, readTxt(obs, ev)) };
  });
}

/**
 * 引擎的理由裡跟前後重複的拿掉：這一隊前面（「它派 3、4、5家」）已經說了，開頭的「派345：」、結尾的「。派3、4、5家」不再說一次；
 * 派西的兩個世界「它怎麼看」已經說了。
 */
function untoldTeam(obs: PlayerObservation, team: readonly string[], plain: string): string {
  const seats = plainSeats(obs, team).replace(/ /g, '');
  const digits = seats.replace(/[、家]/g, '');
  return plain
    .replace(new RegExp(`^派(?:${digits}|${seats})(?:$|[：；])`), '')
    .replace(new RegExp(`。派${seats}(?=$|。)`), '')
    .replace(/^派西維爾把兩根拇指分成兩個世界來讀（[^）]*）。(?=.)/, '');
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
  if (obs.myTeam === 'evil' && !isOberon(obs)) {
    parts.push(`隊上的紅方隊友：${seatsTxt(obs, knownOnTeam)}`);
  } else {
    if (isOberon(obs)) parts.push(OBERON_NOTE);
    const onTeamRanked = rankRedSuspicion(obs, team);
    if (onTeamRanked.length > 0) parts.push(topTxt(obs, '隊上最可疑', onTeamRanked));
    if (knownOnTeam.length > 0) parts.push(`隊上有自己知道的紅方 ${seatsTxt(obs, knownOnTeam)}`);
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
    const told = ev ? plainMostSuspected(obs, ev.ranked()).filter((id) => seatWhyOf(obs, ev)(id, true) !== null) : [];
    const evidence = replay && !replay.mismatch ? voteEvidence(obs, team, approve, replay.path, ev, tuningOf(agent), told) : [];
    const fact = seesAllies(obs) ? plainAlliesOn(obs, team, replay?.mismatch ? '' : replay?.plain)
      : knownOnTeam.length > 0 && `隊上有它親眼看到的紅方 ${plainSeats(obs, knownOnTeam)}`;
    const choice = choiceTxt(obs, real, `它投${approve ? '贊成' : '反對'}（${voteKindTxt(onTeam, approve)}）`, [replay?.plain, ...evidence], [fact], replay);
    return { ...withReplay(base, replay), plain: plainOf(obs, 'team_vote', choice, readTxt(obs, ev)) };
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
    const alone = '隊上它認得的紅方只有它自己';
    const mates = obs.myRole === 'oberon' ? '奧伯倫看不到隊友，不知道隊上還有沒有其他紅方'
      : visible.length > 1 ? `隊上它認得的紅方（含自己）有 ${visible.length} 位：${plainSeats(obs, visible)}`
        : !replay?.mismatch && replay?.plain?.includes(alone) ? '' : alone;
    const facts = `這局要 ${required} 張失敗才會失敗${mates ? `；${mates}` : ''}`;
    const choice = choiceTxt(obs, { type: 'quest_vote', vote: card }, `它${card === 'fail' ? '出失敗' : '出成功'}`, [replay?.plain], [facts], replay);
    return { ...withReplay(base, replay), plain: plainOf(obs, 'quest_card', choice) };
  });
}

/** 逐隊說為什麼不往兩張失敗隊湖。 */
const twoFailText = (obs: PlayerObservation) => (t: TwoFailTeam): string => {
  // 照那一隊實際開出的失敗張數說（三張失敗的隊不寫成「兩張」，#600 第 2 點）；失敗張數和人數一樣多 = 那幾位全是紅。
  const n = ZH_COUNT[t.fails] ?? `${t.fails}`;
  const all = t.fails >= t.others.length;
  return t.mine
    ? `${plainSeats(obs, t.others)} 和它一起出過${n}張失敗的任務：它自己是好人，那${n}張失敗代表${all ? '他們全是紅' : `他們裡至少${n}個紅`}，不往那隊湖`
    : `${plainSeats(obs, t.others)} 出過${n}張失敗、人數又少的任務：${all ? '那隊全是紅' : '那隊最多一個好人'}，不往那隊湖`;
};

/**
 * 好人湖人那一次用的名單和算出來的東西（`LakeTrace`）：有留下當時的決定就用那一份；沒有就照同一支函式重挑一次（計數放回去、不動外面的亂數）。
 */
function goodLakeTrace(obs: PlayerObservation, targetId: string, candidates: readonly string[], tuning: AgentTuning): LakeTrace {
  const made = lakes.get(obs)?.target;
  if (made) return made;
  const trace: LakeTrace = { rule: 'other' };
  lakeReplay(() => withSeededRandom('goodLakeTrace', () => pickLakeTargetForTeam('good', obs, [...candidates], tuning, trace)));
  return trace;
}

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
    // 沒有拿掉人、還是湖了可能是莫德雷德的人：隊外沒有還能湖、好壞又還沒確定的人（湖過、拿過湖、照紀錄已經確定，或它自己看得到的紅）。
    choice.skipped.length === 0 && mordredAvoidNow(obs) && could.includes(targetId) ? `莫德雷德${could.length > 1 ? `就在 ${plainSeats(obs, could)} 裡面` : `就是 ${x}`}，但能湖、好壞又還沒確定的人只剩這一隊裡的，才湖回這一隊` : '',
    sure ? `${x} 在它眼裡一定是${sure === 'good' ? '好人' : '莫德雷德'}，這一湖是給全場看的` : '',
    merlin ? '下一隊照大家看得到的紀錄想，不算它看到的紅' : '',
    ifGood && ifBad
      ? moves ? `${merlin ? '大家要是知道 ' : ''}${x} 是好人，第 ${next} 局最穩的是 ${team(ifGood)}；${merlin ? '要是知道他' : ''}是壞人，就換成 ${team(ifBad)}` : `${x} 是好是壞，第 ${next} 局都派 ${team(choice.now)} 就好`
      : `${x} 的好壞照紀錄已經很清楚`,
    first && choice.thumbs.length > 0 ? `湖拇指 ${names(choice.thumbs)} 也差不多有用，但湖他說好，刺殺時會被讀成梅林，先湖別人` : '',
    first && choice.less.length > 0 ? `湖 ${names(choice.less)} 也差不多有用，${choice.looks ? `${x} ${merlin ? '在大家眼裡' : ''}比較像好人` : `前面的隊長比較常派 ${x}，下一隊多半要用到他`}` : '',
    first && choice.quiet.length > 0 ? `${names(choice.quiet)} 差不多有用、${choice.looks ? `${merlin ? '在大家眼裡' : ''}也一樣像好人` : '前面的隊長也一樣常派'}，但 ${x} 是好是壞能說出更多別人的事` : '',
    // 每一家輸在哪一件事可能不一樣（被派的次數、被派的早晚、下一局的隊長順序）：分開說。
    ...(first ? choice.ties.map(({ by, seats }) => `${names(seats)} 和他分不出高下，先湖${by === 'picked' ? '被別人派過比較多次的' : by === 'early' ? '比較早被派過的' : targetId === choice.tail ? '下一局的尾家' : '下一局比較早當隊長的'}`) : []),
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
    // `analyzeGoodLake` 的 infoGain：宣告之後全場（公開資訊）還分不清楚的程度預期少掉多少；湖到好人、湖到壞人兩種結果的份量用它自己的讀法（`beliefQ`）。
    // 所以不寫「公開紀錄裡對他的看法最分不出好壞」（那句只講了公開那一半，#604）。
    ? `${x} 還沒被任務或湖確認；照它自己的讀法推演湖到好人、湖到壞人兩種結果，湖他再宣告出來，最能幫全場分清楚誰好誰壞`
    : Math.round(me.pEvil * 100) === Math.round(leastRed * 100)
      ? `${x} 是${readBasis(obs) === '公開紀錄' ? '公開紀錄裡' : `它把${readBasis(obs)}放在一起讀時`}最像好人、又還沒確認的人`
      : analysis.trustWeight > 0 && byScore[0].id === targetId
        ? `${x} 還沒被任務或湖確認；湖他既能讓全場分清楚一些，他又夠像好人、下一湖接得下去：兩件事一起看他最合適`
        : `${x} 還沒被任務或湖確認，湖完它自己知道他的好壞，全場聽到它的宣告`;
  // 逐隊說（這次真的拿掉人的那幾支、照開著的位元）：自己坐過的兩張失敗隊（位元 1）和其他的（位元 2）。說的是那一隊的其他隊員（推論的對象）。
  const plain = [
    '湖中是用來找好人（〈湖中女神〉）',
    ...twoFail.map(twoFailText(obs)),
    why,
    analysis.trustWeight > 0
      ? '之後還有湖：湖到好人，下一湖就交到好人手上'
      : `${questScore(obs).evil >= 2 ? '紅方已經兩勝' : '這是最後一湖'}：這一湖只為了下一局的組合`,
    analysis.droppedLakes ? '先前的湖宣告彼此矛盾，這次沒有採用它們' : '',
  ].filter(Boolean).join('；');
  return { parts, redRanked, plain };
}

const LAKE_REF_NOTE = '（湖誰還看其他規則，這裡只列它當時看得到的參考資料，不一定就是這個原因）';

/** 湖的規則重看一次：鐵邏輯、旁觀規則、大局觀的計數先存起來、看完放回去。 */
function lakeReplay<T>(run: () => T): T {
  const saved = [ironGateStats, observerStats, round92Stats, consensusStats.lake].map((s) => [s, { ...s }] as const);
  try { return run(); } finally { for (const [s, old] of saved) Object.assign(s, old); }
}

/**
 * 紅方（含奧伯倫）湖人真正走的那一步（`LakeRule`，#596；還湖在呼叫之前就說了）：照決定當時記下的那一條說。沒有留下當時的決定就照規則挑一次，
 * 挑的是同一個人、又沒有抽籤，才照那一條說。換過的、別的規則挑的 = null。
 */
function redLakeWhy(obs: PlayerObservation, targetId: string, candidates: readonly string[], tuning: AgentTuning): string | null {
  return lakeReplay(() => {
    let rule = keptLakeRule(obs, targetId);
    if (rule === undefined) {
      const trace: LakeTrace = { rule: 'other' };
      const { out: picked, draws } = countDraws(() => pickLakeTargetForTeam('evil', obs, [...candidates], tuning, trace));
      rule = picked === targetId && draws === 0 ? trace.rule : null;
    }
    if (rule === 'disguise') return '它這次裝成好人來湖，挑的是忠臣坐它的位子會湖的人';
    if (rule === 'ally') return `湖隊友可以宣告他是好人、幫他洗白${nextLakeExists(obs) ? '，下一湖也留在紅方手上' : ''}`;
    const free = isOberon(obs) ? '它不認得隊友' : candidates.some((id) => obs.knownEvils.includes(id)) ? '隊友現在不需要洗白' : '沒有隊友可以湖';
    if (rule === 'frame') return `${free}，就湖一個跟它一起出過失敗任務的人：之後可以把那次失敗推給他`;
    if (rule !== 'vouch') return null;
    const others = observerLakeTargets(obs, ironLakeTargets(obs, candidates)).filter((id) => !obs.knownEvils.includes(id));
    if (!others.includes(targetId)) return null;
    const led = obs.voteHistory.filter((v) => v.leader === obs.myPlayerId);
    const leftOff = (id: string): number => led.filter((v) => !v.team.includes(id)).length;
    const pressure = (id: string): number => estimateSuspicionFromHistory(id, obs, beliefOptionsFrom(tuning));
    const near = others.filter((id) => leftOff(id) === leftOff(targetId));
    if (others.some((id) => leftOff(id) < leftOff(targetId)) || near.some((id) => pressure(id) > pressure(targetId))) return null;
    const why = [near.length < others.length ? '它自己派隊時最少漏掉' : '', near.some((id) => pressure(id) < pressure(targetId)) ? '公開紀錄上嫌疑最重' : ''].filter(Boolean);
    return `${free}，就湖一個之後說他好、說他壞都說得通的人：${why.length > 0 ? `${plainSeat(obs, targetId)} 是${why.join('、')}的` : '其他人看不出差別，照座位順序'}`;
  });
}

/**
 * 湖人的理由。引擎挑的人後來被換掉時（引擎自己的鐵邏輯閘門、AI騎士 的模仿層、騎士最後的鐵邏輯閘門），跟派隊、投票一樣開頭就說這手是誰決定的、引擎本來會湖誰，
 * 不拿引擎的規則解釋實際湖的人；只留跟規則無關的事實（還湖）。
 */
export function explainLakeTarget(
  obs: PlayerObservation,
  targetId: string,
  eligible: readonly string[],
  tuning: AgentTuning = getDefaultAgentTuning(),
): DecisionExplanation {
  const ex = lakeTargetReason(obs, targetId, eligible, tuning);
  const made = lakes.get(obs);
  if (!made?.target || keptLakeRule(obs, targetId) !== null) return ex;
  const { engine, gated = targetId, layer = gated } = made.target;
  const imitated = made.knight && layer !== gated && layer === targetId;
  // 模仿的：引擎（連同它自己的鐵邏輯閘門）本來會湖 `gated`；不是模仿的：最後一次被換掉之前要湖的人。
  const before = imitated ? gated : layer === targetId ? engine : layer;
  const steps = `引擎湖 ${seatTxt(obs, engine)}${gated === engine ? '' : `，鐵邏輯換成 ${seatTxt(obs, gated)}`}`;
  const who = obs.myTeam !== 'evil' || isOberon(obs) ? '' : obs.knownEvils.includes(targetId) ? '（它的紅方隊友）' : '（不是它認得的隊友）';
  const mismatch = plainMismatch(imitated ? 'imitated' : 'replaced', `它湖 ${plainSeat(obs, targetId)}${who}`, `湖 ${plainSeat(obs, before)}`);
  const back = tuning.returnLake && returnLakeOptions(obs, obs.myPlayerId, eligible.filter((id) => id !== obs.myPlayerId)).includes(targetId);
  const choice = `${joinParts([mismatch, back && `上一個湖宣告它是壞人，${plainSeat(obs, targetId)} 照公開紀錄確定是好人：這一湖是還湖`])}。`;
  return {
    ...(imitated
      ? withReplay(ex, { rule: steps, mismatch: true, why: 'imitated' })
      : { ...ex, rule: `${steps}${layer === gated ? '' : `，模仿層換成 ${seatTxt(obs, layer)}`}${layer === targetId ? '' : `；最後的檢查（鐵邏輯）再換成 ${seatTxt(obs, targetId)}`}` }),
    ...(ex.plain ? { plain: { ...ex.plain, choice } } : {}),
  };
}

function lakeTargetReason(
  obs: PlayerObservation,
  targetId: string,
  eligible: readonly string[],
  tuning: AgentTuning,
): DecisionExplanation {
  const candidates = eligible.filter((id) => id !== obs.myPlayerId);
  const pick = `它湖 ${plainSeat(obs, targetId)}`;
  // 還湖 (Edward 2026-10-26, `returnLake`): the previous lake declared this holder red and a publicly
  // certain-good seat could be laked — the pick returns the lake (not returning it = 認壞).
  const kept = keptLakeRule(obs, targetId);
  const back = tuning.returnLake ? returnLakeOptions(obs, obs.myPlayerId, candidates) : [];
  if (back.includes(targetId) && (!kept || kept === 'return')) {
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
  const redWhy = obs.myTeam === 'evil' ? redLakeWhy(obs, targetId, candidates, tuning) : null;
  if (obs.myTeam === 'evil' && !isOberon(obs)) {
    const isAlly = obs.knownEvils.includes(targetId);
    const ranked = rankMerlinLike(obs, candidates);
    let choice: string;
    if (isAlly) {
      const allies = rankHistorySuspicion(obs, candidates.filter((id) => obs.knownEvils.includes(id)));
      const pressure = scoreOf(allies, targetId, 0);
      parts.push(`${seatTxt(obs, targetId)} 是紅方隊友（湖隊友可以幫他洗白；任務紀錄嫌疑分 ${fmt(pressure)}）`);
      choice = `${pick}（它的紅方隊友）：${redWhy ?? `湖隊友可以宣告他是好人、幫他洗白${LAKE_REF_NOTE}`}。`;
    } else {
      parts.push(`${seatTxt(obs, targetId)} 不是已知隊友，${scoreTxt(ranked, targetId, '像梅林分數', '高', 0)}`);
      // 不寫名次、幾人同分（#596）：只說他是不是可以湖的人裡最像／最不像梅林的。
      choice = `${pick}（不是它認得的隊友）：${redWhy ? `${redWhy}。` : `${plainSeat(obs, targetId)} ${allTied(ranked) ? '像梅林的程度跟其他候選一樣（還看不出誰像梅林）' : standTxt(ranked, targetId, '是可以湖的人裡最像梅林的', '是可以湖的人裡最不像梅林的', '在可以湖的人裡不是最像梅林、也不是最不像的')}。${LAKE_REF_NOTE}`}`;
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
  // A good holder picks with `lakeValue` (LakeValue.ts, 2026-12-23 default) or `goodLakeInfoMax` (GoodLakeInfo.ts) — show that
  // model's numbers, not a proxy score. 候選、模型都用挑人那一次的（`goodLakeTrace`）：這裡不另外篩一份名單，不然理由講的會是別的人選。
  // 當時走的是別條規則（例：派西湖拇指）時不拿這兩個模型解釋。
  const made = obs.myTeam === 'good' ? goodLakeTrace(obs, targetId, candidates, tuning) : null;
  // 好壞照紀錄已經確定的人：鐵邏輯先拿掉的，或共識層看成鐵紅、鐵藍的。
  const settled = made !== null && (made.value?.settled.includes(targetId) || !lakeReplay(() => ironLakeTargets(obs, candidates)).includes(targetId));
  if (made && !avoid.has(targetId) && (!kept || kept === 'info' || kept === 'value')) {
    // `lakeNoTwoFailTeam`（LakeTwoFail.ts）：忠臣、派西持湖不往自己坐過的兩張失敗隊湖——說出拿掉了誰，模型也只比剩下的人。
    const choice = made.value ?? null;
    const model = choice ? explainLakeValue(obs, targetId, choice, made.twoFail ?? []) : tuning.goodLakeInfoMax ? explainGoodLakeInfo(obs, targetId, made.pool ?? [], made.twoFail) : null;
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
  // 派西湖拇指（`percivalThumbLake1129`）：讀成梅林的那根坐過有失敗牌的任務。
  const why = kept === 'thumb'
    ? `兩根拇指裡它讀起來 ${plainSeat(obs, targetId)} 比較像梅林，可是他出過有失敗牌的任務、會被懷疑：湖他，確認是好人就宣告出來替他擔保`
    : redWhy;
  const where = allTied(ranked) ? '候選看起來都差不多可疑' : `${plainSeat(obs, targetId)} ${standTxt(ranked, targetId, '是可以湖的人裡最可疑的', '是可以湖的人裡最不可疑的', '在可以湖的人裡不是最可疑、也不是最不可疑的')}`;
  const choice = [
    `${pick}（${[...plainSeatFacts(obs, targetId, true), ...plainSeatFacts(obs, targetId, false)].join('、') || '還沒出過任務'}）`,
    `照公開紀錄，${where}`,
    avoid.has(targetId) ? `注意：${plainSeat(obs, targetId)} 的身分它已經知道，這次湖得不到新資訊` : '',
    ...(settled ? (made?.twoFail ?? []).map(twoFailText(obs)) : []),
    settled ? `注意：${plainSeat(obs, targetId)} 的好壞照紀錄已經確定，這次湖得不到新資訊` : '',
  ].filter(Boolean).join('。');
  return {
    reason: `湖 ${seatTxt(obs, targetId)}：${parts.join('；')}。`,
    knowledge: describeKnowledge(obs),
    ...suspectsOf(obs, isOberon(obs) ? '紅方嫌疑（公開紀錄）' : '紅方嫌疑', ranked),
    plain: plainOf(obs, 'lake_target', why ? `${pick}：${why}。` : `${choice}。${LAKE_REF_NOTE}`, plainReadRed(obs, ranked, '在可以湖的人裡，')),
  };
}

/** 好人持湖只可能這樣宣告（另一種說法不可能是真的）：不管是引擎、模仿層還是鐵邏輯閘門決定的，理由都是這個。 */
function onlyPossibleClaim(obs: PlayerObservation, targetId: string, claim: 'good' | 'evil', tuning: AgentTuning): boolean {
  const other = claim === 'good' ? 'evil' : 'good';
  const possible = (c: 'good' | 'evil'): boolean => claimPossibleForGoodHolder(obs, obs.myPlayerId, targetId, c);
  return lakeReplay(() => (tuning.redPossibleClaimsOnly && !possible(other) && possible(claim)) || ironFixDeclare(obs, targetId, other) === claim);
}

/**
 * 紅方為什麼這樣宣告（`decideLakeClaimForTeam`）：另一種說法好人不可能說，就只能這樣說；不然看湖到的是誰——隊友洗白、它不認得的紅方
 * 遮掩、好人說實話換好感或栽贓。對不上這幾種的 = ''。
 */
function redClaimWhy(obs: PlayerObservation, targetId: string, actual: 'good' | 'evil' | undefined, claim: 'good' | 'evil', tuning: AgentTuning): string {
  if (onlyPossibleClaim(obs, targetId, claim, tuning)) return `好人持湖不可能看到他是${claim === 'good' ? '壞人' : '好人'}，那樣說等於承認自己是紅方`;
  if (actual === 'evil') return claim === 'good' ? (obs.knownEvils.includes(targetId) ? '替隊友洗白' : '替自己人遮掩') : '';
  if (actual !== 'good') return '';
  if (claim === 'good') return '說實話換好感，之後比較好上任務';
  const shared = obs.questHistory.some((q) => missionFailed(q) && q.team.includes(obs.myPlayerId) && q.team.includes(targetId));
  return shared ? '把一起出過的那次失敗推給他' : '攪亂資訊，讓大家懷疑一個好人';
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
  // 引擎的宣告被模仿層換掉（只有紅方會；好人一律照實）：跟派隊、投票一樣說引擎本來會怎麼宣告，不替換過的宣告編理由。
  // 模仿層之後只剩鐵邏輯閘門（`ironFixDeclare`）會再換宣告，那種由 `onlyPossibleClaim` 先說掉了，所以剩下的一定是模仿層換的。
  const made = lakes.get(obs);
  const swapped = obs.myTeam === 'evil' && made?.claim?.targetId === targetId && made.claim.engine !== claim
    && !(claim !== null && onlyPossibleClaim(obs, targetId, claim, tuning)) ? { engine: made.claim.engine, why: made.knight ? 'imitated' as const : 'replaced' as const } : null;
  const settle = (what: string, why: string): string => (swapped
    ? `${plainMismatch(swapped.why, what, swapped.engine === null ? '選擇不公開結果' : `宣告他是${swapped.engine === 'good' ? '好人' : '壞人'}`)}。`
    : `${what}${why ? `：${why}` : ''}。`);
  let choice: string;
  if (obs.myTeam === 'good') {
    choice = claim === null
      ? `它湖了 ${target}，沒有可以宣告的結果，所以不宣告。`
      : `它湖了 ${target}，看到是${seen}。好人持湖一律照實宣告，所以說 ${target} 是${said}。`;
  } else if (claim === null) {
    choice = bothImpossible
      ? `它湖了 ${target}，看到是${seen}。照公開紀錄，不管宣告好人或壞人都會證明它自己是紅方，所以不宣告。`
      : settle(`它湖了 ${target}，看到是${seen}，選擇不公開結果`, '');
  } else {
    const who = isAlly ? '（它的紅方隊友）' : actual === 'evil' ? `（${isOberon(obs) ? '奧伯倫不認識隊友，湖了才知道是自己人' : '它不認得的紅方：奧伯倫'}）` : '';
    choice = settle(`它湖了 ${target}，看到是${seen}${who}，${truthful ? '照實宣告' : '卻宣告'} ${target} 是${said}${truthful ? '' : '（說謊）'}`, redClaimWhy(obs, targetId, actual, claim, tuning));
  }
  const base: DecisionExplanation = {
    reason: `${parts.join('；')}。`,
    rule,
    knowledge: describeKnowledge(obs),
    ...campSuspects(obs),
    plain: plainOf(obs, 'lake_declare', choice),
  };
  return swapped ? withReplay(base, { rule: `引擎${swapped.engine === null ? '不宣告' : `宣告${swapped.engine === 'good' ? '好人' : '壞人'}`}`, mismatch: true, why: swapped.why }) : base;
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
  /** 為什麼他像梅林（`merlinPickFacts`：刺客看得到的事實）。 */
  facts: readonly string[],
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
    ? `它刺 ${plainSeat(obs, targetId)}：在最後考慮的人裡最像梅林${facts.length > 0 ? `。${facts.join('；')}` : ''}`
    : front.includes(targetId)
      ? `它刺 ${plainSeat(obs, targetId)}（照${scoreWord}，他不是最像梅林的那一位）`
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
      // 白話不寫比例（#596）：只說梅林很少這樣派、其他好人比較常。數字留在細節（`parts`）。
      tierPlain.push(`${plainSeats(obs, flagged)} 當隊長時曾把梅林一定看得到的紅方放進自己的隊——真人梅林很少這樣派、其他好人比較常這樣派，所以先排到後面`);
      rule = '刺殺（像真人的規則）：當隊長時確定把梅林看得到的紅放進自己隊的人排在後面，其餘再看分數';
    } else if (flagged.length === candidates.length) {
      parts.push('每位候選當隊長時都曾把梅林一定看得到的紅放進自己的隊，改照分數');
      tierPlain.push('每位候選當隊長時都曾把梅林一定看得到的紅方放進自己的隊，這一條分不出人，改看其他紀錄');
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
        tierPlain.push(`${plainSeats(obs, dropped)} 在第 1、2 局注定被否決的提議裡放了梅林看得到的紅方，${tierPlain.length > 0 ? '也往後排' : '所以排到後面'}`);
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
  const replayed = withReplay(base, replay);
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
  const facts = merlinPickFacts(obs, targetId, candidates, readout, (id) => seatOfId(obs, id), false);
  const ap = assassinPlain(obs, targetId, readout ? readout.candidates : candidates, tierPlain, front, scoreFn, '整局的派隊、投票紀錄', facts);
  const plain: PlainReason = {
    know: plainKnow(obs, 'assassinate'),
    read: ap.read,
    choice: choiceTxt(obs, { type: 'assassinate', targetId }, '', [ap.choice], [], replay),
  };
  const out = rule ? { ...replayed, rule: replayed.rule ? `${rule}（${replayed.rule}）` : rule } : replayed;
  return { ...out, plain };
}
