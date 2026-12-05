/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 刺殺時紅方全部開牌（站長 2026-12-05：「模擬的刺殺應該給所有紅方的位置和角色 不是只給夜間資訊」）：AI 刺客拿到全部紅方的角色
 * （`allEvilRoles`）跟只拿到座位（`allEvilIds`，誰是莫德雷德要猜）的刺中率與和真人同目標的比例。
 *
 * 三種寫法，同一個刺殺點逐點配對（刺殺是一局的最後一個動作，前面的局面不受刺客怎麼刺影響）：
 *   - `seats`：只有紅方座位（`allEvilRoles` 拿掉）——梅林看得到的紅要猜「兩位隊友中的一位」（`merlinSightFromAssassin` 的備援）、
 *     梅林的票／派隊／湖的讀法對每個紅方當莫德雷德取平均；
 *   - `roles`：全部紅方的角色（現行 harness 給的觀測）——梅林看得到的紅是確定的（刺客、莫甘娜、奧伯倫，莫德雷德除外），
 *     分層（`tierCandidates`、`doomedTierCandidates`、`visibleRedEvidence`）與讀法都用確定的角色；
 *   - `roles+model`：再加刺殺模型的「看得到的紅」特徵也改成梅林看得到的紅（`assassinSight71=7`）。
 *
 * 只有座位、角色、目標，沒有玩家名。
 *
 *   cd packages/server
 *   npx tsx scripts/assassinFullRedStudy.ts --human [--profile] [--out spots.jsonl]
 *   npx tsx scripts/assassinFullRedStudy.ts --selfplay N [--seed S] [--from K] [--out spots.jsonl]
 *   npx tsx scripts/assassinFullRedStudy.ts --summary a.jsonl [b.jsonl ...]
 *
 * `--profile`：刺客用模擬瓦／真人桌的設定（`tuningForOpponent('avgHuman')`）；不給 = 現行預設（基準線）。
 * 自我對打：十個座位都是現行預設的 HeuristicAgent（決策亂數照 (種子, 局, 座位, 局面)），刺殺點三種寫法各用一個新的刺客重算。
 */
