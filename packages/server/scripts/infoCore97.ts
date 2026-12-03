/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 第 97 回合：資訊核心的量測（`src/ai/info/core97.ts`），真人局 vs 機器人局。
 *
 *   cd packages/server && npx tsx scripts/infoCore97.ts --part features [--bot b.jsonl --limit N] [--strong-only] [--shard k/n] --out f.jsonl
 *   cd packages/server && npx tsx scripts/infoCore97.ts --part entropy  [--bot b.jsonl --limit N] [--shard k/n] --json out.json
 *
 * --part features（反推權重用）：藍方隊長（忠臣、派西、梅林）每一次非強制、隊上有自己的提議，候選 = 同樣人數、有自己的每一隊；
 *   每一隊寫 core97 的各項（pDirty、eReds、mapClean、cleanPub、eig、eigVotes、robust、copy、leak）＋實際選了哪一隊。一行一個決策點，
 *   只有座位編號、角色與數字（沒有名字）。`scripts/infoCore97Fit.py` 讀它做條件 logit。
 *   第 10 欄 cascade（E8）：瀑布中、隊長有私有資訊時，「核心裡他最懷疑的那一家是紅」的世界裡這一隊會失敗的機率；每一行另記 cas（瀑布的樣子）、
 *   priv（有沒有私有資訊）、keep（選的隊有沒有留住整個核心）、coreRed（核心裡真的有紅）。
 *   `--all-leaders`（E2 可讀的空間）：紅方隊長也寫，用「假設他是忠臣」的看法（`publicView93`）算同樣的欄位，camp = evil。
 *   `--reader-view`：藍方隊長也用那個看法（讀的人算得到的只有這個；E2 要用這個，不然藍方的欄位帶著私有資訊與自我先驗，量出來的可讀空間是假的）。
 *   每一行另記 favDirty（公開最看好的那一隊真的有紅）、chDirty（選的隊真的有紅）、ckRed（公開看法給真正的紅、隊長自己除外的平均紅機率）、
 *   rej（這一隊沒過）、nb／nx（下一個提議的隊長是藍方／他把這個隊長拿掉了）。
 * --part entropy（熵的軌跡）：每一局每一局任務開始前（第 1 次提議）與局末：每一個藍方座位自己看法、公開看法的紅方集合熵（位元）；
 *   刺客（四個紅方相認，世界線模型）眼中梅林是誰的熵、真梅林的機率。輸出只有合計數字。
 */
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';
import { bayesOptionsOf } from '../src/ai/belief/BayesBelief';
import { buildReplayObservation, seatId } from '../src/ai/benchmark/replayObservation';
import { campOf, type ReplayGame } from '../src/ai/benchmark/sheetsReplay';
import { replayGamesFromDataset, type DatasetHeader, type DatasetTuple } from '../src/ai/benchmark/datasetReplay';
import { hideLobbyOrder } from '../src/bots/simulation/aiRead';
import { entropyBits, merlinLeak97, teamCtx97, teamTerms97, teamsWithMe97, views97, type InfoWeights97 } from '../src/ai/info/core97';
import { key, publicView93 } from '../src/ai/Round93';
import { withSeededRandom } from '../src/ai/benchmark/agreement';
import { cascadeCore97, factorView97, hasPrivateInfo97, shareOf } from '../src/ai/info/core97';
import { worldLines75 } from '../src/ai/assassin/WorldLines75';
import type { PlayerObservation, Role } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const NEED = [1, 1, 1, 2, 1];
const RED = new Set(['assassin', 'morgana', 'mordred', 'oberon']);

interface G { game: ReplayGame; strong: boolean; hb: 'A' | 'B' | '-' }

