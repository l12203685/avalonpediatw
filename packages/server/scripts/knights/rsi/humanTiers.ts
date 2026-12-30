/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 真人三層（站長 2026-12-05）：前 20%／中間 60%／後 20% 各自怎麼打、強在哪、弱在哪。
 *
 * - 分層用網站自己的 Elo：每一局開打前的 Elo（資料集 `lineup[4]`，只用到那一局之前的局，不偷看未來）。
 *   真人十人局照日期切半（同 `humanMimicFit.ts`）；每個玩家的層 = 他在**前一半**最後一次的開打前 Elo，前一半至少 `--min` 局（預設 20）才分層。
 *   比較與歸因都在**後一半**做（分層不看後一半）。
 * - 每一種決定（派隊、投票、湖中、出任務牌、刺殺）照角色與情境分格；每一格的「動作」是 0/1 的特徵。
 * - 歸因：同一格裡做這個動作的那一方勝率 W1 − 不做的勝率 W0（後一半全部玩家；相關不是因果，標出來）；
 *   前 20% 比中間 60% 多做的比例 Δp × (W1 − W0) = 這一格每個決定值多少勝率；95% 區間 = 照局重抽 300 次。樣本少（任一層 < 30）標「少」。
 * - 輸出：`docs/ai/rsi/redblue/human_tiers.md`（只有表）、`src/ai/HumanMimicTiers.ts`（前 20% 的投票／出牌計數表 ＝ piKL 的錨點與
 *   「照前 20%」開關的表；以及「前 20% 值得學」「後 20% 要避免」的格子清單）。沒有任何名字。
 *
 *   npx tsx scripts/knights/rsi/humanTiers.ts --min 10 --sig-out /tmp/min10.json
 *   npx tsx scripts/knights/rsi/humanTiers.ts --min 20 --also /tmp/min10.json --md ../../docs/ai/rsi/redblue/human_tiers.md --tables src/ai/HumanMimicTiers.ts
 *
 * 站長 12/05（決策照建議）：最低局數放寬到 10 局，和 20 局並排；**兩種切法都顯著、方向一樣**的格子才算可信候選
 *（`--also` 給另一種切法的 `--sig-out` → md 多一節並排表，`HumanMimicTiers.ts` 的格子清單只留一致的）。
 */
import * as fs from 'fs';
import type { ReplayGame } from '../../../src/ai/benchmark/sheetsReplay';
import { cardKeys, voteKeys, type MimicGroup } from '../../../src/ai/HumanMimic';
import { decisionsOf, loadTenSplit } from './humanMimicFit';

const RED = new Set(['assassin', 'morgana', 'mordred', 'oberon', 'minion']);
const MERLIN_SEES = new Set(['assassin', 'morgana', 'oberon', 'minion']);
type Tier = 'T' | 'M' | 'B';
type Grp = MimicGroup | 'A';
const GRP_NAME: Record<string, string> = { L: '忠臣', P: '派西', M: '梅林', R: '紅方', A: '刺客' };
const TIER_NAME: Record<Tier, string> = { T: '前 20%', M: '中間 60%', B: '後 20%' };

interface CellStat { v: number; lo: number; hi: number; small: boolean; sig: boolean; more: number }
interface SigDump { min: number; players: number; top: number; cutT: number; cutB: number; cells: Record<'T' | 'B', Record<string, CellStat>> }

function grpOf(role: string): MimicGroup {
  if (RED.has(role)) return 'R';
  return role === 'merlin' ? 'M' : role === 'percival' ? 'P' : 'L';
}

/** 一個 0/1 決定：kind＝決定的種類，cell＝情境，feat＝特徵（動作），y＝有沒有做，seat＝誰，win＝他那一方贏了沒。 */
export interface Dec { kind: 'vote' | 'lead' | 'lake' | 'card' | 'kill'; grp: Grp; cell: string; feat: string; y: boolean; seat: number; win: boolean; key?: string }

