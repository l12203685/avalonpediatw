/**
 * 派隊送出前坐到外面再看一次（`selfCheck`，SelfCheck.ts；#678）：只在差不多穩的隊裡換。
 * 局面是百科影片、真人牌譜的例子（只有座位；0 = 10 號位），走騎士在房間裡的整條路徑，三張桌都跑。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { bayesOptionsOf, bayesRedShare, bayesWorlds } from './belief/BayesBelief';
import { withSeededRandom } from './benchmark/agreement';
import { buildReplayObservation, seatId, seatOfId } from './benchmark/replayObservation';
import { explainSnapshot, replayRule } from './explain';
import { plainSeats, plainSelfCheck } from './explainPlain';
import { HeuristicAgent } from './HeuristicAgent';
import { isGoodReuseExact } from './GoodReuseExact';
import { enforceIronRules } from './IronGate';
import { intervalOverallClean, loyalIntervalApplies, loyalIntervalLeaves, loyalIntervalPick, loyalIntervalSwap, loyalIntervalTeam, teamsWithMe } from './LoyalInterval';
import { percivalFlowLeadRoute, percivalFlowLeadTeam, percivalFlowPick } from './PercivalFlowLead';
import { R4_MATCH_POINT_EPS } from './GoodRound5';
import { safeChance } from './R4MatchPoint';
import { answerScenario, observationOf } from './scenarios/scenarioSuite';
import { digits, ids, NAMES, ON_TEAM, randomSpot, renamed, renameId, rng, spot, TABLES, type BuiltScenario } from './scenarios/testSpots';
import { nearlyEqual, nearRatio, publicClean, recordView, relationTo, seatReasons, selfCheckSwap, selfCheckTeam, type SelfCheckKey, type SelfCheckSwap } from './SelfCheck';
import { publicView93 } from './Round93';
import { provenBlue, roundStake, teamFloorSwap } from './TeamFloor';
import type { AgentAction, PlayerObservation } from './types';

const SLOW = 180_000;
const sent = (b: BuiltScenario, table: string, over: Partial<AgentTuning> = {}): string => digits(answerScenario(b, { ...TABLES[table], ...over }, '').team!);
/** 三個位元都開（預設只開 2、4；位元 1 量過變差，關著，但要能照規則算）。 */
const ALL = { selfCheck: 7 } as const;
const same = (a: readonly string[], b: readonly string[]): boolean => [...a].sort().join() === [...b].sort().join();

/** 隊長自己開口說過好的每一次（派過；或不在隊上、真的投過贊成——第 5 次是系統補的），任務失敗的那一局不算。直接翻紀錄。 */
const spokeFor = (obs: PlayerObservation, id: string): boolean => obs.voteHistory.some((v) => v.team.includes(id) && obs.questResults[v.round - 1] !== 'fail'
  && (v.leader === obs.myPlayerId || (v.attempt < 5 && !v.team.includes(obs.myPlayerId) && v.votes[obs.myPlayerId])));
/** 隊長自己的看法裡，每個人是紅的份量：從世界一個一個加起來。 */
const redOf = (obs: PlayerObservation, tuning: AgentTuning): ((id: string) => number) => {
  const w = bayesWorlds(recordView(obs), bayesOptionsOf(tuning));
  return (id) => (id === obs.myPlayerId ? 0 : w.worlds.reduce((s, x, i) => (x & w.bitOf(id) ? s + w.wts[i] : s), 0));
};
const others = (obs: PlayerObservation, team: readonly string[]): string[] => obs.allPlayerIds.filter((id) => !team.includes(id));
/** 每一個別的座位只看公開紀錄，這一隊會過任務的機會。 */
const seenBy = (obs: PlayerObservation, tuning: AgentTuning, team: readonly string[]): Map<string, number> => new Map(obs.allPlayerIds.filter((id) => id !== obs.myPlayerId).flatMap((id) => {
  const v = bayesWorlds(publicView93({ ...recordView(obs), myPlayerId: id }), bayesOptionsOf(tuning));
  const reds = (w: number): number => team.filter((x) => w & v.bitOf(x)).length;
  return v.worlds.length === 0 ? [] : [[id, v.worlds.reduce((s, w, i) => (reds(w) < roundStake(obs).need ? s + v.wts[i] : s), 0)] as const];
}));
const mean = (xs: Iterable<number>): number => { const a = [...xs]; return a.reduce((s, x) => s + x, 0) / a.length; };

const A8 = { roles: '849572', record: '148 4-, 270, 230, 234, 590, oox', seat: '6' };
const G4A08 = { roles: '289143', record: '147, 238, 369, 148, 570, ooo', seat: '6' };

describe('百科與牌譜的局面', () => {
  it('G4A-08：570 剛開藍，忠臣 6 照派 5670 或有理由地換一個人都可以，不會把 5、7、0 都丟掉', () => {
    const b = spot(G4A08.roles, G4A08.record, G4A08.seat);
    for (const t of NAMES) for (const on of [{}, ALL]) expect([...sent(b, t, on)].filter((c) => '570'.includes(c)).length, t).toBeGreaterThanOrEqual(2);
  }, SLOW);

  it('站長的題：派西 5 家（拇指 2、9）的 1-5 照派 579', () => {
    const p = spot('324059', '137, 249, 359, 479', '5');
    for (const t of NAMES) for (const on of [{}, ALL]) expect(sent(p, t, on), t).toBe('579');
  }, SLOW);

  it('T47a：345、3450 都過了，一般的 3-1 照派 3450（站長 11/03）', () => {
    const b = spot('672984', '147, 258, 369, 470, 345, ooo, 3456, 3457, 3458, 3459, 3450, oooo, 0>4 o', '1');
    for (const t of NAMES) for (const on of [{}, ALL]) expect(sent(b, t, on), t).toBe('3450');
  }, SLOW);

  it('VB2：578 開藍，忠臣 6 照派 5678', () => {
    const b = spot('390247', '136, 246, 360, 490, 578, ooo', '6');
    for (const t of NAMES) for (const on of [{}, ALL]) expect(sent(b, t, on), t).toBe('5678');
  }, SLOW);

  it('N284-35：忠臣 5 在隊上反對過 2567，輪到自己的強制局有差不多穩的隊，不再派它', () => {
    const b = spot('340862', '467 1+, 250, 234, 246, 567, ooo, 2567 57- 89+, 5670 5-, 2567 7- 89+, 2567 7- 89+, 5670, ooox, 0>5 x, 1267, 2567 5- 9+, 3468 8-, 3458 8-', '5');
    for (const t of NAMES) expect(sent(b, t), t).not.toBe('2567');
    const s = selfCheckSwap(TABLES.bot, observationOf(b), ids('2567'));
    expect(s === null || s.key === 'ownNo').toBe(true);
  }, SLOW);
});

