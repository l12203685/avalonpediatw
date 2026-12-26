import { MessageSquarePlus } from 'lucide-react';
import { conceptCardIssue } from '../utils/siteConsole';
import { useZhText } from '../hooks/useZhText';
import type { ConceptCard } from '../utils/concepts';

/**
 * 觀念卡的「提修改意見」（2026-12-02，百科主控台搬到 GitHub 之後）：打開 GitHub 的觀念卡修改意見表單
 * （.github/ISSUE_TEMPLATE/concept-card.yml，標籤 觀念卡＋網站意見），卡號和原本的三句已經帶好。
 */
export default function ConceptFeedbackLink({ card, className = '' }: { card: ConceptCard; className?: string }): JSX.Element {
  const zh = useZhText();
  return (
    <a
      href={conceptCardIssue(card).url}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="concept-feedback-link"
      title={zh('到 GitHub 對這張卡提修改意見（要登入 GitHub）')}
      className={`inline-flex items-center gap-1 ${className}`}
    >
      <MessageSquarePlus size={12} aria-hidden="true" />{zh('提修改意見')}
    </a>
  );
}
