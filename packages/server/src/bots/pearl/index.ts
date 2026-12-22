/**
 * 珍珠同步（貓腳印 LINE 群組）— 啟動、路由、webhook 網址、狀態（2026-12-17）。
 * 設定見 config.ts；四個必填變數少一個，這裡每個函式都什麼也不做。
 */
import type { Express, Request, Response } from 'express';
import { Client, GatewayIntentBits, Partials, PermissionFlagsBits, type Message } from 'discord.js';
import { createSheetsClient, parseServiceAccountJson, type GoogleSheetsClient, type SheetsClientReason } from '../digest/sheets';
import { GoogleCalendarClient } from './calendar';
import { PearlLife, parseCommand, type PearlLifeStats } from './life';
import {
  reconcileLineWebhookEndpoint,
  recheckIntervalMs,
  retryUntilVerified,
  type EnsureOptions,
  type LineWebhookState,
} from '../line/webhookEndpoint';
import { PEARL_WEBHOOK_PATH, readPearlConfig, type PearlConfig } from './config';
import { PearlSheetLog, type PearlLogStats } from './sheetLog';
import { runDiscordHistoryImport, type HistoryResult } from './history';
import { runAttachmentManifest, type AttachResult } from './attachments';
import { DISCORD_MAX, PearlSync, splitText, type DiscordIncoming, type PearlStats } from './sync';
import { PearlVoice, type PearlVoiceStats } from './voice';
import { PearlReminders, type PearlReminderStats } from './reminders';
import { PearlExtras, type PearlExtrasStats } from './extras';
import { HomeStatusFile } from './homefile';
import { PearlDmOutbox, plainReply, type OutboxStats } from './outbox';
import { PearlDaily, type PearlDailyStats } from './daily';
import { PearlLedger, type PearlLedgerStats } from './ledger';
import { PearlBus, type PearlBusStats } from './bus';
import { loadPearlSettings, SETTINGS_RETRY_MS, setFilterCategories, setPearlMembers } from './settings';

export { PEARL_WEBHOOK_PATH, readPearlConfig } from './config';

/** /api/bots/status 的 pearl 區塊：只有開關、數字、代碼和我們自己的網址，沒有內容、名字或 id。 */
export interface PearlStatus {
  enabled: boolean;
  /** 沒設的必填變數名稱。 */
  missing: string[];
  ready: boolean;
  /** 試算表客戶端建不起來的原因（ok / no-credentials / bad-credentials）。 */
  sheet: SheetsClientReason | null;
  lineToDiscord: boolean;
  discordToLine: { enabled: boolean; ready: boolean; error: string | null };
  webhook: LineWebhookState | null;
  stats: PearlStats | null;
  log: PearlLogStats | null;
  /** 生活整合（待辦、日曆、摘要、餐廳）；null = 沒開。 */
  life: (PearlLifeStats & { calendar: boolean }) | null;
  /** Discord 舊訊息匯入：null = 還沒跑（或沒設 Discord bot）。 */
  history: HistoryResult | { status: 'running'; rowsWritten: 0; pages: 0; channels: 0; error: null } | null;
  /** Discord 附件清單（每 12 小時重掃、更新下載網址）：null = 還沒跑。只有數字。 */
  attachments: (AttachResult & { lastRunAt: string | null }) | { status: 'running' } | null;
  /** 一對一語音和文字指令（站長本人）；只有數字和代碼。 */
  voice: PearlVoiceStats | null;
  /** 到點提醒；只有數字和代碼。 */
  reminders: PearlReminderStats | null;
  /** 購物、取貨、狀態、吃過；只有數字和代碼。 */
  extras: PearlExtrasStats | null;
  /** Discord 私訊結果回覆：未回單數、次數、錯誤代碼（不含內容）。 */
  dmOutbox: OutboxStats | null;
  /** 珍珠照護、天氣、假日；只有數字和代碼。 */
  daily: PearlDailyStats | null;
  /** 記帳、固定支出、旅行、私訊推送；只有數字和代碼（probe = 開機寫入測試結果）。 */
  ledger: PearlLedgerStats | null;
  /** 公車到站；只有數字和代碼。 */
  bus: PearlBusStats | null;
  /** LINE 這個月推播額度（每 6 小時查一次）：limit null = 沒上限。 */
  lineQuota: { limit: number | null; used: number; checkedAt: string } | null;
}

