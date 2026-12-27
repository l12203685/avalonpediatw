import { RecordTextBlock } from './RecordTextLine';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import SuggestBox from '../console/SuggestBox';
import { tx } from '../../i18n/tx';
import { txNode } from '../../hooks/txNode';
import { openRecords } from './recordsLink';
import {
  GAME_FIX_LABEL,
  gameFixComment,
  gameFixNewIssue,
  issueForGame,
  issueUrl,
  seatText,
  splitProblemGames,
  type GameFix,
  type GameFixAction,
  type GhIssue,
} from '../../utils/siteConsole';
import {
  fetchDecisionIssues,
  fetchPublicProblemGames,
  type HandledGame,
  type ProblemGame,
  type ProblemGroup,
  type ProblemSource,
  type PublicProblemGames,
} from '../../services/siteConsole';
import { loadErrorText } from '../../utils/loadError';
import { tagText } from '../../utils/records';
import { LoadError } from '../LoadState';

/**
 * 牌譜紀錄的「有問題的局」（站長 2026-12-02：「有問題的局也可以直接跟牌譜記錄合在一起 修正按鈕那些也一起放過去
 * 可以用篩選的把牌譜篩出來就好」）。資料是 repo main 的 docs/data/problem_games.json（每晚重建，只有局號、座位號碼與記號）。
 * 每一局的修正按鈕同私人主控台與「牌譜除錯」頁：重打紀錄、這局不要記、是同一局、以試算表為準、座位寫錯；
 * 按鈕打開 GitHub（站長 2026-12-02 改用 GitHub）：這一局已經在某張「站長決定」Issue（#304 那種）→ 打開那張＋複製預先寫好的留言
 * （例如「建議：S515 以試算表為準」）；還沒有 → 打開帶入好的「牌譜修正」新 Issue 表單（game-fix.yml，只有局號與座位）。
 * 站長裁定後由例行同步寫進 game_db_corrections.json／player_aliases.json。
 */

const GROUP_ORDER: ProblemGroup[] = ['error', 'conflict', 'dup', 'stuck', 'excluded'];
const GROUP_SHORT: Record<ProblemGroup, string> = {
  get error() { return tx('規則矛盾'); },
  get conflict() { return tx('來源不一致'); },
  get dup() { return tx('疑似重複'); },
  get stuck() { return tx('黏局／讀不懂'); },
  get excluded() { return tx('錯誤局'); },
};
const GROUP_STYLE: Record<ProblemGroup, string> = {
  error: 'border-rose-500/60 text-rose-300',
  conflict: 'border-amber-500/60 text-amber-300',
  dup: 'border-sky-500/60 text-sky-300',
  stuck: 'border-yellow-500/60 text-yellow-300',
  excluded: 'border-zinc-500/60 text-zinc-400',
};
const HANDLED_LABEL: Record<HandledGame['kind'], string> = {
  get set() { return tx('已更正紀錄'); },
  get exclude() { return tx('站長已裁定：這局不記錄'); },
  get dup() { return tx('已併為同一局'); },
  get other() { return tx('已處理'); },
};

const ACTIONS: { id: GameFixAction; readonly hint: string }[] = [
  { id: 'retype', get hint() { return tx('下面是目前的紀錄，有錯的地方直接改（DC 牌譜格式）。'); } },
  { id: 'exclude', get hint() { return tx('說明為什麼這局不該算進戰績。'); } },
  { id: 'same', get hint() { return tx('跟哪一局是同一局？填另一個局號（例如 S1234、D…、Discord 貼文編號）。'); } },
  { id: 'sheet', get hint() { return tx('試算表的紀錄才對，Discord 那筆不算。'); } },
  { id: 'seat', get hint() { return tx('哪一家寫錯？只用局號和座位說：這一家其實是另一局的哪一家那位（不用打名字，這頁是公開的）。'); } },
  { id: 'other', get hint() { return tx('其他看法。'); } },
];

type Status = 'open' | 'handled';

