import { teamTone } from '../utils/reviewTeamTone';
import type { ReactNode } from 'react';
import { displaySeatNumber } from '../utils/seatDisplay';

export function FilterChip({ active, onClick, children, team }: { active: boolean; onClick: () => void; children: ReactNode; team?: 'good' | 'evil' | null }): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
        active ? 'bg-white text-black border-white' : team ? `${teamTone(team)} hover:brightness-125` : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
      }`}
    >
      {children}
    </button>
  );
}

/** Shared badge layout; per-view identity labels and translations stay with each review. */
export function SeatChip({ seat, team, marked, children }: {
  seat: number;
  team?: 'good' | 'evil' | null;
  marked: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${teamTone(team)} ${marked ? 'ring-2 ring-amber-400' : ''}`}>
      <span className="font-mono font-bold">{displaySeatNumber(seat)}</span>
      {children}
    </span>
  );
}
