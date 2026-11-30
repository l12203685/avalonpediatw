/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 第 91 回合（像真人）：成功任務之後，信念怎麼讀「同隊的人」與「隊外贊成的人」——真人局校準（`bayesRedShare`，模擬瓦 /區間同一個函式）。
 *
 * 決策點 = 成功任務（失敗張數 < 該局需要）之後下一局第 1 次提議的投票點，每個藍方座位（忠臣、派西、梅林）。
 *   - 格 e1（站長 11/29 那一局的 1458）：這個座位自己的確定層（`buildCertainty`，L1*：自己的視野＋任務失敗張數＋湖＋慣例）證明那一隊
 *     至少一個紅 → 隊上其他「不確定」的人：信念說的平均紅機率 vs 真的紅的比例。
 *   - 格 e0：同樣是成功的隊、確定層沒有證明有紅 → 隊上其他不確定的人（對照）。
 *   - 格 c7（外白）：那一隊在第 3 局起非強制、票可靠時，隊外贊成的人／隊外反對的人（不確定的）：平均紅機率 vs 真的紅的比例。
 * 每格分視角、全部真人／兩邊都強（藍方 6、紅方 4 座位開打前 PR 平均都 ≥ 55）、時間切分（日期排序前 2/3 擬合、後 1/3 驗證）。
 *
 *   cd packages/server && npx tsx scripts/realismBelief91.ts [--flag k=v ...] [--cand NAME=k=v,k=v ...] [--shard k/n] [--json out.json]
 * 輸出只有合計數字。
 */
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';
import { bayesOptionsOf, bayesRedShare, type BayesOptions } from '../src/ai/belief/BayesBelief';
import { buildCertainty } from '../src/ai/belief/Certainty';
import { buildReplayObservation, seatId } from '../src/ai/benchmark/replayObservation';
import { campOf } from '../src/ai/benchmark/sheetsReplay';
import { replayGamesFromDataset, type DatasetHeader, type DatasetTuple } from '../src/ai/benchmark/datasetReplay';
import { hideLobbyOrder } from '../src/bots/simulation/aiRead';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const NEED = [1, 1, 1, 2, 1];
const VIEWERS = new Set(['loyal', 'percival', 'merlin']);

interface Acc { n: number; p: number; y: number; b: number }
const acc = (): Acc => ({ n: 0, p: 0, y: 0, b: 0 });

function variants(): { name: string; opts: BayesOptions }[] {
  const base: AgentTuning = { ...DEFAULT_AGENT_TUNING };
  argv.forEach((a, i) => { if (a === '--base-flag') Object.assign(base, parseTuningFlag(argv[i + 1])); });
  const out = [{ name: 'base', opts: bayesOptionsOf(base) }];
  argv.forEach((a, i) => {
    if (a !== '--cand') return;
    const [name, rest] = argv[i + 1].split('=', 2).length === 2 ? [argv[i + 1].slice(0, argv[i + 1].indexOf('=')), argv[i + 1].slice(argv[i + 1].indexOf('=') + 1)] : [argv[i + 1], ''];
    const t: AgentTuning = { ...base };
    for (const f of rest.split(',').filter(Boolean)) Object.assign(t, parseTuningFlag(f));
    out.push({ name, opts: bayesOptionsOf(t) });
  });
  return out;
}

function main(): void {
  const root = path.resolve(__dirname, '..');
  const dataset = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8')) as DatasetHeader & { games: readonly DatasetTuple[] };
  const all = replayGamesFromDataset(dataset).games.filter((g) => g.game.playerCount === 10 && !g.noteTags.some((t) => t === 'flag:badGame' || t === 'flag:incident'));
  const byDate = all.map((g, gi) => ({ gi, d: g.date || '0000' })).sort((a, b) => a.d.localeCompare(b.d));
  const late = new Set(byDate.slice(Math.floor((2 * byDate.length) / 3)).map((x) => x.gi));
  const vs = variants();
  const [sk, sn] = (arg('--shard') ?? '0/1').split('/').map(Number);
  const store: Record<string, Acc> = {};
  const add = (key: string, p: number, y: number): void => { const a = (store[key] ??= acc()); a.n++; a.p += p; a.y += y; a.b += (p - y) ** 2; };
  all.forEach((d, gi) => {
    if (gi % sn !== sk) return;
    const g = d.game;
    let strong = false;
    if (d.prs) {
      const red = (i: number): boolean => campOf(g.seatRoles[i]) === 'evil';
      const bs = d.prs.filter((_, i) => !red(i));
      const rs = d.prs.filter((_, i) => red(i));
      strong = bs.length === 6 && rs.length === 4 && bs.reduce((a, c) => a + c, 0) / 6 >= 55 && rs.reduce((a, c) => a + c, 0) / 4 >= 55;
    }
    const half = late.has(gi) ? 'val' : 'fit';
    for (const q of g.quests) {
      if (q.failCount >= NEED[q.round - 1] || q.round >= 5) continue;
      const pi = g.proposals.findIndex((p) => p.round === q.round + 1 && p.attempt === 1);
      if (pi < 0 || g.proposals[pi].forced) continue;
      const went = g.proposals.find((p) => p.round === q.round && p.wentOnMission);
      for (let seat = 1; seat <= 10; seat++) {
        const role = g.seatRoles[seat - 1];
        if (!VIEWERS.has(role)) continue;
        const obs = hideLobbyOrder(buildReplayObservation(g, seat, { kind: 'team_vote', proposal: pi }));
        const cert = buildCertainty(obs);
        const team = q.teamSeats.map(seatId);
        const proven = cert.minReds(team, 'L1*') >= 1;
        const unsure = (t: number): boolean => t !== seat && !cert.isCertRed(seatId(t)) && !cert.isCertGood(seatId(t));
        const shares = vs.map((v) => bayesRedShare(obs, v.opts));
        const keyset = (spot: string): string[] => {
          const ks = [`${spot}|${role}|all|${half}`, `${spot}|blue|all|${half}`, `${spot}|blue|all|any`, `${spot}|${role}|all|any`];
          if (strong) ks.push(`${spot}|blue|strong|any`, `${spot}|blue|strong|${half}`);
          return ks;
        };
        for (const t of q.teamSeats) {
          if (!unsure(t)) continue;
          const y = campOf(g.seatRoles[t - 1]) === 'evil' ? 1 : 0;
          vs.forEach((v, vi) => { for (const k of keyset(proven ? 'e1' : 'e0')) add(`${v.name}|${k}`, shares[vi].get(seatId(t)) ?? 0.5, y); });
        }
        if (went && q.round >= 3 && !went.forced && went.votesReliable) {
          for (let t = 1; t <= 10; t++) {
            if (q.teamSeats.includes(t) || !unsure(t)) continue;
            const y = campOf(g.seatRoles[t - 1]) === 'evil' ? 1 : 0;
            const spot = went.votes[t - 1] ? 'c7appr' : 'c7rej';
            vs.forEach((v, vi) => { for (const k of keyset(spot)) add(`${v.name}|${k}`, shares[vi].get(seatId(t)) ?? 0.5, y); });
          }
        }
      }
    }
  });
  const out = arg('--json');
  if (out) fs.writeFileSync(out, JSON.stringify(store));
  const rows = Object.entries(store).filter(([k]) => k.includes('|blue|')).sort(([a], [b]) => a.localeCompare(b));
  for (const [k, a] of rows) console.log(`${k}\tn=${a.n}\tp=${(a.p / a.n).toFixed(3)}\ty=${(a.y / a.n).toFixed(3)}\tbrier=${(a.b / a.n).toFixed(4)}`);
}

main();
