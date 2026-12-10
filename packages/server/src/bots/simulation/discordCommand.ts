/**
 * 模擬瓦（2026-10-14）— Discord slash 指令：/模擬 /派 /分析 /刺 /區間 /公布 /結束（/下一步 2026-11-17 拿掉）。
 *
 * 跟 LINE 同一個引擎、同一套文字（/模擬 說明 有 Discord 版）。session key = discord:頻道:使用者。
 * 每個指令先 defer，再 editReply（allowedMentions 全關；回覆不回顯使用者打的字）。
 * 公開或只有本人看得到：SIM_DISCORD_PUBLIC_CHANNEL_IDS 空 = 到處公開（跟 /戰績 一樣），
 * 有設 = 只有那些頻道公開。代答（2026-10-22）只在回覆公開的頻道（request 的 `shared`）。
 * slash 指令不會產生使用者訊息、機器人回覆是 bot 發的，
 * 所以同步（mirrorInbound 不收 bot）和聊天匯出都碰不到 Discord 的模擬。
 * 例外（站長 2026-12-02）：同步頻道跟 LINE 鏡像群共用題目（config.ts simMirrorPair），公開的回覆送出後排進 LINE 回覆佇列（mirrorRelay.ts）。
 * 只有固定文字和錯誤代碼會進 log。
 */

import { AttachmentBuilder, ChatInputCommandInteraction, MessageFlags } from 'discord.js';
import { COMMANDS, SIM_OPTIONS } from '../discord/config';
import { DEFAULT_KNIGHT_ID } from '../../arena/knights';
import { describeError } from '../media/bytes';
import { clipWhy as whyOf, parseBranchWord, parseExerciseRef, parseInterval, parseRoleChoice, parseStageWord, playerNameToken, parseTeam, refCommand, type BranchFails, type SimCommand } from './commands';
import { SIM_CONFIG, isSimMirrorChat, simDiscordPublicChannelIds } from './config';
import { getDailyQuiz, getSimEngine } from './index';
import { resolveSimKnight } from './knightChoice';
import { renderRecordPng } from './recordImage';
import { relaySimToPeer } from './mirrorRelay';
import { askerName } from '../discord/replyRelay';

export const SIM_DISABLED_TEXT = '模擬瓦目前停用。';

