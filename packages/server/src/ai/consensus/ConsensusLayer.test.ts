/**
 * 共識層（consensus/）：開關、像能力者的程度、來源的信任狀態、交叉堆疊、派隊。只有座位（0 = 10家）；局面是匿名重建的。
 */
import { describe, expect, it } from 'vitest';
import { AGENT_TUNING_ENV, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING, describeAgentTuning, parseTuningFlag, tuningFromEnv, type AgentTuning } from '../AgentTuning';
import { buildScenario, observationOf, type ScenarioAsk, type ScenarioFixture } from '../scenarios/scenarioSuite';
import { bayesOptionsOf, bayesWorlds } from '../belief/BayesBelief';
import { publicView93 } from '../Round93';
import { abilityReads, consensusOf, consensusTerms, dirtyIn, redShare, sourceStates, spectrumBin, tiltPost, topGood, type Post } from './ConsensusLayer';
import { classOf, consensusActRB, consensusLakeRB, consensusStats, consensusTeamRB, machineOf, ruleVector, teamViolates } from './ConsensusTeam';
import { avoids, machineStats, spectrumMachine, type SeatState } from './SpectrumMachine';
import { setIronProviderRB, verdictsFromIronRead, type IronReadLike } from './ironInterface';
import { CONSENSUS_DEFAULTS_RB, CONSENSUS_TUNING_KEYS_RB } from './consensusTuning';
import type { AgentAction, PlayerObservation } from '../types';
import { HeuristicAgent } from '../HeuristicAgent';
import { loyalIntervalVote } from '../LoyalInterval';
import { withSeededRandom } from '../benchmark/agreement';

// 0 刺客、7 莫甘娜、8 莫德雷德、6 奧伯倫、4 派西、3 梅林
const ROLES = '078643';
// 第 3 局第 1 次（0 家）被否決，下一個隊長是 1 家（忠臣）
const REC = ['134', '245', '356', '467', '159', 'ooo', '6789', '7890', '8901', '1590 23+', 'ooox', '0>4 o', '0123'];
const P = (s: string): string => `P${s === '0' ? 10 : s}`;
const team = (t: string): string[] => [...t].map(P);
function obsAt(record: string[], ask: ScenarioAsk): PlayerObservation {
  return observationOf(buildScenario({ id: 'cl', cls: 'x', title: 'x', source: 'x', roles: ROLES, record, ask, expect: [] } as ScenarioFixture));
}
const T = (over: Partial<AgentTuning>): AgentTuning => ({ ...DEFAULT_AGENT_TUNING, ...over });
const ALLOW = (): boolean => true;
const postOf = (obs: PlayerObservation): Post => { const b = bayesWorlds(obs, bayesOptionsOf(T({}))); return { worlds: b.worlds, wts: b.wts, bitOf: b.bitOf }; };

