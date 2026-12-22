/**
 * 珍珠同步 — 貓腳印 LINE 群組 ↔ 私人試算表（＋選填的 Discord 頻道）（2026-12-17）。
 *
 * LINE → 試算表：每則訊息（文字原文；貼圖、圖片等寫類型）即時排進 PearlSheetLog。
 * LINE → Discord（選填）：PEARL_DISCORD_WEBHOOK_URL，或珍珠 Discord bot 直接發。
 * Discord → LINE（選填）：PEARL_DISCORD_BOT_TOKEN；貓腳印伺服器每個公開頻道裡真人的訊息都推到群組
 * （#chat-chat 以外的頻道前面加「[#頻道]」），也寫進試算表。私人頻道不推也不寫。
 * LINE → Discord 只進 #chat-chat。
 *
 * 只收 PEARL_LINE_GROUP_ID 這個群組；別的群組、私訊、加好友一律略過。
 * 例外：一對一的語音和文字交給語音掛勾（voice.ts，只處理站長本人的）。
 * 不在群組裡回話（沒有指令）。紀錄和狀態頁只有數字，絕不印內容、名字或 id。
 */
import { createHmac, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import type { RequestWithRawBody } from '../../middleware/rawBody';
import type { PearlConfig } from './config';
import type { PearlLogRow, PearlSheetLog } from './sheetLog';

const LINE_API = 'https://api.line.me';
const LINE_DATA_API = 'https://api-data.line.me';
const REQUEST_TIMEOUT_MS = 8_000;
/** 名字查過一次留多久。 */
export const PEARL_PROFILE_TTL_MS = 6 * 3600_000;
/** 記住多少個已處理的事件 id（LINE 重送時不重複寫）。 */
const SEEN_MAX = 2_000;
/** Discord 一則最多 2000 字；LINE 文字一則最多 5000 字、一次推最多 5 則。 */
export const DISCORD_MAX = 2_000;
export const LINE_TEXT_MAX = 5_000;
/** LINE → Discord 的圖片最大多大才轉（Discord 一般上限 10 MB）。 */
const DISCORD_FILE_MAX = 10 * 1024 * 1024;

export interface PearlStats {
  deliveries: number;
  badSignature: number;
  events: number;
  messages: number;
  duplicates: number;
  otherSource: number;
  lastEventAt: number | null;
  discord: {
    lineToDiscord: number;
    lineToDiscordFailures: number;
    discordToLine: number;
    discordToLineFailures: number;
    /** Discord → LINE 時改用本人 LINE 大頭照的則數。 */
    lineAvatar?: number;
  };
}

interface LineEvent {
  type?: string;
  webhookEventId?: string;
  replyToken?: string;
  timestamp?: number;
  source?: { type?: string; groupId?: string; userId?: string };
  message?: {
    id?: string;
    type?: string;
    text?: string;
    fileName?: string;
    title?: string;
    address?: string;
    packageId?: string;
    stickerId?: string;
  };
  unsend?: { messageId?: string };
}

const KIND_LABEL: Record<string, string> = {
  text: '文字',
  sticker: '貼圖',
  image: '圖片',
  video: '影片',
  audio: '語音',
  file: '檔案',
  location: '位置',
};

/** 試算表「內容」欄：文字原文；其他類型寫看得懂的佔位。 */
export function lineMessageContent(m: NonNullable<LineEvent['message']>): string {
  switch (m.type) {
    case 'text':
      return m.text ?? '';
    case 'sticker':
      return '[貼圖]';
    case 'image':
      return '[圖片]';
    case 'video':
      return '[影片]';
    case 'audio':
      return '[語音]';
    case 'file':
      return `[檔案] ${m.fileName ?? ''}`.trim();
    case 'location':
      return `[位置] ${[m.title, m.address].filter(Boolean).join(' ')}`.trim();
    default:
      return `[${m.type ?? '未知'}]`;
  }
}

/** 照長度切（盡量在換行切）。 */
export function splitText(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest.length > 0 || out.length === 0) out.push(rest);
  return out;
}

/** 只收 https 網址；其他（空、http、怪東西）→ 空字串。 */
export function httpsUrl(v: unknown): string {
  return typeof v === 'string' && /^https:\/\/\S+$/i.test(v) && v.length <= 2000 ? v : '';
}

