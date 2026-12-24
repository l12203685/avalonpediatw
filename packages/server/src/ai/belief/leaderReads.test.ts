import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag } from '../AgentTuning';
import { explainsSeat, flowItemZh, flowReadFor, flowTailZh } from '../explainFlow';
import { overridesForTable, tuningForOpponent } from '../humanProfile';
import { proposalReads50 } from '../Round50';
import { answerScenario, buildScenario, observationOf, type ScenarioFixture } from '../scenarios/scenarioSuite';
import type { PlayerObservation } from '../types';
import { publicLoyalView } from '../PercivalFlowLead';
import { baseActLive, baseActValues, bayesOptionsOf, bayesWorlds, loyalFlowReadItems, type Posterior } from './BayesBelief';
import { leaderReadAdjust, leaderReadItems, LEADER_READS_CALIBRATE, LEADER_READS_CORRECT, LEADER_READS_FORCED, LEADER_READS_RELAY, LEADER_READS_ROLES, LEADER_READS_SMALL_FIX, LEADER_READS_SURPRISE, LEADER_READS_VOTE_DIFF, surpriseOf } from './leaderReads';
import { loyalFlowItems, loyalFlowLogs, LOYAL_FLOW_VIEW_ONCE, type LoyalFlowItem } from './loyalFlowView';
import { neiHeiDiffs98 } from './neiHeiRepeat98';
import { relayGroups } from './relayGroups';
import { EVIDENCE } from './voteReads';

/** 把每一次派隊當成回應來讀（`leaderReads`，#678；`docs/ai/LOYAL_VIEW.md` §21）。局面都是座位代號，0 = 10 家。 */
const P = (c: string): string => `P${c === '0' ? 10 : Number(c)}`;
const digit = (id: string): string => (id === 'P10' ? '0' : id.slice(1));
/** 下一位隊長的那一刻，觀察者換成 me（忠臣；只有公開紀錄）。 */
function obsOf(roles: string, record: string[], me = '5'): PlayerObservation {
  const built = buildScenario({ id: 'x', cls: 'x', title: '', source: '', roles, record, ask: { kind: 'team' }, expect: [] } as unknown as ScenarioFixture);
  return { ...observationOf(built), seatTeam: 'good', myTeam: 'good', myRole: 'loyal', knownEvils: [], knownWizards: undefined, myPlayerId: P(me) } as PlayerObservation;
}
const post = (obs: PlayerObservation, leaderReads: number): Posterior => bayesWorlds(obs, bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, leaderReads }));
const share = (p: Posterior, hit: (w: number) => boolean): number => p.worlds.reduce((a, w, i) => a + (hit(w) ? p.wts[i] : 0), 0);
const reds = (obs: PlayerObservation, leaderReads: number): Map<string, number> => {
  const p = post(obs, leaderReads);
  return new Map(obs.allPlayerIds.filter((id) => id !== obs.myPlayerId).map((id) => [digit(id), share(p, (w) => (w & p.bitOf(id)) !== 0)]));
};
const read = (obs: PlayerObservation, bits: number): LoyalFlowItem[] => leaderReadItems(obs, bits, proposalReads50(obs), loyalFlowItems(obs, 2));
const of = (items: LoyalFlowItem[], term: string): LoyalFlowItem[] => items.filter((x) => x.term === term);
const seats = (ids: readonly string[] | undefined): string => (ids ?? []).map(digit).join('');

const D5T = '159, 380 2+, 378, 345, 159, ooo, 1569, 3457, 1589, 1589, 2380, ooox, 0>9 o, 1589, 2689 6-, 2378, 2478'.split(', ');
const D5 = [...D5T.slice(0, 15), '1359', '1569 4+'];
const V24A = '138 6+, 278, 150 3+, 490, 135, ooo, 1358 6+, 1570 3+, 1358 6+, 1359'.split(', ');
const V24D = '147, 268, 369, 457, 256, ooo, 1678, 2678, 2389, 1679, 1890, ooox, 0>7 o, 1267, 2467, 3670, 4670'.split(', ');

