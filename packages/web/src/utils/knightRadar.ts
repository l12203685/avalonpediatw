/**
 * AI騎士 的雷達圖數字（玩家建議：「點開 AI騎士 後能看雷達資料，跟真人玩家統計的雷達一樣」）。
 *
 * 用跟真人玩家雷達（components/analysis/radar/radarModel.ts）同一組八個軸、同一個畫圖元件（RadarPanel），
 * 數字來自擂台排行榜 arena/leaderboard.json 上已經有的欄位，不另外去跑模擬。每一軸的算法（單位都是 0–100）：
 *
 *  - winRate（最終勝率）= (紅方坐位數 × 紅方勝率 + 藍方坐位數 × 藍方勝率) ÷ 兩邊坐位數。真人：所有場次自己那一方贏的比例。
 *  - redWinRate（紅方最終勝率）= 排行榜的紅方勝率。真人：當紅方的場次紅方贏的比例。
 *  - redMerlinKillRate（紅方刺中率）= 這位騎士當刺客、而且藍方做完三個任務的局，梅林被刺中的比例（assassin.hits ÷ assassin.tries）。
 *    跟真人的差別：真人算「紅方任何角色、藍方做完三個任務的局」，擂台只記錄「當刺客那一局」的刺殺，所以只看刺客座位；
 *    這正好是騎士自己做的決定（別的紅方角色刺不刺中不是他決定的）。
 *  - roleTheory（角色理論）= 7 個角色各自的勝率，照 10 人局抽到各角色的機率加權（梅林、派西維爾、刺客、莫甘娜、莫德雷德、奧伯倫各 1/10，
 *    忠臣 4/10）。每個角色的勝率取自成對抽樣（paired.roles：1 位騎士 + 9 位百科 AI 的全配置抽樣）。真人：每個角色近 N 場的勝率照同一組機率加權。
 *  - positionTheory（位置理論）= 十個座位（1家…0家）的勝率平均（paired.seats）。真人：近 100 場每個座位勝率平均。
 *  - experience（經驗）= 擂台打過的局數 ÷ 10，最多 100（跟真人同一個算式；擂台每位騎士都打很多局，所以通常都滿格，
 *    它只用來看「有沒有打過」，不當強弱來比）。
 *  - blueMerlinProtect（藍方梅林存活率）、missionWinRate（任務勝率）：擂台排行榜目前只記每一邊的勝負，沒有分
 *    「三個任務結果」和「刺殺結果」，所以這兩軸一律不畫、顯示「樣本不足」，不用別的數字硬湊。
 *
 * 樣本不夠就是 null（圖上不畫、表上寫樣本不足）：一邊的坐位數 < MIN_SEATS、刺客局 < MIN_ASSASSIN、
 * 任一個角色或座位的局數 < MIN_CELL。AI騎士_百科 是對照組，排行榜上沒有它自己的成對抽樣；它的角色、座位勝率改用
 * 其他騎士「同一批全百科對照」的合併數字（每位騎士的 control，局數加權），套同一個算法。
 */
import type { ArenaBot, ArenaCell } from './arena';
import { AXIS_ORDER, type AxisRow } from '../components/analysis/radar/radarModel';

/** 一邊（紅方、藍方）的坐位數至少要有這麼多才算勝率。 */
export const MIN_SEATS = 100;
/** 當刺客的局數至少要有這麼多才算刺中率。 */
export const MIN_ASSASSIN = 30;
/** 角色理論、位置理論：每一格（一個角色、一個座位）至少要有這麼多局。 */
export const MIN_CELL = 30;

/** 10 人局各角色被抽到的機率（梅林、派西維爾、刺客、莫甘娜、莫德雷德、奧伯倫各 1 位，忠臣 4 位）。 */
export const ROLE_WEIGHT: Readonly<Record<string, number>> = {
  merlin: 0.1, percival: 0.1, assassin: 0.1, morgana: 0.1, mordred: 0.1, oberon: 0.1, loyal: 0.4,
};

/** 百科（對照組）的角色、座位勝率：各騎士那一批「全換成百科」的對照數字合併（局數加權；win 是百分點）。 */
export interface PooledControl {
  roles: Record<string, { n: number; win: number }>;
  /** [0] = 1家 … [9] = 0家。 */
  seats: { n: number; win: number }[];
}

