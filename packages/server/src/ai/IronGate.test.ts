/**
 * 鐵邏輯閘門（IronGate.ts）：INV-IR-LOCK（沒有開關、每一條路徑最後一步都有）與閘門本身的行為。
 */
import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import type { PlayerObservation, QuestRecord, VoteRecord } from './types';
import { enforceIronRules, ironExemption, ironFixDeclare, ironFixLake, ironFixTeam, ironTeamBreach, ironVoteBreach } from './IronGate';
import { ironRead, ironViewNow, viewerOptions } from './IronRead';
import { verdictsFromIronRead } from './consensus/ironInterface';
import { seatTeamSafe } from './belief/referencePosterior';
import { buildScenario, observationOf, type ScenarioAsk } from './scenarios/scenarioSuite';

const IDS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];
const src = (rel: string): string => fs.readFileSync(path.resolve(__dirname, rel), 'utf8');

describe('INV-IR-LOCK：鐵邏輯沒有開關', () => {
  it('IronGate.ts／IronRead.ts 不讀任何 AgentTuning 欄位、不讀環境變數', () => {
    for (const f of ['IronGate.ts', 'IronRead.ts']) {
      const code = src(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/process\.env|AgentTuning|tuning\b|\.tuning/);
    }
  });

  it('每一條決策路徑的最後一步都無條件呼叫閘門', () => {
    expect(src('HeuristicAgent.ts')).toContain('    return enforceIronRules(obs, this.act0(obs));');
    expect(src('HeuristicAgent.ts')).toContain('    return ironFixLake(obs, validTargets ?? deriveValidLakeTargets(obs), t);');
    expect(src('forward/ForwardAgent.ts')).toContain('    a = enforceIronRules(obs, a);');
    expect(src('LakePolicy.ts')).toContain('  validTargets = ironLakeTargets(obs, validTargets);');
    expect(src('LakePolicy.ts')).toContain('  return ironFixDeclare(obs, targetId, claim);');
    const knight = src('../arena/knightAgent.ts');
    expect(knight).toContain('      return enforceIronRules(obs, o);');
    expect(knight).toContain('  const a = enforceIronRules(obs, a0);');
    expect(knight).toContain('    return ironFixDeclare(obs, targetId, this.declareLake0(obs, targetId, trueFaction));');
    expect(knight.match(/ironFixLake\(/g)?.length).toBe(2);
  });
});

function prop(round: number, attempt: number, leader: string, team: string[], approvers: string[] = IDS, approved = true): VoteRecord {
  return { round, attempt, leader, team, approved, votes: Object.fromEntries(IDS.map((id) => [id, approvers.includes(id)])) };
}
function quest(round: number, team: string[], failCount: number): QuestRecord {
  return { round, team, failCount, result: failCount > 0 ? 'fail' : 'success' };
}

/** R1 失敗（P1 P2 P3，兩張）：P2 在隊上，P2 的視角 P1、P3 都是紅。 */
function obsOf(me: string, team: 'good' | 'evil', extra: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: me, myRole: team === 'good' ? 'loyal' : 'morgana', myTeam: team, playerCount: 10, allPlayerIds: IDS,
    knownEvils: [], currentRound: 2, currentLeader: me, failCount: 0, questResults: ['fail'], gamePhase: 'team_select',
    voteHistory: [prop(1, 1, 'P1', ['P1', 'P2', 'P3'])], questHistory: [quest(1, ['P1', 'P2', 'P3'], 2)], proposedTeam: [],
    lakeHistory: [], myLakeResults: [],
    ...extra,
  };
}

describe('IronGate：藍方一律不違反', () => {
  it('P2（藍）派 P3：P3 在 P2 的視角是鐵紅 → 換掉（強制局也一樣）', () => {
    for (const failCount of [0, 4]) {
      const obs = obsOf('P2', 'good', { failCount });
      expect(ironTeamBreach(obs, ['P2', 'P3', 'P4', 'P5'])).toContain('R-RED');
      const a = enforceIronRules(obs, { type: 'team_select', teamIds: ['P2', 'P3', 'P4', 'P5'] });
      expect(a.type).toBe('team_select');
      if (a.type === 'team_select') {
        expect(a.teamIds).toContain('P2');
        expect(a.teamIds).not.toContain('P3');
        expect(a.teamIds).not.toContain('P1');
        expect(a.teamIds).toHaveLength(4);
      }
    }
  });

  it('P2（藍）不贊成有 P1 的隊（V-RED）', () => {
    const obs = obsOf('P2', 'good', { gamePhase: 'team_vote', currentLeader: 'P4', proposedTeam: ['P4', 'P1', 'P5', 'P6'] });
    expect(enforceIronRules(obs, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: false });
    const ok = obsOf('P2', 'good', { gamePhase: 'team_vote', currentLeader: 'P4', proposedTeam: ['P4', 'P2', 'P5', 'P6'] });
    expect(enforceIronRules(ok, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: true });
  });

  it('湖：P2（藍）不湖自己視角的鐵紅', () => {
    const obs = obsOf('P2', 'good');
    expect(ironFixLake(obs, ['P1', 'P5'], 'P1')).toBe('P5');
    expect(ironFixLake(obs, ['P1', 'P5'], 'P5')).toBe('P5');
  });
});

