/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 12/03 練習房回饋（一位真人和練習房的 AI騎士 打的 4 局，#369 之後）：「2家、4家 除了照派前一家以外不會派別的」「同一隊一直被派」。
 * 只有座位，沒有名字、沒有對話。牌譜只有公開的提議和任務牌；票沒有記 → 照「隊上贊成、隊外反對」補；角色不知道 →
 * 每局從「失敗張數 ≤ 隊上紅方人數」的角色排法裡抽 `--roles` 種。真人坐 3家 或 4家（推定：局 1、局 4 坐 3家，局 2、局 3 坐 4家），
 * 只問一定是 AI騎士 的座位、只問非強制（第 1–4 次）的提議。
 *
 * 每一個決策點：練習房（一般真人桌讀法＋每座隨機一位 AI騎士＋殘差層，同 `GameServer.applyOpponentProfile`）在那一家會派什麼；
 * 「完全照派」= 上一隊 − 上一個隊長 ＋ 自己（站長 12/02 #303 的定義）；「照抄」= 和同一局前面某一次提議完全一樣。
 *
 *   cd packages/server && USE_FORWARD_REASONING=true npx tsx scripts/practiceCopy1203.ts [--roles 12] [--seeds 5] [--flag k=v ...] [--json out.json]
 *   （開關關著＝改之前：--flag knightCopyAny95=0 --flag knightExactCopy95=0）
 */
import * as fs from 'fs';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';
import { bayesOptionsOf, bayesRedShare, missionProbPublic } from '../src/ai/belief/BayesBelief';
import { PROFILE_OVERRIDES } from '../src/ai/humanProfile';
import { buildScenario, observationOf, teamText, type ScenarioFixture } from '../src/ai/scenarios/scenarioSuite';
import { buildReplayObservation, seatId, seatOfId } from '../src/ai/benchmark/replayObservation';
import { seededRandom, withSeededRandom } from '../src/ai/benchmark/agreement';
import { createKnightAgent, knightsForSeats, KNIGHT_MIX_ID } from '../src/arena/knights';

const argv = process.argv.slice(2);
const arg = (n: string): string | undefined => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const SEEDS = Number(arg('--seeds') ?? 5);
const ROLES = Number(arg('--roles') ?? 12);
const flags: Partial<AgentTuning> = {};
argv.forEach((a, i) => { if (a === '--flag') Object.assign(flags, parseTuningFlag(argv[i + 1])); });

const ROLE_ORDER = ['assassin', 'morgana', 'mordred', 'oberon', 'percival', 'merlin'] as const;
const RED_ROLES = new Set(['assassin', 'morgana', 'mordred', 'oberon']);
const ch = (s: number): string => (s === 10 ? '0' : String(s));
const seatsOf = (t: string): number[] => [...t].map((c) => (c === '0' ? 10 : Number(c)));
const key = (t: readonly number[]): string => [...t].sort((a, b) => a - b).join(',');

interface Game { id: string; human: number; record: string[]; asks: { at: number; seat: number; actual: string }[] }
/** 每一行一個提議（照順序，第 1 局 1家 起）；`oox` 這種 = 那一局的任務牌；`0>3 o` = 湖。`at` = 問的時候牌譜走到第幾行（不含）。 */
const GAMES: Game[] = [
  { id: '局 1', human: 3, record: ['178', '278', '369', '469', '569', 'oox', '3670', '1780', '1780', '3790', '1780', 'ooox', '0>3 o'],
    asks: [{ at: 1, seat: 2, actual: '278' }, { at: 3, seat: 4, actual: '469' }, { at: 8, seat: 8, actual: '1780' }] },
  { id: '局 2', human: 4, record: ['168', '268', '359', '459', '459', 'ooo', '4569', '4579', '4589', '3459', '4590', 'oooo'],
    asks: [{ at: 1, seat: 2, actual: '268' }, { at: 7, seat: 7, actual: '4579' }, { at: 8, seat: 8, actual: '4589' }] },
  { id: '局 3', human: 4, record: ['168', '268', '137', '457', '457', 'ooo', '4567', '3457', '4578', '4579', '4570', 'oooo'],
    asks: [{ at: 1, seat: 2, actual: '268' }, { at: 8, seat: 8, actual: '4578' }, { at: 9, seat: 9, actual: '4579' }] },
  { id: '局 4', human: 3, record: ['178', '278', '369', '359', '359', 'oox', '3680', '2780', '2680', '2690', '2680', 'oxxx', '0>5 o'],
    asks: [{ at: 1, seat: 2, actual: '278' }, { at: 8, seat: 8, actual: '2680' }, { at: 9, seat: 9, actual: '2690' }] },
];

