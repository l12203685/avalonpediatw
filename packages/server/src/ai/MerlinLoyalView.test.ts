/**
 * 2026-12-16 梅林忠臣視角（`MerlinLoyalView.ts`，`merlinLoyalView`；`docs/ai/PERCIVAL_CALIBRATION.md`〈2026-12-16 梅林忠臣視角〉）。
 *
 * 局面：派西 Spot 3 的同一份紀錄（`126 0+ / 249 / 135 8+ / 378 149+ / oox`），改成 5 家是梅林、2-1 當隊長（4 人車）。
 *   (a) 有「只看公開資訊的忠臣也派得出來、又不帶看得到的紅」的隊 → 派它；不派只有知道隱藏身分才說得通的隊（M0、M2、M3）。
 *       main 上的預設（第 58 回合 P7）在這一格照公開視角派 1256——帶到他看得到的 2。
 *   (b) 派得出來的隊全都帶看得到的紅 → 用能力避開（M0 後半），挑不鐵咬、公開最乾淨的那支。
 *   (c) 5678 這種隊（帶失敗的 378 的 7、8 = 鐵咬 3，只有知道 3 是紅才說得通）在有派得出來的乾淨隊時永遠不派。
 *   (d) 派西 Spot 2 = 579、Spot 3 = 1235 不變。
 *   白話只寫公開紀錄的邏輯：不寫機率、不寫看得到誰。
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { ForwardAgent } from './forward/ForwardAgent';
import { overridesForTable } from './humanProfile';
import { withSeededRandom } from './benchmark/agreement';
import { loyalViewGate, percivalPublicSupportScore, publicLoyalView } from './PercivalFlowLead';
import {
  MERLIN_LV_ABILITY_TRACE, MERLIN_LV_BITE_ONLY, MERLIN_LV_EXPLAIN, MERLIN_LV_KEEP_THUMB, MERLIN_LV_STRICT_C7, MERLIN_LV_TEAM, MERLIN_LV_TRACE, MERLIN_LV_UNGATED_80,
  merlinLoyalViewApplies, merlinLoyalViewGates80, merlinLoyalViewPick, merlinLoyalViewPlain, type MerlinLoyalViewPick,
} from './MerlinLoyalView';
import type { TeamGate80, TeamGates80 } from './Round80';
import { replayRule } from './explain';
import { plainTeamSteps } from './explainPlain';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

vi.setConfig({ testTimeout: 240_000 });

const ch = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
const seats = (team: readonly string[]): string => team.map(ch).sort((x, y) => (x === '0' ? 10 : Number(x)) - (y === '0' ? 10 : Number(y))).join('');
const ids = (digits: string): string[] => digits.split('').map((d) => (d === '0' ? 'P10' : `P${d}`));
const SPOT2 = ['137', '249', '359', '479'];
const SPOT3 = ['126 0+', '249', '135 8+', '378 149+', 'oox'];
const PRACTICE = overridesForTable('avgHuman', { practice: true }) as Partial<AgentTuning>;
// 2026-12-16 起梅林的預設是以忠臣視角為地基（`merlinLoyalBase`，MerlinLoyalBase.test.ts）；這一步只在地基關掉時跑。
const OLD: Partial<AgentTuning> = { merlinLoyalBase: 0 };
const ON: Partial<AgentTuning> = { ...OLD, merlinLoyalView: MERLIN_LV_TEAM };
const SETTINGS: [string, Partial<AgentTuning>][] = [['default + merlinLoyalView', ON], ['practice + merlinLoyalView', { ...PRACTICE, ...ON }]];
// 刺娜德奧派梅：(a)(c) 梅林 5 看到 2、3、9（莫德雷德 4）；(b) 梅林 5 看到 2、6、0（公開最乾淨的幾隊都帶到他們）。
const SEES_239 = '394265';
const SEES_260 = '267015';

function scenario(roles: string, record: string[], ask = '5'): PlayerObservation {
  const built = buildScenario({ id: 'merlinlv', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team', seat: ask }, expect: [] } as never);
  const obs = observationOf(built);
  return { ...obs, seatTeam: obs.myTeam };
}
function tuningOf(ov: Partial<AgentTuning>): AgentTuning {
  return (new HeuristicAgent('P5', undefined, undefined, ov) as unknown as { tuning: AgentTuning }).tuning;
}
/** 實際派的隊（HeuristicAgent：前向推理＋之後的層＋鐵邏輯）與這一步的挑法。 */
function decide(obs: PlayerObservation, ov: Partial<AgentTuning>): { team: string[]; lv: MerlinLoyalViewPick | null } {
  // 兩次都從同一個種子開始（實際派的隊和這一步的挑法看的是同一個亂數狀態）。
  const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov);
  agent.onGameStart(obs);
  const a = withSeededRandom('merlinlv', () => agent.act(obs));
  if (a.type !== 'team_select') throw new Error('expected a team');
  const fa = new ForwardAgent(obs.myPlayerId, new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov));
  withSeededRandom('merlinlv', () => fa.decide(obs));
  return { team: [...a.teamIds], lv: fa.merlinLoyalViewLast };
}
function gateOf(obs: PlayerObservation, ov: Partial<AgentTuning>): (team: readonly string[]) => ReturnType<ReturnType<typeof loyalViewGate>> {
  const view = publicLoyalView(tuningOf(ov), obs, 1)!;
  const me = obs.myPlayerId;
  const others = obs.allPlayerIds.filter((x) => x !== me);
  const pool: string[][] = [];
  const walk = (s: number, acc: string[]): void => { if (acc.length === 3) { pool.push([me, ...acc]); return; } for (let i = s; i < others.length; i++) walk(i + 1, [...acc, others[i]]); };
  walk(0, []);
  return loyalViewGate(view, obs, 1, pool);
}
const HIDDEN_WORDS = ['拇指', '姆指', '看得到', '看到的紅', '知道', '%', '機率'];

