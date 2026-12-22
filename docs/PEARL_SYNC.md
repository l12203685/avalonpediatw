# 珍珠同步（貓腳印 LINE 群組）

2026-12-17 起。阿瓦隆伺服器上的第二組、完全獨立的 LINE 頻道。舊的珍珠 bot 住在 edward-listen-bot（桌機 WSL＋tunnel），
2026-06 阿瓦隆搬上 Render 後沒人接手，貓腳印從此沒有同步也沒有紀錄。程式在 `packages/server/src/bots/pearl/`。

## 做什麼

- **LINE → 私人試算表（主要）**：貓腳印群組每則訊息約 1 秒內寫進 `PEARL_LOG_SHEET_ID` 的「訊息紀錄」分頁：
  時間(+08)、來源、說話的人、類型、內容（文字原文；貼圖、圖片等寫 `[貼圖]`、`[圖片]`）、使用者 ID、訊息 ID。收回也記一列。
  寫失敗就留著重試（5 秒、30 秒、2 分、之後每 10 分鐘），順序不變；LINE 重送同一事件不會重複寫。關機前會先寫完。
- **LINE → Discord（選填）**：設了 `PEARL_DISCORD_WEBHOOK_URL` 就用說話者的名字發到貓腳印頻道（圖片會一起轉）；
  沒設 webhook 但有 `PEARL_DISCORD_BOT_TOKEN` 就由珍珠 bot 發。
- **Discord → LINE（選填）**：設了 `PEARL_DISCORD_BOT_TOKEN`，貓腳印伺服器每個公開頻道裡真人的訊息都推到群組，#chat-chat 以外的頻道前面加「[#頻道]」（吃 LINE 每月免費推播額度），也寫進試算表。上鎖的私人頻道不推也不寫。LINE 進來的訊息只到 #chat-chat。試算表第 8 欄「頻道」記 Discord 頻道名稱，LINE 的列寫 LINE。
  bot 和 webhook 發的訊息不轉，不會繞圈。

- **Discord 舊訊息一次匯入（2026-12-17）**：有 `PEARL_DISCORD_BOT_TOKEN` 時，bot 連上後自動把伺服器每個公開文字頻道從第一則開始、
  每次 100 則依時間先後寫進「Discord歷史」分頁（欄位同上；舊同步機器人轉貼的 LINE 訊息類型標「轉貼」）。
  「匯入狀態」分頁一個頻道一列（完成／進行中／私人略過／無權限）；中途重開機從記下的最後一則接著拿，之後新開的頻道下次開機自動補。
  要重跑某個頻道：刪掉「匯入狀態」那一列再重新部署。進度看 `/api/bots/status` 的 `pearl.history`。

只收 `PEARL_LINE_GROUP_ID` 這個群組；其他群組、私訊都略過。不在群組裡回話、沒有指令。
console 紀錄和 `/api/bots/status` 的 `pearl` 區塊只有開關、數字和錯誤代碼，**沒有內容、名字或 id**。

## 變數

| 變數 | 必填 | 去哪拿 |
|---|---|---|
| `PEARL_LINE_CHANNEL_ACCESS_TOKEN` | 是 | LINE Developers → 珍珠的 Messaging API 頻道 → Messaging API → Channel access token（long-lived，Issue／Reissue） |
| `PEARL_LINE_CHANNEL_SECRET` | 是 | 同一頻道 → Basic settings → Channel secret |
| `PEARL_LINE_GROUP_ID` | 是 | 貓腳印群組 id（C 開頭） |
| `PEARL_LOG_SHEET_ID` | 是 | 私人試算表網址 `/d/` 和 `/edit` 中間那段；試算表要分享給 `GOOGLE_SERVICE_ACCOUNT_JSON` 的服務帳號 email（編輯者） |
| `PEARL_DISCORD_WEBHOOK_URL` | 否 | Discord 貓腳印頻道 → 編輯頻道 → 整合 → Webhook → 新 Webhook → 複製網址 |
| `PEARL_DISCORD_BOT_TOKEN` | 否 | Discord Developer Portal → 珍珠 bot 的 Application → Bot → Reset Token；同頁打開 Message Content Intent |
| `PEARL_DISCORD_CHANNEL_ID`、`PEARL_DISCORD_GUILD_ID`、`PEARL_CALENDAR_ID` | 否 | 不設就讀「語音設定」分頁的 `discord_channel_id`、`discord_guild_id`、`calendar_id` |
| `PEARL_LINE_WEBHOOK_URL` | 否 | 預設 `RENDER_EXTERNAL_URL` + `/webhook/line/pearl` |
| `PEARL_LINE_WEBHOOK_AUTOSET` | 否 | 預設開；`false` 只回報不改 |

