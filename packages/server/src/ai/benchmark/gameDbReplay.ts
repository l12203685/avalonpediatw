/**
 * S1 (#424): canonical anonymous game_db.json -> ReplayGame, without
 * serialising or reparsing text. The database owns corrections and exclusions.
 * The optional games_cache join is memory-only; never export named replays.
 */
import { AVALON_CONFIG, type Role } from '@avalon/shared';
import {
  EVIL_ROLES, ROLE_CODE_ORDER, REPLAY_PLAYER_COUNT, isLakeChainValid,
  type Camp, type LakeAutoFix, type ReplayGame, type ReplayLake,
  type ReplayParseResult, type ReplayProposal, type ReplayQuest,
} from './sheetsReplay';
import { leaderSeatForProposal } from '../../services/sheetsGameRecordParser';

type Obj = Record<string, unknown>;
const obj = (x: unknown): Obj | null =>
  x !== null && typeof x === 'object' && !Array.isArray(x) ? x as Obj : null;
const list = (x: unknown): unknown[] => Array.isArray(x) ? x : [];
const str = (x: unknown): string => typeof x === 'string' ? x : '';
const seat = (x: unknown): number =>
  typeof x === 'string' && /^[0-9]$/.test(x) ? (Number(x) || 10) : 0;
const fail = (reason: string): ReplayParseResult => ({ ok: false, reason });
const N = REPLAY_PLAYER_COUNT;

