/**
 * 玩家題（站長 2026-12-09）：`/模擬 派西 HAO`、`/模擬 忠臣 ED` = 那位玩家當那個角色、輪到他派隊的真實局面，
 * 而且第 n 局至少 (n-1)/2 紅（scenario.playerSpotCondition；2026-12-10 起就是出題標準 spotStandard：第 3 局只出藍紅／紅紅的 3-5）。
 * 題庫是編的（fixtures/simGames.ts），暱稱是測試用的假名。
 *
 * 編的局（百科那局）：第 1 局失敗、第 2～4 局成功；2家＝派西維爾，6家、8家＝忠臣，5家＝莫甘娜。
 *   2家當隊長：1-2、3-2；6家：2-1、4-2；8家：2-3；5家：1-5（強制出發）、4-1。
 *   第 n 局開始前失敗數：第 1 局 0、第 2～4 局 1 → 第 4 局不夠（要 2 紅）；第 3 局是「紅藍」（第 2 局成功），
 *   2026-12-10 的出題標準不出（3-2 也不是 3-5）；第 1、2 局都符合。
 */
import { describe, expect, it } from 'vitest';
import { parseSimCommand } from '../bots/simulation/commands';
import { playerSpotCondition, selectPlayerSpot, failsBeforeRound } from '../bots/simulation/scenario';
import { selectStart } from '../bots/simulation/spotValue';
import { SimEngine } from '../bots/simulation/session';
import { SIM_HELP_TEXT, SIM_HELP_TEXT_DISCORD, START_USAGE } from '../bots/simulation/replies';
import { simCommandFromInteraction } from '../bots/simulation/discordCommand';
import { SIM_OPTIONS } from '../bots/discord/config';
import { fixtureBank } from './fixtures/simGames';

const NAMES = ['Amy', 'Bob', 'Cat', 'Dan', 'Eve', 'Fox', 'Gus', 'Hal', 'Ivy', 'Jon'];
const BASE = fixtureBank();
// 每一份百科那局（W…）都配上同一組暱稱；短的那局（S0000）沒有名字。
const names = new Map<number, string[]>();
BASE.games.forEach((g, i) => { if (g.id.startsWith('W')) names.set(i, NAMES); });
const BANK = { ...BASE, names };

const stageOf = (r: ReturnType<typeof selectPlayerSpot>): string => {
  if (!r.ok || !r.stage) throw new Error('expected a spot');
  return `${r.stage.round}-${r.stage.attempt}`;
};

describe('playerSpotCondition: 第 n 局至少 (n-1)/2 紅（出題標準 spotStandard）', () => {
  it('on the wiki game (紅藍藍藍): 第 1、2 局 yes, 第 3 局 (紅藍) and 第 4 局 (one red) no', () => {
    const g = BANK.games[0];
    const ok = g.proposals.filter((p) => playerSpotCondition(g, p.globalIndex)).map((p) => p.round);
    expect([...new Set(ok)]).toEqual([1, 2]);
    expect(ok.length).toBe(g.proposals.filter((p) => p.round <= 2).length);
  });

  it('failsBeforeRound counts failed missions before that round only', () => {
    const g = BANK.games[0];
    expect([1, 2, 3, 4].map((r) => failsBeforeRound(g, r))).toEqual([0, 1, 1, 1]);
  });
});

