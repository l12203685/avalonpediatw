/**
 * 「我的 AI 打 10 局」= 2 個角色（忠臣、派西）× 5 個 spot（practice/myKnightFocus.ts；站長 2026-12-14）。
 * 真的引擎打：每一局都是所有人照自己的 AI 自然打出來的（不改票、不換隊員、不改任務牌），對不上 spot 就換種子重打；
 * 唯一的備案是壞人自己的任務牌照 spot 選，有用到就記在紀錄上。
 */
import { describe, expect, it } from 'vitest';
import { listKnights } from '../arena/knights';
import {
  MY_KNIGHT_SCENARIOS,
  myKnightBatchPlan,
  myKnightFocus,
  type MyKnightScenario,
  type MyKnightScenarioId,
  type MyKnightScenarioRole,
} from '../practice/myKnightFocus';
import {
  findMyKnightScenarioGame,
  MyKnightScenarioNotFound,
  playMyKnightGameOnce,
  playMyKnightSelfGame,
  type MyKnightSelfGameArgs,
} from '../practice/myKnightSelfPlay';
import { MY_KNIGHT_BATCH_SIZE } from '../services/myKnightSelfGames';
import { seatKey, summarizeRecord, type PracticeGameRecord } from '../practice/PracticeHistoryStore';

const T0 = Date.UTC(2026, 11, 14, 4, 0, 0);

function baseArgs(seed: string, gameId: string): MyKnightSelfGameArgs {
  const knight = listKnights().find((k) => k.profile)!;
  return { gameId, seed, knightId: knight.id, knightName: knight.baseName, batch: { batchId: 'b1', batchStartedAt: T0, index: 1, batchSize: 10 } };
}

async function play(id: MyKnightScenarioId, role: MyKnightScenarioRole, seed = `scen|${id}|${role}`, gameId = `MYKNIGHT-${id}-${role}`): Promise<PracticeGameRecord> {
  return playMyKnightSelfGame({ ...baseArgs(seed, gameId), scenario: { id, role } });
}

/** 同一個種子、座位、角色，不找 spot、不選牌，所有人照自己的 AI 打出來的那一局。 */
async function natural(rec: PracticeGameRecord): Promise<PracticeGameRecord> {
  const role = rec.seats.find((s) => s.seat === rec.humanSeat)!.role as MyKnightScenarioRole;
  const out = await playMyKnightGameOnce(baseArgs(rec.myKnight!.seed, `${rec.gameId}-N`), { setup: { seat: rec.humanSeat, role } });
  return out!.rec;
}

const attempts = (rec: PracticeGameRecord, round: number): number[] => rec.voteHistory.filter((v) => v.round === round).map((v) => v.attempt);
const leaderOf = (rec: PracticeGameRecord, round: number, attempt: number): string | undefined =>
  rec.voteHistory.find((v) => v.round === round && v.attempt === attempt)?.leader;
const quests = (rec: PracticeGameRecord): string[] => rec.questHistory.map((q) => q.result);
const knightDid = (rec: PracticeGameRecord, kind: string, round: number, attempt?: number): boolean =>
  rec.entries.some((e) => e.kind === kind && e.round === round && (attempt === undefined || e.attempt === attempt) && e.botSeat === rec.humanSeat);

/**
 * 一局有用到備案的局（紅藍紅 第四局、不先自然打）。AI 調整後某個種子可能剛好自然打中、沒用到備案（備案本身沒壞）：
 * 換下一個種子再找，目前第一個種子就有。
 */
async function fallbackGame(gameId: string): Promise<PracticeGameRecord> {
  for (let i = 0; i < 6; i++) {
    try {
      const rec = await findMyKnightScenarioGame(baseArgs(i === 0 ? 'scen|fallback' : `scen|fallback|${i}`, gameId), { id: 's4rbr', role: 'loyal' }, { natural: 0, fallback: 40 });
      if ((rec.myKnight!.scenario!.fallbackCards?.length ?? 0) > 0) return rec;
    } catch (err) {
      if (!(err instanceof MyKnightScenarioNotFound)) throw err;
    }
  }
  throw new Error('試了 6 個種子都沒有用到備案的局');
}