/** 失敗張數 ≤ 隊上紅方人數的角色排法（四紅＋派西＋梅林），照種子抽 n 種。 */
function rolesFor(g: Game, n: number): string[] {
  const missions: { team: number[]; fails: number }[] = [];
  let last = '';
  for (const line of g.record) {
    if (/^[ox]+$/.test(line)) missions.push({ team: seatsOf(last), fails: [...line].filter((c) => c === 'x').length });
    else if (!line.includes('>')) last = line;
  }
  const all: string[] = [];
  const seats = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  for (let mask = 0; mask < 1024; mask++) {
    const reds = seats.filter((_, i) => mask & (1 << i));
    if (reds.length !== 4) continue;
    if (missions.some((m) => m.team.filter((s) => reds.includes(s)).length < m.fails)) continue;
    const goods = seats.filter((s) => !reds.includes(s));
    all.push(reds.map(ch).join('') + goods.map(ch).join(''));
  }
  const r = seededRandom(`pc1203|${g.id}|roles`);
  const out: string[] = [];
  for (let k = 0; k < n; k++) {
    const pick = all[Math.floor(r() * all.length)];
    const reds = seatsOf(pick.slice(0, 4));
    const goods = seatsOf(pick.slice(4));
    // 紅方四個角色的排法、派西、梅林：再照種子抽
    for (let j = reds.length - 1; j > 0; j--) { const x = Math.floor(r() * (j + 1)); [reds[j], reds[x]] = [reds[x], reds[j]]; }
    for (let j = goods.length - 1; j > 0; j--) { const x = Math.floor(r() * (j + 1)); [goods[j], goods[x]] = [goods[x], goods[j]]; }
    out.push([...reds, goods[0], goods[1]].map(ch).join(''));
  }
  return out;
}

function roleAt(code: string, seat: number): string {
  const i = [...code].findIndex((c) => (c === '0' ? 10 : Number(c)) === seat);
  return i >= 0 ? ROLE_ORDER[i] : 'loyal';
}

const tally = (m: Map<string, number>, k: string): void => { m.set(k, (m.get(k) ?? 0) + 1); };
const show = (m: Map<string, number>, top = 4): string => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, v]) => `${k}×${v}`).join(' ');

const out: Record<string, unknown> = { flags, seeds: SEEDS, roles: ROLES, games: [] as unknown[] };
for (const g of GAMES) {
  const codes = rolesFor(g, ROLES);
  console.log(`── ${g.id}（真人推定 ${g.human}家）──`);
  for (const ask of g.asks) {
    const record = g.record.slice(0, ask.at);
    // 同一局前面的提議（這一局還沒出任務的那幾行）
    let start = 0;
    record.forEach((l, i) => { if (/^[ox]+$/.test(l) || l.includes('>')) start = i + 1; });
    const earlier = record.slice(start).map(seatsOf);
    const prev = earlier[earlier.length - 1];
    const prevLeader = ((): number => { let n = 0; for (let i = 0; i < start; i++) if (!/^[ox]+$/.test(record[i]) && !record[i].includes('>')) n++; return ((n + earlier.length - 1) % 10) + 1; })();
    const exactOf = (t: number[]): boolean => !!prev && !prev.includes(ask.seat) && prev.includes(prevLeader) && key(t) === key([...prev.filter((s) => s !== prevLeader), ask.seat]);
    const anyOf = (t: number[]): boolean => earlier.some((e) => key(e) === key(t));
    const m = new Map<string, number>();
    const c = { n: 0, exact: 0, any: 0, actual: 0, nBlue: 0, exactBlue: 0, anyBlue: 0, nRed: 0, exactRed: 0, anyRed: 0 };
    for (const code of codes) {
      const role = roleAt(code, ask.seat);
      const red = RED_ROLES.has(role);
      for (let s = 0; s < SEEDS; s++) {
        const seed = `pc1203|${g.id}|${ask.at}|${code}|${s}`;
        const fx = { id: 'pc1203', cls: 'x', title: 'x', source: 'x', roles: code, record, ask: { kind: 'team', seat: ch(ask.seat) }, expect: [] } as ScenarioFixture;
        const b = buildScenario(fx);
        const obs = observationOf(b);
        const first = buildReplayObservation(b.game, b.seat, { kind: 'team_select', proposal: 0 });
        const kid = knightsForSeats(KNIGHT_MIX_ID, 1, seededRandom(`${seed}|knight`))[0];
        const agent = createKnightAgent(seatId(ask.seat), kid, role, red ? 'evil' : 'good', { ...PROFILE_OVERRIDES.avgHuman, ...flags }, {});
        agent.onGameStart(first);
        const a = withSeededRandom(seed, () => agent.act(obs));
        const team = a.type === 'team_select' ? a.teamIds.map(seatOfId).sort((x, y) => x - y) : [];
        tally(m, teamText(team));
        const ex = exactOf(team); const an = anyOf(team);
        c.n++; c.exact += ex ? 1 : 0; c.any += an ? 1 : 0; c.actual += key(team) === key(seatsOf(ask.actual)) ? 1 : 0;
        if (red) { c.nRed++; c.exactRed += ex ? 1 : 0; c.anyRed += an ? 1 : 0; } else { c.nBlue++; c.exactBlue += ex ? 1 : 0; c.anyBlue += an ? 1 : 0; }
      }
    }
    const isExactActual = exactOf(seatsOf(ask.actual));
    const label = `${ch(ask.seat)}家（實際 ${ask.actual}${isExactActual ? '，完全照派' : anyOf(seatsOf(ask.actual)) ? '，照抄前面的隊' : ''}）`;
    const row = { game: g.id, seat: ask.seat, actual: ask.actual, actualExact: isExactActual, top: show(m), ...c };
    (out.games as unknown[]).push(row);
    console.log(`${label.padEnd(26)} 派 ${show(m)}  ｜ 和實際一樣 ${c.actual}／${c.n}；完全照派 ${c.exact}／${c.n}（藍 ${c.exactBlue}／${c.nBlue}、紅 ${c.exactRed}／${c.nRed}）；照抄前面的隊 ${c.any}／${c.n}`);
  }
}
const json = arg('--json');
if (json) fs.writeFileSync(json, JSON.stringify(out, null, 1));

