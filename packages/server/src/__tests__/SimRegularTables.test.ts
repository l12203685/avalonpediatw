/**
 * 模擬瓦 — 隨機出題只挑常客局（Edward 2026-12-10：「以後模擬題 只挑該局內玩家平均場數 > 30 場的那幾局 不然可能會挑到路人」）。
 * 對局和暱稱都是編的（fixtures/simGames.ts），沒有真實玩家。
 */
import { describe, expect, it } from 'vitest';
import { buildSimBank, SimBankLoader, type SimBank } from '../bots/simulation/bank';
import { bankEntryFor } from '../bots/simulation/bankCodec';
import { selectLake } from '../bots/simulation/lakeQuiz';
import { NO_EXCLUSIONS } from '../bots/simulation/quality';
import { noPlayerSpotText } from '../bots/simulation/replies';
import {
  buildAssassinPool, buildDecisionPool, buildMidPool, exerciseIdOf, firstDecision, selectExercise, selectPlayerSpot, stageDecision,
} from '../bots/simulation/scenario';
import { similarSpots } from '../bots/simulation/similarSpots';
import { selectStart } from '../bots/simulation/spotValue';
import {
  averageCareerGames, canPickGame, careerGamesIndex, isRegularTable, regularTables, SIM_MIN_AVG_GAMES, type CareerGames,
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
});

describe('平均場數 > 30（嚴格大於）', () => {
  it('averages over all 10 seats; a missing or blank name counts as 0 games', () => {
    expect(SIM_MIN_AVG_GAMES).toBe(30);
    expect(averageCareerGames(NAMES, flat(31))).toBe(31);
    expect(isRegularTable(NAMES, flat(31))).toBe(true);
    expect(isRegularTable(NAMES, flat(30))).toBe(false); // 剛好 30 不算
    const nineNamed = [...NAMES.slice(0, 9), ''];
    expect(averageCareerGames(nineNamed, flat(34))).toBeCloseTo(30.6);
    expect(isRegularTable(nineNamed, flat(34))).toBe(true);
    expect(isRegularTable(nineNamed, flat(33))).toBe(false); // 29.7
    expect(averageCareerGames(NAMES.slice(0, 5), flat(100))).toBe(50); // 只有 5 個名字：另外 5 個座位算 0
  });

  it('one long-time player cannot carry a table of passers-by', () => {
    const games: CareerGames = (n) => (n === '甲蟲' ? 300 : 2);
    expect(averageCareerGames(NAMES, games)).toBeCloseTo(31.8);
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
  });

  it('SimBankLoader.status reports the regular count (null = not filtered)', async () => {
    const filtered = new SimBankLoader(() => buildSimBank(file, posts, undefined, { exclude: NO_EXCLUSIONS, careerGames: flat(100) }));
    await filtered.get();
    expect(filtered.status()).toMatchObject({ games: 2, linked: 1, regulars: 1 });
    const plain = new SimBankLoader(() => buildSimBank(file, posts));
    await plain.get();
    expect(plain.status().regulars).toBeNull();
  });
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
});