四個必填少一個 → 整組不啟用：不掛 `/webhook/line/pearl`、不連 Discord、不碰 LINE 的 webhook 設定。阿瓦隆的同步完全不變。

## 啟用步驟

1. 試算表：建一份私人試算表，分享給服務帳號 email（編輯者）。分頁會自動建。
2. LINE：珍珠頻道的 Messaging API 設定裡打開 **Use webhook**，關掉自動回應訊息；珍珠 bot 要還在貓腳印群組裡。
3. 群組 id 不知道的話：先填其他三個和一個暫時的值，在群組講一句話，`/api/bots/status` 的 `pearl.stats.otherSource` 會加一（id 不印出來）；
   或從舊的 `訊息月檔.jsonl` 找 g24 的 group id。
4. 在 Render 填變數、重新部署。webhook 網址會自動登記到珍珠頻道（和阿瓦隆一樣每 6 小時重查），
   `/api/bots/status` 的 `pearl.webhook.verified` 變 true 就通了。

## 和阿瓦隆的關係

- webhook 對齊用同一套邏輯（`reconcileLineWebhookEndpoint`），但狀態各自存；`line.webhook` 只代表阿瓦隆頻道，CI 的 `verify-line-webhook.yml` 不受影響。
- 珍珠 Discord bot 是另一條連線，和阿瓦隆 bot 互不相干。

## 一對一語音指令（2026-12-18，`voice.ts`）

站長加珍珠 bot 為好友後，一對一傳 LINE 語音：

1. 原始音檔（m4a，不轉檔）和逐字稿 `.txt` 存進 Drive「四季聲音樣本」，檔名 `yyyymmdd_HHMMSS`（台北時間）。
2. `GEMINI_API_KEY` 有設就轉繁中逐字稿；開頭是指令詞（待辦、完成、待辦清單、今天、明天、吃什麼、說明）就當打字的指令跑，回覆結果；不是指令就回「已存：逐字稿」。
3. 每則語音都在 Drive「四季收件匣」寫一份收件匣檔（`orchestration/inbox/README.md` 格式），由桌機分派給對應的 AI。

只收試算表「語音設定」分頁 `owner_line_user_id` 那個人；別人的私訊、群組裡的語音都不處理（群組照舊只記一列 `[語音]`）。

試算表分頁：

| 分頁 | 內容 |
|---|---|
| `語音設定` | A 欄鍵、B 欄值：`owner_line_user_id`（U 開頭）、`webapp_url`（Apps Script 網頁應用程式 `/exec` 網址）。不放程式碼，因為 repo 是公開的。 |
| `語音設定`（續） | Discord 與日曆的 id、兩位成員的代號和名字（`owner_*`、`partner_*`）、指令分類 `filter_categories`。欄位說明見 `bots/pearl/settings.ts`；開機後讀一次，改了要重新部署。 |
| `語音紀錄` | 自動建。每則一列，帶一次性 nonce，狀態「待存」→ Apps Script 存好改「已存」並填連結。 |

存檔：服務帳號沒有 Drive 空間，伺服器把音檔、逐字稿和 nonce POST 給站長的 Apps Script 網頁應用程式（以站長身分執行）。
它只收「語音紀錄」裡狀態「待存」、10 分鐘內、nonce 對得上的那一列，用過就改「已存」，所以網址外流也存不進東西。
Apps Script 原始碼在私人 Drive，不在這個 repo。
