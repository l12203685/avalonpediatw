/**
 * 2-5＋湖（lakeBranches.ts，2026-12-09 站長回報：2-5＋湖中只出到 2-5 的派隊就結束）。題庫是編的（fixtures/simGames.ts）：
 *   - 百科那局（W…）：第 1 局失敗，0家（忠臣）2-5 派 1460、第 2 局 0 張失敗，0家 湖 4家 說好人；
 *   - 有 3-5 的那局（M…）：第 1 局成功，0家（忠臣）2-5 派 1450、第 2 局 1 張失敗，0家 湖 4家 說好人。
 * 紅 3 5 7 9（刺7 娜5 德3 奧9 派2 梅1）。
 */
import { describe, expect, it } from 'vitest';
import { parseBranchPicks, parseBranchWord, parseSimCommand } from '../bots/simulation/commands';
import { simCommandFromInteraction } from '../bots/simulation/discordCommand';
import { COMMANDS, SIM_OPTIONS } from '../bots/discord/config';
import { branchGame, branchKindLabel, branchOptions, branchTargets, lakeBranchApplies } from '../bots/simulation/lakeBranches';
import { firstLakeFact, lakeHumanAggFor } from '../bots/simulation/human';
import { parseStoredSession, snapshotFromFile, snapshotToFileText } from '../bots/simulation/persist';
import { SimEngine, whyRowsOf, type SimRequest, type SimSession, type SimWhyRow, type SimChoiceRow } from '../bots/simulation/session';
import { formatReveal } from '../bots/simulation/replies';
import { decisionObservation, type AiPickPoint, type AiPicks } from '../bots/simulation/aiRead';
import { seatId } from '../ai/benchmark/replayObservation';
import type { SimGame } from '../bots/simulation/scenario';
import { GAME_MID_TEXT, fixtureBank, fixtureBankWithMid, midRow, parsedGame, simRow } from './fixtures/simGames';

const BANK = fixtureBankWithMid();
const AT = Date.parse('2026-12-09T03:30:00Z');

/** M0000 這一局（2-5 = 第 2 局第 5 次，0家 派 1450）。 */
const MID = BANK.games[BANK.byId.get('M0000') as number];
const MID_25 = MID.proposals.find((p) => p.round === 2 && p.attempt === 5)!.globalIndex;

interface AiCall { game: SimGame; seat: number; point: AiPickPoint }

function engine(opts: Partial<ConstructorParameters<typeof SimEngine>[0]> = {}): SimEngine {
  return new SimEngine({ bank: async () => BANK, now: () => AT, random: () => () => 0, avoidRecent: false, rateLimit: { windowMs: 1, max: 1_000_000 }, ...opts });
}

async function say(e: SimEngine, text: string, req: SimRequest): Promise<string | null> {
  const cmd = parseSimCommand(text);
  if (!cmd) return null;
  const r = await e.handle(cmd, req);
  if (!r) return null;
  r.commit();
  return r.text;
}

/** 假的 AI騎士：湖中題那一刻一律湖 `seat`，記下被叫的參數。 */
function fakeAi(calls: AiCall[], seat = 4): NonNullable<ConstructorParameters<typeof SimEngine>[0]['aiPicks']> {
  return async (game, s, point): Promise<AiPicks | null> => {
    calls.push({ game, seat: s, point });
    if (point.kind === 'lake') return { kind: 'lake', picks: [{ seats: [seat], p: 1 }], others: 0, samples: 8 };
    if (point.kind === 'team_select') return { kind: 'team', picks: [{ seats: [1, 4, 5, 10], p: 1 }], others: 0, samples: 8 };
    return null;
  };
}

describe('parsing the one-line answer /派 隊伍 成功湖z 一張湖x 兩張湖y (站長 2026-12-14)', () => {
  it('team, then the lakes for 成功／一張／兩張, then a why; 1／2 and spaces are fine; missing lakes are fine', () => {
    expect(parseSimCommand('/派 2390 成功湖3 一張湖2 兩張湖5 因為…')).toEqual({
      kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }, { fails: 1, seat: 2 }, { fails: 2, seat: 5 }], why: '因為...',
    });
    expect(parseSimCommand('/派 2390 1張湖2 2張 湖 5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 1, seat: 2 }, { fails: 2, seat: 5 }] });
    expect(parseSimCommand('/派 2 3 9 0 成功 湖3')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }] });
    expect(parseSimCommand('/派 2390 兩張湖5，成功湖0 他第一局怪')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 10 }, { fails: 2, seat: 5 }], why: '他第一局怪' });
    expect(parseSimCommand('/派 2390 一張湖2 兩張湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 1, seat: 2 }, { fails: 2, seat: 5 }] });
    expect(parseSimCommand('/派 2390 全藍湖3')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }] });
    // 沒有湖：照舊（後面的話是為什麼）。
    expect(parseSimCommand('/派 2890 不出失敗')).toEqual({ kind: 'propose', team: [2, 8, 9, 10], why: '不出失敗' });
    expect(parseSimCommand('/派 469')).toEqual({ kind: 'propose', team: [4, 6, 9] });
    // 空格隨意：隊伍後面直接接湖、兩組湖黏在一起也認得。
    expect(parseSimCommand('/派 2390成功湖3一張湖2兩張湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }, { fails: 1, seat: 2 }, { fails: 2, seat: 5 }] });
    expect(parseSimCommand('/派 2390 成功湖31張湖22張湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }, { fails: 1, seat: 2 }, { fails: 2, seat: 5 }] });
    expect(parseSimCommand('/派 23901張湖2 2張湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 1, seat: 2 }, { fails: 2, seat: 5 }] });
    expect(parseSimCommand('/派 2390，1張湖2')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 1, seat: 2 }] });
    expect(parseSimCommand('/派 2390/2張湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 2, seat: 5 }] });
    expect(parseSimCommand('/派 23901')).toEqual({ kind: 'propose', team: [1, 2, 3, 9, 10] });
    expect(parseSimCommand('/派2390成功湖3')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }] });
    expect(parseSimCommand('/派 2390，成功湖3')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }] });
    // 沒寫「湖」就不是湖：為什麼照舊，寫了的湖不會被後面的理由蓋掉。
    expect(parseSimCommand('/派 2890 沒失敗 3家好')).toEqual({ kind: 'propose', team: [2, 8, 9, 10], why: '沒失敗 3家好' });
    expect(parseSimCommand('/派 2890 一張失敗 2家紅')).toEqual({ kind: 'propose', team: [2, 8, 9, 10], why: '一張失敗 2家紅' });
    expect(parseSimCommand('/派 2390 成功湖3 沒失敗 9家必好')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }], why: '沒失敗 9家必好' });
    expect(parseBranchWord('成功')).toBe(0);
    expect(parseBranchWord('一張')).toBe(1);
  });

  it('Discord: /派 隊伍:2390 成功湖3 一張湖2 兩張湖5 → the same command; 為什麼: wins over a why in the team box', () => {
    const propose = (o: Record<string, string>) => simCommandFromInteraction({
      commandName: COMMANDS.SIM_PROPOSE,
      options: { getString: (name: string) => o[name] ?? null, getInteger: () => null },
    } as never);
    expect(propose({ [SIM_OPTIONS.TEAM]: '2390 成功湖3 一張湖2 兩張湖5' })).toEqual({
      kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }, { fails: 1, seat: 2 }, { fails: 2, seat: 5 }],
    });
    expect(propose({ [SIM_OPTIONS.TEAM]: '2390 成功湖3 隊外', [SIM_OPTIONS.WHY]: '他第一局怪' })).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }], why: '他第一局怪' });
    expect(propose({ [SIM_OPTIONS.TEAM]: '2390 兩張湖5 隊外' })).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 2, seat: 5 }], why: '隊外' });
    expect(propose({ [SIM_OPTIONS.TEAM]: '469', [SIM_OPTIONS.WHY]: '保守' })).toEqual({ kind: 'propose', team: [4, 6, 9], why: '保守' });
    // 填了 為什麼:：隊伍那一格的整句（plainWhy）不留，不是 2-5＋湖 的題目才不會拿它蓋掉填的那一句。
    expect(propose({ [SIM_OPTIONS.TEAM]: '1450 湖3 說好', [SIM_OPTIONS.WHY]: '保守' })).toEqual({ kind: 'propose', team: [1, 4, 5, 10], branchSlips: [{ kind: 'noResult', seat: '3' }], why: '保守' });
  });
});

