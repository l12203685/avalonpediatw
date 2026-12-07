/**
 * Wave 0（#433）驗證資料的完整性檢查：純函式，不讀檔、不碰對局程式，`tuningDeterminism.ts` 的 `--merge`／`--compare` 用它，
 * `src/__tests__/Wave0Check.test.ts` 測它。
 *
 * 嚴格模式（`strict`）要的是「這份資料一定是用這個版本、這個種子、這份工具跑出來的完整集合」：
 *   - 每一份輸出都要帶來源（`_meta`：種子、原始碼提交、原始碼樹雜湊、工具雜湊、工作區乾淨）；缺任何一項、或寫著 unknown、或工作區不乾淨 → 失敗；
 *   - 合併時每一份的來源要完全相同（不同版本或不同種子續跑的格子混進來 → 失敗）；
 *   - 空檔、沒有任何設定、0 局的段、雜湊格式不對、紅方勝場和逐局勝負對不上 → 失敗；
 *   - 同一個設定的局號重複或中間缺 → 失敗；
 *   - 有給預期集合時（設定清單、起始局號、局數）要完全相同，多一個少一個都失敗；
 *   - 比較時兩邊的設定集合、局號範圍、種子、工具雜湊要相同，而且真的比到了預期的格數；比到 0 格一律失敗。
 *
 * 冷啟動的格子另外對「這一次執行的 manifest（RUN.json）」：每一格的來源要等於 manifest（不是只要各格彼此一致），
 * 格檔裡自己記的設定與局號要和檔名、manifest 的位置三者相符（`cellProblem`、`mergeCells`）；
 * 完成回條（DONE.json）要對得上 cold.json 的雜湊與 manifest（`receiptProblem`）。
 */
import * as crypto from 'crypto';

export type GameRow = { a: string; r: string; n: number; w: string };
export type Segment = { evilWins: number; games: GameRow[]; digest: string; start?: number };
export interface RunMeta {
  /** 命令列的種子。 */
  seed: string;
  /** 原始碼的提交（`git rev-parse HEAD`）。 */
  commit: string;
  /** 原始碼樹雜湊（`packages/server/src`、`packages/shared/src`、lockfile 的 git blob 清單）。 */
  srcHash: string;
  /** 驗證工具三個檔的雜湊。 */
  toolHash: string;
  /** 上面那些路徑有沒有未提交的變更。 */
  srcDirty: boolean;
  node: string;
  /** 實際在跑的那一個打包檔的 sha256（程式自己讀自己算的）。 */
  bundleHash: string;
  /** 實際生效的正式預設調參（含環境變數覆寫之後）的雜湊。 */
  tuningHash: string;
  /** 允許存在的環境變數（TZ、LANG、W0_*）的雜湊；其他環境變數一律不准有。 */
  envHash: string;
}
/** 一次冷啟動執行的 manifest（RUN.json）：來源＋範圍＋設定清單。 */
export interface Manifest extends RunMeta {
  start: number;
  games: number;
  configs: string[];
}
export interface CellId { config: string; game: number }
export interface Receipt { manifest: Manifest; coldSha256: string; cells: number; finishedAt: string }
export type RunFile = { _meta?: RunMeta; _cell?: CellId } & Record<string, Segment | RunMeta | CellId | undefined>;

/** 固定的 12 種設定（名冊或剝削者清單變了，嚴格模式會因為集合不同而失敗）。 */
export const FIXED_CONFIGS: readonly string[] = [
  'default', 'human:ai', 'human:weakHuman', 'human:avgHuman', 'human:strongHuman', 'knights',
  'exploiter:iron-conservative-blue', 'exploiter:fake-outer-white-red', 'exploiter:merlin-vote-hunter-assassin',
  'exploiter:tail-chaos-red', 'exploiter:merlin-anti-tier-blue', 'exploiter:r1-always-hide-red',
];

export interface Expect {
  strict?: boolean;
  configs?: readonly string[];
  start?: number;
  games?: number;
}

const HEX64 = /^[0-9a-f]{64}$/;
const META_KEYS = ['seed', 'commit', 'srcHash', 'toolHash', 'srcDirty', 'node', 'bundleHash', 'tuningHash', 'envHash'] as const;
const sha = (x: string): string => crypto.createHash('sha256').update(x).digest('hex');
export const segmentDigest = (games: readonly GameRow[]): string => sha(games.map((x) => x.a + x.r).join(','));

