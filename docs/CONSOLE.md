# 主控台：系統圖、鏡像與編輯回流

站長 2026-11-18：「你主控台目前也沒跟百科網站作完整連動吧? (唯一來源 牌譜 資料庫同步 文章同步 等等的)」

原則只有一條：**repo `main` 是唯一來源**。主控台（站長私人的 claude.ai artifact）是 main 的**鏡像**，再加一個**編輯收件匣**：
站長在主控台按的裁定、開關、格式，先存在主控台自己的 db，由 Claude 依下面的合約寫回 repo（開 PR），合併後下一次匯出再鏡像回主控台。
主控台不是資料的正本，也不在主控台裡手工拼資料。

主控台頁面受 CSP 限制，**讀不到網站、也讀不到 GitHub**：它只能讀跟它一起發佈的檔案（`files`）和自己的 db。所以鏡像的方式是
「從 main 的 checkout 產生檔案 → 跟主控台頁面一起發佈」。

```
 Google Sheet（牌譜／模擬瓦／Discord匯入）─┐
 Discord 牌譜論壇 ─────────────────────────┤ 每晚 workflow           repo main（唯一來源）
 站上對局 avalon-game-records/ ─────────────┘ ──────────────────►  caches、game_db.json、wiki_data.json、
                                                                     concepts.json、threads_*.json、docs/threads/comments/
                                                                              │
                                              console:export（從 checkout）  │  ▲ console:apply（Claude 開 PR）
                                                                              ▼  │
                                                 主控台 artifact：鏡像檔（files）＋ 自己的 db（編輯收件匣）
```

## 0. 站長決定改走 GitHub Issue（2026-12-02 起是主要管道）

站長 2026-12-02：「主控台上的所有內容是不是也可以盡可能丟到github上 我可以透過其他AI去做回應 不然我覺得主控台上有些我回了你好像也沒收到?」、
「我的意思是 你還不如請其他AI(例如gemini or chatgpt 看誰有空) 專門讓我在上面回覆這些問題 然後回寫到github 上」。

- **等站長決定的事，一律開成標籤「站長決定」的 Issue**，標題 `[站長決定] <白話的問題>`；索引是 #307（`[站長決定][索引] 待站長決定清單`，裡面有「給決策秘書 AI 的 prompt」）。
  每張寫成另一個 AI 能用兩三句講給站長聽的樣子：背景、選項（建議的放第一個）、每個選項會改什麼，最後一段 yaml `{decision_id, status, recommended}`，`decision_id` 是主控台 db 的集合／文件 id。
  同一種的小題併成一張（例如問題牌譜分組列局號），不要一題一張。
- **站長不一定自己上 GitHub**：另一個 AI（ChatGPT 或 Gemini）當「決策秘書」，在它自己的對話問站長，再把回答留言在 Issue。
  認得的回答格式：第一行 `站長裁定：…`、第二行 `轉錄：<AI 名字>（站長口述，<時間>）`。沒有 `站長裁定：` 的留言當討論，不照做；`站長裁定：` 也要是站長本人帳號（`l12203685`）貼的才算（任何人登入 GitHub 都能留言，2026-12-02 起）。
  站長的新指示開成 `[站長指示] …`，同樣標「站長決定」。
- **Claude 每次例行同步**（08:00 與其他例行）：掃開著的「站長決定」Issue（兩種標題）上次之後的新留言，照做（可逆的改 repo 就開 PR，照下面〈4. 編輯佇列〉的合約），
  在 Issue 回覆 PR／commit，套用完成就關閉；主控台對應的文件記 `githubIssue`（Issue 號碼），套用後照舊寫 `appliedSha`／`appliedAt`。
- **公開 repo**：Issue 裡不寫聊天內容、私人牌譜細節（玩家暱稱可以寫：是匿名暱稱，百科本來就公開，站長 2026-12-03 同意），只寫局號、座位（N家）、日期；需要細節就寫「細節在主控台 `<集合>/<id>`」。
- **主控台照舊**：私人的東西（草稿、圖、問題牌譜的原文與座位名字、同名不同人）留在主控台；站長在主控台按的編輯照樣有效、照樣由例行同步套用。
  兩邊有同一題時以比較新的回答為準，Claude 套用後兩邊都回寫。

## 0b. 網站版主控台（2026-12-02 起；公開、不用登入；意見一律在 GitHub）

