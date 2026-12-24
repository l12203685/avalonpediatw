/**
 * 資訊流的讀法寫成白話（`explainFlow.ts`，#596 第 3 點）：診斷用的說明（座位代號、權重）換成給人看的句子，換不乾淨的不寫。
 * 觀察是編的（座位 P1–P10）。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from './AgentTuning';
import { bayesOptionsOf } from './belief/BayesBelief';
import { leanIn, leanOf } from './explain';
import { BayesEvidence } from './explainEvidence';
import { ironTeamBreach } from './IronGate';
import { buildScenario, observationOf } from './scenarios/scenarioSuite';
import { explainsSeat, flowItemZh, flowReadFor, flowTailZh } from './explainFlow';
import { LOYAL_FLOW_VIEW, type LoyalFlowItem } from './belief/loyalFlowView';
import type { PlayerObservation, VoteRecord } from './types';

const IDS = Array.from({ length: 10 }, (_, i) => `P${i + 1}`);
const obs = { myPlayerId: 'P5', allPlayerIds: IDS } as unknown as PlayerObservation;
const item = (over: Partial<LoyalFlowItem> & Pick<LoyalFlowItem, 'term' | 'why'>): LoyalFlowItem => ({ a: 'P3', mode: 'red', w: 0.5, round: 1, ...over } as LoyalFlowItem);
const text = (over: Partial<LoyalFlowItem> & Pick<LoyalFlowItem, 'term' | 'why'>, k = 1): string | null => {
  const r = flowItemZh(obs, item(over), k);
  return r ? `${r.actor}｜${r.text}` : null;
};
/** 白話裡不該有的：代號、小數、權重、百分比。 */
const INTERNAL = /P\d|[A-Za-z]{2,}|\d\.\d|權重|%/;

