import { describe, it, expect } from 'vitest';
import {
  PearlLife,
  findMapsLinks,
  parseCommand,
  parseTodo,
  parseEvent,
  placeNameFromUrl,
  taipeiNow,
  TODO_TAB,
  RESTAURANT_TAB,
  BOT_LOG_TAB,
  type PearlLifeSheets,
} from '../bots/pearl/life';
import type { CalendarEvent, NewCalendarEvent, PearlCalendarApi } from '../bots/pearl/calendar';
import { readPearlConfig, PEARL_DEFAULT_CALENDAR_ID } from '../bots/pearl/config';

// 2026-12-18（五）10:00 台北
const FRI_10 = Date.parse('2026-12-18T10:00:00+08:00');

class FakeSheets implements PearlLifeSheets {
  data = new Map<string, unknown[][]>();
  constructor(tabs: string[] = []) {
    for (const t of tabs) this.data.set(t, []);
  }
  private tab(range: string): string {
    return range.match(/^'((?:[^']|'')+)'!/)![1].replace(/''/g, "'");
  }
  private rowOf(range: string): number {
    const m = range.match(/![A-Z]+(\d+)/);
    return m ? Number(m[1]) : 1;
  }
  async listTabs() {
    return [...this.data.keys()].map((title, i) => ({ sheetId: i + 1, title, index: i }));
  }
  async addTab(title: string) {
    this.data.set(title, []);
    return this.data.size;
  }
  async readValues(range: string) {
    const rows = this.data.get(this.tab(range)) ?? [];
    return rows.slice(this.rowOf(range) - 1);
  }
  async updateValues(range: string, values: unknown[][]) {
    const rows = this.data.get(this.tab(range))!;
    const r = this.rowOf(range) - 1;
    const col = range.match(/!([A-Z])/)![1].charCodeAt(0) - 65;
    values.forEach((v, i) => {
      const row = (rows[r + i] ??= []);
      v.forEach((c, j) => (row[col + j] = c));
    });
  }
  async appendValues(range: string, values: unknown[][]) {
    const rows = this.data.get(this.tab(range))!;
    if (rows.length === 0) rows.push(['header']);
    rows.push(...values.map((v) => [...v]));
  }
}

class FakeCalendar implements PearlCalendarApi {
  inserted: NewCalendarEvent[] = [];
  patched: Array<[string, string]> = [];
  events: CalendarEvent[] = [];
  fail = false;
  async listEvents() {
    if (this.fail) throw Object.assign(new Error('x'), { name: 'CalendarError', step: 'list', status: 403 });
    return this.events;
  }
  async insertEvent(ev: NewCalendarEvent) {
    if (this.fail) throw Object.assign(new Error('x'), { name: 'CalendarError', step: 'insert', status: 403 });
    this.inserted.push(ev);
    return `ev${this.inserted.length}`;
  }
  async patchSummary(id: string, summary: string) {
    this.patched.push([id, summary]);
  }
  deleted: string[] = [];
  async deleteEvent(id: string) {
    this.deleted.push(id);
  }
}

function make(over: { now?: number; cal?: FakeCalendar | null; sheets?: FakeSheets } = {}) {
  const sheets = over.sheets ?? new FakeSheets();
  const cal = over.cal === undefined ? new FakeCalendar() : over.cal;
  const sent: string[] = [];
  let now = over.now ?? FRI_10;
  const life = new PearlLife({
    sheets,
    calendar: cal,
    broadcast: async (t) => {
      sent.push(t);
    },
    now: () => now,
    random: () => 0,
    fetchImpl: (async () => new Response(null, { status: 404 })) as unknown as typeof fetch,
  });
  return { life, sheets, cal, sent, setNow: (ms: number) => (now = ms) };
}

const msg = (text: string, platform: 'LINE' | 'DC' = 'LINE') => ({ platform, text, speaker: '狒狒', messageId: 'm1', at: FRI_10 });

