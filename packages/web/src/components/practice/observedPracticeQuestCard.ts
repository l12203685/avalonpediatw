// Projects one actual card from an already authorized history response. Nothing
// here grants access; the server's practice:history-get handler still owns that.
import type { PracticeTraceEntry, PracticeTracePayload } from '../../services/practice';

type ObservedCard = Pick<PracticeTraceEntry, 'round' | 'attempt'> & {
  seat: number;
  role: PracticeTraceEntry['botRole'];
  team: PracticeTraceEntry['botTeam'];
  card: NonNullable<PracticeTraceEntry['detail']['card']>;
};

const ROLE_TEAM: Record<ObservedCard['role'], ObservedCard['team']> = {
  merlin: 'good', percival: 'good', loyal: 'good',
  assassin: 'evil', morgana: 'evil', mordred: 'evil', oberon: 'evil', minion: 'evil',
};
const between = (n: number | undefined, min: number, max: number): n is number =>
  n !== undefined && Number.isSafeInteger(n) && n >= min && n <= max;
const unique = <T>(rows: T[], matches: (row: T) => boolean): T | undefined => {
  const found = rows.filter((row) => row != null && matches(row));
  return found.length === 1 ? found[0] : undefined;
};
const validTeam = (team: string[]): boolean => Array.isArray(team)
  && team.length > 0 && team.length <= 10
  && Array.from(team).every((id) => typeof id === 'string' && /^s(?:[1-9]|10)$/.test(id))
  && new Set(team).size === team.length;

export function isFinishedPracticeArchive(trace: PracticeTracePayload): boolean {
  return trace.history?.stored === true && trace.history.gameId === trace.roomId
    && between(trace.endedAt, 1, 8_640_000_000_000_000)
    && (trace.winner === 'good' || trace.winner === 'evil');
}

/**
 * Show the earliest verifiable recorded card (entry IDs increase as actions
 * commit). The quest's fail count is only a consistency check, never the source
 * of an individual's card. Unknown fields and conflicting records stay hidden.
 */
export function observedPracticeQuestCard(trace: PracticeTracePayload): ObservedCard | null {
  const sheet = trace.scoresheet;
  if (!isFinishedPracticeArchive(trace) || !Array.isArray(trace.entries) || !Array.isArray(trace.seats)
    || !Array.isArray(sheet?.voteHistory) || !Array.isArray(sheet.questHistory)) return null;

  const entries = trace.entries;
  const cards = entries.filter((row) => row?.kind === 'quest_card');
  const checked: Array<{ observed: ObservedCard; failCount: number; teamSize: number }> = [];
  for (const row of cards.filter((card) => between(card.id, 1, Number.MAX_SAFE_INTEGER)).sort((a, b) => a.id - b.id)) {
    const { round, attempt, botSeat: seat, source } = row;
    const card = row.detail?.card;
    if (!between(row.at, 1, trace.endedAt ?? 0) || !between(round, 1, 5) || !between(attempt, 1, 5) || !between(seat, 1, 10)
      || (source !== 'agent' && source !== 'fallback') || (card !== 'success' && card !== 'fail')
      || unique(entries, (entry) => entry.id === row.id) !== row
      || unique(cards, (entry) => entry.round === round && entry.botSeat === seat) !== row) continue;

    const seatKey = `s${seat}`;
    const actor = unique(trace.seats, (s) => s.seat === seat);
    if (!actor || actor.isBot !== true || actor.playerId !== seatKey
      || unique(trace.seats, (s) => s.playerId === seatKey) !== actor
      || !actor.role || !Object.prototype.hasOwnProperty.call(ROLE_TEAM, actor.role)
      || actor.role !== row.botRole || actor.team !== row.botTeam || actor.team !== ROLE_TEAM[actor.role]) continue;

    const proposal = unique(sheet.voteHistory, (v) => v.round === round && v.attempt === attempt);
    const approved = unique(sheet.voteHistory, (v) => v.round === round && v.approved === true);
    const quest = unique(sheet.questHistory, (q) => q.round === round);
    if (!proposal || proposal !== approved || !quest || !validTeam(proposal.team) || !validTeam(quest.team)
      || proposal.team.length !== quest.team.length || !proposal.team.every((id) => quest.team.includes(id))
      || !quest.team.includes(seatKey) || !between(quest.failCount, 0, quest.team.length)
      || (card === 'fail' && (actor.team !== 'evil' || quest.failCount === 0))
      || (card === 'success' && quest.failCount === quest.team.length)) continue;

    checked.push({
      observed: { round, attempt, seat, role: actor.role, team: actor.team, card },
      failCount: quest.failCount,
      teamSize: quest.team.length,
    });
  }

  // Even plausible individual rows may contradict one another in aggregate.
  // Do not choose any of that quest's rows if its checked cards exceed a total.
  const first = checked.find(({ observed, failCount, teamSize }) => {
    const sameRound = checked.filter((entry) => entry.observed.round === observed.round);
    const knownFails = sameRound.filter((entry) => entry.observed.card === 'fail').length;
    return knownFails <= failCount && sameRound.length - knownFails <= teamSize - failCount;
  });
  return first?.observed ?? null;
}
