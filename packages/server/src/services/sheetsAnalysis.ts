/**
 * Analysis Cache Service
 *
 * Serves pre-computed Avalon game analysis from analysis_cache.json.
 * Zero parsing at runtime -- just JSON.parse and return.
 *
 * Cache is generated locally by generate_cache.py, committed to repo,
 * and deployed as a static file. Render free tier (512MB) handles this fine.
 */

import path from 'path';
import fs from 'fs';
import { findSamePlayerName, playerNameKey, playerOutcomeBlocks } from '@avalon/shared';
import type { OutcomeCounts, PlayerAliases, PlayerOutcomeBlocks, PlayerOutcomeSource, PlayerVoting } from '@avalon/shared';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PlayerStats {
  voting?: PlayerVoting;
  name: string;
  totalGames: number;
  winRate: number;
  /**
   * LEGACY (the 2026-04-26 rebuild): ≈ the player's own 任務結算 win rate, NOT the owner's
   * 角色理論勝率. Kept unchanged because FirestoreLeaderboard's ELO bonus reads it; the
   * correct theory rates are in `theory` (schemaVersion 3).
   */
  roleTheory: number;
  /** LEGACY: always 0. See `theory`. */
  positionTheory: number;
  redWin: number;
  blueWin: number;
  red3Red: number;
  redMerlinDead: number;
  redMerlinAlive: number;
  blue3Red: number;
  blueMerlinDead: number;
  blueMerlinAlive: number;
  roleWinRates: Record<string, number>;
  roleDistribution: Record<string, number>;
  redRoleRate: number;
  blueRoleRate: number;
  seatWinRates: Record<string, number>;
  seatRedWinRates: Record<string, number>;
  seatBlueWinRates: Record<string, number>;
  rawRoleGames: Record<string, number>;
  rawRedWins: number;
  rawBlueWins: number;
  rawTotalWins: number;
  rawRedGames: number;
  rawBlueGames: number;
  /**
   * Raw three-outcome counts per side (written by generate_cache.py since the
   * 三結果 rebuild; absent in older caches). `withFinalFields` derives the
   * two-stage fields below from these when the cache predates them.
   */
  rawRedThreeRed?: number;
  rawRedMerlinDead?: number;
  rawRedMerlinAlive?: number;
  rawBlueThreeRed?: number;
  rawBlueMerlinDead?: number;
  rawBlueMerlinAlive?: number;
  /**
   * Edward 2026-04-27 — per-seat three-outcome distribution of the player's OWN
   * games in that seat (keys "1".."9", "0"). Only served when the cache says so
   * (players.seatOutcomesSource === "games", generate_cache.py since 2026-10-13):
   * older caches hold the overall split projected onto every player — the same
   * 三紅 45.5 % for everyone — and the accessors drop it. UI hides it when missing.
   */
  seatOutcomes?: Record<string, OutcomeBreakdown>;

  // --- Two-stage outcome contract (docs/stats/two_stage_outcome.md, 2026-10-12) ---
  // 任務結算 = 三紅 vs 三藍; 刺殺結算 = 三藍局是否刺中梅林;
  // 最終: 紅勝 = 三紅 + 三藍死, 藍勝 = 三藍活.
  // The legacy fields above (winRate / redWin / blueWin / roleWinRates /
  // seat*WinRates / roleTheory) keep the 任務結算 meaning (三藍死 counts as a
  // blue win) and are never reinterpreted; the theory rates are in `theory`.
  // Optional because a cache produced before schemaVersion 2 lacks them; the
  // served players always go through `withFinalFields`, which fills in every
  // field it can compute from the raw counts.

  /** (紅方場三紅 + 紅方場三藍死 + 藍方場三藍活) / 總場數, %. */
  finalWinRate?: number;
  /** (三紅 + 三藍死) / 紅方場數, %. 0 when the player never played red. */
  finalRedWinRate?: number;
  /** 三藍活 / 藍方場數, %. 0 when the player never played blue. */
  finalBlueWinRate?: number;
  /** (紅方場三紅 + 藍方場三藍死 + 藍方場三藍活) / 總場數, % — the old `winRate` semantics. */
  missionWinRate?: number;
  /** 藍方場且到達三藍時 三藍活 / (三藍活 + 三藍死), %; 0 when the denominator is 0 (see rawBlueThreeBlue). */
  merlinSurvivalRate?: number;
  /** Denominator of merlinSurvivalRate: 藍方場到達三藍的場數. */
  rawBlueThreeBlue?: number;
  /** Per-role final win rate (紅角 = 三紅 + 三藍死; 藍角 = 三藍活). Generator only. */
  roleFinalWinRates?: Record<string, number>;
  /** Σ_角色 本人該角色出現比例 × 全體該角色最終勝率. null when it cannot be computed. */
  expectedFinalWinRate?: number | null;
  /** finalWinRate − expectedFinalWinRate (may be negative). null when it cannot be computed; shown as "—". */
  excessWinRate?: number | null;
  /** Earliest / latest parsed game date, YYYY-MM-DD; "" when unknown. Generator only. */
  firstPlayed?: string;
  lastPlayed?: string;
  /**
   * schemaVersion 4 (2026-10-14): career 三紅 / 三藍死 / 三藍活 counts per role (every role, zeros
   * included) — what the conditional outcome blocks per role are computed from
   * (@avalon/shared outcomeBlocks / playerOutcomeBlocks). Absent in older caches.
   */
  roleOutcomes?: Record<string, OutcomeCounts>;
  /**
   * Theory win rates (schemaVersion 3, Edward 2026-10-13; windows reworked in schemaVersion 4,
   * 2026-10-14). Absent in older caches: readers show "—", never the legacy roleTheory in its place.
   */
  theory?: PlayerTheory;
}

/**
 * 角色理論勝率 = Σ 抽到該角色的機率（忠臣 4/10、其他角色各 1/10）× 本人該角色最終勝率；
 * 位置理論勝率 = Σ 1/10 × 本人該位置最終勝率 — over one window of the player's own games.
 * A role / seat with fewer than LEADERBOARD_CONFIG.theoryMinCellGames games in the window
 * (5 since 2026-10-14; caches written before were computed with 3 — read the cache's
 * theoryConfig / leaderboard.config, never assume) is topped up to that many at the
 * population's final win rate (sparseRoles /
 * sparseSeats count those cells). docs/stats/two_stage_outcome.md「理論勝率」.
 */
export interface PlayerTheoryWindow {
  /** Window size N (last N games); 0 = career. */
  window: number;
  /** Games actually in the window (fewer than `window` when the player has fewer). */
  games: number;
  roleTheory: number;
  positionTheory: number;
  finalWinRate: number;
  /** First / last dated game of the window, YYYY-MM-DD ("" when undated). */
  from: string;
  to: string;
  sparseRoles: number;
  sparseSeats: number;
  /**
   * `career` only, caches since 2026-10-28: 整體理論 = Σ P(role) × P(seat) × the career final win rate as
   * that role in that seat (70 cells topped up from overview.roleSeatFinalWinRates), how many cells were
   * topped up and the population's share of it (%).
   */
  overallTheory?: number;
  sparseCells?: number;
  populationShare?: number;
}

/** One role's cell of players[].theory.roleWindows. */
export interface PlayerRoleWindowCell {
  /** Games used: the player's last min(window, games as the role) games as the role. */
  games: number;
  /** Final wins among them. */
  wins: number;
  /** K_r: roleWindowGames (10) for a special role, loyalWindowGames (40) for 忠臣. */
  window: number;
  /** The cell's final win % that went into the sum (topped up when games < theoryMinCellGames). */
  rate: number;
}

/**
 * players[].theory.roleWindows (schemaVersion 4): 角色理論 over each role's own last K_r games
 * (Edward 2026-10-14: a special role comes up about once in 10 games, so a last-N-games window
 * holds too few of it). fullWindows = every role has K_r games — any role-theory ranking needs it.
 */
export interface PlayerRoleWindows {
  roleTheory: number;
  fullWindows: boolean;
  /** Σ games used (100 with full windows: 6 × 10 + 40). */
  games: number;
  sparseRoles: number;
  from: string;
  to: string;
  roles: Record<string, PlayerRoleWindowCell>;
}

/**
 * players[].theory — schemaVersion 4: `roleWindows` (角色理論), `last<N>` for N in
 * leaderboard.config.theoryWindows (= mainGames, 100: 位置理論) and `career` (整體理論 = its
 * roleTheory). schemaVersion 3 had `last100`, `last50` and `career`. Readers go through
 * theoryLastWindows() instead of assuming the last-N keys.
 */
export interface PlayerTheory {
  roleWindows?: PlayerRoleWindows;
  last100?: PlayerTheoryWindow;
  /** schemaVersion 3 only. */
  last50?: PlayerTheoryWindow;
  career?: PlayerTheoryWindow;
  [key: string]: PlayerTheoryWindow | PlayerRoleWindows | undefined;
}

/**
 * The `last<N>` windows of players[].theory, largest N first (whatever N the generator used; a
 * schemaVersion-4 cache has only last100 — roleWindows is not one of them).
 */
export function theoryLastWindows(theory: PlayerTheory | null | undefined): PlayerTheoryWindow[] {
  if (!theory || typeof theory !== 'object') return [];
  return Object.entries(theory)
    .filter((e): e is [string, PlayerTheoryWindow] => /^last\d+$/.test(e[0]) && !!e[1] && typeof e[1] === 'object')
    .map(([, w]) => w)
    .filter((w) => typeof w.window === 'number' && w.window > 0)
    .sort((a, b) => b.window - a.window);
}

