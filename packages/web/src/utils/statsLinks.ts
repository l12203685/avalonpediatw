/**
 * Stats pages anyone can open without logging in (2026-10-13 players' report:
 * some thought the stats needed a login, one could not reach the leaderboard).
 *
 *  - PUBLIC_STATS_STATES: the gameStates App renders even when there is no
 *    session (guest mint / socket failed) and while the session is starting.
 *  - Deep links (the SPA has no router; the bots link these):
 *      #stats  (#analytics, #leaderboard, #rank) → 戰績統計
 *      #player=<名字>                             → 數據分析 → 玩家雷達, that player
 *      #stats?f=1.<base64url>                     → 數據分析，套用分享的篩選 (stats/statsFilter.ts；
 *        hash 留在網址列，跟著篩選更新)；#stats?preset=online 等短碼 = 預設集 (機器人用)；&c=80-20-55-38 = 分組的切點
 *        (stats/cohortCuts.ts)
 *      #analysis (#數據分析)                          → 數據分析
 *      #streams (#直播回放)                           → 直播回放
 *      #help (#說明)                                 → 使用說明
 *      #study=<loopId> (例 #study=l141)            → 數據分析 + 那項特徵研究的完整研究
 *        (2026-10-14 Edward：「查看完整研究」大多點不開。這個 hash 在研究打開時留在網址列，
 *        可以複製分享；關閉時由 FeatureStudyReport 清掉，App 不會像 #stats 那樣先清掉它)
 *      #records                                     → 牌譜紀錄頁籤
 *      #records=<Discord 貼文 id>                    → 牌譜紀錄，打開那一局（同 #study：打開時留在網址列、
 *        關閉時由 RecordsPage 清掉）
 *      #id-claim (#claim)                           → ID 認領（Edward 2026-11-03；不用登入。2026-12-02 起是牌譜紀錄的分頁）
 *      #draw (#牌譜轉圖)                              → 牌譜轉圖：貼上文字牌譜畫成牌譜圖（牌譜紀錄的分頁；不用登入）
 *      #draw=<編碼>                                  → 同上，帶著那一局（RecordDrawPage 讀完把網址換成 #draw。見 utils/recordInput.ts）
 *      #practice                                    → 與機器人練習（自己 + 9 個機器人；不用登入，背景自動拿訪客身分）
 *      #my-practice (#我的練習局)                     → 與機器人練習的「我的練習局」：自己打過的練習局（站長 2026-11-30）
 *      #my-practice=<局號>.<讀取碼>                   → 打開那一局（局後回顧給的連結；見 utils/practiceLinks.ts）
 *      #duo (#雙人瓦)                                → 與機器人練習的「雙人瓦」分頁：兩位玩家各帶自己的 4 位 AI騎士（站長 2026-12-03）
 *      #duo=<邀請碼>                                 → 用邀請碼加入那一組（房主複製給對方的連結）
 *      #ai-games                                    → 百科AI 對局（Edward 2026-11-05；不用登入）
 *      #ai-games=<DC 討論串 id>                      → 百科AI 對局，打開那一局（同 #records=：打開時留在網址列）
 *      #ai-history (#ai-progress)                    → 百科AI 優化歷程（站長 2026-11-20；不用登入。見 utils/aiHistory.ts）
 *      #seat-filler (#fill、#補位)                   → 百科AI 對局頁（最上面是「叫百科AI 補位」表單；站長 2026-11-19，不用登入）
 *      #reports (#feedback、#fixes、#回報)            → 回報與修正（站長 2026-11-19：回報的處理狀態公開在網站上；不用登入）
 *      #crosstab (#1-1、#派法交叉表)                  → 數據分析 › 派隊與投票 › 1-1 派法交叉表（2026-12-02 從百科主控台搬來）
 *      #console (#主控台)                            → 百科主控台搬到 GitHub 的說明＋連結（站長 2026-12-02；見 pages/ConsoleMovedPage.tsx）
 *      #collab (#ai-collab、#external-ai)            → 用你的 AI 一起改百科（站長 2026-11-26；不用登入。見 pages/CollabPage.tsx）
 *      #arena (#ai-arena、#bots、#擂台)               → AI 擂台：自建機器人與排行榜（站長 2026-11-26；不用登入。見 pages/ArenaPage.tsx）
 *      #ai-knights (#knights、#AI騎士團)              → AI騎士團（站長 2026-11-26：AI騎士 相關的都在一頁，開「對局」分頁；
 *                                                    上面 #ai-games／#ai-history／#arena／#collab／#practice 是它的各分頁）
 *      #my-knight (#我的騎士)                        → AI騎士團「我的騎士」分頁（代理騎士還在做）
 *      #home (#start、#首頁)                         → 首頁（站長 2026-12-02：一起玩阿瓦隆、一起做AI研究兩塊。見 pages/StartPage.tsx）
 *      #play (#來玩)                                 → 首頁，捲到「一起玩阿瓦隆」：群組、開局（含 AI騎士補位、新手先讀）、每日一題
 *      #join (#contribute、#一起做)                   → 首頁，捲到「一起做AI研究」：我的騎士、三步驟＋貼給 AI 的那段話｜可以幫什麼忙、跟AI練習｜AI騎士團｜AI 擂台、任務｜近況
 *      #wiki                                        → 百科攻略（Edward 2026-11-11：文章要發到 Threads）
 *      #wiki=<文章 id> (#wiki/<id>)                   → 百科攻略，打開那篇文章（同 #records=：打開時留在網址列、
 *        換文章時跟著換、關閉時由 WikiContent 清掉；不認得的 id 只開百科攻略。見 utils/wikiHash.ts）
 *      #concepts (#concepts=<卡片 id>)               → 百科攻略的觀念卡檢視，捲到那一張（2026-11-18，站長：百科觀念卡公開；
 *        留在網址列，換回心智圖／列表時由 WikiContent 清掉。見 utils/concepts.ts）
 */
