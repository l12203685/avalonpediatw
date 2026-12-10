/**
 * 模擬瓦（2026-10-14）— 題庫載入。
 *
 * 題庫是 commit 進 repo 的 `packages/server/sim_bank.json`（沒有名字、沒有日期，見 bankCodec.ts；/公布 的名字
 * 是執行期從網站的牌譜紀錄清單對來的，不寫進題庫，見 seatNames.ts），
 * 由 `scripts/buildSimBank.ts` 從牌譜總庫 `game_db.json` 產生（每晚，2026-11-20 起；之前讀牌譜快照
 * `sheets_cache.json`）。伺服器只讀題庫，不讀總庫或快照。
 *
 * 伺服器開機後在背景讀一次；第一個 /模擬 如果題庫還在讀就等它。
 * 每一列都重新嚴格解析，壞的丟掉並計數。檔案不見或壞掉 → /模擬 回「題庫還沒準備好」，
 * 狀態頁 bank.loaded=false。log 只有固定文字和數字。
 *
 * Edward 2026-10-14 審查修正：整個建起來要 0.35 秒以上的 CPU（解析＋同位置真人統計），
 * Render 免費方案 0.1 CPU 會卡住幾秒——剛好是叫醒伺服器的那個 webhook 在等的時候，
 * LINE 逾時就會重送。所以開機讀題庫時每 SIM_BANK_CHUNK 局讓出一次（buildSimBankAsync），
 * 一段只有幾毫秒，webhook 照常回。
 */

import * as fs from 'fs';
import * as path from 'path';
import { describeError } from '../media/bytes';
import { parseBankEntry, recordFingerprint, SIM_BANK_VERSION, type SimBankFile } from './bankCodec';
import { gameProblem, isExcludedBankGame, readSimExclusions, type SimExclusions } from './quality';
import { addGameToAggregates, buildHumanAggregates, type HumanAgg } from './human';
import { linkRecords, readRecordPosts, fingerprintIndex } from './recordsIndex';
import { linkSeatNames, readSeatNameSources, type SeatNameRules } from './seatNames';
import { buildAssassinPool, buildDecisionPool, buildMidPool, type DecisionRef, type SimGame } from './scenario';
import {
  canPickGame, careerGamesIndex, minNamedSeatsFrom, regularTables, SIM_MIN_AVG_GAMES, SIM_MIN_NAMED_SEATS, type CareerGames, type RegularRule,
} from './tableExperience';
import { getAnalysisCache } from '../../services/sheetsAnalysis';

export interface SimBank {
  games: SimGame[];
  /** 題庫代號 → games[] 的索引。 */
  byId: Map<string, number>;
  /** `角色:座位` → 那一家第一個決定。 */
  pool: Map<string, DecisionRef[]>;
  /** 局面池：`局:角色` → 尾派（1-5～4-5）、第 5 局的派票；派西維爾的派票（scenario.buildMidPool）。 */
  midPool: Map<string, DecisionRef[]>;
  /** 刺殺題的局（三藍、有刺殺）。 */
  assassinPool: number[];
  /**
   * games[] 的索引 → 網站牌譜紀錄的貼文 id（recordsIndex.ts）。/公布 附連結；有對照時隨機選題只出有連結的局。
   * 讀不到牌譜紀錄清單時是空的。
   */
  records: Map<number, string>;
  /**
   * games[] 的索引 → 1～0 家的名字（網站戰績的寫法，沒有名字是 ''；seatNames.ts）：對到的那一篇牌譜紀錄的名字。
   * /公布 印在座位那一行下面；沒有對到、或那一篇沒有名字的局不在裡面。只在記憶體，不寫進題庫。
   */
  names: Map<number, string[]>;
  /** 同位置真人（human.ts）。 */
  humans: Map<string, HumanAgg>;
  /** 解析失敗而丟掉的列數。 */
  dropped: number;
  /** 讀題庫時因為紀錄異常或人工清單而不出的局數（quality.ts，2026-11-21；只有伺服器讀題庫時擋）。 */
  filtered: number;
  /** 所有派票數（每一次派票都是隊長的一個決定點）。 */
  decisionPoints: number;
  /**
   * 常客局（tableExperience.ts，Edward 2026-12-10）：10 人平均生涯場數 > 30 的局（games[] 的索引）。
   * 隨機選題只出這些局（pool／midPool／assassinPool 建的時候就只收它們）；指定題號不受影響。
   * null = 不篩（名字或網站戰績讀不到，或沒給場數，例如 Threads 工具和測試）。
   */
  regulars: ReadonlySet<number> | null;
  /** 算 regulars 用的門檻（平均要大於幾場、至少幾個名字）；回覆講門檻時照這個（replies.noPlayerSpotText）。 */
  regularRule: RegularRule;
}

