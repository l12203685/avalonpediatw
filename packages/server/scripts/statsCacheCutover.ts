/**
 * Offline parity gate for the first 11 TypeScript-owned cache sections.
 * Usage: pnpm exec tsx packages/server/scripts/statsCacheCutover.ts GAMES_JSON PYTHON_CACHE_JSON [NEW_OUTPUT_JSON]
 * Omit output to check only. No existing file can be overwritten.
 */
import { readFileSync, writeFileSync } from 'fs';
import { buildTsCacheCandidate, CacheCutoverMismatch, TS_CACHE_SECTION_PATHS } from '@avalon/shared/stats';

function readJson(input: string): unknown {
  return JSON.parse(readFileSync(input, 'utf8')) as unknown;
}

const [dataset, reference, output, ...extra] = process.argv.slice(2);
if (!dataset || !reference || extra.length) {
  console.error('Usage: statsCacheCutover.ts GAMES_JSON PYTHON_CACHE_JSON [NEW_OUTPUT_JSON]');
  process.exitCode = 2;
} else {
  try {
    const candidate = buildTsCacheCandidate(readJson(dataset), readJson(reference));
    if (output) writeFileSync(output, JSON.stringify(candidate) + '\n', { encoding: 'utf8', flag: 'wx' });
    console.log('TypeScript cache parity: ' + TS_CACHE_SECTION_PATHS.length + ' sections matched');
  } catch (error) {
    // Do not echo file contents or parse errors from public jobs.
    console.error(error instanceof CacheCutoverMismatch
      ? error.message : 'TypeScript cache cutover failed (input, batch, or output invalid)');
    process.exitCode = 1;
  }
}
