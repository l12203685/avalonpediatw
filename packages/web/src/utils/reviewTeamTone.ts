/** Camp presentation shared by the practice and AI reviews. */
export function teamTone(team: 'good' | 'evil' | null | undefined): string {
  if (team === 'good') return 'border-sky-600/70 bg-sky-950/50 text-sky-100';
  if (team === 'evil') return 'border-rose-600/70 bg-rose-950/50 text-rose-100';
  return 'border-zinc-700 bg-zinc-900 text-zinc-200';
}
