/**
 * 週報的模擬瓦／聊天／意見主題數字（bots/stats/weeklyActivity.ts，Edward 2026-12-21）：零費用、只有數字；
 * 讀不到或沒設定時略過，不影響週報。全部是假的列，沒有真的名字或理由。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  __resetWeeklyActivityMemoForTests,
  activityWindow,
  chatStatsFromLogRows,
  loadWeeklyActivity,
  previousWeekTopics,
  readWeeklyActivity,
  rowDate,
  simStatsFromRows,
} from '../bots/stats/weeklyActivity';
import { sharePct, simActivityLine } from '../bots/stats/statsReplies';

// 2026-12-21 (Monday) 12:00 +08.
const MONDAY = Date.UTC(2026, 11, 21, 4, 0);

const answer = (at: string, id: string, seat: string, by: string, ans: string, opts: { why?: string; same?: string; kind?: string; platform?: string; quiz?: string } = {}) =>
  [at, id, opts.kind ?? '2-5', opts.quiz ?? '', seat, by, opts.platform ?? 'LINE', ans, opts.why ?? '', '1235', opts.same ?? '', '', '作答'];
const aiRow = (at: string, id: string, seat: string, pick: string, quiz = '') => [at, id, '2-5', quiz, seat, '', '', '', '', '', '', pick, '公布AI'];

describe('weeklyActivity — pure parts', () => {
  it('the window is the 7 days before the post (+08), today excluded', () => {
    expect(activityWindow(MONDAY)).toEqual({
      from: '2026-12-14', to: '2026-12-20',
      days: ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'],
    });
    // 00:30 +08 on Monday is still Sunday in UTC: the window follows +08.
    expect(activityWindow(Date.UTC(2026, 11, 20, 16, 30)).to).toBe('2026-12-20');
    expect(rowDate('2026/12/5 21:00')).toBe('2026-12-05');
    expect(rowDate('junk')).toBe('');
  });

  it('模擬瓦: questions, answers, answerers, reasons, same as the real game / the AI pick, per kind and platform', () => {
    const rows = [
      answer('2026-12-14 00:00:01', 'Q1', '3家', 'h1', '1235', { why: '理由', same: '是' }),
      answer('2026-12-14 10:00:00', 'Q1', '3家', 'h2', '1 2 3 4', { same: '否', platform: 'DC' }),
      aiRow('2026-12-14 22:00:00', 'Q1', '3家', '1234'),
      answer('2026-12-16 10:00:00', 'Q2', '1家', 'h1', '派', { kind: '湖', why: '也有理由' }),
      answer('2026-12-16 10:05:00', 'Q2', '5家', 'h3', '不派', { kind: '湖', same: '是' }),
      aiRow('2026-12-16 23:00:00', 'Q2', '1家', '不派'),
      answer('2026-12-13 23:59:59', 'Q0', '1家', 'h9', 'x'),             // before the window
      answer('2026-12-21 08:00:00', 'Q9', '1家', 'h9', 'x'),             // the day of the post
      ['2026-12-15 10:00:00', 'Q3', '2-5', '', '2家', 'h4', 'LINE', '1235', '', '', '', '', ''], // older row without 紀錄類型
      ['not a date', 'Q4'], // junk
      'not even a row' as unknown as unknown[],
    ];
    const stats = simStatsFromRows(rows, '2026-12-14', '2026-12-20');
    expect(stats).toEqual({
      questions: 3,
      answers: 5,
      answerers: 4,
      withWhy: 2,
      sameAsReal: { same: 2, compared: 3 },
      // Q1 3家: 1235 vs 1234 (no), "1 2 3 4" vs 1234 (spaces ignored: yes); Q2 1家: 派 vs 不派 (no); Q2 5家 / Q3: no AI row.
      sameAsAi: { same: 1, compared: 3 },
      byKind: { '2-5': 3, 湖: 2 },
      byPlatform: { LINE: 4, DC: 1 },
    });
    expect(sharePct(stats.sameAsReal)).toBe(67);
    expect(sharePct({ same: 0, compared: 0 })).toBeNull();
    // Never any text, hash or answer in what goes out.
    const out = JSON.stringify(stats);
    for (const secret of ['理由', 'h1', 'h2', '1235', '不派']) expect(out).not.toContain(secret);
    expect(simActivityLine(stats, '2026-12-14', '2026-12-20')).toBe(
      '🧩 模擬瓦（12/14～12/20）：3 題・作答 5 人次・4 人｜與原局相同 67%｜與百科AI首選相同 33%｜寫理由 2 則',
    );
    expect(simActivityLine(simStatsFromRows([], '2026-12-14', '2026-12-20'), '2026-12-14', '2026-12-20')).toBe('🧩 模擬瓦（12/14～12/20）：這週沒有人作答');
  });

  it('聊天: rows per day from the reading copy\'s 完成 rows only (its own run ids), never the chat itself', () => {
    const { days } = activityWindow(MONDAY);
    const rows = [
      ['2026-12-14', '完成', '120', '5', '2026-12-15 04:30:00', 'copy-aaaa1111'],
      ['2026-12-15', '進行中', '0', '0', '2026-12-16 04:30:00', 'copy-bbbb2222'],
      ['2026-12-15', '完成', '80', '4', '2026-12-16 04:31:00', 'copy-bbbb2222'],
      ['2026-12-15', '完成', '999', '4', '2026-12-16 04:31:00', 'abcd1234'],   // the main target's run id
      ['2026-12-16', '完成', '30', '2', '2026-12-17 04:30:00', 'copy-c'],
      ['2026-12-16', '完成', '35', '2', '2026-12-17 05:30:00', 'copy-d'],      // the later row of the day wins
      ['2026-12-21', '完成', '50', '2', '2026-12-22 04:30:00', 'copy-e'],      // outside
    ];
    const stats = chatStatsFromLogRows(rows, days);
    expect(stats.days.map((d) => d.messages)).toEqual([120, 80, 35, null, null, null, null]);
    expect(stats.total).toBe(235);
  });

  it('意見主題: last ISO week, LINE + DC summed; null without it', () => {
    const snaps = [
      { week: '2026-W51', line: { 意見: 2, bug: 1 }, discord: { 意見: 1, bug: 0 } },
      { week: '2026-W52', line: { 意見: 9 }, discord: {} },
    ];
    expect(previousWeekTopics(snaps, MONDAY)).toEqual({ week: '2026-W51', counts: { 意見: 3, bug: 1 } });
    expect(previousWeekTopics([], MONDAY)).toBeNull();
    expect(previousWeekTopics(null, MONDAY)).toBeNull();
  });
});

describe('weeklyActivity — reading the sheets (fake readers)', () => {
  const env = { GOOGLE_SERVICE_ACCOUNT_JSON: 'fake' } as NodeJS.ProcessEnv;
  afterEach(() => {
    __resetWeeklyActivityMemoForTests();
    vi.restoreAllMocks();
  });

  it('reads the two tabs of the private sheet; numbers only', async () => {
    const seen: Array<[string, string]> = [];
    const activity = await readWeeklyActivity(MONDAY, {
      env,
      topics: () => [{ week: '2026-W51', line: { 意見: 1 }, discord: {} }],
      readerFor: (sheetId) => ({
        readValues: async (range) => {
          seen.push([sheetId, range]);
          return range.includes('模擬瓦') ? [answer('2026-12-15 10:00:00', 'Q1', '3家', 'h1', '1235', { same: '是' })] : [['2026-12-15', '完成', '12', '1', '', 'copy-x']];
        },
      }),
    });
    expect(seen.map(([, range]) => range).sort()).toEqual(["'匯出紀錄'!A2:F", "'模擬瓦作答紀錄'!A2:M"]);
    // Both on the private sheet by default (never the public 阿瓦隆百科 workbook).
    expect(new Set(seen.map(([id]) => id)).size).toBe(1);
    expect(seen[0][0]).not.toBe('174L-by-dtP6IY1pRy8nMpG6_3RMBQXmAV4kTfIgmyIU');
    expect(activity?.sim?.answers).toBe(1);
    expect(activity?.chat?.total).toBe(12);
    expect(activity?.topics).toEqual({ week: '2026-W51', counts: { 意見: 1 } });
  });

  it('not configured / switched off / no credentials → null, without reading anything', async () => {
    const readerFor = vi.fn(() => null);
    expect(await readWeeklyActivity(MONDAY, { env: {}, readerFor })).toBeNull();
    const never = vi.fn();
    expect(await readWeeklyActivity(MONDAY, {
      env: { ...env, SIM_CHOICE_SHEET_ID: 'off', CHAT_EXPORT_READING_COPY_SHEET_ID: 'off' },
      readerFor: () => ({ readValues: never }),
    })).toBeNull();
    expect(never).not.toHaveBeenCalled();
    // The real default reader: no GOOGLE_SERVICE_ACCOUNT_JSON → no client → null (no network).
    expect(await readWeeklyActivity(MONDAY, { env: {} })).toBeNull();
    expect(await loadWeeklyActivity(MONDAY, { env: { ...env, STATS_DIGEST_ACTIVITY: 'off' }, readerFor: () => ({ readValues: never }) })).toBeNull();
    expect(never).not.toHaveBeenCalled();
  });

  it('an error or a slow sheet costs that block only, and never throws; the log has a code, not data', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const activity = await readWeeklyActivity(MONDAY, {
      env,
      timeoutMs: 20,
      readerFor: () => ({
        readValues: (range) => (range.includes('模擬瓦') ? Promise.reject(new Error('secret body')) : new Promise<unknown[][]>(() => undefined)),
      }),
      topics: () => [{ week: '2026-W51', line: { 意見: 1 }, discord: {} }],
    });
    expect(activity?.sim).toBeNull();
    expect(activity?.chat).toBeNull();
    expect(activity?.topics?.counts).toEqual({ 意見: 1 });
    const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('(Error)');
    expect(logged).toContain('(timeout)');
    expect(logged).not.toContain('secret body');
  });

  it('loadWeeklyActivity reads once per window (text and chart share it)', async () => {
    const readValues = vi.fn(async () => [] as unknown[][]);
    const opts = { env: { ...env, CHAT_EXPORT_READING_COPY_SHEET_ID: 'off' }, readerFor: () => ({ readValues }) };
    const a = await loadWeeklyActivity(MONDAY, opts);
    const b = await loadWeeklyActivity(MONDAY + 60_000, opts);
    expect(a).toBe(b);
    expect(readValues).toHaveBeenCalledTimes(1);
    expect(a?.sim?.answers).toBe(0);
  });
});