> **同一天稍後改了**：站長決定把主控台整個搬到 GitHub。網站的 `#console` 現在只剩一段說明和 GitHub 連結（`pages/ConsoleMovedPage.tsx`），下面表格裡 `#console` 的幾列是搬家前的設計；「牌譜紀錄 → 有問題的局」、意見表單和例行同步的讀法照舊有效。

站長 2026-12-02：「百科網站能不能做成即看即改 就是把現行的artifact 放到網站上面 然後舊的紙要確認都有放到網站或github 上就都可以刪了」、
「其實不用讓我登入啊 你就列在那邊 反正github 也大家都可以看到也可以送出修改或調整意見」、
「有問題的局也可以直接跟牌譜記錄合在一起 修正按鈕那些也一起放過去 可以用篩選的把牌譜篩出來就好」、
「我覺得這樣好了 要回覆意見的可以登入 github 這樣就可以跟AI協作/AI騎士 全部綁定在一起 對方也可以fork 這個專案?」。

| 網站上的位置 | 內容 | 資料從哪裡來（即時，不用重新發佈） |
|---|---|---|
| `#console` 百科主控台 →「待站長決定」 | 開著的「站長決定」Issue（內文、勾選進度、留言；站長本人的 `站長裁定：` 留言綠框）＋「複製並打開 #N 留言」 | 瀏覽器直接讀 GitHub REST |
| `#console` →「1-1 派法交叉表」 | 第 44c 回合的變體交叉表（彙總數字） | `packages/web/src/data/opening11Crosstab.json` |
| `#console` →「觀念卡」 | 搜尋觀念卡；改完三句按「到 GitHub 開修改意見」（別處改過就不開） | repo main 的 `concepts.json`（raw）；觀念卡本身在百科攻略 `#concepts` |
| `#console` →「怎麼參與」 | 「三步驟加入（新手）」→ [`docs/JOIN_PROMPT.md`](JOIN_PROMPT.md)，頁面上直接顯示「貼給 AI 的整段文字」＋複製（執行時讀 repo main 的檔，不另存）；次要連結「自己動手的完整步驟」→ [`docs/HOW_TO_JOIN.md`](HOW_TO_JOIN.md)；外部 AI／AI騎士 的連結、其他意見（開新 Issue）、GitHub 上開著的 `[意見]`／`[牌譜修正]` Issue | GitHub REST |
| 牌譜紀錄 →「有問題的局」 | 問題牌譜（待處理：規則矛盾／來源不一致／疑似重複／黏局／錯誤局；已處理：站長裁定過的局，含裁定不記錄的）＋每局的修正動作：重打紀錄、這局不要記、是同一局、以試算表為準、座位寫錯、其他 | repo main 的 `docs/data/problem_games.json`（每晚 `scripts/public_problem_games.py` 重建：只有局號、座位號碼與記號，沒有名字） |

**網站不收意見**（沒有伺服器金鑰、沒有 OAuth、沒有匿名表單；原本的 `/api/console/suggestions` 不上線）：每個「送意見／修正」按鈕都在新分頁打開 GitHub，用對方自己的帳號送。
- **已經有 Issue**（「站長決定」#301–#307 與之後的；問題牌譜的局號出現在某張開著的「站長決定」Issue 內文裡，例如 #304／#305）：打開那張 Issue，
  畫面上給一段預先寫好的留言讓人複製（GitHub 不能預先帶入留言），例如 `建議：S515 以試算表為準`、`建議：S659 的 3家 其實是 S968 的 5家那位`、`意見：…`。
- **還沒有 Issue**：打開 `https://github.com/l12203685/avalonpediatw/issues/new?template=<表單>&title=…&<欄位 id>=…`，表單欄位先填好（Issue 表單用欄位 id 帶值，不用 `body`）。
  網址超過 7,000 字就不帶最後的長欄位，畫面上改成複製。表單在 `.github/ISSUE_TEMPLATE/`：
  - `feedback.yml`「網站／AI騎士 意見」：標題 `[意見] …`、標籤 `網站意見`；欄位 `area`（網站／AI騎士／百科內容／觀念卡／其他）、`target`、`details`。
  - `game-fix.yml`「牌譜修正」：標題 `[牌譜修正] …`、標籤 `牌譜修正`；欄位 `game_id`、`fix`（重打紀錄／這局不要記／是同一局／以試算表為準／座位寫錯／其他）、`seat`、`note`。
