/**
 * 模擬瓦開題訊息最後一行的記號說明（站長決定 #407「模擬瓦題目的記號提示」，建議 (a)）。
 * 題庫是編的（fixtures/simGames.ts），沒有真實玩家。
 */
import { describe, expect, it } from 'vitest';
import { formatAssassinStart, formatLakeStart, formatStart, notationLine } from '../bots/simulation/replies';
import { publicEvents, sightFor, type ProposalEvent, type PublicEvent } from '../bots/simulation/scenario';
import { SimEngine, type SimRequest } from '../bots/simulation/session';
import { fixtureBank, parsedGame, wikiRow } from './fixtures/simGames';

const GAME = parsedGame(wikiRow());
const EVENTS = publicEvents(GAME);
const upTo = (pred: (e: PublicEvent) => boolean): PublicEvent[] => {
  const i = EVENTS.findIndex(pred);
  return i < 0 ? [...EVENTS] : EVENTS.slice(0, i + 1);
};

describe('notationLine', () => {
  it('nothing shown yet (first leader of round 1) → no line', () => {
    expect(notationLine([])).toBe('');
  });

  it('only explains the marks that appear in this question', () => {
    const proposals = EVENTS.filter((e): e is ProposalEvent => e.kind === 'proposal');
    const plain = proposals.find((p) => p.plusSeats.length === 0 && p.minusSeats.length === 0);
    const plus = proposals.find((p) => p.plusSeats.length > 0);
    if (plain) {
      const line = notationLine([plain]);
      expect(line).toBe('記號：一行一次派票，數字＝隊員（0＝0家）');
    }
    if (plus) {
      const line = notationLine([plus]);
      expect(line).toContain('「1+」＝1家在隊外投贊成');
      expect(line).toContain('沒寫的＝隊內贊成、隊外反對');
      expect(line).not.toContain('ooox');
      expect(line).not.toContain('0>9');
    }
    const withQuest = upTo((e) => e.kind === 'quest');
    expect(notationLine(withQuest)).toContain('ooox＝這一隊出發的任務牌（o 成功、x 失敗）');
    expect(notationLine(withQuest).split('\n')).toHaveLength(1);
  });

  it('minus marks and lake lines get their own bit', () => {
    const p = EVENTS.find((e): e is ProposalEvent => e.kind === 'proposal') as ProposalEvent;
    const minus: ProposalEvent = { ...p, plusSeats: [], minusSeats: [p.teamSeats[0]] };
    expect(notationLine([minus])).toContain('「1-」＝1家在隊內投反對');
    expect(notationLine([minus])).not.toContain('「1+」');
    const lake = { kind: 'lake', holderSeat: 10, targetSeat: 9, claim: 'evil' } as unknown as PublicEvent;
    expect(notationLine([p, lake])).toContain('「0>9 x」＝0家湖 9家、說他是紅方（o＝說好人）');
    expect(notationLine([p])).not.toContain('0>9');
  });
});

describe('the start messages end with the line', () => {
  const shown = upTo((e) => e.kind === 'quest');
  const decision = EVENTS.filter((e): e is ProposalEvent => e.kind === 'proposal')[0];
  const base = { exerciseId: 'T0000-4', game: GAME, seat: 4, sight: sightFor(GAME, 4), shown, platform: 'line' as const };

  it('/模擬 (propose), 刺殺, 湖中: the notation line is the last line, after the commands', () => {
    for (const text of [
      formatStart({ ...base, decision }),
      formatAssassinStart({ ...base, exerciseId: 'T0000-A' }),
      formatLakeStart({ ...base, exerciseId: 'T0000-L1', fails: '1藍0紅，前一局 0 張失敗', targets: [1, 2, 3] }),
    ]) {
      const lines = text.split('\n');
      expect(lines[lines.length - 1]).toBe(notationLine(shown));
      expect(lines[lines.length - 2]).toBe('/公布 (結束這題)');
    }
  });

  it('no record shown → the message ends with the commands as before', () => {
    const text = formatStart({ ...base, shown: [], decision });
    expect(text.split('\n').pop()).toBe('/公布 (結束這題)');
    expect(text).not.toContain('記號：');
  });

  it('through the engine: a started question carries the line once; /派 replies do not', async () => {
    const e = new SimEngine({ bank: async () => fixtureBank(), random: () => () => 0, rateLimit: { windowMs: 1, max: 1_000_000 } });
    const req: SimRequest = { platform: 'line', chatId: 'U-chat', userId: 'U1' };
    const start = await e.handleText('/模擬 忠臣 4', req);
    start?.commit();
    expect(start?.text.match(/記號：/gu)).toHaveLength(1);
    expect(start?.text.split('\n').pop()).toMatch(/^記號：一行一次派票/u);
    const answer = await e.handleText('/派 468', req);
    answer?.commit();
    expect(answer?.text).not.toContain('記號：');
  });
});
