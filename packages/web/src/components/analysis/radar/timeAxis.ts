/** UTC calendar axis shared by theory and Elo. */
export function dayValue(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

export function timeTicks(t0: number, t1: number, maxTicks: number): number[] {
  const a = new Date(t0);
  const b = new Date(t1);
  const years = b.getUTCFullYear() - a.getUTCFullYear();
  const out: number[] = [];
  if (years >= 2) {
    const step = Math.max(1, Math.ceil((years + 1) / maxTicks));
    for (let y = a.getUTCFullYear() + 1; y <= b.getUTCFullYear(); y += step) out.push(Date.UTC(y, 0, 1));
    return out;
  }
  const months = years * 12 + b.getUTCMonth() - a.getUTCMonth();
  const step = Math.max(1, Math.ceil((months + 1) / maxTicks));
  for (let m = 1; m <= months; m += step) out.push(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + m, 1));
  return out;
}

export function fmtTick(t: number, years: boolean): string {
  const d = new Date(t);
  return years ? String(d.getUTCFullYear()) : `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}`;
}