describe('(a) a public-justifiable team with no red he sees is sent (M0 ＋ M2 ＋ M3)', () => {
  for (const [name, ov] of SETTINGS) {
    it(`${name}: Merlin 5 (sees 2、3、9) sends a team with none of them that the public loyal of his seat could send`, () => {
      const obs = scenario(SEES_239, SPOT3);
      expect(obs.myRole).toBe('merlin');
      const { team, lv } = decide(obs, ov);
      expect(team.some((id) => obs.knownEvils.includes(id))).toBe(false);
      expect(gateOf(obs, ov)(team)).toBeNull();
      // 不是只有能力才說得通的隊（5678 = 鐵咬 3）。
      expect(seats(team)).not.toBe('5678');
      expect(lv).not.toBeNull();
      expect(['loyal', 'kept']).toContain(lv!.mode);
    });
  }

  it('the old order without merlinLoyalView sends the public loyal team with a red he sees here (round 58 P7) — what this rule changes', () => {
    const obs = scenario(SEES_239, SPOT3);
    const { team, lv } = decide(obs, OLD);
    expect(DEFAULT_AGENT_TUNING.merlinPublicThumb58).toBeGreaterThan(0);
    expect(lv).toBeNull();
    expect(team.some((id) => obs.knownEvils.includes(id))).toBe(true);
  });
});

describe('(b) every public-justifiable team holds a red he sees → his sight keeps them off (M0 fallback)', () => {
  // 2026-12-17 起忠臣視角每個動作只算一次（loyalFlowView 51），這份紀錄公開說得通的隊變寬，有不帶 2、6、0 的；這一格用舊的讀法（19）測這個（預設不開的）選項的機制。
  for (const [name, ov0] of SETTINGS) {
    const ov: Partial<AgentTuning> = { ...ov0, loyalFlowView: 19 };
    it(`${name}: Merlin 5 (sees 2、6、0, the seats every publicly clean team needs) sends a team without them, not an iron bite`, () => {
      const obs = scenario(SEES_260, SPOT3);
      const { team, lv } = decide(obs, ov);
      expect(lv).not.toBeNull();
      expect(lv!.mode).toBe('ability');
      expect(team.some((id) => obs.knownEvils.includes(id))).toBe(false);
      const g = gateOf(obs, ov)(team);
      expect(g === null || g.bites.length === 0).toBe(true);
      // 白話不寫為什麼不帶誰（那是他看得到的），也不說「只看公開紀錄也派得出來」。
      const txt = merlinLoyalViewPlain(obs, lv!);
      expect(txt).not.toContain('帶到');
      expect(txt).not.toContain('這隊不帶');
      expect(txt).not.toContain('派得出');
      for (const w of HIDDEN_WORDS) expect(txt).not.toContain(w);
    });
  }
});

