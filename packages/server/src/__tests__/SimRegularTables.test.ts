/**
 * 模擬瓦 — 隨機出題只挑常客局（Edward 2026-12-10：「以後模擬題 只挑該局內玩家平均場數 > 30 場的那幾局 不然可能會挑到路人」；
 * 同一天：「改成10個人都要有名字吧」）。
 * 對局和暱稱都是編的（fixtures/simGames.ts），沒有真實玩家。
 */
import { describe, expect, it, vi } from 'vitest';
import {
  buildSimBank, buildSimBankAsync, loadSimBankFromDisk, readCareerGames, readSimBankFile, SimBankLoader, type SimBank,
  type SimBankReaders,
} from '../bots/simulation/bank';
import { bankEntryFor } from '../bots/simulation/bankCodec';
import { SIM_THIN_POOL_MIN } from '../bots/simulation/config';
import { selectLake } from '../bots/simulation/lakeQuiz';
import { NO_EXCLUSIONS, readSimExclusions } from '../bots/simulation/quality';
import { readRecordPosts } from '../bots/simulation/recordsIndex';
import { readSeatNameSources } from '../bots/simulation/seatNames';
import { SimEngine } from '../bots/simulation/session';
import { noPlayerSpotText } from '../bots/simulation/replies';
import {
  buildAssassinPool, buildDecisionPool, buildMidPool, exerciseIdOf, firstDecision, selectExercise, selectPlayerSpot, stageDecision,
} from '../bots/simulation/scenario';
import { similarSpots } from '../bots/simulation/similarSpots';
import { selectStart } from '../bots/simulation/spotValue';
import {
  appearanceCounts, averageCareerGames, canPickGame, careerGamesIndex, DEFAULT_REGULAR_RULE, hasRepeatedName, isRegularTable,
  namedSeats, regularTables, SIM_MIN_AVG_GAMES, SIM_MIN_NAMED_SEATS, type CareerGames,
} from '../bots/simulation/tableExperience';
import { fixtureBankWithMid, GAME_WIKI_CFG, parsedGame, shortRow, wikiRow } from './fixtures/simGames';

const NAMES = ['甲蟲', '乙鳥', 'Nova', '丁香', '戊己', '庚辛', '壬癸', '子丑', '寅卯', '辰巳'];
const flat = (n: number): CareerGames => () => n;
const RNGS = [0, 0.07, 0.13, 0.21, 0.34, 0.5, 0.55, 0.62, 0.71, 0.8, 0.89, 0.93, 0.99];

describe('careerGamesIndex：網站戰績的場數', () => {
  it('no players → null (no filter); bad rows are ignored', () => {
    expect(careerGamesIndex(null)).toBeNull();
    expect(careerGamesIndex({ players: [] })).toBeNull();
    expect(careerGamesIndex({ players: [{ name: '', totalGames: 9 }, { totalGames: 3 }] })).toBeNull();
  });

  it('matches names ignoring case / full-width, maps old spellings through aliases, unknown = 0', () => {
    const games = careerGamesIndex({
      players: [{ name: 'Nova', totalGames: 120 }, { name: '甲蟲王', totalGames: 45 }, { name: '乙鳥', totalGames: 'x' }],
      aliases: { 舊甲蟲: '甲蟲王', 壞的: 3 },
    }) as CareerGames;
    expect(games('nova')).toBe(120);
    expect(games('ＮＯＶＡ')).toBe(120);
    expect(games('舊甲蟲')).toBe(45);
    expect(games('乙鳥')).toBe(0); // 場數不是數字
    expect(games('路人')).toBe(0);
    expect(games('壞的')).toBe(0);
    expect(games('')).toBe(0);
  });

  it('rows without a usable 場數 are not kept: all bad → null (no filter), and a 0 row does not hide the alias', () => {
    // 整批場數都壞掉（欄位改名、不是數字、0、負的）：要回 null 讓題庫不篩，不能把大家當 0 場。
    expect(careerGamesIndex({ players: [{ name: 'Nova', totalGames: 0 }, { name: '甲蟲', totalGames: '45' }, { name: '乙鳥' }, { name: '丁香', totalGames: -3 }] })).toBeNull();
    expect(careerGamesIndex({ players: [{ name: 'Nova', games: 120 } as { name: string }] })).toBeNull();
    expect(regularTables(new Map([[0, NAMES]]), careerGamesIndex({ players: [{ name: 'Nova', totalGames: Number.NaN }] }))).toBeNull();
    // 舊寫法自己有一列 0 場，又在 aliases 裡：照 aliases 找正式名字的場數。
    const games = careerGamesIndex({
      players: [{ name: '舊甲蟲', totalGames: 0 }, { name: '甲蟲王', totalGames: 45 }],
      aliases: { 舊甲蟲: '甲蟲王' },
    }) as CareerGames;
    expect(games('舊甲蟲')).toBe(45);
    // 同一個名字兩列（大小寫不同）取大的；有場數的那列不會被 0 場那列蓋掉。
    const twice = careerGamesIndex({ players: [{ name: 'Nova', totalGames: 120 }, { name: 'NOVA', totalGames: 0 }] }) as CareerGames;
    expect(twice('nova')).toBe(120);
  });

  it('players that is not an array → null instead of throwing', () => {
    const broken: unknown[] = [{ players: { Nova: { totalGames: 120 } } }, { players: 'x' }, { players: 7 }, { players: null }, {}];
    for (const source of broken) expect(careerGamesIndex(source as Parameters<typeof careerGamesIndex>[0])).toBeNull();
  });
});

