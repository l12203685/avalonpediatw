/**
 * AI騎士 殘差層的兩道護欄（練習局 §5B〈練習被針對〉PR #263）：
 *   照抄：殘差層／心情不能把引擎的隊換成同一局上一次提議的完全照抄（引擎自己已經照抄時不管；第 1 次、強制局不管）；
 *   湖：殘差層／心情換掉的湖不能湖公開確定的好／紅（還湖除外），不看 `showBadRules`。
 * 加上第 1 局第 1 次提議的禁派組合（`rules488` 位元 2，Issue #488 A）：引擎不派的，殘差層／心情也換不進來。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { PlayerObservation, VoteRecord } from '../../ai/types';
import { DEFAULT_AGENT_TUNING } from '../../ai/AgentTuning';
import { HeuristicAgent } from '../../ai/HeuristicAgent';
import { withSeededRandom } from '../../ai/benchmark/agreement';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from '../../ai/scenarios/scenarioSuite';
import { observerLakeBreach } from '../../ai/ObserverRules';
import {
  KnightAgent, knightGuards, previousSameRoundTeam, residualCopyBreach, residualTeam, type KnightPolicy,
} from '../knightAgent';
import { RESIDUAL_VERSION, ResidualPolicy, type RankedTeam } from '../residual';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const COPY = ['P2', 'P3', 'P4'];
const OTHER = ['P1', 'P5', 'P6'];

function vote(round: number, attempt: number, leader: string, team: string[]): VoteRecord {
  return { round, attempt, leader, team, approved: false, votes: {} };
}

function obs(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P1', myRole: 'loyal' as PlayerObservation['myRole'], myTeam: 'good', playerCount: 10, allPlayerIds: IDS,
    knownEvils: [], currentRound: 1, currentLeader: 'P1', failCount: 1, questResults: [], gamePhase: 'team_select',
    voteHistory: [vote(1, 1, 'P2', COPY)], questHistory: [], proposedTeam: [], lakeHistory: [], myLakeResults: [],
    ...over,
  };
}

/** 一個照給定順序排隊／挑湖的殘差層（其他決定照引擎）。 */
function stubPolicy(teams: string[][], lake?: string): KnightPolicy {
  const base = new ResidualPolicy({ version: RESIDUAL_VERSION }, DEFAULT_AGENT_TUNING);
  const rank = (engineTeam: readonly string[], top = 3): RankedTeam[] =>
    [...teams, [...engineTeam]].slice(0, top).map((team) => ({ team: [...team], p: 1 / top }));
  return Object.assign(Object.create(base) as KnightPolicy, {
    rankTeams: (_o: PlayerObservation, engineTeam: readonly string[], top?: number) => rank(engineTeam, top),
    team: (_o: PlayerObservation, engineTeam: readonly string[]) => rank(engineTeam, 1)[0].team,
    teamScores: (_o: PlayerObservation, engineTeam: readonly string[], top: number) => rank(engineTeam, top).map(({ team }, i) => ({ team, z: -i })),
    lakeTarget: (_o: PlayerObservation, valid: readonly string[], engineTarget: string) => (lake && valid.includes(lake) ? lake : engineTarget),
  });
}

function knight(id: string, policy: KnightPolicy, tuning: Partial<typeof DEFAULT_AGENT_TUNING> = {}): KnightAgent {
  const k = new KnightAgent(id, { ...DEFAULT_AGENT_TUNING, ...tuning }, { version: RESIDUAL_VERSION });
  (k as unknown as { residualPolicy: KnightPolicy }).residualPolicy = policy;
  return k;
}

const key = (t: readonly string[]): string => [...t].sort().join(',');

afterEach(() => { knightGuards.copy = true; knightGuards.lake = true; });

describe('照抄護欄 — residualCopyBreach', () => {
  it('flags only a residual swap to an exact copy of the previous same-round proposal', () => {
    const o = obs();
    expect(previousSameRoundTeam(o)).toEqual(COPY);
    expect(residualCopyBreach(o, ['P4', 'P2', 'P3'], OTHER)).toBe(true);
    // 引擎自己的隊已經是照抄 → 不管。
    expect(residualCopyBreach(o, COPY, ['P3', 'P4', 'P2'])).toBe(false);
    // 換一個人不算照抄。
    expect(residualCopyBreach(o, ['P2', 'P3', 'P5'], OTHER)).toBe(false);
  });

  it('ignores the first proposal, the forced fifth, and a previous proposal from another round', () => {
    expect(residualCopyBreach(obs({ failCount: 0 }), COPY, OTHER)).toBe(false);
    expect(residualCopyBreach(obs({ failCount: 4, voteHistory: [1, 2, 3, 4].map((a) => vote(1, a, `P${a + 1}`, COPY)) }), COPY, OTHER)).toBe(false);
    expect(residualCopyBreach(obs({ currentRound: 2, voteHistory: [{ ...vote(1, 1, 'P2', COPY), approved: true }] }), COPY, OTHER)).toBe(false);
  });

  it('can be switched off for measurement', () => {
    knightGuards.copy = false;
    expect(residualCopyBreach(obs(), COPY, OTHER)).toBe(false);
  });
});

