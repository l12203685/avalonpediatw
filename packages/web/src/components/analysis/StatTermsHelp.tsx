import { useIsEn } from '../../hooks/useIsEn';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3, ChevronDown } from 'lucide-react';
import {
  DECISIVE_MIN_N, DECISIVE_SHRINK_K, DEFAULT_COHORT_CUTS, DISCOVERY_DEFAULTS, PERIOD_SHARE, RIVER_HALF, STRATEGY_MIN_DIFF, VOTING_MIN_VOTES,
} from '@avalon/shared/stats';
import {
  fetchAnalysisLeaderboard, isTheoryBoard, theorySettings,
  type AnalysisLeaderboardData,
} from '../../services/api';
import arenaSnapshot from '../../data/acdSummary.json';
import { HELP_NS, STAT_TOPIC_IDS } from '../../i18n/help';
import { STATS_HELP_ANCHOR } from '../../utils/statsHelp';
import { HelpBody, HelpTitle } from '../HelpText';
import { STAT_TERMS, Term, TermRows } from './ui';
import BoardInfo, { boardText } from './BoardInfo';
import { COHORT_MIN_N, SHADE_FULL } from './cohort/cohortFormat';
import { DELTA_SHADE_PP, LOW_SAMPLE, MIN_TIER_GAMES, PRIOR_GAMES } from './strength/compareFormat';
import { CROSSTAB_MIN_GAMES, CROSSTAB_SHADE_PP } from './crosstab/crosstabLink';
import { RATING_DEFAULTS } from './radar/trendSeries';
import { DECISIVE_MIN_FILTERED } from './decisive/decisiveLayout';
import { ABNORMAL_PLAYER_MIN_N } from './radar/AbnormalPlayerLine';
import { roleWindowSizes } from './radar/radarModel';
import { TWO_RED_MIN_N } from './radar/twoRedLayout';
import { MAX_ROWS, MIN_PLAYER_GAMES } from './SeatHeatmap';

/**
 * 說明頁的「統計名詞與算法」(Edward 2026-10-30：「理論勝率的右邊 上綁文字說明有點太過冗長 其它說明也是類似
 * 可以另外全部集中丟到說明頁面 或是用滑鼠移過去再顯示定義跟算法就好」)。
 *
 * 戰績排行與分析頁各表原本印在畫面上的說明 (表格旁的定義、表格下的註腳) 都收進了名詞提示 (Term) 和表名旁的 ⓘ
 * (InfoTip)；這裡把全部集中列一次：
 *  1. 名詞：statTerms 每個名詞的定義 / 算法 / 怎麼看 (與 Term 同一份)
 *  2. 各張表和圖怎麼看 (i18n/help.ts 的 topics，2026-12-23 #553)：ⓘ 只放一句，「完整說明」跳到這裡的那一條
 *  3. 表格上的記號：淡色、補值、n、點一列
 *  4. 戰績排行各榜：期間、上榜、定義 (讀排行快取，與各榜 ⓘ 同一份 BoardInfo)
 *  5. 分析頁各表：各分頁表格的說明 (與畫面同一份 i18n 字串)
 * 門檻數字 (補值場數、近期天數、角色窗) 讀排行快取的 config，讀不到用產生器預設值；跟資料有關的數字
 * (局數、條數) 用「N」。
 */

/** 排行榜小分頁的順序 (與 LeaderboardBoards 相同)；有 theory 榜時 main / position / overall 併進理論表。 */
const BOARD_ORDER = ['theory', 'main', 'position', 'overall', 'last50', 'improved', 'assassin', 'newcomers', 'roleTitles'];
const MERGED_INTO_THEORY = new Set(['main', 'position', 'overall']);
const RADAR_AXES = ['winRate', 'redWinRate', 'blueMerlinProtect', 'missionWinRate', 'roleTheory', 'positionTheory', 'redMerlinKillRate', 'experience'] as const;
const CHEMISTRY_GUIDES: ReadonlyArray<[string, string[]]> = [
  ['coWin', ['analytics.deep.chemistry.guideCoWin']],
  ['coLose', ['analytics.deep.chemistry.guideCoLose']],
  ['winCorr', ['analytics.deep.chemistry.guideWinCorr1', 'analytics.deep.chemistry.guideWinCorr2']],
  ['coWinMinusLose', ['analytics.deep.chemistry.guideCoWinMinusLose1', 'analytics.deep.chemistry.guideCoWinMinusLose2']],
  ['outcomePair', ['analytics.r6.tabsb.chemistry.pairDescription']],
];

