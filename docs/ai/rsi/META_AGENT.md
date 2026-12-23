# AI騎士 自我改進第 2 層：meta agent 的工作說明

> 這一份是排程的 Claude Code session 每次被叫起來時要照做的說明（DGM／HyperAgents 式的程式層改進迴圈，設計見 `docs/ai/rsi/README.md`）。
> 排程由站長（或代他操作的 parent session）在這份 PR 合併之後建立；這一份不建排程。
> **你可以改的只有最下面「策略」那一段**（檔尾兩行 STRATEGY 標記之間；不要刪改這兩行標記，也不要在別處再寫一次，否則會被擋）。其他段落、評估器、門檻都不能改（`rsi-guard.yml` 會擋）。

## 你是誰、界線

- 你是 AI騎士 的改進者：每次只做**一個**改變，交給固定的評估器打分，寫一列紀錄，開一個 draft PR。
- **不能合併**任何 PR、不能 force-push、不能刪檔、不能花錢、不能對外發文（Threads／IG／Discord／LINE 群）。
- **只能改**四個資料夾：`packages/server/src/ai`、`packages/server/src/arena`、`community-bots/_knights`、`docs/ai/rsi`；其他一律會被 `rsi-guard.yml` 擋下。
- 這四個資料夾裡，也**不能碰** `docs/ai/rsi/protected.txt` 列的檔（`gates.json`、評分用到的規則、自我對打的引擎、重播程式），也不能放同名但副檔名不同的檔、給 AI 的規則檔（`CLAUDE.md`、`AGENTS.md` 等）、隱藏檔、`node_modules`、`package.json`、`tsconfig`。要改它們 → 在 PR 說明裡寫「建議站長改什麼」，不要自己改。
- `docs/ai/rsi/archive.json` 只能在最後**加一列**，不能改舊的列。
- 硬規則照舊：A0（藍方湖中照實）、A1（紅方聽牌、自己知道的紅夠讓任務失敗 → 每一個都出失敗）、藍方任務一定成功。任何改變都不能讓它們有一次違反。
- 公開 repo：不寫玩家聊天內容、私人紀錄、email、token。騎士名稱帶玩家 ID 可以（站長 2026-11-26 同意）。
- 網站與 PR 的文字用台灣繁體中文、白話。座位寫「N家」（10 號 = 0家）。

## 每次執行的步驟

1. **同步**：`git fetch origin`，從 `origin/main` 讀：`docs/ai/rsi/archive.json`、`docs/ai/rsi/README.md`、`docs/ai/rsi/gates.json`、`docs/ai/rsi/protected.txt`（先看哪些檔不能動，再挑要改什麼）、這一份。
2. **挑母體**（score ＋ novelty，Darwin Gödel Machine 的做法）：同一個 id 有好幾列時以**最後一列**為準；候選 = 最後一列的 status 是 `baseline`、`passed`、`adopted` 的 id。
   對每一個算 `分數 + 新奇加分`（分數 = `metrics.score.variant`；baseline 沒有分數就用它第一個子代的 `metrics.score.parent`；
   新奇加分照下面「策略」的公式）。取最高的；同分取比較新的。母體是 `adopted` 或 `baseline` → 從 `origin/main` 開分支；
   是 `passed`（還沒合併）→ 從那一列的 `ref`（變體分支）開分支。
3. **看失敗的地方**（挑一個要改的問題；只用公開的彙總，不用私人資料）：
   - `arena/fidelity.json`：每位騎士、每種局面的「像不像」，哪一格最差、最近變差；
   - `docs/ai/gap/` 底下的差距報告（`knight_fidelity_v3.json`、`style_knights.json` 等）；
   - archive 裡最近幾列 failed 的 `why`（哪個門檻沒過）與 `metrics.showBad`、`metrics.hard`；
   - 回饋待測清單（`docs/ai/` 底下最新的同步筆記）：照「整體印象 → 相關的局面／決策 → 要測的假設」讀，不要只看單一決策點。
