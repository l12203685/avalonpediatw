/**
 * 模擬瓦每一次作答都記錄（站長 2026-12-09）：沒寫理由也寫；欄位；寫入失敗不擋作答和公布；舊分頁照舊。題庫是編的。
 */
import { describe, expect, it, vi } from 'vitest';
import { parseSimCommand } from '../bots/simulation/commands';
import {
  SIM_CHOICE_HEADER,
  SIM_CHOICE_PENDING_MAX,
  SIM_CHOICE_TAB,
  SIM_WHY_HEADER,
  SimChoiceLog,
  choiceRowCells,
  createSimChoiceLog,
  whyRowCells,
  type SimWhySheets,
} from '../bots/simulation/answerLog';
import { SimEngine, whyRowsOf, type SimChoiceRow, type SimRequest, type SimWhyRow } from '../bots/simulation/session';
import { fixtureBank } from './fixtures/simGames';

const BANK = fixtureBank();
const AT = Date.parse('2026-11-30T03:30:00Z');

function engine(opts: Partial<ConstructorParameters<typeof SimEngine>[0]> = {}): SimEngine {
  return new SimEngine({ bank: async () => BANK, now: () => AT, random: () => () => 0, avoidRecent: false, rateLimit: { windowMs: 1, max: 1_000_000 }, ...opts });
}

async function say(e: SimEngine, text: string, req: SimRequest): Promise<string | null> {
  const cmd = parseSimCommand(text);
  if (!cmd) return null;
  const r = await e.handle(cmd, req);
  if (!r) return null;
  r.commit();
  return r.text;
}

function fakeSheets(over: Partial<SimWhySheets> = {}): SimWhySheets & { appended: unknown[][][]; tabs: string[] } {
  const f = {
    appended: [] as unknown[][][],
    tabs: [] as string[],
    listTabs: async () => f.tabs.map((title) => ({ title, sheetId: 1 })),
    addTab: async (t: string) => { f.tabs.push(t); return 1; },
    updateValues: async () => undefined,
    appendValues: async (_r: string, v: unknown[][]) => { f.appended.push(v as never); },
    ...over,
  };
  return f as never;
}

/** 派票題：試各種人數，回傳收下的那一隊（隊伍大小看題目那一刻的回合）。 */
async function proposeAny(e: SimEngine, req: SimRequest, rows: unknown[], why = ''): Promise<string> {
  for (const team of ['12', '123', '1234', '12345']) {
    const before = rows.length;
    await say(e, `/派 ${team}${why ? ` ${why}` : ''}`, req);
    if (rows.length > before) return team;
  }
  throw new Error('no team size accepted');
}

