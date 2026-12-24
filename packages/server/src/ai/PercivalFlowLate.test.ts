/**
 * 派西照兩個世界挑隊延伸到第 3 局以後（`percivalFlowLate`，PercivalFlowLead.ts；#590）。
 *
 * 百科〈派西維爾〉（wiki-176）〈思考 SOP〉：派 A 拇指＝信 A 梅 B 娜的最佳組合、派 B……、不派 A、B——不分第幾局。
 * 百科〈聽牌與決勝局〉（wiki-207）一、紅方聽牌：「這一局一定要開藍」「這一局開紅，遊戲就結束了，梅林藏得再好也沒有用」；
 * 派票【邏輯】1:2 的第 4 局只有一個壞人時任務不會開紅，可以容許一人不確定；【經驗】紅藍紅不要直接沿用第 2 局開藍的隊。
 * 同篇二、藍方聽牌：隱藏優先（派梅林的代價照算）。觀察都是編的（座位 P1–P10）。
 */
import { describe, expect, it, vi } from 'vitest';
import type { AgentTuning } from './AgentTuning';
import type { AgentAction, PlayerObservation } from './types';
import { DEFAULT_AGENT_TUNING as DEFAULTS, LEGACY_AGENT_TUNING, parseTuningFlag } from './AgentTuning';
import { loyalViewGate, publicLoyalView } from './PercivalFlowLead';
import { bayesOptionsOf, bayesTeamRedsBelow } from './belief/BayesBelief';
import { withSeededRandom } from './benchmark/agreement';
import { explainTeamProposal } from './explain';
import { HeuristicAgent } from './HeuristicAgent';
import { PERCIVAL_FLOW_MERLIN_SLOT, percivalFlowLeadApplies, percivalFlowLeadTeam, percivalFlowPick, percivalFlowPlain, percivalRbrR2Team } from './PercivalFlowLead';
import { ironTeamBreach } from './IronGate';
import { ironViewNow } from './IronRead';
import { R4_MATCH_POINT_EPS } from './GoodRound5';
import { PERCIVAL_STANCE_OFF } from './PercivalStance';

/** 這個檔案驗的是站邊（`percivalStance`，#678）之前就有的那幾層，所以把站邊那一組關掉；預設（全部打開）的答案在 `PercivalStance.test.ts`。 */
const DEFAULT_AGENT_TUNING: AgentTuning = { ...DEFAULTS, ...PERCIVAL_STANCE_OFF };

vi.setConfig({ testTimeout: 240_000 });

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
/** 第 3–5 局的位元全開（`percivalFlowLate` = 7）；位元 8、16（不看後驗有沒有被改到、θ 代價）在 `PercivalThetaLate.test.ts`。 */
const T = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, percivalFlowLate: 7, ...over });
const OFF = T({ percivalFlowLate: 0 });
/** 幾個合成的局面是照「鐵讀法還沒進後驗」、五格還會超過四紅（`ironReadBelief`、`missionRole56`、`ironRuler`，#678）的讀法搭的：驗的是派西怎麼挑、理由怎麼說，不是哪一隊最乾淨。 */
const READ0: Partial<AgentTuning> = { ironRuler: 0, ironReadBelief: 0, missionRole56: 0 };
const v = (r: number, a: number, leader: string, team: string[], approved = false) => ({
  round: r, attempt: a, leader, team, approved, votes: Object.fromEntries(IDS.map((id) => [id, team.includes(id)])),
});

