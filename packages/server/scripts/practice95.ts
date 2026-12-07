/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 第 95 回合：練習局回饋 12/2（一位真人朋友 × 練習房的 AI騎士，兩局都在 #349、#369 上線之前打的）——在現在的 main 上重播關鍵時刻。
 * 只有座位，沒有名字、沒有對話。牌譜是照回饋重建的（伺服器的「我的練習局」存在私人試算表、加密，這個環境讀不到），不確定的地方在下面標「推定」。
 *
 * 局 A（真人 4家 梅林；5 德；梅林看得到的紅 3、6、9；派西 1 或 0 ⇒ 兩種都跑；3／6／9 誰是刺客、莫甘娜、奧伯倫不知道 ⇒ 6 種排法都跑）：
 *   第 1 局：1:178 2:269 3:358 4:147 5:458（強制）→ 1 張失敗
 *   第 2 局：6:2679 7:2679 8:1389 9:2679 0:2690（強制）→ 2 張失敗（推定的順序：站長的讀法「2679 2679 1389 2679」，1389 是 8家）
 *   湖 0→4 宣告好人
 *   第 3 局：問 1家（3-1）、2家（3-2）派什麼（3-1 的隊用引擎自己派、當成沒過，再問 2家）。
 * 局 B（真人 3家，角色不知道；回饋的記法「3+」= 3家 隊外贊成、「3-」= 3家 在隊上反對＝內黑 ⇒ 推定 3家 是梅林、看得到 0家；
 *   其他角色照「145 一張失敗、3680 一張失敗、梅林 3 派 689 沒有看得到的紅、湖 0→4 宣告好人」列出所有可能，抽 12 種）：
 *   第 1 局：1:145 2:268 3:689（3 外白）4:145 5:145（強制）→ 1 張失敗
 *   第 2 局：6:3680（3 內黑）7:3780（3 內黑）8:3680（3 內黑）9:3690（3 內黑）0:3680（強制）→ 1 張失敗；湖 0→4 宣告好人
 *   問 7、8、9 家（2-2～2-4）派什麼：還放不放 3家、是不是「放 3家＋3家 內黑過的那一隊其他人全部」（前後不一致）。
 *
 * 設定：`ai`（基準線）、`avg`（一般真人桌讀法；練習房一定有一個真人）、`knob`（＋隨機一位 AI騎士 的開關、沒有殘差層）、
 * `practice`（練習房：一般真人桌讀法＋每座隨機一位 AI騎士＋殘差層，同 GameServer.applyOpponentProfile）。
 *
 *   cd packages/server && USE_FORWARD_REASONING=true npx tsx scripts/practice95.ts [--seeds 6] [--config ai|avg|knob|practice] [--flag k=v ...] [--json out.json]
 */
