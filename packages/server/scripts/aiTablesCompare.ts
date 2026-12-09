/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * AI騎士 三張真人資料表「凍結快照版 vs 牌譜總庫版」的對照量測（2026-12-08，站長裁定「改用總庫重算」）。
 *
 *   cd packages/server && npx tsx scripts/aiTablesCompare.ts [--cut 2026-10-01] [--folds 5] [--boot 2000]
 *       [--iters 3000] [--l2 VALUE] [--json out.json] [--md out.md]
 *
 * 三張表：刺殺模型權重（`assassinModelWeights*.ts`）、信念概似表（`belief/likelihoods*.json`）、
 * 好人湖用的任務失敗牌次數表（`GoodLakeInfo.MISSION_FAIL_COUNTS`／`missionFailCounts.gamedb.ts`）。
 *
 * 量什麼：
 *   1. 局數：快照（sheets_cache 牌譜）與總庫（game_db）各有幾局、重疊幾局、重疊的局內容一不一樣。
 *   2. 逐格差異：信念表每一格換成執行期實際用的機率（和 `BayesBelief` 相同的平滑）比新舊；任務失敗牌表用 `GoodLakeInfo` 的加 ½ 平滑；
 *      刺殺權重比「權重 × 特徵標準差」（各特徵尺度不同，原始權重不能直接比），再看兩組權重在總庫每一局挑的刺殺目標一不一樣。
 *   3. 樣本外：測試局 = 總庫裡「不在快照裡」的局——舊表完全沒看過。新流程不能用整個總庫擬合的表（測試局在裡面），所以另外擬合：
 *        - 時間切分：`--cut` 之前的局擬合、之後（且不在快照裡）的局測試；
 *        - 交叉擬合：不在快照裡的局分 `--folds` 折，每一折用「總庫扣掉這一折」擬合。
 *      刺殺：刺中率、前二、對數損失、Brier（候選人上的多類）。信念表：給定真實身分，每一個動作的對數損失／Brier（投票、梅林與莫甘娜的票、鐵咬票、
 *      派隊、任務失敗張數、紅方湖宣告）。差異的 95% 區間用局的自助法（`--boot` 次，固定種子）。
 *      刺殺的 λ 預設沿用總庫版權重檔記的那個（整個總庫交叉驗證挑的），不在每一次擬合重挑。
 *
 * 不量什麼：後驗校準、人類 PR 量尺、自我對打要整個程序換表（`AVALON_AI_TABLES=gamedb`），用原本的腳本各跑一次比。
 * 只輸出彙總數字，沒有名字、沒有單局內容。
 */
import * as fs from 'fs';
import * as path from 'path';
import { ASSASSIN_FEATURE_NAMES } from '../src/ai/assassin/AssassinModel';
import { ASSASSIN_MODEL_WEIGHTS } from '../src/ai/assassin/assassinModelWeights';
import { ASSASSIN_MODEL_WEIGHTS_GAMEDB } from '../src/ai/assassin/assassinModelWeights.gamedb';
import { buildExample, fitAssassinWeights, fnv1a, softmax, type Example } from '../src/ai/assassin/assassinTrain';
import TABLE_SNAPSHOT from '../src/ai/belief/likelihoods.json';
import TABLE_GAMEDB from '../src/ai/belief/likelihoods_gamedb.json';
import { fitTables, missionFailCounts, type FitGame } from '../src/ai/belief/fitLikelihoods';
import { seededRandom } from '../src/ai/benchmark/agreement';
import { campOf, type ReplayGame } from '../src/ai/benchmark/sheetsReplay';
import { loadTableGames } from '../src/ai/benchmark/tableGames';
import { MISSION_FAIL_COUNTS } from '../src/ai/GoodLakeInfo';
import { MISSION_FAIL_COUNTS_GAMEDB } from '../src/ai/missionFailCounts.gamedb';

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const CUT = arg('--cut') ?? '2026-10-01';
const FOLDS = Number(arg('--folds') ?? 5);
const BOOT = Number(arg('--boot') ?? 2000);
const ITERS = Number(arg('--iters') ?? 3000);
const L2 = Number(arg('--l2') ?? /λ=([0-9.]+)/.exec(ASSASSIN_MODEL_WEIGHTS_GAMEDB.version)?.[1] ?? 0.1);

