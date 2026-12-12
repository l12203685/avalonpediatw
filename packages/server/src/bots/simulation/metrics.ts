/**
 * 模擬瓦（2026-10-14）— 狀態頁計數（`/api/bots/status → simulation`）。
 *
 * 只有數字和布林：沒有題號、聊天室 id、使用者 id，也沒有任何人打的字。重啟歸零（進行中的題目本身會存檔，計數不存）。
 */

import type { Role } from '@avalon/shared';
import type { SimBankStatus } from './bank';
import type { SimPersistenceStatus } from './persist';

export interface SimCounts {
  started: { line: number; discord: number };
  byRole: Record<string, number>;
  answers: number;
  /** 作答跟真人當時派的一模一樣。 */
  sameAsReal: number;
  intervals: number;
  /** /分析 的次數（2026-11-16）。 */
  analyses: number;
  /** 從 2-5、3-5 開始的題目數（2026-11-16）。 */
  midStarts: number;
  /** 刺殺題、今天的主題開題數；/刺 的次數（2026-11-16）。 */
  assassinStarts: number;
  todayStarts: number;
  kills: number;
  intervalGroupsRight: number;
  intervalGroupsTotal: number;
  /** /區間 不帶內容（百科AI 怎麼讀）的次數（2026-11-17；取代拿掉的 /下一步）。 */
  aiReads: number;
  reveals: number;
  /** 其中幾次是自動公布（2026-12-10，autoReveal.ts：超過期限沒人作答）。 */
  autoReveals: number;
  ended: number;
  expired: number;
  usage: number;
  noSession: number;
  rateLimited: number;
  /** /模擬 說明 的次數。 */
  help: number;
  /** 幫別人開的題目作答（代答）的指令次數。 */
  coAnswers: number;
  /**
   * 玩家對題目的回饋（feedback.ts，站長 2026-11-26）：記下幾則、其中幾則說爛局／紀錄有問題、幾局被 2 位以上說爛局（要人看，
   * 原文和題號在管理員頻道「大劍管理員」）。
   */
  feedback: { recorded: number; bad: number; flaggedGames: number };
}

export const COUNTED_ROLES: readonly Role[] = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon'];

export function emptySimCounts(): SimCounts {
  return {
    started: { line: 0, discord: 0 },
    byRole: Object.fromEntries(COUNTED_ROLES.map((r) => [r, 0])),
    answers: 0,
    sameAsReal: 0,
    intervals: 0,
    analyses: 0,
    midStarts: 0,
    assassinStarts: 0,
    todayStarts: 0,
    kills: 0,
    intervalGroupsRight: 0,
    intervalGroupsTotal: 0,
    aiReads: 0,
    reveals: 0,
    autoReveals: 0,
    ended: 0,
    expired: 0,
    usage: 0,
    noSession: 0,
    rateLimited: 0,
    help: 0,
    coAnswers: 0,
    feedback: { recorded: 0, bad: 0, flaggedGames: 0 },
  };
}

/** 狀態頁 simulation.bank 就是 SimBankLoader.status()（含 filtered、regulars、regularsFiltered）。 */
export interface SimulationStatus {
  enabled: boolean;
  /** 世界模型有沒有算派票行為（v1 純邏輯：false）。 */
  weighsBehaviour: boolean;
  bank: SimBankStatus;
  /** persistence：進行中的題目存檔（persist.ts）——有沒有設定、開機有沒有讀回來、寫了幾次。 */
  sessions: { active: number; persistence: SimPersistenceStatus };
  /**
   * 自動公布（autoReveal.ts，2026-12-10）：幾分鐘沒人作答就公布（0 = 關掉）；現在有幾題過了期限、還沒公布
   * （LINE 要等群組裡下一則訊息才送得出去；剛開機的幾分鐘先不動）。只算會自動公布的題目：開題時在大家都看得到的聊天室
   * （SimSession.shared）；1 對 1、只有本人看得到回覆的頻道、這個功能之前開的題目、對不到對局而跳過的都不算。
   * `gaveUp`：這次開機有幾題送了幾次都送不出去（頻道沒了、機器人不能發言）、不再試了（題目照舊開著；重啟後歸零、會再試）。
   */
  autoReveal: { minutes: number; due: number; gaveUp: number };
  counts: SimCounts;
}
