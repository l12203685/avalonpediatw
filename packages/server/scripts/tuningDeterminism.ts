/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 開關整併的「行為逐一相同」檢查（`docs/ai/tuning_audit.md` 第一階段）。
 *
 *   pnpm --filter @avalon/server exec tsx scripts/tuningDeterminism.ts [--games 200] [--seed 20261205] [--out hashes.json] [--only default] [--flag NAME=V ...]
 *
 * 用固定種子讓 10 人局自我對打，每一局把完整的 V2 對局紀錄（派隊、投票、任務牌、湖、刺殺）去掉時間與房號後做雜湊。
 * 刪開關之前、之後各跑一次，兩份輸出逐局一樣 = 預設行為逐一相同（勝率、每一個決定都一樣）。
 *
 * 跑的設定（每一種 N 局，同一組種子）：
 *   - `default`：正式預設（`getDefaultAgentTuning()`，含環境變數；跑的時候不要設 AVALON_TUNING_*）；
 *   - `human:<type>`：四種真人桌的讀法（`humanProfile.tuningForOpponent`）；
 *   - `knights`：擂台名冊上每一位 AI騎士 輪流坐滿 10 個座位（`createKnightAgent`，含殘差層）；
 *   - `exploiter:<id>`：聯賽的每一個剝削者（`resolveExploiterTuning`）對正式預設。
 * 每一個決定都在照局面算的種子底下跑（同 `selfPlayStrength.ts`），所以兩次執行可以逐局比較。
 *
 * Wave 0（#433）加上「完整行動順序」：每一位機器人每一次被問（提議、投票、任務牌、選湖、宣告）都依呼叫順序記下
 * （誰、哪個方法、階段、第幾局、答案），整串做完整 64 碼 sha256；`--trace 檔案` 另存每一局的完整行動串（JSONL），
 * 方便找出第一個不同的動作。比較兩次執行：
 *
 *   tsx scripts/tuningDeterminism.ts --compare base.json cand.json [--trace-a base.jsonl --trace-b cand.jsonl]
 *
 * `--overlap`：兩份局號範圍不同時只比重疊的局（冷啟動抽樣對整份基準）。`--only a,b`：只跑名稱以這些字開頭的設定。
 * 冷啟動對照（每一格＝一種設定的一局，各開一個全新的程序，沒有任何先前的局）：`scripts/wave0_cold.sh`。
 * `--strict --expect-start N --expect-games M`（合併與比較）：每一份都要帶來源（種子、提交、原始碼樹雜湊、工具雜湊、工作區乾淨），
 * 設定要剛好是固定的 12 種、局號要剛好是 N 起 M 局；缺格、重複、空檔、不同版本或種子混在一起、比到的格數不對都會失敗（`scripts/wave0Check.ts`）。
 * 逐設定、逐局比對行動串雜湊與紀錄雜湊；有不同就列出第一局、第一個不同的動作（需要兩份 trace）。全部一致時結束碼 0，否則 1。
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { getDefaultAgentTuning, parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';
import { seededRandom, withSeededRandom } from '../src/ai/benchmark/agreement';
import { OPPONENT_TYPES, tuningForOpponent } from '../src/ai/humanProfile';
import { createKnightAgent, listKnights } from '../src/arena/knights';
import { EXPLOITER_PROFILES, resolveExploiterTuning } from '../src/ai/league/exploiterProfiles';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../src/ai/types';
import * as path from 'path';
import {
  FIXED_CONFIGS, compareRuns, configsOf, manifestDiff, manifestProblem, mergeCells, mergeRuns, planCells, receiptProblem,
  type Expect, type GameRow, type Manifest, type Receipt, type RunFile, type RunMeta, type Segment,
} from './wave0Check';

type Factory = (agentId: string, role: string, team: 'good' | 'evil') => HeuristicAgent;

/** 角色在開局才知道：開局時用工廠建出真正的機器人；每一個決定照局面種子跑。 */
class SeededAgent implements AvalonAgent {
  readonly agentType = 'heuristic' as const;
  private inner: HeuristicAgent | null = null;
  gameSeed = '';
  /** 這一局所有機器人共用的行動串（依呼叫順序）。 */
  log: unknown[] = [];
  /** 每一個決定抽了幾次亂數（只進 `--trace`，不進雜湊；用來找「快取命中少抽亂數」這類殘留）。 */
  draws: number[] = [];
  private counted<T>(seed: string, fn: () => T): T {
    return withSeededRandom(seed, () => {
      const r = Math.random;
      let n = 0;
      Math.random = () => { n++; return r(); };
      try { return fn(); } finally { Math.random = r; this.draws.push(n); }
    });
  }
  constructor(readonly agentId: string, private readonly factory: Factory) {}
  private rec<T>(method: string, obs: PlayerObservation, out: T, extra?: unknown): T {
    this.log.push([this.agentId, method, obs.gamePhase, obs.currentRound, obs.failCount, extra ?? null, out]);
    return out;
  }
  private seedFor(obs: PlayerObservation, extra = ''): string {
    return [this.gameSeed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`, `V${obs.voteHistory.length}`,
      `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`, obs.proposedTeam.join(','), extra].join('|');
  }
  onGameStart(obs: PlayerObservation): void {
    this.inner = this.factory(this.agentId, obs.myRole, obs.myTeam === 'evil' ? 'evil' : 'good');
    this.inner.onGameStart(obs);
  }
  act(obs: PlayerObservation): AgentAction {
    return this.rec('act', obs, this.counted(this.seedFor(obs), () => this.inner!.act(obs)));
  }
  pickLakeTarget(obs: PlayerObservation, validTargets?: readonly string[]): string {
    return this.rec('lake', obs, this.counted(this.seedFor(obs, 'lake'), () => this.inner!.pickLakeTarget(obs, validTargets)), validTargets ?? null);
  }
  declareLake(obs: PlayerObservation, targetId: string, trueFaction: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    return this.rec('claim', obs, this.counted(this.seedFor(obs, `claim-${targetId}`), () => this.inner!.declareLake(obs, targetId, trueFaction)), [targetId, trueFaction ?? null]);
  }
  onGameEnd(obs: PlayerObservation, won: boolean): void {
    this.inner?.onGameEnd(obs, won);
  }
}

const VOLATILE = new Set(['playedAt', 'totalDurationMs', 'roomId', 'id', 'gameId', 'createdAt', 'updatedAt', 'startedAt', 'endedAt', 'finishedAt', 'timestamp', 'time', 'ts', 'date', 'durationMs']);

function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) if (!VOLATILE.has(k)) out[k] = stable((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

const sha = (x: string): string => crypto.createHash('sha256').update(x).digest('hex');

/** 允許存在的環境變數；冷啟動的格子在 `env -i` 底下跑，其他任何變數（尤其 AVALON_TUNING_*）出現就拒跑。 */
const ENV_FIXED = ['TZ', 'LANG', 'W0_COMMIT', 'W0_SRC_HASH', 'W0_TOOL_HASH', 'W0_SRC_DIRTY'];
const ENV_IGNORED = ['PATH', 'HOME', 'PWD', 'OLDPWD', 'SHLVL', '_'];

/** 嚴格的環境檢查：只准固定的幾個變數，TZ 要是 UTC。回傳環境指紋。 */
function guardedEnvHash(): string {
  const extra = Object.keys(process.env).filter((k) => !ENV_FIXED.includes(k) && !ENV_IGNORED.includes(k)).sort();
  if (extra.length) throw new Error(`環境裡有不在允許清單的變數（會不會改行為無法保證，拒跑）：${extra.join(', ')}`);
  if (process.env.TZ !== 'UTC') throw new Error('TZ 要固定成 UTC');
  for (const k of ENV_FIXED) if (!process.env[k]) throw new Error(`缺環境變數 ${k}`);
  // 指紋只算會影響行為的固定值；W0_* 是來源標記，各自已經是 manifest 的欄位（基準和候選的提交本來就不同）。
  return sha(JSON.stringify(['TZ', 'LANG'].map((k) => [k, process.env[k]])));
}

/** 這個程序的來源：打包檔（或腳本）自己的雜湊、實際生效的預設調參雜湊、環境指紋。`guard` = 冷啟動的嚴格模式。 */
function currentMeta(seed: string, guard: boolean): RunMeta {
  const t = getDefaultAgentTuning() as unknown as Record<string, unknown>;
  return {
    seed,
    commit: process.env.W0_COMMIT ?? 'unknown',
    srcHash: process.env.W0_SRC_HASH ?? 'unknown',
    toolHash: process.env.W0_TOOL_HASH ?? 'unknown',
    srcDirty: process.env.W0_SRC_DIRTY !== '0',
    node: process.version,
    bundleHash: crypto.createHash('sha256').update(fs.readFileSync(process.argv[1])).digest('hex'),
    tuningHash: sha(JSON.stringify(Object.keys(t).sort().map((k) => [k, t[k]]))),
    envHash: guard ? guardedEnvHash() : 'unknown',
  };
}

const readJson = <T>(file: string): T | undefined => {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return text.trim() === '' ? undefined : (JSON.parse(text) as T);
  } catch { return undefined; }
};
/** 先寫暫存檔再改名：中斷時不會留下半份。 */
const writeAtomic = (file: string, text: string): void => { fs.writeFileSync(`${file}.tmp`, text); fs.renameSync(`${file}.tmp`, file); };

/** 冷啟動目錄的 manifest（RUN.json）；不合格就丟例外。 */
function loadManifest(dir: string): Manifest {
  const m = readJson<Manifest>(path.join(dir, 'RUN.json'));
  const p = manifestProblem(m);
  if (p) throw new Error(`${dir}/RUN.json: ${p}`);
  return m!;
}

/** 比較兩次執行（`--compare`）：逐設定、逐局比行動串與紀錄；回傳不一致的局數。資料不合格（空、缺格、來源不符…）時丟例外。 */
function compare(fa: string, fb: string, ta: string, tb: string, partial: boolean, expect: Expect): number {
  const A = JSON.parse(fs.readFileSync(fa, 'utf8')) as RunFile;
  const B = JSON.parse(fs.readFileSync(fb, 'utf8')) as RunFile;
  const traces = (f: string): Map<string, unknown[]> => {
    const m = new Map<string, unknown[]>();
    if (!f) return m;
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line) continue;
      const o = JSON.parse(line) as { c: string; g: number; log: unknown[] };
      m.set(`${o.c}#${o.g}`, o.log);
    }
    return m;
  };
  const TA = traces(ta);
  const TB = traces(tb);
  if (expect.strict) {
    // 嚴格模式：兩邊的 cold.json 旁邊都要有對得上的完成回條（失敗或中斷的執行不會有）。
    for (const [label, f, run] of [['A', fa, A], ['B', fb, B]] as const) {
      const p = receiptProblem(sha(fs.readFileSync(f, 'utf8')), run, readJson<Receipt>(path.join(path.dirname(f), 'DONE.json')));
      if (p) throw new Error(`${label} ${f}: ${p}`);
    }
  }
  const res = compareRuns(A, B, expect, partial);
  for (const [label, f, run] of [['A', fa, A], ['B', fb, B]] as const) {
    const m = run._meta;
    console.log(`${label} ${f}\n  檔案 sha256=${sha(fs.readFileSync(f, 'utf8'))}\n  來源 ${m ? JSON.stringify(m) : '（沒有）'}`);
  }
  for (const { name, compared, diff } of res.perConfig) {
    console.log(`${name.padEnd(36)} 一致 ${compared - diff.length}/${compared}` + (diff.length ? `  不一致局：${diff.slice(0, 10).join(',')}${diff.length > 10 ? '…' : ''}` : ''));
    if (diff.length) {
      const gn = diff[0];
      const la = TA.get(`${name}#${gn}`);
      const lb = TB.get(`${name}#${gn}`);
      if (la && lb) {
        let i = 0;
        while (i < la.length && i < lb.length && JSON.stringify(la[i]) === JSON.stringify(lb[i])) i++;
        console.log(`  第 ${gn} 局第一個不同的動作 #${i}（共 ${la.length}／${lb.length} 個）：\n    A ${JSON.stringify(la[i] ?? null)}\n    B ${JSON.stringify(lb[i] ?? null)}`);
      }
    }
  }
  console.log(`比了 ${res.compared} 格（${res.perConfig.length} 種設定）${expect.strict ? '，嚴格模式' : ''}`);
  console.log(res.bad === 0 ? '全部一致（行動順序與紀錄逐位元相同）' : `不一致 ${res.bad} 局`);
  return res.bad;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const opt = (name: string, def: string): string => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };
  // `--strict`：要有完整來源而且集合完整（見 wave0Check.ts）；預期的設定預設是固定的 12 種，`--expect-start`／`--expect-games` 給局號範圍。
  const strict = argv.includes('--strict');
  const expect: Expect = {
    strict,
    configs: strict ? FIXED_CONFIGS : undefined,
    start: argv.includes('--expect-start') ? Number.parseInt(opt('--expect-start', '0'), 10) : undefined,
    games: argv.includes('--expect-games') ? Number.parseInt(opt('--expect-games', '0'), 10) : undefined,
  };
  if (strict && (expect.start === undefined || expect.games === undefined) && (argv.includes('--merge') || argv.includes('--compare'))) {
    throw new Error('--strict 要同時給 --expect-start 和 --expect-games');
  }
  // `--merge out.json a.json b.json …`（或目錄）：把分片（`--start`）接成一份，照局號排好。
  const mi = argv.indexOf('--merge');
  if (mi >= 0) {
    const rest = argv.slice(mi + 1);
    const cut = rest.findIndex((x) => x.startsWith('--'));
    const [outFile, ...given] = cut >= 0 ? rest.slice(0, cut) : rest;
    // 給的是目錄就接裡面所有的 .json（冷啟動對照一萬多格，命令列放不下）。
    const files = given.flatMap((f) => (fs.statSync(f).isDirectory() ? fs.readdirSync(f).filter((n) => n.endsWith('.json')).sort().map((n) => `${f}/${n}`) : [f]));
    const parts = files.map((file) => {
      const text = fs.readFileSync(file, 'utf8');
      if (text.trim() === '') throw new Error(`${file}: 空檔`);
      return { file, run: JSON.parse(text) as RunFile };
    });
    const merged = mergeRuns(parts, expect);
    for (const name of configsOf(merged)) {
      const sg = merged[name] as Segment;
      console.log(`${name.padEnd(36)} games=${sg.games.length} evilWins=${sg.evilWins} digest=${sg.digest.slice(0, 16)}`);
    }
    console.log(`接了 ${parts.length} 個檔${expect.strict ? '，嚴格模式' : ''}`);
    fs.writeFileSync(outFile, JSON.stringify(merged));
    return;
  }
  // ── 冷啟動（`scripts/wave0_cold.sh` 用）────────────────────────────────────────────
  // `--fingerprint --seed S --start N --games M`：印出這一次執行的 manifest（嚴格環境）。
  if (argv.includes('--fingerprint')) {
    const m: Manifest = { ...currentMeta(opt('--seed', ''), true), start: Number.parseInt(opt('--start', '0'), 10), games: Number.parseInt(opt('--games', '0'), 10), configs: [...FIXED_CONFIGS] };
    const p = manifestProblem(m);
    if (p) throw new Error(p);
    process.stdout.write(JSON.stringify(m));
    return;
  }
  // `--check-manifest DIR`：stdin 是這一次算出來的 manifest；目錄裡已經有 RUN.json 就要完全相同。
  const cm = argv.indexOf('--check-manifest');
  if (cm >= 0) {
    const dir = argv[cm + 1];
    const current = JSON.parse(fs.readFileSync(0, 'utf8')) as Manifest;
    const p = manifestProblem(current);
    if (p) throw new Error(p);
    const file = path.join(dir, 'RUN.json');
    if (fs.existsSync(file)) {
      const d = manifestDiff(loadManifest(dir), current);
      if (d) { console.error(`這個輸出目錄是別的版本／種子／範圍／工具／環境跑的，不能續跑：${d}`); process.exit(3); }
    } else {
      if (fs.readdirSync(path.join(dir, 'cells')).length > 0) { console.error('輸出目錄已經有格子但沒有 RUN.json（來源不明），請換一個新的目錄'); process.exit(3); }
      writeAtomic(file, JSON.stringify(current));
    }
    return;
  }
  // `--plan DIR [--quarantine SUB]`：驗目錄裡每一個現有的格檔，印出還要跑的格（設定\t局號\t檔名）。
  // 有不合格的檔（壞掉、別的版本、檔名對不上）就結束碼 4，除非給 `--quarantine`：把它們搬進去、當成還沒跑。
  const pl = argv.indexOf('--plan');
  if (pl >= 0) {
    const dir = argv[pl + 1];
    const manifest = loadManifest(dir);
    const cells = path.join(dir, 'cells');
    const existing = fs.readdirSync(cells).filter((n) => !n.endsWith('.tmp') && !n.endsWith('.err'));
    const plan = planCells(existing, (n) => readJson<RunFile>(path.join(cells, n)), manifest);
    if (plan.bad.length) {
      for (const b of plan.bad.slice(0, 20)) console.error(`不合格的格檔 ${b.name}: ${b.why}`);
      const q = opt('--quarantine', '');
      if (!q) { console.error(`共 ${plan.bad.length} 個不合格的格檔；確認後用 W0_REQUEUE_BAD=1 搬開重跑，或換新目錄`); process.exit(4); }
      fs.mkdirSync(q, { recursive: true });
      for (const b of plan.bad) fs.renameSync(path.join(cells, b.name), path.join(q, b.name));
      console.error(`已把 ${plan.bad.length} 個不合格的格檔搬到 ${q}`);
    }
    const again = plan.bad.length ? planCells(fs.readdirSync(cells).filter((n) => n.endsWith('.json')), (n) => readJson<RunFile>(path.join(cells, n)), manifest) : plan;
    process.stdout.write(again.missing.map((x) => `${x.config}\t${x.game}\t${path.join(cells, x.name)}\n`).join(''));
    return;
  }
  // `--merge-cells DIR`：全部格子驗過後接成 cold.json，再寫完成回條 DONE.json（兩個都是先寫暫存檔再改名）。
  const mc = argv.indexOf('--merge-cells');
  if (mc >= 0) {
    const dir = argv[mc + 1];
    const manifest = loadManifest(dir);
    const d = manifestDiff(manifest, { ...currentMeta(manifest.seed, true), start: manifest.start, games: manifest.games, configs: [...FIXED_CONFIGS] });
    if (d) throw new Error(`合併用的程式和這個目錄的 manifest 不同：${d}`);
    const cells = path.join(dir, 'cells');
    const files = fs.readdirSync(cells).filter((n) => !n.endsWith('.err'));
    const merged = mergeCells(files.map((file) => ({ file, run: readJson<RunFile>(path.join(cells, file)) })), manifest);
    for (const name of configsOf(merged)) {
      const sg = merged[name] as Segment;
      console.log(`${name.padEnd(36)} games=${sg.games.length} evilWins=${sg.evilWins} digest=${sg.digest.slice(0, 16)}`);
    }
    const text = JSON.stringify(merged);
    writeAtomic(path.join(dir, 'cold.json'), text);
    const receipt: Receipt = { manifest, coldSha256: sha(text), cells: files.length, finishedAt: new Date().toISOString() };
    writeAtomic(path.join(dir, 'DONE.json'), JSON.stringify(receipt));
    console.log(`接了 ${files.length} 格，cold.json sha256=${receipt.coldSha256}`);
    return;
  }
  const ci = argv.indexOf('--compare');
  if (ci >= 0) {
    process.exit(compare(argv[ci + 1], argv[ci + 2], opt('--trace-a', ''), opt('--trace-b', ''), argv.includes('--overlap'), expect) === 0 ? 0 : 1);
  }
  const gamesArg = Number.parseInt(opt('--games', '200'), 10);
  // `--start N`：從第 N 局起跑（分片平行用；種子只看局號，所以分片接起來跟一次跑完逐局相同）。
  const startArg = Number.parseInt(opt('--start', '0'), 10);
  const seed = opt('--seed', '20261205');
  const out = opt('--out', '');
  // `--cell 設定 局號`：冷啟動的一格（設定名要完全相同、只跑一局、嚴格環境；輸出記下自己的設定與局號）。
  const cellAt = argv.indexOf('--cell');
  const cell = cellAt >= 0 ? { config: argv[cellAt + 1], game: Number.parseInt(argv[cellAt + 2], 10) } : null;
  if (cell && (!FIXED_CONFIGS.includes(cell.config) || !Number.isInteger(cell.game) || cell.game < 0)) throw new Error(`--cell 的設定或局號不對：${argv[cellAt + 1]} ${argv[cellAt + 2]}`);
  const cellMeta = cell ? currentMeta(seed, true) : null;
  const only = opt('--only', '');
  const games = cell ? 1 : gamesArg;
  const start = cell ? cell.game : startArg;
  if (cell && (only || argv.includes('--flag') || argv.includes('--games') || argv.includes('--start'))) throw new Error('--cell 不能和 --only／--flag／--games／--start 一起用');
  const trace = opt('--trace', '');
  if (trace) fs.writeFileSync(trace, '');
  // `--flag NAME[=V]`（可重複）：疊在每一種設定上（量「關掉某個開關會不會改變任何一局」）。
  const flags: Partial<AgentTuning> = {};
  argv.forEach((a, i) => { if (a === '--flag') Object.assign(flags, parseTuningFlag(argv[i + 1])); });
  const engine = new SelfPlayEngine();
  const base = { ...getDefaultAgentTuning(), ...flags };
  const plain = (t: AgentTuning): Factory => (id) => new HeuristicAgent(id, undefined, undefined, t);
  const configs: [string, (seat: number, game: number) => Factory][] = [['default', () => plain(base)]];
  for (const type of OPPONENT_TYPES) configs.push([`human:${type}`, () => plain(tuningForOpponent(type, base))]);
  const knights = listKnights();
  if (knights.length > 0) {
    configs.push(['knights', (seat, game) => {
      const k = knights[(seat + game) % knights.length];
      return (id, role, team) => createKnightAgent(id, k.id, role, team, flags, { residual: true });
    }]);
  }
  for (const ex of EXPLOITER_PROFILES) {
    configs.push([`exploiter:${ex.id}`, () => (id, role, team) => new HeuristicAgent(id, undefined, undefined, { ...resolveExploiterTuning(ex, role, team), ...flags })]);
  }
  const result: RunFile = {};
  const originalRandom = Math.random;
  const quiet = console.log;
  for (const [name, factoryFor] of configs) {
    if (cell ? name !== cell.config : only && !only.split(',').some((p) => name.startsWith(p))) continue;
    const rows: GameRow[] = [];
    let evilWins = 0;
    for (let g = start; g < start + games; g++) {
      const gameSeed = `${seed}|${g}`;
      const log: unknown[] = [];
      const draws: number[] = [];
      const agents = Array.from({ length: 10 }, (_, i) => new SeededAgent(`P${i + 1}`, factoryFor(i, g)));
      for (const a of agents) { a.gameSeed = gameSeed; a.log = log; a.draws = draws; }
      Math.random = seededRandom(`${gameSeed}|setup`);
      console.log = () => {};
      try {
        const r = await engine.runGame(agents, false);
        if (r.winner === 'evil') evilWins++;
        const actions = JSON.stringify(log);
        rows.push({
          a: sha(actions),
          r: sha(JSON.stringify(stable({ w: r.winner, q: r.questResults, k: r.merlinKilled, rec: r.v2Record }))),
          n: log.length,
          w: String(r.winner),
        });
        if (trace) fs.appendFileSync(trace, JSON.stringify({ c: name, g, log, draws }) + '\n');
      } finally {
        Math.random = originalRandom;
        console.log = quiet;
      }
      if (process.env.TD_PROGRESS) process.stderr.write(`${name} ${g + 1 - start}/${games}\n`);
    }
    const digest = sha(rows.map((x) => x.a + x.r).join(','));
    result[name] = { evilWins, games: rows, digest, start };
    console.log(`${name.padEnd(36)} games=${games} evilWins=${evilWins} actions=${rows.reduce((s, x) => s + x.n, 0)} digest=${digest.slice(0, 16)}`);
  }
  if (configsOf(result).length === 0) throw new Error(`沒有任何設定符合 ${cell ? `--cell ${cell.config}` : `--only ${only}`}`);
  if (cell) {
    // 名冊或剝削者清單要剛好是固定的 12 種，否則這一格的「設定」意義已經變了。
    const names = configs.map((x) => x[0]);
    if (JSON.stringify(names) !== JSON.stringify(FIXED_CONFIGS)) throw new Error(`設定清單和固定的 12 種不同：${names.join(', ')}`);
    result._cell = { config: cell.config, game: cell.game };
  }
  // 來源：提交、原始碼樹雜湊、工具雜湊由冷啟動腳本用環境變數傳進來（打包後不在 git 工作區裡跑，自己查不到）；
  // 打包檔雜湊、實際生效的預設調參雜湊、環境指紋是這個程序自己算的。
  result._meta = cellMeta ?? currentMeta(seed, false);
  if (out) writeAtomic(out, JSON.stringify(result));
}

// 匯入的模組（騎士名冊等）會留下計時器，跑完要明確結束。
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
