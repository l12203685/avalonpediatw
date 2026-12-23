/**
 * 好人的湖（`lakeValue`，LakeValue.ts）：湖「答案會改變下一隊」的人。局面都是百科或牌譜的例子（只有座位），答案照百科。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { deriveValidLakeTargets, pickLakeTarget } from './LakePolicy';
import { LAKE_SAME, lakePlanSwap, lakePlanTeam, lakePlanner, lakeValueChoice, teamIdsOf, type LakeChoice } from './LakeValue';
import { seatId, seatOfId } from './benchmark/replayObservation';
import { explainLakeTarget } from './explain';
import { buildScenario, observationOf, seatChar, seatsOf, type ScenarioAsk } from './scenarios/scenarioSuite';
import type { AgentAction, PlayerObservation } from './types';

const ON = DEFAULT_AGENT_TUNING;
const OFF: AgentTuning = { ...ON, lakeValue: 0 };
/** 一題要讀好幾份後驗；機器忙的時候慢，時限放寬。 */
const SLOW = 60_000;

/** 牌譜寫法 → 那一家當下看到的局面（`roles` = 刺娜德奧派梅）。 */
const spot = (roles: string, record: string, ask: ScenarioAsk = { kind: 'lakeTarget' }): PlayerObservation =>
  observationOf(buildScenario({ id: 'lake', cls: 'lake', title: '', source: '', roles, record: record.split('/'), ask, expect: [] }));
const lake = (obs: PlayerObservation, tuning: AgentTuning = ON): string => seatChar(seatOfId(pickLakeTarget(obs, undefined, tuning)));
const values = (obs: PlayerObservation): LakeChoice => lakeValueChoice(ON, obs, deriveValidLakeTargets(obs))!;
const seats = (ids: readonly string[]): string => ids.map(seatOfId).sort((x, y) => x - y).map(seatChar).join('');

/** 整桌往後轉 `k` 個位置：同一群人、同一份紀錄，只有座位號碼變了。 */
const turned = (obs: PlayerObservation, k: number): PlayerObservation => ({ ...obs, allPlayerIds: [...obs.allPlayerIds.slice(k), ...obs.allPlayerIds.slice(0, k)] });
/** 換名字：每個人的 id 都換掉，位置不變。 */
const renamed = (obs: PlayerObservation): PlayerObservation => JSON.parse(JSON.stringify(obs).replace(/"P(\d+)"/g, '"who$1"')) as PlayerObservation;

/** wiki-206〈尾家〉2-5 的例子：第 1 局 578 一張失敗；6、8、9 的隊都有 4，7、8 的隊都有 1、3。0 家是尾家，也是第一個拿湖的人。 */
const TAIL25 = '146/249/135/247/578/oox/2469/1367/1348/4690';
/** 藍方先成功、同一隊加一人開一張失敗；0 家是派西，拇指 3、9。 */
const PERCIVAL = '123/234/345/456/125/ooo/1256/1257/1258/1259/1250/ooox';

