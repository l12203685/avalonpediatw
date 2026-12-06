import assert from 'node:assert/strict';
import test from 'node:test';
import { seatText, formatSeatsDigitString, formatAnomalyVotes } from '../src/utils/seatDisplay.ts';
import { addCounts } from '../src/utils/analysisDisplay.ts';
import { rankClass } from '../src/components/analysis/ui/tokens.ts';
import { dayValue, fmtTick, timeTicks } from '../src/components/analysis/radar/timeAxis.ts';
import { formatFractionPercent } from '../src/utils/arenaFormat.ts';
import { subscribeHashChannel } from '../src/utils/hashChannel.ts';

test('seat 10 stays last and displays as 0 without mutating seats', () => {
  const seats = [10, 6, 1];
  assert.equal(seatText(10), '0家');
  assert.equal(seatText(1), '1家');
  assert.equal(formatSeatsDigitString(seats), '160');
  assert.deepEqual(seats, [10, 6, 1]);
  assert.equal(formatAnomalyVotes(seats, [8, 2]), '160- 28+');
  assert.equal(formatAnomalyVotes([], [1]), '1+');
  assert.equal(formatAnomalyVotes([10], []), '0-');
  assert.equal(formatAnomalyVotes([], []), '');
});

test('preserves ordered podium classes and distinct outcome counts', () => {
  assert.deepEqual([1, 2, 3, 4].map(rankClass), [
    'text-amber-300', 'text-gray-200', 'text-orange-300', 'text-zinc-500',
  ]);
  assert.deepEqual(addCounts(undefined, { 三紅: 1, 三藍死: 2, 三藍活: 3 }), { 三紅: 1, 三藍死: 2, 三藍活: 3 });
  assert.deepEqual(addCounts({ 三紅: 2, 三藍死: 3, 三藍活: 4 }, { 三紅: 1, 三藍死: 2, 三藍活: 3 }), { 三紅: 3, 三藍死: 5, 三藍活: 7 });
});

test('arena fraction stays one digit, and UTC time ticks preserve calendar boundaries', () => {
  assert.deepEqual([0, 0.2957, 1].map(formatFractionPercent), ['0.0%', '29.6%', '100.0%']);
  const monthly = timeTicks(dayValue('2025-12-04'), dayValue('2026-03-05'), 7);
  assert.deepEqual(monthly.map(t => fmtTick(t, false)), ['2026/1', '2026/2', '2026/3']);
  const yearly = timeTicks(dayValue('2021-04-05'), dayValue('2026-12-05'), 3);
  assert.deepEqual(yearly.map(t => fmtTick(t, true)), ['2022', '2024', '2026']);
});

test('hash channel hears navigation and its own custom event, and detaches all listeners', () => {
  const hadWindow = Object.hasOwn(globalThis, 'window');
  const previous = globalThis.window;
  const fake = new EventTarget();
  globalThis.window = fake;
  try {
    let calls = 0;
    const stop = subscribeHashChannel('avalon:records-hash', () => { calls++; });
    const fire = () => {
      for (const event of ['hashchange', 'popstate', 'avalon:records-hash', 'avalon:ai-games-hash']) {
        fake.dispatchEvent(new Event(event));
      }
    };
    fire();
    assert.equal(calls, 3);
    stop();
    fire();
    assert.equal(calls, 3);
  } finally {
    if (hadWindow) globalThis.window = previous;
    else delete globalThis.window;
  }
});
