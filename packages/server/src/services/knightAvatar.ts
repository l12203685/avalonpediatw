/**
 * AI騎士 頭貼（站長 2026-12-09：自己的騎士可以上傳頭貼）。
 *
 * 儲存：沿用 private repo（`GITHUB_ACCOUNTS_*`，和 `bot-state/player-knights.json` 同一個、不新增環境變數、不花錢），
 * 另開一個檔 `bot-state/player-knight-avatars.json`（圖片不放進騎士主檔，免得主檔變大、GitHub Contents API 讀不動）。
 * 沒設定 repo 時退回記憶體。公開讀取走 `GET /api/knights/avatar/:playerId`（由伺服器吐圖），不開放 private repo。
 *
 * 圖片規格（伺服器端強制）：
 *   - 只收 128×128、8 位元、灰階或 YCbCr 的 baseline／progressive JPEG（網頁端先用瀏覽器 canvas 縮成這個格式，
 *     所以玩家可以選 png／jpg／webp，原檔 ≤ 1 MB）；伺服器不信任前端，自己解析檔頭、核對尺寸。
 *   - 伺服器重新組一份乾淨的 JPEG：只留量化表、霍夫曼表、影格檔頭、掃描資料，其他段（EXIF、GPS、縮圖、
 *     ICC、XMP、註解、APPn）全部丟掉，再補一個最小的 JFIF 檔頭。所以 EXIF 一定去掉。
 *   - 重新組好的檔 ≤ 30 KB。
 *   這個專案的伺服器沒有圖片解碼套件（不加新依賴、不動 lockfile 與 Dockerfile），所以「縮圖」由前端做、
 *   伺服器做「驗尺寸＋去中繼資料＋大小限制」；不是 128×128 的圖一律拒絕。
 */

import type { ConceptStateRepoConfig } from '../bots/conceptDaily/config';
import { GitHubJsonFile } from '../bots/conceptDaily/store';
import { normalizePlayerIdKey, playerKnightsRepoConfig } from './playerKnightsStore';

export const AVATAR_SIZE = 128;
export const AVATAR_MAX_BYTES = 30 * 1024;
export const AVATARS_PATH = 'bot-state/player-knight-avatars.json';

export type JpegResult = { ok: true; jpeg: Buffer } | { ok: false; error: string };

const JFIF_APP0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);

/** 伺服器自己解析 JPEG、檢查尺寸、丟掉所有中繼資料，回傳乾淨的 JPEG。 */
export function canonicalizeAvatarJpeg(input: Buffer): JpegResult {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) return { ok: false, error: '不是 JPEG 圖片（網頁會自動轉成 JPEG，請重新選圖）' };
  const kept: Buffer[] = [];
  let pos = 2;
  let sawFrame = false;
  let scans = 0;
  let ended = false;
  while (pos < input.length) {
    if (input[pos] !== 0xff) return { ok: false, error: '圖片檔案格式有問題' };
    while (input[pos] === 0xff) pos++;
    const marker = input[pos++];
    if (marker === undefined) break;
    if (marker === 0xd9) { ended = true; break; }
    if (marker === 0x00 || marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) return { ok: false, error: '圖片檔案格式有問題' };
    if (pos + 2 > input.length) return { ok: false, error: '圖片檔案不完整' };
    const len = input.readUInt16BE(pos);
    if (len < 2 || pos + len > input.length) return { ok: false, error: '圖片檔案不完整' };
    const seg = input.subarray(pos, pos + len);
    const body = seg.subarray(2);
    pos += len;

    const isSof = marker === 0xc0 || marker === 0xc1 || marker === 0xc2;
    if (isSof) {
      if (sawFrame) return { ok: false, error: '圖片檔案格式有問題' };
      if (body.length < 6) return { ok: false, error: '圖片檔案不完整' };
      const precision = body[0];
      const height = body.readUInt16BE(1);
      const width = body.readUInt16BE(3);
      const comps = body[5];
      if (precision !== 8) return { ok: false, error: '圖片只接受 8 位元 JPEG' };
      if (comps !== 1 && comps !== 3) return { ok: false, error: '圖片只接受灰階或彩色 JPEG' };
      if (width !== AVATAR_SIZE || height !== AVATAR_SIZE) return { ok: false, error: `頭貼必須是 ${AVATAR_SIZE}×${AVATAR_SIZE}（現在 ${width}×${height}）` };
      sawFrame = true;
      kept.push(Buffer.from([0xff, marker]), seg);
      continue;
    }
    if (marker === 0xdb || marker === 0xc4 || marker === 0xdd) {
      kept.push(Buffer.from([0xff, marker]), seg);
      continue;
    }
    if (marker === 0xda) {
      if (!sawFrame) return { ok: false, error: '圖片檔案格式有問題' };
      // 掃描資料：一直到下一個「不是 0x00 填充、不是重啟標記」的標記為止。
      let end = pos;
      while (end < input.length) {
        if (input[end] === 0xff) {
          const next = input[end + 1];
          if (next === undefined) return { ok: false, error: '圖片檔案不完整' };
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { end += 2; continue; }
          if (next === 0xff) { end += 1; continue; }
          break;
        }
        end++;
      }
      if (end >= input.length) return { ok: false, error: '圖片檔案不完整' };
      kept.push(Buffer.from([0xff, marker]), seg, input.subarray(pos, end));
      pos = end;
      scans++;
      continue;
    }
    // APPn（EXIF、GPS、ICC、XMP…）、COM：丟掉。其他沒看過的段（算術編碼、無損、階層式）：整張拒絕。
    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) continue;
    return { ok: false, error: '不支援這種 JPEG 編碼，請重新選圖' };
  }
  if (!ended || !sawFrame || scans === 0) return { ok: false, error: '圖片檔案不完整' };
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), JFIF_APP0, ...kept, Buffer.from([0xff, 0xd9])]);
  if (jpeg.length > AVATAR_MAX_BYTES) return { ok: false, error: `頭貼處理後仍超過 ${Math.round(AVATAR_MAX_BYTES / 1024)} KB，請換一張單純一點的圖` };
  return { ok: true, jpeg };
}

