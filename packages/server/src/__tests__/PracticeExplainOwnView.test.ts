/**
 * 「拿掉一件事重算」要每次都一樣（站長 2026-12-10 要的是純邏輯的理由，不是雜訊）。
 *
 * 忠臣／派西自己派隊時，後驗會加上 Round 38 `ownView` 的偏移：種子是這一局第一次派隊，第一次派隊之前（沒有紀錄）是隨機抽的。
 * 拿掉第一次派隊、或出手當下把觀察複製一份（structuredClone 帶不走 WeakMap），都不能換一組偏移：
 * - 同一個觀察算兩次，每一件事的變化一模一樣；
 * - 複製一份（接上原本的偏移，跟 GameServer 用的 explainSnapshot 一樣）算出來也一模一樣；
 * - AI 自己決策讀的那一組偏移（原本的觀察）不受影響；
 * - 走真正的 `agent.act`（AI 會另外做一份帶座位陣營的觀察，在那份上抽）：拍照接到的就是 AI 派隊時讀的那一組；
 * - 重算理由（replayRule 對複本再做一份帶座位陣營的觀察）沿用複本借到的那一組：第一次派隊重算出同一隊，不誤報「模仿層改寫」；
 * - 只釘隨機抽樣，`keep`（自己派過的人比較放心）照拿掉後的紀錄重算。
 * 觀察都是編的（s1…s10）。
 */
import { describe, expect, it } from 'vitest';
import { BayesEvidence, listEvents } from '../ai/explainEvidence';
import { bayesOptionsOf, bayesRedShare, ownViewOffsets, shareOwnViewOffsets } from '../ai/belief/BayesBelief';
import { linkOwnViewView, ownViewChain } from '../ai/belief/ownViewLink';
import { HeuristicAgent } from '../ai/HeuristicAgent';
import { ForwardAgent } from '../ai/forward/ForwardAgent';
import { withSeededRandom } from '../ai/benchmark/agreement';
import { DEFAULT_AGENT_TUNING } from '../ai/AgentTuning';
import { explainSnapshot, explainTeamProposal, replayRule } from '../ai/explain';
import { describeDecision } from '../practice/myKnightSelfPlay';
import type { PlayerObservation } from '../ai/types';

const IDS = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'];
const TUNING = { ...DEFAULT_AGENT_TUNING };

/** 忠臣 3家 第 2 局當隊長；第 1 局只有一次派隊（拿掉它，就沒有紀錄可當偏移的種子）。 */
function leadObs(over: Partial<PlayerObservation> = {}): PlayerObservation {
  return {
    myPlayerId: 's3', myRole: 'loyal', myTeam: 'good', playerCount: 10, allPlayerIds: IDS,
    knownEvils: [], currentRound: 2, currentLeader: 's3', failCount: 0, questResults: ['fail'],
    gamePhase: 'team_select',
    voteHistory: [{
      round: 1, attempt: 1, leader: 's2', team: ['s2', 's5', 's6'], approved: true,
      votes: Object.fromEntries(IDS.map((id) => [id, ['s2', 's5', 's6', 's8'].includes(id)])),
    }],
    questHistory: [{ round: 1, team: ['s2', 's5', 's6'], result: 'fail', failCount: 1 }],
    proposedTeam: [],
    lakeHistory: [],
    ...over,
  } as PlayerObservation;
}

/** 每一家「推高／讓它放心」的那件事和變化量，加上一支隊的。 */
function drivers(ev: BayesEvidence): unknown {
  const out: Record<string, unknown> = {};
  for (const id of IDS) {
    if (id === 's3') continue;
    out[`${id}+`] = ev.seatDriver(id, true);
    out[`${id}-`] = ev.seatDriver(id, false);
  }
  out.team = ev.teamDriver(['s3', 's4', 's7', 's9'], true);
  out.teamDown = ev.teamDriver(['s3', 's4', 's7', 's9'], false);
  return out;
}

