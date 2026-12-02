#!/usr/bin/env python3
"""第 93 回合（練習局回饋 12/2：座位順序／反應、鐵咬、基本錯誤、照派）：真人 vs 機器人的量測。

  python3 scripts/feedback93.py --human h91.jsonl --bot NAME=b.jsonl ... [--json out.json] [--md out.md]

輸入格式同 `realism91.py`（`realism91.ts --out` 的真人局、`keySpotStudy.ts --export-bot` 的機器人局）。
真人分：兩邊都強（藍方、紅方開打前 PR 平均都 ≥ 55）照日期前半／後半，另列全部真人。

量的格（「非強制」= 不是第 5 次派隊；「公開確定」同 realism91 的 A0／A1 慣例）：
  1. 反應（同一局前面的提議與投票）：同一局第 k ≥ 2 次非強制提議，看上一次（被否決的）提議的票：
     座位 X（不是這次隊長、不是上一次隊長）分四類——上一隊隊上贊成／隊上反對／隊外贊成／隊外反對——這次被放進隊的比例；
     「隊外贊成 − 隊外反對」「隊上反對 − 隊上贊成」= 讀票的幅度。另量這次的隊和上一次的隊 Jaccard、和同一局所有前面的提議都不同的比例。
  2. 每一家派一樣的隊（第 2 局起）：同一局出任務前的非強制提議（最多前 4 次）裡不同的隊有幾支 ÷ 提議數、兩兩 Jaccard 平均；
     分隊長陣營：紅方隊長的隊和同一局前面任何一隊完全一樣的比例（紅方跟著收斂）。
  3. 鐵咬（第 2 局起）：上一個出任務的隊 T 剛好 1 張失敗，下一局非強制的提議留下 T 裡剛好 |T|−1 人（只咬一個）；
     分隊長角色 × 隊長在不在 T。
  4. 基本錯誤：
     3a 紅方坐上任務、人數夠讓任務失敗卻沒失敗（分：藍方已兩勝＝這一次成功藍方就三勝／紅方已兩勝（A1）／其他）；
        任務三藍收場、而且紅方坐過 4 個任務的局。
     3b 派出「公開證明一定失敗」的隊：隊包含之前某個失敗的任務隊 T（失敗張數 ≥ 這一局需要的張數）；分隊長陣營 × 第 5 次與否。
     3c 隊外的藍方贊成上面那種隊（非強制）。
  5. 照派：同一局連續兩次非強制提議（第 2 局起）完全一樣；成功之後下一局第一個非強制提議包含整個上一隊。
輸出只有合計數字（沒有名字、沒有單局紀錄）。
"""
import argparse, json, os, sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from realism91 import RED, NEED, Public, cls_of, events, load, wilson  # noqa: E402


def jac(a, b):
    a, b = set(a), set(b)
    return len(a & b) / len(a | b) if a | b else 1.0


def side(role):
    return 'red' if role in RED else 'blue'


