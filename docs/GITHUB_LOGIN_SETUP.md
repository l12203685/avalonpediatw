# 用 GitHub 登入：站長設定步驟

> 2026-12-02。站長原話：「你有辦法把 github 登入鑲到網站上嗎 把github 登入的功能跟這個網站整併」、
> 「這樣網站上的玩家也可以用github 帳號/信箱 來作唯一對應」。
> 程式：`packages/server/src/services/githubOAuth.ts`（OAuth）、`packages/server/src/services/githubAuthAccounts.ts`（帳號與唯一對應）、
> `packages/server/src/routes/auth.ts`（路由）、`packages/web/src/components/GitHubLogin.tsx`（按鈕與顯示）。

## 這個功能做什麼

- 登入頁、設定頁「帳號綁定」多一顆「用 GitHub 登入」（已登入的人是「綁定 GitHub 帳號」）。
- 第一次用 GitHub 登入：用 GitHub 回的**已驗證主要信箱**找站上帳號，沒有就自動建一個，再把這個 GitHub 帳號綁上去。
- 之後：用 GitHub 的**數字 user id** 認人。
- 首頁「一起做AI研究」顯示「已用 GitHub 帳號 @login 登入」；個人頁顯示「GitHub @login ↔ 玩家 ID」。
- 「回報問題」多一個連結，用自己的 GitHub 帳號開 Issue。這個 Issue 用 repo 的「網站／AI騎士 意見」表單預填，會自動加「網站意見」標籤，而且是在玩家自己的瀏覽器裡送出。站內的回報表單照舊。

## 身分 = GitHub 數字 id（唯一對應）

- **唯一對應的鍵是 GitHub 的數字 user id**，它永遠不會變。login（@名稱）可以改名，信箱可以換或設成私人，所以這兩個都**只當顯示／查詢欄位**，每次用 GitHub 登入都會重寫。
- 一個 GitHub 帳號只對應一個站上帳號，反過來一個站上帳號也只綁一個 GitHub：
  - 帳號庫（private repo `l12203685/avalonpediatw-accounts`）裡的 `identities/github/{數字 id}.json`（內容 `{ userId }`）就是唯一索引。這個檔用 GitHub Contents API 的「建檔」寫入，路徑已存在時 GitHub 回 422，所以兩個帳號同時搶同一個 GitHub id，也只會有一個成功。這就等於資料庫的 unique index。
  - 帳號檔 `accounts/{sha256(email)}.json` 多一個 `github: { id, login, email, linkedAt, updatedAt }`。
- 要綁的 GitHub 已經綁在別的站上帳號上，會失敗並顯示「這個 GitHub 帳號已經綁定另一個站上帳號，一個 GitHub 只能對應一個帳號」。不會偷偷改綁，也不會合併帳號。
- 玩家 ID 的對應走既有的「我的騎士 → 帳號 ↔ 玩家 ID 認領」（`POST /api/knights/claim`），存在同一個 private repo 的 `bot-state/player-knights.json`，要站長核准。網站「ID 認領」頁上，綁了 GitHub 的人可以勾「同時把主 ID 綁到我的帳號」。
- **公開 repo 不會收到**信箱或「GitHub ↔ 玩家」對應。`player_aliases.json` 照舊只寫玩家 ID；公開貼到 LINE／DC 的認領只有 ID，沒有 GitHub 也沒有信箱。

## 權限（scope）

只要 `read:user user:email`，也就是讀個人資料和已驗證的信箱。**不要** `repo`，也不要任何寫入權限。

GitHub 回來的 access token 只在 callback 裡用一次：讀 `/user` 和 `/user/emails`，讀完就丟。不存起來，也不寫 log。

## 站長要做的事

### 1. 建 GitHub OAuth App

到 <https://github.com/settings/developers> → **OAuth Apps** → **New OAuth App**，填：

| 欄位 | 填這個 |
|---|---|
| Application name | `阿瓦隆百科` |
| Homepage URL | `https://avalon-game-platform.web.app` |
| Application description（選填） | `阿瓦隆百科網站：用 GitHub 帳號登入` |
| Authorization callback URL | `https://avalon-server-z6c0-cs0s.onrender.com/auth/github/callback` |
| Enable Device Flow | 不要勾 |

按 **Register application** →（頁面上就有 **Client ID**）→ **Generate a new client secret**。

> 網址從哪來：玩家前端是 `https://avalon-game-platform.web.app`（`render.yaml` 的 `WEB_BASE_URL`）；伺服器是 Render 服務 `avalon-server-z6c0`，網址 `https://avalon-server-z6c0-cs0s.onrender.com`（`.github/workflows/deploy-firebase.yml` 的 `PUBLIC_SERVER_URL` 預設值）。callback 由程式從 Render 注入的 `RENDER_EXTERNAL_URL` 自動組成 `<服務網址>/auth/github/callback`。如果 Render 服務網址改了，GitHub App 上的 callback 也要跟著改，或在 Render 設 `GITHUB_OAUTH_REDIRECT_URI` 指定。

