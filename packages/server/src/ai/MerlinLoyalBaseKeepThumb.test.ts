/**
 * 2026-12-16 梅林以忠臣視角為地基（`MerlinLoyalBase.ts`）3a：注定被否決的提議照忠臣視角派出的那一根拇指（11/20 的掩護），
 * 不被後面禁看得到的紅的再挑步驟（第 93 回合 `exactCopyTeam93`、第 94 回合 `r12MixTeam94`／`r12RespectTeam94`、第 98 回合 `engineCopyGuardTeam98`）剝掉。
 *
 * 這幾個步驟在 2-1 這一格本來不會動（沒有可以照抄的同局提議），所以這裡把它們換成「梅林的隊一律拿掉看得到的紅」的假版本：
 * 地基開著（3a 派出拇指）→ 隊不變；舊的順序（`merlinLoyalBase=0`，P7 在看到 2、3、9 時派出拇指）→ 假版本真的換掉拇指（對照：假版本在這條路上會跑）。
 * 拿掉 `ForwardAgent` 的 `keepThumb`，第一個測試就會失敗。
 */
import { describe, expect, it, vi } from 'vitest';
import type { AgentAction, PlayerObservation } from './types';

vi.setConfig({ testTimeout: 240_000 });

/** 梅林當隊長時把看得到的紅換成隊外第一個看不到的人（其他角色照原本的步驟）。 */
function strip(obs: PlayerObservation, action: AgentAction): AgentAction {
  if (obs.myRole !== 'merlin' || action.type !== 'team_select') return action;
  const seen = new Set(obs.knownEvils ?? []);
  if (!action.teamIds.some((id) => seen.has(id))) return action;
  const spare = obs.allPlayerIds.filter((id) => !action.teamIds.includes(id) && !seen.has(id));
  let j = 0;
  return { type: 'team_select', teamIds: action.teamIds.map((id) => (seen.has(id) ? spare[j++] : id)) };
}
const calls = { n: 0 };
vi.mock('./Round93', async (orig) => {
  const m = await orig<typeof import('./Round93')>();
  return { ...m, exactCopyTeam93: (t: never, obs: PlayerObservation, a: AgentAction, al: never) => { const s = strip(obs, a); if (s !== a) { calls.n++; return s; } return m.exactCopyTeam93(t, obs, a, al); } };
});
vi.mock('./Round94', async (orig) => {
  const m = await orig<typeof import('./Round94')>();
  return {
    ...m,
    r12MixTeam94: (t: never, obs: PlayerObservation, a: AgentAction, al: never) => { const s = strip(obs, a); if (s !== a) { calls.n++; return s; } return m.r12MixTeam94(t, obs, a, al); },
    r12RespectTeam94: (t: never, obs: PlayerObservation, a: AgentAction, al: never) => { const s = strip(obs, a); if (s !== a) { calls.n++; return s; } return m.r12RespectTeam94(t, obs, a, al); },
  };
});
vi.mock('./Round98', async (orig) => {
  const m = await orig<typeof import('./Round98')>();
  return { ...m, engineCopyGuardTeam98: (t: never, obs: PlayerObservation, a: AgentAction, al: never) => { const s = strip(obs, a); if (s !== a) { calls.n++; return s; } return m.engineCopyGuardTeam98(t, obs, a, al); } };
});

const { HeuristicAgent } = await import('./HeuristicAgent');
const { ForwardAgent } = await import('./forward/ForwardAgent');
const { withSeededRandom } = await import('./benchmark/agreement');
const { buildScenario, observationOf } = await import('./scenarios/scenarioSuite');

const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
const SEES_279 = '274965'; // 刺娜德奧派梅：梅林 5 看到 2、7、9；L 裡每一隊都帶到 2 或 7（3a 派一根拇指）。
const SEES_239 = '394265'; // 梅林 5 看到 2、3、9：舊的順序（P7）在這一格派 1256，帶到 2。

function scenario(roles: string, record: string[]): PlayerObservation {
  const built = buildScenario({ id: 'merlinbase-keep', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: '5' }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
function decide(obs: PlayerObservation, ov: Record<string, number>): { team: string[]; mode: string | null } {
  const fa = new ForwardAgent(obs.myPlayerId, new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov));
  const d = withSeededRandom('merlinbase', () => fa.decide(obs));
  if (d.action.type !== 'team_select') throw new Error('expected a team');
  return { team: [...d.action.teamIds], mode: fa.merlinLoyalBaseLast?.mode ?? null };
}
const thumbs = (obs: PlayerObservation, team: readonly string[]): number => team.filter((id) => obs.knownEvils.includes(id)).length;

describe('the doomed-proposal thumb of the foundation (3a, 11/20) survives the seen-red re-picks of rounds 93 / 94 / 98', () => {
  it('foundation on: the thumb team is sent as the foundation picked it', () => {
    const obs = scenario(SEES_279, SPOT3);
    const { team, mode } = decide(obs, {});
    expect(mode).toBe('doomedThumb');
    expect(thumbs(obs, team)).toBe(1);
  });
  it('control — the old order (merlinLoyalBase=0, round 58 P7) sends a thumb on the same record when he sees 2、3、9, and the stripping re-picks do replace it', () => {
    const obs = scenario(SEES_239, SPOT3);
    const before = calls.n;
    const { team, mode } = decide(obs, { merlinLoyalBase: 0 });
    expect(mode).toBeNull();
    expect(calls.n).toBeGreaterThan(before);
    expect(thumbs(obs, team)).toBe(0);
  });
});
