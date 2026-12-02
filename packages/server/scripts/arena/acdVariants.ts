/**
 * ACD 的引擎變體（RWS 的成對比較；docs/ai/rws.md）。`--variants "IV:infoValue92=0.3,RP:redPlan92=1+redPlan92=1,S2:seed=rws-2"`：
 * 逗號分開每個變體；`代號:開關=值+開關=值`。變體 = 預設引擎（引擎自己派，沒有指定開局）再套這些開關；
 * `seed=…` 不是開關，是這個變體改用另一個 seed（同一批配置、不同的亂數：量「沒有共同亂數」時的成對差）。
 * `--lines` 裡寫變體的代號就會打這個變體；沒寫進 --variants 的代號照舊是開局線（acdLines.ts）。
 */
import { parseTuningFlag, type AgentTuning } from '../../src/ai/AgentTuning';

export interface AcdVariant {
  id: string;
  tuning: Partial<AgentTuning>;
  /** 另一個 seed（沒有 = 用這次的 seed：和對照共同亂數）。 */
  seed: string | null;
  /** 原始寫法（記在分塊檔，事後查得到是什麼變體）。 */
  spec: string;
}

const ID_RE = /^[A-Za-z0-9_-]+$/;
const SEED_RE = /^[A-Za-z0-9._-]+$/;

export function parseVariants(raw: string | undefined): Map<string, AcdVariant> {
  const out = new Map<string, AcdVariant>();
  if (!raw || !raw.trim()) return out;
  for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const colon = part.indexOf(':');
    if (colon <= 0) throw new Error(`變體要寫成 代號:開關=值（${part}）`);
    const id = part.slice(0, colon);
    if (!ID_RE.test(id) || id === 'base') throw new Error(`變體代號不對：${id}`);
    if (out.has(id)) throw new Error(`變體代號重複：${id}`);
    const tuning: Partial<AgentTuning> = {};
    let seed: string | null = null;
    for (const flag of part.slice(colon + 1).split('+').map((s) => s.trim()).filter(Boolean)) {
      if (flag.startsWith('seed=')) {
        const s = flag.slice(5);
        if (!SEED_RE.test(s)) throw new Error(`變體 ${id} 的 seed 不對：${s}`);
        seed = s;
        continue;
      }
      Object.assign(tuning, parseTuningFlag(flag));
    }
    out.set(id, { id, tuning, seed, spec: part });
  }
  return out;
}
