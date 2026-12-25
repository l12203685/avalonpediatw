/**
 * Forward Agent — Wave E PR2 (decision-side wiring of the forward pipeline).
 *
 * Edward Round 6 grill (2026-04-29) verbatim:
 *   AI decision flow (5 steps):
 *     step 1 解讀  — interpret using baseline tools + ToM reverse engine (PR1)
 *     step 2 邏輯  — derive purpose weights from interpretation (PR2)
 *     step 3 候選  — generate candidate actions (PR2)
 *     step 4 評分  — score candidates by purpose weights (PR2)
 *     step 5 動作  — pick top-scored action (PR2)
 *
 * Wrap-not-fork (Q1=B, PR1 lock):
 *   This module wraps `HeuristicAgent` + PR1 read-side modules. We DO
 *   NOT fork or modify HeuristicAgent.selectTeam / voteOnTeam / voteOnQuest
 *   / assassinate. We DO NOT touch baseline tools / 4 hard rules / 7-role
 *   layering. ForwardAgent is gated by `USE_FORWARD_REASONING` flag and
 *   defaults OFF; the baseline path remains the canonical decision route.
 *
 * Per-role purpose weights (Edward 2026-04-29 R6 lock):
 *   藍方 (good loyal/merlin/percival/etc.):
 *     - 三藍 70% + 隱梅 30%             (loyal default)
 *     - 梅林:        三藍 50% + 隱梅 40% + 不過度排紅 10%
 *     - 派西:        找梅 50% + 隱身派西 30% + 三藍 20%
 *     - 忠臣:        三藍 80% + 找好人 20%
 *   紅方 (evil):
 *     - 刺客:  三紅 60% + 逼梅刺殺 40%
 *     - 娜:    三紅 50% + 偽裝梅林 50%
 *     - 德:    三紅 80% + 隱身躲梅 20%
 *     - 奧:    三紅 90% + 不誤殺隊友 10%   (Oberon — solo evil, no coord)
 *
 * Round-aware linear interpolation:
 *   R1 偽裝重 → R5 達成重. The "disguise" purposes (隱梅 / 偽裝梅林 /
 *   隱身派西 / 隱身躲梅) are weighted higher in early rounds and decay
 *   linearly toward late rounds. The "achieve" purposes (三藍 / 三紅 /
 *   逼梅刺殺) inversely ramp up. Interpolation factor t ∈ [0, 1] from
 *   R1 (t=0, disguise weight = 1.0) to R5 (t=1, disguise weight = 0.4).
 *
 * Determinism (Q2=A):
 *   Pure decide(obs) → action mapping. No RNG. Same observation →
 *   identical action + trace.
 *
 * Internal trace only (Q3=A trace == forward output, Q4=A internal):
 *   `decide(obs)` returns `{ action, reasoningTrace }`. Never sends
 *   anything to Discord / Edward / external IO. Caller (HeuristicAgent
 *   when flag flips on, or self-play harness) decides what to log.
 *
 * Fallback (Q1=B safety):
 *   If `interpret(obs)` throws (defensive — PR1 is pure but tests may
 *   inject corrupted observations), `decide(obs)` falls back to the
 *   wrapped `HeuristicAgent.act(obs)` and emits a `usedFallback: true`
 *   flag in the reasoning trace.
 */

import { markRespondTeam, respondApplies, respondKeeps, respondLeadTeam, respondMerlinSwap, respondOwnsCopy, respondSeatWhy, respondStep } from '../RespondLead';
import { provenRedBar, provenRedStats } from '../ProvenRed';
import { merlinDoomedRedCover } from '../MerlinCover';
import { mordredHideR1Card, redCleanApproveVote, redHideEarlyCard, redHideR1Card, redHideReuseCard } from '../RedRound2';
import { goodCleanVoteReject, goodKeyVoteReject, goodTailVote } from '../GoodCleanVote';
import { loyalTailWhiteFires, mpTailWhiteFires } from '../TailWhiteFires';
import { exposedWhiteNowWC } from '../wikicov/ExposedWhite';
import { rbrR4TeamWC } from '../wikicov/RbrR4';
import { noNextTailTeamWC } from '../wikicov/NoNextTail';
import { oberonHideNowWC } from '../wikicov/OberonHide';
import { doubleTailBlackWC } from '../wikicov/DoubleTail';
import { sourceReadTargetWC } from '../wikicov/SourceRead';
import { redCleanWhiteNow, redKeyWhiteVote, redLoyalLeadEarlyNow, redNormalVoteNow, redVoteCritical } from '../RedVoteCamouflage';
import { redCleanLookTeam, redDivisionReject } from '../RedRound4';
import { goodCleanLeadTeam } from '../GoodRound5';
import { r4MatchPointNow } from '../R4MatchPoint';
import { goodReuseExactTeam } from '../GoodReuseExact';
import { enforceObserverRules, observerTeamBreach, observerVoteBreach } from '../ObserverRules';
import { IRON_TRACE, enforceIronRules, ironTeamBreach } from '../IronGate';
import { ironViewNow } from '../IronRead';
import { nearTieTeam91, saveTimeRedLead91, saveTimeVote91, saveTimeWithheld91 } from '../Realism91';
import { infoTeam92 } from '../Round92';
import { exactCopyTeam93, ironBiteTeam93, redSpreadTeam93 } from '../Round93';
import { r12MixTeam94, redBreakTeam94 } from '../Round94';
import { neiHeiConsistencyTeam95 } from '../Round95';
import { ownViewRiskTeam96, signalTeam96 } from '../Round96';
import { engineCopyGuardTeam98, overFailPairCard98 } from '../Round98';
import { entropyAssassinInfo97, entropyCard97, entropyCoreTeam97, entropyVoteInfo97 } from '../Round97';
import { consensusActRB, consensusSwapLabel, consensusTeamRB } from '../consensus/ConsensusTeam';
import { worldLineReadout75 } from '../Round75';
import { ai01TwoRedR3White, ai02SplitR1AnchorTeam, ai03ClarifySplitTeam, ai04TwoBlueR3Team, ai04TwoBlueR3Vote } from '../Issue238Exp';
import { loyalR2ReuseTeam, merlinR2PublicTeam } from '../BlueRound30';
import { bayesVoteCriteria, r1SpreadTeam } from '../BlueRound33';
import { loyalFlowPickTeam } from '../BlueRound34';
import { loyalR2ViewTeam, loyalSetPickTeam, percivalThumbSureTeam } from '../BlueRound37';
import { bayesOptionsOf, bayesTeamClean } from '../belief/BayesBelief';
import { linkOwnViewView } from '../belief/ownViewLink';
import { tailLeaderOf } from '../GoodVoteAlt';
import { earlyOwnTeamWhite, merlinOnTeamOwnApprove, merlinOwnWhiteNow, ownViewFirstPickTeam, percivalThumbReadTeam } from '../BlueRound38';
import { lakeHolderBarred40, lakePairBarred } from '../BlueRound39';
import { loyalFresh43Team } from '../BlueRound43';
import { tailClean52Tuning } from '../Round52';
import { goLike56Applies, goLike56Obs, missionJoint56Applies, missionJoint56Team } from '../Round56';
import { percivalRead39, percivalThumbPlan39, percivalThumbPlanAllows, type PercivalThumbPlan39 } from '../BlueRound39Percival';
import { bayesOptionsOf as bayesOptionsOf39, bayesRedShare as bayesRedShare39 } from '../belief/BayesBelief';
import { loyalWikiPickTeam } from '../BlueRound35';
import { goodLeadConsistentTeam, goodNoInnerBlackRepeat, leaderSelfApproveReason, leadConsistentSkip, ownVoteRejects } from '../GoodLeadConsistent';
import { redR2LeadCard61 } from '../RedRound61';
import { oberonR1Card64, round64MerlinOn } from '../Round64';
import { pairCard78, r4KeyFailCard78 } from '../Round78';
import { redCrowdWhite65 } from '../Round65';
import { r2InnerBlack66 } from '../Round66';
import { redEarlyBlack67 } from '../Round67';
import { redKeyCrowd69 } from '../Round69';
import { redR5Red71 } from '../Round71';
import { mpOwnRead81 } from '../Round81';
import { earlyGo84, redMatchWhite84 } from '../Round84';
import { redHideHumanCard, redHideR4SoloCard, redHumanVoteFlip, redMatchPointDecisiveApprove } from '../RedRound27';
import { r1RideCard86 } from '../Round86';
import { mordredSoloApproveVote, redMatchPointFailCard, redStackHideCard } from '../RedRound29';
import { halfOf, oberonBiteRejectNow, oberonMatchPointReject, redMatchPointApprove, redReuseExactTeam, redVouchKeptTeam, redVouchOnTeamReject } from '../RedRound25';
import { bestZoneTeam } from '../belief/ZoneModel';
import { merlinKeyApprove41Now } from '../BlueRound41';
import { merlinKnownReds, merlinLoyalStyleTeam, merlinPublicPipelineOn, merlinNormalVoteNow, merlinVoteCoverApprove, merlinVoteFatal, percivalLoyalStyleTeam } from '../MerlinLoyalStyle';
import { merlinCover77Now, merlinCover77TeamOk, round77Stats } from '../Round77';
import { loyalFree80Applies, loyalFree80Team } from '../Round80';
import { merlinLvTraceOf, merlinLoyalViewApplies, merlinLoyalViewGates80, merlinLoyalViewPick, type MerlinLoyalViewPick } from '../MerlinLoyalView';
import { exactPick53Applies } from '../Round53';
import { MERLIN_BASE_NO_THUMB, MERLIN_BASE_TRACE, merlinFollowFloor, merlinLoyalBaseApplies, merlinLoyalBasePick, merlinSeatLoyalObs, type MerlinBasePick } from '../MerlinLoyalBase';
import { tailFirstApplies, tailFirstMerlinKeeps, tailFirstRead, tailFirstVote } from '../TailFirstVote';
import { tierCover82Applies, tierCover82Team } from '../Round82';
import { gatedThumb83Applies, gatedThumb83Team } from '../Round83';
import { failTest85Applies, failTest85Team, r1Split85Applies, r1Split85Team } from '../Round85';
import { shield87Decide } from '../Round87';
import { loyalMimicMerlinFlip, poolNeiHeiFlip, redHideMidFlip, spreadLeadTeam } from '../RsiRedBlue';
import { r3Card, r3CardOn, r3Vote, r3VoteOn } from '../RsiRedBlueR3';
import { ev88Applies, ev88Team } from '../Round88';
import { lookahead91Team, lookahead91Vote } from '../Round91';
import type { Role } from '@avalon/shared';
import { AVALON_CONFIG } from '@avalon/shared';
import type {
  AvalonAgent,
  PlayerObservation,
  AgentAction,
} from '../types';
import { HeuristicAgent } from '../HeuristicAgent';
import { humanQuestCardRule, type AgentTuning } from '../AgentTuning';
import { beliefOptionsFrom, defaultBeliefOptions, type BeliefOptions } from '../belief/BeliefOptions';
import { beliefFailCards } from '../missionFacts';
import { evilVouchFollowUpActive, evilVouchTeamConstraint, evilVouchVoteRule } from '../RedLakeFollowUp';
import { goodVouchTeamConstraint, goodVouchVoteRule } from '../GoodLakeFollowUp';
import { teamReuseActive, teamReuseCandidateTeams, teamReuseGuard, teamReusePlan, teamReuseScorer } from '../TeamReuse';
import { loyalViewOf, loyalVoteViewOf, redR1TeamPlan, visibleTeammatesOn, type RedR1TeamPlan } from '../RedR1Teammate';
import { redLeadOffNow, teamWithoutSelf } from '../RedRound46';
import { r1ReuseThinTeam49 } from '../BlueRound49';
import { failedReuseBreakTeam54, merlinBarredReds54 } from '../Round54';
import { leaderOppEarly51, leaderOppRed51 } from '../Round51';
import { percivalBothThumbsReject, percivalNoThumbsR1Active, percivalR1ThumbException, percivalThetaLate } from '../PercivalThumbs';
import {
  anyGate,
  certaintyFor,
  compliantTeams,
  gateOptionsFrom,
  goodVoteGate,
  teamGateBreach,
  type GateOptions,
} from '../LogicGates';
import { analyzeLakeChain, findTeamHardRuleViolations } from '../baseline/lakeChainTracker';
import {
  interpret,
  type Facts,
  type InterpretationResult,
  type MindState,
} from './index';
import {
  computePyramidScores,
  rankBySuspicion,
  PYRAMID_VIOLATOR_FLOOR,
  type PyramidScores,
} from '../baseline';
import {
  getRoleSignals,
  applyRoleBias,
  type RoleSignals,
  type RoleBiasDelta,
} from './RoleStrategy';

// ── Feature flag ────────────────────────────────────────────────
/**
 * Edward 2026-05-03 verbatim:
 *   「Feature flag USE_FORWARD_REASONING 預設 false (PR2 ship 後 Edward
 *    試開驗證)」
 *
 * Default OFF. Flip to true to route HeuristicAgent.decide through
 * ForwardAgent. PR2 ships the module wired but inert. Edward will flip
 * the flag manually after smoke-testing locally.
 *
 * Exported as a const so tests / smoke harnesses can import + check
 * the default. To override at runtime, callers should construct a
 * ForwardAgent directly and bypass the flag.
 */
export const USE_FORWARD_REASONING = true;

// ── Edward 2026-05-06 R1-P1 banned combos (5p baseline align) ────
/**
 * Local mirror of HeuristicAgent's R1-P1 banned-combo sets, scoped to
 * the ForwardAgent path so we don't reach across module boundaries.
 *
 *   5p (pair teams)  — {'12','34','45','15'} (consecutive seats; 23
 *                       excluded per Edward 2026-05-06 16:09 校正)
 *   10p (trio teams) — {'123','150','234','678'}
 *   Other counts     — empty (no constraint)
 *
 * Edward 2026-05-06 16:09 verbatim:
 *   「23 不算無腦組合, 因為這是五人局」
 *
 * See HeuristicAgent.ts comment block "Edward 2026-04-24 batch 4 fix #1"
 * for the canonical specification + rationale.
 */
const FORWARD_BANNED_5P = new Set<string>(['12', '34', '45', '15']);
const FORWARD_BANNED_10P = new Set<string>(['123', '150', '234', '678']);

function bannedComboSetFor5p(playerCount: number): ReadonlySet<string> {
  if (playerCount === 5) return FORWARD_BANNED_5P;
  if (playerCount === 10) return FORWARD_BANNED_10P;
  return new Set<string>();
}

/** `enforceR1P1Ban` 換隊時記在決策軌跡上的字樣。 */
export const R1P1_BAN_TRACE = 'R1 first proposal: not a banned seat combo (owner rule 2026-04-24 / 2026-05-06)';

/** 第 1 局第 1 次提議不是固定的「無腦組合」（其他時候都 true）。`PercivalR1Lead.ts` 也用這一條。 */
export function r1p1ComboOk(obs: PlayerObservation, team: readonly string[]): boolean {
  if ((obs.currentRound ?? 1) !== 1 || (obs.voteHistory ?? []).length !== 0) return true;
  return !bannedComboSetFor5p(obs.playerCount).has(canonicalSeatStringForward(team, obs.allPlayerIds));
}

/**
 * Render a team's canonical ascending seat-digit string. Mirrors
 * HeuristicAgent.canonicalSeatString — see there for full convention.
 */
// ── Fix 5 (2026-05-11 R1 派票 stacking hotfix): FNV-1a 32-bit hash ──
//
// Deterministic, no Math.random, pure function. Used at the
// pick-best-candidate stage to break score ties without reverting to
// seat order. See `decide()` for the call-site rationale.
function fnv1a32(input: string): number {
  let hash = 0x811c9dc5; // FNV offset basis
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    // 32-bit FNV prime multiplication via shifts (avoids BigInt).
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0;
  }
  return hash;
}

function canonicalSeatStringForward(
  memberIds: readonly string[],
  allPlayerIds: readonly string[],
): string {
  const indices = memberIds
    .map((id) => allPlayerIds.indexOf(id))
    .filter((idx) => idx >= 0)
    .sort((a, b) => a - b);
  return indices.map((idx) => (idx === 9 ? '0' : String(idx + 1))).join('');
}

// ── Inferred-red attribution (v2 backlog #2 — 2026-05-06) ───────
/**
 * Infer publicly-signalled reds from task fail attribution.
 *
 * Edward 2026-05-06 verbatim (HR-28):
 *   「派西維爾並非兩紅後才能鐵咬 而是認為該鐵咬就可以鐵咬」
 *
 * Original ForwardAgent percival branch only HARD-excluded the inferred
 * Morgana wizard. v2 5p qualitative trace surfaced the gap: R4-P1 派西
 * picked seat 1+2+5 where seat 5 = assassin who failed R1+R2 (public
 * signal: assassin on team in two failed quests, the other failed-team
 * common seat was already known-Morgana). HR-28 says percival should
 * also rule out non-wizard public reds, not only the wizard pair.
 *
 * Algorithm (5p-friendly, single signal source):
 *   - For each non-self seat, count `failsOnTeam` (# of failed quests
 *     that included this seat) and `appearancesOnFailed` (same; we
 *     intentionally don't divide by total appearances because a player
 *     who "only ever shows up in failed quests" is the strongest
 *     signal).
 *   - Compute attribution = failsOnTeam / max(1, totalFails).
 *   - If attribution > THRESHOLD (0.5) AND the seat appeared in EVERY
 *     failed quest so far AND there's at least 1 failed quest, mark as
 *     inferred red.
 *
 * Why this conservative cut:
 *   - 5p quest sizes are 2/3/2/3/3. R1 (size 2) fail forces strong
 *     attribution onto each of 2 players; R2 (size 3) fail with one
 *     overlap pinpoints the joint attacker. After R1+R2 fail, the
 *     intersection of failed teams is ≤ 2 seats and frequently 1.
 *   - Threshold 0.5 + "every failed quest" gate prevents false
 *     positives when a single fail with size 3 spreads across 3 seats
 *     (each at 1.0, but the intersection rule narrows it).
 *
 * Excluded by design (5p scope):
 *   - Lake declares: 5p has no Lady-of-the-Lake.
 *   - Vote pattern: weaker signal in 5p (small team), defer to pyramid.
 *
 * Returns the seat IDs to HARD-exclude. Empty array when no failed
 * quests yet (R1+ no result) or no seat crosses the threshold.
 */
export function inferRedsFromTaskFails(
  obs: PlayerObservation,
  opts: Readonly<Pick<BeliefOptions, 'certainFacts'>> = defaultBeliefOptions(),
): string[] {
  // S1-1: a mission "failed" for this attribution when it showed a fail card.
  const failedQuests = obs.questHistory.filter((q) => beliefFailCards(q, opts.certainFacts) > 0);
  if (failedQuests.length === 0) return [];
  const totalFails = failedQuests.length;
  const failsOnTeam = new Map<string, number>();
  for (const q of failedQuests) {
    for (const seat of q.team) {
      failsOnTeam.set(seat, (failsOnTeam.get(seat) ?? 0) + 1);
    }
  }
  const THRESHOLD = 0.5;
  const inferred: string[] = [];
  for (const [seat, count] of failsOnTeam.entries()) {
    if (seat === obs.myPlayerId) continue; // never self-flag
    const attribution = count / totalFails;
    // Two gates:
    //   1. Attribution > threshold (strong correlation with failures)
    //   2. Seat present in EVERY failed quest (hard intersection — avoids
    //      false positives when a single fail is shared 3-way)
    if (attribution > THRESHOLD && count === totalFails) {
      inferred.push(seat);
    }
  }
  return inferred;
}

/**
 * Percival's role signals with the thumb split removed when the two thumbs'
 * Merlin scores tie (logic-first batch 1E, `AgentTuning.
 * percivalCertainExclusion`): `getRoleSignals` keeps `knownWizards[0]` as A
 * on a tie, i.e. the split falls back to seat order. Other roles and strict
 * orders pass through unchanged.
 */
/** Round 39: the observation with the deciding seat's camp (`seatTeam`); the same object for the same input, so per-observation caches still hit. */
const SEAT_TEAM_VIEWS = new WeakMap<PlayerObservation, PlayerObservation>();
/**
 * Merlin on the team re-reads a loyal-view inner black from his own view (round 38 `merlinOnTeamOwn`: with no red he sees on a two-fail
 * mission it cannot fail) when it is the threshold reject ('bad') or one of the red-match-point R4 rejects ('mp' = the team looks like two
 * reds, 'mpTail' = hand the proposal to a trusted tail; R4MatchPointVote.ts). Only a reject: 'mp' also labels the loyal view's approve.
 * merlinOnTeamOwnApprove still decides.
 * With a red he sees on the team the reject stands (#604 point 2):
 * - when Merlin himself is the tail (any of the three): his own forced team leaves out every red he sees, so at most one red (Mordred) rides
 *   it and a two-fail mission cannot fail — approving would trade that for the chance the unseen red sits on this team next to the seen one;
 * - 'mpTail' when the tail is someone he does not see as red: he has no reason of his own to distrust the tail the loyal view trusts. Only a
 *   tail he sees as red (the loyal view trusted a red) sends 'mpTail' to his own view.
 */
export function merlinOwnViewReject(v: { vote: boolean; reason: string } | null | undefined, obs?: PlayerObservation): boolean {
  if (v == null || v.vote || !(v.reason === 'bad' || v.reason === 'mp' || v.reason === 'mpTail')) return false;
  if (obs && (obs.proposedTeam ?? []).some((id) => obs.knownEvils.includes(id))) {
    const tail = tailLeaderOf(obs);
    if (tail === obs.myPlayerId) return false;
    if (v.reason === 'mpTail' && (tail === null || !obs.knownEvils.includes(tail))) return false;
  }
  return true;
}

function withSeatTeam(obs: PlayerObservation): PlayerObservation {
  let v = SEAT_TEAM_VIEWS.get(obs);
  if (!v) { v = { ...obs, seatTeam: obs.myTeam }; SEAT_TEAM_VIEWS.set(obs, v); linkOwnViewView(obs, v); }
  return v;
}

export function percivalSignalsWithoutTie(signals: RoleSignals): RoleSignals {
  const { percivalA: a, percivalB: b, wizardMerlinScores } = signals;
  if (!a || !b) return signals;
  const sa = wizardMerlinScores.get(a) ?? 0;
  const sb = wizardMerlinScores.get(b) ?? 0;
  if (Math.abs(sa - sb) > 1e-9) return signals;
  return { ...signals, percivalA: undefined, percivalB: undefined, merlinHidingFromAssassin: false, morganaBetrayal: false };
}

// ── Telemetry counters (Wave E PR3 verification) ────────────────
/**
 * Module-level counters incremented inside `ForwardAgent.decide()` so
 * smoke tests / self-play harnesses can verify the forward path is
 * actually taken (vs falling back to baseline). Values are
 * process-lifetime cumulative; harnesses should snapshot before/after
 * a run. Not used for production logic.
 */
let _forwardDecideCalls = 0;
let _forwardFallbackCalls = 0;

export function getForwardTelemetry(): {
  readonly totalDecisions: number;
  readonly fallbacks: number;
  readonly forwardSuccess: number;
  readonly fallbackRate: number;
} {
  const forwardSuccess = _forwardDecideCalls - _forwardFallbackCalls;
  const fallbackRate =
    _forwardDecideCalls === 0 ? 0 : _forwardFallbackCalls / _forwardDecideCalls;
  return {
    totalDecisions: _forwardDecideCalls,
    fallbacks: _forwardFallbackCalls,
    forwardSuccess,
    fallbackRate,
  };
}

export function resetForwardTelemetry(): void {
  _forwardDecideCalls = 0;
  _forwardFallbackCalls = 0;
}

// ── Decision type union ─────────────────────────────────────────
/**
 * The decision currently facing the agent. Mirrors `obs.gamePhase`
 * exactly — kept as a separate alias so candidate generators can
 * dispatch on the value without re-reading the observation.
 *
 * Note the `assassination` phase produces an `assassinate` *action* —
 * the phase name (assassination) is the decision context; the action
 * type is `assassinate`. We mirror the phase here.
 */
export type DecisionType =
  | 'team_select'
  | 'team_vote'
  | 'quest_vote'
  | 'assassination';

// ── Purpose vector (per role) ───────────────────────────────────
/**
 * Each role has a fixed set of purposes (goals). The vector represents
 * the *current* round's weight on each purpose after round-aware
 * interpolation.
 *
 * Sum invariant: weights sum to 1.0 ± epsilon for any (role, round)
 * combination.
 *
 * Naming:
 *   - threeBlueWins   — push three blue quest wins
 *   - threeRedWins    — push three red quest wins
 *   - hideMerlin      — protect merlin's identity (good side)
 *   - findMerlin      — locate merlin (assassin / morgana side)
 *   - mimicMerlin     — pose as merlin (morgana POV)
 *   - hidePercival    — protect percival's identity (percival POV)
 *   - hideFromMerlin  — stay invisible to merlin (mordred POV)
 *   - avoidFriendlyFire — avoid voting/picking own team to fail (oberon
 *                          POV — has no teammate awareness)
 *   - findGoodTeam    — pick a clean team without merlin info
 *   - dontOverPushRed — avoid being too anti-red (merlin doesn't expose self)
 *   - forceMerlinKill — push to assassination phase (assassin late game)
 */
export interface PurposeVector {
  readonly threeBlueWins: number;
  readonly threeRedWins: number;
  readonly hideMerlin: number;
  readonly findMerlin: number;
  readonly mimicMerlin: number;
  readonly hidePercival: number;
  readonly hideFromMerlin: number;
  readonly avoidFriendlyFire: number;
  readonly findGoodTeam: number;
  readonly dontOverPushRed: number;
  readonly forceMerlinKill: number;
}

/** All purpose keys — used for vector iteration and zero-init. */
const PURPOSE_KEYS = [
  'threeBlueWins',
  'threeRedWins',
  'hideMerlin',
  'findMerlin',
  'mimicMerlin',
  'hidePercival',
  'hideFromMerlin',
  'avoidFriendlyFire',
  'findGoodTeam',
  'dontOverPushRed',
  'forceMerlinKill',
] as const satisfies ReadonlyArray<keyof PurposeVector>;

/** Build an all-zero purpose vector. */
function zeroPurposeVector(): PurposeVector {
  return {
    threeBlueWins: 0,
    threeRedWins: 0,
    hideMerlin: 0,
    findMerlin: 0,
    mimicMerlin: 0,
    hidePercival: 0,
    hideFromMerlin: 0,
    avoidFriendlyFire: 0,
    findGoodTeam: 0,
    dontOverPushRed: 0,
    forceMerlinKill: 0,
  };
}

/** Writable purpose vector — internal use during construction only. */
type MutablePurposeVector = { -readonly [K in keyof PurposeVector]: number };

/** Normalise a partial vector so its weights sum to 1.0. */
function normalizePurpose(raw: Readonly<Partial<PurposeVector>>): PurposeVector {
  let total = 0;
  for (const k of PURPOSE_KEYS) total += raw[k] ?? 0;
  if (total <= 0) {
    // Degenerate fallback: uniform across all purposes.
    const u = 1 / PURPOSE_KEYS.length;
    const out: MutablePurposeVector = zeroMutable();
    for (const k of PURPOSE_KEYS) out[k] = u;
    return out;
  }
  const out: MutablePurposeVector = zeroMutable();
  for (const k of PURPOSE_KEYS) out[k] = (raw[k] ?? 0) / total;
  return out;
}

/** Build a mutable all-zero PurposeVector for in-place construction. */
function zeroMutable(): MutablePurposeVector {
  return {
    threeBlueWins: 0,
    threeRedWins: 0,
    hideMerlin: 0,
    findMerlin: 0,
    mimicMerlin: 0,
    hidePercival: 0,
    hideFromMerlin: 0,
    avoidFriendlyFire: 0,
    findGoodTeam: 0,
    dontOverPushRed: 0,
    forceMerlinKill: 0,
  };
}

// ── Round-aware interpolation ───────────────────────────────────
/**
 * Linear interpolation factor t ∈ [0, 1] across rounds 1..5.
 *   R1 → t = 0 (early game, disguise dominates)
 *   R5 → t = 1 (late game, achievement dominates)
 *
 * Edward 2026-04-29: 「R1 偽裝重 / R5 達成重 線性插值」.
 */
function roundT(round: number): number {
  // Clamp to [1, 5].
  const r = Math.max(1, Math.min(5, round));
  return (r - 1) / 4;
}

/**
 * Blend two purpose weights by `t`:
 *   final = early * (1 - t) + late * t
 */
function lerp(early: number, late: number, t: number): number {
  return early * (1 - t) + late * t;
}

// ── Per-role purpose tables ─────────────────────────────────────
/**
 * Build the purpose vector for a given role at a given round.
 *
 * Edward 2026-04-29 lock — base weights (these are the un-interpolated
 * "achievement" anchor weights at R5 t=1). The disguise-anchor weights
 * (R1 t=0) shift mass from achievement → disguise:
 *
 *   藍方 default loyal: 三藍 70% + 隱梅 30%
 *     R1: 三藍 50% + 隱梅 50%
 *     R5: 三藍 90% + 隱梅 10%
 *   梅林: 三藍 50% + 隱梅 40% + 不過度排紅 10%
 *     R1: 三藍 30% + 隱梅 60% + 不過度排紅 10%
 *     R5: 三藍 70% + 隱梅 20% + 不過度排紅 10%
 *   派西: 找梅 50% + 隱身派西 30% + 三藍 20%
 *     R1: 找梅 30% + 隱身派西 50% + 三藍 20%
 *     R5: 找梅 70% + 隱身派西 10% + 三藍 20%
 *   忠臣: 三藍 80% + 找好人 20%
 *     (round-invariant — no disguise component)
 *   刺客: 三紅 60% + 逼梅刺殺 40%
 *     R1: 三紅 80% + 逼梅刺殺 20%
 *     R5: 三紅 40% + 逼梅刺殺 60%   (push to assassination late)
 *   娜:   三紅 50% + 偽裝梅林 50%
 *     R1: 三紅 30% + 偽裝梅林 70%
 *     R5: 三紅 70% + 偽裝梅林 30%
 *   德:   三紅 80% + 隱身躲梅 20%
 *     R1: 三紅 60% + 隱身躲梅 40%
 *     R5: 三紅 100% + 隱身躲梅 0%
 *   奧:   三紅 90% + 不誤殺隊友 10% (round-invariant — solo evil)
 */
