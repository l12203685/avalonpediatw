import { useTranslation } from 'react-i18next';

export function useIsEn(): boolean {
  const { i18n } = useTranslation('common');
  return Boolean(i18n.language?.toLowerCase().startsWith('en'));
}