/**
 * 讀題庫時的異常篩選（2026-11-21，quality.ts）：伺服器讀題庫時給（SimBankLoader），擋掉紀錄本身算得出來的異常和人工清單上的局。
 * Threads 的工具不給（照題庫原樣，計畫和釘選不受影響；題庫每晚重建時已經篩過）。
 */
export interface SimBankFilter {
  exclude: SimExclusions;
  /** 名字 → 網站戰績的生涯場數（tableExperience.careerGamesIndex）；給了才篩常客局（2026-12-10）。 */
  careerGames?: CareerGames | null;
  /** 至少幾個座位有名字才算得出平均（網站陣容強度的 lineupMinNamedSeats）；沒給 = SIM_MIN_NAMED_SEATS。 */
  minNamedSeats?: number;
}

/** 一列 → 加進 games／byId；壞的或重複的回 'dropped'，被篩掉的回 'filtered'。 */
function addEntry(entry: SimBankFile['games'][number], games: SimGame[], byId: Map<string, number>, filter?: SimBankFilter): 'added' | 'dropped' | 'filtered' {
  const res = parseBankEntry(entry);
  if (!res.ok || byId.has(entry.id)) return 'dropped';
  if (filter && (gameProblem(res.game) || isExcludedBankGame(filter.exclude, recordFingerprint(res.game), entry.id))) return 'filtered';
  // 名字欄位一律丟掉（題庫本來就沒有）：SimGame 沒有 names。
  const game: SimGame & { names?: string[] } = { ...res.game };
  delete game.names;
  byId.set(game.id, games.length);
  games.push(game);
  return 'added';
}

/** /公布 名字的規則（player_aliases.json）和局號對照（game_db.json 同一局的所有來源 id）；沒給 = 照原樣的名字。 */
export interface SeatNameSources {
  rules: SeatNameRules;
  ids: ReadonlyMap<string, readonly string[]>;
}

function finish(
  games: SimGame[], byId: Map<string, number>, humans: Map<string, HumanAgg>, dropped: number, filtered: number,
  posts?: readonly unknown[] | null, nameSources?: SeatNameSources, filter?: SimBankFilter,
): SimBank {
  const records: Map<number, string> = posts ? linkRecords(games, fingerprintIndex(posts)) : new Map();
  const names = posts ? linkSeatNames(records, posts, nameSources?.rules, nameSources?.ids) : new Map<number, string[]>();
  // 常客局（2026-12-10）：隨機選題的池子只收常客局；games／byId／同位置真人照舊是全部的局。
  const regularRule: RegularRule = { minAvg: SIM_MIN_AVG_GAMES, minNamed: filter?.minNamedSeats ?? SIM_MIN_NAMED_SEATS };
  const regulars = regularTables(names, filter?.careerGames ?? null, regularRule.minAvg, regularRule.minNamed);
  const keep = (gi: number): boolean => canPickGame({ regulars }, gi);
  return {
    games,
    byId,
    pool: buildDecisionPool(games, keep),
    midPool: buildMidPool(games, keep),
    assassinPool: buildAssassinPool(games, keep),
    records,
    names,
    humans,
    dropped,
    filtered,
    decisionPoints: games.reduce((n, g) => n + g.proposals.length, 0),
    regulars,
    regularRule,
  };
}

/**
 * 檔案內容 → 題庫（一次做完；測試與工具用）。`posts` = 網站牌譜紀錄的貼文（對連結和 /公布 的名字用，沒給就沒有）；
 * `nameSources` = 名字換成網站寫法的規則。
 */
