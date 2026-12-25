/**
 * 梅林的隊帶著看得到的紅、過不了鐵邏輯（`respondMerlinSwap`）：閘門換完本來就准的照閘門的，真的會違反 INV-M1 才先換成不帶看得到的紅的（`merlinSwapNarrow`）。
 * 真人牌譜與自我對戰的局面，只有座位（0 = 10 號位）。
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { bayesOptionsOf } from './belief/BayesBelief';
import { hardTeamRules, ironFixTeam, ironTeamBreach } from './IronGate';
import { merlinReuseProposal } from './MerlinLoyalStyle';
import { merlinSeatLoyalObs } from './MerlinLoyalBase';
import { safeChance } from './R4MatchPoint';
import { respondMerlinSwap } from './RespondLead';
import { gatedThumb83Exempt, setGatedThumb83InvariantTuning } from './Round83';
import { withSeededRandom } from './benchmark/agreement';
import { replayRule } from './explain';
import { overridesForTable } from './humanProfile';
import { checkDecision } from './invariants/checks';
import { Ledger } from './invariants/ledger';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 180_000 });
afterAll(() => setGatedThumb83InvariantTuning(null));

const TABLES: Record<string, AgentTuning> = {
  bot: DEFAULT_AGENT_TUNING,
  human: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman') },
  practice: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) },
};
const spot = (roles: string, record: string, seat: string): PlayerObservation => observationOf(buildScenario({
  id: 'narrow', cls: 'x', title: '', source: '', roles, record: record.split(',').map((x) => x.trim()), ask: { kind: 'team', seat }, expect: [],
} as never)) as PlayerObservation;
/** 2:1 的第 4 局，5890 剛成功，梅林 4 看得到 3、6、8。 */
const allowed = spot('830694', '190, 290, 367, 149, 589, ooo, 4589 6+, 5789, 5689, 1589, 5890, oooo, 0>5 o, 5890 47+, ooox, 5>9 o, 25789, 13590 1-', '4');
/** 自我對戰種子 7102（MerlinIronSwap.test.ts 同一個局面）：梅林 9 看得到 1、5、6。 */
const breaking = spot('154679', '120, 290, 370, 245, 250, ooo, 2560, 2570, 2580, 2590, 2450, oooo, 0>4 x, 1250, 2570, 2350, 2468 28-, 2580, ooox, 4>2 o, 12360, 25790, 57890', '9');
const team = (o: PlayerObservation, s: string): string[] => [...s].map((c) => o.allPlayerIds[(Number(c) || 10) - 1]);
const seen = (o: PlayerObservation, t: readonly string[]): boolean => t.some((id) => o.knownEvils.includes(id));
const m1 = (o: PlayerObservation, t: readonly string[], tuning: AgentTuning): number => {
  setGatedThumb83InvariantTuning(tuning);
  const L = new Ledger();
  checkDecision({ kind: 'team_select', obs: o, action: { type: 'team_select', teamIds: [...t] } }, L);
  return L.tallies.get('INV-M1')?.violations ?? 0;
};
const swap = (tuning: AgentTuning, o: PlayerObservation, t: string[]) => respondMerlinSwap(tuning, o, { type: 'team_select', teamIds: t });