interface PearlRuntime {
  cfg: PearlConfig;
  sync: PearlSync | null;
  log: PearlSheetLog | null;
  sheet: SheetsClientReason | null;
  sheetClient: GoogleSheetsClient | null;
  life: PearlLife | null;
  voice: PearlVoice | null;
  reminders: PearlReminders | null;
  extras: PearlExtras | null;
  dmOutbox: PearlDmOutbox | null;
  daily: PearlDaily | null;
  ledger: PearlLedger | null;
  bus: PearlBus | null;
  lineQuota: PearlStatus['lineQuota'];
  history: PearlStatus['history'];
  attachments: PearlStatus['attachments'];
  webhook: LineWebhookState | null;
  discord: Client | null;
  discordError: string | null;
}

let runtime: PearlRuntime | null = null;

/** 舊訊息匯入失敗後隔多久再跑、最多跑幾次（一次開機內）。 */
const PEARL_HISTORY_RETRY_MS = 5 * 60_000;
const PEARL_HISTORY_MAX_ATTEMPTS = 12;
/** 附件清單多久重掃一次（Discord 下載網址約 24 小時失效）。 */
const PEARL_ATTACH_INTERVAL_MS = 12 * 60 * 60_000;
/** 失敗後隔多久再試一次。 */
const PEARL_ATTACH_RETRY_MS = 15 * 60_000;
let attachTimer: ReturnType<typeof setTimeout> | null = null;

const pearlLogger: NonNullable<EnsureOptions['logger']> = {
  info: (m) => console.log(`[pearl webhook] ${m}`),
  warn: (m) => console.warn(`[pearl webhook] ${m}`),
  error: (m) => console.error(`[pearl webhook] ${m}`),
};

/**
 * 讀設定、建好試算表寫入和處理器。四個必填變數少一個 → 只記下「沒開」，其他什麼都不做。
 * 不丟錯（阿瓦隆的啟動不受影響）。
 */