- 預先帶入的只有局號、座位（`N家`）、動作與卡庫原文；座位寫錯不給打字（公開的地方不打名字）。還沒送出的字存在那台裝置（`localStorage`）。

**意見不是裁定**：只有**站長本人帳號（`l12203685`）**、第一行是 `站長裁定：` 的 Issue 留言才算站長裁定（決策秘書轉錄也是用這個帳號貼，〈0.〉）。
別人打了 `站長裁定：` 也只是意見；網站上綠框也只標站長本人帳號的。網站預先寫好的留言開頭有 `站長裁定：` 會被拿掉。

**例行同步怎麼讀**（取代讀主控台 artifact 的 db 與 `/api/console/suggestions`）：
1. 新開的意見 Issue：`gh api 'repos/l12203685/avalonpediatw/issues?state=all&since=<上次>&per_page=100'`，標題開頭 `[意見]`／`[牌譜修正]`（或標籤 `網站意見`／`牌譜修正`）、`created_at` 晚於 scratchpad `console_gh_state.json` 的 `feedbackChecked` 的。
2. 既有 Issue 的新留言：照〈0.〉掃「站長決定」Issue（`issues/comments?since=`），加上第 1 步那些意見 Issue 的新留言；不是站長本人的留言就是意見。
3. 處理：`[牌譜修正]` → 併進那一組的問題牌譜「站長決定」Issue（留言連結、勾選清單加一行；沒有就開新的 `[站長決定]`），站長裁定後照〈4.〉寫 `game_db_corrections.json`（座位寫錯 → `player_aliases.json` 的 splits），再回覆並關閉那張 `[牌譜修正]`；
   `[意見]` 的 `area: 觀念卡` → 收成 `concepts:apply` 的編輯檔，站長裁定（或站長原本就說過的規則）後開 PR；其他 → 照〈回饋〉整理（整體印象 → 局面 → 假設），在 Issue 回覆一句收到與下一步。
   「站長決定」Issue 底下的別人留言（`建議：S515 以試算表為準` 那種）→ 整理進下一次問站長的題目，不直接照做。
4. 公開 repo：Issue 本來就公開；玩家暱稱可以留著（站長 2026-12-03 同意），有人寫了真實姓名或登入帳號，請對方拿掉（或站長／Claude 編輯那則）。整理時只寫局號與座位。
5. 最後把 `console_gh_state.json` 的 `feedbackChecked` 改成這次開始掃的時間。

主控台 artifact 的 db 在網站版上線、站長確認刪除前照舊讀（〈0.〉〈4.〉）；兩邊有同一題時以比較新的為準。

## 1. 來源

完整的來源與衍生檔清單在 [`docs/architecture/sources.json`](architecture/sources.json)；主控台用到的是這些：

| 領域 | repo 裡的檔（正本或從正本產生） | 誰寫 | 主控台看到的 |
|---|---|---|---|
| 牌譜（實戰） | `packages/server/sheets_cache.json`、`games_cache.json`（試算表牌譜分頁） | `generate_cache.py`（每晚） | 問題牌譜、牌譜數量 |
| 牌譜（Discord／模擬瓦） | `packages/server/records_cache.json` | `discord_records_export.py`（每晚） | 同上 |
| 牌譜總庫 | `packages/server/game_db.json`、`docs/data/game_db_report.md` | `game_db.py`（每晚，讀上面兩個檔） | 同上 |
| 站長更正 | `packages/server/game_db_corrections.json` | console:apply（站長的裁定） | 套用後問題消失 |
| 玩家別名／拆分 | `packages/server/player_aliases.json`（`aliases` 合併、`splits` 同名不同人） | console:apply（站長的裁定） | 同名不同人候選（`name_collisions.json`） |
| ProAvalon（外部） | `packages/server/proavalon_games.json` | 預設不進總庫（2026-11-18） | 不顯示（`--with-proavalon` 才有） |
| 百科文章 | `packages/server/wiki_data.json` | 人工／PR | 文章清單 |
| 觀念卡 | `packages/server/src/bots/threads/concepts.json` | `concepts:apply`（docs/CONCEPTS.md） | 觀念卡 |
| Threads 題庫 | `packages/server/sim_bank.json` | `buildSimBank.ts`（每晚，讀 `game_db.json`） | 一週草稿 |
| Threads 選題 | `packages/server/threads_picks.json` | console:apply | 一週草稿、選局頁 |
| Threads 正式發開關 | `packages/server/threads_live.json` | console:apply | 開關狀態 |
| Threads 貼文／留言格式 | `packages/server/threads_template.json`（沒有就用內建格式） | console:apply | 範本編輯、草稿 |
| Threads 第一則留言 | `docs/threads/comments/<日期>.md` | Claude 寫、PR | 草稿的留言 |
| Threads 發文狀態 | `threads-state` 分支（`state/<日期>.json`、圖） | `threads-publish.yml` | 已發出（frozen） |

