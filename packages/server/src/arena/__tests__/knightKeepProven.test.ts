/**
 * 紅方兩勝時「證明一定會過的隊」走完整條 AI騎士 路徑（`KnightAgent.act`、`guardedKnightTeam`）：
 *   - 推的時候放掉了慣例、公開紀錄又說一定失敗的隊不算證明，送出的隊守 INV-SB-T（真人牌譜 id 249，5-1，梅林 1）；
 *   - 真的證明的隊，殘差層想換掉也留著。只有座位（0 = 10 號位）。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../../ai/AgentTuning';
import { HeuristicAgent } from '../../ai/HeuristicAgent';
import { setGatedThumb83InvariantTuning } from '../../ai/Round83';
import { isGoodReuseExact } from '../../ai/GoodReuseExact';
import { hardTeamRules, ironFixTeam, observerTeamRuleApplies, surelyPasses } from '../../ai/IronGate';
import { teamsWithMe97 } from '../../ai/info/core97';
import { keepProvenSwap } from '../../ai/KeepProven';
import { exposedRed, observerFixTeam, observerTeamBreach } from '../../ai/ObserverRules';
import { seededRandom, withSeededRandom } from '../../ai/benchmark/agreement';
import { buildCertainty } from '../../ai/belief/Certainty';
import { overridesForTable } from '../../ai/humanProfile';
import { checkDecision } from '../../ai/invariants/checks';
import { Ledger } from '../../ai/invariants/ledger';
import { buildScenario, observationOf } from '../../ai/scenarios/scenarioSuite';
import type { AgentAction, PlayerObservation } from '../../ai/types';
import { KnightAgent, guardedKnightTeam, type KnightPolicy } from '../knightAgent';
import { getKnight } from '../knights';
import { randomState } from './randomStates';
import { RESIDUAL_VERSION, ResidualPolicy, type RankedTeam } from '../residual';

vi.setConfig({ testTimeout: 180_000 });

/** 隨機局面每一種（強制局、一般）的個數；已被公開讀成紅的很少見，五分之一。 */
const SWAP_STATES = 100;
const ACT_STATES = 20;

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

/** 這一隊違反了哪幾條不變量（登記的例外不算）。 */
const broken = (o: PlayerObservation, t: readonly string[], tuning: AgentTuning): string[] => {
  setGatedThumb83InvariantTuning(tuning);
  try {
    const L = new Ledger();
    checkDecision({ kind: 'team_select', obs: o, action: { type: 'team_select', teamIds: [...t] } }, L);
    return [...L.tallies].filter(([, x]) => x.violations > 0).map(([id]) => id as string);
  } finally {
    setGatedThumb83InvariantTuning(null);
  }
};

describe('第 4 局強制局：證明的隊被湖鏈支配時不換過去（INV-K1）', () => {
  const CASES = [
    { name: '派西 6（拇指 1、0）', dominated: '34679', right: '14679', o: state({ me: '6', role: 'percival', wizards: '10', cards: '022', lakes: '0>3 x, 3>1 o', votes: '1-1 1 173 12347, 2-1 2 2301 12360, 2-2 3 1738 13789, 2-3 4 1738 137, 2-4 5 5427 245790, 3-1 6 1732 279, 3-2 7 1738 1378, 3-3 8 8652 256789, 4-1 2 94017 4790, 4-2 3 50984 45890, 4-3 4 29314 349, 4-4 5 59673 345679' }) },
    { name: '派西 7（拇指 5、9）', dominated: '13478', right: '14578', o: state({ me: '7', role: 'percival', wizards: '59', cards: '011', lakes: '0>7 x, 7>5 o', mine: '3 5 o', votes: '1-1 1 160 1256790, 2-1 2 2694 1246789, 3-1 3 1605 160, 3-2 4 1604 14680, 3-3 5 5981 15689, 3-4 6 6752 1235679, 4-1 3 91462 124690, 4-2 4 82609 267890, 4-3 5 04281 24890, 4-4 6 57924 245679' }) },
  ];

  it.each(CASES)('$name：送出的隊有證明、不違反任何不變量', ({ o, dominated, right }) => {
    expect(surelyPasses(o, ids(o, dominated))).toBe(true);
    expect(surelyPasses(o, ids(o, right))).toBe(true);
    for (const [n, t] of Object.entries(TABLES)) {
      expect(broken(o, ids(o, dominated), t), n).toContain('INV-K1');
      expect(broken(o, ids(o, right), t), n).toEqual([]);
      for (const a of [new HeuristicAgent(o.myPlayerId, undefined, undefined, t), knight(o, t)]) {
        const sent = teamOf(withSeededRandom('kk', () => a.act(o)));
        expect(surelyPasses(o, sent), `${n} ${sent}`).toBe(true);
        expect(broken(o, sent, t), `${n} ${sent}`).toEqual([]);
      }
    }
  });
});

