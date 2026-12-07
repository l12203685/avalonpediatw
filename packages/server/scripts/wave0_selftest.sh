#!/usr/bin/env bash
# Wave 0（#433）冷啟動工具的實跑自我檢查：每一項都真的把 wave0_cold.sh 跑起來（小範圍，12 種設定 × 1～3 局），
# 檢查「該失敗的會失敗、失敗後沒有完成回條、中斷後沒有殘留程序」。全部通過結束碼 0。
#
#   cd packages/server && bash scripts/wave0_selftest.sh [暫存目錄]
#
# 需要原始碼是乾淨的提交（和正式跑一樣）。大約 5 分鐘。
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
T=${1:-$(mktemp -d)}
mkdir -p "$T"; T=$(cd "$T" && pwd)
COLD="$HERE/wave0_cold.sh"
PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); echo "  通過  $*"; }
bad() { FAIL=$((FAIL + 1)); echo "  失敗  $*"; }
expect_rc() { if [ "$2" -eq "$1" ]; then ok "$3（結束碼 $2）"; else bad "$3（結束碼 $2，預期 $1）"; fi; }
no_receipt() { if [ ! -e "$1/cold.json" ] && [ ! -e "$1/DONE.json" ]; then ok "$2：沒有 cold.json／DONE.json"; else bad "$2：還留著 cold.json 或 DONE.json"; fi; }
has_receipt() { if [ -s "$1/cold.json" ] && [ -s "$1/DONE.json" ]; then ok "$2：有 cold.json 和 DONE.json"; else bad "$2：缺 cold.json 或 DONE.json"; fi; }
run() { bash "$COLD" "$@" > "$T/last.out" 2> "$T/last.err"; }
sha() { sha256sum "$1" | cut -d' ' -f1; }
edit() { python3 - "$@"; }

echo "1. 正常跑完（12 × 2 格）"
run "$T/a" 0 2 20261207 4; expect_rc 0 $? "正常執行"
has_receipt "$T/a" "正常執行"
H="node $T/a/harness.cjs"
$H --compare "$T/a/cold.json" "$T/a/cold.json" --strict --expect-start 0 --expect-games 2 > "$T/cmp.out" 2>&1; expect_rc 0 $? "嚴格比較（自己對自己）"
grep -q '比了 24 格' "$T/cmp.out" && ok "真的比了 24 格" || bad "沒有比到 24 格"
A_SHA=$(sha "$T/a/cold.json")

echo "2. 續跑同一個目錄：不重跑、結果相同"
run "$T/a" 0 2 20261207 4; expect_rc 0 $? "續跑"
grep -q 'PLAN todo=0 ' "$T/a/run.log" && ok "續跑沒有重跑任何一格" || bad "續跑重跑了格子"
[ "$(sha "$T/a/cold.json")" = "$A_SHA" ] && ok "cold.json 雜湊不變" || bad "cold.json 雜湊變了"

echo "3. 錯版混入：各格彼此一致，但和 RUN.json 的版本／種子／工具不同"
for field in commit seed toolHash bundleHash tuningHash; do
  rm -rf "$T/b"; cp -r "$T/a" "$T/b"; rm -f "$T/b/.lock"
  edit "$T/b/cells" "$field" <<'PY'
import json, sys, glob
d, field = sys.argv[1], sys.argv[2]
for f in glob.glob(d + '/*.json'):
    c = json.load(open(f))
    c['_meta'][field] = '5' * (40 if field == 'commit' else 8 if field == 'seed' else 64)
    json.dump(c, open(f, 'w'), separators=(',', ':'))
PY
  run "$T/b" 0 2 20261207 4; expect_rc 4 $? "每一格的 $field 都被換掉"
  no_receipt "$T/b" "每一格的 $field 都被換掉"
done
rm -rf "$T/b"; cp -r "$T/a" "$T/b"; rm -f "$T/b/.lock"
edit "$T/b/RUN.json" <<'PY'
import json, sys
m = json.load(open(sys.argv[1])); m['commit'] = '5' * 40
json.dump(m, open(sys.argv[1], 'w'), separators=(',', ':'))
PY
run "$T/b" 0 2 20261207 4; expect_rc 3 $? "RUN.json 的提交被換掉（各格仍一致）"
no_receipt "$T/b" "RUN.json 的提交被換掉"
rm -rf "$T/b"; cp -r "$T/a" "$T/b"; rm -f "$T/b/.lock"
run "$T/b" 0 2 999 4; expect_rc 3 $? "換種子續跑"
no_receipt "$T/b" "換種子續跑"
rm -rf "$T/b"; cp -r "$T/a" "$T/b"; rm -f "$T/b/.lock"
run "$T/b" 0 3 20261207 4; expect_rc 3 $? "換範圍續跑"
no_receipt "$T/b" "換範圍續跑"