## 2. 每天的流程（台北時間）

| 時間 | 流程 | 寫什麼 |
|---|---|---|
| 03:17（伺服器觸發） | `import-discord-records.yml` | Discord 牌譜貼文匯入試算表的 Discord匯入 分頁 |
| 匯入成功後（約 03:45 完成） | `refresh-analysis-cache.yml` | `generate_cache.py` → `discord_records_export.py` → `game_db.py`；有變動才 commit 到 main，並觸發伺服器重新部署 |
| 整併成功後；每小時 :07 備援 | `threads-publish.yml` | 讀 main 的 `threads_live.json`、`threads_picks.json`、`threads_template.json`、留言檔；試跑或正式發，狀態寫 `threads-state` |
| 每天（Claude 同步） | **console:apply → console:export** | 先把主控台 db 的編輯寫回 repo（PR），合併後從 main 匯出、重新發佈主控台 |

**每天早上同步時順便看模擬瓦的玩家回饋**（2026-11-26）：主控台讀不到 Discord，所以只看公開的 `/api/bots/status`（只有數字）：
`simulation.counts.feedback` = `{ recorded, bad, flaggedGames }`（記下幾則、幾則說爛局或紀錄有問題、幾局被 2 位以上說爛局）、
`feedback.simFeedback.sent`（轉到管理員頻道幾則）。數字不是 0 就在同步摘要裡寫一行，提醒站長去「大劍管理員」看 `🎲 模擬瓦回饋` 那幾則（原文和題號只在那裡，不進 repo、不進主控台）；
`flaggedGames > 0` 時寫明「有局被 2 位以上說爛局，要不要加進 `sim_bank_exclude.json` 等站長決定」。計數重啟（每次部署後端）就歸零，所以要在當天看。

**同一次同步也看網站房間聊天裡的遊戲內回饋**（站長 2026-11-26「遊戲中的對話你也記得讀取並學習 有可能是玩家對你玩法的反饋」）：
`/api/bots/status` 的 `feedback.inGame`（`capturedGames`、`flagged`、`forwarded`、`throttled`、`sheet.rows`）；完整的在私人試算表「遊戲內回饋」分頁，
Drive 連接器讀得到就把每一局（分頁一局一列、整段對話）整理成「整體印象 → 相關的局面／決策 → 要測的假設」寫進 `docs/ai/optimization_loop.md`〈遊戲內回饋 → 待測清單〉（只寫改寫後的話，不引原話、不寫名字），
讀不到就在摘要寫數字、請站長匯出那個分頁。原文不進 repo、不進主控台。湖中宣告只打在聊天裡被讀到的次數是 `lakeChatDeclare.declared`（只看，不用處理）。

**同一次同步也看練習局的整局回饋與「被針對」**（站長 2026-11-26「如果你在練習局發現被針對 也要學起來」）：`/api/bots/status` 的 `practice.exploitAsks`
（`shown`、`answered`、`withText`、`followUpAsked`、`followUpAnswered`、`wholeGame`、`skipped`、`autoFlagged`、`autoFlagRules`、`choices`、`saved`、`saveFailed`）；完整的在私人試算表「練習被針對」（一則一列，玩家寫的整局描述＋追問的回答）和
「練習決策紀錄」（同一個追蹤碼，那局每個百科AI 決策）兩個分頁。讀得到就照 `docs/ai/optimization_loop.md`〈練習被針對 → 剝削回合與待測清單〉
整理、2 局以上的交給剝削回合（第 86 回合）；讀不到（Drive 連接器只拿得到第一個分頁）就在摘要寫數字，
並建議站長匯出兩個分頁，或設 `PRACTICE_EXPLOIT_SHEET_ID` 讓它在另一份試算表當第一個分頁。玩家寫的字不進 repo、不進主控台。

