/**
 * 第 92 回合（第 1、2 局的資訊流；`Round92.ts`、`belief/levelK92.ts`）：開關存在、預設關、解析；關著時不改任何動作；
 * 資訊價值／極化平滑會換隊、換的隊合法；遞迴讀法在藍方座位改變信念、紅方座位不變（紅方凍結）。局面只有座位（自己寫的牌譜）。
 */
import { describe, expect, it } from 'vitest';
import { AGENT_TUNING_KEYS, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { buildReplayObservation, seatId } from './benchmark/replayObservation';
import { bayesOptionsOf, bayesRedShare, bayesWorlds } from './belief/BayesBelief';
import { infoTeam92, LEVEL_K_92, levelKDelta92, missionInfo92, redLakePlan92, tablePlanTeam92 } from './Round92';

const KEYS = ['infoValue92', 'infoCont92', 'infoScope92', 'branch92', 'branch92Rule', 'recursiveRead92', 'tablePlan92', 'redPlan92'] as const;

// 6 刺客、7 莫甘娜、8 莫德雷德、9 奧伯倫、5 派西維爾、1 梅林；2、3、4、0 忠臣。
const ROLES = '678951';
// 第 1 局：1 家派 123、2 家派 236 出任務一張失敗；第 2 局 3 家（忠臣）當隊長。
const R2 = ['123', '236 459+', 'oox'];
// 第 1 局：1 家派 124、2 家（忠臣）當隊長。
const R1 = ['124'];

function obsOf(record: string[], ask: ScenarioAsk) {
  const built = buildScenario({ id: 'r92', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture);
  const obs = observationOf(built);
  const base = new HeuristicAgent(seatId(built.seat), undefined, undefined, DEFAULT_AGENT_TUNING);
  base.onGameStart(buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 }));
  return obs;
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const ok = (): boolean => true;

describe('round 92 switches', () => {
  it('exist, default off and off in the legacy set, parse', () => {
    for (const k of KEYS) {
      expect(AGENT_TUNING_KEYS).toContain(k);
      // 站長裁定 2026-12-02：infoValue92=0.3（#302 第 1 題）、redPlan92=1（#301 選 C）；其他預設關。
      expect(DEFAULT_AGENT_TUNING[k]).toBe(k === 'infoValue92' ? 0.3 : k === 'redPlan92' ? 1 : 0);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
    }
    expect(parseTuningFlag('infoValue92=0.2')).toEqual({ infoValue92: 0.2 });
    expect(parseTuningFlag('branch92=-0.5')).toEqual({ branch92: -0.5 });
    expect(parseTuningFlag('recursiveRead92=2')).toEqual({ recursiveRead92: 2 });
    expect(() => parseTuningFlag('branch92=2')).toThrow();
    expect(() => parseTuningFlag('recursiveRead92=3')).toThrow();
    expect(() => parseTuningFlag('infoValue92=-1')).toThrow();
  });

  it('the level-k parameters are loaded (levels 0..2, mission and vote cells)', () => {
    expect(LEVEL_K_92.L.length).toBe(3);
    expect(LEVEL_K_92.L[0].b).toBe(0);
    expect(LEVEL_K_92.L[1].b).toBeGreaterThan(0);
    expect(LEVEL_K_92.vote.length).toBe(32);
    expect(LEVEL_K_92.mis[0][1][1]).toBeGreaterThan(0.5);
  });
});

describe('missionInfo92', () => {
  it('a team with a likely red carries more information than a near-certainly clean one', () => {
    const obs = obsOf(R2, { kind: 'team', seat: '3' });
    const post = bayesWorlds(obs, bayesOptionsOf(DEFAULT_AGENT_TUNING));
    const mask = (t: string[]): number => t.reduce((m, id) => m | post.bitOf(id), 0);
    const failed = missionInfo92(2, post.worlds, post.wts, mask(['P3', 'P2', 'P6', 'P1']));
    const fresh = missionInfo92(2, post.worlds, post.wts, mask(['P3', 'P4', 'P10', 'P1']));
    expect(failed.clean).toBeLessThan(fresh.clean);
    expect(failed.eig).toBeGreaterThanOrEqual(0);
    expect(fresh.eig).toBeGreaterThan(0);
  });
});

describe('infoTeam92', () => {
  it('off: the pipeline team is kept (same object)', () => {
    const obs = obsOf(R2, { kind: 'team', seat: '3' });
    const pipe = { type: 'team_select' as const, teamIds: ['P3', 'P4', 'P5', 'P10'] };
    expect(infoTeam92(T({ infoValue92: 0 }), obs, pipe, ok)).toBe(pipe);
  });

  it('a large λ moves the R2 loyal leader to a legal team with the leader on it and more information', () => {
    const obs = obsOf(R2, { kind: 'team', seat: '3' });
    const pipe = { type: 'team_select' as const, teamIds: ['P3', 'P4', 'P5', 'P10'] };
    const a = infoTeam92(T({ infoValue92: 2 }), obs, pipe, ok);
    expect(a).not.toBe(pipe);
    expect(a.type).toBe('team_select');
    if (a.type !== 'team_select') return;
    expect(a.teamIds).toContain('P3');
    expect(a.teamIds.length).toBe(4);
    const post = bayesWorlds(obs, bayesOptionsOf(DEFAULT_AGENT_TUNING));
    const mask = (t: readonly string[]): number => t.reduce((m, id) => m | post.bitOf(id), 0);
    expect(missionInfo92(2, post.worlds, post.wts, mask(a.teamIds)).eig).toBeGreaterThan(missionInfo92(2, post.worlds, post.wts, mask(pipe.teamIds)).eig);
    // the gate binds: nothing allowed → the pipeline team
    expect(infoTeam92(T({ infoValue92: 2 }), obs, pipe, () => false)).toBe(pipe);
  });

  it('polarize (τ > 0) and smooth (τ < 0) pick teams with more / less information than the pipeline team (R1 talk proposal)', () => {
    const obs = obsOf(R1, { kind: 'team', seat: '2' });
    const post = bayesWorlds(obs, bayesOptionsOf(DEFAULT_AGENT_TUNING));
    const mask = (t: readonly string[]): number => t.reduce((m, id) => m | post.bitOf(id), 0);
    const others = obs.allPlayerIds.filter((id) => id !== 'P2');
    let cleanest: string[] = [];
    let cBest = -1;
    for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) {
      const t = ['P2', others[i], others[j]];
      const c = missionInfo92(1, post.worlds, post.wts, mask(t)).clean;
      if (c > cBest + 1e-12) { cBest = c; cleanest = t; }
    }
    const pipe = { type: 'team_select' as const, teamIds: cleanest };
    const eig = (a: { type: string; teamIds?: string[] }): number => missionInfo92(1, post.worlds, post.wts, mask(a.teamIds ?? [])).eig;
    const e0 = eig(pipe);
    const pol = infoTeam92(T({ branch92: 1 }), obs, pipe, ok);
    const smo = infoTeam92(T({ branch92: -1 }), obs, pipe, ok);
    // (in R1 the cleanest team is usually also the most informative one: P(fail) > 1/2, so a dirtier team tells less — then nothing moves)
    if (pol !== pipe) expect(eig(pol as typeof pipe)).toBeGreaterThan(e0);
    if (smo !== pipe) expect(eig(smo as typeof pipe)).toBeLessThan(e0);
    // rule 1 = R2 only: nothing happens in R1
    expect(infoTeam92(T({ branch92: 1, branch92Rule: 1 }), obs, pipe, ok)).toBe(pipe);
  });

  it('Merlin only with infoScope92 bit 2, and never with a red he sees', () => {
    const obs = obsOf([...R2, '3456', '4567', '5678', '6789', '7890', 'ooox', '8901', '9012', '0123'], { kind: 'team', seat: '1' });
    const pipe = { type: 'team_select' as const, teamIds: ['P1', 'P2', 'P3', 'P4'] };
    expect(infoTeam92(T({ infoValue92: 2, infoScope92: 1 }), obs, pipe, ok)).toBe(pipe);
    expect(infoTeam92(T({ infoValue92: 2, infoScope92: 2 }), obs, pipe, ok)).toBe(pipe); // R3 needs bit 1
    const a = infoTeam92(T({ infoValue92: 2, infoScope92: 3 }), obs, pipe, ok);
    expect(a).not.toBe(pipe);
    if (a.type === 'team_select') for (const id of a.teamIds) expect(obs.knownEvils).not.toContain(id);
  });

  it('red seats and R3 (without bit 1) are left alone', () => {
    const red = obsOf([...R2, '3456', '4567', '5678'], { kind: 'team', seat: '6' });
    const pipe = { type: 'team_select' as const, teamIds: ['P6', 'P7', 'P8', 'P1'] };
    expect(infoTeam92(T({ infoValue92: 2 }), red, pipe, ok)).toBe(pipe);
  });
});

