/**
 * 2026-12-16 梅林以忠臣視角為地基（`MerlinLoyalBase.ts`，`merlinLoyalBase`；`docs/ai/PERCIVAL_CALIBRATION.md`〈2026-12-16 梅林以忠臣視角為地基〉）。
 *
 * Edward：「不對啊 為什麼多了忠臣視角就會改變派票」「你是建立在忠臣視角之上 + 自己的資訊」「把梅林預設打開啊 梅林本來就該"適時"開能力」。
 *
 * 局面：派西 Spot 3 的同一份紀錄（`126 0+ / 249 / 135 8+ / 378 149+ / oox`），5 家是梅林、2-1 當隊長（4 人車，注定被否決的提議）。
 *   (a) L（只看公開紀錄的忠臣說得通的隊）裡有不帶看得到的紅的隊 → 派它（會出任務的提議；注定被否決的提議要沒有位元 16）。舊的預設（第 58 回合 P7，用另一個縮水的公開視角）在這一格派 1256，帶到看得到的 2。
 *       位元 16 在注定被否決的提議照派忠臣流程的隊（一模一樣，幾根看得到的紅都照派）。
 *   (b) 會出任務的提議、L 裡每一隊都帶看得到的紅 → 用能力、改最少；L 裡有乾淨的隊時從不用能力。
 *   (c) 注定被否決的提議、L 裡每一隊都帶看得到的紅 → 照忠臣視角派剛好一根拇指（11/20）；同一份紀錄改成會出任務 → 用能力避開（11/25）。
 *   (d) 5678 這種隊（帶失敗的 378 的 7、8 = 鐵咬 3，只有知道 3 是紅才說得通）在有說得通的乾淨隊時永遠不派。
 *   (e) 預設開（機器人桌、三種真人桌）；派西 Spot 2 = 579、Spot 3 = 1235 不變。
 *   (f) 2026-12-17 站長「不是"跟忠臣一樣帶一個姆指" 而是 跟忠臣派的一樣」：預設 55 = 7 ＋ 16 ＋ 32——注定被否決的提議照派忠臣流程的隊（一模一樣；第一版「最多一根」在第二審查拿掉），
 *       每一次提議忠臣流程的隊在他眼裡乾淨就照派（位元 32），不再用 C7／C4 換成別的乾淨隊；真人桌 45 = 13 ＋ 32。
 *   2026-12-17 起忠臣視角每個動作只算一次（`loyalFlowView` 51），這份紀錄的 L 變寬（7 隊 → 12 隊，多了 5123、5136、5167、5360 這幾種）：
 *   「L 裡每一隊都帶兩根以上」在三個看得到的紅之下已經湊不出來，那一條（從不帶兩根）用舊的 L（`loyalFlowView` 19）測機制。
 *   白話照覆盤：只寫公開紀錄的邏輯，不寫機率、不寫看得到誰。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { ForwardAgent } from './forward/ForwardAgent';
import { overridesForTable, tuningForOpponent } from './humanProfile';
import { withSeededRandom } from './benchmark/agreement';
import { loyalViewGate, publicLoyalView, PERCIVAL_FLOW_CELL_MIN } from './PercivalFlowLead';
import {
  MERLIN_BASE_TEAM, MERLIN_BASE_TRACE, merlinBaseDoomed, merlinBaseRobustClaim, merlinLoyalBaseApplies, merlinLoyalBasePick, merlinLoyalBasePlain, merlinSeatLoyalObs, type MerlinBasePick,
} from './MerlinLoyalBase';
import { replayRule } from './explain';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 240_000 });

const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const seats = (team: readonly string[]): string => team.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
const ids = (digits: string): string[] => digits.split('').map((d) => (d === '0' ? 'P10' : `P${d}`));
const SPOT2 = ['137', '249', '359', '479'];
const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
const PRACTICE = overridesForTable('avgHuman', { practice: true }) as Partial<AgentTuning>;
const OFF: Partial<AgentTuning> = { merlinLoyalBase: 0 };
// 刺娜德奧派梅。
const SEES_239 = '394265'; // 梅林 5 看到 2、3、9（莫德雷德 4）：L 裡有乾淨的 5670。
const SEES_279 = '274965'; // 梅林 5 看到 2、7、9：L 裡每一隊都帶到 2 或 7，有剛好一根的。
const SEES_260 = '267015'; // 梅林 5 看到 2、6、0：L 裡每一隊都帶兩根以上。

function scenario(roles: string, record: string[], ask = '5'): PlayerObservation {
  const built = buildScenario({ id: 'merlinbase', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: ask }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
function tuningOf(ov: Partial<AgentTuning>): AgentTuning {
  return (new HeuristicAgent('P5', undefined, undefined, ov) as unknown as { tuning: AgentTuning }).tuning;
}
/** 實際派的隊（HeuristicAgent：前向推理＋之後的層＋鐵邏輯）與這一步的挑法。 */
function decide(obs: PlayerObservation, ov: Partial<AgentTuning>): { team: string[]; mb: MerlinBasePick | null; summary: string } {
  const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov);
  agent.onGameStart(obs);
  const a = withSeededRandom('merlinbase', () => agent.act(obs));
  if (a.type !== 'team_select') throw new Error('expected a team');
  const fa = new ForwardAgent(obs.myPlayerId, new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov));
  const d = withSeededRandom('merlinbase', () => fa.decide(obs));
  return { team: [...a.teamIds], mb: fa.merlinLoyalBaseLast, summary: String(d.reasoningTrace.summary) };
}
/** 帶自己的所有 `size` 人隊。 */
function poolOf(obs: PlayerObservation, size: number): string[][] {
  const me = obs.myPlayerId;
  const others = obs.allPlayerIds.filter((x) => x !== me);
  const pool: string[][] = [];
  const walk = (s: number, acc: string[]): void => { if (acc.length === size - 1) { pool.push([me, ...acc]); return; } for (let i = s; i < others.length; i++) walk(i + 1, [...acc, others[i]]); };
  walk(0, []);
  return pool;
}
/** L 的成員資格（公開視角、r × 最高、不鐵咬）——完全不用梅林的資訊。 */
function inL(obs: PlayerObservation, ov: Partial<AgentTuning>, team: readonly string[]): boolean {
  const t = tuningOf(ov);
  const view = publicLoyalView(t, obs, 1)!;
  const pool = poolOf(obs, team.length);
  const top = Math.max(...pool.map((x) => view.clean(x)));
  const g = loyalViewGate(view, obs, 1, pool)(team);
  return view.clean(team) >= (t.merlinLoyalBaseR || 0.7) * top - 1e-12 && (g === null || g.bites.length === 0);
}
const thumbs = (obs: PlayerObservation, team: readonly string[]): number => team.filter((id) => obs.knownEvils.includes(id)).length;
/** 忠臣流程在梅林位置實際會派的那隊（和 ForwardAgent 給 `loyalPick` 的同一個：坐在他位置、只看公開紀錄的機器人忠臣）。 */
function loyalTeamOfSeat(obs: PlayerObservation, ov: Partial<AgentTuning>): string[] | null {
  const fa = new ForwardAgent(obs.myPlayerId, new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov));
  return (fa as unknown as { forecastTeam64(v: PlayerObservation): string[] | null }).forecastTeam64(merlinSeatLoyalObs(obs));
}
const HIDDEN_WORDS = ['拇指', '姆指', '看得到', '看到的紅', '知道', '%', '機率'];
const noLeak = (txt: string): void => {
  expect(txt.length).toBeGreaterThan(5);
  expect(/\d+(\.\d+)?\s*%/.test(txt)).toBe(false);
  for (const w of HIDDEN_WORDS) expect(txt).not.toContain(w);
};