type Cells = Record<string, [number, number]>;
interface HumanTable {
  games: number;
  vote: Cells; voteRole: Cells; voteBite?: Cells; redLake: Cells;
  proposal: Record<string, number>; proposalRole: Record<string, number>;
  mission: Record<string, number[]>;
}

// ── 執行期用的機率（和 BayesBelief.ts 的真人表讀法相同） ─────────────────
const smooth = (hit: number, n: number): number => (hit + 1) / (n + 2);
const cellP = (cells: Cells | undefined, key: string): number => { const c = cells?.[key] ?? [1, 2]; return smooth(c[0], c[1]); };
function proposalP(tab: Record<string, number>, prefix: string, k: number): number {
  let total = 0;
  for (let j = 0; j <= 5; j++) total += (tab[`${prefix}|${j}`] ?? 0) + 1;
  return ((tab[`${prefix}|${k}`] ?? 0) + 1) / total;
}
function missionP(t: HumanTable, round: number, reds: number, fails: number): number {
  const d = t.mission[`${round}|${reds}`];
  if (!d) return fails === reds ? 0.9 : 0.1;
  const n = d.slice(0, reds + 1).reduce((a, b) => a + b + 1, 0);
  return ((d[fails] ?? 0) + 1) / n;
}
/** `GoodLakeInfo.missionLikelihood` on a given table (add-½). */
function lakeMissionP(table: readonly (readonly (readonly number[])[])[], round: number, k: number, f: number): number {
  if (f < 0 || f > k) return 0;
  if (k === 0) return 1;
  const row = table[round - 1]?.[k] ?? [];
  let total = 0;
  for (let i = 0; i <= k; i++) total += (row[i] ?? 0) + 0.5;
  return ((row[f] ?? 0) + 0.5) / total;
}

// ── 逐格差異 ───────────────────────────────────────────────────
interface CellDiff { table: string; cell: string; oldP: number; newP: number; oldN: number; newN: number }
function tableDiffs(oldT: HumanTable, newT: HumanTable): CellDiff[] {
  const out: CellDiff[] = [];
  for (const name of ['vote', 'voteRole', 'voteBite', 'redLake'] as const) {
    const a = oldT[name] ?? {}, b = newT[name] ?? {};
    for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      out.push({ table: name, cell: key, oldP: cellP(a, key), newP: cellP(b, key), oldN: a[key]?.[1] ?? 0, newN: b[key]?.[1] ?? 0 });
    }
  }
  for (const name of ['proposal', 'proposalRole'] as const) {
    const a = oldT[name], b = newT[name];
    for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      const parts = key.split('|');
      const k = Number(parts.pop());
      const prefix = parts.join('|');
      out.push({ table: name, cell: key, oldP: proposalP(a, prefix, k), newP: proposalP(b, prefix, k), oldN: a[key] ?? 0, newN: b[key] ?? 0 });
    }
  }
  for (const key of [...new Set([...Object.keys(oldT.mission), ...Object.keys(newT.mission)])].sort()) {
    const [round, reds] = key.split('|').map(Number);
    for (let f = 0; f <= reds; f++) {
      out.push({
        table: 'mission', cell: `${key}|失敗${f}`, oldP: missionP(oldT, round, reds, f), newP: missionP(newT, round, reds, f),
        oldN: oldT.mission[key]?.[f] ?? 0, newN: newT.mission[key]?.[f] ?? 0,
      });
    }
  }
  return out;
}
function lakeTableDiffs(): CellDiff[] {
  const out: CellDiff[] = [];
  for (let round = 1; round <= 5; round++) for (let k = 1; k <= 4; k++) {
    const a = MISSION_FAIL_COUNTS[round - 1]?.[k] ?? [], b = MISSION_FAIL_COUNTS_GAMEDB[round - 1]?.[k] ?? [];
    if (!a.length && !b.length) continue;
    for (let f = 0; f <= k; f++) {
      out.push({
        table: 'missionFailCounts', cell: `R${round}|紅${k}|失敗${f}`,
        oldP: lakeMissionP(MISSION_FAIL_COUNTS, round, k, f), newP: lakeMissionP(MISSION_FAIL_COUNTS_GAMEDB, round, k, f), oldN: a[f] ?? 0, newN: b[f] ?? 0,
      });
    }
  }
  return out;
}
function summarise(diffs: readonly CellDiff[]): { cells: number; maxAbs: number; meanAbs: number; weightedMeanAbs: number; onlyOld: number; onlyNew: number; top: CellDiff[] } {
  const abs = diffs.map((d) => Math.abs(d.newP - d.oldP));
  const wsum = diffs.reduce((a, d) => a + d.newN, 0);
  return {
    cells: diffs.length,
    maxAbs: Math.max(0, ...abs),
    meanAbs: abs.reduce((a, b) => a + b, 0) / Math.max(1, abs.length),
    weightedMeanAbs: diffs.reduce((a, d, i) => a + d.newN * abs[i], 0) / Math.max(1, wsum),
    onlyOld: diffs.filter((d) => d.oldN > 0 && d.newN === 0).length,
    onlyNew: diffs.filter((d) => d.oldN === 0 && d.newN > 0).length,
    top: [...diffs].sort((x, y) => Math.abs(y.newP - y.oldP) - Math.abs(x.newP - x.oldP)).slice(0, 5),
  };
}

