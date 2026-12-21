import { describe, it, expect } from 'vitest';
import {
  PearlReminders,
  parseReminder,
  parseReminderCommand,
  nextDate,
  REMINDER_TAB,
  R_PENDING,
  R_SENT,
  R_MISSED,
  R_CANCELLED,
} from '../bots/pearl/reminders';
import { PearlLife, parseCommand, type PearlLifeSheets } from '../bots/pearl/life';
import { directToCommand, botHandlesFully } from '../bots/pearl/voice';

// 2026-12-21（一）15:00 台北
const MON_15 = Date.parse('2026-12-21T15:00:00+08:00');

class FakeSheets implements PearlLifeSheets {
  data = new Map<string, unknown[][]>();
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

function setup(start = MON_15) {
  let now = start;
  const sheets = new FakeSheets();
  const group: string[] = [];
  const direct: string[] = [];
  const reminders = new PearlReminders({
    sheets,
    broadcast: async (t) => void group.push(t),
    sendDirect: async (t) => {
      direct.push(t);
      return true;
    },
    now: () => now,
  });
  const life = new PearlLife({ sheets, calendar: null, reminders, broadcast: async () => undefined, now: () => now });
  return {
    sheets,
    group,
    direct,
    reminders,
    life,
    set: (ms: number) => (now = ms),
    rows: () => sheets.data.get(REMINDER_TAB)!.slice(1),
  };
}

const msg = (text: string, extra: Partial<{ direct: boolean }> = {}) => ({
  platform: 'LINE' as const,
  text,
  speaker: '狒狒',
  messageId: 'm1',
  at: MON_15,
  ...extra,
});

describe('parseReminder', () => {
  it('只寫時間：今天；已過 → 明天', () => {
    const a = parseReminder('18:00 叫貓貓起床', MON_15);
    expect(a).toEqual({ ok: true, value: { text: '叫貓貓起床', date: '2026-12-21', time: '18:00', repeat: '', defaultedTime: false } });
    const b = parseReminder('早上8點 倒垃圾', MON_15);
    expect(b.ok && b.value).toMatchObject({ date: '2026-12-22', time: '08:00', text: '倒垃圾' });
  });
  it('日期＋下午、晚上、半點', () => {
    expect(parseReminder('明天下午3點半 帶珍珠打疫苗', MON_15)).toMatchObject({ ok: true, value: { date: '2026-12-22', time: '15:30', text: '帶珍珠打疫苗' } });
    expect(parseReminder('今晚9點 吃藥', MON_15)).toMatchObject({ ok: true, value: { date: '2026-12-21', time: '21:00' } });
    expect(parseReminder('週三 晚上7點 打球', MON_15)).toMatchObject({ ok: true, value: { date: '2026-12-23', time: '19:00' } });
  });
  it('沒寫時間 → 09:00', () => {
    expect(parseReminder('12/25 繳電費', MON_15)).toMatchObject({ ok: true, value: { date: '2026-12-25', time: '09:00', defaultedTime: true } });
  });
  it('相對時間', () => {
    expect(parseReminder('30分鐘後 拿衣服', MON_15)).toMatchObject({ ok: true, value: { date: '2026-12-21', time: '15:30', text: '拿衣服' } });
    expect(parseReminder('1個半小時後 關火', MON_15)).toMatchObject({ ok: true, value: { time: '16:30', text: '關火' } });
    expect(parseReminder('半小時後 出門', MON_15)).toMatchObject({ ok: true, value: { time: '15:30' } });
  });
  it('重複', () => {
    expect(parseReminder('每天 22:00 吃藥', MON_15)).toMatchObject({ ok: true, value: { repeat: '每天', date: '2026-12-21', time: '22:00' } });
    expect(parseReminder('每天 08:00 吃藥', MON_15)).toMatchObject({ ok: true, value: { date: '2026-12-22' } });
    expect(parseReminder('每週三 18:00 倒資源回收', MON_15)).toMatchObject({ ok: true, value: { repeat: '每週三', date: '2026-12-23' } });
    expect(parseReminder('每月10號 20:00 轉分期', MON_15)).toMatchObject({ ok: true, value: { repeat: '每月10號', date: '2027-01-10' } });
    expect(parseReminder('平日 07:30 起床', Date.parse('2026-12-26T10:00:00+08:00'))).toMatchObject({ ok: true, value: { date: '2026-12-28' } });
  });
  it('錯誤', () => {
    expect(parseReminder('18:00', MON_15).ok).toBe(false);
    expect(parseReminder('叫貓貓起床', MON_15).ok).toBe(false);
    expect(parseReminder('12/1 繳費', Date.parse('2026-12-21T15:00:00+08:00'))).toMatchObject({ ok: false });
  });
  it('nextDate', () => {
    expect(nextDate('每月31號', '2027-01-31')).toBe('2027-02-28');
    expect(nextDate('平日', '2026-12-25')).toBe('2026-12-28');
    expect(nextDate('每週一', '2026-12-21')).toBe('2026-12-28');
  });
});

describe('parseReminderCommand', () => {
  it('認得指令，聊天不抓', () => {
    expect(parseReminderCommand('提醒 18:00 叫貓貓起床')).toEqual({ kind: 'remind', body: '18:00 叫貓貓起床' });
    expect(parseReminderCommand('提醒：明天8點倒垃圾')).toMatchObject({ kind: 'remind' });
    expect(parseReminderCommand('幫我提醒明天早上8點倒垃圾')).toMatchObject({ kind: 'remind', body: '明天早上8點倒垃圾' });
    expect(parseReminderCommand('提醒你喔')).toBeNull();
    expect(parseReminderCommand('提醒清單')).toEqual({ kind: 'remindList' });
    expect(parseReminderCommand('取消提醒 3')).toEqual({ kind: 'remindCancel', ids: [3] });
    expect(parseCommand('提醒 18:00 叫貓貓起床')).toMatchObject({ kind: 'remind' });
  });
  it('一對一寬鬆寫法', () => {
    expect(directToCommand('18:00 叫貓貓起床')).toBe('/提醒 18:00 叫貓貓起床');
    expect(directToCommand('明天早上8點提醒我倒垃圾')).toBe('/提醒 明天早上8點 倒垃圾');
    expect(directToCommand('30分鐘後 拿衣服')).toBe('/提醒 30分鐘後 拿衣服');
    expect(directToCommand('今天好累')).toBe('今天好累');
    expect(directToCommand('待辦 買貓砂')).toBe('待辦 買貓砂');
    expect(botHandlesFully('/提醒 18:00 叫貓貓起床')).toBe(true);
    expect(botHandlesFully('待辦 買貓砂')).toBe(false);
  });
});

describe('PearlReminders', () => {
  it('群組設的到點發群組，只發一次', async () => {
    const t = setup();
    const r = await t.life.handleMessage(msg('提醒 18:00 叫貓貓起床'));
    expect(r.text).toContain('#1');
    expect(r.text).toContain('在群組提醒');
    t.set(Date.parse('2026-12-21T17:59:00+08:00'));
    await t.reminders.tick();
    expect(t.group).toEqual([]);
    t.set(Date.parse('2026-12-21T18:00:30+08:00'));
    await t.reminders.tick();
    await t.reminders.tick();
    expect(t.group).toEqual(['[提醒] 18:00 叫貓貓起床']);
    expect(t.rows()[0][5]).toBe(R_SENT);
  });

  it('一對一設的只私訊', async () => {
    const t = setup();
    const r = await t.life.handleMessage(msg('/提醒 30分鐘後 拿衣服', { direct: true }));
    expect(r.text).toContain('私訊提醒你');
    t.set(Date.parse('2026-12-21T15:31:00+08:00'));
    await t.reminders.tick();
    expect(t.direct).toEqual(['[提醒] 15:30 拿衣服']);
    expect(t.group).toEqual([]);
  });

  it('重複提醒發完排下一次；晚發註明；超過 12 小時不補', async () => {
    const t = setup();
    await t.life.handleMessage(msg('提醒 每天 22:00 吃藥'));
    t.set(Date.parse('2026-12-21T22:20:00+08:00'));
    await t.reminders.tick();
    expect(t.group).toEqual(['[提醒] 22:00 吃藥（晚了 20 分鐘才發）']);
    expect(t.rows()[0][2]).toBe('2026-12-22');
    expect(t.rows()[0][5]).toBe(R_PENDING);
    // 睡過兩天：跳到下一次、不補發
    t.set(Date.parse('2026-12-24T12:00:00+08:00'));
    await t.reminders.tick();
    expect(t.group).toHaveLength(1);
    expect(t.rows()[0][2]).toBe('2026-12-24');
  });

  it('單次超過 12 小時 → 逾期未發', async () => {
    const t = setup();
    await t.life.handleMessage(msg('提醒 18:00 叫貓貓起床'));
    t.set(Date.parse('2026-12-22T09:00:00+08:00'));
    await t.reminders.tick();
    expect(t.group).toEqual([]);
    expect(t.rows()[0][5]).toBe(R_MISSED);
  });

  it('清單和取消；群組看不到私訊提醒', async () => {
    const t = setup();
    await t.life.handleMessage(msg('提醒 18:00 叫貓貓起床'));
    await t.life.handleMessage(msg('提醒 20:00 吃藥', { direct: true }));
    expect((await t.life.handleMessage(msg('提醒清單'))).text).not.toContain('吃藥');
    expect((await t.life.handleMessage(msg('提醒清單', { direct: true }))).text).toContain('吃藥');
    expect((await t.life.handleMessage(msg('取消提醒 2'))).text).toContain('找不到');
    expect((await t.life.handleMessage(msg('取消提醒 1'))).text).toContain('取消了');
    expect(t.rows()[0][5]).toBe(R_CANCELLED);
    t.set(Date.parse('2026-12-21T18:01:00+08:00'));
    await t.reminders.tick();
    expect(t.group).toEqual([]);
  });

  it('看不懂的回提示', async () => {
    const t = setup();
    expect((await t.life.handleMessage(msg('/提醒 叫貓貓起床'))).text).toContain('幾點提醒');
  });
});