/** spot 的局面成立、騎士是 spot 的隊長。 */
function expectScenario(rec: PracticeGameRecord, s: MyKnightScenario): void {
  const me = seatKey(rec.humanSeat);
  switch (s.id) {
    case 's25lake':
      expect(rec.humanSeat).toBe(10);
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
    case 's4rbr': {
      expect(quests(rec).slice(0, 3)).toEqual(s.id === 's4brr' ? ['success', 'fail', 'fail'] : ['fail', 'success', 'fail']);
      // 第四輪至少一次是騎士派的；「先看這裡」= 第四輪每一次派隊。
      const r4 = rec.voteHistory.filter((v) => v.round === 4);
      expect(r4.some((v) => v.leader === me)).toBe(true);
      expect(knightDid(rec, 'team_propose', 4)).toBe(true);
      expect(myKnightFocus(rec, rec.myKnight!.scenario)!.spots).toEqual(r4.map((v) => ({ kind: 'proposal', round: 4, attempt: v.attempt })));
      break;
    }
  }
}

/**
 * 沒有被改過的步：跟同一個種子、座位、角色自然打的那一局逐步相同；有備案的局，第一張備案牌之前逐步相同，
 * 備案牌都是壞人自己在 spot 之前的任務牌。騎士每一步都記下來（沒有被帶掉、不記的步）。
 */
async function expectNatural(rec: PracticeGameRecord): Promise<void> {
  const log = rec.myKnight!.actionLog;
  const nat = (await natural(rec)).myKnight!.actionLog;
  const fb = rec.myKnight!.scenario?.fallbackCards ?? [];
  if (fb.length === 0) {
    expect(log).toEqual(nat);
  } else {
    const first = Math.min(...fb);
    expect(log.slice(0, first - 1)).toEqual(nat.slice(0, first - 1));
    for (const d of fb) {
      const it = log[d - 1];
      expect(it.kind).toBe('quest_card');
      expect(rec.seats.find((s) => s.seat === it.seat)?.team).toBe('evil');
      expect(it.seat).not.toBe(rec.humanSeat);
    }
  }
  expect(log.filter((x) => x.seat === rec.humanSeat).every((x) => x.e !== undefined)).toBe(true);
  expect(log.filter((x) => x.e !== undefined).map((x) => x.e)).toEqual(rec.entries.map((e) => e.id));
}

