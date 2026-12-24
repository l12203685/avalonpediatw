/**
 * 最後送出的隊不能比自己算得最穩的隊差太多（`teamFloor`，TeamFloor.ts；#678）。
 * 局面都是百科影片、真人牌譜的例子（只有座位；0 = 10 號位），走騎士在房間裡的整條路徑（HeuristicAgent.act），三張桌都跑。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { FLOOR_LOYAL_KEY, FLOOR_LOYAL_REST, FLOOR_PERCIVAL, FLOOR_PROVEN, roundStake, teamFloor, teamFloorSwap } from './TeamFloor';
import { safeChance } from './R4MatchPoint';
import { bayesOptionsOf } from './belief/BayesBelief';
import { merlinFollowFloor, type MerlinBasePick } from './MerlinLoyalBase';
import { buildReplayObservation, seatId, seatOfId } from './benchmark/replayObservation';
import { withSeededRandom } from './benchmark/agreement';
import { explainSnapshot, replayRule } from './explain';
import { plainCopyBan, plainTeamFloor } from './explainPlain';
import { overridesForTable } from './humanProfile';
import { defaultBot } from '../bots/simulation/aiRead';
import { answerScenario, buildScenario, observationOf, seatChar, type BuiltScenario, type ScenarioFixture } from './scenarios/scenarioSuite';
import type { AgentAction, PlayerObservation } from './types';

const SLOW = 180_000;
const FLOOR_KEY = 0.85;
const TABLES: Record<string, AgentTuning> = {
  bot: DEFAULT_AGENT_TUNING,
  human: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman') },
  practice: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) },
};
const NAMES = Object.keys(TABLES);

/** 牌譜寫法 → 問某一家這時候派哪一隊（`roles` = 刺娜德奧派梅）。 */
const spot = (roles: string, record: string, seat?: string): BuiltScenario => buildScenario({
  id: 'floor', cls: 'floor', title: '', source: '', roles, record: record.split(',').map((x) => x.trim()), ask: { kind: 'team', ...(seat ? { seat } : {}) }, expect: [],
} as ScenarioFixture);
/** 真人牌譜：派西前面挑的隊帶著還分不清的拇指，換掉它不是因為明顯危險（真人桌）。 */
const PERCIVAL_THUMB = [
  { id: '3-2', roles: '570123', record: '126, 260, 368, 459, 589, ooo, 1269, 2378, 4589, 3589, 5890, ooox, 0>4 o, 1259' },
  { id: '3-3', roles: '182039', record: '168, 235, 370, 460, 456, ooo, 1456, 4567, 1478, 1456 29+ 4-, 4560, ooox, 0>4 o, 1456 45-, 2359' },
  // 練習房的拆車放寬下限（0.5），兩隊還是差很多（0.27 對 0.44）：不能說「差不多穩」。
  { id: '3-1 拆車', roles: '062517', record: '148, 278, 678 3+, 457, 245, ooo, 2456, 1378, 5780, 2459, 2450, ooox, 0>7 o' },
];
const digits = (seats: readonly number[]): string => [...seats].sort((a, b) => a - b).map(seatChar).join('');
const ids = (team: string): string[] => [...team].map((c) => seatId(c === '0' ? 10 : Number(c)));
const sent = (b: BuiltScenario, table: string, over: Partial<AgentTuning> = {}): string => digits(answerScenario(b, { ...TABLES[table], ...over }, '').team!);
const chance = (b: BuiltScenario, table: string, team: string): number => {
  const obs = observationOf(b);
  return safeChance(obs, ids(team), roundStake(obs).need, bayesOptionsOf(TABLES[table])) ?? 0;
};
const R4RED = '136, 139 2+, 237 1+, 458, 569, ooo, 2569, 2378, 1237 8+, 5690, 1370, ooox, 0>5 o, 1378, 2569, 1378, 4569 1+, 2569, ooox, 5>9 o, 13678 8-, 34678 8-, 13678 24+, ooooo, 9>1 o, 13689 368- 50+, 13689 368- 50+, 12368 268- 50+';
const V03 = '1236, 1237, 0128, 0129, 0123, oooo, 0>1 o, 1234, 1239, 2349, 1246';
const N876 = '147, 260, 357, 347, 457, ooo, 3457 7- 6+, 4570 2+, 4578, 4590 0-, 4570, ooox, 0>5 x, 1234 34-, 1240 4-, 3468, 2460 6- 7+, 1567, ooxx, 5>8 o, 23460 240-, 24790 290-, 23468 2-, 24679 246- 5+, 23460, ooooo, 8>4 o';
const V96 = '125, 269, 389, 457, 359, ooo, 2370 6+ 0-, 3579, 3589, 3590, 3590, ooox, 0>4 o, 1349, 2369, 3469 6-, 3479, 3457, ooxx, 4>9 o, 23689 9-, 26789 29-, 23689 9-, 24689 1357+, oooox, 9>6 o, 24690 24-, 12469 2469-, 24569 469-, 13469 469-';