/**
 * overview.theoryConfig (schemaVersion 3): the generator's settings the readers word the
 * theory rates with, so a changed LEADERBOARD_CONFIG never leaves stale text behind.
 */
export interface TheoryConfig {
  /** Sparse-cell top-up threshold; 0 = off. */
  theoryMinCellGames: number;
  /** players[].theory last-N windows: [mainGames] (schemaVersion 3: [mainGames, shortGames]). */
  theoryWindows: number[];
  /** 位置理論 window and career-games floor (schemaVersion 3: also the role-theory window). */
  mainGames: number;
  /** "Active" = a game in the last N days. */
  activeDays: number;
  /** schemaVersion 4: K_r per role (special roles 10, 忠臣 40) — the 角色理論 windows. */
  roleWindowGames?: Record<string, number>;
  /** schemaVersion 4: the 位置理論 window (= mainGames). */
  positionGames?: number;
  /** schemaVersion 4: career games the 整體理論 ranking needs (250). */
  overallMinGames?: number;
}

export interface ChemistryMatrix {
  players: string[];
  /**
   * Optional row labels (from the spreadsheet's first column of each row).
   * When present, the UI should use this for row headers instead of
   * `players` — the two arrays only align when the sheet is symmetric.
   * Older caches without this field fall back to `players`.
   */
  rowLabels?: string[];
  values: (number | null)[][];
  /**
   * Edward 2026-04-27 — outcomePair matrix only.
   * Optional aux matrices used to render the three-outcome split tooltip.
   * `values` holds threeRedPct; `threeBlueDeadPct` / `threeBlueAlivePct`
   * carry the remaining two outcomes for each pair cell.
   */
  threeBlueDeadPct?: (number | null)[][];
  threeBlueAlivePct?: (number | null)[][];
  /** outcomePair only: games the pair played together (null = none / self). */
  games?: (number | null)[][];
  /** outcomePair only: "games" = counted from the game log (OUTCOME_SOURCE_GAMES). */
  source?: string;
}

export interface ChemistryData {
  coWin: ChemistryMatrix;
  coLose: ChemistryMatrix;
  winCorr: ChemistryMatrix;
  coWinMinusLose: ChemistryMatrix;
  /**
   * Edward 2026-04-27 — 5th matrix added to the deep-analytics chemistry tab:
   * each pair's 三紅 / 三藍死 / 三藍活 split over the games they played together.
   * Served only when `source === "games"` (generate_cache.py since 2026-10-13);
   * older caches projected the overall split onto every pair (45.5 % in every
   * cell) and getChemistry() drops it, so the UI hides the matrix.
   */
  outcomePair?: ChemistryMatrix;
}

/**
 * Three-outcome breakdown — Edward 2026-04-26 spec:
 * fixed display order: 三紅 → 三藍死 → 三藍活
 * Pct values sum to ~100% (互斥). Used for any subset of games.
 */
export interface OutcomeBreakdown {
  threeRed: number;
  threeBlueDead: number;
  threeBlueAlive: number;
  threeRedPct: number;
  threeBlueDeadPct: number;
  threeBlueAlivePct: number;
}

/** 任務結算: 三紅 = 紅方, 三藍 (死或活) = 藍方. */
export interface MissionStageSummary {
  games: number;
  threeRed: number;
  threeBlue: number;
  redPct: number;
  bluePct: number;
}

/** 刺殺結算 — only the 三藍 games: 三藍死 = 刺中, 三藍活 = 沒刺中. */
export interface AssassinationStageSummary {
  games: number;
  merlinKilled: number;
  merlinSurvived: number;
  killPct: number;
  survivePct: number;
}

/** 最終: 紅勝 = 三紅 + 三藍死, 藍勝 = 三藍活. */
export interface FinalOutcomeSummary {
  games: number;
  redWins: number;
  blueWins: number;
  redPct: number;
  bluePct: number;
}

/** One 7-day window of overview.weekly (dates YYYY-MM-DD, both ends included). */
export interface WeeklyOutcomeCounts {
  from: string;
  to: string;
  /** Games dated in the window (any result). */
  games: number;
  threeRed: number;
  threeBlueDead: number;
  threeBlueAlive: number;
}

export interface WeeklyOutcomes extends WeeklyOutcomeCounts {
  /** The last game date in the cache (「本週無新局（資料至 12/10）」); null without dated games. */
  dataThrough?: string | null;
  prev?: WeeklyOutcomeCounts;
}

export interface OverviewData {
  totalGames: number;
  totalPlayers: number;
  /** 任務結算 red share (三紅 / all), % — legacy meaning, kept. */
  redWinRate: number;
  /** 任務結算 blue share (三藍死 + 三藍活) / all, % — legacy meaning, kept. */
  blueWinRate: number;
  /** 三藍局刺中率, %. */
  merlinKillRate: number;
  outcomeBreakdown: OutcomeBreakdown;
  topPlayersByTheory: Array<{ name: string; roleTheory: number; winRate: number; games: number }>;
  topPlayersByGames: TopPlayerByGames[];
  /**
   * Two-stage outcome contract (schemaVersion 2, docs/stats/two_stage_outcome.md).
   * All optional: a cache written before the contract has none of them and the
   * consumers derive what they need from `outcomeBreakdown` / the legacy rates.
   */
  schemaVersion?: number;
  missionStage?: MissionStageSummary;
  assassinationStage?: AssassinationStageSummary;
  final?: FinalOutcomeSummary;
  /** 全體 per-role final win rate, % (紅角 = 三紅 + 三藍死; 藍角 = 三藍活). */
  roleFinalWinRates?: Record<string, number>;
  /** 全期 excess-win-rate ranking (kept for older readers; no longer shown by the site or the bots). */
  topPlayersByExcess?: Array<{ name: string; excessWinRate: number; finalWinRate: number; games: number }>;
  /** schemaVersion 3: population final win rate per seat, keys "1".."10" (positionTheory's top-up). */
  seatFinalWinRates?: Record<string, number>;
  /** Population final win rate per role and seat ({role: {"1".."10": %}}; 整體理論's top-up). */
  roleSeatFinalWinRates?: Record<string, Record<string, number>>;
  /**
   * All-time 角色理論 ranking (active or not). schemaVersion 4: everyone with full role windows,
   * ranked by theory.roleWindows.roleTheory (`games` = games in the role windows, 100;
   * positionTheory / finalWinRate = the last mainGames games; overallTheory = career 整體理論, role × seat since 2026-10-28).
   * schemaVersion 3: ≥ mainGames career games, the roleTheory of the last mainGames games.
   */
  topPlayersByRoleTheory?: TheoryRankingRow[];
  /** schemaVersion 3: the theory settings (top-up threshold, windows) the site words its notes with. */
  theoryConfig?: TheoryConfig;
  /** schemaVersion 4: ≥ mainGames (100) career games, by the 位置理論 of the last mainGames games (all-time). */
  topPlayersByPositionTheory?: PositionTheoryRankingRow[];
  /** schemaVersion 4: ≥ overallMinGames (250) career games, by 整體理論 (all-time; since 2026-10-28 role × seat, before the career role theory). */
  topPlayersByOverallTheory?: OverallTheoryRankingRow[];
  /**
   * 複合篩選：同一次產生的每局資料集批次鍵；端點只提供與分析快取批次相同的資料集。
   */
  gamesKey?: string;
  /**
   * schemaVersion 5 (週報 2026-12-21, generate_cache.compute_weekly_outcomes): games and outcomes dated in the
   * 7 days ending on leaderboard.asOf, and the 7 days before (`prev`). Older caches: absent.
   */
  weekly?: WeeklyOutcomes;
  /**
   * Edward 2026-04-27 — `outcomes` (per-seat 三結果 distribution) and
   * `roles[].outcomes` (per-role 三結果 distribution) added so the deep
   * analytics overview tooltip can show the seat outcome split. Optional for
   * cache backward compatibility.
   */
  seatPositionWinRates: Array<{
    seat: string;
    overallWinRate: number;
    totalGames: number;
    outcomes?: OutcomeBreakdown;
    roles: Array<{ role: string; winRate: number; games: number; outcomes?: OutcomeBreakdown }>;
  }>;
}

/** overview.topPlayersByGames row; outcomes / redGames / blueGames since schemaVersion 4. */
export interface TopPlayerByGames {
  name: string;
  games: number;
  winRate: number;
  /** The player's games by 結果 (either side). */
  outcomes?: OutcomeCounts;
  redGames?: number;
  blueGames?: number;
}

/** overview.topPlayersByRoleTheory row (see OverviewData.topPlayersByRoleTheory for the windows). */
export interface TheoryRankingRow {
  name: string;
  roleTheory: number;
  positionTheory: number;
  /** schemaVersion 4: 整體理論 (since 2026-10-28 the career role × seat theory; before, the career role theory). */
  overallTheory?: number;
  finalWinRate: number;
  games: number;
  careerGames: number;
}

/** overview.topPlayersByPositionTheory row (the last mainGames games). */
export interface PositionTheoryRankingRow {
  name: string;
  positionTheory: number;
  finalWinRate: number;
  games: number;
  careerGames: number;
}

/** overview.topPlayersByOverallTheory row (the whole career). */
export interface OverallTheoryRankingRow {
  name: string;
  overallTheory: number;
  positionTheory: number;
  finalWinRate: number;
  games: number;
  careerGames: number;
}

