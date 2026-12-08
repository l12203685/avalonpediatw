#!/usr/bin/env python3
"""`redKeepCard99` 自我對打彙總（`scripts/redKeepCard99.ts --out` 的輸出；只有合計數字）。

  python3 scripts/redKeepCard99.py 基準=a.json 開1=b.json ...
  python3 scripts/redKeepCard99.py --human h91.jsonl 基準=a.json ...   # 另外列真人（`realism91.ts --out`；只有每個任務幾張失敗）

「兩個相認紅同隊」那一張表（沒有奧伯倫在隊上、一張失敗就夠、沒有人聽牌）：幾張失敗（0／1／2），分局、分兩個人這一局之前有沒有出過任務。
「舊的上次藏／出」用公開紀錄判（真人、機器人同一個量法）：舊的上次那個任務 0 張失敗 → 藏；那個任務只有他一個紅、有失敗 → 出；其他 → 不確定。
照「舊的照慣性、新進的看隊友上次的牌」：舊的上次出 → 應該剛好 1 張；舊的上次藏 → 0 或 1 張（新進的決定），不該 2 張。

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


RED3 = ('assassin', 'morgana', 'mordred')


def human_games(path):
    """真人局 → 每局的任務：round, need, listening, fails, reds=[(seat, role)]。"""
    for line in open(path):
        g = json.loads(line)
        roles = g['roles']
        red = blue = 0
        ms = []
        for rnd, team, fails in g['quests']:
            need = 2 if rnd == 4 else 1
            ms.append({'round': rnd, 'need': need, 'listening': red >= 2 or blue >= 2, 'fails': fails,
                       'reds': [(s, roles[s - 1]) for s in team if roles[s - 1] in RED3 + ('oberon',)]})
            if fails >= need:
                red += 1
            else:
                blue += 1
        yield ms


def bot_games(games):
    for g in games:
        by_round = defaultdict(list)
        for c in g['cards']:
            by_round[c['round']].append(c)
        yield [{'round': rnd, 'need': 2 if rnd == 4 else 1, 'listening': cs[0]['redWins'] >= 2 or cs[0]['blueWins'] >= 2,
                'fails': sum(c['card'] == 'fail' for c in cs), 'reds': [(c['seat'], c['role']) for c in cs]} for rnd, cs in sorted(by_round.items())]


def pair_table(games):
    """兩個相認紅同隊：(格, 局) → [0 張, 1 張, 2 張]。"""
    t = defaultdict(lambda: [0, 0, 0])
    for ms in games:
        last = {}  # seat → 上次任務公開看得出來的牌：H／F／?
        for m in ms:
            reds = m['reds']
            if len(reds) == 2 and all(r in RED3 for _, r in reds) and m['need'] == 1 and not m['listening']:
                hist = [last.get(s) for s, _ in reds]
                old = [h for h in hist if h is not None]
                if len(old) == 0:
                    cell = '兩個都還沒出過任務'
                elif len(old) == 2:
                    cell = '兩個都出過任務'
                else:
                    cell = {'H': '一舊一新：舊的上次藏', 'F': '一舊一新：舊的上次出', '?': '一舊一新：舊的上次不確定'}[old[0]]
                for k in ((cell, m['round']), (cell, 0), ('合計', m['round']), ('合計', 0)):
                    t[k][min(2, m['fails'])] += 1
            for s, _ in reds:
                last[s] = 'H' if m['fails'] == 0 else 'F' if len(reds) == 1 else '?'
    return t


def print_pairs(name, t):
    print(f'\n[{name}] 兩個相認紅同隊幾張失敗（0／1／2 張；次數與比例）')
    for cell in ('合計', '兩個都還沒出過任務', '一舊一新：舊的上次藏', '一舊一新：舊的上次出', '一舊一新：舊的上次不確定', '兩個都出過任務'):
        parts = []
        for rnd in (1, 2, 3, 0):
            a = t[(cell, rnd)]
            d = sum(a)
            parts.append(('合計' if rnd == 0 else f'第 {rnd} 局') + '　' + ('—' if d == 0 else '／'.join(f'{x}（{100 * x / d:.0f}%）' for x in a)))
        print(f'  {cell}：' + '｜'.join(parts))


def main():
    argv = sys.argv[1:]
    if argv and argv[0] == '--human':
        print_pairs('真人', pair_table(human_games(argv[1])))
        argv = argv[2:]
    arms = [a.split('=', 1) for a in argv]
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
        print_pairs(name, pair_table(bot_games(games)))


main()
