/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 自我改進的評估器（固定、改進的一方不能改；`docs/ai/rsi/README.md`）：AI騎士 全桌對打，記每一局的結局與硬規則計數。
 *
 *   cd packages/server && npx tsx scripts/knights/rsi/arenaEval.ts --games 600 --seed rsi-eval --out DIR/arena.json \
 *       [--swap PATH --side all|good|evil] [--workers 2]
 *
 * 每一局 10 個座位各抽一隻有 v4 模仿層的 AI騎士（照種子，同一個種子 → 同樣的騎士、座位、角色）。
 * 同一個種子在兩份程式（或兩份模型）各打一次 → 成對比較（`evaluate.ts`）。
 * --swap：這一邊（或全部）的騎士改用另一份全體模型（v5 這種「只換模型」的變體可以測紅藍各自的強度）；沒給 → 照這份程式的預設
 * （`KNIGHT_MODEL` 環境變數照常有效）。
 * 每一局記：結局（三紅／三藍刺中／三藍活）、刺客有沒有刺中；硬規則：藍方出失敗、A1（紅方聽牌不出失敗）、A0（藍方湖中不照實）、
 * 表壞認定規則（ObserverRules，非強制局的提議／贊成／湖；已經被公開證明是紅的座位不算）。輸出只有計數，沒有玩家名字。
 */
import * as fs from 'fs';
import { SelfPlayEngine } from '../../../src/ai/SelfPlayEngine';
import { seededRandom } from '../../../src/ai/benchmark/agreement';
import { listKnights } from '../../../src/arena/knights';
import type { Model4 } from '../../../src/arena/imitation4';
import { playTable, quietly, type Entrant, type Outcome } from '../../../src/arena/table';
import { defaultWorkers, runSharded } from '../../arena/shard';
import { ctx, emptyRules, installHooks, resetGame, type RuleCounts } from './hooks';

const argv = process.argv.slice(2);
const arg = (name: string, dflt?: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; };

export interface ArenaGame { seed: string; outcome: Outcome; rules: RuleCounts }
export interface ArenaRun {
  seed: string;
  games: number;
  swap: { side: string; model: string } | null;
  knightModel: string;
  results: ArenaGame[];
}

async function main(): Promise<void> {
  const games = Number(arg('--games', '600'));
  const seed = arg('--seed', 'rsi-eval')!;
  const workers = Number(arg('--workers', String(defaultWorkers())));
  const out = arg('--out');
  const swapPath = arg('--swap');
  const side = (arg('--side', 'all') ?? 'all') as 'all' | 'good' | 'evil';
  installHooks();
  if (swapPath) ctx.swap = { side, model: JSON.parse(fs.readFileSync(swapPath, 'utf8')) as Model4 };
  const knights: Entrant[] = listKnights().filter((k) => k.profile?.imitation4 && k.profile?.imitation).map((k) => ({ id: k.id, profile: k.profile ?? null }));
  const engine = new SelfPlayEngine();
  const results = await runSharded(games, async (g): Promise<ArenaGame> => {
    const gameSeed = `${seed}|${g}`;
    const pr = seededRandom(`${gameSeed}|pick`);
    const pool = [...knights];
    const seats: Entrant[] = Array.from({ length: 10 }, () => pool.splice(Math.floor(pr() * pool.length), 1)[0]);
    resetGame();
    ctx.rules = emptyRules();
    const res = await quietly(() => playTable(engine, seats, gameSeed));
    const rules = ctx.rules;
    ctx.rules = null;
    return { seed: gameSeed, outcome: res.outcome, rules };
  }, workers, 'rsi-arena');
  const run: ArenaRun = {
    seed, games, swap: swapPath ? { side, model: swapPath.split('/').pop() ?? swapPath } : null,
    knightModel: (process.env.KNIGHT_MODEL ?? '').trim() || 'default', results,
  };
  if (!out) throw new Error('--out FILE is required');
  fs.writeFileSync(out, JSON.stringify(run));
  const o = { threeRed: 0, merlinKilled: 0, threeBlue: 0 } as Record<Outcome, number>;
  for (const r of results) o[r.outcome]++;
  console.log(JSON.stringify({ games, outcomes: o }));
}

void main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
