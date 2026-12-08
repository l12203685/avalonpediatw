/**
 * `redKeepCard99`（RedKeepCard99.ts）：紅方照自己這一局最近一次出任務時出的牌——出過失敗照出、藏過照藏；各自判斷，不看座位、不靠隊友。
 * 只有座位（0 = 10家）；局面是匿名的骨架。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { keepCard99, ownCard99, rememberCard99, resetKeepCard99 } from './RedKeepCard99';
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
const R1_TEAM = '178 234560+';
/** 1家（刺客）第 1 局在 178 上出牌的那一刻。 */
const r1Card = (seat = '1'): PlayerObservation => obsAt(ROLES, [], { kind: 'card', seat, team: R1_TEAM });
/** 第 1 局 178 出完（`result`），第 2 局 `team` 出任務、問 `seat` 的牌。 */
const r2Card = (result: string, seat: string, team: string): PlayerObservation => obsAt(ROLES, [R1_TEAM, result], { kind: 'card', seat, team });

beforeEach(() => resetKeepCard99());

describe('redKeepCard99：開關', () => {
  it('預設關（基準線、舊表、三種真人桌都是 0）；旗標照位元讀', () => {
    expect(DEFAULT_AGENT_TUNING.redKeepCard99).toBe(0);
    expect(LEGACY_AGENT_TUNING.redKeepCard99).toBe(0);
    for (const type of ['weakHuman', 'avgHuman', 'strongHuman'] as const) expect(PROFILE_OVERRIDES[type]).not.toHaveProperty('redKeepCard99');
    expect(parseTuningFlag('redKeepCard99')).toEqual({ redKeepCard99: 3 });
    expect(parseTuningFlag('redKeepCard99=7')).toEqual({ redKeepCard99: 7 });
    expect(() => parseTuningFlag('redKeepCard99=8')).toThrow();
    expect(describeAgentTuning(T({ redKeepCard99: 3 }))).toContain('redKeepCard99=3');
    expect(describeAgentTuning(DEFAULT_AGENT_TUNING)).not.toContain('redKeepCard99');
  });

  it('關著：同一個物件，也不記牌', () => {
    rememberCard99(T({}), r1Card(), HIDE);
    const o = r2Card('ooo', '1', '1790 234568+');
    expect(keepCard99(T({}), o, FAIL)).toBe(FAIL);
    // 沒記 → 開著的人回頭查不到，只剩公開紀錄（0 張失敗 → 一定藏了）
    resetKeepCard99();
    expect(ownCard99(o)).toBe('H');
  });
});

describe('redKeepCard99：落單的紅（位元 1）', () => {
  it('藏過照藏：第 1 局出成功，第 2 局引擎要出失敗 → 改出成功', () => {
    const on = T({ redKeepCard99: 1 });
    rememberCard99(on, r1Card(), HIDE);
    const o = r2Card('ooo', '1', '1790 234568+');
    expect(ownCard99(o)).toBe('H');
    expect(keepCard99(on, o, FAIL)).toEqual(HIDE);
    expect(keepCard99(on, o, HIDE)).toBe(HIDE);
  });

  it('出過照出：第 1 局出失敗，第 2 局引擎要藏 → 改出失敗', () => {
    const on = T({ redKeepCard99: 1 });
    rememberCard99(on, r1Card(), FAIL);
    const o = r2Card('oox', '1', '1790 234568+');
    expect(ownCard99(o)).toBe('F');
    expect(keepCard99(on, o, HIDE)).toEqual(FAIL);
  });

  it('看的是自己的牌，不是公開紀錄：隊上有一張失敗但自己藏了（奧伯倫出的）→ 照藏', () => {
    const on = T({ redKeepCard99: 1 });
    const r1 = obsAt(ROLES, [], { kind: 'card', seat: '1', team: '147 235680+' });
    rememberCard99(on, r1, HIDE);
    const o = obsAt(ROLES, ['147 235680+', 'oox'], { kind: 'card', seat: '1', team: '1790 234568+' });
    expect(ownCard99(o)).toBe('H');
    expect(keepCard99(on, o, FAIL)).toEqual(HIDE);
  });

  it('奧伯倫看不到隊友，永遠算落單', () => {
    const on = T({ redKeepCard99: 1 });
    const r1 = obsAt(ROLES, [], { kind: 'card', seat: '4', team: '478 123560+' });
    rememberCard99(on, r1, FAIL);
    const o = obsAt(ROLES, ['478 123560+', 'oox'], { kind: 'card', seat: '4', team: '1490 235678+' });
    expect(keepCard99(on, o, HIDE)).toEqual(FAIL);
  });

  it('這一局還沒出過任務 → 照引擎', () => {
    const on = T({ redKeepCard99: 7 });
    const o = obsAt(ROLES, ['789 1234560+', 'ooo'], { kind: 'card', seat: '1', team: '1790 234568+' });
    expect(ownCard99(o)).toBe('N');
    expect(keepCard99(on, o, FAIL)).toBe(FAIL);
    expect(keepCard99(on, r1Card(), HIDE)).toBe(HIDE);
  });

  it('另一局記的牌對不到這一局（鍵裡有到那一刻為止的公開紀錄）', () => {
    const on = T({ redKeepCard99: 1 });
    rememberCard99(on, obsAt(ROLES, [], { kind: 'card', seat: '1', team: '178 23456+' }), HIDE);
    // 這一局第 1 局的票不一樣（0家 也外白）：查不到 → 公開紀錄：一張失敗、隊上其他人可能有奧伯倫 → 推不出來
    const o = r2Card('oox', '1', '1790 234568+');
    expect(ownCard99(o)).toBe('N');
    expect(keepCard99(on, o, HIDE)).toBe(HIDE);
  });

  it('沒有記到牌時退回公開紀錄：失敗張數比其他可能是紅的人還多 → 一定出了', () => {
    const on = T({ redKeepCard99: 1 });
    // 第 1 局 147 兩張失敗（4家 是奧伯倫）：1家 認得的隊友不在隊上，其他人最多一個奧伯倫 → 1家 一定出了
    const o = obsAt(ROLES, ['147 235680+', 'oxx'], { kind: 'card', seat: '1', team: '1790 234568+' });
    expect(ownCard99(o)).toBe('F');
    expect(keepCard99(on, o, HIDE)).toEqual(FAIL);
  });
});