describe('flowItemZh：資訊流的一項讀法 → 白話', () => {
  it('座位代號換成「N家」（P10 = 0家）、拿掉權重、「我」寫成「它」', () => {
    expect(text({ term: 'recip', why: '2-1 P3 不認 P1、抄 P5,P6（權重 0.83）' })).toBe('3家｜不認 1家、抄 5、6家');
    expect(text({ term: 'leaderOff', a: 'P4', why: '1-4 P4 外灑、不帶我（這一局後面還輪得到我派：洗掉我的尾派）（權重 0.40）' }))
      .toBe('4家｜外灑、不帶它（這一局後面還輪得到它派：洗掉它的尾派）');
    expect(text({ term: 'hostile', a: 'P10', why: '1-2 P10 外白沒有我的隊（權重 0.30）' })).toBe('0家｜外白沒有它的隊');
    expect(text({ term: 'stack', a: 'P6', why: '2-2 P6 疊 P3（P1,P2 都選過）（權重 0.60）' })).toBe('6家｜疊 3家（1、2家 都選過）');
    expect(text({ term: 'stack', a: 'P6', why: '2-2 P6 疊 P3（P1,P2 都選過）、P4（P1,P2 都選過）、P5（P1,P2 都選過）（權重 0.60）' })).toBe('6家｜疊 3、4、5家（1、2家 都選過）');
    expect(text({ term: 'suddenWhite', a: 'P9', why: '1-4 P9 之前沒開過外白，P4 外灑洗我時突然跟著外白（權重 0.50）' })).toBe('9家｜之前沒開過外白，4家 外灑洗它時突然跟著外白');
  });

  it('推論寫成句子：「紅 → X 偏藍」「→ 一紅一藍」', () => {
    expect(text({ term: 'recipVictim', b: 'P1', mode: 'redBlue', why: '2-1 P3 紅 → P1 偏藍' })).toBe('3家｜如果是紅方，1家 比較像好人');
    expect(text({ term: 'contraPick', a: 'P7', b: 'P2', why: '2-3 P7 紅 → P2 也紅' })).toBe('7家｜如果是紅方，2家 也是紅方');
    expect(text({ term: 'whiteRegion', a: 'P9', b: 'P1', mode: 'xor', why: '1-4 P9 外白 = 同意 P4 的區間 → P1 和 P9 一紅一藍（1/2）' }))
      .toBe('9家｜外白，等於同意 4家 的區間，所以 1家 和 9家 一紅一藍');
  });

  it('只講兩個人關係的讀法：補上結論（打對立或同一邊，已經寫了就不重複）和它怎麼看另一位，才接得到這一家', () => {
    const say = (over: Parameters<typeof text>[0], k: number, id: string, lean: number): string | undefined => flowItemZh(obs, item(over), k, { id, lean })?.text;
    expect(say({ term: 'snub', a: 'P4', b: 'P6', mode: 'xor', why: '2-2 P6 整隊不認 P4（權重 0.50）' }, 1, 'P4', -1)).toBe('整隊不認 4家（兩人打對立，而它比較相信 4家）');
    expect(say({ term: 'keep', a: 'P4', b: 'P6', mode: 'xor', w: -0.5, why: '2-2 P6 帶回 P4 的人（權重 0.50）' }, -1, 'P4', 1)).toBe('帶回 4家 的人（兩人比較像同一邊，而它懷疑 4家）');
    expect(say({ term: 'contra', a: 'P4', b: 'P7', mode: 'xor', why: '2-3 P7 帶 P4 單獨空下的 P2（打對立；權重 0.40）' }, 1, 'P4', -1)).toBe('帶 4家 單獨空下的 2家（打對立，而它比較相信 4家）');
    expect(say({ term: 'whiteRegion', a: 'P9', b: 'P1', mode: 'xor', why: '1-4 P9 外白 = 同意 P4 的區間 → P1 和 P9 一紅一藍（1/2）' }, 1, 'P1', 1))
      .toBe('外白，等於同意 4家 的區間，所以 1家 和 9家 一紅一藍（它懷疑 1家）');
  });

  it('不寫的：隊長合理度的數字、和那件事重複的「衝失敗的隊」、換不乾淨的說明', () => {
    expect(text({ term: 'rat', why: '1-1 P3 d=0.52' })).toBeNull();
    expect(text({ term: 'pushedFail', why: '1-1 P3 衝失敗的隊（權重 0.40）' })).toBeNull();
    expect(text({ term: 'recip', why: '2-1 P3 不認 P1（score 0.83）' })).toBeNull();
    expect(text({ term: 'recip', why: '2-1 P3 不認 P1（B 世界）' })).toBeNull();

    expect(text({ term: 'recip', why: '沒有照格式寫的說明' })).toBeNull();
    expect(text({ term: 'recip', why: '2-1 P77 不認 P1' })).toBeNull();
  });

  it('拇指世界的一致性讀法本來就是整句（plain）：照用；帶代號的不用', () => {
    const whole = flowItemZh(obs, item({ term: 'recip', why: '2-2 P3 是梅林的世界：……', plain: '3家是梅林的世界裡，3家回去帶派錯了 6家的 1家' }));
    expect(whole?.whole).toBe('3家是梅林的世界裡，3家回去帶派錯了 6家的 1家');
    expect(flowItemZh(obs, item({ term: 'recip', why: '2-2 P3 是梅林的世界：……', plain: 'P3 是梅林' }))).toBeNull();
  });

  it('每一種寫出來的白話都沒有代號、小數、權重', () => {
    const whys: [LoyalFlowItem['term'], string][] = [
      ['recip', '2-1 P3 不認 P1、抄 P5,P6（權重 0.83）'], ['whiteRecip', '2-1 P3 坐過 P1 的隊、卻白反對 P1 的那一邊（權重 0.83）'],
      ['hostileOther', '1-3 P3 的白對 P10 有敵意（1/2）'], ['quick', '2-1 P3 馬上選 P7,P8（權重 0.50）'], ['tailGrab', '1-4 P3 外白，這隊過了他就是下一局的尾派（權重 0.50）'],
      ['extendLeader', '2-2 P3 帶我、延伸 P5,P6'], ['extendReject', '2-2 P3 延伸 P5,P6、不信 P4 的隊 → P8 偏紅（B 藍時）'], ['oppose', '2-2 P3 反對 P1（權重 0.30）'],
    ];
    for (const [term, why] of whys) {
      const r = flowItemZh(obs, item({ term, why }));
      expect(r, why).not.toBeNull();
      expect(`${r!.actor}${r!.text}`).not.toMatch(INTERNAL);
      expect(r!.text).not.toContain('我');
    }
  });
});

