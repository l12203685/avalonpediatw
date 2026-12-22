import { describe, it, expect } from 'vitest';
import { PearlDaily, parseDailyCommand, parseWeather, weatherLine, parseHolidays, dayNote, CARE_TAB, WEATHER_URL } from '../bots/pearl/daily';
import { PearlLife, parseCommand } from '../bots/pearl/life';
import { setPearlMembers } from '../bots/pearl/settings';
import { SAMPLE_MEMBERS } from './fixtures/pearlMembers';

setPearlMembers(SAMPLE_MEMBERS);


const MON = Date.parse('2026-12-21T09:00:00+08:00');

class Fake {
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
    return (this.data.get(this.tab(range)) ?? []).slice(this.rowOf(range) - 1);
  }
  async updateValues(range: string, values: unknown[][]) {
    const rows = this.data.get(this.tab(range))!;
    const r = this.rowOf(range) - 1;
    values.forEach((v, i) => (rows[r + i] = [...v]));
  }
  async appendValues(range: string, values: unknown[][]) {
    const rows = this.data.get(this.tab(range))!;
    if (rows.length === 0) rows.push(['header']);
    rows.push(...values.map((v) => [...v]));
  }
}

const weatherJson = { daily: { time: ['2026-12-21', '2026-12-22'], temperature_2m_max: [21.4, 18.2], temperature_2m_min: [16.1, 14.6], precipitation_probability_max: [20, 70] } };
const holidayJson = [
  { date: '20261221', week: '一', isHoliday: false, description: '' },
  { date: '20261225', week: '五', isHoliday: true, description: '行憲紀念日' },
  { date: '20261226', week: '六', isHoliday: true, description: '' },
  { date: '20261227', week: '日', isHoliday: true, description: '' },
  { date: '20270102', week: '六', isHoliday: false, description: '' },
];

function setup() {
  let now = MON;
  const sheets = new Fake();
  const fetchImpl = (async (url: string) => ({
    ok: true,
    json: async () => (url === WEATHER_URL ? weatherJson : url.includes('2026') ? holidayJson : []),
  })) as unknown as typeof fetch;
  const daily = new PearlDaily({ sheets, fetchImpl, now: () => now });
  const life = new PearlLife({ sheets, calendar: null, daily, broadcast: async () => undefined, now: () => now, whoIs: async () => '明' });
  const msg = (text: string) => ({ platform: 'LINE' as const, text, speaker: 'E', messageId: 'm', at: now });
  return { sheets, daily, life, msg, set: (ms: number) => (now = ms) };
}

describe('daily parsing', () => {
  it('pet commands', () => {
    expect(parseDailyCommand('珍珠 驅蟲')).toEqual({ kind: 'careAdd', item: '驅蟲', value: '', date: null });
    expect(parseDailyCommand('珍珠 體重 4')).toMatchObject({ item: '體重', value: '4' });
    expect(parseDailyCommand('珍珠疫苗 12/10')).toMatchObject({ item: '疫苗', date: '|12-10' });
    expect(parseDailyCommand('珍珠驅蟲了嗎')).toBeNull();
    expect(parseDailyCommand('珍珠好可愛')).toBeNull();
    expect(parseDailyCommand('/珍珠')).toEqual({ kind: 'careShow' });
    expect(parseCommand('/假日')).toMatchObject({ kind: 'daily' });
  });
  it('weather and holidays', () => {
    const w = parseWeather(weatherJson);
    expect(weatherLine(w[0])).toBe('16–21°C，降雨機率 20%');
    expect(weatherLine(w[1])).toBe('15–18°C，降雨機率 70%，記得帶傘');
    const h = parseHolidays(holidayJson);
    expect(dayNote(h[1])).toBe('放假（行憲紀念日）');
    expect(dayNote(h[2])).toBeNull();
    expect(dayNote(h[4])).toBe('補班');
    expect(dayNote(h[0])).toBeNull();
  });
});

describe('PearlDaily', () => {
  it('records care and shows next due; overdue goes to morning digest', async () => {
    const t = setup();
    expect((await t.life.handleMessage(t.msg('珍珠 驅蟲 11/10'))).text).toBe('記下了：珍珠 11/10 驅蟲，下次 12/10');
    expect((await t.life.handleMessage(t.msg('珍珠 體重 4'))).text).toBe('記下了：珍珠 12/21 體重 4 kg');
    expect((await t.life.handleMessage(t.msg('/珍珠'))).text).toContain('驅蟲：上次 11/10，該做了');
    const lines = await t.daily.digestLines('daily', '2026-12-21');
    expect(lines).toContain('[珍珠]');
    expect(lines).toContain('- 驅蟲該做了（上次 11/10）');
    expect(lines).toContain('[天氣] 今天台北 16–21°C，降雨機率 20%');
    expect(t.sheets.data.get(CARE_TAB)!.length).toBe(3);
  });

  it('evening shows tomorrow weather and holiday', async () => {
    const t = setup();
    const ev = await t.daily.digestLines('evening', '2026-12-25');
    expect(ev).toContain('[假日] 明天放假（行憲紀念日）');
    const ev2 = await t.daily.digestLines('evening', '2026-12-22');
    expect(ev2).toContain('[天氣] 明天台北 15–18°C，降雨機率 70%，記得帶傘');
  });

  it('/假日 lists runs and 補班', async () => {
    const t = setup();
    const r = (await t.life.handleMessage(t.msg('/假日'))).text!;
    expect(r).toContain('12/25（五）–12/27（日） 放假 3 天：行憲紀念日');
    expect(r).toContain('1/2（六） 補班');
  });

  it('weather failure leaves the line out', async () => {
    const sheets = new Fake();
    const daily = new PearlDaily({ sheets, fetchImpl: (async () => ({ ok: false, status: 500, json: async () => ({}) })) as unknown as typeof fetch, now: () => MON });
    expect(await daily.digestLines('daily', '2026-12-21')).toEqual([]);
  });
});