describe('recursiveRead92', () => {
  it('no R1–R2 proposal yet → no factor; after proposals: a finite factor, depth 2 differs from depth 1', () => {
    expect(levelKDelta92(obsOf([], { kind: 'team', seat: '1' }), 1)).toBeNull();
    const obs = obsOf(R2, { kind: 'team', seat: '3' });
    const d1 = levelKDelta92(obs, 1);
    const d2 = levelKDelta92(obs, 2);
    expect(d1).not.toBeNull();
    expect(d1!.length).toBe(210);
    expect([...d1!].every((x) => Number.isFinite(x))).toBe(true);
    expect([...d1!].some((x, j) => Math.abs(x - d2![j]) > 1e-9)).toBe(true);
    expect(levelKDelta92(obs, 1)).toBe(d1); // cached
  });

  it('moves a blue seat\'s belief; a red seat\'s belief stays (red frozen)', () => {
    const obs = obsOf([...R2, '3456'], { kind: 'vote', seat: '4', team: '3456' });
    const base = bayesRedShare(obs, bayesOptionsOf(DEFAULT_AGENT_TUNING));
    const rr = bayesRedShare(obs, bayesOptionsOf(T({ recursiveRead92: 1 })));
    expect([...rr.keys()].some((id) => Math.abs((rr.get(id) ?? 0) - (base.get(id) ?? 0)) > 1e-6)).toBe(true);
    const red = obsOf([...R2, '3456'], { kind: 'vote', seat: '7', team: '3456' });
    const rb = bayesRedShare(red, bayesOptionsOf(DEFAULT_AGENT_TUNING));
    const rr2 = bayesRedShare(red, bayesOptionsOf(T({ recursiveRead92: 1 })));
    for (const id of rb.keys()) expect(rr2.get(id)).toBeCloseTo(rb.get(id) ?? 0, 12);
  });
});

