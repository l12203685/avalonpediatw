/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 第 98 回合 C（站長 12/03：AI騎士 派隊沒有用前面的內黑）：一局練習房（匿名，1家 = 真人）照公開的提議走到每一個 AI騎士 隊長那一刻，
 * 問他派什麼，以及他是忠臣時看 9、3、7 家是紅的機率（信念層，練習房讀法）。只有座位，沒有名字、沒有對話。
 *
 *   第 1 局：678（1 外白）／267／389／469／568 → oox
 *   第 2 局：1679（1 內黑）／1379（1 內黑）／1389（1 內黑）／1379（1 內黑、8 外白）／1390 → ooox；湖 0>3 說好人
 *
 * 票只記了異常票，其他人照「隊上贊成、隊外反對」補；角色不知道 → 從「失敗張數 ≤ 隊上紅方人數」「0家 是藍時 3家 是藍」的排法抽 `--roles` 種（1家 也照抽）。
 * 設定：練習房（一般真人桌讀法＋每座隨機一位 AI騎士＋殘差層），每一組開關另外疊上去（`--arm 名稱=k=v,k=v`，可以重複）。
 *
 *   cd packages/server && USE_FORWARD_REASONING=true npx tsx scripts/practice1203c.ts [--roles 20] [--seeds 5] [--arm X=neiHeiRepeat98=1 ...] [--json out.json]
 */
import * as fs from 'fs';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';
import { bayesOptionsOf, bayesRedShare } from '../src/ai/belief/BayesBelief';
import { PROFILE_OVERRIDES } from '../src/ai/humanProfile';
import { buildScenario, observationOf, teamText, type ScenarioFixture } from '../src/ai/scenarios/scenarioSuite';
import { buildReplayObservation, seatId, seatOfId } from '../src/ai/benchmark/replayObservation';
import { seededRandom, withSeededRandom } from '../src/ai/benchmark/agreement';
import { createKnightAgent, knightsForSeats, KNIGHT_MIX_ID } from '../src/arena/knights';

const argv = process.argv.slice(2);
const arg = (n: string): string | undefined => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const SEEDS = Number(arg('--seeds') ?? 5);
const ROLES = Number(arg('--roles') ?? 20);
const arms: { name: string; flags: Partial<AgentTuning> }[] = [{ name: '現行', flags: {} }];
argv.forEach((a, i) => {
  if (a !== '--arm') return;
  const [name, spec] = argv[i + 1].split(/=(.*)/s);
  const flags: Partial<AgentTuning> = {};
  for (const f of spec.split(',')) Object.assign(flags, parseTuningFlag(f));
  arms.push({ name, flags });
});

const ROLE_ORDER = ['assassin', 'morgana', 'mordred', 'oberon', 'percival', 'merlin'] as const;
const RED_ROLES = new Set(['assassin', 'morgana', 'mordred', 'oberon']);
const ch = (s: number): string => (s === 10 ? '0' : String(s));
const seatsOf = (t: string): number[] => [...t.split(' ')[0]].map((c) => (c === '0' ? 10 : Number(c)));

const RECORD = ['678 1+', '267', '389', '469', '568', 'oox', '1679 1-', '1379 1-', '1389 1-', '1379 1- 8+', '1390', 'ooox', '0>3 o'];
/** 問的時候牌譜走到第幾行（不含）、哪一家當隊長。第 2 局 6–9家 是 AI騎士（10家 是第 5 次，強制）。 */
const ASKS = [{ at: 6, seat: 6 }, { at: 7, seat: 7 }, { at: 8, seat: 8 }, { at: 9, seat: 9 }, { at: 10, seat: 10 }];
const WATCH = [9, 3, 7];