/** 名字、局面、哪一家（空 = 下一個隊長）、以前派的（不准再派）。 */
const SPOTS: { id: string; roles: string; record: string; seat?: string; not: string[]; exact?: string }[] = [
  { id: 'W61 忠臣 2，2:2', roles: '059167', record: R4RED, seat: '2', not: ['12467'], exact: '23678' },
  { id: 'N11-55 忠臣 3，2:2', roles: '059167', record: `${R4RED}, 23678 38- 45+`, seat: '3', not: ['12346'] },
  { id: 'V96e 派西 4，2:2', roles: '783140', record: V96, not: ['12469', '13469', '12489'], exact: '24690' },
  { id: 'N718-53 忠臣 0，2:2', roles: '869154', record: '178, 267, 345, 457, 578, oox, 2467, 2467, 1380, 1359, 2670, ooox, 0>4 o, 1359 5-, 1239 1-, 1348 4-, 2457, 2457, oooo, 4>6 x, 24567 2457- 180+, 12457 68+, ooooo, 6>8, 24570 257- 68+, 24579 257- 68+', seat: '0', not: ['12470'], exact: '24570' },
  { id: 'N876-52 派西 2，2:2', roles: '381527', record: `${N876}, 12340 2340-`, seat: '2', not: ['23469'] },
  { id: 'N520-54 忠臣 0，2:2', roles: '896173', record: '123, 289, 345, 234 6+, 250, ooo, 2346, 2570, 2580, 2590, 2590, ooox, 0>2 o, 1258, 1289, 2347 4- 6+, 2346 9+, 1258, ooxx, 2>9 x, 23456 3- 80+, ooooo, 9>5 o, 23457 24- 8+, 17890 1790-, 34569 3456- 1+', seat: '0', not: ['25670'] },
  { id: 'VC12 派西 7，2:2', roles: '328079', record: '147, 258, 369, 456, 579, ooo, 5679, 1479, 1568, 4579, 1270, ooox, 0>2 o, 1457, 1257, 3579, 1479, 2579, ooox, 2>8 o, 45679 1+, ooooo, 8>1 x', seat: '7', not: ['45678', '14679'], exact: '45679' },
  { id: 'V105a 派西 2，1:1（8 確定是梅林）', roles: '753028', record: '126, 269, 346, 148, 156, ooo, 1468, 1479, 3468, 3469, 2570, oxxx, 0>3 o, 1469', not: ['1246'] },
  { id: 'VA1a 忠臣 4，強制局', roles: '570893', record: '137, 246, 390, 467, 158, oox, 2670, 4679, 3489, 2369 40+, oooo, 0>6 o, 2360, 1236, 2368, 2346', seat: '4', not: ['2369'] },
  { id: 'V03a 忠臣 5，強制局', roles: '784963', record: `136, 247, 390, 469, 578, oxx, ${V03}`, seat: '5', not: ['1230'] },
  { id: 'V03b 忠臣 5，強制局', roles: '784963', record: `136, 247, 390, 469, 578, oox, ${V03}`, seat: '5', not: ['1230'] },
  { id: 'V24a 忠臣 0，強制局', roles: '513486', record: '138 6+, 278, 150 3+, 490, 135, ooo, 1358 6+, 1570 3+, 1358 6+, 1359', not: ['1570'], exact: '1350' },
  { id: 'V24d 忠臣 5，強制局', roles: '389142', record: '147, 268, 369, 457, 256, ooo, 1678, 2678, 2389, 1679, 1890, ooox, 0>7 o, 1267, 2467, 3670, 4670', not: ['1259', '1257'] },
  { id: '3-1 到 3-4 都帶 2、6、8，忠臣 5 強制局', roles: '719482', record: '147, 258, 369, 470, 570, oox, 1268, 2689, 1348, 2468, 1340, ooox, 0>2 o, 1268, 2689, 2368, 2468', seat: '5', not: ['1357'] },
];

