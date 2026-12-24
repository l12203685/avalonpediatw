/**
 * 一把尺（`ironRuler`、`ironReadBelief`、`leanVoteR12`；#678）：五格最多四紅、超前未定只在一樣穩時排後面、鐵讀法和後驗同一個方向而且只付一次、
 * 第 1、2 局在隊上只有鐵紅才反對。局面是百科影片和站長的例子（只有座位；0 = 10 號位），走騎士在房間裡的整條路徑。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from '../AgentTuning';
import { HeuristicAgent } from '../HeuristicAgent';
import { seatId } from '../benchmark/replayObservation';
import { withSeededRandom } from '../benchmark/agreement';
import { bayesOptionsOf, bayesRedShare } from '../belief/BayesBelief';
import { exposedActs, ironActs, ironReadLogs, IRON_READ, lakeAct, voteAct } from '../belief/ironReads';
import { seatRedsTogether, beliefViewOf } from '../belief/referencePosterior';
import { replayRule } from '../explain';
import { overridesForTable } from '../humanProfile';
import { merlinSeatLoyalObs } from '../MerlinLoyalBase';
import { answerScenario, buildScenario, observationOf, seatChar, type BuiltScenario, type ScenarioAsk, type ScenarioFixture } from '../scenarios/scenarioSuite';
import type { AgentAction, PlayerObservation } from '../types';
import { classOf, consensusSwapLabel, consensusTeamRB, earlyOnTeamViolates, machineOf, teamViolates, unverifiedOn } from './ConsensusTeam';
import type { MachineState, SeatState } from './SpectrumMachine';

const SLOW = 180_000;
const OFF: Partial<AgentTuning> = { ironRuler: 0, ironReadBelief: 0, leanVoteR12: 0 };
const TABLES: Record<string, AgentTuning> = {
  bot: DEFAULT_AGENT_TUNING,
  human: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman') },
  practice: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) },
};
const NAMES = Object.keys(TABLES);

const spot = (roles: string, record: string, ask: ScenarioAsk): BuiltScenario => buildScenario({
  id: 'ruler', cls: 'ruler', title: '', source: '', roles, record: record.split(',').map((x) => x.trim()).filter(Boolean), ask, expect: [],
} as ScenarioFixture);
const id = (c: string): string => seatId(c === '0' ? 10 : Number(c));
const ids = (team: string): string[] => [...team].map(id);
const sent = (b: BuiltScenario, table = 'bot', over: Partial<AgentTuning> = {}): string => [...answerScenario(b, { ...TABLES[table], ...over }, '').team!].sort((x, y) => x - y).map(seatChar).join('');
const act = (obs: PlayerObservation, tuning: AgentTuning): { agent: HeuristicAgent; action: AgentAction } => withSeededRandom('one-ruler', () => {
  const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning);
  return { agent, action: agent.act(obs) };
});
const teamKey = (a: AgentAction): string => (a.type === 'team_select' ? [...a.teamIds].sort().join() : '');
const ballot = (b: BuiltScenario, tuning: AgentTuning): boolean => {
  const { action } = act(observationOf(b), tuning);
  if (action.type !== 'team_vote') throw new Error('expected a vote');
  return action.vote;
};
const red = (b: BuiltScenario, seat: string, over: Partial<AgentTuning> = {}): number =>
  bayesRedShare(observationOf(b), bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ownView: 0, ownViewKeep: 0, ...over })).get(id(seat))!;
const redsOf = (m: MachineState): string[] => [...m.seats.values()].filter((s) => s.bin === 'ironRed' || s.bin === 'leanRed').map((s) => s.id);

/** 158 兩張失敗之後 7 派 3578（帶兩個紅不到的 58）；強制局輪到 0。 */
const T3B = '123, 234, 345, 456, 158, oxx, 2567, 3578, 2468, 2469';
/** 234 白了失敗的 158；9 又白了一定有紅的 1258（MF1）／沒有紅可指的 2346（MF1c）。 */
const MF1 = '158 234+, oox, 1258 9+';
const MF1C = '158 234+, oox, 2346 9+';
/** 579 兩張失敗、1590 的隊內白說不出是誰，後來 1260 全藍、0 湖 6 好（O6c）。 */
const O6C = '147, 269, 370, 458, 579, oxx, 1246, 2347, 1268, 1590, 1260, oooo, 0>6 o, 1236';
const TEAM = (seat: string): ScenarioAsk => ({ kind: 'team', seat });
const RECORDS: { roles: string; record: string; seat: string }[] = [
  { roles: '518764', record: T3B, seat: '0' },
  { roles: '589412', record: '123, 234, 345, 456, 158, oxx, 2567, 3578, 2468, 2369 14+, oooo, 0>7 o', seat: '0' },
  { roles: '529046', record: MF1, seat: '3' },
  { roles: '529046', record: MF1C, seat: '3' },
  { roles: '574836', record: O6C, seat: '2' },
  { roles: '589402', record: '136, 247, 358, 469, 567, oox, 1236, 2347, 1280, 3469, 1230, oooo, 0>3 o, 1234 50+, ooox, 3>1 o, 12350 6+, oooox, 1>6 o, 12360, 12367, 12367', seat: '6' },
  { roles: '531082', record: '268 1+, 260, 389, 168 47+, 259, oox, 1468, 1470, 2680, 1490, 1470, ooxx, 0>5 o, 1238 2-, 2690 78+, oooo, 5>3 o, 26890 3457+, ooooo, 3>7 x', seat: '4' },
  { roles: '690417', record: '160, 123, 245 3+, 458 3+, 125, ooo, 1256, 1258 7+, 1258 7+, 1259, 2340, ooox, 0>3 x, 1257, 1258, 1360 3-, 2478 27-', seat: '5' },
  { roles: '458706', record: '147, 260, 356, 479, 590, oox, 5690, 5790 6+, 5890, 3590, 4590, oooo, 0>2 o', seat: '1' },
];