/** 可收合的一段 (原生 details，鍵盤、螢幕閱讀器都可用)。 */
function Group({ id, title, children, defaultOpen = false }: {
  id?: string;
  title: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}): JSX.Element {
  return (
    <details id={id} open={defaultOpen} className="group scroll-mt-16 rounded-lg border border-zinc-800 bg-zinc-900/40 overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-white hover:bg-zinc-900/70 md:text-base [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        <ChevronDown size={18} className="shrink-0 text-zinc-400 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-3 border-t border-zinc-800 px-4 pb-4 pt-3 text-sm leading-relaxed text-zinc-300">{children}</div>
    </details>
  );
}

/** 一張表：表名 + 幾段說明。 */
function Item({ title, children }: { title: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <div className="min-w-0">
      <h4 className="font-semibold text-zinc-100">{title}</h4>
      <div className="mt-0.5 space-y-1 text-[13px] text-zinc-400 md:text-sm">{children}</div>
    </div>
  );
}

function TabHeading({ children }: { children: ReactNode }): JSX.Element {
  return <h3 className="pt-1 text-xs font-bold uppercase tracking-wide text-amber-300/90">{children}</h3>;
}

export default function StatTermsHelp(): JSX.Element {
  const { t } = useTranslation('common');
  const isEn = useIsEn();
  const [board, setBoard] = useState<AnalysisLeaderboardData | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchAnalysisLeaderboard()
      .then(d => { if (!cancelled) setBoard(d); })
      .catch(() => { /* 排行讀不到：各榜那段不列，其他照常 */ });
    return (): void => { cancelled = true; };
  }, []);

  const settings = theorySettings(board?.config);
  const min = settings.theoryMinCellGames;
  const { special, loyal } = roleWindowSizes(settings);
  const boards = (board && Array.isArray(board.boards) ? board.boards : [])
    .filter(isTheoryBoard)
    .filter(b => Array.isArray(b.rows) && b.rows.length > 0);
  const merged = boards.some(b => b.id === 'theory');
  const shownBoards = (merged ? boards.filter(b => !MERGED_INTO_THEORY.has(b.id)) : boards)
    .map((b, i) => ({ b, pos: BOARD_ORDER.indexOf(b.id) === -1 ? BOARD_ORDER.length + i : BOARD_ORDER.indexOf(b.id) }))
    .sort((a, b) => a.pos - b.pos)
    .map(x => x.b);
  const N = 'N';
  const tab = (key: string): string => t(`analytics.analysis.tabs.${key}`);
  const pct = (share: number): number => Math.round(100 * share);
  // 說明裡的門檻一律從程式的常數帶，改了門檻文字跟著變
  const topicVars = {
    special, loyal, position: settings.positionGames, overall: settings.overallMinGames,
    ...DEFAULT_COHORT_CUTS, cellMin: COHORT_MIN_N, shadeFull: pct(SHADE_FULL),
    decisiveMin: DECISIVE_MIN_N, decisiveMinFiltered: DECISIVE_MIN_FILTERED,
    keep100: pct(100 / (100 + DECISIVE_SHRINK_K)), keepMin: pct(DECISIVE_MIN_N / (DECISIVE_MIN_N + DECISIVE_SHRINK_K)),
    playerMin: ABNORMAL_PLAYER_MIN_N, twoRedMin: TWO_RED_MIN_N, strategyMin: STRATEGY_MIN_DIFF, votingMin: VOTING_MIN_VOTES,
    findUnits: DISCOVERY_DEFAULTS.minUnits, findFdr: pct(DISCOVERY_DEFAULTS.fdr), findGames: DISCOVERY_DEFAULTS.minGames, findPlayers: DISCOVERY_DEFAULTS.minPlayers,
    eloBase: RATING_DEFAULTS.eloBase, prGames: RATING_DEFAULTS.lineupMinGames, prCap: RATING_DEFAULTS.lineupProvisionalCap,
    riverHalf: RIVER_HALF, riverSpan: 2 * RIVER_HALF + 1, periodRole: pct(PERIOD_SHARE.role), periodLoyal: pct(PERIOD_SHARE.loyal),
    crosstabPp: CROSSTAB_SHADE_PP, crosstabMin: CROSSTAB_MIN_GAMES,
    tierMin: MIN_TIER_GAMES, compareMin: LOW_SAMPLE, comparePp: DELTA_SHADE_PP, heatPrior: PRIOR_GAMES,
    asOf: arenaSnapshot.asOf,
    botGames: arenaSnapshot.overview.bot.games.toLocaleString(),
    humanGames: arenaSnapshot.overview.human.games.toLocaleString(),
    openingGames: arenaSnapshot.fixedOpenings[0].games.toLocaleString(),
  };

  return (
    <section id={STATS_HELP_ANCHOR} className="scroll-mt-16 space-y-3" data-testid="stat-terms-help">
      <div className="flex items-center gap-2 px-1">
        <BarChart3 size={18} className="text-white" />
        <h2 className="text-lg font-bold text-white md:text-xl">{t('analytics.help.title')}</h2>
      </div>
      <p className="px-1 text-sm leading-relaxed text-zinc-400">{t('analytics.help.intro')}</p>

      <Group title={t('analytics.help.terms')} defaultOpen>
        <dl className="grid gap-3 md:grid-cols-2">
          {STAT_TERMS.map(term => (
            <div key={term} id={`term-${term}`} className="min-w-0 rounded-md border border-zinc-800 bg-zinc-950/60 p-3 text-[13px]">
              <dt className="mb-1 font-semibold text-white">{t(`statTerms.${term}.name`)}</dt>
              <dd><TermRows term={term} /></dd>
            </div>
          ))}
        </dl>
      </Group>

      <h3 className="px-1 pt-2 text-sm font-bold text-white md:text-base">{t(`${HELP_NS}:topicsTitle`)}</h3>
      {STAT_TOPIC_IDS.map(id => (
        <Group key={id} id={id} title={<HelpTitle k={`topics.${id}`} />}>
          <HelpBody k={`topics.${id}`} vars={topicVars} />
        </Group>
      ))}

      <Group title={t('analytics.help.symbols')}>
        <ul className="list-disc space-y-1.5 pl-5 marker:text-zinc-600">
          <li>{t('analytics.boards.theory.footnote', { min })}</li>
          <li>{t('analytics.r6.boards.sparseNote', { min })}</li>
          <li>{t('analytics.ui.blocks.cellNote')} {t('analytics.ui.blocks.lowSampleNote', { min })}</li>
          <li>{t('analytics.r6.overview.theory.nHint')}</li>
          <li>{t('analytics.boards.principle', { days: settings.activeDays })}</li>
          <li>{t('analytics.r6.boards.clickHint')}</li>
        </ul>
      </Group>

      <Group title={t('analytics.help.boards')}>
          {shownBoards.map(b => (
            <Item key={b.id} title={boardText(b, isEn).title}>
              <BoardInfo board={b} isEn={isEn} />
            </Item>
          ))}
          <Item title={t('analytics.winRates.tab')}>
            <p>{t('analytics.winRates.note')}</p>
          </Item>
      </Group>

      <Group title={t('analytics.help.tables')}>
        <TabHeading>{tab('overview')}</TabHeading>
        <Item title={t('analytics.r6.overview.outcomes.title')}>
          <p>{t('analytics.r7.mix.note')}</p>
          <p>{t('analytics.r7.mix.tableNote')}</p>
        </Item>
        <Item title={t('analytics.r6.overview.theory.title')}>
          <p>{t('analytics.r6.overview.theory.scope')}</p>
          <p>{t('analytics.r6.overview.theory.defRole')}</p>
          <p>{t('analytics.r6.overview.theory.defPosition')}</p>
          <p>{t('analytics.r6.overview.theory.defOverall')}</p>
          {min > 0 && <p>{t('analytics.r6.overview.theory.topUp', { n: min })}</p>}
        </Item>

        <TabHeading>{tab('teams')}</TabHeading>
        <Item title={t('analytics.r6.teams.captain.perMissionCaption')}>
          <p>{t('analytics.r6.teams.captain.intro', { replace: { count: N } })}</p>
        </Item>
        <Item title={t('analytics.r6.teams.captain.resultCaption')}>
          <p>{t('analytics.r6.teams.captain.nNote')}</p>
        </Item>
        <Item title={t('analytics.r6.teams.tabs.firstVote')}>
          <p><Term term="firstProposal">1-1</Term>{t('analytics.r7.firstVote.introRest')}</p>
        </Item>
        <Item title={t('analytics.r6.teams.progression.pathCaption')}>
          <p>{t('analytics.r6.teams.progression.pathNote', { replace: { count: N } })}</p>
        </Item>

        <TabHeading>{tab('votes')}</TabHeading>
        <Item title={t('analytics.r7.votes.tabs.overview')}>
          <p>{t('analytics.r7.votes.note')}</p>
        </Item>

        <TabHeading>{tab('lake')}</TabHeading>
        <Item title={t('analytics.r6.tabsa.lake.tabs.faction')}>
          <p>{t('analytics.r6.tabsa.lake.factionNote')}</p>
        </Item>

        <TabHeading>{tab('assassination')}</TabHeading>
        <Item title={t('analytics.r6.tabsa.assassination.seatCaption')}>
          <p>{t('analytics.r7.seatKill.note')}</p>
        </Item>

        <TabHeading>{tab('position')}</TabHeading>
        <Item title={t('analytics.r6.tabsb.position.tabs.seats')}>
          <p>{t('analytics.r6.tabsb.seats.note')}</p>
        </Item>
        <Item title={t('analytics.r6.tabsb.position.tabs.seatRoles')}>
          <p>{t('analytics.r6.tabsb.seatRoles.note')}</p>
        </Item>
        <Item title={t('analytics.r6.tabsb.position.tabs.players')}>
          <p>{t('analytics.r6.tabsb.heatmap.note', { min: MIN_PLAYER_GAMES, max: MAX_ROWS })}</p>
          <p>{t('analytics.r6.tabsb.heatmap.noteMarks')}</p>
          <p>{t('analytics.r6.tabsb.heatmap.noteBlocks')}</p>
        </Item>
        <Item title={t('analytics.r6.tabsb.order.blocksTitle')}>
          <p>{t('analytics.r6.tabsb.order.sub', { games: N })}</p>
        </Item>
        <Item title={t('analytics.deep.seatOrder.interleaveTitle')}>
          <p>{t('analytics.deep.seatOrder.interleaveSub')}</p>
          <p>{t('analytics.r6.tabsb.order.interleaveNote')}</p>
        </Item>

        <TabHeading>{tab('roles')}</TabHeading>
        <Item title={t('analytics.r6.tabsb.roleBlocks.title')}>
          <p>{t('analytics.r6.tabsb.roleBlocks.note')}</p>
          <p>{t('analytics.deep.roleFinal.note')}{min > 0 && t('analytics.deep.roleFinal.noteTopUp', { n: min })}</p>
        </Item>
        <Item title={t('analytics.r6.tabsb.roles.tabs.chemistry')}>
          <ul className="list-disc space-y-1 pl-5 marker:text-zinc-600">
            {CHEMISTRY_GUIDES.map(([key, guides]) => (
              <li key={key}>
                <span className="font-semibold text-zinc-200">{t(`analytics.deep.chemistry.descriptions.${key}`)}</span>
                {t('analytics.help.colon')}
                {guides.map(g => t(g)).join(' ')}
              </li>
            ))}
          </ul>
        </Item>

        <TabHeading>{tab('players')}</TabHeading>
        <Item title={t('analytics.r6.radar.tabs.radar')}>
          <ul className="list-disc space-y-1 pl-5 marker:text-zinc-600">
            {RADAR_AXES.map(axis => (
              <li key={axis}>
                <span className="font-semibold text-zinc-200">{t(`analytics.r6.radar.axes.${axis}`)}</span>
                {t('analytics.help.colon')}
                {t(`analytics.r6.radar.axisDef.${axis}`, { special, loyal, games: settings.positionGames })}
              </li>
            ))}
          </ul>
          <p>{t('analytics.r6.radar.radarNote')}</p>
        </Item>
        <Item title={t('analytics.r6.radar.tabs.blocks')}>
          <p>{t('analytics.r6.radar.blocks.rolesNote')}</p>
        </Item>
        <Item title={t('analytics.r6.radar.theory.summaryCaption')}>
          <p>
            {t('analytics.r6.radar.theory.note', { special, loyal, position: settings.positionGames, overall: settings.overallMinGames })}
            {min > 0 && <> {t('analytics.r6.radar.theory.noteTopUp', { n: min })}</>}
          </p>
        </Item>
        <Item title={t('analytics.r6.radar.theory.rolesCaption')}>
          <p>{t('analytics.r6.radar.theory.rolesNote')}</p>
        </Item>
      </Group>
    </section>
  );
}