function SourceText({ s }: { s: ProblemSource }): JSX.Element {
  const body = s.text ?? s.raw ?? '';
  const problem = s.problem || tx('讀不懂');
  return (
    <div className="min-w-0 rounded-md border border-zinc-800 bg-zinc-950 p-2">
      <div className="mb-1 flex flex-wrap gap-1.5 text-[11px] text-zinc-400">
        <span className="font-semibold text-zinc-200">{s.label ?? s.id}</span>
        {s.date && <span>{s.date}</span>}
        {s.venue && <span>{tagText(s.venue)}</span>}
      </div>
      {!s.text && <p className="mb-1 text-[11px] text-amber-300">{s.raw ? tx`${problem}，下面是試算表原文（只留牌譜記號）` : problem}</p>}
      {body ? <pre tabIndex={0} className="overflow-x-auto rounded whitespace-pre-wrap break-all font-mono text-xs leading-relaxed text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">{s.text ? <RecordTextBlock text={s.text} /> : body}</pre> : null}
    </div>
  );
}

function FixPanel({ game, sources, issue }: { game: ProblemGame; sources: ProblemSource[]; issue: number | null }): JSX.Element {
  const [action, setAction] = useState<GameFixAction | null>(null);
  const [otherId, setOtherId] = useState('');
  const [seat, setSeat] = useState(0);
  const [otherSeat, setOtherSeat] = useState(0);
  const base = sources.find((s) => s.text)?.text ?? '';
  const current = ACTIONS.find((a) => a.id === action);
  const needsOther = action === 'same';
  const needsSeat = action === 'seat';
  const idOk = /^[A-Za-z0-9_-]{2,40}$/.test(otherId.trim());
  const ready = action !== null && (!needsOther || idOk) && (!needsSeat || (seat > 0 && (!otherId.trim() || (idOk && otherSeat > 0))));
  const fix: GameFix | null = action ? {
    gameId: game.id,
    action,
    ...(needsOther || (needsSeat && idOk) ? { otherId: otherId.trim() } : {}),
    ...(needsSeat ? { seat, ...(idOk && otherSeat ? { otherSeat } : {}) } : {}),
  } : null;
  return (
    <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5">
      <div className="flex flex-wrap gap-1" role="group" aria-label={tx('修正動作')}>
        {ACTIONS.map((a) => (
          <button
            key={a.id}
            type="button"
            aria-pressed={action === a.id}
            onClick={() => setAction(action === a.id ? null : a.id)}
            className={`rounded-md border px-2 py-1 text-xs font-semibold ${action === a.id ? 'border-amber-400 bg-amber-400 text-black' : 'border-zinc-700 text-zinc-200 hover:border-amber-400'}`}
          >
            {GAME_FIX_LABEL[a.id]}
          </button>
        ))}
      </div>
      {current && <p className="text-xs text-zinc-300">{current.hint}</p>}
      {needsOther && (
        <input
          value={otherId}
          onChange={(e) => setOtherId(e.target.value)}
          placeholder={tx('另一個局號')}
          aria-label={tx('另一個局號')}
          className="w-48 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-sm text-zinc-100"
        />
      )}
      {needsSeat && (
        <select
          value={seat}
          onChange={(e) => setSeat(Number(e.target.value))}
          className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-sm text-zinc-100"
          aria-label={tx('哪一家')}
        >
          <option value={0}>{tx('選座位')}</option>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{seatText(n)}</option>)}
        </select>
      )}
      {needsSeat && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-300">
          {txNode`其實是${(
            <input
              value={otherId}
              onChange={(e) => setOtherId(e.target.value)}
              placeholder={tx('另一局的局號（選填）')}
              aria-label={tx('另一局的局號（選填）')}
              className="w-40 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-sm text-zinc-100"
            />
          )}的${(
            <select
              value={otherSeat}
              onChange={(e) => setOtherSeat(Number(e.target.value))}
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-sm text-zinc-100"
              aria-label={tx('另一局的哪一家')}
            >
              <option value={0}>{tx('幾家')}</option>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{seatText(n)}</option>)}
            </select>
          )}那位`}
        </div>
      )}
      {fix && (
        <>
          <p className="text-[11px] text-zinc-400">
            {issue
              ? txNode`這一局在 ${<a href={issueUrl(issue)} target="_blank" rel="noopener noreferrer" className="text-indigo-300 underline">#{issue}</a>} 等站長決定，請在那張留言。`
              : tx('這一局還沒有 Issue，按下面開一張「牌譜修正」（局號、動作、座位會先幫你填好）。')}
          </p>
          <SuggestBox
            key={`${game.id}:${action}`}
            draftKey={`game:${game.id}:${action}`}
            canSend={ready}
            allowText={!needsSeat}
            placeholder={action === 'retype' ? (base || tx('正確的紀錄')) : tx('補充說明（選填；不要寫名字）')}
            target={issue
              ? { kind: 'comment', issue, comment: (t) => gameFixComment(fix, t) }
              : { kind: 'new', open: (t) => gameFixNewIssue(fix, t), copy: (t) => gameFixComment(fix, t) }}
          />
        </>
      )}
    </div>
  );
}