describe('parseTodo', () => {
  const today = '2026-12-18'; // 週五
  it('reads relative days and times', () => {
    expect(parseTodo('繳電費 明天', today)).toEqual({ text: '繳電費', date: '2026-12-19', time: null });
    expect(parseTodo('帶珍珠打疫苗 12/20 下午3點', today)).toEqual({ text: '帶珍珠打疫苗', date: '2026-12-20', time: '15:00' });
    expect(parseTodo('晚餐 週六 19:30', today)).toEqual({ text: '晚餐', date: '2026-12-19', time: '19:30' });
    expect(parseTodo('看牙 下週二 上午9點半', today)).toEqual({ text: '看牙', date: '2026-12-22', time: '09:30' });
    expect(parseTodo('買貓砂', today)).toEqual({ text: '買貓砂', date: null, time: null });
    expect(parseTodo('開會 8點', today)).toEqual({ text: '開會', date: '2026-12-18', time: '08:00' });
  });
  it('rolls a past month-day into next year', () => {
    expect(parseTodo('續約 1/5', today).date).toBe('2027-01-05');
    expect(parseTodo('2027/02/03 報稅', today)).toEqual({ text: '報稅', date: '2027-02-03', time: null });
    expect(parseTodo('1月10日 聚餐', today).date).toBe('2027-01-10');
  });
});

describe('parseCommand', () => {
  it('recognises commands and ignores chat', () => {
    expect(parseCommand('/待辦 買貓砂')).toEqual({ kind: 'todo', body: '買貓砂' });
    expect(parseCommand('待辦：買貓砂 明天')).toEqual({ kind: 'todo', body: '買貓砂 明天' });
    expect(parseCommand('/完成 3 5')).toEqual({ kind: 'done', ids: [3, 5] });
    expect(parseCommand('完成：#2')).toEqual({ kind: 'done', ids: [2] });
    expect(parseCommand('/待辦清單')).toEqual({ kind: 'list' });
    expect(parseCommand('/吃什麼 日式')).toEqual({ kind: 'eat', filter: '日式' });
    expect(parseCommand('/今天')).toEqual({ kind: 'day', offset: 0 });
    expect(parseCommand('今天吃什麼')).toBeNull();
    expect(parseCommand('我待辦太多了')).toBeNull();
  });
});

describe('maps links', () => {
  it('finds links and reads a place name', () => {
    expect(findMapsLinks('看這家 https://maps.app.goo.gl/AbC123 不錯')).toEqual(['https://maps.app.goo.gl/AbC123']);
    expect(placeNameFromUrl('https://www.google.com/maps/place/%E7%9F%A5%E5%BF%83%E5%AF%AE/@25.0,121.5,17z')).toBe('知心寮');
  });
});

