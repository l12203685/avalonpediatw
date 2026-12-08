/**
 * 擬合 AI騎士 資料表（刺殺模型權重、信念概似表、任務失敗牌表）用的牌局來源。
 *
 *   - `sheets`：凍結的 `sheets_cache.json` 牌譜分頁（`parseReplayGame`）——三張舊表當初的輸入（1970 局可重播）。
 *   - `gamedb`：牌譜總庫 `game_db.json`（`gameDbToReplay`：實戰、狀態 ok／warn、10 人、可重播；更正與排除由總庫決定）。
 *
 * 兩邊都回傳同一個 `ReplayGame`，擬合程式不必知道來源。總庫的局照 id 排序（總庫本身是新的在前、每晚會變），
 * 同一批局不管總庫怎麼排，擬合結果都一樣；`digest` 是這批局內容的 SHA-256，寫進產生的表，之後可以核對「這張表是哪一批局算的」。
 * 不讀名字（`loadGameDbReplays` 不給 names cache），輸出的表只有彙總次數。
 */
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { loadGameDbReplays } from './gameDbReplay';
import { parseReplayGame, rowsFromSheet, type ReplayGame } from './sheetsReplay';
import { replayGamesFromDataset, type DatasetHeader, type DatasetTuple } from './datasetReplay';
import { humanGamesFromDataset } from '../infl/strongData';

export type TableDataSource = 'sheets' | 'gamedb';

export interface TableGames {
  source: TableDataSource;
  /** 寫進表頭的來源說明。 */
  label: string;
  games: ReplayGame[];
  /** 局 id → 日期（YYYY-MM-DD；沒有日期的局不在裡面）。只有總庫有。 */
  dates: Map<string, string>;
  /** 局 id → 這一局在牌譜分頁的編號（去掉開頭的 S；總庫的局才有）。 */
  sheetIds: Map<string, string[]>;
  /** 用到的局裡最晚的日期（'' = 沒有日期）。 */
  lastDate: string;
  /** 用到的局（id＋內容）的 SHA-256。 */
  digest: string;
  /** 沒有進來的局，依原因計數。 */
  rejected: Record<string, number>;
}

type Obj = Record<string, unknown>;
const obj = (x: unknown): Obj | null => (x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Obj) : null);

/** 凍結快照：有文字記錄、解析得過的列（和原本的 `assassinModel.ts`／`fitBeliefLikelihoods.ts` 相同）。 */
export function tableGamesFromSheets(doc: unknown): TableGames {
  const table = (obj(doc)?.['牌譜'] ?? []) as string[][];
  const games: ReplayGame[] = [];
  const rejected: Record<string, number> = {};
  const hash = createHash('sha256');
  for (const row of rowsFromSheet(table)) {
    if (!(row['文字記錄'] ?? '').trim()) continue;
    const r = parseReplayGame(row);
    if (!r.ok) { rejected[r.reason] = (rejected[r.reason] ?? 0) + 1; continue; }
    games.push(r.game);
    hash.update(`${r.game.id}\n${row['文字記錄']}\n`);
  }
  return {
    source: 'sheets', label: 'sheets_cache.json 牌譜', games, dates: new Map(), sheetIds: new Map(),
    lastDate: '', digest: hash.digest('hex'), rejected,
  };
}

