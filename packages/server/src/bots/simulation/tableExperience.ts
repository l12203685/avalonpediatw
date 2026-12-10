/**
 * 模擬瓦 — 隨機出題只挑「常客局」（Edward 2026-12-10：「以後模擬題 只挑該局內玩家平均場數 > 30 場的那幾局
 * 不然可能會挑到路人」）。
 *
 * 一局的平均場數 = 10 個座位的生涯場數加起來除以 10：
 *   - 生涯場數 = 網站戰績的「場數」（analysis_cache.json → players.players[].totalGames，就是現在的生涯總場數，不是那一局開打前的場數）；
 *   - 名字照 /公布 那一套（seatNames.ts：座位更正、拆分、別名都套過），再用 analysis_cache 的 players.aliases 對一次舊寫法；
 *   - 網站場數和「這個名字在題庫裡出現幾局」取大的：一個人至少玩過他出現的那幾局，網站戰績對不到的寫法
 *     （例如只在 Discord 用的暱稱）才不會被當成 0 場（2026-12-10 實測：43 個名字對不到，其中 6 個出現 10 局以上）；
 *   - 沒寫名字的座位算 0 場（同網站陣容強度：至少 8 個名字才評，其餘沒名字的座位當新人）。
 * 至少 SIM_MIN_NAMED_SEATS（8）個座位有名字、而且平均 > SIM_MIN_AVG_GAMES（嚴格大於）的局才是常客局。
 * 同一個名字坐兩個座位的局不是常客局（同網站陣容強度：generate_cache.py _lineup_snapshot 的
 * len(set(named)) != len(named) → 不評）：名字抄錯的局算不準，同一個字填好幾個座位的多半是佔位字。
 * 「同一個名字」照網站的算法：舊寫法和正式名字是同一個人（generate_cache.py 先把別名換成正式名字才算陣容，
 * 這裡用 players.aliases 對，CareerGames.identity）。這種局也不算進「這個名字在題庫裡出現幾局」。
 *
 * 只管「隨機選題」：一般 /模擬、角色／座位／局面、/模擬 角色 玩家、湖中題、刺殺題、相似局面推薦。
 * 指定題號（/模擬 K7Q2M-4、/模擬 K7Q2M）照舊出得到；同位置真人的統計照舊用全部的局。
 * 名字對不到任何一局（網站牌譜紀錄清單讀不到）或網站戰績讀不到 → 不篩（SimBank.regulars = null），照舊出題，狀態頁看得到。
 *
 * 純函式；不 log 任何名字。
 */

import { playerNameKey } from '@avalon/shared';

/** 常客局的門檻：10 人平均生涯場數要大於這個數（Edward 2026-12-10）。 */
export const SIM_MIN_AVG_GAMES = 30;

/**
 * 至少要有幾個座位寫了名字，才算得出一局的平均。名字太少就看不出有沒有路人：只寫一個 755 場老手的局，
 * 另外 9 個座位算 0 場也有 75.5（12/10 題庫裡有 280 局只寫一個名字）。門檻同網站陣容強度
 * （analysis_cache.json → rating.config.lineupMinNamedSeats，generate_cache.py；名字不到 8 個網站也不評陣容強度）。
 */
export const SIM_MIN_NAMED_SEATS = 8;

/** 網站陣容強度的「至少幾個座位有名字」：rating.config.lineupMinNamedSeats；讀不到或不是 1～10 的整數 → SIM_MIN_NAMED_SEATS。 */
export function minNamedSeatsFrom(config: Readonly<Record<string, unknown>> | null | undefined): number {
  const v = config?.lineupMinNamedSeats;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 10 ? v : SIM_MIN_NAMED_SEATS;
}

/** 名字 → 是誰（同一個人回同一個字串）。 */
export type NameIdentity = (name: string) => string;

/** 名字 → 生涯場數（對不到 = 0）。 */
export interface CareerGames {
  (name: string): number;
  /** 舊寫法和正式名字算同一個人（careerGamesIndex 會給）；沒給 = playerNameKey（只不分大小寫、全半形）。 */
  identity?: NameIdentity;
}