describe('第 1 局第 1 次提議的禁派組合 — residualTeam、心情（Issue #488 A）', () => {
  const FIRST = { failCount: 0, voteHistory: [] };
  const BAN = ['P1', 'P2', 'P3']; // 123
  const engine = ['P1', 'P7', 'P8'];
  const on = { ...DEFAULT_AGENT_TUNING, rules488: 2 };
  const off = { ...DEFAULT_AGENT_TUNING, rules488: 0 };

  it('skips a banned combo for the next residual team (blue and red seats); off = the residual top pick', () => {
    const red = { myTeam: 'evil' as const, myRole: 'assassin' as PlayerObservation['myRole'], knownEvils: ['P9'] };
    for (const seat of [{}, red]) {
      expect(residualTeam(stubPolicy([BAN, OTHER]), on, obs({ ...FIRST, ...seat }), engine)).toEqual(OTHER);
      expect(residualTeam(stubPolicy([BAN, OTHER]), off, obs({ ...FIRST, ...seat }), engine)).toEqual(BAN);
    }
    // 只禁遊戲的第一次提議。
    expect(residualTeam(stubPolicy([BAN, OTHER]), on, obs(), engine)).toEqual(BAN);
  });

  it('5 players: 12 / 34 / 45 / 15 are skipped too', () => {
    const five = obs({ ...FIRST, playerCount: 5, allPlayerIds: IDS.slice(0, 5) });
    for (const t of [['P1', 'P2'], ['P3', 'P4'], ['P4', 'P5'], ['P1', 'P5']]) {
      expect(residualTeam(stubPolicy([t, ['P1', 'P3']]), on, five, ['P1', 'P4'])).toEqual(['P1', 'P3']);
    }
  });

  it('KnightAgent.act: a residual layer (and a tilted mood) that ranks a banned combo first still submits a legal one; bit off = the banned one goes out', () => {
    const o = obs(FIRST);
    const banned = [key(BAN), key(['P1', 'P5', 'P10'])];
    for (const mood of [false, true]) {
      const sent = (rules488: number): string[] => {
        const k = knight('P1', stubPolicy([BAN, ['P1', 'P5', 'P10'], OTHER]), { rules488 });
        if (mood) Object.assign(k as unknown as Record<string, unknown>, { chatMood: { config: { aspects: ['execution'] }, view: () => ({ level: 'tilt', intensity: 1, grudge: new Map(), trust: new Map() }) } });
        k.onGameStart(o);
        return Array.from({ length: 6 }, (_, i) => {
          const a = withSeededRandom(`ban-${i}`, () => k.act(o));
          expect(a.type).toBe('team_select');
          return a.type === 'team_select' ? key(a.teamIds) : '';
        });
      };
      expect(sent(0).some((t) => banned.includes(t)), `bit off, mood ${mood}`).toBe(true);
      expect(sent(2).filter((t) => banned.includes(t)), `bit on, mood ${mood}`).toEqual([]);
    }
  });
});