describe('(c) a 5678-style team (only valid if a hidden identity is known) is never proposed when a justifiable clean team exists', () => {
  it('the C6 gate (shared with Percival) blocks 5678 as an iron bite of 3 (78 taken from the failed 378, 3 left)', () => {
    const obs = scenario(SEES_239, SPOT3);
    const g = gateOf(obs, {})(ids('5678'));
    expect(g).not.toBeNull();
    expect(g!.bites.map((b) => `${seats(b.took)}/${seats(b.left)}`)).toEqual(['78/3']);
  });

  for (const [name, ov] of SETTINGS) {
    it(`${name}: handed 5678 as the current team, the step replaces it with a justifiable clean team and says why in public words`, () => {
      const obs = scenario(SEES_239, SPOT3);
      const p = merlinLoyalViewPick(tuningOf(ov), obs, ids('5678'), () => true, () => true, [])!;
      expect(p).not.toBeNull();
      expect(p.mode).toBe('loyal');
      expect(seats(p.team)).not.toBe('5678');
      expect(p.team.some((id) => obs.knownEvils.includes(id))).toBe(false);
      expect(p.fromBlock!.bites.map((b) => `${seats(b.took)}/${seats(b.left)}`)).toEqual(['78/3']);
      const txt = merlinLoyalViewPlain(obs, p);
      expect(txt).toContain('鐵咬3家');
      expect(txt).toContain('只看公開紀錄');
      for (const w of HIDDEN_WORDS) expect(txt).not.toContain(w);
    });
  }

  it('end to end: Merlin never sends 5678 in this spot, for every seat of the reds he could see', () => {
    for (const roles of [SEES_239, '390265', '314265', '312065', '213965', SEES_260]) {
      const obs = scenario(roles, SPOT3);
      for (const ov of [ON, { ...PRACTICE, ...ON }]) expect(seats(decide(obs, ov).team)).not.toBe('5678');
    }
  });
});

describe('bit 4 (keep a current team with a seen red): only the C6 part', () => {
  it('the round-58 public-loyal team with a red he sees stays; a seen-clean iron bite is still replaced', () => {
    const obs = scenario(SEES_239, SPOT3);
    const keep: Partial<AgentTuning> = { ...OLD, merlinLoyalView: MERLIN_LV_TEAM | MERLIN_LV_KEEP_THUMB };
    const { team, lv } = decide(obs, keep);
    expect(team).toEqual(decide(obs, OLD).team);
    expect(lv!.mode).toBe('kept');
    const p = merlinLoyalViewPick(tuningOf(keep), obs, ids('5678'), () => true, () => true, [])!;
    expect(p.mode).toBe('loyal');
    expect(seats(p.team)).not.toBe('5678');
  });
});