describe('平均場數 > 30（嚴格大於）', () => {
  it('averages over all 10 seats; a missing or blank name counts as 0 games', () => {
    expect(SIM_MIN_AVG_GAMES).toBe(30);
    expect(averageCareerGames(NAMES, flat(31))).toBe(31);
    expect(isRegularTable(NAMES, flat(31))).toBe(true);
    expect(isRegularTable(NAMES, flat(30))).toBe(false); // 剛好 30 不算
    // 沒寫名字的座位在平均裡算 0 場；這種局本來就不是常客局（10 個座位都要有名字）。
    const nineNamed = [...NAMES.slice(0, 9), ''];
    expect(averageCareerGames(nineNamed, flat(34))).toBeCloseTo(30.6);
    expect(isRegularTable(nineNamed, flat(34))).toBe(false);
    expect(isRegularTable(nineNamed, flat(34), 30, 9)).toBe(true);
    expect(isRegularTable(nineNamed, flat(33), 30, 9)).toBe(false); // 29.7
    expect(averageCareerGames(NAMES.slice(0, 5), flat(100))).toBe(50); // 只有 5 個名字：另外 5 個座位算 0
    expect(isRegularTable(NAMES.slice(0, 5), flat(100))).toBe(false);
  });

  it('needs a name on all 10 seats (Edward 2026-12-10); one veteran cannot vouch for unknown seats', () => {
    expect(SIM_MIN_NAMED_SEATS).toBe(10);
    expect(DEFAULT_REGULAR_RULE).toEqual({ minAvg: 30, minNamed: 10 });
    const oneName = ['甲蟲', '', '', '', '', '', '', '', '', ''];
    expect(namedSeats(oneName)).toBe(1);
    expect(averageCareerGames(oneName, () => 755)).toBe(75.5);
    expect(isRegularTable(oneName, () => 755)).toBe(false);
    // 9 個名字、平均 90：少一個名字就不是常客局（空白、只有空格都算沒寫）。
    for (const last of ['', ' ', '\u200b']) {
      const nine = [...NAMES.slice(0, 9), last];
      expect(namedSeats(nine)).toBe(9);
      expect(isRegularTable(nine, flat(100))).toBe(false);
      expect(regularTables(new Map([[0, nine]]), flat(100))?.size).toBe(0);
    }
    // 網站陣容強度的門檻（8 個名字）在這裡不夠。
    const eight = [...NAMES.slice(0, 8), '', ''];
    expect(isRegularTable(eight, flat(100))).toBe(false);
    expect(isRegularTable(eight, flat(100), 30, 8)).toBe(true);
    expect([...(regularTables(new Map([[0, eight]]), flat(100), 30, 8) ?? [])]).toEqual([0]);
    expect(namedSeats(NAMES)).toBe(10);
    expect([...(regularTables(new Map([[0, NAMES]]), flat(31)) ?? [])]).toEqual([0]);
  });

  it('with all 10 names, one veteran carries a table of 2-game players only past 300 games (Edward chose the mean)', () => {
    const games: CareerGames = (n) => (n === '甲蟲' ? 300 : 2);
    expect(averageCareerGames(NAMES, games)).toBeCloseTo(31.8);
    expect(isRegularTable(NAMES, games)).toBe(true);
    expect(isRegularTable(NAMES, (n) => (n === '甲蟲' ? 280 : 2))).toBe(false); // 29.8
  });

  it('regularTables: null (no filter) without career games or without any names', () => {
    const names = new Map([[0, NAMES], [3, NAMES.map(() => '')]]);
    expect(regularTables(names, null)).toBeNull();
    expect(regularTables(new Map(), flat(100))).toBeNull();
    expect([...(regularTables(names, flat(100)) ?? [])]).toEqual([0]);
    expect(canPickGame({ regulars: null }, 7)).toBe(true);
    expect(canPickGame({}, 7)).toBe(true);
    expect(canPickGame({ regulars: new Set([0]) }, 7)).toBe(false);
  });

  it('the same name on two seats is not a regular table (website lineup strength: len(set(named)) != len(named))', () => {
    expect(hasRepeatedName(NAMES)).toBe(false);
    expect(hasRepeatedName([...NAMES.slice(0, 8), '', ''])).toBe(false); // 兩個空座位不算重複
    const twice = [...NAMES.slice(0, 9), '甲蟲'];
    expect(hasRepeatedName(twice)).toBe(true);
    expect(namedSeats(twice)).toBe(10);
    expect(averageCareerGames(twice, flat(100))).toBe(100);
    expect(isRegularTable(twice, flat(100))).toBe(false);
    expect(hasRepeatedName([...NAMES.slice(0, 9), 'ｎｏｖａ'])).toBe(true); // 大小寫、全半形不同也是同一個人
    // 佔位字填滿座位：它在題庫出現很多局（appearanceCounts 會給它很多場），也不能變成常客局。
    const filler = Array.from({ length: 10 }, () => '路人');
    const names = new Map<number, readonly string[]>(Array.from({ length: 40 }, (_, gi) => [gi, filler] as [number, readonly string[]]));
    names.set(40, NAMES);
    expect([...(regularTables(names, flat(100)) ?? [])]).toEqual([40]);
    // 第 11 格以後不是座位：不算重複。
    expect(hasRepeatedName([...NAMES, '甲蟲'])).toBe(false);
  });

  it('a seat is named by playerNameKey everywhere: a zero-width-only name is an empty seat; only the first 10 seats count', () => {
    const ghost = [...NAMES.slice(0, 7), '\u200b', '', ''];
    expect(namedSeats(ghost)).toBe(7);
    expect(averageCareerGames(ghost, flat(100))).toBe(70);
    expect(isRegularTable(ghost, flat(100))).toBe(false);
    const seen = appearanceCounts(new Map<number, readonly string[]>([[0, [...NAMES, '第十一']], [1, ['\u200b', '甲蟲']]]));
    expect(seen.has('第十一')).toBe(false);
    expect(seen.has('')).toBe(false);
    expect(seen.get('甲蟲')).toBe(2);
  });

  it('appearanceCounts: games per name; case / width do not matter; blank seats do not count; a table with a repeated name counts for nobody', () => {
    const seen = appearanceCounts(new Map<number, readonly string[]>([
      [0, ['Nova', 'nova', '甲蟲', '', '  ']], // Nova 坐兩個座位：這一局誰都不算
      [1, ['ＮＯＶＡ', '甲蟲']],
      [2, ['乙鳥']],
      [3, ['nova', '乙鳥']],
    ]));
    expect(seen.get('nova')).toBe(2);
    expect(seen.get('甲蟲')).toBe(1);
    expect(seen.get('乙鳥')).toBe(2);
    expect([...seen.keys()].sort()).toEqual(['nova', '乙鳥', '甲蟲'].sort());
  });

  it('a placeholder that fills 40 rejected tables does not become a 40-game player elsewhere', () => {
    // 40 局每個座位都填「路人」（重複名字，本來就不是常客局）；另一局 9 個 29 場的人加一個「路人」。
    const site = careerGamesIndex({ players: NAMES.slice(0, 9).map((name) => ({ name, totalGames: 29 })) }) as CareerGames;
    const filler = Array.from({ length: 10 }, () => '路人');
    const names = new Map<number, readonly string[]>(Array.from({ length: 40 }, (_, gi) => [gi, filler] as [number, readonly string[]]));
    names.set(40, [...NAMES.slice(0, 9), '路人']);
    expect(appearanceCounts(names).get('路人')).toBe(1);
    expect(regularTables(names, site)?.size).toBe(0); // (9 × 29 + 1) / 10 = 26.2；以前「路人」算 40 場 → 30.1
  });

  it('an old spelling and its official name on two seats are one person (website lineups run after the alias merge)', () => {
    // 甲蟲王 200 場，另外 8 個人各 10 場；1 家寫舊寫法、2 家寫正式名字。
    const eight = NAMES.slice(1, 9);
    const site = careerGamesIndex({
      players: [{ name: '甲蟲王', totalGames: 200 }, ...eight.map((name) => ({ name, totalGames: 10 }))],
      aliases: { 舊甲蟲: '甲蟲王' },
    }) as CareerGames;
    const table = ['舊甲蟲', '甲蟲王', ...eight];
    expect(hasRepeatedName(table)).toBe(false); // 只看名字本身：兩個不同的字
    expect(hasRepeatedName(table, site.identity)).toBe(true);
    expect(hasRepeatedName(['舊甲蟲', 'ＯＬＤ', ...eight], site.identity)).toBe(false);
    expect(averageCareerGames(table, site)).toBe(48); // 沒擋的話 (200 + 200 + 80) / 10 > 30
    expect(isRegularTable(table, site)).toBe(false);
    expect(regularTables(new Map([[0, table]]), site)?.size).toBe(0);
    // 舊寫法只坐一個座位：照舊是同一個人的場數，是常客局。
    const single = ['舊甲蟲', '辰巳', ...eight];
    expect(regularTables(new Map([[0, single]]), careerGamesIndex({
      players: [{ name: '甲蟲王', totalGames: 300 }, ...eight.map((name) => ({ name, totalGames: 10 }))], aliases: { 舊甲蟲: '甲蟲王' },
    }))?.has(0)).toBe(true); // (300 + 1 + 80) / 10 = 38.1
    // 題庫出現的局數也照同一個人算：舊寫法 20 局 + 正式名字 20 局 = 40 局（網站戰績對不到這個人）。
    const offSite = careerGamesIndex({ players: eight.map((name) => ({ name, totalGames: 33 })), aliases: { 舊甲蟲: '甲蟲王' } }) as CareerGames;
    const many = new Map<number, readonly string[]>();
    for (let gi = 0; gi < 39; gi++) many.set(gi, [gi % 2 === 0 ? '舊甲蟲' : '甲蟲王', '', '', '', '', '', '', '', '', '']);
    many.set(39, ['甲蟲王', '辰巳', ...eight]);
    expect(appearanceCounts(many).get('甲蟲王')).toBe(20); // 只看名字本身：兩個寫法各算各的
    expect(appearanceCounts(many, offSite.identity).get('甲蟲王')).toBe(40);
    expect(regularTables(many, offSite)?.has(39)).toBe(true); // (40 + 1 + 8 × 33) / 10 = 30.5；各算各的只有 28.5
  });

  it('careerGamesIndex: aliases that is not an object is ignored; an old spelling with its own small row takes the larger number', () => {
    const rows = [{ name: 'a', totalGames: 77 }, { name: 'Nova', totalGames: 120 }];
    for (const aliases of [['Nova', 'a'], 'a', 7, null]) {
      const games = careerGamesIndex({ players: rows, aliases } as unknown as Parameters<typeof careerGamesIndex>[0]) as CareerGames;
      expect(games('0')).toBe(0); // 陣列或字串的索引不是舊寫法
      expect(games('1')).toBe(0);
      expect(games('nova')).toBe(120);
      expect(games.identity?.('0')).toBe('0');
    }
    const stale = careerGamesIndex({
      players: [{ name: '舊甲蟲', totalGames: 2 }, { name: '甲蟲王', totalGames: 200 }, { name: '舊乙鳥', totalGames: 90 }, { name: '乙鳥', totalGames: 5 }],
      aliases: { 舊甲蟲: '甲蟲王', 舊乙鳥: '乙鳥' },
    }) as CareerGames;
    expect(stale('舊甲蟲')).toBe(200);
    expect(stale('甲蟲王')).toBe(200);
    expect(stale('舊乙鳥')).toBe(90);
    expect(stale.identity?.('舊甲蟲')).toBe(stale.identity?.('甲蟲王'));
  });

  it('a name the site does not know still counts the games it sits in (e.g. a Discord-only nickname)', () => {
    // 甲蟲 不在網站戰績裡，但坐了題庫的 35 局；另外 9 個人網站場數各 30。
    const site = careerGamesIndex({ players: NAMES.slice(1).map((name) => ({ name, totalGames: 30 })) }) as CareerGames;
    const names = new Map<number, readonly string[]>([[0, NAMES]]);
    for (let gi = 1; gi < 35; gi++) names.set(gi, ['甲蟲', 'Zed', '', '', '', '', '', '', '', '']);
    expect(isRegularTable(NAMES, site)).toBe(false); // 只看網站：(0 + 9 × 30) / 10 = 27
    expect(regularTables(names, site)?.has(0)).toBe(true); // 甲蟲 算 35 局：(35 + 270) / 10 = 30.5
    // 取大的不會壓低網站場數：網站 500 場、題庫只出現 1 局的人照算 500。
    const big = careerGamesIndex({ players: [{ name: '乙鳥', totalGames: 500 }] }) as CareerGames;
    expect([...(regularTables(new Map([[0, NAMES]]), big) ?? [])]).toEqual([0]); // (500 + 9 × 1) / 10 = 50.9
    // 一群只出現一局的生面孔撐不起常客局。
    expect(regularTables(new Map([[0, NAMES]]), flat(0))?.size).toBe(0);
  });
});

