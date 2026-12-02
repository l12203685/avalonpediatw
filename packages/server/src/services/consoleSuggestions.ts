/**
 * 百科主控台（網站 #console、牌譜紀錄「有問題的局」）收到的意見（2026-12-02）。
 *
 * 站長 2026-12-02：「其實不用讓我登入啊 你就列在那邊 反正github 也大家都可以看到也可以送出修改或調整意見」、
 * 「有問題的局也可以直接跟牌譜記錄合在一起 修正按鈕那些也一起放過去 可以用篩選的把牌譜篩出來就好」。
 *
 * - 任何人都能送；送出的一律是「意見」：不直接改資料，也不算站長裁定（只有決策秘書流程轉錄、第一行是 `站長裁定：` 的
 *   Issue 留言才算，docs/CONSOLE.md〈0.〉）。開頭打了 `站長裁定：` 也拿掉；貼到 GitHub 時整段用引用（`> `）包起來。
 * - 防濫用：最多 2,000 字、不能有連結或 HTML、每個 IP 有次數限制（routes/consoleSuggestions.ts）；不存 IP。
 * - 存哪裡：伺服器暫存（services/liveStateStore.ts 的「伺服器暫存」分頁、加密，用途 `suggest`）；沒設定就只在記憶體。
 *   最多留最新的 500 則。公開的 GET 給網站「收到的意見」與例行同步讀（內容本來就是公開的意見）。
 * - 有 `CONSOLE_FEEDBACK_GITHUB_TOKEN`（對 repo 有 Issues: write 的權杖）時，對「站長決定」Issue 的意見直接留言到那張 Issue；
 *   沒有就排進待處理，由例行同步讀了再處理。
 * - 座位寫錯：只收局號與座位（`seat`、`otherId`、`otherSeat`），內文由這裡組，不收自由文字（公開頁不讓人打名字）。
 */
import { randomBytes } from 'crypto';
import type { LiveStateStore } from './liveStateStore';

export const SUGGESTION_MAX_CHARS = 2000;
export const SUGGESTION_KEEP = 500;
export const SUGGESTION_PUBLIC_LIST = 200;
export const CONCEPT_FIELD_MAX = 300;
const DEFAULT_REPO = 'l12203685/avalonpediatw';

export type GameFixAction = 'retype' | 'exclude' | 'same' | 'sheet' | 'seat' | 'other';
const GAME_ACTIONS: readonly GameFixAction[] = ['retype', 'exclude', 'same', 'sheet', 'seat', 'other'];
const ACTION_TEXT: Record<GameFixAction, string> = {
  retype: '重打紀錄', exclude: '這局不要記', same: '是同一局', sheet: '以試算表為準', seat: '座位寫錯', other: '其他',
};
export const CONCEPT_FIELDS = ['情境', '觀念', '應用'] as const;
export type ConceptText = Record<typeof CONCEPT_FIELDS[number], string>;

export type SuggestionTarget =
  | { kind: 'issue'; issue: number }
  | { kind: 'game'; gameId: string; action: GameFixAction; otherId?: string; seat?: number; otherSeat?: number }
  | { kind: 'concept'; conceptId: string; base: ConceptText; next: ConceptText }
  | { kind: 'general' };

export interface Suggestion {
  id: string;
  target: SuggestionTarget;
  text: string;
  createdAt: string;
  status: 'queued' | 'posted' | 'applied' | 'rejected';
  commentUrl?: string;
  /** 網站帶的去重鍵（同一個按兩次只留一則）。 */
  clientId?: string;
}

export class SuggestionError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly fields?: string[]) {
    super(message);
    this.name = 'SuggestionError';
  }
}

const ID_RE = /^[A-Za-z0-9_-]{2,40}$/;
const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|tw|cc|me|xyz|app|dev)\b)/i;
const HTML_RE = /<\s*[a-z!/]/i;

export function cleanText(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n').replace(/^\s*站長裁定[:：]\s*/, '').trim() : '';
}

const seatText = (n: number): string => `${n === 10 ? 0 : n}家`;
const isSeat = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 10;

