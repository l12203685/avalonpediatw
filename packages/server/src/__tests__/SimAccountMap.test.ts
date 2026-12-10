/**
 * 模擬瓦帳號對照（站長 2026-12-10：「你可以把帳號記錄下來 我直接幫忙做連結綁定對照 mapping」）：
 * 新帳號加一列、舊帳號只更新、站長填了暱稱後作答列帶出玩家、雜湊回推舊列、寫入失敗重試、原始 id 不出現在回覆／log／語料。
 * 題庫是編的；帳號 id 是假的。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LearningCorpusRecord } from '../services/aiLearningCorpus';

const corpus: LearningCorpusRecord[] = [];
vi.mock('../services/aiLearningCorpus', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/aiLearningCorpus')>();
  return {
    ...real,
    recordLearningCorpus: async (r: LearningCorpusRecord): Promise<void> => { corpus.push(r); },
  };
});

import { parseSimCommand } from '../bots/simulation/commands';
import {
  SIM_CHOICE_HEADER,
  SIM_CHOICE_TAB,
  SimChoiceLog,
  choiceRowCells,
  columnLetter,
  retryDelayMs,
  type SimWhySheets,
} from '../bots/simulation/answerLog';
import {
  SIM_ACCOUNT_HEADER,
  SIM_ACCOUNT_TAB,
  SimAccountMap,
  cleanDisplayName,
  createSimAccountMap,
  discordDisplayName,
  parseAccountRows,
  type SimAccountSheets,
} from '../bots/simulation/accountMap';
import { SimEngine, simAccountOf, userKeyFor, type SimChoiceRow, type SimRequest } from '../bots/simulation/session';
import { simPlayerActor } from '../services/aiLearningCorpus';
import type { CellValue } from '../bots/digest/sheets';
import { fixtureBank } from './fixtures/simGames';

const BANK = fixtureBank();
const AT = Date.parse('2026-12-10T03:30:00Z');
/** 假的 LINE／Discord 帳號 id（格式跟真的一樣）。 */
const LINE_ID = 'U0123456789abcdef0123456789abcdef';
const LINE_ID2 = 'Ufedcba9876543210fedcba9876543210';
const DC_ID = '123456789012345678';

afterEach(() => {
  corpus.length = 0;
  vi.restoreAllMocks();
});

/** 記憶體裡的一張表：第 1 列是標題，readValues('…!A2:I') 回第 2 列起。 */
function fakeAccountSheets(): SimAccountSheets & {
  grid: CellValue[][];
  tabs: string[];
  calls: string[];
  failNext: number;
} {
  const f = {
    grid: [] as CellValue[][],
    tabs: [] as string[],
    calls: [] as string[],
    failNext: 0,
    maybeFail(step: string): void {
      f.calls.push(step);
      if (f.failNext > 0) { f.failNext -= 1; throw new Error(`boom-${step}`); }
    },
    listTabs: async () => f.tabs.map((title, i) => ({ title, sheetId: i + 1, index: i })),
    addTab: async (t: string) => { f.tabs.push(t); return f.tabs.length; },
    updateValues: async (_range: string, values: CellValue[][]) => { f.grid[0] = [...values[0]]; },
    readValues: async () => { f.maybeFail('read'); return f.grid.slice(1).map((r) => [...r]); },
    appendValues: async (_range: string, values: CellValue[][]) => {
      f.maybeFail('append');
      for (const v of values) f.grid.push([...v]);
    },
    batchUpdateValues: async (data: Array<{ range: string; values: CellValue[][] }>) => {
      f.maybeFail('batch');
      for (const d of data) {
        const m = /!A(\d+):G\d+$/u.exec(d.range);
        if (!m) throw new Error(`unexpected range ${d.range}`);
        const row = Number(m[1]) - 1;
        const cur = f.grid[row] ?? [];
        f.grid[row] = [...d.values[0], ...cur.slice(7)];
      }
    },
  };
  return f as never;
}

const choice = (over: Partial<SimChoiceRow> = {}): SimChoiceRow => ({
  at: AT, exerciseId: 'K7Q2M-4', kind: '2-5', quiz: '', seat: 3, by: userKeyFor({ platform: 'line', userId: LINE_ID }), platform: 'line',
  answer: '123', why: '', real: '124', sameAsReal: false, aiPick: '', type: '作答',
  account: simAccountOf({ platform: 'line', userId: LINE_ID }), ...over,
});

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

async function proposeAny(e: SimEngine, req: SimRequest, rows: unknown[]): Promise<string[]> {
  const texts: string[] = [];
  for (const team of ['12', '123', '1234', '12345']) {
    const before = rows.length;
    texts.push((await say(e, `/派 ${team}`, req)) ?? '');
    if (rows.length > before) return texts;
  }
  throw new Error('no team size accepted');
}