describe('PearlLife', () => {
  it('adds a dated todo to the sheet and the calendar, then completes it', async () => {
    const { life, sheets, cal } = make();
    const r = await life.handleMessage(msg('/待辦 帶珍珠打疫苗 12/20 下午3點'));
    expect(r.text).toContain('#1 帶珍珠打疫苗');
    expect(r.text).toContain('已放進共用日曆');
    expect(cal!.inserted[0]).toMatchObject({ summary: '帶珍珠打疫苗', date: '2026-12-20', time: '15:00' });
    const row = sheets.data.get(TODO_TAB)![1];
    expect(row.slice(0, 5)).toEqual([1, '帶珍珠打疫苗', '2026-12-20', '15:00', '未完成']);
    expect(row[8]).toBe('ev1');

    const r2 = await life.handleMessage(msg('待辦：買貓砂'));
    expect(r2.text).toBe('記下了 #2 買貓砂。');
    expect(cal!.inserted).toHaveLength(1);

    const r3 = await life.handleMessage(msg('/完成 1 9'));
    expect(r3.text).toContain('完成：#1 帶珍珠打疫苗');
    expect(r3.text).toContain('找不到 #9');
    expect(sheets.data.get(TODO_TAB)![1][4]).toBe('完成');
    expect(cal!.patched).toEqual([['ev1', '✓ 帶珍珠打疫苗']]);

    const list = await life.handleMessage(msg('/待辦清單'));
    expect(list.text).toBe('未完成的待辦：\n#2 買貓砂');
  });

  it('keeps the todo when the calendar is not shared yet', async () => {
    const cal = new FakeCalendar();
    cal.fail = true;
    const { life, sheets } = make({ cal });
    const r = await life.handleMessage(msg('/待辦 繳電費 明天'));
    expect(r.text).toContain('日曆還沒開權限');
    expect(sheets.data.get(TODO_TAB)![1][1]).toBe('繳電費');
  });

  it('logs a maps link once and reacts', async () => {
    const { life, sheets } = make({ sheets: new FakeSheets([RESTAURANT_TAB]) });
    const link = 'https://www.google.com/maps/place/%E6%9C%9D%E7%82%AD/@1,2,3z';
    const r = await life.handleMessage(msg(`這家 ${link}`, 'DC'));
    expect(r).toEqual({ text: null, react: '🍽️' });
    const r2 = await life.handleMessage(msg(link, 'DC'));
    expect(r2.react).toBeUndefined();
    const rows = sheets.data.get(RESTAURANT_TAB)!;
    expect(rows).toHaveLength(2);
    expect(rows[1].slice(0, 3)).toEqual(['朝炭', link, '想吃']);
  });

  it('picks restaurants by filter', async () => {
    const sheets = new FakeSheets([RESTAURANT_TAB]);
    sheets.data.set(RESTAURANT_TAB, [
      ['header'],
      ['A 店', '', '清單內', '', '', '', '', '日式', '拉麵', '低(推估)', '未知'],
      ['B 店', '', '清單內', '', '', '', '', '西式', '早午餐', '未知', '可'],
      ['C 店', '', '已歇業', '', '', '', '', '日式', '壽司', '未知', '未知'],
    ]);
    const { life } = make({ sheets });
    const r = await life.handleMessage(msg('/吃什麼 日式'));
    expect(r.text).toContain('從 1 家裡挑了 1 家');
    expect(r.text).toContain('A 店（日式／拉麵／低(推估)）');
    const p = await life.handleMessage(msg('/吃什麼 寵物'));
    expect(p.text).toContain('B 店');
  });

  it('sends the daily digest once at 06:30, the evening check at 22:30 and the weekly on Sunday', async () => {
    const cal = new FakeCalendar();
    cal.events = [
      { id: 'a', summary: '看展', start: '2026-12-19T14:00:00+08:00', end: '2026-12-19T16:00:00+08:00', allDay: false },
      { id: 'b', summary: '旅行', start: '2026-12-19', end: '2026-12-21', allDay: true },
    ];
    const sat0620 = Date.parse('2026-12-19T06:20:00+08:00');
    const { life, sent, setNow, sheets } = make({ cal, now: sat0620 });
    await life.tick();
    expect(sent).toHaveLength(0);
    setNow(Date.parse('2026-12-19T06:30:00+08:00'));
    await life.tick();
    await life.tick();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toBe(
      ['早安，今天是 12/19（六）', '', '[行程]', '', '- 14:00–16:00 看展', '- 12/19（六）–12/20（日） 全天 旅行', '', '[待辦]', '', '- 沒有到期的'].join('\n'),
    );
    expect(sent[0]).toContain('- 14:00–16:00 看展');
    expect(sent[0]).toContain('12/19（六）–12/20（日） 全天 旅行');
    expect(sheets.data.get(BOT_LOG_TAB)![1].slice(1)).toEqual(['daily', '2026-12-19']);

    // 重開機（新物件、同一份試算表）不重發
    const again = new PearlLife({ sheets, calendar: cal, broadcast: async (t) => void sent.push(t), now: () => Date.parse('2026-12-19T07:30:00+08:00') });
    await again.tick();
    expect(sent).toHaveLength(1);

    setNow(Date.parse('2026-12-19T22:30:00+08:00'));
    await life.tick();
    await life.tick();
    expect(sent).toHaveLength(2);
    expect(sent[1].split('\n').slice(0, 3)).toEqual(['明天是 12/20（日），行程確認一下，要補充或修正直接在群組說', '', '[行程]']);
    expect(sent[1]).toContain('全天 旅行');

    setNow(Date.parse('2026-12-20T22:30:00+08:00'));
    await life.tick();
    expect(sent).toHaveLength(5);
    expect(sent[2].startsWith('一週回顧 12/14（一）–12/20（日）')).toBe(true);
    expect(sent[3].startsWith('下週行程')).toBe(true);
    expect(sent[4].startsWith('明天是 12/21（一）')).toBe(true);
  });

  it('taipeiNow converts from UTC', () => {
    expect(taipeiNow(Date.parse('2026-12-19T22:50:00Z'))).toEqual({ date: '2026-12-20', weekday: 0, minutes: 6 * 60 + 50 });
  });
});

