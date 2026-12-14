# 「我的 AI騎士」自己打的局與 if 世界線：現況與實作方案（2026-12-08 提案；2026-12-09 階段 A、樹狀 if 世界線、本人練習局對照已實作）

> **狀態（2026-12-09）：已實作「10 局＋看完門檻＋完整動作紀錄」（#506）、樹狀 if 世界線（#511，疊在 #506 上）、本人練習局對照（疊在 #511 上）**，規格以第 0 節（站長 12/9 改的版本）為準，
> 取代下面第 2、3 節原本的「20／30／40 局」「10 席都是自己的騎士」「GitHub Actions 跑」「單步問答」等建議。
> 下面第 1～3 節保留當時的盤點與提案，當作背景。

## 0. 已實作的規格（2026-12-09 站長定案）

| 項目 | 做法 | 程式 |
|---|---|---|
| 按鈕 | 「我的騎士」頁「我的 AI 打的局」卡片：**讓我的 AI 打 10 局**（一批固定 10 局，沒有其他選項） | `web/src/components/aiKnights/MyKnightSelfGames.tsx` |
| 桌型 | 10 席裡 **1 席是玩家自己的 AI騎士**（`createKnightAgent`：騎士開關 → 練習層 → 網站第 2 層 → 殘差層，同正式對局），**9 席百科AI**。一批 10 局 = 忠臣、派西 × 5 個 spot（2-5＋湖、1-5、兩紅後 3-5、藍紅紅／紅藍紅 第四局派票；`practice/myKnightFocus.ts`）：玩家騎士坐 spot 的隊長位、角色固定，spot 之前的派票與任務結果照 spot 帶（前面每一輪都走到 n-5），之後 AI 自己打；其他座位與角色用 `${seed}\|setup` 的亂數，每個決定用 (seed, 座位, 局面) 的亂數 → 同一個種子、同樣的騎士開關打出同一局 | `server/src/practice/myKnightSelfPlay.ts` |
| 誰來跑 | 伺服器背景跑（非 GitHub 玩家的練習層只在伺服器）。整台一次只跑一批，其他人排隊（最多 5 人，只在記憶體） | `server/src/services/myKnightSelfGames.ts` |
| 頻率 | **沒有冷卻時間**，改用看完門檻：最新一批 10 局每一局都按過「這局看完了」才能按下一批；一個人同時最多一批。按鈕停用時顯示還有哪幾局沒看完 | 同上 `gateOf` |
| 限流 | 每個決定之前讓出事件迴圈；有真人在打（正式局＋練習局）時每個決定之前再等「上一段算了多久」（15–500ms，最多用一半 CPU）、每局之間等 3 秒（沒人在打 0.2 秒）。每局開打前看 RSS，超過 `MY_KNIGHT_SELF_MAX_RSS_MB`（預設跟 `SELFPLAY_MAX_RSS_MB` 一樣 380MB）就每 30 秒再看，連續 20 次（10 分鐘）還是太高就停在這一局 | 同上 |
| 存檔 | 每局一筆 `PracticeGameRecord`（同「我的練習局」格式、加密、同一個分頁、同一個玩家欄 HMAC），標 `source: 'myKnightSelf'`、局號 `MYKNIGHT-…`。要看理由、可以改的只有玩家騎士那一席（`entries`）；百科AI 的動作只在派票紀錄。保留最近 20 局（= 最新一批＋上一批），不佔本人 50 局額度 | `PracticeHistoryStore.ts` |
| 完整動作紀錄 | `myKnight.actionLog`：每一席的每一個決定照順序一筆（`d` 從 1 連號、座位、種類、隊伍（照隊長選的順序，不排序）／票／任務牌／湖中目標與宣告；玩家騎士的步驟用 `e` 連到 `entries` 的 id）。只存伺服器、不送到網站，分支重播用 | `myKnightSelfPlay.ts` |
| 樹狀 if 世界線 | 「改」的時候可以順便選「我會改成的動作」（例如 1-4 派 1、4、9家 改成 4、7、8家）→ 排進同一個佇列（整台一次一個、同樣限流與 RSS 保護）→ 用同一個種子重開（同一副牌、同樣座位與角色），分歧點之前每個決定照父線的 `actionLog` 走（每一席還是照常問 AI、理由也照算，讓 AI 的內部狀態跟原本一樣，只是動作換成紀錄裡的），分歧那一步換成玩家的動作，之後同樣的 AI 接著打完。改成跟原本一樣的動作 → 整局一模一樣（測試驗過）。對不上紀錄或動作在那個局面不合法 → 不存分支、打開那一局看得到原因 | `myKnightSelfPlay.ts` `script`、`myKnightSelfGames.ts` `runBranch` |
| 分支上限 | `MY_KNIGHT_MAX_BRANCHES = 3`（每局最多 3 個分支，含還在打的）、`MY_KNIGHT_MAX_DEPTH = 2`（從根局分出去是第 1 層、從分支再分是第 2 層）。到上限、改成跟原本一樣、同一步已經改成同一個動作分過 → 「我不會這樣」照樣記、照樣寫回報，只是不分支 | `PracticeHistoryStore.ts` |
| 分支存哪 | `myKnight.branches: MyKnightBranch[]`：分支編號、`parent`（0 = 根局）、`depth`、分歧點（`fromEntryId`／`fromDecision`）、玩家改的動作與理由、分支自己的牌譜與騎士步驟（`line`）、分支裡改過的步（`reviews`）、分支看完的時間（`viewedAt`）。跟根局存在同一筆紀錄（3 個分支約多 3 倍大小，試算表一筆上限 36 萬字，夠） | `PracticeHistoryStore.ts` |
| 確認方式（站長 12/9 最後定案） | 騎士的每一步**預設就是「確認沒問題（像我）」**，玩家不用逐步點；每一步旁邊一個「改」，按了才寫「我不會這樣（必填：我會怎麼做）」，可以再改或撤回（撤回 = 回到預設的像我）。只存改過的步（`reviews`）。每局下面一個「**這局看完了**」，一局按一次（存 `viewedAt`），按過之後還是可以回來改步驟。**門檻算分支**：每個分支要打完（`line.winner` 有值；還在排隊或打的也擋）、按過「看完了」才算；分支裡分歧點之後騎士的步驟一樣預設像我、可以改 | `myKnightUnviewedLines`、`reviewMyKnightSelf`、`markMyKnightSelfViewed` |
| 回報 | 改過的步（「我不會這樣」）寫一列「練習回報」（再改一次就再寫一列；撤回不寫），第 11 欄標 `myKnightSelf（只當驗證，不進訓練）`；分支裡的步驟標 `ifWorld（…）`、局號寫 `MYKNIGHT-…#分支編號`；本人練習局對照的標記標 `ownPractice（…）`（動作欄寫「AI：…｜我：…」、理由欄是 AI 的理由、備註是「AI 說得對」或「我是對的：原因」）；寫不了也不擋，標記照樣存 | `PracticeReportWriter.ts` `flagSourceLabel` |
| 隔離 | 不進任何統計、訓練、擬合、模仿層、精準度：`PracticeHistoryStore.list()` 不列這些局（訓練與「我的練習局」都讀 `list()`），訓練再擋一次；`replayGameFromPracticeRecord` 也會因為 humanSeat 是機器人而拒絕；局號不是 `PRACTICE-`，練習頁的讀取、回報路徑一律不認；不寫戰績、學習語料、自我對打紀錄 | |
| 權限 | 只有登入的本人（玩家欄 HMAC 相同）看得到、標得了；沒有讀取碼這條路 | `routes/knights.ts` `/me/self-games*` |
| 本人練習局對照 | 「我的騎士」頁另一張卡片「本人練習局對照」：列出本人打完的練習局（沒打完的、「我的 AI 打的局」不列），按「讓我的 AI 對照」→ 排進同一個佇列（整台一次一件、同樣的讓出與 RSS 保護）→ 在玩家座位的每個決策點（派隊、投票（票可靠的那幾次）、確定得出來的紅方任務牌、刺殺；跟「用我的練習局更新」的擬合同一套 `seatSpots`，每個決策點只給那個座位當時知道的東西，之後照真人牌譜走）問玩家自己的 AI騎士，種子 = 局號｜座位｜決策點，同一局、同樣的騎士開關結果一樣。湖中不在裡面（真人局的牌譜沒有湖中看到的真相）。結果存在那一局的 `ownCompare`（同一筆紀錄、不改牌譜，訓練只讀牌譜）。打開：不一樣的放前面，「你」和「你的 AI」並排（AI 的理由、規則、知道的、嫌疑排序）；不一樣的才能標「AI 說得對」或「我是對的（必填原因）」，可撤回；再按「重新對照」用現在的騎士重算，同一位騎士、同一步 AI 動作沒變的標記保留。**不算進「這局看完了」的門檻** | `practice/myKnightOwnCompare.ts`、`services/myKnightOwnPractice.ts`、`MyKnightOwnPractice.tsx` |
| 檢視 | 列表（第幾局、你的 AI 坐哪一家拿什麼、勝負、看完了沒）；點進去：世界線清單（根局＋分支照樹縮排、勝負、看完了沒、還在打的分支；有分支時每 4 秒更新）、選了分支時「分歧之後比一比」（分歧那一回合起每回合的任務結果與勝負並排）、派票紀錄表、玩家騎士每一步（預設「像我」＋「改」，改的時候可以選動作開分支；分支裡分歧點以前的步不能改）、最下面「這局／這條世界線看完了」（沿用 `PracticeReviewBody`） | `MyKnightSelfGames.tsx` |