type Q = 'success' | 'fail';
/** R1 P5 P6 P7、R2 P10 P8 P9 P2、R3 P3 P1 P4 P6、R4 P1 P2 P4 P8 P10（各一張失敗的局 = 一張失敗）；`q` = 已經打完的局。 */
function obsQ(q: Q[], me: string, thumbs: [string, string], over: Partial<PlayerObservation> = {}): PlayerObservation {
  const round = q.length + 1;
  const teams = [['P5', 'P6', 'P7'], ['P10', 'P8', 'P9', 'P2'], ['P3', 'P1', 'P4', 'P6'], ['P1', 'P2', 'P4', 'P8', 'P10']];
  const vh = [
    v(1, 1, 'P1', ['P1', 'P2', 'P3']), v(1, 2, 'P2', ['P2', 'P3', 'P9']), v(1, 3, 'P3', ['P3', 'P4', 'P2']), v(1, 4, 'P4', ['P4', 'P8', 'P10']),
    { ...v(1, 5, 'P5', ['P5', 'P6', 'P7'], true), votes: {} },
    v(2, 1, 'P6', ['P6', 'P5', 'P7', 'P2']), v(2, 2, 'P7', ['P7', 'P6', 'P5', 'P2']), v(2, 3, 'P8', ['P8', 'P9', 'P10', 'P4']), v(2, 4, 'P9', ['P9', 'P2', 'P5', 'P6']),
    { ...v(2, 5, 'P10', ['P10', 'P8', 'P9', 'P2'], true), votes: {} },
    { ...v(3, 5, 'P5', ['P3', 'P1', 'P4', 'P6'], true), votes: {} },
    { ...v(4, 5, 'P5', ['P1', 'P2', 'P4', 'P8', 'P10'], true), votes: {} },
  ].filter((x) => x.round < round);
  return {
    myPlayerId: me, myRole: 'percival', knownWizards: thumbs, myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: round, currentLeader: me, gamePhase: 'team_select', failCount: 0, questResults: q,
    questHistory: q.map((r, i) => ({ round: i + 1, team: teams[i], result: r, failCount: r === 'fail' ? 1 : 0 })),
    voteHistory: vh, lakeHistory: [], myLakeResults: [], proposedTeam: [],
    ...over,
  } as unknown as PlayerObservation;
}
const RBR: Q[] = ['fail', 'success', 'fail'];
const SFF: Q[] = ['success', 'fail', 'fail'];
const BRB: Q[] = ['success', 'fail', 'success'];
const teamOf = (a: AgentAction): string[] => (a.type === 'team_select' ? [...a.teamIds].sort() : []);
const sorted = (t: readonly string[]): string[] => [...t].sort();
const START = (me: string): AgentAction => ({ type: 'team_select', teamIds: [me, ...IDS.filter((id) => id !== me).slice(0, 4)] });
const PROB_WORDS = /[0-9]+%|成[）)，；]|機會|機率|估計|分數最高|排第/;

/** 派西能派的隊（有自己、不同時帶兩根姆指、過鐵邏輯、紅藍紅不整隊照派第 2 局的隊）裡 P(隊上不到 `k` 個紅) 的最大值。 */
function bestBelow(o: PlayerObservation, k: number, tuning = T()): number {
  return Math.max(...sendable(o, tuning).map((team) => bayesTeamRedsBelow(o, team, k, bayesOptionsOf(tuning)) ?? -1));
}
/** 派西能派的隊（同上）。 */
function sendable(o: PlayerObservation, tuning = T()): string[][] {
  const me = o.myPlayerId;
  const [A, B] = o.knownWizards as [string, string];
  const others = IDS.filter((id) => id !== me);
  const size = o.currentRound === 3 ? 4 : 5;
  const view = ironViewNow(o);
  const r2 = percivalRbrR2Team(tuning, o);
  const out: string[][] = [];
  const walk = (start: number, cur: string[]): void => {
    if (cur.length === size) {
      if (cur.includes(A) && cur.includes(B)) return;
      if (r2 && r2.every((id) => cur.includes(id))) return;
      if (ironTeamBreach(o, cur, view).length > 0) return;
      out.push(cur);
      return;
    }
    for (let i = start; i < others.length; i++) walk(i + 1, [...cur, others[i]]);
  };
  walk(0, [me]);
  return out;
}

