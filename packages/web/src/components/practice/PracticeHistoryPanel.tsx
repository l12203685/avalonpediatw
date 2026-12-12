/**
 * 「我的練習局」（站長 2026-11-30 玩家回饋：「單機練習局的派票紀錄網站上好像沒有」「單機練習局如果當下完場沒回饋 記錄就會被洗掉」
 * 「找不到記錄 也沒有可以給網站回饋的地方」）。
 *
 * 列表：自己打過的練習局（伺服器存的；訪客＝同一個瀏覽器的身分，加上瀏覽器記得讀取碼的局）。
 * 打開一局：派票紀錄（每一次派隊、投票、任務、湖中；角色結束後公開）＋機器人每一步的理由，「這步怪怪的」和整局回饋照樣能按。
 */
import { displaySeatNumber, seatText } from '../../utils/seatDisplay';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ChevronRight, ClipboardList, Loader2, RefreshCw } from 'lucide-react';
import type { Player, Room } from '@avalon/shared';
import '../../i18n/practice';
import { PRACTICE_NS } from '../../i18n/practice';
import { usePracticeStore } from '../../store/practiceStore';
import {
  fetchPracticeHistory,
  fetchPracticeHistoryGame,
  type PracticeGameSummary,
  type PracticeHistoryList,
  type PracticeTracePayload,
} from '../../services/practice';
import { knightShortName } from '../../services/knights';
import FullScoresheetLayout from '../FullScoresheetLayout';
import { HistoryNote, PracticeReviewBody } from './PracticeReviewPanel';
import { isFinishedPracticeArchive, observedPracticeQuestCard } from './observedPracticeQuestCard';

/** 台北時間「11/30 14:05」。 */
function when(ms: number): string {
  try {
    return new Date(ms).toLocaleString('zh-TW', {
      timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    });
  } catch {
    return new Date(ms).toISOString().slice(5, 16).replace('T', ' ');
  }
}

/** 存下來的一局 → 派票紀錄表用的房間（座位 id 是 `s1`…`s10`）。我的騎士頁「我的 AI 打的局」也用。 */
export function scoresheetRoom(trace: PracticeTracePayload): { room: Room; me: Player } | null {
  const sheet = trace.scoresheet;
  if (!Array.isArray(sheet?.voteHistory) || !Array.isArray(sheet.questHistory)) return null;
  const at = trace.endedAt ?? 0;
  const players: Record<string, Player> = {};
  for (const s of [...trace.seats].sort((a, b) => a.seat - b.seat)) {
    players[s.playerId] = {
      id: s.playerId,
      name: s.isBot ? s.name : '你',
      role: s.role,
      team: s.team,
      status: 'active',
      isBot: s.isBot,
      createdAt: at,
    } as Player;
  }
  const meId = trace.ownerId && players[trace.ownerId] ? trace.ownerId : `s${trace.humanSeat ?? 0}`;
  const room = {
    id: trace.roomId,
    name: '',
    host: meId,
    state: 'ended',
    players,
    maxPlayers: 10,
    currentRound: Math.max(1, ...sheet.questHistory.map((q) => q.round)),
    maxRounds: 5,
    votes: {},
    questTeam: [],
    questResults: sheet.questHistory.map((q) => q.result),
    failCount: 0,
    evilWins: trace.winner === 'evil' ? true : trace.winner === 'good' ? false : null,
    leaderIndex: 0,
    voteHistory: sheet.voteHistory,
    questHistory: sheet.questHistory,
    questVotedCount: 0,
    roleOptions: { percival: true, morgana: true, oberon: true, mordred: true, ladyOfTheLake: true },
    readyPlayerIds: [],
    ladyOfTheLakeEnabled: true,
    ladyOfTheLakeHistory: sheet.ladyOfTheLakeHistory,
    createdAt: at,
    updatedAt: at,
  } as unknown as Room;
  const me = players[meId] ?? Object.values(players)[0];
  return me ? { room, me } : null;
}

interface Props {
  /** 已經連上伺服器（拿到身分）。 */
  connected: boolean;
  /** 連線中／失敗時的狀態列（練習頁那一塊）。 */
  status: JSX.Element;
  isGuest: boolean;
}

export default function PracticeHistoryPanel({ connected, status, isGuest }: Props): JSX.Element {
  const game = usePracticeStore((s) => s.historyGame);
  if (!connected) return <div className="space-y-3">{status}</div>;
  // A new game or access code must never inherit the previous request's displayed trace.
  return game
    ? <HistoryGame key={JSON.stringify([game.id, game.key])} id={game.id} linkKey={game.key} />
    : <HistoryList isGuest={isGuest} />;
}