describe('第 4 局梅林：鐵邏輯閘門修不好的證明隊不換過去（INV-IR-T）', () => {
  // 合鐵邏輯的證明隊都帶著他看得到的紅：閘門不會替他加上去。
  const o = state({ me: '3', role: 'merlin', sees: '256', cards: '012', lakes: '6>1 x, 1>8 x', votes: '1-1 8 859 3567890, 2-1 0 0714 12470, 2-2 1 1649 1456790, 2-3 7 7124 123467, 3-1 3 3625 23568, 3-2 3 3954 3459, 3-3 0 0349 345780, 3-4 8 8594 24589, 4-1 3 39527 279, 4-2 6 69328 236890, 4-3 7 73529 2379, 4-4 1 12675 12567' });
  const stuck = '31470';

  it('換過去會多違反 INV-IR-T，所以不換', () => {
    expect(surelyPasses(o, ids(o, stuck))).toBe(true);
    for (const [n, t] of Object.entries(TABLES)) {
      const from = ids(o, '34560');
      expect(broken(o, ironFixTeam(o, ids(o, stuck)), t), n).toEqual(['INV-IR-T']);
      for (const loyal of [null, ids(o, stuck)]) {
        const to = keepProvenSwap(t, o, from, () => loyal);
        expect(to ? broken(o, ironFixTeam(o, to), t) : [], `${n} ${to}`).toEqual([]);
      }
      // 引擎自己（開關關著、main 也一樣）就會送出閘門修不好的隊；這一步不多加。
      for (const make of [(x: AgentTuning) => new HeuristicAgent(o.myPlayerId, undefined, undefined, x), (x: AgentTuning) => knight(o, x)]) {
        const run = (x: AgentTuning): string[] => broken(o, teamOf(withSeededRandom('kk', () => make(x).act(o))), t);
        expect(run(t), n).toEqual(run({ ...t, keepProvenTeam: 0 }));
      }
    }
  });
});

