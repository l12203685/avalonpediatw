/**
 * 「拿掉一件事重算」要每次都一樣（站長 2026-12-10 要的是純邏輯的理由，不是雜訊）。
 *
 * 忠臣／派西自己派隊時，後驗會加上 Round 38 `ownView` 的偏移：種子是這一局第一次派隊，第一次派隊之前（沒有紀錄）是隨機抽的。
 * 拿掉第一次派隊、或出手當下把觀察複製一份（structuredClone 帶不走 WeakMap），都不能換一組偏移：
 * - 同一個觀察算兩次，每一件事的變化一模一樣；
 * - 複製一份（接上原本的偏移，跟 GameServer 的 snapshotObservation 一樣）算出來也一模一樣；
 * - AI 自己決策讀的那一組偏移（原本的觀察）不受影響。
 * 觀察都是編的（s1…s10）。
 */
import { describe, expect, it } from 'vitest';
import { BayesEvidence, listEvents } from '../ai/explainEvidence';
import { bayesOptionsOf, ownViewOffsets, shareOwnViewOffsets } from '../ai/belief/BayesBelief';
import { DEFAULT_AGENT_TUNING } from '../ai/AgentTuning';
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
      expect(ownViewOffsets(snap, ov)).toBe(mine);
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
    expect(ownViewOffsets(o, ov)).toBe(ownViewOffsets(snap, ov));
    expect(drivers(BayesEvidence.of(o, TUNING)!)).toEqual(fromSnap);
  });
});