**回饋一律當成「一整局／一種打法的描述」來讀**（站長 2026-11-26：「百科AI 的問題回饋有時候是一個整體 而不是單一個決策點 所以之後你接受回饋的方式應該是用描述性跟對話性的方式 開放式的」）：
08:00 同步和每天的例行整理，不論是 `/意見`、模擬瓦回饋、遊戲內回饋（一局一段對話）、練習局整局回饋或「這步怪怪的」，每一則都整理成
**「整體印象 → 相關的局面／決策 → 要測的假設」**，不切成單一個決策點；回饋看不懂時在 Discord 那則回饋的討論串**最多回一個**開放的追問
（「從哪一局開始覺得不對？」「你覺得它應該怎麼打？」），不連問、不引導、不點名（`docs/COMMUNITY_FEEDBACK.md`〈回饋當成「一整局／一種打法的描述」來讀〉）。

同步的順序固定是「先 apply、再 export」：export 只反映 main 上已經有的東西，所以 apply 的 PR 合併前，主控台會同時顯示「站長已裁定（db）」和「main 還沒套用（鏡像）」，這是對的狀態，不要在主控台裡把它抹平。

## 3. 主控台鏡像：`console:export`

```
pnpm --filter @avalon/server console:export -- --out <repo 外面的資料夾> [--date YYYY-MM-DD] [--state-dir <threads-state 的 clone>]
```

程式：`packages/server/scripts/consoleExport.ts`（文章、觀念卡、草稿、manifest）＋ `packages/server/console_export.py`（牌譜總庫是 Python）。
只讀這份 checkout（含 git 歷史），不連網路、不需要憑證。`--out` 不能在 repo 裡面（程式會拒絕）：問題牌譜含試算表原文，只給私人主控台。

| 檔 | 內容 | 主控台用在 |
|---|---|---|
| `problem_games.json` | 問題牌譜：`games`（id、分組、問題、規則、細節、選項、網站連結、來源標籤）＋ `records`（每一局每個來源的 DC 牌譜格式文字，試算表另附原文） | 問題牌譜分頁（取代手工的 `problem_records.json` 與 db 的 `games` 內容欄） |
| `game_counts.json` | 依種類／狀態的局數、錯誤局、問題分組數、「要注意」計數；`dbVersion` = commit；`gameDbInSync` | 牌譜數量（`meta/gameCounts`） |
| `concepts.json` | 觀念卡庫照抄；沒有卡庫時 `available: false` | 觀念卡 |
| `wiki_index.json` | 每篇文章的 id、標題、分類、章節（錨點與深連結）、網址、最後修改的 commit／日期 | 文章同步 |
| `week_drafts.json` ＋ `week_drafts/*.png` | 從 `--date` 起 7 天：貼文、第一則留言、圖、`parts`（範本佔位符的內容，都是字串）、`type`（題型 `{ kind, name }`，#89 的 `draft.parts.type`）、`frozen`；實際套用的範本與佔位符說明 | 一週草稿、範本編輯 |
| `name_collisions.json` | 同名不同人的候選（`name_collisions.py`）：`candidates`（規則 `a1`／`a2`／`b`、可信度、名字、局號、每群的日期／分類／Discord 標籤／牌友數、理由）＋每筆的 `suggested`（`nameSplits/<id>` 建議文件，見〈4. 編輯佇列〉）；`counts` 各規則的名字數與局數；`dbVersion` = commit。**這個檔的內容就是名字，一律含名字** | 同名不同人分頁（主控台頁面由站長另外做） |
| `manifest.json` | `sourceSha`（來源 commit，同 `source.sha`；另有 `dirty`）、`generatedAt`（產生時間，ISO、UTC）、每個檔的數量、注意事項 | 頁首「鏡像自 main @sha」與右上角的時間戳記 |

問題牌譜的分組（照 2026-11-17 第一版整理腳本移植，`test_console_export.py` 鎖住跟舊腳本一致）：
`excluded` 錯誤局 → `error` 規則錯誤 → `conflict` 來源不一致 → `dup` 疑似重複 → `stuck` 第 N、N+1 局黏在一起；一局只列在第一個符合的分組。
`problem_games.json` 預設不輸出玩家名字；`--names` 才在 `records` 加座位暱稱（只給私人主控台）。`name_collisions.json` 一律有名字（`--out` 本來就必須在 repo 外面）。

