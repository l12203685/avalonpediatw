/**
 * `respondLead`（RespondLead.ts，#678）：第 1、2 局先判斷上家是誰，再決定延伸、尊重、修正還是反對。
 * 走完整的路徑（HeuristicAgent.act）：機器人桌、真人桌、練習房三張表，座位名字換過幾輪也要成立。局面只拿來驗收，程式裡沒有寫死任何一題。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { withSeededRandom } from './benchmark/agreement';
import { buildReplayObservation } from './benchmark/replayObservation';
import { overridesForTable } from './humanProfile';
import { respondApplies, respondRead } from './RespondLead';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 240_000 });

const TABLES: Record<string, AgentTuning> = {
  機器人桌: DEFAULT_AGENT_TUNING as AgentTuning,
  真人桌: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman') } as AgentTuning,
  練習房: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) } as AgentTuning,
};
/** 座位名字的排列：第 i 家叫什麼（只換名字，座位、牌、票都一樣）。 */
const NAMES = ['1234567890', '7305918264', '4826159703'];

interface Spot { roles: string; record: string[]; seat: string }

function rename<T>(x: T, names: string): T {
  const of = (id: string): string => `Q${names[Number(id.slice(1)) - 1]}`;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return /^P\d+$/.test(v) ? of(v) : v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, y]) => [/^P\d+$/.test(k) ? of(k) : k, walk(y)]));
    return v;
  };
  return walk(x) as T;
}
const digits = (obs: PlayerObservation, team: readonly string[]): string =>
  team.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((a, b) => a - b).map((n) => n % 10).join('');

function observe(s: Spot, names = NAMES[0]): { obs: PlayerObservation; start: PlayerObservation } {
  const built = buildScenario({ id: 'respond', cls: 'x', title: '', source: '', roles: s.roles, record: s.record, ask: { kind: 'team', seat: s.seat }, expect: [] } as never);
  const start = buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 } as never) as PlayerObservation;
  return { obs: rename(observationOf(built), names), start: rename(start, names) };
}
/** 正式路徑派出的隊（座位數字）。 */
function send(s: Spot, tuning: AgentTuning, names = NAMES[0], seed = 's0'): string {
  const { obs, start } = observe(s, names);
  const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning);
  agent.onGameStart(start);
  const a = withSeededRandom(seed, () => agent.act(obs));
  if (a.type !== 'team_select') throw new Error(a.type);
  return digits(obs, a.teamIds);
}
function every(s: Spot, check: (team: string, where: string) => void, extra: Partial<AgentTuning> = {}): void {
  for (const [table, t] of Object.entries(TABLES)) for (const names of NAMES) check(send(s, { ...t, ...extra }, names), `${table} ${names}`);
}
const shares = (a: string, b: string): number => [...a].filter((c) => b.includes(c)).length;

const H1 = ['126', '237', '348', '459', '567', 'oox'];
const T26a: Spot = { roles: '890651', record: ['147'], seat: '2' };
const T15a: Spot = { roles: '837245', record: ['126', '247', '370', '247', '570', 'oox', '2670', '2467', '2678'], seat: '9' };
const T15c: Spot = { roles: '642315', record: [...H1, '1268', '1247'], seat: '8' };
const T15e: Spot = { roles: '642305', record: [...H1, '1268', '1370', '1489'], seat: '9' };

describe('第 1、2 局對上家的回應（完整路徑）', () => {
  it('147 之後忠臣 2：留一個、不整組反對', () => {
    every(T26a, (t, w) => { expect(shares(t.replace('2', ''), '147'), `${w} ${t}`).toBe(1); });
  });
  it.each([['156', '279'], ['137', '289']])('%s 之後忠臣 2 不整組反對（%s）', (rec) => {
    every({ roles: '890653', record: [rec], seat: '2' }, (t, w) => { expect(shares(t.replace('2', ''), rec), `${w} ${t}`).toBeGreaterThan(0); });
  });
  it('2 已經被三個隊長帶過 → 第 4 次提議不再帶 2', () => {
    every(T15a, (t, w) => { expect(t, w).not.toContain('2'); });
  });
  it('1268、1247 之後忠臣 8 不重派 1268', () => {
    every(T15c, (t, w) => { expect(['1268', '1247'], w).not.toContain(t); });
  });
  it('1 已經在這一局三支隊上 → 忠臣 9 不派第四次', () => {
    every(T15e, (t, w) => { expect(t, w).not.toContain('1'); });
  });
});
