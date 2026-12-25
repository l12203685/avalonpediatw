/**
 * 紅方兩勝時「證明一定會過的隊」走完整條 AI騎士 路徑（`KnightAgent.act`、`guardedKnightTeam`）：
 *   - 推的時候放掉了慣例、公開紀錄又說一定失敗的隊不算證明，送出的隊守 INV-SB-T（真人牌譜 id 249，5-1，梅林 1）；
 *   - 真的證明的隊，殘差層想換掉也留著。只有座位（0 = 10 號位）。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../../ai/AgentTuning';
import { HeuristicAgent } from '../../ai/HeuristicAgent';
import { observerTeamRuleApplies, surelyPasses } from '../../ai/IronGate';
import { keepProvenSwap } from '../../ai/KeepProven';
import { exposedRed, observerFixTeam, observerTeamBreach } from '../../ai/ObserverRules';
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

const at = (c: string): string => `P${Number(c) || 10}`;
/** 自我產生的局面（隊長順序不照真的牌局，不能用牌譜寫法）：每次派票「局-次 隊長 隊 贊成的人」；前面每一局的最後一次 = 出任務。 */
function state(x: { me: string; role: string; sees?: string; wizards?: string; cards: string; lakes: string; mine?: string; votes: string }): PlayerObservation {
  const all = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
  const lines = x.votes.split(', ');
  const now = lines[lines.length - 1][0];
  const voteHistory = lines.map((l, i) => {
    const [ra, leader, team, yes] = l.split(' ');
    const [round, attempt] = ra.split('-').map(Number);
    const ok = [...yes].map(at);
    return { round, attempt, leader: at(leader), team: [...team].map(at), approved: l[0] !== now && lines[i + 1][0] !== l[0], votes: Object.fromEntries(all.map((id) => [id, ok.includes(id)])) };
  });
  const questHistory = voteHistory.filter((v) => v.approved).map((v, i) => ({ round: v.round, team: v.team, failCount: Number(x.cards[i]), result: Number(x.cards[i]) >= (v.round === 4 ? 2 : 1) ? 'fail' : 'success' }));
  const last = voteHistory[voteHistory.length - 1];
  const [mr, mt, mc] = (x.mine ?? '').split(' ');
  return {
    myPlayerId: at(x.me), myRole: x.role, myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: all, evilCount: 4, lobbyRoles: ['merlin', 'percival', 'loyal', 'loyal', 'loyal', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'],
    knownEvils: [...(x.sees ?? '')].map(at), knownWizards: x.wizards ? [...x.wizards].map(at) : undefined,
    currentRound: last.round, currentLeader: at(x.me), failCount: last.attempt, questResults: questHistory.map((q) => q.result), gamePhase: 'team_select',
    voteHistory, questHistory, proposedTeam: [],
    lakeHistory: x.lakes.split(', ').map((l, i) => ({ round: i + 2, holderId: at(l[0]), targetId: at(l[2]), declaredClaim: l[4] === 'o' ? 'good' : 'evil' })),
    myLakeResults: x.mine ? [{ round: Number(mr), targetId: at(mt), result: mc === 'o' ? 'good' : 'evil' }] : [],
  } as unknown as PlayerObservation;
}

describe('表壞認定規則管不到的派隊：公開必敗不擋自己的證明', () => {
  /** 局面、自己證明的隊、強制局、隊長是不是已經被公開讀成紅。 */
  const CASES = [
    { name: '忠臣 5，5-5，被公開讀成紅', team: '25789', forced: true, exposed: true, o: state({ me: '5', role: 'loyal', cards: '1100', lakes: '0>5 x, 5>1 x, 1>7 o', mine: '3 1 x', votes: '1-1 1 167 167, 1-2 2 298 1289, 1-3 3 389 3890, 1-4 4 472 247, 1-5 5 548 1234567890, 2-1 6 6729 2379, 2-2 7 7013 1370, 2-3 8 8735 1378, 2-4 9 9835 135890, 2-5 0 0356 1234567890, 3-1 1 1389 138, 3-2 2 2978 245789, 4-1 3 36520 23560, 4-2 4 29785 5789, 4-3 5 53829 23589, 4-4 6 67954 456789, 4-5 7 29783 1234567890, 5-1 1 03219 12390, 5-2 2 86120 123680, 5-3 3 04658 680, 5-4 4 42159 12589' }) },
    { name: '派西 8，5-3，被公開讀成紅', team: '14568', forced: false, exposed: true, o: state({ me: '8', role: 'percival', wizards: '47', cards: '1010', lakes: '0>9 x, 9>8 x, 8>5 o', mine: '4 5 o', votes: '1-1 1 143 1345670, 2-1 2 2156 1256, 2-2 3 3168 123468, 2-3 4 4198 145890, 3-1 5 4198 1467890, 4-1 6 41983 134689, 4-2 7 41982 1489, 4-3 8 85146 45, 4-4 9 41982 1489, 4-5 0 41986 1234567890, 5-1 6 51309 3590, 5-2 7 76413 1347' }) },
    { name: '梅林 7，5-5，強制局', team: '46780', forced: true, exposed: false, o: state({ me: '7', role: 'merlin', sees: '123', cards: '1020', lakes: '0>6 x, 6>5 o, 5>4 o', votes: '1-1 1 103 1390, 1-2 2 207 270, 1-3 3 379 379, 1-4 4 478 3478, 1-5 5 597 1234567890, 2-1 6 6097 2467890, 3-1 7 6097 6790, 3-2 8 8372 2378, 3-3 9 6097 2670, 3-4 0 0923 23690, 4-1 1 60974 679, 4-2 2 60974 467890, 4-3 3 36804 340, 4-4 4 47560 345670, 4-5 5 59674 1234567890, 5-1 3 41697 1269, 5-2 4 15642 12456, 5-3 5 14095 124590, 5-4 6 78125 124578' }) },
  ];

  it.each(CASES)('$name：三張桌的 HeuristicAgent、KnightAgent 都派證明的隊', ({ o, team, forced, exposed }) => {
    const proven = ids(o, team);
    expect([(o.failCount ?? 0) >= 4, exposedRed(o)]).toEqual([forced, exposed]);
    expect(observerTeamBreach(o, proven)).toBe('OBS-T');
    expect(observerTeamRuleApplies(o)).toBe(false);
    expect(observerFixTeam(o, proven)).toEqual(proven); // 規則自己也不換這一隊
    expect(surelyPasses(o, proven)).toBe(true);
    for (const [n, t] of Object.entries(TABLES)) {
      const plain = teamOf(withSeededRandom('kk', () => new HeuristicAgent(o.myPlayerId, undefined, undefined, t).act(o)));
      expect(surelyPasses(o, plain), `${n} ${plain}`).toBe(true);
      expect(surelyPasses(o, teamOf(withSeededRandom('kk', () => knight(o, t).act(o)))), n).toBe(true);
      expect(publicFails(o, plain), n).toBe(0); // INV-SB-* 登記的例外
    }
  });
});