describe('on by default (owner 2026-12-16「把梅林預設打開」): bot tables and every human table', () => {
  it('bot default 55 (foundation + doomed thumb + the loyal pipeline\'s team + doomed: the loyal team as is + every proposal: the loyal team when clean to him; owner 2026-12-17), r 0.7; legacy 0', () => {
    expect(DEFAULT_AGENT_TUNING.merlinLoyalBase).toBe(119);
    expect(DEFAULT_AGENT_TUNING.merlinLoyalBaseR).toBe(0.7);
    expect(LEGACY_AGENT_TUNING.merlinLoyalBase).toBe(0);
    expect(LEGACY_AGENT_TUNING.merlinLoyalBaseR).toBe(0); // 0 = 0.7
    expect(DEFAULT_AGENT_TUNING.merlinWithinLoyalRB).toBe(0.05);
  });
  it('human tables 45 (foundation + loyal pipeline\'s team + never a seen red + the loyal team when clean to him), r 0.5', () => {
    for (const type of ['weakHuman', 'avgHuman', 'strongHuman'] as const) {
      const t = tuningForOpponent(type, DEFAULT_AGENT_TUNING);
      expect(t.merlinLoyalBase).toBe(109);
      expect(t.merlinLoyalBaseR).toBe(0.5);
      expect(merlinLoyalBaseApplies(t, scenario(SEES_239, SPOT3))).toBe(true);
    }
    expect(PRACTICE.merlinLoyalBase).toBe(109);
  });
  it('parses', () => {
    expect(parseTuningFlag('merlinLoyalBase')).toEqual({ merlinLoyalBase: 119 });
    expect(parseTuningFlag('merlinLoyalBase=13')).toEqual({ merlinLoyalBase: 13 });
    expect(parseTuningFlag('merlinLoyalBaseR=0.5')).toEqual({ merlinLoyalBaseR: 0.5 });
    expect(parseTuningFlag('merlinLoyalBase=23')).toEqual({ merlinLoyalBase: 23 });
    expect(parseTuningFlag('merlinLoyalBase=45')).toEqual({ merlinLoyalBase: 45 });
    expect(parseTuningFlag('merlinLoyalBase=63')).toEqual({ merlinLoyalBase: 63 });
    expect(() => parseTuningFlag('merlinLoyalBase=128')).toThrow();
    expect(() => parseTuningFlag('merlinLoyalBaseR=2')).toThrow();
  });
  it('only Merlin of a good seat, ten-player games (the range of the public loyal view and Percival C6)', () => {
    const obs = scenario(SEES_239, SPOT3);
    expect(merlinLoyalBaseApplies({ merlinLoyalBase: 7 }, obs)).toBe(true);
    expect(merlinLoyalBaseApplies({ merlinLoyalBase: 0 }, obs)).toBe(false);
    expect(merlinLoyalBaseApplies({ merlinLoyalBase: 7 }, { ...obs, myRole: 'percival' })).toBe(false);
    expect(merlinLoyalBaseApplies({ merlinLoyalBase: 7 }, { ...obs, publicLoyalView: true })).toBe(false);
    expect(merlinLoyalBaseApplies({ merlinLoyalBase: 7 }, { ...obs, playerCount: 5, allPlayerIds: obs.allPlayerIds.slice(0, 5) })).toBe(false);
    expect(merlinBaseDoomed(obs)).toBe(true);
    expect(merlinBaseDoomed({ ...obs, failCount: 4 })).toBe(false);
  });
});