describe('開關', () => {
  it('預設 11、5、0；舊表都是 0；鐵讀法沒有位元 2', () => {
    expect([DEFAULT_AGENT_TUNING.ironRuler, DEFAULT_AGENT_TUNING.ironReadBelief, DEFAULT_AGENT_TUNING.leanVoteR12]).toEqual([11, 5, 0]);
    expect([LEGACY_AGENT_TUNING.ironRuler, LEGACY_AGENT_TUNING.ironReadBelief, LEGACY_AGENT_TUNING.leanVoteR12]).toEqual([0, 0, 0]);
    expect(parseTuningFlag('ironRuler')).toEqual({ ironRuler: 11 });
    expect(parseTuningFlag('ironReadBelief')).toEqual({ ironReadBelief: 5 });
    expect(parseTuningFlag('ironReadBelief=4')).toEqual({ ironReadBelief: 4 });
    expect(parseTuningFlag('leanVoteR12')).toEqual({ leanVoteR12: 1 });
    for (const bad of ['ironRuler=4', 'ironRuler=12', 'ironRuler=1.5', 'ironReadBelief=2', 'ironReadBelief=7', 'leanVoteR12=2', 'leanVoteR12=x']) expect(() => parseTuningFlag(bad)).toThrow();
  });
});

describe('`ironRuler` 位元 1：鐵紅加偏紅最多四家', () => {
  it('每一段紀錄、每一個時刻、三種視角都不超過四紅五藍；關著時同一段紀錄會標到七家', () => {
    let most = 0;
    for (const r of RECORDS) {
      const full = observationOf(spot(r.roles, r.record, TEAM(r.seat)));
      for (let n = 0; n <= full.voteHistory.length; n++) {
        const votes = full.voteHistory.slice(0, n);
        const round = votes.length > 0 ? votes[votes.length - 1].round : 1;
        const done = n === full.voteHistory.length ? full.questHistory.length : round - 1;
        const obs: PlayerObservation = { ...full, voteHistory: votes, questHistory: full.questHistory.slice(0, done), questResults: full.questResults.slice(0, done), lakeHistory: (full.lakeHistory ?? []).filter((l) => l.round <= done) };
        for (const kind of ['loyal', 'merlin'] as const) {
          const bins = [...machineOf(DEFAULT_AGENT_TUNING, obs, kind).seats.values()].map((s) => s.bin);
          expect(bins.filter((b) => b === 'ironRed' || b === 'leanRed').length, `${r.record} @${n} ${kind}`).toBeLessThanOrEqual(4);
          expect(bins.filter((b) => b === 'ironBlue' || b === 'leanBlue').length, `${r.record} @${n} ${kind}`).toBeLessThanOrEqual(5);
          most = Math.max(most, redsOf(machineOf({ ...DEFAULT_AGENT_TUNING, ...OFF }, obs, kind)).length);
        }
      }
    }
    expect(most).toBeGreaterThan(4);
  }, SLOW);

  it('一樣像的一起回中立，不照座位挑一個：座位整個輪轉，標紅的還是同樣的人', () => {
    const base = observationOf(spot('518764', T3B, TEAM('0')));
    const only: AgentTuning = { ...DEFAULT_AGENT_TUNING, ...OFF, ironRuler: 1 };
    const want = redsOf(machineOf(only, base, 'loyal')).sort();
    const turned = { ...base, allPlayerIds: [...base.allPlayerIds.slice(4), ...base.allPlayerIds.slice(0, 4)], gameId: undefined };
    expect(redsOf(machineOf(only, turned, 'loyal')).sort()).toEqual(want);
  }, SLOW);
});