export function initializePearl(
  env: NodeJS.ProcessEnv = process.env,
  opts: { fetchImpl?: typeof fetch } = {},
): PearlSync | null {
  const cfg = readPearlConfig(env);
  runtime = { cfg, sync: null, log: null, sheet: null, sheetClient: null, life: null, voice: null, reminders: null, extras: null, dmOutbox: null, daily: null, ledger: null, bus: null, lineQuota: null, history: null, attachments: null, webhook: null, discord: null, discordError: null };
  if (!cfg.enabled) {
    if (cfg.missing.length < 4) console.log(`[pearl] off — missing ${cfg.missing.join(', ')}`);
    return null;
  }
  try {
    const { client, reason } = createSheetsClient(cfg.sheetId, env.GOOGLE_SERVICE_ACCOUNT_JSON, opts.fetchImpl);
    runtime.sheet = reason;
    if (!client) {
      console.error(`[pearl] off — sheet client not available (${reason})`);
      return null;
    }
    runtime.sheetClient = client;
    runtime.log = new PearlSheetLog(client);
    runtime.sync = new PearlSync(cfg, runtime.log, { fetchImpl: opts.fetchImpl });
    if (cfg.life) {
      const creds = parseServiceAccountJson(env.GOOGLE_SERVICE_ACCOUNT_JSON);
      const calendar =
        !cfg.calendarOff && creds ? new GoogleCalendarClient({ calendarId: () => cfg.calendarId, credentials: creds, fetchImpl: opts.fetchImpl }) : null;
      const rt = runtime;
      const sync = runtime.sync;
      const broadcast = async (text: string): Promise<void> => {
        await sync.pushText(text);
        const d = rt.discord;
        if (d?.isReady()) {
          const ch = await d.channels.fetch(cfg.discordChannelId).catch(() => null);
          if (ch && ch.isTextBased() && 'send' in ch) {
            for (const part of splitText(text, DISCORD_MAX)) await ch.send({ content: part, allowedMentions: { parse: [] } });
          }
        }
      };
      runtime.reminders = new PearlReminders({
        sheets: client,
        broadcast,
        // 私訊只發給「語音設定」裡的站長（絕不推到群組）。
        sendDirect: async (text) => {
          const owner = await rt.voice?.ownerLineId();
          return owner ? sync.replyDirect(undefined, owner, text) : false;
        },
      });
      runtime.extras = new PearlExtras({
        sheets: client,
        homeFile: creds ? new HomeStatusFile({ sheets: client, credentials: creds, fetchImpl: opts.fetchImpl }) : null,
      });
      runtime.daily = new PearlDaily({ sheets: client, fetchImpl: opts.fetchImpl });
      runtime.ledger = new PearlLedger({
        sync: client,
        ledgerSheets: (id) => createSheetsClient(id, env.GOOGLE_SERVICE_ACCOUNT_JSON, opts.fetchImpl).client,
        sendDirect: async (text) => {
          const owner = await rt.voice?.ownerLineId();
          return owner ? sync.replyDirect(undefined, owner, text) : false;
        },
      });
      runtime.bus = new PearlBus({ sheets: client, fetchImpl: opts.fetchImpl });
      runtime.life = new PearlLife({
        sheets: client,
        calendar,
        reminders: runtime.reminders,
        extras: runtime.extras,
        daily: runtime.daily,
        ledger: runtime.ledger,
        bus: runtime.bus,
        whoIs: async (m) => (await rt.voice?.memberCode(m)) ?? null,
        fetchImpl: opts.fetchImpl,
        broadcast,
        // 群組新增的待辦也寫一份進四季收件匣（兩位成員加的都標「指令」）。群組裡不多發訊息。
        onTodoAdded: (ev) => rt.voice?.handleGroupTodo(ev),
      });
      const life = runtime.life;
      sync.setLineTextHook(async (m) => {
        const msg = { platform: 'LINE' as const, text: m.text, speaker: m.speaker, authorId: m.userId, messageId: m.messageId, at: m.at };
        const reply = (await life.handleMessage(msg)).text;
        // 不是斜線指令的群組訊息：兩位成員的安排類訊息進收件匣當指令（不等、不在群組回話）。
        if (!parseCommand(m.text)) void rt.voice?.handleGroupMessage(msg);
        return reply;
      });
    }
    {
      const sync = runtime.sync;
      runtime.voice = new PearlVoice({
        sheets: client,
        line: {
          channelAccessToken: sync.channelAccessToken,
          displayName: (id) => sync.displayName(id),
          replyDirect: (token, id, text) => sync.replyDirect(token, id, text),
        },
        life: runtime.life,
        geminiKey: (env.GEMINI_API_KEY || '').trim() || undefined,
        model: (env.PEARL_STT_MODEL || '').trim() || undefined,
        fetchImpl: opts.fetchImpl,
      });
      const voice = runtime.voice;
      // Discord 同步到 LINE：同一個人用 LINE 的名字和大頭照（對照放「語音設定」，不放程式碼）。
      sync.setLineIdentityLookup((id) => voice.lineIdForDiscord(id));
      sync.setDirectAudioHook((ev) => voice.handle(ev));
      sync.setDirectTextHook((ev) => voice.handleText(ev));
    }
    console.log(
      `[pearl] on — LINE → sheet${cfg.discordWebhookUrl || cfg.discordBotToken ? ' + Discord' : ''}` +
        `${cfg.discordBotToken ? ', Discord → LINE' : ''}`,
    );
    return runtime.sync;
  } catch (err) {
    console.error(`[pearl] init failed (${err instanceof Error ? err.name : typeof err})`);
    runtime.sync = null;
    return null;
  }
}

export function getPearlSync(): PearlSync | null {
  return runtime?.sync ?? null;
}