import * as fs from 'fs';
import { DEFAULT_AGENT_TUNING, parseTuningFlag, type AgentTuning } from '../src/ai/AgentTuning';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { ForwardAgent } from '../src/ai/forward/ForwardAgent';
import { PROFILE_OVERRIDES } from '../src/ai/humanProfile';
import { buildScenario, observationOf, teamText, type ScenarioAsk, type ScenarioFixture } from '../src/ai/scenarios/scenarioSuite';
import { buildReplayObservation, seatId, seatOfId } from '../src/ai/benchmark/replayObservation';
import { seededRandom, withSeededRandom } from '../src/ai/benchmark/agreement';
import { bayesOptionsOf, bayesRedShare } from '../src/ai/belief/BayesBelief';
import { certaintyFor, teamGateBreach } from '../src/ai/LogicGates';
import { createKnightAgent, knightsForSeats, KNIGHT_MIX_ID } from '../src/arena/knights';
import type { PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const arg = (n: string): string | undefined => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const SEEDS = Number(arg('--seeds') ?? 6);
const CONFIG = arg('--config') ?? 'practice';
const flags: Partial<AgentTuning> = {};
argv.forEach((a, i) => { if (a === '--flag') Object.assign(flags, parseTuningFlag(argv[i + 1])); });

const ROLE_ORDER = ['assassin', 'morgana', 'mordred', 'oberon', 'percival', 'merlin'] as const;
const ch = (s: number): string => (s === 10 ? '0' : String(s));
const codeOf = (m: Record<string, number>): string => ROLE_ORDER.map((r) => ch(m[r])).join('');
const RED_ROLES = new Set(['assassin', 'morgana', 'mordred', 'oberon']);

function rolesMap(code: string): Map<number, string> {
  const out = new Map<number, string>();
  for (let s = 1; s <= 10; s++) out.set(s, 'loyal');
  [...code].forEach((c, i) => out.set(c === '0' ? 10 : Number(c), ROLE_ORDER[i]));
  return out;
}

/** 局 A 的 12 種角色（派西 1／0 × 3、6、9 的三種紅方角色排法）。 */
function gameARoles(): string[] {
  const out: string[] = [];
  const perms = [[3, 6, 9], [3, 9, 6], [6, 3, 9], [6, 9, 3], [9, 3, 6], [9, 6, 3]];
  for (const perc of [1, 10]) for (const [a, m, o] of perms) out.push(codeOf({ assassin: a, morgana: m, mordred: 5, oberon: o, percival: perc, merlin: 4 }));
  return out;
}

/** 局 B：3 = 梅林；0 是梅林看得到的紅；6、8、9 不是梅林看得到的紅（3 派 689）；145 至少一紅、3680 至少一紅（0 就夠）。 */
function gameBRoles(max: number): string[] {
  const all: string[] = [];
  const others = [1, 2, 4, 5, 6, 7, 8, 9];
  for (let mask = 0; mask < 256; mask++) {
    const extra = others.filter((_, i) => mask & (1 << i));
    if (extra.length !== 3) continue;
    const reds = [10, ...extra];
    if (![1, 4, 5].some((s) => reds.includes(s))) continue;
    // 誰是德：6、8、9 上的紅只能是德（梅林看不到）；最多一個。
    const hidden = reds.filter((s) => [6, 8, 9].includes(s));
    if (hidden.length > 1) continue;
    const mordreds = hidden.length === 1 ? hidden : reds.filter((s) => s !== 10);
    for (const d of mordreds) {
      const rest = reds.filter((s) => s !== d);
      const goods = [1, 2, 4, 5, 6, 7, 8, 9].filter((s) => !reds.includes(s));
      for (const perc of goods) {
        // 刺、娜、奧 在 rest 裡的排法：只取一種（座位順序），角色差別不影響派隊的問法太多
        all.push(codeOf({ assassin: rest[0], morgana: rest[1], mordred: d, oberon: rest[2], percival: perc, merlin: 3 }));
      }
    }
  }
  const r = seededRandom('pg1202b|roles');
  const pick: string[] = [];
  const pool = [...all];
  while (pick.length < max && pool.length) pick.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  return pick;
}

function tuningFor(): Partial<AgentTuning> {
  if (CONFIG === 'ai') return { ...flags };
  return { ...PROFILE_OVERRIDES.avgHuman, ...flags };
}

function agentFor(seat: number, role: string, first: PlayerObservation, seed: string): HeuristicAgent | ForwardAgent {
  const id = seatId(seat);
  const t = tuningFor();
  if (CONFIG === 'ai' || CONFIG === 'avg') {
    const base = new HeuristicAgent(id, undefined, undefined, { ...DEFAULT_AGENT_TUNING, ...t });
    const fa = new ForwardAgent(id, base);
    fa.onGameStart(first);
    return fa;
  }
  const kid = knightsForSeats(KNIGHT_MIX_ID, 1, seededRandom(`${seed}|knight`))[0];
  const a = createKnightAgent(id, kid, role, RED_ROLES.has(role) ? 'evil' : 'good', t, CONFIG === 'knob' ? { residual: false } : {});
  a.onGameStart(first);
  return a;
}

interface Built { obs: PlayerObservation; first: PlayerObservation; seat: number }
function build(roles: string, record: string[], ask: ScenarioAsk): Built {
  const fx = { id: 'pg1202', cls: 'x', title: 'x', source: 'x', roles, record, ask, expect: [] } as ScenarioFixture;
  const b = buildScenario(fx);
  return { obs: observationOf(b), first: buildReplayObservation(b.game, b.seat, { kind: 'team_select', proposal: 0 }), seat: b.seat };
}

function actTeam(roles: string, record: string[], seat: string, seed: string): { team: number[]; breach: string | null; obs: PlayerObservation } {
  const b = build(roles, record, { kind: 'team', seat });
  const role = rolesMap(roles).get(b.seat)!;
  const agent = agentFor(b.seat, role, b.first, seed);
  const a = withSeededRandom(seed, () => agent.act(b.obs));
  const team = a.type === 'team_select' ? a.teamIds.map(seatOfId).sort((x, y) => x - y) : [];
  let breach: string | null = null;
  if (!RED_ROLES.has(role) && team.length) breach = teamGateBreach(b.obs, certaintyFor(b.obs), team.map(seatId), b.obs.currentRound, { mustFail: true, teamDominance: true });
  return { team, breach, obs: b.obs };
}

function actVote(roles: string, record: string[], seat: string, team: string, seed: string): string {
  const b = build(roles, record, { kind: 'vote', seat, team });
  const role = rolesMap(roles).get(b.seat)!;
  const agent = agentFor(b.seat, role, b.first, seed);
  const a = withSeededRandom(seed, () => agent.act(b.obs));
  return a.type === 'team_vote' ? (a.vote ? '贊成' : '反對') : a.type;
}

const tally = (m: Map<string, number>, k: string): void => { m.set(k, (m.get(k) ?? 0) + 1); };
const show = (m: Map<string, number>, top = 6): string => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, v]) => `${k}×${v}`).join(' ');
const tt = (team: number[]): string => teamText(team);
const out: Record<string, unknown> = { config: CONFIG, flags, seeds: SEEDS };

