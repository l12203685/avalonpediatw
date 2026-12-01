#!/usr/bin/env python3
"""第 92 回合「大局觀」（站長 2026-12-01「現在的AI騎士都沒有大局觀 很像各玩各的」）：真人（全部／兩邊都強，日期前半／後半）vs 機器人。

(a) 連續的藍方隊長（同一局、上一個提議也是藍方忠臣／派西派的）：和上一個提議的 Jaccard、包含上一個隊長、包含下一個隊長、
    「接著搜」（和上一隊重疊 1 人以上但不是照抄）、到第 4 次提議為止這一局被提議過的座位數（整桌一起搜的覆蓋）。
(b) 投票看不看「桌上的計畫」：第 1、2 局第 4 次提議（下一個就是強制的第 5 次），隊外藍方的贊成率，照「第 5 次的隊長在公開讀法裡是紅的機率」分三段；
    也列每一次提議（第 1–4 次）的贊成率（節奏）。
(c) 紅方配合：兩個以上的紅在同一個任務（第 1–3 局）時出兩張以上失敗（撞車）的比例；紅方投票對有隊友的隊 vs 沒有隊友的隊的贊成率。
只輸出合計數字。

  python3 scripts/bigPicture92.py --human h91.jsonl --bot b.jsonl [--md out.md]
"""
import argparse
import json
import math
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import infoFlow92 as F  # noqa: E402

BLUE = {'loyal', 'percival'}


def jac(a, b):
    a, b = set(a), set(b)
    return len(a & b) / len(a | b)


