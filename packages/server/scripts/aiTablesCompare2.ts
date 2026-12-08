/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 強者表與世界線表「現行版 vs 牌譜總庫版」的對照量測（2026-12-08；三張不在預設決策路徑上的表在 `aiTablesCompare.ts`）。
 *
 *   cd packages/server && npx tsx scripts/aiTablesCompare2.ts [--strong-cut 2026-11-04] [--wl-cut 2026-11-25] [--folds 5] [--boot 2000]
 *       [--wl-even even.json --wl-odd odd.json] [--wl-time time.json] [--facet-s --facet-table strong_s.json] [--json out.json]
 *
 * 強者表（`belief/likelihoods_strong*.json`）：
 *   1. 強者座位有幾個：原定義（強者分面前 5；名單照現行表 11/04 擬合時的排法，`--facet-s` = 改用 11/20 之後 S ≥ 65 的排法，
 *      這時 `--facet-table` 給對應的表）與站長 12/5 定義（生涯 ≥ 30 場且開打前 PR ≥ 80），兩個定義重疊多少。
 *   2. 逐格差異：每一格換成執行期用的機率（和 `BayesBelief` 相同的平滑）比 現行／總庫・原定義／總庫・12/5 定義。
 *   3. 樣本外：給定真實身分，每一個動作的對數損失。測試的動作分三組座位：原定義的強者座位、12/5 定義的強者座位、全部座位。
 *        - 時間切分：`--strong-cut`（現行表擬合的那一天）之後的局測試——現行表沒看過；總庫版用「這一天以前的局」另外擬合。
 *        - 交叉擬合：總庫裡不在凍結快照（sheets_cache）的局分 `--folds` 折，總庫版每一折用「總庫扣掉這一折」擬合。
 *          注意：現行強者表是 11/04 用 games_cache 擬合的，這批局大多在它的訓練資料裡，這一項對現行表偏樂觀。
 *      強者分面的名單（誰是前 5）用全部資料排的，時間切分也沒有重排——名單本身對測試局不是樣本外。
 *
 * 世界線表（`assassin/worldLines75Tables*.json`）：
 *   4. 疊加權重並列、格子的原始比例差多少。
 *   5. 每一個真人刺殺點用 `worldLines75` 算梅林的邊際：第一名是不是梅林、對數損失、Brier、兩張表第一名一不一樣。
 *        - 全部刺殺點：現行表、總庫表（都看過這些局）；`--wl-even`／`--wl-odd`（`worldLineStudy75.py --part export` 的 even／odd 表）
 *          給的話加一欄交叉擬合（偶數號的局用奇數號擬合的表），這一欄才是總庫版的樣本外。
 *        - 不在凍結快照（sheets_cache）的局的刺殺點：同上三欄（現行世界線表是 11/25 用 games_cache 擬合的，這批局大多在它的訓練資料裡）。
 *        - `--wl-cut`（現行表擬合的那一天）之後的刺殺點：現行表沒看過；`--wl-time`（`keySpotStudy.ts --source gamedb --until 那一天` 再 export）
 *          是總庫版對應的表。
 *
 * 只輸出彙總數字，沒有名字、沒有單局內容。
 */
import * as fs from 'fs';
import * as path from 'path';
import { fnv1a } from '../src/ai/assassin/assassinTrain';
import { worldLines75, type WorldLineTables } from '../src/ai/assassin/WorldLines75';
import WL_SNAPSHOT from '../src/ai/assassin/worldLines75Tables.json';
import WL_GAMEDB from '../src/ai/assassin/worldLines75Tables.gamedb.json';
import {
  backoff, facetSelector, fitTables, pr80Selector, type FitGame, type Selector, type Tables,
} from '../src/ai/belief/fitLikelihoods';
import STRONG_SNAPSHOT from '../src/ai/belief/likelihoods_strong.json';
import STRONG_GAMEDB from '../src/ai/belief/likelihoods_strong_gamedb.json';
import STRONG_GAMEDB_PR80 from '../src/ai/belief/likelihoods_strong_gamedb_pr80.json';
import { seededRandom } from '../src/ai/benchmark/agreement';
import { buildReplayObservation, seatId } from '../src/ai/benchmark/replayObservation';
import type { ReplayGame } from '../src/ai/benchmark/sheetsReplay';
import { joinDataset, loadTableGames } from '../src/ai/benchmark/tableGames';
import { loadStrongCohorts } from './strongCohort';

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const STRONG_CUT = arg('--strong-cut') ?? '2026-11-04';
const WL_CUT = arg('--wl-cut') ?? '2026-11-25';
const FOLDS = Number(arg('--folds') ?? 5);
const BOOT = Number(arg('--boot') ?? 2000);
const K = Number(arg('--strong-k') ?? 200);