describe('account map sheet', () => {
  it('a new account gets one row (A–G only; 玩家暱稱 and 備註 never written), batched across answers', async () => {
    const sheets = fakeAccountSheets();
    const map = new SimAccountMap(sheets, { flushMs: 60_000, refreshMs: 0 });
    map.noteChoices([choice(), choice({ at: AT + 60_000 })]);
    map.noteChoices([choice({ type: '公布AI', by: '', account: '' })]);
    expect(sheets.calls).toEqual([]); // 還沒寫（批次）
    await map.flush();
    expect(sheets.tabs).toEqual([SIM_ACCOUNT_TAB]);
    expect(sheets.grid[0]).toEqual(SIM_ACCOUNT_HEADER);
    expect(sheets.grid).toHaveLength(2);
    const [row] = sheets.grid.slice(1);
    expect(row).toHaveLength(7);
    expect(row[0]).toBe('LINE');
    expect(row[1]).toBe(`line:${LINE_ID}`);
    expect(row[2]).toBe(userKeyFor({ platform: 'line', userId: LINE_ID }));
    expect(row[6]).toBe(2);
    expect(sheets.calls.filter((c) => c === 'append')).toHaveLength(1);
  });

  it('an existing account only updates 最近作答 and 作答數 (one batch call), keeping the 站長 columns', async () => {
    const sheets = fakeAccountSheets();
    sheets.tabs.push(SIM_ACCOUNT_TAB);
    sheets.grid = [
      [...SIM_ACCOUNT_HEADER],
      ['LINE', `line:${LINE_ID}`, 'line:aaaaaaaaaaaa', '小明', '2026-12-01 10:00', '2026-12-01 10:00', 4, 'HAO', '常玩'],
    ];
    const map = new SimAccountMap(sheets, { flushMs: 0, refreshMs: 0 });
    map.noteChoices([choice()]);
    await map.flush();
    expect(sheets.grid).toHaveLength(2);
    expect(sheets.grid[1].slice(0, 5)).toEqual(['LINE', `line:${LINE_ID}`, 'line:aaaaaaaaaaaa', '小明', '2026-12-01 10:00']);
    expect(sheets.grid[1][6]).toBe(5);
    expect(sheets.grid[1][7]).toBe('HAO');
    expect(sheets.grid[1][8]).toBe('常玩');
    expect(sheets.calls).not.toContain('append');
  });

  it('LINE answers without a user id (line:*) add no row', async () => {
    const sheets = fakeAccountSheets();
    const map = new SimAccountMap(sheets, { flushMs: 0, refreshMs: 0 });
    map.noteChoices([choice({ by: 'line:*', account: 'line:*' })]);
    await map.flush();
    expect(sheets.grid.slice(1)).toHaveLength(0);
    expect(map.playerFor('line:*', 'line:*')).toBe('');
  });

  it('the display name is fetched once per new account and written to 顯示名稱', async () => {
    const sheets = fakeAccountSheets();
    const map = new SimAccountMap(sheets, { flushMs: 60_000, refreshMs: 0 });
    const nameOf = vi.fn(async () => ' 小 明\n');
    map.noteChoices([choice()], { nameOf });
    map.noteChoices([choice()], { nameOf });
    await new Promise((r) => setTimeout(r, 0));
    await map.flush();
    expect(nameOf).toHaveBeenCalledTimes(1);
    expect(sheets.grid[1][3]).toBe('小 明');
  });

  it('站長 fills 玩家暱稱 → refresh builds account→player and hash→player; a hash-only row (old answers) gets the account filled in, not a new row', async () => {
    const sheets = fakeAccountSheets();
    const hash2 = userKeyFor({ platform: 'line', userId: LINE_ID2 });
    sheets.tabs.push(SIM_ACCOUNT_TAB);
    sheets.grid = [
      [...SIM_ACCOUNT_HEADER],
      ['DC', `discord:${DC_ID}`, userKeyFor({ platform: 'discord', userId: DC_ID }), 'hao', '', '', 3, 'HAO', ''],
      ['', '', hash2, '', '', '', '', '阿傑', '從舊作答列回推'],
    ];
    const map = new SimAccountMap(sheets, { flushMs: 0, refreshMs: 0 });
    await map.refresh();
    expect(map.playerFor(`discord:${DC_ID}`)).toBe('HAO');
    expect(map.playerFor('', userKeyFor({ platform: 'discord', userId: DC_ID }))).toBe('HAO');
    expect(map.playerFor('', hash2)).toBe('阿傑');
    expect(map.playerFor(`line:${LINE_ID2}`, hash2)).toBe('阿傑');
    expect(map.playerFor(`line:${LINE_ID}`, 'line:nobody')).toBe('');

    map.noteChoices([choice({ by: hash2, account: `line:${LINE_ID2}` })]);
    await map.flush();
    expect(sheets.grid).toHaveLength(3);
    expect(sheets.grid[2].slice(0, 3)).toEqual(['LINE', `line:${LINE_ID2}`, hash2]);
    expect(sheets.grid[2][6]).toBe(1);
    expect(sheets.grid[2][7]).toBe('阿傑');
    expect(sheets.grid[2][8]).toBe('從舊作答列回推');
  });

  it('a failed write is retried: counts are put back, with exponential backoff; only counts are logged', async () => {
    vi.useFakeTimers();
    try {
      const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const sheets = fakeAccountSheets();
      const map = new SimAccountMap(sheets, { flushMs: 60_000, refreshMs: 0 });
      sheets.failNext = 2;
      map.noteChoices([choice()]);
      await map.flush();
      expect(sheets.grid.slice(1)).toHaveLength(0);
      expect(map.status().pending).toBe(1);
      map.noteChoices([choice({ at: AT + 1 })]);
      await vi.advanceTimersByTimeAsync(retryDelayMs(1));
      expect(sheets.grid.slice(1)).toHaveLength(0); // 第二次也失敗
      await vi.advanceTimersByTimeAsync(retryDelayMs(2));
      expect(sheets.grid.slice(1)).toHaveLength(1);
      expect(sheets.grid[1][6]).toBe(2);
      const logged = err.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(logged).toContain('account map write failed');
      expect(logged).not.toContain(LINE_ID);
    } finally {
      vi.useRealTimers();
    }
  });

  it('parse / names / env helpers', () => {
    expect(parseAccountRows([['LINE', 'line:x', 'line:h', '', '', '', '3', ' A ', ''], [], ['', '', 'line:h2']]).map((r) => [r.row, r.count, r.player])).toEqual([[2, 3, 'A'], [4, 0, '']]);
    expect(cleanDisplayName('a\u0000b  c')).toBe('ab c');
    expect(discordDisplayName({ globalName: '阿浩', username: 'hao' })).toBe('阿浩（@hao）');
    expect(discordDisplayName({ globalName: null, username: 'hao' })).toBe('hao');
    expect(createSimAccountMap({ SIM_CHOICE_SHEET_ID: 'off' })).toBeNull();
    expect(createSimAccountMap({ SIM_WHY_SHEET_ID: 'off' })).toBeNull();
  });
});