/**
 * LINE 訊息的 sender（顯示名字＋大頭照）。名字最多 20 字、不能含「LINE」；
 * 大頭照要 https。大頭照沒有就整個不帶。
 */
export function lineSender(name: string, iconUrl: string | null | undefined): { name?: string; iconUrl: string } | null {
  const icon = httpsUrl(iconUrl);
  if (!icon) return null;
  const n = Array.from((name || '').replace(/line/gi, '').trim()).slice(0, 20).join('');
  return n ? { name: n, iconUrl: icon } : { iconUrl: icon };
}

export function verifyLineSignature(rawBody: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature || !secret) return false;
  const want = createHmac('sha256', secret).update(rawBody).digest();
  let got: Buffer;
  try {
    got = Buffer.from(signature, 'base64');
  } catch {
    return false;
  }
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Discord → LINE 用的一則訊息（從 discord.js 的 Message 抽出來，測試好餵）。 */
export interface DiscordIncoming {
  id: string;
  channelId: string;
  /** 訊息所在的伺服器（私訊是 null）。 */
  guildId: string | null;
  /** 頻道名稱（討論串就是討論串名稱）。 */
  channelName: string;
  /** 伺服器裡每個人都看不到的頻道（上鎖的私人頻道）。 */
  isPrivate: boolean;
  authorId: string;
  authorName: string;
  /** 發話人大頭照（https，PNG/JPEG）；沒有就不帶。 */
  authorAvatarUrl?: string | null;
  isBot: boolean;
  isWebhook: boolean;
  content: string;
  createdAt: number;
  attachments: Array<{ url: string; name: string; contentType: string | null }>;
}

/** 珍珠 Discord bot 發文（只有 PEARL_DISCORD_BOT_TOKEN 有設、沒設 webhook 時用）。 */
/** 群組文字訊息的掛勾（生活整合：指令、地圖連結）。回傳要回覆的文字；null = 不回。 */
export type PearlLineTextHook = (msg: { text: string; speaker: string; userId: string; messageId: string; at: number }) => Promise<string | null>;

/** 一對一語音的掛勾（voice.ts）。 */
export type PearlDirectAudioHook = (ev: { userId: string; messageId: string; replyToken?: string; at: number }) => Promise<void>;

/** 一對一文字的掛勾（voice.ts，只處理站長本人的）。 */
export type PearlDirectTextHook = (ev: { userId: string; messageId: string; text: string; replyToken?: string; at: number }) => Promise<void>;

export interface PearlDiscordSender {
  isReady(): boolean;
  send(channelId: string, content: string): Promise<void>;
}

export class PearlSync {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly profiles = new Map<string, { name: string; picture: string; at: number }>();
  private readonly seen = new Set<string>();
  private discordSender: PearlDiscordSender | null = null;
  private lineTextHook: PearlLineTextHook | null = null;
  private lineIdForDiscord: ((discordId: string) => Promise<string | null>) | null = null;
  private directAudioHook: PearlDirectAudioHook | null = null;
  private directTextHook: PearlDirectTextHook | null = null;
  /** LINE → Discord 一則一則照順序送。 */
  private discordChain: Promise<void> = Promise.resolve();
  private readonly stats: PearlStats = {
    deliveries: 0,
    badSignature: 0,
    events: 0,
    messages: 0,
    duplicates: 0,
    otherSource: 0,
    lastEventAt: null,
    discord: { lineToDiscord: 0, lineToDiscordFailures: 0, discordToLine: 0, discordToLineFailures: 0, lineAvatar: 0 },
  };

  constructor(
    private readonly cfg: PearlConfig,
    private readonly log: PearlSheetLog,
    opts: { fetchImpl?: typeof fetch; now?: () => number } = {},
  ) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  setDiscordSender(sender: PearlDiscordSender | null): void {
    this.discordSender = sender;
  }

  /** Discord 帳號 → 同一個人的 LINE user id（同步到 LINE 時改用 LINE 的名字和大頭照）。 */
  setLineIdentityLookup(fn: ((discordId: string) => Promise<string | null>) | null): void {
    this.lineIdForDiscord = fn;
  }

  setLineTextHook(hook: PearlLineTextHook | null): void {
    this.lineTextHook = hook;
  }

