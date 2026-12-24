/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 練習房「第 1 局的隊整隊坐在開紅的任務上」那一格（`r1Split85`，百科回報 #RNJ9B5DRC），第 3 局隊長（1 家，忠臣）派什麼隊的對照表。
 * #621 留下三種還整隊照派的局面（234＋7、234＋8、345＋6，#623）；這支腳本把同一種牌譜換過每一個第 1 局的隊、每一個第 2 局多帶的人，比三種設定：
 *   - #621 之前：`loyalFlowView=19`；
 *   - 現在：練習房的設定（`r1Split85Scope=2`），拆開的隊照絕對的乾淨票門檻；
 *   - 位元 8：`r1Split85Scope=10`，沒坐過第 1 局那一隊的隊長拿整隊當尺（`Round85.ts` `r1SplitBar85`；量過，沒有地方開）。
 *
 * 牌譜：第 1 局前 4 次提議被否決（128、234、345、456）、第 5 次強制 t 出任務全成功；第 2 局前 4 次提議（t＋另一個人）被否決、
 * 第 5 次強制 t＋x 出任務一張失敗；第 3 局 1 家當隊長。隊長是忠臣、看不到角色：同一份公開紀錄，紅藏在哪一家，派的隊都一樣
 *（每一種局面都換一組角色再跑一次核對）。所以「藏著的紅在哪裡」只拿來對答案：
 *   - A：第 1 局的隊全好、紅是多帶的 x；
 *   - B：第 1 局的隊藏一個紅（每個人機會一樣）、x 是好人；
 *   - C：第 1 局的隊藏一個紅、x 也是紅。
 * 其他的紅在剩下的人裡平均分。每一格算「派出去的隊沒有紅」的機率（只用排列組合，沒有行為假設）。
 *
 *   cd packages/server && npx tsx scripts/r1SplitTable1223.ts [--wide] [--shard i/n] [--out 檔案] [--from 檔案.json,…]
 *   --wide：第 1 局的隊換成任何三個人（1 家不在隊上 84 種 × 6、在隊上 36 種 × 7 = 756 種）；不加只跑 #621 的 17 種。--from：不重算，把分片的 .json 合成一張表。
 */
import * as fs from 'fs';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../src/ai/AgentTuning';
import { overridesForTable } from '../src/ai/humanProfile';
import { buildScenario, observationOf, type ScenarioFixture } from '../src/ai/scenarios/scenarioSuite';
import { HeuristicAgent } from '../src/ai/HeuristicAgent';
import { ForwardAgent } from '../src/ai/forward/ForwardAgent';
import { ownVoteRejects } from '../src/ai/GoodLeadConsistent';
import { buildReplayObservation } from '../src/ai/benchmark/replayObservation';
import { bayesOptionsOf, bayesTeamClean } from '../src/ai/belief/BayesBelief';
import { withSeededRandom } from '../src/ai/benchmark/agreement';
import type { PlayerObservation } from '../src/ai/types';

const argv = process.argv.slice(2);
const wide = argv.includes('--wide');
const arg = (n: string): string | undefined => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };

const SEATS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
const practice = (extra: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }), ...extra });
const READINGS = ['#621 之前', '現在', '位元 8'] as const;
type Reading = typeof READINGS[number];
const TUNING: Record<Reading, AgentTuning> = {
  '#621 之前': practice({ r1Split85Scope: 2, loyalFlowView: 19 }),
  現在: practice({ r1Split85Scope: 2 }),
  '位元 8': practice({ r1Split85Scope: 10 }),
};

const mates = (t: string): string[] => [...t].filter((s) => s !== '1');
const outside = (t: string, x: string): string[] => SEATS.filter((s) => s !== '1' && s !== x && !t.includes(s));
/** 第 2 局前 4 次被否決的提議各多帶誰：6、7、8、9、0、2、3、4、5 家照順序，跳過第 1 局的隊、x、隊長。 */
const others = (t: string, x: string): string[] => ['6', '7', '8', '9', '0', '2', '3', '4', '5'].filter((y) => !t.includes(y) && y !== x).slice(0, 4);
const record = (t: string, x: string): string[] => ['128', '234', '345', '456', t, 'ooo', ...others(t, x).map((y) => `${t}${y}`), `${t}${x}`, 'ooox'];
/** 兩組說得通的角色（刺客、莫甘娜、莫德雷德、奧伯倫、派西、梅林的座位）：紅是多帶的 x；紅藏在第 1 局的隊上、x 是派西。 */
const rolesXRed = (t: string, x: string): string => [x, ...outside(t, x).slice(0, 5)].join('');
const rolesCoreRed = (t: string, x: string): string => { const o = outside(t, x); return [mates(t)[0], o[0], o[1], o[2], x, o[3]].join(''); };

