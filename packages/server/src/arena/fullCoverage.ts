/**
 * AI 擂台「全配置」每日大賽（站長 2026-11-30「所有場上的配置*座位總共有 151200種組合對吧 我希望每天 AI擂台跑的就是這151200種組合
 * 每次都是 1個風格AI 對上 9個百科AI 所以最好能做到一天跑 151200 * 10 個座位的組合」；同日「分多批跑也可以 先做做看」；
 * 「或是直接全隨機 拿除了AI騎士_百科 以外的所有人隨機上場」）。全部是純函式；跑棋在 scripts/arenaDaily.ts。
 *
 * - 配置：10 人局 10 個座位發 10 張角色（梅林、派西、忠臣×4、刺客、莫甘娜、莫德雷德、奧伯倫），4 張忠臣互換算同一種 → 10!/4! = 151,200 種。
 *   第 c 種 = 6 張特殊角色依序（梅林、派西、刺客、莫甘娜、莫德雷德、奧伯倫）挑空位的混合進位數，剩下 4 個座位是忠臣。
 * - 格子：(配置 c, 騎士座位 s)，一天 151,200 × 10 = 1,512,000 格。每格一局：座位 s 坐一位風格騎士、其他 9 位是 AI騎士_百科。
 * - 對照：每個配置再打一局 10 位全是 AI騎士_百科（同一個 seed），所以每格都有一局「同樣的牌、同樣的亂數、只差那一位」的對照。
 *   一天 151,200 × 11 = 1,663,200 局。騎士那一邊的「勝率差」= 那一格的成對效果。
 * - 哪位騎士上場：每格從 AI騎士_百科 以外的名冊均勻隨機抽一位，只由 (seed, c, s) 決定（`pickKnight`）。
 *   之後想換成輪流制，只要換掉 `pickKnight` 這一個函式。
 * - 分批：一天的配置切成 `BLOCKS` 塊；每一批（GitHub 一次排程）跑還沒跑完的幾塊，跑完就記進 arena/today.json，下一批接著跑。
 */
import { createHash } from 'crypto';
import { seededRandom } from '../ai/benchmark/agreement';
import { ELO_BASE, ELO_SCALE, type SideRating } from './rating';
import type { ArenaSide } from './profile';
import type { Outcome } from './table';

export const FULL_SCHEMA = 1;
export const PLAYERS = 10;
/** 引擎發牌前的角色順序（AVALON_CONFIG[10].roles，所有角色開關都開）。 */
export const BASE_ROLES_10 = ['merlin', 'percival', 'loyal', 'loyal', 'loyal', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as const;
/** 挑座位的順序：6 張特殊角色；剩下的座位是忠臣。 */
export const SPECIAL_ROLES = ['merlin', 'percival', 'assassin', 'morgana', 'mordred', 'oberon'] as const;
export const ROLES_7 = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'] as const;
export type Role7 = typeof ROLES_7[number];
/** 10 × 9 × 8 × 7 × 6 × 5 = 151,200。 */
export const CONFIGS = 151_200;
export const CELLS = CONFIGS * PLAYERS;
/** 每個配置打幾局：1 局全百科對照 + 10 個騎士座位。 */
export const GAMES_PER_CONFIG = PLAYERS + 1;
export const GAMES_PER_DAY = CONFIGS * GAMES_PER_CONFIG;

const EVIL = new Set<string>(['assassin', 'morgana', 'mordred', 'oberon']);
export function teamOf(role: string): ArenaSide {
  return EVIL.has(role) ? 'evil' : 'good';
}

// ── 配置的編號 ───────────────────────────────────────────

/** 第 c 種配置：座位 0..9（1家..0家）各拿什麼角色。 */
export function decodeConfig(c: number): Role7[] {
  if (!Number.isInteger(c) || c < 0 || c >= CONFIGS) throw new Error(`配置編號 ${c} 超出 0..${CONFIGS - 1}`);
  const seats: (Role7 | null)[] = new Array(PLAYERS).fill(null);
  let rest = c;
  for (let k = 0; k < SPECIAL_ROLES.length; k++) {
    const base = PLAYERS - k;
    const d = rest % base;
    rest = Math.floor(rest / base);
    let free = -1;
    for (let s = 0; s < PLAYERS; s++) {
      if (seats[s] === null && ++free === d) { seats[s] = SPECIAL_ROLES[k]; break; }
    }
  }
  return seats.map((r) => r ?? 'loyal');
}

/** `decodeConfig` 的反向。 */
export function encodeConfig(roles: readonly string[]): number {
  if (roles.length !== PLAYERS) throw new Error('要 10 個座位');
  const used = new Array<boolean>(PLAYERS).fill(false);
  let c = 0;
  let mult = 1;
  for (let k = 0; k < SPECIAL_ROLES.length; k++) {
    const seat = roles.indexOf(SPECIAL_ROLES[k]);
    if (seat < 0 || roles.lastIndexOf(SPECIAL_ROLES[k]) !== seat) throw new Error(`${SPECIAL_ROLES[k]} 要剛好一個`);
    let d = 0;
    for (let s = 0; s < seat; s++) if (!used[s]) d++;
    used[seat] = true;
    c += d * mult;
    mult *= PLAYERS - k;
  }
  if (roles.filter((r) => r === 'loyal').length !== 4) throw new Error('要剛好 4 個忠臣');
  return c;
}

// ── 誰上場、種子 ─────────────────────────────────────────

/** 一天的 seed；同一天重跑 = 同樣的局。 */
export function fullDaySeed(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`日期要是 YYYY-MM-DD，收到「${date}」`);
  return `arena-full-${date}`;
}

