#!/usr/bin/env python3
"""第 95 回合：內黑（自己在隊上卻投反對）——真人牌譜 vs 機器人。

  python3 scripts/neihei95.py --human h91.jsonl --bot NAME=b.jsonl ... [--json out.json] [--md out.md]

輸入格式同 `feedback93.py`／`feedback94.py`（`realism91.ts --out` 的真人局、`keySpotStudy.ts --export-bot` 的機器人局；
props = [局, 第幾次, 隊長, 隊, 贊成的人, 強制, 出任務]）。

內黑的定義照網站「數據分析 › 派隊與投票 › 決定性票／關鍵外白內黑」（`packages/shared/src/stats/abnormalVotes.ts`）：
自己在提議的隊上卻投反對；只算第 1～4 次（第 5 次強制，沒有投票）。網站只算藍方，這裡每一個角色都算（要看內黑是誰在投）。
隊長自己的內黑（自派自黑）另外算，不放進主表。

量的格：
  (1) 內黑率 = 在隊上投反對 ÷ 在隊上的票（不含隊長），照角色、第 1–2 局／第 3–5 局。
  (2) 內黑是誰投的：P(角色 | 內黑) 對 P(角色 | 在隊上投票)；內黑的人是紅的比例、是梅林的比例、是「有資訊的藍」（梅林、派西）的比例。
      內黑對不對：投的人是藍時，隊上（不算他自己）真的有紅的比例；梅林時隊上有他看得到的紅的比例。
  (3) 之後的反應（同一局之後的提議，到這一局結束；也看下一局第 1 次）：之後的隊長（不是內黑的人自己）
      - 還放內黑的人的比例 vs 同一隊上投贊成的人（對照）還被放的比例；
      - 前後一致：之後的隊裡同時放了內黑的人和「那一隊其他人（不算現在的隊長自己）全部」的比例（＝不信他的內黑卻還派他）。
      照之後隊長的陣營（藍：忠臣／派西、梅林另列；紅）分。
輸出只有合計數字（沒有名字、沒有單局紀錄）。
"""
import argparse, json, math, os, sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from realism91 import RED, load  # noqa: E402

ROLES = ['loyal', 'percival', 'merlin', 'assassin', 'morgana', 'mordred', 'oberon']
ZH = {'loyal': '忠臣', 'percival': '派西', 'merlin': '梅林', 'assassin': '刺客', 'morgana': '莫甘娜', 'mordred': '德', 'oberon': '奧伯倫'}
KNOWN = {'assassin', 'morgana', 'mordred'}


def lead_class(role):
    if role in RED:
        return 'red'
    return 'merlin' if role == 'merlin' else 'blue'