describe('湖答案會改變下一隊的人（百科的例子）', () => {
  it('wiki-206：派 2490 開一張失敗 → 湖 4（舊規則湖座位比較前面的 2）', () => {
    expect(lake(spot('893624', `${TAIL25}/2490/ooox`))).toBe('4');
  }, SLOW);

  it('wiki-25 的錯誤示範：1480 一張失敗之後不湖本來就沒人要派的 5', () => {
    const obs = spot('849572', '148 4-/270/230/234/590/oox/2670/2370/1480/3790/1480/ooox');
    expect(lake(obs)).not.toBe('5');
    const c = values(obs);
    expect(c.seats.find((s) => s.id === seatId(5))!.gain).toBeLessThan(c.pick.gain - LAKE_SAME);
  }, SLOW);

  it('wiki-147 十：原組合只有一個壞 → 湖原組合裡的人；兩張失敗 → 不湖原組合', () => {
    expect('125').toContain(lake(spot('792463', PERCIVAL)));
    expect('125').not.toContain(lake(spot('192463', '123/234/345/456/125/ooo/1256/1257/1258/1259/1250/ooxx')));
  }, SLOW);

  it('wiki-147 十一：一紅一藍、有人兩隊都在 → 湖重疊的 5', () => {
    expect(lake(spot('792463', '123/234/345/456/125/oox/3678/6789/3680/5689/5680/oooo'))).toBe('5');
  }, SLOW);

  it('紅方兩勝：不湖兩支失敗隊都在的 2——湖他只會確認大家已經在懷疑的事', () => {
    const obs = spot('482165', '138/268 9+/147 3+/469/256/oox/1689/3479/1689/1289/2890/ooox');
    expect(lake(obs)).not.toBe('2');
  }, SLOW);

  it('wiki-147 十四：最後一湖只看下一隊，不再算「下一湖在誰手上」', () => {
    const obs = spot('589402', '136/247/358/469/567/oox/1236/2347/0128/3469/0123/oooo/0>3 o/1234 05+/ooox/3>1 o/01235 6+/ooooo');
    const c = values(obs);
    expect('567').toContain(seatChar(seatOfId(c.pick.id)));
    for (const s of c.seats) expect(s.score).toBe(s.gain);
  }, SLOW);

  it('wiki-147 十六：派西的兩根拇指都能湖時，不湖比較像莫甘娜的那根', () => {
    for (const [roles, record] of [['792403', PERCIVAL], ['380592', '169/267/378/246/156/ooo/1256/1567/1568/2690 3+ 6-/1560/ooxx/0>9 o/1479/2469/2369/2469 7+/5678/ooox']]) {
      const obs = spot(roles, record);
      const c = values(obs);
      const [merlin, morgana] = c.seats.filter((s) => obs.knownWizards!.includes(s.id)).sort((a, b) => a.pRed - b.pRed);
      expect(morgana.pRed).toBeGreaterThan(merlin.pRed);
      expect(c.pick.id).not.toBe(morgana.id);
    }
  }, SLOW);
});

const SPOTS: [string, string, string][] = [
  ['1:1 第一湖', '792463', '123/234/345/456/125/oox/3678/6789/3680/5689/5680/oooo'],
  ['0:2 第一湖', '893624', `${TAIL25}/2490/ooox`],
  ['2:0 第一湖', '792463', '123/234/345/456/158/ooo/1568/1578/1358/1589/1580/oooo'],
  ['第一湖（派西）', '583904', '126/278/349/147/567/oox/2467/1478/1389/2349/1250/ooox'],
  ['第一湖（梅林）', '583960', '126/278/349/147/567/oox/2467/1478/1389/2349/1250/ooox'],
  ['1:2 第二湖', '789421', '136/247/358/469/578/oox/1236/2347/0128/3469/0123/oooo/0>3 o/1234 05+/ooox'],
  ['2:2 第三湖', '589402', '136/247/358/469/567/oox/1236/2347/0128/3469/0123/oooo/0>3 o/1234 05+/ooox/3>1 o/01235 6+/ooooo'],
];

describe('和座位號碼無關（站長 11/10）；湖的是合法的人；選得夠快', () => {
  it.each(SPOTS)('%s：整桌轉幾格、換掉名字，湖的都是同一個人', (_, roles, record) => {
    const obs = spot(roles, record);
    const t0 = performance.now();
    const who = pickLakeTarget(obs, undefined, ON);
    expect(performance.now() - t0).toBeLessThan(3000); // 平常約 0.1 秒；CI 上放寬
    expect(deriveValidLakeTargets(obs)).toContain(who);
    for (const k of [3, 6]) expect(pickLakeTarget(turned(obs, k), undefined, ON)).toBe(who);
    expect(pickLakeTarget(renamed(obs), undefined, ON)).toBe(who.replace('P', 'who'));
  }, SLOW);
});

