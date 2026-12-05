/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 資訊等級（站長 2026-12-05「梅林學忠臣，不是忠臣學梅林」）：每一局每個藍方玩家的動作「顯示出」他知道多少紅方位置，
 * 跟同一局派西、梅林的基準比。
 *
 * - 顯示出的資訊（位元）：只看他自己的票（非強制、他不是隊長；每個人投的是同一批隊，所以可以直接比）。
 *   對他來說紅方可能的位置 = 其他九個座位裡挑四個（十人局 126 種）；先驗均勻。每一票的似然：贊成 → 這組位置下隊上沒紅 a、有紅 b；反對 → 1 − a、1 − b；
 *   a、b = 這一批局所有藍方票的實際比例（P(贊成 | 隊上沒紅)、P(贊成 | 有紅)），所以亂投的人約 0 位元、投得比平均藍方準的人為正。後驗之後：位元 = log2(真正那組位置的後驗 ÷ 先驗)；熵 = 後驗的熵（位元，越低越確定）。
 * - 同一局的基準：派西、梅林的實際位元；另外「梅林全用資訊」= 同一批票改成梅林照他看得到的紅投（贊成 ⇔ 隊上沒有他看得到的紅），
 *   當作「梅林知道的量」（梅林藏起來時實際位元會掉，派西追到梅林的實際位元不代表追到梅林知道的量）。
 * - 某個忠臣「到派西等級」= 他的位元 ≥ 同一局派西的位元；「到梅林等級」同理（含派西：派西 ≥ 梅林）。
 * - 梅林看起來像忠臣 = 刺客讀者（`ibrMetrics.assassinSeatPosts`）對梅林的後驗不高於這一局後驗最高的忠臣；也報平均後驗與倍數。
 * - 站長兩個目標（每一局）：理想 = 至少一個忠臣到派西等級、派西到梅林等級、梅林像忠臣；
 *   完美 = 至少兩個忠臣到派西等級、到梅林等級的（含派西）至少兩個、派西到梅林等級、梅林像忠臣。
 * - 梅林／派西的票有幾成在「前 20% 忠臣投得出來的範圍」外（同一個公開情境前 20% 忠臣投這一票的機率 < 5%；`HumanMimicTiers.ts`）。
 *
 * 只輸出總數與比例，沒有任何一局或任何名字。
 *
 *   npx tsx scripts/knights/rsi/infoLevel.ts --human --sim FILE.json:紅id|藍id:標籤 ... --md ../../docs/ai/rsi/redblue/info_level.md
 */
import * as fs from 'fs';
import type { ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';
import { pApprove, topTables } from '../../../src/ai/HumanMimic';
import { assassinSeatPosts } from './ibrMetrics';
import { decisionsOf, loadTenSplit } from './humanMimicFit';
import { gameOfCompact, type CompactGame } from './redBlueSim';

const RED = new Set(['assassin', 'morgana', 'mordred', 'oberon', 'minion']);
const MERLIN_SEES = new Set(['assassin', 'morgana', 'oberon', 'minion']);

function combos(xs: readonly number[], k: number): number[][] {
  const out: number[][] = [];
  const rec = (i: number, acc: number[]): void => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let j = i; j < xs.length; j++) { acc.push(xs[j]); rec(j + 1, acc); acc.pop(); }
  };
  rec(0, []);
  return out;
}

export interface SeatInfo { bits: number; entropy: number; votes: number }

