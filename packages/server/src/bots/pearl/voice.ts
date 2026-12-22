/**
 * 珍珠語音指令 — 站長一對一傳給珍珠 bot 的 LINE 語音（2026-12-18）。
 *
 * 只收「語音設定」分頁裡 owner_line_user_id 那一個人、一對一聊天的語音；
 * 其他人的私訊、群組裡的語音（群組照舊只記一列 [語音]）一律不處理。
 *
 * 一則語音：
 *   1. 從 LINE 下載原始音檔（m4a，不轉檔）。
 *   2. Gemini API 轉成繁體中文逐字稿（GEMINI_API_KEY；沒設 → 照存音檔，逐字稿留空）。
 *   3. 逐字稿當成打字的訊息跑一次生活整合指令（待辦、完成、今天、明天、吃什麼、說明）。
 *   4. 在試算表「語音紀錄」寫一列，帶一次性 nonce。
 *   5. 把音檔、逐字稿和 nonce 送到站長的 Apps Script 網頁應用程式（以站長身分執行）：
 *      它核對 nonce 在「語音紀錄」裡、狀態「待存」、10 分鐘內，才把音檔和 .txt 存進
 *      Drive「四季聲音樣本」，並在「四季收件匣」寫一份收件匣檔給桌機分派。
 *      服務帳號沒有 Drive 空間，存不了檔，所以交給 Apps Script。
 *   6. 一對一回覆：指令結果，或「已存：逐字稿」。
 *
 * 設定放試算表「語音設定」（A 欄鍵、B 欄值），不放程式碼（這個 repo 是公開的）：
 *   owner_line_user_id   站長的 LINE user id（U 開頭）
 *   webapp_url           Apps Script 網頁應用程式網址（https://script.google.com/macros/s/.../exec）
 *
 * 一對一文字（2026-12-19）：站長本人打的字走同一條路（不下載、不轉文字），
 * 試算表那列檔名是 yyyymmdd_HHMMSS.txt，Apps Script 只寫收件匣檔、不存音檔。
 *
 * 指令篩選（2026-12-19）：逐字稿和文字先給 Gemini 判斷有沒有要助理做的事，
 * 抽出指令句（一行一件、標類別），閒聊標「非指令」。結果隨存檔請求送給 Apps Script，
 * 寫進收件匣檔第一行（指令 / 非指令）和「語音紀錄」J 欄；原文全文照存。
 * 篩選失敗或沒設金鑰 → 一律標「指令」，交給收件匣巡檢自己看原文，寧可多看不漏。
 *
 * 群組待辦（2026-12-19）：貓腳印群組（LINE 或 Discord）裡新增的待辦也寫一份進收件匣，
 * 檔名 yyyymmdd_HHMMSS.todo。站長本人和另一位成員（「語音設定」的 owner_line_user_id /
 * owner_discord_user_id，加上 trusted_line_user_ids / trusted_discord_user_ids）加的標「指令」；
 * 其他人加的標「他人待辦」，只列給站長看，不當指令。群組裡不多發訊息（待辦本身的「記下了」照舊）。
 *
 * 群組安排訊息（2026-12-21）：兩位成員在群組裡不是斜線指令的文字，也過一次 Gemini（群組版提示），
 * 是要助理安排、記、提醒、查的事才寫進收件匣（檔名 .msg，第一行「指令」）；閒聊什麼都不寫。
 * 花錢、對外寄送或代發訊息、刪除或其他不可逆的事，收件匣檔註明不論誰提出都先列給站長。
 *
 * 紀錄和狀態頁只有數字和代碼，絕不印逐字稿、id 或網址。
 */
import { createHash, randomBytes } from 'crypto';
import { a1Range, type CellValue } from '../digest/sheets';
import { parseCommand, type LifeMessage, type TodoAddedEvent } from './life';
import { filterCategories, pearlMembers } from './settings';

export const VOICE_CONFIG_TAB = '語音設定';
export const VOICE_LOG_TAB = '語音紀錄';
export const VOICE_LOG_HEADER = ['時間(+08)', '檔名', '訊息ID', 'nonce', '狀態', '逐字稿', '珍珠處理', '音檔連結', '收件匣檔案'];
export const VOICE_PENDING = '待存';

/** 音檔上限：Gemini 一次請求最多約 20 MB，Apps Script 也有上限。LINE 語音一分鐘約 0.5 MB。 */
export const VOICE_MAX_BYTES = 15 * 1024 * 1024;
const LINE_DATA_API = 'https://api-data.line.me';
const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta/models';
export const PEARL_DEFAULT_STT_MODEL = 'gemini-3.5-flash-lite';
/** 預設模型回 404（帳號沒開這個模型）時依序改用的模型。 */
export const PEARL_FALLBACK_STT_MODELS = ['gemini-3.5-flash'];
const DOWNLOAD_TIMEOUT_MS = 15_000;
const STT_TIMEOUT_MS = 45_000;
const WEBAPP_TIMEOUT_MS = 45_000;
const CONFIG_TTL_MS = 5 * 60_000;
const TPE_OFFSET_MS = 8 * 3600_000;

export const STT_PROMPT = [
  '這是一段台灣人用 LINE 錄的語音，多半是講給助理的指令或備忘。',
  '請逐字聽寫成繁體中文（台灣用字），加上標點。',
  '數字、日期、時間一律用阿拉伯數字（例如 12月20號下午3點、3號）。',
  '只輸出逐字稿本身，不要加說明、引號或標題。聽不到人聲就輸出空白。',
].join('\n');