describe('(a) a loyal-justifiable team without a red he sees is sent', () => {
  // L 裡有乾淨的隊就派 L 裡的乾淨隊（真人桌、會出任務的提議；舊的預設 7 在注定被否決的提議也是）。預設 55 在注定被否決的提議照派忠臣流程的隊，見下面。
  for (const [name, ov, fc] of [['old default 7, doomed 2-1', { merlinLoyalBase: 7 }, 0], ['practice, doomed 2-1', PRACTICE, 0], ['default, the same record on a proposal that goes', {}, 4]] as const) {
    it(`${name}: Merlin 5 (sees 2、3、9) sends a red-free team inside L`, () => {
      const obs = { ...scenario(SEES_239, SPOT3), failCount: fc };
      expect(obs.myRole).toBe('merlin');
      const { team, mb, summary } = decide(obs, ov);
      expect(mb).not.toBeNull();
      expect(thumbs(obs, team)).toBe(0);
      expect(inL(obs, ov, team)).toBe(true);
      expect(['loyal', 'clean']).toContain(mb!.mode);
      expect(summary.endsWith(MERLIN_BASE_TRACE)).toBe(true);
    });
  }
  it('the old order (merlinLoyalBase=0) sends a team with a red he sees here — what the foundation changes', () => {
    const obs = scenario(SEES_239, SPOT3);
    const { team, mb } = decide(obs, OFF);
    expect(mb).toBeNull();
    expect(thumbs(obs, team)).toBeGreaterThan(0);
  });
  it('default (55, bit 16 on since 2026-12-17) on the doomed 2-1: exactly the team the loyal pipeline of his seat sends (any number of reds he sees)', () => {
    const obs = scenario(SEES_239, SPOT3);
    const { team, mb } = decide(obs, {});
    expect(mb!.isLoyalPick).toBe(true);
    expect(seats(team)).toBe(seats(mb!.team));
    expect(thumbs(obs, team)).toBeLessThanOrEqual(1);
    noLeak(merlinLoyalBasePlain(obs, mb!));
  });
});