describe('percivalFlowLate: the flag', () => {
  it('registered: all-off 0, default 31 (R3–R5 + no posterior-changed check + θ cost), parses 0–31', () => {
    expect(LEGACY_AGENT_TUNING.percivalFlowLate).toBe(0);
    expect(DEFAULT_AGENT_TUNING.percivalFlowLate).toBe(31);
    expect(parseTuningFlag('percivalFlowLate')).toEqual({ percivalFlowLate: 31 });
    expect(parseTuningFlag('percivalFlowLate=1')).toEqual({ percivalFlowLate: 1 });
    expect(parseTuningFlag('percivalFlowLate=2')).toEqual({ percivalFlowLate: 2 });
    expect(parseTuningFlag('percivalFlowLate=24')).toEqual({ percivalFlowLate: 24 });
    expect(() => parseTuningFlag('percivalFlowLate=32')).toThrow();
    expect(() => parseTuningFlag('percivalFlowLate=-1')).toThrow();
    expect(() => parseTuningFlag('percivalFlowLate=1.5')).toThrow();
  });

  it('the gate: Percival leading at R3 / R4 / R5 per bit; R2 unchanged; off = only up to R2', () => {
    const r3 = obsQ(['fail', 'success'], 'P3', ['P2', 'P7']);
    const r4 = obsQ(RBR, 'P3', ['P2', 'P7']);
    const r4b = obsQ(SFF, 'P3', ['P2', 'P7']);
    const r5 = obsQ(['fail', 'success', 'fail', 'success'], 'P3', ['P2', 'P7']);
    for (const o of [r3, r4, r4b, r5]) {
      expect(percivalFlowLeadApplies(T(), o)).toBe(true);
      expect(percivalFlowLeadApplies(OFF, o)).toBe(false);
      expect(percivalFlowLeadApplies(T(), { ...o, myRole: 'loyal' })).toBe(false);
      expect(percivalFlowLeadApplies(T(), { ...o, currentLeader: 'P6' })).toBe(false);
    }
    const only4 = T({ percivalFlowLate: 2 });
    expect([r3, r4, r5].map((o) => percivalFlowLeadApplies(only4, o))).toEqual([false, true, false]);
    expect(percivalFlowLeadApplies(OFF, obsQ(['fail'], 'P3', ['P2', 'P7']))).toBe(true);
    // 預設第 3～5 局都開；只開第 3 局（#601 當時的預設）= 1。
    expect([r3, r4, r4b, r5].map((o) => percivalFlowLeadApplies(DEFAULT_AGENT_TUNING, o))).toEqual([true, true, true, true]);
    expect([r3, r4, r4b, r5].map((o) => percivalFlowLeadApplies(T({ percivalFlowLate: 1 }), o))).toEqual([true, false, false, false]);
    expect(percivalFlowLeadApplies(DEFAULT_AGENT_TUNING, obsQ(['fail', 'fail'], 'P3', ['P2', 'P7']))).toBe(true);
  });

  it('blue two wins (R3 2:0, R4 2:1): the gate stays closed even with every round bit on (wiki-207 二)', () => {
    for (const q of [['success', 'success'], BRB, ['fail', 'success', 'success']] as Q[][]) {
      const o = obsQ(q, 'P3', ['P2', 'P7']);
      expect(percivalFlowLeadApplies(T(), o), q.join()).toBe(false);
      expect(percivalFlowLeadTeam(T(), o, START('P3'))).toEqual(START('P3'));
    }
  });

  it('blue two wins with the θ bit (default): the whole agent changes only the thumb seat, and the explanation says so', () => {
    const run = (o: PlayerObservation, tuning: AgentTuning) => withSeededRandom('theta-late', () => {
      const agent = new HeuristicAgent(o.myPlayerId, undefined, undefined, tuning);
      agent.onGameStart(o);
      const team = teamOf(agent.act(o));
      return { team, text: explainTeamProposal(o, team, agent).plain?.choice ?? '' };
    });
    for (const [q, thumbs, out, why] of [
      // 第 3 局 2:0，拇指 8、9：9 家比較像梅林，沒有現成的理由帶他。
      [['success', 'success'], ['P8', 'P9'], 'P9', '兩根拇指裡9家比較像梅林'],
      // 第 4 局 2:1，拇指 1、2：比較相信 1 家是莫甘娜。
      [['fail', 'success', 'success'], ['P1', 'P2'], 'P1', '兩根拇指裡1家比較像莫甘娜'],
    ] as [Q[], [string, string], string, string][]) {
      const o = obsQ(q, 'P3', thumbs);
      const old = run(o, T({ percivalFlowLate: 1, ...READ0 }));
      const now = run(o, { ...DEFAULT_AGENT_TUNING, ...READ0 });
      expect(old.team).toContain(out);
      expect(now.team).not.toContain(out);
      expect(now.team.filter((id) => !old.team.includes(id))).toHaveLength(1);
      expect(now.team.some((id) => thumbs.includes(id))).toBe(false);
      expect(now.text).toContain('派西維爾先照公開資訊組隊');
      expect(now.text).toContain('好人已經兩勝，這一局藏梅林優先');
      expect(now.text).toContain(why);
      expect(now.text).toContain('只換這一格');
      expect(now.text).not.toMatch(PROB_WORDS);
      expect(old.text).not.toContain('只換這一格');
    }
  });
});

