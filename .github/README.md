# GitHub Actions 與部署說明

> 2026-12-05 更新。部署設定以 [render.yaml](../render.yaml)、[Dockerfile.server](../Dockerfile.server)、[firebase.json](../firebase.json) 及實際 workflow 為準，不使用 2026-04-23 已廢棄的 Cloud Run／Render webhook 舊說明。

## 現行架構

| 部分 | 現行做法 |
|---|---|
| 玩家網站 | Firebase Hosting：<https://avalon-game-platform.web.app>；建置產物 `packages/web/dist` |
| 後端 | Render Free（Singapore），Express + Socket.IO；[build-server-image.yml](workflows/build-server-image.yml) 在 main 改到後端時建映像推到 GHCR，再叫 Render 拉映像部署（2026-12-10 起，取代 Render 自己從 Git 建置） |
| 後端建置 | 根目錄 `Dockerfile.server`，Node 20、pnpm 8，先建 shared 再建 server |
| Cloudflare Pages | 保留現有網站部署／備援設定；以該 workflow 與 `render.yaml` 的 CORS 清單為準 |
| 帳號、對局及資料 | 依現行專案設定；部署機密只在平台環境變數或 GitHub Secrets 管理 |

Render Free 閒置可能休眠；部署可能中斷記憶體內狀態。後端或 shared 等變更合併前需執行 `node scripts/deployGate.mjs`，確認回傳 0；有人在玩就晚點再跑。不要把合併 main 當作無部署風險的動作。

## 主要自動化流程

| 檔案 | 功能 |
|---|---|
| [test.yml](workflows/test.yml) | PR/main 的 Node 20/22 測試、型別檢查、lint、生成器測試、統計一致性及建置；`claude/**` 分支開了 PR（草稿也算）才跑 |
| [parser.yml](workflows/parser.yml) | 牌譜解析器及資料 YAML 檢查 |
| [deploy-firebase.yml](workflows/deploy-firebase.yml) | main 符合路徑條件時建置 shared、web，部署 Firebase Hosting |
| [build-server-image.yml](workflows/build-server-image.yml) | main 改到 `packages/server/**`、`packages/shared/**` 等（清單見檔內 `paths`，測試檔也算）時建後端映像，過部署閘門後部署到 Render |
| [knights-practice-sync.yml](workflows/knights-practice-sync.yml) | 每天台北 04:17 同步練習層；有變動才提出 PR |

舊 GitHub Pages、Render webhook、Cloud Run staging/canary/rollback 與一次性探針不是現行部署流程；歷史版本可由 Git 查回，不再保留過期操作文件。

## 開發與驗收

使用獨立分支、對應 Issue、PR 和交叉審查；不直接推 main。建置前使用與根 package.json 一致的 pnpm 8：

```sh
pnpm install --frozen-lockfile
pnpm --filter @avalon/shared build
pnpm type-check
pnpm lint
pnpm --filter @avalon/server test
pnpm build
```

CI 以目前 PR 的 head commit 為準。缺少測試或必要檢查不可宣稱全綠。移除舊 CI 前先確認 Branch Protection / Rulesets 的 required checks 名稱；不可為了清理而解除保護。

## 維運與復原

- Render 操作：[現行部署指南](../docs/RENDER_FREE_DEPLOY.md)、[機器人與重啟說明](../docs/BOTS.md)。
- 前端以 Firebase workflow 和 firebase.json 為準；公開服務網址依現行 repo variable 與 Render 設定。
- 失敗先查對應 Actions/Render 日誌與健康檢查；確認無線上對局後，以可審查的 revert PR 復原。不要重新啟動已廢棄的舊部署流程。
- 不將密鑰、token、帳號、私人牌譜或聊天內容寫進公開 repo 或日誌。

協作規範：[AI 協作運作規範](../docs/ai/AI_COLLABORATION_OPERATING_MODEL.md)。
