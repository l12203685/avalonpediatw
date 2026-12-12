/**
 * 模擬瓦（2026-10-14）— 設定與固定文字。
 *
 * Edward 2026-10-14：「Line bot/dc bot 有辦法支援模擬瓦嗎? 不是練習局
 * 模擬瓦比較像是練習邏輯思考跟派隊資訊的釋放與解讀」。見 docs/SIMULATION.md。
 *
 * 這裡沒有秘密：開關（模組載入時讀一次，測試直接改欄位）、數字上限，以及兩個
 * 「哪裡可以玩」的 id 清單（每次呼叫時讀環境變數，測試可以直接設）。
 */

const OFF = ['false', '0', 'no', 'off'];

export const SIM_CONFIG = {
  /**
   * 模擬指令總開關（LINE 與 Discord 都是）。預設開；
   * SIM_COMMANDS_ENABLED=false / 0 / no / off 關掉（指令變成一般聊天，不回）。
   */
  commandsEnabled: !OFF.includes((process.env.SIM_COMMANDS_ENABLED || '').trim().toLowerCase()),
};

/**
 * 一則回覆的上限，跟戰績的 STATS_REPLY_MAX_CHARS 一樣（Discord 2000、LINE 5000 都放得下）。
 * 不 import 戰績模組：chatExport/rows.ts 會 import 這裡的指令判斷，不能連帶載入快取讀取。
 */
export const SIM_REPLY_MAX_CHARS = 1800;
/**
 * /派 的回覆超過這個長度就從次要的段落開始省略（Edward 2026-10-14 審查修正：手機上一則讀得完）。
 * 先省 ② 的分布、湖讀法、全好讀法的種數，再省兩兩合讀與對照；每一段的第一行（白話結論）、
 * ④ 的主線和 ③ 的區間、派票解讀留著。術語的解釋是拼回覆時才放進留下來的段落（replies.ts gloss()），
 * 所以省略段落不會把解釋一起省掉。
 */
export const SIM_PROPOSE_SOFT_MAX_CHARS = 900;

/**
 * 閒置多久自動結束（分鐘）。Edward 2026-11-19「有人反應模擬瓦的等待時間太短了 先改成除非有人 /公布 否則不會結束」：
 * 預設不會因為閒置結束（0 = 不限）；SIM_SESSION_TTL_MINUTES 設 1–10080 才會閒置結束。
 * 2026-12-10 起大家都看得到的聊天室另外有自動公布（SIM_AUTO_REVEAL_MINUTES，見下面）：那是公布，不是靜靜結束。
 */
export const SIM_SESSION_TTL_MINUTES_DEFAULT = 0;
/** 不論有沒有在動，一題最長多久：2026-11-19 起不限（只有 /公布、/結束、開新題、名額上限會結束；2026-11-25 起重啟也不會，見 persist.ts）。 */
export const SIM_SESSION_HARD_CAP_MS = Number.POSITIVE_INFINITY;
/** 最多同時開著幾題（超過就結束最久沒動的）；存檔也是這個上限。 */
export const SIM_MAX_SESSIONS = 500;
/** 同一個聊天室（群組／頻道）最多幾題。 */
export const SIM_MAX_SESSIONS_PER_CHAT = 30;
/**
 * 同一個人跨聊天室最多同時幾題（Edward 2026-10-14 審查修正：一個 Discord 帳號在很多頻道開題，
 * 不能把全站 500 題的名額擠光）。
 */
export const SIM_MAX_SESSIONS_PER_USER = 2;
/**
 * 選題不重複（站長決定 #407「模擬瓦選題太常重複」，建議 (b)）：最近 14 天出過的局（不分聊天室）不再出；
 * 同一個聊天室 30 天內出過的題（同一局的同一個位置）也不再出。指定題號／局號的不受影響；
 * 篩完沒有題目時照順序放寬（先只擋同聊天室 30 天的題，再不行就照舊從全部出），不會因為這條開不了題。
 */
export const SIM_RECENT_GAME_MS = 14 * 24 * 60 * 60 * 1000;
export const SIM_RECENT_CHAT_SPOT_MS = 30 * 24 * 60 * 60 * 1000;
/** 「出過哪些題」最多記幾筆（存檔也是；一筆約 60 位元組）。超過就丟最舊的。 */
export const SIM_SERVED_MAX = 2000;
/** 同一題的指令排隊：前一個指令（算回覆＋送出）最久等這麼久，之後照樣處理。 */
export const SIM_LOCK_WAIT_MS = 15_000;
/**
 * 進行中的題目存檔（2026-11-25，persist.ts）：有變動時最多每 25 秒寫一次（變動後先等 2 秒，把同一個指令的幾個
 * 變動併成一次）；關機（SIGTERM）時把還沒寫的寫完。
 */
