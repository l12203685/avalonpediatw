# avalonpediatw — Project Context

## Project Overview

Real-time Avalon/The Resistance social deduction game platform.
- **Frontend**: React 18 + TypeScript + Vite (`packages/web`)
- **Backend**: Express + Socket.IO (`packages/server`)
- **Accounts**: email/密碼帳號存 private GitHub repo（GitHub-only，`services/githubAuthAccounts.ts`）；Firebase / Supabase 選用，未設定 = guest-only
- **Game records**: 本 repo `avalon-game-records/`（一場一檔 JSON，`services/GitHubGameArchive.ts`）
- **Monorepo**: Turborepo + pnpm workspaces
- **Deployment**: Firebase Hosting（frontend）+ Render Free（backend `avalon-server`，Singapore，Docker，`render.yaml`，push `main` 自動部署）— 2026-06-25 起；Cloud Run 已停用
  - 2026-12-10 起（Render pipeline 分鐘用完）（workflow 部分要等 `.github/workflows` 那個 commit 合進 main 才生效；在那之前 `render_ops.py` 只能本機跑）：GitHub Actions `build-server-image.yml` 建映像推到 GHCR `ghcr.io/l12203685/avalon-server:<sha>`／`:main`，部署 job 跑 `scripts/render_ops.py check-image` →（已切換才）deployGate → `deploy-image --sha`（比對 `/api/version`）。站長在 Render Settings → Update Source 換成映像之前只推映像、日誌寫「服務尚未切換」。回滾＝`deploy-image` 填上一個好的 sha。見 `docs/RENDER_FREE_DEPLOY.md`〈部署方式：GitHub 建映像〉
- **LINE / Discord 三向同步**：`docs/LINE_DISCORD_SYNC.md`

## Build Order (always build shared first)

```bash
pnpm --filter @avalon/shared build
pnpm --filter @avalon/server build   # or @avalon/web
```

## Key URLs

- Frontend: https://avalon-game-platform.web.app
- Backend: Render 服務 `avalon-server-z6c0` → https://avalon-server-z6c0-cs0s.onrender.com（前端 build 用 repo variable `PUBLIC_SERVER_URL`，未設時用 deploy-firebase.yml / deploy-cloudflare-pages.yml 內的同一網址；舊 secret `VITE_SERVER_URL` 指向已停用的 Cloud Run，不再使用）。注意 `https://avalon-server-z6c0.onrender.com` 是另一個重複服務 `avalonpediatw` 的網址，不是這台
- Health check: `<backend>/health`
- Bot / sync status: `<backend>/api/bots/status`
- Build version probe: `<backend>/api/version`

> URL aliasing rules: see `digital-immortal-tree-lyh/agent/tree_registry/architecture/url_aliasing.md`.
> 2026-04-23 刪除的是當時的 Render 服務；2026-06-25 起後端回到 Render Free（Cloud Run 長連線計費過高，見 `docs/RENDER_FREE_DEPLOY.md`）。
> Cloud Run（`*.run.app`）、ngrok、trycloudflare 皆為歷史 URL — 一律不寫死進新 config / docs。

## gstack

Use /browse from gstack for all web browsing. Never use mcp__claude-in-chrome__* tools.

Available skills:
/office-hours, /plan-ceo-review, /plan-eng-review, /plan-design-review,
/design-consultation, /review, /ship, /land-and-deploy, /canary, /benchmark, /browse,
/qa, /qa-only, /design-review, /setup-browser-cookies, /setup-deploy, /retro,
/investigate, /document-release, /codex, /cso, /autoplan, /careful, /freeze, /guard,
/unfreeze, /gstack-upgrade.

If gstack skills aren't working, run: `cd ~/.claude/skills/gstack && ./setup`