type Cells = Record<string, [number, number]>;
const BINARY = ['vote', 'voteRole', 'voteKey', 'voteAlone', 'voteBite', 'redLake'] as const;
const COUNTS = ['proposal', 'proposalRole'] as const;
const SECTIONS = [...BINARY, ...COUNTS] as const;
type Section = typeof SECTIONS[number];

const smooth = (hit: number, n: number): number => (hit + 1) / (n + 2);
const cellP = (cells: Cells | undefined, key: string): number => { const c = cells?.[key] ?? [1, 2]; return smooth(c[0], c[1]); };
function proposalP(tab: Record<string, number>, key: string): number {
  const cut = key.lastIndexOf('|');
  const prefix = key.slice(0, cut);
  let total = 0;
  for (let j = 0; j <= 5; j++) total += (tab[`${prefix}|${j}`] ?? 0) + 1;
  return ((tab[key] ?? 0) + 1) / total;
}

// ── 逐格差異 ───────────────────────────────────────────────────
interface Diff { section: string; cell: string; a: number; b: number; n: number }
function tableDiffs(a: Tables, b: Tables): Diff[] {
  const out: Diff[] = [];
  for (const s of BINARY) {
    for (const key of Object.keys(a[s] ?? {})) {
      if (!(key in (b[s] ?? {}))) continue;
      out.push({ section: s, cell: key, a: cellP(a[s], key), b: cellP(b[s], key), n: Math.min(a[s][key][1], b[s][key][1]) });
    }
  }
  for (const s of COUNTS) {
    for (const key of Object.keys(a[s])) {
      if (!(key in b[s])) continue;
      out.push({ section: s, cell: key, a: proposalP(a[s], key), b: proposalP(b[s], key), n: Math.min(a[s][key], b[s][key]) });
    }
  }
  return out;
}
function summarise(d: readonly Diff[]): { cells: number; maxAbs: number; meanAbs: number; weightedMeanAbs: number; over2pp: number; over5pp: number; top: Diff[] } {
  let max = 0, sum = 0, w = 0, ws = 0, o2 = 0, o5 = 0;
  for (const x of d) {
    const e = Math.abs(x.a - x.b);
    max = Math.max(max, e); sum += e; w += x.n; ws += e * x.n;
    if (e > 0.02) o2++;
    if (e > 0.05) o5++;
  }
  const top = [...d].sort((x, y) => Math.abs(y.a - y.b) - Math.abs(x.a - x.b)).slice(0, 8)
    .map((x) => ({ ...x, a: +x.a.toFixed(4), b: +x.b.toFixed(4), n: Math.round(x.n) }));
  return { cells: d.length, maxAbs: max, meanAbs: d.length ? sum / d.length : 0, weightedMeanAbs: w ? ws / w : 0, over2pp: o2, over5pp: o5, top };
}

// ── 樣本外：對數損失 ───────────────────────────────────────────
type Loss = Record<Section, { n: number; ll: number }>;
/** 一局裡 `sel` 選到的座位的動作，在表 `t` 下的對數損失（`fitTables` 的次數 × 表給的機率）。 */
function gameLoss(g: FitGame, sel: Selector, t: Tables): Loss {
  const c = fitTables([g], sel);
  const out = {} as Loss;
  for (const s of BINARY) {
    let n = 0, ll = 0;
    for (const [key, [hit, tot]] of Object.entries(c[s] ?? {})) {
      const p = cellP(t[s], key);
      n += tot; ll -= hit * Math.log(p) + (tot - hit) * Math.log(1 - p);
    }
    out[s] = { n, ll };
  }
  for (const s of COUNTS) {
    let n = 0, ll = 0;
    for (const [key, cnt] of Object.entries(c[s])) { n += cnt; ll -= cnt * Math.log(proposalP(t[s], key)); }
    out[s] = { n, ll };
  }
  return out;
}
function boot(rows: readonly { d: number; n: number }[], seed: string): { mean: number; lo: number; hi: number } {
  const tot = (r: readonly { d: number; n: number }[]): number => { let d = 0, n = 0; for (const x of r) { d += x.d; n += x.n; } return n ? d / n : 0; };
  const mean = tot(rows);
  if (BOOT <= 0 || rows.length === 0) return { mean, lo: mean, hi: mean };
  const rnd = seededRandom(`aiTablesCompare2|${seed}`);
  const stats: number[] = [];
  for (let b = 0; b < BOOT; b++) {
    let d = 0, n = 0;
    for (let i = 0; i < rows.length; i++) { const r = rows[Math.floor(rnd() * rows.length)]; d += r.d; n += r.n; }
    stats.push(n ? d / n : 0);
  }
  stats.sort((x, y) => x - y);
  return { mean, lo: stats[Math.floor(0.025 * BOOT)], hi: stats[Math.min(BOOT - 1, Math.floor(0.975 * BOOT))] };
}