describe('拿掉一件事重算：每次都一樣', () => {
  it('這個設定確實用到 ownView 偏移（不然測不到東西）', () => {
    const opts = bayesOptionsOf(TUNING);
    expect(opts.ownView).toBeDefined();
    expect(ownViewOffsets(leadObs(), opts.ownView!)).not.toBeNull();
    expect(listEvents(leadObs()).some((e) => e.kind === 'proposal' && e.index === 0)).toBe(true);
  });

  it('同一個觀察重算幾次，每一件事的變化一模一樣', () => {
    const o = leadObs();
    const first = drivers(BayesEvidence.of(o, TUNING)!);
    for (let i = 0; i < 5; i++) expect(drivers(BayesEvidence.of(o, TUNING)!)).toEqual(first);
  });

  it('第一次派隊之前（偏移是隨機抽的）也一樣', () => {
    const o = leadObs({ currentRound: 1, questResults: [], questHistory: [], voteHistory: [] });
    const first = drivers(BayesEvidence.of(o, TUNING)!);
    for (let i = 0; i < 5; i++) expect(drivers(BayesEvidence.of(o, TUNING)!)).toEqual(first);
  });

  it('複製一份（接上原本的偏移）算出來一模一樣；原本那一組偏移不變', () => {
    for (const o of [leadObs(), leadObs({ currentRound: 1, questResults: [], questHistory: [], voteHistory: [] })]) {
      const ov = bayesOptionsOf(TUNING).ownView!;
      const mine = ownViewOffsets(o, ov); // AI 出手時讀的那一組
      const full = drivers(BayesEvidence.of(o, TUNING)!);
      const snap = structuredClone(o);
      shareOwnViewOffsets(o, snap);
      expect(ownViewOffsets(snap, ov)).toEqual(mine);
      expect(drivers(BayesEvidence.of(snap, TUNING)!)).toEqual(full);
      expect(ownViewOffsets(o, ov)).toBe(mine);
    }
  });

  it('複製一份、先在複本上算（原本的還沒算過），兩邊還是同一組', () => {
    const o = leadObs({ currentRound: 1, questResults: [], questHistory: [], voteHistory: [] });
    const ov = bayesOptionsOf(TUNING).ownView!;
    const snap = structuredClone(o);
    shareOwnViewOffsets(o, snap);
    const fromSnap = drivers(BayesEvidence.of(snap, TUNING)!);
    expect(ownViewOffsets(o, ov)).toEqual(ownViewOffsets(snap, ov));
    expect(drivers(BayesEvidence.of(o, TUNING)!)).toEqual(fromSnap);
  });

  it('走真正的 agent.act：第一次派隊，拍照接到的就是 AI 派隊時讀的那一組（換隨機數再算也一樣）', () => {
    const ov = bayesOptionsOf(TUNING).ownView!;
    const makers: Array<[string, () => { act(o: PlayerObservation): unknown; onGameStart?(o: PlayerObservation): void }]> = [
      ['Forward', () => new ForwardAgent('s3', new HeuristicAgent('s3', undefined, undefined, TUNING))],
      ['Heuristic', () => new HeuristicAgent('s3', undefined, undefined, TUNING)],
    ];
    for (const [name, make] of makers) {
      for (const seed of ['a', 'b', 'c']) {
        const o = leadObs({ currentRound: 1, questResults: [], questHistory: [], voteHistory: [] });
        const agent = make();
        agent.onGameStart?.(leadObs({ currentRound: 1, questResults: [], questHistory: [], voteHistory: [] }));
        withSeededRandom(`act|${name}|${seed}`, () => agent.act(o));
        const chain = ownViewChain(o);
        expect(chain.length).toBeGreaterThan(1); // AI 另外做了一份觀察
        const view = chain[chain.length - 1];
        // AI 派隊時真的在那份上抽過：換隨機數再問，拿到的是同一組（快取），不是重抽
        const used = withSeededRandom('probe1', () => ownViewOffsets(view, ov))!;
        expect(withSeededRandom('probe2', () => ownViewOffsets(view, ov))).toBe(used);
        // 練習局拍照（GameServer 用的 explainSnapshot）
        const snap = explainSnapshot(o)!;
        expect([...withSeededRandom('x', () => ownViewOffsets(snap, ov))!]).toEqual([...used]);
        expect([...withSeededRandom('y', () => ownViewOffsets(snap, ov))!]).toEqual([...used]);
        const opts = bayesOptionsOf(TUNING);
        expect([...withSeededRandom('z', () => bayesRedShare(snap, opts))]).toEqual([...bayesRedShare(view, opts)]);
      }
    }
  });

  it('第 1 局第一次派隊：對複本重算理由（replayRule）派出同一隊，不誤報「跟引擎不同」或「模仿層改寫」', () => {
    const r1 = (): PlayerObservation => leadObs({ currentRound: 1, questResults: [], questHistory: [], voteHistory: [] });
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const agent = new HeuristicAgent('s3', undefined, undefined, TUNING);
      agent.onGameStart?.(r1());
      const o = r1();
      const act = withSeededRandom(`r1|${seed}`, () => agent.act(o));
      expect(act.type).toBe('team_select');
      const team = act.type === 'team_select' ? act.teamIds : [];
      // 練習局拍照（explainSnapshot），之後的重算用的是另外的隨機數。
      const snap = explainSnapshot(o)!;
      const replay = withSeededRandom(`replay|${seed}`, () => replayRule(snap, agent, { type: 'team_select', teamIds: [...team] }, { forwardActive: true }));
      expect(replay?.mismatch, seed).toBe(false);
      // 「我的騎士」自我對打出手後當場產生理由：走同一個拍照，不會重新抽、說成「抽籤的成分」。
      const own = withSeededRandom(`self|${seed}`, () => describeDecision(o, { kind: 'team_propose', teamIds: [...team] }, agent, 'loyal', 'good'));
      expect(own.plain!.choice, seed).not.toContain('抽籤的成分');
      // 帶模仿層的 AI騎士：模仿層沒改決定，白話不能說「這手是模仿」。
      const snap2 = explainSnapshot(o)!;
      const knight = Object.assign(agent, { residualPolicy: {} });
      const ex = withSeededRandom(`explain|${seed}`, () => explainTeamProposal(snap2, [...team], knight));
      expect(ex.plain!.choice, seed).not.toContain('這手是模仿');
    }
  });

  it('正常對局（沒有借過抽樣的上層）：AI 另外做的觀察照舊自己抽，決策用的隨機數不變', () => {
    const ov = bayesOptionsOf(TUNING).ownView!;
    const o = leadObs({ currentRound: 1, questResults: [], questHistory: [], voteHistory: [] });
    const a = withSeededRandom('own', () => ownViewOffsets(o, ov))!;
    const v = { ...o, seatTeam: o.myTeam } as PlayerObservation;
    linkOwnViewView(o, v);
    const b = withSeededRandom('own', () => ownViewOffsets(v, ov))!;
    // 上層 o 自己抽過，但不是借來的：v 不沿用，照同一組隨機數重新抽（跟改之前一樣）。
    expect(b).not.toBe(a);
    expect([...b]).toEqual([...a]);
    const c = withSeededRandom('other', () => ownViewOffsets({ ...o, seatTeam: o.myTeam } as PlayerObservation, ov))!;
    expect([...c]).not.toEqual([...a]);
  });

  it('只釘隨機抽樣：keep 照拿掉後的紀錄重算（拿掉自己派過的隊，那幾家不再被算成比較放心）', () => {
    const ov = { sigma: 0.3, keep: 0.5, scope: 1, maxRound: 0 };
    // 3家 第 1 局第 2 次提議當隊長，第 1 次是他自己派的 s3 s4 s7（被否決）
    const o = leadObs({
      currentRound: 1, questResults: [], questHistory: [], currentLeader: 's3', failCount: 1,
      voteHistory: [{
        round: 1, attempt: 1, leader: 's3', team: ['s3', 's4', 's7'], approved: false,
        votes: Object.fromEntries(IDS.map((id) => [id, ['s3', 's4', 's7'].includes(id)])),
      }],
    });
    const full = ownViewOffsets(o, ov)!;
    const stripped = { ...o, voteHistory: [] } as PlayerObservation;
    shareOwnViewOffsets(o, stripped, ov);
    const s = ownViewOffsets(stripped, ov)!;
    // 沒被自己派過的人：只有隨機抽樣那一項，兩邊一樣
    expect(full.get('s5')).not.toBe(0);
    expect(s.get('s5')).toBeCloseTo(full.get('s5')!, 12);
    // 自己派過的 s4 s7：拿掉那次派隊後，keep 那一項不見了（比較可疑一點），隨機抽樣那一項不變
    for (const id of ['s4', 's7']) expect(s.get(id)! - full.get(id)!).toBeGreaterThan(0);
    expect(s.get('s4')! - full.get('s4')!).toBeCloseTo(s.get('s7')! - full.get('s7')!, 12);
  });
});