/** slash 指令的選項 → 模擬指令（跟 LINE 打字的解析同一套）。 */
export function simCommandFromInteraction(interaction: Pick<ChatInputCommandInteraction, 'commandName' | 'options'>): SimCommand | null {
  const opts = interaction.options as Pick<ChatInputCommandInteraction['options'], 'getString' | 'getInteger'> & {
    getBoolean?: ChatInputCommandInteraction['options']['getBoolean'];
  };
  switch (interaction.commandName) {
    case COMMANDS.SIM: {
      // /模擬 說明:True → 指令說明（Discord 版：照 slash 的選項名寫，見 replies.ts simHelpText）。
      if (opts.getBoolean?.(SIM_OPTIONS.HELP, false)) return { kind: 'help' };
      const roleRaw = opts.getString(SIM_OPTIONS.ROLE, false);
      // 0 家寫 0（舊的 10 也照收）；內部的座位號照舊是 1..10
      const seatRaw = opts.getInteger(SIM_OPTIONS.SEAT, false);
      const seat = seatRaw === 0 ? 10 : seatRaw;
      const idRaw = opts.getString(SIM_OPTIONS.ID, false);
      // 題號（2026-11-21 起「局號 位置」也可以：K7Q2M 3-5、K7Q2M 4家、K7Q2M 刺殺、只寫 K7Q2M；舊的 K7Q2M-4 照舊）。
      if (idRaw) return refCommand(parseExerciseRef(idRaw));
      const role = roleRaw ? parseRoleChoice(roleRaw) : null;
      if (roleRaw && !role) return { kind: 'usage', command: 'start' };
      // 玩家題（2026-12-09）：玩家:HAO 要跟 角色 一起，不能再加座位（跟 LINE 的 /模擬 派西 HAO 同一套暱稱規則）。
      // 玩家局面題（站長 2026-12-10，同 LINE 的 /模擬 3-2 HAO）：局面:3-5 玩家:HAO，或局面寫在玩家前面 玩家:3-2 HAO
      // （局面的選單只有尾派 1-5～4-5，其他次數只能這樣寫）；這時角色可以不選。局面的其他選項（4局、5局、刺殺、今天、湖）不能配玩家。
      const playerRaw = opts.getString(SIM_OPTIONS.PLAYER, false);
      if (playerRaw) {
        const words = playerRaw.normalize('NFKC').trim().split(/\s+/u);
        const stageOpt = opts.getString(SIM_OPTIONS.STAGE, false);
        if (words.length > 2 || (words.length === 2 && stageOpt)) return { kind: 'usage', command: 'start' };
        const stageWord = words.length === 2 ? words[0] : stageOpt;
        const stage = stageWord ? parseStageWord(stageWord) : null;
        const player = playerNameToken(words[words.length - 1]);
        if (!player || seat || (stageWord && !stage) || (!role && !stage)) return { kind: 'usage', command: 'start' };
        return { kind: 'start', ...(role ? { role } : {}), player, ...(stage ? { stage } : {}) };
      }
      if (seat !== null && seat !== undefined && (seat < 1 || seat > 10)) return { kind: 'usage', command: 'start' };
      // 局面:2-5／3-5（2026-11-16）：從那一局第 5 次派票開始。
      const stageRaw = opts.getString(SIM_OPTIONS.STAGE, false)?.normalize('NFKC').trim();
      if (stageRaw === '刺殺' || stageRaw === '今天') {
        if (role || seat) return { kind: 'usage', command: 'start' };
        return { kind: 'start', special: stageRaw === '刺殺' ? 'assassin' : 'today' };
      }
      // 湖中題（2026-11-27）：湖、湖0～湖2（前一局 0／1／2 張失敗，2026-12-01 起，lakeQuiz.ts）。
      const lake = stageRaw ? /^湖([0-2])?$/u.exec(stageRaw) : null;
      if (lake) {
        if (role || seat) return { kind: 'usage', command: 'start' };
        return { kind: 'start', lake: { fails: lake[1] === undefined ? null : Number(lake[1]) } };
      }
      const stage = stageRaw ? /^(?:([1-4])-5|([45])局)$/.exec(stageRaw) : null;
      if (stageRaw && !stage) return { kind: 'usage', command: 'start' };
      const midRound = stage ? Number(stage[1] ?? stage[2]) : undefined;
      // 4局（2026-11-19）：第 4 局任何一次（沒指定角色時只出忠臣當隊長的）。
      const anyAttempt = !!stage && stage[2] === '4';
      return { kind: 'start', ...(role ? { role } : {}), ...(seat ? { seat } : {}), ...(midRound ? { midRound } : {}), ...(anyAttempt ? { anyAttempt } : {}) };
    }
    case COMMANDS.SIM_PROPOSE: {
      const r = parseTeam(opts.getString(SIM_OPTIONS.TEAM, true) ?? '');
      const why = whyOf(opts.getString(SIM_OPTIONS.WHY, false));
      if (!('team' in r)) return { kind: 'usage', command: 'propose', problem: r.problem };
      return why ? { kind: 'propose', team: r.team, why } : { kind: 'propose', team: r.team };
    }
    case COMMANDS.SIM_INTERVAL: {
      const content = (opts.getString(SIM_OPTIONS.CONTENT, false) ?? '').trim();
      if (!content) return { kind: 'read' };
      const r = parseInterval(content);
      return 'groups' in r ? { kind: 'interval', groups: r.groups } : { kind: 'usage', command: 'interval', problem: r.problem };
    }
    // 2026-11-17 拿掉；舊的 slash 指令在重新註冊前還可能被按到。
    case COMMANDS.SIM_NEXT:
      return { kind: 'removed', command: '下一步' };
    case COMMANDS.SIM_ANALYSIS:
      return { kind: 'analyze' };
    case COMMANDS.SIM_ASSASSINATE: {
      const raw = opts.getInteger(SIM_OPTIONS.SEAT, true);
      const target = raw === 0 ? 10 : raw;
      return target !== null && target !== undefined && target >= 1 && target <= 10
        ? { kind: 'assassinate', seat: target }
        : { kind: 'usage', command: 'assassinate' };
    }
    case COMMANDS.SIM_LAKE: {
      const raw = opts.getInteger(SIM_OPTIONS.SEAT, true);
      const target = raw === 0 ? 10 : raw;
      if (target === null || target === undefined || target < 1 || target > 10) return { kind: 'usage', command: 'lake' };
      const why = whyOf(opts.getString(SIM_OPTIONS.WHY, false));
      // 2-5＋湖（2026-12-09）：結果:全藍／1失敗／2失敗 → 那一個分支（同 LINE 的 /湖 全藍 3）。
      const resultRaw = (opts.getString(SIM_OPTIONS.RESULT, false) ?? '').normalize('NFKC').trim();
      const fails = resultRaw === '' ? null : /^[0-2]$/.test(resultRaw) ? (Number(resultRaw) as BranchFails) : parseBranchWord(resultRaw);
      if (resultRaw !== '' && fails === null) return { kind: 'usage', command: 'lake' };
      const branches = fails !== null ? { branches: [{ fails, seat: target }] } : {};
      return why ? { kind: 'lake', seat: target, why, ...branches } : { kind: 'lake', seat: target, ...branches };
    }
    case COMMANDS.SIM_REVEAL: {
      // 站長 2026-11-27：騎士:藿藿 → 看那一位 AI騎士 會派什麼（同 LINE 的 /公布 藿藿）。
      const word = (opts.getString(SIM_OPTIONS.KNIGHT, false) ?? '').trim();
      if (!word) return { kind: 'reveal' };
      const id = resolveSimKnight(word);
      if (!id) return { kind: 'usage', command: 'reveal', problem: '不認得這位 AI騎士。' };
      return id === DEFAULT_KNIGHT_ID ? { kind: 'reveal' } : { kind: 'reveal', knightId: id };
    }
    case COMMANDS.SIM_END:
      return { kind: 'end' };
    default:
      return null;
  }
}