/** 網站戰績 players 區塊的形狀（analysis_cache.json → players）；只讀這幾欄。 */
export interface CareerGamesSource {
  players?: readonly { name?: unknown; totalGames?: unknown }[] | null;
  /** player_aliases.json 套用後的舊寫法 → 正式名字（generate_cache.py 寫的 players.aliases）。 */
  aliases?: Readonly<Record<string, unknown>> | null;
}

/** 網站戰績 → 名字查場數。名字比對不分大小寫、全半形（playerNameKey）；舊寫法先換成正式名字。沒有任何玩家 → null。 */
export function careerGamesIndex(source: CareerGamesSource | null | undefined): CareerGames | null {
  const games = new Map<string, number>();
  // players 不是陣列（快取格式壞了）→ 當成沒有玩家，回 null 不篩，不要丟例外。
  const raw: unknown = source?.players;
  const rows = Array.isArray(raw) ? (raw as readonly { name?: unknown; totalGames?: unknown }[]) : [];
  for (const p of rows) {
    const name = typeof p?.name === 'string' ? p.name : '';
    const n = typeof p?.totalGames === 'number' && Number.isFinite(p.totalGames) && p.totalGames > 0 ? p.totalGames : 0;
    const key = playerNameKey(name);
    // 場數讀不到或是 0 的列不收：整批場數都壞掉時要回 null（不篩），不能把大家當 0 場把題目池篩光；
    // 也不能讓一列 0 場擋住下面的舊寫法對照。
    if (key !== '' && n > 0) games.set(key, Math.max(games.get(key) ?? 0, n));
  }
  if (games.size === 0) return null;
  const aliases = new Map<string, string>();
  // aliases 不是物件（字串、陣列：快取格式壞了）→ 當成沒有舊寫法，不要把索引當成名字。
  const rawAliases: unknown = source?.aliases;
  const aliasRows = rawAliases && typeof rawAliases === 'object' && !Array.isArray(rawAliases) ? Object.entries(rawAliases) : [];
  for (const [oldName, official] of aliasRows) {
    const from = playerNameKey(oldName);
    const to = typeof official === 'string' ? playerNameKey(official) : '';
    if (from !== '' && to !== '') aliases.set(from, to);
  }
  const lookup: CareerGames = (name: string): number => {
    const key = playerNameKey(name);
    if (key === '') return 0;
    // 舊寫法自己有一列、又在 aliases 裡：跟正式名字那一列取大的（同一個人）。
    const official = aliases.get(key);
    return Math.max(games.get(key) ?? 0, official === undefined ? 0 : games.get(official) ?? 0);
  };
  lookup.identity = (name: string): string => {
    const key = playerNameKey(name);
    return aliases.get(key) ?? key;
  };
  return lookup;
}

/** 一局 10 個座位的平均生涯場數（不足 10 個名字的，缺的座位算 0 場）。 */
export function averageCareerGames(names: readonly string[], careerGames: CareerGames): number {
  let total = 0;
  for (let i = 0; i < 10; i++) {
    const name = names[i];
    total += seatKey(name) !== '' ? careerGames(name) : 0;
  }
  return total / 10;
}

/** 座位上的名字 → playerNameKey；沒寫（空白、只有零寬字元、不是字串）= ''。有沒有名字全檔都用這一個判斷。 */
function seatKey(name: unknown): string {
  return typeof name === 'string' ? playerNameKey(name) : '';
}

/** 10 個座位裡寫了名字的有幾個。 */
export function namedSeats(names: readonly string[]): number {
  let n = 0;
  for (let i = 0; i < 10; i++) if (seatKey(names[i]) !== '') n++;
  return n;
}

/**
 * 10 個座位裡有沒有同一個人坐兩個座位。`identity` = 名字 → 是誰（CareerGames.identity：舊寫法和正式名字算同一個人）；
 * 沒給 = playerNameKey。
 */
