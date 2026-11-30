/**
 * 第 91 回合（像真人、不被摸出規律；`Realism91.ts`）：開關存在、預設關、解析；關著時不改任何動作；每個開關在它的局面上做該做的事。
 * 局面只有座位（自己寫的牌譜）。
 */
import { describe, expect, it } from 'vitest';
import { AGENT_TUNING_KEYS, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { ForwardAgent } from './forward/ForwardAgent';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { buildReplayObservation, seatId } from './benchmark/replayObservation';
import { withSeededRandom } from './benchmark/agreement';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import {
  certainlyPasses, hash01, lakeSanityGood91, lakeSanityRed91, loyalReuseSkip91, nearTieTeam91, saveTimeRedLead91, saveTimeVote91,
} from './Realism91';
import { buildCertainty, buildPublicCertainty } from './belief/Certainty';
import { ResidualPolicy, type ResidualWeights } from '../arena/residual';
import { residualBlueVote } from '../arena/knightAgent';

const KEYS = ['ironBite91', 'branch91', 'saveTime91', 'retroWhite91', 'lakeSanity91', 'winWhiten91', 'loyalReuse91'] as const;

// 6 刺客、7 莫甘娜、8 莫德雷德、9 奧伯倫、5 派西維爾、1 梅林。紅方第 1、2 局兩勝，第 3 局 1234 零張失敗（A1：那一隊是乾淨的），第 4 局 6 家（紅）當隊長。
const ROLES = '678951';
const SAVE = ['123', '234', '345', '456', '567', 'oox', '6789', '7890', '1890', '1290', '5678', 'ooxx', '1234', '1234', '1235', '1245', '1234', 'oooo'];

function setup(record: string[], ask: ScenarioAsk, tuning: AgentTuning) {
  const built = buildScenario({ id: 'r91', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture);
  const obs = observationOf(built);
  const base = new HeuristicAgent(seatId(built.seat), undefined, undefined, tuning);
  base.onGameStart(buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 }));
  return { obs, base, fwd: new ForwardAgent(seatId(built.seat), base) };
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });

describe('round 91 switches', () => {
  it('exist, default off in both the baseline and the legacy set, parse', () => {
    for (const k of KEYS) {
      expect(AGENT_TUNING_KEYS).toContain(k);
      expect(DEFAULT_AGENT_TUNING[k]).toBe(0);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
    }
    expect(parseTuningFlag('ironBite91=0.9')).toEqual({ ironBite91: 0.9 });
    expect(parseTuningFlag('saveTime91=5')).toEqual({ saveTime91: 5 });
    expect(parseTuningFlag('retroWhite91=1.5')).toEqual({ retroWhite91: 1.5 });
    expect(() => parseTuningFlag('lakeSanity91=4')).toThrow();
    expect(() => parseTuningFlag('branch91=2')).toThrow();
  });

  it('hash01 is fixed and in [0, 1)', () => {
    expect(hash01('P3|2|0|P1,P3,P5')).toBe(hash01('P3|2|0|P1,P3,P5'));
    expect(hash01('a')).toBeGreaterThanOrEqual(0);
    expect(hash01('a')).toBeLessThan(1);
  });
});