export const FILTER_MAX_COMMANDS = 10;
const FILTER_TIMEOUT_MS = 20_000;

/** 分類說明：「工作（程式、公司）、家裡（…）、其他」。 */
const categoryLine = (): string => filterCategories().map((c) => (c.hint ? `${c.name}（${c.hint}）` : c.name)).join('、');

export function filterPrompt(): string {
  return [
    `你是 ${pearlMembers()?.owner.name ?? '站長'} 的私人助理。下面是他傳給你的一則訊息（語音逐字稿或打字），`,
    '可能是要你去做、去查、去記、去提醒的事，也可能只是閒聊、心情、自言自語或試麥。',
    '請把其中每一件要助理處理的事抽成一句完整、單獨看得懂的指令，照他的原意，不要加料。',
    `每件標一個類別：${categoryLine()}。`,
    '沒有任何要處理的事，就回 is_command false、commands 空陣列。',
    '只輸出 JSON：{"is_command": true 或 false, "commands": [{"category": "上面其中一個類別", "text": "…"}]}',
    '',
    '訊息：',
  ].join('\n');
}

export function groupFilterPrompt(): string {
  const m = pearlMembers();
  const who = m ? `${m.owner.name} 和 ${m.partner.name}` : '兩位成員';
  return [
    `下面是 ${who} 在家庭群組「貓腳印」裡的一則訊息（珍珠是家裡的貓）。群組裡大多是兩人閒聊。`,
    '只有要助理處理的事才算指令：叫助理記下、提醒、排進行程、安排、預約、查資料，或明講要加進待辦或行程的計畫（例如「週六下午帶貓打疫苗」「幫我們找週末餐廳」）。',
    '兩人互相說的話、心情、貼文、感想、問對方的事、已經發生的事，都不算。',
    `每件指令抽成一句完整、單獨看得懂的話，照原意，不要加料。類別：${categoryLine()}。`,
    '沒有任何指令就回 is_command false、commands 空陣列。',
    '只輸出 JSON：{"is_command": true 或 false, "commands": [{"category": "上面其中一個類別", "text": "…"}]}',
    '',
    '訊息：',
  ].join('\n');
}

/** 群組訊息短於這個長度（字）就不篩，省 Gemini 額度（「好」「哈哈」之類）。 */
export const GROUP_MIN_CHARS = 4;

export interface CommandFilter {
  isCommand: boolean;
  commands: Array<{ category: string; text: string }>;
}

/** Gemini 的 JSON 回答 → 篩選結果；看不懂 → null。 */
export function parseFilter(raw: string | null): CommandFilter | null {
  if (!raw) return null;
  const t = raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  let j: unknown;
  try {
    j = JSON.parse(t);
  } catch {
    return null;
  }
  const o = j as { is_command?: unknown; commands?: unknown };
  if (!o || typeof o !== 'object' || typeof o.is_command !== 'boolean') return null;
  const list = Array.isArray(o.commands) ? o.commands : [];
  const commands = list
    .map((c) => {
      const cc = c as { category?: unknown; text?: unknown };
      const text = s(cc?.text).replace(/\s+/g, ' ').trim().slice(0, 300);
      const cat = s(cc?.category).trim();
      return { category: filterCategories().some((x) => x.name === cat) ? cat : '其他', text };
    })
    .filter((c) => c.text)
    .slice(0, FILTER_MAX_COMMANDS);
  return { isCommand: commands.length > 0, commands };
}

/** 收件匣檔用的篩選文字：第一行「指令」或「非指令」，之後一行一件。null（沒篩到）→ 指令＋說明。 */
export function formatFilter(f: CommandFilter | null): string {
  if (!f) return '指令\n（沒有自動篩選，請看原文判斷）';
  if (!f.isCommand) return '非指令';
  return ['指令', ...f.commands.map((c) => `- [${c.category}] ${c.text}`)].join('\n');
}

export interface VoiceSheets {
  listTabs(): Promise<Array<{ title: string }>>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
}

/** 生活整合（只用到 handleMessage）。 */
export interface VoiceLife {
  handleMessage(msg: { platform: 'LINE'; text: string; speaker: string; messageId: string; at: number; direct?: boolean }): Promise<{ text: string | null }>;
}

/** PearlSync 給語音用的三件事。 */
export interface VoiceLine {
  channelAccessToken: string;
  displayName(userId: string): Promise<string>;
  replyDirect(replyToken: string | undefined, userId: string, text: string): Promise<boolean>;
}

export interface DirectAudioEvent {
  userId: string;
  messageId: string;
  replyToken?: string;
  at: number;
}

export interface DirectTextEvent {
  userId: string;
  messageId: string;
  text: string;
  replyToken?: string;
  at: number;
}

/** 站長在 Discord 私訊珍珠 bot 的一則文字。 */
export interface DiscordDmEvent {
  authorId: string;
  messageId: string;
  text: string;
  at: number;
}