describe('(b) ability only when every justifiable team of a real proposal holds a red he sees (11/25)', () => {
  it('real proposal (forced 2-5 on the same record), every L team holds a seen red → a red-free team, the smallest change from the best L team', () => {
    const obs = { ...scenario(SEES_260, SPOT3), failCount: 4 };
    // `leaderReads: 0`：要「改最少」和「從頭挑」是不同的隊才考得到；`leaderReads` 之後兩個剛好是同一隊。
    const t = tuningOf({ leaderReads: 0 });
    const p = merlinLoyalBasePick(t, obs, { cur: ids('5134'), allowed: () => true, publicAllowed: () => true, barred: [] })!;
    expect(p).not.toBeNull();
    expect(p.mode).toBe('ability');
    expect(p.doomed).toBe(false);
    expect(thumbs(obs, p.team)).toBe(0);
    expect(p.teamBites).toBe(false);
    // 3b「改最少」（#616 第 7 點）：從 L 裡公開最乾淨的那隊出發，只把他看得到的紅換掉，其他人留著。
    const view = publicLoyalView(t, obs, 1)!;
    const pool = poolOf(obs, 4);
    const gate = loyalViewGate(view, obs, 1, pool);
    const bites = (x: readonly string[]): boolean => (gate(x)?.bites.length ?? 0) > 0;
    const cleanest = (teams: readonly string[][]): string[] => teams.reduce((m, x) => (view.clean(x) > view.clean(m) ? x : m));
    const line = (t.merlinLoyalBaseR || 0.7) * view.clean(cleanest(pool)) - 1e-12;
    const top = cleanest(pool.filter((x) => view.clean(x) >= line && !bites(x)));
    const kept = top.filter((id) => id !== obs.myPlayerId && !obs.knownEvils.includes(id));
    expect(thumbs(obs, top)).toBeGreaterThan(0);
    expect(kept.length).toBeGreaterThan(0);
    for (const id of [obs.myPlayerId, ...kept]) expect(p.team).toContain(id);
    expect(p.team.filter((id) => !top.includes(id))).toHaveLength(thumbs(obs, top));
    // 這個局面真的分得出「改最少」：不管起點、從頭挑公開最乾淨的隊（不帶他看得到的紅、不鐵咬）會是另一隊，比較乾淨，但沒有留著起點那幾個人。
    const scratch = cleanest(pool.filter((x) => thumbs(obs, x) === 0 && !bites(x)));
    expect(view.clean(scratch)).toBeGreaterThan(view.clean(p.team));
    expect(kept.every((id) => scratch.includes(id))).toBe(false);
  });
  it('3b starting from a success team without the leader (round 3 on: the reuse team is already full size) → the leader is on the team sent (#616 第 8 點)', () => {
    // 第 2 局 1269 全成功（強制局），0 家（梅林，看得到 2、3、6）湖 9 是好人；第 3 局 0 家當隊長。L 裡每一隊都帶 2 或 6。
    // 忠臣流程照派上一局成功的 1269（沒有隊長）：把 2、6 換掉時，隊長自己要在隊上——留著 1、9，換進自己和另一個人，不是換進兩個別人。
    const obs = scenario('324650', ['126 0+', '249', '135 8+', '378 149+', 'oox', '1256', '1269', '1257', '1289', '1269', 'oooo', '0>9 o'], '0');
    expect(obs.currentRound).toBe(3);
    expect(obs.currentLeader).toBe('P10');
    const t = tuningOf({});
    const from = (lp: string[] | null, failCount = 0): MerlinBasePick => merlinLoyalBasePick(t, { ...obs, failCount }, {
      cur: ids('0159'), allowed: () => true, publicAllowed: () => true, barred: [], ...(lp ? { loyalPick: () => lp } : {}),
    })!;
    const smallest = (lp: string[], p: MerlinBasePick, reds: number): void => {
      expect(p.mode).toBe('ability');
      expect(p.inL).toBe(false);
      expect(thumbs(obs, lp)).toBe(reds);
      expect(thumbs(obs, p.team)).toBe(0);
      expect(p.team).toContain('P10');
      for (const id of lp) if (!obs.knownEvils.includes(id)) expect(p.team).toContain(id);
      expect(p.team.filter((id) => !lp.includes(id))).toHaveLength(reds);
    };
    smallest(ids('1269'), from(ids('1269')), 2);
    // 起點真的有用到：從 1257（只有 2 是他看得到的紅、也沒有隊長）出發 → 留著 1、5、7，只換掉 2 = 1570；沒有給忠臣的隊時挑的是另一隊。
    expect(seats(from(ids('1257')).team)).toBe('1570');
    expect(seats(from(null).team)).not.toBe('1570');
    // 換誰進來：0 家自己和他湖過的 9 家，公開都是確定的好人，1570、1579 一樣乾淨 → 隊長自己先上，不是照雜湊（每一次提議的雜湊都不同，五次都要是 0）。
    const view = publicLoyalView(t, obs, 1)!;
    expect(view.clean(ids('1579'))).toBeGreaterThan(0);
    expect(view.clean(ids('1579'))).toBeCloseTo(view.clean(ids('1570')), 9);
    for (const failCount of [0, 1, 2, 3, 4]) smallest(ids('1257'), from(ids('1257'), failCount), 1);
  });
  it('real proposal with a red-free L team → never ability', () => {
    const obs = { ...scenario(SEES_239, SPOT3), failCount: 4 };
    const p = merlinLoyalBasePick(tuningOf({}), obs, { cur: ids('5134'), allowed: () => true, publicAllowed: () => true, barred: [] })!;
    expect(['loyal', 'clean']).toContain(p.mode);
    expect(thumbs(obs, p.team)).toBe(0);
    expect(inL(obs, {}, p.team)).toBe(true);
  });
});

