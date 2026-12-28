import { useTranslation } from 'react-i18next';
import type { GameEvent, RecentGame } from '../services/api';
import { CampDisc } from './CampDisc';
import { RecordSheet } from './records/RecordSheet';
import { replayRecordGame } from '../utils/recordAdapters';
import { LoadingHint } from './LoadState';
import { punct } from '../i18n/tx';

/**
 * 近期對局的牌譜視窗（個人戰績頁、個人檔案頁共用；原本兩頁各複製一份）。
 * 2026-12-13 起每局有整局牌譜（伺服器 game_record）：用全站共用的牌譜圖（同牌譜紀錄、每日一題）；舊的局只有事件，照舊列出。
 */

export interface GameReplayState { roomId: string; events: GameEvent[]; game: RecentGame | null }

const ROLE_COLORS: Record<string, string> = {
  merlin: 'text-blue-300', percival: 'text-blue-200', loyal: 'text-blue-400',
  assassin: 'text-red-400', morgana: 'text-rose-400', mordred: 'text-red-600',
  oberon: 'text-slate-400', minion: 'text-red-300',
};

const EVENT_ICONS: Record<string, string> = {
  game_started:              '🎮',
  voting_phase_started:      '🗳️',
  quest_team_selected:       '⚔️',
  team_auto_selected:        '⏱️',
  voting_resolved:           '📊',
  team_approved:             '✅',
  quest_vote_submitted:      '⚔️',
  quest_resolved:            '🏰',
  round_ended:               '🔄',
  discussion_phase_started:  '🎯',
  assassination_submitted:   '🗡️',
  game_ended:                '🏁',
  game_final_stats:          '📈',
};

type TranslateFn = (key: string, values?: Record<string, unknown>) => string;

function formatDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

function formatReplayEvent(ev: GameEvent, t: TranslateFn): string {
  const d = ev.event_data as Record<string, unknown>;
  switch (ev.event_type) {
    case 'game_started':
      return t('profile:replayEvent.gameStarted', {
        playerCount: d.playerCount as number,
        leaderId: d.leaderId as string,
      });
    case 'voting_phase_started': {
      const leaderLabel = (d.leaderName as string) || (d.leaderId as string) || '?';
      return t('profile:replayEvent.votingPhaseStarted', {
        round: d.round as number,
        proposal: (d.failedVotes ?? d.failCount) as number,
        leader: leaderLabel,
      });
    }
    case 'quest_team_selected':
      return t('profile:replayEvent.questTeamSelected', {
        team: (d.team as string[])?.join(punct('、')),
      });
    case 'team_auto_selected':
      return t('profile:replayEvent.teamAutoSelected', {
        team: (d.team as string[])?.join(punct('、')),
      });
    case 'voting_resolved': {
      const approved = (d.result === 'approved' || d.approved)
        ? t('profile:replayEvent.voteApproved')
        : t('profile:replayEvent.voteRejected');
      return t('profile:replayEvent.votingResolved', {
        result: approved,
        approvals: (d.approvals ?? d.approveCount) as number,
        rejections: (d.rejections ?? d.rejectCount) as number,
      });
    }
    case 'team_approved':
      return t('profile:replayEvent.teamApproved');
    case 'quest_resolved': {
      const result = d.result === 'success'
        ? t('profile:replayEvent.questSuccess')
        : t('profile:replayEvent.questFail');
      return t('profile:replayEvent.questResolved', {
        result,
        failCount: d.failCount as number,
      });
    }
    case 'round_ended':
      return d.result === 'success'
        ? t('profile:replayEvent.roundEndedSuccess', { round: d.round as number })
        : t('profile:replayEvent.roundEndedFail', { round: d.round as number });
    case 'discussion_phase_started':
      return t('profile:replayEvent.discussionPhaseStarted');
    case 'assassination_submitted':
      return t('profile:replayEvent.assassinationSubmitted', {
        assassin: d.assassinId as string,
        target: d.targetId as string,
      });
    case 'game_ended': {
      const winner = d.evilWins
        ? t('profile:replayEvent.gameEndedEvil')
        : t('profile:replayEvent.gameEndedGood');
      return t('profile:replayEvent.gameEnded', {
        winner,
        reason: d.reason as string,
      });
    }
    default:
      return ev.event_type;
  }
}

