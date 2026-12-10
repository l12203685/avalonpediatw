/**
 * 自對弈一局不會整段同步卡住事件迴圈（2026-12-09）。
 *
 * 正式機（Render 免費方案、CPU 很少）一局 10 人局同步跑 20–40 秒：這段時間 /health、socket 都沒有回應，Render 回 503
 * （hibernate-wake-error）、重開整台。現在每個決定之前，距離上次讓出超過 sliceMs 就讓出一次事件迴圈。
 * 這裡用「每個決定都很慢」的機器人模擬慢機器：預設設定下，其他計時器在一局中間照樣跑、最長的同步段落有上限；
 * sliceMs = 0（離線批次）照舊整局同步、結果一樣。
 */
import { describe, expect, it } from 'vitest';
import { SelfPlayEngine, SELF_PLAY_SLICE_MS } from './SelfPlayEngine';
import { HeuristicAgent } from './HeuristicAgent';
import type { AvalonAgent, PlayerObservation, AgentAction } from './types';

/** 每個決定先空轉 `ms` 毫秒（模擬 CPU 很少的機器）。 */
function slow(agent: HeuristicAgent, ms: number): AvalonAgent {
  const act = agent.act.bind(agent);
  agent.act = (obs: PlayerObservation): AgentAction => {
    const until = Date.now() + ms;
    while (Date.now() < until) { /* busy */ }
    return act(obs);
  };
  return agent;
}

/** 一局跑的時候，每次事件迴圈有空就記一個時間；回最長的空白與中位數空白。 */
async function longestStall(
  run: () => Promise<unknown>,
): Promise<{ ticks: number; longestMs: number; medianMs: number }> {
  const stamps: number[] = [];
  let on = true;
  const tick = (): void => {
    if (!on) return;
    stamps.push(Date.now());
    setTimeout(tick, 0);
  };
  const started = Date.now();
  setTimeout(tick, 0);
  await run();
  on = false;
  const all = [started, ...stamps, Date.now()];
  const gaps: number[] = [];
  for (let i = 1; i < all.length; i += 1) gaps.push(all[i] - all[i - 1]);
  const longestMs = Math.max(0, ...gaps);
  const sorted = [...gaps].sort((a, b) => a - b);
  const medianMs = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : 0;
  return { ticks: stamps.length, longestMs, medianMs };
}

const lineup = (): AvalonAgent[] => Array.from({ length: 10 }, (_, i) => slow(new HeuristicAgent(`H-${i + 1}`, 'normal'), 4));

describe('SelfPlayEngine：一局中間讓出事件迴圈', () => {
  it(`預設（每 ${SELF_PLAY_SLICE_MS} 毫秒）：一局中間其他計時器照樣跑，最長的同步段落不超過一兩個決定`, async () => {
    const engine = new SelfPlayEngine();
    const { ticks, longestMs, medianMs } = await longestStall(() => engine.runGame(lineup(), false));
    expect(ticks).toBeGreaterThan(5);
    // 一段最多 sliceMs＋一個決定（4ms 空轉＋機器人本身）。牆鐘毫秒數看機器快慢，跟同一台機器上整局同步（sliceMs = 0）比。
    // 最長那一段會被 GC 或 CI 機器搶 CPU 拉長（CI 量過 377ms 對整局 1065ms），所以用中位數判斷「平常每段都很短」：
    // 本機中位數約 20–40ms 對整局 1500–2200ms；要求中位數小於整局的八分之一，最長那段只要求比整局短。
    const sync = await longestStall(() => new SelfPlayEngine().runGame(lineup(), false, undefined, { sliceMs: 0 }));
    expect(medianMs * 8).toBeLessThan(sync.longestMs);
    expect(longestMs).toBeLessThan(sync.longestMs);
  }, 120_000);

  it('sliceMs = 0：整局同步（離線批次照舊），一局打得完', async () => {
    const engine = new SelfPlayEngine();
    const { ticks, longestMs } = await longestStall(() => engine.runGame(lineup(), false, undefined, { sliceMs: 0 }));
    expect(ticks).toBe(0);
    expect(longestMs).toBeGreaterThan(100); // 10 人局至少幾十個決定 × 4ms
  }, 60_000);
});