describe('(c) doomed proposals: the reconciled rulings (11/20 doomed → the loyal view\'s thumb; 11/25 real → ability)', () => {
  it('doomed 2-1 (default 55): exactly the team the loyal pipeline in his seat sends, thumbs and all (Edward 2026-12-17「跟忠臣派的一樣」; no one-thumb cap)', () => {
    const obs = scenario(SEES_260, SPOT3);
    const { team, mb } = decide(obs, {});
    const loyal = loyalTeamOfSeat(obs, {});
    expect(loyal).not.toBeNull();
    expect(seats(team)).toBe(seats(loyal!));
    expect(mb!.exact).toBe(true);
    expect(mb!.isLoyalPick).toBe(true);
    // 這一局忠臣的隊帶兩根看得到的紅：照派（第一版「最多一根」會換成一根的隊，刺客分得出梅林和忠臣）。
    expect(thumbs(obs, team)).toBe(thumbs(obs, loyal!));
    expect(thumbs(obs, team)).toBe(2);
    expect(mb!.mode).toBe('doomedThumb');
    // 白話不洩漏帶了誰。
    noLeak(merlinLoyalBasePlain(obs, mb!));
  });
  it('the same record on a proposal that can go (forced) → his sight keeps them off', () => {
    const obs = { ...scenario(SEES_260, SPOT3), failCount: 4 };
    const p = merlinLoyalBasePick(tuningOf({}), obs, { cur: ids('5134'), allowed: () => true, publicAllowed: () => true, barred: [] })!;
    expect(p.mode).toBe('ability');
    expect(thumbs(obs, p.team)).toBe(0);
  });
  it('without bit 16 (main\'s 7): doomed, every L team holds two or more → ability, no thumb (the old L, loyalFlowView 19); with bit 16 (55) the loyal\'s own team as is', () => {
    const obs = scenario(SEES_260, SPOT3);
    const { team, mb } = decide(obs, { loyalFlowView: 19, merlinLoyalBase: 7 });
    expect(mb!.mode).toBe('ability');
    expect(thumbs(obs, team)).toBe(0);
    const d55 = decide(obs, { loyalFlowView: 19 });
    const loyal = loyalTeamOfSeat(obs, { loyalFlowView: 19 });
    expect(seats(d55.team)).toBe(seats(loyal!));
    expect(d55.mb!.exact).toBe(true);
  });
  it('human tables (bit 8) never send the thumb', () => {
    const obs = scenario(SEES_279, SPOT3);
    const { team, mb } = decide(obs, PRACTICE);
    expect(mb!.mode).not.toBe('doomedThumb');
    expect(thumbs(obs, team)).toBe(0);
  });
  it('bit 16: a doomed proposal sends the loyal pipeline\'s own team as is (any number of seen reds), even when L has a clean team; never on a proposal that can go', () => {
    const obs = scenario(SEES_239, SPOT3);
    const t = tuningOf({});
    const view = publicLoyalView(t, obs, 1)!;
    const me = obs.myPlayerId;
    const others = obs.allPlayerIds.filter((x) => x !== me);
    const pool: string[][] = [];
    const walk = (s: number, acc: string[]): void => { if (acc.length === 3) { pool.push([me, ...acc]); return; } for (let i = s; i < others.length; i++) walk(i + 1, [...acc, others[i]]); };
    walk(0, []);
    const oneThumb = pool.filter((team) => thumbs(obs, team) === 1 && inL(obs, {}, team)).sort((a, b) => view.clean(b) - view.clean(a))[0];
    expect(oneThumb).toBeDefined();
    const ctx = { cur: ids('5670'), allowed: () => true, publicAllowed: () => true, barred: [] as string[], loyalPick: () => oneThumb };
    const on = merlinLoyalBasePick({ ...t, merlinLoyalBase: 23 }, obs, ctx)!;
    expect(on.mode).toBe('doomedThumb');
    expect(on.isLoyalPick).toBe(true);
    expect(seats(on.team)).toBe(seats(oneThumb));
    // without bit 16 his own info chooses a clean team inside L
    const off = merlinLoyalBasePick({ ...t, merlinLoyalBase: 7 }, obs, ctx)!;
    expect(thumbs(obs, off.team)).toBe(0);
    // a proposal that can go: never the thumb while L has a clean team
    const real = merlinLoyalBasePick({ ...t, merlinLoyalBase: 23 }, { ...obs, failCount: 4 }, ctx)!;
    expect(thumbs(obs, real.team)).toBe(0);
    // two seen reds on the loyal's team: sent as is too（Edward「跟忠臣派的一樣」；第一版「最多一根」的上限拿掉）
    const two = pool.find((team) => thumbs(obs, team) === 2)!;
    const p2 = merlinLoyalBasePick({ ...t, merlinLoyalBase: 23 }, obs, { ...ctx, loyalPick: () => two })!;
    expect(seats(p2.team)).toBe(seats(two));
    expect(p2.exact).toBe(true);
    // the same two-thumb team on a proposal that can go: his sight keeps them off
    const real2 = merlinLoyalBasePick({ ...t, merlinLoyalBase: 23 }, { ...obs, failCount: 4 }, { ...ctx, loyalPick: () => two })!;
    expect(thumbs(obs, real2.team)).toBe(0);
    // human tables (bit 8): never
    const h = merlinLoyalBasePick({ ...t, merlinLoyalBase: 31 }, obs, ctx)!;
    expect(thumbs(obs, h.team)).toBe(0);
    noLeak(merlinLoyalBasePlain(obs, on));
  });
  it('the doomed thumb is not stripped by the later seen-red re-picks (rounds 93 / 94 / 98)', () => {
    const obs = scenario(SEES_279, SPOT3);
    const { team, mb } = decide(obs, { exactCopy93: 1, engineCopyGuard98: 1 });
    expect(mb!.mode).toBe('doomedThumb');
    expect(seats(team)).toBe(seats(mb!.team));
  });
});