describe('R4 1:2 (red two wins, two fails needed): only whether this mission succeeds (wiki-207 一)', () => {
  it('the leader picks, among the teams he may send, the steadiest (P(fewer than two reds) within ε of the best) and of those the cleanest (a thumb costs θ there) — no lean, no world', () => {
    for (const [me, thumbs] of [['P3', ['P2', 'P7']], ['P3', ['P1', 'P8']], ['P3', ['P6', 'P10']]] as [string, [string, string]][]) {
      for (const q of [RBR, SFF]) {
        const o = obsQ(q, me, thumbs);
        const p = percivalFlowPick(T(), o)!;
        expect(p.worlds.cell).toBe('redKey4');
        expect(p.worlds.onlyWin).toBe(true);
        // 「最多一個不確定的人」：先求不讓兩個紅同車；一樣穩（差不到 ε）的隊裡挑隊上沒有紅的機率最高的（忠臣隊長的 `matchPointTeam` 同一條）。
        // 派西多一條：一樣穩的隊裡帶拇指要乘 θ（這一局的勝算一樣時不讓梅林更好認；這些局面公開資訊都沒有認定哪根拇指鐵藍）。
        const opts = bayesOptionsOf(T());
        const top = bestBelow(o, 2);
        const mine2 = bayesTeamRedsBelow(o, p.team, 2, opts)!;
        expect(mine2).toBeGreaterThanOrEqual(top - R4_MATCH_POINT_EPS - 1e-9);
        const near = sendable(o).filter((team) => bayesTeamRedsBelow(o, team, 2, opts)! >= top - R4_MATCH_POINT_EPS);
        const cleanTheta = (team: readonly string[]): number => bayesTeamRedsBelow(o, [...team], 1, opts)! * (team.some((x) => thumbs.includes(x)) ? PERCIVAL_FLOW_MERLIN_SLOT : 1);
        expect(cleanTheta(p.team)).toBeCloseTo(Math.max(...near.map(cleanTheta)), 9);
        // 改挑別隊時記下原本最穩的那隊（說明用），而且原本那隊真的是最穩的；改挑的理由照實記（比較乾淨，或那隊帶了拇指）。
        if (p.steadiest) {
          expect(bayesTeamRedsBelow(o, p.steadiest.team, 2, opts)).toBeCloseTo(top, 9);
          const cleaner = bayesTeamRedsBelow(o, p.team, 1, opts)! > bayesTeamRedsBelow(o, p.steadiest.team, 1, opts)! + 1e-9;
          if (cleaner) expect(p.steadiest.hideThumb).toBeNull();
          else expect(thumbs).toContain(p.steadiest.hideThumb);
        } else expect(mine2).toBeCloseTo(top, 9);
        const led = teamOf(percivalFlowLeadTeam(T(), o, START(me)));
        expect(led).toEqual(sorted(p.team));
        // 關掉：第 4 局不走這條（原本的隊不動）。
        expect(teamOf(percivalFlowLeadTeam(OFF, o, START(me)))).toEqual(sorted(START(me).type === 'team_select' ? (START(me) as { teamIds: string[] }).teamIds : []));
      }
    }
  });

  it('when a team as steady as the steadiest is sent instead, the text says why: its people are cleaner, or it does without the thumb', () => {
    // 兩個局面照「一份證據只算一次」（`evidenceOnce`，#678）之前的後驗搭的：要驗的是理由和換的原因對得上，不是哪一隊最穩。
    const X = T({ evidenceOnce: 0, ...READ0 });
    const opts = bayesOptionsOf(X);
    // 一樣穩、隊上的人比較乾淨。
    const a = obsQ(RBR, 'P2', ['P1', 'P7']);
    const pa = percivalFlowPick(X, a)!;
    expect(pa.steadiest).not.toBeNull();
    expect(pa.steadiest!.hideThumb).toBeNull();
    expect(bayesTeamRedsBelow(a, pa.team, 1, opts)!).toBeGreaterThan(bayesTeamRedsBelow(a, pa.steadiest!.team, 1, opts)!);
    expect(percivalFlowPlain(a, pa).plain).toContain('而且隊上的人比較乾淨');
    // 一樣穩、沒有比較乾淨：是為了不帶最穩那隊上的拇指（9 家）才改的，不能說成比較乾淨。
    const b = obsQ(SFF, 'P7', ['P2', 'P9']);
    const pb = percivalFlowPick(X, b)!;
    expect(pb.steadiest!.hideThumb).toBe('P9');
    expect(pb.steadiest!.team).toContain('P9');
    expect(pb.kind).toBe('smooth');
    expect(bayesTeamRedsBelow(b, pb.team, 1, opts)!).toBeLessThanOrEqual(bayesTeamRedsBelow(b, pb.steadiest!.team, 1, opts)! + 1e-9);
    const txt = percivalFlowPlain(b, pb).plain;
    expect(txt).toContain('而且不用帶拇指9家');
    expect(txt).not.toContain('比較乾淨');
    for (const t of [percivalFlowPlain(a, pa).plain, txt]) expect(t).not.toMatch(PROB_WORDS);
  });

  it('a thumb may ride when that is the steadiest team (Merlin hiding does not matter if this mission fails)', () => {
    // 閘門改成連坐只算偏紅之後，拇指 1、8 有更穩而且不帶拇指的隊了；4、8 這一組還是帶一根最穩。
    const o = obsQ(RBR, 'P3', ['P4', 'P8']);
    const p = percivalFlowPick(T(READ0), o)!;
    expect(p.kind).not.toBe('smooth');
    expect(p.team.includes('P4') && p.team.includes('P8')).toBe(false);
  });

  it('the whole agent: the R4 1:2 team is the flow pick, and steadier than the old path', () => {
    // 閘門改成連坐只算偏紅之後，舊的路也派得到比較穩的隊（拇指 2、7：0.61 → 0.86），差距變小；5、9 這一組還差 0.1 以上。
    const o = obsQ(RBR, 'P3', ['P5', 'P9']);
    const X = T(READ0);
    const opts = bayesOptionsOf(X);
    const now = new HeuristicAgent('P3', undefined, undefined, X).act(o);
    const old = new HeuristicAgent('P3', undefined, undefined, { ...OFF, ...READ0, teamFloor: 0 }).act(o);
    expect(teamOf(now)).toEqual(sorted(percivalFlowPick(X, o)!.team));
    expect(bayesTeamRedsBelow(o, teamOf(now), 2, opts)!).toBeGreaterThan(bayesTeamRedsBelow(o, teamOf(old), 2, opts)! + 0.1);
  });

  it('plain text: two worlds, "never two reds on one mission", no probability words', () => {
    const o = obsQ(RBR, 'P3', ['P2', 'P7']);
    const t = percivalFlowPlain(o, percivalFlowPick(T(), o)!).plain;
    expect(t).toContain('分成兩個世界');
    expect(t).toContain('紅方已經兩勝，這局開紅就輸');
    expect(t).toContain('不讓兩個紅方同車');
    expect(t).toContain('只看開不開藍');
    expect(t).not.toMatch(PROB_WORDS);
  });
});

