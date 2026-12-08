# 「我的 AI騎士」自己打的局與 if 世界線：現況與實作方案（2026-12-08，提案，尚未實作）

玩家回報：找不到可以看「自己的 AI（我的 AI騎士）玩過的場」的地方。站長的設計意圖：玩家用自己的練習局訓練出自己的 AI騎士 →
讓那位 AI 自己打 20–40 場 → 玩家看哪些決策不像自己、修正 → 再看「如果某家是梅林」這類假設世界線（if 世界線）下 AI 做的事是否和自己一樣 → 回饋修正。

## 1. 現況（查 main f870516）

| 站長要的環節 | 狀態 | 依據（檔案與行號） |
|---|---|---|
| 用練習局訓練（擬合） | 有 | `packages/server/src/services/practiceKnightTraining.ts:92-124` 起、`:127-176` 擬合；玩家按了才跑、6 小時冷卻（`:28`）、整台一次一個（`:106`）；路由 `routes/knights.ts:379`（開關）、`:398`（refit）；網站 `web/src/components/aiKnights/PracticeTrainCard.tsx`、`MyKnightPage.tsx:275` |
| 訓練完讓那位 AI 自動打局 | **沒有** | `runRefit` 只讀玩家自己的練習局、重播、擬合開關值，結果只存開關與數字（`practiceKnightTraining.ts:12`、`:172` `savePracticeRun`）；全 repo 沒有「訓練後觸發自打」的程式（git grep selfPlay／自動打 只命中通用的 `ai/SelfPlayScheduler.ts`，它是百科AI 的學習語料排程，跟玩家騎士無關） |
| AI 打的局有沒有存 | **沒有（玩家騎士這條線）** | 「我的練習局」只存玩家本人打的局（`practice/PracticeHistoryStore.ts:1-26`、保留每人最近 50 局／30 天；存在私人試算表分頁「練習局紀錄」，加密）。每局一定有一位真人座位（`humanSeat`）。`arena/table.ts:119` `playTable` 能純機器人打一局，但結果只回輸贏（`TableResult`，`:34`），沒有逐步理由、也不落任何玩家可讀的儲存 |
| 網站有沒有頁面看 | 看得到「我和 AI 打的局」，看不到「AI 自己打的局」 | 練習頁分頁「我的練習局」`web/src/pages/PracticePage.tsx:129-137`、`components/practice/PracticeHistoryPanel.tsx`；AI騎士團「對局」分頁 `pages/AiGamesPage.tsx` 讀的是百科AI 在遊玩頁打的局（DC 貼文），不分玩家、不含自己的騎士 |
| 玩家騎士跟自己有多像 | 有（彙總，不是逐局） | `services/knightFidelity.ts`＋`components/aiKnights/KnightFidelity.tsx`：各決策類型的一致率（每日 workflow `knight-fidelity-daily.yml`），看不到「哪一局哪一步不像」 |
| 騎士對打 | 有（5 對 5，離線 Actions） | `practice/duo.ts:1-26`（雙人瓦：兩位真人各帶 4 位自己的騎士，真人要在線）、`.github/workflows/arena-duo.yml`（兩位騎士各 5 席，只出勝率，網站 `DuoArenaBlock.tsx`），都不產生逐步可看的局 |
| 假設世界線（if 世界線） | **玩家端沒有；引擎裡有零件** | 玩家端：搜尋 web／server 沒有任何「如果某家是梅林」的功能；12/8 巡檢記錄玩家問過「如果某家是梅林，下一局他會派什麼」，列為待辦（`docs/ai/optimization_loop.md:15474`）。零件：刺客用的世界線模型 `ai/assassin/WorldLines75.ts`（推「誰是梅林」，不是讓 AI 在假設世界裡行動）；`scripts/practice94.ts` 能把一局的牌譜重建到某個決策點，問「那一家現在的引擎會怎麼做」（`ai/benchmark/replayObservation.ts:157 buildReplayObservation`）；`practiceFit.ts:75 replayGameFromPracticeRecord`／`:106 collectPracticeSpots` 已能把練習局逐決策重播 |

結論：站長記得的「功能」並沒有進 repo——目前只有「訓練」這一段；「AI 自己打 20–40 場」「看哪裡不像我」「if 世界線」三段都不存在，不是有存只是沒入口，所以這次不加網站入口（沒有資料可列），先寫方案。

## 2. 建議方案

