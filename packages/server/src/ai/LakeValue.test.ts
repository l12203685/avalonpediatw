/**
 * 好人的湖（`lakeValue`，LakeValue.ts）：湖「答案會改變下一隊」的人。局面都是百科或牌譜的例子（只有座位），答案照百科。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { deriveValidLakeTargets, pickLakeTarget } from './LakePolicy';
import { LAKE_SAME, lakePlanNow, lakePlanSwap, lakePlanTeam, lakePlanner, lakeValueChoice, teamIdsOf, type LakeChoice } from './LakeValue';
import { seatId, seatOfId } from './benchmark/replayObservation';
import { explainLakeTarget } from './explain';
import { mordredSeats, offMordredSeats } from './LakeTwoFail';
import { tuningForOpponent } from './humanProfile';
import { buildScenario, observationOf, seatChar, seatsOf, type ScenarioAsk } from './scenarios/scenarioSuite';
import type { AgentAction, PlayerObservation } from './types';

const ON = DEFAULT_AGENT_TUNING;
const OFF: AgentTuning = { ...ON, lakeValue: 0 };
/** 派西也照這把尺（位元 4，預設關）。 */
const WITH_PERCIVAL: AgentTuning = { ...ON, lakeValue: 7 };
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
/** 第 1 局成功、2-1 到 2-4 都是 345 加自己；0 家是尾家，也是第一個拿湖的人。 */
const LATE25 = '147/258/369/470/345/ooo/3456/3457/3458/3459';
/** 藍方先成功、同一隊加一人開一張失敗；0 家是派西，拇指 3、9。 */
const PERCIVAL = '123/234/345/456/125/ooo/1256/1257/1258/1259/1250/ooox';
/** 兩局都成功，1、5、8 兩隊都在；0 家是派西，拇指 1、4：1 比較像梅林，5 和 1 一樣像好人。 */
const PERCIVAL_BLUE = '123/234/345/456/158/ooo/1568/1578/1358/1589/1580/oooo';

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

  it('wiki-147 十六：派西湖拇指有代價——差不多有用時先湖別人，明顯比較有用才湖拇指', () => {
    const blue = spot('243501', PERCIVAL_BLUE);
    expect(lake(blue, WITH_PERCIVAL)).toBe('5');
    expect(seats(values(blue).thumbs.map((s) => s.id))).toBe('1');
    expect(explainLakeTarget(blue, seatId(5), deriveValidLakeTargets(blue), WITH_PERCIVAL).plain!.choice).toContain('湖拇指 1家 也差不多有用，但湖他說好，刺殺時會被讀成梅林，先湖別人');
    // 失敗那隊是 125 加 0 家自己：1 是拇指，湖他一次分出下一隊能不能帶他。
    const split = values(spot('263401', PERCIVAL));
    expect(split.thumbs).toEqual([]);
    expect(split.pick.id).toBe(seatId(1));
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

describe('和座位號碼無關（站長 11/10）；湖的是合法的人', () => {
  it.each(SPOTS)('%s：整桌轉幾格、換掉名字，湖的都是同一個人', (_, roles, record) => {
    const obs = spot(roles, record);
    const who = pickLakeTarget(obs, undefined, WITH_PERCIVAL);
    expect(deriveValidLakeTargets(obs)).toContain(who);
    for (const k of [3, 6]) expect(pickLakeTarget(turned(obs, k), undefined, WITH_PERCIVAL)).toBe(who);
    expect(pickLakeTarget(renamed(obs), undefined, WITH_PERCIVAL)).toBe(who.replace('P', 'who'));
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

  it('派西湖的人＝帶著同樣兩根拇指的忠臣會湖的人（INV-PL2），位元 4 開著、關著都是', () => {
    const o = spot('792403', PERCIVAL);
    for (const lakeValue of [3, 7]) {
      const t = { ...ON, practiceFix1129: 1, lakeValue };
      expect(pickLakeTarget(o, undefined, t)).toBe(pickLakeTarget({ ...o, myRole: 'loyal' }, undefined, t));
    }
  }, SLOW);

  it('派西預設不走這裡：湖誰、派隊都和關掉一樣；wiki-176 範例一鐵咬 1350 失敗 → 照百科湖 3、5', () => {
    expect(ON.lakeValue).toBe(3);
    const bite = spot('398207', '147/260/238/478/358/oox/2360/5670 6-/3680/1349/1350/ooox');
    expect('35').toContain(lake(bite));
    for (const o of [bite, spot('792403', PERCIVAL), spot('243501', PERCIVAL_BLUE)]) expect(lake(o)).toBe(lake(o, OFF));
    const lead = spot('893604', TAIL25, { kind: 'team' });
    expect(lead.myRole).toBe('percival');
    expect(lakePlanNow(ON, lead)).toBe(false);
    expect(lakePlanNow(WITH_PERCIVAL, lead)).toBe(true);
  }, SLOW);

  it.each([
    ['345 加自己', '147/258/369/470/345/ooo/3456/3457/3458/3459/3450/ooox', ['174690', '173690', '175690'], '345'],
    ['125 加自己', PERCIVAL, ['792460', '791460', '795460'], '125'],
    ['有人拆過組合', '123/234/345/456/125/ooo/1256/1237/1238/1239/1250/ooox', ['792460'], '125'],
    ['wiki-50 的 1560', '368 19+/237 3-/358 1+/470/156/ooo/1560/1570/1356 8+/1569/1560/ooox', ['471250'], '156'],
  ])('wiki-147 十【邏輯】梅林例外（%s）：失敗隊裡沒有看得到的紅，莫德雷德就在那隊 → 湖隊外沒拇指的人', (_, record, codes, team) => {
    for (const roles of codes) {
      const obs = spot(roles, record);
      expect(obs.myRole).toBe('merlin');
      expect(seats(mordredSeats(obs))).toBe(team);
      for (const table of [ON, tuningForOpponent('avgHuman', ON)]) {
        const who = pickLakeTarget(obs, undefined, table);
        expect(team).not.toContain(seatChar(seatOfId(who)));
        expect(obs.knownEvils).not.toContain(who);
      }
    }
    const obs = spot(codes[0], record);
    const why = explainLakeTarget(obs, pickLakeTarget(obs, undefined, ON), deriveValidLakeTargets(obs), ON).plain!.choice;
    expect(why).toContain('莫德雷德就在他們裡面');
    // 湖了被拿掉的人（騎士的風格換過）：不說他的好壞已經確定。
    expect(explainLakeTarget(obs, seatId(seatsOf(team)[0]), deriveValidLakeTargets(obs), ON).plain!.choice).not.toContain('已經確定');
  }, SLOW);

  it('梅林例外只在推得出來、後面還有湖時才用；別的角色不知道', () => {
    // 失敗隊上有看得到的紅 2：推不出莫德雷德在那隊。
    expect(mordredSeats(spot('279460', PERCIVAL))).toEqual([]);
    expect(mordredSeats(spot('792463', PERCIVAL))).toEqual([]);
    const m = spot('792460', PERCIVAL);
    const all = deriveValidLakeTargets(m);
    expect(seats(offMordredSeats(m, all))).not.toMatch(/[125]/);
    expect(offMordredSeats({ ...m, questResults: ['success', 'fail', 'success', 'fail'] }, all)).toEqual(all);
    expect(offMordredSeats(m, [seatId(1), seatId(5)])).toEqual([seatId(1), seatId(5)]);
  });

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
    expect(team).not.toContain(plan.after[2].pick!.id);
    expect(plan.after.reduce((s, a) => s + a.p, 0)).toBeCloseTo(1, 6);
  }, SLOW);

  it('每一種結果都用同一件事比：湖完之後下一局會過的機率（「下一湖在好人手上」不跨局面加）', () => {
    for (const record of [LATE25, TAIL25]) {
      const p = lakePlanner(ON, spot('893624', record, { kind: 'team' }))!;
      for (const team of ['3450', '2490', '1360', '7890'].map((t) => seatsOf(t).map(seatId))) {
        for (const { pick, value } of p.plan(team).after) {
          expect(value).toBeCloseTo((1 - pick!.pRed) * (pick!.ifGood?.chance ?? 0) + pick!.pRed * (pick!.ifBad?.chance ?? 0), 9);
        }
      }
    }
  }, SLOW);

  it('沒開湖的房間、首湖不在 0 家的房間：照房間的，不照慣例', () => {
    const obs = spot('893624', TAIL25, { kind: 'team' });
    expect(lakePlanNow(ON, obs)).toBe(true);
    expect(lakePlanNow(ON, { ...obs, lakeStart: seatId(10) })).toBe(true);
    expect(lakePlanNow(ON, { ...obs, lakeStart: null })).toBe(false);
    expect(lakePlanNow(ON, { ...obs, lakeStart: seatId(3) })).toBe(false);
    // 第 3 局起，前面該有的湖沒有紀錄 = 這一桌沒有湖。
    expect(lakePlanNow(ON, { ...obs, currentRound: 3 })).toBe(false);
    // 房間說有湖：前一湖逾時沒湖、少一筆紀錄，湖還是在。
    expect(lakePlanNow(ON, { ...obs, currentRound: 3, lakeStart: seatId(10) })).toBe(true);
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

  it.each([
    ['345 加自己，9 一定是好人', '174690', `${LATE25}/3450/ooox`, true],
    ['125 加自己，隊外一定是好人', '792460', PERCIVAL, true],
    ['125 和 5670 都沒有看得到的紅', '345810', '123/234/345/456/125/oox/2567/5679/3567/1567/5670/ooox', true],
    ['失敗隊上有看得到的紅，推不出莫德雷德在哪', '279460', PERCIVAL, false],
    ['最後一湖', '785914', '123/234/345/456/125/ooo/1256/1257/1258/1259/1250/ooox/0>3 o/3460/3467/3468/3460/3460/oooo/3>4 o/34670/34678/34679/34890/34890/oooxx', true],
  ])('梅林（%s）：下一隊明說是大家的讀法，不和他自己確定的事混在一起', (_, roles, record, knows) => {
    const obs = spot(roles, record);
    expect(obs.myRole).toBe('merlin');
    const valid = deriveValidLakeTargets(obs);
    const could = mordredSeats(obs);
    expect(could.length > 0).toBe(knows);
    // 每一個引擎會比的人都看：騎士自己的風格可能換成別人。
    const pool = offMordredSeats(obs, valid.filter((id) => !obs.knownEvils.includes(id)));
    let told = 0;
    for (const c of lakeValueChoice(ON, obs, pool)!.seats) {
      const ex = explainLakeTarget(obs, c.id, valid, ON);
      if (ex.suspectsLabel !== '紅方機率（公開紀錄）') continue; // 好壞照紀錄已經確定的人：一般說法
      told++;
      const x = `${seatChar(seatOfId(c.id))}家`;
      const { choice, read } = ex.plain!;
      expect(choice).toContain('下一隊照大家看得到的紀錄想，不算它看到的紅');
      expect(choice).not.toContain(`；${x} 是好人，`);
      expect(choice).not.toMatch(/；是壞人/);
      expect(choice.includes(`${x} 在它眼裡一定是好人`)).toBe(knows && !could.includes(c.id));
      if (knows && !could.includes(c.id)) expect(choice).not.toContain('湖到好人');
      expect(ex.reason).not.toContain('我看他是紅方');
      expect(read).not.toContain('它最懷疑');
    }
    expect(told).toBeGreaterThan(0);
  }, SLOW);

  it('湖的不是算出來的第一名（騎士自己的風格換過）→ 不說他最有用', () => {
    const obs = spot('893624', `${TAIL25}/2490/ooox`);
    const ex = explainLakeTarget(obs, seatId(9), deriveValidLakeTargets(obs), ON);
    expect(ex.rule).toBe('好人湖');
    expect(ex.plain!.choice).not.toContain('答案會改變下一隊的人');
  }, SLOW);

  it('湖的是照紀錄已經確定的人 → 說湖不到新資訊，不拿別的模型的數字當理由', () => {
    // 125 三張失敗，自己帶的 346 一張失敗：四個紅都在這兩隊裡，7、8、9 一定是好人。
    const obs = spot('512378', '134/245/356/467/125/xxx/6347/7346/8346/9346/0346/ooox');
    const sure = seatId(9);
    expect(values(obs).seats.map((s) => s.id)).toContain(seatId(3));
    const ex = explainLakeTarget(obs, sure, deriveValidLakeTargets(obs), ON);
    expect(ex.rule ?? '').not.toContain('共同資訊極大化');
    expect(ex.plain!.choice).toContain('的好壞照紀錄已經確定，這次湖得不到新資訊');
  }, SLOW);

  it('「不把下一湖交給莫甘娜」只在真的還有下一湖、而且兩根拇指分得出來時說', () => {
    const first = spot('792403', PERCIVAL);
    const pick = values(first).pick.id;
    const why = (o: PlayerObservation, id: string): string => explainLakeTarget(o, id, deriveValidLakeTargets(o), { ...ON, lakeValue: 7, practiceFix1129: 1 }).plain!.choice;
    expect(values(first).off).not.toBeNull();
    if (first.knownWizards!.includes(pick)) expect(why(first, pick)).toContain('不把下一湖交給他');
    // 同一局打到第 4 局之後：最後一湖，沒有下一湖。
    const last = { ...first, questResults: ['success', 'fail', 'success', 'fail'] } as PlayerObservation;
    for (const id of first.knownWizards!) expect(why(last, id)).not.toContain('下一湖');
  }, SLOW);

  it('答案不會改變下一隊時，標題和內文都不說會', () => {
    for (const [roles, record] of [['396824', `${TAIL25}/3690/oxxx`], ['893624', `${TAIL25}/2490/ooox`]]) {
      const obs = spot(roles, record);
      const c = values(obs);
      const ex = explainLakeTarget(obs, c.pick.id, deriveValidLakeTargets(obs), ON);
      const moves = c.pick.gain >= LAKE_SAME;
      expect(ex.rule === '好人湖：答案會改變下一隊的人').toBe(moves);
      expect(ex.plain!.choice.includes('湖答案會改變下一隊的人')).toBe(moves);
      if (!moves) expect(ex.plain!.choice).not.toContain('先定這一局的人');
    }
  }, SLOW);

  it('沒湖的人各輸在哪一條，照挑人的同一把尺分', () => {
    for (const obs of [spot('893624', `${TAIL25}/2490/ooox`), spot('893624', `${LATE25}/3450/ooox`), spot('792403', PERCIVAL), spot('243501', PERCIVAL_BLUE)]) {
      const c = values(obs);
      const close = c.seats.filter((s) => s !== c.off && s.score >= Math.max(...c.seats.filter((x) => x !== c.off).map((x) => x.score)) - LAKE_SAME);
      const near = close.filter((s) => !c.thumbs.includes(s));
      const look = Math.min(...near.map((s) => s.pRed)) + 0.05;
      expect([c.pick, ...c.less, ...c.quiet, ...c.twins].map((s) => s.id).sort()).toEqual(near.map((s) => s.id).sort());
      for (const s of c.less) expect(s.pRed).toBeGreaterThan(look);
      for (const s of [c.pick, ...c.quiet, ...c.twins]) expect(s.pRed).toBeLessThanOrEqual(look);
      for (const s of c.quiet) expect(s.tells).toBeLessThan(c.pick.tells);
      for (const s of c.twins) expect(s.tells).toBeCloseTo(c.pick.tells, 6);
    }
  }, SLOW);
});