/** 第 c 種配置的對局 seed：對照局和 10 局騎士局共用（共同亂數）。 */
export function configSeed(seed: string, c: number): string {
  return `${seed}|c${c}`;
}

/**
 * 格子 (c, s) 由哪位騎士上場：從 `knights`（AI騎士_百科 以外的名冊，依 id 排好）均勻隨機抽一位，只由 (seed, c, s) 決定。
 * 想換成輪流制時只換這個函式（例如 `knights[(c * PLAYERS + s + dayIndex) % knights.length]`）。
 */
export function pickKnight(seed: string, c: number, s: number, knights: readonly string[]): string {
  if (knights.length === 0) throw new Error('沒有任何風格騎士可以上場');
  return knights[Math.floor(seededRandom(`${seed}|c${c}|s${s}|knight`)() * knights.length)];
}

// ── 引擎發牌 ─────────────────────────────────────────────

/**
 * 讓引擎 `startGame()` 的兩次洗牌（座位、角色；GameEngine.shufflePlayerSeats / assignRoles，各 n−1 次 Math.random）
 * 剛好得到「加入順序 = 座位順序」與指定的角色。回傳那 18 個亂數；之後的亂數照常由 seed 決定。
 * 跑完一定要核對（`playTable` 的 `forcedRoles` 會核對每個座位），引擎改了洗牌方式就會直接丟錯，不會默默發錯牌。
 */
export function setupDraws(target: readonly string[]): number[] {
  const n = target.length;
  const draws: number[] = [];
  // 座位洗牌：每一步都 j = i（不換）。
  for (let i = n - 1; i > 0; i--) draws.push((i + 0.5) / (i + 1));
  // 角色洗牌：從引擎的原始順序倒著把目標角色換到位置 i。
  const a: string[] = [...BASE_ROLES_10];
  if (a.length !== n) throw new Error('只支援 10 人局');
  for (let i = n - 1; i > 0; i--) {
    let j = -1;
    for (let k = 0; k <= i; k++) if (a[k] === target[i]) { j = k; break; }
    if (j < 0) throw new Error(`角色 ${target[i]} 數量不對`);
    [a[i], a[j]] = [a[j], a[i]];
    draws.push((j + 0.5) / (i + 1));
  }
  if (a[0] !== target[0]) throw new Error('角色數量不對');
  return draws;
}

// ── 結果字元 ─────────────────────────────────────────────

const OUT: Record<Outcome, string> = { threeRed: 'R', merlinKilled: 'K', threeBlue: 'B' };
const OUT_BACK: Record<string, Outcome> = { R: 'threeRed', K: 'merlinKilled', B: 'threeBlue' };
export function outcomeCode(o: Outcome): string { return OUT[o]; }
export function outcomeOf(code: string): Outcome {
  const o = OUT_BACK[code];
  if (!o) throw new Error(`看不懂的結果字元「${code}」`);
  return o;
}
function winnerOf(o: Outcome): ArenaSide { return o === 'threeBlue' ? 'good' : 'evil'; }

// ── 成對效果的充分統計 ─────────────────────────────────────

/** [格數, 騎士那邊贏, 對照那邊贏, 騎士贏而對照輸, 騎士輸而對照贏]。 */
export type Pair = [number, number, number, number, number];
const zero = (): Pair => [0, 0, 0, 0, 0];

export interface BotStats {
  /** 這隻騎士 profile 的雜湊。 */
  profileHash: string;
  all: Pair;
  good: Pair;
  evil: Pair;
  roles: Record<Role7, Pair>;
  /** [0] = 1家 … [9] = 0家。 */
  seats: Pair[];
  /** 騎士拿刺客、三藍進刺殺時：出手次數、刺中次數、同一格全百科的刺中次數。 */
  assassin: [number, number, number];
}