describe('consensus layer knobs', () => {
  it('default: the blue bits on (7, owner 12/05), red bit 8 off; legacy off; parse, env, describe', () => {
    expect(DEFAULT_AGENT_TUNING.consensusLayerRB).toBe(7);
    expect(DEFAULT_AGENT_TUNING.consensusLayerRB & 8).toBe(0);
    expect(LEGACY_AGENT_TUNING.consensusLayerRB).toBe(0);
    for (const k of CONSENSUS_TUNING_KEYS_RB) {
      if (k !== 'consensusLayerRB') expect(DEFAULT_AGENT_TUNING[k]).toBe(CONSENSUS_DEFAULTS_RB[k]);
      expect(AGENT_TUNING_ENV[k]).toMatch(/^AVALON_TUNING_CONSENSUS_/);
    }
    expect(parseTuningFlag('consensusLayerRB')).toEqual({ consensusLayerRB: 15 });
    expect(parseTuningFlag('consensusLayerRB=3')).toEqual({ consensusLayerRB: 3 });
    expect(parseTuningFlag('consensusAbilityRB=-0.5')).toEqual({ consensusAbilityRB: -0.5 });
    expect(() => parseTuningFlag('consensusLayerRB=16')).toThrow();
    expect(() => parseTuningFlag('consensusLayerRB=1.5')).toThrow();
    expect(() => parseTuningFlag('consensusCascadeRB=2')).toThrow();
    expect(tuningFromEnv({ AVALON_TUNING_CONSENSUS_LAYER_RB: '1' })).toEqual({ consensusLayerRB: 1 });
    expect(describeAgentTuning(LEGACY_AGENT_TUNING)).toBe('legacy');
    expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, consensusLayerRB: 5 })).toBe('consensusLayerRB=5');
    // weights print only with the switch on and when they differ from the default
    expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, consensusRespectRB: 0.9 })).toBe('legacy');
    expect(describeAgentTuning({ ...LEGACY_AGENT_TUNING, consensusLayerRB: 1, consensusRespectRB: 0.9 })).toBe('consensusLayerRB=1,consensusRespectRB=0.9');
  });

  it('off: the same action object, no counters', () => {
    const obs = obsAt(REC, { kind: 'team', seat: '1' });
    const a: AgentAction = { type: 'team_select', teamIds: team('1459') };
    const before = JSON.stringify(consensusStats.seen);
    expect(consensusTeamRB(T({ consensusLayerRB: 0 }), obs, a, ALLOW)).toBe(a);
    expect(JSON.stringify(consensusStats.seen)).toBe(before);
  });
});

describe('consensus terms', () => {
  it('ability: every other seat gets a value in [0, 1); a leader who sends a team the public view finds dirty reads more ability-like', () => {
    // R2: 6 sends the R1 team that failed twice back — a loyal with only the public record would not
    const rec = ['134', '245', '356', '467', '578', 'oxx', '5781'];
    const obs = obsAt(rec, { kind: 'team', seat: '7' });
    const ab = abilityReads(publicView93(obs), bayesOptionsOf(T({})));
    expect(ab.has(obs.myPlayerId)).toBe(false);
    for (const r of ab.values()) { expect(r.a).toBeGreaterThanOrEqual(0); expect(r.a).toBeLessThan(1); expect(r.bits).toBeCloseTo(r.prop + r.vote + r.lake, 9); }
    expect(ab.get(P('6'))!.prop).toBeGreaterThan(ab.get(P('1'))!.prop);
  });

  it('abnormal votes add vote bits; normal votes add none', () => {
    const obs = obsAt(['134', '245 3+ 6+', '356'], { kind: 'team', seat: '4' });
    const ab = abilityReads(publicView93(obs), bayesOptionsOf(T({})));
    expect(ab.get(P('6'))!.vote).toBeGreaterThan(0);
    expect(ab.get(P('8'))!.vote).toBe(0);
  });

  it('Percival: thumbs pending until one is believed Merlin; then merlin / fake', () => {
    const obs = { ...obsAt(REC, { kind: 'team', seat: '1' }), myPlayerId: P('4'), myRole: 'percival', knownWizards: team('37') } as PlayerObservation;
    const opts = bayesOptionsOf(T({}));
    const own = postOf(obs);
    const ab = abilityReads(obs, opts);
    const pend = sourceStates(obs, ab, own, team('37'), 0.999);
    expect(pend.get(P('3'))!.state).toBe('pending');
    expect(pend.get(P('7'))!.state).toBe('pending');
    // a lower bar: the thumb believed Merlin is extended, the other one is read the other way round
    const p3 = 1 - redShare(own, P('3'));
    const sure = sourceStates(obs, ab, own, team('37'), Math.min(0.99, Math.max(0.5, Math.max(p3, 1 - p3) - 1e-6)));
    const st = [sure.get(P('3'))!.state, sure.get(P('7'))!.state].sort();
    expect(st).toEqual(['fake', 'merlin']);
    expect(sure.get(P('1'))!.state).toBe('respect');
  });

  it('cascade: a repeated endorsement counts δ of the first; δ = 1 counts in full', () => {
    const obs = obsAt(['134', '245', '356'], { kind: 'team', seat: '4' });
    const opts = bayesOptionsOf(T({}));
    const v = publicView93(obs);
    const own = postOf(v);
    const half = consensusTerms(v, opts, own, [], T({ consensusCascadeRB: 0.5 }));
    const full = consensusTerms(v, opts, own, [], T({ consensusCascadeRB: 1 }));
    // 5 was sent twice (by 2 and by 3); 9 never
    expect(full.endorse.get(P('5'))!).toBeGreaterThan(half.endorse.get(P('5'))!);
    expect(half.endorse.get(P('9'))).toBe(0);
  });

  it('tilt keeps a distribution; endorsed seats look less red, ability-like seats more', () => {
    const obs = obsAt(REC, { kind: 'team', seat: '1' });
    const v = publicView93(obs);
    const c = consensusOf(v, bayesOptionsOf(T({})), T({}))!;
    const s = c.post.wts.reduce((a, b) => a + b, 0);
    expect(s).toBeCloseTo(1, 9);
    const id = P('9');
    const t = new Map([[id, -2]]);
    expect(redShare(tiltPost(c.base, t), id)).toBeLessThan(redShare(c.base, id));
    expect(topGood(c.post, v.allPlayerIds, v.myPlayerId, 3)).toHaveLength(3);
    expect(dirtyIn(c.post, [v.myPlayerId], 1)).toBe(0);
  });
});

