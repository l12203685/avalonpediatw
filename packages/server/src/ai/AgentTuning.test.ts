import { describe, it, expect, afterEach } from 'vitest';
import {
  AGENT_TUNING_ENV,
  AGENT_TUNING_KEYS,
  DEFAULT_AGENT_TUNING,
  LEGACY_AGENT_TUNING,
  describeAgentTuning,
  getDefaultAgentTuning,
  humanQuestCardRule,
  parseTuningFlag,
  resolveAgentTuning,
  tuningFromEnv,
} from './AgentTuning';
import { isConsensusKeyRB } from './consensus/consensusTuning';
import type { PlayerObservation } from './types';
import { isWikiCovKeyWC } from './wikicov/wikiCoverageTuning';

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];

function obs(partial: Partial<PlayerObservation>): PlayerObservation {
  return {
    myPlayerId: 'P1',
    myRole: 'assassin',
    myTeam: 'evil',
    playerCount: 10,
    allPlayerIds: IDS,
    knownEvils: ['P2', 'P3'],
    currentRound: 4,
    currentLeader: 'P1',
    failCount: 0,
    // 1-1: nobody listening. A real R4 is always 2-1 / 1-2 (someone is
    // listening), so the R4 success branch never fires in a standard game;
    // the fixture keeps the pure rule testable.
    questResults: ['success', 'fail'],
    gamePhase: 'quest_vote',
    voteHistory: [],
    questHistory: [],
    proposedTeam: ['P1', 'P4', 'P5', 'P6', 'P7'],
    ...partial,
  };
}

