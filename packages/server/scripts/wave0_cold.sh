#!/usr/bin/env bash
# Wave 0（#433）冷啟動對照：每一格（一種設定 × 一局）各開一個全新的程序跑，程序裡沒有任何先前的局，
# 結果不受快取或模組層殘留狀態影響。跑完接成一份，和整份基準用 `--compare … --overlap` 比。
#
#   cd packages/server && bash scripts/wave0_cold.sh <輸出目錄> [起始局號=0] [局數=100] [種子=20261207] [平行數=4]
#
# 12 種設定 × N 局 = 12N 個程序。先用 tsx 自帶的 esbuild 把腳本包成一個檔（同一份原始碼，只省掉每個程序重新轉譯的時間，
# 每格約 2 秒）；`W0_NO_BUNDLE=1` 改回每格直接用 tsx 跑（每格約 4 秒，結果應逐格相同）。已跑完的格子會跳過，可以中斷後接著跑。
set -euo pipefail
OUT=${1:?輸出目錄}; START=${2:-0}; N=${3:-100}; SEED=${4:-20261207}; JOBS=${5:-4}
mkdir -p "$OUT/cells"
if [ "${W0_NO_BUNDLE:-}" = 1 ]; then
  RUN="npx tsx scripts/tuningDeterminism.ts"
else
  ESBUILD=$(node -e "console.log(require.resolve('esbuild/bin/esbuild',{paths:[require.resolve('tsx/package.json')]}))")
  "$ESBUILD" scripts/tuningDeterminism.ts --bundle --platform=node --format=cjs --alias:@avalon/shared=../shared/src --outfile="$OUT/harness.cjs" --log-level=warning
  RUN="node $OUT/harness.cjs"
fi
export RUN SEED
CONFIGS=(default human:ai human:weakHuman human:avgHuman human:strongHuman knights
  exploiter:iron-conservative-blue exploiter:fake-outer-white-red exploiter:merlin-vote-hunter-assassin
  exploiter:tail-chaos-red exploiter:merlin-anti-tier-blue exploiter:r1-always-hide-red)
for ci in "${!CONFIGS[@]}"; do
  for ((g = START; g < START + N; g++)); do
    f="$OUT/cells/c${ci}_g$(printf %05d "$g").json"
    [ -s "$f" ] || printf '%s\t%s\t%s\n' "${CONFIGS[$ci]}" "$g" "$f"
  done
done | xargs -P "$JOBS" -d '\n' -n 1 bash -c 'IFS=$'"'"'\t'"'"' read -r c g f <<<"$0"; $RUN --games 1 --start "$g" --seed "$SEED" --only "$c" --out "$f.tmp" >/dev/null 2>&1 && mv "$f.tmp" "$f" || echo "FAILED $c $g" >&2'
# 每種設定的格子照局號接起來（--merge 會檢查局號連續）
$RUN --merge "$OUT/cold.json" "$OUT/cells"