describe('redKeepCard99：鐵邏輯優先', () => {
  it('任一方聽牌、要兩張失敗的任務 → 照引擎', () => {
    const on = T({ redKeepCard99: 7 });
    rememberCard99(on, r1Card(), HIDE);
    // 藍方兩勝（第 3 局 0:2）：一定照引擎
    const blue2 = obsAt(ROLES, [R1_TEAM, 'ooo', '1790 234568+', 'oooo', '0>9 o'], { kind: 'card', seat: '1', team: '1789 234560+' });
    rememberCard99(on, obsAt(ROLES, [R1_TEAM, 'ooo'], { kind: 'card', seat: '1', team: '1790 234568+' }), HIDE);
    expect(keepCard99(on, blue2, FAIL)).toBe(FAIL);
    // 紅方兩勝：一定照引擎
    const red2 = obsAt(ROLES, [R1_TEAM, 'oox', '1790 234568+', 'ooox', '0>9 o'], { kind: 'card', seat: '1', team: '1789 234560+' });
    expect(keepCard99(on, red2, HIDE)).toBe(HIDE);
  });

  it('藏過照藏只到第 2 局；位元 4 才到第 3 局。出過照出每一局都算', () => {
    const rec = [R1_TEAM, 'oox', '1790 234568+', 'oooo', '0>9 o'];
    const r2 = obsAt(ROLES, [R1_TEAM, 'oox'], { kind: 'card', seat: '1', team: '1790 234568+' });
    const r3 = obsAt(ROLES, rec, { kind: 'card', seat: '1', team: '1789 234560+' });
    for (const mode of [1, 5]) {
      resetKeepCard99();
      const on = T({ redKeepCard99: mode });
      rememberCard99(on, r2, HIDE);
      expect(ownCard99(r3)).toBe('H');
      if (mode === 1) expect(keepCard99(on, r3, FAIL)).toBe(FAIL);
      else expect(keepCard99(on, r3, FAIL)).toEqual(HIDE);
    }
    resetKeepCard99();
    const on = T({ redKeepCard99: 1 });
    rememberCard99(on, r2, FAIL);
    expect(keepCard99(on, r3, HIDE)).toEqual(FAIL);
  });
});

describe('redKeepCard99：相認紅同隊（位元 2）', () => {
  it('位階法定得了的照位階法：刺客、莫德雷德和隊友同隊不動；莫甘娜和一個隊友同隊才看自己的牌', () => {
    const on = T({ redKeepCard99: 3 });
    // 第 1 局 127：刺客 1、莫甘娜 2 都在；兩個人各記各的
    const t1 = '127 345680+';
    rememberCard99(on, obsAt(ROLES, [], { kind: 'card', seat: '1', team: t1 }), HIDE);
    rememberCard99(on, obsAt(ROLES, [], { kind: 'card', seat: '2', team: t1 }), FAIL);
    const rec = [t1, 'oox'];
    const a = obsAt(ROLES, rec, { kind: 'card', seat: '1', team: '1290 345678+' });
    const m = obsAt(ROLES, rec, { kind: 'card', seat: '2', team: '1290 345678+' });
    expect(keepCard99(on, a, FAIL)).toBe(FAIL); // 刺客：位階法
    expect(keepCard99(on, m, HIDE)).toEqual(FAIL); // 莫甘娜：出過照出
    expect(keepCard99(T({ redKeepCard99: 1 }), m, HIDE)).toBe(HIDE); // 沒有位元 2 → 不動
    // 莫德雷德 3 和隊友同隊：位階法
    rememberCard99(on, obsAt(ROLES, [], { kind: 'card', seat: '3', team: '378 124560+' }), FAIL);
    const d = obsAt(ROLES, ['378 124560+', 'oox'], { kind: 'card', seat: '3', team: '1390 245678+' });
    expect(keepCard99(on, d, HIDE)).toBe(HIDE);
  });

  it('不看座位：同一個莫甘娜坐在隊友前面或後面結果一樣', () => {
    const on = T({ redKeepCard99: 3 });
    for (const roles of ['123456', '213456']) {
      resetKeepCard99();
      const morgana = roles === '123456' ? '2' : '1';
      const t1 = '127 345680+';
      rememberCard99(on, obsAt(roles, [], { kind: 'card', seat: morgana, team: t1 }), HIDE);
      const o = obsAt(roles, [t1, 'ooo'], { kind: 'card', seat: morgana, team: '1290 345678+' });
      expect(keepCard99(on, o, FAIL)).toEqual(HIDE);
    }
  });
});