describe('自己說過好的人', () => {
  it.each([
    ['第 1 局強制派 258，忠臣 4 不在隊上', { roles: '615398', record: '128, 270, 147 3+, 479, 258, ooo, 2568, 2578, 2578 3+, 2589, 2580, ooox, 0>8 o, 1289, 2489, 2378 2-', seat: '4' }, '1248'],
    ['第 2 局強制派 1460，忠臣 3 不在隊上', { roles: '756498', record: '246 1+, 279, 345, 460, 259, oox, 2680, 1670, 1890, 3490, 1460, oooo, 0>6 x, 1490 6+, 2340 6+', seat: '3' }, '3890'],
  ])('強制局沒有投票，不算外白：%s', (_, x, team) => {
    const obs = observationOf(spot(x.roles, x.record, x.seat));
    // 補上去的紀錄寫的是全員贊成；當真的話就放不下四個壞人。
    expect(obs.voteHistory.filter((v) => v.attempt === 5 && !v.team.includes(obs.myPlayerId) && v.votes[obs.myPlayerId]).length).toBeGreaterThan(0);
    for (const t of NAMES) expect(selfCheckSwap(TABLES[t], obs, ids(team))?.key, t).not.toBe('ownList');
  }, SLOW);

  // 答案照紀錄用手數：說過好的人只有自己派的那一隊。
  it.each([
    ['派西 3（拇指 1、2）派過 357：34690 加上 5、7 是七個人', 'human', { roles: '712835', record: '156, 379 2+, 357, 258 4+, 456, ooo, 4568, 2456 7+, 4568 7+, 3456 9+, 1670, oooo, 0>6 o, 1670 258+, ooox, 6>8 x, 23459 459-', seat: '3' }, '34690', '57', '5、7家'],
    ['忠臣 2 派過 278：23560 加上 7、8 是七個人', 'human', { roles: '861470', record: '128 5+, 278 5+, 489 3+, 169 348+, ooo, 1689 350+, ooox, 0>1 x, 4679, 4679, 2789 5+, 5790, 2359, oooo, 1>9 x, 12356 2356-', seat: '2' }, '23560', '78', '7、8家'],
  ])('放不下四個壞人就換成放得下的，理由點名是哪幾位：%s', (_, t, x, team, who, said) => {
    const obs = observationOf(spot(x.roles, x.record, x.seat));
    const s = selfCheckSwap(TABLES[t], obs, ids(team));
    expect(s?.key).toBe('ownList');
    expect(digits(s!.who.map(seatOfId))).toBe(who);
    expect(s!.to.some((id) => ids(who).includes(id))).toBe(true);
    expect(plainSelfCheck(obs, s!)).toContain(`加上它派過或在隊外贊成過、現在也不覺得偏壞的 ${said}，就放不下四個壞人`);
  }, SLOW);

  it('忠臣 4 派過 140，後來看 0 偏壞：45678 加上 1 只有六個人，不能說放不下', () => {
    const obs = observationOf(spot('973810', '128 9+, 256, 360, 140, 458, ooo, 4568, 4578, 4578 6+, 1289 2-, 4580, oooo, 0>4 o, 4580 12679+, ooox, 4>6 o, 23456 0+ 6-, 23456 56-', '4'));
    for (const t of NAMES) {
      expect(redOf(obs, TABLES[t])(ids('0')[0]), t).toBeGreaterThan(0.6);
      expect(selfCheckSwap(TABLES[t], obs, ids('45678'))?.key, t).not.toBe('ownList');
    }
  }, SLOW);

  // 只有座位；後來自己已經看成紅的人，那時候說的不再算數（wiki-90）。`gone` = 說過好、後來看成偏壞的那一位。
  it.each([
    ['派西 1（拇指 4、5）1-1 派過 7，後來確定 7 是紅的：照派 12340', { roles: '753614', record: '178, 238, 389, 234, 245, ooo, 2368 7+, 2368 2-, 2358 79+, ooox, 0>2 o, 2359, 2350, 1230 7+ 0-, 2350 7+, 2350, ooox, 2>5 x, 12480 0-, 15890 10-, 24678 248-, 46789 489-, 23680, oooox, 5>6 o, 12890 5+ 1280-, 12380 5+ 18-', seat: '1' }, '12340', '7'],
    ['忠臣 6 在隊外贊成過 1490，後來看成 1 偏壞：照派 35690', { roles: '824105', record: '190, 258, 359, 690 14+ 0-, 590, ooo, 1670, 1479, 3590 8+, 1590, 1590, ooox, 0>9 o, 1490, 2589, 3590 8+, 1490 6+, 5690, oooo, 9>5 o', seat: '6' }, '35690', '1'],
  ])('%s', (_, x, team, gone) => {
    const b = spot(x.roles, x.record, x.seat);
    const obs = observationOf(b);
    expect(spokeFor(obs, ids(gone)[0])).toBe(true);
    for (const t of NAMES) {
      expect(redOf(obs, TABLES[t])(ids(gone)[0]), t).toBeGreaterThan(0.9);
      expect(selfCheckSwap(TABLES[t], obs, ids(team)), t).toBeNull();
      expect(selfCheckSwap(TABLES[t], renamed(obs), ids(team).map(renameId)), `${t} 換名字`).toBeNull();
    }
    expect(sent(b, 'human')).toBe(team);
    // 整條路徑、換名字。
    const agent = new HeuristicAgent(renameId(seatId(b.seat)), undefined, undefined, TABLES.human);
    agent.onGameStart(renamed(buildReplayObservation(b.game, b.seat, { kind: 'team_select', proposal: 0 })));
    const act = withSeededRandom('', () => agent.act(renamed(obs)));
    expect(act.type === 'team_select' && [...act.teamIds].sort()).toEqual(ids(team).map(renameId).sort());
  }, SLOW);

  it('強制局的補票也不是「在隊外贊成過」的理由', () => {
    const obs = observationOf(spot('615398', '128, 270, 147, 479, 258, ooo, 2568', '7'));
    const forced = { ...obs, voteHistory: obs.voteHistory.filter((v) => v.attempt === 5) };
    expect(seatReasons(forced, () => 0.5, 4 / 9)(ids('7325'), ids('3')[0])).toBeNull();
  });
});

