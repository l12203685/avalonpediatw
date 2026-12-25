/** 測試共用：牌譜寫法的局面、三張桌的開關、隨機的合法局面、換名字（TeamFloor.test.ts、SelfCheck.test.ts、styleGuard.test.ts）。只給測試用。 */
import { DEFAULT_AGENT_TUNING, type AgentTuning } from '../AgentTuning';
import { seatId, seatOfId } from '../benchmark/replayObservation';
import { overridesForTable } from '../humanProfile';
import type { PlayerObservation } from '../types';
import { buildScenario, seatChar, type ScenarioFixture } from './scenarioSuite';

export type BuiltScenario = ReturnType<typeof buildScenario>;

export const TABLES: Record<string, AgentTuning> = {
  bot: DEFAULT_AGENT_TUNING,
  human: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman') },
  practice: { ...DEFAULT_AGENT_TUNING, ...overridesForTable('avgHuman', { practice: true }) },
};
export const NAMES = Object.keys(TABLES);

/** 牌譜寫法 → 問某一家這時候派哪一隊（`roles` = 刺娜德奧派梅）。 */
export const spot = (roles: string, record: string, seat?: string): BuiltScenario => buildScenario({
  id: 'floor', cls: 'floor', title: '', source: '', roles, record: record.split(',').map((x) => x.trim()), ask: { kind: 'team', ...(seat ? { seat } : {}) }, expect: [],
} as ScenarioFixture);

export const digits = (seats: readonly number[]): string => [...seats].sort((a, b) => a - b).map(seatChar).join('');
export const ids = (team: string): string[] => [...team].map((c) => seatId(c === '0' ? 10 : Number(c)));

/** 固定種子的亂數（只給測試產生局面用）。 */
export const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
export const ON_TEAM = [3, 4, 4, 5, 5];
export const CH = '0123456789';

/** 隨機的合法局面：亂派隊、亂投異常票，任務照身分開（紅可能藏），打到第 `minRound` 局以後的某一次提議。 */
export function randomSpot(seed: number, percival: boolean, minRound = 3): BuiltScenario | null {
  const rand = rng(seed);
  const pick = (from: string, n: number): string => { const left = [...from]; let out = ''; while (out.length < n) out += left.splice(Math.floor(rand() * left.length), 1)[0]; return out; };
  let roles = pick(CH, 6);
  const evil = roles.slice(0, 4);
  const stopRound = minRound + Math.floor(rand() * (6 - minRound));
  const rows: string[] = [];
  let red = 0; let blue = 0; let leader = 1;
  for (let round = 1; round <= stopRound; round++) {
    const tries = 1 + Math.floor(rand() * 5);
    const last = round === stopRound;
    for (let k = 1; k <= (last ? tries - 1 : tries); k++) {
      const me = CH[leader % 10];
      const team = me + pick(CH.replace(me, ''), ON_TEAM[round - 1] - 1);
      rows.push(k === tries ? team : `${team} ${pick(team, 1)}-`);
      leader++;
      if (k !== tries) continue;
      const fails = [...team].filter((c) => evil.includes(c) && rand() < 0.75).length;
      rows.push('o'.repeat(team.length - fails) + 'x'.repeat(fails));
      if (fails >= (round === 4 ? 2 : 1)) red++; else blue++;
    }
    if (red >= 3 || blue >= 3) return null;
  }
  const seat = CH[leader % 10];
  if (evil.includes(seat)) return null;
  // 派西、梅林是誰不影響前面的紀錄（任務只看紅方）：派西的題讓隊長當派西。
  const rest = [...CH].filter((c) => !evil.includes(c) && c !== seat);
  roles = evil + (percival ? seat + rest[0] : rest[0] + rest[1]);
  try { return spot(roles, rows.join(','), seat); } catch { return null; }
}

/** 換名字：字串順序、名字裡的號碼都和位置無關，位置不變。 */
export const SHUFFLE = [7, 3, 10, 5, 1, 9, 2, 8, 4, 6];
export const renameId = (id: string): string => seatId(SHUFFLE[seatOfId(id) - 1]);
export const renamed = (obs: PlayerObservation): PlayerObservation => JSON.parse(JSON.stringify(obs).replace(/"(P\d+)"/g, (_, id: string) => `"${renameId(id)}"`)) as PlayerObservation;
