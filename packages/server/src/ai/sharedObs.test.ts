/**
 * 內容一樣才共用（`sharedObs.ts`）：命中的跟重算的一模一樣；不同的局、座位、調參不會拿到別人的；會放掉。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_TUNING, type AgentTuning } from './AgentTuning';
import { baseActSpans, bayesOptionsOf, bayesRedShare, bayesWorlds, type BayesOptions } from './belief/BayesBelief';
import { buildCertainty, buildPublicCertainty } from './belief/Certainty';
import { ironViewNow } from './IronRead';
import { clearRound50Cache, lakeReads50, proposalReads50, rationalityFeatures50 } from './Round50';
import { extractFacts, reverseEngineerMind } from './forward';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { HeuristicAgent } from './HeuristicAgent';
import { clearSharedRecords, dropWithGame, MAX_CONTENTS, MAX_RECORDS, obsContentOf, publicFactsOf, publicRecordOf, sharedRecordCount } from './sharedObs';
import type { PlayerObservation, QuestRecord, VoteRecord } from './types';

// 0 刺客、7 莫甘娜、8 莫德雷德、6 奧伯倫、4 派西、3 梅林
const ROLES = '078643';
const REC = ['134', '245', '356', '467', '159', 'ooo', '6789', '7890', '8901', '1590 23+', 'ooox', '0>4 o', '0123'];
function obsAt(record: string[], ask: ScenarioAsk, roles = ROLES): PlayerObservation {
  return observationOf(buildScenario({ id: 'shared-obs', cls: 'x', title: 'x', source: 'x', roles, record, ask, expect: [] } as ScenarioFixture));
}
const voteBy = (seat: string, record = REC, team = '1234'): PlayerObservation => obsAt(record, { kind: 'vote', seat, team });
/** 內容一樣、沒有一個物件一樣的觀察。 */
const clone = (o: PlayerObservation): PlayerObservation => structuredClone(o);
const OPTS = bayesOptionsOf(DEFAULT_AGENT_TUNING);
const SEATS = [...'1234567890'];

beforeEach(() => { clearSharedRecords(); clearRound50Cache(); });

/** 全部放掉、換一份全新的觀察再算一次。 */
function fresh<T>(o: PlayerObservation, f: (x: PlayerObservation) => T): T {
  clearSharedRecords();
  clearRound50Cache();
  return f(clone(o));
}
const numbersOf = (o: PlayerObservation, opts: Readonly<BayesOptions> = OPTS): unknown => { const p = bayesWorlds(o, opts); return [[...p.worlds], [...p.wts], [...bayesRedShare(o, opts)]]; };
const certaintyOf = (o: PlayerObservation): unknown => [buildCertainty(o), buildPublicCertainty(o)].map((v) => [
  [...v.l0], [...v.l1], v.certRed(), v.certGood(), o.allPlayerIds.map((a) => o.allPlayerIds.map((b) => [v.vouches(a, b), v.redPairBinds(a, b)])),
]);
const ironOf = (o: PlayerObservation): unknown => {
  const v = ironViewNow(o);
  return [[...v.worlds], o.allPlayerIds.map((id) => [[...v.subjective(id)], v.exposed(id), v.teamRules(id, o.proposedTeam).rules, v.voteRules(id, o.proposedTeam).rules])];
};
const readsOf = (o: PlayerObservation): unknown => [
  proposalReads50(o).map((r) => r && [r.d, r.forced]), lakeReads50(o).map((r) => r && r.d), [...rationalityFeatures50(o)],
];

