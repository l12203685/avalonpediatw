/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 紅方兩勝的第 4 局與 2-5 兩張失敗的湖（`r4MatchPoint`、`wcRbrR4WC`、`lakeNoTwoFailTeam`）：讀 `percivalSelfPlay.ts --jsonl` 的輸出，每一組印
 *   - 第 4 局 1:2 的任務成功率（藍紅紅／紅藍紅／紅紅藍分開）、走到 4-5（第 5 次派隊）的比例；
 *   - 第 4 局 2:1 的任務成功率與梅林被刺（這一格不該動）；
 *   - 全部的藍方勝率、三藍後梅林被刺；
 *   - 第 2 局之後的湖：忠臣／派西持湖、自己在開出兩張以上失敗的第 2 局隊上時，湖的是同隊隊友的次數（新的一組應該是 0）。
 *
 *   cd packages/server
 *   npx tsx scripts/percivalSelfPlay.ts --flag r4MatchPoint=0 --flag wcRbrR4WC=0 --flag lakeNoTwoFailTeam=0 --games 4000 --jsonl sp.jsonl
 *   npx tsx scripts/matchPointStudy.ts sp.jsonl
 *
 * percivalSelfPlay 的 base 組是預設值（新的做法）、variant 組是加了 --flag 的（舊的做法）。輸出只有座位與計數。
 */
import fs from 'fs';
import readline from 'readline';

interface Mission {
  round: number;
  proposalIndex: number;
  teamSeats: number[];
  passed: boolean;
  questResult?: { successCount: number; failCount: number; success: boolean };
}
interface Lake { round: number; holderSeat: number; targetSeat: number }
interface Line {
  arm: string;
  winner: 'good' | 'evil';
  threeBlue: boolean;
  merlinKilled: boolean | null;
  rec: { missions: Mission[]; ladyChain?: Lake[]; finalResult: { roles: Record<string, number> } };
}

interface Cnt { n: number; k: number }
const cnt = (): Cnt => ({ n: 0, k: 0 });
const add = (c: Cnt, hit: boolean): void => { c.n++; if (hit) c.k++; };
const ci = (c: Cnt): string => {
  if (c.n === 0) return '—';
  const p = c.k / c.n;
  const h = 1.959964 * Math.sqrt((p * (1 - p)) / c.n);
  return `${(100 * p).toFixed(1)}% ± ${(100 * h).toFixed(1)}（${c.k}/${c.n}）`;
};

interface Tally {
  games: Cnt;
  mp: Record<'SFF' | 'FSF' | 'FFS' | 'all', Cnt>;
  mpFifth: Cnt;
  bp: Cnt;
  bpKilled: Cnt;
  killed: Cnt;
  lakeOwn: Cnt;
}
const tally = (): Tally => ({
  games: cnt(), mp: { SFF: cnt(), FSF: cnt(), FFS: cnt(), all: cnt() }, mpFifth: cnt(), bp: cnt(), bpKilled: cnt(), killed: cnt(), lakeOwn: cnt(),
});

async function main(): Promise<void> {
  const file = process.argv.slice(2).find((a) => a !== '--');
  if (!file) throw new Error('usage: matchPointStudy.ts sp.jsonl');
  const arms = new Map<string, Tally>();
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const raw of rl) {
    if (!raw.trim()) continue;
    const g = JSON.parse(raw) as Line;
    const t = arms.get(g.arm) ?? tally();
    arms.set(g.arm, t);
    add(t.games, g.winner === 'good');
    if (g.threeBlue) add(t.killed, g.merlinKilled === true);
    const roles = g.rec.finalResult.roles;
    const red = new Set(['assassin', 'morgana', 'mordred', 'oberon', 'minion'].map((r) => roles[r]).filter((s) => s !== undefined));
    const special = new Set(Object.values(roles));
    const blueBasic = (seat: number): boolean => !special.has(seat) || roles.percival === seat; // 忠臣或派西
    const quests = g.rec.missions.filter((m) => m.passed && m.questResult).sort((a, b) => a.round - b.round);
    const code = quests.slice(0, 3).map((m) => (m.questResult!.success ? 'S' : 'F')).join('');
    const r4 = quests.find((m) => m.round === 4);
    if (r4 && code.length === 3) {
      const fails = [...code].filter((c) => c === 'F').length;
      if (fails === 2) {
        add(t.mp.all, r4.questResult!.success);
        add(t.mp[code as 'SFF' | 'FSF' | 'FFS'], r4.questResult!.success);
        add(t.mpFifth, r4.proposalIndex === 5);
      } else if (fails === 1) {
        add(t.bp, r4.questResult!.success);
        if (r4.questResult!.success && g.threeBlue) add(t.bpKilled, g.merlinKilled === true);
      }
    }
    // 第 2 局之後的湖（持湖者是忠臣／派西、自己在開出兩張以上失敗的第 2 局隊上）
    const lake = (g.rec.ladyChain ?? []).find((l) => l.round === 2);
    const r2 = quests.find((m) => m.round === 2);
    if (lake && r2 && r2.questResult!.failCount >= 2 && !red.has(lake.holderSeat) && blueBasic(lake.holderSeat) && r2.teamSeats.includes(lake.holderSeat)) {
      add(t.lakeOwn, r2.teamSeats.includes(lake.targetSeat));
    }
  }
  for (const [arm, t] of arms) {
    console.log(`\n== ${arm}（${t.games.n} 局）`);
    console.log(`第 4 局 1:2 任務成功        ${ci(t.mp.all)}`);
    console.log(`  藍紅紅                    ${ci(t.mp.SFF)}`);
    console.log(`  紅藍紅                    ${ci(t.mp.FSF)}`);
    console.log(`  紅紅藍                    ${ci(t.mp.FFS)}`);
    console.log(`第 4 局 1:2 走到 4-5        ${ci(t.mpFifth)}`);
    console.log(`第 4 局 2:1 任務成功        ${ci(t.bp)}`);
    console.log(`  之後三藍、梅林被刺        ${ci(t.bpKilled)}`);
    console.log(`藍方勝率                    ${ci(t.games)}`);
    console.log(`三藍後梅林被刺              ${ci(t.killed)}`);
    console.log(`第 2 局兩張失敗後湖到同隊隊友（不限第幾次提議）  ${ci(t.lakeOwn)}`);
  }
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
