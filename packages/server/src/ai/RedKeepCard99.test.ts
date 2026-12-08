/**
 * `redKeepCard99`（RedKeepCard99.ts）：兩個相認的紅同隊時誰負責出失敗——這一局出過任務的照慣性，新進任務的從公開紀錄推隊友上次的牌。
 * 只有座位（0 = 10家）；局面是匿名的骨架。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { keepCard99, mateCard99, ownCard99, rememberCard99, resetKeepCard99 } from './RedKeepCard99';
import { PROFILE_OVERRIDES } from './humanProfile';
import type { AgentAction, PlayerObservation } from './types';

function obsAt(roles: string, record: string[], ask: ScenarioAsk): PlayerObservation {
  return observationOf(buildScenario({ id: 'keep99', cls: 'x', title: 'x', source: 'x', roles, record, ask, expect: [] } as ScenarioFixture));
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const FAIL: AgentAction = { type: 'quest_vote', vote: 'fail' };
const HIDE: AgentAction = { type: 'quest_vote', vote: 'success' };
// 刺客 1、莫甘娜 2、德 3、奧伯倫 4、派西 5、梅林 6；其他忠臣
const ROLES = '123456';
const card = (record: string[], seat: string, team: string): PlayerObservation => obsAt(ROLES, record, { kind: 'card', seat, team });
/** 第 1 局的隊：只有 `seat` 一個紅（＋7、8 兩個忠臣）。 */
const r1Team = (seat: string): string => `${seat}78 ${'1234569'.replace(seat, '')}0+`;
const R1_TWO = '147 235680+'; // 第 1 局：刺客 1、奧伯倫 4 同隊（互相看不到）
const R2_12 = '1290 345678+'; // 第 2 局：刺客 1、莫甘娜 2 同隊
const R2_23 = '2390 145678+'; // 第 2 局：莫甘娜 2、莫德雷德 3 同隊

beforeEach(() => resetKeepCard99());

describe('redKeepCard99：開關', () => {
  it('預設關（基準線、舊表、三種真人桌都是 0）；旗標照位元讀', () => {
    expect(DEFAULT_AGENT_TUNING.redKeepCard99).toBe(0);
    expect(LEGACY_AGENT_TUNING.redKeepCard99).toBe(0);
    for (const type of ['weakHuman', 'avgHuman', 'strongHuman'] as const) expect(PROFILE_OVERRIDES[type]).not.toHaveProperty('redKeepCard99');
    expect(parseTuningFlag('redKeepCard99')).toEqual({ redKeepCard99: 1 });
    expect(parseTuningFlag('redKeepCard99=7')).toEqual({ redKeepCard99: 7 });
    expect(() => parseTuningFlag('redKeepCard99=8')).toThrow();
    expect(describeAgentTuning(T({ redKeepCard99: 1 }))).toContain('redKeepCard99=1');
    expect(describeAgentTuning(DEFAULT_AGENT_TUNING)).not.toContain('redKeepCard99');
  });

  it('關著：同一個物件，也不記牌', () => {
    rememberCard99(T({}), card([], '2', r1Team('2')), HIDE);
    const o = card([r1Team('2'), 'oox'], '2', R2_12);
    expect(keepCard99(T({}), o, FAIL)).toBe(FAIL);
    // 沒記 → 一張失敗、隊上有不認得的人（可能是奧伯倫）→ 推不出自己出了什麼
    expect(ownCard99(o)).toBe('N');
  });
});

describe('redKeepCard99：推斷隊友上次的牌', () => {
  it('隊友上次那個任務 0 張失敗 → 藏（確定）', () => {
    expect(mateCard99(card([r1Team('1'), 'ooo'], '2', R2_12), 'P1')).toEqual({ card: 'H', seen: true, sure: true });
  });

  it('一張失敗、隊上有不認得的人（可能是奧伯倫出的）→ 推不出來；放寬時當成他出的（不確定）', () => {
    const o = card([r1Team('1'), 'oox'], '2', R2_12);
    expect(mateCard99(o, 'P1')).toEqual({ card: 'N', seen: true, sure: false });
    expect(mateCard99(o, 'P1', true)).toEqual({ card: 'F', seen: true, sure: false });
  });

  it('失敗張數比其他可能出的人還多 → 出（確定）', () => {
    // 第 1 局 147 兩張失敗（4家 是奧伯倫）：除了隊友，其他人最多一個奧伯倫 → 隊友一定出了
    expect(mateCard99(card([R1_TWO, 'oxx'], '2', R2_12), 'P1')).toEqual({ card: 'F', seen: true, sure: true });
  });

  it('隊友這一局還沒出過任務 → 沒有紀錄', () => {
    expect(mateCard99(card(['789 1234560+', 'ooo'], '2', R2_12), 'P1')).toEqual({ card: 'N', seen: false, sure: false });
  });

  it('自己也在那個任務上：扣掉自己出的那一張', () => {
    const on = T({ redKeepCard99: 1 });
    const t1 = '127 345680+';
    rememberCard99(on, card([], '2', t1), FAIL);
    // 一張失敗、是我出的 → 隊友藏了
    expect(mateCard99(card([t1, 'oox'], '2', R2_12), 'P1')).toEqual({ card: 'H', seen: true, sure: true });
    resetKeepCard99();
    rememberCard99(on, card([], '2', t1), HIDE);
    // 一張失敗、不是我出的、7家 可能是奧伯倫 → 推不出來
    expect(mateCard99(card([t1, 'oox'], '2', R2_12), 'P1').card).toBe('N');
  });
});

