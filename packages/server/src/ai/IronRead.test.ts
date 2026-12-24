/**
 * 鐵邏輯讀法（IronRead.ts；站長 2026-12-05「從任意第三方去讀每個人的主觀視角，也必須成立」）：站長舉的例子與百科的例子。
 */
import { describe, expect, it } from 'vitest';
import type { LakePublicRecord, PlayerObservation, QuestRecord, VoteRecord } from './types';
import { READS_OVERLAP_MIN, endorsedThisRound, ironRead, ironViewNow, type IronHistory, IronView } from './IronRead';
import { verdictsFromIronRead } from './consensus/ironInterface';

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];

function prop(round: number, attempt: number, leader: string, team: string[], approvers: string[] = [], approved = false): VoteRecord {
  return { round, attempt, leader, team, approved, votes: Object.fromEntries(IDS.map((id) => [id, approvers.includes(id)])) };
}
function quest(round: number, team: string[], failCount: number): QuestRecord {
  return { round, team, failCount, result: failCount > 0 && !(round === 4 && failCount < 2) ? 'fail' : 'success' };
}
function lake(round: number, holderId: string, targetId: string, declaredClaim: 'good' | 'evil'): LakePublicRecord {
  return { round, holderId, targetId, declaredClaim };
}
function hist(voteHistory: VoteRecord[], questHistory: QuestRecord[] = [], lakeHistory: LakePublicRecord[] = []): IronHistory {
  return { allPlayerIds: IDS, playerCount: 10, voteHistory, questHistory, lakeHistory };
}

