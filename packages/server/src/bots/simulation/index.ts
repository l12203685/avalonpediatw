/**
 * 模擬瓦（2026-10-14）— 單例與狀態頁。
 *
 * Edward 2026-10-14：「Line bot/dc bot 有辦法支援模擬瓦嗎? 不是練習局
 * 模擬瓦比較像是練習邏輯思考跟派隊資訊的釋放與解讀」。玩法見 docs/SIMULATION.md。
 *
 * 不是網站的練習局（跟機器人打整場）：一題是真人對局停在某一家某一次派票的當下，
 * 你看前面的派票、寫區間、自己派一次，看你的派票放出什麼資訊，最後公布角色。
 * 回饋是固定規則算出來的（不用 LLM、沒有 token 成本）。
 */

import { getFeedbackService } from '../feedback/service';
import { aiLakeReason, aiPicks } from './aiRead';
import { SimBankLoader, type SimBank } from './bank';
import { SIM_CONFIG } from './config';
import type { SimulationStatus } from './metrics';
import { getLiveStateStore } from '../../services/liveStateStore';
import { GitHubSimBackend, SheetsSimBackend, SimPersistence, simStateRepoConfig, type SimStateBackend } from './persist';
import { SimEngine } from './session';
import { createSimChoiceLog, createSimWhyLog, type SimChoiceLog, type SimWhyLog } from './answerLog';
import { createSimAccountMap, type SimAccountMap } from './accountMap';
import { DailyQuiz, dailyQuizConfig } from './dailyQuiz';
import { relaySimToPeer } from './mirrorRelay';

let loader: SimBankLoader | null = null;
let engine: SimEngine | null = null;
let persistence: SimPersistence | null = null;
let whyLog: SimWhyLog | null | undefined;
let choiceLog: SimChoiceLog | null | undefined;
let accountMap: SimAccountMap | null | undefined;
let dailyQuiz: DailyQuiz | null = null;

/** 每日思考題（dailyQuiz.ts）：LINE 的回覆、Discord 的計時器都用這一個。 */
export function getDailyQuiz(): DailyQuiz {
  // 鏡像的那一對（站長 2026-12-02）：一邊出的題也貼到另一邊（mirrorRelay.ts）。
  dailyQuiz ??= new DailyQuiz(getSimEngine, dailyQuizConfig, Date.now, (origin, chatId, text) => {
    void relaySimToPeer({ origin, chatId, text });
  });
  return dailyQuiz;
}

/**
 * 進行中的題目存檔（persist.ts）：先存私人那份試算表的「伺服器暫存」分頁（2026-11-26，services/liveStateStore.ts，
 * 跟對局房間同一個地方）；試算表沒有設定才存 private repo（GitHub）；兩個都沒有才只在記憶體。
 * 2026-12-03：站長為了用 GitHub 登入補上 GITHUB_ACCOUNTS_TOKEN 之後，原本「有 repo 就存 GitHub」讓存檔從試算表
 * 換到帳號庫 repo、而且寫入一直失敗（writes 0／writeFailures 3）。存檔位置不該跟著帳號庫權杖變，所以改成試算表優先。
 */
export function pickSimBackend(
  sheet: ConstructorParameters<typeof SheetsSimBackend>[0] | null,
  repo: ReturnType<typeof simStateRepoConfig>,
): SimStateBackend | null {
  if (sheet) return new SheetsSimBackend(sheet);
  if (repo) return new GitHubSimBackend(repo);
  return null;
}

export function getSimPersistence(): SimPersistence {
  if (!persistence) {
    persistence = new SimPersistence({ backend: pickSimBackend(getLiveStateStore().store, simStateRepoConfig()) });
  }
  return persistence;
}

/**
 * 帳號對照（站長 2026-12-10，accountMap.ts）：作答紀錄同一份私人試算表的「模擬瓦帳號對照」分頁。沒有憑證或關掉 → null。
 */
export function getSimAccountMap(): SimAccountMap | null {
  if (accountMap === undefined) accountMap = createSimAccountMap();
  return accountMap;
}

export function getSimBankLoader(): SimBankLoader {
  if (!loader) loader = new SimBankLoader();
  return loader;
}