export function emptyBotStats(profileHash: string): BotStats {
  const roles = Object.fromEntries(ROLES_7.map((r) => [r, zero()])) as Record<Role7, Pair>;
  return { profileHash, all: zero(), good: zero(), evil: zero(), roles, seats: Array.from({ length: PLAYERS }, zero), assassin: [0, 0, 0] };
}

export interface ControlStats {
  /** 全百科對照局數與各結果次數。 */
  games: number;
  threeRed: number;
  merlinKilled: number;
  threeBlue: number;
}

export function profileHash(profile: unknown): string {
  return createHash('sha256').update(JSON.stringify(profile ?? null)).digest('hex').slice(0, 12);
}

const Z = 1.959964;

export interface PairedEffect {
  /** 格數。 */
  n: number;
  /** 騎士那一邊的勝率、同一格全百科時那一邊的勝率。 */
  knight: number;
  control: number;
  /** 勝率差（騎士 − 對照）與 95% 區間。 */
  diff: number;
  low: number;
  high: number;
}

export function pairedEffect(p: Pair): PairedEffect {
  const [n, kw, cw, n10, n01] = p;
  if (n === 0) return { n: 0, knight: 0, control: 0, diff: 0, low: 0, high: 0 };
  const diff = (kw - cw) / n;
  const variance = n > 1 ? ((n10 + n01) / n - diff * diff) * (n / (n - 1)) : 0;
  const half = Z * Math.sqrt(Math.max(variance, 0) / n);
  return { n, knight: kw / n, control: cw / n, diff, low: diff - half, high: diff + half };
}

/**
 * 成對結果換成和以前一樣的 Elo 尺度（rating.ts：logit P(紅贏) 裡每一邊是座位的平均，一位騎士只佔那一邊的 1/邊人數）：
 *   分數 = 1500 + ELO_SCALE × 邊人數 × (logit 騎士那邊勝率 − logit 對照勝率)，區間用 delta method。
 */
export function sideRatingFromPair(p: Pair, sideSize: number): SideRating {
  const [n, kw, cw] = p;
  if (n === 0) return { rating: ELO_BASE, low: ELO_BASE - 400, high: ELO_BASE + 400 };
  const pk = (kw + 0.5) / (n + 1);
  const pc = (cw + 0.5) / (n + 1);
  const logit = (x: number): number => Math.log(x / (1 - x));
  const mean = sideSize * (logit(pk) - logit(pc));
  const e = pairedEffect(p);
  const pm = (pk + pc) / 2;
  // 區間用 logit 尺度、最寬 ±4（約 ±695 分），局數很少時不要印出幾千分的區間。
  const half = Math.min(4, (sideSize * ((e.high - e.diff) || Z / Math.sqrt(n))) / (pm * (1 - pm)));
  return { rating: ELO_BASE + ELO_SCALE * mean, low: ELO_BASE + ELO_SCALE * (mean - half), high: ELO_BASE + ELO_SCALE * (mean + half) };
}

export function botRatings(b: BotStats): { overall: SideRating; red: SideRating; blue: SideRating } {
  const red = sideRatingFromPair(b.evil, 4);
  const blue = sideRatingFromPair(b.good, 6);
  const half = (x: SideRating): number => (x.high - x.low) / 2;
  const rating = (red.rating + blue.rating) / 2;
  const h = Math.sqrt(half(red) ** 2 + half(blue) ** 2) / 2;
  return { overall: { rating, low: rating - h, high: rating + h }, red, blue };
}

export function controlRedWin(c: ControlStats): number {
  return c.games ? (c.threeRed + c.merlinKilled) / c.games : 0;
}

