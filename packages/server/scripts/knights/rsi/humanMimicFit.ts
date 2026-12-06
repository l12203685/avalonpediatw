/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 紅藍互相剝削第 3 輪：真人「情境 → 動作」表（`src/ai/HumanMimic.ts`）的擬合與樣本外驗證。
 *
 * 真人十人局照日期排（沒有日期的最早 63 筆排最前面）切成前一半（擬合）、後一半（驗證）。只寫計數與比例，不寫任何一局、任何玩家。
 *
 *   npx tsx scripts/knights/rsi/humanMimicFit.ts --tables src/ai/HumanMimicTables.ts --md ../../docs/ai/rsi/redblue/human_mimic.md
 */
import * as fs from 'fs';
import type { DatasetHeader, DatasetTuple } from '../../../src/ai/benchmark/datasetReplay';
import type { ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';
import { humanGamesFromDataset } from '../../../src/ai/infl/strongData';
import { loadStrongCohorts } from '../../strongCohort';
import { cardKeys, publicVoteKeys, shrunk, voteKeys, type CardCtx, type MimicGroup, type MimicTables, type VoteCtx } from '../../../src/ai/HumanMimic';

const RED = new Set(['assassin', 'morgana', 'mordred', 'oberon', 'minion']);
const MERLIN_SEES = new Set(['assassin', 'morgana', 'oberon', 'minion']);

export interface VoteObs { ctx: VoteCtx; pub: Omit<VoteCtx, 'g' | 'k'>; approve: boolean; red: boolean }
export interface CardObs { ctx: CardCtx; fail: boolean }

function groupOfRole(role: string): MimicGroup {
  if (RED.has(role)) return 'R';
  return role === 'merlin' ? 'M' : role === 'percival' ? 'P' : 'L';
}

/** 一局真人紀錄 → 投票與出牌的情境（非強制、票可信、不算隊長自己）。 */
export function decisionsOf(g: ReplayGame): { votes: VoteObs[]; cards: CardObs[] } {
  const votes: VoteObs[] = [];
  const cards: CardObs[] = [];
  const score = (round: number): { fails: number; succ: number } => {
    const prev = g.quests.filter((q) => q.round < round);
    return { fails: prev.filter((q) => q.failed).length, succ: prev.filter((q) => !q.failed).length };
  };
  for (const p of g.proposals) {
    if (p.forced || p.votesReliable === false) continue;
    const { fails, succ } = score(p.round);
    const team = new Set(p.teamSeats);
    p.votes.forEach((v, i) => {
      const seat = i + 1;
      if (seat === p.leaderSeat) return;
      const role = g.seatRoles[i];
      const grp = groupOfRole(role);
      const on = team.has(seat);
      let k = 0;
      if (grp === 'R') k = p.teamSeats.filter((s) => RED.has(g.seatRoles[s - 1])).length;
      else if (grp === 'M') k = p.teamSeats.filter((s) => MERLIN_SEES.has(g.seatRoles[s - 1])).length;
      else if (grp === 'P') k = p.teamSeats.filter((s) => ['merlin', 'morgana'].includes(g.seatRoles[s - 1])).length;
      const pub = { on, round: p.round, attempt: p.attempt, fails, succ };
      votes.push({ ctx: { g: grp, k, ...pub }, pub, approve: v, red: grp === 'R' });
    });
  }
  for (const q of g.quests) {
    const reds = q.teamSeats.filter((s) => RED.has(g.seatRoles[s - 1]));
    if (reds.length !== 1) continue;
    const { fails, succ } = score(q.round);
    if (fails >= 2 || succ >= 2) continue; // 聽牌（A1／INV-Q2）不學
    const s = reds[0];
    const sus = g.quests.some((x) => x.round < q.round && x.failCount > 0 && x.teamSeats.includes(s))
      || g.lakes.some((l) => l.round < q.round && l.targetSeat === s && l.claim === 'evil');
    const went = g.proposals.find((p) => p.round === q.round && p.wentOnMission);
    cards.push({ ctx: { round: q.round, fails, succ, sus, lead: went?.leaderSeat === s }, fail: q.failCount > 0 });
  }
  return { votes, cards };
}

export function fitTables(games: readonly ReplayGame[], meta: Record<string, unknown>): MimicTables {
  const vote: Record<string, [number, number]> = {};
  const card: Record<string, [number, number]> = {};
  const add = (t: Record<string, [number, number]>, k: string, y: boolean): void => { const c = t[k] ?? [0, 0]; t[k] = c; c[1]++; if (y) c[0]++; };
  for (const g of games) {
    const d = decisionsOf(g);
    for (const v of d.votes) {
      for (const k of voteKeys(v.ctx)) add(vote, k, v.approve);
      for (const k of publicVoteKeys(v.red ? 'R' : 'B', v.pub)) add(vote, k, v.approve);
    }
    for (const c of d.cards) for (const k of cardKeys(c.ctx)) add(card, k, c.fail);
  }
  return { meta, vote, card };
}

const ll = (p: number, y: boolean): number => -Math.log(y ? p : 1 - p);

interface Eval { n: number; full: number; marg: number; base: number }
function evalVotes(t: MimicTables, votes: readonly VoteObs[], filter: (v: VoteObs) => boolean): Eval & { mix: { act: number[]; pred: number[] } } {
  const r = { n: 0, full: 0, marg: 0, base: 0, mix: { act: [0, 0, 0], pred: [0, 0, 0] } };
  for (const v of votes) {
    if (!filter(v)) continue;
    const keys = voteKeys(v.ctx);
    const p = shrunk(t.vote, keys);
    const pm = shrunk(t.vote, keys.slice(4));
    const pb = shrunk(t.vote, keys.slice(5));
    r.n++; r.full += ll(p, v.approve); r.marg += ll(pm, v.approve); r.base += ll(pb, v.approve);
    // 正常／外白／內黑：在隊上投反對 = 內黑；不在隊上投贊成 = 外白
    const abn = v.ctx.on ? 2 : 1;
    const pAbn = v.ctx.on ? 1 - p : p;
    const actAbn = v.ctx.on ? !v.approve : v.approve;
    r.mix.act[actAbn ? abn : 0]++;
    r.mix.pred[abn] += pAbn; r.mix.pred[0] += 1 - pAbn;
  }
  return r;
}
function evalCards(t: MimicTables, cards: readonly CardObs[], filter: (c: CardObs) => boolean): Eval & { act: number; pred: number } {
  const r = { n: 0, full: 0, marg: 0, base: 0, act: 0, pred: 0 };
  for (const c of cards) {
    if (!filter(c)) continue;
    const keys = cardKeys(c.ctx);
    const p = shrunk(t.card, keys);
    r.n++; r.full += ll(p, c.fail); r.marg += ll(shrunk(t.card, keys.slice(2)), c.fail); r.base += ll(shrunk(t.card, keys.slice(3)), c.fail);
    if (c.fail) r.act++;
    r.pred += p;
  }
  return r;
}

/** 真人十人局照日期排、切半（前一半擬合、後一半驗證）。`ds` 只在記憶體裡用（名字不寫出去）。 */
export function loadTenSplit(): {
  ds: DatasetHeader & { games: readonly DatasetTuple[]; players: readonly string[] };
  ten: ReturnType<typeof humanGamesFromDataset>['games']; train: ReturnType<typeof humanGamesFromDataset>['games']; test: ReturnType<typeof humanGamesFromDataset>['games'];
  dateOf: Map<string, string>;
} {
  const { cohorts, dataset } = loadStrongCohorts();
  const ds = dataset as unknown as DatasetHeader & { games: readonly DatasetTuple[]; players: readonly string[] };
  const { games } = humanGamesFromDataset(ds, cohorts.threshold, cohorts.basis);
  const iDate = ds.fields.indexOf('date');
  const iId = ds.fields.indexOf('id');
  const dateOf = new Map(ds.games.map((r) => [String(r[iId]), String(r[iDate] ?? '')]));
  const ten = games.map((h, i) => ({ h, i })).filter((x) => x.h.game.playerCount === 10)
    .sort((a, b) => (dateOf.get(a.h.game.id) || '0000').localeCompare(dateOf.get(b.h.game.id) || '0000') || a.i - b.i).map((x) => x.h);
  const half = Math.floor(ten.length / 2);
  return { ds, ten, train: ten.slice(0, half), test: ten.slice(half), dateOf };
}

function main(): void {
  const argv = process.argv.slice(2);
  const arg = (n: string): string | undefined => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const { cohorts, dataset } = loadStrongCohorts();
  const ds = dataset as unknown as DatasetHeader & { games: readonly DatasetTuple[]; players: readonly string[] };
  const { games } = humanGamesFromDataset(ds, cohorts.threshold, cohorts.basis);
  const iDate = ds.fields.indexOf('date');
  const iId = ds.fields.indexOf('id');
  const dateOf = new Map(ds.games.map((r) => [String(r[iId]), String(r[iDate] ?? '')]));
  // 時間順序：照日期排（沒有日期的是最早的 63 筆紀錄，排最前面；同一天照紀錄順序）。
  const ten = games.map((h, i) => ({ h, i })).filter((x) => x.h.game.playerCount === 10)
    .sort((a, b) => (dateOf.get(a.h.game.id) || '0000').localeCompare(dateOf.get(b.h.game.id) || '0000') || a.i - b.i).map((x) => x.h);
  const half = Math.floor(ten.length / 2);
  const train = ten.slice(0, half);
  const test = ten.slice(half);
  const datesOf = (xs: typeof ten): string[] => xs.map((h) => dateOf.get(h.game.id) ?? '').filter(Boolean).sort();
  const trD = datesOf(train); const teD = datesOf(test);
  const meta = {
    note: '真人十人局「情境 → 動作」計數（只有計數；HumanMimic.ts 的分層鍵）。前一半（照日期）擬合；後一半樣本外驗證見 docs/ai/rsi/redblue/human_mimic.md。',
    trainGames: train.length, testGames: test.length,
    trainDates: [trD[0] ?? '', trD[trD.length - 1] ?? ''], testDates: [teD[0] ?? '', teD[teD.length - 1] ?? ''],
  };
  const t = fitTables(train.map((h) => h.game), meta);
  const tablesOut = arg('--tables');
  if (tablesOut) {
    const sortObj = (o: Record<string, [number, number]>): Record<string, [number, number]> => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
    const body = JSON.stringify({ meta: t.meta, vote: sortObj(t.vote), card: sortObj(t.card) });
    fs.writeFileSync(tablesOut, `/* eslint-disable */\n// 由 scripts/knights/rsi/humanMimicFit.ts 產生（真人十人局前一半的計數；不要手改）。\nexport const HUMAN_MIMIC_TABLES: { meta: Record<string, unknown>; vote: Record<string, [number, number]>; card: Record<string, [number, number]> } = ${body};\n`);
  }
  const testD = test.map((h) => ({ d: decisionsOf(h.game), hi: h.hi }));
  const allV = testD.flatMap((x) => x.d.votes); const allC = testD.flatMap((x) => x.d.cards);
  const hiV = testD.filter((x) => x.hi).flatMap((x) => x.d.votes); const hiC = testD.filter((x) => x.hi).flatMap((x) => x.d.cards);
  const f3 = (x: number): string => x.toFixed(4);
  const pc = (x: number): string => `${(100 * x).toFixed(1)}`;
  const L: string[] = [];
  L.push('# 真人「情境 → 動作」表：樣本外驗證（第 3 輪真人模仿候選、KL 正則化、公開信念跳動、梅林關鍵票都用這份表）', '');
  L.push(`由 \`scripts/knights/rsi/humanMimicFit.ts\` 產生。真人十人局 ${ten.length} 局照日期排序切半：前 ${train.length} 局擬合（日期 ${meta.trainDates.join(' ～ ')}），後 ${test.length} 局驗證（${meta.testDates.join(' ～ ')}）。`);
  L.push('只有計數與比例，沒有任何一局或任何玩家。對數損失 = 每個決定平均的 −ln P(真人實際的動作)，越低越好；「粗」= 只分組別與在不在隊上；「常數」= 只分組別。', '');
  L.push('## 投票（非強制、不算隊長自己）', '');
  L.push('| 組別 | 驗證集 | 決定數 | 對數損失（分層表） | 粗 | 常數 | 實際 正常／外白／內黑 % | 表預測 正常／外白／內黑 % |', '|---|---|---|---|---|---|---|---|');
  const groups: [string, (v: VoteObs) => boolean][] = [['紅方', (v) => v.ctx.g === 'R'], ['忠臣', (v) => v.ctx.g === 'L'], ['派西', (v) => v.ctx.g === 'P'], ['梅林', (v) => v.ctx.g === 'M']];
  for (const [name, f] of groups) {
    for (const [setName, vs] of [['全部', allV], ['強者桌', hiV]] as const) {
      const e = evalVotes(t, vs, f);
      const n = e.n || 1;
      L.push(`| ${name} | ${setName} | ${e.n} | ${f3(e.full / n)} | ${f3(e.marg / n)} | ${f3(e.base / n)} | ${e.mix.act.map((x) => pc(x / n)).join('／')} | ${e.mix.pred.map((x) => pc(x / n)).join('／')} |`);
    }
  }
  L.push('', '## 紅方出牌（隊上只有一個紅、兩方都沒聽牌；出失敗 = 任務有失敗牌）', '');
  L.push('| 情境 | 驗證集 | 次數 | 對數損失（分層表） | 只分局 | 常數 | 實際出失敗 % | 表預測 % |', '|---|---|---|---|---|---|---|---|');
  const cg: [string, (c: CardObs) => boolean][] = [['全部', () => true], ['沒被懷疑', (c) => !c.ctx.sus], ['被懷疑（上過有失敗的任務或被湖說紅）', (c) => c.ctx.sus], ['第 1–2 局', (c) => c.ctx.round <= 2], ['第 3 局起', (c) => c.ctx.round >= 3]];
  for (const [name, f] of cg) {
    for (const [setName, cs] of [['全部', allC], ['強者桌', hiC]] as const) {
      const e = evalCards(t, cs, f);
      const n = e.n || 1;
      L.push(`| ${name} | ${setName} | ${e.n} | ${f3(e.full / n)} | ${f3(e.marg / n)} | ${f3(e.base / n)} | ${pc(e.act / n)} | ${pc(e.pred / n)} |`);
    }
  }
  L.push('', '表的大小：投票鍵 ' + Object.keys(t.vote).length + ' 個、出牌鍵 ' + Object.keys(t.card).length + ' 個（每個鍵只有 [次數, 總數]）。', '');
  const md = L.join('\n');
  const mdOut = arg('--md');
  if (mdOut) fs.writeFileSync(mdOut, md); else console.log(md);
}

if (require.main === module) main();