// ── 自助法 ─────────────────────────────────────────────────────
/** 每局一個數（新 − 舊的總和）與分母 → 平均差與 95% 區間（局的自助法）。 */
function bootDiff(perGame: readonly { d: number; n: number }[], seed: string): { mean: number; lo: number; hi: number } {
  const tot = (rows: readonly { d: number; n: number }[]): number => { let d = 0, n = 0; for (const r of rows) { d += r.d; n += r.n; } return n ? d / n : 0; };
  const mean = tot(perGame);
  if (BOOT <= 0 || perGame.length === 0) return { mean, lo: mean, hi: mean };
  const rnd = seededRandom(`aiTablesCompare|${seed}`);
  const stats: number[] = [];
  for (let b = 0; b < BOOT; b++) {
    let d = 0, n = 0;
    for (let i = 0; i < perGame.length; i++) { const r = perGame[Math.floor(rnd() * perGame.length)]; d += r.d; n += r.n; }
    stats.push(n ? d / n : 0);
  }
  stats.sort((a, b) => a - b);
  return { mean, lo: stats[Math.floor(0.025 * BOOT)], hi: stats[Math.min(BOOT - 1, Math.floor(0.975 * BOOT))] };
}

// ── 刺殺 ───────────────────────────────────────────────────────
interface AssassinScore { hit: number; top2: number; logLoss: number; brier: number }
function scoreAssassin(ex: Example, weights: readonly number[]): AssassinScore {
  const scores = ex.rows.map((row) => row.reduce((s, v, j) => s + v * weights[j], 0));
  const p = softmax(scores);
  const order = scores.map((s, i) => ({ s, i })).sort((a, b) => b.s - a.s || a.i - b.i);
  let brier = 0;
  p.forEach((pc, c) => { brier += (pc - (c === ex.label ? 1 : 0)) ** 2; });
  return {
    hit: order[0].i === ex.label ? 1 : 0,
    top2: order[0].i === ex.label || order[1]?.i === ex.label ? 1 : 0,
    logLoss: -Math.log(Math.max(p[ex.label], 1e-12)),
    brier,
  };
}
interface AssassinEval {
  n: number; humanHit: number; randomHit: number;
  old: AssassinScore; new: AssassinScore;
  diff: Record<keyof AssassinScore, { mean: number; lo: number; hi: number }>;
}
function evalAssassin(pairs: readonly { ex: Example; newW: readonly number[] }[], seed: string): AssassinEval {
  const rows = pairs.map(({ ex, newW }) => ({ ex, o: scoreAssassin(ex, ASSASSIN_MODEL_WEIGHTS.weights), n: scoreAssassin(ex, newW) }));
  const n = rows.length;
  const mean = (f: (r: typeof rows[number]) => number): number => (n ? rows.reduce((a, r) => a + f(r), 0) / n : 0);
  const keys = ['hit', 'top2', 'logLoss', 'brier'] as const;
  const agg = (which: 'o' | 'n'): AssassinScore => Object.fromEntries(keys.map((k) => [k, mean((r) => r[which][k])])) as unknown as AssassinScore;
  return {
    n,
    humanHit: mean((r) => (r.ex.humanSeat === r.ex.merlinSeat ? 1 : 0)),
    randomHit: mean((r) => 1 / r.ex.candidates.length),
    old: agg('o'), new: agg('n'),
    diff: Object.fromEntries(keys.map((k) => [k, bootDiff(rows.map((r) => ({ d: r.n[k] - r.o[k], n: 1 })), `${seed}|${k}`)])) as AssassinEval['diff'],
  };
}