/** 全騎士桌（B）：10 個座位從 AI騎士_百科 以外的名冊不重複隨機抽，只由 (seed, c) 決定。 */
export function drawTableKnights(seed: string, c: number, knights: readonly string[]): string[] {
  if (knights.length < PLAYERS) throw new Error(`全騎士桌要至少 ${PLAYERS} 位風格騎士，名冊只有 ${knights.length} 位`);
  const rnd = seededRandom(`${seed}|c${c}|allKnights`);
  const pool = [...knights];
  for (let i = 0; i < PLAYERS; i++) {
    const j = i + Math.floor(rnd() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, PLAYERS);
}

/** 抽 `count` 個配置（系統抽樣：每隔 151,200 / count 個取一個，起點由 `salt` 決定）；`count` ≥ 151,200 = 全部。 */
export function sampleConfigs(count: number, salt: string): number[] {
  if (!Number.isInteger(count) || count < 0) throw new Error('配置數要是非負整數');
  if (count >= CONFIGS) return Array.from({ length: CONFIGS }, (_, c) => c);
  const u = seededRandom(`${salt}|sample`)();
  const out: number[] = [];
  for (let j = 0; j < count; j++) out.push(Math.min(CONFIGS - 1, Math.floor(((j + u) * CONFIGS) / count)));
  return [...new Set(out)];
}

// ── 排程設定（arena/schedule.json） ─────────────────────────

export interface ArenaSchedule {
  /**
   * 'lean'（預設；站長 2026-11-30 選效率）：引擎或騎士改了才重跑那位騎士（抽樣 `sweepGames` 局），每天只抽查 `dailyTypeA` + `dailyTypeB` 局。
   * 'full'：每天跑滿 151,200 × 11 局（1 騎士 + 9 百科，含全百科對照）＋ 151,200 局全騎士桌。只要把這一個值改成 'full'。
   */
  mode: 'lean' | 'full';
  /** lean：每天「1 位騎士 + 9 位百科」抽查幾局（含同一配置的全百科對照，每個配置 11 局）。 */
  dailyTypeA: number;
  /** lean：每天全騎士桌幾局。 */
  dailyTypeB: number;
  /** 騎士新加入或改過時，跑幾局（10 個座位輪流坐，配置系統抽樣，所以座位 × 角色平均）。只有引擎改了、騎士沒改時跑一半（隔一個取一個配置）。 */
  sweepGames: number;
  /** true：騎士改過時跑滿 1,512,000 格（全部配置 × 10 個座位）。 */
  sweepExhaustive: boolean;
  /** 引擎改了（新的版本）時，跑一次 151,200 局全百科對照（不是每天）。 */
  referenceOnEngineChange: boolean;
  /** 每一塊（一個 GitHub job）最多幾局。 */
  gamesPerBlock: number;
  /** 每一批最多幾塊（同時跑幾個 job）：預設 8，GitHub 免費帳號一次 20 個 job，留 12 個以上給其他 CI。 */
  maxBlocksPerWave: number;
}

export const DEFAULT_SCHEDULE: ArenaSchedule = {
  mode: 'lean', dailyTypeA: 30_000, dailyTypeB: 30_000, sweepGames: 20_000, sweepExhaustive: false,
  referenceOnEngineChange: true, gamesPerBlock: 20_000, maxBlocksPerWave: 8,
};

export function parseSchedule(raw: unknown): ArenaSchedule {
  const r = (raw ?? {}) as Partial<ArenaSchedule>;
  const int = (v: unknown, d: number, lo: number, hi: number): number => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? v as number : d);
  const d = DEFAULT_SCHEDULE;
  return {
    mode: r.mode === 'full' ? 'full' : 'lean',
    dailyTypeA: int(r.dailyTypeA, d.dailyTypeA, 0, GAMES_PER_DAY),
    dailyTypeB: int(r.dailyTypeB, d.dailyTypeB, 0, CONFIGS),
    sweepGames: int(r.sweepGames, d.sweepGames, 10, CELLS),
    sweepExhaustive: r.sweepExhaustive === true,
    referenceOnEngineChange: r.referenceOnEngineChange !== false,
    gamesPerBlock: int(r.gamesPerBlock, d.gamesPerBlock, 11, 200_000),
    maxBlocksPerWave: int(r.maxBlocksPerWave, d.maxBlocksPerWave, 1, 20),
  };
}

// ── 工作、分塊 ───────────────────────────────────────────

/**
 * A：1 位騎士 + 9 位百科，每個配置 11 局（全百科對照 + 騎士坐 1家..0家，騎士隨機）；
 * C：全百科對照，每個配置 1 局；S：某一位騎士的抽樣，每個配置 10 局（他坐 1家..0家，對照另外跑 C）；B：全騎士桌，每個配置 1 局。
 */
export type TaskType = 'A' | 'C' | 'S' | 'B';
export const GAMES_PER: Record<TaskType, number> = { A: GAMES_PER_CONFIG, C: 1, S: PLAYERS, B: 1 };

export interface Block {
  /** `<工作>#<第幾塊>`。 */
  id: string;
  task: string;
  type: TaskType;
  seed: string;
  knight?: string;
  configs: number[];
}

export interface Task { key: string; type: TaskType; seed: string; knight?: string; configs: number[]; done: readonly string[] }

