#!/usr/bin/env python3
"""百科缺口盤點腳本（Issue #358）。

僅使用 Python 3.9+ 標準函式庫，讀取公開檔案：
- packages/server/src/bots/threads/concepts.json
- packages/server/wiki_data.json

輸出第 (1) 類（卡片參照與原句驗證）與第 (2) 類（無觀念卡支撐的文章與大節）之完整統計與清單。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
CONCEPTS_PATH = REPO_ROOT / "packages/server/src/bots/threads/concepts.json"
WIKI_PATH = REPO_ROOT / "packages/server/wiki_data.json"

# 導覽、樣板與收尾型大節（不計入「實質內容大節」缺口，但仍於原始大節總數中透明呈現）
BOILERPLATE_EXACT = {
    "延伸閱讀",
    "數據資料（附日期）",
    "實戰數據怎麼讀",
    "重點摘要",
    "前言",
    "結論",
    "小結",
    "定義",
    "先記住三句話",
    "上篇：入門",
    "下篇：各比分的湖法",
}

EVIDENCE_TAG_RE = re.compile(r"【(?:邏輯|經驗|判斷／待驗證|鐵邏輯|正邏輯|反邏輯)】")


def strip_frontmatter(md: str) -> str:
    m = re.match(r"^---\s*\n.*?\n---\s*\n?", md, re.DOTALL)
    return md[m.end() :] if m else md


def heading_slug(title: str) -> str:
    s = title.strip().lower()
    s = re.sub(r"`([^`]*)`", r"\1", s)
    s = re.sub(r"\*\*([^*]*)\*\*", r"\1", s)
    s = re.sub(r"\*([^*]*)\*", r"\1", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
    s = re.sub(r"[()\[\]{}<>!@#$%^&*+=|\\/:;\"',?~]", "", s)
    s = re.sub(r"[\s]+", "-", s)
    s = re.sub(r"-{2,}", "-", s)
    return s.strip("-")


def parse_sections(content: str) -> tuple[str, list[dict[str, Any]]]:
    body = strip_frontmatter(content)
    lines = body.split("\n")
    in_code = False
    headings: list[tuple[int, int, str]] = []
    for idx, line in enumerate(lines):
        if re.match(r"^\s*```", line):
            in_code = not in_code
            continue
        if in_code:
            continue
        m = re.match(r"^(#{1,6})\s+(.+?)\s*#*\s*$", line)
        if m:
            headings.append((idx, len(m.group(1)), m.group(2).strip()))

    sections: list[dict[str, Any]] = []
    seen: dict[str, int] = defaultdict(int)
    for i, (start_idx, level, title) in enumerate(headings):
        end_idx = len(lines)
        for j in range(i + 1, len(headings)):
            if headings[j][1] <= level:
                end_idx = headings[j][0]
                break
        base = heading_slug(title)
        seen[base] += 1
        slug = base if seen[base] == 1 else f"{base}-{seen[base]}"
        sections.append(
            {
                "level": level,
                "title": title,
                "slug": slug,
                "start": start_idx,
                "end": end_idx,
                "markdown": "\n".join(lines[start_idx:end_idx]),
            }
        )
    return body, sections


def section_hash(md: str) -> str:
    text = md.replace("\r\n", "\n").replace("\r", "\n")
    lines = [line.rstrip() for line in text.split("\n")]
    lines = [line for line in lines if line != ""]
    norm = "\n".join(lines).strip()
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:12]


def strip_markdown_plain(md: str, strip_evidence_tags: bool = False) -> str:
    t = md
    t = re.sub(r"```.*?```", " ", t, flags=re.DOTALL)
    t = re.sub(r"!\[([^\]]*)\]\([^)]+\)", r"\1", t)
    t = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", t)
    t = re.sub(r"`([^`]*)`", r"\1", t)
    t = re.sub(r"\*\*([^*]+)\*\*", r"\1", t)
    t = re.sub(r"__([^_]+)__", r"\1", t)
    t = re.sub(r"\*([^*]+)\*", r"\1", t)
    t = re.sub(r"_([^_]+)_", r"\1", t)
    t = re.sub(r"~~([^~]+)~~", r"\1", t)
    t = re.sub(r"^#{1,6}\s+", "", t, flags=re.MULTILINE)
    t = re.sub(r"^\s*[-*+]\s+", "", t, flags=re.MULTILINE)
    t = re.sub(r"^\s*\d+\.\s+", "", t, flags=re.MULTILINE)
    t = re.sub(r"^\s*>\s?", "", t, flags=re.MULTILINE)
    t = re.sub(r"\|", " ", t)
    if strip_evidence_tags:
        t = EVIDENCE_TAG_RE.sub("", t)
    t = re.sub(r"\s+", " ", t)
    return t


def is_boilerplate_section(title: str) -> bool:
    if title in BOILERPLATE_EXACT:
        return True
    if title.startswith("系列："):
        return True
    return False


def analyze() -> dict[str, Any]:
    with CONCEPTS_PATH.open("r", encoding="utf-8") as f:
        concepts_data = json.load(f)
    with WIKI_PATH.open("r", encoding="utf-8") as f:
        wiki_articles = json.load(f)

    concepts: list[dict[str, Any]] = concepts_data["concepts"]
    retired: list[str] = concepts_data.get("retired", [])
    wiki_by_id = {a["id"]: a for a in wiki_articles}

    parsed_wiki: dict[str, tuple[str, list[dict[str, Any]]]] = {}
    for a in wiki_articles:
        parsed_wiki[a["id"]] = parse_sections(a["content"])

    # --- 第 (1) 類：卡片參照與 sourceQuote 驗證 ---
    article_missing: list[dict[str, Any]] = []
    section_missing: list[dict[str, Any]] = []
    title_changed: list[dict[str, Any]] = []
    hash_mismatch: list[dict[str, Any]] = []
    quote_missing_strict: list[dict[str, Any]] = []
    quote_missing_relaxed: list[dict[str, Any]] = []
    evidence_missing: list[dict[str, Any]] = []

    cards_by_article: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for c in concepts:
        cid = c["id"]
        art = c["article"]
        slug = art.get("slug")
        sec = art.get("section")
        quote = art.get("sourceQuote", "")
        rec_hash = art.get("sectionHash")

        if not c.get("evidence"):
            evidence_missing.append({"id": cid, "slug": slug, "section": sec})

        if slug not in wiki_by_id:
            article_missing.append({"id": cid, "slug": slug, "section": sec})
            continue

        cards_by_article[slug].append(c)
        w = wiki_by_id[slug]
        if art.get("title") != w["title"]:
            title_changed.append(
                {
                    "id": cid,
                    "slug": slug,
                    "card_title": art.get("title"),
                    "wiki_title": w["title"],
                }
            )

        body, secs = parsed_wiki[slug]
        if sec is None:
            target_md = body
        else:
            matched = [s for s in secs if s["slug"] == sec]
            if not matched:
                section_missing.append({"id": cid, "slug": slug, "section": sec})
                continue
            target_md = matched[0]["markdown"]

        cur_hash = section_hash(target_md)
        if rec_hash != cur_hash:
            hash_mismatch.append(
                {
                    "id": cid,
                    "slug": slug,
                    "section": sec,
                    "recorded_hash": rec_hash,
                    "current_hash": cur_hash,
                }
            )

        q_norm = re.sub(r"\s+", " ", quote).strip()
        plain_strict = strip_markdown_plain(target_md, strip_evidence_tags=False)
        plain_relaxed = strip_markdown_plain(target_md, strip_evidence_tags=True)

        if not q_norm or q_norm not in plain_strict:
            in_relaxed = bool(q_norm) and (q_norm in plain_relaxed)
            entry = {
                "id": cid,
                "slug": slug,
                "section": sec,
                "sourceQuote": quote,
                "matches_when_evidence_tags_stripped": in_relaxed,
            }
            quote_missing_strict.append(entry)
            if not in_relaxed:
                quote_missing_relaxed.append(entry)

    # --- 第 (2) 類：無觀念卡支撐的文章與主要大節 ---
    zero_card_articles: list[dict[str, Any]] = []
    uncovered_major_all: list[dict[str, Any]] = []
    uncovered_major_substantive: list[dict[str, Any]] = []
    total_major_in_covered = 0
    total_substantive_major_in_covered = 0

    for a in wiki_articles:
        aid = a["id"]
        cat = a.get("category", "")
        cards = cards_by_article.get(aid, [])
        _, secs = parsed_wiki[aid]
        if not cards:
            zero_card_articles.append(
                {
                    "id": aid,
                    "category": cat,
                    "title": a["title"],
                    "section_count": len(secs),
                }
            )
            continue

        h1s = [s for s in secs if s["level"] == 1]
        h2s = [s for s in secs if s["level"] == 2]
        if len(h1s) > 1:
            major_secs = [s for s in h1s if s["title"] != a["title"]]
        else:
            major_secs = h2s

        sec_by_slug = {s["slug"]: s for s in secs}
        card_starts = []
        for c in cards:
            s = sec_by_slug.get(c["article"].get("section"))
            if s:
                card_starts.append(s["start"])

        for m in major_secs:
            total_major_in_covered += 1
            boiler = is_boilerplate_section(m["title"])
            if not boiler:
                total_substantive_major_in_covered += 1
            has_card = any(m["start"] <= ln < m["end"] for ln in card_starts)
            if not has_card:
                row = {
                    "article_id": aid,
                    "category": cat,
                    "article_title": a["title"],
                    "section_slug": m["slug"],
                    "section_title": m["title"],
                    "is_boilerplate": boiler,
                }
                uncovered_major_all.append(row)
                if not boiler:
                    uncovered_major_substantive.append(row)

    return {
        "summary": {
            "wiki_articles_total": len(wiki_articles),
            "wiki_articles_with_cards": len(wiki_articles) - len(zero_card_articles),
            "wiki_articles_without_cards": len(zero_card_articles),
            "concepts_total": len(concepts),
            "concepts_retired": len(retired),
            "cat1_article_missing": len(article_missing),
            "cat1_section_missing": len(section_missing),
            "cat1_title_changed": len(title_changed),
            "cat1_hash_mismatch": len(hash_mismatch),
            "cat1_quote_missing_strict": len(quote_missing_strict),
            "cat1_quote_missing_relaxed": len(quote_missing_relaxed),
            "cat1_evidence_missing_info": len(evidence_missing),
            "cat2_zero_card_articles": len(zero_card_articles),
            "cat2_covered_articles_major_sections_total": total_major_in_covered,
            "cat2_uncovered_major_sections_all": len(uncovered_major_all),
            "cat2_covered_articles_substantive_major_total": total_substantive_major_in_covered,
            "cat2_uncovered_major_sections_substantive": len(uncovered_major_substantive),
        },
        "cat1": {
            "article_missing": article_missing,
            "section_missing": section_missing,
            "title_changed": title_changed,
            "hash_mismatch": hash_mismatch,
            "quote_missing_strict": quote_missing_strict,
            "quote_missing_relaxed": quote_missing_relaxed,
            "evidence_missing_info": evidence_missing,
        },
        "cat2": {
            "zero_card_articles": zero_card_articles,
            "uncovered_major_sections_substantive": uncovered_major_substantive,
            "uncovered_major_sections_all": uncovered_major_all,
        },
    }


def print_report(result: dict[str, Any]) -> None:
    s = result["summary"]
    print("=== 阿瓦隆百科缺口盤點（第 1、2 類程式自動掃描） ===")
    print(
        f"百科文章總數：{s['wiki_articles_total']} 篇"
        f"（有卡 {s['wiki_articles_with_cards']} 篇／無卡 {s['wiki_articles_without_cards']} 篇）"
    )
    print(f"觀念卡總數：{s['concepts_total']} 張（退役 {s['concepts_retired']} 個 id）")
    print()

    print("## 第 (1) 類：觀念卡參照與 sourceQuote 驗證")
    print(f"- article.slug 找不到：{s['cat1_article_missing']} 張")
    print(f"- article.section 找不到：{s['cat1_section_missing']} 張")
    print(f"- article.title 與百科不一致：{s['cat1_title_changed']} 張")
    print(f"- sectionHash 與百科不一致：{s['cat1_hash_mismatch']} 張")
    print(f"- sourceQuote 嚴格原句比對找不到（未剝除【經驗】等證據標記）：{s['cat1_quote_missing_strict']} 張")
    print(f"- sourceQuote 剝除【經驗】等標記後仍找不到：{s['cat1_quote_missing_relaxed']} 張")
    print(f"- （附註）evidence 欄位未填：{s['cat1_evidence_missing_info']} 張")
    if result["cat1"]["quote_missing_strict"]:
        print("\n  [嚴格原句比對未命中清單]")
        for item in result["cat1"]["quote_missing_strict"]:
            print(
                f"  - {item['id']} ({item['slug']}#{item['section']})"
                f" | 剝除證據標記後命中={item['matches_when_evidence_tags_stripped']}"
                f" | sourceQuote={item['sourceQuote']!r}"
            )
    if result["cat1"]["evidence_missing_info"]:
        print("\n  [附註：evidence 未填清單]")
        for item in result["cat1"]["evidence_missing_info"]:
            print(f"  - {item['id']} ({item['slug']}#{item['section']})")
    print()

    print("## 第 (2) 類：無觀念卡支撐的百科文章與大節")
    print(f"### 2A. 完全沒有任何觀念卡的百科文章：{s['cat2_zero_card_articles']} / {s['wiki_articles_total']} 篇")
    by_cat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for a in result["cat2"]["zero_card_articles"]:
        by_cat[a["category"]].append(a)
    for cat, items in by_cat.items():
        print(f"  [{cat}] ({len(items)} 篇)")
        for a in items:
            print(f"    - {a['id']}：{a['title']}（{a['section_count']} 節）")
    print()

    print(
        f"### 2B. 已有觀念卡之 {s['wiki_articles_with_cards']} 篇文章中，無觀念卡支撐的主要大節："
        f"實質內容大節 {s['cat2_uncovered_major_sections_substantive']} / {s['cat2_covered_articles_substantive_major_total']} 節"
        f"（含導覽／樣板／收尾大節共 {s['cat2_uncovered_major_sections_all']} / {s['cat2_covered_articles_major_sections_total']} 節）"
    )
    by_art: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in result["cat2"]["uncovered_major_sections_substantive"]:
        by_art[row["article_id"]].append(row)
    for aid, rows in by_art.items():
        print(f"  - {aid}（{len(rows)} 節未覆蓋）：{rows[0]['article_title']}")
        for r in rows:
            print(f"      * {r['section_title']}（#{r['section_slug']}）")


def main() -> int:
    parser = argparse.ArgumentParser(description="阿瓦隆百科缺口盤點（第 1、2 類）")
    parser.add_argument("--json", action="store_true", help="輸出 JSON 格式")
    args = parser.parse_args()

    result = analyze()
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print_report(result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
