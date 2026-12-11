/**
 * Read-only CLI: export unified AI learning corpus stats & JSONL for weekly knight fitting.
 *
 * Usage:
 *   pnpm --filter @avalon/server exec tsx scripts/exportLearningCorpus.ts --stats
 *   pnpm --filter @avalon/server exec tsx scripts/exportLearningCorpus.ts --source practice_table --limit 500 > corpus.jsonl
 *
 * Reads from:
 *   1. Supabase `game_events` (event_type = 'ai_learning_corpus') when SUPABASE_URL + SUPABASE_SERVICE_KEY are set
 *   2. Private GitHubJsonFile fallback (`bot-state/ai-learning-corpus.json`) when GITHUB_ACCOUNTS_TOKEN + GITHUB_ACCOUNTS_REPO are set
 */

import { getSupabaseClient, isSupabaseReady } from '../src/services/supabase';
import { GitHubJsonFile } from '../src/bots/conceptDaily/store';
import {
  corpusGitHubConfig,
  type LearningCorpusRecord,
  type LearningCorpusSource,
} from '../src/services/aiLearningCorpus';

const VALID_SOURCES: readonly LearningCorpusSource[] = [
  'self_play',
  'practice_table',
  'ai_room',
  'sim_group',
  'spot_quiz',
];

function parseArgs(argv: string[]): {
  statsOnly: boolean;
  source?: LearningCorpusSource;
  limit: number;
} {
  let statsOnly = false;
  let source: LearningCorpusSource | undefined;
  let limit = 1000;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--stats') statsOnly = true;
    else if (a === '--source' && argv[i + 1]) {
      const s = argv[++i] as LearningCorpusSource;
      if (VALID_SOURCES.includes(s)) source = s;
    } else if (a === '--limit' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n > 0) limit = Math.min(20_000, Math.floor(n));
    }
  }
  return { statsOnly, source, limit };
}

async function loadFromSupabase(source: LearningCorpusSource | undefined, limit: number): Promise<LearningCorpusRecord[]> {
  const db = getSupabaseClient();
  if (!db) return [];
  let q = db
    .from('game_events')
    .select('event_data')
    .eq('event_type', 'ai_learning_corpus')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (source) q = q.eq('actor_id', source);
  const { data, error } = await q;
  if (error || !data) {
    console.error(`[exportLearningCorpus] Supabase query error: ${error?.message ?? 'empty'}`);
    return [];
  }
  return data
    .map((row) => (row as { event_data?: unknown }).event_data as LearningCorpusRecord | undefined)
    .filter((r): r is LearningCorpusRecord => !!r && typeof r.recordId === 'string');
}

async function loadFromGitHub(source: LearningCorpusSource | undefined, limit: number): Promise<LearningCorpusRecord[]> {
  const cfg = corpusGitHubConfig();
  if (!cfg) return [];
  const file = new GitHubJsonFile(cfg, fetch, 10_000);
  const res = await file.read();
  const rawRecords = (res?.json as { records?: unknown } | null)?.records;
  if (!Array.isArray(rawRecords)) return [];
  let records = rawRecords.filter(
    (r): r is LearningCorpusRecord => !!r && typeof (r as LearningCorpusRecord).recordId === 'string',
  );
  if (source) records = records.filter((r) => r.source === source);
  return records.slice(-limit);
}

async function main(): Promise<void> {
  const { statsOnly, source, limit } = parseArgs(process.argv.slice(2));

  let backend: 'supabase' | 'github' | 'none' = 'none';
  let records: LearningCorpusRecord[] = [];

  if (isSupabaseReady()) {
    backend = 'supabase';
    records = await loadFromSupabase(source, limit);
  } else if (corpusGitHubConfig()) {
    backend = 'github';
    records = await loadFromGitHub(source, limit);
  }

  if (statsOnly) {
    const bySource: Record<LearningCorpusSource, { records: number; decisions: number }> = {
      self_play: { records: 0, decisions: 0 },
      practice_table: { records: 0, decisions: 0 },
      ai_room: { records: 0, decisions: 0 },
      sim_group: { records: 0, decisions: 0 },
      spot_quiz: { records: 0, decisions: 0 },
    };
    let totalDecisions = 0;
    for (const r of records) {
      if (bySource[r.source]) {
        bySource[r.source].records += 1;
        bySource[r.source].decisions += r.decisions.length;
      }
      totalDecisions += r.decisions.length;
    }
    console.log(JSON.stringify({
      backend,
      totalRecords: records.length,
      totalDecisions,
      bySource,
    }, null, 2));
    return;
  }

  for (const r of records) {
    process.stdout.write(`${JSON.stringify(r)}\n`);
  }
}

main().catch((err) => {
  console.error('[exportLearningCorpus] fatal:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
