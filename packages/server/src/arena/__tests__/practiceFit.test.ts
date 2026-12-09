import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from '../../ai/AgentTuning';
import { fakePracticeRecord, PRACTICE_FIXTURE_SEATS as SEATS } from '../../__tests__/fixtures/practiceRecord';
import {
  anchorStrength,
  choosePractice,
  closeness,
  collectPracticeSpots,
  currentChoice,
  fitPracticeLayer,
  PRACTICE_ANCHOR_BASE,
  PRACTICE_ANCHOR_REAL_MAX,
  PRACTICE_WEIGHT,
  practiceHalfOf,
  replayGameFromPracticeRecord,
  type PracticeSpot,
} from '../practiceFit';
import { practiceWithout, resolveProfileTuning, validateProfile, mergeProfileWithAdjust, HOUSE_AUTHOR, type BotProfile } from '../profile';
import { buildFamilies, type Family } from '../styleKnights';
import { applyPracticeSync } from '../practiceSync';
import type { KnightSamples } from '../samples';

const fam = (id: string): Family => buildFamilies().find((f) => f.id === id)!;

/** 梅林投票：人類一律跟「開關 = 0」（P1）那次重播一樣。 */
function merlinSpots(n: number, half: 0 | 1, humanFollows: 'P1' | 'D' = 'P1'): PracticeSpot[] {
  return Array.from({ length: n }, (_, i) => ({
    type: 'vote' as const, role: 'merlin', round: 3 + (i % 3), redFails: 0, onTeam: false,
    human: humanFollows === 'P1' ? 'reject' : 'approve',
    agent: { P1: 'reject', D: 'approve' },
    half,
  }));
}

describe('practice records → replay games', () => {
  it('turns a finished practice game into a replay game with seat-indexed votes', () => {
    const g = replayGameFromPracticeRecord(fakePracticeRecord('PRACTICE-A'))!;
    expect(g).not.toBeNull();
    expect(g.seatRoles).toEqual([...SEATS]);
    expect(g.proposals.map((p) => p.leaderSeat)).toEqual([1, 2, 3, 4]);
    expect(g.proposals[1].votes[4]).toBe(true); // 5家
    expect(g.assassinTargetSeat).toBe(1);
    expect(g.winner).toBe('evil');
  });

  it('自動代刺（trace source: auto）的刺殺不當成玩家的決定：沒有刺殺那一點，勝負照舊', () => {
    const rec = fakePracticeRecord('PRACTICE-AUTO', 7);
    rec.entries = [{
      id: 1, at: 1, round: 4, attempt: 1, kind: 'assassinate', botSeat: 7, botRole: rec.seats[6].role!, botTeam: 'evil',
      action: '刺殺 1家', detail: { target: 1 }, reason: '（刺客超過 5 分鐘未選擇，伺服器照 AI 建議自動代刺）', source: 'auto',
    }];
    const g = replayGameFromPracticeRecord(rec)!;
    expect(g.assassinTargetSeat).toBeUndefined();
    expect(g.winner).toBe('evil');
    expect(replayGameFromPracticeRecord(fakePracticeRecord('PRACTICE-AUTO', 7))!.assassinTargetSeat).toBe(1);
  });

  it('skips unfinished games and records whose own seat is a bot', () => {
    expect(replayGameFromPracticeRecord(fakePracticeRecord('PRACTICE-B', 3, null))).toBeNull();
    const rec = fakePracticeRecord('PRACTICE-C');
    rec.seats[2].isBot = true;
    expect(replayGameFromPracticeRecord(rec)).toBeNull();
  });

  it('splits games into halves by game id (stable)', () => {
    const halves = Array.from({ length: 40 }, (_, i) => practiceHalfOf(`PRACTICE-${i}`));
    expect(halves).toEqual(Array.from({ length: 40 }, (_, i) => practiceHalfOf(`PRACTICE-${i}`)));
    expect(halves.filter((h) => h === 0).length).toBeGreaterThan(5);
    expect(halves.filter((h) => h === 1).length).toBeGreaterThan(5);
  });

  it('replays only the player’s own seat, once per knob setting', async () => {
    const game = replayGameFromPracticeRecord(fakePracticeRecord('PRACTICE-D', 3))!;
    let pauses = 0;
    const spots = await collectPracticeSpots([{ game, seat: 3 }], async () => { pauses += 1; });
    expect(pauses).toBeGreaterThan(0);
    expect(spots.length).toBeGreaterThan(0);
    // 3家 是忠臣：只會有忠臣的決策點（第 3 局的票），D 一定有算。
    for (const s of spots) {
      expect(s.role).toBe('loyal');
      expect(s.agent.D).toBeDefined();
      expect(s.half).toBe(practiceHalfOf('PRACTICE-D'));
    }
  }, 60_000);
});

