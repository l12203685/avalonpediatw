/**
 * 鐵邏輯閘門（IronGate.ts）：INV-IR-LOCK（沒有開關、每一條路徑最後一步都有）與閘門本身的行為。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import type { PlayerObservation, QuestRecord, VoteRecord } from './types';
import { enforceIronRules, ironExemption, ironFixDeclare, ironFixLake, ironTeamBreach } from './IronGate';

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];
const src = (rel: string): string => fs.readFileSync(path.resolve(__dirname, rel), 'utf8');

describe('INV-IR-LOCK：鐵邏輯沒有開關', () => {
  it('IronGate.ts／IronRead.ts 不讀任何 AgentTuning 欄位、不讀環境變數', () => {
    for (const f of ['IronGate.ts', 'IronRead.ts']) {
      const code = src(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/process\.env|AgentTuning|tuning\b|\.tuning/);
    }
  });

  it('每一條決策路徑的最後一步都無條件呼叫閘門', () => {
    expect(src('HeuristicAgent.ts')).toContain('    return enforceIronRules(obs, this.act0(obs));');
    expect(src('HeuristicAgent.ts')).toContain('    return ironFixLake(obs, validTargets ?? deriveValidLakeTargets(obs), t);');
    expect(src('forward/ForwardAgent.ts')).toContain('    a = enforceIronRules(obs, a);');
    expect(src('LakePolicy.ts')).toContain('  validTargets = ironLakeTargets(obs, validTargets);');
    expect(src('LakePolicy.ts')).toContain('  return ironFixDeclare(obs, targetId, claim);');
    const knight = src('../arena/knightAgent.ts');
    expect(knight).toContain('      return enforceIronRules(obs, o);');
    expect(knight).toContain('  const a = enforceIronRules(obs, a0);');
    expect(knight).toContain('    return ironFixDeclare(obs, targetId, this.declareLake0(obs, targetId, trueFaction));');
    expect(knight.match(/ironFixLake\(/g)?.length).toBe(2);
  });
});

function prop(round: number, attempt: number, leader: string, team: string[], approvers: string[] = IDS, approved = true): VoteRecord {
  return { round, attempt, leader, team, approved, votes: Object.fromEntries(IDS.map((id) => [id, approvers.includes(id)])) };
}
function quest(round: number, team: string[], failCount: number): QuestRecord {
  return { round, team, failCount, result: failCount > 0 ? 'fail' : 'success' };
}

/** R1 失敗（P1 P2 P3，兩張）：P2 在隊上，P2 的視角 P1、P3 都是紅。 */
function obsOf(me: string, team: 'good' | 'evil', extra: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: me, myRole: team === 'good' ? 'loyal' : 'morgana', myTeam: team, playerCount: 10, allPlayerIds: IDS,
    knownEvils: [], currentRound: 2, currentLeader: me, failCount: 0, questResults: ['fail'], gamePhase: 'team_select',
    voteHistory: [prop(1, 1, 'P1', ['P1', 'P2', 'P3'])], questHistory: [quest(1, ['P1', 'P2', 'P3'], 2)], proposedTeam: [],
    lakeHistory: [], myLakeResults: [],
    ...extra,
  };
}

describe('IronGate：藍方一律不違反', () => {
  it('P2（藍）派 P3：P3 在 P2 的視角是鐵紅 → 換掉（強制局也一樣）', () => {
    for (const failCount of [0, 4]) {
      const obs = obsOf('P2', 'good', { failCount });
      expect(ironTeamBreach(obs, ['P2', 'P3', 'P4', 'P5'])).toContain('R-RED');
      const a = enforceIronRules(obs, { type: 'team_select', teamIds: ['P2', 'P3', 'P4', 'P5'] });
      expect(a.type).toBe('team_select');
      if (a.type === 'team_select') {
        expect(a.teamIds).toContain('P2');
        expect(a.teamIds).not.toContain('P3');
        expect(a.teamIds).not.toContain('P1');
        expect(a.teamIds).toHaveLength(4);
      }
    }
  });

  it('P2（藍）不贊成有 P1 的隊（V-RED）', () => {
    const obs = obsOf('P2', 'good', { gamePhase: 'team_vote', currentLeader: 'P4', proposedTeam: ['P4', 'P1', 'P5', 'P6'] });
    expect(enforceIronRules(obs, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: false });
    const ok = obsOf('P2', 'good', { gamePhase: 'team_vote', currentLeader: 'P4', proposedTeam: ['P4', 'P2', 'P5', 'P6'] });
    expect(enforceIronRules(ok, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: true });
  });

  it('湖：P2（藍）不湖自己視角的鐵紅', () => {
    const obs = obsOf('P2', 'good');
    expect(ironFixLake(obs, ['P1', 'P5'], 'P1')).toBe('P5');
    expect(ironFixLake(obs, ['P1', 'P5'], 'P5')).toBe('P5');
  });
});

describe('IronGate：紅方的例外', () => {
  it('紅方不認得隊友、照樣不派會被讀成鐵紅的隊；已經是鐵紅之後不管', () => {
    const obs = obsOf('P2', 'evil', { knownEvils: ['P1'] });
    expect(ironExemption(obs, ['P2', 'P3', 'P4', 'P5'])).toBeNull();
    expect(ironTeamBreach(obs, ['P2', 'P3', 'P4', 'P5'])).toContain('R-RED');
  });

  it('紅方已兩敗、自己在隊上夠失敗 → 刻意出手（win）', () => {
    const obs = obsOf('P2', 'evil', {
      knownEvils: ['P1'], currentRound: 3, questResults: ['fail', 'fail'],
      voteHistory: [prop(1, 1, 'P1', ['P1', 'P2', 'P3']), prop(2, 1, 'P5', ['P5', 'P6', 'P7', 'P8'])],
      questHistory: [quest(1, ['P1', 'P2', 'P3'], 2), quest(2, ['P5', 'P6', 'P7', 'P8'], 1)],
    });
    expect(ironExemption(obs, ['P2', 'P3', 'P4', 'P9'])).toBe('win');
  });

  it('紅方的湖宣告：說鐵紅是好人會被讀成紅 → 換說法；藍方不碰', () => {
    const red = obsOf('P2', 'evil', { knownEvils: ['P1'] });
    expect(ironFixDeclare(red, 'P3', 'good')).toBe('evil');
    expect(ironFixDeclare(red, 'P5', 'good')).toBe('good');
    expect(ironFixDeclare(obsOf('P2', 'good'), 'P3', 'good')).toBe('good');
  });
});