describe('好人兩勝：只看公開紀錄', () => {
  const W1 = { roles: '458706', record: '147, 260, 356, 479, 590, oox, 5690, 5790 6+, 5890, 3590, 4590, oooo, 0>2 o, 4590 26+, oooo, 2>9 o', seat: '2' };
  const W2 = { roles: '914736', record: '148, 270, 340, 348, 570, ooo, 3680, 2570, 1348, 3890, 2570, oooo, 0>2 o, 2570 13469+, ooox, 2>3 o, 23450 350-', seat: '3' };
  it('下一位隊長不會因為自己被帶上就比較說得通：忠臣 2 不會為了帶 3 換掉上過兩次全藍任務的 4', () => {
    const b = spot(W1.roles, W1.record, W1.seat);
    expect(sent(b, 'bot', { ironRuler: 0, ironReadBelief: 0 })).toBe('12479');
    // 鐵讀法進後驗以後 1 換成 3：自己看、其他九個座位平均看都比較乾淨；4 照樣在隊上。
    const obs = observationOf(b);
    const avg = publicClean(recordView(obs), TABLES.bot)!;
    const own = (t: string): number => safeChance(obs, ids(t), roundStake(obs).need, bayesOptionsOf(TABLES.bot))!;
    expect(sent(b, 'bot')).toBe('23479');
    expect(avg(ids('23479'))).toBeGreaterThan(avg(ids('12479')));
    expect(own('23479')).toBeGreaterThan(own('12479'));
  }, SLOW);

  it('派西 3（拇指 1、6）反對過 23450，最懷疑的是 4：這一步換掉的是 4，不會因為 4 是下一位隊長就留著', () => {
    const b = spot(W2.roles, W2.record, W2.seat);
    for (const t of NAMES) {
      const s = selfCheckSwap(TABLES[t], observationOf(b), ids('23450'));
      expect(s && [s.key, [...s.to].sort()], t).toEqual(['ownNo', ids('23580').sort()]);
      expect(sent(b, t), t).not.toContain('4');
    }
  }, SLOW);

  it('每個座位都把自己當好人，所以不能只聽一位：帶下一位隊長的隊，只有他自己覺得變好', () => {
    const obs = observationOf(spot(W1.roles, W1.record, W1.seat));
    const [a, b] = [seenBy(obs, TABLES.bot, ids('12479')), seenBy(obs, TABLES.bot, ids('12379'))];
    expect(b.get(ids('3')[0])!).toBeGreaterThan(a.get(ids('3')[0])!);
    expect(mean(b.values())).toBeLessThan(mean(a.values()));
    const avg = publicClean(recordView(obs), TABLES.bot)!;
    expect(avg(ids('12479'))).toBeCloseTo(mean(a.values()), 9);
    expect(avg(ids('12379'))).toBeCloseTo(mean(b.values()), 9);
  }, SLOW);

  it('自己反對過 24690，但換成 23490 比較不穩、公開紀錄也比較說不通：忠臣 9 照派', () => {
    const obs = observationOf(spot('537468', '356 1+ 3-, 269, 349, 148, 580, ooo, 5680, 5780, 3480 3-, 2890, 3890, ooox, 0>5 x, 1348 8-, 3478 2+ 3-, 3489, 3478 120+ 38-, 2490, oooo, 5>9 o, 24690 3+ 29-, 24590 7+ 290-, 24890 3+ 290-', '9'));
    expect(turnedDown(obs, ids('24690'))).toBe(true);
    expect(selfCheckSwap(TABLES.bot, obs, ids('24690'))).toBeNull();
  }, SLOW);
});

/** 區間判斷法（忠臣 `loyalInterval`、派西 `percivalFlowLead` 位元 64）送出 `from` 之後，再換成 `to` 有沒有推翻它。直接問它自己的方法。 */
function intervalAgrees(seen: PlayerObservation, tuning: AgentTuning, from: readonly string[], to: readonly string[], label: string): void {
  const obs = recordView(seen);
  if (obs.myRole === 'loyal') {
    if (!loyalIntervalApplies(tuning, obs)) return;
    // 送到它那裡，它也不會換掉（照抄、替分不出的一對選邊、四壞檢查都在裡面）。
    expect(loyalIntervalSwap(tuning, obs, to), label).toBeNull();
    const p = loyalIntervalPick(tuning, obs, from)!;
    expect(p.barred(to), label).toBe(false);
    if (obs !== seen || same(p.team, from)) expect(intervalOverallClean(p.view, to), label).toBeGreaterThanOrEqual(intervalOverallClean(p.view, from) - 1e-9);
    return;
  }
  const p = percivalFlowPick(tuning, obs)!;
  const view = p.committed === null ? null : p.interval?.views[p.committed];
  if (percivalFlowLeadRoute(tuning, obs) !== 'worlds' || !p.interval?.result || !view) return;
  expect(view.safe(to), label).toBe(true);
  expect(intervalOverallClean(view, to), label).toBeGreaterThanOrEqual(intervalOverallClean(view, from) - 1e-9);
}

