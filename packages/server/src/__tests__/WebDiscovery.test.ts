/**
 * 自動發現的網站文字與清單（web components/analysis/discovery/discoveryText）：一句話、差距與信賴區間、可套用的篩選、
 * 清單的篩選與排序。合成的發現物件。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DISCOVERY_DIMENSIONS, DISCOVERY_METRICS, METRIC_SECTIONS, STRENGTH_DIMENSIONS, STRENGTH_METRICS, UNIT_LABELS, buildStrategy, groupingDef, strategyLine,
  type DiscoveryFinding, type StrengthGrouping,
} from '@avalon/shared/stats';
import {
  EMPTY_DISCOVERY_QUERY, findingClause, findingClusters, findingLink, findingNotes, findingSentence, findingStrategy, formatCi, formatDiff,
  queryFindings, topForPage,
} from '../../../web/src/components/analysis/discovery/discoveryText';
import { GROUPING_OPTIONS, buildGrouping } from '../../../web/src/components/analysis/strength/compareFormat';
import { statText } from '../../../web/src/components/analysis/strength/statText';
import { addEnText, setTxLocale } from '../../../web/src/i18n/tx';

const dim = (unit: string, id: string) => DISCOVERY_DIMENSIONS.find((d) => d.unit === unit && d.id === id)!;
const met = (unit: string, id: string) => DISCOVERY_METRICS.find((m) => m.unit === unit && m.id === id)!;

function finding(over: Partial<DiscoveryFinding>): DiscoveryFinding {
  return {
    id: 'x', unit: 'game', dimension: dim('game', 'merlin'), metric: met('game', 'hit'),
    a: { label: '前 1/3（≥ 62）', value: 38.6, n: 251, units: 458 }, b: { label: '後 1/3（< 24）', value: 47.2, n: 300, units: 540 },
    diff: -8.6, lo: -16.8, hi: -0.4, p: 0.001, q: 0.02, effect: -0.17, ...over,
  };
}

describe('discovery text', () => {
  it('one plain sentence, the difference and its CI', () => {
    const f = finding({});
    expect(findingSentence(f)).toBe('梅林 PR 前 1/3（≥ 62）時，刺中率 39%；後 1/3（< 24）時 47%');
    expect(formatDiff(-8.6, 'rate')).toBe('−9 個百分點');
    expect(formatDiff(0.25, 'avg')).toBe('+0.25');
    expect(formatCi(f)).toBe('95% CI −17～−0 個百分點');
    const cat = finding({ dimension: dim('game', 'category'), a: { label: '面瓦', value: 3.03, n: 269, units: 269 }, metric: met('game', 'outerWhiteRed') });
    expect(findingSentence(cat)).toBe('分類是「面瓦」時，紅方外白／局 3.03；其他情況時 25.00'.replace('25.00', '47.20'));
  });

  it('notes: strongly correlated with S, and the difference within S tiers', () => {
    expect(findingNotes(finding({ corrWithS: 0.83, withinS: -5.2 }))).toEqual([
      '這一項跟整桌的強度（S）很有關（相關係數 0.83）', '只拿 S 差不多的桌子互比：前者平均少 5 個百分點']);
    expect(findingNotes(finding({ corrWithS: 0.2 }))).toEqual([]);
  });

  it('filters that can be applied: 分類, 年份, 梅林座位', () => {
    expect(findingClause(finding({ dimension: dim('game', 'category'), a: { label: '面瓦', value: 1, n: 1, units: 1 } }))).toEqual({ kind: 'category', in: ['面瓦'] });
    expect(findingClause(finding({ dimension: dim('game', 'year'), a: { label: '2024', value: 1, n: 1, units: 1 } }))).toEqual({ kind: 'date', from: '2024-01-01', to: '2024-12-31' });
    expect(findingClause(finding({ dimension: dim('game', 'merlinSeat'), a: { label: '0 家', value: 1, n: 1, units: 1 } }))).toEqual({ kind: 'roleSeat', role: '梅林', seats: [10] });
    expect(findingClause(finding({ dimension: dim('game', 'merlinSeat'), a: { label: '5 家', value: 1, n: 1, units: 1 } }))).toEqual({ kind: 'roleSeat', role: '梅林', seats: [5] });
    // 座位只寫「N 家」：舊的「10 號」不再出現（站長 2026-11-12）
    expect(findingClause(finding({ dimension: dim('game', 'merlinSeat'), a: { label: '10 號', value: 1, n: 1, units: 1 } }))).toBeNull();
    expect(findingClause(finding({}))).toBeNull();
  });

  it('list: page, unit, text, structural toggle, sort', () => {
    const lake = finding({ id: 'l', unit: 'lake', dimension: dim('lake', 'holderRole'), metric: met('lake', 'targetRed'), effect: 0.26, q: 0.01, a: { label: '莫甘娜', value: 40, n: 378, units: 378 } });
    const seq = finding({ id: 's', unit: 'proposal', dimension: dim('proposal', 'sequence'), metric: met('proposal', 'passed'), effect: 1.2 });
    const all = [finding({}), lake, seq];
    expect(queryFindings(all, EMPTY_DISCOVERY_QUERY).map((f) => f.id)).toEqual(['l', 'x']);
    expect(queryFindings(all, { ...EMPTY_DISCOVERY_QUERY, structural: true }).map((f) => f.id)).toEqual(['s', 'l', 'x']);
    expect(queryFindings(all, { ...EMPTY_DISCOVERY_QUERY, page: 'lake' }).map((f) => f.id)).toEqual(['l']);
    expect(queryFindings(all, { ...EMPTY_DISCOVERY_QUERY, text: '刺中' }).map((f) => f.id)).toEqual(['x']);
    expect(queryFindings(all, { ...EMPTY_DISCOVERY_QUERY, sort: 'q' }).map((f) => f.id)).toEqual(['l', 'x']);
    expect(topForPage(all, 'assassination', 3).map((f) => f.id)).toEqual(['x']);
    expect(buildGrouping('tertile', 70, 6, 30, 'redMin')).toEqual({ kind: 'tertile', dim: 'redMin' });
  });
});

describe('discovery text for the new data (two reds, decisive votes, all votes)', () => {
  const twoRed = finding({
    id: 't', unit: 'twoRed', dimension: dim('twoRed', 'playerTier'), metric: met('twoRed', 'r4Safe'),
    a: { label: '強者', value: 83.3, n: 162, units: 162, games: 145, players: 14 },
    b: { label: '新手', value: 67.0, n: 191, units: 191, games: 170, players: 24 },
    diff: 16.3, lo: 7.8, hi: 24.8, q: 0.001, effect: 0.38, clustered: true, withinRole: 15.4,
    strategy: { text: '強者在兩紅後第 4 局比較常派最多一紅的隊（83% vs 新手 67%） → 第 4 局可以優先找最多一紅、出任務一定成功的隊' },
  });

  it('a pair is written with both names; clusters and the within-role difference are noted', () => {
    expect(findingSentence(twoRed)).toBe('隊長分組是「強者」時，兩紅後第 4 局最多一紅 83%；「新手」時 67%');
    expect(findingClusters(twoRed)).toBe('強者 145 局 14 人、新手 170 局 24 人（同一局、同一人的相關已算進檢定）');
    expect(findingNotes(twoRed)).toEqual(['只拿同一個角色互比：前者平均多 15 個百分點']);
    expect(findingClusters(finding({}))).toBeNull();
  });

  it('the strategy line is labelled as a hypothesis; suppressed ones have no line', () => {
    expect(findingStrategy(twoRed)).toBe('可能的策略（假設：來自觀察資料，相關不是因果）：強者在兩紅後第 4 局比較常派最多一紅的隊（83% vs 新手 67%） → 第 4 局可以優先找最多一紅、出任務一定成功的隊');
    expect(findingStrategy(finding({ strategy: { text: null, suppressed: 'small', reason: '差距不到 5 個百分點' } }))).toBeNull();
    expect(findingStrategy(finding({}))).toBeNull();
  });

  it('links to where the numbers live: two-red groups, the decisive board (decisive or all votes, scope)', () => {
    expect(findingLink(twoRed)).toEqual({ kind: 'twoRedCohort', label: '看數字：派隊與投票 › 兩紅之後的派隊' });
    const dv = finding({ unit: 'decisive', dimension: dim('decisive', 'twoRedState'), metric: met('decisive', 'offYes'), a: { label: '紅方已兩勝', value: 53, n: 432, units: 400 } });
    // 那一頁沒有依「紅方已兩勝」拆：只能看整體的數字
    expect(findingLink(dv)).toEqual({ kind: 'decisiveBoard', scope: 'twoRed', contextOnly: true, label: '看整體數字：派隊與投票 › 決定性票／關鍵外白內黑（決定性票、兩紅之後）' });
    const av = finding({ unit: 'blueVote', dimension: dim('blueVote', 'tableTier'), metric: met('blueVote', 'acc'), a: { label: '高端', value: 65, n: 7000, units: 3000 } });
    expect(findingLink(av)).toEqual({ kind: 'decisiveBoardAll', scope: 'r35', label: '看數字：派隊與投票 › 決定性票／關鍵外白內黑（全部投票、第 3～5 局）' });
    const round = finding({ unit: 'blueVote', dimension: dim('blueVote', 'round'), metric: met('blueVote', 'offYes'), a: { label: '第 5 局', value: 75, n: 85, units: 85 } });
    expect(findingLink(round)?.label).toMatch(/^看整體數字/);
    // 兩紅派隊分組有依角色、第幾局拆；沒有依座位拆
    expect(findingLink(finding({ unit: 'twoRed', dimension: dim('twoRed', 'round'), metric: met('twoRed', 'thumb') }))?.contextOnly).toBeUndefined();
    expect(findingLink(finding({ unit: 'twoRed', dimension: dim('twoRed', 'seat'), metric: met('twoRed', 'thumb') }))?.contextOnly).toBe(true);
    expect(findingLink(finding({}))).toBeNull();
  });

  it('the list searches the strategy text and the other group', () => {
    expect(queryFindings([twoRed, finding({})], { ...EMPTY_DISCOVERY_QUERY, text: '出任務一定成功' }).map((f) => f.id)).toEqual(['t']);
    expect(queryFindings([twoRed, finding({})], { ...EMPTY_DISCOVERY_QUERY, text: '新手' }).map((f) => f.id)).toEqual(['t']);
    expect(topForPage([twoRed], 'teams', 3).map((f) => f.id)).toEqual(['t']);
  });
});

describe('統計程式回來的中文在英文頁都有英文（strength/statText）', () => {
  afterEach(() => setTxLocale('zh-TW'));
  const english = (texts: readonly (string | null | undefined)[]): string[] => {
    const dir = join(__dirname, '../../../web/src/i18n/locales/en/text');
    for (const f of readdirSync(dir)) addEnText(JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, string>);
    setTxLocale('en');
    return texts.filter((t): t is string => Boolean(t)).map(statText);
  };
  const HAN = /\p{Script=Han}/u;

  it('維度、指標、分類、單位的名稱與說明', () => {
    const defs = [...STRENGTH_DIMENSIONS, ...STRENGTH_METRICS, ...DISCOVERY_DIMENSIONS, ...DISCOVERY_METRICS];
    const texts = [...defs.flatMap((d) => [d.label, d.help]), ...STRENGTH_DIMENSIONS.map((d) => d.group), ...METRIC_SECTIONS, ...Object.values(UNIT_LABELS)];
    expect(english(texts).filter((t) => HAN.test(t))).toEqual([]);
  });

  it('組成比較每一種分組的組名與說明（分位數可能是負的）', () => {
    const groupings = GROUPING_OPTIONS.map((o) => buildGrouping(o.kind, 70, 3, 30, 'gap'))
      .map((g): StrengthGrouping => (g.kind === 'tertile' ? { ...g, lo: -7.2, hi: 5 } : g));
    expect(english(groupings.flatMap((g) => groupingDef(g).groups.flatMap((x) => [x.label, x.help]))).filter((t) => HAN.test(t))).toEqual([]);
  });

  it('可能的策略與不給策略的原因', () => {
    const texts = DISCOVERY_METRICS.filter((m) => ['twoRed', 'decisive', 'blueVote'].includes(m.unit)).flatMap((m) => (
      [['playerTier', '強者', '新手'], ['tableTier', '高端', '歡樂'], ['role', '梅林', '其他'], ['seat', '3 號', '其他']].flatMap(([id, a, b]) => (
        [[20, 20], [-20, -20], [20, 1], [2, 2], [20, null]].map(([diff, withinRole]) => {
          const s = buildStrategy({
            unit: m.unit, dimension: dim(m.unit, id), metric: m, diff: diff as number, withinRole,
            a: { label: a, value: 50 + (diff as number), n: 100, units: 100 }, b: { label: b, value: 50, n: 100, units: 100 },
          })!;
          return strategyLine(s) ?? s.reason;
        })
      ))
    ));
    expect(english(texts).filter((t) => HAN.test(t))).toEqual([]);
    expect(texts.some((t) => t?.startsWith('可能的策略'))).toBe(true);
  });

  it('繁體照原字，拿來搜尋的英文也找得到', () => {
    expect(statText('前 1/3（≥ 62）')).toBe('前 1/3（≥ 62）');
    expect(english(['前 1/3（≥ 62）', '藍紅｜湖宣告紅?', '0 家'])).toEqual(['top 1/3 (≥ 62)', 'BR, lake claims R?', 'Seat 0']);
    expect(queryFindings([finding({})], { ...EMPTY_DISCOVERY_QUERY, text: 'merlin' })).toHaveLength(1);
    expect(queryFindings([finding({})], { ...EMPTY_DISCOVERY_QUERY, text: '梅林' })).toHaveLength(1);
  });
});