describe('`ironRuler` 位元 2：超前未定、說不出是誰的偏紅', () => {
  const seat = (over: Partial<SeatState>): SeatState => ({ id: 'x', bin: 'neutral', ahead: 'ahead', source: 'unverified', red: ['A:x'], blue: [], pRed: 0.4, bits: 5, rejected: [], ...over });
  it('格子一樣時，超前未定不算比較差；還沒定的拇指照舊排後面', () => {
    expect(classOf(seat({}))).toBe(classOf(seat({ source: 'rational' })) + 1);
    expect(classOf(seat({}), true)).toBe(classOf(seat({ source: 'rational' }), true));
    expect(classOf(seat({ source: 'thumbPending' }), true)).toBe(classOf(seat({ source: 'rational' }), true) + 1);
    // 鐵紅、偏紅照舊比中立差。
    expect(classOf(seat({ bin: 'leanRed' }), true)).toBeGreaterThan(classOf(seat({}), true));
  });

  it('O6c：1、0 只是在說不出是誰的隊上贊成過，後來一起出過全藍的 1260：不再是偏紅，忠臣 2 可以再派 1260', () => {
    const b = spot('574836', O6C, TEAM('2'));
    const before = redsOf(machineOf({ ...DEFAULT_AGENT_TUNING, ...OFF }, observationOf(b), 'loyal'));
    const now = redsOf(machineOf(DEFAULT_AGENT_TUNING, observationOf(b), 'loyal'));
    for (const s of ids('10')) { expect(before).toContain(s); expect(now).not.toContain(s); }
    for (const s of ids('59')) expect(now).toContain(s);
    expect(teamViolates(machineOf(DEFAULT_AGENT_TUNING, observationOf(b), 'loyal'), ids('1260'), id('2'), id('2'))).toBe(false);
    for (const t of NAMES) expect(sent(b, t), t).toBe('1260');
  }, SLOW);

  it('換隊的名目照真的理由：格子不對才說照共識，組成本來就對時說一樣穩', () => {
    const obs = observationOf(spot('518764', T3B, TEAM('0')));
    expect(consensusSwapLabel(DEFAULT_AGENT_TUNING, obs, { type: 'team_select', teamIds: ids('0578') }, { type: 'team_select', teamIds: ids('0234') })).toBe('consensus layer (consensusLayerRB)');
    const mine = answerScenario(spot('518764', T3B, TEAM('0')), DEFAULT_AGENT_TUNING, '').team!.map((s) => seatId(s));
    expect(consensusSwapLabel(DEFAULT_AGENT_TUNING, obs, { type: 'team_select', teamIds: mine }, { type: 'team_select', teamIds: mine })).toContain('equally safe');
  }, SLOW);

  // 兩局真人牌譜（練習房）：名額不夠把超前未定的人全部換掉，換完還有剩。
  const LEFT = [
    { roles: '901472', record: '146, 389 2+, 378, 470, 345, ooo, 3456, 3457, 1578, 5679, 2690, ooox, 0>6 o, 1245, 2567, 3578 8-, 1456 6-', seat: '5' },
    { roles: '352074', record: '148, 256, 368 8-, 469, 258, ooo, 2568, 1379 8+, 2578 7-, 2589 46+, ooox, 0>2 o, 2560 5-, 1258 28-, 2469, 2379 2-, 2469, ooox, 2>9 o, 15789 89-, 12369 29-, 56789 5689-', seat: '8' },
  ];
  it('理由照換上的隊說：說一個都沒帶，隊上就真的沒有；還有剩，就說少帶', () => {
    const seen = { none: 0, fewer: 0 };
    for (const r of LEFT) for (const t of NAMES) {
      const obs = observationOf(spot(r.roles, r.record, TEAM(r.seat)));
      const me = obs.myPlayerId;
      const m = machineOf(TABLES[t], obs, 'loyal');
      const size = r.record.includes('ooox, 2>9') ? 5 : 4;
      const pick = (from: readonly string[], n: number): string[][] => (n === 0 ? [[]] : from.flatMap((x, i) => pick(from.slice(i + 1), n - 1).map((y) => [x, ...y])));
      for (const rest of pick(obs.allPlayerIds.filter((x) => x !== me), size - 1)) {
        const before: AgentAction = { type: 'team_select', teamIds: [me, ...rest] };
        const after = consensusTeamRB(TABLES[t], obs, before, () => true);
        if (after === before || after.type !== 'team_select') continue;
        const label = consensusSwapLabel(TABLES[t], obs, before, after);
        if (!label.includes('equally safe')) continue;
        const left = unverifiedOn(m, after.teamIds, me);
        expect(left, label).toBeLessThan(unverifiedOn(m, before.teamIds, me));
        expect(label.includes('none unverified'), `${t} ${after.teamIds.join()} ${label}`).toBe(left === 0);
        seen[left === 0 ? 'none' : 'fewer']++;
      }
      // 走整條路徑：給人看的那句和送出的隊一樣。
      const { agent, action } = act(obs, TABLES[t]);
      const plain = replayRule(obs, agent, action)?.plain ?? '';
      if (action.type !== 'team_select') throw new Error('expected a team');
      if (plain.includes('沒有帶「派隊和票')) expect(unverifiedOn(m, action.teamIds, me), plain).toBe(0);
      if (plain.includes('少帶「派隊和票')) expect(unverifiedOn(m, action.teamIds, me), plain).toBeGreaterThan(0);
    }
    expect(seen.none).toBeGreaterThan(0);
    expect(seen.fewer).toBeGreaterThan(0);
  }, SLOW);
});