describe('practice fitting: weight and shrinkage toward the current knight', () => {
  it('needs w × practice decisions to beat the anchor before moving a knob', () => {
    expect(DEFAULT_AGENT_TUNING.merlinNormalVote).toBe(1);
    const f = fam('merlinVote');
    const current = { key: 'merlinNormalVote' as const, value: 1 };
    const A = PRACTICE_ANCHOR_BASE;
    // 0.5 × 30 = 15 < 20：不動。0.5 × 50 = 25 > 20：整個挪到 0。
    expect(choosePractice(f, merlinSpots(30, 0), current, A)).toEqual(current);
    expect(choosePractice(f, merlinSpots(50, 0), current, A)).toEqual({ key: 'merlinNormalVote', value: 0 });
    // 同樣 30 個，權重 1（= 當成真人局）就會動：練習局的權重真的比較低。
    expect(choosePractice(f, merlinSpots(30, 0), current, A, 1)).toEqual({ key: 'merlinNormalVote', value: 0 });
    expect(PRACTICE_WEIGHT).toBe(0.5);
  });

  it('anchor grows with the knight’s real seats in those roles (capped)', () => {
    const samples = { byRole: { merlin: 50, percival: 0, loyal: 0, morgana: 0, assassin: 0, mordred: 0, oberon: 0 } } as unknown as KnightSamples;
    expect(anchorStrength(fam('merlinVote'), undefined)).toBe(PRACTICE_ANCHOR_BASE);
    expect(anchorStrength(fam('merlinVote'), samples)).toBe(PRACTICE_ANCHOR_BASE + 10);
    const many = { byRole: { ...samples.byRole, merlin: 10_000 } } as unknown as KnightSamples;
    expect(anchorStrength(fam('merlinVote'), many)).toBe(PRACTICE_ANCHOR_BASE + PRACTICE_ANCHOR_REAL_MAX);
  });

  it('closeness: same = 1, numbers fall off with distance, booleans flip to 0', () => {
    const f = fam('merlinVote');
    expect(closeness(f, { key: 'merlinNormalVote', value: 0.4 }, { key: 'merlinNormalVote', value: 0.4 })).toBe(1);
    expect(closeness(f, { key: 'merlinNormalVote', value: 0.4 }, { key: 'merlinNormalVote', value: 0.6 })).toBeCloseTo(0.8);
    const a = fam('assassin');
    expect(closeness(a, { key: 'assassinModel', value: true }, { key: 'assassinModel', value: false })).toBe(0);
  });

  it('reads the current choice from Layer 1 plus the old practice layer', () => {
    const f = fam('merlinVote');
    expect(currentChoice(f, [undefined, undefined])).toEqual({ key: 'merlinNormalVote', value: 1 });
    expect(currentChoice(f, [{ roles: { merlin: { merlinNormalVote: 0.3 } } }, undefined])).toEqual({ key: 'merlinNormalVote', value: 0.3 });
    expect(currentChoice(f, [{ roles: { merlin: { merlinNormalVote: 0.3 } } }, { roles: { merlin: { merlinNormalVote: 0.6 } } }])).toEqual({ key: 'merlinNormalVote', value: 0.6 });
    // 忠臣、派西兩個角色值不一樣 → 不動這一族。
    expect(currentChoice(fam('blueOff'), [{ roles: { loyal: { goodBayesGood: 0.6 }, percival: { goodBayesGood: 0.8 } } }])).toBeNull();
  });
});

