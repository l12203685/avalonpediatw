import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ARENA_NS } from '../../i18n/arena';
import { theorySettings } from '../../services/api';
import { fmtCount, type ArenaBot } from '../../utils/arena';
import { buildKnightAxes, type PooledControl } from '../../utils/knightRadar';
import RadarPanel from '../analysis/radar/RadarPanel';

/**
 * 擂台排行榜點開一位 AI騎士 之後的雷達（玩家建議：「點開 AI騎士 後能看雷達資料，跟真人玩家統計的雷達一樣」）。
 * 圖與每一項的長條就是玩家雷達的 RadarPanel（白線是真人全體）；八個軸怎麼算寫在 utils/knightRadar.ts。
 * 樣本不足的軸不畫、寫「樣本不足」。ArenaPage 用 React.lazy 載入，recharts 不拖慢擂台頁。
 */
export default function KnightRadar({ bot, pooled, toDisplay }: {
  bot: ArenaBot;
  pooled: PooledControl | null;
  toDisplay: (text: string) => string;
}): JSX.Element {
  const { t } = useTranslation(ARENA_NS);
  const axes = useMemo(() => buildKnightAxes(bot, pooled), [bot, pooled]);
  const model = useMemo(() => ({ player: { name: toDisplay(bot.name) }, axes }), [bot.name, axes, toDisplay]);
  const settings = useMemo(() => theorySettings(), []);
  return (
    <div className="space-y-2" data-testid="knight-radar">
      <p className="text-[11px] leading-snug text-zinc-500">{t('radarIntro', { games: fmtCount(bot.games) })}</p>
      <RadarPanel model={model} settings={settings} knight />
    </div>
  );
}