describe('隨機局面：keepProvenTeam 開著，不多違反任何一條不變量', () => {
  const kindOf = (o: PlayerObservation): string => ((o.failCount ?? 0) >= 4 ? 'forced' : exposedRed(o) ? 'exposed' : 'normal');
  /** 每一種各 `n` 個（已被讀成紅的五分之一），手上都有證明的隊；六成是第 4 局（只有那一局證明的隊還可能帶紅）。 */
  const states = (seed: string, n: number): PlayerObservation[] => {
    const r = seededRandom(seed);
    const left: Record<string, number> = {};
    for (const k of ['forced', 'exposed', 'normal']) for (const four of [true, false]) left[`${k}${four}`] = Math.round((k === 'exposed' ? n / 5 : n) * (four ? 0.6 : 0.4));
    const out: PlayerObservation[] = [];
    for (let i = 0; i < 2_000_000 && Object.values(left).some((x) => x > 0); i++) {
      const o = randomState(r);
      if (!o) continue;
      const k = `${kindOf(o)}${o.currentRound === 4}`;
      if (left[k] === 0 || !teamsWithMe97(o, o.currentRound === 3 ? 4 : 5).some((t) => surelyPasses(o, t))) continue;
      left[k]--;
      out.push(o);
    }
    expect(Object.values(left).every((x) => x === 0), JSON.stringify(left)).toBe(true);
    return out;
  };

  it('換隊那一步：從任何一隊換過去、過完閘門，都不違反', () => {
    const r = seededRandom('kp-from');
    let swaps = 0;
    for (const o of states('kp-swap', SWAP_STATES)) {
      const all = teamsWithMe97(o, o.currentRound === 3 ? 4 : 5);
      for (const [n, t] of Object.entries(TABLES)) {
        for (let i = 0; i < 2; i++) {
          const from = all[Math.floor(r() * all.length)];
          const to = keepProvenSwap(t, o, from, () => all[Math.floor(r() * all.length)]);
          if (!to) continue;
          swaps++;
          expect(broken(o, ironFixTeam(o, to), t).filter((id) => !broken(o, ironFixTeam(o, from), t).includes(id)), `${n} ${from} -> ${to} ${JSON.stringify(o)}`).toEqual([]);
          expect(broken(o, to, t).filter((id) => id !== 'INV-IR-T'), `${n} ${to} ${JSON.stringify(o)}`).toEqual([]); // 鐵邏輯由閘門修
        }
      }
    }
    expect(swaps).toBeGreaterThan(SWAP_STATES);
  });

  it('整條路徑：HeuristicAgent、KnightAgent 開和關比', () => {
    const tables = Object.entries(TABLES);
    states('kp-act', ACT_STATES).forEach((o, i) => {
      const [n, t] = tables[i % tables.length];
      const off = { ...t, keepProvenTeam: 0 };
      const make = [(x: AgentTuning) => new HeuristicAgent(o.myPlayerId, undefined, undefined, x), (x: AgentTuning) => knight(o, x)];
      for (const agent of make) {
        const run = (x: AgentTuning): string[] => teamOf(withSeededRandom(`act${i}`, () => agent(x).act(o)));
        const before = broken(o, run(off), t);
        expect(broken(o, run(t), t).filter((id) => !before.includes(id)), `${n} ${JSON.stringify(o)}`).toEqual([]);
      }
    });
  });
});

