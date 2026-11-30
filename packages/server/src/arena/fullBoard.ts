/**
 * 全配置大賽（fullCoverage.ts）的排行榜：格式和舊的 `Leaderboard`（report.ts）相容，多了成對效果、今天的抽查、
 * 涵蓋率與「全騎士桌」。純函式。
 */
import { describeChatMood } from '@avalon/shared';
import { profileKnobSummary } from './profile';
import { knobCatalog, LEADERBOARD_SCHEMA, type Leaderboard, type LeaderboardBot } from './report';
import { REFERENCE_ID, REFERENCE_NAME, type RegisteredBot } from './registry';
import type { SideRating } from './rating';
import {
  allKnightsRows, botRatings, CONFIGS, controlRedWin, GAMES_PER_CONFIG, pairedEffect, PLAYERS, ROLES_7,
  type ArenaSchedule, type ArenaState, type BotStats, type Pair, type PairedEffect, type RoleSeatTable, type WavePlan,
} from './fullCoverage';

const REFERENCE_STYLE = '網站上正在跑的AI騎士_百科（目前訓練出來的引擎、正式預設，沒有改任何開關）。所有分數都以它為 1500。';

/** 百分點，一位小數。 */
const pp = (x: number): number => Math.round(x * 1000) / 10;
const round1 = (x: number): number => Math.round(x * 10) / 10;
const roundSide = (s: SideRating): SideRating => ({ rating: round1(s.rating), low: round1(s.low), high: round1(s.high) });

/** 網站用的成對效果：勝率差與區間（百分點）、格數。 */
export interface PairedView { n: number; knight: number; control: number; diff: number; low: number; high: number }
function view(e: PairedEffect): PairedView {
  return { n: e.n, knight: pp(e.knight), control: pp(e.control), diff: pp(e.diff), low: pp(e.low), high: pp(e.high) };
}

export interface BotPaired {
  /** 這位騎士在這個引擎版本的抽樣：全部、藍方、紅方、各角色、各座位（[0] = 1家 … [9] = 0家）。 */
  all: PairedView;
  good: PairedView;
  evil: PairedView;
  roles: Record<string, PairedView>;
  seats: PairedView[];
  /** 抽樣跑完了沒（false = 還在跑，數字是目前為止的）。 */
  complete: boolean;
}

export interface BotToday {
  /** 今天「1 騎士 + 9 百科」抽查到幾格、成對效果（隨機抽，所以每位格數不一樣）。 */
  typeA: PairedView;
  /** 今天各座位、各角色抽到幾格（看平不平均）。 */
  seatCounts: number[];
  roleCounts: Record<string, number>;
  /** 今天全騎士桌坐了幾次。 */
  typeB: number;
}

export interface CoverageInfo {
  mode: ArenaSchedule['mode'];
  engineHash: string;
  /** 這個引擎版本的全百科對照跑了幾局（共 151,200）。 */
  reference: { games: number; total: number };
  /** 騎士抽樣：跑完幾位／共幾位；每位幾局（新的／改過的騎士；只有引擎改了的騎士跑一半）。 */
  sweep: { complete: number; knights: number; gamesPerKnight: number };
  /** 今天：1 騎士 + 9 百科（含對照）、全騎士桌各跑了幾局；目標；佔「全部配置」的比例（%）。 */
  typeA: { games: number; target: number; fullDay: number; pct: number };
  typeB: { games: number; target: number; fullDay: number; pct: number };
  /** 這一批之後還剩幾局沒排（下一批接著跑）。 */
  remainingGames: number;
}

export interface AllKnightsBoard {
  date: string;
  games: number;
  rows: { rank: number; id: string; name: string; n: number; winRate: number; expected: number; diff: number; low: number; high: number }[];
}

function counts(p: readonly Pair[]): number[] { return p.map((x) => x[0]); }

function rsTotal(t: RoleSeatTable): number {
  let n = 0;
  for (const r of ROLES_7) for (const [c] of t[r]) n += c;
  return n;
}