const comb = (n: number, k: number): number => { let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return k < 0 || k > n ? 0 : r; };
function cleanBy(team: string, t: string, x: string): Record<'A' | 'B' | 'C', number> {
  const core = mates(t);
  const free = outside(t, x);
  const out = free.filter((s) => team.includes(s)).length;
  const clean = (reds: number): number => comb(free.length - out, reds) / comb(free.length, reds);
  const coreClean = 1 - core.filter((s) => team.includes(s)).length / core.length;
  const withX = team.includes(x);
  return { A: withX ? 0 : clean(3), B: coreClean * clean(3), C: withX ? 0 : coreClean * clean(2) };
}

function cases(): [string, string][] {
  if (!wide) {
    return [['235', '0'], ['245', '0'], ['345', '0'], ['235', '6'], ['235', '7'], ['235', '8'], ['235', '9'], ['245', '6'], ['245', '7'], ['245', '8'], ['245', '9'],
      ['345', '7'], ['345', '8'], ['345', '9'], ['234', '7'], ['234', '8'], ['345', '6']];
  }
  const out: [string, string][] = [];
  for (let a = 0; a < 10; a++) for (let b = a + 1; b < 10; b++) for (let c = b + 1; c < 10; c++) {
    const t = `${SEATS[a]}${SEATS[b]}${SEATS[c]}`;
    for (const x of SEATS) if (x !== '1' && !t.includes(x)) out.push([t, x]);
  }
  return out;
}

type Built = ReturnType<typeof buildScenario>;
const seatOf = (obs: PlayerObservation, id: string): string => String((obs.allPlayerIds.indexOf(id) + 1) % 10);
const idsOf = (obs: PlayerObservation, team: string): string[] => [...team].map((c) => obs.allPlayerIds[(Number(c) || 10) - 1]);
const text = (seats: readonly string[]): string => SEATS.filter((s) => seats.includes(s)).join('');
const whole = (t: string, team: string): boolean => [...t].every((s) => team.includes(s));

/** 練習房真的在跑的機器人（`HeuristicAgent.act`：正式流程＋忠臣的區間判斷法＋鐵邏輯）；`flowTeam` 只跑正式流程（`ForwardAgent`）。亂數種子兩條路一樣。 */
function agents(built: Built, tuning: AgentTuning): [HeuristicAgent, ForwardAgent] {
  const me = observationOf(built).myPlayerId;
  const start = buildReplayObservation(built.game, built.seat, { kind: 'team_select', proposal: 0 });
  const live = new HeuristicAgent(me, undefined, undefined, tuning);
  const flow = new ForwardAgent(me, new HeuristicAgent(me, undefined, undefined, tuning));
  for (const a of [live, flow]) a.onGameStart({ ...start, lobbyRoles: start.lobbyRoles ? [...start.lobbyRoles].sort() : start.lobbyRoles });
  return [live, flow];
}
const liveTeam = (built: Built, tuning: AgentTuning): string => teamOf(built, tuning, 0);
const flowTeam = (built: Built, tuning: AgentTuning): string => teamOf(built, tuning, 1);
function teamOf(built: Built, tuning: AgentTuning, path: 0 | 1): string {
  const obs = observationOf(built);
  const a = withSeededRandom(`${built.game.id}|${built.seat}|team-${built.point.kind === 'team_select' ? built.point.proposal : 0}`, () => agents(built, tuning)[path].act(obs));
  return a.type === 'team_select' ? text(a.teamIds.map((id) => seatOf(obs, id))) : '';
}
/** 隊長對自己派的隊：自己的投票規則會不會投反對、兩條路實際的票是不是贊成。 */
function votesNo(built: Built, tuning: AgentTuning, team: string): boolean {
  const obs = observationOf(built);
  const ids = idsOf(obs, team);
  const vote = { ...obs, gamePhase: 'team_vote', proposedTeam: ids } as PlayerObservation;
  return ownVoteRejects(tuning, obs, ids) || agents(built, tuning).some((a) => { const v = a.act(vote); return v.type !== 'team_vote' || !v.vote; });
}

/** `no` = 位元 8 派出去的隊（兩條路）裡，隊長自己的規則或實際的票會反對的；`kept`／`best`／`got` = 整隊照派最乾淨的、拆開最乾淨的、實際派出去的（位元 8）沒有紅的機率。 */
interface Row { t: string; x: string; live: Record<Reading, string>; flow: Record<Reading, string>; no: string[]; roleDiff: Reading[]; kept: number; best: number; got: number }

function run(t: string, x: string): Row {
  const fixture = (roles: string): ScenarioFixture => ({ id: 'r1split', cls: 'r1split', title: '', source: '', roles, record: record(t, x), ask: { kind: 'team' }, expect: [] });
  const [built, other] = [buildScenario(fixture(rolesXRed(t, x))), buildScenario(fixture(rolesCoreRed(t, x)))];
  const obs = observationOf(built);
  const row: Row = { t, x, live: {} as Row['live'], flow: {} as Row['flow'], no: [], roleDiff: [], kept: 0, best: 0, got: 0 };
  for (const name of READINGS) {
    row.live[name] = liveTeam(built, TUNING[name]);
    row.flow[name] = flowTeam(built, TUNING[name]);
    if (liveTeam(other, TUNING[name]) !== row.live[name]) row.roleDiff.push(name);
  }
  row.no = [...new Set([row.live['位元 8'], row.flow['位元 8']])].filter((team) => votesNo(built, TUNING['位元 8'], team));
  const opts = bayesOptionsOf(TUNING['位元 8']);
  for (let a = 1; a < 10; a++) for (let b = a + 1; b < 10; b++) for (let c = b + 1; c < 10; c++) {
    const team = `1${SEATS[a]}${SEATS[b]}${SEATS[c]}`;
    const p = bayesTeamClean(obs, idsOf(obs, team), opts) ?? 0;
    if (whole(t, team)) row.kept = Math.max(row.kept, p); else row.best = Math.max(row.best, p);
    if (text([...team]) === row.live['位元 8']) row.got = p;
  }
  return row;
}

