/**
 * `redOwnCard99`（RedOwnCard99.ts）：AI騎士 殘差層不改紅方的任務牌，照引擎自己那一張。
 * 只有座位（0 = 10家）；局面是匿名的骨架。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { OBERON_R2_EXTRA_HIDE, engineRedCard99, oberonLateHide99 } from './RedOwnCard99';
import { HeuristicAgent } from './HeuristicAgent';
import { PROFILE_OVERRIDES } from './humanProfile';
import { buildKnightAgent } from '../arena/knightAgent';
import { QUEST_FEATURES } from '../arena/residual';
import type { AgentAction, PlayerObservation } from './types';

function obsAt(roles: string, record: string[], ask: ScenarioAsk): PlayerObservation {
  return observationOf(buildScenario({ id: 'own99', cls: 'x', title: 'x', source: 'x', roles, record, ask, expect: [] } as ScenarioFixture));
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const FAIL: AgentAction = { type: 'quest_vote', vote: 'fail' };
const HIDE: AgentAction = { type: 'quest_vote', vote: 'success' };
// 刺客 1、莫甘娜 2、德 3、奧伯倫 4、派西 5、梅林 6；其他忠臣
const ROLES = '123456';
const r1Card = (seat: string, team = '178 234560+'): PlayerObservation => obsAt(ROLES, [], { kind: 'card', seat, team });

describe('redOwnCard99：開關', () => {
  it('預設關（基準線、舊表、三種真人桌都是 0）；旗標照位元讀', () => {
    expect(DEFAULT_AGENT_TUNING.redOwnCard99).toBe(0);
    expect(LEGACY_AGENT_TUNING.redOwnCard99).toBe(0);
    for (const type of ['weakHuman', 'avgHuman', 'strongHuman'] as const) expect(PROFILE_OVERRIDES[type]).not.toHaveProperty('redOwnCard99');
    expect(parseTuningFlag('redOwnCard99')).toEqual({ redOwnCard99: 1 });
    expect(parseTuningFlag('redOwnCard99=3')).toEqual({ redOwnCard99: 3 });
    expect(() => parseTuningFlag('redOwnCard99=4')).toThrow();
    expect(describeAgentTuning(T({ redOwnCard99: 1 }))).toContain('redOwnCard99=1');
    expect(describeAgentTuning(DEFAULT_AGENT_TUNING)).not.toContain('redOwnCard99');
  });

  it('關著：回傳殘差層換過的那一張（同一個物件）', () => {
    expect(engineRedCard99(T({}), r1Card('1'), HIDE, FAIL)).toBe(FAIL);
  });

  it('開著：紅方的任務牌照引擎那一張（兩個方向都一樣）；不是任務牌、不是紅方 → 不動', () => {
    const on = T({ redOwnCard99: 1 });
    expect(engineRedCard99(on, r1Card('1'), HIDE, FAIL)).toBe(HIDE);
    expect(engineRedCard99(on, r1Card('1'), FAIL, HIDE)).toBe(FAIL);
    expect(engineRedCard99(on, r1Card('1'), FAIL, FAIL)).toBe(FAIL);
    const vote: AgentAction = { type: 'team_vote', vote: true };
    const moved: AgentAction = { type: 'team_vote', vote: false };
    expect(engineRedCard99(on, r1Card('1'), vote, moved)).toBe(moved);
    expect(engineRedCard99(on, r1Card('7'), HIDE, FAIL)).toBe(FAIL);
  });
});

describe('redOwnCard99：接在 AI騎士 上', () => {
  // 兩層假的殘差層：不管什麼局面都說「出失敗」／都說「出成功」（偏差很大的正數／負數）。
  const layer = (bias: number): unknown => ({ version: 2, quest: Object.fromEntries(QUEST_FEATURES.map((f) => [f, f === 'bias' ? bias : 0])) });
  const alwaysFail = layer(40);
  const alwaysHide = layer(-40);
  const cardOf = (tuning: AgentTuning, o: PlayerObservation, l: unknown): string => {
    const a = buildKnightAgent(o.myPlayerId, tuning, l as never).act(o);
    return a.type === 'quest_vote' ? a.vote : a.type;
  };
  const engineOf = (tuning: AgentTuning, o: PlayerObservation): string => {
    const a = new HeuristicAgent(o.myPlayerId, undefined, undefined, tuning).act(o);
    return a.type === 'quest_vote' ? a.vote : a.type;
  };
  // 第 1 局落單的紅（刺客 1家、奧伯倫 4家），換每一種三人隊。
  const blues = '567890'.split('');
  const spots: PlayerObservation[] = [];
  for (const seat of ['1', '4']) {
    for (let i = 0; i < blues.length; i++) for (let j = i + 1; j < blues.length; j++) {
      const team = `${seat}${blues[i]}${blues[j]}`;
      spots.push(r1Card(seat, `${team} ${'1234567890'.split('').filter((c) => !team.includes(c)).join('')}+`));
    }
  }
  const off = T({ ...PROFILE_OVERRIDES.avgHuman });
  const on = T({ ...PROFILE_OVERRIDES.avgHuman, redOwnCard99: 1 });

  it('關著：殘差層說什麼就出什麼（取最大值，引擎那一張被蓋掉）', () => {
    for (const o of spots) {
      expect(cardOf(off, o, alwaysFail)).toBe('fail');
      expect(cardOf(off, o, alwaysHide)).toBe('success');
    }
  });

  it('開著：照引擎那一張，殘差層說什麼都不改', () => {
    for (const o of spots) {
      const engine = engineOf(on, o);
      expect(['fail', 'success']).toContain(engine);
      expect(cardOf(on, o, alwaysFail)).toBe(engine);
      expect(cardOf(on, o, alwaysHide)).toBe(engine);
    }
  });

  it('聽牌必出不受影響：藍方兩勝時落單的紅照出失敗', () => {
    const o = obsAt(ROLES, ['789 1234560+', 'ooo', '7890 123456+', 'oooo'], { kind: 'card', seat: '1', team: '1789 234560+' });
    expect(cardOf(on, o, alwaysHide)).toBe('fail');
    expect(cardOf(off, o, alwaysHide)).toBe('fail');
  });

  it('好人的牌、提議、投票不受影響', () => {
    const o = r1Card('7', '178 234560+');
    expect(cardOf(on, o, alwaysFail)).toBe('success');
  });
});

describe('redOwnCard99 位元 2：奧伯倫第 2 局 0:1、第 1 局自己不在隊上', () => {
  const on = T({ redOwnCard99: 2 });
  // 第 1 局 1家（刺客）在 178 上出失敗；第 2 局奧伯倫（4家）上每一種四人隊。
  const blues = '567890'.split('');
  const spots: PlayerObservation[] = [];
  for (let i = 0; i < blues.length; i++) for (let j = i + 1; j < blues.length; j++) for (let k = j + 1; k < blues.length; k++) {
    const team = `4${blues[i]}${blues[j]}${blues[k]}`;
    spots.push(obsAt(ROLES, ['178 234560+', 'oox'], { kind: 'card', seat: '4', team: `${team} ${'1234567890'.split('').filter((c) => !team.includes(c)).join('')}+` }));
  }

  it('要出失敗的牌照比例改成藏（大約 OBERON_R2_EXTRA_HIDE）；同一個局面每次一樣', () => {
    const hid = spots.filter((o) => oberonLateHide99(on, o, FAIL) !== FAIL);
    expect(hid.length).toBeGreaterThan(0);
    expect(hid.length).toBeLessThan(spots.length);
    expect(Math.abs(hid.length / spots.length - OBERON_R2_EXTRA_HIDE)).toBeLessThan(0.3);
    for (const o of hid) expect(oberonLateHide99(on, o, FAIL)).toEqual(HIDE);
    for (const o of spots) expect(oberonLateHide99(on, o, FAIL)).toEqual(oberonLateHide99(on, o, FAIL));
  });

  it('關著（或只開位元 1）、本來就要藏 → 同一個物件', () => {
    for (const o of spots) {
      expect(oberonLateHide99(T({}), o, FAIL)).toBe(FAIL);
      expect(oberonLateHide99(T({ redOwnCard99: 1 }), o, FAIL)).toBe(FAIL);
      expect(oberonLateHide99(on, o, HIDE)).toBe(HIDE);
    }
  });

  it('不適用的局面不動：不是奧伯倫、第 1 局自己在隊上、第 1 局成功（1:0）、第 3 局', () => {
    const team = '4567 123890+';
    // 刺客（1家）同一個局面
    expect(oberonLateHide99(on, obsAt(ROLES, ['478 123560+', 'oox'], { kind: 'card', seat: '1', team: '1567 234890+' }), FAIL)).toBe(FAIL);
    for (const o of [
      obsAt(ROLES, ['478 123560+', 'oox'], { kind: 'card', seat: '4', team }),
      obsAt(ROLES, ['178 234560+', 'ooo'], { kind: 'card', seat: '4', team }),
      obsAt(ROLES, ['178 234560+', 'oox', '5678 123490+', 'oooo'], { kind: 'card', seat: '4', team: '4569 123780+' }),
    ]) {
      // 每一種隊都不動（不只是剛好沒抽中）：換幾個隊確認
      expect(oberonLateHide99(on, o, FAIL)).toBe(FAIL);
    }
    for (const o of spots) {
      const r3 = { ...o, currentRound: 3 } as PlayerObservation;
      expect(oberonLateHide99(on, r3, FAIL)).toBe(FAIL);
    }
  });
});