describe('leaderReads：開關', () => {
  it('預設 127、舊版 0；解析 0–255', () => {
    expect(DEFAULT_AGENT_TUNING.leaderReads).toBe(127);
    expect(LEGACY_AGENT_TUNING.leaderReads).toBe(0);
    expect(parseTuningFlag('leaderReads')).toEqual({ leaderReads: 127 });
    expect(parseTuningFlag('leaderReads=255')).toEqual({ leaderReads: 255 });
    expect(parseTuningFlag('leaderReads=0')).toEqual({ leaderReads: 0 });
    expect(() => parseTuningFlag('leaderReads=256')).toThrow();
  });
  it('機器人桌、真人桌、練習桌都開，都不讀位元 128（#406：讀內黑差在誰只留在練習房的 neiHeiRepeat98）；手動開 255，練習桌也不讀第二次', () => {
    const practice = { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) };
    const tables = [DEFAULT_AGENT_TUNING, tuningForOpponent('avgHuman'), practice];
    for (const t of tables) expect(bayesOptionsOf(t).loyalFlow?.leader).toBe(127);
    expect(tables.map((t) => bayesOptionsOf({ ...t, leaderReads: 255 }).loyalFlow?.leader)).toEqual([255, 255, 127]);
  });
  it('0 = 沒有這一層：選項裡沒有、清單和原本的一樣；派西不讀（接點在派西那邊）', () => {
    const cfg = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, leaderReads: 0 }).loyalFlow!;
    expect('leader' in cfg).toBe(false);
    const s2 = obsOf('324089', ['137', '249', '359', '479']);
    const on = bayesOptionsOf(DEFAULT_AGENT_TUNING).loyalFlow!;
    const pv = { ...s2, myRole: 'percival' } as PlayerObservation;
    expect(loyalFlowReadItems(pv, on)).toEqual(loyalFlowReadItems(pv, cfg));
  });
  it('派西挑隊看的公開忠臣視角也不讀；梅林的地基是忠臣流程，照讀', () => {
    const s = obsOf('678903', ['123', '246'], '9');
    const red = (myRole: 'percival' | 'merlin', leaderReads: number): number[] => {
      const v = publicLoyalView({ ...DEFAULT_AGENT_TUNING, leaderReads }, { ...s, myRole } as PlayerObservation, 1)!;
      return s.allPlayerIds.map((id) => v.red(id));
    };
    expect(red('percival', 255)).toEqual(red('percival', 0));
    expect(red('merlin', 255)).not.toEqual(red('merlin', 0));
  });
});

describe('位元 1：修正和延伸（〈接續與延伸〉〈延伸、修正、尊重〉）', () => {
  // 1 派 123、2 坐在上面卻自己派 245：換掉 1、3。
  const fix = (): PlayerObservation => obsOf('678903', ['123', '246'], '9');
  it('修正 = 「1、3 至少一個紅」一件事，而且是在 2 是好人的世界；多半是被換掉的隊員 3', () => {
    const it1 = read(fix(), LEADER_READS_CORRECT);
    const [all] = of(it1, 'correct');
    const [mate] = of(it1, 'correctMate');
    expect([seats(all.group), all.atLeast, seats(all.blue)]).toEqual(['13', 1, '2']);
    expect([seats(mate.group), seats(mate.blue)]).toEqual(['3', '2']);
    // 份量：只有 1 紅、只有 3 紅、兩個都紅（1、3 都紅不比只有 3 紅更符合）、2 是紅的。
    const bit: Record<string, number> = { P1: 1, P2: 2, P3: 4 };
    const worlds = [1, 4, 5, 0, 2 | 1];
    const [a, c, both, none, redLeader] = loyalFlowLogs(it1, worlds, (id) => bit[id] ?? 0, LOYAL_FLOW_VIEW_ONCE);
    expect(c).toBeGreaterThan(a);
    expect(a).toBeGreaterThan(none);
    expect(both).toBeCloseTo(c, 9);
    expect(redLeader).toBeCloseTo(none, 9);
  });
  it('後驗：3 變紅，1 不會跟著變得一樣紅', () => {
    const off = reds(fix(), 0);
    const on = reds(fix(), LEADER_READS_CORRECT);
    expect(on.get('3')! - off.get('3')!).toBeGreaterThan(0);
    expect(on.get('3')! - off.get('3')!).toBeGreaterThan(on.get('1')! - off.get('1')!);
  });
  it('延伸：1 派 123、2 派 234 → 認同的是 3，不是 1', () => {
    const items = read(obsOf('678903', ['123', '234'], '9'), LEADER_READS_CORRECT);
    expect(of(items, 'extendSeat').map((x) => digit(x.a))).toEqual(['3']);
    expect(of(items, 'extendSeat')[0].w).toBeLessThan(0);
    expect(items.some((x) => x.a === 'P1')).toBe(false);
  });
  it('換掉的是被任務點名的人（照著結果走），或換掉的是我：不讀成修正', () => {
    // 任務 123 兩張失敗；第 2 局 3 派 1234、4 不帶 1、2、3。
    expect(of(read(obsOf('123908', ['124', '234', '345', '456', '123', 'oxx', '1246', '3578', '4890'], '0'), LEADER_READS_CORRECT).filter((x) => x.round === 2), 'correct')).toEqual([]);
    // 我是 3：1 派 123、2 換掉 1 和我 → 只剩隊長 1，沒有別的隊員可以懷疑，不讀。
    expect(of(read(obsOf('178906', ['123', '246'], '3'), LEADER_READS_CORRECT), 'correct')).toEqual([]);
    // 我派的隊被換掉：我是 1。
    expect(read(obsOf('678903', ['123', '246'], '1'), LEADER_READS_CORRECT)).toEqual([]);
  });
  it('觀察者也被換掉：他懷疑的可能是觀察者，份量照人數打折，理由也講到觀察者', () => {
    // 6 派 6789、7 自己派 7012：換掉 6、8、9。我是 8 → 剩 6、9（三份裡的兩份）；9（兩份裡的一份）。
    const rec = ['123', '234', '345', '456', '135', 'ooo', '6789', '7120'];
    const w = (me: string, term: string): number => of(read(obsOf('678904', rec, me), LEADER_READS_CORRECT), term).filter((x) => x.act?.startsWith('2-2')).reduce((a, x) => a + x.w, 0);
    expect(w('5', 'correct')).toBeGreaterThan(0);
    expect(w('8', 'correct')).toBeCloseTo((w('5', 'correct') * 2) / 3, 9);
    expect(w('8', 'correctMate')).toBeCloseTo(w('5', 'correctMate') / 2, 9);
    const obs = obsOf('678904', rec, '8');
    const [x] = of(read(obs, LEADER_READS_CORRECT), 'correct').filter((y) => y.act?.startsWith('2-2'));
    expect(seats(x.group)).toBe('69');
    expect(flowItemZh(obs, x)?.text).toContain('他懷疑的也可能是 8家');
  });
  it('同一次換人對得上好幾位前面的隊長：合起來還是一份，不會因為隊長多就加倍', () => {
    // 4 坐過 1、2、3 的隊，每一隊都有 7，自己派 456 換掉 7。
    const rec = ['123', '234', '345', '456', '135', 'ooo'];
    const many = read(obsOf('123890', ['147', '247', '347', '456'], '9'), LEADER_READS_CORRECT);
    const one = read(obsOf('123890', ['147', '238', '389', '456'], '9'), LEADER_READS_CORRECT);
    const sum = (xs: LoyalFlowItem[], t: string): number => of(xs, t).filter((x) => x.act?.startsWith('1-4')).reduce((a, x) => a + x.w, 0);
    expect(of(many, 'correctMate')).toHaveLength(3);
    for (const t of ['correct', 'correctMate']) {
      expect(sum(one, t)).toBeGreaterThan(0);
      expect(sum(many, t)).toBeLessThanOrEqual(1 + 1e-9);
      expect(sum(many, t)).toBeLessThanOrEqual(sum(one, t) * 1.5);
    }
    // 任何局面、任何一條平分的讀法，一個動作加起來都不超過一份。
    for (const obs of [obsOf('123890', ['147', '247', '347', '456'], '9'), obsOf('670281', D5T), obsOf('389142', V24D), obsOf('678904', [...rec, '1234', '2567'], '9')]) {
      const tot = new Map<string, number>();
      for (const x of read(obs, 127)) if (['correct', 'correctMate', 'extendSeat', 'putIn', 'leftOut', 'solo'].includes(x.term)) tot.set(`${x.reading}`, (tot.get(`${x.reading}`) ?? 0) + Math.abs(x.w));
      expect(tot.size).toBeGreaterThan(0);
      for (const [k, t] of tot) expect(t, k).toBeLessThanOrEqual(1 + 1e-9);
    }
  });
  it('照派不是延伸：246 連派四次，沒有一次替 2、4、6 加分；前面兩支一模一樣的隊只算一支', () => {
    expect(of(read(obsOf('135780', ['246', '246', '246', '246'], '9'), LEADER_READS_CORRECT), 'extendSeat')).toEqual([]);
    const items = of(read(obsOf('135780', ['246', '246', '246', '245'], '9'), LEADER_READS_CORRECT), 'extendSeat');
    expect(items.reduce((a, x) => a + x.w, 0)).toBeCloseTo(-1, 9);
    expect(new Set(items.map((x) => x.a)).size).toBe(items.length);
  });
});

