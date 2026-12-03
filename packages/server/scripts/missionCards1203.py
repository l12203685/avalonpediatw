#!/usr/bin/env python3
"""12/03 練習房回饋（診斷，不改行為）：紅方任務牌——多出失敗（比需要的多，把隊上的紅全部曝光）與「第 1 局躲起來」。

  python3 scripts/missionCards1203.py --human h91.jsonl --sp NAME=DIR ... [--json out.json] [--md out.md]

真人：`realism91.ts --out` 的真人局（只有每個任務的失敗張數）；機器人：`scripts/selfplay/sp.ts --flag detail=1` 的輸出資料夾
（`g` 欄有每個任務是哪幾家出失敗）。只輸出合計數字（沒有名字、沒有單局紀錄）。

量的格：
  1. 多出失敗：隊上紅方人數 > 這一局需要的失敗張數時，失敗張數 > 需要的比例；分「沒有人聽牌」「有人聽牌」（聽牌時規則要所有紅都出失敗）、
     分局（第 1–3、5 局要 1 張；第 4 局要 2 張）。機器人另列「沒有人聽牌時多出失敗」是哪些角色一起出的。
  2. 第 1 局只有一個紅在隊上時出成功（0 張失敗）的比例，分紅方角色；真人與機器人用同一個量法。
     另列機器人第 1 局每個在隊上的紅出成功的比例（每一家的牌，只有機器人有）。
  3. 第 1 局成功時躲在隊上的紅，第 2、3 局還在任務隊上的比例（對照：第 1 局隊上的好人）。
"""
import argparse, glob, json, os
from collections import defaultdict

RED = ('assassin', 'morgana', 'mordred', 'oberon')
NAME = {'assassin': '刺客', 'morgana': '莫甘娜', 'mordred': '莫德雷德', 'oberon': '奧伯倫'}
NEED = {1: 1, 2: 1, 3: 1, 4: 2, 5: 1}


def seat(c):
    return 10 if c == '0' else int(c)


def human_games(path):
    for line in open(path):
        g = json.loads(line)
        roles = g['roles']
        missions = []
        for rnd, team, fails in g['quests']:
            missions.append({'round': rnd, 'team': team, 'fails': fails, 'failSeats': None})
        yield roles, missions


def sp_games(d):
    for f in sorted(glob.glob(os.path.join(d, '*.json'))):
        data = json.load(open(f))
        gi = data['cols'].index('g')
        for row in data['rows']:
            g = json.loads(row[gi])
            roles = ['loyal'] * 10
            for r, ch in zip(('assassin', 'morgana', 'mordred', 'oberon', 'percival', 'merlin'), g['c']):
                if ch != '-':
                    roles[seat(ch) - 1] = r
            missions = []
            for k, rd in enumerate(g['r']):
                if not rd.get('m'):
                    continue
                team = [seat(c) for c in rd['p'][-1][0]]
                missions.append({'round': k + 1, 'team': team, 'fails': rd['m'].count('x'), 'failSeats': [seat(c) for c in rd['f']]})
            yield roles, missions


def analyse(games):
    C = defaultdict(lambda: [0, 0])

    def add(k, hit):
        C[k][0] += 1 if hit else 0
        C[k][1] += 1

    combos = defaultdict(int)
    for roles, missions in games:
        wins = losses = 0
        for m in missions:
            rnd, need = m['round'], NEED[m['round']]
            reds = [s for s in m['team'] if roles[s - 1] in RED]
            listening = wins >= 2 or losses >= 2
            if len(reds) > need:
                tag = '聽牌' if listening else '沒有人聽牌'
                over = m['fails'] > need
                add(f'over|{tag}|all', over)
                add(f'over|{tag}|R{"4" if rnd == 4 else "1-3,5"}', over)
                add(f'over|{tag}|reds{len(reds)}', over)
                if not listening:
                    add(f'over|沒有人聽牌|R{rnd}', over)
                    ob = 'ob1' if any(roles[x - 1] == 'oberon' for x in reds) else 'ob0'
                    add(f'over|沒有人聽牌|reds{len(reds)}|{ob}', over)
                    if rnd <= 2:
                        add(f'over|沒有人聽牌|R{rnd}|reds{len(reds)}|{ob}', over)
                    if over and m['failSeats'] is not None:
                        combos['＋'.join(NAME[roles[s - 1]] for s in sorted(m['failSeats'], key=lambda s: RED.index(roles[s - 1])))] += 1
                    # 曝光：失敗張數 = 隊上紅方人數（每一個紅都出了）
                    add(f'all|沒有人聽牌|reds{len(reds)}', m['fails'] == len(reds))
            if rnd == 1:
                if len(reds) == 1:
                    add(f'r1hide|{roles[reds[0] - 1]}', m['fails'] == 0)
                    add('r1hide|all', m['fails'] == 0)
                if len(reds) >= 1:
                    add('r1pass|anyred', m['fails'] == 0)
                if m['failSeats'] is not None:
                    for s in reds:
                        add(f'r1seat|{roles[s - 1]}', s not in m['failSeats'])
                        add('r1seat|all', s not in m['failSeats'])
            # 3. 第 1 局成功（0 張失敗）時躲在隊上的紅：之後第 2、3 局的任務隊還有沒有他（對照：第 1 局隊上的好人）
            if rnd == 1 and m['fails'] == 0:
                r1 = m['team']
                for later in missions[1:3]:
                    for s in r1:
                        kind = 'red' if roles[s - 1] in RED else 'good'
                        add(f'r1keep|R{later["round"]}|{kind}', s in later['team'])
            if m['fails'] >= need:
                losses += 1
            else:
                wins += 1
    return {k: v for k, v in C.items()}, dict(combos)