export function taskBlocks(t: Task, gamesPerBlock: number): Block[] {
  const per = Math.max(1, Math.floor(gamesPerBlock / GAMES_PER[t.type]));
  const out: Block[] = [];
  for (let b = 0; b * per < t.configs.length; b++) {
    const blk: Block = { id: `${t.key}#${b}`, task: t.key, type: t.type, seed: t.seed, configs: t.configs.slice(b * per, (b + 1) * per) };
    if (t.knight) blk.knight = t.knight;
    out.push(blk);
  }
  return out;
}

export function blockGames(b: Pick<Block, 'type' | 'configs'>): number {
  return b.configs.length * GAMES_PER[b.type];
}

// ── 狀態（arena/state.json，commit 在 main） ───────────────────

/** 依角色 × 座位：[局數, 那一邊贏的局數]；[角色][座位 0..9]。 */
export type RoleSeatTable = Record<Role7, [number, number][]>;
export function emptyRoleSeat(): RoleSeatTable {
  return Object.fromEntries(ROLES_7.map((r) => [r, Array.from({ length: PLAYERS }, () => [0, 0] as [number, number])])) as RoleSeatTable;
}

export interface KnightSweep {
  profileHash: string;
  doneBlocks: string[];
  /** 全部塊都跑完了（這個引擎版本 + 這份 profile 不會再跑）。 */
  complete: boolean;
  /** true = 只有引擎改了、這位騎士沒改：抽樣跑一半（`sweepGames` / 2）。 */
  half?: boolean;
  stats: BotStats;
}

export interface ArenaState {
  schema: number;
  /** 引擎版本（src/ai、src/arena、src/game、packages/shared 的雜湊）：變了就全部重來。 */
  engineHash: string;
  /** 騎士抽樣共用的全百科對照（S 工作的配置）：每個配置一個結果字元，「.」= 還沒跑。 */
  controls: { configs: number; doneBlocks: string[]; outcomes: string };
  /** 這個引擎版本的全百科對照（151,200 局，一個版本跑一次）：只留彙總。 */
  reference: { doneBlocks: string[]; games: number; control: ControlStats; roleSeat: RoleSeatTable };
  knights: Record<string, KnightSweep>;
  /** 舊引擎版本量過的騎士 profile 雜湊：引擎改了而騎士沒改，就只跑一半。 */
  known?: Record<string, string>;
  today: {
    date: string;
    runs: number;
    games: number;
    A: { doneBlocks: string[]; games: number; control: ControlStats; bots: Record<string, BotStats> };
    B: { doneBlocks: string[]; games: number; roleSeat: RoleSeatTable; bots: Record<string, RoleSeatTable> };
  };
}

const emptyControl = (): ControlStats => ({ games: 0, threeRed: 0, merlinKilled: 0, threeBlue: 0 });

export function emptyDay(date: string): ArenaState['today'] {
  return {
    date, runs: 0, games: 0,
    A: { doneBlocks: [], games: 0, control: emptyControl(), bots: {} },
    B: { doneBlocks: [], games: 0, roleSeat: emptyRoleSeat(), bots: {} },
  };
}

export function emptyState(engineHash: string, date: string, controlConfigs: number): ArenaState {
  return {
    schema: FULL_SCHEMA, engineHash,
    controls: { configs: controlConfigs, doneBlocks: [], outcomes: '.'.repeat(controlConfigs) },
    reference: { doneBlocks: [], games: 0, control: emptyControl(), roleSeat: emptyRoleSeat() },
    knights: {},
    today: emptyDay(date),
  };
}

export function engineSeed(engineHash: string): string { return `arena-v-${engineHash}`; }
export function daySeed(date: string): string { return fullDaySeed(date); }

/** 騎士抽樣要幾個配置。 */
export function sweepConfigCount(s: ArenaSchedule): number {
  return s.sweepExhaustive ? CONFIGS : Math.min(CONFIGS, Math.ceil(s.sweepGames / PLAYERS));
}

/**
 * 讀進來的 state.json → 這一輪用的狀態：引擎版本變了或抽樣大小變了就從頭來；日期換了就換新的一天。
 */
export function loadState(raw: unknown, engineHash: string, date: string, schedule: ArenaSchedule): ArenaState {
  const n = sweepConfigCount(schedule);
  const s = raw as Partial<ArenaState> | null;
  if (!s || s.schema !== FULL_SCHEMA || !s.controls || !s.reference || !s.knights || !s.today) return emptyState(engineHash, date, n);
  if (s.engineHash !== engineHash || s.controls.configs !== n) {
    // 新的引擎版本（或抽樣大小變了）：從頭來，但記得哪些騎士 profile 量過，沒改的騎士只跑一半。
    const fresh = emptyState(engineHash, date, n);
    fresh.known = { ...(s.known ?? {}) };
    for (const [id, k] of Object.entries(s.knights)) if (k?.profileHash) fresh.known[id] = k.profileHash;
    if (s.today.date === date) fresh.today = s.today as ArenaState['today'];
    return fresh;
  }
  const st = s as ArenaState;
  if (st.today.date !== date) st.today = emptyDay(date);
  return st;
}

