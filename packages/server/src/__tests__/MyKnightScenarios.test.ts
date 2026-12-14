/**
 * 「我的 AI 打 10 局」= 2 個角色（忠臣、派西）× 5 個 spot（practice/myKnightFocus.ts；站長 2026-12-14）。
 * 真的引擎打：每一局騎士坐 spot 的隊長位、角色對；spot 之前的局面照 spot 帶到；2-5＋湖 騎士 = 0家、第一次湖。
 */
import { describe, expect, it } from 'vitest';
import { listKnights } from '../arena/knights';
import {
  MY_KNIGHT_SCENARIOS,
  myKnightBatchPlan,
  myKnightFocus,
  type MyKnightScenarioId,
  type MyKnightScenarioRole,
} from '../practice/myKnightFocus';
import { playMyKnightSelfGame } from '../practice/myKnightSelfPlay';
import { MY_KNIGHT_BATCH_SIZE } from '../services/myKnightSelfGames';
import { seatKey, summarizeRecord, type PracticeGameRecord } from '../practice/PracticeHistoryStore';

const T0 = Date.UTC(2026, 11, 14, 4, 0, 0);

async function play(id: MyKnightScenarioId, role: MyKnightScenarioRole, seed = `scen|${id}|${role}`, gameId = `MYKNIGHT-${id}-${role}`): Promise<PracticeGameRecord> {
  const knight = listKnights().find((k) => k.profile)!;
  return playMyKnightSelfGame({
    gameId, seed, knightId: knight.id, knightName: knight.baseName,
    batch: { batchId: 'b1', batchStartedAt: T0, index: 1, batchSize: 10 },
    scenario: { id, role },
  });
}

const attempts = (rec: PracticeGameRecord, round: number): number[] => rec.voteHistory.filter((v) => v.round === round).map((v) => v.attempt);
const leaderOf = (rec: PracticeGameRecord, round: number, attempt: number): string | undefined =>
  rec.voteHistory.find((v) => v.round === round && v.attempt === attempt)?.leader;
const quests = (rec: PracticeGameRecord): string[] => rec.questHistory.map((q) => q.result);
const knightDid = (rec: PracticeGameRecord, kind: string, round: number, attempt?: number): boolean =>
  rec.entries.some((e) => e.kind === kind && e.round === round && (attempt === undefined || e.attempt === attempt) && e.botSeat === rec.humanSeat);

