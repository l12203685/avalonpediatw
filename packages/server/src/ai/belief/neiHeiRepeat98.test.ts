/**
 * 第 98 回合 C `neiHeiRepeat98`：同一個人贊成過的隊和他內黑的隊的差別。只有座位（0 = 10家），局面是匿名骨架。
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING, parseTuningFlag } from '../AgentTuning';
import { buildScenario, observationOf, type ScenarioFixture } from '../scenarios/scenarioSuite';
import { bayesOptionsOf, bayesRedShare } from './BayesBelief';
import { NEIHEI_DIFF_98, neiHeiDiffs98 } from './neiHeiRepeat98';

const REC = ['678 1+', '267', '389', '469', '568', 'oox', '1679 1-', '1379 1-', '1389 1-'];
// 刺客 2、莫甘娜 5、德 0、奧伯倫 4、派西 7、梅林 8；1、3、6、9 忠臣。問 3家（忠臣）
// 3家 對下一個提議投票（3家 的視角）
const obsAt = (record: string[], next = '1379') => observationOf(buildScenario({ id: 'nr98', cls: 'x', title: 'x', source: 'x', roles: '250478', record, ask: { kind: 'vote', seat: '3', team: next }, expect: [] } as ScenarioFixture));

describe('neiHeiDiffs98', () => {
  it('1 外白 678 之後內黑 1679 → 懷疑 9；再內黑 1379 → 3、9', () => {
    const d = neiHeiDiffs98(obsAt(REC.slice(0, 8), '1389').voteHistory, 'P3');
    expect(d.filter((x) => x.voter === 'P1').map((x) => [...x.suspects].sort())).toEqual([['P9'], ['P3', 'P9']]);
    expect(d[0].cell).toBe(0);
  });
  it('沒贊成過任何隊 → 不算；強制第 5 次不算；自己的票不算', () => {
    const o = obsAt(['678', '267', '389', '469', '568', 'oox', '1679 1-']);
    // 1 在第 1 局全部反對（678 隊外、沒有外白）→ 沒有贊成過的隊
    expect(neiHeiDiffs98(o.voteHistory, 'P3').filter((x) => x.voter === 'P1')).toEqual([]);
    expect(neiHeiDiffs98(obsAt(REC.slice(0, 7)).voteHistory, 'P1').filter((x) => x.voter === 'P1')).toEqual([]);
  });
  it('表：每一格是正的', () => {
    for (const c of NEIHEI_DIFF_98) for (const r of c) for (const x of r) expect(x).toBeGreaterThan(0);
  });
});

describe('BayesBelief neiHeiRepeat98', () => {
  it('關著和舊的一樣；開著之後 1679 內黑讓忠臣看 9家 更紅', () => {
    expect(DEFAULT_AGENT_TUNING.neiHeiRepeat98).toBe(0);
    expect(parseTuningFlag('neiHeiRepeat98')).toEqual({ neiHeiRepeat98: 1 });
    const o = obsAt(REC.slice(0, 7));
    const base = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING });
    const on = bayesOptionsOf({ ...DEFAULT_AGENT_TUNING, neiHeiRepeat98: 1 });
    const p0 = bayesRedShare(o, base).get('P9') ?? 0;
    const p1 = bayesRedShare(o, on).get('P9') ?? 0;
    expect(p1).toBeGreaterThan(p0 + 0.01);
  });
});
