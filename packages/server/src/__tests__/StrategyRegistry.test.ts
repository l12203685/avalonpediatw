import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_TUNING } from '../ai/AgentTuning';
import { getStrategyReferences } from '../ai/strategyReferences';
import registry from '../ai/strategyRegistry.json';
import concepts from '../bots/threads/concepts.json';
import { parseSimCommand } from '../bots/simulation/commands';
import { wikiHash } from '../../../web/src/utils/wikiHash';
import { hasWikiSection } from '../../../web/src/utils/wikiSections';

const root = resolve(__dirname, '../../../..');
const read = (file: string): string => readFileSync(resolve(root, file), 'utf8');
const wiki: { id: string; content: string }[] = JSON.parse(read('packages/server/wiki_data.json'));

// Validate the actual article, chapter, learning-card and switch sources, rather than a duplicate fixture.
describe('strategy registry: public references and practice commands', () => {
  it('maps unique stable strategy IDs to real wiki sections, cards and AI switches', () => {
    const strategyIndex = read(registry.strategyIndex);
    expect(registry.version).toBe(1);
    expect(registry.entries.length).toBeGreaterThan(0);
    expect(new Set(registry.entries.map((row) => row.strategyId)).size).toBe(registry.entries.length);
    for (const entry of registry.entries) {
      const article = wiki.find((item) => item.id === entry.wiki.articleId);
      const card = concepts.concepts.find((item) => item.id === entry.conceptCardId);
      expect(entry.strategyId).toMatch(/^[A-Z]+\d+$/);
      expect(strategyIndex).toContain(`| ${entry.strategyId} |`);
      expect(article && hasWikiSection(article.content, entry.wiki.section), entry.strategyId).toBe(true);
      expect(card?.article.slug).toBe(entry.wiki.articleId);
      expect(card?.article.section).toBe(entry.wiki.section);
      expect(entry.aiSwitches.length).toBeGreaterThan(0);
      for (const key of entry.aiSwitches) expect(Object.prototype.hasOwnProperty.call(DEFAULT_AGENT_TUNING, key), key).toBe(true);
    }
  });

  it('uses real public wiki URLs, the public quick guide and recognized simulation commands', () => {
    expect(registry.simulationGuide).toBe('https://github.com/l12203685/avalonpediatw/blob/main/docs/SIMULATION_QUICK.md');
    expect(read('docs/SIMULATION_QUICK.md')).toContain('模擬瓦 玩家版一頁指令速查');
    for (const entry of registry.entries) {
      const [ref] = getStrategyReferences([entry.strategyId]);
      const card = concepts.concepts.find((item) => item.id === ref.conceptCardId);
      expect(ref.wikiUrl).toBe(card?.article.url);
      expect(new URL(ref.wikiUrl).hash).toBe(wikiHash(ref.articleId, ref.section));
      expect(ref.simulationUrl).toBe(registry.simulationGuide);
      expect(parseSimCommand(ref.simulationCommand)?.kind, ref.simulationCommand).toBe('start');
      expect(ref.diagnosis).toBeTruthy();
    }
  });

  it('ignores hostile/unknown IDs, deduplicates and preserves order without mutating its inputs', () => {
    const ids = Object.freeze(['K3', '__proto__', 'E1', 'K3', 'https://example.com/']);
    expect(getStrategyReferences(ids).map(({ strategyId }) => strategyId)).toEqual(['K3', 'E1']);
    expect(getStrategyReferences(['unknown'])).toEqual([]);
    expect(getStrategyReferences([])).toEqual([]);
  });
});