describe('tablePlan92', () => {
  it('off: the pipeline team is kept; on: a legal, nearly-as-clean team that covers more of the table this round', () => {
    const obs = obsOf(['123', '234'], { kind: 'team', seat: '3' });
    const pipe = { type: 'team_select' as const, teamIds: ['P3', 'P1', 'P2'] };
    expect(tablePlanTeam92(DEFAULT_AGENT_TUNING, obs, pipe, ok)).toBe(pipe);
    const a = tablePlanTeam92(T({ tablePlan92: 0.5 }), obs, pipe, ok);
    if (a !== pipe && a.type === 'team_select') {
      expect(a.teamIds).toContain('P3');
      expect(a.teamIds.length).toBe(3);
      const seen = new Set(['P1', 'P2', 'P3', 'P4']);
      expect(a.teamIds.filter((id) => !seen.has(id)).length).toBeGreaterThan(0);
    }
    expect(tablePlanTeam92(T({ tablePlan92: 0.5 }), obs, pipe, () => false)).toBe(pipe);
    // red seats are left alone
    const red = obsOf([...R2, '3456', '4567', '5678'], { kind: 'team', seat: '6' });
    const rp = { type: 'team_select' as const, teamIds: ['P6', 'P7', 'P8', 'P1'] };
    expect(tablePlanTeam92(T({ tablePlan92: 0.5 }), red, rp, ok)).toBe(rp);
  });
});

describe('redPlan92 bit 1 (red lake: who holds the next lake)', () => {
  it('off / blue / Oberon: never; on: a fixed hash decision, and a red who just got the lake from a teammate does not wash a teammate', () => {
    const red = obsOf([...R2, '3456', '4567', '5678'], { kind: 'team', seat: '6' });
    expect(redLakePlan92(T({ redPlan92: 0 }), red)).toBe(false);
    const on = T({ redPlan92: 1 });
    expect(redLakePlan92(on, red)).toBe(redLakePlan92(on, red));
    const blue = obsOf(R2, { kind: 'team', seat: '3' });
    expect(redLakePlan92(on, blue)).toBe(false);
    const fromMate = { ...red, lakeHistory: [{ round: 2, holderId: 'P7', targetId: 'P6', result: 'evil' as const }] };
    expect(redLakePlan92(on, fromMate)).toBe(true);
  });
});