describe('作答紀錄 with 帳號 and 玩家', () => {
  it('cells end with 帳號 and 玩家; the old 作答者（雜湊）column is kept', () => {
    const cells = choiceRowCells({ ...choice(), player: 'HAO' });
    expect(cells).toHaveLength(SIM_CHOICE_HEADER.length);
    expect(SIM_CHOICE_HEADER.slice(-2)).toEqual(['帳號', '玩家']);
    expect(SIM_CHOICE_HEADER[5]).toBe('作答者（雜湊）');
    expect(cells.slice(-2)).toEqual([`line:${LINE_ID}`, 'HAO']);
    expect(cells[5]).toMatch(/^line:[0-9a-f]{12}$/u);
    expect(columnLetter(SIM_CHOICE_HEADER.length - 1)).toBe('O');
    expect(columnLetter(26)).toBe('AA');
  });

  it('after 站長 fills a nickname, the engine puts 玩家 on the answer row; line:* rows get 帳號 line:* and no player', async () => {
    const sheets = fakeAccountSheets();
    sheets.tabs.push(SIM_ACCOUNT_TAB);
    sheets.grid = [[...SIM_ACCOUNT_HEADER], ['LINE', `line:${LINE_ID}`, userKeyFor({ platform: 'line', userId: LINE_ID }), '', '', '', 1, 'HAO', '']];
    const map = new SimAccountMap(sheets, { flushMs: 60_000, refreshMs: 0 });
    await map.refresh();
    const rows: SimChoiceRow[] = [];
    const e = engine({ choiceSink: (r, meta) => { rows.push(...r); map.noteChoices(r, meta); }, playerOf: (a, h) => map.playerFor(a, h) });
    const owner: SimRequest = { platform: 'line', chatId: 'C1', userId: LINE_ID, shared: true };
    await say(e, '/模擬 忠臣 4', owner);
    await proposeAny(e, owner, rows);
    await proposeAny(e, { platform: 'line', chatId: 'C1', shared: true }, rows);
    const answers = rows.filter((r) => r.type === '作答');
    expect(answers[0]).toMatchObject({ account: `line:${LINE_ID}`, player: 'HAO' });
    expect(answers[1]).toMatchObject({ account: 'line:*', by: 'line:*', player: '' });
  });

  it('a failed 作答紀錄 write goes back to the front of the queue and is retried with backoff (cap unchanged)', async () => {
    vi.useFakeTimers();
    try {
      const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      let fail = 1;
      const appended: CellValue[][][] = [];
      const sheets: SimWhySheets = {
        listTabs: async () => [{ title: SIM_CHOICE_TAB, sheetId: 1, index: 0 }],
        addTab: async () => 1,
        updateValues: async () => undefined,
        appendValues: async (_r, v) => { if (fail > 0) { fail -= 1; throw new Error('quota'); } appended.push(v); },
      };
      const log = new SimChoiceLog(sheets, 2_000);
      log.append([choice({ answer: 'A' })]);
      await log.flush();
      expect(appended).toHaveLength(0);
      expect(log.pendingCount).toBe(1);
      log.append([choice({ answer: 'B' })]);
      await vi.advanceTimersByTimeAsync(retryDelayMs(1));
      expect(appended).toHaveLength(1);
      expect(appended[0].map((c) => c[7])).toEqual(['A', 'B']); // 失敗的那批在前面
      expect(log.pendingCount).toBe(0);
      const logged = err.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(logged).toContain('1 rows');
      expect(logged).not.toContain(LINE_ID);
      expect(retryDelayMs(1)).toBe(5_000);
      expect(retryDelayMs(2)).toBe(10_000);
      expect(retryDelayMs(50)).toBe(10 * 60_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an old 13-column tab gets the two new header cells (only the missing ones) and enough columns', async () => {
    const updates: Array<[string, CellValue[][]]> = [];
    const ensure = vi.fn(async () => undefined);
    const sheets: SimWhySheets = {
      listTabs: async () => [{ title: SIM_CHOICE_TAB, sheetId: 7, index: 0 }],
      addTab: async () => 1,
      updateValues: async (r, v) => { updates.push([r, v]); },
      appendValues: async () => undefined,
      readValues: async () => [SIM_CHOICE_HEADER.slice(0, 13)],
      ensureColumns: ensure,
    };
    const log = new SimChoiceLog(sheets, 0);
    log.append([choice()]);
    await log.flush();
    expect(ensure).toHaveBeenCalledWith(7, SIM_CHOICE_HEADER.length);
    expect(updates).toEqual([[`'${SIM_CHOICE_TAB}'!N1:O1`, [['帳號', '玩家']]]]);
  });
});

describe('privacy: raw account ids stay in the private sheet only', () => {
  it('replies, logs and the learning corpus never contain the raw id; corpus uses the nickname when mapped, the hash otherwise', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const map = new Map<string, string>([[`line:${LINE_ID}`, 'HAO']]);
    const rows: SimChoiceRow[] = [];
    const e = engine({
      choiceSink: (r) => rows.push(...r),
      playerOf: (a, h) => map.get(a) ?? (h === userKeyFor({ platform: 'line', userId: LINE_ID }) ? 'HAO' : ''),
    });
    const texts: string[] = [];
    const mapped: SimRequest = { platform: 'line', chatId: 'C1', userId: LINE_ID, shared: true };
    const unmapped: SimRequest = { platform: 'discord', chatId: 'C1', userId: DC_ID, explicit: true };
    texts.push((await say(e, '/模擬 忠臣 4', mapped)) ?? '');
    texts.push(...await proposeAny(e, mapped, rows));
    texts.push((await say(e, '/公布', mapped)) ?? '');
    texts.push((await say(e, '/模擬 忠臣 4', unmapped)) ?? '');
    texts.push(...await proposeAny(e, unmapped, rows));
    texts.push((await say(e, '/公布', unmapped)) ?? '');
    await new Promise((r) => setTimeout(r, 0));

    const everything = [texts.join('\n'), ...[log, warn, err].flatMap((s) => s.mock.calls.map((c) => c.join(' ')))].join('\n');
    expect(everything).not.toContain(LINE_ID);
    expect(everything).not.toContain(DC_ID);

    expect(corpus.length).toBeGreaterThanOrEqual(2);
    const corpusText = JSON.stringify(corpus);
    expect(corpusText).not.toContain(LINE_ID);
    expect(corpusText).not.toContain(DC_ID);
    const actors = corpus.flatMap((c) => c.decisions.map((d) => d.actorHash));
    expect(actors).toContain('player:HAO');
    expect(actors.some((a) => /^u:[0-9a-f]{12}$/u.test(a))).toBe(true);
    // 作答紀錄（私人試算表）才有原始 id
    expect(rows.filter((r) => r.type === '作答').map((r) => r.account)).toEqual([`line:${LINE_ID}`, `discord:${DC_ID}`]);
  });

  it('simPlayerActor refuses things that look like account ids', () => {
    expect(simPlayerActor('HAO')).toBe('player:HAO');
    expect(simPlayerActor('  ')).toBeNull();
    expect(simPlayerActor(LINE_ID)).toBeNull();
    expect(simPlayerActor(DC_ID)).toBeNull();
    expect(simPlayerActor(`line:${LINE_ID}`)).toBeNull();
  });
});
