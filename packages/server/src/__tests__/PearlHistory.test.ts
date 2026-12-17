import { describe, it, expect } from 'vitest';
import {
  PEARL_HISTORY_DONE,
  PEARL_HISTORY_STATUS_TAB,
  PEARL_HISTORY_TAB,
  historyRow,
  isUserMessage,
  runDiscordHistoryImport,
  snowflakeCompare,
  type HistorySheets,
  type RawDiscordMessage,
} from '../bots/pearl/history';
import { PEARL_LOG_HEADER } from '../bots/pearl/sheetLog';
import type { CellValue, SheetTab } from '../bots/digest/sheets';

/** 記憶體裡的試算表：tab → 列。range 只看 tab 名稱和起始列。 */
class FakeSheets implements HistorySheets {
  tabs = new Map<string, CellValue[][]>();
  appends = 0;
  failAppendAt: number | null = null;
  private tabOf(range: string): string {
    return range.slice(0, range.lastIndexOf('!')).replace(/^'|'$/g, '');
  }
  async listTabs(): Promise<SheetTab[]> {
    return [...this.tabs.keys()].map((title, i) => ({ title, sheetId: i }) as unknown as SheetTab);
  }
  async addTab(title: string): Promise<number> {
    this.tabs.set(title, []);
    return this.tabs.size;
  }
  async readValues(range: string): Promise<unknown[][]> {
    const rows = this.tabs.get(this.tabOf(range)) ?? [];
    const cells = range.slice(range.lastIndexOf('!') + 1);
    if (cells.startsWith('G2')) return rows.slice(1).map((r) => [r[6]]);
    return rows.slice(0, 1);
  }
  async updateValues(range: string, values: CellValue[][]): Promise<void> {
    const rows = this.tabs.get(this.tabOf(range)) ?? [];
    rows[0] = values[0];
    this.tabs.set(this.tabOf(range), rows);
  }
  async appendValues(range: string, values: CellValue[][]): Promise<void> {
    this.appends++;
    if (this.failAppendAt !== null && this.appends === this.failAppendAt) throw new Error('boom');
    this.tabs.get(this.tabOf(range))!.push(...values);
  }
}

function msg(id: number, extra: Partial<RawDiscordMessage> = {}): RawDiscordMessage {
  return {
    id: String(1_150_000_000_000_000_000n + BigInt(id)),
    type: 0,
    content: `m${id}`,
    timestamp: new Date(Date.UTC(2024, 0, 1) + id * 60_000).toISOString(),
    author: { id: 'u1', username: 'edward', global_name: 'Edward' },
    ...extra,
  };
}