describe('saveTime91 — R4 after an A1-clean R3 (red two fails, R3 1234 no fail card)', () => {
  it('1234 is publicly certain good; 1234 + one more cannot fail (R4 needs two fail cards)', () => {
    const { obs } = setup(SAVE, { kind: 'team', seat: '6' }, DEFAULT_AGENT_TUNING);
    const pub = buildPublicCertainty(obs);
    expect(['P1', 'P2', 'P3', 'P4'].every((id) => pub.isCertGood(id))).toBe(true);
    expect(certainlyPasses(obs, pub, ['P1', 'P2', 'P3', 'P4', 'P6'])).toBe(true);
    expect(certainlyPasses(obs, pub, ['P1', 'P2', 'P3', 'P6', 'P7'])).toBe(false);
  });

  it('bit 2: the red leader sends 1234 + itself; off = the pipeline team is kept (same object)', () => {
    const { obs, fwd } = setup(SAVE, { kind: 'team', seat: '6' }, T({ saveTime91: 2 }));
    const a = withSeededRandom('r91-red', () => fwd.decide(obs).action);
    expect(a.type === 'team_select' ? [...a.teamIds].sort() : []).toEqual(['P1', 'P2', 'P3', 'P4', 'P6']);
    const pipe = { type: 'team_select' as const, teamIds: ['P6', 'P7', 'P8', 'P1', 'P2'] };
    expect(saveTimeRedLead91(DEFAULT_AGENT_TUNING, obs, pipe)).toBe(pipe);
  });

  it('bit 1: a blue voter approves 1234 + 6; bit 4: the red voters too; off = the vote stays', () => {
    const { obs } = setup([...SAVE, '12346'], { kind: 'vote', seat: '0', team: '12346' }, DEFAULT_AGENT_TUNING);
    expect(saveTimeVote91(DEFAULT_AGENT_TUNING, obs, false, () => true)).toBe(false);
    expect(saveTimeVote91(T({ saveTime91: 1 }), obs, false, () => true)).toBe(true);
    expect(saveTimeVote91(T({ saveTime91: 1 }), obs, false, () => false)).toBe(false);
    const red = setup([...SAVE, '12346'], { kind: 'vote', seat: '7', team: '12346' }, DEFAULT_AGENT_TUNING).obs;
    expect(saveTimeVote91(T({ saveTime91: 1 }), red, false, () => true)).toBe(false);
    expect(saveTimeVote91(T({ saveTime91: 4 }), red, false, () => true)).toBe(true);
  });

  it('bit 1 leaves Merlin alone when he sees a red on the team (INV-M1)', () => {
    const { obs } = setup([...SAVE, '12346'], { kind: 'vote', seat: '1', team: '12346' }, DEFAULT_AGENT_TUNING);
    expect(obs.knownEvils).toContain('P6');
    expect(saveTimeVote91(T({ saveTime91: 1 }), obs, false, () => true)).toBe(false);
  });
});

describe('saveTime91 on the AI knight path (residual layer)', () => {
  it('a residual layer that always rejects cannot turn the engine\'s approve of a team that cannot fail into a reject (bit 1 on); off = it can', () => {
    const { obs } = setup([...SAVE, '12346'], { kind: 'vote', seat: '0', team: '12346' }, DEFAULT_AGENT_TUNING);
    const REJECT: ResidualWeights = { version: 1, vote: { loyal_off: { bias: -20 } } } as ResidualWeights;
    const off = new ResidualPolicy(REJECT, DEFAULT_AGENT_TUNING);
    expect(residualBlueVote(off, DEFAULT_AGENT_TUNING, obs, true)).toBe(false);
    const on = T({ saveTime91: 1 });
    expect(residualBlueVote(new ResidualPolicy(REJECT, on), on, obs, true)).toBe(true);
  });
});

describe('lakeSanity91', () => {
  it('bit 1: publicly certain seats leave a blue holder\'s candidates (unless nobody is left); off = unchanged', () => {
    const { obs } = setup(SAVE, { kind: 'team', seat: '6' }, DEFAULT_AGENT_TUNING);
    const cands = ['P1', 'P2', 'P7', 'P8'];
    expect(lakeSanityGood91(DEFAULT_AGENT_TUNING, obs, cands)).toBe(cands);
    expect(lakeSanityGood91(T({ lakeSanity91: 1 }), obs, cands)).toEqual(['P7', 'P8']);
    const only = ['P1', 'P2'];
    expect(lakeSanityGood91(T({ lakeSanity91: 1 }), obs, only)).toBe(only);
  });

  it('bit 2: only a red holder already public as red', () => {
    const { obs } = setup(SAVE, { kind: 'team', seat: '6' }, DEFAULT_AGENT_TUNING);
    const red = { ...obs, myPlayerId: 'P6', myTeam: 'evil' as const, seatTeam: 'evil' as const };
    expect(lakeSanityRed91(T({ lakeSanity91: 2 }), red, ['P1', 'P7'])).toBeNull();
    const accused = { ...red, lakeHistory: [{ round: 2, holderId: 'P10', targetId: 'P6', declaredClaim: 'evil' as const }] };
    expect(lakeSanityRed91(T({ lakeSanity91: 2 }), accused, ['P1', 'P7'])).toEqual(['P7']);
    expect(lakeSanityRed91(DEFAULT_AGENT_TUNING, accused, ['P1', 'P7'])).toBeNull();
  });
});

