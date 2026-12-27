import { useTranslation } from 'react-i18next';
import { ExternalLink, Github } from 'lucide-react';
import '../i18n/start';
import { START_NS } from '../i18n/start';
import { DECISION_LABEL, REPO_URL, issueUrl } from '../utils/siteConsole';

/**
 * #console（#主控台）：百科主控台搬到 GitHub 了（站長 2026-12-02：「百科主控台全部搬到 github 上吧」）。
 * 原本的四個分頁各自在 GitHub 的哪裡：
 *   待站長決定 → 標籤「站長決定」的 Issue；索引是 #307
 *   觀念卡修改意見 → 標籤「觀念卡」的 Issue；觀念卡修改意見表單（.github/ISSUE_TEMPLATE/concept-card.yml），
 *                   百科攻略的每張觀念卡上有「提修改意見」，卡號和原文會帶好
 *   網站意見、牌譜修正 → 標籤「網站意見」「牌譜修正」的 Issue
 *   1-1 派法交叉表 → 數據分析 › 派隊與投票 › 1-1 派法交叉表（#crosstab；它是分析，不是主控台）
 *   怎麼參與 → 首頁「一起做AI研究」（#join）
 */
const q = (label: string): string => `${REPO_URL}/issues?q=${encodeURIComponent(`is:issue is:open label:${label}`)}`;

// 不翻：GitHub 上的標籤名
export const CONSOLE_LINKS = [
  { id: 'decisions', href: q(DECISION_LABEL) },
  { id: 'index', href: issueUrl(307) },
  { id: 'concepts', href: q('觀念卡') },
  { id: 'conceptForm', href: `${REPO_URL}/issues/new?template=concept-card.yml` },
  { id: 'feedback', href: q('網站意見') },
  { id: 'gameFix', href: q('牌譜修正') },
  { id: 'crosstab', href: '#crosstab' },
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
            <a href={href} {...(href.startsWith('#') ? {} : { target: '_blank', rel: 'noopener noreferrer' })} data-testid={`console-moved-${id}`}
              className="flex min-w-0 flex-col rounded-xl border border-zinc-800 bg-zinc-900 p-3 transition-colors hover:border-zinc-600">
              <span className="inline-flex items-center gap-1 text-sm font-bold text-zinc-100">
                {t(`consoleMoved.links.${id}.title`)}{!href.startsWith('#') && <ExternalLink size={13} aria-hidden="true" />}
              </span>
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