function main(): void {
  const started = Date.now();
  const serverDir = path.resolve(__dirname, '..');
  const db = loadTableGames('gamedb', serverDir);
  const sheets = loadTableGames('sheets', serverDir);
  const sheetIds = new Set(sheets.games.map((g) => g.id));
  // 原定義 = 現行強者表（11/04）擬合時的名單（高強度局 = 桌上平均 Elo 前 30%）；`--facet-s` = 改用 11/20 之後的預設（S ≥ 65）對照
  const { cohorts, dataset } = loadStrongCohorts(process.argv.includes('--facet-s') ? {} : { hiEloShare: 0.3 });
  const info = joinDataset(db.games, dataset);
  const games = db.games;
  const index = new Map(games.map((g, i) => [g.id, i]));
  const selFacet = facetSelector(games, info, cohorts);
  const selPr80 = pr80Selector(games, info);
  const dateOf = (g: ReplayGame): string => db.dates.get(g.id) ?? '';

  // 1. 強者座位
  let facetVotes = 0, pr80Votes = 0, bothVotes = 0, allVotes = 0, facetSeats = 0, pr80Seats = 0, bothSeats = 0, withPr = 0;
  games.forEach((g, gi) => {
    if (info.get(g.id)?.prs) withPr++;
    for (let seat = 1; seat <= 10; seat++) {
      const f = selFacet.vote(gi, seat), p = selPr80.vote(gi, seat);
      if (f) facetSeats++;
      if (p) pr80Seats++;
      if (f && p) bothSeats++;
      const votes = g.proposals.filter((x) => !x.forced && x.votesReliable).length;
      allVotes += votes;
      if (f) facetVotes += votes;
      if (p) pr80Votes += votes;
      if (f && p) bothVotes += votes;
    }
  });
  const counts = {
    games: games.length, joinedToGamesCache: info.size, gamesWithPr: withPr, lastDate: db.lastDate,
    seats: { all: games.length * 10, facet: facetSeats, pr80: pr80Seats, both: bothSeats },
    votes: { all: allVotes, facet: facetVotes, pr80: pr80Votes, both: bothVotes },
  };
  console.log(JSON.stringify(counts));

  // 2. 逐格差異
  const oldT = STRONG_SNAPSHOT as unknown as Tables, newF = (arg('--facet-table') ? JSON.parse(fs.readFileSync(path.resolve(arg('--facet-table') as string), 'utf8')) : STRONG_GAMEDB) as unknown as Tables, newP = STRONG_GAMEDB_PR80 as unknown as Tables;
  const cellDiffs: Record<string, Record<string, ReturnType<typeof summarise>>> = {};
  for (const [name, a, b] of [['current_vs_facet', oldT, newF], ['current_vs_pr80', oldT, newP], ['facet_vs_pr80', newF, newP]] as const) {
    const d = tableDiffs(a, b);
    cellDiffs[name] = { all: summarise(d) };
    for (const s of SECTIONS) cellDiffs[name][s] = summarise(d.filter((x) => x.section === s));
  }

  // 3. 樣本外
  const all = (): boolean => true;
  const groups: [string, Selector][] = [['facetSeats', selFacet], ['pr80Seats', selPr80], ['allSeats', { vote: all, lead: all, lake: all }]];
  const sub = (sel: Selector, idx: readonly number[]): Selector => ({
    vote: (g, s) => sel.vote(idx[g], s), lead: (g, s) => sel.lead(idx[g], s), lake: (g, s) => sel.lake(idx[g], s),
  });
  const fitOn = (train: readonly ReplayGame[], sel: Selector): Tables => {
    const idx = train.map((g) => index.get(g.id) as number);
    return backoff(fitTables(train, sub(sel, idx)), fitTables(train), K);
  };
  const evalSet = (label: string, pairs: readonly { game: ReplayGame; f: Tables; p: Tables }[]): Record<string, unknown> => {
    const out: Record<string, unknown> = { games: pairs.length };
    for (const [gname, sel] of groups) {
      const rows = pairs.map(({ game, f, p }) => {
        const one = sub(sel, [index.get(game.id) as number]);
        return { o: gameLoss(game, one, oldT), f: gameLoss(game, one, f), p: gameLoss(game, one, p) };
      });
      const res: Record<string, unknown> = {};
      for (const s of SECTIONS) {
        let n = 0, lo = 0, lf = 0, lp = 0;
        for (const r of rows) { n += r.o[s].n; lo += r.o[s].ll; lf += r.f[s].ll; lp += r.p[s].ll; }
        if (n === 0) continue;
        res[s] = {
          n, current: lo / n, facet: lf / n, pr80: lp / n,
          facetMinusCurrent: boot(rows.map((r) => ({ d: r.f[s].ll - r.o[s].ll, n: r.o[s].n })), `${label}|${gname}|${s}|f`),
          pr80MinusCurrent: boot(rows.map((r) => ({ d: r.p[s].ll - r.o[s].ll, n: r.o[s].n })), `${label}|${gname}|${s}|p`),
          pr80MinusFacet: boot(rows.map((r) => ({ d: r.p[s].ll - r.f[s].ll, n: r.o[s].n })), `${label}|${gname}|${s}|pf`),
        };
      }
      out[gname] = res;
    }
    return out;
  };
  const testT = games.filter((g) => dateOf(g) > STRONG_CUT);
  const trainT = games.filter((g) => !(dateOf(g) > STRONG_CUT));
  const fT = fitOn(trainT, selFacet), pT = fitOn(trainT, selPr80);
  const strongTime = { cut: STRONG_CUT, train: trainT.length, ...evalSet('time', testT.map((game) => ({ game, f: fT, p: pT }))) };
  console.error(`strong time split done (${((Date.now() - started) / 1000).toFixed(0)}s)`);
  const fresh = games.filter((g) => !(db.sheetIds.get(g.id) ?? []).some((id) => sheetIds.has(id)));
  const freshIds = new Set(fresh.map((g) => g.id));
  const foldOf = (g: ReplayGame): number => fnv1a(`aiTablesCompare|${g.id}`) % FOLDS;
  const foldTables = Array.from({ length: FOLDS }, (_, k) => {
    const train = games.filter((g) => !(freshIds.has(g.id) && foldOf(g) === k));
    return { f: fitOn(train, selFacet), p: fitOn(train, selPr80) };
  });
  const strongFresh = { folds: FOLDS, ...evalSet('fresh', fresh.map((game) => ({ game, ...foldTables[foldOf(game)] }))) };
  console.error(`strong cross-fit done (${((Date.now() - started) / 1000).toFixed(0)}s)`);

  // 4–5. 世界線表
  const wlOld = WL_SNAPSHOT as unknown as WorldLineTables, wlNew = WL_GAMEDB as unknown as WorldLineTables;
  const read = (f: string | undefined): WorldLineTables | null => (f ? JSON.parse(fs.readFileSync(path.resolve(f), 'utf8')) as WorldLineTables : null);
  const wlEven = read(arg('--wl-even')), wlOdd = read(arg('--wl-odd')), wlTime = read(arg('--wl-time'));
  let cellN = 0, cellSum = 0, cellW = 0, cellWs = 0, cellMax = 0;
  for (const [key, [n, hit]] of Object.entries(wlOld.bin)) {
    const b = wlNew.bin[key];
    if (!b || n < 50 || b[0] < 50) continue;
    const e = Math.abs(hit / n - b[1] / b[0]);
    cellN++; cellSum += e; cellW += n; cellWs += e * n; cellMax = Math.max(cellMax, e);
  }
  interface Spot { gi: number; late: boolean; fresh: boolean; human: boolean; scores: Record<string, { hit: number; ll: number; brier: number; top: string; percHit: number }> }
  const spots: Spot[] = [];
  const excluded = new Set(['flag:badGame', 'flag:incident']);
  games.forEach((g, gi) => {
    if (g.assassinTargetSeat === undefined) return;
    if (info.get(g.id)?.noteTags.some((t) => excluded.has(t))) return;
    const aSeat = g.seatRoles.indexOf('assassin') + 1, mSeat = g.seatRoles.indexOf('merlin') + 1, pSeat = g.seatRoles.indexOf('percival') + 1;
    if (aSeat <= 0 || mSeat <= 0) return;
    const obs = buildReplayObservation(g, aSeat, { kind: 'assassination' });
    const tables: Record<string, WorldLineTables | null> = {
      current: wlOld, gamedb: wlNew, crossfit: gi % 2 === 0 ? wlOdd : wlEven, time: wlTime,
    };
    const scores: Spot['scores'] = {};
    for (const [name, t] of Object.entries(tables)) {
      if (!t) continue;
      const wl = worldLines75(obs, t);
      if (!wl) return;
      const best = (m: Map<string, number>): string => [...m.entries()].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))[0][0];
      const lp = wl.merlin.get(seatId(mSeat)) ?? Math.log(1e-12);
      const top = best(wl.merlin);
      scores[name] = { hit: top === seatId(mSeat) ? 1 : 0, ll: -lp, brier: (1 - Math.exp(lp)) ** 2, top, percHit: pSeat > 0 && best(wl.percival) === seatId(pSeat) ? 1 : 0 };
    }
    spots.push({ gi, late: dateOf(g) > WL_CUT, fresh: freshIds.has(g.id), human: g.assassinTargetSeat === mSeat, scores });
  });
  const wlEval = (rows: readonly Spot[], names: readonly string[], label: string): Record<string, unknown> => {
    const out: Record<string, unknown> = { spots: rows.length, humanHit: rows.length ? rows.filter((r) => r.human).length / rows.length : 0 };
    for (const name of names) {
      if (!rows.every((r) => r.scores[name])) continue;
      const n = rows.length || 1;
      out[name] = {
        hit: rows.reduce((a, r) => a + r.scores[name].hit, 0) / n,
        logLoss: rows.reduce((a, r) => a + r.scores[name].ll, 0) / n,
        brier: rows.reduce((a, r) => a + r.scores[name].brier, 0) / n,
        percivalHit: rows.reduce((a, r) => a + r.scores[name].percHit, 0) / n,
        ...(name === 'current' ? {} : {
          sameTopAsCurrent: rows.filter((r) => r.scores[name].top === r.scores.current.top).length / n,
          hitMinusCurrent: boot(rows.map((r) => ({ d: r.scores[name].hit - r.scores.current.hit, n: 1 })), `${label}|${name}|hit`),
          logLossMinusCurrent: boot(rows.map((r) => ({ d: r.scores[name].ll - r.scores.current.ll, n: 1 })), `${label}|${name}|ll`),
        }),
      };
    }
    return out;
  };
  const worldLine = {
    versions: { current: wlOld.version, gamedb: wlNew.version },
    comps: wlOld.comps, weights: { current: wlOld.weights, gamedb: wlNew.weights, ...(wlEven && wlOdd ? { even: wlEven.weights, odd: wlOdd.weights } : {}), ...(wlTime ? { time: wlTime.weights } : {}) },
    cells: { current: Object.keys(wlOld.bin).length, gamedb: Object.keys(wlNew.bin).length, comparedAtN50: cellN, meanAbs: cellN ? cellSum / cellN : 0, weightedMeanAbs: cellW ? cellWs / cellW : 0, maxAbs: cellMax },
    allSpots: wlEval(spots, ['current', 'gamedb', 'crossfit'], 'all'),
    notInSnapshot: wlEval(spots.filter((r) => r.fresh), ['current', 'gamedb', 'crossfit'], 'fresh'),
    afterCut: { cut: WL_CUT, ...wlEval(spots.filter((r) => r.late), ['current', 'gamedb', 'time'], 'late') },
  };

  const result = { counts, cellDiffs, strongTime, strongFresh, worldLine, seconds: (Date.now() - started) / 1000 };
  const out = arg('--json');
  if (out) fs.writeFileSync(path.resolve(out), `${JSON.stringify(result, null, 1)}\n`);
  else console.log(JSON.stringify(result, null, 1));
}

main();
