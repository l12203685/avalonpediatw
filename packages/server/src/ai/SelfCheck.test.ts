/**
 * 派隊送出前坐到外面再看一次（`selfCheck`，SelfCheck.ts；#678）：只在差不多穩的隊裡換。
 * 局面是百科影片、真人牌譜的例子（只有座位；0 = 10 號位），走騎士在房間裡的整條路徑，三張桌都跑。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { bayesOptionsOf, bayesRedShare } from './belief/BayesBelief';
import { withSeededRandom } from './benchmark/agreement';
import { buildReplayObservation, seatId } from './benchmark/replayObservation';
import { explainSnapshot, replayRule } from './explain';
import { plainSelfCheck } from './explainPlain';
import { HeuristicAgent } from './HeuristicAgent';
import { isGoodReuseExact } from './GoodReuseExact';
import { teamsWithMe } from './LoyalInterval';
import { safeChance } from './R4MatchPoint';
import { answerScenario, observationOf } from './scenarios/scenarioSuite';
import { digits, ids, NAMES, ON_TEAM, randomSpot, renamed, renameId, rng, spot, TABLES, type BuiltScenario } from './scenarios/testSpots';
import { nearlyEqual, nearRatio, recordView, relationTo, seatReasons, selfCheckSwap, selfCheckTeam, type SelfCheckKey } from './SelfCheck';
import { provenBlue, roundStake, teamFloorSwap } from './TeamFloor';
import type { AgentAction, PlayerObservation } from './types';

const SLOW = 180_000;
const sent = (b: BuiltScenario, table: string, over: Partial<AgentTuning> = {}): string => digits(answerScenario(b, { ...TABLES[table], ...over }, '').team!);
/** 三個位元都開（預設只開 2、4；位元 1 量過變差，關著，但要能照規則算）。 */
const ALL = { selfCheck: 7 } as const;
const same = (a: readonly string[], b: readonly string[]): boolean => [...a].sort().join() === [...b].sort().join();

const A8 = { roles: '849572', record: '148 4-, 270, 230, 234, 590, oox', seat: '6' };
const G4A08 = { roles: '289143', record: '147, 238, 369, 148, 570, ooo', seat: '6' };

describe('百科與牌譜的局面', () => {
  it('G4A-08：570 剛開藍，忠臣 6 照派 5670 或有理由地換一個人都可以，不會把 5、7、0 都丟掉', () => {
    const b = spot(G4A08.roles, G4A08.record, G4A08.seat);
    for (const t of NAMES) for (const on of [{}, ALL]) expect([...sent(b, t, on)].filter((c) => '570'.includes(c)).length, t).toBeGreaterThanOrEqual(2);
  }, SLOW);

  it('站長的題：派西 5 家（拇指 2、9）的 1-5 照派 579', () => {
    const p = spot('324059', '137, 249, 359, 479', '5');
    for (const t of NAMES) for (const on of [{}, ALL]) expect(sent(p, t, on), t).toBe('579');
  }, SLOW);

  it('T47a：345、3450 都過了，一般的 3-1 照派 3450（站長 11/03）', () => {
    const b = spot('672984', '147, 258, 369, 470, 345, ooo, 3456, 3457, 3458, 3459, 3450, oooo, 0>4 o', '1');
    for (const t of NAMES) for (const on of [{}, ALL]) expect(sent(b, t, on), t).toBe('3450');
  }, SLOW);

  it('VB2：578 開藍，忠臣 6 照派 5678', () => {
    const b = spot('390247', '136, 246, 360, 490, 578, ooo', '6');
    for (const t of NAMES) for (const on of [{}, ALL]) expect(sent(b, t, on), t).toBe('5678');
  }, SLOW);

  it('N284-35：自己在隊上反對過 2567，輪到自己的強制局不再派它', () => {
    const b = spot('340862', '467 1+, 250, 234, 246, 567, ooo, 2567 57- 89+, 5670 5-, 2567 7- 89+, 2567 7- 89+, 5670, ooox, 0>5 x, 1267, 2567 5- 9+, 3468 8-, 3458 8-', '5');
    for (const t of NAMES) expect(sent(b, t), t).not.toBe('2567');
    const s = selfCheckSwap(TABLES.bot, observationOf(b), ids('2567'));
    expect(s === null || s.key === 'ownNo').toBe(true);
  }, SLOW);
});

