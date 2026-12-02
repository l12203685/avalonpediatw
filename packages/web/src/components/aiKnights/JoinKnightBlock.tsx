import { useTranslation } from 'react-i18next';
import { ExternalLink, Sparkles } from 'lucide-react';
import '../../i18n/aiKnights';
import { AI_KNIGHTS_NS } from '../../i18n/aiKnights';
import { BOTS_README_URL, JOIN_PROMPT_URL } from '../../utils/arena';

/**
 * 「想做自己的 AI騎士？」一小塊（站長 2026-12-02：「想訓練/建立/創造自己AI騎士的就直接透過自己的 github & AI 來進行就好」）。
 * 網站上不再放開關表、滑桿、JSON 編輯器：註冊 GitHub，把 docs/JOIN_PROMPT.md 那段話貼給自己的 AI，它會帶著做。
 * 擂台、我的騎士兩個分頁共用。`advanced` = 最下面加一個小小的「進階（開發者）」連到 community-bots/README.md。
 */
export default function JoinKnightBlock({ advanced = false }: { advanced?: boolean }): JSX.Element {
  const { t } = useTranslation(AI_KNIGHTS_NS);
  return (
    <section className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-3 sm:p-4" data-testid="join-knight">
      <h2 className="flex items-center gap-1.5 text-sm font-bold text-amber-100">
        <Sparkles size={16} aria-hidden="true" className="flex-shrink-0 text-amber-300" />{t('join.title')}
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-zinc-200">{t('join.body')}</p>
      <a
        href={JOIN_PROMPT_URL}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="join-knight-prompt"
        className="mt-2.5 inline-flex min-h-[40px] max-w-full items-center gap-1.5 rounded-lg bg-amber-400 px-4 py-2 text-sm font-bold text-black hover:bg-amber-300"
      >
        <ExternalLink size={15} aria-hidden="true" className="flex-shrink-0" />
        <span className="min-w-0">{t('join.button')}</span>
      </a>
      {advanced && (
        <p className="mt-2.5 text-[11px] text-zinc-500">
          <a href={BOTS_README_URL} target="_blank" rel="noopener noreferrer" data-testid="join-knight-advanced" className="underline-offset-2 hover:text-zinc-300 hover:underline">
            {t('join.advanced')}
          </a>
        </p>
      )}
    </section>
  );
}