/** 私訊在「語音紀錄」的檔名副檔名（試算表那列只放原文雜湊，不放原文）。 */
export const DM_EXT = '.dm';
/** bot 自己做完、不進收件匣的私訊，那一列的狀態。 */
export const DM_DONE = '已處理';

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export interface PearlVoiceStats {
  /** 有沒有設 GEMINI_API_KEY。 */
  stt: boolean;
  received: number;
  /** 不是站長（或還沒設定）的一對一語音，略過。 */
  ignored: number;
  downloadFailures: number;
  transcribed: number;
  sttFailures: number;
  commands: number;
  saved: number;
  saveFailures: number;
  /** 站長的一對一文字。 */
  texts: number;
  /** 群組待辦：寫進收件匣的、其中站長本人加的。 */
  groupTodos: number;
  ownerTodos: number;
  /** 群組安排訊息：篩過的、寫進收件匣當指令的。 */
  groupMessages: number;
  groupInstructions: number;
  /** 篩選過的訊息、其中標「指令」的、篩選失敗的。 */
  filtered: number;
  instructions: number;
  filterFailures: number;
  /** Discord 私訊：收到的、不是站長本人略過的、重複略過的。 */
  dms?: number;
  dmIgnored?: number;
  dmDuplicates?: number;
  lastAt: number | null;
  lastError: string | null;
}

interface VoiceConfig {
  owner: string;
  /** 站長的 Discord user id（純數字）；沒設 → Discord 上站長加的待辦認不出是他。 */
  ownerDiscord: string;
  /** 群組裡和站長一樣算指令的人：LINE / Discord user id。 */
  trustedLine: string[];
  trustedDiscord: string[];
  webappUrl: string;
  /** Discord user id → LINE user id（同一個人；Discord 同步到 LINE 時用 LINE 大頭照）。 */
  dcToLine: Map<string, string>;
}

const s = (x: unknown): string => (typeof x === 'string' ? x : x == null ? '' : String(x));

/** 逗號（或空白、頓號）分開的 id 清單，格式不對的丟掉。 */
function ids(raw: string | undefined, re: RegExp): string[] {
  return (raw ?? '').split(/[\s,，、]+/).filter((x) => re.test(x));
}

/** 「Discord id=LINE id, …」→ 對照表（格式不對的丟掉）。 */
export function discordLineMap(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of (raw ?? '').split(/[\s,，、]+/)) {
    const m = pair.match(/^(\d{15,21})[=:](U[0-9a-f]{32})$/);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}

/** 群組裡這個人的話算不算指令（站長本人或「語音設定」列的人）。 */
function isTrusted(cfg: { owner: string; ownerDiscord: string; trustedLine: string[]; trustedDiscord: string[] }, m: LifeMessage): boolean {
  const id = m.authorId ?? '';
  if (!id) return false;
  if (m.platform === 'LINE') return id === cfg.owner || cfg.trustedLine.includes(id);
  return (!!cfg.ownerDiscord && id === cfg.ownerDiscord) || cfg.trustedDiscord.includes(id);
}

/** yyyymmdd_HHMMSS（台北時間），音檔檔名用。 */
export function voiceStamp(ms: number): string {
  const iso = new Date(ms + TPE_OFFSET_MS).toISOString();
  return `${iso.slice(0, 10).replace(/-/g, '')}_${iso.slice(11, 19).replace(/:/g, '')}`;
}