import * as fs from 'fs';
import * as path from 'path';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../src/ai/AgentTuning';
import { tuningForOpponent } from '../src/ai/humanProfile';
import { replayGamesFromDataset } from '../src/ai/benchmark/datasetReplay';
import { buildReplayObservation, seatId, seatOfId } from '../src/ai/benchmark/replayObservation';
import { seededRandom, withSeededRandom } from '../src/ai/benchmark/agreement';
import { assassinatorRole } from '../src/game/assassinator';
import type { AgentAction, AvalonAgent, PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

export const VARIANTS = ['seats', 'roles', 'roles+model'] as const;
type Variant = typeof VARIANTS[number];

const base: AgentTuning = argv.includes('--profile') ? tuningForOpponent('avgHuman', DEFAULT_AGENT_TUNING) : { ...DEFAULT_AGENT_TUNING };
const TUNINGS: Record<Variant, AgentTuning> = {
  seats: base,
  roles: base,
  'roles+model': { ...base, assassinSight71: 7 },
};

/** 三種寫法各自的刺殺目標（座位 id）。 */
function targets(obs: PlayerObservation, seed: string): Record<Variant, string | null> {
  const out = {} as Record<Variant, string | null>;
  for (const v of VARIANTS) {
    const o: PlayerObservation = v === 'seats' ? { ...obs, allEvilRoles: undefined } : obs;
    const agent = new HeuristicAgent(o.myPlayerId, undefined, undefined, TUNINGS[v]);
    const a = withSeededRandom(seed, () => agent.act(o));
    out[v] = a.type === 'assassinate' ? a.targetId : null;
  }
  return out;
}

interface SpotRow { src: 'human' | 'self'; gi: number; merlin: number; human: number | null; seats: number | null; roles: number | null; 'roles+model': number | null }

function rowOf(src: SpotRow['src'], gi: number, merlin: number, human: number | null, t: Record<Variant, string | null>): SpotRow {
  const s = (id: string | null): number | null => (id ? seatOfId(id) : null);
  return { src, gi, merlin, human, seats: s(t.seats), roles: s(t.roles), 'roles+model': s(t['roles+model']) };
}

function humanRows(): SpotRow[] {
  const root = path.resolve(__dirname, '..');
  const raw = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8'));
  const { games } = replayGamesFromDataset(raw);
  const excluded = new Set(['flag:badGame', 'flag:incident']);
  const rows: SpotRow[] = [];
  games.forEach((d, gi) => {
    const g = d.game;
    if (d.noteTags.some((t) => excluded.has(t)) || g.playerCount !== 10 || g.assassinTargetSeat === undefined) return;
    const who = assassinatorRole(g.seatRoles);
    const aSeat = who ? g.seatRoles.indexOf(who) + 1 : 0;
    const mSeat = g.seatRoles.indexOf('merlin') + 1;
    if (aSeat <= 0 || mSeat <= 0) return;
    const obs = buildReplayObservation(g, aSeat, { kind: 'assassination' });
    rows.push(rowOf('human', gi, mSeat, g.assassinTargetSeat, targets(obs, `${g.id}|${aSeat}|assassinate`)));
  });
  return rows;
}

/** 自我對打的一個座位：現行預設的 HeuristicAgent，決策亂數照 (種子, 局, 座位, 局面)；刺殺點三種寫法重算。 */
class StudyAgent implements AvalonAgent {
  readonly agentType = 'heuristic' as const;
  private readonly inner: HeuristicAgent;
  constructor(readonly agentId: string, private readonly game: { seed: string; gi: number; roles: Map<string, string>; rows: SpotRow[] }) {
    this.inner = new HeuristicAgent(agentId, undefined, undefined, DEFAULT_AGENT_TUNING);
  }
  private seedFor(obs: PlayerObservation, extra = ''): string {
    return [this.game.seed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`, `V${obs.voteHistory.length}`,
      `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`, obs.proposedTeam.join(','), extra].join('|');
  }
  onGameStart(obs: PlayerObservation): void { this.game.roles.set(obs.myPlayerId, obs.myRole as string); this.inner.onGameStart(obs); }
  act(obs: PlayerObservation): AgentAction {
    const seed = this.seedFor(obs);
    if (obs.gamePhase === 'assassination') {
      const merlinId = [...this.game.roles].find(([, r]) => r === 'merlin')?.[0];
      if (merlinId && obs.allEvilRoles) this.game.rows.push(rowOf('self', this.game.gi, seatOfId(merlinId), null, targets(obs, seed)));
    }
    return withSeededRandom(seed, () => this.inner.act(obs));
  }
  pickLakeTarget(obs: PlayerObservation, valid?: readonly string[]): string {
    return withSeededRandom(this.seedFor(obs, 'lake'), () => this.inner.pickLakeTarget(obs, valid));
  }
  declareLake(obs: PlayerObservation, targetId: string, truth: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
    return withSeededRandom(this.seedFor(obs, `claim-${targetId}`), () => this.inner.declareLake(obs, targetId, truth));
  }
  onGameEnd(obs: PlayerObservation, won: boolean): void { this.inner.onGameEnd(obs, won); }
}

async function selfRows(n: number, seed: number, from: number, out?: string): Promise<SpotRow[]> {
  const engine = new SelfPlayEngine();
  const rows: SpotRow[] = [];
  const log = console.log;
  const random = Math.random;
  const started = Date.now();
  const fd = out ? fs.openSync(out, 'w') : null;
  console.log = (): void => undefined; // GameEngine prints every event
  try {
    for (let gi = from; gi < from + n; gi++) {
      const game = { seed: `${seed}|${gi}`, gi, roles: new Map<string, string>(), rows: [] as SpotRow[] };
      // seatId(k) = 'P' + k: the same ids as the replay observations, so seatOfId reads them back.
      const agents = Array.from({ length: 10 }, (_, k) => new StudyAgent(seatId(k + 1), game));
      Math.random = seededRandom(`${game.seed}|setup`);
      try { await engine.runGame(agents, false); } finally { Math.random = random; }
      rows.push(...game.rows);
      if (fd !== null) for (const r of game.rows) fs.writeSync(fd, JSON.stringify(r) + '\n');
      if ((gi - from + 1) % 200 === 0) process.stderr.write(`${gi - from + 1}/${n} games, ${rows.length} spots, ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
    }
  } finally {
    console.log = log;
    if (fd !== null) fs.closeSync(fd);
  }
  return rows;
}

// ── 統計 ─────────────────────────────────────────────────────

const Z = 1.959964;
function wilson(k: number, n: number): [number, number] {
  if (n === 0) return [0, 0];
  const p = k / n;
  const d = 1 + (Z * Z) / n;
  const c = (p + (Z * Z) / (2 * n)) / d;
  const h = (Z * Math.sqrt((p * (1 - p)) / n + (Z * Z) / (4 * n * n))) / d;
  return [c - h, c + h];
}
/** 逐點配對的差（b − a）與 95% 區間（常態近似）。 */
function paired(a: readonly number[], b: readonly number[]): { mean: number; lo: number; hi: number; changed: number } {
  const d = a.map((x, i) => b[i] - x);
  const n = d.length;
  const mean = d.reduce((s, x) => s + x, 0) / n;
  const v = n > 1 ? d.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1) : 0;
  const h = Z * Math.sqrt(v / n);
  return { mean, lo: mean - h, hi: mean + h, changed: d.filter((x) => x !== 0).length };
}
const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
const pp = (x: number): string => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}`;

export function summarize(rows: readonly SpotRow[], label: string): string {
  const lines = [`## ${label}（${rows.length} 個刺殺點）`, '', '| 寫法 | 刺中梅林 [95%] | 和真人同目標 [95%] |', '|---|---|---|'];
  const hit: Record<Variant, number[]> = { seats: [], roles: [], 'roles+model': [] };
  const same: Record<Variant, number[]> = { seats: [], roles: [], 'roles+model': [] };
  const withHuman = rows.filter((r) => r.human !== null);
  for (const v of VARIANTS) {
    hit[v] = rows.map((r) => (r[v] === r.merlin ? 1 : 0));
    same[v] = withHuman.map((r) => (r[v] === r.human ? 1 : 0));
    const k = hit[v].reduce((s, x) => s + x, 0);
    const [lo, hi] = wilson(k, rows.length);
    let agree = '—';
    if (withHuman.length > 0) {
      const ks = same[v].reduce((s, x) => s + x, 0);
      const [l2, h2] = wilson(ks, withHuman.length);
      agree = `${pct(ks / withHuman.length)} [${pct(l2)}, ${pct(h2)}]`;
    }
    lines.push(`| ${v} | ${pct(k / rows.length)} [${pct(lo)}, ${pct(hi)}] | ${agree} |`);
  }
  if (withHuman.length > 0) {
    const hk = withHuman.filter((r) => r.human === r.merlin).length;
    const [lo, hi] = wilson(hk, withHuman.length);
    lines.push(`| 真人 | ${pct(hk / withHuman.length)} [${pct(lo)}, ${pct(hi)}] | — |`);
  }
  lines.push('', '| 對照 | 改到的點 | 刺中 Δpp [95%] | 同目標 Δpp [95%] |', '|---|---|---|---|');
  for (const [a, b] of [['seats', 'roles'], ['roles', 'roles+model'], ['seats', 'roles+model']] as const) {
    const h = paired(hit[a], hit[b]);
    const changed = rows.filter((r) => r[a] !== r[b]).length;
    const s = withHuman.length > 0 ? paired(same[a], same[b]) : null;
    lines.push(`| ${a} → ${b} | ${changed} | ${pp(h.mean)} [${pp(h.lo)}, ${pp(h.hi)}] | ${s ? `${pp(s.mean)} [${pp(s.lo)}, ${pp(s.hi)}]` : '—'} |`);
  }
  return lines.join('\n');
}