describe('AgentTuning — flags', () => {
  const saved = new Map<string, string | undefined>();
  afterEach(() => {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    saved.clear();
  });
  const setEnv = (k: string, v: string | undefined): void => {
    if (!saved.has(k)) saved.set(k, process.env[k]);
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  };

  it('legacy tuning has every switch off', () => {
    expect(LEGACY_AGENT_TUNING.r3NormalVotePrior).toBe(0);
    expect(LEGACY_AGENT_TUNING.teamPassRank).toBe(0);
    // Round 56b: a numeric switch (the conventions the tremble softens), 0 in the legacy table.
    expect(LEGACY_AGENT_TUNING.trembleConventions56b).toBe(0);
    for (const key of AGENT_TUNING_KEYS) {
      if (isConsensusKeyRB(key)) { expect(LEGACY_AGENT_TUNING.consensusLayerRB).toBe(0); continue; }
      if (key === 'trembleConventions56b') continue;
      // Issue #488 的規則面（位元）：舊表 0 = 關
      if (key === 'rules488') { expect(LEGACY_AGENT_TUNING[key]).toBe(0); continue; }
      // 百科覆蓋的數值開關（wikicov/wikiCoverageTuning.ts）：舊表 0 = 關
      if (isWikiCovKeyWC(key)) { expect(LEGACY_AGENT_TUNING[key]).toBe(0); continue; }
      if (!['r3NormalVotePrior', 'teamPassRank', 'goodLeaderWorldPick', 'redHideEarly', 'redCleanApprove', 'merlinCoverRate', 'goodCleanVote', 'goodCleanVoteMaxAttempt', 'goodCleanVoteOnce', 'redStackRatio', 'redDivisionVote', 'redFavoriteMate', 'goodCleanLead', 'loyalMerlinRead', 'assassinMerlinVotes', 'assassinVoteModel', 'assassinLakeRead', 'assassinLeadRead', 'merlinVoteCover', 'merlinLoyalCover', 'beliefBotTables', 'merlinNormalVote', 'redNormalVote', 'goodTailVote', 'goodKeyVote', 'assassinVoteEps', 'redHideR1', 'goodTailVotePercival', 'redHideR1Who', 'redKeyWhite', 'redCleanWhite', 'merlinReuseNorm', 'assassinReuseRead', 'redHideReuse', 'merlinReuseSkip', 'goodKeyVoteHalf', 'merlinDoomedPublic', 'assassinDoomedRead', 'merlinDoomedAvoid', 'merlinDoomedAvoidMix', 'goodR4TwoFail', 'goodTailCleanR3', 'goodReuseExact', 'goodLeadConsistent', 'beliefBiteCell', 'oberonBiteReject', 'redLeadConsistent', 'redReuseExact', 'redMatchPointApprove', 'goodVoteAlt', 'loyalTailWhite', 'loyalTailWhiteLambda', 'beliefTemper', 'beliefStrongParts', 'redHideR4Solo', 'redHumanVote', 'mpTailWhite', 'beliefLeadTemper', 'mordredSoloApprove', 'redTailVote', 'redLakeHuman', 'loyalR2Reuse', 'goodLakeEntropy', 'goodLakeChain', 'goodLakeChainFuture', 'goodOnTeamSuspect', 'goodOnTeamSuspectKey', 'beliefRecursive', 'goodBayesVote', 'goodBayesBad', 'goodBayesBadKey', 'goodBayesGood', 'goodBayesGoodKey', 'loyalR1Spread', 'beliefLeadRecursive', 'loyalFlowPick', 'beliefRecursiveLeadScope', 'beliefLeadBlend', 'loyalR2View', 'loyalR2ViewKeep', 'loyalSetPick', 'percivalThumbSure', 'ownView', 'ownViewScope', 'ownViewKeep', 'ownViewRounds', 'percivalThumbRead', 'goodOnTeamState', 'goodReuseWhite', 'goodFourthWhite', 'merlinOwnWhite', 'percivalMerlinWhite', 'merlinFlowFollow', 'goodLakeHuman', 'goodEarlyVote', 'goodR4White', 'merlinOnTeamOwn', 'loyalTailWhiteLastTau', 'goodBayesR4Kept', 'goodBayesFsReuse', 'merlinPublicPipeline', 'goodLake39', 'percivalRead39', 'percivalCarry39', 'loyalLakePair', 'percivalLakeGuard39', 'percivalThumbVote40', 'beliefLakeCal40', 'vote40OnL', 'vote40OnP', 'vote40OnM', 'vote40OffL', 'vote40OffP', 'vote40OffM', 'vote40KeyOnL', 'vote40KeyOnP', 'vote40KeyOnM', 'vote40KeyOffL', 'vote40KeyOffP', 'vote40KeyOffM', 'vote40R5OnL', 'vote40R5OnP', 'vote40R5OnM', 'vote40R5OffL', 'vote40R5OffP', 'vote40R5OffM', 'vote40TailL', 'vote40TailP', 'vote40TailM', 'goodLake41', 'beliefLakeIso41', 'beliefRecalib', 'beliefConventionTremble', 'merlinKeyApprove41', 'merlinKeyApprove42', 'loyalLakeHolderP42', 'beliefPendingSkip43', 'beliefLakePick45', 'tailRedNoVouch45', 'assassinTailRead45', 'redLeadOff45', 'redRankOrderR2Fix45', 'missedOpp47', 'standing47', 'respectRead47', 'r1SuccessTrust47', 'lakePlanLead47', 'goodCleanLeadR4Fix47', 'loyalRationality50', 'lakePickSuspicion50', 'assassinDerivability50', 'redLakeDisguise50', 'r1ReuseRate49', 'goodCleanLeadR4Fix49', 'earlyWhite49', 'earlyWhite49Mix', 'leaderOppVote51', 'leaderOppVote51Delta', 'leaderOppVote51DeltaOut', 'leaderOppVoteRed51', 'lakeUntainted51', 'tailClean52', 'merlinKnownRed54', 'failedReuse54', 'copyDiscount55', 'copyRepeat55b', 'copyFreq55b', 'missionJoint56', 'goLike56', 'missionRole56', 'exactPick53', 'viewpoint53', 'viewpointPow53', 'blueVoteTemper57', 'merlinPublicThumb58', 'merlinPublicThumbScope58', 'merlinOwnRank58', 'onTeamVote59', 'onTeamVote59R3', 'tailRead62', 'merlinForecast64', 'merlinForcedThumbGate64', 'oberonR1AlwaysFail64', 'redCrowdWhite65', 'redStackRate65', 'r2InnerBlack66', 'r2InnerBlack66Roles', 'r2InnerBlack66Mix', 'redEarlyBlack67', 'redEarlyBlack67Scope', 'lakeChain68', 'lakeChain68Good', 'lakeChain68Scope', 'lakeChain68Roles', 'lakeChain68Mix', 'missionScore68', 'redKeyCrowd69', 'redKeyCrowd69Tau', 'r5Lead70', 'r5Lead70Temper', 'r2Lead72', 'r2Lead72Temper', 'assassinSight71', 'assassinNeedTwo73', 'assassinWorldLine75', 'assassinWorldLineOwn75', 'onTeamR4Key76', 'onTeamR4Open76', 'onTeamR4Soft76', 'onTeamR4Prov76', 'r4KeyFail78', 'r4KeyFail78Roles', 'redPairOne78', 'redPairOne78Who', 'redPairAlways78', 'percivalNoInfo74', 'thumbBlend74', 'merlinCover77', 'merlinCoverScope77', 'merlinLoyalFree80', 'merlinLoyalFreeScope80', 'merlinTierCover82', 'merlinTierCoverScope82', 'merlinLakeMix82', 'merlinGatedThumb83', 'merlinGatedThumbA83', 'merlinGatedThumbB83', 'merlinGatedThumbLake83', 'merlinGatedThumbScope83', 'merlinInnerBlackShield87', 'merlinInnerBlackShieldTemp87', 'merlinInnerBlackShieldRate87', 'merlinInnerBlackShieldScope87', 'r1Ride86', 'assassinTierSoft86', 'assassinFailReuse86', 'splitMix86', 'merlinEvAssassin88', 'merlinEvScope88', 'merlinEvTemp88', 'worldDM89', 'worldDM89Scope', 'earlyGo84', 'earlyGoOn84', 'earlyGoNear84', 'earlyGoScope84', 'innerBlackBar84', 'redTailWhite84', 'redSixWhite84', 'redWhiteScope84', 'mlBelief90', 'mlBelief90Scope', 'mlAssassin90', 'lookahead91', 'lookahead91Scope', 'practiceFix1129', 'showBadRules', 'ironBite91', 'branch91', 'saveTime91', 'retroWhite91', 'winWhiten91', 'loyalReuse91', 'infoValue92', 'infoCont92', 'infoScope92', 'branch92', 'branch92Rule', 'recursiveRead92', 'r1HideBelief92', 'tablePlan92', 'redPlan92', 'ironBite93', 'redSpread93', 'exactCopy93', 'exactCopyRoles93', 'redBreak94', 'redBreakScope94', 'knightRideGuard94', 'neiHeiRead95', 'neiHeiRounds95', 'neiHeiConsistency95', 'poolNeiHeiRB', 'poolNeiHeiMixRB', 'poolNeiHeiScopeRB', 'spreadLeadRB', 'spreadLeadRolesRB', 'redHideMidRB', 'redLakeShowBadRB', 'redLakeFrameRB', 'redLakeCoverRB', 'loyalMimicMerlinRB', 'humanRedVoteRB', 'humanBlueVoteRB', 'humanBlueVoteRolesRB', 'humanRedCardRB', 'redBlueHabitRB', 'noWhiteBeforeLeadRB', 'merlinPivotalRB', 'redPublicVoteRB', 'redPublicCardRB', 'topTierCellRB', 'bottomTierGuardRB', 'merlinWithinLoyalRB', 'percivalWithinLoyalRB', 'merlinSecondOrderRB', 'knightCopyAny95', 'knightExactCopy95', 'r12Respect94', 'r12RespectRoles94', 'r12RespectScope94', 'r12Mix94', 'r12MixSide94', 'issue238Ai01', 'issue238Ai02', 'issue238Ai03', 'issue238Ai04', 'r1Split85', 'r1Split85Scope', 'failTest85', 'failTest85Scope', 'redR5Red71', 'redR5Red71Scope', 'mpOwnRead81', 'mpOwnRead81Scope', 'oberonNormalRate81', 'innerBlackEvGate63', 'innerBlackEvGate63Mode', 'loyalCopyCap63', 'assassinPath61', 'redR2Lead61', 'loyalFresh43', 'loyalFresh43Tau', 'biteRead96', 'ownViewRisk96', 'ownViewRiskMode96', 'signal96', 'entropyCore97', 'entropyDirty97', 'entropyKappa97', 'entropyAlpha97', 'entropyAlphaVotes97', 'entropyBeta97', 'entropyRho97', 'entropyGamma97', 'entropyTau97', 'entropyCascade97', 'merlinCK97', 'roleCK97', 'roleCKPrice97', 'overFail98a', 'overFail98b', 'overFail98c', 'redKeepCard99', 'engineCopyGuard98', 'engineCopyKeep98', 'neiHeiRepeat98', 'flowRead1210', 'percivalMerlinInfo', 'percivalFlowLead', 'percivalLines', 'percivalLinesHide', 'percivalInformedRead', 'percivalLinesFresh', 'percivalR1Seats', 'loneRedR1Card99', 'loyalFlowView', 'r4MatchPoint', 'lakeNoTwoFailTeam', 'percivalFlowLate', 'merlinLoyalView', 'merlinLoyalBase', 'merlinLoyalBaseR', 'loyalInterval'].includes(key)) expect(LEGACY_AGENT_TUNING[key]).toBe(false);
    }
    expect(LEGACY_AGENT_TUNING.goodCleanVote).toBe(0);
    expect(LEGACY_AGENT_TUNING.merlinKeyApprove42).toBe(0);
    expect(LEGACY_AGENT_TUNING.loyalLakeHolderP42).toBe(0);
    expect(LEGACY_AGENT_TUNING.loyalFresh43).toBe(0);
    expect(LEGACY_AGENT_TUNING.loyalFresh43Tau).toBe(0);
    expect(LEGACY_AGENT_TUNING.beliefPendingSkip43).toBe(0);
    for (const key of ['mordredSoloApprove', 'redTailVote', 'redLakeHuman', 'loyalR2Reuse', 'goodLakeEntropy', 'goodLakeChain', 'goodLakeChainFuture', 'goodOnTeamSuspect', 'goodOnTeamSuspectKey', 'beliefRecursive', 'goodBayesVote', 'goodBayesBad', 'goodBayesBadKey', 'goodBayesGood', 'goodBayesGoodKey', 'loyalR1Spread', 'beliefLeadRecursive', 'loyalFlowPick', 'beliefRecursiveLeadScope', 'beliefLeadBlend', 'loyalR2View', 'loyalR2ViewKeep', 'loyalSetPick', 'percivalThumbSure', 'ownView', 'ownViewScope', 'ownViewKeep', 'ownViewRounds', 'percivalThumbRead', 'goodOnTeamState', 'goodReuseWhite', 'goodFourthWhite', 'merlinOwnWhite', 'percivalMerlinWhite', 'merlinFlowFollow', 'goodLakeHuman', 'goodEarlyVote', 'goodR4White', 'merlinOnTeamOwn', 'loyalTailWhiteLastTau', 'goodBayesR4Kept', 'goodBayesFsReuse', 'merlinPublicPipeline'] as const) expect(LEGACY_AGENT_TUNING[key]).toBe(0);
    expect(describeAgentTuning(LEGACY_AGENT_TUNING)).toBe('legacy');
  });

  it('parseTuningFlag handles bare names, values and rejects unknown names', () => {
    expect(parseTuningFlag('r3NormalVotePrior')).toEqual({ r3NormalVotePrior: 0.6 });
    expect(parseTuningFlag('r3NormalVotePrior=1.0')).toEqual({ r3NormalVotePrior: 1 });
    expect(parseTuningFlag('evilLakeClaimAlwaysGood')).toEqual({ evilLakeClaimAlwaysGood: true });
    expect(parseTuningFlag('assassinModel=0')).toEqual({ assassinModel: false });
    expect(parseTuningFlag('r3NormalVotePriorEvilOnly')).toEqual({ r3NormalVotePriorEvilOnly: true });
    expect(parseTuningFlag('humanQuestCardRules=false')).toEqual({ humanQuestCardRules: false });
    expect(() => parseTuningFlag('nope')).toThrow(/unknown tuning flag/);
    expect(() => parseTuningFlag('r3NormalVotePrior=abc')).toThrow(/needs a number/);
    expect(() => parseTuningFlag('assassinModel=maybe')).toThrow(/needs a boolean/);
  });

  // 分支名字打錯時會落到最後的布林解析：數字開關讀成 true／false，或直接丟錯。編譯器不擋這種錯，由這裡擋。
  it('every flag parses to the type of its default and reads its own default back', () => {
    for (const key of AGENT_TUNING_KEYS) {
      expect(typeof parseTuningFlag(key)[key], key).toBe(typeof DEFAULT_AGENT_TUNING[key]);
      expect(parseTuningFlag(`${key}=${DEFAULT_AGENT_TUNING[key]}`), key).toEqual({ [key]: DEFAULT_AGENT_TUNING[key] });
    }
  });

  it('two values of a numeric flag never print the same text (the text is a cache key)', () => {
    // 這兩個只在主開關開著時才有作用，所以主開關關著時不印。
    const parent: Partial<Record<string, Partial<AgentTuning>>> = { goodCleanVoteMaxAttempt: { goodCleanVote: 1 }, merlinCoverRate: { merlinDoomedRed: true } };
    for (const key of AGENT_TUNING_KEYS) {
      if (typeof DEFAULT_AGENT_TUNING[key] !== 'number') continue;
      const print = (v: number): string => describeAgentTuning({ ...DEFAULT_AGENT_TUNING, ...parent[key], [key]: v });
      expect(print(0.25), key).not.toBe(print(0.5));
    }
  });

  it('environment variables override the production default; bad values are ignored', () => {
    for (const key of AGENT_TUNING_KEYS) setEnv(AGENT_TUNING_ENV[key], undefined);
    expect(getDefaultAgentTuning()).toEqual(DEFAULT_AGENT_TUNING);

    setEnv(AGENT_TUNING_ENV.r3NormalVotePrior, '0.3');
    setEnv(AGENT_TUNING_ENV.goodLakeTargetMostSuspicious, '1');
    setEnv(AGENT_TUNING_ENV.assassinModel, 'garbage');
    expect(tuningFromEnv()).toEqual({ r3NormalVotePrior: 0.3, goodLakeTargetMostSuspicious: true });
    const t = getDefaultAgentTuning();
    expect(t.r3NormalVotePrior).toBe(0.3);
    expect(t.goodLakeTargetMostSuspicious).toBe(true);
    expect(t.assassinModel).toBe(DEFAULT_AGENT_TUNING.assassinModel);
  });

  it('evilLakeHumanStrategy (2026-10-13): on in the default (owner decision), off in legacy, flag, env var and description', () => {
    // Measured −0.6pp as red, but Edward decided on 2026-10-13 to turn it on
    // anyway (先像真人，變弱從其他地方補) — strength_benchmark.md 第 6、8 節.
    expect(DEFAULT_AGENT_TUNING.evilLakeHumanStrategy).toBe(true);
    expect(LEGACY_AGENT_TUNING.evilLakeHumanStrategy).toBe(false);
    expect(parseTuningFlag('evilLakeHumanStrategy')).toEqual({ evilLakeHumanStrategy: true });
    expect(parseTuningFlag('evilLakeHumanStrategy=0')).toEqual({ evilLakeHumanStrategy: false });
    expect(AGENT_TUNING_ENV.evilLakeHumanStrategy).toBe('AVALON_TUNING_EVIL_LAKE_HUMAN_STRATEGY');
    expect(tuningFromEnv({ AVALON_TUNING_EVIL_LAKE_HUMAN_STRATEGY: 'on' })).toEqual({ evilLakeHumanStrategy: true });
    expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, evilLakeHumanStrategy: true })).toBe('evilLakeHumanStrategy');
  });

  it('2026-10-13 round-2 red switches: default on/off, flags, env vars, off in legacy', () => {
    // strength_benchmark.md 第 8 節: the vouch follow-up is adopted (window-follow version,
    // +0.54pp over the lake strategy alone, team / R3+ votes more human-like); the human framing rate is on
    // provisionally (strength unchanged, frequency closer to humans but lower claim
    // agreement — Edward to choose); the Oberon teammate search is not adopted
    // (lakes red more often than humans and is slightly weaker).
    const round2 = [
      ['evilVouchFollowUp', 'AVALON_TUNING_EVIL_VOUCH_FOLLOW_UP', true],
      ['evilLakeFrameHumanRate', 'AVALON_TUNING_EVIL_LAKE_FRAME_HUMAN_RATE', true],
      ['oberonLakeSeeksTeammates', 'AVALON_TUNING_OBERON_LAKE_SEEKS_TEAMMATES', false],
    ] as const;
    for (const [key, env, inDefault] of round2) {
      expect(DEFAULT_AGENT_TUNING[key]).toBe(inDefault);
      expect(LEGACY_AGENT_TUNING[key]).toBe(false);
      expect(parseTuningFlag(key)).toEqual({ [key]: true });
      expect(AGENT_TUNING_ENV[key]).toBe(env);
      expect(tuningFromEnv({ [env]: '0' })).toEqual({ [key]: false });
      expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, [key]: true })).toBe(key);
    }
  });

  it('2026-10-13 round-3 goodVouchFollowUp: on in the default, flag, env var, off in legacy', () => {
    // strength_benchmark.md 第 10 節: the blue counterpart of evilVouchFollowUp — more
    // human-like and blue +0.57pp [+0.38pp, +0.77pp] over seeds 11111 + 22222 + 33333.
    expect(LEGACY_AGENT_TUNING.goodVouchFollowUp).toBe(false);
    expect(DEFAULT_AGENT_TUNING.goodVouchFollowUp).toBe(true);
    expect(tuningFromEnv({ AVALON_TUNING_GOOD_VOUCH_FOLLOW_UP: '0' })).toEqual({ goodVouchFollowUp: false });
    expect(parseTuningFlag('goodVouchFollowUp')).toEqual({ goodVouchFollowUp: true });
    expect(AGENT_TUNING_ENV.goodVouchFollowUp).toBe('AVALON_TUNING_GOOD_VOUCH_FOLLOW_UP');
    expect(tuningFromEnv({ AVALON_TUNING_GOOD_VOUCH_FOLLOW_UP: '1' })).toEqual({ goodVouchFollowUp: true });
    expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, goodVouchFollowUp: true })).toBe('goodVouchFollowUp');
  });

  it('2026-10-13 round-3 teamReuse: default, flag, env var, off in legacy', () => {
    // strength_benchmark.md 第 11 節.
    expect(DEFAULT_AGENT_TUNING.teamReuse).toBe(true);
    expect(LEGACY_AGENT_TUNING.teamReuse).toBe(false);
    expect(parseTuningFlag('teamReuse')).toEqual({ teamReuse: true });
    expect(AGENT_TUNING_ENV.teamReuse).toBe('AVALON_TUNING_TEAM_REUSE');
    expect(tuningFromEnv({ AVALON_TUNING_TEAM_REUSE: '1' })).toEqual({ teamReuse: true });
    expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, teamReuse: true })).toBe('teamReuse');
  });

  it('redR1Teammate (2026-10-13 round 3): on in the default, off in legacy, flag, env var and description', () => {
    // strength_benchmark.md 第 12 節: an R1 red leader who sees teammates brings one on the
    // talk proposals at the human rate (10p only); agreement up in expectation for ED / Sin /
    // top (paired, only Sin significant), not weaker as red.
    expect(DEFAULT_AGENT_TUNING.redR1Teammate).toBe(true);
    expect(LEGACY_AGENT_TUNING.redR1Teammate).toBe(false);
    expect(parseTuningFlag('redR1Teammate')).toEqual({ redR1Teammate: true });
    expect(AGENT_TUNING_ENV.redR1Teammate).toBe('AVALON_TUNING_RED_R1_TEAMMATE');
    expect(tuningFromEnv({ AVALON_TUNING_RED_R1_TEAMMATE: '0' })).toEqual({ redR1Teammate: false });
    expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, redR1Teammate: true })).toBe('redR1Teammate');
  });

  it('percivalNoThumbsR1 (2026-10-14): on in the default, off in legacy, flag, env var and description', () => {
    // strength_benchmark.md 第 14 節 / percival_thumbs.md 第 11 節: R1 Percival teams carry no
    // thumb; same thumb set as the human 40.4 → 58.4% (population); blue stance pooled over
    // 515151 + 626262 + 737373 +0.01pp [−0.31pp, +0.32pp] (not weaker), red 0.
    expect(DEFAULT_AGENT_TUNING.percivalNoThumbsR1).toBe(true);
    expect(LEGACY_AGENT_TUNING.percivalNoThumbsR1).toBe(false);
    expect(parseTuningFlag('percivalNoThumbsR1')).toEqual({ percivalNoThumbsR1: true });
    expect(AGENT_TUNING_ENV.percivalNoThumbsR1).toBe('AVALON_TUNING_PERCIVAL_NO_THUMBS_R1');
    expect(tuningFromEnv({ AVALON_TUNING_PERCIVAL_NO_THUMBS_R1: '0' })).toEqual({ percivalNoThumbsR1: false });
    expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, percivalNoThumbsR1: true })).toBe('percivalNoThumbsR1');
  });

  it('round-3 integrated default (strength_benchmark.md 第 13 節) + percivalNoThumbsR1 (第 14 節) + logic-first 1A/1B / 1C / 1D / 1E+1F (第 15–18 節)', () => {
    // 第 13 節: the combined self-play variant = the round-3 default (red +3.18pp, blue
    // +4.89pp pooled over the old default); its baseline = that set minus the three
    // round-3 switches. 第 14 節: baseline = the round-3 default (12 switches), variant =
    // + percivalNoThumbsR1. 第 15 節 (logic_first.md batch 1A/1B): baseline = the 13
    // switches of 第 14 節, variant = the full default below.
    const LOGIC_1AB = ['percivalR1ThumbOnThumb', 'goodQuestSuccessGuard', 'assassinHeuristicVisibility'] as const;
    for (const key of LOGIC_1AB) {
      expect(DEFAULT_AGENT_TUNING[key]).toBe(true);
      expect(LEGACY_AGENT_TUNING[key]).toBe(false);
      expect(tuningFromEnv({ [AGENT_TUNING_ENV[key]]: '0' })).toEqual({ [key]: false });
      expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, [key]: true })).toBe(key);
    }
    expect(AGENT_TUNING_ENV.percivalR1ThumbOnThumb).toBe('AVALON_TUNING_PERCIVAL_R1_THUMB_ON_THUMB');
    expect(AGENT_TUNING_ENV.goodQuestSuccessGuard).toBe('AVALON_TUNING_GOOD_QUEST_SUCCESS_GUARD');
    expect(AGENT_TUNING_ENV.assassinHeuristicVisibility).toBe('AVALON_TUNING_ASSASSIN_HEURISTIC_VISIBILITY');
    // Batch 1C (logic_first.md 第 1C 節, 2026-10-22): the four belief switches; baseline of its
    // strength run = the 16 switches of 1A/1B, variant = the full default below.
    const LOGIC_1C = ['beliefCertainFacts', 'rule3PostLakeOnly', 'beliefChainProjection', 'forcedVoteZeroBits'] as const;
    for (const key of LOGIC_1C) {
      expect(DEFAULT_AGENT_TUNING[key]).toBe(true);
      expect(LEGACY_AGENT_TUNING[key]).toBe(false);
      expect(tuningFromEnv({ [AGENT_TUNING_ENV[key]]: '0' })).toEqual({ [key]: false });
      expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, [key]: true })).toBe(key);
    }
    expect(AGENT_TUNING_ENV.beliefCertainFacts).toBe('AVALON_TUNING_BELIEF_CERTAIN_FACTS');
    expect(AGENT_TUNING_ENV.rule3PostLakeOnly).toBe('AVALON_TUNING_RULE3_POST_LAKE_ONLY');
    expect(AGENT_TUNING_ENV.beliefChainProjection).toBe('AVALON_TUNING_BELIEF_CHAIN_PROJECTION');
    expect(AGENT_TUNING_ENV.forcedVoteZeroBits).toBe('AVALON_TUNING_FORCED_VOTE_ZERO_BITS');
    // Batch 1D (logic_first.md 第 7 節, 2026-10-22): the two decision gates; baseline of its
    // strength run = the 20 switches of 1C, variant = the full default below.
    const LOGIC_1D = ['teamDominanceGate', 'mustFailGate'] as const;
    for (const key of LOGIC_1D) {
      expect(DEFAULT_AGENT_TUNING[key]).toBe(true);
      expect(LEGACY_AGENT_TUNING[key]).toBe(false);
      expect(parseTuningFlag(key)).toEqual({ [key]: true });
      expect(tuningFromEnv({ [AGENT_TUNING_ENV[key]]: '0' })).toEqual({ [key]: false });
      expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, [key]: true })).toBe(key);
    }
    expect(AGENT_TUNING_ENV.teamDominanceGate).toBe('AVALON_TUNING_TEAM_DOMINANCE_GATE');
    expect(AGENT_TUNING_ENV.mustFailGate).toBe('AVALON_TUNING_MUST_FAIL_GATE');
    // Batches 1E / 1F (logic_first.md 第 8 節, 2026-10-26): Percival = loyal + thumb
    // constraint (vote, team exclusions, blue lake) and the red possible-claim guard;
    // baseline of the strength run = the 22 switches of 1D, variant = the full default.
    const LOGIC_1EF = ['percivalLoyalVote', 'percivalCertainExclusion', 'percivalBlueLake', 'redPossibleClaimsOnly'] as const;
    for (const key of LOGIC_1EF) {
      expect(DEFAULT_AGENT_TUNING[key]).toBe(true);
      expect(LEGACY_AGENT_TUNING[key]).toBe(false);
      expect(parseTuningFlag(key)).toEqual({ [key]: true });
      expect(tuningFromEnv({ [AGENT_TUNING_ENV[key]]: '0' })).toEqual({ [key]: false });
      expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, [key]: true })).toBe(key);
    }
    expect(AGENT_TUNING_ENV.percivalLoyalVote).toBe('AVALON_TUNING_PERCIVAL_LOYAL_VOTE');
    expect(AGENT_TUNING_ENV.percivalCertainExclusion).toBe('AVALON_TUNING_PERCIVAL_CERTAIN_EXCLUSION');
    expect(AGENT_TUNING_ENV.percivalBlueLake).toBe('AVALON_TUNING_PERCIVAL_BLUE_LAKE');
    expect(AGENT_TUNING_ENV.redPossibleClaimsOnly).toBe('AVALON_TUNING_RED_POSSIBLE_CLAIMS_ONLY');
    // Batch 1G (logic_first.md 第 9 節, 2026-10-26): the assassination tier for
    // candidates who certainly proposed a red Merlin sees (default on, a tier-2
    // rule since the review), and the soft likelihood (default off since the
    // review: it double-counts the model's leader features).
    const LOGIC_1G = ['assassinVisibleRedTier', 'assassinVisibleRedLikelihood'] as const;
    expect(DEFAULT_AGENT_TUNING.assassinVisibleRedTier).toBe(true);
    expect(DEFAULT_AGENT_TUNING.assassinVisibleRedLikelihood).toBe(false);
    for (const key of LOGIC_1G) {
      expect(LEGACY_AGENT_TUNING[key]).toBe(false);
      expect(parseTuningFlag(key)).toEqual({ [key]: true });
      expect(tuningFromEnv({ [AGENT_TUNING_ENV[key]]: '0' })).toEqual({ [key]: false });
      expect(tuningFromEnv({ [AGENT_TUNING_ENV[key]]: '1' })).toEqual({ [key]: true });
      expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, [key]: true })).toBe(key);
    }
    expect(AGENT_TUNING_ENV.assassinVisibleRedTier).toBe('AVALON_TUNING_ASSASSIN_VISIBLE_RED_TIER');
    expect(AGENT_TUNING_ENV.assassinVisibleRedLikelihood).toBe('AVALON_TUNING_ASSASSIN_VISIBLE_RED_LIKELIHOOD');
    expect(describeAgentTuning(DEFAULT_AGENT_TUNING)).toBe(
      'r3NormalVotePrior=0.6,consensusLayerRB=7,wcRbrR4WC=1,r3NormalVotePriorEvilOnly,goodLakeTargetMostSuspicious,humanQuestCardRules,assassinModel,' +
        'evilLakeHumanStrategy,evilVouchFollowUp,evilLakeFrameHumanRate,goodLakeInfoMax,' +
        'goodVouchFollowUp,teamReuse,redR1Teammate,percivalNoThumbsR1,' +
        'percivalR1ThumbOnThumb,goodQuestSuccessGuard,assassinHeuristicVisibility,' +
        'beliefCertainFacts,rule3PostLakeOnly,beliefChainProjection,forcedVoteZeroBits,' +
        'teamDominanceGate,mustFailGate,' +
        'percivalLoyalVote,percivalCertainExclusion,percivalBlueLake,redPossibleClaimsOnly,' +
        'assassinVisibleRedTier,returnLake,merlinDoomedRed,bayesBelief,assassinIgnoreDoomed,goodCleanVote=0.3,percivalThumbLogic,redCleanLook,redStackRatio=0.8,goodCleanLead=1,loyalMerlinRead=2,assassinMerlinVotes=0.5,assassinLeadRead=1,beliefBotTables=1,merlinNormalVote=1,redNormalVote=1,goodTailVote=0.7,redRankOrder,merlinLoyalStyle,r1ReadPrior,assassinVoteModel=2,mordredHideR1,goodKeyVote=0.3,redHideR1=1,redHideR1Who=1,redKeyWhite=1,beliefKeyVoteCells,merlinReuseNorm=3,assassinReuseRead=12,assassinDoomedRead=1,beliefRedAloneCells,goodReuseExact=2,leaderSelfApprove,oberonMatchPoint,redVouchConsistent,leaderSelfApproveOffTeam,loyalTailWhite=0.7,loyalTailWhiteLast,loyalTailWhiteEarly,mpTailWhite=1,beliefStrongTables,beliefUnified,beliefTemper=73,beliefLeadStrong,merlinReuseExact,redHideR4Solo=1,redHideHuman,oberonSelfOnTeam,redMatchPointFail,mordredSoloApprove=1,goodReuseNoMatchPoint,loyalR2View=6,ownView=0.3,loyalFlowView=51,merlinOnTeamOwn=1,goodReuseWhite=1,merlinFlowFollow=3,loyalTailWhiteLastTau=0.5,goodBayesR4Kept=1,goodProvenRedBar,loyalFresh43=1285,tailRedNoVouch45=0.5,loyalRationality50=3,redLakeDisguise50=0.5,earlyWhite49=0.5,leaderOppVote51=1,leaderOppVote51Delta=0.05,tailClean52=2,merlinKnownRed54=7,viewpoint53=3,viewpointPow53=0.5,merlinPublicThumb58=0.7,redStackRate65=0.5,assassinWorldLine75=1,merlinGatedThumb83=1,earlyGo84=0.3,redSixWhite84=1,practiceFix1129=3,showBadRules=1,saveTime91=1,rules488=15,retroWhite91=2.5,infoValue92=0.3,redPlan92=1,redSpread93=0.95,exactCopy93=0.6,knightRideGuard94=1,r12Mix94=0.5,r12MixSide94=2,merlinWithinLoyalRB=0.05,knightCopyAny95=1,knightExactCopy95=1,percivalCarry39=3,percivalRead39=2,flowRead1210=1,percivalMerlinInfo=1,percivalFlowLead=63,percivalR1Seats=1,r4MatchPoint=3,lakeNoTwoFailTeam=1,percivalFlowLate=1,merlinLoyalBase=55,merlinLoyalBaseR=0.7,loyalInterval=3,beliefLeadBlend=0.5,beliefRecursiveLeadScope=2,loyalFlowPick=2,merlinFatalR4,beliefLeadRecursive=1,goodBayesGoodKey=0.9,goodBayesGood=0.7,goodBayesBadKey=0.7,goodBayesBad=0.8,goodBayesVote=3',
    );
    // 隊伍用「會不會過」評分 (2026-10-27): on by default, off in the legacy table.
    // Off by default: single-seat expected win rate −0.05pp (strength_benchmark.md 第 22 節).
    expect(DEFAULT_AGENT_TUNING.teamPassRank).toBe(0);
    expect(LEGACY_AGENT_TUNING.teamPassRank).toBe(0);
    expect(tuningFromEnv({ AVALON_TUNING_TEAM_PASS_RANK: '2' })).toEqual({ teamPassRank: 2 });
    expect(parseTuningFlag('teamPassRank=4')).toEqual({ teamPassRank: 4 });
    // 還湖 (Edward 2026-10-26): on by default, off in the legacy table, with its own switch.
    expect(DEFAULT_AGENT_TUNING.returnLake).toBe(true);
    expect(LEGACY_AGENT_TUNING.returnLake).toBe(false);
    expect(AGENT_TUNING_ENV.returnLake).toBe('AVALON_TUNING_RETURN_LAKE');
    expect(tuningFromEnv({ AVALON_TUNING_RETURN_LAKE: '0' })).toEqual({ returnLake: false });
    const before1G = { ...DEFAULT_AGENT_TUNING, assassinVisibleRedTier: false, assassinVisibleRedLikelihood: false, returnLake: false, teamPassRank: 0, merlinDoomedRed: false, bayesBelief: false, assassinIgnoreDoomed: false, goodCleanVote: 0, percivalThumbLogic: false, redCleanLook: false, redStackRatio: 0, redRankOrder: false, goodCleanLead: 0, loyalMerlinRead: 0, merlinLoyalStyle: false, r1ReadPrior: false, assassinMerlinVotes: 0, assassinLeadRead: 0, beliefBotTables: 0, merlinNormalVote: 0, redNormalVote: 0, assassinVoteModel: 0, mordredHideR1: false, goodTailVote: 0, goodKeyVote: 0, redHideR1: 0, redKeyWhite: 0, merlinReuseNorm: 0, redHideR1Who: 0, beliefKeyVoteCells: false, assassinReuseRead: 0, assassinDoomedRead: 0, beliefRedAloneCells: false, leaderSelfApprove: false, goodReuseExact: 0, oberonMatchPoint: false, redVouchConsistent: false, leaderSelfApproveOffTeam: false, beliefUnified: false, beliefTemper: 0, redHideR4Solo: 0, redHideHuman: false, oberonSelfOnTeam: false, loyalTailWhite: 0, loyalTailWhiteLast: false, loyalTailWhiteEarly: false, mpTailWhite: 0, merlinReuseNoEarly: false, redMatchPointFail: false, mordredSoloApprove: 0 , beliefLeadStrong: false, beliefStrongTables: false, merlinReuseExact: false, goodReuseNoMatchPoint: false, loyalR2View: 0, ownView: 0, merlinOnTeamOwn: 0, goodBayesR4Kept: 0, loyalTailWhiteLastTau: 0, goodReuseWhite: 0, merlinFlowFollow: 0, beliefPendingProposal: false, percivalRead39: 0, percivalCarry39: 0, goodBayesVote: 0, goodBayesBad: 0, goodBayesBadKey: 0, goodBayesGood: 0, goodBayesGoodKey: 0, merlinFatalR4: false, loyalFlowPick: 0, beliefLeadRecursive: 0, beliefRecursiveLeadScope: 0, beliefLeadBlend: 0, goodProvenRedBar: false, loyalFresh43: 0, tailRedNoVouch45: 0, loyalRationality50: 0, tailClean52: 0, earlyWhite49: 0, leaderOppVote51: 0, leaderOppVote51Delta: 0, merlinKnownRed54: 0 };
    // Round 56b: V3P (viewpoint53=3, viewpointPow53=0.5) joined the default on 2026-11-20.
    Object.assign(before1G, { viewpoint53: 0, viewpointPow53: 0 });
    // Site owner 2026-11-23: round 58 P7 (merlinPublicThumb58=0.7) joined the default.
    Object.assign(before1G, { merlinPublicThumb58: 0 });
    // Round 67: redEarlyBlack67=0.89 (Morgana / Mordred R2 on-team inner black, public loyal view) joined the default; Issue #488 took it
    // back out (0) — the R1–R2 staged release covers loyal → Merlin / Percival only, pending the owner's ruling on the reds.
    // Site owner 2026-11-23: round 65 redStackRate65=0.5 (red leader stacks a teammate on R3 / R5 only half the time) joined the default.
    Object.assign(before1G, { redStackRate65: 0 });
    // Round 79 (the coordinator's decision under the site owner's 2026-11-25 delegation): assassinWorldLine75=1 joined the default.
    Object.assign(before1G, { assassinWorldLine75: 0 });
    // Round 78: redPairOne78=4 (two recognised reds on one R3 team play exactly one fail, by seat) joined the default.
    // Site owner 2026-12-08 ruling (red cards and votes use no prior convention): redPairOne78 and redWhiteScope84 went back to 0 in the default.
    expect(DEFAULT_AGENT_TUNING.redPairOne78).toBe(0);
    expect(DEFAULT_AGENT_TUNING.redWhiteScope84).toBe(0);
    expect(DEFAULT_AGENT_TUNING.redSixWhite84).toBe(1);
    Object.assign(before1G, { redPairOne78: 0 });
    // Round 83 (site owner 2026-11-26 ruling: a thumb only inside the gate): merlinGatedThumb83=1 joined the default (bot tables only).
    Object.assign(before1G, { merlinGatedThumb83: 0 });
    // Round 84 (red match point): earlyGo84=0.3 (blue early-go outer white) and redSixWhite84=1 with redWhiteScope84=4 (red six-white outer white) joined the default.
    Object.assign(before1G, { earlyGo84: 0, redSixWhite84: 0, redWhiteScope84: 0 });
    // Practice game 2026-11-29 (PracticeFix1129.ts): practiceFix1129=3 (no re-proposal of a successful team the leader proves held a red;
    // Percival lakes the thumb he reads as Merlin when it sat on a failed mission) joined the default.
    Object.assign(before1G, { practiceFix1129: 0 });
    // 表壞認定規則 (ObserverRules.ts; site owner 2026-11-30): showBadRules=1 joined the default (a hard rule; 0 only for measurement).
    Object.assign(before1G, { showBadRules: 0 });
    // 2026-12-16 梅林以忠臣視角為地基（MerlinLoyalBase.ts，站長「把梅林預設打開」）
    Object.assign(before1G, { merlinLoyalBase: 0, merlinLoyalBaseR: 0 });
    // 2026-12-17 Edward「忠臣的區間判斷法 打開 並且同時修正」：loyalInterval=3 joined the default（LOYAL_VIEW.md §16）.
    Object.assign(before1G, { loyalInterval: 0 });
    // Round 91 (realism): saveTime91=1 (a blue voter approves a team its own certainty proves cannot fail) joined the default.
    Object.assign(before1G, { saveTime91: 0 });
    // Issue #488 的規則面：rules488=15 joined the default（梅林／派西只做同座位忠臣做得到的事；自派自黑）.
    Object.assign(before1G, { rules488: 0 });
    // 站長裁定 2026-12-02（#301 C、#302 第 1／2／4 題、#303 C）：redPlan92=1、infoValue92=0.3、retroWhite91=2.5、redLakeDisguise50=0.5、
    // exactCopy93=0.6、redSpread93=0.95 joined the default (bot and human tables).
    Object.assign(before1G, { redPlan92: 0, infoValue92: 0, retroWhite91: 0, redLakeDisguise50: 0, exactCopy93: 0, redSpread93: 0 });
    // 站長 12/02 少照派（#303/#369）延伸到 AI騎士 那一層，12/03 練習房回饋：knightCopyAny95=1、knightExactCopy95=1 joined the default (AI騎士 residual layer only).
    Object.assign(before1G, { knightCopyAny95: 0, knightExactCopy95: 0 });
    // 站長裁定 2026-12-03（#371 第 95 回合 2A、3A）：knightRideGuard94=1（AI騎士 殘差層）、r12Mix94=0.5＋r12MixSide94=2（紅方 1-2 照真人比例）joined the default.
    Object.assign(before1G, { knightRideGuard94: 0, r12Mix94: 0, r12MixSide94: 0 });
    // 站長裁定 2026-12-05（PR #410）：共識層的藍方三個位元 consensusLayerRB=7 joined the default（紅方位元 8 維持關）。
    Object.assign(before1G, { consensusLayerRB: 0 });
    // Edward 2026-12-10（派西校正 Spot 2、Spot 3「當然是全套用」「先照我的邏輯做 再看牌譜校正」）：flowRead1210=1、percivalMerlinInfo=1、percivalFlowLead=1 joined the default.
    Object.assign(before1G, { flowRead1210: 0, percivalMerlinInfo: 0, percivalFlowLead: 0 });
    // Edward 2026-12-11（忠臣視角 Spot 2、Spot 3、第 53 回合 Q1「想法思維邏輯要先對」）：loyalFlowView=3 joined the default.
    Object.assign(before1G, { loyalFlowView: 0 });
    // Edward 2026-12-10（PERCIVAL_CALIBRATION.md「當然是全套用」）：percivalR1Seats=1（派西 1-1 當隊長的派法）joined the default.
    Object.assign(before1G, { percivalR1Seats: 0 });
    // 站長 2026-12-14 優先 spot（忠臣、派西：紅方兩勝的第 4 局、2-5 兩張失敗的湖；百科 wiki-207、wiki-147、wiki-206）：r4MatchPoint=3、
    // lakeNoTwoFailTeam=1、wcRbrR4WC=1（百科覆蓋缺口 2）joined the default.
    Object.assign(before1G, { r4MatchPoint: 0, lakeNoTwoFailTeam: 0, wcRbrR4WC: 0 });
    // #590（派西兩個世界延伸到第 3 局；百科 wiki-176 思考 SOP、wiki-207）：percivalFlowLate=1 joined the default.
    Object.assign(before1G, { percivalFlowLate: 0 });
    // 2026-12-16 梅林忠臣視角（PERCIVAL_CALIBRATION.md）：merlinWithinLoyalRB=0.05 joined the default（配對 4004 局持平）。
    Object.assign(before1G, { merlinWithinLoyalRB: 0 });
    expect(describeAgentTuning(before1G)).toBe(
      'r3NormalVotePrior=0.6,r3NormalVotePriorEvilOnly,goodLakeTargetMostSuspicious,humanQuestCardRules,assassinModel,' +
        'evilLakeHumanStrategy,evilVouchFollowUp,evilLakeFrameHumanRate,goodLakeInfoMax,' +
        'goodVouchFollowUp,teamReuse,redR1Teammate,percivalNoThumbsR1,' +
        'percivalR1ThumbOnThumb,goodQuestSuccessGuard,assassinHeuristicVisibility,' +
        'beliefCertainFacts,rule3PostLakeOnly,beliefChainProjection,forcedVoteZeroBits,' +
        'teamDominanceGate,mustFailGate,' +
        'percivalLoyalVote,percivalCertainExclusion,percivalBlueLake,redPossibleClaimsOnly',
    );
    const before1EF = {
      ...before1G, percivalLoyalVote: false, percivalCertainExclusion: false, percivalBlueLake: false, redPossibleClaimsOnly: false,
    };
    expect(describeAgentTuning(before1EF)).toBe(
      'r3NormalVotePrior=0.6,r3NormalVotePriorEvilOnly,goodLakeTargetMostSuspicious,humanQuestCardRules,assassinModel,' +
        'evilLakeHumanStrategy,evilVouchFollowUp,evilLakeFrameHumanRate,goodLakeInfoMax,' +
        'goodVouchFollowUp,teamReuse,redR1Teammate,percivalNoThumbsR1,' +
        'percivalR1ThumbOnThumb,goodQuestSuccessGuard,assassinHeuristicVisibility,' +
        'beliefCertainFacts,rule3PostLakeOnly,beliefChainProjection,forcedVoteZeroBits,' +
        'teamDominanceGate,mustFailGate',
    );
    const before1D = { ...before1EF, teamDominanceGate: false, mustFailGate: false };
    expect(describeAgentTuning(before1D)).toBe(
      'r3NormalVotePrior=0.6,r3NormalVotePriorEvilOnly,goodLakeTargetMostSuspicious,humanQuestCardRules,assassinModel,' +
        'evilLakeHumanStrategy,evilVouchFollowUp,evilLakeFrameHumanRate,goodLakeInfoMax,' +
        'goodVouchFollowUp,teamReuse,redR1Teammate,percivalNoThumbsR1,' +
        'percivalR1ThumbOnThumb,goodQuestSuccessGuard,assassinHeuristicVisibility,' +
        'beliefCertainFacts,rule3PostLakeOnly,beliefChainProjection,forcedVoteZeroBits',
    );
    const before1C = {
      ...before1D, beliefCertainFacts: false, rule3PostLakeOnly: false, beliefChainProjection: false, forcedVoteZeroBits: false,
    };
    expect(describeAgentTuning(before1C)).toBe(
      'r3NormalVotePrior=0.6,r3NormalVotePriorEvilOnly,goodLakeTargetMostSuspicious,humanQuestCardRules,assassinModel,' +
        'evilLakeHumanStrategy,evilVouchFollowUp,evilLakeFrameHumanRate,goodLakeInfoMax,' +
        'goodVouchFollowUp,teamReuse,redR1Teammate,percivalNoThumbsR1,' +
        'percivalR1ThumbOnThumb,goodQuestSuccessGuard,assassinHeuristicVisibility',
    );
    const before1AB = { ...before1C, percivalR1ThumbOnThumb: false, goodQuestSuccessGuard: false, assassinHeuristicVisibility: false };
    expect(describeAgentTuning(before1AB)).toBe(
      'r3NormalVotePrior=0.6,r3NormalVotePriorEvilOnly,goodLakeTargetMostSuspicious,humanQuestCardRules,assassinModel,' +
        'evilLakeHumanStrategy,evilVouchFollowUp,evilLakeFrameHumanRate,goodLakeInfoMax,' +
        'goodVouchFollowUp,teamReuse,redR1Teammate,percivalNoThumbsR1',
    );
    expect(describeAgentTuning({ ...before1AB, percivalNoThumbsR1: false })).toBe(
      'r3NormalVotePrior=0.6,r3NormalVotePriorEvilOnly,goodLakeTargetMostSuspicious,humanQuestCardRules,assassinModel,' +
        'evilLakeHumanStrategy,evilVouchFollowUp,evilLakeFrameHumanRate,goodLakeInfoMax,' +
        'goodVouchFollowUp,teamReuse,redR1Teammate',
    );
    expect(describeAgentTuning({
      ...before1AB, goodVouchFollowUp: false, teamReuse: false, redR1Teammate: false, percivalNoThumbsR1: false,
    })).toBe(
      'r3NormalVotePrior=0.6,r3NormalVotePriorEvilOnly,goodLakeTargetMostSuspicious,humanQuestCardRules,assassinModel,' +
        'evilLakeHumanStrategy,evilVouchFollowUp,evilLakeFrameHumanRate,goodLakeInfoMax',
    );
  });

  it('resolveAgentTuning layers overrides on top of a base', () => {
    const t = resolveAgentTuning({ assassinModel: true }, { ...LEGACY_AGENT_TUNING });
    expect(t).toEqual({ ...LEGACY_AGENT_TUNING, assassinModel: true });
    expect(describeAgentTuning(t)).toBe('assassinModel');
    expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, r3NormalVotePrior: 0.6, humanQuestCardRules: true }))
      .toBe('r3NormalVotePrior=0.6,humanQuestCardRules');
  });
});