describe('R4 red-blue-red: not the R2 team whole (wiki-207【經驗】; wcRbrR4WC)', () => {
  it('Percival sat on the R2 team: the pick never holds the whole R2 team; off → it would have', () => {
    const o = obsQ(RBR, 'P2', ['P3', 'P4']);
    const r2 = ['P10', 'P8', 'P9', 'P2'];
    expect(percivalRbrR2Team(T(), o)).toEqual(r2);
    expect(percivalRbrR2Team(T({ wcRbrR4WC: 0 }), o)).toBeNull();
    expect(percivalRbrR2Team(T(), obsQ(SFF, 'P2', ['P3', 'P4']))).toBeNull();
    const p = percivalFlowPick(T(), o)!;
    expect(r2.every((id) => p.team.includes(id))).toBe(false);
    expect(p.rbrBlocked).toEqual(r2);
    const off = percivalFlowPick(T({ wcRbrR4WC: 0 }), o)!;
    expect(r2.every((id) => off.team.includes(id))).toBe(true);
    const t = percivalFlowPlain(o, p).plain;
    expect(t).toContain('紅藍紅');
    expect(t).toContain('不整隊照派');
    expect(t).not.toMatch(PROB_WORDS);
  });

  it('"not the R2 team whole" is claimed exactly when it changed the pick (this cell ranks by steadiness first, then cleanliness — not by one score)', () => {
    const r2 = ['P10', 'P8', 'P9', 'P2'];
    const seen = { changed: 0, same: 0 };
    // 2 家、9 家（都在第 2 局的隊上）當隊長，拇指是其他任兩家。2 家、拇指 3、8：第 2 局的隊沒有比較穩，但一樣穩而且比較乾淨——只比分數會漏掉。
    for (const me of ['P2', 'P9']) {
      const others = IDS.filter((id) => id !== me);
      for (const [i, a] of others.entries()) for (const b of others.slice(i + 1)) {
        const o = obsQ(RBR, me, [a, b]);
        const p = percivalFlowPick(T(), o)!;
        const free = percivalFlowPick(T({ wcRbrR4WC: 0 }), o)!;
        const changed = r2.every((id) => free.team.includes(id));
        const tag = `${me} ${a} ${b}`;
        expect(p.rbrBlocked !== null, tag).toBe(changed);
        if (!changed) expect(sorted(p.team), tag).toEqual(sorted(free.team));
        seen[changed ? 'changed' : 'same']++;
      }
    }
    expect(seen.changed).toBeGreaterThan(0);
    expect(seen.same).toBeGreaterThan(0);
  });
});

describe('R3 0:2: one fail loses — the cleanest team (wiki-207 一【邏輯】)', () => {
  it('the most P(no red), Merlin not discounted', () => {
    for (const thumbs of [['P2', 'P7'], ['P1', 'P8'], ['P4', 'P9']] as [string, string][]) {
      const o = obsQ(['fail', 'fail'], 'P3', thumbs);
      const p = percivalFlowPick(T(), o)!;
      expect(p.worlds.cell).toBe('redKey3');
      expect(p.worlds.onlyWin).toBe(true);
      expect(bayesTeamRedsBelow(o, p.team, 1, bayesOptionsOf(T()))).toBeCloseTo(bestBelow(o, 1), 9);
      const t = percivalFlowPlain(o, p).plain;
      expect(t).toContain('組合裡一個壞人都不能有');
      expect(t).not.toMatch(PROB_WORDS);
    }
  });
});