// ── 信念表：每個動作的預測損失 ─────────────────────────────────
const COMPONENTS = ['vote', 'voteRole', 'voteBite', 'proposal', 'mission', 'redLake'] as const;
type Component = typeof COMPONENTS[number];
type Loss = Record<Component, { n: number; logLoss: number; brier: number }>;
const emptyLoss = (): Loss => Object.fromEntries(COMPONENTS.map((c) => [c, { n: 0, logLoss: 0, brier: 0 }])) as Loss;

/** 一局裡每個動作在表 `t` 下的損失總和（事件的定義和 `fitTables` 數的一樣）。 */
function gameLoss(g: FitGame, t: HumanTable): Loss {
  const out = emptyLoss();
  const add = (c: Component, p: number, binaryHit?: boolean): void => {
    const pe = binaryHit === undefined ? p : binaryHit ? p : 1 - p;
    out[c].n++;
    out[c].logLoss += -Math.log(Math.max(pe, 1e-12));
    out[c].brier += (1 - pe) ** 2;
  };
  const red = (seat: number): boolean => campOf(g.seatRoles[seat - 1]) === 'evil';
  const bucket = (round: number): string => (round <= 2 ? 'r12' : 'r3');
  for (const p of g.proposals) {
    const reds = p.teamSeats.filter(red).length;
    if (p.teamSeats.includes(p.leaderSeat)) {
      const k = p.teamSeats.filter((s) => s !== p.leaderSeat && red(s)).length;
      add('proposal', proposalP(t.proposal, `${red(p.leaderSeat) ? 'evil' : 'good'}|${bucket(p.round)}`, k));
    }
    if (p.forced || !p.votesReliable) continue;
    const failedBefore = g.quests.filter((q) => q.round < p.round && q.failCount >= (q.round === 4 ? 2 : 1));
    const lastFail = failedBefore[failedBefore.length - 1];
    const bitten = lastFail ? lastFail.teamSeats.filter((s) => !p.teamSeats.includes(s)) : [];
    if (bitten.length === 1 && bitten[0] !== p.leaderSeat) add('voteBite', cellP(t.voteBite, red(bitten[0]) ? 'evil' : 'good'), p.votes[bitten[0] - 1]);
    for (let seat = 1; seat <= 10; seat++) {
      const tail = `${p.teamSeats.includes(seat) ? 'on' : 'off'}|${reds > 0 ? 'red' : 'clean'}|${bucket(p.round)}`;
      add('vote', cellP(t.vote, `${red(seat) ? 'evil' : 'good'}|${tail}`), p.votes[seat - 1]);
      const role = g.seatRoles[seat - 1];
      if (role === 'merlin' || role === 'morgana') add('voteRole', cellP(t.voteRole, `${role}|${tail}`), p.votes[seat - 1]);
    }
  }
  for (const q of g.quests) add('mission', missionP(t, q.round, q.teamSeats.filter(red).length, q.failCount));
  for (const l of g.lakes) {
    if (!red(l.holderSeat) || l.claim === null) continue;
    add('redLake', cellP(t.redLake, red(l.targetSeat) ? 'evil' : 'good'), l.claim === 'evil');
  }
  return out;
}
interface BeliefEval { n: number; oldLogLoss: number; newLogLoss: number; oldBrier: number; newBrier: number; diffLogLoss: { mean: number; lo: number; hi: number } }
function evalBelief(pairs: readonly { game: FitGame; newT: HumanTable }[], seed: string): Record<Component, BeliefEval> {
  const oldT = TABLE_SNAPSHOT as unknown as HumanTable;
  const rows = pairs.map(({ game, newT }) => ({ o: gameLoss(game, oldT), n: gameLoss(game, newT) }));
  const out = {} as Record<Component, BeliefEval>;
  for (const c of COMPONENTS) {
    let n = 0, ol = 0, nl = 0, ob = 0, nb = 0;
    for (const r of rows) { n += r.o[c].n; ol += r.o[c].logLoss; nl += r.n[c].logLoss; ob += r.o[c].brier; nb += r.n[c].brier; }
    out[c] = {
      n, oldLogLoss: n ? ol / n : 0, newLogLoss: n ? nl / n : 0, oldBrier: n ? ob / n : 0, newBrier: n ? nb / n : 0,
      diffLogLoss: bootDiff(rows.map((r) => ({ d: r.n[c].logLoss - r.o[c].logLoss, n: r.o[c].n })), `${seed}|${c}`),
    };
  }
  return out;
}

