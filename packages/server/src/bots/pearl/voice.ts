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
 * 紀錄和狀態頁只有數字和代碼，絕不印逐字稿、id 或網址。
 */
import { randomBytes } from 'crypto';
import { a1Range, type CellValue } from '../digest/sheets';
import { parseCommand } from './life';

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

export interface VoiceSheets {
  listTabs(): Promise<Array<{ title: string }>>;
  addTab(title: string, opts?: { frozenRows?: number; columns?: number }): Promise<number>;
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
  appendValues(range: string, values: CellValue[][]): Promise<void>;
}

/** 生活整合（只用到 handleMessage）。 */
export interface VoiceLife {
  handleMessage(msg: { platform: 'LINE'; text: string; speaker: string; messageId: string; at: number }): Promise<{ text: string | null }>;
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
  lastAt: number | null;
  lastError: string | null;
}

interface VoiceConfig {
  owner: string;
  webappUrl: string;
}

const s = (x: unknown): string => (typeof x === 'string' ? x : x == null ? '' : String(x));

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
  if (parseCommand(bare)) return bare;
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

/** Gemini 回應裡的文字；沒有 → null。 */
export function geminiText(body: unknown): string | null {
  const cands = (body as { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }> })?.candidates;
  if (!Array.isArray(cands) || !cands.length) return null;
  const parts = cands[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const text = parts.map((p) => s(p?.text)).join('').trim();
  return text;
}

export class PearlVoice {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private cfg: { value: VoiceConfig | null; at: number } | null = null;
  private tabReady: Promise<void> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private lastSttQuota = false;
  private readonly stats: PearlVoiceStats;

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
      const value = /^U[0-9a-f]{32}$/.test(owner)
        ? { owner, webappUrl: /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url) ? url : '' }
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

  /** 送 Apps Script 存檔；回傳音檔連結（失敗 → null）。 */
  private async saveToDrive(
    url: string,
    payload: { nonce: string; stamp: string; at: number; transcript: string; handled: string; audio: Buffer },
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
            mimeType: 'audio/x-m4a',
            audio: payload.audio.toString('base64'),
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

    let handled = '';
    if (transcript && this.opts.life) {
      const text = voiceToCommand(transcript);
      if (parseCommand(text)) {
        this.stats.commands++;
        const speaker = (await line.displayName(ev.userId).catch(() => '')) || '語音';
        const res = await this.opts.life.handleMessage({ platform: 'LINE', text, speaker, messageId: ev.messageId, at: ev.at });
        handled = res.text ?? '';
      }
    }

    const stamp = voiceStamp(ev.at);
    const nonce = randomBytes(24).toString('hex');
    let logged = false;
    try {
      await this.ensureTab();
      await this.opts.sheets.appendValues(a1Range(VOICE_LOG_TAB, 'A1:I1'), [
        [taipeiClock(ev.at), `${stamp}.m4a`, ev.messageId, nonce, VOICE_PENDING, transcript ?? '', handled, '', ''],
      ]);
      logged = true;
    } catch (err) {
      this.stats.lastError = `log-${err instanceof Error ? err.name : 'error'}`;
    }

    let audioUrl: string | null = null;
    if (logged && cfg.webappUrl) {
      audioUrl = await this.saveToDrive(cfg.webappUrl, { nonce, stamp, at: ev.at, transcript: transcript ?? '', handled, audio });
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
    if (audioUrl === null) lines.push(logged ? '（原音還沒存進 Drive，先記在試算表。）' : '（這則沒記到，再傳一次。）');
    await line.replyDirect(ev.replyToken, ev.userId, lines.join('\n'));
  }
}