describe('百科與牌譜的局面', () => {
  it.each(SPOTS.flatMap((s) => NAMES.map((t) => [s.id, t, s] as const)))('%s（%s 桌）', (_, t, s) => {
    const b = spot(s.roles, s.record, s.seat);
    const team = sent(b, t);
    expect(s.not).not.toContain(team);
    if (s.exact) expect(team).toBe(s.exact);
    const obs = observationOf(b);
    expect(team).toContain(seatChar(seatOfId(obs.myPlayerId)));
    // 送出的隊再問一次就不用再換，而且這一步從來不讓會過的機會變低。
    expect(teamFloorSwap(TABLES[t], obs, ids(team))).toBeNull();
    expect(chance(b, t, team)).toBeGreaterThanOrEqual(chance(b, t, sent(b, t, { teamFloor: 0 })) - 0.01);
  }, SLOW);

  it('wiki-207 八：345 和 3450 都過了，忠臣 1 在一般的 3-1 照派 3450（站長 11/03）', () => {
    const b = spot('672984', '147, 258, 369, 470, 345, ooo, 3456, 3457, 3458, 3459, 3450, oooo, 0>4 o', '1');
    for (const t of NAMES) expect(sent(b, t)).toBe('3450');
  }, SLOW);

  it('練習房的拆車比例只管一般提議：第 5 局第 1 局的隊沒帶滿時，一樣守 0.85（真人牌譜）', () => {
    const b1 = spot('941360', '147, 269, 367, 469 2+, 567, ooo, 5678 1+, 1567 6-, 3567 148+, ooox, 0>2 o, 2569 6-, 2560, 1368 6-, 4560 2+, 3568, ooox, 2>9 x, 14568 56-, 25678 78-, 25678 0+ 8-, 25678 0+, ooooo, 9>3 o', '8');
    const b2 = spot('201658', '147 6+, 238, 348, 478, 357, ooo, 1467, 1467, 3578 7-, 3579, 3570, ooox, 0>6 o, 1357 2+ 7-, 1357 2+ 37-, 1367, 1467 30+, ooxx, 6>9 o, 23578 4+ 8-, 23689 238-, 23578 4+ 8-, 34589 3-, 23589, oooox, 9>2 x, 35690 3569-, 13589 20+ 359-, 12578 1578-', '3');
    expect(sent(b1, 'practice')).toBe('25678');
    const team = sent(b2, 'practice');
    expect(team).not.toBe('34589');
    expect(chance(b2, 'practice', team)).toBeGreaterThanOrEqual(FLOOR_KEY * chance(b2, 'practice', '35789'));
  }, SLOW);

  it('第 1、2 局的一般提議不歸這裡管；強制局才管', () => {
    const early = observationOf(spot('783142', '136, 249, 358, 469, 578, oxx', '6'));
    expect(roundStake(early).key).toBe(false);
    for (const team of ['1236', '6789']) expect(teamFloorSwap(TABLES.human, early, ids(team))).toBeNull();
    const v24 = observationOf(spot('513486', '138 6+, 278, 150 3+, 490, 135, ooo, 1358 6+, 1570 3+, 1358 6+, 1359'));
    expect(roundStake(v24)).toMatchObject({ fear: 'forced', forced: true, key: true, need: 1 });
    expect(teamFloorSwap(TABLES.human, v24, ids('1570'))?.to.map(seatOfId)).toBeTruthy();
  }, SLOW);
});

/** 第 4 局 2:1，上一局剛開四張藍、照派＝成功的隊加自己，或成功的隊本來就有自己、再加一個人（真人牌譜）：`tables` = 改之前會拆掉它的桌（2389、1357 的練習桌是五格 `consensusTeamRB` 拆的，其他是下限）。 */
const RESEND: { roles: string; record: string; seat: string; won: string; tables: string[] }[] = [
  { roles: '406183', record: '123, 259, 238, 249, 258, ooo, 2689 29-, 1279, 2358, 2379 2- 0+, 3450, ooxx, 0>2 o, 1280 28-, 2479 5+, 2389 16+, oooo, 2>6 x, 23789 237- 60+', seat: '5', won: '2389', tables: NAMES },
  { roles: '167803', record: '147 8+, 279, 359, 478, 458, ooo, 6790, 1458 7+, 4578 1+, 4578 19+, ooxx, 0>6 x, 3590 59-, 1369 39-, 2569 59-, 3590 9- 7+, 2340, oooo, 6>8 x', seat: '5', won: '2340', tables: NAMES },
  { roles: '095742', record: '128, 268 6-, 350 6+, 458 6+, 578, ooo, 5790 5790- 68+, 3570 68+, ooxx, 0>9 o, 5678 67-, 5789 7-, 1290 2-, 1279, 1248, oooo, 9>4 x', seat: '3', won: '1248', tables: ['bot'] },
  { roles: '241068', record: '148, 267 6-, 340, 459, 345, ooo, 6890, 3457, 6890, 5690, 3450, ooxx, 0>6 o, 1689 7+, 2689 6-, 1369 69-, 1469 69-, 5689, oooo, 6>1 x', seat: '6', won: '5689', tables: [] },
  { roles: '490275', record: '137, 279, 359, 467, 135, ooo, 1356 3-, 1357, 1358, 2379 3-, 1350, ooox, 0>3 x, 1357, 1257, 1357, 1457 5-, 1357, oooo, 3>7 o', seat: '6', won: '1357', tables: ['human', 'practice'] },
  { roles: '902317', record: '189 9-, 237, 357, 450, 157, ooo, 1567, 1567, 4578 7-, 3589, 1570, ooox, 0>4 o, 1567, 2347, 1356 6-, 4580, 4578, oooo, 4>8 o', seat: '6', won: '4578', tables: ['human', 'practice'] },
];

