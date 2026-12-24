/**
 * 第 85 回合（藍方提議・第 1 局隊伍的錨定）：玩家回報「0家三加一 任務失敗後 所有人還是會直接無腦繼續第一局三加一」——`r1Split85`（預設關）。
 * 局面用情境題庫的寫法（`scenarioSuite.ts`）：一行一次派票（隊上的座位＋異常票 `X+`），一行 `o`／`x` 是任務牌；`roles` = 刺／娜／德／奧／派／梅 的座位。
 */
import { describe, expect, it } from 'vitest';
import type { AgentTuning } from './AgentTuning';
import { AGENT_TUNING_KEYS, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag } from './AgentTuning';
import { failTest85Applies, failTest85Team, failTestTeam85, r1Split85Applies, r1Split85Team, r1SplitBar85, r1SplitCore85, round85Stats } from './Round85';
import { goodCleanVoteReject } from './GoodCleanVote';
import { overridesForTable, tuningForOpponent } from './humanProfile';
import type { PlayerObservation } from './types';
import { bayesOptionsOf, bayesTeamClean } from './belief/BayesBelief';
import { answerScenario, buildScenario, observationOf, runScenario, type ScenarioFile, type ScenarioFixture } from './scenarios/scenarioSuite';
import * as fs from 'fs';
import * as path from 'path';
import { seatId } from './benchmark/replayObservation';

// 2026-12-11: loyalFlowView (later default) off — these cases were recorded on the posterior before it.
const T = (over: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, loyalFlowView: 0, ...over });
// 紅：5 刺客、7 莫甘娜、8 莫德雷德、0 奧伯倫；9 派西、6 梅林；1–4 忠臣。
const ROLES = '578096';
const fx = (record: string[]): ScenarioFixture => ({ id: 'r85', cls: 'r85', title: '', source: '', roles: ROLES, record, ask: { kind: 'team' }, expect: [] });
// 第 1 局 123 成功；第 2 局 1235（第 1 局的隊＋5）一張失敗；第 3 局第 1 次是 3 家（在第 1 局的隊上），第 2 次是 4 家（不在）。
const R3_LEAD3 = ['123 456+', 'ooo', '1235 46+', 'ooox'];
const R3_LEAD4 = [...R3_LEAD3, '3456'];
const ids = (s: string): string[] => [...s].map((c) => seatId(c === '0' ? 10 : Number(c)));

describe('round 85 flags', () => {
  it('exist, default off everywhere, parse and describe', () => {
    for (const k of ['r1Split85', 'r1Split85Scope', 'failTest85', 'failTest85Scope'] as const) {
      expect(AGENT_TUNING_KEYS).toContain(k);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
      expect(DEFAULT_AGENT_TUNING[k]).toBe(0);
      for (const type of ['ai', 'weakHuman', 'avgHuman', 'strongHuman'] as const) expect(tuningForOpponent(type, DEFAULT_AGENT_TUNING)[k]).toBe(0);
    }
    expect(parseTuningFlag('r1Split85')).toEqual({ r1Split85: 0.9 });
    expect(parseTuningFlag('r1Split85=0.5')).toEqual({ r1Split85: 0.5 });
    expect(parseTuningFlag('r1Split85Scope=15')).toEqual({ r1Split85Scope: 15 });
    expect(() => parseTuningFlag('r1Split85=1.5')).toThrow();
    expect(() => parseTuningFlag('r1Split85Scope=16')).toThrow();
    expect(describeAgentTuning(T({ r1Split85: 0.9 }))).toContain('r1Split85=0.9');
    expect(describeAgentTuning(T())).not.toContain('r1Split85');
    expect(parseTuningFlag('failTest85')).toEqual({ failTest85: 0.9 });
    expect(parseTuningFlag('failTest85Scope=1')).toEqual({ failTest85Scope: 1 });
    expect(() => parseTuningFlag('failTest85Scope=2')).toThrow();
    expect(describeAgentTuning(T({ failTest85: 0.5 }))).toContain('failTest85=0.5');
  });
});

