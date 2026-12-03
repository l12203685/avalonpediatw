#!/usr/bin/env python3
"""第 97 回合：資訊帳本——每一種動作帶了多少「位元」（關於誰是紅、誰是梅林），真人 vs 引擎 vs 練習房。

  python3 scripts/infoLedger97.py --human h91.jsonl --bot NAME=b.jsonl ... [--json out.json] [--md out.md]

輸入格式同 `polar96.py`（`realism91.ts --out` 的真人局、`keySpotStudy.ts --export-bot` 的機器人局）。

量法（全部是「互資訊」mutual information，單位＝位元；用整批局的頻率估，Miller–Madow 小樣本修正）：
  I(X; Y) = Σ p(x, y) log2 p(x, y) / (p(x) p(y))。X = 看得到的動作，Y = 看不到的身分（某一家是不是紅、做的人是不是紅、做的人是不是梅林）。
  一個動作「每次帶幾位元」= I；「每局帶幾位元」= I × 每局次數（各次之間不獨立，所以這是上限，只拿來比大小）。

  動作的種類（座位 1–10；非強制提議）：
  提議（指向）    X = 某一家（不是隊長）在不在隊上，Y = 那一家是不是紅；分 第 1 局／第 2 局起；分 一般／完全照派／鐵咬／3＋1。
                  另外照隊長陣營分（聽的人不知道隊長陣營；合起來那一格才是聽的人拿得到的）。
  鐵咬（指向）    失敗的隊 T 裡（不算隊長）：X = 被咬／留下，Y = 是不是紅。
  做的人（行為者）X = 有機會時做不做（完全照派、鐵咬、3＋1、外白、內黑），Y = 做的人是不是紅。
  票              X = 贊成／反對，Y = 投票的人是不是紅；條件 = 第幾局 × 在不在隊上 × 隊上真的有沒有紅（知道隊伍乾不乾淨時，一張票還說了多少）。
  任務牌          X = 失敗張數，Y = 隊上真的有幾個紅；條件 = 第幾局。另外：多出的失敗（> 需要的張數）的比例、第 1 局單紅出成功的比例。
  湖的宣告        X = 宣告好／壞，Y = 被湖的人是不是紅；也照持湖者陣營分。
  梅林（刺客讀得到的）藍方做的人：Y = 是不是梅林。提議：X = 隊上有幾個梅林看得到的紅（0／1／2+）× 自己在不在隊上；
                  票：X = 贊成／反對，條件 = 隊上有沒有梅林看得到的紅 × 在不在隊上 × 第幾局。
輸出只有合計數字（沒有名字、沒有單局紀錄）。
"""
import argparse, json, math, os, sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from realism91 import RED, NEED, load  # noqa: E402

SEEN = ('assassin', 'morgana', 'oberon')  # 梅林看得到的紅（莫德雷德看不到）


def strong_of(g):
    return g.get('b') is not None and g.get('r') is not None and g['b'] >= 55 and g['r'] >= 55


class MI:
    """條件互資訊 I(X; Y | Z) 的計數器。"""

    def __init__(self):
        self.c = defaultdict(lambda: defaultdict(float))  # z -> (x, y) -> n

    def add(self, z, x, y, w=1.0):
        self.c[z][(x, y)] += w

    def n(self):
        return sum(sum(t.values()) for t in self.c.values())

    def bits(self):
        tot = self.n()
        if tot <= 0:
            return float('nan')
        out = 0.0
        for z, t in self.c.items():
            nz = sum(t.values())
            px, py = defaultdict(float), defaultdict(float)
            for (x, y), v in t.items():
                px[x] += v
                py[y] += v
            iz = sum(v / nz * math.log2(v * nz / (px[x] * py[y])) for (x, y), v in t.items() if v > 0)
            cells = len([1 for v in t.values() if v > 0])
            # Miller–Madow：(格數 − x 數 − y 數 + 1) / (2 N ln 2)
            iz -= max(0, cells - len(px) - len(py) + 1) / (2 * nz * math.log(2))
            out += nz / tot * max(0.0, iz)
        return out


def is_exact_copy(team, me, prev_leader, prev_team):
    if me in prev_team or prev_leader not in prev_team or me not in team or len(team) != len(prev_team):
        return False
    rest = prev_team - {prev_leader}
    return all(x == me or x in rest for x in team)


