import { describe, it, expect } from 'vitest';
import {
  PEARL_ATTACH_HEADER,
  PEARL_ATTACH_MISSING,
  PEARL_ATTACH_TAB,
  attachmentRows,
  attachmentType,
  runAttachmentManifest,
  type AttachSheets,
  type RawAttachMessage,
} from '../bots/pearl/attachments';
import type { CellValue, SheetTab } from '../bots/digest/sheets';

const GUILD = '900';
const MAIN = '901';

class FakeSheets implements AttachSheets {
  rows: CellValue[][] = [];
  hasTab = false;
  async listTabs(): Promise<SheetTab[]> {
    return this.hasTab ? [{ title: PEARL_ATTACH_TAB, sheetId: 1 } as unknown as SheetTab] : [];
  }
  async addTab(): Promise<number> {
    this.hasTab = true;
    return 1;
  }
  private start(range: string): { col: number; row: number } {
    const cells = range.slice(range.lastIndexOf('!') + 1);
    const m = /^([A-Z]+)(\d+)/.exec(cells)!;
    return { col: m[1].charCodeAt(0) - 65, row: Number(m[2]) };
  }
  async readValues(range: string): Promise<unknown[][]> {
    const { col, row } = this.start(range);
    return this.rows.slice(row - 1).map((r) => [r[col]]);
  }
  async updateValues(range: string, values: CellValue[][]): Promise<void> {
    const { col, row } = this.start(range);
    values.forEach((v, i) => {
      const r = this.rows[row - 1 + i] ?? [];
      v.forEach((c, j) => {
        r[col + j] = c;
      });
      this.rows[row - 1 + i] = r;
    });
  }
  async appendValues(_range: string, values: CellValue[][]): Promise<void> {
    this.rows.push(...values.map((v) => [...v]));
  }
}

function msg(id: number, attachments: RawAttachMessage['attachments']): RawAttachMessage {
  return {
    id: String(1_150_000_000_000_000_000n + BigInt(id)),
    timestamp: new Date(Date.UTC(2024, 0, 1) + id * 60_000).toISOString(),
    author: { id: 'u1', username: 'ed', global_name: 'Ed' },
    attachments,
  };
}

function att(id: string, extra: Partial<NonNullable<RawAttachMessage['attachments']>[number]> = {}) {
  return { id, filename: `${id}.jpg`, content_type: 'image/jpeg', size: 1000, url: `https://cdn.example/${id}?ex=1`, ...extra };
}

function fakeDiscord(byChannel: Record<string, RawAttachMessage[]>, channels = [{ id: MAIN, type: 0, name: 'chat-chat', position: 0 }]) {
  return (async (url: string | URL) => {
    const u = String(url);
    if (u.includes(`/guilds/${GUILD}/channels`)) return new Response(JSON.stringify(channels), { status: 200 });
    const m = /\/channels\/(\d+)\/messages\?limit=100&after=(\d+)/.exec(u)!;
    const after = BigInt(m[2]);
    const list = (byChannel[m[1]] ?? []).filter((x) => BigInt(x.id) > after).slice(0, 100);
    return new Response(JSON.stringify(list.reverse()), { status: 200 });
  }) as unknown as typeof fetch;
}

const noSleep = async (): Promise<void> => undefined;

describe('pearl attachments', () => {
  it('guesses types from file names when content_type is missing', () => {
    expect(attachmentType({ id: '1', filename: 'a.MOV' })).toBe('video/quicktime');
    expect(attachmentType({ id: '1', filename: 'a.jpg' })).toBe('image/jpeg');
    expect(attachmentType({ id: '1', content_type: 'image/png; charset=x' })).toBe('image/png');
    expect(attachmentType({ id: '1', filename: 'a.pdf' })).toBe('application/octet-stream');
  });

  it('makes one row per attachment', () => {
    const rows = attachmentRows(msg(1, [att('11'), att('12', { content_type: 'video/mp4', size: 5 })]), 'chat-chat');
    expect(rows.map((r) => [r.attachmentId, r.contentType, r.size, r.channel])).toEqual([
      ['11', 'image/jpeg', 1000, 'chat-chat'],
      ['12', 'video/mp4', 5, 'chat-chat'],
    ]);
  });

  it('writes the manifest, skips private channels, and on rescan only refreshes urls', async () => {
    const sheets = new FakeSheets();
    const channels = [
      { id: MAIN, type: 0, name: 'chat-chat', position: 0 },
      { id: '902', type: 0, name: 'secret', position: 1, permission_overwrites: [{ id: GUILD, deny: String(1n << 10n) }] },
      { id: '903', type: 2, name: 'voice', position: 2 },
    ];
    const many = Array.from({ length: 150 }, (_, i) => msg(i + 1, i % 3 === 0 ? [att(String(5000 + i))] : []));
    const data: Record<string, RawAttachMessage[]> = { [MAIN]: many, '902': [msg(999, [att('9999')])] };
    const o = { sheets, botToken: 't', guildId: GUILD, mainChannelId: MAIN, sleep: noSleep, now: () => Date.UTC(2026, 11, 18) };
    const r1 = await runAttachmentManifest({ ...o, fetchImpl: fakeDiscord(data, channels) });
    expect(r1.status).toBe('done');
    expect(r1.found).toBe(50);
    expect(r1.added).toBe(50);
    expect(r1.bytes).toBe(50_000);
    expect(sheets.rows[0]).toEqual(PEARL_ATTACH_HEADER);
    expect(sheets.rows.length).toBe(51);
    expect(sheets.rows.some((r) => r[3] === '9999')).toBe(false);

    // 搬檔的人寫了 K–M；重掃時有一則被刪、URL 換新、多一個新附件。
    sheets.rows[1][10] = '完成';
    sheets.rows[1][11] = 'driveid';
    const deletedId = sheets.rows[2][3];
    const data2 = {
      [MAIN]: [
        ...many
          .filter((m) => !(m.attachments ?? []).some((a) => a.id === deletedId))
          .map((m) => ({ ...m, attachments: (m.attachments ?? []).map((a) => ({ ...a, url: `${a.url}&v=2` })) })),
        msg(200, [att('7777')]),
      ],
    };
    const r2 = await runAttachmentManifest({ ...o, fetchImpl: fakeDiscord(data2, channels) });
    expect(r2.added).toBe(1);
    expect(sheets.rows.length).toBe(52);
    expect(sheets.rows[1][8]).toMatch(/&v=2$/);
    expect(sheets.rows[1][10]).toBe('完成');
    expect(sheets.rows[1][11]).toBe('driveid');
    expect(sheets.rows[2][8]).toBe(PEARL_ATTACH_MISSING);
    expect(sheets.rows[51][3]).toBe('7777');
  });

  it('reports a failure without throwing', async () => {
    const sheets = new FakeSheets();
    const fetchImpl = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;
    const r = await runAttachmentManifest({ sheets, botToken: 't', guildId: GUILD, mainChannelId: MAIN, sleep: noSleep, fetchImpl });
    expect(r.status).toBe('failed');
    expect(r.error).toBe('discord 401');
  });
});
