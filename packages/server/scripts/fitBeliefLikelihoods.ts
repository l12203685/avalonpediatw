/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 貝氏信念的概似表（優化迴圈第 1 回合・第三階段信念引擎，2026-10-28）：從真人牌譜（1970 局可重播 10 人局）統計
 * 「在某種身分分配下，一個人做出這個動作」的機率，只存彙總次數（不含名字、不含單局紀錄）。
 *
 *   npx tsx scripts/fitBeliefLikelihoods.ts [--out src/ai/belief/likelihoods.json]
 *   USE_FORWARD_REASONING=true npx tsx scripts/fitBeliefLikelihoods.ts --bots 600 [--out src/ai/belief/likelihoods_bot.json]
 *     [--flag NAME[=V] ...] [--seed-prefix fitbot]
 *   npx tsx scripts/fitBeliefLikelihoods.ts --merge a.json b.json [...] --out merged.json
 *   npx tsx scripts/fitBeliefLikelihoods.ts --strong [--strong-k 200] [--out src/ai/belief/likelihoods_strong.json]
 *   npx tsx scripts/fitBeliefLikelihoods.ts --source gamedb [--db game_db.json] [--out src/ai/belief/likelihoods_gamedb.json]
 *   npx tsx scripts/fitBeliefLikelihoods.ts --strong --source gamedb [--strong-def facet|pr80|facet-s] [--strong-k 200]
 *       （強者表從牌譜總庫重算：facet → likelihoods_strong_gamedb.json、pr80 → likelihoods_strong_gamedb_pr80.json；見檔內 `fitStrongFromGameDb`；
 *        表頭另有 `strongDigest`＝哪些座位算強者，強者從每局資料集的開打前 PR 對出來，不在 `inputDigest` 裡）
 *     [--mission-ts src/ai/missionFailCounts.gamedb.ts]
 *
 * `--source gamedb`（2026-12-08，站長裁定「改用總庫重算」）：真人表改從牌譜總庫 `game_db.json` 統計（`benchmark/tableGames.ts`：
 * 實戰、狀態 ok／warn、10 人、可重播），抽樣條件和原本一樣（全部可重播的 10 人局，不分強度、不分時間），寫到新的檔名、不動現行表；
 * 同時產生 `GoodLakeInfo` 用的任務失敗牌次數表。欄位照現行真人表（不含 `voteKey`、`voteAlone`），`fittedAt` 是用到的局裡最晚的日期、
 * `inputDigest` 是那批局的 SHA-256：同一份總庫重跑，輸出逐位元相同。執行期用 `AVALON_AI_TABLES=gamedb` 才會讀這兩個檔（`aiTableSource.ts`）。
 *
 * `--flag`（第 17 回合）：自我對打的十個座位都在正式預設上再套這些開關（例如用上一回合的紅方擬合）；`--seed-prefix` 換種子。
 * `--merge`（第 17 回合）：把幾張用同一個腳本擬合的表的次數加起來（例如幾個最近的紅方策略各擬合一張再合併，
 * 讓藍方的讀法不只貼著單一個紅方版本）。
 *
 * `--bots N`（優化迴圈，Edward 2026-10-30：「舊的藍方沒有從派票或投票直接分辨出誰是藍誰是紅，所以紅方根本不需要隱藏」）：
 * 改從全機器人自我對打 N 局（正式預設）統計同一組表，給 `AgentTuning.beliefBotTables` 用——藍方照「目前的對手實際怎麼做」
 * 讀派隊、投票與任務牌；紅方之後得學會偽裝。每個回合採用新預設後重新擬合。
 *
 * `--strong`（第 26 回合，Edward 2026-11-04「一套讀人模型，擬合強者」）：資料改用 `games_cache.json`（`datasetReplay` 嚴格重播），
 * 每個動作只數「那個動作對到的強者分面前 5」的座位（`infl/strongCohort.ts`：藍方角色的派隊／投票／湖 → 藍方任務王、梅林 → 梅林存活王、
 * 紅方角色 → 紅方任務王），再向全體真人的同一格收縮（後退）：投票格 [強者贊成 + K·p全體, 強者票數 + K]，派隊每個 (陣營, 回合段) 加 K 個依全體分布的虛擬次數，
 * 湖 K/10；任務牌（隊上紅數 × 失敗張數）用全體真人（一張牌是全隊紅方一起決定的）。K = `--strong-k`（預設 200）。給 `AgentTuning.beliefStrongTables`。
 *
 * 表（key → [次數, 總數] 或分布）：
 *   - vote：`陣營|在隊上|隊上有紅|回合段` → 贊成次數 / 總票數（非強制、票型可信的提議；回合段 r12 / r3）。
 *   - proposal：`隊長陣營|回合段|隊上紅數（不含隊長）` → 次數（隊長在自己隊上的提議）。
 *   - mission：`回合|隊上紅數` → 失敗牌張數的分布。
 *   - redLake：`目標陣營` → 紅方持湖者宣告「紅」的次數 / 總數。
 *   - voteKey（第 17 回合）：同 vote，但只算第 3 局起、紅方已兩紅的提議（關鍵局；`陣營|在隊上|隊上有紅`）——第 16 回合起紅方
 *     不在隊上的關鍵隊外白只在這隊過得了時開，關鍵局的票和一般第 3 局起的票分開讀（`AgentTuning.beliefKeyVoteCells`）。
 *   - voteAlone（第 24 回合）：紅方在隊上的票，分「隊上沒有其他紅」（alone）／「有」（ally）：`evil|alone|r3`、`evil|ally|r3`，關鍵局另記 `evil|alone|key`／`evil|ally|key`
 *     （`AgentTuning.beliefRedAloneCells`；莫德雷德在隊上沒有隊友時多半內黑，刺客／莫甘娜不會——同一格平均起來，內黑被讀成忠臣的票型）。
 *   - voteBite（第 24 回合）：鐵咬——非強制的提議保留最近一次失敗任務的全部隊員、只拿掉一人 X（X 不是隊長），X 的票：`陣營` → 贊成次數 / 總數
 *     （無辜的人知道失敗來自其他人，投白 = 認壞；`AgentTuning.beliefBiteCell`）。
 *   - voteRole / proposalRole：同 vote / proposal，但只算梅林與莫甘娜（`角色|…`）——派西分辨兩根拇指用
 *     （第 3 回合，2026-10-28）。proposalRole 的紅數不含隊長自己。
 */