describe('round 85 spot', () => {
  it('R1 success (no fail card) + the previous mission held the whole R1 team and showed a fail card → the R1 team', () => {
    const o = observationOf(buildScenario(fx(R3_LEAD4)));
    expect([...r1SplitCore85(o)!].sort()).toEqual(ids('123').sort());
    // R2 itself, an R1 fail, a previous mission without the whole R1 team, or a clean previous mission: not the spot
    expect(r1SplitCore85(observationOf(buildScenario(fx(['123 456+', 'ooo']))))).toBeNull();
    expect(r1SplitCore85(observationOf(buildScenario(fx(['125 346+', 'oox', '1253 46+', 'ooox']))))).toBeNull();
    expect(r1SplitCore85(observationOf(buildScenario(fx(['123 456+', 'ooo', '1245 36+', 'ooox']))))).toBeNull();
    expect(r1SplitCore85(observationOf(buildScenario(fx(['123 456+', 'ooo', '1235 46+', 'oooo']))))).toBeNull();
    // bit 2: an earlier failed mission (not only the previous one)
    const r4 = ['123 456+', 'ooo', '1235 46+', 'ooox', '3469 12+', 'oooo'];
    expect(r1SplitCore85(observationOf(buildScenario(fx(r4))))).toBeNull();
    expect(r1SplitCore85(observationOf(buildScenario(fx(r4))), 2)).not.toBeNull();
  });

  it('applies to a loyal / Percival leader only (Merlin with bit 1), only when on', () => {
    const o = observationOf(buildScenario(fx(R3_LEAD4)));
    expect(o.myRole).toBe('loyal');
    expect(r1Split85Applies(T(), o)).toBe(false);
    expect(r1Split85Applies(T({ r1Split85: 0.9 }), o)).toBe(true);
    // seat 6 (Merlin) leads the 4th proposal of R3
    const m = observationOf(buildScenario(fx([...R3_LEAD4, '4567', '5678'])));
    expect(m.myRole).toBe('merlin');
    expect(r1Split85Applies(T({ r1Split85: 0.9 }), m)).toBe(false);
    expect(r1Split85Applies(T({ r1Split85: 0.9, r1Split85Scope: 1 }), m)).toBe(true);
    // a red seat (7, Morgana) never
    const red = observationOf(buildScenario(fx([...R3_LEAD4, '4567', '5678', '6789'])));
    expect(red.myTeam).toBe('evil');
    expect(r1Split85Applies(T({ r1Split85: 0.9 }), red)).toBe(false);
  });
});

describe('round 85 pick', () => {
  it('replaces the R1 team + 1 by the cleanest self-inclusive team without the whole R1 team, within λ', () => {
    const o = observationOf(buildScenario(fx(R3_LEAD4)));
    const team = ids('1234');
    // The leader's own vote rules (`goodCleanVote` 0.3: P(clean) under 0.3 → reject) refuse every alternative on this record — the alternatives are
    // all dirtier than waiting for the next leader — so the switch keeps the R1 team + 1 (an alternative must pass the leader's own vote).
    expect(r1Split85Team(T({ r1Split85: 0.01 }), o, team)).toBeNull();
    const tun = T({ r1Split85: 0.01, goodCleanVote: 0 });
    const alt = r1Split85Team(tun, o, team)!;
    expect(alt).not.toBeNull();
    expect(alt).toContain(o.myPlayerId);
    expect(alt).toHaveLength(4);
    expect(ids('123').every((id) => alt.includes(id))).toBe(false);
    const opts = bayesOptionsOf(tun);
    const pAlt = bayesTeamClean(o, alt, opts)!;
    // it is the cleanest such team
    expect(pAlt).toBeGreaterThan(0);
    // λ = 1: the R1 team + self is cleaner here (each R1 member stays cleaner than an outsider), so it is kept
    const before = round85Stats.keptMath;
    expect(r1Split85Team(T({ r1Split85: 1, goodCleanVote: 0 }), o, team)).toBeNull();
    expect(round85Stats.keptMath).toBe(before + 1);
    expect(pAlt).toBeLessThan(bayesTeamClean(o, team, opts)!);
    // a team that does not hold the whole R1 team, the switch off, or a gate that refuses every alternative: unchanged
    expect(r1Split85Team(tun, o, ids('1246'))).toBeNull();
    expect(r1Split85Team(T(), o, team)).toBeNull();
    expect(r1Split85Team(tun, o, team, () => false)).toBeNull();
  });

  it('off: the agent answers exactly as the default (toggle-off identity on the reported spot)', () => {
    for (const rec of [R3_LEAD3, R3_LEAD4]) {
      const b = buildScenario(fx(rec));
      for (const seed of ['', 'a', 'b']) {
        expect(answerScenario(b, T({ r1Split85: 0 }), seed).team).toEqual(answerScenario(b, T(), seed).team);
      }
    }
  });
});

