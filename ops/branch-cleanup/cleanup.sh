#!/usr/bin/env bash
# 刪除「已合併的舊分支」。每個分支刪之前都會重新向 GitHub 確認，不符合就跳過。
# 環境變數：
#   REPO      owner/name（必填）
#   LIST      清單檔（TSV：分支名、sha、PR 編號）
#   DRY_RUN   true（預設）只列出；false 才會真的刪
#   OUT_DIR   輸出資料夾（預設 ./out）：deleted.tsv、skipped.tsv、summary.md
#   GH_CMD    gh 指令（預設 gh；本機測試時換成替身）
set -uo pipefail

REPO="${REPO:?REPO is required}"
LIST="${LIST:?LIST is required}"
DRY_RUN="${DRY_RUN:-true}"
OUT_DIR="${OUT_DIR:-./out}"
GH_CMD="${GH_CMD:-gh}"

# 硬性排除，不論清單怎麼寫
HARD_EXCLUDE=(main selfplay-results claude/tuning-audit claude/compassionate-brown-wjzbtb)

mkdir -p "$OUT_DIR"
: > "$OUT_DIR/deleted.tsv"
: > "$OUT_DIR/skipped.tsv"

gh_api() { $GH_CMD api "$@"; }

# 分支名 URL 編碼，但保留 "/"（refs 路徑需要）
enc() { jq -rn --arg s "$1" '$s | @uri | gsub("%2F"; "/")'; }

# 先一次抓完所有 open PR 的 head/base 分支名（per_page=100 翻頁）
OPEN_REFS="$OUT_DIR/open_pr_refs.txt"
: > "$OPEN_REFS"
page=1
while :; do
  resp="$(gh_api "repos/$REPO/pulls?state=open&per_page=100&page=$page")" || { echo "無法取得 open PR 清單，停止。" >&2; exit 1; }
  n="$(jq 'length' <<<"$resp")" || { echo "open PR 回應不是 JSON，停止。" >&2; exit 1; }
  jq -r '.[] | .head.ref, .base.ref' <<<"$resp" >> "$OPEN_REFS"
  [ "$n" -lt 100 ] && break
  page=$((page + 1))
  [ "$page" -gt 50 ] && { echo "open PR 超過 5000 筆，停止。" >&2; exit 1; }
done
sort -u "$OPEN_REFS" -o "$OPEN_REFS"
echo "open PR 涉及的分支數：$(wc -l < "$OPEN_REFS")"

skip() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$OUT_DIR/skipped.tsv"; }

while IFS=$'\t' read -r name sha pr || [ -n "${name:-}" ]; do
  [ -z "${name:-}" ] && continue
  case "$name" in \#*) continue;; esac

  # 硬性排除
  excluded=0
  for x in "${HARD_EXCLUDE[@]}"; do [ "$name" = "$x" ] && excluded=1; done
  if [ "$excluded" = 1 ]; then skip "$name" hard-excluded "$sha"; continue; fi

  e="$(enc "$name")"

  # (a) 現在的 tip 仍等於清單的 sha
  tip="$(gh_api "repos/$REPO/git/ref/heads/$e" --jq .object.sha 2>/dev/null)" || tip=""
  if [ -z "$tip" ]; then skip "$name" branch-missing-or-api-error "$sha"; continue; fi
  if [ "$tip" != "$sha" ]; then skip "$name" tip-changed "$sha now=$tip"; continue; fi

  # 受保護分支
  prot="$(gh_api "repos/$REPO/branches/$e" --jq .protected 2>/dev/null)" || prot=""
  if [ "$prot" != "false" ]; then skip "$name" protected-or-unknown "$sha protected=$prot"; continue; fi

  # (b) 清單的 PR 確實 merged，且 head.sha 等於該 sha
  pj="$(gh_api "repos/$REPO/pulls/$pr" 2>/dev/null)" || pj=""
  if [ -z "$pj" ]; then skip "$name" pr-lookup-failed "#$pr"; continue; fi
  merged="$(jq -r '.merged' <<<"$pj")"
  hsha="$(jq -r '.head.sha' <<<"$pj")"
  href="$(jq -r '.head.ref' <<<"$pj")"
  if [ "$merged" != "true" ]; then skip "$name" pr-not-merged "#$pr"; continue; fi
  if [ "$hsha" != "$sha" ]; then skip "$name" pr-head-sha-mismatch "#$pr head=$hsha"; continue; fi
  if [ "$href" != "$name" ]; then skip "$name" pr-head-ref-mismatch "#$pr ref=$href"; continue; fi

  # (c) 沒有任何 open PR 以它為 head 或 base
  if grep -qxF -- "$name" "$OPEN_REFS"; then skip "$name" has-open-pr "$sha"; continue; fi

  if [ "$DRY_RUN" = "true" ]; then
    printf '%s\t%s\t%s\n' "$name" "$sha" "$pr" >> "$OUT_DIR/deleted.tsv"   # dry-run：代表「會刪」
    continue
  fi

  if gh_api -X DELETE "repos/$REPO/git/refs/heads/$e" >/dev/null 2>&1; then
    printf '%s\t%s\t%s\n' "$name" "$sha" "$pr" >> "$OUT_DIR/deleted.tsv"
  else
    skip "$name" delete-failed "$sha"
  fi
done < "$LIST"

del_n="$(wc -l < "$OUT_DIR/deleted.tsv" | tr -d ' ')"
skip_n="$(wc -l < "$OUT_DIR/skipped.tsv" | tr -d ' ')"
total_n="$(grep -c . "$LIST" || true)"
if [ "$DRY_RUN" = "true" ]; then verb="會刪除（dry run，沒有真的刪）"; else verb="已刪除"; fi

{
  echo "## Branch cleanup 結果"
  echo
  echo "- 模式：$([ "$DRY_RUN" = "true" ] && echo 'dry run（只列出）' || echo '真的刪除')"
  echo "- 清單總數：$total_n"
  echo "- $verb：$del_n"
  echo "- 跳過：$skip_n"
  if [ "$skip_n" -gt 0 ]; then
    echo
    echo "### 跳過原因分類"
    echo
    echo "| 原因 | 數量 |"
    echo "| --- | --- |"
    cut -f2 "$OUT_DIR/skipped.tsv" | sort | uniq -c | awk '{printf "| %s | %s |\n", $2, $1}'
    echo
    echo "### 跳過的分支"
    echo
    echo '```'
    cut -f1-2 "$OUT_DIR/skipped.tsv" | head -200
    echo '```'
  fi
  echo
  echo "### $verb 的分支（分支名 → sha）"
  echo
  echo '```'
  cut -f1,2 "$OUT_DIR/deleted.tsv" | awk -F'\t' '{print $1" -> "$2}' | head -400
  echo '```'
} > "$OUT_DIR/summary.md"

cat "$OUT_DIR/summary.md"
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && cat "$OUT_DIR/summary.md" >> "$GITHUB_STEP_SUMMARY"
exit 0