describe('位元 2：只有超出他本來會派的範圍才算（〈為什麼是這隊，不是那隊〉）', () => {
  it('被任務點名的人沒有被帶：照著結果走，不讀成他的懷疑', () => {
    const obs = obsOf('671230', ['134', '245', '356', '457', '569', 'oox', '1256', '2378'], '8');
    expect(of(read(obs, LEADER_READS_SURPRISE), 'leftOut').filter((x) => x.round === 2 && ['P5', 'P6', 'P9'].includes(x.a))).toEqual([]);
  });
  it('多帶的（他信）和少帶的（他懷疑）各自加起來 1 份：不會把沒帶的人全部讀成紅', () => {
    for (const rec of [D5T, D5, V24A, V24D]) {
      const obs = obsOf('670281', rec);
      proposalReads50(obs).forEach((r) => {
        const s = r ? surpriseOf(r, obs.allPlayerIds) : null;
        if (!s) return;
        for (const m of [s.put, s.left]) expect([...m.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      });
      for (const v of obs.voteHistory) {
        const act = `${v.round}-${v.attempt}:${v.leader}`;
        const mine = of(read(obs, LEADER_READS_SURPRISE), 'leftOut').filter((x) => x.act === act);
        expect(mine.reduce((a, x) => a + x.w, 0)).toBeLessThanOrEqual(1 + 1e-9);
        for (const x of mine) expect(v.team).not.toContain(x.a);
      }
    }
  });
  it('T7none：167／267／367 之後 4 派 489：4 是好人的話 1、2、3、6、7 裡紅的多；五個都紅不可能，4 自己也留著代價', () => {
    const none = obsOf('480213', ['167', '267', '367', '489']);
    const same = obsOf('480213', ['167', '267', '367', '467']);
    const count = (obs: PlayerObservation, four: boolean): number => {
      const p = post(obs, 127);
      const g = ['1', '2', '3', '6', '7'].map((c) => p.bitOf(P(c)));
      const ok = (w: number): boolean => ((w & p.bitOf('P4')) !== 0) === four;
      return p.worlds.reduce((a, w, i) => a + (ok(w) ? p.wts[i] * g.filter((b) => (w & b) !== 0).length : 0), 0) / share(p, ok);
    };
    // 4 是好人：比「照著派」的時候多；4 是紅的：三個紅分在八個人裡，這五個裡的少。
    expect(count(none, false)).toBeGreaterThan(count(same, false));
    expect(count(none, false)).toBeGreaterThan(count(none, true));
    expect(count(none, false)).toBeLessThan(4);
    const m = reds(none, 127);
    expect(m.get('4')!).toBeGreaterThan(m.get('8')!);
    expect(m.get('4')!).toBeGreaterThan(m.get('6')!);
  });
});

describe('位元 4：接力的一群人（〈忠臣〉270／230／234 → 2370）', () => {
  const st = (): PlayerObservation => obsOf('849571', ['148', '270', '230', '234'], '5');
  it('好幾位隊長各自帶到的人；照派不算、我自己的隊不算、我不列進去', () => {
    const g = relayGroups(st());
    expect(g).toHaveLength(1);
    // 2 帶 7、0；3 帶 2、0；4 帶 2、3：0、2 各兩次（3 只有 4 帶，2 自己帶自己不算）。
    expect(seats(g[0].members)).toBe('20');
    expect(seats(g[0].leaders)).toBe('1234');
    // 四位都派一模一樣的隊：只有第一位有自己的理由。
    expect(relayGroups(obsOf('135780', ['246', '246', '246', '246'], '9'))).toEqual([]);
    // 我是 3：230 是我自己派的，2、0 就只剩一位別人帶過。
    expect(relayGroups(obsOf('849516', ['148', '270', '230', '234'], '3'))).toEqual([]);
    // 大家去疊的人（還沒派過隊）不算接力：Spot 2 的 9。
    expect(of(read(obsOf('324089', ['137', '249', '359', '479']), LEADER_READS_RELAY), 'relay')).toEqual([]);
  });
  it('坐過同一隊、自己派卻把他換掉：抵掉一次，他就不在這群人裡（1-5：146／267／180／147 的 6）', () => {
    const w3 = ['146', '267', '180 3+', '147'];
    // 4 坐過 146，自己派 147：6 只剩一次。7 只有自己一個人，不成一群。
    expect(relayGroups(obsOf('309864', w3))).toEqual([]);
    // 換掉 6 的那位沒有坐過有 6 的隊：他只是沒帶，不算拿掉。
    expect(seats(relayGroups(obsOf('309864', ['146', '267', '367', '470']))[0]?.members)).toBe('67');
    // 坐的是觀察者（1）自己派的隊，也算坐過：1 派 289，2 坐過、自己派 267 → 8 抵掉一次；1 派 389 的話 2 沒坐過，8 照算。
    const mine = (first: string): string => seats(relayGroups(obsOf('309567', [first, '267', '378', '478'], '1'))[0]?.members);
    expect(mine('289')).toBe('');
    expect(mine('389')).toBe('78');
    for (const t of [tuningForOpponent('avgHuman'), { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) }]) {
      const built = buildScenario({ id: 'x', cls: 'x', title: '', source: '', roles: '309864', record: w3, ask: { kind: 'team' }, expect: [] } as unknown as ScenarioFixture);
      for (const seed of ['', 's1', 's2']) expect(answerScenario(built, t, seed).team).toEqual([1, 4, 5]);
    }
  });
  it('理由說的是真的：講到的每一位都有兩位以上別的隊長帶過；不說是最後那位隊長帶的（189／257／347／149：4 剛把 7 換掉）', () => {
    expect(of(read(obsOf('670283', ['189', '257', '347', '149']), LEADER_READS_RELAY), 'relay')).toEqual([]);
    let n = 0;
    for (const [roles, rec, me] of [['849571', ['148', '270', '230', '234'], '5'], ['389142', V24D, '5'], ['513486', V24A, '0'], ['309864', ['146', '267', '367', '470'], '5']] as [string, string[], string][]) {
      const obs = obsOf(roles, rec, me);
      for (const x of of(read(obs, LEADER_READS_RELAY), 'relay')) {
        const zh = flowItemZh(obs, x, -1)!;
        expect(flowTailZh(zh)).toBe(`——${zh.whole}`);
        const said = [...zh.text.matchAll(/(\d)家/g)].map((m) => P(m[1]));
        expect(said).toContain(x.a);
        for (const y of said) expect(new Set(obs.voteHistory.filter((q) => q.round === x.round && q.leader !== y && q.leader !== me && q.team.includes(y)).map((q) => q.leader)).size, x.why).toBeGreaterThan(1);
        n++;
      }
    }
    expect(n).toBeGreaterThan(3);
  });
  it('理由掛在真的帶了那個人的提議上：4 派 456、沒有帶 7，7 的理由不接在 456 後面', () => {
    const obs = obsOf('123890', ['167', '267', '367', '456'], '9');
    const items = of(read(obs, LEADER_READS_RELAY), 'relay');
    expect(items.map((x) => `${digit(x.a)} ${x.tells}`)).toEqual(['6 1-1,1-2,1-4', '7 1-1,1-2']); // 1-3 讀成疊，不是自己的理由
    // 份量還是一件事，掛在同一次提議。
    expect(new Set(items.map((x) => x.act))).toEqual(new Set(['1-4:P4']));
    const opts = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, leaderReads: LEADER_READS_RELAY });
    const zero = Object.fromEntries(Object.keys(LOYAL_FLOW_VIEW_ONCE).map((t) => [t, 0]));
    const only = { ...opts, evidenceOnce: 0, loyalFlow: { ...opts.loyalFlow!, strengths: { ...zero, relay: 1 } } } as typeof opts;
    const said = (i: number, c: string): boolean => /各自帶過/.test(flowReadFor(obs, only, obs.voteHistory[i], undefined, P(c), false, () => 0)?.text ?? '');
    expect([0, 1, 2, 3].map((i) => said(i, '7'))).toEqual([true, true, false, false]);
    expect([0, 1, 2, 3].map((i) => said(i, '6'))).toEqual([true, true, false, true]);
  });
  it('這群人變乾淨', () => {
    const off = reds(st(), 0);
    const on = reds(st(), LEADER_READS_RELAY);
    expect(on.get('2')! + on.get('0')!).toBeLessThan(off.get('2')! + off.get('0')!);
  });
  it('V24a、V24d：接力的核心比核心外面的人乾淨', () => {
    const a = reds(obsOf('513486', V24A, '0'), 127);
    for (const c of '135') for (const o of '246789') expect(a.get(c)!, `V24a ${c} < ${o}`).toBeLessThan(a.get(o)!);
    const d = reds(obsOf('389142', V24D), 127);
    for (const c of '6') for (const o of '1347890') expect(d.get(c)!, `V24d ${c} < ${o}`).toBeLessThan(d.get(o)!);
  });
});