export function buildSimBank(file: SimBankFile, posts?: readonly unknown[] | null, nameSources?: SeatNameSources, filter?: SimBankFilter): SimBank {
  const games: SimGame[] = [];
  const byId = new Map<string, number>();
  let dropped = 0;
  let filtered = 0;
  for (const entry of Array.isArray(file?.games) ? file.games : []) {
    const r = addEntry(entry, games, byId, filter);
    if (r === 'dropped') dropped++;
    else if (r === 'filtered') filtered++;
  }
  return finish(games, byId, buildHumanAggregates(games), dropped, filtered, posts, nameSources, filter);
}

/** 開機讀題庫時每幾局讓出一次 CPU。 */
export const SIM_BANK_CHUNK = 25;

const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** 跟 buildSimBank 一樣的結果，但每 `chunk` 局讓出一次（開機時不擋 webhook）。 */
export async function buildSimBankAsync(
  file: SimBankFile,
  chunk = SIM_BANK_CHUNK,
  pause: () => Promise<void> = yieldToLoop,
  posts?: readonly unknown[] | null,
  nameSources?: SeatNameSources,
  filter?: SimBankFilter,
): Promise<SimBank> {
  const games: SimGame[] = [];
  const byId = new Map<string, number>();
  let dropped = 0;
  let filtered = 0;
  const entries = Array.isArray(file?.games) ? file.games : [];
  for (let i = 0; i < entries.length; i++) {
    const r = addEntry(entries[i], games, byId, filter);
    if (r === 'dropped') dropped++;
    else if (r === 'filtered') filtered++;
    if ((i + 1) % chunk === 0) await pause();
  }
  const humans = new Map<string, HumanAgg>();
  for (let i = 0; i < games.length; i++) {
    addGameToAggregates(humans, games[i]);
    if ((i + 1) % chunk === 0) await pause();
  }
  await pause();
  return finish(games, byId, humans, dropped, filtered, posts, nameSources, filter);
}

/** 網站陣容強度的「至少幾個座位有名字」（analysis_cache.json → rating.config.lineupMinNamedSeats）；讀不到 → SIM_MIN_NAMED_SEATS。 */
export function readMinNamedSeats(): number {
  try {
    return minNamedSeatsFrom(getAnalysisCache().rating?.config);
  } catch {
    return SIM_MIN_NAMED_SEATS;
  }
}

/**
 * 網站戰績的生涯場數（analysis_cache.json → players）：常客局用（tableExperience.ts，2026-12-10）。
 * 讀不到就 null（照舊不篩，log 只有固定文字）。
 */
export function readCareerGames(): CareerGames | null {
  try {
    const index = careerGamesIndex(getAnalysisCache().players);
    if (!index) console.warn('[sim] analysis_cache.json has no players; random /模擬 is not limited to regular tables');
    return index;
  } catch (err) {
    console.warn(`[sim] reading career games failed (${describeError(err)}); random /模擬 is not limited to regular tables`);
    return null;
  }
}

export const SIM_BANK_FILE = 'sim_bank.json';

/** src/bots/simulation（或 dist/bots/simulation）往上三層 = packages/server。 */
export function defaultSimBankPaths(): string[] {
  const override = (process.env.SIM_BANK_PATH || '').trim();
  if (override) return [path.resolve(override)];
  return [
    path.resolve(__dirname, '..', '..', '..', SIM_BANK_FILE),
    path.resolve(process.cwd(), 'packages', 'server', SIM_BANK_FILE),
    path.resolve(process.cwd(), SIM_BANK_FILE),
  ];
}

/** 讀檔 + 檢查版本；找不到或壞掉回 null（只 log 固定文字和錯誤代碼）。 */
export function readSimBankFile(paths: readonly string[] = defaultSimBankPaths()): SimBankFile | null {
  for (const p of paths) {
    if (!fs.existsSync(p)) continue;
    try {
      const file = JSON.parse(fs.readFileSync(p, 'utf8')) as SimBankFile;
      if (file?.version !== SIM_BANK_VERSION || !Array.isArray(file.games)) {
        console.warn('[sim] sim_bank.json has an unexpected version or shape; /模擬 stays off');
        return null;
      }
      return file;
    } catch (err) {
      console.warn(`[sim] reading sim_bank.json failed (${describeError(err)})`);
      return null;
    }
  }
  console.warn('[sim] sim_bank.json not found; /模擬 answers 題庫還沒準備好');
  return null;
}