describe('大家完全一樣', () => {
  it('沒有任何紀錄可以分 → 下一局的尾家，不是座位最前面的人', () => {
    const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];
    const blank = { myPlayerId: 'P3', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: ids, knownEvils: [], currentRound: 1, currentLeader: 'P7', failCount: 0,
      questResults: [], gamePhase: 'team_select', proposedTeam: [], voteHistory: [], questHistory: [], lakeHistory: [] } as unknown as PlayerObservation;
    // `ownView`＝忠臣開局自己的看法，還沒有人派隊時是隨機抽的；關掉才是真的一樣。
    const c = lakeValueChoice({ ...ON, ownView: 0 }, blank, ids.filter((id) => id !== 'P3'))!;
    expect(c.tail).toBe('P1');
    expect(c.pick.id).toBe('P1');
    expect(lakeValueChoice({ ...ON, ownView: 0 }, { ...blank, currentLeader: 'P9' }, ids.filter((id) => id !== 'P3'))!.pick.id).toBe('P9'); // 尾家是自己 → 下一局第一個隊長
  }, SLOW);
});

describe('誰能用、誰不受影響', () => {
  it('紅方持湖：開關開著、關著選的一樣（含假裝成忠臣的那一條）', () => {
    const obs = spot('803924', `${TAIL25}/2490/ooox`);
    expect(obs.myTeam).toBe('evil');
    for (const extra of [{}, { redLakeLoyal: true }]) expect(lake(obs, { ...ON, ...extra })).toBe(lake(obs, { ...OFF, ...extra }));
  }, SLOW);

  it('梅林：不湖看得到的紅；其他照坐在同一個位置的忠臣', () => {
    const merlin = spot('893620', `${TAIL25}/2490/ooox`);
    const loyal = spot('893624', `${TAIL25}/2490/ooox`);
    expect(merlin.myRole).toBe('merlin');
    const seen = new Set(merlin.knownEvils);
    const pick = pickLakeTarget(merlin, undefined, ON);
    expect(seen.has(pick)).toBe(false);
    expect(pick).toBe(pickLakeTarget(loyal, deriveValidLakeTargets(loyal).filter((id) => !seen.has(id)), ON));
  }, SLOW);

  it('派西湖的人＝帶著同樣兩根拇指的忠臣會湖的人（INV-PL2）', () => {
    const o = spot('792403', PERCIVAL);
    const t = { ...ON, practiceFix1129: 1 };
    expect(pickLakeTarget(o, undefined, t)).toBe(pickLakeTarget({ ...o, myRole: 'loyal' }, undefined, t));
  }, SLOW);

  it('七人局也算得出來；房間自己的人數優先', () => {
    const obs = {
      myPlayerId: 'P5', myRole: 'loyal', myTeam: 'good', playerCount: 7, allPlayerIds: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'], knownEvils: [],
      currentRound: 2, currentLeader: 'P1', failCount: 0, questResults: ['success', 'fail'], gamePhase: 'team_select', proposedTeam: [], lakeHistory: [],
      voteHistory: [
        { round: 1, attempt: 1, leader: 'P6', team: ['P6', 'P7'], approved: true, votes: { P1: true, P2: false, P3: true, P4: false, P5: true, P6: true, P7: true } },
        { round: 2, attempt: 1, leader: 'P7', team: ['P7', 'P1', 'P2'], approved: true, votes: { P1: true, P2: true, P3: false, P4: false, P5: true, P6: false, P7: true } },
      ],
      questHistory: [{ round: 1, team: ['P6', 'P7'], result: 'success', failCount: 0 }, { round: 2, team: ['P7', 'P1', 'P2'], result: 'fail', failCount: 1 }],
    } as unknown as PlayerObservation;
    const c = lakeValueChoice(ON, obs, ['P1', 'P2', 'P3', 'P7'])!;
    expect(['P1', 'P2', 'P3', 'P7']).toContain(c.pick.id);
    expect(teamIdsOf(obs.allPlayerIds, c.now.team)).toHaveLength(3);
    const four = lakeValueChoice(ON, { ...obs, questTeamSizes: [2, 3, 4, 4, 4] }, ['P1', 'P2', 'P3', 'P7'])!;
    expect(teamIdsOf(obs.allPlayerIds, four.now.team)).toHaveLength(4);
  }, SLOW);
});

