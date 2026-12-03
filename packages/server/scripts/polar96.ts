/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 第 96 回合：公開資訊（common knowledge）vs 私有資訊——讀人與派隊，真人局 vs 機器人局。
 *
 *   cd packages/server && npx tsx scripts/polar96.ts --part read  [--base-flag k=v ...] [--cand NAME=k=v,k=v ...] [--all-points [--every k]] [--shard k/n] --json out.json
 *   cd packages/server && npx tsx scripts/polar96.ts --part lead  [--bot b.jsonl] [--limit N] [--shard k/n] --json out.json
 *
 * --part read（`biteRead96` 的樣本外檢驗）：真人 10 人局（`games_cache.json`）每一次提議的投票點，紀錄裡（含這一次）有鐵咬的，
 *   每一個忠臣／派西座位的信念（`bayesRedShare`）對其他不確定的座位：對數損失、Brier；日期較早 2/3（擬合表的那一半）／較新 1/3（驗證）、兩邊都強。
 * --part lead（派隊）：藍方隊長（忠臣、派西、梅林）第 2 局起非強制的提議。同樣人數、有自己的隊裡：
 *   own = 自己的看法（公開資訊＋私有資訊：自己是好人、角色視野、自己湖到的結果）乾淨機率最大；
 *   ck  = 只看公開資訊（同一個座位的公開忠臣視角）乾淨機率最大；er = 自己看法的期望紅人數最少。
 *   量：實際的隊是不是那一隊、差多少；那一隊「真的」含紅的比例（同分的平均）；實際的隊含紅、之後藍方贏的比例。
 *   跟風：只看公開資訊最像好人的那一家 F（不確定的人裡）其實是梅林看得到的紅 → 誰把 F 拿掉（照角色）。
 *   私有資訊有沒有用上：自己看法和公開視角的差（平均 |差|），分有沒有自己湖到的結果、派西。
 * 機器人局：`--bot` 讀 `keySpotStudy.ts --export-bot` 的 jsonl。輸出只有合計數字。
 */
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';
import { bayesOptionsOf, bayesRedShare, bayesWorlds, type BayesOptions } from '../src/ai/belief/BayesBelief';
import { bite96 } from '../src/ai/belief/bite96';
import { buildCertainty } from '../src/ai/belief/Certainty';
import { buildReplayObservation, seatId } from '../src/ai/benchmark/replayObservation';
import { campOf, type ReplayGame } from '../src/ai/benchmark/sheetsReplay';
import { replayGamesFromDataset, type DatasetHeader, type DatasetTuple } from '../src/ai/benchmark/datasetReplay';
import { hideLobbyOrder } from '../src/bots/simulation/aiRead';
import { publicView93 } from '../src/ai/Round93';
import type { PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const NEED = [1, 1, 1, 2, 1];
const RED = new Set(['assassin', 'morgana', 'mordred', 'oberon']);

interface G { game: ReplayGame; strong: boolean; half: 'fit' | 'val'; hb: 'A' | 'B' }

function humanGames(): G[] {
  const root = path.resolve(__dirname, '..');
  const dataset = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8')) as DatasetHeader & { games: readonly DatasetTuple[] };
  const all = replayGamesFromDataset(dataset).games.filter((g) => g.game.playerCount === 10 && !g.noteTags.some((t) => t === 'flag:badGame' || t === 'flag:incident'));
  const order = all.map((g, gi) => ({ gi, d: g.date || '0000' })).sort((a, b) => a.d.localeCompare(b.d));
  const rank = new Map(order.map((x, i) => [x.gi, i]));
  return all.map((d, gi) => {
    const g = d.game;
    let strong = false;
    if (d.prs) {
      const red = (i: number): boolean => campOf(g.seatRoles[i]) === 'evil';
      const bs = d.prs.filter((_, i) => !red(i));
      const rs = d.prs.filter((_, i) => red(i));
      strong = bs.length === 6 && rs.length === 4 && bs.reduce((a, c) => a + c, 0) / 6 >= 55 && rs.reduce((a, c) => a + c, 0) / 4 >= 55;
    }
    const r = rank.get(gi)!;
    return { game: g, strong, half: r >= Math.floor((2 * order.length) / 3) ? 'val' : 'fit', hb: r >= Math.floor(order.length / 2) ? 'B' : 'A' } as G;
  });
}

/** `keySpotStudy.ts --export-bot` 的一局 → ReplayGame。 */
function botGame(o: { gi: number; roles: string[]; props: [number, number, number, number[], number[] | null, boolean, boolean][]; quests: [number, number[], number][]; lakes: [number, number, number, string][]; out?: string }): ReplayGame {
  const proposals = o.props.map((p, i) => {
    const [round, attempt, leader, team, appr, forced, went] = p;
    const ap = new Set(appr ?? []);
    const votes = Array.from({ length: 10 }, (_, k) => ap.has(k + 1));
    return {
      round, attempt, globalIndex: i, leaderSeat: leader, teamSeats: [...team],
      plusSeats: forced ? [] : votes.map((v, k) => (v && !team.includes(k + 1) ? k + 1 : 0)).filter(Boolean),
      minusSeats: forced ? [] : votes.map((v, k) => (!v && team.includes(k + 1) ? k + 1 : 0)).filter(Boolean),
      votes, approveCount: ap.size, forced, wentOnMission: went, votesReliable: !forced,
    };
  });
  const quests = o.quests.map(([round, team, fails]) => ({ round, teamSeats: [...team], successCount: team.length - fails, failCount: fails, failed: fails >= NEED[round - 1] }));
  const lakes = (o.lakes ?? []).filter((l) => l[1] && l[2]).map(([round, h, t, c]) => ({ round, holderSeat: h, targetSeat: t, claim: c === 'o' ? 'good' as const : c === 'x' ? 'evil' as const : null }));
  return { id: `b${o.gi}`, playerCount: 10, seatRoles: o.roles as ReplayGame['seatRoles'], names: Array(10).fill(''), proposals, quests, lakes, lakeChainValid: true, winner: o.out && o.out.startsWith('blue') ? 'good' : 'evil' } as ReplayGame;
}

const store: Record<string, [number, number]> = {};
const add = (k: string, x: number, n = 1): void => { const a = (store[k] ??= [0, 0]); a[0] += x; a[1] += n; };

function tuningWith(base: AgentTuning, rest: string): AgentTuning {
  const t: AgentTuning = { ...base };
  for (const f of rest.split(',').filter(Boolean)) Object.assign(t, parseTuningFlag(f));
  return t;
}

function baseTuning(): AgentTuning {
  const base: AgentTuning = { ...DEFAULT_AGENT_TUNING };
  argv.forEach((a, i) => { if (a === '--base-flag') Object.assign(base, parseTuningFlag(argv[i + 1])); });
  return base;
}

function partRead(games: G[], sk: number, sn: number): void {
  const base = baseTuning();
  const vs: { name: string; opts: BayesOptions }[] = [{ name: 'base', opts: bayesOptionsOf(base) }];
  argv.forEach((a, i) => {
    if (a !== '--cand') return;
    const s = argv[i + 1];
    const j = s.indexOf('=');
    vs.push({ name: s.slice(0, j), opts: bayesOptionsOf(tuningWith(base, s.slice(j + 1))) });
  });
  games.forEach((d, gi) => {
    if (gi % sn !== sk) return;
    const g = d.game;
    const qrec = (upto: number): { round: number; team: string[]; result: 'success' | 'fail'; failCount: number }[] =>
      g.quests.filter((q) => q.round < upto).map((q) => ({ round: q.round, team: q.teamSeats.map(seatId), result: q.failed ? 'fail' : 'success', failCount: q.failCount }));
    let biteSeen = false;
    for (let pi = 0; pi < g.proposals.length; pi++) {
      const p = g.proposals[pi];
      if (!biteSeen && bite96(qrec(p.round), { round: p.round, attempt: p.attempt, leader: seatId(p.leaderSeat), team: p.teamSeats.map(seatId) })) biteSeen = true;
      // Round 97: `--all-points` reads every non-forced R2+ vote point (not only after a bite); `--every k` keeps every k-th proposal.
      const allPts = argv.includes('--all-points');
      if (allPts ? p.round < 2 || pi % Number(arg('--every') ?? '1') !== 0 : !biteSeen) continue;
      if (p.forced) continue;
      for (let seat = 1; seat <= 10; seat++) {
        const role = g.seatRoles[seat - 1];
        if (role !== 'loyal' && role !== 'percival') continue;
        const obs = hideLobbyOrder(buildReplayObservation(g, seat, { kind: 'team_vote', proposal: pi }));
        const cert = buildCertainty(obs);
        const shares = vs.map((v) => bayesRedShare(obs, v.opts));
        for (let t = 1; t <= 10; t++) {
          const id = seatId(t);
          if (t === seat || cert.isCertRed(id) || cert.isCertGood(id)) continue;
          const y = RED.has(g.seatRoles[t - 1]) ? 1 : 0;
          const keys = [`all|${d.half}`, 'all|any', `all|h${d.hb}`];
          if (d.strong) keys.push(`strong|${d.half}`, 'strong|any', `strong|h${d.hb}`);
          vs.forEach((v, vi) => {
            const q = Math.min(1 - 1e-4, Math.max(1e-4, shares[vi].get(id) ?? 0.5));
            for (const k of keys) { add(`read|${v.name}|${k}|ll`, -(y ? Math.log(q) : Math.log(1 - q))); add(`read|${v.name}|${k}|br`, (q - y) ** 2); }
          });
        }
      }
    }
  });
}

function popcount(x: number): number { let c = 0; while (x) { x &= x - 1; c++; } return c; }

function combos(items: readonly string[], k: number): string[][] {
  const out: string[][] = [];
  const rec = (s: number, acc: string[]): void => { if (acc.length === k) { out.push([...acc]); return; } for (let i = s; i <= items.length - (k - acc.length); i++) { acc.push(items[i]); rec(i + 1, acc); acc.pop(); } };
  rec(0, []);
  return out;
}

function partLead(games: G[], tag: (d: G) => string[], sk: number, sn: number): void {
  const tun = baseTuning();
  const opts = bayesOptionsOf(tun);
  games.forEach((d, gi) => {
    if (gi % sn !== sk) return;
    const g = d.game;
    const reds = new Set(g.seatRoles.map((r, i) => (RED.has(r) ? seatId(i + 1) : '')).filter(Boolean));
    const merlinSees = new Set(g.seatRoles.map((r, i) => (RED.has(r) && r !== 'mordred' ? seatId(i + 1) : '')).filter(Boolean));
    const tags = tag(d);
    const blueWon = g.winner === 'good' ? 1 : 0;
    for (let pi = 0; pi < g.proposals.length; pi++) {
      const p = g.proposals[pi];
      if (p.forced || p.round < 2) continue;
      const role = g.seatRoles[p.leaderSeat - 1];
      if (RED.has(role)) continue;
      const obs = hideLobbyOrder(buildReplayObservation(g, p.leaderSeat, { kind: 'team_select', proposal: pi }));
      const me = obs.myPlayerId;
      const need = NEED[p.round - 1];
      const own = bayesWorlds(obs, opts);
      const ckObs = publicView93(obs) as PlayerObservation;
      const ck = bayesWorlds(ckObs, opts);
      if (own.worlds.length === 0 || ck.worlds.length === 0) continue;
      const clean = (post: typeof own, team: readonly string[]): number => {
        const m = team.reduce((a, id) => a | post.bitOf(id), 0);
        let s = 0;
        for (let j = 0; j < post.worlds.length; j++) if (popcount(post.worlds[j] & m) < need) s += post.wts[j];
        return s;
      };
      const shOwn = bayesRedShare(obs, opts);
      const shCk = bayesRedShare(ckObs, opts);
      const size = p.teamSeats.length;
      const actual = p.teamSeats.map(seatId);
      const cands = combos(obs.allPlayerIds.filter((id) => id !== me), size - 1).map((f) => [me, ...f]);
      const sc = cands.map((t) => ({ t, po: clean(own, t), pc: clean(ck, t), er: t.reduce((a, id) => a + (shOwn.get(id) ?? 0), 0), red: t.some((id) => reds.has(id)) ? 1 : 0 }));
      const best = (f: (x: typeof sc[number]) => number): { red: number; set: Set<string> } => {
        const m = Math.max(...sc.map(f));
        const tied = sc.filter((x) => f(x) >= m - 1e-9);
        return { red: tied.reduce((a, x) => a + x.red, 0) / tied.length, set: new Set(tied.map((x) => [...x.t].sort().join(','))) };
      };
      const bOwn = best((x) => x.po);
      const bCk = best((x) => x.pc);
      const bEr = best((x) => -x.er);
      const ak = [...actual].sort().join(',');
      const aRed = actual.some((id) => reds.has(id)) ? 1 : 0;
      const aPo = clean(own, actual);
      const aPc = clean(ck, actual);
      const aEr = actual.reduce((a, id) => a + (shOwn.get(id) ?? 0), 0);
      const maxPo = Math.max(...sc.map((x) => x.po));
      const maxPc = Math.max(...sc.map((x) => x.pc));
      const minEr = Math.min(...sc.map((x) => x.er));
      const hasLake = obs.myLakeResults.length > 0;
      const roleK = role === 'loyal' ? 'loyal' : role === 'percival' ? 'percival' : 'merlin';
      const gap = obs.allPlayerIds.filter((id) => id !== me).reduce((a, id) => a + Math.abs((shOwn.get(id) ?? 0) - (shCk.get(id) ?? 0)), 0) / 9;
      for (const t of tags) for (const r of [roleK, 'blue']) {
        const k = `lead|${t}|${r}`;
        add(`${k}|n`, 1);
        add(`${k}|isOwn`, bOwn.set.has(ak) ? 1 : 0);
        add(`${k}|isCk`, bCk.set.has(ak) ? 1 : 0);
        add(`${k}|isEr`, bEr.set.has(ak) ? 1 : 0);
        add(`${k}|dOwn`, maxPo - aPo);
        add(`${k}|dCk`, maxPc - aPc);
        add(`${k}|dEr`, aEr - minEr);
        add(`${k}|redActual`, aRed);
        add(`${k}|redOwnBest`, bOwn.red);
        add(`${k}|redCkBest`, bCk.red);
        add(`${k}|redErBest`, bEr.red);
        add(`${k}|ownCkSame`, [...bOwn.set].some((x) => bCk.set.has(x)) ? 1 : 0);
        add(`${k}|gap`, gap);
        add(`${k}|gapLake${hasLake ? 1 : 0}`, gap);
        add(`${k}|blueWon|red${aRed}`, blueWon);
        add(`${k}|blueWon|style${bOwn.set.has(ak) ? 'own' : bCk.set.has(ak) ? 'ck' : 'other'}`, blueWon);
        add(`${k}|red|style${bOwn.set.has(ak) ? 'own' : bCk.set.has(ak) ? 'ck' : 'other'}`, aRed);
      }
      // 跟風：只看公開資訊最像好人的那一家 F（不是隊長、不確定）是梅林看得到的紅
      const cert = buildCertainty(ckObs);
      const pool = obs.allPlayerIds.filter((id) => id !== me && !cert.isCertGood(id) && !cert.isCertRed(id));
      if (pool.length > 0) {
        const f = pool.reduce((a, b) => ((shCk.get(b) ?? 1) < (shCk.get(a) ?? 1) ? b : a));
        if (merlinSees.has(f)) {
          for (const t of tags) for (const r of [roleK, 'blue']) {
            add(`herd|${t}|${r}|n`, 1);
            add(`herd|${t}|${r}|excludeF`, actual.includes(f) ? 0 : 1);
            add(`herd|${t}|${r}|ownSaysF`, (shOwn.get(f) ?? 0) - (shCk.get(f) ?? 0));
          }
        }
      }
    }
  });
}

function main(): void {
  const part = arg('--part') ?? 'read';
  const [sk, sn] = (arg('--shard') ?? '0/1').split('/').map(Number);
  const botPath = arg('--bot');
  if (botPath) {
    const lim = Number(arg('--limit') ?? '1000');
    const lines = fs.readFileSync(botPath, 'utf8').split('\n').filter(Boolean).slice(0, lim);
    const games: G[] = lines.map((l) => ({ game: botGame(JSON.parse(l)), strong: false, half: 'fit', hb: 'A' } as G));
    partLead(games, () => [arg('--name') ?? 'bot'], sk, sn);
  } else {
    const games = humanGames();
    if (part === 'read') partRead(games, sk, sn);
    else partLead(games, (d) => ['h_all', `h_all${d.hb}`, ...(d.strong ? ['h_strong', `h_strong${d.hb}`] : [])], sk, sn);
  }
  const out = arg('--json');
  if (out) fs.writeFileSync(out, JSON.stringify(store));
  else for (const [k, [x, n]] of Object.entries(store).sort()) console.log(`${k}\t${(x / n).toFixed(4)}\t${n}`);
}

main();