// ---------------------------------------------------------------------------
// Leaderboard (cache section `leaderboard`, docs/stats/two_stage_outcome.md)
// ---------------------------------------------------------------------------
// Computed entirely by generate_cache.py (LEADERBOARD_CONFIG); the server only
// reads it. Boards are identified by a fixed `id`; a board the generator could
// not build (rows would be empty) is omitted from `boards` altogether.
// Since schemaVersion 3 (Edward 2026-10-13) every board carries `metric` and is
// computed over each player's own last N games; a cache written before that has
// excess-win-rate boards without `metric` — readers treat those as "not yet
// regenerated" (see isTheoryBoard) instead of printing excess.

/**
 * Board ids: the current generator's (schemaVersion 4), then last50 (schemaVersion 3 only) and the
 * pre-2026-10-13 ones (online / recent) older caches may carry.
 */
export type LeaderboardBoardId =
  | 'main' | 'position' | 'overall' | 'theory' | 'improved' | 'assassin' | 'newcomers' | 'roleTitles'
  | 'last50' | 'online' | 'recent';

/** What a board's `value` is. Absent on boards written before 2026-10-13 (excess). */
export type LeaderboardMetric =
  | 'roleTheory' | 'positionTheory' | 'overallTheory' | 'roleTheoryDelta' | 'hitRate' | 'finalWinRate';

export interface LeaderboardRow {
  rank: number;
  name: string;
  /**
   * schemaVersion 5 (週報): the row's rank on the same board a week earlier (leaderboard_history.json snapshot
   * of LeaderboardSection.prevAsOf); null = not on that board then; absent = no snapshot (older cache).
   */
  prevRank?: number | null;
  /**
   * The board's sort value: main / newcomers (/ last50) = roleTheory; position = positionTheory;
   * overall = overallTheory; improved = the roleTheory difference (role windows now − the windows
   * before them); assassin = 刺中率; roleTitles = that role's final win rate over the last N games in
   * it. (Pre-2026-10-13 boards: the shrunk excess win rate.)
   */
  value: number;
  // schemaVersion 4: main / newcomers — roleTheory over the per-role windows, positionTheory and
  // finalWinRate over the last mainGames games (newcomers: all games), overallTheory = career role
  // theory; position — positionTheory / finalWinRate of the last mainGames games; overall —
  // overallTheory / positionTheory / finalWinRate of the career. schemaVersion 3: every number over
  // the board's window of the player's games.
  roleTheory?: number;
  positionTheory?: number;
  /** schemaVersion 4: 整體理論 (since 2026-10-28 role × seat over the career; before, the career role theory); null on the theory board below overallMinGames career games. */
  overallTheory?: number | null;
  /** Final win rate within the window, %. */
  finalWinRate?: number;
  /**
   * 2026-10-28 (main / position / overall / theory / newcomers), over the same games as finalWinRate:
   * 任務勝率 = their camp won the missions (red 三紅, blue 三藍), split by side; 刺殺勝率 = over the
   * threeBlueGames 三藍 games only (red: Merlin killed, blue: Merlin survived); null without such games.
   */
  missionWinRate?: number;
  missionRedWinRate?: number | null;
  missionBlueWinRate?: number | null;
  assassinWinRate?: number | null;
  threeBlueGames?: number;
  /** theory board: games in the role windows, and whether every role window is full. */
  roleGames?: number;
  fullWindows?: boolean;
  /** overall / theory: role × seat cells topped up (of 70) and the population's share of 整體理論 (%). */
  sparseCells?: number | null;
  populationShare?: number | null;
  /** All of the player's games (main / last50 / improved / assassin / newcomers). */
  careerGames?: number;
  /** First / last dated game of the window, YYYY-MM-DD. */
  from?: string;
  to?: string;
  /** Cells topped up with the population rate (role cells of 7, seat cells of 10). */
  sparseRoles?: number;
  sparseSeats?: number;
  /**
   * Games in the window (assassin: assassinations; roleTitles: games in that role). schemaVersion 4
   * main / newcomers: games in the per-role windows (at most K_r per role), so a newcomer with more
   * than K_r games in a role has fewer than careerGames — print careerGames as "their games".
   */
  games: number;
  // improved
  recentRoleTheory?: number;
  priorRoleTheory?: number;
  recentFinalWinRate?: number;
  priorFinalWinRate?: number;
  recentGames?: number;
  priorGames?: number;
  // assassin
  hits?: number;
  attempts?: number;
  // newcomers
  firstPlayed?: string;
  /** The day the player first reached newcomerMinGames games (Edward 2026-10-26: newcomers go by it). */
  qualifiedOn?: string;
  // roleTitles
  /**
   * `roleTitles` only: the role this row is the title holder of. Since 2026-10-14 (Edward: ties 各給)
   * every player tied at the role's top rate has a row, so a role can appear on several consecutive
   * rows with the same value; `rank` is then only the row number.
   */
  role?: string;
  wins?: number;
  careerRoleGames?: number;
  /** roleTitles (2026-10-28): how many players had a full window in the role. */
  qualified?: number;
  // pre-2026-10-13 excess boards (older caches only; never printed any more)
  excessWinRate?: number;
  expectedFinalWinRate?: number;
}

export interface LeaderboardBoard {
  /** One of LeaderboardBoardId; typed as string so an unknown board from a newer generator still parses. */
  id: LeaderboardBoardId | (string & Record<never, never>);
  metric?: LeaderboardMetric | (string & Record<never, never>);
  title: string;
  titleEn?: string;
  /** e.g. "各人最近 100 場"; newcomers: "2026-07-15 ～ 2026-10-12 打滿 10 場" (before 2026-10-26: "… 首次出賽"). */
  period: string;
  periodEn?: string;
  /** Last-N-games window (position 100, assassin 20, roleTitles 20; schemaVersion 3: main 100, last50 50, improved 50). */
  windowGames?: number;
  /**
   * schemaVersion 4 main / improved / theory: the per-role windows {role: K_r} instead of windowGames;
   * roleTitles (2026-10-28): the window W_r each role was scored on (Edward's 200 / 100 and 50 / 25 rule).
   */
  roleWindowGames?: Record<string, number>;
  /**
   * roleTitles (Edward 2026-10-30「角色王可以列出每一個角色對應的勝率 TOP10 的玩家嗎？」): {role: the top topN
   * of the players with a full window in it}, by the same final win rate; `rank` = 1 + players with a
   * higher rate (ties share it). `rows` stays the title holders, which the bots print. Older caches: absent.
   */
  roleTop?: Record<string, Array<Pick<LeaderboardRow, 'rank' | 'name' | 'value' | 'games' | 'wins' | 'careerRoleGames'>>>;
  /** Day window (newcomers: first game within it; pre-2026-10-13 boards: the date window). */
  windowDays?: number;
  /** newcomers: every game of the player counts (the documented exception). */
  allGames?: boolean;
  /**
   * main: Σ K_r (each role needs its K_r); improved: 2 × Σ K_r; position / overall / newcomers
   * (/ last50): career games; assassin: attempts; roleTitles: career games in the role.
   */
  minGames?: number;
  /**
   * Qualifier for the title, e.g. "近 90 天內有出賽、生涯至少 100 場", then after a
   * "；" the legend; the bots print only the clause before it (the site shows the whole note).
   */
  note?: string;
  noteEn?: string;
  rows: LeaderboardRow[];
}

export interface LeaderboardSection {
  /** YYYY-MM-DD the boards were computed for. */
  asOf: string;
  dates?: { parsed: number; unparsed: number; earliest: string; latest: string };
  /** A copy of generate_cache.py LEADERBOARD_CONFIG (keys differ between cache versions). */
  config?: Record<string, unknown>;
  /** schemaVersion 5: the asOf of the snapshot the rows' prevRank come from; absent without one. */
  prevAsOf?: string;
  boards: LeaderboardBoard[];
}

/**
 * rating: 團隊 Elo (generate_cache.py compute_rating / RATING_CONFIG, Edward 2026-10-30), the site's only Elo.
 * Replayed over every complete game in timeline order; the filter engine never recomputes it.
 */
export interface RatingPlayerRow {
  rank: number;
  name: string;
  /** 1500 + 400·log10(modelTheory odds ÷ the average veteran's), one decimal. */
  elo: number;
  /** ±1σ in Elo points, one decimal. */
  sigma: number;
  /** Rated games (complete games only). */
  games: number;
  /** 模型理論勝率 in percent, one decimal. */
  modelTheory: number;
  /** games < config.provisionalGames (暫定). */
  provisional: boolean;
  firstPlayed: string | null;
  lastPlayed: string | null;
  /**
   * schemaVersion 5 (週報): rank on the Elo board (≥ boardMinGames games, played in the last activeDays days)
   * on RatingSection.prevAsOf (asOf − 7), from the series; null = not on it then; absent on older caches.
   */
  prevRank?: number | null;
}

/** [date, elo, ±1σ, rated games so far] after the last game of a day the player played. */
export type RatingSeriesPoint = [string, number, number, number];

export interface RatingSection {
  schemaVersion: number;
  /** A copy of RATING_CONFIG (k, newcomerOffset, provisionalGames, boardMinGames, activeDays …). */
  config: Record<string, unknown>;
  games: number;
  skippedGames: number;
  from: string | null;
  dataThrough: string | null;
  /** The average veteran's 模型理論勝率 (percent). */
  averageTheory: number;
  /** The model's blue win rate at the average seat offset (percent). */
  blueWinRate: number;
  players: RatingPlayerRow[];
  series: Record<string, RatingSeriesPoint[]>;
  /** 2026-11-10 (generate_cache.py theory_baselines): the weekly chart's reference values. Older caches: absent. */
  theoryBaselines?: TheoryBaselines;
  /** schemaVersion 5: the day players[].prevRank is for (leaderboard asOf − 7). Older caches: absent. */
  prevAsOf?: string;
}

