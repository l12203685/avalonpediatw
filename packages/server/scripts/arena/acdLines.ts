/**
 * 全覆蓋配置（ACD）開局分支：1-1、1-2、1-3 的派隊組合分類（站長 2026-12-01「不是1-1 1-2 1-3 就出 而是1-1~1-3 的派隊組合
 * (我不是之前有給你各種分類情境法嗎)」）。全部是純函式；跑棋在 acdPlay.ts、指令在 scripts/arenaAcd.ts。
 *
 * 座位寫 1..10（10 = 0家）。沒有提前出任務時 1-1、1-2、1-3 的隊長固定是 1家、2家、3家（引擎第一位隊長 = 1家）。
 * 分類照網站文章（packages/server/wiki_data.json）：
 *
 * 1-1（1家；wiki-205〈二、1 家的開局策略〉、wiki-24「標準開局 147／148」）
 *   自分散 = 派自己＋2 人，2 人都不在 2家、5家、0家，而且彼此不相鄰（147、148、169 這一型：派自己、分散、不碰 5／0）
 *   自相鄰 = 派自己＋2 人、不碰 5／0，但有 2家（12x）或 2 人相鄰（178、167…）
 *   自碰尾 = 派自己＋2 人，其中有 5家或 0家
 *   外灑   = 不派自己（外灑 3 人）
 * 1-2（2家；wiki-24〈一、延伸、修正與尊重〉、wiki-26〈反邊填空〉）：看 2家挑的人（不算 2家自己）有幾個在 1-1 隊上（k）
 *   延伸   = k ≥ 2（認同 1-1 的隊伍資訊；含照派）
 *   修正   = k = 1（留一個、換掉其他人）
 *   反邊   = k = 0，而且挑的每個人各坐在 1-1 一位隊員（不算 1家、不重複）的隔壁（wiki-26「和 1 家派的兩人都只差一格」：147 → 258、168 → 279）
 *   新分支 = k = 0 的其他情況（另開一條線）
 * 1-3（3家；wiki-205「1-3 轉折點：第一局前半的資訊在這裡第一次被綜合」）：3家挑的人（不算 3家自己）每個標成
 *   只在 1-1 隊上（A）、只在 1-2 隊上（B）、兩隊都有（C）、都沒有（N）
 *   綜合 = 有 A 也有 B（兩條線各取）；跟1-1 = 有 A 沒 B；跟1-2 = 有 B 沒 A；交集 = 只有 C（和 N）；第三分支 = 全是 N
 * 平滑／極化（wiki-26〈平滑與極化〉「延伸大多屬於平滑；修正大多屬於極化」）：每一次提議看它和「前一次提議」的關係——
 *   1-2 延伸 = 平滑；修正、反邊、新分支 = 極化。1-3 跟1-2、交集 = 平滑（接著前一家）；跟1-1、綜合、第三分支 = 極化（改掉前一家）。
 *   兩步都平滑 = 平滑線、兩步都極化 = 極化線、其他 = 混合。
 *
 * 指定的組合（強制前綴）：每一條線指定 1-1、1-2、1-3 各是哪一類（null = 引擎自己派）；1-2、1-3 指定時隊長都派自己
 * （真人 1-2、1-3 九成以上派自己）。同一類裡有很多個具體的隊，按配置編號用雜湊輪流挑（`pickTeam`），所以一類的結果不綁在某一個隊。
 * 坐在那裡的人照派，不分角色；但不能違反硬規則：梅林不派他看得到的紅、派西第一局不派拇指（INV-M1、INV-R1NT）——
 * 挑到的隊違反時，照同一個雜湊順序換同一類的下一個隊；同一類都不行才讓引擎自己派（記一次「退回」）。投票、任務、湖、刺殺全部照引擎。
 */
import { seededRandom } from '../../src/ai/benchmark/agreement';

export type Class11 = '自分散' | '自相鄰' | '自碰尾' | '外灑';
export type Class12 = '延伸' | '修正' | '反邊' | '新分支';
export type Class13 = '綜合' | '跟1-1' | '跟1-2' | '交集' | '第三分支';
export type Shape = '平滑線' | '極化線' | '混合';

export const CLASSES_11: readonly Class11[] = ['自分散', '自相鄰', '自碰尾', '外灑'];
export const CLASSES_12: readonly Class12[] = ['延伸', '修正', '反邊', '新分支'];
export const CLASSES_13: readonly Class13[] = ['綜合', '跟1-1', '跟1-2', '交集', '第三分支'];

export const SEATS = 10;
const TEAM_SIZE_R1 = 3;

/** 座位 1..10 → 「N家」（10 = 0家）。 */
export function seatName(s: number): string {
  return `${s === 10 ? 0 : s}家`;
}