describe('洗清、最後一局、梅林照忠臣（棋理審查 #719）', () => {
  const LAST = { roles: '703126', record: '367 1+, 279 6+, 390, 167 4+ 6-, 256 1347890+, ooo, 2569, 2378 2-, 2568, 2569, 4690 123578+, ooox, 0>4 o, 1467 6-, 2567, 2367 6-, 1367 40+ 67-, 2567 134890+, ooox, 4>1 x, 25679, 25679 1+, ooooo, 1>2 o, 25689, 25689, 46890 4689-' };
  /** 坐在 `seat` 的忠臣（同一份公開紀錄）。 */
  const loyalAt = (roles: string, record: string, leader: string, seat = leader): PlayerObservation => {
    const o = observationOf(spot(roles, record, TEAM(leader)));
    return { ...o, myPlayerId: id(seat), myRole: 'loyal', myTeam: 'good', seatTeam: 'good', knownEvils: [], knownWizards: undefined };
  };
  const teamOf = (obs: PlayerObservation, t: AgentTuning): string => {
    const { action } = act(obs, t);
    if (action.type !== 'team_select') throw new Error('expected a team');
    return action.teamIds.map((x) => obs.allPlayerIds.indexOf(x) + 1).sort((x, y) => x - y).map(seatChar).join('');
  };

  it('給過錯的方向的人：洗清了只是普通的候選，不替別人撐藍；自己看他比一開始更像紅的，就沒有洗清', () => {
    let cleared = 0;
    for (const r of [...RECORDS, { ...LAST, seat: '1' }]) for (const s of '1234567890') {
      const obs = loyalAt(r.roles, r.record, r.seat, s);
      const old = machineOf({ ...DEFAULT_AGENT_TUNING, ironRuler: 1 }, obs, 'loyal');
      for (const x of machineOf(DEFAULT_AGENT_TUNING, obs, 'loyal').seats.values()) {
        if (old.seats.get(x.id)!.source !== 'wrong' || x.source === 'wrong') continue;
        cleared++;
        expect(x.source, `${r.record} ${s} ${x.id}`).toBe('rational');
        expect(x.pRed).toBeLessThanOrEqual(4 / 9);
      }
    }
    expect(cleared).toBeGreaterThan(0);
  }, SLOW);

  it('第 5 局 2:2：7 坐過全藍，自己看還是幾乎一定紅 → 方向錯；不為了多一個偏藍把 12689 換成比較不乾淨的 12569', () => {
    const obs = loyalAt(LAST.roles, LAST.record, '1');
    const m = machineOf(DEFAULT_AGENT_TUNING, obs, 'loyal');
    expect(m.seats.get(id('7'))!.pRed).toBeGreaterThan(0.8);
    expect(m.seats.get(id('7'))!.source).toBe('wrong');
    const from: AgentAction = { type: 'team_select', teamIds: ids('12689') };
    expect(consensusTeamRB(DEFAULT_AGENT_TUNING, obs, from, () => true)).toBe(from);
    expect(consensusTeamRB({ ...DEFAULT_AGENT_TUNING, ironRuler: 3 }, obs, from, () => true)).not.toBe(from);
    // 隊上有紅格子的人時照舊換掉。
    const bad: AgentAction = { type: 'team_select', teamIds: ids('12679') };
    expect(consensusTeamRB(DEFAULT_AGENT_TUNING, obs, bad, () => true)).not.toBe(bad);
    expect(teamOf(obs, DEFAULT_AGENT_TUNING)).toBe('12689');
  }, SLOW);

  it('第 5 局強制局，剛成功的 13678 照派，不拿掉自己看最乾淨的 6（N11）', () => {
    const N11 = '136, 139 2+, 237 1+, 458, 569, ooo, 2569, 2378, 1237 8+, 5690, 1370, ooox, 0>5 o, 1378, 2569, 1378, 4569 1+, 2569, ooox, 5>9 o, 13678 8-, 34678 8-, 13678 24+, ooooo, 9>1 o, 13689 368- 50+, 13689 368- 50+, 12368 268- 50+, 23678 38- 45+';
    for (const t of ['bot', 'practice']) expect(sent(spot('059167', N11, TEAM('3')), t), t).toBe('13678');
  }, SLOW);

  it('紅方兩勝的第 4 局：忠臣的隊在梅林眼裡一樣會過，梅林就照派；一樣穩時也不為了少帶沒驗證的人換掉', () => {
    const record = '137 6+, 237, 369, 450, 589 1234670+, ooo, 5689 5-, 3679 9-, 1589, 2589, 5890 123467+, ooxx, 0>5 o, 1367, 2347 4-, 1367, 3679 24+, ooox, 5>7 o, 13457 0+ 1-, 13467 4-';
    const merlin = observationOf(spot('206847', record, TEAM('7')));
    expect(merlin.myRole).toBe('merlin');
    const loyal = loyalAt('206847', record, '7');
    expect(teamOf(merlin, DEFAULT_AGENT_TUNING)).toBe('14679');
    expect(teamOf(loyal, DEFAULT_AGENT_TUNING)).toBe('14679');
    expect(teamOf(merlin, { ...DEFAULT_AGENT_TUNING, merlinLoyalBase: 55 })).toBe('14579');
  }, SLOW);
});

