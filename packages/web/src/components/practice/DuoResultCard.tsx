/**
 * 雙人瓦（站長 2026-12-03）— 局後回顧最上面的一張卡：這一局「你這一邊」（你＋你的 4 位騎士）和「對方那一邊」各自的結果，
 * 以及兩位之間的對戰紀錄（還在同一組時，從 duo:state 來）。我的練習局裡打開的舊局也顯示（沒有累計紀錄）。
 */
import { seatText } from '../../utils/seatDisplay';
import { Swords } from 'lucide-react';
import type { DuoGameSummary, DuoSideSummary } from '../../services/duo';
import { recordLine } from '../../services/duo';
import { useDuoStore } from '../../store/duoStore';
import { txNode } from '../../hooks/txNode';
import { punct, tx } from '../../i18n/tx';
import { listSep } from '../../utils/seatDisplay';

function SideRow({ label, side }: { label: string; side: DuoSideSummary }): JSX.Element {
  const team = side.humanTeam === 'good' ? tx('正義') : side.humanTeam === 'evil' ? tx('邪惡') : '—';
  return (
    <div className="rounded-md border border-zinc-700 bg-black/40 p-2 text-xs text-zinc-200 space-y-0.5">
      <p className="font-bold text-white">
        {label}
        <span className="ml-1.5 font-normal text-zinc-400">{punct('（')}{side.knightName}{punct('）')}</span>
      </p>
      <p>
        {side.replaced
          ? tx`真人坐 ${seatText(side.humanSeat)}、${team}，中途離開、由 AI騎士_百科_代打`
          : side.humanWon ? tx`真人坐 ${seatText(side.humanSeat)}、${team}，贏了` : tx`真人坐 ${seatText(side.humanSeat)}、${team}，輸了`}
      </p>
      <p>
        {tx`騎士坐 ${side.botSeats.map(seatText).join(listSep())}`}
      </p>
      <p className="text-zinc-300">
        {txNode`這一邊 5 位：正義 ${side.good}、邪惡 ${side.evil}；${<span className="font-semibold text-emerald-200">{tx`${side.seatsWon} 位站在贏的陣營`}</span>}`}
      </p>
    </div>
  );
}

export default function DuoResultCard({ summary, roomId }: { summary: DuoGameSummary; roomId?: string }): JSX.Element {
  const state = useDuoStore((s) => s.state);
  const live = state && roomId && state.roomId === roomId ? state.record : null;
  const h2h = summary.headToHead === 'me' ? tx('這局你贏、對方輸')
    : summary.headToHead === 'them' ? tx('這局對方贏、你輸')
      : summary.headToHead === 'both-won' ? tx('你們這局同一個陣營，一起贏')
        : summary.headToHead === 'both-lost' ? tx('你們這局同一個陣營，一起輸')
          : tx('這局沒有結果');
  return (
    <div data-testid="duo-result" className="rounded-lg border border-violet-600/70 bg-violet-950/40 p-3 space-y-2">
      <h3 className="flex items-center gap-1.5 text-sm font-bold text-violet-100">
        <Swords size={15} className="flex-shrink-0" />{tx`雙人瓦：${h2h}`}
      </h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <SideRow label={tx('你這一邊')} side={summary.me} />
        <SideRow label={tx('對方那一邊')} side={summary.them} />
      </div>
      <p className="text-[11px] text-violet-200/90">
        {summary.counted ? '' : tx('有人中途離開，這局不算進你們的對戰紀錄。')}
        {live ? tx`你們的對戰紀錄：${recordLine(live)}（站贏座位 ${live.meSeatWins} : ${live.themSeatWins}）` : ''}
      </p>
    </div>
  );
}