同名不同人的規則（`packages/server/name_collisions.py`，讀 `games_cache.json`，名字已套用別名與拆分；百科AI 局不算）：
`a1` 同一局兩個座位同名（確定：一個人不能坐兩個位置，多半是座位打錯，真的兩人同名才拆）→
`a2` 同一天、同分類、同場次的兩桌都有這個名字，兩桌共同的名字少於 6 個（很可能：資料沒有時刻，場次是各紀錄者自己數的；Discord 發文時間是上傳時間，常常一次補貼好幾局，不能當開局時間）→
`b` 這個名字的局分成幾群，群與群之間沒有任何共同的牌友（要人看；每局至少列了 5 個其他名字才算）。
建議的 `as` 是「名字（2）」「名字（3）」…（沒被用過的），`b` 建議把最大群以外的每一群各拆成一個人，`a2` 建議兩桌裡跟這個名字平常的牌友比較不重疊的那一局，`a1` 建議第二個座位（`seat`）。
公開的 `docs/data/game_db_report.md` 只有各規則的數量（`game_db.py` 每晚寫），名字只在這裡。

主控台另外還讀 `candidates.json`、`games.json`（`threads:candidates` 產生）和 `players.json`，這三個還沒併進 console:export。

發佈：Claude 把 `--out` 的檔案用 artifact 的 `files` 跟主控台頁面一起發佈（同一個網址）；主控台 db 裡的內容欄（例如 `games` 的問題文字）以鏡像檔為準，db 只留站長的回答與狀態。

**每一次同步或重新發佈主控台，兩個時間都要更新**：重新跑 `console:export`（`manifest.json` 的 `generatedAt`、`sourceSha` 跟著換），
並把 db 的 `meta/summary.updatedAt` 寫成同一次同步的時間。主控台右上角的時間戳記顯示這兩個裡比較新的那個；只更新其中一個，
另一個就會停在舊的時間，看起來像沒同步（2026-11-18 就發生過 `meta/summary.updatedAt` 沒更新、戳記停住）。

## 4. 編輯佇列：`console:apply`（合約）

主控台 db 裡每一筆站長的編輯都照下表寫回 repo。共同規則：

- **誰套用**：Claude（每天同步時，或站長說「套用」時）。程式化的 applier 一種一種補；還沒有程式的就由 Claude 照表手動改檔。
- **怎麼進 main**：一律開 PR（分支 `claude/console-apply-<日期>`），標題寫套用了哪幾筆；PR 合併才算套用。不直接推 main。
- **回寫主控台**：合併後在那筆 db 文件寫 `appliedSha`（main 的 commit）與 `appliedAt`；被拒絕或不能套用的寫 `applyError`（原因）。下一次 export 的 `manifest.source.sha` 包含 `appliedSha`，主控台就能顯示「已進 main」。
- **冪等**：同一筆編輯套兩次結果一樣（以 db 文件的 id 當鍵）；套用前先讀 repo 現況，已經一樣就只回寫 `appliedSha`。
- **隱私**：寫進 repo 的只有座位、牌譜記號、id、日期與站長的裁定說明；不寫聊天內容或憑證（repo 是公開的）。玩家暱稱可以寫（站長 2026-12-03 同意：是匿名暱稱，百科本來就公開）；別名與拆分（同名不同人）仍集中寫在站長的 `packages/server/player_aliases.json`。

