/**
 * 12/09 回報的兩局（遊戲 A、遊戲 B）與站長 2026-12-10 的兩個裁定：
 *   (1) 只靠任務撐住的偏紅／偏藍，之後的任務或湖可以讓它退回中立——站長答「改」（只對這個情況蓋過 12/05 的「機率飄不換格」；
 *       只准退回中立、不准升級；鐵格、結論層、鐵邏輯模組的格子不動；`SpectrumMachine.ts`）。
 *   (2) 尾家外白成立時，共識層不強制反對——站長答「尾家外白優先」（`ConsensusTeam.consensusActRB`）。
 *
 * 只斷言邏輯（格子、派出的隊、票有沒有被強制改掉），不斷言輸贏：0 家真的是紅時，把 0 派上隊會輸（設計稿的 S3）。
 * 角色配置只是示意：忠臣的決策只看公開紀錄、和角色配置無關。遊戲 B 的 `482019` 裡 0 家是奧伯倫、`486217` 裡 0 家是好人，
 * 都不能當成「派 0 會贏」的證據。
 * 遊戲 B 回歸用練習房的設定（`overridesForTable('avgHuman', { practice: true })`）：練習房的機器人是這個設定，預設設定重播對不上牌譜。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../ai/AgentTuning';
import { overridesForTable } from '../ai/humanProfile';
import { HeuristicAgent } from '../ai/HeuristicAgent';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from '../ai/scenarios/scenarioSuite';
import { withSeededRandom } from '../ai/benchmark/agreement';
import { buildReplayObservation, seatId } from '../ai/benchmark/replayObservation';
import { consensusActRB, machineOf, teamViolates } from '../ai/consensus/ConsensusTeam';
import { loyalTailWhiteNow } from '../ai/GoodVoteAlt';
import type { PlayerObservation } from '../ai/types';

const PRACTICE: AgentTuning = { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) };
const DEFAULT: AgentTuning = { ...DEFAULT_AGENT_TUNING };
const SEEDS = ['s1', 's2', 's3', 's4'];

const R1 = ['178', '269', '367', '468', '568', 'ooo'];
const R2 = ['4568', '5678', '4568', '5689', '5680', 'ooox'];
const R3B = ['1458', '2569', '3568', '4567', '4568', 'ooxx'];
/** 遊戲 B：第 4 局開始前（第 3 局 ooxx、第二湖 5 驗 9 說好）。 */
const PRE_B = [...R1, ...R2, '0>5 o', ...R3B, '5>9 o'];
/** 遊戲 A：第 3 局第 3 次提議前（3 家派）。 */
const PRE_A = [...R1, ...R2, '0>5 o', '1458', '2569'];

function built(roles: string, record: string[], ask: ScenarioAsk): ReturnType<typeof buildScenario> {
  return buildScenario({ id: 'rg1209', cls: 'x', title: 'x', source: 'x', roles, record, ask, expect: [] } as ScenarioFixture);
}
const seat = (id: string): string => (id === 'P10' ? '0' : id.replace('P', ''));
const sorted = (ids: readonly string[]): string => ids.map(seat).sort().join('');

/** 這個座位的實際動作（`HeuristicAgent.act`：含共識層、鐵邏輯），每個種子一份。 */
function acts(roles: string, record: string[], ask: ScenarioAsk, tuning: AgentTuning): ReturnType<HeuristicAgent['act']>[] {
  const b = built(roles, record, ask);
  const obs = observationOf(b);
  return SEEDS.map((s) => {
    const a = new HeuristicAgent(seatId(b.seat), undefined, undefined, { ...tuning });
    a.onGameStart(buildReplayObservation(b.game, b.seat, { kind: 'team_select', proposal: 0 }));
    return withSeededRandom(`rg1209|${s}`, () => a.act(obs));
  });
}
function teams(roles: string, record: string[], s: string, tuning: AgentTuning): string[] {
  return acts(roles, record, { kind: 'team', seat: s }, tuning).map((x) => (x.type === 'team_select' ? sorted(x.teamIds) : '?'));
}
function votes(roles: string, record: string[], s: string, team: string, tuning: AgentTuning): boolean[] {
  return acts(roles, record, { kind: 'vote', seat: s, team }, tuning).map((x) => (x.type === 'team_vote' ? x.vote : false));
}
function obsOf(roles: string, record: string[], ask: ScenarioAsk): PlayerObservation {
  return observationOf(built(roles, record, ask));
}
function binOf(tuning: AgentTuning, obs: PlayerObservation, id: string): string | undefined {
  return machineOf(tuning, obs, 'loyal').seats.get(id)?.bin;
}