def analyse(games):
    C = defaultdict(lambda: [0, 0])

    def add(key, hit):
        C[key][0] += 1 if hit else 0
        C[key][1] += 1

    for g in games:
        roles = g['roles']
        role = lambda s: roles[s - 1]  # noqa: E731
        reds = {s for s in range(1, 11) if role(s) in RED}
        merlin_sees = {s for s in reds if role(s) != 'mordred'}
        thumbs = {s for s in range(1, 11) if role(s) in ('merlin', 'morgana')}
        props = g['props']
        for pi, p in enumerate(props):
            rnd, att, leader, team, appr, forced, went = p
            if forced or appr is None or att > 4:
                continue
            team = set(team)
            appr = set(appr)
            bucket = 'r12' if rnd <= 2 else 'r35'
            neihei = []
            for x in sorted(team):
                if x == leader:
                    add(f'selfreject:{lead_class(role(x))}', x not in appr)
                    continue
                r = role(x)
                nh = x not in appr
                add(f'rate:{r}:{bucket}', nh)
                add(f'rate:{r}:all', nh)
                add(f'rate:{"red" if r in RED else "blue"}:{bucket}', nh)
                add(f'share:base:{r}', True)  # 分母：在隊上的票
                if nh:
                    neihei.append(x)
                    C[f'share:nh:{r}'][0] += 1
                    others = team - {x}
                    if r not in RED:
                        add(f'right:{r}:{bucket}', bool(others & reds))
                        add(f'right:blue:{bucket}', bool(others & reds))
                        if r == 'merlin':
                            add(f'merlinSees:{bucket}', bool(others & merlin_sees))
                        if r == 'percival':
                            add(f'percThumb:{bucket}', bool(others & thumbs))
                    # 內黑的人：紅／梅林／有資訊的藍
                    add(f'who:red:{bucket}', r in RED)
                    add(f'who:merlin:{bucket}', r == 'merlin')
                    add(f'who:info:{bucket}', r in ('merlin', 'percival'))
                    add('who:red:all', r in RED)
                    add('who:merlin:all', r == 'merlin')
                    add('who:info:all', r in ('merlin', 'percival'))
                    add(f'who:mordred:all', r == 'mordred')
            # 對照：同一隊在隊上投贊成的人（不是隊長）
            if not neihei:
                continue
            yes = [x for x in team if x in appr and x != leader]
            # 之後的提議：同一局剩下的＋下一局第 1 次
            later = []
            for q in props[pi + 1:]:
                if q[0] == rnd or (q[0] == rnd + 1 and q[1] == 1):
                    later.append(q)
                elif q[0] > rnd + 1 or (q[0] == rnd + 1 and q[1] > 1):
                    break
            for x in neihei:
                xr = role(x)
                xcls = 'red' if xr in RED else ('info' if xr in ('merlin', 'percival') else 'loyal')
                others_t = team - {x}
                for q in later:
                    qr, qa, ql, qt, qappr, qforced, qwent = q
                    if ql == x:
                        continue
                    qt = set(qt)
                    lc = lead_class(role(ql))
                    tag = 'forced' if qforced else 'free'
                    inc_x = x in qt
                    add(f'keep:nh:{lc}:{tag}', inc_x)
                    add(f'keep:nh:{lc}:{tag}:{xcls}', inc_x)
                    add(f'keep:nh:all:{tag}', inc_x)
                    for y in yes:
                        if y == ql:
                            continue
                        add(f'keep:yes:{lc}:{tag}', y in qt)
                        add(f'keep:yes:all:{tag}', y in qt)
                    # 前後一致：放了內黑的人，同時也放了那一隊其他人全部（不算現在的隊長自己）
                    need = others_t - {ql}
                    if inc_x and need:
                        add(f'incons:{lc}:{tag}', need <= qt)
                        add(f'incons:all:{tag}', need <= qt)
                    # 那一隊其他人全部又被派（不管有沒有放內黑的人）時，有沒有放內黑的人
                    if need and need <= qt:
                        add(f'sameothers_incx:{lc}:{tag}', inc_x)
                    # 下一次提議（只看緊接著的那一次）
                    if q is later[0]:
                        add(f'next:keepx:{lc}:{tag}', inc_x)
                        add(f'next:keepx:all:{tag}', inc_x)
                        if inc_x and need:
                            add(f'next:incons:{lc}:{tag}', need <= qt)
                            add(f'next:incons:all:{tag}', need <= qt)
    return C


def pct(c):
    k, n = c
    return f'{100 * k / n:.1f}%' if n else '—'


