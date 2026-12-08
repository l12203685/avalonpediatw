#!/usr/bin/env python3
"""練習房「多出失敗」診斷：真人局裡紅方的任務牌（分角色、分局、分隊伍大小），和奧伯倫＋另一個紅同隊時幾張失敗。

  python3 scripts/overFail99.py --human h91.jsonl                     # `realism91.ts --out` 的真人局（只有每個任務的失敗張數）
  python3 scripts/overFail99.py --bot 名字=FILE ...                   # `redKeepCard99.ts --out` 的輸出（每一張牌）
  python3 scripts/overFail99.py --human h91.jsonl --table 名字=FILE ... # 同一張指標表（第一個是對照組，其他逐局配對）
  python3 scripts/overFail99.py --trace FILE                          # 練習房：引擎那一張 → 殘差層換過之後那一張

真人局只知道每個任務幾張失敗，所以「某個角色出了什麼」只有在隊上只有他一個紅時才確定。
只算「沒有人聽牌」（兩邊都還沒兩勝）、一張失敗就夠的任務（第 4 局要兩張，另外列）。只輸出合計數字。
"""
import argparse, json
from collections import defaultdict

RED = ('assassin', 'morgana', 'mordred', 'oberon')
NAME = {'assassin': '刺客', 'morgana': '莫甘娜', 'mordred': '莫德雷德', 'oberon': '奧伯倫'}


def human_missions(path):
    """→ 每個任務：round, teamSize, reds（隊上紅方角色）, fails, listening, cards（真人沒有 → None）。"""
    for line in open(path):
        g = json.loads(line)
        roles = g['roles']
        red = blue = 0
        for rnd, team, fails in g['quests']:
            need = 2 if rnd == 4 else 1
            reds = [roles[s - 1] for s in team if roles[s - 1] in RED]
            yield {'round': rnd, 'size': len(team), 'reds': reds, 'fails': fails, 'listening': red >= 2 or blue >= 2, 'need': need, 'score': f'{blue}:{red}'}
            if fails >= need:
                red += 1
            else:
                blue += 1


def bot_missions(path):
    for g in json.load(open(path))['games']:
        by = defaultdict(list)
        for c in g['cards']:
            by[c['round']].append(c)
        for rnd, cs in by.items():
            yield {'round': rnd, 'size': cs[0]['teamSize'], 'reds': [c['role'] for c in cs], 'fails': sum(c['card'] == 'fail' for c in cs),
                   'listening': cs[0]['redWins'] >= 2 or cs[0]['blueWins'] >= 2, 'need': 2 if rnd == 4 else 1, 'score': f"{cs[0]['blueWins']}:{cs[0]['redWins']}"}


def pct(n, d):
    return f'{100 * n / d:.1f}%（{n}／{d}）' if d else '—'


def report(name, missions):
    lone = defaultdict(lambda: [0, 0])       # (role, round) → [出失敗, 全部]
    lone_size = defaultdict(lambda: [0, 0])  # (role, size)
    pair = defaultdict(lambda: [0, 0, 0])    # (kind, round) → 0／1／2 張
    over = defaultdict(lambda: [0, 0])       # 組成 → [多出, 全部]
    by_score = defaultdict(lambda: [0, 0])   # (奧伯倫／其他, 局, 藍:紅) → [出失敗, 全部]
    for m in missions:
        if m['listening']:
            continue
        reds, need = m['reds'], m['need']
        if len(reds) > need:
            kind = ('3 紅以上' if len(reds) >= 3 else '2 紅、其中一個是奧伯倫' if 'oberon' in reds else '2 紅、兩個相認') if need == 1 else '第 4 局（要兩張）'
            for k in (kind, '合計'):
                over[k][1] += 1
                over[k][0] += m['fails'] > need
        if need != 1:
            continue
        if len(reds) == 1:
            for k in ((reds[0], m['round']), (reds[0], 0), ('all', m['round']), ('all', 0)):
                lone[k][1] += 1
                lone[k][0] += m['fails'] == 1
            k = ('奧伯倫' if reds[0] == 'oberon' else '刺客／莫甘娜／莫德雷德', m['round'], m['score'])
            by_score[k][1] += 1
            by_score[k][0] += m['fails'] == 1
            for k in ((reds[0], m['size']), ('all', m['size'])):
                lone_size[k][1] += 1
                lone_size[k][0] += m['fails'] == 1
        elif len(reds) == 2:
            kind = '奧伯倫＋另一個紅' if 'oberon' in reds else '兩個相認的紅'
            for k in ((kind, m['round']), (kind, 0)):
                pair[k][min(2, m['fails'])] += 1
    print(f'\n## {name}\n')
    print('多出失敗（沒有人聽牌、隊上紅比需要的多）：分組成')
    total = over['合計'][0]
    for k in ('合計', '2 紅、兩個相認', '2 紅、其中一個是奧伯倫', '3 紅以上', '第 4 局（要兩張）'):
        n, d = over[k]
        print(f'  {k}：{pct(n, d)}' + (f'；佔全部多出的 {100 * n / total:.1f}%' if k != '合計' and total else ''))
    print('\n隊上只有一個紅時出失敗的比例（列：角色；欄：第 1／2／3／5 局、合計）')
    for role in ('all',) + RED:
        cells = [pct(*lone[(role, r)]) for r in (1, 2, 3, 5, 0)]
        print(f'  {NAME.get(role, "全部")}：' + '｜'.join(cells))
    print('\n隊上只有一個紅時出失敗的比例（欄：隊伍 3／4／5 人）')
    for role in ('all',) + RED:
        print(f'  {NAME.get(role, "全部")}：' + '｜'.join(pct(*lone_size[(role, s)]) for s in (3, 4, 5)))
    print('\n隊上只有一個紅時出失敗的比例，分當時的比數（藍:紅）')
    for who in ('奧伯倫', '刺客／莫甘娜／莫德雷德'):
        print(f'  {who}：' + '｜'.join(f'第 {r} 局 {sc}　{pct(*by_score[(who, r, sc)])}' for r, sc in ((1, '0:0'), (2, '1:0'), (2, '0:1'), (3, '1:1'))))
    print('\n兩個紅同隊（一張就夠）幾張失敗（0／1／2 張；欄：第 1／2／3／5 局、合計）')
    for kind in ('奧伯倫＋另一個紅', '兩個相認的紅'):
        cells = []
        for r in (1, 2, 3, 5, 0):
            a = pair[(kind, r)]
            d = sum(a)
            cells.append('／'.join(f'{100 * x / d:.0f}%' for x in a) + f'（{d}）' if d else '—')
        print(f'  {kind}：' + '｜'.join(cells))


