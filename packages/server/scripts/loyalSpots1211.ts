/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 忠臣弱點例子（Edward 2026-12-11「AI擂台藍方勝率掉 是因為忠臣思考能力不夠強」）。
 *
 * 輸入：`humanPrBenchmark.ts --roles loyal --dump` 的逐決策評分。挑強者（PR ≥ 80）忠臣和機器人不同、
 * 優勢差（人類 − 機器人）最大的決策點，印成 Edward 的 spot 寫法：
 *   每一行 = 第幾局-第幾次 隊長 隊伍 + 隊外白球（座位 10 寫 0）；任務 o／x；最後一行 = 我的座位、角色、看得到的資訊。
 * 沒有玩家名。
 *
 *   cd packages/server && npx tsx scripts/loyalSpots1211.ts --dump scored.jsonl --cell "team:1:2-4" [--n 4] [--strong-bucket 8]
 *   cell：team:<round>:<1|2-4|5> 或 vote:<round>:<on|off>:<1-3|4>
 */
import * as fs from 'fs';
import * as path from 'path';
import { replayGamesFromDataset, type DatasetHeader, type DatasetTuple } from '../src/ai/benchmark/datasetReplay';
import { EVIL_ROLES } from '../src/ai/benchmark/sheetsReplay';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const s0 = (s: number): string => String(s % 10);
const seats = (xs: readonly number[]): string => [...xs].sort((a, b) => (a % 10 === 0 ? 10 : a) - (b % 10 === 0 ? 10 : b)).map(s0).join('');

interface Row { gi: number; seat: number; type: string; role: string; bucket: number | null; human: number; bot: number; agree: boolean; idx?: number; botAction?: string }

function main(): void {
  const dump = arg('--dump');
  const cellArg = arg('--cell');
  if (!dump || !cellArg) throw new Error('--dump PATH --cell SPEC');
  const n = Number(arg('--n') ?? 4);
  const sb = Number(arg('--strong-bucket') ?? 8);
  const root = path.resolve(__dirname, '..');
  const dataset = JSON.parse(fs.readFileSync(path.join(root, 'games_cache.json'), 'utf8')) as DatasetHeader & { games: readonly DatasetTuple[] };
  const games = replayGamesFromDataset(dataset).games.map((d) => d.game);
  const [type, rs, a1, a2] = cellArg.split(':');
  const picks: Array<{ r: Row; gap: number }> = [];
  for (const line of fs.readFileSync(dump, 'utf8').split('\n')) {
    if (!line) continue;
    const r = JSON.parse(line) as Row;
    if (r.role !== 'loyal' || r.idx === undefined || r.agree || r.type !== type) continue;
    if (r.bucket === null || r.bucket < sb * 10) continue;
    const g = games[r.gi];
    if (g.playerCount !== 10) continue;
    const p = g.proposals[r.idx];
    if (String(p.round) !== rs) continue;
    if (type === 'team') {
      const k = p.forced ? '5' : p.attempt === 1 ? '1' : '2-4';
      if (k !== a1) continue;
    } else {
      const on = p.teamSeats.includes(r.seat) ? 'on' : 'off';
      const k = p.attempt === 4 ? '4' : '1-3';
      if (on !== a1 || k !== a2) continue;
    }
    picks.push({ r, gap: r.human - r.bot });
  }
  picks.sort((x, y) => y.gap - x.gap);
  console.log(`${cellArg}: 強者與機器人不同 ${picks.length} 個；平均差 ${(100 * picks.reduce((s, p) => s + p.gap, 0) / Math.max(1, picks.length)).toFixed(2)}pp`);
  for (const { r, gap } of picks.slice(0, n)) {
    const g = games[r.gi];
    const p = g.proposals[r.idx!];
    const lines: string[] = [];
    const upto = r.type === 'team' ? r.idx! : r.idx! + 1;
    for (let i = 0; i < upto; i++) {
      const q = g.proposals[i];
      const outside = q.votes.map((v, j) => (v && !q.teamSeats.includes(j + 1) ? j + 1 : 0)).filter((x) => x > 0);
      const show = r.type === 'vote' && i === r.idx ? '（待投）' : '';
      lines.push(`${q.round}-${q.attempt} ${s0(q.leaderSeat)}家 ${seats(q.teamSeats)}${r.type === 'vote' && i === r.idx ? '' : `+${seats(outside)}`}${show}`);
    }
    const doneRounds = g.quests.filter((q) => q.round < p.round);
    lines.push(`任務 ${doneRounds.map((q) => (q.failed ? `x${q.failCount > 1 ? q.failCount : ''}` : 'o')).join(' ') || '（還沒）'}`);
    const lakes = g.lakes.filter((l) => l.round < p.round).map((l) => {
      const mine = l.holderSeat === r.seat ? `（我驗：${EVIL_ROLES.has(g.seatRoles[l.targetSeat - 1]) ? '壞' : '好'}）` : '';
      return `${s0(l.holderSeat)}湖${s0(l.targetSeat)}說${l.claim === 'good' ? 'o' : l.claim === 'evil' ? 'x' : '?'}${mine}`;
    });
    lines.push(`我 ${s0(r.seat)}家 忠臣${lakes.length ? `；湖：${lakes.join('，')}` : ''}`);
    const human = r.type === 'team' ? seats(p.teamSeats) : p.votes[r.seat - 1] ? '白' : '黑';
    const bot = r.type === 'team' ? seats((r.botAction ?? '').split(',').map(Number).filter((x) => x > 0)) : r.botAction === 'approve' ? '白' : '黑';
    const reds = g.seatRoles.map((ro, j) => (EVIL_ROLES.has(ro) ? `${s0(j + 1)}${ro[0]}` : '')).filter(Boolean).join(' ');
    // 沒有這個角色時印「-」（indexOf −1 + 1 = 0 會被 s0 印成座位 10 的「0」）。
    const seatOfRole = (role: string): string => { const i = g.seatRoles.indexOf(role as never); return i >= 0 ? s0(i + 1) : '-'; };
    const merlin = seatOfRole('merlin');
    const perc = seatOfRole('percival');
    console.log(`\n--- gi ${r.gi} 差 ${(100 * gap).toFixed(1)}pp：強者 ${human}／機器人 ${bot}；真相 紅 ${reds} 梅${merlin} 派${perc} 勝方 ${g.winner}`);
    console.log(lines.join('\n'));
  }
}

main();