  setDirectAudioHook(hook: PearlDirectAudioHook | null): void {
    this.directAudioHook = hook;
  }

  setDirectTextHook(hook: PearlDirectTextHook | null): void {
    this.directTextHook = hook;
  }

  /** 語音掛勾要用的 token（不外流到紀錄或狀態）。 */
  get channelAccessToken(): string {
    return this.cfg.channelAccessToken;
  }

  get lineToDiscordEnabled(): boolean {
    return !!this.cfg.discordWebhookUrl || !!this.cfg.discordBotToken;
  }

  private async request(url: string, init: RequestInit): Promise<globalThis.Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private lineHeaders(json = false): Record<string, string> {
    return {
      Authorization: `Bearer ${this.cfg.channelAccessToken}`,
      ...(json ? { 'Content-Type': 'application/json' } : {}),
    };
  }

  /** 這個月 LINE 推播額度：上限（null = 沒上限）和已用；查不到 → null。只用來看狀態，不發任何訊息。 */
  async pushQuota(): Promise<{ limit: number | null; used: number } | null> {
    try {
      const [q, c] = await Promise.all([
        this.request(`${LINE_API}/v2/bot/message/quota`, { method: 'GET', headers: this.lineHeaders() }),
        this.request(`${LINE_API}/v2/bot/message/quota/consumption`, { method: 'GET', headers: this.lineHeaders() }),
      ]);
      if (!q.ok || !c.ok) return null;
      const qj = (await q.json()) as { type?: string; value?: number };
      const cj = (await c.json()) as { totalUsage?: number };
      return { limit: qj.type === 'limited' && typeof qj.value === 'number' ? qj.value : null, used: Number(cj.totalUsage ?? 0) };
    } catch {
      return null;
    }
  }

  /** 群組成員的顯示名稱（快取 6 小時）；查不到 → 空字串。 */
  async displayName(userId: string): Promise<string> {
    return (await this.profile(userId)).name;
  }

  /** 群組成員的顯示名稱和大頭照網址（快取 6 小時）；查不到 → 空字串。 */
  async profile(userId: string): Promise<{ name: string; picture: string }> {
    if (!userId) return { name: '', picture: '' };
    const hit = this.profiles.get(userId);
    const stale = { name: hit?.name ?? '', picture: hit?.picture ?? '' };
    if (hit && this.now() - hit.at < PEARL_PROFILE_TTL_MS) return stale;
    try {
      const r = await this.request(
        `${LINE_API}/v2/bot/group/${encodeURIComponent(this.cfg.groupId)}/member/${encodeURIComponent(userId)}`,
        { method: 'GET', headers: this.lineHeaders() },
      );
      if (!r.ok) return stale;
      const body = (await r.json().catch(() => ({}))) as { displayName?: unknown; pictureUrl?: unknown };
      const name = typeof body.displayName === 'string' ? body.displayName : '';
      const picture = httpsUrl(body.pictureUrl);
      this.profiles.set(userId, { name, picture, at: this.now() });
      return { name, picture };
    } catch {
      return stale;
    }
  }