describe('round 85 scope bit 8 (#623): no split passes the leader\'s clean-vote cutoff → measured against the whole R1 team', () => {
  const P = (r1Split85Scope: number): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }), r1Split85Scope });
  // 第 1 局 t 成功、第 2 局 t＋x 一張失敗（都是第 5 次強制出隊），第 3 局 1 家（忠臣）當隊長。
  const lead = (t: string, x: string): PlayerObservation => observationOf(buildScenario(fx(['128', '234', '345', '456', t, 'ooo',
    ...['6', '7', '8', '9', '0'].filter((y) => y !== x).map((y) => `${t}${y}`), `${t}${x}`, 'ooox'])));
  const vote = (o: PlayerObservation, team: string[], leader = o.myPlayerId): PlayerObservation => ({ ...o, gamePhase: 'team_vote', proposedTeam: team, currentLeader: leader }) as PlayerObservation;
  // 2026-12-24 `evidenceOnce`（#678）之後 234＋7 的拆法過得了絕對門檻，換成 235＋0；`leaderReads` 之後 345＋6 最乾淨的拆法是 1450。
  const CASES = [['235', '0', '1345'], ['234', '8', '1345'], ['345', '6', '1450']] as const;

  it('the leader sends the cleanest split, and his own vote rule accepts it (not only the leader override); the same team from another leader still meets the absolute cutoff', () => {
    for (const [t, x, split] of CASES) {
      const o = lead(t, x);
      expect({ t, x, abs: r1Split85Team(P(2), o, ids(`1${t}`)) }).toEqual({ t, x, abs: null });
      expect({ t, x, rel: [...(r1Split85Team(P(10), o, ids(`1${t}`)) ?? [])].sort() }).toEqual({ t, x, rel: ids(split).sort() });
      // 不是一律拆：拆開的隊不到 λ 倍乾淨（這三種約 0.6 倍）就還是派原本那一隊
      expect({ t, x, strict: r1Split85Team({ ...P(10), r1Split85: 0.7 }, o, ids(`1${t}`)) }).toEqual({ t, x, strict: null });
      const rejects = [goodCleanVoteReject(P(2), vote(o, ids(split))), goodCleanVoteReject(P(10), vote(o, ids(split))), goodCleanVoteReject(P(10), vote(o, ids(split), seatId(2)))];
      expect({ t, x, rejects }).toEqual({ t, x, rejects: [true, false, true] });
    }
  }, 60_000);

  it('the bar is λ × the whole R1 team and only there: off without the bit, for a leader who sat on the R1 team, for the whole team, from round 4 on, for a team he voted against this round, and unless the cutoff takes the whole team and no split', () => {
    const o = lead('234', '7');
    const split = ids('1345');
    const kept = bayesTeamClean(o, ids('1234'), bayesOptionsOf(P(10)))!;
    expect(r1SplitBar85(P(10), o, split, 0.29)).toBeCloseTo(0.5 * kept, 12);
    expect(r1SplitBar85(P(2), o, split, 0.29)).toBe(Infinity);
    // 自己坐過第 1 局那一隊（135＋7）：照派是有理由的，還是絕對門檻
    const sat = lead('135', '7');
    for (const team of ['1234', '1345', '1678']) expect(r1SplitBar85(P(10), sat, ids(team), 0.29)).toBe(Infinity);
    expect(r1Split85Team(P(10), sat, ids('1235'))).toEqual(r1Split85Team(P(2), sat, ids('1235')));
    expect(r1SplitBar85(P(10), o, ids('1234'), 0.29)).toBe(Infinity);
    expect(r1SplitBar85(P(10), { ...o, currentRound: 4 }, split, 0.29)).toBe(Infinity);
    const blacked = { round: 3, attempt: 1, leader: seatId(2), team: split, approved: false, votes: { [o.myPlayerId]: false } } as unknown as PlayerObservation['voteHistory'][number];
    expect(r1SplitBar85(P(10), { ...o, voteHistory: [...o.voteHistory, blacked] }, split, 0.29)).toBe(Infinity);
    // 整隊自己也過不了門檻（例如第 2 局兩張失敗，第 1 局的隊一定有紅）→ 本來就不會整隊照派，不用這把尺
    expect(r1SplitBar85(P(10), o, split, kept + 0.01)).toBe(Infinity);
    // 235＋0：有拆開的隊過得了 0.26（照派只算一份以後，最乾淨的拆法 1345 是 0.27）→ 比較髒的拆法不會因為這把尺過關
    for (const team of ['1234', '1456', '1678']) expect(r1SplitBar85(P(10), lead('235', '0'), ids(team), 0.26)).toBe(Infinity);
  }, 60_000);
});