### 2. 把兩個值放進 Render

Render Dashboard → 服務 **avalon-server-z6c0** → **Environment** → Add：

| Key | Value |
|---|---|
| `GITHUB_OAUTH_CLIENT_ID` | 上一步的 Client ID |
| `GITHUB_OAUTH_CLIENT_SECRET` | 上一步的 Client secret |

**Client secret 只貼在 Render。** 不要貼到聊天、Issue、PR 或任何檔案。外洩了就回 GitHub App 頁按 **Generate a new client secret**，換掉 Render 上的值，再刪掉舊的。

### 3. 帳號庫要開著（目前正式機沒開）

GitHub 登入建的帳號存在帳號庫（private repo `l12203685/avalonpediatw-accounts`），需要：

| Key | Value |
|---|---|
| `GITHUB_ACCOUNTS_TOKEN` | fine-grained PAT，只勾 `avalonpediatw-accounts` 這個 repo，權限 **Contents: Read and write** |
| `GITHUB_ACCOUNTS_REPO` | `l12203685/avalonpediatw-accounts`（`render.yaml` 已經寫好） |

這三個值（OAuth 的兩個加上帳號庫 token）缺一個，網站就**不顯示** GitHub 按鈕，GitHub 路由回 503，其他功能照舊。

> ⚠️ `scripts/render_ops.py` 目前把 `GITHUB_ACCOUNTS_TOKEN` 列在 `RETIRED_KEYS`（2026-10-09 網站登入停用時加的）。跑一次 Actions →「Render ops → apply」就會把它從 Render 刪掉，GitHub 登入就跟著消失。要長期開著 GitHub 登入，需要站長決定把它移出 `RETIRED_KEYS`。這個 PR 沒有改那支程式。

### 4. （建議）確認登入後導回哪裡

伺服器登入完導回 `FRONTEND_URL`。沒設時改用 `WEB_BASE_URL`（`render.yaml` 已經是 `https://avalon-game-platform.web.app`），所以不用另外設。要導到別的網域才需要設 `FRONTEND_URL`。

### 5. 驗證

1. 部署完打開 `https://avalon-server-z6c0-cs0s.onrender.com/auth/providers`，應該看到 `"github":true`。
2. 網站 → 設定 →「帳號綁定」→「用 GitHub 登入」→ GitHub 授權頁上寫的權限只有讀個人資料和信箱 → 回到網站。
3. 首頁「一起做AI研究」出現「已用 GitHub 帳號 @你的名稱 登入」。

## 安全細節

- **CSRF／state**：Discord、LINE 用的 `createOAuthSession`，在沒有 Firestore／Supabase 時（正式機現在就是）會跳過 state 檢查。GitHub 不靠資料庫：state 是用 `JWT_SECRET` 簽的 10 分鐘 token，內容有隨機 nonce、這次是登入還是綁定、要綁的帳號 id。nonce 另外放在一個只送回 `/auth/github` 的 HttpOnly cookie。callback 要簽章對、沒過期、nonce 跟 cookie 一樣才繼續，用完就清 cookie。
- **沒有已驗證主要信箱的新使用者**：導回 `auth_error=provider_no_email&provider=github`，網站提示「到 GitHub 設定 → Emails 驗證主要信箱」，不建帳號。已經綁過的人再登入就不需要信箱。
- **用 GitHub 建的帳號沒有密碼**（存的是沒人知道的隨機雜湊）。要用信箱＋密碼登入，走「忘記密碼」設一個。
- **資料庫 migration**：不需要。正式機的帳號庫是 private GitHub repo 裡的 JSON 檔，新欄位是選填的，唯一索引是新的 `identities/github/` 資料夾，第一次有人用 GitHub 登入時才會建立。`supabase/` 不是正式機在用的帳號庫，所以這次沒有加 SQL migration。

## 環境變數

| 變數 | 必填 | 說明 |
|---|---|---|
| `GITHUB_OAUTH_CLIENT_ID` | 是 | OAuth App Client ID |
| `GITHUB_OAUTH_CLIENT_SECRET` | 是 | OAuth App Client secret（機密） |
| `GITHUB_OAUTH_REDIRECT_URI` | 否 | 預設 `RENDER_EXTERNAL_URL` + `/auth/github/callback`；本機預設 `http://localhost:3001/auth/github/callback` |
| `GITHUB_ACCOUNTS_TOKEN` / `GITHUB_ACCOUNTS_REPO` | 是 | 帳號庫（見第 3 步） |
| `FRONTEND_URL` | 否 | 登入完導回的網站；預設 `WEB_BASE_URL` |

名字故意不跟既有的 `GITHUB_ACCOUNTS_*`、`GITHUB_RECORDS_*`、`GITHUB_DISPATCH_*`（都是給伺服器用的 GitHub 權杖）撞名。

本機開發的話，另外建一個 OAuth App，callback 填 `http://localhost:3001/auth/github/callback`。