describe('位元 8：照角色（〈區間派票法〉邏輯互斥、奧伯倫）', () => {
  it('相認的紅只有三個：兩支不重疊的隊都讀成帶隊友時，四個都紅的世界只留一份', () => {
    const mk = (a: string, b: string, k: number): LoyalFlowItem => ({ term: 'copy', a, b, mode: 'red', w: 1, act: `1-${k}:${a}`, round: 1, why: `1-${k} ${a} 抄 ${b}` });
    const items = leaderReadAdjust([mk('P1', 'P3', 1), mk('P2', 'P4', 2)], LEADER_READS_ROLES, LOYAL_FLOW_VIEW_ONCE);
    const bit = (id: string): number => 1 << (Number(id.slice(1)) - 1);
    const [four, one, zero] = loyalFlowLogs(items, [0b1111, 0b0101, 0], bit, LOYAL_FLOW_VIEW_ONCE);
    expect(four).toBeCloseTo(one, 9);
    expect(one).toBeGreaterThan(zero);
    // 兩隊有同一個人：沒有這個限制。
    expect(of(leaderReadAdjust([mk('P1', 'P3', 1), mk('P2', 'P3', 2)], LEADER_READS_ROLES, LOYAL_FLOW_VIEW_ONCE), 'twoMates')).toEqual([]);
  });
  it('正式路徑（一個動作只算一次、和原本的後驗合起來縮）：四個都紅的世界剩的剛好是比較重的那一份，不會扣過頭', () => {
    // 照縮完的份量扣：有兩份、只有其中一份、都沒有，三種各算一次正式的後驗。
    let seen = 0;
    for (const rec of [['139', '257', '329', '419'], ['185', '238', '380', '496'], ['123', '297', '380', '495'], ['130', '289', '348', '429'], ['150', '260', '381', '450']]) {
      const obs = obsOf('670281', rec, rec[0].includes('5') ? '9' : '5');
      const cfg = bayesOptionsOf(DEFAULT_AGENT_TUNING).loyalFlow!;
      const opts = bayesOptionsOf(DEFAULT_AGENT_TUNING);
      const items = loyalFlowReadItems(obs, cfg);
      const two = items.filter((x) => x.rivals);
      if (two.length !== 1) continue;
      seen++;
      const base = bayesWorlds(obs, { ...opts, loyalFlow: undefined });
      const acts = baseActValues(obs, opts);
      const four = two[0].group!.reduce((m, id) => m | base.bitOf(id), 0);
      const at = (xs: LoyalFlowItem[]): number => loyalFlowLogs(xs, base.worlds, base.bitOf, LOYAL_FLOW_VIEW_ONCE, { dedupe: true, baseOf: (a) => (acts.get(a) ? baseActLive(acts.get(a)!, base.wts) : null), wts: base.wts })![base.worlds.indexOf(four)];
      const [p, q] = two[0].rivals!;
      const plain = items.filter((x) => !x.rivals);
      const [none, onlyP, onlyQ] = [plain.filter((x) => !p.includes(x) && !q.includes(x)), plain.filter((x) => !q.includes(x)), plain.filter((x) => !p.includes(x))].map(at);
      expect(at(items), rec.join(' ')).toBeCloseTo(Math.min(at(plain), Math.max(onlyP, onlyQ)), 9);
      expect(at(items), rec.join(' ')).toBeGreaterThanOrEqual(Math.min(none, at(plain)) - 1e-9);
    }
    expect(seen).toBeGreaterThan(0);
  });
  it('疊、帶對面空下的隊友要認識隊友：乘 3/4；連坐和不認的那位照舊（Spot 2 的排序）', () => {
    const base = loyalFlowItems(obsOf('324089', ['137', '249', '359', '479']), 2);
    const adj = leaderReadAdjust(base, LEADER_READS_ROLES, LOYAL_FLOW_VIEW_ONCE);
    base.forEach((x, i) => expect(adj[i].w).toBeCloseTo(x.w * (['stack', 'contra', 'contraPick'].includes(x.term) ? 0.75 : 1), 12));
    expect(leaderReadAdjust(base, 127 & ~LEADER_READS_ROLES, LOYAL_FLOW_VIEW_ONCE)).toEqual(base);
  });
});

