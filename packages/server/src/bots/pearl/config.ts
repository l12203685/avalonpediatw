/**
 * 珍珠（貓腳印 LINE 群組）同步 — 設定（2026-12-17）。
 *
 * 阿瓦隆百科以外的第二組、完全獨立的 LINE 頻道：舊的珍珠 bot 住在 edward-listen-bot
 * （桌機 WSL），2026-06 阿瓦隆搬上 Render 後沒人接，從此貓腳印沒有任何同步或紀錄。
 * 這組把貓腳印群組的每則訊息即時寫進站長私人的試算表，並可選擇和 Discord 頻道雙向同步。
 *
 * 啟用條件：下面四個變數都有值（再加上伺服器既有的 GOOGLE_SERVICE_ACCOUNT_JSON）。
 * 少一個 → 整組不啟用：不掛路由、不連 Discord、不動 LINE 的 webhook 設定，
 * 阿瓦隆的同步完全不受影響。
 *
 *   PEARL_LINE_CHANNEL_ACCESS_TOKEN  珍珠 LINE 頻道的 channel access token（機密）
 *   PEARL_LINE_CHANNEL_SECRET        珍珠 LINE 頻道的 channel secret（機密）
 *   PEARL_LINE_GROUP_ID              貓腳印群組 id（C 開頭）；其他群組、私訊一律不收
 *   PEARL_LOG_SHEET_ID               私人試算表 id（要分享給服務帳號、可編輯）
 *
 * 選填：
 *   PEARL_DISCORD_WEBHOOK_URL        LINE → Discord：頻道的 webhook 網址（機密）
 *   PEARL_DISCORD_BOT_TOKEN          Discord → LINE：珍珠 Discord bot 的 token（機密）
 *   PEARL_DISCORD_CHANNEL_ID         LINE 訊息進來的 Discord 頻道，預設貓腳印 #chat-chat
 *   PEARL_DISCORD_GUILD_ID           Discord 伺服器，預設貓腳印；伺服器裡每個公開頻道的訊息都推到 LINE
 *   PEARL_LINE_WEBHOOK_URL           webhook 完整網址；預設 PUBLIC_BASE_URL / RENDER_EXTERNAL_URL + /webhook/line/pearl
 *   PEARL_LINE_WEBHOOK_AUTOSET       預設開；false 只回報不改 LINE 的設定
 *   PEARL_CALENDAR_ID                生活整合讀寫的 Google 日曆，預設「可可 & 狒狒」共用日曆；off 關掉日曆
 *   PEARL_LIFE                       生活整合（待辦、摘要、餐廳清單、指令），預設開；false 關掉
 *   GEMINI_API_KEY                   站長一對一 LINE 語音轉文字（voice.ts）；沒設 → 只存原音
 *   PEARL_STT_MODEL                  語音轉文字模型，預設 gemini-3.5-flash-lite（404 時改用 gemini-3.5-flash）
 */
import { resolvePublicBaseUrl } from '../line/webhookEndpoint';

export const PEARL_WEBHOOK_PATH = '/webhook/line/pearl';

/** 貓腳印的 Discord 頻道（伺服器 1149580307406798928）。不是機密。 */
export const PEARL_DEFAULT_DISCORD_CHANNEL_ID = '1150634815037640734';
/** 貓腳印 Discord 伺服器。不是機密。 */
export const PEARL_DEFAULT_DISCORD_GUILD_ID = '1149580307406798928';

/** 「可可 & 狒狒」共用日曆（要分享給服務帳號、權限「變更活動」）。不是機密。 */
export const PEARL_DEFAULT_CALENDAR_ID = 'envcdvir2pva8386kq0h1sva9k@group.calendar.google.com';

export const PEARL_REQUIRED_ENV = [
  'PEARL_LINE_CHANNEL_ACCESS_TOKEN',
  'PEARL_LINE_CHANNEL_SECRET',
  'PEARL_LINE_GROUP_ID',
  'PEARL_LOG_SHEET_ID',
] as const;

type EnvLike = Record<string, string | undefined>;

export interface PearlConfig {
  enabled: boolean;
  /** 沒設的必填變數名稱（只有名稱，沒有值）。 */
  missing: string[];
  channelAccessToken: string;
  channelSecret: string;
  groupId: string;
  sheetId: string;
  discordWebhookUrl: string;
  discordBotToken: string;
  discordChannelId: string;
  discordGuildId: string;
  webhookUrl: string | null;
  autoset: boolean;
  /** 空字串 = 不接日曆。 */
  calendarId: string;
  life: boolean;
}

function v(env: EnvLike, name: string): string {
  return (env[name] || '').trim();
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** 珍珠 webhook 的完整網址：PEARL_LINE_WEBHOOK_URL，否則本機公開網址 + /webhook/line/pearl；只收 https。 */
export function resolvePearlWebhookUrl(env: EnvLike = process.env): string | null {
  const explicit = v(env, 'PEARL_LINE_WEBHOOK_URL');
  if (explicit) return /^https:\/\//i.test(explicit) ? stripTrailingSlash(explicit) : null;
  const base = (v(env, 'PUBLIC_BASE_URL') || v(env, 'RENDER_EXTERNAL_URL'));
  if (base) return /^https:\/\//i.test(base) ? `${stripTrailingSlash(base)}${PEARL_WEBHOOK_PATH}` : null;
  const fromLine = resolvePublicBaseUrl(env);
  return fromLine ? `${fromLine}${PEARL_WEBHOOK_PATH}` : null;
}

export function readPearlConfig(env: EnvLike = process.env): PearlConfig {
  const missing = PEARL_REQUIRED_ENV.filter((name) => !v(env, name));
  const autosetRaw = v(env, 'PEARL_LINE_WEBHOOK_AUTOSET').toLowerCase();
  return {
    enabled: missing.length === 0,
    missing: [...missing],
    channelAccessToken: v(env, 'PEARL_LINE_CHANNEL_ACCESS_TOKEN'),
    channelSecret: v(env, 'PEARL_LINE_CHANNEL_SECRET'),
    groupId: v(env, 'PEARL_LINE_GROUP_ID'),
    sheetId: v(env, 'PEARL_LOG_SHEET_ID'),
    discordWebhookUrl: v(env, 'PEARL_DISCORD_WEBHOOK_URL'),
    discordBotToken: v(env, 'PEARL_DISCORD_BOT_TOKEN'),
    discordChannelId: v(env, 'PEARL_DISCORD_CHANNEL_ID') || PEARL_DEFAULT_DISCORD_CHANNEL_ID,
    discordGuildId: v(env, 'PEARL_DISCORD_GUILD_ID') || PEARL_DEFAULT_DISCORD_GUILD_ID,
    webhookUrl: resolvePearlWebhookUrl(env),
    autoset: !['false', '0', 'off', 'no'].includes(autosetRaw),
    calendarId: (() => {
      const c = v(env, 'PEARL_CALENDAR_ID');
      if (['false', '0', 'off', 'no'].includes(c.toLowerCase())) return '';
      return c || PEARL_DEFAULT_CALENDAR_ID;
    })(),
    life: !['false', '0', 'off', 'no'].includes(v(env, 'PEARL_LIFE').toLowerCase()),
  };
}