function humanGames(): G[] {
  const root = path.resolve(__dirname, '..');
  const dataset = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8')) as DatasetHeader & { games: readonly DatasetTuple[] };
  const all = replayGamesFromDataset(dataset).games.filter((g) => g.game.playerCount === 10 && !g.noteTags.some((t) => t === 'flag:badGame' || t === 'flag:incident'));
  const dated = all.map((g, gi) => ({ gi, d: g.date || '' })).filter((x) => x.d).sort((a, b) => a.d.localeCompare(b.d));
  const rank = new Map(dated.map((x, i) => [x.gi, i]));
  return all.map((d, gi) => {
    const g = d.game;
    let strong = false;
    if (d.prs) {
      const red = (i: number): boolean => campOf(g.seatRoles[i]) === 'evil';
      const bs = d.prs.filter((_, i) => !red(i));
      const rs = d.prs.filter((_, i) => red(i));
      strong = bs.length === 6 && rs.length === 4 && bs.reduce((a, c) => a + c, 0) / 6 >= 55 && rs.reduce((a, c) => a + c, 0) / 4 >= 55;
    }
    const r = rank.get(gi);
    return { game: g, strong, hb: r === undefined ? '-' : r >= Math.floor(dated.length / 2) ? 'B' : 'A' } as G;
  });
}

/** `keySpotStudy.ts --export-bot` 的一局 → ReplayGame（同 `polar96.ts`）。 */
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

function tuning(): AgentTuning {
  const t: AgentTuning = { ...DEFAULT_AGENT_TUNING };
  argv.forEach((a, i) => { if (a === '--flag') Object.assign(t, parseTuningFlag(argv[i + 1])); });
  return t;
}

const W0: InfoWeights97 = { dirty: 1, kappa: 0, alpha: 0, alphaVotes: 0, beta: 0, rho: 0, gamma: 0, tau: Number(arg('--tau') ?? '0.1') };
const r4 = (x: number): number => Math.round(x * 1e4) / 1e4;