describe('five-bin machine', () => {
  const opts = bayesOptionsOf(T({}));
  it('cuts: 4/9 is neutral; ends are iron', () => {
    expect(spectrumBin(4 / 9)).toBe('neutral');
    expect(spectrumBin(0.97)).toBe('ironRed');
    expect(spectrumBin(0.7)).toBe('leanRed');
    expect(spectrumBin(0.2)).toBe('leanBlue');
    expect(spectrumBin(0.01)).toBe('ironBlue');
  });

  it('every seat sits in one bin; totals hold; iron needs two sources, a chain source or iron logic; every change names its trigger', () => {
    const recs: [string[], string][] = [[REC, '1'], [['134', '245', '356', '467', '578', 'oxx', '5781'], '7'], [['134 2+ 5+ 6+', 'ooo', '2347 1+ 6+', 'ooxo', '0>2 o'], '3']];
    for (const mode of ['int', 'ext'] as const) for (const [rec, seat] of recs) {
      setIronProviderRB(mode === 'int' ? null : undefined);
      const obs = publicView93(obsAt(rec, { kind: 'team', seat }));
      const m = spectrumMachine(obs, opts, 'test');
      setIronProviderRB(undefined);
      expect(m.seats.size).toBe(9);
      const bins = [...m.seats.values()].map((s) => s.bin);
      expect(bins.filter((b) => b === 'ironRed' || b === 'leanRed').length).toBeLessThanOrEqual(4);
      expect(bins.filter((b) => b === 'ironBlue' || b === 'leanBlue').length).toBeLessThanOrEqual(5);
      for (const s of m.seats.values()) {
        if (s.bin === 'ironRed' || s.bin === 'ironBlue') {
          const logic = s.pRed >= 0.999 || s.pRed <= 0.001;
          const two = (s.bin === 'ironRed' ? s.red.length - s.blue.length : s.blue.length - s.red.length) >= 2;
          const closure = m.history.some((h) => h.seat === s.id && h.trigger.startsWith('總數'));
          expect(logic || two || closure || s.fact !== undefined || s.moduleBin === true).toBe(true);
        }
        if (s.bin === 'leanRed' || s.bin === 'leanBlue') expect(s.red.length + s.blue.length > 0 || s.moduleBin === true).toBe(true);
        // 結論層定的格子和方向一致；作廢的讀法不留在來源裡
        if (s.fact) expect(s.bin).toBe(s.fact === 'red' ? 'ironRed' : 'ironBlue');
        for (const x of s.voided ?? []) expect([...s.red, ...s.blue]).not.toContain(x);
      }
      for (const h of m.history) expect(h.trigger.length).toBeGreaterThan(0);
    }
  });

  it('a failed mission is a source for every member; iron logic puts the two-fail pair in iron red; history is the net change per event', () => {
    const obs = publicView93(obsAt(['134', '245', '356', '467', '578', 'oxx', '5781'], { kind: 'team', seat: '7' }));
    const m = spectrumMachine(obs, opts, 'test');
    for (const id of team('58')) { expect(m.seats.get(id)!.red).toContain('Q:1'); expect(m.seats.get(id)!.bin).toBe('ironRed'); }
    const seen = new Set<string>();
    for (const h of m.history) { const k = `${h.event}|${h.seat}`; expect(seen.has(k)).toBe(false); seen.add(k); expect(h.from).not.toBe(h.to); }
    // 6家把兩張失敗的隊派回去：超前、方向錯（壞人能力者）
    expect(m.seats.get(P('6'))!.source).toBe('wrong');
  });

  it('iron bins come from the iron-logic module once one is plugged in', () => {
    const obs = obsAt(REC, { kind: 'team', seat: '1' });
    setIronProviderRB(() => [{ id: P('9'), state: 'ironRed', reason: '測試' }]);
    try {
      const m = spectrumMachine(obs, opts, 'test-ext');
      expect(m.seats.get(P('9'))!.bin).toBe('ironRed');
      expect(m.history.some((h) => h.seat === P('9') && h.trigger.includes('鐵邏輯模組'))).toBe(true);
      for (const s of m.seats.values()) if (s.id !== P('9')) expect(s.bin === 'ironRed' || s.bin === 'ironBlue').toBe(false);
      // 投票：隊上有鐵紅 → 反對（強制局除外）
      const vobs = { ...obs, gamePhase: 'team_vote', proposedTeam: team('1459'), failCount: 0 } as PlayerObservation;
      // 這個局面投票的人（1 家）剛好就是這一次提議的隊長、也在隊上：`rules488` 位元 4 關著時照舊強制反對。
      expect(vobs.currentLeader).toBe(P('1'));
      expect(consensusActRB(T({ consensusLayerRB: 1, rules488: 0 }), vobs, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: false });
      // 位元 4：自己派的隊的贊成不改成反對（百科 wiki-148〈自派自黑？〉；正式路徑 `act()` 的局面在下面）。
      expect(consensusActRB(T({ consensusLayerRB: 1, rules488: 4 }), vobs, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: true });
      // 這一局自己派過、被下一個隊長照派的隊也一樣（`leaderSelfApproveReason`）；別人派的隊照舊強制反對。
      const other = { ...vobs, currentLeader: P('2') } as PlayerObservation;
      const again = { ...other, failCount: 2, voteHistory: [...vobs.voteHistory, { round: vobs.currentRound ?? 1, attempt: 2, leader: P('1'), team: team('1459'), approved: false,
        votes: Object.fromEntries(vobs.allPlayerIds.map((id) => [id, team('1459').includes(id)])) }] } as PlayerObservation;
      expect(consensusActRB(T({ consensusLayerRB: 1, rules488: 0 }), again, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: false });
      expect(consensusActRB(T({ consensusLayerRB: 1, rules488: 4 }), again, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: true });
      expect(consensusActRB(T({ consensusLayerRB: 1, rules488: 4 }), other, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: false });
      // 強制局、共識層關著：不反對。用別人派的隊，位元 4 才不會先把贊成留住。
      expect(consensusActRB(T({ consensusLayerRB: 1 }), { ...other, failCount: 4 } as PlayerObservation, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: true });
      expect(consensusActRB(T({ consensusLayerRB: 0 }), other, { type: 'team_vote', vote: true })).toEqual({ type: 'team_vote', vote: true });
      // 派隊：鐵紅永遠不選
      const r = consensusTeamRB(T({ consensusLayerRB: 1 }), obs, { type: 'team_select', teamIds: team('1459') }, ALLOW);
      if (r.type === 'team_select') expect(r.teamIds).not.toContain(P('9'));
    } finally {
      setIronProviderRB(undefined);
    }
  });

  /** 新的機器人在這個局面投的票，走正式路徑 `HeuristicAgent.act()`。 */
  const actVote = (obs: PlayerObservation, rules488: number, over: Partial<AgentTuning> = {}): boolean | null => {
    const agent = new HeuristicAgent(obs.myPlayerId, undefined, undefined, { rules488, ...over });
    agent.onGameStart({ ...obs, gamePhase: 'team_select', currentRound: 1, failCount: 0, proposedTeam: [], voteHistory: [], questHistory: [], questResults: [] });
    const a = withSeededRandom('488-c', () => agent.act(obs));
    return a.type === 'team_vote' ? a.vote : null;
  };

  // `rules488` 位元 4（Issue #488 C）：第 2 局，隊長對自己剛派的隊，引擎先投贊成（`leaderSelfApprove`），共識層在後面又改成反對。兩格都取自自我對打。
  it.each([
    { role: 'loyal', roles: '759412', record: ['148', '258', '350', '478', '580', 'oox', '6790', '7690'], seat: '8', sent: '8790' },
    { role: 'merlin', roles: '509487', record: ['183', '213', '389', '459', '527', 'oox', '6389'], seat: '7', sent: '7123' },
  ])('rules488 bit 4: the $role leader (seat $seat) does not reject the $sent he has just sent', ({ role, roles, record, seat, sent }) => {
    const obs = observationOf(buildScenario({ id: 'cl4', cls: 'x', title: 'x', source: 'x', roles, record, ask: { kind: 'vote', seat, team: sent }, expect: [] } as ScenarioFixture));
    expect([obs.myRole, obs.currentLeader]).toEqual([role, P(seat)]);
    // 第 2 局在隊上只有鐵紅才反對（`leanVoteR12`，#678，預設關）打開時，不靠這個位元也贊成。
    expect([0, 8, 4, 15].map((rules488) => actVote(obs, rules488, { leanVoteR12: 1 }))).toEqual([true, true, true, true]);
    // `leaderReads: 0`：要關著位元 4 時真的會反對才考得到（之後 8790 本來就贊成）。
    expect([0, 8, 4, 15].map((rules488) => actVote(obs, rules488, { leaderReads: 0 }))).toEqual([false, false, true, true]);
  });

  // 同一個位元，共識層後面的那一步（忠臣的區間判斷，第 3 局起）：1 家第 3 局先派 1256、沒過，2 家原樣再派一次；引擎投贊成，區間判斷改成反對。
  it('rules488 bit 4: a loyal does not reject the team he led earlier in the round when another leader sends it again (R3)', () => {
    const obs = observationOf(buildScenario({ id: 'cl4b', cls: 'x', title: 'x', source: 'x', roles: '038742',
      record: ['124', '245', '348', '489', '512', 'ooo', '6125', '7125', '8123', '9125', '0528', 'ooox', '0>1 o', '1256'],
      ask: { kind: 'vote', seat: '1', team: '2156' }, expect: [] } as ScenarioFixture));
    expect([obs.myRole, obs.currentLeader]).toEqual(['loyal', P('2')]);
    const approve: AgentAction = { type: 'team_vote', vote: true };
    // 2026-12-24 `evidenceOnce`（#678）：同一個核心派兩次只算一份之後，區間判斷本來就贊成這一隊；位元 4 照原本的讀法驗。
    const each = { ...DEFAULT_AGENT_TUNING, evidenceOnce: 0 };
    expect(loyalIntervalVote({ ...DEFAULT_AGENT_TUNING, rules488: 0 }, obs, approve)).toEqual(approve);
    expect(loyalIntervalVote({ ...each, rules488: 0 }, obs, approve)).toEqual({ type: 'team_vote', vote: false });
    expect(loyalIntervalVote({ ...each, rules488: 4 }, obs, approve)).toBe(approve);
    expect([0, 8, 4, 15].map((rules488) => actVote(obs, rules488, { evidenceOnce: 0 }))).toEqual([false, false, true, true]);
  });

  // `rules488` 位元 8（Issue #488 C）：第 2 局第 3 次提議 1358，1 家是派西維爾、自己在隊上，5、8 家是他的兩根拇指。共識層「拇指未定就避開」要他投反對；
  // 坐在 1 家、不看拇指的忠臣的格子不反對這一隊 → 他投了就是只憑拇指的內黑。走正式路徑 `HeuristicAgent.act()`。
  it('rules488 bit 8: in R1–R2 Percival rejects a team he is on only when the loyal of his seat would too', () => {
    const obs = observationOf(buildScenario({ id: 'cl8', cls: 'x', title: 'x', source: 'x', roles: '287015', record: ['137', '246', '357', '348', '135', 'ooo', '1356', '1578'],
      ask: { kind: 'vote', seat: '1', team: '1358' }, expect: [] } as ScenarioFixture));
    expect(obs.myRole).toBe('percival');
    expect([...(obs.knownWizards ?? [])].sort()).toEqual([P('5'), P('8')]);
    const loyal = { ...obs, myRole: 'loyal', knownWizards: undefined } as PlayerObservation;
    expect(teamViolates(machineOf(T({}), obs, 'percival'), team('1358'), P('8'), P('1'))).toBe(true);
    expect(teamViolates(machineOf(T({}), loyal, 'loyal'), team('1358'), P('8'), P('1'))).toBe(false);
    // 同上：`leanVoteR12` 開著時本來就贊成。
    expect([0, 4, 8, 15].map((rules488) => actVote(obs, rules488, { leanVoteR12: 1 }))).toEqual([true, true, true, true]);
    expect([0, 4, 8, 15].map((rules488) => actVote(obs, rules488))).toEqual([false, false, true, true]);
  });

  it('module reads: direct read → iron red; R-CHAIN and cascade → lean red (60–70% reads); public blue beats a lean read; V-OVER → a fact only', () => {
    const r: IronReadLike = {
      seats: {
        [P('2')]: { status: 'red', reasons: [{ kind: 'read', rule: 'V-CERT', round: 2 }] },
        [P('3')]: { status: 'red', reasons: [{ kind: 'read', rule: 'R-CHAIN', round: 3 }] },
        [P('5')]: { status: 'red', reasons: [{ kind: 'read', rule: 'V-RED', round: 3 }] },
        [P('6')]: { status: 'red', reasons: [{ kind: 'public' }] },
        [P('7')]: { status: 'blue', reasons: [{ kind: 'cascade' }] },
        [P('8')]: { status: 'open', reasons: [] },
        [P('4')]: { status: 'open', reasons: [] },
        [P('9')]: { status: 'blue', reasons: [{ kind: 'public' }] },
      },
      violations: [
        { seat: P('2'), rule: 'V-CERT', round: 2, status: 'applied', cascade: false },
        { seat: P('3'), rule: 'R-CHAIN', round: 3, status: 'applied', cascade: false },
        { seat: P('4'), rule: 'R-CHAIN', round: 2, status: 'lean', cascade: false },
        { seat: P('9'), rule: 'V-RED', round: 2, status: 'lean', cascade: true },
        { seat: P('5'), rule: 'V-RED', round: 3, status: 'applied', cascade: true },
        { seat: P('8'), rule: 'V-OVER', round: 3, status: 'gate', cascade: false },
      ],
    };
    const v = verdictsFromIronRead(r, team('23456789'));
    const st = (id: string): string[] => v.filter((x) => x.id === P(id)).map((x) => `${x.state}/${x.cls}`);
    expect(st('2')).toEqual(['ironRed/read']);
    expect(st('3')).toEqual(['leanRed/chain']);
    expect(st('4')).toEqual(['leanRed/chain']);
    expect(st('9')).toEqual(['ironBlue/public']);
    expect(st('5')).toEqual(['leanRed/cascade']);
    expect(st('6')).toEqual(['ironRed/public']);
    expect(st('7')).toEqual(['leanBlue/cascade']);
    expect(st('8')).toEqual(['fact/over']);
    const obs = obsAt(REC, { kind: 'team', seat: '1' });
    setIronProviderRB(() => v);
    try {
      const m = spectrumMachine(obs, opts, 'test-optB');
      expect(m.seats.get(P('5'))!.bin).toBe('leanRed');
      expect(m.seats.get(P('7'))!.bin).toBe('leanBlue');
      expect(m.seats.get(P('8'))!.bin).not.toBe('ironRed');
      expect(m.seats.get(P('8'))!.facts?.[0]).toContain('V-OVER');
    } finally {
      setIronProviderRB(undefined);
    }
  });

  it('priority: mission counting beats every behaviour read (abc oxx + defg ooxx → the other three are iron blue); voided reads are counted', () => {
    const obs = publicView93(obsAt(['106 345+', 'oxx', '2783 45+', 'ooxx'], { kind: 'team', seat: '3' }));
    // 4 紅都在 1、0、6、2、7、8、3 → 4家、9家鐵藍。模組硬說 9家偏紅：任務計數蓋過，作廢、計數、寫進觸發
    setIronProviderRB(() => [{ id: P('9'), state: 'leanRed', reason: '測試的連坐讀' }]);
    try {
      const before = machineStats.overruled;
      const m = spectrumMachine(obs, opts, 'test-prio');
      for (const id of team('49')) {
        const s = m.seats.get(id)!;
        expect(s.bin).toBe('ironBlue');
        expect(s.fact).toBe('blue');
      }
      expect(m.seats.get(P('9'))!.voided).toContain('M:測試的連坐讀');
      expect(machineStats.overruled).toBeGreaterThan(before);
      expect(m.history.some((h) => h.seat === P('9') && h.to === 'ironBlue' && h.trigger.includes('任務計數') && h.trigger.includes('作廢'))).toBe(true);
    } finally {
      setIronProviderRB(undefined);
    }
  });

  it('avoid flag obeys the higher tiers: not when a conclusion or a unanimous lake says good', () => {
    const s0: SeatState = { id: P('5'), bin: 'neutral', ahead: 'ahead', source: 'unverified', red: ['A:P5'], blue: [], pRed: 0.5, bits: 5, rejected: [] };
    expect(avoids(s0)).toBe(true);
    expect(avoids({ ...s0, fact: 'blue', bin: 'ironBlue' })).toBe(false);
    expect(avoids({ ...s0, blue: ['L:P2'] })).toBe(false);
    expect(avoids({ ...s0, blue: ['L:P2'], red: ['L:P3'] })).toBe(true);
    expect(avoids({ ...s0, source: 'rational' })).toBe(false);
  });

  it('teamViolates: a red bin on the team, or a missing iron blue with a replaceable member', () => {
    const obs = obsAt(REC, { kind: 'team', seat: '1' });
    const m = machineOf(T({ consensusLayerRB: 1 }), obs, 'loyal');
    const fake = { ...m, seats: new Map([...m.seats].map(([id, s]) => [id, { ...s, bin: id === P('2') ? 'ironBlue' as const : id === P('9') ? 'leanRed' as const : 'neutral' as const }])) };
    expect(teamViolates(fake, team('1459'), P('1'), P('1'))).toBe(true);
    expect(teamViolates(fake, team('1453'), P('1'), P('1'))).toBe(true);
    expect(teamViolates(fake, team('1253'), P('1'), P('1'))).toBe(false);
    expect(ruleVector(fake, obs.allPlayerIds, P('1'), 4)).toEqual([classOf(fake.seats.get(P('2'))), 4, 4].sort((a, b) => a - b));
  });
});

