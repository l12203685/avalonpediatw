/**
 * 百科回報 #RNJ9B5DRC（2026-12-18，練習局）：「第一車藍車，所有AI依然不會根據場上狀況選擇合理拆車，導致第一車壞人只要選擇藏就能永生，
 * 0家即使為好人也會繼續被鐵咬，以及可以直接推測拆車者必為能力者」——11/26 同一則回報（第 85 回合，#209）的 `r1Split85` 只做了開關、沒進練習房。
 * 2026-12-18 起練習房開 `r1Split85=0.5`、`r1Split85Scope=2`（`humanProfile.ts` `PRACTICE_ROOM_READING`）：第 1 局的隊只要在之後任何一局整隊出任務又開紅，
 * 忠臣／派西當隊長就不再整隊照派，除非數學說它還是乾淨很多。梅林不在範圍內（位元 1 關）：梅林本來就會拆，開了反而讓「會拆的」和「不拆的」差更大。
 * 局面用情境題庫的寫法（`scenarioSuite.ts`）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from './AgentTuning';
import { overridesForTable, PROFILE_OVERRIDES } from './humanProfile';
import { answerScenario, buildScenario, type ScenarioFixture } from './scenarios/scenarioSuite';

// 紅：5 刺客、7 莫甘娜、8 莫德雷德、0 奧伯倫；9 派西、6 梅林；1–4 忠臣。
const fx = (roles: string, record: string[]): ScenarioFixture => ({ id: 'rnj9', cls: 'rnj9', title: '', source: '', roles, record, ask: { kind: 'team' }, expect: [] });
const practice = (): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) });
const plainTable = (): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...PROFILE_OVERRIDES.avgHuman });
const hasAll = (team: readonly number[] | undefined, core: readonly number[]): boolean => !!team && core.every((s) => team.includes(s));
const SEEDS = ['', 'a', 'b', 'c', 'd'];

describe('practice room: R1 team that rode along on a failed mission gets split (#RNJ9B5DRC)', () => {
  it('practice rooms carry r1Split85=0.5 with scope 2 (any earlier failed mission, Merlin left out); plain human tables and the baseline stay 0', () => {
    for (const type of ['weakHuman', 'avgHuman', 'strongHuman'] as const) {
      const p = overridesForTable(type, { practice: true });
      expect(p.r1Split85).toBe(0.5);
      expect(p.r1Split85Scope).toBe(2);
      expect(overridesForTable(type).r1Split85 ?? 0).toBe(0);
    }
    expect(DEFAULT_AGENT_TUNING.r1Split85).toBe(0);
    expect(overridesForTable('ai', { practice: true })).toEqual({});
  });

  // 第 1 局、第 2 局都是前 4 次被否決、第 5 次強制出隊。第 1 局 x 隊成功；第 2 局 x 隊＋0 家一張失敗；第 3 局 1 家（忠臣）當隊長。
  const R1 = (t: string) => ['128', '234', '345', '456', t, 'ooo'];
  const R2 = (t: string) => [`${t}6`, `${t}7`, `${t}8`, `${t}9`, `${t}0`, 'ooox'];
  const record = (t: string) => [...R1(t), ...R2(t)];
  const core = (t: string) => [...t].map(Number);

  it('loyal leader after the R1 team + 1 failed: the plain table still sends the whole R1 team, the practice room splits it', () => {
    const built = buildScenario(fx('578096', record('345')));
    for (const s of SEEDS) {
      // 回報的現象：一般真人桌讀法照派整個第 1 局的隊（3、4、5 家）
      expect(hasAll(answerScenario(built, plainTable(), s).team, core('345'))).toBe(true);
      // 練習房：不再整隊照派
      expect(hasAll(answerScenario(built, practice(), s).team, core('345'))).toBe(false);
    }
  });

  // 2026-12-19（#621 合併 main）：這一格在門檻上。拆開的隊裡唯一過得了隊長自己乾淨票（`goodCleanVote` 0.3、`ownVoteRejects`）的是 1345：
  // 讀法 19 是 0.301，每個動作只算一次（`loyalFlowView` 位元 32，預設 51）是 0.298，隊長自己會投反對的隊不派，於是照派 1235。
  // 這裡釘住 19 測拆車的流程（同 BlueRound26 的做法）；預設讀法下的拆車由上一題（345）和 ReportedGames1209（3458）守著。
  const practice19 = (): AgentTuning => ({ ...practice(), loyalFlowView: 19 });
  it('a red who hid on R1 (5 家刺客 on 235) no longer rides along forever: the practice-room loyal leader does not keep the whole R1 team', () => {
    const built = buildScenario(fx('578096', record('235')));
    for (const s of SEEDS) {
      expect(hasAll(answerScenario(built, plainTable(), s).team, core('235'))).toBe(true);
      expect(hasAll(answerScenario(built, practice19(), s).team, core('235'))).toBe(false);
    }
  });
});