describe('ironBite91 / branch91', () => {
  // R1 成功（123），第 2 局：前面兩個提議都派同一邊。
  const REC = ['123', '234', '345', '456', '123', 'ooo', '1238', '1238'];
  it('off: the same action object; on: a team of at most the margin worse that overlaps less with this round', () => {
    const { obs, fwd } = setup(REC, { kind: 'team', seat: '8' }, DEFAULT_AGENT_TUNING);
    const a = withSeededRandom('r91-b', () => fwd.decide(obs).action);
    expect(nearTieTeam91(DEFAULT_AGENT_TUNING, obs, a, () => true)).toBe(a);
    const loyal8 = { ...obs, myRole: 'loyal' as const, knownEvils: [], seatTeam: 'good' as const, myTeam: 'good' as const };
    const pipe = { type: 'team_select' as const, teamIds: ['P8', 'P1', 'P2', 'P3'] };
    const b = nearTieTeam91(T({ branch91: 0.5 }), loyal8, pipe, () => true);
    // 照派成功的隊（123 + 自己）不動：那是 (f) 的事。
    expect(b).toBe(pipe);
    const other = { type: 'team_select' as const, teamIds: ['P8', 'P1', 'P2', 'P4'] };
    const c = nearTieTeam91(T({ branch91: 0.01 }), loyal8, other, () => true);
    expect(c).not.toBe(other);
    const ov = (t: readonly string[]): number => t.filter((id) => ['P1', 'P2', 'P3', 'P8'].includes(id)).length;
    expect(c.type === 'team_select' ? ov(c.teamIds) : 9).toBeLessThan(ov(other.teamIds));
  });
});

describe('loyalReuse91 / retroWhite91 / winWhiten91', () => {
  it('loyalReuse91: loyal only, ρ = 0 never, ρ = 1 always', () => {
    const { obs } = setup(SAVE, { kind: 'team', seat: '6' }, DEFAULT_AGENT_TUNING);
    const loyal = { ...obs, myPlayerId: 'P2', myRole: 'loyal' as const, myTeam: 'good' as const, seatTeam: 'good' as const, knownEvils: [] };
    expect(loyalReuseSkip91(DEFAULT_AGENT_TUNING, loyal)).toBe(false);
    expect(loyalReuseSkip91(T({ loyalReuse91: 1 }), loyal)).toBe(true);
    expect(loyalReuseSkip91(T({ loyalReuse91: 1 }), { ...loyal, myRole: 'percival' as const })).toBe(false);
  });

  it('retroWhite91: an off-team approver of a successful R3 mission reads less red, a rejecter more red', () => {
    // 第 3 局 1234 出任務：5、0 隊外贊成（過半），6–9 反對；零張失敗。
    const rec = ['123', '234', '345', '456', '567', 'oox', '6789', '7890', '1890', '1290', '5678', 'ooxx', '1234 5+ 0+', 'oooo'];
    const { obs } = setup(rec, { kind: 'team', seat: '2' }, DEFAULT_AGENT_TUNING);
    const loyal = { ...obs, myPlayerId: 'P2', myRole: 'loyal' as const, myTeam: 'good' as const, seatTeam: 'good' as const, knownEvils: [], knownWizards: undefined };
    const b0 = bayesRedShare(loyal, bayesOptionsOf(DEFAULT_AGENT_TUNING));
    const b1 = bayesRedShare(loyal, bayesOptionsOf(T({ retroWhite91: 1 })));
    expect(b1.get('P5')!).toBeLessThan(b0.get('P5')!);
    expect(b1.get('P7')!).toBeGreaterThan(b0.get('P7')!);
  });

  it('winWhiten91: Percival, both thumbs on a successful team → the other teammates read redder', () => {
    // 派西 5（拇指 1、7）；第 1 局 1 7 3 成功。
    const rec = ['137 2+ 4+ 0+', 'ooo'];
    const { obs } = setup(rec, { kind: 'team', seat: '2' }, DEFAULT_AGENT_TUNING);
    const perc = { ...obs, myPlayerId: 'P5', myRole: 'percival' as const, myTeam: 'good' as const, seatTeam: 'good' as const, knownEvils: [], knownWizards: ['P1', 'P7'] };
    expect(buildCertainty(perc).minReds(['P1', 'P3', 'P7'], 'L1*')).toBeGreaterThanOrEqual(1);
    const w0 = bayesRedShare(perc, bayesOptionsOf(DEFAULT_AGENT_TUNING));
    const w1 = bayesRedShare(perc, bayesOptionsOf(T({ winWhiten91: 1 })));
    expect(Math.abs(w1.get('P3')! - w0.get('P3')!)).toBeGreaterThan(1e-6);
  });
});