describe('派隊和湖一起想（wiki-206：2-5 的 0 家派完自己拿湖）', () => {
  const act = (obs: PlayerObservation, tuning: AgentTuning = ON): string[] => {
    const a = new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning).act(obs);
    return a.type === 'team_select' ? a.teamIds : [];
  };

  it('不派 2690：開一張失敗之後湖誰都尷尬', () => {
    expect(seats(act(spot('893624', TAIL25, { kind: 'team' })))).not.toBe('2690');
  }, SLOW);

  it('每一種失敗張數都先想好湖誰；兩張失敗不湖隊上的人', () => {
    const obs = spot('893624', TAIL25, { kind: 'team' });
    const team = seatsOf('2490').map(seatId);
    const plan = lakePlanner(ON, obs)!.plan(team);
    expect(plan.after.map((a) => a.fails)).toEqual([0, 1, 2, 3]);
    expect(team).not.toContain(plan.after[2].target);
    expect(plan.after.reduce((s, a) => s + a.p, 0)).toBeCloseTo(1, 6);
  }, SLOW);

  it('換隊只換到差不多穩的隊，而且湖的用處真的多；不是自己拿湖就不動', () => {
    const obs = spot('893624', TAIL25, { kind: 'team' });
    const p = lakePlanner(ON, obs)!;
    for (const base of ['2490', '4690', '1390', '2690'].map((t) => seatsOf(t).map(seatId))) {
      const swap = lakePlanSwap(ON, obs, base);
      if (!swap) continue;
      expect(p.own(swap.to.team)).toBeGreaterThanOrEqual(p.own(base) - LAKE_SAME);
      expect(swap.to.value).toBeGreaterThan(swap.from.value + LAKE_SAME);
    }
    const mine: AgentAction = { type: 'team_select', teamIds: seatsOf('2690').map(seatId) };
    expect(lakePlanTeam(OFF, obs, mine)).toBe(mine);
    expect(lakePlanTeam(ON, { ...obs, myPlayerId: seatId(9), currentLeader: seatId(9) }, mine)).toBe(mine);
    expect(lakePlanTeam(ON, { ...obs, myRole: 'morgana', myTeam: 'evil', seatTeam: 'evil' }, mine)).toBe(mine);
    expect(lakePlanTeam(ON, { ...obs, playerCount: 6 }, mine)).toBe(mine);
  }, SLOW);
});

describe('理由照覆盤的寫法', () => {
  it('說出他是好人、是壞人時下一隊各是哪一隊；不講機率', () => {
    const obs = spot('893624', `${TAIL25}/2490/ooox`);
    const target = pickLakeTarget(obs, undefined, ON);
    const ex = explainLakeTarget(obs, target, deriveValidLakeTargets(obs), ON);
    expect(ex.rule).toBe('好人湖：答案會改變下一隊的人');
    expect(ex.plain!.choice).toMatch(/4家 是好人，第 3 局最穩的是 .+；是壞人，就換成 .+/);
    expect(ex.plain!.choice).not.toMatch(/%|機率/);
  }, SLOW);

  it('湖的不是算出來的第一名（騎士自己的風格換過）→ 不說他最有用', () => {
    const obs = spot('893624', `${TAIL25}/2490/ooox`);
    const ex = explainLakeTarget(obs, seatId(9), deriveValidLakeTargets(obs), ON);
    expect(ex.rule).toBe('好人湖');
    expect(ex.plain!.choice).not.toContain('答案會改變下一隊的人');
  }, SLOW);
});
