#!/usr/bin/env bash
# Wave 0（#433）冷啟動對照：每一格（一種設定 × 一局）各開一個全新的程序跑，程序裡沒有任何先前的局，
# 結果不受快取或模組層殘留狀態影響。全部成功才寫 cold.json 和完成回條 DONE.json。
#
#   cd packages/server && bash scripts/wave0_cold.sh <輸出目錄> [起始局號=0] [局數=100] [種子=20261207] [平行數=4]
#   node <輸出目錄>/harness.cjs --compare 基準/cold.json 候選/cold.json --strict --expect-start 0 --expect-games 1000
#
# 這支腳本保證的事（`scripts/wave0_selftest.sh` 逐項實跑驗證）：
#   - 來源是一個確切的提交：原始碼（packages/server/src、packages/shared/src、pnpm-lock.yaml）有未提交的變更就不跑。
#   - 環境固定：每一格在 `env -i`（只留 PATH、HOME、TZ=UTC、LANG、W0_*）底下跑；呼叫端有 AVALON_TUNING* 就直接拒跑。
#   - manifest（RUN.json）由實際要跑的打包檔自己算：種子、範圍、提交、原始碼樹雜湊、工具雜湊、打包檔雜湊、
#     實際生效的預設調參雜湊、環境指紋、Node 版本、12 種設定。續跑時任何一項不同就中止（結束碼 3）。
#   - 每一格寫入同一份來源，外加自己實際跑的設定與局號；續跑和合併前每一格都重驗（來源＝manifest、檔名＝內容）。
#     非空但不合格的格檔不會被當成已完成：預設中止（結束碼 4）；`W0_REQUEUE_BAD=1` 會把它們搬到 rejected/ 後重跑。
#   - 同一個輸出目錄同時只准一個執行（flock；結束碼 5）。
#   - 一開始就移除舊的 cold.json／DONE.json；有任何一格失敗、缺格或被中斷，就不會有這兩個檔。
#   - 收到 SIGTERM／SIGINT：停掉整個工作程序群組並等它們全部退出才結束（結束碼 130），不留孤兒繼續寫檔。
#   - run.log 每次執行往後加，不覆寫。
set -euo pipefail
OUT=${1:?輸出目錄}; START=${2:-0}; N=${3:-100}; SEED=${4:-20261207}; JOBS=${5:-4}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(git -C "$HERE" rev-parse --show-toplevel)
SRC_PATHS=(packages/server/src packages/shared/src pnpm-lock.yaml)
TOOLS=("$HERE/tuningDeterminism.ts" "$HERE/wave0Check.ts" "$HERE/wave0_cold.sh")

OVERRIDES=$(env | grep -E '^AVALON_TUNING' | cut -d= -f1 | tr '\n' ' ' || true)
if [ -n "$OVERRIDES" ]; then
  echo "環境裡有調參覆寫，不跑：$OVERRIDES" >&2
  exit 2
fi
if [ -n "$(git -C "$ROOT" status --porcelain -- "${SRC_PATHS[@]}")" ]; then
  echo "原始碼有未提交的變更，不跑（來源必須是一個確切的提交）：" >&2
  git -C "$ROOT" status --porcelain -- "${SRC_PATHS[@]}" >&2
  exit 2
fi

mkdir -p "$OUT/cells"
OUT=$(cd "$OUT" && pwd)
exec 9>"$OUT/.lock"
if ! flock -n 9; then
  echo "這個輸出目錄正在被另一個執行使用：$OUT" >&2
  exit 5