/**
 * 這個頻道的模擬回覆要不要公開。同步頻道（跟 LINE 鏡像群共用題目，config.ts simMirrorPair）一律公開：
 * LINE 那邊本來就看得到，回覆也要貼過去（站長 2026-12-02）。
 */
export function simReplyIsPublic(channelId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const ids = simDiscordPublicChannelIds(env);
  if (ids.size === 0) return true;
  return !!channelId && (ids.has(channelId) || isSimMirrorChat({ platform: 'discord', chatId: channelId }, env));
}

/**
 * 不往外丟錯：discord.js 的錯誤物件帶著送出的內容（回覆可能回顯使用者打的字），
 * client.ts 的通用 catch 會把整個錯誤印出來，所以這裡自己接住、只記錯誤代碼。
 */
export async function handleSimCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    await runSimCommand(interaction);
  } catch (err) {
    console.error(`[sim] Discord command failed (${describeError(err)})`);
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ content: SIM_ERROR_TEXT, allowedMentions: { parse: [] } });
      }
    } catch (err2) {
      console.error(`[sim] Discord error reply failed (${describeError(err2)})`);
    }
  }
}

export const SIM_ERROR_TEXT = '模擬瓦出了點問題，請稍後再試。';

/**
 * 公開頻道裡也只回給本人的指令（2026-11-21，玩家回饋：群組裡第一個人一作答，答案就被大家看到）：
 * /派 /刺 的結果（幾好幾壞、刺誰）和 /分析（真人怎麼派）在 /公布 之前只有作答的人看得到；/公布 列出每一位的答案。
 */
export function simAnswerIsPrivate(cmd: SimCommand | null): boolean {
  if (!cmd) return false;
  return cmd.kind === 'propose' || cmd.kind === 'assassinate' || cmd.kind === 'lake' || cmd.kind === 'analyze'
    || (cmd.kind === 'usage' && (cmd.command === 'propose' || cmd.command === 'assassinate' || cmd.command === 'lake'));
}