/** 某個座位的票顯示出的資訊；`oracle` 給了就把他的票換成 oracle(隊) 的結果（同一批票）。 */
export function revealedInfo(g: ReplayGame, seat: number, ab: { a: number; b: number }, oracle?: (team: readonly number[]) => boolean): SeatInfo {
  const n = g.playerCount;
  const reds = g.seatRoles.filter((r) => RED.has(r)).length;
  const others = Array.from({ length: n }, (_, i) => i + 1).filter((s) => s !== seat);
  const sets = combos(others, reds).map((c) => c.reduce((m, s) => m | (1 << s), 0));
  const truth = g.seatRoles.reduce((m, r, i) => (RED.has(r) ? m | (1 << (i + 1)) : m), 0);
  const logw = new Float64Array(sets.length);
  const la = [Math.log(1 - ab.a), Math.log(ab.a)]; const lb = [Math.log(1 - ab.b), Math.log(ab.b)];
  let votes = 0;
  for (const p of g.proposals) {
    if (p.forced || p.votesReliable === false || p.leaderSeat === seat) continue;
    const mask = p.teamSeats.reduce((m, s) => m | (1 << s), 0);
    const yes = oracle ? oracle(p.teamSeats) : p.votes[seat - 1];
    votes++;
    for (let i = 0; i < sets.length; i++) {
      const clean = (sets[i] & mask) === 0;
      logw[i] += (clean ? la : lb)[yes ? 1 : 0];
    }
  }
  const mx = Math.max(...logw);
  let z = 0;
  for (let i = 0; i < sets.length; i++) z += Math.exp(logw[i] - mx);
  let h = 0; let pt = 0;
  for (let i = 0; i < sets.length; i++) {
    const p = Math.exp(logw[i] - mx) / z;
    if (p > 0) h -= p * Math.log2(p);
    if (sets[i] === truth) pt = p;
  }
  return { bits: Math.log2(Math.max(1e-12, pt) * sets.length), entropy: h, votes };
}

interface Agg {
  label: string; games: number;
  bitsL: number; bitsP: number; bitsM: number; bitsMo: number; hL: number; hP: number; hM: number;
  loyalAtP: number[]; loyalAtM: number[]; atMinclP: number[];
  pAtM: number; pAtMo: number; loyalAtMo: number;
  merlinLooksLoyal: number; postM: number; postL: number; postN: number; merlinTop: number;
  ideal: number; perfect: number; idealO: number;
  outM: [number, number]; outP: [number, number];
}

/** 這一批局藍方票的 P(贊成 | 隊上沒紅)、P(贊成 | 有紅)（非強制、不算隊長）。 */
export function blueVoteRates(games: readonly ReplayGame[]): { a: number; b: number } {
  const c = [[1, 2], [1, 2]]; // [沒紅／有紅][贊成, 票數]（加一平滑）
  for (const g of games) for (const p of g.proposals) {
    if (p.forced || p.votesReliable === false) continue;
    const dirty = p.teamSeats.some((s) => RED.has(g.seatRoles[s - 1])) ? 1 : 0;
    p.votes.forEach((v, k) => { if (k + 1 === p.leaderSeat || RED.has(g.seatRoles[k])) return; c[dirty][1]++; if (v) c[dirty][0]++; });
  }
  return { a: c[0][0] / c[0][1], b: c[1][0] / c[1][1] };
}

