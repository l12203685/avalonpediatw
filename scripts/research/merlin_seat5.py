#!/usr/bin/env python3
"""重現 Issue #316「機器人梅林坐 5家 特別容易被刺中」研究報告的所有公開資料統計。

只使用 Python 3.9+ 標準函式庫，只讀取公開檔案：
- docs/ai/gap/acd-outcomes.json（151,200 局對照 + 12 條開局線各 25,200 局）
- docs/ai/gap/rws-fresh/trajectory-0-12600.json（12,600 局第一局 1-1～1-3 派隊、投票與開局類別）

執行方式（於 repo 根目錄）：
    python3 scripts/research/merlin_seat5.py
    python3 scripts/research/merlin_seat5.py --json
"""

from __future__ import annotations

import argparse
import json
import math
from collections import Counter, defaultdict
from pathlib import Path
from typing import Dict, Iterable, List, Sequence, Tuple

PLAYERS = 10
CONFIGS = 151_200
STRIDE = 7919
SPECIAL_ROLES = ("merlin", "percival", "assassin", "morgana", "mordred", "oberon")
EVIL_ROLES = frozenset(("assassin", "morgana", "mordred", "oberon"))
VISIBLE_EVIL_ROLES = frozenset(("assassin", "morgana", "oberon"))
Z_95 = 1.959963984540054

SEAT_LABELS = ("1家", "2家", "3家", "4家", "5家", "6家", "7家", "8家", "9家", "0家")
ROLE_LABELS = {
    "merlin": "梅林",
    "percival": "派西",
    "loyal": "忠臣",
    "assassin": "刺客",
    "morgana": "莫甘娜",
    "mordred": "莫德雷德",
    "oberon": "奧伯倫",
}


def decode_config(c: int) -> Tuple[str, ...]:
    """對照 packages/server/src/arena/fullCoverage.ts 的 decodeConfig。"""
    if not (0 <= c < CONFIGS):
        raise ValueError(f"配置編號 {c} 超出 0..{CONFIGS - 1}")
    seats: List[str | None] = [None] * PLAYERS
    rest = c
    for k, role in enumerate(SPECIAL_ROLES):
        base = PLAYERS - k
        d = rest % base
        rest //= base
        free = -1
        for s in range(PLAYERS):
            if seats[s] is None:
                free += 1
                if free == d:
                    seats[s] = role
                    break
    return tuple(r if r is not None else "loyal" for r in seats)


def config_at(pos: int) -> int:
    """位置 pos 對應的配置編號（acdStats.ts configAt）。"""
    return (pos * STRIDE) % CONFIGS


def char_to_seat(ch: str) -> int:
    """牌譜座位字元 '1'..'9','0' 轉為索引 0..9。"""
    return 9 if ch == "0" else int(ch) - 1


def wilson_ci(k: int, n: int, z: float = Z_95) -> Tuple[float, float, float]:
    """回傳 (點估計%, 95% Wilson 下界%, 上界%)。"""
    if n == 0:
        return (0.0, 0.0, 0.0)
    p = k / n
    z2 = z * z
    denom = 1.0 + z2 / n
    center = (p + z2 / (2.0 * n)) / denom
    half = (z * math.sqrt((p * (1.0 - p) + z2 / (4.0 * n)) / n)) / denom
    low = max(0.0, center - half)
    high = min(1.0, center + half)
    return (p * 100.0, low * 100.0, high * 100.0)


def summarize_counter(c: Counter) -> Dict[str, object]:
    """將 R/K/B 計數轉成完整統計字典（含三種結局、紅勝、三藍後刺中率與 95% CI）。"""
    r = c.get("R", 0)
    k = c.get("K", 0)
    b = c.get("B", 0)
    n = r + k + b
    tb = k + b
    return {
        "n": n,
        "R": r,
        "K": k,
        "B": b,
        "three_blue_total": tb,
        "r_ci": wilson_ci(r, n),
        "k_ci": wilson_ci(k, n),
        "b_ci": wilson_ci(b, n),
        "red_win_ci": wilson_ci(r + k, n),
        "kill_given_3b_ci": wilson_ci(k, tb),
    }


def fmt_pct_ci(ci: Tuple[float, float, float], digits: int = 1) -> str:
    p, lo, hi = ci
    return f"{p:.{digits}f}% [{lo:.{digits}f}, {hi:.{digits}f}]"


