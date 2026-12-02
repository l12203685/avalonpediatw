import { useTranslation } from 'react-i18next';
import { ExternalLink, Github } from 'lucide-react';
import '../i18n/start';
import { START_NS } from '../i18n/start';
import { DECISION_LABEL, REPO_URL, issueUrl } from '../utils/siteConsole';

/**
 * #console（#主控台）：百科主控台搬到 GitHub 了（站長 2026-12-02：「百科主控台全部搬到 github 上吧」）。
 * 原本的四個分頁各自在 GitHub 的哪裡：
 *   待站長決定 → 標籤「站長決定」的 Issue；索引是 #307
 *   觀念卡修改意見 → 「意見」表單（.github/ISSUE_TEMPLATE/feedback.yml，類別選「觀念卡」；標籤「網站意見」）
 *   網站意見、牌譜修正 → 標籤「網站意見」「牌譜修正」的 Issue
 *   1-1 派法交叉表 → docs/ai/optimization_loop.md〈第 44c 回合〉（網站上的互動表沒有搬）
 *   怎麼參與 → 首頁「一起做AI研究」（#join）
 */
const q = (label: string): string => `${REPO_URL}/issues?q=${encodeURIComponent(`is:issue is:open label:${label}`)}`;

export const CONSOLE_LINKS = [
  { id: 'decisions', href: q(DECISION_LABEL) },
  { id: 'index', href: issueUrl(307) },
  { id: 'concepts', href: `${REPO_URL}/issues/new?template=feedback.yml` },
  { id: 'feedback', href: q('網站意見') },
  { id: 'gameFix', href: q('牌譜修正') },
  { id: 'crosstab', href: `${REPO_URL}/blob/main/docs/ai/optimization_loop.md` },
] as const;

export default function ConsoleMovedPage(): JSX.Element {
  const { t } = useTranslation(START_NS);
  return (
    <div className="relative z-10 mx-auto max-w-2xl space-y-3 px-4 pb-16 pt-6 text-white" data-testid="console-moved">
      <h1 className="flex items-center gap-2 text-lg font-bold"><Github size={20} aria-hidden="true" />{t('consoleMoved.title')}</h1>
      <p className="text-sm leading-relaxed text-zinc-300">{t('consoleMoved.body')}</p>
      <ul className="space-y-2">
        {CONSOLE_LINKS.map(({ id, href }) => (
          <li key={id}>
            <a href={href} target="_blank" rel="noopener noreferrer" data-testid={`console-moved-${id}`}
              className="flex min-w-0 flex-col rounded-xl border border-zinc-800 bg-zinc-900 p-3 transition-colors hover:border-zinc-600">
              <span className="inline-flex items-center gap-1 text-sm font-bold text-zinc-100">{t(`consoleMoved.links.${id}.title`)}<ExternalLink size={13} aria-hidden="true" /></span>
              <span className="text-xs leading-relaxed text-zinc-400">{t(`consoleMoved.links.${id}.body`)}</span>
            </a>
          </li>
        ))}
      </ul>
      <p className="text-xs leading-relaxed text-zinc-400">
        {t('consoleMoved.join')}{' '}
        <a href="#join" className="text-amber-300 underline underline-offset-2">{t('contributeTitle')}</a>
      </p>
    </div>
  );
}