describe('公開理由', () => {
  const obs = observationOf(spot(A8.roles, '147, 247, 369', '4'));
  const reason = seatReasons(obs, (id) => (ids('123').includes(id) ? 0.2 : 0.6), 4 / 9);
  it('照抄別人的隊不是新的理由，照抄的人也不因此算支持過誰', () => {
    // 2 家的 247 照抄 1 家的 147（除了自己以外都在上面）：4、7 是 1 家帶的；2 家自己沒有人說過好。
    expect(reason(ids('4712'), ids('7')[0])).toEqual({ kind: 'carried', by: seatId(1) });
    expect(reason(ids('4712'), ids('2')[0])).toBeNull();
    expect(reason(ids('4756'), ids('5')[0])).toBeNull();
  });
  it('讀起來偏壞的隊長帶過的不算；兩位不偏壞的隊長各自帶過才算', () => {
    const two = observationOf(spot(A8.roles, '147, 258, 379', '4'));
    expect(seatReasons(two, () => 0.6, 4 / 9)(ids('4712'), ids('7')[0])).toBeNull();
    expect(seatReasons(two, () => 0.5, 4 / 9)(ids('4712'), ids('7')[0])).toEqual({ kind: 'agreed', by: ids('13') });
    // 只有一位、或第二位是照抄的：不算。
    expect(seatReasons(obs, () => 0.5, 4 / 9)(ids('4712'), ids('7')[0])).toBeNull();
  });
  it('怎麼回應上一支隊：全從裡面挑、換一個人、上一位隊長明顯偏壞才可以一個都不留', () => {
    const prev = { team: ids('369'), leader: seatId(3) };
    const low = (): number => 0.3;
    const high = (): number => 0.7;
    expect(relationTo(obs, prev, ids('436'), low)).toBe('extend');
    expect(relationTo(obs, prev, ids('435'), low)).toBe('correct');
    expect(relationTo(obs, prev, ids('458'), low)).toBeNull();
    expect(relationTo(obs, prev, ids('458'), high)).toBe('oppose');
  });
});

/** 原本的隊：這個局面裡亂挑一支差不多穩的（不是只看引擎會派的）。 */
function anyNear(obs: PlayerObservation, tuning: AgentTuning, seed: number): string[] {
  const near = nearlyEqual(obs, tuning, teamsWithMe(tuning, obs, ON_TEAM[obs.currentRound - 1]));
  return near[Math.floor(rng(seed)() * near.length)] ?? [];
}