def print_table(title: str, rows: Sequence[Tuple[str, Dict[str, object]]]) -> None:
    print(f"\n### {title}\n")
    print("| 子情況 | n | 三紅 [95% CI] | 三藍死 [95% CI] | 三藍活 [95% CI] | 紅勝 [95% CI] | 三藍後刺中 K/(K+B) [95% CI] |")
    print("|---|---:|---|---|---|---|---|")
    for label, s in rows:
        print(
            f"| {label} | {s['n']} | "
            f"{fmt_pct_ci(s['r_ci'])} | "
            f"{fmt_pct_ci(s['k_ci'])} | "
            f"{fmt_pct_ci(s['b_ci'])} | "
            f"{fmt_pct_ci(s['red_win_ci'])} | "
            f"{fmt_pct_ci(s['kill_given_3b_ci'])} |"
        )


def analyze(repo_root: Path) -> Dict[str, object]:
    acd_path = repo_root / "docs/ai/gap/acd-outcomes.json"
    traj_path = repo_root / "docs/ai/gap/rws-fresh/trajectory-0-12600.json"

    with acd_path.open("r", encoding="utf-8") as f:
        acd = json.load(f)
    with traj_path.open("r", encoding="utf-8") as f:
        traj = json.load(f)

    base_o: str = acd["lines"]["base"]["o"]
    assert len(base_o) == CONFIGS, f"預期 {CONFIGS} 局，實際 {len(base_o)}"

    # 預先解碼 151,200 個位置對應的角色配置，避免重複解碼
    configs_by_pos: List[Tuple[str, ...]] = [decode_config(config_at(pos)) for pos in range(CONFIGS)]

    # 1. 全 151,200 局：整體與梅林各座位（1家..0家）
    overall_c: Counter = Counter(base_o)
    merlin_by_seat: Dict[int, Counter] = defaultdict(Counter)

    # 2. 梅林坐 5家（索引 4）各項結構拆解
    m5_by_s0: Dict[str, Counter] = defaultdict(Counter)
    m5_by_s0_grp: Dict[str, Counter] = defaultdict(Counter)
    m5_by_r13_evil: Dict[int, Counter] = defaultdict(Counter)
    m5_by_r13_ve: Dict[int, Counter] = defaultdict(Counter)
    m5_by_r14_evil: Dict[int, Counter] = defaultdict(Counter)
    m5_by_r14_ve: Dict[int, Counter] = defaultdict(Counter)
    m5_by_s0grp_x_ve14: Dict[Tuple[str, int], Counter] = defaultdict(Counter)
    m5_by_mordred_seat: Dict[int, Counter] = defaultdict(Counter)
    m5_by_percival_seat: Dict[int, Counter] = defaultdict(Counter)

    # 對照：梅林坐 0家（索引 9）依 5家角色；梅林坐其他 8 個座位依 0家角色
    m0_by_s5: Dict[str, Counter] = defaultdict(Counter)
    mother_by_s0: Dict[str, Counter] = defaultdict(Counter)

    for pos, out in enumerate(base_o):
        roles = configs_by_pos[pos]
        m_seat = roles.index("merlin")
        merlin_by_seat[m_seat][out] += 1

        if m_seat == 4:
            s0_role = roles[9]
            m5_by_s0[s0_role][out] += 1
            s0_grp = "藍方" if s0_role not in EVIL_ROLES else ("莫德雷德" if s0_role == "mordred" else "可見紅")
            m5_by_s0_grp[s0_grp][out] += 1

            e13 = sum(1 for r in roles[:3] if r in EVIL_ROLES)
            ve13 = sum(1 for r in roles[:3] if r in VISIBLE_EVIL_ROLES)
            e14 = sum(1 for r in roles[:4] if r in EVIL_ROLES)
            ve14 = sum(1 for r in roles[:4] if r in VISIBLE_EVIL_ROLES)

            m5_by_r13_evil[e13][out] += 1
            m5_by_r13_ve[ve13][out] += 1
            m5_by_r14_evil[e14][out] += 1
            m5_by_r14_ve[ve14][out] += 1
            m5_by_s0grp_x_ve14[(s0_grp, ve14)][out] += 1
            m5_by_mordred_seat[roles.index("mordred")][out] += 1
            m5_by_percival_seat[roles.index("percival")][out] += 1
        elif m_seat == 9:
            m0_by_s5[roles[4]][out] += 1
        else:
            mother_by_s0[roles[9]][out] += 1

    # 3. 12 條固定開局線 + base（位置 0..25,199，梅林坐 5家各 n = 2,520）
    opening_lines_m5: Dict[str, Counter] = {}
    for line_name, ldata in acd["lines"].items():
        o_str = ldata["o"][:25_200]
        c_line: Counter = Counter()
        for pos, out in enumerate(o_str):
            if configs_by_pos[pos][4] == "merlin":
                c_line[out] += 1
        opening_lines_m5[line_name] = c_line

    # 4. trajectory-0-12600.json（12,600 局，base 與 IV）
    tb = traj["lines"]["base"]
    tiv = traj["lines"]["IV"]
    r1_list: List[str] = tb["r1"]
    cls_str: str = tb["cls"]
    o_traj: str = tb["o"]
    o_iv: str = tiv["o"]
    n_traj = len(o_traj)
    assert n_traj == 12_600

    # 驗證 1-1..1-3 投票規則與梅林 1-1..1-3 派可見紅比例
    vote_mismatch_count = 0
    early_approve_r13 = 0
    merlin_r13_total = 0
    merlin_r13_vis_evil = 0
    other_good_r13_total = 0
    other_good_r13_vis_evil = 0

    m5_traj_base: Counter = Counter()
    m5_traj_iv: Counter = Counter()
    m5_by_cls0: Dict[str, Counter] = defaultdict(Counter)
    m5_by_cls1: Dict[str, Counter] = defaultdict(Counter)
    m5_by_cls2: Dict[str, Counter] = defaultdict(Counter)
    m5_by_11_tail: Dict[str, Counter] = defaultdict(Counter)
    m5_by_5_picked_cnt: Dict[int, Counter] = defaultdict(Counter)
    m5_by_who_picked_5: Dict[str, Counter] = defaultdict(Counter)
    m5_by_clean_good_r13: Dict[int, Counter] = defaultdict(Counter)
    m5_by_picked5_x_clean: Dict[Tuple[bool, bool], Counter] = defaultdict(Counter)
    m5_by_s0grp_x_clean: Dict[Tuple[str, bool], Counter] = defaultdict(Counter)
    seat_grp_by_other_clean: Dict[Tuple[str, str], Counter] = defaultdict(Counter)

    for pos in range(n_traj):
        roles = configs_by_pos[pos]
        out = o_traj[pos]
        parts = r1_list[pos].split("|")
        props: List[frozenset[int]] = []
        for idx, p in enumerate(parts):
            pr_s, vo_s = p.split(".")
            ps = frozenset(char_to_seat(ch) for ch in pr_s)
            vs = frozenset(char_to_seat(ch) for ch in vo_s)
            props.append(ps)
            if ps != vs:
                vote_mismatch_count += 1
            if len(vs) >= 6:
                early_approve_r13 += 1

            has_ve = any(roles[s] in VISIBLE_EVIL_ROLES for s in ps)
            if roles[idx] == "merlin":
                merlin_r13_total += 1
                if has_ve:
                    merlin_r13_vis_evil += 1
            elif roles[idx] not in EVIL_ROLES:
                other_good_r13_total += 1
                if has_ve:
                    other_good_r13_vis_evil += 1

        m_seat = roles.index("merlin")
        grp = "1家–4家" if m_seat <= 3 else ("5家" if m_seat == 4 else ("6家–9家" if m_seat <= 8 else "0家"))
        other_clean = sum(
            1
            for idx in range(3)
            if roles[idx] not in EVIL_ROLES
            and idx != m_seat
            and not any(roles[s] in VISIBLE_EVIL_ROLES for s in props[idx])
        )
        oc_bin = "0位" if other_clean == 0 else ("1位" if other_clean == 1 else "2位以上")
        seat_grp_by_other_clean[(grp, oc_bin)][out] += 1

        if m_seat != 4:
            continue

        m5_traj_base[out] += 1
        m5_traj_iv[o_iv[pos]] += 1

        c0, c1, c2 = cls_str[3 * pos], cls_str[3 * pos + 1], cls_str[3 * pos + 2]
        m5_by_cls0[c0][out] += 1
        m5_by_cls1[c1][out] += 1
        m5_by_cls2[c2][out] += 1

        has5_11 = 4 in props[0]
        has0_11 = 9 in props[0]
        if has5_11 and has0_11:
            t11_key = "同時派 5家 與 0家"
        elif has5_11:
            t11_key = "1-1 只派 5家（買 5家 票）"
        elif has0_11:
            t11_key = "1-1 只派 0家（買 0家 票）"
        else:
            t11_key = "1-1 未派 5家 也未派 0家"
        m5_by_11_tail[t11_key][out] += 1

        cnt5 = sum(1 for ps in props if 4 in ps)
        m5_by_5_picked_cnt[cnt5][out] += 1

        g5 = any(roles[idx] not in EVIL_ROLES and 4 in props[idx] for idx in range(3))
        e5 = any(roles[idx] in EVIL_ROLES and 4 in props[idx] for idx in range(3))
        if g5 and e5:
            w5_key = "藍紅雙方皆有派 5家"
        elif g5:
            w5_key = "僅藍方隊長派 5家"
        elif e5:
            w5_key = "僅紅方隊長派 5家"
        else:
            w5_key = "1-1～1-3 無人派 5家"
        m5_by_who_picked_5[w5_key][out] += 1

        clean_good = sum(
            1
            for idx in range(3)
            if roles[idx] not in EVIL_ROLES
            and not any(roles[s] in VISIBLE_EVIL_ROLES for s in props[idx])
        )
        m5_by_clean_good_r13[clean_good][out] += 1
        m5_by_picked5_x_clean[(cnt5 > 0, clean_good > 0)][out] += 1

        s0_role = roles[9]
        s0_grp = "藍方" if s0_role not in EVIL_ROLES else ("莫德雷德" if s0_role == "mordred" else "可見紅")
        m5_by_s0grp_x_clean[(s0_grp, clean_good > 0)][out] += 1

    return {
        "overall": summarize_counter(overall_c),
        "merlin_by_seat": [(SEAT_LABELS[s], summarize_counter(merlin_by_seat[s])) for s in range(PLAYERS)],
        "m5_by_s0": [
            (ROLE_LABELS[r], summarize_counter(m5_by_s0[r]))
            for r in ("loyal", "percival", "oberon", "morgana", "assassin", "mordred")
        ],
        "m5_by_s0_grp": [(k, summarize_counter(m5_by_s0_grp[k])) for k in ("藍方", "可見紅", "莫德雷德")],
        "m0_by_s5": [
            (ROLE_LABELS[r], summarize_counter(m0_by_s5[r]))
            for r in ("loyal", "percival", "mordred", "morgana", "assassin", "oberon")
        ],
        "mother_by_s0": [
            (ROLE_LABELS[r], summarize_counter(mother_by_s0[r]))
            for r in ("loyal", "percival", "mordred", "oberon", "assassin", "morgana")
        ],
        "m5_by_r13_evil": [(f"{k} 個紅方", summarize_counter(m5_by_r13_evil[k])) for k in sorted(m5_by_r13_evil)],
        "m5_by_r13_ve": [(f"{k} 個可見紅", summarize_counter(m5_by_r13_ve[k])) for k in sorted(m5_by_r13_ve)],
        "m5_by_r14_evil": [(f"{k} 個紅方", summarize_counter(m5_by_r14_evil[k])) for k in sorted(m5_by_r14_evil)],
        "m5_by_r14_ve": [(f"{k} 個可見紅", summarize_counter(m5_by_r14_ve[k])) for k in sorted(m5_by_r14_ve)],
        "m5_by_s0grp_x_ve14": [
            (f"0家={g} × 1家–4家有 {ve} 個可見紅", summarize_counter(m5_by_s0grp_x_ve14[(g, ve)]))
            for g in ("藍方", "可見紅", "莫德雷德")
            for ve in range(4)
            if (g, ve) in m5_by_s0grp_x_ve14
        ],
        "m5_by_mordred_seat": [
            (f"莫德雷德坐 {SEAT_LABELS[s]}", summarize_counter(m5_by_mordred_seat[s]))
            for s in range(PLAYERS)
            if s != 4
        ],
        "m5_by_percival_seat": [
            (f"派西坐 {SEAT_LABELS[s]}", summarize_counter(m5_by_percival_seat[s]))
            for s in range(PLAYERS)
            if s != 4
        ],
        "opening_lines_m5": [
            (name, summarize_counter(c))
            for name, c in sorted(
                opening_lines_m5.items(),
                key=lambda kv: summarize_counter(kv[1])["kill_given_3b_ci"][0],
                reverse=True,
            )
        ],
        "traj_checks": {
            "n_traj": n_traj,
            "vote_mismatch_count": vote_mismatch_count,
            "early_approve_r13": early_approve_r13,
            "merlin_r13_vis_evil": merlin_r13_vis_evil,
            "merlin_r13_total": merlin_r13_total,
            "merlin_r13_vis_evil_ci": wilson_ci(merlin_r13_vis_evil, merlin_r13_total),
            "other_good_r13_vis_evil": other_good_r13_vis_evil,
            "other_good_r13_total": other_good_r13_total,
            "other_good_r13_vis_evil_ci": wilson_ci(other_good_r13_vis_evil, other_good_r13_total),
        },
        "m5_traj_base_vs_iv": [
            ("base（對照，pos 0..12,599）", summarize_counter(m5_traj_base)),
            ("IV（infoValue92=0.3，pos 0..12,599）", summarize_counter(m5_traj_iv)),
        ],
        "m5_by_cls0": [
            ("cls[0]=0（1-1 不相鄰且不含 5家/0家）", summarize_counter(m5_by_cls0["0"])),
            ("cls[0]=1（1-1 含相鄰且不含 5家/0家）", summarize_counter(m5_by_cls0["1"])),
            ("cls[0]=2（1-1 含 5家 或 0家 買票）", summarize_counter(m5_by_cls0["2"])),
        ],
        "m5_by_cls1": [(f"cls[1]={k}", summarize_counter(m5_by_cls1[k])) for k in sorted(m5_by_cls1)],
        "m5_by_cls2": [(f"cls[2]={k}", summarize_counter(m5_by_cls2[k])) for k in sorted(m5_by_cls2)],
        "m5_by_11_tail": [
            (k, summarize_counter(m5_by_11_tail[k]))
            for k in ("1-1 未派 5家 也未派 0家", "1-1 只派 0家（買 0家 票）", "1-1 只派 5家（買 5家 票）")
            if k in m5_by_11_tail
        ],
        "m5_by_5_picked_cnt": [(f"5家 在 1-1～1-3 被派 {k} 次", summarize_counter(m5_by_5_picked_cnt[k])) for k in sorted(m5_by_5_picked_cnt)],
        "m5_by_who_picked_5": [
            (k, summarize_counter(m5_by_who_picked_5[k]))
            for k in ("1-1～1-3 無人派 5家", "僅紅方隊長派 5家", "僅藍方隊長派 5家", "藍紅雙方皆有派 5家")
        ],
        "m5_by_clean_good_r13": [
            (f"1-1～1-3 有 {k} 位藍方乾淨派隊", summarize_counter(m5_by_clean_good_r13[k]))
            for k in sorted(m5_by_clean_good_r13)
        ],
        "m5_by_picked5_x_clean": [
            ("5家未被派 × 無藍方乾淨派隊", summarize_counter(m5_by_picked5_x_clean[(False, False)])),
            ("5家未被派 × 有藍方乾淨派隊（≥1位）", summarize_counter(m5_by_picked5_x_clean[(False, True)])),
            ("5家曾被派（≥1次）× 無藍方乾淨派隊", summarize_counter(m5_by_picked5_x_clean[(True, False)])),
            ("5家曾被派（≥1次）× 有藍方乾淨派隊（≥1位）", summarize_counter(m5_by_picked5_x_clean[(True, True)])),
        ],
        "m5_by_s0grp_x_clean": [
            (f"0家={g} × {'有' if cg else '無'}藍方乾淨派隊", summarize_counter(m5_by_s0grp_x_clean[(g, cg)]))
            for g in ("藍方", "可見紅", "莫德雷德")
            for cg in (False, True)
        ],
        "seat_grp_by_other_clean": [
            (f"梅林坐 {grp} × 其他藍方乾淨派隊 {oc}", summarize_counter(seat_grp_by_other_clean[(grp, oc)]))
            for grp in ("1家–4家", "5家", "6家–9家", "0家")
            for oc in ("0位", "1位", "2位以上")
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Issue #316 機器人梅林坐 5家 研究數據重現腳本")
    parser.add_argument("--json", action="store_true", help="以 JSON 格式輸出完整統計")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parents[2]
    res = analyze(repo_root)

    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return

    print("# Issue #316 機器人梅林坐 5家 統計重現輸出")
    ov = res["overall"]
    print(
        f"\n- 全體 ACD 對照（n={ov['n']}）："
        f"三紅 {fmt_pct_ci(ov['r_ci'])}、三藍死 {fmt_pct_ci(ov['k_ci'])}、"
        f"三藍活 {fmt_pct_ci(ov['b_ci'])}、紅勝 {fmt_pct_ci(ov['red_win_ci'])}、"
        f"三藍後刺中 {fmt_pct_ci(ov['kill_given_3b_ci'])}"
    )

    tc = res["traj_checks"]
    print(
        f"- 第一局軌跡檢核（trajectory-0-12600.json，n={tc['n_traj']}）："
        f"1-1～1-3 投票偏離內白外黑次數 = {tc['vote_mismatch_count']}、"
        f"1-1～1-3 提前過關局數 = {tc['early_approve_r13']}"
    )
    print(
        f"- 1-1～1-3 派隊含可見紅比例：梅林 {tc['merlin_r13_vis_evil']}/{tc['merlin_r13_total']} "
        f"({fmt_pct_ci(tc['merlin_r13_vis_evil_ci'])}) vs "
        f"其他藍方 {tc['other_good_r13_vis_evil']}/{tc['other_good_r13_total']} "
        f"({fmt_pct_ci(tc['other_good_r13_vis_evil_ci'])})"
    )

    print_table("1. 梅林各座位（1家–0家）結局分布（151,200 局 ACD 對照）", res["merlin_by_seat"])
    print_table("2a. 梅林坐 5家：依 0家（第一湖／2-5 尾家）角色拆解", res["m5_by_s0"])
    print_table("2b. 梅林坐 5家：依 0家陣營分組拆解", res["m5_by_s0_grp"])
    print_table("2c. 對照：梅林坐 0家 依 5家（1-5 尾家）角色拆解", res["m0_by_s5"])
    print_table("2d. 對照：梅林坐 1家–4家／6家–9家 依 0家角色拆解", res["mother_by_s0"])
    print_table("3a. 梅林坐 5家：依 1家–3家紅方人數拆解", res["m5_by_r13_evil"])
    print_table("3b. 梅林坐 5家：依 1家–3家可見紅（拇指）人數拆解", res["m5_by_r13_ve"])
    print_table("3c. 梅林坐 5家：依 1家–4家紅方人數拆解", res["m5_by_r14_evil"])
    print_table("3d. 梅林坐 5家：依 1家–4家可見紅（拇指）人數拆解", res["m5_by_r14_ve"])
    print_table("3e. 梅林坐 5家：0家陣營 × 1家–4家可見紅人數交叉", res["m5_by_s0grp_x_ve14"])
    print_table("4a. 梅林坐 5家：依莫德雷德座位拆解", res["m5_by_mordred_seat"])
    print_table("4b. 梅林坐 5家：依派西維爾座位拆解", res["m5_by_percival_seat"])
    print_table("5. 梅林坐 5家：12 條固定開局線 vs 對照 base（pos 0..25,199，各 n=2,520）", res["opening_lines_m5"])
    print_table("6a. 梅林坐 5家：軌跡檔 base vs IV（infoValue92=0.3，n=1,260）", res["m5_traj_base_vs_iv"])
    print_table("6b. 梅林坐 5家：依 1-1 開局類別 cls[0]", res["m5_by_cls0"])
    print_table("6c. 梅林坐 5家：依 1-2 開局類別 cls[1]", res["m5_by_cls1"])
    print_table("6d. 梅林坐 5家：依 1-3 開局類別 cls[2]", res["m5_by_cls2"])
    print_table("6e. 梅林坐 5家：依 1-1 是否買尾家票（5家 vs 0家）", res["m5_by_11_tail"])
    print_table("6f. 梅林坐 5家：依 5家在 1-1～1-3 被派次數", res["m5_by_5_picked_cnt"])
    print_table("6g. 梅林坐 5家：依 1-1～1-3 誰派了 5家", res["m5_by_who_picked_5"])
    print_table("6h. 梅林坐 5家：依 1-1～1-3 藍方乾淨派隊（不含可見紅）人數", res["m5_by_clean_good_r13"])
    print_table("6i. 梅林坐 5家：5家被派 × 藍方乾淨派隊（2×2 交叉）", res["m5_by_picked5_x_clean"])
    print_table("6j. 梅林坐 5家：0家陣營 × 藍方乾淨派隊（3×2 交叉）", res["m5_by_s0grp_x_clean"])
    print_table("6k. 跨座位對比：其他藍方在 1-1～1-3 乾淨派隊人數對梅林的影響", res["seat_grp_by_other_clean"])


if __name__ == "__main__":
    main()
