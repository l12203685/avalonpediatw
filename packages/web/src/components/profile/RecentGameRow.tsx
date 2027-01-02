import { ExternalLink } from 'lucide-react';
import type { RecentGame } from '../../services/api';
import { formatMonthDay } from '../../utils/displayFormat';
import { ROLE_TEXT_COLOR } from '../../utils/roleTextColor';

type TranslateFn = (key: string, values?: Record<string, unknown>) => string;

interface RecentGameRowProps {
  game: RecentGame;
  onReplay: (roomId: string, game: RecentGame) => void;
  roleNames: Record<string, string>;
  t: TranslateFn;
  locale: string;
}

export default function RecentGameRow({ game, onReplay, roleNames, t, locale }: RecentGameRowProps): JSX.Element {
  const won = game.won;
  return (
    <div className="flex items-center gap-3 py-2.5 border-b border-gray-700/50 last:border-0">
      <div className={`w-14 text-center text-xs font-bold py-1 rounded ${won ? 'bg-blue-900/60 text-blue-400' : 'bg-red-900/60 text-red-400'}`}>
        {won ? t('profile:record.win') : t('profile:record.loss')}
      </div>
      <div className="flex-1">
        <span className={`text-sm font-semibold ${ROLE_TEXT_COLOR[game.role] ?? 'text-gray-300'}`}>
          {roleNames[game.role] ?? game.role}
        </span>
        <span className="text-xs text-gray-400 ml-2">{t('profile:record.playerCount', { count: game.player_count })}</span>
      </div>
      <div className="text-xs text-gray-400 w-14 text-right">{formatMonthDay(game.created_at, locale)}</div>
      <button
        onClick={() => onReplay(game.room_id, game)}
        className="p-1 text-gray-400 hover:text-blue-400 transition-colors"
        title={t('profile:viewReplay')}
      >
        <ExternalLink size={12} />
      </button>
    </div>
  );
}