function partFeatures(games: G[], sk: number, sn: number, out: string): void {
  const opts = bayesOptionsOf(tuning());
  const fd = fs.openSync(out, 'w');
  let n = 0;
  let skipped = 0;
  const strongOnly = argv.includes('--strong-only');
  const allLeaders = argv.includes('--all-leaders');
  // E2 的讀者視角：每一個隊長（藍、紅）都用「假設他是忠臣」的公開看法算欄位（讀的人只算得到這個）
  const readerView = argv.includes('--reader-view');
  games.forEach((d, gi) => {
    if (gi % sn !== sk || (strongOnly && !d.strong)) return;
    const g = d.game;
    for (let pi = 0; pi < g.proposals.length; pi++) {
      const p = g.proposals[pi];
      if (p.forced) continue;
      const role = g.seatRoles[p.leaderSeat - 1];
      const red = RED.has(role);
      if (red && !allLeaders) continue;
      const actual = p.teamSeats.map(seatId);
      const obs0 = hideLobbyOrder(buildReplayObservation(g, p.leaderSeat, { kind: 'team_select', proposal: pi }));
      const obs = red || readerView ? publicView93(obs0) : obs0;
      if (!actual.includes(obs.myPlayerId)) { skipped++; continue; }
      const teams = teamsWithMe97(obs, actual.length);
      const ak = key(actual);
      const idx = teams.findIndex((t) => key(t) === ak);
      if (idx < 0) continue;
      // 信念裡第 38 回合 ownView 在第一個提議時用 Math.random 抽偏移：每一個決策點用自己的種子（同 scripts/arena/acdPlay.ts），結果才不會跟著前面算過什麼走
      const seed = `${g.id}|${p.leaderSeat}|${p.round}|${p.attempt}|${red || readerView ? 'pub' : 'own'}|ic97`;
      const comp = withSeededRandom(seed, () => {
        const c0 = teamCtx97(obs, opts, actual.length, W0, { cascade: true });
        if (!c0) return null;
        const leak = role === 'merlin' ? merlinLeak97(obs, c0.views.own, teams) : null;
        const rows0 = teams.map((t, i) => {
          const x = teamTerms97(c0, t, W0);
          return [r4(x.pDirty), r4(x.eReds), x.mapClean, r4(x.cleanPub), r4(x.eig), r4(x.eigVotes), r4(x.robust), x.copy, leak ? r4(leak[i]) : 0, r4(x.cascade)];
        });
        return { c: c0, rows: rows0, fv: red ? null : factorView97(obs, c0.views) };
      });
      if (!comp) continue;
      const { c, rows, fv } = comp;
      const core = cascadeCore97(obs);
      const redIds = new Set(g.seatRoles.map((r0, i) => (RED.has(r0) ? seatId(i + 1) : '')).filter(Boolean));
      const extra = core ? { cas: 1, keep: core.every((id) => actual.includes(id)) ? 1 : 0, coreRed: core.some((id) => redIds.has(id)) ? 1 : 0 } : { cas: 0 };
      // 共同知識對不對（真相）：公開最看好的那一隊（公開乾淨機率最高）真的有沒有紅、實際選的那一隊真的有沒有紅、公開看法給真正的紅方集合多少位元
      const need = c.need;
      const dirtyT = (t: readonly string[]): number => (t.filter((id) => redIds.has(id)).length >= need ? 1 : 0);
      let fav = 0;
      rows.forEach((r0, i) => { if (r0[3] > rows[fav][3]) fav = i; });
      const tm = [...redIds].reduce((m, id) => m | c.views.pub.bitOf(id), 0);
      let pTrue = 0;
      c.views.pub.worlds.forEach((wd, j) => { if (wd === tm) pTrue += c.views.pub.wts[j]; });
      // 共同知識對紅方對不對：公開看法給真正的紅（隊長自己除外）的平均紅機率
      const mates = [...redIds].filter((id) => id !== obs.myPlayerId);
      const ckRed = mates.length ? mates.reduce((a2, id) => a2 + shareOf(c.views.pub, id), 0) / mates.length : 0;
      const ck = { favDirty: dirtyT(teams[fav]), chDirty: dirtyT(actual), ckRed: r4(ckRed), ...(red || readerView ? {} : { pubBits: r4(-Math.log2(Math.max(pTrue, 1e-12))) }) };
      // 被看穿了沒有（站長 12/03 要量的：紅方多放能力時被看穿的比例）：這一隊沒過（rej）；下一個提議的隊長是藍方時（nb）有沒有把這個隊長拿掉（nx）
      const nxt = g.proposals[pi + 1];
      const nb = nxt && !nxt.forced && !RED.has(g.seatRoles[nxt.leaderSeat - 1]) ? 1 : 0;
      const seen = { rej: p.wentOnMission ? 0 : 1, nb, ...(nb ? { nx: nxt.teamSeats.includes(p.leaderSeat) ? 0 : 1 } : {}) };
      fs.writeSync(fd, JSON.stringify({ gi, s: d.strong ? 1 : 0, hb: d.hb, role, camp: red ? 'evil' : 'good', r: p.round, a: p.attempt, y: idx, div: r4(c.views.divergence), priv: hasPrivateInfo97(obs) ? 1 : 0, ...extra, ...(fv ? { kl: r4(fv.klBits) } : {}), ...ck, ...seen, x: rows }) + '\n');
      n++;
    }
  });
  fs.closeSync(fd);
  console.error(`features: ${n} decisions, ${skipped} without the leader`);
}

const store: Record<string, [number, number]> = {};
const add = (k: string, x: number, n = 1): void => { const a = (store[k] ??= [0, 0]); a[0] += x; a[1] += n; };

