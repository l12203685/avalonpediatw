/**
 * Discord 私訊的結果回覆（2026-12-22）— 第二段。
 *
 * 站長私訊珍珠 bot 的指令寫進四季收件匣後（「語音紀錄」那列檔名結尾 .dm、狀態「已存」、I 欄是收件匣檔名），
 * 桌機各家 AI 做完會在收件匣寫 `<原單名>_四季_回報_<AI>.md`。這裡在有未回單時才每分鐘問一次站長的
 * Apps Script（kind=outbox，用那列的一次性 nonce，只查得到自己那張單），拿到回報就合併成一則私訊回給站長，
 * 那列標「已回」。超過 24 小時沒有結果，私訊一句「還沒做完」並標「逾時」，不再問。沒有未回單就不打任何網路。
 *
 * 每則回覆第一行是純文字標頭 `[AI 名稱][分支]`（手機通知看得到），內容放 embed（作者名稱、小圖示、固定顏色）。
 * 送出前遮蔽金鑰和密碼；內容碰到在家狀態、財務明細或「語音設定」ledger_hidden_types 列的類型，只回「做好了，到 Duet 看」。
 * 紀錄和狀態頁只有次數和錯誤代碼，不印內容、檔名或 id。
 */
import { a1Range, type CellValue } from '../digest/sheets';
import { VOICE_CONFIG_TAB, VOICE_LOG_TAB, DM_EXT } from './voice';

export const DM_SAVED = '已存';
export const DM_ANSWERED = '已回';
export const DM_TIMED_OUT = '逾時';
export const DM_WAIT_MS = 24 * 3600_000;
export const DM_REPLY_MAX = 2000;
const CONFIG_TTL_MS = 5 * 60_000;
const WEBAPP_TIMEOUT_MS = 45_000;
const TPE_OFFSET_MS = 8 * 3600_000;

export interface OutboxSheets {
  readValues(range: string): Promise<unknown[][]>;
  updateValues(range: string, values: CellValue[][]): Promise<void>;
}

export interface OutboxEmbed {
  author: { name: string; icon_url?: string };
  color: number;
  description: string;
}

export interface OutboxMessage {
  content: string;
  embeds: OutboxEmbed[];
}

export interface OutboxStats {
  pending: number;
  checks: number;
  replied: number;
  timedOut: number;
  failures: number;
  lastError: string | null;
}

interface PendingRow {
  row: number;
  nonce: string;
  inboxFile: string;
  at: number;
}

/** 各家 AI：檔名尾巴（不分大小寫）→ 顯示名稱、圖示檔、顏色。 */
const AIS: Array<{ keys: string[]; name: string; icon: string; color: number }> = [
  { keys: ['duet', 'claudeduet', 'claude_duet'], name: 'Claude Duet', icon: 'duet.png', color: 0xb4532a },
  { keys: ['claudecode', 'claude_code', 'claude'], name: 'Claude Code', icon: 'claude_code.png', color: 0x7a4fbf },
  { keys: ['codex'], name: 'Codex', icon: 'codex.png', color: 0x1f7a4d },
  { keys: ['antigravity', 'ag'], name: 'Antigravity', icon: 'antigravity.png', color: 0x2563c9 },
];

const s = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** 回報檔名 `<原單名>_四季_回報_<AI>.md` → AI 資料；認不出的用檔名尾巴、灰色、沒圖示。 */
export function aiOf(reportName: string): { name: string; icon: string; color: number } {
  const m = reportName.match(/_回報_([^/\\]+?)(?:\.md)?$/);
  const tail = (m ? m[1] : '').trim();
  const key = tail.toLowerCase().replace(/[\s-]/g, '');
  const hit = AIS.find((a) => a.keys.includes(key));
  if (hit) return { name: hit.name, icon: hit.icon, color: hit.color };
  return { name: Array.from(tail || 'AI').slice(0, 30).join(''), icon: '', color: 0x6b7280 };
}

/** 回報內文裡的「分支: X」；沒有 → 四季。 */
export function branchOf(text: string): string {
  const m = text.match(/^\s*分支\s*[:：]\s*(\S{1,20})/m);
  return m ? m[1].replace(/^\[|\]$/g, '') : '四季';
}