/** 「看紀錄、送修正」展開後的內容：待處理的卡片和已處理的清單共用。 */
function ProblemDetails({ game, sources, issue }: { game: ProblemGame; sources: ProblemSource[]; issue: number | null }): JSX.Element {
  return (
    <div className="space-y-2 pt-1">
      {sources.length > 0 ? (
        <div className="grid gap-2 sm:grid-cols-2">{sources.map((s) => <SourceText key={`${s.id}:${s.label}`} s={s} />)}</div>
      ) : <p className="text-xs text-zinc-500">{tx('這一局沒有可以顯示的紀錄文字。')}</p>}
      <FixPanel game={game} sources={sources} issue={issue} />
    </div>
  );
}

function DetailsToggle({ open, onToggle }: { open: boolean; onToggle: () => void }): JSX.Element {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className="inline-flex items-center gap-0.5 text-amber-300">
      {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{tx('看紀錄、送修正')}
    </button>
  );
}

function ProblemCard({ game, sources, inList, issue }: { game: ProblemGame; sources: ProblemSource[]; inList: boolean; issue: number | null }): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <article className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 p-3" data-testid="problem-game">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-sm font-semibold text-white">{game.id}</span>
        {game.date && <span className="rounded bg-zinc-800 px-1.5 text-[11px] text-zinc-300">{game.date}</span>}
        {game.venue && <span className="rounded bg-zinc-800 px-1.5 text-[11px] text-zinc-300">{tagText(game.venue)}</span>}
        {game.kind === 'sim' && <span className="rounded bg-zinc-800 px-1.5 text-[11px] text-zinc-300">{tx('模擬')}</span>}
        <span className={`rounded-full border px-2 text-[11px] ${GROUP_STYLE[game.group]}`}>{GROUP_SHORT[game.group]}</span>
      </div>
      <p className="text-sm font-semibold text-zinc-100">{game.problem}</p>
      {game.detail && <p className="whitespace-pre-wrap break-words text-xs text-zinc-400">{game.detail}</p>}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        {inList && (
          <button type="button" onClick={() => openRecords(game.id)} className="text-amber-300 underline">{tx('看這局')}</button>
        )}
        <DetailsToggle open={open} onToggle={() => setOpen(!open)} />
      </div>
      {open && <ProblemDetails game={game} sources={sources} issue={issue} />}
    </article>
  );
}

/** 已處理的一局。還在每晚清單裡的（站長裁定不記錄的局）可以展開看原因與各來源的紀錄，也還能送修正。 */
function HandledRow({ ruling, game, sources, inList, issue }: {
  ruling: HandledGame; game: ProblemGame | null; sources: ProblemSource[]; inList: boolean; issue: number | null;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <li className="px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono font-semibold text-white">{ruling.id}</span>
        <span className="text-emerald-300">{HANDLED_LABEL[ruling.kind]}</span>
        {ruling.duplicateOf && <span className="text-zinc-400">→ {ruling.duplicateOf}</span>}
        {ruling.date && <span className="text-zinc-400">{tx`${ruling.date} 裁定`}</span>}
        {inList && (
          <button type="button" onClick={() => openRecords(ruling.duplicateOf ?? ruling.id)} className="text-amber-300 underline">{tx('看這局')}</button>
        )}
        {game && <DetailsToggle open={open} onToggle={() => setOpen(!open)} />}
      </div>
      {game && open && (
        <div className="space-y-1 pt-1.5">
          <p className="whitespace-pre-wrap break-words text-zinc-300">{game.detail ? tx`原因：${game.problem}（${game.detail}）` : tx`原因：${game.problem}`}</p>
          <ProblemDetails game={game} sources={sources} issue={issue} />
        </div>
      )}
    </li>
  );
}