describe('遊戲 B 第 4 局：0 家只靠任務 2 撐住的偏紅，第 3 局 ooxx 之後退回中立（裁定 1）', () => {
  for (const [name, tuning] of [['練習房', PRACTICE], ['預設', DEFAULT]] as const) {
    it(`${name}：6 家、7 家的格子裡 0 是中立，換格記在 history（只靠任務撐住）`, () => {
      for (const [rec, s] of [[PRE_B, '6'], [[...PRE_B, '25679 5-'], '7']] as const) {
        const obs = obsOf('482019', [...rec], { kind: 'team', seat: s });
        const m = machineOf(tuning, obs, 'loyal');
        const zero = m.seats.get('P10')!;
        expect(zero.bin).toBe('neutral');
        expect(zero.red).toEqual(['Q:2']);
        expect(m.history.some((h) => h.seat === 'P10' && h.from === 'leanRed' && h.to === 'neutral' && h.trigger.includes('只靠任務撐住'))).toBe(true);
        // 有行為來源的偏紅不動（6 家看 4 家）
        expect(m.seats.get('P4')!.bin).toBe('leanRed');
      }
    });

    it(`${name}：6 家、7 家派的第 4 局隊含 0、不含偏紅的 4`, () => {
      for (const t of [...teams('482019', PRE_B, '6', tuning), ...teams('482019', [...PRE_B, '25679 5-'], '7', tuning)]) {
        expect(t).toContain('0');
        expect(t).not.toContain('4');
      }
    });
  }

  it('練習房：6 家派 02569、7 家派 05679（修正前是牌譜上的 25679、25679）', () => {
    expect(new Set(teams('482019', PRE_B, '6', PRACTICE))).toEqual(new Set(['02569']));
    expect(new Set(teams('482019', [...PRE_B, '25679 5-'], '7', PRACTICE))).toEqual(new Set(['05679']));
  });

  it('連帶效應 L:P10：0 退回中立後，「0 湖 5 說好」變成 5 的藍來源；預設設定下還讓「4 家派過 5」這個行為紅來源作廢（7 家的格子）', () => {
    const obs = obsOf('482019', [...PRE_B, '25679 5-'], { kind: 'team', seat: '7' });
    for (const tuning of [PRACTICE, DEFAULT]) {
      const five = machineOf(tuning, obs, 'loyal').seats.get('P5')!;
      expect(five.blue).toContain('L:P10');
      expect(five.red).not.toContain('T:P4');
      expect(five.bin).toBe('neutral');
    }
    // 練習房設定下 4 家派 5 本來就不是來源；預設設定下是，被一致的湖（只有藍）作廢
    expect(machineOf(DEFAULT, obs, 'loyal').seats.get('P5')!.voided ?? []).toContain('T:P4');
  });
});

describe('遊戲 B 第 4 局第 4 次提議：梅林 7 家對 01579 不再被共識層強制反對', () => {
  const rec = [...PRE_B, '25679 5-', '25679 5-', '25789'];
  for (const [name, tuning] of [['練習房', PRACTICE], ['預設', DEFAULT]] as const) {
    it(`${name}：梅林用的公開格子裡 0 不在偏紅，01579 不違反共識層；實際投贊成`, () => {
      const obs = obsOf('486217', rec, { kind: 'vote', seat: '7', team: '01579' });
      expect(obs.myRole).toBe('merlin');
      expect((obs.failCount ?? 0) + 1).toBe(4);
      const m = machineOf(tuning, obs, 'merlin');
      expect(m.seats.get('P10')!.bin).toBe('neutral');
      expect(teamViolates(m, obs.proposedTeam ?? [], obs.currentLeader ?? '', obs.myPlayerId)).toBe(false);
      for (const v of votes('486217', rec, '7', '01579', tuning)) expect(v).toBe(true);
    });
  }
});