export interface Roster {
  /** AI騎士_百科 以外的參賽者 id（排好）。 */
  knights: string[];
  /** id → profile 雜湊。 */
  hashes: Map<string, string>;
}

/** 每日抽查（lean）或每天跑滿（full）的配置數。 */
export function dailyConfigCounts(s: ArenaSchedule): { A: number; B: number } {
  if (s.mode === 'full') return { A: CONFIGS, B: CONFIGS };
  return { A: Math.min(CONFIGS, Math.round(s.dailyTypeA / GAMES_PER_CONFIG)), B: Math.min(CONFIGS, s.dailyTypeB) };
}

/** 隔一個取一個配置（引擎改了、騎士沒改時的半份抽樣；仍是系統抽樣，座位 × 角色平均）。 */
export function halfConfigs(configs: readonly number[]): number[] {
  return configs.filter((_, i) => i % 2 === 0);
}

/** 這位騎士這個引擎版本的抽樣：新的／改過的跑全份，只有引擎改了跑半份；已經開始跑的照原本的份量。 */
export function knightSweepTask(state: ArenaState, id: string, hash: string | undefined, sweepConfigs: readonly number[]): Task {
  const k = state.knights[id];
  const started = !!k && k.profileHash === hash;
  const half = started ? !!k.half : hash !== undefined && state.known?.[id] === hash;
  return {
    key: `${half ? 'swh' : 'sw'}:${id}`, type: 'S', seed: engineSeed(state.engineHash), knight: id,
    configs: half ? halfConfigs(sweepConfigs) : [...sweepConfigs], done: started ? k.doneBlocks : [],
  };
}

/**
 * 依序列出所有工作（還沒做完的塊才會被排進這一批）：
 *   1. 騎士抽樣共用的全百科對照（很小，騎士抽樣要先有它才能成對）
 *   2. 騎士抽樣（S）：新的／改過的 20,000 局，只有引擎改了 10,000 局 3. 今天的「1 騎士 + 9 百科」（A，自帶對照）
 *   4. 今天的全騎士桌（B） 5. 這個引擎版本的全百科對照（C，一個版本一次，最低優先、分好幾批慢慢跑）
 */
export function listTasks(state: ArenaState, schedule: ArenaSchedule, roster: Roster): Task[] {
  const eseed = engineSeed(state.engineHash);
  const dseed = daySeed(state.today.date);
  const sweepConfigs = sampleConfigs(state.controls.configs, eseed);
  const tasks: Task[] = [{ key: 'ctl', type: 'C', seed: eseed, configs: sweepConfigs, done: state.controls.doneBlocks }];
  for (const id of roster.knights) tasks.push(knightSweepTask(state, id, roster.hashes.get(id), sweepConfigs));
  const daily = dailyConfigCounts(schedule);
  if (daily.A > 0) tasks.push({ key: 'da', type: 'A', seed: dseed, configs: sampleConfigs(daily.A, `${dseed}|A`), done: state.today.A.doneBlocks });
  if (daily.B > 0 && roster.knights.length >= PLAYERS) {
    tasks.push({ key: 'db', type: 'B', seed: dseed, configs: sampleConfigs(daily.B, `${dseed}|B`), done: state.today.B.doneBlocks });
  }
  // 騎士跑滿全部配置時，騎士抽樣的對照（1.）就是完整的全百科對照，不必另外跑。
  if (schedule.referenceOnEngineChange && state.controls.configs < CONFIGS) {
    tasks.push({ key: 'ref', type: 'C', seed: eseed, configs: sampleConfigs(CONFIGS, eseed), done: state.reference.doneBlocks });
  }
  return tasks;
}

export interface WavePlan {
  /** 這一批要跑的塊。 */
  blocks: Block[];
  /** 這一批之後還剩幾局沒排（下一批接著跑）。 */
  remainingGames: number;
  /** 每種工作：總局數、已完成局數。 */
  progress: { key: string; type: TaskType; total: number; done: number }[];
}

export function planWave(state: ArenaState, schedule: ArenaSchedule, roster: Roster): WavePlan {
  const blocks: Block[] = [];
  let remaining = 0;
  const progress: WavePlan['progress'] = [];
  for (const t of listTasks(state, schedule, roster)) {
    const done = new Set(t.done);
    let total = 0; let doneGames = 0;
    for (const b of taskBlocks(t, schedule.gamesPerBlock)) {
      const g = blockGames(b);
      total += g;
      if (done.has(b.id)) { doneGames += g; continue; }
      if (blocks.length < schedule.maxBlocksPerWave) blocks.push(b);
      else remaining += g;
    }
    progress.push({ key: t.key, type: t.type, total, done: doneGames });
  }
  return { blocks, remainingGames: remaining, progress };
}

