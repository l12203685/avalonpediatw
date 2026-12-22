# 四季 LINE 推播（站長自用）

20261222 起。程式在 `packages/server/src/bots/siji/`，和珍珠、阿瓦隆是三個不同的 LINE 官方帳號，額度各算各的。
只推播給站長一個人：不收 webhook、不回話、不接 AI。

流程：排程在私人試算表（預設 `PEARL_LOG_SHEET_ID`）「四季推播」分頁加一列 → 伺服器每分鐘看一次 → 用四季的帳號推給站長 → 狀態寫回同一列。

| 欄 | 內容 |
|---|---|
| A 時間(+08) | `20261222T1213`，寫入當下的台北時間；超過 2 小時沒發就不發 |
| B 內容 | 要說的話；開頭的「[四季]」會拿掉 |
| C 狀態 | 留空 = 待發；之後是 已發／逾期未發／時間看不懂／超過每日上限（5 則）／失敗 代碼 |
| D 處理時間 | 伺服器填 |

| 變數 | 必填 | 說明 |
|---|---|---|
| `SIJI_LINE_CHANNEL_ACCESS_TOKEN` | 是 | 四季頻道的 long-lived channel access token；沒設整組不啟用 |
| `SIJI_LINE_USER_ID` | 否 | 預設用「語音設定」的 `owner_line_user_id`；四季和珍珠在同一個 provider 時 user id 相同 |
| `SIJI_SHEET_ID` | 否 | 換到別的試算表時才設 |

檢查：`/api/bots/status` 的 `siji`。`token` = `ok`、`friend` = `true` 才會發。`friend: false` 是還沒加好友，或四季不在珍珠的 provider 底下。