/** 檢查並整理網站送來的 target；不合格丟 SuggestionError(400)。觀念卡另外檢查 base 跟卡庫一樣（`currentConcept`）。 */
export function parseTarget(raw: unknown, currentConcept: (id: string) => ConceptText | null): SuggestionTarget {
  const t = (raw ?? {}) as Record<string, unknown>;
  switch (t.kind) {
    case 'issue': {
      const n = Number(t.issue);
      if (!Number.isInteger(n) || n < 1 || n > 1_000_000) throw new SuggestionError('Issue 號碼不對', 400, 'bad_target');
      return { kind: 'issue', issue: n };
    }
    case 'game': {
      const gameId = String(t.gameId ?? '');
      const action = t.action as GameFixAction;
      if (!ID_RE.test(gameId) || !GAME_ACTIONS.includes(action)) throw new SuggestionError('局號或動作不對', 400, 'bad_target');
      const out: SuggestionTarget = { kind: 'game', gameId, action };
      if (t.otherId !== undefined && t.otherId !== '') {
        const otherId = String(t.otherId);
        if (!ID_RE.test(otherId)) throw new SuggestionError('另一個局號不對', 400, 'bad_target');
        out.otherId = otherId;
      }
      if (action === 'same' && !out.otherId) throw new SuggestionError('「是同一局」要填另一個局號', 400, 'bad_target');
      if (action === 'seat') {
        if (!isSeat(t.seat)) throw new SuggestionError('「座位寫錯」要選哪一家', 400, 'bad_target');
        out.seat = t.seat;
        if (t.otherSeat !== undefined) {
          if (!isSeat(t.otherSeat) || !out.otherId) throw new SuggestionError('另一局的座位不對', 400, 'bad_target');
          out.otherSeat = t.otherSeat;
        }
      }
      return out;
    }
    case 'concept': {
      const conceptId = String(t.conceptId ?? '');
      const current = /^[A-Za-z0-9_-]{2,80}$/.test(conceptId) ? currentConcept(conceptId) : null;
      if (!current) throw new SuggestionError('找不到這張觀念卡', 400, 'bad_target');
      const pick = (v: unknown): ConceptText | null => {
        const o = (v ?? {}) as Record<string, unknown>;
        const r = {} as ConceptText;
        for (const f of CONCEPT_FIELDS) {
          if (typeof o[f] !== 'string' || (o[f] as string).length > CONCEPT_FIELD_MAX || LINK_RE.test(o[f] as string) || HTML_RE.test(o[f] as string)) return null;
          r[f] = o[f] as string;
        }
        return r;
      };
      const base = pick(t.base);
      const next = pick(t.next);
      if (!base || !next) throw new SuggestionError('觀念卡的內容不對（每句最多 300 字、不能有連結）', 400, 'bad_target');
      // 寫入規則：別處改過就不寫（開始改之後卡庫變了 → 409，字留在網站上）。
      const changedSince = CONCEPT_FIELDS.filter((f) => base[f] !== current[f]);
      if (changedSince.length) throw new SuggestionError('卡庫在你開始改之後被改過，請重新整理再改', 409, 'conflict', changedSince);
      if (CONCEPT_FIELDS.every((f) => next[f].trim() === base[f].trim())) throw new SuggestionError('三句都沒有改', 400, 'unchanged');
      return { kind: 'concept', conceptId, base, next };
    }
    case 'general':
      return { kind: 'general' };
    default:
      throw new SuggestionError('不知道這則意見是對什麼', 400, 'bad_target');
  }
}

/** 內文：座位寫錯由結構化欄位組（不收自由文字）；其他檢查長度、連結、HTML。 */
export function buildText(target: SuggestionTarget, raw: unknown): string {
  if (target.kind === 'game' && target.action === 'seat') {
    const tail = target.otherId && target.otherSeat ? `；其實是 ${target.otherId} 的 ${seatText(target.otherSeat)}那位` : '';
    return `動作：${ACTION_TEXT.seat}（${target.gameId}）；座位：${seatText(target.seat ?? 0)}${tail}`;
  }
  const text = cleanText(raw);
  if (!text) throw new SuggestionError('內容是空的', 400, 'empty');
  if (text.length > SUGGESTION_MAX_CHARS) throw new SuggestionError(`太長了（最多 ${SUGGESTION_MAX_CHARS} 字）`, 400, 'too_long');
  if (LINK_RE.test(text)) throw new SuggestionError('請不要貼連結', 400, 'link');
  if (HTML_RE.test(text)) throw new SuggestionError('請不要用 HTML', 400, 'html');
  return text;
}

/** 貼到 GitHub 的留言：第一行固定是「網站意見」，內文整段引用、@ 換成全形（不通知任何人）。 */
export function githubCommentBody(s: Suggestion, now: Date): string {
  const quoted = s.text.replace(/@/g, '＠').split('\n').map((l) => `> ${l}`).join('\n');
  const at = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  return `網站意見（任何人都能從百科網站送出，不是站長裁定）：\n\n${quoted}\n\n（百科網站主控台，${at}，意見 ${s.id}）`;
}

export interface SuggestionStoreDeps {
  /** 伺服器暫存（加密的試算表分頁）；null = 只在記憶體。 */
  live?: LiveStateStore | null;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: () => number;
  currentConcept?: (id: string) => ConceptText | null;
  logger?: Pick<Console, 'warn'>;
}

export class SuggestionStore {
  private items: Suggestion[] = [];
  private version: string | null = null;
  private loading: Promise<void> | null = null;
  private saving: Promise<void> = Promise.resolve();
  readonly counts = { received: 0, posted: 0, postFailed: 0, saveFailed: 0, rejected: 0 };

