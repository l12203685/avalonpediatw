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
import { consensusActRB, consensusStats, machineOf, teamViolates } from '../ai/consensus/ConsensusTeam';
import { machineStats } from '../ai/consensus/SpectrumMachine';
import { loyalTailWhiteNow, mpTailWhiteNow } from '../ai/GoodVoteAlt';
import { gateOptionsFrom, goodVoteGate } from '../ai/LogicGates';
import { loyalTailWhiteFires, mpTailWhiteFires } from '../ai/TailWhiteFires';
import type { PlayerObservation } from '../ai/types';

const PRACTICE: AgentTuning = { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) };
const DEFAULT: AgentTuning = { ...DEFAULT_AGENT_TUNING };
/**
 * 忠臣視角（`loyalFlowView`，docs/ai/LOYAL_VIEW.md）關掉的預設設定。下面幾個測試驗的是格子機（`SpectrumMachine`）的換格規則、
 * 共識層的尾家外白豁免——這些規則本身和「怎麼讀派票」無關；它們的局面是照忠臣視角之前的後驗搭出來的（例如「任務 3 把 0 退回中立（0.59）」、
 * 「尾家 7 家後驗 0.77」、「1 在第 2 局失敗時還有非任務的藍來源」）。忠臣視角開著時同一份牌譜的後驗不同，局面的前提就不成立
 * （例如第 2 局失敗後 1 的後驗掉到 0.36，那時 1 的藍來源只有任務 1，照規則先退回中立、湖之後才回到偏藍——規則照樣對，只是不是這一題要驗的情形）。
 * 所以只在這幾個測試把 `loyalFlowView` 釘成 0，讓局面的前提照舊成立；規則本身沒有改。
 * 2026-12-24 一把尺（`ironRuler`、`ironReadBelief`、機器人桌的 `missionRole56`，#678）同樣移動格子和後驗，一起釘成 0。
 * 第 3 局起好人的票現在由 `tailFirstVote`（#678）決定、五格規則整個讓開；這幾題驗的是五格規則自己的豁免，所以一起釘成 0。
 */
const FLOW0: AgentTuning = { ...DEFAULT_AGENT_TUNING, loyalFlowView: 0, evidenceOnce: 0, tailFirstVote: 0, ironRuler: 0, ironReadBelief: 0, missionRole56: 0 };
/** 2026-12-24 一份證據只算一次（`evidenceOnce`，#678）同樣會移動後驗：S1 的 0 家照樣退回中立，但最乾淨的隊換了人；派隊的逐字比對照這個設定驗。 */
const EACH: AgentTuning = { ...DEFAULT_AGENT_TUNING, evidenceOnce: 0 };
const SEEDS = ['s1', 's2', 's3', 's4'];
/**
 * 遊戲 B 的第 4 局、S1 都是 1:2（紅方兩勝、這局要兩張失敗）。2026-12-14 起忠臣在這一格照「最多一個不確定的人」挑隊（`r4MatchPoint`，
 * 百科〈聽牌與決勝局〉wiki-207【邏輯】【經驗】「不讓兩個壞人同車」），不再挑「最乾淨」的隊。下面派隊的逐字比對驗的是裁定 1 的格子
 * （0 退回中立之後能上隊），是照最乾淨的派法搭出來的，所以那幾個比對把 `r4MatchPoint` 釘成 0；新的派法另外驗（不派偏紅、不讓自己
 * 兩張失敗那隊的人兩個同車）。
 */
