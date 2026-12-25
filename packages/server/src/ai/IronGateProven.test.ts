/**
 * 鐵邏輯閘門（沒有開關）：紅方兩勝、藍方隊長原本的隊自己證明一定會過，換上的隊也要證明一定會過；一支都沒有就照原本的（私人真相優先，A0；wiki-207）。
 * 例外多了這一種（也只有這一種），其他情況的檢查和以前一模一樣。「證明」的定義只有一個：`surelyPasses`。真人牌譜，只有座位（0 = 10 號位）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { ironAnyCompliantTeam, ironExemption, ironFixTeam, ironTeamBreach, surelyPasses } from './IronGate';
import { ironViewNow } from './IronRead';
import { provenReds } from './ProvenRed';
import { withSeededRandom } from './benchmark/agreement';
import { seatId } from './benchmark/replayObservation';
import { overridesForTable } from './humanProfile';
import { checkDecision } from './invariants/checks';
import { Ledger } from './invariants/ledger';
import { buildScenario, observationOf, type ScenarioFixture } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

const SLOW = 240_000;
const spot = (roles: string, record: string, seat: string): PlayerObservation => observationOf(buildScenario({
  id: 'gate', cls: 'gate', title: '', source: '', roles, record: record.split(',').map((x) => x.trim()), ask: { kind: 'team', seat }, expect: [],
} as ScenarioFixture));
const ids = (team: string): string[] => [...team].map((c) => seatId(c === '0' ? 10 : Number(c)));
const TABLES: Record<string, AgentTuning> = {
  bot: DEFAULT_AGENT_TUNING,
  human: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman') },
  practice: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) },
};
const teams = (obs: PlayerObservation, k: number): string[][] => {
  const go = (rest: string[], n: number): string[][] => (n === 0 ? [[]] : rest.flatMap((x, i) => go(rest.slice(i + 1), n - 1).map((r) => [x, ...r])));
  return go(obs.allPlayerIds.filter((x) => x !== obs.myPlayerId), k - 1).map((t) => [obs.myPlayerId, ...t]);
};
const G1287 = (): PlayerObservation => spot('654981', '147, 270, 380, 147, 578, oox, 1368, 4780, 1478, 2379, 4780, ooox, 0>5 x, 1380 0- 67+, 2380 80-, 1380 27+, oooo, 5>2, 13480 1- 2569+, ooooo, 2>7 o, 13580 1380- 69+, 12378 12378- 4569+', '7');
const G2233 = (): PlayerObservation => spot('964507', '180, 247, 369, 245, 590, oxx, 1670 5+, 1478 59+, ooox, 0>1 o, 1238 5+, 1579 17- 6+, 1237 2- 5690+, oooo, 1>8 o, 12378 45690+, ooooo, 8>6 x', '2');
const G2243 = (): PlayerObservation => spot('250489', '123, 269, 389, 457, 579, oox, 4679, 4679 6-, 1689, 3679, 5790, ooxx, 0>5 o, 1468 68- 0+, 3678 36- 290+, 3679 180+, oooo, 5>4 x, 45670 567- 2+, 13568 368- 240+', '6');
/** （出任務的 23489 補了 5 的一票才過半。）梅林：確定層有五支，公開紀錄說三支不能派，剩兩支算證明。 */
const G31 = (): PlayerObservation => spot('651370', '178, 123, 379, 456, 567, ooo, 4680 3+, 1467, 5678 7-, 3469, 1780, ooox, 0>7 o, 1237, 2357 57-, 3567 7-, 4568 8-, 1780, ooox, 7>8 o, 24689 48-, 27890 289-, 34689 3- 5+, 23489 5+, ooooo, 8>4 o', '0');
/** （出任務的 12780 補了 5 的一票才過半。）梅林有五支證明的隊，只有 27890 違反鐵邏輯。 */
const G525 = (): PlayerObservation => spot('136542', '167, 167 2+, 349, 167 24+, 359, oxx, 1267 489+, ooox, 0>6 x, 2678 2-, 2780, 1247 27- 9+, 2780 59+, oooo, 6>9 o, 12780 5+, ooooo, 9>4 o', '2');
const LAST = { 1287: G1287, 2233: G2233, 2243: G2243, 31: G31, 525: G525 };
const tally = (obs: PlayerObservation, team: string[]): { v: number; ex: number } => {
  const L = new Ledger();
  checkDecision({ kind: 'team_select', obs, action: { type: 'team_select', teamIds: team } }, L);
  const t = L.tallies.get('INV-IR-T');
  return { v: t?.violations ?? 0, ex: Object.values(t?.exempt ?? {}).reduce((a, b) => a + b, 0) };
};