/** One pooled group scored as a single player (career): 角色理論 / 位置理論 / 整體理論 in %. */
export interface TheoryBaselineGroup {
  role: number | null;
  position: number | null;
  overall: number | null;
  players: number;
  /** Player-games pooled. */
  games: number;
}

/**
 * all = every seat of every player (the population); tiers = the players of each current Elo-PR tier
 * (PR among players with ≥ rule.poolMinGames rated games; provisional players are in no tier).
 */
export interface TheoryBaselines {
  all: TheoryBaselineGroup;
  tiers: { pr80plus: TheoryBaselineGroup; pr20to80: TheoryBaselineGroup; pr20minus: TheoryBaselineGroup };
  rule?: { poolMinGames?: number; bounds?: number[] };
}

/** /api/analysis/rating: the section without the per-player series, plus the leaderboard's asOf. */
export type RatingBoard = Omit<RatingSection, 'series'> & { asOf: string | null };

/** /api/analysis/rating/:name: one player's row and Elo curve. */
export interface PlayerRating {
  player: RatingPlayerRow;
  series: RatingSeriesPoint[];
  config: Record<string, unknown>;
  dataThrough: string | null;
  averageTheory: number;
  asOf: string | null;
}

/**
 * theoryTrend: 角色／位置／整體理論的走勢 (generate_cache.py compute_theory_trend, Edward 2026-11-10).
 * schemaVersion 1 (one day): `series` = one point per day a player played, after that day's last game:
 * [date, career games, 角色理論, 位置理論, 整體理論, roleFull 1/0], each the leaderboard's number computed from the games
 * up to that day only (the population rates too).
 * schemaVersion 2 (Edward 11/10「可以切換X軸是場次」): `players` = one point per career game, as comma-separated
 * strings (TheoryTrendEntry); the day's last game is schemaVersion 1's point, so the route still serves `series`.
 * Windows not yet full: roleFull 0 / game < roleFullFrom (角色理論), games < positionGames (位置理論),
 * games < overallMinGames (整體理論).
 */
export type TheoryTrendPoint = [string, number, number, number, number, number];

export interface TheoryTrendConfig {
  theoryMinCellGames: number;
  /** K_r per role (忠臣 40, the others 10). */
  roleWindowGames: Record<string, number>;
  /** 位置理論: the last N games. */
  positionGames: number;
  /** 整體理論: listed from N career games. */
  overallMinGames: number;
}

/** schemaVersion 2: one player's per-game points, stored compactly (see generate_cache.py theoryTrend). */
export interface TheoryTrendEntry {
  /** "YYYY-MM-DD:games,…" the player's games per day in order (":n" = undated games at the top of 牌譜). */
  days: string;
  /** One number per career game, comma-separated. */
  role: string;
  position: string;
  overall: string;
  /** Elo / ±1σ after each career game (integers; empty = before the first rated game). */
  elo: string;
  sigma: string;
  /** The career game from which every role window is full (null = not yet). */
  roleFullFrom: number | null;
}

export interface TheoryTrendSection {
  schemaVersion: number;
  config: TheoryTrendConfig;
  dataThrough: string | null;
  /** schemaVersion 1. */
  fields?: string[];
  series?: Record<string, TheoryTrendPoint[]>;
  /** schemaVersion 2. */
  players?: Record<string, TheoryTrendEntry>;
}

/** Per-game curves as served: days as [date, games that day], then one value per career game. */
export interface TheoryTrendGames {
  days: Array<[string, number]>;
  role: number[];
  position: number[];
  overall: number[];
  elo: Array<number | null>;
  sigma: Array<number | null>;
  roleFullFrom: number | null;
}

/** The player's current theory rates (players[].theory): where the curve ends today. */
export interface TheoryTrendCurrent {
  games: number;
  roleTheory: number;
  roleFull: boolean;
  positionTheory: number;
  overallTheory: number;
}

/** /api/analysis/theory-trend/:name: one player's theory curves. */
export interface PlayerTheoryTrend {
  name: string;
  series: TheoryTrendPoint[];
  /** Per career game (the site's 場次 axis); null on a schemaVersion-1 cache. */
  games: TheoryTrendGames | null;
  current: TheoryTrendCurrent | null;
  config: TheoryTrendConfig;
  dataThrough: string | null;
  asOf: string | null;
}

/** A board written by the theory generator (schemaVersion 3): it says what its value is. */
export function isTheoryBoard(board: Pick<LeaderboardBoard, 'metric'> | null | undefined): boolean {
  return typeof board?.metric === 'string' && board.metric.length > 0;
}

/**
 * Shape served by /api/analysis/seat-order (and read by the web
 * SeatOrderAnalysis panel). Keys: 三藍梅活 / 三藍梅死 / 三紅 (+ `pct`),
 * 穿插任務, 穿插率, 穿插紅勝率, 無穿插紅勝率.
 */
export interface SeatOrderPermutation {
  order: string;
  total: number;
  '\u4e09\u85cd\u6885\u6d3b': number;
  '\u4e09\u85cd\u6885\u6b7b': number;
  '\u4e09\u7d05': number;
  '\u4e09\u85cd\u6885\u6d3bpct': number;
  '\u4e09\u85cd\u6885\u6b7bpct': number;
  '\u4e09\u7d05pct': number;
  '\u7a7f\u63d2\u4efb\u52d9': number;
  redWinRate: number;
  blueWinRate: number;
  merlinKillRate: number;
  '\u7a7f\u63d2\u7387': number;
  /** 穿插紅勝率 / 無穿插紅勝率 — absent in the raw-牌譜 rebuild (61b7398). */
  '\u7a7f\u63d2\u7d05\u52dd\u7387'?: number;
  '\u7121\u7a7f\u63d2\u7d05\u52dd\u7387'?: number;
}

/**
 * Permutation as stored in analysis_cache.json. generate_cache.py writes the
 * full served shape; the raw-牌譜 rebuild (61b7398) writes counts only, under
 * the short keys 三藍活 / 三藍死, with no `pct` fields.
 */
type CachedSeatOrderPermutation = Omit<
  SeatOrderPermutation,
  | '\u4e09\u85cd\u6885\u6d3b' | '\u4e09\u85cd\u6885\u6b7b'
  | '\u4e09\u85cd\u6885\u6d3bpct' | '\u4e09\u85cd\u6885\u6b7bpct' | '\u4e09\u7d05pct'
> & Partial<Pick<
  SeatOrderPermutation,
  | '\u4e09\u85cd\u6885\u6d3b' | '\u4e09\u85cd\u6885\u6b7b'
  | '\u4e09\u85cd\u6885\u6d3bpct' | '\u4e09\u85cd\u6885\u6b7bpct' | '\u4e09\u7d05pct'
>> & {
  '\u4e09\u85cd\u6d3b'?: number;
  '\u4e09\u85cd\u6b7b'?: number;
};

export interface SeatOrderData {
  permutations: SeatOrderPermutation[];
  totalGames: number;
  overallRedWinRate: number;
}

type CachedSeatOrderData = Omit<SeatOrderData, 'permutations'> & {
  permutations: CachedSeatOrderPermutation[];
};

export interface CaptainMissionEntry {
  mission: number;
  redCaptainRate: number;
  blueCaptainRate: number;
  games: number;
}

export interface CaptainFactionVsOutcome {
  captainFaction: string;
  missionResult: 'pass' | 'fail';
  count: number;
  percentage: number;
}

export interface CaptainMissionGameWinRate {
  captainFaction: string;
  missionResult: 'pass' | 'fail';
  totalMissions: number;
  redGameWinRate: number;
  blueGameWinRate: number;
}

export interface CaptainAnalysisData {
  perMission: CaptainMissionEntry[];
  captainFactionVsOutcome: CaptainFactionVsOutcome[];
  captainMissionGameWinRates: CaptainMissionGameWinRate[];
}

// ---------------------------------------------------------------------------
// Panel A — 玩家 Archetype 雷達 (4 axes)
// ---------------------------------------------------------------------------
// Axes derived from per-player feature signature (loop 92 TSV):
//   honesty     — L141 lake_truthful_pct          (raw 0-100)
//   consistency — L142 proxy: 100 - anomaly_vote_rate * 5 (clipped)
//   stickiness  — L137 proxy: top role winrate    (raw 0-100)
//   flip        — L136 proxy: anomaly_vote_rate * 5 (clipped)
// hasData=false when player has <10 games (TSV cohort filter).

export interface ArchetypeAxes {
  honesty: number;
  consistency: number;
  stickiness: number;
  flip: number;
}

export interface ArchetypePlayerData {
  axes: ArchetypeAxes;
  /** percentile 0-100 vs same N>=10 cohort (50 = median). */
  percentiles: ArchetypeAxes;
  sampleSize: number;
  hasData: boolean;
}

