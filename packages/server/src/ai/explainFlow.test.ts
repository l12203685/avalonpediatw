/**
 * 資訊流的讀法寫成白話（`explainFlow.ts`，#596 第 3 點）：診斷用的說明（座位代號、權重）換成給人看的句子，換不乾淨的不寫。
 * 觀察是編的（座位 P1–P10）。
 */
import { describe, expect, it } from 'vitest';
import { flowItemZh, flowTailZh } from './explainFlow';
import type { LoyalFlowItem } from './belief/loyalFlowView';
import type { PlayerObservation } from './types';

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
    expect(text({ term: 'suddenWhite', a: 'P9', why: '1-4 P9 之前沒開過外白，P4 外灑洗我時突然跟著外白（權重 0.50）' })).toBe('9家｜之前沒開過外白，4家 外灑洗它時突然跟著外白');
  });

  it('推論寫成句子：「紅 → X 偏藍」「→ 一紅一藍」', () => {
    expect(text({ term: 'recipVictim', b: 'P1', mode: 'redBlue', why: '2-1 P3 紅 → P1 偏藍' })).toBe('3家｜如果是紅方，1家 比較像好人');
    expect(text({ term: 'contraPick', a: 'P7', b: 'P2', why: '2-3 P7 紅 → P2 也紅' })).toBe('7家｜如果是紅方，2家 也是紅方');
    expect(text({ term: 'whiteRegion', a: 'P9', b: 'P1', mode: 'xor', why: '1-4 P9 外白 = 同意 P4 的區間 → P1 和 P9 一紅一藍（1/2）' }))
      .toBe('9家｜外白，等於同意 4家 的區間，所以 1家 和 9家 一紅一藍');
  });

  it('只講兩個人關係的讀法補上結論：打對立（一紅一藍）或同一邊；已經寫了就不重複', () => {
    expect(text({ term: 'snub', a: 'P4', b: 'P6', mode: 'xor', why: '2-2 P6 整隊不認 P4（權重 0.50）' })).toBe('6家｜整隊不認 4家（兩人打對立，比較像一紅一藍）');
    expect(text({ term: 'keep', a: 'P4', b: 'P6', mode: 'xor', w: -0.5, why: '2-2 P6 帶回 P4 的人（權重 0.50）' }, -1)).toBe('6家｜帶回 4家 的人（兩人比較像同一邊）');
    expect(text({ term: 'contra', a: 'P4', b: 'P7', mode: 'xor', why: '2-3 P7 帶 P4 單獨空下的 P2（打對立；權重 0.40）' })).toBe('7家｜帶 4家 單獨空下的 2家（打對立）');
  });

  it('不寫的：隊長合理度的數字、和那件事重複的「衝失敗的隊」、換不乾淨的說明', () => {
    expect(text({ term: 'rat', why: '1-1 P3 d=0.52' })).toBeNull();
    expect(text({ term: 'pushedFail', why: '1-1 P3 衝失敗的隊（權重 0.40）' })).toBeNull();
    expect(text({ term: 'recip', why: '2-1 P3 不認 P1（score 0.83）' })).toBeNull();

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

describe('flowTailZh：接在那件事後面的句子', () => {
  it('沒有讀法 = 空字串；主詞和前一句相同就不重複', () => {
    expect(flowTailZh([])).toBe('');
    expect(flowTailZh([{ actor: '4家', text: '外灑、不帶它' }], '4家')).toBe('——外灑、不帶它');
    expect(flowTailZh([{ actor: '4家', text: '外灑、不帶它' }])).toBe('——4家 外灑、不帶它');
    expect(flowTailZh([{ actor: '4家', text: '外灑、不帶它' }, { actor: '9家', text: '突然跟著外白' }], '4家')).toBe('——外灑、不帶它，9家 突然跟著外白');
    // 前面講到別人之後，回到主詞自己的動作要再報一次（不然看起來是別人做的）。
    expect(flowTailZh([{ actor: '3家', text: '不認 4家' }, { actor: '4家', text: '外白，等於同意 3家 的隊' }], '4家')).toBe('——3家 不認 4家，4家 外白，等於同意 3家 的隊');
    expect(flowTailZh([{ actor: '4家', text: '外灑' }, { actor: '4家', text: '不帶它' }], '4家')).toBe('——外灑，不帶它');
    expect(flowTailZh([{ actor: '3家', text: 'x', whole: '3家是梅林的世界裡，……' }], '3家')).toBe('——3家是梅林的世界裡，……');
    // 接著主詞寫的（「的白對…」）主詞不省。
    expect(flowTailZh([{ actor: '3家', text: '的白對 0家 有敵意' }], '3家')).toBe('——3家的白對 0家 有敵意');
  });
});