export function seatDecisions(g: ReplayGame): Dec[] {
  const out: Dec[] = [];
  const side = (seat: number): 'R' | 'B' => (RED.has(g.seatRoles[seat - 1]) ? 'R' : 'B');
  const won = (seat: number): boolean => (side(seat) === 'R') === (g.winner === 'evil');
  const score = (round: number): { fails: number; succ: number } => {
    const prev = g.quests.filter((q) => q.round < round);
    return { fails: prev.filter((q) => q.failed).length, succ: prev.filter((q) => !q.failed).length };
  };
  const rb = (r: number): string => (r <= 2 ? `r${r}` : 'r3+');
  for (const p of g.proposals) {
    const { fails, succ } = score(p.round);
    const mp = fails >= 2 || succ >= 2 ? '聽牌' : '';
    // 派隊（非強制）：隊長在不在隊上（不在 = 外灑）、隊上有沒有紅（藍方：帶到紅；紅方：自己以外的紅 / 一個紅都沒有）
    if (!p.forced && p.attempt < 5) {
      const L = p.leaderSeat; const grp = grpOf(g.seatRoles[L - 1]);
      const reds = p.teamSeats.filter((s) => RED.has(g.seatRoles[s - 1]));
      const cell = `${rb(p.round)}${mp}`;
      out.push({ kind: 'lead', grp, cell, feat: '外灑（不派自己）', y: !p.teamSeats.includes(L), seat: L, win: won(L) });
      if (grp === 'R') out.push({ kind: 'lead', grp, cell, feat: '隊上沒有紅', y: reds.length === 0, seat: L, win: won(L) });
      else {
        out.push({ kind: 'lead', grp, cell, feat: '帶到看得到的紅', y: p.teamSeats.some((s) => MERLIN_SEES.has(g.seatRoles[s - 1])), seat: L, win: won(L) });
        if (grp !== 'M') out.push({ kind: 'lead', grp, cell, feat: '帶到紅', y: reds.length > 0, seat: L, win: won(L) });
      }
    }
    if (p.forced || p.votesReliable === false) continue;
    const team = new Set(p.teamSeats);
    p.votes.forEach((v, i) => {
      const seat = i + 1;
      if (seat === p.leaderSeat) return;
      const grp = grpOf(g.seatRoles[i]);
      const on = team.has(seat);
      let k = 0;
      if (grp === 'R') k = p.teamSeats.filter((s) => RED.has(g.seatRoles[s - 1])).length;
      else if (grp === 'M') k = p.teamSeats.filter((s) => MERLIN_SEES.has(g.seatRoles[s - 1])).length;
      else if (grp === 'P') k = p.teamSeats.filter((s) => ['merlin', 'morgana'].includes(g.seatRoles[s - 1])).length;
      const key = voteKeys({ g: grp, on, round: p.round, attempt: p.attempt, fails, succ, k })[2];
      const abn = on ? !v : v;
      out.push({ kind: 'vote', grp, cell: key.slice(3), feat: on ? '內黑' : '外白', y: abn, seat, win: won(seat), key });
    });
  }
  for (const l of g.lakes) {
    const grp = grpOf(g.seatRoles[l.holderSeat - 1]);
    const tRed = RED.has(g.seatRoles[l.targetSeat - 1]);
    const cell = `r${l.round}`;
    out.push({ kind: 'lake', grp, cell, feat: '驗到紅', y: tRed, seat: l.holderSeat, win: won(l.holderSeat) });
    if (l.claim) out.push({ kind: 'lake', grp, cell: `${cell}|${tRed ? '驗到紅' : '驗到藍'}`, feat: '宣告說謊', y: (l.claim === 'evil') !== tRed, seat: l.holderSeat, win: won(l.holderSeat) });
  }
  // 出任務牌：隊上只有一個紅、沒人聽牌（同 decisionsOf）
  const cards = decisionsOf(g).cards;
  let ci = 0;
  for (const q of g.quests) {
    const reds = q.teamSeats.filter((s) => RED.has(g.seatRoles[s - 1]));
    if (reds.length !== 1) continue;
    const { fails, succ } = score(q.round);
    if (fails >= 2 || succ >= 2) continue;
    const c = cards[ci++];
    const key = cardKeys(c.ctx)[1];
    out.push({ kind: 'card', grp: 'R', cell: key.slice(3), feat: '出失敗', y: c.fail, seat: reds[0], win: won(reds[0]), key });
  }
  if (g.assassinTargetSeat) {
    const a = g.seatRoles.indexOf('assassin') + 1;
    if (a > 0) out.push({ kind: 'kill', grp: 'A', cell: '刺殺', feat: '刺中梅林', y: g.seatRoles[g.assassinTargetSeat - 1] === 'merlin', seat: a, win: won(a) });
  }
  return out;
}

