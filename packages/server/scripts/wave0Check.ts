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
}
export type RunFile = { _meta?: RunMeta } & Record<string, Segment | RunMeta | undefined>;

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
const sha = (x: string): string => crypto.createHash('sha256').update(x).digest('hex');
export const segmentDigest = (games: readonly GameRow[]): string => sha(games.map((x) => x.a + x.r).join(','));

export function configsOf(run: RunFile): string[] {
  return Object.keys(run).filter((k) => k !== '_meta');
}
const seg = (run: RunFile, name: string): Segment => run[name] as Segment;

/** 來源欄位齊全、沒有 unknown、工作區乾淨；有問題回傳說明，沒問題回傳 null。 */
export function metaProblem(meta: RunMeta | undefined): string | null {
  if (!meta) return '沒有來源（_meta）';
  for (const k of ['seed', 'commit', 'srcHash', 'toolHash', 'node'] as const) {
    const v = meta[k];
    if (typeof v !== 'string' || v === '' || v === 'unknown') return `來源欄位 ${k} 缺或 unknown`;
  }
  if (!/^[0-9a-f]{40}$/.test(meta.commit)) return `commit 不是完整 40 碼：${meta.commit}`;
  if (!HEX64.test(meta.srcHash) || !HEX64.test(meta.toolHash)) return 'srcHash／toolHash 不是 sha256';
  if (meta.srcDirty !== false) return '原始碼工作區不乾淨（srcDirty）';
  return null;
}

export const sameMeta = (a: RunMeta, b: RunMeta): boolean =>
  a.seed === b.seed && a.commit === b.commit && a.srcHash === b.srcHash && a.toolHash === b.toolHash && a.srcDirty === b.srcDirty && a.node === b.node;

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
