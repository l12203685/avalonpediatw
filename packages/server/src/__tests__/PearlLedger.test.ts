import { describe, it, expect } from 'vitest';
import { PearlLedger, parseEntry, parseLedgerCommand, normDate, OUTBOX_TAB, FIXED_TAB } from '../bots/pearl/ledger';
import { PearlLife, parseCommand } from '../bots/pearl/life';
import { botHandlesFully } from '../bots/pearl/voice';
import { setPearlMembers } from '../bots/pearl/settings';
import { SAMPLE_MEMBERS } from './fixtures/pearlMembers';

setPearlMembers(SAMPLE_MEMBERS);


const MON = Date.parse('2026-12-21T12:00:00+08:00');
const HIDDEN = 'Secret';

class Fake {
  data = new Map<string, unknown[][]>();
  deleted: number[] = [];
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
    return (this.data.get(this.tab(range)) ?? []).slice(this.rowOf(range) - 1);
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
    const rows = (this.data.get(this.tab(range)) ?? (this.data.set(this.tab(range), []), this.data.get(this.tab(range))!));
    if (rows.length === 0) rows.push(['header']);
    rows.push(...values.map((v) => v.map((c) => (typeof c === 'number' ? String(c) : c))));
  }
  async appendValuesUserEntered(range: string, values: unknown[][]) {
    await this.appendValues(range, values);
    const n = this.data.get(this.tab(range))!.length;
    return `'${this.tab(range)}'!A${n}:F${n}`;
  }
  async deleteRows(_id: number, runs: Array<{ start: number; end: number }>) {
    for (const r of runs) {
      this.deleted.push(r.start);
      this.data.get('記帳')!.splice(r.start, r.end - r.start);
    }
  }
}

function setup() {
  let now = MON;
  const sync = new Fake();
  const zero = new Fake();
  sync.data.set('語音設定', [['ledger_sheet_id', 'zeroSheetIdForTests_000000'], ['ledger_hidden_types', HIDDEN]]);
  sync.data.set('機器人紀錄', [['h']]);
  zero.data.set('記帳', [['日期', '項目', '類型', '金額', '消費者', '付款者'], ['2026/12/01', '練球@教練', '羽球', '1000', '明', '明'], ['2026/12/02', '晚餐', HIDDEN, '100', '明', '明']]);
  const direct: string[] = [];
  const ledger = new PearlLedger({ sync, ledgerSheets: () => zero, sendDirect: async (t) => (direct.push(t), true), now: () => now });
  const life = new PearlLife({ sheets: sync, calendar: null, ledger, broadcast: async () => undefined, now: () => now, whoIs: async (m) => (m.speaker === 'E' ? '明' : m.speaker === 'K' ? '華' : null) });
  const msg = (text: string, speaker = 'E', isDirect = false) => ({ platform: 'LINE' as const, text, speaker, messageId: 'm', at: now, direct: isDirect });
  return { sync, zero, ledger, life, msg, direct, set: (ms: number) => (now = ms), zeroRows: () => zero.data.get('記帳')! };
}

describe('ledger parsing', () => {
  it('parseEntry', () => {
    const types = ['餐飲', '雜項', '羽球', HIDDEN];
    expect(parseEntry('超市 100', '2026-12-21', types)).toMatchObject({ date: '2026-12-21', item: '超市', amount: 100, type: null });
    expect(parseEntry('午餐 180 餐飲 共 華付 12/20', '2026-12-21', types)).toMatchObject({ date: '2026-12-20', item: '午餐', amount: 180, type: '餐飲', consumer: '共', payer: '華' });
    expect(parseEntry('拉麵 1200 日幣', '2026-12-21', types)).toMatchObject({ currency: 'JPY', foreign: 1200 });
    expect(parseEntry('昨天 計程車 1,250', '2026-12-21', types)).toMatchObject({ date: '2026-12-20', amount: 1250, item: '計程車' });
    expect(parseEntry('超市', '2026-12-21', types)).toEqual({ error: '多少錢？例：記帳 超市 100' });
    expect(normDate('2026/1/5')).toBe('2026-01-05');
    expect(parseLedgerCommand('記帳 超市 100')).toEqual({ kind: 'ledgerAdd', body: '超市 100' });
    expect(parseCommand('本月')).toMatchObject({ kind: 'ledger' });
    expect(botHandlesFully('記帳 超市 100')).toBe(true);
  });
});

