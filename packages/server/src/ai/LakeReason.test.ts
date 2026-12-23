/**
 * 好人湖人的理由和真的湖的人是同一次比較：自我對打裡每一次好人的湖，理由自己排的第一名 = 引擎湖的人（#684 第二位讀者第 1 點）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING as ON } from './AgentTuning';
import { HeuristicAgent } from './HeuristicAgent';
import { deriveValidLakeTargets, pickLakeTarget, type LakeTrace } from './LakePolicy';
import { mordredAvoidNow, mordredSeats } from './LakeTwoFail';
import { LAKE_SAME, bestSeat, lakeValueChoice } from './LakeValue';
import { SelfPlayEngine } from './SelfPlayEngine';
import { withSeededRandom } from './benchmark/agreement';
import { explainLakeTarget, explainSnapshot } from './explain';
import type { PlayerObservation } from './types';

const SLOW = 120_000;
interface Lake { obs: PlayerObservation; valid: string[]; who: string; kept: PlayerObservation }

/** 從第 `from` 局起打 `games` 局，留下每一次好人（忠臣、梅林）的湖。 */
async function lakes(players: number, from: number, games: number): Promise<Lake[]> {
  const out: Lake[] = [];
  class Watched extends HeuristicAgent {
    override pickLakeTarget(obs: PlayerObservation, validTargets?: readonly string[]): string {
      const who = super.pickLakeTarget(obs, validTargets);
      if (obs.myRole === 'loyal' || obs.myRole === 'merlin') out.push({ obs: structuredClone(obs), valid: [...(validTargets ?? deriveValidLakeTargets(obs))], who, kept: explainSnapshot(obs, this)! });
      return who;
    }
  }
  for (let g = from; g < from + games; g++) {
    await withSeededRandom(`lake-reason|${players}|${g}`, () => new SelfPlayEngine().runGame(Array.from({ length: players }, (_, i) => new Watched(`P${i + 1}`, undefined, undefined, ON)), false));
  }
  return out;
}

const check = ({ obs, valid, who, kept }: Lake): void => {
  // 練習房、我的騎士走的是留下來的決定；牌譜重播走的是重挑一次。兩邊說的要一樣。
  const live = explainLakeTarget(kept, who, valid, ON);
  const again = explainLakeTarget(obs, who, valid, ON);
  const where = JSON.stringify({ who, valid, quests: obs.questHistory, lakes: obs.lakeHistory });
  expect(again.plain!.choice, where).toBe(live.plain!.choice);
  expect(again.rule, where).toBe(live.rule);
  // 梅林能湖的只剩他看得到的紅（其他人的好壞照紀錄已經確定、先拿掉了）時，這句是真的；其他時候不該出現。
  if (!obs.knownEvils.includes(who)) expect(live.plain!.choice, where).not.toContain('這次湖得不到新資訊');
  const trace: LakeTrace = { rule: 'other' };
  expect(pickLakeTarget(obs, valid, ON, trace), where).toBe(who);
  if (trace.rule !== 'value') return;
  const { pick } = trace.value!;
  expect(pick.id, where).toBe(who);
  const moves = pick.ifGood !== null && pick.ifBad !== null && pick.ifGood.team !== pick.ifBad.team && pick.gain >= LAKE_SAME;
  expect(live.rule, where).toBe(moves ? '好人湖：答案會改變下一隊的人' : '好人湖');
  // 梅林的例外：理由說「不往那裡湖」就真的沒有湖那裡；湖回那一隊就說為什麼。
  const inside = mordredAvoidNow(obs) && mordredSeats(obs).includes(who);
  expect(live.plain!.choice.includes('才湖回這一隊'), where).toBe(inside);
  if (inside) expect(live.plain!.choice, where).not.toContain('不往那裡湖');
};