describe('selectPlayerSpot', () => {
  it('picks only the player\'s own proposals that pass the condition (any rng), case-insensitively', () => {
    for (const rng of [0, 0.3, 0.6, 0.99]) {
      const a = selectPlayerSpot(BANK, 'Bob', 'percival', () => rng);
      expect(a.ok && a.seat).toBe(2);
      expect(stageOf(a)).toBe('1-2'); // 3-2 是紅藍之後、也不是 3-5：出題標準不出
      expect(stageOf(selectPlayerSpot(BANK, 'fox', 'loyal', () => rng))).toBe('2-1'); // 6家的 4-2 紅不夠，不出
      expect(stageOf(selectPlayerSpot(BANK, 'ＨＡＬ', 'loyal', () => rng))).toBe('2-3'); // 全形大寫也算同一個人
    }
  });

  it('紅／藍 pick by camp: 5家 is red, so 紅 finds Eve and 藍 does not', () => {
    const red = selectPlayerSpot(BANK, 'eve', 'red', () => 0);
    expect(red.ok && red.seat).toBe(5);
    expect(['1-5', '4-1']).toContain(stageOf(red));
    // 4-1 要 2 紅、只有 1 紅，所以只剩 1-5
    for (const rng of [0, 0.5, 0.99]) expect(stageOf(selectPlayerSpot(BANK, 'eve', 'red', () => rng))).toBe('1-5');
    expect(selectPlayerSpot(BANK, 'eve', 'blue', () => 0)).toMatchObject({ ok: false, reason: 'no-player-spot', name: 'Eve' });
  });

  it('a known player without a qualifying spot → no-player-spot with the bank\'s spelling; an unknown nickname → no-player', () => {
    expect(selectPlayerSpot(BANK, 'bob', 'merlin', () => 0)).toEqual({ ok: false, reason: 'no-player-spot', name: 'Bob', role: 'merlin' });
    expect(selectPlayerSpot(BANK, 'Zed', 'percival', () => 0)).toEqual({ ok: false, reason: 'no-player' });
    expect(selectPlayerSpot({ ...BANK, names: undefined }, 'Bob', 'percival', () => 0)).toEqual({ ok: false, reason: 'no-player' });
  });

  it('is reachable through selectStart (used by the engine)', () => {
    expect(selectStart(BANK, { role: 'percival', player: 'bob' }, () => 0)).toMatchObject({ ok: true, seat: 2 });
  });
});

describe('/模擬 角色 玩家 parsing', () => {
  it('reads role + nickname', () => {
    expect(parseSimCommand('/模擬 派西 HAO')).toEqual({ kind: 'start', role: 'percival', player: 'HAO' });
    expect(parseSimCommand('/模擬 忠臣 ED')).toEqual({ kind: 'start', role: 'loyal', player: 'ED' });
    expect(parseSimCommand('／模擬　派西維爾　hao')).toEqual({ kind: 'start', role: 'percival', player: 'hao' });
    expect(parseSimCommand('/模擬 紅 阿華')).toEqual({ kind: 'start', role: 'red', player: '阿華' });
  });

  it('leaves every existing form alone', () => {
    expect(parseSimCommand('/模擬')).toEqual({ kind: 'start' });
    expect(parseSimCommand('/模擬 派西 2')).toEqual({ kind: 'start', role: 'percival', seat: 2 });
    expect(parseSimCommand('/模擬 2 派西')).toEqual({ kind: 'start', role: 'percival', seat: 2 });
    expect(parseSimCommand('/模擬 派西 2家')).toEqual({ kind: 'start', role: 'percival', seat: 2 });
    expect(parseSimCommand('/模擬 派西 0')).toEqual({ kind: 'start', role: 'percival', seat: 10 });
    expect(parseSimCommand('/模擬 紅')).toEqual({ kind: 'start', role: 'red' });
    expect(parseSimCommand('/模擬 3-5 梅林')).toEqual({ kind: 'start', role: 'merlin', midRound: 3 });
    expect(parseSimCommand('/模擬 派西 3-5')).toEqual({ kind: 'start', role: 'percival', midRound: 3 });
    expect(parseSimCommand('/模擬 4局 忠臣')).toMatchObject({ kind: 'start', role: 'loyal', midRound: 4, anyAttempt: true });
    expect(parseSimCommand('/模擬 湖')).toEqual({ kind: 'start', lake: { fails: null } });
    expect(parseSimCommand('/模擬 派西 湖')).toMatchObject({ kind: 'usage', command: 'start' });
    expect(parseSimCommand('/模擬 刺殺')).toEqual({ kind: 'start', special: 'assassin' });
    expect(parseSimCommand('/模擬 今天')).toEqual({ kind: 'start', special: 'today' });
    expect(parseSimCommand('/模擬 K7Q2M')).toEqual({ kind: 'start', gameId: 'K7Q2M' });
    expect(parseSimCommand('/模擬 K7Q2M 3-5')).toEqual({ kind: 'start', exerciseId: 'K7Q2M-3-5' });
    expect(parseSimCommand('/模擬 題 K7Q2M-4')).toEqual({ kind: 'start', exerciseId: 'K7Q2M-4' });
    expect(parseSimCommand('/模擬 說明')).toEqual({ kind: 'help' });
    expect(parseSimCommand('/模擬 派西 說明')).toMatchObject({ kind: 'usage', command: 'start' });
    expect(parseSimCommand('/模擬什麼時候可以玩')).toBeNull();
  });

  it('keywords, seats, stage words and exercise ids are never a nickname', () => {
    for (const bad of ['11', '3家', '紅', '梅林', '湖1', '刺殺', '今天', '4局', '3-5', 'K7Q2M', 'K7Q2M-4', '#K7Q2M', '題號']) {
      const cmd = parseSimCommand(`/模擬 派西 ${bad}`);
      expect(cmd && 'player' in cmd ? cmd.player : undefined).toBeUndefined();
    }
    // 兩個字以上、或太長：看不懂，不當暱稱
    expect(parseSimCommand('/模擬 派西 Qwerty')).toEqual({ kind: 'start', role: 'percival', player: 'Qwerty' });
    expect(parseSimCommand('/模擬 派西 HAO ED')).toMatchObject({ kind: 'usage', command: 'start' });
    expect(parseSimCommand(`/模擬 派西 ${'長'.repeat(21)}`)).toMatchObject({ kind: 'usage', command: 'start' });
  });

  it('usage and help mention it, LINE and Discord', () => {
    expect(START_USAGE).toContain('/模擬 派西 HAO');
    expect(SIM_HELP_TEXT).toContain('/模擬 派西 HAO');
    expect(SIM_HELP_TEXT_DISCORD).toContain(`${SIM_OPTIONS.PLAYER}:HAO`);
  });
});

