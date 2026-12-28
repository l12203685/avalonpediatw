import type { ReactNode } from 'react';
import { tx, txLocale } from '../../i18n/tx';
import { ACTION_LABELS, ROLE_LABELS, seatLabel, type ReplayQuizQuestion } from '../../services/replayQuiz';
import { replayQuizRecordGame, seatChar } from '../../utils/recordAdapters';
import { RecordSheet } from './RecordSheet';

/**
 * 出題的局面（AI騎士 出題學思考、牌譜重玩測驗共用），照每日一題的順序：題型與第幾局 → 你是誰、看到什麼 → 牌譜（全站同一個牌譜圖）。
 * 要答什麼、怎麼答由各頁接在下面。
 */
export default function SpotContext({ question: q, badges }: { question: ReplayQuizQuestion; badges?: ReactNode }): JSX.Element {
  const role = (r: string): string => ROLE_LABELS[r] ?? r;
  const gap = txLocale() === 'en' ? ', ' : ' ';
  const seats = (list: readonly number[]): string => list.map(seatLabel).join(gap);
  const v = q.vision;
  const sight: string[] = [];
  if (v.knownEvils.length) sight.push(tx`看到的紅 ${seats(v.knownEvils)}`);
  if (v.knownWizards?.length) sight.push(tx`拇指 ${seats(v.knownWizards)}`);
  if (v.allEvilSeats?.length) sight.push(tx`紅方 ${v.allEvilSeats.map((s) => `${seatLabel(s)}${txLocale() === 'en' ? ' ' : ''}${role(v.allEvilRoles?.[s] ?? '')}`).join(gap)}`);
  // 座位用號碼自己寫（伺服器給的 label 只有中文，寫法一樣）
  const me = seatLabel(q.mySeat);
  const seen = sight.join(txLocale() === 'en' ? '; ' : '，');
  const game = replayQuizRecordGame(q);
  return (
    <div className="min-w-0 space-y-2" data-testid="spot-context">
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="rounded-md bg-amber-400/20 px-2 py-0.5 text-xs font-bold text-amber-200">{ACTION_LABELS[q.action]}</span>
        {badges}
        <h3 className="text-sm font-bold text-white">
          {q.currentAttempt ? tx`第 ${q.currentRound} 局第 ${q.currentAttempt} 次` : tx`第 ${q.currentRound} 局`}
        </h3>
        <span className="text-xs text-zinc-400">{tx`隊長 ${seatLabel(q.currentLeaderSeat)}`}</span>
      </header>
      <p className={`text-sm font-semibold ${q.myTeam === 'good' ? 'text-sky-100' : 'text-rose-100'}`} data-testid="spot-identity">
        {seen ? tx`你是 ${me}・${role(q.myRole)}，${seen}` : tx`你是 ${me}・${role(q.myRole)}（${q.evilCount} 紅，沒有額外資訊）`}
      </p>
      {v.myLakeResults.length > 0 && (
        <p className="text-xs text-zinc-300">
          {tx('你湖過：')}
          {v.myLakeResults.map((r) => (
            <span key={`${r.round}-${r.targetSeat}`} className={`ml-1.5 font-semibold ${r.result === 'good' ? 'text-sky-300' : 'text-rose-300'}`}>
              {r.result === 'good' ? tx`${seatLabel(r.targetSeat)} 好人` : tx`${seatLabel(r.targetSeat)} 紅`}
            </span>
          ))}
        </p>
      )}
      {game.rounds.length > 0 ? (
        <RecordSheet game={game} highlightSeat={seatChar(q.mySeat)} text />
      ) : (
        <p className="text-xs text-zinc-400">{tx('第 1 局第一個隊長，前面沒有派票。')}</p>
      )}
    </div>
  );
}