describe('explainsSeat：牽涉到兩個人的讀法要看另一位的立場', () => {
  const lean = (seats: Record<string, number>) => (id: string): number => seats[id] ?? 0;
  const pair = (over: Partial<LoyalFlowItem> & Pick<LoyalFlowItem, 'term'>): LoyalFlowItem => item({ why: '', ...over });

  it('打對立：對方它比較相信，這一位才更可疑；對方它懷疑，這一位才更放心；看不出對方時兩邊都不說。同一邊反過來', () => {
    const x = pair({ term: 'snub', a: 'P4', b: 'P6', mode: 'xor' });
    for (const id of ['P4', 'P6']) {
      const mate = id === 'P4' ? 'P6' : 'P4';
      for (const [stand, k, up, down] of [[-1, 1, true, false], [1, 1, false, true], [0, 1, false, false], [-1, -1, false, true], [1, -1, true, false]] as const) {
        expect(explainsSeat(x, id, true, k, lean({ [mate]: stand })), `${id} ${stand} ${k} 可疑`).toBe(up);
        expect(explainsSeat(x, id, false, k, lean({ [mate]: stand })), `${id} ${stand} ${k} 放心`).toBe(down);
      }
    }
  });

  it('「A 如果是紅方，B 比較像好人」只在它懷疑 A 時拿來說 B 放心；「B 也是紅方」同理', () => {
    const victim = pair({ term: 'recipVictim', a: 'P3', b: 'P1', mode: 'redBlue' });
    expect(explainsSeat(victim, 'P1', false, 1, lean({ P3: 1 }))).toBe(true);
    expect(explainsSeat(victim, 'P1', false, 1, lean({ P3: -1 }))).toBe(false);
    expect(explainsSeat(victim, 'P3', true, 1, lean({ P1: -1 }))).toBe(false);
    const both = pair({ term: 'contraPick', a: 'P7', b: 'P2' });
    expect(explainsSeat(both, 'P2', true, 1, lean({ P7: 1 }))).toBe(true);
    expect(explainsSeat(both, 'P2', true, 1, lean({ P7: 0 }))).toBe(false);
  });

  it('只講一個人的讀法不看別人；方向相反的一律不收', () => {
    const x = pair({ term: 'leaderOff', a: 'P4' });
    expect(explainsSeat(x, 'P4', true, 1, lean({}))).toBe(true);
    expect(explainsSeat(x, 'P4', false, 1, lean({}))).toBe(false);
  });
});

describe('flowReadFor：一個動作的讀法（整份紀錄算出來的）', () => {
  // 1-1 1家 派 138、1-2 2家 派 290、1-3 3家 派 238（都是正常票、都被否決）；它是 4家 忠臣，輪到它派。
  const vote = (attempt: number, leader: string, team: readonly string[]): VoteRecord => ({
    round: 1, attempt, leader, team: [...team], approved: false, votes: Object.fromEntries(IDS.map((id) => [id, team.includes(id)])),
  } as VoteRecord);
  const voteHistory = [vote(1, 'P1', ['P1', 'P3', 'P8']), vote(2, 'P2', ['P2', 'P9', 'P10']), vote(3, 'P3', ['P2', 'P3', 'P8'])];
  const o = {
    myPlayerId: 'P4', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS, knownEvils: [], currentRound: 1, currentLeader: 'P4', failCount: 3,
    questResults: [], questHistory: [], lakeHistory: [], proposedTeam: [], gamePhase: 'team_select', voteHistory,
  } as unknown as PlayerObservation;
  const opts = bayesOptionsOf(DEFAULT_AGENT_TUNING);
  const suspects = (): number => 1;

  it('「3家 如果是紅方，1家 比較像好人」：先說 3家 做了什麼，看得出兩個人的關係', () => {
    expect(flowReadFor(o, opts, voteHistory[2], undefined, 'P3', true, suspects)?.text).toBe('不認 1家、抄 2家');
    expect(flowTailZh(flowReadFor(o, opts, voteHistory[2], undefined, 'P1', false, suspects), '1家')).toBe('——3家 不認 1家；它懷疑 3家，所以 1家 比較像好人');
  });

  it('一隊帶了兩個別人單獨空下的人：只在說的是同一位時補上「帶 1家 單獨空下的 2家」', () => {
    // 1家 派 135（單獨空下 2、4家）；6家 派 246，兩位都帶、不帶 1家。
    const vh = [vote(1, 'P1', ['P1', 'P3', 'P5']), vote(2, 'P6', ['P2', 'P4', 'P6'])];
    const g = { ...o, myPlayerId: 'P8', currentLeader: 'P8', failCount: 2, voteHistory: vh } as unknown as PlayerObservation;
    // 只看這一對讀法（空下的人、和空下他的那位打對立）：其他的強度歸零。
    const zero = Object.fromEntries(Object.keys(LOYAL_FLOW_VIEW).map((t) => [t, 0]));
    const only = { ...opts, loyalFlow: { ...opts.loyalFlow!, strengths: { ...zero, contra: 1, contraPick: 1 } } } as typeof opts;
    const said = (id: string): string => flowTailZh(flowReadFor(g, only, vh[1], undefined, id, true, suspects), '1家');
    expect(said('P2')).toBe('——6家 帶 1家 單獨空下的 2家；它懷疑 6家，所以 2家 也比較可疑');
    expect(said('P4')).toBe('——6家 如果是紅方，4家 也是紅方');
  });

  it('隊長自己那一張票沒有讀法：不拿他的派法來解釋他的票', () => {
    expect(flowReadFor(o, opts, voteHistory[2], 'P3', 'P3', true, suspects)).toBeNull();
  });
});

