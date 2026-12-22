/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 練習房「第 1 局的隊整隊坐在開紅的任務上」那一格（`r1Split85`，百科回報 #RNJ9B5DRC），第 3 局隊長（1 家，忠臣）派什麼隊的對照表。
 * #621 留下三種還整隊照派的局面（234＋7、234＋8、345＋6）；這支腳本把同一種牌譜換過每一個第 1 局的隊、每一個第 2 局多帶的人，比三種讀法：
 *   - main：#621 之前的讀法（`loyalFlowView=19`）；
 *   - 現在：練習房的預設（`r1Split85Scope=2`，絕對的乾淨票門檻）；
 *   - 相對：`r1Split85Scope=10`（位元 8：隊長自己的乾淨票拿原本那一隊當尺，`Round85.ts` `r1SplitRelative85`）。
 *
 * 牌譜：第 1 局前 4 次提議被否決（128、234、345、456）、第 5 次強制 t 出任務全成功；第 2 局前 4 次提議（t＋另一個人）被否決、
 * 第 5 次強制 t＋x 出任務一張失敗；第 3 局 1 家當隊長。隊長是忠臣、看不到角色：同一份公開紀錄，紅藏在哪一家，派的隊都一樣
 *（`--roles` 換一組角色重跑，派的隊要一樣）。所以「藏著的紅在哪裡」只拿來對答案：
 *   - A：第 1 局的隊全好、紅是多帶的 x；
 *   - B：第 1 局的隊藏一個紅（三個人機會一樣）、x 是好人；
 *   - C：第 1 局的隊藏一個紅、x 也是紅。
 * 其他的紅在剩下的人裡平均分。每一格算「派出去的隊沒有紅」的機率（只用排列組合，沒有行為假設）。
 *
 *   cd packages/server && npx tsx scripts/r1SplitTable1223.ts [--wide] [--exploiter] [--roles] [--budget 秒] [--out 檔案]
 *   --wide：第 1 局的隊換成 2–0 家裡任三個（84 種）× 多帶的人（6 種）；不加只跑 #621 的 17 種。
 *   --roles：每一種局面換另一組角色（紅藏在第 1 局的隊上）再跑一次，派的隊要一樣。
 *   --budget：最多跑幾秒（--wide 的順序是固定打散的，跑不完就報已經跑的那些）。
 *   --exploiter：聯賽的 `merlin-anti-tier-blue`（`r1Split85=1`）加不加 `goodCleanVoteOnce=0.29`，派的隊有沒有差。
 */
import * as fs from 'fs';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../src/ai/AgentTuning';
import { overridesForTable } from '../src/ai/humanProfile';
import { answerScenario, buildScenario, observationOf, type ScenarioFixture } from '../src/ai/scenarios/scenarioSuite';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { ForwardAgent } from '../src/ai/forward/ForwardAgent';
import { buildReplayObservation } from '../src/ai/benchmark/replayObservation';
import { bayesOptionsOf, bayesTeamClean } from '../src/ai/belief/BayesBelief';
import { getExploiterById, resolveExploiterTuning } from '../src/ai/league/exploiterProfiles';
import { withSeededRandom } from '../src/ai/benchmark/agreement';
import type { PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const has = (n: string): boolean => argv.includes(n);
const arg = (n: string): string | undefined => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };

const SEATS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
const fx = (roles: string, record: string[]): ScenarioFixture => ({ id: 'r1split', cls: 'r1split', title: '', source: '', roles, record, ask: { kind: 'team' }, expect: [] });
const practice = (extra: Partial<AgentTuning> = {}): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }), ...extra });
const text = (team: readonly number[] | undefined): string => (team ?? []).map((n) => String(n % 10)).join('');