function roleCodes(n: number): string[] {
  const missions = [{ team: seatsOf('568'), fails: 1 }, { team: seatsOf('1390'), fails: 1 }];
  const all: number[][] = [];
  const seats = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  for (let mask = 0; mask < 1024; mask++) {
    const reds = seats.filter((_, i) => mask & (1 << i));
    if (reds.length !== 4) continue;
    if (missions.some((m) => m.team.filter((s) => reds.includes(s)).length < m.fails)) continue;
    if (!reds.includes(10) && reds.includes(3)) continue; // 0家 是藍 → 湖 3 說好人是真的
    all.push(reds);
  }
  const r = seededRandom('pg1203c|roles');
  const out: string[] = [];
  for (let k = 0; k < n; k++) {
    const reds = [...all[Math.floor(r() * all.length)]];
    const goods = seats.filter((s) => !reds.includes(s));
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

const codes = roleCodes(ROLES);
const out: Record<string, unknown> = { seeds: SEEDS, roles: ROLES, arms: [] as unknown[] };
for (const arm of arms) {
  console.log(`══ ${arm.name} ${JSON.stringify(arm.flags)} ══`);
  const rows: unknown[] = [];
  for (const ask of ASKS) {
    const record = RECORD.slice(0, ask.at);
    const m = new Map<string, number>();
    const c = { nBlue: 0, with9: 0, with19: 0, n: 0, all9: 0, all19: 0 };
    const p = Object.fromEntries(WATCH.map((s) => [s, [0, 0]])) as Record<number, number[]>;
    for (const code of codes) {
      const role = roleAt(code, ask.seat);
      const red = RED_ROLES.has(role);
      const tuning = { ...DEFAULT_AGENT_TUNING, ...PROFILE_OVERRIDES.avgHuman, ...arm.flags } as AgentTuning;
      const fx = { id: 'pg1203c', cls: 'x', title: 'x', source: 'x', roles: code, record, ask: { kind: 'team', seat: ch(ask.seat) }, expect: [] } as ScenarioFixture;
      const b = buildScenario(fx);
      const obs = observationOf(b);
      if (role === 'loyal') {
        const share = bayesRedShare(obs, bayesOptionsOf(tuning));
        for (const s of WATCH) if (s !== ask.seat) { p[s][0] += share.get(seatId(s)) ?? 0; p[s][1]++; }
      }
      for (let s = 0; s < SEEDS; s++) {
        const seed = `pg1203c|${ask.at}|${code}|${s}`;
        const first = buildReplayObservation(b.game, b.seat, { kind: 'team_select', proposal: 0 });
        const kid = knightsForSeats(KNIGHT_MIX_ID, 1, seededRandom(`${seed}|knight`))[0];
        const agent = createKnightAgent(seatId(ask.seat), kid, role, red ? 'evil' : 'good', { ...PROFILE_OVERRIDES.avgHuman, ...arm.flags }, {});
        agent.onGameStart(first);
        const a = withSeededRandom(seed, () => agent.act(obs));
        const team = a.type === 'team_select' ? a.teamIds.map(seatOfId).sort((x, y) => x - y) : [];
        const h9 = team.includes(9); const h19 = h9 && team.includes(1);
        c.n++; c.all9 += h9 ? 1 : 0; c.all19 += h19 ? 1 : 0;
        if (!red) { tally(m, teamText(team)); c.nBlue++; c.with9 += h9 ? 1 : 0; c.with19 += h19 ? 1 : 0; }
      }
    }
    const pr = WATCH.map((s) => (p[s][1] ? `${ch(s)}家 ${(p[s][0] / p[s][1]).toFixed(2)}` : `${ch(s)}家 —`)).join('、');
    const row = { at: ask.at, seat: ask.seat, prev: RECORD[ask.at - 1], top: show(m), ...c, p: Object.fromEntries(WATCH.map((s) => [s, p[s][1] ? p[s][0] / p[s][1] : null])) };
    rows.push(row);
    console.log(`第 2 局 ${ch(ask.seat)}家（上一行 ${RECORD[ask.at - 1]}）藍方騎士派 ${show(m)}｜帶 9 ${c.with9}／${c.nBlue}、帶 1＋9 ${c.with19}／${c.nBlue}（全部座位 ${c.all19}／${c.n}）｜忠臣看 P(紅) ${pr}`);
  }
  (out.arms as unknown[]).push({ name: arm.name, flags: arm.flags, rows });
}
const json = arg('--json');
if (json) fs.writeFileSync(json, JSON.stringify(out, null, 1));
