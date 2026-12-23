/**
 * 「先看這裡」= 這局 spot 的那幾列（practice/myKnightFocus.ts；站長 2026-12-14）。真的引擎打的檢查在 MyKnightScenarios.test.ts。
 */
import { describe, expect, it } from 'vitest';
import {
  MY_KNIGHT_SCENARIOS,
  myKnightFocus,
  myKnightScenario,
  myKnightScenarioCheck,
  myKnightScenarioSeat,
  type MyKnightFocus,
  type MyKnightScenarioAt,
  type MyKnightScenarioResult,
} from '../practice/myKnightFocus';
import { myKnightLineOf, summarizeRecord, MY_KNIGHT_SELF_SOURCE, type MyKnightBranch } from '../practice/PracticeHistoryStore';
import { myKnightGameView } from '../routes/knights';
import { fakePracticeRecord } from './fixtures/practiceRecord';

const votes = (pairs: Array<[number, number]>): Array<{ round: number; attempt: number }> => pairs.map(([round, attempt]) => ({ round, attempt }));

describe('先看這裡', () => {
  it('每個 spot 的列；舊的局（沒有 spot）沒有', () => {
    const line = { voteHistory: votes([[1, 5], [2, 5], [3, 5], [4, 1], [4, 2]]) };
    expect(myKnightFocus(line, { id: 's25lake', role: 'loyal' })).toEqual({
      scenario: 's25lake', role: 'loyal', label: '2-5＋湖', spots: [{ kind: 'proposal', round: 2, attempt: 5 }, { kind: 'lake', round: 2 }],
    });
    expect(myKnightFocus(line, { id: 's15', role: 'percival' })?.spots).toEqual([{ kind: 'proposal', round: 1, attempt: 5 }]);
    expect(myKnightFocus(line, { id: 's35rr', role: 'loyal' })?.spots).toEqual([{ kind: 'proposal', round: 3, attempt: 5 }]);
    // 第四局派票：第四輪每一次派隊。
    expect(myKnightFocus(line, { id: 's4brr', role: 'loyal' })?.spots).toEqual([{ kind: 'proposal', round: 4, attempt: 1 }, { kind: 'proposal', round: 4, attempt: 2 }]);
    expect(myKnightFocus(line, undefined)).toBeNull();
    // 用到備案的局：清單上註明。
    expect(myKnightFocus(line, { id: 's4rbr', role: 'loyal', tries: 70, fallbackCards: [41] })?.label).toBe('紅藍紅 第四局・壞人任務牌照 spot 出');
    expect(myKnightFocus(line, { id: 's4rbr', role: 'loyal', tries: 3 })?.label).toBe('紅藍紅 第四局');
  });

  it('找 spot：每次派隊之前看公開紀錄（第幾輪第幾次、誰當隊長、前面的任務結果）→ 對上了／還有機會／不可能', () => {
    const at = (round: number, attempt: number, leaderSeat: number, quests: Array<'success' | 'fail'> = []) => ({ round, attempt, leaderSeat, quests });
    // 1-5（騎士 5家）：1-1 1家派 → 還有機會；1-1 2家派 → 1-5 輪到 6家，不可能；1-5 5家派 = spot；過了第一輪 = 不可能。
    const s15 = myKnightScenario('s15');
    expect(myKnightScenarioCheck(s15, 5, at(1, 1, 1))).toBe('wait');
    expect(myKnightScenarioCheck(s15, 5, at(1, 1, 2))).toBe('no');
    expect(myKnightScenarioCheck(s15, 5, at(1, 5, 5))).toBe('spot');
    expect(myKnightScenarioCheck(s15, 5, at(2, 1, 6))).toBe('no');
    // 2-5＋湖（騎士 0家）：第一輪 1家起派、走到 1-5 → 2-1 6家派 → 2-5 0家派；第一輪 1-3 就過 → 2-1 4家派，2-5 輪到 8家。
    const s25 = myKnightScenario('s25lake');
    expect(myKnightScenarioCheck(s25, 10, at(1, 1, 1))).toBe('wait');
    expect(myKnightScenarioCheck(s25, 10, at(2, 1, 6))).toBe('wait');
    expect(myKnightScenarioCheck(s25, 10, at(2, 1, 4))).toBe('no');
    expect(myKnightScenarioCheck(s25, 10, at(2, 5, 10))).toBe('spot');
    // 兩紅後 3-5（騎士 5家）：第一局藍 = 不可能；兩紅、3-5 5家派 = spot。
    const s35 = myKnightScenario('s35rr');
    expect(myKnightScenarioCheck(s35, 5, at(2, 1, 6, ['success']))).toBe('no');
    expect(myKnightScenarioCheck(s35, 5, at(2, 1, 6, ['fail']))).toBe('wait');
    expect(myKnightScenarioCheck(s35, 5, at(3, 5, 5, ['fail', 'fail']))).toBe('spot');
    expect(myKnightScenarioCheck(s35, 5, at(3, 4, 5, ['fail', 'fail']))).toBe('no');
    // 第四局派票（騎士 6家）：藍紅紅、4-1 6家派 = spot；4-1 2家派 → 4-5 輪到 6家，還有機會；4-1 1家派 → 第四輪輪不到 6家；結果不對 = 不可能。
    const s4 = myKnightScenario('s4brr');
    const brr: Array<'success' | 'fail'> = ['success', 'fail', 'fail'];
    expect(myKnightScenarioCheck(s4, 6, at(4, 1, 6, brr))).toBe('spot');
    expect(myKnightScenarioCheck(s4, 6, at(4, 1, 2, brr))).toBe('wait');
    expect(myKnightScenarioCheck(s4, 6, at(4, 1, 1, brr))).toBe('no');
    expect(myKnightScenarioCheck(s4, 6, at(3, 1, 1, ['fail']))).toBe('no');
    expect(myKnightScenarioCheck(s4, 6, at(3, 1, 1, ['success', 'fail']))).toBe('wait');
    expect(myKnightScenarioCheck(myKnightScenario('s4rbr'), 6, at(4, 2, 6, ['fail', 'success', 'fail']))).toBe('spot');
    // 第 k 局騎士坐哪一家：照 seats 輪流。
    expect([1, 2, 3, 4].map((k) => myKnightScenarioSeat(s4, k))).toEqual([6, 6, 7, 6]);
    expect(myKnightScenarioSeat(s25, 7)).toBe(10);
  });

  // #566：第四局派票（沒指定第幾次）以前在第 1～3 輪一律回「還有機會」，輪不到騎士的局要多打一個任務到 4-1 才停。
  it('找 spot：第四局派票也照前三輪剩下的派隊次數提早判斷；任務結果少給不算對上', () => {
    const at = (round: number, attempt: number, leaderSeat: number, quests: Array<'success' | 'fail'> = []): MyKnightScenarioAt => ({ round, attempt, leaderSeat, quests });
    const s4 = myKnightScenario('s4brr');
    // 3-5 剛好是騎士派：4-1 輪到下一家，第四輪最多再派 5 次，輪不回來。
    expect(myKnightScenarioCheck(s4, 6, at(3, 5, 6, ['success', 'fail']))).toBe('no');
    // 3-5 是 1家 派：4-5 輪到 6家，還有機會；3-5 是 0家 派：第四輪最遠到 5家。
    expect(myKnightScenarioCheck(s4, 6, at(3, 5, 1, ['success', 'fail']))).toBe('wait');
    expect(myKnightScenarioCheck(s4, 6, at(3, 5, 10, ['success', 'fail']))).toBe('no');
    // 2-5（這一輪最後一次）是 5家 派：3-1 就是 6家，第四輪最快也要再過一次派隊 → 第四輪輪到 7家 之後。
    expect(myKnightScenarioCheck(s4, 6, at(2, 5, 5, ['success']))).toBe('no');
    expect(myKnightScenarioCheck(s4, 7, at(2, 5, 5, ['success']))).toBe('wait');
    // 第一輪離得夠遠：什麼座位都還有機會。
    for (let seat = 1; seat <= 10; seat++) expect(myKnightScenarioCheck(s4, seat, at(1, 1, 1))).toBe('wait');
    // 直接呼叫時任務結果給得比 spot 要的少：不能說對上了。
    expect(myKnightScenarioCheck(myKnightScenario('s35rr'), 5, at(3, 5, 5, ['fail']))).toBe('no');
    expect(myKnightScenarioCheck(s4, 6, at(4, 1, 6, ['success', 'fail']))).toBe('no');
    expect(myKnightScenarioCheck(s4, 6, at(4, 1, 6, ['success', 'fail', 'fail']))).toBe('spot');
  });

  // #566：備案要紅只讓一個壞人出失敗，第四局 10 人要兩張才紅。以後加要第四局結果的 spot，先改備案再改這裡。
  it('spot 要的任務結果最多到第三局（備案只出一張失敗）', () => {
    for (const s of MY_KNIGHT_SCENARIOS) expect(s.quests.length, s.id).toBeLessThanOrEqual(3);
  });

  it('找 spot：每個局面的答案都跟照規則窮舉的一樣（對上了／還有機會／不可能，不可能就馬上停）', () => {
    type Q = 'success' | 'fail';
    const key = (a: MyKnightScenarioAt): string => `${a.round}-${a.attempt}-${a.leaderSeat}-${a.quests.join(',')}`;
    const nextSeat = (seat: number): number => (seat % 10) + 1;
    // 規則：隊長每次派隊輪下一家；一輪最多派 5 次（第 5 次強制出任務）；任務藍或紅，三藍或三紅就結束，最多 5 輪。
    const after = (a: MyKnightScenarioAt): MyKnightScenarioAt[] => {
      const out: MyKnightScenarioAt[] = [];
      if (a.attempt < 5) out.push({ ...a, attempt: a.attempt + 1, leaderSeat: nextSeat(a.leaderSeat) });
      for (const q of ['success', 'fail'] as Q[]) {
        const quests = [...a.quests, q];
        const blue = quests.filter((x) => x === 'success').length;
        if (a.round < 5 && blue < 3 && quests.length - blue < 3) out.push({ round: a.round + 1, attempt: 1, leaderSeat: nextSeat(a.leaderSeat), quests });
      }
      return out;
    };
    let checked = 0;
    for (const s of MY_KNIGHT_SCENARIOS) {
      for (let knight = 1; knight <= 10; knight++) {
        const hit = (a: MyKnightScenarioAt): boolean => a.round === s.spot.round && (s.spot.attempt === undefined || a.attempt === s.spot.attempt)
          && a.leaderSeat === knight && s.quests.every((q, i) => a.quests[i] === q);
        const memo = new Map<string, boolean>();
        const reach = (a: MyKnightScenarioAt): boolean => {
          const k = key(a);
          let r = memo.get(k);
          if (r === undefined) {
            r = after(a).some((n) => hit(n) || reach(n));
            memo.set(k, r);
          }
          return r;
        };
        // 從第一輪第一次派隊（誰起派都試）走得到的每一個局面
        const seen = new Set<string>();
        const todo: MyKnightScenarioAt[] = Array.from({ length: 10 }, (_, i) => ({ round: 1, attempt: 1, leaderSeat: i + 1, quests: [] }));
        while (todo.length > 0) {
          const a = todo.pop()!;
          if (seen.has(key(a))) continue;
          seen.add(key(a));
          const want = hit(a) ? 'spot' : reach(a) ? 'wait' : 'no';
          expect(myKnightScenarioCheck(s, knight, a), `${s.id} 騎士 ${knight}家 @ ${key(a)}`).toBe(want);
          checked++;
          todo.push(...after(a));
        }
      }
    }
    expect(checked).toBeGreaterThan(10_000);
  });

  // #566／#563：if 世界線也要標「先看這裡」，但分支可能在 spot 之前就分歧、沒再打到 → 照那條線自己的牌譜對。
  it('if 世界線的「先看這裡」：那條線自己的牌譜上 spot 還在才標', () => {
    const v = (round: number, attempt: number, leader: number): { round: number; attempt: number; leader: string } => ({ round, attempt, leader: `s${leader}` });
    const q = (...results: Array<'success' | 'fail'>): Array<{ round: number; result: 'success' | 'fail' }> => results.map((result, i) => ({ round: i + 1, result }));
    const lake = (round: number, holder: number): { round: number; holderId: string } => ({ round, holderId: `s${holder}` });
    const spots = (f: MyKnightFocus | null): string[] => (f?.spots ?? []).map((x) => (x.kind === 'lake' ? `${x.round}湖` : `${x.round}-${x.attempt}`));

    // 2-5＋湖（騎士 0家）：分支保留了 2-5 和湖 → 都標。
    const s25 = { id: 's25lake', role: 'loyal' } as const;
    const kept = { voteHistory: [v(1, 5, 5), v(2, 4, 9), v(2, 5, 10), v(3, 1, 1)], questHistory: q('fail', 'success'), ladyOfTheLakeHistory: [lake(2, 10)] };
    expect(spots(myKnightFocus(kept, s25, 's10'))).toEqual(['2-5', '2湖']);
    // 在 2-5 之前就分歧（2-3 就過了）：2-5 沒有，第一次湖還是騎士的 → 只標湖。
    const early = { voteHistory: [v(1, 5, 5), v(2, 3, 8), v(3, 1, 9)], questHistory: q('fail', 'success'), ladyOfTheLakeHistory: [lake(2, 10)] };
    expect(spots(myKnightFocus(early, s25, 's10'))).toEqual(['2湖']);
    // 2-5 不是騎士派的、湖不是騎士拿的：都不標（spots 是空的）。
    const other = { voteHistory: [v(1, 4, 4), v(2, 5, 9)], questHistory: q('fail', 'success'), ladyOfTheLakeHistory: [lake(2, 3)] };
    expect(myKnightFocus(other, s25, 's10')).toMatchObject({ scenario: 's25lake', spots: [] });
    // 沒給騎士的 id（根局）：照舊，不對牌譜。
    expect(spots(myKnightFocus(other, s25))).toEqual(['2-5', '2湖']);

    // 兩紅後 3-5（騎士 5家）：前兩局都紅、3-5 是騎士派 → 標；第二局變藍 → 不是這個 spot 了。
    const s35 = { id: 's35rr', role: 'percival' } as const;
    const r3 = [v(1, 5, 5), v(2, 5, 10), v(3, 4, 4), v(3, 5, 5)];
    expect(spots(myKnightFocus({ voteHistory: r3, questHistory: q('fail', 'fail', 'success') }, s35, 's5'))).toEqual(['3-5']);
    expect(spots(myKnightFocus({ voteHistory: r3, questHistory: q('fail', 'success', 'fail') }, s35, 's5'))).toEqual([]);
    // 還沒打到第二局任務（紀錄不夠）也不算。
    expect(spots(myKnightFocus({ voteHistory: r3, questHistory: q('fail') }, s35, 's5'))).toEqual([]);
    expect(spots(myKnightFocus({ voteHistory: r3 }, s35, 's5'))).toEqual([]);

    // 第四局派票（騎士 6家）：騎士在第四輪派過 → 第四輪每一次派隊都標（同根局）；沒輪到騎士 → 都不標。
    const s4: MyKnightScenarioResult = { id: 's4brr', role: 'loyal', tries: 3, fallbackCards: [41] };
    const brr = q('success', 'fail', 'fail', 'success');
    const led = { voteHistory: [v(3, 5, 4), v(4, 1, 5), v(4, 2, 6), v(4, 3, 7)], questHistory: brr };
    expect(spots(myKnightFocus(led, s4, 's6'))).toEqual(['4-1', '4-2', '4-3']);
    expect(myKnightFocus(led, s4, 's6')?.label).toBe('藍紅紅 第四局・壞人任務牌照 spot 出');
    const notLed = { voteHistory: [v(3, 5, 6), v(4, 1, 7), v(4, 2, 8)], questHistory: brr };
    expect(spots(myKnightFocus(notLed, s4, 's6'))).toEqual([]);
    expect(spots(myKnightFocus({ ...led, questHistory: q('fail', 'success', 'fail') }, s4, 's6'))).toEqual([]);
    // 分支沒打到第四輪。
    expect(spots(myKnightFocus({ voteHistory: [v(3, 5, 4)], questHistory: q('success', 'fail', 'fail') }, s4, 's6'))).toEqual([]);
  });

  it('回顧資料：每條分支帶自己的 focus（spot 還在才帶），根局照舊；完整動作紀錄不送', () => {
    const rec = fakePracticeRecord('MYKNIGHT-V', 10);
    rec.source = MY_KNIGHT_SELF_SOURCE;
    const vote = (round: number, attempt: number, leader: number): (typeof rec.voteHistory)[number] => ({ round, attempt, leader: `s${leader}`, team: [], approved: attempt === 5, votes: {} });
    rec.voteHistory = [vote(1, 5, 5), vote(2, 4, 9), vote(2, 5, 10), vote(3, 1, 1)];
    rec.ladyOfTheLakeHistory = [{ round: 2, holderId: 's10', targetId: 's3', result: 'good' }];
    rec.myKnight = {
      batchId: 'b', batchStartedAt: 1, index: 1, batchSize: 10, seed: 's', knightId: 'k', knightName: 'AI騎士_X', knightSeat: 10,
      scenario: { id: 's25lake', role: 'loyal', tries: 2 }, reviews: {}, actionLog: [{ d: 1, seat: 10, kind: 'team_vote', vote: true, e: 1 }], branches: [],
    };
    const line = myKnightLineOf(rec);
    const branch = (id: number, patch: Partial<MyKnightBranch['line']>): MyKnightBranch => ({
      id, parent: 0, depth: 1, fromEntryId: 1, fromDecision: 1, playerAction: { kind: 'team_vote', vote: false }, createdAt: 1, line: { ...line, ...patch }, reviews: {},
    });
    rec.myKnight.branches = [
      branch(1, {}),
      branch(2, { voteHistory: [vote(1, 5, 5), vote(2, 3, 8), vote(3, 1, 9)] }),
      branch(3, { voteHistory: [vote(1, 3, 3), vote(2, 1, 4)], ladyOfTheLakeHistory: [] }),
    ];
    const view = myKnightGameView(rec).myKnight as { focus?: MyKnightFocus; branches: Array<{ id: number; focus?: MyKnightFocus; line: { actionLog?: unknown; voteHistory: unknown[] } }> };
    const both = [{ kind: 'proposal', round: 2, attempt: 5 }, { kind: 'lake', round: 2 }];
    expect(view.focus).toEqual({ scenario: 's25lake', role: 'loyal', label: '2-5＋湖', spots: both });
    expect(view.branches.map((b) => b.id)).toEqual([1, 2, 3]);
    expect(view.branches[0].focus).toEqual(view.focus);
    expect(view.branches[1].focus?.spots).toEqual([{ kind: 'lake', round: 2 }]);
    expect(view.branches[2].focus).toBeUndefined();
    for (const b of view.branches) expect(b.line.actionLog).toBeUndefined();
    expect(view.branches[1].line.voteHistory).toHaveLength(3);
    // 舊的局（沒有 spot）：根局、分支都沒有 focus。
    delete rec.myKnight.scenario;
    const old = myKnightGameView(rec).myKnight as typeof view;
    expect(old.focus).toBeUndefined();
    expect(old.branches.every((b) => b.focus === undefined)).toBe(true);
  });

  it('列表摘要帶 focus（有 spot 的局才有）', () => {
    const rec = fakePracticeRecord('MYKNIGHT-F', 10);
    rec.source = MY_KNIGHT_SELF_SOURCE;
    rec.myKnight = { batchId: 'b', batchStartedAt: 1, index: 1, batchSize: 10, seed: 's', knightId: 'k', knightName: 'AI騎士_X', knightSeat: 10, reviews: {}, actionLog: [], branches: [] };
    expect(summarizeRecord(rec).myKnight?.focus).toBeUndefined();
    rec.myKnight.scenario = { id: 's25lake', role: 'percival' };
    expect(summarizeRecord(rec).myKnight?.focus).toMatchObject({ scenario: 's25lake', role: 'percival', label: '2-5＋湖' });
  });
});
