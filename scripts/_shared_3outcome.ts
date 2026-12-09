/**
 * Shared helpers for 3-outcome (三紅 / 三藍活 / 三藍死) re-cut analysis.
 * Loop 109-113 batch A — features re-cut by Edward 2026-04-25 directive.
 *
 * 3 outcomes:
 *   - three_red          : winReason === 'threeRed' (含 fiveRejections / hostCancelled)
 *   - three_blue_alive   : winReason === 'threeBlue_merlinAlive' (藍方任務勝 + 刺殺失敗)
 *   - three_blue_dead    : winReason === 'threeBlue_merlinKilled' (藍方任務勝 + 刺中梅林 → 紅勝)
 *
 * Read-only Firestore / 不動 production / 不跑 self-play / 不通知 Edward.
 */
import * as admin from 'firebase-admin';
import * as fs from 'fs';
import type {
  GameRecordV2,
  RolesV2,
  CampV2,
  WinReasonV2,
} from '../packages/shared/src/types/game_v2';

export type Outcome3 = 'three_red' | 'three_blue_alive' | 'three_blue_dead';

export const OUTCOME3_LABELS: Record<Outcome3, string> = {
  three_red: '三紅',
  three_blue_alive: '三藍活',
  three_blue_dead: '三藍死',
};

export const OUTCOME3_ORDER: Outcome3[] = ['three_red', 'three_blue_alive', 'three_blue_dead'];

export type RoleLabel =
  | 'merlin'
  | 'percival'
  | 'loyal'
  | 'assassin'
  | 'morgana'
  | 'mordred'
  | 'oberon'
  | 'unknown';

export const BLUE_ROLES = new Set<RoleLabel>(['merlin', 'percival', 'loyal']);
export const RED_ROLES = new Set<RoleLabel>(['assassin', 'morgana', 'mordred', 'oberon']);
export const ALL_TRACKED_ROLES: RoleLabel[] = [
  'merlin',
  'percival',
  'loyal',
  'assassin',
  'morgana',
  'mordred',
  'oberon',
];

export const ROLE_ZH: Record<RoleLabel, string> = {
  merlin: '梅',
  percival: '派',
  loyal: '忠',
  assassin: '刺',
  morgana: '娜',
  mordred: '德',
  oberon: '奧',
  unknown: '?',
};

export const STAGING_DIR = '/mnt/c/Users/admin/staging/selfplay';

export function initAdmin(): void {
  if (admin.apps.length > 0) return;
  const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!credsPath) throw new Error('GOOGLE_APPLICATION_CREDENTIALS not set.');
  const sa = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
  admin.initializeApp({
    credential: admin.credential.cert(sa),
    projectId: process.env.FIREBASE_PROJECT_ID ?? sa.project_id,
  });
}

export async function loadAllGames(pageSize = 500): Promise<GameRecordV2[]> {
  const fs1 = admin.firestore();
  const out: GameRecordV2[] = [];
  let last: FirebaseFirestore.QueryDocumentSnapshot<FirebaseFirestore.DocumentData> | null = null;
  for (;;) {
    let q = fs1.collection('games_v2').orderBy('playedAt', 'asc').limit(pageSize);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    for (const doc of snap.docs) out.push(doc.data() as GameRecordV2);
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < pageSize) break;
  }
  return out;
}

export function isRealGame(g: GameRecordV2): boolean {
  if (g.hasAI === true) return false;
  if (g.casual === true) return false;
  return true;
}

export function getPlayerCount(playerSeats: readonly string[]): number {
  let c = 0;
  for (const s of playerSeats) {
    if (s !== '') c++;
  }
  return c;
}