export function getSimEngine(): SimEngine {
  if (!engine) {
    const l = getSimBankLoader();
    engine = new SimEngine({
      bank: (): Promise<SimBank | null> => l.get(),
      persistence: getSimPersistence(),
      // 站長 2026-11-26：/公布 附「百科AI 會派」的前三種（正式機器人重派，aiRead.aiPicks）。
      // 站長 2026-11-27：/公布 藿藿 → 那一位 AI騎士（開關＋殘差層）。
      // 站長 2026-12-01：每一題另外比幾位騎士（session.ts chooseRevealKnights），那幾位各自最多花 budgetMs。
      aiPicks: (game, seat, point, knightId, budgetMs): ReturnType<typeof aiPicks> =>
        aiPicks(game, seat, point, { ...(knightId ? { knightId } : {}), ...(budgetMs !== undefined ? { budgetMs } : {}) }),
      // 2-5＋湖（2026-12-09）：每個分支 AI騎士 湖那一家的理由（它估那一家是紅的機率）。
      aiLakeReason,
      // 站長 2026-11-26：玩家說爛局、吐槽的話記到 /意見 同一個地方（管理員頻道），不等它。
      feedbackSink: (record): void => { void getFeedbackService().recordSimFeedback(record); },
      // 站長 2026-11-27 出題學思考：公布時把寫了「為什麼」的答案存進私人那份試算表（answerLog.ts）。
      answerSink: (rows): void => { whyLog ??= createSimWhyLog(); void whyLog?.append(rows); },
      // 站長 2026-12-09：每一次作答（不管有沒有寫理由）當下就存「模擬瓦作答紀錄」分頁（answerLog.ts SimChoiceLog，排隊、不等）。
      // 站長 2026-12-10 帳號對照：同一批作答也記進「模擬瓦帳號對照」（新帳號加一列、舊帳號更新最近作答與作答數；批次寫）。
      choiceSink: (rows, meta): void => {
        choiceLog ??= createSimChoiceLog();
        choiceLog?.append(rows);
        getSimAccountMap()?.noteChoices(rows, meta);
      },
      // 作答紀錄的「玩家」欄、學習語料的玩家暱稱：照對照表（開機讀、每 10 分鐘讀一次）。
      playerOf: (account, hash): string => getSimAccountMap()?.playerFor(account, hash) ?? '',
      // 每一題公布時拿來跟百科比的 AI騎士（先試 SIM_DAILY_QUIZ_KNIGHTS，再照學習樣本多到少；dailyQuiz.ts）。
      revealKnights: (): string[] => dailyQuizConfig().knights,
    });
  }
  return engine;
}

/**
 * 開機後呼叫一次：背景讀題庫、把重啟前還開著的題目讀回來（都不擋開機；讀完之前的模擬指令會等，見 session.ts）。
 */
export function startSimulation(): void {
  if (!SIM_CONFIG.commandsEnabled) return;
  getSimBankLoader().start();
  getSimEngine();
  void getSimPersistence().restore();
  getSimAccountMap()?.start();
}

/**
 * 關機前呼叫（server 的 index.ts 收到 SIGTERM）：把還沒寫進存檔的題目寫完。最久等 `timeoutMs`，從不丟錯。
 * 模擬沒被用過（沒建過引擎）就什麼都不做。
 */
export async function flushSimulation(timeoutMs = 8_000): Promise<void> {
  const choicesDone = Promise.all([
    choiceLog ? choiceLog.flush() : Promise.resolve(),
    accountMap ? accountMap.flush() : Promise.resolve(),
  ]).then(() => undefined);
  accountMap?.stop();
  if (!persistence) {
    await Promise.race([choicesDone, new Promise<void>((resolve) => { setTimeout(resolve, timeoutMs).unref?.(); })]);
    return;
  }
  const p = persistence;
  p.stop();
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all([p.flush().catch(() => undefined), choicesDone]),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); timer.unref?.(); }),
  ]);
  if (timer) clearTimeout(timer);
}

/** 測試用：換掉單例。 */
export function __setSimForTests(next: { loader?: SimBankLoader | null; engine?: SimEngine | null; persistence?: SimPersistence | null; dailyQuiz?: DailyQuiz | null; accountMap?: SimAccountMap | null }): void {
  if (next.dailyQuiz !== undefined) dailyQuiz = next.dailyQuiz;
  if (next.accountMap !== undefined) accountMap = next.accountMap;
  if (next.loader !== undefined) loader = next.loader;
  if (next.engine !== undefined) engine = next.engine;
  if (next.persistence !== undefined) persistence = next.persistence;
}

/** `/api/bots/status → simulation`：只有數字和布林。 */
export function simulationStatus(): SimulationStatus {
  const e = getSimEngine();
  return {
    enabled: SIM_CONFIG.commandsEnabled,
    weighsBehaviour: e.weighsBehaviour,
    bank: getSimBankLoader().status(),
    sessions: { active: e.activeSessions(), persistence: (e.persistence ?? getSimPersistence()).status() },
    counts: JSON.parse(JSON.stringify(e.counts)) as SimulationStatus['counts'],
  };
}

export { parseSimCommand, isSimCommandText, SIM_COMMAND_RE } from './commands';
export type { SimReply, SimRequest } from './session';
