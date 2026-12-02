/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 第 94 回合：練習局回饋 12/2（站長坐 0家 奧伯倫、其他 9 家都是同一位 AI騎士）的關鍵時刻重播。只有座位，沒有名字、沒有對話。
 *
 * 局面（匿名情境；0 = 10家）：角色 1 忠臣、2 莫德雷德、3 派西維爾、4 忠臣、5 梅林、6 忠臣、7 刺客、8 忠臣、9 莫甘娜、0 奧伯倫。
 *   第 1 局：1:168 2:279 3:340 4:460 5:158（10 票全贊成）→ 成功
 *   第 2 局：6:1568 7:1578 8:1568 9:1589 0:1580（第 5 次）→ 1 張失敗；湖 0→9 宣告藍（9 其實是紅）
 *   第 3 局：1:1568 2:2568 3:1358（0 外白）4:1458（0 外白）5:1568（第 5 次）→ 成功；湖 9→8 宣告藍
 *   第 4 局：6:14568 → 成功；刺殺 7→1 失敗
 * 沒寫票數的提議照「隊上贊成、隊外反對」補（被否決的提議，票的細節不影響後面）。第 4 局通過的那一隊補一張 0 外白。
 *
 * 每個決策點：用現在的引擎問「真的那一家」會怎麼做（同一個種子集合，數每一種答案出現幾次）。
 * 設定：`ai`（基準線）、`human`（只有真人桌讀法）、`knob`（真人桌讀法＋騎士開關、沒有殘差層）、`practice`（練習房：真人桌讀法 strongHuman ＋ 這位 AI騎士 的開關＋殘差層，同 GameServer.applyOpponentProfile）。
 *
 *   cd packages/server && USE_FORWARD_REASONING=true npx tsx scripts/practice94.ts [--seeds 20] [--config ai|practice|avg] [--flag k=v ...] [--json out.json]
 */
import * as fs from 'fs';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { ForwardAgent } from '../src/ai/forward/ForwardAgent';
import { PROFILE_OVERRIDES } from '../src/ai/humanProfile';
import { buildScenario, observationOf, seatChar, teamText, type ScenarioAsk, type ScenarioFixture } from '../src/ai/scenarios/scenarioSuite';
import { buildReplayObservation, seatId, seatOfId } from '../src/ai/benchmark/replayObservation';
import { withSeededRandom } from '../src/ai/benchmark/agreement';
import { bayesOptionsOf, bayesRedShare } from '../src/ai/belief/BayesBelief';
import { createKnightAgent } from '../src/arena/knights';
import type { PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (n: string): string | undefined => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const SEEDS = Number(arg('--seeds') ?? 20);
const CONFIG = arg('--config') ?? 'practice';
const flags: Partial<AgentTuning> = {};
argv.forEach((a, i) => { if (a === '--flag') Object.assign(flags, parseTuningFlag(argv[i + 1])); });

export const PG1202_ROLES = '792035'; // 刺 7、娜 9、德 2、奧 0、派 3、梅 5
export const PG1202 = {
  r1: ['168', '279', '340', '460', '158 2346790+', 'ooo'],
  r2: ['1568', '1578', '1568', '1589', '1580', 'ooox'],
  lake1: '0>9 o',
  r3: ['1568', '2568', '1358 0+', '1458 0+', '1568', 'oooo'],
  lake2: '9>8 o',
  r4: ['14568 0+', 'ooooo'],
};
const RED = new Set([2, 7, 9, 10]);
const KNIGHT = 'knight-ed-01';

function roleOf(seat: number): string {
  return ({ 1: 'loyal', 2: 'mordred', 3: 'percival', 4: 'loyal', 5: 'merlin', 6: 'loyal', 7: 'assassin', 8: 'loyal', 9: 'morgana', 10: 'oberon' } as Record<number, string>)[seat];
}

function tuningFor(): Partial<AgentTuning> {
  if (CONFIG === 'ai') return { ...flags };
  const prof = CONFIG === 'avg' ? PROFILE_OVERRIDES.avgHuman : PROFILE_OVERRIDES.strongHuman;
  return { ...prof, ...flags };
}

function agentFor(seat: number, first: PlayerObservation): HeuristicAgent | ForwardAgent {
  const id = seatId(seat);
  const t = tuningFor();
  if (CONFIG === 'ai' || CONFIG === 'human') {
    const base = new HeuristicAgent(id, undefined, undefined, { ...DEFAULT_AGENT_TUNING, ...t });
    const fa = new ForwardAgent(id, base);
    fa.onGameStart(first);
    return fa;
  }
  // knob = 這位 AI騎士 的開關、沒有殘差層（找哪一層造成差別用）
  const a = createKnightAgent(id, KNIGHT, roleOf(seat), RED.has(seat) ? 'evil' : 'good', t, CONFIG === 'knob' ? { residual: false } : {});
  a.onGameStart(first);
  return a;
}

interface Point { label: string; record: string[]; ask: ScenarioAsk }

function ask(p: Point): { counts: Map<string, number>; oberon?: string } {
  const fx = { id: 'pg1202', cls: 'x', title: 'x', source: 'x', roles: PG1202_ROLES, record: p.record, ask: p.ask, expect: [] } as ScenarioFixture;
  const built = buildScenario(fx);
  const obs = observationOf(built);
  const first = buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 });
  const counts = new Map<string, number>();
  for (let s = 0; s < SEEDS; s++) {
    const agent = agentFor(built.seat, first);
    const a = withSeededRandom(`pg1202|${p.label}|${s}`, () => agent.act(obs));
    const k = a.type === 'team_select' ? teamText(a.teamIds.map(seatOfId)) : a.type === 'team_vote' ? (a.vote ? '贊成' : '反對') : a.type;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let oberon: string | undefined;
  if (RED.has(built.seat) && built.seat !== 10) {
    // 紅方自己的後驗：每一家是紅的機率（隊友 = 1；其他人 = 是奧伯倫的機率）。
    const share = bayesRedShare(obs, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...tuningFor() }));
    oberon = obs.allPlayerIds.filter((id) => !obs.knownEvils.includes(id) && id !== obs.myPlayerId)
      .map((id) => `${seatChar(seatOfId(id))}:${(share.get(id) ?? 0).toFixed(2)}`).join(' ');
  }
  return { counts, oberon };
}

