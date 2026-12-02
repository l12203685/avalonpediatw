#!/usr/bin/env python3
"""Reproduce public arena aggregates without printing player names or IDs.

Run: python3 scripts/research/arena_analysis.py --root .
Test: python3 scripts/research/arena_analysis.py --self-test

Python 3.9+, standard library only. CI in leaderboard.json is already
aggregated; without individual game records this script cannot re-bootstrap it.
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

ROLES = ("merlin", "percival", "loyal", "assassin", "morgana", "mordred", "oberon")
FIELDS = ("all", "good", "evil", *ROLES)
ZH = {"all": "整體", "good": "藍方", "evil": "紅方", "merlin": "梅林",
      "percival": "派西", "loyal": "忠臣", "assassin": "刺客",
      "morgana": "莫甘娜", "mordred": "莫德雷德", "oberon": "奧伯倫"}


def read(path):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("schema") != 1:
        raise ValueError("unsupported schema: " + Path(path).name)
    return data


def paired(bot, field):
    p = bot.get("paired") or {}
    c = (p.get("roles") or {}).get(field) if field in ROLES else p.get(field)
    if not isinstance(c, dict) or not all(isinstance(c.get(k), (int, float))
                                           for k in ("n", "diff", "low", "high")):
        return None
    if c["n"] <= 0 or c["high"] < c["low"]:
        return None
    return c


def summary(bots, field):
    a = [c for b in bots if (c := paired(b, field)) is not None]
    pos = sum(c["low"] > 0 for c in a)
    neg = sum(c["high"] < 0 for c in a)
    separated = sum((x["high"] < y["low"] or y["high"] < x["low"])
                    for i, x in enumerate(a) for y in a[i + 1:])
    return (len(a), sorted({int(c["n"]) for c in a}), pos, neg,
            len(a) - pos - neg, separated, len(a) * (len(a) - 1) // 2)


def day_valid(a):
    if not isinstance(a, list) or len(a) != 5:
        return False
    if not all(isinstance(x, (int, float)) and math.isfinite(x) for x in a):
        return False
    # This exact broad interval is a placeholder for not-yet-evaluated bots.
    return a[:3] != [1500, 805, 2195] and a[1] <= a[0] <= a[2]


def midranks(day):
    ordered = sorted(((ident, a[0]) for ident, a in day["bots"].items()
                      if ident != "baike" and day_valid(a)),
                     key=lambda p: (-p[1], p[0]))
    result = {}
    i = 0
    while i < len(ordered):
        j = i + 1
        while j < len(ordered) and ordered[j][1] == ordered[i][1]:
            j += 1
        avg = (i + 1 + j) / 2
        for k in range(i, j):
            result[ordered[k][0]] = avg
        i = j
    return result


def spearman(a, b):
    common = sorted(a.keys() & b.keys())
    n = len(common)
    if n < 3:
        return n, None
    am = sum(a[k] for k in common) / n
    bm = sum(b[k] for k in common) / n
    num = sum((a[k] - am) * (b[k] - bm) for k in common)
    aa = sum((a[k] - am) ** 2 for k in common)
    bb = sum((b[k] - bm) ** 2 for k in common)
    return n, num / math.sqrt(aa * bb) if aa and bb else None


def output(root):
    data = read(root / "arena" / "leaderboard.json")
    bots = data.get("bots", [])
    if not isinstance(bots, list):
        raise ValueError("bots is not an array")
    house = sorted((b for b in bots if b.get("source") == "house"),
                   key=lambda b: b["id"])
    anon = {b["id"]: f"H{i+1:02d}" for i, b in enumerate(house)}
    days = sorted((read(p) for p in (root / "arena" / "history").glob("*.json")),
                  key=lambda d: d["period"])
    if any(d.get("kind") != "day" for d in days):
        raise ValueError("history kind must be day")
    ranks = [midranks(d) for d in days]
    lines = [
        "# 擂台資料重算結果",
        "",
        f"- leaderboard.generatedAt={data.get('generatedAt')}，"
        f"games={data.get('games')}，全部 {len(bots)} 隻；house={len(house)}。",
        "- 結果是對 ~baike~ 基準的**配對勝率差（百分點）**；"
        "95% CI 來自原始 ~paired.low/high~，非本程式重新 bootstrap。",
        "- house 僅顯示按 ID 字典序生成的 Hxx 快照別名；"
        "**絕不輸出顯示名稱、原 ID、作者或真人局紀錄**。",
        "",
        "## 分角色信賴區間統計（house）",
        "",
        "| 分組 | 個數 | 每隻 n | CI 全正 | CI 全負 | CI 含零 | 兩兩 CI 不重疊 |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for f in FIELDS:
        total, n, positive, negative, undecided, different, pairs = summary(house, f)
        lines.append(f"| {ZH[f]} | {total} | {','.join(map(str, n))} | "
                     f"{positive} | {negative} | {undecided} | {different}/{pairs} |")
    lines.extend(["", "## 各組最高兩個點估計（不等於顯著最強）", "",
                  "| 分組 | 匿名代碼 | 相對基準差 pp [95% CI] | n |",
                  "|---|---|---|---:|"])
    for f in FIELDS:
        candidates = [b for b in house if paired(b, f) is not None]
        candidates.sort(key=lambda b: (-paired(b, f)["diff"], b["id"]))
        for b in candidates[:2]:
            q = paired(b, f)
            lines.append(f"| {ZH[f]} | {anon[b['id']]} | "
                         f"{q['diff']:+.1f} [{q['low']:+.1f}, {q['high']:+.1f}] "
                         f"| {q['n']} |")
    lines.extend(["", "## 每日快照品質", "",
                  "| 日期 | games | runs | 有效騎士 | 不可靠（佔位／缺值） |",
                  "|---|---:|---:|---:|---:|"])
    for d, rank in zip(days, ranks):
        total = sum(k != "baike" for k in d["bots"])
        lines.append(f"| {d['period']} | {d['games']} | {d['runs']} | "
                     f"{len(rank)} | {total - len(rank)} |")
    lines.extend(["", "## 名次穩定度（同 ID 配對，ties 使用平均名次）", "",
                  "| 比較日期 | 有效配對 n | Spearman rho |",
                  "|---|---:|---:|"])
    for i in range(1, len(days)):
        n, rho = spearman(ranks[i-1], ranks[i])
        lines.append(f"| {days[i-1]['period']} → {days[i]['period']} | "
                     f"{n} | {rho:+.3f} |" if rho is not None else
                     f"| {days[i-1]['period']} → {days[i]['period']} | {n} | 無法估 |")
    if len(days) >= 2:
        n, rho = spearman(ranks[0], ranks[-1])
        lines.append(f"| 首日 → 末日 | {n} | {rho:+.3f} |" if rho is not None
                     else f"| 首日 → 末日 | {n} | 無法估 |")
    lines.extend([
        "", "## 解讀限制",
        "",
        "- 每日 ~games~ 是檔案的總局數，不是個別騎士的獨立有效 ~n~；"
        "角色的 ~paired.n~ 才是該組配對座位數。",
        "- ~arena/history~ 只記分數快照 ~[overall,low,high,red,blue]~；"
        "沒有每日分角色的樣本數，無法從快照估逐日勝率信賴區間。",
        "- 廣區間佔位值 ~[1500,805,2195,...]~ 會排除於 Spearman 計算；"
        "跨日更換模型、seed、樣本時，rho 僅描述快照排序相關。",
        "- CI 不重疊是保守描述，CI 重疊不能證明兩騎士相同；"
        "各組多重比較未校正，不可直接拿來宣稱最強。",
        "- 只有彙總輸出，無法從這些檔案重算原本 CI 的 bootstrap；"
        "不能代替 ~docs/ai/rsi/gates.json~ 的門檻。",
    ])
    return "\n".join(lines).replace("~", chr(96)) + "\n"


def selftest():
    assert not day_valid([1500, 805, 2195, 1500, 1500])
    assert day_valid([1510, 1490, 1530, 1510, 1510])
    a = {"bots": {"baike": [1500]*5,
                  "x": [1510,1490,1530,0,0], "y": [1510,1490,1530,0,0],
                  "z": [1490,1470,1510,0,0]}}
    assert midranks(a) == {"x": 1.5, "y": 1.5, "z": 3.0}
    assert abs(spearman({"x":1,"y":2,"z":3}, {"x":3,"y":2,"z":1})[1]+1)<1e-10
    a = [{"paired": {"all": {"n": 20, "diff": 1, "low":0.2, "high":1.4}}},
         {"paired": {"all": {"n": 20, "diff":-1, "low":-1.4,"high":-0.2}}}]
    assert summary(a, "all")[5:] == (1,1)
    print("PASS: selftest (placeholder, tied ranks, Spearman, CI)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--root", type=Path, default=Path("."))
    ap.add_argument("--self-test", action="store_true")
    args = ap.parse_args()
    if args.self_test:
        selftest()
    else:
        print(output(args.root.resolve()), end="")
