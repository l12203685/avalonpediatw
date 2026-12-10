/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 派西校正（2026-12-10）`flowRead1210`／`percivalMerlinInfo` 的牌譜校正——**只報告，不回填**（Edward「先照我的邏輯做 再看牌譜校正」）。
 *
 * 決策點 = 每一局第 3 局第 1 次提議的挑隊點（第 1–2 局的提議與任務都看得到），每個藍方忠臣／派西座位。
 * 每一項標記：真實牌譜裡被標記的人（或成對、成組的條件）是紅的勝算比，換成對數，旁邊放程式用的固定強度；區間是以局為單位的 bootstrap 95%。
 * 另外列被標記的人：真的紅的比例 vs 後驗（開／關三個開關）讀的平均 P(紅)。
 *
 *   cd packages/server && npx tsx scripts/percivalFlow1210.ts [--boot 400] [--limit N] [--json out.json]
 * 輸出只有合計數字（沒有玩家名字）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_AGENT_TUNING } from '../src/ai/AgentTuning';
import { bayesOptionsOf, bayesRedShare, bayesWorlds } from '../src/ai/belief/BayesBelief';
import { buildCertainty } from '../src/ai/belief/Certainty';
import { FLOW_1210, MERLIN_INFO_KAPPA_1210, flowMarks1210, flowRecords1210, merlinInfoApplies1210, percivalMerlinInfo1210 } from '../src/ai/belief/flowRead1210';
import { buildReplayObservation } from '../src/ai/benchmark/replayObservation';
import { campOf } from '../src/ai/benchmark/sheetsReplay';
import { replayGamesFromDataset, type DatasetHeader, type DatasetTuple } from '../src/ai/benchmark/datasetReplay';
import { hideLobbyOrder } from '../src/bots/simulation/aiRead';
import { seededRandom } from '../src/ai/benchmark/agreement';
import type { PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const BOOT = Number(arg('--boot') ?? 400);
const LIMIT = Number(arg('--limit') ?? 0);

/** 2×2 格：a = 標記且紅、b = 標記且藍、c = 對照且紅、d = 對照且藍。 */
type Cell = [number, number, number, number];
interface Read { n: number; y: number; on: number; off: number }

const MARKS = ['T1 hostile', 'T2 quick', 'C taint', 'T4 ingratitude', 'T7 opposed (D red vs blue, minus baseline pairs)', 'T8 stack (earlier proposer red vs blue)', 'T9 pushed fail', 'T6 no grounds (Percival)'] as const;
// T7／T8／T6 的量測值 = 標記組的對數勝算比 − 對照組的（紅方總數固定，條件在別人紅上本身就會壓低；對照組扣掉這一塊）。
const STRENGTH: Record<string, number> = {
  'T1 hostile': FLOW_1210.hostile, 'T2 quick': FLOW_1210.quick, 'C taint': FLOW_1210.taint, 'T4 ingratitude': FLOW_1210.ingratitude,
  'T7 opposed (D red vs blue, minus baseline pairs)': -FLOW_1210.opposed, 'T8 stack (earlier proposer red vs blue)': FLOW_1210.stack,
  'T9 pushed fail': FLOW_1210.pushedFail, 'T6 no grounds (Percival)': FLOW_1210.noGrounds,
};

interface GameAcc {
  cells: Record<string, Cell>;
  /** T7 的對照組（不是反對關係的成對）。 */
  t7base: Cell;
  /** T8 的對照組：紅隊長的隊上的 id，和「沒派過 id 的較早隊長」紅／藍（扣掉紅方人數限制本身的效果）。 */
  t8base: Cell;
  /** T6 的對照組：同樣的結構換成任何非姆指的人 Y（之前帶過 Y 的隊長全紅 vs 不全紅時 L 紅的勝算）。 */
  t6base: Cell;
  reads: Record<string, Read>;
  /** 梅林資訊：每個派西決策點 (logit 前, d = ln(cA/cB), y = A 是梅林)。 */
  mi: { z0: number; d: number; y: number }[];
  /** 姆指派姆指：派的那根是梅林的次數／總次數。 */
  thumbOnThumb: [number, number];
}

const newAcc = (): GameAcc => ({ cells: {}, t7base: [0, 0, 0, 0], t8base: [0, 0, 0, 0], t6base: [0, 0, 0, 0], reads: {}, mi: [], thumbOnThumb: [0, 0] });
const addCell = (c: Cell, marked: boolean, red: boolean): void => { c[(marked ? 0 : 2) + (red ? 0 : 1)] += 1; };
const cellOf = (g: GameAcc, k: string): Cell => (g.cells[k] ??= [0, 0, 0, 0]);
const logOR = (c: Cell): number => Math.log(((c[0] + 0.5) * (c[3] + 0.5)) / ((c[1] + 0.5) * (c[2] + 0.5)));
const sumCells = (cs: Cell[]): Cell => cs.reduce<Cell>((a, c) => [a[0] + c[0], a[1] + c[1], a[2] + c[2], a[3] + c[3]], [0, 0, 0, 0]);

function main(): void {
  const root = path.resolve(__dirname, '..');
  const dataset = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8')) as DatasetHeader & { games: readonly DatasetTuple[] };
  let all = replayGamesFromDataset(dataset).games.filter((g) => g.game.playerCount === 10 && !g.noteTags.some((t) => t === 'flag:badGame' || t === 'flag:incident'));
  if (LIMIT > 0) all = all.slice(0, LIMIT);
  const on = bayesOptionsOf(DEFAULT_AGENT_TUNING);
  const off = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 0, percivalMerlinInfo: 0 });
  const noInfo = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, percivalMerlinInfo: 0 });
  const games: GameAcc[] = [];
  let points = 0;
  let unreliable = 0;
  for (const d of all) {
    const g = d.game;
    const pi = g.proposals.findIndex((p) => p.round === 3 && p.attempt === 1);
    if (pi < 0) continue;
    // 第 1–2 局的票要可靠（重建出來的票不可靠的局不用）。
    if (g.proposals.slice(0, pi).some((p) => !p.forced && !p.votesReliable)) { unreliable++; continue; }
    const red = (id: string): boolean => campOf(g.seatRoles[Number(id.slice(1)) - 1]) === 'evil';
    const acc = newAcc();
    for (let seat = 1; seat <= 10; seat++) {
      const role = g.seatRoles[seat - 1];
      if (role !== 'loyal' && role !== 'percival') continue;
      const obs0 = hideLobbyOrder(buildReplayObservation(g, seat, { kind: 'team_select', proposal: pi }));
      const obs: PlayerObservation = { ...obs0, seatTeam: 'good' };
      points++;
      const me = obs.myPlayerId;
      const thumbs = role === 'percival' ? obs.knownWizards ?? [] : [];
      const cert = buildCertainty(obs);
      const ids = obs.allPlayerIds;
      const unsure = (id: string): boolean => id !== me && !thumbs.includes(id) && !cert.isCertRed(id) && !cert.isCertGood(id);
      const U = ids.filter(unsure);
      const m = flowMarks1210(obs);
      const vh = flowRecords1210(obs);
      const sOn = bayesRedShare(obs, on);
      const sOff = bayesRedShare(obs, off);
      const read = (k: string, id: string): void => {
        const r = (acc.reads[k] ??= { n: 0, y: 0, on: 0, off: 0 });
        r.n++; r.y += red(id) ? 1 : 0; r.on += sOn.get(id) ?? 0.5; r.off += sOff.get(id) ?? 0.5;
      };
      // T1、T9：U 裡的人。
      for (const id of U) {
        addCell(cellOf(acc, 'T1 hostile'), m.hostile.has(id), red(id));
        if (m.hostile.has(id)) read('T1 hostile', id);
        if (vh.some((v) => v.approved && obs.questHistory.some((q) => q.round === v.round && q.result === 'fail'))) {
          addCell(cellOf(acc, 'T9 pushed fail'), m.pushedFail.has(id), red(id));
          if (m.pushedFail.has(id)) read('T9 pushed fail', id);
        }
      }
      // 隊長類（T2、T4、C）：U 裡、第 1–2 局非強制提議的隊長。
      const leaders = [...new Set(vh.map((v) => v.leader))].filter((id) => U.includes(id));
      const tainted = new Set(vh.filter((v) => v.team.some((id) => id !== v.leader && m.hostile.has(id))).map((v) => v.leader));
      for (const id of leaders) {
        addCell(cellOf(acc, 'T2 quick'), m.quick.includes(id), red(id));
        addCell(cellOf(acc, 'T4 ingratitude'), m.ingratitude.includes(id), red(id));
        addCell(cellOf(acc, 'C taint'), tainted.has(id), red(id));
        if (m.quick.includes(id)) read('T2 quick', id);
        if (m.ingratitude.includes(id)) read('T4 ingratitude', id);
        if (tainted.has(id)) read('C taint', id);
      }
      // T7：D 反對過的隊上的 X（成對）：X 紅的勝算，D 紅 vs D 藍；對照 = D 沒有反對的較早的隊上的 X。
      vh.forEach((v, j) => {
        const D = v.leader;
        if (D === me || !U.includes(D)) return;
        for (const q of vh.slice(0, j)) {
          if (q.leader === D) continue;
          const disjoint = !q.team.some((id) => v.team.includes(id));
          const ingr = q.team.includes(D) && !v.team.includes(q.leader);
          for (const X of q.team) {
            if (X === me || X === D || !U.includes(X)) continue;
            if (disjoint || ingr) addCell(cellOf(acc, 'T7 opposed (D red vs blue, minus baseline pairs)'), red(D), red(X));
            else addCell(acc.t7base, red(D), red(X));
          }
        }
      });
      // T8：紅隊長 L 的隊上、之前被別的隊長 E 派過的 id：E 紅 vs E 藍時 id 紅的勝算。
      vh.forEach((v, j) => {
        if (v.leader === me || !red(v.leader)) return;
        for (const id of v.team) {
          if (id === v.leader || !U.includes(id)) continue;
          const es = vh.slice(0, j).filter((q) => q.leader !== v.leader && q.leader !== id && q.leader !== me && q.team.includes(id)).map((q) => q.leader);
          if (es.length > 0) addCell(cellOf(acc, 'T8 stack (earlier proposer red vs blue)'), es.some(red), red(id));
          const others = [...new Set(vh.slice(0, j).map((q) => q.leader))].filter((L) => L !== v.leader && L !== id && L !== me && !es.includes(L));
          for (const L of others) addCell(acc.t8base, red(L), red(id));
        }
      });
      if (thumbs.length === 2) {
        const merlin = thumbs.find((t) => g.seatRoles[Number(t.slice(1)) - 1] === 'merlin');
        // T6：真的梅林 M 被 L 帶上，之前帶過 M 的隊長全紅 vs 不全紅時 L 紅的勝算。
        if (merlin) {
          vh.forEach((v, j) => {
            if (v.leader === me || v.leader === merlin || !v.team.includes(merlin) || !U.includes(v.leader)) return;
            const prior = vh.slice(0, j).filter((q) => q.team.includes(merlin) && q.leader !== merlin);
            if (prior.length === 0 || prior.some((q) => q.leader === me)) return;
            addCell(cellOf(acc, 'T6 no grounds (Percival)'), prior.every((q) => red(q.leader)), red(v.leader));
          });
          vh.forEach((v, j) => {
            if (v.leader === me || !U.includes(v.leader)) return;
            for (const Y of v.team) {
              if (Y === v.leader || Y === me || thumbs.includes(Y)) continue;
              const prior = vh.slice(0, j).filter((q) => q.team.includes(Y) && q.leader !== Y);
              if (prior.length === 0 || prior.some((q) => q.leader === me)) continue;
              addCell(acc.t6base, prior.every((q) => red(q.leader)), red(v.leader));
            }
          });
        }
        // 姆指派姆指（ε 的依據）。
        for (const v of obs.voteHistory) {
          if (v.attempt >= 5 || !thumbs.includes(v.leader)) continue;
          const other = thumbs.find((t) => t !== v.leader)!;
          if (v.team.includes(v.leader) && v.team.includes(other)) {
            acc.thumbOnThumb[1]++;
            if (g.seatRoles[Number(v.leader.slice(1)) - 1] === 'merlin') acc.thumbOnThumb[0]++;
          }
        }
        if (merlinInfoApplies1210(obs) && merlin) {
          const p = bayesWorlds(obs, noInfo);
          const mi = percivalMerlinInfo1210(obs, p.worlds, p.wts, p.bitOf);
          if (mi && mi.consistency[0] !== mi.consistency[1] && mi.pFirstBefore > 0 && mi.pFirstBefore < 1) {
            acc.mi.push({ z0: Math.log(mi.pFirstBefore / (1 - mi.pFirstBefore)), d: Math.log(mi.consistency[0] / mi.consistency[1]), y: thumbs[0] === merlin ? 1 : 0 });
          }
        }
      }
    }
    games.push(acc);
  }
  // 合計與 bootstrap。
  const rnd = seededRandom('percivalFlow1210');
  const boots: Record<string, number[]> = {};
  const kappas: number[] = [];
  const stat = (gs: GameAcc[]): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const k of MARKS) out[k] = logOR(sumCells(gs.map((x) => x.cells[k] ?? [0, 0, 0, 0])));
    const k7 = 'T7 opposed (D red vs blue, minus baseline pairs)';
    out[k7] -= logOR(sumCells(gs.map((x) => x.t7base)));
    out['T8 stack (earlier proposer red vs blue)'] -= logOR(sumCells(gs.map((x) => x.t8base)));
    out['T6 no grounds (Percival)'] -= logOR(sumCells(gs.map((x) => x.t6base)));
    return out;
  };
  const fitKappa = (rows: { z0: number; d: number; y: number }[]): number => {
    let k = 0;
    for (let it = 0; it < 50; it++) {
      let g1 = 0; let h = 0;
      for (const r of rows) { const p = 1 / (1 + Math.exp(-(r.z0 + k * r.d))); g1 += (r.y - p) * r.d; h += p * (1 - p) * r.d * r.d; }
      if (h <= 0) break;
      const step = g1 / h;
      k += Math.max(-5, Math.min(5, step));
      if (Math.abs(step) < 1e-9) break;
    }
    return k;
  };
  const point = stat(games);
  const miAll = games.flatMap((x) => x.mi);
  const kHat = miAll.length > 0 ? fitKappa(miAll) : NaN;
  for (let b = 0; b < BOOT; b++) {
    const gs = Array.from({ length: games.length }, () => games[Math.floor(rnd() * games.length)]);
    const s = stat(gs);
    for (const k of Object.keys(s)) (boots[k] ??= []).push(s[k]);
    const mi = gs.flatMap((x) => x.mi);
    if (mi.length > 0) kappas.push(fitKappa(mi));
  }
  const ci = (xs: number[]): [number, number] => { const s = [...xs].sort((a, b) => a - b); return [s[Math.floor(0.025 * s.length)], s[Math.min(s.length - 1, Math.floor(0.975 * s.length))]]; };
  console.log(`games used ${games.length} (10-player, reached R3; ${unreliable} skipped for unreliable R1–R2 votes); decision points ${points}; bootstrap ${BOOT} by game`);
  console.log('| term | marked n (red%) | baseline n (red%) | measured log-LR [95%] | fixed strength | ratio e^x measured / fixed |');
  console.log('|---|---|---|---|---|---|');
  for (const k of MARKS) {
    const c = sumCells(games.map((x) => x.cells[k] ?? [0, 0, 0, 0]));
    const [lo, hi] = ci(boots[k]);
    const pct = (r: number, n: number): string => (n > 0 ? `${((100 * r) / n).toFixed(1)}%` : '—');
    console.log(`| ${k} | ${c[0] + c[1]} (${pct(c[0], c[0] + c[1])}) | ${c[2] + c[3]} (${pct(c[2], c[2] + c[3])}) | ${point[k].toFixed(2)} [${lo.toFixed(2)}, ${hi.toFixed(2)}] | ${STRENGTH[k].toFixed(2)} | ${Math.exp(point[k]).toFixed(2)}× / ${Math.exp(STRENGTH[k]).toFixed(2)}× |`);
  }
  const t7b = sumCells(games.map((x) => x.t7base));
  console.log(`(T7 baseline pairs: n=${t7b.reduce((a, b) => a + b, 0)}, log OR ${logOR(t7b).toFixed(2)})`);
  for (const [name, key] of [['T8', 't8base'], ['T6', 't6base']] as const) {
    const c = sumCells(games.map((x) => x[key]));
    console.log(`(${name} baseline: n=${c.reduce((a, b) => a + b, 0)}, log OR ${logOR(c).toFixed(2)})`);
  }
  console.log('\nMarked seats: real red rate vs the posterior (default, flags on / off):');
  console.log('| term | n | real red | P(red) on | P(red) off |');
  console.log('|---|---|---|---|---|');
  for (const k of Object.keys(games.reduce<Record<string, number>>((a, x) => { for (const kk of Object.keys(x.reads)) a[kk] = 1; return a; }, {}))) {
    const r = games.reduce((a, x) => { const q = x.reads[k]; if (q) { a.n += q.n; a.y += q.y; a.on += q.on; a.off += q.off; } return a; }, { n: 0, y: 0, on: 0, off: 0 });
    console.log(`| ${k} | ${r.n} | ${(r.y / r.n).toFixed(3)} | ${(r.on / r.n).toFixed(3)} | ${(r.off / r.n).toFixed(3)} |`);
  }
  const tot = games.reduce((a, x) => [a[0] + x.thumbOnThumb[0], a[1] + x.thumbOnThumb[1]], [0, 0]);
  console.log(`\nThumb proposing the other thumb (with himself): the proposer is Merlin ${tot[0]}/${tot[1]} (fixed ε = 0.03 per proposal)`);
  if (miAll.length > 0) {
    const hit = miAll.filter((r) => (r.d > 0) === (r.y === 1)).length;
    const [lo, hi] = ci(kappas);
    console.log(`Merlin consistency: ${miAll.length} Percival points with c_A ≠ c_B; the higher-c thumb is Merlin ${hit}/${miAll.length} (${((100 * hit) / miAll.length).toFixed(1)}%); fitted κ ${kHat.toFixed(2)} [${lo.toFixed(2)}, ${hi.toFixed(2)}] vs fixed κ = ${MERLIN_INFO_KAPPA_1210}`);
  }
  const out = arg('--json');
  if (out) fs.writeFileSync(out, JSON.stringify({ point, boots, kHat }));
}

main();