export function configsOf(run: RunFile): string[] {
  return Object.keys(run).filter((k) => k !== '_meta' && k !== '_cell');
}
const seg = (run: RunFile, name: string): Segment => run[name] as Segment;

/** 來源欄位齊全、沒有 unknown、工作區乾淨；有問題回傳說明，沒問題回傳 null。 */
export function metaProblem(meta: RunMeta | undefined): string | null {
  if (!meta) return '沒有來源（_meta）';
  for (const k of META_KEYS.filter((x) => x !== 'srcDirty')) {
    const v = meta[k];
    if (typeof v !== 'string' || v === '' || v === 'unknown') return `來源欄位 ${k} 缺或 unknown`;
  }
  if (!/^[0-9a-f]{40}$/.test(meta.commit)) return `commit 不是完整 40 碼：${meta.commit}`;
  for (const k of ['srcHash', 'toolHash', 'bundleHash', 'tuningHash', 'envHash'] as const) if (!HEX64.test(meta[k])) return `${k} 不是 sha256`;
  if (meta.srcDirty !== false) return '原始碼工作區不乾淨（srcDirty）';
  return null;
}

export const sameMeta = (a: RunMeta, b: RunMeta): boolean => META_KEYS.every((k) => a[k] === b[k]);
/** 兩份來源第一個不同的欄位（沒有不同回傳 null）。 */
export const metaDiff = (a: RunMeta, b: RunMeta): string | null => {
  const k = META_KEYS.find((x) => a[x] !== b[x]);
  return k ? `${k}：${String(a[k])} vs ${String(b[k])}` : null;
};
export const metaOf = (m: RunMeta): RunMeta => Object.fromEntries(META_KEYS.map((k) => [k, m[k]])) as unknown as RunMeta;

/** 一段的內部一致性（局數、雜湊格式、勝場、摘要）。 */
export function segmentProblem(name: string, s: Segment | undefined): string | null {
  if (!s || !Array.isArray(s.games)) return `${name}: 不是有效的段`;
  if (s.games.length === 0) return `${name}: 0 局`;
  if (!Number.isInteger(s.start ?? 0) || (s.start ?? 0) < 0) return `${name}: 起始局號不對`;
  for (const [i, g] of s.games.entries()) {
    if (!g || !HEX64.test(g.a) || !HEX64.test(g.r)) return `${name}: 第 ${(s.start ?? 0) + i} 局的雜湊格式不對`;
    if (!(g.n > 0)) return `${name}: 第 ${(s.start ?? 0) + i} 局沒有任何行動`;
    if (g.w !== 'good' && g.w !== 'evil') return `${name}: 第 ${(s.start ?? 0) + i} 局沒有勝負`;
  }
  if (s.evilWins !== s.games.filter((g) => g.w === 'evil').length) return `${name}: 紅方勝場和逐局勝負對不上`;
  if (s.digest !== segmentDigest(s.games)) return `${name}: 摘要和逐局雜湊對不上`;
  return null;
}

/** 整份集合是不是預期的那一份（設定清單、起始局號、局數）。 */
export function expectProblem(run: RunFile, expect: Expect): string | null {
  const names = configsOf(run);
  if (names.length === 0) return '沒有任何設定（空集合）';
  for (const name of names) {
    const p = segmentProblem(name, seg(run, name));
    if (p) return p;
    if (expect.start !== undefined && (seg(run, name).start ?? 0) !== expect.start) return `${name}: 起始局號 ${seg(run, name).start ?? 0}，預期 ${expect.start}`;
    if (expect.games !== undefined && seg(run, name).games.length !== expect.games) return `${name}: ${seg(run, name).games.length} 局，預期 ${expect.games}`;
  }
  if (expect.configs) {
    const missing = expect.configs.filter((c) => !names.includes(c));
    const extra = names.filter((c) => !expect.configs!.includes(c));
    if (missing.length || extra.length) return `設定集合不同：缺 [${missing.join(', ')}]、多 [${extra.join(', ')}]`;
  }
  if (expect.strict) {
    const p = metaProblem(run._meta);
    if (p) return p;
  }
  return null;
}