describe('merlinSwapNarrow', () => {
  it('1：閘門換完本來就准（站長 11/26 的把關）：照閘門的，不先換；關著才會換', () => {
    const t = team(allowed, '45890');
    const gate = ironFixTeam(allowed, t);
    expect(ironTeamBreach(allowed, t).length).toBeGreaterThan(0);
    expect(seen(allowed, gate)).toBe(true);
    expect(gatedThumb83Exempt(TABLES.bot, allowed, gate) || merlinReuseProposal(allowed, gate)).toBe(true);
    expect(m1(allowed, gate, TABLES.bot)).toBe(0);
    expect(swap({ ...TABLES.bot, merlinSwapNarrow: 1 }, allowed, t)).toEqual({ type: 'team_select', teamIds: t });
    const off = swap({ ...TABLES.bot, merlinSwapNarrow: 0 }, allowed, t);
    expect(off.type === 'team_select' && seen(allowed, off.teamIds)).toBe(false);
  });

  it('閘門換完會違反 INV-M1：照樣先換；三張桌送出的隊都守 INV-M1', () => {
    const t = team(breaking, '24509');
    const gate = ironFixTeam(breaking, t);
    expect(seen(breaking, gate)).toBe(true);
    let swapped = 0;
    for (const [n, tuning] of Object.entries(TABLES)) {
      const to = swap(tuning, breaking, t);
      const after = to.type === 'team_select' ? ironFixTeam(breaking, to.teamIds) : [];
      swapped++;
      expect(seen(breaking, after), n).toBe(false);
      expect(m1(breaking, after, tuning), n).toBe(0);
      // 整條路徑送出的隊也守 INV-M1 和鐵邏輯。
      for (const o of [breaking, allowed]) {
        const a = withSeededRandom('narrow', () => new HeuristicAgent(o.myPlayerId, undefined, undefined, tuning).act(o));
        expect(a.type === 'team_select' ? m1(o, a.teamIds, tuning) : -1, n).toBe(0);
        expect(a.type === 'team_select' ? ironTeamBreach(o, a.teamIds) : null, n).toEqual([]);
      }
    }
    expect(swapped).toBeGreaterThan(0);
    // 沒有把關（`merlinGatedThumb83` 關）的機器人桌：同一支隊就是違反，一定換。
    const strict = { ...TABLES.bot, merlinGatedThumb83: 0 };
    expect(m1(breaking, gate, strict)).toBe(1);
    expect(swap(strict, breaking, t)).not.toEqual({ type: 'team_select', teamIds: t });
  });

  // 自我對打的第 4 局（藍方 2:1）：剛失敗的隊照派帶著他看得到的紅，過不了鐵邏輯。
  const OWN: [string, string, string, string][] = [
    ['850632', '2', '129, 128, 370, 248, 157, ooo, 1567, 1579, 1578, 1579, 1570, oooo, 0>1 o, 1570 349+, ooox, 1>2 o', '12570'],
    ['984706', '6', '138, 237, 347, 490, 357, ooo, 3567, 3457, 3578, 3479, 3570, oooo, 0>3 o, 3570 1+, 2357, 3570, 3457, 3570, ooox, 3>9 x', '35670'],
    ['614397', '7', '134, 240, 370, 147, 145, ooo, 1456, 1457, 1458, 1459, 1450, oooo, 0>1 x, 1589 589-, 2590 59-, 1345 5-, 4580 5-, 4579, ooox, 1>4 o, 14568 58-', '14570'],
  ];
  it.each(OWN)('2：%s 梅林 %s，閘門換完還帶著看得到的紅 → 換成乾淨又合規則、一定會過的隊', (roles, seat, record, from) => {
    const o = spot(roles, record, seat);
    const t = team(o, from);
    const gate = ironFixTeam(o, t);
    expect(seen(o, gate)).toBe(true);
    expect(swap({ ...TABLES.bot, merlinSwapNarrow: 1 }, o, t)).toEqual({ type: 'team_select', teamIds: t });
    const to = swap(TABLES.bot, o, t);
    const sent = to.type === 'team_select' ? to.teamIds : [];
    expect(seen(o, sent)).toBe(false);
    expect(ironTeamBreach(o, sent)).toEqual([]);
    expect(hardTeamRules(o)(sent)).toBe(true);
    const opts = bayesOptionsOf(TABLES.bot);
    expect(safeChance(o, sent, 2, opts)!).toBeGreaterThan(safeChance(o, gate, 2, opts)! + 0.05);
    const agent = new HeuristicAgent(o.myPlayerId, undefined, undefined, TABLES.bot);
    const a = withSeededRandom('narrow', () => agent.act(o));
    expect(a.type === 'team_select' && seen(o, a.teamIds)).toBe(false);
    // 給人看的理由照實際的隊說，不說他看得到誰、不寫機率。
    const why = withSeededRandom('narrow', () => replayRule(o, agent, a));
    expect(why?.mismatch).toBe(false);
    expect(why?.plain ?? '').not.toMatch(/[%％]|機率|看到|看得到|一定會過/);
  });

  it('2：閘門換完剛好是坐在他位置的忠臣會派的隊：照忠臣的；原本的隊過得了閘門：不動', () => {
    const o = spot(OWN[0][0], OWN[0][2], OWN[0][1]);
    const t = team(o, OWN[0][3]);
    const gate = ironFixTeam(o, t);
    expect(respondMerlinSwap(TABLES.bot, o, { type: 'team_select', teamIds: t }, () => gate)).toEqual({ type: 'team_select', teamIds: t });
    expect(swap(TABLES.bot, o, gate)).toEqual({ type: 'team_select', teamIds: gate });
  });

  it('坐在梅林位置的忠臣不走這一步；開關 0–2', () => {
    const a = { type: 'team_select' as const, teamIds: team(allowed, '45890') };
    expect(respondMerlinSwap(TABLES.bot, merlinSeatLoyalObs(allowed), a)).toBe(a);
    expect([DEFAULT_AGENT_TUNING.merlinSwapNarrow, LEGACY_AGENT_TUNING.merlinSwapNarrow]).toEqual([2, 0]);
    expect(parseTuningFlag('merlinSwapNarrow=0')).toEqual({ merlinSwapNarrow: 0 });
    for (const bad of ['3', '-1', 'x']) expect(() => parseTuningFlag(`merlinSwapNarrow=${bad}`)).toThrow();
  });
});
