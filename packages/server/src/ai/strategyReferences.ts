/** 唯讀引用：呼叫端提供已知策略編號；這裡不判斷策略有無觸發，也不讀牌譜或變更開關。 */
import concepts from '../bots/threads/concepts.json';
import registry from './strategyRegistry.json';

export interface StrategyReference {
  readonly strategyId: string;
  readonly diagnosis: string;
  readonly articleId: string;
  readonly section: string;
  readonly conceptCardId: string;
  readonly wikiUrl: string;
  readonly simulationUrl: string;
  readonly simulationCommand: string;
}

const entriesById = new Map(registry.entries.map((entry) => [entry.strategyId, entry] as const));

/** 保留呼叫端的優先順序；忽略未知／重複編號。網址只由版本控制中的公開目錄建立。 */
export function getStrategyReferences(strategyIds: readonly string[]): readonly StrategyReference[] {
  const refs: StrategyReference[] = [];
  for (const id of new Set(strategyIds)) {
    const entry = entriesById.get(id);
    if (!entry) continue;
    const { articleId, section } = entry.wiki;
    refs.push({
      strategyId: entry.strategyId,
      diagnosis: entry.diagnosis,
      articleId,
      section,
      conceptCardId: entry.conceptCardId,
      wikiUrl: `${concepts.site}/#wiki=${encodeURIComponent(articleId)}&sec=${encodeURIComponent(section)}`,
      simulationUrl: registry.simulationGuide,
      simulationCommand: entry.simulationCommand,
    });
  }
  return refs;
}
