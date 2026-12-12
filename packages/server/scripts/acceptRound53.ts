/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 第 53 回合的驗收案例（站長 11/19 標註的兩個決策點；只用牌譜紀錄，沒有玩家名字）。座位 1..9、0，隊長照 1→0 輪；
 * 票：隊上贊成、隊外反對，除非標 X-（隊上反對）、X+（隊外贊成）。
 *
 *   Q1（第 1 局，5 家忠臣挑 1-5）：149 / 270 / 346 / 459 全部否決。
 *      站長 2026-12-11 完整忠臣反推（docs/ai/LOYAL_VIEW.md），更正後的結論：「23至少一壞 670 多壞 149 多好 8容錯」。
 *      準則（q1Pass，2026-12-11 起；2026-12-13 修訂）：min P(紅)(6, 7, 0) > max P(紅)(1, 4, 9)；2、3 是一對「至少一壞」：max(P2, P3) > max P(紅)(1, 4, 9)、
 *      P2 + P3 ≤ 1.3（約一紅）。8 在 {6,7,0} 和 {1,4,9} 中間是軟目標（q1Soft，只報不考）。
 *      2026-12-13 拿掉「min(P2, P3) ≤ max P(紅)(6, 7, 0)」：問 Edward 3 和 0 誰比較可能紅，原話「無法判斷 只是都不會列在我的選擇裡面」——
 *      3 對 0 的排序不考；要的是兩家都不在他會派的隊上。改加派隊門檻（q1PickOk）：5 家當 1-5 強制局隊長（10 人第 1 局 3 人），
 *      AI 真的派出的隊（`scenarioSuite.answerScenario`：ForwardAgent ＋ HeuristicAgent；預設與練習房設定）不含 2、3、6、7、0 任何一家（表上「Q1 派隊」欄）。
 *      舊準則（q1PassR53，2026-11-19 站長的第一版讀法「1、4、9 偏好人；3 家的 346 最可疑」）：max P(紅)(1, 4, 9) ＋ 0.02 < min P(紅)(2, 3)，而且 3 前 3 高。
 *   Q2（第 3 局，4 家派西挑 3-4，拇指 1、8）：見 `diagRound53Game.ts`。真實：梅林 1、莫甘娜 8，紅 2、6、8、0。
 *      準則：P(8 紅) > P(1 紅)（1 讀成梅林那一邊），而且 0 在 9 人裡 P(紅) 前 4 高。
 *
 *   cd packages/server && USE_FORWARD_REASONING=true npx tsx scripts/acceptRound53.ts [--grid] [--variant 名稱:開關=值,…（@human = 一般真人桌）]
 */
import type { PlayerObservation, VoteRecord, QuestRecord, LakePublicRecord } from '../src/ai/types';
import type { ScenarioFixture } from '../src/ai/scenarios/scenarioSuite';

const S = (c: string): string => `P${c === '0' ? 10 : Number(c)}`;
const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const seatOf = (id: string): string => { const n = Number(id.slice(1)); return n === 10 ? '0' : String(n); };

function prop(round: number, attempt: number, leader: string, team: string, mods = ''): VoteRecord {
  const t = team.split('').map(S);
  const votes: Record<string, boolean> = {};
  for (const id of IDS) votes[id] = t.includes(id);
  for (const m of mods.split(' ').filter(Boolean)) for (const c of m.slice(0, -1)) votes[S(c)] = m.slice(-1) === '+';
  if (attempt >= 5) for (const id of IDS) votes[id] = true;
  const yes = Object.values(votes).filter(Boolean).length;
  return { round, attempt, leader: S(leader), team: t, approved: attempt >= 5 || yes > 5, votes };
}
const quest = (round: number, team: string, fails: number): QuestRecord => ({ round, team: team.split('').map(S), result: fails > 0 ? 'fail' : 'success', failCount: fails });

function base(me: string, role: PlayerObservation['myRole'], votes: VoteRecord[], quests: QuestRecord[], lakes: LakePublicRecord[], extra: Partial<PlayerObservation> = {}): PlayerObservation {
  const round = quests.length + 1;
  return {
    myPlayerId: S(me), myRole: role, myTeam: 'good', seatTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [],
    currentRound: round, currentLeader: IDS[votes.length % 10], failCount: votes.filter((v) => v.round === round).length,
    questResults: quests.map((q) => q.result), gamePhase: 'team_select', voteHistory: votes, questHistory: quests, proposedTeam: [],
    lakeHistory: lakes, myLakeResults: [], evilCount: 4, ...extra,
  } as PlayerObservation;
}

