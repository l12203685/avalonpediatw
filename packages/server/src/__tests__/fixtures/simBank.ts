/** 正式題庫的測試共用的東西（SimBank、SimBankReplies、SimBankHiddenRoles 三個測試檔）。 */
import * as fs from 'fs';
import * as path from 'path';
import { buildSimBank } from '../../bots/simulation/bank';
import type { SimBankFile } from '../../bots/simulation/bankCodec';

export const SIM_BANK_PATH = path.resolve(__dirname, '..', '..', '..', 'sim_bank.json');

/** 回覆裡允許出現的字元。 */
export const SIM_REPLY_ALLOWED = /^[\p{Script=Han}0-9A-Za-z :\u3000\n①②③④—・｜、，。：；（）()「」【】＋＞＝→✓✗…*%/／\-+.<>=`?]+$/u;

export const committedSimBank = (): ReturnType<typeof buildSimBank> =>
  buildSimBank(JSON.parse(fs.readFileSync(SIM_BANK_PATH, 'utf8')) as SimBankFile);
