/**
 * 模擬瓦選題不重複（站長決定 #407「模擬瓦選題太常重複」，建議 (b)）：最近 14 天出過的局（不分聊天室）不再出；
 * 同一個聊天室 30 天內出過的題也不再出。指定題號的不受影響；篩完沒有題目時放寬，不會開不了題。
 * 題庫是編的（fixtures/simGames.ts），沒有真實玩家。
 */
import { describe, expect, it } from 'vitest';
import { SIM_RECENT_CHAT_SPOT_MS, SIM_RECENT_GAME_MS, SIM_SERVED_MAX } from '../bots/simulation/config';
import { mergeSnapshots, snapshotFromFile, snapshotToFileText } from '../bots/simulation/persist';
import { freshOnly, selectExercise, spotKeyOf, type SelectAvoid } from '../bots/simulation/scenario';
import { SimEngine, SimSessionStore, emptySnapshot, type SimRequest, type SimServed } from '../bots/simulation/session';
import { selectLake } from '../bots/simulation/lakeQuiz';
import { selectStart, selectValueSpot } from '../bots/simulation/spotValue';
import { fixtureBank, fixtureBankWithMid } from './fixtures/simGames';

const DAY = 24 * 60 * 60 * 1000;
const BANK = fixtureBank();
const T0 = Date.UTC(2026, 11, 8, 2, 0);

const avoidOf = (games: string[] = [], spots: string[] = []): SelectAvoid => ({ games: new Set(games), spots: new Set(spots) });

function setup(bank = BANK): { e: SimEngine; clock: { now: number }; start: (text: string, req: SimRequest) => Promise<string> } {
  const clock = { now: T0 };
  const e = new SimEngine({ bank: async () => bank, now: () => clock.now, random: () => () => 0, rateLimit: { windowMs: 1, max: 1_000_000 } });
  const start = async (text: string, req: SimRequest): Promise<string> => {
    clock.now += 1000;
    const r = await e.handleText(text, req);
    if (!r) throw new Error('no reply');
    r.commit();
    const id = /【模擬瓦 ([0-9A-Z-]+)】/u.exec(r.text)?.[1];
    if (!id) throw new Error(`not a start: ${r.text.slice(0, 40)}`);
    return id;
  };
  return { e, clock, start };
}

const A: SimRequest = { platform: 'line', chatId: 'chat-A', userId: 'U1' };
const B: SimRequest = { platform: 'line', chatId: 'chat-B', userId: 'U2' };

describe('freshOnly', () => {
  const list = [{ g: 'G1', s: 'G1:d3' }, { g: 'G1', s: 'G1:d7' }, { g: 'G2', s: 'G2:d3' }];
  const run = (avoid?: SelectAvoid) => freshOnly(list, avoid, (t) => t.g, (t) => t.s);

  it('no avoid set (or an empty one) returns the very same array', () => {
    expect(run()).toBe(list);
    expect(run(avoidOf())).toBe(list);
  });

  it('drops recently served games and this chat\'s served spots', () => {
    expect(run(avoidOf(['G1']))).toEqual([list[2]]);
    expect(run(avoidOf([], ['G1:d3']))).toEqual([list[1], list[2]]);
    expect(run(avoidOf(['G2'], ['G1:d3']))).toEqual([list[1]]);
  });

  it('relaxes instead of returning nothing: first the 14-day game rule, then everything', () => {
    // every game was served recently → only this chat's spots stay excluded
    expect(run(avoidOf(['G1', 'G2'], ['G1:d3']))).toEqual([list[1], list[2]]);
    // every spot was served in this chat → the list as it was
    expect(run(avoidOf(['G1', 'G2'], ['G1:d3', 'G1:d7', 'G2:d3']))).toBe(list);
  });

  it('spotKeyOf names the position, not the exercise id', () => {
    expect(spotKeyOf('K7Q2M', 12)).toBe('K7Q2M:d12');
    expect(spotKeyOf('K7Q2M', 12, true)).toBe('K7Q2M:A');
    expect(spotKeyOf('K7Q2M', 12, false, 0)).toBe('K7Q2M:L1');
  });
});