def pct(c):
    return f'{100 * c[0] / c[1]:.1f}%（{c[1]}）' if c and c[1] else '—'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--human')
    ap.add_argument('--sp', action='append', default=[])
    ap.add_argument('--json')
    ap.add_argument('--md')
    a = ap.parse_args()
    res, combos = {}, {}
    if a.human:
        res['真人'], combos['真人'] = analyse(human_games(a.human))
    for spec in a.sp:
        name, d = spec.split('=', 1)
        res[name], combos[name] = analyse(sp_games(d))
    names = list(res)
    rows = [
        ('多出失敗（隊上紅 > 需要；沒有人聽牌）：全部', 'over|沒有人聽牌|all'),
        ('　第 1 局', 'over|沒有人聽牌|R1'), ('　第 2 局', 'over|沒有人聽牌|R2'), ('　第 3 局', 'over|沒有人聽牌|R3'),
('　隊上 2 紅', 'over|沒有人聽牌|reds2'), ('　隊上 3 紅', 'over|沒有人聽牌|reds3'),
        ('　隊上 2 紅，沒有奧伯倫（兩個相認的紅）', 'over|沒有人聽牌|reds2|ob0'), ('　隊上 2 紅，其中一個是奧伯倫', 'over|沒有人聽牌|reds2|ob1'),
        ('　第 1 局 2 紅，沒有奧伯倫', 'over|沒有人聽牌|R1|reds2|ob0'), ('　第 1 局 2 紅，有奧伯倫', 'over|沒有人聽牌|R1|reds2|ob1'),
        ('　第 2 局 2 紅，沒有奧伯倫', 'over|沒有人聽牌|R2|reds2|ob0'), ('　第 2 局 2 紅，有奧伯倫', 'over|沒有人聽牌|R2|reds2|ob1'),
        ('　隊上 3 紅，有奧伯倫', 'over|沒有人聽牌|reds3|ob1'),
        ('每一個紅都出失敗（隊上 3 紅、沒有人聽牌：全部曝光）', 'all|沒有人聽牌|reds3'),
        ('多出失敗（有人聽牌；規則要都出）', 'over|聽牌|all'),
        ('第 1 局只有一個紅在隊上、出成功：全部', 'r1hide|all'),
        ('　刺客', 'r1hide|assassin'), ('　莫甘娜', 'r1hide|morgana'), ('　莫德雷德', 'r1hide|mordred'), ('　奧伯倫', 'r1hide|oberon'),
        ('第 1 局隊上有紅、任務還是成功', 'r1pass|anyred'),
        ('第 1 局成功：躲在隊上的紅也在第 2 局任務隊上', 'r1keep|R2|red'), ('　對照：第 1 局隊上的好人也在第 2 局任務隊上', 'r1keep|R2|good'),
        ('第 1 局成功：躲在隊上的紅也在第 3 局任務隊上', 'r1keep|R3|red'), ('　對照：第 1 局隊上的好人也在第 3 局任務隊上', 'r1keep|R3|good'),
        ('第 1 局每一個在隊上的紅出成功（每一家的牌）：全部', 'r1seat|all'),
        ('　刺客', 'r1seat|assassin'), ('　莫甘娜', 'r1seat|morgana'), ('　莫德雷德', 'r1seat|mordred'), ('　奧伯倫', 'r1seat|oberon'),
    ]
    out = ['| 格 | ' + ' | '.join(names) + ' |', '|---|' + '---|' * len(names)]
    for label, k in rows:
        out.append(f'| {label} | ' + ' | '.join(pct(res[n].get(k)) for n in names) + ' |')
    out.append('')
    out.append('沒有人聽牌時多出失敗：哪些角色一起出（機器人；次數）')
    out.append('')
    for n in names:
        if combos[n]:
            out.append(f'- {n}：' + '、'.join(f'{k} {v}' for k, v in sorted(combos[n].items(), key=lambda x: -x[1])[:8]))
    text = '\n'.join(out)
    print(text)
    if a.md:
        open(a.md, 'w').write(text + '\n')
    if a.json:
        json.dump({'cells': res, 'combos': combos}, open(a.json, 'w'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