describe('leanIn：鐵邏輯說一定是紅的人，理由不拿他當好人來推', () => {
  it('578 兩張失敗之後 0家 派 5890（一定有紅）：閘門不准帶 0家，理由也不說「0家 是好人的話，他懷疑（相信）誰」', () => {
    const o = observationOf(buildScenario({ id: 'x', cls: 'x', title: '', source: '', roles: '571234', record: '160 279 130 149 578 oxx 3670 5670 1489 1290 5890 ooox'.split(' '), ask: { kind: 'team' }, expect: [] }));
    const four = { ...o, seatTeam: 'good', myTeam: 'good', myRole: 'loyal', knownEvils: [], knownWizards: undefined, myPlayerId: 'P4' } as PlayerObservation;
    expect(ironTeamBreach(four, ['P4', 'P1', 'P10'])).toContain('R-RED');
    // 預設的後驗已經讀了同一個鐵讀法（`ironReadBelief`，#678），不再比較相信他；考的是後驗還沒跟上的時候，照關著的看。
    expect(leanOf(BayesEvidence.of(four, DEFAULT_AGENT_TUNING)!)('P10')).toBeGreaterThanOrEqual(0);
    const ev = BayesEvidence.of(four, { ...DEFAULT_AGENT_TUNING, ironReadBelief: 0 })!;
    expect(leanOf(ev)('P10')).toBe(-1); // 後驗自己還比較相信他
    expect(leanIn(four, ev)('P10')).toBe(1);
    const v = four.voteHistory.find((x) => x.round === 2 && x.leader === 'P10')!;
    const said = (lean: ReturnType<typeof leanOf>): string[] => IDS.filter((id) => id !== 'P4' && id !== 'P10')
      .flatMap((id) => [true, false].map((up) => flowReadFor(four, bayesOptionsOf(DEFAULT_AGENT_TUNING), v, undefined, id, up, lean)?.text ?? ''));
    expect(said(leanOf(ev)).some((x) => x.includes('他是好人的話'))).toBe(true);
    expect(said(leanIn(four, ev)).filter((x) => /他是好人的話|認同的是/.test(x))).toEqual([]);
    // 其他人照舊。
    for (const id of ['P1', 'P2', 'P3', 'P6', 'P9']) expect(leanIn(four, ev)(id)).toBe(leanOf(ev)(id));
  });
});

describe('leanOf：它懷疑誰、比較相信誰', () => {
  const ev = (scores: Record<string, number>) => ({
    ranked: () => Object.entries(scores).map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score),
    share: (id: string) => scores[id] ?? 0,
  });

  it('已經知道的紅方不拉高平均：剩下的人裡最可疑的那位是「懷疑」，不是「比較相信」', () => {
    // 梅林看到 8、9、0家 是紅方，剩下六位裡只有一位紅。
    const merlin = leanOf(ev({ P8: 1, P9: 1, P10: 1, P4: 0.38, P1: 0.12, P2: 0.12, P3: 0.12, P6: 0.13, P7: 0.13 }));
    expect(merlin('P4')).toBe(1);
    expect(merlin('P8')).toBe(1);
    expect(merlin('P1')).toBe(0);
    const early = leanOf(ev({ P1: 0.6, P2: 0.3, P3: 0.45 }));
    expect([early('P1'), early('P2'), early('P3')]).toEqual([1, -1, 0]);
  });

  it('推得出來的好人是「比較相信」；每個人都確定時照確定的說', () => {
    const l = leanOf(ev({ P1: 0, P2: 0.5, P3: 0.5 }));
    expect([l('P1'), l('P2')]).toEqual([-1, 0]);
    const sure = leanOf(ev({ P1: 0, P2: 1 }));
    expect([sure('P1'), sure('P2')]).toEqual([-1, 1]);
  });
});

describe('flowTailZh：接在那件事後面的句子', () => {
  it('沒有讀法 = 空字串；主詞和前一句相同就不重複', () => {
    expect(flowTailZh(null)).toBe('');
    expect(flowTailZh({ actor: '4家', text: '外灑、不帶它' }, '4家')).toBe('——外灑、不帶它');
    expect(flowTailZh({ actor: '4家', text: '外灑、不帶它' })).toBe('——4家 外灑、不帶它');
    expect(flowTailZh({ actor: '9家', text: '突然跟著外白' }, '4家')).toBe('——9家 突然跟著外白');
    expect(flowTailZh({ actor: '3家', text: 'x', whole: '3家是梅林的世界裡，……' }, '3家')).toBe('——3家是梅林的世界裡，……');
    // 接著主詞寫的（「的白對…」）主詞不省。
    expect(flowTailZh({ actor: '3家', text: '的白對 0家 有敵意' }, '3家')).toBe('——3家的白對 0家 有敵意');
  });
});
