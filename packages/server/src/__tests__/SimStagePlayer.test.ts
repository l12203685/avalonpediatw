/**
 * 玩家局面題（站長 2026-12-10：「模擬瓦加一個 /模擬 {n-x} {玩家}」）：`/模擬 3-2 HAO` = 那位玩家當隊長派第 3 局第 2 次的真實局面，
 * /公布 看他實際怎麼派。條件跟玩家題（`/模擬 派西 HAO`，SimPlayerQuiz.test.ts）一樣：只出常客局、第 n 局至少 (n-1)/2 紅。
 * 題庫是編的（fixtures/simGames.ts），暱稱是測試用的假名。
 *
 * 編的局（百科那局）：第 1 局失敗、第 2～4 局成功；2家＝派西維爾，6家、8家＝忠臣，5家＝莫甘娜。
 *   2家當隊長：1-2、3-2；6家：2-1、4-2；8家：2-3；5家：1-5（強制出發）、4-1。
 *   第 4 局開始前只有 1 紅（要 2 紅）→ 4-1、4-2 不出。
 */
import { describe, expect, it } from 'vitest';
import { parseSimCommand, parseStageWord, playerNameToken } from '../bots/simulation/commands';
import { selectPlayerSpot } from '../bots/simulation/scenario';
import { selectStart } from '../bots/simulation/spotValue';
import { SimEngine } from '../bots/simulation/session';
import { SIM_HELP_TEXT, SIM_HELP_TEXT_DISCORD, START_USAGE, noPlayerSpotText } from '../bots/simulation/replies';
import { simCommandFromInteraction } from '../bots/simulation/discordCommand';
import { SIM_OPTIONS } from '../bots/discord/config';
import { fixtureBank } from './fixtures/simGames';

const NAMES = ['Amy', 'Bob', 'Cat', 'Dan', 'Eve', 'Fox', 'Gus', 'Hal', 'Ivy', 'Jon'];
const BASE = fixtureBank();
const names = new Map<number, string[]>();
BASE.games.forEach((g, i) => { if (g.id.startsWith('W')) names.set(i, NAMES); });
const BANK = { ...BASE, names };