describe('區間判斷法挑好的隊', () => {
  // 隨機合法局面（`randomSpot` 的編號），自己在隊上反對過區間判斷法送出的隊：沒有這一條時會換成後面那一隊。
  it.each([
    ['忠臣 9，1589 → 1890：它會換回 1589', false, 7227, 'bot', '1389', '1589', '1890'],
    ['忠臣 7，5670 → 5790：它會換回 5670', false, 18238, 'practice', '3570', '5670', '5790'],
    ['忠臣 7，2678 → 6789：它會換回 2678', false, 61770, 'bot', '2567', '2678', '6789'],
    ['忠臣 7，1670 → 4670：比它挑的不穩', false, 39785, 'bot', '1670', '1670', '4670'],
    ['忠臣 4，234 → 249：比它挑的不穩很多', false, 36693, 'practice', '124', '234', '249'],
    ['派西 8，2680 → 2890：比它挑的不穩', true, 37372, 'practice', '2680', '2680', '2890'],
    // 位元 128（LOYAL_VIEW.md §25）之後它自己改派 450，不派 240；比 240、480 的那一題釘在之前的位元。
    ['派西 4，240 → 480：比它挑的不穩', true, 38547, 'practice', '240', '240', '480', 127],
    ['派西 4，450 → 240：門檻比過、沒有選的隊', true, 38547, 'practice', '240', '450', '240'],
    ['派西 9，3679 → 3689：只在一條路上全好', true, 21562, 'human', '3679', '3679', '3689'],
    ['派西 7，1670 → 1267：只在一條路上全好', true, 39785, 'bot', '1670', '1670', '1267'],
  ] as [string, boolean, number, keyof typeof TABLES, string, string, string, number?][])('不換成它不派的隊、也不換成比較不穩的：%s', (label, percival, seed, table, engine, from, bad, lead) => {
    const obs = observationOf(randomSpot(seed * 104729, percival, 1)!);
    const tuning = { ...TABLES[table], ...(lead ? { percivalFlowLead: lead } : {}) };
    const act: AgentAction = { type: 'team_select', teamIds: ids(engine) };
    const made = percival ? percivalFlowLeadTeam(tuning, obs, act, { record: false }) : loyalIntervalTeam(tuning, obs, act, { record: false });
    expect(made.type === 'team_select' && digits(made.teamIds.map(seatOfId))).toBe(from);
    const s = selfCheckSwap(tuning, obs, ids(from));
    expect(s && digits(s.to.map(seatOfId))).not.toBe(bad);
    if (s) intervalAgrees(obs, tuning, ids(from), s.to, label);
    const other = selfCheckSwap(tuning, renamed(obs), ids(from).map(renameId));
    expect(other && [...other.to].sort(), '換名字').toEqual(s && s.to.map(renameId).sort());
  }, SLOW);

  it.each([
    ['忠臣 3，3-3（原本會換成 3467）', 'bot', { roles: '654912', record: '148, 238, 360 7+, 346 27+, 135, ooo, 1356, 3470 2+, 1358, 2379 7-, 1350, ooox, 0>3 o, 1358, 3470 2+ 3-', seat: '3' }, '3470'],
    ['忠臣 9，2-4（原本會換成 2390）', 'human', { roles: '847063', record: '150, 238, 369, 348, 358, oox, 3690 9-, 2679 9-, 2890 9-', seat: '9' }, '3690'],
    ['忠臣 9，2-4（原本會換成 2390）', 'practice', { roles: '847063', record: '150, 238, 369, 348, 358, oox, 3690 9-, 2679 9-, 2890 9-', seat: '9' }, '3690'],
  ] as const)('牌譜的局面，整條路徑照派區間判斷法那一隊：%s，%s 桌', (_, t, x, want) => {
    expect(sent(spot(x.roles, x.record, x.seat), t)).toBe(want);
  }, SLOW);

  it('要兩張失敗的第 4 局：一樣會過、可是比較不會整隊全好的隊不換（忠臣 4 照派 24570，不換成 24780）', () => {
    const b = spot('396815', '147, 268, 369, 489, 350, ooo, 1467, 2578, 3689, 1490, 2350, oooo, 0>2 o, 1468, 2570, 2350 17+, ooox, 2>7 o', '4');
    for (const t of NAMES) expect(sent(b, t), t).toBe('24570');
  }, SLOW);

  // 牌譜的兩個第 4 局：四壞檢查把前面那一隊換成後面那一隊。
  it.each([
    ['bot', '980143', '128 7+, 289, 360, 456, 589, ooo, 5689, 5789 1+, 2589 7+, 1589 7+, 5890, ooox, 0>4 o, 1589, 2589, 3469, 3460 6-, 1589, oxxx, 4>7 o', '6', '24670', '34670'],
    ['practice', '912085', '169, 289, 358, 489, 358, ooo, 3568, 3578, 3589, 3589 12+, ooox, 0>3 o, 3580, 1369, 2360, 3568 0+, 1349, ooox, 3>6 o, 35678, 35680 8-', '7', '36789', '13678'],
  ])('四壞檢查換掉的隊不能換回來（%s 桌）', (t, roles, record, seat, before, after) => {
    const obs = observationOf(spot(roles, record, seat));
    expect(loyalIntervalSwap(TABLES[t], obs, ids(before))).toMatchObject({ why: 'four' });
    const leaves = loyalIntervalLeaves(TABLES[t], obs, ids(after));
    expect(leaves(ids(before))).toBe(false);
    const s = selfCheckSwap(TABLES[t], obs, ids(after));
    expect(s && same(s.to, ids(before))).not.toBe(true);
  }, SLOW);

  it('分不出的一對：它不選邊，這一步也不能替它選（忠臣 1，0 家湖說 4 家壞人）', () => {
    const obs = observationOf(spot('459327', '158 8- 0+, 234 8+, 369, 147, 159, oxx, 3690, 1478, 3489, 3469 8+, 3680, ooox, 0>4 x', '1'));
    let picks = 0;
    for (const t of NAMES) {
      const act = loyalIntervalTeam(TABLES[t], obs, { type: 'team_select', teamIds: ids('1270') }, { record: false });
      const from = act.type === 'team_select' ? act.teamIds : [];
      const p = loyalIntervalPick(TABLES[t], obs, from)!;
      const leaves = loyalIntervalLeaves(TABLES[t], obs, from);
      for (const team of teamsWithMe(TABLES[t], obs, 4).filter((x) => p.shy(x) && !p.shy(from))) { picks++; expect(leaves(team), t).toBe(false); }
    }
    expect(picks).toBeGreaterThan(0);
  }, SLOW);
});