describe('一批 10 局 = 2 個角色 × 5 個 spot', () => {
  it('順序：S1～S5，每個先忠臣再派西；剛好一批的局數', () => {
    const plan = myKnightBatchPlan();
    expect(plan).toHaveLength(MY_KNIGHT_BATCH_SIZE);
    expect(plan.map((p) => `${p.id}/${p.role}`)).toEqual([
      's25lake/loyal', 's25lake/percival', 's15/loyal', 's15/percival', 's35rr/loyal', 's35rr/percival',
      's4brr/loyal', 's4brr/percival', 's4rbr/loyal', 's4rbr/percival',
    ]);
    // spot 之前指定結果的那幾輪都走到 n-5（會出任務的那一次是 n-5）。
    for (const s of MY_KNIGHT_SCENARIOS) for (const r of Object.keys(s.quests)) expect(s.forcedRounds).toContain(Number(r));
  });

  for (const role of ['loyal', 'percival'] as const) {
    it(`${role}：每個 spot 的局面成立、騎士是 spot 的隊長、角色對`, async () => {
      for (const s of MY_KNIGHT_SCENARIOS) {
        const rec = await play(s.id, role);
        const me = seatKey(s.knightSeat);
        expect(rec.humanSeat, s.id).toBe(s.knightSeat);
        expect(rec.seats.find((x) => x.seat === s.knightSeat)?.role, s.id).toBe(role);
        expect(rec.myKnight?.scenario).toEqual({ id: s.id, role });
        expect(rec.winner === 'good' || rec.winner === 'evil').toBe(true);
        switch (s.id) {
          case 's25lake':
            expect(s.knightSeat).toBe(10);
            expect(attempts(rec, 1)).toEqual([1, 2, 3, 4, 5]);
            expect(attempts(rec, 2)).toEqual([1, 2, 3, 4, 5]);
            expect(leaderOf(rec, 2, 5)).toBe(me);
            expect(knightDid(rec, 'team_propose', 2, 5)).toBe(true);
            expect(rec.ladyOfTheLakeHistory[0]).toMatchObject({ round: 2, holderId: me });
            expect(knightDid(rec, 'lake_target', 2)).toBe(true);
            expect(knightDid(rec, 'lake_declare', 2)).toBe(true);
            break;
          case 's15':
            expect(attempts(rec, 1)).toEqual([1, 2, 3, 4, 5]);
            expect(leaderOf(rec, 1, 5)).toBe(me);
            expect(knightDid(rec, 'team_propose', 1, 5)).toBe(true);
            break;
          case 's35rr':
            expect(quests(rec).slice(0, 2)).toEqual(['fail', 'fail']);
            expect(attempts(rec, 3)).toEqual([1, 2, 3, 4, 5]);
            expect(leaderOf(rec, 3, 5)).toBe(me);
            expect(knightDid(rec, 'team_propose', 3, 5)).toBe(true);
            break;
          case 's4brr':
          case 's4rbr':
            expect(quests(rec).slice(0, 3)).toEqual(s.id === 's4brr' ? ['success', 'fail', 'fail'] : ['fail', 'success', 'fail']);
            expect(leaderOf(rec, 4, 1)).toBe(me);
            expect(knightDid(rec, 'team_propose', 4, 1)).toBe(true);
            // 第二次湖之後才到第四局派票。
            expect(rec.ladyOfTheLakeHistory.filter((l) => l.round <= 3)).toHaveLength(2);
            break;
        }
        // 「先看這裡」= spot 那幾列；列表摘要也帶。
        const focus = myKnightFocus(rec, rec.myKnight?.scenario)!;
        expect(focus.scenario).toBe(s.id);
        expect(summarizeRecord(rec).myKnight?.focus).toEqual(focus);
        for (const spot of focus.spots) {
          if (spot.kind === 'lake') expect(rec.ladyOfTheLakeHistory.some((l) => l.round === spot.round)).toBe(true);
          else expect(leaderOf(rec, spot.round, spot.attempt), `${s.id} ${spot.round}-${spot.attempt}`).toBeDefined();
        }
        // 騎士留下來的步都是騎士自己的決定（被帶掉的步不記），每一步都連到完整動作紀錄。
        const linked = rec.myKnight!.actionLog.filter((x) => x.e !== undefined).map((x) => x.e);
        expect(linked).toEqual(rec.entries.map((e) => e.id));
      }
    }, 600_000);
  }

  it('同一個種子打出同一局；從 spot 那一步分支（改成原本的動作）整局一模一樣', async () => {
    const a = await play('s35rr', 'percival', 'scen|replay', 'MYKNIGHT-R1');
    const b = await play('s35rr', 'percival', 'scen|replay', 'MYKNIGHT-R2');
    expect(b.myKnight!.actionLog).toEqual(a.myKnight!.actionLog);
    const log = a.myKnight!.actionLog;
    const spot = log.find((x) => x.kind === 'team_propose' && x.e !== undefined && a.entries.find((e) => e.id === x.e)?.round === 3)!;
    const knight = listKnights().find((k) => k.profile)!;
    const same = await playMyKnightSelfGame({
      gameId: 'MYKNIGHT-R3', seed: 'scen|replay', knightId: knight.id, knightName: knight.baseName,
      batch: { batchId: 'b1', batchStartedAt: T0, index: 1, batchSize: 10 },
      scenario: { id: 's35rr', role: 'percival' },
      script: { log, parentEntries: a.entries, fork: { d: spot.d, action: { kind: 'team_propose', team: spot.team }, note: '一樣' } },
    });
    expect(same.myKnight!.actionLog).toEqual(log);
    expect(same.questHistory).toEqual(a.questHistory);
  }, 300_000);

  it('spot 之前分支：分歧點之後不再帶（騎士之後的步都是自己的、都記下來）', async () => {
    // 這個種子的根局：騎士（5家）的 1-5 隊上沒壞人，被換掉一個（那一步不記）。
    const root = await play('s35rr', 'loyal', 'probe|s35rr|loyal|a', 'MYKNIGHT-P1');
    const log = root.myKnight!.actionLog;
    const mine = log.filter((x) => x.seat === root.humanSeat);
    expect(mine.some((x) => x.kind === 'team_propose' && x.e === undefined)).toBe(true);
    const first = mine.find((x) => x.e !== undefined && x.kind === 'team_vote')!;
    const knight = listKnights().find((k) => k.profile)!;
    const branch = await playMyKnightSelfGame({
      gameId: 'MYKNIGHT-P1-B1', seed: 'probe|s35rr|loyal|a', knightId: knight.id, knightName: knight.baseName,
      batch: { batchId: 'b1', batchStartedAt: T0, index: 1, batchSize: 10 },
      scenario: { id: 's35rr', role: 'loyal' },
      script: { log, parentEntries: root.entries, fork: { d: first.d, action: { kind: 'team_vote', vote: first.vote }, note: '一樣' } },
    });
    expect(branch.humanSeat).toBe(5);
    const after = branch.myKnight!.actionLog.filter((x) => x.seat === branch.humanSeat && x.d > first.d);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((x) => x.e !== undefined)).toBe(true);
  }, 300_000);
});