export interface SimBankStatus {
  loaded: boolean;
  games: number;
  dropped: number;
  /** 讀題庫時因為紀錄異常或人工清單而不出的局數。 */
  filtered: number;
  decisionPoints: number;
  /** 對得到網站牌譜紀錄的局數。 */
  linked: number;
  /** 常客局數（隨機選題只出這些局，2026-12-10）；沒有篩的時候是 0，看 regularsFiltered。 */
  regulars: number;
  /** 有沒有只出常客局；false = 名字或網站戰績讀不到，照舊從全部的局出題。狀態頁只放數字和布林，所以不用 null。 */
  regularsFiltered: boolean;
}

/** 開機讀題庫要讀的幾個檔（loadSimBankFromDisk）；測試換成假的。 */
export interface SimBankReaders {
  file: () => SimBankFile | null;
  posts: () => readonly unknown[] | null;
  nameSources: () => SeatNameSources | undefined;
  exclude: () => SimExclusions;
  careerGames: () => CareerGames | null;
  minNamedSeats: () => number;
}

const DISK_READERS: SimBankReaders = {
  file: () => readSimBankFile(),
  posts: () => readRecordPosts(),
  nameSources: () => readSeatNameSources(),
  exclude: () => readSimExclusions(),
  careerGames: () => readCareerGames(),
  minNamedSeats: () => readMinNamedSeats(),
};

/** 伺服器開機讀題庫的整段（SimBankLoader 預設用這個）。`read` 只給測試換。 */
export async function loadSimBankFromDisk(read: SimBankReaders = DISK_READERS): Promise<SimBank | null> {
  const file = read.file();
  // 網站牌譜紀錄清單（/公布 的連結和名字）：讀不到也照樣出題，只是沒有連結、沒有名字。
  if (!file) return null;
  const posts = read.posts();
  // 紀錄異常的局不出題（2026-11-21）：人工清單 sim_bank_exclude.json 加了就生效，不用等題庫重建。
  const nameSources = posts ? read.nameSources() : undefined;
  const exclude = read.exclude();
  // 隨機選題只出常客局（2026-12-10）：要有名字（牌譜紀錄清單）才算得出來，沒有就不讀場數。
  // 網站戰績 analysis_cache.json 有 8 MB，解析要兩三百毫秒：先讓出一輪，不跟上面幾個檔案擠在同一段（見檔頭的免費方案 CPU）。
  let careerGames: CareerGames | null = null;
  let minNamedSeats = SIM_MIN_NAMED_SEATS;
  if (posts) {
    await yieldToLoop();
    careerGames = read.careerGames();
    // 場數讀不到就不篩，門檻用不到：不要再讀一次讀不到的檔。
    if (careerGames) minNamedSeats = read.minNamedSeats();
  }
  const bank = await buildSimBankAsync(file, SIM_BANK_CHUNK, yieldToLoop, posts, nameSources, { exclude, careerGames, minNamedSeats });
  // 有篩卻一局常客局都沒有：隨機 /模擬 會全部出不了題，要在 log 看得到（只有固定文字）。
  if (bank.regulars?.size === 0) console.warn('[sim] no regular tables in the bank; random /模擬 has nothing to draw');
  return bank;
}

/** 題庫只讀一次；`get()` 在讀完之前等它。 */
export class SimBankLoader {
  private promise: Promise<SimBank | null> | null = null;
  private bank: SimBank | null = null;

  constructor(private readonly load: () => SimBank | null | Promise<SimBank | null> = () => loadSimBankFromDisk()) {}

  /** 開機後在背景開始讀（不擋開機）。 */
  start(): void {
    void this.get();
  }

  get(): Promise<SimBank | null> {
    if (!this.promise) {
      this.promise = new Promise<SimBank | null>((resolve) => {
        setImmediate(async () => {
          try {
            this.bank = await this.load();
          } catch (err) {
            console.warn(`[sim] building the bank failed (${describeError(err)})`);
            this.bank = null;
          }
          resolve(this.bank);
        });
      });
    }
    return this.promise;
  }

  status(): SimBankStatus {
    const b = this.bank;
    return {
      loaded: !!b, games: b?.games.length ?? 0, dropped: b?.dropped ?? 0, filtered: b?.filtered ?? 0, decisionPoints: b?.decisionPoints ?? 0,
      linked: b?.records.size ?? 0, regulars: b?.regulars?.size ?? 0, regularsFiltered: !!b?.regulars,
    };
  }
}
