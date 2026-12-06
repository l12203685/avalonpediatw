import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { gameDbToReplay, loadGameDbReplays, orderReplayAuditGames } from './gameDbReplay';
import { parseReplayGame, type ReplayGame } from './sheetsReplay';

const proposal = (team: string, votes: string[] = []) => ({ team, votes });
const round = (mission: string, ...proposals: ReturnType<typeof proposal>[]) => ({ proposals, mission });

/** Entirely synthetic; no source-game, player or account identifiers. */
function fixture() {
  return {
    id: 'S42', kind: 'real', status: 'ok',
    fp: '123456|780,123,1234,1234,1234,1234,1234,1256|oox,ooox,ooox',
    sources: [{ src: 'sheet', id: 'S42' }],
    game: {
      config: '123456', outcome: '三紅', assassination: '',
      rounds: [
        round('oox', proposal('780'), proposal('123', ['456+'])),
        round('ooox', ...Array.from({ length: 5 }, () => proposal('1234'))),
        round('ooox', proposal('1256')),
      ],
      lakes: [{ after: 2, holder: '0', target: '7', claim: '?' }],
    },
  };
}

function game(value: unknown = fixture()): ReplayGame {
  const result = gameDbToReplay(value);
  if (!result.ok) throw new Error(result.reason);
  return result.game;
}

function cache(...ids: string[]) {
  const row = fixture();
  const votes = row.game.rounds.flatMap((r, ri) =>
    r.proposals.map((p, pi) => [ri + 1, pi + 1, p.team, '']));
  return {
    fields: ['id', 'src', 'config', 'votes', 'missions', 'seats', 'cat'],
    vocab: { category: ['線瓦'] },
    players: Array.from({ length: 10 }, (_, i) => 'synthetic-seat-' + (i + 1)),
    games: ids.map(id => [id, 0, row.game.config, votes,
      row.game.rounds.map(r => r.mission).join('|'), Array.from({ length: 10 }, (_, i) => i), 0]),
  };
}