/** 第 2 局前 4 次被否決的提議各多帶誰：6、7、8、9、0、2、3、4、5 家照順序，跳過第 1 局的隊、x、隊長。 */
const others = (t: string, x: string): string[] => ['6', '7', '8', '9', '0', '2', '3', '4', '5'].filter((y) => !t.includes(y) && y !== x).slice(0, 4);
const record = (t: string, x: string): string[] => ['128', '234', '345', '456', t, 'ooo', ...others(t, x).map((y) => `${t}${y}`), `${t}${x}`, 'ooox'];
/** #621 的角色：5 刺客、7 莫甘娜、8 莫德雷德、0 奧伯倫、9 派西、6 梅林。 */
const FIXTURE_ROLES = '578096';
const outside = (t: string, x: string): string[] => SEATS.filter((s) => s !== '1' && s !== x && !t.includes(s));
/** 說得通的角色之一：紅是多帶的 x（刺客）；隊外五個人照順序 = 莫甘娜、莫德雷德、奧伯倫、派西、梅林；第 1 局的隊和 1 家是忠臣。 */
const rolesXRed = (t: string, x: string): string => [x, ...outside(t, x)].join('');
/** 說得通的角色之二：紅藏在第 1 局的隊（第一個人是刺客）、x 是派西；隊外前四個人 = 莫甘娜、莫德雷德、奧伯倫、梅林。 */
const rolesCoreRed = (t: string, x: string): string => { const o = outside(t, x); return [t[0], o[0], o[1], o[2], x, o[3]].join(''); };

const comb = (n: number, k: number): number => { let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return k < 0 || k > n ? 0 : r; };
/** 派出去的隊在 A／B／C 三格沒有紅的機率（其他的紅在隊長、第 1 局的隊、x 以外的五個人裡平均分）。 */
function cleanBy(team: string, t: string, x: string): { A: number; B: number; C: number } {
  const core = [...team].filter((s) => t.includes(s)).length;
  const withX = team.includes(x);
  const out = [...team].filter((s) => s !== '1' && s !== x && !t.includes(s)).length;
  const free = (reds: number): number => comb(5 - out, reds) / comb(5, reds);
  return { A: withX ? 0 : free(3), B: (1 - core / 3) * free(3), C: withX ? 0 : (1 - core / 3) * free(2) };
}

/** teams = 練習房真的在跑的機器人派的隊；flow = 只跑正式流程（`answerScenario`，`PracticeR1Split1218.test.ts` 對的那一個）。 */
interface Row { t: string; x: string; teams: Record<string, string>; flow: Record<string, string>; kept: number; best: number }
const TUNINGS: [string, AgentTuning][] = [
  ['main', practice({ r1Split85Scope: 2, loyalFlowView: 19 })],
  ['現在', practice({ r1Split85Scope: 2 })],
  ['相對', practice({ r1Split85Scope: 10 })],
];

function cases(): [string, string][] {
  if (!has('--wide')) {
    return [['235', '0'], ['245', '0'], ['345', '0'], ['235', '6'], ['235', '7'], ['235', '8'], ['235', '9'], ['245', '6'], ['245', '7'], ['245', '8'], ['245', '9'],
      ['345', '7'], ['345', '8'], ['345', '9'], ['234', '7'], ['234', '8'], ['345', '6']];
  }
  const out: [string, string][] = [];
  const pool = SEATS.filter((s) => s !== '1');
  for (let a = 0; a < pool.length; a++) for (let b = a + 1; b < pool.length; b++) for (let c = b + 1; c < pool.length; c++) {
    const t = `${pool[a]}${pool[b]}${pool[c]}`;
    for (const x of pool) if (!t.includes(x)) out.push([t, x]);
  }
  // 固定打散（跑不完時不會只跑到前面幾個第 1 局的隊）。
  let h = 20261223;
  const key = new Map(out.map((c) => { h = (Math.imul(h, 1103515245) + 12345) >>> 0; return [c, h] as const; }));
  return out.sort((a, b) => key.get(a)! - key.get(b)!);
}

