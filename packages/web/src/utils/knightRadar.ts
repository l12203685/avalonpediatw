/** Optional axis payloads from the public arena snapshot; validate each independently. */
export interface KnightRadarInput {
  blue?: unknown;
  red?: unknown;
  assassin?: unknown;
}

export type KnightRadarAxis = {
  key: 'blue' | 'red' | 'assassin';
  n: number | null;
  rate: number | null;
};

/** Win-rate difference and approximate 95% interval (percentage points), n = paired setups. */
export interface ArenaPaired {
  n: number;
  diff: number;
  low: number;
  high: number;
  complete: boolean;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function finite(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

function count(x: unknown): number | null {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : null;
}

function sideAxis(key: 'blue' | 'red', raw: unknown): KnightRadarAxis {
  const side = record(raw);
  const n = count(side?.seats);
  const rate = side?.winRate;
  return { key, n, rate: n !== null && n > 0 && finite(rate) && rate >= 0 && rate <= 1 ? rate : null };
}

export function knightRadarAxes(input: KnightRadarInput): KnightRadarAxis[] {
  const assassin = record(input.assassin);
  const tries = count(assassin?.tries);
  const hits = count(assassin?.hits);
  return [
    sideAxis('blue', input.blue),
    sideAxis('red', input.red),
    { key: 'assassin', n: tries, rate: tries !== null && tries > 0 && hits !== null && hits <= tries ? hits / tries : null },
  ];
}

export function parseRadarPaired(raw: unknown): ArenaPaired | undefined {
  const paired = record(raw);
  const all = record(paired?.all);
  const n = count(all?.n);
  const { diff, low, high } = all ?? {};
  // No interval at one or zero pairs; malformed/missing stats must not turn into 0 pp.
  // The producer's untruncated normal interval can extend beyond ±100 pp.
  if (n === null || n < 2 || !finite(diff) || Math.abs(diff) > 100 ||
      !finite(low) || !finite(high) || low > diff || diff > high) return undefined;
  return { n, diff, low, high, complete: paired?.complete === true };
}