def analyse(games):
    M = defaultdict(MI)
    R = defaultdict(lambda: [0.0, 0.0])  # 比例
    per_game = defaultdict(float)
    ng = 0
    for g in games:
        ng += 1
        roles = g['roles']
        reds = {s for s in range(1, 11) if roles[s - 1] in RED}
        seen = {s for s in range(1, 11) if roles[s - 1] in SEEN}
        merlin = next((s for s in range(1, 11) if roles[s - 1] == 'merlin'), None)
        morgana = next((s for s in range(1, 11) if roles[s - 1] == 'morgana'), None)
        isred = lambda s: s in reds  # noqa: E731
        props = g['props']
        qby = {q[0]: q for q in g['quests']}

        def failed_prev(rnd):
            q = qby.get(rnd - 1)
            return (set(q[1]), q[2]) if q and q[2] >= NEED[q[0]] else None

        def passed_before(rnd):
            return [set(qby[r][1]) for r in range(1, rnd) if r in qby and qby[r][2] < NEED[r]]

        for pi, p in enumerate(props):
            rnd, att, leader, team, appr, forced, went = p
            team = set(team)
            if forced:
                continue
            rb = 'R1' if rnd == 1 else 'R2+'
            lred = isred(leader)
            # 種類
            prev = None
            for q in reversed(props[:pi]):
                if q[0] == rnd:
                    prev = q
                    break
                if q[0] < rnd:
                    break
            kind = 'plain'
            copy_opp = prev is not None and leader not in set(prev[3]) and prev[2] in set(prev[3]) and len(team) == len(prev[3])
            xc = copy_opp and is_exact_copy(team, leader, prev[2], set(prev[3]))
            fb = failed_prev(rnd)
            bite = plus31 = False
            E = set()
            if fb:
                T, f = fb
                keepn = len(T) - f
                if keepn >= 1 and len(team) >= keepn:
                    kept = team & T
                    bite = len(kept) == keepn and leader not in (T - team)
                    if bite:
                        E = T - team
                        plus31 = any(kept == pt for pt in passed_before(rnd))
            if xc:
                kind = 'copy'
            elif plus31:
                kind = '3+1'
            elif bite:
                kind = 'bite'
            # 行為者（做的人是不是紅）
            if copy_opp:
                M[('actor', 'copy')].add(rb, xc, lred)
                R[('rate', 'copy', rb, 'red' if lred else 'blue')][0] += xc
                R[('rate', 'copy', rb, 'red' if lred else 'blue')][1] += 1
            if fb and len(team) >= len(fb[0]) - fb[1] >= 1:
                M[('actor', 'bite')].add('-', bite, lred)
                M[('actor', '3+1')].add('-', plus31, lred)
                R[('rate', 'bite', 'red' if lred else 'blue')][0] += bite
                R[('rate', 'bite', 'red' if lred else 'blue')][1] += 1
                R[('rate', '3+1', 'red' if lred else 'blue')][0] += plus31
                R[('rate', '3+1', 'red' if lred else 'blue')][1] += 1
            # 指向：某一家在不在隊上 ↔ 是不是紅
            for s in range(1, 11):
                if s == leader:
                    continue
                for k in (('point', 'all', rb), ('point', kind, rb), ('point', 'all', rb, 'red' if lred else 'blue')):
                    M[k].add('-', s in team, isred(s))
            per_game[('point', 'all', rb)] += 1
            per_game[('point', kind, rb)] += 1
            if bite and fb:
                T, f = fb
                for s in T - {leader}:
                    M[('bitten', '3+1' if plus31 else 'bite')].add('-', s in E, isred(s))
                    M[('bitten', 'any')].add('-', s in E, isred(s))
                per_game[('bitten', 'any')] += 1
            # 梅林：藍方隊長是不是梅林
            if not lred:
                nv = min(2, len(team & seen))
                M[('merlin', 'lead', rb)].add('-', (nv, leader in team), leader == merlin)
                per_game[('merlin', 'lead', rb)] += 1
            # 派西的拇指（站長 12/03：拇指要用，但不出賣拇指）：派西當隊長時，隊上兩個拇指（座位小的 A、大的 B）在不在 ↔ A 是不是梅林
            if roles[leader - 1] == 'percival' and merlin and morgana:
                A, B = sorted((merlin, morgana))
                M[('thumb', rb)].add('-', (A in team, B in team), A == merlin)
                if (merlin in team) != (morgana in team):
                    R[('rate', 'thumb', 'one')][0] += merlin in team
                    R[('rate', 'thumb', 'one')][1] += 1
            # 票
            if appr is None:
                continue
            ap = set(appr)
            has_red = bool(team & reds)
            has_seen = bool(team & seen)
            for v in range(1, 11):
                if v == leader:
                    continue
                on = v in team
                yes = v in ap
                M[('vote', rb)].add((on, has_red), yes, isred(v))
                M[('vote', 'all')].add((rb, on, has_red), yes, isred(v))
                M[('vote', 'nocond')].add((rb, on), yes, isred(v))
                if rnd >= 3:
                    if on:
                        M[('actor', 'neihei')].add('-', not yes, isred(v))
                        R[('rate', 'neihei', 'red' if isred(v) else 'blue')][0] += (not yes)
                        R[('rate', 'neihei', 'red' if isred(v) else 'blue')][1] += 1
                    else:
                        M[('actor', 'waibai')].add('-', yes, isred(v))
                        R[('rate', 'waibai', 'red' if isred(v) else 'blue')][0] += yes
                        R[('rate', 'waibai', 'red' if isred(v) else 'blue')][1] += 1
                if not isred(v):
                    M[('merlin', 'vote')].add((rb, on, has_seen), yes, v == merlin)
            per_game[('vote', 'all')] += 9
        # 任務牌
        for rnd, qt, fails in g['quests']:
            nr = len(set(qt) & reds)
            M[('cards', 'all')].add(rnd, fails, nr)
            per_game[('cards', 'all')] += 1
            if nr >= 1:
                M[('cards', 'hasred')].add(rnd, fails, nr)
            need = NEED[rnd]
            if nr >= 2:
                R[('rate', 'overfail', 'multi')][0] += fails > need
                R[('rate', 'overfail', 'multi')][1] += 1
                R[('rate', 'overfail', f'multi{len(qt)}')][0] += fails > need
                R[('rate', 'overfail', f'multi{len(qt)}')][1] += 1
            if nr >= 1:
                R[('rate', 'redfail', f'R{rnd}', f'n{min(nr, 2)}')][0] += fails >= need
                R[('rate', 'redfail', f'R{rnd}', f'n{min(nr, 2)}')][1] += 1
            if rnd == 1 and nr == 1:
                R[('rate', 'r1hide')][0] += fails == 0
                R[('rate', 'r1hide')][1] += 1
        # 湖
        for l in g.get('lakes', []):
            if len(l) < 4 or not l[1] or not l[2] or l[3] not in ('o', 'x'):
                continue
            _r, H, X, c = l[0], l[1], l[2], l[3]
            M[('lake', 'all')].add('-', c, isred(X))
            M[('lake', 'red' if isred(H) else 'blue')].add('-', c, isred(X))
            per_game[('lake', 'all')] += 1
    return M, R, {k: v / max(1, ng) for k, v in per_game.items()}, ng


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--human', required=True)
    ap.add_argument('--bot', action='append', default=[])
    ap.add_argument('--json')
    ap.add_argument('--md')
    a = ap.parse_args()
    H = load(a.human)
    dated = sorted([g for g in H if g.get('date')], key=lambda g: g['date'])
    half = {id(g): ('A' if i < len(dated) // 2 else 'B') for i, g in enumerate(dated)}
    sets = {
        'h_all': H,
        'h_allA': [g for g in H if half.get(id(g)) == 'A'],
        'h_allB': [g for g in H if half.get(id(g)) == 'B'],
        'h_strong': [g for g in H if strong_of(g)],
    }
    for spec in a.bot:
        name, path = spec.split('=', 1)
        sets[name] = load(path)
    res = {}
    for name, games in sets.items():
        M, R, per, ng = analyse(games)
        res[name] = {
            'games': ng,
            'bits': {'|'.join(map(str, k)): round(v.bits(), 5) for k, v in M.items()},
            'n': {'|'.join(map(str, k)): v.n() for k, v in M.items()},
            'rate': {'|'.join(map(str, k)): [v[0], v[1]] for k, v in R.items()},
            'perGame': {'|'.join(map(str, k)): round(v, 4) for k, v in per.items()},
        }
    if a.json:
        with open(a.json, 'w') as f:
            json.dump(res, f)
    cols = list(sets)
    rows = []

    def b(name, k, scale=1000):
        v = res[name]['bits'].get(k)
        return '—' if v is None or v != v else f'{v * scale:.1f}'

    def r(name, k):
        v = res[name]['rate'].get(k)
        return '—' if not v or not v[1] else f'{100 * v[0] / v[1]:.1f}%'

    def line(label, f):
        rows.append(f'| {label} | ' + ' | '.join(f(c) for c in cols) + ' |')

    rows.append('| **指向：一家在不在隊上 ↔ 是不是紅**（毫位元／每一家、每一次提議） |' + ' |' * len(cols))
    for rb in ('R1', 'R2+'):
        line(f'　所有提議 {rb}', lambda c, rb=rb: b(c, f'point|all|{rb}'))
        line(f'　　藍方隊長 {rb}', lambda c, rb=rb: b(c, f'point|all|{rb}|blue'))
        line(f'　　紅方隊長 {rb}', lambda c, rb=rb: b(c, f'point|all|{rb}|red'))
        for kd, zh in (('plain', '一般'), ('copy', '完全照派'), ('bite', '鐵咬'), ('3+1', '3＋1 續派')):
            line(f'　　{zh} {rb}', lambda c, rb=rb, kd=kd: b(c, f'point|{kd}|{rb}'))
    line('**鐵咬：失敗的隊裡被咬／留下 ↔ 是不是紅**（毫位元／每一家）', lambda c: b(c, 'bitten|any'))
    line('　一般鐵咬', lambda c: b(c, 'bitten|bite'))
    line('　3＋1 續派', lambda c: b(c, 'bitten|3+1'))
    rows.append('| **做的人：有機會時做不做 ↔ 做的人是不是紅**（毫位元／每一個機會） |' + ' |' * len(cols))
    for kd, zh in (('copy', '完全照派'), ('bite', '鐵咬'), ('3+1', '3＋1 續派'), ('neihei', '內黑（第 3 局起）'), ('waibai', '外白（第 3 局起）')):
        line(f'　{zh}', lambda c, kd=kd: b(c, f'actor|{kd}'))
    rows.append('| **票：贊成／反對 ↔ 投票的人是不是紅**（毫位元／每一張票） |' + ' |' * len(cols))
    line('　知道隊上有沒有紅時（第幾局 × 在不在隊上 × 有沒有紅）', lambda c: b(c, 'vote|all'))
    line('　不知道隊伍乾不乾淨（第幾局 × 在不在隊上）', lambda c: b(c, 'vote|nocond'))
    line('**任務牌：失敗張數 ↔ 隊上幾個紅**（毫位元／每一個任務）', lambda c: b(c, 'cards|all'))
    line('**湖的宣告 ↔ 被湖的人是不是紅**（毫位元／每一次湖）', lambda c: b(c, 'lake|all'))
    line('　藍方持湖者', lambda c: b(c, 'lake|blue'))
    line('　紅方持湖者', lambda c: b(c, 'lake|red'))
    rows.append('| **梅林（刺客讀得到的）**（毫位元） |' + ' |' * len(cols))
    for rb in ('R1', 'R2+'):
        line(f'　藍方隊長的隊（看得到的紅幾個 × 自己在不在） {rb}', lambda c, rb=rb: b(c, f'merlin|lead|{rb}'))
    line('　藍方的票（隊上有沒有看得到的紅 × 在不在隊上 × 局）', lambda c: b(c, 'merlin|vote'))
    rows.append('| **派西的拇指：派西的隊裡兩個拇指在不在 ↔ 哪一個是梅林**（毫位元／每一個派西的提議；知道誰是派西時的上限） |' + ' |' * len(cols))
    for rb in ('R1', 'R2+'):
        line(f'　{rb}', lambda c, rb=rb: b(c, f'thumb|{rb}'))
    line('　只帶一個拇指時，帶的是梅林', lambda c: r(c, 'rate|thumb|one'))
    rows.append('| **比例** |' + ' |' * len(cols))
    for rb in ('R1', 'R2+'):
        line(f'　完全照派 {rb}：藍方', lambda c, rb=rb: r(c, f'rate|copy|{rb}|blue'))
        line(f'　完全照派 {rb}：紅方', lambda c, rb=rb: r(c, f'rate|copy|{rb}|red'))
    line('　鐵咬：藍方／紅方', lambda c: f"{r(c, 'rate|bite|blue')}／{r(c, 'rate|bite|red')}")
    line('　3＋1 續派：藍方／紅方', lambda c: f"{r(c, 'rate|3+1|blue')}／{r(c, 'rate|3+1|red')}")
    line('　內黑：藍方／紅方', lambda c: f"{r(c, 'rate|neihei|blue')}／{r(c, 'rate|neihei|red')}")
    line('　外白：藍方／紅方', lambda c: f"{r(c, 'rate|waibai|blue')}／{r(c, 'rate|waibai|red')}")
    line('　兩個紅以上的任務，失敗張數多於需要', lambda c: r(c, 'rate|overfail|multi'))
    line('　　其中 4 人任務', lambda c: r(c, 'rate|overfail|multi4'))
    line('　第 1 局隊上只有一個紅：出成功（藏）', lambda c: r(c, 'rate|r1hide'))
    md = '| 格 | ' + ' | '.join(cols) + ' |\n|---|' + '---|' * len(cols) + '\n' + '\n'.join(rows) + '\n'
    md += '\n每局次數（上限用）：' + '；'.join(f"{c}：提議 {res[c]['perGame'].get('point|all|R1', 0) + res[c]['perGame'].get('point|all|R2+', 0):.1f}、票 {res[c]['perGame'].get('vote|all', 0):.0f}、任務 {res[c]['perGame'].get('cards|all', 0):.1f}、湖 {res[c]['perGame'].get('lake|all', 0):.1f}" for c in cols) + '\n'
    if a.md:
        with open(a.md, 'w') as f:
            f.write(md)
    print(md)


if __name__ == '__main__':
    main()