// ───────── 第 1 局成功之後，信念怎麼看第 1 局的隊員（回饋：「紅方第 1 局躲起來，之後就一直被信任」） ─────────
// 局 2、局 3 第 1 局都是 3 張成功。從不在第 1 局隊上的忠臣看：第 1 局隊員、其他人的 P(紅)（練習房的讀法），
// 分「那個隊員真的是紅」「真的是好人」；另列信念用的任務格子 P(0 張失敗 | 第 1 局, 隊上 1 紅／2 紅)。
{
  const opt = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...PROFILE_OVERRIDES.avgHuman, ...flags });
  const belief: Record<string, string> = {};
  for (const g of GAMES.filter((x) => x.id === '局 2' || x.id === '局 3')) {
    const r1 = seatsOf(g.record[4]);
    const upto = g.record.slice(0, 6);
    const acc = { memRed: [0, 0], memGood: [0, 0], other: [0, 0] };
    const codes = rolesFor(g, 400);
    for (const code of codes) {
      const viewer = [6, 7, 8, 9, 10, 1, 2, 3].find((s) => !r1.includes(s) && roleAt(code, s) === 'loyal');
      if (!viewer) continue;
      const fx = { id: 'pc1203b', cls: 'x', title: 'x', source: 'x', roles: code, record: upto, ask: { kind: 'vote', seat: ch(viewer), team: g.record[6] }, expect: [] } as ScenarioFixture;
      const obs = observationOf(buildScenario(fx));
      const share = bayesRedShare(obs, opt);
      for (let s = 1; s <= 10; s++) {
        if (s === viewer) continue;
        const p = share.get(seatId(s)) ?? 0;
        const bucket = r1.includes(s) ? (RED_ROLES.has(roleAt(code, s)) ? acc.memRed : acc.memGood) : acc.other;
        bucket[0] += p; bucket[1]++;
      }
    }
    const avg = (b: number[]): string => (b[1] ? (b[0] / b[1]).toFixed(2) : '—');
    belief[`${g.id} 第 1 局 ${g.record[4]} 成功之後（忠臣看）`] = `第 1 局隊員其實是紅 ${avg(acc.memRed)}（${acc.memRed[1]}）、其實是好人 ${avg(acc.memGood)}（${acc.memGood[1]}）、其他人 ${avg(acc.other)}（${acc.other[1]}）`;
  }
  belief['信念的任務格子 P(0 張失敗 | 第 1 局)'] = `隊上 1 紅 ${missionProbPublic(1, 1, 0).toFixed(3)}、2 紅 ${missionProbPublic(1, 2, 0).toFixed(3)}；第 2 局 1 紅 ${missionProbPublic(2, 1, 0).toFixed(3)}`;
  out.belief = belief;
  console.log('── 第 1 局成功之後的信念 ──');
  for (const [k, v] of Object.entries(belief)) console.log(`${k}  ${v}`);
}