const R = PG1202;
const points: Point[] = [];
// 第 1 局：2、3、4 家的提議
for (const [k, seat] of [[1, '2'], [2, '3'], [3, '4'], [4, '5']] as const) points.push({ label: `R1-${seat}`, record: R.r1.slice(0, k), ask: { kind: 'team', seat } });
// 第 2 局：6、7、8、9 家的提議（成功之後）
for (const [k, seat] of [[0, '6'], [1, '7'], [2, '8'], [3, '9']] as const) points.push({ label: `R2-${seat}`, record: [...R.r1, ...R.r2.slice(0, k)], ask: { kind: 'team', seat } });
// 第 2 局：紅方 2、7、9 家對每一個提議的票
R.r2.slice(0, 4).forEach((team, k) => { for (const seat of ['2', '7', '9']) points.push({ label: `R2v${k + 1}-${seat}`, record: [...R.r1, ...R.r2.slice(0, k)], ask: { kind: 'vote', seat, team } }); });
// 第 3 局：1–4 家的提議（湖 0→9 宣告藍之後）
const pre3 = [...R.r1, ...R.r2, R.lake1];
for (const [k, seat] of [[0, '1'], [1, '2'], [2, '3'], [3, '4']] as const) points.push({ label: `R3-${seat}`, record: [...pre3, ...R.r3.slice(0, k)], ask: { kind: 'team', seat } });
R.r3.slice(0, 4).forEach((team, k) => { for (const seat of ['2', '7', '9']) points.push({ label: `R3v${k + 1}-${seat}`, record: [...pre3, ...R.r3.slice(0, k)], ask: { kind: 'vote', seat, team: team.split(' ')[0] } }); });
// 第 4 局：6 家的提議、紅方的票
const pre4 = [...pre3, ...R.r3, R.lake2];
points.push({ label: 'R4-6', record: pre4, ask: { kind: 'team', seat: '6' } });
for (const seat of ['2', '7', '9']) points.push({ label: `R4v1-${seat}`, record: pre4, ask: { kind: 'vote', seat, team: '14568' } });

const out: Record<string, { answers: Record<string, number>; oberon?: string }> = {};
for (const p of points) {
  const { counts, oberon } = ask(p);
  const answers = Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1]));
  out[p.label] = { answers, ...(oberon ? { oberon } : {}) };
  console.log(`${p.label.padEnd(9)} ${Object.entries(answers).map(([k, v]) => `${k}×${v}`).join(' ')}${oberon ? `   [P(紅) ${oberon}]` : ''}`);
}
const json = arg('--json');
if (json) fs.writeFileSync(json, JSON.stringify({ config: CONFIG, flags, seeds: SEEDS, points: out }, null, 1));