describe('隨機局面：梅林第 3–5 局的強制局（keepProvenTeam 位元 2、4），不多違反任何一條不變量', () => {
  // 位元 4 預設關，這裡打開來測：開著的那幾條路也要守規則。
  const ON = Object.entries(TABLES).map(([n, t]) => [n, { ...t, keepProvenTeam: 7 }] as const);
  /** 梅林當強制局隊長、手上有證明的隊；一半是紅方還沒兩勝的第 3 局（位元 2、4 真的會換隊的地方），六分之一第 4 局 2:1，其餘紅方兩勝（第 5 局一定是）。 */
  const states = (seed: string, n: number): PlayerObservation[] => {
    const r = seededRandom(seed);
    const out: PlayerObservation[] = [];
    const left: Record<string, number> = { two: Math.floor(n / 3), four: Math.floor(n / 6) };
    left.three = n - left.two - left.four;
    for (let i = 0; i < 4_000_000 && out.length < n; i++) {
      const o = randomState(r, (fails, wins) => fails <= 2 && wins <= 2);
      if (!o || o.myRole !== 'merlin' || (o.failCount ?? 0) < 4) continue;
      const kind = o.questResults.filter((x) => x === 'fail').length === 2 ? 'two' : o.currentRound === 4 ? 'four' : 'three';
      if (left[kind] === 0) continue;
      if (!teamsWithMe97(o, o.currentRound === 3 ? 4 : 5).some((t) => surelyPasses(o, t))) continue;
      left[kind]--;
      out.push(o);
    }
    expect(out.length).toBe(n);
    return out;
  };
  const N = Number(process.env.MERLIN_FORCED_STATES ?? 45);

  it('換隊那一步：從任何一隊換過去、過完閘門，都不違反；換過去的隊過完閘門還是有證明', () => {
    const r = seededRandom('mf-from');
    let swaps = 0;
    for (const o of states('mf-swap', N)) {
      const all = teamsWithMe97(o, o.currentRound === 3 ? 4 : 5);
      const two = o.questResults.filter((x) => x === 'fail').length === 2;
      for (const [n, t] of ON) {
        const from = all[Math.floor(r() * all.length)];
        const to = keepProvenSwap(t, o, from, () => all[Math.floor(r() * all.length)]);
        if (!to) continue;
        swaps++;
        const sent = ironFixTeam(o, to);
        if (!two) expect(surelyPasses(o, sent), `${n} ${to} ${JSON.stringify(o)}`).toBe(true);
        expect(broken(o, sent, t).filter((id) => !broken(o, ironFixTeam(o, from), t).includes(id)), `${n} ${from} -> ${to} ${JSON.stringify(o)}`).toEqual([]);
      }
    }
    if (process.env.MERLIN_FORCED_STATES) process.stderr.write(`merlin forced swaps ${swaps} of ${N * 3}\n`);
    expect(swaps).toBeGreaterThan(N);
  });

  it('照派上一局成功的隊（站長 11/03）：沒有證明也照派，不換', () => {
    const r = seededRandom('mf-reuse');
    let seen = 0;
    for (let i = 0; i < 4_000_000 && seen < 4; i++) {
      const o = randomState(r, (fails, wins) => fails <= 1 && wins <= 2);
      if (!o || o.myRole !== 'merlin' || (o.failCount ?? 0) < 4 || o.questResults[o.questResults.length - 1] !== 'success') continue;
      const size = o.currentRound === 3 ? 4 : 5;
      const last = o.questHistory[o.questHistory.length - 1].team;
      const t = last.length === size ? last : [o.myPlayerId, ...last];
      if (!isGoodReuseExact(TABLES.bot, o, t) || surelyPasses(o, t) || !teamsWithMe97(o, size).some((x) => surelyPasses(o, x) && hardTeamRules(o)(x))) continue;
      seen++;
      expect(keepProvenSwap({ ...TABLES.bot, keepProvenTeam: 7 }, o, t, () => null)).toBeNull();
    }
    expect(seen).toBe(4);
  });

  it('整條路徑：HeuristicAgent、KnightAgent 開和關比', () => {
    const tables = ON;
    const n: Record<string, number> = { decisions: 0, changed: 0, changedByForcedBits: 0 };
    states('mf-act', N).forEach((o, i) => {
      const [name, t] = tables[i % tables.length];
      const two = o.questResults.filter((x) => x === 'fail').length === 2;
      for (const agent of [(x: AgentTuning) => new HeuristicAgent(o.myPlayerId, undefined, undefined, x), (x: AgentTuning) => knight(o, x)]) {
        const run = (x: AgentTuning): string[] => teamOf(withSeededRandom(`mf${i}`, () => agent(x).act(o)));
        const a = run(t);
        const b = run({ ...t, keepProvenTeam: 0 });
        n.decisions++;
        if ([...a].sort().join() !== [...b].sort().join()) { n.changed++; if (!two) n.changedByForcedBits++; }
        const before = broken(o, b, t);
        expect(broken(o, a, t).filter((id) => !before.includes(id)), `${name} ${JSON.stringify(o)}`).toEqual([]);
      }
    });
    if (process.env.MERLIN_FORCED_STATES) process.stderr.write(`merlin forced ${JSON.stringify(n)}\n`);
    expect(n.changedByForcedBits).toBeGreaterThan(N / 15);
  });
});