describe('review #601 (Gemini): the forced mission of a red-two-wins round, and a proven-clean R2 team at red-blue-red', () => {
  it('3-5 at 0:2: still only whether it succeeds — no vouch / lake multiplier, the cleanest team', () => {
    for (const thumbs of [['P2', 'P7'], ['P1', 'P8']] as [string, string][]) {
      const o = obsQ(['fail', 'fail'], 'P3', thumbs, { failCount: 4 });
      const p = percivalFlowPick(T(), o)!;
      expect(p.worlds.forced).toBe(true);
      expect(p.worlds.keyRound).toBe(true);
      expect(p.vouched.length).toBeGreaterThan(0);
      // 帶了被派過的人的隊：分數就是整體的乾淨，不乘 vouch。
      let checked = 0;
      for (const vid of p.vouched) {
        const others = IDS.filter((id) => id !== 'P3' && id !== vid);
        for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) {
          const s = p.scoreOf(['P3', vid, others[i], others[j]]);
          if (s) { expect(s.score).toBe(s.whole); checked++; }
        }
      }
      expect(checked).toBeGreaterThan(0);
      expect(bayesTeamRedsBelow(o, p.team, 1, bayesOptionsOf(T()))).toBeCloseTo(bestBelow(o, 1), 9);
      const txt = percivalFlowPlain(o, p).plain;
      expect(txt).toContain('組合裡一個壞人都不能有');
      expect(txt).not.toContain('兩根同色');
      expect(txt).not.toMatch(PROB_WORDS);
    }
  });

  it('red-blue-red with the R2 team proven all good (iron logic): the R2 team is not blocked', () => {
    // 第 1 局 4、7、8 一張失敗；第 2 局 1、2、3、5 成功；第 3 局 4、7、8、9 三張失敗 → 4、7、8、9 至少三紅，6、0（兩根拇指）一紅，
    // 四個紅都在那裡：第 2 局的隊全是好人，照派就一定成功（【邏輯】），紅藍紅的【經驗】不能蓋過它。
    const qh = [
      { round: 1, team: ['P4', 'P7', 'P8'], result: 'fail', failCount: 1 },
      { round: 2, team: ['P1', 'P2', 'P3', 'P5'], result: 'success', failCount: 0 },
      { round: 3, team: ['P4', 'P7', 'P8', 'P9'], result: 'fail', failCount: 3 },
    ];
    const vh = qh.map((q) => ({ ...v(q.round, 5, 'P6', q.team, true), votes: {} }));
    const o = obsQ(RBR, 'P5', ['P6', 'P10'], { questHistory: qh, voteHistory: vh } as unknown as Partial<PlayerObservation>);
    expect(percivalRbrR2Team(T(), o)).toEqual(['P1', 'P2', 'P3', 'P5']);
    const p = percivalFlowPick(T(), o)!;
    expect(p.rbrBlocked).toBeNull();
    expect(['P1', 'P2', 'P3', 'P5'].every((id) => p.team.includes(id))).toBe(true);
    expect(bayesTeamRedsBelow(o, p.team, 2, bayesOptionsOf(T()))).toBeCloseTo(1, 9);
  });

  it('red-blue-red where only a team holding the whole R2 team is sure to pass (round 2): the R2 team is not blocked', () => {
    // 第 1 局 6、7、8 兩張失敗；第 2 局 1、2、3、5 成功；第 3 局 6、7、8、5 兩張失敗 → 6、7、8 至少兩紅、9、0（拇指）一紅，
    // 1、2、3、4、5 最多一個紅：照派一定成功（第 4 局要兩張失敗，【邏輯】）。第 2 局的隊可能藏一個紅，但別的隊都可能兩紅同車。
    const qh = [
      { round: 1, team: ['P6', 'P7', 'P8'], result: 'fail', failCount: 2 },
      { round: 2, team: ['P1', 'P2', 'P3', 'P5'], result: 'success', failCount: 0 },
      { round: 3, team: ['P6', 'P7', 'P8', 'P5'], result: 'fail', failCount: 2 },
    ];
    const vh = qh.map((q) => ({ ...v(q.round, 5, 'P6', q.team, true), votes: {} }));
    const o = obsQ(RBR, 'P5', ['P9', 'P10'], { questHistory: qh, voteHistory: vh } as unknown as Partial<PlayerObservation>);
    const p = percivalFlowPick(T(), o)!;
    expect(p.rbrBlocked).toBeNull();
    expect(sorted(p.team)).toEqual(sorted(['P1', 'P2', 'P3', 'P4', 'P5']));
    expect(bayesTeamRedsBelow(o, p.team, 2, bayesOptionsOf(T()))).toBeCloseTo(1, 9);
  });
});

describe('R4 2:1 (blue two wins): not this path (wiki-207 二 hiding Merlin first; the loyal leader keeps it too)', () => {
  it('the gate is closed at 2:1 — the old team stays', () => {
    const o = obsQ(BRB, 'P3', ['P1', 'P8']);
    expect(percivalFlowLeadApplies(T(), o)).toBe(false);
    expect(percivalFlowLeadTeam(T(), o, START('P3'))).toEqual(START('P3'));
    // 直接呼叫還是算得出來（說明、測試用），不是只看開不開藍。
    const p = percivalFlowPick(T(), o)!;
    expect(p.worlds.cell).toBe('blueMatch4');
    expect(p.worlds.onlyWin).toBe(false);
  });
});

