/**
 * 真人的混同指標（給 `ibr.ts` 的報告對照；站長 12/03「三種票的實際頻率，並跟真人比」）：十人局，全部／強者桌各一份，
 * 跟每個候選用同一個 `sideMetrics`（`ibrMetrics.ts`）。只寫總數與比例，不寫任何一局或任何玩家。
 *
 * 用法：npx tsx scripts/knights/rsi/ibrHuman.ts --out docs/ai/rsi/redblue/human_metrics.json
 */
import * as fs from 'fs';
import type { DatasetHeader, DatasetTuple } from '../../../src/ai/benchmark/datasetReplay';
import { humanGamesFromDataset } from '../../../src/ai/infl/strongData';
import { loadStrongCohorts } from '../../strongCohort';
import { sideMetrics } from './ibrMetrics';

function main(): void {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--out');
  const out = i >= 0 ? argv[i + 1] : '';
  const { cohorts, dataset } = loadStrongCohorts();
  const { games } = humanGamesFromDataset(dataset as unknown as DatasetHeader & { games: readonly DatasetTuple[]; players: readonly string[] }, cohorts.threshold, cohorts.basis);
  const ten = games.filter((h) => h.game.playerCount === 10);
  const res = {
    note: '真人十人局的混同指標（ibrMetrics.ts 的 sideMetrics；只有比例）。vBlue/vRed = 藍方／紅方的票：正常、內黑（在隊上投反對）、外白（不在隊上投贊成），非強制、不算隊長自己。',
    all: { games: ten.length, ...sideMetrics(ten.map((h) => h.game)) },
    strong: { games: ten.filter((h) => h.hi).length, ...sideMetrics(ten.filter((h) => h.hi).map((h) => h.game)) },
  };
  const txt = JSON.stringify(res, (_, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 10000) / 10000 : v), 2) + '\n';
  if (out) fs.writeFileSync(out, txt); else process.stdout.write(txt);
}

main();