describe('selection with an avoid set', () => {
  it('selectExercise: a fixed rng picks the next game once the first one is avoided; an explicit id ignores it', () => {
    const first = selectExercise(BANK, { role: 'loyal', seat: 4 }, () => 0);
    if (!first.ok) throw new Error('fixture');
    const id = BANK.games[first.game].id;
    const again = selectExercise(BANK, { role: 'loyal', seat: 4 }, () => 0, avoidOf([id]));
    if (!again.ok) throw new Error('fixture');
    expect(BANK.games[again.game].id).not.toBe(id);
    expect(selectExercise(BANK, { exerciseId: `${id}-4` }, () => 0, avoidOf([id], [spotKeyOf(id, first.decision)]))).toEqual(
      selectExercise(BANK, { exerciseId: `${id}-4` }, () => 0),
    );
  });

  it('selectExercise: assassin questions avoid served games too', () => {
    const first = selectExercise(BANK, { special: 'assassin' }, () => 0);
    if (!first.ok) throw new Error('fixture');
    const id = BANK.games[first.game].id;
    const again = selectExercise(BANK, { special: 'assassin' }, () => 0, avoidOf([id]));
    expect(again.ok && BANK.games[again.game].id).not.toBe(id);
  });

  it('selectStart (bare /模擬) and selectValueSpot skip served games and this chat\'s served spots', () => {
    const first = selectValueSpot(BANK, () => 0);
    if (!first?.ok) throw new Error('fixture');
    const id = BANK.games[first.game].id;
    const byGame = selectStart(BANK, {}, () => 0, avoidOf([id]));
    expect(byGame.ok && BANK.games[byGame.game].id).not.toBe(id);
    // only the spot is served in this chat (the game is older than 14 days): a fixed rng keeps drawing that game → it is served again
    // rather than failing; a moving rng lands on another game.
    const spot = spotKeyOf(id, first.decision, first.assassin);
    expect(selectValueSpot(BANK, () => 0, avoidOf([], [spot]))).toEqual(first);
    let n = 0;
    const moving = selectValueSpot(BANK, () => [0, 0.5][Math.min(1, n++)], avoidOf([], [spot]));
    expect(moving?.ok && BANK.games[moving.game].id).not.toBe(id);
  });

  it('selectLake avoids served games', () => {
    const bank = fixtureBankWithMid();
    const first = selectLake(bank, null, () => 0);
    if (!first.ok) return; // 題庫沒有湖中題時不測
    const id = bank.games[first.game].id;
    const again = selectLake(bank, null, () => 0, avoidOf([id]));
    if (!again.ok) throw new Error('fixture');
    const others = bank.games.some((g, gi) => g.id !== id && selectLake({ games: [bank.games[gi]] }, null, () => 0).ok);
    if (others) expect(bank.games[again.game].id).not.toBe(id);
    else expect(again).toEqual(first);
  });
});

describe('engine', () => {
  it('the same chat never gets the same game twice in a row; when every game was served it still opens one', async () => {
    const { start } = setup();
    // 4家 是忠臣的局：百科那局的 25 份（W0000…W0024）
    const seen: string[] = [];
    for (let i = 0; i < 25; i++) seen.push((await start('/模擬 忠臣 4', A)).split('-')[0]);
    expect(new Set(seen).size).toBe(25);
    // 題庫每一局都出過了：照舊開得了題
    expect(await start('/模擬 忠臣 4', A)).toMatch(/-4$/u);
  });

  it('14 days across chats; 30 days for the same spot in the same chat; explicit ids are never blocked', async () => {
    const { start, clock } = setup();
    const first = await start('/模擬 忠臣 4', A);
    // 別的聊天室：14 天內不出同一局
    expect((await start('/模擬 忠臣 4', B)).split('-')[0]).not.toBe(first.split('-')[0]);
    // 指定題號照樣開（同一個聊天室、剛出過）
    expect(await start(`/模擬 ${first}`, A)).toBe(first);

    clock.now += SIM_RECENT_GAME_MS + DAY;
    // 過了 14 天：別的聊天室可以出那一局了
    expect(await start('/模擬 忠臣 4', B)).toBe(first);
    // 同一個聊天室 30 天內還是不出同一題
    expect(await start('/模擬 忠臣 4', A)).not.toBe(first);

    clock.now += SIM_RECENT_CHAT_SPOT_MS + DAY;
    expect(await start('/模擬 忠臣 4', A)).toBe(first);
  });

  it('avoidRecent: false keeps the old behaviour (the same pick every time)', async () => {
    const clock = { now: T0 };
    const e = new SimEngine({ bank: async () => BANK, now: () => clock.now, random: () => () => 0, avoidRecent: false, rateLimit: { windowMs: 1, max: 1_000_000 } });
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      clock.now += 1000;
      const r = await e.handleText('/模擬 忠臣 4', A);
      r?.commit();
      ids.push(/【模擬瓦 ([0-9A-Z-]+)】/u.exec(r?.text ?? '')?.[1] ?? '');
    }
    expect(new Set(ids).size).toBe(1);
  });
});