export default function ProblemGamesPanel({ postIds }: { postIds: Set<string> }): JSX.Element {
  const [data, setData] = useState<PublicProblemGames | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<ProblemGroup | 'all'>('all');
  const [status, setStatus] = useState<Status>('open');
  // 每一局在哪一張「站長決定」Issue（讀不到就當沒有：改成開新的「牌譜修正」Issue）。
  const [issues, setIssues] = useState<GhIssue[]>([]);
  useEffect(() => { fetchDecisionIssues().then(setIssues).catch(() => setIssues([])); }, []);

  const fetchData = (force: boolean): void => {
    fetchPublicProblemGames(force).then((d) => { setError(null); setData(d); }).catch((e: unknown) => setError(loadErrorText(e)));
  };
  const load = (force: boolean): void => { setError(null); fetchData(force); };
  useEffect(() => { fetchData(false); }, []);

  const { open: openGames, settled } = useMemo(() => splitProblemGames(data?.games ?? [], data?.handled ?? []), [data]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: openGames.length };
    for (const g of openGames) c[g.group] = (c[g.group] ?? 0) + 1;
    return c;
  }, [openGames]);
  const rows = useMemo(() => openGames.filter((g) => group === 'all' || g.group === group)
    .sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || (b.date ?? '').localeCompare(a.date ?? '')), [openGames, group]);

  const chip = (on: boolean): string => `rounded-md px-2.5 py-1 text-xs font-semibold ${on ? 'bg-amber-400 text-black' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'}`;

  const sourcesOf = (id: string): ProblemSource[] => [...(data?.records[id]?.sources ?? []), ...(data?.records[id]?.pairSources ?? [])];

  if (error) {
    return <LoadError message={error} onRetry={() => load(true)} className="rounded-lg border border-zinc-800 bg-zinc-900/80 p-4" align="start" />;
  }
  if (!data) return <p className="py-6 text-center text-sm text-zinc-400">{tx('正在讀取有問題的局…')}</p>;

  return (
    <div className="space-y-3" data-testid="problem-games">
      <p className="text-xs leading-relaxed text-zinc-400">
        {tx('牌譜總庫逐局檢查後有問題的局（每天凌晨更新）。打過或記得的話，按「看紀錄、送修正」選一個動作，到 GitHub 用自己的帳號留言（要先登入 GitHub）；站長看過、裁定後才會改。 這裡只顯示局號與座位號碼，名字請點「看這局」。')}
      </p>
      <div className="flex flex-wrap gap-1" role="group" aria-label={tx('處理狀態')}>
        <button type="button" aria-pressed={status === 'open'} onClick={() => setStatus('open')} className={chip(status === 'open')}>{tx`待處理 ${openGames.length}`}</button>
        <button type="button" aria-pressed={status === 'handled'} onClick={() => setStatus('handled')} className={chip(status === 'handled')}>{tx`已處理 ${settled.length}`}</button>
      </div>
      {status === 'open' && (
        <div className="flex flex-wrap gap-1" role="group" aria-label={tx('問題種類')}>
          <button type="button" aria-pressed={group === 'all'} onClick={() => setGroup('all')} className={chip(group === 'all')}>{tx`全部 ${counts.all}`}</button>
          {GROUP_ORDER.filter((g) => counts[g]).map((g) => (
            <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)} className={chip(group === g)} title={data.groups[g]}>
              {GROUP_SHORT[g]} {counts[g]}
            </button>
          ))}
        </div>
      )}
      {status === 'open' ? (
        rows.length ? (
          <div className="space-y-2">
            {rows.map((g) => (
              <ProblemCard key={g.id} game={g} sources={sourcesOf(g.id)} inList={postIds.has(g.id)} issue={issueForGame(g.id, issues)} />
            ))}
          </div>
        ) : <p className="py-6 text-center text-sm text-zinc-400">{tx('這一類目前沒有問題局。')}</p>
      ) : (
        <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800 bg-zinc-900/80" data-testid="problem-handled">
          {settled.map(({ ruling, game }) => (
            <HandledRow
              key={ruling.id}
              ruling={ruling}
              game={game}
              sources={sourcesOf(game?.id ?? ruling.id)}
              inList={postIds.has(ruling.duplicateOf ?? ruling.id)}
              issue={issueForGame(ruling.id, issues)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