/** POST /webhook/line/pearl（沒開就不掛，那個網址就是 404）。 */
export function registerPearlRoutes(app: Express): void {
  const sync = getPearlSync();
  if (!sync) return;
  app.post(PEARL_WEBHOOK_PATH, async (req: Request, res: Response) => {
    await sync.handleWebhook(req, res);
  });
  console.log(`📍 Pearl LINE webhook registered at ${PEARL_WEBHOOK_PATH}`);
}

/** 伺服器裡 @everyone 看不到的頻道（上鎖的私人頻道）。判斷不了就當私人，寧可不推。 */
function isPrivateChannel(m: Message): boolean {
  const guild = m.guild;
  if (!guild) return true;
  const ch = m.channel;
  if (!('permissionsFor' in ch) || typeof ch.permissionsFor !== 'function') return true;
  try {
    const perms = ch.permissionsFor(guild.roles.everyone);
    return !perms?.has(PermissionFlagsBits.ViewChannel);
  } catch {
    return true;
  }
}

/** 發話人在這個伺服器的大頭照（固定 PNG、256px；LINE 只收 PNG/JPEG）。 */
function avatarOf(m: Message): string | null {
  try {
    const opts = { extension: 'png', forceStatic: true, size: 256 } as const;
    return m.member?.displayAvatarURL(opts) ?? m.author.displayAvatarURL(opts);
  } catch {
    return null;
  }
}

function toIncoming(m: Message): DiscordIncoming {
  const ch = m.channel;
  return {
    id: m.id,
    channelId: m.channelId,
    guildId: m.guildId ?? null,
    channelName: 'name' in ch && typeof ch.name === 'string' ? ch.name : '',
    isPrivate: isPrivateChannel(m),
    authorId: m.author.id,
    authorName: m.member?.displayName ?? m.author.globalName ?? m.author.username,
    authorAvatarUrl: avatarOf(m),
    isBot: m.author.bot,
    isWebhook: !!m.webhookId,
    content: m.content ?? '',
    createdAt: m.createdTimestamp,
    attachments: [...m.attachments.values()].map((a) => ({ url: a.url, name: a.name ?? '', contentType: a.contentType ?? null })),
  };
}

/** 珍珠 Discord bot（PEARL_DISCORD_BOT_TOKEN 有設才連）。和阿瓦隆的 Discord bot 是兩個不同的連線。 */
export async function startPearlDiscord(): Promise<void> {
  const rt = runtime;
  if (!rt?.sync || !rt.cfg.discordBotToken || rt.discord) return;
  const sync = rt.sync;
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.DirectMessages],
    // 私訊頻道不在快取裡，要 Partials.Channel 才收得到私訊。
    partials: [Partials.Channel],
  });
  client.on('messageCreate', (m) => {
    if (m.author.bot || m.webhookId) return;
    // 私訊：獨立處理，只收站長本人；不進 LINE 同步、訊息紀錄、摘要。
    if (m.guildId === null) {
      void handlePearlDm(m);
      return;
    }
    if (m.channelId !== rt.cfg.discordChannelId && m.guildId !== rt.cfg.discordGuildId) return;
    const incoming = toIncoming(m);
    void sync.handleDiscordMessage(incoming).catch(() => undefined);
    const life = rt.life;
    if (life && sync.acceptsDiscord(incoming) && incoming.content && !parseCommand(incoming.content)) {
      void rt.voice?.handleGroupMessage({
        platform: 'DC',
        text: incoming.content,
        speaker: incoming.authorName,
        authorId: incoming.authorId,
        messageId: incoming.id,
        at: incoming.createdAt,
      });
    }
    if (life && sync.acceptsDiscord(incoming) && incoming.content) {
      void life
        .handleMessage({ platform: 'DC', text: incoming.content, speaker: incoming.authorName, authorId: incoming.authorId, messageId: incoming.id, at: incoming.createdAt })
        .then(async (r) => {
          if (r.react) await m.react(r.react).catch(() => undefined);
          if (r.text) {
            for (const part of splitText(r.text, DISCORD_MAX)) await m.reply({ content: part, allowedMentions: { parse: [] } });
          }
        })
        .catch(() => undefined);
    }
  });
  client.on('error', (err) => {
    rt.discordError = err.name;
    console.error(`[pearl] Discord client error (${err.name})`);
  });
  sync.setDiscordSender({
    isReady: () => client.isReady(),
    send: async (channelId, content) => {
      const ch = await client.channels.fetch(channelId);
      if (!ch || !ch.isTextBased() || !('send' in ch)) throw new Error('not a text channel');
      await ch.send({ content, allowedMentions: { parse: [] } });
    },
  });
  rt.discord = client;
  try {
    await client.login(rt.cfg.discordBotToken);
    rt.discordError = null;
    console.log('[pearl] Discord bot connected');
    void catchUpPearlDms(client);
    startPearlDmOutbox(client);
    void startPearlHistoryImport().finally(() => void startPearlAttachmentManifest());
  } catch (err) {
    rt.discordError = err instanceof Error ? err.name : 'login-failed';
    console.error(`[pearl] Discord login failed (${rt.discordError})`);
  }
}