/** 紅方兩勝的第 4 局，8 家有確定最多一個紅的隊。 */
const PASSES = { roles: '604729', record: '157, 268, 137, 489, 578, ooo, 1568, 3578, 1578, 1578, 1370, ooxx, 0>3 o, 1578 0+, 5789 9- 2+, 3589 0+, 4578 0+, 4578, ooxx, 3>9 o, 12689 9- 0+, 23679 239- 0+' };
/** 梅林當隊長、忠臣的隊因為這一步改變的局面（真人牌譜）：`follows` = 跟著改。 */
const MERLIN: { id: string; roles: string; record: string; seat: string; table: string; follows: boolean }[] = [
  { id: '第 1 局強制局：不跟', roles: '102635', record: '189, 256, 348, 379 4+', seat: '5', table: 'bot', follows: false },
  { id: '第 5 局：不跟', roles: '208749', record: '147, 268, 370, 148, 150, ooo, 1560, 1570, 2689, 1590, 1350, ooox, 0>8 o, 1480 4-, 2478, 3568 5-, 3459 5-, 5890, oooo, 8>9 o, 56890 7+, oooxx, 9>3 o, 12379 139- 80+, 13890 1390- 7+', seat: '9', table: 'human', follows: false },
  { id: '第 3 局一般提議：不跟', roles: '283071', record: '169, 237, 360, 467, 560, ooo, 3560, 5670, 5680, 1369, 3560, ooxx, 0>4 o', seat: '1', table: 'human', follows: false },
  { id: '第 3 局一般提議：忠臣的新隊他看也比較穩，跟', roles: '409251', record: '368 19+, 237 3-, 358 1+, 470, 156, ooo, 1560, 1567, 1356 8+, 1569, 1560, ooox, 0>4 o', seat: '1', table: 'bot', follows: true },
];

/**
 * 還沒解決（不是下限造成的，關掉 `teamFloor` 也一樣）：派西自己本來就在成功的 5689 上、再加一個人，五格把還沒確定的拇指 8 排到後面、換成別人
 * （機器人桌 2026-12-24 `evidenceOnce` 之後開始，真人桌、練習桌更早就這樣）。`goodReuseExact` 只管「成功的隊」和「成功的隊＋不在上面的隊長」，管不到這一種。
 */
const OPEN_RESEND = RESEND.find((s) => s.won === '5689')!;

describe('第 4 局（要兩張失敗）：最多一個紅不等於全好', () => {
  it('還沒解決的 5689：前面的步驟拆的，下限不拆整隊留著的隊', () => {
    const b = spot(OPEN_RESEND.roles, OPEN_RESEND.record, OPEN_RESEND.seat);
    for (const t of NAMES) {
      expect(teamFloorSwap(TABLES[t], observationOf(b), ids('56890')), t).toBeNull();
      expect(sent(b, t), t).toBe(sent(b, t, { teamFloor: 0 }));
    }
  }, SLOW);

  it.each(RESEND.filter((s) => s.tables.length > 0))('2:1 剛成功的 $won 整隊留著，$seat 家也在上面，不換成「一定只有一個紅」的隊', (s) => {
    const b = spot(s.roles, s.record, s.seat);
    for (const t of s.tables) for (const c of `${s.won}${s.seat}`) expect(sent(b, t), t).toContain(c);
  }, SLOW);

  it('不靠照派那條規則也一樣：原本的隊差不多穩時，不換成只證明「最多一個紅」的隊', () => {
    const obs = observationOf(spot(RESEND[0].roles, RESEND[0].record, '5'));
    for (const t of NAMES) {
      const tuning = { ...TABLES[t], goodReuseExact: 0 };
      const p = (team: string, need: number): number => safeChance(obs, ids(team), need, bayesOptionsOf(tuning))!;
      expect(p('15789', 2)).toBeGreaterThan(p('23589', 2));
      expect(p('15789', 1)).toBeLessThan(0.2);
      expect(p('23589', 1)).toBeGreaterThan(0.7);
      expect(teamFloorSwap(tuning, obs, ids('23589'))).toBeNull();
    }
  }, SLOW);

  it('紅方兩勝：原本的隊沒有差不多穩時，換成確定最多一個紅的隊，一樣確定的先挑比較可能全好的', () => {
    const b = spot(PASSES.roles, PASSES.record, '8');
    const obs = observationOf(b);
    expect(roundStake(obs).fear).toBe('twoReds');
    const s = teamFloorSwap(TABLES.human, obs, ids('13489'))!;
    expect(s.why).toBe('passes');
    expect(chance(b, 'human', digits(s.to.map(seatOfId)))).toBeGreaterThan(1 - 1e-9);
    const plain = plainTeamFloor(obs, s);
    expect(plain).toContain('最多只有一個壞人');
    expect(plain).not.toContain('全是好人');
  }, SLOW);
});