describe('公開理由', () => {
  const obs = observationOf(spot(A8.roles, '147, 247, 369', '4'));
  const reason = seatReasons(obs, (id) => (ids('123').includes(id) ? 0.2 : 0.6), 4 / 9);
  it('照抄別人的隊不是新的理由，照抄的人也不因此算支持過誰', () => {
    // 2 家的 247 照抄 1 家的 147（除了自己以外都在上面）：4、7 是 1 家帶的；2 家自己沒有人說過好。
    expect(reason(ids('4712'), ids('7')[0])).toEqual({ kind: 'carried', by: seatId(1) });
    expect(reason(ids('4712'), ids('2')[0])).toBeNull();
    expect(reason(ids('4756'), ids('5')[0])).toBeNull();
  });
  it('讀起來偏壞的隊長帶過的不算；兩位不偏壞的隊長各自帶過才算', () => {
    const two = observationOf(spot(A8.roles, '147, 258, 379', '4'));
    expect(seatReasons(two, () => 0.6, 4 / 9)(ids('4712'), ids('7')[0])).toBeNull();
    expect(seatReasons(two, () => 0.5, 4 / 9)(ids('4712'), ids('7')[0])).toEqual({ kind: 'agreed', by: ids('13') });
    // 只有一位、或第二位是照抄的：不算。
    expect(seatReasons(obs, () => 0.5, 4 / 9)(ids('4712'), ids('7')[0])).toBeNull();
  });
  it('怎麼回應上一支隊：全從裡面挑、換一個人、上一位隊長明顯偏壞才可以一個都不留', () => {
    const prev = { team: ids('369'), leader: seatId(3) };
    const low = (): number => 0.3;
    const high = (): number => 0.7;
    expect(relationTo(obs, prev, ids('436'), low)).toBe('extend');
    expect(relationTo(obs, prev, ids('435'), low)).toBe('correct');
    expect(relationTo(obs, prev, ids('458'), low)).toBeNull();
    expect(relationTo(obs, prev, ids('458'), high)).toBe('oppose');
  });
});

/** 原本的隊：這個局面裡亂挑一支差不多穩的（不是只看引擎會派的）。 */
function anyNear(obs: PlayerObservation, tuning: AgentTuning, seed: number): string[] {
  const near = nearlyEqual(obs, tuning, teamsWithMe(tuning, obs, ON_TEAM[obs.currentRound - 1]));
  return near[Math.floor(rng(seed)() * near.length)] ?? [];
}

/** 這一局自己在隊上投過反對的隊。 */
const turnedDown = (obs: PlayerObservation, team: readonly string[]): boolean => obs.voteHistory.some((v) => v.round === obs.currentRound && v.leader !== obs.myPlayerId && v.votes[obs.myPlayerId] === false && v.team.includes(obs.myPlayerId) && same(v.team, team));
/** 預設開著的三種理由，照紀錄重算一次是真的；換的人數也在上限裡。 */
function ownReasonsHold(obs: PlayerObservation, tuning: AgentTuning, from: readonly string[], s: SelfCheckSwap, label: string): void {
  const steady = (t: readonly string[]): number => safeChance(recordView(obs), t, roundStake(obs).need, bayesOptionsOf(tuning)) ?? 0;
  if (plainSelfCheck(obs, s).includes('差不多穩')) expect(steady(from), label).toBeGreaterThanOrEqual(nearRatio(obs) * steady(s.to) - 1e-9);
  if (s.key === 'ownNo') expect([turnedDown(obs, from), turnedDown(obs, s.to)], label).toEqual([true, false]);
  if (s.key === 'ownList') {
    // 理由點名的每一位：不在原本的隊上、真的替他說過好、現在也不覺得偏壞；加上原本的隊超過六個人。沒點名的人不能再有。
    const red = redOf(obs, tuning);
    const named = others(obs, from).filter((id) => plainSelfCheck(obs, s).split('不覺得偏壞的')[1].split('，就放不下')[0].match(/\d+/g)!.includes(String(seatOfId(id) % 10)));
    expect(named.sort(), label).toEqual([...s.who].sort());
    for (const id of others(obs, from)) expect(s.who.includes(id), `${label} ${id}`).toBe(spokeFor(obs, id) && red(id) < 0.55);
    expect(from.length + s.who.length, label).toBeGreaterThan(6);
    expect(s.to.length + others(obs, s.to).filter((id) => spokeFor(obs, id) && red(id) < 0.55).length, label).toBeLessThanOrEqual(6);
  }
  // 第 1、2 局的一般提議：不換成照派（這一局派過的隊，或只把隊長換成自己）；「成功的隊＋自己」不換掉。
  if (obs.currentRound <= 2 && obs.failCount < 4 && !provenBlue(obs, s.to, bayesOptionsOf(tuning))) {
    const won = obs.questHistory.filter((q) => obs.questResults[q.round - 1] === 'success').map((q) => q.team);
    const withMe = (t: readonly string[]): boolean => won.some((w) => !w.includes(obs.myPlayerId) && same([...w, obs.myPlayerId], t));
    for (const v of obs.voteHistory.filter((x) => x.round === obs.currentRound)) {
      expect(!withMe(s.to) && (same(v.team, s.to) || same([...v.team.filter((id) => id !== v.leader), obs.myPlayerId], s.to)), `${label} 照派 ${v.attempt}`).toBe(false);
    }
    if (obs.myRole === 'loyal' && withMe(from)) expect(from.some((id) => redOf(obs, tuning)(id) > 1 - 1e-9), label).toBe(true);
  }
  // 好人已兩勝：不換成又比較不穩、公開紀錄又比較說不通的隊。
  if (obs.questResults.filter((r) => r === 'success').length >= 2) {
    const p = (t: readonly string[]): number => safeChance(recordView(obs), t, roundStake(obs).need, bayesOptionsOf(tuning)) ?? 0;
    const pub = (t: readonly string[]): number => mean(seenBy(obs, tuning, t).values());
    expect(p(s.to) < p(from) - 1e-9 && pub(s.to) < pub(from) - 1e-9, label).toBe(false);
  }
  if (s.key === 'publicBlue') expect(mean(seenBy(obs, tuning, s.to).values()), label).toBeGreaterThan(mean(seenBy(obs, tuning, from).values()));
  expect(s.to.filter((id) => !from.includes(id)).length, label).toBeLessThanOrEqual(turnedDown(obs, from) ? 2 : 1);
}