describe('redKeepCard99 位元 1：莫甘娜和一個認得的隊友同隊（位階法定不了的那一格）', () => {
  const on = T({ redKeepCard99: 1 });

  it('舊的照慣性：莫甘娜第 1 局藏過、隊友新進 → 第 2 局繼續藏', () => {
    rememberCard99(on, card([], '2', r1Team('2')), HIDE);
    const o = card([r1Team('2'), 'ooo'], '2', R2_12);
    expect(keepCard99(on, o, FAIL)).toEqual(HIDE);
    expect(keepCard99(on, o, HIDE)).toBe(HIDE);
  });

  it('舊的照慣性：莫甘娜第 1 局出過失敗、隊友新進 → 第 2 局繼續出', () => {
    rememberCard99(on, card([], '2', r1Team('2')), FAIL);
    expect(keepCard99(on, card([r1Team('2'), 'oox'], '2', R2_12), HIDE)).toEqual(FAIL);
  });

  it('新進的、隊友上次藏 → 由我決定：照引擎那一張（出或藏都不改）', () => {
    const o = card([r1Team('1'), 'ooo'], '2', R2_12);
    expect(keepCard99(on, o, FAIL)).toBe(FAIL);
    expect(keepCard99(on, o, HIDE)).toBe(HIDE);
  });

  it('新進的、隊友上次確定出了失敗 → 隊友會出，我藏', () => {
    expect(keepCard99(on, card([R1_TWO, 'oxx'], '2', R2_12), FAIL)).toEqual(HIDE);
  });

  it('新進的、推不出隊友上次的牌 → 照引擎；放寬（位元 4）才當成他出的', () => {
    const o = card([r1Team('1'), 'oox'], '2', R2_12);
    expect(keepCard99(on, o, FAIL)).toBe(FAIL);
    expect(keepCard99(T({ redKeepCard99: 5 }), o, FAIL)).toEqual(HIDE);
  });

  it('兩個人都還沒出過任務 → 照引擎', () => {
    const o = card(['789 1234560+', 'ooo'], '2', R2_12);
    expect(keepCard99(on, o, FAIL)).toBe(FAIL);
    expect(keepCard99(on, o, HIDE)).toBe(HIDE);
    expect(keepCard99(on, card([], '2', '127 345680+'), HIDE)).toBe(HIDE);
  });

  it('兩個人都出過任務：我出過、隊友藏過 → 我出；都藏過（衝突）→ 照引擎', () => {
    const t1 = '127 345680+';
    rememberCard99(on, card([], '2', t1), FAIL);
    expect(keepCard99(on, card([t1, 'oox'], '2', R2_12), HIDE)).toEqual(FAIL);
    resetKeepCard99();
    rememberCard99(on, card([], '2', t1), HIDE);
    const both = card([t1, 'ooo'], '2', R2_12);
    expect(keepCard99(on, both, FAIL)).toBe(FAIL);
    expect(keepCard99(on, both, HIDE)).toBe(HIDE);
  });

  it('位階法定得了的照位階法：刺客、莫德雷德和隊友同隊不動（沒有位元 2）', () => {
    rememberCard99(on, card([], '1', r1Team('1')), HIDE);
    expect(keepCard99(on, card([r1Team('1'), 'ooo'], '1', R2_12), FAIL)).toBe(FAIL);
    rememberCard99(on, card([], '3', r1Team('3')), FAIL);
    expect(keepCard99(on, card([r1Team('3'), 'oox'], '3', R2_23), HIDE)).toBe(HIDE);
  });

  it('落單的紅、奧伯倫、三個相認紅同隊 → 不適用（開到 7 也一樣）', () => {
    const all = T({ redKeepCard99: 7 });
    // 落單：莫甘娜第 1 局藏過，第 2 局隊上沒有認得的紅
    rememberCard99(all, card([], '2', r1Team('2')), HIDE);
    expect(keepCard99(all, card([r1Team('2'), 'ooo'], '2', '2790 134568+'), FAIL)).toBe(FAIL);
    // 奧伯倫
    rememberCard99(all, card([], '4', r1Team('4')), HIDE);
    expect(keepCard99(all, card([r1Team('4'), 'ooo'], '4', '1490 235678+'), FAIL)).toBe(FAIL);
    // 三個相認紅同隊
    expect(keepCard99(all, card([r1Team('2'), 'ooo'], '2', '1239 456780+'), FAIL)).toBe(FAIL);
  });

  it('不看座位：同一個莫甘娜坐在隊友前面或後面結果一樣', () => {
    for (const roles of ['123456', '213456']) {
      resetKeepCard99();
      const morgana = roles === '123456' ? '2' : '1';
      const t1 = `${morgana}78 ${'1234569'.replace(morgana, '')}0+`;
      rememberCard99(on, obsAt(roles, [], { kind: 'card', seat: morgana, team: t1 }), HIDE);
      const o = obsAt(roles, [t1, 'ooo'], { kind: 'card', seat: morgana, team: R2_12 });
      expect(keepCard99(on, o, FAIL)).toEqual(HIDE);
    }
  });
});