describe('位元 16：只拿掉核心一個人（〈從最小的幅度開始〉）', () => {
  it('兩位隊長照派 1267，下一位只換掉 1 → 1 偏紅；拿掉兩個人不算；被任務點名的不算', () => {
    const rec = ['134', '256', '378', '490', '267', 'ooo', '1267', '1267', '2678'];
    const [x] = of(read(obsOf('134590', rec, '9'), LEADER_READS_SMALL_FIX), 'smallFix');
    expect([digit(x.a), digit(x.b!)]).toEqual(['1', '8']);
    const off = reds(obsOf('134590', rec, '9'), 0);
    const on = reds(obsOf('134590', rec, '9'), LEADER_READS_SMALL_FIX);
    expect(on.get('1')!).toBeGreaterThan(off.get('1')!);
    expect(of(read(obsOf('134590', [...rec.slice(0, 8), '3568'], '9'), LEADER_READS_SMALL_FIX), 'smallFix')).toEqual([]);
    // 失敗過的 1：不帶他是照著結果走。
    expect(of(read(obsOf('145098', ['134', '256', '378', '490', '167', 'oox', '1267', '1267', '2678'], '3'), LEADER_READS_SMALL_FIX), 'smallFix')).toEqual([]);
  });
  it('任務結果大於這一條：D5t 的 2378、2478 離開核心，1、9（兩局都沒出事）還是最乾淨的兩個', () => {
    for (const rec of [D5T, D5]) {
      const m = reds(obsOf('670281', rec), 127);
      const order = [...m.entries()].sort((x, y) => x[1] - y[1]).map(([c]) => c);
      expect(order.slice(0, 3)).toEqual(expect.arrayContaining(['1', '9']));
    }
  });
  it('離開核心：核心自己有結果撐著時，離開的隊長比支持的時候可疑（D5t 的 4 和 D5 的 3）', () => {
    const t = reds(obsOf('670281', D5T), 127);
    const s = reds(obsOf('670281', D5), 127);
    expect(t.get('3')!).toBeGreaterThan(s.get('3')!);
  });
});