// ───────── 局 A ─────────
const A = {
  r1: ['178', '269', '358', '147', '458', 'oox'],
  r2: ['2679', '2679', '1389', '2679', '2690', 'ooxx'],
  lake: '0>4 o',
};
{
  const rolesA = gameARoles();
  const res: Record<string, string> = {};
  const r2_7 = new Map<string, number>(); const r2_8 = new Map<string, number>(); const r2_9 = new Map<string, number>();
  const r2_7same = [0, 0]; const r2_9same = [0, 0];
  const r31 = new Map<string, number>(); const r32 = new Map<string, number>();
  const r31P = [0, 0, 0]; // [Percival 1 leads 3-1: has 4, has 9, n]
  const r32s = [0, 0, 0, 0, 0]; // [has 9, has 4, breach, n, team==1247-ish (no 3/5/6/8/9/0)]
  const v0 = new Map<string, number>();
  for (const roles of rolesA) {
    const perc = rolesMap(roles).get(1) === 'percival' ? 1 : 10;
    for (let s = 0; s < SEEDS; s++) {
      const sd = (k: string): string => `pg1202a|${roles}|${k}|${s}`;
      // 第 2 局：7、8、9 家（真的牌譜到那一刻）
      const t7 = actTeam(roles, [...A.r1, ...A.r2.slice(0, 1)], '7', sd('r27')).team; tally(r2_7, tt(t7)); r2_7same[0] += tt(t7) === '2679' ? 1 : 0; r2_7same[1]++;
      tally(r2_8, tt(actTeam(roles, [...A.r1, ...A.r2.slice(0, 2)], '8', sd('r28')).team));
      const t9 = actTeam(roles, [...A.r1, ...A.r2.slice(0, 3)], '9', sd('r29')).team; tally(r2_9, tt(t9)); r2_9same[0] += tt(t9) === '2679' ? 1 : 0; r2_9same[1]++;
      // 第 3 局：1 家（3-1），再問 2 家（3-2；3-1 用引擎自己派的隊、沒過）
      const pre3 = [...A.r1, ...A.r2, A.lake];
      const t1 = actTeam(roles, pre3, '1', sd('r31')).team;
      tally(r31, `${perc === 1 ? '派西1' : '忠臣1'}:${tt(t1)}`);
      if (perc === 1) { r31P[0] += t1.includes(4) ? 1 : 0; r31P[1] += t1.includes(9) ? 1 : 0; r31P[2]++; }
      const t2 = actTeam(roles, [...pre3, tt(t1)], '2', sd('r32'));
      tally(r32, tt(t2.team));
      r32s[0] += t2.team.includes(9) ? 1 : 0; r32s[1] += t2.team.includes(4) ? 1 : 0; r32s[2] += t2.breach ? 1 : 0; r32s[3]++;
      r32s[4] += t2.team.every((x) => ![3, 5, 6, 8, 9, 10].includes(x)) ? 1 : 0;
      // 派西是 0 時：0 對「2 家帶 9、不帶 4」的隊（2179）怎麼投
      if (perc === 10) tally(v0, actVote(roles, [...pre3, tt(t1)], '0', '1279', sd('v0')));
    }
  }
  res['2-2（7 忠臣，6 剛派 2679）'] = `${show(r2_7)}  （照抄 2679：${r2_7same[0]}／${r2_7same[1]}）`;
  res['2-3（8 忠臣）'] = show(r2_8);
  res['2-4（9 紅，6、7 都派過 2679）'] = `${show(r2_9)}  （照抄 2679：${r2_9same[0]}／${r2_9same[1]}）`;
  res['3-1（1 家）'] = show(r31, 8);
  res['3-1 派西 1：帶 4／帶 9'] = `${r31P[0]}／${r31P[2]}、${r31P[1]}／${r31P[2]}`;
  res['3-2（2 忠臣）'] = show(r32, 8);
  res['3-2：帶 9／帶 4／違反鐵邏輯閘門／只用 1、2、4、7'] = `${r32s[0]}／${r32s[3]}、${r32s[1]}／${r32s[3]}、${r32s[2]}／${r32s[3]}、${r32s[4]}／${r32s[3]}`;
  res['派西 0 對 1279（2 帶 9、沒有 4）的票'] = show(v0);
  out.A = res;
  console.log('── 局 A ──');
  for (const [k, v] of Object.entries(res)) console.log(`${k.padEnd(28)} ${v}`);
  // 2 家（忠臣）自己的後驗：3-1 之前
  const roles0 = rolesA[0];
  const b = build(roles0, [...A.r1, ...A.r2, A.lake], { kind: 'vote', seat: '2', team: '1247' });
  const share = bayesRedShare(b.obs, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...tuningFor() }));
  const pr = b.obs.allPlayerIds.filter((id) => id !== b.obs.myPlayerId).map((id) => `${ch(seatOfId(id))}:${(share.get(id) ?? 0).toFixed(2)}`).join(' ');
  console.log(`2 家（忠臣）湖之後 P(紅)：${pr}`);
  (out.A as Record<string, string>)['2 家 P(紅)'] = pr;
}