/** Eligibility is shared by replay consumers, not by the stricter quiz policy. */
export function gameDbToReplay(value: unknown): ReplayParseResult {
  const row = obj(value);
  if (!row || !str(row.id).trim()) return fail('bad-row');
  if (row.kind !== 'real' || row.external) return fail('not-local-human');
  if (row.status !== 'ok' && row.status !== 'warn') return fail('bad-status');
  if (row.completed) return fail('inferred-completion');
  const raw = obj(row.game);
  if (!raw) return fail('unreadable');
  const code = str(raw.config);
  if (!/^[0-9]{6}$/.test(code) || new Set(code).size !== 6) return fail('bad-config');
  const rules = AVALON_CONFIG[N];
  const seatRoles = Array<Role>(N).fill('loyal');
  ROLE_CODE_ORDER.forEach((role, i) => { seatRoles[seat(code[i]) - 1] = role; });
  const rounds = list(raw.rounds);
  if (rounds.length < 3 || rounds.length > 5) return fail('bad-round-count');
  const proposals: ReplayProposal[] = [];
  const quests: ReplayQuest[] = [];
  let reds = 0;
  let blues = 0;
  for (let ri = 0; ri < rounds.length; ri++) {
    if (reds === 3 || blues === 3) return fail('after-decision');
    const round = ri + 1;
    const rd = obj(rounds[ri]);
    if (!rd) return fail('bad-round');
    const ps = list(rd.proposals);
    if (ps.length < 1 || ps.length > 5) return fail('bad-proposal-count');
    const size = rules.questTeams[ri];
    for (let pi = 0; pi < ps.length; pi++) {
      const p = obj(ps[pi]);
      if (!p || !Array.isArray(p.votes)) return fail('bad-proposal');
      const team = str(p.team);
      if (!/^[0-9]+$/.test(team) || team.length !== size || new Set(team).size !== size) {
        return fail('bad-team');
      }
      const teamSeats = [...team].map(seat);
      const plusSeats: number[] = [];
      const minusSeats: number[] = [];
      const seen = new Set<number>();
      for (const token of p.votes) {
        const text = str(token);
        // The canonical DB can retain combined runs such as 249+3-.
        // Support the same grammar as sheetsGameRecordParser, not just a
        // single group of digits and sign.
        if (!/^(?:[0-9]+[+-])+$/.test(text)) return fail('bad-vote-mark');
        for (const match of text.matchAll(/([0-9]+)([+-])/g)) {
          for (const digit of match[1]) {
            const s = seat(digit);
            if (seen.has(s) || (match[2] === '+' ? teamSeats.includes(s) : !teamSeats.includes(s))) {
              return fail('bad-vote-mark');
            }
            seen.add(s);
            (match[2] === '+' ? plusSeats : minusSeats).push(s);
          }
        }
      }
      // Keep the literal vote reconstruction. Inferred all-white votes are
      // not observations; forced votes are synthesised by replayObservation.
      const votes = Array.from({ length: N }, (_, i) =>
        teamSeats.includes(i + 1) ? !minusSeats.includes(i + 1) : plusSeats.includes(i + 1));
      const approveCount = votes.filter(Boolean).length;
      const forced = pi === 4;
      const wentOnMission = pi === ps.length - 1;
      const globalIndex = proposals.length;
      proposals.push({
        round, attempt: pi + 1, globalIndex,
        leaderSeat: leaderSeatForProposal(globalIndex, N),
        teamSeats, plusSeats, minusSeats, votes, approveCount, forced, wentOnMission,
        votesReliable: !forced && (wentOnMission ? approveCount * 2 > N : approveCount * 2 <= N),
      });
    }
    const mission = str(rd.mission);
    const teamSeats = proposals[proposals.length - 1].teamSeats;
    if (!/^[ox]+$/.test(mission) || mission.length !== size) return fail('bad-mission');
    const failCount = [...mission].filter(c => c === 'x').length;
    if (failCount > teamSeats.filter(s => EVIL_ROLES.has(seatRoles[s - 1])).length) {
      return fail('too-many-fails');
    }
    const failed = failCount >= rules.questFailsRequired[ri];
    quests.push({ round, teamSeats: [...teamSeats], successCount: size - failCount, failCount, failed });
    if (failed) reds++; else blues++;
  }
  if (reds !== 3 && blues !== 3) return fail('incomplete');
  const lakes: ReplayLake[] = [];
  if (!Array.isArray(raw.lakes)) return fail('bad-lakes');
  let previousRound = 0;
  for (const value of raw.lakes) {
    const lake = obj(value);
    const round = lake?.after;
    const holderSeat = seat(lake?.holder);
    const targetSeat = seat(lake?.target);
    if (typeof round !== 'number' || !Number.isInteger(round) ||
        round < 2 || round > 4 || round >= quests.length || round <= previousRound ||
        !holderSeat || !targetSeat || holderSeat === targetSeat) return fail('bad-lake');
    const c = str(lake?.claim);
    if (!['', '?', 'o', 'x'].includes(c)) return fail('bad-lake-claim');
    lakes.push({ round, holderSeat, targetSeat, claim: c === 'o' ? 'good' : c === 'x' ? 'evil' : null });
    previousRound = round;
  }
  const fixes: LakeAutoFix[] = [];
  for (const value of list(row.autoFixes)) {
    const f = obj(value);
    const to = seat(f?.to);
    const from = seat(f?.from);
    if (!f || f.kind !== 'lake_chain' || typeof f.lake !== 'number' ||
        !Number.isInteger(f.lake) || f.lake < 1 || f.lake > lakes.length ||
        (f.field !== 'holder' && f.field !== 'target') || !to || (!from && f.from !== '')) {
      return fail('bad-lake-fix');
    }
    fixes.push({ kind: 'lake_chain', lake: f.lake, field: f.field, from: from || null, to });
  }
  const outcome = str(raw.outcome);
  const rawKill = str(raw.assassination);
  const kill = seat(rawKill);
  let winner: Camp;
  let assassinTargetSeat: number | undefined;
  if (reds === 3) {
    if (outcome !== '三紅') return fail('outcome-mismatch');
    winner = 'evil';
  } else {
    if (kill) {
      if (EVIL_ROLES.has(seatRoles[kill - 1])) return fail('assassin-teammate');
      assassinTargetSeat = kill;
      winner = seatRoles[kill - 1] === 'merlin' ? 'evil' : 'good';
      if (outcome !== (winner === 'evil' ? '三藍死' : '三藍活')) return fail('outcome-mismatch');
    } else {
      if (rawKill !== '' && rawKill !== '?') return fail('bad-assassination');
      if (outcome === '三藍死') winner = 'evil';
      else if (outcome === '三藍活') winner = 'good';
      else return fail('outcome-mismatch');
    }
  }
  // No second repair pass: preserve the canonical DB's already-repaired
  // chain, including records whose table did not start at 0家.
  return { ok: true, game: {
    id: str(row.id), playerCount: N, seatRoles, names: Array<string>(N).fill(''),
    proposals, quests, lakes, lakeChainValid: isLakeChainValid(lakes, quests),
    ...(fixes.length ? { lakeAutoFixes: fixes } : {}), assassinTargetSeat, winner,
  } };
}

interface NameCandidate { id: string; names: string[] }
interface NameIndex { byFp: Map<string, NameCandidate[]>; ids: Set<string> }

/** Fingerprint parity with records_merge.row_fingerprint; 0家 sorts last. */
function cacheFingerprint(config: unknown, votes: unknown, missions: unknown): string | null {
  if (typeof config !== 'string' || !/^[0-9]{6}$/.test(config) ||
      !Array.isArray(votes) || typeof missions !== 'string') return null;
  const teams: string[] = [];
  for (const proposal of votes) {
    if (!Array.isArray(proposal) || typeof proposal[2] !== 'string' ||
        !/^[0-9]+$/.test(proposal[2])) return null;
    teams.push([...proposal[2]].sort((a, b) => seat(a) - seat(b)).join(''));
  }
  const cards: string[] = [];
  for (const cell of missions.split('|').filter(Boolean)) {
    const c = cell.toLowerCase();
    if (!/^[ox]+$/.test(c)) return null;
    cards.push('o'.repeat([...c].filter(x => x === 'o').length) +
      'x'.repeat([...c].filter(x => x === 'x').length));
  }
  return config + '|' + teams.join(',') + '|' + cards.join(',');
}

