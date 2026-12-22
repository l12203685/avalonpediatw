/**
 * 珍珠的私人設定：Discord 伺服器／頻道、共用日曆的 id，家裡兩個成員的代號和名字，指令分類。
 * 全部放同步試算表「語音設定」分頁（A 欄鍵、B 欄值），不放程式碼（這個 repo 是公開的）。
 *
 *   discord_channel_id / discord_guild_id / calendar_id   同名的環境變數有設就以環境變數為準
 *   owner_code / owner_name / owner_aliases               站長：試算表裡的代號、名字、別名（逗號分開）
 *   partner_code / partner_name / partner_aliases         另一位成員
 *   filter_categories                                     指令分類，例：工作：程式、公司；家裡：行程、吃飯
 *
 * 開機後讀一次，讀不到就每分鐘重試。成員還沒讀到之前認不出人：記帳不寫、在家狀態不寫，不會用假名字寫進去。
 */
import { a1Range } from '../digest/sheets';
import type { PearlConfig } from './config';

export const SETTINGS_TAB = '語音設定';
export const SETTINGS_RETRY_MS = 60_000;

export interface PearlMember {
  /** 試算表裡的一個字代號（記帳的消費者、付款者）。 */
  code: string;
  name: string;
  aliases: string[];
}

export interface PearlMembers {
  owner: PearlMember;
  partner: PearlMember;
}

export interface FilterCategory {
  name: string;
  hint: string;
}

const OTHER = '其他';
export const DEFAULT_CATEGORIES: FilterCategory[] = [
  { name: '工作', hint: '程式、公司' },
  { name: '家裡', hint: '行程、吃飯、生活' },
  { name: '財務', hint: '錢、帳' },
];

let members: PearlMembers | null = null;
let categories: FilterCategory[] = DEFAULT_CATEGORIES;

export function pearlMembers(): PearlMembers | null {
  return members;
}

/** 指令分類，最後一定有「其他」。 */
export function filterCategories(): FilterCategory[] {
  return [...categories.filter((c) => c.name !== OTHER), { name: OTHER, hint: '' }];
}

export function setPearlMembers(m: PearlMembers | null): void {
  members = m;
}

export function setFilterCategories(c: FilterCategory[] | null): void {
  categories = c?.length ? c : DEFAULT_CATEGORIES;
}

const s = (x: unknown): string => (typeof x === 'string' ? x : x == null ? '' : String(x)).trim();

function member(map: Map<string, string>, who: 'owner' | 'partner'): PearlMember | null {
  const code = map.get(`${who}_code`) ?? '';
  const name = map.get(`${who}_name`) ?? '';
  if (!code || !name) return null;
  return { code, name, aliases: (map.get(`${who}_aliases`) ?? '').split(/[,，、\s]+/).filter(Boolean) };
}

/** 「工作：程式、公司；家裡：行程」→ 分類清單。 */
export function parseCategories(raw: string): FilterCategory[] {
  return raw
    .split(/[；;\n]+/)
    .map((p) => {
      const [name, ...hint] = p.split(/[：:]/);
      return { name: name.trim(), hint: hint.join('：').trim() };
    })
    .filter((c) => c.name);
}

export interface PearlSettings {
  discordChannelId: string;
  discordGuildId: string;
  calendarId: string;
  members: PearlMembers | null;
  categories: FilterCategory[];
}

export function parseSettings(rows: unknown[][]): PearlSettings {
  const map = new Map(rows.map((r) => [s(r[0]), s(r[1])]));
  const snowflake = (k: string): string => (/^\d{15,21}$/.test(map.get(k) ?? '') ? (map.get(k) as string) : '');
  const cal = map.get('calendar_id') ?? '';
  const owner = member(map, 'owner');
  const partner = member(map, 'partner');
  return {
    discordChannelId: snowflake('discord_channel_id'),
    discordGuildId: snowflake('discord_guild_id'),
    calendarId: /^[^\s@]+@[^\s@]+$/.test(cal) ? cal : '',
    members: owner && partner && owner.code !== partner.code ? { owner, partner } : null,
    categories: parseCategories(map.get('filter_categories') ?? ''),
  };
}

/** 讀一次設定、填進 cfg（環境變數已經給的不動）。讀不到試算表 → false。不丟錯，也不印內容。 */
export async function loadPearlSettings(sheets: { readValues(range: string): Promise<unknown[][]> }, cfg: PearlConfig): Promise<boolean> {
  let v: PearlSettings;
  try {
    v = parseSettings(await sheets.readValues(a1Range(SETTINGS_TAB, 'A1:B50')));
  } catch (err) {
    console.error(`[pearl settings] read failed (${err instanceof Error ? err.name : 'error'})`);
    return false;
  }
  cfg.discordChannelId ||= v.discordChannelId;
  cfg.discordGuildId ||= v.discordGuildId;
  if (!cfg.calendarOff) cfg.calendarId ||= v.calendarId;
  setPearlMembers(v.members);
  setFilterCategories(v.categories);
  const lacking = [!cfg.discordChannelId, !cfg.discordGuildId, !cfg.calendarOff && !cfg.calendarId, !v.members].filter(Boolean).length;
  console.log(`[pearl settings] loaded${lacking ? ` — ${lacking} missing` : ''}`);
  return true;
}