def metrics(missions):
    """一組任務 → 指標表的每一格 [分子, 分母]。"""
    c = defaultdict(lambda: [0, 0])

    def add(k, hit):
        c[k][1] += 1
        c[k][0] += bool(hit)
    for m in missions:
        if m['listening']:
            continue
        reds, need, f = m['reds'], m['need'], m['fails']
        if len(reds) > need:
            add('多出失敗', f > need)
            if need == 1 and len(reds) == 2:
                add('　2 紅、兩個相認' if 'oberon' not in reds else '　2 紅、其中一個是奧伯倫', f > need)
                if 'oberon' in reds:
                    add(f'　　第 {min(m["round"], 3)} 局' + ('起' if m['round'] >= 3 else ''), f > need)
            elif need == 1:
                add('　3 紅以上', f > need)
        if len(reds) >= 3:
            add('三個以上的紅每一個都出失敗', f == len(reds))
        if need == 1 and len(reds) >= 1:
            add('隊上有紅、0 張失敗', f == 0)
            if m['round'] >= 3:
                add('　第 3 局起（硬規則：至少一張）', f == 0)
        if need == 1 and len(reds) == 1:
            if m['round'] == 1:
                add('第 1 局唯一的紅出成功', f == 0)
                add('　' + NAME[reds[0]], f == 0)
            if m['round'] == 2:
                add('第 2 局唯一的紅出成功', f == 0)
                add('　' + ('奧伯倫（第 2 局）' if reds[0] == 'oberon' else '刺客／莫甘娜／莫德雷德（第 2 局）'), f == 0)
    return c


ROWS = ['多出失敗', '　2 紅、兩個相認', '　2 紅、其中一個是奧伯倫', '　　第 1 局', '　　第 2 局', '　　第 3 局起', '　3 紅以上', '三個以上的紅每一個都出失敗',
        '第 1 局唯一的紅出成功', '　刺客', '　莫甘娜', '　莫德雷德', '　奧伯倫', '第 2 局唯一的紅出成功', '　刺客／莫甘娜／莫德雷德（第 2 局）', '　奧伯倫（第 2 局）', '隊上有紅、0 張失敗', '　第 3 局起（硬規則：至少一張）']


def keep_rows(path):
    """同一個紅這一局再出任務（沒有人聽牌、一張就夠）時和自己上一次一樣的比例（只有機器人量得到）。"""
    c = {'出過失敗的下一次照出': [0, 0], '藏過的下一次照藏（到第 2 局）': [0, 0]}
    for g in json.load(open(path))['games']:
        last = {}
        for x in sorted(g['cards'], key=lambda x: x['round']):
            listening = x['redWins'] >= 2 or x['blueWins'] >= 2
            prev = last.get(x['seat'])
            if prev and not listening and x['round'] != 4:
                if prev == 'fail':
                    c['出過失敗的下一次照出'][1] += 1
                    c['出過失敗的下一次照出'][0] += x['card'] == 'fail'
                elif x['round'] <= 2:
                    c['藏過的下一次照藏（到第 2 局）'][1] += 1
                    c['藏過的下一次照藏（到第 2 局）'][0] += x['card'] == 'success'
            last[x['seat']] = x['card']
    return c