API（都要登入正式帳號）：`GET /api/knights/me/self-games`（狀態、門檻、保留著的局）、`POST /api/knights/me/self-games`（開始；409 = 上一批還有局沒按「這局看完了」或已在跑）、
`GET /api/knights/me/self-games/:id`、`POST /api/knights/me/self-games/:id/review`（改一步：`{ branch?, id, verdict: 'unlike', note, action? }`，給 `action` 就開分支，回傳 `branch` = queued／same／limit／depth／duplicate／queue_full；撤回：`verdict: 'like'`；不給 `branch` = 根局）、`POST /api/knights/me/self-games/:id/viewed`（「這局看完了」：`{ branch? }`）。
本人練習局對照：`GET /api/knights/me/own-practice`（本人打完的練習局與對照狀況）、`POST /api/knights/me/own-practice/:id/compare`（排進佇列；409 = 這局已經在對照）、
`GET /api/knights/me/own-practice/:id`、`POST /api/knights/me/own-practice/:id/mark`（`{ id, verdict: 'ai_right' | 'me_right' | 'clear', note? }`；`me_right` 要寫原因；一樣的步不能標）。都只有本人（玩家欄 HMAC 相同；讀取碼這條路不行）。

沒有騎士（沒認領核准、或名冊裡找不到）→ 按鈕停用並說明要先認領、訓練；有騎士但還沒用練習局訓練過 → 可以打，旁邊提醒先訓練。