/** Discord 私訊的結果回覆：有未回單才每分鐘問 Apps Script，有結果就私訊站長。 */
function startPearlDmOutbox(client: Client): void {
  const rt = runtime;
  const voice = rt?.voice;
  if (!rt?.sheetClient || !voice || rt.dmOutbox) return;
  let iconBase = '';
  try {
    iconBase = rt.cfg.webhookUrl ? new URL(rt.cfg.webhookUrl).origin : '';
  } catch {
    iconBase = '';
  }
  const outbox = new PearlDmOutbox({
    sheets: rt.sheetClient,
    iconBase,
    send: async (msg) => {
      const owner = await voice.ownerDiscordId();
      if (!owner || !client.isReady()) return false;
      const dm = await (await client.users.fetch(owner)).createDM();
      try {
        await dm.send({ content: msg.content, embeds: msg.embeds, allowedMentions: { parse: [] } });
      } catch {
        // embed 送不出去：退回純文字（標頭仍在）。
        await dm.send({ content: plainReply(msg), allowedMentions: { parse: [] } });
      }
      return true;
    },
  });
  rt.dmOutbox = outbox;
  voice.setDmSavedHook(() => outbox.notify());
  setInterval(() => void outbox.tick(), 60_000).unref();
}

/** 一則 Discord 私訊交給 voice（只認站長本人），結果回同一個私訊。不丟錯。 */
async function handlePearlDm(m: Message): Promise<void> {
  const voice = runtime?.voice;
  if (!voice) return;
  const text = m.content ?? '';
  await voice
    .handleDiscordDm({ authorId: m.author.id, messageId: m.id, text, at: m.createdTimestamp }, async (reply) => {
      const ch = m.channel;
      if (!('send' in ch)) return;
      for (const part of splitText(reply, DISCORD_MAX)) await ch.send({ content: part, allowedMentions: { parse: [] } });
    })
    .catch(() => undefined);
}

/** 連上線時補收：站長私訊頻道裡比上次處理過的新的訊息（Discord 不會重送斷線期間的訊息）。不丟錯。 */
async function catchUpPearlDms(client: Client): Promise<void> {
  try {
    const voice = runtime?.voice;
    if (!voice) return;
    const owner = await voice.ownerDiscordId();
    if (!owner) return;
    const seen = await voice.dmIdsSeen();
    if (!seen || seen.size === 0) return; // 還沒處理過任何私訊：不回頭補舊的
    const newer = (a: string, b: string): boolean => (a.length !== b.length ? a.length > b.length : a > b);
    const last = [...seen].reduce((a, b) => (newer(b, a) ? b : a));
    const dm = await (await client.users.fetch(owner)).createDM();
    const msgs = await dm.messages.fetch({ after: last, limit: 50 });
    const fresh = [...msgs.values()].filter((m) => m.author.id === owner).sort((a, b) => (newer(a.id, b.id) ? 1 : -1));
    for (const m of fresh) await handlePearlDm(m);
  } catch (err) {
    console.error(`[pearl] Discord DM catch-up failed (${err instanceof Error ? err.name : 'error'})`);
  }
}