function HistoryList({ isGuest }: { isGuest: boolean }): JSX.Element {
  const { t } = useTranslation(PRACTICE_NS);
  const openHistory = usePracticeStore((s) => s.openHistory);
  const [data, setData] = useState<PracticeHistoryList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let alive = true;
    fetchPracticeHistory()
      .then((d) => { if (alive) { setData(d); setError(null); } })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : String(err)); })
      .finally(() => { if (alive) setLoading(false); });
    return (): void => { alive = false; };
  }, [reloads]);
  const load = (): void => {
    setLoading(true);
    setReloads((n) => n + 1);
  };

  return (
    <div className="space-y-3" data-testid="practice-history">
      <div className="rounded-lg border border-zinc-700 bg-zinc-900/80 p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-base font-bold text-white"><ClipboardList size={17} className="text-amber-300" />{t('historyTitle')}</h2>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded border border-zinc-600 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800 disabled:opacity-60"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}{t('historyRefresh')}
          </button>
        </div>
        <p className="text-xs leading-relaxed text-zinc-300">{t('historyIntro', { days: data?.days ?? 30, max: data?.maxGames ?? 50 })}</p>
        {isGuest && <p className="text-[11px] leading-relaxed text-zinc-400">{t('historyGuestNote')}</p>}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-800 bg-rose-950/50 p-3 text-xs text-rose-200" role="alert">
          {t('historyLoadFailed', { error })}
        </div>
      )}
      {!data && !error && (
        <p className="flex items-center justify-center gap-2 py-8 text-sm text-zinc-300"><Loader2 size={16} className="animate-spin" />{t('historyLoading')}</p>
      )}
      {data && data.games.length === 0 && (
        <p className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-6 text-center text-sm text-zinc-400" data-testid="practice-history-empty">{t('historyEmpty')}</p>
      )}
      {data && data.games.length > 0 && (
        <ul className="space-y-2">
          {data.games.map((g) => (
            <li key={g.gameId}>
              <GameRow game={g} onOpen={() => { openHistory({ id: g.gameId }); window.scrollTo({ top: 0 }); }} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function GameRow({ game, onOpen }: { game: PracticeGameSummary; onOpen: () => void }): JSX.Element {
  const { t } = useTranslation(PRACTICE_NS);
  const unfinished = game.unfinished === true;
  const won = !unfinished && game.humanTeam !== null && game.winner !== null ? game.humanTeam === game.winner : null;
  const result = game.winner === 'good' ? t('winnerGood') : game.winner === 'evil' ? t('winnerEvil') : '';
  const reason = game.endReason ? t(`endReason.${game.endReason}`, { defaultValue: '' }) : '';
  const knights = game.knights.length === 1 ? game.knights[0] : game.knights.length > 1 ? t('historyKnightsMix', { count: game.knights.length }) : '';
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="practice-history-item"
      className="flex w-full items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900/70 px-3 py-2.5 text-left transition-colors hover:bg-zinc-800"
    >
      <span className={`w-1 self-stretch rounded-full ${game.humanTeam === 'evil' ? 'bg-rose-500' : 'bg-sky-500'}`} aria-hidden />
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-sm font-bold text-white tabular-nums">{when(game.endedAt)}</span>
          {won !== null && (
            <span className={`rounded px-1.5 text-[11px] font-bold ${won ? 'bg-emerald-900/70 text-emerald-200' : 'bg-zinc-800 text-zinc-300'}`}>
              {won ? t('historyWon') : t('historyLost')}
            </span>
          )}
          {unfinished && (
            <span data-testid="practice-history-unfinished" className="rounded bg-amber-900/70 px-1.5 text-[11px] font-bold text-amber-200">{t('historyUnfinished')}</span>
          )}
          <span className={`text-xs ${game.winner === 'evil' ? 'text-rose-300' : 'text-sky-300'}`}>{result}{reason ? `（${reason}）` : ''}</span>
        </span>
        <span className="block text-xs text-zinc-300">
          {t('you')}：{seatText(game.humanSeat)} {game.humanRole ? t(`role.${game.humanRole}`) : ''}
          {knights ? ` · ${knights}` : ''}
        </span>
        <span className="block text-[11px] text-zinc-500">
          {t('decisions', { count: game.decisionCount })}{game.flaggedCount > 0 ? ` · ${t('historyFlagged', { count: game.flaggedCount })}` : ''}
        </span>
      </span>
      <ChevronRight size={16} className="flex-shrink-0 text-zinc-500" />
    </button>
  );
}

function HistoryGame({ id, linkKey }: { id: string; linkKey?: string }): JSX.Element {
  const { t } = useTranslation(PRACTICE_NS);
  const closeGame = usePracticeStore((s) => s.closeHistoryGame);
  const seedHistory = usePracticeStore((s) => s.seedHistory);
  const [trace, setTrace] = useState<PracticeTracePayload | null>(null);
  const [error, setError] = useState<{ message: string } | 'wrong-game' | null>(null);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let alive = true;
    fetchPracticeHistoryGame(id, linkKey)
      .then((payload) => {
        if (!alive) return;
        if (payload.roomId !== id || (payload.history && payload.history.gameId !== id)) {
          setError('wrong-game');
          return;
        }
        seedHistory(payload);
        setTrace(payload);
        setError(null);
      })
      .catch((err: unknown) => { if (alive) setError({ message: err instanceof Error ? err.message : String(err) }); });
    return (): void => { alive = false; };
  }, [id, linkKey, seedHistory, reloads]);
  const load = (): void => {
    setError(null);
    setReloads((n) => n + 1);
  };

  const sheet = useMemo(() => (trace ? scoresheetRoom(trace) : null), [trace]);
  const observed = useMemo(() => trace && observedPracticeQuestCard(trace), [trace]);
  const back = (
    <button
      type="button"
      onClick={() => { closeGame(); window.scrollTo({ top: 0 }); }}
      data-testid="practice-history-back"
      className="inline-flex items-center gap-1 rounded-lg border border-zinc-600 bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800"
    >
      <ArrowLeft size={14} />{t('historyBack')}
    </button>
  );

  if (!trace) {
    return (
      <div className="space-y-3">
        {back}
        {error ? (
          <div className="space-y-2 rounded-lg border border-rose-800 bg-rose-950/50 p-3 text-xs text-rose-200" role="alert">
            <p>{error === 'wrong-game' ? t('historyWrongGame') : t('historyLoadFailed', { error: error.message })}</p>
            <button type="button" onClick={load} className="inline-flex items-center gap-1 rounded border border-rose-700 px-2 py-1 hover:bg-rose-900/50">
              <RefreshCw size={12} />{t('retry')}
            </button>
          </div>
        ) : (
          <p className="flex items-center justify-center gap-2 py-8 text-sm text-zinc-300"><Loader2 size={16} className="animate-spin" />{t('loading')}</p>
        )}
      </div>
    );
  }

  const knightNames = [...new Set(trace.seats.filter((s) => s.isBot && s.knightName).map((s) => knightShortName(s.knightName as string)))];
  return (
    <div className="space-y-3" data-testid="practice-history-game">
      <div className="flex flex-wrap items-center gap-2">
        {back}
        <h2 className="text-sm font-bold text-white">{t('historyGameTitle', { when: trace.endedAt ? when(trace.endedAt) : '' })}</h2>
      </div>
      {trace.unfinished && (
        <p data-testid="practice-history-unfinished-note" className="rounded-lg border border-amber-800 bg-amber-950/40 px-3 py-2 text-xs leading-relaxed text-amber-100">
          <span className="mr-1.5 rounded bg-amber-900/70 px-1.5 font-bold text-amber-200">{t('historyUnfinished')}</span>
          {t('historyUnfinishedNote', { reason: t(`unfinishedReason.${trace.unfinishedReason ?? 'closed'}`, { defaultValue: '' }) })}
        </p>
      )}
      {trace.history?.key && <HistoryNoteLink trace={trace} />}
      {isFinishedPracticeArchive(trace) && (
        <section className="space-y-1 rounded-lg border border-zinc-700 bg-zinc-900/80 p-3" data-testid="practice-history-observed-card">
          <h3 className="text-sm font-bold text-amber-200">{t('observedCard.title')}</h3>
          {observed ? (
            <>
              <p className="text-xs text-zinc-300">{t('observedCard.context', { round: observed.round, attempt: observed.attempt })}</p>
              <p className="text-sm text-white">{t('observedCard.action', {
                seat: displaySeatNumber(observed.seat),
                team: t(`observedCard.team.${observed.team}`),
                role: t(`role.${observed.role}`),
                card: t(`observedCard.card.${observed.card}`),
              })}</p>
              <p className="text-xs text-zinc-400">{t('observedCard.source')}</p>
            </>
          ) : <p className="text-xs text-zinc-300">{t('observedCard.unavailable')}</p>}
        </section>
      )}
      {sheet && (
        <section className="space-y-2 rounded-lg border border-zinc-700 bg-zinc-900/80 p-2 sm:p-3" data-testid="practice-history-scoresheet">
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-amber-200"><ClipboardList size={14} />{t('scoresheetTitle')}</h3>
          <p className="text-[11px] leading-relaxed text-zinc-400">
            {t('scoresheetNote')}{knightNames.length > 0 ? ` ${t('historyKnightsLine', { names: knightNames.join('、') })}` : ''}
          </p>
          <FullScoresheetLayout room={sheet.room} currentPlayer={sheet.me} />
        </section>
      )}
      <PracticeReviewBody trace={trace} currentPlayerId={trace.ownerId} hideHistoryNote />
    </div>
  );
}

/** 打開的人手上有讀取碼（剛打完、或從連結進來）：可以再複製這局的連結。 */
function HistoryNoteLink({ trace }: { trace: PracticeTracePayload }): JSX.Element {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2">
      <HistoryNote trace={trace} />
    </div>
  );
}
