/** Fractional win rate to one decimal place; 0.2957 → 29.6%. */
export function formatFractionPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}