describe('(f) bit 32 (default since 2026-12-17): the loyal pipeline\'s team, as is, when it is clean to him', () => {
  it('a proposal that goes: whichever clean team of L the loyal pipeline of his seat sends is sent as is; without bit 32 C7／C4 can swap it', () => {
    // 梅林 5 看到 4、8、9（莫德雷德 3）：L 裡大多數隊都乾淨。
    const obs = { ...scenario('493865', SPOT3), failCount: 4 };
    const t = tuningOf({});
    const me = obs.myPlayerId;
    const others = obs.allPlayerIds.filter((x) => x !== me);
    const pool: string[][] = [];
    const walk = (s: number, acc: string[]): void => { if (acc.length === 3) { pool.push([me, ...acc]); return; } for (let i = s; i < others.length; i++) walk(i + 1, [...acc, others[i]]); };
    walk(0, []);
    const cleanL = pool.filter((team) => thumbs(obs, team) === 0 && inL(obs, {}, team));
    expect(cleanL.length).toBeGreaterThan(5);
    let followed = 0;
    let swappedBefore = 0;
    for (const lt of cleanL) {
      const ctx = { cur: ids('5134'), allowed: () => true, publicAllowed: () => true, barred: [] as string[], loyalPick: () => lt };
      const on = merlinLoyalBasePick(t, obs, ctx)!;
      const off = merlinLoyalBasePick({ ...t, merlinLoyalBase: 23 }, obs, ctx)!;
      expect(thumbs(obs, on.team)).toBe(0);
      if (seats(on.team) === seats(lt)) {
        followed++;
        expect(on.mode).toBe('loyal');
        expect(on.isLoyalPick).toBe(true);
        if (seats(off.team) !== seats(lt)) swappedBefore++;
      } else {
        // 只有忠臣的隊帶到他自己的嫌疑人時才換；換的話舊的也不派這隊。
        expect(seats(off.team)).not.toBe(seats(lt));
      }
      noLeak(merlinLoyalBasePlain(obs, on));
    }
    expect(followed).toBeGreaterThan(0);
    expect(swappedBefore).toBeGreaterThan(0);
  });
  it('the loyal team holds a red he sees on a proposal that goes → never sent (ability or another clean team of L)', () => {
    const obs = { ...scenario(SEES_239, SPOT3), failCount: 4 };
    const t = tuningOf({});
    const p = merlinLoyalBasePick(t, obs, { cur: ids('5134'), allowed: () => true, publicAllowed: () => true, barred: [], loyalPick: () => ids('5267') })!;
    expect(thumbs(obs, p.team)).toBe(0);
    expect(p.isLoyalPick).toBe(false);
  });
});

describe('(d) a 5678-style team (only valid with hidden identities) is never proposed when a justifiable clean one exists', () => {
  it('5678 bites 3 (C6); handed as the current team, the foundation replaces it', () => {
    const obs = scenario(SEES_239, SPOT3);
    const p = merlinLoyalBasePick(tuningOf({}), obs, { cur: ids('5678'), allowed: () => true, publicAllowed: () => true, barred: [] })!;
    expect(seats(p.team)).not.toBe('5678');
    expect(thumbs(obs, p.team)).toBe(0);
    expect(inL(obs, {}, p.team)).toBe(true);
  });
  it('end to end, for every seat of the reds he could see', () => {
    for (const roles of [SEES_239, '390265', '314265', '312065', '213965', SEES_279, SEES_260]) {
      const obs = scenario(roles, SPOT3);
      for (const ov of [{}, PRACTICE]) expect(seats(decide(obs, ov).team)).not.toBe('5678');
    }
  });
});