describe('認內容', () => {
  it('內容一樣（複製出來的）是同一個；公開紀錄差一點、座位或階段不同就不是', () => {
    const a = voteBy('1');
    const b = clone(a);
    expect(obsContentOf(b)).toBe(obsContentOf(a));
    expect(publicRecordOf(voteBy('2'))).toBe(publicRecordOf(a));
    for (const other of [
      voteBy('2'), { ...a, gameId: 'another-game' }, { ...a, gamePhase: 'team_select' as const }, { ...a, publicLoyalView: true }, { ...a, failCount: a.failCount + 1 },
      { ...a, seatTeam: 'evil' as const }, { ...a, knownEvils: ['x'] }, { ...a, myLakeResults: [{ round: 2, targetId: a.allPlayerIds[3], result: 'good' as const }] },
    ]) expect(obsContentOf(other)).not.toBe(obsContentOf(a));
    const flipped = clone(a);
    const v = flipped.voteHistory[0];
    v.votes[flipped.allPlayerIds[5]] = !v.votes[flipped.allPlayerIds[5]];
    expect(publicRecordOf(flipped)).not.toBe(publicRecordOf(a));
    expect(publicFactsOf(flipped)).toBe(publicFactsOf(a));
    const fails = clone(a);
    fails.questHistory[1].failCount = 2;
    expect(publicFactsOf(fails)).not.toBe(publicFactsOf(a));
  });

  it('不管現場的那一份：換誰派、派誰、第幾次都是同一個，那三個欄位是空的；別的欄位照內容，陣列是自己的', () => {
    const a = voteBy('1');
    const c = obsContentOf(a, false);
    expect(c).not.toBe(obsContentOf(a));
    expect(obsContentOf({ ...a, currentLeader: a.allPlayerIds[3], proposedTeam: [a.allPlayerIds[2]], failCount: 3 }, false)).toBe(c);
    expect(obsContentOf(c.obs, false)).toBe(c);
    expect(obsContentOf({ ...a, gamePhase: 'team_select' }, false)).not.toBe(c);
    expect(c.obs).toEqual({ ...a, currentLeader: undefined, proposedTeam: undefined, failCount: undefined });
    expect(obsContentOf(a).obs).toEqual(a);
    expect(c.obs.voteHistory).not.toBe(a.voteHistory);
  });

  it('同一個陣列又長了一筆、或換掉一筆，就是新的時刻', () => {
    const a = voteBy('1');
    const before = publicRecordOf(a);
    const last = a.voteHistory[a.voteHistory.length - 1];
    a.voteHistory.push({ ...last, attempt: last.attempt + 1 });
    const longer = publicRecordOf(a);
    expect(longer).not.toBe(before);
    a.voteHistory[a.voteHistory.length - 1] = { ...last, attempt: last.attempt + 1, approved: !last.approved };
    expect(publicRecordOf(a)).not.toBe(longer);
    a.voteHistory.pop();
    expect(publicRecordOf(a)).toBe(before);
  });

  it('全程序最多留 MAX_RECORDS 個時刻', () => {
    const a = voteBy('1');
    for (let i = 0; i < 3 * MAX_RECORDS; i++) obsContentOf({ ...a, voteHistory: [...a.voteHistory, { ...a.voteHistory[0], round: 5, attempt: i }] });
    expect(sharedRecordCount()).toBe(MAX_RECORDS);
    clearSharedRecords();
    expect(sharedRecordCount()).toBe(0);
  });

  it('同一個開局一直開新局又不打完：一個時刻最多留 MAX_CONTENTS 份，擠掉的再問還是對的', () => {
    const a = voteBy('1');
    const before = numbersOf(a);
    for (let i = 0; i < MAX_CONTENTS + 20; i++) obsContentOf({ ...a, gameId: `game-${i}` });
    expect(publicRecordOf(a).contents.size).toBe(MAX_CONTENTS);
    expect(numbersOf(clone(a))).toEqual(before);
  });

  it('一局打完全部放掉，別的模組登記的表也是', () => {
    const a = voteBy('1');
    const before = numbersOf(a);
    const [record, seen] = [publicRecordOf(a), publicFactsOf(a)];
    const table = dropWithGame(new Map([['x', 1]]));
    new HeuristicAgent(a.myPlayerId).onGameEnd(a, true);
    expect([sharedRecordCount(), table.size]).toEqual([0, 0]);
    // 房間還拿著同一個陣列也一樣：不會從陣列認回打完那一局的
    expect(publicRecordOf(a)).not.toBe(record);
    expect(publicFactsOf(a)).not.toBe(seen);
    expect(numbersOf(clone(a))).toEqual(before);
  });
});

