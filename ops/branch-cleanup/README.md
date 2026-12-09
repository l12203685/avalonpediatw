# 已合併舊分支清理

這個資料夾用來一次刪掉「已經合併、不再需要」的舊分支（共 332 個，清單見 `2026-12-08-merged-branches.tsv`，三欄：分支名、當時的 tip sha、已合併的 PR 編號）。

刪之前，每個分支都會重新向 GitHub 確認：
1. 分支現在的最新 commit 還是清單上的 sha（沒人又推新東西）。
2. 清單上的 PR 真的已合併，而且 PR 的 head 就是這個 sha。
3. 沒有任何開著的 PR 用它當 head 或 base。

另外 `main`、`selfplay-results`、`claude/tuning-audit`、`claude/compassionate-brown-wjzbtb` 和任何受保護分支永遠不會刪。不符合的一律跳過並記下原因。

## 怎麼按

1. 打開 GitHub 的 Actions 頁，左邊選 **Branch cleanup**，按 **Run workflow**（分支要選 `main`）。
2. 先照預設跑：`dry_run` 保持勾選、`confirm` 留空。跑完看 job summary，會列出「會刪哪些」「跳過哪些與原因」。這一步不會刪任何東西。
3. 看過沒問題，再跑一次：`dry_run` 取消勾選，`confirm` 填 `DELETE-MERGED-BRANCHES`，按 Run workflow。填錯字串會直接失敗、不會刪。
4. 跑完在 job summary 看刪除數與跳過數。頁面下方的 artifact（`branch-cleanup-deleted-...`）裡的 `deleted.tsv` 是「分支名、sha、PR」的實際刪除清單，保留 90 天，請視情況下載備份。

## 怎麼還原一個分支

刪掉的分支，commit 還在 GitHub 上，用 artifact（或本資料夾的清單）裡的 sha 把分支建回來：

```
gh api -X POST repos/l12203685/avalonpediatw/git/refs \
  -f ref=refs/heads/<分支名> -f sha=<sha>
```

或在本機：`git push origin <sha>:refs/heads/<分支名>`。已合併 PR 頁面上也有「Restore branch」按鈕可以按。

## 本機測試

`bash ops/branch-cleanup/test_cleanup.sh`：用假的 `gh` 驗證 sha 不符、有 open PR、保護名單、PR 未合併等情況都會跳過，不會連到 GitHub。