type Built = ReturnType<typeof buildScenario>;
const hideLobby = (o: PlayerObservation): PlayerObservation => ({ ...o, lobbyRoles: o.lobbyRoles ? [...o.lobbyRoles].sort() : o.lobbyRoles });
/** 練習房真的在跑的機器人（`HeuristicAgent.act`：正式流程＋忠臣的區間判斷法＋鐵邏輯）。情境題庫的 `answerScenario` 只跑正式流程（`ForwardAgent`）。 */
function liveAgent(built: Built, tuning: AgentTuning): HeuristicAgent {
  const obs = observationOf(built);
  const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning);
  agent.onGameStart(hideLobby(buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 })));
  return agent;
}
function liveTeam(built: Built, tuning: AgentTuning): string {
  const obs = observationOf(built);
  // 亂數種子和 `answerScenario` 一樣（同一題兩條路徑只差後面那幾層）。
  const a = withSeededRandom(`${built.game.id}|${built.seat}|team-${built.point.kind === 'team_select' ? built.point.proposal : 0}`, () => liveAgent(built, tuning).act(obs));
  return a.type === 'team_select' ? a.teamIds.map((id) => obs.allPlayerIds.indexOf(id) + 1).sort((x, y) => x - y).map((n) => String(n % 10)).join('') : '';
}
/** 隊長（1 家）對自己派的隊實際會投的票（同一份局面，只換成投票階段）：正式流程和練習房真的在跑的機器人都要贊成。 */
function ownVote(built: Built, tuning: AgentTuning, team: string): boolean {
  const obs = observationOf(built);
  const vote = { ...obs, gamePhase: 'team_vote', proposedTeam: [...team].map((c) => obs.allPlayerIds[(Number(c) || 10) - 1]) } as PlayerObservation;
  const agent = new ForwardAgent(obs.myPlayerId, new HeuristicAgent(obs.myPlayerId, undefined, undefined, tuning));
  agent.onGameStart(hideLobby(buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 })));
  const a = agent.act(vote);
  const b = liveAgent(built, tuning).act(vote);
  return a.type === 'team_vote' && a.vote && b.type === 'team_vote' && b.vote;
}

