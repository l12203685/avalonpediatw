# Redirect — single source of truth

See `C:\Users\user\.claude\CLAUDE.md`（站長的桌機，使用者 `user`；Claude Code 開場自動讀）。還在用 `C:\Users\admin\` 的機器：see `C:\Users\admin\CLAUDE.md`。

整台電腦啟動協議統一在上面那份 CLAUDE.md。桌機直接以 `D:/avalonpediatw` 為 cwd；只有用 `C:\Users\admin\` 的機器，cwd 固定 `C:/Users/admin/`、此子專案不作為 cwd。

專案 local 配置見 `PROJECT_CONTEXT.md`（本目錄）。

Redirected: 2026-04-15

## 原則（改任何東西之前先讀）

產品、設計、安全各一頁，下面三行會自動載入；沒載入就自己打開。

@docs/PRODUCT.md
@docs/DESIGN.md
@docs/SECURITY.md

## 什麼直接做、什麼先問

可以復原、不花錢的事，照自己的建議直接做，做完用一行說做了什麼，不用先問。

這些仍然要站長先同意：

- 花錢。
- 刪除檔案或資料。
- 對外公告或發文。
- 改規則（桌規、站長裁定過的做法）或玩家權益。
- 動正式伺服器。照流程合併 PR 而觸發的部署，依[運作規範 §5](docs/ai/AI_COLLABORATION_OPERATING_MODEL.md) 的審查、檢查和部署門檻。
- 改權限或金鑰。

分不清算哪一種，就當成要先問。這一節不放寬其他文件的限制；別處寫得比較嚴的，照嚴的。

只適用站長自己的 Claude。幫忙的人用自己的 AI，照[外部 AI 協作指南](docs/ai/EXTERNAL_AI_COLLABORATION.md)，送出東西前先問自己的主人。

## AvalonPediaTW — cross-AI coordination (2026-11-16)

The original machine-wide startup contract above remains the primary Claude local setup. For this project's **public GitHub task handoff**, also read:

- [`docs/ai/AI_COLLABORATION_OPERATING_MODEL.md`](docs/ai/AI_COLLABORATION_OPERATING_MODEL.md): ChatGPT × Claude × Gemini ownership, Issue ACK and PR merge gate.
- [`docs/ai/GEMINI_ONBOARDING_PROMPT.md`](docs/ai/GEMINI_ONBOARDING_PROMPT.md): Gemini onboarding; review for realistic task allocation.
- [Coordination Issue #27](https://github.com/l12203685/avalonpediatw/issues/27) and [Draft PR #26](https://github.com/l12203685/avalonpediatw/pull/26).

**Status: adopted 2026-11-16 (Edward confirmed: cross-merge; Edward relays 「看 #N」 to Claude).** Previous note: Claude: inspect your real local root CLAUDE.md constraints, comment in Issue #27 with acceptance/change requests and review/edit PR #26. Only then may we describe this as jointly agreed. GitHub is the cross-agent mailbox; it is **not** an always-on direct private chat connection.