describe('隨機的合法局面', () => {
  it.each([false, true])('換上的隊一定在差不多穩的範圍裡，不帶一定的紅、不改拇指、不看名字，下限也不會換回去；理由都是真的（派西 = %s）', (percival) => {
    const kinds = new Set<SelfCheckKey>();
    // 派西照世界派到底（#710）以後，這一步比較少有得換：多看一些局面。
    const total = percival ? 210 : 70;
    let states = 0;
    for (let seed = 1; states < total && seed < 9000; seed++) {
      const b = randomSpot(seed * 104729, percival, 1);
      if (!b) continue;
      const obs = observationOf(b);
      const tuning = { ...TABLES[NAMES[states % 3]], ...ALL };
      const from = anyNear(obs, tuning, seed);
      if (from.length === 0) continue;
      states++;
      const s = selfCheckSwap(tuning, obs, from);
      const other = selfCheckSwap(tuning, renamed(obs), from.map(renameId));
      expect(other && [...other.to].sort(), `seed ${seed}`).toEqual(s && s.to.map(renameId).sort());
      if (!s) continue;
      kinds.add(s.key);
      const { need } = roundStake(obs);
      const opts = bayesOptionsOf(tuning);
      const red = bayesRedShare(recordView(obs), opts);
      const p = (t: readonly string[]): number => safeChance(recordView(obs), t, need, opts) ?? 0;
      const thumbs = obs.knownWizards ?? [];
      const rejected = need === 1 && obs.failCount < 4 ? (obs.voteHistory ?? []).filter((v) => v.round === obs.currentRound).map((v) => v.team) : [];
      const open = teamsWithMe(tuning, obs, from.length).filter((t) => !rejected.some((r) => same(r, t)) && thumbs.every((x) => t.includes(x) === from.includes(x)));
      expect(p(s.to), `seed ${seed}`).toBeGreaterThanOrEqual(nearRatio(obs) * Math.max(...open.map(p)) - 1e-9);
      if (s.key !== 'ownNo') {
        expect(p(s.to), `seed ${seed}`).toBeGreaterThanOrEqual(p(from) - 1e-9);
        expect(s.to.filter((id) => !from.includes(id)).length, `seed ${seed}`).toBe(1);
      }
      const reds = (t: readonly string[]): number => t.reduce((x, id) => x + (id === obs.myPlayerId ? 0 : red.get(id) ?? 0), 0);
      expect(reds(s.to), `seed ${seed}`).toBeLessThanOrEqual(reds(from) + (obs.failCount >= 4 ? 1e-9 : 0.05) + 1e-9);
      expect(new Set(s.to).size).toBe(from.length);
      expect(s.to).toContain(obs.myPlayerId);
      expect(s.to.some((id) => id !== obs.myPlayerId && (red.get(id) ?? 0) > 1 - 1e-9), `seed ${seed}`).toBe(false);
      expect(thumbs.filter((x) => s.to.includes(x))).toEqual(thumbs.filter((x) => from.includes(x)));
      expect(provenBlue(obs, from, opts) || (isGoodReuseExact(tuning, obs, from))).toBe(false);
      // 換好之後下限不會再把它換回原本的隊。
      const after = teamFloorSwap(tuning, obs, s.to);
      expect(after !== null && same(after.to, from) && after.why === 'floor', `seed ${seed}`).toBe(false);
      const plain = plainSelfCheck(obs, s);
      expect(plain).not.toMatch(/機會|機率|幾成|姆指|我|%|％|沒有人|undefined/);
      for (const { id, reason } of s.reasons) {
        if (reason.kind === 'mission') expect(obs.questHistory.some((q) => q.round === reason.round && q.team.includes(id) && q.failCount === 0)).toBe(true);
        if (reason.kind === 'carried') expect(obs.voteHistory.some((v) => v.leader === reason.by && v.leader !== id && v.team.includes(id))).toBe(true);
        if (reason.kind === 'agreed') { expect(reason.by.length).toBeGreaterThan(1); for (const x of reason.by) expect(obs.voteHistory.some((v) => v.leader === x && x !== id && v.team.includes(id))).toBe(true); }
        if (reason.kind === 'lake') expect(obs.lakeHistory!.some((l) => l.targetId === id && l.holderId === reason.by && l.declaredClaim === 'good')).toBe(true);
        if (reason.kind === 'supports') expect(obs.voteHistory.some((v) => (v.leader === id || (!v.team.includes(id) && v.votes[id])) && reason.with.every((x) => v.team.includes(x)))).toBe(true);
      }
      if (s.key === 'reason') for (const id of s.who) expect(obs.questHistory.some((q) => q.failCount === 0 && q.team.includes(id)), `seed ${seed}`).toBe(false);
      if (s.key === 'relation') expect(s.relation, `seed ${seed}`).not.toBeNull();
    }
    expect(states).toBe(total);
    expect(kinds.size, [...kinds].join()).toBeGreaterThanOrEqual(3);
  }, SLOW * 2);
});

