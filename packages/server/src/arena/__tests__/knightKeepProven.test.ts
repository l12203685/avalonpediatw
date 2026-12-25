/**
 * 紅方兩勝時「證明一定會過的隊」走完整條 AI騎士 路徑（`KnightAgent.act`、`guardedKnightTeam`）：
 *   - 推的時候放掉了慣例、公開紀錄又說一定失敗的隊不算證明，送出的隊守 INV-SB-T（真人牌譜 id 249，5-1，梅林 1）；
 *   - 真的證明的隊，殘差層想換掉也留著。只有座位（0 = 10 號位）。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../../ai/AgentTuning';
import { HeuristicAgent } from '../../ai/HeuristicAgent';
import { surelyPasses } from '../../ai/IronGate';
import { keepProvenSwap } from '../../ai/KeepProven';
import { observerTeamBreach } from '../../ai/ObserverRules';
import { withSeededRandom } from '../../ai/benchmark/agreement';
import { buildCertainty } from '../../ai/belief/Certainty';
import { overridesForTable } from '../../ai/humanProfile';
import { checkDecision } from '../../ai/invariants/checks';
import { Ledger } from '../../ai/invariants/ledger';
import { buildScenario, observationOf } from '../../ai/scenarios/scenarioSuite';
import type { AgentAction, PlayerObservation } from '../../ai/types';
import { KnightAgent, guardedKnightTeam, type KnightPolicy } from '../knightAgent';
import { getKnight } from '../knights';
import { RESIDUAL_VERSION, ResidualPolicy, type RankedTeam } from '../residual';

vi.setConfig({ testTimeout: 180_000 });

const TABLES: Record<string, AgentTuning> = {
  bot: DEFAULT_AGENT_TUNING,
  human: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman') },
  practice: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) },
};
const spot = (roles: string, record: string, seat: string): PlayerObservation => observationOf(buildScenario({
  id: 'kk', cls: 'kk', title: '', source: '', roles, record: record.split(',').map((x) => x.trim()), ask: { kind: 'team', seat }, expect: [],
} as never)) as PlayerObservation;
const ids = (o: PlayerObservation, s: string): string[] => [...s].map((c) => o.allPlayerIds[(Number(c) || 10) - 1]);
const key = (t: readonly string[]): string => [...t].sort().join(',');
const teamOf = (a: AgentAction): string[] => (a.type === 'team_select' ? a.teamIds : []);
/** 殘差層最想派的隊固定是 `first`，再來才是引擎的隊。 */
const policy = (first: string[][]): KnightPolicy => {
  const rank = (engine: readonly string[], top = 3): RankedTeam[] => [...first, [...engine]].slice(0, top).map((team) => ({ team: [...team], p: 1 / top }));
  return Object.assign(Object.create(new ResidualPolicy({ version: RESIDUAL_VERSION }, DEFAULT_AGENT_TUNING)) as KnightPolicy, {
    rankTeams: (_o: PlayerObservation, e: readonly string[], top?: number) => rank(e, top),
    team: (_o: PlayerObservation, e: readonly string[]) => rank(e, 1)[0].team,
    teamScores: (_o: PlayerObservation, e: readonly string[], top: number) => rank(e, top).map(({ team }, i) => ({ team, z: -i })),
  });
};
const knight = (o: PlayerObservation, tuning: AgentTuning, p?: KnightPolicy): KnightAgent => {
  const a = new KnightAgent(o.myPlayerId, tuning, getKnight('knight-ed-01')!.profile!.residual!);
  if (p) Object.assign(a, { residualPolicy: p });
  return a;
};
const publicFails = (o: PlayerObservation, t: readonly string[]): number => {
  const L = new Ledger();
  checkDecision({ kind: 'team_select', obs: o, action: { type: 'team_select', teamIds: [...t] } }, L);
  return ['INV-SB-T', 'INV-SB-K', 'INV-SB-PR'].reduce((n, id) => n + (L.tallies.get(id as never)?.violations ?? 0), 0);
};

describe('真人牌譜 id 249，5-1，梅林 1（看得到 3、7、9）', () => {
  const o = spot('378941', '168, 240, 389, 246, 259, ooo, 1680, 2589 7+, 2589 7+, 2579, 2480, ooox, 0>2 x, 1256, 2590, 2359, 2459, 2590, ooox, 2>9 x, 24568 2-, 12578 1-, 12568 1- 4+, 34567 457- 9+, 12570, ooooo, 9>3 x', '1');
  const bad = ids(o, '14568');

  it('14568 不算證明：放掉了慣例，公開紀錄也說一定失敗', () => {
    expect(o.allPlayerIds.length).toBe(10);
    expect(buildCertainty(o).conventionsDropped).toBe(true);
    expect(observerTeamBreach(o, bad)).toBe('OBS-T');
    expect(surelyPasses(o, bad)).toBe(false);
    expect(publicFails(o, bad)).toBe(1);
    for (const [n, t] of Object.entries(TABLES)) expect(keepProvenSwap(t, o, ids(o, '14580')), n).toBeNull();
  });

  it('三張桌的 HeuristicAgent、KnightAgent、guardedKnightTeam 都守 INV-SB-*', () => {
    for (const [n, t] of Object.entries(TABLES)) {
      const plain = teamOf(withSeededRandom('kk', () => new HeuristicAgent(o.myPlayerId, undefined, undefined, t).act(o)));
      expect(publicFails(o, plain), n).toBe(0);
      expect(publicFails(o, teamOf(withSeededRandom('kk', () => knight(o, t).act(o)))), n).toBe(0);
      expect(publicFails(o, guardedKnightTeam(knight(o, t).residualPolicy, t, o, plain)), n).toBe(0);
      expect(publicFails(o, guardedKnightTeam(policy([bad]), t, o, plain)), n).toBe(0);
    }
  });
});

describe('證明的隊走完整條 AI騎士 路徑', () => {
  // 1225 梅林 4，5-2：唯一證明的隊是 14567。
  const o = spot('839064', '169, 234 3-, 234 4-, 146, 234, ooo, 2456 5- 70+, 2345 24- 70+, 7890 790-, 2349 17+, oooo, 0>2 x, 3680 36-, 2349 1567+, ooox, 2>6 o, 23469 9- 1578+, oooxx, 6>7 o, 13457 13457- 0+', '4');

  it('殘差層最想派別的隊，還是送出 14567', () => {
    const proven = ids(o, '14567');
    expect(surelyPasses(o, proven)).toBe(true);
    const others = ['12456', '24567', '14569'].map((x) => ids(o, x));
    for (const x of others) expect(surelyPasses(o, x)).toBe(false);
    for (const [n, t] of Object.entries(TABLES)) {
      expect(key(teamOf(withSeededRandom('kk', () => knight(o, t).act(o)))), n).toBe(key(proven));
      expect(key(teamOf(withSeededRandom('kk', () => knight(o, t, policy(others)).act(o)))), n).toBe(key(proven));
      expect(key(guardedKnightTeam(policy(others), t, o, proven)), n).toBe(key(proven));
    }
  });
});