export function evaluatePurposes(
  role: Role,
  round: number,
): PurposeVector {
  const t = roundT(round);

  // Helper to build & normalise from partial spec.
  const v = (
    early: Readonly<Partial<PurposeVector>>,
    late: Readonly<Partial<PurposeVector>>,
  ): PurposeVector => {
    const blended: MutablePurposeVector = zeroMutable();
    for (const k of PURPOSE_KEYS) {
      blended[k] = lerp(early[k] ?? 0, late[k] ?? 0, t);
    }
    return normalizePurpose(blended);
  };

  switch (role) {
    case 'merlin':
      return v(
        { threeBlueWins: 0.30, hideMerlin: 0.60, dontOverPushRed: 0.10 },
        { threeBlueWins: 0.70, hideMerlin: 0.20, dontOverPushRed: 0.10 },
      );

    case 'percival':
      return v(
        { findMerlin: 0.30, hidePercival: 0.50, threeBlueWins: 0.20 },
        { findMerlin: 0.70, hidePercival: 0.10, threeBlueWins: 0.20 },
      );

    case 'loyal':
      return v(
        { threeBlueWins: 0.50, hideMerlin: 0.50 },
        { threeBlueWins: 0.90, hideMerlin: 0.10 },
      );

    case 'minion': {
      // Legacy substitute role — treat as plain loyal-evil with three-red focus.
      return v(
        { threeRedWins: 0.70, hideFromMerlin: 0.30 },
        { threeRedWins: 1.0, hideFromMerlin: 0.0 },
      );
    }

    case 'assassin':
      return v(
        { threeRedWins: 0.80, forceMerlinKill: 0.20 },
        { threeRedWins: 0.40, forceMerlinKill: 0.60 },
      );

    case 'morgana':
      // Edward 2026-05-11 verbatim:「不用刻意演 預設策略就是忠臣
      //   莫甘看不到奧 也分不出刺/莫德 怎麼演」.
      // mimicLoyal = act exactly like a loyal would (findGoodTeam dominates),
      // not mimicMerlin (which leaks the role to a clever Percival because the
      // morgana lacks the hidden-info needed to bluff merlin convincingly).
      // The advanced "演梅" play remains available for late rounds where the
      // game has degraded enough that the disguise matters less than tempo —
      // baseline weight stays small.
      return v(
        { threeRedWins: 0.20, findGoodTeam: 0.55, mimicMerlin: 0.15, hideFromMerlin: 0.10 },
        { threeRedWins: 0.70, findGoodTeam: 0.20, mimicMerlin: 0.10, hideFromMerlin: 0.00 },
      );

    case 'mordred':
      return v(
        { threeRedWins: 0.60, hideFromMerlin: 0.40 },
        { threeRedWins: 1.0, hideFromMerlin: 0.0 },
      );

    case 'oberon':
      // Round-invariant: solo evil, no coordination.
      return normalizePurpose({
        threeRedWins: 0.90,
        avoidFriendlyFire: 0.10,
      });

    default: {
      // Should not happen — Role union is exhaustive. Fallback uniform.
      const _exhaustive: never = role;
      void _exhaustive;
      const out: MutablePurposeVector = zeroMutable();
      for (const k of PURPOSE_KEYS) out[k] = 1 / PURPOSE_KEYS.length;
      return out;
    }
  }
}

// ── Candidate types ─────────────────────────────────────────────
/**
 * A single candidate action with metadata used by the scorer.
 *
 * `description` is for the reasoning trace; never load-bearing.
 */
export interface Candidate {
  readonly action: AgentAction;
  readonly description: string;
  /**
   * Pre-computed signals used by `scoreCandidate`. Computed once at
   * candidate-generation time so scoring stays O(1) per candidate.
   */
  readonly signals: CandidateSignals;
}

/**
 * Quantitative signals attached to a candidate. All ∈ [0, 1] when
 * applicable; exception is `expectedFails` which is an integer count.
 */
export interface CandidateSignals {
  /** Average pyramid suspicion of all players in this team / target. */
  readonly avgSuspicion: number;
  /** Maximum pyramid suspicion of any player in this team / target. */
  readonly maxSuspicion: number;
  /** Whether at least one privately-known evil is included. */
  readonly includesKnownEvil: boolean;
  /** Whether self is included (relevant for selectTeam). */
  readonly includesSelf: boolean;
  /** Whether the candidate breaks any of the 4 lake hard rules. */
  readonly violatesLakeRules: boolean;
  /** For team_select: number of teammates known by the agent to be evil. */
  readonly numKnownEvilOnTeam: number;
  /** For assassinate: predicted P(target = merlin) from ToM. */
  readonly merlinProbForTarget: number;
  /**
   * `teamPassRank` on (team_select / team_vote): where this team's chance of passing — fewer reds on it
   * than the round's fail cards — ranks among every legal team of the same size, 0 (worst) … 1 (best).
   * The scorer reads it in place of the average suspicion. Undefined when the switch is off.
   */
  readonly passRank?: number;
}

// ── Reasoning trace ─────────────────────────────────────────────
/**
 * Output of ForwardAgent.decide(obs) — the action + a structured
 * trace that PR3 will surface in the self-play log.
 *
 * Trace is the SOURCE OF TRUTH for the agent's reasoning (Q3=A from
 * PR1 lock). HeuristicAgent's per-action explanations are independent
 * — flipping the flag also flips which trace is canonical.
 */
export interface ReasoningTrace {
  readonly decisionType: DecisionType;
  readonly purposes: PurposeVector;
  readonly candidatesEvaluated: number;
  readonly chosen: Candidate;
  readonly chosenScore: number;
  readonly usedFallback: boolean;
  readonly fallbackReason?: string;
  /** Top-line rationale string for human-readable logs. */
  readonly summary: string;
}

export interface ForwardDecision {
  readonly action: AgentAction;
  readonly reasoningTrace: ReasoningTrace;
}

// ── ForwardAgent class ──────────────────────────────────────────
/**
 * ForwardAgent — wraps a baseline `HeuristicAgent` and adds the 5-step
 * forward reasoning pipeline.
 *
 * Construction: caller may inject a pre-built `HeuristicAgent` for
 * dependency injection in tests. Default behaviour constructs a fresh
 * baseline agent with the same `agentId`.
 *
 * Public API:
 *   - `decide(obs)`     — full pipeline, returns action + trace
 *   - `act(obs)`        — convenience wrapper compatible with AvalonAgent
 *   - `onGameStart(obs)` / `onGameEnd(obs, won)` — forwarded to baseline
 *
 * `agentType` reports `'heuristic'` for harness compatibility — forward
 * reasoning is a thinking-mode wrapper, not a new agent class.
 */
/** Fills of `need` seats from `pool` (cleanest first), combinations in order of their worst seat's rank; capped. */
function rankedFills39(pool: readonly string[], need: number, cap = 4000): string[][] {
  const out: string[][] = [];
  const rec = (start: number, acc: string[]): void => {
    if (out.length >= cap) return;
    if (acc.length === need) { out.push([...acc]); return; }
    for (let i = start; i < pool.length; i++) { acc.push(pool[i]); rec(i + 1, acc); acc.pop(); }
  };
  rec(0, []);
  return out.sort((a, b) => Math.max(...a.map((x) => pool.indexOf(x))) - Math.max(...b.map((x) => pool.indexOf(x))));
}

export class ForwardAgent implements AvalonAgent {
  readonly agentId: string;
  readonly agentType = 'heuristic' as const;

  /** Wrapped baseline agent. Used for fallback + onGameStart/End delegation. */
  private readonly baseline: HeuristicAgent;

  /**
   * Seats the last team selection hard-excluded from its candidate pool
   * (seat → severity: 1 inferred red, 2 wizard / known evil), after the
   * backfill restored any it needed. Read-only diagnostics for the
   * invariant harness (INV-Pe2, `invariants/`); never read by the agent.
   */
  private lastExclusions: ReadonlyMap<string, number> = new Map();

  /**
   * The belief switches of this agent's tuning (logic-first batch 1C,
   * `belief/BeliefOptions.ts`), passed to every pyramid / interpretation /
   * role-signal / team-reuse call so a legacy and a default agent in the
   * same process never share a belief setting.
   */
  private readonly belief: Readonly<BeliefOptions>;

  /**
   * The decision gates of this agent's tuning (logic-first batch 1D,
   * `LogicGates.ts`): S1-3 team gate and the S1-4 / S1-5 must-fail gate.
   * They bind good seats only.
   */
  private readonly gates: Readonly<GateOptions>;

  constructor(agentId: string, baseline?: HeuristicAgent) {
    this.agentId = agentId;
    this.baseline = baseline ?? new HeuristicAgent(agentId);
    this.belief = beliefOptionsFrom(this.baseline.tuning);
    this.gates = gateOptionsFrom(this.baseline.tuning);
  }

  onGameStart(obs: PlayerObservation): void {
    this.baseline.onGameStart(obs);
  }

  /** Hard exclusions of the last `team_select` (see `lastExclusions`). */
  lastTeamExclusions(): ReadonlyMap<string, number> {
    return this.lastExclusions;
  }

  onGameEnd(obs: PlayerObservation, won: boolean): void {
    this.baseline.onGameEnd(obs, won);
  }

  /**
   * AvalonAgent-compatible action accessor. Delegates to `decide(obs)`
   * and returns just the action — drops the trace. Use `decide(obs)`
   * when the caller wants the reasoning trace (PR3 wiring + tests).
   */
  act(obs: PlayerObservation): AgentAction {
    const d = this.decide(obs);
    this.last = d;
    // 共識層的投票、刺殺（consensusLayerRB；關著時回傳同一個物件）
    return consensusActRB(this.baseline.tuning, obs, d.action);
  }

  /** 解釋端用（決策不讀）：上一次 `act` 的決定和軌跡（`HeuristicAgent` 每個決定各開一個代理，見 `lastForward`）。 */
  last: ForwardDecision | null = null;

  /**
   * Run the full forward pipeline:
   *   1. interpret(obs)        → facts + per-other-player MindState
   *   2. evaluatePurposes(...) → role + round purpose vector
   *   3. generateCandidates    → list of feasible actions
   *   4. scoreCandidate        → score by purpose dot-product
   *   5. pickTop               → highest-scored action
   *
   * On any internal error → fallback to baseline.act(obs).
   */
  /**
   * 診斷（不影響決策）：上一次 `decide` 在鐵邏輯閘門之前的動作。explain.ts 重播「閘門關掉時會派什麼」用來說明理由；
   * 實際送出的動作一定經過閘門。
   */
  preIronAction: AgentAction | null = null;
  /** 2026-12-16 `merlinLoyalView`: the last Merlin loyal-view pick of this agent (explanations read it; null = the step did not run). */
  merlinLoyalViewLast: MerlinLoyalViewPick | null = null;
  /** 2026-12-16 `merlinLoyalBase`: the last Merlin loyal-view-foundation pick of this agent (explanations read it; null = the step did not run). */
  merlinLoyalBaseLast: MerlinBasePick | null = null;

