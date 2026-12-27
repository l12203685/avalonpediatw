/** 公布前的回覆不能透露作答的人看不到的角色。要跑很久，自己一個檔，才能跟別的測試同時跑（其他檢查在 SimBank.test.ts）。 */
import { describe, expect, it } from 'vitest';
import { exerciseIdOf, firstDecision, sightFor, sightSeats } from '../bots/simulation/scenario';
import { teamDigits } from '../bots/simulation/seats';
import { SimEngine } from '../bots/simulation/session';
import { committedSimBank } from './fixtures/simBank';

describe('committed sim_bank.json (property test over the real bank)', () => {
  const bank = committedSimBank();

  it('no reply before /公布 depends on a role the viewer cannot see: shuffling those roles changes nothing, byte for byte (non-interference, every 5th game)', async () => {
    // 2026-10-22 review fix (the ② count used to drop every proposal of this game in the viewer's bucket,
    // other seats' included, so it told how many of this round's leaders share your role).
    // The variant keeps the record, the viewer's own role and what the viewer sees: within each class
    // (red or good) × (in the viewer's sight or not), the other seats' roles are rotated by one.
    const games2 = [...bank.games];
    const bank2 = { ...bank, games: games2 };
    let now = 1_000_000;
    const real = new SimEngine({ bank: async () => bank, now: () => now, rateLimit: { windowMs: 1, max: 1_000_000 } });
    const shuffled = new SimEngine({ bank: async () => bank2, now: () => now, rateLimit: { windowMs: 1, max: 1_000_000 } });
    const isRedRole = (r: string): boolean => ['assassin', 'morgana', 'mordred', 'oberon'].includes(r);
    let compared = 0;
    let variants = 0;
    for (let gi = 0; gi < bank.games.length; gi += 5) {
      const g = bank.games[gi];
      for (let seat = 1; seat <= 10; seat++) {
        const seen = new Set(sightSeats(sightFor(g, seat)));
        const classes = new Map<string, number[]>();
        for (let s = 1; s <= 10; s++) {
          if (s === seat) continue;
          const k = `${isRedRole(g.seatRoles[s - 1])}|${seen.has(s)}`;
          classes.set(k, [...(classes.get(k) ?? []), s]);
        }
        const roles = [...g.seatRoles];
        for (const seats of classes.values()) seats.forEach((s, i) => { roles[s - 1] = g.seatRoles[seats[(i + 1) % seats.length] - 1]; });
        if (roles.every((r, i) => r === g.seatRoles[i])) continue;
        const variant = { ...g, seatRoles: roles };
        expect(sightFor(variant, seat)).toEqual(sightFor(g, seat));
        variants++;
        games2[gi] = variant;
        const req = { platform: 'line' as const, chatId: 'NI', userId: 'U', shared: true };
        const both = async (cmd: string): Promise<string | undefined> => {
          now += 1000;
          const a = await real.handleText(cmd, req);
          const b = await shuffled.handleText(cmd, req);
          a?.commit();
          b?.commit();
          if (a?.text !== b?.text) throw new Error(`${g.id}-${seat} ${cmd}: a reply depends on a hidden role`);
          compared++;
          return a?.kind;
        };
        if ((await both(`/模擬 題 ${exerciseIdOf(g.id, seat)}`)) === 'start') {
          const d = firstDecision(g, seat);
          if (d !== null && d !== undefined) {
            // /派 itself tells 幾好幾壞 (Edward 2026-11-16) — that is red/good, which this shuffle keeps; /分析 must
            // still not depend on which hidden role sits where. 百科AI 怎麼讀（/區間）也不能（每 10 局查一次，比較慢）。
            await both(`/派 ${teamDigits(g.proposals[d].teamSeats)}`);
            await both('/分析');
            await both('/區間 789=2 460=1');
            if (gi % 10 === 0) await both('/區間');
          }
          await both('/結束');
        }
        games2[gi] = g;
      }
    }
    expect(variants).toBeGreaterThan(2_000);
    expect(compared).toBeGreaterThan(15_000);
  }, 900_000);
});
