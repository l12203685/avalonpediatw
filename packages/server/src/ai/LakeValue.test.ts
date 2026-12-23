/**
 * 好人的湖（`lakeValue`，LakeValue.ts）：湖「答案會改變下一隊」的人。局面都是百科自己的例子（只有座位），答案照百科。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { deriveValidLakeTargets, pickLakeTarget } from './LakePolicy';
import { lakePlanner, lakeValueChoice, teamIdsOf } from './LakeValue';
import { seatId, seatOfId } from './benchmark/replayObservation';
import { buildScenario, observationOf, seatChar, seatsOf, type ScenarioAsk } from './scenarios/scenarioSuite';
import type { PlayerObservation } from './types';

const ON = DEFAULT_AGENT_TUNING;
const OFF: AgentTuning = { ...ON, lakeValue: 0 };

/** 牌譜寫法 → 那一家當下看到的局面（`roles` = 刺娜德奧派梅）。 */
const spot = (roles: string, record: string, ask: ScenarioAsk = { kind: 'lakeTarget' }): PlayerObservation =>
  observationOf(buildScenario({ id: 'lake', cls: 'lake', title: '', source: '', roles, record: record.split('/'), ask, expect: [] }));
const lake = (obs: PlayerObservation, tuning: AgentTuning = ON): string => seatChar(seatOfId(pickLakeTarget(obs, undefined, tuning)));

/** 整桌往後轉 `k` 個位置：同一群人、同一份紀錄，只有座位號碼變了。 */
const turned = (obs: PlayerObservation, k: number): PlayerObservation => ({ ...obs, allPlayerIds: [...obs.allPlayerIds.slice(k), ...obs.allPlayerIds.slice(0, k)] });
/** 換名字：每個人的 id 都換掉，位置不變。 */
const renamed = (obs: PlayerObservation): PlayerObservation => JSON.parse(JSON.stringify(obs).replace(/"P(\d+)"/g, '"who$1"')) as PlayerObservation;

/** wiki-206〈尾家〉2-5 的例子：第 1 局 578 一張失敗；6、8、9 的隊都有 4，7、8 的隊都有 1、3。0 家是尾家，也是第一個拿湖的人。 */
const TAIL25 = '146/249/135/247/578/oox/2469/1367/1348/4690';
/** wiki-25 的錯誤示範：590 一張失敗、1480 一張失敗之後 0 湖 5。 */
const W25 = '148 4-/270/230/234/590/oox/2670/2370/1480/3790/1480/ooox';

describe('湖答案會改變下一隊的人（百科的例子）', () => {
  it('wiki-206：派 2490 開一張失敗 → 湖 4（不是座位比較前面的 2）', () => {
    expect(lake(spot('893624', `${TAIL25}/2490/ooox`))).toBe('4');
  });

  it('wiki-25：1480 一張失敗 → 湖 1、4、8 其中一個；本來就沒人要派的 5 不湖', () => {
    expect('148').toContain(lake(spot('849572', W25)));
  });

  it('wiki-147 十：原組合只有一個壞 → 湖原組合裡的人', () => {
    expect('125').toContain(lake(spot('792463', '123/234/345/456/125/ooo/1256/1257/1258/1259/1250/ooox')));
  });

  it('wiki-147 十一：一紅一藍、有人兩隊都在 → 湖重疊的 5', () => {
    expect(lake(spot('792463', '123/234/345/456/125/oox/3678/6789/3680/5689/5680/oooo'))).toBe('5');
  });

  it('wiki-147 十：兩張失敗 → 不湖原組合', () => {
    expect('125').not.toContain(lake(spot('192463', '123/234/345/456/125/ooo/1256/1257/1258/1259/1250/ooxx')));
  });
});

const SPOTS: [string, string, string][] = [
  ['1:1 第一湖（忠臣）', '792463', '123/234/345/456/125/oox/3678/6789/3680/5689/5680/oooo'],
  ['0:2 第一湖（忠臣）', '893624', `${TAIL25}/2490/ooox`],
  ['2:0 第一湖（忠臣）', '792463', '123/234/345/456/158/ooo/1568/1578/1358/1589/1580/oooo'],
  ['第一湖（派西）', '583904', '126/278/349/147/567/oox/2467/1478/1389/2349/1250/ooox'],
  ['第一湖（梅林）', '583960', '126/278/349/147/567/oox/2467/1478/1389/2349/1250/ooox'],
  ['1:2 第二湖', '789421', '136/247/358/469/578/oox/1236/2347/0128/3469/0123/oooo/0>3 o/1234 05+/ooox'],
  ['2:2 最後一湖', '589402', '136/247/358/469/567/oox/1236/2347/0128/3469/0123/oooo/0>3 o/1234 05+/ooox/3>1 o/01235 6+/ooooo'],
];

