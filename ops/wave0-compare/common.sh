# 共用函式（被 run_cells.sh 與 merge_compare.sh 引用）。
# 跟 packages/server/scripts/wave0_cold.sh 同一套做法：來源是確切的提交、`env -i` 乾淨環境、W0_* 來源標記。
SRC_PATHS=(packages/server/src packages/shared/src pnpm-lock.yaml)
TOOLS=(tuningDeterminism.ts wave0Check.ts wave0_cold.sh)

# w0_vars TREE：在目前 shell 設好 W0_COMMIT／W0_SRC_HASH／W0_TOOL_HASH。
w0_vars() {
  local tree=$1
  if [ -n "$(git -C "$tree" status --porcelain -- "${SRC_PATHS[@]}")" ]; then
    echo "原始碼有未提交的變更，不跑：$tree" >&2; return 2
  fi
  W0_COMMIT=$(git -C "$tree" rev-parse HEAD)
  W0_SRC_HASH=$(git -C "$tree" ls-files -s -- "${SRC_PATHS[@]}" | sha256sum | cut -d' ' -f1)
  W0_TOOL_HASH=$(cd "$tree/packages/server/scripts" && cat "${TOOLS[@]}" | sha256sum | cut -d' ' -f1)
  export W0_COMMIT W0_SRC_HASH W0_TOOL_HASH
}

# clean CMD...：固定環境（只留 PATH、HOME、TZ=UTC、LANG、W0_*）。
clean() {
  env -i PATH="$PATH" HOME="$HOME" TZ=UTC LANG=C.UTF-8 W0_COMMIT="$W0_COMMIT" W0_SRC_HASH="$W0_SRC_HASH" W0_TOOL_HASH="$W0_TOOL_HASH" W0_SRC_DIRTY=0 "$@"
}

# build_harness TREE OUTFILE：把 tuningDeterminism.ts 打包成單一 cjs。
build_harness() {
  local tree=$1 out=$2 esbuild
  mkdir -p "$(dirname "$out")"
  esbuild=$(cd "$tree/packages/server" && node -e "console.log(require.resolve('esbuild/bin/esbuild',{paths:[require.resolve('tsx/package.json')]}))")
  (cd "$tree/packages/server" && "$esbuild" scripts/tuningDeterminism.ts --bundle --platform=node --format=cjs --alias:@avalon/shared=../shared/src --outfile="$out" --log-level=warning)
}