// ── 主程式 ─────────────────────────────────────────────────────
function main(): void {
  const started = Date.now();
  const serverDir = path.resolve(__dirname, '..');
  const sheets = loadTableGames('sheets', serverDir);
  const db = loadTableGames('gamedb', serverDir);
  const sheetGames = new Map(sheets.games.map((g) => [g.id, g]));

  // 1. 局數與重疊
  const core = (g: ReplayGame): string => JSON.stringify([g.seatRoles, g.proposals.map((p) => [p.round, p.attempt, p.leaderSeat, p.teamSeats, p.votes, p.forced, p.votesReliable]), g.quests, g.assassinTargetSeat ?? null, g.winner]);
  const inSnapshot = new Set<string>();
  let same = 0, coreDiff = 0, lakeDiff = 0;
  for (const g of db.games) {
    const hit = (db.sheetIds.get(g.id) ?? []).find((id) => sheetGames.has(id));
    if (!hit) continue;
    inSnapshot.add(g.id);
    const s = sheetGames.get(hit) as ReplayGame;
    const c = core(s) !== core(g), l = JSON.stringify(s.lakes) !== JSON.stringify(g.lakes);
    if (c) coreDiff++;
    if (l) lakeDiff++;
    if (!c && !l) same++;
  }
  const fresh = db.games.filter((g) => !inSnapshot.has(g.id));
  const dateOf = (g: ReplayGame): string => db.dates.get(g.id) ?? '';
  const testT = fresh.filter((g) => dateOf(g) >= CUT);
  const trainT = db.games.filter((g) => { const d = dateOf(g); return d ? d < CUT : inSnapshot.has(g.id); });
  const foldOf = (g: ReplayGame): number => fnv1a(`aiTablesCompare|${g.id}`) % FOLDS;
  const counts = {
    snapshot: { games: sheets.games.length, tableGames: (TABLE_SNAPSHOT as unknown as HumanTable).games },
    gamedb: { games: db.games.length, tableGames: (TABLE_GAMEDB as unknown as HumanTable).games, lastDate: db.lastDate, digest: db.digest, rejected: db.rejected },
    overlap: { inBoth: inSnapshot.size, identical: same, differInVotesTeamsMissions: coreDiff, differInLakes: lakeDiff, snapshotNotInDb: sheets.games.length - inSnapshot.size },
    notInSnapshot: { games: fresh.length, datedFromCut: testT.length, cut: CUT },
  };
  console.log(JSON.stringify(counts));

  // 2. 逐格差異
  const oldT = TABLE_SNAPSHOT as unknown as HumanTable, newT = TABLE_GAMEDB as unknown as HumanTable;
  const diffs = tableDiffs(oldT, newT);
  const byTable: Record<string, ReturnType<typeof summarise>> = {};
  for (const name of [...new Set(diffs.map((d) => d.table))]) byTable[name] = summarise(diffs.filter((d) => d.table === name));
  byTable.missionFailCounts = summarise(lakeTableDiffs());
  // the lake table and the belief table's mission cells are the same statistic
  const lakeMatchesBelief = {
    snapshot: JSON.stringify(missionFailCounts(oldT.mission).map((r) => r.map((d) => { const x = [...d]; while (x.length && x[x.length - 1] === 0) x.pop(); return x; })))
      === JSON.stringify(MISSION_FAIL_COUNTS.map((r) => r.map((d) => { const x = [...d]; while (x.length && x[x.length - 1] === 0) x.pop(); return x; }))),
    gamedb: JSON.stringify(missionFailCounts(newT.mission)) === JSON.stringify(MISSION_FAIL_COUNTS_GAMEDB),
  };

  // 刺殺權重
  const examples = db.games.map(buildExample).filter((e): e is Example => e !== null);
  const d = ASSASSIN_FEATURE_NAMES.length;
  const mean = new Array<number>(d).fill(0), std = new Array<number>(d).fill(0);
  let rowsN = 0;
  for (const ex of examples) for (const row of ex.rows) { rowsN++; for (let j = 0; j < d; j++) mean[j] += row[j]; }
  for (let j = 0; j < d; j++) mean[j] /= Math.max(1, rowsN);
  for (const ex of examples) for (const row of ex.rows) for (let j = 0; j < d; j++) std[j] += (row[j] - mean[j]) ** 2;
  for (let j = 0; j < d; j++) std[j] = Math.sqrt(std[j] / Math.max(1, rowsN - 1));
  const weightRows = ASSASSIN_FEATURE_NAMES.map((name, j) => ({
    name, old: ASSASSIN_MODEL_WEIGHTS.weights[j], new: ASSASSIN_MODEL_WEIGHTS_GAMEDB.weights[j], std: std[j],
    oldStd: ASSASSIN_MODEL_WEIGHTS.weights[j] * std[j], newStd: ASSASSIN_MODEL_WEIGHTS_GAMEDB.weights[j] * std[j],
  }));
  const wAbs = weightRows.map((r) => Math.abs(r.newStd - r.oldStd));
  const argmax = (ex: Example, w: readonly number[]): number => ex.rows.map((row, i) => ({ s: row.reduce((a, v, j) => a + v * w[j], 0), i })).sort((a, b) => b.s - a.s || a.i - b.i)[0].i;
  const sameTarget = examples.filter((ex) => argmax(ex, ASSASSIN_MODEL_WEIGHTS.weights) === argmax(ex, ASSASSIN_MODEL_WEIGHTS_GAMEDB.weights)).length;
  const assassinWeights = {
    oldVersion: ASSASSIN_MODEL_WEIGHTS.version, newVersion: ASSASSIN_MODEL_WEIGHTS_GAMEDB.version,
    maxAbsStd: Math.max(...wAbs), meanAbsStd: wAbs.reduce((a, b) => a + b, 0) / wAbs.length,
    signFlips: weightRows.filter((r) => r.old * r.new < 0).map((r) => r.name),
    top: [...weightRows].sort((a, b) => Math.abs(b.newStd - b.oldStd) - Math.abs(a.newStd - a.oldStd)).slice(0, 6),
    sameTarget: { same: sameTarget, n: examples.length },
  };

  // 3. 樣本外
  const exById = new Map(examples.map((e) => [e.game.id, e]));
  const exOf = (games: readonly ReplayGame[]): Example[] => games.map((g) => exById.get(g.id)).filter((e): e is Example => e !== undefined);
  const fitA = (train: readonly ReplayGame[]): number[] => fitAssassinWeights(exOf(train), { l2: L2, folds: 5, iters: ITERS }).weights;
  const fitB = (train: readonly ReplayGame[]): HumanTable => ({ games: train.length, ...fitTables(train) }) as unknown as HumanTable;

  console.log(`temporal: train ${trainT.length}, test ${testT.length}; fitting…`);
  const wT = fitA(trainT), tT = fitB(trainT);
  const temporal = {
    cut: CUT, trainGames: trainT.length, testGames: testT.length, trainAssassin: exOf(trainT).length,
    assassin: evalAssassin(exOf(testT).map((ex) => ({ ex, newW: wT })), 'T|assassin'),
    belief: evalBelief(testT.map((game) => ({ game, newT: tT })), 'T|belief'),
  };
  const pairsA: { ex: Example; newW: readonly number[] }[] = [];
  const pairsB: { game: FitGame; newT: HumanTable }[] = [];
  for (let f = 0; f < FOLDS; f++) {
    const test = fresh.filter((g) => foldOf(g) === f);
    const held = new Set(test.map((g) => g.id));
    const train = db.games.filter((g) => !held.has(g.id));
    console.log(`cross-fit fold ${f + 1}/${FOLDS}: train ${train.length}, test ${test.length}`);
    const w = fitA(train), t = fitB(train);
    for (const ex of exOf(test)) pairsA.push({ ex, newW: w });
    for (const game of test) pairsB.push({ game, newT: t });
  }
  const crossFit = { folds: FOLDS, testGames: fresh.length, assassin: evalAssassin(pairsA, 'X|assassin'), belief: evalBelief(pairsB, 'X|belief') };

  const report = {
    generatedBy: 'packages/server/scripts/aiTablesCompare.ts', options: { cut: CUT, folds: FOLDS, boot: BOOT, iters: ITERS, l2: L2 },
    counts, tables: byTable, lakeMatchesBelief, assassinWeights, temporal, crossFit,
  };
  if (arg('--json')) fs.writeFileSync(path.resolve(arg('--json') as string), JSON.stringify(report, null, 1) + '\n');

  // Markdown
  const pp = (x: number): string => `${(100 * x).toFixed(1)}%`;
  const f4 = (x: number): string => x.toFixed(4);
  const ci = (x: { mean: number; lo: number; hi: number }, scale = 1, digits = 4): string =>
    `${x.mean >= 0 ? '+' : ''}${(x.mean * scale).toFixed(digits)} [${(x.lo * scale).toFixed(digits)}, ${(x.hi * scale).toFixed(digits)}]`;
  const NAMES: Record<string, string> = {
    vote: '投票（陣營 × 在不在隊上 × 隊上有沒有紅 × 回合段）', voteRole: '梅林／莫甘娜的票', voteBite: '鐵咬票', redLake: '紅方持湖宣告',
    proposal: '派隊（隊長陣營 × 回合段 × 隊上其他紅數）', proposalRole: '梅林／莫甘娜派隊', mission: '任務失敗張數（信念表，加 1 平滑）',
    missionFailCounts: '任務失敗張數（好人湖表，加 ½ 平滑）',
  };
  const md: string[] = [];
  md.push('#### 局數', '', '| | 局數 |', '|---|---|',
    `| 凍結快照（sheets_cache 牌譜）可重播 | ${counts.snapshot.games} |`,
    `| 牌譜總庫可重播（實戰、ok／warn、10 人；資料到 ${db.lastDate}） | ${counts.gamedb.games} |`,
    `| 兩邊都有 | ${counts.overlap.inBoth}（內容完全相同 ${same}；票／隊／任務不同 ${coreDiff}；湖不同 ${lakeDiff}） |`,
    `| 總庫有、快照沒有（舊表沒看過） | ${fresh.length}（其中日期 ≥ ${CUT}：${testT.length}） |`,
    `| 快照有、總庫沒有 | ${counts.overlap.snapshotNotInDb} |`, '');
  md.push('#### 逐格差異（執行期實際用的機率，新 − 舊）', '', '| 表 | 格數 | 最大變動 | 平均變動 | 依新表次數加權 | 變動最大的格（舊 → 新；次數 舊／新） |', '|---|---|---|---|---|---|');
  for (const [name, s] of Object.entries(byTable)) {
    md.push(`| ${NAMES[name] ?? name} | ${s.cells} | ${pp(s.maxAbs)} | ${pp(s.meanAbs)} | ${pp(s.weightedMeanAbs)} | ${s.top.slice(0, 3).map((t) => `\`${t.cell}\` ${pp(t.oldP)} → ${pp(t.newP)}（${t.oldN}／${t.newN}）`).join('；')} |`);
  }
  md.push('', `刺殺權重（權重 × 特徵標準差）：最大變動 ${assassinWeights.maxAbsStd.toFixed(3)}、平均 ${assassinWeights.meanAbsStd.toFixed(3)}；正負號相反的特徵：${assassinWeights.signFlips.join('、') || '無'}。`
    + `變動最大：${assassinWeights.top.map((r) => `\`${r.name}\` ${r.oldStd.toFixed(3)} → ${r.newStd.toFixed(3)}`).join('；')}。`
    + `總庫 ${examples.length} 局有刺殺的局裡，兩組權重挑同一個目標的有 ${sameTarget} 局（${pp(sameTarget / Math.max(1, examples.length))}）。`, '');
  const aRow = (label: string, e: AssassinEval): string =>
    `| ${label} | ${e.n} | ${pp(e.old.hit)} → ${pp(e.new.hit)}（${ci(e.diff.hit, 100, 1)}pp） | ${pp(e.old.top2)} → ${pp(e.new.top2)} | ${f4(e.old.logLoss)} → ${f4(e.new.logLoss)}（${ci(e.diff.logLoss)}） | ${f4(e.old.brier)} → ${f4(e.new.brier)}（${ci(e.diff.brier)}） | ${pp(e.humanHit)} | ${pp(e.randomHit)} |`;
  md.push('#### 樣本外：刺殺模型（舊權重 → 新流程；括號是新 − 舊與 95% 區間，局的自助法）', '',
    '| 測試局 | 局數 | 刺中率 | 前二 | 對數損失（越低越好） | Brier（越低越好） | 真人刺客 | 亂猜 |', '|---|---|---|---|---|---|---|---|',
    aRow(`時間切分（${CUT} 之前 ${temporal.trainAssassin} 局擬合）`, temporal.assassin),
    aRow(`快照沒有的局，${FOLDS} 折交叉擬合`, crossFit.assassin), '');
  const CN: Record<Component, string> = { vote: '投票', voteRole: '梅林／莫甘娜的票', voteBite: '鐵咬票', proposal: '派隊', mission: '任務失敗張數', redLake: '紅方湖宣告' };
  md.push('#### 樣本外：信念表（給定真實身分，每個動作的對數損失；舊表 → 新流程）', '',
    `| 動作 | 時間切分：次數 | 對數損失（新 − 舊，95% 區間） | Brier | ${FOLDS} 折交叉擬合：次數 | 對數損失（新 − 舊，95% 區間） | Brier |`, '|---|---|---|---|---|---|---|');
  for (const c of COMPONENTS) {
    const a = temporal.belief[c], b = crossFit.belief[c];
    md.push(`| ${CN[c]} | ${a.n} | ${f4(a.oldLogLoss)} → ${f4(a.newLogLoss)}（${ci(a.diffLogLoss)}） | ${f4(a.oldBrier)} → ${f4(a.newBrier)} | ${b.n} | ${f4(b.oldLogLoss)} → ${f4(b.newLogLoss)}（${ci(b.diffLogLoss)}） | ${f4(b.oldBrier)} → ${f4(b.newBrier)} |`);
  }
  md.push('');
  const text = md.join('\n');
  if (arg('--md')) fs.writeFileSync(path.resolve(arg('--md') as string), text);
  console.log(text);
  console.log(`lake table = belief mission cells: snapshot ${lakeMatchesBelief.snapshot}, gamedb ${lakeMatchesBelief.gamedb}; λ=${L2}; elapsed ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

main();
