#!/usr/bin/env python3
"""第 94 回合：真人 1-1 → 1-2 的派法分類，照 2家的角色、1家的角色、2家對 1-1 那一隊的私人資訊分組（站長 12/2 的模型，這裡是轉述）。

  python3 scripts/r12classes94.py --human h91.jsonl [--bot NAME=b.jsonl ...] [--json out.json] [--md out.md]

座位 1 = 1-1 的隊長、2 = 1-2 的隊長、10 = 0家。1-1 的隊 = {1, a, b}；只看兩次都不是強制提議的局。
1-2 的分類（看 2家挑的人，不算 2家自己）：
  a1    剛好留一個 1-1 的人，留的是 1家（隊長）
  a2    剛好留一個 1-1 的人，留的是 1-1 的人選（a 或 b）——站長說的 2 + a/b + x
  a+    留兩個以上（延伸／照派）
  b     一個都不留，挑的人都在同一「塊」：1-1 的人選把其他座位切成幾段；5家（第 1 局最後一個隊長）、0家（第一個湖）另成一塊，
        緊鄰 1-1 人選兩側的座位另成一塊，其他每一段一塊（例：178 → 34／50／69）
  c     一個都不留、不在同一塊，但挑的人相鄰（有人偏好的鄰座派法）
  d     一個都不留的其他情況（完全相反、分散）
另記 2家有沒有把自己放進隊（self／noSelf），以及 wiki 的 1-2 標籤（延伸／修正／反邊／新分支，同 `scripts/arena/acdLines.ts`）。
紅方另分 a2m（留的人選是相認的隊友）；梅林另分 a2r（留的人選是他看得到的紅）。
分組：2家的角色 × 1家的陣營／角色；2家的私人資訊——梅林：1-1 隊上看得到的紅幾個；派西：1-1 隊上的拇指幾根；
相認的紅：1-1 的人選有隊友／1家是隊友／都沒有；忠臣、奧伯倫：沒有。輸出只有合計（次數、比例、95% Wilson 區間）。
"""
import argparse, json, os, sys
from collections import defaultdict
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from realism91 import RED, load, wilson  # noqa: E402
from feedback93 import split_human  # noqa: E402

CLASSES = ['a1', 'a2', 'a+', 'b', 'c', 'd']
KNOWN = {'assassin', 'morgana', 'mordred'}
ROLE_ZH = {'merlin': '梅林', 'percival': '派西', 'loyal': '忠臣', 'assassin': '刺客', 'morgana': '莫甘娜', 'mordred': '莫德雷德', 'oberon': '奧伯倫'}


def nb(s):
    return {(s - 2) % 10 + 1, s % 10 + 1}


def adjacent(a, b):
    return (a - b) % 10 in (1, 9)


def blocks_of(t1, leader2=2):
    picks = set(t1) - {1}
    others = [s for s in range(1, 11) if s not in t1 and s != leader2]
    special = {5, 10} & set(others)
    flank = {s for s in others if s not in special and nb(s) & picks}
    rest = [s for s in others if s not in special and s not in flank]
    blocks = [x for x in (special, flank) if x]
    seen = set()
    for s in rest:
        if s in seen:
            continue
        seg, stack = {s}, [s]
        while stack:
            x = stack.pop()
            for y in nb(x):
                if y in rest and y not in seg:
                    seg.add(y)
                    stack.append(y)
        seen |= seg
        blocks.append(seg)
    return blocks


def classify(t1, t2, leader2=2):
    t1, t2 = set(t1), set(t2)
    picks = t2 - {leader2}
    kept = picks & t1
    if len(kept) >= 2:
        return 'a+'
    if len(kept) == 1:
        return 'a1' if 1 in kept else 'a2'
    for blk in blocks_of(t1, leader2):
        if picks <= blk:
            return 'b'
    ps = sorted(picks)
    if all(any(adjacent(x, y) for y in ps if y != x) for x in ps):
        return 'c'
    return 'd'


def opposite_side(members, picks):
    if not picks or len(picks) > len(members):
        return False
    used = set()

    def rec(i):
        if i == len(picks):
            return True
        for m in members:
            if m in used or not adjacent(picks[i], m):
                continue
            used.add(m)
            if rec(i + 1):
                return True
            used.discard(m)
        return False
    return rec(0)


def wiki12(t1, t2):
    picks = [s for s in t2 if s != 2]
    k = sum(1 for s in picks if s in t1)
    if k >= 2:
        return '延伸'
    if k == 1:
        return '修正'
    return '反邊' if opposite_side([s for s in t1 if s != 1], picks) else '新分支'


def info_cell(roles, t1):
    """2家對 1-1 那一隊的私人資訊。"""
    r2 = roles[1]
    role = lambda s: roles[s - 1]  # noqa: E731
    picks = set(t1) - {1}
    if r2 == 'merlin':
        k = sum(1 for s in t1 if role(s) in RED and role(s) != 'mordred')
        return f'看得到的紅 {min(k, 2)}{"+" if k >= 2 else ""}'
    if r2 == 'percival':
        k = sum(1 for s in t1 if role(s) in ('merlin', 'morgana'))
        return f'拇指 {k}'
    if r2 in KNOWN:
        if any(role(s) in KNOWN for s in picks):
            return '人選有隊友'
        if role(1) in KNOWN:
            return '1家是隊友'
        return '沒有隊友'
    return '—'