  constructor(private readonly deps: SuggestionStoreDeps = {}) {}

  private get env(): NodeJS.ProcessEnv { return this.deps.env ?? process.env; }
  private now(): number { return (this.deps.now ?? Date.now)(); }

  get store(): 'sheet' | 'memory' { return this.deps.live ? 'sheet' : 'memory'; }

  get issuePosting(): boolean { return Boolean((this.env.CONSOLE_FEEDBACK_GITHUB_TOKEN ?? '').trim()); }

  ready(): Promise<void> {
    this.loading ??= (async (): Promise<void> => {
      if (!this.deps.live) return;
      try {
        const got = await this.deps.live.read('suggest');
        const list = (got?.json as { items?: unknown } | null)?.items;
        if (Array.isArray(list)) this.items = list.filter((x): x is Suggestion => Boolean(x && typeof (x as Suggestion).id === 'string')).slice(0, SUGGESTION_KEEP);
        this.version = got?.version ?? null;
      } catch (err) {
        (this.deps.logger ?? console).warn(`[console-suggestions] load failed (${err instanceof Error ? err.name : 'error'}); starting empty`);
      }
    })();
    return this.loading;
  }

  list(limit = SUGGESTION_PUBLIC_LIST): Suggestion[] {
    return this.items.slice(0, limit).map(({ clientId: _c, ...rest }) => rest);
  }

  async add(input: { target: unknown; text: unknown; clientId?: unknown }): Promise<Suggestion> {
    await this.ready();
    let target: SuggestionTarget;
    let text: string;
    try {
      target = parseTarget(input.target, this.deps.currentConcept ?? (() => null));
      text = buildText(target, input.text);
    } catch (err) {
      this.counts.rejected++;
      throw err;
    }
    const clientId = typeof input.clientId === 'string' && input.clientId.length <= 120 ? input.clientId : undefined;
    if (clientId) {
      const dup = this.items.find((s) => s.clientId === clientId);
      if (dup) return { ...dup, clientId: undefined };
    }
    const s: Suggestion = {
      id: `s_${new Date(this.now()).toISOString().slice(0, 10).replace(/-/g, '')}_${randomBytes(4).toString('hex')}`,
      target, text, createdAt: new Date(this.now()).toISOString(), status: 'queued', ...(clientId ? { clientId } : {}),
    };
    this.counts.received++;
    if (target.kind === 'issue' && this.issuePosting) await this.postToIssue(s, target.issue);
    this.items = [s, ...this.items].slice(0, SUGGESTION_KEEP);
    await this.persist();
    const { clientId: _c, ...out } = s;
    return out;
  }

  private async postToIssue(s: Suggestion, issue: number): Promise<void> {
    const token = (this.env.CONSOLE_FEEDBACK_GITHUB_TOKEN ?? '').trim();
    const repo = (this.env.CONSOLE_FEEDBACK_GITHUB_REPO ?? '').trim() || DEFAULT_REPO;
    const api = (this.env.GITHUB_API_BASE ?? '').trim() || 'https://api.github.com';
    try {
      const res = await (this.deps.fetchImpl ?? fetch)(`${api}/repos/${repo}/issues/${issue}/comments`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'avalonpediatw-bot' },
        body: JSON.stringify({ body: githubCommentBody(s, new Date(this.now())) }),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const body = (await res.json().catch(() => ({}))) as { html_url?: string };
      s.status = 'posted';
      if (typeof body.html_url === 'string') s.commentUrl = body.html_url;
      this.counts.posted++;
    } catch (err) {
      this.counts.postFailed++;
      (this.deps.logger ?? console).warn(`[console-suggestions] post to issue failed (${err instanceof Error ? err.message : 'error'}); queued instead`);
    }
  }

  /** 整份寫回（後到的排隊）；版本對不上就讀回來合併（以 id 去重）再寫一次。失敗只記數，不丟錯（意見還在記憶體）。 */
  private persist(): Promise<void> {
    const live = this.deps.live;
    if (!live) return Promise.resolve();
    const run = this.saving.then(async () => {
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          const r = await live.write('suggest', { version: 1, items: this.items }, this.version);
          if (r.ok) { this.version = r.version; return; }
          if (!r.conflict) break;
          const got = await live.read('suggest');
          const theirs = ((got?.json as { items?: Suggestion[] } | null)?.items ?? []);
          const seen = new Set(this.items.map((x) => x.id));
          this.items = [...this.items, ...theirs.filter((x) => x && !seen.has(x.id))]
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, SUGGESTION_KEEP);
          this.version = got?.version ?? null;
        }
        this.counts.saveFailed++;
      } catch (err) {
        this.counts.saveFailed++;
        (this.deps.logger ?? console).warn(`[console-suggestions] save failed (${err instanceof Error ? err.name : 'error'})`);
      }
    });
    this.saving = run;
    return run;
  }
}