export const SIM_PERSIST_DEBOUNCE_MS = 25_000;
export const SIM_PERSIST_FIRST_DELAY_MS = 2_000;
/** 存檔最大多少位元組（GitHub Contents API 讀檔上限 1 MB）；超過就先不存最久沒動的題目。 */
export const SIM_PERSIST_MAX_BYTES = 600_000;
/** 重啟後題目還在讀回來時，一個指令最久等多久；還沒好就回「請過幾秒再打一次」。 */
export const SIM_RESTORE_WAIT_MS = 4_000;
/** 每人 10 分鐘最多 30 個模擬指令；超過只提醒一次，之後不回。 */
export const SIM_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const SIM_RATE_LIMIT_MAX = 30;
/** 某角色＋座位的題目少於這個數就說題目不夠，列出這個角色有題目的座位。 */
export const SIM_THIN_POOL_MIN = 20;
/** 「同位置真人」少於這個數就註明樣本少。 */
export const SIM_HUMAN_SMALL_SAMPLE = 30;

export function simSessionTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number.parseInt((env.SIM_SESSION_TTL_MINUTES || '').trim(), 10);
  const minutes = Number.isFinite(raw) && raw >= 1 && raw <= 10080 ? raw : SIM_SESSION_TTL_MINUTES_DEFAULT;
  return minutes > 0 ? minutes * 60 * 1000 : Number.POSITIVE_INFINITY;
}

/**
 * 自動公布（Edward 2026-12-10：「設定個模擬瓦公布期限好了 超過20分鐘沒人作答就自動公布」，取代 11-19「除非有人 /公布
 * 否則不會結束」）：大家都看得到的聊天室（LINE 群組、回覆公開的 Discord 頻道）裡，一題最後一次有人作答（/派 /刺 /湖 /區間；
 * 沒人答就從開題算）之後超過這麼多分鐘，就自動公布（autoReveal.ts）。1 對 1、只有本人看得到回覆的地方不自動公布。
 * SIM_AUTO_REVEAL_MINUTES 怎麼讀（2026-12-10 審查修正：看不懂就關掉，不會退回預設繼續公布）：
 *   - 沒設、空的 → 預設 20 分鐘；
 *   - 只有數字的整數 1–1440（例如 `30`）→ 那個分鐘數；前面不能有 0（`020`、`05` 算看不懂 → 關掉，故意的：看不懂就關）；
 *   - 其他任何值（`0`、`off`、`false`、`no`、`none`、`disabled`、`-1`、`2h`、`1.5`、`1441`、打錯的字）→ 0 = 關掉。
 */
export const SIM_AUTO_REVEAL_MINUTES_DEFAULT = 20;

export function simAutoRevealMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const text = (env.SIM_AUTO_REVEAL_MINUTES ?? '').trim();
  if (text === '') return SIM_AUTO_REVEAL_MINUTES_DEFAULT;
  if (!/^[1-9][0-9]{0,3}$/.test(text)) return 0;
  const minutes = Number(text);
  return minutes <= 1440 ? minutes : 0;
}

function idList(raw: string | undefined): Set<string> {
  return new Set((raw || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean));
}

/**
 * Discord 公開回覆的頻道（SIM_DISCORD_PUBLIC_CHANNEL_IDS，逗號分隔）。
 * 空 = 到處都公開（跟 /戰績 一樣）；有設 = 只有這些頻道公開，其他地方只有本人看得到。
 */
export function simDiscordPublicChannelIds(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return idList(env.SIM_DISCORD_PUBLIC_CHANNEL_IDS);
}

/**
 * 鏡像群以外，也可以玩模擬的 LINE 群（SIM_LINE_GROUP_IDS，逗號分隔；預設沒有）。
 * 在那裡回覆只用自己的 reply_token，不會順便送同步佇列。
 */
export function simLineGroupIds(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return idList(env.SIM_LINE_GROUP_IDS);
}

/**
 * LINE 鏡像群裡、已經開著一題的人打的後續指令（/派 /區間 /公布 /結束）要不要同步到
 * Discord／大廳（SIM_MIRROR_FOLLOWUPS）。預設不同步：機器人的回答本來就不同步，只剩一串
 * 沒有上下文的指令行在 Discord 洗版（一題 5–10 個指令）。開題的 /模擬 照 /戰績 同步一行。
 * 設 true 就跟一般文字一樣全部同步（docs/SIMULATION.md D2）。
 */
export function simMirrorFollowUps(env: NodeJS.ProcessEnv = process.env): boolean {
  return ['true', '1', 'yes', 'on'].includes((env.SIM_MIRROR_FOLLOWUPS || '').trim().toLowerCase());
}

export type SimBeliefModelId = 'logic' | 'belief';

/**
 * SIM_BELIEF_MODEL=logic|belief。v1 只有 logic（純邏輯）；belief（派票加權，
 * task Z）還沒做，設了也先用 logic，狀態頁會照實寫。
 */
export function simBeliefModelId(env: NodeJS.ProcessEnv = process.env): SimBeliefModelId {
  return (env.SIM_BELIEF_MODEL || '').trim().toLowerCase() === 'belief' ? 'belief' : 'logic';
}