export function infoLevel(label: string, games: readonly ReplayGame[]): Agg & { ab: { a: number; b: number } } {
  const ten = games.filter((g) => g.playerCount === 10 && g.seatRoles.includes('merlin') && g.seatRoles.includes('percival'));
  const ab = blueVoteRates(ten);
  const posts = assassinSeatPosts(ten);
  const a: Agg = {
    label, games: 0, bitsL: 0, bitsP: 0, bitsM: 0, bitsMo: 0, hL: 0, hP: 0, hM: 0,
    loyalAtP: [0, 0, 0, 0, 0], loyalAtM: [0, 0, 0, 0, 0], atMinclP: [0, 0, 0, 0, 0, 0],
    pAtM: 0, pAtMo: 0, loyalAtMo: 0, merlinLooksLoyal: 0, postM: 0, postL: 0, postN: 0, merlinTop: 0,
    ideal: 0, perfect: 0, idealO: 0, outM: [0, 0], outP: [0, 0],
  };
  const out = Object.assign(a, { ab: ab });
  let nL = 0;
  const top = topTables();
  ten.forEach((g, gi) => {
    const m = g.seatRoles.indexOf('merlin') + 1;
    const pc = g.seatRoles.indexOf('percival') + 1;
    const loyals = g.seatRoles.map((r, i) => (r === 'loyal' ? i + 1 : 0)).filter((s) => s > 0);
    const iM = revealedInfo(g, m, ab);
    const iMo = revealedInfo(g, m, ab, (team) => !team.some((s) => MERLIN_SEES.has(g.seatRoles[s - 1])));
    const iP = revealedInfo(g, pc, ab);
    const iL = loyals.map((s) => revealedInfo(g, s, ab));
    a.games++;
    a.bitsM += iM.bits; a.bitsMo += iMo.bits; a.bitsP += iP.bits; a.hM += iM.entropy; a.hP += iP.entropy;
    for (const x of iL) { a.bitsL += x.bits; a.hL += x.entropy; nL++; }
    const atP = iL.filter((x) => x.bits >= iP.bits).length;
    const atM = iL.filter((x) => x.bits >= iM.bits).length;
    const atMo = iL.filter((x) => x.bits >= iMo.bits).length;
    const pM = iP.bits >= iM.bits; const pMo = iP.bits >= iMo.bits;
    a.loyalAtP[Math.min(4, atP)]++; a.loyalAtM[Math.min(4, atM)]++; a.atMinclP[Math.min(5, atM + (pM ? 1 : 0))]++;
    if (pM) a.pAtM++;
    if (pMo) a.pAtMo++;
    a.loyalAtMo += atMo;
    const post = posts[gi];
    let looks = false;
    if (post) {
      const pm = post.get(m) ?? 0;
      const pl = loyals.map((s) => post.get(s) ?? 0);
      looks = pm <= Math.max(...pl);
      a.postM += pm; a.postL += pl.reduce((x, y) => x + y, 0) / pl.length; a.postN++;
      if (pm >= Math.max(...post.values())) a.merlinTop++;
      if (looks) a.merlinLooksLoyal++;
    }
    if (atP >= 1 && pM && looks) a.ideal++;
    if (atP >= 1 && pMo && looks) a.idealO++;
    if (atP >= 2 && atM + (pM ? 1 : 0) >= 2 && pM && looks) a.perfect++;
    for (const v of decisionsOf(g).votes) {
      if (v.ctx.g !== 'M' && v.ctx.g !== 'P') continue;
      const q = pApprove({ ...v.ctx, g: 'L', k: 0 }, top);
      const pr = v.approve ? q : 1 - q;
      const o = v.ctx.g === 'M' ? a.outM : a.outP;
      o[1]++; if (pr < 0.05) o[0]++;
    }
  });
  const d = a.games || 1;
  a.bitsL /= nL || 1; a.hL /= nL || 1; a.bitsP /= d; a.bitsM /= d; a.bitsMo /= d; a.hP /= d; a.hM /= d;
  a.postM /= a.postN || 1; a.postL /= a.postN || 1;
  return out;
}

const pct = (x: number, n: number): string => (n ? `${((100 * x) / n).toFixed(1)}%` : '—');
const f2 = (x: number): string => x.toFixed(2);

