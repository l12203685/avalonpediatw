import { describe, it, expect } from 'vitest';
import { PearlExtras, parseExtrasCommand, detectStatus, splitItems, LIST_TAB, STATUS_TAB } from '../bots/pearl/extras';
import { PearlLife, parseCommand, RESTAURANT_TAB, type PearlLifeSheets } from '../bots/pearl/life';
import { setPearlMembers } from '../bots/pearl/settings';
import { SAMPLE_MEMBERS } from './fixtures/pearlMembers';

setPearlMembers(SAMPLE_MEMBERS);


const MON = Date.parse('2026-12-21T18:00:00+08:00');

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
    const rows = this.data.get(this.tab(range))!;
    if (rows.length === 0) rows.push(['header']);
    rows.push(...values.map((v) => [...v]));
  }
}

function setup() {
  let now = MON;
  const sheets = new FakeSheets();
  const extras = new PearlExtras({ sheets, now: () => now });
  const life = new PearlLife({ sheets, calendar: null, extras, broadcast: async () => undefined, now: () => now, random: () => 0, whoIs: async (m) => (m.speaker === 'E' ? '明' : '華') });
  const msg = (text: string, speaker = 'E') => ({ platform: 'LINE' as const, text, speaker, messageId: 'm', at: now });
  return { sheets, extras, life, msg, set: (ms: number) => (now = ms) };
}

describe('extras parsing', () => {
  it('commands', () => {
    expect(parseExtrasCommand('買 貓砂、牛奶')).toEqual({ kind: 'listAdd', list: '購物', items: ['貓砂', '牛奶'] });
    expect(parseExtrasCommand('買了 3')).toEqual({ kind: 'listDone', list: '購物', keys: ['3'] });
    expect(parseExtrasCommand('取貨 全家 洗衣精')).toEqual({ kind: 'listAdd', list: '取貨', items: ['全家 洗衣精'] });
    expect(parseExtrasCommand('拿了 洗衣精')).toMatchObject({ kind: 'listDone', list: '取貨' });
    expect(parseExtrasCommand('吃過 甲餐廳')).toEqual({ kind: 'eaten', name: '甲餐廳' });
    expect(parseExtrasCommand('/在哪')).toEqual({ kind: 'where' });
    expect(parseExtrasCommand('在哪')).toBeNull();
    expect(parseExtrasCommand('買了嗎')).toBeNull();
    expect(parseCommand('購物清單')).toEqual({ kind: 'extra' });
    expect(splitItems('貓砂, 牛奶 和 雞蛋')).toEqual(['貓砂', '牛奶', '雞蛋']);
  });
  it('status', () => {
    expect(detectStatus('下班了')).toBe('下班');
    expect(detectStatus('我到家囉！')).toBe('到家');
    expect(detectStatus('下班了要吃什麼')).toBeNull();
    expect(detectStatus('今天好累喔我到家了但是')).toBeNull();
  });
});

describe('PearlExtras', () => {
  it('shopping list add / done / show, evening digest', async () => {
    const t = setup();
    expect((await t.life.handleMessage(t.msg('買 貓砂、牛奶'))).text).toContain('#1 貓砂');
    expect((await t.life.handleMessage(t.msg('買 貓砂'))).text).toContain('本來就在清單上');
    expect((await t.life.handleMessage(t.msg('取貨 全家 洗衣精'))).text).toContain('取貨');
    expect((await t.life.handleMessage(t.msg('購物清單'))).text).toContain('2 件');
    expect((await t.life.handleMessage(t.msg('買了 貓砂'))).text).toContain('還有 1 件');
    const ev = await t.extras.digestLines('evening', '2026-12-21');
    expect(ev.join('\n')).toContain('[取貨] 還有 1 件沒拿');
    expect(ev.join('\n')).toContain('[購物] 1 件：牛奶');
    expect((await t.life.handleMessage(t.msg('拿了 3'))).text).toContain('清單清空了');
    expect(t.sheets.data.get(LIST_TAB)!.length).toBe(4);
  });

  it('restock hints after 3+ purchases', async () => {
    const t = setup();
    for (const d of ['2026-11-01', '2026-11-08', '2026-11-15']) {
      t.set(Date.parse(`${d}T12:00:00+08:00`));
      await t.life.handleMessage(t.msg('買了 牛奶'));
    }
    expect(await t.extras.restockHints('2026-11-20')).toEqual([]);
    expect(await t.extras.restockHints('2026-11-30')).toEqual(['牛奶']);
  });

  it('status detection and /在哪', async () => {
    const t = setup();
    await t.life.handleMessage(t.msg('下班了'));
    t.set(MON + 30 * 60_000);
    await t.life.handleMessage(t.msg('到家了', 'K'));
    expect(t.sheets.data.get(STATUS_TAB)!.length).toBe(3);
    const r = (await t.life.handleMessage(t.msg('/在哪'))).text!;
    expect(r).toBe('華：18:30 到家\n明：18:00 下班');
  });

  it('吃過 excludes from /吃什麼', async () => {
    const t = setup();
    t.sheets.data.set(RESTAURANT_TAB, [['h'], ['甲餐廳', 'u1', '想吃'], ['乙餐廳', 'u2', '想吃']]);
    await t.life.handleMessage(t.msg('吃過 甲餐廳'));
    const r = (await t.life.handleMessage(t.msg('/吃什麼'))).text!;
    expect(r).toContain('乙餐廳');
    expect(r).not.toContain('甲餐廳');
  });
});