/** Discord 舊訊息一次匯入（已完成就跳過；一次只跑一個）。不丟錯。 */
export async function startPearlHistoryImport(opts: { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}): Promise<void> {
  const rt = runtime;
  if (!rt?.sheetClient || !rt.cfg.discordBotToken || rt.history?.status === 'running') return;
  rt.history = { status: 'running', rowsWritten: 0, pages: 0, channels: 0, error: null };
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref?.()));
  // 中途失敗（逾時、暫時連不上）就隔幾分鐘從記下的地方接著跑，不用等下次開機。
  for (let attempt = 1; ; attempt++) {
    const r = await runDiscordHistoryImport({
      sheets: rt.sheetClient,
      botToken: rt.cfg.discordBotToken,
      guildId: rt.cfg.discordGuildId,
      mainChannelId: rt.cfg.discordChannelId,
      fetchImpl: opts.fetchImpl,
      sleep: opts.sleep,
    });
    rt.history = r;
    const permanent = r.error === 'discord 401' || r.error === 'discord 403';
    if (r.status !== 'failed' || permanent || attempt >= PEARL_HISTORY_MAX_ATTEMPTS) return;
    await sleep(PEARL_HISTORY_RETRY_MS);
  }
}

/** 附件清單掃一次，再排下一次（成功 12 小時後、失敗 15 分鐘後）。一次只跑一個。不丟錯。 */
export async function startPearlAttachmentManifest(opts: { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void>; schedule?: boolean } = {}): Promise<void> {
  const rt = runtime;
  if (!rt?.sheetClient || !rt.cfg.discordBotToken || rt.attachments?.status === 'running') return;
  rt.attachments = { status: 'running' };
  const r = await runAttachmentManifest({
    sheets: rt.sheetClient,
    botToken: rt.cfg.discordBotToken,
    guildId: rt.cfg.discordGuildId,
    mainChannelId: rt.cfg.discordChannelId,
    fetchImpl: opts.fetchImpl,
    sleep: opts.sleep,
  });
  rt.attachments = { ...r, lastRunAt: new Date().toISOString() };
  if (opts.schedule === false) return;
  const permanent = r.error === 'discord 401';
  if (permanent) return;
  if (attachTimer) clearTimeout(attachTimer);
  attachTimer = setTimeout(() => void startPearlAttachmentManifest(), r.status === 'done' ? PEARL_ATTACH_INTERVAL_MS : PEARL_ATTACH_RETRY_MS);
  attachTimer.unref?.();
}

/** 對齊 LINE 上珍珠頻道登記的 webhook 網址（自己的狀態，不動阿瓦隆的）。不丟錯。 */
export async function syncPearlWebhook(opts: { test?: boolean; fetchImpl?: typeof fetch; apiBase?: string } = {}): Promise<LineWebhookState | null> {
  const rt = runtime;
  if (!rt?.sync) return null;
  const state = await reconcileLineWebhookEndpoint({
    token: rt.cfg.channelAccessToken,
    expected: rt.cfg.webhookUrl,
    autoset: rt.cfg.autoset,
    test: opts.test ?? true,
    fetchImpl: opts.fetchImpl,
    apiBase: opts.apiBase,
    logger: pearlLogger,
  });
  rt.webhook = state;
  console.log(
    `[pearl webhook] action=${state.action} active=${state.active ?? '?'} verified=${state.verified ?? '?'}` +
      (state.lastError ? ` error=${state.lastError}` : ''),
  );
  return state;
}

/** 開機後（埠已經開了）對齊一次＋之後跟阿瓦隆同樣的間隔重查；連上珍珠 Discord bot。沒開就什麼也不做。 */
export function startPearlAfterListen(): void {
  const rt = runtime;
  if (!getPearlSync() || !rt?.sheetClient) return;
  const sheets = rt.sheetClient;
  void (async (): Promise<void> => {
    // 私人設定（id、成員）在試算表；讀到才連 Discord、跑排程。
    while (!(await loadPearlSettings(sheets, rt.cfg))) await new Promise((res) => setTimeout(res, SETTINGS_RETRY_MS).unref());
    startPearlJobs();
  })();
  void retryUntilVerified(() => syncPearlWebhook()).finally(() => {
    const ms = recheckIntervalMs();
    if (ms > 0) setInterval(() => void syncPearlWebhook({ test: false }), ms).unref();
  });
}

