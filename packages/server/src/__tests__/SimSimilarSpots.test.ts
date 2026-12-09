/**
 * 模擬瓦「同樣局面的其他局」（站長 2026-12-02：「你的值得想 應該是放同樣狀況的其他局 而不是同一局」）。
 * 對局都是編的（fixtures/simGames.ts），沒有真實玩家。
 */
import { describe, expect, it } from 'vitest';
import { buildSimBank } from '../bots/simulation/bank';
import { bankEntryFor } from '../bots/simulation/bankCodec';
import { parseSimCommand } from '../bots/simulation/commands';
import { similarSpotsLine } from '../bots/simulation/replies';
import { SimEngine } from '../bots/simulation/session';
import { stageDecision, type SimGame } from '../bots/simulation/scenario';
import { SIMILAR_SPOTS_MAX, similarSpots, situationOf } from '../bots/simulation/similarSpots';
import { GAME_WIKI_CFG, GAME_WIKI_TEXT, midRow, parsedGame, shortRow, simRow, wikiRow } from './fixtures/simGames';

const WIKI = parsedGame(wikiRow());
/** 同一局但第 1 局 2 張失敗：比數一樣（0藍1紅），之前的失敗牌張數不一樣。 */
const WIKI_TWO_FAILS = parsedGame(simRow('T-0101', GAME_WIKI_TEXT.replace('157\noox', '157\noxx'), GAME_WIKI_CFG, '1', '三藍死'));
/** 同一局但配置換掉：同一個位置、比數、失敗牌，隊長的角色不一樣。 */
const WIKI_OTHER_ROLES = parsedGame(simRow('T-0102', GAME_WIKI_TEXT, '123456', '6', '三藍死'));
const MID = parsedGame(midRow());
const SHORT = parsedGame(shortRow());

function bankOf(games: Array<[SimGame, string]>) {
  return buildSimBank({ version: 1, builtFrom: 'test', games: games.map(([g, id]) => ({ ...bankEntryFor({ ...g, names: [] }, 'X'), id })) });
}

const BANK = bankOf([
  [WIKI, 'W0000'], [WIKI, 'W0001'], [WIKI, 'W0002'], [WIKI, 'W0003'],
  [WIKI_TWO_FAILS, 'F0000'], [WIKI_OTHER_ROLES, 'R0000'], [MID, 'M0000'], [SHORT, 'S0000'],
]);
const gi = (id: string): number => BANK.byId.get(id) as number;
const proposal = (id: string, round: number, attempt: number) =>
  ({ kind: 'proposal' as const, proposal: stageDecision(BANK.games[gi(id)], { round, attempt }) as number });
const gameOf = (exerciseId: string): string => exerciseId.split('-')[0];

// 全名和牌譜簡寫（梅 派 娜 德 奧 忠；#343 起莫德雷德簡寫「德」）。
const ROLE_WORDS = /梅林|派西|莫甘娜|刺客|莫德雷德|莫德|奧伯倫|忠臣|紅方|藍方|好人|壞人|[梅派娜德奧忠]/u;

