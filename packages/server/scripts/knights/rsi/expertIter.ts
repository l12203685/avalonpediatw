/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 自我改進第 1 層「專家迭代」，第 1 步：自我對打＋搜尋，產生「搜尋挑出來的動作」當擬合目標（`docs/ai/rsi/README.md`）。
 *
 *   cd packages/server && npx tsx scripts/knights/rsi/expertIter.ts --out DIR/search.json [--games 400] [--branches 6] [--workers 2] [--seed rsi-g1]
 *   （先驗用 v5：前面加 KNIGHT_MODEL=v5）
 *   [--kinds team,lake]  只搜尋這幾種決定（預設 team,vote,lake；第 2 代起投票照真人、不搜尋）
 *   [--worlds 4]         每個決定看幾個世界（預設 1 = 只看真實的那一個；第 2 代起見下面）
 *
 * 每一局：10 個座位各抽一隻有 v4 模仿層的 AI騎士（照種子），照常打一局（= 先驗：每位騎士現在的模型）。
 * 然後從這一局 AI騎士 的決定（派隊、投票、湖中對象）裡抽 `--branches` 個，每一個把「先驗」排出來的其他候選動作
 * （模型的前幾名，而且都過騎士自己會套的硬規則：`hooks.ts` 的 `candidatesOf`）各重打一次：同一個種子 → 前面每一步一模一樣，
 * 只在那一步換成候選動作，之後所有座位照自己的模型打完（反事實；每位騎士的決定是決定性的，所以一個候選一局就夠）。
 * 搜尋的選擇 = 讓這個座位那一邊贏的候選；都一樣（全贏或全輸）→ 這一步沒有資訊（不當目標）；同分 → 照先驗的順序。
 *
 * 這一步用的是那一局的真實身分（自我對打本來就知道）——但只有「被換掉的那一步」不一樣，其他座位、包括之後這位騎士自己，
 * 都只照自己看得到的東西打；擬合時同樣的特徵會碰到很多不同的真實身分，樹學到的是「這種局面平均哪一個比較會贏」。
 * 已知的限制寫在 README（每個世界各自挑最好的再平均 ≠ 平均之後挑最好的）。
 *
 * --worlds K > 1（第 2 代起；站長 2026-12-01 決定）：每個決定除了真實的身分，再抽 K − 1 組「那位玩家當下看得到的資訊都對得上」的身分
 * （自己的角色、自己看得到的紅／拇指、自己湖過的結果、每一局的失敗張數 ≤ 隊上的紅、藍方持湖者的宣告一定照實），
 * 每組身分 × 每個候選各重打一局：那一步之前照原本那一局的公開紀錄打（`hooks.ts` 的換世界），之後照新身分打完。
 * 候選的分數 = 在這些世界裡贏的比例。這樣「藏身分、收資訊」的動作不會只因為真實世界剛好怎樣而被高估或低估。
 * 抽法：在對得上的發牌裡均勻抽（不看其他座位的打法像不像那個身分）。
 *
 * 輸出（沒有玩家名字，可以進 repo 的只有彙總）：DIR/search.json = fidelityExtract.ts 的 extract3.json 同格式
 * （players = 一位叫 `__search__` 的假玩家；每筆另有 sv = 每個候選的勝負、dec = 有沒有資訊、chg = 搜尋有沒有改掉先驗）＋ stats。
 */
import * as fs from 'fs';
import * as path from 'path';
import { SelfPlayEngine } from '../../../src/ai/SelfPlayEngine';
import { seededRandom } from '../../../src/ai/benchmark/agreement';
import type { AgentAction, PlayerObservation } from '../../../src/ai/types';
import { listKnights } from '../../../src/arena/knights';
import { blueTeamBreach, blueVoteBlocked } from '../../../src/arena/knightAgent';
import { combosOf, pickCandidates3, teamSpot3, voteFeatures3 } from '../../../src/arena/imitation';
import { seatExtra4, teamSpot4, voteExtra4 } from '../../../src/arena/imitation4Features';
import { playTable, quietly, type Entrant, type TableResult } from '../../../src/arena/table';
import { BASE_ROLES_10 } from '../../../src/arena/fullCoverage';
import { defaultWorkers, runSharded } from '../../arena/shard';
import { candidatesOf, ctx, installHooks, resetGame, type Decision, type Kind } from './hooks';

