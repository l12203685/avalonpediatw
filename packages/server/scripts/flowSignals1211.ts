/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 資訊流訊號重新量（2026-12-11；Edward 對第 2 步量法的兩點，`docs/ai/PERCIVAL_CALIBRATION.md` 文末 (a)(b)）：
 *   (a) 「剛外白完馬上被選、選過可疑者的隊長」「這不就明顯超前資訊嗎」→ 量法要檢查：
 *       - 機會：只有「有機會做」的隊長才算分母（上一筆有隊外白、之前有人洗過我）；
 *       - 時間：「選過可疑者」只能算選之前就已經可疑的人（第 2 步的 taint 用了整個第 1–2 局的標記，包含選人之後才投的白球）；
 *       - 馬上：上一筆要是同一局、被否決的提議（過了的隊出任務，隊外白的人本來就常被接著選）；
 *       - 常客局：只看那一局 10 人平均生涯場數 > 30 的局（模擬瓦的常客局；`--regular` 給局號清單，名字不進 repo）。
 *   (b) 「要以比例來看 如果一直打對立 那…根本沒任何資訊」→ 和整桌比：同一局（決策點）裡有做和沒做的人比（Mantel–Haenszel，
 *       整桌都做或都不做的局沒有資訊、自動不算）；「5 本身是忠臣 表示前面至少有一家不可能是忠臣 那打對立一定是資訊的釋放」→
 *       打對立的兩個隊長「一紅一藍」的比例，對照沒有打對立的相鄰兩個隊長。
 * 每一項報：單看（全部、只算有機會的、同一局內比）＋疊在 AI 原本的後驗上（條件 logit），以局為單位 bootstrap 95% 區間；全部局與常客局各一次。
 *
 * 2026-12-11 第 2 輪審查（Gemini #3）的修正：
 *   - taintPair 要和「同一次提議裡帶沒洗過我的人」比（交互作用）：好人隊長（尤其梅林）帶誰都比較常和那個人同一邊（一般的同邊偏好），
 *     單看「帶了洗過我的人 → 同一邊」會把一般的同邊偏好算進來。新的量法：同一次提議（層）裡，洗過我的人 帶 vs 不帶 的同一邊勝算比，
 *     減掉沒洗過我的人 帶 vs 不帶 的同一邊勝算比（兩個 MH 對數勝算比的差；以局為單位 bootstrap 這個差）。
 *     疊在後驗上的版本 taintPairX：每次提議 Σ_帶的洗過我的人 [同一邊] − (帶的洗過我的人數 ÷ 帶的沒洗過我的人數) × Σ_帶的沒洗過我的人 [同一邊]。
 *   - 確定性只用那次提議之前的資訊（「不確定」的篩選用那次提議當下的觀察，不再用第 3 局的；之前用第 3-1 局的確定性 = 看了第 1–2 局的任務結果）。
 *     ingratitude 的標記是整段紀錄算的，篩選仍用第 3-1 局（記在文件）。
 *   - 打對立：同一局所有兩兩配對（不只相鄰），疊在後驗上的版本 opposeAllC 減掉這一桌打對立的比例（整桌都打對立 = 0）。
 *
 *   cd packages/server && npx tsx scripts/flowSignals1211.ts [--boot 200] [--regular ids.json] [--limit N]
 * 輸出只有合計數字（沒有玩家名字）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_AGENT_TUNING } from '../src/ai/AgentTuning';
import { bayesOptionsOf, bayesWorlds } from '../src/ai/belief/BayesBelief';
import { buildCertainty } from '../src/ai/belief/Certainty';
import { flowMarks1210, flowRecords1210 } from '../src/ai/belief/flowRead1210';
import { buildReplayObservation } from '../src/ai/benchmark/replayObservation';
import { campOf } from '../src/ai/benchmark/sheetsReplay';
import { replayGamesFromDataset, type DatasetHeader, type DatasetTuple } from '../src/ai/benchmark/datasetReplay';
import { hideLobbyOrder } from '../src/bots/simulation/aiRead';
import { seededRandom } from '../src/ai/benchmark/agreement';
import type { PlayerObservation, VoteRecord } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const BOOT = Number(arg('--boot') ?? 200);
const LIMIT = Number(arg('--limit') ?? 0);