echo "4. 交換格檔檔名"
rm -rf "$T/b"; cp -r "$T/a" "$T/b"; rm -f "$T/b/.lock"
mv "$T/b/cells/c00_g00001.json" "$T/b/x"; mv "$T/b/cells/c05_g00001.json" "$T/b/cells/c00_g00001.json"; mv "$T/b/x" "$T/b/cells/c05_g00001.json"
run "$T/b" 0 2 20261207 4; expect_rc 4 $? "交換兩個設定的檔名"
no_receipt "$T/b" "交換兩個設定的檔名"
rm -rf "$T/b"; cp -r "$T/a" "$T/b"; rm -f "$T/b/.lock"
for i in 00 01 02 03 04 05 06 07 08 09 10 11; do mv "$T/b/cells/c${i}_g00000.json" "$T/b/t$i"; done
for i in 0 1 2 3 4 5 6 7 8 9 10 11; do j=$(( (i + 1) % 12 )); mv "$T/b/t$(printf %02d $i)" "$T/b/cells/c$(printf %02d $j)_g00000.json"; done
run "$T/b" 0 2 20261207 4; expect_rc 4 $? "12 個設定的檔名整批輪換"
no_receipt "$T/b" "12 個設定的檔名整批輪換"

echo "5. 非空的壞格、空檔：不會被當成已完成"
rm -rf "$T/b"; cp -r "$T/a" "$T/b"; rm -f "$T/b/.lock"
echo '{"garbage":true}' > "$T/b/cells/c03_g00001.json"; : > "$T/b/cells/c04_g00000.json"
run "$T/b" 0 2 20261207 4; expect_rc 4 $? "有壞格與空檔時預設中止"
no_receipt "$T/b" "有壞格與空檔"
W0_REQUEUE_BAD=1 run "$T/b" 0 2 20261207 4; expect_rc 0 $? "W0_REQUEUE_BAD=1：搬開後重跑"
has_receipt "$T/b" "搬開重跑之後"
[ "$(ls "$T"/b/rejected/*/ | wc -l)" -eq 2 ] && ok "兩個壞檔被搬到 rejected/" || bad "rejected/ 裡不是兩個檔"
[ "$(sha "$T/b/cold.json")" = "$A_SHA" ] && ok "重跑後 cold.json 和原本逐位元相同" || bad "重跑後 cold.json 不同"

echo "6. 環境覆寫"
AVALON_TUNING_INNER_BLACK_EV_GATE_63=1 run "$T/c" 0 1 20261207 4; expect_rc 2 $? "帶 AVALON_TUNING_* 啟動腳本"
no_receipt "$T/c" "帶 AVALON_TUNING_* 啟動腳本"
M=$(cat "$T/a/RUN.json")
envfix() { env -i PATH="$PATH" HOME="$HOME" TZ=UTC LANG=C.UTF-8 \
  W0_COMMIT="$(printf '%s' "$M" | python3 -c 'import json,sys;print(json.load(sys.stdin)["commit"])')" \
  W0_SRC_HASH="$(printf '%s' "$M" | python3 -c 'import json,sys;print(json.load(sys.stdin)["srcHash"])')" \
  W0_TOOL_HASH="$(printf '%s' "$M" | python3 -c 'import json,sys;print(json.load(sys.stdin)["toolHash"])')" W0_SRC_DIRTY=0 "$@"; }
envfix node "$T/a/harness.cjs" --cell default 0 --seed 20261207 --out "$T/cell_ok.json" > /dev/null 2>&1; expect_rc 0 $? "固定環境直接跑一格"
cmp -s "$T/cell_ok.json" "$T/a/cells/c00_g00000.json" && ok "直接跑的那一格和批次裡的逐位元相同" || bad "直接跑的那一格和批次裡的不同"
envfix AVALON_TUNING_INNER_BLACK_EV_GATE_63=1 node "$T/a/harness.cjs" --cell default 0 --seed 20261207 --out "$T/cell_bad.json" > /dev/null 2> "$T/cell_bad.err"; rc=$?
[ "$rc" -ne 0 ] && [ ! -e "$T/cell_bad.json" ] && ok "直接跑一格時帶 AVALON_TUNING_*：拒跑、沒有輸出" || bad "直接跑一格時帶 AVALON_TUNING_* 沒有被拒（結束碼 $rc）"
envfix FOO=1 node "$T/a/harness.cjs" --cell default 0 --seed 20261207 --out "$T/cell_bad2.json" > /dev/null 2>&1; rc=$?
[ "$rc" -ne 0 ] && [ ! -e "$T/cell_bad2.json" ] && ok "直接跑一格時帶其他不在清單的變數：拒跑" || bad "不在清單的變數沒有被拒"
# 非嚴格的一般模式不擋環境，但調參雜湊要跟著變（同一局有／無覆寫，來源不能相同）
node "$T/a/harness.cjs" --games 1 --only default --seed 20261207 --out "$T/g0.json" > /dev/null 2>&1
AVALON_TUNING_INNER_BLACK_EV_GATE_63=1 node "$T/a/harness.cjs" --games 1 --only default --seed 20261207 --out "$T/g1.json" > /dev/null 2>&1
t0=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["_meta"]["tuningHash"])' "$T/g0.json"); t1=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["_meta"]["tuningHash"])' "$T/g1.json")
[ -n "$t0" ] && [ "$t0" != "$t1" ] && ok "有／無調參覆寫的來源（tuningHash）不同" || bad "有／無調參覆寫的來源相同"

