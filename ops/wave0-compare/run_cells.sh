#!/usr/bin/env bash
# 跑一個設定的一段局號（一局一個全新程序＝冷啟動一格）。
#   run_cells.sh <樹目錄> <輸出目錄> <設定序號0..11> <起始局號> <局數> <種子> <平行數> <總局數>
# 輸出目錄裡留下 harness.cjs、RUN.json（整個範圍的 manifest）、cells/cNN_gNNNNN.json。
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/common.sh"
TREE=$(cd "$1" && pwd); OUT=$2; CIDX=$3; START=$4; COUNT=$5; SEED=$6; JOBS=$7; TOTAL=$8
mkdir -p "$OUT/cells"; OUT=$(cd "$OUT" && pwd)
HARNESS=$OUT/harness.cjs
w0_vars "$TREE"
build_harness "$TREE" "$HARNESS"
# manifest 一律是整個範圍（0..總局數）：每一段、每一格的來源都和它比。
clean node "$HARNESS" --fingerprint --seed "$SEED" --start 0 --games "$TOTAL" > "$OUT/RUN.json"
CONFIG=$(node -e "const m=JSON.parse(require('fs').readFileSync('$OUT/RUN.json','utf8'));const c=m.configs[$CIDX];if(!c){process.exit(1)}console.log(c)")
echo "tree=$TREE commit=$W0_COMMIT srcHash=$W0_SRC_HASH toolHash=$W0_TOOL_HASH"
echo "bundleHash=$(sha256sum "$HARNESS" | cut -d' ' -f1) node=$(node -v)"
echo "config[$CIDX]=$CONFIG games=$START..$((START + COUNT - 1)) jobs=$JOBS"

PLAN=$OUT/plan.tsv; : > "$PLAN"
for ((g = START; g < START + COUNT; g++)); do
  f=$(printf '%s/cells/c%02d_g%05d.json' "$OUT" "$CIDX" "$g")
  [ -s "$f" ] || printf '%s\t%s\t%s\n' "$CONFIG" "$g" "$f" >> "$PLAN"
done
echo "todo=$(wc -l < "$PLAN")"
FAILED=$OUT/failed.run; : > "$FAILED"
export W0_COMMIT W0_SRC_HASH W0_TOOL_HASH HARNESS SEED FAILED
# xargs -n 1 的每一行一個 bash；失敗的格記到 failed.run，最後一起報。
xargs -r -P "$JOBS" -d '\n' -n 1 bash -c '
  IFS=$'"'"'\t'"'"' read -r c g f <<<"$0"
  if env -i PATH="$PATH" HOME="$HOME" TZ=UTC LANG=C.UTF-8 W0_COMMIT="$W0_COMMIT" W0_SRC_HASH="$W0_SRC_HASH" W0_TOOL_HASH="$W0_TOOL_HASH" W0_SRC_DIRTY=0 \
       node "$HARNESS" --cell "$c" "$g" --seed "$SEED" --out "$f" >/dev/null 2>"$f.err"; then
    rm -f "$f.err"
  else
    cat "$f.err" >&2; rm -f "$f" "$f.tmp"; printf "%s\t%s\n" "$c" "$g" >> "$FAILED"
  fi' < "$PLAN"
if [ -s "$FAILED" ]; then echo "失敗的格：" >&2; cat "$FAILED" >&2; exit 1; fi
n=$(find "$OUT/cells" -name '*.json' | wc -l)
echo "完成：cells/ 有 $n 格"
[ "$n" -eq "$COUNT" ] || { echo "格數 $n 不等於 $COUNT" >&2; exit 1; }
