/**
 * 真人局的 1-1～1-3 派隊組合（acdLines.ts 的分類）：每一類、每一種組合出現幾次、結果如何。只輸出合計數字，沒有玩家名。
 *
 * 輸入 = 網站數據分析的 games_cache.json（packages/server/games_cache.json）：只算線瓦／面瓦、結果已知、6 張特殊角色都有的 10 人局，
 * 而且 1-1、1-2、1-3 都有派（沒有提前出任務）。強者局 = 藍方 6 人平均 PR ≥ 55 且紅方 4 人平均 PR ≥ 55（scripts/blueStrengthOutcomes.py 同一個定義）。
 */
import { CLASSES_11, CLASSES_12, CLASSES_13, classify11, classify12, classify13, shapeOf, type Class11, type Class12, type Class13, type Shape } from './acdLines';

export interface HumanGame {
  t: [number[], number[], number[]];
  outcome: 'R' | 'K' | 'B';
  strong: boolean;
}

export interface Tally { n: number; R: number; K: number; B: number }
const zero = (): Tally => ({ n: 0, R: 0, K: 0, B: 0 });

function seatOfChar(ch: string): number {
  return ch === '0' ? 10 : Number.parseInt(ch, 10);
}

/** games_cache.json → 1-1～1-3 都有派的真人局。 */
export function parseHumanGames(cache: unknown): HumanGame[] {
  const d = cache as { fields: string[]; vocab: Record<string, string[]>; games: unknown[][] };
  const ix = new Map(d.fields.map((f, i) => [f, i]));
  const at = (g: unknown[], f: string): unknown => g[ix.get(f)!];
  const out: HumanGame[] = [];
  for (const g of d.games) {
    const cat = d.vocab.category[at(g, 'cat') as number];
    const res = d.vocab.outcome[at(g, 'outcome') as number];
    if ((cat !== '線瓦' && cat !== '面瓦') || !['三紅', '三藍死', '三藍活'].includes(res)) continue;
    const cfg = String(at(g, 'config') ?? '');
    if (cfg.length !== 6) continue;
    const r1 = ((at(g, 'votes') as [number, number, string, string][] | null) ?? []).filter((v) => v[0] === 1);
    if (r1.length < 3 || r1[0][1] !== 1 || r1[1][1] !== 2 || r1[2][1] !== 3) continue;
    const t = r1.slice(0, 3).map((v) => [...v[2]].map(seatOfChar).sort((a, b) => a - b));
    if (t.some((x) => x.length !== 3 || new Set(x).size !== 3 || x.some((s) => !(s >= 1 && s <= 10)))) continue;
    const red = new Set([...cfg.slice(0, 4)].map(seatOfChar));
    const lu = at(g, 'lineup') as [number, number, number[]] | null;
    let strong = false;
    if (lu && Array.isArray(lu[2]) && lu[2].length === 10) {
      const prs = lu[2];
      const b = prs.filter((_, k) => !red.has(k + 1));
      const r = prs.filter((_, k) => red.has(k + 1));
      strong = b.reduce((a, x) => a + x, 0) / 6 >= 55 && r.reduce((a, x) => a + x, 0) / 4 >= 55;
    }
    out.push({ t: t as [number[], number[], number[]], outcome: res === '三紅' ? 'R' : res === '三藍死' ? 'K' : 'B', strong });
  }
  return out;
}

export interface HumanStudy {
  games: number;
  strongGames: number;
  c11: Record<Class11, { all: Tally; strong: Tally }>;
  c12: Record<Class12, { all: Tally; strong: Tally }>;
  c13: Record<Class13, { all: Tally; strong: Tally }>;
  shape: Record<Shape, { all: Tally; strong: Tally }>;
  /** 1-2、1-3 隊長派自己的比例。 */
  self12: number;
  self13: number;
  combos: { key: string; c11: Class11; c12: Class12; c13: Class13; all: Tally; strong: Tally }[];
}

function add(t: Tally, o: 'R' | 'K' | 'B'): void { t.n++; t[o]++; }

export function studyHumans(games: readonly HumanGame[]): HumanStudy {
  const mk = <K extends string>(keys: readonly K[]): Record<K, { all: Tally; strong: Tally }> =>
    Object.fromEntries(keys.map((k) => [k, { all: zero(), strong: zero() }])) as Record<K, { all: Tally; strong: Tally }>;
  const s: HumanStudy = {
    games: games.length, strongGames: games.filter((g) => g.strong).length,
    c11: mk(CLASSES_11), c12: mk(CLASSES_12), c13: mk(CLASSES_13), shape: mk<Shape>(['平滑線', '混合', '極化線']), self12: 0, self13: 0, combos: [],
  };
  const combos = new Map<string, HumanStudy['combos'][number]>();
  let s12 = 0;
  let s13 = 0;
  for (const g of games) {
    const [t1, t2, t3] = g.t;
    const a = classify11(t1);
    const b = classify12(t1, t2);
    const c = classify13(t1, t2, t3);
    const sh = shapeOf(b, c);
    if (t2.includes(2)) s12++;
    if (t3.includes(3)) s13++;
    const key = `${a}→${b}→${c}`;
    let row = combos.get(key);
    if (!row) { row = { key, c11: a, c12: b, c13: c, all: zero(), strong: zero() }; combos.set(key, row); }
    for (const cell of [s.c11[a], s.c12[b], s.c13[c], s.shape[sh], row]) {
      add(cell.all, g.outcome);
      if (g.strong) add(cell.strong, g.outcome);
    }
  }
  s.self12 = games.length ? s12 / games.length : 0;
  s.self13 = games.length ? s13 / games.length : 0;
  s.combos = [...combos.values()].sort((x, y) => y.all.n - x.all.n || x.key.localeCompare(y.key));
  return s;
}