describe('#612: the team round 80 puts in for a kept team with a red he sees passes C6 too (bit 32 = as before)', () => {
  // 位元 4 留下帶看得到的紅的隊之後，`ForwardAgent` 讓第 80 回合（`merlinLoyalFree80`，地基關掉時的舊做法）接手，換成不帶看得到的紅的隊。
  const KEEP: Partial<AgentTuning> = { ...OLD, merlinLoyalFree80: 0.5, merlinLoyalView: MERLIN_LV_TEAM | MERLIN_LV_KEEP_THUMB };
  const BEFORE: Partial<AgentTuning> = { ...KEEP, merlinLoyalView: MERLIN_LV_TEAM | MERLIN_LV_KEEP_THUMB | MERLIN_LV_UNGATED_80 };
  /** 不帶看得到的紅的 4 人隊（含自己）。 */
  const cleanFours = (obs: PlayerObservation): string[][] => {
    const others = obs.allPlayerIds.filter((x) => x !== obs.myPlayerId && !obs.knownEvils.includes(x));
    const out: string[][] = [];
    for (let a = 0; a < others.length; a++) for (let b = a + 1; b < others.length; b++) for (let c = b + 1; c < others.length; c++) out.push([obs.myPlayerId, others[a], others[b], others[c]]);
    return out;
  };

  it('Merlin 5 sees 2、6、0: the kept 1256 becomes 1359; before, 1358 — 3、8 taken from the failed 378, an iron bite of 7', () => {
    // 莫德雷德是 378 裡的 3、7、8 哪一家都一樣（他看不到）。
    for (const roles of ['263015', SEES_260, '268015']) {
      const obs = scenario(roles, SPOT3);
      const { team, lv } = decide(obs, KEEP);
      expect(lv!.mode).toBe('kept');
      expect(seats(lv!.team)).toBe('1256');
      expect(seats(team)).toBe('1359');
      expect(gateOf(obs, KEEP)(team)).toBeNull();
      const was = decide(obs, BEFORE).team;
      expect(seats(was)).toBe('1358');
      expect(gateOf(obs, BEFORE)(was)!.bites.map((b) => `${seats(b.took)}/${seats(b.left)}`)).toEqual(['38/7']);
    }
  });

  it('no clean team passes C6 → his sight still keeps the reds off (M0), with a team that bites nobody', () => {
    // 同 (b)：舊的讀法（loyalFlowView 19）下，公開說得通的隊全都帶到 2、6、0。
    const ov: Partial<AgentTuning> = { ...KEEP, loyalFlowView: 19 };
    const obs = scenario(SEES_260, SPOT3);
    const g = gateOf(obs, ov);
    const blocks = cleanFours(obs).map((t) => g(t));
    expect(blocks.every((b) => b !== null)).toBe(true);
    expect(blocks.some((b) => b!.bites.length > 0)).toBe(true);
    const { team, lv } = decide(obs, ov);
    expect(lv!.mode).toBe('kept');
    expect(lv!.fromThumb).toBe(true);
    expect(team.some((id) => obs.knownEvils.includes(id))).toBe(false);
    expect(g(team)!.bites).toEqual([]);
  });

  it('a round-80 team that already passes C6 stays', () => {
    // 梅林 5 看到 2、3、4：第 80 回合把 1256 換成 1560，本來就派得出來。
    const obs = scenario('231465', SPOT3);
    const { team } = decide(obs, BEFORE);
    expect(seats(team)).toBe('1560');
    expect(gateOf(obs, BEFORE)(team)).toBeNull();
    expect(decide(obs, KEEP).team).toEqual(team);
  });

  it('the gates, strictest first: C6 → no iron bite → his own (bit 8 skips the first); outside the scope of the step only his own', () => {
    const obs = scenario(SEES_239, SPOT3);
    const own = (): boolean => true;
    const gates = (ov: Partial<AgentTuning>, o: PlayerObservation = obs, allowed: TeamGate80 = own, publicAllowed: TeamGate80 = own): TeamGates80 => merlinLoyalViewGates80(tuningOf(ov), o, 4, allowed, publicAllowed);
    for (const only of [gates(BEFORE), gates(OLD), gates(KEEP, { ...obs, failCount: 4 }), gates(KEEP, { ...obs, questResults: ['fail', 'fail'] }), gates(KEEP, { ...obs, myRole: 'percival' })]) {
      expect(only).toHaveLength(1);
      expect(only[0]).toBe(own);
    }
    // 舊的讀法：這份紀錄的乾淨隊有鐵咬的，也有只是公開比較髒的（同位元 8 的測試）。
    const ov: Partial<AgentTuning> = { ...KEEP, loyalFlowView: 19 };
    const c6 = gateOf(obs, ov);
    const blocks = cleanFours(obs).map((t) => c6(t));
    expect(blocks.some((b) => b === null)).toBe(true);
    expect(blocks.some((b) => b !== null && b.bites.length > 0)).toBe(true);
    expect(blocks.some((b) => b !== null && b.bites.length === 0)).toBe(true);
    const passes = (g: TeamGate80): boolean[] => cleanFours(obs).map((t) => g(t));
    const noBite = blocks.map((b) => b === null || b.bites.length === 0);
    const all = gates(ov);
    expect(all).toHaveLength(3);
    expect(passes(all[0])).toEqual(blocks.map((b) => b === null));
    expect(passes(all[1])).toEqual(noBite);
    // 最後一關是他自己的關卡：前面都換不出乾淨隊時，和 #612 之前一樣。
    expect(all[2]).toBe(own);
    const biteOnly = gates({ ...ov, merlinLoyalView: MERLIN_LV_TEAM | MERLIN_LV_KEEP_THUMB | MERLIN_LV_BITE_ONLY });
    expect(biteOnly).toHaveLength(2);
    expect(passes(biteOnly[0])).toEqual(noBite);
    expect(biteOnly[1]).toBe(own);
    // 每一關都還是要過他自己的關卡；前兩關也要過公開視角的邏輯閘門。
    for (const g of gates(ov, obs, () => false)) expect(passes(g).some((x) => x)).toBe(false);
    const good = cleanFours(obs).find((t) => all[0](t))!;
    expect(gates(ov, obs, own, (t) => seats(t) !== seats(good)).map((g) => g(good))).toEqual([false, false, true]);
  });

  it('parses 0–63', () => {
    expect(parseTuningFlag('merlinLoyalView=37')).toEqual({ merlinLoyalView: 37 });
    expect(() => parseTuningFlag('merlinLoyalView=64')).toThrow();
  });
});

