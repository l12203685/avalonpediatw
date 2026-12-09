import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseLeaderboard } from '../src/utils/arena.ts';
import { knightRadarAxes, parseRadarPaired } from '../src/utils/knightRadar.ts';

const snapshot = JSON.parse(readFileSync(new URL('../../../arena/leaderboard.json', import.meta.url), 'utf8'));

test('榜上三軸使用該陣營席次與出刀次數；對照使用各自的配對組數', () => {
  const board = parseLeaderboard(snapshot);
  assert.ok(board);
  assert.equal(board.bots.length, snapshot.bots.length);
  assert.ok(board.bots.some((b) => knightRadarAxes(b).every((a) => a.rate !== null)));
  board.bots.forEach((bot, i) => {
    const raw = snapshot.bots[i];
    const [blue, red, assassin] = knightRadarAxes(bot);
    assert.deepEqual(blue, { key: 'blue', n: raw.blue.seats, rate: raw.blue.seats ? raw.blue.winRate : null });
    assert.deepEqual(red, { key: 'red', n: raw.red.seats, rate: raw.red.seats ? raw.red.winRate : null });
    assert.deepEqual(assassin, { key: 'assassin', n: raw.assassin.tries, rate: raw.assassin.tries ? raw.assassin.hits / raw.assassin.tries : null });
    if (raw.paired?.all?.n > 1) {
      const { n, diff, low, high } = raw.paired.all;
      assert.deepEqual(bot.paired, { n, diff, low, high, complete: raw.paired.complete === true });
    }
  });
});

test('有分母的 0% 是證據；分母為 0 或未提供時沒有勝率', () => {
  const input = { blue: { seats: 8, winRate: 0 }, red: { seats: 0, winRate: 0 }, assassin: { tries: 5, hits: 0 } };
  assert.deepEqual(knightRadarAxes(input), [
    { key: 'blue', n: 8, rate: 0 }, { key: 'red', n: 0, rate: null }, { key: 'assassin', n: 5, rate: 0 },
  ]);
  assert.ok(knightRadarAxes({}).every(({ n, rate }) => n === null && rate === null));
});

test('錯誤分母、缺分子或超過定義範圍時不補成 0%', () => {
  for (const seats of [null, undefined, 0, -1, 1.5, Infinity, '8', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(knightRadarAxes({ blue: { seats, winRate: 0 } })[0].rate, null);
  }
  for (const winRate of [null, undefined, -0.1, 1.01, NaN, '0']) {
    assert.deepEqual(knightRadarAxes({ red: { seats: 8, winRate } })[1], { key: 'red', n: 8, rate: null });
  }
  for (const hits of [null, undefined, -1, 0.5, 6, '0']) {
    assert.deepEqual(knightRadarAxes({ assassin: { tries: 5, hits } })[2], { key: 'assassin', n: 5, rate: null });
  }
});

test('單軸不完整仍保留榜單和其他有效軸，缺基本評分資料仍拒絕', () => {
  const [good, original] = snapshot.bots;
  const incomplete = { ...original, blue: undefined, red: { seats: 6, winRate: 0 }, assassin: { tries: 4, hits: 1 } };
  const raw = { ...snapshot, bots: [good, incomplete] };
  const board = parseLeaderboard(raw);
  assert.ok(board);
  assert.equal(board.bots.length, 2);
  assert.deepEqual(knightRadarAxes(board.bots[1]), [
    { key: 'blue', n: null, rate: null }, { key: 'red', n: 6, rate: 0 }, { key: 'assassin', n: 4, rate: 0.25 },
  ]);
  assert.equal(parseLeaderboard({ ...raw, bots: [good, { ...incomplete, rating: undefined }] }), null);
});

test('配對區間不能拿缺值拼出 0；允許真實零差、未完成及原報表未截斷區間', () => {
  const all = { n: 15, diff: 0, low: 0, high: 0 };
  assert.deepEqual(parseRadarPaired({ all, complete: true }), { ...all, complete: true });
  assert.deepEqual(parseRadarPaired({ all }), { ...all, complete: false });
  assert.equal(parseRadarPaired({ all: { ...all, n: 1 } }), undefined);
  assert.equal(parseRadarPaired({ all: { ...all, n: '15' } }), undefined);
  assert.equal(parseRadarPaired({ all: { ...all, low: undefined } }), undefined);
  assert.equal(parseRadarPaired({ all: { ...all, low: 1 } }), undefined);
  assert.equal(parseRadarPaired({ all: { ...all, high: NaN } }), undefined);
  assert.deepEqual(parseRadarPaired({ all: { n: 2, diff: -50, low: -148, high: 48 }, complete: false }), {
    n: 2, diff: -50, low: -148, high: 48, complete: false,
  });
});