describe('梅林照忠臣會派的隊，但不跟到自己看起來明顯比較不穩的隊', () => {
  it.each(MERLIN)('$id', (s) => {
    const b = spot(s.roles, s.record, s.seat);
    const obs = observationOf(b);
    expect(obs.myRole).toBe('merlin');
    // 「跟」那一例：2026-12-24 區間判斷法補完之後，關掉下限忠臣也已經派這一隊，看不出差別；釘在補完之前的位元。
    const pin: Partial<AgentTuning> = s.follows ? { loyalInterval: 3, percivalFlowLead: 63 } : {};
    const before = sent(b, s.table, { ...pin, teamFloor: 0 });
    const after = sent(b, s.table, pin);
    expect(after === before).toBe(!s.follows);
    expect(sent(b, s.table)).toBe(after);
    expect(chance(b, s.table, after)).toBeGreaterThanOrEqual(0.85 * chance(b, s.table, before) - 1e-9);
  }, SLOW);

  it('有沒有下限都派同一隊：不算「不跟」，理由照現在的流程；忠臣之前派的那一隊後面照樣留著', () => {
    const obs = observationOf(spot(MERLIN[2].roles, MERLIN[2].record, MERLIN[2].seat));
    const pick = (mode: MerlinBasePick['mode'], isLoyalPick: boolean): MerlinBasePick => ({ team: ids('1234'), from: ids('1234'), mode, doomed: false, mostRobust: false, hasCells: false, teamBites: false, inL: true, isLoyalPick });
    const run = (on: MerlinBasePick, off: MerlinBasePick) => merlinFollowFloor(TABLES.bot, obs, (t) => (t.teamFloor === 0 ? off : on));
    const loyalNow = pick('loyal', true); const other = pick('ability', false);
    expect(run(loyalNow, other)).toBe(loyalNow);
    expect(run(other, loyalNow)).toEqual({ ...other, loyalBefore: true });
    expect(run(loyalNow, pick('loyal', true))).toBe(loyalNow);
  }, SLOW);
});

describe('開關', () => {
  it('預設 15、舊制 0，每一位元只管自己那一段', () => {
    expect(DEFAULT_AGENT_TUNING.teamFloor).toBe(15);
    expect(LEGACY_AGENT_TUNING.teamFloor).toBe(0);
    expect(parseTuningFlag('teamFloor=5')).toEqual({ teamFloor: 5 });
    expect(() => parseTuningFlag('teamFloor=16')).toThrow();
    const loyal = observationOf(spot('570893', SPOTS[8].record, '4'));
    const swap = (obs: PlayerObservation, team: string, teamFloorBits: number) => teamFloorSwap({ ...TABLES.bot, teamFloor: teamFloorBits }, obs, ids(team));
    expect(swap(loyal, '2369', FLOOR_LOYAL_KEY)?.why).toBe('floor');
    expect(swap(loyal, '2369', FLOOR_LOYAL_REST | FLOOR_PERCIVAL)).toBeNull();
    const certain = observationOf(spot('869154', SPOTS[3].record, '0'));
    expect(swap(certain, '12470', FLOOR_PROVEN)).toMatchObject({ why: 'proven', to: expect.arrayContaining(ids('24570')) });
    expect(swap(certain, '12470', 0)).toBeNull();
  }, SLOW);

  it('不是自己當隊長、紅方、梅林、不是 10 人：不動', () => {
    const obs = observationOf(spot('784963', `136, 247, 390, 469, 578, oxx, ${V03}`, '5'));
    const mine: AgentAction = { type: 'team_select', teamIds: ids('1230') };
    expect(teamFloor(TABLES.human, obs, mine)).not.toBe(mine);
    for (const other of [{ currentLeader: seatId(1) }, { myRole: 'merlin' as const }, { myRole: 'assassin' as const, myTeam: 'evil' as const, seatTeam: 'evil' as const }, { playerCount: 9 }]) {
      expect(teamFloor(TABLES.human, { ...obs, ...other }, mine)).toBe(mine);
    }
    const vote: AgentAction = { type: 'team_vote', vote: true };
    expect(teamFloor(TABLES.human, obs, vote)).toBe(vote);
  }, SLOW);
});