describe('game_db direct replay', () => {
  it('matches legacy replay semantics on a synthetic complete record', () => {
    const row = fixture();
    const legacy = parseReplayGame({
      流水號: row.id, 配置: '123456', 結果: '三紅', 刺殺: '',
      文字記錄: ['780', '123 456+', 'oox', '1234', '1234', '1234', '1234', '1234',
        'ooox', '0>7 ?', '1256', 'ooox'].join('\n'),
    });
    if (!legacy.ok) throw new Error(legacy.reason);
    expect(game()).toEqual(legacy.game);
  });

  it('does not fabricate votes or names; preserves 0家, leaders, forced attempts and unknown lake claim', () => {
    const g = game();
    expect(g.names).toEqual(Array(10).fill(''));
    expect(g.proposals[0].teamSeats).toEqual([7, 8, 10]);
    expect(g.proposals.map(p => p.leaderSeat)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(g.proposals[1].votesReliable).toBe(true);
    expect(g.proposals[1].approveCount).toBe(6);
    expect(g.proposals[6]).toMatchObject({ attempt: 5, forced: true, votesReliable: false, wentOnMission: true });
    expect(g.proposals[7]).toMatchObject({ wentOnMission: true, votesReliable: false });
    expect(g.lakes).toEqual([{ round: 2, holderSeat: 10, targetSeat: 7, claim: null }]);
    expect(g.lakeChainValid).toBe(true);
  });

  it('supports mixed anomaly tokens retained by game_db', () => {
    const row = fixture();
    row.game.rounds[0].proposals[1].votes = ['4567+1-'];
    const p = game(row).proposals[1];
    expect(p.plusSeats).toEqual([4, 5, 6, 7]);
    expect(p.minusSeats).toEqual([1]);
    expect(p.approveCount).toBe(6);
    expect(p.votesReliable).toBe(true);
  });

  it('does not turn inferred all-white votes into recorded votes', () => {
    const row = { ...fixture(), inferred_votes: [{ round: 3, attempt: 1, kind: 'all_white_after_success' }] };
    expect(game(row).proposals[7]).toMatchObject({ approveCount: 4, votesReliable: false });
  });

  it('uses two fails for the fourth quest, not one', () => {
    const row = fixture();
    row.game.rounds = [
      round('oox', proposal('123')),
      round('oooo', proposal('1234')),
      round('ooox', proposal('1234')),
      round('oooox', proposal('12345')),
      round('oooox', proposal('12345')),
    ];
    row.game.lakes = [
      { after: 2, holder: '0', target: '7', claim: 'o' },
      { after: 3, holder: '7', target: '8', claim: 'o' },
      { after: 4, holder: '8', target: '9', claim: 'o' },
    ];
    const g = game(row);
    expect(g.quests.map(q => q.failed)).toEqual([true, false, true, false, true]);
    expect(g.winner).toBe('evil');
    expect(g.lakeChainValid).toBe(true);
  });

  it('keeps canonical lake corrections and does not rewrite a nonstandard chain', () => {
    const row = fixture();
    row.game.lakes[0].holder = '8';
    const g = game({ ...row, autoFixes: [{ kind: 'lake_chain', lake: 1, field: 'holder', from: '', to: '8' }] });
    expect(g.lakes[0].holderSeat).toBe(8);
    expect(g.lakeChainValid).toBe(false);
    expect(g.lakeAutoFixes).toEqual([{ kind: 'lake_chain', lake: 1, field: 'holder', from: null, to: 8 }]);
  });

  it('validates the assassination target and allows unknown targets without guessing', () => {
    const row = fixture();
    row.game.rounds = [round('ooo', proposal('789')), round('oooo', proposal('6789')), round('oooo', proposal('6789'))];
    row.game.outcome = '三藍死';
    row.game.assassination = '6';
    expect(game(row)).toMatchObject({ winner: 'evil', assassinTargetSeat: 6 });
    row.game.assassination = '?';
    expect(game(row).assassinTargetSeat).toBeUndefined();
    row.game.assassination = '1';
    expect(gameDbToReplay(row)).toEqual({ ok: false, reason: 'assassin-teammate' });
    row.game.assassination = '7';
    expect(gameDbToReplay(row)).toEqual({ ok: false, reason: 'outcome-mismatch' });
  });

  it('rejects nonhuman, external, inferred, invalid and incomplete records', () => {
    const base = fixture();
    const rows = [
      { ...base, kind: 'bot' }, { ...base, kind: 'sim' }, { ...base, external: true },
      { ...base, status: 'error' }, { ...base, status: 'unreadable' }, { ...base, completed: {} },
      { ...base, game: null }, { ...base, game: { ...base.game, config: '112345' } },
      { ...base, game: { ...base.game, rounds: base.game.rounds.slice(0, 2) } },
    ];
    for (const row of rows) expect(gameDbToReplay(row).ok).toBe(false);
    const tooMany = fixture();
    tooMany.game.rounds[1].proposals.push(proposal('1234'));
    expect(gameDbToReplay(tooMany)).toEqual({ ok: false, reason: 'bad-proposal-count' });
    const invalidVotes = fixture();
    invalidVotes.game.rounds[0].proposals[0].votes = ['7+'];
    expect(gameDbToReplay(invalidVotes)).toEqual({ ok: false, reason: 'bad-vote-mark' });
    const invalidCards = fixture();
    invalidCards.game.rounds[0].proposals[1].team = '789';
    invalidCards.game.rounds[0].proposals[1].votes = [];
    expect(gameDbToReplay(invalidCards)).toEqual({ ok: false, reason: 'too-many-fails' });
  });

  it('joins optional names only in memory by ID plus fingerprint; does not mutate the inputs', () => {
    const doc = { games: [fixture()] };
    const source = cache('42', '43');
    const before = JSON.stringify([doc, source]);
    const unnamed = loadGameDbReplays(doc);
    expect(unnamed.named).toBe(0);
    expect(unnamed.games[0].names.every(n => n === '')).toBe(true);
    const named = loadGameDbReplays(doc, source);
    expect(named.named).toBe(1);
    expect(named.games[0].names).toEqual(source.players);
    expect(JSON.stringify([doc, source])).toBe(before);
  });

  it('allows a unique fingerprint fallback and rejects ambiguous or superseded joins', () => {
    const row = { ...fixture(), id: 'S99', sources: [] };
    expect(loadGameDbReplays({ games: [row] }, cache('42')).named).toBe(1);
    expect(loadGameDbReplays({ games: [row] }, cache('42', '43')).named).toBe(0);
    const blocked = { ...row, sources: [{ src: 'sheet', id: 'S42', superseded: 'test' }] };
    expect(loadGameDbReplays({ games: [blocked] }, cache('42')).named).toBe(0);
    expect(loadGameDbReplays({ games: [{ ...row, fp: 'wrong' }] }, cache('42')).named).toBe(0);
    const conflicting = cache('99', '42');
    // S99 exists, but its fingerprint differs; do not attach the S42 names.
    conflicting.games[0][2] = '123465';
    expect(loadGameDbReplays({ games: [row] }, conflicting).named).toBe(0);
  });

  it('reports aggregate rejections and rejects duplicate canonical IDs', () => {
    const good = fixture();
    const loaded = loadGameDbReplays({ games: [good, { ...good, kind: 'bot' }] });
    expect(loaded.games).toHaveLength(1);
    expect(loaded.rejected).toEqual({ 'not-local-human': 1 });
    expect(() => loadGameDbReplays({ games: [good, good] })).toThrow('Duplicate eligible game_db id');
    expect(() => loadGameDbReplays({})).toThrow('missing games array');
  });
  
  it('orders invariant samples by stable sheet ID without mutating database order', () => {
    const base = game();
    const input = ['S100', 'Dsynthetic', 'S2', 'S10', 'S1'].map(id => ({ ...base, id }));
    expect(orderReplayAuditGames(input).map(g => g.id)).toEqual(['S1', 'S2', 'S10', 'S100', 'Dsynthetic']);
    expect(input.map(g => g.id)).toEqual(['S100', 'Dsynthetic', 'S2', 'S10', 'S1']);
  });

  it('validates the current canonical database without fixed corpus counts or names', () => {
    const file = path.resolve(__dirname, '../../../game_db.json');
    const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as { games: unknown[] };
    const result = loadGameDbReplays(doc);
    const rejectedCount = Object.values(result.rejected).reduce((a, b) => a + b, 0);
    expect(result.games.length).toBeGreaterThan(0);
    expect(result.games.length + rejectedCount).toBe(doc.games.length);
    expect(result.named).toBe(0);
    // Known ineligible cohorts and recorded vote inconsistencies may grow
    // with nightly data. Other conversion failures need explicit review.
    const allowedReasons = new Set(['not-local-human', 'bad-status', 'inferred-completion', 'bad-vote-mark']);
    expect(Object.keys(result.rejected).filter(reason => !allowedReasons.has(reason))).toEqual([]);
    for (const g of result.games) {
      expect(g.names.every(n => n === '')).toBe(true);
      const red = g.quests.filter(q => q.failed).length;
      expect(red === 3 || g.quests.length - red === 3).toBe(true);
      expect(g.proposals.every((p, i) => p.globalIndex === i && p.leaderSeat === i % 10 + 1)).toBe(true);
    }
  }, 60_000);
});