export interface ArchetypeData {
  perPlayer: Record<string, ArchetypePlayerData>;
  cohort: {
    n: number;
    means: ArchetypeAxes;
    stds: ArchetypeAxes;
  };
  axisLabels: ArchetypeAxes & Record<string, string>;
  axisHelp: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Panel B — Strength Signature (per-role winrate × z-score)
// ---------------------------------------------------------------------------
export interface StrengthRoleEntry {
  role: string;
  /** null = sample below MIN_ROLE_SAMPLE for this player. */
  winRate: number | null;
  sampleSize: number;
  zScore: number | null;
  /** UI hint: 'high' (z>=0.5) | 'neutral' (-0.5<z<0.5) | 'low' (z<=-0.5) | 'insufficient'. */
  color: 'high' | 'neutral' | 'low' | 'insufficient';
}

export interface StrengthPlayerData {
  roles: StrengthRoleEntry[];
  /** Top 2 roles by zScore among scored cells. */
  topRoles: string[];
  /** Bottom 1 role by zScore among scored cells (only when >=3 scored). */
  bottomRoles: string[];
  hasData: boolean;
}

export interface StrengthData {
  perPlayer: Record<string, StrengthPlayerData>;
  cohort: {
    perRole: Record<string, { mean: number; std: number; n: number }>;
    minRoleSample: number;
    rolesOrder: string[];
  };
}

// ---------------------------------------------------------------------------
// Panel C — 對戰風格快照 (Playstyle Snapshot)
// ---------------------------------------------------------------------------
export interface PlaystyleSplit {
  red: number | null;
  blue: number | null;
}

export interface PlaystylePlayerData {
  /** R3+ reject rate per game-role camp (0-100). null when sample below threshold. */
  r3RejectRate: PlaystySplitOrNull;
  /** Cohort percentile (0-100) within N>=10 R3+ vote sample per camp. */
  r3RejectPercentile: PlaystySplitOrNull;
  /** Top 3 assassin target seats (1..10) by count; null when attempts<3. */
  assassinTopSeats: number[] | null;
  assassinAttempts: number;
  /** Captain stickiness % (same-team-next / total leader proposals); null when proposals<5. */
  captainStickiness: number | null;
  captainStickinessPercentile: number | null;
  sampleSize: number;
  hasData: boolean;
}

export type PlaystySplitOrNull = PlaystyleSplit;

export interface PlaystyleCohort {
  r3Red: { n: number; mean: number | null; std: number | null };
  r3Blue: { n: number; mean: number | null; std: number | null };
  captainStickiness: { n: number; mean: number | null; std: number | null };
  assassinAttempts: { n: number };
}

export interface PlaystyleData {
  perPlayer: Record<string, PlaystylePlayerData>;
  cohort: PlaystyleCohort;
  thresholds: {
    r3MinVotes: number;
    assassinMinAttempts: number;
    captainMinProposals: number;
  };
  labels: {
    r3RejectRedLabel: string;
    r3RejectBlueLabel: string;
    assassinTargetLabel: string;
    captainStickinessLabel: string;
  };
}

// ---------------------------------------------------------------------------
// 特徵研究 (Feature Studies) — AnalyticsPage 第三 tab
// ---------------------------------------------------------------------------
// L141 / L139 / L136 / L142 / L143 每天由 generate_cache.py 從牌譜逐局資料重算（2026-12-12 起全部；
// 之前寫死數字的 build_feature_studies.py 已移除）→ cache.featureStudies。
// 結構是「open envelope」: data 內部 schema 隨 visualType 變化，前端 panel
// 會 dispatch 不同 renderer (bar / table / divergent / line)。

export type FeatureVisualType = 'bar' | 'table' | 'divergent' | 'line' | 'lakeClaim';

/**
 * L141 (`visualType: "lakeClaim"`, generate_cache.py since 2026-10-12): when the
 * lake holder declares the target 紅 / 藍, how often the target really is.
 * One row per (lake, declared); `lowSample` = n < minSample.
 */
export interface LakeClaimRow {
  lake: string;
  lakeEn: string;
  declared: string;
  declaredEn: string;
  n: number;
  hitRate: number;
  /** Wilson 95% interval bounds, %. */
  ciLow: number;
  ciHigh: number;
  lowSample: boolean;
}

/** Same shape as LakeClaimRow but split by the holder's faction instead of the lake index. */
export interface LakeClaimHolderRow {
  holder: string;
  holderEn: string;
  declared: string;
  declaredEn: string;
  n: number;
  hitRate: number;
  ciLow: number;
  ciHigh: number;
  lowSample: boolean;
}

export interface LakeClaimData {
  minSample: number;
  rows: LakeClaimRow[];
  /** Holder faction × declaration (4 cells); optional for older caches. */
  holderRows?: LakeClaimHolderRow[];
  /** Lake lines without an x/o declaration (counted, not in `rows`). */
  undeclared?: number;
}

interface FeatureStudyEntryBase {
  loopId: string;
  title: string;
  titleEn: string;
  oneLineHook: string;
  oneLineHookEn: string;
  sampleSize: { games: number; links?: number; attempts?: number; chances?: number; leaderEvents?: number };
  takeaway: string;
  takeawayEn: string;
  sourceReport: string;
}

/** Open envelope: `data` depends on `visualType`; only lakeClaim is typed server-side. */
export type FeatureStudyEntry =
  | (FeatureStudyEntryBase & { visualType: 'lakeClaim'; data: LakeClaimData })
  | (FeatureStudyEntryBase & {
      visualType: Exclude<FeatureVisualType, 'lakeClaim'>;
      /** Visual-type-specific payload; consumer dispatches by visualType. */
      data: Record<string, unknown>;
    });

export interface FeatureStudiesData {
  generatedAt: string;
  sampleSize: { games: number; lakeLinks: number };
  features: FeatureStudyEntry[];
}

export interface AnalysisCache {
  overview: OverviewData;
  /**
   * seatOutcomesSource: "games" when players[].seatOutcomes are the players' own games.
   * aliases: player_aliases.json (owner-directed) as generate_cache.py applied it — old spelling →
   * official name, for the aliases whose official name is a players row (absent when none).
   */
  players: { players: PlayerStats[]; total: number; seatOutcomesSource?: string; aliases?: Record<string, string> };
  playerDetails: Record<string, { player: PlayerStats; radar: Record<string, number> }>;
  chemistry: ChemistryData;
  missions: {
    missionPassRates: Array<{ round: number; passRate: number; totalGames: number }>;
    failDistribution: Array<{ fails: number; count: number; percentage: number }>;
    missionOutcomeByRound: Array<{ round: number; allPass: number; oneFail: number; twoFail: number; total: number }>;
    /** generate_cache.py only — absent in the raw-牌譜 rebuild (61b7398). */
    missionOutcomeCorrelation?: Array<{
      round: number;
      passedGames: number;
      passedThenBlueWin: number;
      passedBlueWinRate: number;
      passedOutcomes: OutcomeBreakdown;
      failedGames: number;
      failedThenRedWin: number;
      failedRedWinRate: number;
      failedOutcomes: OutcomeBreakdown;
    }>;
  };
  lake: {
    perLake: Array<{
      lake: string;
      totalGames: number;
      holderStats: Array<{ faction: string; games: number; redWinRate: number; outcomes: OutcomeBreakdown }>;
      comboStats: Array<{ holderFaction: string; targetFaction: string; games: number; redWinRate: number; outcomes: OutcomeBreakdown }>;
    }>;
    holderRoleStats: Array<{ role: string; games: number; redWinRate: number; blueWinRate: number; outcomes: OutcomeBreakdown }>;
    targetRoleStats: Array<{ role: string; games: number; redWinRate: number; outcomes: OutcomeBreakdown }>;
    /** Per-lake detailed role stats (Fix #12) — present in current cache. */
    allLakeRoleStats?: Array<{
      lake: string;
      holderRoleStats: Array<{ role: string; games: number; redWinRate: number; blueWinRate: number; outcomes: OutcomeBreakdown }>;
      targetRoleStats: Array<{ role: string; games: number; redWinRate: number; outcomes: OutcomeBreakdown }>;
      sameFaction: { games: number; redWinRate: number; outcomes: OutcomeBreakdown };
      diffFaction: { games: number; redWinRate: number; outcomes: OutcomeBreakdown };
    }>;
  };
  /**
   * `outcomes` (三結果) is written by generate_cache.py but not by the
   * raw-牌譜 rebuild (61b7398), so it is optional throughout.
   */
  rounds: {
    visionStats: {
      merlinInTeam: { games: number; mission1PassRate: number; redWinRate: number; blueWinRate: number; outcomes?: OutcomeBreakdown };
      merlinNotInTeam: { games: number; mission1PassRate: number; redWinRate: number; blueWinRate: number; outcomes?: OutcomeBreakdown };
      percivalInTeam: { games: number; mission1PassRate: number; redWinRate: number; outcomes?: OutcomeBreakdown };
      percivalNotInTeam: { games: number; mission1PassRate: number; redWinRate: number; outcomes?: OutcomeBreakdown };
    };
    redInR11: Array<{ redCount: number; games: number; mission1PassRate: number; redWinRate: number; outcomes?: OutcomeBreakdown }>;
    mission1Branch: Array<{ passed: boolean; games: number; redWinRate: number; merlinKillRate: number; outcomes?: OutcomeBreakdown }>;
    roundProgression: Record<string, { bluePct: number; redPct: number; total: number }>;
    gameStates: Array<{ state: string; games: number; redWinRate: number; outcomes?: OutcomeBreakdown }>;
  };
  seatOrder?: CachedSeatOrderData;
  captainAnalysis?: CaptainAnalysisData;
  archetype?: ArchetypeData;
  strength?: StrengthData;
  playstyle?: PlaystyleData;
  featureStudies?: FeatureStudiesData;
  /** Written by generate_cache.py since 2026-10-12; absent in older caches. */
  leaderboard?: LeaderboardSection;
  /** 團隊 Elo, written by generate_cache.py since 2026-10-30; absent in older caches. */
  rating?: RatingSection;
  /** 理論勝率走勢, written by generate_cache.py since 2026-11-10; absent in older caches. */
  theoryTrend?: TheoryTrendSection;
}

// ---------------------------------------------------------------------------
// Cache loading
// ---------------------------------------------------------------------------

const CACHE_PATHS = [
  path.resolve(__dirname, '..', '..', 'analysis_cache.json'),
  path.resolve(__dirname, '..', '..', '..', '..', '..', 'packages', 'server', 'analysis_cache.json'),
];

/**
 * Serve another analysis_cache.json instead of the committed one (local previews only, e.g. a
 * schemaVersion-4 cache built offline from the 牌譜 snapshot before the daily refresh writes one;
 * AnalysisCacheContract.test.ts reads it too). Unset in production.
 */
export const ENV_ANALYSIS_CACHE = 'AVALON_ANALYSIS_CACHE';

function cachePaths(): string[] {
  const override = process.env[ENV_ANALYSIS_CACHE]?.trim();
  return override ? [path.resolve(override)] : CACHE_PATHS;
}

let cache: AnalysisCache | null = null;

function loadCache(): AnalysisCache {
  if (cache) return cache;

  for (const p of cachePaths()) {
    if (fs.existsSync(p)) {
      const raw = fs.readFileSync(p, 'utf-8');
      cache = JSON.parse(raw) as AnalysisCache;
      console.log(`[sheetsAnalysis] Loaded analysis_cache.json from ${p}`);
      return cache;
    }
  }

  throw new Error(
    'analysis_cache.json not found. Run generate_cache.py locally to create it.',
  );
}

/**
 * 回傳唯讀分析快取；缺檔時拋出錯誤。每局資料集端點據此建立計算背景並驗證引擎結果。
 */
export function getAnalysisCache(): Readonly<AnalysisCache> {
  return loadCache();
}

/**
 * Own-property lookup for name-keyed cache maps. Player names come straight
 * from the URL, so a plain `record[name]` would resolve "constructor" /
 * "__proto__" / "toString" to Object.prototype members and the accessors
 * below would then throw on `.player.totalGames` (→ 500 instead of 404).
 */
function byName<T>(record: Record<string, T>, name: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, name) ? record[name] : undefined;
}

