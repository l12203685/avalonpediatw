/* eslint-disable no-console -- CLI script: stdout is the interface */
/**
 * Write a sample of the Monday weekly ranking chart (invented names) to a PNG,
 * to check the layout without the real cache:
 *
 *   pnpm --filter @avalon/server exec tsx scripts/weeklyChartSample.ts [out.png]
 *
 * Default output: ./weekly_chart_sample.png. Pass --svg to also write the SVG next to it, --quiet-week for the
 * sample of a week without games on an older cache (no ▲▼, no Elo, empty 刺中率 board).
 * Prints the PNG's pixel size: the LINE relay takes a PNG up to LINE_PREVIEW_MAX_BYTES (1 MB).
 */
import fs from 'fs';
import { buildWeeklyChartSvg, renderWeeklyChartPng } from '../src/bots/stats/weeklyChart';
import { sampleQuietWeekChartData, sampleWeeklyChartData } from '../src/__tests__/stats/weeklyChartSample';
import { LINE_PREVIEW_MAX_BYTES } from '../src/bots/media/relayMedia';

const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith('--')) ?? 'weekly_chart_sample.png';
const data = args.includes('--quiet-week') ? sampleQuietWeekChartData() : sampleWeeklyChartData();
const started = Date.now();
const png = renderWeeklyChartPng(data);
fs.writeFileSync(out, png);
if (args.includes('--svg')) fs.writeFileSync(out.replace(/\.png$/i, '') + '.svg', buildWeeklyChartSvg(data));
// PNG IHDR: width and height are the big-endian 32-bit numbers at bytes 16..23.
const width = png.readUInt32BE(16);
const height = png.readUInt32BE(20);
const fits = png.length <= LINE_PREVIEW_MAX_BYTES ? 'within' : 'OVER';
console.log(`wrote ${out} (${width}x${height} px, ${png.length} bytes, ${fits} the LINE relay's ${LINE_PREVIEW_MAX_BYTES}-byte cap, ${Date.now() - started} ms)`);