// ── 分片結果（一個 GitHub job 跑一塊） ───────────────────────

export interface BlockResult {
  schema: number;
  format: 'full-block';
  engineHash: string;
  rosterHash: string;
  block: Block;
  /** configs[k] 的結果：GAMES_PER[type] 個字元（R 三紅、K 刺中梅林、B 三藍）。A = 對照 + 1家..0家；S = 1家..0家。 */
  results: string[];
  elapsedSec: number;
  workers: number;
}

function addPair(p: Pair, k: boolean, c: boolean): void {
  p[0]++;
  if (k) p[1]++;
  if (c) p[2]++;
  if (k && !c) p[3]++;
  if (!k && c) p[4]++;
}

/** 騎士坐 s 家、拿 roles[s]：結果 outcome，同一配置全百科是 control。 */
export function addKnightGame(b: BotStats, roles: readonly Role7[], s: number, outcome: Outcome, control: Outcome): void {
  const role = roles[s];
  const side = teamOf(role);
  const kWin = winnerOf(outcome) === side;
  const cWin = winnerOf(control) === side;
  addPair(b.all, kWin, cWin);
  addPair(b[side], kWin, cWin);
  addPair(b.roles[role], kWin, cWin);
  addPair(b.seats[s], kWin, cWin);
  if (role === 'assassin' && outcome !== 'threeRed') {
    b.assassin[0]++;
    if (outcome === 'merlinKilled') b.assassin[1]++;
    if (control === 'merlinKilled') b.assassin[2]++;
  }
}

function addControl(c: ControlStats, o: Outcome): void {
  c.games++;
  c[o]++;
}

function addRoleSeat(t: RoleSeatTable, roles: readonly Role7[], o: Outcome, seats?: readonly number[]): void {
  for (const s of seats ?? roles.map((_, i) => i)) {
    const cell = t[roles[s]][s];
    cell[0]++;
    if (winnerOf(o) === teamOf(roles[s])) cell[1]++;
  }
}

/**
 * 把這一批的結果記進狀態（先處理騎士抽樣的對照，S 才配得到對照；配不到就不算完成，下一批重跑）。
 * 回傳：這一批收進來幾局、略過了哪些塊。
 */