// ---------------------------------------------------------------------------
// Player names: case / width do not matter (Edward 2026-10-13)
// ---------------------------------------------------------------------------

/**
 * playerNameKey (who a player is: generate_cache.py player_name_key — NFKC, zero-width dropped,
 * spaces collapsed, lower-cased) and the lookup live in @avalon/shared playerNameMatch.ts, with
 * the bots' /戰績 /默契 and the website's search. Re-exported for the callers of this module.
 */
export { playerNameKey };

/**
 * 三塊結果 (任務結果 / 刺殺結果 / 遊戲結果) of a player's red games, blue games and (schemaVersion 4,
 * players[].roleOutcomes) each role: @avalon/shared outcomeBlocks.ts, re-exported for the routes and
 * the bots. Every rate is conditional on its group and carries its n (null when n = 0).
 */
export { playerOutcomeBlocks };
export type { PlayerOutcomeBlocks };

/** The player-row fields assassinationWinRates reads (all optional: older caches lack some). */
export type AssassinationRateSource = PlayerOutcomeSource &
  Partial<Pick<PlayerStats, 'redMerlinDead' | 'redMerlinAlive' | 'blueMerlinDead' | 'blueMerlinAlive'>>;

/**
 * 刺殺結果 of a player's red games and blue games — the conditional rates (Edward 2026-10-14「三藍死(紅方)
 * 應該是 刺殺成功 / 我是紅方且三藍」, docs/stats/two_stage_outcome.md「三塊結果」):
 *   red  = 三藍死 / (三藍死 + 三藍活) of the red games (紅方刺中率)
 *   blue = 三藍活 / (三藍死 + 三藍活) of the blue games (藍方梅林存活率 = merlinSurvivalRate)
 * % with one decimal. From the raw counts (`blocks`, else playerOutcomeBlocks(p): the same numbers as
 * radar.outcomeBlocks.*.assassination.win); a row without raw counts falls back to the per-side rates
 * (redMerlinDead / redMerlinAlive are both over all red games, so their ratio is the same conditional
 * rate, like statsReplies redKillRate). null when that side never reached 三藍 or the row has neither —
 * never the unconditional redMerlinDead / blueMerlinAlive (三藍死 / all red games, 三藍活 / all blue games).
 */
export function assassinationWinRates(
  p: AssassinationRateSource | null | undefined,
  blocks: PlayerOutcomeBlocks = playerOutcomeBlocks(p),
): { red: number | null; blue: number | null } {
  const ratio = (hit: unknown, miss: unknown): number | null =>
    isNum(hit) && isNum(miss) && hit + miss > 0 ? rnd1((hit / (hit + miss)) * 100) : null;
  return {
    red: blocks.red ? blocks.red.assassination.win : ratio(p?.redMerlinDead, p?.redMerlinAlive),
    blue: blocks.blue ? blocks.blue.assassination.win : ratio(p?.blueMerlinAlive, p?.blueMerlinDead),
  };
}

/**
 * The key of `record` that names this player (@avalon/shared findSamePlayerName: `name` itself
 * when present, else the key that differs from it only by case / width / spacing, else — with
 * `aliases`, the cache's players.aliases — the official name of an old name; never a
 * partial name, and "@Nova" / "(Nova)" stay other names). A cache written before the names were
 * merged may hold several such keys (Nova / NOVA / nova): `rank` (e.g. games played) picks one,
 * else the first.
 */
export function findPlayerKey<T>(
  record: Record<string, T> | null | undefined,
  name: string,
  rank?: (key: string) => number,
  aliases?: PlayerAliases | null,
): string | undefined {
  if (!record || typeof name !== 'string') return undefined;
  if (Object.prototype.hasOwnProperty.call(record, name)) return name;
  return findSamePlayerName(name, Object.keys(record), rank, aliases);
}

/**
 * players.aliases of a cache (player_aliases.json as generate_cache.py applied it: old spelling →
 * official name), only its string → string entries; {} when the cache has none. Pure.
 */
export function cachePlayerAliases(players: { aliases?: unknown } | null | undefined): Record<string, string> {
  const raw = players?.aliases;
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [source, target] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof target === 'string' && source !== '' && target !== '') out[source] = target;
  }
  return out;
}

/**
 * The owner's player aliases (old spelling → official name) from the cache's players.aliases:
 * typing an old name (/戰績, /默契, the website search, /api/analysis/players/:name) finds the
 * official name's row. {} when the cache has none or cannot be read (aliases only help a lookup).
 */
export async function getPlayerAliases(): Promise<Record<string, string>> {
  try {
    return cachePlayerAliases(loadCache().players);
  } catch {
    return {};
  }
}

/**
 * playerDetails key of a typed name (case / width ignored; most games first among old split rows;
 * an old name in players.aliases is its official name).
 */
function playerDetailsKey(c: AnalysisCache, name: string): string | undefined {
  const details = c.playerDetails;
  return findPlayerKey(details, name, (k) => details[k]?.player?.totalGames ?? 0, cachePlayerAliases(c.players));
}

/** A per-player section row (archetype / strength / playstyle) of the player `name` resolves to. */
function perPlayerRow<T>(
  c: AnalysisCache,
  perPlayer: Record<string, T>,
  name: string,
): { name: string; data: T; detailKey: string | undefined } | null {
  const detailKey = playerDetailsKey(c, name);
  const key = findPlayerKey(perPlayer, detailKey ?? name, undefined, cachePlayerAliases(c.players));
  if (key === undefined) return null;
  const data = byName(perPlayer, key);
  return data === undefined ? null : { name: detailKey ?? key, data, detailKey };
}

/**
 * Round to one decimal with ties to even, exactly like Python's round() in
 * generate_cache.py (rnd1): 56.25 → 56.2, 56.35 → 56.4. Math.round would give
 * 56.3 and make the fallback differ from the cache by 0.1 on exact ties.
 */
export function rnd1(n: number): number {
  const scaled = n * 10;
  const floor = Math.floor(scaled);
  const frac = scaled - floor;
  if (frac === 0.5) return (floor % 2 === 0 ? floor : floor + 1) / 10;
  return Math.round(scaled) / 10;
}

/**
 * Bring a cached permutation to the served shape: canonical 三藍梅活/三藍梅死
 * counts plus the three `pct` fields, derived from the counts when the cache
 * only carries counts (raw-牌譜 rebuild). Interleave red-win rates cannot be
 * derived and stay absent; the UI hides that table.
 */
function normalizeSeatOrderPermutation(p: CachedSeatOrderPermutation): SeatOrderPermutation {
  const blueAlive = p['三藍梅活'] ?? p['三藍活'] ?? 0;
  const blueDead = p['三藍梅死'] ?? p['三藍死'] ?? 0;
  const threeRed = p['三紅'] ?? 0;
  const pct = (n: number): number => (p.total > 0 ? rnd1((n / p.total) * 100) : 0);
  return {
    ...p,
    '三藍梅活': blueAlive,
    '三藍梅死': blueDead,
    '三紅': threeRed,
    '三藍梅活pct': p['三藍梅活pct'] ?? pct(blueAlive),
    '三藍梅死pct': p['三藍梅死pct'] ?? pct(blueDead),
    '三紅pct': p['三紅pct'] ?? pct(threeRed),
  };
}

