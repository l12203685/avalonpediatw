/** Display a finished game's recorded explanation as separate observations. */
export function separatePracticeReason(reason: string): string[] {
  return reason.split('；').map((part) => part.trim()).filter(Boolean);
}