import * as fs from 'fs';
import * as path from 'path';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { SelfPlayEngine } from '../src/ai/SelfPlayEngine';
import { seededRandom } from '../src/ai/benchmark/agreement';
import { parseReplayGame, rowsFromSheet } from '../src/ai/benchmark/sheetsReplay';
import { joinDataset, loadTableGames, parseTableDataSource } from '../src/ai/benchmark/tableGames';
import { backoff, buildHumanTable, facetSelector, fitStrongTable, pr80Selector, renderStrongTable, strongSelectionDigest, fitTables, missionFailCounts, renderHumanTable, renderMissionFailCountsTs, type FitGame, type Selector, type Tables } from '../src/ai/belief/fitLikelihoods';
import type { PlayerObservation, Role } from '../src/ai/types';
import { parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const botGames = Number(arg('--bots') ?? 0);
const flags: Partial<AgentTuning> = {};
process.argv.forEach((a, i) => { if (a === '--flag') Object.assign(flags, parseTuningFlag(process.argv[i + 1])); });
const seedPrefix = arg('--seed-prefix') ?? 'fitbot';
const mergeAt = process.argv.indexOf('--merge');
const mergeFiles = mergeAt >= 0 ? process.argv.slice(mergeAt + 1).filter((_, i, xs) => !xs.slice(0, i + 1).some((x) => x.startsWith('--'))) : [];
const dataSource = parseTableDataSource(arg('--source') ?? 'sheets');
const out = arg('--out') ?? path.resolve(__dirname, dataSource === 'gamedb' && !process.argv.includes('--strong') ? '../src/ai/belief/likelihoods_gamedb.json' : botGames > 0 ? '../src/ai/belief/likelihoods_bot.json' : process.argv.includes('--strong') ? '../src/ai/belief/likelihoods_strong.json' : '../src/ai/belief/likelihoods.json');

class Rec extends HeuristicAgent {
  constructor(id: string) { super(id, undefined, undefined, flags); }
  last?: PlayerObservation; role = '';
  onGameStart(o: PlayerObservation): void { this.role = o.myRole; super.onGameStart(o); }
  onGameEnd(o: PlayerObservation, w: boolean): void { this.last = o; super.onGameEnd(o, w); }
}

async function loadBotGames(n: number): Promise<FitGame[]> {
  const engine = new SelfPlayEngine();
  const log = console.log; const orig = Math.random;
  const games: FitGame[] = [];
  for (let i = 0; i < n; i++) {
    const agents = Array.from({ length: 10 }, (_, k) => new Rec(`P${k + 1}`));
    Math.random = seededRandom(`${seedPrefix}|${i}`);
    console.log = () => undefined;
    try { await engine.runGame(agents, false); } finally { console.log = log; Math.random = orig; }
    const o = agents[0].last;
    if (!o) continue;
    const seat = (id: string): number => Number(id.slice(1));
    games.push({
      seatRoles: agents.map((a) => a.role as Role),
      proposals: o.voteHistory.map((v) => ({ round: v.round, leaderSeat: seat(v.leader), teamSeats: v.team.map(seat), forced: v.attempt >= 5, votesReliable: v.attempt < 5, votes: agents.map((a) => v.votes[a.agentId] === true) })),
      quests: o.questHistory.map((q) => ({ round: q.round, teamSeats: q.team.map(seat), failCount: q.failCount ?? 0 })),
      lakes: (o.lakeHistory ?? []).map((l) => ({ holderSeat: seat(l.holderId), targetSeat: seat(l.targetId), claim: l.declaredClaim === 'none' ? null : l.declaredClaim })),
    });
  }
  return games;
}

function loadHumanGames(): FitGame[] {
  const data = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../sheets_cache.json'), 'utf8')) as Record<string, string[][]>;
  const games: FitGame[] = [];
  for (const row of rowsFromSheet(data['牌譜'] ?? [])) {
    if (!(row['文字記錄'] ?? '').trim()) continue;
    const r = parseReplayGame(row);
    if (r.ok && r.game.playerCount === 10) games.push(r.game);
  }
  return games;
}

/** `--strong`: games_cache.json replayed games with names, and the strong-facet filters (top 5 of the facet each action maps to). */
async function loadStrongGames(): Promise<{ games: FitGame[]; strong: Selector }> {
  const { loadStrongCohorts } = await import('./strongCohort');
  const { humanGamesFromDataset } = await import('../src/ai/infl/strongData');
  const { inFacetTop } = await import('../src/ai/infl/strongCohort');
  const { cohorts, dataset } = loadStrongCohorts({});
  const { games: hg } = humanGamesFromDataset(dataset as never, cohorts.threshold, cohorts.basis);
  const games = hg.map((h) => h.game).filter((g) => g.playerCount === 10);
  const top = (kind: 'vote' | 'team' | 'lakeClaim') => (g: number, seat: number): boolean =>
    inFacetTop(cohorts, games[g].seatRoles[seat - 1], kind, games[g].names?.[seat - 1] ?? '', 5);
  return { games, strong: { vote: top('vote'), lead: top('team'), lake: top('lakeClaim') } };
}

/** `--merge`: add up the counts of tables fitted by this script. */
function mergeTables(files: string[]): void {
  const sum: Record<string, unknown> & { games: number } = { source: `merged: ${files.map((f) => path.basename(f)).join(' + ')}`, games: 0, fittedAt: new Date().toISOString().slice(0, 10) };
  for (const f of files) {
    const t = JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, unknown>;
    sum.games += Number(t.games ?? 0);
    for (const name of ['vote', 'proposal', 'mission', 'redLake', 'voteRole', 'proposalRole', 'voteKey', 'voteAlone', 'voteBite']) {
      const acc = (sum[name] ??= {}) as Record<string, number | number[]>;
      for (const [k, v] of Object.entries((t[name] ?? {}) as Record<string, number | number[]>)) {
        if (typeof v === 'number') acc[k] = ((acc[k] as number | undefined) ?? 0) + v;
        else { const a = (acc[k] ??= v.map(() => 0)) as number[]; v.forEach((x, j) => { a[j] = (a[j] ?? 0) + x; }); }
      }
    }
  }
  fs.writeFileSync(out, JSON.stringify(sum, null, 1) + '\n');
  console.log(`wrote ${out}: ${sum.games} games from ${files.length} tables`);
}

/** `--source gamedb`: the human table and the mission fail-count table from the game database, to their own files. */
function fitFromGameDb(): void {
  const loaded = loadTableGames('gamedb', path.resolve(__dirname, '..'), arg('--db') ? path.resolve(arg('--db') as string) : undefined);
  const meta = { source: loaded.label, games: loaded.games.length, fittedAt: loaded.lastDate, inputDigest: loaded.digest };
  const table = buildHumanTable(loaded.games, meta);
  fs.writeFileSync(out, renderHumanTable(table));
  const missionTs = arg('--mission-ts') ?? path.resolve(__dirname, '../src/ai/missionFailCounts.gamedb.ts');
  fs.writeFileSync(missionTs, renderMissionFailCountsTs(missionFailCounts(table.mission as Record<string, number[]>), meta));
  console.log(`wrote ${out} and ${missionTs}: ${loaded.games.length} games (to ${loaded.lastDate}), digest ${loaded.digest.slice(0, 12)}; skipped ${JSON.stringify(loaded.rejected)}`);
}

/**
 * `--strong --source gamedb [--strong-def facet|facet-s|pr80]`: the strong table from the game database. The database is anonymous, so names and
 * pre-game PR come from `games_cache.json` by content fingerprint (`joinDataset`); unmatched games still count in the all-human cells.
 */
async function fitStrongFromGameDb(): Promise<void> {
  const def = arg('--strong-def') ?? 'facet';
  if (def !== 'facet' && def !== 'facet-s' && def !== 'pr80') throw new Error('--strong-def 只能是 facet、facet-s 或 pr80');
  if (def === 'facet-s' && !arg('--out')) throw new Error('--strong-def facet-s 只做對照，要給 --out');
  const k = Number(arg('--strong-k') ?? 200);
  const serverDir = path.resolve(__dirname, '..');
  const loaded = loadTableGames('gamedb', serverDir, arg('--db') ? path.resolve(arg('--db') as string) : undefined);
  const { loadStrongCohorts } = await import('./strongCohort');
  // facet = 現行強者表（11/04）擬合時的名單：高強度局 = 桌上平均 Elo 前 30%；facet-s = 11/20 之後 strongCohort 的預設（S ≥ 65）
  // `--cohort-dataset`／`--cohort-analysis`：名單改用另一份（例如 11/04 那天的）資料排，只做對照；座位的名字與 PR 仍然從現在的 games_cache 對
  const { dataset } = loadStrongCohorts({});
  const { cohorts } = loadStrongCohorts({ dataset: arg('--cohort-dataset'), analysis: arg('--cohort-analysis'), ...(def === 'facet' ? { hiEloShare: 0.3 } : {}) });
  const info = joinDataset(loaded.games, dataset);
  const sel = def === 'pr80' ? pr80Selector(loaded.games, info) : facetSelector(loaded.games, info, cohorts);
  const source = `${loaded.label}；強者 = ${def === 'pr80' ? '生涯 ≥ 30 場且開打前 PR ≥ 80 的座位（站長 12/5）' : def === 'facet' ? '強者分面前 5（原定義：高強度局 = 桌上平均 Elo 前 30%）' : '強者分面前 5（高強度局 = S ≥ 65）'}，向全體真人收縮，K = ${k}`;
  const table = fitStrongTable(loaded.games, sel, k, { source, games: loaded.games.length, fittedAt: loaded.lastDate, inputDigest: loaded.digest, strongDigest: strongSelectionDigest(loaded.games, sel) });
  const file = arg('--out') ?? path.resolve(serverDir, 'src/ai/belief', def === 'pr80' ? 'likelihoods_strong_gamedb_pr80.json' : 'likelihoods_strong_gamedb.json');
  fs.writeFileSync(file, renderStrongTable(table));
  const all = fitTables(loaded.games), strong = fitTables(loaded.games, sel);
  const n = (t: Record<string, [number, number]>): number => Object.values(t).reduce((a, [, x]) => a + x, 0);
  console.log(`wrote ${file}: ${loaded.games.length} games (${info.size} joined to games_cache); strong votes ${n(strong.vote)} of ${n(all.vote)}; strong proposals ${Object.values(strong.proposal).reduce((a, b) => a + b, 0)} of ${Object.values(all.proposal).reduce((a, b) => a + b, 0)}; def ${def}, K = ${k}`);
}

(async () => {
if (mergeFiles.length > 0) { mergeTables(mergeFiles); return; }
if (dataSource === 'gamedb' && process.argv.includes('--strong')) { await fitStrongFromGameDb(); process.exit(0); }
if (dataSource === 'gamedb') {
  if (botGames > 0) throw new Error('--source gamedb 不能和 --bots 一起');
  fitFromGameDb();
  return;
}
const strongMode = process.argv.includes('--strong');
let tables: Tables;
let games: readonly FitGame[];
let source: string;
if (strongMode) {
  const k = Number(arg('--strong-k') ?? 200);
  const loaded = await loadStrongGames();
  games = loaded.games;
  const all = fitTables(games);
  const strong = fitTables(games, loaded.strong);
  const n = (t: Record<string, [number, number]>) => Object.values(t).reduce((a, [, x]) => a + x, 0);
  console.log(`strong votes ${n(strong.vote)} of ${n(all.vote)}; strong proposals ${Object.values(strong.proposal).reduce((a, b) => a + b, 0)} of ${Object.values(all.proposal).reduce((a, b) => a + b, 0)}; K = ${k}`);
  tables = backoff(strong, all, k);
  source = `games_cache.json 強者分面前 5（向全體真人收縮，K = ${k}）`;
} else {
  games = botGames > 0 ? await loadBotGames(botGames) : loadHumanGames();
  tables = fitTables(games);
  source = botGames > 0 ? '' : 'sheets_cache.json 牌譜';
}
const { vote, proposal, mission, redLake, voteRole, proposalRole, voteKey, voteAlone, voteBite } = tables;

const flagText = Object.entries(flags).map(([k, v]) => `${k}=${String(v)}`).join(' ');
const table = { source: botGames > 0 ? `self-play (production defaults${flagText ? ` + ${flagText}` : ''})` : source, games: games.length, fittedAt: new Date().toISOString().slice(0, 10), vote, proposal, mission, redLake, voteRole, proposalRole, voteKey, voteAlone, voteBite };
fs.writeFileSync(out, JSON.stringify(table, null, 1) + '\n');
console.log(`wrote ${out}: ${games.length} games`);
for (const [k, [a, n]] of Object.entries(vote).sort()) console.log(`  vote ${k.padEnd(22)} ${(100 * a / n).toFixed(1)}% (${n})`);
for (const [k, d] of Object.entries(mission).sort()) console.log(`  mission ${k} fails ${d.join('/')}`);
for (const [k, [a, n]] of Object.entries(voteKey).sort()) console.log(`  voteKey ${k.padEnd(22)} ${(100 * a / n).toFixed(1)}% (${n})`);
for (const [k, [a, n]] of Object.entries(voteBite).sort()) console.log(`  voteBite ${k.padEnd(22)} ${(100 * a / n).toFixed(1)}% (${n})`);
for (const [k, [a, n]] of Object.entries(voteAlone).sort()) console.log(`  voteAlone ${k.padEnd(22)} ${(100 * a / n).toFixed(1)}% (${n})`);
for (const [k, [a, n]] of Object.entries(voteRole).sort()) console.log(`  voteRole ${k.padEnd(26)} ${(100 * a / n).toFixed(1)}% (${n})`);
for (const [k, [a, n]] of Object.entries(redLake)) console.log(`  redLake target ${k}: declared red ${(100 * a / n).toFixed(1)}% (${n})`);
// The self-play engine leaves timers behind: exit once the table is written.
process.exit(0);
})();