// ---------------------------------------------------------------------------
// Two-stage outcome fallback (docs/stats/two_stage_outcome.md)
// ---------------------------------------------------------------------------

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** n / d as a 1-decimal percentage; 0 when d is 0 (same convention as generate_cache.py). */
function pctOf(n: number, d: number): number {
  return d > 0 ? rnd1((n / d) * 100) : 0;
}

/**
 * Contract formula (docs/stats/two_stage_outcome.md, generate_cache.py):
 * rnd1(Σ rawRoleGames[r] × roleFinalWinRates[r] / totalGames). The 0.1%-rounded
 * `roleDistribution` is only a fallback for a player without raw role counts —
 * weighting by it drifts 0.1 from the generator. null when no role is covered.
 */
function expectedFinalWinRateOf(p: PlayerStats, roleFinalWinRates: Record<string, number>): number | null {
  const total = isNum(p.totalGames) && p.totalGames > 0 ? p.totalGames : 0;
  const rawRoleGames = p.rawRoleGames;
  if (total > 0 && rawRoleGames && typeof rawRoleGames === 'object') {
    let weighted = 0;
    let covered = 0;
    for (const [role, games] of Object.entries(rawRoleGames)) {
      const rate = roleFinalWinRates[role];
      if (!isNum(games) || !isNum(rate)) continue;
      weighted += games * rate;
      covered += games;
    }
    if (covered > 0) return rnd1(weighted / total);
  }
  const dist = p.roleDistribution;
  if (dist && typeof dist === 'object') {
    let expected = 0;
    let covered = 0;
    for (const [role, share] of Object.entries(dist)) {
      const rate = roleFinalWinRates[role];
      if (!isNum(share) || !isNum(rate)) continue;
      expected += (share / 100) * rate;
      covered += share;
    }
    if (covered > 0) return rnd1(expected);
  }
  return null;
}

/**
 * Fill in the two-stage contract fields a cache may lack (anything produced
 * before overview.schemaVersion 2), computed from the raw three-outcome
 * counts. Fields the cache already carries are kept as-is; fields that
 * cannot be derived (per-role final rates, first/last played) stay absent,
 * and `expectedFinalWinRate` / `excessWinRate` become null when the cohort
 * role rates needed for them are unavailable. Pure — returns a new object.
 */