echo "7. 輸出目錄加鎖"
bash "$COLD" "$T/d" 0 3 20261207 2 > "$T/d1.out" 2>&1 &
P1=$!
for _ in $(seq 1 200); do [ -e "$T/d/plan.tsv" ] && break; sleep 0.1; done
run "$T/d" 0 3 20261207 2; expect_rc 5 $? "同一個目錄的第二個執行"
kill -0 "$P1" 2>/dev/null && ok "第一個執行沒有被第二個影響，還在跑" || bad "第一個執行不見了"

echo "8. 真中斷：跑到一半送 SIGTERM"
for _ in $(seq 1 300); do [ "$(find "$T/d/cells" -name '*.json' | wc -l)" -ge 3 ] && break; sleep 0.1; done
kill -TERM "$P1"; wait "$P1"; rc=$?
expect_rc 130 $rc "SIGTERM 後的結束碼"
sleep 0.3
LEFT=$(pgrep -f "$T/d/harness.cjs" | wc -l)
[ "$LEFT" -eq 0 ] && ok "腳本結束時沒有殘留的工作程序" || bad "還有 $LEFT 個工作程序在跑"
no_receipt "$T/d" "中斷之後"
[ "$(find "$T/d/cells" -name '*.tmp' | wc -l)" -eq 0 ] && ok "沒有殘留的暫存檔" || bad "有殘留的暫存檔"
BEFORE=$(find "$T/d/cells" -name '*.json' | wc -l)
sleep 2
[ "$(find "$T/d/cells" -name '*.json' | wc -l)" -eq "$BEFORE" ] && ok "中斷後沒有東西繼續寫格檔（$BEFORE 格）" || bad "中斷後格檔數還在變"
grep -q 'INTERRUPTED workers gone' "$T/d/run.log" && ok "日誌記下中斷與收尾" || bad "日誌沒有中斷紀錄"
[ "$BEFORE" -lt 36 ] && ok "確實是跑到一半被打斷（$BEFORE／36）" || bad "中斷前就已經跑完，沒有驗到中斷"

echo "9. 中斷後續跑，和沒被中斷的一次跑完逐位元相同"
run "$T/d" 0 3 20261207 4; expect_rc 0 $? "中斷後續跑"
has_receipt "$T/d" "中斷後續跑"
run "$T/e" 0 3 20261207 4; expect_rc 0 $? "另一個目錄一次跑完"
[ "$(sha "$T/d/cold.json")" = "$(sha "$T/e/cold.json")" ] && ok "兩份 cold.json 逐位元相同" || bad "兩份 cold.json 不同"
node "$T/d/harness.cjs" --compare "$T/d/cold.json" "$T/e/cold.json" --strict --expect-start 0 --expect-games 3 > "$T/cmp2.out" 2>&1; expect_rc 0 $? "嚴格比較（中斷續跑 對 一次跑完）"

echo "10. 失敗或回條不對時，嚴格比較拒絕"
rm -rf "$T/f"; cp -r "$T/e" "$T/f"; rm -f "$T/f/DONE.json"
$H --compare "$T/e/cold.json" "$T/f/cold.json" --strict --expect-start 0 --expect-games 3 > /dev/null 2>&1; rc=$?; [ "$rc" -ne 0 ] && ok "少了 DONE.json：拒絕" || bad "少了 DONE.json 還通過"
rm -rf "$T/f"; cp -r "$T/e" "$T/f"
edit "$T/f/cold.json" <<'PY'
import json, sys
c = json.load(open(sys.argv[1])); c['default']['games'][0]['n'] += 1
json.dump(c, open(sys.argv[1], 'w'), separators=(',', ':'))
PY
$H --compare "$T/e/cold.json" "$T/f/cold.json" --strict --expect-start 0 --expect-games 3 > /dev/null 2>&1; rc=$?; [ "$rc" -ne 0 ] && ok "cold.json 被改過（和回條的雜湊不符）：拒絕" || bad "cold.json 被改過還通過"
$H --compare "$T/a/cold.json" "$T/e/cold.json" --strict --expect-start 0 --expect-games 3 > /dev/null 2>&1; rc=$?; [ "$rc" -ne 0 ] && ok "兩邊範圍不同（2 局 對 3 局）：拒絕" || bad "範圍不同還通過"
: > "$T/empty.json"; echo '{}' > "$T/emptyobj.json"
$H --compare "$T/emptyobj.json" "$T/emptyobj.json" > /dev/null 2>&1; rc=$?; [ "$rc" -ne 0 ] && ok "兩邊都是空集合（非嚴格也一樣）：拒絕" || bad "兩邊空集合還通過"
# 先成功、再失敗：失敗後不能留著先前成功的回條
echo '{"garbage":true}' > "$T/e/cells/c03_g00001.json"
run "$T/e" 0 3 20261207 4; expect_rc 4 $? "成功過的目錄後來出現壞格"
no_receipt "$T/e" "成功過的目錄後來失敗"

echo
echo "通過 $PASS、失敗 $FAIL（暫存目錄 $T）"
[ "$FAIL" -eq 0 ]