/** 假的 Discord：after 之後最舊的 100 則，回傳時新的在前（和 Discord 一樣）。 */
function fakeDiscord(all: RawDiscordMessage[], opts: { rateLimitOnce?: boolean } = {}) {
  let limited = false;
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    if (opts.rateLimitOnce && !limited) {
      limited = true;
      return new Response(JSON.stringify({ retry_after: 0.01 }), { status: 429 });
    }
    const after = new URL(url).searchParams.get('after') ?? '0';
    const page = all
      .filter((m) => snowflakeCompare(m.id, after) > 0)
      .sort((a, b) => snowflakeCompare(a.id, b.id))
      .slice(0, 100)
      .reverse();
    return new Response(JSON.stringify(page), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const noSleep = async (): Promise<void> => undefined;

describe('pearl Discord history import', () => {
  it('writes every message oldest first, then marks done and skips next time', async () => {
    const all = Array.from({ length: 250 }, (_, i) => msg(i + 1));
    const sheets = new FakeSheets();
    const d = fakeDiscord(all, { rateLimitOnce: true });
    const r = await runDiscordHistoryImport({ sheets, botToken: 't', channelId: 'c', fetchImpl: d.fetchImpl, sleep: noSleep });
    expect(r.status).toBe('done');
    expect(r.rowsWritten).toBe(250);
    const rows = sheets.tabs.get(PEARL_HISTORY_TAB)!;
    expect(rows[0]).toEqual(PEARL_LOG_HEADER);
    expect(rows.slice(1).map((x) => x[4])).toEqual(all.map((m) => m.content));
    expect(sheets.tabs.get(PEARL_HISTORY_STATUS_TAB)![0][0]).toBe(PEARL_HISTORY_DONE);
    expect(d.calls[0]).toContain('after=0');

    const again = await runDiscordHistoryImport({ sheets, botToken: 't', channelId: 'c', fetchImpl: d.fetchImpl, sleep: noSleep });
    expect(again.status).toBe('already-done');
    expect(sheets.tabs.get(PEARL_HISTORY_TAB)!.length).toBe(251);
  });

  it('resumes after a failure from the last written id without duplicates', async () => {
    const all = Array.from({ length: 230 }, (_, i) => msg(i + 1));
    const sheets = new FakeSheets();
    sheets.failAppendAt = 2;
    const d = fakeDiscord(all);
    const first = await runDiscordHistoryImport({ sheets, botToken: 't', channelId: 'c', fetchImpl: d.fetchImpl, sleep: noSleep });
    expect(first.status).toBe('failed');
    expect(first.rowsWritten).toBe(100);
    sheets.failAppendAt = null;
    const second = await runDiscordHistoryImport({ sheets, botToken: 't', channelId: 'c', fetchImpl: d.fetchImpl, sleep: noSleep });
    expect(second.status).toBe('done');
    const ids = sheets.tabs.get(PEARL_HISTORY_TAB)!.slice(1).map((x) => x[6]);
    expect(ids).toEqual(all.map((m) => m.id));
  });

  it('stops on 401 without writing the done mark', async () => {
    const sheets = new FakeSheets();
    const fetchImpl = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;
    const r = await runDiscordHistoryImport({ sheets, botToken: 't', channelId: 'c', fetchImpl, sleep: noSleep });
    expect(r.status).toBe('failed');
    expect(r.error).toBe('discord 401');
    expect(sheets.tabs.get(PEARL_HISTORY_STATUS_TAB)).toEqual([]);
  });

  it('formats rows like the live sync and marks relayed messages', () => {
    const img = historyRow(msg(1, { content: '', attachments: [{ filename: 'a.png', content_type: 'image/png' }] }));
    expect(img.kind).toBe('圖片');
    expect(img.text).toBe('[圖片]');
    const file = historyRow(msg(2, { attachments: [{ filename: 'x.pdf', content_type: 'application/pdf' }], sticker_items: [{ name: 'cat' }] }));
    expect(file.text).toBe('m2\n[檔案] x.pdf\n[貼圖] cat');
    expect(file.source).toBe('DC');
    const relayed = historyRow(msg(3, { webhook_id: 'w', author: { id: 'w', username: '可可', bot: true } }));
    expect(relayed.kind).toBe('轉貼');
    expect(relayed.speaker).toBe('可可');
    const nick = historyRow(msg(4, { member: { nick: '小名' } }));
    expect(nick.speaker).toBe('小名');
    expect(isUserMessage(msg(5, { type: 7 }))).toBe(false);
    expect(isUserMessage(msg(6, { type: 19 }))).toBe(true);
  });

  it('skips system messages but keeps paging past them', async () => {
    const all = [msg(1, { type: 7 }), msg(2), msg(3, { type: 6 })];
    const sheets = new FakeSheets();
    const d = fakeDiscord(all);
    const r = await runDiscordHistoryImport({ sheets, botToken: 't', channelId: 'c', fetchImpl: d.fetchImpl, sleep: noSleep });
    expect(r.status).toBe('done');
    expect(r.rowsWritten).toBe(1);
    expect(sheets.tabs.get(PEARL_HISTORY_STATUS_TAB)![0][2]).toBe(all[2].id);
  });
});