/** 隊伍寫法：147、2580（10 寫 0，照網站排法：0 放最後）。 */
export function teamText(team: readonly number[]): string {
  return [...team].sort((a, b) => a - b).map((s) => (s === 10 ? '0' : String(s))).join('');
}

export function adjacent(a: number, b: number): boolean {
  const d = (((a - b) % SEATS) + SEATS) % SEATS;
  return d === 1 || d === SEATS - 1;
}

export function classify11(t1: readonly number[]): Class11 {
  if (!t1.includes(1)) return '外灑';
  const picks = t1.filter((s) => s !== 1);
  if (picks.includes(5) || picks.includes(10)) return '自碰尾';
  if (picks.includes(2) || (picks.length === 2 && adjacent(picks[0], picks[1]))) return '自相鄰';
  return '自分散';
}

export function classify12(t1: readonly number[], t2: readonly number[]): Class12 {
  const picks = t2.filter((s) => s !== 2);
  const k = picks.filter((s) => t1.includes(s)).length;
  if (k >= 2) return '延伸';
  if (k === 1) return '修正';
  return oppositeSide(t1.filter((s) => s !== 1), picks) ? '反邊' : '新分支';
}

/** 反邊：2家挑的每個人各對上 1-1 的一位隊員（不算 1家自己、不重複），而且就坐在他隔壁（147 → 258、168 → 279）。 */
export function oppositeSide(members: readonly number[], picks: readonly number[]): boolean {
  if (picks.length === 0 || picks.length > members.length) return false;
  const used = new Set<number>();
  const rec = (i: number): boolean => {
    if (i === picks.length) return true;
    for (const m of members) {
      if (used.has(m) || !adjacent(picks[i], m)) continue;
      used.add(m);
      if (rec(i + 1)) return true;
      used.delete(m);
    }
    return false;
  };
  return rec(0);
}

export function classify13(t1: readonly number[], t2: readonly number[], t3: readonly number[]): Class13 {
  let a = 0;
  let b = 0;
  let c = 0;
  for (const p of t3.filter((s) => s !== 3)) {
    const in1 = t1.includes(p);
    const in2 = t2.includes(p);
    if (in1 && in2) c++;
    else if (in1) a++;
    else if (in2) b++;
  }
  if (a && b) return '綜合';
  if (a) return '跟1-1';
  if (b) return '跟1-2';
  if (c) return '交集';
  return '第三分支';
}

export function smooth12(c: Class12): boolean {
  return c === '延伸';
}

export function smooth13(c: Class13): boolean {
  return c === '跟1-2' || c === '交集';
}

export function shapeOf(c12: Class12, c13: Class13): Shape {
  const n = (smooth12(c12) ? 1 : 0) + (smooth13(c13) ? 1 : 0);
  return n === 2 ? '平滑線' : n === 0 ? '極化線' : '混合';
}

/** 1..10 挑 k 個的所有組合（由小到大）。 */
export function combos(pool: readonly number[], k: number): number[][] {
  const out: number[][] = [];
  const rec = (start: number, acc: number[]): void => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i < pool.length; i++) { acc.push(pool[i]); rec(i + 1, acc); acc.pop(); }
  };
  rec(0, []);
  return out;
}

const ALL_SEATS = Array.from({ length: SEATS }, (_, i) => i + 1);

/** 隊長 `leader` 派自己（selfIn）或不派自己時，第一局（3 人）所有可能的隊。 */
export function r1Teams(leader: number, selfIn: boolean): number[][] {
  if (selfIn) return combos(ALL_SEATS.filter((s) => s !== leader), TEAM_SIZE_R1 - 1).map((p) => [leader, ...p].sort((a, b) => a - b));
  return combos(ALL_SEATS.filter((s) => s !== leader), TEAM_SIZE_R1);
}

/**
 * 「任意」：隊長派自己＋任意 2 人（36 隊輪流）。對照用的線（R-R-R）：一樣是不分角色照派，但不挑類別——
 * 用來分開「大家照同一套慣例派、梅林不會從派隊露餡」和「派成哪一種組合」兩種效果。
 */
export const ANY = '任意';
export type AnyClass = typeof ANY;

/** 第 k 次提議（1..3）這一類的所有具體隊伍（`prev` = 前面幾次實際派出的隊）。1-1 外灑 = 不派自己，其他類都派自己。 */
export function teamsOfClass(k: 1 | 2 | 3, cls: string, prev: readonly (readonly number[])[]): number[][] {
  if (cls === ANY) return r1Teams(k, true);
  if (k === 1) {
    const pool = cls === '外灑' ? r1Teams(1, false) : r1Teams(1, true);
    return pool.filter((t) => classify11(t) === cls);
  }
  if (k === 2) return r1Teams(2, true).filter((t) => classify12(prev[0], t) === cls);
  return r1Teams(3, true).filter((t) => classify13(prev[0], prev[1], t) === cls);
}