describe('隨機的合法局面', () => {
  it('預設開著的三種理由（自己反對過、放不下四個壞人、公開紀錄更說得通）都遇得到，照紀錄重算都是真的', () => {
    const seen: Partial<Record<SelfCheckKey, number>> = {};
    let states = 0;
    for (let seed = 1; states < 200 && seed < 9000; seed++) {
      const b = randomSpot(seed * 104729, seed % 3 === 0, 2 + (seed % 2));
      if (!b) continue;
      states++;
      // 自己多投一些異常票：沒過的隊，在隊上反對、在隊外贊成（沒過半的還是沒過半）；贊成過的人停在六個以內，再多一個就放不下四個壞人。
      const rand = rng(seed * 7919);
      const keep = [0, 0.4][states % 2];
      const raw = observationOf(b);
      const me = raw.myPlayerId;
      const liked = new Set([me, ...raw.allPlayerIds.filter((id) => spokeFor(raw, id))]);
      const obs = { ...raw, voteHistory: raw.voteHistory.map((v) => {
        const outside = !v.team.includes(me);
        if (v.approved || v.leader === me || v.attempt >= 5 || rand() < keep || (outside && new Set([...liked, ...v.team]).size > 6)) return v;
        if (outside && raw.questResults[v.round - 1] !== 'fail') v.team.forEach((id) => liked.add(id));
        return { ...v, votes: { ...v.votes, [me]: outside } };
      }) };
      const tuning = TABLES[NAMES[states % 3]];
      // 差不多穩裡比較不穩的先試：比較有得換。
      const safe = new Map(nearlyEqual(obs, tuning, teamsWithMe(tuning, obs, ON_TEAM[obs.currentRound - 1])).map((t) => [t, safeChance(obs, t, roundStake(obs).need, bayesOptionsOf(tuning)) ?? 0]));
      const near = [...safe.keys()].sort((x, y) => safe.get(x)! - safe.get(y)!);
      const froms = [...obs.voteHistory.map((v) => v.team).filter((t) => turnedDown(obs, t)), ...near.filter((t) => t.length + others(obs, t).filter((id) => spokeFor(obs, id)).length > 6).slice(0, 8), ...near.slice(0, 4)];
      for (const from of froms) {
        const s = selfCheckSwap(tuning, obs, from);
        if (!s) continue;
        seen[s.key] = (seen[s.key] ?? 0) + 1;
        ownReasonsHold(obs, tuning, from, s, `seed ${seed}`);
        intervalAgrees(obs, tuning, from, s.to, `seed ${seed}`);
      }
    }
    expect(states).toBe(200);
    for (const k of ['ownNo', 'ownList', 'publicBlue'] as const) expect(seen[k] ?? 0, JSON.stringify(seen)).toBeGreaterThanOrEqual(3);
  }, SLOW * 2);

  it.each([false, true])('換上的隊一定在差不多穩的範圍裡，不帶一定的紅、不改拇指、不看名字，下限也不會換回去；理由都是真的（派西 = %s）', (percival) => {
    const kinds = new Set<SelfCheckKey>();
    // 派西照世界派到底（#710）、忠臣不換掉區間判斷法挑的隊以後，這一步比較少有得換：多看一些局面。
    const total = 210;
    let states = 0;
    for (let seed = 1; states < total && seed < 9000; seed++) {
      const b = randomSpot(seed * 104729, percival, 1);
      if (!b) continue;
      const obs = observationOf(b);
      const tuning = { ...TABLES[NAMES[states % 3]], ...ALL };
      const from = anyNear(obs, tuning, seed);
      if (from.length === 0) continue;
      states++;
      const s = selfCheckSwap(tuning, obs, from);
      const other = selfCheckSwap(tuning, renamed(obs), from.map(renameId));
      expect(other && [...other.to].sort(), `seed ${seed}`).toEqual(s && s.to.map(renameId).sort());
      if (!s) continue;
      kinds.add(s.key);
      const { need } = roundStake(obs);
      const opts = bayesOptionsOf(tuning);
      const red = bayesRedShare(recordView(obs), opts);
      const p = (t: readonly string[]): number => safeChance(recordView(obs), t, need, opts) ?? 0;
      const thumbs = obs.knownWizards ?? [];
      const rejected = need === 1 && obs.failCount < 4 ? (obs.voteHistory ?? []).filter((v) => v.round === obs.currentRound).map((v) => v.team) : [];
      const open = teamsWithMe(tuning, obs, from.length).filter((t) => !rejected.some((r) => same(r, t)) && thumbs.every((x) => t.includes(x) === from.includes(x)));
      expect(p(s.to), `seed ${seed}`).toBeGreaterThanOrEqual(nearRatio(obs) * Math.max(...open.map(p)) - 1e-9);
      ownReasonsHold(obs, tuning, from, s, `seed ${seed}`);
      intervalAgrees(obs, tuning, from, s.to, `seed ${seed}`);
      // 換上的隊都過得了鐵邏輯：後面的閘門不會再換一次。
      const act: AgentAction = { type: 'team_select', teamIds: s.to };
      expect(enforceIronRules(obs, act), `seed ${seed}`).toBe(act);
      if (!turnedDown(obs, from) || obs.questResults.filter((r) => r === 'fail').length >= 2) {
        expect(p(s.to), `seed ${seed}`).toBeGreaterThanOrEqual(p(from) - 1e-9);
        // 第 4 局要兩張失敗：一樣會過時，整隊全好的機會也不能比較低。
        const blue = (t: readonly string[]): number => safeChance(recordView(obs), t, 1, opts) ?? 0;
        if (p(s.to) < p(from) + R4_MATCH_POINT_EPS) expect(blue(s.to), `seed ${seed}`).toBeGreaterThanOrEqual(blue(from) - 1e-9);
      }
      const reds = (t: readonly string[]): number => t.reduce((x, id) => x + (id === obs.myPlayerId ? 0 : red.get(id) ?? 0), 0);
      expect(reds(s.to), `seed ${seed}`).toBeLessThanOrEqual(reds(from) + (obs.failCount >= 4 ? 1e-9 : 0.05) + 1e-9);
      expect(new Set(s.to).size).toBe(from.length);
      expect(s.to).toContain(obs.myPlayerId);
      expect(s.to.some((id) => id !== obs.myPlayerId && (red.get(id) ?? 0) > 1 - 1e-9), `seed ${seed}`).toBe(false);
      // 派西：不換成照抄拇指的隊（和挑隊、下限同一條）。
      if (percival) expect(percivalFlowPick(tuning, obs)!.copyOf(s.to), `seed ${seed}`).toBeNull();
      expect(thumbs.filter((x) => s.to.includes(x))).toEqual(thumbs.filter((x) => from.includes(x)));
      expect(provenBlue(obs, from, opts) || (isGoodReuseExact(tuning, obs, from))).toBe(false);
      // 換好之後下限不會再把它換回原本的隊。
      const after = teamFloorSwap(tuning, obs, s.to);
      expect(after !== null && same(after.to, from) && after.why === 'floor', `seed ${seed}`).toBe(false);
      const plain = plainSelfCheck(obs, s);
      expect(plain).not.toMatch(/機會|機率|幾成|姆指|我|%|％|沒有人|undefined/);
      for (const { id, reason } of s.reasons) {
        if (reason.kind === 'mission') expect(obs.questHistory.some((q) => q.round === reason.round && q.team.includes(id) && q.failCount === 0)).toBe(true);
        if (reason.kind === 'carried') expect(obs.voteHistory.some((v) => v.leader === reason.by && v.leader !== id && v.team.includes(id))).toBe(true);
        if (reason.kind === 'agreed') { expect(reason.by.length).toBeGreaterThan(1); for (const x of reason.by) expect(obs.voteHistory.some((v) => v.leader === x && x !== id && v.team.includes(id))).toBe(true); }
        if (reason.kind === 'lake') expect(obs.lakeHistory!.some((l) => l.targetId === id && l.holderId === reason.by && l.declaredClaim === 'good')).toBe(true);
        if (reason.kind === 'supports') expect(obs.voteHistory.some((v) => (v.leader === id || (v.attempt < 5 && !v.team.includes(id) && v.votes[id])) && reason.with.every((x) => v.team.includes(x)))).toBe(true);
      }
      if (s.key === 'reason') for (const id of s.who) expect(obs.questHistory.some((q) => q.failCount === 0 && q.team.includes(id)), `seed ${seed}`).toBe(false);
      if (s.key === 'relation') expect(s.relation, `seed ${seed}`).not.toBeNull();
    }
    expect(states).toBe(total);
    expect(kinds.size, [...kinds].join()).toBeGreaterThanOrEqual(3);
  }, SLOW * 2);
});

