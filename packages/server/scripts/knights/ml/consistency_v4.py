#!/usr/bin/env python3
"""
同一位玩家在「幾乎一樣的局面」自己會不會做一樣的事（AI騎士 v4：離 90% 還差多少、哪些是追不到的）。

  python3 -I scripts/knights/ml/consistency_v4.py --in DIR/extract3.json [--out DIR/consistency.json]

做法：把每個決策點換成「相對於自己座位」的局面簽名（只用公開紀錄和自己的身分視野：第幾局、第幾次、自己是不是隊長、
認得的紅／拇指、上一次提議、上一次任務、失敗任務的人、湖中宣告……的相對座位），同一位玩家、同一個簽名出現兩次以上的，
看他每次的選擇（也換成相對座位）。一組裡最常見的那個選擇占多少 = 任何「同一個局面永遠做同一件事」的模型在這些點最多能做到的一致度。
沒有發言紀錄（玩家看得到、我們看不到），所以這是上限的估計，不是證明。

輸出只有彙總（沒有玩家名字）：每個動作的上限、涵蓋多少決策點、各局段的上限。
teamEval = 只算派隊的評估範圍（站長 2026-12-01：第 3 局起的每一次派隊，加上第 1、2 局的第 5 次派隊）。
"""
import argparse, json, collections
import numpy as np

GOOD = {'merlin', 'percival', 'loyal'}


def grp(role):
    return 'red' if role not in GOOD else role if role in ('merlin', 'percival') else 'loyal'


def rel(seats1, me, n=10):
    return tuple(sorted((s - 1 - me) % n for s in seats1))


def seatset(S, col, me, thr=0.5):
    return tuple(sorted((i - me) % len(S) for i, row in enumerate(S) if row[col] > thr))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--in', dest='inp', required=True)
    ap.add_argument('--out')
    a = ap.parse_args()
    ex = json.load(open(a.inp))
    jobs = ex['jobs']
    meta = {r['j']: r for r in ex['records'] if r['t'] == 'M'}
    groups = collections.defaultdict(lambda: collections.defaultdict(list))  # action -> sig -> [choice]
    seg = {}
    for r in ex['records']:
        t = r['t']
        if t == 'M':
            continue
        j = r['j']; job = jobs[j]; me = job['s'] - 1; role = meta[j]['role']; g = grp(role); p = job['p']
        if t == 'T':
            S = r['S']
            sig = (p, g, r['r'], min(r['a'], 5), r['rf'], r['bw'],
                   seatset(S, 3, me), seatset(S, 4, me), seatset(S, 7, me), seatset(S, 8, me), seatset(S, 5, me), seatset(S, 9, me), seatset(S, 10, me),
                   seatset(S, 11, me), seatset(S, 12, me))
            key = ('team', sig); choice = rel(r['h'], me)
            seg[key] = 'R1' if r['r'] == 1 else 'R2' if r['r'] == 2 else 'R3+'
            if r['r'] >= 3 or r['a'] >= 5:
                ekey = ('teamEval', sig)
                groups['teamEval'][ekey].append(choice)
                seg[ekey] = 'R1第5次' if r['r'] == 1 else 'R2第5次' if r['r'] == 2 else 'R3+'
        elif t == 'V':
            x = r['x']
            sig = (p, g, r['on'], r['ld'], r['r'], r['a'], r['rf'], r['bw'], rel(r['team'], me), tuple(round(v, 1) for v in x[9:18]))
            key = ('vote', sig); choice = r['h']
            seg[key] = ('R1' if r['r'] == 1 else 'R2' if r['r'] == 2 else 'R3+') + ('|on' if r['on'] or r['ld'] else '|off') + ('|red' if g == 'red' else '|blue')
        elif t == 'Q':
            sig = (p, role, r['r'], r['seen'], r['rf'], r['bw'], r['sz'], r['qf'])
            key = ('quest', sig); choice = r['h']; seg[key] = f"R{r['r']}"
        elif t == 'L':
            X = r['X']; cands = r['c']
            sig = (p, g, r['r'], r['rf'], r['bw'], rel(cands, me),
                   tuple(sorted(((c - 1 - me) % 10, round(X[i][5]), round(X[i][8]), round(X[i][9]), round(X[i][10]), round(X[i][3]), round(X[i][4])) for i, c in enumerate(cands))))
            key = ('lake', sig); choice = (r['h'] - 1 - me) % 10; seg[key] = f"R{r['r']}"
        else:
            continue
        groups[key[0]][key].append(choice)
    out = {}
    for action, d in groups.items():
        total = sum(len(v) for v in d.values())
        rep = {k: v for k, v in d.items() if len(v) >= 2}
        n = sum(len(v) for v in rep.values())
        mode = sum(collections.Counter(v).most_common(1)[0][1] for v in rep.values())
        bys = collections.defaultdict(lambda: [0, 0])
        for k, v in rep.items():
            s = seg.get(k, '')
            bys[s][0] += len(v); bys[s][1] += collections.Counter(v).most_common(1)[0][1]
        # 只算「至少 3 次」的組（比較不會被 2 次裡剛好一樣的運氣拉高）
        rep3 = {k: v for k, v in d.items() if len(v) >= 3}
        n3 = sum(len(v) for v in rep3.values())
        mode3 = sum(collections.Counter(v).most_common(1)[0][1] for v in rep3.values())
        # 留一法：用同一位玩家其他「一樣的局面」最常做的事去猜這一次（和樣本外評估同一種量法；平手算猜錯一半）。
        loo_hit = 0.0
        for v in rep.values():
            c = collections.Counter(v)
            for x in v:
                c[x] -= 1
                top = max(c.values())
                winners = [k for k, m in c.items() if m == top]
                loo_hit += (1.0 / len(winners)) if x in winners else 0.0
                c[x] += 1
        out[action] = {
            'looAgreement': round(loo_hit / max(1, n), 3),
            'spots': total, 'repeatedSpots': n, 'coverage': round(n / max(1, total), 3), 'ceiling': round(mode / max(1, n), 3),
            'repeated3Spots': n3, 'ceiling3': round(mode3 / max(1, n3), 3) if n3 else None,
            'bySegment': {s: {'n': v[0], 'ceiling': round(v[1] / max(1, v[0]), 3)} for s, v in sorted(bys.items())},
        }
    js = json.dumps(out, ensure_ascii=False, indent=1)
    if a.out:
        open(a.out, 'w').write(js + '\n')
    print(js)


if __name__ == '__main__':
    main()
