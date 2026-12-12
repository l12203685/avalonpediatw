/**
 * 第 93 回合（練習局回饋 12/2；`Round93.ts`）：開關存在、預設關、解析；關著時不改任何動作；
 * 鐵咬只在「上一局 1 張失敗、留下 |T|−1 人」時動、換的隊不是鐵咬而且合法；紅方分散只動紅方隊長、換的隊重疊比較少、認得的紅人數不變。
 * 局面只有座位（自己寫的牌譜）。
 */
import { describe, expect, it } from 'vitest';
import { AGENT_TUNING_KEYS, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, parseTuningFlag, type AgentTuning } from './AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from './scenarios/scenarioSuite';
import { BITE_KEEP_93, exactCopyTeam93, ironBiteTeam93, isExactCopy93, isIronBite93, lastOneFailTeam93, redSpreadTeam93, respondClass93 } from './Round93';

const KEYS = ['ironBite93', 'redSpread93', 'exactCopy93', 'exactCopyRoles93'] as const;

// 6 刺客、7 莫甘娜、8 莫德雷德、9 奧伯倫、5 派西維爾、1 梅林；2、3、4、0 忠臣。
const ROLES = '678951';
// 第 1 局：1 家派 123、2 家派 236 出任務一張失敗；第 2 局 3 家（忠臣，在失敗的隊上）當隊長。
const R2 = ['123', '236 459+', 'oox'];
// 第 2 局前三次被否決，4 家派 4510 之後 6 家（刺客）當隊長。
const R2RED = ['123', '236 459+', 'oox', '3410', '4510', '5410'];