/** 新的特徵（每個世界一個計數）。 */
const TERMS = ['quickFix', 'taintFix', 'ingratRel', 'opposeXor', 'quickOld', 'taintOld', 'quickPair', 'taintPair', 'taintPairX', 'opposeAllC'] as const;
type Term = (typeof TERMS)[number];
const NT = TERMS.length;
const TI = (t: Term): number => TERMS.indexOf(t);

/** 單看的單位：一個隊長事件（或一對隊長）；red = 被量的那個人紅（打對立 = 兩個隊長一紅一藍）；opp = 有機會；marked = 有做。 */
interface Ev { opp: boolean; marked: boolean; red: boolean; /** 層（同一個決策點裡再分；沒有 = 整個決策點一層）。 */ s?: number }
type Kind = 'quickFix' | 'quickOld' | 'quickPair' | 'taintFix' | 'taintOld' | 'taintPair' | 'ingratitude' | 'opposeXor' | 'opposeAll' | 'pickSameT' | 'pickSameU';
const KINDS: Kind[] = ['quickFix', 'quickOld', 'quickPair', 'taintFix', 'taintOld', 'taintPair', 'ingratitude', 'opposeXor', 'opposeAll', 'pickSameT', 'pickSameU'];

interface Point { game: number; regular: boolean; wts: Float64Array; F: Float32Array; nW: number; truth: number }
interface GameEv { regular: boolean; byPoint: Record<Kind, Ev[]>[] }

const outsideWhites = (v: VoteRecord): string[] => Object.entries(v.votes ?? {}).filter(([id, yes]) => yes && id !== v.leader && !v.team.includes(id)).map(([id]) => id);