  decide(obs: PlayerObservation): ForwardDecision {
    if (obs.seatTeam === undefined) obs = withSeatTeam(obs);
    const d = this.decide0(obs);
    // 第 1 局第 1 次提議的固定座位禁派組合（站長明文規則，見 `enforceR1P1Ban`；Issue #488）：所有角色，任何一條路徑挑出來的隊都要過。
    const unbanned = this.enforceR1P1Ban(obs, d.action);
    // 表壞認定規則（ObserverRules.ts；站長 2026-11-30「不論怎麼樣只要做了就會被當成紅方的 => 這種行動應該是所有角色都不會做」）：所有角色、
    // 非強制的提議與投票；已經被公開證明是紅的座位不管。最後一步，任何一條路徑挑出來的動作都要過。
    let a = (this.baseline.tuning.showBadRules ?? 0) > 0 ? enforceObserverRules(obs, unbanned) : unbanned;
    // 百科覆蓋缺口 3 `wcExposedWhiteWC`（wikicov/ExposedWhite.ts；站長 11/05「表壞就一直表壞」）：已曝光的紅方無限開白；硬約束（奧伯倫在藍方聽牌、
    // 紅方持湖者自己宣紅的人在隊上）照舊。關著：不變。
    let wcNote = '';
    if (a.type === 'team_vote' && !a.vote && exposedWhiteNowWC(this.baseline.tuning, obs)
      && !oberonMatchPointReject(this.baseline.tuning, obs) && !redVouchOnTeamReject(this.baseline.tuning, obs)) {
      a = { type: 'team_vote', vote: true };
      wcNote = 'exposed red: white on every proposal (wiki gap 3)';
    }
    // 百科覆蓋缺口 6 `wcDoubleTailWC`（wikicov/DoubleTail.ts；百科 W206-22）：洗尾的外白先看雙尾派。關著：不變。
    if (a.type === 'team_vote' && a.vote && obs.currentLeader !== obs.myPlayerId && doubleTailBlackWC(this.baseline.tuning, obs, a.vote)) {
      a = { type: 'team_vote', vote: false };
      wcNote = 'double tail: washing this tail hands next round to a more suspect tail (wiki gap 6)';
    }
    // 百科覆蓋缺口 9 `wcSourceReadWC`（wikicov/SourceRead.ts；百科 W12-21、W12-15）：刺客不刺只跟隨別人資訊的人。關著：不變。
    if (a.type === 'assassinate') {
      const src = sourceReadTargetWC(this.baseline.tuning, obs, a.targetId);
      if (src !== null && src !== a.targetId) {
        a = { type: 'assassinate', targetId: src };
        wcNote = 'assassin: the target only followed others; shoot the source (wiki gap 9)';
      }
    }
    // 鐵邏輯（IronGate.ts／IronRead.ts，站長 2026-12-05）：第三方讀自己的主觀視角也要成立。沒有開關（INV-IR-LOCK）。
    a = respondMerlinSwap(this.baseline.tuning, obs, a, () => this.loyalSeatTeam(obs));
    const preIron = a;
    a = enforceIronRules(obs, a);
    const ironChanged = a !== preIron;
    this.preIronAction = preIron;
    // Round 97 `entropyCore97` (Round97.ts): bit 4 = the recognised reds never put in more fail cards than the mission needs; bit 8 = the
    // per-term breakdown of votes / assassinations for the decision trace (does not change them). Off: unchanged.
    if ((this.baseline.tuning.entropyCore97 ?? 0) > 0) {
      if (a.type === 'quest_vote') {
        const card = entropyCard97(this.baseline.tuning, obs, a.vote);
        if (card !== a.vote) a = { type: 'quest_vote', vote: card };
      } else if (a.type === 'team_vote') {
        entropyVoteInfo97(this.baseline.tuning, obs, a.vote);
      } else if (a.type === 'assassinate' && ((this.baseline.tuning.entropyCore97 ?? 0) & 8) !== 0) {
        entropyAssassinInfo97(this.baseline.tuning, obs, worldLineReadout75(this.baseline.tuning, obs)?.merlin ?? null);
      }
    }
    const tag = ironChanged ? IRON_TRACE : wcNote ? wcNote : a.type === 'quest_vote' ? 'information core: no more fail cards than needed (round 97)'
      : a === unbanned && unbanned !== d.action ? R1P1_BAN_TRACE : '表壞認定規則（公開確定）';
    return a === d.action ? d : { ...d, action: a, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → ${tag}` } };
  }

  /**
   * 第 1 局第 1 次提議不派固定的「無腦組合」——所有角色、正式路徑的最後一步（Issue #488）。
   *
   * 這是**站長的明文規則**，不是 AI 之間的事先約定：Edward 2026-04-24（10 人局 123／150／234／678）、2026-05-06（5 人局 12／34／45／15；
   * 同日 16:09 校正「23 不算無腦組合, 因為這是五人局」）。規格與原話在 `HeuristicAgent.ts` 的 `R1_P1_BANNED_COMBOS_5P`／`_10P`。
   * 候選隊產生器本來就會濾掉這些組合，但後面改隊的步驟（梅林的「照忠臣的樣子派」）沒有再檢查，5 人局梅林當第一任隊長時會派出禁派組合
   * （其他角色實測 0）。這裡比照基準路徑 `HeuristicAgent.rewriteIfBannedR1P1Combo` 補在最後：隊長留在隊上，只換掉一個隊員。
   *
   * 換誰進來：藍方不把自己私下知道有問題的人（梅林看得到的紅、派西維爾的拇指）換進來（基準路徑 2026-05-06「v2 backlog #1」的既有決定），
   * 也不換成自己的確定層認定必敗／被支配的隊；紅方盡量維持隊上看得到的隊友人數。同分用座位代號的雜湊挑（固定、不用亂數、不照座位順序）。
   * 找不到這樣的換法只有一種情況：5 人局隊長能合法同隊的兩個人剛好都是他看得到的紅／拇指（約六分之一；例如梅林坐 1 家、紅方坐 3、4 家）。
   * 會走到這裡的只有梅林：派西維爾的候選隊本來就濾掉禁派組合，他在這一格派 13／14。
   * `rules488` 位元 32（預設開）：照派坐在同一個位置的忠臣會派的隊（13 或 14，帶一個看得到的紅），禁派組合就沒有例外——
   * 站長 2026-12-17「跟忠臣派的一樣」、2026-11-20「除非逼不得已…這時只能依據忠臣資訊去派拇指了」；其他角色坐在這裡都只派 13、14，
   * 留在 12、15 也等於告訴 3、4 家「1 家是梅林」。自我對打這一格藍方變弱（量測見 PR #671；機器刺客讀不出犯禁的人是梅林）。關著：維持原隊（12 或 15）。
   */
  private enforceR1P1Ban(obs: PlayerObservation, action: AgentAction): AgentAction {
    if (action.type !== 'team_select' || r1p1ComboOk(obs, action.teamIds)) return action;
    const me = obs.myPlayerId;
    const team = action.teamIds;
    const good = (obs.seatTeam ?? obs.myTeam) === 'good';
    const privateBar = new Set<string>(good ? [...obs.knownEvils, ...(obs.knownWizards ?? [])] : []);
    const mates = (t: readonly string[]): number => (good ? 0 : t.filter((id) => obs.knownEvils.includes(id)).length);
    const view = good && anyGate(this.gates) ? certaintyFor(obs) : null;
    let best: { team: string[]; rank: number; h: number } | null = null;
    for (const out of team) {
      if (out === me) continue;
      for (const inn of obs.allPlayerIds) {
        if (inn === me || team.includes(inn) || privateBar.has(inn)) continue;
        const trial = team.map((id) => (id === out ? inn : id));
        if (!r1p1ComboOk(obs, trial)) continue;
        if (view && teamGateBreach(obs, view, trial, obs.currentRound ?? 1, this.gates) !== null) continue;
        const rank = Math.abs(mates(trial) - mates(team));
        const h = fnv1a32(`${me}|r1p1ban|${trial.join(',')}`);
        if (!best || rank < best.rank || (rank === best.rank && h < best.h)) best = { team: trial, rank, h };
      }
    }
    if (best) return { type: 'team_select', teamIds: best.team };
    if (good && privateBar.size > 0 && ((this.baseline.tuning.rules488 ?? 0) & 32) !== 0) {
      const loyal = this.forecastTeam64(merlinSeatLoyalObs(obs));
      if (loyal && loyal.length === team.length && r1p1ComboOk(obs, loyal)) return { type: 'team_select', teamIds: loyal };
    }
    return action;
  }

  private decide0(obs: PlayerObservation): ForwardDecision {
    // Round 39: the deciding seat's own camp travels with every view built from this observation (`seatTeam`; set by HeuristicAgent.act too).
    if (obs.seatTeam === undefined) obs = withSeatTeam(obs);
    // `merlinLoyalBase`: each Merlin team decision starts without the previous one's pick (the post-steps read this decision's).
    if (obs.myRole === 'merlin' && obs.gamePhase === 'team_select') { this.merlinLoyalBaseLast = null; this.merlinAnswer = null; }
    // Round 39 `percivalCarry39` (BlueRound39Percival.ts): Percival's thumb plan for this team_select, drawn once and checked by every re-pick step.
    const plan39 = percivalThumbPlan39(this.baseline.tuning, obs);
    // Round 39 `loyalLakePair` (BlueRound39.ts): the seat another holder declared evil last round stays off this round's team.
    // Round 40 `loyalLakePair` bits 2 / 8: the holder of that declaration stays off proposals 1–3 too.
    const lakeBar0 = [lakePairBarred(this.baseline.tuning, obs), lakeHolderBarred40(this.baseline.tuning, obs)].filter((x): x is string => x !== null);
    // `goodProvenRedBar` (ProvenRed.ts; owner ruling 2026-11-16, Issue #17): a blue seat never sends a player its own certainty proves red
    // from lakes + missions — every round (R4 included) and every re-pick step (the bar is AND-ed into the leader's gates via `thumbOk39`).
    const proven = obs.gamePhase === 'team_select' ? provenRedBar(this.baseline.tuning, obs) : [];
    const lakeBar = [...new Set([...lakeBar0, ...proven])];
    // Each decide call carries its own plan / bar: a nested decide (a red seat's loyal view, Merlin's normal vote) never inherits
    // the outer call's, and the outer call gets its own back afterwards.
    const prevPlan = this.thumbPlan39;
    const prevBar = this.lakeBar39;
    this.thumbPlan39 = plan39;
    this.lakeBar39 = lakeBar;
    try {
      // Round 56 `goLike56` (Round56.ts; site owner 11/19「1-1~1-4 & 2-1~2-4 做的事情都跟 1-5 & 2-5 一樣」): an R1 / R2 proposal 1–4 is picked as
      // the fifth (forced) one would be on the same record; the team must still pass this decision's own gates and vote rules, else the usual pick.
      if (goLike56Applies(this.baseline.tuning, obs)) {
        const alt = this.decide(goLike56Obs(obs, ((this.baseline.tuning.goLike56 ?? 0) & 16) !== 0));
        if (alt.action.type === 'team_select' && this.repairGateOk39(obs, alt.action.teamIds)) {
          // 站長裁定 2026-12-02（#302 第 1 題、#303）：`infoValue92`、`exactCopy93` 真人桌也要開——照第 5 次派的那一次決策把這一次當成強制的，
          // 兩個開關在裡面碰不到，所以在這裡用真的這一次再看一次（同樣的關卡；關著時回傳同一個動作）。
          const allowed = (team: readonly string[]): boolean => this.repairGateOk39(obs, team)
            && !lakeBar.some((id) => team.includes(id)) && (!plan39 || percivalThumbPlanAllows(plan39, obs, team)) && r1p1ComboOk(obs, team);
          let act = respondStep(this.baseline.tuning, obs, alt.action, allowed, (gate) => infoTeam92(this.baseline.tuning, obs, alt.action, gate));
          if (act === alt.action && !respondOwnsCopy(this.baseline.tuning, obs)) act = exactCopyTeam93(this.baseline.tuning, obs, alt.action, allowed);
          let summary = act === alt.action ? `${alt.reasoningTrace.summary} → picked as if it goes (round 56)` : `${alt.reasoningTrace.summary} → picked as if it goes (round 56) → re-read on the real proposal (rounds 92/93)`;
          // Round 94 `r12Mix94`: the as-if-forced pick reads failCount 4, so the R1 1-2 / 1-3 choice is applied here with the real record.
          const mx = r12MixTeam94(this.baseline.tuning, obs, act, allowed);
          if (mx !== act) { act = mx; summary = `${summary} → a 1-2 choice drawn at the human rate (round 94)`; }
          // Round 95 `neiHeiConsistency95` (default off): not the in-team rejecter together with all the others of the team he rejected.
          const nc = neiHeiConsistencyTeam95(this.baseline.tuning, obs, act, allowed);
          if (nc !== act) { act = nc; summary = `${summary} → consistent with an in-team reject (round 95)`; }
          // Round 96 `ownViewRisk96` / `signal96` (default off): own-view risk-averse pick; a team that tells the next leader where I think the good are.
          const ov = ownViewRiskTeam96(this.baseline.tuning, obs, act, allowed);
          if (ov !== act) { act = ov; summary = `${summary} → own-view risk-averse pick (round 96)`; }
          const sg = signalTeam96(this.baseline.tuning, obs, act, allowed);
          if (sg !== act) { act = sg; summary = `${summary} → a team that shows the table where I think the good players are (round 96)`; }
          // Round 98 `r1ReuseRate49` here too (default off): on human tables the R2 proposal comes from this as-if-forced path, which skipped it.
          if (act.type === 'team_select' && (this.baseline.tuning.r1ReuseRate49 ?? 0) > 0) {
            const share = bayesRedShare39(obs, bayesOptionsOf39(this.baseline.tuning));
            const ids = act.teamIds;
            const outs = (): string[] => this.cleanestFirst39(obs.allPlayerIds.filter((id) => !ids.includes(id) && !lakeBar.includes(id) && !obs.knownEvils.includes(id)), share);
            const thin = r1ReuseThinTeam49(this.baseline.tuning, obs, ids, share, outs, allowed);
            if (thin) { act = { type: 'team_select', teamIds: thin }; summary = `${summary} → not the whole R1 team every time (round 49)`; }
          }
          // Round 97 `entropyCore97` bit 2 (Round97.ts, info/core97.ts): the information-theoretic objective picks among the allowed teams. Off: unchanged.
          const ec = entropyCoreTeam97(this.baseline.tuning, obs, act, allowed);
          if (ec !== act) { act = ec; summary = `${summary} → information core: lower risk / more information / clearer signal (round 97)`; }
          // 共識層 `consensusLayerRB`（consensus/ConsensusTeam.ts；預設關）：照五格決策鐵規則（鐵藍 → 偏藍 → 中立，不放偏紅、鐵紅）在同樣的關卡裡換隊。
          const cs = this.consensusTeam(obs, act, allowed);
          if (cs !== act) { summary = `${summary} → ${consensusSwapLabel(this.baseline.tuning, obs, act, cs)}`; act = cs; }
          // Round 98 `engineCopyGuard98` (default off): not exactly an earlier proposal of this round unless the alternatives are clearly riskier.
          const cg = engineCopyGuardTeam98(this.baseline.tuning, obs, act, allowed);
          if (cg !== act) { act = cg; summary = `${summary} → not a repeat of an earlier team this round (round 98)`; }
          return this.respondLast(obs, this.post56(obs, { ...alt, action: act, reasoningTrace: { ...alt.reasoningTrace, summary } }), allowed);
        }
      }
      return this.respondLast(obs, this.post56(obs, this.decideFlow(obs, plan39, lakeBar, proven)), (team) => this.repairGateOk39(obs, team)
        && !lakeBar.some((id) => team.includes(id)) && (!plan39 || percivalThumbPlanAllows(plan39, obs, team)) && r1p1ComboOk(obs, team));
    } finally {
      this.thumbPlan39 = prevPlan;
      this.lakeBar39 = prevBar;
    }
  }

  /**
   * `respondLead`（RespondLead.ts，#678）：第 1、2 局的最後一步。前面每一步一改隊就直接回傳，後面的檢查看不到它，所以在這裡用真的這一次提議
   * （不是照第 5 次派的那一份）再篩一次。換了隊之後共識層在同一個集合裡再看一次，
   * 也守同一個下限：不換成髒很多的隊，也不拿掉證明整隊都是好人的隊。
   */
  private respondLast(obs: PlayerObservation, d: ForwardDecision, gate: (team: readonly string[]) => boolean): ForwardDecision {
    if (d.action.type !== 'team_select' || !respondApplies(this.baseline.tuning, obs)) return d;
    // 後面的鐵邏輯閘門會換掉的隊，這裡就不挑（不然換完又不是回應上家的隊）。
    const iron = ironViewNow(obs);
    const allowed = (team: readonly string[]): boolean => gate(team) && ironTeamBreach(obs, team, iron).length === 0;
    const r = respondLeadTeam(this.baseline.tuning, obs, d.action, allowed);
    if (r.why === null) return d;
    let action = r.action;
    const set = r.set;
    const from = d.action.teamIds;
    if (set && action.type === 'team_select' && !set.proven(action.teamIds)) {
      const pref = set.pref(action.teamIds);
      const ok = (team: readonly string[]): boolean => allowed(team) && set.ok(team) && !set.low(team) && !set.dup(team) && set.pref(team) >= pref && respondKeeps(obs, from, team);
      const cs = consensusTeamRB(this.baseline.tuning, obs, action, ok);
      if (cs.type === 'team_select' && ok(cs.teamIds)) action = cs;
    }
    if (action.type === 'team_select') markRespondTeam(action.teamIds);
    return { ...d, action, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → answers the leaders before him: ${r.why} (respondLead)` } };
  }

  /** 梅林這一次：坐在他位置的忠臣為什麼不派這一隊（null = 沒有在篩）。地基問過一次，後面的共識層用同一份。 */
  private merlinAnswer: ((team: readonly string[]) => string | null) | null = null;
  /** 共識層換隊；梅林現在的隊是忠臣回應得出來的，就只換成一樣回應得出來的，換不到就留著。 */
  private consensusTeam(obs: PlayerObservation, action: AgentAction, allowed: (team: readonly string[]) => boolean): AgentAction {
    const why = this.merlinAnswer;
    const loyalTeam = this.merlinLoyalTeamNow(obs);
    if (obs.myRole !== 'merlin' || !why || action.type !== 'team_select' || why(action.teamIds) !== null) return consensusTeamRB(this.baseline.tuning, obs, action, allowed, loyalTeam);
    const cs = consensusTeamRB(this.baseline.tuning, obs, action, (team) => allowed(team) && why(team) === null, loyalTeam);
    return cs.type === 'team_select' && why(cs.teamIds) === null ? cs : action;
  }

  /** `merlinLoyalBase` 3a: this Merlin team is the doomed-proposal thumb the foundation sent from the loyal set (the seen-red re-picks leave it). */
  private merlinBaseThumbKept(obs: PlayerObservation, action: AgentAction): boolean {
    const mb = this.merlinLoyalBaseLast;
    if (obs.myRole !== 'merlin' || action.type !== 'team_select' || !mb || mb.mode !== 'doomedThumb') return false;
    return [...mb.team].sort().join(',') === [...action.teamIds].sort().join(',');
  }

  /**
   * The loyal's team Merlin sends this decision (`merlinLoyalBase`: the whole loyal pipeline of his seat, `exactPick53` included), where that
   * pipeline may put a seat ahead of the public record on the team: wherever `exactPick53` applies to that loyal (3 by default; the script-only
   * modes 1 and 2 too). null = not this case (always with `exactPick53=0`).
   */
  private merlinLoyalTeamNow(obs: PlayerObservation): readonly string[] | null {
    const mb = this.merlinLoyalBaseLast;
    if (obs.myRole !== 'merlin' || !mb || !(mb.isLoyalPick || mb.loyalBefore)) return null;
    return exactPick53Applies(this.baseline.tuning, merlinSeatLoyalObs(obs), { type: 'team_select', teamIds: [...mb.team] }) ? mb.team : null;
  }

  /** The team a loyal in Merlin's seat would send (`keepProvenTeam`; explain.ts replays the same call). */
  loyalSeatTeam(obs: PlayerObservation): string[] | null {
    return this.forecastTeam64(merlinSeatLoyalObs(obs));
  }

  /**
   * Round 64 G4 (`Round64.ts`): the team the bot's own loyal policy would send from `view` (another seat, public record only) —
   * a fresh agent so this agent's per-decision state is untouched, under its own seeded random so this decision's draws do not move.
   */
  private forecastTeam64(view: PlayerObservation, tuning: Readonly<AgentTuning> = this.baseline.tuning): string[] | null {
    const original = Math.random;
    let s = 0x9e3779b9;
    for (const ch of `${view.myPlayerId}|${view.currentRound}|${view.failCount}|${view.voteHistory.length}|forecast64`) s = Math.imul(s ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    Math.random = (): number => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    try {
      const agent = new HeuristicAgent(view.myPlayerId, undefined, undefined, tuning);
      agent.onGameStart(view);
      const a = agent.act(view);
      return a.type === 'team_select' ? a.teamIds : null;
    } catch {
      return null;
    } finally {
      Math.random = original;
    }
  }

  /**
   * Round 56 `missionJoint56` (Round56.ts): a loyal / Percival team whose missions-only P(clean) is under κ × the best is replaced by the cleanest
   * (full posterior) team among those within κ of the best — gates, own vote rules, the thumb plan and the lake / proven-red bar still bind.
   */
  private post56(obs: PlayerObservation, d: ForwardDecision): ForwardDecision {
    // Round 85 `failTest85` (Round85.ts; site owner 11/26「模擬瓦的非尾派忠臣/派西維爾也應該要找前一局開紅的」): a non-tail loyal / Percival proposal after a
    // failed mission that holds none of that team's players is replaced by the cleanest team testing part of it, when within λ (off: unchanged).
    // Here (not in decideFlow) so the R2 pick of `goLike56` (human tables: picked as if it goes) is covered as well.
    if (d.action.type === 'team_select' && failTest85Applies(this.baseline.tuning, obs)) {
      const test = failTest85Team(this.baseline.tuning, obs, d.action.teamIds, (team) => this.repairGateOk39(obs, team));
      if (test) d = { ...d, action: { type: 'team_select', teamIds: test }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → tests part of the team that just failed (round 85)` } };
    }
    if (d.action.type !== 'team_select' || !missionJoint56Applies(this.baseline.tuning, obs)) return d;
    const team = missionJoint56Team(this.baseline.tuning, obs, d.action.teamIds, (t) => this.repairGateOk39(obs, t));
    if (!team) return d;
    return { ...d, action: { type: 'team_select', teamIds: team }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → missions read together (round 56)` } };
  }

  private decideFlow(obs: PlayerObservation, plan39: PercivalThumbPlan39 | null, lakeBar: readonly string[], proven: readonly string[]): ForwardDecision {
    {
      const d0 = this.decideMain(obs);
      if (d0.action.type !== 'team_select') return d0;
      // Round 91 `saveTime91` bit 2 (Realism91.ts; site owner 11/30「他們目前還沒有 省時間 的概念」): a red leader with a publicly certainly-passing
      // team holding itself (R4 after an A1-clean R3: that team + itself) sends it — humans 93%, the bot 22% (off: unchanged).
      {
        const red91 = saveTimeRedLead91(this.baseline.tuning, obs, d0.action);
        if (red91 !== d0.action) return { ...d0, action: red91, reasoningTrace: { ...d0.reasoningTrace, summary: `${d0.reasoningTrace.summary} → a team that cannot fail (save time; round 91)` } };
      }
      // Round 43 `loyalFresh43` (BlueRound43.ts; wiki B27 / B19 / B7): an R1–R2 talk proposal of a loyal / Percival carries at least one player
      // no earlier proposal has held (and the leader's own posterior does not read as red) — the blue proposals stop moving together, Merlin is covered.
      const fresh43 = loyalFresh43Team(this.baseline.tuning, obs, d0.action, (team) => this.repairGateOk39(obs, team));
      const d = fresh43 === d0.action ? d0 : { ...d0, action: fresh43, reasoningTrace: { ...d0.reasoningTrace, summary: `${d0.reasoningTrace.summary} → a player no earlier proposal held (round 43)` } };
      if (d.action.type !== 'team_select') return d;
      // Round 49 `r1ReuseRate49` (BlueRound49.ts): after an R1 success, an R2 blue proposal keeps the whole R1 team only at the human rate.
      if ((this.baseline.tuning.r1ReuseRate49 ?? 0) > 0) {
        const share = bayesRedShare39(obs, bayesOptionsOf39(this.baseline.tuning));
        const ids = d.action.teamIds;
        const outs = (): string[] => this.cleanestFirst39(obs.allPlayerIds.filter((id) => !ids.includes(id) && !lakeBar.includes(id) && !obs.knownEvils.includes(id)), share);
        const thin = r1ReuseThinTeam49(this.baseline.tuning, obs, ids, share, outs, (team) => this.repairGateOk39(obs, team));
        if (thin) return { ...d, action: { type: 'team_select', teamIds: thin }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → not the whole R1 team every time (round 49)` } };
      }
      // Round 54 `failedReuse54` (Round54.ts): a successful team that sat whole on a later failed mission is not re-proposed whole every time —
      // its member the leader's posterior holds most red makes way for the cleanest outsider (human loyals keep it 32% at R3, the bot 78%).
      if ((this.baseline.tuning.failedReuse54 ?? 0) > 0) {
        const share = bayesRedShare39(obs, bayesOptionsOf39(this.baseline.tuning));
        const ids = d.action.teamIds;
        const outs = (): string[] => this.cleanestFirst39(obs.allPlayerIds.filter((id) => !ids.includes(id) && !lakeBar.includes(id) && !obs.knownEvils.includes(id)), share);
        const broken = failedReuseBreakTeam54(this.baseline.tuning, obs, ids, share, outs, (team) => this.repairGateOk39(obs, team));
        if (broken) return { ...d, action: { type: 'team_select', teamIds: broken }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → the successful team that failed whole is not re-proposed whole (round 54)` } };
      }
      // Round 85 `r1Split85` (Round85.ts; player report 11/26「0家三加一 任務失敗後 所有人還是會直接無腦繼續第一局三加一」): after a failed mission that held
      // the whole successful R1 team, a loyal / Percival leader passes the R1 team + 1 over for the cleanest team without the whole R1 team when that
      // one is within λ of it (off: the pipeline's team).
      if (r1Split85Applies(this.baseline.tuning, obs)) {
        const split = r1Split85Team(this.baseline.tuning, obs, d.action.teamIds, (team) => this.repairGateOk39(obs, team));
        if (split) return { ...d, action: { type: 'team_select', teamIds: split }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → not the R1 team + 1 again after it failed (round 85)` } };
      }
      // Round 91 `lookahead91` (Round91.ts; roadmap Phase D, Issue #215): 1–2 ply depth-limited lookahead on n-5/n-4 & match-point team selection.
      if (d.action.type === 'team_select') {
        const laTeam = lookahead91Team(
          this.baseline.tuning,
          obs,
          d.action,
          (team) => this.repairGateOk39(obs, team)
            && !lakeBar.some((id) => team.includes(id))
            && (!plan39 || percivalThumbPlanAllows(plan39, obs, team)),
        );
        if (laTeam !== d.action) {
          return { ...d, action: laTeam, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → depth-limited lookahead team (round 91)` } };
        }
      }
      // Round 91 `ironBite91` / `branch91` (Realism91.ts; site owner 11/30「可以鐵咬 但要考慮鐵咬派錯 跟 不鐵咬派錯 哪個可能性高」「輪到下家後 當下的最佳策略
      // 應該是會選擇嘗試另一邊」): among the teams nearly as clean as the pipeline's, a loyal / Percival leader tests a seat everyone keeps leaving out,
      // or the side of the table this round's proposals have not tried (fixed hash tie-break; off: unchanged).
      if (d.action.type === 'team_select') {
        const allowed238 = (team: readonly string[]): boolean => this.repairGateOk39(obs, team)
          && !lakeBar.some((id) => team.includes(id)) && (!plan39 || percivalThumbPlanAllows(plan39, obs, team));
        const nt = nearTieTeam91(this.baseline.tuning, obs, d.action, allowed238);
        if (nt !== d.action) return { ...d, action: nt, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → a nearly-as-clean team that tests the other side (round 91)` } };
        // Issue #238 實驗（全部預設 0 關閉）：AI-04 雙藍 R3 省時照派 → AI-02 防無腦 3+1 → AI-03 拆車意圖明確化。
        const a04 = ai04TwoBlueR3Team(this.baseline.tuning, obs, d.action, allowed238);
        if (a04 !== d.action) return { ...d, action: a04, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → double-blue R3 reuse R2 team (issue238 AI-04)` } };
        const a02 = ai02SplitR1AnchorTeam(this.baseline.tuning, obs, d.action, allowed238);
        if (a02 !== d.action) return { ...d, action: a02, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → split crowded/failed R1 3+1 anchor (issue238 AI-02)` } };
        const a03 = ai03ClarifySplitTeam(this.baseline.tuning, obs, d.action, allowed238);
        if (a03 !== d.action) return { ...d, action: a03, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → multi-seat split to clarify intent (issue238 AI-03)` } };
      }
      // Round 92 `infoValue92` / `infoCont92` / `branch92` (Round92.ts; site owner 12/01「開紅有時候是換取資訊 目前AI騎士 做的都只是把機率最大化」):
      // an R1–R2 loyal / Percival leader scores teams by P(clean) + λ·expected information of the mission result + μ·continuation, and at branch
      // points leans to polarizing / smoothing teams (off: unchanged). The same gates as above.
      if (d.action.type === 'team_select') {
        // 站長裁定 2026-12-02 開成預設時補上：第 1 局第 1 次提議的固定座位組合禁令（Edward 2026-04-24／05-06「無腦組合」）也要守。
        const picked = d.action;
        const it = respondStep(this.baseline.tuning, obs, picked, (team) => this.repairGateOk39(obs, team)
          && !lakeBar.some((id) => team.includes(id)) && (!plan39 || percivalThumbPlanAllows(plan39, obs, team)) && r1p1ComboOk(obs, team),
        (gate) => infoTeam92(this.baseline.tuning, obs, picked, gate));
        if (it !== d.action) return { ...d, action: it, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → a team chosen for what its result will tell (round 92)` } };
      }
      // Round 93 `ironBite93` / `redSpread93` (Round93.ts; practice feedback 12/2「鐵咬 機器人當成很正常」「紅方大家想的都一樣」): a team that keeps all but one
      // of a one-fail team is kept only at the strong-human rate (in-team / out-of-team apart), and a red leader whose team nearly repeats an earlier
      // proposal of the round spreads to a plausible team the round has not tried (off: unchanged). The same gates as above.
      if (d.action.type === 'team_select') {
        const allowed93 = (team: readonly string[]): boolean => this.repairGateOk39(obs, team)
          && !lakeBar.some((id) => team.includes(id)) && (!plan39 || percivalThumbPlanAllows(plan39, obs, team));
        const ib = ironBiteTeam93(this.baseline.tuning, obs, d.action, allowed93);
        if (ib !== d.action) return { ...d, action: ib, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → not biting just one of the team that failed (round 93)` } };
        // 2026-12-16 `merlinLoyalBase` 3a: a doomed-proposal thumb Merlin sent from the loyal set (11/20) is the loyal view's team — the re-picks
        // below ban the reds he sees and would strip it, so they skip it (the loyal pipeline that drew the team already ran them).
        const keepThumb = this.merlinBaseThumbKept(obs, d.action);
        const xc = keepThumb || respondOwnsCopy(this.baseline.tuning, obs) ? d.action : exactCopyTeam93(this.baseline.tuning, obs, d.action, allowed93);
        if (xc !== d.action) return { ...d, action: xc, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → not a pure copy of the last team; respect first (round 93)` } };
        const rs = redSpreadTeam93(this.baseline.tuning, obs, d.action, allowed93);
        if (rs !== d.action) return { ...d, action: rs, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → a red leader spreads from the round's earlier teams (round 93)` } };
        // Round 94 `redBreak94` (Round94.ts; practice feedback 12/2「至少要有一個紅拆出去」): once a teammate has
        // ridden the publicly clean core this round, this red leader breaks away with one partner (off: unchanged).
        const rb = redBreakTeam94(this.baseline.tuning, obs, d.action);
        if (rb !== d.action) return { ...d, action: rb, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → a red breaks away from the clean core with a partner (round 94)` } };
        const mx = keepThumb ? d.action : r12MixTeam94(this.baseline.tuning, obs, d.action, allowed93);
        if (mx !== d.action) return { ...d, action: mx, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → a 1-2 choice drawn at the human rate for this role and private information (round 94)` } };
        // Round 95 `neiHeiConsistency95` (Round95.ts; practice feedback 12/2「不吃我資訊就別派我」): a loyal / Percival leader does not send the seat that
        // rejected a team it was on together with all the others of that team (believe him: drop them; doubt him: drop him). Off: unchanged.
        const nc = neiHeiConsistencyTeam95(this.baseline.tuning, obs, d.action, allowed93);
        if (nc !== d.action) return { ...d, action: nc, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → consistent with an in-team reject (round 95)` } };
        // Round 96 `ownViewRisk96` (Round96.ts; site owner 12/03「以什麼樣的組合 選到紅方機率最低」): a loyal / Percival leader re-picks among the teams nearly
        // as clean (own view) by the fewest expected reds / the cleanest after halving the soft evidence / the table consensus (a herding control).
        // `signal96`: among nearly-as-clean teams, the one after which the next leader's public read of who is red is closest to mine. Off: unchanged.
        const ov = ownViewRiskTeam96(this.baseline.tuning, obs, d.action, allowed93);
        if (ov !== d.action) return { ...d, action: ov, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → own-view risk-averse pick (round 96)` } };
        const sg = signalTeam96(this.baseline.tuning, obs, d.action, allowed93);
        if (sg !== d.action) return { ...d, action: sg, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → a team that shows the table where I think the good players are (round 96)` } };
        // Round 97 `entropyCore97` bit 2 (Round97.ts; site owner 12/03「以資訊理論／熵為核心」): U = −risk + α·EIG + αv·vote EIG + β·signal − ρ·cascade
        // robustness − γ·Merlin leak, weights fitted on strong humans' choices, among the same allowed teams. Off: unchanged.
        const ec = entropyCoreTeam97(this.baseline.tuning, obs, d.action, allowed93);
        if (ec !== d.action) return { ...d, action: ec, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → information core: lower risk / more information / clearer signal (round 97)` } };
        // 共識層 `consensusLayerRB`（consensus/ConsensusTeam.ts；預設關）：同上。
        const cs = this.consensusTeam(obs, d.action, allowed93);
        if (cs !== d.action) return { ...d, action: cs, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → ${consensusSwapLabel(this.baseline.tuning, obs, d.action, cs)}` } };
        // Round 98 `engineCopyGuard98` (Round98.ts; practice 12/03: the engine itself re-proposes an earlier team of the round): a blue leader's
        // non-forced team that repeats an earlier proposal of this round → the cleanest unused team within δ of it (off: unchanged).
        const cg = keepThumb ? d.action : engineCopyGuardTeam98(this.baseline.tuning, obs, d.action, allowed93);
        if (cg !== d.action) return { ...d, action: cg, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → not a repeat of an earlier team this round (round 98)` } };
      }
      if (proven.length > 0) provenRedStats.teams++;
      if (lakeBar.some((id) => d.action.type === 'team_select' && d.action.teamIds.includes(id))) {
        const hasProven = d.action.teamIds.some((id) => proven.includes(id));
        if (hasProven) provenRedStats.fired++;
        const kept = d.action.teamIds.filter((id) => !lakeBar.includes(id));
        const need = d.action.teamIds.length - kept.length;
        const share = bayesRedShare39(obs, bayesOptionsOf39(this.baseline.tuning));
        const pool = this.cleanestFirst39(obs.allPlayerIds.filter((id) => !kept.includes(id) && !lakeBar.includes(id) && !obs.knownEvils.includes(id)), share);
        // The cleanest fills first (one seat: in order; two seats: pairs in order of the worse seat's rank; more: combinations in rank order).
        const fills: string[][] = need === 1 ? pool.map((x) => [x]) : need === 2 ? pool.flatMap((y, j) => pool.slice(0, j).map((x) => [x, y])) : rankedFills39(pool, need);
        const label = hasProven ? 'not a player proven red by lake + missions (owner ruling 11/16)' : 'not the lake pair barred this round (rounds 39–40)';
        for (const fill of fills) {
          const team = [...kept, ...fill];
          if (!this.repairGateOk39(obs, team)) continue;
          return { ...d, action: { type: 'team_select', teamIds: team }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → ${label}` } };
        }
        // A proven red stays off even when the leader's own vote rules reject every repaired team: the must-fail / dominated gates still bind.
        if (hasProven) {
          for (const fill of fills) {
            const team = [...kept, ...fill];
            if (!this.thumbOk39(obs, team)) continue;
            if (anyGate(this.gates) && teamGateBreach(obs, certaintyFor(obs), team, obs.currentRound ?? 1, this.gates) !== null) continue;
            return { ...d, action: { type: 'team_select', teamIds: team }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → ${label}` } };
          }
          // Too few candidates (rare): the existing choice, counted.
          provenRedStats.fallback++;
        }
        return d;
      }
      if (!plan39 || percivalThumbPlanAllows(plan39, obs, d.action.teamIds)) return d;
      const fixed = this.repairThumbTeam39(obs, plan39, d.action.teamIds);
      if (fixed === null) return d;
      return { ...d, action: { type: 'team_select', teamIds: fixed }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → percival thumb plan (round 39)` } };
    }
  }

  /**
   * Round 39 repair steps (`loyalLakePair`, `percivalCarry39` 1/2): the leader's gates on a repaired team — must-fail / dominated
   * (`LogicGates.ts`), the leader's own vote rules, and the plan / bar itself. A repair that fails them is not sent.
   */
  private repairGateOk39(obs: PlayerObservation, team: readonly string[]): boolean {
    if (!this.thumbOk39(obs, team)) return false;
    if (anyGate(this.gates) && teamGateBreach(obs, certaintyFor(obs), team, obs.currentRound ?? 1, this.gates) !== null) return false;
    return !ownVoteRejects(this.baseline.tuning, obs, team);
  }

  /** Seats from the cleanest of the leader's own posterior; equal shares in a random order (never seat order: 11/10 ruling). */
  private cleanestFirst39(pool: readonly string[], share: ReadonlyMap<string, number>): string[] {
    const key = new Map(pool.map((id) => [id, Math.random()] as const));
    return [...pool].sort((x, y) => (share.get(x) ?? 0.5) - (share.get(y) ?? 0.5) || key.get(x)! - key.get(y)!);
  }

  /** Rounds 39–40 `loyalLakePair`: the seats barred from the team_select being decided (empty otherwise). */
  private lakeBar39: readonly string[] = [];

  /** Round 39 `percivalCarry39`: the thumb plan of the team_select being decided (null otherwise). */
  private thumbPlan39: PercivalThumbPlan39 | null = null;

  /** The thumb plan test, AND-ed into the leader's gates so no re-pick step can bring a barred thumb back. */
  private thumbOk39(obs: PlayerObservation, team: readonly string[]): boolean {
    if (this.lakeBar39.some((id) => team.includes(id))) return false;
    return percivalThumbPlanAllows(this.thumbPlan39, obs, team);
  }

  /**
   * A team that keeps the plan: drop the barred / doubled thumb(s), fill with the cleanest allowed seats of Percival's own posterior
   * (equal shares in a random order). The repaired team must pass the leader's gates; null when no such team is found.
   */
  private repairThumbTeam39(obs: PlayerObservation, plan: PercivalThumbPlan39, team: readonly string[]): string[] | null {
    const share = bayesRedShare39(obs, bayesOptionsOf39(this.baseline.tuning));
    const [a, b] = plan.read.thumbs;
    const drop = new Set(plan.barred);
    if (team.includes(a) && team.includes(b)) drop.add(plan.read.unfav ?? b);
    const kept = team.filter((id) => !drop.has(id));
    const pool = this.cleanestFirst39(obs.allPlayerIds.filter((id) => !kept.includes(id) && !plan.barred.has(id)
      && !(id === a && kept.includes(b)) && !(id === b && kept.includes(a))), share);
    const out = [...kept];
    for (const id of pool) {
      if (out.length >= team.length) break;
      if ((id === a && out.includes(b)) || (id === b && out.includes(a))) continue;
      out.push(id);
    }
    return out.length === team.length && this.repairGateOk39(obs, out) ? out : null;
  }

  private decideMain(obs: PlayerObservation): ForwardDecision {
    const d = this.decideMain0(obs);
    // Round 91 `saveTime91` bits 1 / 4 (Realism91.ts; site owner 11/30「他們目前還沒有 省時間 的概念」): a team that certainly passes (blue: own certainty
    // layer, A1 included; red: the public one) is approved — a reject only spends proposals (off: unchanged).
    if (d.action.type === 'team_vote' && !d.action.vote && (this.baseline.tuning.saveTime91 ?? 0) > 0) {
      const v = saveTimeVote91(this.baseline.tuning, obs, false, () => goodVoteGate(obs, this.gates) === null);
      if (v) return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'this team cannot fail: approve (save time; round 91)');
    }
    if (d.action.type === 'team_vote' && !d.action.vote && ((this.baseline.tuning.issue238Ai04 ?? 0) & 1) !== 0) {
      const v = ai04TwoBlueR3Vote(this.baseline.tuning, obs, false, () => goodVoteGate(obs, this.gates) === null);
      if (v) return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'double-blue R3: approve reused R2 team (issue238 AI-04)');
    }
    return d;
  }

  private decideMain0(obs: PlayerObservation): ForwardDecision {
    const d0 = this.decideBase(obs);
    // Round 37 `loyalSetPick` (BlueRound37.ts; Edward 2026-11-10): a loyal / Percival leader picks among the reasonable teams of his own
    // view (near the cleanest, tighter the likelier the proposal goes on mission), not the single best one. Gates and own vote rules bind.
    const d = ((): ForwardDecision => {
      if (d0.action.type !== 'team_select' || !((this.baseline.tuning.loyalSetPick ?? 0) > 0)) return d0;
      const t = this.baseline.tuning;
      const ok = (team: readonly string[]): boolean => (!anyGate(this.gates) || teamGateBreach(obs, certaintyFor(obs), team, obs.currentRound ?? 1, this.gates) === null)
        && !ownVoteRejects(t, obs, team) && this.thumbOk39(obs, team);
      const picked = loyalSetPickTeam(t, obs, d0.action, ok);
      return picked === d0.action ? d0 : { ...d0, action: picked, reasoningTrace: { ...d0.reasoningTrace, summary: `${d0.reasoningTrace.summary} → one of the reasonable teams of my own view` } };
    })();
    // Round 27 (red; RedRound27.ts) — the vote after the pipeline: `redMatchPointApprove=3` (Mordred: white at red's match point
    // only when the white may decide) and `redHumanVote` (the strong-human red rate of the cell; a flip against red's interest only
    // when this vote cannot decide). The hard constraints keep their vote (own proposal, Oberon at blue's match point, red lake word).
    if (obs.gamePhase === 'team_vote' && obs.myTeam === 'evil' && d.action.type === 'team_vote') {
      const t = this.baseline.tuning;
      if (!d.action.vote && redMatchPointDecisiveApprove(t, obs)) {
        return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'red match point: my white may decide');
      }
      if ((t.redHumanVote ?? 0) > 0 && !leaderSelfApproveReason(t, obs) && !oberonMatchPointReject(t, obs)
        && !redVouchOnTeamReject(t, obs) && !redMatchPointApprove(t, obs)) {
        const v = redHumanVoteFlip(t, obs, d.action.vote);
        if (v !== d.action.vote) return this.ruleDecision(obs, { type: 'team_vote', vote: v }, `red human vote (strong-red rate: ${v ? 'approve' : 'reject'})`);
      }
      // Round 51 `leaderOppVoteRed51` (Round51.ts): R3+, on the team, I lead later this round — at the human rate the red inner-blacks too.
      // The hard constraints keep their vote (own proposal, red match point, Mordred alone on the team, Oberon, red lake word).
      if (d.action.vote && leaderOppRed51(t, obs) && !leaderSelfApproveReason(t, obs) && !redMatchPointApprove(t, obs)
        && !mordredSoloApproveVote(t, obs) && !redMatchPointDecisiveApprove(t, obs)) {
        return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'red: I lead later this round (inner black; round 51)');
      }
    }
    // Round 87 `merlinInnerBlackShield87` (Round87.ts; Gemini handoff v2 item 1): Merlin on the team, about to reject — when the public loyal view
    // of his seat holds the team clean enough and his seen reds cannot lose it on the spot, he approves as that view would. Off: never evaluated.
    if (obs.gamePhase === 'team_vote' && obs.myRole === 'merlin' && d.action.type === 'team_vote' && !d.action.vote
      && (this.baseline.tuning.merlinInnerBlackShield87 ?? 0) > 0) {
      const s87 = shield87Decide(this.baseline.tuning, obs, d.action.vote, () => goodVoteGate(loyalViewOf(obs), this.gates) === null
        && goodVoteGate(obs, { ...this.gates, mustFail: false }) === null);
      if (s87?.approve) return this.ruleDecision(obs, { type: 'team_vote', vote: true }, `merlin on the team: the public view holds it clean enough (${s87.p.toFixed(2)}; round 87)`);
    }
    // RSI red-blue `poolNeiHeiRB` (RsiRedBlue.ts; owner 12/03: a red-match-point inner black only Merlin makes locks Merlin): a loyal / Percival
    // on the team at red's match point, about to approve, whose own posterior P(clean) is below θ inner-blacks too (pooling). Off: never evaluated.
    if (d.action.type === 'team_vote' && d.action.vote && (this.baseline.tuning.poolNeiHeiRB ?? 0) > 0
      && poolNeiHeiFlip(this.baseline.tuning, obs, d.action.vote)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'red match point: I am not sure this team is clean (inner black; RSI red-blue pooling)');
    }
    // RSI red-blue `loyalMimicMerlinRB` (RsiRedBlue.ts; owner 12/03: loyals pool with Merlin's signals): a loyal / Percival about to approve
    // a team holding one of his top suspects black-balls it at a rate, as Merlin would. Approve → reject only. Off: never evaluated.
    if (d.action.type === 'team_vote' && d.action.vote && (this.baseline.tuning.loyalMimicMerlinRB ?? 0) > 0
      && loyalMimicMerlinFlip(this.baseline.tuning, obs, d.action.vote)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'a seat I suspect most is on this team (Merlin-like black ball; RSI red-blue pooling)');
    }
    // RSI red-blue `spreadLeadRB` (RsiRedBlue.ts; owner 12/03「外灑」= a leader proposes a team without himself, both sides, low rate). Observer
    // rules bind every role; a blue leader also passes the gates, his own vote rules and the thumb check (as loyalSetPick). Off: never evaluated.
    if (d.action.type === 'team_select' && (this.baseline.tuning.spreadLeadRB ?? 0) > 0) {
      const t = this.baseline.tuning;
      const good = obs.myTeam === 'good';
      const ok = (team: readonly string[]): boolean => observerTeamBreach(obs, team) === null && (!good || ((!anyGate(this.gates)
        || teamGateBreach(obs, certaintyFor(obs), team, obs.currentRound ?? 1, this.gates) === null) && !ownVoteRejects(t, obs, team) && this.thumbOk39(obs, team)));
      const sp = spreadLeadTeam(t, obs, d.action.teamIds, ok);
      if (sp) return { ...d, action: { type: 'team_select', teamIds: sp }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → a team without me (外灑; RSI red-blue pooling)` } };
    }
    // 百科覆蓋缺口 2 `wcRbrR4WC`（wikicov/RbrR4.ts；百科 W207-4）：紅藍紅進第 4 局，忠臣／派西隊長不照派第 2 局開藍的隊。關著：不變。
    if (d.action.type === 'team_select' && (this.baseline.tuning.wcRbrR4WC ?? 0) > 0) {
      const t = this.baseline.tuning;
      const ok = (team: readonly string[]): boolean => observerTeamBreach(obs, team) === null && (!anyGate(this.gates)
        || teamGateBreach(obs, certaintyFor(obs), team, obs.currentRound ?? 1, this.gates) === null) && !ownVoteRejects(t, obs, team) && this.thumbOk39(obs, team);
      const before = d.action.teamIds;
      const rbr = rbrR4TeamWC(t, obs, before, ok);
      if (rbr) {
        // 白話要說換掉誰（explainPlain.ts TEAM_STEPS）：第 2 局的隊員裡不在最後這隊的人。
        const out = before.filter((id) => !rbr.includes(id));
        return { ...d, action: { type: 'team_select', teamIds: rbr }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → red-blue-red: not the R2 team whole (wiki gap 2; out ${out.join(',')})` } };
      }
    }
    // 百科覆蓋缺口 4 `wcNoNextTailWC`（wikicov/NoNextTail.ts；百科 W21-10、W206-15）：相認紅隊長帶隊友時不帶下一局的尾家。關著：不變。
    if (d.action.type === 'team_select' && (this.baseline.tuning.wcNoNextTailWC ?? 0) > 0) {
      const nt = noNextTailTeamWC(this.baseline.tuning, obs, d.action.teamIds, (team) => observerTeamBreach(obs, team) === null);
      if (nt) return { ...d, action: { type: 'team_select', teamIds: nt }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → with a teammate: not next round's tail leader (wiki gap 4)` } };
    }
    // 百科覆蓋缺口 5 `wcOberonHideWC`（wikicov/OberonHide.ts；百科 W156-4、W32-3）：奧伯倫確認隊上有夠多相認紅才藏。聽牌照舊（A1 不動）。關著：不變。
    if (d.action.type === 'quest_vote' && d.action.vote === 'fail' && oberonHideNowWC(this.baseline.tuning, obs, true)) {
      return this.ruleDecision(obs, { type: 'quest_vote', vote: 'success' }, 'oberon: a sure recognised red on the mission fails it (wiki gap 5)');
    }
    // RSI red-blue `redHideMidRB` (owner 12/03「出失敗的時機與機率」): a red alone on an R3+ mission before red's match point plays success at a rate (A1 untouched).
    if (d.action.type === 'quest_vote' && d.action.vote === 'fail' && (this.baseline.tuning.redHideMidRB ?? 0) > 0
      && redHideMidFlip(this.baseline.tuning, obs, true)) {
      return this.ruleDecision(obs, { type: 'quest_vote', vote: 'success' }, 'red: hide on this mission (RSI red-blue mixing)');
    }
    // RSI red-blue round 3 (RsiRedBlueR3.ts; docs/ai/rsi/PAPERS.md): human-mimic votes / cards, wiki-derived vote habits, Merlin's pivotal-only
    // signals, red's public-belief guard. Red hard constraints keep their vote; an approve passes the observer rules and, for blue, the vote gates
    // (Merlin on the team: the loyal-style approve, must-fail gate off as in decideBase). Off: never evaluated.
    if (d.action.type === 'team_vote' && r3VoteOn(this.baseline.tuning)) {
      const t = this.baseline.tuning;
      const team = obs.proposedTeam ?? [];
      const merlinOn = obs.myRole === 'merlin' && team.includes(obs.myPlayerId);
      const r3 = r3Vote(t, obs, d.action.vote, {
        redHard: obs.myTeam === 'evil' && (!!leaderSelfApproveReason(t, obs) || oberonMatchPointReject(t, obs) || redVouchOnTeamReject(t, obs)
          || redMatchPointApprove(t, obs) || mordredSoloApproveVote(t, obs) || redMatchPointDecisiveApprove(t, obs)),
        observerOk: () => observerVoteBreach(obs, obs.myPlayerId, team) === null,
        blueApproveOk: () => {
          if (merlinOn) return goodVoteGate(obs, { ...this.gates, mustFail: false }) === null;
          if (goodVoteGate(obs, this.gates) !== null || ownVoteRejects(t, obs, team)) return false;
          if (obs.myRole === 'merlin' && team.some((id) => obs.knownEvils.includes(id))) return false;
          const thumbs = obs.knownWizards ?? [];
          return !(obs.myRole === 'percival' && (obs.currentRound ?? 1) >= 3 && thumbs.length >= 2 && thumbs.every((id) => team.includes(id)));
        },
      });
      if (r3) return this.ruleDecision(obs, { type: 'team_vote', vote: r3.vote }, r3.why);
    }
    if (d.action.type === 'quest_vote' && r3CardOn(this.baseline.tuning)) {
      const r3 = r3Card(this.baseline.tuning, obs, d.action.vote);
      if (r3) return this.ruleDecision(obs, { type: 'quest_vote', vote: r3.card }, r3.why);
    }
    return d;
  }

  private decideBase(obs: PlayerObservation): ForwardDecision {
    // Round 24 hard constraint `leaderSelfApprove` (GoodLeadConsistent.ts; basic_logic_inventory L2 / S6): a leader on its own
    // non-forced proposal votes white — ahead of every vote rule (goodKeyVote / goodCleanVote / merlinNormalVote / the scorer);
    // so does a seat on a re-proposal of its own earlier team of the round. A good non-Merlin seat only past the vote gates
    // (INV-V1: in a replay the team is the human leader's and can be must-fail in the bot's view).
    const selfApprove = leaderSelfApproveReason(this.baseline.tuning, obs);
    // Merlin is exempt from the must-fail gate only (his on-team normal white, owner 2026-10-30), not from the dominance gate (INV-K1V).
    // Round 25 `leaderSelfApproveOffTeam`: off its own team the leader's white is an outer white — a good leader keeps every vote
    // gate, and Merlin never outer-whites a team with a red he sees (INV-M1 / INV-V1; owner 2026-10-30「異常票外白要幾乎沒有」).
    const selfOn = (obs.proposedTeam ?? []).includes(obs.myPlayerId);
    const selfGate = obs.myRole === 'merlin' && selfOn ? { ...this.gates, mustFail: false } : this.gates;
    const merlinSeenRed = obs.myRole === 'merlin' && !selfOn && (obs.proposedTeam ?? []).some((id) => obs.knownEvils.includes(id));
    if (selfApprove && (obs.myTeam !== 'good' || (goodVoteGate(obs, selfGate) === null && !merlinSeenRed))) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: true }, selfApprove);
    }
    // Round 25 (red; RedRound25.ts) — hard constraints `oberonMatchPoint` (G3: no outer white from Oberon at blue's match point
    // unless his own view puts enough reds on the team) and `redVouchConsistent` (K8: a red lake holder on a team with a seat it
    // declared red rejects it); knob `oberonBiteReject` (E3: the bitten Oberon does not admit it with a white).
    if (oberonMatchPointReject(this.baseline.tuning, obs)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'oberon: no outer white at blue match point (hard constraint)');
    }
    if (oberonBiteRejectNow(this.baseline.tuning, obs)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'oberon bitten (鐵咬): reject the biting team');
    }
    if (redMatchPointApprove(this.baseline.tuning, obs)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'red match point: on the team with enough known reds');
    }
    if (redVouchOnTeamReject(this.baseline.tuning, obs)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'red lake holder: own declared-red seat on the team (hard constraint)');
    }
    // Round 29 `mordredSoloApprove` (RedRound29.ts; inventory L7): the scorer counts the reds on a team without the voter, and
    // Mordred's bias only adds approve with a teammate on it — the lone Mordred inner-blacked a team his own card can fail.
    if (mordredSoloApproveVote(this.baseline.tuning, obs)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'mordred on the team without a teammate: approve');
    }
    // Optimization loop round 2 (red) candidates A1 / A2 (RedRound2.ts): rules ahead of the pipeline.
    if (obs.gamePhase === 'quest_vote' && obs.myTeam === 'evil') {
      // Round 29 `redMatchPointFail` (RedRound29.ts; inventory G1): red has two fails and the reds it knows can fail this mission —
      // every one of them fails (the rank order's hidden card buys nothing once the fail ends the game).
      const mp = redMatchPointFailCard(this.baseline.tuning, obs);
      if (mp) return this.ruleDecision(obs, { type: 'quest_vote', vote: mp }, 'red match point: every known red fails');
      // Round 78 `r4KeyFail78` (Round78.ts): the two-fail mission at red's match point with too few reds in sight — fail anyway
      // (always, or when the red's own posterior says the team can probably fail it). Off: null, `redHideR4Solo` decides as before.
      const key78 = r4KeyFailCard78(this.baseline.tuning, obs);
      if (key78) return this.ruleDecision(obs, { type: 'quest_vote', vote: key78 }, 'red fails on a two-fail mission at red match point (round 78)');
      // Round 86 `r1Ride86` (Round86.ts; exploit arm only): the lone red on the R1 (and R2 after an R1 success) mission hides to ride the
      // "R1 team + 1" proposals. Off: null.
      const ride86 = r1RideCard86(this.baseline.tuning, obs);
      if (ride86) return this.ruleDecision(obs, { type: 'quest_vote', vote: ride86 }, 'lone red hides to ride the R1 team (round 86 exploit)');
      // Round 29 `redStackHide` (RedRound29.ts): two or more recognised reds on an R2–R3 mission all hide at the human rate.
      const stack = redStackHideCard(this.baseline.tuning, obs);
      if (stack) return this.ruleDecision(obs, { type: 'quest_vote', vote: stack }, 'recognised reds all hide (human rate)');
      // Round 27 `redHideR4Solo` (RedRound27.ts): one fail cannot fail a two-fail mission — the lone red it sees hides.
      const r4 = redHideR4SoloCard(this.baseline.tuning, obs);
      if (r4) return this.ruleDecision(obs, { type: 'quest_vote', vote: r4 }, 'red hides on a two-fail mission (one fail cannot fail it)');
      // Round 64 G7 `oberonR1AlwaysFail64` (Round64.ts): Oberon on the R1 mission always fails.
      const oberon64 = oberonR1Card64(this.baseline.tuning, obs);
      if (oberon64) return this.ruleDecision(obs, { type: 'quest_vote', vote: oberon64 }, 'oberon fails on R1 (round 64)');
      // Round 61 `redR2Lead61` (RedRound61.ts): R2 after an R1 success, the lone red hides at the real-game rate (fails more often).
      const r2Lead = redR2LeadCard61(this.baseline.tuning, obs);
      if (r2Lead) return this.ruleDecision(obs, { type: 'quest_vote', vote: r2Lead }, `red R2 card after an R1 success at the real-game rate (${r2Lead})`);
      // Round 27 `redHideHuman` (RedRound27.ts): R1–R2 lone red at the strong human rate of its role.
      const human = redHideHumanCard(this.baseline.tuning, obs);
      if (human) return this.ruleDecision(obs, { type: 'quest_vote', vote: human }, `red R1–R2 card at the strong human rate (${human})`);
      const hide = redHideEarlyCard(this.baseline.tuning, obs);
      if (hide) return this.ruleDecision(obs, { type: 'quest_vote', vote: hide }, 'red hide early (A1)');
      // Round 12 `mordredHideR1` (RedRound2.ts): the lone Mordred hides on R1 (blue reads the cards with the bot tables).
      const mordredHide = mordredHideR1Card(this.baseline.tuning, obs);
      if (mordredHide) return this.ruleDecision(obs, { type: 'quest_vote', vote: mordredHide }, 'mordred hides on R1');
      // Round 14 `redHideR1` (RedRound2.ts): the lone assassin / Morgana hides on R1 too.
      const redHide = redHideR1Card(this.baseline.tuning, obs);
      if (redHide) return this.ruleDecision(obs, { type: 'quest_vote', vote: redHide }, 'lone red hides on R1');
      // Round 19 `redHideReuse` (RedRound2.ts): the hidden assassin hides again when his successful team is re-proposed.
      const reuseHide = redHideReuseCard(this.baseline.tuning, obs);
      if (reuseHide) return this.ruleDecision(obs, { type: 'quest_vote', vote: reuseHide }, 'assassin hides again on a re-proposed team');
    }
    // Round 78 `redPairOne78` / `redPairAlways78` (Round78.ts): two recognised reds on a one-fail mission (R1–R3) — one agreed
    // seat fails (or this red always does). Off, or another cell: null, the rank order below decides as before.
    if (obs.gamePhase === 'quest_vote' && obs.myTeam === 'evil'
      && !(this.baseline.tuning.humanQuestCardRules && humanQuestCardRule(obs) !== null)) {
      // Round 98 `overFail98a` (Round98.ts): two or more recognised reds, more than the fails needed — the seat-first ones fail (off: null).
      const pair98 = overFailPairCard98(this.baseline.tuning, obs);
      if (pair98) return this.ruleDecision(obs, { type: 'quest_vote', vote: pair98 }, `recognised reds on the team agree by seat order (round 98) ${pair98}`);
      const pair78 = pairCard78(this.baseline.tuning, obs);
      if (pair78) return this.ruleDecision(obs, { type: 'quest_vote', vote: pair78 }, `two recognised reds on a one-fail mission (round 78) ${pair78}`);
    }
    // 位階法 (Edward 4/24; `redRankOrder`): the recognised reds split the fail cards — it lived only on the
    // baseline fallback path, so the production pipeline had every red fail (two reds on R2/R3: 2 fail cards).
    // The human quest-card rules keep their place ahead of it (decideCore), as on the baseline path.
    if (obs.gamePhase === 'quest_vote' && obs.myTeam === 'evil' && this.baseline.tuning.redRankOrder
      && !(this.baseline.tuning.humanQuestCardRules && humanQuestCardRule(obs) !== null)) {
      const ranked = this.baseline.redRankOrderQuestVote(obs);
      if (ranked) return this.ruleDecision(obs, { type: 'quest_vote', vote: ranked }, `red rank order (位階法) ${ranked}`);
    }
    // Strong-table gap R2 `redLoyalLeadEarly` (RedVoteCamouflage.ts): a red leader's doomed R1–R2 proposal is the team a
    // public-view loyal in this seat would send (it never goes on a mission; stacking teammates only gives the reds away).
    if (redLoyalLeadEarlyNow(this.baseline.tuning, obs)) {
      _forwardDecideCalls -= 1;
      const asLoyal = this.decide(loyalViewOf(obs));
      if (asLoyal.action.type === 'team_select') return this.ruleDecision(obs, asLoyal.action, 'red loyal lead (doomed R1–R2 proposal)');
    }
    // Round 46 (red) `redLeadOff45` (RedRound46.ts): at the strong-human rate, an R3+ red leader sends the public-view loyal team
    // without himself (strong red leaders leave themselves off 19.7% of their R3+ non-forced proposals; the bots never did).
    if (redLeadOffNow(this.baseline.tuning, obs)) {
      _forwardDecideCalls -= 1;
      const view = loyalViewOf(obs);
      const asLoyal = this.decide(view);
      if (asLoyal.action.type === 'team_select') {
        const team = teamWithoutSelf(obs, asLoyal.action.teamIds, bayesRedShare39(view, bayesOptionsOf39(this.baseline.tuning)));
        return this.ruleDecision(obs, { type: 'team_select', teamIds: team }, 'red lead off (R3+, strong-human rate)');
      }
    }
    // Round 71 `redR5Red71` (Round71.ts): R5 (2:2), off the team, no teammate this red sees on it — "no seen teammate" is not "no red" (the
    // known reds do not see Oberon, Oberon sees no one): approve when this red's own view reads P(a red on the team) ≥ θ. Off (0): unchanged.
    if (redR5Red71(this.baseline.tuning, obs)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'red R5 off the team: its own view reads a red on it (round 71)');
    }
    // Round 81 `mpOwnRead81` (Round81.ts): red has two fails, blue fewer than two wins, off the team, too few teammates in sight to fail it —
    // white when this red's own view reads enough reds on the team (≥ θ); with scope bit 4 black below θ. Off (0): unchanged.
    const mp81 = mpOwnRead81(this.baseline.tuning, obs);
    if (mp81 !== null) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: mp81 }, `red match point off the team: its own view reads ${mp81 ? 'enough' : 'too few'} reds on it (round 81)`);
    }
    // Strong-table gap R1 `redNormalVote` (RedVoteCamouflage.ts): off the team, at rate q a red casts the vote a public-view
    // loyal in this seat would, except when the red camp's win or loss rides on this team.
    if (redNormalVoteNow(this.baseline.tuning, obs)) {
      const forced = obs.myRole === 'oberon' ? null : redVoteCritical(obs);
      // Round 69 `redKeyCrowd69` (Round69.ts): R3 at red's match point, a teammate on the team, off it — where `redKeyWhite` keeps the loyal vote,
      // white on the 4th proposal (bit 1; the 3rd too with bit 2), or (bit 4) when the off-team blues whose public view reads the team clean
      // (≥ τ) bring the estimate to the majority. Off (0): unchanged.
      // Round 84 `redTailWhite84` / `redSixWhite84` (Round84.ts; owner 2026-11-26): red's match point, enough seen teammates on the team, off it —
      // outer white when the forced fifth's captain would send a team without a red (R1) or the whites can reach the majority (R2). Off: unchanged.
      if (forced === true && redMatchWhite84(this.baseline.tuning, obs)) {
        return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'red match point: outer white for the teammate team (round 84)');
      }
      if (forced === true && (this.baseline.tuning.redKeyCrowd69 ?? 0) > 0 && !redKeyWhiteVote(this.baseline.tuning, obs) && redKeyCrowd69(this.baseline.tuning, obs)) {
        return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'red key team at red match point: outer white (round 69)');
      }
      // Round 16 `redKeyWhite` (RedVoteCamouflage.ts): the key-team outer white only when the team can pass (and, mode 2,
      // only as many reds as the majority needs); otherwise the loyal vote below.
      if (forced !== null && (forced === false || redKeyWhiteVote(this.baseline.tuning, obs))) {
        // Round 65 `redCrowdWhite65` (Round65.ts): the camp-interest reject only when the team cannot pass without this red's vote.
        if (!forced && redCrowdWhite65(this.baseline.tuning, obs)) return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'red normal vote (crowd white: passes without my vote; round 65)');
        return this.ruleDecision(obs, { type: 'team_vote', vote: forced }, 'red normal vote (critical team: camp interest)');
      }
      _forwardDecideCalls -= 1;
      // Round 29 `redLoyalView`: marks the view so the red's own outer-white threshold (`redTailVote`) can apply.
      const asLoyal = this.decide({ ...loyalViewOf(obs), redLoyalView: true });
      if (asLoyal.action.type === 'team_vote') {
        // Round 16 `redCleanWhite` (RedVoteCamouflage.ts): a red's loyal view counts its own seat as blue and reads clean
        // teams dirtier than a real blue does — at rate q, white a team without a red it sees anyway.
        if (!asLoyal.action.vote && redCleanWhiteNow(this.baseline.tuning, obs)) return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'red normal vote (clean-team outer white)');
        // Round 65 `redCrowdWhite65` (Round65.ts): the loyal-view reject cannot stop a team the table passes anyway — white with the crowd.
        if (!asLoyal.action.vote && redCrowdWhite65(this.baseline.tuning, obs)) return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'red normal vote (crowd white: passes without my vote; round 65)');
        return this.ruleDecision(obs, { type: 'team_vote', vote: asLoyal.action.vote }, 'red normal vote (as a loyal)');
      }
    }
    // Round 67 `redEarlyBlack67` (Round67.ts): R1–R2, a red on the team (not the leader) rejects where the public loyal view of its seat reads
    // P(a red on the team) ≥ θ — the inner black a confident loyal would cast (D3 staged release); off (θ = 0) the path is unchanged.
    if (redEarlyBlack67(this.baseline.tuning, obs)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'red R1–R2 on the team: the public loyal view reads a red on it (inner black; round 67)');
    }
    if (obs.gamePhase === 'team_vote' && obs.myTeam === 'evil') {
      const yes = redCleanApproveVote(this.baseline.tuning, obs);
      if (yes) return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'red clean approve (A2)');
    }
    // Round 4 (red) candidate C2 `redDivisionVote` (RedRound4.ts): the cleanest reds do not push teammates off the team.
    if (redDivisionReject(this.baseline.tuning, obs)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'red division vote (stay clean)');
    }
    // Round 38 `goodEarlyVote` (BlueRound38.ts): R1–R2, off the team, the proposal keeps every player of the voter's own earlier proposal of the
    // round — a loyal approves it ("this is the team I sent"). Never past the certainty gates.
    if (earlyOwnTeamWhite(this.baseline.tuning, obs)) {
      const team = obs.proposedTeam ?? [];
      if (!anyGate(this.gates) || teamGateBreach(obs, certaintyFor(obs), team, obs.currentRound ?? 1, this.gates) === null) {
        return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'R1–R2: the team keeps every player of my own proposal of this round');
      }
    }
    // 2026-12-23 `tailFirstVote` (TailFirstVote.ts; #678): from round 3 on a loyal / Percival compares "this team goes now" with what the later
    // leaders, above all the forced tail, would send. It replaces every good vote rule below in its scope; Merlin casts the vote of the public loyal
    // view of his seat (`merlinNormalVote` below). An approval never passes the good vote gates.
    const tailFirst = tailFirstApplies(this.baseline.tuning, obs);
    const compared = tailFirstVote(this.baseline.tuning, obs);
    if (compared) {
      // Every later leader is certainly red at red's match point: no better team is coming, so "a better swap exists" is no reason to reject.
      const vote = compared.vote && goodVoteGate(obs, compared.read?.only ? { ...this.gates, teamDominance: false } : this.gates) === null;
      return this.ruleDecision(obs, { type: 'team_vote', vote }, compared.why === 'vouch' ? 'blue vouch follow-up reject'
        : `tail first vote (${compared.why}${vote !== compared.vote ? '; blocked by a vote gate' : ''})`);
    }
    // Round 84 `earlyGo84` / `earlyGoOn84` (Round84.ts; owner 2026-11-26): at red's match point a good seat approves (off the team: outer white;
    // on it: no inner black) when no later captain up to the forced fifth is expected to send a cleaner team and this one is near the cleanest.
    // Merlin only as the public loyal view of his seat and never on a team with a red he sees. Never past the good vote gates or Merlin's fatal team.
    // Round 91 `lookahead91` (Round91.ts; roadmap Phase D, Issue #215): 2-ply lookahead on critical match-point / tail-washing votes.
    const la91Vote = lookahead91Vote(this.baseline.tuning, obs);
    if (la91Vote !== null) {
      const gated = la91Vote.vote && (
        goodVoteGate(obs, this.gates) !== null
        || (obs.myRole === 'merlin' && merlinVoteFatal(obs, this.baseline.tuning))
      );
      if (!gated) {
        return this.ruleDecision(obs, { type: 'team_vote', vote: la91Vote.vote }, la91Vote.reason);
      }
    }
    if (!tailFirst && earlyGo84(this.baseline.tuning, obs)) {
      const gated = goodVoteGate(obs, this.gates) !== null || (obs.myRole === 'merlin' && merlinVoteFatal(obs, this.baseline.tuning));
      if (!gated) return this.ruleDecision(obs, { type: 'team_vote', vote: true }, `red match point: no later captain sends a cleaner team (round 84, ${(obs.proposedTeam ?? []).includes(obs.myPlayerId) ? 'on the team' : 'outer white'})`);
    }
    if (ai01TwoRedR3White(this.baseline.tuning, obs)) {
      const gated = goodVoteGate(obs, this.gates) !== null || (obs.myRole === 'merlin' && merlinVoteFatal(obs, this.baseline.tuning));
      if (!gated) return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'two-red R3 outer white reinforced (issue238 AI-01)');
    }
    // Round 26 (loyal) `loyalTailWhite` (GoodVoteAlt.ts; D3 stage 1, Edward 2026-11-04): a true loyal approves an earlier non-forced
    // proposal — on or off the team, any round — when the forced fifth's leader is likely red and this team is at least as clean as
    // any team that leader could send. Never past the good vote gates (R1–R2: the certainty must-fail / dominance check too).
    // The rule plus its gates live in `TailWhiteFires.ts`, shared with the consensus layer's tail-white exemption (`consensusActRB`).
    if (loyalTailWhiteFires(this.baseline.tuning, obs, this.gates)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'loyal tail white (tail leader likely red; D3 stage 1)');
    }
    // Round 28 (Merlin / Percival) `mpTailWhite` (GoodVoteAlt.ts; D3 stage 2, Edward 2026-11-04「忠臣做得到 梅林跟派西維爾才能做」): the same
    // tail white, only when the public loyal view of this seat casts it — Merlin never on a team with a red he sees, Percival only when his
    // own posterior agrees. The good vote gates and Merlin's fatal team still bind (`TailWhiteFires.ts`).
    if (!tailFirst && mpTailWhiteFires(this.baseline.tuning, obs, this.gates)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: true }, `${obs.myRole} tail white (as the public loyal view; D3 stage 2)`);
    }
    // Round 66 `r2InnerBlack66` (Round66.ts): R2, non-forced, on the team (not the leader) — a loyal whose own reading puts P(a red on the team)
    // ≥ θ inner-blacks; Percival / Merlin only where the public loyal view of this seat would (D3 staged release, owner 2026-11-04). A reject
    // needs no vote gate. Off (θ = 0) the path is unchanged.
    // `leanVoteR12` (#678, default off; owner 12/08「第 1、2 局不能有異常票」): a reading is no reason for an inner black in R1–R2; the certain reds are the iron rules' business.
    if ((this.baseline.tuning.leanVoteR12 ?? 0) === 0 && r2InnerBlack66(this.baseline.tuning, obs)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'R2: on the team, my reading puts a red on it (inner black; round 66)');
    }
    // Round 51 `leaderOppVote51` bit 4 (Round51.ts; owner 2026-11-18): R1–R2, a loyal who leads a later proposal of this round inner-blacks
    // on the team, one who does not outer-whites off it, at the human rates. The outer white never passes the good vote gates.
    const early51 = leaderOppEarly51(this.baseline.tuning, obs);
    if (early51 === false) return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'R1–R2: I lead later this round (inner black; round 51)');
    if (early51 === true) {
      const team = obs.proposedTeam ?? [];
      const gated = goodVoteGate(obs, this.gates) !== null
        || (anyGate(this.gates) && teamGateBreach(obs, certaintyFor(obs), team, obs.currentRound ?? 1, this.gates) !== null);
      if (!gated) return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'R1–R2: I do not lead again this round (outer white; round 51)');
    }
    // Round 33 (loyal / Percival) `goodBayesVote` (BlueRound33.ts; Edward 2026-11-09 ruling 2): the strict Bayesian 內黑／外白 criteria —
    // on the team reject only when P(enough reds to fail) ≥ θ_bad or the certainty proves it; off the team approve only when P(clean) ≥ θ_good
    // or no later captain up to the forced fifth could send a cleaner team. Replaces goodKeyVote / goodTailVote / goodCleanVote in its scope;
    // an approval never passes the good vote gates.
    const bayesVote = bayesVoteCriteria(this.baseline.tuning, obs);
    if (bayesVote) {
      const vote = bayesVote.vote && goodVoteGate(obs, this.gates) === null;
      return this.ruleDecision(obs, { type: 'team_vote', vote }, `good Bayesian vote criteria (${bayesVote.reason}${vote !== bayesVote.vote ? '; blocked by a vote gate' : ''})`);
    }
    // Round 13 (blue) `goodKeyVote` (GoodCleanVote.ts): red has two wins — a loyal / Percival rejects any team the posterior
    // gives less than the (higher) key-round threshold of being clean, on or off the team.
    if (goodKeyVoteReject(this.baseline.tuning, obs)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'good key-round vote (posterior)');
    }
    // Strong-table gap B3 `goodTailVote` (GoodCleanVote.ts): off the team, a loyal / Percival votes normal (reject) unless
    // the team is clean enough and the outer white washes a suspect tail (or wins the game).
    // The outer white never passes the good vote gates (must-fail / dominated team; INV-V1, INV-K1V).
    const tailRule = goodTailVote(this.baseline.tuning, obs);
    if (tailRule !== null) {
      const tailVote = tailRule && goodVoteGate(obs, this.gates) === null;
      return this.ruleDecision(obs, { type: 'team_vote', vote: tailVote }, `good tail vote (${tailVote ? 'outer white: wash the tail' : tailRule ? 'outer white blocked by a vote gate' : 'normal vote off the team'})`);
    }
    // Round 3 (blue) candidate `goodCleanVote` (GoodCleanVote.ts): loyal / Percival reject a team the posterior
    // gives too little chance of being clean (R3+).
    if (goodCleanVoteReject(this.baseline.tuning, obs)) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: false }, 'good clean vote (posterior)');
    }
    // Strong-table gap B1 `merlinNormalVote` (MerlinLoyalStyle.ts): at rate q Merlin casts the vote a public-view loyal in
    // this seat would, blocking a team whose seen reds could lose the game on the spot. Off the team, also any team that must
    // fail in Merlin's own view (the good vote gates, INV-V1): Edward 2026-10-30 — 正常票內白（在隊上贊成）沒有任何問題，
    // 異常票外白要幾乎沒有。
    // `rules488` 位元 1（Issue #488 B）：藍方聽牌、只有他自己證得出這一隊不可能失敗時，不看比例一律照忠臣投——有幾位騎士的風格是
    // `merlinNormalVote` < 1（照自己看到的投），不然他們的引擎在這一格照樣一票把自己指出來。比例是 1（正式的預設）時沒有差別。
    if (merlinNormalVoteNow(this.baseline.tuning, obs) || (obs.myRole === 'merlin' && saveTimeWithheld91(this.baseline.tuning, obs))) {
      _forwardDecideCalls -= 1;
      const asLoyal = this.decide(loyalVoteViewOf(obs));
      if (asLoyal.action.type === 'team_vote') {
        const team = obs.proposedTeam ?? [];
        const onTeam = team.includes(obs.myPlayerId);
        // 外白（不在隊上贊成）一個有看得到紅的隊 = 異常票外白：不做（INV-M1）；也不越過好人投票關卡（INV-V1）。
        const seenRed = team.some((id) => obs.knownEvils.includes(id));
        // Round 41 `merlinKeyApprove41` (owner 2026-11-12: on the team he may approve now and then, never off the team): on the team in a key
        // round with a red he sees on it, at rate q the loyal-view approve stands even though his seen reds could lose on the spot (human Merlins
        // approve about 40% in that cell: 770 votes 40% in round 41, 761 votes 39% in round 42); the public must-fail gate still binds.
        // Merlin's own sight makes the team must-fail (his seen reds); like his on-team normal white (owner 2026-10-30) only the public must-fail
        // gate and the dominance gate bind.
        const keyApprove = onTeam && merlinKeyApprove41Now(this.baseline.tuning, obs) && goodVoteGate(obs, { ...this.gates, mustFail: false }) === null
          && goodVoteGate(loyalVoteViewOf(obs), this.gates) === null;
        // Round 42 `merlinKeyApprove42` bit 8: the key approve does not need the loyal view's approve (still on the team only, and only a team
        // holding a red he sees: merlinKeyApprove41Now checks that).
        const keyAlone = keyApprove && ((this.baseline.tuning.merlinKeyApprove42 ?? 0) & 8) !== 0;
        // `tailFirstVote`: while red has fewer than two wins a failed mission does not end the game (R4 at 2:1 leads to 2:2). On the team he follows the
        // loyal approve even with two reds he sees on it — an inner black no loyal of his seat casts would name him.
        const fatal = merlinVoteFatal(obs, this.baseline.tuning) && !(tailFirst && obs.questResults.filter((r) => r === 'fail').length < 2);
        // Owner 2026-11-12: on the team he may approve now and then (場內偶爾投白); off the team never a team holding a red he sees (不能開外白).
        const vote = (asLoyal.action.vote || keyAlone) && (!fatal || keyApprove)
          && (onTeam || (!seenRed && goodVoteGate(obs, this.gates) === null));
        // Round 38 `merlinOnTeamOwn` (BlueRound38.ts; checklist AV-11): on the team, the public loyal threshold says reject and his seen reds
        // cannot lose on the spot — Merlin votes from his own view (human Merlins inner-black a team without a seen red 15%, the bot 41%).
        // A team the public logic proves must fail keeps its reject; so does one holding a seat his own lake showed red.
        // The trigger is the loyal view's threshold rule saying 'bad'; it does not ask which rule made the loyal pipeline reject, so a reject the
        // loyal view also reached another way (e.g. another holder's red declaration on a member) is overridden too. Kept as measured in the
        // round-38 confirmation: in mode 1 it fires only where two fails are needed (never R5) — with no red he sees on the team at most one red
        // (the one he cannot see) is on it and the mission cannot fail; with one he sees, only when his own P(the unseen red is on it) is low.
        // The red-match-point R4 rejects ('mp', 'mpTail'; R4MatchPointVote.ts, #600) are re-read the same way (merlinOwnViewReject).
        const ownMode = this.baseline.tuning.merlinOnTeamOwn ?? 0;
        if (!vote && onTeam && ownMode > 0 && !merlinVoteFatal(obs, this.baseline.tuning) && goodVoteGate(obs, { ...this.gates, mustFail: false }) === null
          && !(obs.myLakeResults ?? []).some((l) => l.result === 'evil' && team.includes(l.targetId))
          && (tailFirst ? tailFirstMerlinKeeps(this.baseline.tuning, obs, loyalVoteViewOf(obs)) : merlinOwnViewReject(bayesVoteCriteria(this.baseline.tuning, loyalVoteViewOf(obs)), obs))) {
          const seenOn = team.filter((id) => obs.knownEvils.includes(id)).length;
          const ownOpts = bayesOptionsOf(this.baseline.tuning);
          const unseen = team.filter((id) => !obs.knownEvils.includes(id));
          const ownClean = seenOn === 0 ? bayesTeamClean(obs, team, ownOpts) : null;
          // his own P(the red he cannot see sits on the team) = 1 − P(the members he does not see as red are all blue)
          const cleanUnseen = bayesTeamClean(obs, unseen, ownOpts);
          const ownMordred = cleanUnseen === null ? null : 1 - cleanUnseen;
          if (merlinOnTeamOwnApprove(ownMode, obs, seenOn, ownClean, ownMordred)) {
            return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'merlin on the team: his own view instead of the public-threshold inner black');
          }
        }
        // `tailFirstVote`: red has two wins and he sees that every later leader is red — waiting loses the game, so the mission comes before hiding
        // (owner 2026-11-04). Only a team without a red he sees; human Merlins do it in about two of three votes that decide.
        if (!vote && !seenRed && tailFirst && tailFirstRead(this.baseline.tuning, obs)?.only && goodVoteGate(obs, { ...this.gates, teamDominance: false }) === null) {
          return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'merlin: every later leader is a red he sees');
        }
        // Round 38 `merlinOwnWhite` (BlueRound38.ts): off a team with no red he sees that his own posterior holds clean (≥ 0.9) and the public
        // view of his seat finds plausible — an outer white a loyal with the same public record could also cast.
        if (!vote && !onTeam && !seenRed && goodVoteGate(obs, this.gates) === null && merlinOwnWhiteNow(this.baseline.tuning, obs, loyalVoteViewOf(obs))) {
          return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'merlin: outer white on a team he holds clean and the public view finds plausible');
        }
        return this.ruleDecision(obs, { type: 'team_vote', vote }, `merlin normal vote (as a loyal${vote !== asLoyal.action.vote ? '; gated team blocked' : ''})`);
      }
    }
    // Round 7 (Merlin) candidate `merlinVoteCover` (MerlinLoyalStyle.ts): 梅林只想裝忠臣 — approve a red team the
    // public reads as clean at rate q, while a fail is not yet fatal — never past the good vote gates (INV-V1).
    if (merlinVoteCoverApprove(this.baseline.tuning, obs) && goodVoteGate(obs, this.gates) === null) {
      return this.ruleDecision(obs, { type: 'team_vote', vote: true }, 'merlin vote cover (loyal-looking approve)');
    }
    const core = this.decideCore(obs);
    // Round 4 (red) candidate `redCleanLook` (RedRound4.ts): the red leader's team blue rates cleanest.
    // Round 5 (blue) candidate `goodCleanLead` (GoodRound5.ts): the blue leader's cleanest team.
    // The new good-leader team rules keep the logic gates (must-fail / dominated, `LogicGates.ts`; INV-T1).
    const gateOk = (team: readonly string[]): boolean => this.thumbOk39(obs, team) && (obs.myTeam !== 'good' || !anyGate(this.gates)
      || teamGateBreach(obs, certaintyFor(obs), team, obs.currentRound ?? 1, this.gates) === null);
    // Round 52 `tailClean52` (Round52.ts): at the R1 / R2 forced proposals Percival uses the same cleanest-team path (his thumb logic included).
    const led = goodCleanLeadTeam(tailClean52Tuning(this.baseline.tuning, obs), obs, core.action, gateOk);
    // Round 25 hard constraint `redVouchConsistent` (S2): the clean-look swap keeps the red leader's own lake word.
    const looked = redVouchKeptTeam(this.baseline.tuning, obs, led, redCleanLookTeam(this.baseline.tuning, obs, led));
    // `r4MatchPoint` bit 1 (R4MatchPoint.ts): at R4 1:2 the clean-lead pick is "at most one uncertain" — its own label (plain text: wiki-207).
    const mpLead = r4MatchPointNow(tailClean52Tuning(this.baseline.tuning, obs), obs, 1);
    const swapLabel = looked !== led ? ' → red clean-look team' : led !== core.action ? (mpLead ? ' → R4 match point: at most one uncertain' : ' → blue clean-lead team') : '';
    const d0 = looked === core.action ? core : { ...core, action: looked, reasoningTrace: { ...core.reasoningTrace, summary: `${core.reasoningTrace.summary}${swapLabel}` } };
    // Round 37 `percivalThumbSure` (BlueRound37.ts): Percival keeps a thumb on the team only when his own posterior tells it is Merlin.
    const sure0 = percivalThumbSureTeam(this.baseline.tuning, obs, d0.action, gateOk);
    // Round 38 `ownView` (BlueRound38.ts): the first proposal of the game has no record to read — the leader's own prior picks it.
    // The owner's fixed first-proposal ban (5p 12/34/45/15, 10p 123/150/234/678) binds here as it does in the candidate scorer.
    const firstBan = (obs.currentRound ?? 1) === 1 && obs.voteHistory.length === 0 ? bannedComboSetFor5p(obs.playerCount) : new Set<string>();
    const firstPickOk = (team: readonly string[]): boolean => gateOk(team) && !firstBan.has(canonicalSeatStringForward(team, obs.allPlayerIds));
    const sure = ownViewFirstPickTeam(this.baseline.tuning, obs, sure0, firstPickOk);
    const d = sure === d0.action ? d0 : { ...d0, action: sure, reasoningTrace: { ...d0.reasoningTrace, summary: `${d0.reasoningTrace.summary} → ${sure !== sure0 ? 'own view: first proposal of the game' : 'percival: no thumb he cannot tell apart'}` } };
    // Round 24 hard constraint `leaderSelfApprove` (GoodLeadConsistent.ts; Edward's practice game): a loyal / Percival leader never
    // proposes a team its own vote rules (goodKeyVote / goodCleanVote) would reject — the cleanest team in its own posterior instead.
    if (d.action.type === 'team_select') {
      // `goodLeadConsistent` (knob): not a team it inner-blacked this round either.
      const fixed = goodNoInnerBlackRepeat(this.baseline.tuning, obs, goodLeadConsistentTeam(this.baseline.tuning, obs, d.action, gateOk), gateOk);
      if (fixed !== d.action) return { ...d, action: fixed, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → own vote would reject it: cleanest team` } };
    }
    // Round 33 `loyalR1Spread` (BlueRound33.ts; Edward 2026-11-09): an R1 talk proposal of a loyal leader does not keep piling on the players
    // the earlier proposals of the round already hold — the least-stacked teams first, then the cleanest.
    if (d.action.type === 'team_select') {
      const spread = r1SpreadTeam(this.baseline.tuning, obs, d.action, gateOk);
      if (spread !== d.action) return { ...d, action: spread, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → R1: do not stack on the players already proposed` } };
    }
    // Round 34 `loyalFlowPick` (BlueRound34.ts; wiki-24, Edward 2026-11-09): a loyal's non-forced proposal answers the round's earlier ones —
    // correct a leader who looks red, respect one who looks blue; never a fully reversed team or an exact re-proposal of the round.
    if (d.action.type === 'team_select') {
      // The leader's own vote rules still bind on the new team (hard constraint `leaderSelfApprove`).
      // Round 35 `loyalFlowPick=4` (BlueRound35.ts): the full wiki-24 answer, the previous leader classified by the role-mixture reader.
      const fp = (this.baseline.tuning.loyalFlowPick ?? 0) >= 4 ? loyalWikiPickTeam(this.baseline.tuning, obs, d.action, gateOk) : loyalFlowPickTeam(this.baseline.tuning, obs, d.action, gateOk);
      const flowPick = goodLeadConsistentTeam(this.baseline.tuning, obs, fp, gateOk);
      if (flowPick !== d.action) return { ...d, action: flowPick, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → answer the earlier proposals (wiki-24)` } };
    }
    // Round 37 `loyalR2View` (BlueRound37.ts; Edward 2026-11-10): at R2 after an R1 fail the loyal's proposal carries his own view —
    // it answers the previous R2 leader (correct / respect) instead of re-proposing nearly the same team.
    if (d.action.type === 'team_select') {
      const view0 = goodLeadConsistentTeam(this.baseline.tuning, obs, loyalR2ViewTeam(this.baseline.tuning, obs, d.action, gateOk), gateOk);
      // Round 38 `percivalThumbRead` (BlueRound38.ts): Percival keeps a thumb on the team only when he can tell it is Merlin; never the other one.
      const view = goodLeadConsistentTeam(this.baseline.tuning, obs, percivalThumbReadTeam(this.baseline.tuning, obs, view0, gateOk), gateOk);
      if (view !== d.action) return { ...d, action: view, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → ${view !== view0 ? 'percival: only the thumb he reads as Merlin' : 'R2 after an R1 fail: own-view answer to the previous proposal'}` } };
    }
    // Round 24 `goodReuseExact` (GoodReuseExact.ts; Edward's practice-game flag): a loyal / Percival leader re-proposes the last
    // successful mission team as it was (or grown by one with the leader), instead of swapping itself in.
    if (d.action.type === 'team_select') {
      const reused = goodReuseExactTeam(this.baseline.tuning, obs, d.action, gateOk);
      // Round 30 `loyalR2Reuse` (BlueRound30.ts): at R2 the loyal / Percival leader passes the successful R1 team over for the
      // cleanest team without it when that one is nearly as clean (strong humans keep it whole 68–83%, the bot ~100%).
      const r2Alt = loyalR2ReuseTeam(this.baseline.tuning, obs, reused, gateOk);
      if (r2Alt !== reused) return { ...d, action: r2Alt, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → R2: cleanest team without the whole R1 team` } };
      if (reused !== d.action) return { ...d, action: reused, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → re-propose the successful team` } };
      // Round 25 `redReuseExact` (RedRound25.ts): the red analogue — the red leader re-proposes the successful team as it was.
      const redReused = redReuseExactTeam(this.baseline.tuning, obs, d.action);
      if (redReused !== d.action) return { ...d, action: redReused, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → red re-proposes the successful team` } };
    }
    // Round 5 (Percival) candidate `percivalLoyalStyle` (MerlinLoyalStyle.ts): the loyal-looking team that integrates
    // the two thumbs (Edward's five plans: trust A ± send A, trust B ± send B, or the AB intersection).
    if (this.baseline.tuning.percivalLoyalStyle && obs.myRole === 'percival' && d.action.type === 'team_select') {
      const { action: styled, plan } = percivalLoyalStyleTeam(this.baseline.tuning, obs, d.action, gateOk);
      if (plan) return { ...d, action: styled, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → percival loyal-style team (${plan})` } };
    }
    // Round 5 (Merlin) candidate `merlinLoyalStyle` (MerlinLoyalStyle.ts): Merlin proposes like a loyal, never with a
    // red it sees — every round, instead of the cover or the zone cut.
    if (this.baseline.tuning.merlinLoyalStyle && obs.myRole === 'merlin' && d.action.type === 'team_select') {
      // `merlinReuseNorm` ≥ 2 (round 18 candidate): a re-proposed R3+ team is gated from the public loyal seat (Merlin's
      // own certainty holds every seen red as red, so the must-fail gate would bar any re-proposal with one).
      const pubObs = { ...obs, myRole: 'loyal', knownEvils: [], knownWizards: undefined, myLakeResults: [] } as PlayerObservation;
      const publicGateOk = (team: readonly string[]): boolean => this.thumbOk39(obs, team) && (!anyGate(this.gates)
        || teamGateBreach(pubObs, certaintyFor(pubObs), team, obs.currentRound ?? 1, this.gates) === null);
      // Round 77 `merlinCover77` (Round77.ts; paired with the round-75 world-line assassin): on a proposal that all but never becomes a mission
      // (R1–R2 non-forced) Merlin sends, at rate q, the team the full loyal pipeline of his seat sends on the public record — a red he sees is
      // on it or not as the public record has it, so his proposals in these cells are distributed as a loyal's. Kept off the team as before: a
      // seen red who sat on a failed mission (round 54), a red his own certainty proves, a lake-barred seat; the public loyal's gate binds.
      if (merlinCover77Now(this.baseline.tuning, obs)) {
        round77Stats.applies++;
        // The whole loyal decision of that view (`decide`: the pipeline plus the talk-proposal steps after it — round 43's fresh player, the
        // lake bars of the loyal view, round 56), with its own per-decision state; this decision's state comes back afterwards.
        const pubView = { ...obs, myRole: 'loyal', myTeam: 'good', knownEvils: [], knownWizards: undefined, allEvilIds: undefined, publicLoyalView: false } as PlayerObservation;
        const pub = this.decide(pubView);
        const seen77 = new Set(obs.knownEvils);
        const barred77 = [...this.lakeBar39, ...merlinBarredReds54(this.baseline.tuning, obs), ...[...merlinKnownReds(obs)].filter((id) => !seen77.has(id))];
        if (pub.action.type === 'team_select' && pub.action.teamIds.length === d.action.teamIds.length
          && merlinCover77TeamOk(this.baseline.tuning, obs, pub.action.teamIds, barred77) && publicGateOk(pub.action.teamIds)) {
          round77Stats.sent++;
          if (pub.action.teamIds.some((id) => seen77.has(id))) round77Stats.thumb++;
          return { ...d, action: pub.action, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → merlin: the team the loyal of his seat sends (round 77 cover)` } };
        }
        round77Stats.barred++;
      }
      // Round 39 `merlinPublicPipeline=2` (checklist ML-01 value 2): the team the full loyal pipeline of his seat would send on the
      // public record (every loyal step runs: own prior, flow answer, R2 own view, reuse, the reasonable set). Merlin sends exactly that
      // team when it holds no red he sees and passes his gates; otherwise his red-free loyal-style pick as before.
      // Round 40 value 3: the same from round 2 on only (`merlinPublicPipelineOn`).
      if ((this.baseline.tuning.merlinPublicPipeline ?? 0) >= 2 && merlinPublicPipelineOn(this.baseline.tuning, obs)) {
        const pubView = { ...obs, myRole: 'loyal', myTeam: 'good', knownEvils: [], knownWizards: undefined, allEvilIds: undefined, publicLoyalView: false } as PlayerObservation;
        // The loyal of his seat applies his own lake bars (rounds 39–40 `loyalLakePair`, holder bar included), so the public pipeline runs
        // with the bars computed for that loyal view, and a team holding a barred seat falls back to the loyal-style pick below.
        const pubBar = [lakePairBarred(this.baseline.tuning, pubView), lakeHolderBarred40(this.baseline.tuning, pubView)].filter((x): x is string => x !== null);
        const outerBar = this.lakeBar39;
        this.lakeBar39 = pubBar;
        let pub: ForwardDecision;
        try {
          pub = this.decideMain(pubView);
        } finally {
          this.lakeBar39 = outerBar;
        }
        if (pub.action.type === 'team_select' && !pub.action.teamIds.some((id) => obs.knownEvils.includes(id))
          && !pub.action.teamIds.some((id) => pubBar.includes(id))
          && gateOk(pub.action.teamIds) && publicGateOk(pub.action.teamIds)) {
          return { ...d, action: pub.action, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → merlin: the public loyal team of his seat (no red he sees)` } };
        }
      }
      // Round 64 G4 `merlinForecast64`: before a thumb, Merlin forecasts the later good leaders with the bot's own loyal pick (fresh agents, public view).
      const forecast = round64MerlinOn(this.baseline.tuning) ? (view: PlayerObservation): string[] | null => this.forecastTeam64(view) : undefined;
      const styled = merlinLoyalStyleTeam(this.baseline.tuning, obs, d.action, gateOk, publicGateOk, forecast);
      // Round 30 `merlinR2Public` (BlueRound30.ts): with a clean R1 team, Merlin passes it over at R2 when the public loyal of his seat would.
      const r2Pub = merlinR2PublicTeam(this.baseline.tuning, obs, styled, publicGateOk);
      // Round 80 `merlinLoyalFree80` (Round80.ts; site owner 2026-11-25): among the teams the public loyal of his seat could plausibly send, one
      // with no red he sees when there is one; when every plausible team holds one, his own sight keeps them off (not the round-58 thumb).
      const chosen = r2Pub !== styled ? r2Pub : styled;
      const gate83 = (team: readonly string[]): readonly string[] => {
        if (!gatedThumb83Applies(this.baseline.tuning, obs)) return team;
        const seen83 = new Set(obs.knownEvils);
        const barred83 = [...this.lakeBar39, ...merlinBarredReds54(this.baseline.tuning, obs), ...[...merlinKnownReds(obs)].filter((id) => !seen83.has(id))];
        return gatedThumb83Team(this.baseline.tuning, obs, team, publicGateOk, barred83);
      };
      // Round 88 `merlinEvAssassin88` (Round88.ts; roadmap Phase A item 2, Issue #215): in its scope Merlin's team is the candidate with the best
      // log P(three blue) + λ log(1 − P(assassinated)); it supersedes the round-82 / round-83 steps there (the round-83 gate is its thumb rule).
      const ev88On = chosen.type === 'team_select' && ev88Applies(this.baseline.tuning, obs);
      const ev88 = (team: readonly string[]): readonly string[] => {
        const seen88 = new Set(obs.knownEvils);
        const barred88 = [...this.lakeBar39, ...merlinBarredReds54(this.baseline.tuning, obs), ...[...merlinKnownReds(obs)].filter((id) => !seen88.has(id))];
        return ev88Team(this.baseline.tuning, obs, team, gateOk, publicGateOk, barred88);
      };
      const ev88Trace = 'merlin: the best P(three blue) × (1 − P(assassinated)) among the loyal-plausible teams (round 88)';
      // 2026-12-16 `merlinLoyalView` (MerlinLoyalView.ts; Edward 11/25 M0, 12/15 M1/M3, #609 C6): among the teams the public loyal of his seat
      // could send (Percival's C6 gate: no iron bite, not publicly too dirty), the publicly cleanest with no red he sees; when every such team holds
      // one, his sight keeps them off. It supersedes round 80 when it picks or keeps a team without a red he sees; the owner-allowed thumbs (reuse, flow, round-83 gate) stay.
      // 2026-12-16 `merlinLoyalBase` (MerlinLoyalBase.ts; Edward 12/16「你是建立在忠臣視角之上 + 自己的資訊」「把梅林預設打開」): the loyal view of his seat is the
      // foundation — the teams the public loyal could justify (L) come first, his own sight only chooses inside L; a doomed proposal whose L all holds a
      // seen red sends one thumb from L (11/20), a real one uses his sight with the smallest change (11/25). It supersedes round 58 P7, `merlinLoyalView`
      // and round 80 here; the round-83 gated thumb still runs on top.
      this.merlinLoyalBaseLast = null;
      this.merlinLoyalViewLast = null;
      if (chosen.type === 'team_select' && merlinLoyalBaseApplies(this.baseline.tuning, obs)) {
        const seenB = new Set(obs.knownEvils);
        const barredB = [...this.lakeBar39, ...merlinBarredReds54(this.baseline.tuning, obs), ...[...merlinKnownReds(obs)].filter((id) => !seenB.has(id))];
        // `respondLead`：坐在他位置的忠臣這一次會怎麼回應前面的隊長。
        const seat = merlinSeatLoyalObs(obs);
        const answering = respondApplies(this.baseline.tuning, seat);
        const mb = merlinFollowFloor(this.baseline.tuning, obs, (t) => merlinLoyalBasePick(this.baseline.tuning, obs, {
          cur: chosen.teamIds, allowed: gateOk, publicAllowed: publicGateOk, barred: barredB,
          loyalPick: () => this.forecastTeam64(seat, t),
          respond: answering ? (teams) => (this.merlinAnswer = respondSeatWhy(this.baseline.tuning, seat, teams)) : undefined,
        }));
        this.merlinLoyalBaseLast = mb;
        if (mb) {
          // 位元 8（完全不帶看得到的紅）：第 83 回合的門檻內拇指、第 88 回合也不走。
          const noThumbB = (Math.round(this.baseline.tuning.merlinLoyalBase ?? 0) & MERLIN_BASE_NO_THUMB) !== 0;
          // 位元 16（注定被否決的提議照派忠臣流程的隊，一模一樣）：第 83／88 回合也不改。
          const tB = noThumbB || mb.exact === true ? mb.team : ev88On ? ev88(mb.team) : gate83(mb.team);
          if (tB !== mb.team && [...tB].sort().join(',') !== [...mb.team].sort().join(',')) {
            return { ...d, action: { type: 'team_select', teamIds: [...tB] }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → ${ev88On ? ev88Trace : 'merlin: a gated thumb (the good five still findable, he stays trusted; round 83)'}` } };
          }
          return { ...d, action: { type: 'team_select', teamIds: [...mb.team] }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → ${MERLIN_BASE_TRACE}` } };
        }
      }
      let lvRan = false;
      if (chosen.type === 'team_select' && merlinLoyalViewApplies(this.baseline.tuning, obs)) {
        const seenLv = new Set(obs.knownEvils);
        const barredLv = [...this.lakeBar39, ...merlinBarredReds54(this.baseline.tuning, obs), ...[...merlinKnownReds(obs)].filter((id) => !seenLv.has(id))];
        const lv = merlinLoyalViewPick(this.baseline.tuning, obs, chosen.teamIds, gateOk, publicGateOk, barredLv);
        this.merlinLoyalViewLast = lv;
        if (lv) {
          // A current team with a red he sees that the step kept (reuse, flow, bit 4) is still round 80's to judge on the human tables.
          lvRan = !(lv.mode === 'kept' && chosen.teamIds.some((id) => seenLv.has(id)));
          if ([...lv.team].sort().join(',') !== [...chosen.teamIds].sort().join(',')) {
            const tLv = ev88On ? ev88(lv.team) : gate83(lv.team);
            if (tLv !== lv.team) return { ...d, action: { type: 'team_select', teamIds: [...tLv] }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → ${ev88On ? ev88Trace : 'merlin: a gated thumb (the good five still findable, he stays trusted; round 83)'}` } };
            return { ...d, action: { type: 'team_select', teamIds: [...lv.team] }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → ${merlinLvTraceOf(lv.mode)}` } };
          }
        }
      }
      if (!lvRan && chosen.type === 'team_select' && loyalFree80Applies(this.baseline.tuning, obs)) {
        const seen80 = new Set(obs.knownEvils);
        const barred80 = [...merlinBarredReds54(this.baseline.tuning, obs), ...[...merlinKnownReds(obs)].filter((id) => !seen80.has(id))];
        // With `merlinLoyalView` on, the clean team round 80 puts in passes the step's own gates, strictest first (#612; bit 32 = as before).
        const gates80 = merlinLoyalViewGates80(this.baseline.tuning, obs, chosen.teamIds.length, gateOk, publicGateOk);
        const t80 = loyalFree80Team(this.baseline.tuning, obs, chosen.teamIds, gates80, publicGateOk, barred80);
        if (t80 !== chosen.teamIds && ev88On) {
          const t88 = ev88(t80);
          if (t88 !== t80) return { ...d, action: { type: 'team_select', teamIds: [...t88] }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → ${ev88Trace}` } };
          return { ...d, action: { type: 'team_select', teamIds: [...t80] }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → merlin: a red-free team the loyal of his seat could send (round 80)` } };
        }
        if (t80 !== chosen.teamIds) {
          // Round 83: the gated thumb also applies on top of the round-80 pick (the human tables run round 80).
          const t83 = gate83(t80);
          if (t83 !== t80) return { ...d, action: { type: 'team_select', teamIds: [...t83] }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → merlin: a gated thumb (the good five still findable, he stays trusted; round 83)` } };
          return { ...d, action: { type: 'team_select', teamIds: [...t80] }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → merlin: a red-free team the loyal of his seat could send (round 80)` } };
        }
      }
      // Round 82 `merlinTierCover82` (Round82.ts): on an R3–R4 non-forced proposal that rarely goes, at rate q a loyal-plausible team holding
      // exactly one red he sees (a slip a loyal in his seat could make), once he has never certainly led a seen red; measured, not adopted.
      if (chosen.type === 'team_select' && ev88On) {
        const t88 = ev88(chosen.teamIds);
        if (t88 !== chosen.teamIds) return { ...d, action: { type: 'team_select', teamIds: [...t88] }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → ${ev88Trace}` } };
      }
      if (chosen.type === 'team_select' && !ev88On && tierCover82Applies(this.baseline.tuning, obs)) {
        const seen82 = new Set(obs.knownEvils);
        const barred82 = [...this.lakeBar39, ...merlinBarredReds54(this.baseline.tuning, obs), ...[...merlinKnownReds(obs)].filter((id) => !seen82.has(id))];
        const t82 = tierCover82Team(this.baseline.tuning, obs, chosen.teamIds, publicGateOk, barred82);
        if (t82 !== chosen.teamIds) return { ...d, action: { type: 'team_select', teamIds: [...t82] }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → merlin: a loyal-plausible slip with one red he sees (round 82)` } };
      }
      // Round 83 `merlinGatedThumb83` (Round83.ts; site owner 2026-11-26): only when (a) mission results + the lake still find the good five
      // after this team fails and (b) the good side still takes Merlin for good, at rate q a loyal-plausible team holding exactly one red he sees.
      if (chosen.type === 'team_select' && !ev88On) {
        const t83 = gate83(chosen.teamIds);
        if (t83 !== chosen.teamIds) return { ...d, action: { type: 'team_select', teamIds: [...t83] }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → merlin: a gated thumb (the good five still findable, he stays trusted; round 83)` } };
      }
      if (r2Pub !== styled) return { ...d, action: r2Pub, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → merlin R2: as the public loyal (cleanest team without the whole R1 team)` } };
      if (styled !== d.action) return { ...d, action: styled, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → merlin loyal-style team` } };
      return d;
    }
    // Round 5 (Merlin) candidate `merlinZoneSignal` (ZoneModel.ts): on a doomed R1–R2 proposal Merlin cuts zones and
    // extends / corrects the earlier proposals (no seen red on the team) instead of the 派拇指躲刺 cover.
    if (this.baseline.tuning.merlinZoneSignal && obs.myRole === 'merlin' && d.action.type === 'team_select'
      && (obs.currentRound ?? 1) <= 2 && (obs.failCount ?? 0) < 4) {
      const prior = obs.voteHistory.filter((p) => p.round <= 2 && p.leader !== obs.myPlayerId).map((p) => ({ leader: p.leader, team: p.team }));
      const zoned = bestZoneTeam(obs.allPlayerIds, obs.myPlayerId, d.action.teamIds.length, new Set(obs.knownEvils), prior);
      if (zoned) return { ...d, action: { type: 'team_select', teamIds: zoned }, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → merlin zone cut` } };
    }
    // `merlinDoomedRed` (MerlinCover.ts): a cover swap on the final proposal, after the pipeline chose it.
    const covered = merlinDoomedRedCover(this.baseline.tuning, obs, d.action);
    if (covered === d.action) return d;
    return { ...d, action: covered, reasoningTrace: { ...d.reasoningTrace, summary: `${d.reasoningTrace.summary} → merlin doomed-red cover` } };
  }

  private ruleDecision(obs: PlayerObservation, action: AgentAction, description: string): ForwardDecision {
    return {
      action,
      reasoningTrace: {
        decisionType: obs.gamePhase as DecisionType,
        purposes: zeroPurposeVector(),
        candidatesEvaluated: 1,
        chosen: {
          action, description,
          signals: { avgSuspicion: 0, maxSuspicion: 0, includesKnownEvil: false, includesSelf: false, violatesLakeRules: false, numKnownEvilOnTeam: 0, merlinProbForTarget: 0 },
        },
        chosenScore: 0,
        usedFallback: false,
        summary: `${obs.gamePhase} → ${description}`,
      },
    };
  }

  private decideCore(obs: PlayerObservation): ForwardDecision {
    _forwardDecideCalls += 1;
    const decisionType = obs.gamePhase as DecisionType;
    if (decisionType === 'team_select') this.lastExclusions = new Map();

    // ── AgentTuning.goodQuestSuccessGuard (2026-10-14, S1-11, INV-Q1) ──
    // Game rule: a good player can only play success. The scorer has never
    // chosen fail for a good bot (0 / 22995 on the replays); this makes it
    // impossible instead of merely unobserved. Off → the scorer decides.
    if (
      decisionType === 'quest_vote' &&
      obs.myTeam === 'good' &&
      this.baseline.tuning.goodQuestSuccessGuard
    ) {
      const action: AgentAction = { type: 'quest_vote', vote: 'success' };
      return {
        action,
        reasoningTrace: {
          decisionType,
          purposes: zeroPurposeVector(),
          candidatesEvaluated: 1,
          chosen: {
            action,
            description: 'good players play success',
            signals: {
              avgSuspicion: 0,
              maxSuspicion: 0,
              includesKnownEvil: false,
              includesSelf: true,
              violatesLakeRules: false,
              numKnownEvilOnTeam: 0,
              merlinProbForTarget: 0,
            },
          },
          chosenScore: 0,
          usedFallback: false,
          summary: 'quest_vote → success (good players only play success)',
        },
      };
    }

    // ── AgentTuning.redR1Teammate (2026-10-13 round 3) ──
    // An R1 red leader who sees teammates no longer leaves them out of
    // every R1 team (RedR1Teammate.ts). 'asLoyal' proposes the team a loyal
    // in this seat would (one decision: the inner call is not counted
    // again); 'withTeammate' filters the candidates below.
    const r1Plan: RedR1TeamPlan | null =
      decisionType === 'team_select' ? redR1TeamPlan(obs, this.baseline.tuning) : null;
    if (r1Plan === 'asLoyal') {
      _forwardDecideCalls -= 1;
      const asLoyal = this.decide(loyalViewOf(obs));
      return {
        action: asLoyal.action,
        reasoningTrace: {
          ...asLoyal.reasoningTrace,
          summary: `${asLoyal.reasoningTrace.summary} [red R1 team as a loyal would]`,
        },
      };
    }

    // ── Edward 2026-05-05 R1-R2 force-normal vote delegation ────
    //
    // Edward 2026-04-30 18:10 verbatim:
    //   「R1R2 都先只能投正常票吧 不然這樣 bug 根本修不完 基本策略都玩不好了
    //    還一直搞花式」
    //
    // The baseline `HeuristicAgent.voteOnTeam` (line ~1561) pins R1+R2
    // votes to canonical normal (on-team approve / off-team reject) via
    // an absolute hard rule with priority chain:
    //   1. forced-mission approve (failCount >= 4)
    //   2. lake hard rules (硬1 / 硬2) reject
    //   3. leader self-approve
    //   4. R1-R2 force normal
    //
    // The ForwardAgent.decide pipeline (interpret → purposes →
    // candidates → score → pick) does NOT include this hard rule,
    // so when `USE_FORWARD_REASONING=true` (flipped 2026-05-05 commit
    // fc318fe5) the R1-R2 anomaly rate spikes (1-game self-play showed
    // R1=90% / R2=40%). Edward 2026-05-05:「Fix 必走相同 hard rule,
    // 不要 forward 自己再算一遍 (避免分歧). 推薦: ForwardAgent voteOnTeam
    // 直接 delegate 到 baseline.voteOnTeam (R1R2) + 自己只 override R3+」.
    //
    // Implementation: when the decision is `team_vote` in R1 or R2,
    // delegate the entire decision to `baseline.actDirect(obs)` (which
    // bypasses the forward-reasoning gate to avoid infinite recursion).
    // R3+ falls through to the standard forward pipeline below.
    //
    // Trace records this as a non-fallback delegation so smoke tests
    // can distinguish it from the catastrophic-error fallback path.
    if (
      decisionType === 'team_vote' &&
      (obs.currentRound ?? 1) <= 2
    ) {
      const action = this.baseline.actDirect(obs);
      const delegateCandidate: Candidate = {
        action,
        description: 'baseline R1-R2 force normal',
        signals: {
          avgSuspicion: 0,
          maxSuspicion: 0,
          includesKnownEvil: false,
          includesSelf:
            action.type === 'team_vote' && action.vote === true,
          violatesLakeRules: false,
          numKnownEvilOnTeam: 0,
          merlinProbForTarget: 0,
        },
      };
      return {
        action,
        reasoningTrace: {
          decisionType,
          purposes: zeroPurposeVector(),
          candidatesEvaluated: 1,
          chosen: delegateCandidate,
          chosenScore: 0,
          usedFallback: false,
          summary: `${decisionType} → baseline R1-R2 force normal (round=${obs.currentRound ?? 1})`,
        },
      };
    }

    // ── Logic-first batch 1D (2026-10-22): the good vote gates ──
    //
    // AgentTuning.mustFailGate (S1-4 / S1-5; INV-V1, P3, L1): a good voter
    // never approves a team that must fail in its own view (every
    // consistent L1* world puts at least the round's fails-required reds on
    // it; R4 needs two), nor — on the team, one fail deciding — a team
    // holding a seat it declared red itself (P2). AgentTuning.
    // teamDominanceGate (S1-3; 硬1 in production): nor a team that is
    // strictly dominated along a declared-blue chain (A in, B out, someone
    // else can be its only red). R1–R2 keep the normal-vote table rule (the
    // delegation above; owner's D3 ruling, final) and the forced fifth
    // proposal holds no vote. Runs BEFORE every role shortcut below — the
    // Percival / Morgana on-team approve included (Percival is a loyal with
    // one more fact; a 2026-10 practice report had Percival approve, on the
    // team, an R4 team the missions and lakes had already proved
    // failable). See LogicGates.ts.
    if (decisionType === 'team_vote') {
      const gate = goodVoteGate(obs, this.gates);
      if (gate !== null) {
        const action: AgentAction = { type: 'team_vote', vote: false };
        const gateCandidate: Candidate = {
          action,
          description: `logic gate reject (${gate})`,
          signals: {
            avgSuspicion: 0,
            maxSuspicion: 0,
            includesKnownEvil: false,
            includesSelf: (obs.proposedTeam ?? []).includes(obs.myPlayerId),
            violatesLakeRules: gate === 'dominated',
            numKnownEvilOnTeam: 0,
            merlinProbForTarget: 0,
          },
        };
        return {
          action,
          reasoningTrace: {
            decisionType,
            purposes: zeroPurposeVector(),
            candidatesEvaluated: 1,
            chosen: gateCandidate,
            chosenScore: 0,
            usedFallback: false,
            summary: `${decisionType} → logic gate reject (${gate}, round=${obs.currentRound ?? 1})`,
          },
        };
      }
    }

    // ── forced fifth proposal (rules: a fifth rejection in one round is a red win) ──
    // A good seat approves it. Before `teamPassRank` the average-suspicion scorer approved it in effect;
    // ranked against every other team, a risky forced team can score below "reject", so the rule is
    // stated outright (with the switch, so the legacy table stays bit-identical).
    if (
      decisionType === 'team_vote' && this.baseline.tuning.teamPassRank > 0 &&
      obs.myTeam === 'good' && (obs.failCount ?? 0) >= 4
    ) {
      const action: AgentAction = { type: 'team_vote', vote: true };
      return {
        action,
        reasoningTrace: {
          decisionType,
          purposes: zeroPurposeVector(),
          candidatesEvaluated: 1,
          chosen: {
            action,
            description: 'forced fifth proposal approve',
            signals: {
              avgSuspicion: 0, maxSuspicion: 0, includesKnownEvil: false,
              includesSelf: (obs.proposedTeam ?? []).includes(obs.myPlayerId),
              violatesLakeRules: false, numKnownEvilOnTeam: 0, merlinProbForTarget: 0,
            },
          },
          chosenScore: 0,
          usedFallback: false,
          summary: `${decisionType} → forced fifth proposal approve (round=${obs.currentRound ?? 1})`,
        },
      };
    }

    // ── AgentTuning.percivalLoyalVote (logic-first batch 1E, S1-6, Pe1) ──
    // Percival = a loyal + "exactly one thumb is red": both thumbs on a
    // non-forced R3+ team that one fail card decides put a certain red on
    // it → reject (`PercivalThumbs.percivalBothThumbsReject`; R1–R2 keep the
    // table rule above, R4 two fails = probability layer). Otherwise
    // Percival votes through the general good-vote logic below — the
    // "Percival on the team ⇒ approve" shortcut that follows is Morgana's
    // only with the switch on.
    if (decisionType === 'team_vote' && percivalBothThumbsReject(this.baseline.tuning, obs)) {
      const action: AgentAction = { type: 'team_vote', vote: false };
      const ruleCandidate: Candidate = {
        action,
        description: 'percival both thumbs reject',
        signals: {
          avgSuspicion: 0,
          maxSuspicion: 0,
          includesKnownEvil: false,
          includesSelf: (obs.proposedTeam ?? []).includes(obs.myPlayerId),
          violatesLakeRules: false,
          numKnownEvilOnTeam: 1,
          merlinProbForTarget: 0,
        },
      };
      return {
        action,
        reasoningTrace: {
          decisionType,
          purposes: zeroPurposeVector(),
          candidatesEvaluated: 1,
          chosen: ruleCandidate,
          chosenScore: 0,
          usedFallback: false,
          summary: `${decisionType} → percival both thumbs reject (round=${obs.currentRound ?? 1})`,
        },
      };
    }

    // ── Edward 2026-05-06 16:09 — 派西 / 莫甘娜 on-team approve hard rule ─
    //
    // Edward 16:09 verbatim:
    //   「白癡問題 重點是自己派的組合為什麼開黑」
    //   「自己派的組合為什麼開黑」
    //
    // 派西 reject 自己被派進去的隊 = 邏輯違反 (公開分裂藍方信號).
    // 莫甘娜 mimicMerlin 但 reject 自己在的隊 = 反 mimic, 自我曝光.
    //
    // Hard rule: when 派西 or 莫甘娜 is on-team for a team_vote decision,
    // delegate to `baseline.actDirect(obs)` which fires the same hard rule
    // (HeuristicAgent.voteOnTeam line ~1700 / line ~1782). This keeps
    // ForwardAgent's R3+ pipeline aligned with baseline's hard-rule layer
    // (per Edward 2026-05-05 verbatim「Fix 必走相同 hard rule, 不要
    // forward 自己再算一遍」).
    //
    // R1-R2 path above already covers (force-normal on-team approve);
    // this gate adds R3+ on-team approve for these two roles.
    //
    // Logic-first batch 1E (AgentTuning.percivalLoyalVote, S1-6): Percival
    // leaves this shortcut. A 2026-10 practice report had the bot Percival
    // approve, on the team, an R4 team holding a seat the first two
    // missions and the lake declarations had already proved red — "on the
    // team" says nothing about the other members. Percival is a loyal with
    // one more fact and votes as one (the gates above, the both-thumbs rule,
    // then the scorer). Morgana's own red-side rule is untouched.
    const percivalShortcut = !this.baseline.tuning.percivalLoyalVote;
    if (decisionType === 'team_vote' && (obs.currentRound ?? 1) >= 3) {
      const proposedTeam = obs.proposedTeam ?? [];
      const onTeam = proposedTeam.includes(obs.myPlayerId);
      const role = obs.myRole as string;
      if (onTeam && ((role === 'percival' && percivalShortcut) || role === 'morgana')) {
        const action = this.baseline.actDirect(obs);
        const delegateCandidate: Candidate = {
          action,
          description: `baseline ${role} on-team approve hard rule`,
          signals: {
            avgSuspicion: 0,
            maxSuspicion: 0,
            includesKnownEvil: false,
            includesSelf:
              action.type === 'team_vote' && action.vote === true,
            violatesLakeRules: false,
            numKnownEvilOnTeam: 0,
            merlinProbForTarget: 0,
          },
        };
        return {
          action,
          reasoningTrace: {
            decisionType,
            purposes: zeroPurposeVector(),
            candidatesEvaluated: 1,
            chosen: delegateCandidate,
            chosenScore: 0,
            usedFallback: false,
            summary: `${decisionType} → baseline ${role} on-team approve hard rule (round=${obs.currentRound ?? 1})`,
          },
        };
      }
    }

    // ── AgentTuning.evilVouchFollowUp (2026-10-13 round 2) ──
    //
    // A red lake holder off the proposed team rejects it when it leaves out
    // a seat it declared blue or includes a seat it declared red (human red
    // holders off the team reject a team without the teammate they vouched
    // for 84.3%, outside red's decisive window 94.0%; the baseline's 硬1 /
    // 硬2 vote rule does the same, except in red's decisive window; this
    // rule keeps the word there too, as humans do). The forced fifth
    // proposal is exempt — see `RedLakeFollowUp.evilVouchVoteRule`.
    // AgentTuning.goodVouchFollowUp (2026-10-13 round 3) is the blue
    // counterpart, off the team only — see `GoodLakeFollowUp.goodVouchVoteRule`.
    const vouchRejectSide =
      decisionType !== 'team_vote'
        ? null
        : evilVouchFollowUpActive(this.baseline.tuning) && evilVouchVoteRule(obs) === 'reject'
          ? 'red'
          : this.baseline.tuning.goodVouchFollowUp && goodVouchVoteRule(obs, this.gates.mustFail) === 'reject'
            ? 'blue'
            : null;
    if (vouchRejectSide !== null) {
      const action: AgentAction = { type: 'team_vote', vote: false };
      const ruleCandidate: Candidate = {
        action,
        description: `${vouchRejectSide} vouch follow-up reject`,
        signals: {
          avgSuspicion: 0,
          maxSuspicion: 0,
          includesKnownEvil: false,
          includesSelf: (obs.proposedTeam ?? []).includes(obs.myPlayerId),
          violatesLakeRules: true,
          numKnownEvilOnTeam: 0,
          merlinProbForTarget: 0,
        },
      };
      return {
        action,
        reasoningTrace: {
          decisionType,
          purposes: zeroPurposeVector(),
          candidatesEvaluated: 1,
          chosen: ruleCandidate,
          chosenScore: 0,
          usedFallback: false,
          summary: `${decisionType} → ${vouchRejectSide} vouch follow-up reject (round=${obs.currentRound ?? 1})`,
        },
      };
    }

    // ── AgentTuning.humanQuestCardRules (2026-10-12) ──
    //
    // Agreement benchmark §7: humans play success as the lone visible red
    // on R4 (two fails needed) and Morgana fails as the lone red on R1.
    // Same pure rule as the baseline (`humanQuestCardRule`) so both paths
    // agree; only fires when the agent's tuning enables it. The R4 rule
    // yields to the §0 listening rule whenever either side has two quest
    // wins (a hidden Oberon may be on the team) — `humanQuestCardRule`
    // returns null there and the baseline delegate below forces the fail.
    if (
      decisionType === 'quest_vote' &&
      this.baseline.tuning.humanQuestCardRules
    ) {
      const ruled = humanQuestCardRule(obs);
      if (ruled !== null) {
        const action: AgentAction = { type: 'quest_vote', vote: ruled };
        const ruleCandidate: Candidate = {
          action,
          description: `human quest-card rule ${ruled}`,
          signals: {
            avgSuspicion: 0,
            maxSuspicion: 0,
            includesKnownEvil: false,
            includesSelf: true,
            violatesLakeRules: false,
            numKnownEvilOnTeam: 0,
            merlinProbForTarget: 0,
          },
        };
        return {
          action,
          reasoningTrace: {
            decisionType,
            purposes: zeroPurposeVector(),
            candidatesEvaluated: 1,
            chosen: ruleCandidate,
            chosenScore: 0,
            usedFallback: false,
            summary: `${decisionType} → human quest-card rule (${ruled}, round=${obs.currentRound ?? 1})`,
          },
        };
      }
    }

    // ── Edward 2026-05-05 22:10 assassinate delegation (Audit fix A) ─
    //
    // Audit `staging/subagent_results/assassin_merlin_bug_audit_2026-05-05.md`
    // root cause: ForwardAgent assassinate path skipped baseline's 6-signal
    // Merlin scorer (getMerlinScore + getPercivalLikenessPenalty +
    // assassinTopTierSeatPrior * h9 + seatPriorByRole + assassinTargetPenalty
    // + pyramidBoost) and only consumed the ToM 5-bucket merlinProb. Multiple
    // blue candidates landed in the same pyramid bucket → identical
    // merlinProb → strict `>` tie-break (line ~605) always selected the
    // seat-order-earliest player. Two consecutive blue-win games (g9/g17 in
    // forward_batch_20games_2026-05-05) both shot seat 1 (loyal) when real
    // Merlin sat at seat 7 / seat 3 = structural bias, not sample noise.
    //
    // Edward 22:10 verbatim:「6 應該要馬上修 並且跟著刺殺 features 一起做」.
    //
    // Fix: same delegate-to-baseline pattern as R1-R2 voteOnTeam (commit
    // de11bd28). `baseline.actDirect(obs)` recovers the 6 signals + R3+
    // hypothesised assassin reads (派西 R3+ 異白 morgana exclusion etc. is
    // handled inside `HeuristicAgent.assassinate` mistakeMap at line 2346
    // already — it filters candidates whose mistakeMap > 0, which captures
    // the H20 派西 識破 morgana cover hypothesis without bespoke wiring).
    //
    // Forward planning is otherwise undisturbed — only the single
    // assassination-phase decision delegates. trace.summary marks
    // 'assassinate-delegate' so smoke tests / batch reports can audit.
    if (decisionType === 'assassination') {
      const action = this.baseline.actDirect(obs);
      const targetId =
        action.type === 'assassinate' ? action.targetId : '';
      const delegateCandidate: Candidate = {
        action,
        description: `baseline assassinate ${targetId}`,
        signals: {
          avgSuspicion: 0,
          maxSuspicion: 0,
          includesKnownEvil: false,
          includesSelf: false,
          violatesLakeRules: false,
          numKnownEvilOnTeam: 0,
          merlinProbForTarget: 0,
        },
      };
      return {
        action,
        reasoningTrace: {
          decisionType,
          purposes: zeroPurposeVector(),
          candidatesEvaluated: 1,
          chosen: delegateCandidate,
          chosenScore: 0,
          usedFallback: false,
          summary: `${decisionType} → baseline assassinate-delegate (target=${targetId})`,
        },
      };
    }

    let interp: InterpretationResult;
    try {
      interp = interpret(obs, this.belief);
    } catch (error: unknown) {
      return this.fallback(obs, decisionType, 'interpret() threw');
    }

    let purposes: PurposeVector;
    try {
      purposes = evaluatePurposes(obs.myRole, obs.currentRound);
    } catch (error: unknown) {
      return this.fallback(obs, decisionType, 'evaluatePurposes() threw');
    }

    let candidates: Candidate[];
    try {
      candidates = this.generateCandidates(decisionType, obs, interp, r1Plan);
    } catch (error: unknown) {
      return this.fallback(obs, decisionType, 'generateCandidates() threw');
    }

    if (candidates.length === 0) {
      return this.fallback(obs, decisionType, 'no candidates generated');
    }

    // 6 角色 Phase 2 (2026-05-05) — per-role signal package. Computed
    // once per decision; pure projection over `obs`. RoleStrategy.ts
    // owns the schema; ForwardAgent passes it through to scoreCandidate
    // unchanged. Spec: staging/subagent_results/six_roles_strategy_spec_2026-05-03.md
    let roleSignals: RoleSignals;
    try {
      roleSignals = getRoleSignals(obs, this.belief);
    } catch (error: unknown) {
      return this.fallback(obs, decisionType, 'getRoleSignals() threw');
    }
    // ── AgentTuning.percivalCertainExclusion (logic-first batch 1E, S1-6) ──
    // Which thumb is Merlin is a probability, never a seat-order fact: when
    // the two thumbs score the same, neither is "A" (likely Merlin) or "B"
    // (likely Morgana) — the old split made the lower-seated thumb A.
    if (this.baseline.tuning.percivalCertainExclusion) {
      roleSignals = percivalSignalsWithoutTie(roleSignals);
    }
    // ── AgentTuning.percivalRead39 / percivalCarry39 (round 39; BlueRound39Percival.ts) ──
    // From R2 the A/B split comes from Percival's read fitted on the human records, not from the old per-fail −1 score
    // (a thumb stained by a one-fail mission no longer flips the split by itself). As leader with a plan: A only when the
    // plan carries him; B only when he is barred (below 0.7 he is an ordinary candidate).
    if ((this.baseline.tuning.percivalRead39 ?? 0) > 0 && obs.myRole === 'percival' && (obs.currentRound ?? 1) >= 2) {
      const read = percivalRead39(obs);
      if (read) {
        const plan = decisionType === 'team_select' ? this.thumbPlan39 : null;
        const scores = new Map<string, number>([[read.thumbs[0], read.pFirst], [read.thumbs[1], 1 - read.pFirst]]);
        roleSignals = {
          ...roleSignals,
          wizardMerlinScores: scores,
          percivalA: read.fav && (!plan || plan.carryFav) ? read.fav : undefined,
          percivalB: read.unfav && (!plan || plan.barred.has(read.unfav)) ? read.unfav : undefined,
          merlinHidingFromAssassin: false,
          morganaBetrayal: false,
        };
      }
    }
    // ── AgentTuning.percivalFlowLate bit 16 (#590; PercivalThumbs.percivalThetaLate) ──
    // From R3 a Percival leader gets no bonus for a team with thumb A (the likelier Merlin): sending Merlin is a cost (θ,
    // `PercivalFlowLead.ts`), not a goal — Edward「一般能不派梅林就盡量不派」. The B penalty stays. R1–R2 unchanged.
    if (decisionType === 'team_select' && roleSignals.percivalA !== undefined && percivalThetaLate(this.baseline.tuning, obs)) {
      roleSignals = { ...roleSignals, percivalA: undefined };
    }
    // ── AgentTuning.percivalNoThumbsR1 (2026-10-14) ──
    // R1 Percival leader: no bonus for a team with thumb A only (the
    // candidate pool below already leaves both thumbs out). Off → no change.
    // `percivalR1ThumbOnThumb` (D5 (b)): when one thumb, captaining earlier
    // in R1, put the other on its own team, the included thumb is the
    // likely Merlin (87.9% in human data) — it becomes A (usual A bonus) and
    // the other thumb B (excluded from the pool below).
    if (decisionType === 'team_select' && percivalNoThumbsR1Active(this.baseline.tuning, obs)) {
      const keep = percivalR1ThumbException(this.baseline.tuning, obs);
      const other = keep ? (obs.knownWizards ?? []).find((id) => id !== keep) : undefined;
      roleSignals = keep && other
        ? {
          ...roleSignals,
          percivalA: keep,
          percivalB: other,
          // The R1 signal is the inclusion itself; the R2+ probes (梅躲刺 /
          // 娜出賣) were computed for the vote-based A and do not apply.
          merlinHidingFromAssassin: false,
          morganaBetrayal: false,
        }
        : { ...roleSignals, percivalNoThumbsR1: true };
    }

    // ── Fix 5 (2026-05-11 R1 派票 stacking hotfix): deterministic
    // hash tie-break. ──
    //
    // Edward 5/11 20:35 verbatim:「白癡派票 124 123 123? 還有 思考呢?」
    //
    // Root cause (subagent_results/r1_派票_root_cause_2026-05-11.md §2.2):
    // R1-P1 pyramid is fully NEUTRAL (0.5) for all non-self-non-knownEvil
    // players. All candidates score identically → strict `>` tie-break
    // always picks index 0 → seat-order-first wins on every leader's
    // attempt → 5 leaders all派 [self, otherRanked[0], otherRanked[1]].
    //
    // Fix: collect ALL tied-for-max candidates, then deterministic
    // hash tie-break by (myPlayerId + round + voteHistory.length +
    // candidate.description). Hash uses a simple FNV-1a 32-bit variant —
    // deterministic, no Math.random — preserves Q2 (same observation →
    // identical action) while breaking the seat-order monoculture.
    //
    // Why include voteHistory.length: different R1 attempts have
    // different voteHistory.length (0 for P1, 1 for P2, etc.) so two
    // consecutive leaders proposing the same canonical team mix get
    // different tie-break orderings — combined with Fix 2 prior-team
    // penalty, this ensures R1-P2+ doesn't re-pick the rejected team.
    // ── Fix 2 (2026-05-11 R1 派票 stacking hotfix): priorAttemptTeams
    // penalty (HR-3 「修正/延伸前序」wire). ──
    //
    // Root cause (subagent_results/r1_派票_root_cause_2026-05-11.md §2.4):
    // ForwardAgent.scoreCandidate (and computePurposeAlignment) never
    // read obs.voteHistory, so a later leader could exactly re-propose
    // an already-rejected team — 5/11 self-play game showed 莫德 2家 派
    // 123 then 梅林 3家 also 派 123 with zero penalty for repetition.
    //
    // HR-3 ("修正/延伸前序"): subsequent leaders should adjust the
    // prior attempt's team, not blindly mimic it. We approximate this
    // by computing the canonical seat-string overlap between each
    // candidate and each prior-attempt team in the current round, then
    // applying a score penalty proportional to (overlap >= 50%).
    //
    // R5-force-normal exception: ForwardAgent already delegates R1-R2
    // team_vote to baseline (line ~651) but team_select fires here for
    // every round including R1; the penalty applies cross-round.
    // priorAttemptTeams is scoped to the CURRENT round only (HR-3 is
    // about within-round attempts, not cross-round).
    // ── AgentTuning.teamReuse (2026-10-13 round 3) ──
    // Humans build on the teams already on the table (strength_benchmark.md
    // 第 11 節): with the switch on, from R2 the penalty below is replaced
    // by a bonus for the share of a reference team a candidate keeps (see
    // `TeamReuse.ts`). A team the reuse guard refuses (硬1 / 硬2 breach, or
    // a good leader's team holding a seat it treats as red) gets no bonus
    // and keeps the penalty, so it scores exactly as with the switch off.
    // Off → no change.
    const reusePlan =
      decisionType === 'team_select' && teamReuseActive(this.baseline.tuning, obs)
        ? teamReusePlan(obs, this.belief, this.baseline.tuning.reuseByVotes === true, leadConsistentSkip(this.baseline.tuning, obs))
        : null;
    const reuseGuard = reusePlan ? teamReuseGuard(obs, undefined, this.belief) : null;
    const reuseBonus = reusePlan && reuseGuard ? teamReuseScorer(reusePlan, obs, reuseGuard) : null;
    const priorAttemptTeams = new Set<string>();
    // `r1ReadPrior` (Edward 2026-10-29): the R1 penalty for keeping more than half of an earlier rejected team pushed
    // later leaders to the opposite side (填空／反邊); 1 派 168 is information (two to one, an ability user), to be
    // read and extended / corrected — so with the switch on there is no penalty at all.
    if (decisionType === 'team_select' && !this.baseline.tuning.r1ReadPrior) {
      const curRound = obs.currentRound ?? 1;
      for (const v of obs.voteHistory) {
        if (v.round !== curRound) continue;
        if (v.approved) continue; // approved teams already passed; only
                                  // penalise re-proposing rejected ones
        const canonical = canonicalSeatStringForward(v.team, obs.allPlayerIds);
        if (canonical) priorAttemptTeams.add(canonical);
      }
    }
    const PRIOR_PENALTY = 0.6;
    const PRIOR_OVERLAP_THRESHOLD = 0.5; // teams sharing > 50% members count
                                         // as "mimicking the prior attempt"
    // ── AgentTuning.r3NormalVotePrior (2026-10-12) ──
    // Agreement benchmark §7: the scorer had no exposure cost for an
    // anomaly vote, so R3+ anomaly rate was ~37% vs ~20% for humans. Add
    // a flat bonus to the "normal" candidate (on-team approve / off-team
    // reject). R1-R2 never reach here (delegated above).
    const normalVotePrior =
      decisionType === 'team_vote' &&
      (!this.baseline.tuning.r3NormalVotePriorEvilOnly || obs.myTeam === 'evil')
        ? this.baseline.tuning.r3NormalVotePrior
        : 0;
    const selfOnProposedTeam = (obs.proposedTeam ?? []).includes(obs.myPlayerId);
    const worldPick = decisionType === 'team_select' && this.baseline.tuning.goodLeaderWorldPick > 0
      ? goodLeaderWorldPickFor(this.baseline.tuning, obs, computePyramidScores(obs, this.belief)) : null;
    const scoredCandidates = candidates.map((c, i) => {
      let s = scoreCandidate(c, purposes, obs, interp, roleSignals);
      if (
        normalVotePrior !== 0 &&
        c.action.type === 'team_vote' &&
        c.action.vote === selfOnProposedTeam
      ) {
        s += normalVotePrior;
      }
      if (reuseBonus && c.action.type === 'team_select') {
        s += reuseBonus(c.action.teamIds);
      }
      if (worldPick && c.action.type === 'team_select') {
        s += worldPick.weight * worldPick.pass(c.action.teamIds);
      }
      if (
        c.action.type === 'team_select' &&
        priorAttemptTeams.size > 0 &&
        !(reusePlan?.replacesPriorPenalty && reuseGuard?.(c.action.teamIds))
      ) {
        const candidateCanonical = canonicalSeatStringForward(
          c.action.teamIds,
          obs.allPlayerIds,
        );
        if (priorAttemptTeams.has(candidateCanonical)) {
          // Exact re-propose: full penalty.
          s -= PRIOR_PENALTY;
        } else {
          // Partial overlap: scale penalty by max-overlap-with-any-prior.
          const candSet = new Set(c.action.teamIds);
          let maxOverlapRatio = 0;
          for (const v of obs.voteHistory) {
            if (v.round !== (obs.currentRound ?? 1)) continue;
            if (v.approved) continue;
            const priorSet = new Set(v.team);
            let intersect = 0;
            for (const id of candSet) {
              if (priorSet.has(id)) intersect++;
            }
            const denom = Math.max(candSet.size, priorSet.size);
            if (denom === 0) continue;
            const ratio = intersect / denom;
            if (ratio > maxOverlapRatio) maxOverlapRatio = ratio;
          }
          if (maxOverlapRatio > PRIOR_OVERLAP_THRESHOLD) {
            s -= PRIOR_PENALTY * maxOverlapRatio;
          }
        }
      }
      return { idx: i, score: s };
    });
    let bestScore = -Infinity;
    for (const sc of scoredCandidates) {
      if (sc.score > bestScore) bestScore = sc.score;
    }
    const EPS = 1e-9;
    const topTier = scoredCandidates.filter(
      (sc) => Math.abs(sc.score - bestScore) < EPS,
    );
    let bestIdx: number;
    if (topTier.length === 1) {
      bestIdx = topTier[0].idx;
    } else {
      // Deterministic hash tie-break.
      const seed =
        `${obs.myPlayerId}|R${obs.currentRound ?? 1}|V${obs.voteHistory.length}`;
      const hashed = topTier.map((sc) => ({
        idx: sc.idx,
        h: fnv1a32(seed + '|' + candidates[sc.idx].description),
      }));
      hashed.sort((a, b) => {
        if (a.h !== b.h) return a.h - b.h;
        return a.idx - b.idx; // stable fallback if hash collides
      });
      bestIdx = hashed[0].idx;
    }

    const chosen = candidates[bestIdx];
    // Defence in depth (2026-10-10 crash fix): never hand the engine an
    // illegal team. GameEngine.selectQuestTeam throws on a size mismatch,
    // which aborts the whole game; the baseline pipeline always fills.
    if (
      chosen.action.type === 'team_select' &&
      !isLegalTeam(chosen.action.teamIds, obs)
    ) {
      return this.fallback(obs, decisionType, 'illegal team candidate');
    }
    const trace: ReasoningTrace = {
      decisionType,
      purposes,
      candidatesEvaluated: candidates.length,
      chosen,
      chosenScore: bestScore,
      usedFallback: false,
      summary: `${decisionType} → ${chosen.description} (score=${bestScore.toFixed(3)})`,
    };

    return { action: chosen.action, reasoningTrace: trace };
  }

  // ── Fallback to baseline ────────────────────────────────────
  private fallback(
    obs: PlayerObservation,
    decisionType: DecisionType,
    reason: string,
  ): ForwardDecision {
    _forwardFallbackCalls += 1;
    // Use `actDirect` (not `act`) to bypass the forward-reasoning gate
    // — `act` re-checks `forwardReasoningEnabled()` and would otherwise
    // re-enter ForwardAgent → infinite recursion when fallback fires
    // in production. Tests pass because vitest's ESM environment fails
    // the `require()` lazy-load and short-circuits the gate, but the
    // bug latently triggers in self-play / runtime.
    const action = this.baseline.actDirect(obs);
    const fallbackCandidate: Candidate = {
      action,
      description: 'baseline fallback',
      signals: {
        avgSuspicion: 0,
        maxSuspicion: 0,
        includesKnownEvil: false,
        includesSelf: false,
        violatesLakeRules: false,
        numKnownEvilOnTeam: 0,
        merlinProbForTarget: 0,
      },
    };
    return {
      action,
      reasoningTrace: {
        decisionType,
        purposes: zeroPurposeVector(),
        candidatesEvaluated: 1,
        chosen: fallbackCandidate,
        chosenScore: 0,
        usedFallback: true,
        fallbackReason: reason,
        summary: `${decisionType} → baseline fallback (${reason})`,
      },
    };
  }

  // ── Step 3: candidate generation ────────────────────────────
  /**
   * Build the candidate set for the current decision type.
   *
   * For `team_select`: generate up to N candidate teams using a
   * top-K-by-low-suspicion enumeration (bounded; we don't enumerate
   * all C(playerCount, teamSize) subsets).
   *
   * For `team_vote`: two candidates — approve / reject the current
   * proposed team.
   *
   * For `quest_vote`: two candidates — success / fail (only for evil
   * agents; good agents always vote success but we keep the symmetric
   * candidate set so scoring drives the choice).
   *
   * For `assassinate`: every non-self player is a candidate. (Assassin
   * may include known evils in the raw candidate list — scoring will
   * suppress them via `includesKnownEvil` signal.)
   */
  private generateCandidates(
    decisionType: DecisionType,
    obs: PlayerObservation,
    interp: InterpretationResult,
    r1Plan: RedR1TeamPlan | null = null,
  ): Candidate[] {
    const pyramid = computePyramidScores(obs, this.belief);
    switch (decisionType) {
      case 'team_select':
        return this.generateTeamSelectCandidates(obs, interp, pyramid, r1Plan);
      case 'team_vote':
        return this.generateTeamVoteCandidates(obs, interp, pyramid);
      case 'quest_vote':
        return this.generateQuestVoteCandidates(obs, interp, pyramid);
      case 'assassination':
        return this.generateAssassinateCandidates(obs, interp, pyramid);
    }
  }

  private generateTeamSelectCandidates(
    obs: PlayerObservation,
    interp: InterpretationResult,
    pyramid: PyramidScores,
    r1Plan: RedR1TeamPlan | null = null,
  ): Candidate[] {
    const teamSize = AVALON_CONFIG[obs.playerCount]?.questTeams[obs.currentRound - 1];
    if (teamSize === undefined || teamSize <= 0) return [];
    // Compute inferred-red list once per call so percival's hard-exclude
    // path below can stack it on top of the inferred-Morgana wizard
    // exclusion. See `inferRedsFromTaskFails` doc for attribution algo.
    // AgentTuning.percivalCertainExclusion (logic-first batch 1E, S1-6,
    // INV-Pe2): "on every failed mission" is not "red" (C2 / C3: x fail
    // cards prove at least x reds, not the whole team) — keep only the seats
    // the certainty layer proves red.
    const certainOnly = this.baseline.tuning.percivalCertainExclusion;
    const inferredReds = certainOnly
      ? inferRedsFromTaskFails(obs, this.belief).filter((id) => certaintyFor(obs).isCertRed(id))
      : inferRedsFromTaskFails(obs, this.belief);

    const allIds = obs.allPlayerIds;
    if (allIds.length < teamSize) return [];

    // Rank everyone by ascending suspicion (least suspicious first).
    let ranked = rankBySuspicion(pyramid, obs, false);
    // Snapshot before role-specific hard exclusions so the backfill
    // below can restore excluded seats when the filtered pool is too
    // small to fill a legal team (2026-10-10 self-play crash fix).
    const rankedAll = [...ranked];
    // seat → exclusion severity (higher = restored later during backfill).
    const exclusionSeverity = new Map<string, number>();
    const markExcluded = (id: string, severity: number): void => {
      exclusionSeverity.set(id, Math.max(exclusionSeverity.get(id) ?? 0, severity));
    };

    // 6 角色 Phase 2 (2026-05-05) — role-specific candidate filtering.
    //
    // Merlin (spec §1.4) — hard-exclude `knownEvils` from candidate pool.
    // Pyramid already pins them to suspicion=1.0 via L1 hardpin, but we
    // also remove them so even degenerate "rotate the last slot through
    // alternative picks" candidates can never include a known red.
    //
    // Percival (spec §2.4) — Edward 2026-05-06 16:09 verbatim correction:
    //   「派西維爾並非兩紅後才能鐵咬 而是認為該鐵咬就可以鐵咬」
    //   → HARD-exclude wizard B (predicted Morgana) any round any attempt
    //     when 派西 is reasonably confident in identification. Confidence
    //     is established as soon as 派西 has any voteHistory observation
    //     to differentiate the wizards (i.e. R1-P2+). For R1-P1 special
    //     case (voteHistory empty), baseline's selectPercivalTeam handles
    //     no-wizard fallback.
    //
    // Pre-fix bug: only soft-tail ranking; under candidate rotation the
    // morgana wizard could surface (esp. when ranked candidates run out).
    // Self-play 5p R3-4 example: Percival p3 picked p1 (morgana) in own
    // team → "我自己派 45 含娜" 邏輯違反 (perspective_percival.md L43-46).
    //
    // Assassin / Mordred / Morgana — keep the full pool so the scorer
    // can choose ally inclusion adaptively per round (R1 mimic-loyal,
    // R3+ ally cover).
    const role = obs.myRole;
    if (role === 'merlin') {
      const knownEvilSet = new Set(obs.knownEvils);
      for (const id of knownEvilSet) markExcluded(id, 2);
      ranked = ranked.filter((id) => !knownEvilSet.has(id));
    } else if (role === 'percival') {
      // Edward 2026-05-06 16:09 — HARD-exclude wizard B (predicted Morgana).
      const wizards = obs.knownWizards ?? [];
      // Round 39 `percivalCarry39`: the thumbs the plan bars leave the pool (the plan is also AND-ed into every re-pick gate).
      for (const id of this.thumbPlan39 && !this.thumbPlan39.soft ? this.thumbPlan39.barred : []) {
        markExcluded(id, 2);
        ranked = ranked.filter((x) => x !== id);
      }
      if (percivalNoThumbsR1Active(this.baseline.tuning, obs)) {
        // ── AgentTuning.percivalNoThumbsR1 (2026-10-14) ──
        // Edward 2026-10-14「一開始在沒任何資訊時先預設不派」: in R1 (no
        // mission result yet; all five proposals, the forced one included)
        // both thumbs leave the pool, whatever the configuration or seats
        // (docs/ai/percival_thumbs.md 第 9 節). Same severity as wizard B,
        // so the 2026-10-10 backfill below restores them only when the pool
        // cannot fill a team. Off → the old split below.
        // `percivalR1ThumbOnThumb` (D5 (b)): the thumb that the other thumb
        // put on its own R1 team stays in the pool.
        const keep = percivalR1ThumbException(this.baseline.tuning, obs);
        const excluded = wizards.filter((id) => id !== keep);
        for (const id of excluded) markExcluded(id, 2);
        ranked = ranked.filter((id) => !excluded.includes(id));
      } else if (wizards.length === 2 && certainOnly) {
        // AgentTuning.percivalCertainExclusion (logic-first batch 1E, S1-6,
        // INV-Pe2): 鐵咬 hard-excludes a thumb only when the certainty layer
        // proves it red (then the other thumb is certainly Merlin); which
        // thumb is Morgana is otherwise a probability, so both stay in the
        // pool and the suspicion ranking (soft) and the Percival bias decide.
        // No seat-order tie-break: a thumb is excluded for what is proved
        // about it, never for where it sits.
        for (const id of wizards) {
          if (certaintyFor(obs).isCertRed(id)) {
            markExcluded(id, 2);
            ranked = ranked.filter((x) => x !== id);
          }
        }
      } else if (wizards.length === 2) {
        // Use the same A/B split as RoleStrategy.getRoleSignals (without
        // re-running scoreWizardAsMerlin here — pyramid score is the
        // cheap proxy: lower = more merlin-like).
        const [w0, w1] = wizards;
        const s0 = pyramid.scores.get(w0) ?? 0.5;
        const s1 = pyramid.scores.get(w1) ?? 0.5;
        const bId = s0 > s1 ? w0 : w1; // higher suspicion = predicted morgana
        // R1-P1 special-case: voteHistory empty means no signal to
        // discriminate, so HeuristicAgent.selectPercivalTeam handles the
        // R1-P1 no-wizard fallback. ForwardAgent here is a parallel path
        // for R2+ — at R2+ we have signal so 鐵咬 fires.
        const isR1P1 =
          (obs.currentRound ?? 1) === 1 && obs.voteHistory.length === 0;
        if (!isR1P1) {
          // 鐵咬: hard-remove inferred-morgana wizard from candidate pool.
          markExcluded(bId, 2);
          ranked = ranked.filter((id) => id !== bId);
        } else {
          // R1-P1: leave wizard tail-soft (baseline path also picks neither).
          const without = ranked.filter((id) => id !== bId);
          const includesB = ranked.includes(bId);
          ranked = includesB ? [...without, bId] : without;
        }
      }
      // v2 backlog #2 (2026-05-06) — extend 鐵咬 from inferred-Morgana wizard
      // to ANY public-signal red. HR-28 派西「認為該鐵咬就鐵咬」(Edward 16:09):
      // not limited to wizard. R3+ task fail attribution (computed by
      // `inferRedsFromTaskFails` above) emits seats whose on-team rate ×
      // task-fail correlation crosses the threshold. Pre-fix bug: 5p v2
      // R4-P1 percival picked seat[1,2,5] where seat 5 = assassin who
      // already failed R1+R2; baseline ranked-by-suspicion left him at
      // tail of the candidate pool but rotation still surfaced him.
      if (inferredReds.length > 0) {
        for (const id of inferredReds) markExcluded(id, 1);
        ranked = ranked.filter((id) => !inferredReds.includes(id));
      }
    }

    // Edward 2026-05-05 R1-R2 align-baseline invariant:
    //   Baseline `HeuristicAgent.selectTeam` ALWAYS includes self
    //   (line ~1283 good branch + line ~1317 evil branch:
    //   `[myPlayerId, ...filteredCandidates]`). When ForwardAgent
    //   produces a candidate team WITHOUT self, the downstream
    //   `voteOnTeam` step fires `leader === self → unconditional
    //   approve` (HeuristicAgent.ts line ~1500), which counts as an
    //   outer-white anomaly because the leader is off-team. To match
    //   baseline's R1-R2 zero-anomaly invariant
    //   (HeuristicAgent.r1r2_zero.test) we restrict candidate teams
    //   to ones that include self — the leader-self-approve rule
    //   then becomes on-team approve = no anomaly.
    //
    // This is enforced cross-faction (good and evil) because baseline
    // does so too. The original Candidate A "pure top-N" path was
    // self-defeating: the scorer can never approve a leader's
    // off-team selection without leaking an outer-white in R1-R2.
    //
    // Self-inclusion is enforced here at candidate generation rather
    // than as a post-pick fixup so the scorer's choice across
    // candidates remains coherent (no last-mile rewrite of the chosen
    // candidate's signals).
    const selfId = obs.myPlayerId;
    const otherRanked = ranked.filter((id) => id !== selfId);

    // ── 2026-10-10 self-play crash fix — hard exclusions degrade to soft ──
    //
    // Root cause of "Team size must be N, got N−1" (28% of 5p, 45% of 6p,
    // 7.5% of 8p heuristic self-play games, always a Percival leader):
    // the Percival 鐵咬 filters above remove wizard B AND every seat in
    // `inferRedsFromTaskFails`. In small games a single failed mission
    // marks its whole team (2-4 seats) as inferred red, so the remaining
    // pool can hold fewer than teamSize-1 seats. Combination enumeration
    // then emits nothing and the legacy safety fallback sliced an
    // undersized team, which GameEngine.selectQuestTeam rejects.
    //
    // Fix: when the filtered pool cannot fill the team, restore excluded
    // seats — mildest exclusion first (inferred reds before wizard B /
    // Merlin's known evils), least-suspicious first within a tier
    // (Array.prototype.sort is stable, so `rankedAll` order is kept).
    const slotsNeeded = teamSize - 1;
    if (otherRanked.length < slotsNeeded) {
      const backfill = rankedAll
        .filter((id) => id !== selfId && !otherRanked.includes(id))
        .sort(
          (a, b) => (exclusionSeverity.get(a) ?? 0) - (exclusionSeverity.get(b) ?? 0),
        );
      otherRanked.push(...backfill.slice(0, slotsNeeded - otherRanked.length));
    }
    this.lastExclusions = new Map(
      [...exclusionSeverity].filter(([id]) => id !== selfId && !otherRanked.includes(id)),
    );

    // ── Fix 1 (2026-05-11 R1 派票 stacking hotfix): full-slot
    // enumeration. ──
    //
    // Edward 5/11 20:35 verbatim:「白癡派票 124 123 123? 還有 思考呢?」
    //
    // Root cause (subagent_results/r1_派票_root_cause_2026-05-11.md §2.3):
    // pre-fix rotation only swapped the LAST slot, locking the first
    // (teamSize-1) slots to otherRanked[0..teamSize-2]. For 10p R1
    // teamSize=3 this meant every candidate looked like
    // [self, otherRanked[0], otherRanked[?]] — and at R1 cold start
    // pyramid is fully neutral so otherRanked[0] is always the
    // seat-order-first non-self non-knownEvil player. All 5 R1 leaders
    // ended up proposing teams that included seat 1 + seat 2 (莫德).
    //
    // Fix: enumerate (nearly) all C(K, teamSize-1) combinations of
    // otherRanked, where K is bounded so the combo count stays
    // manageable. We restrict to top K = min(otherRanked.length, 9)
    // (least-suspicious 9) which gives:
    //   - 10p teamSize=3 → C(9,2) = 36 combos
    //   - 10p teamSize=4 → C(9,3) = 84 combos → clipped to MAX_CANDIDATES
    //   - 10p teamSize=5 → C(9,4) = 126 combos → clipped to MAX_CANDIDATES
    //   - 5p teamSize=2  → C(4,1) = 4 combos
    //   - 7p teamSize=3  → C(6,2) = 15 combos
    //
    // After enumeration, sort by sum-of-suspicion (ascending — least
    // suspicious first) so scoring still favours low-suspicion teams,
    // but ties at sum=0 (R1 neutral) get broken downstream by the
    // hash tie-break in decide().
    const MAX_CANDIDATES = 50;
    // `fixedMembers` are seats every candidate must carry (empty except
    // for the evilVouchFollowUp fallback below); combinations fill the
    // remaining slots from `comboRanked`. With `fixedMembers = []` and
    // `comboRanked = otherRanked` this is exactly the enumeration used
    // before 2026-10-13.
    const enumerateTeams = (
      fixedMembers: readonly string[],
      comboRanked: readonly string[],
    ): Candidate[] => {
      const out: Candidate[] = [];
      const slotCount = teamSize - 1 - fixedMembers.length; // free non-self slots
      const TOP_K = Math.min(comboRanked.length, 9);
      const pool = comboRanked.slice(0, TOP_K);

      // Helper: rank-pyramid pair for sorting combos by sum-of-suspicion.
      const combinations: string[][] = [];
      if (slotCount > 0 && pool.length >= slotCount) {
        // Iterative combinations generator (lexicographic over indices).
        const idx = new Array<number>(slotCount);
        for (let i = 0; i < slotCount; i++) idx[i] = i;
        const emit = (): void => {
          combinations.push(idx.map((j) => pool[j]));
        };
        emit();
        for (;;) {
          // Find rightmost index that can be incremented.
          let r = slotCount - 1;
          while (r >= 0 && idx[r] === pool.length - slotCount + r) r--;
          if (r < 0) break;
          idx[r]++;
          for (let s = r + 1; s < slotCount; s++) idx[s] = idx[s - 1] + 1;
          emit();
          // Hard cap on enumeration to avoid pathological growth on
          // larger team sizes. We still sort + take top MAX_CANDIDATES.
          if (combinations.length >= 200) break;
        }
      } else if (slotCount === 0) {
        combinations.push([]);
      }

      // Sort combos ascending by sum-of-pyramid-score (cheap proxy: lower
      // mean suspicion first). At R1 cold start everything sums to the
      // same value; downstream hash tie-break diverges across leaders.
      const sumSusp = (combo: string[]): number => {
        let s = 0;
        for (const id of combo) {
          s += pyramid.scores.get(id) ?? 0.5;
        }
        return s;
      };
      combinations.sort((a, b) => sumSusp(a) - sumSusp(b));

      for (const combo of combinations) {
        if (out.length >= MAX_CANDIDATES) break;
        const team = [selfId, ...fixedMembers, ...combo];
        out.push(this.makeTeamSelectCandidate(team, obs, interp, pyramid));
      }

      // Safety fallback: if enumeration produced nothing (e.g. pool too
      // small after role-specific filtering), keep the legacy "top-(N-1)"
      // single candidate so the pipeline never returns []
      if (out.length === 0) {
        const topN = [selfId, ...fixedMembers, ...comboRanked.slice(0, Math.max(0, slotCount))];
        out.push(this.makeTeamSelectCandidate(topN, obs, interp, pyramid));
      }
      return out;
    };

    let candidates: Candidate[] = enumerateTeams([], otherRanked);

    // ── AgentTuning.teamReuse (2026-10-13 round 3) ──
    // Add the teams that reuse a reference team (itself, self swapped in,
    // grown by one, one-seat swaps), drawn from the same role-filtered pool
    // and sized like the teams above, so the reuse bonus in decide() has
    // them to score; teams the reuse guard refuses are not added. Off → no
    // change.
    if (teamReuseActive(this.baseline.tuning, obs)) {
      const plan = teamReusePlan(obs, this.belief, false, leadConsistentSkip(this.baseline.tuning, obs));
      if (plan && plan.refs.length > 0) {
        const have = new Set(
          candidates.map((c) => (c.action.type === 'team_select' ? [...c.action.teamIds].sort().join(',') : '')),
        );
        const accepts = teamReuseGuard(obs, pyramid, this.belief);
        for (const team of teamReuseCandidateTeams(plan, obs, otherRanked, teamSize, accepts)) {
          if (have.has([...team].sort().join(','))) continue;
          candidates.push(this.makeTeamSelectCandidate(team, obs, interp, pyramid));
        }
      }
    }

    // ── AgentTuning.evilVouchFollowUp (2026-10-13 round 2) ──
    // A red leader keeps its lake word: seats it declared blue go on the
    // team, seats it declared red stay off (the baseline's 硬1 / 硬2 team
    // fixup does the same outside red's decisive window; this rule also
    // inside it, as humans do). The rule is a filter on
    // the usual candidates, so a team that already keeps the word is
    // still the one chosen (scores are per candidate and the hash
    // tie-break keeps its order on a subset). Only when no usual
    // candidate keeps the word are teams built around the vouched seats
    // (review 2026-10-13: building them every time let in combinations
    // the low-suspicion cut had dropped, e.g. three visible reds).
    // Off (or `evilLakeHumanStrategy` off) → no change.
    // AgentTuning.goodVouchFollowUp (2026-10-13 round 3): the same filter
    // for a good leader's own lake word (`GoodLakeFollowUp.goodVouchTeamConstraint`).
    const vouch =
      (evilVouchFollowUpActive(this.baseline.tuning) ? evilVouchTeamConstraint(obs) : null) ??
      (this.baseline.tuning.goodVouchFollowUp ? goodVouchTeamConstraint(obs) : null);
    if (vouch) {
      const fixedMembers = vouch.required
        .filter((id) => id !== selfId)
        .slice(0, Math.max(0, teamSize - 1));
      const banned = new Set(vouch.banned);
      const keepsWord = (c: Candidate): boolean => {
        if (c.action.type !== 'team_select') return false;
        const team = c.action.teamIds;
        return fixedMembers.every((id) => team.includes(id)) && !team.some((id) => banned.has(id));
      };
      const kept = candidates.filter(keepsWord);
      if (kept.length > 0) {
        candidates = kept;
      } else {
        const withoutFixed = otherRanked.filter((id) => !fixedMembers.includes(id));
        const withoutBanned = withoutFixed.filter((id) => !banned.has(id));
        const freeSlots = teamSize - 1 - fixedMembers.length;
        // goodVouchFollowUp (review 2026-10-13): in 7–8 player games
        // Percival's 鐵咬 / inferred-red filters can leave too few seats
        // besides the one he declared red; restore filtered seats (mildest
        // exclusion first, as the 2026-10-10 backfill above) instead of
        // letting the declared-red seat back in. Red leaders: unchanged.
        if (withoutBanned.length < freeSlots && obs.myTeam === 'good') {
          const restore = rankedAll
            .filter((id) => id !== selfId && !fixedMembers.includes(id) && !banned.has(id) && !withoutBanned.includes(id))
            .sort((a, b) => (exclusionSeverity.get(a) ?? 0) - (exclusionSeverity.get(b) ?? 0));
          withoutBanned.push(...restore.slice(0, freeSlots - withoutBanned.length));
        }
        const comboRanked = withoutBanned.length >= freeSlots ? withoutBanned : withoutFixed;
        candidates = enumerateTeams(fixedMembers, comboRanked);
      }
    }

    // ── AgentTuning.redR1Teammate (2026-10-13 round 3) ──
    // Plan 'withTeammate': keep the candidates with exactly one visible
    // teammate (humans put both on 3.2% of R1 teams); the scorer and the
    // hash tie-break pick among them as usual — the R1 mimic-loyal bias is
    // the same for every one of them. See RedR1Teammate.ts. The R1-P1
    // banned seat combos below stay banned: a banned teammate team is no
    // option, and with none left the old rule stands (review 2026-10-13).
    if (r1Plan === 'withTeammate') {
      const r1p1Banned =
        (obs.currentRound ?? 1) === 1 && obs.voteHistory.length === 0
          ? bannedComboSetFor5p(obs.playerCount)
          : new Set<string>();
      const allowed = (c: Candidate): boolean =>
        c.action.type === 'team_select' &&
        visibleTeammatesOn(obs, c.action.teamIds) === 1 &&
        !r1p1Banned.has(canonicalSeatStringForward(c.action.teamIds, obs.allPlayerIds));
      let withOne = candidates.filter(allowed);
      const mate = otherRanked.find((id) => obs.knownEvils.includes(id));
      if (withOne.length === 0 && mate !== undefined) {
        withOne = enumerateTeams(
          [mate],
          otherRanked.filter((id) => !obs.knownEvils.includes(id)),
        ).filter(allowed);
      }
      if (withOne.length > 0) candidates = withOne;
    }

    // ── Edward 2026-05-06 R1-P1 banned-combo filter (5p HR-5/HR-7) ────
    // Mirror baseline `HeuristicAgent.rewriteIfBannedR1P1Combo` semantics
    // in ForwardAgent path: filter out R1-P1 banned canonical seat
    // combos (5p: 12/23/34/45/15; 10p: 123/150/234/678). Forward picks
    // a candidate by score, so banned combos must be PHYSICALLY removed
    // from the candidate set — soft demotion (e.g. -Infinity score)
    // would still surface them when no alternative scores higher.
    //
    // R1-P1 detection: currentRound === 1 AND no prior vote attempts.
    // If after filtering the candidate set is empty (all rotations land
    // on a banned combo), keep the original list as a fallback so the
    // pipeline never collapses; baseline's enforceR1P1Ban will retry
    // the swap downstream.
    const isR1P1 = (obs.currentRound ?? 1) === 1 && obs.voteHistory.length === 0;
    const r1p1BannedSet = isR1P1 ? bannedComboSetFor5p(obs.playerCount) : new Set<string>();
    if (isR1P1) {
      const bannedSet = r1p1BannedSet;
      if (bannedSet.size > 0) {
        const filtered = candidates.filter((c) => {
          if (c.action.type !== 'team_select') return true;
          const canonical = canonicalSeatStringForward(
            c.action.teamIds,
            obs.allPlayerIds,
          );
          return !bannedSet.has(canonical);
        });
        if (filtered.length > 0) candidates = filtered;
      }
    }

    // ── Logic-first batch 1D (2026-10-22): the good leader's team gates ──
    // AgentTuning.mustFailGate (S1-4; INV-T1, K2): no team that must fail in
    // the leader's own view (L1*; any round, the forced fifth proposal too).
    // AgentTuning.teamDominanceGate (S1-3; INV-K1): no team strictly
    // dominated along a declared-blue chain (choosing A ⇒ B ⇒ C). Violating
    // candidates are dropped whenever a compliant one is left — the scorer
    // and the hash tie-break then pick among the rest exactly as before, so
    // a decision that already passed is unchanged. When none is left, every
    // self-inclusive team is checked and the compliant ones become the
    // candidates (one always exists, `LogicGates.ts`), preferring teams that
    // keep the role exclusions above (Merlin's sighted reds, Percival's
    // thumbs / 鐵咬) and the leader's own lake word, then low suspicion.
    if (obs.myTeam === 'good' && anyGate(this.gates)) {
      const view = certaintyFor(obs);
      const round = obs.currentRound ?? 1;
      const passes = (c: Candidate): boolean =>
        c.action.type !== 'team_select' || teamGateBreach(obs, view, c.action.teamIds, round, this.gates) === null;
      const kept = candidates.filter(passes);
      if (kept.length > 0) {
        candidates = kept;
      } else {
        const vouchRule = this.baseline.tuning.goodVouchFollowUp ? goodVouchTeamConstraint(obs) : null;
        const excluded = new Set([...exclusionSeverity.keys()].filter((id) => id !== selfId));
        const rank = (team: readonly string[]): number => {
          let r = team.filter((id) => excluded.has(id)).length;
          if (vouchRule) {
            r += vouchRule.required.filter((id) => !team.includes(id)).length;
            r += vouchRule.banned.filter((id) => team.includes(id)).length;
          }
          return r;
        };
        const teams = compliantTeams(obs, view, teamSize, this.gates, {
          rank,
          score: (id) => pyramid.scores.get(id) ?? 0.5,
          allowed: r1p1BannedSet.size > 0
            ? (team: readonly string[]): boolean => !r1p1BannedSet.has(canonicalSeatStringForward(team, obs.allPlayerIds))
            : undefined,
        });
        if (teams.length > 0) {
          candidates = teams
            .slice(0, MAX_CANDIDATES)
            .map((team) => this.makeTeamSelectCandidate(team, obs, interp, pyramid));
        }
      }
    }

    // `goodLeaderWorldPick`: the team that passes most often over the consistent worlds is always a candidate
    // (if no gate bars it); the scorer adds weight × pass chance to every candidate.
    const worldPick = goodLeaderWorldPickFor(this.baseline.tuning, obs, pyramid);
    if (worldPick) {
      const best = worldPick.best(teamSize);
      const view = certaintyFor(obs);
      if (best && teamGateBreach(obs, view, best, obs.currentRound ?? 1, this.gates) === null
        && !candidates.some((c) => c.action.type === 'team_select' && sameTeam(c.action.teamIds, best))) {
        candidates.push(this.makeTeamSelectCandidate(best, obs, interp, pyramid));
      }
    }

    return candidates;
  }

  private makeTeamSelectCandidate(
    teamIds: string[],
    obs: PlayerObservation,
    interp: InterpretationResult,
    pyramid: PyramidScores,
  ): Candidate {
    const signals = buildTeamSignals(teamIds, obs, pyramid, this.lakeRuleCheck(obs), passRankApplies(this.baseline.tuning.teamPassRank, obs, 'team_select'));
    return {
      action: { type: 'team_select', teamIds: [...teamIds] },
      description: `team [${teamIds.join(',')}]`,
      signals,
    };
  }

  /**
   * `teamDominanceGate` on, good seat: the strict 硬1 / 硬2 check of the
   * seat's own view (`findTeamHardRuleViolations` with chain closure and
   * strict dominance) for `CandidateSignals.violatesLakeRules`; otherwise
   * none (the signal stays false, as before batch 1D).
   */
  private lakeRuleCheck(obs: PlayerObservation): ((team: readonly string[]) => boolean) | undefined {
    if (!this.gates.teamDominance || obs.myTeam !== 'good') return undefined;
    const view = certaintyFor(obs);
    const chain = analyzeLakeChain(obs);
    const round = obs.currentRound ?? 1;
    return (team) => findTeamHardRuleViolations(chain, team, { view, round }).length > 0;
  }

  private generateTeamVoteCandidates(
    obs: PlayerObservation,
    interp: InterpretationResult,
    pyramid: PyramidScores,
  ): Candidate[] {
    const proposedTeam = obs.proposedTeam ?? [];
    const base = buildTeamSignals(proposedTeam, obs, pyramid, this.lakeRuleCheck(obs), passRankApplies(this.baseline.tuning.teamPassRank, obs, 'team_vote'));
    // Round 23 (red) `redSelfOnTeam`: a red on the team is a red on the team — the scorer's red count leaves the voter out, so a
    // lone Mordred read his own team as one without a red and rejected it (R3+; Oberon has his own vote rules).
    // Round 25 `redSelfOnTeamHalf` (第 1C 節): the same for half of the states (seat, round, attempt, team hash).
    const selfRedOn = this.baseline.tuning.redSelfOnTeam || (this.baseline.tuning.redSelfOnTeamHalf && halfOf(`${obs.myPlayerId}|${obs.currentRound ?? 1}|${obs.failCount ?? 0}|${[...proposedTeam].sort().join(',')}|redselfonteam`));
    // Round 27 `oberonSelfOnTeam`: Oberon too (audit (b): he inner-blacked his own team, then re-proposed it as leader).
    const oberonSelf = this.baseline.tuning.oberonSelfOnTeam && obs.myRole === 'oberon';
    const selfRed = (oberonSelf || (selfRedOn && obs.myRole !== 'oberon')) && obs.myTeam === 'evil'
      && proposedTeam.includes(obs.myPlayerId) && (obs.currentRound ?? 1) >= 3 && (obs.failCount ?? 0) < 4;
    const signals = selfRed ? { ...base, includesKnownEvil: true, numKnownEvilOnTeam: base.numKnownEvilOnTeam + 1 } : base;

    return [
      {
        action: { type: 'team_vote', vote: true },
        description: 'approve proposed team',
        signals,
      },
      {
        action: { type: 'team_vote', vote: false },
        // Reject inverts most signals — the scorer treats reject as
        // "don't push this team forward", reading the same signals
        // with inverted purpose alignment.
        description: 'reject proposed team',
        signals,
      },
    ];
  }

  private generateQuestVoteCandidates(
    obs: PlayerObservation,
    _interp: InterpretationResult,
    _pyramid: PyramidScores,
  ): Candidate[] {
    // Quest vote candidates are simple binary; signals carry whether
    // self is on team (always true here) and faction info.
    const signals: CandidateSignals = {
      avgSuspicion: 0,
      maxSuspicion: 0,
      includesKnownEvil: false,
      includesSelf: true,
      violatesLakeRules: false,
      numKnownEvilOnTeam: 0,
      merlinProbForTarget: 0,
    };
    return [
      {
        action: { type: 'quest_vote', vote: 'success' },
        description: 'play success',
        signals,
      },
      {
        action: { type: 'quest_vote', vote: 'fail' },
        description: 'play fail',
        signals,
      },
    ];
  }

  private generateAssassinateCandidates(
    obs: PlayerObservation,
    interp: InterpretationResult,
    pyramid: PyramidScores,
  ): Candidate[] {
    const candidates: Candidate[] = [];
    const allEvilSet = new Set(obs.allEvilIds ?? obs.knownEvils);
    for (const target of obs.allPlayerIds) {
      if (target === obs.myPlayerId) continue;
      const mind = interp.mindBy.get(target);
      const merlinProb = mind?.predictedRoleProb.merlin ?? 0;
      const targetSuspicion = pyramid.scores.get(target) ?? 0.5;
      candidates.push({
        action: { type: 'assassinate', targetId: target },
        description: `assassinate ${target}`,
        signals: {
          avgSuspicion: targetSuspicion,
          maxSuspicion: targetSuspicion,
          includesKnownEvil: allEvilSet.has(target),
          includesSelf: false,
          violatesLakeRules: false,
          numKnownEvilOnTeam: allEvilSet.has(target) ? 1 : 0,
          merlinProbForTarget: merlinProb,
        },
      });
    }
    return candidates;
  }
}