import type { GameState } from '../store/gameStore';
import { parseStatsQuery } from '../stats/statsFilter';
import { parseRecordsHash } from './records';
import { parseDrawHash } from './recordInput';
import { parseAiGamesHash } from './aiGames';
import { isAiHistoryHash } from './aiHistory';
import { parseWikiHash } from './wikiHash';
import { parseConceptsHash } from './concepts';
import { isReportsHash } from './reports';
import { parsePracticeHistoryHash } from './practiceLinks';

export const PUBLIC_STATS_STATES: ReadonlySet<GameState> = new Set<GameState>([
  'analytics', 'analysis', 'leaderboard', 'wiki', 'help',
  // 'home' = 進站（沒有首頁了，直接開數據排行／百科攻略；Edward 2026-10-30）
  'home',
  // 直播回放（導覽列的 YouTube；Edward 2026-10-30：直播回放跟 YT 放在一起）
  'streams',
  // 牌譜紀錄（Discord 論壇 #牌譜紀錄與覆盤 的牌譜；Edward 2026-10-30）
  'records',
  // ID 認領（玩家說「這幾個 ID 是我」，送到 DC 論壇等站長核准；Edward 2026-11-03：不要登入頁）
  'idClaim',
  // 牌譜轉圖（2026-12-24 觀眾回饋：貼上牌譜、畫成網站的牌譜圖）
  'recordDraw',
  // 與機器人練習的設定頁（站長 2026-11-03：「我希望自己跟 9 個機器人玩」）。頁面先顯示，訪客身分／伺服器喚醒在頁內等。
  'practice',
  // 百科AI 對局（遊玩頁上百科AI 打的每一局＋每個決定的理由，可以按「這步怪怪的」；Edward 2026-11-05）
  'aiGames',
  // 回報與修正（問題回報＋處理狀態、怎麼修的；站長 2026-11-19：「bug 修正可以直接呈現在百科網站上嗎? (留言功能)」）
  'reports',
  // 百科AI 優化歷程（站長 2026-11-20：彙整公布優化的進程歷史）
  'aiHistory',
  // 用你的 AI 一起改百科（站長 2026-11-26：所有人都可以開自己的 AI 下 prompt 協作）
  'collab',
  // AI 擂台（站長 2026-11-26：自建 AI 對戰）
  'arena',
  // 我的騎士（AI騎士團的分頁；站長 2026-11-26：代理騎士還在做）
  'myKnight',
  // 站長私人重玩測驗（統一 AI騎士 C；頁內由後端嚴格驗證站長身分）
  'replayQuiz',
  // 百科主控台（站長 2026-12-02：把主控台 artifact 放到網站上、公開、不用登入）
  'siteConsole',
  // 首頁、來玩、一起做（站長 2026-12-02：引導大家 1 加入群組來玩 2 用 AI 協助這個系統發展）
  'start', 'play', 'contribute',
]);

