/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 第 91 回合（像真人、不被摸出規律；站長 11/30「我發現其實AI問題比想像中多」）：真人局匯出（給 `realism91.py` 量真人的基準比例）。
 *
 * 格式同 `keySpotStudy.ts --export-human`（座位 1..10，10 = 0家；props／quests／lakes／at／out），每局多帶：
 *   date（YYYY-MM-DD，時間切分用）、b／r（藍方 6 座位、紅方 4 座位開打前 PR 平均；兩邊都 ≥ 55 = 「兩邊都強」，第 1A 節的參考）、
 *   l1（第 1 局第 1 個提議的隊長座位；照派分座位時用來換成「以 1-1 隊長為 1家」）。
 * 只有座位、角色、隊伍、票、任務牌、湖、刺殺；沒有玩家名。
 *
 *   cd packages/server && npx tsx scripts/realism91.ts --out h91.jsonl
 *   機器人局用 `keySpotStudy.ts --export-bot DIR OUT`（同一個格式，座位已經以 1-1 隊長為 1家）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { replayGamesFromDataset } from '../src/ai/benchmark/datasetReplay';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

const RED = new Set(['assassin', 'morgana', 'mordred', 'oberon']);
const EXCLUDED_TAGS = new Set(['flag:badGame', 'flag:incident']);

function main(): void {
  const out = arg('--out');
  if (!out) throw new Error('--out PATH');
  const root = path.resolve(__dirname, '..');
  const raw = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8'));
  const { games } = replayGamesFromDataset(raw);
  const lines: string[] = [];
  games.forEach((d, gi) => {
    const g = d.game;
    if (g.playerCount !== 10 || d.noteTags.some((t) => EXCLUDED_TAGS.has(t))) return;
    const roles = g.seatRoles.map(String);
    let fail = 0;
    let ok = 0;
    for (const q of g.quests) { if (q.failCount >= (q.round === 4 ? 2 : 1)) fail++; else ok++; }
    const at = g.assassinTargetSeat ?? null;
    const outc = fail >= 3 ? 'red3' : ok >= 3 ? (at !== null && roles[at - 1] === 'merlin' ? 'blueDead' : 'blueAlive') : null;
    if (!outc) return;
    let b: number | null = null;
    let r: number | null = null;
    if (d.prs) {
      const bi = roles.flatMap((x, i) => (RED.has(x) ? [] : [d.prs![i]]));
      const ri = roles.flatMap((x, i) => (RED.has(x) ? [d.prs![i]] : []));
      if (bi.length === 6 && ri.length === 4) { b = bi.reduce((a, c) => a + c, 0) / 6; r = ri.reduce((a, c) => a + c, 0) / 4; }
    }
    lines.push(JSON.stringify({
      gi, s: d.s, date: d.date, b, r, l1: g.proposals[0]?.leaderSeat ?? null, roles, at, out: outc,
      props: g.proposals.map((p) => [p.round, p.attempt, p.leaderSeat, [...p.teamSeats],
        !p.forced && p.votesReliable ? p.votes.flatMap((v, i) => (v ? [i + 1] : [])) : null, p.forced, p.wentOnMission]),
      quests: g.quests.map((q) => [q.round, [...q.teamSeats], q.failCount]),
      lakes: g.lakes.map((l) => [l.round, l.holderSeat, l.targetSeat, l.claim === 'good' ? 'o' : l.claim === 'evil' ? 'x' : '']),
    }));
  });
  fs.writeFileSync(out, lines.join('\n') + '\n');
  console.error(`wrote ${lines.length} human games → ${out}`);
}

main();