describe('every answer is recorded, with or without a reason', () => {
  it('a /派 with no reason, a /派 with one, and a /刺 all reach choiceSink at answer time (before any reveal)', async () => {
    const rows: SimChoiceRow[] = [];
    const e = engine({ choiceSink: (r) => rows.push(...r) });
    const owner: SimRequest = { platform: 'line', chatId: 'C1', userId: 'U1', shared: true };
    await say(e, '/模擬 忠臣 4', owner);
    const team = await proposeAny(e, owner, rows);
    await proposeAny(e, { ...owner, userId: 'U2' }, rows, '他很怪');
    const mine = rows.filter((r) => r.type === '作答');
    expect(mine.map((r) => r.why)).toEqual(['', '他很怪']);
    expect(mine[0].answer).toBe(team);
    expect(typeof mine[0].sameAsReal).toBe('boolean');
    for (const r of mine) {
      expect(r.platform).toBe('line');
      expect(r.by).toMatch(/^line:[0-9a-f]+$/u);
      expect(r.by).not.toContain('U1');
      expect(r.exerciseId).not.toBe('');
      expect(typeof r.real).toBe('string');
      expect(r.aiPick).toBe('');
    }
  });

  it('a wrong-size /派 is not recorded (it is not an answer)', async () => {
    const rows: SimChoiceRow[] = [];
    const e = engine({ choiceSink: (r) => rows.push(...r) });
    const owner: SimRequest = { platform: 'discord', chatId: 'C1', userId: 'U1', explicit: true };
    await say(e, '/模擬 忠臣 4', owner);
    await say(e, '/派 1', owner);
    expect(rows).toHaveLength(0);
  });

  it('a lake answer with no reason is recorded; the old why rows still only hold the answers with a reason', async () => {
    const rows: SimChoiceRow[] = [];
    const whys: SimWhyRow[] = [];
    const e = engine({ choiceSink: (r) => rows.push(...r), answerSink: (r) => whys.push(...r) });
    const owner: SimRequest = { platform: 'line', chatId: 'C1', userId: 'U1', shared: true };
    await say(e, '/模擬 湖0', owner);
    await say(e, '/湖 3', owner);
    await say(e, '/湖 5 他投票怪', { ...owner, userId: 'U2' });
    const answers = rows.filter((r) => r.type === '作答');
    expect(answers.map((r) => r.answer)).toEqual(['3家', '5家']);
    expect(answers.map((r) => r.why)).toEqual(['', '他投票怪']);
    expect(answers[0].kind).toContain('湖');
    expect(answers[0].real).toMatch(/^\d家$/u);
    expect(typeof answers[0].sameAsReal).toBe('boolean');
    await say(e, '/公布', owner);
    expect(whys).toHaveLength(1); // 舊分頁照舊：只有寫了理由的
    expect(whys[0].why).toBe('他投票怪');
    expect(whyRowCells(whys[0])).toHaveLength(SIM_WHY_HEADER.length);
  });

  it('a /刺 (no reason possible) is recorded with the real kill', async () => {
    const rows: SimChoiceRow[] = [];
    const e = engine({ choiceSink: (r) => rows.push(...r) });
    const owner: SimRequest = { platform: 'discord', chatId: 'C1', userId: 'U1', explicit: true };
    await say(e, '/模擬 刺殺', owner);
    for (const seat of [1, 2, 3, 4, 5, 6, 7, 8, 9, 0]) {
      await say(e, `/刺 ${seat}`, owner);
      if (rows.length) break;
    }
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: '刺殺', why: '', type: '作答', platform: 'discord' });
    expect(rows[0].answer).toMatch(/^\d家$/u);
  });

  it('reveal sends one 公布AI row when an AI pick exists; none when it does not; /結束 still keeps the answers', async () => {
    const rows: SimChoiceRow[] = [];
    const e = engine({
      choiceSink: (r) => rows.push(...r),
      aiPicks: async () => ({ kind: 'team', picks: [{ seats: [1, 2, 3], p: 0.6 }], others: 0.4, samples: 10 }),
    });
    const owner: SimRequest = { platform: 'discord', chatId: 'C1', userId: 'U1', explicit: true };
    await say(e, '/模擬 忠臣 4', owner);
    await proposeAny(e, owner, rows);
    await say(e, '/公布', owner);
    const ai = rows.filter((r) => r.type === '公布AI');
    expect(ai).toHaveLength(1);
    expect(ai[0]).toMatchObject({ aiPick: '123', by: '', answer: '' });
    expect(rows.filter((r) => r.type === '作答').length).toBeGreaterThanOrEqual(1);

    const rows2: SimChoiceRow[] = [];
    const e2 = engine({ choiceSink: (r) => rows2.push(...r) });
    await say(e2, '/模擬 忠臣 4', owner);
    await proposeAny(e2, owner, rows2);
    await say(e2, '/結束', owner);
    expect(rows2.some((r) => r.type === '作答')).toBe(true);
    expect(rows2.some((r) => r.type === '公布AI')).toBe(false);
  });

  it('a throwing choiceSink does not block the answer or the reveal', async () => {
    const e = engine({ choiceSink: () => { throw new Error('boom'); } });
    const owner: SimRequest = { platform: 'line', chatId: 'C1', userId: 'U1', shared: true };
    await say(e, '/模擬 忠臣 4', owner);
    let ok = false;
    for (const t of ['12', '123', '1234', '12345']) ok ||= ((await say(e, `/派 ${t}`, owner)) ?? '').includes('收到');
    expect(ok).toBe(true);
    expect(await say(e, '/公布', owner)).toContain('公布');
  });
});