/** 金鑰、密碼、存取碼遮掉。 */
export function maskSecrets(text: string): string {
  return text
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|ya29\.[0-9A-Za-z_-]{20,})/g, '[已遮蔽]')
    .replace(/((?:密碼|password|passwd|存取碼|驗證碼|token|api[_ ]?key|金鑰)\s*[:：=]\s*)\S+/gi, '$1[已遮蔽]');
}

const PRIVATE_WORDS = /在家狀態|外出中|淨資產|帳戶餘額|存款|信用卡|記帳明細|薪資/;

/** 內容碰到私人類別 → true（只回「做好了，到 Duet 看」）。hidden 是「語音設定」ledger_hidden_types 的類型名稱。 */
export function isPrivate(text: string, hidden: string[]): boolean {
  if (PRIVATE_WORDS.test(text)) return true;
  return hidden.some((h) => h && text.toLowerCase().includes(h.toLowerCase()));
}

/** 同一張單的回報合併成一則：第一行純文字標頭，內容放 embed；總長 2,000 字內，超過截斷。 */
export function composeReply(
  reports: Array<{ name: string; text: string }>,
  hidden: string[],
  iconBase: string,
): OutboxMessage {
  const parts = reports.map((r) => {
    const ai = aiOf(r.name);
    const branch = branchOf(r.text);
    const body = isPrivate(r.text, hidden) ? '做好了，到 Duet 看。' : maskSecrets(r.text.trim()) || '（回報是空的）';
    return { ai, branch, body };
  });
  const header = parts.map((p) => `[${p.ai.name}][${p.branch}]`).join(' ');
  const budget = Math.max(200, Math.floor((DM_REPLY_MAX - header.length) / Math.max(1, parts.length)));
  const embeds = parts.map((p) => {
    const chars = Array.from(p.body);
    const description = chars.length > budget ? `${chars.slice(0, budget - 12).join('')}\n…全文在收件匣` : p.body;
    const icon = iconBase && p.ai.icon ? `${iconBase}/pearl-icons/${p.ai.icon}` : '';
    return { author: icon ? { name: p.ai.name, icon_url: icon } : { name: p.ai.name }, color: p.ai.color, description };
  });
  return { content: header, embeds };
}

/** embed 顯示不了時的純文字版（標頭仍在）。 */
export function plainReply(msg: OutboxMessage): string {
  const text = [msg.content, ...msg.embeds.map((e) => e.description)].join('\n\n');
  const chars = Array.from(text);
  return chars.length > DM_REPLY_MAX ? `${chars.slice(0, DM_REPLY_MAX - 12).join('')}\n…全文在收件匣` : text;
}

function parseClock(v: unknown): number {
  const t = Date.parse(`${s(v).trim().replace(' ', 'T')}+08:00`);
  return Number.isFinite(t) ? t : NaN;
}

export class PearlDmOutbox {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private pending: PendingRow[] = [];
  private dirty = true;
  private busy = false;
  private cfg: { webappUrl: string; hidden: string[]; at: number } | null = null;
  readonly stats: OutboxStats = { pending: 0, checks: 0, replied: 0, timedOut: 0, failures: 0, lastError: null };

  constructor(
    private readonly opts: {
      sheets: OutboxSheets;
      /** 私訊站長；成功 → true。 */
      send: (msg: OutboxMessage) => Promise<boolean>;
      /** 圖示網址的開頭（本服務的公開網址，https）；空字串 → 不放圖示。 */
      iconBase: string;
      fetchImpl?: typeof fetch;
      now?: () => number;
    },
  ) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  /** 新的私訊存進收件匣了：下一輪重讀未回單。 */
  notify(): void {
    this.dirty = true;
  }

