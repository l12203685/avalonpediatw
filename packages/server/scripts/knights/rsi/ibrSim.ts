/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 輪流最佳回應（`ibr.ts`、`docs/ai/rsi/redblue/ibr.md`）的對打腳本。和 `redBlueSim.ts` 同一套引擎全桌（紅方座位用紅方的開關、
 * 藍方座位用藍方的開關，其他照 DEFAULT_AGENT_TUNING；每個決定在 withSeededRandom 下，種子 = `${seed}|${局號}`，所以每一組同一局可以成對比較），
 * 多三件事：
 *   1. 打法可以是混合（`mix`：第 g 局用 mix[g % mix.length] 的開關）——虛擬對局（回應對手歷史上所有打法的平均）用；
 *   2. 局號從 `start` 開始（同一批種子加局數，例如 3000 → 20000）；
 *   3. 沒作用的候選提早停（`probe`）：cells[0] 是參照（現行 × 對手），其他組在這一份的前 probe 局跟參照逐局完全一樣 → 這一份不再打它
 *      （停不停只看前面幾局，跟後面的局無關，所以剩下的局仍然可以成對比較）。
 *
 *   cd packages/server && USE_FORWARD_REASONING=true npx tsx scripts/knights/rsi/ibrSim.ts --config CFG.json --shard 0 --of 64 --out FILE
 *
 * 第 g 局（start ≤ g < games）只在 g % of == shard 的那一份跑。輸出（沒有名字，只有座位與角色）：
 *   { meta: {..., dropped: {組: 打了幾局}}, cells: { "紅|藍": [[g, 結局 0 三紅／1 三藍刺中／2 三藍活, 雜湊, 精簡牌譜]...] } }
 */
import * as fs from 'fs';
import { createHash } from 'crypto';
import type { Role } from '@avalon/shared';
import type { AgentAction, PlayerObservation } from '../../../src/ai/types';
import type { AgentTuning } from '../../../src/ai/AgentTuning';
import { compactOf, type CompactGame } from './redBlueSim';

export type Flags = Record<string, number | boolean>;
export interface IbrStrat { id: string; flags: Flags; mix?: { flags: Flags }[] }
export interface IbrSimConfig {
  seed: string;
  start?: number;
  games: number;
  red: IbrStrat[];
  blue: IbrStrat[];
  /** [紅 id, 藍 id]；第一組是參照。 */
  cells: [string, string][];
  probe?: number;
}
export type SimRow = [number, number, string, CompactGame | null];

/** 第 g 局這個打法用哪一組開關。 */
export function flagsAt(s: IbrStrat, g: number): Flags {
  return s.mix && s.mix.length > 0 ? s.mix[g % s.mix.length].flags : s.flags;
}

const argv = process.argv.slice(2);
const arg = (name: string, d?: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : d; };