describe('R3 1:1 (the default, bit 1): two worlds as in R2 (#602)', () => {
  it('not only-win, not a key round; the pick never holds both thumbs, and the whole path sends it — the default tuning too', () => {
    const START4 = (me: string): AgentAction => ({ type: 'team_select', teamIds: [me, ...IDS.filter((id) => id !== me).slice(0, 3)] });
    for (const q of [['fail', 'success'], ['success', 'fail']] as Q[][]) {
      for (const [me, th] of [['P3', ['P2', 'P7']], ['P3', ['P1', 'P8']], ['P1', ['P4', 'P9']]] as [string, [string, string]][]) {
        const o = obsQ(q, me, th);
        for (const tun of [T(), DEFAULT_AGENT_TUNING]) {
          expect(percivalFlowLeadApplies(tun, o)).toBe(true);
          const p = percivalFlowPick(tun, o)!;
          expect(p.worlds.onlyWin).toBe(false);
          expect(p.worlds.keyRound).toBe(false);
          expect(p.worlds.cell).toBeNull();
          expect(p.team).toHaveLength(4);
          expect(p.team).toContain(me);
          expect(p.team.includes(th[0]) && p.team.includes(th[1]), `${q.join()} ${me} ${th.join()}`).toBe(false);
          expect(teamOf(percivalFlowLeadTeam(tun, o, START4(me)))).toEqual(sorted(p.team));
        }
        // 位元 1 關掉：第 3 局不走，原本的隊照舊。
        expect(percivalFlowLeadTeam(OFF, o, START4(me))).toEqual(START4(me));
      }
    }
  });
});

describe('C6 at R4 (two fails needed; #610): a bite does not count, only「too dirty in the public view」', () => {
  it('no team is blocked for biting; the floor still blocks; the pick is a team the gate lets through', () => {
    let biteShapedOpen = 0;
    let floorBlocked = 0;
    let biteShapedPicks = 0;
    for (const [me, th] of [
      ['P3', ['P1', 'P8']], ['P1', ['P8', 'P10']], ['P4', ['P2', 'P8']], ['P10', ['P4', 'P6']], ['P9', ['P3', 'P4']], ['P5', ['P3', 'P7']],
    ] as [string, [string, string]][]) {
      const o = obsQ(BRB, me, th);
      const others = IDS.filter((id) => id !== me);
      const pool: string[][] = [];
      const walk = (start: number, cur: string[]): void => {
        if (cur.length === 4) { pool.push([me, ...cur]); return; }
        for (let i = start; i < others.length; i++) walk(i + 1, [...cur, others[i]]);
      };
      walk(0, []);
      const view = publicLoyalView(T(), o, 2)!;
      const gate = loyalViewGate(view, o, 2, pool);
      // 同一份公開視角、當成一張失敗就失敗的局來看：拿走失敗隊的人、留下的人剛好放得下所有失敗 = 鐵咬。
      const oneFail = loyalViewGate(publicLoyalView(T(), o, 1)!, o, 1, pool);
      for (const team of pool) {
        const b = gate(team);
        // 要兩張失敗才失敗的局：帶一個可能的紅也還過得了，不算鐵咬。
        expect(b?.bites ?? []).toEqual([]);
        if (b) { expect(b.floor).toBe(true); floorBlocked += 1; } else if ((oneFail(team)?.bites.length ?? 0) > 0) biteShapedOpen += 1;
      }
      const p = percivalFlowPick(T(), o)!;
      expect(p.worlds.cell).toBe('blueMatch4');
      expect(gate(p.team)).toBeNull();
      if ((oneFail(p.team)?.bites.length ?? 0) > 0) biteShapedPicks += 1;
    }
    // 第 1～3 局會算鐵咬的隊形這裡放行；「公開視角太髒」那條照樣擋。
    expect(biteShapedOpen).toBeGreaterThan(0);
    expect(floorBlocked).toBeGreaterThan(0);
    // `percivalFlowPick` 用的也是「要兩張」的閘門：有幾個位置真的挑出這種隊形；照一張就失敗的算法，那一隊會被擋掉
    // （派西自己第 4 局走不到這道門：2:1 提早返回、1:2 不看公開看法；線上用到的是梅林的地基）。
    expect(biteShapedPicks).toBeGreaterThan(0);
  });
});

describe('R5 (2:2): two worlds as in R2 — task and hiding both decide (wiki-207 三)', () => {
  it('not only-win; the pick never holds both thumbs', () => {
    const o = obsQ(['fail', 'success', 'fail', 'success'], 'P3', ['P2', 'P7']);
    const p = percivalFlowPick(T(), o)!;
    expect(p.worlds.onlyWin).toBe(false);
    expect(p.worlds.cell).toBeNull();
    expect(p.team.includes('P2') && p.team.includes('P7')).toBe(false);
    expect(teamOf(percivalFlowLeadTeam(T(), o, START('P3')))).toEqual(sorted(p.team));
  });
});

