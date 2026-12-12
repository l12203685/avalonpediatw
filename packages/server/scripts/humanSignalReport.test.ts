import { describe, expect, it } from 'vitest';
import type { LearningCorpusRecord, LearningCorpusParticipant } from '../src/services/aiLearningCorpus';
import { computeHumanSignal, formatHumanSignal, parseCorpusText } from './humanSignalReport';

// 全部是捏造的紀錄（沒有任何真實玩家或對局）。
const ROLES = ['merlin', 'percival', 'loyal', 'assassin', 'morgana'] as const;

function parts(humanSeat: number | null, knightBySeat: Record<number, string> = {}): LearningCorpusParticipant[] {
  return ROLES.map((role, i) => {
    const seat = i + 1;
    const isBot = seat !== humanSeat;
    return {
      seat,
      actorHash: isBot ? `bot:s${seat}` : 'u:synthetic000',
      isBot,
      role,
      team: role === 'assassin' || role === 'morgana' ? 'evil' : 'good',
      ...(knightBySeat[seat] ? { knightId: knightBySeat[seat] } : {}),
    };
  });
}

function rec(over: Partial<LearningCorpusRecord> & { recordId: string }): LearningCorpusRecord {
  return {
    schemaVersion: 1,
    source: 'ai_room',
    capturedAt: Date.UTC(2026, 11, 1, 3),
    playerCount: 5,
    winner: 'good',
    refId: 'room:synthetic',
    participants: parts(2),
    decisions: [],
    gameSummary: { questResults: ['success', 'success', 'success'], rounds: 3, ladyChainCount: 0 },
    ...over,
  };
}

function stab(actorSeat: number, targetSeat: number, isBot = true): LearningCorpusRecord['decisions'][number] {
  return {
    seq: 1, round: 3, phase: 'assassinate', actorSeat, actorHash: 'x', isBot, role: 'assassin',
    stateSnapshot: { playerCount: 5, round: 3 }, action: { targetSeat },
  };
}

describe('humanSignalReport', () => {
  it('counts per day / human games per month and default-AI outcome rates with Wilson intervals', () => {
    const records: LearningCorpusRecord[] = [
      // 百科AI 刺客刺中梅林（1 家），梅林是百科AI → 三藍但被刺：不存活
      rec({ recordId: 'a1', winner: 'evil', endReason: 'merlin_assassinated', decisions: [stab(4, 1)] }),
      // 百科AI 刺客刺錯，梅林存活
      rec({ recordId: 'a2', winner: 'good', endReason: 'assassination_failed', decisions: [stab(4, 3)] }),
      // 刺客是指定騎士（不是百科AI）→ 不算刺殺；梅林仍是百科AI → 算存活
      rec({ recordId: 'a3', participants: parts(2, { 4: 'ed' }), decisions: [stab(4, 3)] }),
      // 真人刺客 → 不算
      rec({ recordId: 'a4', participants: parts(4), winner: 'evil', endReason: 'merlin_assassinated', decisions: [stab(4, 1, false)] }),
      // 沒有真人 → 不是真人局
      rec({ recordId: 'a5', participants: parts(null), decisions: [stab(4, 1)] }),
      // 練習局、隔月（台灣時間 2027-01-01 00:30 = UTC 2026-12-31 16:30）、梅林是真人 → 不算梅林
      rec({ recordId: 'p1', source: 'practice_table', capturedAt: Date.UTC(2026, 11, 31, 16, 30), participants: parts(1) }),
      // 同一個 id 重複 → 只算一次
      rec({ recordId: 'a2', winner: 'good', endReason: 'assassination_failed', decisions: [stab(4, 3)] }),
      rec({ recordId: 's1', source: 'spot_quiz', participants: parts(1), gameSummary: undefined, winner: null }),
    ];
    const rep = computeHumanSignal(records);

    expect(rep.totalRecords).toBe(7);
    expect(rep.perDay['2026-12-01']).toEqual({
      ai_room: { records: 5, decisions: 5 },
      spot_quiz: { records: 1, decisions: 0 },
    });
    expect(rep.perDay['2027-01-01']).toEqual({ practice_table: { records: 1, decisions: 0 } });
    expect(rep.humanGamesPerMonth).toEqual({ '2026-12': { ai_room: 4 }, '2027-01': { practice_table: 1 } });

    expect(rep.assassinHit.all.k).toBe(1);
    expect(rep.assassinHit.all.n).toBe(2);
    expect(rep.assassinHit.byRole.assassin.n).toBe(2);
    expect(rep.assassinHit.all.low).toBeGreaterThan(0);
    expect(rep.assassinHit.all.high).toBeLessThan(1);
    expect(rep.assassinHit.all.low).toBeLessThan(0.5);
    expect(rep.assassinHit.all.high).toBeGreaterThan(0.5);

    // a1（被刺）、a2、a3（存活）、a4（梅林是百科AI、真人刺中）→ 2/4
    expect(rep.merlinSurvivalThreeSuccess.all.k).toBe(2);
    expect(rep.merlinSurvivalThreeSuccess.all.n).toBe(4);
    expect(Object.keys(rep.merlinSurvivalThreeSuccess.byPlayerCount)).toEqual(['5']);
    expect(rep.practiceExploitFlags).toBeNull();

    const text = formatHumanSignal(rep);
    expect(text).not.toContain('u:synthetic000');
    expect(text).toContain('k=1 n=2');
  });

  it('reads the GitHub file shape, a plain array and JSONL the same way; counts exploit flags when present', () => {
    const a = rec({ recordId: 'x1' });
    const b = { ...rec({ recordId: 'x2', source: 'practice_table' }), practiceExploitFlags: ['merlin_hunt', 'merlin_hunt'] };
    const asFile = JSON.stringify({ version: 1, savedAt: 0, records: [a, b] });
    const asArray = JSON.stringify([a, b]);
    const asJsonl = `${JSON.stringify(a)}\n${JSON.stringify(b)}\n`;
    for (const t of [asFile, asArray, asJsonl]) expect(parseCorpusText(t).map((r) => r.recordId)).toEqual(['x1', 'x2']);
    const rep = computeHumanSignal(parseCorpusText(asJsonl));
    expect(rep.practiceExploitFlags).toEqual({ recordsWithField: 1, byFlag: { merlin_hunt: 2 } });
    expect(computeHumanSignal([]).assassinHit.all.n).toBe(0);
  });
});