### 階段 A：我的 AI 自己打（先做這個，最小可用）
- **打幾場**：每次 20 場（可選 20／30／40），10 人標準局：9 位同一位玩家騎士＋1 位百科AI？不建議；建議 **10 席全是玩家自己的騎士**（最乾淨：看的是「它自己的打法」），另提供「和我常打的 AI騎士 混桌」之後再說。種子 = 局號雜湊，可重現。
- **誰來跑（成本與負擔）**：不要放在遊戲伺服器（Render 免費機 512MB，`SELFPLAY_MAX_RSS_MB`＝380）。兩條路：
  1. **GitHub Actions 離線跑**（建議，同 `arena-duo.yml`、`knights-weekly-refit.yml` 的做法）：用 `playTable`（`arena/table.ts:119`）的路徑，打 20 場約等於一次 duo 的一塊，幾分鐘、零費用、不碰正式機。缺點：只有「綁 GitHub 的騎士」才同步得到開關（`practiceSync.ts` 的限制），其他玩家的練習層只存在伺服器——要先讓 Actions 讀得到（見決策 2）。
  2. **伺服器內背景跑**：沿用 `practiceKnightTraining.ts` 的「整台一次一個＋每步 `setImmediate` 讓出」做法，限每人每天 1 批、每批 20 場，單局約 0.1–0.5 秒 CPU（`SelfPlayEngine` 一局；實測數字請在實作時量，這裡沒有驗證）。夜間窗口才開。
- **怎麼存**：每局用 `PracticeGameRecord` 同一個格式（座位、角色、每次派隊投票、任務、湖、**每步理由 trace**），存進現有「練習局紀錄」分頁，擁有者 = 同一個 HMAC(帳號)，加 `source: 'myKnightSelf'`（和玩家本人的局分開）、不佔「最近 50 局」額度另外保留最近 40 局。理由：重用加密、存取碼、保留與回饋（「這步怪怪的」）全套，不新增儲存。一局約 7 KB，40 局約 280 KB／人。
- **怎麼看**：「我的騎士」頁（`MyKnightPage.tsx`）的 `PracticeTrainCard` 下面加「我的 AI 打過的局」清單；點進去用現有 `PracticeReviewPanel`（看每步與理由）。權限同「我的練習局」：登入者本人（`ownerKeyOf(uid)`）。重點是**對照視圖**：同一種局面（同角色、同回合、同比分）旁邊列出玩家自己當時怎麼做（來自玩家的練習局重播，`collectPracticeSpots`），把差異大的決策排在最上面，玩家可以按「這步我不會這樣」直接回饋成修正（接 `practiceFit` 的擬合資料）。

### 階段 B：假設世界線（if 世界線）
- **做法**：在玩家挑的一個決策點（來自他自己的局或 AI 自己打的局），把某一家的角色改成「梅林」（或派西、莫甘娜…），用 `buildReplayObservation` 重建那一家／其他家的觀察，再問玩家騎士（`createKnightAgent`，`arena/knights.ts:233`）會怎麼做；並排顯示「真實世界做了什麼」「if 世界裡 AI 做什麼」。這是單決策反事實，之後的局面不重算（`docs/ai/optimization_loop.md:171` 已記錄同樣的限制）。
- **要先決定的語義**：「如果 4 家是梅林」是指 (a) 改成 4 家是梅林、其他人的行動照原牌譜（會有矛盾：原本的梅林行為對不上），還是 (b) 重新跑完整的局（用同一副牌換角色、AI 全打）？建議先做 (a) 的「單步問答」，因為成本低、立刻能用；(b) 留給階段 A 的自打批次（指定角色分配 `forcedRoles`，`table.ts:119` 已支援）。
- **回饋怎麼接**：玩家在 if 世界按「這步我不會這樣」→ 寫進同一個「練習回報」分頁、標 `source: 'ifWorld'`，之後納入擬合的樣本（要先確定權重，避免把假設世界當成真人資料；建議只當驗證集，不進訓練集）。

### 負擔與風險
- 計算：階段 A 用 Actions 時對正式機零負擔；用伺服器背景跑要限流（每人每天 1 批、全台一次一個、RSS 超過就暫停，沿用 `SelfPlayScheduler` 的保護）。
- 儲存：試算表單格 5 萬字元上限已有分段（`PracticeHistoryStore.ts` `CHUNK_CHARS`）；40 局×N 位玩家要確認試算表列數上限（Google 試算表 1000 萬格），先限制只對「已核准認領＋開了訓練」的玩家開放。
- 隱私：沿用加密與 HMAC；repo 內不放任何局內容。
- 部署：只要動到 `packages/server/**` 就走夜間／部署閘門，不在白天合併。

## 3. 需要站長決定
1. 階段 A 跑在哪：Actions 離線（建議，零成本、不碰正式機，但要先解「非綁 GitHub 玩家的練習層怎麼讓 Actions 讀到」）還是伺服器背景跑？
2. 20／30／40 場的預設值（建議 20，可選到 40）、桌型（建議 10 席全是自己的騎士）。
3. if 世界線的語義：先做 (a) 單步問答（建議）還是一開始就要 (b) 整局重打？
4. if 世界的玩家回饋是否進訓練（建議只當驗證，不進訓練）。