def analyse(games):
    C = defaultdict(lambda: [0, 0])  # key -> [hits, n]
    S = defaultdict(lambda: [0.0, 0])  # key -> [sum, n]

    def add(key, hit):
        C[key][0] += 1 if hit else 0
        C[key][1] += 1

    def avg(key, v):
        S[key][0] += v
        S[key][1] += 1

    for g in games:
        roles = g['roles']
        role = lambda s: roles[s - 1]
        pub = Public()
        by_round = defaultdict(list)
        last_mission = None  # (round, team set, fails)
        quest_rounds_with_red = 0
        for kind, ev in events(g):
            if kind == 'p':
                rnd, att, leader, team, appr, forced, ok = ev
                team = set(team)
                lr = role(leader)
                lc = cls_of(lr)
                ls = side(lr)
                prev = by_round[rnd]
                # ---- 1. reactivity -------------------------------------------------
                if not forced and prev and not prev[-1][4] and prev[-1][3] is not None:
                    pl, pt, pa = prev[-1][0], prev[-1][1], set(prev[-1][3])
                    tag = 'R1' if rnd == 1 else 'R2+'
                    for x in range(1, 11):
                        if x == leader or x == pl:
                            continue
                        cat = ('in' if x in pt else 'out') + ('A' if x in pa else 'R')
                        add(f'react:{tag}:{ls}:{cat}', x in team)
                    avg(f'jprev:{tag}:{ls}', jac(team, pt))
                    add(f'novel:{tag}:{ls}', all(team != p[1] for p in prev))
                    # leader was on the previous team and rejected it → own team differs?
                # ---- 2. diversity: red copies an earlier team -----------------------
                if rnd >= 2 and not forced and prev:
                    add(f'copyany:{ls}', any(team == p[1] for p in prev))
                    add(f'copyprev:{ls}', team == prev[-1][1])
                # ---- 3. iron bite ------------------------------------------------
                if (rnd >= 2 and not forced and last_mission and last_mission[0] == rnd - 1
                        and last_mission[2] == 1):
                    T = last_mission[1]
                    keep = len(team & T)
                    where = 'in' if leader in T else 'out'
                    bite = keep == len(T) - 1
                    add(f'bite:{lc}:{where}', bite)
                    add(f'bite:{ls}:{where}', bite)
                    add(f'bite:{ls}', bite)
                    add(f'bite:all', bite)
                    add(f'keepall:{ls}:{where}', keep == len(T))
                # ---- 4. 3b proven-fail team / 3c outside blue approve -------------
                proven = any(T <= team and f >= NEED[rnd] for T, f in pub.failed_teams)
                fk = 'forced' if forced else 'open'
                add(f'3b:{ls}:{fk}', proven)
                add(f'3b:{lc}:{fk}', proven)
                if proven and not forced and appr is not None:
                    for x in range(1, 11):
                        if x in team or side(role(x)) != 'blue':
                            continue
                        add('3c:outblue', x in appr)
                        add(f'3c:outblue:{cls_of(role(x))}', x in appr)
                if not forced and appr is not None:
                    for x in range(1, 11):
                        if x in team or side(role(x)) != 'blue':
                            continue
                        add('3c:base_outblue', x in appr)
                # ---- 6. 完全照派（站長 12/2 的定義）：上一隊扣掉上一個隊長、換成自己，其他人完全一樣；自己本來就在上一隊上照派不算 ----
                if prev and not prev[-1][4] and att >= 2:
                    pl, pt = prev[-1][0], prev[-1][1]
                    pos = 'a2' if att == 2 else 'a3' if att == 3 else ('a4' if not forced else 'a5')
                    rk = 'R1' if rnd == 1 else 'R2+'
                    exact = leader not in pt and pl in pt and team - {leader} == pt - {pl}
                    for kk in (f'xc:{rk}:{pos}', f'xc:{rk}:{pos}:{lc}', f'xc:{rk}:{pos}:{ls}', f'xc:{pos}:{ls}', f'xc:{ls}:{"forced" if forced else "open"}'):
                        add(kk, exact)
                    if leader in pt:
                        add(f'xcin:{rk}:{ls}', team == pt)
                # ---- 5. 照派 ---------------------------------------------------------
                if rnd >= 2 and not forced and prev and not prev[-1][4]:
                    add(f'same:{ls}', team == prev[-1][1])
                    add('same:all', team == prev[-1][1])
                if (rnd >= 2 and not forced and last_mission and last_mission[0] == rnd - 1
                        and last_mission[2] < NEED[rnd - 1]
                        and not any(not p[4] for p in prev)):
                    add(f'follow:{ls}', last_mission[1] <= team)
                by_round[rnd].append((leader, team, ls, appr, forced))
            elif kind == 'q':
                rnd, team, fails = ev
                team = set(team)
                nred = sum(1 for s in team if role(s) in RED)
                if nred >= NEED[rnd]:
                    quest_rounds_with_red += 1
                    failed = fails >= NEED[rnd]
                    if pub.succ == 2:
                        st = 'bluemp'
                    elif pub.fails == 2:
                        st = 'redmp'
                    else:
                        st = 'other'
                    add(f'3a:{st}', not failed)
                    add('3a:all', not failed)
                    if rnd == 4:
                        add(f'3a:r4:{st}', not failed)
                pub.quest(rnd, team, fails)
                last_mission = (rnd, team, fails)
            else:
                pub.lake(ev[1], ev[2], ev[3])
        # ---- 2. diversity per round ------------------------------------------
        for rnd, ps in by_round.items():
            op = [p for p in ps if not p[4]][:4]
            if rnd >= 2 and len(op) >= 2:
                teams = [frozenset(p[1]) for p in op]
                avg('div:distinct', len(set(teams)) / len(teams))
                js = [jac(teams[i], teams[j]) for i in range(len(teams)) for j in range(i + 1, len(teams))]
                avg('div:pairJ', sum(js) / len(js))
                if len(op) >= 4:
                    avg('div:distinct4', len(set(teams)))
        threeblue = sum(1 for q in g['quests'] if q[2] < NEED[q[0]]) >= 3
        if threeblue:
            add('3a:game_threeblue_red4', quest_rounds_with_red >= 4)
        if quest_rounds_with_red >= 4:
            add('3a:game_red4_then_threeblue', threeblue)
    out = {}
    for k, (h, n) in C.items():
        lo, hi = wilson(h, n)
        out[k] = {'p': h / n if n else None, 'n': n, 'k': h, 'lo': lo, 'hi': hi}
    for k, (s, n) in S.items():
        out[k] = {'mean': s / n if n else None, 'n': n}
    # reactivity lifts
    for tag in ('R1', 'R2+'):
        for ls in ('blue', 'red'):
            def p(c):
                v = out.get(f'react:{tag}:{ls}:{c}')
                return v['p'] if v and v['n'] else None
            if p('outA') is not None and p('outR') is not None:
                out[f'lift:{tag}:{ls}:outA-outR'] = {'mean': p('outA') - p('outR'), 'n': 0}
            if p('inR') is not None and p('inA') is not None:
                out[f'lift:{tag}:{ls}:inR-inA'] = {'mean': p('inR') - p('inA'), 'n': 0}
    return out