describe('bit 2 (C4: within 15%, the team the public record supports more)', () => {
  it('the C4 pick is still seen-clean and justifiable; when it moves, the record supports it more', () => {
    const obs = scenario(SEES_239, SPOT3);
    const p1 = merlinLoyalViewPick(tuningOf(ON), obs, ids('5678'), () => true, () => true, [])!;
    const p3 = merlinLoyalViewPick(tuningOf({ merlinLoyalView: MERLIN_LV_TEAM | MERLIN_LV_EXPLAIN }), obs, ids('5678'), () => true, () => true, [])!;
    expect(p3.mode).toBe('loyal');
    expect(p3.team.some((id) => obs.knownEvils.includes(id))).toBe(false);
    expect(gateOf(obs, ON)(p3.team)).toBeNull();
    if (p3.explainedFor) {
      expect(p3.explainedFor).toEqual(p1.team);
      expect(percivalPublicSupportScore(obs, p3.team)).toBeGreaterThan(percivalPublicSupportScore(obs, p1.team));
    } else expect(p3.team).toEqual(p1.team);
  });
});

describe('bit 16 (strict C7, M3)', () => {
  it('a justifiable seen-clean current team that is not the publicly cleanest is kept without the bit and re-picked with it', () => {
    const obs = scenario(SEES_239, SPOT3);
    const view = publicLoyalView(tuningOf(ON), obs, 1)!;
    const g = gateOf(obs, ON);
    const others = obs.allPlayerIds.filter((x) => x !== obs.myPlayerId && !obs.knownEvils.includes(x));
    const teams: string[][] = [];
    for (let a = 0; a < others.length; a++) for (let b = a + 1; b < others.length; b++) for (let c = b + 1; c < others.length; c++) teams.push([obs.myPlayerId, others[a], others[b], others[c]]);
    const ok = teams.filter((t) => g(t) === null).sort((x, y) => view.clean(y) - view.clean(x));
    expect(ok.length).toBeGreaterThan(1);
    const cur = ok[ok.length - 1];
    expect(view.clean(cur)).toBeLessThan(view.clean(ok[0]));
    expect(merlinLoyalViewPick(tuningOf(ON), obs, cur, () => true, () => true, [])!.mode).toBe('kept');
    const p = merlinLoyalViewPick(tuningOf({ merlinLoyalView: MERLIN_LV_TEAM | MERLIN_LV_STRICT_C7 }), obs, cur, () => true, () => true, [])!;
    expect(p.mode).toBe('loyal');
    expect(view.clean(p.team)).toBeCloseTo(view.clean(ok[0]), 9);
  });
  it('seats Merlin bars privately do not change the public reference (the C6 floor uses every team)', () => {
    const obs = scenario(SEES_239, SPOT3);
    const free = merlinLoyalViewPick(tuningOf(ON), obs, ids('5678'), () => true, () => true, [])!;
    const barredSeat = free.team.find((id) => id !== obs.myPlayerId)!;
    const p = merlinLoyalViewPick(tuningOf(ON), obs, ids('5678'), () => true, () => true, [barredSeat])!;
    expect(p.team).not.toContain(barredSeat);
    expect(gateOf(obs, ON)(p.team)).toBeNull();
  });
});