/** 百科那局寫成牌譜紀錄的一篇（同 SimRecordsIndex.test.ts），帶名字。 */
function wikiPost(id: string, names: readonly string[]): { id: string; game: unknown } {
  return {
    id,
    game: {
      config: GAME_WIKI_CFG,
      names,
      rounds: [
        { proposals: [{ team: '064', votes: ['1+'] }, { team: '927' }, { team: '073' }, { team: '946' }, { team: '751' }], mission: 'xoo' },
        { proposals: [{ team: '6421' }, { team: '9753' }, { team: '8642' }, { team: '9864' }, { team: '0641' }], mission: 'oooo' },
        { proposals: [{ team: '1246' }, { team: '1257' }, { team: '3579' }, { team: '1468' }], mission: 'OOOO' },
        { proposals: [{ team: '13579' }, { team: '12468' }], mission: 'ooooo' },
        { proposals: [], mission: '' },
      ],
      lakes: [],
      assassination: '1',
      outcome: '三藍死',
    },
  };
}

describe('buildSimBank：池子只收常客局', () => {
  const file = {
    version: 1,
    builtFrom: 'test',
    games: [bankEntryFor(parsedGame(wikiRow()), 'W0000'), bankEntryFor(parsedGame(shortRow()), 'S0000')],
  };
  const posts = [wikiPost('S01ABC', NAMES)];
  const poolGames = (bank: SimBank): number[] =>
    [...new Set([...bank.pool.values(), ...bank.midPool.values()].flat().map((r) => r.game))].sort();

  it('regular named game in, unnamed game out; games / byId / 同位置真人 stay complete', () => {
    const plain = buildSimBank(file, posts, undefined, { exclude: NO_EXCLUSIONS });
    const bank = buildSimBank(file, posts, undefined, { exclude: NO_EXCLUSIONS, careerGames: flat(100) });
    expect(plain.regulars).toBeNull();
    expect(poolGames(plain)).toEqual([0, 1]); // 沒給場數：照舊全部
    expect([...(bank.regulars ?? [])]).toEqual([0]);
    expect(poolGames(bank)).toEqual([0]); // 短的那局沒有名字 → 不是常客局
    expect(bank.assassinPool).toEqual([0]);
    expect(bank.games.length).toBe(2);
    expect(bank.byId.get('S0000')).toBe(1);
    expect([...bank.humans.entries()]).toEqual([...plain.humans.entries()]);
  });

  it('a post with fewer than 10 names is not a regular table (9 names, or the website bar of 8)', () => {
    for (const named of [9, 8]) {
      const fewPosts = [wikiPost('S01ABC', [...NAMES.slice(0, named), ...Array.from({ length: 10 - named }, () => '')])];
      const bank = buildSimBank(file, fewPosts, undefined, { exclude: NO_EXCLUSIONS, careerGames: flat(100) });
      expect(bank.names.get(0)?.filter(Boolean).length).toBe(named);
      expect(bank.regulars?.size).toBe(0);
      expect(poolGames(bank)).toEqual([]);
      expect(bank.assassinPool).toEqual([]);
      // 題庫記得實際用的門檻（回覆照它講）。
      expect(bank.regularRule).toEqual({ minAvg: 30, minNamed: 10 });
    }
    expect(buildSimBank(file).regularRule).toEqual(DEFAULT_REGULAR_RULE);
  });

  it('a post with the same name on two seats is not a regular table', () => {
    const bank = buildSimBank(file, [wikiPost('S01ABC', [...NAMES.slice(0, 9), '甲蟲'])], undefined, { exclude: NO_EXCLUSIONS, careerGames: flat(100) });
    expect(bank.names.get(0)?.filter(Boolean).length).toBe(10);
    expect(bank.regulars?.size).toBe(0);
    expect(poolGames(bank)).toEqual([]);
  });

  it('buildSimBankAsync (the boot path) filters exactly like buildSimBank', async () => {
    const filter = { exclude: NO_EXCLUSIONS, careerGames: flat(100) };
    const sync = buildSimBank(file, posts, undefined, filter);
    const chunked = await buildSimBankAsync(file, 1, async () => undefined, posts, undefined, filter);
    expect([...(chunked.regulars ?? [])]).toEqual([...(sync.regulars ?? [])]);
    expect([...(chunked.regulars ?? [])]).toEqual([0]);
    expect(chunked.regularRule).toEqual({ minAvg: 30, minNamed: 10 });
    expect(poolGames(chunked)).toEqual(poolGames(sync));
    expect(chunked.assassinPool).toEqual(sync.assassinPool);
    const plain = await buildSimBankAsync(file, 1, async () => undefined, posts);
    expect(plain.regulars).toBeNull();
    expect(poolGames(plain)).toEqual([0, 1]);
  });

  it('/模擬 角色 玩家 through the engine: the reply states the rule the bank really used (all 10 seats named, average over 30)', async () => {
    const nineNames = [wikiPost('S01ABC', [...NAMES.slice(0, 9), ''])];
    const ask = async (bank: SimBank): Promise<string> => {
      const engine = new SimEngine({ bank: async () => bank, now: () => 1_800_000_000_000, random: () => () => 0, avoidRecent: false });
      const reply = await engine.handleText('/模擬 派西 乙鳥', { platform: 'line', chatId: 'C-1', userId: 'U-1' });
      return reply?.text ?? '';
    };
    // 少一個名字（9 個，平均 90）：不是常客局。
    const nine = await ask(buildSimBank(file, nineNames, undefined, { exclude: NO_EXCLUSIONS, careerGames: flat(100) }));
    expect(nine).toBe('乙鳥 出現的局都不是常客局（10 個座位沒有都寫名字、同一個名字坐了兩個座位，或 10 個人平均場數沒有超過 30），模擬題只從常客局出。');
    // 10 個名字都有：同一局就是常客局，照常出題（不是常客局的說法）。
    const ok = await ask(buildSimBank(file, posts, undefined, { exclude: NO_EXCLUSIONS, careerGames: flat(100) }));
    expect(ok).not.toContain('常客局');
    // 場數不夠（平均剛好 30）：同一句。
    const low = await ask(buildSimBank(file, posts, undefined, { exclude: NO_EXCLUSIONS, careerGames: flat(30) }));
    expect(low).toBe(nine);
  });

  it('noPlayerSpotText takes its numbers from the rule; all 10 seats reads as a fixed phrase, not 不到 10 個人', () => {
    const text = noPlayerSpotText('乙鳥', undefined, true);
    expect(text).toContain('10 個座位沒有都寫名字');
    expect(text).toContain('沒有超過 30');
    expect(text).toContain('同一個名字坐了兩個座位');
    expect(text).not.toContain('不到');
    expect(noPlayerSpotText('乙鳥', 'merlin', true, { minAvg: 45, minNamed: 10 })).toContain('沒有超過 45');
    // 門檻不是 10 的時候（現在沒有這種題庫）照數字講。
    const eight = noPlayerSpotText('乙鳥', 'merlin', true, { minAvg: 45, minNamed: 8 });
    expect(eight).toContain('寫了名字的不到 8 個人');
    expect(eight).not.toContain('沒有都寫名字');
    expect(noPlayerSpotText('乙鳥', 'merlin', false, { minAvg: 45, minNamed: 10 })).not.toContain('常客局');
  });

  it('a passers-by table leaves nothing to draw at random, but an explicit 題號 still works', () => {
    const bank = buildSimBank(file, posts, undefined, { exclude: NO_EXCLUSIONS, careerGames: flat(30) });
    expect(bank.regulars?.size).toBe(0);
    expect(poolGames(bank)).toEqual([]);
    expect(bank.assassinPool).toEqual([]);
    for (const rng of RNGS) {
      expect(selectStart(bank, {}, () => rng).ok).toBe(false);
      expect(selectStart(bank, { role: 'loyal' }, () => rng).ok).toBe(false);
      expect(selectStart(bank, { special: 'assassin' }, () => rng)).toEqual({ ok: false, reason: 'no-assassin' });
    }
    const game = bank.games[0];
    const seat = Array.from({ length: 10 }, (_, i) => i + 1).find((s) => firstDecision(game, s) !== null) as number;
    expect(selectExercise(bank, { exerciseId: exerciseIdOf('W0000', seat) }, () => 0)).toMatchObject({ ok: true, game: 0, seat });
    expect(selectStart(bank, { gameId: 'W0000' }, () => 0)).toMatchObject({ ok: true, game: 0 });
    // 指定的刺殺題（/模擬 W0000-A）也照常開。
    expect(selectStart(bank, { exerciseId: 'W0000-A' }, () => 0)).toMatchObject({ ok: true, game: 0 });
  });

  it('SimBankLoader.status reports the regular count and whether the filter is on (numbers and booleans only)', async () => {
    const filtered = new SimBankLoader(() => buildSimBank(file, posts, undefined, { exclude: NO_EXCLUSIONS, careerGames: flat(100) }));
    await filtered.get();
    expect(filtered.status()).toMatchObject({ games: 2, linked: 1, regulars: 1, regularsFiltered: true });
    const plain = new SimBankLoader(() => buildSimBank(file, posts));
    await plain.get();
    expect(plain.status()).toMatchObject({ regulars: 0, regularsFiltered: false });
    for (const v of [...Object.values(filtered.status()), ...Object.values(plain.status())]) expect(['number', 'boolean']).toContain(typeof v);
    // 有篩、但一局常客局都沒有：regulars 0 而 regularsFiltered 是 true（跟「沒有篩」分得出來）。
    const none = new SimBankLoader(() => buildSimBank(file, posts, undefined, { exclude: NO_EXCLUSIONS, careerGames: flat(30) }));
    await none.get();
    expect(none.status()).toMatchObject({ loaded: true, regulars: 0, regularsFiltered: true });
  });

  it('loadSimBankFromDisk (what SimBankLoader runs at boot): reads career games only with posts, uses the fixed all-10 rule, warns on an empty pool', async () => {
    const calls: string[] = [];
    const readers = (over: Partial<SimBankReaders> = {}): SimBankReaders => ({
      file: () => { calls.push('file'); return file; },
      posts: () => { calls.push('posts'); return posts; },
      nameSources: () => { calls.push('nameSources'); return undefined; },
      exclude: () => { calls.push('exclude'); return NO_EXCLUSIONS; },
      careerGames: () => { calls.push('careerGames'); return flat(100); },
      ...over,
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      // 全部讀得到：照模擬瓦自己的門檻篩（10 個名字、平均 > 30；不讀網站陣容強度的門檻）。
      const full = await loadSimBankFromDisk(readers());
      expect(calls).toEqual(['file', 'posts', 'nameSources', 'exclude', 'careerGames']);
      expect([...(full?.regulars ?? [])]).toEqual([0]);
      expect(full?.regularRule).toEqual({ minAvg: 30, minNamed: 10 });
      expect(warn).not.toHaveBeenCalled();
      // 牌譜紀錄只寫 9 個名字：開機那一段也不算常客局。
      const nineNamed = await loadSimBankFromDisk(readers({ posts: () => [wikiPost('S01ABC', [...NAMES.slice(0, 9), ''])] }));
      expect(nineNamed?.regulars?.size).toBe(0);
      expect(warn.mock.calls).toEqual([['[sim] no regular tables in the bank; random /模擬 has nothing to draw']]);
      warn.mockClear();
      // 沒有題庫檔：其他檔都不讀。
      calls.length = 0;
      expect(await loadSimBankFromDisk(readers({ file: () => { calls.push('file'); return null; } }))).toBeNull();
      expect(calls).toEqual(['file']);
      // 沒有牌譜紀錄清單：不讀名字規則、場數；不篩。
      calls.length = 0;
      const noPosts = await loadSimBankFromDisk(readers({ posts: () => { calls.push('posts'); return null; } }));
      expect(calls).toEqual(['file', 'posts', 'exclude']);
      expect(noPosts?.regulars).toBeNull();
      expect(noPosts?.games.length).toBe(2);
      // 場數讀不到：不篩。
      calls.length = 0;
      const noGames = await loadSimBankFromDisk(readers({ careerGames: () => { calls.push('careerGames'); return null; } }));
      expect(calls).toEqual(['file', 'posts', 'nameSources', 'exclude', 'careerGames']);
      expect(noGames?.regulars).toBeNull();
      expect(noGames?.regularRule).toEqual(DEFAULT_REGULAR_RULE);
      expect(warn).not.toHaveBeenCalled();
      // 有篩但一局常客局都沒有：log 一行固定文字。
      const empty = await loadSimBankFromDisk(readers({ careerGames: () => flat(30) }));
      expect(empty?.regulars?.size).toBe(0);
      expect(warn.mock.calls).toEqual([['[sim] no regular tables in the bank; random /模擬 has nothing to draw']]);
    } finally {
      warn.mockRestore();
    }
  });

  it('the committed bank + records + analysis cache keep enough regular tables (real data, numbers only)', async () => {
    const real = readSimBankFile();
    const realPosts = readRecordPosts();
    if (!real || !realPosts) return; // either file absent in this checkout
    const careerGames = readCareerGames();
    if (!careerGames) return; // analysis_cache.json absent in this checkout
    const bank = buildSimBank(real, realPosts, readSeatNameSources(), { exclude: readSimExclusions(), careerGames });
    expect(bank.regularRule).toEqual({ minAvg: 30, minNamed: 10 });
    expect(bank.regulars).not.toBeNull();
    const regulars = bank.regulars?.size ?? 0;
    expect(regulars).toBeGreaterThan(1000); // 2026-12-10：2,082 局裡 1,637 局（至少 8 個名字的時候是 1,640 局）
    expect(regulars).toBeLessThanOrEqual(bank.names.size);
    // 角色×座位每一格都還出得了題（不到 SIM_THIN_POOL_MIN 題會回「題目太少」）；2026-12-10 最少的一格 111 題。
    expect(bank.pool.size).toBe(70);
    for (const list of bank.pool.values()) expect(list.length).toBeGreaterThanOrEqual(SIM_THIN_POOL_MIN);
    expect(bank.assassinPool.length).toBeGreaterThan(300); // 2026-12-10：863 局
    for (const gi of bank.regulars ?? []) {
      const seats = bank.names.get(gi) ?? [];
      expect(namedSeats(seats)).toBe(10); // 每個座位都有名字
      expect(hasRepeatedName(seats, careerGames.identity)).toBe(false);
    }
    // 開機那一段（讀同樣的檔）算出一樣的常客局。
    const booted = await loadSimBankFromDisk();
    expect(booted?.regulars?.size).toBe(regulars);
    expect(booted?.regularRule).toEqual(bank.regularRule);
  }, 60_000);
});

describe('every random path draws regular tables only', () => {
  const base = fixtureBankWithMid(3);
  const ids = base.games.map((g) => g.id);
  // 常客局 = 單數的 W 和 M0001；S0000、雙數的 W、M0000、M0002 是路人局。
  const regulars = new Set(ids.map((id, i) => ((id.startsWith('W') && Number(id.slice(1)) % 2 === 1) || id === 'M0001' ? i : -1)).filter((i) => i >= 0));
  const keep = (gi: number): boolean => regulars.has(gi);
  const names = new Map(base.games.map((_, i) => [i, NAMES] as [number, string[]]));
  const bank = {
    ...base, names, regulars,
    pool: buildDecisionPool(base.games, keep), midPool: buildMidPool(base.games, keep), assassinPool: buildAssassinPool(base.games, keep),
  };
  const regularIds = new Set([...regulars].map((i) => ids[i]));

  it('bare /模擬, by role, by seat, 局面 and 刺殺 only pick regular tables', () => {
    const requests = [
      {}, { role: 'loyal' as const }, { role: 'red' as const }, { role: 'blue' as const }, { seat: 2 }, { midRound: 5 }, { midRound: 3 },
      { special: 'assassin' as const }, { special: 'today' as const, weekday: 0 }, { special: 'today' as const, weekday: 1 },
      { special: 'today' as const, weekday: 2 }, { special: 'today' as const, weekday: 3 }, { special: 'today' as const, weekday: 4 },
      { special: 'today' as const, weekday: 5 }, { special: 'today' as const, weekday: 6 },
      { midRound: 4, anyAttempt: true }, { midRound: 4, anyAttempt: true, role: 'loyal' as const },
    ];
    let picked = 0;
    for (const req of requests) {
      for (const rng of RNGS) {
        const r = selectStart(bank, req, () => rng);
        if (!r.ok) continue;
        picked++;
        expect(regulars.has(r.game)).toBe(true);
      }
    }
    expect(picked).toBeGreaterThan(40);
  });

  it('湖中題 only from regular tables', () => {
    const all = fixtureBankWithMid(3);
    const lakeGames = new Set(RNGS.map((rng) => selectLake(all, null, () => rng)).flatMap((r) => (r.ok ? [r.game] : [])));
    for (const rng of RNGS) {
      const r = selectLake(bank, null, () => rng);
      if (r.ok) expect(regulars.has(r.game)).toBe(true);
      else expect([...lakeGames].some((g) => regulars.has(g))).toBe(false);
    }
    expect(selectLake({ ...bank, regulars: new Set() }, null, () => 0)).toEqual({ ok: false, reason: 'no-lake', fails: null });
  });

  it('相似局面 recommends regular tables only', () => {
    const w0 = base.byId.get('W0000') as number;
    const ref = { kind: 'proposal' as const, proposal: stageDecision(base.games[w0], { round: 3, attempt: 2 }) as number };
    const before = similarSpots(base, w0, ref, 10);
    expect(before.some((id) => !regularIds.has(id.split('-')[0]))).toBe(true);
    const after = similarSpots(bank, w0, ref, 10);
    expect(after.length).toBeGreaterThan(0);
    for (const id of after) expect(regularIds.has(id.split('-')[0])).toBe(true);
  });

  it('/模擬 角色 玩家: only regular tables; a player seen only at passers-by tables → no-player-spot + casualOnly', () => {
    let picked = 0;
    for (const rng of RNGS) {
      const r = selectPlayerSpot(bank, '乙鳥', undefined, () => rng);
      if (!r.ok) {
        expect(r).not.toHaveProperty('casualOnly'); // 有常客局，只是局面不合：照舊的說法
        continue;
      }
      picked++;
      expect(regulars.has(r.game)).toBe(true);
    }
    expect(picked).toBeGreaterThan(0);
    const none = { ...bank, regulars: new Set<number>() };
    expect(selectPlayerSpot(none, '乙鳥', undefined, () => 0)).toEqual({ ok: false, reason: 'no-player-spot', name: '乙鳥', casualOnly: true });
    expect(selectPlayerSpot(none, '乙鳥', 'merlin', () => 0)).toEqual({ ok: false, reason: 'no-player-spot', name: '乙鳥', role: 'merlin', casualOnly: true });
    expect(selectPlayerSpot(none, 'Zed', undefined, () => 0)).toEqual({ ok: false, reason: 'no-player' });
    expect(noPlayerSpotText('乙鳥', undefined, true)).toContain('常客局');
    expect(noPlayerSpotText('乙鳥', 'merlin')).not.toContain('常客局');
  });

  it('a player at both kinds of table: never a passers-by table, and a role miss is not blamed on 常客局', () => {
    // 2家＝派西維爾。乙鳥 在常客局和路人局都坐 2家：問梅林 → 常客局裡角色不合，不是「都不是常客局」。
    expect(selectPlayerSpot(bank, '乙鳥', 'merlin', () => 0)).toEqual({ ok: false, reason: 'no-player-spot', name: '乙鳥', role: 'merlin' });
    for (const rng of RNGS) {
      const r = selectPlayerSpot(bank, '乙鳥', 'percival', () => rng);
      expect(r.ok && regulars.has(r.game)).toBe(true);
    }
    // 只有一局常客局、而且是沒有 2家派票可出的角色：照樣不出路人局。
    const one = { ...bank, regulars: new Set([[...regulars][0]]) };
    for (const rng of RNGS) {
      const r = selectPlayerSpot(one, '乙鳥', 'percival', () => rng);
      expect(r.ok && r.game).toBe([...regulars][0]);
    }
  });
});