describe('IronGate：紅方的例外', () => {
  it('紅方不認得隊友、照樣不派會被讀成鐵紅的隊；已經是鐵紅之後不管', () => {
    const obs = obsOf('P2', 'evil', { knownEvils: ['P1'] });
    expect(ironExemption(obs, ['P2', 'P3', 'P4', 'P5'])).toBeNull();
    expect(ironTeamBreach(obs, ['P2', 'P3', 'P4', 'P5'])).toContain('R-RED');
  });

  it('紅方已兩敗、自己在隊上夠失敗 → 刻意出手（win）', () => {
    const obs = obsOf('P2', 'evil', {
      knownEvils: ['P1'], currentRound: 3, questResults: ['fail', 'fail'],
      voteHistory: [prop(1, 1, 'P1', ['P1', 'P2', 'P3']), prop(2, 1, 'P5', ['P5', 'P6', 'P7', 'P8'])],
      questHistory: [quest(1, ['P1', 'P2', 'P3'], 2), quest(2, ['P5', 'P6', 'P7', 'P8'], 1)],
    });
    expect(ironExemption(obs, ['P2', 'P3', 'P4', 'P9'])).toBe('win');
  });

  it('紅方的湖宣告：說鐵紅是好人會被讀成紅 → 換說法；藍方不碰', () => {
    const red = obsOf('P2', 'evil', { knownEvils: ['P1'] });
    expect(ironFixDeclare(red, 'P3', 'good')).toBe('evil');
    expect(ironFixDeclare(red, 'P5', 'good')).toBe('good');
    expect(ironFixDeclare(obsOf('P2', 'good'), 'P3', 'good')).toBe('good');
  });
});

/** 牌譜寫法（`scenarioSuite`）的局面；座位寫字元，0 = 10 家。 */
function at(roles: string, record: string, ask: ScenarioAsk): PlayerObservation {
  return observationOf(buildScenario({ id: 'one-ruler', cls: 'x', title: '', source: '', roles, record: record.split(', '), ask, expect: [] }));
}
const ids = (obs: PlayerObservation, seats: string): string[] => [...seats].map((c) => obs.allPlayerIds[(Number(c) || 10) - 1]);
/** 自己的視角裡一定是紅的人。 */
const gateReds = (obs: PlayerObservation): string[] => {
  const v = ironViewNow(obs);
  return v.idsOf(v.subjective(obs.myPlayerId).reduce((a, w) => a & w, v.full));
};
const T3 = '123, 234, 345, 456, 158, oxx, 2567, 3578, 2468';