export function buildFullLeaderboard(args: {
  bots: readonly RegisteredBot[];
  state: ArenaState;
  schedule: ArenaSchedule;
  plan: Pick<WavePlan, 'remainingGames' | 'progress'>;
  generatedAt: string;
  rejected?: { id: string; errors: string[] }[];
}): Leaderboard {
  const { state } = args;
  const rows: LeaderboardBot[] = args.bots.map((b) => {
    const isRef = b.id === REFERENCE_ID;
    const k = state.knights[b.id];
    const st: BotStats | undefined = k?.stats;
    const ratings = st && !isRef ? botRatings(st) : null;
    const ref: SideRating = { rating: 1500, low: 1500, high: 1500 };
    const unrated: SideRating = { rating: 1500, low: 805, high: 2195 };
    const day = state.today.A.bots[b.id];
    const dayB = state.today.B.bots[b.id];
    const row: LeaderboardBot = {
      rank: 0,
      id: b.id,
      name: b.profile?.name ?? REFERENCE_NAME,
      author: b.source === 'community' || b.source === 'extra' ? b.profile?.author ?? null : null,
      source: b.source,
      title: b.title ?? null,
      tag: b.profile?.tag ?? null,
      style: b.profile?.style ?? REFERENCE_STYLE,
      knobs: b.profile ? profileKnobSummary(b.profile) : [],
      rating: ratings
        ? { overall: roundSide(ratings.overall), red: roundSide(ratings.red), blue: roundSide(ratings.blue) }
        : isRef ? { overall: ref, red: ref, blue: ref } : { overall: unrated, red: unrated, blue: unrated },
      seats: isRef ? state.reference.games * PLAYERS : st?.all[0] ?? 0,
      games: isRef ? state.reference.games : st?.all[0] ?? 0,
      red: isRef
        ? { seats: state.reference.games * 4, winRate: Math.round(controlRedWin(state.reference.control) * 1000) / 1000 }
        : { seats: st?.evil[0] ?? 0, winRate: st?.evil[0] ? Math.round((st.evil[1] / st.evil[0]) * 1000) / 1000 : 0 },
      blue: isRef
        ? { seats: state.reference.games * 6, winRate: Math.round((1 - controlRedWin(state.reference.control)) * 1000) / 1000 }
        : { seats: st?.good[0] ?? 0, winRate: st?.good[0] ? Math.round((st.good[1] / st.good[0]) * 1000) / 1000 : 0 },
      assassin: { tries: st?.assassin[0] ?? 0, hits: st?.assassin[1] ?? 0 },
      samples: b.profile?.samples ?? null,
      ...(describeChatMood(b.profile?.chatMood) ? { chatMood: describeChatMood(b.profile?.chatMood) } : {}),
    };
    if (st && !isRef) {
      row.paired = {
        all: view(pairedEffect(st.all)),
        good: view(pairedEffect(st.good)),
        evil: view(pairedEffect(st.evil)),
        roles: Object.fromEntries(ROLES_7.map((r) => [r, view(pairedEffect(st.roles[r]))])),
        seats: st.seats.map((p) => view(pairedEffect(p))),
        complete: k.complete,
      };
    }
    if (!isRef && (day || dayB)) {
      row.today = {
        typeA: view(pairedEffect(day?.all ?? [0, 0, 0, 0, 0])),
        seatCounts: day ? counts(day.seats) : new Array(PLAYERS).fill(0),
        roleCounts: Object.fromEntries(ROLES_7.map((r) => [r, day?.roles[r][0] ?? 0])),
        typeB: dayB ? rsTotal(dayB) : 0,
      };
    }
    return row;
  });
  // 還沒有任何抽樣的騎士（剛加入、這一批還沒輪到）排在最後；AI騎士_百科 是參考點，照分數排。
  const rated = (r: LeaderboardBot): number => (r.id === REFERENCE_ID || r.games > 0 ? 1 : 0);
  rows.sort((a, b) => rated(b) - rated(a) || b.rating.overall.rating - a.rating.overall.rating || a.id.localeCompare(b.id));
  rows.forEach((r, i) => { r.rank = i + 1; });

  const names = new Map(args.bots.map((b) => [b.id, b.profile?.name ?? REFERENCE_NAME]));
  const allRows = allKnightsRows(state.today.B).map((r, i) => ({
    rank: i + 1, id: r.id, name: names.get(r.id) ?? r.id, n: r.n,
    winRate: pp(r.winRate), expected: pp(r.expected), diff: pp(r.diff), low: pp(r.low), high: pp(r.high),
  }));
  const prog = (key: string): { total: number; done: number } => args.plan.progress.find((p) => p.key === key) ?? { total: 0, done: 0 };
  const knights = args.bots.filter((b) => b.id !== REFERENCE_ID);
  const fullA = CONFIGS * GAMES_PER_CONFIG;
  const coverage: CoverageInfo = {
    mode: args.schedule.mode,
    engineHash: state.engineHash,
    reference: { games: state.reference.games, total: CONFIGS },
    sweep: {
      complete: knights.filter((b) => state.knights[b.id]?.complete).length,
      knights: knights.length,
      gamesPerKnight: state.controls.configs * PLAYERS,
    },
    typeA: { games: state.today.A.games, target: prog('da').total, fullDay: fullA, pct: round1((state.today.A.games / fullA) * 100) },
    typeB: { games: state.today.B.games, target: prog('db').total, fullDay: CONFIGS, pct: round1((state.today.B.games / CONFIGS) * 100) },
    remainingGames: args.plan.remainingGames,
  };
  const red = controlRedWin(state.reference.control);
  return {
    schema: LEADERBOARD_SCHEMA,
    generatedAt: args.generatedAt,
    seed: `arena-v-${state.engineHash}`,
    games: Object.values(state.knights).reduce((a, k) => a + k.stats.all[0], 0) + state.reference.games,
    sizes: [10],
    reference: REFERENCE_ID,
    method: `1 位風格騎士對 9 位 AI騎士_百科：151,200 種配置（角色坐哪一家）× 10 個座位，每一局都有一局「同樣的牌、同樣的亂數、10 位全是 AI騎士_百科」的對照。`
      + `分數 = 騎士那一邊比對照多贏的機率換成 Elo 尺度（AI騎士_百科 = 1500；+100 分 ≈ 一整邊換成它時勝算 ×1.78），區間 = 95% 信賴區間。`
      + `騎士新加入或改過才重跑（每位 ${(state.controls.configs * PLAYERS).toLocaleString('en-US')} 局，10 個座位輪流坐）；只有引擎改了、騎士沒改時跑一半。`,
    baseRedWin: state.reference.control.games ? { 10: Math.round(red * 1000) / 1000 } : {},
    bots: rows,
    rejected: args.rejected ?? [],
    knobCatalog: knobCatalog(),
    coverage,
    allKnights: { date: state.today.date, games: state.today.B.games, rows: allRows },
  };
}
