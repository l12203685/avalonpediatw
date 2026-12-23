/**
 * AI騎士 對局紀錄裡的決定：有哪幾種、顯示的名字、在第幾局第幾次。
 * 伺服器（services/aiGameTrace.ts：DC 貼文、網站回饋的回覆）和網站（#ai-games 的回顧）共用這一份（#663）。
 */
export type AiDecisionKind = 'team' | 'vote' | 'mission' | 'lake' | 'declare' | 'assassinate';
export const AI_DECISION_KINDS: readonly AiDecisionKind[] = ['team', 'vote', 'mission', 'lake', 'declare', 'assassinate'];
export const AI_DECISION_KIND_LABEL: Readonly<Record<AiDecisionKind, string>> = {
  team: '派隊', vote: '投票', mission: '任務', lake: '湖', declare: '湖的宣告', assassinate: '刺殺',
};

/** 決定在哪一段：「第 2 局第 1 次」「第 2 局任務後」；刺殺沒有第幾局，種類已經寫「刺殺」，不重複（空字串）。 */
export function decisionWhere(d: { kind: AiDecisionKind; round: number; attempt: number }): string {
  if (d.kind === 'assassinate') return '';
  if (d.kind === 'lake' || d.kind === 'declare') return `第 ${d.round} 局任務後`;
  if (d.kind === 'mission') return `第 ${d.round} 局${d.attempt ? `第 ${d.attempt} 次` : ''}任務`;
  return `第 ${d.round} 局第 ${d.attempt} 次`;
}