async function runSimCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  const publicChannel = simReplyIsPublic(interaction.channelId);
  const cmd = SIM_CONFIG.commandsEnabled ? simCommandFromInteraction(interaction) : null;
  // 公開頻道（伺服器裡）的 /派 /刺 /分析：回覆只有本人看得到（ephemeral），其他人等 /公布。
  const privateAnswer = publicChannel && !!interaction.guildId && simAnswerIsPrivate(cmd);
  const ephemeral = !publicChannel || privateAnswer;
  if (ephemeral) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  else await interaction.deferReply();

  if (!SIM_CONFIG.commandsEnabled) {
    await interaction.editReply({ content: SIM_DISABLED_TEXT, allowedMentions: { parse: [] } });
    return;
  }
  if (!cmd) {
    await interaction.deleteReply();
    return;
  }
  const engine = getSimEngine();
  // explicit：看不懂的 /派、/區間 沒有題目時也給用法（slash 是明確的指令），一樣受限流管。
  // shared：回覆公開時頻道裡的人都看得到，才可以代答（2026-10-22 審查修正：只有本人看得到回覆的頻道裡，
  // 沒看過題目的人不能推進、公布或結束別人的題目，題主也看不到代答的回覆）。
  const req = {
    platform: 'discord' as const,
    chatId: interaction.channelId ?? 'dm',
    userId: interaction.user.id,
    explicit: true,
    // 私訊沒有別人看得到：不代答、也不加「頻道裡…」那一行（全域註冊的指令在私訊也能用）。
    // 公開頻道裡只回給本人的 /派 /刺 /分析 照樣是 shared（代答、/公布 列大家的答案），回覆內容照舊（privateReply）。
    shared: publicChannel && !!interaction.guildId,
    ...(privateAnswer ? { privateReply: true } : {}),
  };
  // 同一個頻道的模擬指令排隊：「算回覆 → 送出 → commit」一次一個（Edward 2026-10-14 審查修正；
  // 2026-10-22 起整個頻道一條隊，代答要動哪一題輪到它時才決定）。
  await engine.withLock(req, async () => {
    const reply = await engine.handle(cmd, req);
    if (!reply) {
      // 被限流（提醒過之後）：什麼都不留。
      await interaction.deleteReply();
      return;
    }
    // /公布（2026-11-17）：附整局牌譜圖；畫不出來就只送文字。
    let files: AttachmentBuilder[] | undefined;
    let png: Buffer | undefined;
    if (reply.image) {
      try {
        png = renderRecordPng(reply.image.game, reply.image.title, reply.image.names ? { names: reply.image.names } : {});
        files = [new AttachmentBuilder(png, { name: 'record.png', description: '完整牌譜' })];
      } catch (err) {
        console.error(`[sim] record image failed, answering with text (${describeError(err)})`);
      }
    }
    await interaction.editReply({ content: reply.text, allowedMentions: { parse: [] }, ...(files ? { files } : {}) });
    // 回覆已經送出：commit 出錯也不能把已經貼出去的答案改成錯誤訊息。
    try {
      reply.commit();
    } catch (err) {
      console.error(`[sim] Discord commit failed (${describeError(err)})`);
    }
    // 同步頻道（站長 2026-12-02「line/dc單邊觸發的時候 line + dc 同時回應」）：公開的回覆也排進 LINE 鏡像群
    // （回覆佇列，不花推播；牌譜圖走同一條圖片中繼）。只有本人看得到的 /派 /刺 /分析 不送。在 withLock 裡、每日題之前，順序才對。
    if (!ephemeral && interaction.channelId) {
      await relaySimToPeer({
        origin: 'discord',
        chatId: interaction.channelId,
        text: reply.text,
        command: interaction.toString(),
        asker: askerName(interaction),
        ...(png ? { png } : {}),
      });
    }
    // 每日思考題（站長 2026-12-01「不可能 因為有人開題你才會出題」）：/公布、/結束 把題目關掉之後，這個頻道的每日題還沒出
    // 就馬上貼（不等下一分鐘）；還有別的題目開著就照舊等。還在同一個 withLock 裡。
    if (reply.closes && interaction.channelId) {
      await getDailyQuiz().discordAfterClose(interaction.channelId, async (text) => {
        try {
          await interaction.followUp({ content: text, allowedMentions: { parse: [] } });
          return true;
        } catch (err) {
          console.warn(`[sim] daily quiz follow-up failed (${describeError(err)})`);
          return false;
        }
      });
    }
  });
}

/** answerSimFeedbackMessage 用到的 discord.js Message 欄位（測試可以給假的）。 */
export interface SimFeedbackMessageLike {
  author: { bot: boolean; id: string };
  webhookId?: string | null;
  channelId: string;
  guildId?: string | null;
  content?: string | null;
  reply(options: { content: string; allowedMentions: { parse: []; repliedUser: boolean } }): Promise<unknown>;
}

/**
 * 頻道裡打的一般訊息（不是 slash）：剛 /公布 的題目的回饋（simulation/feedback.ts，站長 2026-11-26）就記下來，
 * 同一個人同一題第一次回「收到，已記下這題的回饋」。只看回覆公開的伺服器頻道（私訊、只有本人看得到回覆的頻道不看）；
 * bot、webhook 不算。回 true = 回了。從不丟錯；log 只有錯誤代碼。
 */
export async function answerSimFeedbackMessage(message: SimFeedbackMessageLike): Promise<boolean> {
  try {
    if (!SIM_CONFIG.commandsEnabled || message.author.bot || message.webhookId || !message.guildId) return false;
    if (!simReplyIsPublic(message.channelId)) return false;
    const text = (message.content ?? '').trim();
    if (!text) return false;
    const reply = getSimEngine().feedbackFor(text, { platform: 'discord', chatId: message.channelId, userId: message.author.id, shared: true });
    if (!reply) return false;
    await message.reply({ content: reply.text, allowedMentions: { parse: [], repliedUser: false } });
    reply.commit();
    return true;
  } catch (err) {
    console.error(`[sim] Discord feedback reply failed (${describeError(err)})`);
    return false;
  }
}