describe('一批 10 局 = 2 個角色 × 5 個 spot', () => {
  it('順序：S1～S5，每個先忠臣再派西；剛好一批的局數', () => {
    const plan = myKnightBatchPlan();
    expect(plan).toHaveLength(MY_KNIGHT_BATCH_SIZE);
    expect(plan.map((p) => `${p.id}/${p.role}`)).toEqual([
      's25lake/loyal', 's25lake/percival', 's15/loyal', 's15/percival', 's35rr/loyal', 's35rr/percival',
      's4brr/loyal', 's4brr/percival', 's4rbr/loyal', 's4rbr/percival',
    ]);
  });

  for (const role of ['loyal', 'percival'] as const) {
    it(`${role}：每個 spot 都是自然打出來的局；局面成立、騎士是 spot 的隊長、角色對`, async () => {
      for (const s of MY_KNIGHT_SCENARIOS) {
        const rec = await play(s.id, role);
        expect(s.seats, s.id).toContain(rec.humanSeat);
        expect(rec.seats.find((x) => x.seat === rec.humanSeat)?.role, s.id).toBe(role);
        const info = rec.myKnight!;
        expect(info.scenario).toMatchObject({ id: s.id, role });
        expect(info.scenario!.tries, s.id).toBeGreaterThanOrEqual(1);
        // 紀錄上的種子是找到的那一局的（分支照它重播）。
        expect(info.seed).toBe(`scen|${s.id}|${role}#${info.scenario!.tries}`);
        expect(rec.winner === 'good' || rec.winner === 'evil').toBe(true);
        expectScenario(rec, s);
        await expectNatural(rec);
        // 「先看這裡」= spot 那幾列；列表摘要也帶。
        const focus = myKnightFocus(rec, info.scenario)!;
        expect(focus.scenario).toBe(s.id);
        expect(summarizeRecord(rec).myKnight?.focus).toEqual(focus);
        // 照牌譜對（if 世界線用的算法）跟根局標的一樣：spot 那幾列真的都是騎士的。
        expect(myKnightFocus(rec, info.scenario, seatKey(rec.humanSeat)), s.id).toEqual(focus);
        for (const spot of focus.spots) {
          if (spot.kind === 'lake') expect(rec.ladyOfTheLakeHistory.some((l) => l.round === spot.round)).toBe(true);
          else expect(leaderOf(rec, spot.round, spot.attempt), `${s.id} ${spot.round}-${spot.attempt}`).toBeDefined();
        }
      }
    }, 900_000);
  }

  it('備案：只有壞人自己的任務牌照 spot 選，記在紀錄上；票、隊伍都沒改', async () => {
    const rec = await fallbackGame('MYKNIGHT-FB');
    const s = MY_KNIGHT_SCENARIOS.find((x) => x.id === 's4rbr')!;
    expect(rec.myKnight!.scenario!.fallbackCards?.length).toBeGreaterThan(0);
    expectScenario(rec, s);
    await expectNatural(rec);
    // 備案牌都在 spot（第四輪第一次派隊）之前：每一次派隊在派票紀錄裡各一列（n-5 也有）。
    const proposals = rec.myKnight!.actionLog.filter((x) => x.kind === 'team_propose');
    const firstR4 = proposals[rec.voteHistory.findIndex((v) => v.round === 4)];
    for (const d of rec.myKnight!.scenario!.fallbackCards!) expect(d).toBeLessThan(firstR4.d);
  }, 600_000);

  it('同一個種子找到同一局；從 spot 那一步分支（改成原本的動作）整局一模一樣（有備案的局也一樣）', async () => {
    const a = await play('s35rr', 'percival', 'scen|replay', 'MYKNIGHT-R1');
    const b = await play('s35rr', 'percival', 'scen|replay', 'MYKNIGHT-R2');
    expect(b.myKnight!.actionLog).toEqual(a.myKnight!.actionLog);
    expect(b.myKnight!.scenario).toEqual(a.myKnight!.scenario);
    const fb = await fallbackGame('MYKNIGHT-FB2');
    for (const [rec, round] of [[a, 3], [fb, 4]] as const) {
      const log = rec.myKnight!.actionLog;
      const spot = log.find((x) => x.kind === 'team_propose' && x.e !== undefined && rec.entries.find((e) => e.id === x.e)?.round === round)!;
      const same = await playMyKnightSelfGame({
        ...baseArgs(rec.myKnight!.seed, `${rec.gameId}-B1`),
        scenario: rec.myKnight!.scenario,
        knightSeat: rec.myKnight!.knightSeat,
        script: { log, parentEntries: rec.entries, fork: { d: spot.d, action: { kind: 'team_propose', team: spot.team }, note: '一樣' } },
      });
      expect(same.humanSeat).toBe(rec.humanSeat);
      expect(same.myKnight!.actionLog).toEqual(log);
      expect(same.questHistory).toEqual(rec.questHistory);
      // 分支的「先看這裡」照分支自己的牌譜對：整局一模一樣 → 跟根局標的一樣。
      expect(myKnightFocus(same, rec.myKnight!.scenario, seatKey(same.humanSeat))).toEqual(myKnightFocus(rec, rec.myKnight!.scenario));
    }
  }, 600_000);

  it('spot 之前分支：分歧點之前照紀錄、之後照常打，騎士每一步都記下來', async () => {
    const root = await play('s15', 'loyal', 'scen|early', 'MYKNIGHT-E1');
    const log = root.myKnight!.actionLog;
    const first = log.find((x) => x.seat === root.humanSeat && x.kind === 'team_vote')!;
    const branch = await playMyKnightSelfGame({
      ...baseArgs(root.myKnight!.seed, 'MYKNIGHT-E1-B1'),
      scenario: root.myKnight!.scenario,
      knightSeat: root.myKnight!.knightSeat,
      script: { log, parentEntries: root.entries, fork: { d: first.d, action: { kind: 'team_vote', vote: !first.vote }, note: '反過來' } },
    });
    expect(branch.humanSeat).toBe(root.humanSeat);
    const bl = branch.myKnight!.actionLog;
    expect(bl.slice(0, first.d - 1)).toEqual(log.slice(0, first.d - 1));
    expect(bl[first.d - 1].vote).toBe(!first.vote);
    expect(bl.filter((x) => x.seat === branch.humanSeat).every((x) => x.e !== undefined)).toBe(true);
    // 分支的「先看這裡」：這條線自己還有沒有走到 1-5、是不是騎士派的，有才標。
    const kept = leaderOf(branch, 1, 5) === seatKey(branch.humanSeat);
    expect(myKnightFocus(branch, root.myKnight!.scenario, seatKey(branch.humanSeat))!.spots).toEqual(kept ? [{ kind: 'proposal', round: 1, attempt: 5 }] : []);
  }, 300_000);

  it('舊的局（帶局面時被改掉、沒記的騎士步）照樣重播：動作照紀錄、那一步不記，之後的步驟編號對得上', async () => {
    const root = await play('s15', 'percival', 'scen|legacy', 'MYKNIGHT-L1');
    const full = root.myKnight!.actionLog;
    const me = root.humanSeat;
    const myId = seatKey(me);
    // 舊的局：帶局面時改過騎士的票（不是 AI 的選擇），那一步在完整動作紀錄裡沒有 `e`、騎士步驟裡沒有那一筆。
    // 挑一票：反過來也不改變過不過（之後的紀錄照樣合法）。投票的派隊在派票紀錄裡各一列，跟騎士的投票照順序對上。
    const voted = root.voteHistory.filter((v) => Object.keys(v.votes).length > 0);
    const myVotes = full.filter((x) => x.seat === me && x.kind === 'team_vote');
    const gi = myVotes.findIndex((x, i) => {
      const yes = Object.values(voted[i].votes).filter(Boolean).length;
      return voted[i].votes[myId] === x.vote && (x.vote ? yes >= 7 : yes <= 4);
    });
    expect(gi).toBeGreaterThanOrEqual(0);
    const gone = myVotes[gi];
    const fork = full.find((x) => x.seat === me && x.e !== undefined && x.d > gone.d)!;
    const log = full.map((x) => (x.d === gone.d ? { d: x.d, seat: x.seat, kind: x.kind, vote: !x.vote } : x));
    const parentEntries = root.entries.filter((e) => e.id !== gone.e);
    const action = { kind: fork.kind, team: fork.team, vote: fork.vote, card: fork.card, target: fork.target, claim: fork.claim };
    const branch = await playMyKnightSelfGame({
      ...baseArgs(root.myKnight!.seed, 'MYKNIGHT-L1-B1'),
      scenario: root.myKnight!.scenario,
      knightSeat: root.myKnight!.knightSeat,
      script: { log, parentEntries, fork: { d: fork.d, action, note: '一樣' } },
    });
    const bl = branch.myKnight!.actionLog;
    const strip = (xs: typeof full): unknown[] => xs.map(({ e: _x, ...rest }) => JSON.parse(JSON.stringify(rest)));
    // 分歧點（含）之前照紀錄走：改過的那一票照紀錄（不是 AI 的），派票紀錄上也是。
    expect(strip(bl.slice(0, fork.d))).toEqual(strip(log.slice(0, fork.d)));
    expect(bl[gone.d - 1]).toMatchObject({ kind: 'team_vote', vote: !gone.vote });
    expect(bl[gone.d - 1].e).toBeUndefined();
    expect(branch.voteHistory.filter((v) => Object.keys(v.votes).length > 0)[gi].votes[myId]).toBe(!gone.vote);
    // 那一步不記；騎士每一步的 `e` 跟步驟編號對得上。
    expect(bl.filter((x) => x.e !== undefined).map((x) => x.e)).toEqual(branch.entries.map((e) => e.id));
    // 分歧點之前的步驟沿用父線的文字（少了沒記的那一步）。
    const dOf = (xs: typeof full, id: number): number => xs.find((x) => x.e === id)!.d;
    expect(branch.entries.filter((e) => dOf(bl, e.id) < fork.d).map((e) => e.reason))
      .toEqual(parentEntries.filter((e) => dOf(full, e.id) < fork.d).map((e) => e.reason));
  }, 300_000);

  // #566：房間管理員以前在 try 之前建立，還沒開打就丟錯（座位／角色帶不起來）時清理計時器會留著。
  it('還沒開打就丟錯也不會留下計時器', async () => {
    const timers = (): number => process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length;
    const bad = (id: string): Promise<unknown> => playMyKnightGameOnce(baseArgs('scen|setup', id), { setup: { seat: 99, role: 'loyal' } });
    // 第一次先丟一次：整個程序共用的觀察用引擎可能這時才建立（它自己固定留一個計時器，不算）。
    await expect(bad('MYKNIGHT-S0')).rejects.toThrow('setup failed');
    const before = timers();
    await expect(bad('MYKNIGHT-S1')).rejects.toThrow('setup failed');
    await expect(bad('MYKNIGHT-S2')).rejects.toThrow('setup failed');
    // 以前每丟一次多一個（這裡會多 2 個）。
    expect(timers()).toBeLessThanOrEqual(before);
  });

  it('找 spot 試很多局也不會留下計時器（每一局的房間管理員都收掉）', async () => {
    const timers = (): number => process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length;
    await playMyKnightGameOnce(baseArgs('scen|timers|warm', 'MYKNIGHT-T0'), {});
    const before = timers();
    try {
      await findMyKnightScenarioGame(baseArgs('scen|timers', 'MYKNIGHT-T1'), { id: 's4rbr', role: 'loyal' }, { natural: 6, fallback: 0 });
    } catch (err) {
      if (!(err instanceof MyKnightScenarioNotFound)) throw err;
    }
    expect(timers()).toBe(before);
  }, 300_000);
});