// ── Step 4: scoring ─────────────────────────────────────────────
/**
 * Score a candidate against the purpose vector.
 *
 * Score = Σ (purpose_weight_i * purpose_alignment_i)
 *
 * Each purpose has an alignment function that maps the candidate's
 * `signals` + the `obs` + `interp` into [-1, 1]. Positive = candidate
 * advances purpose; negative = candidate hurts purpose.
 *
 * Per-role bias (`roleSignals` optional):
 *   When provided, role-specific deltas from `RoleStrategy.applyRoleBias`
 *   are summed onto the generic alignment vector BEFORE the dot product.
 *   This keeps role asymmetries (派西 wizard A/B, 莫德 R1-leader, etc.)
 *   isolated from the round-aware purpose weights.
 *
 *   Backward-compatible: omitting `roleSignals` reverts to pure generic
 *   alignment (test helpers and pre-Phase-2 callers stay unbroken).
 *
 * Exported for unit testing.
 */
export function scoreCandidate(
  candidate: Candidate,
  purposes: PurposeVector,
  obs: PlayerObservation,
  interp: InterpretationResult,
  roleSignals?: RoleSignals,
): number {
  const a = computePurposeAlignment(candidate, obs, interp);
  let score = 0;

  // 6 角色 Phase 2 — sum role-specific bias deltas onto the generic
  // alignment vector before the purpose-weighted dot product.
  let bias: RoleBiasDelta = {};
  if (roleSignals !== undefined) {
    bias = computeRoleBias(candidate, obs, roleSignals);
  }
  for (const k of PURPOSE_KEYS) {
    const aligned = (a[k] ?? 0) + (bias[k] ?? 0);
    // Clamp the combined value back into [-1, 1] so a single role
    // override cannot saturate the score across multiple purposes.
    const clamped = aligned > 1 ? 1 : aligned < -1 ? -1 : aligned;
    score += (purposes[k] ?? 0) * clamped;
  }
  return score;
}