export function report(rows: readonly (Agg & { ab: { a: number; b: number } })[]): string {
  const L: string[] = [];
  L.push('# 資訊等級：忠臣追到派西、派西追到梅林、梅林像忠臣（站長 2026-12-05）', '');
  L.push('產生：`packages/server/scripts/knights/rsi/infoLevel.ts`。只有總數與比例。定義見腳本開頭；重點：', '');
  L.push('- 「顯示出的資訊」只看票（每個人投的是同一批隊），= log2(真正紅方位置的後驗 ÷ 先驗)，先驗 = 126 種位置均勻；票的似然用這批局藍方的實際贊成率 a = P(贊成｜隊上沒紅)、b = P(贊成｜有紅)，亂投 ≈ 0 位元，越高 = 他的票越貼近真相。');
  L.push('- 基準在同一局：派西、梅林的實際位元；「梅林全用資訊」= 同一批票照梅林看得到的紅投的位元（梅林知道的量）。');
  L.push('- 梅林像忠臣 = 刺客讀者對梅林的後驗不高於後驗最高的忠臣。', '');
  L.push('## 平均位元與熵', '');
  L.push('| 資料 | 局數 | a／b | 忠臣位元 | 派西位元 | 梅林位元（實際） | 梅林全用資訊 | 忠臣熵 | 派西熵 | 梅林熵 |');
  L.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) L.push(`| ${r.label} | ${r.games} | ${f2(r.ab.a)}／${f2(r.ab.b)} | ${f2(r.bitsL)} | ${f2(r.bitsP)} | ${f2(r.bitsM)} | ${f2(r.bitsMo)} | ${f2(r.hL)} | ${f2(r.hP)} | ${f2(r.hM)} |`);
  L.push('', '## 每一局幾個忠臣到派西等級／梅林等級', '');
  L.push('| 資料 | 到派西：0 | 1 | 2 | 3 | 4 | 到梅林（含派西）：0 | 1 | 2 | 3+ | 派西到梅林（實際） | 派西到梅林全用資訊 | 每局忠臣到梅林全用資訊 |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    const g = r.games;
    L.push(`| ${r.label} | ${r.loyalAtP.map((x) => pct(x, g)).join(' | ')} | ${pct(r.atMinclP[0], g)} | ${pct(r.atMinclP[1], g)} | ${pct(r.atMinclP[2], g)} | ${pct(r.atMinclP.slice(3).reduce((x, y) => x + y, 0), g)} | ${pct(r.pAtM, g)} | ${pct(r.pAtMo, g)} | ${(r.loyalAtMo / (g || 1)).toFixed(2)} |`);
  }
  L.push('', '## 梅林像不像忠臣（刺客讀者）＋站長兩個目標', '');
  L.push('| 資料 | 刺客對梅林的平均後驗 | 對忠臣的平均後驗 | 倍數 | 梅林是後驗最高的 | 梅林像忠臣 | 理想（實際梅林基準） | 理想（梅林全用資訊基準） | 完美 | 梅林票在前 20% 忠臣範圍外 | 派西票在範圍外 |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    L.push(`| ${r.label} | ${pct(r.postM, 1)} | ${pct(r.postL, 1)} | ${r.postL ? (r.postM / r.postL).toFixed(2) : '—'} | ${pct(r.merlinTop, r.postN)} | ${pct(r.merlinLooksLoyal, r.postN)} | ${pct(r.ideal, r.games)} | ${pct(r.idealO, r.games)} | ${pct(r.perfect, r.games)} | ${pct(r.outM[0], r.outM[1])} | ${pct(r.outP[0], r.outP[1])} |`);
  }
  L.push('', '（刺客讀者學另一折，局數少時偏差大。位元只看票，派隊與湖中沒算進來。）', '');
  return L.join('\n');
}

function main(): void {
  const argv = process.argv.slice(2);
  const arg = (n: string): string | undefined => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const rows: ReturnType<typeof infoLevel>[] = [];
  if (argv.includes('--human')) {
    const { ten, test } = loadTenSplit();
    rows.push(infoLevel('真人十人局（全部）', ten.map((h) => h.game)));
    rows.push(infoLevel('真人十人局（後一半）', test.map((h) => h.game)));
  }
  argv.forEach((x, i) => {
    if (x !== '--sim') return;
    const [file, cell, label] = argv[i + 1].split(':');
    const sim = JSON.parse(fs.readFileSync(file, 'utf8')) as { cells: Record<string, [number, number, string, CompactGame | null][]> };
    const games = (sim.cells[cell] ?? []).filter((r) => r[3]).map((r) => gameOfCompact(`S${r[0]}`, r[3]!));
    rows.push(infoLevel(label ?? cell, games));
  });
  const md = report(rows);
  const out = arg('--md');
  if (out) fs.writeFileSync(out, md); else console.log(md);
}

if (process.argv[1]?.endsWith('infoLevel.ts')) main();