/** 把分片或格子接成一份；任何問題都丟例外。`parts` 的 `file` 只用在錯誤訊息。 */
export function mergeRuns(parts: readonly { file: string; run: RunFile }[], expect: Expect = {}): RunFile {
  if (parts.length === 0) throw new Error('沒有任何輸入檔');
  let meta: RunMeta | undefined;
  for (const { file, run } of parts) {
    if (!run || typeof run !== 'object' || Array.isArray(run)) throw new Error(`${file}: 不是有效的輸出`);
    const names = configsOf(run);
    if (names.length === 0) throw new Error(`${file}: 沒有任何設定（空檔）`);
    for (const name of names) {
      const p = segmentProblem(name, seg(run, name));
      if (p) throw new Error(`${file}: ${p}`);
    }
    if (expect.strict) {
      const p = metaProblem(run._meta);
      if (p) throw new Error(`${file}: ${p}`);
      if (meta && !sameMeta(meta, run._meta!)) throw new Error(`${file}: 來源和其他檔不同（不同版本、種子或工具跑出來的格子混在一起）`);
    }
    meta = meta ?? run._meta;
  }
  const merged: RunFile = {};
  if (meta && parts.every((x) => x.run._meta && sameMeta(meta!, x.run._meta))) merged._meta = meta;
  for (const name of [...new Set(parts.flatMap((x) => configsOf(x.run)))]) {
    const segs = parts.filter((x) => x.run[name]).map((x) => ({ file: x.file, s: seg(x.run, name) })).sort((a, b) => (a.s.start ?? 0) - (b.s.start ?? 0));
    let next = segs[0].s.start ?? 0;
    for (const { file, s } of segs) {
      const st = s.start ?? 0;
      if (st < next) throw new Error(`${name}: 局號重複（${file} 從第 ${st} 局起，前面已經到第 ${next - 1} 局）`);
      if (st > next) throw new Error(`${name}: 缺局（期待第 ${next} 局，${file} 從第 ${st} 局起）`);
      next += s.games.length;
    }
    const games = segs.flatMap((x) => x.s.games);
    merged[name] = { evilWins: segs.reduce((n, x) => n + x.s.evilWins, 0), games, digest: segmentDigest(games), start: segs[0].s.start ?? 0 };
  }
  const p = expectProblem(merged, expect);
  if (p) throw new Error(p);
  return merged;
}

export interface CompareResult {
  /** 不一致的格數；資料本身不合格時丟例外，不會回傳。 */
  bad: number;
  /** 真的比到的格數。 */
  compared: number;
  /** 每個設定：比到幾格、哪些局號不一致。 */
  perConfig: { name: string; compared: number; diff: number[] }[];
}

/**
 * 逐設定、逐局比行動串與紀錄。`overlap`：兩份局號範圍不同時只比重疊的部分（只給非嚴格的抽樣用；嚴格模式不准）。
 * 兩邊設定集合不同、任何一邊是空的、比到 0 格、嚴格模式下來源不合格或種子／工具不同 → 丟例外。
 */
