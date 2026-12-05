import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const doc = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').split('\n');
const summary = json('../src/data/acdSummary.json');
const original = json('../../../docs/ai/gap/acd-openings.json');
const outcomeLines = doc('../../../docs/ai/gap/acd-subset-tables.md');
const openingLines = doc('../../../docs/ai/gap/acd-openings.md');
const round1 = (n) => Math.round(n * 10) / 10;

test('ACD 快照有 10 個梅林座位、12 條固定開局，且來源為公開檔', () => {
  assert.equal(summary.schema, 1);
  assert.equal(summary.isLive, false);
  assert.equal(summary.overview.bot.games, 151200);
  assert.equal(summary.overview.human.games, 2209);
  assert.equal(summary.merlinSeats.length, 10);
  assert.equal(summary.fixedOpenings.length, 12);
  assert.equal(new Set(summary.merlinSeats.map((x) => x.seat)).size, 10);
  assert.equal(new Set(summary.fixedOpenings.map((x) => x.id)).size, 12);
  assert.ok(summary.merlinSeats.some((x) => x.seat === '0家'));
});

test('ACD 三種結局及紅方勝率保持一致', () => {
  for (const key of ['bot', 'human']) {
    const entry = summary.overview[key];
    assert.ok(Math.abs(entry.threeRedPct + entry.merlinKilledPct + entry.threeBluePct - 100) <= 0.12);
    assert.ok(Math.abs(entry.threeRedPct + entry.merlinKilledPct - entry.redWinPct) <= 0.12);
    assert.ok(outcomeLines[entry.sourceLine - 1].includes(entry.games.toString()));
  }
});

test('梅林座位的 n、勝率、區間與研究報表同列相符', () => {
  for (const seat of summary.merlinSeats) {
    const line = outcomeLines[seat.sourceLine - 1];
    assert.ok(line.includes('| ' + seat.seat + ' |'));
    assert.ok(line.includes(seat.humanGames + '：' + seat.humanRedWinPct + '%'));
    assert.ok(line.includes('[' + seat.humanLowPct + ', ' + seat.humanHighPct + ']'));
    assert.ok(line.includes(seat.botRedWinPct.toFixed(1) + '%'));
  }
});

test('12 條固定線的成對藍勝差與原始 JSON 完全一致（顯示到一位小數）', () => {
  for (const entry of summary.fixedOpenings) {
    const line = original.lines.find((item) => item.id === entry.id);
    assert.ok(line?.vsBase?.blueWin);
    assert.equal(entry.games, line.games);
    assert.equal(entry.blueWinDiffPp, round1(100 * line.vsBase.blueWin.mean));
    assert.equal(entry.ciLowPp, round1(100 * line.vsBase.blueWin.low));
    assert.equal(entry.ciHighPp, round1(100 * line.vsBase.blueWin.high));
    assert.ok(openingLines[entry.sourceLine - 1].startsWith('| ' + entry.id + ' |'));
  }
});