describe('plain reason: 覆盤 style, public logic only', () => {
  it('the robustness sentence is claimed only when it holds, recomputed independently: two or more public readings, the team clean with chance under every one, and no L team more robust', () => {
    // 舊的條件（有出過失敗的任務、容錯 ≥ L 裡最高的）在「只有一種讀法」或「每一支隊的容錯都是 0」時也會說這一句（#616 第 1 點）。
    // 兩個失敗的任務（紅方兩勝）走 3c：只看這隊能不能過，不是從 L 挑的，所以也不准說。「容錯都是 0」那一種由下一題的 `merlinBaseRobustClaim` 直接驗。
    const TWO_FAILS = ['134 25690+', 'oox', '2789 13456+', 'ooox', '3560', '4560'];
    // 只有一種公開讀法、紅方未滿兩勝：第 1 局 470 失敗一張，第 2 局全成功，0 家（梅林）湖 7 是好人——
    // 失敗的那隊扣掉梅林自己和湖驗過的 7，只剩 4 一個人可以是紅。
    const ONE_READING = ['126 0+', '249', '135 8+', '470 159+', 'oox', '5139', '6125', '7139', '8123', '9135', 'oooo', '0>7 o'];
    const cases: [string, string[], number | undefined, string?][] = [['428650', ONE_READING, undefined, '0']];
    for (const roles of [SEES_239, SEES_279, SEES_260, '390265', '314265', '312065', '213965']) {
      cases.push([roles, SPOT3, 0], [roles, SPOT3, 4]);
      if (roles === SEES_239 || roles === '390265') cases.push([roles, TWO_FAILS, undefined]);
    }
    let silenced = 0;
    let critical = 0;
    for (const [roles, record, fc, ask = '5'] of cases) {
      {
        const obs0 = scenario(roles, record, ask);
        const obs = fc === undefined ? obs0 : { ...obs0, failCount: fc };
        const t = tuningOf({});
        const p = merlinLoyalBasePick(t, obs, { cur: ids(ask === '5' ? '5134' : `${ask}135`), allowed: () => true, publicAllowed: () => true, barred: [] });
        if (!p) continue;
        const txt = merlinLoyalBasePlain(obs, p);
        if (!p.inL) {
          expect(txt).not.toContain('每一種讀法');
          if (p.mode === 'critical') critical += 1;
          continue;
        }
        const view = publicLoyalView(t, obs, 1)!;
        const cells = new Set<string>();
        for (const q of obs.questHistory ?? []) if ((q.failCount ?? 0) > 0 || q.result === 'fail') for (const id of q.team) if (id !== obs.myPlayerId && view.red(id) >= PERCIVAL_FLOW_CELL_MIN) cells.add(id);
        const robust = (team: readonly string[]): number => (cells.size === 0 ? view.clean(team) : Math.min(...[...cells].map((x) => view.cleanIf(team, x))));
        const L = poolOf(obs, p.team.length).filter((team) => inL(obs, {}, team));
        const maxL = Math.max(...L.map(robust));
        const claims = txt.includes('每一種讀法');
        if (cells.size > 0 && L.length > 1 && robust(p.team) >= maxL - 1e-9 && (cells.size < 2 || robust(p.team) <= 1e-9)) {
          expect(claims).toBe(false);
          silenced += 1;
        }
        if (claims) {
          expect(cells.size).toBeGreaterThan(1);
          expect(robust(p.team)).toBeGreaterThan(0);
          expect(robust(p.team)).toBeGreaterThanOrEqual(maxL - 1e-9);
        }
      }
    }
    // 「舊的條件會說、現在不准說」和「紅方兩勝」的局面真的都有碰到。
    expect(silenced).toBeGreaterThan(0);
    expect(critical).toBeGreaterThan(0);
  });
  it('the claim predicate: false with one public reading, with robustness 0 everywhere (every reading leaves a red on some team), or when another team is more robust', () => {
    expect(merlinBaseRobustClaim(1, 0.4, 0.4, 5)).toBe(false); // 只有一種讀法：不是「好幾種」
    expect(merlinBaseRobustClaim(3, 0, 0, 5)).toBe(false); // 每一支隊的容錯都是 0（舊的條件 0 ≥ 0 會說）
    expect(merlinBaseRobustClaim(3, 0.3, 0.5, 5)).toBe(false);
    expect(merlinBaseRobustClaim(3, 0.5, 0.5, 1)).toBe(false);
    expect(merlinBaseRobustClaim(3, 0.5, 0.5, 5)).toBe(true);
  });
  it('every mode met here: no percentages, never what Merlin sees; the robustness sentence only when true', () => {
    for (const roles of [SEES_239, SEES_279, SEES_260]) {
      for (const ov of [{}, PRACTICE]) {
        const obs = scenario(roles, SPOT3);
        const { mb } = decide(obs, ov);
        const txt = merlinLoyalBasePlain(obs, mb!);
        noLeak(txt);
        if (txt.includes('每一種讀法')) expect(mb!.mostRobust && mb!.hasCells).toBe(true);
      }
    }
  });
  it('the site 「為什麼」 (explain replay) uses the same plain reason', () => {
    const obs = scenario(SEES_239, SPOT3);
    const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, {});
    agent.onGameStart(obs);
    const { team, mb } = decide(obs, {});
    const r = withSeededRandom('merlinbase', () => replayRule(obs, agent, { type: 'team_select', teamIds: team } as never, { forwardActive: true }));
    expect(r).toBeDefined();
    expect(r!.mismatch).toBe(false);
    expect(r!.plain).toBe(merlinLoyalBasePlain(obs, mb!));
    noLeak(r!.plain);
  });
});

describe('(e) Percival Spot 2 = 579 and Spot 3 = 1235 with the foundation on', () => {
  const teamsOf = (obs: PlayerObservation, ov: Partial<AgentTuning>, n: number): string[] => {
    const out = new Set<string>();
    for (let i = 0; i < n; i++) {
      const a = withSeededRandom(`worldcommit-${i}`, () => {
        const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov);
        agent.onGameStart(obs);
        return agent.act(obs);
      });
      if (a.type !== 'team_select') throw new Error('expected a team');
      out.add(seats(a.teamIds));
    }
    return [...out];
  };
  for (const [name, ov] of [['default', {}], ['practice', PRACTICE]] as const) {
    it(`${name}: Spot 2 579, Spot 3 1235`, () => {
      expect(teamsOf(scenario('324059', SPOT2), ov, 2)).toEqual(['579']);
      expect(teamsOf({ ...scenario('764953', SPOT3), currentLeader: 'P5' }, ov, 2)).toEqual(['1235']);
    });
  }
});