export function compareRuns(A: RunFile, B: RunFile, expect: Expect = {}, overlap = false): CompareResult {
  if (expect.strict && overlap) throw new Error('嚴格模式不能用 --overlap');
  for (const [label, run] of [['A', A], ['B', B]] as const) {
    const p = expectProblem(run, overlap ? { strict: expect.strict } : expect);
    if (p) throw new Error(`${label}: ${p}`);
  }
  if (expect.strict) {
    if (A._meta!.seed !== B._meta!.seed) throw new Error(`種子不同：${A._meta!.seed} vs ${B._meta!.seed}`);
    if (A._meta!.toolHash !== B._meta!.toolHash) throw new Error('兩邊用的驗證工具不同（toolHash）');
    if (A._meta!.node !== B._meta!.node) throw new Error(`Node 版本不同：${A._meta!.node} vs ${B._meta!.node}`);
    if (A._meta!.envHash !== B._meta!.envHash) throw new Error('兩邊的執行環境不同（envHash）');
    // tuningHash 不要求相同：之後退場調參鍵的候選，預設表本來就會少鍵；它記在兩邊的 manifest 裡供人核對。
  }
  const na = configsOf(A);
  const nb = configsOf(B);
  const onlyA = na.filter((c) => !nb.includes(c));
  const onlyB = nb.filter((c) => !na.includes(c));
  if (onlyA.length || onlyB.length) throw new Error(`兩邊的設定集合不同：只在 A [${onlyA.join(', ')}]、只在 B [${onlyB.join(', ')}]`);
  const perConfig: CompareResult['perConfig'] = [];
  for (const name of na) {
    const a = seg(A, name);
    const b = seg(B, name);
    const sa = a.start ?? 0;
    const sb = b.start ?? 0;
    if (!overlap && (sa !== sb || a.games.length !== b.games.length)) {
      throw new Error(`${name}: 局號範圍不同（A ${sa}–${sa + a.games.length - 1}、B ${sb}–${sb + b.games.length - 1}）`);
    }
    const off = Math.max(sa, sb);
    const end = Math.min(sa + a.games.length, sb + b.games.length);
    if (end <= off) throw new Error(`${name}: 兩邊沒有重疊的局`);
    const diff: number[] = [];
    for (let g = off; g < end; g++) if (a.games[g - sa].a !== b.games[g - sb].a || a.games[g - sa].r !== b.games[g - sb].r) diff.push(g);
    perConfig.push({ name, compared: end - off, diff });
  }
  const compared = perConfig.reduce((n, x) => n + x.compared, 0);
  if (compared === 0) throw new Error('沒有比到任何一格');
  if (!overlap && expect.configs && expect.games !== undefined && compared !== expect.configs.length * expect.games) {
    throw new Error(`比到 ${compared} 格，預期 ${expect.configs.length * expect.games}`);
  }
  return { bad: perConfig.reduce((n, x) => n + x.diff.length, 0), compared, perConfig };
}

// ── 冷啟動的格子：對 manifest、對檔名、對自己記的設定與局號 ──────────────────────────────

export const cellFileName = (configIndex: number, game: number): string => `c${String(configIndex).padStart(2, '0')}_g${String(game).padStart(5, '0')}.json`;
const CELL_NAME = /^c(\d{2})_g(\d{5})\.json$/;

/** manifest 本身合不合格。 */
export function manifestProblem(m: Manifest | undefined): string | null {
  if (!m || typeof m !== 'object') return 'manifest 不是物件';
  const p = metaProblem(m);
  if (p) return `manifest: ${p}`;
  if (!Number.isInteger(m.start) || m.start < 0 || !Number.isInteger(m.games) || m.games <= 0) return 'manifest: 局號範圍不對';
  if (!Array.isArray(m.configs) || m.configs.length === 0 || new Set(m.configs).size !== m.configs.length) return 'manifest: 設定清單不對';
  return null;
}

/** 兩份 manifest 第一個不同的地方（續跑時「目錄裡的」對「這一次算出來的」）；相同回傳 null。 */
export function manifestDiff(stored: Manifest, current: Manifest): string | null {
  const d = metaDiff(stored, current);
  if (d) return d;
  if (stored.start !== current.start || stored.games !== current.games) return `範圍：${stored.start}+${stored.games} vs ${current.start}+${current.games}`;
  if (JSON.stringify(stored.configs) !== JSON.stringify(current.configs)) return '設定清單不同';
  return null;
}

/** 一個格檔合不合格：檔名 ↔ manifest 的位置 ↔ 格檔自己記的設定與局號 ↔ 內容，來源要等於 manifest。 */
export function cellProblem(fileName: string, run: RunFile | undefined, manifest: Manifest): string | null {
  const m = CELL_NAME.exec(fileName);
  if (!m) return '檔名不是格檔';
  const idx = Number(m[1]);
  const game = Number(m[2]);
  const config = manifest.configs[idx];
  if (config === undefined) return `檔名的設定編號 ${idx} 不在 manifest`;
  if (game < manifest.start || game >= manifest.start + manifest.games) return `檔名的局號 ${game} 不在 manifest 的範圍`;
  if (!run || typeof run !== 'object' || Array.isArray(run)) return '不是有效的輸出';
  const mp = metaProblem(run._meta);
  if (mp) return mp;
  const d = metaDiff(run._meta!, manifest);
  if (d) return `來源和 manifest 不同（${d}）`;
  const c = run._cell;
  if (!c || typeof c.config !== 'string' || !Number.isInteger(c.game)) return '格檔沒有記自己的設定與局號（_cell）';
  if (c.config !== config || c.game !== game) return `格檔記的是 ${c.config} 第 ${c.game} 局，檔名是 ${config} 第 ${game} 局`;
  const names = configsOf(run);
  if (names.length !== 1 || names[0] !== config) return `格檔的內容是 [${names.join(', ')}]，應該只有 ${config}`;
  const s = seg(run, config);
  const sp = segmentProblem(config, s);
  if (sp) return sp;
  if ((s.start ?? 0) !== game || s.games.length !== 1) return `格檔的內容是第 ${s.start ?? 0} 局起 ${s.games.length} 局，應該是第 ${game} 局 1 局`;
  return null;
}