export type StatsLink =
  | { kind: 'stats'; filter?: string; preset?: string; cuts?: string }
  | { kind: 'player'; name: string }
  | { kind: 'study'; loopId: string }
  | { kind: 'records'; id: string | null }
  | { kind: 'claim' }
  | { kind: 'analysis' }
  | { kind: 'streams' }
  | { kind: 'help' }
  | { kind: 'recordDraw' }
  | { kind: 'practice'; log?: true | { id: string; key: string }; duo?: true | string }
  | { kind: 'reports' }
  | { kind: 'aiGames'; id: string | null }
  | { kind: 'aiHistory' }
  | { kind: 'collab' }
  | { kind: 'arena' }
  | { kind: 'myKnight' }
  | { kind: 'replayQuiz' }
  | { kind: 'siteConsole' }
  | { kind: 'crosstab' }
  | { kind: 'start' }
  | { kind: 'play' }
  | { kind: 'contribute' }
  | { kind: 'wiki'; id: string | null }
  | { kind: 'concepts'; id: string | null };

const STATS_HASHES = new Set(['stats', 'analytics', 'leaderboard', 'rank']);

/** 特徵研究的 id：'l141' / 'L141' / '141' → 'L141'；不是研究 id 時 null。 */
export function normalizeStudyId(raw: string | null | undefined): string | null {
  const m = /^l?(\d{1,4})$/i.exec((raw ?? '').trim());
  return m ? `L${m[1]}` : null;
}

/** 完整研究的 hash (#study=l141)。 */
export function studyHash(loopId: string): string {
  return `#study=${(normalizeStudyId(loopId) ?? loopId).toLowerCase()}`;
}

