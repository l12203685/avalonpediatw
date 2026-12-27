/** 正式題庫每一題、每一家都真的作答一遍，看回覆的長度和字元。最久的一個，自己一個檔，才能跟別的測試同時跑（其他檢查在 SimBank.test.ts）。 */
import { describe, expect, it } from 'vitest';
import { SIM_REPLY_MAX_CHARS } from '../bots/simulation/config';
import { NOTATION_ARTICLE_URL } from '../bots/simulation/replies';
import { exerciseIdOf, firstDecision } from '../bots/simulation/scenario';
import { teamDigits } from '../bots/simulation/seats';
import { SimEngine } from '../bots/simulation/session';
import { committedSimBank, SIM_REPLY_ALLOWED as ALLOWED } from './fixtures/simBank';

describe('committed sim_bank.json (property test over the real bank)', () => {
  const bank = committedSimBank();

  it('every reply of every exercise (each seat of each game, its decision) fits 1800 characters and uses only expected characters', async () => {
    let now = 1_000_000;
    const engine = new SimEngine({ bank: async () => bank, now: () => now, rateLimit: { windowMs: 1, max: 1_000_000 } });
    let replies = 0;
    let longest = 0;
    let starts = 0;
    for (let gi = 0; gi < bank.games.length; gi++) {
      const g = bank.games[gi];
      for (let seat = 1; seat <= 10; seat++) {
        // 每一局每一家都跑 LINE；Discord（多了 code block）每 4 局跑一次。
        for (const platform of gi % 4 === 0 ? (['line', 'discord'] as const) : (['line'] as const)) {
          // A group (shared): the longest form, with the 「別人也能幫忙答」 line at the end of the start and /派 replies.
          // privateReply（2026-11-21）：/派 /分析 照舊回完整結果（Discord 公開頻道只給本人看），/公布 多列大家的答案。
          const req = { platform, chatId: 'C', userId: `U${seat}`, shared: true, privateReply: true };
          const run = async (cmd: string): Promise<string | null> => {
            // 回傳回覆的種類（不是文字）。
            now += 1000;
            const r = await engine.handleText(cmd, req);
            if (!r) return null;
            r.commit();
            replies++;
            longest = Math.max(longest, r.text.length);
            expect(r.text.length).toBeLessThanOrEqual(SIM_REPLY_MAX_CHARS);
            // /派 is the two-line result since 2026-11-16 (the full reading is /分析); 2-5＋湖 (2026-12-09) appends the lake-branch prompt.
            if (r.kind === 'propose') expect(r.text).toMatch(/^(（代答：[^\n]*\n)?【[^】]+】你派 \d+：\d 好 \d 壞\n(（只有你看得到；\/公布 時會列出大家的答案）\n)?\/分析 看完整解讀｜\/區間 AI騎士 怎麼讀｜\/公布(\n湖還沒答：[^\n]*)?$/u);
            // 2026-12-08（#407）：Discord 的開題訊息最後一行是記號文章的連結（網址裡有 #、&），整行拿掉再檢查其他字元。
            const body = r.text.replace(`\n記號怎麼讀：<${NOTATION_ARTICLE_URL}>`, '');
            if (platform === 'line') expect(body).toBe(r.text);
            if (!ALLOWED.test(body)) {
              const bad = [...body].filter((ch) => !ALLOWED.test(ch)).map((ch) => `U+${ch.codePointAt(0)?.toString(16)}`);
              throw new Error(`unexpected character ${bad.join(',')} in a reply for ${g.id}-${seat}`);
            }
            return r.kind;
          };
          if ((await run(`/模擬 題 ${exerciseIdOf(g.id, seat)}`)) !== 'start') continue;
          starts++;
          // 一題一個決定點（/下一步 2026-11-17 拿掉）；百科AI 怎麼讀（/區間）比較慢，每 25 局跑一次。
          const d = firstDecision(g, seat);
          if (d !== null && d !== undefined) {
            await run(`/派 ${teamDigits(g.proposals[d].teamSeats)}`);
            await run('/分析');
            await run('/區間 789=2 460=1');
            if (gi % 25 === 0 && platform === 'line') await run('/區間');
          }
          await run('/公布');
        }
      }
    }
    expect(starts).toBeGreaterThan(15_000);
    expect(replies).toBeGreaterThan(70_000);
    expect(longest).toBeLessThanOrEqual(SIM_REPLY_MAX_CHARS);
  }, 900_000);
});
