#!/usr/bin/env python3
"""#333: 公開 ACD/RWS 的首輪派隊頻率；Python 3.9+ 標準函式庫。

從 repo 根目錄：
  python3 scripts/research/blue_follow_rate.py

請勿把「1-2/1-3 提議」誤作「第二局 2-1 三加一」：
10 人局第一局隊伍為 3 人；第二局才為 4 人。
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ACD = ROOT / "docs/ai/gap/acd-openings.json"
RWS = ROOT / "docs/ai/gap/rws-trajectory.json"
PACKED = ROOT / "docs/ai/gap/rws-fresh/trajectory-0-12600.json"
ROLES = ("merlin", "percival", "assassin", "morgana", "mordred", "oberon")
EVIL = frozenset(("assassin", "morgana", "mordred", "oberon"))
CLASSES = {
    2: ("延伸", "修正", "反邊", "新分支"),
    3: ("綜合", "跟1-1", "跟1-2", "交集", "第三分支"),
}
Z = 1.959963984540054


def wilson(count: int, n: int) -> tuple[float, float]:
    """95% Wilson two-sided CI for one binomial proportion, in percent."""
    if n <= 0 or count < 0 or count > n:
        raise ValueError("Invalid binomial count")
    p = count / n
    denom = 1 + Z * Z / n
    mid = (p + Z * Z / (2 * n)) / denom
    half = Z * math.sqrt(p * (1 - p) / n + Z * Z / (4 * n * n)) / denom
    return max(0.0, 100 * (mid - half)), min(100.0, 100 * (mid + half))


def fmt(count: int, n: int) -> str:
    low, high = wilson(count, n)
    return f"{100 * count/n:.1f}% [{low:.1f}, {high:.1f}]"


def decode_config(config: int) -> list[str]:
    """對應 packages/server/src/arena/fullCoverage.ts decodeConfig (位置 0..9)。"""
    if config < 0 or config >= 151_200:
        raise ValueError("ACD 配置超出範圍")
    seats = ["loyal"] * 10
    free = list(range(10))
    rest = config
    for role in ROLES:
        slot = rest % len(free)
        rest //= len(free)
        seat = free.pop(slot)
        seats[seat] = role
    return seats


def proposal(text: str) -> set[str]:
    """r1 '317.137'：點號左是派隊順序，右是座位排序；只取集合。"""
    raw = text.split(".")[0]
    if len(raw) != 3 or len(set(raw)) != 3 or not set(raw) <= set("0123456789"):
        raise ValueError(f"Unexpected 3-seat team: {text!r}")
    return set(raw)


def add_stat(stats: dict, key: tuple, strict: bool, plus_one: bool, cls_code: str) -> None:
    v = stats[key]
    v["n"] += 1
    v["strict"] += int(strict)
    v["plus_one"] += int(plus_one)
    v["class_" + cls_code] += 1


def packed_role_stats(packed: dict) -> dict:
    """只對 base、前 12,600 局做事後角色分層，不誤稱全 ACD。"""
    positions = packed["positions"]
    base = packed["lines"]["base"]
    cls = base["cls"]
    rows = base["r1"]
    if len(rows) != 12_600 or len(positions) != len(rows) or len(cls) != len(rows) * 3:
        raise ValueError("Unexpected RWS packed schema")
    stats = defaultdict(lambda: defaultdict(int))
    seen_cls = {2: defaultdict(int), 3: defaultdict(int)}
    for i, position in enumerate(positions):
        parts = rows[i].split("|")
        if len(parts) != 3:
            raise ValueError("Incomplete 1-1 to 1-3 proposals")
        t1, t2, t3 = [proposal(p) for p in parts]
        codes = cls[i * 3:i * 3 + 3]
        seats = decode_config(position * 7919 % 151_200)
        for stage, current, previous, rank, cls_code in (
            (2, t2, t1, 1, codes[1]),
            (3, t3, t2, 2, codes[2]),
        ):
            if not cls_code.isdigit() or int(cls_code) >= len(CLASSES[stage]):
                raise ValueError(f"Unknown class {stage}: {cls_code}")
            role = seats[rank]
            side = "紅方" if role in EVIL else "藍方"
            overlap = len(current & previous)
            # 交集=3 才是完全照派；交集=2 是 3 人隊「留兩人換一人」。
            add_stat(stats, (stage, side), overlap == 3, overlap == 2, cls_code)
            add_stat(stats, (stage, role), overlap == 3, overlap == 2, cls_code)
            seen_cls[stage][cls_code] += 1
    for stage in (2, 3):
        if sum(seen_cls[stage].values()) != 12_600:
            raise ValueError("Stage class coverage mismatch")
    return stats


def aggregate_rows(acd: dict) -> list[tuple]:
    bot = next(line for line in acd["lines"] if line["id"] == "base")
    if bot["games"] != 151_200 or acd["humans"]["games"] != 2_172:
        raise ValueError("Unexpected ACD/human denominator")
    rows = []
    for stage in (2, 3):
        for cls_name in CLASSES[stage]:
            # JSON 完整 ACD 的比例是有理數；乘 151,200 還原精確計數。
            k_bot = round(bot["cls" + str(10 + stage)][cls_name] * bot["games"])
            k_human = acd["humans"]["c" + str(10 + stage)][cls_name]["all"]["n"]
            rows.append((stage, cls_name, k_bot, bot["games"], k_human, 2_172))
    for stage in (2, 3):
        selected = [r for r in rows if r[0] == stage]
        if sum(r[2] for r in selected) != 151_200 or sum(r[4] for r in selected) != 2_172:
            raise ValueError("Category totals mismatch")
    return rows


def branch_rows(rws: dict) -> list[tuple]:
    n_human, n_bot = rws["humans"]["games"], rws["botAcd"]["games"]
    if n_human != 2_199 or n_bot != 151_200:
        raise ValueError("Unexpected branch denominator")
    rows = []
    for b in rws["branches"]:
        h, bot = b["human"], b["bot"]
        delta = 100 * (bot / n_bot - h / n_human)
        rows.append((b["branch"], h, n_human, bot, n_bot, delta))
    return sorted(rows, key=lambda row: row[-1], reverse=True)


def main() -> None:
    acd = json.loads(ACD.read_text(encoding="utf-8"))
    rws = json.loads(RWS.read_text(encoding="utf-8"))
    packed = json.loads(PACKED.read_text(encoding="utf-8"))
    print("### 1-2 / 1-3 的全 ACD × 真人彙總（Wilson 95%）")
    print("| 提議 | 類別 | 機器人 k/n、勝率 [95%] | 真人 k/n、勝率 [95%] | 機器人−真人 (pp) |")
    print("|---|---|---|---|---:|")
    for stage, name, bot, n_bot, human, n_human in aggregate_rows(acd):
        diff = 100 * (bot / n_bot - human / n_human)
        print(f"| 1-{stage} | {name} | {bot}/{n_bot}：{fmt(bot, n_bot)} "
              f"| {human}/{n_human}：{fmt(human, n_human)} | {diff:+.1f} |")
    print("\n### 12,600 局 1-2/1-3 隊長角色分組：完全照派、留兩人換一人（Wilson 95%）")
    print("| 提議 | 隊長陣營 | n | 完全照派 k/n、比例 [95%] | 留兩人換一人 k/n、比例 [95%] |")
    print("|---|---|---:|---|---|")
    stats = packed_role_stats(packed)
    for stage in (2, 3):
        for side in ("藍方", "紅方"):
            v = stats[(stage, side)]
            print(f"| 1-{stage} | {side} | {v['n']} | {v['strict']}/{v['n']}：{fmt(v['strict'], v['n'])} "
                  f"| {v['plus_one']}/{v['n']}：{fmt(v['plus_one'], v['n'])} |")
    print("\n### 角色細分（12,600 局，每格 1-2/1-3 的真實隊長角色）")
    print("| 提議 | 角色 | n | 完全照派 k/n [95%] | 留二換一 k/n [95%] |")
    print("|---|---|---:|---|---|")
    for stage in (2, 3):
        for role in ("merlin", "percival", "loyal", "assassin", "morgana", "mordred", "oberon"):
            v = stats[(stage, role)]
            print(f"| 1-{stage} | {role} | {v['n']} | {v['strict']}/{v['n']}：{fmt(v['strict'], v['n'])} "
                  f"| {v['plus_one']}/{v['n']}：{fmt(v['plus_one'], v['n'])} |")
    print("\n### 26 條事後分支：頻率差最大的前三多與前三少")
    print("| 分支 | 機器人 k/151,200 [95%] | 真人 k/2,199 [95%] | 差 (pp) |")
    print("|---|---|---|---:|")
    branches = branch_rows(rws)
    for name, h, nh, bot, nb, d in branches[:3] + list(reversed(branches[-3:])):
        print(f"| {name} | {bot}/{nb}：{fmt(bot, nb)} | {h}/{nh}：{fmt(h, nh)} | {d:+.1f} |")
    print("\n注意：1-2/1-3 都是第一局 3 人提議；第二局『三加一』的 4 人隊不在 r1。")
    print("類別『跟1-1／跟1-2』不等於完全照派；真人沒有公開逐局提議可算嚴格照派或隊長陣營。")
    print("26 分支是事後挑選，CI 不是多重比較後的因果證據。")


if __name__ == "__main__":
    main()