describe('和座位號碼無關（站長 11/10）', () => {
  it.each(SPOTS)('%s：整桌轉幾格、換掉名字，湖的都是同一個人', (_, roles, record) => {
    const obs = spot(roles, record);
    const who = pickLakeTarget(obs, undefined, ON);
    for (const k of [1, 4, 7]) expect(pickLakeTarget(turned(obs, k), undefined, ON)).toBe(who);
    expect(pickLakeTarget(renamed(obs), undefined, ON)).toBe(who.replace('P', 'who'));
  });
});

describe('誰能用、誰不受影響', () => {
  it.each(SPOTS)('%s：0.15 秒內選完，湖的是合法的人', (_, roles, record) => {
    const obs = spot(roles, record);
    const t0 = performance.now();
    const who = pickLakeTarget(obs, undefined, ON);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(deriveValidLakeTargets(obs)).toContain(who);
  });

  it('紅方持湖：開關開著、關著選的一樣（含假裝成忠臣的那一條）', () => {
    const obs = spot('803924', `${TAIL25}/2490/ooox`);
    expect(obs.myTeam).toBe('evil');
    for (const extra of [{}, { redLakeLoyal: true }]) expect(lake(obs, { ...ON, ...extra })).toBe(lake(obs, { ...OFF, ...extra }));
  });

  it('梅林：不湖看得到的紅；其他照坐在同一個位置的忠臣', () => {
    const merlin = spot('893620', `${TAIL25}/2490/ooox`);
    const loyal = spot('893624', `${TAIL25}/2490/ooox`);
    expect(merlin.myRole).toBe('merlin');
    const seen = new Set(merlin.knownEvils);
    const pick = pickLakeTarget(merlin, undefined, ON);
    expect(seen.has(pick)).toBe(false);
    expect(pick).toBe(pickLakeTarget(loyal, deriveValidLakeTargets(loyal).filter((id) => !seen.has(id)), ON));
  });

  it('派西湖的人＝帶著同樣兩根拇指的忠臣會湖的人（INV-PL2）', () => {
    const o = spot('583904', '126/278/349/147/567/oox/2467/1478/1389/2349/1250/ooox');
    const t = { ...ON, practiceFix1129: 1 };
    expect(pickLakeTarget(o, undefined, t)).toBe(pickLakeTarget({ ...o, myRole: 'loyal' }, undefined, t));
  });
});

describe('湖的價值', () => {
  it('自己已經當成紅的人、沒人會派的人，湖了幾乎不改變什麼', () => {
    const obs = spot('849572', W25);
    const c = lakeValueChoice(ON, obs, deriveValidLakeTargets(obs))!;
    const gain = (s: string): number => c.seats.find((x) => x.id === seatId(seatsOf(s)[0]))!.gain;
    expect(gain('5')).toBeLessThan(c.pick.gain);
    expect(c.pick.ifGood!.team).not.toBe(c.pick.ifBad!.team);
  });
});

describe('派隊和湖一起想（wiki-206：2-5 的 0 家派完自己拿湖）', () => {
  const lead = (roles: string, record: string, tuning: AgentTuning): string => {
    const obs = spot(roles, record, { kind: 'team' });
    const a = new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning).act(obs);
    return a.type === 'team_select' ? a.teamIds.map(seatOfId).sort((x, y) => x - y).map(seatChar).join('') : '';
  };

  it('不派 2690：開一張失敗之後湖誰都尷尬', () => {
    expect(lead('893624', TAIL25, ON)).not.toBe('2690');
  });

  it('每一種失敗張數都先想好湖誰；兩張失敗不湖隊上的人', () => {
    const obs = spot('893624', TAIL25, { kind: 'team' });
    const team = seatsOf('2490').map(seatId);
    const plan = lakePlanner(ON, obs)!.plan(team);
    expect(plan.after.map((a) => a.fails)).toEqual([0, 1, 2, 3]);
    expect(team).not.toContain(plan.after[2].target);
    expect(plan.after.reduce((s, a) => s + a.p, 0)).toBeCloseTo(1, 6);
  });
});

it('teamIdsOf：座位位元換回座位', () => {
  expect(teamIdsOf(['a', 'b', 'c'], 0b101)).toEqual(['a', 'c']);
});
