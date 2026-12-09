import type { ReactNode } from 'react';

const TITLE_CLASS = 'text-[11px] font-semibold text-zinc-300';
const SUB_CLASS = 'text-[10px] font-normal leading-snug text-zinc-500';
const LAYOUT = {
  nowrap: ['items-end', 'block whitespace-nowrap'],
  compact: ['items-center', 'block max-w-[7.5rem] whitespace-normal'],
  metric: ['items-center', 'block min-w-[6.5rem] max-w-[8.5rem] whitespace-normal'],
} as const;

/** Two-line table heading, with the original widths and alignment for each use. */
export function BlockHeader({ name, sub, variant = 'compact' }: {
  name: ReactNode;
  sub: ReactNode;
  variant?: keyof typeof LAYOUT;
}): JSX.Element {
  const [alignment, width] = LAYOUT[variant];
  const showSub = variant === 'metric' ? Boolean(sub) : sub != null;
  return (
    <span className={['inline-flex flex-col gap-0.5', alignment].join(' ')}>
      <span className={TITLE_CLASS}>{name}</span>
      {showSub && <span className={[width, SUB_CLASS].join(' ')}>{sub}</span>}
    </span>
  );
}