/** 固定種子的亂數（只給測試產生局面用）。 */
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ON_TEAM = [3, 4, 4, 5, 5];
const CH = '0123456789';

/** 隨機的合法局面：亂派隊、亂投異常票，任務照身分開（紅可能藏），打到第 3 局以後的某一次提議。 */
function randomSpot(seed: number, percival: boolean): BuiltScenario | null {
  const rand = rng(seed);
  const pick = (from: string, n: number): string => { const left = [...from]; let out = ''; while (out.length < n) out += left.splice(Math.floor(rand() * left.length), 1)[0]; return out; };
  let roles = pick(CH, 6);
  const evil = roles.slice(0, 4);
  const stopRound = 3 + Math.floor(rand() * 3);
  const rows: string[] = [];
  let red = 0; let blue = 0; let leader = 1;
  for (let round = 1; round <= stopRound; round++) {
    const tries = 1 + Math.floor(rand() * 5);
    const last = round === stopRound;
    for (let k = 1; k <= (last ? tries - 1 : tries); k++) {
      const me = CH[leader % 10];
      const team = me + pick(CH.replace(me, ''), ON_TEAM[round - 1] - 1);
      rows.push(k === tries ? team : `${team} ${pick(team, 1)}-`);
      leader++;
      if (k !== tries) continue;
      const fails = [...team].filter((c) => evil.includes(c) && rand() < 0.75).length;
      rows.push('o'.repeat(team.length - fails) + 'x'.repeat(fails));
      if (fails >= (round === 4 ? 2 : 1)) red++; else blue++;
    }
    if (red >= 3 || blue >= 3) return null;
  }
  const seat = CH[leader % 10];
  if (evil.includes(seat)) return null;
  // 派西、梅林是誰不影響前面的紀錄（任務只看紅方）：派西的題讓隊長當派西。
  const rest = [...CH].filter((c) => !evil.includes(c) && c !== seat);
  roles = evil + (percival ? seat + rest[0] : rest[0] + rest[1]);
  try { return spot(roles, rows.join(','), seat); } catch { return null; }
}

/** 換名字：字串順序、名字裡的號碼都和位置無關，位置不變。 */
const SHUFFLE = [7, 3, 10, 5, 1, 9, 2, 8, 4, 6];
const renameId = (id: string): string => seatId(SHUFFLE[seatOfId(id) - 1]);
const renamed = (obs: PlayerObservation): PlayerObservation => JSON.parse(JSON.stringify(obs).replace(/"(P\d+)"/g, (_, id: string) => `"${renameId(id)}"`)) as PlayerObservation;

describe('隨機的合法局面', () => {
  it.each([false, true])('不讓會過的機會變低、不亂帶拇指、每次一樣、不看名字（派西 = %s）', (percival) => {
    let states = 0; let swaps = 0;
    for (let seed = 1; states < 14 && seed < 6000; seed++) {
      const b = randomSpot(seed * 7919, percival);
      if (!b) continue;
      states++;
      const obs = observationOf(b);
      const stake = roundStake(obs);
      const rand = rng(seed);
      const others = obs.allPlayerIds.filter((id) => id !== obs.myPlayerId).sort(() => rand() - 0.5);
      const tuning = TABLES[NAMES[states % 3]];
      const from = [obs.myPlayerId, ...others.slice(0, ON_TEAM[obs.currentRound - 1] - 1)];
      const thumbs = percival ? obs.knownWizards ?? [] : [];
      if (thumbs.length > 1 && thumbs.every((t) => from.includes(t))) continue;
      const s = teamFloorSwap(tuning, obs, from);
      expect(teamFloorSwap(tuning, obs, from), `seed ${seed}`).toEqual(s);
      const other = teamFloorSwap(tuning, renamed(obs), from.map(renameId));
      expect(other && [...other.to].sort(), `seed ${seed}`).toEqual(s && s.to.map(renameId).sort());
      if (!s) continue;
      swaps++;
      const p = (t: readonly string[]): number => safeChance(obs, t, stake.need, bayesOptionsOf(tuning)) ?? 0;
      const clean = (t: readonly string[]): number => safeChance(obs, t, 1, bayesOptionsOf(tuning)) ?? 0;
      // 要兩張失敗的局：原本的隊已經差不多一定會過，就只有自己證明全好的隊可以換掉它（強制局照帶過自己的隊除外）。
      if (stake.need >= 2 && p(from) >= 0.99 && s.why !== 'follow') expect(clean(s.to), `seed ${seed}`).toBeGreaterThan(1 - 1e-9);
      if (s.why === 'proven') expect(clean(s.to), `seed ${seed}`).toBeGreaterThan(1 - 1e-9);
      expect(p(s.to), `seed ${seed}`).toBeGreaterThanOrEqual(p(from) - (s.why === 'follow' ? 0.01 : 1e-9));
      const added = thumbs.filter((t) => s.to.includes(t) && !from.includes(t));
      expect(thumbs.length > 1 && thumbs.every((t) => s.to.includes(t))).toBe(false);
      if (added.length > 0 && stake.fear !== 'oneRed') expect(p([added[0]]) >= 1 - 1e-9 || s.why === 'proven', `seed ${seed}`).toBe(true);
    }
    expect(states).toBeGreaterThanOrEqual(10);
    expect(swaps).toBeGreaterThan(0);
  }, SLOW * 2);
});

