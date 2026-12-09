/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * Wave 0（#433）：把 AgentTuning 每一個鍵的正式預設值與 legacy 值印成 JSON，給 `scripts/wave0_inventory.py` 用。
 *
 *   pnpm --filter @avalon/server exec tsx scripts/wave0DumpTuning.ts > /tmp/tuning.json
 */
import { AGENT_TUNING_KEYS, DEFAULT_AGENT_TUNING, LEGACY_AGENT_TUNING } from '../src/ai/AgentTuning';

const rows = AGENT_TUNING_KEYS.map((k) => ({ k, d: DEFAULT_AGENT_TUNING[k], l: LEGACY_AGENT_TUNING[k] }));
console.log(JSON.stringify(rows));
