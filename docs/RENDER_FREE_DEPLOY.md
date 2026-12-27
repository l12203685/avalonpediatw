# 後端搬到 Render Free — 上線清單

> Edward 2026-06-25：Cloud Run 長連線按秒計費容易爆帳單，改回 Render Free
> （固定 $0、可預測）。伺服器程式碼**不需改動**；本檔是操作步驟。

藍圖檔：repo 根目錄 `render.yaml`（已含服務設定與 env 佔位）。

---

## A. 建立 Render 服務（一次性）

1. [Render Dashboard](https://dashboard.render.com) →「**New +**」→「**Blueprint**」
2. 連 GitHub repo `l12203685/avalonpediatw` → Render 讀 `render.yaml` → **Apply**
   - 會建立 `avalon-server`，Docker（`Dockerfile.server`）、Singapore、Free 方案。
   - Free + Docker 第一次 build 較慢（約 5–10 分鐘），正常。

## B. 填機密環境變數（**最重要**）

GitHub-only 架構**不需要 Firebase / Supabase**——全部留空即可。資料放在兩個 GitHub repo：

- **`avalonpediatw-accounts`（PRIVATE）** — 放 email/密碼帳號（含密碼雜湊，務必 private）
- **本 repo 的 `avalon-game-records/`（public）** — 放完賽戰績（2026-07-08 起；原本是獨立的 repo）

到該服務 → **Environment** → 填這些 `sync:false` 的值：

| 變數 | 說明 |
|---|---|
| `JWT_SECRET` | **必填**！缺了 server 拒絕啟動、一直重啟。`openssl rand -hex 32` |
| `GITHUB_ACCOUNTS_TOKEN` | 帳號庫 token（PRIVATE repo，Contents R/W）。**目前不設**（站長 #306 裁定：等每日小觀念或帳號庫重開再補）；`render_ops.py apply` 不會刪它。缺了登入回 no_store |
| `GITHUB_RECORDS_TOKEN` | 戰績歸檔 token（寫本 repo 的 `avalon-game-records/`）。目前停用：`render_ops.py` 把它列在 `RETIRED_KEYS`，跑 `apply` 會從 Render 刪掉；沒設就不歸檔 |
| `ADMIN_SECRET` | `/api/ai/selfplay` 用，隨意一組 |
| `DISCORD_BOT_TOKEN` | Discord 同步腿。缺 → 只少這條腿 |
| `LINE_BOT_CHANNEL_ACCESS_TOKEN` / `LINE_BOT_CHANNEL_SECRET` | LINE 同步腿。缺 → 只少這條腿 |
| `LOBBY_MIRROR_LINE_GROUP_ID` | 要同步的 LINE 群 id（找法見 `docs/LINE_DISCORD_SYNC.md`） |

> `CORS_ORIGIN`、`GITHUB_ACCOUNTS_REPO`、`GITHUB_RECORDS_REPO/BRANCH`、`NODE_ENV`、
> `DISCORD_CLIENT_ID`、`LOBBY_MIRROR_DISCORD_CHANNEL_ID`、`LINE_WEBHOOK_AUTOSET`、`LINE_REPLY_DRAIN`、
> `KEEP_ALIVE`、`WEB_BASE_URL` 已寫在 `render.yaml`，免填。
> Firebase / Supabase 留空 = guest-only 模式 + GitHub 帳號庫接管登入。
> LINE / Discord 同步的設定、驗證與疑難排解：`docs/LINE_DISCORD_SYNC.md`
> （2026-06-25 第一版藍圖漏了這六個變數，正式機的同步因此全停；2026-10-08 補回）。

## C. 驗證後端

第一次部署完成後（Render → 服務 → Logs 看到 listening）：

```bash
curl https://<你的服務>.onrender.com/health
# 預期：{"status":"ok",...}（剛喚醒可能先回 "initializing"，也算正常）
```

## D. 把前端指向 Render（改一個變數就好）

玩家前端在 Firebase Hosting，build 時讀 GitHub 的 repo variable `PUBLIC_SERVER_URL`（沒設就用 `deploy-firebase.yml`、`deploy-cloudflare-pages.yml` 裡寫的網址；舊的 secret `VITE_SERVER_URL` 不再使用）：

1. GitHub repo → **Settings → Secrets and variables → Actions → Variables**
2. 設 **`PUBLIC_SERVER_URL`** = `https://<你的服務>.onrender.com`
3. **Actions** 分頁 → **Deploy to Firebase** → **Run workflow**（重 build 前端，連到 Render）

> workflow 會把這個網址當成 `VITE_SERVER_URL` 交給 build，不用改任何 .ts。

## E. 停掉 Cloud Run 止血（省錢的關鍵）

確認 Render 跑起來、玩家能正常連之後：

1. `gcloud run services delete avalon-server --region asia-east1`
2. `gcloud run services delete avalon-server-staging --region asia-east1`
   （或在 Cloud Console → Cloud Run 直接刪這兩個服務）
3. Cloud Run 用的 workflow（`deploy-staging.yml`、`promote-prod.yml`）已經刪掉，不用再管。

---

## 不進 Dashboard 改開關（Render ops → setenv）

Actions →「Render ops」→ `setenv`，填 `env_key`、`env_value`（或勾 `env_unset` 刪除）：只能改 `scripts/render_ops.py` 的 `SETENV_ALLOWLIST` 裡的非機密開關（例如 `SELFPLAY_ENABLED=false` 可止住自對弈造成的重開迴圈），一次只動一個變數，改完自動重新部署；名稱含 KEY／TOKEN／SECRET／PASSWORD／CREDENTIAL／PRIVATE／AUTH／DSN／URL 的一律拒絕。日誌只印該開關的新舊值。

## Free 方案要知道的事

- 閒置 **15 分鐘**後休眠 → 記憶體清空、Discord bot 離線。**20261009 起 server 每 10 分鐘
  自我喚醒（`KEEP_ALIVE`，免費）**，實際上常駐，不再有冷啟動。
- 額度：單一服務全月常駐 ≤ 744 小時，低於每個 workspace 每月 750 小時的免費額度；
  **同 workspace 再開第二個常駐 Free 服務就會超額**（超額後所有 Free 服務停到下個月）。
- 部署或 Render 重啟後仍有一次 ~30–60 秒冷啟動，之後自動恢復常駐。細節見 `docs/LINE_DISCORD_SYNC.md`。

## 部署方式：GitHub 建映像、Render 只拉映像（2026-12-10）

Render 的 pipeline 分鐘（build 指令、從 Dockerfile 建映像都算）用完以後，Git 來源的服務每次 push 都 build 失敗，正式機停在舊版。改成：

> **現況**：workflow 已經在 main，正式機的來源也已經換成映像（見下面〈部署為什麼慢〉的部署紀錄）。「站長要做一次的事」和「切換之前」是當時的切換步驟，留著備查。

1. **GitHub Actions 建映像**：`build-server-image.yml` 在 push 到 main（改到後端）或手動觸發時，用 `Dockerfile.server` 建映像、開機測 `/health`，推到 GHCR：`ghcr.io/l12203685/avalon-server:<commit sha>` 和 `:main`。映像裡用 `--build-arg` 寫進 `BUILD_HASH`（commit sha）和 `BUILD_TIMESTAMP`。每週一的排程只 build、不推、不部署（不會無故重開正式機）。repo 是公開的，Actions 不收費。
2. **Render 拉映像**：同一個 workflow 的部署 job 先跑 `render_ops.py check-image`：服務還是 Git 來源（或拉的不是這個映像）就只在日誌寫「服務尚未切換」、job 照樣成功；已經切換才跑 `node scripts/deployGate.mjs --wait 30`，再跑 `render_ops.py deploy-image --sha <sha>`（送 `imageUrl`、等到 live、再確認 `/api/version` 等於 sha 前 12 碼），最後看 `/api/bots/status`。部署 job 和 Render ops 共用 `render-ops` 這個排隊群組、不會被新的 push 砍在半路。
3. **網址不換**：原地把服務 `avalon-server-z6c0` 的來源換成映像，環境變數、地區（singapore）、方案都跟著服務走。

站長要做一次的事：

- GitHub → Packages → `avalon-server`：第一次推上去如果是 Private，改成 **Public**（Render 才拉得到，不用設 registry credential）。
- 先跑 Actions → Render ops → `status`，看 `blueprint:` 那一行。顯示 managed by … 的話，先在 Render Dashboard 解除 Blueprint 同步（不然下次同步可能把來源改回 Git，或另外建一個服務）。
- Render Dashboard → `avalon-server-z6c0` → **Settings → Update Source** → `ghcr.io/l12203685/avalon-server:main`。切完立刻用原網址開 `/health`，再跑一次 `status`：`source: image … (matches)`、`healthCheckPath: /health`（跑掉了要改回來）、`BUILD_HASH: not set on Render`（有設就刪掉，不然 `/api/version` 永遠對不上）。
- Billing：確認沒有綁付款方式，或超額上限是 0（Hobby 方案分鐘用完時可能自動加購）。

切換之前想先止血（每次 push 都觸發一次注定失敗的 build）：Render ops → `autodeploy-off`（`autoDeployTrigger` 改成 off）。切換以後映像服務本來就沒有 Git 自動部署。

Render ops 的 `apply`、`setenv` 改完設定後的重新部署：Git 來源照舊送 `clearCache: do_not_clear`；映像來源改送最近一次成功部署的那個映像（回滾過的話就停在回滾的版本），找不到才用 `:main`，不帶 clearCache。

**回滾**：Render ops → `deploy-image`，填上一個好的 commit 完整 sha（40 碼）；或 Render Dashboard → Deploys → Rollback。兩條路都不用 build。整個方案行不通時，Settings 把來源改回 Git main（要等下個月 pipeline 分鐘重置才 build 得起來，在那之前停在最後一個成功的版本）。

### 部署為什麼慢（2026-12-11 查證）

映像來源以後，每次部署還是要 13～15 分鐘，超過 Render 的 15 分鐘上限就 `update_failed`。時間全花在「新的 instance 起來之前」，不是程式開機：

| 部署 | 新的層 | deploy_started → 新 instance 第一行 log | 開機到聽 port | 結果 |
|---|---|---|---|---|
| 80d9b00（dep-dcdt1b6…） | 約 20 MB（只有程式碼和 dist） | 10:30:05 → 10:42:32（12 分 27 秒） | 5 秒 | live，10:42:43 |
| 516cfd6 重部署（dep-dcdq7al…，Render 已經有這個映像） | 0 | 07:18:02 → 07:18:22（20 秒） | 5 秒 | live，07:18:33 |
| ba79b34（dep-dcdpvkm…） | 約 155 MB | 07:01:38 → 沒有任何 log（新 instance 的記憶體只有一個 4 MB 的點） | — | 15 分鐘後 failed |

（來源：Render ops → `logs` 的 service events、記憶體、app log；deploy job 的 `render_ops.py deploy-image` 輸出。）

所以：

- 不是健康檢查：`/health` 在 `listen()` 之後馬上回（CI 和正式機都是開機約 5 秒就 live）。
- 不是開機流程：Discord／LINE／Firebase 都在 5 秒內走完。
- 是拿映像：Render 免費方案換一個 sha 就要把整個映像重新拿一次，GHCR 上沿用了多少層沒差（20 MB 新層和 155 MB 新層一樣 13～15 分鐘）；只有同一個映像重部署才快。部署多久跟著「整個映像多大」走。

因此 `Dockerfile.server` 改成兩段式：build 那段裝全部依賴、編譯；正式映像只裝 `pnpm install --prod` 的依賴，拿編好的 dist，不帶 typescript／vitest／eslint／turbo，也不帶 pnpm。映像大小看 `build-server-image.yml` 的「Image size」那一步。

還是太慢的話，剩下的路都要站長決定：Render 付費方案（Starter，比較快的機器、不會休眠），或換一個拉映像比較快的平台。

## 合併後端 PR 之前：部署閘門（2026-11-26）

每次合併到 main、而且改到後端（`build-server-image.yml` 的 `paths`；`render.yaml` 的 `buildFilter` 對映像來源不生效），Render 就重新部署：先開新的一台，新的起來、流量切過去，**再等 60 秒**送 `SIGTERM` 給舊的那台，舊的那台最多再活 30 秒（`maxShutdownDelaySeconds`，預設 30、最多 300）就被強制關掉。記憶體裡的對局、練習房、刺殺等指令、LINE 待送訊息都會跟著消失。

所以合併前先在 repo 根目錄跑：

```
node scripts/deployGate.mjs            # 0 = 現在重啟不會讓任何真人丟掉東西；1 = 先不要
node scripts/deployGate.mjs --wait 30  # 不行就每分鐘再問一次，最多等 30 分鐘
```

欄位和原因代碼的說明：`docs/BOTS.md`〈給每一個會合併 PR 的 AI：合併前先跑部署閘門〉。

**真的重啟了也不會整局不見**（2026-11-26）：舊的那台收到 SIGTERM 時把有真人的房間存進私人試算表（加密），新的那台接回來，玩家自動連回同一間、同一個座位。流程與限制見 `docs/BOTS.md`〈對局怎麼接回來〉。不用新的環境變數（用本來就有的 `GOOGLE_SERVICE_ACCOUNT_JSON` 與 `JWT_SECRET`）。

關機等多久（`maxShutdownDelaySeconds`）：預設 30 秒，存檔只要幾秒（伺服器自己最多等 25 秒），**不用改**。萬一要改：`render.yaml` 的服務底下加 `maxShutdownDelaySeconds: 60`（1–300），或 Render Dashboard → 服務 → Settings 裡的同名設定（免費方案是否開放以 Render 畫面為準）。