const MP0 = (t: AgentTuning): AgentTuning => ({ ...t, r4MatchPoint: 0, teamFloor: 0 }); // 這幾題只看五格那一步，後面的整隊檢查都關掉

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

    it(`${name}：6 家、7 家派的第 4 局隊含 0、不含偏紅的 4（最乾淨的派法）`, () => {
      for (const t of [...teams('482019', PRE_B, '6', MP0(tuning)), ...teams('482019', [...PRE_B, '25679 5-'], '7', MP0(tuning))]) {
        expect(t).toContain('0');
        expect(t).not.toContain('4');
      }
    });

    it(`${name}：1:2 的派法（最多一個不確定）——不派偏紅的 4；6 家自己出過兩張失敗的 4568，4、5、8 最多上一個`, () => {
      for (const t of teams('482019', PRE_B, '6', tuning)) {
        expect(t).not.toContain('4');
        expect([...'458'].filter((x) => t.includes(x)).length).toBeLessThanOrEqual(1);
      }
      for (const t of teams('482019', [...PRE_B, '25679 5-'], '7', tuning)) expect(t).not.toContain('4');
    });
  }

  it('練習房：6 家派 02569、7 家派 05679（修正前是牌譜上的 25679、25679）', () => {
    expect(new Set(teams('482019', PRE_B, '6', MP0(PRACTICE)))).toEqual(new Set(['02569']));
    expect(new Set(teams('482019', [...PRE_B, '25679 5-'], '7', MP0(PRACTICE)))).toEqual(new Set(['05679']));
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
    // 2026-12-17 起忠臣照區間判斷法派隊（`loyalInterval=3`）：3568 只在「468 至少二壞」那條路上一定有壞人，兩條路一起看比守住兩條路的 3569 可靠得多（容錯的例外），預設照舊派 3568（練習房 12-18 改了，見下一段）。
    // 2026-12-18 百科回報 #RNJ9B5DRC：練習房開 `r1Split85`（`humanProfile.ts` `PRACTICE_ROOM_READING`）。第 1 局 568 成功、第 2 局 5680 整隊在上面開紅，
    // 練習房的 3 家忠臣不再整隊照派 568，改派 3458（仍不帶 0）；預設照舊 3568。
    const want = name === '練習房' ? '3458' : '3568';
    it(`${name}：遊戲 A 的 3 家照樣派 ${want}（還沒有新的任務結果，0 留在偏紅、不上隊）`, () => {
      expect(binOf(tuning, obsOf('482019', PRE_A, { kind: 'team', seat: '3' }), 'P10')).toBe('leanRed');
      for (const t of teams('482019', PRE_A, '3', tuning)) expect(t).toBe(want);
    });
  }

  // S1／S2：遊戲 A 的變形（3568 帶 1、2、7、9 的隊外贊成通過），4 家（忠臣）派第 4 局。角色配置 `682019` 只為了讓 4 家是忠臣（示意）。
  const S_PRE = [...PRE_A, '3568 1+ 2+ 7+ 9+'];
  it('S1（3568 出一張失敗）：0 的後驗掉到 0.6 以下，退回中立，4 家的隊帶 0（修正前 34578）', () => {
    const rec = [...S_PRE, 'ooox'];
    const obs = obsOf('682019', rec, { kind: 'team', seat: '4' });
    expect(obs.myRole).toBe('loyal');
    expect(binOf(DEFAULT, obs, 'P10')).toBe('neutral');
    for (const t of teams('682019', rec, '4', MP0(EACH))) expect(t).toBe('03457');
  });
  it('S2（3568 全成功）：0 的後驗更高，留在偏紅，4 家照樣派 34568', () => {
    const rec = [...S_PRE, 'oooo'];
    const obs = obsOf('682019', rec, { kind: 'team', seat: '4' });
    // 2026-12-24 `missionRole56` 機器人桌也開（#678）：第 2 局之後 0 剛好不到偏紅的線，之後沒有新的來源就不換格；0 還是後驗最像紅的，派的隊不變。
    expect(binOf({ ...DEFAULT, missionRole56: 0 }, obs, 'P10')).toBe('leanRed');
    const now = [...machineOf(DEFAULT, obs, 'loyal').seats.values()].sort((a, b) => b.pRed - a.pRed);
    expect(now[0].id).toBe('P10');
    for (const t of teams('682019', rec, '4', DEFAULT)) expect(t).toBe('34568');
  });

  it('只准退回中立、不准升級：任務 3 把 0 退回中立（0.59）後，之後的湖把後驗拉回 0.78 也不會回到偏紅', () => {
    const obs = obsOf('682019', [...PRE_A, '3568 1+ 2+', 'ooox', '5>2 o'], { kind: 'team', seat: '4' });
    const m = machineOf(FLOW0, obs, 'loyal');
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

describe('尾家外白優先：依角色分流、只在引擎真的投出尾家外白時才豁免（Gemini 審查 1、2）', () => {
  // 第 1 局 567 出兩張失敗（5、7 是紅），第 2 局 1238 全成功，0 湖 3 說好，第 3 局第 1 次提議 3456 被否決；第 2 次提議由 4 家派，尾家是 7 家（後驗 0.77）。
  // 角色配置 `457819`（刺客 4、莫甘娜 5、莫德雷德 7、奧伯倫 8、派西 1、梅林 9）只為了讓局面成立（示意）。
  const TW = ['567 1+ 2+ 3+', 'oxx', '1238 4+ 9+ 0+ 6+', 'oooo', '0>3 o', '3456'];
  const ROLES = '457819';
  const keep = (tuning: AgentTuning, obs: PlayerObservation): { action: ReturnType<typeof consensusActRB>; kept: number; forced: number } => {
    const k0 = consensusStats.vote.tailWhiteKept;
    const f0 = consensusStats.vote.forcedReject;
    const action = consensusActRB(tuning, obs, { type: 'team_vote', vote: true });
    return { action, kept: consensusStats.vote.tailWhiteKept - k0, forced: consensusStats.vote.forcedReject - f0 };
  };

  for (const [s, role, team, control] of [['9', 'merlin', '1290', '1237'], ['1', 'percival', '1238', '1237']] as const) {
    it(`${role === 'merlin' ? '梅林' : '派西'} ${s} 家：違反五格、mpTailWhite 成立 → 保留贊成並記 tailWhiteKept；對照 ${control}（不成立）照舊強制反對`, () => {
      const obs = obsOf(ROLES, TW, { kind: 'vote', seat: s, team });
      expect(obs.myRole).toBe(role);
      expect(teamViolates(machineOf(FLOW0, obs, role), obs.proposedTeam ?? [], obs.currentLeader ?? '', obs.myPlayerId)).toBe(true);
      expect(mpTailWhiteNow(FLOW0, obs)).toBe(true);
      expect(loyalTailWhiteNow(FLOW0, obs)).toBe(false);
      expect(mpTailWhiteFires(FLOW0, obs)).toBe(true);
      const r = keep(FLOW0, obs);
      expect(r.action).toEqual({ type: 'team_vote', vote: true });
      expect([r.kept, r.forced]).toEqual([1, 0]);

      const ctl = obsOf(ROLES, TW, { kind: 'vote', seat: s, team: control });
      expect(teamViolates(machineOf(FLOW0, ctl, role), ctl.proposedTeam ?? [], ctl.currentLeader ?? '', ctl.myPlayerId)).toBe(true);
      expect(mpTailWhiteNow(FLOW0, ctl)).toBe(false);
      const c = keep(FLOW0, ctl);
      expect(c.action).toEqual({ type: 'team_vote', vote: false });
      expect([c.kept, c.forced]).toEqual([0, 1]);
    });
  }

  // 1280：隊上有持湖者 0、沒有 0 說好的 3 → 確定性閘門判「被支配」（dominated）；尾家外白的規則本身成立，但引擎被閘門擋下、不會投尾家外白。
  for (const [s, role] of [['0', 'loyal'], ['1', 'percival']] as const) {
    it(`${role === 'loyal' ? '忠臣' : '派西'} ${s} 家對 1280：尾家外白條件成立但被 goodVoteGate 擋下 → 共識層照舊強制反對`, () => {
      const obs = obsOf(ROLES, TW, { kind: 'vote', seat: s, team: '1280' });
      expect(obs.myRole).toBe(role);
      expect(teamViolates(machineOf(FLOW0, obs, role), obs.proposedTeam ?? [], obs.currentLeader ?? '', obs.myPlayerId)).toBe(true);
      expect(role === 'loyal' ? loyalTailWhiteNow(FLOW0, obs) : mpTailWhiteNow(FLOW0, obs)).toBe(true);
      expect(goodVoteGate(obs, gateOptionsFrom(FLOW0))).toBe('dominated');
      expect(role === 'loyal' ? loyalTailWhiteFires(FLOW0, obs) : mpTailWhiteFires(FLOW0, obs)).toBe(false);
      const r = keep(FLOW0, obs);
      expect(r.action).toEqual({ type: 'team_vote', vote: false });
      expect([r.kept, r.forced]).toEqual([0, 1]);
      for (const v of votes(ROLES, TW, s, '1280', FLOW0)) expect(v).toBe(false);
    });
  }
});

describe('只靠任務撐住的偏藍也退回中立；那一邊有非任務來源的偏格不動（Gemini 審查 2）', () => {
  // 角色配置 `890716`（刺客 8、莫甘娜 9、莫德雷德 0、奧伯倫 7、派西 1、梅林 6）只為了讓局面成立（示意）；4 家是忠臣。
  const ROLES = '890716';
  const fresh = (obs: PlayerObservation, tag: string): PlayerObservation => ({ ...obs, gameId: `rg1209-${tag}-${Math.random()}` });

  it('第 1 局 123 成功把 1、3 放進偏藍（來源只有任務 1）；第 2 局 4567 也成功、後驗回到 0.6 上下 → 退回中立，記 questOnlyNeutral', () => {
    const rec = ['123 4+ 5+ 6+', 'ooo', '4567 1+ 2+ 3+ 8+', 'oooo'];
    const obs = fresh(obsOf(ROLES, rec, { kind: 'vote', seat: '4', team: '1234' }), 'blue');
    expect(obs.myRole).toBe('loyal');
    const n0 = machineStats.questOnlyNeutral;
    const m = machineOf(DEFAULT, obs, 'loyal');
    for (const id of ['P1', 'P3']) {
      const st = m.seats.get(id)!;
      expect(st.blue).toEqual(['Q:1']);
      expect(st.bin).toBe('neutral');
      expect(m.history.some((h) => h.seat === id && h.from === 'leanBlue' && h.to === 'neutral' && h.trigger.includes('只靠任務撐住'))).toBe(true);
    }
    expect(machineStats.questOnlyNeutral - n0).toBeGreaterThanOrEqual(2);
  });

  it('同樣的局面但第 2 局失敗、0 湖 1 說好：1 的藍來源是 Q:1＋L:P10，第 3 局之後後驗 0.6 以上也留在偏藍（不是只靠任務）', () => {
    const rec = ['123 4+ 5+ 6+', 'ooo', '4567 1+ 2+ 3+ 8+', 'ooox', '0>1 o', '5689 2+ 4+ 7+ 0+', 'oooo'];
    const obs = fresh(obsOf(ROLES, rec, { kind: 'vote', seat: '4', team: '12345' }), 'mixed');
    const m = machineOf(FLOW0, obs, 'loyal');
    const one = m.seats.get('P1')!;
    expect([...one.blue].sort()).toEqual(['L:P10', 'Q:1']);
    expect(one.pRed).toBeGreaterThan(0.6);
    expect(one.bin).toBe('leanBlue');
    expect(m.history.some((h) => h.seat === 'P1' && h.trigger.includes('只靠任務撐住'))).toBe(false);
  });

  it('遊戲 B 的 0 家退回中立時也記 questOnlyNeutral', () => {
    const obs = fresh(obsOf('482019', PRE_B, { kind: 'team', seat: '6' }), 'gameB');
    const n0 = machineStats.questOnlyNeutral;
    expect(binOf(DEFAULT, obs, 'P10')).toBe('neutral');
    expect(machineStats.questOnlyNeutral - n0).toBeGreaterThanOrEqual(1);
  });
});