export function hasRepeatedName(names: readonly string[], identity: NameIdentity = playerNameKey): boolean {
  const seen = new Set<string>();
  for (let i = 0; i < 10; i++) {
    if (seatKey(names[i]) === '') continue;
    const key = identity(names[i]);
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

/** 常客局：至少 `minNamed` 個座位有名字、沒有同一個名字坐兩個座位，而且平均生涯場數嚴格大於 `minAvg`。 */
export function isRegularTable(
  names: readonly string[],
  careerGames: CareerGames,
  minAvg: number = SIM_MIN_AVG_GAMES,
  minNamed: number = SIM_MIN_NAMED_SEATS,
): boolean {
  return namedSeats(names) >= minNamed && !hasRepeatedName(names, careerGames.identity) && averageCareerGames(names, careerGames) > minAvg;
}

/**
 * 每個人（`identity`，沒給 = playerNameKey）出現在幾局。同一個人坐兩個座位的局不算（hasRepeatedName：名字抄錯或佔位字，
 * 不然一個填滿 40 局的佔位字會變成「玩過 40 場」）。
 */
export function appearanceCounts(names: ReadonlyMap<number, readonly string[]>, identity: NameIdentity = playerNameKey): Map<string, number> {
  const out = new Map<string, number>();
  for (const seats of names.values()) {
    const inGame = new Set<string>();
    let repeated = false;
    for (let i = 0; i < 10 && !repeated; i++) {
      if (seatKey(seats[i]) === '') continue;
      const key = identity(seats[i]);
      repeated = inGame.has(key);
      inGame.add(key);
    }
    if (repeated) continue;
    for (const key of inGame) out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

/**
 * games[] 的索引 → 是不是常客局。`names` = 題庫對到的名字（SimBank.names）；沒有名字的局不是常客局。
 * 每個名字的場數 = 網站場數和 appearanceCounts 取大的（見檔頭）。
 * 名字或場數讀不到（`names` 是空的、`careerGames` 是 null）→ null：不篩，照舊出題。
 */
export function regularTables(
  names: ReadonlyMap<number, readonly string[]>,
  careerGames: CareerGames | null,
  minAvg: number = SIM_MIN_AVG_GAMES,
  minNamed: number = SIM_MIN_NAMED_SEATS,
): Set<number> | null {
  if (!careerGames || names.size === 0) return null;
  // 同一個名字只正規化一次（題庫兩萬個座位、幾百個名字；這一段在開機時一口氣跑完，不讓出）。
  const who = careerGames.identity ?? playerNameKey;
  const ids = new Map<string, string>();
  const identity: NameIdentity = (name) => {
    let id = ids.get(name);
    if (id === undefined) {
      id = who(name);
      ids.set(name, id);
    }
    return id;
  };
  const seen = appearanceCounts(names, identity);
  const memo = new Map<string, number>();
  const games: CareerGames = (name) => {
    let n = memo.get(name);
    if (n === undefined) {
      n = Math.max(careerGames(name), seen.get(identity(name)) ?? 0);
      memo.set(name, n);
    }
    return n;
  };
  games.identity = identity;
  const out = new Set<number>();
  for (const [gi, seats] of names) if (isRegularTable(seats, games, minAvg, minNamed)) out.add(gi);
  return out;
}

/** 這份題庫實際用的常客局門檻（SimBank.regularRule）：回覆要講的數字照這個，不寫死。 */
export interface RegularRule {
  /** 10 人平均生涯場數要大於這個數。 */
  minAvg: number;
  /** 至少幾個座位有名字。 */
  minNamed: number;
}

export const DEFAULT_REGULAR_RULE: RegularRule = { minAvg: SIM_MIN_AVG_GAMES, minNamed: SIM_MIN_NAMED_SEATS };

/** 隨機選題能不能出這一局：沒有篩選（regulars 是 null／沒給）就都可以。 */
export function canPickGame(bank: { regulars?: ReadonlySet<number> | null }, gi: number): boolean {
  return !bank.regulars || bank.regulars.has(gi);
}