describe('store and file', () => {
  const store = (now: () => number): SimSessionStore =>
    new SimSessionStore({ ttlMs: Infinity, hardCapMs: Infinity, maxSessions: 10, maxPerChat: 10, maxPerUser: 10 }, undefined, { now });

  it('avoidFor: games within 14 days from any chat, spots within 30 days from this chat only', () => {
    const s = store(() => T0);
    s.noteServed('G1', 'd3', 'line:a', T0 - 20 * DAY);
    s.noteServed('G2', 'A', 'line:b', T0 - 2 * DAY);
    s.noteServed('G3', 'L1', 'line:a', T0 - DAY);
    const a = s.avoidFor('line:a', T0);
    expect([...a.games].sort()).toEqual(['G2', 'G3']);
    expect([...a.spots].sort()).toEqual(['G1:d3', 'G3:L1']);
    expect([...s.avoidFor('line:c', T0).spots]).toEqual([]);
  });

  it('entries older than 30 days are dropped; at most SIM_SERVED_MAX are kept', () => {
    const s = store(() => T0);
    s.noteServed('OLD', 'd1', 'line:a', T0 - 31 * DAY);
    for (let i = 0; i < SIM_SERVED_MAX + 5; i++) s.noteServed(`G${i}`, 'd1', 'line:a', T0 - 1000 + i);
    const served = s.snapshot().served ?? [];
    expect(served.length).toBe(SIM_SERVED_MAX);
    expect(served.some((e) => e[0] === 'OLD')).toBe(false);
    expect(served[0][0]).toBe('G5');
  });

  it('the file keeps the served list; old files without it still load; no room → sessions win', () => {
    const served: SimServed[] = [['G1', 'd3', 'line:abc', T0 - DAY], ['G2', 'A', 'discord:def', T0]];
    const text = snapshotToFileText({ ...emptySnapshot(), served }, T0);
    const back = snapshotFromFile(JSON.parse(text));
    if (back === 'version') throw new Error('version');
    expect(back.snapshot.served).toEqual(served);

    const old = snapshotFromFile({ version: 1, savedAt: T0, sessions: [], ended: [], closed: [], noticed: [], events: [] });
    expect(old !== 'version' && old.snapshot.served).toBeUndefined();
    const bad = snapshotFromFile({ version: 1, savedAt: T0, sessions: [], ended: [], closed: [], noticed: [], events: [], served: [['G1', 'd3', 'line:abc'], 'x', ['G2', 'A', 'c', T0]] });
    expect(bad !== 'version' && bad.snapshot.served).toEqual([['G2', 'A', 'c', T0]]);

    // 放不下：只留最新的幾筆，檔案不超過上限
    const many: SimServed[] = Array.from({ length: 50 }, (_, i) => [`G${i}`, 'd1', 'line:abc', T0 + i]);
    const tight = snapshotToFileText({ ...emptySnapshot(), served: many }, T0, 400);
    expect(Buffer.byteLength(tight, 'utf8')).toBeLessThanOrEqual(400);
    const kept = (JSON.parse(tight) as { served?: SimServed[] }).served ?? [];
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(50);
    expect(kept[kept.length - 1]).toEqual(many[49]);
  });

  it('mergeSnapshots: union, the later time wins for the same chat and spot', () => {
    const remote = { ...emptySnapshot(), served: [['G1', 'd3', 'line:a', 10], ['G2', 'A', 'line:a', 20]] as SimServed[] };
    const local = { ...emptySnapshot(), served: [['G1', 'd3', 'line:a', 30], ['G1', 'd3', 'line:b', 5]] as SimServed[] };
    expect(mergeSnapshots(remote, local).served).toEqual([['G1', 'd3', 'line:b', 5], ['G2', 'A', 'line:a', 20], ['G1', 'd3', 'line:a', 30]]);
    expect(mergeSnapshots(emptySnapshot(), emptySnapshot()).served).toBeUndefined();
  });

  it('a restarted server (replace) still avoids what the old one served', () => {
    const a = store(() => T0);
    a.noteServed('G1', 'd3', 'line:a', T0 - DAY);
    const b = store(() => T0);
    b.replace(a.snapshot());
    expect(b.avoidFor('line:z', T0).games.has('G1')).toBe(true);
  });
});