describe('`ironReadBelief`：鐵讀法進後驗，同一個動作只付一次', () => {
  const worlds = [0b01, 0b10];
  const bitOf = (x: string): number => (x === 'a' ? 1 : x === 'b' ? 2 : 0);
  const post = { worlds, wts: [0.5, 0.5], bitOf };
  const odds = (lp: readonly number[] | null): number => { const [x, y] = post.wts.map((w, i) => w * Math.exp(lp?.[i] ?? 0)); return Math.log(x / y); };

  it('後驗已經付過的扣掉，總共剛好是命中率那麼多；付得更多就不動', () => {
    const one = [{ seat: 'a', act: 'x' }];
    expect(odds(ironReadLogs(one, [], post, () => null))).toBeCloseTo(IRON_READ.direct, 9);
    // 已經付 0.5：現在的 0 勝算裡有 0.5 是它，補 1.25 − 0.5。
    expect(odds(ironReadLogs(one, [], post, () => [0.5, 0]))).toBeCloseTo(IRON_READ.direct - 0.5, 9);
    expect(ironReadLogs(one, [], post, () => [2, 0])).toBeNull();
    // 投票表把這個動作讀成好人（負的）：先退回再補。
    expect(odds(ironReadLogs(one, [], post, () => [-0.3, 0]))).toBeCloseTo(IRON_READ.direct + 0.3, 9);
  });

  it('確定是紅的人做的事：讓別人變乾淨的拿掉，讓別人變紅的留著', () => {
    const x = [{ seat: 'z', act: 'x', ids: ['a'] }];
    expect(ironReadLogs([], x, post, () => [-0.4, 0])).toEqual([0.4, 0]);
    expect(ironReadLogs([], x, post, () => [0.4, 0])).toBeNull();
    expect(ironReadLogs([], x, post, () => null)).toBeNull();
  });

  it('158 兩張失敗之後 7 派 3578：7 明顯變紅、不帶 7、不把 6 說成鐵紅；三種桌都一樣', () => {
    const b = spot('518764', T3B, TEAM('0'));
    expect(red(b, '7')).toBeGreaterThan(red(b, '7', { ironReadBelief: 0 }) + 0.15);
    const m = machineOf(DEFAULT_AGENT_TUNING, observationOf(b), 'loyal');
    expect(m.seats.get(id('6'))!.bin).not.toBe('ironRed');
    for (const t of NAMES) expect(sent(b, t), t).not.toMatch(/[578]/);
  }, SLOW);

  it('9 白了一定有紅的 1258 才變紅；白了指不出紅的 2346 不變（MF1、MF1c）', () => {
    const bad = spot('529046', MF1, TEAM('3'));
    const fine = spot('529046', MF1C, TEAM('3'));
    expect(red(bad, '9')).toBeGreaterThan(red(bad, '9', { ironReadBelief: 0 }) + 0.1);
    expect(ironActs(observationOf(bad)).map((x) => x.act)).toContain(voteAct(2, 1, id('9')));
    expect(ironActs(observationOf(fine)).map((x) => x.seat)).not.toContain(id('9'));
    expect(red(fine, '9')).toBeCloseTo(red(fine, '9', { ironReadBelief: 0 }), 6);
  }, SLOW);

  it('123 兩張失敗之後 6 又帶兩個：後面三次照常投票，6 還是比沒做過的人紅（W226-3）', () => {
    const b = spot('127834', '145, 256, 367, 478, 123, oxx, 1267, 4579, 4589', TEAM('9'));
    for (const other of '4580') expect(red(b, '6')).toBeGreaterThan(red(b, other) + 0.15);
  }, SLOW);

  it('檢查鐵讀法搭不搭得上的後驗不先照它算過；紅方座位不讀', () => {
    const obs = observationOf(spot('518764', T3B, TEAM('0')));
    const eyes = beliefViewOf(obs, false);
    const share = bayesRedShare(eyes, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ownView: 0, ownViewKeep: 0, ironReadBelief: 0 })).get(id('7'))!;
    expect(seatRedsTogether(eyes, [id('7')])).toBeCloseTo(share, 9);
    const evil: PlayerObservation = { ...obs, myPlayerId: id('5'), myRole: 'assassin', myTeam: 'evil', seatTeam: 'evil', knownEvils: ids('18') };
    const at = (n: number): number[] => [...bayesRedShare(evil, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ironReadBelief: n })).values()];
    expect(at(5)).toEqual(at(0));
  }, SLOW);

  it('推得出是紅的之後才算：之前的派票、投票不動，之後的湖、外白、派隊才拿掉', () => {
    // 236 三張失敗：三個人都確定是紅的；第 1 局的動作在那之前。
    const obs = observationOf(spot('236478', '145, 257, 367, 478, 236, xxx, 1267, 2478, 1389, 1490, 2356, ooxx, 0>5 o', TEAM('1')));
    const acts = exposedActs(obs, ids('236'));
    expect(acts.length).toBeGreaterThan(0);
    expect(acts.every((x) => !x.act.startsWith('1-'))).toBe(true);
    expect(lakeAct(2, id('0'))).toBe(`L2:${id('0')}`);
  });
});