function partEntropy(games: G[], sk: number, sn: number, tags: (d: G) => string[]): void {
  const opts = bayesOptionsOf(tuning());
  games.forEach((d, gi) => {
    if (gi % sn !== sk) return;
    const g = d.game;
    const tg = tags(d);
    const truth: Record<string, Role> = {};
    g.seatRoles.forEach((r, i) => { if (RED.has(r)) truth[seatId(i + 1)] = r as Role; });
    const merlinId = seatId(g.seatRoles.indexOf('merlin') + 1);
    const aSeat = g.seatRoles.indexOf('assassin') + 1;
    const points: { label: string; pt: Parameters<typeof buildReplayObservation>[2] }[] = [];
    for (let r = 1; r <= 5; r++) {
      const pi = g.proposals.findIndex((p) => p.round === r && p.attempt === 1);
      if (pi >= 0) points.push({ label: `r${r}`, pt: { kind: 'team_select', proposal: pi } });
    }
    if (aSeat > 0) points.push({ label: 'end', pt: { kind: 'assassination' } });
    for (const { label, pt } of points) {
      for (let seat = 1; seat <= 10; seat++) {
        const role = g.seatRoles[seat - 1];
        if (RED.has(role)) continue;
        let obs: PlayerObservation;
        try { obs = hideLobbyOrder(buildReplayObservation(g, seat, pt)); } catch { continue; }
        const v = withSeededRandom(`${g.id}|${seat}|${label}|ic97e`, () => views97(obs, opts));
        if (!v) continue;
        const rk = role === 'loyal' ? 'loyal' : role;
        for (const t of tg) {
          add(`H|${t}|${rk}|${label}|own`, v.hOwn);
          add(`H|${t}|${rk}|${label}|pub`, v.hPublic);
          add(`H|${t}|${rk}|${label}|div`, v.divergence);
          // 真相的對數機率（位元）：自己看法給真的紅方集合多少機率
          const tm = Object.keys(truth).reduce((m, id) => m | v.own.bitOf(id), 0);
          let pt0 = 0;
          for (let j = 0; j < v.own.worlds.length; j++) if (v.own.worlds[j] === tm) pt0 += v.own.wts[j];
          add(`H|${t}|${rk}|${label}|truthBits`, -Math.log2(Math.max(pt0, 1e-12)));
          let pp0 = 0;
          const tmp = Object.keys(truth).reduce((m, id) => m | v.pub.bitOf(id), 0);
          for (let j = 0; j < v.pub.worlds.length; j++) if (v.pub.worlds[j] === tmp) pp0 += v.pub.wts[j];
          add(`H|${t}|${rk}|${label}|truthBitsPub`, -Math.log2(Math.max(pp0, 1e-12)));
        }
      }
      // 刺客（四個紅方相認）眼中的梅林
      if (aSeat > 0) {
        let obs: PlayerObservation;
        try { obs = hideLobbyOrder(buildReplayObservation(g, aSeat, pt)); } catch { continue; }
        const wl = worldLines75({ ...obs, allEvilRoles: truth, allEvilIds: Object.keys(truth) } as PlayerObservation);
        if (wl) {
          const ps = [...wl.merlin.values()].map((x) => Math.exp(x));
          for (const t of tg) {
            add(`M|${t}|${label}|H`, entropyBits(ps));
            add(`M|${t}|${label}|pTrue`, Math.exp(wl.merlin.get(merlinId) ?? -30));
            add(`M|${t}|${label}|top`, Math.max(...ps));
            const top = [...wl.merlin.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
            add(`M|${t}|${label}|hit`, top === merlinId ? 1 : 0);
          }
        }
      }
    }
  });
}

function main(): void {
  const part = arg('--part') ?? 'entropy';
  const [sk, sn] = (arg('--shard') ?? '0/1').split('/').map(Number);
  const botPath = arg('--bot');
  let games: G[];
  let tags: (d: G) => string[];
  if (botPath) {
    const lim = Number(arg('--limit') ?? '1000');
    games = fs.readFileSync(botPath, 'utf8').split('\n').filter(Boolean).slice(0, lim).map((l) => ({ game: botGame(JSON.parse(l)), strong: false, hb: '-' } as G));
    const nm = arg('--name') ?? 'bot';
    tags = (): string[] => [nm];
  } else {
    games = humanGames();
    tags = (d: G): string[] => ['h_all', ...(d.hb !== '-' ? [`h_all${d.hb}`] : []), ...(d.strong ? ['h_strong'] : [])];
  }
  if (part === 'features') { partFeatures(games, sk, sn, arg('--out') ?? 'features.jsonl'); return; }
  partEntropy(games, sk, sn, tags);
  const out = arg('--json');
  if (out) fs.writeFileSync(out, JSON.stringify(store));
  else for (const [k, [x, n]] of Object.entries(store).sort()) console.log(`${k}\t${(x / n).toFixed(4)}\t${n}`);
}

main();