const argv = process.argv.slice(2);
const arg = (name: string, dflt?: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; };

const GAMES = Number(arg('--games', '400'));
const BRANCHES = Number(arg('--branches', '6'));
const SEED = arg('--seed', 'rsi-g1')!;
const WORKERS = Number(arg('--workers', String(defaultWorkers())));
const OUT = arg('--out');
const SIZE = Number(arg('--players', '10'));
const WORLDS = Math.max(1, Number(arg('--worlds', '1')));
const KINDS = new Set((arg('--kinds', 'team,vote,lake') ?? '').split(',').map((k) => k.trim()).filter(Boolean)) as Set<Kind>;
/** 抽哪些決定來分支的權重（投票的決定多很多，派隊、湖中少但影響大）。 */
const KIND_WEIGHT: Record<Kind, number> = { team: 4, vote: 1, lake: 4 };

const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const r3v = (v: readonly number[]): number[] => v.map(r3);
const r3m = (m: readonly (readonly number[])[]): number[][] => m.map((row) => row.map(r3));

export function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) { h ^= input.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** 同 `fidelityExtract.ts` 的 `foldOf`（依局號分 5 份）。 */
const foldOf = (gameId: string): number => fnv1a(`knight-fidelity-v3|${gameId}`) % 5;

interface SearchRec { [k: string]: unknown }
interface GameOut {
  seed: string;
  outcome: TableResult['outcome'];
  recs: Array<{ seat: number; role: string; rec: SearchRec }>;
  stats: Record<string, number>;
  ms: number;
}

const fails = (o: PlayerObservation): number => (o.questResults ?? []).filter((r) => r === 'fail').length;
const wins = (o: PlayerObservation): number => (o.questResults ?? []).filter((r) => r === 'success').length;

/** 這個決定的特徵（`fidelityExtract.ts` 同樣的欄；座位 = allPlayerIds 的位置 + 1）。h = 搜尋的選擇。 */
function featureRec(d: Decision, choice: AgentAction | string, evil: ReadonlySet<string>): SearchRec | null {
  const obs = d.obs;
  const tun = d.agent.tuning;
  const ids = obs.allPlayerIds;
  const seat = (id: string): number => ids.indexOf(id) + 1;
  const seats = (xs: readonly string[]): number[] => xs.map(seat).sort((a, b) => a - b);
  const base = { r: obs.currentRound, rf: fails(obs), bw: wins(obs) };
  if (d.kind === 'team') {
    const eng = (d.engine as AgentAction & { type: 'team_select' }).teamIds;
    const spot = teamSpot3({ ...obs, gamePhase: 'team_select' }, eng, tun);
    if (spot.k !== eng.length) return null;
    const s4 = teamSpot4(obs);
    let bm: number[] | undefined;
    if ((obs.seatTeam ?? obs.myTeam) === 'good') {
      const engKey = [...eng].sort().join(',');
      bm = [];
      combosOf(spot.n, spot.k).forEach((c, ci) => {
        const team = c.map((i) => ids[i]);
        if ([...team].sort().join(',') !== engKey && blueTeamBreach(tun, obs, team, eng)) bm!.push(ci);
      });
    }
    const played = (d.played as AgentAction & { type: 'team_select' }).teamIds;
    return {
      t: 'T', p: obs.voteHistory.length, a: (obs.failCount ?? 0) + 1, ...base,
      h: seats((choice as AgentAction & { type: 'team_select' }).teamIds), d: seats(played), k: seats(eng),
      S: r3m(spot.S), sz: spot.k, pp: spot.prev.map((i) => i + 1), lm: spot.last.map((i) => i + 1), ml: spot.myLast.map((i) => i + 1),
      pf: spot.pairFail.map((x) => [...x]), ps: spot.pairSucc.map((x) => [...x]), ...(bm ? { bm } : {}),
      S4: s4.S4, lms: s4.lmSucc, rej: s4.rej, ru: s4.ru, ls: s4.ls,
    };
  }
  if (d.kind === 'vote') {
    const kVote = (d.engine as AgentAction & { type: 'team_vote' }).vote;
    const team = obs.proposedTeam;
    const on = team.includes(obs.myPlayerId);
    return {
      t: 'V', p: obs.voteHistory.length, a: (obs.failCount ?? 0) + 1, ...base,
      h: (choice as AgentAction & { type: 'team_vote' }).vote ? 1 : 0, d: (d.played as AgentAction & { type: 'team_vote' }).vote ? 1 : 0, k: kVote ? 1 : 0,
      x: r3v(voteFeatures3({ ...obs, gamePhase: 'team_vote' }, kVote, tun)), on: on ? 1 : 0, ld: obs.currentLeader === obs.myPlayerId ? 1 : 0,
      tr: team.some((id) => evil.has(id)) ? 1 : 0, to: team.some((id) => id !== obs.myPlayerId && evil.has(id)) ? 1 : 0,
      team: seats(team), vb: blueVoteBlocked(tun, obs, kVote) ? 1 : 0, x4: voteExtra4(obs),
    };
  }
  const valid = d.valid ?? [];
  const c = pickCandidates3(obs, valid, d.engine as string, tun);
  const S4 = seatExtra4(obs);
  const target = choice as string;
  if (!c.ids.includes(target)) return null;
  return {
    t: 'L', ...base, h: seat(target), d: seat(d.played as string), k: seat(d.engine as string),
    c: c.ids.map(seat), X: r3m(c.X), hc: evil.has(target) ? 1 : 0, X4: c.ids.map((id) => S4[ids.indexOf(id)]),
  };
}

const EVIL_ROLES = new Set(['assassin', 'morgana', 'mordred', 'oberon']);
const sortedKey = (xs: readonly string[]): string => [...xs].sort().join(',');

/** 這位玩家在 roles（第 i 位 = P{i+1}）之下看得到的紅（同 SelfPlayEngine.getKnownEvils）。 */
function knownEvilsOf(me: string, roles: readonly string[]): string[] {
  const role = roles[Number(me.slice(1)) - 1];
  const ids = roles.map((_, i) => `P${i + 1}`);
  if (role === 'merlin') return ids.filter((id, i) => id !== me && EVIL_ROLES.has(roles[i]) && roles[i] !== 'mordred');
  if (['assassin', 'morgana', 'mordred'].includes(role)) return ids.filter((id, i) => id !== me && EVIL_ROLES.has(roles[i]) && roles[i] !== 'oberon');
  return [];
}

/** 這組身分和那位玩家當下的資訊對不對得上。 */
export function worldConsistent(obs: PlayerObservation, roles: readonly string[]): boolean {
  const me = obs.myPlayerId;
  const roleOf = (id: string): string => roles[Number(id.slice(1)) - 1];
  const evil = (id: string): boolean => EVIL_ROLES.has(roleOf(id));
  if (roleOf(me) !== obs.myRole) return false;
  if (sortedKey(knownEvilsOf(me, roles)) !== sortedKey(obs.knownEvils)) return false;
  if (obs.myRole === 'percival') {
    const wiz = roles.map((r, i) => (r === 'merlin' || r === 'morgana' ? `P${i + 1}` : '')).filter((id) => id && id !== me);
    if (sortedKey(wiz) !== sortedKey(obs.knownWizards ?? [])) return false;
  }
  for (const q of obs.questHistory) if (q.team.filter(evil).length < q.failCount) return false;
  for (const l of obs.lakeHistory ?? []) {
    if (l.declaredClaim !== 'none' && !evil(l.holderId) && (evil(l.targetId) ? 'evil' : 'good') !== l.declaredClaim) return false;
  }
  for (const r of obs.myLakeResults ?? []) if ((evil(r.targetId) ? 'evil' : 'good') !== r.result) return false;
  return true;
}

/** 真實的身分 ＋ 最多 k − 1 組對得上的其他身分（同一組不重複）。 */
function sampleWorlds(obs: PlayerObservation, base: readonly string[], k: number, rand: () => number): string[][] {
  const out: string[][] = [[...base]];
  const seen = new Set([base.join(',')]);
  const mi = Number(obs.myPlayerId.slice(1)) - 1;
  const pool = base.filter((_, i) => i !== mi);
  for (let t = 0; t < 4000 && out.length < k; t++) {
    const p = [...pool];
    for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
    const w = [...p.slice(0, mi), base[mi], ...p.slice(mi)];
    const key = w.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    if (worldConsistent(obs, w)) out.push(w);
  }
  return out;
}

function pickDecisions(log: readonly Decision[], n: number, rand: () => number): Decision[] {
  const pool = log.filter((d) => KINDS.has(d.kind));
  const out: Decision[] = [];
  while (out.length < n && pool.length > 0) {
    const tot = pool.reduce((s, d) => s + KIND_WEIGHT[d.kind], 0);
    let u = rand() * tot;
    let k = 0;
    for (; k < pool.length - 1; k++) { u -= KIND_WEIGHT[pool[k].kind]; if (u <= 0) break; }
    out.push(pool[k]);
    pool.splice(k, 1);
  }
  return out.sort((a, b) => a.i - b.i);
}

async function playGame(engine: SelfPlayEngine, knights: readonly Entrant[], g: number): Promise<GameOut> {
  const started = Date.now();
  const gameSeed = `${SEED}|${g}`;
  const pr = seededRandom(`${gameSeed}|pick`);
  const pool = [...knights];
  const seats: Entrant[] = Array.from({ length: SIZE }, () => pool.splice(Math.floor(pr() * pool.length), 1)[0]);
  const stats: Record<string, number> = {};
  const inc = (k: string, v = 1): void => { stats[k] = (stats[k] ?? 0) + v; };

  // 看多個世界時自己發牌（第 i 位坐 i+1 家），換世界重打時座位不變、只換身分。
  let deal: string[] | undefined;
  if (WORLDS > 1) {
    const dr = seededRandom(`${gameSeed}|deal`);
    deal = [...BASE_ROLES_10];
    for (let i = deal.length - 1; i > 0; i--) { const j = Math.floor(dr() * (i + 1)); [deal[i], deal[j]] = [deal[j], deal[i]]; }
  }
  resetGame();
  ctx.mode = 'record';
  ctx.prefix = null;
  const base = await quietly(() => playTable(engine, seats, gameSeed, deal));
  ctx.mode = 'off';
  const log = ctx.log;
  const actions = ctx.actions;
  const claims = ctx.claims;
  // 真實身分（自我對打）：agentId P{i+1} = 第 i 位入座的騎士。
  const evil = new Set(base.seats.map((s, i) => (s.team === 'evil' ? `P${i + 1}` : '')).filter(Boolean));
  const teamOf = (id: string): 'good' | 'evil' => (evil.has(id) ? 'evil' : 'good');
  const roleOf = (id: string): string => base.seats[Number(id.slice(1)) - 1].role;
  for (const d of log) inc(`seen.${d.kind}`);

  const rand = seededRandom(`${gameSeed}|branch`);
  const recs: GameOut['recs'] = [];
  for (const d of pickDecisions(log, BRANCHES, rand)) {
    const cands = candidatesOf(d);
    if (cands.length < 2) { inc(`single.${d.kind}`); continue; }
    const me = d.obs.myPlayerId;
    const side = teamOf(me);
    const worlds = deal ? sampleWorlds(d.obs, deal, WORLDS, rand) : [undefined];
    if (deal && !worldConsistent(d.obs, deal)) inc('baseInconsistent');
    inc('worlds', worlds.length);
    const fails = new Map(d.obs.questHistory.map((q) => [q.round, q.failCount]));
    const wins = cands.map(() => 0);
    let ok = true;
    for (let w = 0; w < worlds.length && ok; w++) {
      const roles = worlds[w];
      const evilW = new Set((roles ?? []).map((r, i) => (EVIL_ROLES.has(r) ? `P${i + 1}` : '')).filter(Boolean));
      for (let ci = 0; ci < cands.length; ci++) {
        if (w === 0 && ci === 0) { wins[0] += base.winner === side ? 1 : 0; continue; }
        resetGame();
        ctx.mode = 'branch';
        ctx.at = d.i;
        ctx.atKey = d.key;
        ctx.override = cands[ci];
        ctx.prefix = w === 0 ? null : { actions, claims, fails, evil: evilW };
        const res = await quietly(() => playTable(engine, seats, gameSeed, roles));
        ctx.mode = 'off';
        ctx.prefix = null;
        inc('branchGames');
        if (!ctx.branchHit || !ctx.branchKeyOk) { ok = false; inc('branchMismatch'); break; }
        wins[ci] += res.winner === side ? 1 : 0;
      }
    }
    if (!ok) continue;
    const v = wins.map((x) => Math.round((x / worlds.length) * 1000) / 1000);
    inc(`branched.${d.kind}`);
    const best = Math.max(...v);
    const dec = v.some((x) => x !== best);
    const pick = v.indexOf(best);
    if (dec) inc(`decisive.${d.kind}`);
    if (dec && pick !== 0) inc(`changed.${d.kind}`);
    const rec = featureRec(d, cands[pick], evil);
    if (!rec) { inc(`noFeature.${d.kind}`); continue; }
    recs.push({ seat: d.obs.allPlayerIds.indexOf(me) + 1, role: roleOf(me), rec: { ...rec, sv: v, nw: worlds.length, dec: dec ? 1 : 0, chg: dec && pick !== 0 ? 1 : 0, side } });
  }
  return { seed: gameSeed, outcome: base.outcome, recs, stats, ms: Date.now() - started };
}

async function main(): Promise<void> {
  installHooks();
  const knights: Entrant[] = listKnights().filter((k) => k.profile?.imitation4 && k.profile?.imitation).map((k) => ({ id: k.id, profile: k.profile ?? null }));
  if (knights.length < SIZE) throw new Error(`only ${knights.length} knights with v4 layers`);
  const engine = new SelfPlayEngine();
  const results = await runSharded(GAMES, (g) => playGame(engine, knights, g), WORKERS, 'rsi-search');
  if (!OUT) throw new Error('--out FILE is required');
  // fidelityExtract.ts 的格式：jobs（一個座位一個）、M（角色）＋ 決策點紀錄。
  const jobs: Array<Record<string, unknown>> = [];
  const records: SearchRec[] = [];
  const stats: Record<string, number> = {};
  const outcomes: Record<string, number> = { threeRed: 0, merlinKilled: 0, threeBlue: 0 };
  let ms = 0;
  results.forEach((res, g) => {
    outcomes[res.outcome]++;
    ms += res.ms;
    for (const [k, v] of Object.entries(res.stats)) stats[k] = (stats[k] ?? 0) + v;
    const jobOf = new Map<number, number>();
    for (const { seat, role, rec } of res.recs) {
      let j = jobOf.get(seat);
      if (j === undefined) {
        j = jobs.length;
        jobOf.set(seat, j);
        jobs.push({ g: res.seed, s: seat, p: 0, date: '', ord: g, time: 0, fold: foldOf(res.seed) });
        records.push({ t: 'M', j, role, thumbs: [], merlin: 0, morgana: 0, killed: 0, winner: '' });
      }
      records.push({ ...rec, j });
    }
  });
  const model = (process.env.KNIGHT_MODEL ?? '').trim().toLowerCase() === 'v5' ? 'v5' : 'v4';
  const summary = { prior: model, seed: SEED, games: GAMES, branchesPerGame: BRANCHES, worlds: WORLDS, kinds: [...KINDS], players: SIZE, knights: knights.length, outcomes, stats, cpuSeconds: Math.round(ms / 1000) };
  fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ players: [{ id: '__search__', games: GAMES, strong: false, knight: false }], jobs, records, cutoff: null, search: summary }));
  console.log(JSON.stringify(summary, null, 1));
}

void main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
