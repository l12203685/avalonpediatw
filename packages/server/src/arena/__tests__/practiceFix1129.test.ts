/**
 * 練習局 2026-11-29（站長「我覺得問題蠻多的 而且都是基本錯誤」）的 AI騎士 那一半：
 * 那一局的機器人是有殘差層的 AI騎士（`KnightAgent`）；引擎（百科）在同樣的局面會出兩張失敗、不派兩根拇指，殘差層把它們換掉了。
 * 這裡用合成的權重重現（不依賴任何一位騎士的檔案）：
 *   - 任務牌：藍方聽牌、隊上有認得的紅 → 照引擎的牌（`ResidualPolicy.questCard`）；
 *   - 藍方派隊／投票：殘差層換的隊不能比引擎的隊多破硬規則（`blueTeamBreach`）。
 * 局面只有座位（`scenarioSuite.buildScenario` 的牌譜寫法）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from '../../ai/AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from '../../ai/scenarios/scenarioSuite';
import { buildReplayObservation, seatId } from '../../ai/benchmark/replayObservation';
import { certaintyFor } from '../../ai/LogicGates';
import type { PlayerObservation } from '../../ai/types';
import { KnightAgent, blueTeamBreach } from '../knightAgent';
import { ResidualPolicy, type ResidualWeights } from '../residual';

// 1 梅林、4 莫德雷德、5 莫甘娜、6 奧伯倫、7 刺客、0 派西維爾。
const ROLES = '754601';
const R1 = ['134', '278', '139', '147', '157', 'ooo'];
const R2 = ['1567', '1257', '1578', '1579', '1570', 'ooox'];
const R3 = ['1248', '1248', '1358', '1458', '1458', 'oooo'];
const R4 = ['15678 1- 4+', '14578 1-', '14578 1- 2+', '14589 1- 7+'];

function spot(record: string[], ask: ScenarioAsk): { obs: PlayerObservation; first: PlayerObservation; seat: number } {
  const built = buildScenario({ id: 'pg1129', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture);
  return { obs: observationOf(built), first: buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 }), seat: built.seat };
}

function knight(seat: number, first: PlayerObservation, weights: ResidualWeights): KnightAgent {
  const k = new KnightAgent(seatId(seat), { ...DEFAULT_AGENT_TUNING }, weights);
  k.onGameStart(first);
  return k;
}

/** 殘差層一律叫紅方藏（出成功）。 */
const HIDE: ResidualWeights = { version: 1, quest: { bias: -20 } };

describe('AI騎士 殘差層的任務牌（練習局 2026-11-29 第 3、4 局）', () => {
  it('第 4 局 2:1（藍方聽牌）兩個相認紅：殘差層叫它藏也照引擎出失敗，兩張', () => {
    const record = [...R1, ...R2, '0>7 x', ...R3, '7>5 o', ...R4];
    for (const seat of ['4', '5']) {
      const s = spot(record, { kind: 'card', seat, team: '14580' });
      expect(s.obs.questResults).toEqual(['success', 'fail', 'success']);
      const a = knight(s.seat, s.first, HIDE).act(s.obs);
      expect(a).toEqual({ type: 'quest_vote', vote: 'fail' });
    }
  });

  it('第 3 局 1:1 兩個相認紅：照引擎的約定（剛好一張），殘差層不能讓兩個都藏', () => {
    const record = [...R1, ...R2, '0>7 x', ...R3.slice(0, 4)];
    const cards = ['4', '5'].map((seat) => {
      const s = spot(record, { kind: 'card', seat, team: '1458' });
      return knight(s.seat, s.first, HIDE).act(s.obs);
    });
    expect(cards.filter((a) => a.type === 'quest_vote' && a.vote === 'fail').length).toBeGreaterThanOrEqual(1);
  });

  it('落單的紅、兩邊都還沒聽牌：殘差層照舊可以藏（騎士的風格）', () => {
    const pol = new ResidualPolicy(HIDE, DEFAULT_AGENT_TUNING);
    const s = spot([...R1.slice(0, 4)], { kind: 'card', seat: '7', team: '157' });
    // 第 1 局 157：7 家看得到 5 家 → 照引擎；把 5 家拿掉看落單的情形。
    expect(pol.questCard(s.obs, 'fail')).toBe('fail');
    const lone: PlayerObservation = { ...s.obs, knownEvils: s.obs.knownEvils.filter((id) => id !== 'P5') };
    expect(pol.questCard(lone, 'fail')).toBe('success');
  });
});

describe('AI騎士 藍方派隊守硬規則（練習局 2026-11-29 派西的兩次第 5 次派隊）', () => {
  /** 殘差層偏好兩根拇指＋自己（第 2 局）。 */
  const THUMBS: ResidualWeights = { version: 1, team: { percival: { thumb: 10, self: 10 } } };
  /** 殘差層偏好上一個任務的隊＋自己（第 4 局照派 1458）。 */
  const LAST: ResidualWeights = { version: 1, team: { percival: { lastMission: 10, self: 10 } } };

  it('第 2 局：兩根拇指一起帶是必敗隊，殘差層的第一名不能用', () => {
    const s = spot([...R1, ...R2.slice(0, 4)], { kind: 'team', seat: '0' });
    const pol = new ResidualPolicy(THUMBS, DEFAULT_AGENT_TUNING);
    const top = pol.rankTeams(s.obs, ['P1', 'P4', 'P7', 'P10'], 1)[0].team;
    expect([...top].sort()).toEqual(expect.arrayContaining(['P1', 'P5', 'P10']));
    expect(blueTeamBreach(DEFAULT_AGENT_TUNING, s.obs, top)).toBe(true);
    const a = knight(s.seat, s.first, THUMBS).act(s.obs);
    expect(a.type).toBe('team_select');
    const team = a.type === 'team_select' ? a.teamIds : [];
    expect(team.includes('P1') && team.includes('P5')).toBe(false);
    expect(team).toContain('P10');
  });

  it('第 4 局：照派藏了紅的成功隊（兩根拇指都在上面）比引擎的隊多一個確定的紅，不用', () => {
    const s = spot([...R1, ...R2, '0>7 x', ...R3, '7>5 o', ...R4], { kind: 'team', seat: '0' });
    expect(certaintyFor(s.obs).minReds(['P1', 'P4', 'P5', 'P8', 'P10'], 'L1*')).toBe(1);
    const a = knight(s.seat, s.first, LAST).act(s.obs);
    const team = a.type === 'team_select' ? a.teamIds : [];
    expect(team).toHaveLength(5);
    expect(team).not.toContain('P7');
    expect(team.includes('P1') && team.includes('P5')).toBe(false);
  });

  it('紅方座位不檢查', () => {
    const s = spot([...R1, ...R2.slice(0, 4)], { kind: 'team', seat: '0' });
    expect(blueTeamBreach(DEFAULT_AGENT_TUNING, { ...s.obs, myTeam: 'evil', seatTeam: 'evil' }, ['P1', 'P5', 'P7', 'P10'])).toBe(false);
  });
});
