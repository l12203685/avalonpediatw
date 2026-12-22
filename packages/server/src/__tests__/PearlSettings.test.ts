/** 珍珠的私人設定放試算表，不放公開程式（bots/pearl/settings.ts）。內容都是編的。 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleCalendarClient } from '../bots/pearl/calendar';
import { readPearlConfig } from '../bots/pearl/config';
import { homePerson } from '../bots/pearl/extras';
import { buildHomeJson } from '../bots/pearl/homefile';
import { parseEntry } from '../bots/pearl/ledger';
import { filterCategories, loadPearlSettings, parseCategories, parseSettings, pearlMembers, setFilterCategories, setPearlMembers } from '../bots/pearl/settings';
import { filterPrompt, groupFilterPrompt, parseFilter } from '../bots/pearl/voice';
import { SAMPLE_MEMBERS } from './fixtures/pearlMembers';

const ROWS = [
  ['discord_channel_id', '200000000000000001'], ['discord_guild_id', '200000000000000002'], ['calendar_id', 'x@example.com'],
  ['owner_code', '明'], ['owner_name', '小明'], ['owner_aliases', '明明'], ['partner_code', '華'], ['partner_name', '小華'],
  ['filter_categories', '工作：程式、公司；家裡：行程'],
];
const sheet = (rows: unknown[][]): { readValues: () => Promise<unknown[][]> } => ({ readValues: async () => rows });

afterEach(() => { setPearlMembers(null); setFilterCategories(null); vi.restoreAllMocks(); });

describe('珍珠私人設定', () => {
  it('讀進 id、成員、分類；環境變數有設的不動', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const cfg = readPearlConfig({ PEARL_DISCORD_GUILD_ID: '9' });
    expect(cfg.discordChannelId).toBe('');
    expect(await loadPearlSettings(sheet(ROWS), cfg)).toBe(true);
    expect([cfg.discordChannelId, cfg.discordGuildId, cfg.calendarId]).toEqual(['200000000000000001', '9', 'x@example.com']);
    expect(pearlMembers()).toEqual(SAMPLE_MEMBERS);
    expect(filterCategories().map((c) => c.name)).toEqual(['工作', '家裡', '其他']);
    expect(filterPrompt()).toContain('工作（程式、公司）、家裡（行程）、其他。');
    expect(groupFilterPrompt()).toContain('小明 和 小華');
    expect(parseFilter('{"is_command":true,"commands":[{"category":"家裡","text":"a"},{"category":"x","text":"b"}]}')?.commands.map((c) => c.category)).toEqual(['家裡', '其他']);
  });

  it('日曆關掉就不補 id；格式不對的 id 不收；成員缺一個就當沒設', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const off = readPearlConfig({ PEARL_CALENDAR_ID: 'off' });
    await loadPearlSettings(sheet(ROWS), off);
    expect(off.calendarId).toBe('');
    expect(parseSettings([['discord_channel_id', '1.15E+18'], ['calendar_id', 'nope'], ['owner_code', '明'], ['owner_name', '小明']]))
      .toMatchObject({ discordChannelId: '', calendarId: '', members: null });
    expect(parseCategories('')).toEqual([]);
  });

  it('讀不到試算表回 false，不印內容', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await loadPearlSettings({ readValues: async () => { throw new Error('秘密'); } }, readPearlConfig({}))).toBe(false);
    expect(String(err.mock.calls[0])).not.toContain('秘密');
  });

  it('成員還沒讀到之前認不出人，不會寫假名字', () => {
    expect(homePerson('明')).toBe('不明');
    expect(JSON.parse(buildHomeJson([['小明', '在家', 't']], 't'))).toEqual({});
    expect(parseEntry('午餐 180 明付', '2026-01-02', [])).toMatchObject({ payer: null, item: '午餐 明付' });
  });

  it('名字、別名、代號都認得', () => {
    setPearlMembers(SAMPLE_MEMBERS);
    for (const w of ['明', '小明', '明明']) expect(parseEntry(`午餐 180 ${w}付`, '2026-01-02', [])).toMatchObject({ payer: '明', item: '午餐' });
    expect(parseEntry('午餐 180 給小華', '2026-01-02', [])).toMatchObject({ consumer: '華', item: '午餐' });
    expect(parseEntry('午餐 180 華的', '2026-01-02', [])).toMatchObject({ consumer: '華', item: '午餐' });
  });

  it('日曆 id 還沒讀到時不連 Google', async () => {
    const fetchImpl = vi.fn();
    const c = new GoogleCalendarClient({ calendarId: () => '', credentials: { client_email: 'a@b', private_key: 'k' } as never, fetchImpl });
    await expect(c.listEvents('a', 'b')).rejects.toMatchObject({ name: 'CalendarError' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('公開程式裡沒有寫死日曆或 Discord 的 id', () => {
    const root = join(__dirname, '..', 'bots');
    const src = ['pearl', 'siji'].flatMap((d) => readdirSync(join(root, d)).map((f) => readFileSync(join(root, d, f), 'utf8'))).join('\n');
    const doc = readFileSync(join(__dirname, '..', '..', '..', '..', 'docs', 'PEARL_SYNC.md'), 'utf8');
    for (const text of [src, doc]) {
      expect(text).not.toMatch(/\b\d{17,20}\b/);
      expect(text).not.toMatch(/@group\.calendar\.google\.com|\b[UCR][0-9a-f]{32}\b/);
    }
  });
});
