/**
 * AI騎士 擬合用的重播（從 `scripts/styleKnights.ts` 搬出來，讓伺服器「用我的練習局更新」也能用同一套）。
 *
 * 一個座位的決策點（派隊、投票、可確定的紅方任務牌、刺殺），每個決策點只給那個座位當時知道的東西
 * （第 1 關／人類 PR 量尺同一套 `buildReplayObservation`），之後照真人牌譜走。擲骰照種子（局號｜座位｜決策點），結果可重現。
 * 搬家時程式一字不改：真人局的擬合（每週重新擬合）結果和以前一樣。
 */
import { HeuristicAgent } from '../ai/HeuristicAgent';
import type { AgentTuning } from '../ai/AgentTuning';
import type { AgentAction, PlayerObservation } from '../ai/types';
import { pinnedQuestCard } from '../ai/benchmark/agreement';
import { campOf, type ReplayGame } from '../ai/benchmark/sheetsReplay';
import { buildReplayObservation, seatId, seatOfId } from '../ai/benchmark/replayObservation';
import type { SpotLite } from './styleKnights';

function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 同 agreement.ts 的種子寫法（D 的決策和 replaySeat 一樣）。 */
export function withSeed<T>(seed: string, fn: () => T): T {
  let s = fnv1a(seed);
  const original = Math.random;
  Math.random = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  try { return fn(); } finally { Math.random = original; }
}

export function redFailsBefore(game: ReplayGame, round: number): number {
  return game.quests.filter((q) => q.round < round && q.failed).length;
}

export interface SeatSpot { lite: SpotLite; attempt: number; human: string; obs: () => PlayerObservation; seedKey: string }

/** 一個座位的決策點（派隊、投票、可確定的紅方任務牌、刺殺）。觀察延遲建立。 */
export function seatSpots(game: ReplayGame, seat: number): SeatSpot[] {
  const out: SeatSpot[] = [];
  const role = game.seatRoles[seat - 1];
  let proposalIdx = 0;
  for (const quest of game.quests) {
    const round = quest.round;
    const redFails = redFailsBefore(game, round);
    for (; proposalIdx < game.proposals.length && game.proposals[proposalIdx].round === round; proposalIdx++) {
      const p = game.proposals[proposalIdx];
      const idx = proposalIdx;
      if (p.leaderSeat === seat) {
        out.push({
          lite: { type: 'team', role, round, redFails }, attempt: p.attempt,
          human: [...p.teamSeats].sort((a, b) => a - b).join(','),
          obs: () => buildReplayObservation(game, seat, { kind: 'team_select', proposal: idx }), seedKey: `team-${idx}`,
        });
      }
      if (!p.forced && p.votesReliable) {
        out.push({
          lite: { type: 'vote', role, round, redFails, onTeam: p.teamSeats.includes(seat) }, attempt: p.attempt,
          human: p.votes[seat - 1] ? 'approve' : 'reject',
          obs: () => buildReplayObservation(game, seat, { kind: 'team_vote', proposal: idx }), seedKey: `vote-${idx}`,
        });
      }
    }
    const pinned = pinnedQuestCard(game, round, seat);
    if (pinned !== null && campOf(role) === 'evil') {
      out.push({
        lite: { type: 'quest', role, round, redFails }, attempt: 0, human: pinned,
        obs: () => buildReplayObservation(game, seat, { kind: 'quest_vote', round }), seedKey: `quest-${round}`,
      });
    }
  }
  if (role === 'assassin' && game.assassinTargetSeat !== undefined) {
    out.push({
      lite: { type: 'assassinate', role, round: game.quests.length, redFails: redFailsBefore(game, 6) }, attempt: 0,
      human: String(game.assassinTargetSeat),
      obs: () => buildReplayObservation(game, seat, { kind: 'assassination' }), seedKey: 'assassinate',
    });
  }
  return out;
}

export function decide(agent: HeuristicAgent, sp: SeatSpot, game: ReplayGame, seat: number): string {
  const action: AgentAction = withSeed(`${game.id}|${seat}|${sp.seedKey}`, () => agent.act(sp.obs()));
  switch (sp.lite.type) {
    case 'team': return action.type === 'team_select' ? action.teamIds.map(seatOfId).sort((a, b) => a - b).join(',') : '';
    case 'vote': return action.type === 'team_vote' ? (action.vote ? 'approve' : 'reject') : '';
    case 'quest': return action.type === 'quest_vote' ? action.vote : 'success';
    case 'assassinate': return action.type === 'assassinate' ? String(seatOfId(action.targetId)) : '';
  }
}

/** 一個座位、一組開關（或一份 profile）→ 想要的決策點的機器人選擇。 */
export function replayWith(game: ReplayGame, seat: number, spots: SeatSpot[], tuning: AgentTuning, wants: (s: SpotLite) => boolean): Map<number, string> {
  const res = new Map<number, string>();
  const idxs = spots.map((s, i) => (wants(s.lite) ? i : -1)).filter((i) => i >= 0);
  if (idxs.length === 0) return res;
  const agent = new HeuristicAgent(seatId(seat), undefined, undefined, tuning);
  agent.onGameStart(buildReplayObservation(game, seat, { kind: 'team_select', proposal: 0 }));
  for (const i of idxs) res.set(i, decide(agent, spots[i], game, seat));
  return res;
}