describe('不該受影響的局面', () => {
  for (const [name, tuning] of [['練習房', PRACTICE], ['預設', DEFAULT]] as const) {
    it(`${name}：遊戲 A 的 3 家照樣派 3568（還沒有新的任務結果，0 留在偏紅）`, () => {
      expect(binOf(tuning, obsOf('482019', PRE_A, { kind: 'team', seat: '3' }), 'P10')).toBe('leanRed');
      for (const t of teams('482019', PRE_A, '3', tuning)) expect(t).toBe('3568');
    });
  }

  // S1／S2：遊戲 A 的變形（3568 帶 1、2、7、9 的隊外贊成通過），4 家（忠臣）派第 4 局。角色配置 `682019` 只為了讓 4 家是忠臣（示意）。
  const S_PRE = [...PRE_A, '3568 1+ 2+ 7+ 9+'];
  it('S1（3568 出一張失敗）：0 的後驗掉到 0.6 以下，退回中立，4 家的隊帶 0（修正前 34578）', () => {
    const rec = [...S_PRE, 'ooox'];
    const obs = obsOf('682019', rec, { kind: 'team', seat: '4' });
    expect(obs.myRole).toBe('loyal');
    expect(binOf(DEFAULT, obs, 'P10')).toBe('neutral');
    for (const t of teams('682019', rec, '4', DEFAULT)) expect(t).toBe('03457');
  });
  it('S2（3568 全成功）：0 的後驗更高，留在偏紅，4 家照樣派 34568', () => {
    const rec = [...S_PRE, 'oooo'];
    expect(binOf(DEFAULT, obsOf('682019', rec, { kind: 'team', seat: '4' }), 'P10')).toBe('leanRed');
    for (const t of teams('682019', rec, '4', DEFAULT)) expect(t).toBe('34568');
  });

  it('只准退回中立、不准升級：任務 3 把 0 退回中立（0.59）後，之後的湖把後驗拉回 0.78 也不會回到偏紅', () => {
    const obs = obsOf('682019', [...PRE_A, '3568 1+ 2+', 'ooox', '5>2 o'], { kind: 'team', seat: '4' });
    const m = machineOf(DEFAULT, obs, 'loyal');
    const zero = m.seats.get('P10')!;
    expect(zero.pRed).toBeGreaterThan(0.7);
    expect(zero.bin).toBe('neutral');
    expect(m.history.filter((h) => h.seat === 'P10').map((h) => h.to)).toEqual(['leanRed', 'neutral']);
  });
});

describe('尾家外白優先（裁定 2）', () => {
  // 第 1 局 456 出兩張失敗（4、5、6 裡兩紅）；第 2 局第 1 次提議被否決，第 2 次 3 家派 4789，尾家（第 5 次）是 6 家。
  // 角色配置 `450819` 只為了讓第 1 局的兩張失敗成立（示意）。這個局面練習房設定不開尾家外白，所以用預設設定。
  const rec = ['456 1+ 2+ 3+', 'oxx', '1237'];
  it('7 家（忠臣，在隊上）：尾家外白成立、隊上有偏紅 → 共識層不強制反對，實際投贊成', () => {
    const obs = obsOf('450819', rec, { kind: 'vote', seat: '7', team: '4789' });
    expect(obs.myRole).toBe('loyal');
    expect((obs.failCount ?? 0) + 1).toBe(2);
    expect(teamViolates(machineOf(DEFAULT, obs, 'loyal'), obs.proposedTeam ?? [], obs.currentLeader ?? '', obs.myPlayerId)).toBe(true);
    expect(loyalTailWhiteNow(DEFAULT, obs)).toBe(true);
    expect(consensusActRB(DEFAULT, obs, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: true });
    for (const v of votes('450819', rec, '7', '4789', DEFAULT)) expect(v).toBe(true);
  });
  it('對照：3 家（隊長、不在隊上）尾家外白不成立 → 照舊強制反對', () => {
    const obs = obsOf('450819', rec, { kind: 'vote', seat: '3', team: '4789' });
    expect(loyalTailWhiteNow(DEFAULT, obs)).toBe(false);
    expect(consensusActRB(DEFAULT, obs, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: false });
    for (const v of votes('450819', rec, '3', '4789', DEFAULT)) expect(v).toBe(false);
  });
});