export function deriveRoleLabel(seat: number, roles: RolesV2, playerCount: number): RoleLabel {
  if (roles.merlin === seat) return 'merlin';
  if (roles.percival === seat) return 'percival';
  if (roles.assassin === seat) return 'assassin';
  if (roles.morgana === seat) return 'morgana';
  if (roles.mordred === seat) return 'mordred';
  if (roles.oberon === seat) return 'oberon';

  const splits: Record<number, { good: number; evil: number }> = {
    5: { good: 3, evil: 2 },
    6: { good: 4, evil: 2 },
    7: { good: 4, evil: 3 },
    8: { good: 5, evil: 3 },
    9: { good: 6, evil: 3 },
    10: { good: 6, evil: 4 },
  };
  if (!splits[playerCount]) return 'unknown';

  const haveMerlin = roles.merlin !== undefined;
  const havePercival = roles.percival !== undefined;
  const haveAssassin = roles.assassin !== undefined;
  const haveMorgana = roles.morgana !== undefined;
  const haveMordred = roles.mordred !== undefined;
  const haveOberon = roles.oberon !== undefined;

  let expected = 0;
  let assigned = 0;
  if (haveMerlin) assigned++;
  if (havePercival) assigned++;
  expected += 2;

  if (playerCount === 5 || playerCount === 6) {
    expected += 2;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
  } else if (playerCount === 7) {
    expected += 3;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
    if (haveOberon) assigned++;
  } else if (playerCount === 8 || playerCount === 9) {
    expected += 3;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
    if (haveMordred) assigned++;
  } else if (playerCount === 10) {
    expected += 4;
    if (haveAssassin) assigned++;
    if (haveMorgana) assigned++;
    if (haveMordred) assigned++;
    if (haveOberon) assigned++;
  }

  if (assigned === expected) return 'loyal';
  return 'unknown';
}

export function campOf(role: RoleLabel): CampV2 | null {
  if (BLUE_ROLES.has(role)) return 'good';
  if (RED_ROLES.has(role)) return 'evil';
  return null;
}

export function consensus(votes: ('approve' | 'reject')[]): 'approve' | 'reject' | null {
  if (votes.length === 0) return null;
  let a = 0;
  let r = 0;
  for (const v of votes) {
    if (v === 'approve') a++;
    else r++;
  }
  if (a > r) return 'approve';
  if (r > a) return 'reject';
  return null;
}

/**
 * Map a game's winReason to the 3-outcome categorization.
 *
 * fiveRejections + hostCancelled (rare) are folded into three_red since they award
 * the win to evil per V2 schema (winnerCamp will be 'evil' in those cases).
 */
export function outcome3Of(g: GameRecordV2): Outcome3 {
  const wr: WinReasonV2 = g.finalResult.winReason;
  if (wr === 'threeBlue_merlinAlive') return 'three_blue_alive';
  if (wr === 'threeBlue_merlinKilled') return 'three_blue_dead';
  // threeRed | fiveRejections | hostCancelled → three_red bucket
  return 'three_red';
}

/** Outcome counts for sanity-check at top of every report. */
export interface Outcome3Counts {
  three_red: number;
  three_blue_alive: number;
  three_blue_dead: number;
  total: number;
}

export function newOutcomeCounts(): Outcome3Counts {
  return { three_red: 0, three_blue_alive: 0, three_blue_dead: 0, total: 0 };
}

export function bumpOutcome(c: Outcome3Counts, o: Outcome3): void {
  c[o]++;
  c.total++;
}

export function pct(num: number, den: number): string {
  if (den === 0) return 'NA';
  return ((num / den) * 100).toFixed(2);
}

export function pctNum(num: number, den: number): number {
  if (den === 0) return 0;
  return (num / den) * 100;
}

export function nowTaipeiTs(): string {
  return new Date()
    .toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' })
    .replace(' ', ' ');
}

export function frontmatter(opts: {
  loopIter: number;
  feature: string;
  scriptPath: string;
  scriptRunStartMs: number;
  outcomeCounts: Outcome3Counts;
  totalRealGamesLoaded: number;
}): string {
  const ts = nowTaipeiTs();
  const dur = ((Date.now() - opts.scriptRunStartMs) / 1000).toFixed(1);
  return `---
ts: ${ts} +08
loop_iter: ${opts.loopIter}
self_initiated: false
dispatcher: main_session_gm_batch_a
edward_directive: real_games_features_3outcome_recut_2026-04-25
feature: ${opts.feature}
data_source: firestore_games_v2
script: ${opts.scriptPath}
script_run_ts: ${ts} +08
script_run_duration_sec: ${dur}
total_real_games_loaded: ${opts.totalRealGamesLoaded}
three_outcome_counts:
  three_red: ${opts.outcomeCounts.three_red}
  three_blue_alive: ${opts.outcomeCounts.three_blue_alive}
  three_blue_dead: ${opts.outcomeCounts.three_blue_dead}
  total: ${opts.outcomeCounts.total}
session: hineko GM batch A loop ${opts.loopIter}
---

`;
}