def sub_class(roles, t1, t2, c):
    """a2 細分：紅方留的是隊友（a2m）；梅林留的是看得到的紅（a2r）。"""
    if c != 'a2':
        return None
    r2 = roles[1]
    kept = (set(t2) - {2}) & (set(t1) - {1})
    k = next(iter(kept))
    if r2 in KNOWN and roles[k - 1] in KNOWN:
        return 'a2m'
    if r2 == 'merlin' and roles[k - 1] in RED and roles[k - 1] != 'mordred':
        return 'a2r'
    return None


def rows_of(games):
    out = []
    for g in games:
        props = [p for p in g['props'] if p[0] == 1]
        if len(props) < 2 or props[0][5] or props[1][5] or props[0][2] != 1 or props[1][2] != 2:
            continue
        t1, t2 = props[0][3], props[1][3]
        roles = g['roles']
        c = classify(t1, t2)
        out.append({'r2': roles[1], 'r1': roles[0], 'cls': c, 'self': 2 in t2, 'wiki': wiki12(t1, t2),
                    'info': info_cell(roles, t1), 'sub': sub_class(roles, t1, t2, c),
                    'out': g.get('out')})
    return out


def table(rows, keyf, keys=None):
    C = defaultdict(lambda: defaultdict(int))
    for r in rows:
        k = keyf(r)
        if k is None:
            continue
        C[k][r['cls']] += 1
        C[k]['_n'] += 1
        C[k]['_noself'] += 0 if r['self'] else 1
        if r['sub']:
            C[k][r['sub']] += 1
        C[k]['w:' + r['wiki']] += 1
    return C


def fmt_cell(h, n):
    if n == 0:
        return '—'
    lo, hi = wilson(h, n)
    return f"{100 * h / n:.0f}%（{max(0.0, 100 * lo):.0f}–{100 * hi:.0f}）"


def md_table(title, C, order):
    lines = [f'#### {title}', '', '| 組 | n | ' + ' | '.join(CLASSES) + ' | 其中 a2m／a2r | 沒放自己 | 延伸／修正／反邊／新分支 |',
             '|---|---|' + '---|' * len(CLASSES) + '---|---|---|']
    for k in order:
        if k not in C:
            continue
        d = C[k]
        n = d['_n']
        small = '（樣本少）' if n < 30 else ''
        sub = d.get('a2m', 0) + d.get('a2r', 0)
        w = '／'.join(f"{100 * d.get('w:' + x, 0) / n:.0f}" for x in ('延伸', '修正', '反邊', '新分支'))
        lines.append(f'| {k}{small} | {n} | ' + ' | '.join(fmt_cell(d.get(c, 0), n) for c in CLASSES)
                     + f' | {sub} | {fmt_cell(d["_noself"], n)} | {w} |')
    return '\n'.join(lines) + '\n'


def to_json(C):
    return {k: {c: v for c, v in d.items()} for k, d in C.items()}


ROLE_ORDER = ['merlin', 'percival', 'loyal', 'assassin', 'morgana', 'mordred', 'oberon']


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--human')
    ap.add_argument('--bot', action='append', default=[])
    ap.add_argument('--json')
    ap.add_argument('--md')
    a = ap.parse_args()
    data = {}
    if a.human:
        sp = split_human(load(a.human))
        data['human_all'] = rows_of(sp['all'])
        data['human_strong'] = rows_of(sp['strong'])
    for spec in a.bot:
        n, p = spec.split('=', 1)
        data[n] = rows_of(load(p))
    res, md = {}, []
    for name, rows in data.items():
        by_role = table(rows, lambda r: ROLE_ZH[r['r2']])
        by_role_camp1 = table(rows, lambda r: f"{ROLE_ZH[r['r2']]}／1家{'紅' if r['r1'] in RED else '藍'}")
        by_info = table(rows, lambda r: f"{ROLE_ZH[r['r2']] if r['r2'] in ('merlin', 'percival', 'loyal', 'oberon') else '相認的紅'}：{r['info']}")
        by_camp = table(rows, lambda r: '藍方' if r['r2'] not in RED else '紅方')
        res[name] = {'role': to_json(by_role), 'role_camp1': to_json(by_role_camp1), 'info': to_json(by_info), 'camp': to_json(by_camp), 'n': len(rows)}
        md.append(f'### {name}（{len(rows)} 局）\n')
        md.append(md_table('照 2家的陣營', by_camp, ['藍方', '紅方']))
        md.append(md_table('照 2家的角色', by_role, [ROLE_ZH[r] for r in ROLE_ORDER]))
        md.append(md_table('照 2家的角色 × 1家的陣營', by_role_camp1, [f'{ROLE_ZH[r]}／1家{c}' for r in ROLE_ORDER for c in ('藍', '紅')]))
        info_order = ['梅林：看得到的紅 0', '梅林：看得到的紅 1', '梅林：看得到的紅 2+', '派西：拇指 0', '派西：拇指 1', '派西：拇指 2',
                      '忠臣：—', '相認的紅：人選有隊友', '相認的紅：1家是隊友', '相認的紅：沒有隊友', '奧伯倫：—']
        md.append(md_table('照 2家對 1-1 那一隊的私人資訊', by_info, info_order))
    txt = '\n'.join(md)
    print(txt)
    if a.md:
        open(a.md, 'w').write(txt)
    if a.json:
        json.dump(res, open(a.json, 'w'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