describe('IronRead — 站長的例子', () => {
  it('a > b o：c 派了 a 卻沒派 b → c 鐵紅（R-CHAIN）；派 a 也派 b 不算', () => {
    const base = [prop(1, 1, 'P1', ['P1', 'P2', 'P3'], IDS, true), prop(2, 1, 'P2', ['P2', 'P3', 'P4', 'P5'], IDS, true)];
    const q = [quest(1, ['P1', 'P2', 'P3'], 0), quest(2, ['P2', 'P3', 'P4', 'P5'], 0)];
    const lk = [lake(2, 'P10', 'P6', 'good')];
    const bad = ironRead(hist([...base, prop(3, 1, 'P3', ['P3', 'P10', 'P1', 'P2'])], q, lk));
    expect(bad.violations.map((v) => [v.seat, v.rule])).toEqual([['P3', 'R-CHAIN']]);
    expect(bad.seats.P3.status).toBe('red');
    expect(bad.seats.P3.reasons[0]).toMatchObject({ kind: 'read', rule: 'R-CHAIN', round: 3 });
    const ok = ironRead(hist([...base, prop(3, 1, 'P3', ['P3', 'P10', 'P6', 'P2'])], q, lk));
    expect(ok.violations).toEqual([]);
    // b 是隊長自己（P6 外灑派 P10）不算
    const self = ironRead(hist([...base, prop(3, 1, 'P6', ['P10', 'P1', 'P2', 'P3'])], q, lk));
    expect(self.violations.filter((v) => v.rule === 'R-CHAIN')).toEqual([]);
  });

  it('a > b x：c 同時派 a、b → c 鐵紅（R-CERT）', () => {
    const base = [prop(1, 1, 'P1', ['P1', 'P2', 'P3'], IDS, true), prop(2, 1, 'P2', ['P2', 'P3', 'P4', 'P5'], IDS, true)];
    const q = [quest(1, ['P1', 'P2', 'P3'], 0), quest(2, ['P2', 'P3', 'P4', 'P5'], 0)];
    const r = ironRead(hist([...base, prop(3, 1, 'P3', ['P3', 'P10', 'P6', 'P1'])], q, [lake(2, 'P10', 'P6', 'evil')]));
    expect(r.violations.map((v) => [v.seat, v.rule])).toEqual([['P3', 'R-CERT']]);
  });

  it('兩人在失敗的隊上：另一個人對自己是鐵紅；第三方讀他的視角（R-RED），連坐：贊成的人也鐵紅（V-RED）', () => {
    const v: VoteRecord[] = [
      prop(1, 1, 'P1', ['P1', 'P2', 'P3'], IDS, true),
      // P2 自己在 1-1，兩張失敗：在 P2 的視角 P1、P3 都是紅。P2 卻派 P3。P4 贊成（不在隊上）。
      prop(2, 1, 'P2', ['P2', 'P3', 'P4', 'P5'], ['P2', 'P3', 'P4', 'P5']),
    ];
    const r = ironRead(hist(v, [quest(1, ['P1', 'P2', 'P3'], 2)]));
    const reads = r.violations.filter((x) => x.status === 'applied').map((x) => [x.seat, x.rule]);
    expect(reads).toContainEqual(['P2', 'R-RED']);
    // P2 讀成鐵紅之後：{P1,P2,P3} 至少兩紅，P2 紅 → P4 贊成的隊有 P2（鐵紅）→ P4、P5 也是 V-RED
    expect(reads).toContainEqual(['P4', 'V-RED']);
    expect(r.seats.P2.status).toBe('red');
  });

  it('lean（站長 12/05 第二次裁定）：R-CHAIN 與連坐讀記成偏紅，不當成事實、不推連坐', () => {
    const base = [prop(1, 1, 'P1', ['P1', 'P2', 'P3'], IDS, true), prop(2, 1, 'P2', ['P2', 'P3', 'P4', 'P5'], IDS, true)];
    const q = [quest(1, ['P1', 'P2', 'P3'], 0), quest(2, ['P2', 'P3', 'P4', 'P5'], 0)];
    const chain = ironRead(hist([...base, prop(3, 1, 'P3', ['P3', 'P10', 'P1', 'P2'])], q, [lake(2, 'P10', 'P6', 'good')]), { lean: true });
    expect(chain.violations.map((v) => [v.seat, v.rule, v.status])).toEqual([['P3', 'R-CHAIN', 'lean']]);
    expect(chain.seats.P3.status).toBe('open');
    expect(chain.readRed).toEqual([]);
    const v: VoteRecord[] = [prop(1, 1, 'P1', ['P1', 'P2', 'P3'], IDS, true), prop(2, 1, 'P2', ['P2', 'P3', 'P4', 'P5'], ['P2', 'P3', 'P4', 'P5'])];
    const casc = ironRead(hist(v, [quest(1, ['P1', 'P2', 'P3'], 2)]), { lean: true });
    expect(casc.seats.P2.status).toBe('red');
    expect(casc.violations.find((x) => x.seat === 'P4' && x.rule === 'V-RED')?.status).toBe('lean');
    expect(casc.readRed).not.toContain('P4');
  });

  it('knownGood：自己的內建資訊最優先，讀到自己的讀法作廢、自己是鐵藍', () => {
    const v: VoteRecord[] = [prop(1, 1, 'P1', ['P1', 'P2', 'P3'], IDS, true), prop(2, 1, 'P2', ['P2', 'P3', 'P4', 'P5'], ['P2', 'P3', 'P4', 'P5'])];
    const r = ironRead(hist(v, [quest(1, ['P1', 'P2', 'P3'], 2)]), { knownGood: ['P2'] });
    expect(r.violations.filter((x) => x.seat === 'P2' && x.status === 'applied')).toEqual([]);
    expect(r.seats.P2.status).toBe('blue');
    expect(r.seats.P1.status).toBe('red');
    expect(r.seats.P3.status).toBe('red');
    expect(r.readRed).not.toContain('P2');
    // 別人不知道讀的人的內建資訊：沒派自己（鐵好只對自己成立）的隊長不算 R-BLUE
    const v2: VoteRecord[] = [prop(1, 1, 'P1', ['P1', 'P2', 'P3'], IDS, true), prop(2, 1, 'P2', ['P2', 'P3', 'P4', 'P5'], IDS, true), prop(3, 1, 'P3', ['P3', 'P4', 'P5', 'P6'])];
    const q2 = [quest(1, ['P1', 'P2', 'P3'], 0), quest(2, ['P2', 'P3', 'P4', 'P5'], 0)];
    const mine = ironRead(hist(v2, q2), { knownGood: ['P10'] });
    expect(mine.violations).toEqual(ironRead(hist(v2, q2)).violations);
    expect(mine.seats.P10.status).toBe('blue');
  });

  it('紅的人數超過紅方人數 → 回溯：矛盾的讀法標成有爭議', () => {
    // 1-1 兩張失敗：{P1,P2,P3} 至少兩紅。之後 P4、P5、P6 各自派了 1-1 的 P1+P3（對自己都是一定有紅），再讀到 P7 也是 → 紅超過 4。
    const v: VoteRecord[] = [
      prop(1, 1, 'P1', ['P1', 'P2', 'P3'], IDS, true),
      prop(2, 1, 'P4', ['P4', 'P1', 'P2', 'P3']),
      prop(2, 2, 'P5', ['P5', 'P1', 'P2', 'P3']),
      prop(2, 3, 'P6', ['P6', 'P1', 'P2', 'P3']),
    ];
    const r = ironRead(hist(v, [quest(1, ['P1', 'P2', 'P3'], 2)]));
    expect(r.conflicts.length).toBeGreaterThan(0);
    expect(r.readRed.length).toBeLessThanOrEqual(4);
    expect(r.worlds).toBeGreaterThan(0);
  });

  it('百科 wiki-90：認 0 好、派 0 時，就必派 0 視角中的鐵好（R-TRUST）', () => {
    // 150 oox、2370 ooxx、0>8 x：0 的視角 8 壞、237 兩壞、15 至少一壞 → 469 鐵好。
    const v: VoteRecord[] = [prop(1, 1, 'P1', ['P1', 'P5', 'P10'], IDS, true), prop(2, 1, 'P2', ['P2', 'P3', 'P7', 'P10'], IDS, true)];
    const q = [quest(1, ['P1', 'P5', 'P10'], 1), quest(2, ['P2', 'P3', 'P7', 'P10'], 2)];
    const lk = [lake(2, 'P10', 'P8', 'evil')];
    const view = new IronView(IDS, ironViewWorlds(hist(v, q, lk)), []);
    // 6 家（第三方）派 0、4、6、1：1 不是 0 視角的鐵好，9 卻沒進隊 → R-TRUST
    expect(view.teamRules('P6', ['P6', 'P10', 'P4', 'P1']).rules).toContain('R-TRUST');
    expect(view.teamRules('P6', ['P6', 'P10', 'P4', 'P9']).rules).toEqual([]);
  });

  it('外白太多（wiki-38）：只當閘門、不讀成鐵紅', () => {
    const v: VoteRecord[] = [
      prop(1, 1, 'P8', ['P8', 'P3', 'P5']),
      prop(1, 2, 'P9', ['P9', 'P1', 'P4'], ['P9', 'P1', 'P4', 'P8']),
      prop(1, 3, 'P10', ['P10', 'P2', 'P6'], ['P10', 'P2', 'P6', 'P8']),
    ];
    const r = ironRead(hist(v));
    const g = r.violations.filter((x) => x.seat === 'P8');
    expect(g.map((x) => [x.rule, x.status])).toEqual([['V-OVER', 'gate']]);
    expect(r.seats.P8.status).toBe('open');
    expect(endorsedThisRound({ allPlayerIds: IDS, voteHistory: v, currentRound: 1 }, 'P8')).toBe((1 << 7) | (1 << 2) | (1 << 4) | (1 << 8) | (1 << 0) | (1 << 3) | (1 << 9) | (1 << 1) | (1 << 5));
  });
});