describe('/派 連湖寫錯一組 (#574): say what is wrong, keep the rest, never save the broken part as the why', () => {
  it('湖3 without a result; 成功湖 without a seat (the 1 of 1張 is not its seat); 湖11 is not a seat', () => {
    // a. 只寫湖、沒寫成功／一張／兩張：不是為什麼。
    // plainWhy：有寫錯的湖時留著整句（不是 2-5＋湖 的題目，那是一句為什麼；#585：同一行有寫對的湖也一樣）。
    expect(parseSimCommand('/派 2390 湖3')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branchSlips: [{ kind: 'noResult', seat: '3' }], plainWhy: '湖3' });
    expect(parseSimCommand('/派 2390 湖3 因為…')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branchSlips: [{ kind: 'noResult', seat: '3' }], why: '因為...', plainWhy: '湖3 因為...' });
    // b. 成功湖漏了座位：1張 的 1 不是成功湖的座位；一張湖2 照收。
    expect(parseSimCommand('/派 2390 成功湖 1張湖2')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 1, seat: 2 }], branchSlips: [{ kind: 'noSeat', fails: 0 }], plainWhy: '成功湖 1張湖2' });
    // c. 無效座位：講出來，後面有效的兩張湖5 照收、不變成為什麼。
    expect(parseSimCommand('/派 2390 成功湖3 一張湖11 兩張湖5')).toEqual({
      kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }, { fails: 2, seat: 5 }], branchSlips: [{ kind: 'badSeat', fails: 1, seat: '11' }],
      plainWhy: '成功湖3 一張湖11 兩張湖5',
    });
    expect(parseSimCommand('/派 2390 成功湖3 一張湖12')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }], branchSlips: [{ kind: 'badSeat', fails: 1, seat: '12' }], plainWhy: '成功湖3 一張湖12' });
    // 空一格的 `1 張湖2` 也是下一組；`2 張三` 不是（後面沒有湖）。
    expect(parseSimCommand('/派 2390 成功湖 1 張湖2')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 1, seat: 2 }], branchSlips: [{ kind: 'noSeat', fails: 0 }], plainWhy: '成功湖 1 張湖2' });
    expect(parseSimCommand('/派 2390 成功湖2 張三可疑')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 2 }], why: '張三可疑' });
    expect(parseSimCommand('/派 2390 成功湖2張三可疑')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 2 }], why: '張三可疑' });
    // 沒寫結果、座位也不對：先講座位不對。
    expect(parseSimCommand('/派 2390 湖11 兩張湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 2, seat: 5 }], branchSlips: [{ kind: 'badSeat', seat: '11' }], plainWhy: '湖11 兩張湖5' });
    // 寫對的照舊。
    expect(parseSimCommand('/派 2390 成功湖31張湖2')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }, { fails: 1, seat: 2 }] });
    expect(parseSimCommand('/派 2390 成功湖3 張三可疑')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }], why: '張三可疑' });
    expect(parseSimCommand('/派 2390 湖中女神在我手上')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], why: '湖中女神在我手上' });
  });

  it('the reply says it in one short line each; the group reply does not echo the seat', async () => {
    const choices: SimChoiceRow[] = [];
    const e = engine({ choiceSink: (r) => choices.push(...r) });
    const me: SimRequest = { platform: 'line', chatId: 'U6', userId: 'U6' };
    await say(e, '/模擬 M0000 2-5', me);
    const a = (await say(e, '/派 1450 湖3', me)) ?? '';
    expect(a).toContain('（沒收：湖3 沒寫哪種結果，寫成 成功湖3／一張湖3／兩張湖3）');
    expect(choices.filter((r) => !r.kind.startsWith('2-5＋湖')).map((r) => r.why)).toEqual(['']);
    const b = (await say(e, '/派 1450 成功湖 1張湖2', me)) ?? '';
    expect(b).toContain('2-5＋湖：一張湖 2家（沒答：成功、兩張）');
    expect(b).toContain('（沒收：成功湖 沒寫座位）');
    const c = (await say(e, '/派 1450 成功湖3 一張湖11 兩張湖5', me)) ?? '';
    expect(c).toContain('2-5＋湖：成功湖 3家、兩張湖 5家（沒答：一張）');
    expect(c).toContain('（沒收：一張湖11：沒有 11 家）');
    const g: SimRequest = { platform: 'line', chatId: 'G6', userId: 'A', shared: true };
    await say(e, '/模擬 M0000 2-5', g);
    const hidden = (await say(e, '/派 1450 湖3', g)) ?? '';
    expect(hidden).toContain('（沒收：湖? 沒寫哪種結果，寫成 成功湖?／一張湖?／兩張湖?）');
    expect(hidden).not.toContain('湖3');
    const typo = (await say(e, '/派 1450 成功湖3 一張湖03', g)) ?? '';
    expect(typo).toContain('（沒收：一張湖?：座位不對）');
    expect(typo).not.toContain('03');
    expect(await say(e, '/派 1450 湖11 兩張湖5', me)).toContain('（沒收：湖11：沒有 11 家）');
    // 不是 2-5＋湖 的題目：「湖3 說好」是一句為什麼（照舊），不講湖。
    const other: SimRequest = { platform: 'line', chatId: 'U7', userId: 'U7' };
    await say(e, '/模擬 M0000 2-4', other);
    choices.length = 0;
    const plain = (await say(e, '/派 1450 湖3 說好', other)) ?? '';
    expect(plain).not.toMatch(/沒收|湖沒算/u);
    expect(choices.map((r) => r.why)).toEqual(['湖3 說好']);
  });
});

