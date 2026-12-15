import { decodeGamesDataset } from './dataset';
import { computeStats } from './filter/apply';
import { diffSections } from './parity';

const TOP_LEVEL_SECTIONS = [
  'overview', 'players', 'playerDetails', 'missions', 'rounds', 'captainAnalysis',
  'leaderboard', 'lake', 'seatOrder',
] as const;

/** The first cutover must produce exactly these existing fields. */
export const TS_CACHE_SECTION_PATHS = [
  ...TOP_LEVEL_SECTIONS, 'chemistry.outcomePair', 'featureStudies.L141',
] as const;

type CacheSectionPath = (typeof TS_CACHE_SECTION_PATHS)[number];
type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');
const isStringRecord = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string');

function isIsoDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export interface CacheSectionMismatch {
  section: CacheSectionPath;
  differences: number;
}

export class CacheCutoverMismatch extends Error {
  constructor(readonly mismatches: readonly CacheSectionMismatch[]) {
    super('TypeScript cache parity failed: ' + mismatches.map((m) => m.section + '=' + m.differences).join(', '));
    this.name = 'CacheCutoverMismatch';
  }
}

/**
 * Prepare a cache candidate from the synced game data and the same-run Python reference.
 * An unequal section, missing context, or batch mismatch stops the entire cutover.
 * The caller owns file writes; this does not mutate either input or print player data.
 */
export function buildTsCacheCandidate(rawDataset: unknown, reference: unknown): JsonRecord {
  if (!isRecord(reference) || !isRecord(reference.overview) || !isRecord(reference.leaderboard)
    || !isRecord(reference.players) || !isRecord(reference.chemistry) || !isRecord(reference.featureStudies)) {
    throw new Error('Missing analysis cache context');
  }
  const { overview, leaderboard, players, chemistry, featureStudies } = reference;
  const gamesKey = overview.gamesKey;
  if (typeof gamesKey !== 'string' || gamesKey.length === 0 || !isRecord(rawDataset) || rawDataset.key !== gamesKey) {
    throw new Error('Game dataset and analysis cache are from different batches');
  }
  const asOf = leaderboard.asOf;
  const aliases = players.aliases;
  const roster = chemistry.coWin;
  const features = featureStudies.features;
  if (!isIsoDay(asOf) || (aliases !== undefined && !isStringRecord(aliases))
    || !isRecord(roster) || !isStrings(roster.players)
    || (roster.rowLabels !== undefined && !isStrings(roster.rowLabels)) || !Array.isArray(features)) {
    throw new Error('Invalid analysis cache context');
  }
  const l141Indexes = features.flatMap((entry, index) => isRecord(entry) && entry.loopId === 'L141' ? [index] : []);
  if (l141Indexes.length !== 1) throw new Error('Expected exactly one featureStudies.L141');
  const [l141Index] = l141Indexes;
  const decoded = decodeGamesDataset(rawDataset, gamesKey);
  const result = computeStats(decoded, {
    asOf, aliases, chemistryRoster: { players: roster.players, rowLabels: roster.rowLabels },
  });
  const pairs: Array<[CacheSectionPath, unknown, unknown]> = [
    ...TOP_LEVEL_SECTIONS.map((key): [CacheSectionPath, unknown, unknown] => [key, reference[key], result[key]]),
    ['chemistry.outcomePair', chemistry.outcomePair, result.pairs.outcomePair],
    ['featureStudies.L141', features[l141Index], result.lakeClaim],
  ];
  const mismatches = pairs.flatMap(([section, expected, actual]) => {
    const { differences } = diffSections(expected, actual, section, 0);
    return differences ? [{ section, differences }] : [];
  });
  if (mismatches.length) throw new CacheCutoverMismatch(mismatches);

  return {
    ...reference,
    ...Object.fromEntries(TOP_LEVEL_SECTIONS.map((key) => [key, result[key]])),
    chemistry: { ...chemistry, outcomePair: result.pairs.outcomePair },
    featureStudies: { ...featureStudies, features: features.map((entry, i) => i === l141Index ? result.lakeClaim : entry) },
  };
}