describe('同一把尺：閘門和共識層讀出一樣的鐵紅', () => {
  const SPOTS: readonly [string, string, ScenarioAsk][] = [
    ['518764', `${T3}, 2469`, { kind: 'team', seat: '0' }],
    ['458706', '147, 260, 356, 479, 590, oox, 5690, 5790 6+, 5890, 3590, 4590, oooo, 0>2 o', { kind: 'team', seat: '1' }],
    ['690417', '160, 123, 245 3+, 458 3+, 125, ooo, 1256, 1258 7+, 1258 7+, 1259, 2340, ooox, 0>3 x, 1257, 1258, 1360 3-, 2478 27-', { kind: 'team', seat: '5' }],
    ['574836', '147, 269, 370, 458, 579, oxx, 1246, 2347, 1268, 1590, 1260, oooo, 0>6 o, 1236', { kind: 'team', seat: '2' }],
  ];
  it('讀出來的鐵紅：閘門裡一定是紅；共識層只算偏紅的人，閘門不會自己當成讀出來的事實', () => {
    for (const [roles, record, ask] of SPOTS) {
      const obs = at(roles, record, ask);
      const r = ironRead(obs, viewerOptions(obs));
      const iron = verdictsFromIronRead(r, obs.allPlayerIds).filter((v) => v.state === 'ironRed').map((v) => v.id);
      expect(gateReds(obs).sort(), record).toEqual([...iron].sort());
    }
  });

  it('連坐讀只算偏紅：1257 可以派（以前 1、6 被連坐成鐵紅，擋掉）', () => {
    const obs = at(...SPOTS[2]);
    expect(ironTeamBreach(obs, ids(obs, '1257'))).toEqual([]);
    expect(gateReds(obs).sort()).toEqual(ids(obs, '30').sort());
  });

  it('直接讀還是鐵的：158 兩張失敗之後派 3578 的 7 是鐵紅，帶 7 的隊不能派；6 不是', () => {
    const obs = at(...SPOTS[0]);
    expect(gateReds(obs).sort()).toEqual(ids(obs, '578').sort());
    expect(ironTeamBreach(obs, ids(obs, '2670'))).toContain('R-RED');
    expect(ironTeamBreach(obs, ids(obs, '2340'))).toEqual([]);
  });

  it('直接讀不會因為前面有人先被讀成鐵紅就變輕：同一個動作，前面多一次提議也一樣是鐵紅', () => {
    const lead = '123, 234, 345, 456, 158, oxx, 2567, ';
    // 7 派 3578，6 在隊外贊成：隊上不靠別人的讀法也一定有紅。
    const outer = at('518693', `${lead}3578 6+, 2468`, { kind: 'vote', seat: '4', team: '2690' });
    expect(gateReds(outer)).toEqual(expect.arrayContaining(ids(outer, '67')));
    expect(ironVoteBreach(outer)).toEqual(['V-RED']);
    // 9 派 2589：7 前一次派的是 3578 還是 3467 都一樣。
    for (const seven of ['3578', '3467']) {
      const o = at('587923', `${lead}${seven} 3-, 2468, 2589 2-`, { kind: 'team', seat: '0' });
      expect(ironRead(o, viewerOptions(o)).violations.filter((v) => v.kind === 'propose' && v.seat === ids(o, '9')[0]), seven)
        .toMatchObject([{ status: 'applied', cascade: false }]);
      expect(ironTeamBreach(o, ids(o, '0239')), seven).toContain('R-RED');
    }
    // 第三個這樣派的隊長也一樣；換隊不會換回帶他們的隊。
    const third = at('586723', '123, 234, 345, 456, 158, oxx, 2568 2-, 3578 3-, 2468 24-', { kind: 'team', seat: '9' });
    expect(gateReds(third).sort()).toEqual(ids(third, '5678').sort());
    expect(ironFixTeam(third, ids(third, '9270'))).not.toContain(ids(third, '7')[0]);
  });

  it('派西：兩根拇指做一樣的事，讀法不看誰先做——兩個都不能當成鐵紅，也不會把其中一個當成梅林', () => {
    const o = at('568107', '123, 234, 345, 456, 158, oxx, 2568 2-, 3578 3-, 2468 24-, 2349', { kind: 'team', seat: '0' });
    expect([...viewerOptions(o).oneRed!].sort()).toEqual(ids(o, '67').sort());
    const r = ironRead(o, viewerOptions(o));
    for (const id of ids(o, '67')) expect(r.seats[id].status).toBe('open');
  });

  it('在隊上贊成一定有紅、但說不出是誰的隊只算偏紅（隊內白是預設票）；指得出是誰的照舊是鐵的，自己投票也沒有放寬', () => {
    const o = at('518764', `${T3}, 2469`, { kind: 'team', seat: '0' });
    const r = ironRead(o, viewerOptions(o));
    const votesOf = (x: typeof r, id: string): typeof r.violations => x.violations.filter((v) => v.seat === id && v.kind === 'vote' && v.status !== 'exposed');
    expect(votesOf(r, ids(o, '3')[0])).toMatchObject([{ status: 'lean', cascade: false }]);
    expect(verdictsFromIronRead(r, o.allPlayerIds).find((v) => v.id === ids(o, '3')[0])).toMatchObject({ state: 'leanRed', cls: 'inner' });
    // 5、8 坐過 158 兩張失敗：指得出另外兩個是紅，還在隊上投白 → 鐵的。
    for (const id of ids(o, '58')) expect(votesOf(r, id)).toMatchObject([{ rule: 'V-RED', status: 'applied' }]);
    // 第 3 局一樣（隊上有 0、3，0 說 3 壞）。
    const r3 = at(...SPOTS[2]);
    for (const id of ids(r3, '16')) expect(votesOf(ironRead(r3, viewerOptions(r3)), id)[0]).toMatchObject({ round: 3, status: 'lean', cascade: false });
    // 自己要不要投白：隊上一定有紅，照舊反對。
    expect(ironVoteBreach(at('518764', '123, 234, 345, 456, 158, oxx, 2567', { kind: 'vote', seat: '3', team: '3578' }))).toEqual(['V-RED']);
  });

  it('派西：自己的牌和拇指最優先——坐過 158、出了成功，拇指 5、6 → 6 是梅林，帶 6 的隊不擋', () => {
    const obs = at('857416', T3, { kind: 'vote', seat: '1', team: '1269' });
    expect(viewerOptions(obs).knownGood).toEqual(ids(obs, '16'));
    expect(viewerOptions(obs).knownRed).toEqual(ids(obs, '58'));
    expect(ironVoteBreach(obs)).toEqual([]);
    expect(ironVoteBreach({ ...obs, proposedTeam: ids(obs, '1259') })).toContain('V-RED');
  });

  it('梅林：和看得到的紅對不起來的讀法作廢，對得起來的照舊', () => {
    const loyal = at(...SPOTS[0]);
    const merlin = { ...loyal, myRole: 'merlin' as const, knownEvils: ids(loyal, '158') };
    // 7 派了一定有紅的 3578，忠臣讀成鐵紅；梅林沒看到 7（可能是莫德雷德），讀法照舊成立。
    expect(gateReds(merlin)).toEqual(gateReds(loyal));
    // 看得到四個紅（這一桌沒有莫德雷德）：7 一定是好人，讀法作廢。
    const sure = { ...merlin, knownEvils: ids(loyal, '1586') };
    expect(gateReds(sure)).not.toContain(ids(loyal, '7')[0]);
    expect(ironTeamBreach(sure, ids(loyal, '2370'))).toEqual([]);
  });

  it('自己湖到的紅是事實：別人的讀法湊不進四個紅就不算', () => {
    const base = obsOf('P9', 'good', { currentRound: 3, myLakeResults: [{ round: 2, targetId: 'P8', result: 'evil' }] });
    expect(viewerOptions(base).knownRed).toEqual(['P8']);
    expect(viewerOptions({ ...base, myLakeResults: [] }).knownRed).toEqual([]);
  });

  it('保護局：隊上只有一個確定的紅，正在派的隊長不會被讀成鐵紅（和讀歷史同一個判斷）', () => {
    // 第 4 局 4 家派 24690；0 說 9 壞，這一隊一定有一個紅，但要兩張才失敗。
    const obs = at('589376', '137, 246, 390, 467, 158, oxx, 2460 37+, oooo, 0>9 x, 2467, 3468, 2459, 2460 37+, oooo, 9>3 o, 12460, 24670, 23460', { kind: 'vote', seat: '2', team: '24690' });
    expect(ironViewNow(obs).exposed(obs.currentLeader)).toBe(false);
  });
});