/**
 * Resolve the per-role candidate-bias delta. Pure projection — no IO.
 *
 * Composes:
 *   1. Pre-computed candidate signals (from `buildTeamSignals`).
 *   2. Role-specific signals (from `getRoleSignals(obs)`).
 *   3. Wizard A/B inclusion derived from candidate team list (Percival).
 *   4. Assassinate target identity vs `allEvilIds` / Oberon.
 *
 * Exported for unit tests.
 */
export function computeRoleBias(
  candidate: Candidate,
  obs: PlayerObservation,
  roleSignals: RoleSignals,
): RoleBiasDelta {
  const action = candidate.action;
  const s = candidate.signals;

  // Wizard inclusion derived from team list (Percival only consumes).
  let teamIncludesPercivalA = false;
  let teamIncludesPercivalB = false;
  if (action.type === 'team_select') {
    if (roleSignals.percivalA) {
      teamIncludesPercivalA = action.teamIds.includes(roleSignals.percivalA);
    }
    if (roleSignals.percivalB) {
      teamIncludesPercivalB = action.teamIds.includes(roleSignals.percivalB);
    }
  } else if (action.type === 'team_vote') {
    const team = obs.proposedTeam ?? [];
    if (roleSignals.percivalA) {
      teamIncludesPercivalA = team.includes(roleSignals.percivalA);
    }
    if (roleSignals.percivalB) {
      teamIncludesPercivalB = team.includes(roleSignals.percivalB);
    }
  }

  // Assassinate target classification.
  let targetIsKnownAlly = false;
  let targetIsOberon = false;
  if (action.type === 'assassinate') {
    const allEvilSet = new Set(obs.allEvilIds ?? obs.knownEvils);
    const knownAllySet = new Set(obs.knownEvils);
    targetIsKnownAlly = knownAllySet.has(action.targetId);
    // Oberon = evil per `allEvilIds` but NOT in `knownEvils` (lone wolf).
    targetIsOberon =
      allEvilSet.has(action.targetId) && !knownAllySet.has(action.targetId);
  }

  return applyRoleBias(obs.myRole, action, obs, {
    numKnownEvilOnTeam: s.numKnownEvilOnTeam,
    avgSuspicion: s.avgSuspicion,
    includesKnownEvil: s.includesKnownEvil,
    merlinProbForTarget: s.merlinProbForTarget,
    teamIncludesPercivalA,
    teamIncludesPercivalB,
    merlinHidingFromAssassin: roleSignals.merlinHidingFromAssassin,
    morganaBetrayal: roleSignals.morganaBetrayal,
    percivalNoThumbsR1: roleSignals.percivalNoThumbsR1 === true,
    mordredR1Leader: roleSignals.mordredR1Leader,
    targetIsKnownAlly,
    targetIsOberon,
    oberonMissionParticipatedBefore: roleSignals.oberonMissionParticipatedBefore,
    oberonFailedInMission: roleSignals.oberonFailedInMission,
  });
}