describe('位元 32：強制局的內容、獨自帶上來的人', () => {
  it('第 1、2 局的強制局也讀；前面沒有人帶過的人和隊長同一邊', () => {
    const obs = obsOf('134890', ['123', '234', '134', '124', '567', 'ooo'], '9');
    const solo = of(read(obs, LEADER_READS_FORCED), 'solo');
    expect(solo.map((x) => `${digit(x.a)}${digit(x.b!)}`).sort()).toEqual(['65', '75']);
    expect(solo.reduce((a, x) => a + x.w, 0)).toBeCloseTo(-0.5, 9); // 出過任務的局減半
    expect(of(read(obs, 127 & ~LEADER_READS_FORCED), 'putIn').filter((x) => x.act?.startsWith('1-5:'))).toEqual([]);
  });
  it('理由只說這一局：0 在第 1 局被帶過，第 2 局第 3 次才又被帶上來 → 「這一局前面沒有人帶過」', () => {
    let earlier = 0;
    for (const [roles, rec, me] of [['134890', ['120', '234', '134', '124', '567', 'ooo', '1567', '2567', '3560'], '9'], ['134890', ['123', '234', '134', '124', '567', 'ooo'], '9'], ['670281', D5T, '5'], ['389142', V24D, '5']] as [string, string[], string][]) {
      const obs = obsOf(roles, rec, me);
      for (const x of of(read(obs, LEADER_READS_FORCED), 'solo')) {
        const at = obs.voteHistory.findIndex((v) => x.act === `${v.round}-${v.attempt}:${v.leader}`);
        const before = obs.voteHistory.slice(0, at).filter((v) => v.team.includes(x.a));
        expect(before.filter((v) => v.round === x.round), x.why).toEqual([]);
        expect(flowItemZh(obs, x, -1)?.text).toContain('（這一局前面沒有人帶過）');
        if (before.length > 0) earlier++;
      }
    }
    expect(earlier).toBeGreaterThan(0);
  });
  it('強制局隊長同一局外白過 246，自己派 135 一個都不帶：前後不一致', () => {
    const [x] = of(read(obsOf('246890', ['178', '246 5+', '378', '480', '135', 'ooo'], '9'), LEADER_READS_FORCED), 'selfContra');
    expect(digit(x.a)).toBe('5');
    expect(of(read(obsOf('246890', ['178', '246 5+', '378', '480', '235', 'ooo'], '9'), LEADER_READS_FORCED), 'selfContra')).toEqual([]);
  });
});