describe('#602：第 3 局的說明文字（關鍵局同分、強制局、只剩一個世界、內部標籤）', () => {
  it('紅方兩勝的第 3 局（關鍵局）：分數不乘被派過的人和湖，同分時不寫「沒有比最乾淨的隊乾淨，但……」', () => {
    const o = obsQ(['fail', 'fail'], 'P3', ['P2', 'P7']);
    const p = percivalFlowPick(T(), o)!;
    expect(p.worlds.keyRound).toBe(true);
    const mine = p.scoreOf(p.team)!;
    expect(mine).not.toBeNull();
    // 同一格（差在浮點誤差）裡照原始值比較高的另一隊當 `bestWhole`：挑的這隊還是照讀法最好的那一格。
    const rival = IDS.filter((id) => !p.team.includes(id)).slice(0, p.team.length);
    const tied = { ...p, bestWhole: { ...p.bestWhole, team: rival, whole: mine.whole + 1e-13 } };
    const txt = percivalFlowPlain(o, tied).plain;
    expect(txt).toContain('照讀法這隊最乾淨');
    expect(txt).not.toContain('沒有比最乾淨的隊');
    expect(txt).not.toContain('被偏藍的隊長派過');
  });

  it('第 3 局 1:1：挑得出隊、說明照兩個世界寫，不講機率', () => {
    for (const q of [['fail', 'success'], ['success', 'fail']] as Q[][]) for (const thumbs of [['P2', 'P7'], ['P1', 'P8'], ['P4', 'P9']] as [string, string][]) {
      const o = obsQ(q, 'P3', thumbs);
      const p = percivalFlowPick(T(), o)!;
      expect(p).not.toBeNull();
      expect(p.team).toHaveLength(4);
      expect(p.team).toContain('P3');
      expect(p.worlds.keyRound).toBe(false);
      const t = percivalFlowPlain(o, p);
      expect(t.plain).toContain('兩個世界');
      expect(t.plain).not.toMatch(PROB_WORDS);
      expect(t.plain).not.toContain('兩根同色');
    }
  });

  it('第 3 局 1:1 的強制局（3-5）帶拇指時：只說「強制局不分世界、不偏信」，不寫「兩根同色」、不寫「偏壞的是沒有人」', () => {
    for (const [thumbs, sent] of [[['P1', 'P8'], '8家'], [['P4', 'P9'], '9家']] as [[string, string], string][]) {
      const o = obsQ(['fail', 'success'], 'P3', thumbs, { failCount: 4 });
      const p = percivalFlowPick(T(READ0), o)!;
      expect(p.worlds.forced).toBe(true);
      expect(p.kind).toBe('polarB');
      const t = percivalFlowPlain(o, p);
      expect(t.plain).toContain(`強制局只看開不開藍：這隊帶了拇指${sent}（強制局不分世界、不偏信）`);
      expect(t.plain).not.toContain('沒有人');
      for (const txt of [t.plain, t.rule]) {
        expect(txt).not.toContain('兩根同色');
        expect(txt).not.toMatch(PROB_WORDS);
      }
    }
  });

  it('關鍵局的內部標籤（rule）也不寫「機率」', () => {
    for (const over of [{}, { failCount: 4 }] as Partial<PlayerObservation>[]) {
      const o = obsQ(['fail', 'fail'], 'P3', ['P1', 'P8'], over);
      const p = percivalFlowPick(T(), o)!;
      const t = percivalFlowPlain(o, p);
      expect(t.rule).not.toContain('機率');
      expect(t.plain).not.toMatch(PROB_WORDS);
    }
  });

  it('只剩一個世界、只看開不開藍時：帶的是已經分出來的莫甘娜那根，不寫成「梅林也上」', () => {
    const o = obsQ(['fail', 'fail'], 'P3', ['P2', 'P7']);
    const p = percivalFlowPick(T(), o)!;
    const [A, B] = p.worlds.thumbs;
    const seat = (id: string): string => `${id.slice(1) === '10' ? '0' : id.slice(1)}家`;
    // 只剩 B 是梅林的世界（A 已經分出來是莫甘娜）。
    const single = { ...p, worlds: { ...p.worlds, alive: [false, true] as [boolean, boolean], onlyWin: true }, committed: null, avoidedFor: null, explainedFor: null, robustFor: null };
    const withA = ['P3', A, ...IDS.filter((id) => id !== 'P3' && id !== A && id !== B)].slice(0, p.team.length);
    const withB = ['P3', B, ...IDS.filter((id) => id !== 'P3' && id !== A && id !== B)].slice(0, p.team.length);
    const morgana = percivalFlowPlain(o, { ...single, kind: 'polarA', team: withA }).plain;
    expect(morgana).toContain(`這隊帶了已經分出來是莫甘娜的${seat(A)}`);
    expect(morgana).not.toContain(`梅林${seat(A)}也上`);
    expect(percivalFlowPlain(o, { ...single, kind: 'polarB', team: withB }).plain).toContain(`梅林${seat(B)}也上`);
  });
});