/**
 * Per-purpose alignment in [-1, 1]. Pure projection — no IO.
 *
 * Exported for unit tests.
 */
export function computePurposeAlignment(
  candidate: Candidate,
  obs: PlayerObservation,
  interp: InterpretationResult,
): PurposeVector {
  const s = candidate.signals;
  const action = candidate.action;
  const isApprove = action.type === 'team_vote' && action.vote === true;
  const isReject = action.type === 'team_vote' && !action.vote;
  const isQuestFail = action.type === 'quest_vote' && action.vote === 'fail';
  const isQuestSuccess = action.type === 'quest_vote' && action.vote === 'success';
  const isAssassinate = action.type === 'assassinate';
  const isTeamSelect = action.type === 'team_select';

  // Suspicion-weighted alignment helpers.
  // `teamPassRank`: one fail card sinks the mission, so a team is as good as its chance to pass, not its
  // average suspicion — ranked against the other teams of the same size (see `teamPassRanks`).
  const lowSuspicion = s.passRank !== undefined ? 2 * s.passRank - 1 : 1 - 2 * s.avgSuspicion; // [1 .. -1]
  const highSuspicion = -lowSuspicion;

  // For team_vote: approve aligns with the team's signals; reject
  // inverts. Use a sign multiplier so reject inverts every alignment.
  const voteSign = isReject ? -1 : 1;
  // For quest_vote: success aligns with three blue; fail aligns with three red.
  const questBlueSign = isQuestSuccess ? 1 : isQuestFail ? -1 : 0;
  const questRedSign = isQuestSuccess ? -1 : isQuestFail ? 1 : 0;

  // ── threeBlueWins: clean teams good, fails bad
  let threeBlueWins = 0;
  if (isTeamSelect) threeBlueWins = lowSuspicion - (s.numKnownEvilOnTeam > 0 ? 1.5 : 0);
  else if (isApprove) threeBlueWins = lowSuspicion - (s.numKnownEvilOnTeam > 0 ? 1.5 : 0);
  else if (isReject) threeBlueWins = highSuspicion + (s.numKnownEvilOnTeam > 0 ? 1.5 : 0);
  else if (questBlueSign !== 0) threeBlueWins = questBlueSign;

  // ── threeRedWins: dirty teams good (evil POV), fails good
  let threeRedWins = 0;
  if (isTeamSelect) threeRedWins = (s.numKnownEvilOnTeam > 0 ? 1 : -0.5) + 0.3 * highSuspicion;
  else if (isApprove) threeRedWins = (s.numKnownEvilOnTeam > 0 ? 1 : -0.5);
  else if (isReject) threeRedWins = (s.numKnownEvilOnTeam > 0 ? -1 : 0.3);
  else if (questRedSign !== 0) threeRedWins = questRedSign;

  // ── hideMerlin (good POV — merlin protects self, also for loyal who
  //    wants to keep merlin alive): reject obvious-known-evil teams,
  //    but also avoid being the ONLY rejecter on close votes (proxy:
  //    avoid extreme suspicion alignment). Approximated: align with
  //    lowSuspicion but moderate the swing.
  let hideMerlin = 0;
  if (isApprove) hideMerlin = 0.3 * lowSuspicion;
  else if (isReject) hideMerlin = 0.3 * highSuspicion;
  else if (isTeamSelect) hideMerlin = 0.3 * lowSuspicion - 0.5 * (s.numKnownEvilOnTeam > 0 ? 1 : 0);
  else if (questBlueSign !== 0) hideMerlin = questBlueSign * 0.5;

  // ── findMerlin (assassin / morgana POV): correlate with high merlin prob
  let findMerlin = 0;
  if (isAssassinate) findMerlin = 2 * (s.merlinProbForTarget - 0.5);

  // ── mimicMerlin (morgana POV): act like merlin would — push clean teams
  let mimicMerlin = 0;
  if (isApprove) mimicMerlin = 0.5 * lowSuspicion;
  else if (isReject) mimicMerlin = 0.5 * highSuspicion;
  else if (isTeamSelect) mimicMerlin = 0.5 * lowSuspicion;
  else if (isQuestSuccess) mimicMerlin = 0.5; // morgana plays success early to mimic
  else if (isQuestFail) mimicMerlin = -0.5;

  // ── hidePercival (percival POV): avoid actions that out you as percival.
  //    Proxy: don't take overly-anti-suspect actions early.
  let hidePercival = 0;
  if (isReject) hidePercival = -0.2; // rejecting a clean team outs you
  else if (isApprove) hidePercival = 0.1;

  // ── hideFromMerlin (mordred POV / minion): avoid being on the most
  //    obvious evil-mass team; avoid suspicion-spiking selects.
  let hideFromMerlin = 0;
  if (isApprove) hideFromMerlin = 0.3 * lowSuspicion;
  else if (isReject) hideFromMerlin = 0.3 * highSuspicion;
  else if (isTeamSelect) hideFromMerlin = -0.5 * highSuspicion;
  else if (isQuestSuccess) hideFromMerlin = 0.3; // play success early to look loyal
  else if (isQuestFail) hideFromMerlin = -0.3;

  // ── avoidFriendlyFire (oberon POV): don't assassinate own team if
  //    we somehow reach assassination; don't quest-fail with another
  //    evil already failing (heuristic — public failCount ≥ required).
  let avoidFriendlyFire = 0;
  if (isAssassinate && s.includesKnownEvil) avoidFriendlyFire = -1;
  else if (isAssassinate) avoidFriendlyFire = 0.2;

  // ── findGoodTeam (loyal POV — no merlin info, lean conservative)
  let findGoodTeam = 0;
  if (isTeamSelect) findGoodTeam = lowSuspicion;
  else if (isApprove) findGoodTeam = lowSuspicion;
  else if (isReject) findGoodTeam = highSuspicion;

  // ── dontOverPushRed (merlin POV — avoid exposing self):
  //    penalise extreme anti-red votes; reward moderation.
  let dontOverPushRed = 0;
  if (isReject && s.numKnownEvilOnTeam === 0) dontOverPushRed = -0.5;
  else if (isApprove) dontOverPushRed = 0.2;

  // ── forceMerlinKill (assassin late-game): assassinate the most
  //    likely merlin candidate.
  let forceMerlinKill = 0;
  if (isAssassinate) forceMerlinKill = s.merlinProbForTarget;

  // Apply voteSign for actions that have natural inversion semantics.
  // (Only purposes whose direction depends on approve vs reject are
  // already handled above — voteSign retained for clarity / future use.)
  void voteSign;

  const aligned: MutablePurposeVector = {
    threeBlueWins: clamp(threeBlueWins),
    threeRedWins: clamp(threeRedWins),
    hideMerlin: clamp(hideMerlin),
    findMerlin: clamp(findMerlin),
    mimicMerlin: clamp(mimicMerlin),
    hidePercival: clamp(hidePercival),
    hideFromMerlin: clamp(hideFromMerlin),
    avoidFriendlyFire: clamp(avoidFriendlyFire),
    findGoodTeam: clamp(findGoodTeam),
    dontOverPushRed: clamp(dontOverPushRed),
    forceMerlinKill: clamp(forceMerlinKill),
  };
  return aligned;
}