| 編輯（主控台 db） | 寫到 repo 的哪裡 | applier | 套用後怎麼確認 |
|---|---|---|---|
| 問題牌譜裁定：`games/<id>` 的 `answer`／`answerText`／`correctedRecord`、`decisions/<id>` | `packages/server/game_db_corrections.json`：`set`（只能改 config、rounds、lakes、assassination、outcome；重打整局要五欄都給）或 `exclude`（ASSASSIN_TEAMMATE、FORCED_NOT_RUN；「這局不要記」＝OWNER_EXCLUDE）或 `duplicateOf`（「是同一局」：鍵是不算的那一筆，值是為準的那一筆，例如重複貼的 Discord 貼文、「以試算表為準」時的 Discord 貼文），附 `by`、`date`、`note`；再跑 `python packages/server/discord_records_export.py --merge-only`（duplicateOf 也從網站清單拿掉）與 `python packages/server/game_db.py` 重建清單、總庫與報告 | Claude 手動（`game_db.py` 的 `apply_corrections` 會驗證欄位） | 下一次 export 的 `problem_games.json` 不再列這一局 |
| 「我在來源改好了」：`fixes/<id>` 的 `owner_fixed` | 不改 repo：等每晚的快取更新從試算表／Discord 讀到新版 | 每晚 workflow | export 後那一局消失；還在就回寫 `applyError` |
| Threads 正式發開關：`meta/threadsLive`（liveFrom、paused） | `packages/server/threads_live.json` | Claude 手動（檔案格式見檔內 note 與 docs/THREADS.md〈自動發佈〉） | `threads-publish.yml` 的閘門摘要 |
| 貼文／留言格式：`meta/postTemplate` | `packages/server/threads_template.json`（`post`、`comment`、`updatedAt`；要通過 `template.ts` 的 `validateTemplate`） | Claude 手動 | export 的 `week_drafts.json` 的 `templateSource` 變成 `file` |
| 選題：`picks/<日期>` 的 `exerciseId` | `packages/server/threads_picks.json` 的 `picks` | Claude 手動 | export 的那一天 `exerciseId` 變成選的題號 |
| 草稿：`drafts/<日期>` 的 `commentEdit` | `docs/threads/comments/<日期>.md`（格式見那個資料夾的 README） | Claude 手動 | export 的 `commentSource` 變成 `file` |
| 草稿：`drafts/<日期>` 的 `postEdit`、`note` | 沒有對應的檔：貼文是產生的。改成選題、範本或程式的修改再套用；做不到就回寫 `applyError` | Claude 判斷 | — |
| 觀念卡編輯 | `packages/server/src/bots/threads/concepts.json` | `concepts:apply <edits.json>`（格式與驗證見 [docs/CONCEPTS.md](CONCEPTS.md)；`concepts:export` 另給每張卡的待複查旗標與章節目錄） | export 的 `concepts.json`、`concepts:check` 待複查 0 |
| 玩家別名：`aliasDecisions/<key>` | `packages/server/player_aliases.json` | Claude 手動 | 每晚的快取更新合併那位玩家 |
| 同名不同人：`nameSplits/<id>`（`status: 'confirmed'`；每天 08:00 的例行同步套用） | `packages/server/player_aliases.json` 的 `splits`：在 `name` 那一筆（沒有就新增）加一條規則 `{"as": as, "games": games}`，有 `seat` 就帶上，`note` 寫 `nameSplits/<id>` 與站長的說明；格式與驗證見 docs/stats/two_stage_outcome.md〈玩家別名〉的「拆分」。再跑 `python packages/server/generate_cache.py --compare`（本機）確認那幾局改算 `as`、守門通過 | Claude 手動（`parse_player_splits` 會驗證） | 下一次 export 的 `name_collisions.json` 不再列這一筆（那幾局已是 `as` 的名字）；報告〈同名不同人〉的「已拆開」局數 |
| 收件匣：`items/<id>` 的 `reply`、`status` | 看內容：多半是開 issue 或 PR | Claude 判斷 | 回寫 `appliedSha` 或關聯的 PR |
| GitHub「站長決定」Issue 的 `站長裁定：` 留言（2026-12-02 起） | 看題目：照那張 Issue 的 `decision_id` 找到上面對應的一列，照那一列寫回 repo | Claude（例行同步） | 在 Issue 回覆 PR／commit 並關閉；主控台文件記 `githubIssue` 與 `appliedSha` |

`nameSplits/<id>` 的文件格式（站長確認拆分；id 是 `name_collisions.json` 給的 `ns_<12 hex>`，同樣的名字＋局號＋座位每次匯出都是同一個 id，所以已經回答過的不會重複出現）：

```json
{
  "name": "牌譜上的名字（戰績顯示的那個）",
  "games": ["S572", "D1b044c559d"],
  "as": "另一個人的名字",
  "status": "pending",
  "seat": "0",
  "rule": "b",
  "reason": "為什麼懷疑（匯出時帶的，給站長看）"
}
```

