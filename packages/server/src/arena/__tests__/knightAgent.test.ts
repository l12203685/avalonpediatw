/**
 * 正式對局也套殘差層（站長 2026-11-27）：練習台、房間、補位機器人用的 `createKnightAgent` 和擂台的座位是同一個 KnightAgent，
 * 同一個局面做一樣的決定；硬規則照舊；殘差層出錯照引擎；`KNIGHT_RESIDUAL_LIVE=off` 只套開關。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerObservation } from '../../ai/types';
import { HeuristicAgent } from '../../ai/HeuristicAgent';
import { withSeededRandom } from '../../ai/benchmark/agreement';
import { createKnightAgent, getKnight, DEFAULT_KNIGHT_ID } from '../knights';
import { KnightAgent, applyResidualAction, knightLayerOf, knightPolicyOf, liveResidualEnabled, residualFallbackCounter } from '../knightAgent';
import { resolveProfileTuning } from '../profile';
import { ResidualPolicy } from '../residual';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);

function obs(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 'P1', myRole: 'loyal' as PlayerObservation['myRole'], myTeam: 'good', playerCount: 10, allPlayerIds: IDS,
    knownEvils: [], currentRound: 1, currentLeader: 'P1', failCount: 0, questResults: [], gamePhase: 'team_select',
    voteHistory: [], questHistory: [], proposedTeam: [], lakeHistory: [], myLakeResults: [],
    ...over,
  };
}

afterEach(() => { vi.unstubAllEnvs(); });

describe('createKnightAgent (live games)', () => {
  it('a knight with residual weights becomes a KnightAgent; 百科 / unknown stay plain', () => {
    expect(getKnight('knight-ed-01')?.profile?.residual).toBeDefined();
    const ed = createKnightAgent('BOT-1', 'knight-ed-01', 'loyal', 'good');
    expect(ed).toBeInstanceOf(KnightAgent);
    expect(ed.tuning.goodBayesBad).toBe(0.99);
    expect(createKnightAgent('BOT-2', DEFAULT_KNIGHT_ID, 'loyal', 'good')).not.toBeInstanceOf(KnightAgent);
    expect(createKnightAgent('BOT-3', 'no-such-knight', 'loyal', 'good')).not.toBeInstanceOf(KnightAgent);
    // 策略層（base）先、騎士的開關蓋上去。
    const based = createKnightAgent('BOT-4', 'knight-ed-01', 'loyal', 'good', { goodBayesBad: 0.6, redNormalVote: 0.4 });
    expect(based.tuning.goodBayesBad).toBe(0.99);
    expect(based.tuning.redNormalVote).toBe(0.4);
  });

  it('KNIGHT_RESIDUAL_LIVE=off keeps only the knobs (as before #222 went live)', () => {
    vi.stubEnv('KNIGHT_RESIDUAL_LIVE', 'off');
    expect(liveResidualEnabled()).toBe(false);
    const ed = createKnightAgent('BOT-1', 'knight-ed-01', 'loyal', 'good');
    expect(ed).toBeInstanceOf(HeuristicAgent);
    expect(ed).not.toBeInstanceOf(KnightAgent);
    expect(ed.tuning.goodBayesBad).toBe(0.99);
    vi.stubEnv('KNIGHT_RESIDUAL_LIVE', '');
    expect(liveResidualEnabled()).toBe(true);
  });

  it('makes the same decisions as the arena seat (engine + knobs, then the live imitation layer)', () => {
    const profile = getKnight('knight-ed-01')!.profile!;
    const spots: PlayerObservation[] = [
      obs({ myRole: 'loyal' as PlayerObservation['myRole'], currentLeader: 'P1', gamePhase: 'team_select' }),
      obs({ myRole: 'loyal' as PlayerObservation['myRole'], gamePhase: 'team_vote', currentLeader: 'P3', proposedTeam: ['P3', 'P4', 'P5'] }),
    ];
    // 全場第一次派隊的個人偏好（`ownView`）一份觀察只抽一次：兩邊各拿一份，才會各抽一次、用掉一樣多的亂數。換 10 個種子比。
    // 風格層照正式對局挑的那一版（`knightLayerOf`；有 v4 就是 v4），不寫死 v3：寫死時兩邊是不同的模型，只有碰巧才一樣。
    for (const spot of spots) for (let i = 0; i < 10; i++) {
      const [o, o2] = [structuredClone(spot), structuredClone(spot)];
      const tuning = resolveProfileTuning(profile, 'loyal', 'good');
      const engine = new HeuristicAgent('P1', undefined, undefined, tuning);
      engine.onGameStart(o);
      expect(engine.tuning.ownView).toBeGreaterThan(0);
      const seed = `knight-agent-parity|${o.gamePhase}|${i}`;
      const expected = withSeededRandom(seed, () => applyResidualAction(knightPolicyOf(knightLayerOf(profile)!, engine.tuning), o, engine.act(o)));
      const live = createKnightAgent('P1', 'knight-ed-01', 'loyal', 'good', tuning);
      live.onGameStart(o2);
      expect(withSeededRandom(seed, () => live.act(o2))).toEqual(expected);
    }
  });

  it('KNIGHT_MODEL=v2 falls back to the v2 residual layer', () => {
    vi.stubEnv('KNIGHT_MODEL', 'v2');
    const profile = getKnight('knight-ed-01')!.profile!;
    const o = obs({ myRole: 'loyal' as PlayerObservation['myRole'], gamePhase: 'team_vote', currentLeader: 'P3', proposedTeam: ['P3', 'P4', 'P5'] });
    const tuning = resolveProfileTuning(profile, 'loyal', 'good');
    const engine = new HeuristicAgent('P1', undefined, undefined, tuning);
    engine.onGameStart(o);
    const seed = 'knight-agent-parity-v2';
    const expected = withSeededRandom(seed, () => applyResidualAction(new ResidualPolicy(profile.residual!, engine.tuning), o, engine.act(o)));
    const live = createKnightAgent('P1', 'knight-ed-01', 'loyal', 'good', tuning);
    expect((live as KnightAgent).policyVersion).toBe(2);
    live.onGameStart(o);
    expect(withSeededRandom(seed, () => live.act(o))).toEqual(expected);
    vi.stubEnv('KNIGHT_MODEL', '');
  });

  it('keeps the hard rules: blue plays success, a team has the right size', () => {
    const blue = createKnightAgent('P1', 'knight-ed-01', 'loyal', 'good');
    const q = obs({ gamePhase: 'quest_vote', proposedTeam: ['P1', 'P2', 'P3'] });
    blue.onGameStart(q);
    expect(blue.act(q)).toEqual({ type: 'quest_vote', vote: 'success' });
    const t = obs({ gamePhase: 'team_select' });
    blue.onGameStart(t);
    const a = blue.act(t);
    expect(a.type).toBe('team_select');
    if (a.type === 'team_select') {
      expect(a.teamIds).toHaveLength(3);
      expect(new Set(a.teamIds).size).toBe(3);
      for (const id of a.teamIds) expect(IDS).toContain(id);
    }
  });

  it('falls back to the engine decision when the residual layer throws', () => {
    const agent = createKnightAgent('P1', 'knight-ed-01', 'loyal', 'good') as KnightAgent;
    const o = obs({ gamePhase: 'team_vote', currentLeader: 'P3', proposedTeam: ['P3', 'P4', 'P5'] });
    agent.onGameStart(o);
    const engine = HeuristicAgent.prototype.act.call(agent, o);
    const spy = vi.spyOn(agent.residualPolicy, 'vote').mockImplementation(() => { throw new Error('boom'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const before = residualFallbackCounter.errors;
    expect(agent.act(o)).toEqual(engine);
    expect(residualFallbackCounter.errors).toBe(before + 1);
    spy.mockRestore();
    warn.mockRestore();
  });
});