/** #study=l141 → 'L141'；其他 hash → null。 */
export function parseStudyHash(hash: string | null | undefined): string | null {
  const m = /^study[=/](.+)$/i.exec((hash ?? '').replace(/^#/, '').trim());
  return m ? normalizeStudyId(m[1]) : null;
}

/** Parse a location.hash; null when it is not one of the public-page links above. */
export function parseStatsHash(hash: string | null | undefined): StatsLink | null {
  const raw = (hash ?? '').replace(/^#/, '').trim();
  if (!raw) return null;
  const study = parseStudyHash(raw);
  if (study) return { kind: 'study', loopId: study };
  const records = parseRecordsHash(raw);
  if (records) return { kind: 'records', id: records.id };
  if (/^(id-?)?claim$/i.test(raw)) return { kind: 'claim' };
  if (parseDrawHash(raw)) return { kind: 'recordDraw' };
  if (/^(?:analysis|%E6%95%B8%E6%93%9A%E5%88%86%E6%9E%90|數據分析)$/i.test(raw)) return { kind: 'analysis' };
  if (/^(?:streams?|%E7%9B%B4%E6%92%AD%E5%9B%9E%E6%94%BE|直播回放)$/i.test(raw)) return { kind: 'streams' };
  if (/^(?:help|%E8%AA%AA%E6%98%8E|說明)$/i.test(raw)) return { kind: 'help' };
  if (/^practice$/i.test(raw)) return { kind: 'practice' };
  // 雙人瓦（站長 2026-12-03）：#duo 開練習頁的「雙人瓦」分頁；#duo=邀請碼 直接加入那一組
  const duo = /^(?:duo|%E9%9B%99%E4%BA%BA%E7%93%A6|雙人瓦)(?:[=/]([A-Za-z0-9]{6}))?$/i.exec(raw);
  if (duo) return { kind: 'practice', duo: duo[1] ? duo[1].toUpperCase() : true };
  const log = parsePracticeHistoryHash(raw);
  if (log) return { kind: 'practice', log };
  if (isReportsHash(raw)) return { kind: 'reports' };
  // #seat-filler（#fill、#補位）= 百科AI 對局頁最上面的「叫百科AI 補位」（站長 2026-11-19：給不在 LINE／DC 群組的人）
  if (/^(?:seat-?filler|fill|%E8%A3%9C%E4%BD%8D|補位)$/i.test(raw)) return { kind: 'aiGames', id: null };
  if (isAiHistoryHash(raw)) return { kind: 'aiHistory' };
  if (/^(?:collab|ai-?collab|external-?ai)$/i.test(raw)) return { kind: 'collab' };
  if (/^(?:arena|ai-?arena|bots|%E6%93%82%E5%8F%B0|擂台)$/i.test(raw)) return { kind: 'arena' };
  // AI騎士團（站長 2026-11-26：AI騎士 相關的都在一頁）：#ai-knights 開第一個分頁「對局」；#my-knight 開「我的騎士」
  if (/^(?:ai-?knights?|knights|AI%E9%A8%8E%E5%A3%AB%E5%9C%98|AI騎士團)$/i.test(raw)) return { kind: 'aiGames', id: null };
  if (/^(?:my-?knight|%E6%88%91%E7%9A%84%E9%A8%8E%E5%A3%AB|我的騎士)$/i.test(raw)) return { kind: 'myKnight' };
  if (/^(?:console|site-?console|%E4%B8%BB%E6%8E%A7%E5%8F%B0|主控台)$/i.test(raw)) return { kind: 'siteConsole' };
  if (/^(?:crosstab|1-1|%E6%B4%BE%E6%B3%95%E4%BA%A4%E5%8F%89%E8%A1%A8|派法交叉表)$/i.test(raw)) return { kind: 'crosstab' };
  // 首頁／來玩／一起做（站長 2026-12-02）
  if (/^(?:home|start|%E9%A6%96%E9%A0%81|首頁)$/i.test(raw)) return { kind: 'start' };
  if (/^(?:play|%E4%BE%86%E7%8E%A9|來玩)$/i.test(raw)) return { kind: 'play' };
  if (/^(?:join|contribute|%E4%B8%80%E8%B5%B7%E5%81%9A|一起做)$/i.test(raw)) return { kind: 'contribute' };
  if (/^(?:replay-?quiz|%E9%87%8D%E7%8E%A9%E6%B8%AC%E9%A9%97|重玩測驗)$/i.test(raw)) return { kind: 'replayQuiz' };
  const aiGames = parseAiGamesHash(raw);
  if (aiGames) return { kind: 'aiGames', id: aiGames.id };
  const wiki = parseWikiHash(raw);
  if (wiki) return { kind: 'wiki', id: wiki.id };
  const concepts = parseConceptsHash(raw);
  if (concepts) return { kind: 'concepts', id: concepts.id };
  const m = /^player[=/](.+)$/i.exec(raw);
  if (m) {
    let name = m[1];
    try {
      name = decodeURIComponent(name);
    } catch {
      // a lone "%" — keep the text as typed
    }
    name = name.trim();
    return name ? { kind: 'player', name } : { kind: 'stats' };
  }
  const q = raw.indexOf('?');
  if (q >= 0 && STATS_HASHES.has(raw.slice(0, q).toLowerCase())) {
    const params = parseStatsQuery(raw.slice(q + 1));
    return { kind: 'stats', ...params };
  }
  return STATS_HASHES.has(raw.toLowerCase()) ? { kind: 'stats' } : null;
}