describe('/派 連湖的少見寫法 (#585、#574 第 2、4 點)', () => {
  it('湖112張湖5: the digit before 張…湖 belongs to the next result, so 11 is not a seat and 兩張湖5 is kept', () => {
    // 不空格也讀得出座位不對，後面寫對的照收（以前整段變成為什麼）。
    expect(parseSimCommand('/派 2390 湖112張湖5')).toEqual({
      kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 2, seat: 5 }], branchSlips: [{ kind: 'badSeat', seat: '11' }], plainWhy: '湖112張湖5',
    });
    expect(parseSimCommand('/派 2390 成功湖3 一張湖112張湖5')).toEqual({
      kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }, { fails: 2, seat: 5 }], branchSlips: [{ kind: 'badSeat', fails: 1, seat: '11' }],
      plainWhy: '成功湖3 一張湖112張湖5',
    });
    // 湖12張湖5 = 湖1（沒寫結果）、兩張湖5；湖102張湖5 的 10 是 0家。
    expect(parseSimCommand('/派 2390 湖12張湖5')).toEqual({
      kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 2, seat: 5 }], branchSlips: [{ kind: 'noResult', seat: '1' }], plainWhy: '湖12張湖5',
    });
    expect(parseSimCommand('/派 2390 湖102張湖5')).toMatchObject({ branches: [{ fails: 2, seat: 5 }], branchSlips: [{ kind: 'noResult', seat: '10' }] });
    // 3張 不是結果：13 整個是打的座位，不是 1家。
    expect(parseSimCommand('/派 2390 湖13張湖5')).toMatchObject({ branchSlips: [{ kind: 'badSeat', seat: '13' }] });
    // 10 一定是 0家，兩邊一樣：不拆成 1＋「0張／0失敗」（只寫「失敗湖5」的人，成功湖10 不能悄悄變成 成功湖5）。
    expect(parseSimCommand('/派 2390 湖10張湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branchSlips: [{ kind: 'noResult', seat: '10' }], why: '張湖5', plainWhy: '湖10張湖5' });
    expect(parseSimCommand('/派 2390 成功湖10 失敗湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 10 }], why: '失敗湖5' });
    expect(parseSimCommand('/派 2390 成功湖10失敗湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 10 }], why: '失敗湖5' });
    expect(parseSimCommand('/派 2390 一張湖10張湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 1, seat: 10 }], why: '張湖5' });
    expect(parseSimCommand('/派 2390 一張湖102張湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 1, seat: 10 }, { fails: 2, seat: 5 }] });
  });

  it('成功湖13張: 13 is not seat 1; a colon between 湖 and the seat is read', () => {
    // 以前讀成 成功湖1、為什麼「3張」：座位後面緊接著的數字只有 0–2（下一組的 1張、2張）才放行。
    const typo = parseSimCommand('/派 2390 成功湖13張');
    expect(typo).toMatchObject({ kind: 'propose', team: [2, 3, 9, 10], branchSlips: [{ kind: 'badSeat', fails: 0, seat: '13' }] });
    expect(typo).not.toHaveProperty('branches');
    expect(parseSimCommand('/派 2390 成功湖12張湖5')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 1 }, { fails: 2, seat: 5 }] });
    // /派 連湖的下一組一定有「湖」：2張 後面沒有湖就不是下一組，12 整個是打的座位（以前讀成 成功湖1、為什麼「2張…」）。
    expect(parseSimCommand('/派 2390 成功湖12張')).toMatchObject({ branchSlips: [{ kind: 'badSeat', fails: 0, seat: '12' }] });
    expect(parseSimCommand('/派 2390 成功湖12張')).not.toHaveProperty('branches');
    expect(parseSimCommand('/派 2390 成功湖12張三可疑')).toEqual({
      kind: 'propose', team: [2, 3, 9, 10], branchSlips: [{ kind: 'badSeat', fails: 0, seat: '12' }], why: '張三可疑', plainWhy: '成功湖12張三可疑',
    });
    // 不空格又漏寫後面幾組的「湖」也一樣：回「沒有 31 家」請他重打（以前收成功湖3，其餘悄悄變成為什麼）。
    expect(parseSimCommand('/派 2390 成功湖31張22張5')).toMatchObject({ branchSlips: [{ kind: 'badSeat', fails: 0, seat: '31' }] });
    expect(parseSimCommand('/派 2390 成功湖31張22張5')).not.toHaveProperty('branches');
    // 座位寫了「家」就到那裡為止：後面的數字是別的字，「家」不會掉進為什麼。
    expect(parseSimCommand('/派 2390 成功湖0家2張')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 10 }], why: '2張' });
    expect(parseSimCommand('/派 2390 成功湖1家35')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 1 }], why: '35' });
    // 湖和座位中間的冒號、等號。
    expect(parseSimCommand('/派 2390 成功湖:3')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }] });
    expect(parseSimCommand('/派 2390 成功湖：3 一張湖=2 因為…')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 3 }, { fails: 1, seat: 2 }], why: '因為...' });
    expect(parseSimCommand('/派 2390 成功湖:11')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branchSlips: [{ kind: 'badSeat', fails: 0, seat: '11' }], plainWhy: '成功湖:11' });
    expect(parseSimCommand('/派 2390 湖:3')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branchSlips: [{ kind: 'noResult', seat: '3' }], plainWhy: '湖:3' });
    // 舊的 /湖 寫法照舊。
    expect(parseSimCommand('/湖 全藍31失敗5')).toEqual({ kind: 'lake', seat: 3, branches: [{ fails: 0, seat: 3 }, { fails: 1, seat: 5 }] });
  });

  it('plainWhy is everything after the team, also when a group starts with a spaced digit (2 張湖5) or follows a 、', () => {
    // 以前用「空白後面接中文」找那一句，「2 張湖5」的 2 會不見。
    expect(parseSimCommand('/派 1450 2 張湖5 湖3 說好')).toEqual({
      kind: 'propose', team: [1, 4, 5, 10], branches: [{ fails: 2, seat: 5 }], branchSlips: [{ kind: 'noResult', seat: '3' }], why: '說好', plainWhy: '2 張湖5 湖3 說好',
    });
    expect(parseSimCommand('/派 1450 1 張湖11 說好')).toEqual({
      kind: 'propose', team: [1, 4, 5, 10], branchSlips: [{ kind: 'badSeat', fails: 1, seat: '11' }], why: '說好', plainWhy: '1 張湖11 說好',
    });
    expect(parseSimCommand('/派 1450、1張湖11 說好')).toMatchObject({ team: [1, 4, 5, 10], plainWhy: '1張湖11 說好' });
    expect(parseSimCommand('/派 14501張湖11 說好')).toMatchObject({ team: [1, 4, 5, 10], plainWhy: '1張湖11 說好' });
  });

  it('a message full of spaces does not freeze the parser', () => {
    // LINE 一則可以有 5,000 字。以前這兩則就要算好幾秒，空白多一倍慢約 10 倍，整台伺服器跟著停住。
    const started = performance.now();
    expect(parseSimCommand(`/派 2390 成功湖2張${' '.repeat(1_500)}x`)).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 0, seat: 2 }], why: '張 x' });
    expect(parseSimCommand(`/湖 兩張${' '.repeat(300)}x 3`)).toMatchObject({ kind: 'usage', command: 'lake' });
    expect(performance.now() - started).toBeLessThan(1_000);
    // 空白、換行只是併成一格，讀法不變。
    expect(parseSimCommand('/派 2390\n兩張   湖  5\n說   好')).toEqual({ kind: 'propose', team: [2, 3, 9, 10], branches: [{ fails: 2, seat: 5 }], why: '說 好' });
  });

  it('the replies: 2-5＋湖 says which group was dropped; elsewhere the whole line stays the why', async () => {
    const choices: SimChoiceRow[] = [];
    const e = engine({ choiceSink: (r) => choices.push(...r) });
    const me: SimRequest = { platform: 'line', chatId: 'U8', userId: 'U8' };
    await say(e, '/模擬 M0000 2-5', me);
    const stuck = (await say(e, '/派 1450 湖112張湖5', me)) ?? '';
    expect(stuck).toContain('2-5＋湖：兩張湖 5家（沒答：成功、一張）');
    expect(stuck).toContain('（沒收：湖11：沒有 11 家）');
    const thirteen = (await say(e, '/派 1450 成功湖13張', me)) ?? '';
    expect(thirteen).toContain('湖還沒答：同一行重打');
    expect(thirteen).toContain('（沒收：成功湖13：沒有 13 家）');
    expect(await say(e, '/派 1450 成功湖:3', me)).toContain('2-5＋湖：成功湖 3家（沒答：一張、兩張）');
    // 2-5＋湖：寫錯的那一組不是為什麼，後面那一句才是。
    choices.length = 0;
    const mixed = (await say(e, '/派 1450 湖3 兩張湖5 說好', me)) ?? '';
    expect(mixed).toContain('2-5＋湖：兩張湖 5家（沒答：成功、一張）');
    expect(mixed).toContain('（沒收：湖3 沒寫哪種結果');
    expect(choices.map((r) => r.why)).toEqual(['說好', '說好']);
    // 群組不回顯打的座位。
    const g: SimRequest = { platform: 'line', chatId: 'G8', userId: 'A', shared: true };
    await say(e, '/模擬 M0000 2-5', g);
    const hidden = (await say(e, '/派 1450 湖112張湖5', g)) ?? '';
    expect(hidden).toContain('含湖：兩張');
    expect(hidden).toContain('（沒收：湖?：座位不對）');
    expect(hidden).not.toContain('11');
    // 不是 2-5＋湖 的題目（#585）：同一行有一組寫對的湖，整句還是為什麼（以前只存「說好」）；湖沒算照舊講。
    const other: SimRequest = { platform: 'line', chatId: 'U9', userId: 'U9' };
    await say(e, '/模擬 M0000 2-4', other);
    choices.length = 0;
    const plain = (await say(e, '/派 1450 湖3 兩張湖5 說好', other)) ?? '';
    expect(plain).toContain('你派 1450');
    expect(plain).toContain('（這題不是 2-5＋湖，湖沒算）');
    expect(plain).not.toContain('沒收');
    expect(choices.map((r) => r.why)).toEqual(['湖3 兩張湖5 說好']);
    choices.length = 0;
    await say(e, '/派 1450 2 張湖5 湖3 說好', other);
    expect(choices.map((r) => r.why)).toEqual(['2 張湖5 湖3 說好']);
    // 寫對的湖後面接一句：照舊只存那一句。
    choices.length = 0;
    await say(e, '/派 1450 成功湖3 隊外最可疑', other);
    expect(choices.map((r) => r.why)).toEqual(['隊外最可疑']);
    // Discord 填了 為什麼:：用填的那一句，不是隊伍那一格的整句。
    choices.length = 0;
    const cmd = simCommandFromInteraction({
      commandName: COMMANDS.SIM_PROPOSE,
      options: { getString: (n: string) => (n === SIM_OPTIONS.TEAM ? '1450 湖3 說好' : n === SIM_OPTIONS.WHY ? '保守' : null), getInteger: () => null },
    } as never)!;
    (await e.handle(cmd, other))?.commit();
    expect(choices.map((r) => r.why)).toEqual(['保守']);
  });

  it('/公布 of a lake exercise: 「你湖」 only for the one who laked; a co-answer or a co-answering viewer reads 「這題湖」', async () => {
    const lake = (viewer: boolean, answer: boolean) => formatReveal({
      exerciseId: 'M0000-L1', game: MID, seat: 10, answers: [], platform: 'line', coAnswer: viewer,
      lake: { holderSeat: 10, realTarget: 4, realRed: false, claim: 'good', mine: { target: 3, red: true, coAnswer: answer } },
    });
    expect(lake(false, false)).toContain('你湖 3家（紅）');
    expect(lake(true, false)).toContain('這題湖 3家（紅）');
    expect(lake(true, false)).not.toContain('你湖');
    expect(lake(false, true)).toContain('這題湖 3家（紅）');
    // 1 對 1 照舊。
    const e = engine();
    const me: SimRequest = { platform: 'line', chatId: 'U10', userId: 'U10' };
    await say(e, '/模擬 M0000 L1', me);
    await say(e, '/湖 3', me);
    expect(await say(e, '/公布', me)).toContain('你湖 3家（紅）');
  });
});