/** 測試用：整段紀錄之後的公開世界。 */
function ironViewWorlds(h: IronHistory): number[] {
  const r = ironRead(h);
  expect(r.worlds).toBeGreaterThan(0);
  // 重新列出世界：用沒有提議的同一段紀錄
  return worldsOf(h);
}

import { enumerateL1 } from './belief/Certainty';
function worldsOf(h: IronHistory): number[] {
  return enumerateL1({
    myPlayerId: '\u0000', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [], currentRound: 3, currentLeader: '', failCount: 0,
    questResults: [], gamePhase: 'team_select', voteHistory: [], questHistory: h.questHistory, proposedTeam: [], lakeHistory: h.lakeHistory, myLakeResults: [],
  }, { self: 'free', sight: false, ownLakeResults: false });
}

describe('IronRead：R-CHAIN 旁邊的規則', () => {
  const read = (team: string[], q: QuestRecord[], l: LakePublicRecord[]): ReturnType<typeof ironRead>['violations'] =>
    ironRead(hist([prop(3, 1, 'P4', team)], q, l), { lean: true }).violations;
  it('只靠湖中線說好的那一句：R-TRUST 不能換個名字變成鐵紅', () => {
    const v = read(['P4', 'P5', 'P6', 'P7'], [quest(1, ['P1', 'P2', 'P3'], 0), quest(2, ['P1', 'P2', 'P3', 'P8'], 1)], [lake(2, 'P5', 'P9', 'good')]);
    expect(v).toMatchObject([{ seat: 'P4', rule: 'R-CHAIN', status: 'lean' }]);
  });
  it('同一隊本來就一定有紅：算直接讀，不會被 R-CHAIN 蓋掉', () => {
    // P1～P3 兩張失敗：P1、P2 至少一紅。P1 說 P9 好，隊上沒有 P9。
    const v = read(['P1', 'P2', 'P4', 'P5'], [quest(1, ['P1', 'P2', 'P3'], 2)], [lake(2, 'P1', 'P9', 'good')]);
    expect(v).toMatchObject([{ seat: 'P4', rule: 'R-CERT', status: 'applied', cascade: false }]);
    expect(v[0].rules).toContain('R-CHAIN');
  });
});