describe('bit 8 (iron bites only, M1)', () => {
  it('5678 (bites 3) is still replaced; a seen-clean team that is only publicly dirty is kept', () => {
    const obs = scenario(SEES_239, SPOT3);
    // 舊的讀法（loyalFlowView 19）：這份紀錄有「只是公開比較髒」的乾淨隊（每個動作只算一次之後公開視角變寬，同一種隊落在地板以上）。
    const bite: Partial<AgentTuning> = { merlinLoyalView: MERLIN_LV_TEAM | MERLIN_LV_KEEP_THUMB | MERLIN_LV_BITE_ONLY, loyalFlowView: 19 };
    const p = merlinLoyalViewPick(tuningOf(bite), obs, ids('5678'), () => true, () => true, [])!;
    expect(p.mode).toBe('loyal');
    expect(seats(p.team)).not.toBe('5678');
    const g = gateOf(obs, bite);
    const others = obs.allPlayerIds.filter((x) => x !== obs.myPlayerId && !obs.knownEvils.includes(x));
    const teams: string[][] = [];
    for (let a = 0; a < others.length; a++) for (let b = a + 1; b < others.length; b++) for (let c = b + 1; c < others.length; c++) teams.push([obs.myPlayerId, others[a], others[b], others[c]]);
    const dirty = teams.find((t) => { const b = g(t); return b !== null && b.floor && b.bites.length === 0; });
    expect(dirty).toBeDefined();
    const q = merlinLoyalViewPick(tuningOf(bite), obs, dirty!, () => true, () => true, [])!;
    expect(q.mode).toBe('kept');
    expect(q.team).toEqual(dirty);
    const q1 = merlinLoyalViewPick(tuningOf({ ...ON, loyalFlowView: 19 }), obs, dirty!, () => true, () => true, [])!;
    expect(q1.mode).toBe('loyal');
  });
});

describe('plain reason: 覆盤 style, public logic only', () => {
  it('names the public record the team stands on; no percentages, never what Merlin sees', () => {
    for (const roles of [SEES_239, SEES_260]) {
      const obs = scenario(roles, SPOT3);
      const { lv } = decide(obs, ON);
      const txt = merlinLoyalViewPlain(obs, lv!);
      expect(txt.length).toBeGreaterThan(10);
      expect(/\d+(\.\d+)?\s*%/.test(txt)).toBe(false);
      for (const w of HIDDEN_WORDS) expect(txt).not.toContain(w);
    }
  });
});

describe('explain (the site 「為什麼」) uses the same plain reason', () => {
  it('replayRule returns the loyal-view plain for a Merlin team', () => {
    const obs = scenario(SEES_239, SPOT3);
    const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, ON);
    agent.onGameStart(obs);
    const { team, lv } = decide(obs, ON);
    const r = withSeededRandom('merlinlv', () => replayRule(obs, agent, { type: 'team_select', teamIds: team } as never, { forwardActive: true }));
    expect(r).toBeDefined();
    expect(r!.mismatch).toBe(false);
    expect(r!.plain).toBe(merlinLoyalViewPlain(obs, lv!));
    for (const w of HIDDEN_WORDS) expect(r!.plain).not.toContain(w);
  });
});