describe('similarSpots', () => {
  it('suggests spots from other games only, never the current one', () => {
    const ids = similarSpots(BANK, gi('W0000'), proposal('W0000', 3, 2));
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThanOrEqual(SIMILAR_SPOTS_MAX);
    expect(ids.map(gameOf)).not.toContain('W0000');
    expect(new Set(ids.map(gameOf)).size).toBe(ids.length); // one per game
  });

  it('same position and same score so far; other scores are left out', () => {
    // 第 2 局第 2 次：百科那局 0藍1紅；S0000 第 1 局成功（1藍0紅）→ 不推薦，就算它也有 2-2。
    const target = situationOf(BANK.games[gi('W0000')], proposal('W0000', 2, 2));
    expect(target).toMatchObject({ position: '2-2', blue: 0, red: 1 });
    expect(stageDecision(BANK.games[gi('S0000')], { round: 2, attempt: 2 })).not.toBeNull();
    const ids = similarSpots(BANK, gi('W0000'), proposal('W0000', 2, 2));
    expect(ids.every((id) => id.endsWith('-2-2'))).toBe(true);
    expect(ids.map(gameOf)).not.toContain('S0000');
    for (const id of ids) {
      const g = BANK.games[gi(gameOf(id))];
      expect(situationOf(g, proposal(g.id, 2, 2))).toMatchObject({ blue: 0, red: 1 });
    }
  });

  it('prefers the same fail cards, then the same role of the asker (internally)', () => {
    // 第 3 局第 2 次，1藍1紅：W000x 失敗牌 1,0 而且角色一樣；R0000 失敗牌一樣、角色不一樣；F0000 2,0；M0000 0,1。
    const ids = similarSpots(BANK, gi('W0000'), proposal('W0000', 3, 2), 10);
    expect(ids.slice(0, 3).map(gameOf).sort()).toEqual(['W0001', 'W0002', 'W0003']);
    expect(ids.map(gameOf).indexOf('R0000')).toBe(3);
    expect(ids.map(gameOf).slice(4).sort()).toEqual(['F0000', 'M0000']);
    // Shown: the best three.
    expect(similarSpots(BANK, gi('W0000'), proposal('W0000', 3, 2)).map(gameOf).sort()).toEqual(['W0001', 'W0002', 'W0003']);
  });

  it('lake spots follow the lake-quiz buckets (same lake, same score, same fail cards before it)', () => {
    // 第 1 次湖（第 2 局後）：百科那局 1藍1紅、前一局 0 張失敗；M0000 前一局 1 張 → 不推薦；S0000 已經兩藍 → 不出題。
    const ids = similarSpots(BANK, gi('W0000'), { kind: 'lake', lake: 0 });
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => id.endsWith('-L1'))).toBe(true);
    expect(ids.map(gameOf)).not.toContain('M0000');
    expect(ids.map(gameOf)).not.toContain('S0000');
  });

  it('assassination spots match on the score (三藍 + same number of reds)', () => {
    const ids = similarSpots(BANK, gi('W0000'), { kind: 'assassin' }, 10);
    expect(ids.every((id) => id.endsWith('-A'))).toBe(true);
    expect(ids.map(gameOf)).not.toContain('M0000'); // 3藍2紅
    expect(ids.map(gameOf)).not.toContain('S0000'); // 3藍0紅
  });

  it('deterministic per question; different questions can differ', () => {
    const a = similarSpots(BANK, gi('W0000'), proposal('W0000', 3, 2));
    expect(similarSpots(BANK, gi('W0000'), proposal('W0000', 3, 2))).toEqual(a);
    const big = buildSimBank({
      version: 1, builtFrom: 'test',
      games: Array.from({ length: 30 }, (_, i) => ({ ...bankEntryFor({ ...WIKI, names: [] }, 'X'), id: `W${String(i).padStart(4, '0')}` })),
    });
    const q = (id: string) => ({ kind: 'proposal' as const, proposal: stageDecision(big.games[big.byId.get(id) as number], { round: 3, attempt: 2 }) as number });
    const x = similarSpots(big, 0, q('W0000'));
    expect(similarSpots(big, 0, q('W0000'))).toEqual(x);
    expect(x).toHaveLength(SIMILAR_SPOTS_MAX);
    // The seed is the question: another game's same spot gets its own pick.
    expect(similarSpots(big, 1, q('W0001'))).not.toEqual(x);
  });

  it('information-set invariance: only the viewpoint seat\'s role is read, so other seats\' hidden roles change nothing', () => {
    // 同一局、同一個公開紀錄、作答那一家的角色一樣，只換別的座位的角色（每一種換法都試）→ 推薦的題號和順序完全一樣。
    // 作答那一家的角色在題目第一行就寫給大家看（「你是 2家・派西維爾」），不是隱藏資訊。
    const cases: Array<[string, (g: SimGame) => { kind: 'proposal'; proposal: number } | { kind: 'lake'; lake: number } | { kind: 'assassin' }, number]> = [
      ['3-2', (g) => ({ kind: 'proposal', proposal: stageDecision(g, { round: 3, attempt: 2 }) as number }), 2],
      ['1-4', (g) => ({ kind: 'proposal', proposal: stageDecision(g, { round: 1, attempt: 4 }) as number }), 4],
      ['L1', () => ({ kind: 'lake', lake: 0 }), 10],
      ['A', () => ({ kind: 'assassin' }), 7],
    ];
    const real = BANK.games[gi('W0000')];
    for (const [, ref, viewer] of cases) {
      expect(real.proposals.length).toBeGreaterThan(0);
      const expected = similarSpots(BANK, gi('W0000'), ref(real), 10);
      expect(expected.length).toBeGreaterThan(0);
      const others = Array.from({ length: 10 }, (_, i) => i + 1).filter((s) => s !== viewer);
      for (let k = 1; k < others.length; k++) {
        // rotate the other seats' roles by k (red and good mixed: sides change too)
        const roles = [...real.seatRoles];
        others.forEach((s, i) => { roles[s - 1] = real.seatRoles[others[(i + k) % others.length] - 1]; });
        expect(roles[viewer - 1]).toBe(real.seatRoles[viewer - 1]);
        const variant: SimGame = { ...real, seatRoles: roles };
        const games = [...BANK.games];
        games[gi('W0000')] = variant;
        expect(similarSpots({ games }, gi('W0000'), ref(variant), 10)).toEqual(expected);
      }
    }
  });

  it('no similar spot → nothing to show', () => {
    const solo = bankOf([[WIKI, 'W0000'], [SHORT, 'S0000']]);
    expect(similarSpots(solo, 0, { kind: 'assassin' })).toEqual([]);
  });
});