def cell(c, nmin=0):
    k, n = c
    if not n:
        return '—'
    s = f'{100 * k / n:.1f}%'
    return s + (f'（{n}）' if n < 200 else '')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--human')
    ap.add_argument('--strong', action='store_true', help='also both-strong humans (blue & red avg PR >= 55)')
    ap.add_argument('--bot', action='append', default=[])
    ap.add_argument('--json')
    ap.add_argument('--md')
    a = ap.parse_args()
    cols = []
    if a.human:
        hs = load(a.human)
        cols.append(('真人全部', analyse(hs)))
        strong = [g for g in hs if g.get('b') is not None and g.get('r') is not None and g['b'] >= 55 and g['r'] >= 55]
        cols.append((f'兩邊都強（{len(strong)} 局）', analyse(strong)))
    for spec in a.bot:
        name, path = spec.split('=', 1)
        cols.append((name, analyse(load(path))))
    rows = []

    def row(label, key, fmt=cell):
        rows.append((label, [fmt(c[key]) for _, c in cols]))

    rows.append(('**(1) 內黑率（在隊上投反對 ÷ 在隊上的票，不含隊長）**', ['' for _ in cols]))
    for r in ROLES:
        rows.append((f'　{ZH[r]}：第 1–2 局／第 3–5 局', [f"{pct(c[f'rate:{r}:r12'])}／{pct(c[f'rate:{r}:r35'])}" for _, c in cols]))
    rows.append(('　藍方／紅方：第 1–2 局', [f"{pct(c['rate:blue:r12'])}／{pct(c['rate:red:r12'])}" for _, c in cols]))
    rows.append(('　藍方／紅方：第 3–5 局', [f"{pct(c['rate:blue:r35'])}／{pct(c['rate:red:r35'])}" for _, c in cols]))
    rows.append(('**(2) 內黑是誰投的**', ['' for _ in cols]))
    for r in ROLES:
        rows.append((f'　{ZH[r]}：佔內黑／佔在隊上的票', [
            (f"{100 * c[f'share:nh:{r}'][0] / max(1, sum(c[f'share:nh:{x}'][0] for x in ROLES)):.1f}%"
             f"／{100 * c[f'share:base:{r}'][1] / max(1, sum(c[f'share:base:{x}'][1] for x in ROLES)):.1f}%") for _, c in cols]))
    row('　內黑的人是紅：第 1–2 局', 'who:red:r12')
    row('　內黑的人是紅：第 3–5 局', 'who:red:r35')
    row('　內黑的人是梅林（全部）', 'who:merlin:all')
    row('　內黑的人是梅林或派西（全部）', 'who:info:all')
    row('　藍方內黑時隊上（不算自己）真的有紅：第 1–2 局', 'right:blue:r12')
    row('　藍方內黑時隊上真的有紅：第 3–5 局', 'right:blue:r35')
    row('　忠臣內黑時隊上真的有紅：第 1–2 局', 'right:loyal:r12')
    row('　忠臣內黑時隊上真的有紅：第 3–5 局', 'right:loyal:r35')
    row('　梅林內黑時隊上有他看得到的紅：第 1–2 局', 'merlinSees:r12')
    row('　梅林內黑時隊上有他看得到的紅：第 3–5 局', 'merlinSees:r35')
    row('　派西內黑時隊上有拇指：第 1–2 局', 'percThumb:r12')
    rows.append(('**(3) 之後的隊長怎麼回應（同一局剩下的提議＋下一局第 1 次；非強制）**', ['' for _ in cols]))
    row('　還放內黑的人：全部隊長', 'keep:nh:all:free')
    row('　對照：還放同一隊投贊成的人', 'keep:yes:all:free')
    row('　還放內黑的人：藍方隊長（忠臣、派西）', 'keep:nh:blue:free')
    row('　對照：藍方隊長還放投贊成的人', 'keep:yes:blue:free')
    row('　還放內黑的人：梅林當隊長', 'keep:nh:merlin:free')
    row('　還放內黑的人：紅方隊長', 'keep:nh:red:free')
    row('　對照：紅方隊長還放投贊成的人', 'keep:yes:red:free')
    row('　藍方隊長還放內黑的人：內黑的是忠臣', 'keep:nh:blue:free:loyal')
    row('　藍方隊長還放內黑的人：內黑的是梅林／派西', 'keep:nh:blue:free:info')
    row('　藍方隊長還放內黑的人：內黑的是紅', 'keep:nh:blue:free:red')
    row('　緊接著的下一次提議還放內黑的人（全部隊長）', 'next:keepx:all:free')
    row('　**前後不一致**：放了內黑的人＋那一隊其他人全部（全部隊長）', 'incons:all:free')
    row('　　藍方隊長', 'incons:blue:free')
    row('　　紅方隊長', 'incons:red:free')
    row('　　緊接著的下一次提議（全部隊長）', 'next:incons:all:free')
    row('　那一隊其他人全部又被派時，也放了內黑的人：藍方隊長', 'sameothers_incx:blue:free')
    row('　那一隊其他人全部又被派時，也放了內黑的人：紅方隊長', 'sameothers_incx:red:free')
    row('　（強制的第 5 次）還放內黑的人', 'keep:nh:all:forced')
    row('　（強制的第 5 次）前後不一致', 'incons:all:forced')
    row('隊長自派自黑：藍方／紅方', 'selfreject:blue', lambda c: pct(c))
    head = '| 格 | ' + ' | '.join(n for n, _ in cols) + ' |'
    sep = '|---|' + '---|' * len(cols)
    lines = [head, sep] + [f'| {l} | ' + ' | '.join(v) + ' |' for l, v in rows]
    md = '\n'.join(lines)
    print(md)
    if a.md:
        with open(a.md, 'w') as f:
            f.write(md + '\n')
    if a.json:
        with open(a.json, 'w') as f:
            json.dump({n: {k: v for k, v in c.items()} for n, c in cols}, f, ensure_ascii=False)


if __name__ == '__main__':
    main()
