import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DIAGNOSTIC_WIKI_REFS,
  buildSimulationDrill,
  diagnoseReviewMoments,
  formatSeat,
  formatSeats,
  type ReviewEventInput,
  type ReviewMistakeTag,
} from '../ai/reviewDiagnostics';
import { parseSimCommand } from '../bots/simulation/commands';

const WIKI_DATA_PATH = path.resolve(__dirname, '..', '..', 'wiki_data.json');

describe('reviewDiagnostics', () => {
  it('formats seats using 1家–9家 and 0家 (never 10家)', () => {
    expect(formatSeat(1)).toBe('1家');
    expect(formatSeat(9)).toBe('9家');
    expect(formatSeat(10)).toBe('0家');
    expect(formatSeats([10, 4, 1])).toBe('1、4、0家');
    expect(formatSeats([])).toBe('無');
  });

  it('references only real wiki-NNN entries present in wiki_data.json', () => {
    const raw = JSON.parse(fs.readFileSync(WIKI_DATA_PATH, 'utf8')) as
      | Array<{ id: string; title: string }>
      | { articles?: Array<{ id: string; title: string }> };
    const items = Array.isArray(raw) ? raw : (raw.articles ?? []);
    const byId = new Map(items.map((a) => [a.id, a.title]));

    for (const ref of Object.values(DIAGNOSTIC_WIKI_REFS)) {
      expect(byId.has(ref.id), `missing ${ref.id} in wiki_data.json`).toBe(true);
      expect(ref.hash).toBe(`#wiki=${ref.id}`);
      expect(ref.title).toBe(byId.get(ref.id));
    }
  });

  it('ranks moments by severity (blunder > mistake > inaccuracy) then win-rate drop', () => {
    const events: ReviewEventInput[] = [
      {
        id: 'e-inacc',
        round: 2,
        attempt: 2,
        phase: 'team_select',
        seat: 3,
        role: 'loyal',
        proposedTeam: [3, 6, 8, 10],
        deltaWinRate: -0.07,
        mistakeTag: 'unjustified_copy_propose',
      },
      {
        id: 'e-blunder-big',
        round: 4,
        attempt: 3,
        phase: 'team_vote',
        seat: 10,
        role: 'loyal',
        proposedTeam: [1, 4, 5, 8, 10],
        winRateBefore: 0.78,
        winRateAfter: 0.44,
        mistakeTag: 'blue_must_pass_no_approve',
      },
      {
        id: 'e-mistake',
        round: 1,
        attempt: 5,
        phase: 'team_select',
        seat: 5,
        role: 'merlin',
        proposedTeam: [1, 5, 6],
        deltaWinRate: -0.13,
        mistakeTag: 'r1_5_merlin_leak',
      },
      {
        id: 'e-blunder-small',
        round: 3,
        attempt: 2,
        phase: 'team_select',
        seat: 7,
        role: 'loyal',
        proposedTeam: [5, 7, 8, 9],
        deltaWinRate: -0.16,
        observerRule: 'OBS-T',
      },
    ];

    const res = diagnoseReviewMoments({ events, maxMoments: 3 });

    expect(res.evaluatedCount).toBe(4);
    expect(res.counts).toEqual({ blunder: 2, mistake: 1, inaccuracy: 1 });
    expect(res.moments.map((m) => m.eventId)).toEqual(['e-blunder-big', 'e-blunder-small', 'e-mistake']);
    expect(res.moments.map((m) => m.rank)).toEqual([1, 2, 3]);
    expect(res.moments[0].seatLabel).toBe('0家');
    expect(res.moments[0].roleLabel).toBe('忠臣');
    expect(res.moments[0].severity).toBe('blunder');
    expect(res.moments[0].winRateDropPct).toBe(34);
    expect(res.moments[0].diagnosis).not.toContain('10家');
    expect(res.moments[0].diagnosis).not.toContain('雜魚');
    expect(res.summary).toContain('0家藍方必過隊未投白');
  });

  it('maps core mistake tags to accurate wiki links and LINE/Discord drills', () => {
    const cases: Array<{
      event: ReviewEventInput;
      expectedTag: ReviewMistakeTag;
      expectedWiki: string;
      expectedLine: string;
      expectedDiscord: string;
    }> = [
      {
        event: {
          round: 3,
          attempt: 1,
          phase: 'team_select',
          seat: 4,
          role: 'loyal',
          proposedTeam: [4, 5, 8, 9],
          observerRule: 'OBS-T',
          deltaWinRate: -0.18,
        },
        expectedTag: 'iron_logic_breach',
        expectedWiki: '#wiki=wiki-66',
        expectedLine: '/模擬 忠臣',
        expectedDiscord: '/模擬 角色:忠臣',
      },
      {
        event: {
          round: 4,
          attempt: 5,
          phase: 'quest_card',
          seat: 2,
          role: 'morgana',
          deltaWinRate: -0.42,
          mistakeTag: 'red_match_point_no_fail',
          questEvidence: {
            card: 'success',
            failedQuestsBefore: 2,
            failCardsRecorded: 1,
            failCardsRequired: 2,
          },
        },
        expectedTag: 'red_match_point_no_fail',
        expectedWiki: '#wiki=wiki-177',
        expectedLine: '/模擬 4-5 紅',
        expectedDiscord: '/模擬 局面:4-5 角色:紅',
      },
      {
        event: {
          round: 2,
          phase: 'lake',
          seat: 10,
          targetSeat: 4,
          lakeIndex: 1,
          prevQuestFails: 1,
          observerRule: 'OBS-LG',
          deltaWinRate: -0.19,
        },
        expectedTag: 'lake_mischeck_or_expose',
        expectedWiki: '#wiki=wiki-147',
        expectedLine: '/模擬 湖1',
        expectedDiscord: '/模擬 局面:湖1',
      },
      {
        event: {
          round: 1,
          attempt: 5,
          phase: 'team_select',
          seat: 5,
          role: 'merlin',
          proposedTeam: [1, 5, 6],
          deltaWinRate: -0.21,
        },
        expectedTag: 'r1_5_merlin_leak',
        expectedWiki: '#wiki=wiki-175',
        expectedLine: '/模擬 1-5 梅林',
        expectedDiscord: '/模擬 局面:1-5 角色:梅林',
      },
      {
        event: {
          round: 3,
          attempt: 3,
          phase: 'team_select',
          seat: 6,
          role: 'loyal',
          proposedTeam: [1, 3, 5, 6],
          deltaWinRate: -0.11,
          mistakeTag: 'unjustified_copy_propose',
        },
        expectedTag: 'unjustified_copy_propose',
        expectedWiki: '#wiki=wiki-222',
        expectedLine: '/模擬 忠臣',
        expectedDiscord: '/模擬 角色:忠臣',
      },
      {
        event: {
          round: 5,
          attempt: 2,
          phase: 'team_vote',
          seat: 8,
          role: 'percival',
          proposedTeam: [1, 3, 5, 6, 8],
          deltaWinRate: -0.26,
          mistakeTag: 'blue_must_pass_no_approve',
        },
        expectedTag: 'blue_must_pass_no_approve',
        expectedWiki: '#wiki=wiki-207',
        expectedLine: '/模擬 5局 派西',
        expectedDiscord: '/模擬 局面:5局 角色:派西維爾',
      },
      {
        event: {
          round: 5,
          phase: 'assassination',
          seat: 9,
          role: 'assassin',
          targetSeat: 3,
          deltaWinRate: -0.5,
        },
        expectedTag: 'assassination_miss',
        expectedWiki: '#wiki=wiki-12',
        expectedLine: '/模擬 刺殺',
        expectedDiscord: '/模擬 局面:刺殺',
      },
      {
        event: {
          round: 2,
          attempt: 3,
          phase: 'team_select',
          seat: 4,
          role: 'percival',
          deltaWinRate: -0.14,
          mistakeTag: 'percival_misread',
        },
        expectedTag: 'percival_misread',
        expectedWiki: '#wiki=wiki-176',
        expectedLine: '/模擬 派西',
        expectedDiscord: '/模擬 角色:派西維爾',
      },
    ];

    for (const c of cases) {
      const res = diagnoseReviewMoments({ events: [c.event] });
      expect(res.moments).toHaveLength(1);
      const m = res.moments[0];
      expect(m.mistakeTag).toBe(c.expectedTag);
      expect(m.wiki.hash).toBe(c.expectedWiki);
      expect(m.drill.line).toBe(c.expectedLine);
      expect(m.drill.discord).toBe(c.expectedDiscord);

      // 驗證 LINE 模擬瓦指令能被真實解析器接受
      const parsed = parseSimCommand(m.drill.line);
      expect(parsed, `failed to parse LINE drill: ${m.drill.line}`).not.toBeNull();
      expect(parsed?.kind).toBe('start');
    }
  });

  it('builds game-specific replay drills when gameId is provided and preserves parseable LINE commands', () => {
    const proposalDrill = buildSimulationDrill(
      { round: 3, attempt: 5, phase: 'team_select', seat: 5, role: 'merlin' },
      'general_blunder',
      'k7q2m',
    );
    expect(proposalDrill.line).toBe('/模擬 K7Q2M 3-5');
    expect(proposalDrill.discord).toBe('/模擬 題號:K7Q2M 3-5');
    expect(proposalDrill.genericLine).toBe('/模擬 3-5 梅林');
    expect(proposalDrill.genericDiscord).toBe('/模擬 局面:3-5 角色:梅林');
    expect(parseSimCommand(proposalDrill.line)).toMatchObject({ kind: 'start', exerciseId: 'K7Q2M-3-5' });

    const lakeDrill = buildSimulationDrill(
      { round: 2, phase: 'lake', seat: 10, lakeIndex: 1, prevQuestFails: 1 },
      'lake_mischeck_or_expose',
      'K7Q2M',
    );
    expect(lakeDrill.line).toBe('/模擬 K7Q2M 湖1');
    expect(lakeDrill.discord).toBe('/模擬 題號:K7Q2M 湖1');
    expect(parseSimCommand(lakeDrill.line)).toMatchObject({ kind: 'start', exerciseId: 'K7Q2M-L1' });

    const assassinDrill = buildSimulationDrill(
      { round: 5, phase: 'assassination', seat: 8, role: 'assassin', targetSeat: 2 },
      'assassination_miss',
      'K7Q2M',
    );
    expect(assassinDrill.line).toBe('/模擬 K7Q2M 刺殺');
    expect(assassinDrill.discord).toBe('/模擬 題號:K7Q2M 刺殺');
    expect(parseSimCommand(assassinDrill.line)).toMatchObject({ kind: 'start', exerciseId: 'K7Q2M-A' });
  });

  it('filters out positive or sub-threshold deltas without explicit mistake markers and respects focusSeat', () => {
    const events: ReviewEventInput[] = [
      { round: 1, attempt: 1, phase: 'team_select', seat: 1, deltaWinRate: 0.08 },
      { round: 1, attempt: 2, phase: 'team_select', seat: 2, deltaWinRate: -0.02 },
      { round: 2, attempt: 5, phase: 'team_select', seat: 10, deltaWinRate: -0.14 },
      { round: 3, attempt: 5, phase: 'team_select', seat: 4, deltaWinRate: -0.25 },
    ];

    const all = diagnoseReviewMoments({ events });
    expect(all.moments).toHaveLength(2);
    expect(all.moments.map((m) => m.seat)).toEqual([4, 10]);

    const onlySeat10 = diagnoseReviewMoments({ events, focusSeat: 10 });
    expect(onlySeat10.evaluatedCount).toBe(1);
    expect(onlySeat10.moments).toHaveLength(1);
    expect(onlySeat10.moments[0].seatLabel).toBe('0家');

    const clean = diagnoseReviewMoments({ events: events.slice(0, 2) });
    expect(clean.moments).toHaveLength(0);
    expect(clean.counts).toEqual({ blunder: 0, mistake: 0, inaccuracy: 0 });
    expect(clean.summary).toContain('沒有足夠證據');
  });

  it('does not label a quest card without actual, decisive mission evidence', () => {
    const common = { round: 4, attempt: 1, phase: 'quest_card', seat: 2, team: 'evil', deltaWinRate: -0.32 } as const;
    const questEvidence = { card: 'success', failedQuestsBefore: 2, failCardsRecorded: 1, failCardsRequired: 2 } as const;
    expect(diagnoseReviewMoments({ events: [{ ...common, questEvidence }] }).moments[0]?.mistakeTag).toBe('red_match_point_no_fail');
    for (const overrides of [
      {},
      { questEvidence: { ...questEvidence, card: 'fail' as const } },
      { questEvidence: { ...questEvidence, failCardsRecorded: 0 } },
      { questEvidence: { ...questEvidence, failedQuestsBefore: 1 } },
      { questEvidence, round: 1 },
      { questEvidence, team: 'good' as const, role: 'morgana' as const },
    ]) {
      expect(diagnoseReviewMoments({ events: [{ ...common, ...overrides }] }).moments).toEqual([]);
      expect(diagnoseReviewMoments({ events: [{ ...common, ...overrides, mistakeTag: 'red_match_point_no_fail' }] }).moments).toEqual([]);
    }
  });

  it('is pure and read-only without mutating input events', () => {
    const events: ReviewEventInput[] = [
      {
        id: 'pure-1',
        round: 1,
        attempt: 5,
        phase: 'team_select',
        seat: 5,
        role: 'merlin',
        proposedTeam: [10, 5, 1],
        deltaWinRate: -0.22,
        mistakeTag: 'r1_5_merlin_leak',
      },
    ];
    const snapshot = JSON.stringify(events);
    const first = diagnoseReviewMoments({ events, gameId: 'K7Q2M' });
    const second = diagnoseReviewMoments({ events, gameId: 'K7Q2M' });

    expect(JSON.stringify(events)).toBe(snapshot);
    expect(first).toEqual(second);
  });
});