describe('PearlLedger', () => {
  it('group gets one line, row copies type from history', async () => {
    const t = setup();
    expect((await t.life.handleMessage(t.msg('記帳 練球@教練 1000'))).text).toBe('已記一筆。');
    expect(t.zeroRows().at(-1)).toEqual(['2026/12/21', '練球@教練', '羽球', '1000', '明', '明']);
  });

  it('direct shows detail; hidden type never shown', async () => {
    const t = setup();
    const r = (await t.life.handleMessage(t.msg('記帳 超市 100', 'E', true))).text!;
    expect(r).toBe('已記：12/21 超市 100（雜項，明用、明付）');
    const h = (await t.life.handleMessage(t.msg('記帳 晚餐 300', 'E', true))).text!;
    expect(h).toBe('已記一筆。');
    expect(t.zeroRows().at(-1)![2]).toBe(HIDDEN);
    const sum = (await t.life.handleMessage(t.msg('本月', 'E', true))).text!;
    expect(sum).not.toContain(HIDDEN);
    expect(sum).toContain('羽球 1,000');
    expect(sum).toContain('雜項 100');
    expect((await t.life.handleMessage(t.msg('本月'))).text).toContain('只私訊');
  });

  it('only members can write', async () => {
    const t = setup();
    expect((await t.life.handleMessage(t.msg('記帳 超市 100', 'X'))).text).toBe('記帳只收明和小華的。');
  });

  it('trip converts currency and defaults to 旅遊; digest shows day', async () => {
    const t = setup();
    expect((await t.life.handleMessage(t.msg('旅行 大阪 12/20-12/25 日幣 0.21'))).text).toContain('6 天');
    expect((await t.life.handleMessage(t.msg('記帳 拉麵 1200 日幣', 'K', true))).text).toBe('已記：12/21 拉麵（JPY 1200） 252（旅遊，華用、華付）');
    expect(await t.ledger.digestLines('2026-12-21')).toEqual(['', '[旅行] 大阪 第 2 天／共 6 天']);
    expect((await t.life.handleMessage(t.msg('取消旅行'))).text).toContain('取消了');
    expect(await t.ledger.digestLines('2026-12-21')).toEqual([]);
  });

  it('fixed expense posts once a month', async () => {
    const t = setup();
    expect((await t.life.handleMessage(t.msg('固定支出 影音訂閱 300 娛樂 5號', 'E', true))).text).toContain('每月 5 號');
    t.set(Date.parse('2027-01-05T09:10:00+08:00'));
    await t.ledger.tick();
    await t.ledger.tick();
    expect(t.zeroRows().filter((r) => r[1] === '影音訂閱')).toEqual([['2027/01/05', '影音訂閱', '娛樂', '300', '明', '明']]);
    expect(t.sync.data.get(FIXED_TAB)![1][6]).toBe('2027-01');
  });

  it('monthly summary on the 1st excludes hidden', async () => {
    const t = setup();
    t.set(Date.parse('2027-01-01T09:05:00+08:00'));
    await t.ledger.tick();
    await t.ledger.tick();
    expect(t.direct).toHaveLength(1);
    expect(t.direct[0]).toContain('12 月記帳');
    expect(t.direct[0]).not.toContain(HIDDEN);
  });

  it('outbox pushes pending rows once', async () => {
    const t = setup();
    await t.ledger.tick();
    t.sync.data.get(OUTBOX_TAB)!.push(['2026-12-22 07:30', '晨報', '今天三件事', '待推']);
    await t.ledger.tick();
    await t.ledger.tick();
    expect(t.direct).toEqual(['今天三件事']);
    expect(String(t.sync.data.get(OUTBOX_TAB)![1][3])).toMatch(/^已推/);
  });

  it('probe writes, checks and deletes a test row once', async () => {
    const t = setup();
    const before = t.zeroRows().length;
    expect(await t.ledger.probe()).toBe('ok');
    expect(t.zeroRows().length).toBe(before);
    expect(await t.ledger.probe()).toBe('done-before');
  });
});