describe('the line in the question', () => {
  it('ids only: no role words, no hidden information', () => {
    const line = similarSpotsLine(similarSpots(BANK, gi('W0000'), proposal('W0000', 3, 2)));
    expect(line).toMatch(/^同樣局面的其他局：\/模擬 [0-9A-Z]{5} 3-2(?:、\/模擬 [0-9A-Z]{5} 3-2){1,2}$/u);
    expect(line).not.toMatch(ROLE_WORDS);
    expect(line).not.toContain('這局也值得想');
  });

  it('a started question ends with the line; re-asking gives the same one; the lake ids open', async () => {
    const now = { t: 1_000_000_000 };
    const e = new SimEngine({ bank: async () => BANK, now: () => now.t, random: () => () => 0, avoidRecent: false });
    const ask = async (text: string, userId: string): Promise<string> => {
      now.t += 1000;
      const r = await e.handleText(text, { platform: 'line', chatId: `C-${userId}`, userId });
      r?.commit();
      return r?.text ?? '';
    };
    const first = await ask('/模擬 W0000 3-2', 'U1');
    const again = await ask('/模擬 W0000 3-2', 'U2');
    const lineOf = (t: string): string => t.split('\n').find((l) => l.startsWith('同樣局面的其他局：')) ?? '';
    expect(lineOf(first)).toMatch(/^同樣局面的其他局：\/模擬 W000[1-3] 3-2/u);
    expect(lineOf(again)).toBe(lineOf(first));
    expect(lineOf(first)).not.toMatch(ROLE_WORDS);
    // 湖中題的題號照打就能開（/模擬 W0001 L1），也附同樣局面的其他局。
    expect(parseSimCommand('/模擬 W0001 L1')).toEqual({ kind: 'start', exerciseId: 'W0001-L1' });
    expect(parseSimCommand('/模擬 W0001-L1')).toEqual({ kind: 'start', exerciseId: 'W0001-L1' });
    expect(parseSimCommand('/模擬 W0001 湖1')).toEqual({ kind: 'start', exerciseId: 'W0001-L1' });
    const lake = await ask('/模擬 W0001 L1', 'U3');
    expect(lake).toContain('【模擬瓦 W0001-L1】');
    expect(lineOf(lake)).toMatch(/^同樣局面的其他局：\/模擬 W000[023] L1/u);
    // 這一次湖不出題（S0000 湖的當下已經兩藍）→ 題號不存在。
    expect(await ask('/模擬 S0000 L1', 'U4')).not.toContain('【模擬瓦');
  });
});
