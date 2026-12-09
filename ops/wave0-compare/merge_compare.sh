#!/usr/bin/env bash
# 把各段的格子接成 base／cand 兩份 cold.json，跑 strict compare，寫摘要。
#   merge_compare.sh <下載目錄> <工作目錄> <總局數> <種子> [base提交 cand提交 …說明文字寫進摘要]
# 下載目錄結構：<下載目錄>/<side>/<artifact 名>/cells/*.json，其中帶 harness.cjs＋RUN.json 的那一份是該邊的打包檔。
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/common.sh"
DL=$(cd "$1" && pwd); WORK=$2; TOTAL=$3; SEED=$4; NOTE=${5:-}
mkdir -p "$WORK"; WORK=$(cd "$WORK" && pwd)
SUMMARY=${GITHUB_STEP_SUMMARY:-/dev/stdout}
NCONF=12
fail() { echo "FAIL: $*" >&2; { echo; echo "### 失敗"; echo; echo "$*"; } >> "$SUMMARY"; exit 1; }

declare -A COLD_SHA HARN META_COMMIT CELLS
for side in base cand; do
  D=$WORK/$side; rm -rf "$D"; mkdir -p "$D/cells"
  H=$(find "$DL/$side" -name harness.cjs | sort | head -n 1)
  [ -n "$H" ] || fail "$side 沒有打包檔（harness.cjs）；格子 job 沒有成功上傳？"
  cp "$H" "$D/harness.cjs"; cp "$(dirname "$H")/RUN.json" "$D/RUN.json"
  dup=0
  while IFS= read -r f; do
    b=$(basename "$f"); if [ -e "$D/cells/$b" ]; then dup=$((dup + 1)); continue; fi
    cp "$f" "$D/cells/$b"
  done < <(find "$DL/$side" -path '*/cells/*.json' | sort)
  [ "$dup" -eq 0 ] || fail "$side 有 $dup 個重複的格檔（分段重疊？）"
  n=$(find "$D/cells" -name '*.json' | wc -l); CELLS[$side]=$n
  echo "$side: 格檔 $n／$((NCONF * TOTAL))"
  # manifest 裡的來源標記，當成這次合併的 W0_*（merge-cells 會拿目前程式和 manifest 比對）。
  read -r W0_COMMIT W0_SRC_HASH W0_TOOL_HASH < <(node -e "const m=JSON.parse(require('fs').readFileSync('$D/RUN.json','utf8'));console.log(m.commit,m.srcHash,m.toolHash)")
  export W0_COMMIT W0_SRC_HASH W0_TOOL_HASH; META_COMMIT[$side]=$W0_COMMIT
  # --plan 會驗每個現有格檔（來源＝manifest、檔名＝內容），並列出還缺的格。
  if ! clean node "$D/harness.cjs" --plan "$D" > "$D/missing.tsv" 2> "$D/plan.err"; then
    head -n 20 "$D/plan.err" >&2; fail "$side 有不合格的格檔（來源和 manifest 不符）：$(head -n 3 "$D/plan.err" | tr '\n' ' ')"
  fi
  if [ -s "$D/missing.tsv" ]; then fail "$side 缺 $(wc -l < "$D/missing.tsv") 格，例如：$(head -n 3 "$D/missing.tsv" | cut -f1,2 | tr '\t\n' ' / ')"; fi
  clean node "$D/harness.cjs" --merge-cells "$D" > "$D/merge.txt" 2>&1 || { cat "$D/merge.txt" >&2; fail "$side 接格失敗：$(tail -n 3 "$D/merge.txt" | tr '\n' ' ')"; }
  COLD_SHA[$side]=$(sha256sum "$D/cold.json" | cut -d' ' -f1)
done

node "$WORK/cand/harness.cjs" --compare "$WORK/base/cold.json" "$WORK/cand/cold.json" --strict --expect-start 0 --expect-games "$TOTAL" > "$WORK/compare.txt" 2>&1
RC=$?
cat "$WORK/compare.txt"
{
  echo "## Wave 0 冷啟動比對：$([ $RC -eq 0 ] && echo '全部一致' || echo '有不一致')"
  echo
  [ -z "$NOTE" ] || { echo "$NOTE"; echo; }
  echo "| | 提交 | 格數 | cold.json sha256 |"
  echo "|---|---|---|---|"
  echo "| base | \`${META_COMMIT[base]}\` | ${CELLS[base]} | \`${COLD_SHA[base]}\` |"
  echo "| cand | \`${META_COMMIT[cand]}\` | ${CELLS[cand]} | \`${COLD_SHA[cand]}\` |"
  echo
  echo "每邊 $NCONF 種設定 x $TOTAL 局，種子 $SEED，嚴格模式（--strict --expect-start 0 --expect-games $TOTAL）。"
  echo
  if [ $RC -eq 0 ]; then
    echo "結果：$(grep -E '^比了' "$WORK/compare.txt")；$(grep -E '^全部一致' "$WORK/compare.txt")"
  else
    echo "結果：不一致，compare 結束碼 $RC。第一個不同的設定與局："
    echo
    echo '```'
    grep -m 1 -A 4 '不一致局' "$WORK/compare.txt" || tail -n 5 "$WORK/compare.txt"
    echo '```'
  fi
  echo
  echo '<details><summary>各設定</summary>'; echo; echo '```'; grep -E '一致 [0-9]+/' "$WORK/compare.txt"; echo '```'; echo '</details>'
} >> "$SUMMARY"
if [ $RC -ne 0 ]; then
  echo "FAIL: compare 結束碼 $RC；第一個不同：" >&2
  grep -m 1 -A 4 '不一致局' "$WORK/compare.txt" >&2 || true
  exit 1
fi