def table(human, arms):
    import math
    cols = []
    if human:
        cols.append(('真人', metrics(human_missions(human)), None, None))
    base = None
    for name, path in arms:
        games = json.load(open(path))['games']
        win = [g['winner'] == 'evil' for g in games]
        if base is None:
            base = win
            diff = '對照'
        else:
            n = min(len(base), len(win))
            d = [win[i] - base[i] for i in range(n)]
            mean = sum(d) / n
            sd = math.sqrt(sum((x - mean) ** 2 for x in d) / (n - 1))
            ci = 1.96 * sd / math.sqrt(n)
            diff = f'{100 * mean:+.2f} [{100 * (mean - ci):+.2f}, {100 * (mean + ci):+.2f}]'
        cols.append((name, metrics(bot_missions(path)), (len(games), sum(win), diff), keep_rows(path)))
    print('| 格（沒有人聽牌） | ' + ' | '.join(c[0] for c in cols) + ' |')
    print('|---|' + '---|' * len(cols))
    print('| 局數 | ' + ' | '.join('2,234' if c[2] is None else f'{c[2][0]:,}' for c in cols) + ' |')
    print('| 紅方勝率 | ' + ' | '.join('—' if c[2] is None else f'{100 * c[2][1] / c[2][0]:.1f}%' for c in cols) + ' |')
    print('| 　和對照組逐局配對的差（pp，95% 區間） | ' + ' | '.join('—' if c[2] is None else c[2][2] for c in cols) + ' |')
    for r in ROWS:
        print(f'| {r} | ' + ' | '.join(pct(*c[1][r]) if r in c[1] else '—' for c in cols) + ' |')
    for r in ('出過失敗的下一次照出', '藏過的下一次照藏（到第 2 局）'):
        print(f'| {r} | ' + ' | '.join('—' if c[3] is None else pct(*c[3][r]) for c in cols) + ' |')


def trace(path):
    """練習房每一張「殘差層有打分」的紅方任務牌：引擎那一張 → 定案那一張，和殘差層算的出失敗機率。"""
    c = defaultdict(lambda: [0, 0, 0, 0.0])  # 引擎藏→定案藏、引擎藏→定案出、引擎出→定案藏、引擎出→定案出；最後一格放機率合計
    n = defaultdict(int)
    hist = defaultdict(int)
    for g in json.load(open(path))['games']:
        for x in g['cards']:
            if x.get('p') is None or x.get('engine') is None:
                continue
            for k in ((x['round'], 'all'), (x['round'], x['role']), (0, 'all')):
                i = (0 if x['engine'] == 'success' else 2) + (1 if x['card'] == 'fail' else 0)
                if len(c[k]) == 4:
                    c[k] = [0, 0, 0, 0, 0.0]
                c[k][i] += 1
                c[k][4] += x['p']
                n[k] += 1
            hist[min(9, int(x['p'] * 10))] += 1
    print('殘差層有打分的紅方任務牌（隊上沒有自己認得的紅、沒有人聽牌）')
    print('| 局 | 角色 | 張數 | 引擎要藏 | 　其中被改成出失敗 | 引擎要出 | 　其中被改成藏 | 定案出失敗 | 殘差層算的出失敗機率（平均） |')
    print('|---|---|---|---|---|---|---|---|---|')
    for k in sorted(c, key=lambda k: (k[0] or 9, ('all',) + RED and (('all',) + RED).index(k[1]))):
        hh, hf, fh, ff, ps = c[k]
        t = n[k]
        print(f'| {"合計" if k[0] == 0 else "第 %d 局" % k[0]} | {NAME.get(k[1], "全部")} | {t} | {pct(hh + hf, t)} | {pct(hf, hh + hf)} | {pct(fh + ff, t)} | {pct(fh, fh + ff)} | {pct(hf + ff, t)} | {100 * ps / t:.1f}% |')
    tot = sum(hist.values())
    print('\n殘差層算的出失敗機率分佈：' + '、'.join(f'{i / 10:.1f}–{(i + 1) / 10:.1f}：{100 * hist[i] / tot:.1f}%' for i in range(10) if hist[i]))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--human')
    ap.add_argument('--bot', nargs='*', default=[])
    ap.add_argument('--table', nargs='*', default=[])
    ap.add_argument('--trace')
    a = ap.parse_args()
    if a.trace:
        trace(a.trace)
        return
    if a.table:
        table(a.human, [x.split('=', 1) for x in a.table])
        return
    if a.human:
        report('真人', human_missions(a.human))
    for item in a.bot:
        name, path = item.split('=', 1)
        report(name, bot_missions(path))


if __name__ == '__main__':
    main()