describe('位元 64：外灑和沿用核心照牌譜校準', () => {
  it('外灑只有洗掉我的尾派才算足份；輪得到我、但我不是尾家時算一半', () => {
    const w = (me: string, offTailOnly: boolean): number => of(loyalFlowItems(obsOf('134867', ['123', '678'], me), 2, undefined, LOYAL_FLOW_VIEW_ONCE, { offTailOnly }), 'leaderOff')[0].w;
    // 1-2 是 2 家派的：這一局的尾家是 5。
    expect(w('5', true)).toBeCloseTo(w('5', false), 12);
    expect(w('4', true)).toBeCloseTo(w('4', false) / 2, 12);
    // 這一局輪不到 0：本來就是一半。
    expect(w('0', true)).toBeCloseTo(w('0', false), 12);
  });
  it('整組沿用成功的隊：不加疑（只扣掉原本多算的）', () => {
    const rec = ['134', '256', '378', '490', '267', 'ooo', '2678'];
    const [x] = of(read(obsOf('134590', rec, '9'), LEADER_READS_CALIBRATE), 'keepCore');
    expect([digit(x.a), x.w]).toEqual(['6', -1]);
    // 那一組後來整組坐上失敗的任務：不再幫照派的人說話（#RNJ9B5DRC：第一車的壞人不能靠大家照派一直藏著）。
    expect(of(read(obsOf('134590', [...rec, '2673', '2674', '2675', '2671', 'ooox'], '9'), LEADER_READS_CALIBRATE), 'keepCore')).toEqual([]);
  });
});

describe('位元 128：贊成過的隊和內黑的隊差在誰（站長 12/03「讀內黑在說什麼」）', () => {
  const PG = ['678 1+', '267', '389', '469', '568', 'oox', '1679 1-', '1379 1-'];
  const diff = (rec: string[], me = '8'): LoyalFlowItem[] => of(read(obsOf('952476', rec, me), LEADER_READS_VOTE_DIFF), 'voteDiff').filter((x) => x.mode === 'atLeast');
  it('1 贊成 678、內黑 1679 → 懷疑 9；再內黑 1379 → 3、9 至少一個；都只在 1 是好人的世界', () => {
    expect(diff(PG).map((x) => [seats(x.group), seats(x.blue)])).toEqual([['9', '1'], ['39', '1']]);
    expect(diff(PG.map((x) => x.replace(' 1-', '')))).toEqual([]);
    // 差的那個人就是我、或是被結果點名的人：不讀。
    expect(diff(PG, '9').map((x) => seats(x.group))).toEqual(['3']);
    expect(diff(['789 1+', '267', '389', '469', '568', 'oox', '1679 1-'], '0')).toEqual([]);
  });
  it('9 變紅，1 自己不會因為這一條再變藍一次；附近的紀錄也一樣（不是只有這一題）', () => {
    for (const [i, t] of [[0, '678 1+'], [2, '349'], [3, '459'], [3, '460'], [1, '257']] as [number, string][]) {
      const obs = obsOf('952476', PG.map((x, k) => (k === i ? t : x)), '8');
      const off = reds(obs, 127);
      const on = reds(obs, 255);
      expect(on.get('9')! - off.get('9')!, t).toBeGreaterThan(0.02);
      expect(on.get('1')!, t).toBeGreaterThan(off.get('1')! - 0.005);
    }
  });
  it('第 3 局起的內黑多半在比「這隊還是留給後面的隊長」，不讀', () => {
    // 3 贊成過 1379、在 1239 上內黑：差在 2。
    const rec = ['678', '267', '389', '469', '568', 'oox', '1679', '1379', '2456', '3570', '5678', 'ooox', '0>5 x', '1239 3-'];
    expect(neiHeiDiffs98(obsOf('952476', rec, '0').voteHistory, 'P10').map((d) => [d.record.round, seats(d.suspects)])).toEqual([[3, '2']]);
    expect(diff(rec, '0')).toEqual([]);
  });
});

describe('一次提議只算一次、座位改名數字跟著改名、我自己的隊不讀', () => {
  const RECS: [string, string[], string][] = [['670281', D5T, '5'], ['513486', V24A, '0'], ['389142', V24D, '5'], ['480213', ['167', '267', '367', '489'], '5'], ['952476', ['678 1+', '267', '389', '469', '568', 'oox', '1679 1-', '1379 1-'], '8']];
  it('同一次提議疊了新讀法，那個動作的份量不超過原本或新讀法最強的一條', () => {
    for (const [roles, rec, me] of RECS) {
      const obs = obsOf(roles, rec, me);
      const cfg = bayesOptionsOf(DEFAULT_AGENT_TUNING).loyalFlow!;
      const items = loyalFlowReadItems(obs, cfg);
      const p = post(obs, 127);
      for (const act of new Set(items.map((x) => x.act))) {
        if (!act) continue;
        const mine = items.filter((x) => x.act === act);
        const span = (xs: LoyalFlowItem[], dedupe: boolean): number => { const l = loyalFlowLogs(xs, p.worlds, p.bitOf, LOYAL_FLOW_VIEW_ONCE, { dedupe }) ?? [0]; return Math.max(...l) - Math.min(...l); };
        const one = [...new Set(mine.map((x) => x.reading ?? x))].map((r) => span(mine.filter((x) => (x.reading ?? x) === r), false));
        expect(span(mine, true), act).toBeLessThanOrEqual(Math.max(...one) + 1e-9);
      }
      expect(items.some((x) => x.act?.endsWith(`:${obs.myPlayerId}`))).toBe(false);
    }
  });
  it('玩家代號換掉（座位順序不變），每一個數字都一樣', () => {
    for (const [roles, rec, me] of RECS) {
      const obs = obsOf(roles, rec, me);
      const ren = (id: string): string => `Z${(Number(id.slice(1)) * 7) % 11}q`;
      const other = JSON.parse(JSON.stringify(obs).replace(/"P(10|[1-9])"/g, (_, n: string) => `"${ren(`P${n}`)}"`)) as PlayerObservation;
      const a = read(obs, 255);
      const b = read(other, 255);
      expect(b.map((x) => [x.term, x.a, x.b, x.group, x.w, x.act])).toEqual(a.map((x) => [x.term, ren(x.a), x.b === undefined ? undefined : ren(x.b), x.group?.map(ren), x.w, x.act?.replace(/:(P\d+)$/, (_, id: string) => `:${ren(id)}`)]));
    }
  });
});

