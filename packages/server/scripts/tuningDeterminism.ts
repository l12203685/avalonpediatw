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
import { FIXED_CONFIGS, compareRuns, configsOf, mergeRuns, type Expect, type GameRow, type RunFile, type RunMeta, type Segment } from './wave0Check';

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
  const res = compareRuns(A, B, expect, partial);
  for (const [label, f, run] of [['A', fa, A], ['B', fb, B]] as const) {
    const m = run._meta;
    console.log(`${label} ${f}\n  檔案 sha256=${sha(fs.readFileSync(f, 'utf8'))}\n  來源 ${m ? `seed=${m.seed} commit=${m.commit} srcHash=${m.srcHash} toolHash=${m.toolHash} srcDirty=${m.srcDirty} node=${m.node}` : '（沒有）'}`);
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
  const ci = argv.indexOf('--compare');
  if (ci >= 0) {
    process.exit(compare(argv[ci + 1], argv[ci + 2], opt('--trace-a', ''), opt('--trace-b', ''), argv.includes('--overlap'), expect) === 0 ? 0 : 1);
  }
  const games = Number.parseInt(opt('--games', '200'), 10);
  // `--start N`：從第 N 局起跑（分片平行用；種子只看局號，所以分片接起來跟一次跑完逐局相同）。
  const start = Number.parseInt(opt('--start', '0'), 10);
  const seed = opt('--seed', '20261205');
  const out = opt('--out', '');
  const only = opt('--only', '');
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
    if (only && !only.split(",").some((p) => name.startsWith(p))) continue;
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
  if (configsOf(result).length === 0) throw new Error(`沒有任何設定符合 --only ${only}`);
  // 來源：冷啟動腳本算好後用環境變數傳進來（這支程式打包後不在 git 工作區裡跑，自己查不到）。
  const meta: RunMeta = {
    seed,
    commit: process.env.W0_COMMIT ?? 'unknown',
    srcHash: process.env.W0_SRC_HASH ?? 'unknown',
    toolHash: process.env.W0_TOOL_HASH ?? 'unknown',
    srcDirty: process.env.W0_SRC_DIRTY !== '0',
    node: process.version,
  };
  result._meta = meta;
  if (out) fs.writeFileSync(out, JSON.stringify(result));
}

// 匯入的模組（騎士名冊等）會留下計時器，跑完要明確結束。
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