describe('round 85 scenario cases (fixtures.json, cls r85)', () => {
  // Not `hard` (only A0 / A1 / the owner's written rulings may be). The reported spot (R1 + X failed) is answered by the default and every
  // human table; the owner's 11/26 rule (a non-tail loyal / Percival tests part of the team that just failed) needs `failTest85` on —
  // the default 2 家 in R85-fail-r1-loyal-on sends 2346 (none of 1 / 5).
  const file = JSON.parse(fs.readFileSync(path.join(__dirname, 'scenarios', 'fixtures.json'), 'utf8')) as ScenarioFile;
  const cases = file.scenarios.filter((x) => x.cls === 'r85');
  const pass = (c: ScenarioFixture, tun: AgentTuning) => runScenario(c, buildScenario(c), tun, ['', 'a', 'b']);
  it('seven cases; the default misses only the owner-rule case with the leader on the failed team', () => {
    expect(cases).toHaveLength(7);
    // 題庫走房間裡的騎士那條路以後（#678），真人桌的區間判斷法派 2357（帶 5）：這一題過了。
    const human: string[] = ['weakHuman', 'avgHuman', 'strongHuman'];
    for (const type of ['ai', 'weakHuman', 'avgHuman', 'strongHuman'] as const) {
      for (const c of cases) {
        const r = pass(c, tuningForOpponent(type, DEFAULT_AGENT_TUNING));
        expect({ id: c.id, type, pass: r.pass }).toEqual({ id: c.id, type, pass: c.id === 'R85-fail-r1-loyal-on' && !human.includes(type) ? 0 : 1 });
      }
    }
  }, 120_000);
  it('with r1Split85 and failTest85 on (λ 0.01) every case passes on the default and the average human table', () => {
    for (const type of ['ai', 'avgHuman'] as const) {
      const tun = tuningForOpponent(type, { ...DEFAULT_AGENT_TUNING, r1Split85: 0.01, failTest85: 0.01 });
      for (const c of cases) expect({ id: c.id, type, why: pass(c, tun).why }).toEqual({ id: c.id, type, why: [] });
    }
  }, 120_000);
});

describe('round 85 failTest85 (site owner 11/26「模擬瓦的非尾派忠臣/派西維爾也應該要找前一局開紅的」)', () => {
  // 第 1 局 125 一張失敗（5 家刺客）；第 2 局第 1 次是 2 家忠臣（在失敗那一隊上），第 2 次是 3 家忠臣（不在）。
  const R2_LEAD2 = ['125 346+', 'oox'];
  const R2_LEAD3 = [...R2_LEAD2, '2346'];
  it('spot: R2+ after a failed mission, non-tail only', () => {
    expect([...failTestTeam85(observationOf(buildScenario(fx(R2_LEAD3))))!].sort()).toEqual(ids('125').sort());
    expect(failTestTeam85(observationOf(buildScenario(fx(['125 346+', 'ooo']))))).toBeNull();
    // the fifth (tail) proposal is not in scope
    const tail = observationOf(buildScenario(fx([...R2_LEAD2, '2346', '3456', '4567', '5678'])));
    expect(tail.failCount).toBe(4);
    expect(failTestTeam85(tail)).toBeNull();
    const o = observationOf(buildScenario(fx(R2_LEAD3)));
    expect(failTest85Applies(T(), o)).toBe(false);
    expect(failTest85Applies(T({ failTest85: 0.9 }), o)).toBe(true);
  });

  it('a team holding none of the failed team gets the cleanest team testing part of it; a team already holding one is kept', () => {
    for (const rec of [R2_LEAD2, R2_LEAD3]) {
      const o = observationOf(buildScenario(fx(rec)));
      const failed = ids('125').filter((id) => id !== o.myPlayerId);
      const none = [o.myPlayerId, ...ids('34680').filter((id) => id !== o.myPlayerId)].slice(0, 4);
      expect(none.some((id) => failed.includes(id))).toBe(false);
      const alt = failTest85Team(T({ failTest85: 0.01 }), o, none)!;
      expect(alt).not.toBeNull();
      expect(alt).toContain(o.myPlayerId);
      const k = alt.filter((id) => failed.includes(id)).length;
      expect(k).toBeGreaterThanOrEqual(1);
      expect(k).toBeLessThan(failed.length);
      expect(failTest85Team(T({ failTest85: 0.01 }), o, [o.myPlayerId, failed[0], ...none.slice(1, 3)])).toBeNull();
      expect(failTest85Team(T(), o, none)).toBeNull();
    }
  });

  it('模擬瓦 reads the live bot on the average human table, so a switch in the default or the human reading reaches it', async () => {
    const { defaultBot, SIM_OPPONENT } = await import('../bots/simulation/aiRead');
    expect(SIM_OPPONENT).toBe('avgHuman');
    expect(defaultBot).toBeTypeOf('function');
    const t = tuningForOpponent('avgHuman', { ...DEFAULT_AGENT_TUNING, failTest85: 0.5, r1Split85: 0.5 });
    expect(t.failTest85).toBe(0.5);
    expect(t.r1Split85).toBe(0.5);
  });
});