- `name`、`games`（局號：`S` + 流水號、`D` + Discord匯入編號；站長也可以改成 Discord 貼文編號）、`as`、`status` 必填；`seat` 只有同一局兩個座位同名時才有；`rule`、`reason` 是匯出帶的說明，套用時不寫進 repo。
- `status`：`pending`（匯出的建議，還沒看）→ 站長改成 `confirmed`（是兩個人；`as` 和 `games` 可以先改）或 `rejected`（是同一個人，不拆）。只有 `confirmed` 會被套用；`rejected` 留在 db，下次匯出同一個 id 時主控台就知道已經回答過。
- 套用後照共同規則回寫 `appliedSha`／`appliedAt`（不能套用的寫 `applyError`，例如 `as` 是某個別名的舊寫法）。
- 隱私：`player_aliases.json` 是站長的檔，名字只寫在那裡；PR 標題與內文、commit 訊息只寫「拆分 N 筆」與局號，不寫名字。

主控台唯讀、由 Claude 同步時照 repo 寫的：`meta/gameCounts`（＝ `game_counts.json`）、`meta/summary`、`posted/<日期>`（＝ `threads-state` 的發文紀錄）。

### 寫入規則：不蓋掉站長打的字（2026-12-02）

站長 2026-11-20 在 `decisions/eval-human-vs-selfplay` 寫：「我前面原本有輸入很多內容好像被蓋掉了」。
查到的原因在主控台頁面：回覆框每次都是空的，按「送出」會用新打的字**整欄取代** `answerText`，之前送過的字就沒了；
另外處理完（`done`）的卡會收起來，還沒送出的字跟著看不到。2026-12-02 起頁面和例行同步都照下面的規則：

- **站長的欄位只由頁面寫**（`answer`、`answerText`、`correctedRecord`、`reply`、`note`、`postEdit`、`commentEdit`、`text`、`tags`、`status` 的回答值、`exerciseId` 等）。
  Claude 同步只寫自己的欄位：`handledAt`、`syncedAt`、`appliedSha`、`appliedAt`、`appliedNote`、`applyError`、`syncError`、`resolution`、`answer`（收件匣 `items` 的 Claude 處理說明）、`githubIssue`，以及把 `status` 改成 `done`／`applied`／`noted`。
- **Claude 寫主控台 db 一律用 `update`（只帶自己的欄位）＋ `if_version`**（ArtifactData 的 `update`／`batch`，帶讀到的 `version`）。
  不對已經存在的文件用 `set`；版本對不上就重讀、重做，不硬寫。不刪文件。
- **頁面**：回覆（`answerText`）只往後加（「（M/D HH:mm 補充）」接在原本的後面），送出前先讀最新的那份；
  整欄取代的欄位（`correctedRecord`、`items.reply`、`drafts` 的意見、`aiReview.text`）送出前比對「開始改時的值」，別的分頁或裝置改過就不寫、顯示「儲存失敗」、字留著；
  已存在的文件只用 `update`；還沒送出的字存在那台裝置的 localStorage，重新整理還在；處理完的卡如果還有沒送出的字，不收起來。每張卡顯示「已儲存 hh:mm」／「儲存失敗」／「還沒送出」。
- **頁面原始碼不在 repo**：正本是已發佈的主控台 `index.html`。重新發佈（例行同步的 root＋files）前，先用 Artifact `read` 拿線上最新版當底，
  只換資料檔；不要拿舊的本機副本蓋回去，不然上面的修正會被還原。
- 例行同步判斷「站長有新編輯」以 `answeredAt`／`repliedAt`／`correctedAt`／`updatedAt` 晚於 `handledAt`／`syncedAt`／`appliedAt` 為準（同〈0.〉）；同一題的 `answerText` 變長了，要讀新加的那一段。

## 5. 驗證

- `python packages/server/test_console_export.py`：牌譜這一半在 fixture 上跟舊整理腳本一致、重跑一字不差、fixture 的名字欄位是空的。
- `python packages/server/test_name_collisions.py`：同名不同人的三條規則、建議文件的格式與 id、公開報告只有數量。
- `pnpm --filter @avalon/server exec vitest run src/__tests__/ConsoleExport.test.ts`：文章清單、最後修改的 commit、觀念卡、manifest；整支程式重跑一字不差、拒絕把輸出寫進 repo。
- `pnpm --filter @avalon/server type-check:scripts`：匯出程式的型別檢查（`scripts/` 不在 `tsc --noEmit` 的範圍）。