/** 一個決策點的事件與每個世界的特徵。 */
function analyse(obs: PlayerObservation, unsureAt: (k: number) => (id: string) => boolean, unsure: (id: string) => boolean, red: (id: string) => boolean): { ev: Record<Kind, Ev[]>; feats: (worlds: readonly number[], bitOf: (id: string) => number) => number[][] } {
  const me = obs.myPlayerId;
  const vh = flowRecords1210(obs);
  const all = obs.voteHistory ?? [];
  const m = flowMarks1210(obs);
  const ev: Record<Kind, Ev[]> = { quickFix: [], quickOld: [], quickPair: [], taintFix: [], taintOld: [], taintPair: [], ingratitude: [], opposeXor: [], opposeAll: [], pickSameT: [], pickSameU: [] };
  const taintX: { L: string; pt: string[]; pu: string[] }[] = [];
  const allPairs: { a: string; o: string; opposed: boolean }[] = [];
  const quickFix: string[] = [];
  const quickPairs: [string, string][] = [];
  const taintPairs: [string, string][] = [];
  const quickOld: string[] = [];
  const taintFix: { L: string; n: number }[] = [];
  const taintOld: { L: string; n: number }[] = [];
  const ingrat: { B: string; marked: boolean }[] = [];
  const oppPairs: { a: string; o: string; opposed: boolean }[] = [];
  // quick：緊接的上一筆。新版：同一局、上一筆被否決、非強制；機會 = 上一筆有可以帶的隊外白（不是我、不是這個隊長）。
  all.forEach((v, j) => {
    if (j === 0 || v.leader === me || v.round > 2 || v.attempt >= 5) return;
    const unsure = unsureAt(j);
    const prev = all[j - 1];
    if (prev.attempt >= 5) return;
    const w = outsideWhites(prev).filter((id) => id !== me && id !== v.leader);
    const took = w.some((id) => v.team.includes(id));
    if (unsure(v.leader)) ev.quickOld.push({ opp: w.length > 0, marked: took, red: red(v.leader) });
    if (took) quickOld.push(v.leader);
    if (prev.round !== v.round || prev.approved) return;
    if (unsure(v.leader) && w.length > 0) ev.quickFix.push({ opp: true, marked: took, red: red(v.leader) });
    // 成對（超前資訊＝隊長知道那個人是誰）：每一個可以帶的隊外白 W 一筆；有做 = 帶了 W；「紅」= 隊長和 W 同一邊。
    for (const x of w) if (v.team.includes(x)) quickPairs.push([v.leader, x]);
    if (unsure(v.leader)) for (const x of w) if (unsure(x)) ev.quickPair.push({ opp: true, marked: v.team.includes(x), red: red(v.leader) === red(x) });
    if (took) quickFix.push(v.leader);
  });
  // taint：新版只算這次提議之前就洗過我（對沒有我的隊投隊外白）的人；機會 = 之前有這種人（不是我、不是隊長）。
  const hostileBefore = new Set<string>();
  vh.forEach((v) => {
    const k = all.indexOf(v);
    const unsure = unsureAt(k);
    if (v.leader !== me) {
      const n = v.team.filter((id) => id !== v.leader && hostileBefore.has(id)).length;
      // 交互作用：同一次提議（層 = k）裡，洗過我的人（T）和沒洗過我的人（U）各自 帶 vs 不帶 → 和隊長同一邊。
      if (unsure(v.leader) && hostileBefore.size > 0) {
        const cands = obs.allPlayerIds.filter((id) => id !== me && id !== v.leader && unsure(id));
        for (const y of cands) (hostileBefore.has(y) ? ev.pickSameT : ev.pickSameU).push({ opp: true, marked: v.team.includes(y), red: red(v.leader) === red(y), s: k });
      }
      {
        const pt = v.team.filter((id) => id !== v.leader && id !== me && hostileBefore.has(id));
        const pu = v.team.filter((id) => id !== v.leader && id !== me && !hostileBefore.has(id));
        if (pt.length > 0 && pu.length > 0) taintX.push({ L: v.leader, pt, pu });
      }
      const cand = [...hostileBefore].filter((id) => id !== v.leader);
      if (unsure(v.leader) && cand.length > 0) ev.taintFix.push({ opp: true, marked: n > 0, red: red(v.leader) });
      for (const x of cand) if (v.team.includes(x)) taintPairs.push([v.leader, x]);
      if (unsure(v.leader)) for (const x of cand) if (unsure(x)) ev.taintPair.push({ opp: true, marked: v.team.includes(x), red: red(v.leader) === red(x) });
      if (n > 0) taintFix.push({ L: v.leader, n });
      const nOld = v.team.filter((id) => id !== v.leader && m.hostile.has(id)).length;
      if (unsure(v.leader)) ev.taintOld.push({ opp: true, marked: nOld > 0, red: red(v.leader) });
      if (nOld > 0) taintOld.push({ L: v.leader, n: nOld });
    }
    if (!v.team.includes(me)) for (const id of outsideWhites(v)) if (id !== me) hostileBefore.add(id);
  });
  // ingratitude（校正版）：機會 = 隊長 B 坐過別人 A 的隊、這次不帶 A（ingratExcl）；有做 = 校正版的標記。
  const ingrSet = new Set(m.ingratitude);
  for (const B of new Set(m.ingratExcl)) {
    if (unsure(B)) ev.ingratitude.push({ opp: true, marked: ingrSet.has(B), red: red(B) });
    ingrat.push({ B, marked: ingrSet.has(B) });
  }
  // 打對立：同一局相鄰兩筆非強制提議，兩個隊長都不是我、不同人；對立 = 兩隊完全不重疊。量「一紅一藍」。
  // 「不確定」用後面那次提議當下的確定性（那時候看得到的資訊）。
  for (let j = 1; j < vh.length; j++) {
    const a = vh[j - 1];
    const o = vh[j];
    if (a.round !== o.round || a.leader === o.leader || a.leader === me || o.leader === me) continue;
    const opposed = !a.team.some((id) => o.team.includes(id));
    const un = unsureAt(all.indexOf(o));
    if (un(a.leader) && un(o.leader)) ev.opposeXor.push({ opp: true, marked: opposed, red: red(a.leader) !== red(o.leader) });
    oppPairs.push({ a: a.leader, o: o.leader, opposed });
  }
  // 第 2 輪：同一局所有兩兩配對（不只相鄰；例如 5 家和前面的 1–4 家都打對立）。
  for (let j = 0; j < vh.length; j++) for (let i = 0; i < j; i++) {
    const a = vh[i];
    const o = vh[j];
    if (a.round !== o.round || a.leader === o.leader || a.leader === me || o.leader === me) continue;
    const opposed = !a.team.some((id) => o.team.includes(id));
    const un = unsureAt(all.indexOf(o));
    if (un(a.leader) && un(o.leader)) ev.opposeAll.push({ opp: true, marked: opposed, red: red(a.leader) !== red(o.leader) });
    allPairs.push({ a: a.leader, o: o.leader, opposed });
  }
  const feats = (worlds: readonly number[], bitOf: (id: string) => number): number[][] => {
    // ingratRel：(有做 − 這一局有機會的人裡做的比例) × [B 紅]。
    const rate = ingrat.length > 0 ? ingrat.filter((x) => x.marked).length / ingrat.length : 0;
    // opposeAllC：這一桌（這個決策點）打對立的比例。
    const oRate = allPairs.length > 0 ? allPairs.filter((x) => x.opposed).length / allPairs.length : 0;
    return worlds.map((w) => {
      const r = (id: string): boolean => (w & bitOf(id)) !== 0;
      let qf = 0; for (const L of quickFix) if (r(L)) qf++;
      let qo = 0; for (const L of quickOld) if (r(L)) qo++;
      let tf = 0; for (const x of taintFix) if (r(x.L)) tf += x.n;
      let to = 0; for (const x of taintOld) if (r(x.L)) to += x.n;
      let ir = 0; for (const x of ingrat) if (r(x.B)) ir += (x.marked ? 1 : 0) - rate;
      let ox = 0; for (const x of oppPairs) if (x.opposed && r(x.a) !== r(x.o)) ox++;
      let qp = 0; for (const [l, x] of quickPairs) if (r(l) === r(x)) qp++;
      let tp = 0; for (const [l, x] of taintPairs) if (r(l) === r(x)) tp++;
      let tx = 0;
      for (const x of taintX) {
        let st = 0; for (const id of x.pt) if (r(x.L) === r(id)) st++;
        let su = 0; for (const id of x.pu) if (r(x.L) === r(id)) su++;
        tx += st - (x.pt.length / x.pu.length) * su;
      }
      let oc = 0; for (const x of allPairs) if (r(x.a) !== r(x.o)) oc += (x.opposed ? 1 : 0) - oRate;
      return [qf, tf, ir, ox, qo, to, qp, tp, tx, oc];
    });
  };
  return { ev, feats };
}