/** 牌譜總庫：`loadGameDbReplays` 收的局（不帶名字），照 id 排序。 */
export function tableGamesFromGameDb(doc: unknown): TableGames {
  const loaded = loadGameDbReplays(doc);
  const rows = new Map<string, Obj>();
  for (const value of (obj(doc)?.games ?? []) as unknown[]) {
    const row = obj(value);
    if (row && typeof row.id === 'string') rows.set(row.id, row);
  }
  const games = [...loaded.games].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const dates = new Map<string, string>();
  const sheetIds = new Map<string, string[]>();
  const hash = createHash('sha256');
  let lastDate = '';
  for (const g of games) {
    const row = rows.get(g.id);
    const date = typeof row?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? row.date : '';
    if (date) { dates.set(g.id, date); if (date > lastDate) lastDate = date; }
    const ids: string[] = [];
    for (const value of Array.isArray(row?.sources) ? row.sources : []) {
      const src = obj(value);
      if (src && src.src === 'sheet' && !src.wrong && !src.superseded && typeof src.id === 'string') ids.push(src.id.replace(/^S/, ''));
    }
    if (ids.length) sheetIds.set(g.id, ids);
    hash.update(`${g.id}\n${JSON.stringify(row?.game ?? null)}\n`);
  }
  return {
    source: 'gamedb', label: 'game_db.json 牌譜總庫（實戰、狀態 ok／warn、10 人、可重播）', games, dates, sheetIds,
    lastDate, digest: hash.digest('hex'), rejected: loaded.rejected,
  };
}

/** `file` 不給就讀 `serverDir` 底下的預設檔（`sheets_cache.json`／`game_db.json`）。 */
export function loadTableGames(source: TableDataSource, serverDir: string, file?: string): TableGames {
  const p = file ?? path.resolve(serverDir, source === 'gamedb' ? 'game_db.json' : 'sheets_cache.json');
  const doc: unknown = JSON.parse(fs.readFileSync(p, 'utf8'));
  return source === 'gamedb' ? tableGamesFromGameDb(doc) : tableGamesFromSheets(doc);
}

export function parseTableDataSource(raw: string): TableDataSource {
  if (raw === 'sheets' || raw === 'gamedb') return raw;
  throw new Error(`--source 只能是 sheets 或 gamedb（收到 ${raw}）`);
}

// ── 總庫的局對到每局資料集（名字、開打前 PR、桌上 S、站上的標記） ─────────────────

/** 一局在每局資料集（`games_cache.json`）裡的座位資訊。只在記憶體裡用；名字不可以寫進任何輸出。 */
export interface DatasetSeatInfo {
  /** names[seat − 1]；沒有 = ''。 */
  names: string[];
  /** 開打前的 PR（0–100）；沒有 lineup = null。 */
  prs: number[] | null;
  /** 暫定座位（當時生涯未滿 30 場）。 */
  prov: boolean[] | null;
  s: number | null;
  noteTags: string[];
}

/** 一局的內容指紋：角色、每次提議的隊、每個任務的失敗張數、刺殺目標。 */
export function contentKey(g: ReplayGame): string {
  return JSON.stringify([g.seatRoles, g.proposals.map((p) => [p.round, p.teamSeats]), g.quests.map((q) => q.failCount), g.assassinTargetSeat ?? 0]);
}

/**
 * 總庫是匿名的；強者表要知道「這個座位是誰、開打前 PR 多少」，只有每局資料集有。用內容指紋把兩邊的局對起來，
 * 只收一對一的（資料集裡指紋重複的不收）；對不到的局沒有名字與 PR（仍然算進「全體真人」）。
 */
export function joinDataset(games: readonly ReplayGame[], dataset: unknown): Map<string, DatasetSeatInfo> {
  const ds = dataset as DatasetHeader & { games: readonly DatasetTuple[]; players: readonly string[] };
  const replays = replayGamesFromDataset(ds).games;
  const named = humanGamesFromDataset(ds, 0).games;
  const byKey = new Map<string, number[]>();
  replays.forEach((d, i) => { const k = contentKey(d.game); byKey.set(k, [...(byKey.get(k) ?? []), i]); });
  const out = new Map<string, DatasetSeatInfo>();
  for (const g of games) {
    const hit = byKey.get(contentKey(g));
    if (!hit || hit.length !== 1) continue;
    const d = replays[hit[0]];
    out.set(g.id, { names: [...named[hit[0]].game.names], prs: d.prs, prov: d.prov, s: d.s, noteTags: [...d.noteTags] });
  }
  return out;
}