async function main(): Promise<void> {
  const cfgPath = arg('--config');
  const out = arg('--out');
  if (!cfgPath || !out) throw new Error('--config CFG.json --out FILE');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as IbrSimConfig;
  const shard = Number(arg('--shard', '0'));
  const of = Number(arg('--of', '1'));
  const { HeuristicAgent } = await import('../../../src/ai/HeuristicAgent');
  const { SelfPlayEngine } = await import('../../../src/ai/SelfPlayEngine');
  const { DEFAULT_AGENT_TUNING, parseTuningFlag } = await import('../../../src/ai/AgentTuning');
  const { seededRandom, withSeededRandom } = await import('../../../src/ai/benchmark/agreement');
  const { replayGameFromSelfPlay } = await import('../../../src/ai/infl/strongData');
  const tuningOf = (f: Flags): AgentTuning => {
    const t = { ...DEFAULT_AGENT_TUNING } as AgentTuning;
    for (const [k, v] of Object.entries(f)) Object.assign(t, parseTuningFlag(`${k}=${v}`));
    return t;
  };
  const byId = (xs: IbrStrat[], id: string): IbrStrat => { const x = xs.find((y) => y.id === id); if (!x) throw new Error(`no strategy ${id}`); return x; };

  class Seat {
    readonly agentType = 'heuristic' as const;
    private readonly blue: InstanceType<typeof HeuristicAgent>;
    private readonly red: InstanceType<typeof HeuristicAgent>;
    private inner: InstanceType<typeof HeuristicAgent>;
    gameSeed = '';
    role: Role = 'loyal';
    final: PlayerObservation | null = null;
    killed: string | undefined;
    constructor(readonly agentId: string, blueT: AgentTuning, redT: AgentTuning) {
      this.blue = new HeuristicAgent(agentId, undefined, undefined, { ...blueT });
      this.red = new HeuristicAgent(agentId, undefined, undefined, { ...redT });
      this.inner = this.red;
    }
    private seedFor(obs: PlayerObservation, extra = ''): string {
      return [this.gameSeed, obs.myPlayerId, obs.gamePhase, `R${obs.currentRound}`, `A${obs.failCount}`,
        `V${obs.voteHistory.length}`, `Q${obs.questHistory.length}`, `L${obs.lakeHistory?.length ?? 0}`, obs.proposedTeam.join(','), extra].join('|');
    }
    onGameStart(obs: PlayerObservation): void {
      this.role = obs.myRole; this.final = null; this.killed = undefined;
      this.inner = obs.myTeam === 'good' ? this.blue : this.red; this.inner.onGameStart(obs);
    }
    act(obs: PlayerObservation): AgentAction {
      const a = withSeededRandom(this.seedFor(obs), () => this.inner.act(obs));
      if (a.type === 'assassinate') this.killed = a.targetId;
      return a;
    }
    pickLakeTarget(obs: PlayerObservation, valid?: readonly string[]): string {
      return withSeededRandom(this.seedFor(obs, 'lake'), () => this.inner.pickLakeTarget(obs, valid));
    }
    declareLake(obs: PlayerObservation, target: string, truth: 'good' | 'evil' | undefined): 'good' | 'evil' | null {
      return withSeededRandom(this.seedFor(obs, `claim-${target}`), () => this.inner.declareLake(obs, target, truth));
    }
    onGameEnd(obs: PlayerObservation, won: boolean): void { this.final = obs; this.inner.onGameEnd(obs, won); }
  }

  const engine = new SelfPlayEngine();
  const result: Record<string, SimRow[]> = {};
  const keyOf = ([r, b]: [string, string]): string => `${r}|${b}`;
  for (const c of cfg.cells) result[keyOf(c)] = [];
  const started = Date.now();
  const originalLog = console.log;
  const originalRandom = Math.random;
  const start = cfg.start ?? 0;
  const mine: number[] = [];
  for (let g = start; g < cfg.games; g++) if (g % of === shard) mine.push(g);
  const probe = cfg.probe ?? 0;
  const live = new Set(cfg.cells.map(keyOf));
  const diffs = new Map<string, number>();
  const dropped: Record<string, number> = {};
  console.log = (): void => undefined;
  let done = 0;
  try {
    for (const g of mine) {
      let refHash = '';
      for (const [ci, cell] of cfg.cells.entries()) {
        const k = keyOf(cell);
        if (!live.has(k)) continue;
        const redT = tuningOf(flagsAt(byId(cfg.red, cell[0]), g));
        const blueT = tuningOf(flagsAt(byId(cfg.blue, cell[1]), g));
        const agents = Array.from({ length: 10 }, (_, s) => new Seat(`P${s + 1}`, blueT, redT));
        const gameSeed = `${cfg.seed}|${g}`;
        for (const a of agents) a.gameSeed = gameSeed;
        Math.random = seededRandom(`${gameSeed}|setup`);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let res: any;
        try { res = await engine.runGame(agents, false); } finally { Math.random = originalRandom; }
        const final = agents[0].final;
        if (!final) throw new Error('game did not end');
        const roles = new Map(agents.map((a) => [a.agentId, a.role]));
        const killer = agents.find((a) => a.killed !== undefined);
        const rg = replayGameFromSelfPlay(`S${g}`, final, (id) => roles.get(id)!, killer?.killed);
        const outcome = !res.threeBlue ? 0 : res.merlinKilled ? 1 : 2;
        const h = rg ? createHash('sha1').update(JSON.stringify(compactOf(rg))).digest('hex').slice(0, 12) : 'bad';
        result[k].push([g, outcome, h, rg ? compactOf(rg) : null]);
        if (ci === 0) refHash = h;
        else if (h !== refHash) diffs.set(k, (diffs.get(k) ?? 0) + 1);
      }
      done++;
      if (probe > 0 && done === probe) {
        for (const [ci, cell] of cfg.cells.entries()) {
          const k = keyOf(cell);
          // 拿掉這一份已經打的局（只因為跟參照一樣才停，留著會偏向 0）。
          if (ci > 0 && live.has(k) && !diffs.get(k)) { live.delete(k); dropped[k] = done; result[k] = []; }
        }
      }
      if (done % 25 === 0) process.stderr.write(`[ibr ${shard}/${of}] ${done}/${mine.length} games × ${live.size} cells ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
    }
  } finally { console.log = originalLog; }
  const meta = { seed: cfg.seed, start, shard, of, games: mine.length, cells: Object.keys(result), dropped, seconds: Math.round((Date.now() - started) / 1000) };
  fs.writeFileSync(out, JSON.stringify({ meta, cells: result }));
  process.stderr.write(`[ibr ${shard}/${of}] done ${mine.length} games in ${meta.seconds}s (dropped ${Object.keys(dropped).length})\n`);
  process.exit(0);
}

if (require.main === module) void main().catch((e) => { console.error(e); process.exit(1); });