describe('#616：每一種挑法的白話都有理由（照派 3+1、能力、紅方兩勝）', () => {
  const pick = (over: Partial<MerlinBasePick>): MerlinBasePick => ({
    team: ids('5126'), from: ids('5126'), mode: 'clean', doomed: false, mostRobust: false, hasCells: false, teamBites: false, inL: true, isLoyalPick: false, ...over,
  });

  it('照派（flow）：隊裡有一整支成功的任務隊 → 說照派哪一局的哪一隊、再補誰（3+1 不寫成「順著前面的提議派」）', () => {
    // 第 1 局 378 成功；第 2 局要 4 人：照派 378 再補隊長自己。
    const obs = scenario(SEES_239, ['126 0+', '249', '135 8+', '378 149+', 'ooo']);
    const reuse = merlinLoyalBasePlain(obs, pick({ mode: 'flow', flowKind: 'reuse', team: ids('3578') }));
    expect(reuse).toBe('派3578；照派第1局成功的378、再補5家，坐在這個位置的忠臣這樣派也說得通');
    noLeak(reuse);
    // 整隊相同（人數一樣的局）不寫「再補」。
    expect(merlinLoyalBasePlain(obs, pick({ mode: 'flow', flowKind: 'reuse', team: ids('378') }))).toContain('照派第1局成功的378，坐在這個位置的忠臣這樣派也說得通');
    // 沒有帶到一整支成功的隊：順著這一局前面的提議。
    expect(merlinLoyalBasePlain(obs, pick({ mode: 'flow', flowKind: 'flow', team: ids('1256') }))).toContain('順著這一局前面的提議派，坐在這個位置的忠臣這樣派也說得通');
  });

  it('順著全場帶的那根拇指派（flow）、剛好包住一整支成功的隊：不說成照派那一隊', () => {
    // 第 1 局 378 成功（3 是他看得到的紅）；第 2 局前兩次提議都帶 3 → 決策走的是「順著帶同一根拇指」。
    const base = scenario(SEES_239, ['126 0+', '249', '135 8+', '378 149+', 'ooo']);
    const yes = Object.fromEntries(base.allPlayerIds.map((id) => [id, false]));
    const lead = (attempt: number, leader: string, team: string): PlayerObservation['voteHistory'][number] => ({ round: 2, attempt, leader, team: ids(team), approved: false, votes: yes }) as never;
    const obs = { ...base, currentRound: 2, failCount: 2, voteHistory: [...base.voteHistory.filter((v) => v.round === 1), lead(1, 'P1', '1236'), lead(2, 'P4', '1346')] } as PlayerObservation;
    const tun = { ...DEFAULT_AGENT_TUNING, merlinFlowFollow: 2, merlinLoyalBase: MERLIN_BASE_TEAM };
    const mb = merlinLoyalBasePick(tun, obs, { cur: ids('5378'), allowed: () => true, publicAllowed: () => true, barred: [] })!;
    expect(mb.mode).toBe('flow');
    const txt = merlinLoyalBasePlain(obs, mb);
    expect(txt).toContain('順著這一局前面的提議派');
    expect(txt).not.toContain('照派第');
  });

  it('一起過了同一局任務的人合成一句，不一個一個重複', () => {
    const obs = scenario(SEES_239, ['126 0+', '249', '135 8+', '378 149+', 'ooo']);
    expect(merlinLoyalBasePlain(obs, pick({ team: ids('3578') })))
      .toBe('派3578：公開紀錄支持這隊：3家派過1-3的135，3、7、8家一起過了第1局的378，8家外白過1-3的135；只看公開紀錄這隊說得通，沒有鐵咬任何人');
  });

  it('能力（ability）：沒有公開支持、隊又鐵咬時也有理由；不寫它換掉誰、為什麼', () => {
    const obs = scenario(SEES_260, SPOT3);
    const bare = merlinLoyalBasePlain(obs, pick({ mode: 'ability', team: ids('5134'), teamBites: true, inL: false }));
    expect(bare).toContain('坐在這個位置、只看公開紀錄的忠臣說得通的隊這次都不照派（原因不在公開紀錄裡），改派的人選照公開紀錄挑');
    expect(bare).not.toContain('沒有鐵咬');
    noLeak(bare);
    expect(merlinLoyalBasePlain(obs, pick({ mode: 'ability', team: ids('5134'), inL: false }))).toContain('改派的人選照公開紀錄挑，這隊沒有鐵咬任何人');
  });

  it('紅方兩勝（critical）：只看這隊能不能過', () => {
    const obs = scenario(SEES_239, SPOT3);
    const txt = merlinLoyalBasePlain(obs, pick({ mode: 'critical' }));
    expect(txt).toContain('紅方已經兩勝，這一局任務失敗就輸了，只看這隊能不能過');
    noLeak(txt);
  });
});