describe('SimChoiceLog', () => {
  const row = (over: Partial<SimChoiceRow> = {}): SimChoiceRow => ({
    at: AT, exerciseId: '1-2-3', kind: '2-5', quiz: '2026-11-30#0', seat: 10, by: 'discord:abc', platform: 'discord',
    answer: '103', why: '', real: '102', sameAsReal: false, aiPick: '', type: '作答', ...over,
  });

  it('cells match the header, old columns first; platform and flags are readable; blank reason stays blank', () => {
    const cells = choiceRowCells(row());
    expect(cells).toHaveLength(SIM_CHOICE_HEADER.length);
    expect(cells[4]).toBe('0家');
    expect(cells[6]).toBe('DC');
    expect(cells[8]).toBe('');
    expect(cells[10]).toBe('否');
    expect(choiceRowCells(row({ platform: 'line', sameAsReal: true }))[6]).toBe('LINE');
    expect(choiceRowCells(row({ platform: 'line', sameAsReal: true }))[10]).toBe('是');
    expect(choiceRowCells(row({ sameAsReal: undefined }))[10]).toBe('');
    expect(SIM_CHOICE_HEADER.slice(0, 6)).toEqual(SIM_WHY_HEADER.slice(0, 6));
  });

  it('creates the tab once, batches rows, and flush writes them', async () => {
    const sheets = fakeSheets();
    const log = new SimChoiceLog(sheets, 0);
    log.append([row(), row({ answer: '104' })]);
    await log.flush();
    log.append([row()]);
    await log.flush();
    expect(sheets.tabs).toEqual([SIM_CHOICE_TAB]);
    expect(sheets.appended.map((a) => a.length)).toEqual([2, 1]);
  });

  it('an existing tab is reused; a failing write is swallowed (only counts are logged, never answers) and the next write still works', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let fail = true;
    const sheets = fakeSheets({
      listTabs: async () => [{ title: SIM_CHOICE_TAB, sheetId: 1 }],
      appendValues: async () => { if (fail) throw new Error('secret-answer-103'); },
    });
    const log = new SimChoiceLog(sheets, 0);
    log.append([row({ answer: '103', why: '私人理由' })]);
    await expect(log.flush()).resolves.toBeUndefined();
    fail = false;
    log.append([row()]);
    await expect(log.flush()).resolves.toBeUndefined();
    const logged = err.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('1 rows');
    expect(logged).not.toContain('103');
    expect(logged).not.toContain('私人理由');
    err.mockRestore();
  });

  it('a backlog beyond the cap drops the oldest rows', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const sheets = fakeSheets();
    const log = new SimChoiceLog(sheets, 60_000);
    log.append(Array.from({ length: SIM_CHOICE_PENDING_MAX + 3 }, (_, i) => row({ answer: String(i) })));
    await log.flush();
    expect(sheets.appended[0]).toHaveLength(SIM_CHOICE_PENDING_MAX);
    expect(sheets.appended[0][0][7]).toBe('3');
    err.mockRestore();
  });

  it('env switch: off means no log', () => {
    expect(createSimChoiceLog({ SIM_CHOICE_SHEET_ID: 'off' })).toBeNull();
    expect(createSimChoiceLog({ SIM_WHY_SHEET_ID: 'off' })).toBeNull();
    expect(createSimChoiceLog({ SIM_CHOICE_SHEET_ID: 'OFF', SIM_WHY_SHEET_ID: 'x' })).toBeNull();
  });
});

describe('old data stays compatible', () => {
  it('stored sessions with answers that have no why still parse and whyRowsOf skips them', () => {
    const game = BANK.games[0];
    const session = { exerciseId: 'x', seat: 1, quiz: undefined, lake: undefined, assassin: false, decision: 0, kills: [], answers: new Map([[0, [{ team: [1, 2], coAnswer: false, by: 'line:a' }]]]) };
    expect(whyRowsOf(game, session as never, AT)).toEqual([]);
  });
});