export interface Acc { n: [number, number, number]; y: [number, number, number]; n1: number; w1: number; n0: number; w0: number }
export interface BootStat { vT: number; vB: number; dT: number; dB: number; dW: number }
const TI: Record<Tier, number> = { T: 0, M: 1, B: 2 };

/** 固定種子的亂數（mulberry32，32 位元週期 2^32、回傳 [0, 1)）：同一份輸入每次算出同一份區間。 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sumWeighted(perGame: readonly Map<number, Acc>[], cellCount: number, weight: (gi: number) => number): Acc[] {
  const t = Array.from({ length: cellCount }, (): Acc => ({ n: [0, 0, 0], y: [0, 0, 0], n1: 0, w1: 0, n0: 0, w0: 0 }));
  for (let gi = 0; gi < perGame.length; gi++) {
    const m = weight(gi); if (!m) continue;
    for (const [c, a] of perGame[gi]) {
      const x = t[c];
      for (let k = 0; k < 3; k++) { x.n[k] += m * a.n[k]; x.y[k] += m * a.y[k]; }
      x.n1 += m * a.n1; x.w1 += m * a.w1; x.n0 += m * a.n0; x.w0 += m * a.w0;
    }
  }
  return t;
}

export function cellStat(a: Acc): { p: number[]; dW: number; vT: number; vB: number } {
  const p = [0, 1, 2].map((k) => (a.n[k] ? a.y[k] / a.n[k] : NaN));
  const dW = (a.n1 && a.n0) ? a.w1 / a.n1 - a.w0 / a.n0 : NaN;
  return { p, dW, vT: (p[0] - p[1]) * dW, vB: (p[2] - p[1]) * dW };
}

export function bootstrapCells(perGame: readonly Map<number, Acc>[], cellCount: number, rounds: number, seed = 12345): BootStat[][] {
  const boots: BootStat[][] = Array.from({ length: cellCount }, () => []);
  const G = perGame.length;
  if (G === 0 || rounds <= 0) return boots;
  const rnd = mulberry32(seed);
  for (let b = 0; b < rounds; b++) {
    const w = new Array<number>(G).fill(0);
    for (let i = 0; i < G; i++) w[Math.floor(rnd() * G)]++;
    sumWeighted(perGame, cellCount, (gi) => w[gi]).map(cellStat).forEach((s, c) => {
      boots[c].push({ vT: s.vT, vB: s.vB, dT: s.p[0] - s.p[1], dB: s.p[2] - s.p[1], dW: s.dW });
    });
  }
  return boots;
}

export function percentileCi(xs: readonly number[]): [number, number] {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return [NaN, NaN];
  return [v[Math.floor(0.025 * (v.length - 1))], v[Math.ceil(0.975 * (v.length - 1))]];
}

function main(): void {
  const argv = process.argv.slice(2);
  const arg = (n: string): string | undefined => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const MIN = Number(arg('--min') ?? 20);
  const B = Number(arg('--boot') ?? 300);
  const { ds, ten, train, test } = loadTenSplit();
  const iId = ds.fields.indexOf('id');
  const iLineup = ds.fields.indexOf('lineup');
  const eloOf = new Map<string, number[] | null>();
  for (const r of ds.games) {
    const lu = r[iLineup] as unknown[] | undefined;
    eloOf.set(String(r[iId]), Array.isArray(lu) && Array.isArray(lu[4]) && (lu[4] as number[]).length === 10 ? (lu[4] as number[]) : null);
  }
  // 分層：前一半（照日期）每個玩家最後一次的開打前 Elo；局數 ≥ MIN
  const last = new Map<string, number>(); const cnt = new Map<string, number>();
  for (const h of train) {
    const elo = eloOf.get(h.game.id);
    h.game.names.forEach((nm, k) => {
      if (!nm) return;
      cnt.set(nm, (cnt.get(nm) ?? 0) + 1);
      if (elo) last.set(nm, elo[k]);
    });
  }
  const ranked = [...last.entries()].filter(([nm]) => (cnt.get(nm) ?? 0) >= MIN).sort((a, b) => b[1] - a[1]);
  const nT = Math.round(ranked.length * 0.2);
  const tierOf = new Map<string, Tier>();
  ranked.forEach(([nm], i) => tierOf.set(nm, i < nT ? 'T' : i >= ranked.length - nT ? 'B' : 'M'));
  const cutT = ranked[nT - 1]?.[1] ?? 0; const cutB = ranked[ranked.length - nT]?.[1] ?? 0;

  // 前 20%（前一半）的投票／出牌表：只用前 20% 玩家的決定
  const trainTop = train.map((h) => h.game).map((g) => ({ g, keep: (seat: number) => tierOf.get(g.names[seat - 1]) === 'T' }));
  const topVote: Record<string, [number, number]> = {}; const topCard: Record<string, [number, number]> = {};
  {
    const add = (t: Record<string, [number, number]>, k: string, y: boolean): void => { const c = t[k] ?? [0, 0]; t[k] = c; c[1]++; if (y) c[0]++; };
    for (const { g, keep } of trainTop) {
      for (const d of seatDecisions(g)) {
        if (!keep(d.seat)) continue;
        if (d.kind === 'vote' && d.key) {
          // 重建完整的鍵（贊成 = 在隊上不內黑、不在隊上外白）
          const parts = d.key.split('|'); const on = parts[2] === '1';
          const approve = on ? !d.y : d.y;
          add(topVote, d.key, approve);
          add(topVote, `v3|${parts[1]}|${parts[2]}|${parts[4]}`, approve);
          add(topVote, `v4|${parts[1]}|${parts[2]}`, approve);
          add(topVote, `v5|${parts[1]}`, approve);
        }
        if (d.kind === 'card' && d.key) {
          const r = d.key.split('|')[1];
          add(topCard, d.key, d.y); add(topCard, `c2|${r}`, d.y); add(topCard, 'c3', d.y);
        }
      }
    }
  }

  // 後一半：每一個決定標層
  type Row = { gi: number; d: Dec; tier: Tier | null };
  const rows: Row[] = [];
  const playerGames: Record<string, [number, number, number]> = {};
  test.forEach((h, gi) => {
    const g = h.game;
    g.seatRoles.forEach((role, k) => {
      const t = tierOf.get(g.names[k]);
      if (!t) return;
      const grp = grpOf(role);
      for (const key of [grp, ...(role === 'assassin' ? ['A'] : [])]) { const pg = playerGames[key] ?? [0, 0, 0]; playerGames[key] = pg; pg[TI[t]]++; }
    });
    for (const d of seatDecisions(g)) rows.push({ gi, d, tier: tierOf.get(g.names[d.seat - 1]) ?? null });
  });
  const cellId = (d: Dec): string => `${d.kind}|${d.grp}|${d.cell}|${d.feat}`;
  const ids = [...new Set(rows.map((r) => cellId(r.d)))].sort();
  const idx = new Map(ids.map((x, i) => [x, i]));
  const G = test.length;
  // per game per cell 累計（重抽用）
  const perGame: Map<number, Acc>[] = Array.from({ length: G }, () => new Map());
  for (const r of rows) {
    const c = idx.get(cellId(r.d))!;
    let a = perGame[r.gi].get(c);
    if (!a) { a = { n: [0, 0, 0], y: [0, 0, 0], n1: 0, w1: 0, n0: 0, w0: 0 }; perGame[r.gi].set(c, a); }
    if (r.tier) { a.n[TI[r.tier]]++; if (r.d.y) a.y[TI[r.tier]]++; }
    if (r.d.y) { a.n1++; if (r.d.win) a.w1++; } else { a.n0++; if (r.d.win) a.w0++; }
  }
  const baseAcc = sumWeighted(perGame, ids.length, () => 1);
  const base = baseAcc.map(cellStat);
  // 重抽
  const boots = bootstrapCells(perGame, ids.length, B, 12345);
  const ci = percentileCi;
  const pp = (x: number): string => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(100 * x).toFixed(1)}` : '—');
  const pc = (x: number): string => (Number.isFinite(x) ? (100 * x).toFixed(1) : '—');
  const ppc = (x: number): string => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${(100 * x).toFixed(2)}` : '—');
  const L: string[] = [];
  L.push('# 真人三層：前 20%／中間 60%／後 20%（強在哪、弱在哪）', '');
  L.push(`由 \`scripts/knights/rsi/humanTiers.ts\` 產生。站長 2026-12-05：從真人學的時候分三層，各自刻畫；前 20% 對中間 60% 看強在哪，後 20% 對中間 60% 看弱在哪，變成候選。`, '');
  L.push('**怎麼分層**（沒有偷看）：');
  L.push(`- 量尺 = 網站自己的 Elo（資料集每一局的開打前 Elo，只用到那一局以前的局）。真人十人局 ${ten.length} 局照日期切半；`);
  L.push(`- 每個玩家的層 = 他在**前一半**（${train.length} 局）最後一次的開打前 Elo；前一半至少 ${MIN} 局才分層：合格 ${ranked.length} 人 → 前 20% ${nT} 人（Elo ≥ ${cutT}）、後 20% ${nT} 人（Elo ≤ ${cutB}）、中間 ${ranked.length - 2 * nT} 人；`);
  L.push(`- 比較、歸因都在**後一半**（${test.length} 局）。後一半的局裡沒分層的座位（新玩家、局數不夠）只用來算勝率差 W1 − W0。`);
  L.push('- 歸因 = 同一格（同角色、同情境）裡做這個動作的那一方勝率 W1 − 不做的 W0（後一半全部玩家；**這是相關，不是因果**：做這個動作的局面本來就可能比較好或比較壞）；');
  L.push(`  值 = (p 前 20% − p 中間 60%) × (W1 − W0)，單位：每一個這種決定值多少勝率（pp）。95% 區間照局重抽 ${B} 次。任一層樣本 < 30 標「少」。`, '');
  // 每一層的玩家局數
  L.push('## 每一層在後一半的座位數', '');
  L.push('| 角色 | 前 20% | 中間 60% | 後 20% |', '|---|---|---|---|');
  for (const g of ['L', 'P', 'M', 'R', 'A']) { const pg = playerGames[g] ?? [0, 0, 0]; L.push(`| ${GRP_NAME[g]} | ${pg[0]} | ${pg[1]} | ${pg[2]} |`); }
  // 勝率
  const winBy: Record<string, [number, number][]> = {};
  test.forEach((h) => h.game.seatRoles.forEach((role, k) => {
    const t = tierOf.get(h.game.names[k]); if (!t) return;
    const s = RED.has(role) ? 'R' : 'B';
    const w = winBy[s] ?? [[0, 0], [0, 0], [0, 0]]; winBy[s] = w;
    w[TI[t]][1]++; if ((s === 'R') === (h.game.winner === 'evil')) w[TI[t]][0]++;
  }));
  L.push('', '| 陣營勝率 | 前 20% | 中間 60% | 後 20% |', '|---|---|---|---|');
  for (const s of ['B', 'R']) L.push(`| ${s === 'B' ? '藍方' : '紅方'} | ${(winBy[s] ?? []).map(([w, n]) => `${pc(w / Math.max(1, n))}%（${n}）`).join(' | ')} |`);
  // 每一層的動作分布（粗：每種決定 × 角色 × 特徵，把情境合起來）
  L.push('', '## 每一層的動作分布（後一半；情境合起來）', '');
  L.push('| 決定 | 角色 | 動作 | 前 20% | 中間 60% | 後 20% |', '|---|---|---|---|---|---|');
  const KIND: Record<string, string> = { vote: '投票', lead: '派隊', lake: '湖中', card: '出任務牌', kill: '刺殺' };
  const coarse = new Map<string, Acc>();
  baseAcc.forEach((a, c) => {
    const [kind, grp, , ] = ids[c].split('|'); const feat = ids[c].split('|').slice(-1)[0];
    const lakeSub = kind === 'lake' && ids[c].includes('驗到') && feat === '宣告說謊' ? `（${ids[c].includes('|驗到紅|') ? '驗到紅' : '驗到藍'}）` : '';
    const k = `${kind}|${grp}|${feat}${lakeSub}`;
    const x = coarse.get(k) ?? { n: [0, 0, 0], y: [0, 0, 0], n1: 0, w1: 0, n0: 0, w0: 0 }; coarse.set(k, x);
    for (let i = 0; i < 3; i++) { x.n[i] += a.n[i]; x.y[i] += a.y[i]; }
  });
  for (const [k, a] of [...coarse.entries()].sort()) {
    const [kind, grp, feat] = k.split('|');
    L.push(`| ${KIND[kind]} | ${GRP_NAME[grp]} | ${feat} | ${[0, 1, 2].map((i) => (a.n[i] ? `${pc(a.y[i] / a.n[i])}%（${a.n[i]}）` : '—')).join(' | ')} |`);
  }
  // 歸因表
  const allCells: Record<'T' | 'B', Record<string, CellStat>> = { T: {}, B: {} };
  const table = (which: 'T' | 'B', title: string): { id: string; v: number; lo: number; hi: number }[] => {
    const sel = ids.map((id, c) => {
      const s = base[c]; const a = baseAcc[c];
      const v = which === 'T' ? s.vT : s.vB;
      const [lo, hi] = ci(boots[c].map((x) => (which === 'T' ? x.vT : x.vB)));
      const k = which === 'T' ? 0 : 2;
      const small = a.n[k] < 30 || a.n[1] < 30;
      return { id, c, v, lo, hi, small, s, a, k };
    }).filter((x) => Number.isFinite(x.v));
    const sig = sel.filter((x) => !x.small && (x.lo > 0 || x.hi < 0));
    for (const x of sel) allCells[which][x.id] = { v: x.v, lo: x.lo, hi: x.hi, small: x.small, sig: !x.small && (x.lo > 0 || x.hi < 0), more: x.s.p[x.k] > x.s.p[1] ? 1 : 0 };
    const top = [...sel].filter((x) => !x.small).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 20);
    L.push('', `## ${title}`, '');
    L.push(`| 決定 | 角色 | 情境 | 動作 | p ${TIER_NAME[which]} | p 中間 60% | 差 [95%] | W1 − W0 [95%] | 值（pp／決定）[95%] | 每局次數 | 樣本 ${TIER_NAME[which]}／中間 |`);
    L.push('|---|---|---|---|---|---|---|---|---|---|---|');
    for (const x of top) {
      const [kind, grp, ...rest] = x.id.split('|'); const feat = rest.pop()!;
      const dci = ci(boots[x.c].map((b) => (which === 'T' ? b.dT : b.dB)));
      const wci = ci(boots[x.c].map((b) => b.dW));
      const per = (playerGames[grp]?.[x.k] ?? 0) ? x.a.n[x.k] / playerGames[grp][x.k] : NaN;
      const mark = (x.lo > 0 || x.hi < 0) ? ' **顯著**' : '';
      L.push(`| ${KIND[kind]} | ${GRP_NAME[grp]} | ${rest.join('|')} | ${feat} | ${pc(x.s.p[x.k])}% | ${pc(x.s.p[1])}% | ${pp(x.s.p[x.k] - x.s.p[1])} [${pp(dci[0])}, ${pp(dci[1])}] | ${pp(x.s.dW)} [${pp(wci[0])}, ${pp(wci[1])}] | ${ppc(x.v)} [${ppc(x.lo)}, ${ppc(x.hi)}]${mark} | ${Number.isFinite(per) ? per.toFixed(2) : '—'} | ${x.a.n[x.k]}／${x.a.n[1]} |`);
    }
    L.push('', `（照 |值| 排前 20 格、樣本夠的；顯著 = 95% 區間不含 0 的有 ${sig.length} 格。情境：投票 = 角色|在隊上 1/0|第幾局|k（紅：隊上相認的紅含自己；梅林：看得到的紅；派西：拇指；忠臣 0）；出牌 = 第幾局|被懷疑 1/0。）`);
    return sig.map((x) => ({ id: x.id, v: x.v, lo: x.lo, hi: x.hi }));
  };
  const goodT = table('T', '前 20% 強在哪（前 20% vs 中間 60%）');
  const badB = table('B', '後 20% 弱在哪（後 20% vs 中間 60%）');
  // 兩種切法並排（--also）
  const otherPath = arg('--also');
  const other = otherPath ? JSON.parse(fs.readFileSync(otherPath, 'utf8')) as SigDump : null;
  const consistent = (which: 'T' | 'B', id: string): boolean => {
    const a = allCells[which][id]; const b = other?.cells[which][id];
    return !!a && a.sig && (!other || (!!b && b.sig && Math.sign(b.v) === Math.sign(a.v)));
  };
  if (other) {
    L.push('', `## 兩種切法並排：至少 ${MIN} 局 vs 至少 ${other.min} 局（站長 12/05：一致的才算可信候選）`, '');
    L.push(`至少 ${MIN} 局：合格 ${ranked.length} 人（前 20% ${nT} 人）；至少 ${other.min} 局：合格 ${other.players} 人（前 20% ${other.top} 人，Elo ≥ ${other.cutT}；後 20% Elo ≤ ${other.cutB}）。`);
    L.push('列出任一種切法顯著的格子；「一致」= 兩種都顯著、方向一樣。', '');
    for (const which of ['T', 'B'] as const) {
      L.push(`| ${which === 'T' ? '前 20% vs 中間' : '後 20% vs 中間'} | 決定 | 角色 | 情境 | 動作 | 值 ${MIN} 局 [95%] | 值 ${other.min} 局 [95%] | 一致 |`);
      L.push('|---|---|---|---|---|---|---|---|');
      const idsU = [...new Set([...Object.keys(allCells[which]).filter((k) => allCells[which][k].sig), ...Object.keys(other.cells[which]).filter((k) => other.cells[which][k].sig)])].sort();
      const f = (c: CellStat | undefined): string => (c ? `${ppc(c.v)} [${ppc(c.lo)}, ${ppc(c.hi)}]${c.sig ? ' **顯著**' : ''}${c.small ? '（少）' : ''}` : '—');
      let nOk = 0;
      for (const id of idsU) {
        const [kind, grp, ...rest] = id.split('|'); const feat = rest.pop()!;
        const ok = consistent(which, id); if (ok) nOk++;
        L.push(`| | ${KIND[kind]} | ${GRP_NAME[grp]} | ${rest.join('|')} | ${feat} | ${f(allCells[which][id])} | ${f(other.cells[which][id])} | ${ok ? '**是**' : '否'} |`);
      }
      L.push('', `（${which === 'T' ? '前 20%' : '後 20%'}：任一種顯著 ${idsU.length} 格，一致 ${nOk} 格。）`, '');
    }
  }
  // 梅林與忠臣的行動差距（每一層）：投票的異常率在同一個公開情境（在隊上、第幾局）差多少；派隊帶到紅
  L.push('', '## 梅林與忠臣的行動差距（每一層；站長 12/05「梅林學忠臣」）', '');
  L.push('同一層、同一個公開情境（投票：在不在隊上＋第幾局；派隊：第幾局）裡，梅林和忠臣做這個動作的比例差（梅林 − 忠臣），照忠臣的決定數加權平均絕對值。越小 = 梅林越像忠臣。', '');
  L.push('| 動作 | 前 20% | 中間 60% | 後 20% |', '|---|---|---|---|');
  const gap = (kind: string, feats: [string, string]): string[] => [0, 1, 2].map((k) => {
    const m = new Map<string, { mn: number; my: number; ln: number; ly: number }>();
    baseAcc.forEach((a, c) => {
      const [kd, grp, ...rest] = ids[c].split('|'); const feat = rest.pop()!;
      if (kd !== kind || (grp !== 'M' && grp !== 'L')) return;
      if (grp === 'M' && feat !== feats[0]) return; if (grp === 'L' && feat !== feats[1]) return;
      // 投票的情境：on|round（不看 k）
      const pub = kind === 'vote' ? rest.join('|').split('|').slice(1, 3).join('|') : rest.join('|');
      const x = m.get(pub) ?? { mn: 0, my: 0, ln: 0, ly: 0 }; m.set(pub, x);
      if (grp === 'M') { x.mn += a.n[k]; x.my += a.y[k]; } else { x.ln += a.n[k]; x.ly += a.y[k]; }
    });
    let s = 0; let w = 0;
    for (const x of m.values()) if (x.mn >= 5 && x.ln >= 5) { s += x.ln * Math.abs(x.my / x.mn - x.ly / x.ln); w += x.ln; }
    return w ? `${pc(s / w)} pp` : '—';
  });
  L.push(`| 投票異常（內黑／外白） | ${gap('vote', ['內黑', '內黑']).map((a, i) => `${a} ／ ${gap('vote', ['外白', '外白'])[i]}`).join(' | ')} |`);
  L.push(`| 派隊：帶到看得到的紅（刺客、莫甘娜、奧伯倫） | ${gap('lead', ['帶到看得到的紅', '帶到看得到的紅']).join(' | ')} |`);
  L.push(`| 派隊：外灑 | ${gap('lead', ['外灑（不派自己）', '外灑（不派自己）']).join(' | ')} |`);
  L.push(`| 湖中：驗到紅 | ${gap('lake', ['驗到紅', '驗到紅']).join(' | ')} |`);
  const kill = baseAcc[idx.get('kill|A|刺殺|刺中梅林') ?? -1];
  if (kill) L.push('', `刺客刺中梅林（後一半，刺客的層）：${[0, 1, 2].map((k) => `${TIER_NAME[(['T', 'M', 'B'] as Tier[])[k]]} ${kill.n[k] ? pc(kill.y[k] / kill.n[k]) : '—'}%（${kill.n[k]}）`).join('、')}。`);
  L.push('', `注意：只有 ${ranked.length} 位玩家合格（每層 ${nT}／${ranked.length - 2 * nT}／${nT} 人），重抽是照局抽、沒有照玩家抽，區間偏窄；格子很多（多重比較），顯著的格子要當「值得試的候選」，不是定論。`);
  L.push('', '## 變成候選（預設關；`src/ai/HumanMimicTiers.ts` 的格子清單）', '');
  L.push(`- 「照前 20%」\`topTierCellRB\`：前 20% 顯著比中間 60% 好的投票／出牌格（${goodT.filter((x) => x.v > 0 && (x.id.startsWith('vote|') || x.id.startsWith('card|'))).length} 格），以比例 p 照前 20% 的表抽${other ? `（兩種切法一致的：${goodT.filter((x) => x.v > 0 && consistent('T', x.id) && (x.id.startsWith('vote|') || x.id.startsWith('card|'))).length} 格，只有這些進開關）` : ''}；`);
  L.push(`- 「避開後 20%」\`bottomTierGuardRB\`：後 20% 顯著比中間 60% 差的投票／出牌格（${badB.filter((x) => x.v < 0 && (x.id.startsWith('vote|') || x.id.startsWith('card|'))).length} 格），引擎的動作剛好是後 20% 多做的那個 → 以比例 p 換成另一個（過閘門、旁觀規則、聽牌不動）${other ? `（兩種切法一致的：${badB.filter((x) => x.v < 0 && consistent('B', x.id) && (x.id.startsWith('vote|') || x.id.startsWith('card|'))).length} 格，只有這些進開關）` : ''}；`);
  L.push('- piKL 的錨點：前 20% 的表（前一半、前 20% 玩家的決定）；報告同時列對全部真人和對前 20% 的 KL。');
  L.push('- 派隊、湖中、刺殺的差異只記在這裡（還沒做成開關）。');
  const md = L.join('\n') + '\n';
  const mdOut = arg('--md');
  if (mdOut) fs.writeFileSync(mdOut, md); else console.log(md);
  const sigOut = arg('--sig-out');
  if (sigOut) { const dump: SigDump = { min: MIN, players: ranked.length, top: nT, cutT, cutB, cells: allCells }; fs.writeFileSync(sigOut, JSON.stringify(dump)); }
  const tablesOut = arg('--tables');
  if (tablesOut) {
    const sortObj = (o: Record<string, [number, number]>): Record<string, [number, number]> => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
    // 格子 → 鍵：投票 v2 鍵（`v2|g|on|r|k`）、出牌 c1 鍵（`c1|r|sus`）；動作 = 前 20% 多做的（好）／後 20% 多做的（壞）是 1（異常、出失敗）還是 0
    const toKey = (id: string): string | null => {
      const [kind, , ...rest] = id.split('|'); rest.pop();
      if (kind === 'vote') return `v2|${rest.join('|')}`;
      if (kind === 'card') return `c1|${rest.join('|')}`;
      return null;
    };
    const good = goodT.filter((x) => x.v > 0 && consistent('T', x.id)).map((x) => toKey(x.id)).filter((k): k is string => !!k);
    const bad = badB.filter((x) => x.v < 0 && consistent('B', x.id)).map((x) => {
      const k = toKey(x.id); if (!k) return null;
      const c = idx.get(x.id)!; const s = base[c];
      return [k, s.p[2] > s.p[1] ? 1 : 0] as [string, number];
    }).filter((k): k is [string, number] => !!k);
    const meta = { note: '真人十人局前一半、前 20% 玩家（網站 Elo，前一半最後一次）的投票／出牌計數；格子清單來自後一半的三層比較（docs/ai/rsi/redblue/human_tiers.md）。', minGames: MIN, consistentWith: other ? other.min : null, players: ranked.length, top: nT, trainGames: train.length, testGames: test.length };
    const body = JSON.stringify({ meta, vote: sortObj(topVote), card: sortObj(topCard), good, bad });
    fs.writeFileSync(tablesOut, `/* eslint-disable */\n// 由 scripts/knights/rsi/humanTiers.ts 產生（不要手改；沒有名字）。\nexport const HUMAN_MIMIC_TIERS: { meta: Record<string, unknown>; vote: Record<string, [number, number]>; card: Record<string, [number, number]>; good: string[]; bad: [string, number][] } = ${body};\n`);
  }
}

if (require.main === module) main();
