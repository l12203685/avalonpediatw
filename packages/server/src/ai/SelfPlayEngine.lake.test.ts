/**
 * SelfPlayEngine — Lady of the Lake targeting logic tests.
 *
 * Covers SSoT §4.3 / §6.9 / §8.3 + Edward 2026-04-22 12:39 +08 correction
 * ("紅方湖中女神當然可以湖隊友並宣告隊友是好人 / 不用刻意避開"):
 *   - Good holder MUST NOT lake known evils (no new info).
 *   - Evil holder MAY lake allies — a pressured ally is a valid wash target.
 *   - Evil holder picks the most Merlin-like opponent only when ally pressure
 *     isn't higher than the opponent's Merlin signal.
 *   - Evil holder's announcement hook washes allies as "good" and calls
 *     suspected Merlin opponents "good" to disguise assassination intel.
 *   - Legacy behaviour preserved behind `AVALON_USE_SMART_LAKE=0` feature flag.
 *   - Fix #2 regression behaviour preserved behind
 *     `AVALON_EVIL_LAKE_BRING_FRIEND=0`.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SelfPlayEngine } from './SelfPlayEngine';
import { RandomAgent } from './RandomAgent';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING } from './AgentTuning';
import { HUMAN_FRAME_RATE } from './LakePolicy';
import { withSeededRandom } from './benchmark/agreement';
import type { PlayerObservation, VoteRecord, QuestRecord } from './types';

// 2026-10-12: the production default (`DEFAULT_AGENT_TUNING`) flips the good
// holder to "most suspicious" and the evil claim to "always good". The tests
// below pin the pre-2026-10-12 policy, so they pass the legacy tuning
// explicitly; `SelfPlayEngine.tuning.test.ts` / `LakePolicy.tuning.test.ts`
// cover the switches. The two assertions on the new default pass
// `DEFAULT_AGENT_TUNING` explicitly too: the engine's default argument is
// `getDefaultAgentTuning()`, which re-reads `AVALON_TUNING_*` from the
// environment on every call, and strength_benchmark.md tells developers to
// export those variables as a temporary switch.
//
// 2026-10-13: `evilLakeHumanStrategy` (Edward's ruling: a red holder keeps
// the lake on a visible teammate and declares them good). First measured
// −0.6pp as red and left off; the same day Edward decided to turn it on
// anyway (「紅方新湖法先打開，變弱應該從其他地方調整修正」), so it is in
// the production default. The evil-holder tests below pin the older evil
// branch with `LEGACY` / `PREVIOUS_DEFAULT` explicitly and check the human
// strategy (`HUMAN_STRATEGY`) next to it. Round 2 (same day) also put
// `evilLakeFrameHumanRate` in the default: a blue target is then framed at
// the human rate of the state (a seeded `Math.random` draw), so
// `HUMAN_STRATEGY` pins the deterministic claim rule of 第 6 節 and the
// production default is checked as a rate.
// `LakePolicy.tuning.test.ts` covers the strategy itself.
const LEGACY = { ...LEGACY_AGENT_TUNING };
const PRODUCTION = { ...DEFAULT_AGENT_TUNING };
const PREVIOUS_DEFAULT = {
  ...DEFAULT_AGENT_TUNING,
  evilLakeHumanStrategy: false,
  evilVouchFollowUp: false,
  evilLakeFrameHumanRate: false,
};
// 站長裁定 2026-12-02（#301 選 C、#302 第 4 題）：預設的紅方持湖改成把下一湖算進去（`redPlan92`）並混合（`redLakeDisguise50`），
// 這裡的「10/13 盡量湖隊友」照舊用那兩個關掉的設定釘住。
const RULING_1013 = { ...DEFAULT_AGENT_TUNING, redPlan92: 0, redLakeDisguise50: 0 };
const HUMAN_STRATEGY = { ...RULING_1013, evilLakeHumanStrategy: true, evilLakeFrameHumanRate: false };

function makeObs(partial: Partial<PlayerObservation> & {
  allPlayerIds: string[];
  knownEvils:   string[];
}): PlayerObservation {
  return {
    myPlayerId:    partial.myPlayerId ?? partial.allPlayerIds[0],
    myRole:        partial.myRole ?? 'loyal',
    myTeam:        partial.myTeam ?? 'good',
    playerCount:   partial.allPlayerIds.length,
    allPlayerIds:  partial.allPlayerIds,
    knownEvils:    partial.knownEvils,
    currentRound:  partial.currentRound ?? 3,
    currentLeader: partial.currentLeader ?? partial.allPlayerIds[0],
    failCount:     partial.failCount ?? 0,
    questResults:  partial.questResults ?? [],
    gamePhase:     partial.gamePhase ?? 'team_select',
    voteHistory:   partial.voteHistory ?? [],
    questHistory:  partial.questHistory ?? [],
    proposedTeam:  partial.proposedTeam ?? [],
  };
}

describe('SelfPlayEngine — pickLadyTarget (smart path)', () => {
  let engine: SelfPlayEngine;

  beforeEach(() => {
    delete process.env.AVALON_USE_SMART_LAKE; // default → smart on
    engine = new SelfPlayEngine();
  });

  // ── Good holder ──────────────────────────────────────────────

  it('good holder never picks a known evil (§8.3)', () => {
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];
    const obs = makeObs({
      myPlayerId:   'P1',
      myRole:       'merlin',
      myTeam:       'good',
      allPlayerIds: ids,
      knownEvils:   ['P3', 'P5'],
    });
    const validTargets = ids.filter(id => id !== 'P1'); // holder excluded
    for (let i = 0; i < 20; i++) {
      const target = engine.pickLadyTarget('good', obs, validTargets);
      expect(['P3', 'P5']).not.toContain(target);
      expect(target).not.toBe('P1');
      expect(validTargets).toContain(target);
    }
  });

  it('good holder prefers the LOWEST-suspicion (highest-blue) unknown-camp player — Edward 2026-04-29 fundamental fix #2', () => {
    // Edward 2026-04-29 13:35: lake target should prioritise low red
    // (high blue) to build a trust chain (硬規則 4: 首湖藍 → 持續湖到
    // 藍). P2 / P5 / P6 appeared on failed quests → high red. P4 was
    // on R1 fail but cleaned up by R3 success. P7 only on a success
    // quest → lowest red (cleanest blue). New behaviour: pick P7.
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];
    const questHistory: QuestRecord[] = [
      { round: 1, team: ['P1', 'P2', 'P4'], result: 'fail',    failCount: 1 },
      { round: 2, team: ['P2', 'P5', 'P6'], result: 'fail',    failCount: 1 },
      { round: 3, team: ['P1', 'P4', 'P7'], result: 'success', failCount: 0 },
    ];
    const obs = makeObs({
      myPlayerId:   'P1',
      myRole:       'merlin',
      myTeam:       'good',
      allPlayerIds: ids,
      knownEvils:   ['P3'],
      questHistory,
    });
    const validTargets = ids.filter(id => id !== 'P1');
    const target = engine.pickLadyTarget('good', obs, validTargets, LEGACY);
    expect(target).toBe('P7'); // lowest suspicion (only-on-success), unknown-camp
    // 2026-10-12 `goodLakeTargetMostSuspicious` (pinned with
    // goodLakeInfoMax off, so the expectation does not depend on which
    // good-lake rule the production default carries): the most suspicious
    // unknown-camp seat instead — P2 (two failed quests).
    // 表壞認定規則（2026-11-30）：P2 公開確定是紅（R3 A1 乾淨隊 P1、P4、P7 → R1 的紅只能是 P2），湖他沒有任何理由——規則關掉才是舊的 P2。
    const mostSuspicious = { ...PRODUCTION, lakeValue: 0, goodLakeTargetMostSuspicious: true, goodLakeInfoMax: false, showBadRules: 0 };
    expect(engine.pickLadyTarget('good', obs, validTargets, mostSuspicious)).toBe('P2');
    expect(engine.pickLadyTarget('good', obs, validTargets, { ...mostSuspicious, showBadRules: 1 })).not.toBe('P2');
    // 2026-10-13 `goodLakeInfoMax` (GoodLakeInfo.ts, takes precedence):
    // P4 — on the failed R1 mission and the passed R3 one; most likely
    // good of the R1 members, and inspecting him settles who failed R1.
    expect(engine.pickLadyTarget('good', obs, validTargets, { ...mostSuspicious, goodLakeInfoMax: true })).toBe('P4');
  });

  it('good holder falls back to any valid target when all remaining are known evil', () => {
    const ids = ['P1', 'P2', 'P3'];
    // All other players are known evil → fallback to first valid deterministically.
    const obs = makeObs({
      myPlayerId:   'P1',
      myRole:       'merlin',
      myTeam:       'good',
      allPlayerIds: ids,
      knownEvils:   ['P2', 'P3'],
    });
    const validTargets = ['P2', 'P3'];
    const target = engine.pickLadyTarget('good', obs, validTargets);
    expect(validTargets).toContain(target);
  });

  // ── Edward 2026-04-29 fundamental fix #2 — trust-chain regression cases ──

  it('good loyal lakes the cleanest blue when no known-evil — Edward 2026-04-29 self-play case', () => {
    // Mirrors Edward 13:35 self-play: R1 任務 130 oox (1 fail) →
    // 1家 紅嫌 ≥ 0.7. R2 通過 2370 oooo → 0 家拿湖. 0 家(忠臣) 該湖
    // LOW 紅嫌 (e.g. seat 2/3/7 — clean R2 success) 不該湖 high 紅嫌
    // (seat 1 — appeared on R1 fail).
    const ids = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9'];
    const questHistory: QuestRecord[] = [
      // R1 failed: P1, P3, P0 on team → P1/P3 push red signal (P0 is holder).
      { round: 1, team: ['P0', 'P1', 'P3'], result: 'fail',    failCount: 1 },
      // R2 succeeded: P2, P3, P7, P0 on team — P3 also on R2 → mixed,
      // but P2 / P7 only-on-success → clean blue.
      { round: 2, team: ['P0', 'P2', 'P3', 'P7'], result: 'success', failCount: 0 },
    ];
    const obs = makeObs({
      myPlayerId:   'P0',
      myRole:       'loyal',
      myTeam:       'good',
      allPlayerIds: ids,
      knownEvils:   [],
      questHistory,
    });
    // P0 is the holder. validTargets exclude self.
    const validTargets = ids.filter(id => id !== 'P0');
    const target = engine.pickLadyTarget('good', obs, validTargets, LEGACY);
    // Must NOT lake the highest-red (P1 — pure R1-fail with no recovery).
    expect(target).not.toBe('P1');
    // Should lake either P2 or P7 (only on success — cleanest blue).
    // Tiebreak by allPlayerIds index → P2 first.
    expect(['P2', 'P7']).toContain(target);
  });

  it('good holder ascending preference is deterministic by tiebreak when scores tie', () => {
    // Empty history → everybody is the same. Default (`lakeValue`): the tail of the next round, never the seat number (owner 11/10).
    // The older model sorted ties by allPlayerIds order.
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5'];
    const obs = makeObs({
      myPlayerId:   'P1',
      myRole:       'merlin',
      myTeam:       'good',
      allPlayerIds: ids,
      knownEvils:   [],
      questHistory: [],
    });
    const validTargets = ['P2', 'P3', 'P4', 'P5'];
    expect(engine.pickLadyTarget('good', obs, validTargets, PRODUCTION)).toBe('P5');
    expect(engine.pickLadyTarget('good', obs, validTargets, { ...PRODUCTION, lakeValue: 0 })).toBe('P2');
  });

  // ── Evil holder (Edward 2026-04-22 12:39 +08 — allies allowed) ─────────

  it('evil holder lakes a visibly pressured ally to wash them with a "good" claim', () => {
    // Edward: 「紅方湖中女神當然可以湖隊友並宣告隊友是好人」
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];
    // P1 assassin, knownEvils = [P3, P5].
    // P3 appeared on a failed quest (publicly suspected) → wash candidate.
    // Opponents (P2/P4/P6/P7) show no strong Merlin signal.
    const questHistory: QuestRecord[] = [
      { round: 1, team: ['P3', 'P4', 'P7'], result: 'fail',    failCount: 1 },
      { round: 2, team: ['P2', 'P6', 'P7'], result: 'success', failCount: 0 },
    ];
    const obs = makeObs({
      myPlayerId:   'P1',
      myRole:       'assassin',
      myTeam:       'evil',
      allPlayerIds: ids,
      knownEvils:   ['P3', 'P5'],
      questHistory,
    });
    const validTargets = ids.filter(id => id !== 'P1');
    const target = engine.pickLadyTarget('evil', obs, validTargets, LEGACY);
    expect(target).toBe('P3'); // pressured ally washed, not filtered out
    // Declaration hook → publicly claim ally is "good".
    expect(engine.decideLakeAnnouncement('evil', 'P3', obs, 'evil', LEGACY)).toBe('good');
    // Same wash under the 10/13 ruling and under the opt-in human
    // strategy (the pressured ally is also the one P1 never left off a team).
    expect(engine.pickLadyTarget('evil', obs, validTargets, RULING_1013)).toBe('P3');
    expect(engine.pickLadyTarget('evil', obs, validTargets, HUMAN_STRATEGY)).toBe('P3');
    expect(engine.decideLakeAnnouncement('evil', 'P3', obs, 'evil', HUMAN_STRATEGY)).toBe('good');
  });

  it('evil holder lakes the most Merlin-like opponent when no ally is under pressure', () => {
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];
    // P1 assassin, knownEvils = [P3 Mordred, P5 Morgana]. Allies clean → no wash needed.
    // P4 rejected both teams containing knownEvils → strongest Merlin signal.
    const voteHistory: VoteRecord[] = [
      {
        round: 1, attempt: 1, leader: 'P2', team: ['P2', 'P3', 'P7'], approved: false,
        votes: { P1: true, P2: true, P3: true, P4: false, P5: true, P6: true, P7: false },
      },
      {
        round: 1, attempt: 2, leader: 'P4', team: ['P4', 'P6', 'P7'], approved: true,
        votes: { P1: false, P2: true, P3: false, P4: true, P5: false, P6: true, P7: true },
      },
      {
        round: 2, attempt: 1, leader: 'P5', team: ['P5', 'P3', 'P6'], approved: false,
        votes: { P1: true, P2: false, P3: true, P4: false, P5: true, P6: true, P7: true },
      },
    ];
    const obs = makeObs({
      myPlayerId:   'P1',
      myRole:       'assassin',
      myTeam:       'evil',
      allPlayerIds: ids,
      knownEvils:   ['P3', 'P5'],
      voteHistory,
    });
    const validTargets = ids.filter(id => id !== 'P1');
    const target = engine.pickLadyTarget('evil', obs, validTargets, LEGACY);
    expect(target).toBe('P4');
    // Declare "good" on the Merlin-like opponent to disguise assassination intel.
    expect(engine.decideLakeAnnouncement('evil', 'P4', obs, 'good', LEGACY)).toBe('good');
    // Human strategy (盡量湖隊友, default since 2026-10-13): a visible teammate is legal and
    // another lake follows → lake the teammate, declare "good".
    const human = engine.pickLadyTarget('evil', obs, validTargets, HUMAN_STRATEGY);
    expect(['P3', 'P5']).toContain(human);
    expect(engine.decideLakeAnnouncement('evil', human, obs, 'evil', HUMAN_STRATEGY)).toBe('good');
  });

  it('evil holder declares "evil" on a clean non-Merlin-like opponent to muddy narrative', () => {
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5'];
    // P1 assassin, knownEvils = [P3]. Allies clean, opponents clean.
    // P2 has zero Merlin signal → declaring "evil" (a lie) injects confusion.
    const obs = makeObs({
      myPlayerId:   'P1',
      myRole:       'assassin',
      myTeam:       'evil',
      allPlayerIds: ids,
      knownEvils:   ['P3'],
    });
    expect(engine.decideLakeAnnouncement('evil', 'P2', obs, 'good', LEGACY)).toBe('evil');
    // `evilLakeClaimAlwaysGood` is NOT in the production default (更像真人但紅方 −0.5pp，
    // docs/ai/strength_benchmark.md); without the human strategy the old
    // branch still muddies; switched on it says "good".
    expect(engine.decideLakeAnnouncement('evil', 'P2', obs, 'good', PREVIOUS_DEFAULT)).toBe('evil');
    expect(engine.decideLakeAnnouncement('evil', 'P2', obs, 'good', { ...PREVIOUS_DEFAULT, evilLakeClaimAlwaysGood: true })).toBe('good');
    // Human strategy (2026-10-13, in the default since Edward's decision): a
    // blue with no shared failed mission (red not listening) gets the
    // truthful "good".
    expect(engine.decideLakeAnnouncement('evil', 'P2', obs, 'good', HUMAN_STRATEGY)).toBe('good');
    // Production default (+ `evilLakeFrameHumanRate`, 2026-10-13 round 2):
    // the same blue is framed at the human rate of this state (13.4%: no
    // shared failed mission, red not listening), otherwise truthful.
    let framed = 0;
    for (let i = 0; i < 1000; i++) {
      if (withSeededRandom(`claim${i}`, () => engine.decideLakeAnnouncement('evil', 'P2', obs, 'good', PRODUCTION)) === 'evil') framed++;
    }
    expect(framed / 1000).toBeGreaterThan(HUMAN_FRAME_RATE.notSharedNotListening - 0.04);
    expect(framed / 1000).toBeLessThan(HUMAN_FRAME_RATE.notSharedNotListening + 0.04);
  });

  it('evil holder with no pressured ally and no distinct opponent picks deterministically', () => {
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5'];
    // P1 assassin, knownEvils = [P3]. No vote / quest history → every opponent tied at 0.
    // Ally pressure = 0 ≤ opponent score 0, but ally pressure must be > 0 to trigger wash,
    // so holder falls through to opponent branch, picking the first by allPlayerIds tiebreak.
    const obs = makeObs({
      myPlayerId:   'P1',
      myRole:       'assassin',
      myTeam:       'evil',
      allPlayerIds: ids,
      knownEvils:   ['P3'],
    });
    const validTargets = ['P2', 'P3', 'P4', 'P5'];
    const target = engine.pickLadyTarget('evil', obs, validTargets, LEGACY);
    expect(['P2', 'P4', 'P5']).toContain(target);
    expect(target).not.toBe('P3'); // no pressure on ally → no wash
    // Human strategy (default): the teammate is laked even without pressure (盡量湖隊友).
    expect(engine.pickLadyTarget('evil', obs, validTargets, HUMAN_STRATEGY)).toBe('P3');
  });
});

describe('SelfPlayEngine — evil lake (Fix #2 filter-out-allies regression flag)', () => {
  let engine: SelfPlayEngine;

  beforeEach(() => {
    delete process.env.AVALON_USE_SMART_LAKE;
    process.env.AVALON_EVIL_LAKE_BRING_FRIEND = '0';
    engine = new SelfPlayEngine();
  });

  afterEach(() => {
    delete process.env.AVALON_EVIL_LAKE_BRING_FRIEND;
  });

  it('with bring-friend flag off, evil holder restores Fix #2 filter-out-allies behaviour', () => {
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];
    // Same setup as the "pressured ally" case above — but flag forces old behaviour.
    const questHistory: QuestRecord[] = [
      { round: 1, team: ['P3', 'P4', 'P7'], result: 'fail', failCount: 1 },
    ];
    const obs = makeObs({
      myPlayerId:   'P1',
      myRole:       'assassin',
      myTeam:       'evil',
      allPlayerIds: ids,
      knownEvils:   ['P3', 'P5'],
      questHistory,
    });
    const validTargets = ids.filter(id => id !== 'P1');
    const target = engine.pickLadyTarget('evil', obs, validTargets, LEGACY);
    expect(target).not.toBe('P3');
    expect(target).not.toBe('P5');
    expect(['P2', 'P4', 'P6', 'P7']).toContain(target);
    // `evilLakeHumanStrategy` (opt-in, 2026-10-13) supersedes this regression flag.
    expect(['P3', 'P5']).toContain(engine.pickLadyTarget('evil', obs, validTargets, HUMAN_STRATEGY));
  });
});

describe('SelfPlayEngine — pickLadyTarget (legacy path via feature flag)', () => {
  let engine: SelfPlayEngine;

  beforeEach(() => {
    process.env.AVALON_USE_SMART_LAKE = '0';
    engine = new SelfPlayEngine();
  });

  afterEach(() => {
    delete process.env.AVALON_USE_SMART_LAKE;
  });

  it('legacy good holder picks knownEvils[0] when present (regression guard)', () => {
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5'];
    const obs = makeObs({
      myPlayerId:   'P1',
      myRole:       'merlin',
      myTeam:       'good',
      allPlayerIds: ids,
      knownEvils:   ['P3', 'P4'],
    });
    const validTargets = ['P2', 'P3', 'P4', 'P5'];
    const target = engine.pickLadyTarget('good', obs, validTargets);
    // Legacy: picks first knownEvil in valid targets (= P3, the waste-the-lake bug).
    expect(target).toBe('P3');
  });

  it('legacy evil holder picks randomly without filtering known evils (bug preserved)', () => {
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5'];
    const obs = makeObs({
      myPlayerId:   'P1',
      myRole:       'assassin',
      myTeam:       'evil',
      allPlayerIds: ids,
      knownEvils:   ['P3'],
    });
    const validTargets = ['P2', 'P3', 'P4', 'P5'];
    // Pick many times; legacy may land on P3 (a teammate). Smart path never does.
    const results = new Set<string>();
    for (let i = 0; i < 200; i++) {
      results.add(engine.pickLadyTarget('evil', obs, validTargets));
    }
    // Legacy random produces a superset including every valid target.
    expect(results.size).toBeGreaterThan(1);
  });
});

describe('SelfPlayEngine — lake regression (full self-play integration)', () => {
  it('runs a 7-player heuristic game with smart lake enabled', async () => {
    delete process.env.AVALON_USE_SMART_LAKE;
    const engine = new SelfPlayEngine();
    const agents = Array.from({ length: 7 }, (_, i) => new RandomAgent(`R-${i + 1}`));
    const result = await engine.runGame(agents, false);

    expect(result.playerCount).toBe(7);
    expect(['good', 'evil']).toContain(result.winner);
    expect(result.rounds).toBeGreaterThan(0);
  }, 15_000);
});