  private async config(): Promise<{ webappUrl: string; hidden: string[] }> {
    if (this.cfg && this.now() - this.cfg.at < CONFIG_TTL_MS) return this.cfg;
    const rows = await this.opts.sheets.readValues(a1Range(VOICE_CONFIG_TAB, 'A1:B50'));
    const map = new Map(rows.map((r) => [s(r[0]).trim(), s(r[1]).trim()]));
    const url = map.get('webapp_url') ?? '';
    this.cfg = {
      webappUrl: /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url) ? url : '',
      hidden: (map.get('ledger_hidden_types') ?? '').split(/[,，、\s]+/).filter(Boolean),
      at: this.now(),
    };
    return this.cfg;
  }

  private async load(): Promise<void> {
    const rows = await this.opts.sheets.readValues(a1Range(VOICE_LOG_TAB, 'A2:I'));
    const out: PendingRow[] = [];
    rows.forEach((r, i) => {
      if (!s(r[1]).endsWith(DM_EXT) || s(r[4]) !== DM_SAVED || !s(r[8]) || !/^[0-9a-f]{48}$/.test(s(r[3]))) return;
      // 篩選判成非指令／他人待辦的私訊不會派給桌機，沒有回報可等。
      if (/_(非指令|他人待辦)(-\d+)?\.md$/.test(s(r[8]))) return;
      out.push({ row: i + 2, nonce: s(r[3]), inboxFile: s(r[8]), at: parseClock(r[0]) });
    });
    this.pending = out;
    this.dirty = false;
    this.stats.pending = out.length;
  }

  private async mark(row: PendingRow, status: string): Promise<void> {
    await this.opts.sheets.updateValues(a1Range(VOICE_LOG_TAB, `E${row.row}`), [[status]]);
  }

  private async ask(url: string, row: PendingRow): Promise<Array<{ name: string; text: string }> | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WEBAPP_TIMEOUT_MS);
    try {
      const r = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'outbox', nonce: row.nonce, at: this.now() }),
        redirect: 'follow',
        signal: controller.signal,
      });
      const body = (await r.json().catch(() => null)) as { ok?: unknown; reports?: unknown; error?: unknown } | null;
      if (!r.ok || body?.ok !== true || !Array.isArray(body.reports)) {
        this.stats.lastError = `outbox-${r.ok ? s(body?.error).replace(/[^\w-]/g, '').slice(0, 30) || 'bad-response' : `http-${r.status}`}`;
        return null;
      }
      return (body.reports as Array<{ name?: unknown; text?: unknown }>)
        .map((x) => ({ name: s(x.name), text: s(x.text) }))
        .filter((x) => x.name && x.text);
    } catch (err) {
      this.stats.lastError = `outbox-${err instanceof Error ? err.name : 'error'}`;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** 每分鐘呼叫一次。沒有未回單就什麼網路都不打。不丟錯。 */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (this.dirty) await this.load();
      if (this.pending.length === 0) return;
      const { webappUrl, hidden } = await this.config();
      if (!webappUrl) return;
      const keep: PendingRow[] = [];
      for (const row of this.pending) {
        this.stats.checks++;
        const reports = await this.ask(webappUrl, row);
        if (reports && reports.length > 0) {
          const ok = await this.opts.send(composeReply(reports, hidden, this.opts.iconBase)).catch(() => false);
          if (ok) {
            await this.mark(row, DM_ANSWERED);
            this.stats.replied++;
            continue;
          }
          this.stats.failures++;
          keep.push(row);
          continue;
        }
        if (Number.isFinite(row.at) && this.now() - row.at > DM_WAIT_MS) {
          const when = new Date(row.at + TPE_OFFSET_MS).toISOString().slice(5, 16).replace('T', ' ').replace('-', '/');
          await this.opts.send({ content: `[珍珠][四季] ${when} 那則還沒做完，有結果會在 Duet。`, embeds: [] }).catch(() => false);
          await this.mark(row, DM_TIMED_OUT);
          this.stats.timedOut++;
          continue;
        }
        keep.push(row);
      }
      this.pending = keep;
      this.stats.pending = keep.length;
    } catch (err) {
      this.stats.lastError = `outbox-${err instanceof Error ? err.name : 'error'}`;
      this.stats.failures++;
    } finally {
      this.busy = false;
    }
  }

  snapshot(): OutboxStats {
    return { ...this.stats };
  }
}
