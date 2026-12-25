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
  type AgentTuning,
} from './AgentTuning';
import type { PlayerObservation } from './types';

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
    // 這些是權重，主開關關著時沒有作用，所以舊表也放預設值
    const weights = [
      'consensusAbilityRB', 'consensusRespectRB', 'consensusCascadeRB', 'consensusMarginRB', 'consensusMerlinSlackRB', 'consensusThumbRB',
      'merlinCoverRate', 'goodCleanVoteMaxAttempt', 'roleCKPrice97',
      'entropyDirty97', 'entropyKappa97', 'entropyAlpha97', 'entropyAlphaVotes97', 'entropyBeta97', 'entropyRho97', 'entropyTau97',
    ];
    for (const key of AGENT_TUNING_KEYS) {
      const off = weights.includes(key) ? DEFAULT_AGENT_TUNING[key] : typeof DEFAULT_AGENT_TUNING[key] === 'number' ? 0 : false;
      expect(LEGACY_AGENT_TUNING[key], key).toBe(off);
    }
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

  it('different values of a numeric flag never print the same text (the text is a cache key)', () => {
    // 這兩個只在主開關開著時才有作用，所以主開關關著時不印。
    const parent: Partial<Record<string, Partial<AgentTuning>>> = { goodCleanVoteMaxAttempt: { goodCleanVote: 1 }, merlinCoverRate: { merlinDoomedRed: true } };
    for (const key of AGENT_TUNING_KEYS) {
      if (typeof DEFAULT_AGENT_TUNING[key] !== 'number') continue;
      const print = (v: number): string => describeAgentTuning({ ...DEFAULT_AGENT_TUNING, ...parent[key], [key]: v });
      const texts = [-0.5, 0, 0.25, 0.2501, 0.3, 0.5, 1, 2].map(print);
      expect(new Set(texts).size, key).toBe(texts.length);
    }
  });

  it('turning a yes/no flag on or off always changes the text', () => {
    for (const key of AGENT_TUNING_KEYS) {
      if (typeof DEFAULT_AGENT_TUNING[key] !== 'boolean') continue;
      for (const base of [LEGACY_AGENT_TUNING, DEFAULT_AGENT_TUNING]) {
        // r3NormalVotePriorEvilOnly 只在 r3NormalVotePrior 開著時才印
        const print = (v: boolean): string => describeAgentTuning({ ...base, r3NormalVotePrior: 0.6, [key]: v });
        expect(print(true), key).not.toBe(print(false));
      }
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

  // 預設打開的開關，一行一個、照字母排。改預設只動自己那一行，幾個 PR 同時改比較不會衝突
  it('the default tuning has exactly these switches on', () => {
    expect(describeAgentTuning(DEFAULT_AGENT_TUNING).split(',').sort()).toEqual([
      'assassinDoomedRead=1',
      'assassinHeuristicVisibility',
      'assassinIgnoreDoomed',
      'assassinLeadRead=1',
      'assassinMerlinVotes=0.5',
      'assassinModel',
      'assassinReuseRead=12',
      'assassinVisibleRedTier',
      'assassinVoteModel=2',
      'assassinWorldLine75=1',
      'bayesBelief',
      'beliefBotTables=1',
      'beliefCertainFacts',
      'beliefChainProjection',
      'beliefKeyVoteCells',
      'beliefLeadBlend=0.5',
      'beliefLeadRecursive=1',
      'beliefLeadStrong',
      'beliefRecursiveLeadScope=2',
      'beliefRedAloneCells',
      'beliefStrongTables',
      'beliefTemper=73',
      'beliefUnified',
      'consensusLayerRB=7', // 站長 2026-12-05（PR #410）
      'earlyGo84=0.3',
      'earlyWhite49=0.5',
      'evidenceOnce=55',
      'evilLakeFrameHumanRate',
      'evilLakeHumanStrategy',
      'evilVouchFollowUp',
      'exactCopy93=0.6',
      'exactPick53=3', // 站長 2026-12-17（LOYAL_VIEW.md §17）
      'flowRead1210=1',
      'forcedVoteZeroBits',
      'goodBayesBad=0.8',
      'goodBayesBadKey=0.7',
      'goodBayesGood=0.7',
      'goodBayesGoodKey=0.9',
      'goodBayesR4Kept=1',
      'goodBayesVote=3',
      'goodCleanLead=1',
      'goodCleanVote=0.3',
      'goodKeyVote=0.3',
      'goodLakeInfoMax',
      'goodLakeTargetMostSuspicious',
      'goodProvenRedBar',
      'goodQuestSuccessGuard',
      'goodReuseExact=2',
      'goodReuseNoMatchPoint',
      'goodReuseWhite=1',
      'goodTailVote=0.7',
      'goodVouchFollowUp',
      'humanQuestCardRules',
      'infoValue92=0.3',
      'ironReadBelief=5', // 鐵讀法和後驗同一個方向、只付一次（#678；百科 wiki-66、226）
      'ironRuler=11', // 五格最多四紅、超前未定只分先後（#678；百科 wiki-50、66）
      'keepProvenTeam=3', // 紅方兩勝，或梅林 2:0 的強制局，證明一定會過的隊不換掉（百科 wiki-207）
      'knightCopyAny95=1',
      'knightExactCopy95=1',
      'knightRideGuard94=1',
      'lakeNoTwoFailTeam=1', // 站長 2026-12-14
      'lakeValue=3', // 站長 2026-12-23（百科 wiki-147、wiki-206）
      'leaderOppVote51=1',
      'leaderOppVote51Delta=0.05',
      'leaderReads=127',
      'leaderSelfApprove',
      'leaderSelfApproveOffTeam',
      'loyalFlowLate=7',
      'loyalFlowPick=2',
      'loyalFlowView=51',
      'loyalFresh43=1285',
      'loyalInterval=127',
      'loyalMerlinRead=2',
      'loyalR2View=6',
      'loyalRationality50=3',
      'loyalTailWhite=0.7',
      'loyalTailWhiteEarly',
      'loyalTailWhiteLast',
      'loyalTailWhiteLastTau=0.5',
      'merlinDoomedRed',
      'merlinFatalR4',
      'merlinFlowFollow=3',
      'merlinGatedThumb83=1',
      'merlinKnownRed54=7',
      'merlinLoyalBase=119',
      'merlinLoyalBaseR=0.7',
      'merlinLoyalStyle',
      'merlinNormalVote=1',
      'merlinOnTeamOwn=1',
      'merlinPublicThumb58=0.7',
      'merlinReuseExact',
      'merlinReuseNorm=3',
      'merlinSwapNarrow=2', // 閘門換了隊還帶著看得到的紅 → 有乾淨的隊就換乾淨的
      'merlinWithinLoyalRB=0.05', // 2026-12-16 梅林忠臣視角（PERCIVAL_CALIBRATION.md）
      'mordredHideR1',
      'mordredSoloApprove=1',
      'mpTailWhite=1',
      'mustFailGate',
      'oberonMatchPoint',
      'oberonSelfOnTeam',
      'ownView=0.3',
      'percivalBlueLake',
      'percivalCarry39=3',
      'percivalCertainExclusion',
      'percivalFlowLate=31',
      'percivalFlowLead=255',
      'percivalLeaderReads=0.5',
      'percivalLoyalVote',
      'percivalMerlinInfo=1',
      'percivalNoThumbsR1',
      'percivalR1Seats=1',
      'percivalR1ThumbOnThumb',
      'percivalRead39=2',
      'percivalStance=27',
      'percivalStanceTau=0.65',
      'percivalThumbLogic',
      'percivalWorldRead=7',
      'practiceFix1129=3',
      'r12Mix94=0.5',
      'r12MixSide94=2',
      'r1ReadPrior',
      'r3NormalVotePrior=0.6',
      'r3NormalVotePriorEvilOnly',
      'r4MatchPoint=3', // 站長 2026-12-14
      'redCleanLook',
      'redHideHuman',
      'redHideR1=1',
      'redHideR1Who=1',
      'redHideR4Solo=1',
      'redKeyWhite=1',
      'redLakeDisguise50=0.5',
      'redMatchPointFail',
      'redNormalVote=1',
      'redPlan92=1',
      'redPossibleClaimsOnly',
      'redR1Teammate',
      'redRankOrder',
      'redSixWhite84=1', // redPairOne78、redWhiteScope84 依站長 2026-12-08 的裁定關著
      'redSpread93=0.95',
      'redStackRate65=0.5', // 站長 2026-11-23
      'redStackRatio=0.8',
      'redVouchConsistent',
      'respondLead=47', // 2026-12-24 #678（LOYAL_VIEW.md §22）
      'respondLeadOff=135',
      'retroWhite91=2.5',
      'returnLake',
      'rule3PostLakeOnly',
      'rules488=47', // Issue #488：5、6 人局與 10 人局的站長規則
      'saveTime91=1', // 第 91 回合（像真人）
      'selfCheck=6', // 送出前再看一次：前後一致、好人兩勝先派公開說得通的隊（#678；百科 wiki-90、207）
      'showBadRules=1',
      'tailClean52=2',
      'tailFirstVote=3', // 投票先看尾家（#678；百科 wiki-206、207、148）
      'tailRedNoVouch45=0.5',
      'teamDominanceGate',
      'teamFloor=15', // 最後送出的隊不能比最穩的隊差太多（#678；百科 wiki-206、207、224）
      'teamReuse',
      'viewpoint53=3',
      'viewpointPow53=0.5',
      'wcRbrR4WC=1', // 站長 2026-12-14
    ]);
  });

  it('logic-first switches 1A–1G (logic_first.md), teamPassRank, returnLake: default, legacy, flag and env var', () => {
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
    // Batch 1C (logic_first.md 第 1C 節, 2026-10-22): the four belief switches.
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
    // Batch 1D (logic_first.md 第 7 節, 2026-10-22): the two decision gates.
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
    // constraint (vote, team exclusions, blue lake) and the red possible-claim guard.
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