/**
 * True when `teamIds` is a legal proposal for the current round: exact
 * quest size, no duplicates, every id a seated player.
 */
function isLegalTeam(teamIds: readonly string[], obs: PlayerObservation): boolean {
  const teamSize = AVALON_CONFIG[obs.playerCount]?.questTeams[obs.currentRound - 1];
  if (teamSize === undefined || teamIds.length !== teamSize) return false;
  if (new Set(teamIds).size !== teamIds.length) return false;
  const seated = new Set(obs.allPlayerIds);
  return teamIds.every((id) => seated.has(id));
}

function clamp(x: number): number {
  if (x > 1) return 1;
  if (x < -1) return -1;
  return x;
}

// ── Helper: build CandidateSignals for a team ───────────────────
function buildTeamSignals(
  teamIds: readonly string[],
  obs: PlayerObservation,
  pyramid: PyramidScores,
  lakeRules?: (team: readonly string[]) => boolean,
  passRank = false,
): CandidateSignals {
  if (teamIds.length === 0) {
    return {
      avgSuspicion: 0.5,
      maxSuspicion: 0.5,
      includesKnownEvil: false,
      includesSelf: false,
      violatesLakeRules: false,
      numKnownEvilOnTeam: 0,
      merlinProbForTarget: 0,
    };
  }
  let sum = 0;
  let max = 0;
  let includesKnownEvil = false;
  let includesSelf = false;
  let knownEvilCount = 0;
  // S1-1 (`beliefCertainFacts`, batch 1C): a red the viewer can *prove*
  // (the pyramid's layer-1 pins — role sight plus the certainty layer's
  // certain reds, the viewer itself aside) counts like a red it can see;
  // off, only the role sight.
  const knownEvilSet = pyramid.certainty
    ? new Set([...pyramid.hardRed].filter((id) => id !== obs.myPlayerId))
    : new Set(obs.knownEvils);
  for (const id of teamIds) {
    const s = pyramid.scores.get(id) ?? 0.5;
    sum += s;
    if (s > max) max = s;
    if (id === obs.myPlayerId) includesSelf = true;
    if (knownEvilSet.has(id)) {
      includesKnownEvil = true;
      knownEvilCount++;
    }
  }
  return {
    avgSuspicion: sum / teamIds.length,
    maxSuspicion: max,
    includesKnownEvil,
    includesSelf,
    // Before batch 1D lake-rule detection was left to the baseline (which
    // the production R3+ path never reached). With `teamDominanceGate` on a
    // good seat's strict 硬1 / 硬2 check fills it (`lakeRuleCheck`); the
    // gates themselves act in candidate generation and the vote gate, so
    // the scorer does not read it.
    violatesLakeRules: lakeRules ? lakeRules(teamIds) : false,
    numKnownEvilOnTeam: knownEvilCount,
    merlinProbForTarget: 0,
    ...(passRank ? { passRank: teamPassRanks(obs, pyramid, knownEvilSet).rankOf(teamIds) } : {}),
  };
}