/** 預期的全部格檔名（照設定、局號）。 */
export function expectedCells(manifest: Manifest): { name: string; config: string; game: number }[] {
  return manifest.configs.flatMap((config, ci) => Array.from({ length: manifest.games }, (_, i) => ({ name: cellFileName(ci, manifest.start + i), config, game: manifest.start + i })));
}

/**
 * 續跑前的盤點：目錄裡現有的格檔逐一驗（`load` 讀不到或解析失敗回傳 undefined）。
 * `bad` = 不合格的檔（非空但壞掉、別的版本、檔名對不上、不認得的檔）；`missing` = 還沒有的格。有 `bad` 時不能把它們當成已完成。
 */
export function planCells(existing: readonly string[], load: (name: string) => RunFile | undefined, manifest: Manifest): {
  missing: { name: string; config: string; game: number }[];
  bad: { name: string; why: string }[];
} {
  const expected = expectedCells(manifest);
  const want = new Set(expected.map((x) => x.name));
  const bad: { name: string; why: string }[] = [];
  const ok = new Set<string>();
  for (const name of existing) {
    if (!want.has(name)) { bad.push({ name, why: '不在這次執行的預期格檔裡' }); continue; }
    const why = cellProblem(name, load(name), manifest);
    if (why) bad.push({ name, why }); else ok.add(name);
  }
  return { missing: expected.filter((x) => !ok.has(x.name)), bad };
}

/** 把一次執行的全部格子接成 cold.json 的內容；任何一格不合格、缺格、多檔都丟例外。 */
export function mergeCells(cells: readonly { file: string; run: RunFile | undefined }[], manifest: Manifest): RunFile {
  const mp = manifestProblem(manifest);
  if (mp) throw new Error(mp);
  const plan = planCells(cells.map((x) => x.file), (name) => cells.find((x) => x.file === name)?.run, manifest);
  if (plan.bad.length) throw new Error(`${plan.bad[0].name}: ${plan.bad[0].why}（共 ${plan.bad.length} 個不合格的檔）`);
  if (plan.missing.length) throw new Error(`缺 ${plan.missing.length} 格，第一格：${plan.missing[0].config} 第 ${plan.missing[0].game} 局`);
  if (new Set(cells.map((x) => x.file)).size !== cells.length) throw new Error('格檔名重複');
  const merged = mergeRuns(cells.map((x) => {
    const run: RunFile = { ...x.run! };
    delete run._cell;
    return { file: x.file, run };
  }), { strict: true, configs: manifest.configs, start: manifest.start, games: manifest.games });
  merged._meta = metaOf(manifest);
  return merged;
}

/** 完成回條對不對得上：cold.json 的雜湊、格數、來源。 */
export function receiptProblem(coldSha256: string, cold: RunFile, receipt: Receipt | undefined): string | null {
  if (!receipt || typeof receipt !== 'object') return '沒有完成回條（DONE.json）';
  const mp = manifestProblem(receipt.manifest);
  if (mp) return `回條的 ${mp}`;
  if (receipt.coldSha256 !== coldSha256) return '回條記的 cold.json 雜湊和實際不同';
  if (receipt.cells !== receipt.manifest.configs.length * receipt.manifest.games) return '回條的格數不是 設定數 × 局數';
  if (!cold._meta) return 'cold.json 沒有來源';
  const d = metaDiff(cold._meta, receipt.manifest);
  if (d) return `cold.json 的來源和回條不同（${d}）`;
  return expectProblem(cold, { strict: true, configs: receipt.manifest.configs, start: receipt.manifest.start, games: receipt.manifest.games });
}
