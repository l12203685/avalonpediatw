#!/usr/bin/env python3
"""公開版的問題牌譜清單（網站「牌譜紀錄」的「有問題的局」篩選讀這份）。

站長 2026-12-02：「有問題的局也可以直接跟牌譜記錄合在一起 修正按鈕那些也一起放過去 可以用篩選的把牌譜篩出來就好」。

跟 console:export 的 problem_games.json 同一套分組（packages/server/console_export.py 的 problem_rows／problem_records），
但只留公開安全的欄位：局號、日期、分組、問題、規則、細節、選項，和每個來源的 DC 牌譜格式文字（只有座位號碼與記號）。
不輸出玩家名字（不用 --names）；試算表原文只在沒有解析結果時才帶，而且每一行只留牌譜記號（數字、o／x、+／-、>、
刺殺／結果），有其他文字的行換成「（這行有文字，略）」。另外附上站長已經處理過的局（game_db_corrections.json 的鍵與處理方式、日期；
不帶 note）。

Usage:  python scripts/public_problem_games.py --out docs/data/problem_games.json [--srv packages/server] [--sha <git sha>]
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Mapping

ROOT = Path(__file__).resolve().parents[1]

# 一行原文只能有這些（牌譜記號）；其他字（暱稱、聊天）一律略過。
_SAFE_LINE = re.compile(r"^[0-9oxOX+\-?>: ,./()\s]*$")
_SAFE_PREFIX = re.compile(r"^(刺客刺殺|刺殺對象|刺殺|遊戲結果|結果)\s*[:：]\s*[0-9三藍紅死活躲刺被刀無xX\s]*$")
_LINK = re.compile(r"(https?://|www\.)", re.I)


def safe_raw(raw: str) -> str:
    out = []
    for line in raw.splitlines():
        t = line.strip()
        if not t or (_SAFE_LINE.match(t) or _SAFE_PREFIX.match(t)) and not _LINK.search(t):
            out.append(line.rstrip())
        else:
            out.append("（這行有文字，略）")
    return "\n".join(out)


def public_source(s: Mapping[str, Any]) -> dict[str, Any]:
    e: dict[str, Any] = {k: s[k] for k in ("id", "label", "date", "venue", "problem") if s.get(k)}
    if s.get("text"):
        e["text"] = s["text"]
    elif s.get("raw"):
        e["raw"] = safe_raw(str(s["raw"]))
    return e


def correction_kind(c: Mapping[str, Any]) -> str:
    if c.get("duplicateOf"):
        return "dup"
    if c.get("exclude"):
        return "exclude"
    if c.get("set"):
        return "set"
    return "other"


def build(srv: Path, sha: str, *, forced_facts: tuple[Path, str, str] | None = None) -> dict[str, Any]:
    sys.path.insert(0, str(srv))
    import console_export as CE  # noqa: E402  (packages/server)

    inputs = CE.load_inputs(srv, None, forced_facts=forced_facts)
    rows = CE.problem_rows(inputs["db"]["games"], inputs["excluded"], inputs["sources"], inputs["texts"])
    records, _missing = CE.problem_records(rows, inputs["sources"], inputs["texts"], inputs["snapshot"], None)
    pub_records: dict[str, Any] = {}
    for gid, rec in records.items():
        pub_records[gid] = {k: [public_source(s) for s in v] for k, v in rec.items() if isinstance(v, list)}
    corr = json.loads((srv / "game_db_corrections.json").read_text(encoding="utf-8")).get("corrections", {})
    handled = [{"id": k, "kind": correction_kind(v), "date": v.get("date", ""),
                **({"duplicateOf": v["duplicateOf"]} if v.get("duplicateOf") else {})}
               for k, v in corr.items() if isinstance(v, dict)]
    handled.sort(key=lambda h: (h["date"], h["id"]), reverse=True)
    games = [{k: r[k] for k in ("id", "group", "kind", "date", "venue", "problem", "detail", "rules", "options", "sourceLabel")
              if k in r} for r in rows]
    return {
        "format": "public-problem-games", "version": 1, "dbVersion": sha,
        "note": "公開版問題牌譜（scripts/public_problem_games.py）：只有局號、座位號碼與牌譜記號，沒有玩家名字。修正請用網站「牌譜紀錄」→「有問題的局」的按鈕送出意見，站長裁定後由例行同步寫進 game_db_corrections.json。",
        "groups": {g: CE.GROUP_LABELS[g] for g in CE.GROUPS},
        "games": games, "records": pub_records, "handled": handled,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", required=True)
    ap.add_argument("--srv", default=str(ROOT / "packages" / "server"))
    ap.add_argument("--sha", default="")
    ap.add_argument("--forced-facts", help="opt-in: private evidence from the same stats run as game_db.json")
    ap.add_argument("--forced-facts-batch", help="batch token from the producer step")
    ap.add_argument("--forced-facts-sha256", help="digest from the producer step")
    a = ap.parse_args(argv)
    sha = a.sha or subprocess.run(["git", "-C", str(ROOT), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    args = (a.forced_facts, a.forced_facts_batch, a.forced_facts_sha256)
    if any(arg is not None for arg in args):
        try:
            if not all(args):
                raise ValueError("incomplete evidence")
            data = build(Path(a.srv), sha, forced_facts=(Path(args[0]), args[1], args[2]))
        except (ValueError, OSError, KeyError, TypeError, IndexError, AttributeError, SystemExit):
            print("public problem games: current evidence or database disagrees; previous list left untouched",
                  file=sys.stderr)
            return 1
    else:
        data = build(Path(a.srv), sha)
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"public problem games: {len(data['games'])} games, {len(data['handled'])} handled -> {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