實測（開發機 4 核、同時有其他工作在跑，load 約 6–7）：一局約 2.6–4.4 秒、一批 10 局約 30–40 秒；單一個決定最長約 0.2–0.5 秒（引擎派一次隊，跟正式局裡機器人做一次決定一樣，沒辦法再切）；
連續打 5 局 RSS 從約 173MB 漲到 287MB（主要是引擎一局一份的推理快取，總量有上限 `SpectrumMachine.CACHE_MAX`），正式機的實際數字要上線後看。
一局存檔約 4–15KB（加密前的 JSON）。

本人練習局對照實測（開發機，load 約 3–5；拿 6 局完整的 10 人局當真人局）：玩家座位 13–18 個決策點，對照一局 0.14–0.34 秒、單一步最長約 0.25 秒（不用打整局，只在每個決策點問一次），`ownCompare` 約 4–6KB。


玩家回報：找不到可以看「自己的 AI（我的 AI騎士）玩過的場」的地方。站長的設計意圖：玩家用自己的練習局訓練出自己的 AI騎士 →
讓那位 AI 自己打 20–40 場 → 玩家看哪些決策不像自己、修正 → 再看「如果某家是梅林」這類假設世界線（if 世界線）下 AI 做的事是否和自己一樣 → 回饋修正。

## 1. 現況（查 main f870516）

| 站長要的環節 | 狀態 | 依據（檔案與行號） |
|---|---|---|
| 用練習局訓練（擬合） | 有 | `packages/server/src/services/practiceKnightTraining.ts:93` 起、`:125-170` 擬合；玩家按了才跑、6 小時冷卻（`:26`）、整台一次一個（`:106`）；路由 `routes/knights.ts:379`（開關）、`:398`（refit）；網站 `web/src/components/aiKnights/PracticeTrainCard.tsx`、`MyKnightPage.tsx:275` |
| 訓練完讓那位 AI 自動打局 | **沒有** | `runRefit` 只讀玩家自己的練習局、重播、擬合開關值，結果只存開關與數字（`practiceKnightTraining.ts:12`、`:170` `savePracticeRun`）；全 repo 沒有「訓練後觸發自打」的程式（git grep selfPlay／自動打 只命中通用的 `ai/SelfPlayScheduler.ts`，它是百科AI 的學習語料排程，跟玩家騎士無關） |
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