function indexNames(cache: unknown): NameIndex {
  const index: NameIndex = { byFp: new Map(), ids: new Set() };
  const doc = obj(cache);
  if (!doc || !Array.isArray(doc.fields) || !Array.isArray(doc.players) || !Array.isArray(doc.games)) return index;
  const fields = doc.fields;
  const at = (k: string): number => fields.indexOf(k);
  const keys = ['id', 'src', 'config', 'votes', 'missions', 'seats', 'cat'];
  if (keys.some(k => at(k) < 0)) return index;
  const players = doc.players;
  const cats = list(obj(doc.vocab)?.category);
  for (const row of doc.games) {
    if (!Array.isArray(row)) continue;
    const source = row[at('src')];
    if (source !== 0 && source !== 1) continue;
    const category = row[at('cat')];
    if (typeof category !== 'number' || cats[category] === '百科AI' || typeof cats[category] !== 'string') continue;
    const rawId = row[at('id')];
    if (typeof rawId !== 'string' && typeof rawId !== 'number') continue;
    const id = (source === 0 ? 'S' : '') + String(rawId);
    index.ids.add(id);
    const fp = cacheFingerprint(row[at('config')], row[at('votes')], row[at('missions')]);
    const seats = row[at('seats')];
    if (!fp || !Array.isArray(seats) || seats.length !== N) continue;
    const names = seats.map((i: unknown) => typeof i === 'number' && Number.isInteger(i) && i >= 0 ?
      str(players[i]).trim() : '');
    const candidates = index.byFp.get(fp) ?? [];
    candidates.push({ id, names });
    index.byFp.set(fp, candidates);
  }
  return index;
}

function namesFor(row: Obj, index: NameIndex): string[] | undefined {
  const fp = str(row.fp);
  const config = str(obj(row.game)?.config);
  if (!fp || !fp.startsWith(config + '|')) return undefined;
  const allowedIds = new Set<string>([str(row.id)]);
  const blockedIds = new Set<string>();
  for (const value of list(row.sources)) {
    const src = obj(value);
    if (!src) continue;
    if (src.wrong || src.superseded) blockedIds.add(str(src.id));
    else allowedIds.add(str(src.id));
  }
  const candidates = (index.byFp.get(fp) ?? []).filter(c => !blockedIds.has(c.id));
  const exact = candidates.filter(c => allowedIds.has(c.id));
  // A known ID with a different fingerprint is evidence of a mismatch,
  // not permission to attach the names of another row with this fingerprint.
  if (!exact.length && [...allowedIds].some(id => index.ids.has(id))) return undefined;
  const match = exact.length ? exact : candidates;
  // A fingerprint is not guaranteed unique. Ambiguity must leave names empty.
  return match.length === 1 ? [...match[0].names] : undefined;
}

export interface GameDbReplayLoad {
  games: ReplayGame[];
  rejected: Record<string, number>;
  /** Count of games joined to names, never names or source records. */
  named: number;
}

/** Caller may explicitly pass a cache in memory; default output is anonymous. */
export function loadGameDbReplays(doc: unknown, namesCache?: unknown): GameDbReplayLoad {
  const rows = obj(doc)?.games;
  if (!Array.isArray(rows)) throw new Error('Invalid game_db: missing games array');
  const index = indexNames(namesCache);
  const games: ReplayGame[] = [];
  const rejected: Record<string, number> = {};
  const ids = new Set<string>();
  let named = 0;
  for (const value of rows) {
    const row = obj(value);
    const r = gameDbToReplay(value);
    if (!r.ok) { rejected[r.reason] = (rejected[r.reason] ?? 0) + 1; continue; }
    if (ids.has(r.game.id)) throw new Error('Duplicate eligible game_db id');
    ids.add(r.game.id);
    const names = row && namesFor(row, index);
    if (names && names.some(Boolean)) { r.game.names = names; named++; }
    games.push(r.game);
  }
  return { games, rejected, named };
}

/**
 * Stable invariant-audit order: retain the oldest sheet IDs first rather
 * than following game_db's newest-first order, which changes nightly.
 * Do not reorder the general loader (other consumers may need DB order).
 */
export function orderReplayAuditGames(games: readonly ReplayGame[]): ReplayGame[] {
  const sheetId = (id: string): number | null => /^S[0-9]+$/.test(id) ? Number(id.slice(1)) : null;
  return [...games].sort((a, b) => {
    const x = sheetId(a.id);
    const y = sheetId(b.id);
    if (x !== null && y !== null && x !== y) return x - y;
    if ((x !== null) !== (y !== null)) return x !== null ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
