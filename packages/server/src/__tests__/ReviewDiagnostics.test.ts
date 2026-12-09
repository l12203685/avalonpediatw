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
          mistakeTag: 'r1_5_merlin_leak',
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
          mistakeTag: 'assassination_miss',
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
    expect(clean.summary).toContain('未偵測到明顯勝率驟降');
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
  it('does not assert a specific mistake that the event data cannot support', () => {
    const tagOf = (event: ReviewEventInput): ReviewMistakeTag => diagnoseReviewMoments({ events: [event] }).moments[0].mistakeTag;

    // 紅方第 1 局出牌後勝率下滑：沒有比數、沒有牌面，不能說成「聽牌未出失敗」。
    const redCard = diagnoseReviewMoments({
      events: [{ round: 1, attempt: 1, phase: 'quest_card', seat: 3, role: 'morgana', deltaWinRate: -0.08 }],
    }).moments[0];
    expect(redCard.mistakeTag).toBe('general_blunder');
    expect(redCard.diagnosis).not.toContain('未出失敗牌');
    expect(tagOf({ round: 4, phase: 'quest_card', seat: 3, team: 'evil', deltaWinRate: -0.3 })).toBe('general_blunder');
    // 顯式標記照舊。
    expect(tagOf({ round: 4, phase: 'quest_card', seat: 3, role: 'morgana', mistakeTag: 'red_match_point_no_fail' })).toBe('red_match_point_no_fail');

    // 梅林在 1-5 的「投票」不是尾派洩露；派西維爾的任務牌沒有判讀可言。
    expect(tagOf({ round: 1, attempt: 5, phase: 'team_vote', seat: 3, role: 'merlin', deltaWinRate: -0.08 })).toBe('general_blunder');
    expect(tagOf({ round: 2, phase: 'quest_card', seat: 3, role: 'percival', deltaWinRate: -0.08 })).toBe('general_blunder');
    expect(tagOf({ round: 2, attempt: 3, phase: 'team_vote', seat: 3, role: 'percival', deltaWinRate: -0.08 })).toBe('general_blunder');
    expect(tagOf({ round: 1, attempt: 5, phase: 'team_select', seat: 3, role: 'merlin', deltaWinRate: -0.2 })).toBe('general_blunder');
  });

  it('stays neutral for unmarked lake and assassination events (no guessed type, wiki or wording)', () => {
    const lake = diagnoseReviewMoments({
      events: [{ round: 2, phase: 'lake', seat: 10, targetSeat: 4, lakeIndex: 1, prevQuestFails: 1, deltaWinRate: -0.19 }],
    }).moments[0];
    expect(lake.mistakeTag).toBe('general_blunder');
    expect(lake.mistakeLabel).toBe('關鍵勝率驟降');
    expect(lake.wiki.hash).toBe('#wiki=wiki-90');
    expect(lake.relatedWikis.map((w) => w.id)).not.toContain('wiki-147');
    expect(lake.diagnosis).not.toContain('資訊浪費');
    expect(lake.diagnosis).not.toContain('自曝');
    expect(lake.actionableTip).not.toContain('持湖');
    expect(parseSimCommand(lake.drill.line)).toMatchObject({ kind: 'start' });

    const kill = diagnoseReviewMoments({
      events: [{ round: 5, phase: 'assassination', seat: 9, role: 'assassin', targetSeat: 3, deltaWinRate: -0.5 }],
    }).moments[0];
    expect(kill.mistakeTag).toBe('general_blunder');
    expect(kill.wiki.hash).toBe('#wiki=wiki-90');
    expect(kill.relatedWikis.map((w) => w.id)).not.toContain('wiki-12');
    expect(kill.diagnosis).not.toContain('未能命中');
    expect(kill.actionableTip).not.toContain('刺殺');
    expect(parseSimCommand(kill.drill.line)).toMatchObject({ kind: 'start' });

    // 有明確標記時照舊：表壞規則的湖、顯式的刺殺失誤。
    const marked = diagnoseReviewMoments({
      events: [
        { round: 2, phase: 'lake', seat: 10, targetSeat: 4, observerRule: 'OBS-LR' },
        { round: 5, phase: 'assassination', seat: 9, targetSeat: 3, mistakeTag: 'assassination_miss' },
      ],
    }).moments.map((m) => [m.mistakeTag, m.wiki.id]);
    expect(marked).toEqual(expect.arrayContaining([
      ['lake_mischeck_or_expose', 'wiki-147'],
      ['assassination_miss', 'wiki-12'],
    ]));
  });

  it('never widens focusSeat to the whole table and treats 0 and 10 as the same seat', () => {
    const events: ReviewEventInput[] = [
      { round: 1, attempt: 1, phase: 'team_select', seat: 1, role: 'merlin', deltaWinRate: -0.3 },
      { round: 1, attempt: 2, phase: 'team_select', seat: 10, deltaWinRate: -0.2 },
    ];
    const zero = diagnoseReviewMoments({ events, focusSeat: 0 });
    expect(zero.evaluatedCount).toBe(1);
    expect(zero.moments.map((m) => m.seat)).toEqual([10]);
    expect(diagnoseReviewMoments({ events, focusSeat: 7 }).moments).toHaveLength(0);
    expect(formatSeats([0, 10, 4])).toBe('4、0家');
  });

  it('ignores malformed options and out-of-range win rates instead of producing nonsense', () => {
    const events: ReviewEventInput[] = [
      { round: 1, attempt: 1, phase: 'team_select', seat: 1, deltaWinRate: -0.3 },
      { round: 1, attempt: 2, phase: 'team_select', seat: 2, deltaWinRate: -0.2 },
    ];
    const res = diagnoseReviewMoments({ events, maxMoments: Number.NaN, minWinRateDrop: Number.NaN });
    expect(res.moments).toHaveLength(2);
    expect(res.summary).toContain('共偵測到 2 處');

    // 把 24% 傳成 -24：不當成 2400% 的落差。
    expect(diagnoseReviewMoments({ events: [{ round: 1, attempt: 1, phase: 'team_select', seat: 1, deltaWinRate: -24 }] }).moments).toHaveLength(0);
    expect(diagnoseReviewMoments({ events: [{ round: 1, attempt: 1, phase: 'team_select', seat: 1, winRateBefore: 78, winRateAfter: 44 }] }).moments).toHaveLength(0);

    const withDetail = diagnoseReviewMoments({
      events: [{ round: 2, phase: 'lake', seat: 10, targetSeat: 4, deltaWinRate: -0.1, detail: '湖了公開確定的好人。' }],
    }).moments[0];
    expect(withDetail.diagnosis.endsWith('湖了公開確定的好人。')).toBe(true);
    expect(withDetail.diagnosis).not.toContain('。。');
  });

  it('emits a parseable LINE command for an all-digit game code', () => {
    for (const event of [
      { round: 3, attempt: 2, phase: 'team_select', seat: 4 },
      { round: 2, phase: 'lake', seat: 4, lakeIndex: 1 },
      { round: 5, phase: 'assassination', seat: 4 },
      { round: 3, phase: 'quest_card', seat: 4 },
    ] satisfies ReviewEventInput[]) {
      const drill = buildSimulationDrill(event, 'general_blunder', '12345');
      const parsed = parseSimCommand(drill.line);
      expect(parsed, drill.line).toMatchObject({ kind: 'start' });
      expect(JSON.stringify(parsed)).toContain('12345');
    }
  });
});