describe('同一條路徑、理由對得上', () => {
  it('派西：只有會過的機會真的低到下限才說「明顯危險」；差的只是拇指的代價時說拇指', () => {
    const kinds = new Set<string>();
    for (const t of NAMES) for (const s of [...PERCIVAL_THUMB, ...SPOTS.filter((x) => x.roles && x.id.includes('派西'))]) {
      const b = spot(s.roles, s.record, 'seat' in s ? s.seat : undefined);
      const obs = observationOf(b);
      expect(obs.myRole, s.id).toBe('percival');
      const stake = roundStake(obs);
      const floor = !stake.key ? 0.8 : 0.9;
      const others = obs.allPlayerIds.filter((id) => id !== obs.myPlayerId);
      const size = ON_TEAM[obs.currentRound - 1];
      const thumbs = obs.knownWizards ?? [];
      // 帶一根拇指的每一種隊當作前面步驟挑的隊。
      const rest = others.filter((id) => !thumbs.includes(id));
      const froms = thumbs.flatMap((x) => rest.flatMap((_, i) => [[obs.myPlayerId, x, ...[...rest.slice(i), ...rest.slice(0, i)].slice(0, size - 2)]]));
      for (const from of [ids(sent(b, t, { teamFloor: 0 })), ...froms]) {
        const w = teamFloorSwap(TABLES[t], obs, from);
        if (w?.why !== 'floor') continue;
        const p = (team: readonly string[]): number => safeChance(obs, team, stake.need, bayesOptionsOf(TABLES[t])) ?? 0;
        const low = p(from) < floor * p(w.to) - 1e-9;
        const plain = plainTeamFloor(obs, w);
        kinds.add(`${t} ${low ? 'low' : 'thumb'}`);
        expect(plain.includes('明顯危險'), `${t} ${s.id} ${plain}`).toBe(low);
        if (!low) { expect(plain).toContain('差不多穩'); expect(plain).toContain('梅林比較藏得住'); }
        expect(plain).not.toMatch(/機會|機率|幾成|姆指|我|%|％/);
      }
    }
    expect([...kinds].sort()).toEqual(NAMES.flatMap((t) => [`${t} low`, `${t} thumb`]).sort());
    // 練習房 1 家 1578 → 1245。
    const obs = observationOf(spot(PERCIVAL_THUMB[2].roles, PERCIVAL_THUMB[2].record));
    const w = teamFloorSwap(TABLES.practice, obs, ids('1578'))!;
    expect(digits(w.to.map(seatOfId))).toBe('1245');
    expect(plainTeamFloor(obs, w)).not.toContain('差不多穩');
  }, SLOW);

  it('照派成功的隊、自己不在上面：只差一點不說「明顯危險」，差到平常的下限才說；派的隊不看這個', () => {
    const kinds: string[] = [];
    for (const id of ['V03a 忠臣 5，強制局', 'V03b 忠臣 5，強制局']) for (const t of NAMES) {
      const s = SPOTS.find((x) => x.id === id)!;
      const b = spot(s.roles, s.record, s.seat);
      const obs = observationOf(b);
      const w = teamFloorSwap(TABLES[t], obs, ids('1230'))!;
      const [from, to] = [chance(b, t, '1230'), chance(b, t, digits(w.to.map(seatOfId)))];
      const low = from < FLOOR_KEY * to - 1e-9;
      const plain = plainTeamFloor(obs, w);
      kinds.push(`${id.slice(0, 4)} ${t} ${digits(w.to.map(seatOfId))} ${low ? 'low' : 'near'}`);
      expect(w.why).toBe('floor');
      expect(plain.includes('明顯危險'), plain).toBe(low);
      expect(plain.includes('差不多穩'), plain).toBe(!low);
      expect(plain).not.toMatch(/拇指|機會|機率|幾成|姆指|我|%|％/);
    }
    expect(kinds).toEqual(['V03a bot 1350 near', 'V03a human 1250 near', 'V03a practice 1250 near', 'V03b bot 1350 low', 'V03b human 1250 low', 'V03b practice 1250 low']);
  }, SLOW);

  it('模擬瓦讀牌、題庫和房間裡的騎士同一個種子答一樣的隊', () => {
    for (const s of [SPOTS[0], SPOTS[2], SPOTS[9]]) {
      const b = spot(s.roles, s.record, s.seat);
      const { agent, tuning } = defaultBot(b.game, b.seat);
      expect(agent).toBeInstanceOf(HeuristicAgent);
      const room = new HeuristicAgent(seatId(b.seat), undefined, undefined, tuning);
      const start = buildReplayObservation(b.game, b.seat, { kind: 'team_select', proposal: 0 });
      room.onGameStart({ ...start, lobbyRoles: start.lobbyRoles ? [...start.lobbyRoles].sort() : start.lobbyRoles });
      const obs = observationOf(b);
      const seeded = (a: HeuristicAgent): AgentAction => withSeededRandom('same', () => a.act(obs));
      expect(seeded(agent)).toEqual(seeded(room));
    }
  }, SLOW);

  it('這一步換了隊時，回顧重算對得上、說的是真的那一條，不講機率', () => {
    let seen = 0;
    for (const s of SPOTS) {
      const b = spot(s.roles, s.record, s.seat);
      const obs = observationOf(b);
      for (const t of NAMES) {
        const before = sent(b, t, { teamFloor: 0 });
        if (before === sent(b, t)) continue;
        seen++;
        const agent = new HeuristicAgent(seatId(b.seat), undefined, undefined, TABLES[t]);
        agent.onGameStart(buildReplayObservation(b.game, b.seat, { kind: 'team_select', proposal: 0 }));
        const real = withSeededRandom('explain', () => agent.act(obs));
        const why = replayRule(explainSnapshot(obs, agent)!, agent, real);
        expect(why?.mismatch, `${s.id} ${t}`).toBe(false);
        if (teamFloorSwap(TABLES[t], obs, ids(before)) === null) continue;
        expect(why?.rule, `${s.id} ${t}`).toContain('teamFloor');
        expect(why?.plain, `${s.id} ${t}`).toMatch(/派/);
        expect(why?.plain).not.toMatch(/機會|機率|幾成|姆指|我|%|％/);
      }
    }
    expect(seen).toBeGreaterThan(0);
  }, SLOW * 2);

  it('派西先因為不照抄拇指換過一次、這一步又換一次：兩次都說', () => {
    const b = spot('290831', '136 2+, 479 2+, 367 2+, 480 2+, 135, ooo, 1356, 1356 7+, 2489 4-, 1359 6+ 3-, 1350, ooox, 0>7 o, 1367, 2367 36-', '3');
    const why = (over: Partial<AgentTuning> = {}) => {
      const obs = observationOf(b);
      const agent = new HeuristicAgent(seatId(3), undefined, undefined, { ...TABLES.bot, percivalFlowLead: 63, ...over }); // 新分岔點（位元 64）直接挑到 1356，不用換兩次
      agent.onGameStart(obs);
      const real = withSeededRandom('explain', () => agent.act(obs));
      return { real, r: replayRule(explainSnapshot(obs, agent)!, agent, real)! };
    };
    const { real, r } = why();
    expect(real).toMatchObject({ type: 'team_select' });
    expect(sent(b, 'bot')).toBe('1356');
    expect(r.mismatch).toBe(false);
    for (const txt of [r.plain, r.rule]) expect(txt).toMatch(/本來會派 1、3、6、7家，那是拇指 1家自己派過、還沒成功的隊，.*先換成 1、3、4、6家/);
    expect(r.plain).toContain('改派 1、3、5、6家');
    // 兩隊都帶拇指 1：差在 1356 整隊留著派成功的 135。
    expect(r.plain).toContain('兩隊都帶拇指 1家，但 1、3、5、6家 整隊留著第 1 局成功的 1、3、5家');
    expect(r.plain).not.toContain('拇指的風險比較小');
    expect(r.rule).toContain('teamFloor');
    // 拇指派的隊上沒有自己、只是把他換成自己：不說成他自己派過這一隊。
    const obs = observationOf(b);
    expect(plainCopyBan(obs, { team: ids('380'), thumb: seatId(4) }, ids('356'))).toContain('那是拇指 4家派過、還沒成功的隊，只是把他換成自己，');
    // 沒有這一步時只說前面那一次。
    expect(why({ teamFloor: 0 }).r.plain).not.toContain('先換成');
  }, SLOW);
});