export function applyBlocks(state: ArenaState, files: readonly BlockResult[], roster: Roster): { games: number; skipped: string[] } {
  const order: Record<TaskType, number> = { C: 0, S: 1, A: 2, B: 3 };
  const sorted = [...files].sort((a, b) => order[a.block.type] - order[b.block.type] || a.block.id.localeCompare(b.block.id));
  const eseed = engineSeed(state.engineHash);
  const sweepIndex = new Map(sampleConfigs(state.controls.configs, eseed).map((c, i) => [c, i]));
  const skipped: string[] = [];
  let games = 0;
  const outs = state.controls.outcomes.split('');
  for (const f of sorted) {
    const { block } = f;
    if (f.schema !== FULL_SCHEMA || f.format !== 'full-block') throw new Error(`${block?.id}：分片格式不認得`);
    if (f.engineHash !== state.engineHash) { skipped.push(`${block.id}（引擎版本不同）`); continue; }
    if (f.results.length !== block.configs.length || f.results.some((r) => r.length !== GAMES_PER[block.type])) {
      throw new Error(`${block.id}：結果數和配置數對不起來`);
    }
    if (block.task === 'ctl') {
      if (state.controls.doneBlocks.includes(block.id)) continue;
      block.configs.forEach((c, k) => { const i = sweepIndex.get(c); if (i !== undefined) outs[i] = f.results[k]; });
      state.controls.doneBlocks.push(block.id);
    } else if (block.type === 'S') {
      const id = block.knight!;
      const h = roster.hashes.get(id);
      if (h === undefined) { skipped.push(`${block.id}（名冊沒有這位）`); continue; }
      const half = block.task.startsWith('swh:');
      if (!state.knights[id] || state.knights[id].profileHash !== h) {
        state.knights[id] = { profileHash: h, doneBlocks: [], complete: false, half, stats: emptyBotStats(h) };
      }
      const k = state.knights[id];
      if (!!k.half !== half) { skipped.push(`${block.id}（抽樣份量和已經開始的不同）`); continue; }
      if (k.doneBlocks.includes(block.id)) continue;
      const ctl = block.configs.map((c) => outs[sweepIndex.get(c) ?? -1]);
      if (ctl.some((x) => x === undefined || x === '.')) { skipped.push(`${block.id}（對照還沒跑完）`); continue; }
      block.configs.forEach((c, j) => {
        const roles = decodeConfig(c);
        const control = outcomeOf(ctl[j]);
        for (let s = 0; s < PLAYERS; s++) addKnightGame(k.stats, roles, s, outcomeOf(f.results[j][s]), control);
      });
      k.doneBlocks.push(block.id);
    } else if (block.task === 'da') {
      const day = state.today.A;
      if (day.doneBlocks.includes(block.id)) continue;
      block.configs.forEach((c, j) => {
        const roles = decodeConfig(c);
        const control = outcomeOf(f.results[j][0]);
        addControl(day.control, control);
        for (let s = 0; s < PLAYERS; s++) {
          const id = pickKnight(block.seed, c, s, roster.knights);
          day.bots[id] ??= emptyBotStats(roster.hashes.get(id) ?? '');
          addKnightGame(day.bots[id], roles, s, outcomeOf(f.results[j][1 + s]), control);
        }
      });
      day.doneBlocks.push(block.id);
      day.games += blockGames(block);
    } else if (block.task === 'ref') {
      const ref = state.reference;
      if (ref.doneBlocks.includes(block.id)) continue;
      block.configs.forEach((c, j) => {
        const o = outcomeOf(f.results[j]);
        addControl(ref.control, o);
        addRoleSeat(ref.roleSeat, decodeConfig(c), o);
      });
      ref.doneBlocks.push(block.id);
      ref.games += blockGames(block);
    } else if (block.task === 'db') {
      const day = state.today.B;
      if (day.doneBlocks.includes(block.id)) continue;
      block.configs.forEach((c, j) => {
        const roles = decodeConfig(c);
        const o = outcomeOf(f.results[j]);
        addRoleSeat(day.roleSeat, roles, o);
        drawTableKnights(block.seed, c, roster.knights).forEach((id, s) => addRoleSeat(day.bots[id] ??= emptyRoleSeat(), roles, o, [s]));
      });
      day.doneBlocks.push(block.id);
      day.games += blockGames(block);
    } else {
      skipped.push(`${block.id}（不認得的工作）`);
      continue;
    }
    games += blockGames(block);
  }
  state.controls.outcomes = outs.join('');
  return { games, skipped };
}

/** 騎士抽樣是不是全部塊都跑完了（`gamesPerBlock` 要和排程同一個）。 */
export function markComplete(state: ArenaState, schedule: ArenaSchedule): void {
  const configs = sampleConfigs(state.controls.configs, engineSeed(state.engineHash));
  for (const [id, k] of Object.entries(state.knights)) {
    const ids = taskBlocks({ key: `${k.half ? 'swh' : 'sw'}:${id}`, type: 'S', seed: '', configs: k.half ? halfConfigs(configs) : configs, done: [] }, schedule.gamesPerBlock).map((b) => b.id);
    k.complete = ids.every((b) => k.doneBlocks.includes(b));
  }
}

// ── 全騎士桌的分數 ───────────────────────────────────────

export interface AllKnightsRow {
  id: string;
  n: number;
  /** 這位騎士那一邊的勝率。 */
  winRate: number;
  /** 同樣的角色、同樣的座位，全騎士桌所有人的平均勝率（依他坐過的角色 × 座位加權）。 */
  expected: number;
  /** 勝率 − 期望（百分點用 ×100），95% 區間。 */
  diff: number;
  low: number;
  high: number;
}

/** 全騎士桌：每位騎士那一邊的勝率減掉「同一個角色、同一個座位」的平均勝率。 */
export function allKnightsRows(day: ArenaState['today']['B']): AllKnightsRow[] {
  const rows: AllKnightsRow[] = [];
  for (const [id, t] of Object.entries(day.bots)) {
    let n = 0; let w = 0; let e = 0; let v = 0;
    for (const role of ROLES_7) {
      t[role].forEach(([cn, cw], s) => {
        if (!cn) return;
        const [an, aw] = day.roleSeat[role][s];
        const p = an ? aw / an : 0.5;
        n += cn; w += cw; e += cn * p; v += cn * p * (1 - p);
      });
    }
    if (!n) continue;
    const diff = (w - e) / n;
    const half = Z * Math.sqrt(v) / n;
    rows.push({ id, n, winRate: w / n, expected: e / n, diff, low: diff - half, high: diff + half });
  }
  return rows.sort((a, b) => b.diff - a.diff || a.id.localeCompare(b.id));
}