export const Q1 = (): PlayerObservation => base('5', 'loyal', [prop(1, 1, '1', '149'), prop(1, 2, '2', '270'), prop(1, 3, '3', '346'), prop(1, 4, '4', '459')], [], []);
export const Q2 = (): PlayerObservation => base('4', 'percival', [
  prop(1, 1, '1', '149'), prop(1, 2, '2', '270'), prop(1, 3, '3', '346'), prop(1, 4, '4', '459'), prop(1, 5, '5', '250'),
  prop(2, 1, '6', '1679'), prop(2, 2, '7', '3780'), prop(2, 3, '8', '3780', '2+'), prop(2, 4, '9', '3790'), prop(2, 5, '0', '3790'),
  prop(3, 1, '1', '1347', '47-'), prop(3, 2, '2', '3478', '2+'), prop(3, 3, '3', '2347', '4-'),
], [quest(1, '250', 1), quest(2, '3790', 1)], [{ round: 2, holderId: S('0'), targetId: S('4'), declaredClaim: 'good' }], { knownWizards: [S('1'), S('8')] });

/** 2026-12-11 Edward 的忠臣反推（更正後）：23 至少一壞、670 多壞、149 多好、8 容錯。2026-12-13：3 對 0 誰比較紅不考（Edward：無法判斷）。 */
export function q1Pass(m: Map<string, number>): boolean {
  const p = (c: string): number => m.get(S(c))!;
  const good = Math.max(...[...'149'].map(p));
  const hiMin = Math.min(...[...'670'].map(p));
  return hiMin > good && Math.max(p('2'), p('3')) > good && p('2') + p('3') <= 1.3;
}
/** Q1 的派隊題（scenarioSuite 題目格式）：同一份牌譜，5 家忠臣當 1-5 強制局隊長。roles 只決定別家的身分，5 家看不到。 */
export const Q1_PICK_FIXTURE: ScenarioFixture = {
  id: 'round53-q1-pick', cls: 'loyal', title: '第 53 回合 Q1：5 家 1-5 派隊', source: 'Edward 2026-12-13',
  roles: '286041', record: ['149', '270', '346', '459'], ask: { kind: 'team', seat: '5' }, expect: [],
};
/** 2026-12-13 派隊門檻：派出的隊（座位號 1–10，10 = 0 家）3 個不同的人、不含 2、3、6、7、0（「都不會列在我的選擇裡面」），也就是只從 1、4、5、8、9 挑。 */
export function q1PickOk(team: readonly number[]): boolean {
  return team.length === 3 && new Set(team).size === 3 && team.every((s) => [1, 4, 5, 8, 9].includes(s));
}
/** 軟目標（只報）：8（沒票、容錯）在 {6,7,0} 和 {1,4,9} 中間。 */
export function q1Soft(m: Map<string, number>): boolean {
  const p = (c: string): number => m.get(S(c))!;
  return p('8') < Math.min(...[...'670'].map(p)) && p('8') > Math.max(...[...'149'].map(p));
}
/** 舊準則（第 53 回合，2026-11-19）：max(1,4,9) ＋ 0.02 < min(2,3)，而且 3 前 3 高。 */
export function q1PassR53(m: Map<string, number>): boolean {
  const p = (c: string): number => m.get(S(c))!;
  const ranked = IDS.filter((id) => id !== S('5')).sort((a, b) => m.get(b)! - m.get(a)!);
  return Math.max(p('1'), p('4'), p('9')) + 0.02 < Math.min(p('2'), p('3')) && ranked.slice(0, 3).includes(S('3'));
}
export function q2Pass(m: Map<string, number>): boolean {
  const ranked = IDS.filter((id) => id !== S('4')).sort((a, b) => m.get(b)! - m.get(a)!);
  return m.get(S('8'))! > m.get(S('1'))! && ranked.slice(0, 4).includes(S('0'));
}