describe('IronRead：還湖是習慣，不是邏輯', () => {
  it('被說壞、下一湖沒有還給公開確定的好人：不會只因為這樣變成鐵紅', () => {
    // 1-1、2-1 各兩張失敗 → P8、P9、P10 一定是好人。P4 湖 P1 說壞，P1 湖 P5（沒有還給 P8～P10）。
    const q = [quest(1, ['P1', 'P2', 'P3'], 2), quest(2, ['P4', 'P5', 'P6', 'P7'], 2), quest(3, ['P7', 'P8', 'P9', 'P10'], 0)];
    const h = hist([], q, [lake(2, 'P4', 'P1', 'evil'), lake(3, 'P1', 'P5', 'good')]);
    expect(ironRead(h, { conventions: true }).seats.P1.status).toBe('red');
    for (const lean of [false, true]) expect(ironRead(h, { lean }).seats.P1.status).toBe('open');
    const obs = {
      myPlayerId: 'P9', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [], currentRound: 4, currentLeader: 'P9', failCount: 0,
      questResults: ['fail', 'fail', 'success'], gamePhase: 'team_select', voteHistory: [], questHistory: q, proposedTeam: [], lakeHistory: h.lakeHistory, myLakeResults: [],
    } as PlayerObservation;
    expect(ironViewNow(obs).exposed('P1')).toBe(false);
  });
});

describe('IronRead：讀法和讀的人的後驗搭不上就讓位（看行為推的，不是證明）', () => {
  // P1～P3 一張失敗之後，三個隊長各派一支一定有紅的隊（123 都在）：a、c 派同一支，b 派另一支。
  const T1 = ['P1', 'P2', 'P3', 'P10'];
  const T2 = ['P1', 'P2', 'P3', 'P9'];
  const q = [quest(1, ['P1', 'P2', 'P3'], 1)];
  const read = (moves: [string, string[]][], p: (reds: readonly string[]) => number | null): ReturnType<typeof ironRead> =>
    ironRead(hist(moves.map(([who, t], i) => prop(2, i + 1, who, t)), q), { lean: true, belief: { key: 't', together: p } });
  const status = (r: ReturnType<typeof ironRead>, who: string): string => r.violations.find((v) => v.seat === who && v.kind === 'propose')!.status;
  const orders = <T>(xs: T[]): T[][] => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r])));

  it('一個人的讀法搭不上：他讓位，做一模一樣動作的人也讓位，別的讀法照舊是鐵的；不看先後、不看坐哪裡', () => {
    for (const order of orders<[string, string[]]>([['P4', T1], ['P5', T2], ['P6', T1]])) for (const swap of [false, true]) {
      const [a, b, c] = swap ? ['P6', 'P5', 'P4'] : ['P4', 'P5', 'P6'];
      const r = read(order, (reds) => (reds.includes(a) ? 0 : 0.5));
      expect([status(r, a), status(r, b), status(r, c)]).toEqual(['yield', 'applied', 'yield']);
      expect(r.readRed).toEqual([b]);
    }
  });

  it('兩個讀法合起來搭不上：兩個一起讓位，不是先做的人贏', () => {
    for (const order of orders<[string, string[]]>([['P4', T1], ['P5', T2]])) {
      const r = read(order, (reds) => (reds.includes('P4') && reds.includes('P5') ? 0 : 0.5));
      expect(r.readRed).toEqual([]);
      expect(status(r, 'P4')).toBe('yield');
      expect(verdictsFromIronRead(r, IDS).filter((v) => ['P4', 'P5'].includes(v.id))).toMatchObject([{ state: 'leanRed', cls: 'yield' }, { state: 'leanRed', cls: 'yield' }]);
    }
  });

  it('門檻：後驗還搭得上（或算不出來）就照舊是鐵的', () => {
    const at = (p: number | null): string[] => read([['P4', T1], ['P5', T2]], () => p).readRed;
    expect(at(READS_OVERLAP_MIN)).toEqual(['P4', 'P5']);
    expect(at(null)).toEqual(['P4', 'P5']);
    expect(at(READS_OVERLAP_MIN / 2)).toEqual([]);
  });

  it('任務證明的紅不讓位', () => {
    const own = ironRead(hist([prop(2, 1, 'P4', T1)], [quest(1, ['P1', 'P2', 'P3'], 2)]), { lean: true, knownGood: ['P2'], belief: { key: 't', together: () => 0 } });
    expect(own.readRed).toEqual([]);
    expect(['P1', 'P3'].map((id) => own.seats[id].status)).toEqual(['red', 'red']);
  });
});