describe('照抄護欄 — residualTeam', () => {
  it('skips the copy and takes the next residual team (blue and red seats)', () => {
    const engine = ['P1', 'P7', 'P8'];
    expect(residualTeam(stubPolicy([COPY, OTHER]), DEFAULT_AGENT_TUNING, obs(), engine)).toEqual(OTHER);
    const red = obs({ myTeam: 'evil', myRole: 'assassin' as PlayerObservation['myRole'], knownEvils: ['P9'] });
    expect(residualTeam(stubPolicy([COPY, OTHER]), DEFAULT_AGENT_TUNING, red, engine)).toEqual(OTHER);
  });

  it('keeps the copy when the engine already copied, and keeps the residual top pick when it is not a copy', () => {
    expect(key(residualTeam(stubPolicy([COPY, OTHER]), DEFAULT_AGENT_TUNING, obs(), ['P3', 'P2', 'P4']))).toBe(key(COPY));
    expect(residualTeam(stubPolicy([OTHER, COPY]), DEFAULT_AGENT_TUNING, obs(), ['P1', 'P7', 'P8'])).toEqual(OTHER);
  });

  it('falls back to the engine team when only copies are offered', () => {
    expect(residualTeam(stubPolicy([COPY, COPY, COPY, COPY, COPY]), DEFAULT_AGENT_TUNING, obs(), ['P1', 'P7', 'P8'])).toEqual(['P1', 'P7', 'P8']);
  });

  it('KnightAgent.act never turns a non-copy engine team into the copy', () => {
    const o = obs();
    const seed = 'knight-copy-guard';
    const engine = new HeuristicAgent('P1', undefined, undefined, { ...DEFAULT_AGENT_TUNING });
    engine.onGameStart(o);
    const e = withSeededRandom(seed, () => engine.act(o));
    expect(e.type === 'team_select' && key(e.teamIds) !== key(COPY)).toBe(true);
    const k = knight('P1', stubPolicy([COPY, OTHER]));
    k.onGameStart(o);
    const a = withSeededRandom(seed, () => k.act(o));
    expect(a.type).toBe('team_select');
    expect(a.type === 'team_select' && key(a.teamIds)).not.toBe(key(COPY));
    // 護欄關掉 → 殘差層的第一名（照抄）。12/03 起 `knightCopyAny95`、`knightExactCopy95` 預設開，也要一起關才會照抄。
    knightGuards.copy = false;
    const k1 = knight('P1', stubPolicy([COPY, OTHER]));
    k1.onGameStart(o);
    const c = withSeededRandom(seed, () => k1.act(o));
    expect(c.type === 'team_select' && key(c.teamIds)).not.toBe(key(COPY));
    const k2 = knight('P1', stubPolicy([COPY, OTHER]), { knightCopyAny95: 0, knightExactCopy95: 0 });
    k2.onGameStart(o);
    const b = withSeededRandom(seed, () => k2.act(o));
    expect(b.type === 'team_select' && key(b.teamIds)).toBe(key(COPY));
  });
});

describe('湖護欄 — publicly certain targets, regardless of showBadRules', () => {
  // 5、6、0 三紅（湖與任務證明），1 公開確定是好；見 ObserverRules.test「never a publicly proven red」。
  const SB = ['123', '234', '345', '456', '560', 'xxx', '6789', '7890', '1890', '1290', '1278', 'ooox'];
  const lakeObs = (): PlayerObservation => observationOf(buildScenario({
    id: 't', cls: 'x', title: 't', source: 's', roles: '560789', record: [...SB, '0>7 o', '1234 5+ 0+', 'oooo'], ask: { kind: 'lakeTarget' } as ScenarioAsk, expect: [],
  } as ScenarioFixture));

  for (const sbr of [0, 1]) {
    it(`showBadRules=${sbr}: a residual pick of a publicly proven good / red falls back to the engine pick; other picks stay`, () => {
      const o = lakeObs();
      const me = o.myPlayerId;
      const valid = IDS.filter((id) => id !== me && !(o.lakeHistory ?? []).some((l) => l.holderId === id));
      const seed = `knight-lake-guard-${sbr}`;
      const engine = new HeuristicAgent(me, undefined, undefined, { ...DEFAULT_AGENT_TUNING, showBadRules: sbr });
      engine.onGameStart(o);
      const t = withSeededRandom(seed, () => engine.pickLakeTarget(o, valid));
      expect(observerLakeBreach(o, me, 'P1')).toBe('OBS-LG');
      expect(observerLakeBreach(o, me, 'P5')).toBe('OBS-LR');
      let checked = 0;
      for (const bad of ['P1', 'P5']) {
        if (bad === t) continue;
        checked++;
        const k = knight(me, stubPolicy([], bad), { showBadRules: sbr });
        k.onGameStart(o);
        expect(withSeededRandom(seed, () => k.pickLakeTarget(o, valid))).toBe(t);
      }
      expect(checked).toBeGreaterThan(0);
      // 這個局面只剩 8 家不是公開確定的；殘差層挑 8 家 → 照用。
      const k = knight(me, stubPolicy([], 'P8'), { showBadRules: sbr });
      k.onGameStart(o);
      expect(withSeededRandom(seed, () => k.pickLakeTarget(o, valid))).toBe('P8');
    });
  }

  it('with the guard off and showBadRules=0 the residual pick goes through (the pre-#256 behaviour)', () => {
    knightGuards.lake = false;
    const o = lakeObs();
    const me = o.myPlayerId;
    const valid = IDS.filter((id) => id !== me && !(o.lakeHistory ?? []).some((l) => l.holderId === id));
    const k = knight(me, stubPolicy([], 'P1'), { showBadRules: 0 });
    k.onGameStart(o);
    expect(withSeededRandom('knight-lake-off', () => k.pickLakeTarget(o, valid))).toBe('P1');
  });
});
