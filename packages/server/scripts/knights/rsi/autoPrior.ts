/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 自我改進第 1 層：`prior=auto` 用哪一份當先驗、母體在 archive 的 id（`knight-rsi.yml` 的 plan／eval 用）。
 *
 *   cd packages/server && npx tsx scripts/knights/rsi/autoPrior.ts prior  --archive ../../docs/ai/rsi/archive.json --model src/arena/knightModel5.json
 *   cd packages/server && npx tsx scripts/knights/rsi/autoPrior.ts parent --archive ../../docs/ai/rsi/archive.json --model src/arena/knightModel5.json --prior v5
 *
 * 規則（parent 依站長授權決定，2026-12-01）：archive 只能加列，所以同一個 id 可能有好幾列（例如依新門檻重評）——**每個 id 以最後一列為準**。
 * repo 裡 `knightModel5.json` 是哪一代（`rsi.label` → id `rsi-l1-<label>`），那個 id 的最後一列是 passed／adopted 才用 v5；
 * 最後一列是 failed（或找不到、或模型不是擬合出來的）→ 一律 v4。
 */
import * as fs from 'fs';

export interface ArchiveRow { id: string; status?: string | null; kind?: string; knobs?: Record<string, string> }

const OK = new Set(['passed', 'adopted']);

/** 每個 id 的最後一列（照檔案裡的順序，後面的蓋掉前面的）。 */
export function latestById(rows: readonly ArchiveRow[]): Map<string, ArchiveRow> {
  const m = new Map<string, ArchiveRow>();
  for (const r of rows) m.set(r.id, r);
  return m;
}

/** `knightModel5.json` 那一代在 archive 的 id（沒有 `rsi.label` → null：不是擬合出來的）。 */
export function model5Id(model5Label: string | null | undefined): string | null {
  return model5Label ? `rsi-l1-${model5Label}` : null;
}

/** `prior=auto`：v5 那一代最後一列是 passed／adopted → v5；否則 v4。 */
export function autoPrior(rows: readonly ArchiveRow[], model5Label: string | null | undefined): 'v4' | 'v5' {
  const id = model5Id(model5Label);
  const last = id ? latestById(rows).get(id) : undefined;
  return last && OK.has(String(last.status)) ? 'v5' : 'v4';
}

/** 母體在 archive 的 id：先驗 v4 → 起點那一列；v5 → `knightModel5.json` 那一代（最後一列沒過就不可能走到這裡，保險起見退回起點）。 */
export function parentId(rows: readonly ArchiveRow[], prior: 'v4' | 'v5', model5Label: string | null | undefined): string {
  if (prior === 'v5' && autoPrior(rows, model5Label) === 'v5') return model5Id(model5Label)!;
  return 'rsi-0000-v4';
}

function main(): void {
  const argv = process.argv.slice(2);
  const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const rows = (JSON.parse(fs.readFileSync(arg('--archive') ?? '', 'utf8')) as { variants: ArchiveRow[] }).variants;
  const label = (JSON.parse(fs.readFileSync(arg('--model') ?? '', 'utf8')) as { rsi?: { label?: string } }).rsi?.label;
  if (argv[0] === 'prior') console.log(autoPrior(rows, label));
  else if (argv[0] === 'parent') console.log(parentId(rows, arg('--prior') === 'v5' ? 'v5' : 'v4', label));
  else throw new Error('usage: autoPrior.ts prior|parent --archive FILE --model FILE [--prior v4|v5]');
}

if (require.main === module) main();