/**
 * LINE 鏡像群 ↔ Discord 同步頻道是同一個模擬瓦的聊天室（站長 2026-12-02：「還有 AI出題的時候 DC那邊看不到
 * 應該指令要雙向觸發 (line/dc單邊觸發的時候 line + dc 同時回應)」）：
 *   - 兩邊共用題目（開題、作答、/公布 都算同一題；玩家照舊各平台各自算，題目的 key 見 session.ts sessionKeyFor）；
 *   - 一邊的指令回覆也貼到另一邊（mirrorRelay.ts）。
 * 要 LOBBY_MIRROR_LINE_GROUP_ID、LOBBY_MIRROR_DISCORD_CHANNEL_ID 都有設，而且 MIRROR_BOT_REPLIES 沒關（`false`）；
 * 其他 LINE 群、Discord 頻道照舊各自一間。
 */
export interface SimMirrorPair {
  lineGroupId: string;
  discordChannelId: string;
}

export function simMirrorPair(env: NodeJS.ProcessEnv = process.env): SimMirrorPair | null {
  const lineGroupId = (env.LOBBY_MIRROR_LINE_GROUP_ID || '').trim();
  const discordChannelId = (env.LOBBY_MIRROR_DISCORD_CHANNEL_ID || '').trim();
  if (!lineGroupId || !discordChannelId) return null;
  if ((env.MIRROR_BOT_REPLIES ?? '').trim().toLowerCase() === 'false') return null;
  return { lineGroupId, discordChannelId };
}

type SimChat = { platform: 'line' | 'discord'; chatId: string };

/** 這個聊天室是不是鏡像的那一對（LINE 鏡像群或 Discord 同步頻道）。 */
export function isSimMirrorChat(chat: SimChat, env: NodeJS.ProcessEnv = process.env): boolean {
  const pair = simMirrorPair(env);
  if (!pair) return false;
  return chat.platform === 'line' ? chat.chatId === pair.lineGroupId : chat.chatId === pair.discordChannelId;
}

/**
 * 題目、排隊、每日題算在哪一間：鏡像的那一對都算 LINE 鏡像群那一間（重啟前存的 LINE 鏡像群題目 key 不變）；其他照舊。
 */
export function simRoomOf(chat: SimChat, env: NodeJS.ProcessEnv = process.env): SimChat {
  const pair = simMirrorPair(env);
  if (pair && chat.platform === 'discord' && chat.chatId === pair.discordChannelId) return { platform: 'line', chatId: pair.lineGroupId };
  return { platform: chat.platform, chatId: chat.chatId };
}

/**
 * 這個 Discord 頻道的模擬回覆要不要公開。同步頻道（跟 LINE 鏡像群共用題目，simMirrorPair）一律公開：
 * LINE 那邊本來就看得到，回覆也要貼過去（站長 2026-12-02）。discordCommand.ts 照舊從那裡 export。
 */
export function simReplyIsPublic(channelId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  // 沒有頻道 id（空字串、null）一律不算公開（2026-12-10 外部審查修正：之前名單是空的時候這裡回 true）。
  if (!channelId) return false;
  const ids = simDiscordPublicChannelIds(env);
  if (ids.size === 0) return true;
  return ids.has(channelId) || isSimMirrorChat({ platform: 'discord', chatId: channelId }, env);
}

/**
 * 這個聊天室現在可不可以自動公布（autoReveal.ts）。兩條路送出去之前都先問這裡——Discord 的計時器（DiscordAutoReveal）、
 * LINE 群組訊息帶出來的公布（textCommands.ts simAutoRevealDue／answerSimAutoReveal）——所以之後要改成「只有列出來的群組／
 * 頻道才自動公布」（逐群 opt-in 名單），只要改這一個函式（加一個環境變數名單、在這裡比對）。
 * 現在（站長 2026-12-10：預設開）：
 *   - LINE：只有現在還在名單上的群組（鏡像群 LOBBY_MIRROR_LINE_GROUP_ID、SIM_LINE_GROUP_IDS）；從名單拿掉的群組，
 *     之前開的題目也不再自動公布；
 *   - Discord：這裡不擋，回覆公不公開、是不是每日題的頻道由計時器照現在的設定再看一次（simReplyIsPublic）。
 */
export function simAutoRevealChatAllowed(chat: SimChat, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!chat.chatId) return false;
  if (chat.platform === 'discord') return true;
  const mirrorGroup = (env.LOBBY_MIRROR_LINE_GROUP_ID || '').trim();
  return chat.chatId === mirrorGroup || simLineGroupIds(env).has(chat.chatId);
}

/** 鏡像那一對的另一邊；不是鏡像的聊天室 → null。 */
export function simMirrorPeer(chat: SimChat, env: NodeJS.ProcessEnv = process.env): SimChat | null {
  const pair = simMirrorPair(env);
  if (!pair) return null;
  if (chat.platform === 'line' && chat.chatId === pair.lineGroupId) return { platform: 'discord', chatId: pair.discordChannelId };
  if (chat.platform === 'discord' && chat.chatId === pair.discordChannelId) return { platform: 'line', chatId: pair.lineGroupId };
  return null;
}