describe('practice fitting: held-out check', () => {
  it('adopts only when the held-out half agrees better with the player than the current knight', () => {
    const fit = merlinSpots(60, 0);
    const adopted = fitPracticeLayer({ spots: [...fit, ...merlinSpots(10, 1)], layer1: undefined, practice: undefined, manualKeys: new Set() });
    const fm = adopted.families.find((x) => x.family === 'merlinVote')!;
    expect(fm.why).toBe('adopted');
    expect(fm.heldNew).toBeGreaterThan(fm.heldCurrent);
    expect(adopted.changed).toBe(true);
    expect(adopted.layer?.roles?.merlin?.merlinNormalVote).toBe(0);
    expect(adopted.changes.join('')).toContain('梅林');

    // 留出的一半和擬合的一半相反 → 不採用，練習層不變。
    const rejected = fitPracticeLayer({ spots: [...fit, ...merlinSpots(10, 1, 'D')], layer1: undefined, practice: undefined, manualKeys: new Set() });
    expect(rejected.families.find((x) => x.family === 'merlinVote')!.why).toBe('notBetter');
    expect(rejected.changed).toBe(false);
    expect(rejected.layer).toBeUndefined();

    // 留出的決策太少 → 不採用。
    const few = fitPracticeLayer({ spots: [...fit, ...merlinSpots(2, 1)], layer1: undefined, practice: undefined, manualKeys: new Set() });
    expect(few.families.find((x) => x.family === 'merlinVote')!.why).toBe('fewHeld');
  });

  it('leaves knobs the player set by hand (Layer 2) alone', () => {
    const r = fitPracticeLayer({ spots: [...merlinSpots(60, 0), ...merlinSpots(10, 1)], layer1: undefined, practice: undefined, manualKeys: new Set(['merlinNormalVote']) });
    expect(r.families.find((x) => x.family === 'merlinVote')!.why).toBe('skipManual');
    expect(r.layer).toBeUndefined();
  });

  it('keeps the old practice layer for families that did not change, and drops values equal to Layer 1', () => {
    const old = { roles: { loyal: { goodBayesGood: 0.6 }, percival: { goodBayesGood: 0.6 } } };
    const r = fitPracticeLayer({ spots: [...merlinSpots(60, 0), ...merlinSpots(10, 1)], layer1: { roles: { merlin: { merlinNormalVote: 0 } } }, practice: old, manualKeys: new Set() });
    // 第 1 層已經是 0：沒有東西要改，舊的練習層照留。
    expect(r.families.find((x) => x.family === 'merlinVote')!.why).toBe('noChange');
    expect(r.layer).toEqual(old);
  });
});

describe('practice layer in profiles', () => {
  const base: BotProfile = { schema: 1, name: 'AI騎士_測試', author: HOUSE_AUTHOR, style: '測試', official: true, roles: { merlin: { merlinNormalVote: 0.5 } } };
  const practice = { schema: 1 as const, fittedAt: '2026-12-03T10:00:00.000Z', games: 12, decisions: 80, roles: { merlin: { merlinNormalVote: 0 } } };

  it('validates the practice block for house knights only', () => {
    expect(validateProfile({ ...base, practice }, 'knight-test-01', { house: true }).ok).toBe(true);
    expect(validateProfile({ ...base, practice: { ...practice, roles: { merlin: { notAKnob: 1 } } } }, 'knight-test-01', { house: true }).ok).toBe(false);
    expect(validateProfile({ ...base, practice: { ...practice, extra: 1 } }, 'knight-test-01', { house: true }).ok).toBe(false);
    const community = { schema: 1, name: 'Bot', author: 'someone', style: 's', overrides: { redNormalVote: 0.5 }, practice };
    expect(validateProfile(community, 'bot-a').ok).toBe(false);
  });

  it('applies Layer 1 → practice layer, and Layer 2 (adjust.json) beats the practice layer', () => {
    expect(resolveProfileTuning({ ...base, practice }, 'merlin', 'good').merlinNormalVote).toBe(0);
    const merged = mergeProfileWithAdjust({ ...base, practice }, { schema: 1, roles: { merlin: { merlinNormalVote: 0.7 } } });
    expect(merged.practice).toBeUndefined();
    expect(resolveProfileTuning(merged, 'merlin', 'good').merlinNormalVote).toBe(0.7);
    expect(practiceWithout(practice, new Set(['goodBayesGood']))).toEqual(practice);
  });
});

describe('GitHub-bound knights follow the site (practice sync)', () => {
  const base: BotProfile = { schema: 1, name: 'AI騎士_測試', author: HOUSE_AUTHOR, style: '測試', official: true, roles: { merlin: { merlinNormalVote: 0.5 } } };
  const pub = { fittedAt: '2026-12-03T10:00:00.000Z', games: 12, decisions: 80, roles: { merlin: { merlinNormalVote: 0 } } };

  it('writes the site practice layer into profile.json, and removes it when the player turns it off', () => {
    const next = applyPracticeSync(base, 'knight-test-01', { knightId: 'knight-test-01', practice: pub })!;
    expect(next.practice).toEqual({ schema: 1, ...pub });
    expect(next.roles).toEqual(base.roles); // 第 1 層不動
    expect(applyPracticeSync(next, 'knight-test-01', { knightId: 'knight-test-01', practice: pub })).toBeNull();
    const off = applyPracticeSync(next, 'knight-test-01', { knightId: 'knight-test-01' })!;
    expect(off.practice).toBeUndefined();
    expect(applyPracticeSync(base, 'knight-test-01', { knightId: 'knight-test-01' })).toBeNull();
  });

  it('refuses a practice layer with knobs outside the whitelist', () => {
    expect(() => applyPracticeSync(base, 'knight-test-01', { knightId: 'knight-test-01', practice: { ...pub, roles: { merlin: { evil: 1 } } as never } })).toThrow();
  });
});