describe('ironFixTeam：換的隊挑自己看起來最會成功的', () => {
  it('藍方：沒有哪一支不違反的隊比換出來的更穩', () => {
    const obs = at('518764', `${T3}, 2469`, { kind: 'team', seat: '0' });
    const bad = ids(obs, '2670');
    const fixed = ironFixTeam(obs, bad);
    expect(ironTeamBreach(obs, fixed)).toEqual([]);
    expect(fixed).toContain(obs.myPlayerId);
    const rest = obs.allPlayerIds.filter((id) => id !== obs.myPlayerId);
    let top = 0;
    for (const a of rest) for (const b of rest) for (const c of rest) {
      if (!(a < b && b < c)) continue;
      const t = [obs.myPlayerId, a, b, c];
      if (ironTeamBreach(obs, t).length === 0) top = Math.max(top, seatTeamSafe(obs, t, 1) ?? 0);
    }
    expect(seatTeamSafe(obs, fixed, 1)).toBeCloseTo(top, 5);
  });

  it('梅林換隊用忠臣視角評分：看得到誰是紅不影響分數', () => {
    const loyal = at('518764', `${T3}, 2469`, { kind: 'team', seat: '0' });
    const seen = (reds: string): number => seatTeamSafe({ ...loyal, myRole: 'merlin', knownEvils: ids(loyal, reds) }, ids(loyal, '2340'), 1)!;
    expect(seen('157')).toBeGreaterThan(0);
    expect(seen('157')).toBe(seen('238'));
  });
});
