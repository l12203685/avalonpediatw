/**
 * 站長裁定不要記的局（資料集的 ruledOut）與更正前的原紀錄（asRecorded）：引擎不算進任何數字，
 * 只在這些局出現的名字也不在名單上。名字全是虛構的。
 */
import { describe, expect, it } from 'vitest';
import { computeStats, decodeGamesDataset, type GamesDataset } from '@avalon/shared/stats';
import { TEN, makeDataset, type GameSpec } from './datasetBuilder';

const COUNTED: GameSpec[] = Array.from({ length: 12 }, (_, i) => ({
  id: String(i + 1), date: `2026-10-${String(i + 1).padStart(2, '0')}`, outcome: ['三紅', '三藍死', '三藍活'][i % 3],
  kill: ['', '6', '7'][i % 3], names: TEN.map((_, s) => TEN[(s + i) % 10]),
}));
const RULED: GameSpec = { id: '99', date: '2026-10-05', outcome: '三紅', names: ['虛構子', ...TEN.slice(1)] };

/** generate_cache.encode_games_dataset 的形狀：名單含 ruledOut 的名字，列放在另一個鍵。 */
function withRuledOut(): GamesDataset {
  const all = makeDataset([...COUNTED, RULED]);
  return { ...all, games: all.games.slice(0, -1), ruledOut: all.games.slice(-1), asRecorded: all.games.slice(0, 1) };
}

describe('games the site owner ruled out', () => {
  const plain = decodeGamesDataset(makeDataset(COUNTED));
  const ruled = decodeGamesDataset(withRuledOut());

  it('are in no list of games and bring no player with them', () => {
    expect(ruled.games.map((g) => g.id)).toEqual(COUNTED.map((g) => g.id));
    expect(ruled.dataset.players).toEqual(plain.dataset.players);
    expect(ruled.dataset.players).not.toContain('虛構子');
    expect(ruled.botGames).toBeUndefined();
  });

  it('change no number', () => {
    const ctx = { asOf: '2026-10-31' };
    expect(JSON.stringify(computeStats(ruled, ctx, null))).toBe(JSON.stringify(computeStats(plain, ctx, null)));
  });
});