function taipeiClock(ms: number): string {
  return new Date(ms + TPE_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * 講的指令 → 打字的指令。語音轉出來沒有斜線、會帶標點，所以開頭是指令詞就補成斜線指令。
 * 不是指令就原樣（去掉頭尾空白）回傳。
 */
export function voiceToCommand(transcript: string): string {
  const t = transcript.trim().replace(/^[「『"]+|[」』"]+$/g, '').trim();
  const bare = t.replace(/[。．.！!？?，,、\s]+$/u, '').trim();
  // 「待辦，…」「完成 3、5」這種講的停頓留給下面補成斜線指令；其他已經是指令的照原樣。
  if (parseCommand(bare) && !/^(?:待辦|完成)[，,、\s]/.test(bare)) return bare;
  let m: RegExpMatchArray | null;
  if (/^(?:斜線)?\s*待辦清單$/.test(bare) || /^(?:看|列出|查)(?:一下)?待辦(?:清單)?$/.test(bare)) return '/待辦清單';
  if ((m = bare.match(/^(?:斜線)?\s*(?:新增|加)?(?:一個|一筆)?待辦(?:事項)?[\s，,：:。、]+([\s\S]+)$/))) return `/待辦 ${m[1].trim()}`;
  if ((m = bare.match(/^(?:斜線)?\s*完成[\s，,：:、第]*((?:\d+[\s，,、和跟]*)+)號?$/))) {
    const ids = [...m[1].matchAll(/\d+/g)].map((x) => x[0]);
    if (ids.length) return `/完成 ${ids.join(' ')}`;
  }
  if (/^(?:斜線)?\s*今天(?:的)?(?:行程|有什麼|要做什麼)?$/.test(bare)) return '/今天';
  if (/^(?:斜線)?\s*明天(?:的)?(?:行程|有什麼|要做什麼)?$/.test(bare)) return '/明天';
  if ((m = bare.match(/^(?:斜線)?\s*(?:晚餐|午餐|中午|晚上)?吃什麼[\s，,：:]*([\s\S]*)$/))) return `/吃什麼${m[1].trim() ? ` ${m[1].trim()}` : ''}`;
  if (/^(?:斜線)?\s*(?:說明|指令|有哪些指令)$/.test(bare)) return '/說明';
  return t;
}

/**
 * 一對一才有的寬鬆寫法：開頭就是時間（「18:00 收衣服」「明天早上8點 倒垃圾」「30分鐘後 拿衣服」）
 * 或「…提醒我…」，當成提醒。群組不用這條，免得聊天被抓。
 */
export function directToCommand(text: string): string {
  const t = text.trim();
  if (parseCommand(t)) return t;
  let m: RegExpMatchArray | null;
  // 「明天早上8點提醒我倒垃圾」
  if ((m = t.match(/^([\s\S]{1,30}?)(?:要|記得)?(?:提醒|叫)(?:我們|我)\s*([\s\S]+)$/)) && DIRECT_TIME_START.test(m[1])) {
    return `/提醒 ${m[1].trim()} ${m[2].trim()}`;
  }
  if (DIRECT_TIME_START.test(t) && /\S\s*\S/.test(t)) return `/提醒 ${t}`;
  return t;
}

const DIRECT_TIME_START =
  /^(?:(?:今天|今晚|明天|明早|明晚|後天|大後天|(?:下)?(?:週|周|星期|禮拜)[一二三四五六日天]|\d{1,2}\/\d{1,2}|\d{1,2}月\d{1,2}[日號]?|每天|每日|平日|每(?:個)?(?:週|周|星期|禮拜)[一二三四五六日天]|每(?:個)?月\d{1,2}[號日])\s*)?(?:凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|半夜)?\s*(?:\d{1,2}[:：]\d{2}|\d{1,2}\s*點(?:半|\d{1,2}分?)?|(?:\d+|半)\s*(?:個)?半?\s*(?:分鐘|小時|鐘頭)(?:之)?後)/;

/** bot 自己就能做完、不用交給助理的指令（提醒、清單、記帳、旅行、今天明天、吃什麼、說明）。待辦、行程、完成照舊進收件匣。 */
export function botHandlesFully(text: string): boolean {
  const c = parseCommand(text);
  return !!c && ['remind', 'remindList', 'remindCancel', 'list', 'day', 'eat', 'help', 'extra', 'daily', 'ledger', 'bus'].includes(c.kind);
}

/** bot 做完的事寫進收件匣的篩選結果：非指令（助理不用再動）。 */
const BOT_DONE: CommandFilter = { isCommand: false, commands: [] };

/** Gemini 回應裡的文字；沒有 → null。 */
export function geminiText(body: unknown): string | null {
  const cands = (body as { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }> })?.candidates;
  if (!Array.isArray(cands) || !cands.length) return null;
  const parts = cands[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const text = parts.map((p) => s(p?.text)).join('').trim();
  return text;
}

/** 回給站長的一句確認。 */
export function filterReply(f: CommandFilter | null): string {
  if (!f) return '收到，已放進收件匣。';
  if (!f.isCommand) return '收到，當閒聊存檔，不交辦。';
  return `收到，${f.commands.length} 件指令已交辦。`;
}

/** Discord 私訊專用：沒當成指令時講清楚，免得以為 bot 壞了。 */
export const DM_NOT_COMMAND = '這則我沒當成指令，要我做事就直接說要做什麼。';
export function dmFilterReply(f: CommandFilter | null): string {
  if (f && !f.isCommand) return DM_NOT_COMMAND;
  return filterReply(f);
}

export class PearlVoice {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private cfg: { value: VoiceConfig | null; at: number } | null = null;
  private tabReady: Promise<void> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private lastSttQuota = false;
  private readonly stats: PearlVoiceStats;
  private dmSavedHook: (() => void) | null = null;

  constructor(
    private readonly opts: {
      sheets: VoiceSheets;
      line: VoiceLine;
      life: VoiceLife | null;
      geminiKey?: string;
      model?: string;
      fetchImpl?: typeof fetch;
      now?: () => number;
    },
  ) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
    this.stats = {
      stt: !!opts.geminiKey,
      received: 0,
      ignored: 0,
      downloadFailures: 0,
      transcribed: 0,
      sttFailures: 0,
      commands: 0,
      saved: 0,
      saveFailures: 0,
      texts: 0,
      groupTodos: 0,
      ownerTodos: 0,
      groupMessages: 0,
      groupInstructions: 0,
      filtered: 0,
      instructions: 0,
      filterFailures: 0,
      dms: 0,
      dmIgnored: 0,
      dmDuplicates: 0,
      lastAt: null,
      lastError: null,
    };
  }

  snapshot(): PearlVoiceStats {
    return { ...this.stats };
  }

  private async timed(url: string, init: RequestInit, ms: number): Promise<globalThis.Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  /** 「語音設定」分頁（快取 5 分鐘；讀不到 → 沿用上次的，沒有上次 → null）。 */
  private async config(): Promise<VoiceConfig | null> {
    if (this.cfg && this.now() - this.cfg.at < CONFIG_TTL_MS) return this.cfg.value;
    try {
      const rows = await this.opts.sheets.readValues(a1Range(VOICE_CONFIG_TAB, 'A1:B50'));
      const map = new Map(rows.map((r) => [s(r[0]).trim(), s(r[1]).trim()]));
      const owner = map.get('owner_line_user_id') ?? '';
      const url = map.get('webapp_url') ?? '';
      const dc = map.get('owner_discord_user_id') ?? '';
      const value = /^U[0-9a-f]{32}$/.test(owner)
        ? {
            owner,
            ownerDiscord: /^\d{15,21}$/.test(dc) ? dc : '',
            trustedLine: ids(map.get('trusted_line_user_ids'), /^U[0-9a-f]{32}$/),
            trustedDiscord: ids(map.get('trusted_discord_user_ids'), /^\d{15,21}$/),
            webappUrl: /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url) ? url : '',
            dcToLine: discordLineMap(map.get('discord_line_map')),
          }
        : null;
      this.cfg = { value, at: this.now() };
      return value;
    } catch {
      return this.cfg?.value ?? null;
    }
  }

  private ensureTab(): Promise<void> {
    this.tabReady ??= (async (): Promise<void> => {
      const tabs = (await this.opts.sheets.listTabs()).map((t) => t.title);
      if (tabs.includes(VOICE_LOG_TAB)) return;
      await this.opts.sheets.addTab(VOICE_LOG_TAB, { frozenRows: 1, columns: VOICE_LOG_HEADER.length });
      await this.opts.sheets.updateValues(
        a1Range(VOICE_LOG_TAB, `A1:${String.fromCharCode(64 + VOICE_LOG_HEADER.length)}1`),
        [VOICE_LOG_HEADER],
      );
    })().catch((err: unknown) => {
      this.tabReady = null;
      throw err;
    });
    return this.tabReady;
  }

  private async download(messageId: string, token: string): Promise<Buffer | null> {
    try {
      const r = await this.timed(
        `${LINE_DATA_API}/v2/bot/message/${encodeURIComponent(messageId)}/content`,
        { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
        DOWNLOAD_TIMEOUT_MS,
      );
      if (!r.ok) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      return buf.length > 0 && buf.length <= VOICE_MAX_BYTES ? buf : null;
    } catch {
      return null;
    }
  }

  /** 逐字稿；沒設金鑰或失敗 → null（失敗會記代碼）。 */
  async transcribe(audio: Buffer): Promise<string | null> {
    this.lastSttQuota = false;
    const key = this.opts.geminiKey;
    if (!key) return null;
    const models = [...new Set([this.opts.model || PEARL_DEFAULT_STT_MODEL, PEARL_DEFAULT_STT_MODEL, ...PEARL_FALLBACK_STT_MODELS])];
    const data = audio.toString('base64');
    let last = 'stt-http-400';
    for (const model of models) {
      // LINE 語音是 m4a（AAC 裝在 MP4 裡）；audio/mp4 不收的話改報 audio/aac 再試一次。
      for (const mime of ['audio/mp4', 'audio/aac']) {
        let r: globalThis.Response;
        try {
          r = await this.timed(
            `${GEMINI_API}/${encodeURIComponent(model)}:generateContent`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
              body: JSON.stringify({
                contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mime, data } }, { text: STT_PROMPT }] }],
                generationConfig: { temperature: 0 },
              }),
            },
            STT_TIMEOUT_MS,
          );
        } catch (err) {
          this.stats.lastError = `stt-${err instanceof Error ? err.name : 'error'}`;
          return null;
        }
        if (r.status === 400 && mime === 'audio/mp4') continue;
        // 404：這個帳號沒有這個模型，換下一個模型。
        if (r.status === 404) {
          last = 'stt-http-404';
          break;
        }
        if (!r.ok) {
          this.stats.lastError = `stt-http-${r.status}`;
          // 402：預付額度用完；429：超過免費額度。都是帳號那邊的事，回覆時說「暫停」而不是「失敗」。
          this.lastSttQuota = r.status === 402 || r.status === 429;
          return null;
        }
        const text = geminiText(await r.json().catch(() => null));
        if (text === null) {
          this.stats.lastError = 'stt-empty';
          return null;
        }
        return text;
      }
    }
    this.stats.lastError = last;
    return null;
  }

  /** 指令篩選；沒設金鑰或失敗 → null（失敗會記代碼）。 */
  async classify(text: string, prompt: string = filterPrompt()): Promise<CommandFilter | null> {
    const key = this.opts.geminiKey;
    if (!key || !text.trim()) return null;
    const models = [...new Set([this.opts.model || PEARL_DEFAULT_STT_MODEL, PEARL_DEFAULT_STT_MODEL, ...PEARL_FALLBACK_STT_MODELS])];
    for (const model of models) {
      let r: globalThis.Response;
      try {
        r = await this.timed(
          `${GEMINI_API}/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: `${prompt}\n${text}` }] }],
              generationConfig: { temperature: 0, responseMimeType: 'application/json' },
            }),
          },
          FILTER_TIMEOUT_MS,
        );
      } catch (err) {
        this.stats.lastError = `filter-${err instanceof Error ? err.name : 'error'}`;
        return null;
      }
      if (r.status === 404) continue;
      if (!r.ok) {
        this.stats.lastError = `filter-http-${r.status}`;
        return null;
      }
      const f = parseFilter(geminiText(await r.json().catch(() => null)));
      if (!f) this.stats.lastError = 'filter-bad-json';
      return f;
    }
    this.stats.lastError = 'filter-http-404';
    return null;
  }

  private async runFilter(text: string): Promise<CommandFilter | null> {
    const f = await this.classify(text);
    this.stats.filtered++;
    if (!f) this.stats.filterFailures++;
    if (!f || f.isCommand) this.stats.instructions++;
    return f;
  }

  /** 送 Apps Script 存檔；回傳音檔連結（文字 → 空字串；失敗 → null）。 */
  private async saveToDrive(
    url: string,
    payload: {
      nonce: string;
      stamp: string;
      at: number;
      transcript: string;
      handled: string;
      filter: string;
      audio: Buffer | null;
      kind?: 'text' | 'todo' | 'group' | 'dm';
    },
  ): Promise<string | null> {
    try {
      const r = await this.timed(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nonce: payload.nonce,
            stamp: payload.stamp,
            at: payload.at,
            transcript: payload.transcript,
            handled: payload.handled,
            filter: payload.filter,
            ...(payload.audio
              ? { kind: 'audio', mimeType: 'audio/x-m4a', audio: payload.audio.toString('base64') }
              : { kind: payload.kind ?? 'text' }),
          }),
          redirect: 'follow',
        },
        WEBAPP_TIMEOUT_MS,
      );
      const body = (await r.json().catch(() => null)) as { ok?: unknown; audioUrl?: unknown; error?: unknown } | null;
      if (!r.ok || body?.ok !== true) {
        this.stats.lastError = `save-${r.ok ? s(body?.error).slice(0, 40) || 'bad-response' : `http-${r.status}`}`;
        return null;
      }
      return s(body.audioUrl) || '';
    } catch (err) {
      this.stats.lastError = `save-${err instanceof Error ? err.name : 'error'}`;
      return null;
    }
  }

  /** 一則一對一語音。不丟錯；一則一則照順序處理。 */
  handle(ev: DirectAudioEvent): Promise<void> {
    const run = (): Promise<void> => this.process(ev).catch((err: unknown) => {
      this.stats.lastError = `voice-${err instanceof Error ? err.name : 'error'}`;
    });
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  /** 群組發話人的成員代號（settings.ts）：站長、另一位成員（trusted）；其他、認不出來或設定還沒讀到 → null。 */
  async memberCode(m: { platform: 'LINE' | 'DC'; authorId?: string; direct?: boolean }): Promise<string | null> {
    const mem = pearlMembers();
    if (!mem) return null;
    if (m.direct) return mem.owner.code;
    const cfg = await this.config();
    if (!cfg || !m.authorId) return null;
    const owner = m.platform === 'LINE' ? m.authorId === cfg.owner : !!cfg.ownerDiscord && m.authorId === cfg.ownerDiscord;
    if (owner) return mem.owner.code;
    const trusted = m.platform === 'LINE' ? cfg.trustedLine.includes(m.authorId) : cfg.trustedDiscord.includes(m.authorId);
    return trusted ? mem.partner.code : null;
  }

  /**
   * 這個 Discord 帳號對應的 LINE user id：先看「語音設定」discord_line_map，再看站長本人
   * （owner_discord_user_id ↔ owner_line_user_id），另一位成員只有各一個時也配對。認不出 → null。
   */
  async lineIdForDiscord(discordId: string): Promise<string | null> {
    const cfg = await this.config();
    if (!cfg || !discordId) return null;
    const mapped = cfg.dcToLine.get(discordId);
    if (mapped) return mapped;
    if (cfg.ownerDiscord && discordId === cfg.ownerDiscord) return cfg.owner;
    if (cfg.trustedDiscord.length === 1 && cfg.trustedLine.length === 1 && discordId === cfg.trustedDiscord[0]) return cfg.trustedLine[0];
    return null;
  }

  /** 站長的 LINE user id（私訊提醒用）；沒設 → null。 */
  async ownerLineId(): Promise<string | null> {
    return (await this.config())?.owner ?? null;
  }

  /** 一則一對一文字。不丟錯；和語音排同一條隊。 */
  /**
   * Discord 私訊（2026-12-22）：只收站長本人（owner_discord_user_id）。bot 自己做得完的指令直接回；
   * 其他的進四季收件匣（kind=dm），試算表那列只放原文的 SHA-256，Apps Script 收到原文重算相符才寫檔。
   * 不丟錯；和語音排同一條隊。
   */
  /** 私訊存進收件匣後叫一聲（結果回覆那段要重讀未回單）。 */
  setDmSavedHook(fn: (() => void) | null): void {
    this.dmSavedHook = fn;
  }

  handleDiscordDm(ev: DiscordDmEvent, reply: (text: string) => Promise<void>): Promise<void> {
    const run = (): Promise<void> => this.processDm(ev, reply).catch((err: unknown) => {
      this.stats.lastError = `dm-${err instanceof Error ? err.name : 'error'}`;
    });
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  /** 這個 Discord 帳號是不是站長本人。 */
  async isOwnerDiscord(id: string): Promise<boolean> {
    const cfg = await this.config();
    return !!cfg?.ownerDiscord && id === cfg.ownerDiscord;
  }

  /** 站長的 Discord user id（補收私訊用）；沒設 → null。 */
  async ownerDiscordId(): Promise<string | null> {
    return (await this.config())?.ownerDiscord || null;
  }

  /** 「語音紀錄」裡處理過的私訊 id（補收、去重用）。讀不到 → null。 */
  async dmIdsSeen(): Promise<Set<string> | null> {
    try {
      await this.ensureTab();
      const rows = await this.opts.sheets.readValues(a1Range(VOICE_LOG_TAB, 'B2:C'));
      return new Set(rows.filter((r) => s(r[0]).endsWith(DM_EXT)).map((r) => s(r[1])).filter(Boolean));
    } catch {
      return null;
    }
  }

  private async processDm(ev: DiscordDmEvent, reply: (text: string) => Promise<void>): Promise<void> {
    this.stats.dms = (this.stats.dms ?? 0) + 1;
    const cfg = await this.config();
    const text = (ev.text || '').trim();
    if (!cfg || !cfg.ownerDiscord || ev.authorId !== cfg.ownerDiscord || !ev.messageId || !text) {
      this.stats.dmIgnored = (this.stats.dmIgnored ?? 0) + 1;
      return;
    }
    const seen = await this.dmIdsSeen();
    if (seen?.has(ev.messageId)) {
      this.stats.dmDuplicates = (this.stats.dmDuplicates ?? 0) + 1;
      return;
    }
    this.stats.lastAt = ev.at;
    const cmdText = directToCommand(text);
    const handled = await this.runLife(cfg.owner, ev.messageId, cmdText, ev.at);
    const selfDone = !!handled && botHandlesFully(cmdText);
    const stamp = voiceStamp(ev.at);
    if (selfDone) {
      // 只記一列（雜湊、已處理）好去重；不進收件匣。
      await this.logRow(ev.at, `${stamp}${DM_EXT}`, ev.messageId, sha256Hex(text), handled, DM_DONE);
      await reply(handled);
      return;
    }
    const filter = await this.runFilter(text);
    const nonce = await this.logRow(ev.at, `${stamp}${DM_EXT}`, ev.messageId, sha256Hex(text), handled);
    let saved: string | null = null;
    if (nonce && cfg.webappUrl) {
      saved = await this.saveToDrive(cfg.webappUrl, { nonce, stamp, at: ev.at, transcript: text, handled, filter: formatFilter(filter), audio: null, kind: 'dm' });
    } else if (nonce) {
      this.stats.lastError = 'no-webapp-url';
    }
    if (saved !== null) {
      this.stats.saved++;
      this.dmSavedHook?.();
    } else this.stats.saveFailures++;
    const lines: string[] = [];
    if (handled) lines.push(handled);
    if (saved === null) lines.push(nonce ? '收到，但還沒放進收件匣，先記在試算表。' : '這則沒記到，再傳一次。');
    else lines.push(dmFilterReply(filter));
    await reply(lines.join('\n'));
  }

  handleText(ev: DirectTextEvent): Promise<void> {
    const run = (): Promise<void> => this.processText(ev).catch((err: unknown) => {
      this.stats.lastError = `text-${err instanceof Error ? err.name : 'error'}`;
    });
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  /** 群組裡新增的一件待辦。不丟錯、不在群組回話；和語音排同一條隊。 */
  handleGroupTodo(ev: TodoAddedEvent): Promise<void> {
    const run = (): Promise<void> => this.processTodo(ev).catch((err: unknown) => {
      this.stats.lastError = `todo-${err instanceof Error ? err.name : 'error'}`;
    });
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async processTodo(ev: TodoAddedEvent): Promise<void> {
    const cfg = await this.config();
    if (!cfg) return;
    const m = ev.msg;
    const trusted = isTrusted(cfg, m);
    const isOwner = !!m.authorId && (m.platform === 'LINE' ? m.authorId === cfg.owner : !!cfg.ownerDiscord && m.authorId === cfg.ownerDiscord);
    const f = await this.runFilter(ev.text);
    const cat = f?.commands[0]?.category ?? '其他';
    const filter = [trusted ? '指令' : '他人待辦', `- [${cat}] ${ev.text.replace(/\s+/g, ' ').trim()}`].join('\n');
    const when = ev.date ? `，${ev.date}${ev.time ? ` ${ev.time}` : ''}` : '';
    const handled = `已記進貓腳印待辦 #${ev.id}（${m.speaker || '群組'}在 ${m.platform === 'DC' ? 'Discord' : 'LINE'} 加的${when}）`;
    const stamp = voiceStamp(m.at);
    const nonce = await this.logRow(m.at, `${stamp}.todo`, m.messageId, m.text, handled);
    this.stats.groupTodos++;
    if (isOwner) this.stats.ownerTodos++;
    let saved: string | null = null;
    if (nonce && cfg.webappUrl) {
      saved = await this.saveToDrive(cfg.webappUrl, { nonce, stamp, at: m.at, transcript: m.text, handled, filter, audio: null, kind: 'todo' });
    } else if (nonce) {
      this.stats.lastError = 'no-webapp-url';
    }
    if (saved !== null) this.stats.saved++;
    else this.stats.saveFailures++;
  }

  /** 群組裡一則不是斜線指令的文字。兩位成員的安排類訊息才寫進收件匣；不丟錯、不回話。 */
  handleGroupMessage(msg: LifeMessage): Promise<void> {
    const run = (): Promise<void> => this.processGroupMessage(msg).catch((err: unknown) => {
      this.stats.lastError = `group-${err instanceof Error ? err.name : 'error'}`;
    });
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async processGroupMessage(m: LifeMessage): Promise<void> {
    const text = (m.text || '').trim();
    if (!this.opts.geminiKey || [...text].length < GROUP_MIN_CHARS || /^https?:\/\/\S+$/.test(text)) return;
    const cfg = await this.config();
    if (!cfg || !isTrusted(cfg, m)) return;
    this.stats.groupMessages++;
    const f = await this.classify(text, groupFilterPrompt());
    if (!f) this.stats.filterFailures++;
    if (!f?.isCommand) return;
    this.stats.groupInstructions++;
    const handled = `貓腳印群組訊息（${m.speaker || '群組'}在 ${m.platform === 'DC' ? 'Discord' : 'LINE'} 說的）`;
    const stamp = voiceStamp(m.at);
    const nonce = await this.logRow(m.at, `${stamp}.msg`, m.messageId, text, handled);
    let saved: string | null = null;
    if (nonce && cfg.webappUrl) {
      saved = await this.saveToDrive(cfg.webappUrl, { nonce, stamp, at: m.at, transcript: text, handled, filter: formatFilter(f), audio: null, kind: 'group' });
    } else if (nonce) {
      this.stats.lastError = 'no-webapp-url';
    }
    if (saved !== null) this.stats.saved++;
    else this.stats.saveFailures++;
  }

  /** 「語音紀錄」寫一列（帶 nonce）。成功 → nonce；失敗 → null。 */
  private async logRow(at: number, file: string, messageId: string, text: string, handled: string, status = VOICE_PENDING): Promise<string | null> {
    const nonce = randomBytes(24).toString('hex');
    try {
      await this.ensureTab();
      await this.opts.sheets.appendValues(a1Range(VOICE_LOG_TAB, 'A1:I1'), [
        [taipeiClock(at), file, messageId, nonce, status, text, handled, '', ''],
      ]);
      return nonce;
    } catch (err) {
      this.stats.lastError = `log-${err instanceof Error ? err.name : 'error'}`;
      return null;
    }
  }

  /** 生活整合指令（/待辦 之類）；不是 → 空字串。一對一，所以提醒只私訊站長。 */
  private async runLife(userId: string, messageId: string, text: string, at: number): Promise<string> {
    if (!this.opts.life || !parseCommand(text)) return '';
    this.stats.commands++;
    const speaker = (await this.opts.line.displayName(userId).catch(() => '')) || '語音';
    const res = await this.opts.life.handleMessage({ platform: 'LINE', text, speaker, messageId, at, direct: true });
    return res.text ?? '';
  }

  private async processText(ev: DirectTextEvent): Promise<void> {
    this.stats.received++;
    const cfg = await this.config();
    const text = (ev.text || '').trim();
    if (!cfg || !ev.userId || ev.userId !== cfg.owner || !ev.messageId || !text) {
      this.stats.ignored++;
      return;
    }
    this.stats.texts++;
    this.stats.lastAt = ev.at;
    const cmdText = directToCommand(text);
    const handled = await this.runLife(ev.userId, ev.messageId, cmdText, ev.at);
    // bot 自己就做完的（提醒、查清單）不用再交給助理，也不用花 Gemini 額度篩選。
    const selfDone = !!handled && botHandlesFully(cmdText);
    const filter = selfDone ? BOT_DONE : await this.runFilter(text);
    const stamp = voiceStamp(ev.at);
    const nonce = await this.logRow(ev.at, `${stamp}.txt`, ev.messageId, text, handled);
    let saved: string | null = null;
    if (nonce && cfg.webappUrl) {
      saved = await this.saveToDrive(cfg.webappUrl, { nonce, stamp, at: ev.at, transcript: text, handled, filter: formatFilter(filter), audio: null });
    } else if (nonce) {
      this.stats.lastError = 'no-webapp-url';
    }
    if (saved !== null) this.stats.saved++;
    else this.stats.saveFailures++;

    const lines: string[] = [];
    if (handled) lines.push(handled);
    if (!selfDone) {
      if (saved === null) lines.push(nonce ? '收到，但還沒放進收件匣，先記在試算表。' : '這則沒記到，再傳一次。');
      else lines.push(filterReply(filter));
    }
    await this.opts.line.replyDirect(ev.replyToken, ev.userId, lines.join('\n'));
  }

  private async process(ev: DirectAudioEvent): Promise<void> {
    this.stats.received++;
    const cfg = await this.config();
    if (!cfg || !ev.userId || ev.userId !== cfg.owner || !ev.messageId) {
      this.stats.ignored++;
      return;
    }
    this.stats.lastAt = ev.at;
    const line = this.opts.line;
    const audio = await this.download(ev.messageId, line.channelAccessToken);
    if (!audio) {
      this.stats.downloadFailures++;
      this.stats.lastError = 'download';
      await line.replyDirect(ev.replyToken, ev.userId, '語音沒下載到，再傳一次。');
      return;
    }

    const transcript = await this.transcribe(audio);
    if (transcript !== null) this.stats.transcribed++;
    else if (this.opts.geminiKey) this.stats.sttFailures++;

    const cmdText = transcript ? directToCommand(voiceToCommand(transcript)) : '';
    const handled = transcript ? await this.runLife(ev.userId, ev.messageId, cmdText, ev.at) : '';
    const selfDone = !!handled && botHandlesFully(cmdText);
    const filter = selfDone ? BOT_DONE : transcript ? await this.runFilter(transcript) : null;

    const stamp = voiceStamp(ev.at);
    const nonce = await this.logRow(ev.at, `${stamp}.m4a`, ev.messageId, transcript ?? '', handled);
    const logged = nonce !== null;

    let audioUrl: string | null = null;
    if (nonce && cfg.webappUrl) {
      audioUrl = await this.saveToDrive(cfg.webappUrl, {
        nonce,
        stamp,
        at: ev.at,
        transcript: transcript ?? '',
        handled,
        filter: formatFilter(filter),
        audio,
      });
    } else if (logged) {
      this.stats.lastError = 'no-webapp-url';
    }
    if (audioUrl !== null) this.stats.saved++;
    else this.stats.saveFailures++;

    const lines: string[] = [];
    if (transcript === null) {
      lines.push(
        !this.opts.geminiKey
          ? '語音轉文字還沒設定。'
          : this.lastSttQuota
            ? '語音轉文字暫停（Gemini 額度用完）。'
            : '語音轉文字失敗。',
      );
      if (audioUrl !== null) lines.push('原音已存進 Drive。');
    } else if (!transcript) {
      lines.push('沒聽到內容。');
    } else if (handled) {
      lines.push(`「${transcript}」`, handled);
    } else {
      lines.push(`已存：${transcript}`);
    }
    if (transcript && audioUrl !== null && !selfDone) lines.push(filterReply(filter));
    if (audioUrl === null) lines.push(logged ? '（原音還沒存進 Drive，先記在試算表。）' : '（這則沒記到，再傳一次。）');
    await line.replyDirect(ev.replyToken, ev.userId, lines.join('\n'));
  }
}