function startPearlJobs(): void {
  void startPearlDiscord();
  const life = runtime?.life;
  if (life) {
    // 開機時網路可能還沒穩：連不上（沒有 HTTP 狀態）就每分鐘重試，最多 5 次。
    void (async () => {
      for (let i = 0; i < 5; i++) {
        const r = await life.probeCalendar();
        if (r === 'ok' || r === 'skipped' || !/ -( |$)/.test(r)) return;
        await new Promise((res) => setTimeout(res, 60_000).unref());
      }
    })();
    setInterval(() => void life.tick(), 60_000).unref();
    const ledger = runtime?.ledger;
    if (ledger) setTimeout(() => void ledger.probe(), 90_000).unref();
    const bus = runtime?.bus;
    if (bus) setTimeout(() => void bus.probe(), 120_000).unref();
  }
  const extras = runtime?.extras;
  if (extras) setTimeout(() => void extras.probeHomeFile(), 150_000).unref();
  const rt = runtime;
  const sync = rt?.sync;
  if (rt && sync) {
    const checkQuota = async (): Promise<void> => {
      const q = await sync.pushQuota();
      if (q) rt.lineQuota = { ...q, checkedAt: new Date().toISOString() };
    };
    void checkQuota();
    setInterval(() => void checkQuota(), 6 * 3600_000).unref();
  }
}

/** 關機前把還沒寫進試算表的列寫掉。 */
export async function flushPearl(): Promise<void> {
  try {
    await runtime?.log?.flush();
  } catch {
    /* flush 本身不丟錯 */
  }
}

export function pearlStatus(): PearlStatus {
  const rt = runtime;
  if (!rt) {
    const cfg = readPearlConfig();
    return {
      enabled: cfg.enabled,
      missing: cfg.missing,
      ready: false,
      sheet: null,
      lineToDiscord: false,
      discordToLine: { enabled: false, ready: false, error: null },
      webhook: null,
      stats: null,
      log: null,
      life: null,
      history: null,
      attachments: null,
      voice: null,
      reminders: null,
      extras: null,
      dmOutbox: null,
      daily: null,
      ledger: null,
      bus: null,
      lineQuota: null,
    };
  }
  return {
    enabled: rt.cfg.enabled,
    missing: [...rt.cfg.missing],
    ready: !!rt.sync,
    sheet: rt.sheet,
    lineToDiscord: !!rt.sync?.lineToDiscordEnabled,
    discordToLine: {
      enabled: !!rt.sync && !!rt.cfg.discordBotToken,
      ready: rt.discord?.isReady() ?? false,
      error: rt.discordError,
    },
    webhook: rt.webhook ? { ...rt.webhook } : null,
    stats: rt.sync?.snapshot() ?? null,
    log: rt.log?.snapshot() ?? null,
    life: rt.life ? { ...rt.life.snapshot(), calendar: !!rt.cfg.calendarId } : null,
    history: rt.history ? { ...rt.history } : null,
    attachments: rt.attachments ? { ...rt.attachments } : null,
    voice: rt.voice?.snapshot() ?? null,
    reminders: rt.reminders?.snapshot() ?? null,
    extras: rt.extras?.snapshot() ?? null,
    dmOutbox: rt.dmOutbox?.snapshot() ?? null,
    daily: rt.daily?.snapshot() ?? null,
    ledger: rt.ledger?.snapshot() ?? null,
    bus: rt.bus?.snapshot() ?? null,
    lineQuota: rt.lineQuota ? { ...rt.lineQuota } : null,
  };
}

export function __resetPearlForTests(): void {
  runtime = null;
  setPearlMembers(null);
  setFilterCategories(null);
  if (attachTimer) clearTimeout(attachTimer);
  attachTimer = null;
}