fi
LOG="$OUT/run.log"
log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$LOG"; }
# 完成回條只屬於「這一次全部成功」的執行：一開始就拿掉。
rm -f "$OUT/cold.json" "$OUT/cold.json.tmp" "$OUT/DONE.json" "$OUT/DONE.json.tmp" "$OUT"/cells/*.tmp

W0_COMMIT=$(git -C "$ROOT" rev-parse HEAD)
W0_SRC_HASH=$(git -C "$ROOT" ls-files -s -- "${SRC_PATHS[@]}" | sha256sum | cut -d' ' -f1)
W0_TOOL_HASH=$(cat "${TOOLS[@]}" | sha256sum | cut -d' ' -f1)
NODE_BIN=$(command -v node)
HARNESS="$OUT/harness.cjs"
# 固定的環境：除了這幾個以外什麼都不帶進去。
clean() { env -i PATH="$PATH" HOME="$HOME" TZ=UTC LANG=C.UTF-8 W0_COMMIT="$W0_COMMIT" W0_SRC_HASH="$W0_SRC_HASH" W0_TOOL_HASH="$W0_TOOL_HASH" W0_SRC_DIRTY=0 "$@"; }

ESBUILD=$(node -e "console.log(require.resolve('esbuild/bin/esbuild',{paths:[require.resolve('tsx/package.json')]}))")
# 打包檔固定寫到同一個檔名（內容和輸出路徑有關，這樣同一個目錄重建出來的雜湊才會相同）；先放到一旁，manifest 對過才換上去。
if [ -e "$HARNESS" ]; then mv "$HARNESS" "$OUT/harness.prev.cjs"; fi
(cd "$HERE/.." && "$ESBUILD" scripts/tuningDeterminism.ts --bundle --platform=node --format=cjs --alias:@avalon/shared=../shared/src --outfile="$HARNESS" --log-level=warning)
MANIFEST=$(clean "$NODE_BIN" "$HARNESS" --fingerprint --seed "$SEED" --start "$START" --games "$N")
log "START pid=$$ jobs=$JOBS manifest=$MANIFEST"
if ! printf '%s' "$MANIFEST" | clean "$NODE_BIN" "$HARNESS" --check-manifest "$OUT"; then
  log "ABORT manifest mismatch"
  if [ -e "$OUT/harness.prev.cjs" ]; then mv "$OUT/harness.prev.cjs" "$HARNESS"; fi
  exit 3
fi
rm -f "$OUT/harness.prev.cjs"

PLAN="$OUT/plan.tsv"
QUAR=()
if [ "${W0_REQUEUE_BAD:-}" = 1 ]; then QUAR=(--quarantine "$OUT/rejected/$(date -u +%Y%m%dT%H%M%SZ)"); fi
if ! clean "$NODE_BIN" "$HARNESS" --plan "$OUT" "${QUAR[@]}" > "$PLAN" 2>> "$LOG"; then
  echo "目錄裡有不合格的格檔（看 $LOG）；確認後用 W0_REQUEUE_BAD=1 搬開重跑，或換新目錄" >&2
  log "ABORT bad cells"
  exit 4
fi
log "PLAN todo=$(wc -l < "$PLAN") existing_ok=$((12 * N - $(wc -l < "$PLAN")))"

FAILED_RUN="$OUT/failed.run"
: > "$FAILED_RUN"
export W0_COMMIT W0_SRC_HASH W0_TOOL_HASH NODE_BIN HARNESS SEED LOG FAILED_RUN
PG=""
alive() { pgrep -g "$PG" >/dev/null 2>&1 || kill -0 "$PG" 2>/dev/null; }
stop_workers() {
  [ -n "$PG" ] || return 0
  # 群組和帶頭的那個程序都送：訊號若搶在 setsid 生效之前到，群組還不存在，只有帶頭程序收得到。
  kill -TERM -- "-$PG" 2>/dev/null || true; kill -TERM "$PG" 2>/dev/null || true
  for _ in $(seq 1 100); do alive || break; sleep 0.1; done
  while alive; do
    kill -KILL -- "-$PG" 2>/dev/null || true; kill -KILL "$PG" 2>/dev/null || true
    sleep 0.1
  done
  wait "$PG" 2>/dev/null || true
}
on_signal() {
  trap '' TERM INT
  log "INTERRUPTED signal=$1; stopping workers pg=$PG"
  stop_workers
  rm -f "$OUT"/cells/*.tmp "$OUT/cold.json" "$OUT/cold.json.tmp" "$OUT/DONE.json" "$OUT/DONE.json.tmp"
  log "INTERRUPTED workers gone; cells=$(find "$OUT/cells" -name '*.json' | wc -l)"
  exit 130
}
trap 'on_signal TERM' TERM
trap 'on_signal INT' INT

# 工作程序自成一個程序群組（setsid），收到訊號時整組一起停。
setsid xargs -r -P "$JOBS" -d '\n' -n 1 bash -c '
  IFS=$'"'"'\t'"'"' read -r c g f <<<"$0"
  if env -i PATH="$PATH" HOME="$HOME" TZ=UTC LANG=C.UTF-8 W0_COMMIT="$W0_COMMIT" W0_SRC_HASH="$W0_SRC_HASH" W0_TOOL_HASH="$W0_TOOL_HASH" W0_SRC_DIRTY=0 \
       "$NODE_BIN" "$HARNESS" --cell "$c" "$g" --seed "$SEED" --out "$f" >/dev/null 2>"$f.err"; then
    rm -f "$f.err"
  else
    rm -f "$f" "$f.tmp"
    printf "%s\t%s\n" "$c" "$g" >> "$FAILED_RUN"
    printf "%s FAILED %s %s\n" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$c" "$g" >> "$LOG"
  fi' < "$PLAN" &
# 非互動的腳本裡，背景工作不是群組帶頭者，setsid 不會再分叉：它的程序編號就是新群組的編號。
PG=$!
wait "$PG" || true
stop_workers
trap - TERM INT

NFAIL=$(wc -l < "$FAILED_RUN")
if [ "$NFAIL" -ne 0 ]; then
  echo "這一次有 $NFAIL 格失敗（看 $LOG 和 cells/*.err）；沒有寫 cold.json" >&2
  log "ABORT failed_cells=$NFAIL"
  exit 1
fi
if ! clean "$NODE_BIN" "$HARNESS" --merge-cells "$OUT" >> "$LOG" 2> "$OUT/merge.err"; then
  cat "$OUT/merge.err" >&2
  rm -f "$OUT/cold.json" "$OUT/cold.json.tmp" "$OUT/DONE.json" "$OUT/DONE.json.tmp"
  log "ABORT merge failed: $(head -c 300 "$OUT/merge.err" | tr '\n' ' ')"
  exit 1
fi
rm -f "$OUT/merge.err"
log "DONE cold.json sha256=$(sha256sum "$OUT/cold.json" | cut -d' ' -f1) failed_cells=0"
tail -n 14 "$LOG" | grep -v ' START \| PLAN ' || true