/** 合併所有騎士的對照；沒有任何騎士有成對抽樣就回 null。 */
export function pooledControl(bots: readonly ArenaBot[]): PooledControl | null {
  const roleAcc: Record<string, { n: number; w: number }> = {};
  const seatAcc = Array.from({ length: 10 }, () => ({ n: 0, w: 0 }));
  let any = false;
  for (const b of bots) {
    const p = b.paired;
    if (!p) continue;
    for (const [role, c] of Object.entries(p.roles ?? {})) {
      if (c.n <= 0) continue;
      const a = (roleAcc[role] ??= { n: 0, w: 0 });
      a.n += c.n; a.w += c.n * c.control; any = true;
    }
    (p.seats ?? []).slice(0, 10).forEach((c, i) => {
      if (c.n <= 0) return;
      seatAcc[i].n += c.n; seatAcc[i].w += c.n * c.control; any = true;
    });
  }
  if (!any) return null;
  return {
    roles: Object.fromEntries(Object.entries(roleAcc).map(([r, a]) => [r, { n: a.n, win: a.w / a.n }])),
    seats: seatAcc.map((a) => ({ n: a.n, win: a.n > 0 ? a.w / a.n : 0 })),
  };
}

/** 角色理論：七個角色都夠局數才算，缺一個就 null。 */
function roleTheory(cells: Record<string, { n: number; win: number }> | undefined): { value: number; n: number } | null {
  if (!cells) return null;
  let value = 0; let n = 0;
  for (const [role, w] of Object.entries(ROLE_WEIGHT)) {
    const c = cells[role];
    if (!c || c.n < MIN_CELL) return null;
    value += w * c.win; n += c.n;
  }
  return { value, n };
}

/** 位置理論：十個座位都夠局數才算。 */
function positionTheory(cells: readonly { n: number; win: number }[] | undefined): { value: number; n: number } | null {
  if (!cells || cells.length !== 10 || cells.some((c) => c.n < MIN_CELL)) return null;
  return { value: cells.reduce((s, c) => s + c.win, 0) / 10, n: cells.reduce((s, c) => s + c.n, 0) };
}

const asKnight = (c: ArenaCell): { n: number; win: number } => ({ n: c.n, win: c.knight });

/**
 * 一位騎士的八個軸（順序、鍵跟真人雷達一樣）。`pooled` = 百科用的合併對照（見 pooledControl）；
 * 百科自己沒有成對抽樣，騎士有的話用騎士自己的。
 */
export function buildKnightAxes(bot: ArenaBot, pooled: PooledControl | null): AxisRow[] {
  const redN = bot.red.seats; const blueN = bot.blue.seats;
  const enoughSides = redN >= MIN_SEATS && blueN >= MIN_SEATS;
  const own = bot.paired;
  // 合併的對照只給百科 (reference) 用；別的騎士沒有自己的成對抽樣就是沒有，不拿百科的數字頂替。
  const useControl = bot.source === 'reference' && !own;
  const roles = own?.roles ? Object.fromEntries(Object.entries(own.roles).map(([r, c]) => [r, asKnight(c)])) : useControl ? pooled?.roles : undefined;
  const seats = own?.seats ? own.seats.map(asKnight) : useControl ? pooled?.seats : undefined;
  const rt = roleTheory(roles);
  const pt = positionTheory(seats);
  const tries = bot.assassin?.tries ?? 0;
  const values: Record<AxisRow['key'], { value: number | null; n: number | null }> = {
    winRate: enoughSides
      ? { value: ((redN * bot.red.winRate + blueN * bot.blue.winRate) / (redN + blueN)) * 100, n: redN + blueN }
      : { value: null, n: null },
    redWinRate: redN >= MIN_SEATS ? { value: bot.red.winRate * 100, n: redN } : { value: null, n: null },
    blueMerlinProtect: { value: null, n: null },
    missionWinRate: { value: null, n: null },
    roleTheory: rt ? { value: rt.value, n: rt.n } : { value: null, n: null },
    positionTheory: pt ? { value: pt.value, n: pt.n } : { value: null, n: null },
    redMerlinKillRate: tries >= MIN_ASSASSIN ? { value: (bot.assassin.hits / tries) * 100, n: tries } : { value: null, n: null },
    experience: bot.games > 0 ? { value: Math.min(bot.games / 10, 100), n: bot.games } : { value: null, n: null },
  };
  return AXIS_ORDER.map((key) => ({ key, ...values[key] }));
}