export function withFinalFields(p: PlayerStats, roleFinalWinRates?: Record<string, number>): PlayerStats {
  const out: PlayerStats = { ...p };
  const raw = [p.rawRedThreeRed, p.rawRedMerlinDead, p.rawRedMerlinAlive, p.rawBlueThreeRed, p.rawBlueMerlinDead, p.rawBlueMerlinAlive];
  const hasRaw = raw.every(isNum);

  if (hasRaw) {
    const redThreeRed = p.rawRedThreeRed as number;
    const redDead = p.rawRedMerlinDead as number;
    const blueThreeRed = p.rawBlueThreeRed as number;
    const blueDead = p.rawBlueMerlinDead as number;
    const blueAlive = p.rawBlueMerlinAlive as number;
    const total = isNum(p.totalGames) && p.totalGames > 0 ? p.totalGames : raw.reduce((a, b) => a + (b as number), 0);
    const redGames = isNum(p.rawRedGames) ? p.rawRedGames : redThreeRed + redDead + (p.rawRedMerlinAlive as number);
    const blueGames = isNum(p.rawBlueGames) ? p.rawBlueGames : blueThreeRed + blueDead + blueAlive;
    const blueThreeBlue = blueDead + blueAlive;

    if (!isNum(out.finalWinRate)) out.finalWinRate = pctOf(redThreeRed + redDead + blueAlive, total);
    if (!isNum(out.finalRedWinRate)) out.finalRedWinRate = pctOf(redThreeRed + redDead, redGames);
    if (!isNum(out.finalBlueWinRate)) out.finalBlueWinRate = pctOf(blueAlive, blueGames);
    if (!isNum(out.missionWinRate)) out.missionWinRate = pctOf(redThreeRed + blueDead + blueAlive, total);
    if (!isNum(out.rawBlueThreeBlue)) out.rawBlueThreeBlue = blueThreeBlue;
    if (!isNum(out.merlinSurvivalRate)) out.merlinSurvivalRate = pctOf(blueAlive, blueThreeBlue);
  }

  if (!isNum(out.expectedFinalWinRate)) {
    out.expectedFinalWinRate = roleFinalWinRates ? expectedFinalWinRateOf(p, roleFinalWinRates) : null;
  }
  if (!isNum(out.excessWinRate)) {
    out.excessWinRate =
      isNum(out.finalWinRate) && isNum(out.expectedFinalWinRate) ? rnd1(out.finalWinRate - out.expectedFinalWinRate) : null;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Public API (matching existing function signatures)
// ---------------------------------------------------------------------------

export async function getOverview(): Promise<OverviewData> {
  return loadCache().overview;
}

/**
 * Marker generate_cache.py writes next to data it counted from the game log
 * (players.seatOutcomesSource, chemistry.outcomePair.source).
 */
export const OUTCOME_SOURCE_GAMES = 'games';

/**
 * A players row as served: without `seatOutcomes` unless the cache marks them
 * as the player's own games. Before 2026-10-13 the generator wrote the overall
 * 三紅/三藍死/三藍活 split for every played seat of every player, so the 位置
 * heatmap showed 三紅 45.5 % for everyone (players' report: 「全員 46%」). Pure.
 */
export function servedPlayerRow(p: PlayerStats, seatOutcomesSource: unknown): PlayerStats {
  if (seatOutcomesSource === OUTCOME_SOURCE_GAMES || p.seatOutcomes === undefined) return p;
  const out: PlayerStats = { ...p };
  delete out.seatOutcomes;
  return out;
}

/** Chemistry as served: the outcomePair matrix only when counted from the game log (see ChemistryData). Pure. */
export function servedChemistry(chemistry: ChemistryData): ChemistryData {
  const pair = chemistry?.outcomePair;
  if (!pair || pair.source === OUTCOME_SOURCE_GAMES) return chemistry;
  const out: ChemistryData = { ...chemistry };
  delete out.outcomePair;
  return out;
}

/** Every player, with the two-stage fields filled in (see withFinalFields). */
export async function getAllPlayerStats(): Promise<PlayerStats[]> {
  const c = loadCache();
  const roleFinal = c.overview?.roleFinalWinRates;
  const source = c.players?.seatOutcomesSource;
  return c.players.players.map((p) => withFinalFields(servedPlayerRow(p, source), roleFinal));
}

/**
 * One player's stats; `name` is matched ignoring case / width (playerNameKey), and an old name in
 * players.aliases finds its official name's row (`player.name` is the cache's spelling).
 */
export async function getPlayerByName(name: string): Promise<PlayerStats | null> {
  const c = loadCache();
  const key = playerDetailsKey(c, name);
  const detail = key === undefined ? undefined : byName(c.playerDetails, key);
  return detail
    ? withFinalFields(servedPlayerRow(detail.player, c.players?.seatOutcomesSource), c.overview?.roleFinalWinRates)
    : null;
}

/**
 * Leaderboard section (boards computed by generate_cache.py). Returns null
 * when the cache predates it; the route answers 503 then, like feature-studies.
 */
export async function getLeaderboard(): Promise<LeaderboardSection | null> {
  return loadCache().leaderboard ?? null;
}

/** The Elo board (rating section without the series); null when the cache predates it (route: 503). */
export async function getRatingBoard(): Promise<RatingBoard | null> {
  const c = loadCache();
  if (!c.rating) return null;
  const { series: _series, ...board } = c.rating;
  void _series;
  return { ...board, asOf: c.leaderboard?.asOf ?? null };
}

/** name → Elo row of the rating section (players[].name), for the lookups below. */
function ratingRows(rating: RatingSection): Record<string, RatingPlayerRow> {
  const rows: Record<string, RatingPlayerRow> = {};
  for (const row of rating.players) rows[row.name] = row;
  return rows;
}

/**
 * One player's Elo row and curve, `name` matched like the other per-player routes (case / width,
 * players.aliases). undefined when the cache predates the section, null when the player has no rated game.
 */
export async function getPlayerRating(name: string): Promise<PlayerRating | null | undefined> {
  const c = loadCache();
  const rating = c.rating;
  if (!rating) return undefined;
  const player = findRatingRow(c, rating, name);
  if (!player) return null;
  return {
    player,
    series: byName(rating.series, player.name) ?? [],
    config: rating.config,
    dataThrough: rating.dataThrough,
    averageTheory: rating.averageTheory,
    asOf: c.leaderboard?.asOf ?? null,
  };
}

function findRatingRow(c: AnalysisCache, rating: RatingSection, name: string): RatingPlayerRow | undefined {
  const rows = ratingRows(rating);
  const key = findPlayerKey(rows, playerDetailsKey(c, name) ?? name, (k) => rows[k]?.games ?? 0,
    cachePlayerAliases(c.players));
  return key === undefined ? undefined : byName(rows, key);
}

/**
 * The Elo row of `name` (null without a rated game or on a cache without the section) — for the profile /
 * leaderboard routes that show a player's Elo next to other numbers (FirestoreLeaderboard).
 */
export async function getEloOf(name: string): Promise<RatingPlayerRow | null> {
  const c = loadCache();
  return c.rating ? findRatingRow(c, c.rating, name) ?? null : null;
}

/** players[].theory → where the theory curves end today (null without a schemaVersion-4 theory block). */
function currentTheory(theory: PlayerTheory | undefined, positionGames: number): TheoryTrendCurrent | null {
  const rw = theory?.roleWindows;
  const last = (theory?.[`last${positionGames}`] as PlayerTheoryWindow | undefined) ?? theoryLastWindows(theory)[0];
  const career = theory?.career;
  if (!rw || !last || !career || typeof career.overallTheory !== 'number') return null;
  return {
    games: career.games,
    roleTheory: rw.roleTheory,
    roleFull: rw.fullWindows,
    positionTheory: last.positionTheory,
    overallTheory: career.overallTheory,
  };
}

/**
 * One player's 角色／位置／整體理論 curves, `name` matched like the other per-player routes (case / width,
 * players.aliases). undefined when the cache predates the section, null when the name has no games.
 */
export async function getPlayerTheoryTrend(name: string): Promise<PlayerTheoryTrend | null | undefined> {
  const c = loadCache();
  const trend = c.theoryTrend;
  if (!trend) return undefined;
  const byPlayer: Record<string, unknown> = trend.players ?? trend.series ?? {};
  const key = findPlayerKey(byPlayer, playerDetailsKey(c, name) ?? name, undefined, cachePlayerAliases(c.players));
  if (key === undefined) return null;
  const entry = trend.players ? byName(trend.players, key) : undefined;
  const games = entry ? decodeTheoryTrendEntry(entry) : null;
  const series = games ? theoryTrendDays(games) : trend.series ? byName(trend.series, key) : undefined;
  if (!series) return null;
  const detail = byName(c.playerDetails, key);
  return {
    name: key,
    series,
    games,
    current: currentTheory(detail?.player?.theory, trend.config.positionGames),
    config: trend.config,
    dataThrough: trend.dataThrough,
    asOf: c.leaderboard?.asOf ?? null,
  };
}

/** A schemaVersion-2 entry's strings as arrays (generate_cache.py theory_trend_games). Pure. */
export function decodeTheoryTrendEntry(entry: TheoryTrendEntry): TheoryTrendGames {
  const days: Array<[string, number]> = entry.days
    ? entry.days.split(',').map((run) => {
      const at = run.lastIndexOf(':');
      return [run.slice(0, at), Number(run.slice(at + 1))];
    })
    : [];
  const total = days.reduce((sum, [, n]) => sum + n, 0);
  const numbers = (text: string): number[] => (total ? text.split(',').map(Number) : []);
  const maybe = (text: string): Array<number | null> => (total ? text.split(',').map((v) => (v === '' ? null : Number(v))) : []);
  return {
    days,
    role: numbers(entry.role),
    position: numbers(entry.position),
    overall: numbers(entry.overall),
    elo: maybe(entry.elo),
    sigma: maybe(entry.sigma),
    roleFullFrom: entry.roleFullFrom ?? null,
  };
}

/** schemaVersion 1's per-day series from the per-game curves: the last game of each dated day. Pure. */
export function theoryTrendDays(games: TheoryTrendGames): TheoryTrendPoint[] {
  const out: TheoryTrendPoint[] = [];
  let k = 0;
  for (const [date, n] of games.days) {
    k += n;
    if (!date) continue;
    const i = k - 1;
    const full = games.roleFullFrom !== null && k >= games.roleFullFrom ? 1 : 0;
    out.push([date, k, games.role[i], games.position[i], games.overall[i], full]);
  }
  return out;
}

export async function getChemistry(): Promise<ChemistryData> {
  return servedChemistry(loadCache().chemistry);
}

export async function getMissionAnalysis(): Promise<AnalysisCache['missions']> {
  return loadCache().missions;
}

export async function getLakeAnalysis(): Promise<AnalysisCache['lake']> {
  return loadCache().lake;
}

export async function getRoundsAnalysis(): Promise<AnalysisCache['rounds']> {
  return loadCache().rounds;
}

export async function getSeatOrderAnalysis(): Promise<SeatOrderData> {
  const c = loadCache();
  if (!c.seatOrder) {
    return { permutations: [], totalGames: 0, overallRedWinRate: 0 };
  }
  return {
    ...c.seatOrder,
    permutations: c.seatOrder.permutations.map(normalizeSeatOrderPermutation),
  };
}

export async function getCaptainAnalysis(): Promise<CaptainAnalysisData> {
  const c = loadCache();
  if (!c.captainAnalysis) {
    return { perMission: [], captainFactionVsOutcome: [], captainMissionGameWinRates: [] };
  }
  return c.captainAnalysis;
}

/**
 * Feature Studies — 5 ranked v7 features for AnalyticsPage 3rd tab.
 * Returns null when cache section missing (e.g. cache predates build script).
 */
export async function getFeatureStudies(): Promise<FeatureStudiesData | null> {
  const c = loadCache();
  return c.featureStudies ?? null;
}

// ---------------------------------------------------------------------------
// Panel A / B accessors — used by /api/profile/:id/{archetype,strength}
// ---------------------------------------------------------------------------

/**
 * Lookup archetype data for a single player by analysis-cache key (display name; case / width
 * ignored, see playerNameKey — `player.name` is the cache's spelling).
 * Returns null when the player isn't tracked in the cache (e.g. brand-new
 * accounts with zero games). Players with N<10 games appear in the cache but
 * with `hasData: false` so the UI can render "資料不足".
 */
export async function getPlayerArchetype(name: string): Promise<{
  player: { name: string; totalGames: number };
  data: ArchetypePlayerData;
  cohort: ArchetypeData['cohort'];
  axisLabels: ArchetypeData['axisLabels'];
  axisHelp: ArchetypeData['axisHelp'];
} | null> {
  const c = loadCache();
  if (!c.archetype) return null;
  const found = perPlayerRow(c, c.archetype.perPlayer, name);
  if (!found) return null;
  const { data } = found;
  const detail = found.detailKey === undefined ? undefined : byName(c.playerDetails, found.detailKey);
  return {
    player: {
      name: found.name,
      totalGames: detail ? detail.player.totalGames : data.sampleSize,
    },
    data,
    cohort:     c.archetype.cohort,
    axisLabels: c.archetype.axisLabels,
    axisHelp:   c.archetype.axisHelp,
  };
}

/**
 * Lookup strength signature data for a single player.
 * Returns null when the player isn't tracked. Per-role entries with sample
 * below `minRoleSample` (default 3) get `color: 'insufficient'`.
 */
export async function getPlayerStrength(name: string): Promise<{
  player: { name: string; totalGames: number };
  data: StrengthPlayerData;
  cohort: StrengthData['cohort'];
} | null> {
  const c = loadCache();
  if (!c.strength) return null;
  const found = perPlayerRow(c, c.strength.perPlayer, name);
  if (!found) return null;
  const { data } = found;
  const detail = found.detailKey === undefined ? undefined : byName(c.playerDetails, found.detailKey);
  return {
    player: {
      name: found.name,
      totalGames: detail ? detail.player.totalGames : 0,
    },
    data,
    cohort: c.strength.cohort,
  };
}

/**
 * Lookup playstyle (Panel C) data for a single player.
 * Returns null when the player isn't tracked. Per-metric null inside the data
 * means insufficient sample for that specific signal (UI should hide that row).
 */
export async function getPlayerPlaystyle(name: string): Promise<{
  player: { name: string; totalGames: number };
  voting?: PlayerVoting;
  data: PlaystylePlayerData;
  cohort: PlaystyleCohort;
  thresholds: PlaystyleData['thresholds'];
  labels: PlaystyleData['labels'];
} | null> {
  const c = loadCache();
  const found = perPlayerRow(c, c.playstyle?.perPlayer ?? {}, name);
  const player = await getPlayerByName(name);
  if (!found && !player) return null;
  const data = found?.data ?? {
    r3RejectRate: { red: null, blue: null }, r3RejectPercentile: { red: null, blue: null },
    assassinTopSeats: null, assassinAttempts: 0, captainStickiness: null,
    captainStickinessPercentile: null, sampleSize: player?.totalGames ?? 0, hasData: false,
  };
  return {
    player: {
      name: player?.name ?? found?.name ?? name,
      totalGames: player?.totalGames ?? data.sampleSize,
    },
    voting: player?.voting,
    data,
    cohort: c.playstyle?.cohort ?? {
      r3Red: { n: 0, mean: null, std: null }, r3Blue: { n: 0, mean: null, std: null },
      captainStickiness: { n: 0, mean: null, std: null }, assassinAttempts: { n: 0 },
    },
    thresholds: c.playstyle?.thresholds ?? { r3MinVotes: 10, assassinMinAttempts: 3, captainMinProposals: 5 },
    labels: c.playstyle?.labels ?? {
      r3RejectRedLabel: '紅方第 3 局後反對率', r3RejectBlueLabel: '忠臣第 3 局後反對率',
      assassinTargetLabel: '刺客目標座位偏好', captainStickinessLabel: '隊長同隊重提比',
    },
  };
}

/** No-op: cache is static, no runtime invalidation needed. */
export function invalidateCache(): void {
  cache = null;
}

/** Always ready when cache file exists. */
export function isSheetsReady(): boolean {
  try {
    loadCache();
    return true;
  } catch {
    return false;
  }
}