describe('`leanVoteR12`：第 1、2 局在隊上，只有鐵紅才反對（站長 12/08「第 1、2 局不能有異常票」；預設關）', () => {
  const V = (t: string): AgentTuning => ({ ...TABLES[t], leanVoteR12: 1 });
  const vote = (seat: string, team: string): ScenarioAsk => ({ kind: 'vote', seat, team });
  const LEAN = spot('517863', '123, 234, 345, 456, 158, oxx', vote('2', '1267'));
  it('158 兩張失敗，6 派 1267：忠臣 2 看 1 只是偏紅 → 贊成；關著時會反對', () => {
    const obs = observationOf(LEAN);
    expect(machineOf(DEFAULT_AGENT_TUNING, obs, 'loyal').seats.get(id('1'))!.bin).toBe('leanRed');
    for (const t of NAMES) expect(ballot(LEAN, V(t)), t).toBe(true);
    expect(ballot(LEAN, DEFAULT_AGENT_TUNING)).toBe(false);
  }, SLOW);

  it('670 一張失敗，6 派 6890：忠臣 0 在隊上 → 贊成', () => {
    for (const t of NAMES) expect(ballot(spot('712345', '123, 234, 345, 456, 670, oox', vote('0', '6890')), V(t)), t).toBe(true);
  }, SLOW);

  it('隊上有一定是紅的人（123 三張失敗的 1）：在隊上照舊反對；不在隊上照舊反對', () => {
    const sure = spot('123478', '145, 256, 367, 478, 123, xxx', vote('5', '1256'));
    expect(earlyOnTeamViolates(machineOf(DEFAULT_AGENT_TUNING, observationOf(sure), 'loyal'), ids('1256'), id('5'))).toBe(true);
    for (const t of NAMES) {
      expect(ballot(sure, V(t)), t).toBe(false);
      expect(ballot(spot('517863', '123, 234, 345, 456, 158, oxx', vote('4', '1267')), V(t)), t).toBe(false);
    }
  }, SLOW);

  it('派西、梅林坐在同一個位置也一樣：偏紅、拇指、看得到的紅都不是第 2 局內黑的理由', () => {
    const R = '123, 234, 345, 456, 158, oxx';
    // 派西 2：拇指 1、6 都在隊上；梅林 2：看得到隊上的 1 是紅的。
    const percival = spot('518726', R, vote('2', '1267'));
    const merlin = spot('518732', R, vote('2', '1267'));
    expect(observationOf(percival).myRole).toBe('percival');
    expect(observationOf(merlin).myRole).toBe('merlin');
    for (const t of NAMES) { expect(ballot(percival, V(t)), `派西 ${t}`).toBe(true); expect(ballot(merlin, V(t)), `梅林 ${t}`).toBe(true); }
  }, SLOW);

  it('第 3 局起不變：偏紅的人在隊上照 `teamViolates`', () => {
    const m = machineOf(DEFAULT_AGENT_TUNING, observationOf(LEAN), 'loyal');
    expect(teamViolates(m, ids('1267'), id('6'), id('2'))).toBe(true);
    expect(earlyOnTeamViolates(m, ids('1267'), id('2'))).toBe(false);
  }, SLOW);
});