describe('不動的', () => {
  it('不是自己當隊長、紅方、梅林、不是 10 人、第 1 局前兩次提議、開關關著', () => {
    const obs = observationOf(spot(A8.roles, A8.record, A8.seat));
    const mine: AgentAction = { type: 'team_select', teamIds: ids('2360') };
    const all = { ...TABLES.human, ...ALL };
    expect(selfCheckTeam(all, obs, mine)).not.toBe(mine);
    for (const o of [{ currentLeader: seatId(1) }, { myRole: 'merlin' as const }, { myRole: 'assassin' as const, myTeam: 'evil' as const, seatTeam: 'evil' as const }, { playerCount: 9 }, { redLoyalView: true }]) {
      expect(selfCheckTeam(all, { ...obs, ...o }, mine)).toBe(mine);
    }
    expect(selfCheckTeam({ ...TABLES.human, selfCheck: 0 }, obs, mine)).toBe(mine);
    const early = observationOf(spot('890651', '147', '2'));
    const three: AgentAction = { type: 'team_select', teamIds: ids('238') };
    expect(selfCheckTeam(all, early, three)).toBe(three);
  }, SLOW);

  it('開關：預設 6、舊制 0', () => {
    expect(DEFAULT_AGENT_TUNING.selfCheck).toBe(6);
    expect(LEGACY_AGENT_TUNING.selfCheck).toBe(0);
    expect(parseTuningFlag('selfCheck=5')).toEqual({ selfCheck: 5 });
    expect(() => parseTuningFlag('selfCheck=8')).toThrow();
    expect(parseTuningFlag('styleNearEqual=0')).toEqual({ styleNearEqual: 0 });
    expect(() => parseTuningFlag('styleNearEqual=8')).toThrow();
  });
});

describe('理由', () => {
  it('這一步換了隊時，回顧重算對得上、說的是這一步', () => {
    let seen = 0;
    const spots = [A8, { roles: '890651', record: '127, 237, 378', seat: '4' }, { roles: '376408', record: '123, 234, 345, 456, 135, ooo, 1356, 1357, 1584, 1359 67+, ooox, 0>2 o', seat: '0' }, { roles: '642315', record: '126, 237, 348, 459, 567, oox, 1268, 1247', seat: '8' }].map((x) => spot(x.roles, x.record, x.seat));
    const more = Array.from({ length: 60 }, (_, i) => randomSpot((i + 1) * 104729, false, 1)).filter((x): x is BuiltScenario => x !== null).slice(0, 16);
    for (const b of [...spots, ...more]) {
      const obs = observationOf(b);
      for (const t of NAMES) {
        // 開、關用同一次抽籤比（練習房有的隊是抽的）。
        const play = (over: Partial<AgentTuning>) => {
          const agent = new HeuristicAgent(seatId(b.seat), undefined, undefined, { ...TABLES[t], ...over });
          agent.onGameStart(buildReplayObservation(b.game, b.seat, { kind: 'team_select', proposal: 0 }));
          return { agent, real: withSeededRandom('explain', () => agent.act(obs)) };
        };
        const off = play({ selfCheck: 0 }).real;
        const { agent, real } = play(ALL);
        if (off.type !== 'team_select' || real.type !== 'team_select' || same(off.teamIds, real.teamIds)) continue;
        // 前向推理自己就挑了這一隊：不是這一步換的。
        const first = agent.lastForward?.forward.last?.action;
        if (first?.type === 'team_select' && same(first.teamIds, real.teamIds)) continue;
        seen++;
        const why = replayRule(explainSnapshot(obs, agent)!, agent, real);
        expect(why?.mismatch, `${seatId(b.seat)} ${t}`).toBe(false);
        expect(why?.rule, `${seatId(b.seat)} ${t}`).toContain('selfCheck');
        expect(why?.plain).not.toMatch(/機會|機率|幾成|姆指|我|%|％/);
      }
    }
    expect(seen).toBeGreaterThanOrEqual(4);
  }, SLOW * 2);
});