function main(): void {
  const list = cases();
  const rows: Row[] = [];
  const lines: string[] = [];
  let voteNo = 0;
  let roleDiff = 0;
  const exploiterDiff: string[] = [];
  const started = Date.now();
  const e0 = has('--exploiter') ? resolveExploiterTuning(getExploiterById('merlin-anti-tier-blue')!, 'loyal', 'good') : null;
  const budget = Number(arg('--budget') ?? 0) * 1000;
  list.forEach(([t, x], i) => {
    if (budget > 0 && Date.now() - started > budget) return;
    const roles = has('--wide') ? rolesXRed(t, x) : FIXTURE_ROLES;
    const built = buildScenario(fx(roles, record(t, x)));
    const obs = observationOf(built);
    const ids = (team: string): string[] => [...team].map((c) => obs.allPlayerIds[(Number(c) || 10) - 1]);
    const teams: Record<string, string> = {};
    const flow: Record<string, string> = {};
    for (const [name, tuning] of TUNINGS) { teams[name] = liveTeam(built, tuning); flow[name] = text(answerScenario(built, tuning, '').team); }
    const now = TUNINGS[1][1];
    const opts = bayesOptionsOf(now);
    const kept = bayesTeamClean(obs, ids(`1${t}`), opts) ?? 0;
    const best = Math.max(...SEATS.filter((s) => s !== '1').flatMap((a, ai, arr) => arr.slice(ai + 1).flatMap((b, bi, rest) => rest.slice(bi + 1).map((c) => `1${a}${b}${c}`)))
      .filter((team) => ![...t].every((s) => team.includes(s))).map((team) => bayesTeamClean(obs, ids(team), opts) ?? 0));
    rows.push({ t, x, teams, flow, kept, best });
    // 相對的尺派出去的隊，隊長自己實際的票要是贊成。
    if (!ownVote(built, TUNINGS[2][1], teams['相對'])) { voteNo++; lines.push(`!! ${t}+${x}: 隊長對自己派的 ${teams['相對']} 投反對`); }
    if (has('--roles')) {
      const other = buildScenario(fx(rolesCoreRed(t, x), record(t, x)));
      for (const [name, tuning] of TUNINGS) if (liveTeam(other, tuning) !== teams[name]) { roleDiff++; lines.push(`!! ${t}+${x} ${name}: 換角色後派的隊不一樣`); }
    }
    if (e0) {
      const a = liveTeam(built, e0);
      const b = liveTeam(built, { ...e0, goodCleanVoteOnce: 0.29 });
      if (a !== b) exploiterDiff.push(`${t}+${x}: ${a} → ${b}`);
    }
    if ((i + 1) % 10 === 0) process.stderr.write(`${i + 1}/${list.length} ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
  });

  const whole = (t: string, team: string): boolean => [...t].every((s) => team.includes(s));
  lines.push(`局面 ${rows.length} 種（${has('--wide') ? `第 1 局的隊 84 種 × 多帶的人 6 種 = ${list.length} 種${rows.length < list.length ? '，時間內跑完的部分' : ''}` : '#621 的 17 種'}）`);
  lines.push('');
  lines.push('| 讀法 | 整隊照派 | 拆開 | 拆開的隊帶到 x | A：第 1 局全好、x 紅 | B：第 1 局藏一紅、x 好 | C：第 1 局藏一紅、x 也紅 | 只跑正式流程時整隊照派 |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const [name] of TUNINGS) {
    const k = rows.filter((r) => whole(r.t, r.teams[name])).length;
    const kf = rows.filter((r) => whole(r.t, r.flow[name])).length;
    const withX = rows.filter((r) => !whole(r.t, r.teams[name]) && r.teams[name].includes(r.x)).length;
    const mean = (f: (c: { A: number; B: number; C: number }) => number): string => (rows.reduce((s, r) => s + f(cleanBy(r.teams[name], r.t, r.x)), 0) / rows.length * 100).toFixed(1);
    lines.push(`| ${name} | ${k} | ${rows.length - k} | ${withX} | ${mean((c) => c.A)}% | ${mean((c) => c.B)}% | ${mean((c) => c.C)}% | ${kf} |`);
  }
  lines.push('');
  const flips = rows.filter((r) => r.teams['現在'] !== r.teams['相對']);
  lines.push(`「現在」和「相對」派的隊不一樣：${flips.length} 種；其中「現在」整隊照派、「相對」拆開：${flips.filter((r) => whole(r.t, r.teams['現在']) && !whole(r.t, r.teams['相對'])).length} 種`);
  lines.push(`「相對」還整隊照派：${rows.filter((r) => whole(r.t, r.teams['相對'])).length} 種；隊長對自己派的隊投反對：${voteNo} 種${has('--roles') ? `；換角色後派的隊不一樣：${roleDiff} 種` : ''}`);
  if (e0) lines.push(`聯賽 merlin-anti-tier-blue（r1Split85=1）加 goodCleanVoteOnce=0.29 派的隊不一樣：${exploiterDiff.length} 種${exploiterDiff.length ? `（${exploiterDiff.slice(0, 12).join('；')}）` : ''}`);
  lines.push('');
  lines.push('| 第 1 局的隊＋多帶的人 | main | 現在 | 相對 | 原本那一隊乾淨 | 拆開的隊最乾淨 | 比例 |');
  lines.push('|---|---|---|---|---|---|---|');
  const shown = has('--wide') ? rows.filter((r) => whole(r.t, r.teams['現在']) || whole(r.t, r.teams['相對']) || whole(r.t, r.flow['現在']) || r.teams['main'] !== r.teams['相對']) : rows;
  for (const r of shown) {
    const mark = (name: string): string => `${r.teams[name]}${whole(r.t, r.teams[name]) ? '（照派）' : ''}${r.flow[name] !== r.teams[name] ? `〔正式流程 ${r.flow[name]}${whole(r.t, r.flow[name]) ? '（照派）' : ''}〕` : ''}`;
    lines.push(`| ${r.t}＋${r.x} | ${mark('main')} | ${mark('現在')} | ${mark('相對')} | ${r.kept.toFixed(3)} | ${r.best.toFixed(3)} | ${(r.best / r.kept).toFixed(2)} |`);
  }
  if (has('--wide')) lines.push(`（只列三種讀法不全一樣、或還整隊照派的 ${shown.length} 種）`);
  const out = arg('--out');
  if (out) fs.writeFileSync(out, `${lines.join('\n')}\n`);
  else console.log(lines.join('\n'));
  process.stderr.write(`done ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
}

main();