describe('consensus team pick', () => {
  it('loyal: the team follows the bin order (iron blue, lean blue, neutral; red bins last)', () => {
    const obs = obsAt(REC, { kind: 'team', seat: '1' });
    const a: AgentAction = { type: 'team_select', teamIds: team('1456') };
    const tu = T({ consensusLayerRB: 1 });
    const r = consensusTeamRB(tu, obs, a, ALLOW);
    expect(r.type).toBe('team_select');
    if (r.type === 'team_select') {
      expect(r.teamIds).toContain(obs.myPlayerId);
      expect(r.teamIds).toHaveLength(4);
      const m = machineOf(tu, obs, 'loyal');
      const vec = r.teamIds.filter((id) => id !== obs.myPlayerId).map((id) => classOf(m.seats.get(id))).sort((x, y) => x - y);
      expect(vec).toEqual(ruleVector(m, obs.allPlayerIds, obs.myPlayerId, 4));
    }
  });

  it('Merlin: never a seen red; red: carries enough reds', () => {
    const base = obsAt(REC, { kind: 'team', seat: '1' });
    const merlin = { ...base, myRole: 'merlin', myTeam: 'good', seatTeam: 'good', knownEvils: team('076') } as PlayerObservation;
    const a: AgentAction = { type: 'team_select', teamIds: team('1459') };
    const r = consensusTeamRB(T({ consensusLayerRB: 4 }), merlin, a, ALLOW);
    if (r.type === 'team_select') for (const id of team('076')) expect(r.teamIds).not.toContain(id);
    const red = { ...base, myPlayerId: P('0'), myRole: 'assassin', myTeam: 'evil', seatTeam: 'evil', knownEvils: team('78') } as PlayerObservation;
    const ra: AgentAction = { type: 'team_select', teamIds: team('0123') };
    const rr = consensusTeamRB(T({ consensusLayerRB: 8 }), red, ra, ALLOW);
    if (rr.type === 'team_select') expect(rr.teamIds.filter((id) => [P('0'), P('7'), P('8')].includes(id)).length).toBeGreaterThanOrEqual(1);
  });

  it('lake: information maximisation, not the five-bin must-pick (owner 12/05): keep the engine target unless it sits in an iron bin', () => {
    const obs = obsAt(REC, { kind: 'team', seat: '1' });
    setIronProviderRB(() => [{ id: P('6'), state: 'ironBlue', reason: '測試' }, { id: P('9'), state: 'leanRed', reason: '測試' }]);
    try {
      const tu = T({ consensusLayerRB: 1 });
      const valid = team('235689');
      // 偏紅的人照樣可以湖（湖他有資訊）；引擎的目標不在鐵格 → 不動
      expect(consensusLakeRB(tu, obs, P('9'), valid)).toBe(P('9'));
      expect(consensusLakeRB(tu, obs, P('5'), valid)).toBe(P('5'));
      // 鐵藍湖了沒有資訊 → 換成不在鐵格、結果最不確定的人
      const r = consensusLakeRB(tu, obs, P('6'), valid);
      expect(r).not.toBe(P('6'));
      const m = machineOf(tu, obs, 'loyal');
      expect(['ironBlue', 'ironRed']).not.toContain(m.seats.get(r)!.bin);
    } finally {
      setIronProviderRB(undefined);
    }
  });

  it('assassin: the public iron blue first, but never a red teammate (Oberon is revealed at the assassination)', () => {
    const base = obsAt(REC, { kind: 'team', seat: '1' });
    const killer = { ...base, myPlayerId: P('0'), myRole: 'assassin', myTeam: 'evil', seatTeam: 'evil', knownEvils: team('78'), gamePhase: 'assassination' } as PlayerObservation;
    setIronProviderRB(() => [{ id: P('6'), state: 'ironBlue', reason: '測試' }]);
    try {
      const a: AgentAction = { type: 'assassinate', targetId: P('1') };
      // 奧伯倫（6家）沒開牌：規則照公開格子挑鐵藍（模組給的 6家，或結論層的 4家：公開視角下自己的湖說他好）
      const k = consensusActRB(T({ consensusLayerRB: 8 }), killer, a);
      expect(k.type).toBe('assassinate');
      if (k.type === 'assassinate') expect(team('46')).toContain(k.targetId);
      // 刺殺階段開牌相認：6家是隊友，不能刺
      const open = { ...killer, allEvilIds: team('0786') } as PlayerObservation;
      const r = consensusActRB(T({ consensusLayerRB: 8 }), open, a);
      expect(r.type).toBe('assassinate');
      if (r.type === 'assassinate') expect(team('0786')).not.toContain(r.targetId);
    } finally {
      setIronProviderRB(undefined);
    }
  });
});