describe('百科影片的局面', () => {
  const P7 = '123, 234, 345, 456, 158, oxx, 2567, 3578, 2468';
  const VA2 = '137, 246, 390, 467, 158, oxx, 2460 37+, oooo, 0>4 o, 2467, 3468, 2459, 2460 37+, oooo, 4>2 o, 12460, 24690, 23460';
  it('五格的鐵紅和後驗、派的隊是同一套：N1412 不派 13458、g41 照樣派得出 1257、N36 只有 6 是鐵紅、N11 留得下 7 和 8', () => {
    const n1412 = spot(RECORDS[6].roles, RECORDS[6].record, TEAM('4'));
    expect(sent(n1412)).not.toBe('13458');
    expect(sent(spot(RECORDS[7].roles, RECORDS[7].record, TEAM('5')))).toBe('1257');
    const iron = [...machineOf(DEFAULT_AGENT_TUNING, observationOf(spot(RECORDS[8].roles, RECORDS[8].record, TEAM('1'))), 'loyal').seats.values()].filter((s) => s.bin === 'ironRed').map((s) => s.id);
    expect(iron).toEqual([id('6')]);
    const n11 = sent(spot('059167', '136, 139 2+, 237 1+, 458, 569, ooo, 2569, 2378, 1237 8+, 5690, 1370, ooox, 0>5 o, 1378, 2569, 1378, 4569 1+, 2569, ooox, 5>9 o, 13678 8-, 34678 8-, 13678 24+, ooooo, 9>1 o, 13689 368- 50+, 13689 368- 50+, 12368 268- 50+, 23678 38- 45+', TEAM('3')));
    expect(n11).toMatch(/7.*8/);
  }, SLOW);

  it('派西：158 兩張失敗之後 6 派 1269（派西是 1，拇指 5、6）不擋；自己派的隊不帶 5、7、8', () => {
    expect(ballot(spot('857416', P7, { kind: 'vote', seat: '1', team: '1269' }), DEFAULT_AGENT_TUNING)).toBe(true);
    expect(sent(spot('517096', P7, TEAM('9')))).not.toMatch(/[578]/);
  }, SLOW);

  it('第 4 局 2:1、隊上有一個確定的紅（VA2a 隊外、VA2b 隊內）：照舊反對', () => {
    for (const team of ['24560', '12450']) for (const t of NAMES) expect(ballot(spot('589376', VA2, { kind: 'vote', seat: '1', team }), TABLES[t]), `${team} ${t}`).toBe(false);
  }, SLOW);
});

describe('梅林：輸了就輸掉的局，不拿確定會過的隊去換', () => {
  // 2:2 的第 5 局，他自己確定全好的隊（他的視野＋湖＋任務）；五格的先後、忠臣的隊「差不多穩」都不能換掉它。
  const CASES: [string, string, string, RegExp][] = [
    ['839064', '4', '169, 234 3-, 234 4-, 146, 234, ooo, 2456 5- 70+, 2345 24- 70+, 7890 790-, 2349 17+, oooo, 0>2 x, 3680 36-, 2349 1567+, ooox, 2>6 o, 23469 9- 1578+, oooxx, 6>7 o, 13457 13457- 0+', /^14567$/],
    ['387210', '0', '378 1+, 269 7+, 345, 347, 135, ooo, 3670, 6790, 1345 8+, 2349, 5670, ooox, 0>5 o, 1578, 1235, 2345, 2345, 2345, ooxx, 5>8 x, 15679 5- 20+, ooooo, 8>9 o, 15790 10- 2+, 15790 10-, 15790 10-', /^[14569]{4}0$/],
    ['136720', '0', '178, 125, 370, 346, 450, ooo, 4560, 4570, 2458, 3490 0-, 4560, ooox, 0>7 x, 1468 6-, 1260 60-, 3469 6-, 3468 36- 1+, 3456, oooo, 7>6 o, 34569 1+, oooxx, 6>5 o, 25678 2-, 12568 26-, 15890 50-', /^[24589]{4}0$/],
  ];
  it.each(CASES)('%s，%s 家當隊長', (roles, seat, record, want) => {
    for (const t of ['bot', 'human']) expect(sent(spot(roles, record, TEAM(seat)), t), t).toMatch(want);
  }, SLOW);

  it('五格換隊：領先會沒了的局，不換成他自己看明顯比較不會過的隊', () => {
    const [roles, seat, record] = CASES[0];
    const obs = observationOf(spot(roles, record, TEAM(seat)));
    const mine = { type: 'team_select' as const, teamIds: ids('14567') };
    expect(consensusTeamRB(DEFAULT_AGENT_TUNING, obs, mine, () => true)).toBe(mine);
  }, SLOW);
});