function main(): void {
  const t0 = Date.now();
  const root = path.resolve(__dirname, '..');
  const dataset = JSON.parse(fs.readFileSync(arg('--dataset') ?? path.join(root, 'games_cache.json'), 'utf8')) as DatasetHeader & { games: readonly DatasetTuple[] };
  const regIds = new Set<string>(arg('--regular') ? (JSON.parse(fs.readFileSync(arg('--regular')!, 'utf8')) as string[]) : []);
  let all = replayGamesFromDataset(dataset).games.filter((g) => g.game.playerCount === 10 && !g.noteTags.some((t) => t === 'flag:badGame' || t === 'flag:incident'));
  if (LIMIT > 0) all = all.slice(0, LIMIT);
  const off = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, flowRead1210: 0, percivalMerlinInfo: 0 });
  const points: Point[] = [];
  const gameEv: GameEv[] = [];
  let games = 0;
  for (const d of all) {
    const g = d.game;
    const pi = g.proposals.findIndex((p) => p.round === 3 && p.attempt === 1);
    if (pi < 0) continue;
    if (g.proposals.slice(0, pi).some((p) => !p.forced && !p.votesReliable)) continue;
    const gi = games++;
    const regular = regIds.has(g.id);
    const red = (id: string): boolean => campOf(g.seatRoles[Number(id.slice(1)) - 1]) === 'evil';
    const ge: GameEv = { regular, byPoint: [] };
    for (let seat = 1; seat <= 10; seat++) {
      const role = g.seatRoles[seat - 1];
      if (role !== 'loyal' && role !== 'percival') continue;
      const obs0 = hideLobbyOrder(buildReplayObservation(g, seat, { kind: 'team_select', proposal: pi }));
      const obs: PlayerObservation = { ...obs0, seatTeam: 'good' };
      const me = obs.myPlayerId;
      const thumbs = role === 'percival' ? obs.knownWizards ?? [] : [];
      const cert = buildCertainty(obs);
      const unsure = (id: string): boolean => id !== me && !thumbs.includes(id) && !cert.isCertRed(id) && !cert.isCertGood(id);
      // 第 2 輪：每一次提議當下（那次提議之前）的確定性。
      const atCache = new Map<number, (id: string) => boolean>();
      const unsureAt = (k: number): ((id: string) => boolean) => {
        let f = atCache.get(k);
        if (!f) {
          const c = buildCertainty({ ...hideLobbyOrder(buildReplayObservation(g, seat, { kind: 'team_select', proposal: k })), seatTeam: 'good' } as PlayerObservation);
          f = (id: string): boolean => id !== me && !thumbs.includes(id) && !c.isCertRed(id) && !c.isCertGood(id);
          atCache.set(k, f);
        }
        return f;
      };
      const a = analyse(obs, unsureAt, unsure, red);
      ge.byPoint.push(a.ev);
      const p = bayesWorlds(obs, off);
      if (p.worlds.length === 0) continue;
      let truthMask = 0;
      for (const id of obs.allPlayerIds) if (id !== me && red(id)) truthMask |= p.bitOf(id);
      const truth = p.worlds.indexOf(truthMask);
      if (truth < 0 || !(p.wts[truth] > 0)) continue;
      const F0 = a.feats(p.worlds, p.bitOf);
      const nW = p.worlds.length;
      const F = new Float32Array(nW * NT);
      F0.forEach((row, w) => row.forEach((x, k) => { F[w * NT + k] = x; }));
      points.push({ game: gi, regular, wts: Float64Array.from(p.wts), F, nW, truth });
    }
    gameEv.push(ge);
  }
  const nReg = gameEv.filter((g) => g.regular).length;
  console.log(`games ${games} (regular tables ${nReg}); decision points ${points.length}; ${((Date.now() - t0) / 1000).toFixed(0)}s`);

  const rnd = seededRandom('flowSignals1211');
  const ci = (xs: number[]): [number, number] => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? [s[Math.floor(0.025 * s.length)], s[Math.min(s.length - 1, Math.floor(0.975 * s.length))]] : [NaN, NaN]; };
  const f2 = (x: number): string => (Number.isFinite(x) ? (x >= 0 ? ' ' : '') + x.toFixed(2) : '  —');

  for (const subset of ['all', 'regular'] as const) {
    const gsel = gameEv.map((g, i) => [g, i] as const).filter(([g]) => subset === 'all' || g.regular).map(([, i]) => i);
    if (gsel.length === 0) continue;
    const boots = Array.from({ length: BOOT }, () => gsel.map(() => gsel[Math.floor(rnd() * gsel.length)]));
    // MH：每一層（決策點；有 s 的再照 s 分）a=有做紅、b=有做藍、c=沒做紅、d=沒做藍。
    const mhOf = (ix: number[], k: Kind): number => {
      let num = 0; let den = 0;
      for (const gi of ix) for (const pt of gameEv[gi].byPoint) {
        const strata = new Map<number, number[]>();
        for (const e of pt[k]) { if (!e.opp) continue; const key = e.s ?? -1; const c = strata.get(key) ?? [0, 0, 0, 0]; c[(e.marked ? 0 : 2) + (e.red ? 0 : 1)]++; strata.set(key, c); }
        for (const c of strata.values()) { const n = c[0] + c[1] + c[2] + c[3]; if (n < 2) continue; num += (c[0] * c[3]) / n; den += (c[1] * c[2]) / n; }
      }
      return den > 0 && num > 0 ? Math.log(num / den) : NaN;
    };
    console.log(`\n## Marginal — ${subset} (${gsel.length} games)`);
    console.log('| term | raw: marked red% / others red%, log OR [95%] | opportunity only: n, log OR [95%] | within the same decision point (MH, table-relative): log OR [95%] |');
    console.log('|---|---|---|---|');
    for (const k of KINDS) {
      const raw = (ix: number[]): number => { const c = [0, 0, 0, 0]; for (const gi of ix) for (const pt of gameEv[gi].byPoint) for (const e of pt[k]) c[(e.marked ? 0 : 2) + (e.red ? 0 : 1)]++; return Math.log(((c[0] + 0.5) * (c[3] + 0.5)) / ((c[1] + 0.5) * (c[2] + 0.5))); };
      const opp = (ix: number[]): number => { const c = [0, 0, 0, 0]; for (const gi of ix) for (const pt of gameEv[gi].byPoint) for (const e of pt[k]) if (e.opp) c[(e.marked ? 0 : 2) + (e.red ? 0 : 1)]++; return Math.log(((c[0] + 0.5) * (c[3] + 0.5)) / ((c[1] + 0.5) * (c[2] + 0.5))); };
      // MH：每個決策點一層；層裡 a=有做紅、b=有做藍、c=沒做紅、d=沒做藍。
      const mh = (ix: number[]): number => mhOf(ix, k);
      const cnt = ((): number[] => { const c = [0, 0, 0, 0]; for (const gi of gsel) for (const pt of gameEv[gi].byPoint) for (const e of pt[k]) c[(e.marked ? 0 : 2) + (e.red ? 0 : 1)]++; return c; })();
      const nOpp = ((): number[] => { let n = 0; let mk = 0; for (const gi of gsel) for (const pt of gameEv[gi].byPoint) for (const e of pt[k]) if (e.opp) { n++; if (e.marked) mk++; } return [n, mk]; })();
      const pct = (r: number, n: number): string => (n > 0 ? `${((100 * r) / n).toFixed(1)}%` : '—');
      const [rl, rh] = ci(boots.map(raw));
      const [ol, oh] = ci(boots.map(opp));
      const [ml, mh2] = ci(boots.map(mh));
      console.log(`| ${k} | ${pct(cnt[0], cnt[0] + cnt[1])} (n ${cnt[0] + cnt[1]}) / ${pct(cnt[2], cnt[2] + cnt[3])}, ${f2(raw(gsel))} [${f2(rl)}, ${f2(rh)}] | ${nOpp[0]} (did ${nOpp[1]}), ${f2(opp(gsel))} [${f2(ol)}, ${f2(oh)}] | ${f2(mh(gsel))} [${f2(ml)}, ${f2(mh2)}] |`);
    }

    // taintPair 的交互作用：洗過我的人（帶 vs 不帶）− 沒洗過我的人（帶 vs 不帶），同一次提議一層。
    {
      const d = (ix: number[]): number => mhOf(ix, 'pickSameT') - mhOf(ix, 'pickSameU');
      const [dl, dh] = ci(boots.map(d));
      console.log(`\ntaintPair interaction (same proposal; tainted pick-vs-not minus untainted pick-vs-not, MH log OR): ${f2(d(gsel))} [${f2(dl)}, ${f2(dh)}]  (tainted ${f2(mhOf(gsel, 'pickSameT'))}, untainted ${f2(mhOf(gsel, 'pickSameU'))})`);
    }

    // 疊在 AI 原本的後驗上：條件 logit（每一項單獨、全部一起）。
    const pts = points.map((p, i) => [p, i] as const).filter(([p]) => subset === 'all' || p.regular).map(([, i]) => i);
    const byGame = new Map<number, number[]>();
    for (const i of pts) { const a = byGame.get(points[i].game) ?? []; a.push(i); byGame.set(points[i].game, a); }
    const ll = (sel: number[], ks: number[], beta: number[]): { ll: number; g: number[]; h: number[][] } => {
      const K = ks.length;
      let L = 0;
      const g = new Array<number>(K).fill(0);
      const h = Array.from({ length: K }, () => new Array<number>(K).fill(0));
      for (const pi of sel) {
        const p = points[pi];
        let Z = 0;
        const e = new Array<number>(K).fill(0);
        const e2 = new Array<number>(K * K).fill(0);
        let lt = 0;
        for (let w = 0; w < p.nW; w++) {
          let lp = 0;
          for (let a = 0; a < K; a++) lp += beta[a] * p.F[w * NT + ks[a]];
          const x = p.wts[w] * Math.exp(lp);
          if (w === p.truth) lt = lp;
          Z += x;
          for (let a = 0; a < K; a++) { const fa = p.F[w * NT + ks[a]]; if (fa === 0) continue; e[a] += x * fa; for (let b = 0; b < K; b++) e2[a * K + b] += x * fa * p.F[w * NT + ks[b]]; }
        }
        L += Math.log(p.wts[p.truth]) + lt - Math.log(Z);
        for (let a = 0; a < K; a++) { const ea = e[a] / Z; g[a] += p.F[p.truth * NT + ks[a]] - ea; for (let b = 0; b < K; b++) h[a][b] -= e2[a * K + b] / Z - ea * (e[b] / Z); }
      }
      return { ll: L, g, h };
    };
    const solve = (A: number[][], b: number[]): number[] => {
      const n = b.length;
      const M = A.map((r, i) => [...r, b[i]]);
      for (let c = 0; c < n; c++) {
        let piv = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
        [M[c], M[piv]] = [M[piv], M[c]];
        if (Math.abs(M[c][c]) < 1e-12) return new Array<number>(n).fill(0);
        for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
      }
      return M.map((r, i) => r[n] / M[i][i]);
    };
    const fit = (sel: number[], ks: number[], start?: number[], iters = 25): number[] => {
      let beta = start ? [...start] : new Array<number>(ks.length).fill(0);
      let cur = ll(sel, ks, beta);
      for (let it = 0; it < iters; it++) {
        const step = solve(cur.h.map((r, i) => r.map((x, j) => -x + (i === j ? 1e-6 * sel.length : 0))), cur.g);
        let t = 1;
        let nb = beta;
        let next = cur;
        for (let s = 0; s < 20; s++) { nb = beta.map((b, i) => b + t * Math.max(-3, Math.min(3, step[i]))); next = ll(sel, ks, nb); if (next.ll >= cur.ll - 1e-9) break; t /= 2; }
        const moved = Math.max(...nb.map((b, i) => Math.abs(b - beta[i])));
        beta = nb;
        cur = next;
        if (moved < 1e-6) break;
      }
      return beta;
    };
    const gkeys = [...byGame.keys()];
    const bootSel = Array.from({ length: BOOT }, () => gkeys.map(() => gkeys[Math.floor(rnd() * gkeys.length)]).flatMap((gi) => byGame.get(gi) ?? []));
    console.log(`\n## On top of the AI's own posterior — ${subset} (${pts.length} points; conditional logit, each term alone)`);
    console.log('| term | strength [95%] |');
    console.log('|---|---|');
    for (const t of TERMS) {
      const b0 = fit(pts, [TI(t)]);
      const bs = bootSel.map((sel) => fit(sel, [TI(t)], b0, 6)[0]);
      const [lo, hi] = ci(bs);
      console.log(`| ${t} | ${f2(b0[0])} [${f2(lo)}, ${f2(hi)}] |`);
    }
  }
  console.log(`\ndone in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

main();