describe('不動的', () => {
  it('不是自己當隊長、紅方、梅林、不是 10 人、第 1 局前兩次提議、開關關著', () => {
    const obs = observationOf(spot(A8.roles, A8.record, A8.seat));
    const mine: AgentAction = { type: 'team_select', teamIds: ids('2360') };
    const all = { ...TABLES.human, ...ALL };
    expect(selfCheckTeam(all, obs, mine)).not.toBe(mine);
    for (const o of [{ currentLeader: seatId(1) }, { myRole: 'merlin' as const }, { myRole: 'assassin' as const, myTeam: 'evil' as const, seatTeam: 'evil' as const }, { playerCount: 9 }, { redLoyalView: true }]) {
      expect(selfCheckTeam(all, { ...obs, ...o }, mine)).toBe(mine);
    }
    expect(selfCheckTeam({ ...TABLES.human, selfCheck: 0 }, obs, mine)).toBe(mine);
    const early = observationOf(spot('890651', '147', '2'));
    const three: AgentAction = { type: 'team_select', teamIds: ids('238') };
    expect(selfCheckTeam(all, early, three)).toBe(three);
  }, SLOW);

  it('開關：預設 6、舊制 0', () => {
    expect(DEFAULT_AGENT_TUNING.selfCheck).toBe(6);
    expect(LEGACY_AGENT_TUNING.selfCheck).toBe(0);
    expect(parseTuningFlag('selfCheck=5')).toEqual({ selfCheck: 5 });
    expect(() => parseTuningFlag('selfCheck=8')).toThrow();
    expect(parseTuningFlag('styleNearEqual=0')).toEqual({ styleNearEqual: 0 });
    expect(() => parseTuningFlag('styleNearEqual=8')).toThrow();
  });
});