export default function GameReplayModal({ replay, loading, onClose, roleNames }: {
  replay: GameReplayState | null;
  loading: boolean;
  onClose: () => void;
  roleNames: Record<string, string>;
}): JSX.Element | null {
  const { t, i18n } = useTranslation(['profile', 'common', 'game']);
  const locale = i18n.language.startsWith('en') ? 'en-US' : 'zh-TW';
  if (!replay && !loading) return null;
  const record = replay ? replayRecordGame(replay.events) : null;
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4"
      onClick={() => onClose()}>
      <div className={`bg-avalon-card border border-gray-600 rounded-2xl p-6 ${record ? 'max-w-2xl' : 'max-w-lg'} w-full max-h-[80vh] overflow-y-auto`}
        onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-4">
          <h3 className="font-bold text-white">{t('profile:replay.title')} <span className="font-mono text-yellow-400 text-sm">{replay?.roomId}</span></h3>
          <button onClick={() => onClose()} className="text-gray-400 hover:text-white">✕</button>
        </div>
        {loading && <LoadingHint className="flex items-center justify-center gap-2 py-8 text-sm text-gray-400" iconSize={24} iconClassName="text-blue-400" />}
        {replay && replay.events.length === 0 && (
          <div className="space-y-3">
            {replay.game ? (
              <>
                <div className="bg-gray-800/60 rounded-xl p-4 space-y-2.5">
                  <p className="text-xs text-gray-400">{t('profile:replay.playerCount', { count: replay.game.player_count })}</p>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-400">{t('profile:replay.yourRole')}</span>
                    <span className={`text-sm font-semibold ${ROLE_COLORS[replay.game.role] ?? 'text-gray-300'}`}>
                      {roleNames[replay.game.role] ?? replay.game.role}
                    </span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full ml-auto ${
                      replay.game.team === 'good'
                        ? 'bg-blue-900/60 text-blue-300 border border-blue-700/60'
                        : 'bg-red-900/60 text-red-300 border border-red-700/60'
                    }`}>
                      {replay.game.team === 'good' ? t('profile:replay.teamGood') : t('profile:replay.teamEvil')}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 pt-1">
                    <div className={`text-sm font-bold px-3 py-1 rounded-lg flex items-center gap-1.5 ${
                      replay.game.won
                        ? 'bg-blue-900/50 text-blue-300 border border-blue-600'
                        : 'bg-red-900/50 text-red-300 border border-red-600'
                    }`}>
                      <CampDisc team={replay.game.won ? 'good' : 'evil'} className="w-4 h-4" />
                      {replay.game.won ? t('profile:replay.win') : t('profile:replay.loss')}
                    </div>
                    <div className="text-xs text-gray-400 ml-auto">
                      {formatDate(replay.game.created_at, locale)}
                    </div>
                  </div>
                </div>
                <p className="text-xs text-center text-gray-400 pt-1">
                  {t('profile:replay.legacyNote')}
                </p>
              </>
            ) : (
              <p className="text-center text-gray-400 py-4">{t('profile:replay.noData')}</p>
            )}
          </div>
        )}
        {replay && replay.events.length > 0 && (() => {
          // 2026-12-13 起每局有整局牌譜：用全站共用的牌譜圖（同牌譜紀錄）。舊的局照舊列事件。
          if (record) return <RecordSheet game={record} toggles result text />;
          const questResults = replay.events
            .filter(e => e.event_type === 'round_ended')
            .map(e => (e.event_data as Record<string, unknown>).result as string);
          const endEvent = replay.events.find(e => e.event_type === 'game_ended');
          const evilWins = endEvent ? (endEvent.event_data as Record<string, unknown>).evilWins as boolean : null;
          const playerCount = (replay.events[0]?.event_data as Record<string, unknown>)?.playerCount as number | undefined;

          return (
            <>
              <div className="bg-gray-800/60 rounded-xl p-4 mb-4 space-y-3">
                {playerCount && (
                  <p className="text-xs text-gray-400">{t('profile:replay.playerCountFull', { count: playerCount })}</p>
                )}
                {questResults.length > 0 && (
                  <div>
                    <p className="text-xs text-gray-400 mb-2">{t('profile:replay.questResults')}</p>
                    <div className="flex gap-2">
                      {questResults.map((r, i) => (
                        <div key={i} className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-black border-2 ${
                          r === 'success'
                            ? 'bg-blue-600/40 border-blue-400 text-blue-300'
                            : 'bg-red-600/40 border-red-400 text-red-300'
                        }`}>
                          {r === 'success' ? t('profile:replay.questSuccessChar') : t('profile:replay.questFailChar')}
                        </div>
                      ))}
                      {Array.from({ length: Math.max(0, 5 - questResults.length) }).map((_, i) => (
                        <div key={`empty-${i}`} className="w-9 h-9 rounded-full border-2 border-gray-600 bg-gray-700/30" />
                      ))}
                    </div>
                  </div>
                )}
                {evilWins !== null && (
                  <div className={`text-sm font-bold px-3 py-1 rounded-lg inline-flex items-center gap-1.5 ${
                    evilWins
                      ? 'bg-red-900/50 text-red-300 border border-red-600'
                      : 'bg-blue-900/50 text-blue-300 border border-blue-600'
                  }`}>
                    <CampDisc team={evilWins ? 'evil' : 'good'} className="w-4 h-4" />
                    {evilWins ? t('profile:replay.winnerEvil') : t('profile:replay.winnerGood')}
                  </div>
                )}
              </div>
              <div className="space-y-0">
                {replay.events.map(ev => (
                  <div key={ev.seq} className={`flex gap-2 py-1.5 border-b border-gray-700/30 text-sm items-start ${
                    ev.event_type === 'round_ended' || ev.event_type === 'game_ended' ? 'bg-gray-700/20' : ''
                  }`}>
                    <span className="text-gray-400 w-5 text-right flex-shrink-0 text-xs pt-0.5">{ev.seq}</span>
                    <span className="flex-shrink-0">{EVENT_ICONS[ev.event_type] ?? '•'}</span>
                    <span className="text-gray-300">{formatReplayEvent(ev, t)}</span>
                  </div>
                ))}
              </div>
            </>
          );
        })()}
      </div>
    </div>
  );
}