describe('湖說好：持湖的人信得過才替別人撐藍', () => {
  it('0 家自己就很像紅的，他說 6 家好不能把 6 家推到偏藍；3 家照樣派 13578', () => {
    const b = spot('640725', '128, 267, 356, 247 6+, 158, ooo, 2567 2-, 2470, 1580, 1289, 4670, oooo, 0>6 o, 4670 1359+, ooox, 6>5 o, 12568 18- 9+', TEAM('3'));
    const m = machineOf(DEFAULT_AGENT_TUNING, observationOf(b), 'loyal');
    expect(m.seats.get(id('0'))!.pRed).toBeGreaterThan(0.5);
    expect(m.seats.get(id('6'))!.bin).toBe('neutral');
    expect(sent(b)).toBe('13578');
  }, SLOW);
});

describe('白話理由和真的走的那一步一樣', () => {
  it('梅林說「忠臣也會派這隊」時，坐在那個位置的忠臣真的派這隊；整局第一次提議只說「派得出」', () => {
    const SAY: [string, string, string][] = [
      ['037196', '6', '278 1+, 267, 246 3+, 470, 567, oox, 2346, 2780, 3468, 2790 56+, ooxx, 0>6 o, 1458, 1248 148-, 2346 46-, 1469 469-, 4568, oooo, 6>9 o, 45689'],
      ['162548', '8', '147, 278, 347, 147, 257, oox, 6789, 1347, 2780, 3679, 2890, oooo, 0>9 o, 1347 4-, 2489 4-, 1345 4-, 1479 0+, 1345, ooox, 56789 89-, 12790 290-'],
      ['670154', '4', '168, 238, 358 2+, 458, 235, ooo, 2356 8+, 5780, 2356 18+, ooox, 0>3 o, 3590, 2390, 1350 7+, 2350 7+, 3580, ooox, 3>9 o'],
    ];
    let said = 0;
    for (const t of NAMES) for (const [roles, seat, record] of SAY) {
      const obs = observationOf(spot(roles, record, TEAM(seat)));
      const { agent, action } = act(obs, TABLES[t]);
      if (!(replayRule(obs, agent, action)?.plain ?? '').includes('忠臣也會派這隊')) continue;
      said++;
      expect(teamKey(act(merlinSeatLoyalObs(obs), TABLES[t]).action), `${t} ${roles}`).toBe(teamKey(action));
    }
    expect(said).toBeGreaterThan(0);
    const start = observationOf(spot('234561', '', TEAM('1')));
    for (const t of NAMES) {
      const { agent, action } = act(start, TABLES[t]);
      expect(replayRule(start, agent, action)?.plain ?? '', t).not.toMatch(/忠臣(也會派這隊|會派的隊)/);
    }
  }, SLOW);


  const SPOTS: BuiltScenario[] = [
    ...RECORDS.map((r) => spot(r.roles, r.record, TEAM(r.seat))),
    spot('517863', '123, 234, 345, 456, 158, oxx', { kind: 'vote', seat: '2', team: '1267' }),
    spot('123478', '145, 256, 367, 478, 123, xxx', { kind: 'vote', seat: '5', team: '1256' }),
    spot('574836', `${O6C}, 1269`, { kind: 'vote', seat: '2', team: '1260' }),
  ];
  it.each(NAMES)('%s：重播對得上，理由沒有機率的話', (t) => {
    for (const leanVoteR12 of [0, 1]) for (const b of SPOTS) {
      const obs = observationOf(b);
      const { agent, action } = act(obs, { ...TABLES[t], leanVoteR12 });
      const r = replayRule(obs, agent, action);
      const label = `${t} ${JSON.stringify(action)} ${r?.rule}`;
      expect(r?.mismatch, label).toBe(false);
      expect(r?.plain ?? '', label).not.toMatch(/機率|機會|幾成|%|姆指|我/);
    }
  }, SLOW);

  it('第 2 局隊上有鐵紅：說的是確定的那個人，不提偏紅', () => {
    const obs = observationOf(spot('123478', '145, 256, 367, 478, 123, xxx', { kind: 'vote', seat: '5', team: '1256' }));
    const { agent, action } = act(obs, { ...DEFAULT_AGENT_TUNING, leanVoteR12: 1 });
    expect(action).toMatchObject({ type: 'team_vote', vote: false });
    expect(replayRule(obs, agent, action)?.plain ?? '').not.toContain('比較像紅方的是');
  }, SLOW);
});