/**
 * Whether the `teamPassRank` scope (see `AgentTuning.teamPassRank`) covers this decision: 1 every team
 * select and vote, 2 votes only, 3 match point only (the next failed mission is red's third), 4 match-point
 * votes only.
 */
export function passRankApplies(scope: number, obs: PlayerObservation, decision: 'team_select' | 'team_vote'): boolean {
  if (scope <= 0) return false;
  const matchPoint = (obs.questResults ?? []).filter((r) => r === 'fail').length >= 2;
  switch (scope) {
    case 1: return true;
    case 2: return decision === 'team_vote';
    case 3: return matchPoint;
    case 4: return matchPoint && decision === 'team_vote';
    default: return false;
  }
}

/**
 * P(fewer than `need` reds on `team`) with each seat red independently with `p(id)` — a red is assumed to
 * play its fail card. Exported for tests.
 */
export function teamPassProb(team: readonly string[], p: (id: string) => number, need: number): number {
  let dist = [1]; // dist[k] = P(k reds so far)
  for (const id of team) {
    const q = Math.min(1, Math.max(0, p(id)));
    const next = new Array<number>(dist.length + 1).fill(0);
    dist.forEach((v, k) => { next[k] += v * (1 - q); next[k + 1] += v * q; });
    dist = next;
  }
  return dist.slice(0, need).reduce((a, b) => a + b, 0);
}

const passRankCache = new WeakMap<PlayerObservation, { pyramid: PyramidScores; rankOf: (team: readonly string[]) => number }>();

/**
 * The pass-probability rank of every legal team of the current round's size, from the viewer's red
 * probabilities: a seat it can prove red (or sees red) = 1, itself on the good side = 0, everyone else the
 * pyramid score. `rankOf(team)` = share of teams that pass less often (ties count half). Cached per
 * observation: one table serves every candidate of a decision.
 */
function teamPassRanks(obs: PlayerObservation, pyramid: PyramidScores, knownEvil: ReadonlySet<string>) {
  const hit = passRankCache.get(obs);
  if (hit && hit.pyramid === pyramid) return hit;
  const round = obs.currentRound ?? 1;
  const size = AVALON_CONFIG[obs.playerCount]?.questTeams[round - 1] ?? 0;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired?.[round - 1] ?? 1;
  const p = (id: string): number =>
    knownEvil.has(id) ? 1 : id === obs.myPlayerId && obs.myTeam === 'good' ? 0 : pyramid.scores.get(id) ?? 0.5;
  const all: number[] = [];
  const ids = obs.allPlayerIds;
  const pick: string[] = [];
  const walk = (from: number): void => {
    if (pick.length === size) { all.push(teamPassProb(pick, p, need)); return; }
    for (let i = from; i <= ids.length - (size - pick.length); i++) { pick.push(ids[i]); walk(i + 1); pick.pop(); }
  };
  if (size > 0) walk(0);
  all.sort((a, b) => a - b);
  const rankOf = (team: readonly string[]): number => {
    if (all.length === 0) return 0.5;
    const x = teamPassProb(team, p, need);
    const eps = 1e-12;
    let below = 0; let equal = 0;
    for (const v of all) { if (v < x - eps) below++; else if (v <= x + eps) equal++; }
    return (below + equal / 2) / all.length;
  };
  const entry = { pyramid, rankOf };
  passRankCache.set(obs, entry);
  return entry;
}

function sameTeam(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

// Per observation: the pyramid is a pure function of (observation, belief switches), one agent per cache user.
const worldPickCache = new WeakMap<PlayerObservation, WorldPickTable>();
interface WorldPickTable { weight: number; pass: (team: readonly string[]) => number; best: (size: number) => string[] | null }

/**
 * `goodLeaderWorldPick` (good leader, R3+): P(team passes) over the viewer's consistent worlds (L1*), each
 * world weighted by the pyramid (Π p over its reds × Π (1 − p) over its goods, p clamped to [0.02, 0.98]).
 * `best(size)` = the team with the viewer on it that passes most often. Null when off or not applicable.
 * Exported for tests.
 */
export function goodLeaderWorldPickFor(tuning: Readonly<{ goodLeaderWorldPick: number }>, obs: PlayerObservation, pyramid: PyramidScores): WorldPickTable | null {
  if (!(tuning.goodLeaderWorldPick > 0) || obs.myTeam !== 'good' || (obs.currentRound ?? 1) < 3) return null;
  const hit = worldPickCache.get(obs);
  if (hit) return hit;
  const view = certaintyFor(obs);
  const worlds = view.worlds('L1*');
  const ids = obs.allPlayerIds;
  const p = ids.map((id) => Math.min(0.98, Math.max(0.02, pyramid.scores.get(id) ?? 0.5)));
  const weights = worlds.map((w) => ids.reduce((acc, _id, i) => acc * ((w >> i) & 1 ? p[i] : 1 - p[i]), 1));
  const total = weights.reduce((a, b) => a + b, 0);
  const round = obs.currentRound ?? 1;
  const need = AVALON_CONFIG[obs.playerCount]?.questFailsRequired?.[round - 1] ?? 1;
  const popcount = (x: number): number => { let c = 0; while (x) { x &= x - 1; c++; } return c; };
  const pass = (team: readonly string[]): number => {
    if (total <= 0) return 0;
    const m = view.maskOf(team);
    let s = 0;
    worlds.forEach((w, i) => { if (popcount(w & m) < need) s += weights[i]; });
    return s / total;
  };
  const best = (size: number): string[] | null => {
    const others = ids.filter((id) => id !== obs.myPlayerId);
    let bestTeam: string[] | null = null; let bestP = -1;
    const pick: string[] = [];
    const walk = (from: number): void => {
      if (pick.length === size - 1) {
        const team = [obs.myPlayerId, ...pick];
        const v = pass(team);
        if (v > bestP + 1e-12) { bestP = v; bestTeam = team; }
        return;
      }
      for (let i = from; i <= others.length - (size - 1 - pick.length); i++) { pick.push(others[i]); walk(i + 1); pick.pop(); }
    };
    if (size >= 1) walk(0);
    return bestTeam;
  };
  const table = { weight: tuning.goodLeaderWorldPick, pass, best };
  worldPickCache.set(obs, table);
  return table;
}

// ── Re-exports for tests ────────────────────────────────────────
export {
  PURPOSE_KEYS,
  zeroPurposeVector,
  normalizePurpose,
  roundT,
  lerp,
};