describe('scope', () => {
  it('off by default until measured; not for Percival, not on a forced proposal, not when red has two wins', () => {
    const obs = scenario(SEES_239, SPOT3);
    expect(merlinLoyalViewApplies(ON, obs)).toBe(true);
    expect(merlinLoyalViewApplies({}, obs)).toBe(false);
    expect(merlinLoyalViewApplies(ON, { ...obs, myRole: 'percival' })).toBe(false);
    expect(merlinLoyalViewApplies(ON, { ...obs, failCount: 4 })).toBe(false);
    expect(merlinLoyalViewApplies(ON, { ...obs, questResults: ['fail', 'fail'] })).toBe(false);
  });
});

describe('(d) Percival Spot 2 = 579 and Spot 3 = 1235 stay with merlinLoyalView on', () => {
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
  for (const [name, ov] of SETTINGS) {
    it(`${name}: Spot 2 579, Spot 3 1235`, () => {
      expect(teamsOf(scenario('324059', SPOT2), ov, 2)).toEqual(['579']);
      expect(teamsOf({ ...scenario('764953', SPOT3), currentLeader: 'P5' }, ov, 2)).toEqual(['1235']);
    });
  }
});

describe('#613：能力避開有自己的 trace 標籤；退路的白話不寫「所以不派X；派X」', () => {
  it('能力避開（mode ability）：trace 的結尾是能力避開的標籤，翻成白話不說「忠臣也派得出來」；網站的理由照 merlinLoyalViewPlain', () => {
    const ov: Partial<AgentTuning> = { ...ON, loyalFlowView: 19 };
    const obs = scenario(SEES_260, SPOT3);
    const fa = new ForwardAgent(obs.myPlayerId, new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov));
    const d = withSeededRandom('merlinlv', () => fa.decide(obs));
    expect(fa.merlinLoyalViewLast!.mode).toBe('ability');
    const summary = String(d.reasoningTrace.summary);
    expect(summary.endsWith(MERLIN_LV_ABILITY_TRACE)).toBe(true);
    expect(summary).not.toContain(MERLIN_LV_TRACE);
    const steps = plainTeamSteps(summary, obs).steps.join('；');
    expect(steps).toContain('只看公開紀錄的忠臣說得通的隊這次都不照派（原因不在公開紀錄裡），改派的人選照公開紀錄挑');
    expect(steps).not.toContain('派得出來');
    const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, ov);
    agent.onGameStart(obs);
    const { team, lv } = decide(obs, ov);
    const r = withSeededRandom('merlinlv', () => replayRule(obs, agent, { type: 'team_select', teamIds: team } as never, { forwardActive: true }));
    expect(r!.mismatch).toBe(false);
    expect(r!.plain).toBe(merlinLoyalViewPlain(obs, lv!));
  });

  it('不是能力避開的那幾種（照舊、換成忠臣也派得出來的隊）不會帶能力避開的標籤', () => {
    const obs = scenario(SEES_239, SPOT3);
    const fa = new ForwardAgent(obs.myPlayerId, new HeuristicAgent(obs.myPlayerId, undefined, undefined, ON));
    const d = withSeededRandom('merlinlv', () => fa.decide(obs));
    expect(fa.merlinLoyalViewLast).not.toBeNull();
    expect(fa.merlinLoyalViewLast!.mode).not.toBe('ability');
    expect(String(d.reasoningTrace.summary)).not.toContain(MERLIN_LV_ABILITY_TRACE);
  });

  it('退路（沒有別的隊可派、照舊派被擋的那一隊）：白話不寫「所以不派5678這種隊；派5、6、7、8家」', () => {
    const obs = scenario(SEES_239, SPOT3);
    const p = merlinLoyalViewPick(tuningOf(ON), obs, ids('5678'), () => true, () => true, [])!;
    expect(p.fromBlock!.bites.length).toBeGreaterThan(0);
    // 被擋的是別的隊：照舊寫出來。
    expect(merlinLoyalViewPlain(obs, p)).toContain('所以不派5678這種隊');
    // 退路：派的就是被擋的那一隊。
    const kept: MerlinLoyalViewPick = { ...p, team: ids('5678'), mode: 'kept', teamBites: true };
    const txt = merlinLoyalViewPlain(obs, kept);
    expect(txt).not.toContain('不派5678');
    expect(txt.startsWith('派5、6、7、8家')).toBe(true);
  });
});