describe('Discord option', () => {
  const interaction = (options: Record<string, string | number>) => ({
    commandName: '模擬',
    options: {
      getString: (name: string) => (typeof options[name] === 'string' ? (options[name] as string) : null),
      getInteger: (name: string) => (typeof options[name] === 'number' ? (options[name] as number) : null),
      getBoolean: () => null,
    },
  }) as unknown as Parameters<typeof simCommandFromInteraction>[0];

  it('角色 + 玩家 → the same command as LINE; alone, with a seat or a stage, or with a keyword → usage', () => {
    expect(simCommandFromInteraction(interaction({ [SIM_OPTIONS.ROLE]: '派西維爾', [SIM_OPTIONS.PLAYER]: 'HAO' }))).toEqual({ kind: 'start', role: 'percival', player: 'HAO' });
    for (const o of [
      { [SIM_OPTIONS.PLAYER]: 'HAO' },
      { [SIM_OPTIONS.ROLE]: '忠臣', [SIM_OPTIONS.PLAYER]: 'ED', [SIM_OPTIONS.SEAT]: 3 },
      { [SIM_OPTIONS.ROLE]: '忠臣', [SIM_OPTIONS.PLAYER]: 'ED', [SIM_OPTIONS.STAGE]: '3-5' },
      { [SIM_OPTIONS.ROLE]: '忠臣', [SIM_OPTIONS.PLAYER]: '12' },
    ]) expect(simCommandFromInteraction(interaction(o))).toMatchObject({ kind: 'usage', command: 'start' });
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

  it('starts at the player\'s own proposal and /公布 prints what he really proposed', async () => {
    const e = engine();
    const start = await say(e, '/模擬 派西 bob');
    expect(start).toContain('【模擬瓦 W0000-1-2】');
    expect(await say(e, '/派 469')).toBeTruthy();
    const reveal = await say(e, '/公布');
    expect(reveal).toContain('真人 Bob（2家・派西維爾）實際派 279，被否決（第 1 局第 2 次）');
  });

  it('an unknown nickname gets one clear line that does not echo the input; a known one without spots says so with the bank\'s spelling', async () => {
    const e = engine();
    const unknown = await say(e, '/模擬 派西 Zedd');
    expect(unknown).toContain('找不到這位玩家');
    expect(unknown).not.toContain('Zedd');
    const none = await say(e, '/模擬 梅林 bob');
    expect(none).toBe('Bob 沒有當梅林派隊、紅方沒落後的局面（第 n 局前至少 (n-1)/2 局任務失敗；第 3 局只出藍紅或紅紅的 3-5），換個角色試試。');
  });

  it('a normal /公布 has no 真人 line (only player quizzes get it)', async () => {
    const e = engine();
    await say(e, '/模擬 派西 2');
    expect(await say(e, '/公布')).not.toContain('實際派');
  });
});