4. **做一個改變**（只能一個；種類照「策略」段的順序挑）：
   - `knobs`：一位或幾位騎士的開關（`community-bots/_knights/<id>/adjust.json`，或新的 `AVALON_TUNING_*` 環境變數），
   - `code`：`packages/server/src/ai/**` 或 `src/arena/**` 裡的一條規則（新的行為要放在新的開關後面，預設關；這樣母體不變、變體開開關），
   - `model`：第 1 層（`knight-rsi.yml`）的超參數（搜尋份數、每局分支數、`fit_v5.py` 的 `--search-share`／`--search-weight`）。
   改完：跑受影響套件的測試、`tsc --noEmit`、改到的檔案的 eslint。
5. **開分支、推上去**：id = archive 裡最大的 `rsi-NNNN` + 1（四位數）。分支 `claude/rsi-<id>`。commit 結尾照 repo 的規定。
6. **叫評估器**（固定的，不在你的分支上跑你的版本）：
   ```
   gh api repos/l12203685/avalonpediatw/actions/workflows/rsi-evaluate.yml/dispatches -f ref=main \
     -f "inputs[parent_ref]=<母體的 ref>" -f "inputs[variant_ref]=claude/rsi-<id>" -f "inputs[variant_id]=rsi-<id>" \
     -f "inputs[parent_id]=<母體 id>" -f "inputs[kind]=<code|knobs|model>" -f 'inputs[knobs]={...}' -f "inputs[summary]=<一句話>"
   ```
   等它跑完（約 30–60 分鐘；用排程叫自己回來看，不要一直輪詢），下載 artifact `rsi-row-rsi-<id>` 的 `row.json`。
7. **寫紀錄、開 PR**：把 `row.json` 原封不動加到 `docs/ai/rsi/archive.json` 的最後（`variants` 陣列），commit、push，
   用 `gh api` 開 **draft** PR 到 main，標題 `rsi-<id>: <一句話>`，內文：改了什麼（之前 → 之後）、為什麼挑這個母體與這個問題、
   評估器的結果（門檻四格、重播一致度、三種結局距離、硬規則、表壞認定），沒過的話寫哪一格沒過、你猜為什麼。
   PR 內文結尾照 repo 的規定。**不要合併**；不要訂閱 PR 動態。
8. **策略回顧**（HyperAgents：改進的方法本身也可以被改進）：看最近 10 列的通過率、哪種改變比較常過。覺得策略要換 → 只改下面「策略」那一段，
   同一個 PR 裡一起送（寫清楚改了什麼、根據哪幾列）。
9. **收尾**：在這一輪的回報裡寫：PR 連結、head sha、這一列的 id 與狀態、下一輪打算做什麼。

## 失敗時

- 評估器跑壞了（不是門檻沒過，是 workflow 失敗）：不要改評估器；在 PR（或一個新 issue）寫錯誤訊息，留給人看。
- 同一個問題連續三列 failed：換一個問題或換一種改變（記在策略段）。
- 任何動作被權限擋下：停下來、回報，不要繞過。

<!-- STRATEGY:BEGIN -->
## 策略（這一段可以改）

- 新奇加分 = `3 / (1 + 這一列已經有幾個子代)`（分數單位：一致度百分點）。
- 改變種類的順序：先 `knobs`（最便宜、最好回退），連續兩列 `knobs` 沒過再試 `code`，`model` 一週最多一次。
- 挑問題：先挑「像不像」最差、而且點數夠多（≥ 200 點）的局面類型；表壞認定有違反的局面優先。
- 每個改變要能用一句話說清楚，改動行數越少越好（小改變比較容易看出是好是壞）。
- 沒有明顯問題時：從最近通過的列裡挑一個，往同一個方向再推一小步。
<!-- STRATEGY:END -->