async function main(): Promise<void> {
  const { DEFAULT_AGENT_TUNING } = await import('../src/ai/AgentTuning');
  const { bayesOptionsOf, bayesRedShare, bayesTeamClean } = await import('../src/ai/belief/BayesBelief');
  const { cleanScores53 } = await import('../src/ai/Round53');
  const T = { ...DEFAULT_AGENT_TUNING };
  const fmt = (m: Map<string, number>, me: string): string => IDS.filter((id) => id !== S(me)).map((id) => `${seatOf(id)}:${m.get(id)!.toFixed(2)}`).join(' ');
  const teamStr = (t: readonly string[]): string => t.map(seatOf).sort((a, b) => (a === '0' ? 10 : +a) - (b === '0' ? 10 : +b)).join('');
  type Opts = ReturnType<typeof bayesOptionsOf>;
  const { answerScenario, buildScenario } = await import('../src/ai/scenarios/scenarioSuite');
  const pickBuilt = buildScenario(Q1_PICK_FIXTURE);
  /** 2026-12-13 派隊門檻：有 tuning 的列才跑得了真的 agent（--grid 只有讀法選項，填 —）。 */
  const pick = (t?: typeof T): string => {
    if (!t) return '—';
    const team = answerScenario(pickBuilt, t, '').team ?? [];
    return `${team.map((s) => (s === 10 ? '0' : String(s))).join('')} ${q1PickOk(team) ? '過' : '不過'}`;
  };
  const row = (name: string, o: Opts, t?: typeof T): void => {
    const m1 = bayesRedShare(Q1(), o);
    const m2 = bayesRedShare(Q2(), o);
    const best = (obs: PlayerObservation, k: number): string => {
      const sc = cleanScores53(obs, k, 'posterior', T) ?? [];
      // posterior scores under these options
      const scored = sc.map((x) => ({ team: x.team, p: bayesTeamClean(obs, x.team, o) ?? 0 })).sort((a, b) => b.p - a.p);
      return scored.slice(0, 2).map((x) => `${teamStr(x.team)} ${x.p.toFixed(2)}`).join('、');
    };
    console.log(`| ${name} | ${fmt(m1, '5')} | ${q1Pass(m1) ? '過' : '不過'}${q1Soft(m1) ? '（8 在中間）' : ''} | ${best(Q1(), 3)} | ${pick(t)} | ${fmt(m2, '4')} | ${q2Pass(m2) ? '過' : '不過'} | ${best(Q2(), 4)} |`);
  };
  console.log('| 讀法 | Q1 P(紅)（5 家忠臣） | Q1 | Q1 最乾淨 | Q1 派隊（5 家 1-5） | Q2 P(紅)（4 家派西） | Q2 | Q2 最乾淨 |');
  console.log('|---|---|---|---|---|---|---|---|');
  const d = bayesOptionsOf(T);
  row('預設', d, T);
  for (const v of [1, 3, 5, 7, 9, 11]) { const t = { ...T, viewpoint53: v }; row(`viewpoint53=${v}`, bayesOptionsOf(t), t); }
  // 第 53b 回合：整項的次方
  for (const v of [1, 3]) for (const pw of [0.25, 0.5, 0.75]) { const t = { ...T, viewpoint53: v, viewpointPow53: pw }; row(`viewpoint53=${v} viewpointPow53=${pw}`, bayesOptionsOf(t), t); }
  // 第 63 回合：`--variant 名稱:開關=值,開關=值`（`@human` = 一般真人桌策略層 `PROFILE_OVERRIDES.avgHuman`）。
  const { parseTuningFlag } = await import('../src/ai/AgentTuning');
  const { PROFILE_OVERRIDES } = await import('../src/ai/humanProfile');
  process.argv.forEach((x, i) => {
    if (x !== '--variant') return;
    const [name, rest = ''] = process.argv[i + 1].split(':');
    const t = { ...T };
    for (const f of rest.split(',').filter(Boolean)) Object.assign(t, f === '@human' ? PROFILE_OVERRIDES.avgHuman : parseTuningFlag(f));
    row(name, bayesOptionsOf(t), t);
  });
  if (process.argv.includes('--grid')) {
    for (const sc of [0.25, 0.5, 1, 1.5, 2]) {
      row(`倍數 ${sc}`, { ...d, viewpoint53: { scale: sc, skipForced: false } });
      row(`倍數 ${sc}（取代表）`, { ...d, viewpoint53: { scale: sc, skipForced: false }, proposalTemper: 1e-9, ...(d.leadProposalTemper !== undefined ? { leadProposalTemper: 1e-9 } : {}) });
    }
  }
}
if (require.main === module) void main();
