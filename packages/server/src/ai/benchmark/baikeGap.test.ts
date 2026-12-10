/**
 * 真人歷史決策 × 現行 AI騎士_百科（baikeGap.ts）：小牌譜上兩種機器人都跑得完、knight-baike 真的走正式機建構百科的那條路、
 * 鐵邏輯閘門換掉的動作會反映在輸出。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// 正式機建構騎士的函式：包一層記下呼叫（行為不變）。
const knightCalls: Array<{ agentId: string; knightId: unknown; role: unknown; team: unknown; base: unknown }> = [];
vi.mock('../../arena/knights', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../arena/knights')>();
  return {
    ...orig,
    createKnightAgent: (...args: Parameters<typeof orig.createKnightAgent>) => {
      knightCalls.push({ agentId: args[0], knightId: args[1], role: args[2], team: args[3], base: args[4] });
      return orig.createKnightAgent(...args);
    },
  };
});

// 鐵邏輯閘門：平常照原本的；`forceVeto` 開著時把贊成票都換成反對、照閘門的規矩記一次（模擬「閘門擋下」）。
const iron = vi.hoisted(() => ({ forceVeto: false }));
vi.mock('../IronGate', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../IronGate')>();
  return {
    ...orig,
    enforceIronRules: (obs: Parameters<typeof orig.enforceIronRules>[0], action: Parameters<typeof orig.enforceIronRules>[1]) => {
      const a = orig.enforceIronRules(obs, action);
      if (iron.forceVeto && a.type === 'team_vote' && a.vote) {
        orig.ironGateStats.voteFixed++;
        return { type: 'team_vote' as const, vote: false };
      }
      return a;
    },
  };
});

import { HeuristicAgent } from '../HeuristicAgent';
import { overridesForTable, PROFILE_OVERRIDES } from '../humanProfile';
import { replaySeat } from './agreement';
import { parseReplayGame, type PaipuRow, type ReplayGame } from './sheetsReplay';
import { DEFAULT_KNIGHT_ID } from '../../arena/knights';
import { agentFactoryFor, anonGameId, gapSpotsForGame, gapSummaryMd, parseAgentKind, summarizeGap } from './baikeGap';

const NAMES = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A0'];

function row(text: string, code: string, result: string): PaipuRow {
  const r: Record<string, string> = { 流水號: 'T1', 文字記錄: text, 配置: code, 結果: result, 刺殺: '' };
  ['玩1', '玩2', '玩3', '玩4', '玩5', '玩6', '玩7', '玩8', '玩9', '玩0'].forEach((col, i) => { r[col] = NAMES[i]; });
  return r;
}

// 同 benchmark.test.ts 的牌譜 #1（三紅，有湖、有否決、有強制局）。
const GAME1_TEXT = [
  '147', '269', '349', '468', '358', 'ooo',
  '3589 6+', '3578', '4589', '3589 1+', '3590', 'ooox',
  '0>2 x',
  '1358 5-', '2358 5-', '3459 59-', '3457 45-', '3568', 'ooox',
  '2>8 x',
  '12347 7- 6+', '14679', 'oooxx',
].join('\n');

function game1(): ReplayGame {
  const res = parseReplayGame(row(GAME1_TEXT, '901836', '三紅'));
  if (!res.ok) throw new Error(res.reason);
  return res.game;
}

const SEATS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

describe('baikeGap — 真人 × AI騎士_百科 的逐點重播', () => {
  const g = game1();

  beforeEach(() => {
    knightCalls.length = 0;
    iron.forceVeto = false;
  });

  it('--agent 只認得三種；預設的 heuristic 和 11/25 的 makeAgentFor 一樣', () => {
    expect(parseAgentKind('knight-baike')).toBe('knight-baike');
    expect(() => parseAgentKind('knight')).toThrow(/unknown --agent/);
    const old = SEATS.map((s) => replaySeat(g, s, { makeAgent: (id) => new HeuristicAgent(id, undefined, undefined, PROFILE_OVERRIDES.avgHuman) }));
    const now = SEATS.map((s) => replaySeat(g, s, { makeAgent: agentFactoryFor('heuristic', 'human', 'avgHuman') }));
    expect(now).toEqual(old);
    expect(knightCalls).toHaveLength(0);
  });

  it('預設與 knight-baike 都跑得完，決策點一一對應', () => {
    const base = gapSpotsForGame(g, { kind: 'heuristic', opp: 'avgHuman', salt: 's', reasons: 'none' });
    const knight = gapSpotsForGame(g, { kind: 'knight-baike', opp: 'avgHuman', salt: 's', reasons: 'none' });
    expect(base.length).toBeGreaterThan(50);
    expect(knight.map((s) => [s.seat, s.type, s.round, s.attempt, s.human])).toEqual(base.map((s) => [s.seat, s.type, s.round, s.attempt, s.human]));
    for (const s of knight) {
      expect(s.agentKind).toBe('knight-baike');
      expect(s.game).toBe(anonGameId(g.id, 's'));
      expect(s.game).not.toContain(g.id);
      expect(s.disagreementKind === null).toBe(s.match);
    }
  });

  it('knight-baike 每個座位每局走一次正式機的 createKnightAgent（百科、這個座位的角色與陣營、練習台的桌層）', () => {
    gapSpotsForGame(g, { kind: 'knight-baike', opp: 'strongHuman', salt: 's', reasons: 'none' });
    expect(knightCalls).toHaveLength(10);
    knightCalls.forEach((c, i) => {
      const role = g.seatRoles[i];
      expect(c).toMatchObject({ agentId: `P${i + 1}`, knightId: DEFAULT_KNIGHT_ID, role, team: ['merlin', 'percival', 'loyal'].includes(role) ? 'good' : 'evil' });
      expect(c.base).toEqual(overridesForTable('strongHuman', { practice: true }));
    });
    knightCalls.length = 0;
    gapSpotsForGame(g, { kind: 'knight-baike-room', opp: 'strongHuman', salt: 's', reasons: 'none' });
    expect(knightCalls[0].base).toEqual(overridesForTable('strongHuman', { practice: false }));
  });

  it('knight-baike-room 的決策 = 正式機一般房間對百科的 new HeuristicAgent(id, _, _, overridesForTable(…))', () => {
    const live = SEATS.map((s) => replaySeat(g, s, { makeAgent: (id) => new HeuristicAgent(id, undefined, undefined, overridesForTable('avgHuman')) }));
    const viaKnight = SEATS.map((s) => replaySeat(g, s, { makeAgent: agentFactoryFor('knight-baike-room', 'human', 'avgHuman') }));
    expect(viaKnight).toEqual(live);
  });

  it('鐵邏輯閘門擋下的動作會反映在 knight-baike 的輸出（agent 欄是換過的、ironFixed 標起來）', () => {
    iron.forceVeto = true;
    const spots = gapSpotsForGame(g, { kind: 'knight-baike', opp: 'avgHuman', salt: 's', reasons: 'none' });
    const votes = spots.filter((s) => s.type === 'vote');
    expect(votes.length).toBeGreaterThan(0);
    expect(votes.every((s) => s.agent === 'reject')).toBe(true);
    iron.forceVeto = false;
    const normal = gapSpotsForGame(g, { kind: 'knight-baike', opp: 'avgHuman', salt: 's', reasons: 'none' });
    const wouldApprove = normal.filter((s) => s.type === 'vote' && s.agent === 'approve').length;
    expect(wouldApprove).toBeGreaterThan(0);
    // 原本會贊成的票 → 被閘門換成反對，每一張都標 ironFixed。
    expect(votes.filter((s) => s.ironFixed).length).toBeGreaterThanOrEqual(wouldApprove);
  });

  it('理由：不同的點附一句百科的理由；附理由不改變任何決策', () => {
    const none = gapSpotsForGame(g, { kind: 'knight-baike', opp: 'avgHuman', salt: 's', reasons: 'none', seats: [3, 6, 10] });
    const diff = gapSpotsForGame(g, { kind: 'knight-baike', opp: 'avgHuman', salt: 's', reasons: 'diff', seats: [3, 6, 10] });
    expect(diff.map(({ reason: _r, ...x }) => x)).toEqual(none);
    const withReason = diff.filter((s) => s.reason);
    expect(withReason.length).toBeGreaterThan(0);
    expect(diff.filter((s) => s.match).every((s) => s.reason === undefined)).toBe(true);
    for (const s of withReason) expect(s.reason!.length).toBeGreaterThan(0);
  });

  it('匿名彙總沒有局號，只有格子與種類', () => {
    const spots = gapSpotsForGame(g, { kind: 'knight-baike', opp: 'avgHuman', salt: 's', reasons: 'diff', openQuestCards: true });
    const sum = summarizeGap(spots);
    expect(sum.byType.vote.n).toBe(spots.filter((s) => s.type === 'vote').length);
    const md = gapSummaryMd(sum, { agent: 'knight-baike', games: 1, spots: spots.length });
    expect(md).not.toContain(anonGameId(g.id, 's'));
    expect(JSON.stringify(sum)).not.toContain(anonGameId(g.id, 's'));
    for (const n of NAMES) expect(md).not.toContain(n);
  });
});