describe('共用的跟重算的一模一樣', () => {
  it('十個座位輪流問同一刻：後驗、確定層、鐵邏輯、公開讀法', () => {
    const all = [...SEATS.map((s) => voteBy(s)), ...SEATS.map((s) => voteBy(s, REC.slice(0, 7), '7890')), obsAt(REC, { kind: 'team' })];
    const warm = (f: (x: PlayerObservation) => unknown): unknown[] => { clearSharedRecords(); clearRound50Cache(); for (const o of all) f(o); return all.map((o) => f(clone(o))); };
    for (const f of [numbersOf, certaintyOf, ironOf, readsOf]) expect(warm(f)).toEqual(all.map((o) => fresh(o, f)));
  }, 60_000);

  it('跨層只算一次的每一個動作（梅林混合拿掉一個動作、隊長視角）：十個座位接著問、問兩輪，都跟重算的一樣', () => {
    const spans = (o: PlayerObservation): unknown => [...baseActSpans(o, OPTS)].sort();
    const all = SEATS.map((s) => voteBy(s));
    const cold = all.map((o) => fresh(o, spans));
    clearSharedRecords();
    for (let i = 0; i < 2; i++) expect(all.map((o) => spans(clone(o)))).toEqual(cold);
  }, 60_000);

  it('兩局交錯問，各拿各的（同一個座位、前四次提議一樣，配置和後面不同）', () => {
    const a = voteBy('1');
    const b = obsAt([...REC.slice(0, 4), '258', 'ooo', '6780', '7341', '8125', '9012 34+', 'ooox', '0>5 o', '0125'], { kind: 'vote', seat: '1', team: '1234' }, '432689');
    const all = [a, b, { ...a, gameId: 'game-a' }, { ...a, gameId: 'game-b' }];
    const cold = all.map((o) => fresh(o, numbersOf));
    expect(cold[0]).not.toEqual(cold[1]);
    clearSharedRecords();
    for (let i = 0; i < 2; i++) expect(all.map((o) => numbersOf(clone(o)))).toEqual(cold);
  }, 60_000);

  it('兩組調參交錯問，各拿各的', () => {
    const a = voteBy('1');
    const other = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, beliefTemper: 0, loyalMerlinRead: 0 });
    const cold = [OPTS, other].map((o) => fresh(a, (x) => numbersOf(x, o)));
    expect(cold[0]).not.toEqual(cold[1]);
    clearSharedRecords();
    for (let i = 0; i < 3; i++) {
      expect(numbersOf(clone(a), OPTS)).toEqual(cold[0]);
      expect(numbersOf(clone(a), other)).toEqual(cold[1]);
    }
  });

  it('後驗不管現場（輪到誰派、派了誰、第幾次）：每一種選項都不看那三個欄位，會看的兩個（readsTable）各算各的', () => {
    const seats = [voteBy('1'), voteBy('4', REC.slice(0, 7), '7890'), obsAt(REC.slice(0, 4), { kind: 'team' })];
    const options = new Map<string, readonly [string, Readonly<BayesOptions>]>();
    for (const k of Object.keys(DEFAULT_AGENT_TUNING) as (keyof AgentTuning)[]) {
      const d: unknown = DEFAULT_AGENT_TUNING[k];
      for (const v of typeof d === 'boolean' ? [!d] : typeof d === 'number' ? [0, 1, 2, 3, 0.5] : []) {
        const opts = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, [k]: v });
        if (!options.has(JSON.stringify(opts))) options.set(JSON.stringify(opts), [`${k}=${v}`, opts]);
      }
    }
    expect(options.size).toBeGreaterThan(50);
    // 不管現場的那一份上，三個欄位亂填：有哪一種選項看了，數字就不一樣（真的要看的加進 `readsTable`）
    const all = (junk: boolean): Map<string, unknown> => {
      clearSharedRecords();
      if (junk) for (const o of seats) Object.assign(obsContentOf(o, false).obs, { currentLeader: o.allPlayerIds[6], proposedTeam: o.allPlayerIds.slice(6), failCount: 3 });
      return new Map([...options.values()].map(([name, opts]) => [name, seats.map((o) => bayesWorlds(clone(o), opts).wts)]));
    };
    expect(all(true)).toEqual(all(false));
    const a = voteBy('1');
    const onTable = { ...a, proposedTeam: [a.allPlayerIds[6], a.allPlayerIds[7], a.allPlayerIds[8], a.allPlayerIds[9]], currentLeader: a.allPlayerIds[6] };
    for (const [t, same] of [[{}, true], [{ beliefPendingProposal: true }, false], [{ mlBelief90: 2 }, false]] as const) {
      const opts = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, ...t });
      const cold = [a, onTable].map((o) => fresh(o, (x) => numbersOf(x, opts)));
      clearSharedRecords();
      expect([a, onTable].map((o) => numbersOf(clone(o), opts))).toEqual(cold);
      if (same) expect(cold[0]).toEqual(cold[1]); else expect(cold[0]).not.toEqual(cold[1]);
    }
  }, 60_000);

  it('正式機給的是房間裡還會變長的陣列：長了以後，問以前任何一刻都跟全新算的一樣', () => {
    const lost = ['134', '245', '356', '467', '158', 'oox', '6789', '7890', '8901', '9012'];
    const look = (cut: number, seat: string): PlayerObservation => ({
      ...obsAt(lost.slice(0, cut), { kind: 'team' }), myPlayerId: voteBy(seat).myPlayerId, myRole: 'loyal', myTeam: 'good', knownEvils: [], knownWizards: undefined, myLakeResults: [],
    });
    const room = { voteHistory: [] as VoteRecord[], questHistory: [] as QuestRecord[], questResults: [] as PlayerObservation['questResults'] };
    const asked: [PlayerObservation, unknown][] = [];
    const cuts = [3, 6, 7, 8, 9, 10];
    for (const cut of cuts) {
      const now = look(cut, '1');
      room.voteHistory.push(...now.voteHistory.slice(room.voteHistory.length));
      room.questHistory.push(...now.questHistory.slice(room.questHistory.length));
      room.questResults.push(...now.questResults.slice(room.questResults.length));
      asked.push([now, numbersOf({ ...now, ...room })]);
      for (const before of cuts.filter((c) => c < cut)) for (const seat of ['2', '5']) { const o = look(before, seat); asked.push([o, numbersOf(o)]); }
    }
    for (const [o, got] of asked) expect(got).toEqual(fresh(o, numbersOf));
  }, 60_000);

  it('推想別人（用到才算的那一份）：陣列長了以後才讀，讀到的還是當時的', () => {
    const o = clone(voteBy('1', REC.slice(0, 3), '467'));
    const mind = (): ReturnType<typeof reverseEngineerMind> => reverseEngineerMind(o, extractFacts(o), o.allPlayerIds[2]);
    const [late, now] = [mind(), [...mind().interpretation]];
    const { voteHistory, questHistory, questResults } = voteBy('1');
    o.voteHistory.push(...voteHistory.slice(o.voteHistory.length));
    o.questHistory.push(...questHistory);
    o.questResults.push(...questResults);
    expect([...mind().interpretation]).not.toEqual(now);
    expect([...late.interpretation]).toEqual(now);
  });

  it('自己的湖：說自己看到的那個人和真的看到的不一樣時，公開視角不共用給別的座位', () => {
    const seat0 = voteBy('0');
    const mine = { ...seat0, myLakeResults: [{ round: seat0.lakeHistory![0].round, targetId: seat0.lakeHistory![0].targetId, result: 'evil' as const }] };
    const others = voteBy('1');
    const [h, t] = [seat0.lakeHistory![0].holderId, seat0.lakeHistory![0].targetId];
    expect(buildPublicCertainty(others).vouches(h, t)).toBe(true);
    expect(buildPublicCertainty(mine).vouches(h, t)).toBe(false);
    expect(buildPublicCertainty(clone(others)).vouches(h, t)).toBe(true);
  });
});

describe('挑隊時自己的先驗（ownView）不共用', () => {
  const first = (): PlayerObservation => obsAt([], { kind: 'team', seat: '1' });
  it('第一次派隊：每一份觀察各抽各的亂數，抽的次數跟以前一樣', () => {
    const opts: BayesOptions = { ...OPTS, ownView: { sigma: 0.6, keep: 0, scope: 1 } };
    const random = vi.spyOn(Math, 'random');
    try {
      const a = first();
      const pa = numbersOf(a, opts);
      const draws = random.mock.calls.length;
      expect(draws).toBe(2 * (a.allPlayerIds.length - 1));
      expect(numbersOf(a, opts)).toEqual(pa); // 同一份觀察再問：同一組抽樣，不再抽
      expect(random.mock.calls.length).toBe(draws);
      const pb = numbersOf(clone(a), opts);
      expect(random.mock.calls.length).toBe(2 * draws);
      expect(pb).not.toEqual(pa);
      expect(numbersOf(clone(a), { ...opts, ownView: undefined })).toEqual(numbersOf(a, { ...opts, ownView: undefined }));
    } finally { random.mockRestore(); }
  });
});