function report(rows: readonly Row[], label: string): string[] {
  const n = (f: (r: Row) => boolean): number => rows.filter(f).length;
  const out = [`### ${label}：${rows.length} 種`, '',
    '| 讀法 | 整隊照派 | 拆開 | 拆開但帶到 x | A：第 1 局全好、x 紅 | B：第 1 局藏一紅、x 好 | C：第 1 局藏一紅、x 也紅 | 只跑正式流程時整隊照派 | 換角色後派的隊不一樣 |',
    '|---|---|---|---|---|---|---|---|---|'];
  for (const name of READINGS) {
    const mean = (k: 'A' | 'B' | 'C'): string => `${(rows.reduce((s, r) => s + cleanBy(r.live[name], r.t, r.x)[k], 0) / rows.length * 100).toFixed(1)}%`;
    const kept = n((r) => whole(r.t, r.live[name]));
    out.push(`| ${name} | ${kept} | ${rows.length - kept} | ${n((r) => !whole(r.t, r.live[name]) && r.live[name].includes(r.x))} | ${mean('A')} | ${mean('B')} | ${mean('C')} | ${n((r) => whole(r.t, r.flow[name]))} | ${n((r) => r.roleDiff.includes(name))} |`);
  }
  out.push('', `「現在」和「位元 8」派的隊不一樣：${n((r) => r.live['現在'] !== r.live['位元 8'])} 種（只跑正式流程 ${n((r) => r.flow['現在'] !== r.flow['位元 8'])} 種）；其中「現在」本來就拆開的：${n((r) => r.live['現在'] !== r.live['位元 8'] && !whole(r.t, r.live['現在']))} 種`,
    `「位元 8」隊長自己的投票規則或實際的票反對自己派的隊：拆開的 ${n((r) => r.no.some((team) => !whole(r.t, team)))} 種、整隊照派的 ${n((r) => r.no.some((team) => whole(r.t, team)))} 種`,
    `「位元 8」拆開的 ${n((r) => !whole(r.t, r.live['位元 8']))} 種裡，派的就是拆開的隊裡最乾淨的：${n((r) => !whole(r.t, r.live['位元 8']) && r.got >= r.best - 1e-9)} 種`, '');
  return out;
}

function main(): void {
  const [shard, shards] = (arg('--shard') ?? '0/1').split('/').map(Number);
  const list = cases().filter((_, i) => i % shards === shard);
  const started = Date.now();
  const from = arg('--from');
  const rows: Row[] = from ? from.split(',').flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')) as Row[]) : list.map(([t, x], i) => {
    const row = run(t, x);
    if ((i + 1) % 10 === 0) process.stderr.write(`${i + 1}/${list.length} ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
    return row;
  });
  const lines = wide
    ? [...report(rows.filter((r) => !r.t.includes('1')), '隊長不在第 1 局的隊上'), ...report(rows.filter((r) => r.t.includes('1')), '隊長在第 1 局的隊上')]
    : report(rows, '#621 的局面');
  lines.push('| 第 1 局的隊＋多帶的人 | #621 之前 | 現在 | 位元 8 | 整隊最乾淨 | 拆開最乾淨 | 比例 |', '|---|---|---|---|---|---|---|');
  // --wide 只列「現在」還整隊照派、或兩把尺派的隊不一樣的。
  for (const r of rows.filter((x) => !wide || whole(x.t, x.live['現在']) || x.live['現在'] !== x.live['位元 8'] || x.flow['現在'] !== x.flow['位元 8'])) {
    const cell = (name: Reading): string => `${r.live[name]}${whole(r.t, r.live[name]) ? '（照派）' : ''}${r.flow[name] !== r.live[name] ? `〔正式流程 ${r.flow[name]}${whole(r.t, r.flow[name]) ? '（照派）' : ''}〕` : ''}`;
    lines.push(`| ${r.t}＋${r.x} | ${READINGS.map(cell).join(' | ')} | ${r.kept.toFixed(3)} | ${r.best.toFixed(3)} | ${(r.best / r.kept).toFixed(2)} |`);
  }
  const out = arg('--out');
  if (out) { fs.writeFileSync(out, `${lines.join('\n')}\n`); fs.writeFileSync(`${out}.json`, JSON.stringify(rows)); } else console.log(lines.join('\n'));
  process.stderr.write(`done ${((Date.now() - started) / 1000).toFixed(0)}s\n`);
}

main();