describe('the old /湖 全藍 3 (still accepted, never shown)', () => {
  it('reads one or more "result seat" pairs, then a why; plain /湖 is unchanged', () => {
    expect(parseSimCommand('/湖 全藍 3 他第一局怪')).toEqual({ kind: 'lake', seat: 3, branches: [{ fails: 0, seat: 3 }], why: '他第一局怪' });
    expect(parseSimCommand('/湖 1失敗 5 2失敗 7')).toEqual({ kind: 'lake', seat: 5, branches: [{ fails: 1, seat: 5 }, { fails: 2, seat: 7 }] });
    expect(parseSimCommand('/湖 兩張湖0、一張失敗:4 因為…')).toEqual({ kind: 'lake', seat: 4, branches: [{ fails: 1, seat: 4 }, { fails: 2, seat: 10 }], why: '因為...' });
    expect(parseSimCommand('／湖 0張失敗 9家')).toEqual({ kind: 'lake', seat: 9, branches: [{ fails: 0, seat: 9 }] });
    // 舊寫法照舊；`/湖 0 3` 不是分支（沒有「張／失敗」）。
    expect(parseSimCommand('/湖 7 他投票很怪')).toEqual({ kind: 'lake', seat: 7, why: '他投票很怪' });
    expect(parseSimCommand('/湖 0 3')).toMatchObject({ kind: 'usage', command: 'lake' });
    expect(parseSimCommand('/湖 全藍')).toBeNull();
    expect(parseBranchWord('1')).toBeNull();
    expect(parseBranchWord('兩張')).toBe(2);
    expect(parseBranchWord('沒失敗')).toBe(0);
    expect(parseBranchPicks('3 全藍')).toBeNull();
  });

  it('Discord: /湖 結果:… (old registrations) → the same branch command', () => {
    const it1 = (o: Record<string, string | number>) => simCommandFromInteraction({
      commandName: COMMANDS.SIM_LAKE,
      options: {
        getString: (name: string) => (o[name] === undefined ? null : String(o[name])),
        getInteger: (name: string) => (o[name] === undefined ? null : Number(o[name])),
      },
    } as never);
    expect(it1({ [SIM_OPTIONS.SEAT]: 3, [SIM_OPTIONS.RESULT]: '1' })).toEqual({ kind: 'lake', seat: 3, branches: [{ fails: 1, seat: 3 }] });
    expect(it1({ [SIM_OPTIONS.SEAT]: 0, [SIM_OPTIONS.RESULT]: '0', [SIM_OPTIONS.WHY]: '隊外最可疑' })).toEqual({ kind: 'lake', seat: 10, why: '隊外最可疑', branches: [{ fails: 0, seat: 10 }] });
    expect(it1({ [SIM_OPTIONS.SEAT]: 3 })).toEqual({ kind: 'lake', seat: 3 });
    expect(it1({ [SIM_OPTIONS.SEAT]: 3, [SIM_OPTIONS.RESULT]: '9' })).toEqual({ kind: 'usage', command: 'lake' });
  });
});