describe('config', () => {
  it('defaults the calendar and can turn it off', () => {
    expect(readPearlConfig({}).calendarId).toBe(PEARL_DEFAULT_CALENDAR_ID);
    expect(readPearlConfig({ PEARL_CALENDAR_ID: 'off' }).calendarId).toBe('');
    expect(readPearlConfig({}).life).toBe(true);
  });
});

describe('PearlSync.replyLine', () => {
  it('uses the free reply API and falls back to push', async () => {
    const { PearlSync } = await import('../bots/pearl/sync');
    const { PearlSheetLog } = await import('../bots/pearl/sheetLog');
    const calls: string[] = [];
    let replyOk = true;
    const fetchImpl = (async (url: string) => {
      calls.push(String(url).replace('https://api.line.me', ''));
      if (String(url).endsWith('/reply')) return new Response('{}', { status: replyOk ? 200 : 400 });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const cfg = readPearlConfig({
      PEARL_LINE_CHANNEL_ACCESS_TOKEN: 't',
      PEARL_LINE_CHANNEL_SECRET: 's',
      PEARL_LINE_GROUP_ID: 'Cg',
      PEARL_LOG_SHEET_ID: 'x',
    });
    const sync = new PearlSync(cfg, new PearlSheetLog(new FakeSheets() as never), { fetchImpl });
    expect(await sync.replyLine('tok', 'hi')).toBe(true);
    replyOk = false;
    expect(await sync.replyLine('tok', 'hi')).toBe(true);
    expect(calls).toEqual(['/v2/bot/message/reply', '/v2/bot/message/reply', '/v2/bot/message/push']);
  });
});

describe('PearlLife calendar probe', () => {
  it('reads, writes a past test event and deletes it', async () => {
    const { life, cal } = make();
    expect(await life.probeCalendar()).toBe('ok');
    expect(cal!.inserted[0].date).toBe('2000-01-01');
    expect(cal!.deleted).toEqual(['ev1']);
    expect(life.snapshot().calendarProbe).toBe('ok');
  });
  it('reports the failing step', async () => {
    const cal = new FakeCalendar();
    cal.fail = true;
    const { life } = make({ cal });
    expect(await life.probeCalendar()).toBe('CalendarError list 403');
  });
  it('skips without a calendar', async () => {
    const { life } = make({ cal: null });
    expect(await life.probeCalendar()).toBe('skipped');
  });
});

describe('GoogleCalendarClient network errors', () => {
  it('keeps the network error code', async () => {
    const { GoogleCalendarClient } = await import('../bots/pearl/calendar');
    const { generateKeyPairSync } = await import('node:crypto');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const fetchImpl = (async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    }) as unknown as typeof fetch;
    const c = new GoogleCalendarClient({ calendarId: 'x', credentials: { client_email: 'a@b', private_key: pem } as never, fetchImpl });
    await expect(c.listEvents('a', 'b')).rejects.toMatchObject({ step: 'token', status: null, reason: 'ENOTFOUND' });
  });
});

describe('PearlLife weekly recap (two messages)', () => {
  const t = (d: string, a: string, b: string, summary: string): CalendarEvent => ({
    id: summary + d + a,
    summary,
    start: `${d}T${a}:00+08:00`,
    end: `${d}T${b}:00+08:00`,
    allDay: false,
  });
  it('groups by day and lists todos, then next week', async () => {
    const cal = new FakeCalendar();
    cal.events = [
      t('2026-12-15', '21:00', '22:00', '松江練習'),
      { id: 'd', summary: '台大牙醫回診', start: '2026-12-16', end: '2026-12-17', allDay: true },
      t('2026-12-16', '17:30', '20:00', '狒羽球@新興中'),
      t('2026-12-21', '18:00', '20:30', '狒練球@宥羽'),
    ];
    const { life } = make({ cal, now: Date.parse('2026-12-20T22:30:00+08:00') });
    const [recap, next] = await life.buildWeekly('2026-12-20');
    expect(recap).toBe(
      [
        '一週回顧 12/14（一）–12/20（日）',
        '[12/15（二）]',
        '21:00–22:00 松江練習',
        '[12/16（三）]',
        '全天 台大牙醫回診',
        '17:30–20:00 狒羽球@新興中',
        '[待辦事項]',
        '未完成 0 件:',
        '已完成 0 件:',
      ].join('\n'),
    );
    expect(next).toBe(['下週行程', '[12/21（一）]', '18:00–20:30 狒練球@宥羽'].join('\n'));
  });
});

describe('PearlLife calendar events from chat', () => {
  it('parses dates and time ranges', () => {
    expect(parseEvent('12/24 20:00-22:00 聖誕晚餐', '2026-12-21')).toEqual({ text: '聖誕晚餐', date: '2026-12-24', time: '20:00', endTime: '22:00' });
    expect(parseEvent('週六 晚上7點到9點半 看電影', '2026-12-21')).toEqual({ text: '看電影', date: '2026-12-26', time: '19:00', endTime: '21:30' });
    expect(parseEvent('12/31 跨年', '2026-12-21')).toEqual({ text: '跨年', date: '2026-12-31', time: null, endTime: null });
    expect(parseCommand('行程：12/24 聖誕')).toEqual({ kind: 'event', body: '12/24 聖誕' });
    expect(parseCommand('/行程 12/24 聖誕')).toEqual({ kind: 'event', body: '12/24 聖誕' });
  });
  it('adds to the shared calendar only', async () => {
    const { life, cal } = make({ now: Date.parse('2026-12-21T10:00:00+08:00') });
    const r = await life.handleMessage(msg('行程：12/24 20:00-22:00 聖誕晚餐'));
    expect(r.text).toBe('已加進共用日曆：12/24（四） 20:00–22:00 聖誕晚餐');
    expect(cal!.inserted[0]).toMatchObject({ summary: '聖誕晚餐', date: '2026-12-24', time: '20:00', durationMin: 120 });
    expect(life.snapshot().todosAdded).toBe(0);
    expect(life.snapshot().eventsAdded).toBe(1);
    const noDate = await life.handleMessage(msg('行程：聚餐'));
    expect(noDate.text).toContain('哪一天');
  });
});

describe('PearlLife onTodoAdded', () => {
  it('reports each new todo (with who sent it) and keeps the group reply unchanged', async () => {
    const sheets = new FakeSheets();
    const added: unknown[] = [];
    const life = new PearlLife({
      sheets,
      calendar: null,
      broadcast: async () => undefined,
      onTodoAdded: (ev) => {
        added.push(ev);
      },
      now: () => FRI_10,
      fetchImpl: (async () => new Response(null, { status: 404 })) as unknown as typeof fetch,
    });
    const m = { platform: 'LINE' as const, text: '/待辦 買貓砂', speaker: '可可', authorId: 'Uother', messageId: 'm9', at: FRI_10 };
    const r = await life.handleMessage(m);
    await new Promise((res) => setTimeout(res, 0));
    expect(r.text).toMatch(/^記下了 #1 買貓砂/);
    expect(added).toEqual([{ id: 1, text: '買貓砂', date: '', time: '', msg: m }]);
    await life.handleMessage({ ...m, text: '/待辦清單' });
    await new Promise((res) => setTimeout(res, 0));
    expect(added).toHaveLength(1);
  });
});

describe('parseCommand without colons', () => {
  it('takes 待辦／行程／完成 at the start with or without a colon', () => {
    expect(parseCommand('待辦 買貓砂')).toEqual({ kind: 'todo', body: '買貓砂' });
    expect(parseCommand('待辦買貓砂 明天')).toEqual({ kind: 'todo', body: '買貓砂 明天' });
    expect(parseCommand('待辦：買貓砂')).toEqual({ kind: 'todo', body: '買貓砂' });
    expect(parseCommand('待辦: 買貓砂')).toEqual({ kind: 'todo', body: '買貓砂' });
    expect(parseCommand('待辦清單')).toEqual({ kind: 'list' });
    expect(parseCommand('完成 3')).toEqual({ kind: 'done', ids: [3] });
    expect(parseCommand('完成3、4')).toEqual({ kind: 'done', ids: [3, 4] });
    expect(parseCommand('完成了！')).toBeNull();
    expect(parseCommand('行程 12/24 20:00-22:00 聖誕晚餐')).toEqual({ kind: 'event', body: '12/24 20:00-22:00 聖誕晚餐' });
    expect(parseCommand('行程週六 看電影')).toEqual({ kind: 'event', body: '週六 看電影' });
    expect(parseCommand('行程好滿喔')).toBeNull();
    expect(parseCommand('今天要待辦的很多')).toBeNull();
  });
});