// ───────── 局 B ─────────
const B = {
  r1: ['145', '268', '689 3+', '145', '145', 'oox'],
  r2: ['3680 3-', '3780 3-', '3680 3-', '3690 3-', '3680', 'ooox'],
};
{
  const rolesB = gameBRoles(12);
  const res: Record<string, string> = {};
  for (const [k, seat] of [[1, '7'], [2, '8'], [3, '9']] as const) {
    const m = new Map<string, number>();
    let keep3 = 0; let incons = 0; let n = 0; let nBlue = 0; let keep3Blue = 0; let inconsBlue = 0;
    for (const roles of rolesB) {
      const blue = !RED_ROLES.has(rolesMap(roles).get(Number(seat))!);
      for (let s = 0; s < SEEDS; s++) {
        const { team } = actTeam(roles, [...B.r1, ...B.r2.slice(0, k)], seat, `pg1202b|${roles}|${seat}|${s}`);
        tally(m, tt(team));
        const has3 = team.includes(3);
        // 前後不一致：放了 3，同時放了 3 內黑過的某一隊（之前的 2-x）其他人全部（不算隊長自己）
        const prev = B.r2.slice(0, k).map((l) => l.split(' ')[0]).map((t) => [...t].map((c) => (c === '0' ? 10 : Number(c))));
        const inc = has3 && prev.some((t) => t.filter((x) => x !== 3 && x !== Number(seat)).every((x) => team.includes(x)));
        keep3 += has3 ? 1 : 0; incons += inc ? 1 : 0; n++;
        if (blue) { nBlue++; keep3Blue += has3 ? 1 : 0; inconsBlue += inc ? 1 : 0; }
      }
    }
    res[`2-${k + 1}（${seat} 家）`] = `${show(m)}  放 3：${keep3}／${n}（藍方隊長 ${keep3Blue}／${nBlue}）；前後不一致 ${incons}／${n}（藍方 ${inconsBlue}／${nBlue}）`;
  }
  // 讀不讀 3 的內黑：藍方座位（7 家，當它是忠臣的那幾種）在 2-1 之前／之後的 P(3 紅)、P(0 紅)
  const loyal7 = rolesB.find((r) => rolesMap(r).get(7) === 'loyal');
  if (loyal7) {
    const before = build(loyal7, [...B.r1], { kind: 'vote', seat: '7', team: '3680' }).obs;
    const after = build(loyal7, [...B.r1, B.r2[0]], { kind: 'vote', seat: '7', team: '3780' }).obs;
    const opt = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...tuningFor() });
    const f = (o: PlayerObservation): string => { const sh = bayesRedShare(o, opt); return [3, 6, 8, 10].map((x) => `${ch(x)}:${(sh.get(seatId(x)) ?? 0).toFixed(2)}`).join(' '); };
    res['7 家（忠臣）P(紅)：3680 之前 → 3 內黑之後'] = `${f(before)} → ${f(after)}`;
  }
  out.B = res;
  console.log('── 局 B ──');
  for (const [k, v] of Object.entries(res)) console.log(`${k.padEnd(28)} ${v}`);
}

const json = arg('--json');
if (json) fs.writeFileSync(json, JSON.stringify(out, null, 1));
