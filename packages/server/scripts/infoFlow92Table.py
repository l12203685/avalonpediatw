#!/usr/bin/env python3
"""第 92 回合：把 `infoFlow92.py --part describe` 的 JSON 排成表（前半＝B 那一份描述的是日期前半、後半＝A 那一份）。

  python3 scripts/infoFlow92Table.py desc.json [--bot-label 機器人] > table.md
"""
import json
import sys

d = json.load(open(sys.argv[1]))
COLS = [('全部真人（前半）', 'human|B'), ('全部真人（後半）', 'human|A'), ('兩邊都強（前半）', 'humanStrong|B'), ('兩邊都強（後半）', 'humanStrong|A'),
        ('機器人（前半）', 'bot|B'), ('機器人（後半）', 'bot|A')]
COLS = [(n, k) for n, k in COLS if k in d]


def cell(k, key, pct=True, digits=1):
    v = d[k].get(key)
    if not v:
        return '—'
    n, m, sd = v
    return f'{m * 100:.{digits}f}%（{n}）' if pct else f'{m:.3f}（{n}）'


def row(label, key, pct=True):
    return '| ' + label + ' | ' + ' | '.join(cell(k, key, pct) for _, k in COLS) + ' |'


print('| 格 | ' + ' | '.join(n for n, _ in COLS) + ' |')
print('|---|' + '---|' * len(COLS))
for r in (1, 2):
    for grp, gl in (('blue', '忠臣／派西'), ('merlin', '梅林'), ('red', '紅方')):
        print(row(f'第 {r} 局提議（{gl}隊長）：乾淨機率 ÷ 最乾淨', f'prop|R{r}|{grp}|ratio'))
        print(row(f'　開紅（< 0.7 × 最乾淨）', f'prop|R{r}|{grp}|open'))
        print(row(f'　隊上真的有紅', f'prop|R{r}|{grp}|redOnTeam'))
        print(row(f'　期望資訊（bits）', f'prop|R{r}|{grp}|eig', pct=False))
        print(row(f'　最乾淨那一隊的期望資訊', f'prop|R{r}|{grp}|eigGreedy', pct=False))
        print(row(f'　期望資訊在「合理的隊」裡的百分位', f'prop|R{r}|{grp}|eigPct'))
    for b, bl in (('hi', '≥ 0.9'), ('mid', '0.7–0.9'), ('lo', '< 0.7')):
        print(row(f'第 {r} 局隊外藍方贊成（隊的乾淨機率 {bl} × 最乾淨）', f'vote|R{r}|blueOff|{b}|approve'))
print()
print('**出任務的隊（第 1、2 局，藍方忠臣／派西隊長）：開紅 vs 照最乾淨，之後怎麼樣**')
print()
print('| 格 | ' + ' | '.join(n for n, _ in COLS) + ' |')
print('|---|' + '---|' * len(COLS))
for r in (1, 2):
    for kind, kl in (('greedy', '照最乾淨（≥ 0.9）'), ('mid', '中間'), ('open', '開紅（< 0.7）')):
        base = f'mis|R{r}|blue|{kind}'
        print(row(f'第 {r} 局 {kl}：局數', base + '|n', pct=False).replace('1.000', ''))
        print(row(f'　任務失敗', base + '|failed'))
        print(row(f'　期望資訊（bits）', base + '|eig', pct=False))
        print(row(f'　實際熵下降（bits）', base + '|drop', pct=False))
        print(row(f'　第 3 局開始時「誰是紅」Brier', base + '|brier3', pct=False))
        print(row(f'　三藍', base + '|three'))
        print(row(f'　藍方勝', base + '|blueWin'))
        print(row(f'　三藍之後刺中', base + '|hit'))
print()
print('**期望資訊分三段（藍方隊長出任務的隊）**')
print()
print('| 格 | ' + ' | '.join(n for n, _ in COLS) + ' |')
print('|---|' + '---|' * len(COLS))
for r in (1, 2):
    for t, tl in (('eigLo', '< 0.35'), ('eigMid', '0.35–0.6'), ('eigHi', '≥ 0.6')):
        base = f'eigT|R{r}|{t}'
        print(row(f'第 {r} 局 期望資訊 {tl}：任務失敗', base + '|failed'))
        print(row(f'　三藍', base + '|three'))
        print(row(f'　藍方勝', base + '|blueWin'))
        print(row(f'　三藍之後刺中', base + '|hit'))
        print(row(f'　第 3 局開始 Brier', base + '|brier3', pct=False))
print()
print('**極化／平滑（藍方隊長出任務的隊；期望資訊在合理的隊裡前 1/3 = 極化、後 1/3 = 平滑）**')
print()
print('| 格 | ' + ' | '.join(n for n, _ in COLS) + ' |')
print('|---|' + '---|' * len(COLS))
SL = {'all': '全部', 'attEarly': '第 1–3 次提議', 'attLate': '第 4–5 次提議', 'seatEarly': '隊長 1–5 家', 'seatLate': '隊長 6–0 家', 'r1Ok': '第 1 局成功之後', 'r1Fail': '第 1 局失敗之後'}
for r in (1, 2):
    for st, sl in SL.items():
        if r == 1 and st.startswith('r1'):
            continue
        for style, stl in (('pol', '極化'), ('smo', '平滑')):
            base = f'br|R{r}|{style}|{st}'
            print(row(f'第 {r} 局 {sl} {stl}：藍方勝', base + '|blueWin'))
            print(row(f'　任務失敗', base + '|failed'))
            print(row(f'　三藍', base + '|three'))