describe('理由', () => {
  // 強制局、前面四次都自己在隊上反對過（局面是編的）：原本的隊差很多，不能說差不多穩。
  it.each([
    ['ownList', '709458', '156, 269, 301 5+, 495, 568, ooo, 6018, 7692, 8145, 9743, 0173, ooox, 1548 5-, 2598 5-, 3518 5-, 4518 5-', '2589', '1458'],
    ['publicBlue', '241937', '135, 287, 318, 408, 547, ooo, 6235, 7893, 8914, 9803, 0429, oooo, 1509 5-, 2583 5-, 3528 5-, 4520 5-', '1590', '2450'],
  ] as const)('原本的隊不在差不多穩的範圍裡，理由不說差不多穩：%s', (key, roles, record, from, to) => {
    const obs = observationOf(spot(roles, record, '5'));
    for (const t of ['human', 'practice']) {
      const tuning = TABLES[t];
      const s = selfCheckSwap(tuning, obs, ids(from))!;
      expect([s.key, s.near, digits(s.to.map(seatOfId))], t).toEqual([key, false, to]);
      const p = (team: readonly string[]): number => safeChance(recordView(obs), team, roundStake(obs).need, bayesOptionsOf(tuning)) ?? 0;
      expect(p(ids(from)), t).toBeLessThan(nearRatio(obs) * p(s.to));
      expect(plainSelfCheck(obs, s), t).not.toContain('差不多穩');
      expect(plainSelfCheck(obs, s), t).toContain(`${plainSeats(obs, s.to)} 比原本想的 ${plainSeats(obs, s.from)} 穩`);
    }
  }, SLOW);

  // 預設真的換得到的牌譜局面（很少動到）。
  const REAL = [
    { roles: '685402', record: '378 1+, 250, 367, 680 4+, 250, ooo, 2560, 5679, 2580 4+, 2590, 2350, ooox, 0>2 o, 1237 3-, 2790', seat: '3' },
    { roles: '821657', record: '147, 278 9+, 390 9-, 560 4+, 456, ooo, 4560 1+, 1370 0-, 1680 0-, 1456 9+ 4-, 4560, ooox, 0>5 o, 1456 4-, 2570 5-, 3456 56-', seat: '4' },
    { roles: '923587', record: '169, 289, 370, 457, 159, oxx, 2680, 3780, 3478, 3789, 3780, ooox, 0>3 x, 1347 47-, 2468 5+ 48-, 3478 5+ 48-, 4678 12390+, oooo, 3>6 o, 24678 159+, ooooo, 6>2 x, 14678 78-, 14678 8-', seat: '8' },
  ];
  it.each([['三個位元都開', ALL, 4], ['預設', { selfCheck: DEFAULT_AGENT_TUNING.selfCheck }, 3]] as const)('這一步換了隊時，回顧重算對得上、說的是這一步（%s）', (_, on, least) => {
    let seen = 0;
    const spots = [A8, { roles: '890651', record: '127, 237, 378', seat: '4' }, { roles: '376408', record: '123, 234, 345, 456, 135, ooo, 1356, 1357, 1584, 1359 67+, ooox, 0>2 o', seat: '0' }, { roles: '642315', record: '126, 237, 348, 459, 567, oox, 1268, 1247', seat: '8' }].concat(REAL).map((x) => spot(x.roles, x.record, x.seat));
    const more = Array.from({ length: 60 }, (_, i) => randomSpot((i + 1) * 104729, false, 1)).filter((x): x is BuiltScenario => x !== null).slice(0, 16);
    for (const b of [...spots, ...more]) {
      const obs = observationOf(b);
      for (const t of NAMES) {
        // 開、關用同一次抽籤比（練習房有的隊是抽的）。
        const play = (over: Partial<AgentTuning>) => {
          const agent = new HeuristicAgent(seatId(b.seat), undefined, undefined, { ...TABLES[t], ...over });
          agent.onGameStart(buildReplayObservation(b.game, b.seat, { kind: 'team_select', proposal: 0 }));
          return { agent, real: withSeededRandom('explain', () => agent.act(obs)) };
        };
        const off = play({ selfCheck: 0 }).real;
        const { agent, real } = play(on);
        if (off.type !== 'team_select' || real.type !== 'team_select' || same(off.teamIds, real.teamIds)) continue;
        // 前向推理自己就挑了這一隊：不是這一步換的。
        const first = agent.lastForward?.forward.last?.action;
        if (first?.type === 'team_select' && same(first.teamIds, real.teamIds)) continue;
        seen++;
        const why = replayRule(explainSnapshot(obs, agent)!, agent, real);
        expect(why?.mismatch, `${seatId(b.seat)} ${t}`).toBe(false);
        expect(why?.rule, `${seatId(b.seat)} ${t}`).toContain('selfCheck');
        expect(why?.plain).not.toMatch(/機會|機率|幾成|姆指|我|%|％/);
      }
    }
    expect(seen).toBeGreaterThanOrEqual(least); // 至少真的換過幾次，不是空跑
  }, SLOW * 2);
});