describe('和 `evidenceOnce` 同一把尺：一次派隊只算一次', () => {
  const D6 = ['134', '245', '356', '467', '159', 'ooo', '6789', '7890', '8901', '1590 23+', 'ooox', '0>4 o', '0234', '1540'];
  const once = (obs: PlayerObservation, bits: number): LoyalFlowItem[] => leaderReadItems(obs, 255, proposalReads50(obs), loyalFlowItems(obs, 2), bits);
  it('同一個核心第 k 次提議：讀法跟著只算 1／√k 份（6789 → 7890；8901 只和 7890 同核心）', () => {
    const obs = obsOf('078695', D6, '2');
    const sum = (bits: number, act: string): number => of(once(obs, bits), 'leftOut').filter((x) => x.act?.startsWith(act)).reduce((a, x) => a + x.w, 0);
    for (const [act, k] of [['2-1', 1], ['2-2', 2], ['2-3', 2]] as const) {
      expect(sum(0, act)).toBeGreaterThan(0);
      expect(sum(EVIDENCE.copies, act), act).toBeCloseTo(sum(0, act) / Math.sqrt(k), 9);
    }
  });
  it('任務失敗後第一次派隊已經讀成鐵咬（1590 → 1540 = 咬 9）：不再讀成「信 4、0」', () => {
    const obs = obsOf('078695', D6, '2');
    const mine = (bits: number): string[] => once(obs, bits).filter((x) => x.act === '3-2:P1').map((x) => x.term);
    expect(mine(0)).toContain('putIn');
    expect(mine(EVIDENCE.bites)).toEqual([]);
    // 正式設定走的就是這一條；其他人的派隊照讀。
    const items = loyalFlowReadItems(obs, bayesOptionsOf(DEFAULT_AGENT_TUNING).loyalFlow!, DEFAULT_AGENT_TUNING.evidenceOnce);
    expect(items.some((x) => x.act === '3-2:P1' && x.term === 'putIn')).toBe(false);
    expect(items.some((x) => x.act === '3-1:P10' && x.term === 'putIn')).toBe(true);
  });
});

describe('給人看的理由（#596）', () => {
  it('內黑的差別：兩個人以上只說至少一個；觀察者也是差的人時，理由講到觀察者', () => {
    const PG = ['678 1+', '267', '389', '469', '568', 'oox', '1679 1-', '1379 1-'];
    const say = (me: string): string[] => { const o = obsOf('952476', PG, me); return of(read(o, LEADER_READS_VOTE_DIFF), 'voteDiff').filter((x) => x.mode === 'atLeast').map((x) => flowItemZh(o, x)!.text.split('他是好人的話，')[1]); };
    expect(say('8')).toEqual(['他懷疑的是 9家', '3家、9家 裡面至少有一個他懷疑的人']);
    expect(say('9')).toEqual(['他懷疑的可能是 3家（9家 也是差的人，他懷疑的也可能是 9家）']);
  });
  const obs = obsOf('678903', ['123', '246'], '9');
  it('修正：多半至少有一個壞人，不說一定、也不說每一個都是；要它相信那位隊長才拿來說', () => {
    const [x] = of(read(obs, LEADER_READS_CORRECT), 'correct');
    expect(flowItemZh(obs, x)?.text).toBe('坐過 1家 的隊，自己派卻換掉 1家、3家：他是好人的話，這裡面多半至少有一個壞人');
    expect(explainsSeat(x, 'P3', true, 1, () => -1)).toBe(true);
    expect(explainsSeat(x, 'P3', true, 1, () => 1)).toBe(false);
    expect(explainsSeat(x, 'P2', true, 1, () => -1)).toBe(false);
  });
  it('每一條讀法都換得成白話，沒有代號、數字份量，也不說「我」', () => {
    for (const [roles, rec, me] of [['670281', D5T, '5'], ['513486', V24A, '0'], ['389142', V24D, '5'], ['849571', ['148', '270', '230', '234'], '5'], ['134890', ['123', '234', '134', '124', '567', 'ooo'], '9'], ['952476', ['678 1+', '267', '389', '469', '568', 'oox', '1679 1-', '1379 1-'], '8']] as [string, string[], string][]) {
      const o = obsOf(roles, rec, me);
      for (const x of read(o, 255)) {
        const t = flowItemZh(o, x, Math.sign(x.w))?.text;
        expect(t, x.why).toBeTruthy();
        expect(t).not.toMatch(/[A-Za-z]|我|%|機率|機會|\d\.\d/);
      }
    }
  });
});