function readRows(files: readonly string[]): SpotRow[] {
  return files.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as SpotRow));
}

async function main(): Promise<void> {
  const out = arg('--out');
  if (argv.includes('--summary')) {
    const files = argv.slice(argv.indexOf('--summary') + 1).filter((a) => !a.startsWith('--'));
    const rows = readRows(files);
    const human = rows.filter((r) => r.src === 'human');
    const self = rows.filter((r) => r.src === 'self');
    if (human.length) console.log(summarize(human, '真人牌譜重播'));
    if (self.length) console.log(`\n${summarize(self, '自我對打')}`);
    return;
  }
  if (argv.includes('--human')) {
    const rows = humanRows();
    if (out) fs.writeFileSync(out, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    console.log(summarize(rows, `真人牌譜重播（${argv.includes('--profile') ? '真人桌設定' : '現行預設'}）`));
    return;
  }
  const n = Number.parseInt(arg('--selfplay') ?? '0', 10);
  if (n > 0) {
    const rows = await selfRows(n, Number.parseInt(arg('--seed') ?? '20261205', 10), Number.parseInt(arg('--from') ?? '0', 10), out);
    console.log(summarize(rows, '自我對打（現行預設）'));
    return;
  }
  console.error('usage: --human [--profile] [--out F] | --selfplay N [--seed S] [--from K] [--out F] | --summary F...');
  process.exitCode = 2;
}

// Some module keeps a handle open after the games; exit once the summary is out.
main().then(() => process.exit(process.exitCode ?? 0), (err: unknown) => { console.error(err); process.exit(1); });
