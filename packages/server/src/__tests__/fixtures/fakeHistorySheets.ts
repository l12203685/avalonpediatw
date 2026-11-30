/**
 * 假的試算表（一個分頁的格子）給「我的練習局」的測試用：讀、整列寫、接在最後、刪列，行為照 Google Sheets 的 values API。
 */
import type { CellValue, RowRun, SheetTab } from '../../bots/digest/sheets';
import type { PracticeHistorySheets } from '../../practice/PracticeHistoryStore';

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** `'tab'!A2:G` / `'tab'!A5:O5` → 0-based 列與欄（end 不含；沒寫結束列 = 到最後）。 */
function parseRange(range: string): { r0: number; r1: number | null; c0: number; c1: number } {
  const m = /!([A-Z]+)(\d+):([A-Z]+)(\d+)?$/.exec(range);
  if (!m) throw new Error(`bad range ${range}`);
  return { c0: colIndex(m[1]), r0: Number(m[2]) - 1, c1: colIndex(m[3]) + 1, r1: m[4] ? Number(m[4]) : null };
}

export class FakeHistorySheets implements PracticeHistorySheets {
  tabs: SheetTab[] = [];
  /** grid[0] = 標題列。 */
  grid: CellValue[][] = [];
  calls = { read: 0, update: 0, append: 0, delete: 0 };
  fail = false;

  async listTabs(): Promise<SheetTab[]> {
    if (this.fail) throw new Error('503');
    return this.tabs;
  }

  async addTab(title: string): Promise<number> {
    this.tabs.push({ sheetId: 11, title, index: this.tabs.length });
    return 11;
  }

  async readValues(range: string): Promise<unknown[][]> {
    this.calls.read += 1;
    if (this.fail) throw new Error('503');
    const { r0, r1, c0, c1 } = parseRange(range);
    const out: unknown[][] = [];
    for (let r = r0; r < (r1 ?? this.grid.length); r++) {
      const row = (this.grid[r] ?? []).slice(c0, c1);
      while (row.length && (row[row.length - 1] === '' || row[row.length - 1] === undefined)) row.pop();
      out.push(row);
    }
    while (out.length && out[out.length - 1].length === 0) out.pop();
    return out;
  }

  async updateValues(range: string, values: CellValue[][]): Promise<void> {
    this.calls.update += 1;
    if (this.fail) throw new Error('503');
    const { r0, c0 } = parseRange(range);
    values.forEach((vals, i) => {
      const row = this.grid[r0 + i] ?? [];
      vals.forEach((v, j) => { row[c0 + j] = v; });
      this.grid[r0 + i] = row;
    });
  }

  async appendValues(_range: string, values: CellValue[][]): Promise<void> {
    this.calls.append += 1;
    if (this.fail) throw new Error('503');
    // 接在表格最後一列（A 欄有字的最後一列）後面。
    let last = this.grid.length - 1;
    while (last >= 0 && !this.grid[last]?.[0]) last--;
    values.forEach((vals, i) => { this.grid[last + 1 + i] = [...vals]; });
  }

  async deleteRows(_sheetId: number, runs: RowRun[]): Promise<void> {
    this.calls.delete += 1;
    if (this.fail) throw new Error('503');
    for (const run of [...runs].sort((a, b) => b.start - a.start)) this.grid.splice(run.start, run.end - run.start);
  }

  /** 試算表裡所有看得到的字（確認沒有明文）。 */
  allText(): string {
    return this.grid.map((r) => r.join('|')).join('\n');
  }

  /** 資料列數（不含標題）。 */
  dataRows(): number {
    return Math.max(0, this.grid.length - 1);
  }
}
