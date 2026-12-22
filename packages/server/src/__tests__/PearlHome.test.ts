import { describe, it, expect } from 'vitest';
import { PearlExtras, detectStatus, homeState, homePerson, HOME_TAB } from '../bots/pearl/extras';

const T0 = Date.parse('2026-12-22T08:00:00+08:00');

class FakeSheets {
  data = new Map<string, unknown[][]>();
  updates = 0;
  private tab(range: string): string {
    return range.match(/^'((?:[^']|'')+)'!/)![1].replace(/''/g, "'");
  }
  private rowOf(range: string): number {
    const m = range.match(/![A-Z]+(\d+)/);
    return m ? Number(m[1]) : 1;
  }
  async listTabs() {
    return [...this.data.keys()].map((title) => ({ title }));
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
    if (this.tab(range) === HOME_TAB && r > 0) this.updates++;
  }
  async appendValues(range: string, values: unknown[][]) {
    const rows = this.data.get(this.tab(range))!;
    rows.push(...values.map((v) => [...v]));
  }
}

describe('在家狀態', () => {
  it('maps statuses', () => {
    expect(detectStatus('上班了')).toBe('上班');
    expect(homeState('到家')).toBe('在家');
    expect(homeState('出門')).toBe('外出');
    expect(homeState('上班')).toBe('外出');
    expect(homeState('下班')).toBe('外出');
    expect(homeState('起床')).toBe('不明');
    expect(homePerson('狒')).toBe('Edward');
    expect(homePerson('可')).toBe('可可');
    expect(homePerson(null)).toBe('不明');
  });

  it('one row per person, updated only on change', async () => {
    const sheets = new FakeSheets();
    let now = T0;
    const x = new PearlExtras({ sheets, now: () => now });
    const say = (text: string, who: string | null) => x.handle({ platform: 'LINE', text, speaker: 'S', who, at: now });
    await say('出門了', '狒');
    await say('到家了', '可');
    let home = sheets.data.get(HOME_TAB)!;
    expect(home[0]).toEqual(['人', '狀態', '更新時間(+08)']);
    expect(home.slice(1).map((r) => r.slice(0, 2))).toEqual([['Edward', '外出'], ['可可', '在家']]);
    now += 3600_000;
    await say('下班了', '狒'); // 還是外出 → 不改
    expect(sheets.updates).toBe(0);
    await say('到家囉', '狒');
    home = sheets.data.get(HOME_TAB)!;
    expect(home).toHaveLength(3);
    expect(home[1].slice(0, 2)).toEqual(['Edward', '在家']);
    expect(String(home[1][2])).toContain('09:00');
    expect(sheets.updates).toBe(1);
    await say('出門了', null);
    expect(sheets.data.get(HOME_TAB)!.at(-1)!.slice(0, 2)).toEqual(['不明', '外出']);
  });

  it('snapshot carries no presence', async () => {
    const sheets = new FakeSheets();
    const x = new PearlExtras({ sheets, now: () => T0 });
    await x.handle({ platform: 'LINE', text: '到家了', speaker: 'S', who: '狒', at: T0 });
    expect(JSON.stringify(x.snapshot())).not.toMatch(/在家|外出|Edward/);
  });
});