def analyze(games, cells):
    acc = {}

    def add(k, v):
        a = acc.setdefault(k, [0, 0.0])
        a[0] += 1
        a[1] += v
    for g in games:
        roles = g['roles']
        props = g['props']
        red = lambda s: roles[s - 1] in F.RED  # noqa: E731
        # (a)
        for r in (1, 2, 3):
            rp = [p for p in props if p[0] == r]
            seen = set()
            for j, p in enumerate(rp):
                seen |= set(p[3]) | {p[2]}
                if p[1] == 4:
                    add(f'a|R{r}|coverage4|{"all"}', len(seen))
                if j == 0 or p[5]:
                    continue
                q = rp[j - 1]
                ld = p[2]
                # 練習局回饋（照派／疊票）：藍方隊長（忠臣／派西）的提議和上一個提議（不管誰派的）完全一樣
                if roles[ld - 1] in BLUE:
                    add(f'a|R{r}|copyAnyPrev', 1.0 if set(p[3]) == set(q[3]) else 0.0)
                if roles[ld - 1] not in BLUE or roles[q[2] - 1] not in BLUE:
                    continue
                jj = jac(p[3], q[3])
                nxt = (ld % 10) + 1
                add(f'a|R{r}|jaccard', jj)
                add(f'a|R{r}|copy', 1.0 if set(p[3]) == set(q[3]) else 0.0)
                add(f'a|R{r}|continue', 1.0 if 0 < len(set(p[3]) & set(q[3])) < len(p[3]) else 0.0)
                add(f'a|R{r}|restart', 1.0 if len(set(p[3]) & set(q[3])) == 0 else 0.0)
                add(f'a|R{r}|prevLeader', 1.0 if q[2] in p[3] else 0.0)
                add(f'a|R{r}|nextLeader', 1.0 if nxt in p[3] else 0.0)
        # (b) public read (missions + votes + lakes; no proposals), R1–R2 attempt-4 proposals
        snaps, _ = F.run_game(g, cells, 'none')
        pre = {x[1]: x[2] for x in snaps if x[0] == 'prop'}
        for i, p in enumerate(props):
            r, a, ld, team, appr, forced, went = p
            if r > 2 or forced or appr is None:
                continue
            ap = set(appr)
            for v in F.SEATS:
                if v in team or red(v):
                    continue
                add(f'b|R{r}|att{a}|approve', 1.0 if v in ap else 0.0)
            if a == 4 and i in pre:
                fifth = (ld % 10) + 1
                pr, _ = F.seat_red(pre[i])
                p5 = pr[fifth - 1]
                band = 'lo' if p5 < 0.35 else ('hi' if p5 >= 0.5 else 'mid')
                for v in F.SEATS:
                    if v in team or red(v) or v == fifth:
                        continue
                    add(f'b|R{r}|att4|fifth{band}|approve', 1.0 if v in ap else 0.0)
                add(f'b|R{r}|att4|fifth{band}|passed', 1.0 if len(ap) * 2 > 10 else 0.0)
        # (c)
        fail_by_team = {}
        for (r, team, f) in g['quests']:
            k = sum(1 for s in team if red(s))
            if r <= 3 and k >= 2:
                add(f'c|R{r}|k{min(k, 3)}|doubleFail', 1.0 if f >= 2 else 0.0)
                add(f'c|R{r}|k{min(k, 3)}|noFail', 1.0 if f == 0 else 0.0)
            if r <= 3 and k == 1:
                add(f'c|R{r}|k1|fail', 1.0 if f >= 1 else 0.0)
        for p in props:
            r, a, ld, team, appr, forced, went = p
            if forced or appr is None or r > 3:
                continue
            ap = set(appr)
            mate = any(red(s) for s in team)
            for v in F.SEATS:
                if not red(v) or v in team or v == ld:
                    continue
                add(f'c|R{r}|redOffVote|{"mate" if mate else "nomate"}', 1.0 if v in ap else 0.0)
        # (c) 紅方的湖當成一隊：湖的人就是下一個持湖者；後面還有沒有湖；下一湖做了什麼
        lakes = g['lakes']
        for li, (r, h, t, cl) in enumerate(lakes):
            if not red(h):
                continue
            nxt = 'next' if r < 4 else 'last'
            add(f'c|lake|{nxt}|redHolderTargetsMate', 1.0 if red(t) else 0.0)
            if roles[h - 1] != 'oberon':
                add(f'c|lake|{nxt}|redHolderTargetsMateSeen', 1.0 if (red(t) and roles[t - 1] != 'oberon') else 0.0)
            if li + 1 < len(lakes) and lakes[li + 1][1] == t:
                r2, h2, t2, cl2 = lakes[li + 1]
                if red(t):
                    add('c|lake|afterRedToRed|smearBlue', 1.0 if (not red(t2) and cl2 == 'x') else 0.0)
                    add('c|lake|afterRedToRed|clearMate', 1.0 if (red(t2) and cl2 == 'o') else 0.0)
                else:
                    add('c|lake|afterRedToBlue|hitRed', 1.0 if red(t2) else 0.0)
        # (c) 節奏：第 4 次提議，隊外紅方（不是奧伯倫、不是第 5 次的隊長）贊成率，照第 5 次的隊長是不是看得到的隊友
        for p in props:
            r, a, ld, team, appr, forced, went = p
            if a != 4 or forced or appr is None or r > 3:
                continue
            fifth = (ld % 10) + 1
            mate5 = red(fifth) and roles[fifth - 1] != 'oberon'
            ap = set(appr)
            for v in F.SEATS:
                if not red(v) or roles[v - 1] == 'oberon' or v in team or v == fifth:
                    continue
                add(f'c|R{r}|att4|redOff|{"fifthMate" if mate5 else "fifthBlue"}|approve', 1.0 if v in ap else 0.0)
        # (c) 帶風向：紅方隊長（不是奧伯倫）非強制的提議，隊上沒有其他紅（把藍方的搜尋帶到全藍的那一邊、讓藍方互相懷疑）
        for p in props:
            r, a, ld, team, appr, forced, went = p
            if forced or r > 3 or not red(ld) or roles[ld - 1] == 'oberon':
                continue
            others = sum(1 for s in team if s != ld and red(s))
            add(f'c|R{r}|redLead|noMate', 1.0 if others == 0 else 0.0)
            add(f'c|R{r}|redLead|withSelf', 1.0 if ld in team else 0.0)
        # (c) 留一個乾淨的隊友：第 3 局結束時沒坐過失敗任務的紅方人數
        failed_seats = set()
        for (r, team, f) in g['quests']:
            if r <= 3 and f >= 1:
                failed_seats |= set(team)
        if len(g['quests']) >= 3:
            add('c|cleanRedsAfterR3', sum(1 for s in F.SEATS if red(s) and s not in failed_seats) / 4.0)
    return {k: [n, s / n] for k, (n, s) in acc.items()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--human', required=True)
    ap.add_argument('--bot', action='append', default=[])
    ap.add_argument('--md')
    ap.add_argument('--json')
    a = ap.parse_args()
    H = [json.loads(l) for l in open(a.human)]
    H = [g for g in H if g['out']]
    H.sort(key=lambda g: g.get('date') or '0000')
    half = len(H) // 2
    res = {}
    for sp, (fit, test) in {'B': (H[half:], H[:half]), 'A': (H[:half], H[half:])}.items():
        cells = F.Cells(fit)
        lab = '前半' if sp == 'B' else '後半'
        res[f'全部真人（{lab}）'] = analyze(test, cells)
        res[f'兩邊都強（{lab}）'] = analyze([g for g in test if F.strong(g)], cells)
    for spec in a.bot:
        name, path = spec.split('=', 1)
        B = [json.loads(l) for l in open(path)]
        B = [g for g in B if g['out']]
        res[name] = analyze(B, F.Cells(B))
    if a.json:
        json.dump(res, open(a.json, 'w'))
    cols = list(res)
    keys = sorted({k for r in res.values() for k in r})
    lines = ['| 格 | ' + ' | '.join(cols) + ' |', '|---|' + '---|' * len(cols)]
    for k in keys:
        cells_ = []
        for c in cols:
            v = res[c].get(k)
            if not v:
                cells_.append('—')
            elif 'coverage' in k:
                cells_.append(f'{v[1]:.2f}（{v[0]}）')
            elif 'jaccard' in k:
                cells_.append(f'{v[1]:.3f}（{v[0]}）')
            else:
                cells_.append(f'{v[1] * 100:.1f}%（{v[0]}）')
        lines.append(f'| {k} | ' + ' | '.join(cells_) + ' |')
    out = '\n'.join(lines)
    if a.md:
        open(a.md, 'w').write(out + '\n')
    print(out)


if __name__ == '__main__':
    main()
