import { useTranslation } from 'react-i18next';
import { HELP_NS, type HelpFaqId, type StatTopicId } from '../i18n/help';

type HelpKey = `faq.${HelpFaqId}` | `topics.${StatTopicId}`;

/** 說明區一條的標題（i18n/help.ts）。 */
export function HelpTitle({ k }: { k: HelpKey }): JSX.Element {
  const { t } = useTranslation(HELP_NS);
  return <>{t(`${k}.title`)}</>;
}

/** 說明區一條的內文，一段一段；vars = 從程式帶進來的門檻數字。 */
export function HelpBody({ k, vars }: { k: HelpKey; vars?: Record<string, string | number> }): JSX.Element {
  const { t } = useTranslation(HELP_NS);
  const body: unknown = t(`${k}.body`, { ...vars, returnObjects: true });
  return (
    <div className="space-y-2">
      {(Array.isArray(body) ? body : []).map((p: string, i) => <p key={i}>{p}</p>)}
    </div>
  );
}
