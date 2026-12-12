import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isFinishedPracticeArchive,
  observedPracticeQuestCard as project,
} from '../src/components/practice/observedPracticeQuestCard.ts';
import { practiceArchive } from './fixtures/observed-practice.mjs';

const fail = { round: 2, attempt: 5, seat: 10, role: 'oberon', team: 'evil', card: 'fail' };
const success = { ...fail, seat: 1, role: 'mordred', card: 'success' };

test('a recorded card yields just round, attempt, seat, role, side and actual card', () => {
  assert.deepEqual(project(practiceArchive()), fail);
});

test('a red bot can play success in a failed quest; neither faction nor aggregate supplies the card', () => {
  const archive = practiceArchive();
  archive.entries.push({
    ...archive.entries[0], id: 16, botSeat: 1, botRole: 'mordred', source: 'fallback', detail: { card: 'success' },
  });
  assert.deepEqual(project(archive), success);
  assert.deepEqual(archive.entries.map((entry) => entry.id), [17, 16]);
});

test('an ambiguous earliest card does not prevent a later, independently verified card', () => {
  const archive = practiceArchive();
  archive.entries.push({ ...archive.entries[0], id: 19 });
  archive.entries.push({
    ...archive.entries[0], id: 20, botSeat: 1, botRole: 'mordred', detail: { card: 'success' },
  });
  assert.deepEqual(project(archive), success);
});

for (const [label, makeInvalid] of [
  ['missing archive marker', (a) => { delete a.history.stored; }],
  ['archive ID mismatch', (a) => { a.history.gameId = 'PRACTICE-TEST02'; }],
  ['no completion time', (a) => { delete a.endedAt; }],
  ['no winner', (a) => { a.winner = null; }],
]) {
  test('not an eligible finished archive: ' + label, () => {
    const archive = practiceArchive();
    makeInvalid(archive);
    assert.equal(isFinishedPracticeArchive(archive), false);
    assert.equal(project(archive), null);
  });
}

for (const [label, makeInvalid] of [
  ['legacy archive without scoresheet', (a) => { delete a.scoresheet; }],
  ['legacy archive without vote history', (a) => { delete a.scoresheet.voteHistory; }],
  ['missing actual card despite full scoresheet', (a) => { delete a.entries[0].detail; }],
  ['ineligible event kind', (a) => { a.entries[0].kind = 'team_vote'; }],
  ['wrong source', (a) => { a.entries[0].source = 'diagnostics'; }],
  ['event after archive end', (a) => { a.entries[0].at = a.endedAt + 1; }],
  ['no matching actor', (a) => { a.seats.pop(); }],
  ['actor not a bot', (a) => { a.seats[9].isBot = false; }],
  ['actor role mismatch', (a) => { a.entries[0].botRole = 'assassin'; }],
  ['actor side mismatch', (a) => { a.entries[0].botTeam = 'good'; }],
  ['role mapped to wrong side', (a) => { a.entries[0].botRole = a.seats[9].role = 'merlin'; }],
  ['unknown role accepted by neither label nor projection', (a) => { a.entries[0].botRole = a.seats[9].role = '__proto__'; }],
  ['conflicting canonical player ID', (a) => { a.seats[4].playerId = 's10'; }],
  ['invalid round', (a) => { a.entries[0].round = 6; }],
  ['wrong proposal attempt', (a) => { a.entries[0].attempt = 4; }],
  ['proposal not approved', (a) => { a.scoresheet.voteHistory[0].approved = false; }],
  ['multiple approved proposals', (a) => { a.scoresheet.voteHistory.push({ ...a.scoresheet.voteHistory[0], attempt: 4 }); }],
  ['proposal membership mismatch', (a) => { a.scoresheet.voteHistory[0].team[0] = 's3'; }],
  ['actor not on the matching approved team', (a) => {
    a.scoresheet.voteHistory[0].team[2] = a.scoresheet.questHistory[0].team[0] = 's3';
  }],
  ['duplicate team member', (a) => { a.scoresheet.voteHistory[0].team[0] = 's10'; }],
  ['contradictory aggregate', (a) => { a.scoresheet.questHistory[0].failCount = 0; }],
  ['too many claimed individual failures', (a) => {
    a.entries.push({ ...a.entries[0], id: 18, botSeat: 1, botRole: 'mordred' });
  }],
  ['duplicate entry ID', (a) => { a.entries.push({ ...a.entries[0], kind: 'team_vote' }); }],
  ['duplicate card slot even with an invalid second ID', (a) => { a.entries.push({ ...a.entries[0], id: 0 }); }],
  ['impossible fail from blue faction', (a) => {
    a.entries[0].botRole = a.seats[9].role = 'loyal';
    a.entries[0].botTeam = a.seats[9].team = 'good';
  }],
]) {
  test('still finished, but card stays unavailable: ' + label, () => {
    const archive = practiceArchive();
    makeInvalid(archive);
    assert.equal(isFinishedPracticeArchive(archive), true);
    assert.equal(project(archive), null);
  });
}