describe('redKeepCard99：鐵邏輯優先', () => {
  const on = T({ redKeepCard99: 1 });
  const wide = T({ redKeepCard99: 3 });
  const R3_12 = '1289 345670+';
  const R2_OB = '4789 123560+'; // 第 2 局：奧伯倫 4 ＋三個好人
  /** 第 1 局 `seat` 落單（結果 `r1`），第 2 局 789+0 四個好人成功（1:1 或 2:0 → 第 3 局）。 */
  const toR3 = (seat: string, r1: string): string[] => [r1Team(seat), r1, '7890 123456+', 'oooo', '0>9 o'];

  it('任一方聽牌 → 照引擎', () => {
    rememberCard99(on, card([], '2', r1Team('2')), HIDE);
    // 第 1、2 局都成功（藍方兩勝）
    const blue2 = card(toR3('2', 'ooo'), '2', R3_12);
    expect(keepCard99(on, blue2, FAIL)).toBe(FAIL);
  });

  it('第 3 局起隊上有紅至少一張失敗：新進的、隊友上次藏 → 一定出', () => {
    // 第 1 局 178 成功（隊友藏）、第 2 局奧伯倫那一隊失敗（1:1）
    const o = card([r1Team('1'), 'ooo', R2_OB, 'ooox', '0>9 o'], '2', R3_12);
    expect(mateCard99(o, 'P1').card).toBe('H');
    expect(keepCard99(on, o, HIDE)).toEqual(FAIL);
  });

  it('第 3 局起：舊的藏過，隊友不在這個機制裡（只有位元 1）→ 照引擎；隊友也在（位元 2）而且看得出我藏過 → 繼續藏', () => {
    const rec = [r1Team('2'), 'ooo', R2_OB, 'ooox', '0>9 o'];
    for (const t of [on, wide]) rememberCard99(t, card([], '2', r1Team('2')), HIDE);
    const o = card(rec, '2', R3_12);
    expect(keepCard99(on, o, FAIL)).toBe(FAIL);
    expect(keepCard99(wide, o, FAIL)).toEqual(HIDE);
    // 同一個局面的刺客（新進、隊友上次藏）：位元 2 → 第 3 局一定出
    expect(keepCard99(wide, card(rec, '1', R3_12), HIDE)).toEqual(FAIL);
  });

  it('第 3 局起：推斷不確定（放寬）時不靠隊友，照引擎', () => {
    const rec = [r1Team('1'), 'oox', '7890 123456+', 'oooo', '0>9 o'];
    const o = card(rec, '2', R3_12);
    expect(keepCard99(T({ redKeepCard99: 7 }), o, FAIL)).toBe(FAIL);
  });
});

describe('redKeepCard99 位元 2：推廣到刺客、莫德雷德（只量測）', () => {
  const wide = T({ redKeepCard99: 3 });

  it('舊的照慣性（蓋過位階法）：刺客藏過繼續藏、莫德雷德出過繼續出', () => {
    rememberCard99(wide, card([], '1', r1Team('1')), HIDE);
    expect(keepCard99(wide, card([r1Team('1'), 'ooo'], '1', R2_12), FAIL)).toEqual(HIDE);
    rememberCard99(wide, card([], '3', r1Team('3')), FAIL);
    expect(keepCard99(wide, card([r1Team('3'), 'oox'], '3', R2_23), HIDE)).toEqual(FAIL);
  });

  it('只開位元 2（沒有位元 1）：隊友可能是不在範圍裡的莫甘娜 → 第 3 局起舊的藏過也不靠隊友，照引擎', () => {
    const only2 = T({ redKeepCard99: 2 });
    // 第 1 局刺客 1 落單藏了（0 張失敗）、第 2 局奧伯倫那一隊失敗；第 3 局刺客（舊的）和莫甘娜（新進的）同隊
    const rec = [r1Team('1'), 'ooo', '4789 123560+', 'ooox', '0>9 o'];
    for (const t of [only2, wide]) rememberCard99(t, card([], '1', r1Team('1')), HIDE);
    const o = card(rec, '1', '1289 345670+');
    expect(keepCard99(only2, o, FAIL)).toBe(FAIL);
    // 對照：=3 時兩個人都在機制裡，莫甘娜看得出刺客藏過、第 3 局一定出 → 刺客繼續藏
    expect(keepCard99(wide, o, FAIL)).toEqual(HIDE);
  });

  it('新進的刺客、隊友上次確定出了 → 藏', () => {
    expect(keepCard99(wide, card(['247 135680+', 'oxx'], '1', R2_12), FAIL)).toEqual(HIDE);
  });
});