  private markSeen(id: string | undefined): boolean {
    if (!id) return true;
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > SEEN_MAX) {
      const first = this.seen.values().next().value;
      if (first !== undefined) this.seen.delete(first);
    }
    return true;
  }

  /**
   * POST /webhook/line/pearl。簽章對了先回 200（LINE 不等我們寫完），再處理；
   * 回傳的 promise 在處理完才結束（測試用）。不丟錯。
   */
  async handleWebhook(req: Request, res: Response): Promise<void> {
    const raw = (req as RequestWithRawBody).rawBody;
    if (!raw || !verifyLineSignature(raw, req.header('x-line-signature'), this.cfg.channelSecret)) {
      this.stats.badSignature++;
      res.status(401).json({ error: 'bad signature' });
      return;
    }
    this.stats.deliveries++;
    res.status(200).json({ ok: true });
    const events = (req.body as { events?: unknown })?.events;
    if (!Array.isArray(events)) return;
    for (const ev of events as LineEvent[]) {
      try {
        await this.handleEvent(ev);
      } catch (err) {
        console.error(`[pearl] event failed (${err instanceof Error ? err.name : typeof err})`);
      }
    }
  }

  private async handleEvent(ev: LineEvent): Promise<void> {
    this.stats.events++;
    if (ev.type !== 'message' && ev.type !== 'unsend') return;
    if (ev.type === 'message' && ev.source?.type === 'user' && ev.message?.type === 'audio' && this.directAudioHook) {
      if (!this.markSeen(ev.webhookEventId)) {
        this.stats.duplicates++;
        return;
      }
      await this.directAudioHook({
        userId: ev.source.userId ?? '',
        messageId: ev.message.id ?? '',
        replyToken: ev.replyToken,
        at: typeof ev.timestamp === 'number' ? ev.timestamp : this.now(),
      });
      return;
    }
    if (ev.type === 'message' && ev.source?.type === 'user' && ev.message?.type === 'text' && this.directTextHook) {
      if (!this.markSeen(ev.webhookEventId)) {
        this.stats.duplicates++;
        return;
      }
      await this.directTextHook({
        userId: ev.source.userId ?? '',
        messageId: ev.message.id ?? '',
        text: ev.message.text ?? '',
        replyToken: ev.replyToken,
        at: typeof ev.timestamp === 'number' ? ev.timestamp : this.now(),
      });
      return;
    }
    if (ev.source?.type !== 'group' || ev.source.groupId !== this.cfg.groupId) {
      this.stats.otherSource++;
      return;
    }
    if (!this.markSeen(ev.webhookEventId)) {
      this.stats.duplicates++;
      return;
    }
    const at = typeof ev.timestamp === 'number' ? ev.timestamp : this.now();
    this.stats.lastEventAt = at;
    const userId = ev.source.userId ?? '';
    const { name: speaker, picture } = await this.profile(userId);

    if (ev.type === 'unsend') {
      this.log.append({ at, source: 'LINE', speaker, kind: '收回', text: '', userId, messageId: ev.unsend?.messageId ?? '', channel: 'LINE' });
      return;
    }
    const m = ev.message ?? {};
    this.stats.messages++;
    const row: PearlLogRow = {
      at,
      source: 'LINE',
      speaker,
      kind: KIND_LABEL[m.type ?? ''] ?? (m.type || '未知'),
      text: lineMessageContent(m),
      userId,
      messageId: m.id ?? '',
      channel: 'LINE',
    };
    this.log.append(row);
    if (this.lineToDiscordEnabled) this.forwardToDiscord(row, m.type === 'image' ? m.id : undefined, picture);
    if (m.type === 'text' && m.text && this.lineTextHook) {
      const reply = await this.lineTextHook({ text: m.text, speaker, userId, messageId: m.id ?? '', at }).catch(() => null);
      if (reply) await this.replyLine(ev.replyToken, reply);
    }
  }

  /** 用 reply token 回覆（不算推播額度）；token 沒了或失效就改用推播。 */
  async replyLine(replyToken: string | undefined, text: string): Promise<boolean> {
    const messages = splitText(text, LINE_TEXT_MAX).slice(0, 5).map((t) => ({ type: 'text', text: t }));
    if (replyToken) {
      try {
        const r = await this.request(`${LINE_API}/v2/bot/message/reply`, {
          method: 'POST',
          headers: this.lineHeaders(true),
          body: JSON.stringify({ replyToken, messages }),
        });
        if (r.ok) return true;
        console.error(`[pearl] LINE reply failed (HTTP ${r.status})`);
      } catch (err) {
        console.error(`[pearl] LINE reply failed (${err instanceof Error ? err.name : typeof err})`);
      }
    }
    return (await this.pushToLine(messages)) === 200;
  }

  /** 一對一回覆：先用 reply token，失效就推播給那個人（絕不推到群組）。 */
  async replyDirect(replyToken: string | undefined, userId: string, text: string): Promise<boolean> {
    const messages = splitText(text, LINE_TEXT_MAX).slice(0, 5).map((t) => ({ type: 'text', text: t }));
    if (replyToken) {
      try {
        const r = await this.request(`${LINE_API}/v2/bot/message/reply`, {
          method: 'POST',
          headers: this.lineHeaders(true),
          body: JSON.stringify({ replyToken, messages }),
        });
        if (r.ok) return true;
        console.error(`[pearl] LINE direct reply failed (HTTP ${r.status})`);
      } catch (err) {
        console.error(`[pearl] LINE direct reply failed (${err instanceof Error ? err.name : typeof err})`);
      }
    }
    if (!userId) return false;
    try {
      const r = await this.request(`${LINE_API}/v2/bot/message/push`, {
        method: 'POST',
        headers: this.lineHeaders(true),
        body: JSON.stringify({ to: userId, messages }),
      });
      return r.ok;
    } catch {
      return false;
    }
  }

  /** 推一段文字到群組（摘要用；算推播額度）。 */
  async pushText(text: string): Promise<boolean> {
    const messages = splitText(text, LINE_TEXT_MAX).map((t) => ({ type: 'text', text: t }));
    for (let i = 0; i < messages.length; i += 5) {
      if ((await this.pushToLine(messages.slice(i, i + 5))) !== 200) return false;
    }
    return true;
  }

  // ─── LINE → Discord ────────────────────────────────────────────────────

  private forwardToDiscord(row: PearlLogRow, imageMessageId?: string, avatarUrl = ''): void {
    const run = async (): Promise<void> => {
      const ok = await this.sendToDiscord(row, imageMessageId, avatarUrl);
      if (ok) this.stats.discord.lineToDiscord++;
      else this.stats.discord.lineToDiscordFailures++;
    };
    this.discordChain = this.discordChain.then(run, run).catch(() => {
      this.stats.discord.lineToDiscordFailures++;
    });
  }

  /** 等 LINE → Discord 都送完（測試用）。 */
  drainDiscord(): Promise<void> {
    return this.discordChain;
  }

  private async lineImage(messageId: string): Promise<Buffer | null> {
    try {
      const r = await this.request(`${LINE_DATA_API}/v2/bot/message/${encodeURIComponent(messageId)}/content`, {
        method: 'GET',
        headers: this.lineHeaders(),
      });
      if (!r.ok) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      return buf.length > 0 && buf.length <= DISCORD_FILE_MAX ? buf : null;
    } catch {
      return null;
    }
  }

  private async sendToDiscord(row: PearlLogRow, imageMessageId?: string, avatarUrl = ''): Promise<boolean> {
    const name = (row.speaker || 'LINE').slice(0, 80);
    if (this.cfg.discordWebhookUrl) {
      // webhook 每則自帶名字和大頭照（LINE 的 pictureUrl），Discord 上看得出是誰。
      const who = { username: name, ...(avatarUrl ? { avatar_url: avatarUrl } : {}) };
      const image = imageMessageId ? await this.lineImage(imageMessageId) : null;
      if (image) {
        const form = new FormData();
        form.append('payload_json', JSON.stringify({ ...who, allowed_mentions: { parse: [] } }));
        form.append('files[0]', new Blob([new Uint8Array(image)]), 'line-image.jpg');
        return this.postDiscordWebhook(form);
      }
      for (const part of splitText(row.text || `[${row.kind}]`, DISCORD_MAX)) {
        const ok = await this.postDiscordWebhook(
          JSON.stringify({ ...who, content: part, allowed_mentions: { parse: [] } }),
        );
        if (!ok) return false;
      }
      return true;
    }
    const sender = this.discordSender;
    if (!sender || !sender.isReady()) return false;
    try {
      for (const part of splitText(`**${name}**：${row.text || `[${row.kind}]`}`, DISCORD_MAX)) {
        await sender.send(this.cfg.discordChannelId, part);
      }
      return true;
    } catch {
      return false;
    }
  }

  private async postDiscordWebhook(body: string | FormData): Promise<boolean> {
    try {
      const r = await this.request(this.cfg.discordWebhookUrl, {
        method: 'POST',
        ...(typeof body === 'string' ? { headers: { 'Content-Type': 'application/json' } } : {}),
        body,
      });
      return r.ok;
    } catch {
      return false;
    }
  }

  // ─── Discord → LINE ────────────────────────────────────────────────────

  /** 這則 Discord 訊息要不要同步：貓腳印伺服器的公開頻道（或設定的主頻道）裡真人發的。 */
  acceptsDiscord(msg: Pick<DiscordIncoming, 'channelId' | 'guildId' | 'isPrivate' | 'isBot' | 'isWebhook'>): boolean {
    if (msg.isBot || msg.isWebhook) return false;
    if (msg.channelId === this.cfg.discordChannelId) return true;
    return !!msg.guildId && msg.guildId === this.cfg.discordGuildId && !msg.isPrivate;
  }

  /**
   * 珍珠 Discord bot 收到的頻道訊息。伺服器裡每個公開頻道真人的訊息都推到 LINE
   * （bot、webhook 都略過，免得繞回來）；#chat-chat 以外加頻道名稱。
   */
  async handleDiscordMessage(msg: DiscordIncoming): Promise<void> {
    if (!this.acceptsDiscord(msg)) return;
    const main = msg.channelId === this.cfg.discordChannelId;
    const label = main ? '' : `[#${msg.channelName || '頻道'}] `;
    const images = msg.attachments.filter((a) => /^image\/(jpeg|png)$/i.test(a.contentType ?? '') && /^https:\/\//i.test(a.url));
    const others = msg.attachments.filter((a) => !images.includes(a));
    const textParts = [msg.content, ...others.map((a) => `[檔案] ${a.name}`)].filter((s) => s.trim() !== '');
    const text = textParts.join('\n');
    this.log.append({
      at: msg.createdAt,
      source: 'DC',
      speaker: msg.authorName,
      kind: images.length > 0 && !text ? '圖片' : '文字',
      text: [text, ...images.map(() => '[圖片]')].filter(Boolean).join('\n'),
      userId: msg.authorId,
      messageId: msg.id,
      channel: msg.channelName || msg.channelId,
    });

    // 有大頭照：LINE 每則用 sender 顯示發話人的名字和大頭照，文字不再重複名字。
    // 同一個人有 LINE 帳號（「語音設定」對照）→ 用他 LINE 的名字和大頭照；沒有 → 用 Discord 的。
    // LINE 不收這個 sender（HTTP 400）就退回原本「名字：」的寫法。
    let senderName = msg.authorName;
    let senderIcon = msg.authorAvatarUrl;
    const lineId = this.lineIdForDiscord ? await this.lineIdForDiscord(msg.authorId).catch(() => null) : null;
    if (lineId) {
      const p = await this.profile(lineId);
      if (p.picture) {
        senderIcon = p.picture;
        if (p.name) senderName = p.name;
        this.stats.discord.lineAvatar = (this.stats.discord.lineAvatar ?? 0) + 1;
      }
    }
    const sender = lineSender(senderName, senderIcon);
    const build = (withSender: boolean): unknown[] => {
      const who = withSender ? '' : `${msg.authorName}：`;
      const out: Array<Record<string, unknown>> = [];
      if (text) {
        for (const part of splitText(`${label}${who}${text}`, LINE_TEXT_MAX)) out.push({ type: 'text', text: part });
      } else if (images.length > 0 && (label || who)) {
        out.push({ type: 'text', text: `${label}${who}`.trim() });
      }
      for (const img of images) out.push({ type: 'image', originalContentUrl: img.url, previewImageUrl: img.url });
      return withSender && sender ? out.map((m) => ({ ...m, sender })) : out;
    };
    let useSender = !!sender;
    let messages = build(useSender);
    for (let i = 0; i < messages.length; i += 5) {
      let status = await this.pushToLine(messages.slice(i, i + 5));
      if (status === 400 && useSender && i === 0) {
        useSender = false;
        messages = build(false);
        status = await this.pushToLine(messages.slice(i, i + 5));
      }
      if (status === 200) this.stats.discord.discordToLine++;
      else {
        this.stats.discord.discordToLineFailures++;
        return;
      }
    }
  }

  /** 推到群組；回 HTTP 狀態碼（成功一律 200，連不上 0）。 */
  private async pushToLine(messages: unknown[]): Promise<number> {
    try {
      const r = await this.request(`${LINE_API}/v2/bot/message/push`, {
        method: 'POST',
        headers: this.lineHeaders(true),
        body: JSON.stringify({ to: this.cfg.groupId, messages }),
      });
      if (!r.ok) console.error(`[pearl] LINE push failed (HTTP ${r.status})`);
      return r.ok ? 200 : r.status;
    } catch (err) {
      console.error(`[pearl] LINE push failed (${err instanceof Error ? err.name : typeof err})`);
      return 0;
    }
  }

  snapshot(): PearlStats {
    return { ...this.stats, discord: { ...this.stats.discord } };
  }
}
