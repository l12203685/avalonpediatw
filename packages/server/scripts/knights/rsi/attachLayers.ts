/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * 自我改進第 1 層（第 3 代起）：把 `fit_v5.py --layers-out` 對新全體模型重擬的每人那一層，接進全體模型的 `layers`。
 *
 *   cd packages/server && npx tsx scripts/knights/rsi/attachLayers.ts --model DIR/v5_full.json --layers DIR/v5_layers.json --kinds team,lake
 *
 * --layers 是「玩家 ID → 那一層」（私人，含玩家 ID，只放 repo 外）。這裡照 `fidelityExtract.ts` 的方式找到每位玩家的騎士 profile，
 * key 換成 profile 上那一層的指紋（`imitation4.ts` 的 `layerKey`），所以寫回的模型沒有玩家 ID、可以進 repo。
 * 每一隻騎士的新一層 = profile 那一層，--kinds 裡的動作換成重擬的（某個動作沒有重擬結果 → 那個動作不放，上場用全體那一份）。
 */
import * as fs from 'fs';
import * as path from 'path';
import { layerKey, type Imitation4Layer, type Model4 } from '../../../src/arena/imitation4';
import { validateProfile } from '../../../src/arena/profile';
import { knightFolderId } from '../../../src/arena/styleKnights';

const KNIGHTS_DIR = path.resolve(__dirname, '..', '..', '..', '..', '..', 'community-bots', '_knights');
const argv = process.argv.slice(2);
const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };

function main(): void {
  const modelPath = arg('--model');
  const layersPath = arg('--layers');
  if (!modelPath || !layersPath) throw new Error('need --model and --layers');
  const kinds = new Set((arg('--kinds') ?? 'team,lake').split(',').map((k) => k.trim()));
  const model = JSON.parse(fs.readFileSync(modelPath, 'utf8')) as Model4 & { rsi?: Record<string, unknown> };
  const fitted = JSON.parse(fs.readFileSync(layersPath, 'utf8')) as Record<string, Partial<Imitation4Layer>>;
  const layers: Record<string, Imitation4Layer> = {};
  let missing = 0;
  for (const [pid, l] of Object.entries(fitted)) {
    const file = path.join(KNIGHTS_DIR, knightFolderId(pid, 1), 'profile.json');
    if (!fs.existsSync(file)) { missing++; continue; }
    const v = validateProfile(JSON.parse(fs.readFileSync(file, 'utf8')) as unknown, knightFolderId(pid, 1), { house: true });
    const old = v.ok ? v.profile?.imitation4 : undefined;
    if (!old) { missing++; continue; }
    const next: Imitation4Layer = { version: old.version };
    if (old.vote) next.vote = old.vote;
    if (kinds.has('team')) { if (l.team) next.team = l.team; } else if (old.team) next.team = old.team;
    if (kinds.has('lake')) { if (l.lake) next.lake = l.lake; } else if (old.lake) next.lake = old.lake;
    layers[layerKey(old)] = next;
  }
  model.layers = layers;
  model.rsi = { ...(model.rsi ?? {}), layers: { knights: Object.keys(layers).length, kinds: [...kinds], noProfile: missing } };
  fs.writeFileSync(modelPath, JSON.stringify(model));
  console.log(JSON.stringify({ knights: Object.keys(layers).length, noProfile: missing }));
}

main();