const USAGE = { kind: 'usage', command: 'start' };
const at = (round: number, attempt: number): { round: number; attempt: number } => ({ round, attempt });
const where = (r: ReturnType<typeof selectPlayerSpot>): string => {
  if (!r.ok || !r.stage) throw new Error('expected a spot');
  return `${r.seat}@${r.stage.round}-${r.stage.attempt}`;
};
/** 跟 SimBank.test.ts 的 ALLOWED 同一組字元。 */
const ALLOWED = /^[\p{Script=Han}0-9A-Za-z :\u3000\n①②③④—・｜、，。：；（）()「」【】＋＞＝→✓✗…*%/／\-+.<>=`?]+$/u;

describe('/模擬 n-x 玩家 parsing (LINE text)', () => {
  it('reads stage + nickname, any attempt 1-1～5-5, full-width and spaced dashes included', () => {
    expect(parseSimCommand('/模擬 3-2 HAO')).toEqual({ kind: 'start', player: 'HAO', stage: at(3, 2) });
    expect(parseSimCommand('/模擬 3-5 HAO')).toEqual({ kind: 'start', player: 'HAO', stage: at(3, 5) });
    expect(parseSimCommand('／模擬　１－１　阿華')).toEqual({ kind: 'start', player: '阿華', stage: at(1, 1) });
    expect(parseSimCommand('/模擬 3 - 2 HAO')).toEqual({ kind: 'start', player: 'HAO', stage: at(3, 2) });
    expect(parseSimCommand('/模擬 5~5 hao')).toEqual({ kind: 'start', player: 'hao', stage: at(5, 5) });
  });

  it('a role may be added before the nickname, on either side of the stage', () => {
    expect(parseSimCommand('/模擬 3-2 派西 HAO')).toEqual({ kind: 'start', role: 'percival', player: 'HAO', stage: at(3, 2) });
    expect(parseSimCommand('/模擬 派西 3-2 HAO')).toEqual({ kind: 'start', role: 'percival', player: 'HAO', stage: at(3, 2) });
    expect(parseSimCommand('/模擬 3-5 紅 HAO')).toEqual({ kind: 'start', role: 'red', player: 'HAO', stage: at(3, 5) });
  });

  it('the nickname is always the last word; anything else is usage (never a silent guess)', () => {
    for (const text of [
      '/模擬 HAO 3-2', '/模擬 HAO 3-5', '/模擬 派西 HAO 3-2',
      // 以前 `派西 HAO 3-5`、`4局 派西 HAO` 會默默不管局面，出任何一次；現在回用法
      '/模擬 派西 HAO 3-5', '/模擬 4局 派西 HAO', '/模擬 4局 HAO', '/模擬 5局 HAO',
      '/模擬 3-2', '/模擬 派西 3-2', '/模擬 3-2 2', '/模擬 6-1 HAO', '/模擬 3-6 HAO', '/模擬 0-1 HAO',
      '/模擬 3-2 3-3 HAO', '/模擬 3-2 HAO ED', '/模擬 3-2 派西 梅林 HAO', '/模擬 3-2 刺殺', '/模擬 3-2 今天', '/模擬 3-2 湖1',
    ]) expect(parseSimCommand(text), text).toMatchObject(USAGE);
  });

  it('a stage word is never a nickname; parseStageWord reads exactly one n-x', () => {
    for (const s of ['1-1', '3-2', '5-5', '3－2', '3~2']) expect(playerNameToken(s), s).toBeNull();
    expect(parseStageWord('3-2')).toEqual(at(3, 2));
    expect(parseStageWord(' ５－１ ')).toEqual(at(5, 1));
    for (const s of ['', '3', '3-', '6-1', '3-0', '3-6', '4局', '湖1', '3-2 HAO', 'K7Q2M']) expect(parseStageWord(s), s).toBeNull();
  });

  it('a last word made only of role aliases and seat numbers stays a tail question (role + seat), not a nickname', () => {
    expect(parseSimCommand('/模擬 3-5 派西2')).toEqual({ kind: 'start', role: 'percival', seat: 2, midRound: 3 });
    expect(parseSimCommand('/模擬 3-5 7家梅林')).toEqual({ kind: 'start', role: 'merlin', seat: 7, midRound: 3 });
    expect(parseSimCommand('/模擬 3-5 梅林,7')).toEqual({ kind: 'start', role: 'merlin', seat: 7, midRound: 3 });
    expect(parseSimCommand('/模擬 2-5 忠臣3家')).toEqual({ kind: 'start', role: 'loyal', seat: 3, midRound: 2 });
    expect(parseSimCommand('/模擬 3－5 紅2')).toEqual({ kind: 'start', role: 'red', seat: 2, midRound: 3 });
    expect(parseSimCommand('/模擬 1~5 2梅林')).toEqual({ kind: 'start', role: 'merlin', seat: 2, midRound: 1 });
    // 落單的逗號、頓號照舊略過
    expect(parseSimCommand('/模擬 3-5 ,')).toEqual({ kind: 'start', midRound: 3 });
    expect(parseSimCommand('/模擬 3-5 、')).toEqual({ kind: 'start', midRound: 3 });
    // 不是尾派的局面字本來就不接角色、座位：回用法，不當暱稱去找人
    for (const text of ['/模擬 3-2 派西2', '/模擬 3-2 7家梅林', '/模擬 3-5 梅林 派西2', '/模擬 3-5 派西11']) expect(parseSimCommand(text), text).toMatchObject(USAGE);
    // 夾了別的字的才是暱稱
    expect(parseSimCommand('/模擬 3-5 HAO2')).toEqual({ kind: 'start', player: 'HAO2', stage: at(3, 5) });
    expect(parseSimCommand('/模擬 3-2 阿華7')).toEqual({ kind: 'start', player: '阿華7', stage: at(3, 2) });
  });

  it('leaves the existing forms alone', () => {
    expect(parseSimCommand('/模擬 派西 HAO')).toEqual({ kind: 'start', role: 'percival', player: 'HAO' });
    expect(parseSimCommand('/模擬 3-5')).toEqual({ kind: 'start', midRound: 3 });
    expect(parseSimCommand('/模擬 3-5 梅林')).toEqual({ kind: 'start', role: 'merlin', midRound: 3 });
    expect(parseSimCommand('/模擬 派西 3-5')).toEqual({ kind: 'start', role: 'percival', midRound: 3 });
    expect(parseSimCommand('/模擬 3-5派西')).toEqual({ kind: 'start', role: 'percival', midRound: 3 });
    expect(parseSimCommand('/模擬 3-5 2')).toEqual({ kind: 'start', seat: 2, midRound: 3 });
    expect(parseSimCommand('/模擬 4局 忠臣')).toEqual({ kind: 'start', role: 'loyal', midRound: 4, anyAttempt: true });
    expect(parseSimCommand('/模擬 5局')).toEqual({ kind: 'start', midRound: 5 });
    expect(parseSimCommand('/模擬 K7Q2M 3-2')).toEqual({ kind: 'start', exerciseId: 'K7Q2M-3-2' });
    expect(parseSimCommand('/模擬 湖1')).toEqual({ kind: 'start', lake: { fails: 1 } });
    expect(parseSimCommand('/模擬什麼時候可以玩')).toBeNull();
  });

  it('usage and help mention it, within the length limits', () => {
    expect(START_USAGE).toContain('/模擬 3-2 HAO');
    expect(SIM_HELP_TEXT).toContain('/模擬 3-2 HAO');
    expect(SIM_HELP_TEXT_DISCORD).toContain(`${SIM_OPTIONS.PLAYER}:3-2 HAO`);
    expect(SIM_HELP_TEXT_DISCORD).toContain(`${SIM_OPTIONS.STAGE}:3-5 ${SIM_OPTIONS.PLAYER}:HAO`);
    expect(SIM_HELP_TEXT.length).toBeLessThanOrEqual(1360);
    expect(SIM_HELP_TEXT_DISCORD.length).toBeLessThanOrEqual(1430);
  });
});

describe('Discord: 局面 + 玩家', () => {
  const cmd = (options: Record<string, string | number>): unknown => simCommandFromInteraction({
    commandName: '模擬',
    options: {
      getString: (name: string) => (typeof options[name] === 'string' ? (options[name] as string) : null),
      getInteger: (name: string) => (typeof options[name] === 'number' ? (options[name] as number) : null),
      getBoolean: () => null,
    },
  } as unknown as Parameters<typeof simCommandFromInteraction>[0]);
  const { ROLE, PLAYER, STAGE, SEAT } = SIM_OPTIONS;

  it('局面:3-5 玩家:HAO, or the stage written before the nickname (玩家:3-2 HAO); the role is optional', () => {
    expect(cmd({ [STAGE]: '3-5', [PLAYER]: 'HAO' })).toEqual({ kind: 'start', player: 'HAO', stage: at(3, 5) });
    expect(cmd({ [PLAYER]: '3-2 HAO' })).toEqual({ kind: 'start', player: 'HAO', stage: at(3, 2) });
    expect(cmd({ [ROLE]: '派西維爾', [PLAYER]: '3-2 HAO' })).toEqual({ kind: 'start', role: 'percival', player: 'HAO', stage: at(3, 2) });
    expect(cmd({ [ROLE]: '忠臣', [STAGE]: '3-5', [PLAYER]: 'ED' })).toEqual({ kind: 'start', role: 'loyal', player: 'ED', stage: at(3, 5) });
  });

  it('the other 局面 choices, two stages, a seat, or the nickname first → usage; the old forms are unchanged', () => {
    for (const o of [
      { [PLAYER]: 'HAO' },
      { [STAGE]: '4局', [PLAYER]: 'HAO' }, { [STAGE]: '5局', [PLAYER]: 'HAO' }, { [STAGE]: '刺殺', [PLAYER]: 'HAO' },
      { [STAGE]: '今天', [PLAYER]: 'HAO' }, { [ROLE]: '忠臣', [STAGE]: '湖1', [PLAYER]: 'HAO' },
      { [STAGE]: '3-5', [PLAYER]: '3-2 HAO' }, { [PLAYER]: 'HAO 3-2' }, { [PLAYER]: '4局 HAO' }, { [PLAYER]: '3-2 派西 HAO' },
      { [STAGE]: '3-5', [PLAYER]: 'HAO', [SEAT]: 3 }, { [PLAYER]: '3-2 12' },
    ]) expect(cmd(o), JSON.stringify(o)).toMatchObject(USAGE);
    expect(cmd({ [ROLE]: '派西維爾', [PLAYER]: 'HAO' })).toEqual({ kind: 'start', role: 'percival', player: 'HAO' });
    expect(cmd({ [STAGE]: '3-5' })).toEqual({ kind: 'start', midRound: 3 });
    expect(cmd({ [STAGE]: '3-5', [ROLE]: '梅林' })).toEqual({ kind: 'start', role: 'merlin', midRound: 3 });
  });
});

describe('selectPlayerSpot with a stage', () => {
  it('picks only that proposal of that player (any rng), with or without a role, case-insensitively', () => {
    for (const rng of [0, 0.3, 0.6, 0.99]) {
      expect(where(selectPlayerSpot(BANK, 'bob', undefined, () => rng, undefined, at(3, 2)))).toBe('2@3-2');
      expect(where(selectPlayerSpot(BANK, 'ＢＯＢ', 'percival', () => rng, undefined, at(1, 2)))).toBe('2@1-2');
      expect(where(selectPlayerSpot(BANK, 'bob', 'blue', () => rng, undefined, at(3, 2)))).toBe('2@3-2');
      expect(where(selectPlayerSpot(BANK, 'EVE', undefined, () => rng, undefined, at(1, 5)))).toBe('5@1-5');
      expect(where(selectPlayerSpot(BANK, 'hal', 'loyal', () => rng, undefined, at(2, 3)))).toBe('8@2-3');
    }
  });

  it('he never led that proposal → no-player-spot with the stages he does have (sorted)', () => {
    expect(selectPlayerSpot(BANK, 'bob', undefined, () => 0, undefined, at(2, 1)))
      .toEqual({ ok: false, reason: 'no-player-spot', name: 'Bob', at: { stage: at(2, 1), has: [at(1, 2), at(3, 2)] } });
    // 別人派的 3-2：Fox 坐在那一局，但不是他派 → 不出（要的是「他當隊長」）
    expect(selectPlayerSpot(BANK, 'fox', undefined, () => 0, undefined, at(3, 2)))
      .toEqual({ ok: false, reason: 'no-player-spot', name: 'Fox', at: { stage: at(3, 2), has: [at(2, 1)] } });
  });

  it('the red-not-behind rule still applies: Fox led 4-2 with only 1 red before round 4 → not offered', () => {
    expect(selectPlayerSpot(BANK, 'fox', undefined, () => 0, undefined, at(4, 2)))
      .toEqual({ ok: false, reason: 'no-player-spot', name: 'Fox', at: { stage: at(4, 2), has: [at(2, 1)] } });
  });

  it('role + stage that never happened lists the stages for that role; no spot at all for the role → empty list', () => {
    expect(selectPlayerSpot(BANK, 'bob', 'percival', () => 0, undefined, at(2, 1)))
      .toEqual({ ok: false, reason: 'no-player-spot', name: 'Bob', role: 'percival', at: { stage: at(2, 1), has: [at(1, 2), at(3, 2)] } });
    expect(selectPlayerSpot(BANK, 'bob', 'merlin', () => 0, undefined, at(3, 2)))
      .toEqual({ ok: false, reason: 'no-player-spot', name: 'Bob', role: 'merlin', at: { stage: at(3, 2), has: [] } });
  });

  it('unknown nickname → no-player; only non-regular tables → casualOnly (same as the role form)', () => {
    expect(selectPlayerSpot(BANK, 'Zed', undefined, () => 0, undefined, at(3, 2))).toEqual({ ok: false, reason: 'no-player' });
    expect(selectPlayerSpot({ ...BANK, regulars: new Set<number>() }, 'bob', undefined, () => 0, undefined, at(3, 2)))
      .toEqual({ ok: false, reason: 'no-player-spot', name: 'Bob', casualOnly: true });
    // 常客局照舊只出常客局：把 Bob 的第一局以外都當常客局
    const firstNamed = [...names.keys()][0];
    const others = new Set([...names.keys()].filter((gi) => gi !== firstNamed));
    const r = selectPlayerSpot({ ...BANK, regulars: others }, 'bob', undefined, () => 0, undefined, at(3, 2));
    if (others.size > 0) expect(r.ok && others.has(r.game)).toBe(true);
    else expect(r).toMatchObject({ ok: false, casualOnly: true });
  });

  it('avoid-recent works the same way as the role form: a recently asked game is skipped when another one fits', () => {
    const fits = [...names.keys()];
    if (fits.length < 2) return;
    const first = selectPlayerSpot(BANK, 'bob', undefined, () => 0, undefined, at(3, 2));
    if (!first.ok) throw new Error('expected a spot');
    const avoid = { games: new Set([BANK.games[first.game].id]), spots: new Set<string>() };
    const second = selectPlayerSpot(BANK, 'bob', undefined, () => 0, avoid, at(3, 2));
    expect(second.ok && second.game !== first.game).toBe(true);
    expect(where(second)).toBe('2@3-2');
  });

  it('is reachable through selectStart without a role (not treated as a bare /模擬), and the role form is unchanged', () => {
    for (const rng of [0, 0.5, 0.99]) {
      expect(where(selectStart(BANK, { player: 'bob', stage: at(3, 2) }, () => rng))).toBe('2@3-2');
      expect(where(selectStart(BANK, { role: 'percival', player: 'bob', stage: at(1, 2) }, () => rng))).toBe('2@1-2');
    }
    expect(selectPlayerSpot(BANK, 'bob', 'merlin', () => 0)).toEqual({ ok: false, reason: 'no-player-spot', name: 'Bob', role: 'merlin' });
    expect(['2@1-2', '2@3-2']).toContain(where(selectStart(BANK, { role: 'percival', player: 'bob' }, () => 0)));
  });
});

describe('replies', () => {
  it('no such stage: one line, the stages he has, only allowed characters', () => {
    const listed = noPlayerSpotText('Bob', undefined, false, undefined, { stage: at(2, 1), has: [at(1, 2), at(3, 2)] });
    expect(listed).toBe('Bob 沒有輪到他派 2-1（第 2 局第 1 次）、紅方沒落後的局面（第 n 局至少要 (n-1)/2 紅）。他有的局面：1-2、3-2。');
    expect(noPlayerSpotText('Bob', 'percival', false, undefined, { stage: at(2, 1), has: [at(1, 2)] }))
      .toBe('Bob 沒有當派西維爾、輪到他派 2-1（第 2 局第 1 次）、紅方沒落後的局面（第 n 局至少要 (n-1)/2 紅）。他當派西維爾有的局面：1-2。');
    expect(noPlayerSpotText('Bob', 'merlin', false, undefined, { stage: at(3, 2), has: [] }))
      .toBe('Bob 沒有當梅林、輪到他派 3-2（第 3 局第 2 次）、紅方沒落後的局面（第 n 局至少要 (n-1)/2 紅）。換個角色試試。');
    expect(noPlayerSpotText('Bob', undefined, false, undefined, { stage: at(3, 2), has: [] }))
      .toBe('Bob 沒有輪到他派 3-2（第 3 局第 2 次）、紅方沒落後的局面（第 n 局至少要 (n-1)/2 紅）。換一位玩家試試。');
    // 25 個局面全列也不長
    const all = Array.from({ length: 25 }, (_, i) => at(Math.floor(i / 5) + 1, (i % 5) + 1)).filter((s) => !(s.round === 5 && s.attempt === 5));
    const longest = noPlayerSpotText('長'.repeat(20), 'percival', false, undefined, { stage: at(5, 5), has: all });
    expect(longest.length).toBeLessThanOrEqual(300);
    for (const t of [listed, longest]) expect(ALLOWED.test(t)).toBe(true);
  });

  it('the casual-only and the plain role replies are unchanged', () => {
    expect(noPlayerSpotText('Bob', 'merlin')).toBe('Bob 沒有當梅林派隊、紅方沒落後的局面（第 n 局至少要 (n-1)/2 紅），換個角色試試。');
    expect(noPlayerSpotText('Bob', undefined, true, undefined, { stage: at(3, 2), has: [] })).toContain('都不是常客局');
  });
});

describe('engine: 開題、答題、公布', () => {
  const engine = (bank = BANK): SimEngine => new SimEngine({ bank: async () => bank, now: () => 1_000_000_000, random: () => () => 0, avoidRecent: false });
  const REQ = { platform: 'line' as const, chatId: 'U-chat', userId: 'U1' };
  const say = async (e: SimEngine, text: string): Promise<string> => {
    const r = await e.handleText(text, REQ);
    if (!r) throw new Error('no reply');
    r.commit();
    return r.text;
  };

  it('starts at that proposal of that player and /公布 prints what he really proposed', async () => {
    const e = engine();
    const start = await say(e, '/模擬 3-2 bob');
    expect(start).toContain('【模擬瓦 W0000-3-2】');
    expect(start.length).toBeLessThanOrEqual(1800);
    expect(await say(e, '/派 1469')).toBeTruthy();
    const reveal = await say(e, '/公布');
    expect(reveal).toContain('真人 Bob（2家・派西維爾）實際派 1257，被否決（第 3 局第 2 次）');
    expect(reveal.length).toBeLessThanOrEqual(1800);
  });

  it('role + stage + player works the same way', async () => {
    const e = engine();
    expect(await say(e, '/模擬 派西 1-2 bob')).toContain('【模擬瓦 W0000-1-2】');
    expect(await say(e, '/公布')).toContain('真人 Bob（2家・派西維爾）實際派 279，被否決（第 1 局第 2 次）');
  });

  it('fixed replies: no such stage (lists his stages), unknown nickname (not echoed), nickname first (usage)', async () => {
    const e = engine();
    expect(await say(e, '/模擬 2-1 bob')).toBe('Bob 沒有輪到他派 2-1（第 2 局第 1 次）、紅方沒落後的局面（第 n 局至少要 (n-1)/2 紅）。他有的局面：1-2、3-2。');
    const unknown = await say(e, '/模擬 3-2 Zedd');
    expect(unknown).toContain('找不到這位玩家');
    expect(unknown).not.toContain('Zedd');
    const usage = await say(e, '/模擬 bob 3-2');
    expect(usage).toContain('/模擬 3-2 HAO');
    expect(usage).not.toContain('bob');
  });

  it('only non-regular tables → the regular-table reply, not the stage one', async () => {
    const e = engine({ ...BANK, regulars: new Set<number>() } as typeof BANK);
    expect(await say(e, '/模擬 3-2 bob')).toContain('Bob 出現的局都不是常客局');
  });

  it('a stage question without a player is still the old tail question (no 真人 line)', async () => {
    const e = engine();
    await say(e, '/模擬 派西 2');
    expect(await say(e, '/公布')).not.toContain('實際派');
  });
});