function obsOf(record: string[], ask: ScenarioAsk) {
  const built = buildScenario({ id: 'r93', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture);
  return observationOf(built);
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const ok = (): boolean => true;
const sel = (ids: string[]) => ({ type: 'team_select' as const, teamIds: ids });

describe('round 93 switches', () => {
  it('exist, default off and off in the legacy set, parse', () => {
    for (const k of KEYS) {
      expect(AGENT_TUNING_KEYS).toContain(k);
      // 站長裁定 2026-12-02（#303 選 C）：exactCopy93=0.6、redSpread93=0.95；其他預設關。
      expect(DEFAULT_AGENT_TUNING[k]).toBe(k === 'exactCopy93' ? 0.6 : k === 'redSpread93' ? 0.95 : 0);
      expect(LEGACY_AGENT_TUNING[k]).toBe(0);
    }
    expect(parseTuningFlag('ironBite93=1')).toEqual({ ironBite93: 1 });
    expect(parseTuningFlag('ironBite93')).toEqual({ ironBite93: 3 });
    expect(parseTuningFlag('redSpread93=0.7')).toEqual({ redSpread93: 0.7 });
    expect(() => parseTuningFlag('ironBite93=4')).toThrow();
    expect(() => parseTuningFlag('redSpread93=2')).toThrow();
    expect(parseTuningFlag('exactCopy93=0.9')).toEqual({ exactCopy93: 0.9 });
    expect(parseTuningFlag('exactCopyRoles93=1')).toEqual({ exactCopyRoles93: 1 });
    expect(() => parseTuningFlag('exactCopyRoles93=8')).toThrow();
  });

  it('keep rates are human ÷ bot, in (0, 1)', () => {
    for (const v of Object.values(BITE_KEEP_93)) { expect(v).toBeGreaterThan(0); expect(v).toBeLessThan(1); }
    expect(BITE_KEEP_93.redIn).toBeLessThan(BITE_KEEP_93.blueIn);
  });
});

describe('ironBiteTeam93', () => {
  it('reads the one-fail team and the bite shape', () => {
    const obs = obsOf(R2, { kind: 'team', seat: '3' });
    expect(lastOneFailTeam93(obs)?.sort()).toEqual(['P2', 'P3', 'P6']);
    expect(isIronBite93(['P3', 'P2', 'P4', 'P10'], ['P2', 'P3', 'P6'])).toBe(true);
    expect(isIronBite93(['P3', 'P4', 'P5', 'P10'], ['P2', 'P3', 'P6'])).toBe(false);
    expect(isIronBite93(['P3', 'P2', 'P6', 'P10'], ['P2', 'P3', 'P6'])).toBe(false);
  });

  it('off, the other side only, or a team that does not bite: unchanged (same object)', () => {
    const obs = obsOf(R2, { kind: 'team', seat: '3' });
    const bite = sel(['P3', 'P2', 'P4', 'P10']);
    expect(ironBiteTeam93(DEFAULT_AGENT_TUNING, obs, bite, ok)).toBe(bite);
    expect(ironBiteTeam93(T({ ironBite93: 2 }), obs, bite, ok)).toBe(bite);
    const fresh = sel(['P3', 'P4', 'P5', 'P10']);
    expect(ironBiteTeam93(T({ ironBite93: 3 }), obs, fresh, ok)).toBe(fresh);
  });

  it('on: either kept (the hash draw) or a legal team with the leader that does not bite', () => {
    const obs = obsOf(R2, { kind: 'team', seat: '3' });
    const bite = sel(['P3', 'P2', 'P4', 'P10']);
    const a = ironBiteTeam93(T({ ironBite93: 1 }), obs, bite, ok);
    if (a !== bite) {
      expect(a.type).toBe('team_select');
      const ids = (a as { teamIds: string[] }).teamIds;
      expect(ids).toContain('P3');
      expect(ids.length).toBe(4);
      expect(isIronBite93(ids, ['P2', 'P3', 'P6'])).toBe(false);
    }
    // the gates refuse every other team → unchanged
    expect(ironBiteTeam93(T({ ironBite93: 1 }), obs, bite, () => false)).toBe(bite);
  });
});

describe('redSpreadTeam93', () => {
  it('off or a blue leader: unchanged', () => {
    const red = obsOf(R2RED, { kind: 'team', seat: '6' });
    const pipe = sel(['P6', 'P5', 'P4', 'P10']);
    expect(redSpreadTeam93(T({ redSpread93: 0 }), red, pipe, ok)).toBe(pipe);
    const blue = obsOf(R2, { kind: 'team', seat: '3' });
    const bp = sel(['P3', 'P4', 'P5', 'P10']);
    expect(redSpreadTeam93(T({ redSpread93: 0.01 }), blue, bp, ok)).toBe(bp);
  });

  it('a red leader nearly repeating an earlier team spreads: less overlap, same known reds, the leader on it', () => {
    const red = obsOf(R2RED, { kind: 'team', seat: '6' });
    const pipe = sel(['P6', 'P5', 'P4', 'P10']);
    const a = redSpreadTeam93(T({ redSpread93: 0.01 }), red, pipe, ok);
    expect(a).not.toBe(pipe);
    const ids = (a as { teamIds: string[] }).teamIds;
    expect(ids).toContain('P6');
    expect(ids.includes('P7') || ids.includes('P8')).toBe(false);
    const earlier = [['P3', 'P4', 'P1', 'P10'], ['P4', 'P5', 'P1', 'P10'], ['P5', 'P4', 'P1', 'P10']];
    const jac = (x: string[], y: string[]): number => { const i = x.filter((v) => y.includes(v)).length; return i / (x.length + y.length - i); };
    const ov = (t: string[]): number => Math.max(...earlier.map((e) => jac(t, e)));
    expect(ov(ids)).toBeLessThan(ov(pipe.teamIds));
  });
});

describe('exactCopyTeam93', () => {
  // 第 1 局：1 家派 145，2 家（忠臣）當隊長。
  const R1 = ['145'];
  const prev = { leader: 'P1', team: ['P1', 'P4', 'P5'] };

  it('the pure-copy shape and the wiki-24 classes', () => {
    expect(isExactCopy93(['P2', 'P4', 'P5'], 'P2', prev)).toBe(true);
    expect(isExactCopy93(['P2', 'P1', 'P5'], 'P2', prev)).toBe(false);
    // already on the previous team: re-proposing it whole is not counted
    expect(isExactCopy93(['P1', 'P4', 'P5'], 'P4', prev)).toBe(false);
    expect(respondClass93(['P2', 'P4', 'P10'], 'P2', prev)).toBe('respect');
    expect(respondClass93(['P2', 'P3', 'P10'], 'P2', prev)).toBe('correct');
    expect(respondClass93(['P2', 'P1', 'P4'], 'P2', prev)).toBe('extend');
  });

  it('off, a red leader, or a role outside the bits: unchanged (same object)', () => {
    const obs = obsOf(R1, { kind: 'team', seat: '2' });
    const copy = sel(['P2', 'P4', 'P5']);
    expect(exactCopyTeam93(T({ exactCopy93: 0 }), obs, copy, ok)).toBe(copy);
    expect(exactCopyTeam93(T({ exactCopy93: 0.01, exactCopyRoles93: 2 }), obs, copy, ok)).toBe(copy);
    const fresh = sel(['P2', 'P3', 'P10']);
    expect(exactCopyTeam93(T({ exactCopy93: 0.01 }), obs, fresh, ok)).toBe(fresh);
  });

  it('on: a pure copy becomes a respecting team (one of the last team kept), the leader on it, not proposed before', () => {
    const obs = obsOf(R1, { kind: 'team', seat: '2' });
    const copy = sel(['P2', 'P4', 'P5']);
    const a = exactCopyTeam93(T({ exactCopy93: 0.01 }), obs, copy, ok);
    expect(a).not.toBe(copy);
    const ids = (a as { teamIds: string[] }).teamIds;
    expect(ids).toContain('P2');
    expect(isExactCopy93(ids, 'P2', prev)).toBe(false);
    expect(respondClass93(ids, 'P2', prev)).toBe('respect');
    expect(exactCopyTeam93(T({ exactCopy93: 0.01 }), obs, copy, () => false)).toBe(copy);
  });

  it('Percival in round 1: the thumb-on-thumb exception only with percivalR1ThumbOnThumb (off: neither thumb, as in the forward candidate pool)', () => {
    // 2026-12-10（PR #539 第 1 個 commit「Round93 的不完全照抄在姆指派姆指例外關著時兩根都不帶」）：梅林 1、莫甘娜 7、派西 2。
    // 1 家（姆指）派 137（帶了另一根姆指 7），2 家（派西）當隊長照抄 237。
    const obs = observationOf(buildScenario({ id: 'r93p', cls: 'x', title: 'x', source: 'x', roles: '678921', record: ['137'], ask: { kind: 'team', seat: '2' }, expect: [] } as ScenarioFixture));
    expect([...(obs.knownWizards ?? [])].sort()).toEqual(['P1', 'P7']);
    const copy = sel(['P2', 'P3', 'P7']);
    const pool = (on: boolean): string[][] => {
      const seen: string[][] = [];
      // allowed 全部拒絕：每一個候選隊都會被問到，動作不變。
      const a = exactCopyTeam93(T({ exactCopy93: 0.01, percivalR1ThumbOnThumb: on }), obs, copy, (t) => { seen.push([...t]); return false; });
      expect(a).toBe(copy);
      return seen;
    };
    const off = pool(false);
    expect(off.length).toBeGreaterThan(0);
    expect(off.some((t) => t.includes('P1') || t.includes('P7'))).toBe(false);
    const on = pool(true);
    // 開著：被放進隊的 7 可以帶，派隊的 1 不帶。
    expect(on.some((t) => t.includes('P7'))).toBe(true);
    expect(on.some((t) => t.includes('P1'))).toBe(false);
  });
});
