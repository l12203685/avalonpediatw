#!/usr/bin/env python3
"""從 rules.tsv 產生 docs/ai/wiki_full_coverage.md（百科全文覆蓋盤點）。

用法（repo 根目錄）：python3 docs/ai/wiki_coverage/build.py
rules.tsv 是正本；改狀態只改 TSV，再重跑這支。
"""
import csv
import json
import os
from collections import Counter, OrderedDict

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
TSV = os.path.join(ROOT, 'docs/ai/wiki_coverage/rules.tsv')
HEAD = os.path.join(ROOT, 'docs/ai/wiki_coverage/head.md')
OUT = os.path.join(ROOT, 'docs/ai/wiki_full_coverage.md')
WIKI = os.path.join(ROOT, 'packages/server/wiki_data.json')

STATUSES = ['已實作', '部分', '未實作', '衝突', '他案', '不適用']


def load_titles():
    data = json.load(open(WIKI, encoding='utf-8'))
    items = data if isinstance(data, list) else data.get('articles', data)
    if isinstance(items, dict):
        items = list(items.values())
    return OrderedDict((a['id'], a['title']) for a in items)


def pct(n, d):
    return '—' if d == 0 else f'{100 * n / d:.0f}%'


def stats(rows):
    c = Counter(r['status'] for r in rows)
    counted = len(rows) - c['他案'] - c['不適用']
    return c, counted


def main():
    rows = list(csv.DictReader(open(TSV, encoding='utf-8'), delimiter='\t'))
    titles = load_titles()
    by_art = OrderedDict((k, []) for k in titles)
    for r in rows:
        by_art.setdefault(r['article'], []).append(r)

    out = []
    out.append(open(HEAD, encoding='utf-8').read().rstrip() + '\n')

    c, counted = stats(rows)
    logic = [r for r in rows if r['kind'] == '邏輯']
    lc, lcounted = stats(logic)
    out.append('\n## 一、總表\n')
    out.append('| | 規則數 | 已實作 | 部分 | 未實作 | 衝突 | 他案 | 不適用 | 覆蓋率（已實作 ÷ 可計） | 含部分 |')
    out.append('|---|---|---|---|---|---|---|---|---|---|')
    for name, cc, cnt, n in (('全部', c, counted, len(rows)), ('其中【邏輯】', lc, lcounted, len(logic))):
        out.append(f"| {name} | {n} | {cc['已實作']} | {cc['部分']} | {cc['未實作']} | {cc['衝突']} | {cc['他案']} | {cc['不適用']} | "
                   f"{pct(cc['已實作'], cnt)} | {pct(cc['已實作'] + cc['部分'], cnt)} |")
    out.append('\n可計 = 規則數 − 他案 − 不適用。「部分」多半是有開關但預設關、或只做到一半。\n')

    out.append('\n## 二、逐篇覆蓋率\n')
    out.append('| 文章 | 標題 | 規則數 | 已實作 | 部分 | 未實作 | 衝突 | 他案 | 不適用 | 覆蓋率 | 含部分 |')
    out.append('|---|---|---|---|---|---|---|---|---|---|---|')
    for art, rs in by_art.items():
        cc, cnt = stats(rs)
        title = titles.get(art, art)
        out.append(f"| {art} | {title} | {len(rs)} | {cc['已實作']} | {cc['部分']} | {cc['未實作']} | {cc['衝突']} | {cc['他案']} | "
                   f"{cc['不適用']} | {pct(cc['已實作'], cnt)} | {pct(cc['已實作'] + cc['部分'], cnt)} |")
    out.append('\n規則數 0 的文章：內容是數據、站務或理論書單，沒有可變成行動的規則。\n')

    out.append('\n## 三、逐條規則\n')
    out.append('欄位：編號／段落／動作／角色／局面／邏輯或經驗／規則／狀態／程式位置／備註。\n')
    for art, rs in by_art.items():
        if not rs:
            continue
        out.append(f"\n### {art} {titles.get(art, '')}\n")
        out.append('| 編號 | 段落 | 動作 | 角色 | 局面 | 類 | 規則 | 狀態 | 程式 | 備註 |')
        out.append('|---|---|---|---|---|---|---|---|---|---|')
        for r in rs:
            cells = [r[k].replace('|', '／') for k in ('id', 'section', 'action', 'role', 'spot', 'kind', 'rule', 'status', 'code', 'note')]
            out.append('| ' + ' | '.join(cells) + ' |')

    open(OUT, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
    print(f'wrote {OUT}: {len(rows)} rules, coverage {pct(c["已實作"], counted)} / with partial {pct(c["已實作"] + c["部分"], counted)}')


if __name__ == '__main__':
    main()
