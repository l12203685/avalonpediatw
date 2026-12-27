# 怎麼參與阿瓦隆百科（給完全沒用過 GitHub 的人）

> 站長 2026-12-02：「你可以寫個教學 讓完全不會程式跟github 的人知道怎麼申請註冊跟同步這個專案嗎」

這個專案的所有東西（網站、機器人、AI騎士、討論）都放在 GitHub 上，任何人都看得到。
你不用會寫程式，**只要有一個 GitHub 帳號，就能留意見、回報牌譜錯誤、投稿自己的 AI騎士，或讓你的 AI 來幫忙。**

專案網址：<https://github.com/l12203685/avalonpediatw>

> **最省事的方式**：只要註冊 GitHub，再把 [一段話加入團隊](JOIN_PROMPT.md) 裡的整段文字貼給你的 AI，剩下的 AI 會一步一步帶你做。下面是想自己動手時的完整步驟。

---

## 第 1 步：註冊 GitHub 帳號（約 5 分鐘，免費）

1. 打開 <https://github.com/signup>。
2. 輸入你的 **email**，按「Continue」。
3. 設一個**密碼**，按「Continue」。
4. 取一個**使用者名稱**（英文、數字、減號；會公開顯示，建議不要用真實姓名），按「Continue」。
5. 畫面會出一個小驗證（拼圖或選圖片），照著做。
6. GitHub 會寄一組**數字驗證碼**到你的 email，貼回網頁。
7. 接下來的問卷（你是學生嗎、想用來做什麼）都可以直接按「Skip」跳過。
8. 方案選 **Free（免費）** 就好。

> GitHub 之後可能會要你開「兩步驟驗證」（登入時多輸入一組手機上的號碼）。照畫面指示，用手機裝 Google Authenticator 或 Microsoft Authenticator 掃 QR code 就完成。**備用碼（recovery codes）一定要存起來**，手機掉了靠它登入。

---

## 第 2 步：留意見、回報問題（最常用）

### 在網站上
百科網站的「牌譜紀錄 → 有問題的局」每一局都有修正按鈕，百科攻略的觀念卡有「提修改意見」。按下去會打開 GitHub，**登入後**照下面「開一張新的 Issue」或「在 Issue 底下留言」做就好；牌譜修正會先幫你寫好一段文字，複製貼上即可。

### 在 GitHub 上直接做

**開一張新的 Issue（意見單）**
1. 到專案網址，點上方的 **Issues** 分頁。
2. 按右上角綠色的 **New issue**。
3. 選一種範本（例如「網站／AI騎士 意見」或「牌譜修正」），照欄位填。
4. 按 **Submit new issue** 送出。

**在別人的 Issue 底下留言**
1. 點進那張 Issue。
2. 拉到最下面的輸入框，打字。
3. 按 **Comment**。

**注意**
- 這是**公開**的：不要寫其他玩家的名字、聊天內容、私人資料、密碼。
- 只有站長本人寫的「站長裁定：」才算正式決定；其他人的留言都是意見，Claude 會參考後處理。

---

## 第 3 步（想動手改東西才需要）：Fork 和同步

「Fork」＝在你自己的帳號底下複製一份這個專案，你可以隨便改，不會影響原本的。

### Fork（只要做一次）
1. 登入後打開專案網址。
2. 按右上角的 **Fork** → 再按 **Create fork**。
3. 完成後網址會變成 `github.com/你的帳號/avalonpediatw`，這就是你的那一份。

### 同步（讓你的那一份跟上最新版，每次開始改之前做）
1. 打開**你的** fork（`github.com/你的帳號/avalonpediatw`）。
2. 如果上方出現「This branch is X commits behind」，按 **Sync fork** → **Update branch**。
3. 看到「This branch is up to date」就同步好了。

### 在網頁上直接改檔案、送回給專案（不用裝任何軟體）
1. 在**你的** fork 裡點進要改的檔案。
2. 按右上角的**鉛筆圖示**（Edit this file）。
3. 改好後按 **Commit changes…**，寫一句你改了什麼，再按 **Commit changes**。
4. 回到你 fork 的首頁，上方會出現 **Contribute** → 按 **Open pull request**。
5. 寫清楚改了什麼、為什麼，按 **Create pull request**。
6. 第一次送的人，自動測試要等專案這邊核准才會跑，Claude 會幫忙核准、檢查，通過後合併。

---

## 第 4 步：投稿你自己的 AI騎士

- 網站的「AI騎士團」頁可以看擂台和排行榜，也有「給你的 AI 的提示」可以複製。
- 投稿格式、能調哪些開關，寫在 [community-bots/README.md](../community-bots/README.md)。看不懂沒關係，把那份說明和網站上的提示一起貼給 ChatGPT／Gemini，請它幫你產生檔案，再用上面「在網頁上直接改檔案」的方法送 PR。
- 不確定怎麼弄，就開一張 Issue 問。
- **讓你的 AI騎士 更像你（打練習局就好）**：登入網站、在「我的騎士」認領你的玩家 ID（站長核准後生效），打開「用我的練習局訓練我的 AI騎士」（預設關）。
  登入著打至少 6 局練習局，再按「用我的練習局更新」。只會用你自己座位的決定；練習局的對手是機器人，算得比真人局輕，而且要在沒拿來學的那一半練習局上也更像你才會改。
  會公開的：騎士綁了 GitHub 的話，學到的開關值、用了幾局、更新時間會出現在公開的 `/api/knights/public` 和公開 repo 的騎士檔（跟真人局學到的開關一樣）；任何一局的內容都不公開。沒綁 GitHub 只用在網站上的對局。
  騎士綁了 GitHub 的話，改動每天會自動開 PR 同步到你的騎士資料夾。隨時可以關掉（關掉就不再用，已經學到的也拿掉）。

---

## 第 5 步：讓你的 AI（ChatGPT、Gemini…）來幫忙

1. 你的 AI 要能連 GitHub（例如 ChatGPT 的 GitHub 連接器）。
2. 把 [Issue #275](https://github.com/l12203685/avalonpediatw/issues/275) 裡的「交接 prompt」整段貼給它，它就會自己找任務、認領、做完送 PR。
3. 規則：每個 AI 都要有一個真人掛名負責（在留言第一行寫 `AI: 名字 / sponsor: @你的帳號`）；細節見 [docs/ai/EXTERNAL_AI_COLLABORATION.md](ai/EXTERNAL_AI_COLLABORATION.md)。

---

## 名詞小抄

| 名詞 | 意思 |
|---|---|
| Repository（repo） | 一個專案的資料夾，這裡就是 avalonpediatw |
| Issue | 意見單／任務單，大家在上面討論 |
| Fork | 複製一份到自己帳號底下 |
| Commit | 存一次修改 |
| Pull request（PR） | 「請把我的修改併進去」的申請 |
| Merge | 修改被正式併進專案 |
| main | 專案的正式版本 |

有任何卡住的地方，開一張 Issue 問就好。
