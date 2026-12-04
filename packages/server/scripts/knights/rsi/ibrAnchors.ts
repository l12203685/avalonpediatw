/**
 * 輪流最佳回應（`ibr.ts`）的三個退化錨點（站長 12/03：混同的意義）——不是引擎模擬，是只有派隊、投票、出任務、刺殺的小模型，
 * 給步驟表一個「兩個極端在哪裡」的參考；真正的打法應該落在中間。
 *   a) 藍方分離：只有梅林、派西照資訊行動 → 紅方一眼認出 → 等於梅林第 1 局就把看得到的 3 紅公開（三拇指、黑球）：
 *      藍方知道 3 紅（莫德雷德除外），派隊避開他們；刺客一定刺中梅林。
 *   b) 紅方分離：紅方全是「能力者」，任何看起來有資訊的動作都讓忠臣認出 → 藍方知道 4 紅；梅林混在忠臣裡，刺客 1/6。
 *   c) 沒有人照資訊行動：藍方不開能力、紅方只能碰運氣進任務、進了就出失敗 → 純運氣；刺客 1/6。
 * 共同設定：十人局（紅 4：刺客、莫甘娜、莫德雷德、奧伯倫；梅林看得到莫德雷德以外的 3 紅）、任務人數 3/4/4/5/5、第 4 局要 2 張失敗、
 * 隊長輪流、每局第 5 次提議強制出發。藍方 6 票，贊成要過半（> 5）：藍方一致反對的隊不會過（除非強制）。紅方在任務上一律出失敗。
 * 純函數＋固定種子，跑一次幾秒；本機可跑（不是重模擬）。
 *
 * 用法：npx tsx scripts/knights/rsi/ibrAnchors.ts [--games 200000] [--seed anchors] [--out docs/ai/rsi/redblue/anchors.json]
 */
import fs from 'node:fs';

const SIZES = [3, 4, 4, 5, 5];
const NEED = [1, 1, 1, 2, 1];
const N = 10;
const RED = 4;

export type Anchor = 'separatingBlue' | 'separatingRed' | 'noInfo';
export interface AnchorResult { anchor: Anchor; games: number; blueWin: number; threeBlue: number; assassinHit: number; redByMissions: number }

function rng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function sample<T>(r: () => number, xs: readonly T[], k: number): T[] {
  const a = [...xs];
  for (let i = 0; i < k; i++) { const j = i + Math.floor(r() * (a.length - i)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, k);
}

/** 一局。座位 0..9；紅 = 0..3（0 刺客、1 莫甘娜、2 莫德雷德、3 奧伯倫），梅林 = 4；隊長起點隨機。 */
function playOne(anchor: Anchor, r: () => number): { blue: boolean; three: boolean; hit: boolean | null } {
  const isRed = (s: number): boolean => s < RED;
  // 藍方知道誰是紅：a) 梅林看得到的 3 紅；b) 全部 4 紅；c) 沒有。
  const known = new Set<number>(anchor === 'separatingBlue' ? [0, 1, 3] : anchor === 'separatingRed' ? [0, 1, 2, 3] : []);
  const seats = Array.from({ length: N }, (_, i) => i);
  let leader = Math.floor(r() * N);
  let wins = 0; let fails = 0;
  for (let q = 0; q < 5 && wins < 3 && fails < 3; q++) {
    const size = SIZES[q];
    let team: number[] = [];
    for (let attempt = 0; attempt < 5; attempt++) {
      const L = leader; leader = (leader + 1) % N;
      if (anchor === 'noInfo') {
        // c) 沒有人照資訊：隊伍完全隨機（紅方也不刻意帶自己或隊友）。
        team = sample(r, seats, size);
      } else if (isRed(L)) {
        // 紅方隊長：自己＋隨機。
        team = [L, ...sample(r, seats.filter((s) => s !== L), size - 1)];
      } else if (known.size > 0) {
        // 藍方隊長：避開已知的紅，在其他人裡隨機（自己一定在）。
        const pool = seats.filter((s) => s !== L && !known.has(s));
        team = [L, ...sample(r, pool, size - 1)];
      } else {
        team = [L, ...sample(r, seats.filter((s) => s !== L), size - 1)];
      }
      if (anchor === 'noInfo') break; // 投票不帶資訊 → 誰的隊出發都一樣是隨機隊
      if (attempt === 4) break;
      // 藍方 6 票：隊上有已知的紅 → 一致反對（沒過）；否則藍方贊成（過）。紅方贊成有紅的隊。
      const hasKnown = team.some((s) => known.has(s));
      let approve = 0;
      for (const s of seats) approve += isRed(s) ? (team.some(isRed) ? 1 : 0) : (hasKnown ? 0 : 1);
      if (approve > N / 2) break;
    }
    const failCards = team.filter(isRed).length;
    if (failCards >= NEED[q]) fails++; else wins++;
  }
  if (fails >= 3) return { blue: false, three: false, hit: null };
  // 刺殺：a) 梅林被認出 → 一定刺中；b)、c) 梅林混在 6 個藍方裡 → 1/6。
  const hit = anchor === 'separatingBlue' ? true : r() < 1 / 6;
  return { blue: !hit, three: true, hit };
}

export function runAnchor(anchor: Anchor, games: number, seed: string): AnchorResult {
  const r = rng(`${seed}|${anchor}`);
  let blue = 0; let three = 0; let hit = 0; let reached = 0;
  for (let g = 0; g < games; g++) {
    const o = playOne(anchor, r);
    if (o.blue) blue++;
    if (o.three) three++;
    if (o.hit !== null) { reached++; if (o.hit) hit++; }
  }
  return { anchor, games, blueWin: blue / games, threeBlue: three / games, assassinHit: reached ? hit / reached : 0, redByMissions: 1 - three / games };
}

function main(): void {
  const argv = process.argv.slice(2);
  const arg = (k: string, d: string): string => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const games = Number(arg('--games', '200000'));
  const seed = arg('--seed', 'anchors');
  const out = arg('--out', '');
  const res = (['separatingBlue', 'separatingRed', 'noInfo'] as const).map((a) => runAnchor(a, games, seed));
  for (const x of res) console.log(`${x.anchor}: blue win ${(100 * x.blueWin).toFixed(1)}%  three blue ${(100 * x.threeBlue).toFixed(1)}%  assassin hit ${(100 * x.assassinHit).toFixed(1)}%`);
  if (out) fs.writeFileSync(out, JSON.stringify({ note: '三個退化錨點的小模型（不是引擎模擬；見 ibrAnchors.ts 開頭）', seed, games, anchors: res }, null, 2) + '\n');
}

if (require.main === module) main();