describe('紅方兩勝：閘門不把證明的隊換成沒有證明的', () => {
  it.each([['1287 忠臣 7，5-3', G1287, '13780'], ['2233 忠臣 2，5-1', G2233, '12378']] as const)('%s：三張桌都派證明的那支', (_, make, team) => {
    const obs = make();
    expect(ironTeamBreach(obs, ids(team)).length).toBeGreaterThan(0);
    expect(ironFixTeam(obs, ids(team)).sort()).toEqual(ids(team).sort());
    for (const [n, tuning] of Object.entries(TABLES)) {
      const a = withSeededRandom('gate', () => new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning).act(obs));
      expect(a.type === 'team_select' ? [...a.teamIds].sort() : [], n).toEqual(ids(team).sort());
    }
  }, SLOW);

  it('2243 忠臣 6，4-3（要兩張失敗）：36789 確定最多一個紅，不換成 13689', () => {
    const obs = G2243();
    expect([surelyPasses(obs, ids('36789')), surelyPasses(obs, ids('13689'))]).toEqual([true, false]);
    expect(ironFixTeam(obs, ids('36789')).sort()).toEqual(ids('36789').sort());
  });

  it('2243：帶著已經證明的紅（5、0）的隊不算證明，閘門照舊換掉', () => {
    const obs = G2243();
    expect(provenReds(obs).sort()).toEqual(ids('50').sort());
    for (const t of ['35679', '36790']) {
      expect(surelyPasses(obs, ids(t)), t).toBe(false);
      const fixed = ironFixTeam(obs, ids(t));
      expect(fixed.sort(), t).toEqual(ids('13689').sort());
      expect(ironTeamBreach(obs, fixed), t).toEqual([]);
    }
  });

  it('有別的證明的隊不違反鐵邏輯：照樣要換，換上的也證明一定會過', () => {
    const obs = G525();
    const bad = teams(obs, 5).filter((t) => surelyPasses(obs, t) && ironTeamBreach(obs, t).length > 0);
    expect(bad.length).toBeGreaterThan(0);
    for (const t of bad) {
      const fixed = ironFixTeam(obs, t);
      expect(ironTeamBreach(obs, fixed)).toEqual([]);
      expect(surelyPasses(obs, fixed)).toBe(true);
      expect(tally(obs, t)).toEqual({ v: 1, ex: 0 }); // 不變量照樣算違反
    }
  }, SLOW);
});

describe('「沒有任何一隊」的例外只多一種：證明一定會過、又沒有別的證明的隊合規則', () => {
  it.each(Object.entries(LAST))('%s：每一支隊，只有自己證明一定會過的才可能多出例外', (_, make) => {
    const obs = make();
    const view = ironViewNow(obs);
    const size = obs.currentRound === 3 ? 4 : 5;
    const before = ironAnyCompliantTeam(obs, size, true, view);
    let wider = 0;
    for (const t of teams(obs, size)) {
      const after = ironAnyCompliantTeam(obs, size, true, view, t);
      if (after === before) continue;
      wider++;
      expect(before && !after).toBe(true);
      expect(surelyPasses(obs, t)).toBe(true);
      expect(teams(obs, size).some((x) => surelyPasses(obs, x) && ironTeamBreach(obs, x, view).length === 0)).toBe(false);
    }
    if (make === G31 || make === G525) expect(wider).toBe(0);
    if (make === G1287) expect(wider).toBeGreaterThan(0);
  }, SLOW);

  it('不變量：1287 證明的隊算例外；其他違反鐵邏輯的隊照樣算違反', () => {
    const obs = G1287();
    expect(tally(obs, ids('13780'))).toEqual({ v: 0, ex: 1 });
    const others = teams(obs, 5).filter((t) => !surelyPasses(obs, t) && ironTeamBreach(obs, t).length > 0 && ironExemption(obs, t, ironViewNow(obs)) === null);
    expect(others.length).toBeGreaterThan(0);
    for (const t of others.slice(0, 40)) expect(tally(obs, t)).toEqual({ v: 1, ex: 0 });
  }, SLOW);

  it('紅方還沒兩勝、紅方隊長：和以前完全一樣', () => {
    const one = { ...G1287(), questResults: ['fail', 'success', 'success', 'success'] as PlayerObservation['questResults'] };
    const red = { ...G1287(), myTeam: 'evil', seatTeam: 'evil', myRole: 'oberon' } as PlayerObservation;
    for (const obs of [one, red]) {
      const view = ironViewNow(obs);
      const before = ironAnyCompliantTeam(obs, 5, true, view);
      for (const t of teams(obs, 5)) expect(ironAnyCompliantTeam(obs, 5, true, view, t)).toBe(before);
    }
  }, SLOW);
});
