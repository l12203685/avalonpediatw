#!/usr/bin/env bash
# 本機測試：用假的 gh 驗證各種跳過情況。執行：bash ops/branch-cleanup/test_cleanup.sh
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
A=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb

# 假的 gh：資料放在 $T/fx
mkdir -p "$T/fx"
cat > "$T/gh" <<'GH'
#!/usr/bin/env bash
fx="$FX"; args=("$@"); [ "${args[0]}" = api ] || exit 2
method=GET; path=""
for ((i=1;i<${#args[@]};i++)); do
  case "${args[i]}" in -X) method="${args[i+1]}"; i=$((i+1));; --jq) jqf="${args[i+1]}"; i=$((i+1));; *) path="${args[i]}";; esac
done
out() { if [ -n "${jqf:-}" ]; then jq -r "$jqf" <<<"$1"; else echo "$1"; fi; }
if [ "$method" = DELETE ]; then echo "${path#repos/o/r/git/refs/heads/}" >> "$fx/deleted.log"; exit 0; fi
case "$path" in
  "repos/o/r/pulls?state=open&per_page=100&page=1") cat "$fx/open_prs.json";;
  repos/o/r/pulls/*) f="$fx/pr_${path##*/}.json"; [ -f "$f" ] && cat "$f" || exit 1;;
  repos/o/r/git/ref/heads/*) n="${path#repos/o/r/git/ref/heads/}"; f="$fx/tip_${n//\//_}"; [ -f "$f" ] && out "{\"object\":{\"sha\":\"$(cat "$f")\"}}" || exit 1;;
  repos/o/r/branches/*) n="${path#repos/o/r/branches/}"; f="$fx/prot_${n//\//_}"; out "{\"protected\":$( [ -f "$f" ] && echo true || echo false )}";;
  *) exit 1;;
esac
GH
chmod +x "$T/gh"
fx="$T/fx"
pr() { echo "{\"merged\":$2,\"head\":{\"sha\":\"$3\",\"ref\":\"$4\"}}" > "$fx/pr_$1.json"; }
tip() { echo -n "$2" > "$fx/tip_${1//\//_}"; }

# 清單
{
  printf 'ok/one\t%s\t1\n' $A
  printf 'bad/sha\t%s\t2\n' $A
  printf 'has/openpr\t%s\t3\n' $A
  printf 'base/of-open\t%s\t4\n' $A
  printf 'main\t%s\t5\n' $A
  printf 'claude/tuning-audit\t%s\t6\n' $A
  printf 'prot/branch\t%s\t7\n' $A
  printf 'not/merged\t%s\t8\n' $A
  printf 'gone/branch\t%s\t9\n' $A
  printf 'pr/headmismatch\t%s\t10\n' $A
} > "$T/list.tsv"
for b in ok/one has/openpr base/of-open main claude/tuning-audit prot/branch not/merged pr/headmismatch; do tip "$b" $A; done
tip bad/sha $B
touch "$fx/prot_prot_branch"
pr 1 true $A ok/one; pr 2 true $A bad/sha; pr 3 true $A has/openpr; pr 4 true $A base/of-open
pr 5 true $A main; pr 6 true $A claude/tuning-audit; pr 7 true $A prot/branch
pr 8 false $A not/merged; pr 10 true $B pr/headmismatch
echo '[{"head":{"ref":"has/openpr"},"base":{"ref":"main"}},{"head":{"ref":"feature/x"},"base":{"ref":"base/of-open"}}]' > "$fx/open_prs.json"

run() { FX="$fx" GH_CMD="$T/gh" REPO=o/r LIST="$T/list.tsv" DRY_RUN="$1" OUT_DIR="$T/out$1" bash "$here/cleanup.sh" >/dev/null; }
fail=0
check() { if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1: got [$2] want [$3]"; fail=1; fi; }
reason() { awk -F'\t' -v b="$1" '$1==b{print $2}' "$T/out$2/skipped.tsv"; }

run true
check "dry-run 會刪清單" "$(cut -f1 "$T/outtrue/deleted.tsv" | tr '\n' ,)" "ok/one,"
check "dry-run 沒有真的刪" "$([ -f "$fx/deleted.log" ] && echo yes || echo no)" no
check "sha 不符跳過" "$(reason bad/sha true)" tip-changed
check "有 open PR（head）跳過" "$(reason has/openpr true)" has-open-pr
check "有 open PR（base）跳過" "$(reason base/of-open true)" has-open-pr
check "main 硬性排除" "$(reason main true)" hard-excluded
check "tuning-audit 硬性排除" "$(reason claude/tuning-audit true)" hard-excluded
check "受保護跳過" "$(reason prot/branch true)" protected-or-unknown
check "PR 未合併跳過" "$(reason not/merged true)" pr-not-merged
check "分支不存在跳過" "$(reason gone/branch true)" branch-missing-or-api-error
check "PR head.sha 不符跳過" "$(reason pr/headmismatch true)" pr-head-sha-mismatch

run false
check "真刪只刪 ok/one" "$(cat "$fx/deleted.log")" "ok/one"
check "真刪的 artifact 有 sha" "$(cat "$T/outfalse/deleted.tsv")" "$(printf 'ok/one\t%s\t1' $A)"

[ "$fail" = 0 ] && echo "ALL PASS" || { echo "SOME FAILED"; exit 1; }