/** 一條線：1-1、1-2、1-3 各指定哪一類（null = 引擎自己派）。 */
export interface AcdLine {
  id: string;
  /** 給人看的名字（類別相加）。 */
  name: string;
  c11: Class11 | AnyClass | null;
  c12: Class12 | AnyClass | null;
  c13: Class13 | AnyClass | null;
}

function line(id: string, c11: Class11 | AnyClass | null, c12: Class12 | AnyClass | null, c13: Class13 | AnyClass | null): AcdLine {
  const name = c11 === null && c12 === null && c13 === null ? '引擎自己派（對照）' : [c11 ?? '自然', c12 ?? '自然', c13 ?? '自然'].join('→');
  return { id, name, c11, c12, c13 };
}

/**
 * 今天跑的線：真人局（線瓦／面瓦）1-1～1-3 最常見的組合，加一條唯一的「平滑線」（S-E-2，平滑／極化對照）；選法見 docs/ai/gap/acd-openings.md。
 * 1-1 大多固定「自分散」（真人最常見的一類），變 1-2、1-3；另外三條換 1-1 的類別（自相鄰、自碰尾、外灑），接那一類最常見的後續。
 * R-R-R = 三次都「任意」（不分角色、派自己＋任意 2 人）：分開「不分角色照派」本身的效果。
 * id：第 1 個字母 = 1-1（S 自分散、A 自相鄰、T 自碰尾、X 外灑），第 2 個 = 1-2（F 修正、N 新分支、O 反邊、E 延伸），第 3 個 = 1-3（1 跟1-1、2 跟1-2、3 第三分支、I 交集）。
 */
export const LINES: readonly AcdLine[] = [
  line('base', null, null, null),
  line('S-F-1', '自分散', '修正', '跟1-1'),
  line('S-F-2', '自分散', '修正', '跟1-2'),
  line('S-F-3', '自分散', '修正', '第三分支'),
  line('S-N-1', '自分散', '新分支', '跟1-1'),
  line('S-N-2', '自分散', '新分支', '跟1-2'),
  line('S-F-I', '自分散', '修正', '交集'),
  line('S-O-1', '自分散', '反邊', '跟1-1'),
  line('S-E-2', '自分散', '延伸', '跟1-2'),
  line('A-N-2', '自相鄰', '新分支', '跟1-2'),
  line('T-N-2', '自碰尾', '新分支', '跟1-2'),
  line('X-F-1', '外灑', '修正', '跟1-1'),
  line('R-R-R', ANY, ANY, ANY),
];

export function lineById(id: string): AcdLine {
  const l = LINES.find((x) => x.id === id);
  if (!l) throw new Error(`沒有這條線：${id}（有 ${LINES.map((x) => x.id).join('、')}）`);
  return l;
}

/** 隊長看得到的私人資訊（硬規則檢查用）。座位 1..10。 */
export interface LeaderView {
  role: string;
  /** 梅林看得到的紅（刺客、莫甘娜、奧伯倫）；其他角色空。 */
  merlinSees: readonly number[];
  /** 派西看到的兩根拇指；其他角色空。 */
  thumbs: readonly number[];
}

/** 第一局（還沒有任務結果）照這個隊派會不會違反硬規則：梅林派到看得到的紅（INV-M1）、派西派到拇指（INV-R1NT，兩根拇指都在場）。 */
export function breaksHardRule(team: readonly number[], v: LeaderView): boolean {
  if (v.role === 'merlin') return team.some((s) => v.merlinSees.includes(s));
  if (v.role === 'percival' && v.thumbs.length === 2) return team.some((s) => v.thumbs.includes(s));
  return false;
}

/** 配置 c、這條線、第 k 次提議的雜湊順序（同一類的隊輪流挑；不和配置編號的位數相關）。 */
export function hashOrder(n: number, lineId: string, c: number, k: number): number[] {
  const rnd = seededRandom(`acd-team|${lineId}|c${c}|k${k}`);
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}

export type PickResult = { team: number[]; tries: number } | { team: null; tries: number };

/** 照雜湊順序挑第一個不違反硬規則的隊；這一類沒有隊或全部違反 → team = null（讓引擎自己派）。 */
export function pickTeam(k: 1 | 2 | 3, cls: string, prev: readonly (readonly number[])[], lineId: string, c: number, v: LeaderView): PickResult {
  const pool = teamsOfClass(k, cls, prev);
  const order = hashOrder(pool.length, lineId, c, k);
  let tries = 0;
  for (const i of order) {
    tries++;
    if (!breaksHardRule(pool[i], v)) return { team: pool[i], tries };
  }
  return { team: null, tries };
}