describe('好人湖人的理由照挑人的那一次說', () => {
  // 理由自己另外篩名單的舊寫法，在這幾段都至少有一湖講錯（十人局少見：第 21 局）。
  it.each([[7, 0, 40], [8, 0, 30], [10, 18, 8]])('%i 人局：理由的第一名就是引擎湖的人', async (players, from, games) => {
    const all = await lakes(players, from, games);
    expect(all.length).toBeGreaterThan(3);
    all.forEach(check);
  }, SLOW);

  /** 審查給的局面：只有任務和湖的紀錄，投票照隊伍寫（在隊上的人贊成）。 */
  const table = (order: string[], me: string, quests: [string[], number][], laked: [number, string, string][]): PlayerObservation => ({
    myPlayerId: me, myRole: 'loyal', myTeam: 'good', playerCount: order.length, allPlayerIds: order, knownEvils: [],
    currentRound: quests.length, currentLeader: order[0], failCount: 0, gamePhase: 'team_select', proposedTeam: [],
    questResults: quests.map(([, f]) => (f > 0 ? 'fail' : 'success')),
    questHistory: quests.map(([team, f], i) => ({ round: i + 1, team, result: f > 0 ? 'fail' : 'success', failCount: f })),
    voteHistory: quests.map(([team], i) => ({ round: i + 1, attempt: 1, leader: team[0], team, approved: true, votes: Object.fromEntries(order.map((id) => [id, true])) })),
    lakeHistory: laked.map(([round, holderId, targetId]) => ({ round, holderId, targetId, declaredClaim: 'good' })),
  }) as unknown as PlayerObservation;

  it.each([
    ['7 人', table(['P3', 'P2', 'P5', 'P1', 'P4', 'P6', 'P7'], 'P2',
      [[['P4', 'P2'], 0], [['P5', 'P2', 'P7'], 0], [['P5', 'P2', 'P7'], 1], [['P2', 'P5', 'P1', 'P3'], 2]], [[2, 'P7', 'P5'], [3, 'P5', 'P2']])],
    ['10 人', table(['P10', 'P7', 'P2', 'P5', 'P1', 'P3', 'P4', 'P9', 'P8', 'P6'], 'P10',
      [[['P1', 'P2', 'P6'], 0], [['P6', 'P1', 'P2', 'P8'], 2], [['P1', 'P5', 'P10', 'P4'], 1]], [[2, 'P6', 'P10']])],
  ])('%s：鐵邏輯先拿掉的人不在理由的比較裡', (_, obs) => {
    const valid = deriveValidLakeTargets(obs);
    const who = pickLakeTarget(obs, valid, ON);
    const ex = explainLakeTarget(obs, who, valid, ON);
    expect(ex.rule).toBe('好人湖：答案會改變下一隊的人');
    expect(ex.plain!.choice).not.toContain('已經確定');
  }, SLOW);

  it('梅林的例外不是十人局才有：七人局照樣不往那一隊湖；隊外沒人能湖時湖回那一隊，理由說為什麼', () => {
    // P7 梅林看得到 P5、P6；第 2 局 P1、P2、P3 一張失敗、沒有看得到的紅：莫德雷德就在裡面。
    const order = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];
    const seat = (quests: [string[], number][], laked: [number, string, string][]): PlayerObservation => ({ ...table(order, 'P7', quests, laked), myRole: 'merlin', knownEvils: ['P5', 'P6'] });
    const played: [string[], number][] = [[['P4', 'P7'], 0], [['P1', 'P2', 'P3'], 1]];
    const first = seat(played, []);
    expect(mordredSeats(first)).toEqual(['P1', 'P2', 'P3']);
    const out = pickLakeTarget(first, undefined, ON);
    expect(out).toBe('P4');
    expect(explainLakeTarget(first, out, deriveValidLakeTargets(first), ON).plain!.choice).toContain('1、2、3家 那邊開出的失敗比它看得到的紅還多，莫德雷德就在他們裡面，這一湖不往那裡湖');
    // P4 湖過 P7 之後：能湖的只剩那一隊和它看得到的紅。
    const later = seat([...played, [['P4', 'P7', 'P1'], 0]], [[2, 'P4', 'P7']]);
    const who = pickLakeTarget(later, undefined, ON);
    expect(['P1', 'P2', 'P3']).toContain(who);
    const why = explainLakeTarget(later, who, deriveValidLakeTargets(later), ON).plain!.choice;
    expect(why).toContain('莫德雷德就在 1、2、3家 裡面，但能湖、好壞又還沒確定的人只剩這一隊裡的，才湖回這一隊');
    expect(why).not.toContain('不往那裡湖');
  }, SLOW);

  it('分不出高下的人有三個以上：每一家照他自己輸的那一件事說', () => {
    const seats = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];
    const blank = { ...table(seats, 'P10', [], []), questResults: ['success', 'fail'], currentRound: 2 } as PlayerObservation;
    const c = lakeValueChoice(ON, blank, seats.slice(0, 9))!;
    const all = c.ties.flatMap((t) => t.seats.map((s) => s.id));
    expect(all.sort()).toEqual(c.twins.map((s) => s.id).sort());
    const voted = { ...blank, voteHistory: [[1, 'P1', ['P1', 'P2']], [2, 'P2', ['P1', 'P2']], [3, 'P3', ['P3', 'P1']], [4, 'P4', ['P4', 'P1']], [5, 'P5', ['P5', 'P6']]].map(([attempt, leader, team]) => ({ round: 1, attempt, leader, team, approved: false, votes: {} })) } as unknown as PlayerObservation;
    const ranked = bestSeat(c.seats.map((s) => ({ ...s, score: 1, pRed: 0.4, tells: 1 })), voted, 0, true);
    // 1：別人派過三次；2：一次、第 1 次提議；6：一次、第 5 次提議；其他人沒被別人派過。
    expect(ranked.pick.id).toBe('P1');
    expect(ranked.ties).toEqual([{ by: 'picked', seats: ranked.twins }]);
    const few = bestSeat(c.seats.filter((s) => ['P2', 'P6', 'P7', 'P8'].includes(s.id)).map((s) => ({ ...s, score: 1, pRed: 0.4, tells: 1 })), voted, 0, true);
    expect(few.ties.map((t) => [t.by, t.seats.map((s) => s.id).sort()])).toEqual([['picked', ['P7', 'P8']], ['early', ['P6']]]);
  }, SLOW);
});
