/**
 * AI騎士 被房內拒絕 → 那間房 24 小時不再去（站長 2026-12-02：「然後注意有沒有被拒絕 有的話一樣詢問場上 只要有人反應不希望AI騎士加入就退出」）。
 *
 * 機器人在 GitHub Actions 上打（scripts/signagePlayer.ts），伺服器（Render）只負責 /補位 的 workflow_dispatch。
 * 兩邊沒有共用的資料庫，也不想為了這件事多一把金鑰，所以借 GitHub Actions 快取的「名字」當留言板：
 *   - 機器人跑完時，若這次有房間拒絕／反對 AI騎士，workflow 存一個快取，名字是
 *       seat-filler-refused-v1-{epoch ms}-{房間雜湊}_{房間雜湊}…
 *     （房間只放雜湊，不放房號或描述原文；內容不重要）。
 *   - 伺服器在派 /補位 前、機器人在找房前，用 REST `GET /repos/{repo}/actions/caches?key=seat-filler-refused-v1-` 列出這些名字，
 *     24 小時內有同一間房的就不去。伺服器用原本的 GITHUB_DISPATCH_TOKEN（Actions 讀寫，列快取只要讀），
 *     機器人用 workflow 自己的 GITHUB_TOKEN（permissions: actions: read）。
 * 讀不到（沒 token、GitHub 出錯、逾時）就當沒有紀錄，照常派——這只是禮貌上的避讓，不能讓它擋住正常補位。
 */
import crypto from 'crypto';

export const REFUSAL_CACHE_PREFIX = 'seat-filler-refused-v1-';
/** 被拒絕後多久不再去同一間房（站長：「直到房間關掉或 24 小時」；房號會重複使用，看不到房間何時關，所以用 24 小時）。 */
export const REFUSAL_BLOCK_MS = 24 * 60 * 60 * 1000;
/** 快取名字最長 512 字：最多放這麼多間房。 */
const MAX_ROOMS_PER_KEY = 30;

/** 房間比對用的字（同 signagePlayerDispatch roomKey：NFKC、去空白、小寫；「1460」與「Room-1460」算同一間）。 */
export function refusalRoomKey(room: string): string {
  const t = room.normalize('NFKC').trim().toLowerCase();
  const m = /^(?:room-?)?(\d{1,6})$/.exec(t);
  return m ? `room-${m[1]}` : t;
}

/** 房間雜湊（10 個十六進位字）：快取名字裡只放這個。 */
export function refusalRoomHash(room: string): string {
  return crypto.createHash('sha256').update(refusalRoomKey(room)).digest('hex').slice(0, 10);
}

/** 這次被拒絕的房間 → 快取名字；沒有房間 → null。同一間房只放一次。 */
export function refusalCacheKey(rooms: readonly string[], at: number): string | null {
  return refusalCacheKeyFromHashes(rooms.filter((r) => r.trim()).map(refusalRoomHash), at);
}

/** 同上，但直接給房間雜湊（紀錄檔裡只存雜湊）。 */
export function refusalCacheKeyFromHashes(hashes: readonly string[], at: number): string | null {
  const list = [...new Set(hashes.filter((h) => /^[0-9a-f]{10}$/.test(h)))].slice(0, MAX_ROOMS_PER_KEY);
  if (!list.length) return null;
  return `${REFUSAL_CACHE_PREFIX}${Math.floor(at)}-${list.join('_')}`;
}

/** 快取名字們 → 房間雜湊 → 最近一次被拒絕的時間（不是這個格式的名字略過）。 */
export function parseRefusalCacheKeys(keys: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const k of keys) {
    if (!k.startsWith(REFUSAL_CACHE_PREFIX)) continue;
    const m = /^(\d{10,16})-([0-9a-f_]+)$/.exec(k.slice(REFUSAL_CACHE_PREFIX.length));
    if (!m) continue;
    const at = Number(m[1]);
    for (const h of m[2].split('_')) {
      if (/^[0-9a-f]{10}$/.test(h) && at > (out.get(h) ?? 0)) out.set(h, at);
    }
  }
  return out;
}

/** 這間房在 `now` 之前 24 小時內被拒絕過嗎？回傳那次的時間，沒有就 null（未來的時間也算，時鐘有誤差時寧可不去）。 */
export function roomRefusedAt(refusals: ReadonlyMap<string, number>, room: string, now: number, windowMs = REFUSAL_BLOCK_MS): number | null {
  const at = refusals.get(refusalRoomHash(room));
  return at !== undefined && now - at < windowMs ? at : null;
}

type GetLike = (url: string, init: { method: 'GET'; headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** 列出拒絕紀錄（最近 100 個快取名字）。不丟錯：讀不到 → { ok:false, status }（status null = 沒有回應）。 */
export async function fetchRefusals(opts: {
  token: string;
  repo: string;
  apiBase?: string;
  fetch?: GetLike;
  timeoutMs?: number;
}): Promise<{ ok: true; refusals: Map<string, number> } | { ok: false; status: number | null }> {
  const fetchFn: GetLike = opts.fetch ?? ((url, init): ReturnType<GetLike> => fetch(url, init));
  const base = (opts.apiBase || 'https://api.github.com').replace(/\/+$/, '');
  const url = `${base}/repos/${opts.repo}/actions/caches?key=${encodeURIComponent(REFUSAL_CACHE_PREFIX)}&per_page=100&sort=created_at&direction=desc`;
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${opts.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'avalonpediatw-seat-filler',
      },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 3000),
    });
    if (!res.ok) return { ok: false, status: res.status };
    const body = (await res.json()) as { actions_caches?: { key?: unknown }[] };
    const keys = (body.actions_caches ?? []).map((c) => (typeof c.key === 'string' ? c.key : ''));
    return { ok: true, refusals: parseRefusalCacheKeys(keys) };
  } catch {
    return { ok: false, status: null };
  }
}