describe('AgentTuning — humanQuestCardRule', () => {
  it('good players and off-team players are not covered', () => {
    expect(humanQuestCardRule(obs({ myTeam: 'good', myRole: 'loyal', knownEvils: [] }))).toBeNull();
    expect(humanQuestCardRule(obs({ proposedTeam: ['P4', 'P5', 'P6', 'P7', 'P8'] }))).toBeNull();
  });

  it('R4 (two fails needed) with only one visible red on the team → success', () => {
    expect(humanQuestCardRule(obs({}))).toBe('success');
    // Oberon sees nobody → also alone.
    expect(humanQuestCardRule(obs({ myRole: 'oberon', knownEvils: [] }))).toBe('success');
  });

  it('R4 lone visible red while either side is listening → rule yields to §0 (null)', () => {
    // 10p: Oberon is invisible to the other reds and sees nobody, so
    // assassin + Oberon on one R4 team both count "visible red = 1"; two
    // fails there flip the quest (red listening: win outright; blue
    // listening: block the third blue). §0 must win in both states.
    const redListening = ['fail', 'fail', 'success'] as ('success' | 'fail')[];
    const blueListening = ['success', 'success', 'fail'] as ('success' | 'fail')[];
    for (const questResults of [redListening, blueListening]) {
      expect(humanQuestCardRule(obs({ questResults }))).toBeNull();
      expect(humanQuestCardRule(obs({ questResults, myRole: 'oberon', knownEvils: [] }))).toBeNull();
    }
  });

  it('R4 with an ally on the team → rule does not apply', () => {
    expect(humanQuestCardRule(obs({ proposedTeam: ['P1', 'P2', 'P5', 'P6', 'P7'] }))).toBeNull();
  });

  it('R1 lone Morgana → fail; R1 lone assassin / Morgana with ally → no rule', () => {
    const r1 = { currentRound: 1, questResults: [] as ('success' | 'fail')[], proposedTeam: ['P1', 'P4', 'P5'] };
    expect(humanQuestCardRule(obs({ ...r1, myRole: 'morgana' }))).toBe('fail');
    expect(humanQuestCardRule(obs({ ...r1, myRole: 'assassin' }))).toBeNull();
    expect(humanQuestCardRule(obs({ ...r1, myRole: 'morgana', proposedTeam: ['P1', 'P2', 'P5'] }))).toBeNull();
  });

  it('5-player R4 needs one fail → no R4 rule', () => {
    expect(humanQuestCardRule(obs({
      playerCount: 5,
      allPlayerIds: IDS.slice(0, 5),
      knownEvils: ['P2'],
      proposedTeam: ['P1', 'P3', 'P4'],
    }))).toBeNull();
  });
});
