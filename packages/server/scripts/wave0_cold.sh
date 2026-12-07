#!/usr/bin/env bash
# Wave 0（#433）冷啟動對照：每一格（一種設定 × 一局）各開一個全新的程序跑，程序裡沒有任何先前的局，
# 結果不受快取或模組層殘留狀態影響。跑完用嚴格模式接成一份（缺格、重複、空檔、不同版本的格子都會讓合併失敗）。
#
#   cd packages/server && bash scripts/wave0_cold.sh <輸出目錄> [起始局號=0] [局數=100] [種子=20261207] [平行數=4]
#   npx tsx scripts/tuningDeterminism.ts --compare 基準/cold.json 候選/cold.json --strict --expect-start 0 --expect-games 1000
#
# 來源：每一格都寫入種子、原始碼提交、原始碼樹雜湊、工具雜湊。原始碼（packages/server/src、packages/shared/src、pnpm-lock.yaml）
# 有未提交的變更就不跑。輸出目錄第一次跑時寫下 RUN.json；之後續跑（已跑完的格子跳過）時版本、種子、範圍、工具有任何不同就中止，
# 不會把不同版本的格子混在一起。run.log 每次執行往後加，不覆寫。
#
# 12 種設定 × N 局 = 12N 個程序。先用 tsx 自帶的 esbuild 把腳本包成一個檔（同一份原始碼，只省掉每個程序重新轉譯的時間，每格約 2 秒）；
# `W0_NO_BUNDLE=1` 改回每格直接用 tsx 跑（每格約 4 秒，結果應逐格相同）。
set -euo pipefail
OUT=${1:?輸出目錄}; START=${2:-0}; N=${3:-100}; SEED=${4:-20261207}; JOBS=${5:-4}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(git -C "$HERE" rev-parse --show-toplevel)
SRC_PATHS=(packages/server/src packages/shared/src pnpm-lock.yaml)
TOOLS=("$HERE/tuningDeterminism.ts" "$HERE/wave0Check.ts" "$HERE/wave0_cold.sh")

if [ -n "$(git -C "$ROOT" status --porcelain -- "${SRC_PATHS[@]}")" ]; then
  echo "原始碼有未提交的變更，不跑（來源必須是一個確切的提交）：" >&2
  git -C "$ROOT" status --porcelain -- "${SRC_PATHS[@]}" >&2
  exit 2
fi
W0_COMMIT=$(git -C "$ROOT" rev-parse HEAD)
W0_SRC_HASH=$(git -C "$ROOT" ls-files -s -- "${SRC_PATHS[@]}" | sha256sum | cut -d' ' -f1)
W0_TOOL_HASH=$(cat "${TOOLS[@]}" | sha256sum | cut -d' ' -f1)
W0_SRC_DIRTY=0
NODE_V=$(node -p process.version)
export W0_COMMIT W0_SRC_HASH W0_TOOL_HASH W0_SRC_DIRTY

mkdir -p "$OUT/cells"
MANIFEST=$(printf '{"seed":"%s","start":%s,"games":%s,"commit":"%s","srcHash":"%s","toolHash":"%s","node":"%s"}' \
  "$SEED" "$START" "$N" "$W0_COMMIT" "$W0_SRC_HASH" "$W0_TOOL_HASH" "$NODE_V")
if [ -e "$OUT/RUN.json" ]; then
  if [ "$(cat "$OUT/RUN.json")" != "$MANIFEST" ]; then
    echo "這個輸出目錄是別的版本／種子／範圍／工具跑的，不能續跑：" >&2
    echo "  目錄裡：$(cat "$OUT/RUN.json")" >&2
    echo "  這一次：$MANIFEST" >&2
    exit 3
  fi
elif [ -n "$(ls -A "$OUT/cells")" ]; then
  echo "輸出目錄已經有格子但沒有 RUN.json（來源不明），請換一個新的目錄" >&2
  exit 3
else
  printf '%s' "$MANIFEST" > "$OUT/RUN.json"
fi
LOG="$OUT/run.log"
log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$LOG"; }
rm -f "$OUT"/cells/*.tmp
log "START manifest=$MANIFEST jobs=$JOBS existing_cells=$(find "$OUT/cells" -name '*.json' | wc -l)"

if [ "${W0_NO_BUNDLE:-}" = 1 ]; then
  RUN="npx tsx $HERE/tuningDeterminism.ts"
  log "RUNNER tsx"
else
  ESBUILD=$(node -e "console.log(require.resolve('esbuild/bin/esbuild',{paths:[require.resolve('tsx/package.json')]}))")
  (cd "$HERE/.." && "$ESBUILD" scripts/tuningDeterminism.ts --bundle --platform=node --format=cjs --alias:@avalon/shared=../shared/src --outfile="$OUT/harness.cjs" --log-level=warning)
  RUN="node $OUT/harness.cjs"
  log "RUNNER bundle sha256=$(sha256sum "$OUT/harness.cjs" | cut -d' ' -f1)"
fi
export RUN SEED LOG

CONFIGS=(default human:ai human:weakHuman human:avgHuman human:strongHuman knights
  exploiter:iron-conservative-blue exploiter:fake-outer-white-red exploiter:merlin-vote-hunter-assassin
  exploiter:tail-chaos-red exploiter:merlin-anti-tier-blue exploiter:r1-always-hide-red)
for ci in "${!CONFIGS[@]}"; do
  for ((g = START; g < START + N; g++)); do
    f="$OUT/cells/c$(printf %02d "$ci")_g$(printf %05d "$g").json"
    [ -s "$f" ] || printf '%s\t%s\t%s\n' "${CONFIGS[$ci]}" "$g" "$f"
  done
done | xargs -P "$JOBS" -d '\n' -n 1 bash -c 'IFS=$'"'"'\t'"'"' read -r c g f <<<"$0"; if $RUN --games 1 --start "$g" --seed "$SEED" --only "$c" --out "$f.tmp" >/dev/null 2>"$f.err"; then mv "$f.tmp" "$f"; rm -f "$f.err"; else printf "%s FAILED %s %s\n" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$c" "$g" >> "$LOG"; echo "FAILED $c $g" >&2; fi' || true

FAILED=$(grep -c ' FAILED ' "$LOG" || true)
HAVE=$(find "$OUT/cells" -name '*.json' | wc -l)
log "CELLS have=$HAVE expected=$((12 * N)) failed_lines_total=$FAILED"
if [ "$HAVE" -ne $((12 * N)) ]; then
  echo "格子不齊：$HAVE／$((12 * N))（看 $LOG 和 cells/*.err）" >&2
  exit 1
fi
# 每種設定的格子照局號接起來：嚴格模式（來源每格相同、固定 12 種設定、局號剛好 START 起 N 局、沒有缺格重複空檔）
$RUN --merge "$OUT/cold.json" "$OUT/cells" --strict --expect-start "$START" --expect-games "$N" | tee -a "$LOG"
log "DONE cold.json sha256=$(sha256sum "$OUT/cold.json" | cut -d' ' -f1)"
