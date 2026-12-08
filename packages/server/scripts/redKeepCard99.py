#!/usr/bin/env python3
"""`redKeepCard99` 自我對打彙總（`scripts/redKeepCard99.ts --out` 的輸出；只有合計數字）。

  python3 scripts/redKeepCard99.py 基準=a.json 開3=b.json ...

第一個是對照組，其他組和它逐局配對（同一個種子、同一局號）。量的格（「沒有人聽牌」= 兩邊都還沒兩勝）：
  多出失敗：隊上紅方人數 > 需要的失敗張數時，失敗張數 > 需要的比例（同 `missionCards1203.py` 的第 1 格）。
  三個以上的紅同隊全部出失敗、第 1 局唯一的紅出成功、
  前後一致：同一個紅這一局再出任務（沒有人聽牌、一張失敗就夠）時，和自己上一次出的牌一樣的比例（分上一次出失敗／出成功）。
"""
import json, math, sys
from collections import defaultdict


def load(path):
    d = json.load(open(path))
    return d['meta'], d['games']


def stats(games):
    s = defaultdict(int)
    for g in games:
        s['games'] += 1
        s['redWin'] += g['winner'] == 'evil'
        by_round = defaultdict(list)
        for c in g['cards']:
            by_round[c['round']].append(c)
        last = {}
        for rnd in sorted(by_round):
            cs = by_round[rnd]
            need = 2 if rnd == 4 else 1
            listening = cs[0]['redWins'] >= 2 or cs[0]['blueWins'] >= 2
            fails = sum(c['card'] == 'fail' for c in cs)
            if not listening:
                if len(cs) > need:
                    s['overDen'] += 1
                    s['overNum'] += fails > need
                if len(cs) >= 3:
                    s['allDen'] += 1
                    s['allNum'] += fails == len(cs)
                if rnd == 1 and len(cs) == 1:
                    s['r1Den'] += 1
                    s['r1Hide'] += fails == 0
                if need == 1:
                    s['zeroDen'] += 1
                    s['zeroNum'] += fails == 0
                    if rnd == 3:
                        s['zero3Den'] += 1
                        s['zero3Num'] += fails == 0
                    for c in cs:
                        prev = last.get(c['seat'])
                        if prev:
                            k = 'F' if prev == 'fail' else 'H'
                            s['again' + k + 'Den'] += 1
                            s['again' + k + 'Num'] += c['card'] == prev
            for c in cs:
                last[c['seat']] = c['card']
    return s


def pct(n, d):
    return f'{100 * n / d:.1f}%（{n}／{d}）' if d else '—'


def main():
    arms = [a.split('=', 1) for a in sys.argv[1:]]
    base = None
    for name, path in arms:
        meta, games = load(path)
        s = stats(games)
        line = [name, f"{s['games']} 局", f"紅方勝率 {100 * s['redWin'] / s['games']:.1f}%"]
        if base is None:
            base = games
        else:
            m = min(len(base), len(games))
            d = [(games[i]['winner'] == 'evil') - (base[i]['winner'] == 'evil') for i in range(m)]
            mean = sum(d) / m
            sd = math.sqrt(sum((x - mean) ** 2 for x in d) / (m - 1))
            ci = 1.96 * sd / math.sqrt(m)
            same = sum(json.dumps(games[i]['cards']) == json.dumps(base[i]['cards']) and games[i]['winner'] == base[i]['winner'] for i in range(m))
            line.append(f'配對差 {100 * mean:+.2f} [{100 * (mean - ci):+.2f}, {100 * (mean + ci):+.2f}] pp；紅方的牌與勝負都一樣的局 {same}／{m}')
        line += [
            '多出失敗 ' + pct(s['overNum'], s['overDen']),
            '三個以上的紅全部出失敗 ' + pct(s['allNum'], s['allDen']),
            '第 1 局唯一的紅出成功 ' + pct(s['r1Hide'], s['r1Den']),
            '隊上有紅、0 張失敗 ' + pct(s['zeroNum'], s['zeroDen']) + '；其中第 3 局 ' + pct(s['zero3Num'], s['zero3Den']),
            '出過再出 ' + pct(s['againFNum'], s['againFDen']),
            '藏過再藏 ' + pct(s['againHNum'], s['againHDen']),
            'stats ' + json.dumps(meta.get('stats', {})),
        ]
        print('\n  '.join(line))


main()