def split_human(games):
    strong = [g for g in games if g.get('b') is not None and g.get('r') is not None
              and g['b'] >= 55 and g['r'] >= 55]
    strong.sort(key=lambda g: (g.get('date') or '', g['gi']))
    h = len(strong) // 2
    return {'all': games, 'strong': strong, 'strongA': strong[:h], 'strongB': strong[h:]}


def fmt(v):
    if v is None:
        return '—'
    if 'p' in v:
        return '—' if v['p'] is None else f"{100 * v['p']:.1f}%（{v['n']}）"
    return '—' if v['mean'] is None else f"{v['mean']:.3f}"


ROWS = [
    ('反應：上一隊隊外贊成 → 這次放進隊（第 2 局起，藍方隊長）', 'react:R2+:blue:outA'),
    ('　上一隊隊外反對 → 放進隊', 'react:R2+:blue:outR'),
    ('　上一隊隊上贊成 → 放進隊', 'react:R2+:blue:inA'),
    ('　上一隊隊上反對 → 放進隊', 'react:R2+:blue:inR'),
    ('　讀票幅度：隊外贊成 − 隊外反對', 'lift:R2+:blue:outA-outR'),
    ('　讀票幅度：隊上反對 − 隊上贊成', 'lift:R2+:blue:inR-inA'),
    ('　第 1 局：隊外贊成 − 隊外反對（藍方）', 'lift:R1:blue:outA-outR'),
    ('　第 1 局：隊上反對 − 隊上贊成（藍方）', 'lift:R1:blue:inR-inA'),
    ('　紅方隊長（第 2 局起）：隊外贊成 − 隊外反對', 'lift:R2+:red:outA-outR'),
    ('　紅方隊長（第 2 局起）：隊上反對 − 隊上贊成', 'lift:R2+:red:inR-inA'),
    ('　和上一隊 Jaccard（第 1 局，藍方）', 'jprev:R1:blue'),
    ('　和上一隊 Jaccard（第 2 局起，藍方）', 'jprev:R2+:blue'),
    ('　和上一隊 Jaccard（第 2 局起，紅方）', 'jprev:R2+:red'),
    ('　和同一局前面每一隊都不同（第 2 局起，藍方）', 'novel:R2+:blue'),
    ('　和同一局前面每一隊都不同（第 2 局起，紅方）', 'novel:R2+:red'),
    ('一樣的隊：同一局前 4 次非強制提議裡不同的隊 ÷ 提議數（第 2 局起）', 'div:distinct'),
    ('　同一局走滿 4 次時不同的隊幾支（最多 4）', 'div:distinct4'),
    ('　兩兩 Jaccard 平均', 'div:pairJ'),
    ('　藍方隊長的隊和同一局前面某一隊完全一樣', 'copyany:blue'),
    ('　紅方隊長的隊和同一局前面某一隊完全一樣', 'copyany:red'),
    ('鐵咬（上一局 1 張失敗，留下 |T|−1 人）：全部', 'bite:all'),
    ('　忠臣，隊長在 T 裡', 'bite:loyal:in'),
    ('　忠臣，隊長不在 T 裡', 'bite:loyal:out'),
    ('　派西，在 T 裡', 'bite:percival:in'),
    ('　派西，不在 T 裡', 'bite:percival:out'),
    ('　梅林，在 T 裡', 'bite:merlin:in'),
    ('　梅林，不在 T 裡', 'bite:merlin:out'),
    ('　紅方，在 T 裡', 'bite:red:in'),
    ('　紅方，不在 T 裡', 'bite:red:out'),
    ('　（對照）整隊留下：藍方在 T 裡', 'keepall:blue:in'),
    ('　（對照）整隊留下：藍方不在 T 裡', 'keepall:blue:out'),
    ('3a 紅方人數夠、任務卻成功：全部', '3a:all'),
    ('　藍方已兩勝（成功＝藍方三勝）', '3a:bluemp'),
    ('　紅方已兩勝（A1）', '3a:redmp'),
    ('　其他', '3a:other'),
    ('　第 4 局（兩個紅）', '3a:r4:other'),
    ('　任務三藍收場的局裡，紅方人數夠的任務有 4 個', '3a:game_threeblue_red4'),
    ('　紅方人數夠的任務有 4 個的局 → 任務三藍', '3a:game_red4_then_threeblue'),
    ('3b 派出公開證明一定失敗的隊：藍方隊長（非強制）', '3b:blue:open'),
    ('　紅方隊長（非強制）', '3b:red:open'),
    ('　藍方隊長（第 5 次）', '3b:blue:forced'),
    ('　紅方隊長（第 5 次）', '3b:red:forced'),
    ('3c 隊外藍方贊成這種隊', '3c:outblue'),
    ('　（對照）隊外藍方贊成任何非強制的隊', '3c:base_outblue'),
    ('完全照派（上一隊 − 上一個隊長 ＋ 自己）：第 1 局第 2 次（2家）', 'xc:R1:a2'),
    ('　第 1 局第 3 次（3家）', 'xc:R1:a3'),
    ('　第 1 局第 4 次', 'xc:R1:a4'),
    ('　第 1 局第 5 次（強制）', 'xc:R1:a5'),
    ('　第 2 局起第 2 次', 'xc:R2+:a2'),
    ('　第 2 局起第 3 次', 'xc:R2+:a3'),
    ('　第 2 局起第 4 次', 'xc:R2+:a4'),
    ('　第 2 局起第 5 次（強制）', 'xc:R2+:a5'),
    ('　第 1 局第 2 次：忠臣', 'xc:R1:a2:loyal'),
    ('　第 1 局第 2 次：派西', 'xc:R1:a2:percival'),
    ('　第 1 局第 2 次：梅林', 'xc:R1:a2:merlin'),
    ('　第 1 局第 2 次：紅方', 'xc:R1:a2:red'),
    ('　第 1 局第 3 次：忠臣', 'xc:R1:a3:loyal'),
    ('　第 1 局第 3 次：派西', 'xc:R1:a3:percival'),
    ('　第 1 局第 3 次：梅林', 'xc:R1:a3:merlin'),
    ('　第 1 局第 3 次：紅方', 'xc:R1:a3:red'),
    ('　藍方，非強制（全部）', 'xc:blue:open'),
    ('　紅方，非強制（全部）', 'xc:red:open'),
    ('　（不算）自己本來在上一隊上、整隊照派：藍方第 1 局', 'xcin:R1:blue'),
    ('　（不算）同上：藍方第 2 局起', 'xcin:R2+:blue'),
    ('照派：同一局連續兩次完全一樣（第 2 局起）', 'same:all'),
    ('　藍方隊長', 'same:blue'),
    ('　紅方隊長', 'same:red'),
    ('成功之後下一局第一個提議包含整個上一隊：藍方', 'follow:blue'),
    ('　紅方', 'follow:red'),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--human')
    ap.add_argument('--bot', action='append', default=[])
    ap.add_argument('--json')
    ap.add_argument('--md')
    a = ap.parse_args()
    res = {}
    if a.human:
        for k, gs in split_human(load(a.human)).items():
            res['human_' + k] = analyse(gs)
            res['human_' + k]['_games'] = {'mean': len(gs), 'n': len(gs)}
    for spec in a.bot:
        name, path = spec.split('=', 1)
        gs = load(path)
        res[name] = analyse(gs)
        res[name]['_games'] = {'mean': len(gs), 'n': len(gs)}
    if a.json:
        with open(a.json, 'w') as f:
            json.dump(res, f, ensure_ascii=False, indent=1)
    cols = list(res.keys())
    lines = ['| 格 | ' + ' | '.join(cols) + ' |', '|' + '---|' * (len(cols) + 1)]
    for label, key in ROWS:
        lines.append(f'| {label} | ' + ' | '.join(fmt(res[c].get(key)) for c in cols) + ' |')
    txt = '\n'.join(lines)
    print(txt)
    if a.md:
        with open(a.md, 'w') as f:
            f.write(txt + '\n')


if __name__ == '__main__':
    main()
