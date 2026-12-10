/**
 * 模擬瓦 — 隨機出題只挑「常客局」（Edward 2026-12-10：「以後模擬題 只挑該局內玩家平均場數 > 30 場的那幾局
 * 不然可能會挑到路人」）。
 *
 * 一局的平均場數 = 10 個座位的生涯場數加起來除以 10：
 *   - 生涯場數 = 網站戰績的「場數」（analysis_cache.json → players.players[].totalGames，就是現在的生涯總場數，不是那一局開打前的場數）；
 *   - 名字照 /公布 那一套（seatNames.ts：座位更正、拆分、別名都套過），再用 analysis_cache 的 players.aliases 對一次舊寫法；
 *   - 沒寫名字、或對不到網站戰績的座位算 0 場（同網站陣容強度「沒名字的座位當新人」）。
 * 平均 > SIM_MIN_AVG_GAMES（嚴格大於）的局才是常客局。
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

/** 名字 → 生涯場數（對不到 = 0）。 */
export type CareerGames = (name: string) => number;

/** 網站戰績 players 區塊的形狀（analysis_cache.json → players）；只讀這幾欄。 */
export interface CareerGamesSource {
  players?: readonly { name?: unknown; totalGames?: unknown }[] | null;
  /** player_aliases.json 套用後的舊寫法 → 正式名字（generate_cache.py 寫的 players.aliases）。 */
  aliases?: Readonly<Record<string, unknown>> | null;
}

/** 網站戰績 → 名字查場數。名字比對不分大小寫、全半形（playerNameKey）；舊寫法先換成正式名字。沒有任何玩家 → null。 */
export function careerGamesIndex(source: CareerGamesSource | null | undefined): CareerGames | null {
  const games = new Map<string, number>();
  for (const p of source?.players ?? []) {
    const name = typeof p?.name === 'string' ? p.name : '';
    const n = typeof p?.totalGames === 'number' && Number.isFinite(p.totalGames) && p.totalGames > 0 ? p.totalGames : 0;
    const key = playerNameKey(name);
    if (key !== '') games.set(key, Math.max(games.get(key) ?? 0, n));
  }
  if (games.size === 0) return null;
  const aliases = new Map<string, string>();
  for (const [oldName, official] of Object.entries(source?.aliases ?? {})) {
    const from = playerNameKey(oldName);
    const to = typeof official === 'string' ? playerNameKey(official) : '';
    if (from !== '' && to !== '') aliases.set(from, to);
  }
  return (name: string): number => {
    const key = playerNameKey(name);
    if (key === '') return 0;
    const direct = games.get(key);
    if (direct !== undefined) return direct;
    const official = aliases.get(key);
    return official === undefined ? 0 : games.get(official) ?? 0;
  };
}

/** 一局 10 個座位的平均生涯場數（不足 10 個名字的，缺的座位算 0 場）。 */
export function averageCareerGames(names: readonly string[], careerGames: CareerGames): number {
  let total = 0;
  for (let i = 0; i < 10; i++) {
    const name = names[i];
    total += typeof name === 'string' && name.trim() !== '' ? careerGames(name) : 0;
  }
  return total / 10;
}

/** 常客局：平均生涯場數嚴格大於 SIM_MIN_AVG_GAMES。 */
export function isRegularTable(names: readonly string[], careerGames: CareerGames, minAvg: number = SIM_MIN_AVG_GAMES): boolean {
  return averageCareerGames(names, careerGames) > minAvg;
}

/**
 * games[] 的索引 → 是不是常客局。`names` = 題庫對到的名字（SimBank.names）；沒有名字的局不是常客局。
 * 名字或場數讀不到（`names` 是空的、`careerGames` 是 null）→ null：不篩，照舊出題。
 */
export function regularTables(
  names: ReadonlyMap<number, readonly string[]>,
  careerGames: CareerGames | null,
  minAvg: number = SIM_MIN_AVG_GAMES,
): Set<number> | null {
  if (!careerGames || names.size === 0) return null;
  const out = new Set<number>();
  for (const [gi, seats] of names) if (isRegularTable(seats, careerGames, minAvg)) out.add(gi);
  return out;
}

/** 隨機選題能不能出這一局：沒有篩選（regulars 是 null／沒給）就都可以。 */
export function canPickGame(bank: { regulars?: ReadonlySet<number> | null }, gi: number): boolean {
  return !bank.regulars || bank.regulars.has(gi);
}