describe('which exercises get the lake step, and which results can happen', () => {
  it('only the 2-5 whose leader holds the first lake (0家)', () => {
    expect(lakeBranchApplies(MID, { decision: MID_25, seat: 10 })).toBe(true);
    const r24 = MID.proposals.find((p) => p.round === 2 && p.attempt === 4)!;
    expect(lakeBranchApplies(MID, { decision: r24.globalIndex, seat: r24.leaderSeat })).toBe(false);
    expect(lakeBranchApplies(MID, { decision: MID_25, seat: 10, lake: 0 })).toBe(false);
    expect(lakeBranchApplies({ ...MID, lakes: [] }, { decision: MID_25, seat: 10 })).toBe(false);
    expect(branchTargets()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('all three for a loyal 0家; no 2 張失敗 when the team cannot hold two reds (size, or what you know)', () => {
    expect(branchOptions(MID, 10, MID_25, [1, 4, 5, 10])).toEqual([0, 1, 2]);
    // 隊伍人數不夠：0家 自己是好人，隊上只剩 1 個可能是紅的人。
    expect(branchOptions(MID, 10, MID_25, [4, 10])).toEqual([0, 1]);
    expect(branchOptions(MID, 10, MID_25, [10])).toEqual([0]);
    // 0家 是梅林（看得到 5 7 9）：派的隊上沒有看到的紅，只剩莫德雷德可能在隊上 → 不出 2 張失敗。
    const merlin0 = parsedGame(simRow('T-0100', GAME_MID_TEXT, '753920', '1', '三藍活'));
    const d = merlin0.proposals.find((p) => p.round === 2 && p.attempt === 5)!.globalIndex;
    expect(branchOptions(merlin0, 10, d, [1, 2, 4, 10])).toEqual([0, 1]);
    expect(branchOptions(merlin0, 10, d, [1, 4, 5, 10])).toEqual([0, 1, 2]);
  });

  it('the hypothetical record: your team went, with that many fail cards, 0家 holds the lake (nothing after it)', () => {
    const g = branchGame(MID, MID_25, [2, 6, 8, 10], 2);
    expect(g.id).not.toBe(MID.id);
    expect(g.proposals).toHaveLength(MID_25 + 1);
    expect(g.proposals[MID_25]).toMatchObject({ teamSeats: [2, 6, 8, 10], wentOnMission: true });
    expect(g.quests.map((q) => [q.round, q.failCount, q.failed])).toEqual([[1, 0, false], [2, 2, true]]);
    expect(g.lakes.map((l) => [l.round, l.holderSeat])).toEqual([[2, 10]]);
    const obs = decisionObservation(g, 10, { kind: 'lake', lake: 0 });
    expect(obs.questHistory.at(-1)).toMatchObject({ round: 2, failCount: 2, result: 'fail' });
    expect(obs.lakeHistory).toEqual([]);
    expect(obs.voteHistory.at(-1)?.team).toEqual([2, 6, 8, 10].map(seatId));
  });

  it('同處境真人: first lakes grouped by (0家 role, fail cards), without this game', () => {
    expect(firstLakeFact(MID)).toEqual({ key: 'loyal|1', inTeam: true, red: false });
    // 3 局 M 裡拿掉這一局 → 2；百科那局 25 份都是 0 張失敗。
    expect(lakeHumanAggFor(BANK.games, MID, 'loyal', 1).agg).toEqual({ n: 2, inTeam: 2, red: 0 });
    expect(lakeHumanAggFor(BANK.games, MID, 'loyal', 0).agg.n).toBe(25);
    expect(lakeHumanAggFor(BANK.games, MID, 'loyal', 2).agg.n).toBe(0);
  });
});

describe('end to end: 1 對 1 (LINE)', () => {
  it('after /派 asks the three results, takes each, reveals yours + AI + humans + the real game, and records every pick', async () => {
    const rows: SimWhyRow[] = [];
    const choices: SimChoiceRow[] = [];
    const calls: AiCall[] = [];
    const e = engine({ answerSink: (r) => rows.push(...r), choiceSink: (r) => choices.push(...r), aiPicks: fakeAi(calls), aiLakeReason: () => ({ good: true, redShare: 0.6 }) });
    const me: SimRequest = { platform: 'line', chatId: 'U1', userId: 'U1' };
    const start = (await say(e, '/模擬 M0000 2-5', me)) ?? '';
    expect(start).toContain('【模擬瓦 M0000-2-5】');
    expect(start).toContain('這題是 2-5＋湖：派隊連湖一行答，例 /派 2390 成功湖3 一張湖2 兩張湖5 因為…');
    expect(start).not.toContain('/湖 全藍');
    // 打了 /湖（舊寫法、湖中題寫法）：回一行答的寫法。
    expect(await say(e, '/湖 全藍 3', me)).toContain('M0000-2-5 是 2-5＋湖：派隊連湖一行答，例 /派 2390 成功湖3 一張湖2 兩張湖5');
    expect(await say(e, '/湖 3', me)).toContain('是 2-5＋湖：派隊連湖一行答');
    // 只派隊：提示同一行重打（照你的隊、只列可能的結果）。
    const proposed = (await say(e, '/派 1450', me)) ?? '';
    expect(proposed).toContain('你派 1450');
    expect(proposed).toContain('湖還沒答：同一行重打 /派 1450 成功湖? 一張湖? 兩張湖?（可以只答幾種）');
    expect(proposed).not.toContain('/湖');
    expect(await say(e, '/派 1450 成功湖0', me)).toContain('（沒收：不能湖自己');
    const one = (await say(e, '/派 1450 成功湖3 隊外最可疑', me)) ?? '';
    expect(one).toContain('你派 1450');
    expect(one).toContain('2-5＋湖：成功湖 3家（沒答：一張、兩張）');
    // 每一次 /派 都是完整的一份答案（最後一次算數）：重打要把三種都寫上。
    const rest = (await say(e, '/派 1450 成功湖3 一張湖4 兩張湖5 隊外最可疑', me)) ?? '';
    expect(rest).toContain('2-5＋湖：成功湖 3家、一張湖 4家、兩張湖 5家');
    expect(rest).not.toContain('沒答');
    const reveal = (await say(e, '/公布', me)) ?? '';
    expect(reveal).toContain('【2-5＋湖：第 2 局結束後 0家 拿首湖】');
    expect(reveal).toContain('你（派 1450）：全藍 3家（紅）｜1 失敗 4家（好人）｜2 失敗 5家（紅）');
    expect(reveal).toContain('AI騎士（派 1450）會湖：全藍 4家（估紅 60%）｜1 失敗 4家（估紅 60%）｜2 失敗 4家（估紅 60%）');
    expect(reveal).toMatch(/同處境真人（0家・忠臣 的首湖[^）]*）：全藍（n=25，樣本少）湖隊內 \d+%・湖到紅 \d+%｜1 失敗（n=2，樣本少）湖隊內 100%・湖到紅 0%｜2 失敗 沒有樣本/u);
    expect(reveal).toContain('真人這一局：派 1450，第 2 局 1 張失敗；0家 湖 4家，說是好人（其實是好人）');
    // AI騎士 照每個分支的假想紀錄算（湖中題同一個解法），種子跟真的那一局分開。
    const lakeCalls = calls.filter((c) => c.point.kind === 'lake');
    expect(lakeCalls.map((c) => [c.seat, c.game.quests.at(-1)?.failCount, c.game.proposals.at(-1)?.teamSeats.join('')])).toEqual([[10, 0, '14510'], [10, 1, '14510'], [10, 2, '14510']]);
    expect(lakeCalls.every((c) => c.game.id.startsWith('M0000~'))).toBe(true);
    // 每一個選擇都記（作答紀錄 choiceSink，#504；沒寫為什麼也記），題型分得開；真人那一欄只有跟真人同一個結果（1 失敗）的那一列有。
    const branchChoices = choices.filter((r) => r.kind.startsWith('2-5＋湖'));
    expect(branchChoices.map((r) => [r.kind, r.answer, r.why, r.real, r.sameAsReal, r.type])).toEqual([
      ['2-5＋湖（全藍）', '3家（派 1450）', '隊外最可疑', '', undefined, '作答'],
      ['2-5＋湖（全藍）', '3家（派 1450）', '隊外最可疑', '', undefined, '作答'],
      ['2-5＋湖（1 失敗）', '4家（派 1450）', '隊外最可疑', '4家', true, '作答'],
      ['2-5＋湖（2 失敗）', '5家（派 1450）', '隊外最可疑', '', undefined, '作答'],
    ]);
    expect(branchChoices.every((r) => r.exerciseId === 'M0000-2-5' && r.seat === 10 && r.platform === 'line')).toBe(true);
    // 「為什麼」那一份（answerSink）跟其他答案一樣只收有寫理由的。
    const branchRows = rows.filter((r) => r.kind.startsWith('2-5＋湖'));
    // 最後一次 /派 那一份才算（每一種都帶那一次的理由）。
    expect(branchRows.map((r) => [r.kind, r.answer, r.why])).toEqual([
      ['2-5＋湖（全藍）', '3家（派 1450）', '隊外最可疑'],
      ['2-5＋湖（1 失敗）', '4家（派 1450）', '隊外最可疑'],
      ['2-5＋湖（2 失敗）', '5家（派 1450）', '隊外最可疑'],
    ]);
    expect(branchRows.every((r) => r.exerciseId === 'M0000-2-5' && r.seat === 10)).toBe(true);
  });

  it('the last /派 is the whole answer: lakes it leaves out are dropped, a team-only /派 clears them', async () => {
    const e = engine();
    const me: SimRequest = { platform: 'line', chatId: 'U5', userId: 'U5' };
    await say(e, '/模擬 M0000 2-5', me);
    await say(e, '/派 1450 成功湖3', me);
    await say(e, '/派 1450 一張湖4', me);
    const reveal = (await say(e, '/公布', me)) ?? '';
    expect(reveal).toContain('你（派 1450）：1 失敗 4家（好人）');
    expect(reveal).not.toContain('全藍 3家');
    await say(e, '/模擬 M0000 2-5', me);
    await say(e, '/派 1450 成功湖3 一張湖4', me);
    await say(e, '/派 2680', me);
    const cleared = (await say(e, '/公布', me)) ?? '';
    expect(cleared).not.toContain('全藍 3家');
    expect(cleared).not.toContain('1 失敗 4家（好人）｜');
    expect(cleared).toContain('你（派 2680）：還沒湖');
  });

  it('a red-proof team gets no 2 張失敗 question, and answering it is refused', async () => {
    // 0家 是梅林的同一局（看得到 5 7 9）：派 1240 時隊上可能是紅的只有莫德雷德。
    const merlinBank = fixtureBank();
    const merlin0 = parsedGame(simRow('T-0100', GAME_MID_TEXT, '753920', '1', '三藍活'));
    const g = { ...merlin0, id: 'Q0000' } as SimGame;
    const bank = { ...merlinBank, games: [...merlinBank.games, g], byId: new Map([...merlinBank.byId, ['Q0000', merlinBank.games.length]]) };
    const e2 = engine({ bank: async () => bank });
    const m: SimRequest = { platform: 'line', chatId: 'U3', userId: 'U3' };
    expect(await say(e2, '/模擬 Q0000 2-5', m)).toContain('這題是 2-5＋湖');
    const p2 = (await say(e2, '/派 1240', m)) ?? '';
    expect(p2).toContain('同一行重打 /派 1240 成功湖? 一張湖?（');
    expect(p2).not.toContain('兩張湖?');
    expect(await say(e2, '/派 1240 兩張湖3', m)).toContain('出不了兩張失敗');
    // 一行寫三組：能收的照收，出不了的那一組另外講。
    const mixed = (await say(e2, '/派 1240 成功湖3 一張湖4 兩張湖5', m)) ?? '';
    expect(mixed).toContain('2-5＋湖：成功湖 3家、一張湖 4家');
    expect(mixed).not.toContain('沒答');
    expect(mixed).toContain('（沒收：照你知道的，你派的 1240 出不了兩張失敗');
    // 舊寫法照收。
    expect(await say(e2, '/湖 2失敗 3', m)).toContain('出不了兩張失敗');
  });

  it('other exercises: a lake quiz refuses a result; a non-2-5 proposal still says it is not a lake quiz', async () => {
    const e = engine();
    const me: SimRequest = { platform: 'line', chatId: 'U4', userId: 'U4' };
    await say(e, '/模擬 M0000 2-4', me);
    expect(await say(e, '/湖 全藍 3', me)).toContain('不是湖中題');
    // 不是 2-5＋湖 的派票題寫了湖：派隊照收，講明湖沒算。
    const p = (await say(e, '/派 1450 成功湖3', me)) ?? '';
    expect(p).toContain('你派 1450');
    expect(p).toContain('（這題不是 2-5＋湖，湖沒算）');
    await say(e, '/模擬 M0000 L1', me);
    expect(await say(e, '/湖 全藍 3', me)).toContain('不是 2-5＋湖');
    expect(await say(e, '/湖 3', me)).toContain('你湖 3家');
  });
});

describe('end to end: group (LINE ack only, Discord private replies)', () => {
  it('LINE group: acks without echoing, everyone listed at /公布, AI for each team', async () => {
    const calls: AiCall[] = [];
    const e = engine({ aiPicks: fakeAi(calls, 7) });
    const a: SimRequest = { platform: 'line', chatId: 'G1', userId: 'A', shared: true };
    const b: SimRequest = { ...a, userId: 'B' };
    await say(e, '/模擬 M0000 2-5', a);
    const ackA = (await say(e, '/派 1450', a)) ?? '';
    expect(ackA).toContain('收到');
    // 群組裡不回顯隊伍：提示用「座位」。
    expect(ackA).toContain('湖還沒答：同一行重打 /派 座位 成功湖? 一張湖? 兩張湖?');
    expect(ackA).not.toContain('1450');
    const ack = (await say(e, '/派 1450 成功湖3 因為…', a)) ?? '';
    expect(ack).toContain('收到（第 1 位作答，第 2 次作答，最後一次算數）');
    expect(ack).toContain('含湖：成功');
    expect(ack).not.toContain('3家');
    // 沒收的湖：群組裡只說哪幾種，不寫原因（原因裡有隊伍）。
    const own = (await say(e, '/派 2680 一張湖2 兩張湖0', b)) ?? '';
    expect(own).toContain('含湖：一張');
    expect(own).toContain('（沒收：兩張）');
    expect(own).not.toContain('2680');
    const reveal = (await say(e, '/公布', a)) ?? '';
    expect(reveal).toContain('第1位（派 1450）：全藍 3家（紅）');
    expect(reveal).toContain('第2位（派 2680）：1 失敗 2家（好人）');
    expect(reveal).toContain('AI騎士（派 1450）會湖：');
    expect(reveal).toContain('AI騎士（派 2680）會湖：');
  });

  it('Discord: the prompts use /派 隊伍: in one line', async () => {
    const e = engine();
    const d: SimRequest = { platform: 'discord', chatId: 'CH9', userId: 'D1', shared: true, privateReply: true, explicit: true };
    const start = (await say(e, '/模擬 M0000 2-5', d)) ?? '';
    expect(start).toContain(`例 /${COMMANDS.SIM_PROPOSE} ${SIM_OPTIONS.TEAM}:2390 成功湖3 一張湖2 兩張湖5 ${SIM_OPTIONS.WHY}:…`);
    const proposed = (await say(e, '/派 1450', d)) ?? '';
    expect(proposed).toContain(`同一行重打 /${COMMANDS.SIM_PROPOSE} ${SIM_OPTIONS.TEAM}:1450 成功湖? 一張湖? 兩張湖?`);
    expect(proposed).not.toContain(SIM_OPTIONS.RESULT);
    const cmd = simCommandFromInteraction({
      commandName: COMMANDS.SIM_PROPOSE,
      options: { getString: (n: string) => (n === SIM_OPTIONS.TEAM ? '1450 兩張湖9' : null), getInteger: () => null },
    } as never)!;
    const r = await e.handle(cmd, d);
    r?.commit();
    expect(r?.text).toContain('2-5＋湖：兩張湖 9家（沒答：成功、一張）');
    // 還沒重新註冊的舊 /湖 結果: 照收。
    const old = simCommandFromInteraction({
      commandName: COMMANDS.SIM_LAKE,
      options: { getString: (n: string) => (n === SIM_OPTIONS.RESULT ? '1' : null), getInteger: () => 4 },
    } as never)!;
    const r2 = await e.handle(old, d);
    r2?.commit();
    expect(r2?.text).toContain('1 失敗湖 4家');
  });

  it('help shows only the one-line form', async () => {
    const { SIM_HELP_TEXT, SIM_HELP_TEXT_DISCORD } = await import('../bots/simulation/replies');
    expect(SIM_HELP_TEXT).toContain('/派 2390 成功湖3 一張湖2 兩張湖5 因為…');
    expect(SIM_HELP_TEXT_DISCORD).toContain(`/${COMMANDS.SIM_PROPOSE} ${SIM_OPTIONS.TEAM}:2390 成功湖3 一張湖2 兩張湖5`);
    for (const t of [SIM_HELP_TEXT, SIM_HELP_TEXT_DISCORD]) {
      expect(t).not.toMatch(/\/湖 全藍|1失敗/u);
      expect(t).not.toContain(`${SIM_OPTIONS.RESULT}:`);
    }
  });
});

describe('saved exercises: the new field round-trips, old saves still load', () => {
  const base = {
    key: 'line:abc:def', chatKey: 'line:abc', exerciseId: 'M0000-2-5', gameId: 'M0000', seat: 10, role: 'loyal',
    decision: MID_25, cursor: 12, answers: [[MID_25, [{ team: [1, 4, 5, 10], coAnswer: false, by: 'line:u1' }]]],
    phase: 'answered', startedAt: 1, lastActiveAt: 2, version: 3,
  };

  it('reads branchLakes; a save from before this change (no field) reads the same as before', () => {
    const old = parseStoredSession(base);
    expect(old).not.toBeNull();
    expect(old?.branchLakes).toBeUndefined();
    const withBranches = parseStoredSession({ ...base, branchLakes: [{ fails: 2, target: 5, team: [1, 4, 5, 10], coAnswer: false, by: 'line:u1', why: 'x' }] });
    expect(withBranches?.branchLakes).toEqual([{ fails: 2, target: 5, team: [1, 4, 5, 10], coAnswer: false, by: 'line:u1', why: 'x' }]);
    expect(parseStoredSession({ ...base, branchLakes: [{ fails: 3, target: 5, team: [1], coAnswer: false }] })).toBeNull();
  });

  it('the whole file survives a restart with branch answers in it', () => {
    const s = parseStoredSession({ ...base, branchLakes: [{ fails: 0, target: 3, team: [1, 4, 5, 10], coAnswer: false, by: 'line:u1', why: '隊外' }] }) as SimSession;
    const text = snapshotToFileText({ sessions: [s], ended: [], closed: [], noticed: [], events: [] }, 10);
    const back = snapshotFromFile(JSON.parse(text));
    expect(back).not.toBe('version');
    if (back === 'version') return;
    expect(back.dropped).toBe(0);
    expect(back.snapshot.sessions[0].branchLakes).toEqual([{ fails: 0, target: 3, team: [1, 4, 5, 10], coAnswer: false, by: 'line:u1', why: '隊外' }]);
    expect(whyRowsOf(MID, back.snapshot.sessions[0], 5).map((r) => [r.kind, r.answer])).toEqual([[branchKindLabel(0), '3家（派 1450）']]);
  });
});

describe('the mid fixture is what the comments say', () => {
  it('2-5 by 0家, 1 張失敗, lake 0>4', () => {
    const g = parsedGame(midRow());
    const p = g.proposals[MID_25];
    expect([p.round, p.attempt, p.leaderSeat, p.teamSeats.join(',')]).toEqual([2, 5, 10, '1,4,5,10']);
    expect(g.quests.find((q) => q.round === 2)?.failCount).toBe(1);
    expect([g.lakes[0].holderSeat, g.lakes[0].targetSeat]).toEqual([10, 4]);
  });
});