/** 解 base64（允許 data URL 前綴）；不是合法 base64 → null。 */
export function decodeAvatarBase64(raw: unknown): Buffer | null {
  if (typeof raw !== 'string') return null;
  const m = /^data:image\/(?:jpeg|jpg);base64,/i.exec(raw);
  const b64 = (m ? raw.slice(m[0].length) : raw).trim();
  if (!b64 || b64.length > 60_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  return Buffer.from(b64, 'base64');
}

export interface AvatarEntry {
  playerId: string;
  ownerUid: string;
  updatedAt: string;
  /** null = 已移除（留著當墓碑，合併時才不會被舊版本復活）。 */
  jpegBase64: string | null;
}

export interface AvatarState {
  version: 1;
  updatedAt: string;
  avatars: Record<string, AvatarEntry>;
}

export function emptyAvatarState(): AvatarState {
  return { version: 1, updatedAt: new Date(0).toISOString(), avatars: Object.create(null) as Record<string, AvatarEntry> };
}

export function normalizeAvatarState(raw: unknown): AvatarState {
  const s = emptyAvatarState();
  if (typeof raw !== 'object' || raw === null) return s;
  const r = raw as { updatedAt?: unknown; avatars?: unknown };
  if (typeof r.updatedAt === 'string') s.updatedAt = r.updatedAt;
  if (typeof r.avatars === 'object' && r.avatars !== null) {
    for (const [key, v] of Object.entries(r.avatars as Record<string, unknown>)) {
      if (typeof v !== 'object' || v === null) continue;
      const e = v as Partial<AvatarEntry>;
      if (typeof e.playerId !== 'string' || typeof e.ownerUid !== 'string' || typeof e.updatedAt !== 'string') continue;
      if (e.jpegBase64 !== null && typeof e.jpegBase64 !== 'string') continue;
      s.avatars[key] = { playerId: e.playerId, ownerUid: e.ownerUid, updatedAt: e.updatedAt, jpegBase64: e.jpegBase64 ?? null };
    }
  }
  return s;
}

export function mergeAvatarStates(base: AvatarState, mine: AvatarState): AvatarState {
  const out: AvatarState = { version: 1, updatedAt: base.updatedAt > mine.updatedAt ? base.updatedAt : mine.updatedAt, avatars: Object.assign(Object.create(null) as Record<string, AvatarEntry>, base.avatars) };
  for (const [k, e] of Object.entries(mine.avatars)) {
    const prev = out.avatars[k];
    if (!prev || e.updatedAt >= prev.updatedAt) out.avatars[k] = e;
  }
  return out;
}

export interface AvatarBackend {
  readonly name: string;
  load(): Promise<{ state: AvatarState; version: string | null } | null>;
  save(state: AvatarState, version: string | null): Promise<{ ok: true; version: string | null } | { ok: false; conflict: boolean }>;
}

export class MemoryAvatarBackend implements AvatarBackend {
  readonly name = 'memory';
  private raw: string | null = null;
  private v = 0;
  async load(): Promise<{ state: AvatarState; version: string | null } | null> {
    return this.raw ? { state: normalizeAvatarState(JSON.parse(this.raw)), version: String(this.v) } : null;
  }
  async save(state: AvatarState, version: string | null): Promise<{ ok: true; version: string } | { ok: false; conflict: boolean }> {
    if (this.raw !== null && version !== String(this.v)) return { ok: false, conflict: true };
    this.raw = JSON.stringify(state);
    this.v += 1;
    return { ok: true, version: String(this.v) };
  }
}

export class GitHubAvatarBackend implements AvatarBackend {
  readonly name = 'github';
  private readonly file: GitHubJsonFile;
  constructor(cfg: ConceptStateRepoConfig, fetchImpl: typeof fetch = fetch, timeoutMs = 8_000) {
    this.file = new GitHubJsonFile(cfg, fetchImpl, timeoutMs);
  }
  async load(): Promise<{ state: AvatarState; version: string | null } | null> {
    const got = await this.file.read();
    return got ? { state: normalizeAvatarState(got.json), version: got.sha } : null;
  }
  async save(state: AvatarState, version: string | null): Promise<{ ok: true; version: string | null } | { ok: false; conflict: boolean }> {
    const res = await this.file.write(`${JSON.stringify(state)}\n`, `bot-state: knight avatars ${state.updatedAt.slice(0, 10)}`, version);
    return res.ok ? { ok: true, version: res.sha } : res;
  }
}

export class AvatarStore {
  private state: AvatarState = emptyAvatarState();
  private version: string | null = null;
  private loading: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private dirty = false;

  constructor(
    readonly backend: AvatarBackend,
    private readonly logger: { warn: (m: string) => void } = { warn: (m) => console.warn(`[knight-avatars] ${m}`) },
  ) {}

  ready(): Promise<void> {
    this.loading ??= (async (): Promise<void> => {
      try {
        const got = await this.backend.load();
        if (got) {
          this.state = mergeAvatarStates(got.state, this.state);
          this.version = got.version;
        }
      } catch (err) {
        this.logger.warn(`loading from ${this.backend.name} failed (${err instanceof Error ? err.message.slice(0, 80) : typeof err})`);
      }
    })();
    return this.loading;
  }

  /** 目前有圖的騎士（不含已移除）：key = 正規化玩家 ID。 */
  list(): Array<{ key: string; entry: AvatarEntry }> {
    return Object.entries(this.state.avatars)
      .filter(([, e]) => e.jpegBase64 !== null)
      .map(([key, entry]) => ({ key, entry }));
  }

  get(playerId: string): AvatarEntry | null {
    const e = this.state.avatars[normalizePlayerIdKey(playerId)];
    return e && e.jpegBase64 !== null ? e : null;
  }

  async set(playerId: string, ownerUid: string, jpeg: Buffer): Promise<AvatarEntry> {
    await this.ready();
    const now = new Date().toISOString();
    const entry: AvatarEntry = { playerId, ownerUid, updatedAt: now, jpegBase64: jpeg.toString('base64') };
    await this.mutate((s) => { s.avatars[normalizePlayerIdKey(playerId)] = entry; s.updatedAt = now; });
    return entry;
  }

  async remove(playerId: string, ownerUid: string): Promise<boolean> {
    await this.ready();
    if (!this.get(playerId)) return false;
    const now = new Date().toISOString();
    await this.mutate((s) => {
      s.avatars[normalizePlayerIdKey(playerId)] = { playerId, ownerUid, updatedAt: now, jpegBase64: null };
      s.updatedAt = now;
    });
    return true;
  }

  private mutate(fn: (s: AvatarState) => void): Promise<void> {
    fn(this.state);
    this.dirty = true;
    this.writing = this.writing.then(() => this.flush());
    return this.writing;
  }

  private async flush(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await this.backend.save(this.state, this.version);
        if (res.ok) { this.version = res.version; return; }
        if (!res.conflict) break;
        const fresh = await this.backend.load();
        if (fresh) {
          this.state = mergeAvatarStates(fresh.state, this.state);
          this.version = fresh.version;
        } else {
          this.version = null;
        }
      } catch (err) {
        this.logger.warn(`saving to ${this.backend.name} failed (${err instanceof Error ? err.message.slice(0, 80) : typeof err})`);
        break;
      }
    }
    this.dirty = true;
  }
}

let singleton: AvatarStore | null = null;

export function getAvatarStore(): AvatarStore {
  if (!singleton) {
    const cfg = playerKnightsRepoConfig();
    singleton = new AvatarStore(cfg ? new GitHubAvatarBackend({ ...cfg, path: AVATARS_PATH }) : new MemoryAvatarBackend());
  }
  return singleton;
}