describe('round 85 模擬瓦 reveal (site owner 11/26「模擬瓦的非尾派忠臣/派西維爾也應該要找前一局開紅的」): failTest85 only on the reveal', () => {
  // 第 1 局 125 一張失敗（5 家刺客）；第 2 局第 1 次是 2 家忠臣（在失敗那一隊上）。機器人以前派 2346（1、5 家都沒帶）；
  // 2026-12-11 起預設的 loyalFlowView 把外白失敗隊的 3、4、6 讀成衝失敗（pushedFail），改派 2789（1、5、3、4、6 都沒帶）。
  const built = buildScenario(fx(['125 346+', 'oox']));
  const { names: _names, ...game } = built.game;
  void _names;
  const point = built.point as { kind: 'team_select'; proposal: number };

  it('the reveal path layers failTest85 = 0.01; real games, human tables and the plain sim bot keep it off', async () => {
    const { SIM_REVEAL_OVERRIDES, defaultBot } = await import('../bots/simulation/aiRead');
    expect(SIM_REVEAL_OVERRIDES).toEqual({ failTest85: 0.01 });
    expect(DEFAULT_AGENT_TUNING.failTest85).toBe(0);
    for (const type of ['ai', 'weakHuman', 'avgHuman', 'strongHuman'] as const) expect(tuningForOpponent(type, DEFAULT_AGENT_TUNING).failTest85).toBe(0);
    // Threads 百科AI 作答與刺殺題用的 defaultBot（沒有疊）照舊；疊了就是一般真人桌＋failTest85
    expect(defaultBot(game, built.seat).tuning.failTest85).toBe(0);
    const revealed = defaultBot(game, built.seat, SIM_REVEAL_OVERRIDES).tuning;
    expect(revealed).toEqual({ ...tuningForOpponent('avgHuman', DEFAULT_AGENT_TUNING), failTest85: 0.01 });
  });

  it('「百科AI 會派的組合」 and /區間 now test part of the failed team; the plain bot sends 2357 (the interval method, on the room path since #678)', async () => {
    const { aiPickOnce, aiReading, defaultBot, decisionObservation } = await import('../bots/simulation/aiRead');
    const { withSeededRandom } = await import('./benchmark/agreement');
    const plain = withSeededRandom(`${game.id}|${built.seat}|team-${point.proposal}`, () => defaultBot(game, built.seat).agent.act(decisionObservation(game, built.seat, point)));
    expect(plain.type === 'team_select' ? plain.teamIds.map((id) => Number(id.replace(/\D/g, ''))).sort((a, b) => a - b) : []).toEqual([2, 3, 5, 7]);
    for (const k of [0, 1, 2]) {
      const pick = aiPickOnce(game, built.seat, point, k)!;
      expect(pick).toContain(2);
      expect(pick.some((s) => s === 1 || s === 5)).toBe(true);
    }
    // /區間 的「百科AI 會派」= /公布 的第 0 次樣本（同一個種子、同一個疊法）
    expect(aiReading(game, built.seat, point.proposal).teams[0].seats).toEqual(aiPickOnce(game, built.seat, point, 0));
  }, 120_000);
});
